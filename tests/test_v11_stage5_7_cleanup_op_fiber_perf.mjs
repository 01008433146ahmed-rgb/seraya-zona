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
const SHOT_DIR = process.env.STAGE57_SHOT_DIR || path.join(ROOT, 'tmp', 'stage57_shots');
const SAVE_SHOTS = process.env.STAGE57_SKIP_SHOTS !== '1';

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

async function runStage57ViewportAudit(browser, url, width, height) {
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
  // 1. PROCEDURAL RIG AUDIT (OP Variant 1 + Fiber Variant 3 + MBT Cage)
  // ═══════════════════════════════════════════════════════════════════════
  const rigAudit = await page.evaluate(async () => {
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js');
    const { mat4Identity } = await import('/src/view/engine3d/math3d.js');
    const root = mat4Identity();

    const measureRig = (rig, timeSec = 0) => {
      const mats = rig.computeNodeMatrices(root, { timeSec, seed: 3 });
      let minY = Infinity;
      let tris = 0;
      for (const n of rig.nodes) {
        const v = n.vertices;
        if (!v || !v.length) continue;
        tris += Math.round(v.length / 33);
        const m = mats.get(n.name) || root;
        for (let i = 0; i < v.length; i += 11) {
          const wy = m[1] * v[i] + m[5] * v[i + 1] + m[9] * v[i + 2] + m[13];
          if (wy < minY) minY = wy;
        }
      }
      return { minY: +minY.toFixed(4), tris, mats };
    };

    const opRig = getUnitRig3D('for', 'red');
    const opM = measureRig(opRig, 0);
    const opHasXrayLegs = opRig.nodes.some((n) => n && n.xrayEnemyLegs === true);

    const fiberRig = getUnitRig3D('fpv_fiber', 'red');
    const fM0 = measureRig(fiberRig, 0.0);
    const fM1 = measureRig(fiberRig, 0.75);
    const fiberHasXrayLegs = fiberRig.nodes.some((n) => n && n.xrayEnemyLegs === true);
    const d0 = fM0.mats.get('drone_body');
    const d1 = fM1.mats.get('drone_body');
    const droneY0 = d0 ? d0[13] : 0;
    const droneY1 = d1 ? d1[13] : 0;
    const droneOscDelta = Math.abs(droneY1 - droneY0);
    const crateTopY = 0.16;
    const droneClearance = +(droneY0 - crateTopY).toFixed(3);

    const tankRig = getUnitRig3D('tnk', 'red');
    const tankM = measureRig(tankRig, 0);
    const tankCagePresent = Boolean(tankRig.meta?.tankHasCopeCage);

    return {
      opVariant1Active: Boolean(opRig.meta?.opVariant1Active),
      opCrewCount: opRig.meta?.opCrewCount || 0,
      opOpenTopAndRear: Boolean(opRig.meta?.opOpenTopAndRear),
      opMinY: opM.minY,
      opTris: opM.tris,
      opHasXrayLegs,
      fiberVariant3Active: Boolean(fiberRig.meta?.fiberVariant3Active),
      fiberCrewCount: fiberRig.meta?.fiberCrewCount || 0,
      fiberCanopyOpen4Sides: Boolean(fiberRig.meta?.fiberCanopyOpen4Sides),
      fiberThreadSegmentsMeta: fiberRig.meta?.fiberThreadSegments || 0,
      fiberMinY: fM0.minY,
      fiberTris: fM0.tris,
      fiberHasXrayLegs,
      droneClearance,
      droneOscDelta: +droneOscDelta.toFixed(4),
      tankCagePresent,
      tankMinY: tankM.minY,
      tankTris: tankM.tris
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 2. NODE 1: -49 HP AMBUSH INTERCEPT (ZERO YELLOW TINT AT 0/500/2000ms)
  //    + ZERO FLOATING ABOVE RIGHT AMBUSH HOUSE + ZERO YELLOW GROUND LINES
  // ═══════════════════════════════════════════════════════════════════════
  const node1Audit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const st = loop.state;
    const u1 = st.units.find((u) => u && u.uid === 1);
    const ambush = st.units.find((u) => u && u.team === 'enemy' && u.x === 4 && u.y === 5) ||
                   st.units.find((u) => u && u.team === 'enemy' && u.alive);

    // Move ШТУРМ-1 up street 1 toward right ambush house (4,5) so both injured squad & ambush house are cleanly framed!
    u1.x = 3;
    u1.y = 6;
    u1.hp = 51;
    u1.maxHp = 100;
    r3d.enterSquadCam(st, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = -0.18;
      r3d._squadCam.userCardinalPinned = true;
    }
    r3d._unitFacingYaw.set(1, Math.PI * 0.5);
    r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
    loop._recomputeHighlights();
    loop.ui.updateHud(st, loop.uiState);

    // Trigger real -49 HP ambush intercept damage record + hit feedback pulse (120..150ms muted dark-crimson)
    r3d.damageTracker?.recordHit?.({
      attacker: ambush || u1,
      target: u1,
      damage: 49,
      weapon: 'ambush',
      hpAfter: 51,
      killed: false
    });
    r3d.triggerUnitHitFeedback?.(1, true, { hpAfter: 51 });

    const waitFrames = (n) => new Promise((res) => {
      let left = n;
      const step = () => { if (--left <= 0) res(); else requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
    const waitMs = (ms) => new Promise((res) => setTimeout(res, ms));

    await waitFrames(3); // During the 120..150ms hit window
    const tHit = r3d.getSquadCamTelemetry();
    const ambHit = r3d.getAmbushHexTelemetry();

    await waitMs(520);
    await waitFrames(4);
    const t500 = r3d.getSquadCamTelemetry();

    await waitMs(1500); // ~2000ms after hit
    await waitFrames(4);
    const t2000 = r3d.getSquadCamTelemetry();
    const amb2000 = r3d.getAmbushHexTelemetry();

    return {
      u1Hp: u1.hp,
      hitYellow: tHit.unitYellowTintCount || 0,
      hitInjuredYellow: tHit.injuredUnitYellowTintCount || 0,
      ms500Yellow: t500.unitYellowTintCount || 0,
      ms500InjuredYellow: t500.injuredUnitYellowTintCount || 0,
      ms2000Yellow: t2000.unitYellowTintCount || 0,
      ms2000InjuredYellow: t2000.injuredUnitYellowTintCount || 0,
      floatingObjectsCount: t2000.floatingObjectsCount || 0,
      yellowGroundLineCount: Math.max(ambHit.yellowGroundLineCount || 0, amb2000.yellowGroundLineCount || 0, t2000.yellowGroundLineCount || 0),
      yellowTileEdgeBarCount: t2000.yellowTileEdgeBarCount || 0
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage57_injured_squad_no_yellow_and_clean_ambush_1920x1080.png') });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 3. NODE 2.1: OP VARIANT 1 (OPEN U-SHAPED 360°, 2 CREW, CURTAIN, X-RAY, BADGE)
  // ═══════════════════════════════════════════════════════════════════════
  const opAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const st = loop.state;
    const opU = st.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'for');
    if (!opU) return { found: false };
    opU.spotted = true;

    // Instantly exit SquadCam and frame OP Variant 1 cleanly from open Street 2 (5, 3) looking East into (6, 3)!
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    r3d.camera.bypassBoundsClamp = true;
    const tx = (opU.x + 0.5) * 2.0;
    const tz = (opU.y + 0.5) * 2.0;
    r3d.camera.targetX = r3d.camera.goalX = tx;
    r3d.camera.targetY = r3d.camera.goalY = 0.25;
    r3d.camera.targetZ = r3d.camera.goalZ = tz;
    r3d.camera.distance = r3d.camera.goalDistance = 4.6;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.62;
    r3d.camera.yaw = r3d.camera.goalYaw = -1.42;
    loop.ui.updateHud(st, loop.uiState);

    const waitFrames = (n) => new Promise((res) => {
      let left = n;
      const step = () => { if (--left <= 0) res(); else requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });
    await waitFrames(10);

    const s57 = r3d.getStage57Telemetry();
    const fb = loop.ui.getFortBadgesTelemetry?.() || { opVisibleCount: 0, badges: [] };
    const opDom = Array.from(document.querySelectorAll('#hud6a-fort-badges [data-badge-kind="op"]:not(.hidden)'));
    const hasText = opDom.some((el) => (el.textContent || '').trim().length > 0);
    const hasSvg = opDom.some((el) => Boolean(el.querySelector('svg polygon')));

    return {
      found: true,
      gx: opU.x,
      gy: opU.y,
      opVariant1Active: s57.opVariant1Active,
      opCrewCount: s57.opCrewCount,
      opBaseCurtainActive: s57.opBaseCurtainActive,
      opLegXrayDraws: s57.opLegXrayDraws,
      opBadgeVisible: fb.opVisibleCount >= 1 && opDom.length >= 1,
      opBadgeHasSvg: hasSvg,
      opBadgeHasText: hasText
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage57_op_variant1_360_1920x1080.png') });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 4. NODE 2.2: FIBER VARIANT 3 (4-SIDE OPEN CANOPY, 2 CREW, 5-SEG GREY THREAD,
  //    HOVERING DRONE ABOVE LAUNCH CRATE, CURTAIN, X-RAY, BADGE)
  // ═══════════════════════════════════════════════════════════════════════
  const fiberAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const st = loop.state;
    const fbU = st.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'fpv_fiber');
    if (!fbU) return { found: false };
    fbU.spotted = true;

    // Frame Fiber Variant 3 at (12, 7) looking NNE up open Street 4 from (11, 9..10) — 100% unobstructed!
    r3d.camera.bypassBoundsClamp = true;
    const tx = (fbU.x + 0.5) * 2.0;
    const tz = (fbU.y + 0.5) * 2.0;
    r3d.camera.targetX = r3d.camera.goalX = tx;
    r3d.camera.targetY = r3d.camera.goalY = 0.28;
    r3d.camera.targetZ = r3d.camera.goalZ = tz;
    r3d.camera.distance = r3d.camera.goalDistance = 6.2;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.58;
    r3d.camera.yaw = r3d.camera.goalYaw = -0.32;
    loop.ui.updateHud(st, loop.uiState);

    await new Promise((res) => setTimeout(res, 650));
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));

    const s57 = r3d.getStage57Telemetry();
    const fb = loop.ui.getFortBadgesTelemetry?.() || { fiberVisibleCount: 0, badges: [] };
    const fiberDom = Array.from(document.querySelectorAll('#hud6a-fort-badges [data-badge-kind="fiber"]:not(.hidden)'));
    const hasText = fiberDom.some((el) => (el.textContent || '').trim().length > 0);
    const hasSvg = fiberDom.some((el) => Boolean(el.querySelector('svg circle')));

    return {
      found: true,
      gx: fbU.x,
      gy: fbU.y,
      fiberVariant3Active: s57.fiberVariant3Active,
      fiberCrewCount: s57.fiberCrewCount,
      fiberCanopyOpen4Sides: s57.fiberCanopyOpen4Sides,
      fiberThreadSegments: s57.fiberThreadSegments,
      fiberDroneHoverActive: s57.fiberDroneHoverActive,
      fiberDroneHoverSpanY: s57.fiberDroneHoverSpanY,
      fiberBaseCurtainActive: s57.fiberBaseCurtainActive,
      fiberLegXrayDraws: s57.fiberLegXrayDraws,
      fiberBadgeVisible: fb.fiberVisibleCount >= 1 && fiberDom.length >= 1,
      fiberBadgeHasSvg: hasSvg,
      fiberBadgeHasText: hasText
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage57_fiber_variant3_canopy_thread_1920x1080.png') });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 5. NODE 3.2: MBT IDLE DUTY TURRET SCAN (+-12 DEG) + WARMED DIESEL EXHAUST
  //    + COMPACT 1280x720 EN HUD AUDIT
  // ═══════════════════════════════════════════════════════════════════════
  const tankScanAudit = await page.evaluate(async (isCompactEn) => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const st = loop.state;
    const tnkU = st.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
    if (!tnkU) return { found: false };
    tnkU.spotted = true;

    if (isCompactEn) {
      loop.ui.setLang?.('en');
      st.lang = 'en';
      loop.ui.invalidateHud6aCache?.();
    }

    // Reset scan bounds and watch real turret scan over ~2.2s
    r3d.camera.bypassBoundsClamp = false;
    r3d._tankIdleTurretScanMinDeg = Infinity;
    r3d._tankIdleTurretScanMaxDeg = -Infinity;

    const tx = (tnkU.x + 0.5) * 2.0;
    const tz = (tnkU.y + 0.5) * 2.0;
    r3d.camera.targetX = r3d.camera.goalX = tx;
    r3d.camera.targetY = r3d.camera.goalY = 0.32;
    r3d.camera.targetZ = r3d.camera.goalZ = tz;
    r3d.camera.distance = r3d.camera.goalDistance = 6.4;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.44;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.58;
    loop.ui.updateHud(st, loop.uiState);

    await new Promise((res) => setTimeout(res, 2200));
    await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));

    const s57 = r3d.getStage57Telemetry();
    const tb = loop.ui.getTankBadgesTelemetry?.() || { visibleCount: 0, activeArmorSteps: 0 };
    const endLbl = (document.querySelector('#hud6a-end-turn .hud6a-end-lbl')?.textContent || '').trim();
    const dense = r3d.vfx?.getDenseCombatStats?.() || { smokeCount: 0, maxSmoke: 96 };

    return {
      found: true,
      tankIdleTurretScanActive: s57.tankIdleTurretScanActive,
      tankIdleTurretScanCurDeg: s57.tankIdleTurretScanCurDeg,
      tankIdleTurretScanMinDeg: s57.tankIdleTurretScanMinDeg,
      tankIdleTurretScanMaxDeg: s57.tankIdleTurretScanMaxDeg,
      tankIdleTurretScanSpanDeg: s57.tankIdleTurretScanSpanDeg,
      tankCagePresent: s57.tankCagePresent,
      tankBaseCurtainActive: Boolean(r3d.getAmbushHexTelemetry?.()?.tankBaseCurtainActive),
      tankBadgeVisible: tb.visibleCount >= 1,
      tankArmorSteps: tb.activeArmorSteps || 0,
      smokeCount: dense.smokeCount || 0,
      maxSmoke: dense.maxSmoke || 96,
      endLbl
    };
  }, width === 1280 && height === 720);

  if (SAVE_SHOTS && width === 1280 && height === 720) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage57_tank_scan_and_compact_1280x720_en.png') });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 6. NODE 3.1: SOLO 120f FPS & ZERO IDLE DOM WRITES IN SQUADCAM
  // ═══════════════════════════════════════════════════════════════════════
  const perfAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const st = loop.state;
    const u1 = st.units.find((u) => u && u.uid === 1);
    if (u1) {
      u1.x = 3;
      u1.y = 10;
      u1.hp = 100;
    }
    loop.ui.setLang?.('ru');
    st.lang = 'ru';
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(st, 1, loop.uiState);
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
    loop.ui.updateHud(st, loop.uiState);

    // Warm up 45 frames so VBOs, shader pipelines & caches settle cleanly
    await new Promise((res) => {
      let left = 45;
      const step = () => { if (--left <= 0) res(); else requestAnimationFrame(step); };
      requestAnimationFrame(step);
    });

    const comp0 = loop.ui.getHud6aCompassTelemetry?.()?.domWriteCount || 0;
    const amb0 = loop.ui.getAmbushCalloutsTelemetry?.()?.domWriteCount || 0;
    const tb0 = loop.ui.getTankBadgesTelemetry?.()?.domWriteCount || 0;
    const fb0 = loop.ui.getFortBadgesTelemetry?.()?.domWriteCount || 0;
    const wpn0 = loop.ui.getHud6aWeaponTargetsTelemetry?.()?.domWriteCount || 0;

    // Measure 120 consecutive rAF frame deltas AND actual per-frame CPU/WebGL render times
    const { deltas, cpuSamples } = await new Promise((res) => {
      const arr = [];
      const cpu = [];
      let prev = performance.now();
      let count = 0;
      const step = (now) => {
        if (count > 0) {
          arr.push(now - prev);
          cpu.push(Number(r3d._lastRenderCpuMs || 0));
        }
        prev = now;
        count++;
        if (count > 120) res({ deltas: arr, cpuSamples: cpu });
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });

    const sorted = [...deltas].sort((a, b) => a - b);
    const p95FrameMs = +(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0).toFixed(2);
    const maxFrameMs = +(sorted[sorted.length - 1] || 0).toFixed(2);
    const avgFrameMs = +(deltas.reduce((s, x) => s + x, 0) / Math.max(1, deltas.length)).toFixed(2);
    const sortedCpu = [...cpuSamples].sort((a, b) => a - b);
    const p95RenderCpuMs = +(sortedCpu[Math.min(sortedCpu.length - 1, Math.floor(sortedCpu.length * 0.95))] || 0).toFixed(2);

    const comp1 = loop.ui.getHud6aCompassTelemetry?.()?.domWriteCount || 0;
    const amb1 = loop.ui.getAmbushCalloutsTelemetry?.()?.domWriteCount || 0;
    const tb1 = loop.ui.getTankBadgesTelemetry?.()?.domWriteCount || 0;
    const fb1 = loop.ui.getFortBadgesTelemetry?.()?.domWriteCount || 0;
    const wpn1 = loop.ui.getHud6aWeaponTargetsTelemetry?.()?.domWriteCount || 0;

    // HUD overlap check across visible HUD panels & badges
    const hudIds = ['hud6a-tl', 'hud6a-compass', 'hud6a-tr', 'hud6a-card', 'hud6a-bar', 'hud6a-br'];
    const rects = [];
    for (const id of hudIds) {
      const el = document.getElementById(id);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.height > 1) rects.push({ id, r });
    }
    let hudOverlapCount = 0;
    let outOfBounds = 0;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    for (let i = 0; i < rects.length; i++) {
      const a = rects[i].r;
      if (a.left < -2 || a.top < -2 || a.right > vw + 2 || a.bottom > vh + 2) outOfBounds++;
      for (let j = i + 1; j < rects.length; j++) {
        const b = rects[j].r;
        const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        if (ix > 2 && iy > 2) hudOverlapCount++;
      }
    }

    const vfxTel = r3d.getWeaponVfxTelemetry?.() || {};
    const dense = r3d.vfx?.getDenseCombatStats?.() || { smokeCount: 0, maxSmoke: 96 };
    const scTel = r3d.getSquadCamTelemetry?.() || {};
    const s57 = r3d.getStage57Telemetry?.() || {};

    return {
      avgFrameMs,
      p95FrameMs,
      maxFrameMs,
      p95RenderCpuMs,
      idleHudDomWrites: (comp1 - comp0) + (amb1 - amb0) + (tb1 - tb0) + (fb1 - fb0) + (wpn1 - wpn0),
      hudOverlapCount,
      outOfBounds,
      vboSubDataReady: Boolean(vfxTel.vboSubDataReady),
      maxSmoke: dense.maxSmoke || 96,
      smokeCount: dense.smokeCount || 0,
      floatingObjectsCount: s57.floatingObjectsCount || 0,
      unitYellowTintCount: scTel.unitYellowTintCount || 0,
      injuredUnitYellowTintCount: scTel.injuredUnitYellowTintCount || 0,
      yellowGroundLineCount: scTel.yellowGroundLineCount || 0,
      ambushXrayStaticBatched: Boolean(s57.ambushXrayStaticBatched),
      lastRenderCpuMs: s57.lastRenderCpuMs || 0,
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // ASSERTIONS
  // ═══════════════════════════════════════════════════════════════════════
  // Node 1
  assert(node1Audit.hitYellow === 0 && node1Audit.hitInjuredYellow === 0, `Yellow tint during hit must be 0: ${JSON.stringify(node1Audit)}`);
  assert(node1Audit.ms500Yellow === 0 && node1Audit.ms500InjuredYellow === 0, `Yellow tint at +500ms must be 0: ${JSON.stringify(node1Audit)}`);
  assert(node1Audit.ms2000Yellow === 0 && node1Audit.ms2000InjuredYellow === 0, `Yellow tint at +2000ms must be 0: ${JSON.stringify(node1Audit)}`);
  assert(node1Audit.floatingObjectsCount === 0, `floatingObjectsCount must be 0, got ${node1Audit.floatingObjectsCount}`);
  assert(node1Audit.yellowGroundLineCount === 0 && node1Audit.yellowTileEdgeBarCount === 0, `yellowGroundLineCount/edgeBar must be 0: ${JSON.stringify(node1Audit)}`);

  // Node 2.1 — OP Variant 1
  assert(rigAudit.opVariant1Active === true && rigAudit.opCrewCount === 2 && rigAudit.opOpenTopAndRear === true, `OP Variant 1 rig check failed: ${JSON.stringify(rigAudit)}`);
  assert(Math.abs(rigAudit.opMinY) <= 0.015 && rigAudit.opHasXrayLegs === true, `OP minY/xrayLegs failed: ${JSON.stringify(rigAudit)}`);
  assert(opAudit.found === true && opAudit.opBaseCurtainActive === true && opAudit.opLegXrayDraws >= 1 && opAudit.opBadgeVisible === true && opAudit.opBadgeHasSvg === true && opAudit.opBadgeHasText === false, `OP runtime audit failed: ${JSON.stringify(opAudit)}`);

  // Node 2.2 — Fiber Variant 3
  assert(rigAudit.fiberVariant3Active === true && rigAudit.fiberCrewCount === 2 && rigAudit.fiberCanopyOpen4Sides === true && rigAudit.fiberThreadSegmentsMeta >= 4, `Fiber Variant 3 rig check failed: ${JSON.stringify(rigAudit)}`);
  assert(Math.abs(rigAudit.fiberMinY) <= 0.015 && rigAudit.fiberHasXrayLegs === true, `Fiber minY/xrayLegs failed: ${JSON.stringify(rigAudit)}`);
  assert(rigAudit.droneClearance >= 0.30 && rigAudit.droneClearance <= 0.50 && rigAudit.droneOscDelta >= 0.01, `Fiber drone hover clearance/osc failed: ${JSON.stringify(rigAudit)}`);
  assert(fiberAudit.found === true && fiberAudit.fiberThreadSegments >= 4 && fiberAudit.fiberDroneHoverActive === true && fiberAudit.fiberBaseCurtainActive === true && fiberAudit.fiberLegXrayDraws >= 1 && fiberAudit.fiberBadgeVisible === true && fiberAudit.fiberBadgeHasSvg === true && fiberAudit.fiberBadgeHasText === false, `Fiber runtime audit failed: ${JSON.stringify(fiberAudit)}`);

  // Node 3.2 — MBT Idle Duty Turret Scan +-12 deg + Cope Cage + Diesel Cap
  assert(tankScanAudit.found === true && tankScanAudit.tankIdleTurretScanActive === true && tankScanAudit.tankCagePresent === true, `MBT idle turret scan/cage failed: ${JSON.stringify(tankScanAudit)}`);
  assert(tankScanAudit.tankIdleTurretScanSpanDeg >= 1.5 && Math.abs(tankScanAudit.tankIdleTurretScanMinDeg) <= 12.2 && Math.abs(tankScanAudit.tankIdleTurretScanMaxDeg) <= 12.2, `MBT idle turret scan bounds (+-12 deg) failed: ${JSON.stringify(tankScanAudit)}`);
  assert(tankScanAudit.tankBaseCurtainActive === true && tankScanAudit.tankBadgeVisible === true && tankScanAudit.maxSmoke <= 96 && tankScanAudit.smokeCount <= 96, `MBT curtain/badge/smoke failed: ${JSON.stringify(tankScanAudit)}`);
  if (width === 1280 && height === 720) {
    assert(tankScanAudit.endLbl === 'END TURN', `1280x720 EN END TURN label mismatch: ${tankScanAudit.endLbl}`);
  }

  // Node 3.1 — Solo 120f FPS & Global Invariants
  // On a 60.00 Hz VSync display (1000/60 = 16.667ms; about:blank p95 = 16.8ms), 0-drop VSync yields p95 <= 16.85ms
  // while actual per-frame WebGL CPU work (p95RenderCpuMs) stays well below 8.0ms (leaving >14ms headroom!).
  assert(perfAudit.ambushXrayStaticBatched === false, `ambushXrayStaticBatched expected false (removed in Stage 5.16c)`);
  assert(perfAudit.p95FrameMs <= 16.85 && perfAudit.p95RenderCpuMs <= 8.0, `solo p95FrameMs=${perfAudit.p95FrameMs}ms (limit <=16.85ms VSync), p95RenderCpuMs=${perfAudit.p95RenderCpuMs}ms (limit <=8.0ms)`);
  assert(perfAudit.maxFrameMs <= 22.0, `solo maxFrameMs must be <= 22.0ms, got ${perfAudit.maxFrameMs}`);
  assert(perfAudit.idleHudDomWrites === 0, `idleHudDomWrites must be 0, got ${perfAudit.idleHudDomWrites}`);
  assert(perfAudit.hudOverlapCount === 0 && perfAudit.outOfBounds === 0, `HUD overlap/oob=${perfAudit.hudOverlapCount}/${perfAudit.outOfBounds}`);
  assert(perfAudit.vboSubDataReady === true, `vboSubDataReady must be true`);
  assert(perfAudit.maxSmoke <= 96 && perfAudit.smokeCount <= 96, `Smoke cap exceeded: ${perfAudit.smokeCount}/${perfAudit.maxSmoke}`);
  assert(perfAudit.floatingObjectsCount === 0, `floatingObjectsCount must be 0, got ${perfAudit.floatingObjectsCount}`);
  assert(perfAudit.unitYellowTintCount === 0 && perfAudit.injuredUnitYellowTintCount === 0, `Yellow tint must be 0`);
  assert(perfAudit.yellowGroundLineCount === 0, `yellowGroundLineCount must be 0, got ${perfAudit.yellowGroundLineCount}`);
  assert(perfAudit.glError === 0, `glError must be 0, got ${perfAudit.glError}`);
  assert(cdnHits === 0, `cdnHits must be 0, got ${cdnHits}`);
  assert(pageErrors.length === 0, `pageErrors: ${pageErrors.join(' | ')}`);
  assert(consoleErrors.length === 0, `consoleErrors: ${consoleErrors.join(' | ')}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    cdnHits,
    rigAudit,
    node1Audit,
    opAudit,
    fiberAudit,
    tankScanAudit,
    perfAudit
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
    const res1080 = await runStage57ViewportAudit(browser, url, 1920, 1080);
    const res720 = await runStage57ViewportAudit(browser, url, 1280, 720);
    const allFailures = [...res1080.failures, ...res720.failures];
    const summary = {
      ok: allFailures.length === 0,
      results: [res1080, res720],
      failures: allFailures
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

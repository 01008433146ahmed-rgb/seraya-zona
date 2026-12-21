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
const SHOT_DIR = process.env.STAGE51_SHOT_DIR || '';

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

async function runStage51ViewportAudit(browser, url, width, height) {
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

  const startFreshDemo = async () => {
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
      const r3d = loop.renderer.renderer3d;
      r3d.exitSquadCam?.();
      r3d._squadCam = null;
      loop.uiState.squadCamActive = false;
      loop._recomputeHighlights();
      loop.ui.updateHud(loop.state, loop.uiState);
    });
    await page.waitForTimeout(380);
  };

  await startFreshDemo();

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 2A: OVERVIEW — ALL 4 AMBUSH BUILDINGS WITH RED ROOFS & FRAMES
  // ═══════════════════════════════════════════════════════════════════════
  const overviewAmbush = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    // Frame overview slightly tilted so all 4 ambush roofs & perimeter frames are crystal clear
    r3d.camera.targetX = r3d.camera.goalX = 13.5;
    r3d.camera.targetY = r3d.camera.goalY = 0.0;
    r3d.camera.targetZ = r3d.camera.goalZ = 11.8;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.0;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.92;
    r3d.camera.distance = r3d.camera.goalDistance = 24.0;
    for (let f = 0; f < 14; f++) await new Promise((r) => requestAnimationFrame(r));

    const t0 = r3d.getAmbushHexTelemetry();
    const rbStart = t0.ambushHexRebuildCount || 0;
    let pulseMin = t0.ambushHexPulseAlpha;
    let pulseMax = t0.ambushHexPulseAlpha;
    const tStart = performance.now();
    // Sample across ~1.65s (covers > half of 3.0s sinusoidal period)
    while (performance.now() - tStart < 1650) {
      await new Promise((r) => requestAnimationFrame(r));
      const tk = r3d.getAmbushHexTelemetry();
      if (tk.ambushHexPulseAlpha < pulseMin) pulseMin = tk.ambushHexPulseAlpha;
      if (tk.ambushHexPulseAlpha > pulseMax) pulseMax = tk.ambushHexPulseAlpha;
    }
    const tEnd = r3d.getAmbushHexTelemetry();
    const sk = r3d.getInfantrySkeletonTelemetry?.() || {};
    return {
      ambushHexBuildingsInitial: t0.ambushHexBuildingsCount,
      ambushRoofBuildingsInitial: t0.ambushRoofBuildingsCount,
      ambushRoofSegmentsInitial: t0.ambushRoofSegmentsCount,
      ambushHexPulseMin: +pulseMin.toFixed(4),
      ambushHexPulseMax: +pulseMax.toFixed(4),
      ambushHexPulseDelta: +(pulseMax - pulseMin).toFixed(4),
      ambushHexRebuildCountDelta: (tEnd.ambushHexRebuildCount || 0) - rbStart,
      floatingObjectsCount: sk.floatingCount || 0,
      idleArrows: r3d._lastOverlayCounts?.totalMapArrows3d ?? 0,
      glError: r3d.gl?.getError?.() ?? 0
    };
  });

  if (SHOT_DIR && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    // Wait near pulse peak (>= 1.10) for crisp Overview roof screenshot
    for (let k = 0; k < 30; k++) {
      const a = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getAmbushHexTelemetry().ambushHexPulseAlpha);
      if (a >= 1.10) break;
      await page.waitForTimeout(80);
    }
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage51_overview_ambush_roofs_1920x1080.png'), type: 'png' });
  }

  // Neutralize 1 ambush garrison & verify roof + facade count drops 4 -> 3, then restart -> 4!
  const neutralizeAndRestart = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const garrison = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'inf' && u.x === 1 && u.y === 6);
    if (garrison) {
      garrison.hp = 0;
      garrison.alive = false;
    }
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterNeutralize = r3d.getAmbushHexTelemetry();
    const afterNeutralizeRoof = afterNeutralize.ambushRoofBuildingsCount;
    const afterNeutralizeBldgs = afterNeutralize.ambushHexBuildingsCount;

    // Restart match and verify all 4 ambush buildings + roofs restore cleanly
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
    r3d.exitSquadCam?.();
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    loop._recomputeHighlights();
    loop.ui.updateHud(loop.state, loop.uiState);
    for (let f = 0; f < 12; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterRestart = r3d.getAmbushHexTelemetry();
    return {
      ambushRoofAfterNeutralize: afterNeutralizeRoof,
      ambushBldgsAfterNeutralize: afterNeutralizeBldgs,
      ambushRoofAfterRestart: afterRestart.ambushRoofBuildingsCount,
      ambushBldgsAfterRestart: afterRestart.ambushHexBuildingsCount
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 2B: SQUADCAM — BRIGHT AMBUSH HEX & WINDOW BRACKETS ON DARK BRICK
  // ═══════════════════════════════════════════════════════════════════════
  await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) {
      u1.x = 2;
      u1.y = 8;
      u1.ap = 5;
      u1.acted = false;
      u1.attacked = false;
    }
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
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
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 16; f++) await new Promise((r) => requestAnimationFrame(r));
  });

  if (SHOT_DIR && width === 1920) {
    for (let k = 0; k < 30; k++) {
      const a = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getAmbushHexTelemetry().ambushHexPulseAlpha);
      if (a >= 1.10) break;
      await page.waitForTimeout(80);
    }
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage51_squadcam_ambush_hex_bright_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 1: RANGE & DAMAGE BALANCE (RPG=3, GRENADE=2, TANK 2-HIT KILL, GRENADE <= 15)
  // ═══════════════════════════════════════════════════════════════════════
  const balanceAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.uid === 1);
    const tnk = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
    const amb1 = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'inf' && u.x === 1 && u.y === 6);

    // 1. Place squad at (2, 6) -> distance 4 from tank at (2, 2): verify RPG max=3 banner (NO "1 кл")
    u1.x = 2; u1.y = 6; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.ammo = 6;
    loop.setAssaultWeaponMode('rpg');
    const rpgDist4Blocked = (loop.uiState.targetCallouts?.blocked || []).find((b) => b.x === 2 && b.y === 2) || null;
    const rpgMaxRange = loop.uiState.attackRangeGrid?.maxRange || 0;

    // 2. Place squad at (2, 5) -> distance 3 from tank at (2, 2):
    //    - RPG MUST be in range (available, NOT blocked!)
    //    - Grenade MUST be out_of_range with max === 2 (NO "1 кл")
    u1.x = 2; u1.y = 5; u1.ap = 5; u1.acted = false; u1.attacked = false;
    loop.setAssaultWeaponMode('grenade');
    const grenMaxRange = loop.uiState.attackRangeGrid?.maxRange || 0;
    const grenDist3Blocked = (loop.uiState.targetCallouts?.blocked || []).find((b) => b.x === 2 && b.y === 2) || null;

    // Also verify RPG can hit ambush house at (1, 6) from (2, 8) (Manhattan dist = 3, NOT stepping adjacent!)
    u1.x = 2; u1.y = 8; u1.ap = 5; u1.acted = false; u1.attacked = false;
    loop.setAssaultWeaponMode('rpg');
    const rpgAmbushDist3Avail = Boolean((loop.uiState.targetCallouts?.available || []).some((a) => a.x === 1 && a.y === 6));
    // And Grenade can hit ambush house at (1, 6) from (2, 7) (Manhattan dist = 2, NOT stepping adjacent!)
    u1.x = 2; u1.y = 7; u1.ap = 5; u1.acted = false; u1.attacked = false;
    loop.setAssaultWeaponMode('grenade');
    const grenAmbushDist2Avail = Boolean((loop.uiState.targetCallouts?.available || []).some((a) => a.x === 1 && a.y === 6));

    // 3. Test Frag Grenade vs Tank from dist = 2: (2, 4) -> (2, 2)
    u1.x = 2; u1.y = 4; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.ammo = 6;
    const tankInitialHp = tnk.hp;
    const tankMaxHp = tnk.maxHp;
    loop.setAssaultWeaponMode('grenade');
    const grenTankCallout = (loop.uiState.targetCallouts?.available || []).find((a) => a.x === 2 && a.y === 2) || null;
    s.pendingCombat = { attackerId: u1.uid, defenderId: tnk.uid, tx: 2, ty: 2, preview: { valid: true, expectedDamage: grenTankCallout?.expectedDamage || 12 } };
    loop.confirmCombat();
    const grenadeTankDmg = tankInitialHp - tnk.hp;

    // Restore tank to full HP for exact 2-hit RPG-7 test from distance 3: (2, 5) -> (2, 2)
    tnk.hp = tankMaxHp;
    tnk.alive = true;
    tnk.fireVectorsThisTurn = [];
    u1.x = 2; u1.y = 5; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.ammo = 6;
    loop.selectUnitById(1, { forceCenter: true });
    loop.setAssaultWeaponMode('rpg');
    const rpgTankDist3Avail = Boolean((loop.uiState.targetCallouts?.available || []).some((a) => a.x === 2 && a.y === 2));
    const rpgTankDist3Blocked = Boolean((loop.uiState.targetCallouts?.blocked || []).some((b) => b.x === 2 && b.y === 2));
    const u1PosBeforeRpg = { x: u1.x, y: u1.y };

    // Direct RPG Shot #1 from dist 3
    s.pendingCombat = { attackerId: u1.uid, defenderId: tnk.uid, tx: 2, ty: 2, preview: { valid: true, expectedDamage: 65 } };
    loop.confirmCombat();
    const tankHpAfterOneRpg = tnk.hp;
    const u1PosAfterRpg1 = { x: u1.x, y: u1.y };

    // Direct RPG Shot #2 from dist 3
    u1.ap = 5; u1.acted = false; u1.attacked = false;
    loop.selectUnitById(1, { forceCenter: true });
    loop.setAssaultWeaponMode('rpg');
    s.pendingCombat = { attackerId: u1.uid, defenderId: tnk.uid, tx: 2, ty: 2, preview: { valid: true, expectedDamage: 65 } };
    loop.confirmCombat();
    const tankHpAfterTwoRpg = Math.max(0, tnk.hp);
    const tankDestroyedAfterTwoRpg = Boolean(!tnk.alive && tankHpAfterTwoRpg === 0);

    // Check AP costs unchanged (2/2/3)
    const apCosts = ['mg', 'grenade', 'rpg'].map((id) => document.getElementById(`hud6a-w-${id}-ap`)?.textContent?.trim() || '');

    return {
      rpgMaxRange,
      grenMaxRange,
      rpgDist4BlockedReason: rpgDist4Blocked?.reason || null,
      rpgDist4BlockedMax: rpgDist4Blocked?.reasonParams?.max || 0,
      grenDist3BlockedReason: grenDist3Blocked?.reason || null,
      grenDist3BlockedMax: grenDist3Blocked?.reasonParams?.max || 0,
      rpgAmbushDist3Avail,
      grenAmbushDist2Avail,
      rpgTankDist3Avail,
      rpgTankDist3Blocked,
      stayedAtDist3: u1PosBeforeRpg.x === u1PosAfterRpg1.x && u1PosBeforeRpg.y === u1PosAfterRpg1.y,
      tankMaxHp,
      grenadeTankDmg,
      tankHpAfterOneRpg,
      tankHpAfterTwoRpg,
      tankDestroyedAfterTwoRpg,
      apCosts,
      amb1Alive: Boolean(amb1?.alive)
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 3: IDLE 120-FRAME PERF + ACTIVE COMBAT PERF (GRENADE + RPG) & ZERO WHITE FLAT DEBRIS
  // ═══════════════════════════════════════════════════════════════════════
  await startFreshDemo();
  await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    u1.x = 2; u1.y = 4; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.ammo = 6;
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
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
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 24; f++) await new Promise((r) => requestAnimationFrame(r));
  });

  // 3A. 120-frame solo idle perf budget
  const idlePerf = await page.evaluate(async () => {
    const dts = [];
    let prev = 0;
    for (let i = 0; i < 126; i++) {
      const ts = await new Promise((r) => requestAnimationFrame(r));
      if (prev > 0 && i >= 6) dts.push(ts - prev);
      prev = ts;
    }
    dts.sort((a, b) => a - b);
    return {
      samples: dts.length,
      idleP95FrameMs: +dts[Math.min(dts.length - 1, Math.floor(dts.length * 0.95))].toFixed(2),
      idleMaxFrameMs: +dts[dts.length - 1].toFixed(2)
    };
  });

  // 3B. Combat frame measurement during consecutive Grenade + RPG-7 shots & detonations!
  const combatPerf = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    const tnk = s.units.find((u) => u && u.typeId === 'tnk');
    const dts = [];
    let maxSmoke = 0;
    let maxWhiteFlatDebris = 0;
    let maxYellowTint = 0;

    await new Promise((resolve) => {
      let frame = 0;
      let prevTs = 0;
      const step = (ts) => {
        if (prevTs > 0 && frame >= 4) {
          dts.push(ts - prevTs);
        }
        prevTs = ts;

        if (frame === 8) {
          // Shot 1: Frag Grenade from (2, 4) -> (2, 2) (dist 2)
          u1.x = 2; u1.y = 4; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.ammo = 6;
          tnk.hp = tnk.maxHp; tnk.alive = true;
          loop.selectUnitById(1, { forceCenter: false });
          loop.setAssaultWeaponMode('grenade');
          s.pendingCombat = { attackerId: u1.uid, defenderId: tnk.uid, tx: 2, ty: 2, preview: { valid: true, expectedDamage: 12 } };
          loop.confirmCombat();
        } else if (frame === 85) {
          // Shot 2: RPG-7 from (2, 5) -> (2, 2) (dist 3)
          u1.x = 2; u1.y = 5; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.ammo = 6;
          tnk.hp = tnk.maxHp; tnk.alive = true;
          loop.selectUnitById(1, { forceCenter: false });
          loop.setAssaultWeaponMode('rpg');
          s.pendingCombat = { attackerId: u1.uid, defenderId: tnk.uid, tx: 2, ty: 2, preview: { valid: true, expectedDamage: 65 } };
          loop.confirmCombat();
        }

        const ds = r3d.vfx?.getDenseCombatStats?.() || {};
        const s2 = r3d.vfx?.getStage2ImpactTelemetry?.() || {};
        const ah = r3d.getAmbushHexTelemetry?.() || {};
        if ((ds.smokeCount || 0) > maxSmoke) maxSmoke = ds.smokeCount;
        const wf = Math.max(ds.whiteFlatDebrisCount || 0, s2.whiteFlatDebrisCount || 0);
        if (wf > maxWhiteFlatDebris) maxWhiteFlatDebris = wf;
        if ((ah.unitYellowTintCount || 0) > maxYellowTint) maxYellowTint = ah.unitYellowTintCount;

        frame++;
        if (frame < 180) requestAnimationFrame(step);
        else resolve();
      };
      requestAnimationFrame(step);
    });

    dts.sort((a, b) => a - b);
    const vfxTel = r3d.getWeaponVfxTelemetry?.() || {};
    return {
      samples: dts.length,
      combatP95FrameMs: +dts[Math.min(dts.length - 1, Math.floor(dts.length * 0.95))].toFixed(2),
      combatMaxFrameMs: +dts[dts.length - 1].toFixed(2),
      maxSmoke,
      maxSmokeCap: r3d.vfx?.getDenseCombatStats?.()?.maxSmoke || 96,
      whiteFlatDebrisCount: maxWhiteFlatDebris,
      unitYellowTintCount: maxYellowTint,
      vboSubDataReady: Boolean(vfxTel.vboSubDataReady),
      glError: r3d.gl?.getError?.() ?? 0
    };
  });

  // Capture clean RPG blast screenshot from dist 3 (1920x1080) right at detonation!
  if (SHOT_DIR && width === 1920) {
    await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const u1 = s.units.find((u) => u && u.uid === 1);
      const tnk = s.units.find((u) => u && u.typeId === 'tnk');
      u1.x = 2; u1.y = 5; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.ammo = 6;
      tnk.hp = tnk.maxHp; tnk.alive = true;
      loop.selectUnitById(1, { forceCenter: true });
      loop.enterSquadCam?.(1, { instant: true });
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      loop.setAssaultWeaponMode('rpg');
      for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
      r3d.spawnAssaultWeaponFx3D(s, 'rpg', 2, 5, 2, 2, { attackerUid: 1, targetTypeId: 'tnk' });
    });
    await page.waitForTimeout(1055);
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage51_rpg_grenade_clean_blast_1920x1080.png'), type: 'png' });
  }

  // Assertions
  assert(balanceAudit.rpgMaxRange === 3, `RPG-7 max range must be 3, got ${balanceAudit.rpgMaxRange}`);
  assert(balanceAudit.grenMaxRange === 2, `Grenade max range must be 2, got ${balanceAudit.grenMaxRange}`);
  assert(balanceAudit.rpgDist4BlockedReason === 'out_of_range' && balanceAudit.rpgDist4BlockedMax === 3, `RPG dist 4 blocked banner must cite max 3, got ${JSON.stringify(balanceAudit)}`);
  assert(balanceAudit.grenDist3BlockedReason === 'out_of_range' && balanceAudit.grenDist3BlockedMax === 2, `Grenade dist 3 blocked banner must cite max 2, got ${JSON.stringify(balanceAudit)}`);
  assert(balanceAudit.rpgAmbushDist3Avail, `RPG must reach ambush building at dist 3 without entering ambush`);
  assert(balanceAudit.grenAmbushDist2Avail, `Grenade must reach ambush building at dist 2 without stepping adjacent`);
  assert(balanceAudit.rpgTankDist3Avail && !balanceAudit.rpgTankDist3Blocked && balanceAudit.stayedAtDist3, `RPG must fire at tank from dist 3 without OOR banner or forced move`);
  assert(balanceAudit.tankHpAfterOneRpg > 0, `Tank must survive 1 frontal RPG hit (hp=${balanceAudit.tankHpAfterOneRpg})`);
  assert(balanceAudit.tankHpAfterTwoRpg === 0 && balanceAudit.tankDestroyedAfterTwoRpg === true, `Tank must be destroyed after 2 direct RPG hits (hp=${balanceAudit.tankHpAfterTwoRpg}, killed=${balanceAudit.tankDestroyedAfterTwoRpg})`);
  assert(balanceAudit.grenadeTankDmg > 0 && balanceAudit.grenadeTankDmg <= 15, `Grenade vs tank must stay weak (1..15), got ${balanceAudit.grenadeTankDmg}`);

  assert(overviewAmbush.ambushHexBuildingsInitial === 4, `Expected 4 active ambush facade buildings, got ${overviewAmbush.ambushHexBuildingsInitial}`);
  assert(overviewAmbush.ambushRoofBuildingsInitial === 4, `Expected 4 active ambush roof buildings, got ${overviewAmbush.ambushRoofBuildingsInitial}`);
  assert(overviewAmbush.ambushHexPulseMin >= 0.75, `ambushHexPulseMin must be >= 0.75, got ${overviewAmbush.ambushHexPulseMin}`);
  assert(overviewAmbush.ambushHexRebuildCountDelta === 0, `ambushHexRebuildCountDelta must be 0, got ${overviewAmbush.ambushHexRebuildCountDelta}`);
  assert(neutralizeAndRestart.ambushRoofAfterNeutralize === 3, `ambushRoofAfterNeutralize must be 3, got ${neutralizeAndRestart.ambushRoofAfterNeutralize}`);
  assert(neutralizeAndRestart.ambushRoofAfterRestart === 4, `ambushRoofAfterRestart must be 4, got ${neutralizeAndRestart.ambushRoofAfterRestart}`);
  assert(overviewAmbush.floatingObjectsCount === 0, `floatingObjectsCount must be 0, got ${overviewAmbush.floatingObjectsCount}`);
  assert(overviewAmbush.idleArrows === 0, `idleArrows must be 0, got ${overviewAmbush.idleArrows}`);

  assert(idlePerf.idleP95FrameMs <= 17.0, `idleP95FrameMs must be <= 17.0ms, got ${idlePerf.idleP95FrameMs}`);
  assert(combatPerf.combatP95FrameMs <= 17.0, `combatP95FrameMs must be <= 17.0ms, got ${combatPerf.combatP95FrameMs}`);
  assert(combatPerf.combatMaxFrameMs <= 28.0, `combatMaxFrameMs must be <= 28.0ms, got ${combatPerf.combatMaxFrameMs}`);
  assert(combatPerf.whiteFlatDebrisCount === 0, `whiteFlatDebrisCount must be 0, got ${combatPerf.whiteFlatDebrisCount}`);
  assert(combatPerf.maxSmoke <= 96 && combatPerf.maxSmokeCap <= 96, `Smoke cap exceeded: ${combatPerf.maxSmoke}/${combatPerf.maxSmokeCap}`);
  assert(combatPerf.unitYellowTintCount === 0, `unitYellowTintCount must be 0, got ${combatPerf.unitYellowTintCount}`);
  assert(combatPerf.vboSubDataReady === true, `vboSubDataReady must be true`);
  assert(overviewAmbush.glError === 0 && combatPerf.glError === 0, `glError must be 0`);
  assert(cdnHits === 0, `cdnHits must be 0, got ${cdnHits}`);
  assert(pageErrors.length === 0, `pageErrors=${JSON.stringify(pageErrors)}`);
  assert(consoleErrors.length === 0, `consoleErrors=${JSON.stringify(consoleErrors)}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      ...balanceAudit,
      ...overviewAmbush,
      ...neutralizeAndRestart,
      ...idlePerf,
      ...combatPerf,
      cdnHits,
      errors: pageErrors.length + consoleErrors.length
    }
  };
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    console.error('ERROR: dist/index.html missing — run node scripts/build_vkplay.mjs first.');
    process.exit(1);
  }
  if (SHOT_DIR) fs.mkdirSync(SHOT_DIR, { recursive: true });

  const { server, url } = await startStaticServer(DIST_DIR);
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const r1080 = await runStage51ViewportAudit(browser, url, 1920, 1080);
    const r720 = await runStage51ViewportAudit(browser, url, 1280, 720);
    const report = { ok: r1080.ok && r720.ok, results: [r1080, r720] };
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

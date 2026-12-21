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
const SHOT_DIR = process.env.STAGE4B_SHOT_DIR || '';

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

async function runStage4BViewportAudit(browser, url, width, height) {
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

  // Launch Bakhmut Polygon (/demo/)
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
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) {
      u1.x = 2;
      u1.y = 10;
      u1.ap = 6;
      u1.acted = false;
      u1.entrenched = false;
      u1.grenades = 3;
      u1.rpgRounds = 3;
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
    r3d.resetStage4BTelemetry();
  });
  await page.waitForTimeout(350);

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  let peakSmoke = 0;
  let peakYellowTint = 0;

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 1A: GRENADE PARABOLIC ARC + GROUND BOUNCE + FRAGMENTATION BLAST
  // ═══════════════════════════════════════════════════════════════════════
  await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    // Frame squad at (2, 10) throwing north to (2, 7) from clear side-quarter view so arc, bounce & blast read cleanly!
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    r3d.camera.bypassBoundsClamp = true;
    r3d.camera.targetX = r3d.camera.goalX = (2 + 0.5) * 2.0;
    r3d.camera.targetY = r3d.camera.goalY = 0.78;
    r3d.camera.targetZ = r3d.camera.goalZ = (8.4 + 0.5) * 2.0;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.72;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.36;
    r3d.camera.distance = r3d.camera.goalDistance = 6.2;
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
    r3d.resetStage4BTelemetry();
    r3d.spawnAssaultWeaponFx3D(s, 'grenade', 2, 10, 2, 7, { attackerUid: 1 });
  });

  // Sample during flight/arc (~520ms)
  const grenMid = await page.evaluate(async () => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    let arcSeen = false;
    let bounceSeen = 0;
    let maxSmk = 0;
    let maxYel = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 520) {
      await new Promise((r) => requestAnimationFrame(r));
      const t = r3d.getStage4BTelemetry();
      if (t.grenadeArcActive) arcSeen = true;
      if (t.grenadeBounceCount > bounceSeen) bounceSeen = t.grenadeBounceCount;
      const d = r3d.vfx?.getDenseCombatStats?.();
      if ((d?.smokeCount || 0) > maxSmk) maxSmk = d.smokeCount;
      const yel = r3d.getAmbushHexTelemetry()?.unitYellowTintCount || 0;
      if (yel > maxYel) maxYel = yel;
    }
    return { arcSeen, bounceSeen, maxSmk, maxYel };
  });

  // Wait until bounce AND fragmentation detonation actually fire (handles clamped dt cleanly!)
  const grenEnd = await page.evaluate(async () => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    let arcSeen = false;
    let bounceSeen = r3d.getStage4BTelemetry().grenadeBounceCount;
    let detSeen = r3d.getStage4BTelemetry().grenadeDetonated;
    let maxSmk = 0;
    let maxYel = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 950) {
      await new Promise((r) => requestAnimationFrame(r));
      const t = r3d.getStage4BTelemetry();
      if (t.grenadeArcActive) arcSeen = true;
      if (t.grenadeBounceCount > bounceSeen) bounceSeen = t.grenadeBounceCount;
      if (t.grenadeDetonated) detSeen = true;
      const d = r3d.vfx?.getDenseCombatStats?.();
      if ((d?.smokeCount || 0) > maxSmk) maxSmk = d.smokeCount;
      const yel = r3d.getAmbushHexTelemetry()?.unitYellowTintCount || 0;
      if (yel > maxYel) maxYel = yel;
      if (detSeen && bounceSeen >= 1) break;
    }
    return { arcSeen, bounceSeen, detSeen, maxSmk, maxYel };
  });

  if (SHOT_DIR && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage4b_grenade_arc_and_blast_1920x1080.png'), type: 'png' });
  }

  const grenadeArcActive = Boolean(grenMid.arcSeen || grenEnd.arcSeen);
  const grenadeBounceCount = Math.max(grenMid.bounceSeen, grenEnd.bounceSeen);
  const grenadeDetonated = Boolean(grenEnd.detSeen);
  peakSmoke = Math.max(peakSmoke, grenMid.maxSmk, grenEnd.maxSmk);
  peakYellowTint = Math.max(peakYellowTint, grenMid.maxYel, grenEnd.maxYel);

  assert(grenadeArcActive, `Expected grenadeArcActive=true`);
  assert(grenadeBounceCount >= 1, `Expected grenadeBounceCount>=1, got ${grenadeBounceCount}`);
  assert(grenadeDetonated, `Expected grenadeDetonated=true`);

  // Wait for grenade blast to settle cleanly
  await page.waitForTimeout(700);

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 1B: RPG-7 BACKBLAST BEHIND REAR-LEFT GUNNER + PG-7V TRAIL + IMPACT
  // ═══════════════════════════════════════════════════════════════════════
  await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    // Frame squad at (2, 10) firing RPG-7 north toward enemy armor/avenue at (2, 5)
    r3d.camera.targetX = r3d.camera.goalX = (2 + 0.5) * 2.0;
    r3d.camera.targetY = r3d.camera.goalY = 0.72;
    r3d.camera.targetZ = r3d.camera.goalZ = (8.8 + 0.5) * 2.0;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.78;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.36;
    r3d.camera.distance = r3d.camera.goalDistance = 6.2;
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    r3d.spawnAssaultWeaponFx3D(s, 'rpg', 2, 10, 2, 5, { attackerUid: 1, targetTypeId: 'tnk' });
  });

  // Sample right across backblast ignition & mid-flight smoke trail (~300ms -> peak backblast + rocket in flight!)
  const rpgMid = await page.evaluate(async () => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    let bbSeen = false;
    let trailSeen = false;
    let maxSmk = 0;
    let maxYel = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 305) {
      await new Promise((r) => requestAnimationFrame(r));
      const t = r3d.getStage4BTelemetry();
      if (t.rpgBackblastTriggered) bbSeen = true;
      if (t.rpgTrailActive) trailSeen = true;
      const d = r3d.vfx?.getDenseCombatStats?.();
      if ((d?.smokeCount || 0) > maxSmk) maxSmk = d.smokeCount;
      const yel = r3d.getAmbushHexTelemetry()?.unitYellowTintCount || 0;
      if (yel > maxYel) maxYel = yel;
    }
    return { bbSeen, trailSeen, maxSmk, maxYel };
  });

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage4b_rpg_backblast_and_trail_1920x1080.png'), type: 'png' });
  }

  // Wait for RPG impact at ~1000ms
  const rpgEnd = await page.evaluate(async () => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    let impactSeen = false;
    let maxSmk = 0;
    let maxYel = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 820) {
      await new Promise((r) => requestAnimationFrame(r));
      const t = r3d.getStage4BTelemetry();
      if (t.rpgImpactTriggered) impactSeen = true;
      const d = r3d.vfx?.getDenseCombatStats?.();
      if ((d?.smokeCount || 0) > maxSmk) maxSmk = d.smokeCount;
      const yel = r3d.getAmbushHexTelemetry()?.unitYellowTintCount || 0;
      if (yel > maxYel) maxYel = yel;
      if (impactSeen && performance.now() - t0 > 700) break;
    }
    return { impactSeen, maxSmk, maxYel };
  });

  const rpgBackblastTriggered = Boolean(rpgMid.bbSeen);
  const rpgTrailActive = Boolean(rpgMid.trailSeen);
  const rpgImpactTriggered = Boolean(rpgEnd.impactSeen);
  peakSmoke = Math.max(peakSmoke, rpgMid.maxSmk, rpgEnd.maxSmk);
  peakYellowTint = Math.max(peakYellowTint, rpgMid.maxYel, rpgEnd.maxYel);

  assert(rpgBackblastTriggered, `Expected rpgBackblastTriggered=true`);
  assert(rpgTrailActive, `Expected rpgTrailActive=true`);
  assert(rpgImpactTriggered, `Expected rpgImpactTriggered=true`);

  await page.waitForTimeout(700);

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 2: ENEMY FIBER-OPTIC FPV FLIGHT + CONTINUOUS RIBBON + DETONATION
  // ═══════════════════════════════════════════════════════════════════════
  const fpvSetup = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const fpv = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'fpv_fiber');
    if (!fpv) return { found: false };
    // Stage FPV crew cleanly on open Street 1 avenue (2, 7) attacking south toward (2, 10) from unobstructed street-level quarter view!
    fpv.x = 2;
    fpv.y = 7;
    const fromX = fpv.x;
    const fromY = fpv.y;
    const toX = 2;
    const toY = 10;
    const midX = (2 + 0.5) * 2.0;
    const midZ = (8.4 + 0.5) * 2.0;
    r3d.camera.targetX = r3d.camera.goalX = midX;
    r3d.camera.targetY = r3d.camera.goalY = 1.15;
    r3d.camera.targetZ = r3d.camera.goalZ = midZ;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.42;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.28;
    r3d.camera.distance = r3d.camera.goalDistance = 5.2;
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    r3d.spawnFpvFiberFlight3D(s, fromX, fromY, toX, toY, { attackerUid: fpv.uid, durationMs: 1200 });
    return { found: true, fromX, fromY, toX, toY };
  });

  // Sample mid-flight (~580ms) and take Shot 3 showing banked drone + taut continuous fiber ribbon from spool!
  const fpvMid = await page.evaluate(async () => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    let flightSeen = false;
    let linkedSeen = false;
    let maxSmk = 0;
    let maxYel = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 580) {
      await new Promise((r) => requestAnimationFrame(r));
      const t = r3d.getStage4BTelemetry();
      if (t.fpvFlightActive) flightSeen = true;
      if (t.fpvFiberRibbonLinked) linkedSeen = true;
      const d = r3d.vfx?.getDenseCombatStats?.();
      if ((d?.smokeCount || 0) > maxSmk) maxSmk = d.smokeCount;
      const yel = r3d.getAmbushHexTelemetry()?.unitYellowTintCount || 0;
      if (yel > maxYel) maxYel = yel;
    }
    return { flightSeen, linkedSeen, maxSmk, maxYel };
  });

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage4b_fpv_flight_fiber_1920x1080.png'), type: 'png' });
  }

  // Wait for terminal dive + contact detonation + fiber settling (~1400ms total remaining)
  const fpvEnd = await page.evaluate(async () => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    let impactSeen = false;
    let maxSmk = 0;
    let maxYel = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 1450) {
      await new Promise((r) => requestAnimationFrame(r));
      const t = r3d.getStage4BTelemetry();
      if (t.fpvImpactTriggered) impactSeen = true;
      const d = r3d.vfx?.getDenseCombatStats?.();
      if ((d?.smokeCount || 0) > maxSmk) maxSmk = d.smokeCount;
      const yel = r3d.getAmbushHexTelemetry()?.unitYellowTintCount || 0;
      if (yel > maxYel) maxYel = yel;
    }
    return { impactSeen, maxSmk, maxYel };
  });

  const fpvFlightActive = Boolean(fpvMid.flightSeen);
  const fpvFiberRibbonLinked = Boolean(fpvMid.linkedSeen);
  const fpvImpactTriggered = Boolean(fpvEnd.impactSeen);
  peakSmoke = Math.max(peakSmoke, fpvMid.maxSmk, fpvEnd.maxSmk);
  peakYellowTint = Math.max(peakYellowTint, fpvMid.maxYel, fpvEnd.maxYel);

  assert(fpvSetup.found, `Expected enemy fpv_fiber crew on Bakhmut Polygon`);
  assert(fpvFlightActive, `Expected fpvFlightActive=true`);
  assert(fpvFiberRibbonLinked, `Expected fpvFiberRibbonLinked=true`);
  assert(fpvImpactTriggered, `Expected fpvImpactTriggered=true`);

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 3: KNIFE FIBER-OPTIC CUT + 2 SEVERED ENDS + TUMBLING DRONE CRASH
  // ═══════════════════════════════════════════════════════════════════════
  const knifeTrigger = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const ass = s.units.find((u) => u && u.uid === 1);
    const fpv = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'fpv_fiber');
    if (!ass || !fpv) return { ok: false };
    // Place assault squad strictly adjacent (Chebyshev dist = 1) to enemy fpv_fiber and frame close-up!
    ass.x = 2;
    ass.y = 9;
    ass.ap = 4;
    ass.acted = false;
    fpv.x = 2;
    fpv.y = 8;
    const cx = (2 + 0.5) * 2.0;
    const cz = (8.5 + 0.5) * 2.0;
    r3d.camera.targetX = r3d.camera.goalX = cx;
    r3d.camera.targetY = r3d.camera.goalY = 0.62;
    r3d.camera.targetZ = r3d.camera.goalZ = cz;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.58;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.34;
    r3d.camera.distance = r3d.camera.goalDistance = 3.8;
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const res = loop.executeAssaultKnifeCut(ass.uid, fpv.x, fpv.y);
    return { ok: Boolean(res?.ok), targetKilled: !fpv.alive };
  });

  // Sample right after the sever moment (~240ms: blade follow-through, 2 visibly separated falling fiber ends, drone mid-tumble!)
  const knifeMid = await page.evaluate(async () => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    let cutSeen = false;
    let maxEnds = 0;
    let maxSmk = 0;
    let maxYel = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 250) {
      await new Promise((r) => requestAnimationFrame(r));
      const t = r3d.getStage4BTelemetry();
      if (t.knifeCutTriggered) cutSeen = true;
      if (t.fiberSeveredEndsCount > maxEnds) maxEnds = t.fiberSeveredEndsCount;
      const d = r3d.vfx?.getDenseCombatStats?.();
      if ((d?.smokeCount || 0) > maxSmk) maxSmk = d.smokeCount;
      const yel = r3d.getAmbushHexTelemetry()?.unitYellowTintCount || 0;
      if (yel > maxYel) maxYel = yel;
    }
    return { cutSeen, maxEnds, maxSmk, maxYel };
  });

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage4b_knife_fiber_cut_crash_1920x1080.png'), type: 'png' });
  }

  // Wait for tumbling drone to hit ground (~620ms) and full animation to cleanly finish (~1100ms total)
  const knifeEnd = await page.evaluate(async () => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    let crashedSeen = false;
    let maxEnds = r3d.getStage4BTelemetry().fiberSeveredEndsCount;
    let maxSmk = 0;
    let maxYel = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 1050) {
      await new Promise((r) => requestAnimationFrame(r));
      const t = r3d.getStage4BTelemetry();
      if (t.fpvDroneCrashed) crashedSeen = true;
      if (t.fiberSeveredEndsCount > maxEnds) maxEnds = t.fiberSeveredEndsCount;
      const d = r3d.vfx?.getDenseCombatStats?.();
      if ((d?.smokeCount || 0) > maxSmk) maxSmk = d.smokeCount;
      const yel = r3d.getAmbushHexTelemetry()?.unitYellowTintCount || 0;
      if (yel > maxYel) maxYel = yel;
    }
    return { crashedSeen, maxEnds, maxSmk, maxYel };
  });

  const knifeCutTriggered = Boolean(knifeMid.cutSeen || knifeTrigger.ok);
  const fiberSeveredEndsCount = Math.max(knifeMid.maxEnds, knifeEnd.maxEnds);
  const fpvDroneCrashed = Boolean(knifeEnd.crashedSeen);
  peakSmoke = Math.max(peakSmoke, knifeMid.maxSmk, knifeEnd.maxSmk);
  peakYellowTint = Math.max(peakYellowTint, knifeMid.maxYel, knifeEnd.maxYel);

  assert(knifeTrigger.ok && knifeTrigger.targetKilled, `Expected executeAssaultKnifeCut ok & targetKilled`);
  assert(knifeCutTriggered, `Expected knifeCutTriggered=true`);
  assert(fiberSeveredEndsCount === 2, `Expected fiberSeveredEndsCount===2, got ${fiberSeveredEndsCount}`);
  assert(fpvDroneCrashed, `Expected fpvDroneCrashed=true`);

  // ═══════════════════════════════════════════════════════════════════════
  // IDLE POST-COMPLETION INVARIANTS (ZERO LEAKS, ZERO IDLE OVERHEAD!)
  // ═══════════════════════════════════════════════════════════════════════
  const idleAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const t4b = r3d.getStage4BTelemetry();
    const sc = r3d.getSquadCamTelemetry();
    const hex = r3d.getAmbushHexTelemetry();
    const dense = r3d.vfx?.getDenseCombatStats?.() || { smokeCount: 0, maxSmoke: 96 };
    return {
      idleActiveProjectiles: t4b.idleActiveProjectiles,
      floatingObjectsCount: sc.floatingObjectsCount,
      unitYellowTintCount: hex.unitYellowTintCount,
      smokeCount: dense.smokeCount,
      maxSmoke: dense.maxSmoke,
      vboSubDataReady: Boolean(r3d.vfx?._vboAlpha && r3d.vfx?._vboAdd),
      idleArrows: Number(loop.renderer._lastAimArrowDraws || 0),
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });

  peakSmoke = Math.max(peakSmoke, idleAudit.smokeCount);
  peakYellowTint = Math.max(peakYellowTint, idleAudit.unitYellowTintCount);

  assert(idleAudit.idleActiveProjectiles === 0, `Expected idleActiveProjectiles===0, got ${idleAudit.idleActiveProjectiles}`);
  assert(idleAudit.floatingObjectsCount === 0, `Expected floatingObjectsCount===0, got ${idleAudit.floatingObjectsCount}`);
  assert(peakYellowTint === 0 && idleAudit.unitYellowTintCount === 0, `Expected unitYellowTintCount===0, got peak=${peakYellowTint}`);
  assert(peakSmoke <= 96 && idleAudit.maxSmoke <= 96, `Expected maxSmoke<=96, got peakSmoke=${peakSmoke}/${idleAudit.maxSmoke}`);
  assert(idleAudit.vboSubDataReady === true, `Expected vboSubDataReady===true`);
  assert(idleAudit.glError === 0, `Expected glError===0, got ${idleAudit.glError}`);
  assert(cdnHits === 0, `Expected cdnHits===0, got ${cdnHits}`);
  assert(pageErrors.length === 0, `pageErrors=${JSON.stringify(pageErrors)}`);
  assert(consoleErrors.length === 0, `consoleErrors=${JSON.stringify(consoleErrors)}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      grenadeArcActive,
      grenadeBounceCount,
      grenadeDetonated,
      rpgBackblastTriggered,
      rpgTrailActive,
      rpgImpactTriggered,
      fpvFlightActive,
      fpvFiberRibbonLinked,
      fpvImpactTriggered,
      knifeCutTriggered,
      fiberSeveredEndsCount,
      fpvDroneCrashed,
      idleActiveProjectiles: idleAudit.idleActiveProjectiles,
      floatingObjectsCount: idleAudit.floatingObjectsCount,
      unitYellowTintCount: peakYellowTint,
      peakSmoke,
      maxSmoke: idleAudit.maxSmoke,
      vboSubDataReady: idleAudit.vboSubDataReady,
      idleArrows: idleAudit.idleArrows,
      glError: idleAudit.glError,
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
    const r1080 = await runStage4BViewportAudit(browser, url, 1920, 1080);
    const r720 = await runStage4BViewportAudit(browser, url, 1280, 720);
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

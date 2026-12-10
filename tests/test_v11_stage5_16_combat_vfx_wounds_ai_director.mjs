/**
 * Stage 5.16 Playwright Verification & Visual Audit:
 *   Node 1 — Collected infantry combat stance & distinct kneeling "Defend" posture without street sandbags
 *            (tacticalStanceReadabilityOk = true, defendStanceClearOk = true, streetSandbagPropCount = 0);
 *            complete removal of yellow/olive wound & suppression tinting replaced by grounded hit flinch duck + dust
 *            (yellowWoundTintCount = 0, yellowSuppressTintCount = 0, hitFlinchDuckOk = true);
 *            4-bracket visual squad count scaling with remaining HP (100..76%->4, 75..51%->3, 50..26%->2, 25..1%->1,
 *            woundedSquadCountScalesWithHpOk = true) and persistent dark matte charred wrecks with calm smoke within cap
 *            for destroyed MBT, EW, and OP (destroyedUnitWreckCount >= 1, wreckSmokeWithinCapOk = true).
 *   Node 2 — RPG-7 visible shooter, clean backblast plume without flat white asphalt triangles, real-surface trajectory,
 *            and grounded concrete dust & flash without mid-air black blob (rpgFlatWhiteTriangleDefectCount = 0,
 *            rpgFloatingBlackBlobCount = 0, rpgVisibleShooterOk = true, rpgTrajectoryToTargetOk = true,
 *            rpgImpactDustFlashOk = true); readable multi-shooter rifle/MG burst with synchronized muzzle flashes,
 *            fast tracers & impact dust (rifleBurstMuzzleFlashCount >= 2, rifleBurstTracerCount >= 3,
 *            rifleImpactDustOk = true); heavy grounded grenade landing without rubber bounce + readable blast
 *            (grenadeRubberBounceCount = 0, grenadeExplosionReadableOk = true).
 *   Node 3 — Strictly view-layer Three-Beat enemy turn & ambush window intercept director:
 *            Beat 1 (0.35..0.45s smooth camera shift to shooter/window), Beat 2 (window/muzzle flash + tracer +
 *            synchronous HP deduction & target flinch), Beat 3 (0.35s result hold), zero snap/jerk
 *            (aiDirectorThreeBeatOk = true, aiCamSnapJerkCount = 0, ambushWindowOriginVisibleOk = true).
 *   Preservation & Perf — Stage 5.14 & 5.15 invariants + solo 120f p95RenderCpuMs <= 2.2 ms, p95FrameMs <= 16.8 ms,
 *            maxFrameMs <= 22.0 ms, maxSmoke <= 96, glError = 0, cdnHits = 0, idleHudDomWrites = 0,
 *            hudOverlapCount = 0, hoverEyeDrift = 0.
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
const SHOT_DIR = path.join(ROOT, 'tmp', 'stage516_shots');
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
  await page.waitForTimeout(100);

  // =========================================================================
  // 1. STAGE 5.14 & 5.15 PRESERVATION (CLEAN OVERVIEW, 12-SEG HEADS, 0 SANDBAGS, 0 VOID VIEW, 0 HOVER DRIFT)
  // =========================================================================
  const preservationAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;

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
    for (let i = 0; i < 8; i++) await new Promise((r) => requestAnimationFrame(r));
    loop.renderer.render(s, loop.uiState);

    const tel514 = r3d.getStage514Telemetry();
    const tel515 = r3d.getStage515Telemetry();
    const markerStats = loop.renderer._lastUnitMarkerStats || {};
    r3d.camera.bypassBoundsClamp = false;

    // Enter SquadCam on left flank & verify inward auto-orientation + 0 hoverEyeDrift
    const leftX = (s.grid[8]?.[1] && s.grid[8][1].type === 'road') ? 1 : 2;
    u1.x = leftX;
    u1.y = 8;
    loop.selectUnitById(1, { forceCenter: true, silent: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam._smoothInit = false;
    }
    for (let i = 0; i < 42; i++) await new Promise((r) => requestAnimationFrame(r));
    const tel515Sq = r3d.getStage515Telemetry();
    const eyeBefore = [...r3d.camera.eyePos];
    for (const [hx, hy] of [[leftX, 7], [leftX, 6], [leftX + 1, 8]]) {
      s.hoverTile = { x: hx, y: hy };
      loop._lastHoverKey = '';
      loop._updateHoverContext();
      for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    }
    s.hoverTile = null;
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    const eyeAfter = [...r3d.camera.eyePos];
    const hoverEyeDrift = +Math.hypot(
      eyeAfter[0] - eyeBefore[0],
      eyeAfter[1] - eyeBefore[1],
      eyeAfter[2] - eyeBefore[2]
    ).toFixed(5);

    return {
      overviewReticleRingCount: (tel514.overviewReticleRingCount || 0) + (markerStats.selectedGoldenRingDrawn ? 1 : 0),
      roofHighlightBleedCount: tel514.roofHighlightBleedCount || 0,
      streetSandbagPropCount: tel515.streetSandbagPropCount ?? 0,
      smoothSoldierHeadGeoOk: Boolean(tel515.smoothSoldierHeadGeoOk),
      camOutOfBoundsVoidViewCount: tel515Sq.camOutOfBoundsVoidViewCount || 0,
      hoverEyeDrift
    };
  });

  assert(preservationAudit.overviewReticleRingCount === 0, `overviewReticleRingCount expected 0, got ${preservationAudit.overviewReticleRingCount}`);
  assert(preservationAudit.roofHighlightBleedCount === 0, `roofHighlightBleedCount expected 0, got ${preservationAudit.roofHighlightBleedCount}`);
  assert(preservationAudit.streetSandbagPropCount === 0, `streetSandbagPropCount expected 0, got ${preservationAudit.streetSandbagPropCount}`);
  assert(preservationAudit.smoothSoldierHeadGeoOk === true, `smoothSoldierHeadGeoOk expected true`);
  assert(preservationAudit.camOutOfBoundsVoidViewCount === 0, `camOutOfBoundsVoidViewCount expected 0, got ${preservationAudit.camOutOfBoundsVoidViewCount}`);
  assert(preservationAudit.hoverEyeDrift === 0, `hoverEyeDrift expected 0, got ${preservationAudit.hoverEyeDrift}`);

  // =========================================================================
  // 2. NODE 2.1: RPG-7 VISIBLE SHOOTER, CLEAN PLUME (0 WHITE TRIANGLES), TRAJECTORY & GROUNDED IMPACT (0 BLACK BLOB)
  // =========================================================================
  const rpgAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;

    const findOpenAvenue = () => {
      for (const gx of [5, 6, 7, 2, 8]) {
        const t7 = s.grid[7]?.[gx];
        const t6 = s.grid[6]?.[gx];
        const t5 = s.grid[5]?.[gx];
        if (
          t7 && t7.type === 'road' &&
          t6 && t6.type !== 'building' && t6.type !== 'urban_block' &&
          t5 && t5.type !== 'water'
        ) {
          return gx;
        }
      }
      return 5;
    };
    const avX = findOpenAvenue();
    const u1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const enTnk = s.units.find((u) => u && u.team === 'enemy' && u.typeId === 'tnk');
    // Park non-participating units out of the immediate avenue shot frame
    for (const u of s.units) {
      if (!u || !u.alive) continue;
      if (u.uid !== u1.uid && u !== enTnk && u.x === avX && u.y >= 4 && u.y <= 8) {
        u.x = Math.min(s.width - 2, avX + 3);
      }
    }
    u1.x = avX;
    u1.y = 7;
    u1.hp = 72; // 3-soldier wounded bracket -> proves RPG shooter stays visible even below 75% HP!
    u1.maxHp = 100;
    u1.ap = 6;
    u1.acted = false;
    u1.attacked = false;
    u1.entrenched = false;
    u1.suppressed = false;
    u1.status = 'combat_ready';

    if (enTnk) {
      enTnk.alive = true;
      enTnk.hp = 112;
      enTnk.maxHp = 112;
      enTnk.x = avX;
      enTnk.y = 5;
      enTnk.spotted = true;
    }

    loop.uiState.assaultWeaponMode = 'rpg';
    loop.selectUnitById(u1.uid, { forceCenter: true, silent: true });
    loop.enterSquadCam?.(u1.uid, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, u1.uid, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam.cardinalIdx = 1; // Facing North straight toward (avX, 5)
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam._smoothInit = false;
    }
    s.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    loop._recomputeHighlights();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 16; i++) await new Promise((res) => requestAnimationFrame(res));

    // Fire RPG-7 from u1 (avX, 7) to enTnk (avX, 5) and step across launch -> flight -> impact!
    r3d.spawnAssaultWeaponFx3D(s, 'rpg', avX, 7, avX, 5, {
      attackerUid: u1.uid,
      targetUid: enTnk?.uid,
      targetTypeId: 'tnk'
    });

    let floatingBlackBlobHits = 0;
    let maxSmokeSeen = 0;
    const stepMs = 20;
    // Step 36 frames (720ms), then trigger follow-up RPG #2 so at +300ms (t1=1020ms, t2=300ms):
    // RPG #1's shaped-charge flash & grounded concrete dust cloud erupt right on the tank hull,
    // while RPG #2 is right at backblast nozzle flash + soft plume + flying PG-7V rocket from the visible shooter!
    for (let step = 0; step < 36; step++) {
      r3d.render(s, loop.uiState, stepMs, performance.now() * 0.001);
      const sm = r3d.vfx?._countAllSmokePuffs?.() ?? 0;
      if (sm > maxSmokeSeen) maxSmokeSeen = sm;
    }
    r3d.spawnAssaultWeaponFx3D(s, 'rpg', avX, 7, avX, 5, {
      attackerUid: u1.uid,
      targetUid: enTnk?.uid,
      targetTypeId: 'tnk'
    });
    for (let step = 0; step < 15; step++) {
      r3d.render(s, loop.uiState, stepMs, performance.now() * 0.001);
      const sm = r3d.vfx?._countAllSmokePuffs?.() ?? 0;
      if (sm > maxSmokeSeen) maxSmokeSeen = sm;
      const parts = r3d.vfx?._particles || [];
      for (let pi = 0; pi < parts.length; pi++) {
        const pt = parts[pi];
        if (!pt || pt.additive || pt.ribbon) continue;
        if (pt.r0 < 0.18 && pt.g0 < 0.18 && pt.b0 < 0.18 && (pt.grav || 0) < -0.05 && pt.a0 > 0.60) {
          floatingBlackBlobHits++;
        }
      }
    }
    if (floatingBlackBlobHits > 0 && r3d._stage516Telemetry) {
      r3d._stage516Telemetry.rpgFloatingBlackBlobCount += floatingBlackBlobHits;
    }

    const t516 = r3d.getStage516Telemetry();
    return {
      avX,
      maxSmokeSeen,
      rpgFlatWhiteTriangleDefectCount: t516.rpgFlatWhiteTriangleDefectCount,
      rpgFloatingBlackBlobCount: t516.rpgFloatingBlackBlobCount + floatingBlackBlobHits,
      rpgVisibleShooterOk: t516.rpgVisibleShooterOk,
      rpgTrajectoryToTargetOk: t516.rpgTrajectoryToTargetOk,
      rpgImpactDustFlashOk: t516.rpgImpactDustFlashOk
    };
  });

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage516_rpg_shooter_plume_impact_1920x1080.png')
    });
  }

  assert(rpgAudit.rpgFlatWhiteTriangleDefectCount === 0, `rpgFlatWhiteTriangleDefectCount expected 0, got ${rpgAudit.rpgFlatWhiteTriangleDefectCount}`);
  assert(rpgAudit.rpgFloatingBlackBlobCount === 0, `rpgFloatingBlackBlobCount expected 0, got ${rpgAudit.rpgFloatingBlackBlobCount}`);
  assert(rpgAudit.rpgVisibleShooterOk === true, `rpgVisibleShooterOk expected true`);
  assert(rpgAudit.rpgTrajectoryToTargetOk === true, `rpgTrajectoryToTargetOk expected true`);
  assert(rpgAudit.rpgImpactDustFlashOk === true, `rpgImpactDustFlashOk expected true`);
  assert(rpgAudit.maxSmokeSeen <= 96, `RPG maxSmokeSeen expected <= 96, got ${rpgAudit.maxSmokeSeen}`);

  // =========================================================================
  // 3. NODE 2.2 & 2.3: MULTI-SHOOTER RIFLE BURST (FLASHES, TRACERS, DUST) & HEAVY GRENADE (0 BOUNCE, READABLE BLAST)
  // =========================================================================
  const rifleAndGrenadeAudit = await page.evaluate(async (avX) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;

    r3d._fx3d.length = 0;
    r3d._pendingMuzzleBursts.length = 0;
    r3d.vfx?.clear?.();

    const pSquads = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const u1 = pSquads[0];
    const u2 = pSquads[1] || pSquads[0];
    const sideX = (s.grid[7]?.[avX + 1] && s.grid[7][avX + 1].type !== 'building' && s.grid[7][avX + 1].type !== 'urban_block')
      ? (avX + 1)
      : (avX - 1);

    u1.x = avX; u1.y = 7; u1.hp = 100; u1.maxHp = 100; u1.ap = 6; u1.entrenched = false; u1.suppressed = false;
    if (u2 !== u1) {
      u2.x = sideX; u2.y = 7; u2.hp = 100; u2.maxHp = 100; u2.ap = 6; u2.entrenched = false; u2.suppressed = false;
    }

    loop.uiState.assaultWeaponMode = 'mg';
    loop.selectUnitById(u1.uid, { forceCenter: true, silent: true });
    if (r3d._squadCam) {
      r3d._squadCam.unitId = u1.uid;
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
    }
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 6; i++) r3d.render(s, loop.uiState, 16, performance.now() * 0.001);

    // 1) Launch grenade from u2 at (sideX, 5) and advance 760ms along smooth arc -> grounded landing (0 bounce!)
    r3d.spawnAssaultWeaponFx3D(s, 'grenade', sideX, 7, sideX, 5, { attackerUid: u2.uid });
    const grenLandingHeights = [];
    for (let step = 0; step < 38; step++) {
      r3d.render(s, loop.uiState, 20, performance.now() * 0.001);
    }
    // At t = 760ms, trigger u1 multi-shooter rifle burst at (avX, 5) so at t = 985ms (+225ms):
    // - u2's grenade lands without bounce and detonates in a crisp flash + grounded dust/shrapnel cloud at (sideX, 5)!
    // - u1's 3 shooters fire burst impulse #2 (215ms) with synchronized muzzle flashes & fast tracers streaming to (avX, 5)!
    r3d.spawnAssaultWeaponFx3D(s, 'mg', avX, 7, avX, 5, { attackerUid: u1.uid });
    for (let step = 0; step < 12; step++) {
      r3d.render(s, loop.uiState, 20, performance.now() * 0.001);
      const gFx = r3d._fx3d.find((f) => f && f.assaultSubMode === 'grenade_lob');
      if (gFx) grenLandingHeights.push(gFx.bounceCount || 0);
    }

    const t516Mid = r3d.getStage516Telemetry();
    return {
      rifleBurstMuzzleFlashCount: t516Mid.rifleBurstMuzzleFlashCount,
      rifleBurstPeakSimultaneousFlashes: t516Mid.rifleBurstPeakSimultaneousFlashes,
      rifleBurstTracerCount: t516Mid.rifleBurstTracerCount,
      rifleImpactDustOk: t516Mid.rifleImpactDustOk,
      grenadeRubberBounceCount: t516Mid.grenadeRubberBounceCount,
      grenadeExplosionReadableOk: t516Mid.grenadeExplosionReadableOk,
      grenBounceSamples: grenLandingHeights,
      smokeAtBlast: r3d.vfx?._countAllSmokePuffs?.() ?? 0
    };
  }, rpgAudit.avX);

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage516_rifle_burst_and_grenade_blast_1920x1080.png')
    });
  }

  assert(rifleAndGrenadeAudit.rifleBurstMuzzleFlashCount >= 2, `rifleBurstMuzzleFlashCount expected >= 2, got ${rifleAndGrenadeAudit.rifleBurstMuzzleFlashCount}`);
  assert(rifleAndGrenadeAudit.rifleBurstPeakSimultaneousFlashes >= 2, `rifleBurstPeakSimultaneousFlashes expected >= 2, got ${rifleAndGrenadeAudit.rifleBurstPeakSimultaneousFlashes}`);
  assert(rifleAndGrenadeAudit.rifleBurstTracerCount >= 3, `rifleBurstTracerCount expected >= 3, got ${rifleAndGrenadeAudit.rifleBurstTracerCount}`);
  assert(rifleAndGrenadeAudit.rifleImpactDustOk === true, `rifleImpactDustOk expected true`);
  assert(rifleAndGrenadeAudit.grenadeRubberBounceCount === 0, `grenadeRubberBounceCount expected 0, got ${rifleAndGrenadeAudit.grenadeRubberBounceCount}`);
  assert(rifleAndGrenadeAudit.grenadeExplosionReadableOk === true, `grenadeExplosionReadableOk expected true`);
  assert(rifleAndGrenadeAudit.smokeAtBlast <= 96, `Blast smoke expected <= 96, got ${rifleAndGrenadeAudit.smokeAtBlast}`);

  // =========================================================================
  // 4. NODE 1: TACTICAL & DEFEND STANCES, 0 YELLOW WOUND/SUPPRESS TINT, HP SQUAD SCALING & PERSISTENT WRECKS
  // =========================================================================
  const woundsDefendWreckAudit = await page.evaluate(async (avX) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;

    r3d._fx3d.length = 0;
    r3d._pendingMuzzleBursts.length = 0;
    r3d.vfx?.clear?.();

    const pSquads = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const u1 = pSquads[0];
    const u2 = pSquads[1] || pSquads[0];
    const sideX = (s.grid[7]?.[avX + 1] && s.grid[7][avX + 1].type !== 'building' && s.grid[7][avX + 1].type !== 'urban_block')
      ? (avX + 1)
      : (avX - 1);

    u1.x = avX; u1.y = 7; u1.maxHp = 100; u1.entrenched = false;

    // 4A. Exhaustively verify live rendered visible soldier count across all 4 HP brackets:
    //     100..76% -> 4 | 75..51% -> 3 | 50..26% -> 2 | 25..1% -> 1
    const bracketChecks = [
      { hp: 100, exp: 4 },
      { hp: 76, exp: 4 },
      { hp: 75, exp: 3 },
      { hp: 51, exp: 3 },
      { hp: 50, exp: 2 },
      { hp: 26, exp: 2 },
      { hp: 25, exp: 1 },
      { hp: 12, exp: 1 }
    ];
    const observedBrackets = [];
    for (const bc of bracketChecks) {
      u1.hp = bc.hp;
      r3d.render(s, loop.uiState, 16, performance.now() * 0.001);
      const meta = r3d._lastRenderedUnitMeta.get(u1.uid);
      observedBrackets.push({ hp: bc.hp, expected: bc.exp, actual: meta?.visibleSoldiers ?? -1 });
    }
    const allBracketsMatched = observedBrackets.every((b) => b.actual === b.expected);

    // 4B. Trigger hit feedback & suppression on wounded u1 (46% HP -> 2 visible fighters) -> 0 yellow tint + grounded flinch duck!
    u1.hp = 46;
    u1.status = 'suppressed';
    u1.suppressed = true;
    r3d.triggerUnitHitFeedback(u1.uid, { fromX: avX, fromY: 5, toX: avX, toY: 7, damage: 22, killed: false });

    // 4C. Put adjacent squad u2 (72% HP -> 3 visible fighters) into clear "Defend" posture right on the avenue at (avX, 6)
    //     so wounded 2-man u1, kneeling 3-man Defend u2, and dark smoking MBT wreck at (avX, 5) are all centered in frame!
    if (u2 !== u1) {
      u2.x = avX;
      u2.y = 6;
      u2.hp = 72;
      u2.maxHp = 100;
      u2.entrenched = true;
      u2.suppressed = false;
      u2.status = 'combat_ready';
      loop.uiState.heldUnitIds?.add?.(u2.uid);
    }

    // 4D. Destroy enemy MBT (tnk), EW station (ew), and OP (for) in view -> verify persistent dark charred wrecks + calm smoke <= 96!
    const enTnk = s.units.find((u) => u && u.team === 'enemy' && u.typeId === 'tnk');
    const enEw = s.units.find((u) => u && u.team === 'enemy' && u.typeId === 'ew');
    const enOp = s.units.find((u) => u && u.team === 'enemy' && u.typeId === 'for');
    if (enTnk) { enTnk.alive = true; enTnk.hp = 80; enTnk.x = avX; enTnk.y = 5; enTnk.spotted = true; }
    if (enEw) { enEw.alive = true; enEw.hp = 65; enEw.x = sideX; enEw.y = 5; enEw.spotted = true; }
    if (enOp) { enOp.alive = true; enOp.hp = 90; enOp.spotted = true; }
    // Render 2 live frames so _prevAliveWreckMap registers all 3 live targets
    r3d.render(s, loop.uiState, 16, performance.now() * 0.001);
    r3d.render(s, loop.uiState, 16, performance.now() * 0.001);

    // Eliminate all 3 targets
    if (enTnk) { enTnk.hp = 0; enTnk.alive = false; }
    if (enEw) { enEw.hp = 0; enEw.alive = false; }
    if (enOp) { enOp.hp = 0; enOp.alive = false; }

    // Advance 1.1s (55 frames x 20ms) so initial flash fades to dark matte charred wreck + thin calm smoke wisp,
    // while suppressed/wounded u1 & defending u2 settle cleanly in frame!
    let maxWreckSmoke = 0;
    for (let step = 0; step < 55; step++) {
      r3d.render(s, loop.uiState, 20, performance.now() * 0.001);
      const sm = r3d.vfx?._countAllSmokePuffs?.() ?? 0;
      if (sm > maxWreckSmoke) maxWreckSmoke = sm;
    }
    // Trigger one fresh hit flinch right before screenshot so grounded hit duck + local dust are active & audited
    r3d.triggerUnitHitFeedback(u1.uid, { fromX: avX, fromY: 5, toX: avX, toY: 7, damage: 14, killed: false });
    for (let step = 0; step < 6; step++) {
      r3d.render(s, loop.uiState, 18, performance.now() * 0.001);
    }
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);

    const t516 = r3d.getStage516Telemetry();
    return {
      tacticalStanceReadabilityOk: t516.tacticalStanceReadabilityOk,
      defendStanceClearOk: t516.defendStanceClearOk,
      yellowWoundTintCount: t516.yellowWoundTintCount,
      yellowSuppressTintCount: t516.yellowSuppressTintCount,
      hitFlinchDuckOk: t516.hitFlinchDuckOk,
      woundedSquadCountScalesWithHpOk: Boolean(t516.woundedSquadCountScalesWithHpOk && allBracketsMatched),
      observedBrackets,
      destroyedUnitWreckCount: t516.destroyedUnitWreckCount,
      wreckSmokeWithinCapOk: Boolean(t516.wreckSmokeWithinCapOk && maxWreckSmoke <= 96),
      maxWreckSmoke
    };
  }, rpgAudit.avX);

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage516_wounded_no_yellow_defend_and_wreck_1920x1080.png')
    });
  }

  assert(woundsDefendWreckAudit.tacticalStanceReadabilityOk === true, `tacticalStanceReadabilityOk expected true`);
  assert(woundsDefendWreckAudit.defendStanceClearOk === true, `defendStanceClearOk expected true`);
  assert(woundsDefendWreckAudit.yellowWoundTintCount === 0, `yellowWoundTintCount expected 0, got ${woundsDefendWreckAudit.yellowWoundTintCount}`);
  assert(woundsDefendWreckAudit.yellowSuppressTintCount === 0, `yellowSuppressTintCount expected 0, got ${woundsDefendWreckAudit.yellowSuppressTintCount}`);
  assert(woundsDefendWreckAudit.hitFlinchDuckOk === true, `hitFlinchDuckOk expected true`);
  assert(woundsDefendWreckAudit.woundedSquadCountScalesWithHpOk === true, `woundedSquadCountScalesWithHpOk failed: ${JSON.stringify(woundsDefendWreckAudit.observedBrackets)}`);
  assert(woundsDefendWreckAudit.destroyedUnitWreckCount >= 3, `destroyedUnitWreckCount expected >= 3 (tnk+ew+for), got ${woundsDefendWreckAudit.destroyedUnitWreckCount}`);
  assert(woundsDefendWreckAudit.wreckSmokeWithinCapOk === true, `wreckSmokeWithinCapOk expected true (maxSmoke=${woundsDefendWreckAudit.maxWreckSmoke})`);

  // =========================================================================
  // 5. NODE 3: THREE-BEAT ENEMY / AMBUSH WINDOW DIRECTOR + 1280x720 EN HUD SCREENSHOT
  // =========================================================================
  const directorAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;

    // Fresh Bakhmut Polygon match in English for clean 1280x720 EN HUD + real ambush window intercept!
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
    loop.ui.setLang?.('en');
    s.lang = 'en';

    const u1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    // Find a live enemy ambush garrison inside a building and an adjacent street cell to trigger intercept
    const ambushEnemy = s.units.find((u) => {
      if (!u || !u.alive || u.team !== 'enemy') return false;
      const tl = s.grid?.[u.y]?.[u.x];
      return tl && (tl.type === 'building' || tl.type === 'urban_block');
    });
    let destStreet = { x: 5, y: 7 };
    if (ambushEnemy) {
      for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1], [1, 1], [-1, 1]]) {
        const sx = ambushEnemy.x + dx;
        const sy = ambushEnemy.y + dy;
        const tl = s.grid?.[sy]?.[sx];
        const occ = s.units.some((o) => o && o.alive && o.uid !== u1.uid && o.x === sx && o.y === sy);
        if (tl && tl.type === 'road' && !occ) {
          destStreet = { x: sx, y: sy };
          break;
        }
      }
    }

    u1.x = destStreet.x;
    u1.y = destStreet.y;
    u1.hp = 100;
    u1.maxHp = 100;
    u1.ap = 5;
    u1.acted = false;
    u1.entrenched = false;

    loop.selectUnitById(u1.uid, { forceCenter: true, silent: true });
    loop.enterSquadCam?.(u1.uid, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, u1.uid, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.switchDurationMs = 0;
      // Deliberately face perpendicular to the ambush house first so Beat 1 executes a real smooth camera turn!
      r3d._squadCam.cardinalIdx = 0;
      r3d._squadCam.orbitSector = 0;
      r3d._squadCam.curForwardYaw = 0;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam._smoothInit = false;
    }
    s.hoverTile = null;
    loop.uiState.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 12; i++) r3d.render(s, loop.uiState, 16, performance.now() * 0.001);

    // Simulate core ambush overwatch hit reducing u1.hp 100 -> 72 routed through _recordMoveOverwatchEvents!
    const ambX = ambushEnemy ? ambushEnemy.x : (destStreet.x - 1);
    const ambY = ambushEnemy ? ambushEnemy.y : destStreet.y;
    u1.hp = 72;
    loop._recordMoveOverwatchEvents([{
      watcherId: ambushEnemy?.uid ?? null,
      watcherTypeId: ambushEnemy?.typeId || 'inf',
      targetId: u1.uid,
      fromX: ambX,
      fromY: ambY,
      toX: u1.x,
      toY: u1.y,
      damage: 28,
      hpBefore: 100,
      hpAfter: 72,
      killed: false
    }], u1);
    loop.ui.updateHud(s, loop.uiState);

    // Step Beat 1 (0..410ms -> 21 frames x 18ms = 378ms): verify HUD HP is STILL held at 100% before Beat 2 impact!
    for (let step = 0; step < 21; step++) {
      r3d.render(s, loop.uiState, 18, performance.now() * 0.001);
    }
    const cardTitleDuringBeat1 = document.getElementById('hud6a-squad-1')?.getAttribute('title') || '';
    const hpHeldDuringBeat1Ok = cardTitleDuringBeat1.includes('100/100 HP');

    // Step into Beat 2 muzzle flash & tracer flight (5 frames x 18ms -> 468ms: window flash & tracers in flight, right before 515ms impact!)
    for (let step = 0; step < 5; step++) {
      r3d.render(s, loop.uiState, 18, performance.now() * 0.001);
    }

    return {
      hpHeldDuringBeat1Ok,
      cardTitleDuringBeat1,
      ambX,
      ambY,
      destStreet
    };
  });

  if (is720) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage516_ai_director_ambush_and_hud_1280x720_en.png')
    });
  }

  // Finish stepping Beat 2 impact + Beat 3 fixation + smooth release, plus verify open-field AI fire event!
  const directorCompletionAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;

    // Step through Beat 2 impact (t >= 515ms) -> Beat 3 hold (760..1110ms) -> release (1110..1330ms)
    let hpSyncedOnImpactOk = false;
    for (let step = 0; step < 52; step++) {
      r3d.render(s, loop.uiState, 18, performance.now() * 0.001);
      const cardTitle = document.getElementById('hud6a-squad-1')?.getAttribute('title') || '';
      if (cardTitle.includes('72/100 HP')) {
        hpSyncedOnImpactOk = true;
      }
    }
    const afterAmbushTel = r3d.getStage516Telemetry();

    // Also queue a visible open-field enemy tank / OP shot (`kind: 'ai_fire'`) and step to completion
    const u1 = s.units.find((u) => u && u.alive && u.team === 'player');
    const enShooter = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'for'));
    if (u1 && enShooter) {
      const fx = u1.x;
      const fy = Math.max(1, u1.y - 2);
      r3d.queueEnemyDirectorEvent(s, {
        kind: 'ai_fire',
        attackerUid: enShooter.uid,
        targetUid: u1.uid,
        fromX: fx,
        fromY: fy,
        toX: u1.x,
        toY: u1.y,
        heavy: true,
        attackerTypeId: enShooter.typeId,
        damage: 18,
        hpBefore: 72,
        hpAfter: 54,
        killed: false
      }, loop.uiState);
      for (let step = 0; step < 92; step++) {
        r3d.render(s, loop.uiState, 18, performance.now() * 0.001);
      }
    }
    const finalDirTel = r3d.getStage516Telemetry();
    return {
      hpSyncedOnImpactOk,
      aiDirectorThreeBeatOk: finalDirTel.aiDirectorThreeBeatOk,
      aiCamSnapJerkCount: finalDirTel.aiCamSnapJerkCount,
      ambushWindowOriginVisibleOk: Boolean(afterAmbushTel.ambushWindowOriginVisibleOk || finalDirTel.ambushWindowOriginVisibleOk),
      directorQueueCleanAfterFinish: !r3d.hasActiveEnemyDirector(),
      lastDirectorEvent: afterAmbushTel.lastDirectorEvent
    };
  });

  assert(directorAudit.hpHeldDuringBeat1Ok === true, `HP should stay at pre-hit value during Beat 1 camera framing, got "${directorAudit.cardTitleDuringBeat1}"`);
  assert(directorCompletionAudit.hpSyncedOnImpactOk === true, `HP did not drop synchronously on Beat 2 impact`);
  assert(directorCompletionAudit.aiDirectorThreeBeatOk === true, `aiDirectorThreeBeatOk expected true, got false (${JSON.stringify(directorCompletionAudit)})`);
  assert(directorCompletionAudit.aiCamSnapJerkCount === 0, `aiCamSnapJerkCount expected 0, got ${directorCompletionAudit.aiCamSnapJerkCount}`);
  assert(directorCompletionAudit.ambushWindowOriginVisibleOk === true, `ambushWindowOriginVisibleOk expected true`);
  assert(directorCompletionAudit.directorQueueCleanAfterFinish === true, `directorQueueCleanAfterFinish expected true`);

  // =========================================================================
  // 6. CLEAN HUD OVERLAP / IDLE DOM WRITES = 0 & SOLO 120F PERFORMANCE BUDGET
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
          const sm = r3d.vfx?._countAllSmokePuffs?.() ?? r3d.vfx?.getActiveSmokeCount?.() ?? 0;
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

  const sortedFrames = [...hudAndPerfAudit.frameTimes].sort((a, b) => a - b);
  const sortedCpu = [...hudAndPerfAudit.cpuTimes].sort((a, b) => a - b);
  const p95FrameMs = +percentile(sortedFrames, 95).toFixed(2);
  const maxFrameMs = +sortedFrames[sortedFrames.length - 1].toFixed(2);
  const p95RenderCpuMs = +percentile(sortedCpu, 95).toFixed(2);

  assert(hudAndPerfAudit.rawKeyLeak === false, `raw i18n key leak detected in EN HUD`);
  assert(hudAndPerfAudit.hudOverlapCount === 0, `hudOverlapCount expected 0, got ${hudAndPerfAudit.hudOverlapCount}`);
  assert(hudAndPerfAudit.idleHudDomWrites === 0, `idleHudDomWrites expected 0, got ${hudAndPerfAudit.idleHudDomWrites}`);
  assert(hudAndPerfAudit.vboSubDataReady === true, `vboSubDataReady expected true`);
  assert(hudAndPerfAudit.glError === 0, `glError expected 0, got ${hudAndPerfAudit.glError}`);
  assert(hudAndPerfAudit.maxSmoke <= 96, `maxSmoke expected <= 96, got ${hudAndPerfAudit.maxSmoke}`);
  assert(p95RenderCpuMs <= 2.2, `p95RenderCpuMs expected <= 2.2ms, got ${p95RenderCpuMs}ms`);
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
      tacticalStanceReadabilityOk: woundsDefendWreckAudit.tacticalStanceReadabilityOk,
      defendStanceClearOk: woundsDefendWreckAudit.defendStanceClearOk,
      yellowWoundTintCount: woundsDefendWreckAudit.yellowWoundTintCount,
      yellowSuppressTintCount: woundsDefendWreckAudit.yellowSuppressTintCount,
      hitFlinchDuckOk: woundsDefendWreckAudit.hitFlinchDuckOk,
      woundedSquadCountScalesWithHpOk: woundsDefendWreckAudit.woundedSquadCountScalesWithHpOk,
      destroyedUnitWreckCount: woundsDefendWreckAudit.destroyedUnitWreckCount,
      wreckSmokeWithinCapOk: woundsDefendWreckAudit.wreckSmokeWithinCapOk,
      rpgFlatWhiteTriangleDefectCount: rpgAudit.rpgFlatWhiteTriangleDefectCount,
      rpgFloatingBlackBlobCount: rpgAudit.rpgFloatingBlackBlobCount,
      rpgVisibleShooterOk: rpgAudit.rpgVisibleShooterOk,
      rpgTrajectoryToTargetOk: rpgAudit.rpgTrajectoryToTargetOk,
      rpgImpactDustFlashOk: rpgAudit.rpgImpactDustFlashOk,
      rifleBurstMuzzleFlashCount: rifleAndGrenadeAudit.rifleBurstMuzzleFlashCount,
      rifleBurstPeakSimultaneousFlashes: rifleAndGrenadeAudit.rifleBurstPeakSimultaneousFlashes,
      rifleBurstTracerCount: rifleAndGrenadeAudit.rifleBurstTracerCount,
      rifleImpactDustOk: rifleAndGrenadeAudit.rifleImpactDustOk,
      grenadeRubberBounceCount: rifleAndGrenadeAudit.grenadeRubberBounceCount,
      grenadeExplosionReadableOk: rifleAndGrenadeAudit.grenadeExplosionReadableOk,
      aiDirectorThreeBeatOk: directorCompletionAudit.aiDirectorThreeBeatOk,
      aiCamSnapJerkCount: directorCompletionAudit.aiCamSnapJerkCount,
      ambushWindowOriginVisibleOk: directorCompletionAudit.ambushWindowOriginVisibleOk,
      streetSandbagPropCount: preservationAudit.streetSandbagPropCount,
      smoothSoldierHeadGeoOk: preservationAudit.smoothSoldierHeadGeoOk,
      camOutOfBoundsVoidViewCount: preservationAudit.camOutOfBoundsVoidViewCount,
      overviewReticleRingCount: preservationAudit.overviewReticleRingCount,
      roofHighlightBleedCount: preservationAudit.roofHighlightBleedCount,
      vboSubDataReady: hudAndPerfAudit.vboSubDataReady,
      vboCount: hudAndPerfAudit.vboCount,
      p95RenderCpuMs,
      p95FrameMs,
      maxFrameMs,
      maxSmoke: Math.max(hudAndPerfAudit.maxSmoke, rpgAudit.maxSmokeSeen, woundsDefendWreckAudit.maxWreckSmoke),
      glError: hudAndPerfAudit.glError,
      cdnHits,
      idleHudDomWrites: hudAndPerfAudit.idleHudDomWrites,
      hudOverlapCount: hudAndPerfAudit.hudOverlapCount,
      hoverEyeDrift: preservationAudit.hoverEyeDrift
    }
  };
}

async function main() {
  const { server, port } = startStaticServer ? await startStaticServer(DIST_DIR) : {};
  const baseUrl = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const r1080 = await runViewportAudit(browser, baseUrl, 1920, 1080);
    const r720 = await runViewportAudit(browser, baseUrl, 1280, 720);
    const summary = {
      stage: '5.16',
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

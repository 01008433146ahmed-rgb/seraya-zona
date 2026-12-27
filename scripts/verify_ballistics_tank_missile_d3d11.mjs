import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

const MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg'
};

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.resolve(ROOT, '.' + (url === '/' ? '/index.html' : url));
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

let browser;
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-webgl']
  });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];

  page.on('pageerror', (e) => { console.error('[PAGEERROR]', String(e)); errors.push(String(e)); });
  page.on('console', (m) => {
    const txt = m.text();
    if (txt.includes('INVALID') || m.type() === 'error') {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      errors.push(txt.slice(0, 500));
    }
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__gzLoop?.ui, null, { timeout: 60000 });

  await page.evaluate((seed) => {
    const start = __gzLoop.startMatch.bind(__gzLoop);
    __gzLoop.startMatch = (cfg) => start({
      ...cfg,
      rngSeed: seed,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  }, 23366);

  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(() => __gzLoop.inGame && __gzLoop.state.units.length > 10, null, { timeout: 30000 });

  const gpuInfo = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    if (R.flyover?.active) R.flyover.cancel();
    if (L.isSquadCamActive?.()) L.exitSquadCam(true);
    window.__simStepFrame = (dtMs = 16) => {
      const step = Math.max(0.5, dtMs);
      L.renderer._lastFrameMs = performance.now() - step;
      L.renderer.render(S, L.uiState);
    };
    window.__measureMeanLuma = () => {
      const gl = R.gl;
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const buf = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let sum = 0;
      let darkNearBlock = 0;
      const cx0 = Math.floor(w * 0.35), cx1 = Math.floor(w * 0.65);
      const cy0 = Math.floor(h * 0.30), cy1 = Math.floor(h * 0.70);
      let centerTotal = 0;
      for (let y = 0; y < h; y += 2) {
        const rowOff = y * w * 4;
        const inCy = y >= cy0 && y <= cy1;
        for (let x = 0; x < w; x += 2) {
          const idx = rowOff + x * 4;
          const lum = 0.299 * buf[idx] + 0.587 * buf[idx + 1] + 0.114 * buf[idx + 2];
          sum += lum;
          if (inCy && x >= cx0 && x <= cx1) {
            centerTotal++;
            if (lum < 3.5) darkNearBlock++;
          }
        }
      }
      const samples = Math.ceil(w / 2) * Math.ceil(h / 2);
      return {
        globalMeanLuma: +(sum / Math.max(1, samples)).toFixed(2),
        centerPitchBlackPct: +((darkNearBlock / Math.max(1, centerTotal)) * 100).toFixed(3)
      };
    };
    window.__simStepFrame(16);
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return {
      gpuRenderer: dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER),
      buildingsCount: (R._buildings || []).length
    };
  });
  console.log('[GPU]', gpuInfo);

  // =========================================================================
  // 1. TANK 125-MM (`ТНК-1`) DIRECT FIRE & FACADE CONCRETE BLAST (`q9_tank125_facade_impact_d3d11.png`)
  // =========================================================================
  await page.mouse.move(960, 480);
  const tankRes = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    L._bgPaused = true;
    if (L.rafId) {
      cancelAnimationFrame(L.rafId);
      L.rafId = null;
    }
    document.querySelectorAll('.turn-banner, #turn-banner, #hud-turn-banner, #phase-banner').forEach((el) => el.classList.add('hidden'));

    const tnk = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
    if (!tnk) throw new Error('Player tank TNK-1 not found');
    // Position TNK-1 on Main Avenue (8, 12) -> (wx=17.0, wz=25.0) firing at 5-story front facade (8, 9) -> (wx=17.0, wz=19.0)
    for (const u of S.units) {
      if (u && u.alive && ((u.x === 8 && u.y === 12) || (u.x === 8 && u.y === 9))) {
        u.x = 3;
        u.y = 2;
      }
    }
    tnk.x = 8;
    tnk.y = 12;
    tnk.ap = 5;
    tnk.ammo = 8;
    tnk.acted = false;
    tnk.attacked = false;
    tnk.entrenched = false;
    L._heldUnitIdsThisTurn?.delete?.(tnk.uid);

    const enemy = S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
    if (!enemy) throw new Error('Enemy garrison target not found');
    enemy.x = 8;
    enemy.y = 9;
    enemy.hp = 90;
    enemy.maxHp = 100;
    enemy.spotted = true;
    enemy.ambushMode = true;
    enemy.ambushRevealed = true;
    if (enemy.concealedFor) enemy.concealedFor.player = false;
    if (S.fog?.player?.[9]) S.fog.player[9][8] = 0;
    L.uiState.spentAmbushUnitIds?.delete?.(enemy.uid);

    // Frame crisp 3/4 street angle showing TNK-1 on Main Avenue + south facade of 5-story building (8, 9)
    const camX = 17.0, camZ = 21.8;
    R._debugCameraPoseOverride = null;
    R.camera.clearShake();
    R.camera.goalX = R.camera.targetX = camX;
    R.camera.goalY = R.camera.targetY = 1.15;
    R.camera.goalZ = R.camera.targetZ = camZ;
    R.camera.goalDistance = R.camera.distance = 14.8;
    R.camera.goalPitch = R.camera.pitch = 0.44;
    R.camera.goalYaw = R.camera.yaw = 0.48;
    if (R._overviewSpring) {
      R._overviewSpring.x = R._overviewSpring.goalX = camX;
      R._overviewSpring.z = R._overviewSpring.goalZ = camZ;
      R._overviewSpring.dist = R._overviewSpring.goalDist = 14.8;
      R._overviewSpring.pitch = R._overviewSpring.goalPitch = 0.44;
      R._overviewSpring.yaw = R._overviewSpring.goalYaw = 0.48;
      R._overviewSpring.followUnitId = -1;
    }
    R._overviewManualPanned = true;

    L.selectUnitById(tnk.uid, { noCamera: true, silent: true });
    S.activeActionMode = 'normal';
    L._recomputeHighlights();
    window.__simStepFrame(16);

    // Fire 125-mm OFS at 5-story building facade (8, 9)!
    L._handleMapClick(8, 9, 960, 540);
    window.__simStepFrame(2);

    const hpHeldPreImpact = Boolean(L.uiState.visualHpOverrides?.get?.(enemy.uid)?.holdPreImpact);
    const ambushHeldPreImpact = !Boolean(L.uiState.spentAmbushUnitIds?.has?.(enemy.uid));

    let muzzleSeen = false;
    let impactReached = false;
    let hpHeldDuringFlight = false;
    for (let step = 0; step < 80; step++) {
      if (R._lastTank125Telemetry?.muzzleBlastFired && !R._lastTank125Telemetry?.facadeImpactFired) {
        muzzleSeen = true;
        hpHeldDuringFlight = Boolean(L.uiState.visualHpOverrides?.has?.(enemy.uid));
      }
      window.__simStepFrame(12);
      if (R._lastTank125Telemetry?.facadeImpactFired) {
        impactReached = true;
        break;
      }
    }
    // Step +22ms into the 62ms window-aperture fireball so concrete spall, rebar sparks, wall dust, TNK-1 muzzle dust & -HP badge are all live!
    window.__simStepFrame(22);
    const lumaTankImpact = window.__measureMeanLuma();
    const hpReleasedOnContact = !Boolean(L.uiState.visualHpOverrides?.has?.(enemy.uid));
    const ambushClearedOnContact = Boolean(L.uiState.spentAmbushUnitIds?.has?.(enemy.uid));
    const damageFloaterSpawned = (L.renderer.floatingTexts || []).some((ft) => ft && String(ft.text || '').includes('HP'));

    return {
      hpHeldPreImpact,
      ambushHeldPreImpact,
      muzzleSeen,
      hpHeldDuringFlight,
      impactReached,
      hpReleasedOnContact,
      ambushClearedOnContact,
      damageFloaterSpawned,
      tel: { ...(R._lastTank125Telemetry || {}) },
      aimBarrelPitchRad: R._unitAimBarrelPitch?.get?.(tnk.uid) || 0,
      lumaTankImpact
    };
  });
  console.log('[TANK_125_FACADE]', tankRes);
  await page.screenshot({ path: path.join(REFS_DIR, 'q9_tank125_facade_impact_d3d11.png') });

  assert.equal(tankRes.hpHeldPreImpact, true, 'Tank target HP must be held during turret slew & shell flight');
  assert.equal(tankRes.ambushHeldPreImpact, true, 'Ambush glow must not clear before 125mm facade contact');
  assert.equal(tankRes.muzzleSeen, true, '125mm directional muzzle blast must fire after turret lock');
  assert.equal(tankRes.impactReached, true, '125mm shell must detonate on front facade');
  assert.equal(tankRes.tel.isFacadeHit, true, '125mm shot on building must resolve front facade contact plane');
  assert.equal(tankRes.hpReleasedOnContact, true, 'HP bar must update strictly on 125mm facade contact');
  assert.equal(tankRes.ambushClearedOnContact, true, 'Ambush glow must clear strictly on 125mm facade contact');
  assert.equal(tankRes.damageFloaterSpawned, true, '-HP popup must spawn strictly on 125mm facade contact');
  assert.ok(tankRes.lumaTankImpact.globalMeanLuma < 58, `Tank impact globalMeanLuma=${tankRes.lumaTankImpact.globalMeanLuma} >= 58`);

  // =========================================================================
  // 2. BTR-82A 30-MM 2A72 4-ROUND AUTOCANNON BURST + BRASS CASINGS + FACADE SPARKS
  // =========================================================================
  const btrRes = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    const apc = S.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'apc' || u.typeId === 'ifv'));
    if (!apc) throw new Error('Player BTR not found');
    for (const u of S.units) {
      if (u && u.alive && ((u.x === 11 && u.y === 12) || (u.x === 11 && u.y === 9))) {
        u.x = 2;
        u.y = 2;
      }
    }
    apc.x = 11;
    apc.y = 12;
    apc.ap = 5;
    apc.ammo = 8;
    apc.acted = false;
    apc.attacked = false;
    apc.entrenched = false;
    L._heldUnitIdsThisTurn?.delete?.(apc.uid);

    const enemy2 = S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
    enemy2.x = 11;
    enemy2.y = 9;
    enemy2.hp = 90;
    enemy2.spotted = true;
    if (enemy2.concealedFor) enemy2.concealedFor.player = false;
    if (S.fog?.player?.[9]) S.fog.player[9][11] = 0;

    L.selectUnitById(apc.uid, { noCamera: true, silent: true });
    S.activeActionMode = 'normal';
    L._recomputeHighlights();
    window.__simStepFrame(16);
    L._handleMapClick(11, 9, 960, 540);
    for (let k = 0; k < 55; k++) window.__simStepFrame(16);
    return {
      tel: { ...(R._lastAutocannon30Telemetry || {}) },
      hpReleased: !Boolean(L.uiState.visualHpOverrides?.has?.(enemy2.uid)),
      lumaBtr: window.__measureMeanLuma()
    };
  });
  console.log('[BTR_30MM_BURST]', btrRes);
  assert.equal(btrRes.tel.roundsLaunched, 4, 'BTR 2A72 must fire 4-round 30mm burst');
  assert.equal(btrRes.tel.casingsEjected, 4, 'BTR 2A72 must eject 4 brass 30mm casings right-upward');
  assert.equal(btrRes.tel.impactsFired, 4, 'All 4 30mm rounds must spark/chip across target facade');
  assert.equal(btrRes.hpReleased, true, 'Target HP hold must release on 30mm contact');
  assert.ok(btrRes.lumaBtr.globalMeanLuma < 58, `BTR impact globalMeanLuma=${btrRes.lumaBtr.globalMeanLuma} >= 58`);

  // =========================================================================
  // 3. HQ CRUISE MISSILE (`РАКЕТА` / `hq_missile`) LOW-ALTITUDE FLY-IN & DETONATION
  // =========================================================================
  const cmFlyRes = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    if (Array.isArray(R._facadeScars)) {
      for (const fs of R._facadeScars) {
        if (fs) {
          fs.active = false;
          fs.bRec = null;
        }
      }
    }
    // Target 5-story building (9, 8) -> world (19.0, 5.37, 17.0)
    const tx = 9, ty = 8;
    let damageTriggered = false;
    const cmMeta = L.renderer.triggerHqCruiseMissile(tx, ty, {
      team: 'player',
      firstDelayMs: 0,
      flightDurationMs: 1120,
      onImpact: () => {
        damageTriggered = true;
        L.renderer.spawnFloatingText(tx, ty, '-95 HP ✕', '#fecaca', 0, 2200);
      }
    });
    window.__cmDamageFlag = () => damageTriggered;

    // Step to u ~ 0.62 (695ms): low-altitude cruise + start of pop-up over the panel buildings!
    let elapsed = 0;
    while (elapsed < 696) {
      const dt = Math.min(16, 696 - elapsed);
      window.__simStepFrame(dt);
      elapsed += dt;
    }
    const tel = R._lastCruiseMissileTelemetry;
    // Frame 3/4 aerial chase/quarter view showing the 3D swept-wing cruise missile, glowing turbofan jet,
    // blue-grey smoke plume, AND the 5-story panel roofs directly underneath!
    R._debugCameraPoseOverride = {
      eye: [tel.px + 10.5, tel.py + 2.8, tel.pz + 9.2],
      look: [tel.px - 1.5, tel.py - 5.2, tel.pz - 4.5],
      fov: 50
    };
    window.__simStepFrame(8);
    return {
      cmMeta,
      telMid: { ...(R._lastCruiseMissileTelemetry || {}) },
      damageBeforeImpact: window.__cmDamageFlag()
    };
  });
  console.log('[CRUISE_MISSILE_FLYIN]', cmFlyRes);
  await page.screenshot({ path: path.join(REFS_DIR, 'q9_cruise_missile_flyin_d3d11.png') });
  assert.equal(cmFlyRes.damageBeforeImpact, false, 'Cruise missile damage must not fire before t=1.0');

  // Step through pop-up "горка" and 45..58° terminal dive to exact t=1.0 contact + 36ms (condensation dome + fiery-black core + slabs + smoke column)!
  const cmDetRes = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    R._debugCameraPoseOverride = null;
    R.camera.clearShake();
    R.camera.goalX = R.camera.targetX = 19.0;
    R.camera.goalY = R.camera.targetY = 3.2;
    R.camera.goalZ = R.camera.targetZ = 17.0;
    R.camera.goalDistance = R.camera.distance = 22.0;
    R.camera.goalPitch = R.camera.pitch = 0.54;
    R.camera.goalYaw = R.camera.yaw = 0.40;
    if (R._overviewSpring) {
      R._overviewSpring.x = R._overviewSpring.goalX = 19.0;
      R._overviewSpring.z = R._overviewSpring.goalZ = 17.0;
      R._overviewSpring.dist = R._overviewSpring.goalDist = 22.0;
      R._overviewSpring.pitch = R._overviewSpring.goalPitch = 0.54;
      R._overviewSpring.yaw = R._overviewSpring.goalYaw = 0.40;
      R._overviewSpring.followUnitId = -1;
    }
    R._overviewManualPanned = true;
    window.__simStepFrame(4);
    const eyeBeforeImpact = [...R.camera.eyePos];

    for (let step = 0; step < 60; step++) {
      window.__simStepFrame(14);
      if (R._lastCruiseMissileTelemetry?.impactTriggered) {
        break;
      }
    }
    // Step +118ms in 16ms frames so spherical condensation shockwave dome, contained fiery-black core, flying concrete slabs & tall black-ash smoke column all tower visibly!
    for (let bStep = 0; bStep < 7; bStep++) window.__simStepFrame(16);
    const lumaAtDetonation = window.__measureMeanLuma();
    const missileMeshGone = !(R._fx3d || []).some((f) => f && f.kind === 'hq_cruise_missile');
    const domeActive = (R._fx3d || []).some((f) => f && f.kind === 'condensation_dome');
    const slabsActive = (R._fx3d || []).some((f) => f && f.kind === 'concrete_slabs');
    const damageOnImpact = window.__cmDamageFlag();
    return {
      eyeBeforeImpact,
      lumaAtDetonation,
      missileMeshGone,
      domeActive,
      slabsActive,
      damageOnImpact,
      telImpact: { ...(R._lastCruiseMissileTelemetry || {}) }
    };
  });
  console.log('[CRUISE_MISSILE_DETONATION]', cmDetRes);
  await page.screenshot({ path: path.join(REFS_DIR, 'q9_cruise_missile_detonation_d3d11.png') });

  // Step +500ms past 340ms shake decay to verify hoverEyeDrift === 0
  const cmSettleRes = await page.evaluate((eyeBefore) => {
    const R = window.__gzLoop.renderer.renderer3d;
    for (let k = 0; k < 40; k++) window.__simStepFrame(16);
    const eyeAfter = [...R.camera.eyePos];
    const hoverEyeDrift = +Math.hypot(
      eyeAfter[0] - eyeBefore[0],
      eyeAfter[1] - eyeBefore[1],
      eyeAfter[2] - eyeBefore[2]
    ).toFixed(5);
    return {
      hoverEyeDrift,
      telFinal: { ...(R._lastCruiseMissileTelemetry || {}) }
    };
  }, cmDetRes.eyeBeforeImpact);
  console.log('[CRUISE_MISSILE_SETTLE]', cmSettleRes);

  const cmTel = cmSettleRes.telFinal;
  assert.equal(cmDetRes.missileMeshGone, true, 'Cruise missile 3D mesh must vanish strictly at t=1.0 impact');
  assert.equal(cmDetRes.domeActive, true, 'Spherical condensation shockwave dome must expand at t=1.0');
  assert.equal(cmDetRes.slabsActive, true, 'Concrete panel slabs must eject at t=1.0');
  assert.equal(cmDetRes.damageOnImpact, true, '-HP damage callback must fire at t=1.0');
  assert.ok(cmTel.observedCruiseMinWy >= 22.0 && cmTel.observedPeakWy <= 27.0, `Cruise altitude [${cmTel.observedCruiseMinWy}..${cmTel.observedPeakWy}] must stay in [22.0..27.0]m`);
  assert.ok(cmTel.terminalDiveAngleDeg >= 45.0 && cmTel.terminalDiveAngleDeg <= 58.0, `terminalDiveAngleDeg=${cmTel.terminalDiveAngleDeg} must be in [45..58]°`);
  assert.ok(cmTel.maxBankDeg >= 8.0, `maxBankDeg=${cmTel.maxBankDeg}° must show real aerodynamic banking`);
  assert.equal(cmTel.buildingClipFrames, 0, `Cruise missile buildingClipFrames=${cmTel.buildingClipFrames} must be 0`);
  assert.ok(cmTel.peakCameraShakeM > 0.02 && cmTel.peakCameraShakeM <= 0.14, `peakCameraShakeM=${cmTel.peakCameraShakeM} must be <= 0.14m`);
  assert.equal(cmSettleRes.hoverEyeDrift, 0, `hoverEyeDrift=${cmSettleRes.hoverEyeDrift} must return strictly to 0`);
  assert.ok(cmDetRes.lumaAtDetonation.globalMeanLuma < 58, `Cruise missile detonation globalMeanLuma=${cmDetRes.lumaAtDetonation.globalMeanLuma} >= 58`);

  // =========================================================================
  // 4. SQUADCAM NEAR-PLANE GUARD & 120-FRAME LIVE rAF p95FrameMs BENCHMARK (NO readPixels!)
  // =========================================================================
  const sqGuard = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    R._overviewManualPanned = false;
    const ass = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    L.selectUnitById(ass.uid, { noCamera: true, silent: true });
    L.enterSquadCam(ass.uid, { immediate: true, silent: true });
    for (let i = 0; i < 5; i++) window.__simStepFrame(16);
    L.renderer.triggerHqCruiseMissile(Math.min(S.width - 2, ass.x + 2), ass.y, {
      team: 'player',
      firstDelayMs: 0,
      flightDurationMs: 780
    });
    for (let step = 0; step < 52; step++) window.__simStepFrame(16);
    const lumaSq = window.__measureMeanLuma();
    L.exitSquadCam(true);
    for (let i = 0; i < 4; i++) window.__simStepFrame(16);
    return lumaSq;
  });
  console.log('[SQUADCAM_GUARD]', sqGuard);
  assert.ok(sqGuard.globalMeanLuma < 58, `SquadCam globalMeanLuma=${sqGuard.globalMeanLuma} >= 58`);
  assert.ok(sqGuard.centerPitchBlackPct <= 1.2, `SquadCam centerPitchBlackPct=${sqGuard.centerPitchBlackPct}% > 1.2%`);

  const perfRes = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    L._bgPaused = false;
    L._startRenderLoop();
    await new Promise((resolve) => {
      let w = 0;
      const step = () => (++w >= 15 ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    });
    const tnk = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
    const apc = S.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'apc' || u.typeId === 'ifv'));
    R.recordUnitFire(tnk.uid, 8, 12, 8, 9, { spriteType: 'tnk', warhead: 'kinetic', team: 'player' });
    R.recordUnitFire(apc.uid, 11, 12, 11, 9, { spriteType: 'apc', warhead: 'kinetic', team: 'player' });
    L.renderer.triggerHqCruiseMissile(9, 8, { team: 'player', firstDelayMs: 40, flightDurationMs: 1120 });

    const deltas = [];
    await new Promise((resolve) => {
      let last = performance.now();
      let n = 0;
      const measure = (now) => {
        deltas.push(now - last);
        last = now;
        if (++n >= 120) resolve();
        else requestAnimationFrame(measure);
      };
      requestAnimationFrame((t0) => {
        last = t0;
        requestAnimationFrame(measure);
      });
    });
    deltas.sort((a, b) => a - b);
    return {
      frames: deltas.length,
      p50FrameMs: +deltas[Math.floor(deltas.length * 0.50)].toFixed(2),
      p95FrameMs: +deltas[Math.floor(deltas.length * 0.95)].toFixed(2)
    };
  });
  console.log('[PERF_TANK_BTR_MISSILE_120F]', perfRes);
  assert.ok(perfRes.p95FrameMs <= 16.8, `p95FrameMs=${perfRes.p95FrameMs}ms exceeds 16.8ms budget`);
  assert.equal(errors.length, 0, `Unexpected runtime errors: ${errors.join('; ')}`);

  console.log('[PASS] verify_ballistics_tank_missile_d3d11 — ALL TANK 125MM, BTR 30MM & CRUISE MISSILE GATES VERIFIED!');
} finally {
  if (browser) await browser.close().catch(() => {});
  await new Promise((ok) => server.close(ok));
}

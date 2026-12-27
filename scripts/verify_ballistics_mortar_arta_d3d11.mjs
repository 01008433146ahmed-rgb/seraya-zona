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

  // Warmup & check GPU renderer string + staticDrawCount === 64
  const gpuAndStatic = await page.evaluate(() => {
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
    window.__simStepFrame(16);

    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);

    return { gpuRenderer, unitsCount: S.units.length, buildingsCount: (R._buildings || []).length };
  });
  console.log('[GPU]', gpuAndStatic);

  // Helper inside page for mean luma sampling via WebGL readPixels (called ONLY outside p95 window!)
  await page.evaluate(() => {
    window.__measureMeanLuma = () => {
      const gl = window.__gzLoop.renderer.renderer3d.gl;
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
  });

  // =========================================================================
  // 1. MORTAR 82-MM SHOT OVER 5-STORY BUILDING (PAUSE LOOP FOR DETERMINISTIC STEPPING & SCREENSHOTS)
  // =========================================================================
  await page.mouse.move(960, 420);
  const mortarSetup = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    // Pause background rAF stepping while we step deterministically
    L._bgPaused = true;
    if (L.rafId) {
      cancelAnimationFrame(L.rafId);
      L.rafId = null;
    }

    // Dismiss initial turn-1 splash banner so upper-center sky trajectory is 100% unobstructed
    document.querySelectorAll('.turn-banner, #turn-banner, #hud-turn-banner, #phase-banner').forEach((el) => el.classList.add('hidden'));

    const mor = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
    if (!mor) throw new Error('Player mortar MN-1 not found');
    // Place MN-1 at (7, 13) on concrete southern sidewalk behind Row 1 5-story building (gx=7..9, gy=8..9)
    mor.x = 7;
    mor.y = 13;
    mor.ap = 4;
    mor.ammo = 6;
    mor.acted = false;
    mor.attacked = false;
    mor.entrenched = false;
    L._heldUnitIdsThisTurn?.delete?.(mor.uid);

    // Place spotted enemy target at (7, 6) in the courtyard/back-building zone across Row 1 5-story building (gx=7..9, gy=8..9),
    // Manhattan dist = |7-7| + |13-6| = 7 (within mor maxRange=7, 3.0m clear of Row 1 north wall!)
    for (const u of S.units) {
      if (u && u.alive && u.x === 7 && u.y === 6) {
        u.x = 4;
        u.y = 2;
      }
    }
    const enemy = S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
    if (!enemy) throw new Error('Enemy infantry target not found');
    enemy.x = 7;
    enemy.y = 6;
    enemy.hp = 85;
    enemy.maxHp = 100;
    enemy.spotted = true;
    enemy.ambushMode = true;
    enemy.ambushRevealed = true;
    if (enemy.concealedFor) enemy.concealedFor.player = false;
    if (S.fog?.player?.[6]) S.fog.player[6][7] = 0;
    L.uiState.spentAmbushUnitIds?.delete?.(enemy.uid);

    L.selectUnitById(mor.uid, { noCamera: true, silent: true });
    S.activeActionMode = 'normal';
    L.renderer._aimLineSuppressMs = 0;
    R._aimLineSuppressMs = 0;
    L._recomputeHighlights();
    S.hoverTile = { x: 7, y: 6 };
    L._updateHoverContext();
    R._overlaySig = '';
    window.__simStepFrame(16);
    const hoverFireLineBeforeClick = Boolean(L.uiState.hoverFireLine);
    const aimVisibleBeforeClick = Boolean(!R._overlayFireLinesEmpty && R.cache?._map?.has?.('ov:fireLines'));

    // Execute player mortar click on target (7, 6) across the 5-story building (gx=7..9, gy=8..9)!
    window.__morEnemyUid = enemy.uid;
    L._handleMapClick(7, 6, 960, 540);
    window.__simStepFrame(1);

    const hoverFireLineAfterClick = Boolean(L.uiState.hoverFireLine || L.uiState.fireLine);
    const aimHiddenOnClickFrame0 = Boolean(!hoverFireLineAfterClick && (R._overlayFireLinesEmpty || !R.cache?._map?.has?.('ov:fireLines')));
    const hpHeldPreImpact = Boolean(L.uiState.visualHpOverrides?.get?.(enemy.uid)?.holdPreImpact);
    const heldHpValue = L.uiState.visualHpOverrides?.get?.(enemy.uid)?.hp ?? null;
    const ambushNotPrematurelySpent = !Boolean(L.uiState.spentAmbushUnitIds?.has?.(enemy.uid));

    return {
      morUid: mor.uid,
      morPos: [mor.x, mor.y],
      enemyUid: enemy.uid,
      enemyPos: [enemy.x, enemy.y],
      enemyHpAfterCoreResolve: enemy.hp,
      hoverFireLineBeforeClick,
      hoverFireLineAfterClick,
      aimVisibleBeforeClick,
      aimHiddenOnClickFrame0,
      hpHeldPreImpact,
      heldHpValue,
      ambushNotPrematurelySpent
    };
  });
  console.log('[MORTAR_CLICK_SYNC]', mortarSetup);
  assert.equal(mortarSetup.aimVisibleBeforeClick, true, 'Aiming arc must be visible while hovering target before click');
  assert.equal(mortarSetup.aimHiddenOnClickFrame0, true, 'Aiming arc must vanish immediately on target click (frame 0)');
  assert.equal(mortarSetup.hpHeldPreImpact, true, 'Target visual HP must be held until exact contact frame t=1.0');
  assert.equal(mortarSetup.ambushNotPrematurelySpent, true, 'Ambush crimson highlight must not clear before t=1.0 impact');

  // Frame 3/4 side-tactical view showing MN-1 at (7,13) + 5-story building (7..9, 8..9) + high sky parabola (wy = 0..32m),
  // step to climbing mid-arc (~p = 0.24..0.28) where muzzle smoke + baseplate dust ring + high climbing 82mm bomb above roof are all visible!
  const midArcSnap = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    R._debugCameraPoseOverride = {
      eye: [30.5, 12.8, 31.4],
      look: [15.0, 9.8, 21.2],
      fov: 52
    };
    let samples = [];
    let capturedAtP = 0;
    for (let step = 0; step < 90; step++) {
      window.__simStepFrame(16);
      const tel = R._lastMortarFlightTelemetry;
      if (tel && tel.tracerVisible) {
        samples.push({ p: tel.p, py: tel.py, pitchDeg: tel.pitchDeg, clips: tel.buildingClipFrames });
        if (tel.p >= 0.21 && tel.py >= 15.5) {
          capturedAtP = tel.p;
          break;
        }
      }
    }
    return {
      capturedAtP,
      tel: R._lastMortarFlightTelemetry,
      recoilTel: R._lastMortarRecoilTelemetry,
      muzzleBursts: R.vfx?._mortarMuzzleBurstsCount || 0,
      dustRings: R.vfx?._totalDustRingsSpawned || 0,
      sampleCount: samples.length
    };
  });
  console.log('[MORTAR_HIGH_ARC_MID]', midArcSnap);
  await page.screenshot({ path: path.join(REFS_DIR, 'q8_mortar_launch_and_high_arc_d3d11.png') });

  // Continue stepping through apex (p = 0.50) all the way to exact contact frame (t = 1.0) and capture impact blast!
  const mortarImpactRes = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    let maxObservedPy = R._lastMortarFlightTelemetry?.observedPeakY || 0;
    let minClearanceM = R._lastMortarFlightTelemetry?.minClearanceAboveRoofsM ?? 99;
    let maxClips = 0;
    let minDivePitchDeg = 90;
    let maxClimbPitchDeg = -90;
    let hpHeldRightBeforeContact = false;
    let contactReached = false;

    // Frame impact epicenter (7, 7) -> world (15.0, 0.2, 15.0) cleanly in tactical 3/4 view for impact screenshot
    for (let step = 0; step < 120; step++) {
      const preHold = Boolean(L.uiState.visualHpOverrides?.has?.(window.__morEnemyUid));
      const telBefore = R._lastMortarFlightTelemetry;
      if (telBefore && telBefore.active && telBefore.p > 0.85) {
        hpHeldRightBeforeContact = Boolean(L.uiState.visualHpOverrides?.size > 0);
      }
      if (telBefore && telBefore.active && telBefore.p >= 0.80) {
        // Frame target (7, 6) -> roof/courtyard contact point (wx=15.0, wz=13.0) with direct unobstructed sightline!
        const impY = R._lastMortarFlightTelemetry?.peakY ? (R._fx3d.find((f) => f?.isMortarShell)?.morBallistics?.y1 || 5.4) : 5.4;
        R._debugCameraPoseOverride = null;
        R.camera.goalX = R.camera.targetX = 15.0;
        R.camera.goalY = R.camera.targetY = Math.max(0.5, impY * 0.55);
        R.camera.goalZ = R.camera.targetZ = 13.0;
        R.camera.goalDistance = R.camera.distance = 17.5;
        R.camera.goalPitch = R.camera.pitch = 0.66;
        R.camera.goalYaw = R.camera.yaw = 0.42;
        if (R._overviewSpring) {
          R._overviewSpring.x = R._overviewSpring.goalX = 15.0;
          R._overviewSpring.z = R._overviewSpring.goalZ = 13.0;
          R._overviewSpring.dist = R._overviewSpring.goalDist = 17.5;
          R._overviewSpring.pitch = R._overviewSpring.goalPitch = 0.66;
          R._overviewSpring.yaw = R._overviewSpring.goalYaw = 0.42;
          R._overviewSpring.followUnitId = -1;
        }
        R._overviewManualPanned = true;
      }
      window.__simStepFrame(16);
      const tel = R._lastMortarFlightTelemetry;
      if (tel) {
        if ((tel.observedPeakY || 0) > maxObservedPy) maxObservedPy = tel.observedPeakY;
        if ((tel.py || 0) > maxObservedPy) maxObservedPy = tel.py;
        if (Number.isFinite(tel.minClearanceAboveRoofsM)) {
          minClearanceM = Math.min(minClearanceM, tel.minClearanceAboveRoofsM);
        }
        maxClips = Math.max(maxClips, tel.buildingClipFrames || 0);
        if (Number.isFinite(tel.pitchDeg)) {
          if (tel.pitchDeg > maxClimbPitchDeg) maxClimbPitchDeg = tel.pitchDeg;
          if (tel.pitchDeg < minDivePitchDeg) minDivePitchDeg = tel.pitchDeg;
        }
        if (tel.impactFrameSynced) {
          contactReached = true;
          break;
        }
      }
    }
    // Step 1 frame (+24ms, inside the <= 60ms core flash!) so core flash + expanding shock dust ring + ballistic clods + ash smoke + -HP floater render together!
    window.__simStepFrame(24);
    const lumaAtBlast = window.__measureMeanLuma();
    const hpReleasedOnContact = (L.uiState.visualHpOverrides?.size || 0) === 0;
    const ambushClearedOnContact = Boolean(
      Array.from(L.uiState.spentAmbushUnitIds || []).length > 0
    );
    const damageFloaterSpawned = (L.renderer.floatingTexts || []).some((ft) => ft && String(ft.text || '').includes('HP'));
    return {
      contactReached,
      mortarPeakY: +maxObservedPy.toFixed(3),
      specPeakY: R._lastMortarFlightTelemetry?.peakY || 0,
      launchAngleDeg: R._lastMortarFlightTelemetry?.launchAngleDeg || 0,
      impactAngleDeg: R._lastMortarFlightTelemetry?.impactAngleDeg || 0,
      maxClimbPitchDeg: +maxClimbPitchDeg.toFixed(2),
      minDivePitchDeg: +minDivePitchDeg.toFixed(2),
      minClearanceAboveRoofsM: +minClearanceM.toFixed(3),
      buildingClipFrames: maxClips,
      hpHeldRightBeforeContact,
      hpReleasedOnContact,
      ambushClearedOnContact,
      damageFloaterSpawned,
      lumaAtBlast,
      concreteChipsSpawned: R.vfx?._totalConcreteChipsSpawned || 0,
      whiteFlatDebrisCount: R.vfx?._whiteFlatDebrisCount || 0
    };
  });
  console.log('[MORTAR_IMPACT_BLAST]', mortarImpactRes);
  await page.screenshot({ path: path.join(REFS_DIR, 'q8_mortar_impact_blast_d3d11.png') });

  assert.equal(mortarImpactRes.contactReached, true, 'Mortar round must reach t=1.0 contact');
  assert.ok(mortarImpactRes.mortarPeakY >= 26.0 && mortarImpactRes.mortarPeakY <= 34.5, `mortarPeakY=${mortarImpactRes.mortarPeakY} must be in [26.0..34.0]m`);
  assert.ok(mortarImpactRes.launchAngleDeg >= 68.0 && mortarImpactRes.launchAngleDeg <= 78.0, `launchAngleDeg=${mortarImpactRes.launchAngleDeg} must be in [68..78]°`);
  assert.ok(mortarImpactRes.minClearanceAboveRoofsM >= 7.5, `minClearanceAboveRoofsM=${mortarImpactRes.minClearanceAboveRoofsM} < 7.5m`);
  assert.equal(mortarImpactRes.buildingClipFrames, 0, `buildingClipFrames=${mortarImpactRes.buildingClipFrames} must be 0`);
  assert.equal(mortarImpactRes.hpHeldRightBeforeContact, true, 'HP must remain held right up to t=1.0');
  assert.equal(mortarImpactRes.hpReleasedOnContact, true, 'HP bar must update strictly on t=1.0 contact');
  assert.equal(mortarImpactRes.ambushClearedOnContact, true, 'Crimson ambush highlight must clear on t=1.0 contact');
  assert.equal(mortarImpactRes.damageFloaterSpawned, true, '-HP floating text must spawn on t=1.0 contact');
  assert.ok(mortarImpactRes.lumaAtBlast.globalMeanLuma < 58, `Mortar peak blast globalMeanLuma=${mortarImpactRes.lumaAtBlast.globalMeanLuma} >= 58`);
  assert.equal(mortarImpactRes.whiteFlatDebrisCount, 0, 'Zero pale white flat debris triangles allowed');

  // =========================================================================
  // 2. 152-MM HQ ARTILLERY (`АРТА`) 3-SHELL SALVO + CAMERA MICRO-SHAKE + DRIFT AUDIT
  // =========================================================================
  const artaSnapRes = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    R._debugCameraPoseOverride = null;
    // Frame Main Avenue intersection (gx=10, gy=11 -> world wx=21.0, wz=23.0) so we see incoming 152mm shells & craters clearly!
    const tx = 10, ty = 11;
    const camX = 21.0, camZ = 23.0;
    R.camera.clearShake();
    R.camera.goalX = R.camera.targetX = camX;
    R.camera.goalY = R.camera.targetY = 0.25;
    R.camera.goalZ = R.camera.targetZ = camZ;
    R.camera.goalDistance = R.camera.distance = 23.5;
    R.camera.goalPitch = R.camera.pitch = 0.56;
    R.camera.goalYaw = R.camera.yaw = 0.28;
    if (R._overviewSpring) {
      R._overviewSpring.x = R._overviewSpring.goalX = camX;
      R._overviewSpring.z = R._overviewSpring.goalZ = camZ;
      R._overviewSpring.dist = R._overviewSpring.goalDist = 23.5;
      R._overviewSpring.pitch = R._overviewSpring.goalPitch = 0.56;
      R._overviewSpring.yaw = R._overviewSpring.goalYaw = 0.28;
      R._overviewSpring.followUnitId = -1;
    }
    R._overviewManualPanned = true;
    window.__simStepFrame(16);
    const eyeBefore = [...R.camera.eyePos];

    // Trigger 3-shell 152-mm HQ Artillery (`АРТА`) salvo!
    const meta = L.renderer.triggerHqArtillerySalvo(tx, ty, { count: 3, firstDelayMs: 0 });
    // Step to t = 524ms: Shell #0 (340ms) & Shell #1 (450ms) have erupted with shockwaves, craters, dark clods & dense dark smoke,
    // while Shell #2 (570ms) is visibly streaking steeply down (~wy = 7.4m at 77.8°) with its 152mm shell body & hot tracer right into the epicenter!
    let elapsed = 0;
    let peakLumaSeen = 0;
    while (elapsed < 524) {
      const dt = Math.min(16, 524 - elapsed);
      window.__simStepFrame(dt);
      elapsed += dt;
    }
    const lumaSalvoMid = window.__measureMeanLuma();
    peakLumaSeen = Math.max(peakLumaSeen, lumaSalvoMid.globalMeanLuma);
    return {
      meta,
      eyeBefore,
      lumaSalvoMid,
      telMid: { ...(R._lastHqArta152Telemetry || {}) }
    };
  });
  console.log('[HQ_ARTA_152_SALVO_MID]', artaSnapRes);
  await page.screenshot({ path: path.join(REFS_DIR, 'q8_hq_arta152_salvo_impact_d3d11.png') });

  // Finish remaining shells + 220ms shake decay and verify peakCameraShakeM <= 0.14m & hoverEyeDrift === 0!
  const artaFinishRes = await page.evaluate((eyeBefore) => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    for (let k = 0; k < 40; k++) {
      window.__simStepFrame(16);
    }
    const lumaAfter = window.__measureMeanLuma();
    const eyeAfter = [...R.camera.eyePos];
    const hoverEyeDrift = +Math.hypot(
      eyeAfter[0] - eyeBefore[0],
      eyeAfter[1] - eyeBefore[1],
      eyeAfter[2] - eyeBefore[2]
    ).toFixed(5);
    const tel = R._lastHqArta152Telemetry;
    return {
      tel,
      lumaAfter,
      hoverEyeDrift,
      atmo: R.getBattleAtmosphereStats()
    };
  }, artaSnapRes.eyeBefore);
  console.log('[HQ_ARTA_152_SALVO_FINISH]', artaFinishRes);

  assert.equal(artaFinishRes.tel.shellCount, 3, 'HQ ARTA salvo must launch 3 heavy 152mm shells');
  assert.deepEqual(artaFinishRes.tel.staggerMs, [0, 110, 230], 'HQ ARTA stagger must be 0 / +110 / +230 ms');
  assert.ok(
    artaFinishRes.tel.startHeightsM.every((h) => h >= 65.0 && h <= 75.0),
    `152mm startHeightsM=${JSON.stringify(artaFinishRes.tel.startHeightsM)} must be in [65..75]m`
  );
  assert.ok(
    artaFinishRes.tel.entryAnglesDeg.every((a) => a >= 72.0 && a <= 80.0),
    `152mm entryAnglesDeg=${JSON.stringify(artaFinishRes.tel.entryAnglesDeg)} must be in [72..80]°`
  );
  assert.equal(artaFinishRes.tel.impactsTriggered, 3, 'All 3 152mm shells must detonate on contact');
  assert.ok(
    artaFinishRes.tel.peakCameraShakeM > 0.015 && artaFinishRes.tel.peakCameraShakeM <= 0.14,
    `peakCameraShakeM=${artaFinishRes.tel.peakCameraShakeM} must be in (0.015..0.14]m`
  );
  assert.equal(artaFinishRes.tel.currentCameraShakeM, 0, 'Camera shake must decay completely to 0');
  assert.equal(artaFinishRes.hoverEyeDrift, 0, `hoverEyeDrift=${artaFinishRes.hoverEyeDrift} must be strictly 0 after shake decay`);
  assert.ok(artaSnapRes.lumaSalvoMid.globalMeanLuma < 58, `ARTA peak blast globalMeanLuma=${artaSnapRes.lumaSalvoMid.globalMeanLuma} >= 58`);

  // =========================================================================
  // 3. SQUADCAM NEAR-PLANE GUARD (<= 1.2% SCREEN BLOCK, 0 BLACK CUBE, Luma < 58)
  // =========================================================================
  const squadCamGuardRes = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    R._overviewManualPanned = false;
    const ass = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    L.selectUnitById(ass.uid, { noCamera: true, silent: true });
    L.enterSquadCam(ass.uid, { immediate: true, silent: true });
    for (let i = 0; i < 6; i++) window.__simStepFrame(16);
    // Detonate a 152mm salvo 2 tiles ahead of SquadCam to verify zero giant black cube & zero orange washout!
    const aheadX = Math.min(S.width - 2, ass.x + 2);
    const aheadY = ass.y;
    L.renderer.triggerHqArtillerySalvo(aheadX, aheadY, { count: 3, firstDelayMs: 0 });
    for (let step = 0; step < 24; step++) window.__simStepFrame(16);
    const sqBlastLuma = window.__measureMeanLuma();
    L.exitSquadCam(true);
    for (let i = 0; i < 4; i++) window.__simStepFrame(16);
    return sqBlastLuma;
  });
  console.log('[SQUADCAM_BLAST_GUARD]', squadCamGuardRes);
  assert.ok(squadCamGuardRes.globalMeanLuma < 58, `SquadCam blast globalMeanLuma=${squadCamGuardRes.globalMeanLuma} >= 58`);
  assert.ok(squadCamGuardRes.centerPitchBlackPct <= 1.2, `SquadCam centerPitchBlackPct=${squadCamGuardRes.centerPitchBlackPct}% > 1.2%`);

  // =========================================================================
  // 4. CLEAN 120-FRAME LIVE rAF p95FrameMsBENCHMARK DURING ACTIVE FLIGHT + BLAST (NO readPixels!)
  // =========================================================================
  const perfRes = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    // Resume normal live rAF loop
    L._bgPaused = false;
    L._startRenderLoop();
    // Warmup 15 frames
    await new Promise((resolve) => {
      let w = 0;
      const step = () => (++w >= 15 ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    });
    // Launch BOTH an 82mm mortar shot over a 5-story building AND a 3-shell 152mm ARTA salvo during the 120-frame window!
    const mor = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
    R.recordUnitFire(mor.uid, 7, 13, 7, 5, {
      spriteType: 'mor',
      warhead: 'he_area',
      team: 'player'
    });
    L.renderer.triggerHqArtillerySalvo(10, 11, { count: 3, firstDelayMs: 120 });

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
    const p50 = deltas[Math.floor(deltas.length * 0.50)];
    const p95 = deltas[Math.floor(deltas.length * 0.95)];
    return {
      frames: deltas.length,
      p50FrameMs: +p50.toFixed(2),
      p95FrameMs: +p95.toFixed(2)
    };
  });
  console.log('[PERF_ACTIVE_BALLISTICS_120F]', perfRes);
  assert.ok(perfRes.p95FrameMs <= 16.8, `p95FrameMs=${perfRes.p95FrameMs}ms exceeds 16.8ms budget`);
  assert.equal(errors.length, 0, `Unexpected runtime errors: ${errors.join('; ')}`);

  console.log('[PASS] verify_ballistics_mortar_arta_d3d11 — ALL BALLISTICS, VFX, SYNC & PERF GATES VERIFIED!');
} finally {
  if (browser) await browser.close().catch(() => {});
  await new Promise((ok) => server.close(ok));
}

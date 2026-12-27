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
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg'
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
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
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
  assert.match(gpuInfo.gpuRenderer, /GTX 1080 Ti.*Direct3D11/);

  // =========================================================================
  // 1. БПЛА-2 (`fpv_fiber`) ROOF-CLEARING FLIGHT OVER 5-STORY BUILDING & HEAT STRIKE
  // =========================================================================
  await page.mouse.move(10, 10);
  const fiberMidRes = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    L._bgPaused = true;
    if (L.rafId) {
      cancelAnimationFrame(L.rafId);
      L.rafId = null;
    }
    document.querySelectorAll('.turn-banner, #turn-banner, #hud-turn-banner, #phase-banner').forEach((el) => el.classList.add('hidden'));

    const fpv2 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
    if (!fpv2) throw new Error('Player БПЛА-2 (fpv_fiber) not found');

    // Clear launch tile (9, 11) south of central 5-story building (gx=7..9, gy=8..9) and target tile (9, 7) at courtyard/cross-street corner north of it!
    for (const u of S.units) {
      if (u && u.alive && ((u.x === 9 && u.y === 11) || (u.x === 9 && u.y === 7) || (u.x === 10 && u.y === 7))) {
        u.x = 1;
        u.y = 1;
      }
    }
    fpv2.x = 9;
    fpv2.y = 11;
    fpv2.ap = 4;
    fpv2.ammo = 1;
    fpv2.acted = false;
    fpv2.attacked = false;
    L._heldUnitIdsThisTurn?.delete?.(fpv2.uid);

    // Place spotted enemy tank behind the 5-story building at (9, 7) (Manhattan dist = 4 <= fpv_fiber range 4, open view from x=10 cross-street!)
    const enemyArmor = S.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk')
      || S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'apc' || u.typeId === 'ifv'))
      || S.units.find((u) => u && u.alive && u.team === 'enemy');
    if (!enemyArmor) throw new Error('Enemy target not found');
    enemyArmor.x = 9;
    enemyArmor.y = 7;
    enemyArmor.hp = 100;
    enemyArmor.maxHp = 100;
    enemyArmor.spotted = true;
    enemyArmor.ambushMode = true;
    enemyArmor.ambushRevealed = true;
    if (enemyArmor.concealedFor) enemyArmor.concealedFor.player = false;
    if (S.fog?.player?.[7]) S.fog.player[7][9] = 0;
    L.uiState.spentAmbushUnitIds?.delete?.(enemyArmor.uid);
    window.__fiberTargetUid = enemyArmor.uid;

    L.selectUnitById(fpv2.uid, { noCamera: true, silent: true });
    S.activeActionMode = 'normal';
    L._recomputeHighlights();
    window.__simStepFrame(16);

    // Launch БПЛА-2 (`fpv_fiber`) across the central 5-story building onto (9, 7)!
    L._handleMapClick(9, 7, 960, 540);
    window.__simStepFrame(4);

    const hpHeldPreImpact = Boolean(L.uiState.visualHpOverrides?.get?.(enemyArmor.uid)?.holdPreImpact);
    const ambushHeldPreImpact = !Boolean(L.uiState.spentAmbushUnitIds?.has?.(enemyArmor.uid));

    // Step to rooftop banked cruise (p ~ 0.44) directly above the playable 5-story panel roofs (`wy = 20.6..22.6 m`)!
    for (let step = 0; step < 60; step++) {
      window.__simStepFrame(16);
      if ((R._lastFpvStrikeTelemetry?.p || 0) >= 0.44) break;
    }
    const tel = R._lastFpvStrikeTelemetry;
    // Frame crisp close 3/4 front-side aerial view looking West-Southwest across the central playable 5-story apartment roofs, balconies & vent blocks!
    R._debugCameraPoseOverride = {
      eye: [tel.px + 1.35, tel.py + 0.56, tel.pz - 1.15],
      look: [tel.px - 2.75, tel.py - 1.85, tel.pz + 0.85],
      fov: 46
    };
    window.__simStepFrame(8);
    return {
      hpHeldPreImpact,
      ambushHeldPreImpact,
      telMid: { ...(R._lastFpvStrikeTelemetry || {}) }
    };
  });
  console.log('[FPV_FIBER_ROOF_CRUISE]', fiberMidRes);
  await page.screenshot({ path: path.join(REFS_DIR, 'q20_fpv_low_flight_above_roofs_d3d11.png') });

  assert.equal(fiberMidRes.hpHeldPreImpact, true, 'Target HP must remain held during FPV rooftop flight');
  assert.equal(fiberMidRes.ambushHeldPreImpact, true, 'Ambush highlight must remain held during FPV rooftop flight');
  assert.equal(fiberMidRes.telMid.overRoofRoute, true, 'Route across 5-story building must trigger over-roof cruise');

  // Step БПЛА-2 through pop-up "горка" & 48..62° terminal dive to exact t = 1.0 contact + 20ms (inside <= 55ms shaped-charge jet & flash)!
  const fiberBlastRes = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    const enemyUid = window.__fiberTargetUid;

    // Frame unobstructed 3/4 street/courtyard view from open cross-street x=10..11 looking straight at enemy tank at (9, 7) -> world (19.0, 0.9, 15.0)!
    R._debugCameraPoseOverride = {
      eye: [24.6, 4.35, 15.35],
      look: [19.0, 1.02, 15.0],
      fov: 44
    };
    window.__simStepFrame(4);

    let hpHeldRightBeforeContact = false;
    for (let step = 0; step < 90; step++) {
      if (!R._lastFpvStrikeTelemetry?.impactTriggered && (R._lastFpvStrikeTelemetry?.p || 0) >= 0.88) {
        if (L.uiState.visualHpOverrides?.has?.(enemyUid)) {
          hpHeldRightBeforeContact = true;
        }
      }
      window.__simStepFrame(14);
      if (R._lastFpvStrikeTelemetry?.impactTriggered) break;
    }
    // Step +28ms (2 x 14ms frames, inside <= 55ms copper-orange cumulative jet) so shockwave dust ring, carbon/armor shards & dense black-grey smoke expand cleanly!
    window.__simStepFrame(14);
    window.__simStepFrame(14);
    const lumaAtBlast = window.__measureMeanLuma();
    const droneMeshGone = !(R._fx3d || []).some((f) => f && f.kind === 'fpv_dive');
    const hpReleasedOnContact = !Boolean(L.uiState.visualHpOverrides?.has?.(enemyUid));
    const ambushClearedOnContact = Boolean(L.uiState.spentAmbushUnitIds?.has?.(enemyUid));
    const damageFloaterSpawned = (L.renderer.floatingTexts || []).some((ft) => ft && String(ft.text || '').length > 0);
    return {
      hpHeldRightBeforeContact,
      droneMeshGone,
      hpReleasedOnContact,
      ambushClearedOnContact,
      damageFloaterSpawned,
      lumaAtBlast,
      telFinal: { ...(R._lastFpvStrikeTelemetry || {}) }
    };
  });
  console.log('[FPV_FIBER_HEAT_BLAST]', fiberBlastRes);
  await page.screenshot({ path: path.join(REFS_DIR, 'q20_fpv_terminal_dive_blast_d3d11.png') });

  const fTel = fiberBlastRes.telFinal;
  assert.equal(fTel.impactTriggered, true, 'fpv_fiber must trigger t=1.0 contact detonation');
  assert.equal(fiberBlastRes.droneMeshGone, true, 'FPV drone mesh must disappear strictly at t=1.0 contact');
  assert.equal(fiberBlastRes.hpHeldRightBeforeContact, true, 'HP must remain held during terminal dive up to t=1.0');
  assert.equal(fiberBlastRes.hpReleasedOnContact, true, 'HP bar must update strictly on t=1.0 contact');
  assert.equal(fiberBlastRes.ambushClearedOnContact, true, 'Ambush highlight must clear strictly on t=1.0 contact');
  assert.equal(fiberBlastRes.damageFloaterSpawned, true, '-HP damage floater must spawn on t=1.0 contact');
  assert.equal(fTel.buildingClipFrames, 0, `fpv_fiber buildingClipFrames=${fTel.buildingClipFrames} must be 0`);
  assert.ok(fTel.observedCruiseMinWy >= 19.5 && fTel.observedPeakWy <= 23.5,
    `fpv_fiber rooftop cruise wy=[${fTel.observedCruiseMinWy}..${fTel.observedPeakWy}] must stay in [19.5..23.5]m`);
  assert.ok(fTel.observedMinPitchDeg >= 22.0 && fTel.observedMaxPitchDeg <= 32.0,
    `fpv_fiber cruise pitch=[${fTel.observedMinPitchDeg}..${fTel.observedMaxPitchDeg}]° must stay in [22..32]°`);
  assert.ok(fTel.observedMaxBankDeg >= 8.0, `fpv_fiber maxBankDeg=${fTel.observedMaxBankDeg}° must show live roll on turns`);
  assert.ok(fTel.terminalDiveAngleDeg >= 48.0 && fTel.terminalDiveAngleDeg <= 62.0,
    `fpv_fiber terminalDiveAngleDeg=${fTel.terminalDiveAngleDeg}° must stay in [48..62]°`);
  assert.ok(fTel.fiberRibbonFrames >= 15, `fpv_fiber must emit continuous optical-fiber thread frames (${fTel.fiberRibbonFrames})`);
  assert.ok(fiberBlastRes.lumaAtBlast.globalMeanLuma < 58,
    `fpv_fiber blast globalMeanLuma=${fiberBlastRes.lumaAtBlast.globalMeanLuma} >= 58`);

  // =========================================================================
  // 2. БПЛА-1 (`fpv` RADIO) ROOF-CLEARING FLIGHT OVER 5-STORY BUILDING & HEAT STRIKE
  // =========================================================================
  const radioStrikeRes = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    R._debugCameraPoseOverride = null;
    // Settle remaining shake from test 1
    for (let k = 0; k < 25; k++) window.__simStepFrame(16);
    R.camera.clearShake();

    const fpv1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv');
    if (!fpv1) throw new Error('Player БПЛА-1 (fpv) not found');

    // Temporarily move any enemy EW units far north-east so БПЛА-1 (4, 12) -> (4, 7) tests clean radio strike first
    for (const u of S.units) {
      if (!u || !u.alive) continue;
      if (u.team === 'enemy' && (u.typeId === 'ew' || u.typeId === 'rer_station')) {
        u.x = 17;
        u.y = 0;
      } else if ((u.x === 4 && u.y === 12) || (u.x === 4 && u.y === 7)) {
        u.x = 1;
        u.y = 2;
      }
    }
    if (Array.isArray(S.ewZones)) S.ewZones.length = 0;

    fpv1.x = 4;
    fpv1.y = 12;
    fpv1.ap = 4;
    fpv1.ammo = 1;
    fpv1.acted = false;
    fpv1.attacked = false;
    L._heldUnitIdsThisTurn?.delete?.(fpv1.uid);

    const enemyInf = S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'))
      || S.units.find((u) => u && u.alive && u.team === 'enemy');
    enemyInf.x = 4;
    enemyInf.y = 7;
    enemyInf.hp = 90;
    enemyInf.maxHp = 100;
    enemyInf.spotted = true;
    if (enemyInf.concealedFor) enemyInf.concealedFor.player = false;
    if (S.fog?.player?.[7]) S.fog.player[7][4] = 0;

    L.selectUnitById(fpv1.uid, { noCamera: true, silent: true });
    S.activeActionMode = 'normal';
    L._recomputeHighlights();
    window.__simStepFrame(16);

    // Launch БПЛА-1 (`fpv`) across `front_left_6x2` 5-story building (gx=0..5, gy=8..9) onto (4, 7)!
    L._handleMapClick(4, 7, 960, 540);
    // Lock Overview camera cleanly on (4, 7) -> world (9.0, 0.5, 15.0) so shake residual drift is measured accurately without pan tween
    R.camera.clearShake();
    R.camera.goalX = R.camera.targetX = 9.0;
    R.camera.goalY = R.camera.targetY = 0.5;
    R.camera.goalZ = R.camera.targetZ = 15.0;
    if (R._overviewSpring) {
      R._overviewSpring.x = R._overviewSpring.goalX = 9.0;
      R._overviewSpring.z = R._overviewSpring.goalZ = 15.0;
      R._overviewSpring.vx = 0;
      R._overviewSpring.vz = 0;
      R._overviewSpring.vDist = 0;
      R._overviewSpring.followUnitId = -1;
    }
    R._overviewManualPanned = true;
    window.__simStepFrame(4);
    const eyeBefore = [...R.camera.eyePos];
    const hpHeldStart = Boolean(L.uiState.visualHpOverrides?.has?.(enemyInf.uid));

    for (let step = 0; step < 120; step++) {
      window.__simStepFrame(16);
      if (R._lastFpvStrikeTelemetry?.impactTriggered) break;
    }
    window.__simStepFrame(18);
    const lumaRadioBlast = window.__measureMeanLuma();
    const hpReleasedEnd = !Boolean(L.uiState.visualHpOverrides?.has?.(enemyInf.uid));
    const telRadio = { ...(R._lastFpvStrikeTelemetry || {}) };

    // Step +400ms past 195ms micro-shake decay to verify 0 camera drift
    for (let k = 0; k < 30; k++) window.__simStepFrame(16);
    const eyeAfter = [...R.camera.eyePos];
    const hoverEyeDrift = +Math.hypot(
      eyeAfter[0] - eyeBefore[0],
      eyeAfter[1] - eyeBefore[1],
      eyeAfter[2] - eyeBefore[2]
    ).toFixed(5);

    return {
      hpHeldStart,
      hpReleasedEnd,
      lumaRadioBlast,
      hoverEyeDrift,
      telRadio
    };
  });
  console.log('[FPV_RADIO_STRIKE]', radioStrikeRes);

  const rTel = radioStrikeRes.telRadio;
  assert.equal(radioStrikeRes.hpHeldStart, true, 'БПЛА-1 target HP must hold at launch');
  assert.equal(radioStrikeRes.hpReleasedEnd, true, 'БПЛА-1 target HP must update at t=1.0 contact');
  assert.equal(rTel.impactTriggered, true, 'БПЛА-1 must detonate at t=1.0');
  assert.equal(rTel.overRoofRoute, true, 'БПЛА-1 across front_left_6x2 must climb over roof');
  assert.equal(rTel.buildingClipFrames, 0, `БПЛА-1 buildingClipFrames=${rTel.buildingClipFrames} must be 0`);
  assert.ok(rTel.observedCruiseMinWy >= 19.5 && rTel.observedPeakWy <= 23.5,
    `БПЛА-1 rooftop wy=[${rTel.observedCruiseMinWy}..${rTel.observedPeakWy}] must stay in [19.5..23.5]m`);
  assert.ok(rTel.terminalDiveAngleDeg >= 48.0 && rTel.terminalDiveAngleDeg <= 62.0,
    `БПЛА-1 terminalDiveAngleDeg=${rTel.terminalDiveAngleDeg}° must stay in [48..62]°`);
  assert.ok(radioStrikeRes.lumaRadioBlast.globalMeanLuma < 58,
    `БПЛА-1 blast globalMeanLuma=${radioStrikeRes.lumaRadioBlast.globalMeanLuma} >= 58`);
  assert.equal(radioStrikeRes.hoverEyeDrift, 0, `hoverEyeDrift=${radioStrikeRes.hoverEyeDrift} must return to 0`);

  // =========================================================================
  // 3. RADIO `fpv` EW INTERCEPTION / SPIRAL TUMBLE CRASH IN ENEMY РЭБ ZONE
  // =========================================================================
  const ewJamRes = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    R.recordUnitFire(null, 10, 12, 10, 7, {
      spriteType: 'fpv',
      warhead: 'top_attack',
      jammedCrash: true,
      immediate: true,
      flightDurationMs: 1120
    });
    for (let step = 0; step < 90; step++) {
      window.__simStepFrame(16);
      if (R._lastFpvStrikeTelemetry?.impactTriggered) break;
    }
    window.__simStepFrame(16);
    return {
      telJam: { ...(R._lastFpvStrikeTelemetry || {}) },
      lumaJam: window.__measureMeanLuma()
    };
  });
  console.log('[FPV_EW_JAM_CRASH]', ewJamRes);
  assert.equal(ewJamRes.telJam.jammedCrash, true);
  assert.equal(ewJamRes.telJam.jamSparksFired, true, 'EW-jammed radio FPV must spark electronics on loss of control');
  assert.ok(ewJamRes.telJam.observedMaxBankDeg > 45.0, 'EW-jammed radio FPV must spiral-roll on loss of stabilization');
  assert.equal(ewJamRes.telJam.buildingClipFrames, 0, 'EW-jammed spiral fall must not clip buildings');
  assert.ok(ewJamRes.lumaJam.globalMeanLuma < 58);

  // =========================================================================
  // 4. SQUADCAM NEAR-PLANE GUARD & 120-FRAME LIVE rAF p95FrameMs BENCHMARK
  // =========================================================================
  const sqGuard = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    R._overviewManualPanned = false;
    const ass = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass' && u.y >= 10)
      || S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    ass.x = 7;
    ass.y = 11;
    L.selectUnitById(ass.uid, { noCamera: true, silent: true });
    L.enterSquadCam(ass.uid, { immediate: true, silent: true });
    for (let i = 0; i < 5; i++) window.__simStepFrame(16);
    R.recordUnitFire(null, ass.x, ass.y, Math.min(S.width - 2, ass.x + 2), Math.max(1, ass.y - 2), {
      spriteType: 'fpv_fiber',
      warhead: 'top_attack',
      immediate: true,
      flightDurationMs: 920
    });
    for (let step = 0; step < 62; step++) window.__simStepFrame(16);
    const lumaSq = window.__measureMeanLuma();
    L.exitSquadCam(true);
    for (let i = 0; i < 4; i++) window.__simStepFrame(16);
    return lumaSq;
  });
  console.log('[SQUADCAM_NEAR_GUARD]', sqGuard);
  assert.ok(sqGuard.globalMeanLuma < 58, `SquadCam globalMeanLuma=${sqGuard.globalMeanLuma} >= 58`);
  assert.ok(sqGuard.centerPitchBlackPct <= 1.2, `SquadCam centerPitchBlackPct=${sqGuard.centerPitchBlackPct}% > 1.2%`);

  const perfRes = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    L.renderer.alignCamera3DToFront(S, true);
    L._bgPaused = false;
    L._startRenderLoop();
    await new Promise((resolve) => {
      let w = 0;
      const step = () => (++w >= 15 ? resolve() : requestAnimationFrame(step));
      requestAnimationFrame(step);
    });

    // Launch concurrent radio FPV + fiber-optic FPV across the 5-story buildings during live 120-frame benchmark!
    R.recordUnitFire(null, 5, 12, 5, 6, { spriteType: 'fpv', warhead: 'top_attack', immediate: true, flightDurationMs: 1580 });
    R.recordUnitFire(null, 10, 12, 10, 7, { spriteType: 'fpv_fiber', warhead: 'top_attack', immediate: true, flightDurationMs: 1520 });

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

    // Static draw call audit
    const gl = R.gl;
    const calls = {};
    const names = new Map();
    for (const [k, v] of R.cache._map) names.set(v.buf, k);
    const origDraw = gl.drawArrays;
    gl.drawArrays = function (...args) {
      const name = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '?';
      const key = name.startsWith('terrain:') ? name : name.split(':')[0];
      calls[key] = (calls[key] || 0) + 1;
      return origDraw.apply(this, args);
    };
    try {
      L.renderer.render(S, L.uiState || {});
    } finally {
      gl.drawArrays = origDraw;
    }
    const staticDrawCount = Object.entries(calls).reduce(
      (a, [k, v]) => a + Number(k === 'bldg' || (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth')) * v,
      0
    );

    return {
      frames: deltas.length,
      p50FrameMs: +deltas[Math.floor(deltas.length * 0.50)].toFixed(2),
      p95FrameMs: +deltas[Math.floor(deltas.length * 0.95)].toFixed(2),
      staticDrawCount
    };
  });
  console.log('[PERF_UAV_STRIKE_120F]', perfRes);
  assert.equal(perfRes.staticDrawCount, 64, `staticDrawCount=${perfRes.staticDrawCount} must remain 64`);
  assert.ok(perfRes.p95FrameMs <= 16.8, `p95FrameMs=${perfRes.p95FrameMs}ms exceeds 16.8ms budget`);
  assert.equal(errors.length, 0, `Unexpected runtime errors: ${errors.join('; ')}`);

  fs.writeFileSync(
    path.join(REFS_DIR, 'q20_uav_flight_strike_audit.json'),
    JSON.stringify({ gpuInfo, fiberMidRes, fiberBlastRes, radioStrikeRes, ewJamRes, sqGuard, perfRes }, null, 2)
  );
  console.log('[PASS] verify_uav_flight_strike_d3d11 — ALL FPV & FIBER-OPTIC UAV 3D FLIGHT & HEAT BLAST GATES VERIFIED!');
} finally {
  if (browser) await browser.close().catch(() => {});
  await new Promise((ok) => server.close(ok));
}

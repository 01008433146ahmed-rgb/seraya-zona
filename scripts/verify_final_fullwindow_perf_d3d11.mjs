import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

assert.ok(fs.existsSync(path.join(DIST_DIR, 'index.html')), 'dist/index.html missing — run build_vkplay.mjs first');

// Verify shader sampler budget directly on packaged dist/src/view/engine3d/shaders3d.js
const distShadersSrc = fs.readFileSync(path.join(DIST_DIR, 'src/view/engine3d/shaders3d.js'), 'utf8');
const distShadersSamplers = (distShadersSrc.match(/uniform\s+sampler2D\s+\w+/g) || []).length;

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

const http404s = [];
const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.resolve(DIST_DIR, '.' + (url === '/' ? '/index.html' : url));
  if (!file.startsWith(DIST_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    http404s.push(url);
    res.writeHead(404).end('Not found');
    return;
  }
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

let browser;
const useHeadedWindow = process.env.GZ_HEADED === '1';
let windowMode = useHeadedWindow ? 'headed_fullwindow_1920x1080' : 'angle_d3d11_fullviewport_1920x1080';
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;

  browser = await chromium.launch({
    headless: !useHeadedWindow,
    args: [
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--window-size=1920,1080',
      '--window-position=0,0',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--disable-backgrounding-occluded-windows'
    ]
  });

  const context = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1
  });
  const page = await context.newPage();
  try { await page.bringToFront(); } catch {}

  const pageErrors = [];
  const consoleErrors = [];
  const externalRequests = [];

  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => {
    const txt = m.text();
    if (m.type() === 'error' || txt.includes('GL_INVALID') || txt.includes('WebGL frame exception')) {
      consoleErrors.push(txt.slice(0, 400));
    }
  });
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith(`http://127.0.0.1:${port}/`) && !u.startsWith('data:') && !u.startsWith('blob:')) {
      externalRequests.push(u);
    }
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'networkidle', timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), null, { timeout: 60000 });
  const wait = (ms) => page.waitForTimeout(ms);
  await wait(600);

  // 1. Audit Main Menu & Newly Re-Baked Splash Screen directly from dist/
  const menuAudit = await page.evaluate(async () => {
    const checkSplash = await new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ ok: true, w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => resolve({ ok: false, w: 0, h: 0 });
      img.src = 'assets/hud/menu_splash_bakhmut.webp';
    });
    const imgs = Array.from(document.querySelectorAll('img'));
    let brokenMenuImgs = 0;
    for (const im of imgs) {
      const src = im.getAttribute('src') || '';
      if (!src) continue;
      if (!im.complete || im.naturalWidth <= 0) brokenMenuImgs++;
    }
    let backdropFilterUsed = false;
    for (const el of document.querySelectorAll('#title-screen, #title-screen *, #boot-splash, #boot-splash *')) {
      const st = getComputedStyle(el);
      const bf = st.backdropFilter || st.webkitBackdropFilter || 'none';
      if (bf && bf !== 'none') {
        backdropFilterUsed = true;
        break;
      }
    }
    return {
      splashAsset: checkSplash,
      brokenMenuImgs,
      backdropFilterUsed
    };
  });

  await page.screenshot({ path: path.join(REFS_DIR, 'q18_final_dist_menu_d3d11.png') });

  // 2. Launch Deterministic Bakhmut Battle from dist/
  await page.evaluate((seed) => {
    const start = __gzLoop.startMatch.bind(__gzLoop);
    __gzLoop.startMatch = (cfg) => start(window.launchCfg = {
      ...cfg,
      rngSeed: seed,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  }, 23366);

  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(
    () => Boolean(window.__gzLoop?.inGame && window.__gzLoop?.renderer?.renderer3d?.available && window.__gzLoop?.state?.units?.length > 10),
    null,
    { timeout: 45000 }
  );

  await page.evaluate(() => {
    window.L = __gzLoop;
    window.R = L.renderer.renderer3d;
    window.S = L.state;
    if (R.flyover?.active) R.flyover.cancel();
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    L.toggleGlobalBuildingCutaway?.(false);

    window.__benchFramesAndCpu = (nFrames, perFrameStep = null) => new Promise((resolve) => {
      const frameDts = [];
      const cpuMs = [];
      let prior = null;
      let idx = 0;
      function step(ts) {
        if (prior !== null) {
          frameDts.push(ts - prior);
          cpuMs.push(Number(R._lastRenderCpuMs || 0));
        }
        prior = ts;
        if (typeof perFrameStep === 'function') {
          perFrameStep(idx, nFrames);
        }
        idx++;
        if (frameDts.length < nFrames) {
          requestAnimationFrame(step);
          return;
        }
        frameDts.sort((a, b) => a - b);
        cpuMs.sort((a, b) => a - b);
        const pct = (arr, q) => +arr[Math.min(arr.length - 1, Math.max(0, Math.ceil(arr.length * q) - 1))].toFixed(3);
        const mean = (arr) => +(arr.reduce((s, v) => s + v, 0) / Math.max(1, arr.length)).toFixed(3);
        resolve({
          frames: frameDts.length,
          meanFrameMs: mean(frameDts),
          medianFrameMs: pct(frameDts, 0.50),
          p95FrameMs: pct(frameDts, 0.95),
          p99FrameMs: pct(frameDts, 0.99),
          maxFrameMs: +frameDts[frameDts.length - 1].toFixed(3),
          meanRenderCpuMs: mean(cpuMs),
          medianRenderCpuMs: pct(cpuMs, 0.50),
          p95RenderCpuMs: pct(cpuMs, 0.95),
          maxRenderCpuMs: +cpuMs[cpuMs.length - 1].toFixed(3)
        });
      }
      requestAnimationFrame(step);
    });
  });

  await wait(1100);
  await page.click('#hud6a-squad-strip [data-callsign="ШТ-2"]', { timeout: 8000 });
  await page.evaluate(() => {
    L.renderer.alignCamera3DToFront(L.state, true);
  });
  await page.mouse.move(10, 10);
  await wait(1200);

  // Capture final Battle Overview screenshot from dist/ BEFORE performance benchmarks
  await page.screenshot({ path: path.join(REFS_DIR, 'q18_final_dist_battle_overview_d3d11.png') });

  // 3. Static Draw Calls, VBO SubData, Unit Symmetry & UI Dirty-Flag Idle Audit
  const battleInvariants = await page.evaluate(async () => {
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);

    L.renderer.render(S, L.uiState || {});
    const calls = {};
    const byBuf = new Map();
    for (const [k, v] of R.cache._map) if (v?.buf) byBuf.set(v.buf, k);
    const playableBlocks = R._buildings.filter((b) => !b.isOutskirts);
    for (const b of playableBlocks) if (b.fullBuf?.buf) byBuf.set(b.fullBuf.buf, 'bldg');
    const origDraw = gl.drawArrays;
    gl.drawArrays = function (mode, first, count) {
      const k = byBuf.get(this.getParameter(this.ARRAY_BUFFER_BINDING)) || 'dyn';
      calls[k] = (calls[k] || 0) + 1;
      return origDraw.call(this, mode, first, count);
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
    let totalStaticVerts = 0;
    for (const [k, entry] of R.cache._map.entries()) {
      if (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth' && entry?.count) {
        totalStaticVerts += entry.count;
      }
    }
    for (const b of playableBlocks) totalStaticVerts += (b.fullBuf?.count || 0);

    // Measure UI dirty-flag discipline across 45 stationary frames
    const mmRedrawBefore = L.ui._minimapRedrawCount || 0;
    const mmSkipBefore = L.ui._minimapDirtySkipCount || 0;
    const wpnDomBefore = L.ui._hud6aWeaponTargets?.domWriteCount || 0;
    await window.__benchFramesAndCpu(45);
    const mmRedrawAfter = L.ui._minimapRedrawCount || 0;
    const mmSkipAfter = L.ui._minimapDirtySkipCount || 0;
    const wpnDomAfter = L.ui._hud6aWeaponTargets?.domWriteCount || 0;

    // Check all visible/HUD images in DOM
    let brokenBattleImgs = 0;
    let loadedHudWebpCount = 0;
    for (const im of document.querySelectorAll('img')) {
      const src = im.getAttribute('src') || '';
      if (!src) continue;
      if (!im.complete || im.naturalWidth <= 0) brokenBattleImgs++;
      else if (src.includes('assets/hud/')) loadedHudWebpCount++;
    }

    const morUnits = S.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor').sort((a, b) => a.x - b.x);
    const hqU = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');

    return {
      gpu,
      viewport: [gl.drawingBufferWidth, gl.drawingBufferHeight],
      staticDrawCount,
      totalStaticVerts,
      vboSubDataReady: Boolean(R.vfx?._vboAlpha && R.vfx?._vboAdd),
      organicFireHearthCount: R._step24FxTelemetry?.organicFireHearthCount ?? 0,
      breachSmokeCount: R._step24FxTelemetry?.breachSmokeCount ?? 0,
      deploymentSymmetry: {
        mor1: morUnits[0] ? [morUnits[0].x, morUnits[0].y] : null,
        hq: hqU ? [hqU.x, hqU.y] : null,
        mor2: morUnits[1] ? [morUnits[1].x, morUnits[1].y] : null
      },
      idleDirtyDiscipline: {
        minimapRedrawDelta: mmRedrawAfter - mmRedrawBefore,
        minimapSkipDelta: mmSkipAfter - mmSkipBefore,
        weaponsDomWriteDelta: wpnDomAfter - wpnDomBefore
      },
      brokenBattleImgs,
      loadedHudWebpCount
    };
  });

  // 4. STRESS STAGE A: 180 frames in Overview with continuous smooth camera rotation
  await page.evaluate(() => window.__benchFramesAndCpu(30)); // warm-up
  const perfOverviewRotate180 = await page.evaluate(() =>
    window.__benchFramesAndCpu(180, (i, total) => {
      const c = R.camera;
      const u = i / total;
      const yaw = Math.sin(u * Math.PI * 2) * 0.62;
      c.yaw = c.goalYaw = yaw;
      if (R._ovSpring) {
        R._ovSpring.yaw = R._ovSpring.goalYaw = yaw;
      }
    })
  );
  await page.evaluate(() => {
    L.renderer.alignCamera3DToFront(L.state, true);
  });
  await wait(350);

  // 5. STRESS STAGE B: 180 frames in SquadCam (`ОТ ОТРЯДА`) on central assault squad ШТ-2 with 3D volumetric infantry & organic fire in frame
  await page.click('#hud6a-squad-strip [data-callsign="ШТ-2"]', { timeout: 8000 });
  await page.keyboard.press('KeyV');
  await wait(950);
  const sqStateCheck = await page.evaluate(() => {
    R._squadCamOffFrustumCulledUnits = 0;
    return Boolean(L.isSquadCamActive?.() || R.isSquadCamActive?.());
  });
  assert.equal(sqStateCheck, true, 'SquadCam failed to activate for Stress Stage B');

  await page.evaluate(() => {
    if (R._squadCam) R._squadCam._benchBaseYaw = R._squadCam.curForwardYaw;
    return window.__benchFramesAndCpu(24);
  }); // warm-up in SquadCam
  const sqBadgeWritesBeforeIdle = await page.evaluate(() => L.ui._sqcamBadgeDomWriteCount || 0);
  await page.evaluate(() => window.__benchFramesAndCpu(30)); // stationary SquadCam dirty check
  const sqBadgeWritesAfterIdle = await page.evaluate(() => L.ui._sqcamBadgeDomWriteCount || 0);

  const perfSquadCam180 = await page.evaluate(() =>
    window.__benchFramesAndCpu(180, (i, total) => {
      const sc = R._squadCam;
      if (sc && Number.isFinite(sc.curForwardYaw)) {
        const baseYaw = Number.isFinite(sc._benchBaseYaw) ? sc._benchBaseYaw : (sc._benchBaseYaw = sc.curForwardYaw);
        const sweep = Math.sin((i / total) * Math.PI * 2) * 0.28;
        sc.freeYaw = baseYaw + sweep;
      }
    })
  );
  const squadCamOffFrustumCulled = await page.evaluate(() => R._squadCamOffFrustumCulledUnits || 0);

  // Exit SquadCam cleanly back to Overview for Stress Stage C (Ballistics Salvo)
  await page.keyboard.press('KeyV');
  await wait(850);
  await page.evaluate(() => {
    L.renderer.alignCamera3DToFront(L.state, true);
  });
  await wait(450);

  // 6. STRESS STAGE C: 120 frames during heavy Ballistics Salvo (152-mm HQ Artillery barrage + 82-mm Mortar + 125-mm Tank shell VFX)
  const perfBallistics120 = await page.evaluate(async () => {
    // Trigger authentic 3-shell 152-mm HQ artillery salvo + high-arc 82-mm mortar + direct 125-mm tank fire into breach zones
    if (typeof R.spawnHqArtilleryBarrage3D === 'function') {
      R.spawnHqArtilleryBarrage3D(S, 5, 9);
    } else if (typeof L.renderer.playHqArtilleryStrike === 'function') {
      L.renderer.playHqArtilleryStrike(S, 5, 9);
    }
    const mor1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
    const tnk1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
    if (mor1 && typeof R.playAttack3D === 'function') {
      R.playAttack3D(S, mor1, 5, 8, { hit: true, damage: 28, weaponMode: 'mg' });
    }
    if (tnk1 && typeof R.playAttack3D === 'function') {
      R.playAttack3D(S, tnk1, 7, 9, { hit: true, damage: 46, weaponMode: 'mg' });
    }
    return window.__benchFramesAndCpu(120, (i) => {
      if (i === 45 && tnk1 && typeof R.playAttack3D === 'function') {
        R.playAttack3D(S, tnk1, 8, 9, { hit: true, damage: 44, weaponMode: 'mg' });
      }
      if (i === 60 && mor1 && typeof R.playAttack3D === 'function') {
        R.playAttack3D(S, mor1, 4, 9, { hit: true, damage: 26, weaponMode: 'mg' });
      }
    });
  });

  const brokenImagesTotal = menuAudit.brokenMenuImgs + battleInvariants.brokenBattleImgs;
  const telemetry = {
    timestamp: new Date().toISOString(),
    servedFromDist: true,
    windowMode,
    shaders3dSamplers: `${distShadersSamplers}/15`,
    menuAudit,
    battleInvariants: {
      ...battleInvariants,
      sqcamIdleBadgeDomWriteDelta: sqBadgeWritesAfterIdle - sqBadgeWritesBeforeIdle,
      squadCamOffFrustumCulledUnitsTotal: squadCamOffFrustumCulled
    },
    benchmarks: {
      overviewRotate180: perfOverviewRotate180,
      squadCamInfantryFire180: perfSquadCam180,
      ballisticsSalvo120: perfBallistics120
    },
    diagnostics: {
      pageErrorsCount: pageErrors.length,
      consoleErrorsCount: consoleErrors.length,
      http404Count: http404s.length,
      externalRequestsCount: externalRequests.length,
      brokenImages: brokenImagesTotal,
      pageErrors,
      consoleErrors,
      http404s,
      externalRequests
    }
  };

  fs.writeFileSync(
    path.join(REFS_DIR, 'q18_final_release_telemetry_d3d11.json'),
    JSON.stringify(telemetry, null, 2)
  );
  console.log(JSON.stringify(telemetry, null, 2));

  assert.equal(distShadersSamplers, 14, `Expected shaders3d = 14/15, got ${distShadersSamplers}/15`);
  assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join('; ')}`);
  assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join('; ')}`);
  assert.equal(http404s.length, 0, `HTTP 404s in dist/: ${http404s.join(', ')}`);
  assert.equal(externalRequests.length, 0, `External requests in dist/: ${externalRequests.join(', ')}`);
  assert.equal(brokenImagesTotal, 0, `Expected brokenImages === 0, got ${brokenImagesTotal}`);
  assert.equal(menuAudit.backdropFilterUsed, false, 'backdrop-filter must not be used on menu/boot overlays');
  assert.deepEqual([menuAudit.splashAsset.ok, menuAudit.splashAsset.w, menuAudit.splashAsset.h], [true, 1920, 1080]);

  assert.match(battleInvariants.gpu, /GTX 1080 Ti.*Direct3D11/i);
  assert.deepEqual(battleInvariants.viewport, [1920, 1080]);
  assert.equal(battleInvariants.staticDrawCount, 64, `Expected staticDrawCount === 64, got ${battleInvariants.staticDrawCount}`);
  assert.equal(battleInvariants.vboSubDataReady, true, 'Expected vboSubDataReady === true');
  assert.deepEqual(battleInvariants.deploymentSymmetry, { mor1: [5, 13], hq: [8, 13], mor2: [11, 13] });
  assert.equal(battleInvariants.idleDirtyDiscipline.minimapRedrawDelta, 0, 'Minimap Canvas redrew while camera & units were stationary!');
  assert.ok(battleInvariants.idleDirtyDiscipline.minimapSkipDelta >= 1, 'Expected minimap dirty-flag skips during idle frames');
  assert.equal(battleInvariants.idleDirtyDiscipline.weaponsDomWriteDelta, 0, 'Weapons dock wrote DOM during idle frames!');
  assert.equal(sqBadgeWritesAfterIdle - sqBadgeWritesBeforeIdle, 0, 'SquadCam plaque wrote DOM during stationary frames!');
  assert.ok(squadCamOffFrustumCulled > 0, 'Expected off-frustum SquadCam unit culling to skip out-of-view squads');

  for (const [label, bm] of [
    ['Overview 180f (rotating)', perfOverviewRotate180],
    ['SquadCam 180f (3D infantry + fire)', perfSquadCam180],
    ['Ballistics Salvo 120f', perfBallistics120]
  ]) {
    assert.ok(bm.p95FrameMs <= 16.8, `${label}: expected p95FrameMs <= 16.8, got ${bm.p95FrameMs}`);
    assert.ok(bm.p95RenderCpuMs <= 1.8, `${label}: expected p95RenderCpuMs <= 1.8, got ${bm.p95RenderCpuMs}`);
  }

  console.log('[verify_final_fullwindow_perf_d3d11] PASS');
} finally {
  try { await browser?.close(); } catch {}
  try { server.close(); } catch {}
}

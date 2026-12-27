import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  throw new Error('dist/index.html not found — run `node scripts/build_vkplay.mjs` first');
}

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
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const rel = urlPath === '/' ? '/index.html' : urlPath;
  const file = path.resolve(DIST_DIR, '.' + rel);
  if (!file.startsWith(DIST_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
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

  page.on('pageerror', (e) => {
    console.error('[PAGEERROR]', String(e));
    errors.push(String(e));
  });
  page.on('console', (m) => {
    const txt = m.text();
    if (txt.includes('INVALID') || m.type() === 'error') {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      errors.push(txt.slice(0, 500));
    }
  });

  await page.goto(`http://127.0.0.1:${port}/?skipIntro=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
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
  await page.waitForFunction(() => __gzLoop.inGame && __gzLoop.state?.units?.length > 10, null, { timeout: 30000 });

  const wait = (ms) => page.waitForTimeout(ms);

  // Align cleanly to Overview & select БПЛА-2 (`fpv_fiber`)
  await page.evaluate(() => {
    window.L = __gzLoop;
    window.R = L.renderer.renderer3d;
    window.S = L.state;
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    document.querySelectorAll('.turn-banner, #turn-banner, #hud-turn-banner, #phase-banner').forEach((el) => el.classList.add('hidden'));
    L.toggleGlobalBuildingCutaway?.(false);
    L.renderer.alignCamera3DToFront(L.state, true);
    R.camera.snapToTarget?.();

    window.__measureFrames = (n) => new Promise((resolve) => {
      const d = [];
      let prior;
      function tick(t) {
        if (prior != null) d.push(t - prior);
        prior = t;
        if (d.length < n) return requestAnimationFrame(tick);
        d.sort((a, b) => a - b);
        resolve({
          n,
          medianMs: +d[n >> 1].toFixed(3),
          p95FrameMs: +d[Math.ceil(n * 0.95) - 1].toFixed(3),
          maxMs: +d[d.length - 1].toFixed(3)
        });
      }
      requestAnimationFrame(tick);
    });
  });

  await page.click('#hud6a-squad-strip [data-callsign="БПЛА-2"]', { timeout: 8000 });
  await page.mouse.move(10, 10);
  await wait(350);

  // Re-snap exact Overview pose and record baseline camera + selectedUnitId before clicking #hud6a-btn-satellite
  const beforeSat = await page.evaluate(() => {
    L.renderer.alignCamera3DToFront(L.state, true);
    R.camera.snapToTarget?.();
    L.renderer.render(L.state, L.uiState || {});
    const cam = R.camera;
    const satBtn = document.getElementById('hud6a-btn-satellite');
    const satLbl = document.getElementById('hud6a-btn-satellite-lbl')?.textContent?.trim() || '';
    const gl = R.gl;
    const gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
    const backdropFilterUsed = [...document.querySelectorAll('#hud-6a, #hud-6a *')]
      .some((el) => el.offsetWidth && getComputedStyle(el).backdropFilter !== 'none');
    return {
      gpu,
      backdropFilterUsed,
      selectedUnitId: L.state.selectedUnitId,
      selectedTypeId: L.state.units.find((u) => u.uid === L.state.selectedUnitId)?.typeId,
      eye: [...cam.eyePos],
      target: [cam.targetX, cam.targetY, cam.targetZ],
      satTitle: satBtn?.getAttribute('title') || '',
      satLbl
    };
  });
  console.log('[BEFORE_SATELLITE]', beforeSat);
  assert.match(beforeSat.gpu, /GTX 1080 Ti.*Direct3D11/);
  assert.equal(beforeSat.backdropFilterUsed, false);
  assert.equal(beforeSat.selectedTypeId, 'fpv_fiber');
  assert.equal(beforeSat.satLbl, 'СПУТНИК');
  assert.ok(beforeSat.satTitle.includes('РАССВЕТ'), `Expected Dawn Satellite title, got: ${beforeSat.satTitle}`);

  // Click #hud6a-btn-satellite and let 1.5s elapse to verify ZERO camera pan / drift!
  await page.click('#hud6a-btn-satellite', { timeout: 5000 });
  await wait(1500);

  const afterSat = await page.evaluate(async () => {
    L.renderer.render(L.state, L.uiState || {});
    const cam = R.camera;
    const eyeNow = [...cam.eyePos];
    const tgtNow = [cam.targetX, cam.targetY, cam.targetZ];
    const enemies = (L.state.units || []).filter((u) => u && u.alive && (u.hp ?? 0) > 0 && u.team !== 'player' && u.embarkedInId == null);
    const revealedEnemies = enemies.filter((u) => u.spotted).length;
    const fogGrid = L.state.fog?.player || [];
    let unrevealedTiles = 0;
    for (let y = 0; y < fogGrid.length; y++) {
      for (let x = 0; x < (fogGrid[y]?.length || 0); x++) {
        if (fogGrid[y][x] !== 0) unrevealedTiles++;
      }
    }
    const markerAudit = L.renderer.getMarkerAuditStats?.() || {};
    const floatingEnemyIconsCount = (markerAudit.floatingEnemyIconsCount || 0) + (markerAudit.enemyBadges?.length || 0) + (R._lastEnemyShieldRects?.length || 0);
    const satLblAfter = document.getElementById('hud6a-btn-satellite-lbl')?.textContent?.trim() || '';
    const toastTxt = document.getElementById('cft-title')?.textContent?.trim() || '';

    // Static draw count & performance budget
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
      L.renderer.render(L.state, L.uiState || {});
    } finally {
      gl.drawArrays = origDraw;
    }
    const staticDrawCount = Object.entries(calls).reduce(
      (a, [k, v]) => a + Number(k === 'bldg' || (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth')) * v,
      0
    );

    // Check hoverEyeDrift across mouse sweep
    const eyeBeforeHover = [...cam.eyePos];
    await window.__measureFrames(25);
    const perfOverview = await window.__measureFrames(90);
    const hoverEyeDrift = Math.hypot(
      cam.eyePos[0] - eyeBeforeHover[0],
      cam.eyePos[1] - eyeBeforeHover[1],
      cam.eyePos[2] - eyeBeforeHover[2]
    );

    return {
      eyeNow,
      tgtNow,
      selectedUnitId: L.state.selectedUnitId,
      selectedTypeId: L.state.units.find((u) => u.uid === L.state.selectedUnitId)?.typeId,
      revealedEnemies,
      totalEnemies: enemies.length,
      unrevealedTiles,
      floatingEnemyIconsCount,
      spottedEnemyBracketsCount: R._lastSpottedEnemyBracketsCount || 0,
      satLblAfter,
      toastTxt,
      staticDrawCount,
      hoverEyeDrift,
      perfOverview
    };
  });

  const cameraEyeDelta = Math.hypot(
    afterSat.eyeNow[0] - beforeSat.eye[0],
    afterSat.eyeNow[1] - beforeSat.eye[1],
    afterSat.eyeNow[2] - beforeSat.eye[2]
  );
  const cameraTargetDelta = Math.hypot(
    afterSat.tgtNow[0] - beforeSat.target[0],
    afterSat.tgtNow[1] - beforeSat.target[1],
    afterSat.tgtNow[2] - beforeSat.target[2]
  );
  console.log('[AFTER_SATELLITE]', { ...afterSat, cameraEyeDelta, cameraTargetDelta });

  assert.ok(afterSat.revealedEnemies >= 8, `Expected revealedEnemies >= 8, got ${afterSat.revealedEnemies}`);
  assert.equal(afterSat.unrevealedTiles, 0, `Full 18x14 sector must be revealed (unrevealedTiles=${afterSat.unrevealedTiles})`);
  assert.ok(cameraEyeDelta < 1e-4, `Camera eye moved after satellite click: delta=${cameraEyeDelta}`);
  assert.ok(cameraTargetDelta < 1e-4, `Camera target moved after satellite click: delta=${cameraTargetDelta}`);
  assert.ok(afterSat.hoverEyeDrift < 1e-4, `hoverEyeDrift=${afterSat.hoverEyeDrift}`);
  assert.equal(afterSat.selectedUnitId, beforeSat.selectedUnitId, 'selectedUnitId must stay on БПЛА-2');
  assert.equal(afterSat.satLblAfter, 'СПУТНИК · КД 2');
  assert.equal(afterSat.floatingEnemyIconsCount, 0, `floatingEnemyIconsCount must be 0, got ${afterSat.floatingEnemyIconsCount}`);
  assert.ok(afterSat.spottedEnemyBracketsCount >= 8, `Expected >= 8 flat ground enemy [ ] brackets, got ${afterSat.spottedEnemyBracketsCount}`);
  assert.equal(afterSat.staticDrawCount, 64, `Expected staticDrawCount=64, got ${afterSat.staticDrawCount}`);
  assert.ok(afterSat.perfOverview.p95FrameMs <= 16.8, `p95FrameMs=${afterSat.perfOverview.p95FrameMs} > 16.8`);

  await page.screenshot({ path: path.join(REFS_DIR, 'sat_fix_stationary_camera_overview_d3d11.png') });

  // Verify HQ-lost disabled label state (`СПУТНИК · ШТАБ ПОТЕРЯН`) and restore HQ right after
  const hqLostCheck = await page.evaluate(() => {
    const hq = L.state.units.find((u) => u && u.team === 'player' && u.typeId === 'hq_bunker');
    const prevAlive = hq?.alive;
    const prevHp = hq?.hp;
    if (hq) { hq.alive = false; hq.hp = 0; }
    L.ui?.invalidateHud6aCache?.();
    L.ui?.updateHud(L.state, L.uiState);
    const lblLostRu = document.getElementById('hud6a-btn-satellite-lbl')?.textContent?.trim() || '';
    const disabledLost = document.getElementById('hud6a-btn-satellite')?.classList.contains('is-disabled') || false;
    if (hq) { hq.alive = prevAlive; hq.hp = prevHp; }
    L.ui?.invalidateHud6aCache?.();
    L.ui?.updateHud(L.state, L.uiState);
    return { lblLostRu, disabledLost };
  });
  console.log('[HQ_LOST_STATE]', hqLostCheck);
  assert.equal(hqLostCheck.lblLostRu, 'СПУТНИК · ШТАБ ПОТЕРЯН');
  assert.equal(hqLostCheck.disabledLost, true);

  // Pan camera manually to northern street (y = 1..2) & 5-story rooftops to capture clean view with ZERO floating icons & crisp flat ground [ ] brackets!
  const northAudit = await page.evaluate(() => {
    const S = L.state;
    const cam = R.camera;
    cam.targetX = 18.0;
    cam.goalX = 18.0;
    cam.targetZ = 4.6;
    cam.goalZ = 4.6;
    cam.dist = 20.5;
    cam.goalDist = 20.5;
    cam.pitch = 0.62;
    cam.goalPitch = 0.62;
    cam.yaw = 0.0;
    cam.goalYaw = 0.0;
    cam.snapToTarget?.();
    L.renderer.render(S, L.uiState || {});

    const markerAudit = L.renderer.getMarkerAuditStats?.() || {};
    const floatingEnemyIconsCount = (markerAudit.floatingEnemyIconsCount || 0) + (markerAudit.enemyBadges?.length || 0) + (R._lastEnemyShieldRects?.length || 0);
    return {
      floatingEnemyIconsCount,
      spottedEnemyBracketsCount: R._lastSpottedEnemyBracketsCount || 0
    };
  });
  console.log('[NORTH_VIEW_AUDIT]', northAudit);
  assert.equal(northAudit.floatingEnemyIconsCount, 0);
  assert.ok(northAudit.spottedEnemyBracketsCount >= 8);

  await page.screenshot({ path: path.join(REFS_DIR, 'sat_fix_north_enemies_no_floating_icons_d3d11.png') });

  // Verify БПЛА-2 (`fpv_fiber`, still selected!) can immediately target & strike a revealed enemy behind the 5-story building!
  const strikeCheck = await page.evaluate(() => {
    const S = L.state;
    const fpv2 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
    if (S.selectedUnitId !== fpv2.uid) throw new Error(`Expected selectedUnitId=${fpv2.uid}, got ${S.selectedUnitId}`);
    // Ensure a spotted enemy sits behind 5-story east_front_ruin at (16, 7) (dist = 6 <= 6)
    const tgt = S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'apc' || u.typeId === 'tnk'))
      || S.units.find((u) => u && u.alive && u.team === 'enemy');
    for (const u of S.units) {
      if (u && u.alive && u.uid !== tgt.uid && u.x === 16 && u.y === 7) { u.x = 14; u.y = 5; }
    }
    tgt.x = 16;
    tgt.y = 7;
    tgt.hp = 100;
    tgt.maxHp = 100;
    L._recomputeHighlights();
    const inHighlights = Boolean(S.highlights?.attack?.some((t) => t.x === 16 && t.y === 7));
    const hpBefore = tgt.hp;
    L._handleMapClick(16, 7, 1200, 420);
    return {
      inHighlights,
      hpBefore,
      hpAfter: tgt.hp,
      fpvActed: Boolean(fpv2.acted || !fpv2.alive)
    };
  });
  console.log('[BPLA2_POST_SAT_STRIKE]', strikeCheck);
  assert.equal(strikeCheck.inHighlights, true, 'БПЛА-2 must immediately have revealed enemy behind building in attack highlights');
  assert.ok(strikeCheck.hpAfter < strikeCheck.hpBefore, `БПЛА-2 strike must deal damage (${strikeCheck.hpBefore} -> ${strikeCheck.hpAfter})`);
  assert.equal(errors.length, 0, `Console/Page errors: ${JSON.stringify(errors)}`);

  console.log('[PASS] verify_satellite_no_pan_and_no_enemy_icons_d3d11: ALL GATES GREEN');
} finally {
  await browser?.close();
  server.close();
}

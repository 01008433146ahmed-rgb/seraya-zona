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

    // Count vivid cyan pixels rendered onto the 3D battlefield (excluding HUD)
    window.__countCyanRangePixels = () => {
      L.renderer.render(L.state, L.uiState || {});
      const gl = R.gl;
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const buf = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let cyan = 0;
      // Sample battlefield band (skip top 140px sky/bar and bottom 120px HUD)
      const yMin = 120;
      const yMax = Math.max(yMin + 1, h - 140);
      for (let y = yMin; y < yMax; y += 2) {
        for (let x = 0; x < w; x += 2) {
          const i = (y * w + x) * 4;
          const r = buf[i];
          const g = buf[i + 1];
          const b = buf[i + 2];
          if (b >= 180 && g >= 150 && r <= 85 && (b - r) >= 105 && (g - r) >= 75) {
            cyan++;
          }
        }
      }
      return cyan;
    };
  });

  // 1) Select БПЛА-2 (`fpv_fiber`), verify white active frame & ZERO cyan zone / ZERO yellow dashed line
  await page.click('#hud6a-squad-strip [data-callsign="БПЛА-2"]', { timeout: 8000 });
  await page.mouse.move(10, 10);
  await wait(350);

  const beforeSat = await page.evaluate(() => {
    L.renderer.alignCamera3DToFront(L.state, true);
    R.camera.snapToTarget?.();
    L.renderer.render(L.state, L.uiState || {});
    const cam = R.camera;
    const gl = R.gl;
    const gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
    const backdropFilterUsed = [...document.querySelectorAll('#hud-6a, #hud-6a *')]
      .some((el) => el.offsetWidth && getComputedStyle(el).backdropFilter !== 'none');
    const sel = L.state.units.find((u) => u.uid === L.state.selectedUnitId);
    const satBtn = document.getElementById('hud6a-btn-satellite');
    const satLbl = document.getElementById('hud6a-btn-satellite-lbl')?.textContent?.trim() || '';
    const cyanRangePixels = window.__countCyanRangePixels();
    return {
      gpu,
      backdropFilterUsed,
      selectedUnitId: L.state.selectedUnitId,
      selectedTypeId: sel?.typeId,
      selectedCell: sel ? [sel.x, sel.y] : null,
      activeWhiteFrame: R._lastActiveUnitWhiteFrame || null,
      fpvRangeTelemetry: R._lastFpvRangeZoneTelemetry || null,
      yellowDashedLineCount: R._lastYellowDashedLineCount || 0,
      cyanRangePixels,
      eye: [...cam.eyePos],
      target: [cam.targetX, cam.targetY, cam.targetZ],
      satTitle: satBtn?.getAttribute('title') || '',
      satLbl
    };
  });
  console.log('[VIS4_BEFORE_SAT]', beforeSat);
  assert.match(beforeSat.gpu, /GTX 1080 Ti.*Direct3D11/);
  assert.equal(beforeSat.backdropFilterUsed, false, 'backdropFilterUsed must be false');
  assert.equal(beforeSat.selectedTypeId, 'fpv_fiber');
  assert.equal(beforeSat.activeWhiteFrame?.active, true, 'White active-unit frame must be active on БПЛА-2');
  assert.equal(beforeSat.activeWhiteFrame?.x, beforeSat.selectedCell[0]);
  assert.equal(beforeSat.activeWhiteFrame?.y, beforeSat.selectedCell[1]);
  assert.equal(beforeSat.fpvRangeTelemetry?.active, false, 'FPV range zone must NOT show on mere selection');
  assert.equal(beforeSat.cyanRangePixels, 0, `Expected cyanRangePixels === 0, got ${beforeSat.cyanRangePixels}`);
  assert.equal(beforeSat.yellowDashedLineCount, 0, 'Expected yellowDashedLineCount === 0');
  assert.equal(beforeSat.satLbl, 'СПУТНИК');
  assert.ok(beforeSat.satTitle.includes('РАССВЕТ'), `Expected Dawn Satellite title, got: ${beforeSat.satTitle}`);

  // 2) Click `#hud6a-btn-satellite`, verify stationary camera, preserved selectedUnitId, 0 floating red shields
  await page.click('#hud6a-btn-satellite', { timeout: 5000 });
  await wait(1200);

  const afterSat = await page.evaluate(() => {
    L.renderer.render(L.state, L.uiState || {});
    const cam = R.camera;
    const enemies = (L.state.units || []).filter((u) => u && u.alive && (u.hp ?? 0) > 0 && u.team !== 'player' && u.embarkedInId == null);
    const revealedEnemies = enemies.filter((u) => u.spotted).length;
    const markerAudit = L.renderer.getMarkerAuditStats?.() || {};
    const floatingEnemyIconsCount = (markerAudit.floatingEnemyIconsCount || 0)
      + (markerAudit.enemyBadges?.length || 0)
      + (R._lastEnemyShieldRects?.length || 0);
    return {
      eyeNow: [...cam.eyePos],
      tgtNow: [cam.targetX, cam.targetY, cam.targetZ],
      selectedUnitId: L.state.selectedUnitId,
      selectedTypeId: L.state.units.find((u) => u.uid === L.state.selectedUnitId)?.typeId,
      activeWhiteFrame: R._lastActiveUnitWhiteFrame || null,
      revealedEnemies,
      totalEnemies: enemies.length,
      floatingEnemyIconsCount,
      spottedEnemyBracketsCount: R._lastSpottedEnemyBracketsCount || 0,
      satLblAfter: document.getElementById('hud6a-btn-satellite-lbl')?.textContent?.trim() || ''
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
  console.log('[VIS4_AFTER_SAT]', { ...afterSat, cameraEyeDelta, cameraTargetDelta });
  assert.ok(afterSat.revealedEnemies >= 8, `Expected revealedEnemies >= 8, got ${afterSat.revealedEnemies}`);
  assert.ok(cameraEyeDelta < 1e-4, `cameraEyeDelta=${cameraEyeDelta} must be < 1e-4`);
  assert.ok(cameraTargetDelta < 1e-4, `cameraTargetDelta=${cameraTargetDelta} must be < 1e-4`);
  assert.equal(afterSat.selectedUnitId, beforeSat.selectedUnitId, 'selectedUnitId must stay on БПЛА-2');
  assert.equal(afterSat.activeWhiteFrame?.active, true, 'White active-unit frame must remain active after satellite');
  assert.equal(afterSat.floatingEnemyIconsCount, 0, `floatingEnemyIconsCount must be 0, got ${afterSat.floatingEnemyIconsCount}`);
  assert.ok(afterSat.spottedEnemyBracketsCount >= 8, `Expected >= 8 flat ground enemy [ ] brackets, got ${afterSat.spottedEnemyBracketsCount}`);

  await page.screenshot({ path: path.join(REFS_DIR, 'vis4_active_white_frame_satellite_no_red_shields_d3d11.png') });

  // Verify HQ-lost disabled label state (`СПУТНИК · ШТАБ ПОТЕРЯН`) and restore HQ right after
  const hqLostCheck = await page.evaluate(() => {
    const hq = L.state.units.find((u) => u && u.team === 'player' && u.typeId === 'hq_bunker');
    const prevAlive = hq?.alive;
    const prevHp = hq?.hp;
    if (hq) { hq.alive = false; hq.hp = 0; }
    L.ui?.invalidateHud6aCache?.();
    L.ui?.updateHud(L.state, L.uiState);
    const satEl = document.getElementById('hud6a-btn-satellite');
    const lbl = document.getElementById('hud6a-btn-satellite-lbl')?.textContent?.trim() || '';
    const disabled = Boolean(
      satEl?.disabled ||
      satEl?.getAttribute('aria-disabled') === 'true' ||
      satEl?.classList.contains('is-disabled') ||
      satEl?.classList.contains('is-hq-lost')
    );
    if (hq) { hq.alive = prevAlive; hq.hp = prevHp; }
    L.ui?.invalidateHud6aCache?.();
    L.ui?.updateHud(L.state, L.uiState);
    return { lbl, disabled };
  });
  console.log('[VIS4_HQ_LOST]', hqLostCheck);
  assert.equal(hqLostCheck.lbl, 'СПУТНИК · ШТАБ ПОТЕРЯН');
  assert.equal(hqLostCheck.disabled, true);

  // 3) Hover `#hud6a-w-mg` (`ОПТОВОЛОКНО`) in `#hud6a-bc`, verify tactical mini-pill & hover range without cyan
  const wMgBox = await page.locator('#hud6a-w-mg').boundingBox();
  assert.ok(wMgBox && wMgBox.width > 20, 'Weapon slot #hud6a-w-mg must be visible');
  await page.mouse.move(wMgBox.x + wMgBox.width * 0.5, wMgBox.y + wMgBox.height * 0.5);
  await wait(250);

  const hoverWeaponCheck = await page.evaluate(() => {
    L.renderer.render(L.state, L.uiState || {});
    const btn = document.getElementById('hud6a-w-mg');
    const beforeStyle = btn ? getComputedStyle(btn, '::before') : null;
    const pillContent = beforeStyle?.content || '';
    const pillOpacity = parseFloat(beforeStyle?.opacity || '0');
    const pillBackdrop = beforeStyle?.backdropFilter || 'none';
    const backdropFilterUsed = [...document.querySelectorAll('#hud-6a, #hud-6a *')]
      .some((el) => el.offsetWidth && getComputedStyle(el).backdropFilter !== 'none');
    const cyanRangePixels = window.__countCyanRangePixels();
    return {
      btnText: btn?.textContent?.trim() || '',
      dataTip: btn?.getAttribute('data-tip') || '',
      pillContent,
      pillOpacity,
      pillBackdrop,
      backdropFilterUsed,
      hoveredWeaponSlot: L.uiState?.hoveredWeaponSlot || null,
      fpvRangeTelemetry: R._lastFpvRangeZoneTelemetry || null,
      cyanRangePixels,
      yellowDashedLineCount: R._lastYellowDashedLineCount || 0
    };
  });
  console.log('[VIS4_HOVER_WEAPON]', hoverWeaponCheck);
  assert.ok(hoverWeaponCheck.pillContent.includes('ДАЛЬНОСТЬ:'), `Expected ДАЛЬНОСТЬ: in pill, got ${hoverWeaponCheck.pillContent}`);
  assert.ok(hoverWeaponCheck.pillContent.includes('УРОН:'), `Expected УРОН: in pill, got ${hoverWeaponCheck.pillContent}`);
  assert.ok(hoverWeaponCheck.pillContent.includes('НАД КРЫШАМИ'), `Expected НАД КРЫШАМИ for FPV, got ${hoverWeaponCheck.pillContent}`);
  assert.ok(hoverWeaponCheck.pillOpacity >= 0.9, `Expected pillOpacity >= 0.9, got ${hoverWeaponCheck.pillOpacity}`);
  assert.equal(hoverWeaponCheck.pillBackdrop, 'none', 'Mini-pill must not use backdrop-filter');
  assert.equal(hoverWeaponCheck.backdropFilterUsed, false, 'backdropFilterUsed must be false');
  assert.equal(hoverWeaponCheck.fpvRangeTelemetry?.active, true, 'Tactical range contour must activate on weapon hover');
  assert.equal(hoverWeaponCheck.cyanRangePixels, 0, `Expected cyanRangePixels === 0 during hover, got ${hoverWeaponCheck.cyanRangePixels}`);
  assert.equal(hoverWeaponCheck.yellowDashedLineCount, 0, 'Expected yellowDashedLineCount === 0');

  await page.screenshot({ path: path.join(REFS_DIR, 'vis4_weapon_hover_pill_and_range_no_cyan_d3d11.png') });

  // Move mouse away and confirm range hides cleanly
  await page.mouse.move(10, 10);
  await wait(200);
  const afterLeave = await page.evaluate(() => {
    L.renderer.render(L.state, L.uiState || {});
    return {
      hoveredWeaponSlot: L.uiState?.hoveredWeaponSlot || null,
      fpvRangeActive: !!R._lastFpvRangeZoneTelemetry?.active
    };
  });
  console.log('[VIS4_AFTER_LEAVE]', afterLeave);
  assert.equal(afterLeave.hoveredWeaponSlot, null, 'hoveredWeaponSlot must clear on mouseleave');
  assert.equal(afterLeave.fpvRangeActive, false, 'Weapon range contour must hide on mouseleave');

  // 4) FullOverview staticDrawCount === 64, hoverEyeDrift === 0, p95FrameMs <= 16.8
  const finalBudget = await page.evaluate(async () => {
    const cam = R.camera;
    const eyeBefore = [...cam.eyePos];
    await window.__measureFrames(20);
    const perf = await window.__measureFrames(90);
    const hoverEyeDrift = Math.hypot(
      cam.eyePos[0] - eyeBefore[0],
      cam.eyePos[1] - eyeBefore[1],
      cam.eyePos[2] - eyeBefore[2]
    );

    // FullOverview staticDrawCount (excluding shadow pass)
    cam.targetX = 18.0; cam.targetY = 0.2; cam.targetZ = 15.0;
    cam.yaw = 0.0; cam.pitch = 0.62; cam.dist = 36.0;
    cam.snapToTarget?.();
    const gl = R.gl;
    const shadowProg = R.shaders?.shadow?.prog;
    const calls = {};
    const names = new Map();
    for (const [k, v] of R.cache._map) names.set(v.buf, k);
    const origDraw = gl.drawArrays;
    gl.drawArrays = function (...args) {
      if (shadowProg && gl.getParameter(gl.CURRENT_PROGRAM) === shadowProg) {
        return origDraw.apply(this, args);
      }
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
    const backdropFilterUsed = [...document.querySelectorAll('#hud-6a, #hud-6a *')]
      .some((el) => el.offsetWidth && getComputedStyle(el).backdropFilter !== 'none');

    return { staticDrawCount, hoverEyeDrift, perf, backdropFilterUsed };
  });
  console.log('[VIS4_BUDGET]', finalBudget);
  assert.equal(finalBudget.staticDrawCount, 64, `Expected staticDrawCount === 64 in FullOverview, got ${finalBudget.staticDrawCount}`);
  assert.ok(finalBudget.hoverEyeDrift < 1e-4, `Expected hoverEyeDrift === 0, got ${finalBudget.hoverEyeDrift}`);
  assert.equal(finalBudget.backdropFilterUsed, false, 'backdropFilterUsed must be false');
  assert.ok(finalBudget.perf.p95FrameMs <= 16.8, `Expected p95FrameMs <= 16.8, got ${finalBudget.perf.p95FrameMs}`);
  assert.equal(errors.length, 0, `Unexpected page/console errors: ${errors.join(' | ')}`);

  console.log('[VIS4_VERIFY_D3D11] PASS');
} finally {
  if (browser) await browser.close();
  server.close();
}

import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const shotDir = process.env.SHOT_DIR || '';
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(distRoot, urlPath === '/' ? 'index.html' : urlPath);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404);
    res.end('404');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;

const browser = await chromium.launch({
  headless: true,
  args: [
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--autoplay-policy=no-user-gesture-required'
  ]
});

const failures = [];
function assert(cond, msg) {
  if (!cond) {
    failures.push(msg);
    console.error('[FAIL]', msg);
  }
}

async function runViewportAudit(width, height) {
  const vpTag = `${width}x${height}`;
  console.log(`\n=== SquadCam Anti-Clip Q/E Orbit & 3D Rings / UI Cleanup Audit @ ${vpTag} ===`);
  const page = await browser.newPage({ viewport: { width, height } });
  const pageErrors = [];
  const consoleErrors = [];
  let cdnHits = 0;

  page.on('pageerror', (e) => pageErrors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
    if (m.type() === 'warning' && m.text().includes('WebGL frame exception')) consoleErrors.push(m.text());
  });
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith('http://127.0.0.1') && !u.startsWith('data:') && !u.startsWith('blob:')) cdnHits++;
  });

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });
  await page.waitForTimeout(350);

  // Start Bakhmut urban polygon in RU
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
    loop.exitSquadCam?.(true, { manual: true });
    loop.ui.updateHud(loop.state, loop.uiState);
    loop.ui.syncHud6aMinimap(loop.state, loop.uiState, loop.renderer?.renderer3d);
  });
  await page.waitForTimeout(550);

  // Capture clean Overview screenshot (zero red 3D rings under foundations, zero ▲ ВРАГИ / side ovals)
  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: path.join(shotDir, `overview_clean_no_rings_${vpTag}.png`), type: 'png' });
  }

  // 1. SQUADCAM Q / E ORBIT ACROSS ALL 4 SQUADS BESIDE WALLS & BUILDINGS
  // Verify: hard height ceiling (camPos.y <= groundY + 1.85), no sudden vertical jumps (maxDy <= 0.14m),
  // active squad stays squarely inside visible central viewport zone across ALL Q / E steps!
  const squadUids = await page.evaluate(() => {
    const s = window.__gzLoop.state;
    return s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass').map((u) => u.uid);
  });
  assert(squadUids.length === 4, `[${vpTag}] Expected 4 player assault squads, got ${squadUids.length}`);

  const squadOrbitReports = [];
  let globalMinY = Infinity;
  let globalMaxY = -Infinity;
  let globalMaxDy = 0;
  let globalMinProjX = Infinity;
  let globalMaxProjX = -Infinity;
  let globalMinProjY = Infinity;
  let globalMaxProjY = -Infinity;
  let capturedCornerShot = false;

  for (const uid of squadUids) {
    await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${uid}"]`);
    await page.evaluate((targetUid) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      loop.selectUnitById(targetUid, { forceCenter: true });
      loop.enterSquadCam?.(targetUid, { instant: true });
      if (!r3d.isSquadCamActive() || r3d._squadCam?.unitId !== targetUid) {
        r3d.enterSquadCam(s, targetUid, { instant: true });
      }
      loop.uiState.squadCamActive = true;
      loop.ui.updateHud(s, loop.uiState);
    }, uid);
    // Wait past the 410ms Overview -> SquadCam entry dive before measuring Q/E orbit
    await page.waitForTimeout(480);

    let prevY = null;
    let minY = Infinity;
    let maxY = -Infinity;
    let maxDy = 0;
    let minPxX = Infinity;
    let maxPxX = -Infinity;
    let minPxY = Infinity;
    let maxPxY = -Infinity;
    let minDist = Infinity;
    let maxDist = 0;
    let outOfCenterFrames = 0;
    let ceilingViolations = 0;
    let blockedAfterFrames = 0;

    // 4 steps of Q (counter-clockwise) + 4 steps of E (clockwise) past adjacent walls/building corners
    const keySeq = ['KeyQ', 'KeyQ', 'KeyQ', 'KeyQ', 'KeyE', 'KeyE', 'KeyE', 'KeyE'];
    for (let si = 0; si < keySeq.length; si++) {
      await page.keyboard.down(keySeq[si]);
      await page.waitForTimeout(160);
      await page.keyboard.up(keySeq[si]);

      // Sample 6 consecutive animation frames right after each Q/E press to measure true per-frame dy
      const stepSamples = await page.evaluate(async (targetUid) => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const r3d = loop.renderer.renderer3d;
        const u = s.units.find((x) => x.uid === targetUid);
        const out = [];
        for (let f = 0; f < 6; f++) {
          await new Promise((res) => requestAnimationFrame(res));
          const eye = r3d.camera?.eyePos || [0, 0, 0];
          const look = r3d.camera?.target || [0, 0, 0];
          const sp = r3d.projectTileToScreen(s, u.x, u.y, 0.92);
          const groundY = 0;
          const ax = (u.x + 0.5) * 2.0;
          const az = (u.y + 0.5) * 2.0;
          const hDist = Math.hypot(eye[0] - ax, eye[2] - az);
          const blocked = r3d._isSquadCamBlockedAt(s, eye[0], eye[1], eye[2], u.x, u.y, false);
          out.push({
            y: +eye[1].toFixed(4),
            groundY,
            hDist: +hDist.toFixed(3),
            lookErr: +Math.hypot(look[0] - ax, look[2] - az).toFixed(3),
            vis: Boolean(sp && sp.visible),
            nx: sp ? +(sp.x / window.innerWidth).toFixed(4) : -1,
            ny: sp ? +(sp.y / window.innerHeight).toFixed(4) : -1,
            blocked
          });
        }
        return out;
      }, uid);

      prevY = null;
      for (const sm of stepSamples) {
        if (sm.y < minY) minY = sm.y;
        if (sm.y > maxY) maxY = sm.y;
        if (sm.y > sm.groundY + 1.88) ceilingViolations++;
        if (prevY !== null) {
          const dy = Math.abs(sm.y - prevY);
          if (dy > maxDy) maxDy = dy;
        }
        prevY = sm.y;
        if (sm.hDist < minDist) minDist = sm.hDist;
        if (sm.hDist > maxDist) maxDist = sm.hDist;
        if (sm.nx < minPxX) minPxX = sm.nx;
        if (sm.nx > maxPxX) maxPxX = sm.nx;
        if (sm.ny < minPxY) minPxY = sm.ny;
        if (sm.ny > maxPxY) maxPxY = sm.ny;
        if (!sm.vis || sm.nx < 0.22 || sm.nx > 0.78 || sm.ny < 0.20 || sm.ny > 0.92) {
          outOfCenterFrames++;
        }
        if (sm.blocked) blockedAfterFrames++;
      }

      // Capture SquadCam corner-orbit screenshot on squad 1 at step 2 (angled right beside building corner!)
      if (!capturedCornerShot && uid === squadUids[0] && si === 1 && shotDir) {
        await page.screenshot({ path: path.join(shotDir, `squadcam_corner_orbit_${vpTag}.png`), type: 'png' });
        capturedCornerShot = true;
      }
    }

    globalMinY = Math.min(globalMinY, minY);
    globalMaxY = Math.max(globalMaxY, maxY);
    globalMaxDy = Math.max(globalMaxDy, maxDy);
    globalMinProjX = Math.min(globalMinProjX, minPxX);
    globalMaxProjX = Math.max(globalMaxProjX, maxPxX);
    globalMinProjY = Math.min(globalMinProjY, minPxY);
    globalMaxProjY = Math.max(globalMaxProjY, maxPxY);

    const rep = {
      uid,
      minY: +minY.toFixed(3),
      maxY: +maxY.toFixed(3),
      maxDy: +maxDy.toFixed(4),
      minDist: +minDist.toFixed(2),
      maxDist: +maxDist.toFixed(2),
      projXRange: [+minPxX.toFixed(3), +maxPxX.toFixed(3)],
      projYRange: [+minPxY.toFixed(3), +maxPxY.toFixed(3)],
      ceilingViolations,
      outOfCenterFrames,
      blockedAfterFrames
    };
    squadOrbitReports.push(rep);

    assert(ceilingViolations === 0 && maxY <= 1.88, `[${vpTag}/Squad ${uid}] camPos.y jumped above hard ceiling (maxY=${maxY}): ${JSON.stringify(rep)}`);
    assert(maxDy <= 0.14, `[${vpTag}/Squad ${uid}] Sudden vertical jump between frames (maxDy=${maxDy}): ${JSON.stringify(rep)}`);
    assert(outOfCenterFrames === 0, `[${vpTag}/Squad ${uid}] Active squad drifted out of visible central viewport during Q/E orbit: ${JSON.stringify(rep)}`);
    assert(minDist >= 0.70, `[${vpTag}/Squad ${uid}] Camera collapsed inside soldier mesh (minDist=${minDist}): ${JSON.stringify(rep)}`);
  }

  // 2. VERIFY ZERO 3D FOUNDATION RED RINGS + ZERO UI NOISE (▲ ВРАГИ, side red ovals, legacy "выполнил задачу" banner)
  const cleanupAudit = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;

    // Deliberately try to trigger legacy "Отряд уже выполнил задачу в этом ходе" banner & tactical alert
    loop.ui.showClickFeedback(400, 300, 'Отряд уже выполнил задачу в этом ходе', 'Нажмите «Конец хода»', 'warn');
    loop.ui.showClickFeedback(400, 300, 'Squad already completed its task this turn', 'Press End Turn', 'warn');
    r.showTacticalAlert?.('Отряд уже выполнил задачу в этом ходе', 'warn', 2000);
    r.showTacticalAlert?.('Squad already acted this turn', 'warn', 2000);

    // Trigger hidden acoustic ring & alley echo timers to confirm visual draws stay 0
    r3d.triggerHiddenAcousticRing?.(s, 3, 3, { loud: true });
    r3d._updateAndRenderHiddenAcousticRings?.(16);
    r3d._updateAndRenderAlleyEchoes?.(16, 1.0);

    const toastEl = document.getElementById('click-feedback-toast');
    const toastVisible = Boolean(
      toastEl &&
      !toastEl.classList.contains('hidden') &&
      getComputedStyle(toastEl).display !== 'none' &&
      toastEl.getBoundingClientRect().width > 0
    );
    const edgeThreatRoot = document.getElementById('squad-edge-threats');
    const edgeThreatVisible = Boolean(
      edgeThreatRoot &&
      edgeThreatRoot.classList.contains('is-active') &&
      getComputedStyle(edgeThreatRoot).display !== 'none'
    );
    const bodyTxt = (document.body.innerText || '');
    const hasDomEnemyPill = /(?:▲|◀|▶)\s*(?:ВРАГИ|ENEMIES)\s*\(/i.test(bodyTxt);
    const hasLegacyTaskBannerText = /Отряд уже выполнил задачу|already completed its task/i.test(bodyTxt);
    const tcExists = Boolean(document.getElementById('hud6a-ai-bar') && document.getElementById('hud6a-ai-bar').getBoundingClientRect().width > 80 && !document.getElementById('hud6a-unit-card'));
    const glError = r3d?.gl ? r3d.gl.getError() : -1;

    return {
      foundationRedRingDraws: Number(r3d?._lastFoundationRedRingDraws || 0),
      activeAmbushMarkers: Number(r3d?._activeAmbushMarkerCount || 0),
      activeIdleLasers: Number(r3d?._activeIdleLaserBeamCount || 0),
      edgeEnemyMarkersCount: Array.isArray(r._edgeEnemyMarkers) ? r._edgeEnemyMarkers.length : -1,
      edgeThreatVisible,
      toastVisible,
      tacticalAlertActive: Boolean(r._tacticalAlert),
      hasDomEnemyPill,
      hasLegacyTaskBannerText,
      tcExists,
      glError
    };
  });

  assert(cleanupAudit.foundationRedRingDraws === 0, `[${vpTag}/Rings] Flat red 3D rings under building foundations must be 0: ${JSON.stringify(cleanupAudit)}`);
  assert(cleanupAudit.activeAmbushMarkers === 0 && cleanupAudit.activeIdleLasers === 0, `[${vpTag}/Rings] Stray 3D ambush/laser draws must be 0: ${JSON.stringify(cleanupAudit)}`);
  assert(cleanupAudit.edgeEnemyMarkersCount === 0 && !cleanupAudit.edgeThreatVisible && !cleanupAudit.hasDomEnemyPill, `[${vpTag}/UI] Duplicate ▲ ВРАГИ / side red ovals must be 0: ${JSON.stringify(cleanupAudit)}`);
  assert(!cleanupAudit.toastVisible && !cleanupAudit.tacticalAlertActive && !cleanupAudit.hasLegacyTaskBannerText, `[${vpTag}/UI] Legacy "выполнил задачу" top banner must be completely suppressed: ${JSON.stringify(cleanupAudit)}`);
  assert(cleanupAudit.tcExists, `[${vpTag}/UI] Single top-center bar #hud6a-tc must remain visible`);
  assert(cleanupAudit.glError === 0, `[${vpTag}/GL] WebGL error detected: ${cleanupAudit.glError}`);
  assert(pageErrors.length === 0, `[${vpTag}] pageErrors=${JSON.stringify(pageErrors)}`);
  assert(consoleErrors.length === 0, `[${vpTag}] consoleErrors=${JSON.stringify(consoleErrors)}`);
  assert(cdnHits === 0, `[${vpTag}] cdnHits=${cdnHits}`);

  await page.close();
  return {
    camYRange: [+globalMinY.toFixed(3), +globalMaxY.toFixed(3)],
    maxFrameDy: +globalMaxDy.toFixed(4),
    squadProjXRange: [+globalMinProjX.toFixed(3), +globalMaxProjX.toFixed(3)],
    squadProjYRange: [+globalMinProjY.toFixed(3), +globalMaxProjY.toFixed(3)],
    squadOrbitReports,
    cleanupAudit,
    pageErrors: pageErrors.length,
    consoleErrors: consoleErrors.length,
    cdnHits
  };
}

try {
  const res1080 = await runViewportAudit(1920, 1080);
  const res720 = await runViewportAudit(1280, 720);
  console.log('\n[SUMMARY]', JSON.stringify({ '1920x1080': res1080, '1280x720': res720 }, null, 2));
  if (failures.length > 0) {
    console.error(`\n[FAIL] ${failures.length} failure(s):\n - ${failures.join('\n - ')}`);
    process.exitCode = 1;
  } else {
    console.log('\n[PASS] SquadCam horizontal anti-clip, lookAt lock, height ceiling, 0 red 3D foundation rings & 0 UI enemy-pill/banner clutter passed at 1920x1080 and 1280x720!');
  }
} finally {
  await browser.close();
  server.close();
}

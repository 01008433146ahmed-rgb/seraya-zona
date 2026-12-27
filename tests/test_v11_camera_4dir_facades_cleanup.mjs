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

function normDeg(rad) {
  let d = (rad * 180) / Math.PI;
  while (d < 0) d += 360;
  while (d >= 360) d -= 360;
  return +d.toFixed(2);
}

function angDiffDeg(aDeg, bDeg) {
  let d = ((aDeg - bDeg) % 360 + 540) % 360 - 180;
  return +Math.abs(d).toFixed(2);
}

async function runViewportAudit(width, height) {
  const vpTag = `${width}x${height}`;
  console.log(`\n=== 4-Dir Camera (Q/E 90°), Zero Mouse Drift, Shallow Horizon & Facade/Roof Cleanup @ ${vpTag} ===`);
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

  // Start Bakhmut urban polygon in Overview first to inspect clean roofs & facades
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

  const overviewCleanup = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const dbgOv = r._lastDebugOverlay || {};
    return {
      facadeOvalDraws: Number(r3d?._lastFacadeOvalDraws || 0),
      roofBeaconDraws: Number(r3d?._lastRoofBeaconDraws || 0),
      foundationRedRingDraws: Number(r3d?._lastFoundationRedRingDraws || 0),
      roofRectFramesDrawn: Number(r._lastRoofRectFramesDrawn || 0),
      facadeRedOverlayDraws: Number(r._lastFacadeRedOverlayDraws || 0),
      occludedTileOutlinesDrawn: Number(dbgOv.occludedTileOutlinesDrawn || 0),
      glError: r3d?.gl ? r3d.gl.getError() : -1
    };
  });

  assert(
    overviewCleanup.facadeOvalDraws === 0 &&
    overviewCleanup.roofBeaconDraws === 0 &&
    overviewCleanup.foundationRedRingDraws === 0 &&
    overviewCleanup.roofRectFramesDrawn === 0 &&
    overviewCleanup.facadeRedOverlayDraws === 0 &&
    overviewCleanup.occludedTileOutlinesDrawn === 0,
    `[${vpTag}/Overview] Facade red ovals / roof rectangles must all be 0: ${JSON.stringify(overviewCleanup)}`
  );
  assert(overviewCleanup.glError === 0, `[${vpTag}/Overview] WebGL error: ${overviewCleanup.glError}`);

  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: path.join(shotDir, `overview_clean_roofs_${vpTag}.png`), type: 'png' });
  }

  // Enter SquadCam on ШТУРМ-1 and let camera settle completely
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, { instant: true });
    loop.uiState.squadCamActive = true;
    loop.ui.updateHud(s, loop.uiState);
  });
  await page.waitForTimeout(550);

  // 1. ZERO MOUSE DRIFT: Sweep mouse across center & all 4 viewport edges (left, right, top, bottom) without pressing Q/E
  const initialYawRad = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._squadCam?.curForwardYaw ?? 0);
  const sweepPoints = [
    [width * 0.50, height * 0.50],
    [4, height * 0.50],           // left edge (dwell!)
    [width - 4, height * 0.50],   // right edge (dwell!)
    [width * 0.50, 6],            // top edge
    [width * 0.50, height - 6],   // bottom edge
    [8, height * 0.35],           // left edge dwell 2
    [width - 8, height * 0.65],   // right edge dwell 2
    [width * 0.50, height * 0.50]
  ];
  let maxMouseYawDriftRad = 0;
  for (const [mx, my] of sweepPoints) {
    await page.mouse.move(mx, my);
    await page.waitForTimeout(240);
    const curYaw = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._squadCam?.curForwardYaw ?? 0);
    let d = Math.abs(curYaw - initialYawRad);
    if (d > Math.PI) d = Math.abs(d - Math.PI * 2);
    if (d > maxMouseYawDriftRad) maxMouseYawDriftRad = d;
  }
  maxMouseYawDriftRad = +maxMouseYawDriftRad.toFixed(6);
  assert(maxMouseYawDriftRad <= 0.001, `[${vpTag}/MouseDrift] Mouse movement/edge hover drifted SquadCam yaw by ${maxMouseYawDriftRad} rad!`);

  // 2. STRICT 4 FIXED DIRECTIONS (90° STEP ON E x4 AND Q x4 BACK)
  const eAnglesDeg = [normDeg(initialYawRad)];
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('KeyE');
    await page.waitForTimeout(480);
    const yNow = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._squadCam?.curForwardYaw ?? 0);
    eAnglesDeg.push(normDeg(yNow));
  }
  const eStepsDeg = [];
  for (let i = 1; i < eAnglesDeg.length; i++) {
    eStepsDeg.push(angDiffDeg(eAnglesDeg[i], eAnglesDeg[i - 1]));
  }
  const eReturnDiffDeg = angDiffDeg(eAnglesDeg[4], eAnglesDeg[0]);

  const qAnglesDeg = [eAnglesDeg[4]];
  for (let i = 0; i < 4; i++) {
    await page.keyboard.press('KeyQ');
    await page.waitForTimeout(480);
    const yNow = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._squadCam?.curForwardYaw ?? 0);
    qAnglesDeg.push(normDeg(yNow));
  }
  const qStepsDeg = [];
  for (let i = 1; i < qAnglesDeg.length; i++) {
    qStepsDeg.push(angDiffDeg(qAnglesDeg[i], qAnglesDeg[i - 1]));
  }
  const qReturnDiffDeg = angDiffDeg(qAnglesDeg[4], qAnglesDeg[0]);

  // Verify post-settle stability (zero fidgeting after Q/E stops)
  const postSettleDrift = await page.evaluate(async () => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    const y0 = r3d._squadCam?.curForwardYaw ?? 0;
    let maxD = 0;
    for (let f = 0; f < 14; f++) {
      await new Promise((r) => requestAnimationFrame(r));
      let d = Math.abs((r3d._squadCam?.curForwardYaw ?? 0) - y0);
      if (d > Math.PI) d = Math.abs(d - Math.PI * 2);
      if (d > maxD) maxD = d;
    }
    return +maxD.toFixed(6);
  });

  const unique4E = new Set(eAnglesDeg.slice(0, 4).map((a) => Math.round(a / 5) * 5));
  assert(unique4E.size === 4, `[${vpTag}/4Dir] E x4 must visit exactly 4 unique 90° angles, got ${JSON.stringify(eAnglesDeg)}`);
  assert(eStepsDeg.every((s) => Math.abs(s - 90) <= 1.0), `[${vpTag}/4Dir] Every E tap must rotate 90° ± 1°, got ${JSON.stringify(eStepsDeg)}`);
  assert(eReturnDiffDeg <= 1.0, `[${vpTag}/4Dir] E x4 must return to start angle, diff=${eReturnDiffDeg}°`);
  assert(qStepsDeg.every((s) => Math.abs(s - 90) <= 1.0) && qReturnDiffDeg <= 1.0, `[${vpTag}/4Dir] Q x4 steps must be 90° ± 1° and return to start: steps=${JSON.stringify(qStepsDeg)}, returnDiff=${qReturnDiffDeg}°`);
  assert(postSettleDrift <= 0.001, `[${vpTag}/4Dir] Camera fidgeted after settling: ${postSettleDrift} rad`);

  // 3. SHALLOW FORWARD HORIZON WITHOUT ASPHALT NOSE-DIVE ACROSS ALL 4 SQUADS & ALL 4 CARDINALS
  const squadUids = await page.evaluate(() => {
    const s = window.__gzLoop.state;
    return s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass').map((u) => u.uid);
  });

  let minPitchDeg = Infinity;
  let maxPitchDeg = -Infinity;
  let minCamY = Infinity;
  let maxCamY = -Infinity;
  let minSquadProjY = Infinity;
  let maxSquadProjY = -Infinity;
  let squadVisibilityFailures = 0;
  let capturedSquadShot = false;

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
    await page.waitForTimeout(300);

    for (let dirIdx = 0; dirIdx < 4; dirIdx++) {
      if (dirIdx > 0) {
        await page.keyboard.press('KeyE');
        await page.waitForTimeout(420);
      }
      const sample = await page.evaluate((targetUid) => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const r3d = loop.renderer.renderer3d;
        const u = s.units.find((x) => x.uid === targetUid);
        const eye = r3d.camera?.eyePos || [0, 0, 0];
        const look = r3d.camera?.target || [0, 0, 0];
        const horiz = Math.max(0.001, Math.hypot(look[0] - eye[0], look[2] - eye[2]));
        const pitchDownDeg = +(Math.atan2(eye[1] - look[1], horiz) * (180 / Math.PI)).toFixed(2);
        const sp = r3d.projectTileToScreen(s, u.x, u.y, 0.96);
        const fwdDist = Math.hypot(look[0] - (u.x + 0.5) * 2.0, look[2] - (u.y + 0.5) * 2.0);
        const glErr = r3d?.gl ? r3d.gl.getError() : -1;
        return {
          y: +eye[1].toFixed(3),
          pitchDownDeg,
          fwdDist: +fwdDist.toFixed(2),
          vis: Boolean(sp && sp.visible),
          nx: sp ? +(sp.x / window.innerWidth).toFixed(3) : -1,
          ny: sp ? +(sp.y / window.innerHeight).toFixed(3) : -1,
          facadeOvalDraws: Number(r3d?._lastFacadeOvalDraws || 0),
          roofBeaconDraws: Number(r3d?._lastRoofBeaconDraws || 0),
          foundationRedRingDraws: Number(r3d?._lastFoundationRedRingDraws || 0),
          glErr
        };
      }, uid);

      if (sample.pitchDownDeg < minPitchDeg) minPitchDeg = sample.pitchDownDeg;
      if (sample.pitchDownDeg > maxPitchDeg) maxPitchDeg = sample.pitchDownDeg;
      if (sample.y < minCamY) minCamY = sample.y;
      if (sample.y > maxCamY) maxCamY = sample.y;
      if (sample.ny < minSquadProjY) minSquadProjY = sample.ny;
      if (sample.ny > maxSquadProjY) maxSquadProjY = sample.ny;

      assert(sample.pitchDownDeg >= 0 && sample.pitchDownDeg <= 22.0, `[${vpTag}/Squad ${uid} dir=${dirIdx}] Pitch must stay shallow (<= 22°), got ${sample.pitchDownDeg}°`);
      assert(sample.y <= 1.85 && sample.y >= 1.24, `[${vpTag}/Squad ${uid} dir=${dirIdx}] camPos.y out of safe corridor [1.24..1.85]: ${sample.y}`);
      assert(sample.fwdDist >= 1.8, `[${vpTag}/Squad ${uid} dir=${dirIdx}] lookAt must project ahead down street (>=1.8m), got ${sample.fwdDist}m`);
      if (!sample.vis || sample.nx < 0.22 || sample.nx > 0.78 || sample.ny < 0.25 || sample.ny > 0.90) {
        squadVisibilityFailures++;
      }
      assert(sample.facadeOvalDraws === 0 && sample.roofBeaconDraws === 0 && sample.foundationRedRingDraws === 0 && sample.glErr === 0, `[${vpTag}/Squad ${uid} dir=${dirIdx}] Stray 3D ovals or GL error: ${JSON.stringify(sample)}`);

      if (!capturedSquadShot && uid === squadUids[0] && dirIdx === 0 && shotDir) {
        await page.screenshot({ path: path.join(shotDir, `squadcam_horizon_facades_${vpTag}.png`), type: 'png' });
        capturedSquadShot = true;
      }
    }
  }
  assert(squadVisibilityFailures === 0, `[${vpTag}/Horizon] Active squad missed lower/central visible third on ${squadVisibilityFailures} cardinal samples (ny range: [${minSquadProjY}, ${maxSquadProjY}])`);

  assert(pageErrors.length === 0, `[${vpTag}] pageErrors=${JSON.stringify(pageErrors)}`);
  assert(consoleErrors.length === 0, `[${vpTag}] consoleErrors=${JSON.stringify(consoleErrors)}`);
  assert(cdnHits === 0, `[${vpTag}] cdnHits=${cdnHits}`);

  await page.close();
  return {
    overviewCleanup,
    maxMouseYawDriftRad,
    cardinal4AnglesDeg: eAnglesDeg.slice(0, 4),
    eStepsDeg,
    qStepsDeg,
    eReturnDiffDeg,
    qReturnDiffDeg,
    postSettleDrift,
    pitchDownDegRange: [+minPitchDeg.toFixed(2), +maxPitchDeg.toFixed(2)],
    camYRange: [+minCamY.toFixed(3), +maxCamY.toFixed(3)],
    squadProjYRange: [+minSquadProjY.toFixed(3), +maxSquadProjY.toFixed(3)],
    squadVisibilityFailures,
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
    console.log('\n[PASS] 4-direction Q/E camera (90°), zero mouse drift, shallow horizon pitch (<=22°), and clean facades/roofs passed at 1920x1080 and 1280x720!');
  }
} finally {
  await browser.close();
  server.close();
}

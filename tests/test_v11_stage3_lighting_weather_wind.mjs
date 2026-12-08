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
const SHOT_DIR = process.env.STAGE3_SHOT_DIR || '';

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

async function runStage3AuditAtViewport(browser, url, width, height) {
  const vpTag = `${width}x${height}`;
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  let cdnHits = 0;

  page.on('pageerror', (e) => {
    const msg = e.stack || e.message || String(e);
    console.error('[PAGE_ERROR]', msg);
    pageErrors.push(e.message || String(e));
  });
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith('http://127.0.0.1:') && !u.startsWith('data:') && !u.startsWith('blob:')) {
      cdnHits++;
    }
  });

  await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 20000 });

  // Start Bakhmut Polygon cleanly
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
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForFunction(
    () => Boolean(window.__gzLoop?.state?.units?.length > 0 && window.__gzLoop?.renderer?.renderer3d),
    { timeout: 20000 }
  );
  await page.waitForTimeout(450);

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // Position active squad in SquadCam looking down a well-lit street corridor with working streetlamps, snow rim, and anchors in view
  const corridorSetup = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')
      || s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');

    // Pick a road tile looking East along a long road corridor that has streetlamps and anchors ahead
    const lamps = r3d._streetLamps || [];
    const bc = r3d._stage3Anchors?.burningCar || null;
    let bestPose = { gx: ass.x, gy: ass.y, yaw: 0, score: -1 };
    const cardinals = [
      { idx: 0, yaw: 0, dx: 1, dy: 0 },
      { idx: 1, yaw: Math.PI * 0.5, dx: 0, dy: -1 },
      { idx: 2, yaw: Math.PI, dx: -1, dy: 0 },
      { idx: 3, yaw: -Math.PI * 0.5, dx: 0, dy: 1 }
    ];
    for (let y = 1; y < s.height - 1; y++) {
      for (let x = 1; x < s.width - 1; x++) {
        if (s.grid?.[y]?.[x]?.type !== 'road') continue;
        const occupied = s.units.some((u) => u && u.alive && u.uid !== ass.uid && u.x === x && u.y === y);
        if (occupied) continue;
        for (const c of cardinals) {
          let roadRun = 0;
          for (let step = 1; step <= 5; step++) {
            const nx = x + c.dx * step;
            const ny = y + c.dy * step;
            if (s.grid?.[ny]?.[nx]?.type === 'road') roadRun++;
            else break;
          }
          if (roadRun < 3) continue;
          const wx = (x + 0.5) * 2.0;
          const wz = (y + 0.5) * 2.0;
          let lampsAhead = 0;
          for (const lp of lamps) {
            const relX = lp.x - wx;
            const relZ = lp.z - wz;
            const along = relX * c.dx + relZ * c.dy;
            const side = Math.abs(-relX * c.dy + relZ * c.dx);
            if (along > 1.8 && along < 12.8 && side < 4.5) lampsAhead++;
          }
          let anchorBonus = 0;
          if (bc) {
            const alongBc = (bc.x - wx) * c.dx + (bc.z - wz) * c.dy;
            const sideBc = Math.abs(-(bc.x - wx) * c.dy + (bc.z - wz) * c.dx);
            if (alongBc > 1.5 && alongBc < 14.0 && sideBc < 5.5) anchorBonus += 3;
          }
          const score = roadRun * 2 + lampsAhead * 4 + anchorBonus;
          if (score > bestPose.score) {
            bestPose = { gx: x, gy: y, yaw: c.yaw, cardinalIdx: c.idx, dx: c.dx, dy: c.dy, score, lampsAhead };
          }
        }
      }
    }

    ass.x = bestPose.gx;
    ass.y = bestPose.gy;
    ass.ap = 5;
    ass.acted = false;
    ass.attacked = false;
    r3d._unitFacingYaw.set(ass.uid, bestPose.yaw);
    r3d._unitSquadTargetYaw?.set?.(ass.uid, bestPose.yaw);
    r3d._unitSquadBodyYaw?.set?.(ass.uid, bestPose.yaw);
    r3d._unitPostMoveYawLock?.set?.(ass.uid, bestPose.yaw);

    // Check Overview minimap + top-right buttons zero overlap first
    loop.exitSquadCam?.(true, { manual: true });
    loop.ui.updateHud(s, loop.uiState);
    await new Promise((r) => requestAnimationFrame(r));
    await new Promise((r) => requestAnimationFrame(r));
    const mmEl = document.getElementById('hud6a-minimap');
    const trEl = document.getElementById('hud6a-tr');
    const mmRectOv = mmEl?.getBoundingClientRect?.();
    const trRectOv = trEl?.getBoundingClientRect?.();
    const minimapVisibleInOverview = Boolean(mmEl && !mmEl.classList.contains('hidden') && mmRectOv && mmRectOv.height > 40);
    const trMinimapGapPx = (mmRectOv && trRectOv) ? +(mmRectOv.top - trRectOv.bottom).toFixed(1) : 0;

    // Enter SquadCam along the chosen street corridor
    loop.selectUnitById(ass.uid, { forceCenter: true });
    loop.enterSquadCam?.(ass.uid, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, ass.uid, { instant: true });
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = bestPose.cardinalIdx ?? 0;
      r3d._squadCam.orbitSector = bestPose.cardinalIdx ?? 0;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam.curForwardYaw = bestPose.yaw;
    }
    loop.uiState.squadCamActive = true;
    loop.ui.updateHud(s, loop.uiState);

    // Reset flicker min/max window and run ~95 frames (~1.6s) so leaves drift and designated lamp flickers
    r3d._flickerMinObserved = 1.0;
    r3d._flickerMaxObserved = 1.0;
    for (let f = 0; f < 96; f++) {
      await new Promise((r) => requestAnimationFrame(r));
    }

    const mmHiddenInSquadCam = Boolean(mmEl && (mmEl.classList.contains('hidden') || getComputedStyle(mmEl).display === 'none'));
    return {
      assUid: ass.uid,
      bestPose,
      minimapVisibleInOverview,
      trMinimapGapPx,
      mmHiddenInSquadCam
    };
  });

  assert(corridorSetup.minimapVisibleInOverview, '2D minimap must remain visible in Overview');
  assert(corridorSetup.trMinimapGapPx >= 4, `Top-right buttons must not overlap Overview minimap (gap=${corridorSetup.trMinimapGapPx}px)`);
  assert(corridorSetup.mmHiddenInSquadCam, '2D minimap must remain auto-hidden in SquadCam');

  // Helper to inspect HUD top-right buttons & Stage 3 telemetry
  const inspectHudAndStage3 = async () => {
    return page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3d = loop.renderer.renderer3d;
      const wxBtn = document.getElementById('hud6a-btn-weather');
      const trBtns = Array.from(document.querySelectorAll('#hud6a-tr .hud6a-ico-btn'));
      const tcRect = document.getElementById('hud6a-tc')?.getBoundingClientRect?.();
      const rects = trBtns.map((b) => {
        const r = b.getBoundingClientRect();
        return { id: b.id, left: r.left, right: r.right, top: r.top, bottom: r.bottom, w: r.width, h: r.height };
      });
      let btnOverlap = false;
      for (let i = 0; i < rects.length; i++) {
        if (rects[i].left < 0 || rects[i].right > window.innerWidth || rects[i].top < 0) btnOverlap = true;
        if (tcRect && !(rects[i].right <= tcRect.left || rects[i].left >= tcRect.right || rects[i].bottom <= tcRect.top || rects[i].top >= tcRect.bottom)) {
          btnOverlap = true;
        }
        for (let j = i + 1; j < rects.length; j++) {
          const a = rects[i];
          const b = rects[j];
          if (!(a.right <= b.left + 0.5 || a.left >= b.right - 0.5 || a.bottom <= b.top + 0.5 || a.top >= b.bottom - 0.5)) {
            btnOverlap = true;
          }
        }
      }
      const title = wxBtn?.getAttribute('title') || '';
      const aria = wxBtn?.getAttribute('aria-label') || '';
      const visibleIcons = [
        !wxBtn?.querySelector('.hud6a-ico-wx-snow')?.classList.contains('hidden') ? 'snow' : null,
        !wxBtn?.querySelector('.hud6a-ico-wx-moonlit')?.classList.contains('hidden') ? 'moonlit' : null,
        !wxBtn?.querySelector('.hud6a-ico-wx-ash')?.classList.contains('hidden') ? 'ash' : null
      ].filter(Boolean);
        const lpPool = r3d.vfx?.getLowPolyPoolTelemetry?.() || {};
      return {
        tel: { ...r3d.getStage3Telemetry() },
        btnDatasetWeather: wxBtn?.dataset?.weather || '',
        title,
        aria,
        visibleIcons,
        trBtnCount: trBtns.length,
        btnOverlap,
        vboSubDataReady: Boolean(lpPool.vboSubDataReady),
        smokePoolCap: lpPool.maxSmoke || 0,
        activeSmokeCount: lpPool.totalSmokeCount || 0,
        floatingSoldiers: r3d._infantrySkeletonTelemetry?.floatingCount || 0,
        glErr: r3d.gl?.getError?.() || 0
      };
    });
  };

  // ── 1. Default Weather: SNOW + Streetlamps + Anchors + Wind + Leaves ──
  const snowSnap = await inspectHudAndStage3();
  assert(snowSnap.trBtnCount === 4, `Expected 4 top-right HUD icon buttons, got ${snowSnap.trBtnCount}`);
  assert(!snowSnap.btnOverlap, 'Top-right HUD icon buttons must have 0 overlaps and stay inside viewport');
  assert(snowSnap.tel.weather === 'snow', `Default Stage 3 weather must be 'snow', got '${snowSnap.tel.weather}'`);
  assert(snowSnap.btnDatasetWeather === 'snow', `Weather button data-weather must be 'snow', got '${snowSnap.btnDatasetWeather}'`);
  assert(snowSnap.visibleIcons.length === 1 && snowSnap.visibleIcons[0] === 'snow', `Expected only snow SVG visible, got ${JSON.stringify(snowSnap.visibleIcons)}`);
  assert(snowSnap.title.length > 5 && !snowSnap.title.includes('hud6a.') && snowSnap.title === snowSnap.aria, `Invalid localized weather tooltip/aria: '${snowSnap.title}'`);
  assert(snowSnap.tel.snowRimDrawn === true, 'Snow preset must draw static matte snowRim VBO');
  assert(snowSnap.tel.activePrecipCount >= 16 && snowSnap.tel.activePrecipCount <= 24, `Snow preset activePrecipCount expected 16..24, got ${snowSnap.tel.activePrecipCount}`);
  assert(snowSnap.tel.litSnowInConesCount >= 1, `Snow preset expected lit snowflakes catching active streetlamp cones, got ${snowSnap.tel.litSnowInConesCount}`);
  assert(snowSnap.tel.activeLampCones >= 1, `Expected active streetlamp downward cones >= 1, got ${snowSnap.tel.activeLampCones}`);
  assert(snowSnap.tel.distantLampStarsCount === 0, `Distant corridor lamp star dots must be 0, got ${snowSnap.tel.distantLampStarsCount}`);
  assert(snowSnap.tel.roofAviationRedBeacons === 0, `Red rooftop aviation beacons must remain 0, got ${snowSnap.tel.roofAviationRedBeacons}`);
  assert(snowSnap.tel.designatedFlickerLampId >= 0 && snowSnap.tel.flickerRange >= 0.25, `Designated flickering lamp must modulate intensity (id=${snowSnap.tel.designatedFlickerLampId}, range=${snowSnap.tel.flickerRange})`);
  assert(snowSnap.tel.warmUpperWindowsCount >= 2 && snowSnap.tel.warmUpperWindowsCount <= 3, `Warm upper windows expected 2..3, got ${snowSnap.tel.warmUpperWindowsCount}`);
  assert(snowSnap.tel.hasBurningCar === true, 'Expected burning car color anchor on street curb');
  assert(snowSnap.tel.hasRedFlare === true, 'Expected red flare color anchor by curb/cover');
  assert(snowSnap.tel.staticCraterCount >= 2 && snowSnap.tel.staticCraterCount <= 3, `Static pre-battle craters expected 2..3, got ${snowSnap.tel.staticCraterCount}`);
  assert(snowSnap.tel.maxScorchYOffset > 0 && snowSnap.tel.maxScorchYOffset <= 0.06, `Scorch yOffset must be <= 0.06m (flush on asphalt), got ${snowSnap.tel.maxScorchYOffset}`);
  assert(Math.hypot(snowSnap.tel.windVx, snowSnap.tel.windVz) >= 0.5, `Unified wind vector magnitude must be >= 0.5, got (${snowSnap.tel.windVx}, ${snowSnap.tel.windVz})`);
  assert(snowSnap.tel.activeLeavesCount >= 8 && snowSnap.tel.activeLeavesCount <= 12, `Active wind-blown leaves expected 8..12, got ${snowSnap.tel.activeLeavesCount}`);
  assert(snowSnap.tel.totalLeafDriftM >= 0.25, `Leaves must visibly drift with street wind, got ${snowSnap.tel.totalLeafDriftM}m`);
  assert(snowSnap.vboSubDataReady === true, 'Expected vboSubDataReady === true');
  assert(snowSnap.smokePoolCap > 0 && snowSnap.smokePoolCap <= 96 && snowSnap.activeSmokeCount <= 96, `MAX_SMOKE_PARTICLES must be <= 96, got cap=${snowSnap.smokePoolCap}, active=${snowSnap.activeSmokeCount}`);
  assert(snowSnap.floatingSoldiers === 0, `Floating soldiers must be 0, got ${snowSnap.floatingSoldiers}`);
  assert(snowSnap.glErr === 0, `WebGL error must be 0, got ${snowSnap.glErr}`);

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage3_snow_default_1920x1080.png'), type: 'png' });
  }

  // Verify EN localization parity on weather button too
  const enWeatherTitle = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const prevLang = loop.state.lang;
    loop.state.lang = 'en';
    loop.ui.lang = 'en';
    loop.ui.updateHud(loop.state, loop.uiState);
    const enTip = document.getElementById('hud6a-btn-weather')?.getAttribute('title') || '';
    loop.state.lang = prevLang;
    loop.ui.lang = prevLang;
    loop.ui.updateHud(loop.state, loop.uiState);
    return enTip;
  });
  assert(enWeatherTitle.includes('Weather: Snow') && !enWeatherTitle.includes('hud6a.'), `EN weather tooltip invalid: '${enWeatherTitle}'`);

  // ── 2. Click Weather Button -> MOONLIT (0 snow rim, 0 precipitation) ──
  await page.click('#hud6a-btn-weather');
  await page.evaluate(async () => {
    for (let f = 0; f < 14; f++) await new Promise((r) => requestAnimationFrame(r));
  });
  const moonlitSnap = await inspectHudAndStage3();
  assert(moonlitSnap.tel.weather === 'moonlit', `After 1st click weather must be 'moonlit', got '${moonlitSnap.tel.weather}'`);
  assert(moonlitSnap.btnDatasetWeather === 'moonlit', `Button dataset.weather must be 'moonlit', got '${moonlitSnap.btnDatasetWeather}'`);
  assert(moonlitSnap.visibleIcons.length === 1 && moonlitSnap.visibleIcons[0] === 'moonlit', `Expected only moonlit SVG visible, got ${JSON.stringify(moonlitSnap.visibleIcons)}`);
  assert(moonlitSnap.tel.snowRimDrawn === false, 'Moonlit preset must NOT draw snowRim VBO');
  assert(moonlitSnap.tel.activePrecipCount === 0, `Moonlit preset must have 0 precipitation particles, got ${moonlitSnap.tel.activePrecipCount}`);
  assert(!moonlitSnap.title.includes('hud6a.') && moonlitSnap.title !== snowSnap.title, `Moonlit localized tooltip must update cleanly, got '${moonlitSnap.title}'`);

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage3_moonlit_1920x1080.png'), type: 'png' });
  }

  // ── 3. Click Weather Button -> ASH (15..20 slow ash/ember particles, 0 snow rim) ──
  await page.click('#hud6a-btn-weather');
  await page.evaluate(async () => {
    for (let f = 0; f < 14; f++) await new Promise((r) => requestAnimationFrame(r));
  });
  const ashSnap = await inspectHudAndStage3();
  assert(ashSnap.tel.weather === 'ash', `After 2nd click weather must be 'ash', got '${ashSnap.tel.weather}'`);
  assert(ashSnap.btnDatasetWeather === 'ash', `Button dataset.weather must be 'ash', got '${ashSnap.btnDatasetWeather}'`);
  assert(ashSnap.visibleIcons.length === 1 && ashSnap.visibleIcons[0] === 'ash', `Expected only ash SVG visible, got ${JSON.stringify(ashSnap.visibleIcons)}`);
  assert(ashSnap.tel.snowRimDrawn === false, 'Ash preset must NOT draw snowRim VBO');
  assert(ashSnap.tel.activePrecipCount >= 15 && ashSnap.tel.activePrecipCount <= 20, `Ash preset activePrecipCount expected 15..20, got ${ashSnap.tel.activePrecipCount}`);
  assert(!ashSnap.title.includes('hud6a.') && ashSnap.title !== moonlitSnap.title, `Ash localized tooltip must update cleanly, got '${ashSnap.title}'`);

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage3_ash_1920x1080.png'), type: 'png' });
  }

  // ── 4. Click Weather Button -> Back to SNOW ──
  await page.click('#hud6a-btn-weather');
  await page.evaluate(async () => {
    for (let f = 0; f < 14; f++) await new Promise((r) => requestAnimationFrame(r));
  });
  const backToSnowSnap = await inspectHudAndStage3();
  assert(backToSnowSnap.tel.weather === 'snow' && backToSnowSnap.tel.snowRimDrawn === true, '3rd click must cycle back to snow with snowRimDrawn=true');

  // ── 5. Blast Streetlamp Knockout + Stage 2 0.155s Combat Flash Preemption + Turn Persistence + Reset ──
  const knockoutSetup = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const en = s.units.find((e) => e && e.alive && e.team === 'enemy' && (e.typeId === 'inf' || e.typeId === 'ass'))
      || s.units.find((e) => e && e.alive && e.team === 'enemy' && e.typeId !== 'fpv' && e.typeId !== 'uav' && e.typeId !== 'tnk');

    const lamps = (r3d._streetLamps || []).filter((lp) => lp && !lp.broken);
    const dirs = [
      { idx: 0, yaw: 0, dx: 1, dy: 0 },
      { idx: 2, yaw: Math.PI, dx: -1, dy: 0 },
      { idx: 1, yaw: Math.PI * 0.5, dx: 0, dy: -1 },
      { idx: 3, yaw: -Math.PI * 0.5, dx: 0, dy: 1 }
    ];
    let chosen = null;
    let bestScore = -1e9;
    for (let ty = 2; ty < s.height - 2; ty++) {
      for (let tx = 2; tx < s.width - 2; tx++) {
        if (s.grid?.[ty]?.[tx]?.type !== 'road') continue;
        const wx = (tx + 0.5) * 2.0;
        const wz = (ty + 0.5) * 2.0;
        let nearestLamp = null;
        let nearestD = Infinity;
        for (const lp of lamps) {
          const d = Math.hypot(lp.x - wx, lp.z - wz);
          if (d < nearestD) {
            nearestD = d;
            nearestLamp = lp;
          }
        }
        if (!nearestLamp || nearestD > 4.6) continue;
        const adjBldg = (
          s.grid?.[ty - 1]?.[tx]?.type === 'building' ||
          s.grid?.[ty + 1]?.[tx]?.type === 'building' ||
          s.grid?.[ty]?.[tx - 1]?.type === 'building' ||
          s.grid?.[ty]?.[tx + 1]?.type === 'building'
        );
        for (const dir of dirs) {
          const ax = tx - dir.dx * 2;
          const ay = ty - dir.dy * 2;
          const mx = tx - dir.dx;
          const my = ty - dir.dy;
          if (s.grid?.[ay]?.[ax]?.type !== 'road' || s.grid?.[my]?.[mx]?.type !== 'road') continue;
          const busy = s.units.some((u) => u && u.alive && u.uid !== ass.uid && u.uid !== en.uid &&
            ((u.x === ax && u.y === ay) || (u.x === mx && u.y === my) || (u.x === tx && u.y === ty)));
          if (busy) continue;
          const score = (adjBldg ? 20 : 0) - nearestD * 3 + (dir.idx === 0 ? 2 : 0);
          if (score > bestScore) {
            bestScore = score;
            chosen = { ax, ay, tx, ty, dir, lampId: nearestLamp.id, distToLamp: +nearestD.toFixed(2) };
          }
        }
      }
    }
    if (!chosen) return { ok: false, reason: 'No road-adjacent intact streetlamp found' };

    ass.x = chosen.ax;
    ass.y = chosen.ay;
    ass.ap = 5;
    ass.acted = false;
    ass.attacked = false;
    ass.ammo = 6;
    en.x = chosen.tx;
    en.y = chosen.ty;
    en.hp = 420;
    en.maxHp = 420;
    en.spotted = true;
    if (en.concealedFor) en.concealedFor.player = false;
    for (let step = 0; step <= 2; step++) {
      const fx = chosen.ax + chosen.dir.dx * step;
      const fy = chosen.ay + chosen.dir.dy * step;
      if (s.fog?.player?.[fy]) s.fog.player[fy][fx] = 0;
    }

    r3d._unitFacingYaw.set(ass.uid, chosen.dir.yaw);
    r3d._unitSquadTargetYaw?.set?.(ass.uid, chosen.dir.yaw);
    r3d._unitSquadBodyYaw?.set?.(ass.uid, chosen.dir.yaw);
    r3d._unitPostMoveYawLock?.set?.(ass.uid, chosen.dir.yaw);
    loop.selectUnitById(ass.uid, { forceCenter: true });
    loop.enterSquadCam?.(ass.uid, { instant: true });
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = chosen.dir.idx;
      r3d._squadCam.orbitSector = chosen.dir.idx;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam.curForwardYaw = chosen.dir.yaw;
    }
    loop.uiState.squadCamActive = true;
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 24; f++) await new Promise((r) => requestAnimationFrame(r));

    await new Promise((r) => requestAnimationFrame(r));
    const gl = r3d.gl;
    const spT = r3d.projectTileToScreen(s, chosen.tx, chosen.ty, 0.5);
    let baseLuma = 0;
    if (spT && spT.visible && gl) {
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const halfBox = 48;
      const x0 = Math.max(0, Math.min(w - 1, Math.round(spT.x - halfBox)));
      const y0 = Math.max(0, Math.min(h - 1, Math.round(h - spT.y - halfBox)));
      const rw = Math.max(1, Math.min(halfBox * 2, w - x0));
      const rh = Math.max(1, Math.min(halfBox * 2, h - y0));
      const buf = new Uint8Array(rw * rh * 4);
      gl.readPixels(x0, y0, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      let sum = 0;
      for (let i = 0; i < buf.length; i += 4) {
        sum += 0.299 * buf[i] + 0.587 * buf[i + 1] + 0.114 * buf[i + 2];
      }
      baseLuma = sum / Math.max(1, rw * rh);
    }
    const beforeTel = { ...r3d.getStage3Telemetry() };

    // Fire RPG (Slot 3) to detonate right beside the streetlamp!
    loop.setAssaultWeaponMode('rpg', { silent: true });
    loop.state.pendingCombat = { attackerId: ass.uid, targetId: en.uid, tx: chosen.tx, ty: chosen.ty };
    loop.confirmCombat();

    return {
      ok: true,
      chosen,
      beforeWorking: beforeTel.workingLamps,
      beforeKnocked: beforeTel.knockedOutLamps,
      baseLuma: +baseLuma.toFixed(2)
    };
  });

  let peakLuma = knockoutSetup.baseLuma || 0;
  let peakBlastLights = 0;
  let lastBlastDurMs = 0;
  if (knockoutSetup.ok) {
    for (let step = 0; step < 52; step++) {
      const sample = await page.evaluate(async ({ tx, ty, baseLuma }) => {
        await new Promise((r) => requestAnimationFrame(r));
        const loop = window.__gzLoop;
        const s = loop.state;
        const r3d = loop.renderer.renderer3d;
        const gl = r3d.gl;
        const spNow = r3d.projectTileToScreen(s, tx, ty, 0.5);
        let luma = baseLuma;
        if (spNow && spNow.visible && gl) {
          const w = gl.drawingBufferWidth;
          const h = gl.drawingBufferHeight;
          const halfBox = 48;
          const x0 = Math.max(0, Math.min(w - 1, Math.round(spNow.x - halfBox)));
          const y0 = Math.max(0, Math.min(h - 1, Math.round(h - spNow.y - halfBox)));
          const rw = Math.max(1, Math.min(halfBox * 2, w - x0));
          const rh = Math.max(1, Math.min(halfBox * 2, h - y0));
          const buf = new Uint8Array(rw * rh * 4);
          gl.readPixels(x0, y0, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i += 4) {
            sum += 0.299 * buf[i] + 0.587 * buf[i + 1] + 0.114 * buf[i + 2];
          }
          luma = sum / Math.max(1, rw * rh);
        }
        const dm = r3d._lastDynLightMeta || {};
        return {
          luma,
          activeBlastLights: dm.activeBlastLights || 0,
          lastBlastDurMs: dm.lastBlastLightDurationMs || 0
        };
      }, { tx: knockoutSetup.chosen.tx, ty: knockoutSetup.chosen.ty, baseLuma: knockoutSetup.baseLuma });
      if (sample.luma > peakLuma) peakLuma = sample.luma;
      if (sample.activeBlastLights > peakBlastLights) peakBlastLights = sample.activeBlastLights;
      if (sample.lastBlastDurMs > 0) lastBlastDurMs = sample.lastBlastDurMs;
    }
    await page.waitForTimeout(950);
    await page.evaluate(async () => {
      for (let f = 0; f < 14; f++) await new Promise((r) => requestAnimationFrame(r));
    });
  }

  const knockoutAfter = await page.evaluate((lampId) => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    const afterTel = { ...r3d.getStage3Telemetry() };
    const lampObj = (r3d._streetLamps || []).find((l) => l && l.id === lampId);
    const anyBroken = (r3d._streetLamps || []).find((l) => l && l.broken);
    const ambientResumed = (r3d._lastDynLightMeta?.activeBlastLights === 0) && ((r3d._lastDynLightMeta?.activeLightCount || 0) >= 2);
    return {
      afterWorking: afterTel.workingLamps,
      afterKnocked: afterTel.knockedOutLamps,
      lampBrokenFlag: Boolean(lampObj?.broken),
      actualBrokenId: anyBroken ? anyBroken.id : -1,
      ambientResumed,
      maxScorchYOffsetAfter: afterTel.maxScorchYOffset
    };
  }, knockoutSetup.chosen?.lampId ?? -1);

  const knockoutResult = {
    ...knockoutSetup,
    ...knockoutAfter,
    peakLuma: +peakLuma.toFixed(2),
    deltaLuma: +(peakLuma - (knockoutSetup.baseLuma || 0)).toFixed(2),
    peakBlastLights,
    lastBlastDurMs
  };

  assert(knockoutResult.ok, `Knockout setup failed: ${knockoutResult.reason || ''}`);
  assert(knockoutResult.afterKnocked >= 1 && knockoutResult.afterWorking < knockoutResult.beforeWorking && knockoutResult.lampBrokenFlag,
    `RPG detonation must knock out nearest streetlamp: ${JSON.stringify(knockoutResult)}`);
  assert(knockoutResult.peakBlastLights >= 1 && knockoutResult.deltaLuma >= 2.0,
    `Stage 2 0.155s combat flash must preempt 4-slot dynamic lights with strong deltaLuma: ${JSON.stringify(knockoutResult)}`);
  assert(knockoutResult.lastBlastDurMs >= 135 && knockoutResult.lastBlastDurMs <= 170,
    `Combat flash duration must remain ~155ms (135..170ms), got ${knockoutResult.lastBlastDurMs}ms`);
  assert(knockoutResult.ambientResumed === true,
    'After 0.155s combat flash decays, dynamic light slots must return to ambient anchors');
  assert(knockoutResult.maxScorchYOffsetAfter <= 0.06,
    `New blast scorch yOffset must stay <= 0.06m, got ${knockoutResult.maxScorchYOffsetAfter}`);

  if (SHOT_DIR && width === 1920) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage3_lamp_knockout_1920x1080.png'), type: 'png' });
  }

  // ── 6. Turn 2 Persistence: Knocked-out streetlamp MUST stay knocked out across turns ──
  await page.evaluate(() => {
    window.__gzLoop.endPlayerTurn();
  });
  await page.waitForFunction(
    () => Boolean(window.__gzLoop?.state && window.__gzLoop.state.turn >= 2 && window.__gzLoop.state.activeTeam === 'player' && !window.__gzLoop.aiRunning),
    { timeout: 25000 }
  );
  await page.evaluate(async () => {
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
  });
  const turn2Persistence = await page.evaluate((lampId) => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    const tel = r3d.getStage3Telemetry();
    const lp = (r3d._streetLamps || []).find((l) => l && l.id === lampId);
    return {
      turn: window.__gzLoop.state.turn,
      knockedOutLamps: tel.knockedOutLamps,
      lampStillBroken: Boolean(lp?.broken)
    };
  }, knockoutResult.actualBrokenId >= 0 ? knockoutResult.actualBrokenId : (knockoutResult.chosen?.lampId ?? -1));
  assert(turn2Persistence.turn >= 2 && turn2Persistence.knockedOutLamps >= 1 && turn2Persistence.lampStillBroken,
    `Knocked-out streetlamp must stay dark on Turn 2: ${JSON.stringify(turn2Persistence)}`);

  // ── 7. Mission Restart Reset: Knocked-out lamps restore & weather resets to 'snow' ──
  const afterRestart = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    loop.setStage3Weather('ash');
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
    for (let f = 0; f < 16; f++) await new Promise((r) => requestAnimationFrame(r));
    const r3d = loop.renderer.renderer3d;
    return {
      tel: { ...r3d.getStage3Telemetry() },
      btnWeather: document.getElementById('hud6a-btn-weather')?.dataset?.weather || '',
      shaderCount: Object.values(r3d.shaders || {}).filter((v) => v && typeof v === 'object' && v.prog).length || Object.values(r3d.shaders || {}).filter((v) => v && typeof v === 'object' && v.u).length
    };
  });
  assert(afterRestart.tel.knockedOutLamps === 0, `After match restart knockedOutLamps must reset to 0, got ${afterRestart.tel.knockedOutLamps}`);
  assert(afterRestart.tel.weather === 'snow' && afterRestart.btnWeather === 'snow', `After match restart weather must reset to 'snow', got ${afterRestart.tel.weather} / ${afterRestart.btnWeather}`);
  assert(afterRestart.shaderCount <= 14, `Shader program count must remain <= 14, got ${afterRestart.shaderCount}`);

  assert(pageErrors.length === 0, `Expected 0 pageErrors, got: ${pageErrors.join('; ')}`);
  assert(consoleErrors.length === 0, `Expected 0 consoleErrors, got: ${consoleErrors.join('; ')}`);
  assert(cdnHits === 0, `Expected 0 external CDN requests, got ${cdnHits}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      defaultWeather: snowSnap.tel.weather,
      snowRimDrawnSnow: snowSnap.tel.snowRimDrawn,
      snowPrecip: snowSnap.tel.activePrecipCount,
      litSnowInCones: snowSnap.tel.litSnowInConesCount,
      moonlitPrecip: moonlitSnap.tel.activePrecipCount,
      moonlitSnowRim: moonlitSnap.tel.snowRimDrawn,
      ashPrecip: ashSnap.tel.activePrecipCount,
      ashSnowRim: ashSnap.tel.snowRimDrawn,
      activeLampCones: snowSnap.tel.activeLampCones,
      distantLampStarsCount: snowSnap.tel.distantLampStarsCount,
      roofAviationRedBeacons: snowSnap.tel.roofAviationRedBeacons,
      flickerRange: snowSnap.tel.flickerRange,
      warmUpperWindowsCount: snowSnap.tel.warmUpperWindowsCount,
      hasBurningCar: snowSnap.tel.hasBurningCar,
      hasRedFlare: snowSnap.tel.hasRedFlare,
      staticCraterCount: snowSnap.tel.staticCraterCount,
      maxScorchYOffset: snowSnap.tel.maxScorchYOffset,
      windVec: [snowSnap.tel.windVx, snowSnap.tel.windVz],
      activeLeavesCount: snowSnap.tel.activeLeavesCount,
      totalLeafDriftM: snowSnap.tel.totalLeafDriftM,
      knockedOutAfterBlast: knockoutResult.afterKnocked,
      turn2Persisted: turn2Persistence.lampStillBroken,
      resetRestoredZeroKnocked: afterRestart.tel.knockedOutLamps === 0,
      blastDeltaLuma: knockoutResult.deltaLuma,
      blastDurationMs: knockoutResult.lastBlastDurMs,
      smokePoolCap: snowSnap.smokePoolCap,
      shaderCount: afterRestart.shaderCount,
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
  if (SHOT_DIR) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
  }
  const { server, url } = await startStaticServer(DIST_DIR);
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const r1080 = await runStage3AuditAtViewport(browser, url, 1920, 1080);
    const r720 = await runStage3AuditAtViewport(browser, url, 1280, 720);
    const report = { ok: r1080.ok && r720.ok, results: [r1080, r720] };
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) {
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

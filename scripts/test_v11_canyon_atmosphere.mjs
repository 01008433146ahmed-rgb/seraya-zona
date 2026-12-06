import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire('C:/Project/seraya-zona/package.json');
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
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
const browser = await chromium.launch({
  headless: true,
  args: [
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--autoplay-policy=no-user-gesture-required'
  ]
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const pageErrors = [];
const consoleErrors = [];
let cdnHits = 0;

page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('request', (req) => {
  const u = req.url();
  if (!u.startsWith(`http://127.0.0.1:${port}`) && !u.startsWith('data:') && !u.startsWith('blob:')) {
    cdnHits++;
  }
});

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(800);

  // Launch bakhmut_polygon cleanly
  const setup = await page.evaluate(() => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    const loop = window.__gzLoop;
    loop.ui.renderTitleScreen();
    loop.setImmersionCamMode(false, { immediate: true });
    document.getElementById('menu-route-bakhmut')?.click();
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;

    const stepFrames = (n = 36) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - 32;
        r.render(s, loop.uiState);
      }
    };

    const grid = s.grid;
    const h = s.height || grid.length;
    const w = s.width || (grid[0]?.length || 0);
    const tileType = (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return 'out';
      const c = grid[y]?.[x];
      return typeof c === 'string' ? c : c?.type;
    };
    const isWall = (x, y) => {
      const t = tileType(x, y);
      return t === 'building' || t === 'urban_block';
    };
    const hasUnitAt = (x, y, skipUid) =>
      (s.units || []).some((u) => u && u.alive && u.uid !== skipUid && u.x === x && u.y === y);

    const squad = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')
      || s.units.find((u) => u && u.alive && u.team === 'player');

    // Find an open tile (raw canyon < 0.35) and a tight stone-canyon alley tile (raw canyon > 0.45)
    let openTile = null;
    let alleyTile = null;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const t = tileType(x, y);
        if (t !== 'road' && t !== 'grass' && t !== 'ruins') continue;
        if (hasUnitAt(x, y, squad.uid)) continue;
        const fakeU = { x, y };
        const raw = r3d._computeSquadCanyonFactor(s, fakeU);
        const oppWalls = (isWall(x - 1, y) && isWall(x + 1, y)) || (isWall(x, y - 1) && isWall(x, y + 1));
        if (!openTile && raw <= 0.25) openTile = { x, y, raw };
        if ((!alleyTile && raw >= 0.55 && oppWalls) || (alleyTile && oppWalls && raw > alleyTile.raw)) {
          alleyTile = { x, y, raw };
        }
      }
    }
    if (!alleyTile) {
      for (let y = 1; y < h - 1; y++) {
        for (let x = 1; x < w - 1; x++) {
          const t = tileType(x, y);
          if (t !== 'road' && t !== 'grass') continue;
          if (hasUnitAt(x, y, squad.uid)) continue;
          const raw = r3d._computeSquadCanyonFactor(s, { x, y });
          if (raw > 0.48 && (!alleyTile || raw > alleyTile.raw)) alleyTile = { x, y, raw };
        }
      }
    }

    // Move squad to open tile, enter squadCam, settle damping
    squad.x = openTile.x;
    squad.y = openTile.y;
    // Ensure calm condition: full HP, move any enemy within cheb<=2 slightly farther
    const uMaxHp = squad.maxHp || 100;
    squad.hp = uMaxHp;
    squad.status = 'combat_ready';
    squad.suppressed = false;
    for (const e of s.units) {
      if (e && e.alive && e.team !== squad.team) {
        if (Math.max(Math.abs(e.x - openTile.x), Math.abs(e.y - openTile.y)) <= 2) {
          e.alive = false;
        }
      }
    }

    loop.enterSquadCam(squad.uid, { silent: true, noDiveSfx: true });
    stepFrames(42);
    loop._syncCanyonAtmosphereAudio(true);

    const openTel = r3d.getSquadCamTelemetry();
    const openAudio = loop.getCanyonAudioState();
    const openSquadAudio = loop.getSquadCamAudioState();

    // Move squad into narrow stone-canyon alley, settle damping
    squad.x = alleyTile.x;
    squad.y = alleyTile.y;
    for (const e of s.units) {
      if (e && e.alive && e.team !== squad.team) {
        if (Math.max(Math.abs(e.x - alleyTile.x), Math.abs(e.y - alleyTile.y)) <= 2) {
          e.alive = false;
        }
      }
    }
    r3d._squadCam.unitId = squad.uid;
    stepFrames(48);
    loop._syncCanyonAtmosphereAudio(true);

    const alleyTel = r3d.getSquadCamTelemetry();
    const alleyCalmAudio = loop.getCanyonAudioState();
    const alleySquadAudio = loop.getSquadCamAudioState();

    // Verify light shaft camera near-fade protection deterministically
    const eye = r3d.camera.eyePos;
    const testShaft = r3d._lightShaftSlots[0];
    testShaft.x0 = eye[0] + 0.4;
    testShaft.y0 = eye[1] - 0.6;
    testShaft.z0 = eye[2] + 0.4;
    testShaft.x1 = eye[0] + 0.6;
    testShaft.y1 = eye[1] + 2.4;
    testShaft.z1 = eye[2] + 0.6;
    testShaft.a = 0.08;
    testShaft._nearFaded = false;
    r3d.vfx.pushPooledRibbon(testShaft);
    r3d.vfx.updateAndRender(0.016, performance.now() * 0.001, r3d.camera, r3d.shaders, r3d.textures, s, null, 0);
    const nearFadeTriggered = Boolean(testShaft._nearFaded);

    // Re-settle normal shafts for remaining checks
    stepFrames(4);
    const vboSubDataReady = Boolean(r3d.vfx?._vboAlpha && r3d.vfx?._vboAdd);
    const idleArrows = r3d._lastRenderedArrowCount || 0;

    return {
      squadUid: squad.uid,
      openTile,
      alleyTile,
      openTel,
      openAudio,
      openSquadAudio,
      alleyTel,
      alleyCalmAudio,
      alleySquadAudio,
      nearFadeTriggered,
      vboSubDataReady,
      idleArrows
    };
  });

  // Wait ~260ms so at least 1 procedural breath cycle triggers in calm alley silence
  await page.waitForTimeout(260);
  const afterCalmWait = await page.evaluate(() => window.__gzLoop.getCanyonAudioState());

  // ── CHECK 3: Static camera 16-point mouse hover sweep + picking integrity ──
  const sweepStart = await page.evaluate(() => {
    const t = window.__gzLoop.renderer.renderer3d.getSquadCamTelemetry();
    return { eye: t.eye, pitchDeg: t.pitchDeg, orbitYaw: t.squadOrbitYawOffset };
  });
  let maxHoverEyeDrift = 0;
  let maxPitchOsc = 0;
  let maxYawOsc = 0;
  let clipCount = 0;
  const pickMisses = [];
  const pts = [
    [240, 220], [440, 220], [640, 220], [840, 220],
    [240, 340], [440, 340], [640, 340], [840, 340],
    [240, 440], [440, 440], [640, 440], [840, 440],
    [320, 500], [540, 500], [740, 500], [920, 500]
  ];
  for (let i = 0; i < pts.length; i++) {
    const [mx, my] = pts[i];
    await page.mouse.move(mx, my);
    await page.waitForTimeout(28);
    const sample = await page.evaluate(({ s0 }) => {
      const loop = window.__gzLoop;
      const r3d = loop.renderer.renderer3d;
      const t = r3d.getSquadCamTelemetry();
      const drift = Math.hypot(t.eye[0] - s0.eye[0], t.eye[1] - s0.eye[1], t.eye[2] - s0.eye[2]);
      const pOsc = Math.abs(t.pitchDeg - s0.pitchDeg);
      const yOsc = Math.abs(t.squadOrbitYawOffset - s0.orbitYaw);
      const et = t.eyeTile;
      const cell = et ? loop.state.grid?.[et.y]?.[et.x] : null;
      const cType = typeof cell === 'string' ? cell : cell?.type;
      const cut = et ? (r3d.getBuildingCutawayFactor?.(et.x, et.y) || 0) : 0;
      const clipped = cType === 'building' && cut < 0.35;
      return { drift, pOsc, yOsc, clipped };
    }, { s0: sweepStart });
    if (sample.drift > maxHoverEyeDrift) maxHoverEyeDrift = sample.drift;
    if (sample.pOsc > maxPitchOsc) maxPitchOsc = sample.pOsc;
    if (sample.yOsc > maxYawOsc) maxYawOsc = sample.yOsc;
    if (sample.clipped) clipCount++;
  }
  const pickCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const su = s.units.find((u) => u && u.uid === loop.uiState.squadCamUnitId);
    const W = r3d.viewW || 1280;
    const H = r3d.viewH || 720;
    const misses = [];
    let okCount = 0;
    if (su) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = su.x + dx;
          const ny = su.y + dy;
          if (nx < 0 || nx >= s.width || ny < 0 || ny >= s.height) continue;
          const pt = r3d.projectTileToScreen(s, nx, ny, 0.0);
          if (!pt || !pt.visible) continue;
          if (pt.x < 100 || pt.x > W - 120 || pt.y < 90 || pt.y > H - 150) continue;
          const got = r.screenToMapTile(s, pt.x, pt.y);
          if (got && got.x === nx && got.y === ny) okCount++;
          else misses.push(`${nx},${ny}->${got ? `${got.x},${got.y}` : 'null'}`);
        }
      }
    }
    return { okCount, misses };
  });
  pickMisses.push(...pickCheck.misses);

  // ── CHECK 4: Stress breathing acceleration, mute guard, exitSquadCam & resetMatch cleanup ──
  const stressRes = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const squad = s.units.find((u) => u && u.alive && u.uid === loop.uiState.squadCamUnitId);
    const maxHp = squad.maxHp || 100;
    squad.hp = Math.max(1, Math.round(maxHp * 0.35)); // Low HP <= 55%
    // Also place a concealed enemy 2 tiles away behind a wall if possible, plus recent fire stamp
    loop._lastSquadIncomingFireMs = performance.now();
    loop._syncCanyonAtmosphereAudio(true);
    const stressed = loop.getCanyonAudioState();

    // Test Mute Guard
    loop.toggleMute();
    const mutedSnap1 = loop.getCanyonAudioState();
    loop._syncCanyonAtmosphereAudio(true);
    const mutedSnap2 = loop.getCanyonAudioState();
    return { stressed, mutedSnap1, mutedSnap2 };
  });

  await page.waitForTimeout(360);
  const afterMuteWait = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const mutedAfterWait = loop.getCanyonAudioState();
    // Restore audio and verify resume, then exitSquadCam, then re-enter + reset via resetMatch
    loop.toggleMute();
    loop._syncCanyonAtmosphereAudio(true);
    const resumed = loop.getCanyonAudioState();

    loop.exitSquadCam(true);
    const afterExit = loop.getCanyonAudioState();

    loop.enterSquadCam(null, { silent: true, noDiveSfx: true });
    loop._syncCanyonAtmosphereAudio(true);
    const beforeReset = loop.getCanyonAudioState();

    loop.resetMatch();
    const afterReset = loop.getCanyonAudioState();
    return { mutedAfterWait, resumed, afterExit, beforeReset, afterReset };
  });

  const checks = {
    openCanyonLow: setup.openTel.canyonFactor < 0.35,
    openSilenceOff: setup.openAudio.silenceFilterActive === false && setup.openAudio.windCutoffHz === 1600,
    alleyCanyonHigh: setup.alleyTel.canyonFactor > 0.45,
    alleySilenceOn: setup.alleyCalmAudio.silenceFilterActive === true && setup.alleyCalmAudio.windCutoffHz <= 620,
    squadCamCutoff780Preserved: setup.alleySquadAudio.cutoffHz === 780,
    alleyFogBoundsValid:
      setup.alleyTel.fogStart > 0 && setup.alleyTel.fogStart < 10 &&
      setup.alleyTel.fogEnd > 12 && setup.alleyTel.fogEnd < 26 &&
      setup.alleyTel.fogEnd < setup.openTel.fogEnd,
    lightShaftsActive3to5: setup.alleyTel.lightShaftActiveCount >= 3 && setup.alleyTel.lightShaftActiveCount <= 5,
    lightShaftNearFadeWorks: setup.nearFadeTriggered === true,
    calmBreathingActive: afterCalmWait.breathingActive === true && afterCalmWait.breathBpm >= 14 && afterCalmWait.breathBpm <= 16.5 && afterCalmWait.breathCycleCount >= 1,
    stressBreathingAccelerated:
      stressRes.stressed.stressLevel >= 0.45 &&
      stressRes.stressed.breathBpm >= 21.0 &&
      stressRes.stressed.breathBpm > afterCalmWait.breathBpm + 5.0,
    muteBlocksBreathing:
      stressRes.mutedSnap1.breathingActive === false &&
      stressRes.mutedSnap2.breathBlockedByMuteCount >= 1 &&
      afterMuteWait.mutedAfterWait.breathCycleCount === stressRes.mutedSnap2.breathCycleCount,
    resumeRestoresBreathing: afterMuteWait.resumed.breathingActive === true,
    exitStopsBreathing: afterMuteWait.afterExit.active === false && afterMuteWait.afterExit.breathingActive === false && afterMuteWait.afterExit.silenceFilterActive === false,
    resetCleansUpBreathing: afterMuteWait.beforeReset.active === true && afterMuteWait.afterReset.active === false && afterMuteWait.afterReset.breathingActive === false,
    hoverEyeDriftZero: maxHoverEyeDrift < 1e-6,
    pitchOscZero: maxPitchOsc < 1e-6,
    yawOscZero: maxYawOsc < 1e-6,
    clipCountZero: clipCount === 0,
    pickMissesEmpty: pickMisses.length === 0,
    vboSubDataReady: setup.vboSubDataReady === true,
    idleArrowsZero: setup.idleArrows === 0,
    cdnHitsZero: cdnHits === 0,
    zeroErrors: pageErrors.length === 0 && consoleErrors.length === 0
  };

  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  const summary = {
    openCanyonFactor: setup.openTel.canyonFactor,
    alleyCanyonFactor: setup.alleyTel.canyonFactor,
    openFog: [setup.openTel.fogStart, setup.openTel.fogEnd],
    alleyFog: [setup.alleyTel.fogStart, setup.alleyTel.fogEnd],
    lightShaftActiveCount: setup.alleyTel.lightShaftActiveCount,
    nearFadeTriggered: setup.nearFadeTriggered,
    openWindCutoffHz: setup.openAudio.windCutoffHz,
    alleyWindCutoffHz: setup.alleyCalmAudio.windCutoffHz,
    squadCamCutoffHz: setup.alleySquadAudio.cutoffHz,
    calmBreathBpm: afterCalmWait.breathBpm,
    calmBreathCycles: afterCalmWait.breathCycleCount,
    stressLevel: stressRes.stressed.stressLevel,
    stressBreathBpm: stressRes.stressed.breathBpm,
    breathBlockedByMuteCount: stressRes.mutedSnap2.breathBlockedByMuteCount,
    hoverEyeDrift: +maxHoverEyeDrift.toFixed(6),
    maxPitchOsc: +maxPitchOsc.toFixed(6),
    maxYawOsc: +maxYawOsc.toFixed(6),
    clipCount,
    pickMisses,
    vboSubDataReady: setup.vboSubDataReady,
    idleArrows: setup.idleArrows,
    cdnHits,
    pageErrors,
    consoleErrors,
    failed
  };

  console.log(JSON.stringify(summary, null, 2));
  if (failed.length > 0) {
    console.error('CANYON_ATMOSPHERE_FAIL:', failed.join(', '));
    process.exitCode = 1;
  } else {
    console.log('CANYON_ATMOSPHERE_PASS');
  }
} finally {
  await browser.close();
  server.close();
}

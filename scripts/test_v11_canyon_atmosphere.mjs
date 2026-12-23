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

    // Direct WebGL pixel luminance audit inside the narrow dark-twilight canyon (0..255 Rec.709 luma)
    // Ensures true dark twilight (meanLuma <= 68) and high-contrast flashlight pool in center (centerLuma > edgeLuma)!
    r3d._shFlashPulse = 0;
    r._lastFrameMs = performance.now() - 16;
    r.render(s, loop.uiState);
    const gl = r3d.gl;
    const cw = r3d.canvas.width;
    const ch = r3d.canvas.height;
    const px = new Uint8Array(cw * ch * 4);
    gl.readPixels(0, 0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let sumAll = 0;
    let cntAll = 0;
    let sumCenter = 0;
    let cntCenter = 0;
    let sumEdge = 0;
    let cntEdge = 0;
    const stride = 2;
    for (let py = 0; py < ch; py += stride) {
      const ny = py / ch; // WebGL y=0 is bottom (asphalt foreground), y=1 is top (twilight sky)
      for (let pxX = 0; pxX < cw; pxX += stride) {
        const nx = pxX / cw;
        const idx = (py * cw + pxX) * 4;
        const lum = 0.2126 * px[idx] + 0.7152 * px[idx + 1] + 0.0722 * px[idx + 2];
        sumAll += lum;
        cntAll++;
        if (nx >= 0.30 && nx <= 0.70 && ny >= 0.22 && ny <= 0.62) {
          sumCenter += lum;
          cntCenter++;
        } else if (nx <= 0.16 || nx >= 0.84 || ny >= 0.82) {
          sumEdge += lum;
          cntEdge++;
        }
      }
    }
    const pixelLuma = {
      meanLuma: +(sumAll / Math.max(1, cntAll)).toFixed(2),
      centerLuma: +(sumCenter / Math.max(1, cntCenter)).toFixed(2),
      edgeLuma: +(sumEdge / Math.max(1, cntEdge)).toFixed(2),
      canvasSize: [cw, ch]
    };

    // Verify ZERO yellow-leg X-ray draws, ZERO 2D "ЗАСАДА!" arrows, ZERO stronghold/pulse-ring markers,
    // ZERO yellow soldier flash during firing, and ZERO floating objects in SquadCam!
    const savedFacingYaw = r3d._unitFacingYaw?.get?.(squad.uid);
    const savedAimYaw = r3d._unitAimYaw?.get?.(squad.uid);
    r.spawnAmbushInterceptCue?.({
      fromX: Math.min(w - 1, alleyTile.x + 1),
      fromY: alleyTile.y,
      toX: alleyTile.x,
      toY: alleyTile.y,
      unitId: squad.uid
    });
    r3d.spawnAssaultWeaponFx3D?.(s, 'mg', alleyTile.x, alleyTile.y, Math.min(w - 1, alleyTile.x + 1), alleyTile.y, { attackerUid: squad.uid });
    r3d.triggerUnitHitFeedback?.(squad.uid, { fromX: Math.min(w - 1, alleyTile.x + 1), fromY: alleyTile.y, toX: alleyTile.x, toY: alleyTile.y, damage: 18 });
    r._lastFrameMs = performance.now() - 16;
    r.render(s, loop.uiState);
    // Read rendered pixels mid-firing to verify NO blinding yellow tint washes over soldier bodies/legs
    gl.readPixels(0, 0, cw, ch, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let yellowPixelsFiring = 0;
    let bodyBoxPixels = 0;
    for (let py = Math.floor(ch * 0.14); py < Math.floor(ch * 0.56); py += 2) {
      for (let pxX = Math.floor(cw * 0.34); pxX < Math.floor(cw * 0.66); pxX += 2) {
        const idx = (py * cw + pxX) * 4;
        const rr = px[idx];
        const gg = px[idx + 1];
        const bb = px[idx + 2];
        bodyBoxPixels++;
        if (rr > 180 && gg > 140 && bb < 85 && (rr - bb) > 105) {
          yellowPixelsFiring++;
        }
      }
    }
    const firingYellowPixelRatio = +(yellowPixelsFiring / Math.max(1, bodyBoxPixels)).toFixed(4);
    const firingTel = r3d.getSquadCamTelemetry();
    const ambushArrowDrawnInSquadCam = r._lastAmbushArrowDrawnInSquadCam ?? -1;
    const occludedAllyXrayDrawsInSquadCam = firingTel?.occludedAllyXrayDraws ?? -1;
    const squadFiringYellowTintMax = firingTel?.squadFiringYellowTintMax ?? -1;
    const floatingObjectsCount = firingTel?.floatingObjectsCount ?? -1;
    const strongholdMarkersDrawnInSquadCam = firingTel?.strongholdMarkersDrawnInSquadCam ?? -1;
    const selectPulseRingDrawnInSquadCam = firingTel?.selectPulseRingDrawnInSquadCam ?? -1;
    r._ambushCues = [];
    r3d._unitHitFeedback?.clear?.();
    r3d._unitActionAnims?.delete?.(squad.uid);
    r3d.camera?.clearShake?.();
    if (savedFacingYaw !== undefined) r3d._unitFacingYaw?.set?.(squad.uid, savedFacingYaw);
    if (savedAimYaw !== undefined) r3d._unitAimYaw?.set?.(squad.uid, savedAimYaw);
    r3d._pendingMuzzleBursts && (r3d._pendingMuzzleBursts.length = 0);
    r3d._blastFlashes && (r3d._blastFlashes.length = 0);
    stepFrames(6);

    // Verify tactical flashlight rotates smoothly when orbiting 90° in SquadCam
    const flPosBeforeOrbit = (alleyTel.flashlightPos || [0, 0, 0]).slice();
    loop.renderer.orbit3D(Math.PI * 0.5, 0);
    stepFrames(18);
    const orbitTel = r3d.getSquadCamTelemetry();
    const flPosAfterOrbit = (orbitTel.flashlightPos || [0, 0, 0]).slice();
    const flashlightTurnShift = Math.hypot(
      flPosAfterOrbit[0] - flPosBeforeOrbit[0],
      flPosAfterOrbit[2] - flPosBeforeOrbit[2]
    );
    loop.renderer.resetSquadCamOrbit();
    stepFrames(36);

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

    // Verify synchronous full-squad facing reorientation toward a hovered target direction (without moving SquadCam!)
    const camBeforeAim = r3d.getSquadCamTelemetry();
    const savedHover = s.hoverTile ? { ...s.hoverTile } : null;
    const savedBodyYaw = r3d._unitSquadBodyYaw?.get?.(squad.uid);
    const aimDx = alleyTile.x + 2 < w ? 2 : -2;
    const expectedAimYaw = Math.atan2(0, aimDx);
    s.hoverTile = { x: alleyTile.x + aimDx, y: alleyTile.y };
    stepFrames(18);
    const aimTel = r3d.getSquadCamTelemetry();
    const aimEyeDrift = Math.hypot(
      aimTel.eye[0] - camBeforeAim.eye[0],
      aimTel.eye[1] - camBeforeAim.eye[1],
      aimTel.eye[2] - camBeforeAim.eye[2]
    );
    let aimYawErr = (aimTel.squadSoldiersFacing?.meanYawRad ?? 0) - expectedAimYaw;
    while (aimYawErr > Math.PI) aimYawErr -= Math.PI * 2;
    while (aimYawErr < -Math.PI) aimYawErr += Math.PI * 2;
    const squadFacingSyncCheck = {
      soldierCount: aimTel.squadSoldiersFacing?.count ?? 0,
      maxYawSpreadRad: aimTel.squadSoldiersFacing?.maxYawSpreadRad ?? 9,
      aimYawErrRad: +Math.abs(aimYawErr).toFixed(4),
      aimEyeDrift: +aimEyeDrift.toFixed(6)
    };
    s.hoverTile = savedHover;
    if (savedBodyYaw !== undefined) r3d._unitSquadBodyYaw?.set?.(squad.uid, savedBodyYaw);
    stepFrames(14);

    // Verify zero parasitic orange/yellow range grid draws & single-tile hover highlight in SquadCam
    // + verify «След. отряд» (cycleActiveUnit) visits EVERY alive squad with AP > 0 (incl. partially-moved!) without hiding any squad!
    const cycleCheck = (() => {
      const savedSelId = s.selectedUnitId;
      const aliveMobile = (s.units || []).filter((u) => u && u.alive && u.team === 'player' && u.embarkedInId == null && u.typeId !== 'hq_bunker' && u.typeId !== 'supply_truck');
      const savedAps = aliveMobile.map((u) => [u.uid, u.ap, u.acted]);
      // Make 1st squad partially-moved (2 AP), others fresh (5 AP) -> verify NONE are skipped in cycle!
      for (let idx = 0; idx < aliveMobile.length; idx++) {
        aliveMobile[idx].ap = idx === 0 ? 2 : 5;
        aliveMobile[idx].acted = false;
      }
      if (loop._tabVisitedThisTurn) loop._tabVisitedThisTurn.clear();
      const visited = new Set();
      let minNodesSeen = Infinity;
      let maxOrangeDraws = 0;
      const expectedCount = aliveMobile.length;
      if (s.selectedUnitId != null) visited.add(s.selectedUnitId);
      for (let step = 0; step < expectedCount + 1; step++) {
        loop.cycleActiveUnit();
        stepFrames(4);
        const curUid = s.selectedUnitId;
        if (curUid != null) visited.add(curUid);
        const tCur = r3d.getSquadCamTelemetry();
        if (tCur && tCur.active) {
          if ((tCur.activeSquadRenderedNodes ?? 0) < minNodesSeen) minNodesSeen = tCur.activeSquadRenderedNodes ?? 0;
          if ((tCur.squadCamOrangeGridDraws ?? 0) > maxOrangeDraws) maxOrangeDraws = tCur.squadCamOrangeGridDraws ?? 0;
        }
      }
      // Restore original selection & APs cleanly
      for (const [uid, ap, acted] of savedAps) {
        const uu = (s.units || []).find((x) => x && x.uid === uid);
        if (uu) { uu.ap = ap; uu.acted = acted; }
      }
      if (savedSelId != null) {
        loop.selectUnitById(savedSelId, { silent: true, noCamera: true });
        loop.enterSquadCam(savedSelId, { silent: true, noDiveSfx: true });
        stepFrames(10);
      }
      return {
        expectedReadyCount: expectedCount,
        visitedReadyCount: visited.size,
        allVisitedNoSkip: visited.size >= expectedCount,
        minRenderedNodesDuringCycle: minNodesSeen < Infinity ? minNodesSeen : 0,
        maxOrangeGridDraws: maxOrangeDraws
      };
    })();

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
      pixelLuma,
      ambushArrowDrawnInSquadCam,
      occludedAllyXrayDrawsInSquadCam,
      squadFiringYellowTintMax,
      firingYellowPixelRatio,
      floatingObjectsCount,
      strongholdMarkersDrawnInSquadCam,
      selectPulseRingDrawnInSquadCam,
      flashlightTurnShift: +flashlightTurnShift.toFixed(3),
      nearFadeTriggered,
      squadFacingSyncCheck,
      cycleCheck,
      vboSubDataReady,
      idleArrows
    };
  });

  // Wait ~260ms so at least 1 procedural breath cycle triggers in calm alley silence (no enemy within 2 tiles -> radio static OFF!)
  await page.waitForTimeout(260);
  const afterCalmWait = await page.evaluate(() => window.__gzLoop.getCanyonAudioState());

  // ── CHECK 2B: Silent Hill Proximity Radio Static (2 tiles vs 1 tile behind solid wall, ZERO fog reveal, fade to 0 when clear) ──
  const radioSetup = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const squad = s.units.find((u) => u && u.alive && u.uid === loop.uiState.squadCamUnitId);
    const grid = s.grid;
    const h = s.height || grid.length;
    const w = s.width || (grid[0]?.length || 0);
    const tileType = (x, y) => {
      if (x < 0 || y < 0 || x >= w || y >= h) return 'out';
      const c = grid[y]?.[x];
      return typeof c === 'string' ? c : c?.type;
    };
    // Pick a dormant enemy (revive temporarily for deterministic proximity test) and place behind an adjacent building wall
    const enemy = s.units.find((u) => u && u.team !== squad.team);
    let wallEnemy2 = null;
    let wallEnemy1 = null;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const wx = squad.x + dx;
      const wy = squad.y + dy;
      const t1 = tileType(wx, wy);
      if (t1 === 'building' || t1 === 'urban_block') {
        wallEnemy1 = { x: wx, y: wy };
        const x2 = squad.x + dx * 2;
        const y2 = squad.y + dy * 2;
        if (x2 >= 0 && y2 >= 0 && x2 < w && y2 < h) {
          wallEnemy2 = { x: x2, y: y2 };
        }
        break;
      }
    }
    if (!wallEnemy1) wallEnemy1 = { x: Math.min(w - 1, squad.x + 1), y: squad.y };
    if (!wallEnemy2) wallEnemy2 = { x: Math.min(w - 1, squad.x + 2), y: squad.y };

    // Ensure fog at wallEnemy2 is hidden before proximity check (verify ZERO fog reveal!)
    if (s.fog?.player?.[wallEnemy2.y]) s.fog.player[wallEnemy2.y][wallEnemy2.x] = 1;
    const fogBeforeDist2 = s.fog?.player?.[wallEnemy2.y]?.[wallEnemy2.x] ?? 1;

    enemy.alive = true;
    enemy.hp = enemy.maxHp || 100;
    enemy.x = wallEnemy2.x;
    enemy.y = wallEnemy2.y;
    loop._syncCanyonAtmosphereAudio(true);
    const atDist2 = loop.getCanyonAudioState();
    const fogAfterDist2 = s.fog?.player?.[wallEnemy2.y]?.[wallEnemy2.x] ?? 1;
    return {
      enemyUid: enemy.uid,
      wallEnemy1,
      wallEnemy2,
      fogBeforeDist2,
      fogAfterDist2,
      atDist2
    };
  });

  // Wait ~220ms so at least 1 radio-static crackle burst fires
  await page.waitForTimeout(220);

  const radioDist1AndClear = await page.evaluate(({ enemyUid, wallEnemy1 }) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const enemy = s.units.find((u) => u && u.uid === enemyUid);
    const atDist2AfterWait = loop.getCanyonAudioState();

    // Move enemy to 1 tile (inside adjacent building behind wall) -> static intensifies, fog remains hidden!
    if (s.fog?.player?.[wallEnemy1.y]) s.fog.player[wallEnemy1.y][wallEnemy1.x] = 1;
    const fogBeforeDist1 = s.fog?.player?.[wallEnemy1.y]?.[wallEnemy1.x] ?? 1;
    enemy.x = wallEnemy1.x;
    enemy.y = wallEnemy1.y;
    loop._syncCanyonAtmosphereAudio(true);
    const atDist1 = loop.getCanyonAudioState();
    const fogAfterDist1 = s.fog?.player?.[wallEnemy1.y]?.[wallEnemy1.x] ?? 1;

    // Move enemy far away -> static fades completely to 0!
    enemy.alive = false;
    loop._syncCanyonAtmosphereAudio(true);
    const afterEnemyCleared = loop.getCanyonAudioState();
    return {
      atDist2AfterWait,
      fogBeforeDist1,
      fogAfterDist1,
      atDist1,
      afterEnemyCleared
    };
  }, { enemyUid: radioSetup.enemyUid, wallEnemy1: radioSetup.wallEnemy1 });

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

  // ── CHECK 3B: Step 2 — Spotted Enemy Building Window Illumination (0 X-ray), Living Enemy Idle & Crow Flock Scare ──
  const step2Report = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const raf = () => new Promise((r) => requestAnimationFrame(r));

    // 1) Enemy building window illumination (ON for spotted enemy building, OFF for empty or hidden enemy building!)
    const enterableBldgs = (r3d._buildings || []).filter((b) => b && b.isEnterable && b.winGlowKey);
    const bWithEnemy = enterableBldgs.find((b) => s.units.some((u) => u && u.alive && u.team === 'enemy' && u.x === b.gx && u.y === b.gy));
    const bEmpty = enterableBldgs.find((b) => b !== bWithEnemy && !s.units.some((u) => u && u.alive && u.x === b.gx && u.y === b.gy));
    let glowHiddenOff = false;
    let glowSpottedOn = false;
    let glowEmptyOff = false;
    if (bWithEnemy && bEmpty) {
      const enU = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.x === bWithEnemy.gx && u.y === bWithEnemy.gy);
      const savedSpotted = enU.spotted;
      const savedFog = s.fog?.player?.[bWithEnemy.gy]?.[bWithEnemy.gx];
      const savedConc = enU.concealedFor?.player;

      // Case A: Hidden/unspotted enemy -> MUST stay dark (0 X-ray!)
      enU.spotted = false;
      if (!enU.concealedFor) enU.concealedFor = {};
      enU.concealedFor.player = true;
      if (s.fog?.player?.[bWithEnemy.gy]) s.fog.player[bWithEnemy.gy][bWithEnemy.gx] = 1;
      for (let f = 0; f < 3; f++) await raf();
      const telHidden = r3d.getSquadCamTelemetry();
      const hiddenTiles = telHidden.enemyWindowGlowTiles || [];
      glowHiddenOff = !hiddenTiles.some((t) => t.x === bWithEnemy.gx && t.y === bWithEnemy.gy);

      // Case B: Validly spotted enemy -> windows MUST illuminate, empty building MUST stay dark!
      enU.spotted = true;
      enU.concealedFor.player = false;
      if (s.fog?.player?.[bWithEnemy.gy]) s.fog.player[bWithEnemy.gy][bWithEnemy.gx] = 0;
      for (let f = 0; f < 3; f++) await raf();
      const telSpotted = r3d.getSquadCamTelemetry();
      const spottedTiles = telSpotted.enemyWindowGlowTiles || [];
      glowSpottedOn = spottedTiles.some((t) => t.x === bWithEnemy.gx && t.y === bWithEnemy.gy);
      glowEmptyOff = !spottedTiles.some((t) => t.x === bEmpty.gx && t.y === bEmpty.gy);

      // Restore enemy state
      enU.spotted = savedSpotted;
      if (s.fog?.player?.[bWithEnemy.gy] && savedFog !== undefined) s.fog.player[bWithEnemy.gy][bWithEnemy.gx] = savedFog;
      enU.concealedFor.player = savedConc;
    }

    // 2) Living enemy idle animations (measure pose/yaw/lean delta across ~620ms + distinct per-soldier phase spread)
    const sqU = s.units.find((u) => u && u.alive && u.uid === loop.uiState.squadCamUnitId);
    const visEnemyFoot = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
    let enemyIdleCount = 0;
    let enemyIdleMaxYawDelta = 0;
    let enemyIdleMaxPoseDelta = 0;
    let enemyIdlePhaseSpread = 0;
    if (visEnemyFoot && sqU) {
      const svX = visEnemyFoot.x, svY = visEnemyFoot.y;
      const svSp = visEnemyFoot.spotted;
      const svFg = s.fog?.player?.[visEnemyFoot.y]?.[visEnemyFoot.x];
      const svCn = visEnemyFoot.concealedFor?.player;
      // Place on nearest open street tile next to active squad so all 4-5 soldiers render visibly in SquadCam!
      for (let d = 1; d <= 3; d++) {
        const cand = [
          [sqU.x, sqU.y - d], [sqU.x + d, sqU.y], [sqU.x - d, sqU.y], [sqU.x, sqU.y + d]
        ].find(([gx, gy]) =>
          gx >= 1 && gy >= 1 && gx < s.width - 1 && gy < s.height - 1 &&
          (s.grid[gy]?.[gx]?.type === 'road' || s.grid[gy]?.[gx]?.type === 'grass') &&
          !s.units.some((x) => x && x.alive && x.uid !== visEnemyFoot.uid && x.x === gx && x.y === gy)
        );
        if (cand) { visEnemyFoot.x = cand[0]; visEnemyFoot.y = cand[1]; break; }
      }
      visEnemyFoot.spotted = true;
      if (!visEnemyFoot.concealedFor) visEnemyFoot.concealedFor = {};
      visEnemyFoot.concealedFor.player = false;
      if (s.fog?.player?.[visEnemyFoot.y]) s.fog.player[visEnemyFoot.y][visEnemyFoot.x] = 0;
      for (let f = 0; f < 3; f++) await raf();
      const d0 = r3d.getSquadCamTelemetry().enemyIdleDiag || { count: 0, soldiers: [] };
      const tStart = performance.now();
      let dLast = d0;
      while (performance.now() - tStart < 620) {
        await raf();
        dLast = r3d.getSquadCamTelemetry().enemyIdleDiag || { count: 0, soldiers: [] };
        if (dLast.soldiers.length >= 2) {
          let minY = Infinity, maxY = -Infinity;
          for (const sl of dLast.soldiers) {
            if (sl.worldYaw < minY) minY = sl.worldYaw;
            if (sl.worldYaw > maxY) maxY = sl.worldYaw;
          }
          if (maxY - minY > enemyIdlePhaseSpread) enemyIdlePhaseSpread = maxY - minY;
        }
      }
      const d1 = dLast;
      enemyIdleCount = Math.min(d0.count || 0, d1.count || 0);
      for (let i = 0; i < Math.min(d0.soldiers.length, d1.soldiers.length); i++) {
        const a = d0.soldiers[i];
        const b = d1.soldiers[i];
        const dy = Math.abs(b.worldYaw - a.worldYaw);
        const dp = dy + Math.abs(b.scY - a.scY) + Math.abs(b.leanLat - a.leanLat) + Math.abs(b.pitchZ - a.pitchZ);
        if (dy > enemyIdleMaxYawDelta) enemyIdleMaxYawDelta = dy;
        if (dp > enemyIdleMaxPoseDelta) enemyIdleMaxPoseDelta = dp;
      }
      visEnemyFoot.x = svX; visEnemyFoot.y = svY;
      visEnemyFoot.spotted = svSp;
      if (s.fog?.player?.[svY] && svFg !== undefined) s.fog.player[svY][svX] = svFg;
      visEnemyFoot.concealedFor.player = svCn;
    }

    // 3) Rooftop/wire crow flock & skyward scare reaction on gunshot/explosion
    // Re-seed calm perched/circling baseline (earlier CHECK 2B burst already scared the initial flock!)
    r3d._initCrowFlock(s, []);
    for (let f = 0; f < 2; f++) await raf();
    const crowsBefore = r3d.getSquadCamTelemetry().crows;
    const fxX = sqU ? (sqU.x + 0.5) * 2.0 : 12.0;
    const fxZ = sqU ? (sqU.y + 0.5) * 2.0 : 12.0;
    r3d.vfx?.spawnMuzzleFlash?.(fxX, 1.2, fxZ, 0, 0, -1, true);
    for (let f = 0; f < 14; f++) await raf();
    const crowsAfter = r3d.getSquadCamTelemetry().crows;

    return {
      enemyWindowGlow: { glowHiddenOff, glowSpottedOn, glowEmptyOff },
      enemyIdle: {
        count: enemyIdleCount,
        maxYawDeltaRad: +enemyIdleMaxYawDelta.toFixed(4),
        maxPoseDelta: +enemyIdleMaxPoseDelta.toFixed(4),
        phaseSpreadRad: +enemyIdlePhaseSpread.toFixed(4)
      },
      crowsBefore,
      crowsAfter
    };
  });

  // ── CHECK 4: Stress breathing acceleration, mute guard, exitSquadCam & resetMatch cleanup ──
  const stressRes = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const squad = s.units.find((u) => u && u.alive && u.uid === loop.uiState.squadCamUnitId);
    const maxHp = squad.maxHp || 100;
    squad.hp = Math.max(1, Math.round(maxHp * 0.35)); // Low HP <= 55%
    // Revive adjacent enemy at 1 tile to test mute guard on BOTH breathing & radio static simultaneously!
    const nearEnemy = s.units.find((u) => u && u.team !== squad.team);
    if (nearEnemy) {
      nearEnemy.alive = true;
      nearEnemy.x = Math.min((s.width || 14) - 1, squad.x + 1);
      nearEnemy.y = squad.y;
    }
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
      setup.alleyTel.fogStart >= 5.2 && setup.alleyTel.fogStart <= 6.8 &&
      setup.alleyTel.fogEnd > 12 && setup.alleyTel.fogEnd <= 16.5 &&
      setup.alleyTel.fogEnd < setup.openTel.fogEnd,
    flashlightActiveAndRotates:
      setup.alleyTel.flashlightActive === true &&
      setup.alleyTel.flashlightSlotIdx >= 0 && setup.alleyTel.flashlightSlotIdx < 4 &&
      setup.alleyTel.flashlightRadius >= 6.5 &&
      setup.flashlightTurnShift >= 1.5,
    trueDarkTwilightLuma:
      setup.pixelLuma.meanLuma > 8 &&
      setup.pixelLuma.meanLuma <= 42 &&
      setup.pixelLuma.centerLuma > setup.pixelLuma.edgeLuma,
    livingCityDetailsActive:
      (setup.alleyTel.overheadWireCount || 0) >= 6 &&
      (setup.alleyTel.windowSmolderCount || 0) >= 1 &&
      (setup.alleyTel.shAtmoAshCount || 0) >= 30 &&
      (setup.alleyTel.shAtmoActiveCount || 0) >= 40,
    squadFullFacingSyncOnHover:
      setup.squadFacingSyncCheck.soldierCount >= 4 &&
      setup.squadFacingSyncCheck.maxYawSpreadRad <= 0.14 &&
      setup.squadFacingSyncCheck.aimYawErrRad <= 0.22 &&
      setup.squadFacingSyncCheck.aimEyeDrift < 1e-6,
    squadCycleNoSkipAndVisible:
      setup.cycleCheck.allVisitedNoSkip === true &&
      setup.cycleCheck.minRenderedNodesDuringCycle >= 4 &&
      setup.cycleCheck.maxOrangeGridDraws === 0 &&
      (setup.alleyTel.squadCamOrangeGridDraws || 0) === 0 &&
      (setup.alleyTel.squadCamAsphaltHoverCount || 0) <= 1,
    zeroYellowXrayInSquadCam: setup.occludedAllyXrayDrawsInSquadCam === 0,
    zeroAmbushArrowInSquadCam: setup.ambushArrowDrawnInSquadCam === 0,
    zeroYellowFlashOnFiringSoldiers:
      setup.squadFiringYellowTintMax >= 0 &&
      setup.squadFiringYellowTintMax <= 0.05 &&
      setup.firingYellowPixelRatio < 0.015,
    zeroFloatingObjectsInSquadCam: setup.floatingObjectsCount === 0,
    zeroBoardgameMarkersInSquadCam:
      setup.strongholdMarkersDrawnInSquadCam === 0 &&
      setup.selectPulseRingDrawnInSquadCam === 0,
    enemyBuildingWindowIlluminationValid:
      step2Report.enemyWindowGlow.glowHiddenOff === true &&
      step2Report.enemyWindowGlow.glowSpottedOn === true &&
      step2Report.enemyWindowGlow.glowEmptyOff === true,
    livingEnemyIdleAnimated:
      step2Report.enemyIdle.count >= 3 &&
      step2Report.enemyIdle.maxYawDeltaRad >= 0.025 &&
      step2Report.enemyIdle.maxPoseDelta >= 0.035 &&
      step2Report.enemyIdle.phaseSpreadRad >= 0.02,
    crowFlockAloftAndScaresOnFire:
      step2Report.crowsBefore.count >= 6 &&
      step2Report.crowsBefore.perchedCount >= 2 &&
      step2Report.crowsBefore.circlingCount >= 2 &&
      step2Report.crowsBefore.minAltitudeY >= 1.4 &&
      step2Report.crowsAfter.scareEventCount > step2Report.crowsBefore.scareEventCount &&
      step2Report.crowsAfter.fleeingCount >= 3 &&
      step2Report.crowsAfter.maxAltitudeY > step2Report.crowsBefore.maxAltitudeY + 0.35,
    lightShaftsActive3to5: setup.alleyTel.lightShaftActiveCount >= 3 && setup.alleyTel.lightShaftActiveCount <= 5,
    lightShaftNearFadeWorks: setup.nearFadeTriggered === true,
    calmNoRadioStatic: afterCalmWait.radioStaticActive === false && afterCalmWait.radioStaticLevel === 0,
    radioStaticDist2WorksNoFogReveal:
      radioSetup.atDist2.radioStaticActive === true &&
      radioSetup.atDist2.radioStaticEnemyDist === 2 &&
      radioSetup.atDist2.radioStaticLevel >= 0.45 &&
      radioDist1AndClear.atDist2AfterWait.radioStaticBurstCount >= 1 &&
      radioSetup.fogBeforeDist2 === 1 && radioSetup.fogAfterDist2 === 1,
    radioStaticDist1StrongerNoFogReveal:
      radioDist1AndClear.atDist1.radioStaticActive === true &&
      radioDist1AndClear.atDist1.radioStaticEnemyDist === 1 &&
      radioDist1AndClear.atDist1.radioStaticLevel > radioSetup.atDist2.radioStaticLevel &&
      radioDist1AndClear.fogBeforeDist1 === 1 && radioDist1AndClear.fogAfterDist1 === 1,
    radioStaticClearsToZero:
      radioDist1AndClear.afterEnemyCleared.radioStaticActive === false &&
      radioDist1AndClear.afterEnemyCleared.radioStaticLevel === 0,
    calmBreathingActive: afterCalmWait.breathingActive === true && afterCalmWait.breathBpm >= 14 && afterCalmWait.breathBpm <= 16.5 && afterCalmWait.breathCycleCount >= 1,
    stressBreathingAccelerated:
      stressRes.stressed.stressLevel >= 0.45 &&
      stressRes.stressed.breathBpm >= 21.0 &&
      stressRes.stressed.breathBpm > afterCalmWait.breathBpm + 5.0,
    muteBlocksBreathingAndStatic:
      stressRes.mutedSnap1.breathingActive === false &&
      stressRes.mutedSnap1.radioStaticActive === false &&
      stressRes.mutedSnap2.breathBlockedByMuteCount >= 1 &&
      stressRes.mutedSnap2.radioStaticBlockedByMuteCount >= 1 &&
      afterMuteWait.mutedAfterWait.breathCycleCount === stressRes.mutedSnap2.breathCycleCount &&
      afterMuteWait.mutedAfterWait.radioStaticBurstCount === stressRes.mutedSnap2.radioStaticBurstCount,
    resumeRestoresBreathing: afterMuteWait.resumed.breathingActive === true && afterMuteWait.resumed.radioStaticActive === true,
    exitStopsBreathingAndStatic:
      afterMuteWait.afterExit.active === false &&
      afterMuteWait.afterExit.breathingActive === false &&
      afterMuteWait.afterExit.radioStaticActive === false &&
      afterMuteWait.afterExit.silenceFilterActive === false,
    resetCleansUpBreathingAndStatic:
      afterMuteWait.beforeReset.active === true &&
      afterMuteWait.afterReset.active === false &&
      afterMuteWait.afterReset.breathingActive === false &&
      afterMuteWait.afterReset.radioStaticActive === false &&
      afterMuteWait.afterReset.radioStaticBurstCount === 0,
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
    duskShadowStrength: setup.alleyTel.duskShadowStrength,
    flashlightActive: setup.alleyTel.flashlightActive,
    flashlightSlotIdx: setup.alleyTel.flashlightSlotIdx,
    flashlightRadius: setup.alleyTel.flashlightRadius,
    flashlightTurnShift: setup.flashlightTurnShift,
    pixelLuma: setup.pixelLuma,
    livingCity: {
      overheadWireCount: setup.alleyTel.overheadWireCount,
      windowSmolderCount: setup.alleyTel.windowSmolderCount,
      emergencyLightActiveCount: setup.alleyTel.emergencyLightActiveCount,
      shAtmoAshCount: setup.alleyTel.shAtmoAshCount,
      shAtmoActiveCount: setup.alleyTel.shAtmoActiveCount
    },
    squadFacingSyncCheck: setup.squadFacingSyncCheck,
    cycleCheck: setup.cycleCheck,
    squadCamOrangeGridDraws: setup.alleyTel.squadCamOrangeGridDraws,
    squadCamAsphaltHoverCount: setup.alleyTel.squadCamAsphaltHoverCount,
    occludedAllyXrayDrawsInSquadCam: setup.occludedAllyXrayDrawsInSquadCam,
    ambushArrowDrawnInSquadCam: setup.ambushArrowDrawnInSquadCam,
    squadFiringYellowTintMax: setup.squadFiringYellowTintMax,
    firingYellowPixelRatio: setup.firingYellowPixelRatio,
    floatingObjectsCount: setup.floatingObjectsCount,
    strongholdMarkersDrawnInSquadCam: setup.strongholdMarkersDrawnInSquadCam,
    selectPulseRingDrawnInSquadCam: setup.selectPulseRingDrawnInSquadCam,
    step2Atmosphere: step2Report,
    lightShaftActiveCount: setup.alleyTel.lightShaftActiveCount,
    nearFadeTriggered: setup.nearFadeTriggered,
    openWindCutoffHz: setup.openAudio.windCutoffHz,
    alleyWindCutoffHz: setup.alleyCalmAudio.windCutoffHz,
    squadCamCutoffHz: setup.alleySquadAudio.cutoffHz,
    radioStaticDist2: {
      active: radioSetup.atDist2.radioStaticActive,
      level: radioSetup.atDist2.radioStaticLevel,
      bursts: radioDist1AndClear.atDist2AfterWait.radioStaticBurstCount,
      fogHiddenPreserved: radioSetup.fogBeforeDist2 === 1 && radioSetup.fogAfterDist2 === 1
    },
    radioStaticDist1: {
      active: radioDist1AndClear.atDist1.radioStaticActive,
      level: radioDist1AndClear.atDist1.radioStaticLevel,
      fogHiddenPreserved: radioDist1AndClear.fogBeforeDist1 === 1 && radioDist1AndClear.fogAfterDist1 === 1
    },
    radioStaticCleared: !radioDist1AndClear.afterEnemyCleared.radioStaticActive && radioDist1AndClear.afterEnemyCleared.radioStaticLevel === 0,
    radioStaticBlockedByMuteCount: stressRes.mutedSnap2.radioStaticBlockedByMuteCount,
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

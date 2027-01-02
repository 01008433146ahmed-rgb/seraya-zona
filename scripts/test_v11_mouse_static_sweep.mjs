// Synced with locked v1.1-polish (5.16h + Steps 1-9)
import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(path.resolve('package.json'));
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(distRoot, urlPath === '/' ? 'index.html' : urlPath);
  if (filePath.startsWith(distRoot) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream', 'Connection': 'close' });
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
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('request', (req) => {
  const u = req.url();
  if (!u.startsWith(`http://127.0.0.1:${port}`) && !u.startsWith('data:') && !u.startsWith('blob:')) {
    cdnHits++;
  }
});

// 28 chaotic cursor targets spanning 4 extreme corners, all 4 edges, top/bottom HUD, PUBG right dock, wall cutouts & center street
const CHAOTIC_MOUSE_PATH = [
  [2, 2], [1277, 2], [1277, 717], [2, 717], // 4 extreme screen corners
  [640, 12], [640, 708], [10, 360], [1270, 360], // 4 screen edges
  [1220, 260], [1220, 340], [1220, 420], [1220, 500], // PUBG 74×74 right dock slots 1-4
  [180, 24], [520, 24], [980, 24], // Top HUD bar
  [380, 660], [640, 660], [920, 660], // Bottom ability/HUD bar
  [640, 360], [320, 260], [960, 260], [320, 480], [960, 480], // Wall cutouts & street diagonals
  [610, 310], [670, 390], [1260, 40], [20, 680], [640, 355] // Rapid whips across screen
];

async function runMouseSweepForPose(label) {
  // Settle camera completely to exact static equilibrium first
  const baseline = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const pump = (n, dt = 45) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };
    let prev = r3d.getSquadCamTelemetry().eye;
    for (let k = 0; k < 80; k++) {
      pump(1, 45);
      const cur = r3d.getSquadCamTelemetry().eye;
      if (k >= 12 && Math.hypot(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2]) < 1e-7) break;
      prev = cur;
    }
    const tel = r3d.getSquadCamTelemetry();
    const yaw = Math.atan2(tel.look[2] - tel.eye[2], tel.look[0] - tel.eye[0]);
    return { eye: tel.eye, anchorEye: tel.anchorEye, pitchDeg: tel.pitchDeg, yaw, unitId: tel.unitId };
  });

  let maxHoverEyeDrift = 0;
  let maxYawOsc = 0;
  let maxPitchOsc = 0;
  let clipCount = 0;

  for (let i = 0; i < CHAOTIC_MOUSE_PATH.length; i++) {
    const [mx, my] = CHAOTIC_MOUSE_PATH[i];
    await page.mouse.move(mx, my);
    const snap = await page.evaluate((base) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r = loop.renderer;
      const r3d = r.renderer3d;
      r._lastFrameMs = performance.now() - 32;
      r.render(s, loop.uiState);
      const tel = r3d.getSquadCamTelemetry();
      const su = s.units.find((u) => u && u.uid === tel.unitId);
      const et = tel.eyeTile;
      const etType = et ? s.grid[et.y]?.[et.x]?.type : null;
      const etCut = et ? (r3d.getBuildingCutawayFactor?.(et.x, et.y) || 0) : 0;
      const clip = Boolean(
        su &&
        (etType === 'building' || etType === 'urban_block') &&
        !(et.x === su.x && et.y === su.y) &&
        !(etCut >= 0.45 && (tel.eyeHeightAboveGround || 0) >= 1.15)
      );
      const drift = Math.hypot(
        tel.eye[0] - base.eye[0],
        tel.eye[1] - base.eye[1],
        tel.eye[2] - base.eye[2]
      );
      const yaw = Math.atan2(tel.look[2] - tel.eye[2], tel.look[0] - tel.eye[0]);
      let dy = Math.abs(yaw - base.yaw);
      if (dy > Math.PI) dy = Math.abs(dy - Math.PI * 2);
      const dp = Math.abs((tel.pitchDeg || 0) - (base.pitchDeg || 0));
      return { drift, dy, dp, clip };
    }, baseline);
    if (snap.drift > maxHoverEyeDrift) maxHoverEyeDrift = snap.drift;
    if (snap.dy > maxYawOsc) maxYawOsc = snap.dy;
    if (snap.dp > maxPitchOsc) maxPitchOsc = snap.dp;
    if (snap.clip) clipCount++;
  }

  // Also test real projected picking of visible walkable / doorway tiles around the active squad
  const pickCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const su = s.units.find((u) => u && u.uid === s.selectedUnitId);
    const W = r3d.viewW || 1280;
    const H = r3d.viewH || 720;
    const pickMisses = [];
    let pickedOkCount = 0;
    if (su) {
      for (let dy = -1; dy <= 1; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = su.x + dx, ny = su.y + dy;
          if (nx < 0 || nx >= s.width || ny < 0 || ny >= s.height) continue;
          const pt = r3d.projectTileToScreen(s, nx, ny, 0.0);
          if (!pt || !pt.visible) continue;
          if (pt.x < 100 || pt.x > W - 120 || pt.y < 90 || pt.y > H - 150) continue;
          // The projected floor can be behind a selectable garrison or badge.
          const got = r.screenToMapTile(s, pt.x, pt.y, {terrainOnly:true});
          if (got && got.x === nx && got.y === ny) {
            pickedOkCount++;
          } else {
            pickMisses.push(`${nx},${ny}->${got ? `${got.x},${got.y}` : 'null'}`);
          }
        }
      }
    }
    return { pickedOkCount, pickMisses };
  });

  return {
    label,
    mousePoints: CHAOTIC_MOUSE_PATH.length,
    hoverEyeDrift: +maxHoverEyeDrift.toFixed(6),
    maxYawOsc: +maxYawOsc.toFixed(6),
    maxPitchOsc: +maxPitchOsc.toFixed(3),
    clipCount,
    pickedOkCount: pickCheck.pickedOkCount,
    pickMisses: pickCheck.pickMisses
  };
}

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });

  const allReports = [];

  // ── 1. Bakhmut Polygon Demo: Stormtroopers (`ass`) on Street & inside Garrison Doorway ──
  await page.evaluate(() => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    localStorage.removeItem('gz_immersion_cam_v1');
    const loop = window.__gzLoop;
    loop.ui.renderTitleScreen();
    loop.setImmersionCamMode(false, { immediate: true });
    loop.ui.handlers.onQuickStartCampaign('bakhmut_polygon');
    const s = loop.state;
    const s0 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    s0.x = 2; s0.y = 8; s0.ap = 6;
    loop.selectUnitById(s0.uid, { silent: true });
    loop.enterSquadCam(s0.uid, { silent: true });
    if (loop.renderer?.renderer3d?._squadCam) {
      loop.renderer.renderer3d._squadCam.phase = 'active';
      loop.renderer.renderer3d._squadCam.elapsedMs = 500;
    }
  });
  allReports.push(await runMouseSweepForPose('polygon_ass_street'));

  // Free 360° arbitrary non-90° angle (+53° yaw, +8° pitch) on street -> must still hold rock-steady (maxYawOsc=0, clipCount=0) when cursor moves without RMB!
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    loop.renderer.orbit3D(0.92, 0.14);
  });
  allReports.push(await runMouseSweepForPose('polygon_ass_free_orbit_53deg'));
  await page.evaluate(() => {
    window.__gzLoop.renderer.resetSquadCamOrbit();
  });

  // Move `ass` into a garrison building doorway inside Bakhmut Polygon
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const s0 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    s0.x = 1; s0.y = 6; s0.ap = 6;
    loop.selectUnitById(s0.uid, { silent: true });
    loop._recomputeHighlights();
  });
  allReports.push(await runMouseSweepForPose('polygon_ass_garrison'));

  // ── 2. Urban Bakhmut: Infantry (`inf`), Tank (`tnk`), APC (`apc`), and FPV (`fpv_fiber`) ──
  await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const { UnitManager } = await import('./src/core/units.js');
    loop.startMatch({
      scenarioId: 'bakhmut',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    document.getElementById('ops-brief-modal')?.classList.add('hidden');
    document.getElementById('tutorial-modal')?.classList.add('hidden');
    if (loop.renderer?.isPreBattleFlyoverActive?.()) loop.skipPreBattleFlyover();
    const s = loop.state;
    for (let gy = 0; gy < s.height; gy++) {
      for (let gx = 0; gx < s.width; gx++) {
        if (s.fog?.player?.[gy]) s.fog.player[gy][gx] = 0;
      }
    }
    for (const tid of ['inf', 'tnk', 'apc', 'fpv_fiber']) {
      if (!s.units.some((u) => u && u.alive && u.team === 'player' && u.typeId === tid)) {
        s.units.push(UnitManager.createUnit(s, tid, 'player', 4, 7));
      }
    }
  });

  for (const tid of ['inf', 'tnk', 'apc', 'fpv_fiber']) {
    await page.evaluate((typeId) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      let spot = { x: 4, y: 7 };
      for (let y = 3; y < s.height - 3; y++) {
        let ok = false;
        for (let x = 3; x < s.width - 3; x++) {
          const tt = s.grid[y]?.[x]?.type;
          if (tt === 'road' || tt === 'grass') {
            spot = { x, y };
            ok = true;
            break;
          }
        }
        if (ok) break;
      }
      const u = s.units.find((x) => x && x.alive && x.team === 'player' && x.typeId === typeId);
      for (const o of s.units) {
        if (o && o.alive && o.uid !== u.uid && o.x === spot.x && o.y === spot.y) {
          o.x = 0; o.y = 0;
        }
      }
      u.x = spot.x; u.y = spot.y; u.ap = 5;
      loop.selectUnitById(u.uid, { noCamera: true, silent: true });
      loop.enterSquadCam(u.uid, { silent: true });
      if (r3d._squadCam) {
        r3d._squadCam.phase = 'active';
        r3d._squadCam.elapsedMs = 500;
      }
      loop._recomputeHighlights();
      loop.ui.updateHud(s, loop.uiState);
    }, tid);
    allReports.push(await runMouseSweepForPose(`bakhmut_${tid}`));
  }

  // ── 3. Real Screen-View Vector (screenYaw = atan2(lookX - eyeX, lookZ - eyeZ)) Tail-Reversal & Handoff Audit ──
  async function runScreenYawOrbitAudit(label, actionFn, expectedSign) {
    return await page.evaluate(async ({ fnBody, expSign }) => {
      const loop = window.__gzLoop;
      const r3d = loop.renderer.renderer3d;
      const sc = r3d._squadCam;
      const wrapPi = (a) => {
        let x = a;
        while (x > Math.PI) x -= Math.PI * 2;
        while (x < -Math.PI) x += Math.PI * 2;
        return x;
      };
      const samplePose = () => {
        const ex = sc.curEyeX, ey = sc.curEyeY, ez = sc.curEyeZ;
        const lx = sc.curLookX, ly = sc.curLookY, lz = sc.curLookZ;
        const dx = lx - ex, dz = lz - ez;
        const horiz = Math.max(1e-4, Math.hypot(dx, dz));
        return {
          ex, ey, ez,
          screenYaw: Math.atan2(dx, dz),
          pitchDeg: Math.atan2(ey - ly, horiz) * (180 / Math.PI),
          orbitBusy: (sc.orbitDurationMs || 0) > 0 && (sc.orbitElapsedMs || 0) < sc.orbitDurationMs,
          clips: r3d._squadCamWallClipFrames || 0
        };
      };
      for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
      const clipBefore = r3d._squadCamWallClipFrames || 0;
      const frames = [];
      const t0 = performance.now();
      let doneAt = -1;
      const trigger = new Function('loop', 'r3d', 'sc', fnBody);
      const triggerPromise = Promise.resolve(trigger(loop, r3d, sc));
      frames.push({ t: 0, ...samplePose() });
      while (performance.now() - t0 < 2200) {
        await new Promise((r) => requestAnimationFrame(r));
        const now = performance.now() - t0;
        const p = samplePose();
        frames.push({ t: now, ...p });
        if (!p.orbitBusy && now > 80) {
          if (doneAt < 0) doneAt = now;
          if (now - doneAt >= 360) break;
        } else if (p.orbitBusy) {
          doneAt = -1;
        }
      }
      await triggerPromise;
      // Determine net turn direction by integrating per-frame delta (unambiguous for 180°/270° turns!)
      let netSign = expSign;
      if (netSign === 0 && frames.length >= 2) {
        let totalD = 0;
        for (let i = 1; i < frames.length; i++) {
          totalD += wrapPi(frames[i].screenYaw - frames[i - 1].screenYaw);
        }
        netSign = Math.abs(totalD) > 0.05 ? Math.sign(totalD) : 0;
      }
      let maxReversalDeg = 0;
      let postStopEyeDrift = 0;
      let postStopYawOsc = 0;
      let postStopPitchOsc = 0;
      let postBase = null;
      for (let i = 1; i < frames.length; i++) {
        const prev = frames[i - 1];
        const cur = frames[i];
        const dYawRad = wrapPi(cur.screenYaw - prev.screenYaw);
        const dYawDeg = dYawRad * (180 / Math.PI);
        if (netSign !== 0) {
          // Any angular motion opposite to net turn direction is a reversal/bounce
          const revDeg = -dYawDeg * netSign;
          if (revDeg > maxReversalDeg) maxReversalDeg = revDeg;
        } else {
          const absDeg = Math.abs(dYawDeg);
          if (absDeg > maxReversalDeg) maxReversalDeg = absDeg;
        }
        if (doneAt >= 0 && cur.t >= doneAt + 20) {
          if (!postBase) {
            postBase = cur;
          } else {
            const ed = Math.hypot(cur.ex - postBase.ex, cur.ey - postBase.ey, cur.ez - postBase.ez);
            const yd = Math.abs(wrapPi(cur.screenYaw - postBase.screenYaw));
            const pd = Math.abs(cur.pitchDeg - postBase.pitchDeg);
            if (ed > postStopEyeDrift) postStopEyeDrift = ed;
            if (yd > postStopYawOsc) postStopYawOsc = yd;
            if (pd > postStopPitchOsc) postStopPitchOsc = pd;
          }
        }
      }
      const clipDelta = (r3d._squadCamWallClipFrames || 0) - clipBefore;
      return {
        frames: frames.length,
        turnDeg: frames.slice(1).reduce((a,f,i)=>a+wrapPi(f.screenYaw-frames[i].screenYaw),0)*180/Math.PI,
        maxTailReversalDeg: +maxReversalDeg.toFixed(4),
        postStopEyeDrift: +postStopEyeDrift.toFixed(6),
        postStopYawOsc: +postStopYawOsc.toFixed(6),
        postStopPitchOsc: +postStopPitchOsc.toFixed(4),
        clipCount: clipDelta
      };
    }, { fnBody: actionFn, expSign: expectedSign });
  }

  // Return to Bakhmut Polygon for clean 90°/180°/wall/manual-release screenYaw audits
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    loop.ui.renderTitleScreen();
    loop.setImmersionCamMode(false, { immediate: true });
    loop.ui.handlers.onQuickStartCampaign('bakhmut_polygon');
    const s = loop.state;
    const s0 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    s0.x = 5; s0.y = 8; s0.ap = 6;
    loop.selectUnitById(s0.uid, { silent: true });
    loop.enterSquadCam(s0.uid, { silent: true });
    const sc = loop.renderer.renderer3d._squadCam;
    if (!sc) throw Error('SquadCam did not enter the street');
  });
  await page.waitForFunction(() => window.__gzLoop.renderer.renderer3d._squadCam?.phase === 'active');
  await page.waitForTimeout(650);

  const orbitAudits = [];
  orbitAudits.push({
    label: 'turn_90_left',
    ...(await runScreenYawOrbitAudit('turn_90_left', 'r3d.stepSquadCamCardinal(-1);', 0))
  });
  orbitAudits.push({
    label: 'turn_90_right',
    ...(await runScreenYawOrbitAudit('turn_90_right', 'r3d.stepSquadCamCardinal(1);', 0))
  });
  orbitAudits.push({
    label: 'turn_180_chained',
    ...(await runScreenYawOrbitAudit(
      'turn_180_chained',
      'r3d.stepSquadCamCardinal(1); return new Promise((res) => setTimeout(() => { r3d.stepSquadCamCardinal(1); res(); }, 65));',
      0
    ))
  });
  // Near wall / ruin tile where AABB/LOS cutaway activates
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const s0 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    s0.x = 2; s0.y = 6; s0.ap = 6;
    loop.selectUnitById(s0.uid, { silent: true });
    const sc = loop.renderer.renderer3d._squadCam;
    if (sc) { sc.phase = 'active'; sc.elapsedMs = 500; sc.orbitDurationMs = 0; }
  });
  orbitAudits.push({
    label: 'turn_near_wall_ruin',
    ...(await runScreenYawOrbitAudit('turn_near_wall_ruin', 'r3d.stepSquadCamCardinal(1);', 0))
  });
  // Manual orbit release (zero post-release drift / bounce)
  orbitAudits.push({
    label: 'manual_orbit_release',
    ...(await runScreenYawOrbitAudit(
      'manual_orbit_release',
      'r3d.freezeManualCameraPoseOnRelease(loop.state, loop.uiState);',
      0
    ))
  });

  // ── 4. Step 1b: SquadCam Motion Smoothness & Asymmetric backDist Audit (Straight Facades + L-Turn Into Ruin) ──
  async function runMarchCamSmoothAudit(label, pts, cardinalIdx) {
    return await page.evaluate(async ({ pathPts, cIdx }) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const u = s.units.find((x) => x && x.alive && x.team === 'player' && x.typeId === 'ass');
      if (!u) return { ok: false, reason: 'no_ass_unit' };
      for (const o of s.units) {
        if (o && o.alive && o.uid !== u.uid && pathPts.some((p) => p.x === o.x && p.y === o.y)) {
          o.alive = false;
        }
      }
      u.x = pathPts[0].x;
      u.y = pathPts[0].y;
      u.ap = 12;
      u.acted = false;
      loop.selectUnitById(u.uid, { silent: true });
      loop.enterSquadCam?.(u.uid, { immediate: true });
      const sc = r3d._squadCam;
      const YAWS = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5];
      if (sc) {
        sc.phase = 'active';
        sc.cardinalIdx = cIdx;
        sc.orbitSector = cIdx;
        sc.curForwardYaw = YAWS[cIdx];
        sc.orbitDurationMs = 0;
        sc.switchDurationMs = 0;
        sc._lastTileGx = pathPts[0].x;
        sc._lastTileGy = pathPts[0].y;
        r3d.freezeManualCameraPoseOnRelease(s, loop.uiState);
      }
      for (let i = 0; i < 8; i++) await new Promise((r) => requestAnimationFrame(r));

      const clipBefore = r3d._squadCamWallClipFrames || 0;
      const endP = pathPts[pathPts.length - 1];
      u.x = endP.x;
      u.y = endP.y;
      r3d.startUnitMarch3D(u, pathPts, 'foot', s, {});

      const frames = [];
      const aBuf = [0, 0, 0];
      const t0 = performance.now();
      let stopT = -1;
      while (performance.now() - t0 < 6000) {
        const now = (await new Promise(r => requestAnimationFrame(r))) - t0;
        const m = r3d._unitMarches.get(u.uid);
        r3d._getSquadCamUnitWorldPos(s, u, aBuf);
        const ex = sc.curEyeX, ey = sc.curEyeY, ez = sc.curEyeZ;
        const bd = Number.isFinite(sc.curBackDist) ? sc.curBackDist : Math.hypot(ex - aBuf[0], ez - aBuf[2]);
        const realBd = Math.hypot(ex - aBuf[0], ez - aBuf[2]);
        if (!m && stopT < 0) stopT = now;
        frames.push({ t: now, m: Boolean(m), ex, ey, ez, bd, realBd });
        if (stopT > 0 && now - stopT >= 650) break;
      }

      let maxEyeStepM = 0;
      let maxEyeAccelM = 0;
      let maxDeltaBackDistM = 0;
      let maxRealDeltaBackDistM = 0;
      let postStopEyeDrift = 0;
      let prevStep = 0;
      let postBase = null;
      for (let i = 1; i < frames.length; i++) {
        const a = frames[i - 1];
        const b = frames[i];
        const dtMs = Math.max(8, b.t - a.t);
        const norm16 = 16.67 / dtMs;
        const step = Math.hypot(b.ex - a.ex, b.ez - a.ez) * norm16;
        const acc = i >= 2 ? Math.abs(step - prevStep) : 0;
        const dbd = Math.abs(b.bd - a.bd) * norm16;
        const rdbd = Math.abs(b.realBd - a.realBd) * norm16;
        if (step > maxEyeStepM) maxEyeStepM = step;
        if (acc > maxEyeAccelM) maxEyeAccelM = acc;
        if (dbd > maxDeltaBackDistM) maxDeltaBackDistM = dbd;
        if (rdbd > maxRealDeltaBackDistM) maxRealDeltaBackDistM = rdbd;
        prevStep = step;
        if (stopT > 0 && b.t >= stopT + 420) {
          if (!postBase) {
            postBase = b;
          } else {
            const d = Math.hypot(b.ex - postBase.ex, b.ey - postBase.ey, b.ez - postBase.ez);
            if (d > postStopEyeDrift) postStopEyeDrift = d;
          }
        }
      }
      const clipDelta = (r3d._squadCamWallClipFrames || 0) - clipBefore;
      const voidCount = r3d.getStage515Telemetry?.()?.camOutOfBoundsVoidViewCount || 0;
      return {
        frames: frames.length,
        maxEyeStepM: +maxEyeStepM.toFixed(4),
        maxEyeAccelM: +maxEyeAccelM.toFixed(4),
        maxDeltaBackDistM: +maxDeltaBackDistM.toFixed(4),
        maxRealDeltaBackDistM: +maxRealDeltaBackDistM.toFixed(4),
        postStopEyeDrift: +postStopEyeDrift.toFixed(6),
        clipCount: clipDelta,
        camOutOfBoundsVoidViewCount: voidCount
      };
    }, { pathPts: pts, cIdx: cardinalIdx });
  }

  const marchAudits = [];
  marchAudits.push({
    label: 'move_straight_facades',
    ...(await runMarchCamSmoothAudit('move_straight_facades', [{ x: 3, y: 1 }, { x: 4, y: 1 }, { x: 5, y: 1 }, { x: 6, y: 1 }], 0))
  });
  marchAudits.push({
    label: 'move_L_street_to_ruin',
    ...(await runMarchCamSmoothAudit('move_L_street_to_ruin', [{ x: 2, y: 3 }, { x: 2, y: 2 }, { x: 2, y: 1 }, { x: 1, y: 1 }], 0))
  });

  console.log('[MOUSE STATIC SWEEP REPORT]', JSON.stringify(allReports, null, 2));
  console.log('[SCREEN YAW ORBIT AUDIT]', JSON.stringify(orbitAudits, null, 2));
  console.log('[MARCH CAM SMOOTH AUDIT]', JSON.stringify(marchAudits, null, 2));

  const failed = allReports.filter((r) =>
    r.hoverEyeDrift > 0 ||
    r.maxYawOsc > 0 ||
    r.maxPitchOsc > 0 ||
    r.clipCount > 0 ||
    r.pickMisses.length > 0 ||
    r.pickedOkCount < 1
  );
  const failedOrbits = orbitAudits.filter((o) =>
    (o.label.startsWith('turn_90') && Math.abs(Math.abs(o.turnDeg)-90) > .15) ||
    o.maxTailReversalDeg > 0.15 ||
    o.postStopEyeDrift > 0 ||
    o.postStopYawOsc > 0 ||
    o.postStopPitchOsc > 0 ||
    o.clipCount > 0
  );
  const failedMarches = marchAudits.filter((m) =>
    m.maxEyeStepM > 0.14 ||
    m.maxEyeAccelM > 0.045 ||
    m.maxDeltaBackDistM > 0.045 ||
    m.maxRealDeltaBackDistM > 0.12 ||
    m.postStopEyeDrift > 0 ||
    m.clipCount > 0 ||
    m.camOutOfBoundsVoidViewCount > 0
  );

  if (failed.length > 0 || failedOrbits.length > 0 || failedMarches.length > 0 || cdnHits > 0 || pageErrors.length > 0 || consoleErrors.length > 0) {
    console.error('[MOUSE STATIC SWEEP FAILED]', { failed, failedOrbits, failedMarches, cdnHits, pageErrors, consoleErrors });
    process.exitCode = 1;
  } else {
    const worstRev = Math.max(...orbitAudits.map((o) => o.maxTailReversalDeg));
    const worstStep = Math.max(...marchAudits.map((m) => m.maxEyeStepM));
    const worstAccel = Math.max(...marchAudits.map((m) => m.maxEyeAccelM));
    const worstBd = Math.max(...marchAudits.map((m) => m.maxDeltaBackDistM));
    console.log(`[test_v11_mouse_static_sweep] 100% PASS — ${allReports.length} poses × ${CHAOTIC_MOUSE_PATH.length} cursor throws + ${orbitAudits.length} screenYaw audits (maxTailReversalDeg=${worstRev.toFixed(4)}° <= 0.15°) + ${marchAudits.length} march smooth audits (maxEyeStep=${worstStep.toFixed(4)}m, maxEyeAccel=${worstAccel.toFixed(4)}m, maxDeltaBackDist=${worstBd.toFixed(4)}m): hoverEyeDrift=0m, clipCount=0, 0 errors!`);
  }
} finally {
  await browser.close();
  server.closeAllConnections?.();
  server.close();
}

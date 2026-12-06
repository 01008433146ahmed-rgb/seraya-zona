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
    let prev = r3d.getSquadCamTelemetry().anchorEye;
    for (let k = 0; k < 50; k++) {
      pump(1, 45);
      const cur = r3d.getSquadCamTelemetry().anchorEye;
      if (k >= 6 && Math.hypot(cur[0] - prev[0], cur[1] - prev[1], cur[2] - prev[2]) < 1e-6) break;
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
          const got = r.screenToMapTile(s, pt.x, pt.y);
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
    document.getElementById('menu-route-bakhmut')?.click();
    const s = loop.state;
    const s0 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    s0.x = 2; s0.y = 8; s0.ap = 6;
    loop.selectUnitById(s0.uid, { silent: true });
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

  console.log('[MOUSE STATIC SWEEP REPORT]', JSON.stringify(allReports, null, 2));

  const failed = allReports.filter((r) =>
    r.hoverEyeDrift > 0 ||
    r.maxYawOsc > 0 ||
    r.maxPitchOsc > 0 ||
    r.clipCount > 0 ||
    r.pickMisses.length > 0 ||
    r.pickedOkCount < 1
  );

  if (failed.length > 0 || cdnHits > 0 || pageErrors.length > 0 || consoleErrors.length > 0) {
    console.error('[MOUSE STATIC SWEEP FAILED]', { failed, cdnHits, pageErrors, consoleErrors });
    process.exitCode = 1;
  } else {
    console.log(`[test_v11_mouse_static_sweep] 100% PASS — ${allReports.length} poses × ${CHAOTIC_MOUSE_PATH.length} chaotic cursor throws (${allReports.length * CHAOTIC_MOUSE_PATH.length} samples): hoverEyeDrift=0m, maxYawOsc=0rad, maxPitchOsc=0°, clipCount=0, pickMisses=[], 0 errors!`);
  }
} finally {
  await browser.close();
  server.closeAllConnections?.();
  server.close();
}

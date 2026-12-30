import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const REFS_DIR = path.resolve(ROOT, '.research', 'refs');
fs.mkdirSync(REFS_DIR, { recursive: true });
assert.ok(fs.existsSync(path.join(DIST_DIR, 'index.html')), 'dist/index.html missing — run build_vkplay.mjs first');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg'
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.resolve(DIST_DIR, '.' + (urlPath === '/' ? '/index.html' : urlPath));
  if (!file.startsWith(DIST_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

// Scan pixels strictly inside all projected UAV grid cells (for blue-cyan check) + sample cutaway empty room floors (for luma delta)
const scanGridAndRooms = async (page, pngBuf, roomSamplePoints = []) => {
  const b64 = pngBuf.toString('base64');
  return page.evaluate(async ({ b64, roomSamplePoints }) => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    const cv = document.createElement('canvas');
    cv.width = img.width;
    cv.height = img.height;
    const ctx = cv.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, cv.width, cv.height).data;

    const hudRects = [];
    for (const sel of ['#hud6a-left', '#hud6a-top', '#hud6a-bc', '#hud6a-br', '#hud6a-unit-dossier']) {
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          hudRects.push({ l: r.left - 4, t: r.top - 4, r: r.right + 4, b: r.bottom + 4 });
        }
      }
    }
    const inHud = (x, y) => {
      for (let i = 0; i < hudRects.length; i++) {
        const h = hudRects[i];
        if (x >= h.l && x <= h.r && y >= h.t && y <= h.b) return true;
      }
      return false;
    };

    const m = R.camera.vpMat;
    const vw = R.gl.drawingBufferWidth;
    const vh = R.gl.drawingBufferHeight;
    const projectScreen = (x, y, z) => {
      const w = x * m[3] + y * m[7] + z * m[11] + m[15];
      if (!Number.isFinite(w) || Math.abs(w) < 1e-5) return null;
      return {
        x: (1 + (x * m[0] + y * m[4] + z * m[8] + m[12]) / w) * vw * 0.5,
        y: (1 - (x * m[1] + y * m[5] + z * m[9] + m[13]) / w) * vh * 0.5
      };
    };

    // Collect every reachable / target / jammed cell of the selected UAV
    const gW = S.width, gH = S.height;
    const seen = R._movePlateSeenBuf;
    const jam = R._movePlateJamBuf;
    const tgt = R._movePlateTargetBuf;
    const sel = S.units.find((u) => u && u.uid === S.selectedUnitId);
    const cells = [];
    for (let gy = 0; gy < gH; gy++) {
      for (let gx = 0; gx < gW; gx++) {
        // Skip the drone's own origin cell so the 3D aircraft fuselage itself is not mistaken for a ground overlay pixel
        if (sel && gx === sel.x && gy === sel.y) continue;
        const idx = gy * gW + gx;
        if ((seen && seen[idx]) || (jam && jam[idx]) || (tgt && tgt[idx])) {
          const tileType = S.grid?.[gy]?.[gx]?.type;
          if (tileType === 'water') continue;
          cells.push({ gx, gy });
        }
      }
    }

    let uavOverlayBlueCyanPixels = 0;
    let scannedGridSamples = 0;
    const blueHits = [];
    for (const c of cells) {
      const wx = (c.gx + 0.5) * 2.0;
      const wz = (c.gy + 0.5) * 2.0;
      const wy = R._sampleGroundY ? R._sampleGroundY(wx, wz) : 0.08;
      // Sample 5 points inside each grid cell (center + 4 inner quadrants)
      const offsets = [[0, 0], [-0.55, -0.55], [0.55, -0.55], [-0.55, 0.55], [0.55, 0.55]];
      for (const [ox, oz] of offsets) {
        const scr = projectScreen(wx + ox, wy + 0.05, wz + oz);
        if (!scr) continue;
        const px = Math.round(scr.x), py = Math.round(scr.y);
        if (px < 2 || px >= cv.width - 2 || py < 2 || py >= cv.height - 2) continue;
        if (inHud(px, py)) continue;
        scannedGridSamples++;
        const o = (py * cv.width + px) * 4;
        const r = data[o], g = data[o + 1], b = data[o + 2];
        // Ignore pure green friendly EW dome arcs where G strongly dominates B
        if (g > b + 20) continue;
        if (b - r > 8 && b > 70) {
          uavOverlayBlueCyanPixels++;
          if (blueHits.length < 5) blueHits.push({ gx: c.gx, gy: c.gy, px, py, r, g, b });
        }
      }
    }

    // Also verify vertex colors inside terrain:grid VBO have ZERO B - R > 0.03
    const gridVerts = R._lastTerrainGridVertsSnapshot || [];
    let blueGridVertices = 0;
    for (let i = 0; i + 10 < gridVerts.length; i += 11) {
      const vr = gridVerts[i + 6], vb = gridVerts[i + 8];
      if (vb - vr > 0.03) blueGridVertices++;
    }

    const samples = [];
    for (const pt of roomSamplePoints) {
      const cx = Math.round(pt.sx), cy = Math.round(pt.sy);
      let sumL = 0, sumR = 0, sumG = 0, sumB = 0, cnt = 0;
      for (let dy = -6; dy <= 6; dy++) {
        for (let dx = -6; dx <= 6; dx++) {
          const px = cx + dx, py = cy + dy;
          if (px < 0 || px >= cv.width || py < 0 || py >= cv.height) continue;
          const o = (py * cv.width + px) * 4;
          const r = data[o], g = data[o + 1], b = data[o + 2];
          sumL += 0.2126 * r + 0.7152 * g + 0.0722 * b;
          sumR += r; sumG += g; sumB += b;
          cnt++;
        }
      }
      samples.push({
        gx: pt.gx,
        gy: pt.gy,
        luma: cnt ? +(sumL / cnt).toFixed(2) : 0,
        rgb: cnt ? [+(sumR / cnt).toFixed(1), +(sumG / cnt).toFixed(1), +(sumB / cnt).toFixed(1)] : [0, 0, 0]
      });
    }
    return { uavOverlayBlueCyanPixels, blueHits, blueGridVertices, scannedGridSamples, cellsCount: cells.length, samples };
  }, { b64, roomSamplePoints });
};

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
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text().slice(0, 400));
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 1) AVDIIVKA (Turn 5, cutaway open, UAV-2 selected — matching cratgrid5)
  // ═══════════════════════════════════════════════════════════════════════
  await page.goto(
    `http://127.0.0.1:${port}/?skipIntro=1&scenario=avdiivka&seed=245&autoTurns=4&maxTurns=20`,
    { waitUntil: 'domcontentloaded', timeout: 60000 }
  );
  await page.waitForFunction(
    () => window.__gzLoop?.inGame && window.__gzLoop?.state?.turn >= 5 && window.__gzLoop?.renderer?.renderer3d?.gl,
    null,
    { timeout: 60000 }
  );
  await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    document.querySelector('#battle-guide-modal:not(.hidden) #bguide-battle-btn')?.click();
    L.toggleGlobalBuildingCutaway(true);
    R.clearOverviewFollowUnit?.();
    R.cancelSmoothOverviewGlide?.();
    const c = R.camera;
    c.goalX = c.targetX = 2 * (S.width * 0.48) + 1;
    c.goalY = c.targetY = 0.04;
    c.goalZ = c.targetZ = 2 * (S.height * 0.58) + 1;
    c.goalDistance = c.distance = c.userCameraDistance = 19;
    c.goalPitch = c.pitch = 0.84;
    c.goalYaw = c.yaw = 0.32;
    c.snapToGoal(R.viewW, R.viewH);
    R._syncOverviewAnchorFromCurrentCamera?.(true);
    // Wait for cutaway animation & scene lighting to fully settle
    for (let i = 0; i < 60; i++) await new Promise((r) => requestAnimationFrame(r));
  });

  const avdSetup = await page.evaluate(() => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';
    const backdropFilterUsed = [...document.querySelectorAll('#hud-6a, #hud-6a *')].some((el) => {
      if (!el.offsetWidth && !el.offsetHeight) return false;
      const cs = getComputedStyle(el);
      return (cs.backdropFilter && cs.backdropFilter !== 'none') ||
        (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none');
    });

    const uavs = S.units.filter((u) => u && u.alive && u.team === 'player' && (u.typeId === 'uav' || u.typeId === 'rec' || u.typeId === 'fpv' || u.typeId === 'fpv_fiber'));
    const uav2 = uavs.find((u) => u.typeId === 'uav' || u.typeId === 'rec') || uavs[uavs.length - 1] || uavs[0];
    const groundUnit = S.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'pk' || u.typeId === 'ass' || u.typeId === 'atg' || u.typeId === 'eng'));

    const m = R.camera.vpMat;
    const vw = R.gl.drawingBufferWidth;
    const vh = R.gl.drawingBufferHeight;
    const projectScreen = (x, y, z) => {
      const w = x * m[3] + y * m[7] + z * m[11] + m[15];
      if (!Number.isFinite(w) || Math.abs(w) < 1e-5) return null;
      return {
        x: (1 + (x * m[0] + y * m[4] + z * m[8] + m[12]) / w) * vw * 0.5,
        y: (1 - (x * m[1] + y * m[5] + z * m[9] + m[13]) / w) * vh * 0.5
      };
    };

    // Select UAV-2 temporarily to find empty cutaway rooms that are INSIDE UAV-2's reachable zone
    if (uav2) {
      S.selectedUnitId = uav2.uid;
      S.activeActionMode = 'normal';
      L._recomputeHighlights();
    }
    const moveKeys = new Set((S.highlights?.move || []).map((t) => `${t.x},${t.y}`));
    const objKeys = new Set((S.objectives || S.scenario?.objectives || []).map((o) => `${o.x},${o.y}`));
    const emptyRooms = [];
    for (const b of (R._buildings || [])) {
      if (!b || b.isOutskirts) continue;
      if (uav2 && b.gx === uav2.x && b.gy === uav2.y) continue;
      if (objKeys.has(`${b.gx},${b.gy}`)) continue;
      const occ = S.units.find((u) => u && u.alive && u.x === b.gx && u.y === b.gy);
      if (occ) continue;
      const fy = R._moveFloorY(b.gx, b.gy, 1);
      if (fy == null) continue;
      const scr = projectScreen(b.wx, fy, b.wz);
      if (!scr || scr.x < 300 || scr.x > 1650 || scr.y < 120 || scr.y > 920) continue;
      emptyRooms.push({ gx: b.gx, gy: b.gy, sx: scr.x, sy: scr.y, inUavRange: moveKeys.has(`${b.gx},${b.gy}`) });
      if (emptyRooms.length >= 6) break;
    }
    return {
      gpu,
      backdropFilterUsed,
      uav2Uid: uav2?.uid ?? null,
      uav2Type: uav2?.typeId ?? null,
      groundUid: groundUnit?.uid ?? null,
      emptyRooms
    };
  });

  // Baseline capture with ground unit selected (no UAV selected)
  await page.evaluate(async (groundUid) => {
    const L = window.__gzLoop;
    if (groundUid != null) {
      L.state.selectedUnitId = groundUid;
      L.state.activeActionMode = 'normal';
      L.state.hoverTile = null;
      L._recomputeHighlights();
      L.ui.invalidateHud6aCache?.();
      L.ui.updateHud(L.state, L.uiState);
    }
    for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
  }, avdSetup.groundUid);
  const pngAvdBase = await page.screenshot();
  const baseScan = await scanGridAndRooms(page, pngAvdBase, avdSetup.emptyRooms);

  // Select UAV-2 (same as cratgrid5) and capture fix2a
  const avdUavTelemetry = await page.evaluate(async (uav2Uid) => {
    const L = window.__gzLoop;
    if (uav2Uid != null) {
      L.state.selectedUnitId = uav2Uid;
      L.state.activeActionMode = 'normal';
      L.state.hoverTile = null;
      L._recomputeHighlights();
      L.ui.invalidateHud6aCache?.();
      L.ui.updateHud(L.state, L.uiState);
    }
    for (let i = 0; i < 8; i++) await new Promise((r) => requestAnimationFrame(r));
    const R = L.renderer.renderer3d;
    return {
      selectedUid: L.state.selectedUnitId,
      moveCount: L.state.highlights?.move?.length || 0,
      uavTel: { ...(R._uavRangeOverlayTelemetry || {}) }
    };
  }, avdSetup.uav2Uid);
  const pngAvdUav = await page.screenshot({
    path: path.join(REFS_DIR, 'fix2a_avdiivka_uav2_no_blue_cutaway_d3d11.png')
  });
  const avdUavScan = await scanGridAndRooms(page, pngAvdUav, avdSetup.emptyRooms);

  const roomLumaDeltas = baseScan.samples.map((b, i) => {
    const a = avdUavScan.samples[i];
    return {
      gx: b.gx,
      gy: b.gy,
      baseLuma: b.luma,
      uavLuma: a.luma,
      deltaLuma: +(Math.abs(a.luma - b.luma)).toFixed(2)
    };
  });
  const avgRoomBaseLuma = baseScan.samples.length
    ? +(baseScan.samples.reduce((s, x) => s + x.luma, 0) / baseScan.samples.length).toFixed(2)
    : 0;
  const avgRoomUavLuma = avdUavScan.samples.length
    ? +(avdUavScan.samples.reduce((s, x) => s + x.luma, 0) / avdUavScan.samples.length).toFixed(2)
    : 0;
  const avgRoomLumaDelta = +(Math.abs(avgRoomUavLuma - avgRoomBaseLuma)).toFixed(2);

  // ═══════════════════════════════════════════════════════════════════════
  // 2) BAKHMUT (Turn 2 with live enemy EW + UAV-1 & UAV-2 + perf/hover budgets)
  // ═══════════════════════════════════════════════════════════════════════
  await page.goto(
    `http://127.0.0.1:${port}/?skipIntro=1&scenario=bakhmut&seed=245&autoTurns=1&maxTurns=20`,
    { waitUntil: 'domcontentloaded', timeout: 60000 }
  );
  await page.waitForFunction(
    () => window.__gzLoop?.inGame && window.__gzLoop?.state?.turn >= 2 && window.__gzLoop?.renderer?.renderer3d?.gl,
    null,
    { timeout: 60000 }
  );
  await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    document.querySelector('#battle-guide-modal:not(.hidden) #bguide-battle-btn')?.click();
    L.renderer.alignCamera3DToFullOverview(S, true);
    // Ensure enemy EW is spotted and its active EW zone is registered so radio-denial ring is live & testable
    const enemyEw = S.units.find((u) => u && u.alive && u.team !== 'player' && (u.typeId === 'ew' || u.typeId === 'rer_station'));
    if (enemyEw) {
      enemyEw.spotted = true;
      enemyEw.ewActive = true;
      if (enemyEw.concealedFor) enemyEw.concealedFor.player = false;
      if (S.fog?.player?.[enemyEw.y]) S.fog.player[enemyEw.y][enemyEw.x] = 0;
      const hasZone = (S.ewZones || []).some((z) => z && z.active !== false && z.team !== 'player' && (z.unitUid === enemyEw.uid || z.unitId === enemyEw.uid));
      if (!hasZone) {
        S.ewZones = S.ewZones || [];
        S.ewZones.push({ unitUid: enemyEw.uid, team: enemyEw.team, x: enemyEw.x, y: enemyEw.y, radius: 4, active: true, turnsLeft: 2 });
      }
    }
    L.renderer.renderer3d._enemyEwDomeSig = '';
    for (let i = 0; i < 12; i++) await new Promise((r) => requestAnimationFrame(r));
  });

  // Select UAV-1 (radio FPV drone) and inspect EW blocking + palette
  const bakhmutUav1 = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    const uav1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv');
    const uav2 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
    if (uav1) {
      S.selectedUnitId = uav1.uid;
      S.activeActionMode = 'normal';
      S.hoverTile = null;
      L._recomputeHighlights();
      // Reveal live enemy EW via satellite scan helper so the red dashed enemy EW ring is visible alongside jammed cells
      const ver = new URL(document.querySelector('script[type=module]').src).search;
      const { revealSector } = await import('/src/view/visibility.js' + ver);
      revealSector(S);
      for (const z of (S.ewZones || [])) {
        if (z && z.active !== false && z.team !== 'player') {
          if (S.fog?.player?.[z.y]) S.fog.player[z.y][z.x] = 0;
          const own = S.units.find((u) => u && (u.uid === z.unitUid || u.id === z.unitId));
          if (own) {
            own.spotted = true;
            own.ambushRevealed = true;
            if (own.concealedFor) own.concealedFor.player = false;
            if (S.fog?.player?.[own.y]) S.fog.player[own.y][own.x] = 0;
          }
        }
      }
      R._enemyEwDomeSig = '';
      L.ui.invalidateHud6aCache?.();
      L.ui.updateHud(S, L.uiState);
    }
    for (let i = 0; i < 8; i++) await new Promise((r) => requestAnimationFrame(r));
    return {
      uav1Uid: uav1?.uid ?? null,
      uav2Uid: uav2?.uid ?? null,
      enemyEwDomeCount: R._lastEnemyEwDomeCount || 0,
      uav1Tel: { ...(R._uavRangeOverlayTelemetry || {}) }
    };
  });
  const pngBakhmutUav1 = await page.screenshot({
    path: path.join(REFS_DIR, 'fix2b_bakhmut_uav1_ew_and_uav2_range_d3d11.png')
  });
  const bakhmutUav1Scan = await scanGridAndRooms(page, pngBakhmutUav1, []);

  // Select UAV-2 (fiber-optic FPV drone) and verify zero blue-cyan pixels + clean perimeter
  const bakhmutUav2 = await page.evaluate(async (uav2Uid) => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    if (uav2Uid != null) {
      S.selectedUnitId = uav2Uid;
      S.activeActionMode = 'normal';
      S.hoverTile = null;
      L._recomputeHighlights();
      L.ui.invalidateHud6aCache?.();
      L.ui.updateHud(S, L.uiState);
    }
    for (let i = 0; i < 8; i++) await new Promise((r) => requestAnimationFrame(r));
    return {
      uav2Tel: { ...(R._uavRangeOverlayTelemetry || {}) }
    };
  }, bakhmutUav1.uav2Uid);
  const pngBakhmutUav2 = await page.screenshot();
  const bakhmutUav2Scan = await scanGridAndRooms(page, pngBakhmutUav2, []);

  // Canonical hover & frame-time budget audit on Bakhmut
  const hoverPerf = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    const gl = R.gl;
    const eye = Array.from(R.camera.eyePos);
    const stat = new Set(
      [...R.cache._map]
        .filter(([k]) => /^(bldg|terrain|prop):/.test(k) && k !== 'terrain:grid')
        .map(([, v]) => v.buf)
    );
    let hoverStaticWrites = 0;
    let hoverEyeDrift = 0;
    const saved = {};
    for (const k of ['bufferData', 'bufferSubData']) {
      saved[k] = gl[k];
      gl[k] = function (...args) {
        if (stat.has(gl.getParameter(gl.ARRAY_BUFFER_BINDING))) hoverStaticWrites++;
        return saved[k].apply(this, args);
      };
    }
    try {
      for (let i = 0; i < 16; i++) {
        R._activeMapPointerHover = true;
        S.hoverTile = { x: 3 + (i % 10), y: 10 + (i % 3) };
        L.renderer.render(S, L.uiState);
        await new Promise(requestAnimationFrame);
        hoverEyeDrift = Math.max(hoverEyeDrift, Math.hypot(...R.camera.eyePos.map((v, j) => v - eye[j])));
      }
    } finally {
      Object.assign(gl, saved);
      S.hoverTile = null;
    }

    // Measure 100 clean frames for p95FrameMs
    const samples = [];
    let last = await new Promise(requestAnimationFrame);
    while (samples.length < 100) {
      const t = await new Promise(requestAnimationFrame);
      samples.push(t - last);
      last = t;
    }
    samples.sort((a, b) => a - b);
    const p95FrameMs = +samples[Math.ceil(0.95 * 100) - 1].toFixed(3);
    return {
      hoverStaticWrites,
      hoverEyeDrift: +hoverEyeDrift.toFixed(6),
      p95FrameMs
    };
  });

  const report = {
    gpu: avdSetup.gpu,
    backdropFilterUsed: avdSetup.backdropFilterUsed,
    avdiivka: {
      uav2Type: avdSetup.uav2Type,
      uavTelemetry: avdUavTelemetry,
      uavOverlayBlueCyanPixels: avdUavScan.uavOverlayBlueCyanPixels,
      blueHits: avdUavScan.blueHits,
      blueGridVertices: avdUavScan.blueGridVertices,
      scannedGridSamples: avdUavScan.scannedGridSamples,
      avgRoomBaseLuma,
      avgRoomUavLuma,
      avgRoomLumaDelta,
      roomLumaDeltas
    },
    bakhmut: {
      uav1: {
        enemyEwDomeCount: bakhmutUav1.enemyEwDomeCount,
        uavTel: bakhmutUav1.uav1Tel,
        uavOverlayBlueCyanPixels: bakhmutUav1Scan.uavOverlayBlueCyanPixels,
        blueGridVertices: bakhmutUav1Scan.blueGridVertices,
        scannedGridSamples: bakhmutUav1Scan.scannedGridSamples
      },
      uav2: {
        uavTel: bakhmutUav2.uav2Tel,
        uavOverlayBlueCyanPixels: bakhmutUav2Scan.uavOverlayBlueCyanPixels,
        blueGridVertices: bakhmutUav2Scan.blueGridVertices,
        scannedGridSamples: bakhmutUav2Scan.scannedGridSamples
      },
      hoverPerf
    },
    consoleErrorsCount: errors.length
  };
  fs.writeFileSync(path.join(REFS_DIR, 'fix2_uav_range_palette_audit_d3d11.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  // ── Strict Assertions ──
  assert.deepEqual(errors, []);
  assert.match(report.gpu, /Direct3D11/i, 'Expected ANGLE D3D11');
  assert.equal(report.backdropFilterUsed, false, 'backdropFilterUsed must be false');

  // Avdiivka UAV-2 assertions
  assert.equal(report.avdiivka.uavOverlayBlueCyanPixels, 0, `Avdiivka UAV-2 blue-cyan pixels=${report.avdiivka.uavOverlayBlueCyanPixels} > 0`);
  assert.equal(report.avdiivka.blueGridVertices, 0, 'Avdiivka UAV-2 grid vertices must have 0 blue-cyan vertices');
  assert.equal(report.avdiivka.uavTelemetry.uavTel.isUavDrone, true, 'Avdiivka UAV-2 must activate UAV overlay mode');
  assert.ok(report.avdiivka.uavTelemetry.uavTel.fillAlpha >= 0.045 && report.avdiivka.uavTelemetry.uavTel.fillAlpha <= 0.065, 'UAV fillAlpha must be in 0.045..0.065');
  assert.ok(report.avdiivka.uavTelemetry.uavTel.uavPerimeterEdges > 0, 'UAV outer perimeter must be drawn');
  assert.ok(report.avdiivka.uavTelemetry.uavTel.uavCutawaySkippedEmptyRooms > 0, 'UAV must skip empty cutaway rooms');
  assert.ok(report.avdiivka.roomLumaDeltas.length > 0, 'Must sample at least 1 empty cutaway room on Avdiivka');
  assert.ok(report.avdiivka.avgRoomLumaDelta <= 4.0, `Cutaway room luma delta=${report.avdiivka.avgRoomLumaDelta} > 4.0`);

  // Bakhmut UAV-1 & UAV-2 assertions
  assert.equal(report.bakhmut.uav1.uavOverlayBlueCyanPixels, 0, `Bakhmut UAV-1 blue-cyan pixels=${report.bakhmut.uav1.uavOverlayBlueCyanPixels} > 0`);
  assert.equal(report.bakhmut.uav1.blueGridVertices, 0, 'Bakhmut UAV-1 grid vertices must have 0 blue-cyan vertices');
  assert.equal(report.bakhmut.uav2.uavOverlayBlueCyanPixels, 0, `Bakhmut UAV-2 blue-cyan pixels=${report.bakhmut.uav2.uavOverlayBlueCyanPixels} > 0`);
  assert.equal(report.bakhmut.uav2.blueGridVertices, 0, 'Bakhmut UAV-2 grid vertices must have 0 blue-cyan vertices');
  assert.ok(report.bakhmut.uav1.enemyEwDomeCount > 0, 'Bakhmut UAV-1 must show live enemy EW dome');
  assert.ok(report.bakhmut.uav1.uavTel.uavJammedCellsHighlighted > 0, 'Bakhmut UAV-1 must show jammed cells under enemy EW');
  assert.ok(report.bakhmut.uav1.uavTel.uavPerimeterEdges > 0, 'Bakhmut UAV-1 outer perimeter must be drawn');
  assert.ok(report.bakhmut.uav2.uavTel.uavPerimeterEdges > 0, 'Bakhmut UAV-2 outer perimeter must be drawn');

  // Hover & frame budgets
  assert.equal(report.bakhmut.hoverPerf.hoverStaticWrites, 0, 'hoverStaticWrites must be 0');
  assert.equal(report.bakhmut.hoverPerf.hoverEyeDrift, 0, 'hoverEyeDrift must be 0');
  assert.ok(report.bakhmut.hoverPerf.p95FrameMs <= 16.8, `p95FrameMs=${report.bakhmut.hoverPerf.p95FrameMs} > 16.8`);

  console.log('[fix2-uav-range-palette-cutaway] PASS');
} finally {
  await browser?.close();
  server.close();
}

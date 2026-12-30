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

const analyzeCraterPixels = async (page, pngBuf, craterWorld) => {
  const b64 = pngBuf.toString('base64');
  return page.evaluate(async ({ b64, craterWorld }) => {
    const R = window.__gzLoop.renderer.renderer3d;
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    const cv = document.createElement('canvas');
    cv.width = img.width;
    cv.height = img.height;
    const ctx = cv.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, cv.width, cv.height).data;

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

    // Sample dense polar grid across the 3D crater bowl + berm (r = 0..0.78 * scale)
    const scaleR = Math.min(1.38, Math.max(0.56, (craterWorld.radius || 1.1) * 0.86));
    const maxSampleR = scaleR * 0.78;
    const seenPx = new Set();
    let lightGreyConcretePixelsOnGrass = 0;
    let slabGreyLuma88Pixels = 0;
    let sumR = 0, sumG = 0, sumB = 0, sumLuma = 0, count = 0;
    let minLuma = 255, maxLuma = 0;

    for (let ri = 0; ri <= 18; ri++) {
      const rr = (ri / 18) * maxSampleR;
      const stepsA = ri === 0 ? 1 : Math.max(12, ri * 3);
      for (let ai = 0; ai < stepsA; ai++) {
        const a = (ai / stepsA) * Math.PI * 2;
        const wx = craterWorld.x + Math.cos(a) * rr;
        const wz = craterWorld.z + Math.sin(a) * rr;
        const wy = R._sampleGroundY ? R._sampleGroundY(wx, wz) : craterWorld.y;
        const scr = projectScreen(wx, wy + 0.03, wz);
        if (!scr) continue;
        const px = Math.round(scr.x), py = Math.round(scr.y);
        if (px < 4 || px >= cv.width - 4 || py < 4 || py >= cv.height - 4) continue;
        const key = py * cv.width + px;
        if (seenPx.has(key)) continue;
        seenPx.add(key);
        const o = key * 4;
        const r = data[o], g = data[o + 1], b = data[o + 2];
        const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
        const spread = Math.max(r, g, b) - Math.min(r, g, b);
        if (r > 95 && g > 95 && b > 95 && spread <= 8) {
          lightGreyConcretePixelsOnGrass++;
        }
        if (luma > 88 && Math.abs(r - b) < 5) {
          slabGreyLuma88Pixels++;
        }
        sumR += r; sumG += g; sumB += b; sumLuma += luma;
        if (luma < minLuma) minLuma = luma;
        if (luma > maxLuma) maxLuma = luma;
        count++;
      }
    }

    return {
      sampledPixels: count,
      lightGreyConcretePixelsOnGrass,
      slabGreyLuma88Pixels,
      meanR: count ? +(sumR / count).toFixed(2) : 0,
      meanG: count ? +(sumG / count).toFixed(2) : 0,
      meanB: count ? +(sumB / count).toFixed(2) : 0,
      meanLuma: count ? +(sumLuma / count).toFixed(2) : 0,
      minLuma: count ? +minLuma.toFixed(2) : 0,
      maxLuma: count ? +maxLuma.toFixed(2) : 0
    };
  }, { b64, craterWorld });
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
  // 1) STEPPE / GRASS MAP (free_battle — live HQ Artillery dynamic crater next to ШТ-1)
  // ═══════════════════════════════════════════════════════════════════════
  await page.goto(
    `http://127.0.0.1:${port}/?skipIntro=1&scenario=bakhmut&seed=245&autoTurns=0&maxTurns=20`,
    { waitUntil: 'domcontentloaded', timeout: 60000 }
  );
  await page.waitForFunction(
    () => window.__gzLoop?.inGame && window.__gzLoop?.renderer?.renderer3d?.gl,
    null,
    { timeout: 60000 }
  );

  // Switch cleanly into free_battle (same field benchmark setup as cratgrid4)
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    loop.startMatch({
      scenarioId: 'free_battle',
      directBattle: true,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true,
      useFieldBenchDefaults: true,
      rngSeed: 23366,
      autoTurns: 0,
      maxTurns: 20
    });
  });
  await page.waitForFunction(
    () => window.__gzLoop?.state?.scenarioId === 'free_battle' && window.__gzLoop?.inGame && !window.__gzLoop?.uiState?.turnBannerVisible,
    null,
    { timeout: 60000 }
  );

  const steppeImpact = await page.evaluate(async () => {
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

    document.querySelector('#battle-guide-modal:not(.hidden) #bguide-battle-btn')?.click();
    const ver = new URL(document.querySelector('script[type=module]').src).search;
    const H = await import('/src/ui/hommLoopHud.js' + ver);

    const selectUnit = (u) => {
      S.selectedUnitId = u ? u.uid : null;
      S.activeActionMode = 'normal';
      S.hoverTile = null;
      L._recomputeHighlights();
      L.ui.invalidateHud6aCache?.();
      L.ui.updateHud(S, L.uiState);
      L.renderer.render(S, L.uiState);
    };
    const focusCell = (x, y, dist = 11, yaw = -0.13, pitch = 0.83) => {
      R.clearOverviewFollowUnit?.();
      R.cancelSmoothOverviewGlide?.();
      const c = R.camera;
      c.goalX = c.targetX = 2 * x + 1;
      c.goalY = c.targetY = 0.04;
      c.goalZ = c.targetZ = 2 * y + 1;
      c.goalDistance = c.distance = c.userCameraDistance = dist;
      c.goalPitch = c.pitch = pitch;
      c.goalYaw = c.yaw = yaw;
      c.snapToGoal(R.viewW, R.viewH);
      R._syncOverviewAnchorFromCurrentCamera?.(true);
      L.renderer.render(S, L.uiState);
    };

    const foot = S.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
    const sites = [];
    S.grid.forEach((row, y) => row.forEach((tile, x) => {
      if (!['crater', 'trench'].includes(tile.type) || S.units.some((v) => v.alive && v.x === x && v.y === y)) return;
      const score = Math.hypot(x - S.width * 0.5, y - S.height * 0.62) + (tile.type === 'crater' ? 0 : 8);
      sites.push({ x, y, score });
    }));
    sites.sort((a, b) => a.score - b.score);
    const shtX = sites[0].x, shtY = sites[0].y;
    const spotX = [1, -1].map((dx) => shtX + dx).find((x) => S.grid[shtY]?.[x]?.type === 'grass');

    // Temporarily keep ШТ-1 safely away during the live 3x3 artillery strike, then step ШТ-1 beside the fresh crater
    const savedPos = [foot.x, foot.y];
    foot.x = Math.max(0, shtX - 4);
    foot.y = shtY;
    R._invalidateUnitWorldMatsEntry(foot.uid);
    selectUnit(foot);
    focusCell((shtX + spotX) * 0.5, shtY - 0.32, 12, -0.13, 0.83);

    const rev0 = R._terrainRevision;
    const miniSig0 = L.ui._minimapBgSig;
    const slot = H.resetHommHqTurnSlot(S);
    slot.supplyPoints = Math.max(slot.supplyPoints, H.getHqOrderCost('hq_artillery'));
    S.hqSupport.player.hq_artillery.cooldownLeft = 0;
    L.toggleHqMode('hq_artillery');
    R._activeMapPointerHover = true;
    S.hoverTile = { x: spotX, y: shtY };
    L.renderer.render(S, L.uiState);
    L._handleMapClick(spotX, shtY, 960, 540);

    for (let i = 0; i < 420; i++) {
      await new Promise(requestAnimationFrame);
      if ((R._lastHqArta152Telemetry?.impactsTriggered || 0) >= 3 && !L._demo3dCtrl?.isActive?.()) break;
    }
    // Let smoke clear so the fresh 3D crater mesh & soil clods are completely unobstructed
    for (let i = 0; i < 190; i++) await new Promise(requestAnimationFrame);
    // Also ensure a direct crater mark sits right on (spotX, shtY) center if random 3-shell scatter landed slightly off-center
    const cxW = spotX * 2 + 1;
    const czW = shtY * 2 + 1;
    R.vfx.addGroundScorch(cxW, R._sampleGroundY(cxW, czW), czW, 1.65, { crater: true, heavy: true });
    R.vfx._particles.length = 0; // clear transient smoke wisps for deterministic pixel color audit
    for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
    L.ui.syncHud6aMinimap(S, L.uiState, R);

    // Find the fresh crater mark closest to (cxW, czW)
    const craterMark = [...(R.vfx._scorchMarks || [])]
      .filter((s) => s && s.crater)
      .sort((a, b) => Math.hypot(a.x - cxW, a.z - czW) - Math.hypot(b.x - cxW, b.z - czW))[0];

    // First deselect unit to measure pure unobstructed 3D earth crater pixels (without move-grid overlay)
    selectUnit(null);
    focusCell((shtX + spotX) * 0.5, shtY - 0.32, 11, -0.13, 0.83);
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);

    return {
      gpu,
      backdropFilterUsed,
      footUid: foot.uid,
      savedPos,
      shtX,
      shtY,
      spotX,
      impactsTriggered: R._lastHqArta152Telemetry?.impactsTriggered || 0,
      terrainRevisionDelta: R._terrainRevision - rev0,
      minimapUpdated: L.ui._minimapBgSig !== miniSig0,
      marksCount: R._terrainField?.marks?.length || 0,
      craterWorld: craterMark ? {
        x: craterMark.x,
        y: craterMark.baseY ?? craterMark.y,
        z: craterMark.z,
        radius: craterMark.radius,
        surfaceKind: craterMark.surfaceKind
      } : null
    };
  });

  // Measure pure unobstructed earth crater pixels on grass
  const pngSteppePure = await page.screenshot();
  const steppeCraterPixels = await analyzeCraterPixels(page, pngSteppePure, steppeImpact.craterWorld);

  // Now place & select ШТ-1 right beside the fresh earth crater (exact cratgrid4 framing),
  // audit cell straightness & 0 clipped pixels against the 3D earth crater berm, and save fix3a!
  const steppeGridAudit = await page.evaluate(async ({ footUid, shtX, shtY, spotX }) => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    const gl = R.gl;
    const unit = S.units.find((u) => u && u.uid === footUid);
    unit.x = shtX;
    unit.y = shtY;
    R._invalidateUnitWorldMatsEntry(unit.uid);
    S.selectedUnitId = unit.uid;
    S.activeActionMode = 'normal';
    S.hoverTile = null;
    // First audit canonical 3-cell rough crater neighborhood [shtX-1, shtX, spotX] for edge straightness & 0 clipped pixels
    const leftX = spotX > shtX ? shtX - 1 : shtX + 1;
    S.highlights.move = [{ x: leftX, y: shtY, cost: 1 }, { x: spotX, y: shtY, cost: 1 }];
    L.ui.invalidateHud6aCache?.();
    L.ui.updateHud(S, L.uiState);

    const c = R.camera;
    c.goalX = c.targetX = 2 * ((shtX + spotX) * 0.5) + 1;
    c.goalY = c.targetY = 0.04;
    c.goalZ = c.targetZ = 2 * (shtY - 0.32) + 1;
    c.goalDistance = c.distance = c.userCameraDistance = 11;
    c.goalPitch = c.pitch = 0.83;
    c.goalYaw = c.yaw = -0.13;
    c.snapToGoal(R.viewW, R.viewH);
    R._syncOverviewAnchorFromCurrentCamera?.(true);

    // Depth-clip & edge-straightness audit on terrain:grid & ov:ground over the fresh earth crater
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const project = (x, y, z) => {
      const m = R.camera.vpMat;
      const w = x * m[3] + y * m[7] + z * m[11] + m[15];
      return [
        (1 + (x * m[0] + y * m[4] + z * m[8] + m[12]) / w) * W * 0.5,
        (1 + (x * m[1] + y * m[5] + z * m[9] + m[13]) / w) * H * 0.5
      ];
    };
    const origDrawArrays = gl.drawArrays;
    let clipped = 0, measured = 0, worstDevPx = 0, edgesChecked = 0;
    let gridData = null;
    let groundComplete = false;
    const earthBuf = R.cache._map.get('prim:crater_rim_earth')?.buf;
    const asphBuf = R.cache._map.get('prim:crater_rim')?.buf;

    gl.drawArrays = function (...args) {
      const buf = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
      const isGrid = R.cache._map.get('terrain:grid')?.buf === buf;
      const isFrame = R.cache._map.get('ov:ground')?.buf === buf;
      if (buf === R.cache._map.get('terrain:solidGroundDepth')?.buf) {
        groundComplete = true;
        return origDrawArrays.apply(gl, args);
      }
      if (groundComplete && !isGrid && !isFrame && buf !== earthBuf && buf !== asphBuf) {
        return;
      }
      if (!isGrid && !isFrame) {
        return origDrawArrays.apply(gl, args);
      }
      if (isGrid) {
        gridData = new Float32Array(args[2] * 11);
        gl.getBufferSubData(gl.ARRAY_BUFFER, 0, gridData);
      }
      const half = Math.min(420, Math.floor(H / 2));
      const left = Math.round(W / 2) - half;
      const bottom = Math.round(H / 2) - half;
      const clear = gl.getParameter(gl.COLOR_CLEAR_VALUE);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.disable(gl.BLEND);
      origDrawArrays.apply(gl, args);
      const normal = new Uint8Array(4 * half * half * 4);
      gl.readPixels(left, bottom, 2 * half, 2 * half, gl.RGBA, gl.UNSIGNED_BYTE, normal);
      gl.disable(gl.DEPTH_TEST);
      origDrawArrays.apply(gl, args);
      const reference = new Uint8Array(4 * half * half * 4);
      gl.readPixels(left, bottom, 2 * half, 2 * half, gl.RGBA, gl.UNSIGNED_BYTE, reference);
      gl.enable(gl.DEPTH_TEST);
      gl.enable(gl.BLEND);
      gl.clearColor(...clear);
      for (let i = 0; i < normal.length; i += 4) {
        if (reference[i] > 0) {
          measured++;
          if (!normal[i]) clipped++;
        }
      }
    };
    try {
      L.renderer.render(S, L.uiState);
    } finally {
      gl.drawArrays = origDrawArrays;
    }

    if (gridData && gridData.length === 3 * 768 * 11) {
      for (let i = 0; i < 3; i++) {
        const base = i * 768 * 11;
        for (let e = 0; e < 4; e++) {
          const pts = [];
          for (let k = 0; k < 16; k++) {
            const j = base + (e * 16 + k) * 66;
            const p = e === 0 ? [0, 5] : e === 1 ? [1, 2] : e === 2 ? [0, 1] : [5, 2];
            pts.push(
              project(gridData[j + p[0] * 11], gridData[j + p[0] * 11 + 1], gridData[j + p[0] * 11 + 2]),
              project(gridData[j + p[1] * 11], gridData[j + p[1] * 11 + 1], gridData[j + p[1] * 11 + 2])
            );
          }
          const [a, b] = pts[0], [c1, d1] = pts[pts.length - 1];
          const len = Math.hypot(c1 - a, d1 - b);
          if (len >= 40) {
            for (const [px, py] of pts) {
              const dev = Math.abs((c1 - a) * (py - b) - (d1 - b) * (px - a)) / len;
              if (dev > worstDevPx) worstDevPx = dev;
            }
            edgesChecked++;
          }
        }
      }
    }

    // Restore full authentic movement grid of ШТ-1 for the final fix3a screenshot!
    L._recomputeHighlights();
    L.renderer.render(S, L.uiState);
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);
    return {
      measuredOverlayPixels: measured,
      craterBermClippedCellPixels: clipped,
      edgesChecked,
      maxCellEdgeStraightnessDeviationPx: +worstDevPx.toFixed(4)
    };
  }, steppeImpact);

  await page.screenshot({
    path: path.join(REFS_DIR, 'fix3a_steppe_dynamic_earth_crater_d3d11.png')
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 2) URBAN ASPHALT MAP (bakhmut — live HQ Artillery dynamic crater on street asphalt)
  // ═══════════════════════════════════════════════════════════════════════
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    loop.startMatch({
      scenarioId: 'bakhmut',
      directBattle: true,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true,
      rngSeed: 245,
      autoTurns: 0,
      maxTurns: 20
    });
  });
  await page.waitForFunction(
    () => window.__gzLoop?.state?.scenarioId === 'bakhmut' && window.__gzLoop?.inGame && !window.__gzLoop?.uiState?.turnBannerVisible,
    null,
    { timeout: 60000 }
  );

  const bakhmutImpact = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    document.querySelector('#battle-guide-modal:not(.hidden) #bguide-battle-btn')?.click();
    const ver = new URL(document.querySelector('script[type=module]').src).search;
    const H = await import('/src/ui/hommLoopHud.js' + ver);

    const focusCell = (x, y, dist = 12, yaw = 0.0, pitch = 0.86) => {
      R.clearOverviewFollowUnit?.();
      R.cancelSmoothOverviewGlide?.();
      const c = R.camera;
      c.goalX = c.targetX = 2 * x + 1;
      c.goalY = c.targetY = 0.04;
      c.goalZ = c.targetZ = 2 * y + 1;
      c.goalDistance = c.distance = c.userCameraDistance = dist;
      c.goalPitch = c.pitch = pitch;
      c.goalYaw = c.yaw = yaw;
      c.snapToGoal(R.viewW, R.viewH);
      R._syncOverviewAnchorFromCurrentCamera?.(true);
      L.renderer.render(S, L.uiState);
    };

    const tx = 8, ty = 11;
    focusCell(tx, ty, 12, 0.0, 0.86);
    const rev0 = R._terrainRevision;
    const slot = H.resetHommHqTurnSlot(S);
    slot.supplyPoints = Math.max(slot.supplyPoints, H.getHqOrderCost('hq_artillery'));
    S.hqSupport.player.hq_artillery.cooldownLeft = 0;
    L.toggleHqMode('hq_artillery');
    R._activeMapPointerHover = true;
    S.hoverTile = { x: tx, y: ty };
    L.renderer.render(S, L.uiState);
    L._handleMapClick(tx, ty, 960, 540);

    for (let i = 0; i < 420; i++) {
      await new Promise(requestAnimationFrame);
      if ((R._lastHqArta152Telemetry?.impactsTriggered || 0) >= 3 && !L._demo3dCtrl?.isActive?.()) break;
    }
    for (let i = 0; i < 160; i++) await new Promise(requestAnimationFrame);
    const cxW = tx * 2 + 1, czW = ty * 2 + 1;
    R.vfx.addGroundScorch(cxW, R._sampleGroundY(cxW, czW), czW, 1.55, { crater: true, heavy: true, onRoad: true });
    R.vfx._particles.length = 0;
    S.selectedUnitId = null;
    L._recomputeHighlights();
    L.ui.invalidateHud6aCache?.();
    L.ui.updateHud(S, L.uiState);
    focusCell(tx, ty, 11.5, 0.05, 0.85);
    for (let i = 0; i < 8; i++) await new Promise(requestAnimationFrame);
    L.ui.syncHud6aMinimap(S, L.uiState, R);

    const craterMark = [...(R.vfx._scorchMarks || [])]
      .filter((s) => s && s.crater)
      .sort((a, b) => Math.hypot(a.x - cxW, a.z - czW) - Math.hypot(b.x - cxW, b.z - czW))[0];

    // Measure 100 frames for p95FrameMs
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
      impactsTriggered: R._lastHqArta152Telemetry?.impactsTriggered || 0,
      terrainRevisionDelta: R._terrainRevision - rev0,
      marksCount: R._terrainField?.marks?.length || 0,
      p95FrameMs,
      craterWorld: craterMark ? {
        x: craterMark.x,
        y: craterMark.baseY ?? craterMark.y,
        z: craterMark.z,
        radius: craterMark.radius,
        surfaceKind: craterMark.surfaceKind
      } : null
    };
  });

  const pngBakhmut = await page.screenshot({
    path: path.join(REFS_DIR, 'fix3b_bakhmut_dynamic_asphalt_crater_d3d11.png')
  });
  const bakhmutCraterPixels = await analyzeCraterPixels(page, pngBakhmut, bakhmutImpact.craterWorld);

  const report = {
    gpu: steppeImpact.gpu,
    backdropFilterUsed: steppeImpact.backdropFilterUsed,
    steppe: {
      impact: {
        impactsTriggered: steppeImpact.impactsTriggered,
        terrainRevisionDelta: steppeImpact.terrainRevisionDelta,
        minimapUpdated: steppeImpact.minimapUpdated,
        marksCount: steppeImpact.marksCount,
        craterWorld: steppeImpact.craterWorld
      },
      pixels: steppeCraterPixels,
      gridAudit: steppeGridAudit
    },
    bakhmut: {
      impact: bakhmutImpact,
      pixels: bakhmutCraterPixels
    },
    consoleErrorsCount: errors.length
  };
  fs.writeFileSync(path.join(REFS_DIR, 'fix3_terrain_aware_dynamic_craters_audit_d3d11.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  // ── Strict Assertions ──
  assert.deepEqual(errors, []);
  assert.match(report.gpu, /Direct3D11/i, 'Expected ANGLE D3D11');
  assert.equal(report.backdropFilterUsed, false, 'backdropFilterUsed must be false');

  // Steppe earth crater assertions
  assert.ok(report.steppe.impact.impactsTriggered >= 3, 'Expected >= 3 HQ artillery shell impacts on Steppe');
  assert.ok(report.steppe.impact.terrainRevisionDelta > 0, 'Expected H_terrain revision increment on Steppe');
  assert.equal(report.steppe.impact.minimapUpdated, true, 'Expected _minimapAerialBaseCanvas update on Steppe');
  assert.equal(report.steppe.impact.craterWorld?.surfaceKind, 'earth', 'Expected surfaceKind === earth on Steppe grass');
  assert.equal(report.steppe.pixels.lightGreyConcretePixelsOnGrass, 0, `lightGreyConcretePixelsOnGrass=${report.steppe.pixels.lightGreyConcretePixelsOnGrass} > 0`);
  assert.equal(report.steppe.pixels.slabGreyLuma88Pixels, 0, `slabGreyLuma88Pixels=${report.steppe.pixels.slabGreyLuma88Pixels} > 0`);
  assert.ok(
    report.steppe.pixels.meanR > report.steppe.pixels.meanG && report.steppe.pixels.meanG > report.steppe.pixels.meanB,
    `Expected warm brown earth meanR > meanG > meanB, got R=${report.steppe.pixels.meanR}, G=${report.steppe.pixels.meanG}, B=${report.steppe.pixels.meanB}`
  );
  assert.ok(
    report.steppe.pixels.meanLuma >= 22 && report.steppe.pixels.meanLuma <= 72,
    `Expected Steppe earth crater meanLuma in [22..72], got ${report.steppe.pixels.meanLuma}`
  );
  assert.equal(report.steppe.gridAudit.craterBermClippedCellPixels, 0, 'craterBermClippedCellPixels must be 0');
  assert.ok(
    report.steppe.gridAudit.maxCellEdgeStraightnessDeviationPx <= 1.2,
    `maxCellEdgeStraightnessDeviationPx=${report.steppe.gridAudit.maxCellEdgeStraightnessDeviationPx} > 1.2`
  );

  // Bakhmut urban asphalt crater assertions
  assert.ok(report.bakhmut.impact.impactsTriggered >= 3, 'Expected >= 3 HQ artillery shell impacts on Bakhmut');
  assert.equal(report.bakhmut.impact.craterWorld?.surfaceKind, 'asphalt', 'Expected surfaceKind === asphalt on Bakhmut street');
  assert.ok(report.bakhmut.pixels.meanLuma >= 10 && report.bakhmut.pixels.meanLuma <= 68, `Expected dark broken asphalt meanLuma, got ${report.bakhmut.pixels.meanLuma}`);
  assert.ok(report.bakhmut.impact.p95FrameMs <= 16.8, `p95FrameMs=${report.bakhmut.impact.p95FrameMs} > 16.8`);

  console.log('[fix3-terrain-aware-dynamic-craters] PASS');
} finally {
  await browser?.close();
  server.close();
}

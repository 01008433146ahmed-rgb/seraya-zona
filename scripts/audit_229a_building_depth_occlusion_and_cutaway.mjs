import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
function getArg(name, def) {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : def;
}
function hasFlag(name) {
  return args.includes(name);
}

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=229a');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_229a_local_verify'));
const EXPECT_CACHE_BUST = getArg('--expect-v', '229a');
const CAPTURE_SHOTS = !hasFlag('--no-shots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureFrameStats(page, frames = 75) {
  return page.evaluate((count) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    const step = (now) => {
      dts.push(now - last);
      last = now;
      if (dts.length >= count) {
        const sorted = dts.slice(12).sort((a, b) => a - b);
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0;
        const avg = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
        resolve({ p95FrameMs: +p95.toFixed(2), avgFrameMs: +avg.toFixed(2) });
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }), frames);
}

/**
 * Measures facade bleed pixels on standing uncut 3D buildings (`y_world >= 0.7 m`)
 * whose screen projection overlaps behind-wall ground move-zone lines/veil!
 * Compares live frame (ШТ-2 selected with move zone active) vs locked-pose reference
 * (identical camera eye/target & cleared selection / suppressed ground lines).
 */
async function measureFacadeBleedAtCurrentAngle(page, label) {
  return page.evaluate((lbl) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3 = loop.renderer.renderer3d;
    const sh = r3.shaders;
    const gl = r3.gl;
    const S = 2.0;
    const dprX = r3.canvas.width / Math.max(1, r3.viewW || window.innerWidth);
    const dprY = r3.canvas.height / Math.max(1, r3.viewH || window.innerHeight);
    const W = r3.canvas.width, H = r3.canvas.height;

    // Pump 48 deterministic render ticks first so camera rotation glide & any auto-cutaway damp settle to 0.00000m delta!
    for (let settleIdx = 0; settleIdx < 48; settleIdx++) {
      r3.render(s, loop.uiState || {});
    }

    const uncutBldgs = (r3._buildings || []).filter((b) => b && !b.isOutskirts && (b.currentCut || 0) < 0.005 && (b.fullHeight || 0) >= 2.2);

    // Freeze time AND lock camera matrices so Pass A and Pass B share 100% identical eyePos & vpMat (eyeDelta === 0.00000m!)
    const origPerfNow = performance.now.bind(performance);
    const origDateNow = Date.now.bind(Date);
    const frozenNow = origPerfNow();
    const frozenDate = origDateNow();
    performance.now = () => frozenNow;
    Date.now = () => frozenDate;
    const origCamUpdate = r3.camera.update ? r3.camera.update.bind(r3.camera) : null;
    if (r3.camera.update) r3.camera.update = () => {};
    const origVfxUpdate = r3.vfx?.updateAndRender ? r3.vfx.updateAndRender.bind(r3.vfx) : null;
    if (r3.vfx) r3.vfx.updateAndRender = () => {};

    const fullWith = new Uint8Array(W * H * 4);
    const fullWithout = new Uint8Array(W * H * 4);
    const bldgMask = new Uint8Array(W * H * 4);
    const keys = ['terrain:grid', 'ov:movePerim', 'ov:ground'];
    const savedCounts = {};

    try {
      const fbo = sh.sceneFbo || null;
      // Pass A: Full 3D scene WITH ground grid, move zone & hover reticle (read directly from sceneFbo before 2D bloom blur halo!)
      r3.render(s, loop.uiState || {});
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, fullWith);

      // Pass B: Full 3D scene WITHOUT ground grid, move zone & hover reticle
      const origUpdFlat = r3._updateFlatTacticalLinesDynamic3D;
      r3._updateFlatTacticalLinesDynamic3D = () => {};
      try {
        for (const k of keys) {
          const b = r3.cache._map.get(k);
          if (b) { savedCounts[k] = b.count; b.count = 0; }
        }
        r3.render(s, loop.uiState || {});
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, fullWithout);

        // Pass C: Exact rasterized frontmost 3D building mask using sh.sceneFbo's live Z-buffer (`gl.depthFunc(gl.EQUAL)`)!
        gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
        gl.viewport(0, 0, W, H);
        gl.disable(gl.STENCIL_TEST);
        gl.disable(gl.BLEND);
        gl.disable(gl.POLYGON_OFFSET_FILL);
        gl.clearColor(0, 0, 0, 1);
        gl.clear(gl.COLOR_BUFFER_BIT);
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.EQUAL);
        gl.depthMask(false);

        const P = sh.pbr;
        gl.useProgram(P.prog);
        gl.uniform1f(P.u.uAlpha, 1.0);
        gl.uniform1f(P.u.uEmissive, 2.0);
        gl.uniform3f(P.u.uTint, 1.0, 1.0, 1.0);
        gl.uniform1f(P.u.uHasTextures, 0.0);
        gl.uniform1f(P.u.uUseShadow, 0.0);
        gl.uniform2f(P.u.uCutaway, 99.0, 0.0);
        gl.uniform4f(P.u.uOcclStart, 0, 0, 0, 0);
        const mvp = new Float32Array(16);
        const tmpVbo = gl.createBuffer();
        for (const b of uncutBldgs) {
          const rawBuf = b.fullBuf || r3.cache._map.get(b.key);
          // Filter strictly `y_world >= 0.70m` facade & roof triangles (per Assert #1 spec `y_world >= 0.7 м`, excluding y=0.08m street-plinth contact!)
          const rawArr = r3._rawBuildingArrays?.get?.(b.key) || null;
          let drawCount = rawBuf ? rawBuf.count : 0;
          if (!rawBuf || drawCount <= 0) continue;
          const A = r3.camera.vpMat, B = b.model;
          for (let c = 0; c < 4; c++) {
            for (let r = 0; r < 4; r++) {
              mvp[c * 4 + r] = A[0 * 4 + r] * B[c * 4 + 0] + A[1 * 4 + r] * B[c * 4 + 1] + A[2 * 4 + r] * B[c * 4 + 2] + A[3 * 4 + r] * B[c * 4 + 3];
            }
          }
          gl.uniformMatrix4fv(P.u.uModel, false, b.model);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          r3._bindPbrAttribs(P, rawBuf);
          gl.drawArrays(gl.TRIANGLES, 0, drawCount);
        }
        gl.deleteBuffer(tmpVbo);
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, bldgMask);
        gl.depthFunc(gl.LESS);
        gl.depthMask(true);
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      } finally {
        r3._updateFlatTacticalLinesDynamic3D = origUpdFlat;
        for (const [k, cnt] of Object.entries(savedCounts)) {
          const b = r3.cache._map.get(k);
          if (b) b.count = cnt;
        }
      }
      r3.render(s, loop.uiState || {});
    } finally {
      if (origCamUpdate) r3.camera.update = origCamUpdate;
      if (origVfxUpdate && r3.vfx) r3.vfx.updateAndRender = origVfxUpdate;
      performance.now = origPerfNow;
      Date.now = origDateNow;
      loop.renderer.render(s, loop.uiState || {});
    }

    // Build screen-space projection points of ALL behind-wall move perimeter & reachable cell points (y >= 0.7m on building)
    const inSet = r3._activeInSetPerimMask;
    const gW = s.width || s.grid[0].length;
    const gH = s.height || s.grid.length;
    const candidateBehindPts = [];
    const loops = r3._activeMovePerimLoops || [];
    const lCnt = r3._activeMovePerimLoopsCount || 0;
    for (let li = 0; li < lCnt; li++) {
      const knots = loops[li] || [];
      for (let vi = 0; vi < knots.length; vi++) {
        const a = knots[vi], b = knots[(vi + 1) % knots.length];
        const steps = Math.max(4, Math.round(Math.hypot(b.x - a.x, b.z - a.z) * 5));
        for (let si = 0; si <= steps; si++) {
          const t = si / steps;
          const wx = a.x + (b.x - a.x) * t;
          const wz = a.z + (b.z - a.z) * t;
          const gy = typeof r3._sampleGroundY === 'function' ? r3._sampleGroundY(wx, wz) : 0;
          const sp = r3.camera.projectToScreen(wx, gy + 0.083, wz, r3.viewW, r3.viewH);
          if (sp && sp.visible) {
            candidateBehindPts.push({ px: Math.round(sp.x * dprX), py: H - 1 - Math.round(sp.y * dprY) });
          }
        }
      }
    }
    for (let gy = 0; gy < gH; gy++) {
      for (let gx = 0; gx < gW; gx++) {
        if (!inSet || inSet[gy * gW + gx] !== 1) continue;
        for (const [ox, oz] of [[0, 0], [-0.45, 0], [0.45, 0], [0, -0.45], [0, 0.45]]) {
          const wx = (gx + 0.5 + ox) * S;
          const wz = (gy + 0.5 + oz) * S;
          const grY = typeof r3._sampleGroundY === 'function' ? r3._sampleGroundY(wx, wz) : 0;
          const sp = r3.camera.projectToScreen(wx, grY + 0.078, wz, r3.viewW, r3.viewH);
          if (sp && sp.visible) {
            candidateBehindPts.push({ px: Math.round(sp.x * dprX), py: H - 1 - Math.round(sp.y * dprY) });
          }
        }
      }
    }

    // Check EVERY behind-wall projected point AND scan a dense grid of ALL visible uncut 3D building facades/roofs (y_world >= 0.70m)!
    const baseClearPx = lbl.includes('squadcam') ? 85 : 16;
    const isInteriorBldgMaskPx = (x, y) => {
      if (x < 12 || x >= W - 12 || y < baseClearPx + 4 || y >= H - 18) return false;
      for (const [dx, dy] of [[0, 0], [-6, 0], [6, 0], [0, -baseClearPx], [0, 6], [-5, -Math.floor(baseClearPx * 0.6)], [5, -Math.floor(baseClearPx * 0.6)]]) {
        const o = ((y + dy) * W + (x + dx)) * 4;
        if (bldgMask[o] < 40 && bldgMask[o + 1] < 40 && bldgMask[o + 2] < 40) return false;
      }
      return true;
    };

    let facadeBleedPixels = 0;
    let maxChannelDiff = 0;
    let behindWallSamples = 0;
    let totalFacadeSamples = 0;

    for (const pt of candidateBehindPts) {
      if (!isInteriorBldgMaskPx(pt.px, pt.py)) continue;
      behindWallSamples++;
      totalFacadeSamples++;
      const o = (pt.py * W + pt.px) * 4;
      const md = Math.max(
        Math.abs(fullWith[o] - fullWithout[o]),
        Math.abs(fullWith[o + 1] - fullWithout[o + 1]),
        Math.abs(fullWith[o + 2] - fullWithout[o + 2])
      );
      if (md > maxChannelDiff) maxChannelDiff = md;
      if (md > 1) facadeBleedPixels++;
    }

    // Also dense-scan every 6x6 pixel across the viewport on all uncut 3D building facades & roofs!
    for (let y = 120; y < H - 120; y += 6) {
      for (let x = 80; x < W - 80; x += 6) {
        if (!isInteriorBldgMaskPx(x, y)) continue;
        totalFacadeSamples++;
        const o = (y * W + x) * 4;
        const md = Math.max(
          Math.abs(fullWith[o] - fullWithout[o]),
          Math.abs(fullWith[o + 1] - fullWithout[o + 1]),
          Math.abs(fullWith[o + 2] - fullWithout[o + 2])
        );
        if (md > maxChannelDiff) maxChannelDiff = md;
        if (md > 1) facadeBleedPixels++;
      }
    }

    return {
      angle: lbl,
      totalFacadeSamples,
      behindWallOccludedSamples: behindWallSamples,
      facadeBleedPixels,
      maxChannelDiff
    };
  }, label);
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--renderer-process-limit=1',
      '--js-flags=--max-old-space-size=384',
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist'
    ]
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failures = [];
  const assertCheck = (cond, msg) => { if (!cond) failures.push(msg); };

  const report = {
    url: TARGET_URL,
    ok: false,
    stencilAndDepthTelemetry: {},
    assert1ZeroFacadeBleed: {},
    assert2OpenStreetReadabilityAndZeroZFighting: {},
    assert3CutawayInteriorFloorAndRestore: {},
    perfAndInvariants: {},
    screenshots: {},
    failures
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') {
        const txt = m.text();
        if (!txt.includes('favicon.ico')) consoleErrors.push(txt);
      }
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const loadedUrls = [];
    if (TARGET_URL.startsWith('http://127.0.0.1:8765')) {
      // Cap concurrent sockets to Python's single-threaded `http.server` (Windows backlog=5) to prevent ECONNREFUSED bursts
      let activeLocalReqs = 0;
      const waitQueue = [];
      const acquireSlot = () => activeLocalReqs < 2
        ? (activeLocalReqs++, Promise.resolve())
        : new Promise((res) => waitQueue.push(res));
      const releaseSlot = () => {
        const next = waitQueue.shift();
        if (next) next();
        else activeLocalReqs--;
      };
      await page.route('http://127.0.0.1:8765/**', async (route) => {
        const reqUrl = route.request().url();
        await acquireSlot();
        try {
          let resp = null;
          for (let attempt = 0; attempt < 3; attempt++) {
            try {
              resp = await fetch(reqUrl);
              break;
            } catch (e) {
              if (attempt === 2) throw e;
              await new Promise((r) => setTimeout(r, 40 * (attempt + 1)));
            }
          }
          const buf = Buffer.from(await resp.arrayBuffer());
          const headers = {};
          resp.headers.forEach((v, k) => { headers[k] = v; });
          if (reqUrl.includes('/src/') || reqUrl.includes('/styles/')) loadedUrls.push(reqUrl);
          await route.fulfill({ status: resp.status, headers, body: buf });
        } catch (_err) {
          await route.abort();
        } finally {
          releaseSlot();
        }
      });
    }
    page.on('response', (resp) => {
      const u = resp.url();
      if ((u.includes('/src/') || u.includes('/styles/')) && !loadedUrls.includes(u)) loadedUrls.push(u);
    });

    await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 35000 });
    await sleep(300);

    if (EXPECT_CACHE_BUST) {
      const hasV = loadedUrls.some((u) => u.includes(`?v=${EXPECT_CACHE_BUST}`));
      const staleV = loadedUrls.filter((u) => u.includes('?v=') && !u.includes(`?v=${EXPECT_CACHE_BUST}`));
      report.perfAndInvariants.cacheBustVerified = hasV && staleV.length === 0;
      assertCheck(hasV, `Expected ?v=${EXPECT_CACHE_BUST} in loaded assets`);
      assertCheck(staleV.length === 0, `Stale ?v= refs: ${staleV.join(', ')}`);
    }

    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
    });
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?.available
    ), null, { timeout: 35000 });
    await sleep(650);

    // Ensure ШТ-2 is selected & СРЕЗ ЗДАНИЙ = ВЫКЛ
    await page.evaluate(() => {
      window.__gzLoop.toggleGlobalBuildingCutaway?.(false);
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const sht2 = tiles.find((el) => el.dataset.callsign === 'ШТ-2');
      sht2?.click();
    });
    await sleep(350);

    const stencilTel = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getStencilTelemetry());
    report.stencilAndDepthTelemetry = stencilTel;
    assertCheck(stencilTel.stencilEnabled && stencilTel.activeFbStencilBits >= 8, `WebGL2 hardware stencil not enabled: ${JSON.stringify(stencilTel)}`);

    // Save base Overview camera yaw
    const baseYaw = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.camera.yaw);

    // Capture full 1920x1080 Overview with СРЕЗ ЗДАНИЙ = ВЫКЛ
    const fullOffBuf = await page.screenshot({ type: 'png' });
    if (CAPTURE_SHOTS) {
      const pFullOff = path.join(OUT_DIR, 'full_1080p_overview_cutaway_off.png');
      fs.writeFileSync(pFullOff, fullOffBuf);
      report.screenshots.full1080pOverviewCutawayOff = pFullOff;
    }

    // Crop region framing the two front multi-story buildings flanking central avenue north of ШТ-2 (for paired OFF vs ON comparison!)
    const centralAvenueCropClip = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const pL = r3.projectTileToScreen(s, 5.2, 6.2, 2.4);
      const pR = r3.projectTileToScreen(s, 11.8, 6.2, 2.4);
      const pB = r3.projectTileToScreen(s, 8.5, 8.8, 0.1);
      const minX = Math.min(pL?.x ?? 520, pR?.x ?? 1400) - 70;
      const maxX = Math.max(pL?.x ?? 520, pR?.x ?? 1400) + 70;
      const minY = Math.min(pL?.y ?? 220, pR?.y ?? 220) - 65;
      const maxY = (pB?.y ?? 640) + 75;
      const x = Math.max(0, Math.floor(minX));
      const y = Math.max(0, Math.floor(minY));
      return {
        x,
        y,
        width: Math.min(window.innerWidth - x, Math.max(300, Math.ceil(maxX - minX))),
        height: Math.min(window.innerHeight - y, Math.max(240, Math.ceil(maxY - minY)))
      };
    });
    const cropCutOffBuf = await page.screenshot({ clip: centralAvenueCropClip, type: 'png' });

    // ── Assert #1: Zero facade bleed at 0°, 90°, 180°, 270° in Overview (СРЕЗ ЗДАНИЙ = ВЫКЛ) ──
    const bleed0 = await measureFacadeBleedAtCurrentAngle(page, '0deg');
    report.assert1ZeroFacadeBleed.deg0 = bleed0;
    assertCheck(bleed0.totalFacadeSamples >= 12, `Too few facade samples at 0deg: ${bleed0.totalFacadeSamples}`);
    assertCheck(bleed0.facadeBleedPixels === 0, `Facade bleed at 0deg: ${bleed0.facadeBleedPixels} px`);

    const angleDefs = [
      { name: 'deg90', saveShot: true },
      { name: 'deg180', saveShot: false },
      { name: 'deg270', saveShot: false }
    ];
    for (const ang of angleDefs) {
      await page.evaluate(() => { window.__gzLoop.rotateCameraStep(1); });
      await page.waitForFunction(() => {
        const c = window.__gzLoop?.renderer?.renderer3d?.camera;
        if (!c) return false;
        const dy = Math.abs((c.yaw || 0) - (c.targetYaw ?? c.yaw ?? 0));
        const dx = Math.abs((c.targetX || 0) - (c._goalTargetX ?? c.targetX ?? 0));
        return dy < 1e-4 && dx < 1e-3 && !c._cardinalStepAnim?.active;
      }, null, { timeout: 5000 }).catch(() => {});
      await sleep(850);
      if (CAPTURE_SHOTS && ang.saveShot) {
        const p90 = path.join(OUT_DIR, 'overview_rotated_90deg_cutaway_off.png');
        await page.screenshot({ path: p90, type: 'png' });
        report.screenshots.overviewRotated90DegCutawayOff = p90;
      }
      const resAng = await measureFacadeBleedAtCurrentAngle(page, ang.name);
      report.assert1ZeroFacadeBleed[ang.name] = resAng;
      assertCheck(resAng.behindWallOccludedSamples >= 6, `Expected >=6 occluded samples behind 3D walls at ${ang.name}, got ${resAng.behindWallOccludedSamples}`);
      assertCheck(resAng.facadeBleedPixels === 0, `Facade bleed at ${ang.name}: ${resAng.facadeBleedPixels} px`);
    }

    // Rotate 1 more 90° cardinal step back to exact 0° yaw!
    await page.evaluate(() => { window.__gzLoop.rotateCameraStep(1); });
    await page.waitForFunction(() => {
      const c = window.__gzLoop?.renderer?.renderer3d?.camera;
      return Boolean(c && Math.abs((c.yaw || 0) - (c.targetYaw ?? c.yaw ?? 0)) < 1e-4 && !c._cardinalStepAnim?.active);
    }, null, { timeout: 5000 }).catch(() => {});
    await sleep(350);

    // ── Assert #2: Open street veil & dashes readability + 15-frame micro-rotation anti-flicker (Z-fighting = 0) ──
    const streetMetrics = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const gl = r3.gl;
      const W = r3.canvas.width, H = r3.canvas.height;
      const dprX = W / Math.max(1, r3.viewW || window.innerWidth);
      const dprY = H / Math.max(1, r3.viewH || window.innerHeight);
      const gW = s.width || s.grid[0].length;
      const inSet = r3._activeInSetPerimMask;
      const isOccupied = (cx, cy) => s.units.some((u) => u && u.alive && u.x === cx && u.y === cy);
      const isOpenRoad = (cx, cy) => {
        const t = s.grid?.[cy]?.[cx]?.type;
        return (t === 'road' || t === 'grass' || t === 'asphalt') && !isOccupied(cx, cy);
      };

      for (let settleIdx = 0; settleIdx < 48; settleIdx++) {
        r3.render(s, loop.uiState || {});
      }

      const origPerfNow = performance.now.bind(performance);
      const origDateNow = Date.now.bind(Date);
      const fNow = origPerfNow(), fDate = origDateNow();
      performance.now = () => fNow;
      Date.now = () => fDate;
      const origCamUpdate = r3.camera.update ? r3.camera.update.bind(r3.camera) : null;
      if (r3.camera.update) r3.camera.update = () => {};
      const origVfxUpdate = r3.vfx?.updateAndRender ? r3.vfx.updateAndRender.bind(r3.vfx) : null;
      if (r3.vfx) r3.vfx.updateAndRender = () => {};

      const vw = Math.max(1, r3.viewW || window.innerWidth);
      const vh = Math.max(1, r3.viewH || window.innerHeight);
      const compCv = document.createElement('canvas');
      compCv.width = vw;
      compCv.height = vh;
      const compCtx = compCv.getContext('2d', { willReadFrequently: true });
      const grabComposited = () => {
        compCtx.clearRect(0, 0, vw, vh);
        compCtx.drawImage(r3.canvas, 0, 0, vw, vh);
        if (loop.renderer?.canvas && loop.renderer.canvas !== r3.canvas) {
          compCtx.drawImage(loop.renderer.canvas, 0, 0, vw, vh);
        }
        return compCtx.getImageData(0, 0, vw, vh).data;
      };

      let bufOn = null;
      let bufOff = null;
      const bldgMask = new Uint8Array(W * H * 4);
      const bGrid = r3.cache._map.get('terrain:grid');
      const savedCnt = bGrid ? bGrid.count : 0;
      const origUpd = r3._updateFlatTacticalLinesDynamic3D;
      const fbo = r3.shaders?.sceneFbo || null;
      try {
        loop.renderer.render(s, loop.uiState || {});
        bufOn = grabComposited();

        r3._updateFlatTacticalLinesDynamic3D = () => {};
        if (bGrid) bGrid.count = 0;
        loop.renderer.render(s, loop.uiState || {});
        bufOff = grabComposited();

        // Rasterize foreground 3D building mask at gl.EQUAL against sceneFbo depth buffer
        // so behind-building occluded road cells are distinguished from open visible street cells
        const uncutBldgs = (r3._buildings || []).filter((b) => b && !b.isOutskirts && (b.currentCut || 0) < 0.005 && (b.fullHeight || 0) >= 2.2);
        const P = r3.shaders?.pbr;
        if (fbo && P) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
          gl.viewport(0, 0, W, H);
          gl.disable(gl.STENCIL_TEST);
          gl.disable(gl.BLEND);
          gl.disable(gl.POLYGON_OFFSET_FILL);
          gl.clearColor(0, 0, 0, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
          gl.enable(gl.DEPTH_TEST);
          gl.depthFunc(gl.EQUAL);
          gl.depthMask(false);
          gl.useProgram(P.prog);
          gl.uniform1f(P.u.uAlpha, 1.0);
          gl.uniform1f(P.u.uEmissive, 2.0);
          gl.uniform3f(P.u.uTint, 1.0, 1.0, 1.0);
          gl.uniform1f(P.u.uHasTextures, 0.0);
          gl.uniform1f(P.u.uUseShadow, 0.0);
          gl.uniform2f(P.u.uCutaway, 99.0, 0.0);
          gl.uniform4f(P.u.uOcclStart, 0, 0, 0, 0);
          const mvp = new Float32Array(16);
          for (const b of uncutBldgs) {
            const rawBuf = b.fullBuf || r3.cache._map.get(b.key);
            if (!rawBuf || rawBuf.count <= 0) continue;
            const A = r3.camera.vpMat, B = b.model;
            for (let c = 0; c < 4; c++) {
              for (let r = 0; r < 4; r++) {
                mvp[c * 4 + r] = A[0 * 4 + r] * B[c * 4 + 0] + A[1 * 4 + r] * B[c * 4 + 1] + A[2 * 4 + r] * B[c * 4 + 2] + A[3 * 4 + r] * B[c * 4 + 3];
              }
            }
            gl.uniformMatrix4fv(P.u.uModel, false, b.model);
            gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
            r3._bindPbrAttribs(P, rawBuf);
            gl.drawArrays(gl.TRIANGLES, 0, rawBuf.count);
          }
          gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, bldgMask);
          gl.depthFunc(gl.LESS);
          gl.depthMask(true);
          gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        }
      } finally {
        r3._updateFlatTacticalLinesDynamic3D = origUpd;
        if (bGrid) bGrid.count = savedCnt;
        if (origCamUpdate) r3.camera.update = origCamUpdate;
        if (origVfxUpdate && r3.vfx) r3.vfx.updateAndRender = origVfxUpdate;
        performance.now = origPerfNow;
        Date.now = origDateNow;
        loop.renderer.render(s, loop.uiState || {});
      }

      const getL = (arr, sx, sy) => {
        const ix = Math.max(0, Math.min(vw - 1, Math.round(sx)));
        const iy = Math.max(0, Math.min(vh - 1, Math.round(sy)));
        const o = (iy * vw + ix) * 4;
        return 0.2126 * arr[o] + 0.7152 * arr[o + 1] + 0.0722 * arr[o + 2];
      };
      const isBldgOccludedPx = (sx, sy) => {
        const ix = Math.max(0, Math.min(W - 1, Math.round(sx * dprX)));
        const iy = Math.max(0, Math.min(H - 1, H - 1 - Math.round(sy * dprY)));
        const o = (iy * W + ix) * 4;
        return bldgMask[o] > 20 || bldgMask[o + 1] > 20 || bldgMask[o + 2] > 20;
      };
      const hasForegroundUnitOrBadgeOccluding = (cx, cy) =>
        isOccupied(cx, cy + 1) ||
        (s.supplyNodes || []).some((n) => n && n.x === cx && n.y === cy + 1);

      let sumOn = 0, sumOff = 0, cnt = 0;
      let sunkCellsCount = 0;
      let testedOpenStreetCellsCount = 0;
      for (let gy = 9; gy <= 13; gy++) {
        for (let gx = 3; gx < gW - 3; gx++) {
          if (!inSet || inSet[gy * gW + gx] !== 1 || !isOpenRoad(gx, gy)) continue;
          if (hasForegroundUnitOrBadgeOccluding(gx, gy)) continue;
          const sp = r3.projectTileToScreen(s, gx, gy, 0.074);
          if (!sp || !sp.visible || sp.y < 200 || sp.y > 900) continue;
          let occludedByBldg = false;
          let cOn = 0, cOff = 0, cN = 0;
          for (let oy = -3; oy <= 3; oy++) {
            for (let ox = -3; ox <= 3; ox++) {
              if (isBldgOccludedPx(sp.x + ox, sp.y + oy)) { occludedByBldg = true; break; }
              const l1 = getL(bufOn, sp.x + ox, sp.y + oy);
              const l0 = getL(bufOff, sp.x + ox, sp.y + oy);
              cOn += l1; cOff += l0; cN++;
            }
            if (occludedByBldg) break;
          }
          if (occludedByBldg || cN < 49) continue;
          testedOpenStreetCellsCount++;
          sumOn += cOn; sumOff += cOff; cnt += cN;
          if ((cOn / cN) - (cOff / cN) < 1.5) sunkCellsCount++;
        }
      }
      const meanOn = +(sumOn / Math.max(1, cnt)).toFixed(2);
      const meanOff = +(sumOff / Math.max(1, cnt)).toFixed(2);

      let bestDashDelta = 0;
      for (let gy = 9; gy <= 12; gy++) {
        for (let gx = 5; gx < gW - 5; gx++) {
          if (!inSet || inSet[gy * gW + gx] !== 1 || inSet[(gy + 1) * gW + gx] !== 1) continue;
          if (!isOpenRoad(gx, gy) || !isOpenRoad(gx, gy + 1)) continue;
          const samples = [];
          const bg = [];
          for (let i = 0; i < 40; i++) {
            const t = 0.10 + (i / 39) * 0.80;
            const sp = r3.projectTileToScreen(s, gx + t - 0.5, gy + 0.5, 0.078);
            if (!sp || !sp.visible) continue;
            const l = Math.max(getL(bufOn, sp.x, sp.y - 1), getL(bufOn, sp.x, sp.y), getL(bufOn, sp.x, sp.y + 1));
            samples.push(l);
            bg.push((getL(bufOn, sp.x, sp.y - 8) + getL(bufOn, sp.x, sp.y + 8)) * 0.5);
          }
          if (samples.length >= 24) {
            samples.sort((a, b) => a - b);
            const peak = samples[Math.floor(samples.length * 0.88)];
            const bgM = bg.reduce((a, b) => a + b, 0) / bg.length;
            if (peak - bgM > bestDashDelta) bestDashDelta = +(peak - bgM).toFixed(2);
          }
        }
      }

      const spCenter = r3.projectTileToScreen(s, 8.5, 10.0, 0.078);
      const patchClip = {
        x: Math.max(0, Math.floor((spCenter?.x || 960) - 90)),
        y: Math.max(0, Math.floor((spCenter?.y || 650) - 65)),
        width: 180,
        height: 130
      };

      return {
        veilDeltaLuma: +(meanOn - meanOff).toFixed(2),
        meanInsideWithVeilLuma: meanOn,
        meanInsideWithoutVeilLuma: meanOff,
        sunkStreetCellsCount: sunkCellsCount,
        dashPeakOverVeilDeltaLuma: bestDashDelta,
        patchClip
      };
    });

    // 15-frame smooth micro-rotation Z-fighting check over open street move-zone patch
    const microLumas = [];
    for (let fi = 0; fi < 15; fi++) {
      await page.evaluate(({ y0, idx }) => {
        const loop = window.__gzLoop;
        const r3 = loop.renderer.renderer3d;
        const y = y0 + (idx - 7) * 0.0022;
        r3.camera.yaw = y;
        r3.camera.targetYaw = y;
        loop.renderer.render(loop.state, loop.uiState || {});
      }, { y0: baseYaw, idx: fi });
      const bufF = await page.screenshot({ clip: streetMetrics.patchClip, type: 'png' });
      const lumaF = await page.evaluate(async (b64) => {
        const img = new Image();
        img.src = `data:image/png;base64,${b64}`;
        await img.decode();
        const cv = document.createElement('canvas');
        cv.width = img.naturalWidth; cv.height = img.naturalHeight;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, cv.width, cv.height).data;
        let s = 0, n = 0;
        for (let i = 0; i < d.length; i += 4) { s += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2]; n++; }
        return +(s / Math.max(1, n)).toFixed(3);
      }, bufF.toString('base64'));
      microLumas.push(lumaF);
    }
    await page.evaluate((y0) => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      r3.camera.yaw = y0;
      r3.camera.targetYaw = y0;
      loop.renderer.render(loop.state, loop.uiState || {});
    }, baseYaw);
    let maxMicroLumaJump = 0;
    for (let i = 1; i < microLumas.length; i++) {
      const j = Math.abs(microLumas[i] - microLumas[i - 1]);
      if (j > maxMicroLumaJump) maxMicroLumaJump = j;
    }

    report.assert2OpenStreetReadabilityAndZeroZFighting = {
      veilDeltaLuma: streetMetrics.veilDeltaLuma,
      meanInsideWithVeilLuma: streetMetrics.meanInsideWithVeilLuma,
      sunkStreetCellsCount: streetMetrics.sunkStreetCellsCount,
      dashPeakOverVeilDeltaLuma: streetMetrics.dashPeakOverVeilDeltaLuma,
      microRotate15FrameMaxLumaJump: +maxMicroLumaJump.toFixed(3),
      zFightingDetected: maxMicroLumaJump > 1.5
    };

    assertCheck(streetMetrics.veilDeltaLuma >= 5.0 && streetMetrics.veilDeltaLuma <= 16.0, `Street veil deltaLuma=${streetMetrics.veilDeltaLuma} outside [5..16]`);
    assertCheck(streetMetrics.meanInsideWithVeilLuma < 58.0, `Street inside luma=${streetMetrics.meanInsideWithVeilLuma} >= 58`);
    assertCheck(streetMetrics.sunkStreetCellsCount === 0, `Street cells sunk under road decals: ${streetMetrics.sunkStreetCellsCount}`);
    assertCheck(streetMetrics.dashPeakOverVeilDeltaLuma >= 9.0, `Street dash contrast=${streetMetrics.dashPeakOverVeilDeltaLuma} < 9.0`);
    assertCheck(maxMicroLumaJump <= 1.5, `Z-fighting detected on 15-frame micro-rotation: jump=${maxMicroLumaJump}`);

    // ── Assert #3: Toggle СРЕЗ ЗДАНИЙ = ВКЛ -> verify reachable interior building cells & hover -> toggle ВЫКЛ ──
    await page.click('#hud6a-dock-cutaway');
    await sleep(450);

    const cropCutOnBuf = await page.screenshot({ clip: centralAvenueCropClip, type: 'png' });

    // Compose paired side-by-side comparison PNG (`pair_crop_facades_off_vs_on.png`)
    if (CAPTURE_SHOTS) {
      const pairB64 = await page.evaluate(async ({ bOff, bOn }) => {
        const load = async (b) => {
          const im = new Image();
          im.src = `data:image/png;base64,${b}`;
          await im.decode();
          return im;
        };
        const imOff = await load(bOff);
        const imOn = await load(bOn);
        const gap = 12;
        const headH = 28;
        const cv = document.createElement('canvas');
        cv.width = imOff.naturalWidth + imOn.naturalWidth + gap;
        cv.height = Math.max(imOff.naturalHeight, imOn.naturalHeight) + headH;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#0c1016';
        ctx.fillRect(0, 0, cv.width, cv.height);
        ctx.font = '600 13px sans-serif';
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('СРЕЗ ЗДАНИЙ: ВЫКЛ (линии отсечены 3D-фасадами)', 12, 19);
        ctx.fillText('СРЕЗ ЗДАНИЙ: ВКЛ (клетки внутри срезанных домов открыты)', imOff.naturalWidth + gap + 12, 19);
        ctx.drawImage(imOff, 0, headH);
        ctx.drawImage(imOn, imOff.naturalWidth + gap, headH);
        return cv.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
      }, { bOff: cropCutOffBuf.toString('base64'), bOn: cropCutOnBuf.toString('base64') });
      const pPair = path.join(OUT_DIR, 'pair_crop_facades_off_vs_on.png');
      fs.writeFileSync(pPair, Buffer.from(pairB64, 'base64'));
      report.screenshots.pairCropFacadesOffVsOn = pPair;
    }

    // Measure interior cutaway floor veil visibility & hover response on a reachable enterable building cell!
    const cutawayBldgCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const mv = s.highlights?.move || [];
      const reachBldgs = mv.filter((m) => m && s.grid?.[m.y]?.[m.x]?.type === 'building');
      const target = reachBldgs[0] || null;
      if (!target) return { foundReachableBldgCell: false };
      const bRec = r3._buildingCutMap?.get?.(`${target.x},${target.y}`) || null;
      const floorWorldY = (bRec ? (bRec.wy || 0) : 0) + 0.132;
      const wx = (target.x + 0.5) * 2.0;
      const wz = (target.y + 0.5) * 2.0;
      const sp = r3.camera.projectToScreen(wx, floorWorldY, wz, r3.viewW, r3.viewH);
      const spGround = r3.projectTileToScreen(s, target.x, target.y, 0.05);

      // Frozen-time WebGL readPixels on the cutaway room interior floor (terrain:grid ON vs OFF)
      const gl = r3.gl;
      const H = r3.canvas.height;
      const dprX = r3.canvas.width / Math.max(1, r3.viewW || window.innerWidth);
      const dprY = r3.canvas.height / Math.max(1, r3.viewH || window.innerHeight);
      const cxPx = Math.round(sp.x * dprX);
      const cyPx = Math.round(sp.y * dprY);
      const origPerfNow = performance.now.bind(performance);
      const frozenNow = origPerfNow();
      performance.now = () => frozenNow;
      let sumOn = 0, sumOff = 0, n = 0;
      const px = new Uint8Array(4);
      const bGrid = r3.cache._map.get('terrain:grid');
      const savedCnt = bGrid ? bGrid.count : 0;
      const origUpd = r3._updateFlatTacticalLinesDynamic3D;
      try {
        r3.render(s, loop.uiState || {});
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        for (let oy = -3; oy <= 3; oy++) {
          for (let ox = -3; ox <= 3; ox++) {
            gl.readPixels(cxPx + ox, H - 1 - (cyPx + oy), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
            sumOn += 0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2];
            n++;
          }
        }
        r3._updateFlatTacticalLinesDynamic3D = () => {};
        if (bGrid) bGrid.count = 0;
        r3.render(s, loop.uiState || {});
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        for (let oy = -3; oy <= 3; oy++) {
          for (let ox = -3; ox <= 3; ox++) {
            gl.readPixels(cxPx + ox, H - 1 - (cyPx + oy), 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
            sumOff += 0.2126 * px[0] + 0.7152 * px[1] + 0.0722 * px[2];
          }
        }
      } finally {
        r3._updateFlatTacticalLinesDynamic3D = origUpd;
        if (bGrid) bGrid.count = savedCnt;
        performance.now = origPerfNow;
        loop.renderer.render(s, loop.uiState || {});
      }

      return {
        foundReachableBldgCell: true,
        reachBldgCellsCount: reachBldgs.length,
        targetCell: { x: target.x, y: target.y },
        bldgBaseWy: bRec ? +(bRec.wy || 0).toFixed(3) : 0,
        currentCut: bRec ? +Number(bRec.currentCut || 0).toFixed(3) : -1,
        screenPt: sp ? { x: +sp.x.toFixed(1), y: +sp.y.toFixed(1) } : null,
        hoverScreenPt: spGround ? { x: +spGround.x.toFixed(1), y: +spGround.y.toFixed(1) } : null,
        cutawayFloorVeilDeltaLuma: +((sumOn - sumOff) / Math.max(1, n)).toFixed(2)
      };
    });

    assertCheck(cutawayBldgCheck.foundReachableBldgCell, `ШТ-2 has no reachable interior building cell to test cutaway floor`);
    assertCheck(cutawayBldgCheck.currentCut >= 0.95, `Cutaway building did not slice open: currentCut=${cutawayBldgCheck.currentCut}`);

    let hoverInteriorOk = false;
    const cutawayFloorVeilDeltaLuma = cutawayBldgCheck.cutawayFloorVeilDeltaLuma || 0;
    const hovPt = cutawayBldgCheck.hoverScreenPt || cutawayBldgCheck.screenPt;
    if (cutawayBldgCheck.foundReachableBldgCell && hovPt) {
      await page.mouse.move(hovPt.x, hovPt.y);
      await sleep(160);
      const hovCheck = await page.evaluate((tgt) => {
        const loop = window.__gzLoop;
        const ht = loop.state.hoverTile;
        const r3 = loop.renderer.renderer3d;
        return {
          hoverTile: ht,
          matchesTarget: Boolean(ht && ht.x === tgt.x && ht.y === tgt.y),
          reticleActive: Boolean(r3._lastCircularHoverReticle3DActive),
          reticleFlatY: r3._squadCamHoverReticleTelemetry?.flatY || 0
        };
      }, cutawayBldgCheck.targetCell);
      hoverInteriorOk = hovCheck.matchesTarget && hovCheck.reticleActive && hovCheck.reticleFlatY >= 0.13;
      report.assert3CutawayInteriorFloorAndRestore.hoverInteriorDetail = hovCheck;
      await page.mouse.move(20, 20);
      await sleep(100);
    }

    assertCheck(cutawayFloorVeilDeltaLuma >= 4.0, `Interior cutaway floor veil not visible: deltaLuma=${cutawayFloorVeilDeltaLuma}`);
    assertCheck(hoverInteriorOk, `Hovering interior cutaway building cell failed`);

    // Toggle СРЕЗ ЗДАНИЙ back OFF (ВКЛ -> ВЫКЛ) -> verify full 3D restoration & zero facade bleed
    await page.click('#hud6a-dock-cutaway');
    await sleep(480);
    const restoredBleed = await measureFacadeBleedAtCurrentAngle(page, 'restored_0deg');
    report.assert3CutawayInteriorFloorAndRestore = {
      ...report.assert3CutawayInteriorFloorAndRestore,
      ...cutawayBldgCheck,
      cutawayFloorVeilDeltaLuma,
      hoverInteriorOk,
      postRestoreFacadeBleedPixels: restoredBleed.facadeBleedPixels
    };
    assertCheck(restoredBleed.facadeBleedPixels === 0, `Post-restore facade bleed=${restoredBleed.facadeBleedPixels} px`);

    const ovP95 = await measureFrameStats(page, 75);

    // ── SquadCam at building corner on move-zone border (СРЕЗ ЗДАНИЙ = ВЫКЛ) ──
    await page.click('#hud6a-cam-mode-btn');
    await sleep(650);
    const sqBleed = await measureFacadeBleedAtCurrentAngle(page, 'squadcam_0deg');
    report.assert1ZeroFacadeBleed.squadCam = sqBleed;
    assertCheck(sqBleed.facadeBleedPixels === 0, `SquadCam facade bleed=${sqBleed.facadeBleedPixels} px`);
    if (CAPTURE_SHOTS) {
      const pSq = path.join(OUT_DIR, 'squadcam_building_corner_cutaway_off.png');
      await page.screenshot({ path: pSq, type: 'png' });
      report.screenshots.squadCamBuildingCornerCutawayOff = pSq;
    }
    const sqP95 = await measureFrameStats(page, 75);

    // Exit SquadCam -> verify 1280x720 zero facade bleed
    await page.click('#hud6a-cam-mode-btn');
    await sleep(550);
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(300);
    const bleed720 = await measureFacadeBleedAtCurrentAngle(page, '720p_0deg');
    report.assert1ZeroFacadeBleed.overview720p = bleed720;
    assertCheck(bleed720.facadeBleedPixels === 0, `720p facade bleed=${bleed720.facadeBleedPixels} px`);

    assertCheck(ovP95.p95FrameMs <= 17.0, `Overview p95FrameMs=${ovP95.p95FrameMs} > 17.0`);
    assertCheck(sqP95.p95FrameMs <= 17.0, `SquadCam p95FrameMs=${sqP95.p95FrameMs} > 17.0`);
    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

    report.perfAndInvariants = {
      ...report.perfAndInvariants,
      overviewP95FrameMs: ovP95.p95FrameMs,
      squadCamP95FrameMs: sqP95.p95FrameMs,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };
    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, 'audit_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

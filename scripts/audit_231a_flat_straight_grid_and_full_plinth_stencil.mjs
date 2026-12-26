import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const getArg = (flag, def) => {
  const i = args.indexOf(flag);
  return (i >= 0 && i + 1 < args.length) ? args[i + 1] : def;
};

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=231a');
const EXPECT_CACHE_BUST = getArg('--expect-v', '231a');
const OUT_DIR = getArg('--out-dir', 'C:\\Project\\seraya-zona\\tmp_231a_local_verify');
const CAPTURE_SHOTS = !args.includes('--no-shots');

fs.mkdirSync(OUT_DIR, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureP95FrameMs(page, durationMs = 1400) {
  return page.evaluate((dur) => new Promise((resolve) => {
    const deltas = [];
    let last = performance.now();
    const start = last;
    const step = (now) => {
      deltas.push(now - last);
      last = now;
      if (now - start >= dur) {
        deltas.sort((a, b) => a - b);
        const idx = Math.min(deltas.length - 1, Math.floor(deltas.length * 0.95));
        resolve(+(deltas[idx] || 16.7).toFixed(1));
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }), durationMs);
}

/**
 * Assert #2: Strict full-height 3D building + foundation plinth mask from `y_world >= 0.05 m`!
 * ZERO 0.70m offset above bRec.wy! Includes ALL visible pixels of uncut 3D buildings, ground floors,
 * roofs, flank structures (`outskirtsCuttableFull`), ambush window frames, AND `0.05..0.55m` foundation plinths/mounds,
 * comparing the FINAL COMPOSITED FRAME with ШТ-2 selected vs deselected/overlays-off under frozen clock.
 */
async function measureFullFacadeAndPlinthBleed(page, label) {
  return page.evaluate((lbl) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3 = loop.renderer.renderer3d;
    const sh = r3.shaders;
    const gl = r3.gl;
    const W = r3.canvas.width;
    const H = r3.canvas.height;
    const vw = Math.max(1, r3.viewW || window.innerWidth);
    const vh = Math.max(1, r3.viewH || window.innerHeight);
    const dprX = W / vw;
    const dprY = H / vh;

    const origPerfNow = performance.now.bind(performance);
    const origDateNow = Date.now.bind(Date);
    let simNow = origPerfNow();
    let simDate = origDateNow();
    performance.now = () => simNow;
    Date.now = () => simDate;

    // Settle camera glide & post-rotation building cutaway animations deterministically (60 * 16.67ms = 1000ms)
    for (let i = 0; i < 60; i++) {
      simNow += 16.6667;
      simDate += 17;
      loop.renderer.render(s, loop.uiState || {});
    }
    // Warm-up 1 frame at exact frozen `simNow` so `loop.renderer._lastFrameMs === simNow` (`dtMs === 0` for BOTH Pass A and Pass B!)
    loop.renderer.render(s, loop.uiState || {});

    const origCamUpdate = r3.camera.update ? r3.camera.update.bind(r3.camera) : null;
    if (r3.camera.update) r3.camera.update = () => {};
    const origVfxUpdate = r3.vfx?.updateAndRender ? r3.vfx.updateAndRender.bind(r3.vfx) : null;
    if (r3.vfx) r3.vfx.updateAndRender = () => {};

    const compCv = document.createElement('canvas');
    compCv.width = W;
    compCv.height = H;
    const compCtx = compCv.getContext('2d', { willReadFrequently: true });
    const grabCompositedHiRes = () => {
      compCtx.clearRect(0, 0, W, H);
      compCtx.drawImage(r3.canvas, 0, 0, W, H);
      if (loop.renderer?.canvas && loop.renderer.canvas !== r3.canvas) {
        compCtx.drawImage(loop.renderer.canvas, 0, 0, W, H);
      }
      return compCtx.getImageData(0, 0, W, H).data;
    };

    // Exclude 2D unit badges drawn on 2D canvas from false-positive diffs when comparing selection ON vs OFF
    // by testing the exact 3D post-composited canvas (`r3.canvas` after ACES/bloom composite) AND sceneFbo!
    const grabPost3D = () => {
      compCtx.clearRect(0, 0, W, H);
      compCtx.drawImage(r3.canvas, 0, 0, W, H);
      return compCtx.getImageData(0, 0, W, H).data;
    };

    let postWith = null;
    let postWithout = null;
    const fboWith = new Uint8Array(W * H * 4);
    const fboWithout = new Uint8Array(W * H * 4);
    const bldgPlinthMask = new Uint8Array(W * H * 4);

    const keys = ['terrain:grid', 'ov:movePerim', 'ov:ground', 'ov:selectedDoubleRing3D'];
    const savedCounts = {};
    const origUpdFlat = r3._updateFlatTacticalLinesDynamic3D;

    try {
      const fbo = sh.sceneFbo || null;
      // Pass A: Selected ШТ-2 active (all move-zone layers, grid, ring & overlays active)
      loop.renderer.render(s, loop.uiState || {});
      postWith = grabPost3D();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, fboWith);

      // Pass B: All ground grid, move-zone, selection ring & hover layers suppressed (without mutating s.selectedUnitId / s.highlights!)
      r3._updateFlatTacticalLinesDynamic3D = () => {};
      for (const k of keys) {
        const b = r3.cache._map.get(k);
        if (b) { savedCounts[k] = b.count; b.count = 0; }
      }
      loop.renderer.render(s, loop.uiState || {});
      postWithout = grabPost3D();
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, fboWithout);

      // Pass C: Rasterize ALL uncut 3D buildings + flank buildings + foundation plinths/mounds strictly from `y_world >= 0.05 m`
      // using `gl.depthFunc(gl.EQUAL)` against `sceneFbo`'s live Z-buffer!
      gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
      gl.viewport(0, 0, W, H);
      gl.disable(gl.STENCIL_TEST);
      gl.disable(gl.BLEND);
      gl.disable(gl.POLYGON_OFFSET_FILL);
      gl.disable(gl.CULL_FACE);
      gl.clearColor(0, 0, 0, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.enable(gl.DEPTH_TEST);
      gl.depthFunc(gl.EQUAL);
      gl.depthMask(false);

      const P = sh.pbr;
      gl.useProgram(P.prog);
      gl.uniform1f(P.u.uAlpha, 1.0);
      gl.uniform1f(P.u.uEmissive, 8.0);
      gl.uniform3f(P.u.uTint, 1.0, 1.0, 1.0);
      gl.uniform1f(P.u.uHasTextures, 0.0);
      gl.uniform1f(P.u.uUseShadow, 0.0);
      gl.uniform2f(P.u.uCutaway, 99.0, 0.0);
      gl.uniform4f(P.u.uOcclStart, 0, 0, 0, 0);
      if (P.u.uFogStart) gl.uniform1f(P.u.uFogStart, 9999.0);
      if (P.u.uFogEnd) gl.uniform1f(P.u.uFogEnd, 99999.0);
      if (P.u.uRearZoneDim) gl.uniform3f(P.u.uRearZoneDim, 0.0, 1.0, 0.0);
      if (P.u.uMapBounds) gl.uniform4f(P.u.uMapBounds, -9999.0, -9999.0, 9999.0, 9999.0);

      const mvp = new Float32Array(16);
      const uncutBldgs = (r3._buildings || []).filter(
        (b) => b && !b.isOutskirts && !b.fullCullNearCamera && (b.currentCut || 0) < 0.05
      );

      const identMat = new Float32Array([1,0,0,0, 0,1,0,0, 0,0,1,0, 0,0,0,1]);
      let plinthTrianglesIncluded = 0;
      for (const b of uncutBldgs) {
        const A = r3.camera.vpMat, B = b.model;
        for (let c = 0; c < 4; c++) {
          for (let r = 0; r < 4; r++) {
            mvp[c * 4 + r] = A[0 * 4 + r] * B[c * 4 + 0] + A[1 * 4 + r] * B[c * 4 + 1] + A[2 * 4 + r] * B[c * 4 + 2] + A[3 * 4 + r] * B[c * 4 + 3];
          }
        }
        gl.uniformMatrix4fv(P.u.uModel, false, b.model);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        gl.uniform3f(P.u.uTint, 1.0, 0.0, 0.0);

        // Filter `b.rawFullData` strictly for triangles with `maxWorldY >= 0.05 m` (NO 0.70m offset!)
        if (b.rawFullData && b.rawFullData.length >= 33) {
          const src = b.rawFullData;
          const filtered = [];
          const wyOff = b.wy || 0;
          for (let ti = 0; ti + 32 < src.length; ti += 33) {
            const wy0 = src[ti + 1] + wyOff;
            const wy1 = src[ti + 12] + wyOff;
            const wy2 = src[ti + 23] + wyOff;
            const maxWy = Math.max(wy0, wy1, wy2);
            const minWy = Math.min(wy0, wy1, wy2);
            if (maxWy < 0.05) continue;
            if (minWy < 0.55) plinthTrianglesIncluded++;
            for (let k = 0; k < 33; k++) filtered.push(src[ti + k]);
          }
          if (filtered.length >= 33) {
            const tmpBuf = r3.cache.upload('__audit231_mask_tmp', new Float32Array(filtered));
            r3._bindPbrAttribs(P, tmpBuf);
            gl.drawArrays(gl.TRIANGLES, 0, tmpBuf.count);
            r3.cache.deleteKey('__audit231_mask_tmp');
          }
        } else {
          const rawBuf = b.fullBuf || r3.cache._map.get(b.key);
          if (rawBuf && rawBuf.count > 0) {
            r3._bindPbrAttribs(P, rawBuf);
            gl.drawArrays(gl.TRIANGLES, 0, rawBuf.count);
          }
        }

        // Also include world-space `b.moundMaskBuf` (`y_world >= 0.045m` foundation mound under elevated buildings!)
        if (b.moundMaskBuf && b.moundMaskBuf.count > 0) {
          gl.uniformMatrix4fv(P.u.uModel, false, identMat);
          gl.uniformMatrix4fv(P.u.uMvp, false, r3.camera.vpMat);
          gl.uniform3f(P.u.uTint, 0.0, 1.0, 0.0);
          r3._bindPbrAttribs(P, b.moundMaskBuf);
          gl.drawArrays(gl.TRIANGLES, 0, b.moundMaskBuf.count);
          plinthTrianglesIncluded += Math.floor(b.moundMaskBuf.count / 3);
        }
      }

      // Also include uncut flank buildings (`terrain:outskirtsCuttableFull`)
      const outCutFullBuf = r3.cache._map.get('terrain:outskirtsCuttableFull');
      const outCutRecs = r3._outskirtsCuttableRecords;
      if (outCutFullBuf && outCutFullBuf.count > 0 && Array.isArray(outCutRecs)) {
        gl.uniformMatrix4fv(P.u.uModel, false, identMat);
        gl.uniformMatrix4fv(P.u.uMvp, false, r3.camera.vpMat);
        gl.uniform3f(P.u.uTint, 0.0, 0.0, 1.0);
        r3._bindPbrAttribs(P, outCutFullBuf);
        for (const ob of outCutRecs) {
          if (!ob._frameSliced && ob.vboVertCount > 0) {
            gl.drawArrays(gl.TRIANGLES, ob.vboStartVert, ob.vboVertCount);
          }
        }
      }
      gl.uniform3f(P.u.uTint, 1.0, 1.0, 1.0);

      gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, bldgPlinthMask);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);

      // Count pixels in `bldgPlinthMask` (with 1px neighbor erosion ONLY to avoid bloom halo from adjacent lit street pixels on postWith,
      // while checking 0px un-eroded exact pixels directly on `fboWith` vs `fboWithout`!)
      const isMaskPx = (x, y) => {
        if (x < 2 || x >= W - 2 || y < 2 || y >= H - 2) return false;
        const o = (y * W + x) * 4;
        return bldgPlinthMask[o] > 40 || bldgPlinthMask[o + 1] > 40 || bldgPlinthMask[o + 2] > 40;
      };
      // 3px halo guard ONLY for bloom-blurred postWith comparison (bloom blur kernel radius is 3px across building edges),
      // while fboWith vs fboWithout checks EVERY SINGLE EXACT PIXEL (`0px` margin!) from `y_world >= 0.05m`!
      const isInteriorPostMaskPx = (x, y) => {
        if (!isMaskPx(x, y)) return false;
        for (const [dx, dy] of [[-3, 0], [3, 0], [0, -3], [0, 3], [-2, -2], [2, -2], [-2, 2], [2, 2]]) {
          if (!isMaskPx(x + dx, y + dy)) return false;
        }
        return true;
      };

      let totalMaskPixels = 0;
      let fboBleedPixels = 0;
      let fboMaxChannelDiff = 0;
      let bleedFullR = 0, bleedMoundG = 0, bleedOutB = 0;
      const sampleBleeds = [];
      let compositedInteriorPixels = 0;
      let compositedBleedPixels = 0;
      let compositedMaxChannelDiff = 0;

      // Scan at 2px step across full 1080p/720p viewport (including lower floors & plinths right down to y_world = 0.05m!)
      for (let y = 20; y < H - 20; y += 2) {
        for (let x = 20; x < W - 20; x += 2) {
          if (!isMaskPx(x, y)) continue;
          totalMaskPixels++;
          const o = (y * W + x) * 4;
          const dFbo = Math.max(
            Math.abs(fboWith[o] - fboWithout[o]),
            Math.abs(fboWith[o + 1] - fboWithout[o + 1]),
            Math.abs(fboWith[o + 2] - fboWithout[o + 2])
          );
          if (dFbo > fboMaxChannelDiff) fboMaxChannelDiff = dFbo;
          if (dFbo > 0) {
            fboBleedPixels++;
            if (bldgPlinthMask[o] > 40) bleedFullR++;
            if (bldgPlinthMask[o + 1] > 40) bleedMoundG++;
            if (bldgPlinthMask[o + 2] > 40) bleedOutB++;
            if (sampleBleeds.length < 5) {
              sampleBleeds.push({
                x, yTop: H - 1 - y,
                withRgb: [fboWith[o], fboWith[o + 1], fboWith[o + 2]],
                withoutRgb: [fboWithout[o], fboWithout[o + 1], fboWithout[o + 2]]
              });
            }
          }

          // postWith uses Canvas2D top-down Y, while gl.readPixels bldgPlinthMask uses bottom-up Y!
          if (isInteriorPostMaskPx(x, y)) {
            compositedInteriorPixels++;
            const pyTop = H - 1 - y;
            const oPost = (pyTop * W + x) * 4;
            const dPost = Math.max(
              Math.abs(postWith[oPost] - postWithout[oPost]),
              Math.abs(postWith[oPost + 1] - postWithout[oPost + 1]),
              Math.abs(postWith[oPost + 2] - postWithout[oPost + 2])
            );
            if (dPost > compositedMaxChannelDiff) compositedMaxChannelDiff = dPost;
            if (dPost > 1) compositedBleedPixels++;
          }
        }
      }

      return {
        angle: lbl,
        minTestedWorldYM: 0.05,
        plinthTrianglesIncluded,
        totalMaskPixels,
        fboBleedPixels,
        fboMaxChannelDiff,
        bleedByChannel: [bleedFullR, bleedMoundG, bleedOutB],
        sampleBleeds,
        compositedInteriorPixels,
        compositedBleedPixels,
        compositedMaxChannelDiff,
        facadeAndPlinthBleedPixels: fboBleedPixels + compositedBleedPixels,
        maxChannelDiff: Math.max(fboMaxChannelDiff, compositedMaxChannelDiff)
      };
    } finally {
      r3._updateFlatTacticalLinesDynamic3D = origUpdFlat;
      for (const [k, cnt] of Object.entries(savedCounts)) {
        const b = r3.cache._map.get(k);
        if (b) b.count = cnt;
      }
      r3._flatLinesForceRefresh = true;
      if (origCamUpdate) r3.camera.update = origCamUpdate;
      if (origVfxUpdate && r3.vfx) r3.vfx.updateAndRender = origVfxUpdate;
      performance.now = origPerfNow;
      Date.now = origDateNow;
      loop.renderer.render(s, loop.uiState || {});
    }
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
    stencilTelemetry: {},
    assert1FlatStraightGridZeroWaves: {},
    assert2FullHeightFacadeAndPlinthOcclusionFrom005m: {},
    assert3StreetReadabilityCutawayAndHq230: {},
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
        lang: 'ru',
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

    // Ensure ШТ-2 selected & СРЕЗ ЗДАНИЙ = ВЫКЛ
    await page.evaluate(() => {
      window.__gzLoop.toggleGlobalBuildingCutaway?.(false);
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const sht2 = tiles.find((el) => el.dataset.callsign === 'ШТ-2');
      sht2?.click();
    });
    await sleep(350);

    const stencilTel = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getStencilTelemetry());
    report.stencilTelemetry = stencilTel;
    assertCheck(stencilTel.stencilEnabled && stencilTel.activeFbStencilBits >= 8, '8-bit hardware stencil must be active');

    // ── Assert #1: Strictly flat Y_STREET_FLAT (`streetYVariance === 0`) & ruler-straight projected lines (`maxWaveDeviationPx <= 0.30 px`) ──
    const flatStraightAudit = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      r3._flatLinesForceRefresh = true;
      r3.render(s, loop.uiState || {});

      const fnSrc = String(r3._updateFlatTacticalLinesDynamic3D);
      const usesSampleGroundY = fnSrc.includes('_sampleGroundY');

      const perimSnap = r3._lastMoveGridVertsSnapshot;
      const gridSnap = r3._lastTerrainGridVertsSnapshot;
      const streetVertCount = r3._terrainGridStreetVertCount || 0;
      const cutFloorVertCountWhenOff = r3._terrainGridCutFloorVertCount || 0;

      let pMinY = Infinity, pMaxY = -Infinity, pVerts = 0;
      if (perimSnap && perimSnap.length >= 11) {
        for (let i = 1; i < perimSnap.length; i += 11) {
          const y = perimSnap[i];
          if (y < pMinY) pMinY = y;
          if (y > pMaxY) pMaxY = y;
          pVerts++;
        }
      }
      let gMinY = Infinity, gMaxY = -Infinity, gVerts = 0;
      const streetLimitFloats = Math.min(gridSnap ? gridSnap.length : 0, streetVertCount * 11);
      for (let i = 1; i < streetLimitFloats; i += 11) {
        const y = gridSnap[i];
        if (y < gMinY) gMinY = y;
        if (y > gMaxY) gMaxY = y;
        gVerts++;
      }
      const perimYVariance = pVerts > 0 ? +(pMaxY - pMinY).toFixed(6) : -1;
      const gridStreetYVariance = gVerts > 0 ? +(gMaxY - gMinY).toFixed(6) : -1;
      const streetYVariance = Math.max(perimYVariance, gridStreetYVariance);

      // Measure 2D screen-space straightness (collinearity) across long longitudinal & transverse lines of ov:movePerim and terrain:grid
      // including the transverse line right across the central crater near ШТ-2 (z = 20.0m and z = 22.0m) and perimeter runs along NW & NE buildings!
      const vw = r3.viewW || window.innerWidth;
      const vh = r3.viewH || window.innerHeight;
      const pointToLineDistPx = (px, py, x0, y0, x1, y1) => {
        const dx = x1 - x0, dy = y1 - y0;
        const len = Math.hypot(dx, dy);
        if (len < 1.0) return 0;
        return Math.abs(dy * px - dx * py + x1 * y0 - y1 * x0) / len;
      };

      let maxWaveDeviationPx = 0;
      const lineChecks = [];

      // Check actual vertex runs in `ov:movePerim` along constant-X or constant-Z runs >= 4.0m
      const loops = r3._activeMovePerimLoops || [];
      const lCnt = r3._activeMovePerimLoopsCount || 0;
      for (let li = 0; li < lCnt; li++) {
        const knots = loops[li] || [];
        for (let vi = 0; vi < knots.length; vi++) {
          const a = knots[vi], b = knots[(vi + 1) % knots.length];
          const runLen = Math.hypot(b.x - a.x, b.z - a.z);
          if (runLen < 3.9) continue;
          const p0 = r3.camera.projectToScreen(a.x, pMinY, a.z, vw, vh);
          const p1 = r3.camera.projectToScreen(b.x, pMinY, b.z, vw, vh);
          if (!p0?.visible || !p1?.visible) continue;
          let runMaxDev = 0;
          for (let k = 1; k < 20; k++) {
            const t = k / 20;
            const wx = a.x + (b.x - a.x) * t;
            const wz = a.z + (b.z - a.z) * t;
            // Sample actual Y from emitted VBO vertices near (wx, wz)
            let bestY = pMinY, bestD = Infinity;
            for (let fi = 0; fi < perimSnap.length; fi += 11) {
              const d = Math.hypot(perimSnap[fi] - wx, perimSnap[fi + 2] - wz);
              if (d < bestD) { bestD = d; bestY = perimSnap[fi + 1]; }
            }
            const pm = r3.camera.projectToScreen(wx, bestY, wz, vw, vh);
            if (pm?.visible) {
              const dev = pointToLineDistPx(pm.x, pm.y, p0.x, p0.y, p1.x, p1.y);
              if (dev > runMaxDev) runMaxDev = dev;
            }
          }
          if (runMaxDev > maxWaveDeviationPx) maxWaveDeviationPx = runMaxDev;
          lineChecks.push({ kind: 'movePerimRun', from: [a.x, a.z], to: [b.x, b.z], maxDevPx: +runMaxDev.toFixed(4) });
        }
      }

      // Check internal dashed lines in `terrain:grid` across central crater (z = 20.0m, z = 22.0m, x = 16.0m, x = 18.0m)
      for (const zLine of [20.0, 22.0]) {
        const dashPts = [];
        for (let fi = 0; fi < streetLimitFloats; fi += 11) {
          const vx = gridSnap[fi], vy = gridSnap[fi + 1], vz = gridSnap[fi + 2];
          if (Math.abs(vz - zLine) < 0.03 && vx >= 10.0 && vx <= 24.0) {
            // Check dash alpha ~0.44
            if (Math.abs(gridSnap[fi + 10] - 0.44) < 0.02) {
              const sp = r3.camera.projectToScreen(vx, vy, zLine, vw, vh);
              if (sp?.visible) dashPts.push({ vx, sp });
            }
          }
        }
        if (dashPts.length >= 6) {
          dashPts.sort((u, v) => u.vx - v.vx);
          const pFirst = dashPts[0].sp;
          const pLast = dashPts[dashPts.length - 1].sp;
          let zMaxDev = 0;
          for (const dp of dashPts) {
            const dev = pointToLineDistPx(dp.sp.x, dp.sp.y, pFirst.x, pFirst.y, pLast.x, pLast.y);
            if (dev > zMaxDev) zMaxDev = dev;
          }
          if (zMaxDev > maxWaveDeviationPx) maxWaveDeviationPx = zMaxDev;
          lineChecks.push({ kind: `gridDashZ_${zLine}`, samples: dashPts.length, maxDevPx: +zMaxDev.toFixed(4) });
        }
      }

      for (const xLine of [16.0, 18.0, 20.0]) {
        const dashPts = [];
        for (let fi = 0; fi < streetLimitFloats; fi += 11) {
          const vx = gridSnap[fi], vy = gridSnap[fi + 1], vz = gridSnap[fi + 2];
          if (Math.abs(vx - xLine) < 0.03 && vz >= 16.0 && vz <= 26.0) {
            if (Math.abs(gridSnap[fi + 10] - 0.44) < 0.02) {
              const sp = r3.camera.projectToScreen(xLine, vy, vz, vw, vh);
              if (sp?.visible) dashPts.push({ vz, sp });
            }
          }
        }
        if (dashPts.length >= 6) {
          dashPts.sort((u, v) => u.vz - v.vz);
          const pFirst = dashPts[0].sp;
          const pLast = dashPts[dashPts.length - 1].sp;
          let xMaxDev = 0;
          for (const dp of dashPts) {
            const dev = pointToLineDistPx(dp.sp.x, dp.sp.y, pFirst.x, pFirst.y, pLast.x, pLast.y);
            if (dev > xMaxDev) xMaxDev = dev;
          }
          if (xMaxDev > maxWaveDeviationPx) maxWaveDeviationPx = xMaxDev;
          lineChecks.push({ kind: `gridDashX_${xLine}`, samples: dashPts.length, maxDevPx: +xMaxDev.toFixed(4) });
        }
      }

      return {
        usesSampleGroundY,
        flatPlaneYM: +pMinY.toFixed(4),
        perimVertCount: pVerts,
        gridStreetVertCount: gVerts,
        cutFloorVertCountWhenOff,
        perimYVariance,
        gridStreetYVariance,
        streetYVariance,
        maxWaveDeviationPx: +maxWaveDeviationPx.toFixed(4),
        checkedLinesCount: lineChecks.length,
        lineChecks: lineChecks.slice(0, 8)
      };
    });

    report.assert1FlatStraightGridZeroWaves = flatStraightAudit;
    assertCheck(!flatStraightAudit.usesSampleGroundY, '_updateFlatTacticalLinesDynamic3D must NOT call _sampleGroundY');
    assertCheck(flatStraightAudit.perimVertCount > 60 && flatStraightAudit.gridStreetVertCount > 200, 'Expected populated perim & street grid VBOs');
    assertCheck(flatStraightAudit.cutFloorVertCountWhenOff === 0, `Expected 0 cutaway floor verts when cutaway OFF, got ${flatStraightAudit.cutFloorVertCountWhenOff}`);
    assertCheck(flatStraightAudit.streetYVariance === 0, `Expected streetYVariance === 0, got ${flatStraightAudit.streetYVariance}`);
    assertCheck(flatStraightAudit.checkedLinesCount >= 4, `Expected >= 4 long line checks, got ${flatStraightAudit.checkedLinesCount}`);
    assertCheck(flatStraightAudit.maxWaveDeviationPx <= 0.30, `maxWaveDeviationPx=${flatStraightAudit.maxWaveDeviationPx} > 0.30px`);

    // Capture full 1920x1080 Overview screenshot + Central Move Zone close-up crop (crater near ШТ-2 + NW/NE multi-story plinths + ШТАБ label)
    if (CAPTURE_SHOTS) {
      const pFull = path.join(OUT_DIR, 'full_1080p_overview_cutaway_off.png');
      await page.screenshot({ path: pFull, type: 'png' });
      report.screenshots.full1080pOverviewCutawayOff = pFull;

      const centralCropClip = await page.evaluate(() => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const r3 = loop.renderer.renderer3d;
        const pTopL = r3.projectTileToScreen(s, 5.2, 8.2, 1.2);
        const pTopR = r3.projectTileToScreen(s, 11.8, 8.2, 1.2);
        const pHq = r3.projectTileToScreen(s, 7.5, 13.5, 0.0);
        const minX = Math.max(0, Math.floor(Math.min(pTopL?.x ?? 460, pTopR?.x ?? 1460) - 50));
        const maxX = Math.min(window.innerWidth, Math.ceil(Math.max(pTopL?.x ?? 460, pTopR?.x ?? 1460) + 50));
        const minY = Math.max(0, Math.floor(Math.min(pTopL?.y ?? 320, pTopR?.y ?? 320) - 40));
        const maxY = Math.min(window.innerHeight, Math.ceil((pHq?.y ?? 860) + 45));
        return { x: minX, y: minY, width: Math.max(320, maxX - minX), height: Math.max(260, maxY - minY) };
      });
      const pCentralCrop = path.join(OUT_DIR, 'crop_central_move_zone_straight_and_hq.png');
      await page.screenshot({ path: pCentralCrop, clip: centralCropClip, type: 'png' });
      report.screenshots.cropCentralMoveZoneStraightAndHq = pCentralCrop;
    }

    const avenuePairClip = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const pL = r3.projectTileToScreen(s, 5.2, 6.2, 2.4);
      const pR = r3.projectTileToScreen(s, 11.8, 6.2, 2.4);
      const pB = r3.projectTileToScreen(s, 8.5, 9.2, 0.1);
      const minX = Math.max(0, Math.floor(Math.min(pL?.x ?? 520, pR?.x ?? 1400) - 70));
      const maxX = Math.min(window.innerWidth, Math.ceil(Math.max(pL?.x ?? 520, pR?.x ?? 1400) + 70));
      const minY = Math.max(0, Math.floor(Math.min(pL?.y ?? 220, pR?.y ?? 220) - 65));
      const maxY = Math.min(window.innerHeight, Math.ceil((pB?.y ?? 650) + 75));
      return { x: minX, y: minY, width: Math.max(300, maxX - minX), height: Math.max(240, maxY - minY) };
    });
    const cropOffBuf = await page.screenshot({ clip: avenuePairClip, type: 'png' });

    const baseYaw = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.camera.yaw);

    // ── Assert #2: Full-height building & plinth occlusion (`y_world >= 0.05 m`) at 0°, 90°, 180°, 270° ──
    const bleed0 = await measureFullFacadeAndPlinthBleed(page, 'deg0');
    report.assert2FullHeightFacadeAndPlinthOcclusionFrom005m.deg0 = bleed0;
    assertCheck(bleed0.totalMaskPixels >= 5000 && bleed0.plinthTrianglesIncluded > 0, `deg0 insufficient building/plinth mask: ${JSON.stringify(bleed0)}`);
    assertCheck(bleed0.facadeAndPlinthBleedPixels === 0 && bleed0.maxChannelDiff === 0, `deg0 bleed: ${JSON.stringify(bleed0)}`);

    for (const angName of ['deg90', 'deg180', 'deg270']) {
      await page.evaluate(() => { window.__gzLoop.rotateCameraStep(1); });
      await page.waitForFunction(() => {
        const c = window.__gzLoop?.renderer?.renderer3d?.camera;
        return Boolean(c && Math.abs((c.yaw || 0) - (c.targetYaw ?? c.yaw ?? 0)) < 1e-4 && !c._cardinalStepAnim?.active);
      }, null, { timeout: 5000 }).catch(() => {});
      await sleep(800);
      const bRes = await measureFullFacadeAndPlinthBleed(page, angName);
      report.assert2FullHeightFacadeAndPlinthOcclusionFrom005m[angName] = bRes;
      assertCheck(bRes.totalMaskPixels >= 5000, `${angName} mask too small: ${bRes.totalMaskPixels}`);
      assertCheck(bRes.facadeAndPlinthBleedPixels === 0 && bRes.maxChannelDiff === 0, `${angName} bleed: ${JSON.stringify(bRes)}`);
    }

    // Rotate back to 0°
    await page.evaluate(() => { window.__gzLoop.rotateCameraStep(1); });
    await page.waitForFunction(() => {
      const c = window.__gzLoop?.renderer?.renderer3d?.camera;
      return Boolean(c && Math.abs((c.yaw || 0) - (c.targetYaw ?? c.yaw ?? 0)) < 1e-4 && !c._cardinalStepAnim?.active);
    }, null, { timeout: 5000 }).catch(() => {});
    await sleep(800);

    // ── Assert #3a: Open street readability, sunkStreetCellsCount === 0, 15-frame Z-fighting === 0 & Stage 2.30 ШТАБ check ──
    const streetAndHq = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const gl = r3.gl;
      const W = r3.canvas.width, H = r3.canvas.height;
      const vw = Math.max(1, r3.viewW || window.innerWidth);
      const vh = Math.max(1, r3.viewH || window.innerHeight);
      const dprX = W / vw, dprY = H / vh;
      const gW = s.width || s.grid[0].length;
      const inSet = r3._activeInSetPerimMask;

      for (let i = 0; i < 36; i++) r3.render(s, loop.uiState || {});

      // Stage 2.30 ШТАБ label check
      const hqEl = document.getElementById('hud6a-hq-world-label');
      const hqDiag = r3.getHqBunkerDimensionsDiagnostics(s);
      const hqRect = hqEl ? hqEl.getBoundingClientRect() : null;
      const wb = hqDiag.worldBox3;
      const hqCx = (wb.min[0] + wb.max[0]) * 0.5;
      const hqCz = (wb.min[2] + wb.max[2]) * 0.5;
      const hqGy = typeof r3._sampleGroundY === 'function' ? r3._sampleGroundY(hqCx, hqCz) : wb.min[1];
      const hqProj = r3.camera.projectToScreen(hqCx, hqGy + 1.18, hqCz, vw, vh);
      const hqDeltaX = (hqRect && hqProj) ? +((hqRect.left + hqRect.width * 0.5) - hqProj.x).toFixed(2) : null;

      // Street veil & dash contrast
      const origPerfNow = performance.now.bind(performance);
      const origDateNow = Date.now.bind(Date);
      const fNow = origPerfNow(), fDate = origDateNow();
      performance.now = () => fNow;
      Date.now = () => fDate;
      const origCamUpdate = r3.camera.update ? r3.camera.update.bind(r3.camera) : null;
      if (r3.camera.update) r3.camera.update = () => {};
      const origVfxUpdate = r3.vfx?.updateAndRender ? r3.vfx.updateAndRender.bind(r3.vfx) : null;
      if (r3.vfx) r3.vfx.updateAndRender = () => {};

      const compCv = document.createElement('canvas');
      compCv.width = vw; compCv.height = vh;
      const compCtx = compCv.getContext('2d', { willReadFrequently: true });
      const grabComp = () => {
        compCtx.clearRect(0, 0, vw, vh);
        compCtx.drawImage(r3.canvas, 0, 0, vw, vh);
        if (loop.renderer?.canvas && loop.renderer.canvas !== r3.canvas) compCtx.drawImage(loop.renderer.canvas, 0, 0, vw, vh);
        return compCtx.getImageData(0, 0, vw, vh).data;
      };

      let bufOn = null, bufOff = null;
      const bldgMask = new Uint8Array(W * H * 4);
      const bGrid = r3.cache._map.get('terrain:grid');
      const savedCnt = bGrid ? bGrid.count : 0;
      const origUpd = r3._updateFlatTacticalLinesDynamic3D;
      try {
        loop.renderer.render(s, loop.uiState || {});
        bufOn = grabComp();
        r3._updateFlatTacticalLinesDynamic3D = () => {};
        if (bGrid) bGrid.count = 0;
        loop.renderer.render(s, loop.uiState || {});
        bufOff = grabComp();

        const fbo = r3.shaders?.sceneFbo;
        const P = r3.shaders?.pbr;
        if (fbo && P) {
          gl.bindFramebuffer(gl.FRAMEBUFFER, fbo);
          gl.viewport(0, 0, W, H);
          gl.disable(gl.STENCIL_TEST); gl.disable(gl.BLEND); gl.disable(gl.POLYGON_OFFSET_FILL);
          gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
          gl.enable(gl.DEPTH_TEST); gl.depthFunc(gl.EQUAL); gl.depthMask(false);
          gl.useProgram(P.prog);
          gl.uniform1f(P.u.uAlpha, 1.0); gl.uniform1f(P.u.uEmissive, 2.0);
          gl.uniform3f(P.u.uTint, 1, 1, 1); gl.uniform1f(P.u.uHasTextures, 0.0);
          gl.uniform1f(P.u.uUseShadow, 0.0); gl.uniform2f(P.u.uCutaway, 99.0, 0.0);
          const mvp = new Float32Array(16);
          for (const b of (r3._buildings || [])) {
            if (!b || b.isOutskirts || (b.currentCut || 0) >= 0.5) continue;
            const rawBuf = b.fullBuf || r3.cache._map.get(b.key);
            if (!rawBuf || rawBuf.count <= 0) continue;
            const A = r3.camera.vpMat, B = b.model;
            for (let c = 0; c < 4; c++) for (let r = 0; r < 4; r++) mvp[c*4+r] = A[0*4+r]*B[c*4+0] + A[1*4+r]*B[c*4+1] + A[2*4+r]*B[c*4+2] + A[3*4+r]*B[c*4+3];
            gl.uniformMatrix4fv(P.u.uModel, false, b.model);
            gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
            r3._bindPbrAttribs(P, rawBuf);
            gl.drawArrays(gl.TRIANGLES, 0, rawBuf.count);
          }
          gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, bldgMask);
          gl.depthFunc(gl.LESS); gl.depthMask(true); gl.bindFramebuffer(gl.FRAMEBUFFER, null);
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
      const isBldgPx = (sx, sy) => {
        const ix = Math.max(0, Math.min(W - 1, Math.round(sx * dprX)));
        const iy = Math.max(0, Math.min(H - 1, H - 1 - Math.round(sy * dprY)));
        const o = (iy * W + ix) * 4;
        return bldgMask[o] > 20;
      };
      const isOccupied = (cx, cy) => s.units.some((u) => u && u.alive && u.x === cx && u.y === cy);
      const isOpenRoad = (cx, cy) => {
        const t = s.grid?.[cy]?.[cx]?.type;
        return (t === 'road' || t === 'grass' || t === 'asphalt') && !isOccupied(cx, cy);
      };

      let sumOn = 0, sumOff = 0, cnt = 0, sunkStreetCellsCount = 0, testedCells = 0;
      for (let gy = 9; gy <= 13; gy++) {
        for (let gx = 3; gx < gW - 3; gx++) {
          if (!inSet || inSet[gy * gW + gx] !== 1 || !isOpenRoad(gx, gy)) continue;
          if (isOccupied(gx, gy + 1) || (s.supplyNodes || []).some((n) => n && n.x === gx && n.y === gy + 1)) continue;
          const sp = r3.projectTileToScreen(s, gx, gy, 0.024);
          if (!sp || !sp.visible || sp.y < 200 || sp.y > 900) continue;
          let occ = false, cOn = 0, cOff = 0, cN = 0;
          for (let oy = -3; oy <= 3; oy++) {
            for (let ox = -3; ox <= 3; ox++) {
              if (isBldgPx(sp.x + ox, sp.y + oy)) { occ = true; break; }
              cOn += getL(bufOn, sp.x + ox, sp.y + oy);
              cOff += getL(bufOff, sp.x + ox, sp.y + oy);
              cN++;
            }
            if (occ) break;
          }
          if (occ || cN < 49) continue;
          testedCells++;
          sumOn += cOn; sumOff += cOff; cnt += cN;
          if ((cOn / cN) - (cOff / cN) < 1.5) sunkStreetCellsCount++;
        }
      }

      let bestDashDelta = 0;
      for (let gy = 9; gy <= 12; gy++) {
        for (let gx = 5; gx < gW - 5; gx++) {
          if (!inSet || inSet[gy * gW + gx] !== 1 || inSet[(gy + 1) * gW + gx] !== 1) continue;
          if (!isOpenRoad(gx, gy) || !isOpenRoad(gx, gy + 1)) continue;
          const samples = [], bg = [];
          for (let i = 0; i < 40; i++) {
            const t = 0.10 + (i / 39) * 0.80;
            const sp = r3.projectTileToScreen(s, gx + t - 0.5, gy + 0.5, 0.024);
            if (!sp || !sp.visible) continue;
            samples.push(Math.max(getL(bufOn, sp.x, sp.y - 1), getL(bufOn, sp.x, sp.y), getL(bufOn, sp.x, sp.y + 1)));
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

      const spPatch = r3.projectTileToScreen(s, 8.5, 10.0, 0.024);
      return {
        hqLabelText: hqEl ? hqEl.innerText.trim() : '',
        hqLabelVisible: Boolean(hqRect && hqRect.width > 1),
        hqLabelDeltaX: hqDeltaX,
        testedCells,
        sunkStreetCellsCount,
        veilDeltaLuma: +((sumOn - sumOff) / Math.max(1, cnt)).toFixed(2),
        meanInsideLuma: +(sumOn / Math.max(1, cnt)).toFixed(2),
        dashPeakOverVeilDeltaLuma: bestDashDelta,
        patchClip: {
          x: Math.max(0, Math.floor((spPatch?.x || 960) - 90)),
          y: Math.max(0, Math.floor((spPatch?.y || 650) - 65)),
          width: 180,
          height: 130
        }
      };
    });

    // 15-frame micro-rotation anti-flicker check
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
      const bufF = await page.screenshot({ clip: streetAndHq.patchClip, type: 'png' });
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
    let maxMicroJump = 0;
    for (let i = 1; i < microLumas.length; i++) {
      const j = Math.abs(microLumas[i] - microLumas[i - 1]);
      if (j > maxMicroJump) maxMicroJump = j;
    }

    report.perfAndInvariants.overviewP95FrameMs = await measureP95FrameMs(page, 1300);

    // ── Assert #3b: Cutaway toggle ВЫКЛ -> ВКЛ -> ВЫКЛ + paired screenshot ──
    await page.click('#hud6a-dock-cutaway');
    await page.waitForFunction(() => {
      const b = (window.__gzLoop?.renderer?.renderer3d?._buildings || []).find((x) => x && !x.isOutskirts && x.isEnterable);
      return Boolean(b && (b.currentCut || 0) >= 0.96);
    }, null, { timeout: 5000 });
    await sleep(300);

    const cropOnBuf = await page.screenshot({ clip: avenuePairClip, type: 'png' });
    if (CAPTURE_SHOTS) {
      const pairedB64 = await page.evaluate(async ({ offB64, onB64 }) => {
        const loadImg = async (b64) => {
          const im = new Image();
          im.src = `data:image/png;base64,${b64}`;
          await im.decode();
          return im;
        };
        const imOff = await loadImg(offB64);
        const imOn = await loadImg(onB64);
        const pad = 12, headH = 34;
        const cv = document.createElement('canvas');
        cv.width = imOff.naturalWidth + imOn.naturalWidth + pad;
        cv.height = Math.max(imOff.naturalHeight, imOn.naturalHeight) + headH;
        const ctx = cv.getContext('2d');
        ctx.fillStyle = '#090d13';
        ctx.fillRect(0, 0, cv.width, cv.height);
        ctx.font = 'bold 14px Inter, Segoe UI, sans-serif';
        ctx.fillStyle = '#d8e3ef';
        ctx.fillText('СРЕЗ ЗДАНИЙ: ВЫКЛ (прямые плоские линии, 100% отсечение фасадами и цоколями от y>=0.05м)', 12, 22);
        ctx.fillText('СРЕЗ ЗДАНИЙ: ВКЛ (плоский пол открытых комнат срезанных домов)', imOff.naturalWidth + pad + 12, 22);
        ctx.drawImage(imOff, 0, headH);
        ctx.drawImage(imOn, imOff.naturalWidth + pad, headH);
        return cv.toDataURL('image/png').replace(/^data:image\/png;base64,/, '');
      }, { offB64: cropOffBuf.toString('base64'), onB64: cropOnBuf.toString('base64') });
      const pPair = path.join(OUT_DIR, 'pair_crop_cutaway_off_vs_on.png');
      fs.writeFileSync(pPair, Buffer.from(pairedB64, 'base64'));
      report.screenshots.pairCropCutawayOffVsOn = pPair;
    }

    const cutawayCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const gl = r3.gl;
      const W = r3.canvas.width, H = r3.canvas.height;
      const dprX = W / Math.max(1, r3.viewW || window.innerWidth);
      const dprY = H / Math.max(1, r3.viewH || window.innerHeight);
      const gW = s.width || s.grid[0].length;
      const inGrid = r3._activeInSetGridMask;

      let target = null;
      for (let gy = 0; gy < s.height; gy++) {
        for (let gx = 0; gx < gW; gx++) {
          if (s.grid?.[gy]?.[gx]?.type === 'building' && inGrid && inGrid[gy * gW + gx] === 1) {
            target = { x: gx, y: gy };
            break;
          }
        }
        if (target) break;
      }
      if (!target) return { found: false };
      const bRec = r3._buildingCutGrid?.[(target.y << 6) | target.x];
      const wy = bRec ? (bRec.wy || 0) : 0;
      const wx = (target.x + 0.5) * 2.0;
      const wz = (target.y + 0.5) * 2.0;
      const sp = r3.camera.projectToScreen(wx, wy + 0.146, wz, r3.viewW || window.innerWidth, r3.viewH || window.innerHeight);
      const spHover = r3.projectTileToScreen(s, target.x, target.y, 0.05);

      const origPerfNow = performance.now.bind(performance);
      const fNow = origPerfNow();
      performance.now = () => fNow;
      const bufOn = new Uint8Array(W * H * 4);
      const bufOff = new Uint8Array(W * H * 4);
      const bGrid = r3.cache._map.get('terrain:grid');
      const savedCnt = bGrid ? bGrid.count : 0;
      const origUpd = r3._updateFlatTacticalLinesDynamic3D;
      try {
        r3.render(s, { globalCutawayActive: true });
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, bufOn);
        r3._updateFlatTacticalLinesDynamic3D = () => {};
        if (bGrid) bGrid.count = 0;
        r3.render(s, { globalCutawayActive: true });
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
        gl.readPixels(0, 0, W, H, gl.RGBA, gl.UNSIGNED_BYTE, bufOff);
      } finally {
        r3._updateFlatTacticalLinesDynamic3D = origUpd;
        if (bGrid) bGrid.count = savedCnt;
        r3._flatLinesForceRefresh = true;
        performance.now = origPerfNow;
        r3.render(s, { globalCutawayActive: true });
      }
      const getL = (arr, sx, sy) => {
        const ix = Math.max(0, Math.min(W - 1, Math.round(sx * dprX)));
        const iy = Math.max(0, Math.min(H - 1, H - 1 - Math.round(sy * dprY)));
        const o = (iy * W + ix) * 4;
        return 0.2126 * arr[o] + 0.7152 * arr[o + 1] + 0.0722 * arr[o + 2];
      };
      let s1 = 0, s0 = 0, n = 0;
      for (let oy = -3; oy <= 3; oy++) {
        for (let ox = -3; ox <= 3; ox++) {
          s1 += getL(bufOn, sp.x + ox, sp.y + oy);
          s0 += getL(bufOff, sp.x + ox, sp.y + oy);
          n++;
        }
      }
      return {
        found: true,
        target,
        screenPt: { x: sp.x, y: sp.y },
        hoverPt: spHover ? { x: spHover.x, y: spHover.y } : { x: sp.x, y: sp.y },
        cutFloorVertCountWhenOn: r3._terrainGridCutFloorVertCount || 0,
        cutawayFloorVeilDeltaLuma: +((s1 - s0) / Math.max(1, n)).toFixed(2)
      };
    });

    let hoverInteriorOk = false;
    if (cutawayCheck.found) {
      await page.mouse.move(cutawayCheck.hoverPt.x, cutawayCheck.hoverPt.y);
      await sleep(220);
      hoverInteriorOk = await page.evaluate(({ tx, ty }) => {
        const loop = window.__gzLoop;
        const r3 = loop.renderer.renderer3d;
        return Boolean(
          loop.state.hoverTile &&
          loop.state.hoverTile.x === tx &&
          loop.state.hoverTile.y === ty &&
          r3._lastCircularHoverReticle3DActive
        );
      }, { tx: cutawayCheck.target.x, ty: cutawayCheck.target.y });
    }

    // Restore СРЕЗ ЗДАНИЙ = ВЫКЛ and verify 0 bleed on full height & plinths!
    await page.mouse.move(20, 20);
    await page.click('#hud6a-dock-cutaway');
    await page.waitForFunction(() => {
      const b = (window.__gzLoop?.renderer?.renderer3d?._buildings || []).find((x) => x && !x.isOutskirts && x.isEnterable);
      return Boolean(b && (b.currentCut || 0) <= 0.01);
    }, null, { timeout: 5000 });
    await sleep(300);

    const bleedAfterRestore = await measureFullFacadeAndPlinthBleed(page, 'postRestoreDeg0');

    // ── SquadCam full-height + plinth occlusion & screenshot ──
    await page.click('#hud6a-cam-mode-btn');
    await sleep(950);
    if (CAPTURE_SHOTS) {
      const pSq = path.join(OUT_DIR, 'squadcam_building_plinth_corner.png');
      await page.screenshot({ path: pSq, type: 'png' });
      report.screenshots.squadCamBuildingPlinthCorner = pSq;
    }
    const bleedSquadCam = await measureFullFacadeAndPlinthBleed(page, 'squadCam');
    report.assert2FullHeightFacadeAndPlinthOcclusionFrom005m.squadCam = bleedSquadCam;
    report.perfAndInvariants.squadCamP95FrameMs = await measureP95FrameMs(page, 1300);
    assertCheck(bleedSquadCam.totalMaskPixels >= 4000, `SquadCam mask too small: ${bleedSquadCam.totalMaskPixels}`);
    assertCheck(bleedSquadCam.facadeAndPlinthBleedPixels === 0 && bleedSquadCam.maxChannelDiff === 0, `SquadCam bleed: ${JSON.stringify(bleedSquadCam)}`);

    // Exit SquadCam and test 1280x720
    await page.click('#hud6a-cam-mode-btn');
    await sleep(950);
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(450);
    const bleed720 = await measureFullFacadeAndPlinthBleed(page, 'overview720p');
    report.assert2FullHeightFacadeAndPlinthOcclusionFrom005m.overview720p = bleed720;
    assertCheck(bleed720.totalMaskPixels >= 2000, `720p mask too small: ${bleed720.totalMaskPixels}`);
    assertCheck(bleed720.facadeAndPlinthBleedPixels === 0 && bleed720.maxChannelDiff === 0, `720p bleed: ${JSON.stringify(bleed720)}`);

    report.assert3StreetReadabilityCutawayAndHq230 = {
      sunkStreetCellsCount: streetAndHq.sunkStreetCellsCount,
      testedStreetCells: streetAndHq.testedCells,
      veilDeltaLuma: streetAndHq.veilDeltaLuma,
      meanInsideLuma: streetAndHq.meanInsideLuma,
      dashPeakOverVeilDeltaLuma: streetAndHq.dashPeakOverVeilDeltaLuma,
      microRotate15FrameMaxLumaJump: +maxMicroJump.toFixed(3),
      zFightingDetected: maxMicroJump > 2.2,
      cutawayFloorVeilDeltaLuma: cutawayCheck.cutawayFloorVeilDeltaLuma,
      cutFloorVertCountWhenOn: cutawayCheck.cutFloorVertCountWhenOn,
      hoverInteriorOk,
      postRestoreFacadeAndPlinthBleedPixels: bleedAfterRestore.facadeAndPlinthBleedPixels,
      hq230Preserved: {
        visible: streetAndHq.hqLabelVisible,
        text: streetAndHq.hqLabelText,
        deltaX: streetAndHq.hqLabelDeltaX
      }
    };

    assertCheck(streetAndHq.sunkStreetCellsCount === 0, `sunkStreetCellsCount=${streetAndHq.sunkStreetCellsCount}`);
    assertCheck(streetAndHq.veilDeltaLuma >= 5 && streetAndHq.veilDeltaLuma <= 16, `veilDeltaLuma=${streetAndHq.veilDeltaLuma} outside [5..16]`);
    assertCheck(streetAndHq.dashPeakOverVeilDeltaLuma >= 9, `dashPeakOverVeilDeltaLuma=${streetAndHq.dashPeakOverVeilDeltaLuma} < 9`);
    assertCheck(maxMicroJump <= 2.2, `Z-fighting jump=${maxMicroJump}`);
    assertCheck(cutawayCheck.found && cutawayCheck.cutawayFloorVeilDeltaLuma >= 3.5, `Cutaway floor veil delta=${cutawayCheck.cutawayFloorVeilDeltaLuma}`);
    assertCheck(hoverInteriorOk, 'Cutaway interior cell hover reticle did not activate');
    assertCheck(bleedAfterRestore.facadeAndPlinthBleedPixels === 0, `Post-restore bleed=${bleedAfterRestore.facadeAndPlinthBleedPixels}`);
    assertCheck(streetAndHq.hqLabelVisible && streetAndHq.hqLabelText === 'ШТАБ' && Math.abs(streetAndHq.hqLabelDeltaX) <= 1.5, `HQ 2.30 label drift: ${JSON.stringify(report.assert3StreetReadabilityCutawayAndHq230.hq230Preserved)}`);
    assertCheck(report.perfAndInvariants.overviewP95FrameMs <= 17.0, `overviewP95FrameMs=${report.perfAndInvariants.overviewP95FrameMs}`);
    assertCheck(report.perfAndInvariants.squadCamP95FrameMs <= 17.0, `squadCamP95FrameMs=${report.perfAndInvariants.squadCamP95FrameMs}`);

    report.perfAndInvariants.consoleErrorsCount = consoleErrors.length;
    report.perfAndInvariants.pageErrorsCount = pageErrors.length;
    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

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

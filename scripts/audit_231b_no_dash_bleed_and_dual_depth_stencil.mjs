import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const getArg = (name, defVal) => {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : defVal;
};

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=231b');
const EXPECT_CACHE_BUST = getArg('--expect-v', '231b');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_231b_local_verify'));
const CAPTURE_SHOTS = getArg('--shots', '1') !== '0';

fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function pointToLineDistPx(px, py, x0, y0, x1, y1) {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  if (len < 1e-6) return Math.hypot(px - x0, py - y0);
  return Math.abs(dy * px - dx * py + x1 * y0 - y1 * x0) / len;
}

/**
 * Independent browser-level `page.screenshot()` verification (ZERO self-masking `sceneFbo`!).
 * 1) Freezes all scene animations (HQ antenna/tarp, VFX smoke/ash, crows, water, minimap sweep).
 * 2) Captures real PNG Frame A (`window.__gzHideGroundOverlays = false`) and Frame B (`window.__gzHideGroundOverlays = true`) via `page.screenshot()`.
 * 3) Projects actual 3D triangles & full bounding boxes (`y_world = 0.02 m .. roofY`) of ALL rendered 3D buildings
 *    exclusively through pure CPU `camera.vpMat` math onto a 2D mask canvas, erodes `2 px` inward from street borders,
 *    and subtracts `getBoundingClientRect()` of HUD panels and floating 2D unit badges.
 * 4) Asserts `buildingScreenBleedPixels === 0` and `maxChannelDiff <= 1` inside the full 2D building mask!
 */
async function measureBuildingScreenBleedViaPageScreenshot(page, label) {
  // 1) Deterministically settle & freeze all animations before Frame A
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3 = loop.renderer.renderer3d;

    window.__audit231bSaved = {
      perfNow: performance.now.bind(performance),
      dateNow: Date.now.bind(Date),
      camUpdate: r3.camera.update ? r3.camera.update.bind(r3.camera) : null,
      vfxUpdate: r3.vfx?.updateAndRender ? r3.vfx.updateAndRender.bind(r3.vfx) : null
    };

    let simNow = window.__audit231bSaved.perfNow();
    let simDate = window.__audit231bSaved.dateNow();
    performance.now = () => simNow;
    Date.now = () => simDate;

    // Settle camera spring & any post-rotation building state over 60 simulated 60Hz frames
    for (let i = 0; i < 60; i++) {
      simNow += 16.6667;
      simDate += 17;
      loop.renderer.render(s, loop.uiState || {});
    }

    if (r3.camera.update) r3.camera.update = () => {};
    if (r3.vfx) r3.vfx.updateAndRender = () => {};

    window.__gzHideGroundOverlays = false;
    loop.renderer.render(s, loop.uiState || {});
  });

  // 2) Capture real browser PNG Frame A (`__gzHideGroundOverlays = false`)
  const shotABuf = await page.screenshot({ type: 'png' });
  const shotAB64 = shotABuf.toString('base64');

  // 3) Toggle ONLY `window.__gzHideGroundOverlays = true` and render Frame B at identical frozen timestamp
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    window.__gzHideGroundOverlays = true;
    loop.renderer.render(loop.state, loop.uiState || {});
  });
  const shotBBuf = await page.screenshot({ type: 'png' });
  const shotBB64 = shotBBuf.toString('base64');

  // 4) Decode both PNGs, build pure mathematical `vpMat` 2D building silhouette mask (`y_world = 0.02m .. roofY`), and restore live clock
  return await page.evaluate(async ([b64A, b64B, lbl]) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3 = loop.renderer.renderer3d;
    const saved = window.__audit231bSaved || {};

    try {
      const loadImg = (b64) => new Promise((resolve, reject) => {
        const im = new Image();
        im.onload = () => resolve(im);
        im.onerror = reject;
        im.src = 'data:image/png;base64,' + b64;
      });
      const [imgA, imgB] = await Promise.all([loadImg(b64A), loadImg(b64B)]);
      const W = imgA.naturalWidth || window.innerWidth;
      const H = imgA.naturalHeight || window.innerHeight;
      const cssW = Math.max(1, window.innerWidth);
      const cssH = Math.max(1, window.innerHeight);
      const sxCss = W / cssW;
      const syCss = H / cssH;

      const cv = document.createElement('canvas');
      cv.width = W;
      cv.height = H;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(imgA, 0, 0, W, H);
      const dataA = ctx.getImageData(0, 0, W, H).data;
      ctx.clearRect(0, 0, W, H);
      ctx.drawImage(imgB, 0, 0, W, H);
      const dataB = ctx.getImageData(0, 0, W, H).data;

      // Pure mathematical CPU 3D->2D triangle projector using `r3.camera.vpMat` (ZERO WebGL / ZERO sceneFbo!)
      const maskCv = document.createElement('canvas');
      maskCv.width = W;
      maskCv.height = H;
      const mCtx = maskCv.getContext('2d', { willReadFrequently: true });
      mCtx.clearRect(0, 0, W, H);
      mCtx.fillStyle = '#FFFFFF';

      const vp = r3.camera.vpMat;
      const projectWorld = (wx, wy, wz, out) => {
        const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
        const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
        const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
        if (cw <= 0.08) return false;
        const invW = 1.0 / cw;
        out[0] = (cx * invW * 0.5 + 0.5) * W;
        out[1] = (0.5 - cy * invW * 0.5) * H;
        return true;
      };
      const p0 = [0, 0], p1 = [0, 0], p2 = [0, 0];
      let projectedBuildingTriangles = 0;
      let projectedBuildingsCount = 0;

      const rasterizeMeshWorld = (arr, ox, oy, oz, minWy, maxWy) => {
        if (!arr || arr.length < 33) return 0;
        let tris = 0;
        mCtx.beginPath();
        for (let ti = 0; ti + 32 < arr.length; ti += 33) {
          const x0 = arr[ti] + ox, y0 = Math.max(minWy, Math.min(maxWy, arr[ti + 1] + oy)), z0 = arr[ti + 2] + oz;
          const x1 = arr[ti + 11] + ox, y1 = Math.max(minWy, Math.min(maxWy, arr[ti + 12] + oy)), z1 = arr[ti + 13] + oz;
          const x2 = arr[ti + 22] + ox, y2 = Math.max(minWy, Math.min(maxWy, arr[ti + 23] + oy)), z2 = arr[ti + 24] + oz;
          if (Math.max(arr[ti + 1] + oy, arr[ti + 12] + oy, arr[ti + 23] + oy) < minWy) continue;
          if (!projectWorld(x0, y0, z0, p0)) continue;
          if (!projectWorld(x1, y1, z1, p1)) continue;
          if (!projectWorld(x2, y2, z2, p2)) continue;
          if ((p0[0] < -200 && p1[0] < -200 && p2[0] < -200) || (p0[0] > W + 200 && p1[0] > W + 200 && p2[0] > W + 200)) continue;
          if ((p0[1] < -200 && p1[1] < -200 && p2[1] < -200) || (p0[1] > H + 200 && p1[1] > H + 200 && p2[1] > H + 200)) continue;
          mCtx.moveTo(p0[0], p0[1]);
          mCtx.lineTo(p1[0], p1[1]);
          mCtx.lineTo(p2[0], p2[1]);
          mCtx.closePath();
          tris++;
        }
        if (tris > 0) mCtx.fill();
        return tris;
      };

      const isSqActive = Boolean(r3.isSquadCamActive?.());
      for (const b of (r3._buildings || [])) {
        if (!b || b.isOutskirts || b.fullCullNearCamera) continue;
        const bCullKey = b.gx * 1024 + b.gy;
        const isSqCut = Boolean(isSqActive && ((b.currentCut || 0) > 0.05 || r3._squadOrbitCutKeys?.has?.(bCullKey)));
        const wyOff = b.wy || 0;
        if (isSqCut || (b.currentCut || 0) >= 0.94) {
          if (b.cutawayData && b.cutawayData.length >= 33) {
            const addedCut = rasterizeMeshWorld(b.cutawayData, b.wx || 0, wyOff, b.wz || 0, 0.02, wyOff + 0.45);
            if (addedCut > 0) {
              projectedBuildingTriangles += addedCut;
              projectedBuildingsCount++;
            }
          }
          continue;
        }
        const roofY = (b.currentCut || 0) > 0.005
          ? (wyOff + Math.max(0.45, b.currentHeight || b.fullHeight || 3.6))
          : (wyOff + (b.fullHeight || 3.6) + 0.5);
        const srcArr = b.rawFullData;
        if (srcArr && srcArr.length >= 33) {
          const added = rasterizeMeshWorld(srcArr, b.wx || 0, wyOff, b.wz || 0, 0.02, roofY);
          if (added > 0) {
            projectedBuildingTriangles += added;
            projectedBuildingsCount++;
          }
        }
      }

      // Also include standing 3D flank/outskirts buildings (`terrain:outskirtsCuttableFull`) from `y_world = 0.02m .. roofY`
      const outCutRecs = r3._outskirtsCuttableRecords;
      if (Array.isArray(outCutRecs)) {
        for (const ob of outCutRecs) {
          if (!ob || ob._frameSliced || ob._frameFullCull) continue;
          const bx0 = ob.wx - 0.88, bx1 = ob.wx + 0.88;
          const bz0 = ob.wz - 0.88, bz1 = ob.wz + 0.88;
          const by0 = 0.02, by1 = (ob.wy || 0) + (ob.fullHeight || 4.0);
          // Project 6 faces (12 triangles) of the 3D bounding box `[bx0..bx1] x [by0..by1] x [bz0..bz1]`
          const corners = [
            [bx0, by0, bz0], [bx1, by0, bz0], [bx1, by0, bz1], [bx0, by0, bz1],
            [bx0, by1, bz0], [bx1, by1, bz0], [bx1, by1, bz1], [bx0, by1, bz1]
          ];
          const faces = [
            [0,1,5],[0,5,4], [1,2,6],[1,6,5], [2,3,7],[2,7,6], [3,0,4],[3,4,7], [4,5,6],[4,6,7]
          ];
          mCtx.beginPath();
          let okTris = 0;
          for (const [i0, i1, i2] of faces) {
            if (!projectWorld(corners[i0][0], corners[i0][1], corners[i0][2], p0)) continue;
            if (!projectWorld(corners[i1][0], corners[i1][1], corners[i1][2], p1)) continue;
            if (!projectWorld(corners[i2][0], corners[i2][1], corners[i2][2], p2)) continue;
            mCtx.moveTo(p0[0], p0[1]);
            mCtx.lineTo(p1[0], p1[1]);
            mCtx.lineTo(p2[0], p2[1]);
            mCtx.closePath();
            okTris++;
          }
          if (okTris > 0) {
            mCtx.fill();
            projectedBuildingTriangles += okTris;
            projectedBuildingsCount++;
          }
        }
      }

      // Subtract `getBoundingClientRect()` of HUD panels and floating 2D unit badges/rings so only building pixels are tested
      mCtx.fillStyle = '#000000';
      const hudEls = document.querySelectorAll(
        '#hud6a-top-stack, #hud6a-minimap-dock, #hud6a-weapon, #hud6a-actions, #hud6a-squad-strip, #hud6a-end-turn, #hud6a-hq-world-label, #camera-3d-bar, .hud-floating, .modal-backdrop:not(.hidden)'
      );
      for (const el of hudEls) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0) {
          mCtx.fillRect((r.left - 4) * sxCss, (r.top - 4) * syCss, (r.width + 8) * sxCss, (r.height + 8) * syCss);
        }
      }
      // Subtract floating 2D Canvas unit overhead class icons (`28x28` badge above visible units)
      for (const u of (s.units || [])) {
        if (!u || !u.alive || u.embarkedInId != null || u.typeId === 'hq_bunker') continue;
        const vis = u.team === 'player' || Boolean(u.spotted) || (s.fog?.player?.[u.y]?.[u.x] === 0 && u.concealedFor?.player !== true);
        if (!vis) continue;
        const sp = r3.camera.projectToScreen((u.x + 0.5) * 2.0, 1.85, (u.y + 0.5) * 2.0, cssW, cssH);
        if (sp && sp.visible) {
          const pad = 22;
          mCtx.fillRect((sp.x - pad) * sxCss, (sp.y - pad) * syCss, pad * 2 * sxCss, pad * 2 * syCss);
        }
      }

      const maskData = mCtx.getImageData(0, 0, W, H).data;
      const isRawBldg = (x, y) => {
        if (x < 2 || x >= W - 2 || y < 2 || y >= H - 2) return false;
        return maskData[(y * W + x) * 4] > 200;
      };
      // 2px inward erosion from outer silhouette boundary against open street (plus 1px bloom guard = exact 2px street-edge inset)
      const isInteriorBldgMask = (x, y) => {
        if (!isRawBldg(x, y)) return false;
        for (const [dx, dy] of [[-2, 0], [2, 0], [0, -2], [0, 2], [-2, -2], [2, -2], [-2, 2], [2, 2]]) {
          if (!isRawBldg(x + dx, y + dy)) return false;
        }
        return true;
      };

      let testedBuildingPixels = 0;
      let buildingScreenBleedPixels = 0;
      let maxChannelDiff = 0;
      const sampleBleeds = [];

      for (let y = 8; y < H - 8; y++) {
        for (let x = 8; x < W - 8; x++) {
          if (!isInteriorBldgMask(x, y)) continue;
          testedBuildingPixels++;
          const o = (y * W + x) * 4;
          const d = Math.max(
            Math.abs(dataA[o] - dataB[o]),
            Math.abs(dataA[o + 1] - dataB[o + 1]),
            Math.abs(dataA[o + 2] - dataB[o + 2])
          );
          if (d > maxChannelDiff) maxChannelDiff = d;
          if (d > 1) {
            buildingScreenBleedPixels++;
            if (sampleBleeds.length < 6) {
              sampleBleeds.push({
                x, y,
                frameARgb: [dataA[o], dataA[o + 1], dataA[o + 2]],
                frameBRgb: [dataB[o], dataB[o + 1], dataB[o + 2]],
                diff: d
              });
            }
          }
        }
      }

      return {
        angle: lbl,
        viewport: [W, H],
        projectedBuildingsCount,
        projectedBuildingTriangles,
        testedBuildingPixels,
        buildingScreenBleedPixels,
        maxChannelDiff,
        sampleBleeds
      };
    } finally {
      window.__gzHideGroundOverlays = false;
      if (saved.camUpdate) r3.camera.update = saved.camUpdate;
      if (saved.vfxUpdate && r3.vfx) r3.vfx.updateAndRender = saved.vfxUpdate;
      if (saved.perfNow) performance.now = saved.perfNow;
      if (saved.dateNow) Date.now = saved.dateNow;
      loop.renderer.render(s, loop.uiState || {});
    }
  }, [shotAB64, shotBB64, label]);
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--renderer-process-limit=1',
      '--js-flags=--max-old-space-size=384',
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
    dualDepthStencilState: {},
    assert1ZeroBuildingDashBleedPageScreenshot: {},
    assert2FlatStraightLinesAndStreetReadability: {},
    assert3CutawayCycleAndHq230: {},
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

    // Ensure ШТ-2 selected & СРЕЗ ЗДАНИЙ = ВЫКЛ & __gzHideGroundOverlays = false
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = false;
      window.__gzLoop.toggleGlobalBuildingCutaway?.(false);
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const sht2 = tiles.find((el) => el.dataset.callsign === 'ШТ-2');
      sht2?.click();
    });
    await sleep(400);

    // Verify dual hardware protection (`gl.LEQUAL` + `gl.EQUAL 0x07`, ZERO `gl.ALWAYS` in Section 7, `__gzHideGroundOverlays === false`)
    const dualState = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      const renderSrc = String(r3.render);
      const sec7Idx = renderSrc.indexOf('hideGroundOverlaysDiag');
      const sec7End = renderSrc.indexOf('_renderVolumetricSmoke3D', Math.max(0, sec7Idx));
      const sec7Slice = sec7Idx >= 0 && sec7End > sec7Idx ? renderSrc.slice(sec7Idx, sec7End) : '';
      return {
        stencilTelemetry: r3.getStencilTelemetry(),
        defaultHideFlagFalse: window.__gzHideGroundOverlays === false,
        hasGroundDepthPrepassVbo: r3.cache._map.has('terrain:solidGroundDepth'),
        sec7Found: sec7Slice.length > 100,
        sec7UsesDepthAlways: sec7Slice.includes('gl.ALWAYS'),
        sec7UsesDepthLequal: sec7Slice.includes('gl.LEQUAL'),
        sec7UsesStencilEqual0x07: sec7Slice.includes('0x07')
      };
    });
    report.dualDepthStencilState = dualState;
    assertCheck(dualState.stencilTelemetry.stencilEnabled && dualState.stencilTelemetry.activeFbStencilBits >= 8, '8-bit stencil must be active');
    assertCheck(dualState.defaultHideFlagFalse, 'window.__gzHideGroundOverlays must default to false');
    assertCheck(dualState.hasGroundDepthPrepassVbo, 'terrain:solidGroundDepth VBO must be present');
    assertCheck(dualState.sec7Found && !dualState.sec7UsesDepthAlways && dualState.sec7UsesDepthLequal && dualState.sec7UsesStencilEqual0x07,
      `Section 7 must enforce DEPTH LEQUAL + STENCIL 0x07 with ZERO gl.ALWAYS: ${JSON.stringify(dualState)}`);

    // Capture full 1080p Overview & 2x close-up crop of buildings left/right of ШТ-2 + flank buildings (`crop_buildings_no_dash_bleed.png`)
    if (CAPTURE_SHOTS) {
      const pFull = path.join(OUT_DIR, 'full_1080p_overview_cutaway_off.png');
      await page.screenshot({ path: pFull, type: 'png' });
      report.screenshots.full1080pOverviewCutawayOff = pFull;

      // Build crisp 2x zoomed crop of buildings left & right of ШТ-2 + left/right flank buildings!
      const cropInfo = await page.evaluate(() => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const r3 = loop.renderer.renderer3d;
        const pFlankL = r3.projectTileToScreen(s, 3.0, 7.0, 3.2);
        const pFlankR = r3.projectTileToScreen(s, 14.0, 7.0, 3.2);
        const pTop = r3.projectTileToScreen(s, 8.5, 5.2, 4.5);
        const pBot = r3.projectTileToScreen(s, 8.5, 10.2, 0.0);
        const minX = Math.max(0, Math.floor(Math.min(pFlankL?.x ?? 240, pFlankR?.x ?? 1680) - 40));
        const maxX = Math.min(window.innerWidth, Math.ceil(Math.max(pFlankL?.x ?? 240, pFlankR?.x ?? 1680) + 40));
        const minY = Math.max(95, Math.floor((pTop?.y ?? 160) - 20));
        const maxY = Math.min(window.innerHeight - 135, Math.ceil((pBot?.y ?? 680) + 25));
        return { x: minX, y: minY, width: Math.max(400, maxX - minX), height: Math.max(240, maxY - minY) };
      });
      const rawCropBuf = await page.screenshot({ clip: cropInfo, type: 'png' });
      const rawCropB64 = rawCropBuf.toString('base64');
      const upscaled2xB64 = await page.evaluate(async ([b64, w, h]) => {
        const im = await new Promise((res) => { const i = new Image(); i.onload = () => res(i); i.src = 'data:image/png;base64,' + b64; });
        const cv = document.createElement('canvas');
        cv.width = w * 2;
        cv.height = h * 2;
        const cx = cv.getContext('2d');
        cx.imageSmoothingEnabled = false;
        cx.drawImage(im, 0, 0, w * 2, h * 2);
        return cv.toDataURL('image/png').split(',')[1];
      }, [rawCropB64, cropInfo.width, cropInfo.height]);
      const pCrop2x = path.join(OUT_DIR, 'crop_buildings_no_dash_bleed.png');
      fs.writeFileSync(pCrop2x, Buffer.from(upscaled2xB64, 'base64'));
      report.screenshots.cropBuildingsNoDashBleed2x = pCrop2x;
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

    // ── Assert #2: Flat straight lines (`streetYVariance === 0`, `maxWaveDeviationPx <= 0.30px`) & street readability (`sunkStreetCellsCount === 0`) ──
    const flatAndStreetAudit = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      r3._flatLinesForceRefresh = true;
      loop.renderer.render(s, loop.uiState || {});

      const fnSrc = String(r3._updateFlatTacticalLinesDynamic3D);
      const usesSampleGroundY = fnSrc.includes('_sampleGroundY');

      const perimSnap = r3._lastMoveGridVertsSnapshot;
      const gridSnap = r3._lastTerrainGridVertsSnapshot;
      const streetVertCount = r3._terrainGridStreetVertCount || 0;
      const cutFloorVertCountWhenOff = r3._terrainGridCutFloorVertCount || 0;

      let pMinY = Infinity, pMaxY = -Infinity, pCnt = 0;
      if (perimSnap && perimSnap.length >= 11) {
        for (let i = 1; i < perimSnap.length; i += 11) {
          const y = perimSnap[i];
          if (y < pMinY) pMinY = y;
          if (y > pMaxY) pMaxY = y;
          pCnt++;
        }
      }
      let gMinY = Infinity, gMaxY = -Infinity, gCnt = 0;
      const streetLimitFloats = Math.min(gridSnap ? gridSnap.length : 0, streetVertCount * 11);
      for (let i = 1; i < streetLimitFloats; i += 11) {
        const y = gridSnap[i];
        if (y < gMinY) gMinY = y;
        if (y > gMaxY) gMaxY = y;
        gCnt++;
      }

      const perimYVariance = pCnt > 0 ? +(pMaxY - pMinY).toFixed(6) : -1;
      const gridStreetYVariance = gCnt > 0 ? +(gMaxY - gMinY).toFixed(6) : -1;
      const streetYVariance = Math.max(perimYVariance, gridStreetYVariance);

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      let maxWaveDeviationPx = 0;
      const lineChecks = [];

      for (const zLine of [20.0, 22.0]) {
        const dashPts = [];
        for (let fi = 0; fi < streetLimitFloats; fi += 11) {
          const vx = gridSnap[fi], vy = gridSnap[fi + 1], vz = gridSnap[fi + 2];
          if (Math.abs(vz - zLine) < 0.03 && vx >= 10.0 && vx <= 24.0 && Math.abs(gridSnap[fi + 10] - 0.44) < 0.02) {
            const sp = r3.camera.projectToScreen(vx, vy, zLine, vw, vh);
            if (sp?.visible) dashPts.push({ vx, sp });
          }
        }
        if (dashPts.length >= 6) {
          dashPts.sort((u, v) => u.vx - v.vx);
          const first = dashPts[0].sp, last = dashPts[dashPts.length - 1].sp;
          let lineMax = 0;
          for (const d of dashPts) {
            const dx = last.x - first.x, dy = last.y - first.y;
            const len = Math.hypot(dx, dy) || 1;
            const dev = Math.abs(dy * d.sp.x - dx * d.sp.y + last.x * first.y - last.y * first.x) / len;
            if (dev > lineMax) lineMax = dev;
          }
          if (lineMax > maxWaveDeviationPx) maxWaveDeviationPx = lineMax;
          lineChecks.push({ kind: `gridDashZ_${zLine}`, samples: dashPts.length, maxDevPx: +lineMax.toFixed(4) });
        }
      }
      for (const xLine of [16.0, 18.0, 20.0]) {
        const dashPts = [];
        for (let fi = 0; fi < streetLimitFloats; fi += 11) {
          const vx = gridSnap[fi], vy = gridSnap[fi + 1], vz = gridSnap[fi + 2];
          if (Math.abs(vx - xLine) < 0.03 && vz >= 18.0 && vz <= 26.0 && Math.abs(gridSnap[fi + 10] - 0.44) < 0.02) {
            const sp = r3.camera.projectToScreen(xLine, vy, vz, vw, vh);
            if (sp?.visible) dashPts.push({ vz, sp });
          }
        }
        if (dashPts.length >= 4) {
          dashPts.sort((u, v) => u.vz - v.vz);
          const first = dashPts[0].sp, last = dashPts[dashPts.length - 1].sp;
          let lineMax = 0;
          for (const d of dashPts) {
            const dx = last.x - first.x, dy = last.y - first.y;
            const len = Math.hypot(dx, dy) || 1;
            const dev = Math.abs(dy * d.sp.x - dx * d.sp.y + last.x * first.y - last.y * first.x) / len;
            if (dev > lineMax) lineMax = dev;
          }
          if (lineMax > maxWaveDeviationPx) maxWaveDeviationPx = lineMax;
          lineChecks.push({ kind: `gridDashX_${xLine}`, samples: dashPts.length, maxDevPx: +lineMax.toFixed(4) });
        }
      }

      // Measure street cell veil & dash contrast using `window.__gzHideGroundOverlays` on 3D canvas!
      const W = r3.canvas.width || vw, H = r3.canvas.height || vh;
      const dprX = W / Math.max(1, r3.viewW || vw);
      const dprY = H / Math.max(1, r3.viewH || vh);
      const cv = document.createElement('canvas');
      cv.width = W; cv.height = H;
      const cx = cv.getContext('2d', { willReadFrequently: true });
      const grab = () => {
        cx.clearRect(0, 0, W, H);
        cx.drawImage(r3.canvas, 0, 0, W, H);
        return cx.getImageData(0, 0, W, H).data;
      };
      const lumaAt = (buf, px, py) => {
        const ix = Math.max(0, Math.min(W - 1, Math.round(px * dprX)));
        const iy = Math.max(0, Math.min(H - 1, Math.round(py * dprY)));
        const o = (iy * W + ix) * 4;
        return 0.2126 * buf[o] + 0.7152 * buf[o + 1] + 0.0722 * buf[o + 2];
      };

      const origPerf = performance.now.bind(performance);
      const origDate = Date.now.bind(Date);
      const fNow = origPerf(), fDate = origDate();
      performance.now = () => fNow; Date.now = () => fDate;
      window.__gzHideGroundOverlays = false;
      loop.renderer.render(s, loop.uiState || {});
      const imgOn = grab();
      window.__gzHideGroundOverlays = true;
      loop.renderer.render(s, loop.uiState || {});
      const imgOff = grab();
      window.__gzHideGroundOverlays = false;
      performance.now = origPerf; Date.now = origDate;
      loop.renderer.render(s, loop.uiState || {});

      const isOccupiedTile = (cx, cy) =>
        (s.units || []).some((u) => u && u.alive && u.x === cx && u.y === cy) ||
        (s.supplyNodes || []).some((n) => n && n.x === cx && n.y === cy);
      const hl = s.highlights?.move || [];
      // Filter to unobstructed open road/asphalt cells in front of the multi-story building line (not occluded behind 5-story buildings or foreground tanks/HQ)
      const openStreetCells = hl.filter((m) => {
        if (!m || m.y < 9) return false;
        const tt = s.grid?.[m.y]?.[m.x]?.type;
        if (tt !== 'road' && tt !== 'grass' && tt !== 'asphalt') return false;
        if (isOccupiedTile(m.x, m.y) || isOccupiedTile(m.x, m.y + 1)) return false;
        return true;
      });

      let sumVeilDelta = 0, veilSamples = 0, sunkStreetCellsCount = 0;
      for (const m of openStreetCells) {
        const sp = r3.camera.projectToScreen((m.x + 0.5) * 2.0, 0.042, (m.y + 0.5) * 2.0, vw, vh);
        if (!sp || !sp.visible || sp.x < 140 || sp.x > vw - 140 || sp.y < 140 || sp.y > vh - 180) continue;
        let cellBestDelta = -999;
        for (const [ox, oy] of [[0, 0], [-14, 0], [14, 0], [0, -10], [0, 10], [-18, -12], [18, 12]]) {
          const dL = lumaAt(imgOn, sp.x + ox, sp.y + oy) - lumaAt(imgOff, sp.x + ox, sp.y + oy);
          if (dL > cellBestDelta) cellBestDelta = dL;
        }
        if (cellBestDelta < 2.0) sunkStreetCellsCount++;
        sumVeilDelta += cellBestDelta;
        veilSamples++;
      }
      const veilDeltaLuma = veilSamples > 0 ? +(sumVeilDelta / veilSamples).toFixed(2) : 0;

      // Measure dash peak delta over asphalt along reachable interior street borders
      let bestDashDelta = 0;
      for (const m of openStreetCells) {
        const hasRight = openStreetCells.some((o) => o.x === m.x + 1 && o.y === m.y);
        if (!hasRight) continue;
        for (let t = 0.20; t <= 0.80; t += 0.04) {
          const sp = r3.camera.projectToScreen((m.x + 1.0) * 2.0, 0.042, (m.y + t) * 2.0, vw, vh);
          if (!sp || !sp.visible || sp.x < 140 || sp.x > vw - 140 || sp.y < 140 || sp.y > vh - 180) continue;
          const dL = lumaAt(imgOn, sp.x, sp.y) - lumaAt(imgOff, sp.x, sp.y);
          if (dL > bestDashDelta) bestDashDelta = dL;
        }
      }

      return {
        usesSampleGroundY,
        flatPlaneYM: +(pMinY || 0).toFixed(4),
        perimVertCount: pCnt,
        gridStreetVertCount: gCnt,
        cutFloorVertCountWhenOff,
        perimYVariance,
        gridStreetYVariance,
        streetYVariance,
        maxWaveDeviationPx: +maxWaveDeviationPx.toFixed(4),
        checkedLinesCount: lineChecks.length,
        lineChecks,
        testedStreetCells: veilSamples,
        sunkStreetCellsCount,
        veilDeltaLuma,
        dashDeltaLuma: +bestDashDelta.toFixed(2)
      };
    });

    report.assert2FlatStraightLinesAndStreetReadability = flatAndStreetAudit;
    assertCheck(!flatAndStreetAudit.usesSampleGroundY, '_updateFlatTacticalLinesDynamic3D must NOT use _sampleGroundY');
    assertCheck(flatAndStreetAudit.streetYVariance === 0, `Expected streetYVariance === 0, got ${flatAndStreetAudit.streetYVariance}`);
    assertCheck(flatAndStreetAudit.cutFloorVertCountWhenOff === 0, `Expected 0 cutaway floor verts when OFF, got ${flatAndStreetAudit.cutFloorVertCountWhenOff}`);
    assertCheck(flatAndStreetAudit.checkedLinesCount >= 4 && flatAndStreetAudit.maxWaveDeviationPx <= 0.30,
      `maxWaveDeviationPx=${flatAndStreetAudit.maxWaveDeviationPx} > 0.30px`);
    assertCheck(flatAndStreetAudit.testedStreetCells >= 8 && flatAndStreetAudit.sunkStreetCellsCount === 0,
      `Expected 0 sunk street cells, got ${flatAndStreetAudit.sunkStreetCellsCount}/${flatAndStreetAudit.testedStreetCells}`);
    assertCheck(flatAndStreetAudit.veilDeltaLuma >= 5.0 && flatAndStreetAudit.veilDeltaLuma <= 16.5,
      `veilDeltaLuma=${flatAndStreetAudit.veilDeltaLuma} out of +5..+16.5 range`);
    assertCheck(flatAndStreetAudit.dashDeltaLuma >= 9.0,
      `dashDeltaLuma=${flatAndStreetAudit.dashDeltaLuma} < +9.0`);

    // ── Assert #1: Independent `page.screenshot()` zero building dash bleed across 0°, 90°, 180°, 270°, SquadCam & 720p ──
    const bleed0 = await measureBuildingScreenBleedViaPageScreenshot(page, 'deg0');
    report.assert1ZeroBuildingDashBleedPageScreenshot.deg0 = bleed0;
    assertCheck(bleed0.testedBuildingPixels >= 20000, `deg0 insufficient building mask pixels: ${bleed0.testedBuildingPixels}`);
    assertCheck(bleed0.buildingScreenBleedPixels === 0 && bleed0.maxChannelDiff <= 1, `deg0 building bleed: ${JSON.stringify(bleed0)}`);

    for (const angName of ['deg90', 'deg180', 'deg270']) {
      await page.evaluate(() => { window.__gzLoop.rotateCameraStep(1); });
      await page.waitForFunction(() => {
        const c = window.__gzLoop?.renderer?.renderer3d?.camera;
        return Boolean(c && Math.abs((c.yaw || 0) - (c.targetYaw ?? c.yaw ?? 0)) < 1e-4 && !c._cardinalStepAnim?.active);
      }, null, { timeout: 5000 }).catch(() => {});
      await sleep(800);
      const bRes = await measureBuildingScreenBleedViaPageScreenshot(page, angName);
      report.assert1ZeroBuildingDashBleedPageScreenshot[angName] = bRes;
      assertCheck(bRes.testedBuildingPixels >= 20000, `${angName} insufficient building mask pixels: ${bRes.testedBuildingPixels}`);
      assertCheck(bRes.buildingScreenBleedPixels === 0 && bRes.maxChannelDiff <= 1, `${angName} building bleed: ${JSON.stringify(bRes)}`);
    }

    // Rotate 1 more step back to exact 0°
    await page.evaluate(() => { window.__gzLoop.rotateCameraStep(1); });
    await sleep(850);

    // ── Assert #3: Cutaway OFF -> ON -> OFF cycle + `ШТАБ` label (`|deltaX| <= 1.5 px`) ──
    await page.evaluate(() => { window.__gzLoop.toggleGlobalBuildingCutaway(true); });
    await sleep(650);
    const cropOnBuf = CAPTURE_SHOTS ? await page.screenshot({ clip: avenuePairClip, type: 'png' }) : null;

    const cutawayOnCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      loop.renderer.render(s, loop.uiState || {});
      return {
        cutFloorVertCountWhenOn: r3._terrainGridCutFloorVertCount || 0
      };
    });
    assertCheck(cutawayOnCheck.cutFloorVertCountWhenOn >= 6, `Expected cutaway room floor verts when ON, got ${cutawayOnCheck.cutFloorVertCountWhenOn}`);

    await page.evaluate(() => { window.__gzLoop.toggleGlobalBuildingCutaway(false); });
    await sleep(650);
    const postRestoreBleed = await measureBuildingScreenBleedViaPageScreenshot(page, 'postCutawayRestore');
    assertCheck(postRestoreBleed.buildingScreenBleedPixels === 0 && postRestoreBleed.maxChannelDiff <= 1,
      `postCutawayRestore building bleed: ${JSON.stringify(postRestoreBleed)}`);

    const hqCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const vw = Math.max(1, r3.viewW || window.innerWidth);
      const vh = Math.max(1, r3.viewH || window.innerHeight);
      loop.renderer.render(s, loop.uiState || {});
      const el = document.getElementById('hud6a-hq-world-label');
      const hqDiag = r3.getHqBunkerDimensionsDiagnostics?.(s);
      if (!el || !hqDiag?.worldBox3) return { ok: false };
      const cs = getComputedStyle(el);
      const rect = el.getBoundingClientRect();
      const wb = hqDiag.worldBox3;
      const hqCx = (wb.min[0] + wb.max[0]) * 0.5;
      const hqCz = (wb.min[2] + wb.max[2]) * 0.5;
      const hqGy = typeof r3._sampleGroundY === 'function' ? r3._sampleGroundY(hqCx, hqCz) : wb.min[1];
      const sp = r3.camera.projectToScreen(hqCx, hqGy + 1.18, hqCz, vw, vh);
      const deltaX = (rect.left + rect.width * 0.5) - (sp?.x ?? 0);
      return {
        ok: true,
        visible: !el.classList.contains('hidden') && cs.display !== 'none' && parseFloat(cs.opacity || '1') > 0.85,
        text: (el.textContent || '').trim(),
        deltaX: +deltaX.toFixed(2)
      };
    });
    report.assert3CutawayCycleAndHq230 = {
      cutFloorVertCountWhenOn: cutawayOnCheck.cutFloorVertCountWhenOn,
      postRestoreBuildingScreenBleedPixels: postRestoreBleed.buildingScreenBleedPixels,
      postRestoreMaxChannelDiff: postRestoreBleed.maxChannelDiff,
      hq230Preserved: hqCheck
    };
    assertCheck(hqCheck.ok && hqCheck.visible && (hqCheck.text === 'ШТАБ' || hqCheck.text === 'HQ') && Math.abs(hqCheck.deltaX) <= 1.5,
      `HQ 2.30 label regression: ${JSON.stringify(hqCheck)}`);

    if (CAPTURE_SHOTS && cropOffBuf && cropOnBuf) {
      const offB64 = cropOffBuf.toString('base64');
      const onB64 = cropOnBuf.toString('base64');
      const pairPngB64 = await page.evaluate(async ([a64, b64]) => {
        const load = (src) => new Promise((res) => { const im = new Image(); im.onload = () => res(im); im.src = 'data:image/png;base64,' + src; });
        const [imA, imB] = await Promise.all([load(a64), load(b64)]);
        const gap = 8, headerH = 32;
        const cv = document.createElement('canvas');
        cv.width = imA.width + imB.width + gap;
        cv.height = Math.max(imA.height, imB.height) + headerH;
        const c = cv.getContext('2d');
        c.fillStyle = '#090d14';
        c.fillRect(0, 0, cv.width, cv.height);
        c.fillStyle = '#e8eef5';
        c.font = 'bold 13px sans-serif';
        c.fillText('СРЕЗ ЗДАНИЙ: ВЫКЛ (LEQUAL + STENCIL 0x07, 0 пунктира на домах)', 12, 21);
        c.fillText('СРЕЗ ЗДАНИЙ: ВКЛ (чистые плоские полы открытых комнат)', imA.width + gap + 12, 21);
        c.drawImage(imA, 0, headerH);
        c.drawImage(imB, imA.width + gap, headerH);
        return cv.toDataURL('image/png').split(',')[1];
      }, [offB64, onB64]);
      const pPair = path.join(OUT_DIR, 'pair_crop_cutaway_off_vs_on.png');
      fs.writeFileSync(pPair, Buffer.from(pairPngB64, 'base64'));
      report.screenshots.pairCropCutawayOffVsOn = pPair;
    }

    // Overview p95 frame time (120 rAF frames)
    const ovP95 = await page.evaluate(() => new Promise((resolve) => {
      const dts = [];
      let last = performance.now(), n = 0;
      const tick = (now) => {
        if (n > 0) dts.push(now - last);
        last = now;
        if (++n < 121) requestAnimationFrame(tick);
        else {
          dts.sort((a, b) => a - b);
          resolve(+dts[Math.floor(dts.length * 0.95)].toFixed(2));
        }
      };
      requestAnimationFrame(tick);
    }));
    report.perfAndInvariants.overviewP95FrameMs = ovP95;
    assertCheck(ovP95 <= 17.0, `Overview p95FrameMs=${ovP95}ms > 17.0ms`);

    // ── SquadCam `page.screenshot()` building bleed check + screenshot + SquadCam p95 ──
    await page.evaluate(() => {
      const btn = document.getElementById('hud6a-cam-mode-btn');
      btn?.click();
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 10000 });
    await sleep(400);

    const bleedSq = await measureBuildingScreenBleedViaPageScreenshot(page, 'squadCam');
    report.assert1ZeroBuildingDashBleedPageScreenshot.squadCam = bleedSq;
    assertCheck(bleedSq.testedBuildingPixels >= 20000, `SquadCam insufficient building mask pixels: ${bleedSq.testedBuildingPixels}`);
    assertCheck(bleedSq.buildingScreenBleedPixels === 0 && bleedSq.maxChannelDiff <= 1, `SquadCam building bleed: ${JSON.stringify(bleedSq)}`);

    if (CAPTURE_SHOTS) {
      const pSq = path.join(OUT_DIR, 'squadcam_building_plinth_corner.png');
      await page.screenshot({ path: pSq, type: 'png' });
      report.screenshots.squadCamBuildingPlinthCorner = pSq;
    }

    const sqP95 = await page.evaluate(() => new Promise((resolve) => {
      const dts = [];
      let last = performance.now(), n = 0;
      const tick = (now) => {
        if (n > 0) dts.push(now - last);
        last = now;
        if (++n < 121) requestAnimationFrame(tick);
        else {
          dts.sort((a, b) => a - b);
          resolve(+dts[Math.floor(dts.length * 0.95)].toFixed(2));
        }
      };
      requestAnimationFrame(tick);
    }));
    report.perfAndInvariants.squadCamP95FrameMs = sqP95;
    assertCheck(sqP95 <= 17.0, `SquadCam p95FrameMs=${sqP95}ms > 17.0ms`);

    // Exit SquadCam and verify 1280x720 `page.screenshot()` building bleed
    await page.evaluate(() => { document.getElementById('hud6a-cam-mode-btn')?.click(); });
    await sleep(1050);
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(450);
    const bleed720 = await measureBuildingScreenBleedViaPageScreenshot(page, 'overview720p');
    report.assert1ZeroBuildingDashBleedPageScreenshot.overview720p = bleed720;
    assertCheck(bleed720.testedBuildingPixels >= 8000, `720p insufficient building mask pixels: ${bleed720.testedBuildingPixels}`);
    assertCheck(bleed720.buildingScreenBleedPixels === 0 && bleed720.maxChannelDiff <= 1, `720p building bleed: ${JSON.stringify(bleed720)}`);

    report.perfAndInvariants.consoleErrorsCount = consoleErrors.length;
    report.perfAndInvariants.pageErrorsCount = pageErrors.length;
    if (consoleErrors.length > 0) report.perfAndInvariants.consoleErrors = consoleErrors;
    if (pageErrors.length > 0) report.perfAndInvariants.pageErrors = pageErrors;
    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

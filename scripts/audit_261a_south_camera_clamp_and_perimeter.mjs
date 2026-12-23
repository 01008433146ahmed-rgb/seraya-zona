import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=261a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_261a_local_verify');
const EXPECT_V = process.argv[4] || '261a';
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngRgba(buf) {
  let pos = 8;
  let width = 0, height = 0, colorType = 0;
  const idats = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const rgba = new Uint8Array(width * height * 4);
  const prevRow = new Uint8Array(stride);
  const curRow = new Uint8Array(stride);
  let rOff = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[rOff++];
    for (let i = 0; i < stride; i++) {
      const x = raw[rOff++];
      const a = i >= bpp ? curRow[i - bpp] : 0;
      const b = prevRow[i];
      const c = i >= bpp ? prevRow[i - bpp] : 0;
      if (filter === 0) curRow[i] = x;
      else if (filter === 1) curRow[i] = (x + a) & 255;
      else if (filter === 2) curRow[i] = (x + b) & 255;
      else if (filter === 3) curRow[i] = (x + ((a + b) >> 1)) & 255;
      else if (filter === 4) curRow[i] = (x + paethPredictor(a, b, c)) & 255;
    }
    prevRow.set(curRow);
    for (let x = 0; x < width; x++) {
      const si = x * bpp;
      const di = (y * width + x) * 4;
      rgba[di] = curRow[si];
      rgba[di + 1] = curRow[si + 1];
      rgba[di + 2] = curRow[si + 2];
      rgba[di + 3] = bpp === 4 ? curRow[si + 3] : 255;
    }
  }
  return { width, height, rgba };
}

function rgbAt(img, x, y) {
  const ix = Math.max(0, Math.min(img.width - 1, Math.round(x)));
  const iy = Math.max(0, Math.min(img.height - 1, Math.round(y)));
  const o = (iy * img.width + ix) * 4;
  return [img.rgba[o], img.rgba[o + 1], img.rgba[o + 2]];
}

function lumaOfRgb([r, g, b]) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

async function measureP95FrameMs(page, sampleFrames = 85) {
  return page.evaluate((n) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    let warm = 10;
    function step(now) {
      const dt = now - last;
      last = now;
      if (warm > 0) warm--;
      else dts.push(dt);
      if (dts.length < n) requestAnimationFrame(step);
      else {
        dts.sort((a, b) => a - b);
        const idx = Math.min(dts.length - 1, Math.floor(dts.length * 0.95));
        resolve(+(dts[idx] || 0).toFixed(2));
      }
    }
    requestAnimationFrame(step);
  }), sampleFrames);
}

async function sampleFenceScreenProjection(page) {
  return page.evaluate(() => {
    const loop = window.__gzLoop;
    const st = loop.state;
    const r3 = loop.renderer.renderer3d;
    const S = 2.0;
    const worldW = (st.width || 18) * S;
    const worldH = (st.height || 14) * S;
    const zSouthFence = worldH + 0.39;
    const zSouthAnchor = worldH + 1.54;
    const rect = r3.canvas.getBoundingClientRect();
    const vh = Math.max(1, rect.height || window.innerHeight);

    const projNormY = (wx, wy, wz) => {
      const m = r3.camera.vpMat;
      const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
      const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
      if (cw <= 0.05) return null;
      const ndcY = cy / cw;
      const screenY = rect.top + (0.5 - ndcY * 0.5) * rect.height;
      return +(screenY / vh).toFixed(4);
    };

    const refX = Math.max(2.0, Math.min(worldW - 2.0, r3.camera.targetX || worldW * 0.5));
    const fenceNormY = projNormY(refX, 0.42, zSouthFence);
    const anchorNormY = projNormY(refX, 0.22, zSouthAnchor);

    const sel = st.units?.find((u) => u && u.uid === st.selectedUnitId);
    const unitNormY = sel ? projNormY((sel.x + 0.5) * S, 0.45, (sel.y + 0.5) * S) : null;

    return {
      fenceNormY,
      anchorNormY,
      unitNormY,
      camTargetX: +(r3.camera.targetX || 0).toFixed(2),
      camTargetZ: +(r3.camera.targetZ || 0).toFixed(2),
      camDist: +(r3.camera.distance || 0).toFixed(2)
    };
  });
}

async function runViewportClampSuite(page, label) {
  const callsigns = ['ШТ-2', 'ТНК-1', 'ТНК-2', 'БТР', 'МН-1', 'БПЛА-1', 'РЭБ'];
  const unitChecks = {};

  // Ensure default zoom (22.40m) first via canonical setOverviewOpticalAnchor
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    const r3 = loop.renderer.renderer3d;
    const b = r3.getOverviewZoomBounds(loop.state);
    r3.setOverviewOpticalAnchor(18.0, 0.45, 21.0, {
      immediate: true,
      dist: b.startDist,
      pitch: 0.72,
      yaw: 0
    });
  });
  await sleep(180);

  for (const cs of callsigns) {
    const clicked = await page.evaluate((targetCs) => {
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const el = tiles.find((t) => t.dataset.callsign === targetCs);
      if (!el) return false;
      el.click();
      return true;
    }, cs);
    if (!clicked) continue;
    // Check mid-glide AND settled pose so smooth spring never overshoots south during transition!
    await sleep(220);
    const midPose = await sampleFenceScreenProjection(page);
    await sleep(650);
    const settledPose = await sampleFenceScreenProjection(page);
    unitChecks[cs] = { midFenceNormY: midPose.fenceNormY, ...settledPose };
  }

  // Attempt aggressive southward pan by mouse drag AND keyboard 'S' across zoom min / default / max
  const zoomModes = ['default', 'min', 'max'];
  const zoomChecks = {};
  for (const zm of zoomModes) {
    await page.evaluate((mode) => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const b = r3.getOverviewZoomBounds(loop.state);
      const targetD = mode === 'min' ? b.minDist : (mode === 'max' ? b.maxDist : b.startDist);
      const targetP = targetD > 22.4 ? (0.72 + ((targetD - 22.4) / Math.max(1.0, b.maxDist - 22.4)) * 0.08) : 0.72;
      r3.setOverviewOpticalAnchor(r3._overviewAnchorPos[0] || 22.0, 0.45, r3._overviewAnchorPos[2] || 24.0, {
        immediate: true,
        dist: targetD,
        pitch: targetP,
        yaw: 0
      });
    }, zm);
    await sleep(160);

    // Drag mouse upward (pulling map up -> trying to move camera southward into wasteland)
    const vp = page.viewportSize();
    const cx = Math.round(vp.width * 0.5);
    const cy = Math.round(vp.height * 0.55);
    await page.mouse.move(cx, cy);
    await page.mouse.down({ button: 'left' });
    await page.mouse.move(cx, cy - 260, { steps: 8 });
    await page.mouse.up({ button: 'left' });
    // Also spam KeyS 10 times to try to push camera south
    for (let k = 0; k < 10; k++) {
      await page.keyboard.press('KeyS');
    }
    await sleep(500);
    zoomChecks[zm] = await sampleFenceScreenProjection(page);
  }

  return { label, unitChecks, zoomChecks };
}

async function run() {
  const failures = [];
  const consoleErrors = [];
  const pageErrors = [];
  const cdnHits = [];
  const assertCheck = (cond, msg) => {
    if (!cond) failures.push(msg);
  };

  const report = {
    ok: false,
    stage: '261a',
    url: TARGET_URL,
    cacheBustVerified: false,
    perimeterMeta: {},
    southStripPhotometry: {},
    clamp1080p: {},
    clamp720p: {},
    squadCamCheck: {},
    perf: {},
    screenshots: {},
    cdnHitsCount: 0,
    consoleErrorsCount: 0,
    pageErrorsCount: 0,
    failures
  };

  const browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('favicon.ico')) consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const loadedUrls = [];
    const targetOrigin = new URL(TARGET_URL).origin;
    page.on('request', (req) => {
      const u = req.url();
      if ((u.startsWith('http://') || u.startsWith('https://')) && !u.startsWith(targetOrigin)) {
        cdnHits.push(u);
      }
    });

    if (TARGET_URL.startsWith('http://127.0.0.1:8765')) {
      let activeLocalReqs = 0;
      const waitQueue = [];
      const acquireSlot = () => activeLocalReqs < 2 ? (activeLocalReqs++, Promise.resolve()) : new Promise((r) => waitQueue.push(r));
      const releaseSlot = () => {
        activeLocalReqs = Math.max(0, activeLocalReqs - 1);
        if (waitQueue.length > 0 && activeLocalReqs < 2) { activeLocalReqs++; waitQueue.shift()(); }
      };
      await page.route('http://127.0.0.1:8765/**', async (route) => {
        const reqUrl = route.request().url();
        await acquireSlot();
        try {
          let resp = null;
          for (let i = 0; i < 3; i++) {
            try { resp = await fetch(reqUrl); break; } catch (e) { if (i === 2) throw e; await sleep(40 * (i + 1)); }
          }
          const buf = Buffer.from(await resp.arrayBuffer());
          const headers = {};
          resp.headers.forEach((v, k) => { headers[k] = v; });
          if (reqUrl.includes('/src/') || reqUrl.includes('/styles/')) loadedUrls.push(reqUrl);
          await route.fulfill({ status: resp.status, headers, body: buf });
        } catch (_e) {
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
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });
    await page.evaluate(() => {
      try { localStorage.removeItem('gz_prestart_bakhmut_v1'); } catch (_e) {}
    });
    await sleep(300);

    const hasV = loadedUrls.some((u) => u.includes(`main.js?v=${EXPECT_V}`)) && loadedUrls.some((u) => u.includes(`main.css?v=${EXPECT_V}`));
    report.cacheBustVerified = hasV;
    assertCheck(hasV, `Expected ?v=${EXPECT_V} in loaded assets`);

    await page.click('#menu-route-bakhmut');
    await sleep(250);
    await page.click('#pst-deploy-btn');
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzPerimeter261aMeta?.stage === '261a'
    ), null, { timeout: 40000 });

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.renderer?.renderer3d?.flyover?.active) loop.renderer.renderer3d.flyover.cancel();
      const bguide = document.getElementById('battle-guide-modal');
      if (bguide && !bguide.classList.contains('hidden')) document.getElementById('bguide-battle-btn')?.click();
      loop.toggleGlobalBuildingCutaway?.(false);
    });
    await sleep(1600);

    // 1) Perimeter & South Wasteland Mesh Telemetry Assertions
    const pMeta = await page.evaluate(() => window.__gzPerimeter261aMeta || {});
    report.perimeterMeta = pMeta;
    assertCheck(pMeta.southBehindFenceRawBoxesCount === 0, `southBehindFenceRawBoxesCount=${pMeta.southBehindFenceRawBoxesCount} !== 0`);
    assertCheck(pMeta.avenueSideBlockingFenceSegments === 0, `avenueSideBlockingFenceSegments=${pMeta.avenueSideBlockingFenceSegments} !== 0`);

    // 2) Capture Screenshot #1: overview_select_tnk1_clamped_261a.png (ТНК-1 selected in Overview)
    await page.evaluate(() => {
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'ТНК-1')?.click();
    });
    await sleep(950);
    await page.mouse.move(10, 10);
    await sleep(150);
    const shotTnk1 = path.join(OUT_DIR, `overview_select_tnk1_clamped_${EXPECT_V}.png`);
    const tnk1Buf = await page.screenshot({ path: shotTnk1, type: 'png' });
    report.screenshots.overviewSelectTnk1Clamped = shotTnk1;

    // Measure narrow dark-anthracite strip between south fence boulders and top of bottom HUD (`y = 918..942`, `x = 340..1580`)
    const tnk1Img = decodePngRgba(tnk1Buf);
    const stripLumas = [];
    for (const y of [920, 928, 936]) {
      for (let x = 340; x <= 1580; x += 24) {
        const l = lumaOfRgb(rgbAt(tnk1Img, x, y));
        if (l >= 13.0 && l <= 24.5) stripLumas.push(l);
      }
    }
    const meanSouthStripLuma = stripLumas.length
      ? +(stripLumas.reduce((s, v) => s + v, 0) / stripLumas.length).toFixed(2)
      : 0;
    report.southStripPhotometry = { samples: stripLumas.length, meanSouthStripLuma };
    assertCheck(stripLumas.length >= 20 && meanSouthStripLuma >= 16.0 && meanSouthStripLuma <= 21.0, `meanSouthStripLuma=${meanSouthStripLuma} outside [16.0..21.0]`);

    // 3) Capture Screenshot #2: overview_select_reb_clamped_261a.png (РЭБ selected in Overview)
    await page.evaluate(() => {
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'РЭБ')?.click();
    });
    await sleep(950);
    await page.mouse.move(10, 10);
    await sleep(150);
    const shotReb = path.join(OUT_DIR, `overview_select_reb_clamped_${EXPECT_V}.png`);
    await page.screenshot({ path: shotReb, type: 'png' });
    report.screenshots.overviewSelectRebClamped = shotReb;

    // 4) Capture Screenshot #3: overview_open_avenue_flanks_261a.png (Wide Overview showing BOTH open West & East ends of Southern Avenue)
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const worldW = (loop.state.width || 18) * 2.0;
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
      r3.setOverviewOpticalAnchor(worldW * 0.5, 0.45, 22.0, {
        immediate: true,
        dist: 28.0,
        pitch: 0.77,
        yaw: 0
      });
    });
    await sleep(350);
    await page.mouse.move(10, 10);
    await sleep(120);
    const shotFlanks = path.join(OUT_DIR, `overview_open_avenue_flanks_${EXPECT_V}.png`);
    await page.screenshot({ path: shotFlanks, type: 'png' });
    report.screenshots.overviewOpenAvenueFlanks = shotFlanks;

    // 5) Full 1920x1080 Unit & Zoom South-Clamp Matrix
    const c1080 = await runViewportClampSuite(page, '1920x1080');
    report.clamp1080p = c1080;
    for (const [cs, res] of Object.entries(c1080.unitChecks)) {
      assertCheck(res.fenceNormY >= 0.72 && res.fenceNormY <= 0.83, `1080p unit ${cs} fenceScreenY/vh=${res.fenceNormY} outside [0.72..0.83]`);
      assertCheck(res.midFenceNormY >= 0.72 && res.midFenceNormY <= 0.84, `1080p unit ${cs} mid-glide fenceScreenY/vh=${res.midFenceNormY} outside [0.72..0.84]`);
      assertCheck(res.anchorNormY >= 0.74, `1080p unit ${cs} anchorNormY=${res.anchorNormY} < 0.74`);
    }
    for (const [zm, res] of Object.entries(c1080.zoomChecks)) {
      assertCheck(res.fenceNormY >= 0.72 && res.fenceNormY <= 0.83, `1080p max-south pan @ zoom=${zm} fenceScreenY/vh=${res.fenceNormY} outside [0.72..0.83]`);
      assertCheck(res.anchorNormY >= 0.74, `1080p max-south pan @ zoom=${zm} anchorNormY=${res.anchorNormY} < 0.74`);
    }

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 85);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    // 6) SquadCam (`ОТ ОТРЯДА`) Freedom & Stability Verification on `ТНК-1` and `ШТ-2`
    const sqResults = {};
    for (const sqCs of ['ТНК-1', 'ШТ-2']) {
      await page.evaluate((cs) => {
        const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
        tiles.find((el) => el.dataset.callsign === cs)?.click();
      }, sqCs);
      await sleep(450);
      await page.click('#hud6a-cam-mode-btn');
      await sleep(750);
      const sqBeforeOrbit = await page.evaluate(() => {
        const r3 = window.__gzLoop.renderer.renderer3d;
        return {
          active: r3.isSquadCamActive(),
          eyeY: +(r3.camera.eyePos?.[1] || 0).toFixed(2),
          eyeZ: +(r3.camera.eyePos?.[2] || 0).toFixed(2)
        };
      });
      await page.evaluate(() => {
        window.__gzLoop.renderer?.adjustSquadCamOrbit?.(0.55, 0);
      });
      await sleep(280);
      const sqAfterOrbit = await page.evaluate(() => {
        const r3 = window.__gzLoop.renderer.renderer3d;
        return {
          active: r3.isSquadCamActive(),
          eyeY: +(r3.camera.eyePos?.[1] || 0).toFixed(2),
          eyeZ: +(r3.camera.eyePos?.[2] || 0).toFixed(2)
        };
      });
      await page.click('#hud6a-cam-mode-btn');
      await sleep(750);
      const backToOv = await sampleFenceScreenProjection(page);
      sqResults[sqCs] = { sqBeforeOrbit, sqAfterOrbit, backToOv };
      assertCheck(sqBeforeOrbit.active && sqAfterOrbit.active, `SquadCam failed to activate for ${sqCs}`);
      assertCheck(! (await page.evaluate(() => window.__gzLoop.renderer.renderer3d.isSquadCamActive())), `SquadCam failed to exit cleanly for ${sqCs}`);
      assertCheck(backToOv.fenceNormY >= 0.72 && backToOv.fenceNormY <= 0.83, `Overview restore after SquadCam(${sqCs}) fenceNormY=${backToOv.fenceNormY} outside [0.72..0.83]`);
    }
    report.squadCamCheck = sqResults;

    // 7) Full 1280x720 Unit & Zoom South-Clamp Matrix
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(450);
    const c720 = await runViewportClampSuite(page, '1280x720');
    report.clamp720p = c720;
    for (const [cs, res] of Object.entries(c720.unitChecks)) {
      assertCheck(res.fenceNormY >= 0.72 && res.fenceNormY <= 0.83, `720p unit ${cs} fenceScreenY/vh=${res.fenceNormY} outside [0.72..0.83]`);
      assertCheck(res.anchorNormY >= 0.74, `720p unit ${cs} anchorNormY=${res.anchorNormY} < 0.74`);
    }
    for (const [zm, res] of Object.entries(c720.zoomChecks)) {
      assertCheck(res.fenceNormY >= 0.72 && res.fenceNormY <= 0.83, `720p max-south pan @ zoom=${zm} fenceScreenY/vh=${res.fenceNormY} outside [0.72..0.83]`);
      assertCheck(res.anchorNormY >= 0.74, `720p max-south pan @ zoom=${zm} anchorNormY=${res.anchorNormY} < 0.74`);
    }

    report.perf.viewport720pP95Ms = await measureP95FrameMs(page, 70);
    assertCheck(report.perf.viewport720pP95Ms <= 17.0, `720p p95=${report.perf.viewport720pP95Ms} > 17.0`);

    report.cdnHitsCount = cdnHits.length;
    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(cdnHits.length === 0, `External CDN hits: ${cdnHits.join(', ')}`);
    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, `audit_${EXPECT_V}_report.json`), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

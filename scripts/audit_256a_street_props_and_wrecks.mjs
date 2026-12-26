import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=256a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_256a_local_verify');
const EXPECT_V = process.argv[4] || '256a';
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
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idats = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  if (bitDepth !== 8 || (colorType !== 6 && colorType !== 2)) {
    throw new Error(`Unsupported PNG format bitDepth=${bitDepth} colorType=${colorType}`);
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

async function measureP95FrameMs(page, sampleFrames = 90) {
  return page.evaluate((n) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    let warm = 12;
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
    url: TARGET_URL,
    cacheBustVerified: false,
    streetProps256a: {},
    photometry: {},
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
      window.__gzStreetProps256aMeta?.stage === '256a'
    ), null, { timeout: 40000 });

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.renderer?.renderer3d?.flyover?.active) loop.renderer.renderer3d.flyover.cancel();
      const bguide = document.getElementById('battle-guide-modal');
      if (bguide && !bguide.classList.contains('hidden')) document.getElementById('bguide-battle-btn')?.click();
      loop.toggleGlobalBuildingCutaway?.(false);
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
    });
    await sleep(2200);
    await page.mouse.move(10, 10);
    await sleep(220);

    // Screenshot #1: overview_full_street_props_256a.png
    const shot1Path = path.join(OUT_DIR, `overview_full_street_props_${EXPECT_V}.png`);
    const ovBuf = await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.overviewFullStreetProps = shot1Path;
    const ovImg = decodePngRgba(ovBuf);

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 95);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    // Extract Stage 2.56 telemetry + Overview screen projections of GOST signs & charred car wrecks
    const ovProj = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const meta = window.__gzStreetProps256aMeta;
      const project = (wx, wy, wz) => {
        const m = r3.camera.vpMat;
        const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
        const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
        const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
        if (cw <= 0.05) return null;
        const ndcX = cx / cw, ndcY = cy / cw;
        if (Math.abs(ndcX) > 0.94 || Math.abs(ndcY) > 0.84) return null;
        const rect = r3.canvas.getBoundingClientRect();
        return {
          x: rect.left + (ndcX * 0.5 + 0.5) * rect.width,
          y: rect.top + (0.5 - ndcY * 0.5) * rect.height
        };
      };

      const signScreenPts = [];
      for (const sg of (meta.gostSigns || [])) {
        const pt = project(sg.cx, sg.shieldTopY || 1.17, sg.cz);
        if (pt && pt.y > 95 && pt.y < 930) signScreenPts.push({ ...pt, signKind: sg.signKind });
      }
      const carScreenPts = [];
      for (const cr of (meta.burnedCars || [])) {
        const pt = project(cr.cx, 0.25, cr.cz);
        if (pt && pt.y > 95 && pt.y < 930) carScreenPts.push({ ...pt, zone: cr.zone });
      }
      return { meta, signScreenPts, carScreenPts };
    });

    const m256 = ovProj.meta;
    report.streetProps256a = {
      stage: m256.stage,
      trafficLightsCount: m256.trafficLightsCount,
      tiltedTrafficLightsCount: m256.tiltedTrafficLightsCount,
      standbyAmberTrafficLightsCount: m256.standbyAmberTrafficLightsCount,
      northTrafficLightsCount: m256.northTrafficLightsCount,
      gostSignsCount: m256.gostSignsCount,
      northGostSignsCount: m256.northGostSignsCount,
      gostSignKinds: Array.from(new Set((m256.gostSigns || []).map((s) => s.signKind))),
      fbsPairsCount: m256.fbsPairsCount,
      fbsBlocksTotalCount: m256.fbsBlocksTotalCount,
      burnedCarsCount: m256.burnedCarsCount,
      unitPropCollisionCount: m256.unitPropCollisionCount,
      walkableCellCenterOverlapCount: m256.walkableCellCenterOverlapCount,
      warmCarVerticesCount: m256.warmCarVerticesCount,
      triangleCount: m256.triangleCount
    };

    assertCheck(m256.unitPropCollisionCount === 0, `unitPropCollisionCount=${m256.unitPropCollisionCount} !== 0`);
    assertCheck(m256.walkableCellCenterOverlapCount === 0, `walkableCellCenterOverlapCount=${m256.walkableCellCenterOverlapCount} !== 0`);
    assertCheck(m256.warmCarVerticesCount === 0, `warmCarVerticesCount=${m256.warmCarVerticesCount} !== 0`);
    assertCheck(m256.trafficLightsCount >= 4 && m256.trafficLightsCount <= 6, `trafficLightsCount=${m256.trafficLightsCount} outside [4..6]`);
    assertCheck(m256.tiltedTrafficLightsCount >= 1 && m256.tiltedTrafficLightsCount <= 2, `tiltedTrafficLightsCount=${m256.tiltedTrafficLightsCount} outside [1..2]`);
    assertCheck(m256.standbyAmberTrafficLightsCount >= 1 && m256.standbyAmberTrafficLightsCount <= 2, `standbyAmberTrafficLightsCount=${m256.standbyAmberTrafficLightsCount} outside [1..2]`);
    assertCheck(m256.northTrafficLightsCount >= 1, `Expected >= 1 northern traffic light, got ${m256.northTrafficLightsCount}`);
    assertCheck(m256.gostSignsCount >= 6 && m256.gostSignsCount <= 8, `gostSignsCount=${m256.gostSignsCount} outside [6..8]`);
    assertCheck(m256.northGostSignsCount >= 2, `Expected >= 2 northern GOST signs, got ${m256.northGostSignsCount}`);
    assertCheck(report.streetProps256a.gostSignKinds.length === 3, `Expected all 3 GOST sign kinds, got ${report.streetProps256a.gostSignKinds.join(',')}`);
    assertCheck(m256.fbsPairsCount >= 3 && m256.fbsPairsCount <= 4, `fbsPairsCount=${m256.fbsPairsCount} outside [3..4]`);
    assertCheck(m256.burnedCarsCount >= 2 && m256.burnedCarsCount <= 3, `burnedCarsCount=${m256.burnedCarsCount} outside [2..3]`);

    // Enter SquadCam for Screenshots #2 and #3 + close-up sign luma & burned car cold-palette pixel checks!
    await page.evaluate(() => {
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
      document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 12000 });

    // Screenshot #2: squadcam_crosswalk_signs_trafficlight_256a.png
    const sqSignProj = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const st = loop.state;
      const meta = window.__gzStreetProps256aMeta;
      const southTl = (meta.trafficLights || []).find((t) => t.zone === 'south') || meta.trafficLights?.[0];
      const tx = southTl ? southTl.cx : 12.5;
      const tz = southTl ? southTl.cz : 20.3;
      r3._debugCameraPoseOverride = {
        eye: [tx - 1.55, 2.25, tz + 3.95],
        look: [tx + 0.65, 1.25, tz - 0.15]
      };
      r3.resetBuildingCutawayImmediate?.();
      for (const b of (r3._buildings || [])) {
        if (!b || b.isOutskirts) continue;
        b.currentCut = 0;
        b.wantCut = false;
        b.currentHeight = b.fullHeight;
      }
      if (r3._squadOrbitCutKeys) r3._squadOrbitCutKeys.clear();
      if (r3._squadNearCameraFullCullKeys) r3._squadNearCameraFullCullKeys.clear();
      loop.renderer.render(st, loop.uiState || {});

      const project = (wx, wy, wz) => {
        const m = r3.camera.vpMat;
        const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
        const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
        const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
        if (cw <= 0.05) return null;
        const ndcX = cx / cw, ndcY = cy / cw;
        if (Math.abs(ndcX) > 0.94 || Math.abs(ndcY) > 0.84) return null;
        const rect = r3.canvas.getBoundingClientRect();
        return {
          x: rect.left + (ndcX * 0.5 + 0.5) * rect.width,
          y: rect.top + (0.5 - ndcY * 0.5) * rect.height
        };
      };
      const pts = [];
      for (const sg of (meta.gostSigns || [])) {
        const pt = project(sg.cx, sg.shieldTopY || 1.17, sg.cz);
        if (pt && pt.y > 80 && pt.y < 930) pts.push(pt);
      }
      return pts;
    });
    await sleep(180);
    const shot2Path = path.join(OUT_DIR, `squadcam_crosswalk_signs_trafficlight_${EXPECT_V}.png`);
    const sqSignBuf = await page.screenshot({ path: shot2Path, type: 'png' });
    report.screenshots.squadCamCrosswalkSignsTrafficLight = shot2Path;
    const sqSignImg = decodePngRgba(sqSignBuf);

    // Measure maxSignPixelLuma across BOTH Overview and close-up SquadCam sign shields (5x5 window around each shield center)
    let maxSignPixelLuma = 0;
    let signPixelsSampled = 0;
    const scanSignImg = (img, pts, halfWin) => {
      for (const pt of pts) {
        for (let dy = -halfWin; dy <= halfWin; dy += 2) {
          for (let dx = -halfWin; dx <= halfWin; dx += 2) {
            const lum = lumaOfRgb(rgbAt(img, pt.x + dx, pt.y + dy));
            if (lum > maxSignPixelLuma) maxSignPixelLuma = lum;
            signPixelsSampled++;
          }
        }
      }
    };
    scanSignImg(ovImg, ovProj.signScreenPts, 4);
    scanSignImg(sqSignImg, sqSignProj, 8);
    maxSignPixelLuma = +maxSignPixelLuma.toFixed(2);

    // Screenshot #3: squadcam_fbs_and_burned_car_256a.png
    const sqCarProj = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const st = loop.state;
      const meta = window.__gzStreetProps256aMeta;
      // Select left-flank or right-flank burned car paired closest with an FBS block pair in the illuminated zone!
      let bestCar = meta.burnedCars?.[0] || { cx: 0.33, cz: 20.0 };
      let bestFbs = meta.fbsPairs?.[0] || { cx: 1.92, cz: 19.8 };
      let bestDist = 999;
      for (const cr of (meta.burnedCars || [])) {
        if (cr.zone === 'north_enemy_shoulder') continue;
        for (const fb of (meta.fbsPairs || [])) {
          const d = Math.hypot(cr.cx - fb.cx, cr.cz - fb.cz);
          if (d < bestDist) {
            bestDist = d;
            bestCar = cr;
            bestFbs = fb;
          }
        }
      }
      const midX = (bestCar.cx * 0.58 + bestFbs.cx * 0.42);
      const midZ = (bestCar.cz * 0.58 + bestFbs.cz * 0.42);
      const inwardSignX = bestCar.cx < 18.0 ? 1 : -1;
      r3._debugCameraPoseOverride = {
        eye: [midX + inwardSignX * 2.65, 2.20, midZ + 2.55],
        look: [midX - inwardSignX * 0.15, 0.24, midZ - 0.10]
      };
      r3.resetBuildingCutawayImmediate?.();
      for (const b of (r3._buildings || [])) {
        if (!b || b.isOutskirts) continue;
        b.currentCut = 0;
        b.wantCut = false;
        b.currentHeight = b.fullHeight;
      }
      if (r3._squadOrbitCutKeys) r3._squadOrbitCutKeys.clear();
      if (r3._squadNearCameraFullCullKeys) r3._squadNearCameraFullCullKeys.clear();
      loop.renderer.render(st, loop.uiState || {});

      const m = r3.camera.vpMat;
      const rect = r3.canvas.getBoundingClientRect();
      const project = (wx, wy, wz) => {
        const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
        const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
        const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
        if (cw <= 0.05) return null;
        return {
          x: rect.left + ((cx / cw) * 0.5 + 0.5) * rect.width,
          y: rect.top + (0.5 - (cy / cw) * 0.5) * rect.height
        };
      };
      const carSamplePts = [];
      for (const dy of [0.16, 0.26, 0.40]) {
        for (const off of [-0.30, 0.0, 0.30]) {
          const c = Math.cos(bestCar.yaw || 0), s = Math.sin(bestCar.yaw || 0);
          const pt = project(bestCar.cx + off * c, dy, bestCar.cz - off * s);
          if (pt && pt.x > 60 && pt.x < 1860 && pt.y > 90 && pt.y < 910) carSamplePts.push(pt);
        }
      }
      return { bestCar, bestFbs, carSamplePts };
    });
    await sleep(180);
    const shot3Path = path.join(OUT_DIR, `squadcam_fbs_and_burned_car_${EXPECT_V}.png`);
    const sqCarBuf = await page.screenshot({ path: shot3Path, type: 'png' });
    report.screenshots.squadCamFbsAndBurnedCar = shot3Path;
    const sqCarImg = decodePngRgba(sqCarBuf);

    // Verify 0 brown/orange-rust pixels across the close-up burned car hull
    let warmRustCarPixels = 0;
    let sumCarR = 0, sumCarG = 0, sumCarB = 0, carPxCount = 0;
    for (const pt of sqCarProj.carSamplePts) {
      for (let dy = -4; dy <= 4; dy += 4) {
        for (let dx = -4; dx <= 4; dx += 4) {
          const [r, g, b] = rgbAt(sqCarImg, pt.x + dx, pt.y + dy);
          sumCarR += r; sumCarG += g; sumCarB += b;
          carPxCount++;
          if (r > b + 5 || (r > 40 && r > g * 1.15 && g > b * 1.15)) {
            warmRustCarPixels++;
          }
        }
      }
    }
    const meanCarR = carPxCount ? +(sumCarR / carPxCount).toFixed(2) : 0;
    const meanCarG = carPxCount ? +(sumCarG / carPxCount).toFixed(2) : 0;
    const meanCarB = carPxCount ? +(sumCarB / carPxCount).toFixed(2) : 0;

    report.photometry = {
      maxSignPixelLuma,
      signPixelsSampled,
      warmRustCarPixels,
      carPixelsSampled: carPxCount,
      meanCarR,
      meanCarG,
      meanCarB
    };

    assertCheck(signPixelsSampled >= 20, `Expected >= 20 GOST sign pixel samples, got ${signPixelsSampled}`);
    assertCheck(maxSignPixelLuma > 18 && maxSignPixelLuma <= 95, `maxSignPixelLuma=${maxSignPixelLuma} outside (18..95]`);
    assertCheck(carPxCount >= 15, `Expected >= 15 burned car pixel samples, got ${carPxCount}`);
    assertCheck(warmRustCarPixels === 0, `warmRustCarPixels=${warmRustCarPixels} !== 0`);
    assertCheck(meanCarR <= meanCarG && meanCarG <= meanCarB, `Expected cold ash-charcoal car R<=G<=B, got (${meanCarR},${meanCarG},${meanCarB})`);

    // Return to Overview and measure 1280x720 p95 <= 17.0 ms
    await page.evaluate(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      if (r3) {
        r3._debugCameraPoseOverride = null;
        if (r3.isSquadCamActive?.()) document.getElementById('hud6a-cam-mode-btn')?.click();
      }
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(750);
    report.perf.overview720pP95Ms = await measureP95FrameMs(page, 90);
    assertCheck(report.perf.overview720pP95Ms <= 17.0, `720p p95=${report.perf.overview720pP95Ms} > 17.0`);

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

  const reportPath = path.join(OUT_DIR, 'report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

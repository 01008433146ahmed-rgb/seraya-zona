import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=255a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_255a_local_verify');
const EXPECT_V = process.argv[4] || '255a';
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
    buildings255a: {},
    cutawayAudit: {},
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
      window.__gzBuildings255aMeta?.stage === '255a'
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

    // Screenshot #1: overview_buildings_hvac_255a.png
    const shot1Path = path.join(OUT_DIR, `overview_buildings_hvac_${EXPECT_V}.png`);
    const ovUncutBuf = await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.overviewBuildingsHvac = shot1Path;
    const ovUncutImg = decodePngRgba(ovUncutBuf);

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 95);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    // Gather Stage 2.55 telemetry + projected combat-zone facade & rooftop sample points
    const auditData = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const st = loop.state;
      const meta = window.__gzBuildings255aMeta;
      const project = (wx, wy, wz) => {
        const m = r3.camera.vpMat;
        const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
        const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
        const cw = m[3] * wx + m[7] * uy_safe(wy) + m[11] * wz + m[15];
        function uy_safe(v) { return v; }
        if (cw <= 0.05) return null;
        const ndcX = cx / cw;
        const ndcY = cy / cw;
        if (Math.abs(ndcX) > 0.90 || Math.abs(ndcY) > 0.80) return null;
        const rect = r3.canvas.getBoundingClientRect();
        return {
          x: rect.left + (ndcX * 0.5 + 0.5) * rect.width,
          y: rect.top + (0.5 - ndcY * 0.5) * rect.height
        };
      };

      const facadeWindowScreenPts = [];
      const upperRoofScreenPts = [];
      for (const b of (r3._buildings || [])) {
        if (!b || b.isOutskirts) continue;
        const fs = b.facadeSpec || { w: 1.48, d: 1.48, h: 3.6, floors: 4 };
        const h = fs.h || 3.6;
        const zFront = b.wz + (fs.d || 1.48) * 0.5 + 0.04;
        for (const fy of [0.35, 0.58, 0.80]) {
          for (const dx of [-0.42, 0.0, 0.42]) {
            const pt = project(b.wx + dx, (b.wy || 0) + h * fy, zFront);
            if (pt && pt.y > 95 && pt.y < 930) facadeWindowScreenPts.push(pt);
          }
        }
        const roofPt = project(b.wx, (b.wy || 0) + Math.max(2.4, h * 0.88), b.wz);
        if (roofPt && roofPt.y > 110 && roofPt.y < 880) upperRoofScreenPts.push(roofPt);
      }

      return { meta, facadeWindowScreenPts, upperRoofScreenPts };
    });

    const m255 = auditData.meta || {};
    let combatZoneYellowScreenPixels = 0;
    for (const pt of auditData.facadeWindowScreenPts) {
      const [r, g, b] = rgbAt(ovUncutImg, pt.x, pt.y);
      // Detect any bright peacetime yellow window pixel inside playable combat grid
      if (r > 130 && g > 98 && r > b * 1.48 && g > b * 1.25) {
        combatZoneYellowScreenPixels++;
      }
    }

    report.buildings255a = {
      ...m255,
      combatZoneYellowScreenPixels,
      facadeSamplesChecked: auditData.facadeWindowScreenPts.length
    };

    assertCheck(m255.combatZoneLitYellowWindows === 0, `combatZoneLitYellowWindows=${m255.combatZoneLitYellowWindows} !== 0`);
    assertCheck(m255.warmYellowBuildVerticesCount === 0, `warmYellowBuildVerticesCount=${m255.warmYellowBuildVerticesCount} !== 0`);
    assertCheck(m255.nearOutskirtsLitWindowsCount === 0, `nearOutskirtsLitWindowsCount=${m255.nearOutskirtsLitWindowsCount} !== 0`);
    assertCheck(combatZoneYellowScreenPixels === 0, `combatZoneYellowScreenPixels=${combatZoneYellowScreenPixels} !== 0`);
    assertCheck(m255.farOutskirtsAmberWindowsCount > 0, `Expected rare far outskirts amber windows > 0, got ${m255.farOutskirtsAmberWindowsCount}`);
    assertCheck(m255.sootPlumeRatio >= 0.35 && m255.sootPlumeRatio <= 0.45, `sootPlumeRatio=${m255.sootPlumeRatio} outside [0.35..0.45]`);
    assertCheck(m255.shrapnelPockmarksCount >= 60, `shrapnelPockmarksCount=${m255.shrapnelPockmarksCount} < 60`);
    assertCheck(m255.breachedBuildingsCount > 0, `breachedBuildingsCount=${m255.breachedBuildingsCount} <= 0`);
    assertCheck(m255.breachedBuildingsRatio >= 0.36 && m255.breachedBuildingsRatio <= 0.44, `breachedBuildingsRatio=${m255.breachedBuildingsRatio} outside [0.36..0.44]`);
    assertCheck(m255.cornerSlabBreachesCount > 0 && m255.parapetNotchBreachesCount > 0, `Expected both corner & parapet breaches`);
    assertCheck(m255.plinthRubbleTalusCount > 0 && m255.plinthRubbleChunksCount >= 30, `plinthRubbleChunksCount=${m255.plinthRubbleChunksCount} < 30`);
    assertCheck(m255.minRubbleDistFromWallM >= 0.35 && m255.maxRubbleDistFromWallM <= 0.75, `Rubble band [${m255.minRubbleDistFromWallM}..${m255.maxRubbleDistFromWallM}] outside [0.35..0.75]`);
    assertCheck(m255.minRubbleDistToAdjCellCenterM >= 0.45, `minRubbleDistToAdjCellCenterM=${m255.minRubbleDistToAdjCellCenterM} < 0.45`);
    assertCheck(m255.facadeAcUnitsCount >= 20, `facadeAcUnitsCount=${m255.facadeAcUnitsCount} < 20`);
    assertCheck(m255.roofExhaustUnitsCount >= 10, `roofExhaustUnitsCount=${m255.roofExhaustUnitsCount} < 10`);
    assertCheck(m255.roofVentShaftsCount >= 10, `roofVentShaftsCount=${m255.roofVentShaftsCount} < 10`);
    assertCheck(m255.roofHorizontalDuctsCount >= 8, `roofHorizontalDuctsCount=${m255.roofHorizontalDuctsCount} < 8`);
    assertCheck(m255.roofCylindricalFansCount >= 12, `roofCylindricalFansCount=${m255.roofCylindricalFansCount} < 12`);

    // Screenshot #2: squadcam_facade_ac_and_damage_255a.png — Frame a front-line breached multi-story apartment facade
    // in the illuminated central southern avenue showing Russian split-system AC units, soot plumes, corner/parapet breach & plinth rubble!
    await page.evaluate(() => {
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
      document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 12000 });

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const st = loop.state;
      const southStartGy = window.__gzRoadAuditMeta?.southStartGy ?? 10;
      // Pick the richest illuminated frontline building on southStartGy - 1 (gx in 4..13) with breach + facade AC units!
      let best = null;
      let bestScore = -1;
      for (const b of (r3._buildings || [])) {
        if (!b || b.isOutskirts) continue;
        if (b.gy < southStartGy - 2 || b.gy >= southStartGy) continue;
        if (b.gx < 3 || b.gx > 14) continue;
        const raw = st.grid?.[b.gy]?.[b.gx];
        void raw;
        const centerBias = 6.0 - Math.abs(b.gx - 8.5) * 0.55;
        const frontBias = (b.gy === southStartGy - 1) ? 8.0 : 2.0;
        const hBias = Math.min(5.0, b.fullHeight || 3.5);
        const score = frontBias + centerBias + hBias + (b.isDamaged ? 2 : 0);
        if (score > bestScore) {
          bestScore = score;
          best = b;
        }
      }
      // Prefer a frontline building that explicitly has hasAssaultBreach & facadeAcUnits in rawFullData
      for (const b of (r3._buildings || [])) {
        if (!b || b.isOutskirts || b.gy !== southStartGy - 1 || b.gx < 4 || b.gx > 13) continue;
        if ((b.rawFullData?.length || 0) > 2800 && Math.abs(b.gx - 8.5) <= 4.5) {
          best = b;
          break;
        }
      }
      const bx = best ? best.wx : 16.0;
      const bz = best ? best.wz : (southStartGy - 1) * 2.0 + 1.0;
      const bh = best ? Math.min(4.8, best.fullHeight || 4.2) : 4.2;
      r3._debugCameraPoseOverride = {
        eye: [bx - 1.95, 3.35, bz + 5.35],
        look: [bx + 0.25, bh * 0.42, bz + 0.55]
      };
      // Temporarily disable SquadCam auto-cutaway on this inspected facade so its full 3D AC units & roof breach render uncut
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
    });
    await sleep(180);
    const shot2Path = path.join(OUT_DIR, `squadcam_facade_ac_and_damage_${EXPECT_V}.png`);
    await page.screenshot({ path: shot2Path, type: 'png' });
    report.screenshots.squadCamFacadeAcAndDamage = shot2Path;

    // Return to Overview and enable global `СРЕЗ ЗДАНИЙ` (`cutaway`) for Screenshot #3 & floating artifact check!
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      r3._debugCameraPoseOverride = null;
      if (r3.isSquadCamActive?.()) {
        document.getElementById('hud6a-cam-mode-btn')?.click();
      }
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && !r3.isSquadCamActive?.() && !r3._camModeTrans?.active);
    }, null, { timeout: 12000 });

    await page.evaluate(() => {
      window.__gzLoop.toggleGlobalBuildingCutaway?.(true);
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      const tel = r3?.getGlobalCutawayTelemetry?.();
      if (!tel || !tel.globalCutawayActive || !tel.allBuildingsSliced) return false;
      for (const b of (r3._buildings || [])) {
        if (!b || b.isOutskirts) continue;
        if ((b.currentCut || 0) < 0.96) return false;
      }
      return true;
    }, null, { timeout: 10000 });
    await sleep(300);

    const shot3Path = path.join(OUT_DIR, `overview_cutaway_check_${EXPECT_V}.png`);
    const ovCutBuf = await page.screenshot({ path: shot3Path, type: 'png' });
    report.screenshots.overviewCutawayCheck = shot3Path;
    const ovCutImg = decodePngRgba(ovCutBuf);

    // Geometric + VBO + Crow/Wire audit of `СРЕЗ ЗДАНИЙ` (`floatingCutawayArtifacts === 0`)
    const cutawayAudit = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const cutTel = r3.getGlobalCutawayTelemetry?.() || {};
      let unCutPlayableCount = 0;
      let highCutBufVerticesCount = 0;
      let maxCutPlinthLocalY = 0;
      for (const b of (r3._buildings || [])) {
        if (!b || b.isOutskirts) continue;
        if ((b.currentCut || 0) < 0.94) unCutPlayableCount++;
        if ((b.maxCutY || 0) > maxCutPlinthLocalY) maxCutPlinthLocalY = +(b.maxCutY || 0).toFixed(4);
        if ((b.maxCutY || 0) > 0.451) highCutBufVerticesCount++;
      }
      let perchedRoofCrowsVisibleInCutaway = 0;
      for (let ci = 0; ci < (r3._crowCount || 0); ci++) {
        const c = r3._crows?.[ci];
        if (!c || !c.active || c.mode !== 'perch' || c._perchKind !== 'roof') continue;
        const gx = Math.floor(c.homeX / 2.0);
        const gy = Math.floor(c.homeZ / 2.0);
        if (r3.getBuildingCutawayFactor(gx, gy) <= 0.05) {
          perchedRoofCrowsVisibleInCutaway++;
        }
      }
      const bldgWiresHidden = !r3._rawBldgWiresArr || r3._rawBldgWiresArr.length === 0 || Boolean(r3._overheadWiresHiddenOnCutaway);
      const floatingCutawayArtifacts =
        unCutPlayableCount +
        highCutBufVerticesCount +
        perchedRoofCrowsVisibleInCutaway +
        (bldgWiresHidden ? 0 : 1);

      return {
        ...cutTel,
        unCutPlayableCount,
        highCutBufVerticesCount,
        maxCutPlinthLocalY,
        perchedRoofCrowsVisibleInCutaway,
        bldgWiresHidden,
        floatingCutawayArtifacts
      };
    });

    // Also verify visually that upper roofs/HVAC/AC points actually changed between uncut and cutaway screenshots
    let slicedScreenPointsChanged = 0;
    for (const pt of auditData.upperRoofScreenPts) {
      const lUncut = lumaOfRgb(rgbAt(ovUncutImg, pt.x, pt.y));
      const lCut = lumaOfRgb(rgbAt(ovCutImg, pt.x, pt.y));
      if (Math.abs(lUncut - lCut) >= 2.5) slicedScreenPointsChanged++;
    }
    cutawayAudit.upperRoofPointsSampled = auditData.upperRoofScreenPts.length;
    cutawayAudit.slicedScreenPointsChanged = slicedScreenPointsChanged;
    report.cutawayAudit = cutawayAudit;

    assertCheck(cutawayAudit.globalCutawayActive === true, `Expected globalCutawayActive=true`);
    assertCheck(cutawayAudit.allBuildingsSliced === true, `Expected allBuildingsSliced=true`);
    assertCheck(cutawayAudit.floatingCutawayArtifacts === 0, `floatingCutawayArtifacts=${cutawayAudit.floatingCutawayArtifacts} !== 0`);
    assertCheck(slicedScreenPointsChanged >= Math.max(5, Math.floor(auditData.upperRoofScreenPts.length * 0.45)), `Upper roofs did not visually slice in cutaway (${slicedScreenPointsChanged}/${auditData.upperRoofScreenPts.length})`);

    // Restore uncut Overview & verify 1280x720 p95 <= 17.0 ms
    await page.evaluate(() => {
      window.__gzLoop.toggleGlobalBuildingCutaway?.(false);
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(650);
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

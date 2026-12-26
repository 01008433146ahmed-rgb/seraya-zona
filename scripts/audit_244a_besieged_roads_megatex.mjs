/**
 * Stage 2.44 (?v=244a) Real-PNG Pixel Audit — 3D + 4096x4096 Canvas2D Besieged Russian Frontline Roads:
 *  - Assert #1: Open stone-grey asphalt brightness & flank uniformity:
 *      meanAsphaltLuma in [45..60], overviewSceneMeanLuma < 92,
 *      leftFlankMeanLuma >= 38, rightFlankMeanLuma >= 38,
 *      leftFlankRatio >= 0.78, rightFlankRatio >= 0.78,
 *      flankDarkPixelRatio (luma < 18) <= 0.020 (2.0%).
 *  - Assert #2: Neutral stone-grey spectrum (ZERO blue ink, ZERO orange rust):
 *      meanB - meanR in [-2.0 .. +8.5],
 *      orangeRustPixelRatio (R - B > 14) <= 0.002 across roads, craters & rear apron,
 *      maxCraterMeanRMinusB <= 10.0.
 *  - Assert #3: Wide light-grey Russian concrete sidewalks (0.78m avenues, 0.38m 2-cell corridors):
 *      meanSidewalkLuma in [65..88], (meanSidewalkLuma - meanAsphaltLuma) >= 15.0,
 *      curbToGutterDeltaLuma >= 28.0, southSidewalkVisiblePx >= 9 in 1080p Overview.
 *  - Assert #4: Crisp rectangular/stepped repair patches, glossy bitumen seams & 20..24 polygonal 3D craters:
 *      (p95AsphaltLuma - p05AsphaltLuma) >= 34.0, asphaltStdDevLuma in [8.5..16.0],
 *      maxAdjacentRowStripeJumpLuma <= 5.0, craterCount in [20..24], spawnCraterCollisions === 0 (>= 1.55m),
 *      >= 80% of visible Overview craters have minBowlLuma in [16..30], maxRimLuma >= 74, (maxRimLuma - minBowlLuma) >= 42.
 *  - Assert #5: 4096x4096 megatexture mipmaps + anisotropy >= 8 & razor-sharp SquadCam stability:
 *      10 static frames + forward drive: staticRoadFlickerPixels === 0, zFightingSpikes === 0,
 *      slopedRoadToPlinthTriangles === 0, intersectionCrossLineArtifacts === 0, streetYVariance === 0,
 *      p95FrameMs <= 17.0 ms (1080p Overview, 1080p SquadCam, 720p Overview), consoleErrors === 0.
 *  - Captures 4 mandatory screenshots (*_244a.png).
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=244a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_244a_local_verify');
const EXPECT_V = process.argv[4] || '244a';
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureP95FrameMs(page, numFrames = 100) {
  return await page.evaluate((frames) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    let n = 0;
    const tick = (now) => {
      if (n > 0) dts.push(now - last);
      last = now;
      if (++n <= frames) requestAnimationFrame(tick);
      else {
        const clean = dts.slice(4).sort((a, b) => a - b);
        const p95 = clean.length ? +clean[Math.min(clean.length - 1, Math.floor(clean.length * 0.95))].toFixed(2) : 16.7;
        resolve(p95);
      }
    };
    requestAnimationFrame(tick);
  }), numFrames);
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
    ok: false,
    url: TARGET_URL,
    cacheBustVerified: false,
    assert1BrightnessAndFlanks: {},
    assert2NeutralStoneGrey: {},
    assert3WideSidewalks: {},
    assert4PatchesAndCraters: {},
    assert5SquadCamAndMegatex: {},
    perf: {},
    screenshots: {},
    failures
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('favicon.ico')) consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const loadedUrls = [];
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
    await sleep(350);

    const hasV = loadedUrls.some((u) => u.includes(`main.js?v=${EXPECT_V}`)) && loadedUrls.some((u) => u.includes(`main.css?v=${EXPECT_V}`));
    report.cacheBustVerified = hasV;
    assertCheck(hasV, `Expected ?v=${EXPECT_V} in loaded assets`);

    // Enter Bakhmut battle via Main Menu -> Prestart Briefing -> DEPLOY
    await page.click('#menu-route-bakhmut');
    await sleep(250);
    await page.click('#pst-deploy-btn');
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?._cleanRoadsTelemetry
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
    await sleep(700);

    // Screenshot #1: Full 1080p Overview (with HUD & active move zone of ШТ-2)
    const shot1Path = path.join(OUT_DIR, `full_1080p_overview_megatex_${EXPECT_V}.png`);
    const shot1Buf = await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.full1080pOverview = shot1Path;

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 100);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `Overview 1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    // Clean Overview capture (__gzHideGroundOverlays = true + freeze ambient searchlights/lamp cones for pure ground pixel audit)
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = true;
      window.__gzFreezeAmbientFx = true;
    });
    await sleep(240);
    const shotCleanBuf = await page.screenshot({ type: 'png' });
    await page.evaluate(() => {
      window.__gzHideGroundOverlays = false;
      window.__gzFreezeAmbientFx = false;
    });
    await sleep(220);

    const metrics = await page.evaluate(async ({ b64Active, b64Clean }) => {
      const decodePng = async (b64) => {
        const blob = await (await fetch(`data:image/png;base64,${b64}`)).blob();
        const bmp = await createImageBitmap(blob);
        const cv = document.createElement('canvas');
        cv.width = bmp.width; cv.height = bmp.height;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bmp, 0, 0);
        bmp.close();
        return { w: cv.width, h: cv.height, data: ctx.getImageData(0, 0, cv.width, cv.height).data };
      };
      const imgA = await decodePng(b64Active);
      const imgC = await decodePng(b64Clean);

      const loop = window.__gzLoop;
      const st = loop.state;
      const r3 = loop.renderer.renderer3d;
      const tel = r3._cleanRoadsTelemetry || {};
      const W = st.width || 18, H = st.height || 14, S = 2.0;

      const proj = (wx, wy, wz) => {
        const p = r3.camera?.projectToScreen ? r3.camera.projectToScreen(wx, wy, wz, imgC.w, imgC.h) : null;
        if (!p || !p.visible || !Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
        return { x: Math.round(p.x), y: Math.round(p.y) };
      };
      const isHud = (x, y) => y < 118 || y > imgC.h - 138 || x < 18 || x > imgC.w - 18 || (x > imgC.w - 315 && y < 265) || (x < 330 && y > imgC.h - 245);
      const getRGB = (img, x, y) => {
        const cx = Math.max(0, Math.min(img.w - 1, x));
        const cy = Math.max(0, Math.min(img.h - 1, y));
        const i = (cy * img.w + cx) * 4;
        const r = img.data[i], g = img.data[i + 1], b = img.data[i + 2];
        return { r, g, b, luma: 0.2126 * r + 0.7152 * g + 0.0722 * b };
      };

      // Overall Overview scene mean luma (< 92)
      let sceneLumaSum = 0, sceneN = 0;
      for (let y = 120; y < imgA.h - 140; y += 6) {
        for (let x = 20; x < imgA.w - 20; x += 6) {
          sceneLumaSum += getRGB(imgA, x, y).luma;
          sceneN++;
        }
      }
      const overviewSceneMeanLuma = sceneN ? +(sceneLumaSum / sceneN).toFixed(2) : 0;

      // Build screen exclusion discs for 3D units, overhead unit badges, utility poles, and tall standing buildings occluding behind them
      const unitDiscs = [];
      for (const u of (st.units || [])) {
        if (!u || !u.alive) continue;
        const pb = proj((u.x + 0.5) * S, 0.45, (u.y + 0.5) * S);
        if (pb) unitDiscs.push({ x: pb.x, y: pb.y, r: u.typeId === 'hq_bunker' ? 82 : 56 });
        const pi = proj((u.x + 0.5) * S, 1.85, (u.y + 0.5) * S);
        if (pi) unitDiscs.push({ x: pi.x, y: pi.y, r: 36 });
      }
      const poleDiscs = [];
      for (const pp of (r3._streetPoles || [])) {
        if (!pp) continue;
        for (const hPole of [0.2, 1.4, 2.8, 4.2]) {
          const pl = proj(pp.x, hPole, pp.z);
          if (pl) poleDiscs.push({ x: pl.x, y: pl.y, r: 16 });
        }
      }
      for (const lp of (r3._streetLamps || [])) {
        if (!lp) continue;
        const pl = proj(lp.x, 0.25, lp.z);
        if (pl) poleDiscs.push({ x: pl.x, y: pl.y, r: 24 });
      }
      if (r3._stage3Anchors?.burningCar) {
        const bc = r3._stage3Anchors.burningCar;
        const pb = proj(bc.x, 0.5, bc.z);
        if (pb) unitDiscs.push({ x: pb.x, y: pb.y, r: 58 });
      }
      const nearOccluder = (px, py) => (
        unitDiscs.some((d) => (px - d.x) ** 2 + (py - d.y) ** 2 < d.r * d.r) ||
        poleDiscs.some((d) => (px - d.x) ** 2 + (py - d.y) ** 2 < d.r * d.r)
      );

      const isHardBlock = (gx, gy) => {
        if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
        const t = st.grid?.[gy]?.[gx]?.type || '';
        return t === 'building' || t === 'urban_block';
      };

      // Camera ray occlusion check against standing 3D buildings so we never sample roof/wall pixels instead of ground!
      const eye = r3.camera?.eyePos || [18, 22, 39];
      const bldgs = (r3._buildings || []).filter((b) => b && !b.isOutskirts && (b.fullHeight || 0) > 0.5);
      const isOccludedBy3DBuilding = (wx, wy, wz) => {
        const dx = wx - eye[0], dy = wy - eye[1], dz = wz - eye[2];
        for (let bi = 0; bi < bldgs.length; bi++) {
          const b = bldgs[bi];
          const bx0 = b.gx * S - 0.06, bx1 = (b.gx + 1) * S + 0.06;
          const bz0 = b.gy * S - 0.06, bz1 = (b.gy + 1) * S + 0.06;
          const by1 = (b.wy || 0) + (b.fullHeight || 4.5);
          // Slab intersection t in (0.02 .. 0.98)
          let tmin = 0.02, tmax = 0.98;
          const invX = Math.abs(dx) > 1e-6 ? 1 / dx : 1e9;
          let tx0 = (bx0 - eye[0]) * invX, tx1 = (bx1 - eye[0]) * invX;
          if (tx0 > tx1) { const t = tx0; tx0 = tx1; tx1 = t; }
          tmin = Math.max(tmin, tx0); tmax = Math.min(tmax, tx1);
          if (tmax < tmin) continue;
          const invZ = Math.abs(dz) > 1e-6 ? 1 / dz : 1e9;
          let tz0 = (bz0 - eye[2]) * invZ, tz1 = (bz1 - eye[2]) * invZ;
          if (tz0 > tz1) { const t = tz0; tz0 = tz1; tz1 = t; }
          tmin = Math.max(tmin, tz0); tmax = Math.min(tmax, tz1);
          if (tmax < tmin) continue;
          const yAtT = eye[1] + dy * ((tmin + tmax) * 0.5);
          if (yAtT >= -0.1 && yAtT <= by1) return true;
        }
        return false;
      };

      const cratersWorld = tel.cratersWorld || [];
      const nearCrater = (wx, wz, extra = 0.35) => cratersWorld.some((c) => Math.hypot(wx - c.cx, wz - c.cz) < c.rad + extra);

      const measureSpan = (gx, gy, sx, sy) => {
        let sp = 0, cx = gx, cy = gy;
        while (cx >= 0 && cy >= 0 && cx < W && cy < H && !isHardBlock(cx, cy) && sp < 8) { sp++; cx += sx; cy += sy; }
        return sp;
      };
      const swWidth = (gx, gy, dir) => {
        let bx = gx, by = gy, sx = 0, sy = 0;
        if (dir === 'W') { bx = gx - 1; sx = 1; }
        else if (dir === 'E') { bx = gx + 1; sx = -1; }
        else if (dir === 'N') { by = gy - 1; sy = 1; }
        else if (dir === 'S') { by = gy + 1; sy = -1; }
        if (!isHardBlock(bx, by)) return 0;
        const sp = measureSpan(gx, gy, sx, sy);
        return sp >= 3 ? 0.78 : (sp === 2 ? 0.38 : 0.18);
      };

      // ── Assert #1 & #2 & #4a: Sample unoccluded open asphalt, flank roads, sidewalks, and full ground color spectrum ──
      const asphaltLumas = [];
      const leftFlankLumas = [];
      const rightFlankLumas = [];
      const centerRoadLumas = [];
      const veilDeltas = [];
      let totalGroundPx = 0, orangePx = 0;
      let asphSwSumR = 0, asphSwSumG = 0, asphSwSumB = 0, asphSwN = 0;

      for (let gy = 1; gy < H; gy++) {
        for (let gx = 0; gx < W; gx++) {
          if (isHardBlock(gx, gy)) continue;
          const tl = st.grid?.[gy]?.[gx];
          if (!tl || tl.hasBarricade || tl.hasSandbags || tl.type === 'bunker') continue;
          const wW = swWidth(gx, gy, 'W'), wE = swWidth(gx, gy, 'E'), wN = swWidth(gx, gy, 'N'), wS = swWidth(gx, gy, 'S');

          for (let sy = 0; sy < 5; sy++) {
            for (let sx = 0; sx < 5; sx++) {
              const lx = (0.12 + (sx / 4) * 0.76) * S;
              const lz = (0.12 + (sy / 4) * 0.76) * S;
              const wx = gx * S + lx;
              const wz = gy * S + lz;
              if (wx < 0.8 || wx > W * S - 0.8 || wz < 0.8 || wz > H * S - 0.8) continue;
              if (isOccludedBy3DBuilding(wx, 0.03, wz)) continue;
              const p = proj(wx, 0.03, wz);
              if (!p || isHud(p.x, p.y) || nearOccluder(p.x, p.y)) continue;
              const c = getRGB(imgC, p.x, p.y);

              totalGroundPx++;
              if ((c.r - c.b) > 14) orangePx++;

              const onSw = (wW > 0 && lx < wW + 0.16) || (wE > 0 && (S - lx) < wE + 0.16) ||
                           (wN > 0 && lz < wN + 0.16) || (wS > 0 && (S - lz) < wS + 0.16);
              const inRear = wz > H * S - 3.35;
              const inCrater = nearCrater(wx, wz, 0.30);

              if (!inCrater && !inRear) {
                asphSwSumR += c.r; asphSwSumG += c.g; asphSwSumB += c.b; asphSwN++;
              }

              // Pure open asphalt roadway samples (excluding sidewalks, craters, rear concrete apron & 2px overhead steel wires luma > 92)
              if (!onSw && !inRear && !inCrater && c.luma < 92) {
                asphaltLumas.push(c.luma);
                if (gy >= 10 && gy <= 12) {
                  if (gx >= 0 && gx <= 3 && wx >= 1.2) leftFlankLumas.push(c.luma);
                  else if (gx >= 14 && gx <= 17 && wx <= W * S - 1.2) rightFlankLumas.push(c.luma);
                  else if (gx >= 6 && gx <= 11) {
                    centerRoadLumas.push(c.luma);
                    const ca = getRGB(imgA, p.x, p.y);
                    const dVeil = ca.luma - c.luma;
                    if (dVeil > 0.2 && dVeil < 16.0) veilDeltas.push(dVeil);
                  }
                }
              }
            }
          }
        }
      }

      const meanOf = (arr) => arr.length ? +(arr.reduce((s, v) => s + v, 0) / arr.length).toFixed(2) : 0;
      const meanAsphaltLuma = meanOf(asphaltLumas);
      const asphaltStdDevLuma = asphaltLumas.length
        ? +Math.sqrt(asphaltLumas.reduce((s, v) => s + (v - meanAsphaltLuma) ** 2, 0) / asphaltLumas.length).toFixed(2)
        : 0;
      const sortedAsph = [...asphaltLumas].sort((a, b) => a - b);
      const p05AsphaltLuma = sortedAsph.length ? +sortedAsph[Math.floor(sortedAsph.length * 0.05)].toFixed(2) : 0;
      const p95AsphaltLuma = sortedAsph.length ? +sortedAsph[Math.floor(sortedAsph.length * 0.95)].toFixed(2) : 0;
      const asphaltRangeP95MinusP05 = +(p95AsphaltLuma - p05AsphaltLuma).toFixed(2);

      const leftFlankMeanLuma = meanOf(leftFlankLumas);
      const rightFlankMeanLuma = meanOf(rightFlankLumas);
      const centerRoadMeanLuma = meanOf(centerRoadLumas) || meanAsphaltLuma;
      const leftFlankToCenterRatio = centerRoadMeanLuma > 0 ? +(leftFlankMeanLuma / centerRoadMeanLuma).toFixed(3) : 0;
      const rightFlankToCenterRatio = centerRoadMeanLuma > 0 ? +(rightFlankMeanLuma / centerRoadMeanLuma).toFixed(3) : 0;
      const leftFlankDarkRatio = leftFlankLumas.length ? +(leftFlankLumas.filter((l) => l < 18).length / leftFlankLumas.length).toFixed(4) : 0;
      const rightFlankDarkRatio = rightFlankLumas.length ? +(rightFlankLumas.filter((l) => l < 18).length / rightFlankLumas.length).toFixed(4) : 0;
      const moveVeilDeltaLuma = meanOf(veilDeltas);

      const meanR = asphSwN ? +(asphSwSumR / asphSwN).toFixed(2) : 0;
      const meanG = asphSwN ? +(asphSwSumG / asphSwN).toFixed(2) : 0;
      const meanB = asphSwN ? +(asphSwSumB / asphSwN).toFixed(2) : 0;
      const meanBMinusR = +(meanB - meanR).toFixed(2);
      const orangeRustPixelRatio = totalGroundPx ? +(orangePx / totalGroundPx).toFixed(5) : 1;

      // ── Assert #3: Wide Light-Grey Russian Concrete Sidewalks (0.78m South Facades + 0.38m Central Corridor) ──
      const sidewalkLumas = [];
      const curbDeltas = [];
      const southVisibleWidthsPx = [];

      // (a) South-avenue 0.78m sidewalks along south facades of row-9 buildings + 2-cell central corridor 0.38m sidewalks
      for (let gy = 5; gy <= 11; gy++) {
        for (let gx = 1; gx < W - 1; gx++) {
          if (isHardBlock(gx, gy)) continue;
          const dirs = [
            { d: 'N', w: swWidth(gx, gy, 'N') },
            { d: 'W', w: swWidth(gx, gy, 'W') },
            { d: 'E', w: swWidth(gx, gy, 'E') }
          ];
          for (const entry of dirs) {
            if (entry.w < 0.30) continue;
            // Visible screen width of 0.78m south-facade sidewalk in 1080p Overview
            if (entry.d === 'N' && gy === 10 && entry.w >= 0.75) {
              const pWall = proj((gx + 0.5) * S, 0.062, gy * S + 0.03);
              const pCurb = proj((gx + 0.5) * S, 0.062, gy * S + entry.w);
              if (pWall && pCurb && !isOccludedBy3DBuilding((gx + 0.5) * S, 0.062, gy * S + 0.40)) {
                southVisibleWidthsPx.push(Math.hypot(pCurb.x - pWall.x, pCurb.y - pWall.y));
              }
            }
            for (const along of [0.28, 0.50, 0.72]) {
              let swX, swZ, cbX, cbZ, gtX, gtZ;
              const midSlab = entry.w * 0.52;
              if (entry.d === 'N') {
                swX = (gx + along) * S; swZ = gy * S + midSlab;
                cbX = swX; cbZ = gy * S + entry.w - 0.04;
                gtX = swX; gtZ = gy * S + entry.w + 0.08;
              } else if (entry.d === 'W') {
                swX = gx * S + midSlab; swZ = (gy + along) * S;
                cbX = gx * S + entry.w - 0.04; cbZ = swZ;
                gtX = gx * S + entry.w + 0.08; gtZ = swZ;
              } else {
                swX = (gx + 1) * S - midSlab; swZ = (gy + along) * S;
                cbX = (gx + 1) * S - entry.w + 0.04; cbZ = swZ;
                gtX = (gx + 1) * S - entry.w - 0.08; gtZ = swZ;
              }
              if (isOccludedBy3DBuilding(swX, 0.062, swZ) || isOccludedBy3DBuilding(gtX, 0.016, gtZ)) continue;
              const pSw = proj(swX, 0.062, swZ);
              const pCb = proj(cbX, 0.062, cbZ);
              const pGt = proj(gtX, 0.014, gtZ);
              if (!pSw || !pCb || !pGt || isHud(pSw.x, pSw.y) || nearOccluder(pSw.x, pSw.y) || nearOccluder(pGt.x, pGt.y)) continue;
              sidewalkLumas.push(getRGB(imgC, pSw.x, pSw.y).luma);

              let cMax = 0, gMin = 999;
              for (let dy = -2; dy <= 2; dy++) {
                for (let dx = -2; dx <= 2; dx++) {
                  const lc = getRGB(imgC, pCb.x + dx, pCb.y + dy).luma;
                  const lg = getRGB(imgC, pGt.x + dx, pGt.y + dy).luma;
                  if (lc > cMax) cMax = lc;
                  if (lg < gMin) gMin = lg;
                }
              }
              curbDeltas.push(+(cMax - gMin).toFixed(1));
            }
          }
        }
      }
      const meanSidewalkLuma = meanOf(sidewalkLumas);
      const sidewalkMinusAsphaltLuma = +(meanSidewalkLuma - meanAsphaltLuma).toFixed(2);
      curbDeltas.sort((a, b) => b - a);
      const curbToGutterDeltaLuma = curbDeltas.length ? curbDeltas[Math.floor(curbDeltas.length * 0.40)] : 0;
      const southSidewalkVisiblePx = southVisibleWidthsPx.length ? +meanOf(southVisibleWidthsPx).toFixed(1) : 0;

      // ── Assert #4b: Periodic stripe guard along open southern avenue roadway (strictly south of 0.78m curb & north of rear apron) ──
      const pRoadTop = proj(18.0, 0.014, 21.15);
      const pRoadBot = proj(18.0, 0.014, 24.30);
      const pyStart = pRoadTop ? Math.max(580, pRoadTop.y + 4) : 636;
      const pyEnd = pRoadBot ? Math.min(760, pRoadBot.y - 4) : 728;
      const rowMeans = [];
      for (let py = pyStart; py <= pyEnd; py += 2) {
        const rowL = [];
        for (let px = 420; px <= 1480; px += 8) {
          if (nearOccluder(px, py)) continue;
          const lc = getRGB(imgC, px, py).luma;
          if (lc < 92) rowL.push(lc);
        }
        if (rowL.length > 20) {
          rowL.sort((a, b) => a - b);
          rowMeans.push(rowL[Math.floor(rowL.length * 0.5)]);
        }
      }
      let maxAdjacentRowStripeJumpLuma = 0;
      for (let i = 1; i < rowMeans.length; i++) {
        const d = Math.abs(rowMeans[i] - rowMeans[i - 1]);
        if (d > maxAdjacentRowStripeJumpLuma) maxAdjacentRowStripeJumpLuma = +d.toFixed(2);
      }

      let spawnCraterCollisions = 0;
      for (const cr of cratersWorld) {
        for (const u of (st.units || [])) {
          if (!u) continue;
          const d = Math.hypot(cr.cx - (u.x + 0.5) * S, cr.cz - (u.y + 0.5) * S);
          if (d < 1.55) spawnCraterCollisions++;
        }
      }

      const craterStats = [];
      let maxCraterMeanRMinusB = -999;
      for (const cr of cratersWorld) {
        if (isOccludedBy3DBuilding(cr.cx, 0.02, cr.cz)) continue;
        const pCenter = proj(cr.cx, -cr.depth * 0.7, cr.cz);
        const pRimEdge = proj(cr.cx + cr.rad, 0.02, cr.cz + cr.rad * 0.6);
        if (!pCenter || isHud(pCenter.x, pCenter.y) || nearOccluder(pCenter.x, pCenter.y)) continue;
        const pxRad = pRimEdge ? Math.max(10, Math.min(28, Math.round(Math.hypot(pRimEdge.x - pCenter.x, pRimEdge.y - pCenter.y) * 1.15))) : 16;

        let minBowl = 999, maxRim = 0, crSumR = 0, crSumB = 0, crN = 0;
        for (let dy = -pxRad; dy <= pxRad; dy++) {
          for (let dx = -pxRad; dx <= pxRad; dx++) {
            if (dx * dx + dy * dy > pxRad * pxRad) continue;
            if (nearOccluder(pCenter.x + dx, pCenter.y + dy)) continue;
            const c = getRGB(imgC, pCenter.x + dx, pCenter.y + dy);
            if (c.luma < minBowl) minBowl = c.luma;
            if (c.luma > maxRim) maxRim = c.luma;
            crSumR += c.r; crSumB += c.b; crN++;
            if ((c.r - c.b) > 14) orangePx++;
          }
        }
        if (crN < 25) continue;
        const crMeanRMinusB = +((crSumR - crSumB) / crN).toFixed(2);
        if (crMeanRMinusB > maxCraterMeanRMinusB) maxCraterMeanRMinusB = crMeanRMinusB;
        const delta = +(maxRim - minBowl).toFixed(1);
        const passes = (minBowl >= 16.0 && minBowl <= 30.0 && maxRim >= 74.0 && delta >= 42.0);
        craterStats.push({
          gx: cr.gx, gy: cr.gy, diam: cr.diam,
          minBowlLuma: +minBowl.toFixed(1),
          maxRimLuma: +maxRim.toFixed(1),
          delta,
          meanRMinusB: crMeanRMinusB,
          passes
        });
      }
      if (maxCraterMeanRMinusB < -900) maxCraterMeanRMinusB = 0;
      const craterPassRatio = craterStats.length
        ? +(craterStats.filter((c) => c.passes).length / craterStats.length).toFixed(3)
        : 0;
      const medianCraterDelta = craterStats.length
        ? craterStats.map((c) => c.delta).sort((a, b) => a - b)[Math.floor(craterStats.length * 0.5)]
        : 0;

      // Locate best central-corridor & deep-quarter SquadCam poses dynamically from actual grid!
      const sht2 = (st.units || []).find((u) => u && u.alive && u.typeId === 'ass' && u.x >= 6 && u.x <= 12) || { x: 9, y: 10 };
      // Find open corridor X near sht2 going north through gy=8..9
      let corrWorldX = (sht2.x + 0.5) * S;
      for (let gx = Math.max(4, sht2.x - 2); gx <= Math.min(W - 3, sht2.x + 2); gx++) {
        if (!isHardBlock(gx, 9) && !isHardBlock(gx, 8)) {
          corrWorldX = !isHardBlock(gx + 1, 9) && !isHardBlock(gx + 1, 8)
            ? (gx + 1.0) * S // exact centerline of 2-cell corridor!
            : (gx + 0.5) * S;
          break;
        }
      }

      // Find open deep-quarter cross-street pose (gy in 5..7) strictly on open street cells (never inside a building cell!)
      let deepEye = [corrWorldX, 1.34, 15.2];
      let deepLook = [Math.min(W * S - 3.0, corrWorldX + 6.8), 0.08, 13.8];
      for (let gy = 5; gy <= 7; gy++) {
        let runStart = -1, runLen = 0;
        for (let gx = 2; gx < W - 2; gx++) {
          if (!isHardBlock(gx, gy)) {
            if (runStart < 0) runStart = gx;
            runLen++;
            if (runLen >= 5) break;
          } else {
            runStart = -1;
            runLen = 0;
          }
        }
        if (runLen >= 5 && runStart >= 0) {
          const zMid = (gy + 0.5) * S;
          deepEye = [(runStart + 0.6) * S, 1.34, zMid + 0.15];
          deepLook = [(runStart + 4.4) * S, 0.08, zMid - 0.10];
          break;
        }
      }

      return {
        overviewSceneMeanLuma,
        meanAsphaltLuma,
        asphaltStdDevLuma,
        p05AsphaltLuma,
        p95AsphaltLuma,
        asphaltRangeP95MinusP05,
        leftFlankMeanLuma,
        rightFlankMeanLuma,
        centerRoadMeanLuma,
        leftFlankToCenterRatio,
        rightFlankToCenterRatio,
        leftFlankDarkRatio,
        rightFlankDarkRatio,
        moveVeilDeltaLuma,
        meanR, meanG, meanB, meanBMinusR,
        orangeRustPixelRatio, orangePx, totalGroundPx,
        maxCraterMeanRMinusB,
        meanSidewalkLuma,
        sidewalkMinusAsphaltLuma,
        curbToGutterDeltaLuma,
        southSidewalkVisiblePx,
        maxAdjacentRowStripeJumpLuma,
        craterCount: cratersWorld.length,
        spawnCraterCollisions,
        visibleCratersEvaluated: craterStats.length,
        craterPassRatio,
        medianCraterDelta,
        craterStats,
        megatexture: tel.megatexture || null,
        corrWorldX,
        deepEye,
        deepLook
      };
    }, { b64Active: shot1Buf.toString('base64'), b64Clean: shotCleanBuf.toString('base64') });

    // Populate & enforce Asserts #1..#4
    report.assert1BrightnessAndFlanks = {
      meanAsphaltLuma: metrics.meanAsphaltLuma,
      overviewSceneMeanLuma: metrics.overviewSceneMeanLuma,
      centerRoadMeanLuma: metrics.centerRoadMeanLuma,
      leftFlankMeanLuma: metrics.leftFlankMeanLuma,
      rightFlankMeanLuma: metrics.rightFlankMeanLuma,
      leftFlankToCenterRatio: metrics.leftFlankToCenterRatio,
      rightFlankToCenterRatio: metrics.rightFlankToCenterRatio,
      leftFlankDarkRatio: metrics.leftFlankDarkRatio,
      rightFlankDarkRatio: metrics.rightFlankDarkRatio,
      moveVeilDeltaLuma: metrics.moveVeilDeltaLuma
    };
    assertCheck(metrics.meanAsphaltLuma >= 45.0 && metrics.meanAsphaltLuma <= 60.0, `meanAsphaltLuma=${metrics.meanAsphaltLuma} outside [45..60]`);
    assertCheck(metrics.overviewSceneMeanLuma < 92.0, `overviewSceneMeanLuma=${metrics.overviewSceneMeanLuma} >= 92`);
    assertCheck(metrics.leftFlankMeanLuma >= 38.0, `leftFlankMeanLuma=${metrics.leftFlankMeanLuma} < 38`);
    assertCheck(metrics.rightFlankMeanLuma >= 38.0, `rightFlankMeanLuma=${metrics.rightFlankMeanLuma} < 38`);
    assertCheck(metrics.leftFlankToCenterRatio >= 0.78, `leftFlankToCenterRatio=${metrics.leftFlankToCenterRatio} < 0.78`);
    assertCheck(metrics.rightFlankToCenterRatio >= 0.78, `rightFlankToCenterRatio=${metrics.rightFlankToCenterRatio} < 0.78`);
    assertCheck(metrics.leftFlankDarkRatio <= 0.020, `leftFlankDarkRatio=${metrics.leftFlankDarkRatio} > 0.020`);
    assertCheck(metrics.rightFlankDarkRatio <= 0.020, `rightFlankDarkRatio=${metrics.rightFlankDarkRatio} > 0.020`);

    report.assert2NeutralStoneGrey = {
      meanR: metrics.meanR,
      meanG: metrics.meanG,
      meanB: metrics.meanB,
      meanBMinusR: metrics.meanBMinusR,
      orangeRustPixelRatio: metrics.orangeRustPixelRatio,
      orangePx: metrics.orangePx,
      totalGroundPx: metrics.totalGroundPx,
      maxCraterMeanRMinusB: metrics.maxCraterMeanRMinusB
    };
    assertCheck(metrics.meanBMinusR >= -2.0 && metrics.meanBMinusR <= 8.5, `meanBMinusR=${metrics.meanBMinusR} outside [-2.0..+8.5]`);
    assertCheck(metrics.orangeRustPixelRatio <= 0.002, `orangeRustPixelRatio=${metrics.orangeRustPixelRatio} > 0.002`);
    assertCheck(metrics.maxCraterMeanRMinusB <= 10.0, `maxCraterMeanRMinusB=${metrics.maxCraterMeanRMinusB} > 10.0`);

    report.assert3WideSidewalks = {
      meanSidewalkLuma: metrics.meanSidewalkLuma,
      sidewalkMinusAsphaltLuma: metrics.sidewalkMinusAsphaltLuma,
      curbToGutterDeltaLuma: metrics.curbToGutterDeltaLuma,
      southSidewalkVisiblePx: metrics.southSidewalkVisiblePx
    };
    assertCheck(metrics.meanSidewalkLuma >= 65.0 && metrics.meanSidewalkLuma <= 88.0, `meanSidewalkLuma=${metrics.meanSidewalkLuma} outside [65..88]`);
    assertCheck(metrics.sidewalkMinusAsphaltLuma >= 15.0, `sidewalkMinusAsphaltLuma=${metrics.sidewalkMinusAsphaltLuma} < 15.0`);
    assertCheck(metrics.curbToGutterDeltaLuma >= 28.0, `curbToGutterDeltaLuma=${metrics.curbToGutterDeltaLuma} < 28.0`);
    assertCheck(metrics.southSidewalkVisiblePx >= 9.0, `southSidewalkVisiblePx=${metrics.southSidewalkVisiblePx} < 9.0`);

    report.assert4PatchesAndCraters = {
      asphaltRangeP95MinusP05: metrics.asphaltRangeP95MinusP05,
      p05AsphaltLuma: metrics.p05AsphaltLuma,
      p95AsphaltLuma: metrics.p95AsphaltLuma,
      asphaltStdDevLuma: metrics.asphaltStdDevLuma,
      maxAdjacentRowStripeJumpLuma: metrics.maxAdjacentRowStripeJumpLuma,
      craterCount: metrics.craterCount,
      spawnCraterCollisions: metrics.spawnCraterCollisions,
      visibleCratersEvaluated: metrics.visibleCratersEvaluated,
      craterPassRatio: metrics.craterPassRatio,
      medianCraterDelta: metrics.medianCraterDelta,
      craterStats: metrics.craterStats
    };
    assertCheck(metrics.asphaltRangeP95MinusP05 >= 34.0, `asphaltRangeP95MinusP05=${metrics.asphaltRangeP95MinusP05} < 34.0`);
    assertCheck(metrics.asphaltStdDevLuma >= 8.5 && metrics.asphaltStdDevLuma <= 16.0, `asphaltStdDevLuma=${metrics.asphaltStdDevLuma} outside [8.5..16.0]`);
    assertCheck(metrics.maxAdjacentRowStripeJumpLuma <= 5.0, `maxAdjacentRowStripeJumpLuma=${metrics.maxAdjacentRowStripeJumpLuma} > 5.0`);
    assertCheck(metrics.craterCount >= 20 && metrics.craterCount <= 24, `craterCount=${metrics.craterCount} outside [20..24]`);
    assertCheck(metrics.spawnCraterCollisions === 0, `spawnCraterCollisions=${metrics.spawnCraterCollisions} !== 0`);
    assertCheck(metrics.craterPassRatio >= 0.80, `craterPassRatio=${metrics.craterPassRatio} < 0.80`);

    // Screenshot #2: Overview detail view covering center + flanks, wide 0.78m sidewalks, patches & sculptural craters
    await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      r3._debugCameraPoseOverride = { eye: [18.0, 15.8, 32.8], look: [18.0, 0.1, 18.8] };
      window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
    });
    await sleep(220);
    const shot2Path = path.join(OUT_DIR, `crop_overview_center_and_flanks_${EXPECT_V}.png`);
    await page.screenshot({ path: shot2Path, type: 'png' });
    report.screenshots.cropOverviewCenterAndFlanks = shot2Path;
    await page.evaluate(() => { window.__gzLoop.renderer.renderer3d._debugCameraPoseOverride = null; });
    await sleep(180);

    // ── Assert #5: SquadCam close-up sharpness, 4096x4096 mipmaps + anisotropy >= 8, 10 static frames + forward drive ──
    await page.evaluate(() => { document.getElementById('hud6a-cam-mode-btn')?.click(); });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 12000 });
    await sleep(350);

    report.perf.squadCam1080pP95Ms = await measureP95FrameMs(page, 90);
    assertCheck(report.perf.squadCam1080pP95Ms <= 17.0, `SquadCam p95=${report.perf.squadCam1080pP95Ms} > 17.0`);

    const runSquadProbe10Frames = async (eye, look, shotPath, driveForwardDz = 0.0) => {
      await page.evaluate(({ e, l }) => {
        window.__gzFreezeAmbientFx = true;
        window.__gzLoop.renderer.renderer3d._debugCameraPoseOverride = { eye: e, look: l };
        window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
      }, { e: eye, l: look });
      await sleep(220);
      await page.screenshot({ path: shotPath, type: 'png' });

      return await page.evaluate(async ({ e, l, dzDrive }) => {
        const r3 = window.__gzLoop.renderer.renderer3d;
        const gl = r3.gl, w = r3.canvas.width, h = r3.canvas.height;
        const read = () => new Promise((res) => requestAnimationFrame(() => {
          const b = new Uint8Array(w * h * 4);
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, b);
          res(b);
        }));
        await read();
        const f0 = await read();

        // Underfoot detail sharpness check (lower-middle road region y in 12%..42% of GL bottom-up framebuffer)
        const underfootLumas = [];
        for (let y = Math.floor(h * 0.14); y < Math.floor(h * 0.42); y += 3) {
          for (let x = Math.floor(w * 0.25); x < Math.floor(w * 0.75); x += 3) {
            const i = (y * w + x) * 4;
            underfootLumas.push(0.2126 * f0[i] + 0.7152 * f0[i + 1] + 0.0722 * f0[i + 2]);
          }
        }
        const ufMean = underfootLumas.reduce((s, v) => s + v, 0) / Math.max(1, underfootLumas.length);
        const underfootStdDev = +Math.sqrt(underfootLumas.reduce((s, v) => s + (v - ufMean) ** 2, 0) / Math.max(1, underfootLumas.length)).toFixed(2);

        // 10 consecutive static frames -> 0 flickering pixels
        let staticFlicker = 0;
        for (let k = 0; k < 10; k++) {
          const fk = await read();
          for (let y = Math.floor(h * 0.16); y < Math.floor(h * 0.52); y += 4) {
            for (let x = Math.floor(w * 0.28); x < Math.floor(w * 0.72); x += 4) {
              const i = (y * w + x) * 4;
              const dl = Math.abs((0.2126 * fk[i] + 0.7152 * fk[i + 1] + 0.0722 * fk[i + 2]) - (0.2126 * f0[i] + 0.7152 * f0[i + 1] + 0.0722 * f0[i + 2]));
              if (dl > 5.0) staticFlicker++;
            }
          }
        }

        // Smooth forward drive along street -> check 0 Z-fighting mean-frame oscillation spikes
        let zFightingSpikes = 0;
        if (Math.abs(dzDrive) > 0.05) {
          const stepMeans = [];
          const N_STEPS = 8;
          for (let s = 0; s <= N_STEPS; s++) {
            const t = s / N_STEPS;
            r3._debugCameraPoseOverride = {
              eye: [e[0], e[1], e[2] + dzDrive * t],
              look: [l[0], l[1], l[2] + dzDrive * t]
            };
            window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
            const fs = await read();
            let sum = 0, cnt = 0;
            for (let y = Math.floor(h * 0.18); y < Math.floor(h * 0.45); y += 6) {
              for (let x = Math.floor(w * 0.32); x < Math.floor(w * 0.68); x += 6) {
                const i = (y * w + x) * 4;
                sum += 0.2126 * fs[i] + 0.7152 * fs[i + 1] + 0.0722 * fs[i + 2];
                cnt++;
              }
            }
            stepMeans.push(sum / Math.max(1, cnt));
          }
          for (let s = 1; s < stepMeans.length - 1; s++) {
            const linMid = 0.5 * (stepMeans[s - 1] + stepMeans[s + 1]);
            if (Math.abs(stepMeans[s] - linMid) > 6.5) zFightingSpikes++;
          }
        }

        return { staticFlicker, zFightingSpikes, underfootStdDev };
      }, { e: eye, l: look, dzDrive: driveForwardDz });
    };

    const corrX = metrics.corrWorldX || 18.0;
    const shot3Path = path.join(OUT_DIR, `squadcam_central_corridor_megatex_${EXPECT_V}.png`);
    const cRes = await runSquadProbe10Frames([corrX, 1.38, 19.6], [corrX, 0.12, 12.8], shot3Path, -1.6);
    report.screenshots.squadCamCentralCorridor = shot3Path;

    const shot4Path = path.join(OUT_DIR, `squadcam_deep_quarter_megatex_${EXPECT_V}.png`);
    const dRes = await runSquadProbe10Frames(metrics.deepEye || [12.0, 1.34, 14.95], metrics.deepLook || [19.2, 0.08, 14.15], shot4Path, 0.0);
    report.screenshots.squadCamDeepQuarter = shot4Path;

    await page.evaluate(() => {
      window.__gzFreezeAmbientFx = false;
      window.__gzLoop.renderer.renderer3d._debugCameraPoseOverride = null;
      document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && !r3.isSquadCamActive?.() && !r3._camModeTrans?.active);
    }, null, { timeout: 12000 });
    await sleep(240);

    const inv = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      const tel = r3._cleanRoadsTelemetry || {};
      const gv = r3._lastTerrainGridVertsSnapshot || new Float32Array(0);
      let minY = 999, maxY = -999;
      for (let i = 1; i < gv.length; i += 11) { if (gv[i] < minY) minY = gv[i]; if (gv[i] > maxY) maxY = gv[i]; }
      return {
        slopedRoadToPlinthTriangles: tel.slopedRoadToPlinthTriangles ?? 0,
        intersectionCrossLineArtifacts: tel.intersectionCrossLineVerts ?? 0,
        streetYVariance: gv.length ? +(maxY - minY).toFixed(6) : 0,
        patchCoverageRatio: tel.patchCoverageRatio ?? 0,
        brokenCurbPerimeterRatio: tel.brokenCurbPerimeterRatio ?? 0
      };
    });

    const megaMeta = metrics.megatexture || {};
    report.assert5SquadCamAndMegatex = {
      megatexture: megaMeta,
      corridorUnderfootStdDevLuma: cRes.underfootStdDev,
      deepQuarterUnderfootStdDevLuma: dRes.underfootStdDev,
      staticRoadFlickerPixels: cRes.staticFlicker + dRes.staticFlicker,
      zFightingSpikes: cRes.zFightingSpikes + dRes.zFightingSpikes,
      ...inv,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };
    assertCheck(megaMeta.width === 4096 && megaMeta.height === 4096, `Megatexture size=${megaMeta.width}x${megaMeta.height} !== 4096x4096`);
    assertCheck(megaMeta.hasMipmaps === true && (megaMeta.anisotropy || 0) >= 8, `Megatexture mipmaps=${megaMeta.hasMipmaps}, anisotropy=${megaMeta.anisotropy}`);
    assertCheck(cRes.underfootStdDev >= 6.0 && dRes.underfootStdDev >= 6.0, `Underfoot detail blurry: corridor=${cRes.underfootStdDev}, deep=${dRes.underfootStdDev}`);
    assertCheck(report.assert5SquadCamAndMegatex.staticRoadFlickerPixels === 0, `staticRoadFlickerPixels=${report.assert5SquadCamAndMegatex.staticRoadFlickerPixels} !== 0`);
    assertCheck(report.assert5SquadCamAndMegatex.zFightingSpikes === 0, `zFightingSpikes=${report.assert5SquadCamAndMegatex.zFightingSpikes} !== 0`);
    assertCheck(inv.slopedRoadToPlinthTriangles === 0 && inv.intersectionCrossLineArtifacts === 0 && inv.streetYVariance === 0, '3D road geometry invariant failed');
    assertCheck(consoleErrors.length === 0 && pageErrors.length === 0, `Console/Page errors: ${[...consoleErrors, ...pageErrors].join('; ')}`);

    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(300);
    report.perf.overview720pP95Ms = await measureP95FrameMs(page, 80);
    assertCheck(report.perf.overview720pP95Ms <= 17.0, `720p p95=${report.perf.overview720pP95Ms} > 17.0`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, `audit_${EXPECT_V}_report.json`), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });

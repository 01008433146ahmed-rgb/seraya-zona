/**
 * Stage 2.50 (?v=250a) Audit — HQ ("ШТАБ" / "HQ") World Label Ray-vs-Building Occlusion & Distance Fade in SquadCam:
 *  - Case 1 (Overview at battle start, RU & EN): ШТАБ (HQ) clearly visible (visible === true, alpha >= 0.95).
 *  - Case 2 (SquadCam near open avenue with clear LOS to HQ, distM < 14m): visible === true, alpha >= 0.85.
 *  - Case 3 (SquadCam behind solid building wall at < 18m looking toward HQ): ray intersects 3D building -> visible === false, alpha === 0.
 *  - Case 4 (SquadCam deep quarter >= 23m / >= 12 tiles looking south along corridor toward HQ): distance cull -> visible === false, alpha === 0.
 *  - Perf: p95FrameMs <= 17.0 ms (1080p & 720p), consoleErrors === 0, pageErrors === 0.
 *  - Captures 3 mandatory screenshots:
 *      1) hq_label_overview_ok_250a.png
 *      2) hq_label_squadcam_clear_los_250a.png
 *      3) hq_label_squadcam_wall_occluded_250a.png
 */

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=250a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_250a_local_verify');
const EXPECT_V = process.argv[4] || '250a';
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureP95FrameMs(page, numFrames = 90) {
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
    case1Overview: {},
    case2SquadCamClearLos: {},
    case3SquadCamWallOccluded: {},
    case4SquadCamFarDistCull: {},
    perf: {},
    screenshots: {},
    consoleErrorsCount: 0,
    pageErrorsCount: 0,
    failures
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('favicon.ico')) consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const loadedUrls = [];
    if (TARGET_URL.startsWith('http://127.0.0.1:8765')) {
      let active = 0;
      const q = [];
      const acq = () => active < 2 ? (active++, Promise.resolve()) : new Promise((r) => q.push(r));
      const rel = () => { active = Math.max(0, active - 1); if (q.length && active < 2) { active++; q.shift()(); } };
      await page.route('http://127.0.0.1:8765/**', async (route) => {
        const reqUrl = route.request().url();
        await acq();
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
          rel();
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
    await sleep(220);
    await page.click('#pst-deploy-btn');
    await page.waitForFunction(() => Boolean(window.__gzLoop?.inGame && window.__gzLoop?.state?.units?.length > 10), null, { timeout: 40000 });

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.renderer?.renderer3d?.flyover?.active) loop.renderer.renderer3d.flyover.cancel();
      loop.ui._clearTurnPhaseBanner?.(false);
      loop.toggleGlobalBuildingCutaway?.(false);
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
    });
    await sleep(450);

    const readHqLabelState = async () => page.evaluate(() => {
      const loop = window.__gzLoop;
      const el = document.getElementById('hud6a-hq-world-label');
      const st = el ? getComputedStyle(el) : null;
      const lState = loop?.renderer?._hqWorldLabelState || {};
      const hqU = (loop?.state?.units || []).find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
      return {
        domVisible: Boolean(el && !el.classList.contains('hidden') && parseFloat(st?.opacity || '0') > 0.01),
        domOpacity: el ? +parseFloat(st?.opacity || '0').toFixed(2) : 0,
        domText: el?.textContent?.trim() || '',
        stateVisible: Boolean(lState.visible),
        stateAlpha: +(lState.alpha ?? 0),
        distM: +(lState.distM ?? 0),
        occluded: Boolean(lState.occluded),
        inSquadCam: Boolean(lState.inSquadCam),
        hqWorld: hqU ? { x: (hqU.x + 0.5) * 2.0, z: (hqU.y + 0.5) * 2.0, gx: hqU.x, gy: hqU.y } : { x: 19, z: 27, gx: 9, gy: 13 }
      };
    });

    // CASE 1: Overview (RU + EN)
    const c1Ru = await readHqLabelState();
    const shot1Path = path.join(OUT_DIR, `hq_label_overview_ok_${EXPECT_V}.png`);
    await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.overviewOk = shot1Path;

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.state) loop.state.lang = 'en';
      loop?.ui?.setLanguage?.('en');
      loop?.renderer?.render?.(loop.state, loop.uiState || {});
    });
    await sleep(160);
    const c1En = await readHqLabelState();
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.state) loop.state.lang = 'ru';
      loop?.ui?.setLanguage?.('ru');
      loop?.renderer?.render?.(loop.state, loop.uiState || {});
    });
    await sleep(160);

    report.case1Overview = { ru: c1Ru, en: c1En };
    assertCheck(c1Ru.domVisible && c1Ru.domOpacity >= 0.95 && c1Ru.domText === 'ШТАБ', `Case 1 RU failed: ${JSON.stringify(c1Ru)}`);
    assertCheck(c1En.domVisible && c1En.domOpacity >= 0.95 && c1En.domText === 'HQ', `Case 1 EN failed: ${JSON.stringify(c1En)}`);

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 90);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `Overview p95=${report.perf.overview1080pP95Ms} > 17.0`);

    // Enter SquadCam for Cases 2, 3, 4
    await page.click('#hud6a-cam-mode-btn');
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 12000 });
    await sleep(250);

    const hqW = c1Ru.hqWorld;

    // CASE 2: SquadCam clear LOS on open southern avenue (distM < 14m)
    await page.evaluate(({ hx, hz }) => {
      const loop = window.__gzLoop;
      loop.renderer.renderer3d._debugCameraPoseOverride = { eye: [hx - 3.6, 1.65, hz - 6.2], look: [hx, 1.15, hz] };
      loop.renderer.render(loop.state, loop.uiState || {});
    }, { hx: hqW.x, hz: hqW.z });
    await sleep(220);
    const c2 = await readHqLabelState();
    report.case2SquadCamClearLos = c2;
    const shot2Path = path.join(OUT_DIR, `hq_label_squadcam_clear_los_${EXPECT_V}.png`);
    await page.screenshot({ path: shot2Path, type: 'png' });
    report.screenshots.squadCamClearLos = shot2Path;
    assertCheck(c2.domVisible && c2.domOpacity >= 0.85 && c2.distM < 14.0 && !c2.occluded, `Case 2 Clear LOS failed: ${JSON.stringify(c2)}`);

    // CASE 3: SquadCam behind solid building wall (< 18m) looking directly through building toward HQ
    await page.evaluate(({ hx, hz }) => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      // Pick a solid uncut building north of HQ (gy=8 or 9, gx near hqGx) and place camera just behind its north wall
      const bldgs = (r3._buildings || []).filter((b) => b && !b.isOutskirts && b.gy >= 8 && b.gy <= 9 && Math.abs(b.gx - Math.floor(hx / 2)) <= 2 && (b.fullHeight || 0) >= 3.0);
      const blocker = bldgs.sort((a, b) => Math.abs((a.gx + 0.5) * 2 - hx) - Math.abs((b.gx + 0.5) * 2 - hx))[0];
      const eyeX = blocker ? (blocker.gx + 0.5) * 2.0 : hx - 1.0;
      const eyeZ = blocker ? blocker.gy * 2.0 - 1.4 : hz - 12.2;
      r3._debugCameraPoseOverride = { eye: [eyeX, 1.50, eyeZ], look: [hx, 1.25, hz] };
      loop.renderer.render(loop.state, loop.uiState || {});
    }, { hx: hqW.x, hz: hqW.z });
    await sleep(220);
    const c3 = await readHqLabelState();
    report.case3SquadCamWallOccluded = c3;
    const shot3Path = path.join(OUT_DIR, `hq_label_squadcam_wall_occluded_${EXPECT_V}.png`);
    await page.screenshot({ path: shot3Path, type: 'png' });
    report.screenshots.squadCamWallOccluded = shot3Path;
    assertCheck(!c3.domVisible && c3.domOpacity === 0 && c3.distM < 18.0 && c3.occluded, `Case 3 Wall Occlusion failed: ${JSON.stringify(c3)}`);

    // CASE 4: SquadCam deep northern quarter (>= 23m / >= 12 tiles) looking south down open corridor toward HQ
    await page.evaluate(({ hx, hz }) => {
      const loop = window.__gzLoop;
      loop.renderer.renderer3d._debugCameraPoseOverride = { eye: [21.0, 1.55, 2.2], look: [hx, 1.25, hz] };
      loop.renderer.render(loop.state, loop.uiState || {});
    }, { hx: hqW.x, hz: hqW.z });
    await sleep(220);
    const c4 = await readHqLabelState();
    report.case4SquadCamFarDistCull = c4;
    assertCheck(!c4.domVisible && c4.domOpacity === 0 && c4.distM >= 23.0, `Case 4 Far Distance Cull failed: ${JSON.stringify(c4)}`);

    report.perf.squadCam1080pP95Ms = await measureP95FrameMs(page, 90);
    assertCheck(report.perf.squadCam1080pP95Ms <= 17.0, `SquadCam p95=${report.perf.squadCam1080pP95Ms} > 17.0`);

    await page.evaluate(() => { window.__gzLoop.renderer.renderer3d._debugCameraPoseOverride = null; });
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(240);
    report.perf.squadCam720pP95Ms = await measureP95FrameMs(page, 80);
    assertCheck(report.perf.squadCam720pP95Ms <= 17.0, `720p p95=${report.perf.squadCam720pP95Ms} > 17.0`);

    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join('; ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join('; ')}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, `audit_${EXPECT_V}_report.json`), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((e) => { console.error(e); process.exit(1); });

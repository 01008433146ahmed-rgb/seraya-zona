import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
const getArg = (flag, def) => {
  const i = args.indexOf(flag);
  return (i >= 0 && i + 1 < args.length) ? args[i + 1] : def;
};

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=230a');
const EXPECT_CACHE_BUST = getArg('--expect-v', '230a');
const OUT_DIR = getArg('--out-dir', 'C:\\Project\\seraya-zona\\tmp_230a_local_verify');
const CAPTURE_SHOTS = !args.includes('--no-shots');

fs.mkdirSync(OUT_DIR, { recursive: true });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureP95FrameMs(page, durationMs = 1500) {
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

async function measureHqLabelGeometry(page) {
  return page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3 = loop.renderer.renderer3d;
    const el = document.getElementById('hud6a-hq-world-label');
    const hq = (s.units || []).find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
    const diag = r3.getHqBunkerDimensionsDiagnostics(s);
    const anim1 = r3.getHqCommsAnimState();
    if (!hq || !el || !diag) return { ok: false, reason: 'missing hq/el/diag' };

    const cs = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    const visible = cs.display !== 'none' && cs.visibility !== 'hidden' && rect.width > 1 && rect.height > 1;

    const wb = diag.worldBox3;
    const cx = (wb.min[0] + wb.max[0]) * 0.5;
    const cz = (wb.min[2] + wb.max[2]) * 0.5;
    const groundY = typeof r3._sampleGroundY === 'function' ? r3._sampleGroundY(cx, cz) : wb.min[1];
    const vw = r3.viewW || window.innerWidth;
    const vh = r3.viewH || window.innerHeight;

    const hqCenterAtLabelY = r3.camera.projectToScreen(cx, groundY + 1.18, cz, vw, vh);
    const hqTentTopPt = r3.camera.projectToScreen(cx, groundY + (diag.hqTarpRoofHeightM || 0.922), cz, vw, vh);
    const northCellCenter = r3.camera.projectToScreen((hq.x + 0.5) * 2.0, groundY + 0.05, (hq.y - 0.5) * 2.0, vw, vh);

    // Neighbor mortar badges (same row y === hq.y)
    const mortars = (s.units || []).filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor' && u.y === hq.y);
    const mortarCentersY = [];
    for (const m of mortars) {
      const spM = r3.projectTileToScreen(s, m.x, m.y, 0.94);
      if (spM && spM.visible) {
        // Canvas badge geometry in renderer.js: by = sp.y - 4, tagH = 25, tagY = by - 25 => centerY = sp.y - 16.5
        mortarCentersY.push(+(spM.y - 16.5).toFixed(2));
      }
    }
    const mortarIconCenterY = mortarCentersY.length > 0
      ? +(mortarCentersY.reduce((a, b) => a + b, 0) / mortarCentersY.length).toFixed(2)
      : null;

    const labelCenterX = rect.left + rect.width * 0.5;
    const labelCenterY = rect.top + rect.height * 0.5;
    const deltaX = hqCenterAtLabelY ? +(labelCenterX - hqCenterAtLabelY.x).toFixed(2) : null;
    const gapAboveTentPx = hqTentTopPt ? +(hqTentTopPt.y - rect.bottom).toFixed(2) : null;
    const deltaYMortars = mortarIconCenterY !== null ? +(labelCenterY - mortarIconCenterY).toFixed(2) : null;

    return {
      ok: true,
      visible,
      text: el.innerText.trim(),
      rect: {
        left: +rect.left.toFixed(2),
        top: +rect.top.toFixed(2),
        right: +rect.right.toFixed(2),
        bottom: +rect.bottom.toFixed(2),
        width: +rect.width.toFixed(2),
        height: +rect.height.toFixed(2),
        centerX: +labelCenterX.toFixed(2),
        centerY: +labelCenterY.toFixed(2)
      },
      hqScreenCenter: hqCenterAtLabelY ? { x: +hqCenterAtLabelY.x.toFixed(2), y: +hqCenterAtLabelY.y.toFixed(2), depth: +hqCenterAtLabelY.depth.toFixed(4), visible: hqCenterAtLabelY.visible } : null,
      hqTentTopScreenY: hqTentTopPt ? +hqTentTopPt.y.toFixed(2) : null,
      northCellCenterScreenY: northCellCenter ? +northCellCenter.y.toFixed(2) : null,
      mortarIconCenterY,
      deltaX,
      absDeltaX: deltaX !== null ? +Math.abs(deltaX).toFixed(2) : null,
      gapAboveTentPx,
      deltaYMortars,
      absDeltaYMortars: deltaYMortars !== null ? +Math.abs(deltaYMortars).toFixed(2) : null,
      styles: {
        fontSize: cs.fontSize,
        fontWeight: cs.fontWeight,
        letterSpacing: cs.letterSpacing,
        paddingLeft: cs.paddingLeft,
        backgroundColor: cs.backgroundColor,
        borderTopWidth: cs.borderTopWidth,
        borderRightWidth: cs.borderRightWidth,
        borderBottomWidth: cs.borderBottomWidth,
        borderLeftWidth: cs.borderLeftWidth,
        boxShadow: cs.boxShadow,
        pointerEvents: cs.pointerEvents
      },
      anim1
    };
  });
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
    assert1HorizontalCentering: { ru: {}, en: {} },
    assert2VerticalLowSeating: {},
    assert3FramelessCleanStyleAndAnim: {},
    squadCamAndBehindCamera: {},
    viewport720p: {},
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

    // Ensure ШТ-2 selected and cutaway OFF
    await page.evaluate(() => {
      window.__gzLoop.toggleGlobalBuildingCutaway?.(false);
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const sht2 = tiles.find((el) => el.dataset.callsign === 'ШТ-2');
      sht2?.click();
    });
    await sleep(350);

    // 1) Measure RU Overview 0° + verify procedural animation alive
    const ru0 = await measureHqLabelGeometry(page);
    await sleep(1100);
    const animLater = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getHqCommsAnimState());
    const antennaRotated = (
      Math.abs((animLater.antennaYawDeg || 0) - (ru0.anim1?.antennaYawDeg || 0)) > 0.05 ||
      Math.abs((animLater.canopyEdgeDispM || 0) - (ru0.anim1?.canopyEdgeDispM || 0)) > 0.0001 ||
      ((animLater.animTimeSec || 0) - (ru0.anim1?.animTimeSec || 0)) > 0.5
    );

    report.assert1HorizontalCentering.ru.deg0 = { deltaX: ru0.deltaX, absDeltaX: ru0.absDeltaX, visible: ru0.visible, text: ru0.text };
    report.assert2VerticalLowSeating = {
      labelCenterY: ru0.rect.centerY,
      labelBottom: ru0.rect.bottom,
      hqTentTopScreenY: ru0.hqTentTopScreenY,
      gapAboveTentPx: ru0.gapAboveTentPx,
      mortarIconCenterY: ru0.mortarIconCenterY,
      deltaYMortars: ru0.deltaYMortars,
      absDeltaYMortars: ru0.absDeltaYMortars,
      northCellCenterScreenY: ru0.northCellCenterScreenY
    };
    report.assert3FramelessCleanStyleAndAnim = {
      ruText: ru0.text,
      styles: ru0.styles,
      antennaYawDegT0: ru0.anim1?.antennaYawDeg,
      antennaYawDegT1: animLater?.antennaYawDeg,
      antennaRotated
    };

    assertCheck(ru0.visible, 'RU HQ label must be visible in Overview 0deg');
    assertCheck(ru0.text === 'ШТАБ', `Expected RU text 'ШТАБ', got '${ru0.text}'`);
    assertCheck(ru0.absDeltaX !== null && ru0.absDeltaX <= 1.5, `RU 0deg absDeltaX=${ru0.absDeltaX} > 1.5px`);
    assertCheck(ru0.gapAboveTentPx !== null && ru0.gapAboveTentPx >= 2 && ru0.gapAboveTentPx <= 10, `gapAboveTentPx=${ru0.gapAboveTentPx} outside [2..10]px`);
    assertCheck(ru0.absDeltaYMortars !== null && ru0.absDeltaYMortars <= 8, `absDeltaYMortars=${ru0.absDeltaYMortars} > 8px`);
    assertCheck(ru0.rect.centerY > ru0.northCellCenterScreenY + 20, `Label floated too close to north cell center (labelY=${ru0.rect.centerY}, northCellY=${ru0.northCellCenterScreenY})`);
    assertCheck(ru0.styles.backgroundColor === 'rgba(0, 0, 0, 0)', `backgroundColor=${ru0.styles.backgroundColor}`);
    assertCheck(ru0.styles.borderTopWidth === '0px', `borderTopWidth=${ru0.styles.borderTopWidth}`);
    assertCheck(ru0.styles.boxShadow === 'none', `boxShadow=${ru0.styles.boxShadow}`);
    assertCheck(ru0.styles.pointerEvents === 'none', `pointerEvents=${ru0.styles.pointerEvents}`);
    assertCheck(ru0.styles.fontSize === '11px', `1080p fontSize=${ru0.styles.fontSize}, expected 11px`);
    assertCheck(antennaRotated, 'HQ 3D antenna animation did not advance');

    if (CAPTURE_SHOTS) {
      const pFullRu = path.join(OUT_DIR, 'full_1080p_overview_ru.png');
      await page.screenshot({ path: pFullRu, type: 'png' });
      report.screenshots.full1080pOverviewRu = pFullRu;

      // Close-up crop framing HQ + neighbor МН-1, МН-2 and ТНК-2
      const cropClip = await page.evaluate(() => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const r3 = loop.renderer.renderer3d;
        const hq = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
        const pCenter = r3.projectTileToScreen(s, hq ? hq.x : 7, hq ? hq.y : 13, 0.7);
        const cx = pCenter?.x ?? 960;
        const cy = pCenter?.y ?? 780;
        const x = Math.max(0, Math.floor(cx - 380));
        const y = Math.max(0, Math.floor(cy - 250));
        return {
          x,
          y,
          width: Math.min(window.innerWidth - x, 760),
          height: Math.min(window.innerHeight - y, 360)
        };
      });
      const pCrop = path.join(OUT_DIR, 'crop_hq_and_neighbors_ru.png');
      await page.screenshot({ path: pCrop, clip: cropClip, type: 'png' });
      report.screenshots.cropHqAndNeighborsRu = pCrop;
    }

    // 2) Rotate 90°, 180°, 270° in RU and verify |deltaX| <= 1.5 px at every angle
    for (const angName of ['deg90', 'deg180', 'deg270']) {
      await page.evaluate(() => { window.__gzLoop.rotateCameraStep(1); });
      await page.waitForFunction(() => {
        const c = window.__gzLoop?.renderer?.renderer3d?.camera;
        return Boolean(c && Math.abs((c.yaw || 0) - (c.targetYaw ?? c.yaw ?? 0)) < 1e-4 && !c._cardinalStepAnim?.active);
      }, null, { timeout: 5000 }).catch(() => {});
      await sleep(750);
      const m = await measureHqLabelGeometry(page);
      report.assert1HorizontalCentering.ru[angName] = { deltaX: m.deltaX, absDeltaX: m.absDeltaX, visible: m.visible, text: m.text };
      assertCheck(m.visible && m.text === 'ШТАБ', `RU ${angName}: expected visible 'ШТАБ'`);
      assertCheck(m.absDeltaX !== null && m.absDeltaX <= 1.5, `RU ${angName}: absDeltaX=${m.absDeltaX} > 1.5px`);
    }
    // Rotate back to 0°
    await page.evaluate(() => { window.__gzLoop.rotateCameraStep(1); });
    await page.waitForFunction(() => {
      const c = window.__gzLoop?.renderer?.renderer3d?.camera;
      return Boolean(c && Math.abs((c.yaw || 0) - (c.targetYaw ?? c.yaw ?? 0)) < 1e-4 && !c._cardinalStepAnim?.active);
    }, null, { timeout: 5000 }).catch(() => {});
    await sleep(750);

    // 3) Measure Overview p95FrameMs
    report.perfAndInvariants.overviewP95FrameMs = await measureP95FrameMs(page, 1400);
    assertCheck(report.perfAndInvariants.overviewP95FrameMs <= 17.0, `overviewP95FrameMs=${report.perfAndInvariants.overviewP95FrameMs} > 17.0`);

    // 4) Switch to EN and check 0°/90°/180°/270° + capture EN screenshot
    await page.evaluate(() => {
      window.__gzLoop.state.lang = 'en';
      if (window.__gzLoop.ui?.setLang) window.__gzLoop.ui.setLang('en');
      window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState || {});
    });
    await sleep(300);
    const en0 = await measureHqLabelGeometry(page);
    report.assert1HorizontalCentering.en.deg0 = { deltaX: en0.deltaX, absDeltaX: en0.absDeltaX, visible: en0.visible, text: en0.text };
    report.assert3FramelessCleanStyleAndAnim.enText = en0.text;
    assertCheck(en0.visible && en0.text === 'HQ', `EN 0deg: expected 'HQ', got '${en0.text}'`);
    assertCheck(en0.absDeltaX !== null && en0.absDeltaX <= 1.5, `EN 0deg: absDeltaX=${en0.absDeltaX} > 1.5px`);
    if (CAPTURE_SHOTS) {
      const pEn = path.join(OUT_DIR, 'overview_en_hq.png');
      await page.screenshot({ path: pEn, type: 'png' });
      report.screenshots.overviewEnHq = pEn;
    }

    for (const angName of ['deg90', 'deg180', 'deg270']) {
      await page.evaluate(() => { window.__gzLoop.rotateCameraStep(1); });
      await page.waitForFunction(() => {
        const c = window.__gzLoop?.renderer?.renderer3d?.camera;
        return Boolean(c && Math.abs((c.yaw || 0) - (c.targetYaw ?? c.yaw ?? 0)) < 1e-4 && !c._cardinalStepAnim?.active);
      }, null, { timeout: 5000 }).catch(() => {});
      await sleep(700);
      const m = await measureHqLabelGeometry(page);
      report.assert1HorizontalCentering.en[angName] = { deltaX: m.deltaX, absDeltaX: m.absDeltaX, visible: m.visible, text: m.text };
      assertCheck(m.visible && m.text === 'HQ', `EN ${angName}: expected visible 'HQ'`);
      assertCheck(m.absDeltaX !== null && m.absDeltaX <= 1.5, `EN ${angName}: absDeltaX=${m.absDeltaX} > 1.5px`);
    }
    // Rotate back to 0° and restore RU
    await page.evaluate(() => {
      window.__gzLoop.state.lang = 'ru';
      if (window.__gzLoop.ui?.setLang) window.__gzLoop.ui.setLang('ru');
      window.__gzLoop.rotateCameraStep(1);
    });
    await page.waitForFunction(() => {
      const c = window.__gzLoop?.renderer?.renderer3d?.camera;
      return Boolean(c && Math.abs((c.yaw || 0) - (c.targetYaw ?? c.yaw ?? 0)) < 1e-4 && !c._cardinalStepAnim?.active);
    }, null, { timeout: 5000 }).catch(() => {});
    await sleep(700);

    // 5) SquadCam test: select МН-1 (neighbor next to HQ) or ШТ-2, enter SquadCam, verify behind-camera hiding AND visible-HQ centering!
    // First test ШТ-2 in SquadCam (looking north, so HQ at y=13 is BEHIND the camera => ndc.z > 1 => label MUST hide!)
    await page.evaluate(() => {
      const btn = document.getElementById('hud6a-cam-mode-btn');
      btn?.click();
    });
    await sleep(900);
    const sqBehind = await measureHqLabelGeometry(page);
    report.squadCamAndBehindCamera.behindCameraHidden = !sqBehind.visible;
    assertCheck(!sqBehind.visible, `Expected HQ label hidden when HQ is behind SquadCam camera, got visible=${sqBehind.visible}`);
    report.perfAndInvariants.squadCamP95FrameMs = await measureP95FrameMs(page, 1400);
    assertCheck(report.perfAndInvariants.squadCamP95FrameMs <= 17.0, `squadCamP95FrameMs=${report.perfAndInvariants.squadCamP95FrameMs} > 17.0`);

    // Now rotate SquadCam 180° via rotateCameraStep(1) x2 toward HQ so HQ is in view in SquadCam, verify centering & capture SquadCam screenshot
    await page.evaluate(() => {
      window.__gzLoop.rotateCameraStep(1);
    });
    await sleep(650);
    await page.evaluate(() => {
      window.__gzLoop.rotateCameraStep(1);
    });
    await sleep(850);
    const sqFacing = await measureHqLabelGeometry(page);
    report.squadCamAndBehindCamera.facingHq = {
      visible: sqFacing.visible,
      text: sqFacing.text,
      deltaX: sqFacing.deltaX,
      absDeltaX: sqFacing.absDeltaX
    };
    assertCheck(sqFacing.visible && sqFacing.text === 'ШТАБ', `SquadCam facing HQ: expected visible 'ШТАБ', got visible=${sqFacing.visible} text='${sqFacing.text}'`);
    assertCheck(sqFacing.absDeltaX !== null && sqFacing.absDeltaX <= 1.5, `SquadCam facing HQ: absDeltaX=${sqFacing.absDeltaX} > 1.5px`);
    if (CAPTURE_SHOTS) {
      const pSq = path.join(OUT_DIR, 'squadcam_hq_view.png');
      await page.screenshot({ path: pSq, type: 'png' });
      report.screenshots.squadCamHqView = pSq;
    }

    // Exit SquadCam back to Overview
    await page.evaluate(() => { document.getElementById('hud6a-cam-mode-btn')?.click(); });
    await sleep(900);

    // 6) 1280x720 viewport check (font-size: 10px & centered)
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(450);
    const m720 = await measureHqLabelGeometry(page);
    report.viewport720p = {
      visible: m720.visible,
      text: m720.text,
      fontSize: m720.styles.fontSize,
      deltaX: m720.deltaX,
      absDeltaX: m720.absDeltaX,
      gapAboveTentPx: m720.gapAboveTentPx
    };
    assertCheck(m720.visible && m720.text === 'ШТАБ', '720p: expected visible ШТАБ');
    assertCheck(m720.styles.fontSize === '10px', `720p: expected fontSize 10px, got ${m720.styles.fontSize}`);
    assertCheck(m720.absDeltaX !== null && m720.absDeltaX <= 1.5, `720p: absDeltaX=${m720.absDeltaX} > 1.5px`);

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

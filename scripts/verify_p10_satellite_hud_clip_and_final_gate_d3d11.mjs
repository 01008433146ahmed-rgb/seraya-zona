import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';
import { install } from './verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const outDir = path.join(process.env.TEMP || os.tmpdir(), 'seraya_zona_fix_p10');
fs.mkdirSync(outDir, { recursive: true });

const shotName = 'p10_01_satellite_hud_evenodd_clip_peak_d3d11.png';

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(960, 540);

  let peakShotPath = null;
  await page.exposeFunction('__p10TakePeakShot', async () => {
    const filePath = path.join(outDir, shotName);
    const png = await page.screenshot({ path: filePath });
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1920, 1080]);
    peakShotPath = filePath;
    return filePath;
  });

  const audit = await page.evaluate(async () => {
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';

    // Select assault unit ШТ-1 so bottom weapons bar (АВТОМАТ / ГРАНАТА / РПГ + АПТЕЧКА / ОБОРОНА + СПУТНИК / АРТА / РАКЕТА / ПОДВОЗ) is 100% populated
    const sht1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    if (sht1) {
      select(sht1);
    }
    await frames(10);

    const cv = L.renderer.canvas;
    const ctx = L.renderer.ctx;
    const cvRect = cv.getBoundingClientRect();
    const scaleX = cv.width / Math.max(1, cvRect.width);
    const scaleY = cv.height / Math.max(1, cvRect.height);

    const rectToCanvasPx = (r) => ({
      x0: Math.max(0, Math.floor((r.left - cvRect.left) * scaleX)),
      y0: Math.max(0, Math.floor((r.top - cvRect.top) * scaleY)),
      x1: Math.min(cv.width, Math.ceil((r.right - cvRect.left) * scaleX)),
      y1: Math.min(cv.height, Math.ceil((r.bottom - cvRect.top) * scaleY))
    });

    const getHudPanelBoxes = () => {
      const hdrEl = document.getElementById('hud6a-roster-hdr');
      const stripEl = document.getElementById('hud6a-squad-strip');
      const topBarEl = document.getElementById('hud6a-ai-bar') || document.getElementById('dev-top-bar');
      const bottomDockEl = document.getElementById('hud6a-bc');
      const minimapDockEl = document.getElementById('hud6a-br');

      const hdrR = hdrEl.getBoundingClientRect();
      const stripR = stripEl.getBoundingClientRect();
      let leftMinX = Math.min(hdrR.left, stripR.left);
      let leftMinY = Math.min(hdrR.top, stripR.top - 16);
      let leftMaxX = Math.max(hdrR.right, stripR.right);
      let leftMaxY = Math.max(hdrR.bottom, stripR.bottom);
      const cards = stripEl.querySelectorAll('.hud6a-sq-tile');
      for (let i = 0; i < cards.length; i++) {
        const cr = cards[i].getBoundingClientRect();
        if (cr.width > 2 && cr.height > 2) {
          leftMinX = Math.min(leftMinX, cr.left);
          leftMinY = Math.min(leftMinY, cr.top);
          leftMaxX = Math.max(leftMaxX, cr.right);
          leftMaxY = Math.max(leftMaxY, cr.bottom);
        }
      }

      return {
        leftSidebarRoster: rectToCanvasPx({ left: leftMinX, top: leftMinY, right: leftMaxX, bottom: leftMaxY }),
        topStatusBar: rectToCanvasPx(topBarEl.getBoundingClientRect()),
        bottomWeaponsDock: rectToCanvasPx(bottomDockEl.getBoundingClientRect()),
        rightMinimapDock: rectToCanvasPx(minimapDockEl.getBoundingClientRect())
      };
    };

    const hudBoxes = getHudPanelBoxes();

    // Hook drawClippedSatelliteScan to measure exact pixel delta written by the 2D satellite scanner pass on the peak frame!
    let peakSampled = false;
    let peakScanProgress = 0;
    let centerViewportSatellitePixels = 0;
    let hudPanelSatelliteBleedPixels = 0;
    let hudCanvasGoldenPixelsInPanels = 0;
    const perPanelBleed = {
      leftSidebarRoster: 0,
      topStatusBar: 0,
      bottomWeaponsDock: 0,
      rightMinimapDock: 0
    };

    const isInsideBox = (x, y, b) => x >= b.x0 && x < b.x1 && y >= b.y0 && y < b.y1;

    const origDrawClipped = L.renderer.drawClippedSatelliteScan.bind(L.renderer);
    L.renderer.drawClippedSatelliteScan = function (st) {
      const sw = R._satRevealWave;
      const tProg = sw?.shot ? ((sw.elapsed - sw.panMs) / Math.max(1, sw.duration)) : -1;
      const shouldMeasurePeak = Boolean(!peakSampled && sw?.shot && tProg >= 0.44 && tProg <= 0.62);
      let beforeImg = null;
      if (shouldMeasurePeak) {
        beforeImg = ctx.getImageData(0, 0, cv.width, cv.height).data;
      }
      origDrawClipped(st);
      if (shouldMeasurePeak && beforeImg) {
        peakSampled = true;
        peakScanProgress = +tProg.toFixed(3);
        const afterImg = ctx.getImageData(0, 0, cv.width, cv.height).data;
        const w = cv.width;
        const h = cv.height;
        const boxes = getHudPanelBoxes();
        for (let y = 0; y < h; y++) {
          for (let x = 0; x < w; x++) {
            const idx = (y * w + x) * 4;
            const dR = Math.abs(afterImg[idx] - beforeImg[idx]);
            const dG = Math.abs(afterImg[idx + 1] - beforeImg[idx + 1]);
            const dB = Math.abs(afterImg[idx + 2] - beforeImg[idx + 2]);
            const dA = Math.abs(afterImg[idx + 3] - beforeImg[idx + 3]);
            const changed = (dR + dG + dB + dA) > 0;

            const r = afterImg[idx];
            const g = afterImg[idx + 1];
            const b = afterImg[idx + 2];
            const a = afterImg[idx + 3];
            const isGoldenSatInk = a >= 14 && r >= 185 && g >= 145 && (r - b) >= 35;

            const inLeft = isInsideBox(x, y, boxes.leftSidebarRoster);
            const inTop = isInsideBox(x, y, boxes.topStatusBar);
            const inBottom = isInsideBox(x, y, boxes.bottomWeaponsDock);
            const inRight = isInsideBox(x, y, boxes.rightMinimapDock);
            const inAnyHud = inLeft || inTop || inBottom || inRight;

            if (changed) {
              if (inAnyHud) {
                hudPanelSatelliteBleedPixels++;
                if (inLeft) perPanelBleed.leftSidebarRoster++;
                if (inTop) perPanelBleed.topStatusBar++;
                if (inBottom) perPanelBleed.bottomWeaponsDock++;
                if (inRight) perPanelBleed.rightMinimapDock++;
              } else {
                centerViewportSatellitePixels++;
              }
            }
            if (inAnyHud && isGoldenSatInk) {
              hudCanvasGoldenPixelsInPanels++;
            }
          }
        }
        window.__p10WantPeakShot = true;
      }
    };

    let scanTriggered = false;
    let scanFrames = 0;
    try {
      scanTriggered = Boolean(L.triggerSectorSatellitePulse());
      const deadline = performance.now() + 12000;
      while (R._satRevealWave?.shot && performance.now() < deadline) {
        await new Promise((res) => requestAnimationFrame(res));
        scanFrames++;
        if (window.__p10WantPeakShot) {
          window.__p10WantPeakShot = false;
          const tPause = performance.now();
          await window.__p10TakePeakShot();
          if (R._satRevealWave) {
            R._satRevealWave.started += (performance.now() - tPause);
          }
        }
      }
    } finally {
      L.renderer.drawClippedSatelliteScan = origDrawClipped;
    }

    const p95FrameMs = await frames(90);

    return {
      gpu,
      viewport: [innerWidth, innerHeight],
      scenario: S.scenarioId,
      scanTriggered,
      scanFrames,
      peakSampled,
      peakScanProgress,
      hudBoxes,
      clipTelemetry: L.renderer._lastSatelliteHudClipTelemetry || null,
      centerViewportSatellitePixels,
      hudPanelSatelliteBleedPixels,
      hudCanvasGoldenPixelsInPanels,
      perPanelBleed,
      p95FrameMs
    };
  });

  if (!peakShotPath) {
    const fallbackPath = path.join(outDir, shotName);
    await page.screenshot({ path: fallbackPath });
    peakShotPath = fallbackPath;
  }

  const report = {
    ...audit,
    screenshot: peakShotPath,
    consoleErrors: errors
  };

  const reportPath = path.join(outDir, 'p10_satellite_hud_clip_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log('Report written to:', reportPath);
  console.log(JSON.stringify(report, null, 2));

  assert.deepEqual(errors, []);
  assert.match(report.gpu, /GTX 1080 Ti.*Direct3D11/i);
  assert.deepEqual(report.viewport, [1920, 1080]);
  assert.equal(report.scanTriggered, true, 'Expected triggerSectorSatellitePulse() to start satellite scan');
  assert.equal(report.peakSampled, true, 'Expected peak satellite scan frame to be sampled');
  assert.ok(report.centerViewportSatellitePixels >= 1500, `Expected >= 1500 satellite scanner pixels in free 3D viewport, got ${report.centerViewportSatellitePixels}`);
  assert.equal(report.hudPanelSatelliteBleedPixels, 0, `Expected 0 satellite bleed pixels inside HUD panels, got ${report.hudPanelSatelliteBleedPixels} (${JSON.stringify(report.perPanelBleed)})`);
  assert.equal(report.hudCanvasGoldenPixelsInPanels, 0, `Expected 0 golden canvas pixels inside HUD panels, got ${report.hudCanvasGoldenPixelsInPanels}`);
  assert.ok(report.p95FrameMs <= 16.8, `p95FrameMs=${report.p95FrameMs}ms > 16.8ms`);

  console.log('[verify_p10_satellite_hud_clip_and_final_gate_d3d11] PASS');
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=d3d11', '--enable-webgl']
});
try {
  await withCityServer(path.resolve('dist'), (port) => run(browser, port));
} finally {
  await browser.close();
}

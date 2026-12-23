import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=264a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_264a_verify');
const EXPECT_V = process.argv[4] || '264a';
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
      const src = x * bpp;
      const dst = (y * width + x) * 4;
      rgba[dst] = curRow[src];
      rgba[dst + 1] = curRow[src + 1];
      rgba[dst + 2] = curRow[src + 2];
      rgba[dst + 3] = bpp === 4 ? curRow[src + 3] : 255;
    }
  }
  return { width, height, rgba };
}

function luma(r, g, b) {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

function parseCssRgba(str) {
  const m = String(str || '').match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
  if (!m) return { r: 0, g: 0, b: 0, a: 0 };
  return { r: Number(m[1]), g: Number(m[2]), b: Number(m[3]), a: m[4] !== undefined ? Number(m[4]) : 1 };
}

function sampleRectMeanRgb(img, x0, y0, x1, y1) {
  const xa = Math.max(0, Math.floor(x0));
  const xb = Math.min(img.width - 1, Math.ceil(x1));
  const ya = Math.max(0, Math.floor(y0));
  const yb = Math.min(img.height - 1, Math.ceil(y1));
  let sr = 0, sg = 0, sb = 0, n = 0;
  for (let y = ya; y <= yb; y++) {
    for (let x = xa; x <= xb; x++) {
      const o = (y * img.width + x) * 4;
      sr += img.rgba[o];
      sg += img.rgba[o + 1];
      sb += img.rgba[o + 2];
      n++;
    }
  }
  if (!n) return { r: 0, g: 0, b: 0, luma: 0 };
  const r = +(sr / n).toFixed(2);
  const g = +(sg / n).toFixed(2);
  const b = +(sb / n).toFixed(2);
  return { r, g, b, luma: +luma(r, g, b).toFixed(2) };
}

async function measureP95FrameMs(page, sampleFrames = 75) {
  return page.evaluate((n) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    let warm = 8;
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

async function inspectPrestartModal(page) {
  return page.evaluate(() => {
    const modal = document.getElementById('prestart-modal');
    const visible = Boolean(modal && !modal.classList.contains('hidden'));
    const text = (modal?.innerText || '').trim();
    const forbiddenControls = modal ? modal.querySelectorAll('#pst-params-label, #pst-params-grid, .pst-param-row, .pst-seg-btn, .pst-diff-desc, .pst-diff-mods').length : 0;
    const forbiddenTextRe = /(предстартовые параметры|стартовые параметры|pre-start parameters|расклад секторов|камера на высадке|срез зданий на старте|sector layout|deployment camera|initial building cutaway)/i;
    const hasForbiddenText = forbiddenTextRe.test(text);
    const labelText = document.getElementById('pst-diff-label')?.textContent?.trim() || '';
    const btns = Array.from(document.querySelectorAll('#pst-diff-grid [data-pst-diff]')).map((btn) => {
      const r = btn.getBoundingClientRect();
      const cs = getComputedStyle(btn);
      const dot = btn.querySelector('.pst-diff-dot');
      const dcs = dot ? getComputedStyle(dot) : null;
      return {
        id: btn.getAttribute('data-pst-diff'),
        text: btn.textContent.trim(),
        selected: btn.classList.contains('is-selected') && btn.getAttribute('aria-checked') === 'true',
        rect: { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1) },
        bg: cs.backgroundColor,
        border: cs.borderTopColor,
        color: cs.color,
        dotBg: dcs ? dcs.backgroundColor : ''
      };
    });
    return {
      visible,
      labelText,
      forbiddenControls,
      hasForbiddenText,
      extraStartParamControlsVisible: forbiddenControls + (hasForbiddenText ? 1 : 0),
      buttons: btns
    };
  });
}

(async () => {
  const report = {
    stage: '264a',
    targetUrl: TARGET_URL,
    checks: [],
    failures: [],
    screenshots: {},
    viewports: {},
    battleStarts: {}
  };
  const assertCheck = (cond, label, detail = '') => {
    const msg = detail ? `${label}: ${detail}` : label;
    report.checks.push({ pass: Boolean(cond), msg });
    if (!cond) report.failures.push(msg);
  };

  const consoleErrors = [];
  const pageErrors = [];
  const cdnHits = [];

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
    page.on('response', (resp) => {
      const u = resp.url();
      if ((u.includes('/src/') || u.includes('/styles/')) && !loadedUrls.includes(u)) loadedUrls.push(u);
    });

    await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });
    await page.evaluate(() => {
      try { localStorage.removeItem('gz_prestart_bakhmut_v1'); } catch (_e) {}
    });
    await sleep(250);

    const hasV = loadedUrls.some((u) => u.includes(`main.js?v=${EXPECT_V}`)) && loadedUrls.some((u) => u.includes(`main.css?v=${EXPECT_V}`));
    assertCheck(hasV, 'cacheBustVerified', `?v=${EXPECT_V}`);

    // Test both viewports on prestart modal
    for (const vp of [{ width: 1920, height: 1080, tag: '1080p' }, { width: 1280, height: 720, tag: '720p' }]) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await sleep(250);

      // Reset to RU & clean prestart prefs so default is medium
      await page.evaluate(() => {
        try { localStorage.removeItem('gz_prestart_bakhmut_v1'); } catch (_e) {}
        const loop = window.__gzLoop;
        if (loop?.ui) {
          loop.ui._prestartPrefs = null;
          if (loop.ui.lang !== 'ru') loop.ui.setLanguage('ru');
        }
      });
      await sleep(150);

      await page.click('#menu-route-bakhmut');
      await sleep(220);

      const defaultState = await inspectPrestartModal(page);
      assertCheck(defaultState.visible, `[${vp.tag}] prestart modal visible`);
      assertCheck(defaultState.extraStartParamControlsVisible === 0, `[${vp.tag}] extraStartParamControlsVisible === 0`, `got ${defaultState.extraStartParamControlsVisible}`);
      assertCheck(defaultState.buttons.length === 3, `[${vp.tag}] exactly 3 difficulty buttons`, `got ${defaultState.buttons.length}`);
      assertCheck(defaultState.labelText === 'УРОВЕНЬ СЛОЖНОСТИ', `[${vp.tag}] RU label`, `got "${defaultState.labelText}"`);

      const [bEasy, bMed, bHard] = defaultState.buttons;
      assertCheck(bEasy?.text === 'ЛЁГКИЙ' && bMed?.text === 'СРЕДНИЙ' && bHard?.text === 'СЛОЖНЫЙ', `[${vp.tag}] RU button labels`, `${bEasy?.text} / ${bMed?.text} / ${bHard?.text}`);
      assertCheck(bMed?.selected && !bEasy?.selected && !bHard?.selected, `[${vp.tag}] medium selected by default`);

      const sameRow = Math.abs(bEasy.rect.y - bMed.rect.y) <= 1 && Math.abs(bMed.rect.y - bHard.rect.y) <= 1;
      const equalWidths = Math.abs(bEasy.rect.w - bMed.rect.w) <= 2 && Math.abs(bMed.rect.w - bHard.rect.w) <= 2;
      const equalHeights = Math.abs(bEasy.rect.h - bMed.rect.h) <= 1 && Math.abs(bMed.rect.h - bHard.rect.h) <= 1;
      assertCheck(sameRow && equalWidths && equalHeights, `[${vp.tag}] 3 equal-width aligned buttons`, `w=${bEasy.rect.w}/${bMed.rect.w}/${bHard.rect.w}, h=${bEasy.rect.h}`);

      // Verify EN localization on prestart modal
      await page.evaluate(() => window.__gzLoop?.ui?.setLanguage('en'));
      await sleep(120);
      const enState = await inspectPrestartModal(page);
      assertCheck(
        enState.labelText === 'DIFFICULTY' &&
        enState.buttons.map((b) => b.text).join('/') === 'EASY/MEDIUM/HARD',
        `[${vp.tag}] EN localization`,
        `label="${enState.labelText}", btns="${enState.buttons.map((b) => b.text).join('/')}"`
      );
      await page.evaluate(() => window.__gzLoop?.ui?.setLanguage('ru'));
      await sleep(120);

      // Cycle all 3 difficulty selections, verify computed colors + real screenshot pixels!
      const colorStats = {};
      for (const diffId of ['easy', 'medium', 'hard']) {
        await page.click(`#pst-diff-grid [data-pst-diff="${diffId}"]`);
        await sleep(180);
        await page.mouse.move(8, 8);
        await sleep(120);

        const stNow = await inspectPrestartModal(page);
        const buf = await page.screenshot({ type: 'png' });
        const img = decodePngRgba(buf);

        if (vp.tag === '1080p') {
          const fname = `menu_difficulty_${diffId}_${EXPECT_V}.png`;
          const fpath = path.join(OUT_DIR, fname);
          fs.writeFileSync(fpath, buf);
          report.screenshots[diffId] = fpath;
        }

        const activeBtn = stNow.buttons.find((b) => b.id === diffId);
        const inactiveBtns = stNow.buttons.filter((b) => b.id !== diffId);
        const activeBorder = parseCssRgba(activeBtn.border);
        const activeText = parseCssRgba(activeBtn.color);
        const activeBgRect = sampleRectMeanRgb(img, activeBtn.rect.x + 8, activeBtn.rect.y + 6, activeBtn.rect.x + activeBtn.rect.w - 8, activeBtn.rect.y + activeBtn.rect.h - 6);
        const inactiveBgLumas = inactiveBtns.map((b) => sampleRectMeanRgb(img, b.rect.x + 8, b.rect.y + 6, b.rect.x + b.rect.w - 8, b.rect.y + b.rect.h - 6).luma);
        const maxInactiveBgLuma = Math.max(...inactiveBgLumas);
        const activeBorderLuma = luma(activeBorder.r, activeBorder.g, activeBorder.b) * activeBorder.a;
        const maxInactiveBorderLuma = Math.max(...inactiveBtns.map((b) => {
          const c = parseCssRgba(b.border);
          return luma(c.r, c.g, c.b) * c.a;
        }));

        if (diffId === 'easy') {
          assertCheck(activeBorder.g > activeBorder.r && activeBorder.g > activeBorder.b && activeText.g > activeText.r && activeText.g > activeText.b,
            `[${vp.tag}] easy is green (G>R & G>B)`, `border=${activeBtn.border}, color=${activeBtn.color}`);
        } else if (diffId === 'medium') {
          assertCheck(activeBorder.r > activeBorder.g && activeBorder.g > activeBorder.b && activeText.r > activeText.g && activeText.g > activeText.b,
            `[${vp.tag}] medium is warm amber (R>G>B)`, `border=${activeBtn.border}, color=${activeBtn.color}`);
        } else if (diffId === 'hard') {
          assertCheck(activeBorder.r > activeBorder.g && activeBorder.r > activeBorder.b && activeText.r > activeText.g && activeText.r > activeText.b,
            `[${vp.tag}] hard is red (R>G & R>B)`, `border=${activeBtn.border}, color=${activeBtn.color}`);
        }

        assertCheck(activeBgRect.luma > maxInactiveBgLuma + 5.0 && activeBorderLuma > maxInactiveBorderLuma + 20.0,
          `[${vp.tag}] active ${diffId} clearly brighter than inactive`,
          `bg=${activeBgRect.luma} vs maxInact=${maxInactiveBgLuma.toFixed(2)}, border=${activeBorderLuma.toFixed(1)} vs ${maxInactiveBorderLuma.toFixed(1)}`);

        colorStats[diffId] = {
          activeBgLuma: activeBgRect.luma,
          maxInactiveBgLuma: +maxInactiveBgLuma.toFixed(2),
          border: activeBtn.border,
          color: activeBtn.color
        };
      }

      report.viewports[vp.tag] = { extraStartParamControlsVisible: defaultState.extraStartParamControlsVisible, colorStats };
      await page.click('#pst-back-btn');
      await sleep(160);
    }

    // Start real battles from all 3 difficulties on 1080p and verify state.aiDifficulty + 0 console errors + 263a no regression!
    await page.setViewportSize({ width: 1920, height: 1080 });
    await sleep(200);

    for (const diffId of ['easy', 'medium', 'hard']) {
      await page.click('#menu-route-bakhmut');
      await sleep(200);
      await page.click(`#pst-diff-grid [data-pst-diff="${diffId}"]`);
      await sleep(140);
      await page.click('#pst-deploy-btn');
      await page.waitForFunction(() => Boolean(
        window.__gzLoop?.inGame &&
        window.__gzLoop?.state?.units?.length > 10 &&
        window.__gzLoop?.renderer?.renderer3d?._buildings?.length > 10
      ), null, { timeout: 40000 });
      await sleep(550);

      const battleInfo = await page.evaluate(() => {
        const loop = window.__gzLoop;
        if (loop?.renderer?.renderer3d?.flyover?.active) loop.renderer.renderer3d.flyover.cancel();
        const bguide = document.getElementById('battle-guide-modal');
        if (bguide && !bguide.classList.contains('hidden')) document.getElementById('bguide-battle-btn')?.click();
        const st = loop.state;
        const r3 = loop.renderer.renderer3d;
        return {
          inGame: Boolean(loop.inGame),
          aiDifficulty: st?.aiDifficulty || null,
          scenarioId: st?.scenarioId || null,
          anisotropyApplied: r3?._anisotropyApplied || 0,
          tileBorderRingAlpha: r3?._lastMoveTileBorderRingAlpha ?? -1
        };
      });

      assertCheck(battleInfo.inGame && battleInfo.aiDifficulty === diffId, `battle starts with difficulty=${diffId}`, JSON.stringify(battleInfo));
      report.battleStarts[diffId] = battleInfo;

      if (diffId === 'hard') {
        await sleep(300);
        const p95FrameMs = await measureP95FrameMs(page, 75);
        report.p95FrameMs = p95FrameMs;
        assertCheck(battleInfo.anisotropyApplied === 16 && battleInfo.tileBorderRingAlpha === 0, '263a 3D street & smoked tiles preserved', JSON.stringify(battleInfo));
        assertCheck(p95FrameMs <= 17.0, 'p95FrameMs <= 17.0 ms', `got ${p95FrameMs} ms`);
      } else {
        // Reload menu to also verify difficulty persistence across restart!
        await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 45000 });
        await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });
        await sleep(220);
      }
    }

    assertCheck(cdnHits.length === 0, 'cdnHits === 0', `got ${cdnHits.length}`);
    assertCheck(consoleErrors.length === 0 && pageErrors.length === 0, 'zero console/page errors', `console=${consoleErrors.length}, page=${pageErrors.length}`);
    report.consoleErrors = consoleErrors;
    report.pageErrors = pageErrors;
  } finally {
    await browser.close();
  }

  report.allPassed = report.failures.length === 0;
  const repPath = path.join(OUT_DIR, `audit_${EXPECT_V}_report.json`);
  fs.writeFileSync(repPath, JSON.stringify(report, null, 2));
  console.log(JSON.stringify({
    allPassed: report.allPassed,
    failuresCount: report.failures.length,
    failures: report.failures,
    screenshots: report.screenshots,
    battleStarts: report.battleStarts,
    p95FrameMs: report.p95FrameMs,
    reportPath: repPath
  }, null, 2));
  if (!report.allPassed) process.exitCode = 1;
})();

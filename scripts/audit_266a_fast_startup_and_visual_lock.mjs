import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=266a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_266a_verify');
const EXPECT_V = process.argv[4] || '266a';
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

function samplePatch(img, cx, cy, rad = 4) {
  let sumR = 0, sumG = 0, sumB = 0, cnt = 0, warmCnt = 0;
  const x0 = Math.max(0, Math.round(cx) - rad);
  const x1 = Math.min(img.width - 1, Math.round(cx) + rad);
  const y0 = Math.max(0, Math.round(cy) - rad);
  const y1 = Math.min(img.height - 1, Math.round(cy) + rad);
  for (let y = y0; y <= y1; y++) {
    for (let x = x0; x <= x1; x++) {
      const i = (y * img.width + x) * 4;
      const r = img.rgba[i], g = img.rgba[i + 1], b = img.rgba[i + 2];
      sumR += r; sumG += g; sumB += b; cnt++;
      if (r >= g && g >= b && (r - b) >= 4) warmCnt++;
    }
  }
  if (!cnt) return { r: 0, g: 0, b: 0, luma: 0, bMinusR: 0, warmCnt: 0 };
  const r = sumR / cnt, g = sumG / cnt, b = sumB / cnt;
  return {
    r: +r.toFixed(1),
    g: +g.toFixed(1),
    b: +b.toFixed(1),
    luma: +luma(r, g, b).toFixed(2),
    bMinusR: +(b - r).toFixed(2),
    warmCnt
  };
}

async function runViewportAudit(browser, vp, captureScreenshot) {
  const ctx = await browser.newContext({ viewport: vp });
  const page = await ctx.newPage();
  const consoleErrors = [];
  const pageErrors = [];
  const cdnHits = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => pageErrors.push(String(err)));
  page.on('request', (req) => {
    const url = req.url();
    if (/^https?:\/\//i.test(url) && !url.startsWith('http://127.0.0.1') && !url.startsWith('http://localhost') && !url.startsWith('https://01008433146ahmed-rgb.github.io')) {
      cdnHits.push(url);
    }
  });

  try {
    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForSelector('#menu-route-bakhmut', { state: 'visible', timeout: 20000 });
    await sleep(300);

    const cacheBustCheck = await page.evaluate((expectV) => {
      const links = [...document.querySelectorAll('link[rel="stylesheet"]')].map((l) => l.getAttribute('href') || '');
      const scripts = [...document.querySelectorAll('script[type="module"]')].map((s) => s.getAttribute('src') || '');
      const okCss = links.some((h) => h.includes(`?v=${expectV}`));
      const okJs = scripts.some((s) => s.includes(`?v=${expectV}`));
      return { okCss, okJs, links, scripts };
    }, EXPECT_V);

    // 1. Measure "Начать игру" -> prestart modal painted
    const t_startGameMs = await page.evaluate(() => new Promise((resolve) => {
      const btn = document.getElementById('menu-route-bakhmut');
      const t0 = performance.now();
      btn.click();
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          resolve(+(performance.now() - t0).toFixed(1));
        });
      });
    }));

    const prestartCheck = await page.evaluate(() => {
      const modal = document.getElementById('prestart-modal');
      const visible = modal && !modal.classList.contains('hidden');
      const diffBtns = [...document.querySelectorAll('#prestart-modal [data-diff], #prestart-modal .pst-diff-btn')];
      return { visible, diffBtnCount: diffBtns.length };
    });

    // 2. Measure "В бой" (Cold) -> first WebGL battle frame painted
    const coldResult = await page.evaluate(() => new Promise((resolve) => {
      const btn = document.getElementById('pst-deploy-btn');
      const t0 = performance.now();
      btn.click();
      const poll = () => {
        const g = window.__gzLoop;
        const r3d = g?.renderer?.renderer3d;
        const modal = document.getElementById('prestart-modal');
        const battleReady = Boolean(g?.state?.grid && modal?.classList.contains('hidden') && r3d?._perfStartup?.ensureTerrainBuilds >= 1);
        if (battleReady || (performance.now() - t0) > 15000) {
          resolve({
            t_enterBattleColdMs: +(performance.now() - t0).toFixed(1),
            timedOut: !battleReady,
            perf: { ...(r3d?._perfStartup || {}) },
            anisotropyApplied: r3d?._anisotropyApplied || 1
          });
        } else {
          requestAnimationFrame(poll);
        }
      };
      requestAnimationFrame(poll);
    }));

    await sleep(700);

    // 3. Measure frame times (p95FrameMs)
    const frameStats = await page.evaluate(() => new Promise((resolve) => {
      const dts = [];
      let last = performance.now();
      let count = 0;
      const step = (now) => {
        dts.push(now - last);
        last = now;
        count++;
        if (count >= 60) {
          dts.sort((a, b) => a - b);
          const p95 = dts[Math.min(dts.length - 1, Math.floor(dts.length * 0.95))];
          const avg = dts.reduce((a, b) => a + b, 0) / dts.length;
          resolve({ p95FrameMs: +p95.toFixed(2), avgFrameMs: +avg.toFixed(2) });
        } else {
          requestAnimationFrame(step);
        }
      };
      requestAnimationFrame(step);
    }));

    // 4. Visual parity & HQ badge checks (1080p)
    let visualParity = null;
    if (captureScreenshot) {
      const shotPath = path.join(OUT_DIR, `full_1080p_fast_boot_parity_${EXPECT_V}.png`);
      const buf = await page.screenshot({ path: shotPath });
      const img = decodePngRgba(buf);

      const sceneMeta = await page.evaluate(() => {
        const g = window.__gzLoop;
        const r3d = g?.renderer?.renderer3d;
        const s = g?.state;
        const S = 3.0;
        const W = s?.width || 18;
        const H = s?.height || 14;
        const pts = [];
        const moveArr = s?.highlights?.move || s?.highlights?.moves || [];
        const moveSet = new Set(moveArr.map((m) => `${m.x},${m.y}`));
        const unitSet = new Set((s?.units || []).filter((u) => u.alive).map((u) => `${u.x},${u.y}`));
        for (let gy = H - 2; gy <= H - 1; gy++) {
          for (let gx = 2; gx <= W - 3; gx++) {
            const tl = s?.grid?.[gy]?.[gx];
            if (!tl || tl.type === 'building' || tl.type === 'urban_block') continue;
            if (moveSet.has(`${gx},${gy}`) || unitSet.has(`${gx},${gy}`)) continue;
            const proj = r3d?.projectTileToScreen?.(s, gx, gy, 0.02);
            if (proj && proj.visible && proj.x > 160 && proj.x < 1760 && proj.y > 260 && proj.y < 860) {
              pts.push({ gx, gy, x: proj.x, y: proj.y });
            }
          }
        }
        const el = document.getElementById('hud6a-hq-world-label');
        const box = el?.querySelector('.hq-badge-box')?.getBoundingClientRect();
        const track = el?.querySelector('.hq-hp-track')?.getBoundingClientRect();
        const txt = (el?.innerText || '').trim();
        const hqMeta = el && box && track ? {
          hasTextLabel: txt.length > 0,
          badgeLeftX: Math.round(box.x),
          badgeRightX: Math.round(box.x + box.width),
          badgeOuterW: Math.round(box.width),
          badgeOuterH: Math.round(box.height),
          barLeftX: Math.round(track.x),
          barRightX: Math.round(track.x + track.width),
          barWidth: Math.round(track.width),
          barHeight: Math.round(track.height)
        } : null;
        return { openRoadPts: pts.slice(0, 12), hqMeta };
      });

      const roadSamples = sceneMeta.openRoadPts.map((pt) => samplePatch(img, pt.x, pt.y, 4));
      const roadLumas = roadSamples.map((s) => s.luma).filter((v) => v > 5 && v < 48);
      const meanRoadLuma = roadLumas.length ? +(roadLumas.reduce((a, b) => a + b, 0) / roadLumas.length).toFixed(2) : 0;
      const meanBMinusR = roadSamples.length ? +(roadSamples.reduce((a, b) => a + b.bMinusR, 0) / roadSamples.length).toFixed(2) : 0;
      const warmOrOlivePixelsCount = roadSamples.reduce((a, b) => a + b.warmCnt, 0);

      visualParity = {
        screenshot: shotPath,
        sampleCount: roadSamples.length,
        screenRoadLuma: meanRoadLuma,
        meanBMinusR,
        warmOrOlivePixelsCount,
        hqMeta: sceneMeta.hqMeta
      };
    }

    // 5. Cached Re-entry on SAME layout (same scenario + same seed) -> duplicateSceneBuildCount === 0, <= 120 ms
    const cachedResult = await page.evaluate(() => new Promise((resolve) => {
      const g = window.__gzLoop;
      const r3d = g?.renderer?.renderer3d;
      const prevBuilds = r3d?._perfStartup?.ensureTerrainBuilds || 0;
      const prevBakes = r3d?._perfStartup?.roadBakeCalls || 0;
      const opts = { ...(g.lastLaunchConfig || {}) };
      const t0 = performance.now();
      g.startMatch(opts);
      requestAnimationFrame(() => {
        const dt = +(performance.now() - t0).toFixed(1);
        const afterBuilds = r3d?._perfStartup?.ensureTerrainBuilds || 0;
        const afterBakes = r3d?._perfStartup?.roadBakeCalls || 0;
        resolve({
          t_enterBattleCachedMs: dt,
          duplicateSceneBuildCount: afterBuilds - prevBuilds,
          duplicateRoadBakeCount: afterBakes - prevBakes,
          cachedDiag: {
            prevSig: r3d?._perfStartup?.prevSig,
            lastSig: r3d?._perfStartup?.lastSig,
            hasCleanBefore: r3d?._perfStartup?.hasCleanBefore
          }
        });
      });
    }));

    return {
      viewport: `${vp.width}x${vp.height}`,
      cacheBustCheck,
      prestartCheck,
      t_startGameMs,
      ...coldResult,
      ...cachedResult,
      frameStats,
      visualParity,
      cdnHitsCount: cdnHits.length,
      consoleErrorsCount: consoleErrors.length + pageErrors.length,
      consoleErrors: [...consoleErrors, ...pageErrors]
    };
  } finally {
    await ctx.close();
  }
}

async function main() {
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const r1080 = await runViewportAudit(browser, { width: 1920, height: 1080 }, true);
    const r720 = await runViewportAudit(browser, { width: 1280, height: 720 }, false);

    const hq = r1080.visualParity?.hqMeta;
    const checks = {
      cacheBustOk: r1080.cacheBustCheck.okCss && r1080.cacheBustCheck.okJs,
      startGameFast1080: r1080.t_startGameMs <= 120,
      startGameFast720: r720.t_startGameMs <= 120,
      roadBakeFast1080: (r1080.perf.roadMegatextureBakeMs ?? 9999) <= 180,
      enterBattleColdFast1080: r1080.t_enterBattleColdMs <= 450,
      enterBattleColdFast720: r720.t_enterBattleColdMs <= 450,
      enterBattleCachedFast1080: r1080.t_enterBattleCachedMs <= 120,
      zeroDuplicateSceneBuilds: r1080.duplicateSceneBuildCount === 0 && r1080.duplicateRoadBakeCount === 0,
      anisotropy16x: r1080.anisotropyApplied >= 16,
      roadLumaParity: r1080.visualParity.screenRoadLuma >= 24.5 && r1080.visualParity.screenRoadLuma <= 31.5,
      roadColdBlueParity: r1080.visualParity.meanBMinusR >= 9.0 && r1080.visualParity.warmOrOlivePixelsCount === 0,
      hqFlushParity: Boolean(hq && hq.hasTextLabel === false && hq.barLeftX === hq.badgeLeftX && hq.barRightX === hq.badgeRightX && hq.barWidth === hq.badgeOuterW),
      p95FrameOk1080: r1080.frameStats.p95FrameMs <= 17.0,
      p95FrameOk720: r720.frameStats.p95FrameMs <= 17.0,
      zeroCdnHits: r1080.cdnHitsCount === 0 && r720.cdnHitsCount === 0,
      zeroConsoleErrors: r1080.consoleErrorsCount === 0 && r720.consoleErrorsCount === 0
    };
    const allPassed = Object.values(checks).every(Boolean);

    const report = {
      targetUrl: TARGET_URL,
      expectV: EXPECT_V,
      allPassed,
      checks,
      r1080,
      r720
    };
    const reportPath = path.join(OUT_DIR, `audit_${EXPECT_V}_report.json`);
    fs.writeFileSync(reportPath, JSON.stringify(report, null, 2));
    console.log(JSON.stringify({ allPassed, checks, r1080: { ...r1080, visualParity: r1080.visualParity }, r720: { t_startGameMs: r720.t_startGameMs, t_enterBattleColdMs: r720.t_enterBattleColdMs, t_enterBattleCachedMs: r720.t_enterBattleCachedMs, frameStats: r720.frameStats, consoleErrorsCount: r720.consoleErrorsCount } }, null, 2));
    if (!allPassed) process.exitCode = 1;
  } finally {
    await browser.close();
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});

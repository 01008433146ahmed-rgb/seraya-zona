import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
function getArg(name, def) {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : def;
}
function hasFlag(name) {
  return args.includes(name);
}

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=224e');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_224e_fix_local_verify'));
const EXPECT_CACHE_BUST = getArg('--expect-v', '');
const CAPTURE_SHOTS = !hasFlag('--no-shots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureFrameStats(page, frames = 75) {
  return page.evaluate((count) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    const step = (now) => {
      dts.push(now - last);
      last = now;
      if (dts.length >= count) {
        const sorted = dts.slice(12).sort((a, b) => a - b);
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0;
        const avg = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
        resolve({ p95FrameMs: +p95.toFixed(2), avgFrameMs: +avg.toFixed(2) });
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }), frames);
}

async function measureHudOverlaps(page) {
  return page.evaluate(() => {
    const sels = [
      '#hud6a-tc', '#hud6a-compass', '#hud6a-cam-dock', '#hud6a-tr', '#hud6a-minimap',
      '#hud6a-unit-card', '#hud6a-orders-group', '#hud6a-hq', '#hud6a-squad-strip', '#hud6a-end-turn'
    ];
    const rects = [];
    for (const s of sels) {
      const el = document.querySelector(s);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      rects.push({ s, l: r.left, t: r.top, r: r.right, b: r.bottom });
    }
    let overlaps = 0;
    const pairs = [];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 2 && oy > 2) {
          overlaps++;
          pairs.push(`${a.s} x ${b.s}`);
        }
      }
    }
    return { overlaps, pairs };
  });
}

async function clickRosterSquadByCallsign(page, callsign) {
  const box = await page.locator(`#hud6a-squad-strip .hud6a-sq-tile[data-callsign="${callsign}"]`).boundingBox();
  if (!box) throw new Error(`Roster squad card not found for callsign: ${callsign}`);
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await sleep(160);
}

async function analyzeWeaponCardPixels(page, pngBuffer, midBandRel) {
  const b64 = pngBuffer.toString('base64');
  return page.evaluate(async ({ dataUrl, band }) => {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, w, h).data;

    // Assert #1: Count blue/cyan pixels inside card (excluding 2px outer border)
    let bluePixelsCount = 0;
    let maxBlueDelta = -999;
    let sampleBlue = null;
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const idx = (y * w + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        const delta = b - r;
        if (b > 85 && delta > maxBlueDelta) maxBlueDelta = delta;
        if (delta > 22 && b > 85) {
          bluePixelsCount++;
          if (!sampleBlue) sampleBlue = { x, y, r, g, b };
        }
      }
    }

    // Middle illustration band vertical range
    const yTop = Math.max(3, Math.floor(band.top));
    const yBot = Math.min(h - 4, Math.ceil(band.bottom));

    // Assert #2: Seamless coordinate grid across left (4%..14%), right (86%..96%), and center (35%..65%)
    const l0 = Math.max(3, Math.floor(w * 0.04));
    const l1 = Math.max(l0 + 2, Math.floor(w * 0.14));
    const r0 = Math.min(w - 6, Math.floor(w * 0.86));
    const r1 = Math.min(w - 4, Math.floor(w * 0.96));
    const c0 = Math.floor(w * 0.35);
    const c1 = Math.floor(w * 0.65);

    const stripStats = (x0, x1) => {
      let bgSum = 0, bgCount = 0, bgMin = 255, bgMax = 0;
      let darkVals = [];
      for (let y = yTop; y <= yBot; y++) {
        for (let x = x0; x <= x1; x++) {
          const idx = (y * w + x) * 4;
          const luma = 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
          if (luma < 65) {
            bgSum += luma;
            bgCount++;
            if (luma < bgMin) bgMin = luma;
            if (luma > bgMax) bgMax = luma;
            darkVals.push(luma);
          }
        }
      }
      const mean = bgCount > 0 ? bgSum / bgCount : 0;
      let varSum = 0;
      for (let i = 0; i < darkVals.length; i++) {
        const d = darkVals[i] - mean;
        varSum += d * d;
      }
      const std = bgCount > 0 ? Math.sqrt(varSum / bgCount) : 0;
      return {
        mean: +mean.toFixed(2),
        min: +bgMin.toFixed(1),
        max: +bgMax.toFixed(1),
        range: +(bgMax - bgMin).toFixed(1),
        std: +std.toFixed(2),
        count: bgCount
      };
    };

    const leftStrip = stripStats(l0, l1);
    const rightStrip = stripStats(r0, r1);
    const centerStrip = stripStats(c0, c1);

    // Assert #3: Horizontal span of bright CAD pixels (luma > 125) inside illustration band
    let minX = w, maxX = -1, brightCount = 0;
    for (let y = yTop; y <= yBot; y++) {
      for (let x = 3; x <= w - 4; x++) {
        const idx = (y * w + x) * 4;
        const luma = 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
        if (luma > 125) {
          brightCount++;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
        }
      }
    }

    const spanPx = maxX >= minX ? (maxX - minX + 1) : 0;
    const spanRatio = +(spanPx / w).toFixed(4);
    const leftMarginPx = maxX >= minX ? minX : 0;
    const rightMarginPx = maxX >= minX ? (w - 1 - maxX) : 0;

    return {
      width: w,
      height: h,
      bluePixelsCount,
      maxBlueDelta,
      sampleBlue,
      leftStrip,
      rightStrip,
      centerStrip,
      leftCenterDelta: +Math.abs(leftStrip.mean - centerStrip.mean).toFixed(2),
      rightCenterDelta: +Math.abs(rightStrip.mean - centerStrip.mean).toFixed(2),
      minX,
      maxX,
      spanPx,
      spanRatio,
      leftMarginPx,
      rightMarginPx,
      brightCount
    };
  }, { dataUrl: `data:image/png;base64,${b64}`, band: midBandRel });
}

async function probeWeaponSlot(page, label, fileName, minSpanRatio, is720p) {
  const domInfo = await page.evaluate(() => {
    const card = document.getElementById('hud6a-unit-card');
    const mid = card?.querySelector('.hud6a-uc-mid');
    const svg = document.getElementById('hud6a-uc-svg');
    const cRect = card.getBoundingClientRect();
    const mRect = mid.getBoundingClientRect();
    const svgCs = getComputedStyle(svg);
    const cardCs = getComputedStyle(card);
    const opaqueBgRects = Array.from(svg.querySelectorAll('rect')).filter((r) => {
      const fill = (r.getAttribute('fill') || '').trim().toLowerCase();
      return fill && fill !== 'none' && fill !== 'transparent' && parseFloat(r.getAttribute('width') || '0') > 180;
    }).length;
    const wpnLayer = svg.querySelector('g.cad-wpn-layer');
    return {
      cardRect: { x: cRect.x, y: cRect.y, width: cRect.width, height: cRect.height },
      midBandRel: { top: mRect.top - cRect.top + 1, bottom: mRect.bottom - cRect.top - 1 },
      svgBg: svgCs.backgroundColor,
      cardBgImage: cardCs.backgroundImage,
      opaqueBgRects,
      cadWeapon: wpnLayer?.getAttribute('data-cad-weapon') || svg.dataset.cadWeapon || '',
      wpnName: document.getElementById('hud6a-uc-wpn-name')?.textContent?.trim() || '',
      statsText: document.getElementById('hud6a-uc-stats')?.textContent?.trim() || ''
    };
  });

  const clip = {
    x: Math.floor(domInfo.cardRect.x),
    y: Math.floor(domInfo.cardRect.y),
    width: Math.ceil(domInfo.cardRect.width),
    height: Math.ceil(domInfo.cardRect.height)
  };
  const buf = await page.screenshot({ clip, type: 'png' });
  let savedPath = null;
  if (CAPTURE_SHOTS && !is720p && fileName) {
    savedPath = path.join(OUT_DIR, fileName);
    fs.writeFileSync(savedPath, buf);
  }

  const px = await analyzeWeaponCardPixels(page, buf, domInfo.midBandRel);
  const minMargin = is720p ? 3 : 4;
  const passBlue = px.bluePixelsCount === 0;
  const passGridSeamless = domInfo.opaqueBgRects === 0 &&
    domInfo.svgBg === 'rgba(0, 0, 0, 0)' &&
    domInfo.cardBgImage.includes('linear-gradient') &&
    px.leftCenterDelta <= 9.0 &&
    px.rightCenterDelta <= 9.0 &&
    px.leftStrip.range >= 2.0 &&
    px.rightStrip.range >= 2.0;
  const passSpan = px.spanRatio >= minSpanRatio && px.leftMarginPx >= minMargin && px.rightMarginPx >= minMargin;

  return {
    label,
    cadWeapon: domInfo.cadWeapon,
    wpnName: domInfo.wpnName,
    statsText: domInfo.statsText,
    cardSize: `${px.width}x${px.height}`,
    bluePixelsCount: px.bluePixelsCount,
    sampleBlue: px.sampleBlue,
    opaqueBgRects: domInfo.opaqueBgRects,
    leftBgMean: px.leftStrip.mean,
    centerBgMean: px.centerStrip.mean,
    rightBgMean: px.rightStrip.mean,
    leftBgRange: px.leftStrip.range,
    rightBgRange: px.rightStrip.range,
    spanPct: +(px.spanRatio * 100).toFixed(1),
    minSpanPct: +(minSpanRatio * 100).toFixed(1),
    leftMarginPx: px.leftMarginPx,
    rightMarginPx: px.rightMarginPx,
    passBlue,
    passGridSeamless,
    passSpan,
    savedPath
  };
}

async function cycleAll8Weapons(page, is720p) {
  const results = [];

  // 1. ШТ-2: Автомат (default selected unit)
  await clickRosterSquadByCallsign(page, 'ШТ-2');
  const akBtn = await page.locator('#hud6a-w-mg').boundingBox();
  if (akBtn) {
    await page.mouse.click(akBtn.x + akBtn.width * 0.5, akBtn.y + akBtn.height * 0.5);
    await sleep(140);
  }
  results.push(await probeWeaponSlot(page, '1_Автомат', 'weapon_1_ak74m.png', 0.76, is720p));

  // 2. ШТ-2: Граната
  const grBtn = await page.locator('#hud6a-w-grenade').boundingBox();
  await page.mouse.click(grBtn.x + grBtn.width * 0.5, grBtn.y + grBtn.height * 0.5);
  await sleep(160);
  results.push(await probeWeaponSlot(page, '2_Граната', 'weapon_2_grenade_f1.png', 0.60, is720p));

  // 3. ШТ-2: РПГ
  const rpgBtn = await page.locator('#hud6a-w-rpg').boundingBox();
  await page.mouse.click(rpgBtn.x + rpgBtn.width * 0.5, rpgBtn.y + rpgBtn.height * 0.5);
  await sleep(160);
  results.push(await probeWeaponSlot(page, '3_РПГ', 'weapon_3_rpg7.png', 0.76, is720p));

  // 4. ТНК-1: Орудие
  await clickRosterSquadByCallsign(page, 'ТНК-1');
  results.push(await probeWeaponSlot(page, '4_Орудие', 'weapon_4_tank_125mm.png', 0.76, is720p));

  // 5. БТР: Автопушка
  await clickRosterSquadByCallsign(page, 'БТР');
  results.push(await probeWeaponSlot(page, '5_Автопушка', 'weapon_5_btr_30mm.png', 0.76, is720p));

  // 6. МН-1: Миномёт
  await clickRosterSquadByCallsign(page, 'МН-1');
  results.push(await probeWeaponSlot(page, '6_Миномёт', 'weapon_6_mortar_82mm.png', 0.76, is720p));

  // 7. БПЛА-1: FPV
  await clickRosterSquadByCallsign(page, 'БПЛА-1');
  results.push(await probeWeaponSlot(page, '7_FPV', 'weapon_7_fpv_drone.png', 0.60, is720p));

  // 8. РЭБ: РЭБ
  await clickRosterSquadByCallsign(page, 'РЭБ');
  results.push(await probeWeaponSlot(page, '8_РЭБ', 'weapon_8_ew_array.png', 0.60, is720p));

  // Return to ШТ-2 Автомат for full 1080p overview shot
  await clickRosterSquadByCallsign(page, 'ШТ-2');
  const akBtn2 = await page.locator('#hud6a-w-mg').boundingBox();
  if (akBtn2) {
    await page.mouse.click(akBtn2.x + akBtn2.width * 0.5, akBtn2.y + akBtn2.height * 0.5);
    await sleep(140);
  }
  return results;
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
    metrics: {},
    weapons1080p: [],
    weapons720p: [],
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
    page.on('response', (resp) => {
      const u = resp.url();
      if (u.includes('/src/') || u.includes('/styles/')) loadedUrls.push(u);
    });

    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 35000 });

    if (EXPECT_CACHE_BUST) {
      const hasV = loadedUrls.some((u) => u.includes(`?v=${EXPECT_CACHE_BUST}`));
      const staleV = loadedUrls.filter((u) => u.includes('?v=') && !u.includes(`?v=${EXPECT_CACHE_BUST}`));
      report.metrics.cacheBustVerified = hasV && staleV.length === 0;
      assertCheck(hasV, `Expected ?v=${EXPECT_CACHE_BUST} in loaded assets`);
      assertCheck(staleV.length === 0, `Stale ?v= refs: ${staleV.join(', ')}`);
    }

    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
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

    // 1. Frame budget at 1080p Overview
    const ovP95 = await measureFrameStats(page, 75);
    const ovOverlaps1080 = await measureHudOverlaps(page);

    // 2. Cycle all 8 weapons at 1920x1080
    report.weapons1080p = await cycleAll8Weapons(page, false);

    if (CAPTURE_SHOTS) {
      const fullShot = path.join(OUT_DIR, 'full_1080p_overview.png');
      await page.screenshot({ path: fullShot, type: 'png' });
      report.screenshots.full1080p = fullShot;
      for (const w of report.weapons1080p) {
        if (w.savedPath) report.screenshots[w.label] = w.savedPath;
      }
    }

    // 3. SquadCam p95 check
    await page.click('#hud6a-cam-mode-btn');
    await sleep(500);
    const sqP95 = await measureFrameStats(page, 75);
    await page.click('#hud6a-cam-mode-btn');
    await sleep(500);

    // 4. Resize to 1280x720 and re-verify all 8 weapons + HUD overlaps
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(350);
    const ovOverlaps720 = await measureHudOverlaps(page);
    report.weapons720p = await cycleAll8Weapons(page, true);

    for (const w of report.weapons1080p) {
      assertCheck(w.passBlue, `1080p ${w.label}: bluePixelsCount=${w.bluePixelsCount} (sample=${JSON.stringify(w.sampleBlue)})`);
      assertCheck(w.passGridSeamless, `1080p ${w.label}: seamless grid failed (opaqueBgRects=${w.opaqueBgRects}, L/C/R=${w.leftBgMean}/${w.centerBgMean}/${w.rightBgMean}, range L/R=${w.leftBgRange}/${w.rightBgRange})`);
      assertCheck(w.passSpan, `1080p ${w.label}: span=${w.spanPct}% (min ${w.minSpanPct}%), margins L/R=${w.leftMarginPx}/${w.rightMarginPx}px`);
    }
    for (const w of report.weapons720p) {
      assertCheck(w.passBlue, `720p ${w.label}: bluePixelsCount=${w.bluePixelsCount} (sample=${JSON.stringify(w.sampleBlue)})`);
      assertCheck(w.passGridSeamless, `720p ${w.label}: seamless grid failed (L/C/R=${w.leftBgMean}/${w.centerBgMean}/${w.rightBgMean}, range L/R=${w.leftBgRange}/${w.rightBgRange})`);
      assertCheck(w.passSpan, `720p ${w.label}: span=${w.spanPct}% (min ${w.minSpanPct}%), margins L/R=${w.leftMarginPx}/${w.rightMarginPx}px`);
    }

    assertCheck(ovP95.p95FrameMs <= 17.0, `Overview p95FrameMs=${ovP95.p95FrameMs} > 17.0`);
    assertCheck(sqP95.p95FrameMs <= 17.0, `SquadCam p95FrameMs=${sqP95.p95FrameMs} > 17.0`);
    assertCheck(ovOverlaps1080.overlaps === 0, `1080p HUD overlaps: ${ovOverlaps1080.pairs.join(', ')}`);
    assertCheck(ovOverlaps720.overlaps === 0, `720p HUD overlaps: ${ovOverlaps720.pairs.join(', ')}`);
    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

    report.metrics = {
      ...report.metrics,
      overviewP95FrameMs: ovP95.p95FrameMs,
      squadCamP95FrameMs: sqP95.p95FrameMs,
      hudOverlaps1080p: ovOverlaps1080.overlaps,
      hudOverlaps720p: ovOverlaps720.overlaps,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };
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

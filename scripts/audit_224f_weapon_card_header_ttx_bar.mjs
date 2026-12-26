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

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=224f');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_224f_local_verify'));
const EXPECT_CACHE_BUST = getArg('--expect-v', '');
const CAPTURE_SHOTS = !hasFlag('--no-shots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const EXPECTED_SLOTS = {
  '1_Автомат': { ruTitle: 'АВТОМАТ', enTitle: 'ASSAULT RIFLE', dmg: 36, segs: 2, range: 2 },
  '2_Граната': { ruTitle: 'ГРАНАТА', enTitle: 'GRENADE', dmg: 52, segs: 4, range: 2 },
  '3_РПГ': { ruTitle: 'РПГ', enTitle: 'RPG', dmg: 60, segs: 4, range: 3 },
  '4_Орудие': { ruTitle: 'ОРУДИЕ', enTitle: 'CANNON', dmg: 74, segs: 5, range: 5 },
  '5_Автопушка': { ruTitle: 'АВТОПУШКА', enTitle: 'AUTOCANNON', dmg: 38, segs: 3, range: 4 },
  '6_Миномёт': { ruTitle: 'МИНОМЁТ', enTitle: 'MORTAR', dmg: 38, segs: 3, range: 8 },
  '7_FPV': { ruTitle: 'FPV-ДРОН', enTitle: 'FPV DRONE', dmg: 64, segs: 4, range: 6 },
  '8_РЭБ': { ruTitle: 'РЭБ', enTitle: 'EW SYSTEM', dmg: 0, segs: 4, range: 4, isEw: true }
};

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

async function clickRosterSquadByIdx(page, idx) {
  const tiles = page.locator('#hud6a-squad-strip .hud6a-sq-tile');
  const box = await tiles.nth(idx).boundingBox();
  if (!box) throw new Error(`Roster squad card not found at index ${idx}`);
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await sleep(150);
}

async function findSquadIndices(page) {
  return page.evaluate(() => {
    const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
    const byCallsign = {};
    tiles.forEach((el, idx) => {
      byCallsign[el.dataset.callsign || ''] = idx;
    });
    return byCallsign;
  });
}

async function analyzePixels(page, pngBuffer, midBandRel) {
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

    let bluePixelsCount = 0;
    let sampleBlue = null;
    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const idx = (y * w + x) * 4;
        const r = data[idx], g = data[idx + 1], b = data[idx + 2];
        if ((b - r) > 22 && b > 85) {
          bluePixelsCount++;
          if (!sampleBlue) sampleBlue = { x, y, r, g, b };
        }
      }
    }

    const yTop = Math.max(3, Math.floor(band.top));
    const yBot = Math.min(h - 4, Math.ceil(band.bottom));
    const l0 = Math.max(3, Math.floor(w * 0.04));
    const l1 = Math.max(l0 + 2, Math.floor(w * 0.14));
    const r0 = Math.min(w - 6, Math.floor(w * 0.86));
    const r1 = Math.min(w - 4, Math.floor(w * 0.96));
    const c0 = Math.floor(w * 0.35);
    const c1 = Math.floor(w * 0.65);

    const stripStats = (x0, x1) => {
      let bgSum = 0, bgCount = 0, bgMin = 255, bgMax = 0;
      for (let y = yTop; y <= yBot; y++) {
        for (let x = x0; x <= x1; x++) {
          const idx = (y * w + x) * 4;
          const luma = 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
          if (luma < 65) {
            bgSum += luma;
            bgCount++;
            if (luma < bgMin) bgMin = luma;
            if (luma > bgMax) bgMax = luma;
          }
        }
      }
      return {
        mean: bgCount > 0 ? +(bgSum / bgCount).toFixed(2) : 0,
        range: +(bgMax - bgMin).toFixed(1)
      };
    };

    const leftStrip = stripStats(l0, l1);
    const rightStrip = stripStats(r0, r1);
    const centerStrip = stripStats(c0, c1);
    return {
      width: w,
      height: h,
      bluePixelsCount,
      sampleBlue,
      leftBgMean: leftStrip.mean,
      centerBgMean: centerStrip.mean,
      rightBgMean: rightStrip.mean,
      leftCenterDelta: +Math.abs(leftStrip.mean - centerStrip.mean).toFixed(2),
      rightCenterDelta: +Math.abs(rightStrip.mean - centerStrip.mean).toFixed(2),
      leftBgRange: leftStrip.range,
      rightBgRange: rightStrip.range
    };
  }, { dataUrl: `data:image/png;base64,${b64}`, band: midBandRel });
}

async function probeWeaponSlot(page, label, lang, fileName, doPixelCheck) {
  const dom = await page.evaluate(() => {
    const card = document.getElementById('hud6a-unit-card');
    const top = card.querySelector('.hud6a-uc-top');
    const titleEl = document.getElementById('hud6a-uc-wpn-name');
    const mid = card.querySelector('.hud6a-uc-mid');
    const svg = document.getElementById('hud6a-uc-svg');
    const stats = document.getElementById('hud6a-uc-stats');
    const dmgGrp = stats.querySelector('.hud6a-uc-dmg-grp');
    const dmgLbl = document.getElementById('hud6a-uc-dmg-lbl');
    const dmgBar = document.getElementById('hud6a-uc-dmg-bar');
    const rngLbl = document.getElementById('hud6a-uc-rng-lbl');

    const cRect = card.getBoundingClientRect();
    const topRect = top.getBoundingClientRect();
    const tRect = titleEl.getBoundingClientRect();
    const mRect = mid.getBoundingClientRect();
    const sRect = svg.getBoundingClientRect();
    const stRect = stats.getBoundingClientRect();
    const dRect = dmgGrp.getBoundingClientRect();
    const rRect = rngLbl.getBoundingClientRect();

    const segs = Array.from(dmgBar.querySelectorAll('.hud6a-uc-seg'));
    const filledSegs = segs.filter((s) => s.classList.contains('is-filled')).length;
    const opaqueBgRects = Array.from(svg.querySelectorAll('rect')).filter((r) => {
      const fill = (r.getAttribute('fill') || '').trim().toLowerCase();
      return fill && fill !== 'none' && fill !== 'transparent' && parseFloat(r.getAttribute('width') || '0') > 180;
    }).length;

    const fullCardText = (card.innerText || card.textContent || '').replace(/\s+/g, ' ').trim();
    const cardCenterX = cRect.left + cRect.width / 2;
    const titleCenterX = tRect.left + tRect.width / 2;

    return {
      cardRect: { x: cRect.x, y: cRect.y, width: cRect.width, height: cRect.height },
      midBandRel: { top: mRect.top - cRect.top + 1, bottom: mRect.bottom - cRect.top - 1 },
      fullCardText,
      titleText: (titleEl.textContent || '').trim(),
      dmgText: (dmgLbl.textContent || '').trim(),
      rngText: (rngLbl.textContent || '').trim(),
      totalSegs: segs.length,
      filledSegs,
      titleCenterErrPx: +Math.abs(titleCenterX - cardCenterX).toFixed(2),
      titleOverflow: titleEl.scrollWidth > titleEl.clientWidth + 1,
      statsOverflow: stats.scrollWidth > stats.clientWidth + 1,
      footerGapPx: +(rRect.left - dRect.right).toFixed(2),
      svgTopClearancePx: +(sRect.top - topRect.bottom).toFixed(2),
      svgBotClearancePx: +(stRect.top - sRect.bottom).toFixed(2),
      opaqueBgRects,
      svgBg: getComputedStyle(svg).backgroundColor
    };
  });

  let px = null;
  let savedPath = null;
  if (doPixelCheck) {
    const clip = {
      x: Math.floor(dom.cardRect.x),
      y: Math.floor(dom.cardRect.y),
      width: Math.ceil(dom.cardRect.width),
      height: Math.ceil(dom.cardRect.height)
    };
    const buf = await page.screenshot({ clip, type: 'png' });
    if (CAPTURE_SHOTS && fileName) {
      savedPath = path.join(OUT_DIR, fileName);
      fs.writeFileSync(savedPath, buf);
    }
    px = await analyzePixels(page, buf, dom.midBandRel);
  }

  const exp = EXPECTED_SLOTS[label];
  const expTitle = lang === 'en' ? exp.enTitle : exp.ruTitle;
  const expLeft = exp.isEw
    ? (lang === 'en' ? 'JAMMING' : 'ПОМЕХИ')
    : (lang === 'en' ? `DMG ${exp.dmg}` : `УРОН ${exp.dmg}`);
  const expRight = lang === 'en'
    ? `${exp.range * 20} M (${exp.range} TL)`
    : `${exp.range * 20} М (${exp.range} КЛ.)`;

  const forbiddenList = ['ШТУРМОВИК', 'ОД', 'AP', 'ХП', 'HP', 'ДАЛ', 'NaN', 'undefined'];
  const foundForbidden = forbiddenList.filter((tok) => dom.fullCardText.includes(tok));

  const passHeader = foundForbidden.length === 0 &&
    dom.titleText === expTitle &&
    dom.titleCenterErrPx <= 2.0 &&
    !dom.titleOverflow;

  const passFooter = dom.dmgText === expLeft &&
    dom.rngText === expRight &&
    dom.totalSegs === 5 &&
    dom.filledSegs === exp.segs &&
    !dom.statsOverflow &&
    dom.footerGapPx >= 10.0;

  const passClearance = dom.svgTopClearancePx >= 3.0 && dom.svgBotClearancePx >= 3.0;
  const passPixels = !doPixelCheck || (
    px.bluePixelsCount === 0 &&
    dom.opaqueBgRects === 0 &&
    dom.svgBg === 'rgba(0, 0, 0, 0)' &&
    px.leftCenterDelta <= 9.0 &&
    px.rightCenterDelta <= 9.0 &&
    px.leftBgRange >= 2.0 &&
    px.rightBgRange >= 2.0
  );

  return {
    label,
    lang,
    cardSize: `${Math.round(dom.cardRect.width)}x${Math.round(dom.cardRect.height)}`,
    titleText: dom.titleText,
    dmgText: dom.dmgText,
    filledSegs: dom.filledSegs,
    rngText: dom.rngText,
    titleCenterErrPx: dom.titleCenterErrPx,
    footerGapPx: dom.footerGapPx,
    svgTopClearancePx: dom.svgTopClearancePx,
    svgBotClearancePx: dom.svgBotClearancePx,
    foundForbidden,
    bluePixelsCount: px ? px.bluePixelsCount : null,
    sampleBlue: px ? px.sampleBlue : null,
    passHeader,
    passFooter,
    passClearance,
    passPixels,
    savedPath
  };
}

async function cycleAll8(page, squadIdx, lang, saveCrops, doPixelCheck) {
  const out = [];

  await clickRosterSquadByIdx(page, squadIdx['ШТ-2']);
  const mgBox = await page.locator('#hud6a-w-mg').boundingBox();
  if (mgBox) { await page.mouse.click(mgBox.x + mgBox.width * 0.5, mgBox.y + mgBox.height * 0.5); await sleep(130); }
  out.push(await probeWeaponSlot(page, '1_Автомат', lang, saveCrops ? 'weapon_1_ak74m.png' : null, doPixelCheck));

  const grBox = await page.locator('#hud6a-w-grenade').boundingBox();
  await page.mouse.click(grBox.x + grBox.width * 0.5, grBox.y + grBox.height * 0.5);
  await sleep(160);
  out.push(await probeWeaponSlot(page, '2_Граната', lang, saveCrops ? 'weapon_2_grenade_f1.png' : null, doPixelCheck));

  const rpgBox = await page.locator('#hud6a-w-rpg').boundingBox();
  await page.mouse.click(rpgBox.x + rpgBox.width * 0.5, rpgBox.y + rpgBox.height * 0.5);
  await sleep(160);
  out.push(await probeWeaponSlot(page, '3_РПГ', lang, saveCrops ? 'weapon_3_rpg7.png' : null, doPixelCheck));

  await clickRosterSquadByIdx(page, squadIdx['ТНК-1']);
  out.push(await probeWeaponSlot(page, '4_Орудие', lang, saveCrops ? 'weapon_4_tank_125mm.png' : null, doPixelCheck));

  await clickRosterSquadByIdx(page, squadIdx['БТР']);
  out.push(await probeWeaponSlot(page, '5_Автопушка', lang, saveCrops ? 'weapon_5_btr_30mm.png' : null, doPixelCheck));

  await clickRosterSquadByIdx(page, squadIdx['МН-1']);
  out.push(await probeWeaponSlot(page, '6_Миномёт', lang, saveCrops ? 'weapon_6_mortar_82mm.png' : null, doPixelCheck));

  await clickRosterSquadByIdx(page, squadIdx['БПЛА-1']);
  out.push(await probeWeaponSlot(page, '7_FPV', lang, saveCrops ? 'weapon_7_fpv_drone.png' : null, doPixelCheck));

  await clickRosterSquadByIdx(page, squadIdx['РЭБ']);
  out.push(await probeWeaponSlot(page, '8_РЭБ', lang, saveCrops ? 'weapon_8_ew_array.png' : null, doPixelCheck));

  // Return to ШТ-2 rifle
  await clickRosterSquadByIdx(page, squadIdx['ШТ-2']);
  const mgBox2 = await page.locator('#hud6a-w-mg').boundingBox();
  if (mgBox2) { await page.mouse.click(mgBox2.x + mgBox2.width * 0.5, mgBox2.y + mgBox2.height * 0.5); await sleep(130); }
  return out;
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
    ru1080p: [],
    en1080p: [],
    ru720p: [],
    en720p: [],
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

    const squadIdx = await findSquadIndices(page);
    const ovP95 = await measureFrameStats(page, 75);
    const ovOverlaps1080 = await measureHudOverlaps(page);

    // 1. RU @ 1920x1080 (with full pixel checks & crops)
    report.ru1080p = await cycleAll8(page, squadIdx, 'ru', true, true);
    if (CAPTURE_SHOTS) {
      const fullShot = path.join(OUT_DIR, 'full_1080p_overview.png');
      await page.screenshot({ path: fullShot, type: 'png' });
      report.screenshots.full1080p = fullShot;
      for (const r of report.ru1080p) {
        if (r.savedPath) report.screenshots[r.label] = r.savedPath;
      }
    }

    // 2. EN @ 1920x1080
    await page.evaluate(() => {
      window.__gzLoop.state.lang = 'en';
      if (window.__gzLoop.ui?.setLanguage) window.__gzLoop.ui.setLanguage('en');
      window.__gzLoop.ui.updateHud(window.__gzLoop.state, window.__gzLoop.uiState || {});
    });
    await sleep(220);
    report.en1080p = await cycleAll8(page, squadIdx, 'en', false, false);

    // 3. SquadCam p95 @ 1920x1080
    await page.evaluate(() => {
      window.__gzLoop.state.lang = 'ru';
      if (window.__gzLoop.ui?.setLanguage) window.__gzLoop.ui.setLanguage('ru');
      window.__gzLoop.ui.updateHud(window.__gzLoop.state, window.__gzLoop.uiState || {});
    });
    await sleep(160);
    await page.click('#hud6a-cam-mode-btn');
    await sleep(500);
    const sqP95 = await measureFrameStats(page, 75);
    await page.click('#hud6a-cam-mode-btn');
    await sleep(500);

    // 4. Resize to 1280x720 -> RU & EN
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(320);
    const ovOverlaps720 = await measureHudOverlaps(page);
    report.ru720p = await cycleAll8(page, squadIdx, 'ru', false, true);

    await page.evaluate(() => {
      window.__gzLoop.state.lang = 'en';
      if (window.__gzLoop.ui?.setLanguage) window.__gzLoop.ui.setLanguage('en');
      window.__gzLoop.ui.updateHud(window.__gzLoop.state, window.__gzLoop.uiState || {});
    });
    await sleep(220);
    report.en720p = await cycleAll8(page, squadIdx, 'en', false, false);

    const checkBatch = (tag, arr) => {
      for (const r of arr) {
        assertCheck(r.passHeader, `${tag} ${r.label} header failed: title="${r.titleText}", err=${r.titleCenterErrPx}px, forbidden=${JSON.stringify(r.foundForbidden)}`);
        assertCheck(r.passFooter, `${tag} ${r.label} footer failed: left="${r.dmgText}", segs=${r.filledSegs}, right="${r.rngText}", gap=${r.footerGapPx}px`);
        assertCheck(r.passClearance, `${tag} ${r.label} vertical clearance failed: top=${r.svgTopClearancePx}px, bot=${r.svgBotClearancePx}px`);
        assertCheck(r.passPixels, `${tag} ${r.label} pixel check failed: blue=${r.bluePixelsCount}, sample=${JSON.stringify(r.sampleBlue)}`);
      }
    };
    checkBatch('RU_1080p', report.ru1080p);
    checkBatch('EN_1080p', report.en1080p);
    checkBatch('RU_720p', report.ru720p);
    checkBatch('EN_720p', report.en720p);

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

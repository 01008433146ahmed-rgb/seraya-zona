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

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=225a');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_225a_local_verify'));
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
      '#hud6a-tc', '#hud6a-compass', '#hud6a-cam-dock', '#hud6a-minimap',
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

async function inspectMinimapGeometry(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const mm = document.getElementById('hud6a-minimap');
    const hdr = document.getElementById('hud6a-mm-hdr');
    const cv = document.getElementById('hud6a-minimap-cv');
    const snd = document.getElementById('hud6a-btn-sound');
    const menu = document.getElementById('hud6a-btn-menu');
    const tr = document.getElementById('hud6a-tr');
    const dock = document.getElementById('hud6a-cam-dock');
    const wCard = document.getElementById('hud6a-unit-card');

    const mmR = mm.getBoundingClientRect();
    const hdrR = hdr.getBoundingClientRect();
    const cvR = cv.getBoundingClientRect();
    const sndR = snd.getBoundingClientRect();
    const menuR = menu.getBoundingClientRect();
    const dockR = dock.getBoundingClientRect();
    const wR = wCard.getBoundingClientRect();
    const trCs = getComputedStyle(tr);
    const sndCs = getComputedStyle(snd);
    const menuCs = getComputedStyle(menu);

    const sndInsideHdr = sndR.left >= hdrR.left - 1 && sndR.right <= hdrR.right + 1 && sndR.top >= hdrR.top - 1 && sndR.bottom <= hdrR.bottom + 1;
    const menuInsideHdr = menuR.left >= hdrR.left - 1 && menuR.right <= hdrR.right + 1 && menuR.top >= hdrR.top - 1 && menuR.bottom <= hdrR.bottom + 1;

    return {
      vw,
      mmTop: +mmR.top.toFixed(1),
      mmRight: +(vw - mmR.right).toFixed(1),
      mmWidth: +mmR.width.toFixed(1),
      mmHeight: +mmR.height.toFixed(1),
      hdrHeight: +hdrR.height.toFixed(1),
      cvHeight: +cvR.height.toFixed(1),
      trHidden: trCs.display === 'none',
      sndInsideHdr,
      menuInsideHdr,
      sndBorderW: parseFloat(sndCs.borderTopWidth || '0'),
      menuBorderW: parseFloat(menuCs.borderTopWidth || '0'),
      btnGapPx: +(menuR.left - sndR.right).toFixed(1),
      gapToCamDockPx: +(mmR.left - dockR.right).toFixed(1),
      scanLblText: (document.getElementById('hud6a-mm-scan-lbl')?.textContent || '').trim(),
      weaponCardSize: `${Math.round(wR.width)}x${Math.round(wR.height)}`,
      weaponCardTitle: (document.getElementById('hud6a-uc-wpn-name')?.textContent || '').trim(),
      weaponCardDmg: (document.getElementById('hud6a-uc-dmg-lbl')?.textContent || '').trim(),
      weaponCardRng: (document.getElementById('hud6a-uc-rng-lbl')?.textContent || '').trim(),
      mmStats: window.__gzLoop?.ui?._lastMinimapStats || null
    };
  });
}

async function countNeonPixelsInMinimapCanvas(page) {
  return page.evaluate(() => {
    const cv = document.getElementById('hud6a-minimap-cv');
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
    let neonCyanCount = 0;
    let crimsonCount = 0;
    let blueAllyCount = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      if (g > 205 && b > 215 && (b - r) > 105) neonCyanCount++;
      if (r > 150 && g < 110 && b < 110) crimsonCount++;
      if (b > 150 && r < 145 && g > 115) blueAllyCount++;
    }
    return { neonCyanCount, crimsonCount, blueAllyCount, width: cv.width, height: cv.height };
  });
}

async function getCameraTarget(page) {
  return page.evaluate(() => {
    const cam = window.__gzLoop?.renderer?.renderer3d?.camera;
    if (!cam) return [0, 0, 0];
    if (Number.isFinite(cam.targetX) && Number.isFinite(cam.targetZ)) {
      return [cam.targetX, cam.targetY || 0, cam.targetZ];
    }
    const t = cam.target;
    return t ? [t[0], t[1], t[2]] : [0, 0, 0];
  });
}

async function setGameLang(page, lang) {
  await page.evaluate((l) => {
    window.__gzLoop.state.lang = l;
    if (window.__gzLoop.ui?.setLanguage) window.__gzLoop.ui.setLanguage(l);
    window.__gzLoop.ui.updateHud(window.__gzLoop.state, window.__gzLoop.uiState || {});
  }, lang);
  await sleep(220);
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

    // 1. Frame budget & geometry at 1920x1080
    const ovP95 = await measureFrameStats(page, 75);
    const ovOverlaps1080 = await measureHudOverlaps(page);
    const geom1080 = await inspectMinimapGeometry(page);
    const pxPhase1 = await countNeonPixelsInMinimapCanvas(page);

    if (CAPTURE_SHOTS) {
      const mmBox = await page.locator('#hud6a-minimap').boundingBox();
      const clip = { x: Math.floor(mmBox.x), y: Math.floor(mmBox.y), width: Math.ceil(mmBox.width), height: Math.ceil(mmBox.height) };
      const p1 = path.join(OUT_DIR, 'minimap_start_phase1.png');
      await page.screenshot({ path: p1, clip, type: 'png' });
      report.screenshots.minimapPhase1 = p1;

      const full1080 = path.join(OUT_DIR, 'full_1080p.png');
      await page.screenshot({ path: full1080, type: 'png' });
      report.screenshots.full1080p = full1080;

      await sleep(1400);
      const p2 = path.join(OUT_DIR, 'minimap_start_phase2.png');
      await page.screenshot({ path: p2, clip, type: 'png' });
      report.screenshots.minimapPhase2 = p2;
    }
    const pxPhase2 = await countNeonPixelsInMinimapCanvas(page);

    // 2. Interactive Assert: Sound toggle without camera shift
    const camBeforeSnd = await getCameraTarget(page);
    const mutedBefore = await page.getAttribute('#hud6a-btn-sound', 'aria-pressed');
    await page.click('#hud6a-btn-sound');
    await sleep(150);
    const mutedAfter = await page.getAttribute('#hud6a-btn-sound', 'aria-pressed');
    const camAfterSnd = await getCameraTarget(page);
    const sndCamDelta = Math.hypot(camAfterSnd[0] - camBeforeSnd[0], camAfterSnd[2] - camBeforeSnd[2]);
    await page.click('#hud6a-btn-sound'); // restore unmuted
    await sleep(120);

    // 3. Interactive Assert: Menu button opens settings/pause modal without camera shift
    const camBeforeMenu = await getCameraTarget(page);
    await page.click('#hud6a-btn-menu');
    await sleep(220);
    const menuOpened = await page.evaluate(() => {
      const ids = ['settings-modal', 'pause-modal', 'menu-modal', 'hud-pause-overlay', 'pause-overlay'];
      return ids.some((id) => {
        const el = document.getElementById(id);
        return el && !el.classList.contains('hidden') && getComputedStyle(el).display !== 'none';
      });
    });
    const camAfterMenu = await getCameraTarget(page);
    const menuCamDelta = Math.hypot(camAfterMenu[0] - camBeforeMenu[0], camAfterMenu[2] - camBeforeMenu[2]);
    // Close settings/pause modal cleanly via UI method / close button (avoiding unrelated Esc key handler)
    await page.evaluate(() => {
      if (window.__gzLoop?.ui?.hideSettingsModal) {
        window.__gzLoop.ui.hideSettingsModal();
      } else {
        const m = document.getElementById('settings-modal');
        if (m) m.classList.add('hidden');
      }
    });
    await sleep(180);

    // 4. Interactive Assert: Click top-left of minimap canvas -> camera shifts & sector code updates
    const camBeforeClick = await getCameraTarget(page);
    const sectorBefore = geom1080.scanLblText;
    const cvBox = await page.locator('#hud6a-minimap-cv').boundingBox();
    await page.mouse.click(cvBox.x + cvBox.width * 0.24, cvBox.y + cvBox.height * 0.20);
    await sleep(550);
    const camAfterClick = await getCameraTarget(page);
    const clickCamDelta = Math.hypot(camAfterClick[0] - camBeforeClick[0], camAfterClick[2] - camBeforeClick[2]);
    const sectorAfterClickRU = await page.evaluate(() => (document.getElementById('hud6a-mm-scan-lbl')?.textContent || '').trim());

    // Verify EN sector prefix
    await setGameLang(page, 'en');
    const sectorAfterClickEN = await page.evaluate(() => (document.getElementById('hud6a-mm-scan-lbl')?.textContent || '').trim());
    await setGameLang(page, 'ru');

    // 5. Tactical Assert: Trigger РАССВЕТ (Satellite Recon) on northern enemy sector -> enemies appear on minimap with bearing rings
    const enemiesBeforeRecon = geom1080.mmStats?.visibleEnemyDotsDrawn ?? -1;
    const hiddenBeforeRecon = geom1080.mmStats?.hiddenEnemyDotsSkipped ?? 0;
    // Pan directly to the northern enemy cluster via minimap click, then fire РАССВЕТ at screen center (camera target)
    const enemyTargetNorm = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      const e = (s.units || []).find((u) => u.alive && u.team !== 'player');
      const proj = window.__gzLoop.ui._mmProj;
      if (!e || !proj) return { nx: 0.5, ny: 0.18 };
      const sx = proj.offX + (e.x + 0.5) * proj.cellSize;
      const sy = proj.offY + (e.y + 0.5) * proj.cellSize;
      return { nx: sx / proj.cssW, ny: sy / proj.cssH };
    });
    await page.mouse.click(cvBox.x + cvBox.width * enemyTargetNorm.nx, cvBox.y + cvBox.height * enemyTargetNorm.ny);
    await sleep(650);
    await page.click('#hud6a-hq-sat');
    await sleep(180);
    await page.mouse.click(960, 540);
    await page.waitForFunction(() => (window.__gzLoop?.ui?._lastMinimapStats?.visibleEnemyDotsDrawn || 0) > 0, null, { timeout: 6000 });
    await sleep(250);
    const mmStatsAfterRecon = await page.evaluate(() => window.__gzLoop?.ui?._lastMinimapStats || null);
    const pxAfterRecon = await countNeonPixelsInMinimapCanvas(page);
    if (CAPTURE_SHOTS) {
      const mmBox = await page.locator('#hud6a-minimap').boundingBox();
      const clip = { x: Math.floor(mmBox.x), y: Math.floor(mmBox.y), width: Math.ceil(mmBox.width), height: Math.ceil(mmBox.height) };
      const p3 = path.join(OUT_DIR, 'minimap_after_rassvet.png');
      await page.screenshot({ path: p3, clip, type: 'png' });
      report.screenshots.minimapAfterRassvet = p3;
    }

    // 6. SquadCam p95 & minimap still visible with live cone
    await page.click('#hud6a-cam-mode-btn');
    await sleep(550);
    const sqP95 = await measureFrameStats(page, 75);
    const mmVisibleInSquadCam = await page.evaluate(() => {
      const mm = document.getElementById('hud6a-minimap');
      return mm && !mm.classList.contains('hidden') && getComputedStyle(mm).display !== 'none';
    });
    await page.click('#hud6a-cam-mode-btn');
    await sleep(550);

    // 7. Resize to 1280x720 and check compact geometry & gap >= 24px
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(350);
    const geom720 = await inspectMinimapGeometry(page);
    const ovOverlaps720 = await measureHudOverlaps(page);
    if (CAPTURE_SHOTS) {
      const full720 = path.join(OUT_DIR, 'full_720p.png');
      await page.screenshot({ path: full720, type: 'png' });
      report.screenshots.full720p = full720;
    }

    // Assertions
    assertCheck(Math.abs(geom1080.mmTop - 10) <= 1.0, `1080p mmTop=${geom1080.mmTop} != 10`);
    assertCheck(Math.abs(geom1080.mmRight - 10) <= 1.0, `1080p mmRight=${geom1080.mmRight} != 10`);
    assertCheck(Math.abs(geom1080.mmWidth - 180) <= 1.5, `1080p mmWidth=${geom1080.mmWidth} != 180`);
    assertCheck(Math.abs(geom1080.mmHeight - 130) <= 1.5, `1080p mmHeight=${geom1080.mmHeight} != 130`);
    assertCheck(geom1080.trHidden, 'Legacy #hud6a-tr is still visible');
    assertCheck(geom1080.sndInsideHdr && geom1080.menuInsideHdr, 'Sound/Menu buttons not inside minimap header');
    assertCheck(geom1080.sndBorderW >= 1 && geom1080.menuBorderW >= 1, 'Sound/Menu buttons missing individual frames');
    assertCheck(geom1080.btnGapPx >= 2, `Button gap=${geom1080.btnGapPx} < 2px`);

    assertCheck(Math.abs(geom720.mmTop - 10) <= 1.0, `720p mmTop=${geom720.mmTop} != 10`);
    assertCheck(Math.abs(geom720.mmRight - 10) <= 1.0, `720p mmRight=${geom720.mmRight} != 10`);
    assertCheck(Math.abs(geom720.mmWidth - 158) <= 1.5, `720p mmWidth=${geom720.mmWidth} != 158`);
    assertCheck(Math.abs(geom720.mmHeight - 116) <= 1.5, `720p mmHeight=${geom720.mmHeight} != 116`);
    assertCheck(geom720.gapToCamDockPx >= 24, `720p gapToCamDock=${geom720.gapToCamDockPx} < 24px`);

    // Weapon card immutability
    assertCheck(geom1080.weaponCardSize === '264x104', `1080p weaponCardSize=${geom1080.weaponCardSize} != 264x104`);
    assertCheck(geom720.weaponCardSize === '192x82', `720p weaponCardSize=${geom720.weaponCardSize} != 192x82`);
    assertCheck(geom1080.weaponCardTitle === 'АВТОМАТ' && geom1080.weaponCardDmg === 'УРОН 36' && geom1080.weaponCardRng === 'ДИСТ. 2 КЛ.', `Weapon card text changed: ${geom1080.weaponCardTitle} | ${geom1080.weaponCardDmg} | ${geom1080.weaponCardRng}`);

    // Interactive
    assertCheck(mutedBefore !== mutedAfter, `Sound toggle did not flip aria-pressed (${mutedBefore} -> ${mutedAfter})`);
    assertCheck(sndCamDelta < 0.01, `Sound click shifted camera by ${sndCamDelta}`);
    assertCheck(menuOpened, 'Menu button did not open pause modal');
    assertCheck(menuCamDelta < 0.01, `Menu click shifted camera by ${menuCamDelta}`);
    assertCheck(clickCamDelta > 1.0, `Minimap canvas click did not shift camera (delta=${clickCamDelta})`);
    assertCheck(sectorBefore.startsWith('СКАН ') && sectorAfterClickRU.startsWith('СКАН ') && sectorAfterClickRU !== sectorBefore, `Sector code did not update: "${sectorBefore}" -> "${sectorAfterClickRU}"`);
    assertCheck(sectorAfterClickEN.startsWith('SCAN '), `EN sector code missing SCAN prefix: "${sectorAfterClickEN}"`);

    // Visual & Tactical
    assertCheck(pxPhase1.neonCyanCount === 0 && pxPhase2.neonCyanCount === 0 && pxAfterRecon.neonCyanCount === 0, `Neon cyan pixels detected: ${pxPhase1.neonCyanCount}/${pxPhase2.neonCyanCount}/${pxAfterRecon.neonCyanCount}`);
    assertCheck(geom1080.mmStats?.allyDotsDrawn === 13, `Expected 13 allied squads on minimap, got ${geom1080.mmStats?.allyDotsDrawn}`);
    assertCheck((geom1080.mmStats?.hqDrawn || 0) >= 1, `Expected HQ marker on minimap, got ${geom1080.mmStats?.hqDrawn}`);
    assertCheck(enemiesBeforeRecon === 0 && hiddenBeforeRecon > 0, `Fog of war leak before recon: visible=${enemiesBeforeRecon}, hidden=${hiddenBeforeRecon}`);
    assertCheck((mmStatsAfterRecon?.visibleEnemyDotsDrawn || 0) > 0, `Expected spotted enemies on minimap after РАССВЕТ, got ${mmStatsAfterRecon?.visibleEnemyDotsDrawn}`);
    assertCheck(mmVisibleInSquadCam, 'Minimap hidden in SquadCam');

    // Performance & Overlaps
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
      pageErrorsCount: pageErrors.length,
      geom1080,
      geom720,
      sndCamDelta: +sndCamDelta.toFixed(4),
      menuCamDelta: +menuCamDelta.toFixed(4),
      clickCamDelta: +clickCamDelta.toFixed(2),
      sectorBefore,
      sectorAfterClickRU,
      sectorAfterClickEN,
      neonCyanPixels: { phase1: pxPhase1.neonCyanCount, phase2: pxPhase2.neonCyanCount, afterRecon: pxAfterRecon.neonCyanCount },
      enemiesBeforeRecon,
      hiddenBeforeRecon,
      enemiesAfterRecon: mmStatsAfterRecon?.visibleEnemyDotsDrawn || 0,
      crimsonPixelsAfterRecon: pxAfterRecon.crimsonCount,
      mmVisibleInSquadCam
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

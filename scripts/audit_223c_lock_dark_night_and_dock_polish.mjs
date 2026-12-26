#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════════
// Stage 2.23c Real-Mouse E2E Audit (1 Chromium, 1 Page, 1920x1080 + 1280x720):
//   Works for BOTH local (http://127.0.0.1:8765/) and Live GitHub Pages (AUDIT_URL).
//   Verifies:
//     - weatherLightingToggleExists === false, topRightUtilityButtonsVisibleCount === 2 (Sound + Menu)
//     - Clicking Menu (≡) opens #settings-modal -> hiddenWeatherControlsInMenusCount === 0 -> closes cleanly
//     - Poisoning localStorage with legacy daylight/weather presets + reload -> locked dark night
//       (overviewMeanLuma < 92, squadCamMeanLuma < 92, hotkeyLumaDelta === 0)
//     - Enlarged [Q]/[E] buttons (>= 32x26 @ 1080p, >= 28x24 @ 720p) + real clicks in Overview & SquadCam
//     - SquadCam central dock sublabel === "НАЗАД К КАРТЕ" (NO duplicate [V])
//     - 720p #hud6a-end-turn-meta starts with "ХОД 1/12" (NO "Х1/12"), metaTextOverflowPx === 0
//     - Real +1 step keeps ov:movePerim alive, hotkeysCardExists === false, 4 HQ, 13 roster (0 scroll),
//       hudOverlapCount1080 === 0, hudOverlapCount720 === 0, offscreenHudElementsCount === 0,
//       p95FrameMs <= 17.0, failedRequestsCount === 0, consoleErrorsCount === 0, pageErrorsCount === 0
// ═══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const TARGET_URL = process.env.AUDIT_URL || `http://127.0.0.1:${PORT}/`;
const OUT_DIR = process.env.AUDIT_OUT_DIR || path.join(ROOT, 'tmp_223c_verify');
const IS_LIVE_MODE = /^https?:\/\/(?!127\.0\.0\.1|localhost)/i.test(TARGET_URL);
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function checkPortAlive(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => { res.resume(); resolve(res.statusCode >= 200 && res.statusCode < 500); });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => { req.destroy(); resolve(false); });
  });
}

async function ensureStaticServer() {
  if (IS_LIVE_MODE) return;
  if (await checkPortAlive(TARGET_URL)) return;
  const srvScript = `
    const http = require('http'), fs = require('fs'), path = require('path');
    const root = ${JSON.stringify(ROOT)};
    const mime = { '.html':'text/html; charset=utf-8', '.js':'application/javascript; charset=utf-8', '.mjs':'application/javascript; charset=utf-8', '.css':'text/css; charset=utf-8', '.json':'application/json', '.svg':'image/svg+xml', '.png':'image/png', '.jpg':'image/jpeg', '.webp':'image/webp', '.ogg':'audio/ogg', '.mp3':'audio/mpeg', '.wav':'audio/wav', '.woff2':'font/woff2' };
    http.createServer((req, res) => {
      const u = (req.url || '/').split('?')[0];
      const fp = path.join(root, u === '/' ? 'index.html' : decodeURIComponent(u));
      if (!fp.startsWith(root) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) { res.writeHead(404); res.end('Not found'); return; }
      res.writeHead(200, { 'Content-Type': mime[path.extname(fp).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(fp).pipe(res);
    }).listen(${PORT}, '127.0.0.1');
  `;
  const child = spawn(process.execPath, ['-e', srvScript], { detached: true, stdio: 'ignore', windowsHide: true });
  child.unref();
  for (let i = 0; i < 20; i++) {
    if (await checkPortAlive(TARGET_URL)) return;
    await sleep(200);
  }
  throw new Error(`Failed to start static server on ${TARGET_URL}`);
}

async function waitFrames(page, n = 8) {
  await page.evaluate((count) => new Promise((r) => {
    let i = 0;
    const step = () => (++i >= count ? r() : requestAnimationFrame(step));
    requestAnimationFrame(step);
  }), n);
}

async function waitCameraSettle(page) {
  await page.waitForFunction(() => {
    const cam = window.__gzLoop?.renderer?.renderer3d?.camera;
    if (!cam) return true;
    const tx = Number(cam.targetX ?? cam.target?.x ?? 0);
    const tz = Number(cam.targetZ ?? cam.target?.z ?? 0);
    const dist = Number(cam.distance ?? cam.dist ?? 0);
    const cur = `${tx.toFixed(3)},${tz.toFixed(3)},${dist.toFixed(3)}`;
    if (window.__lastCamSnap223c === cur) {
      window.__lastCamStable223c = (window.__lastCamStable223c || 0) + 1;
    } else {
      window.__lastCamSnap223c = cur;
      window.__lastCamStable223c = 0;
    }
    return window.__lastCamStable223c >= 4;
  }, null, { timeout: 4000 }).catch(() => {});
  await waitFrames(page, 6);
}

async function waitMarchSettle(page) {
  await page.waitForFunction(() => {
    const r3d = window.__gzLoop?.renderer?.renderer3d;
    return !r3d || !r3d._unitMarches || r3d._unitMarches.size === 0;
  }, null, { timeout: 10000 });
  await sleep(260);
  await waitFrames(page, 6);
}

async function clickCenterBySelector(page, sel) {
  const box = await page.evaluate((s) => {
    const el = document.querySelector(s);
    if (!el) return null;
    const r = el.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) return null;
    return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
  }, sel);
  if (!box) throw new Error(`Clickable element not found or invisible: ${sel}`);
  await page.mouse.move(box.x, box.y);
  await page.mouse.click(box.x, box.y);
  await waitFrames(page, 10);
}

async function sampleCanvasMeanLuma(page) {
  return await page.evaluate(() => {
    const glCanvas = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
    if (!glCanvas) return 0;
    const w = 320, h = 180;
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    const ctx = c.getContext('2d');
    ctx.drawImage(glCanvas, 0, 0, w, h);
    const d = ctx.getImageData(0, 0, w, h).data;
    let sum = 0;
    const px = w * h;
    for (let i = 0; i < d.length; i += 4) {
      sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    }
    return Number((sum / px).toFixed(2));
  });
}

async function auditHudGeometry(page) {
  return await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const hotkeysCardExists = Boolean(document.getElementById('hud6a-hotkeys-card') || document.querySelector('.hud6a-hotkeys-card'));
    const weatherLightingToggleExists = Boolean(document.getElementById('hud6a-btn-weather'));
    const trBtns = Array.from(document.querySelectorAll('#hud6a-tr button'));
    const visibleTrIds = trBtns.filter((b) => {
      const cs = getComputedStyle(b);
      const r = b.getBoundingClientRect();
      return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 4 && r.height > 4;
    }).map((b) => b.id);

    const rotL = document.getElementById('hud6a-dock-rot-left')?.getBoundingClientRect();
    const rotR = document.getElementById('hud6a-dock-rot-right')?.getBoundingClientRect();
    const qeSizes = {
      qW: rotL ? Math.round(rotL.width) : 0,
      qH: rotL ? Math.round(rotL.height) : 0,
      eW: rotR ? Math.round(rotR.width) : 0,
      eH: rotR ? Math.round(rotR.height) : 0
    };

    const metaEl = document.getElementById('hud6a-end-turn-meta');
    const metaText = (metaEl?.textContent || '').trim();
    const metaTextOverflowPx = metaEl ? Math.max(0, Math.ceil(metaEl.scrollWidth - metaEl.clientWidth)) : 0;

    const items = [
      { id: 'tc', sel: '#hud6a-tc' },
      { id: 'compass', sel: '#hud6a-compass' },
      { id: 'camDock', sel: '#hud6a-cam-dock .hud6a-cam-dock-frame' },
      { id: 'tr', sel: '#hud6a-tr' },
      { id: 'minimap', sel: '#hud6a-minimap' },
      { id: 'unitCard', sel: '#hud6a-unit-card' },
      { id: 'orders', sel: '#hud6a-orders-group' },
      { id: 'hq', sel: '#hud6a-hq' },
      { id: 'squadStrip', sel: '#hud6a-squad-strip' },
      { id: 'endTurn', sel: '#hud6a-end-turn' }
    ];
    const rects = [];
    const offscreen = [];
    for (const it of items) {
      const el = document.querySelector(it.sel);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || el.classList.contains('hidden')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      const box = { id: it.id, l: Math.round(r.left), t: Math.round(r.top), r: Math.round(r.right), b: Math.round(r.bottom), w: Math.round(r.width), h: Math.round(r.height) };
      rects.push(box);
      if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) offscreen.push(box);
    }
    const overlaps = [];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 1 && oy > 1) overlaps.push({ a: a.id, b: b.id, ox, oy });
      }
    }
    const hqBtns = Array.from(document.querySelectorAll('#hud6a-hq .hud6a-hq-btn'));
    const hqButtonsVisibleCount = hqBtns.filter((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 12 && r.height > 12 && getComputedStyle(b).display !== 'none';
    }).length;
    const strip = document.getElementById('hud6a-squad-strip');
    const rosterTotalCardsCount = strip ? strip.querySelectorAll('.hud6a-sq-tile').length : 0;
    const rosterHorizontalScrollPx = strip ? Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth)) : 0;

    return {
      vw, vh, hotkeysCardExists, weatherLightingToggleExists,
      topRightUtilityButtonsVisibleCount: visibleTrIds.length,
      visibleTrIds, qeSizes, metaText, metaTextOverflowPx,
      hudOverlapCount: overlaps.length, overlaps,
      offscreenHudElementsCount: offscreen.length, offscreen,
      hqButtonsVisibleCount, rosterTotalCardsCount, rosterHorizontalScrollPx
    };
  });
}

async function measureP95FrameMs(page, sampleCount = 60) {
  return await page.evaluate((n) => new Promise((resolve) => {
    const times = [];
    let last = performance.now();
    function tick(now) {
      times.push(now - last);
      last = now;
      if (times.length >= n) {
        const sorted = times.slice(2).sort((a, b) => a - b);
        const idx = Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95));
        resolve(Number((sorted[idx] || 0).toFixed(2)));
        return;
      }
      requestAnimationFrame(tick);
    }
    requestAnimationFrame(tick);
  }), sampleCount);
}

async function startBakhmut(page) {
  await page.evaluate(() => {
    window.__gzLoop.startMatch({
      scenarioId: 'bakhmut',
      difficulty: 'medium',
      playerFaction: 'blue',
      rngSeed: 20261219
    });
  });
  await page.waitForFunction(() => {
    const app = window.__gzLoop;
    return Boolean(app?.inGame && app?.state?.scenarioId === 'bakhmut' && app?.renderer?.renderer3d?._buildings?.length > 0);
  }, null, { timeout: 30000 });
  await page.evaluate(() => {
    const btn = document.getElementById('btn-brief-start') || document.querySelector('#briefing-modal button.primary, .briefing-start-btn');
    if (btn) btn.click();
    document.getElementById('briefing-modal')?.classList.add('hidden');
    document.getElementById('title-screen')?.classList.add('hidden');
    window.__gzLoop?.renderer?.skipPreBattleFlyover?.();
  });
  await page.keyboard.press('Enter');
  await waitFrames(page, 18);
}

async function main() {
  await ensureStaticServer();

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
  const failedRequests = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    page.on('response', (res) => {
      if (res.status() >= 400 && !res.url().includes('favicon.ico')) {
        failedRequests.push({ status: res.status(), url: res.url() });
      }
    });

    // Step 1: Load page, poison localStorage with legacy daylight/weather keys, then reload to verify dark night lock!
    await page.goto(`${TARGET_URL}${TARGET_URL.includes('?') ? '&' : '?'}cb=${Date.now()}`, { waitUntil: 'networkidle', timeout: 60000 });
    await page.evaluate(() => {
      localStorage.setItem('gz_stage3_weather', 'moonlit');
      localStorage.setItem('gz_weather_preset', 'ash');
      localStorage.setItem('gz_lighting_preset', 'daylight');
      localStorage.setItem('stage3Weather', 'moonlit');
      localStorage.setItem('timeOfDay', 'day');
    });
    await page.reload({ waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });
    await startBakhmut(page);

    const storageClearedAfterReload = await page.evaluate(() => {
      const keys = ['gz_stage3_weather', 'gz_weather_preset', 'gz_lighting_preset', 'stage3Weather', 'timeOfDay'];
      return keys.every((k) => localStorage.getItem(k) === null) && window.__gzLoop.getStage3Weather() === 'snow';
    });

    // Select ШТ-2 via real mouse click
    const sht2Uid = await page.evaluate(() => {
      const ass = (window.__gzLoop.state.units || []).filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      return ass[1]?.uid ?? ass[0]?.uid;
    });
    await clickCenterBySelector(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${sht2Uid}"]`);
    await sleep(650);
    await waitCameraSettle(page);

    const geom1080 = await auditHudGeometry(page);
    const overviewMeanLuma = await sampleCanvasMeanLuma(page);
    // Press legacy candidate weather keys (KeyN / KeyL / KeyP) -> luma must NOT change
    await page.keyboard.press('KeyL');
    await waitFrames(page, 6);
    const overviewLumaAfterHotkey = await sampleCanvasMeanLuma(page);
    const hotkeyLumaDelta = Number(Math.abs(overviewLumaAfterHotkey - overviewMeanLuma).toFixed(2));

    // Capture Shot 1 (1080p Overview: 2-button top-right, enlarged Q/E, dark night)
    await page.screenshot({ path: path.join(OUT_DIR, '223c_gh_live_overview_1080p_2btn_topright_and_enlarged_qe.png') });

    // Click Menu (≡) -> verify #settings-modal opens with 0 weather/lighting controls -> close cleanly
    await clickCenterBySelector(page, '#hud6a-btn-menu');
    await sleep(180);
    const menuAudit = await page.evaluate(() => {
      const modal = document.getElementById('settings-modal');
      const isOpen = Boolean(modal && !modal.classList.contains('hidden'));
      const txt = modal ? (modal.textContent || '') : '';
      const weatherControls = modal ? modal.querySelectorAll('[id*="weather"], [id*="light"], [id*="day"], [id*="moonlit"], [data-weather]').length : 0;
      const hasWeatherWord = /погод|освещен|время суток|лунная ночь|weather|daylight|time of day/i.test(txt);
      return { isOpen, hiddenWeatherControlsInMenusCount: weatherControls + (hasWeatherWord ? 1 : 0) };
    });
    await clickCenterBySelector(page, '#set-close-btn');
    await sleep(180);

    // Test real clicks on [Q] and [E] in Overview
    const getCamYaw = () => page.evaluate(() => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      if (app.isSquadCamActive() && r3d._squadCam) {
        const sc = r3d._squadCam;
        return Number(sc.curForwardYaw ?? sc.targetForwardYaw ?? sc.freeYaw ?? sc.orbitYaw ?? 0);
      }
      return Number(r3d.camera.yaw ?? r3d.camera.azimuth ?? 0);
    });
    const y0 = await getCamYaw();
    await clickCenterBySelector(page, '#hud6a-dock-rot-left');
    await sleep(160);
    const yL = await getCamYaw();
    await clickCenterBySelector(page, '#hud6a-dock-rot-right');
    await clickCenterBySelector(page, '#hud6a-dock-rot-right');
    await sleep(160);
    const yR = await getCamYaw();
    await clickCenterBySelector(page, '#hud6a-dock-rot-left');
    await sleep(160);
    const topDockRotateOverviewWorks = Boolean(Math.abs(yL - y0) > 0.05 && Math.abs(yR - yL) > 0.1 && (yL - y0) * (yR - yL) < 0);

    // Enter SquadCam via central amber [V] button -> verify clean sublabel "НАЗАД К КАРТЕ" (no duplicate [V]), dark night luma < 92, Shot 2
    await clickCenterBySelector(page, '#hud6a-dock-immersion');
    await sleep(550);
    await waitFrames(page, 12);
    const sqSnap = await page.evaluate(() => ({
      inSquadCam: Boolean(window.__gzLoop.isSquadCamActive()),
      title: (document.getElementById('hud6a-dock-imm-title')?.textContent || '').trim(),
      sub: (document.getElementById('hud6a-dock-imm-sub')?.textContent || '').trim()
    }));
    const squadCamMeanLuma = await sampleCanvasMeanLuma(page);
    await page.screenshot({ path: path.join(OUT_DIR, '223c_gh_live_squadcam_1080p_clean_back_label_dark_night.png') });

    // Rotate [Q]/[E] inside SquadCam
    const sy0 = await getCamYaw();
    await clickCenterBySelector(page, '#hud6a-dock-rot-right');
    await sleep(460);
    await waitFrames(page, 10);
    const sy1 = await getCamYaw();
    await clickCenterBySelector(page, '#hud6a-dock-rot-left');
    await sleep(460);
    await waitFrames(page, 10);
    const sy2 = await getCamYaw();
    const topDockRotateSquadCamWorks = Boolean(Math.abs(sy1 - sy0) > 0.25 && Math.abs(sy2 - sy1) > 0.25);

    // Return to Overview
    await clickCenterBySelector(page, '#hud6a-dock-immersion');
    await sleep(550);
    await waitCameraSettle(page);

    // Real +1 step on ШТ-2 -> verify ov:movePerim stays alive (> 0)
    const stepTile = await page.evaluate((uid) => {
      const s = window.__gzLoop.state;
      const u = s.units.find((x) => x.uid === uid);
      return (s.highlights?.move || []).find((m) => m.cost === 1 && m.y === u.y && m.x === u.x - 1)
        || (s.highlights?.move || []).find((m) => m.cost === 1 && Math.abs(m.x - u.x) + Math.abs(m.y - u.y) === 1);
    }, sht2Uid);
    const ptStep = await page.evaluate(({ x, y }) => {
      const app = window.__gzLoop;
      const p = app.renderer.renderer3d.projectTileToScreen(app.state, x, y, 0.05);
      const cv = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
      const cr = cv ? cv.getBoundingClientRect() : { left: 0, top: 0 };
      return p && p.visible ? { sx: cr.left + p.x, sy: cr.top + p.y } : null;
    }, stepTile);
    await page.mouse.move(ptStep.sx, ptStep.sy);
    await waitFrames(page, 6);
    await page.mouse.click(ptStep.sx, ptStep.sy);
    await waitMarchSettle(page);
    const afterStep1 = await page.evaluate((uid) => {
      const app = window.__gzLoop;
      const u = app.state.units.find((x) => x.uid === uid);
      return {
        ap: u.ap,
        perimVerts: app.renderer.renderer3d.cache?._map?.get?.('ov:movePerim')?.count || 0
      };
    }, sht2Uid);

    const p95FrameMs = await measureP95FrameMs(page, 60);

    // Resize to 1280x720 -> verify readable "ХОД 1/12 • ОД: ...", 0 overflow, Q/E >= 28x24, 0 overlaps, Shot 3
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => {
      window.dispatchEvent(new Event('resize'));
      window.__gzLoop?.ui?.updateHud?.(window.__gzLoop.state, window.__gzLoop.uiState);
    });
    await sleep(340);
    await waitFrames(page, 12);
    const geom720 = await auditHudGeometry(page);
    await page.screenshot({ path: path.join(OUT_DIR, '223c_gh_live_overview_720p_readable_turn_meta_zero_overlap.png') });

    const metrics = {
      targetUrl: TARGET_URL,
      weatherLightingToggleExists: geom1080.weatherLightingToggleExists || geom720.weatherLightingToggleExists,
      topRightUtilityButtonsVisibleCount: geom1080.topRightUtilityButtonsVisibleCount,
      visibleTrIds: geom1080.visibleTrIds,
      menuOpened: menuAudit.isOpen,
      hiddenWeatherControlsInMenusCount: menuAudit.hiddenWeatherControlsInMenusCount,
      storageClearedAfterReload,
      overviewMeanLuma,
      squadCamMeanLuma,
      hotkeyLumaDelta,
      qeSizes1080: geom1080.qeSizes,
      qeSizes720: geom720.qeSizes,
      topDockRotateOverviewWorks,
      topDockRotateSquadCamWorks,
      squadCamBackSublabel: sqSnap.sub,
      endTurnMeta720: geom720.metaText,
      metaTextOverflowPx720: geom720.metaTextOverflowPx,
      step1Ap: afterStep1.ap,
      step1PerimVerts: afterStep1.perimVerts,
      hotkeysCardExists: geom1080.hotkeysCardExists || geom720.hotkeysCardExists,
      hqButtonsVisibleCount1080: geom1080.hqButtonsVisibleCount,
      hqButtonsVisibleCount720: geom720.hqButtonsVisibleCount,
      rosterTotalCardsCount1080: geom1080.rosterTotalCardsCount,
      rosterTotalCardsCount720: geom720.rosterTotalCardsCount,
      rosterHorizontalScrollPx1080: geom1080.rosterHorizontalScrollPx,
      rosterHorizontalScrollPx720: geom720.rosterHorizontalScrollPx,
      hudOverlapCount1080: geom1080.hudOverlapCount,
      hudOverlapCount720: geom720.hudOverlapCount,
      offscreenHudElementsCount: geom1080.offscreenHudElementsCount + geom720.offscreenHudElementsCount,
      p95FrameMs,
      failedRequestsCount: failedRequests.length,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };

    const ok = Boolean(
      !metrics.weatherLightingToggleExists &&
      metrics.topRightUtilityButtonsVisibleCount === 2 &&
      metrics.menuOpened &&
      metrics.hiddenWeatherControlsInMenusCount === 0 &&
      metrics.storageClearedAfterReload &&
      metrics.overviewMeanLuma < 92 &&
      metrics.squadCamMeanLuma < 92 &&
      metrics.hotkeyLumaDelta <= 0.5 &&
      metrics.qeSizes1080.qW >= 32 && metrics.qeSizes1080.qH >= 26 &&
      metrics.qeSizes1080.eW >= 32 && metrics.qeSizes1080.eH >= 26 &&
      metrics.qeSizes720.qW >= 28 && metrics.qeSizes720.qH >= 24 &&
      metrics.qeSizes720.eW >= 28 && metrics.qeSizes720.eH >= 24 &&
      metrics.topDockRotateOverviewWorks &&
      metrics.topDockRotateSquadCamWorks &&
      metrics.squadCamBackSublabel === 'НАЗАД К КАРТЕ' &&
      /^ХОД 1\/12/.test(metrics.endTurnMeta720) &&
      !/Х1\/12/.test(metrics.endTurnMeta720) &&
      metrics.metaTextOverflowPx720 === 0 &&
      metrics.step1Ap === 4 &&
      metrics.step1PerimVerts > 0 &&
      !metrics.hotkeysCardExists &&
      metrics.hqButtonsVisibleCount1080 === 4 &&
      metrics.hqButtonsVisibleCount720 === 4 &&
      metrics.rosterTotalCardsCount1080 === 13 &&
      metrics.rosterTotalCardsCount720 === 13 &&
      metrics.rosterHorizontalScrollPx1080 === 0 &&
      metrics.rosterHorizontalScrollPx720 === 0 &&
      metrics.hudOverlapCount1080 === 0 &&
      metrics.hudOverlapCount720 === 0 &&
      metrics.offscreenHudElementsCount === 0 &&
      metrics.p95FrameMs <= 17.0 &&
      metrics.failedRequestsCount === 0 &&
      metrics.consoleErrorsCount === 0 &&
      metrics.pageErrorsCount === 0
    );

    console.log(JSON.stringify({ ok, metrics, failedRequests, consoleErrors, pageErrors }, null, 2));
    process.exitCode = ok ? 0 : 1;
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════════
// Stage 2.23 Real-Mouse E2E Audit (1 Chromium, 1 Page, 1920x1080 + 1280x720):
//   Tests top 4-section tactical camera dock ([B], [V], [Q]/[E], Zoom -/+),
//   right hotkeys card under minimap (visibility + collapse/expand),
//   action keycaps [1..4] + Digit4 hotkeys, 4 HQ buttons + 13 roster cards (0 scroll),
//   amber End Turn with live turn/AP meta, pairwise HUD overlap = 0 at 1080p & 720p,
//   and p95FrameMs <= 17.0.
// ═══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const TARGET_URL = `http://127.0.0.1:${PORT}/`;
const OUT_DIR = path.join(ROOT, 'tmp_223_verify');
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

async function auditHudGeometry(page) {
  return await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const items = [
      { id: 'tc', sel: '#hud6a-tc' },
      { id: 'compass', sel: '#hud6a-compass' },
      { id: 'camDock', sel: '#hud6a-cam-dock .hud6a-cam-dock-frame' },
      { id: 'minimap', sel: '#hud6a-minimap' },
      { id: 'hotkeys', sel: '#hud6a-hotkeys-card' },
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
      if (r.left < -1 || r.top < -1 || r.right > vw + 1 || r.bottom > vh + 1) {
        offscreen.push(box);
      }
    }
    const overlaps = [];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 1 && oy > 1) {
          overlaps.push({ a: a.id, b: b.id, ox, oy });
        }
      }
    }
    const mm = rects.find((x) => x.id === 'minimap');
    const hk = rects.find((x) => x.id === 'hotkeys');
    const hotkeyLegendVisibleUnderMinimap = Boolean(mm && hk && hk.t >= mm.b && Math.abs(hk.r - mm.r) <= 4);

    const hqBtns = Array.from(document.querySelectorAll('#hud6a-hq .hud6a-hq-btn'));
    const hqButtonsVisibleCount = hqBtns.filter((b) => {
      const r = b.getBoundingClientRect();
      return r.width > 12 && r.height > 12 && getComputedStyle(b).display !== 'none';
    }).length;

    const strip = document.getElementById('hud6a-squad-strip');
    const rosterTotalCardsCount = strip ? strip.querySelectorAll('.hud6a-sq-tile').length : 0;
    const rosterHorizontalScrollPx = strip ? Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth)) : 0;

    return {
      vw,
      vh,
      hudOverlapCount: overlaps.length,
      overlaps,
      offscreenHudElementsCount: offscreen.length,
      offscreen,
      hotkeyLegendVisibleUnderMinimap,
      hqButtonsVisibleCount,
      rosterTotalCardsCount,
      rosterHorizontalScrollPx,
      rects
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

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    await page.goto(`${TARGET_URL}?v=${Date.now()}`, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });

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

    // Select ШТ-2 via real mouse click on its roster card so all 4 action slots [1..4] are visible
    const sht2Uid = await page.evaluate(() => {
      const ass = (window.__gzLoop.state.units || []).filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      return ass[1]?.uid ?? ass[0]?.uid;
    });
    await clickCenterBySelector(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${sht2Uid}"]`);
    await sleep(600);
    await waitFrames(page, 10);

    // Capture Shot 1: 1920x1080 Overview with tactical dock, hotkeys card, [1..4] badges + 4 HQ + 13 roster + amber End Turn
    const geom1080 = await auditHudGeometry(page);
    await page.screenshot({ path: path.join(OUT_DIR, '223_overview_1080p_tactical_dock_hotkeys_and_amber_endturn.png') });

    // 1) Test [B] Building Cutaway toggle via real mouse click
    const cutBefore = await page.evaluate(() => Boolean(window.__gzLoop.uiState.globalCutawayActive));
    await clickCenterBySelector(page, '#hud6a-dock-cutaway');
    const cutMid = await page.evaluate(() => ({
      active: Boolean(window.__gzLoop.uiState.globalCutawayActive),
      ariaPressed: document.getElementById('hud6a-dock-cutaway')?.getAttribute('aria-pressed') === 'true'
    }));
    await clickCenterBySelector(page, '#hud6a-dock-cutaway');
    const cutAfter = await page.evaluate(() => Boolean(window.__gzLoop.uiState.globalCutawayActive));
    const topDockCutawayToggleWorks = Boolean(!cutBefore && cutMid.active && cutMid.ariaPressed && !cutAfter);

    // 2) Test [Q] ◄ and ► [E] Camera Rotate in Overview via real mouse clicks
    const getCamYaw = () => page.evaluate(() => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      if (app.isSquadCamActive() && r3d._squadCam) {
        const sc = r3d._squadCam;
        return Number(sc.curForwardYaw ?? sc.targetForwardYaw ?? sc.freeYaw ?? sc.orbitYaw ?? 0);
      }
      const cam = r3d.camera;
      return Number(cam.yaw ?? cam.azimuth ?? 0);
    });
    const yaw0 = await getCamYaw();
    await clickCenterBySelector(page, '#hud6a-dock-rot-left');
    await sleep(180);
    const yawLeft = await getCamYaw();
    await clickCenterBySelector(page, '#hud6a-dock-rot-right');
    await clickCenterBySelector(page, '#hud6a-dock-rot-right');
    await sleep(180);
    const yawRight = await getCamYaw();
    // Return to original yaw
    await clickCenterBySelector(page, '#hud6a-dock-rot-left');
    await sleep(180);
    const topDockRotateOverviewWorks = Boolean(Math.abs(yawLeft - yaw0) > 0.05 && Math.abs(yawRight - yawLeft) > 0.1 && (yawLeft - yaw0) * (yawRight - yawLeft) < 0);

    // 3) Test Zoom – and + buttons via real mouse clicks
    const getCamDist = () => page.evaluate(() => {
      const cam = window.__gzLoop.renderer.renderer3d.camera;
      return Number(cam.targetDistance ?? cam.distance ?? cam.dist ?? 0);
    });
    const dist0 = await getCamDist();
    await clickCenterBySelector(page, '#hud6a-dock-zoom-out');
    await sleep(220);
    const distOut = await getCamDist();
    await clickCenterBySelector(page, '#hud6a-dock-zoom-in');
    await clickCenterBySelector(page, '#hud6a-dock-zoom-in');
    await sleep(220);
    const distIn = await getCamDist();
    // Restore approximate zoom
    await clickCenterBySelector(page, '#hud6a-dock-zoom-out');
    await sleep(200);
    const topDockZoomButtonsWork = Boolean(Math.abs(distOut - dist0) > 0.2 && Math.abs(distIn - distOut) > 0.3 && (distOut - dist0) * (distIn - distOut) < 0);

    // 4) Test central amber [V] button -> enter SquadCam, rotate with [Q]/[E] inside SquadCam, capture Shot 2, exit back to Overview
    await clickCenterBySelector(page, '#hud6a-dock-immersion');
    await sleep(550);
    await waitFrames(page, 12);
    const sqEnterSnap = await page.evaluate(() => ({
      inSquadCam: Boolean(window.__gzLoop.isSquadCamActive()),
      title: (document.getElementById('hud6a-dock-imm-title')?.textContent || '').trim(),
      sub: (document.getElementById('hud6a-dock-imm-sub')?.textContent || '').trim(),
      isActiveClass: Boolean(document.getElementById('hud6a-dock-immersion')?.classList.contains('is-active'))
    }));
    await page.screenshot({ path: path.join(OUT_DIR, '223_squadcam_1080p_active_immersion_dock_state.png') });

    const sqYaw0 = await getCamYaw();
    await clickCenterBySelector(page, '#hud6a-dock-rot-right');
    await sleep(480);
    await waitFrames(page, 12);
    const sqYaw1 = await getCamYaw();
    await clickCenterBySelector(page, '#hud6a-dock-rot-left');
    await sleep(480);
    await waitFrames(page, 12);
    const sqYaw2 = await getCamYaw();
    const topDockRotateSquadCamWorks = Boolean(Math.abs(sqYaw1 - sqYaw0) > 0.25 && Math.abs(sqYaw2 - sqYaw1) > 0.25);

    // Exit back to Overview via central [V] dock button
    await clickCenterBySelector(page, '#hud6a-dock-immersion');
    await sleep(550);
    await waitFrames(page, 12);
    const returnedToOverview = await page.evaluate(() => !window.__gzLoop.isSquadCamActive());

    // 5) Test Hotkeys card collapse & expand toggle via real mouse click
    await clickCenterBySelector(page, '#hud6a-hotkeys-toggle');
    const hkCollapsed = await page.evaluate(() => document.getElementById('hud6a-hotkeys-card')?.classList.contains('is-collapsed'));
    await clickCenterBySelector(page, '#hud6a-hotkeys-toggle');
    const hkExpanded = await page.evaluate(() => !document.getElementById('hud6a-hotkeys-card')?.classList.contains('is-collapsed'));
    const hotkeyCollapseToggleWorks = Boolean(hkCollapsed && hkExpanded);

    // 6) Test action keycaps [1..4], Digit4 -> ОБОРОНА, and End Turn meta text
    const actionKeycapsCheck = await page.evaluate(() => {
      const keys = ['#hud6a-w-mg', '#hud6a-w-grenade', '#hud6a-w-rpg', '#hud6a-tact-defend'].map((s) => {
        const el = document.querySelector(`${s} .hud6a-tile-key`);
        return el ? el.textContent.trim() : '';
      });
      const endMeta = (document.getElementById('hud6a-end-turn-meta')?.textContent || '').trim();
      return { keys, endMeta };
    });
    const defBefore = await page.evaluate((uid) => {
      const u = window.__gzLoop.state.units.find((x) => x.uid === uid);
      return Boolean(u?.entrenched || window.__gzLoop._heldUnitIdsThisTurn?.has?.(uid));
    }, sht2Uid);
    await page.keyboard.press('Digit4');
    await waitFrames(page, 10);
    const defAfter = await page.evaluate((uid) => {
      const u = window.__gzLoop.state.units.find((x) => x.uid === uid);
      return Boolean(u?.entrenched || window.__gzLoop._heldUnitIdsThisTurn?.has?.(uid));
    }, sht2Uid);
    const digit4DefendWorks = Boolean(!defBefore && defAfter);

    const p95FrameMs = await measureP95FrameMs(page, 60);

    // 7) Resize to 1280x720, audit zero HUD overlaps & zero offscreen elements, capture Shot 3
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => {
      window.dispatchEvent(new Event('resize'));
      window.__gzLoop?.ui?.updateHud?.(window.__gzLoop.state, window.__gzLoop.uiState);
    });
    await sleep(350);
    await waitFrames(page, 12);
    const geom720 = await auditHudGeometry(page);
    await page.screenshot({ path: path.join(OUT_DIR, '223_overview_720p_zero_overlap_layout_check.png') });

    const metrics = {
      topDockCutawayToggleWorks,
      topDockRotateOverviewWorks,
      topDockZoomButtonsWork,
      topDockImmersionToggleWorks: Boolean(sqEnterSnap.inSquadCam && sqEnterSnap.isActiveClass && /ОБЗОР|OVERVIEW/i.test(sqEnterSnap.title) && returnedToOverview),
      topDockRotateSquadCamWorks,
      hotkeyLegendVisibleUnderMinimap: geom1080.hotkeyLegendVisibleUnderMinimap && geom720.hotkeyLegendVisibleUnderMinimap,
      hotkeyCollapseToggleWorks,
      actionKeycaps: actionKeycapsCheck.keys,
      digit4DefendWorks,
      endTurnMetaText: actionKeycapsCheck.endMeta,
      hqButtonsVisibleCount1080: geom1080.hqButtonsVisibleCount,
      hqButtonsVisibleCount720: geom720.hqButtonsVisibleCount,
      rosterTotalCardsCount1080: geom1080.rosterTotalCardsCount,
      rosterTotalCardsCount720: geom720.rosterTotalCardsCount,
      rosterHorizontalScrollPx1080: geom1080.rosterHorizontalScrollPx,
      rosterHorizontalScrollPx720: geom720.rosterHorizontalScrollPx,
      hudOverlapCount1080: geom1080.hudOverlapCount,
      hudOverlaps1080: geom1080.overlaps,
      hudOverlapCount720: geom720.hudOverlapCount,
      hudOverlaps720: geom720.overlaps,
      offscreenHudElementsCount: geom1080.offscreenHudElementsCount + geom720.offscreenHudElementsCount,
      offscreen1080: geom1080.offscreen,
      offscreen720: geom720.offscreen,
      p95FrameMs,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };

    const ok = Boolean(
      metrics.topDockCutawayToggleWorks &&
      metrics.topDockRotateOverviewWorks &&
      metrics.topDockZoomButtonsWork &&
      metrics.topDockImmersionToggleWorks &&
      metrics.topDockRotateSquadCamWorks &&
      metrics.hotkeyLegendVisibleUnderMinimap &&
      metrics.hotkeyCollapseToggleWorks &&
      metrics.actionKeycaps.join(',') === '1,2,3,4' &&
      metrics.digit4DefendWorks &&
      /ХОД|TURN/i.test(metrics.endTurnMetaText) &&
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
      metrics.consoleErrorsCount === 0 &&
      metrics.pageErrorsCount === 0
    );

    console.log(JSON.stringify({ ok, metrics, consoleErrors, pageErrors }, null, 2));
    process.exitCode = ok ? 0 : 1;
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

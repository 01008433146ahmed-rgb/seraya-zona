#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════════
// Stage 2.23b Real-Mouse E2E Audit (1 Chromium, 1 Page, 1920x1080 + 1280x720):
//   Works for BOTH local (http://127.0.0.1:8765/) and Live GitHub Pages (AUDIT_URL).
//   Verifies:
//     - hotkeysCardExists === false (0 hotkeys card under minimap / top-right in SquadCam)
//     - Real mouse clicks on #hud6a-cam-dock ([B], [Q]/[E], Zoom -/+, [V] <-> SquadCam + [Q]/[E] in SquadCam)
//     - Real mouse +1 step in Overview preserves ov:movePerim (> 0)
//     - Digit4 activates ОБОРОНА, 4 HQ buttons, 13 roster cards (0 scroll), amber End Turn meta
//     - hudOverlapCount1080 === 0, hudOverlapCount720 === 0, offscreenHudElementsCount === 0
//     - p95FrameMs <= 17.0, failedRequestsCount === 0, consoleErrorsCount === 0, pageErrorsCount === 0
// ═══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const TARGET_URL = process.env.AUDIT_URL || `http://127.0.0.1:${PORT}/`;
const OUT_DIR = process.env.AUDIT_OUT_DIR || path.join(ROOT, 'tmp_223b_verify');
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
    if (window.__lastCamSnap223b === cur) {
      window.__lastCamStable223b = (window.__lastCamStable223b || 0) + 1;
    } else {
      window.__lastCamSnap223b = cur;
      window.__lastCamStable223b = 0;
    }
    return window.__lastCamStable223b >= 4;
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

async function auditHudGeometry(page) {
  return await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const hotkeysCardExists = Boolean(document.getElementById('hud6a-hotkeys-card') || document.querySelector('.hud6a-hotkeys-card'));
    const items = [
      { id: 'tc', sel: '#hud6a-tc' },
      { id: 'compass', sel: '#hud6a-compass' },
      { id: 'camDock', sel: '#hud6a-cam-dock .hud6a-cam-dock-frame' },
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
      vw, vh, hotkeysCardExists,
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

async function main() {
  if (!IS_LIVE_MODE) {
    const alive = await checkPortAlive(TARGET_URL);
    if (!alive) throw new Error(`Expected live static server at ${TARGET_URL}`);
  }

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

    await page.goto(`${TARGET_URL}${TARGET_URL.includes('?') ? '&' : '?'}cb=${Date.now()}`, { waitUntil: 'networkidle', timeout: 60000 });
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

    // Select ШТ-2 via real mouse click
    const sht2Uid = await page.evaluate(() => {
      const ass = (window.__gzLoop.state.units || []).filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      return ass[1]?.uid ?? ass[0]?.uid;
    });
    await clickCenterBySelector(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${sht2Uid}"]`);
    await sleep(650);
    await waitCameraSettle(page);

    // Capture Shot 1: Overview 1080p (clean right flank under minimap + top dock + bottom row)
    const geom1080 = await auditHudGeometry(page);
    await page.screenshot({ path: path.join(OUT_DIR, '223b_gh_live_overview_clean_right_flank_and_top_dock.png') });

    // 1) [B] Cutaway toggle
    const cut0 = await page.evaluate(() => Boolean(window.__gzLoop.uiState.globalCutawayActive));
    await clickCenterBySelector(page, '#hud6a-dock-cutaway');
    const cut1 = await page.evaluate(() => Boolean(window.__gzLoop.uiState.globalCutawayActive));
    await clickCenterBySelector(page, '#hud6a-dock-cutaway');
    const cut2 = await page.evaluate(() => Boolean(window.__gzLoop.uiState.globalCutawayActive));
    const topDockCutawayToggleWorks = Boolean(!cut0 && cut1 && !cut2);

    // 2) [Q]/[E] Rotate in Overview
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

    // 3) Zoom – / +
    const getCamDist = () => page.evaluate(() => {
      const c = window.__gzLoop.renderer.renderer3d.camera;
      return Number(c.targetDistance ?? c.distance ?? c.dist ?? 0);
    });
    const d0 = await getCamDist();
    await clickCenterBySelector(page, '#hud6a-dock-zoom-out');
    await sleep(200);
    const dOut = await getCamDist();
    await clickCenterBySelector(page, '#hud6a-dock-zoom-in');
    await clickCenterBySelector(page, '#hud6a-dock-zoom-in');
    await sleep(200);
    const dIn = await getCamDist();
    await clickCenterBySelector(page, '#hud6a-dock-zoom-out');
    await sleep(200);
    const topDockZoomButtonsWork = Boolean(Math.abs(dOut - d0) > 0.2 && Math.abs(dIn - dOut) > 0.3 && (dOut - d0) * (dIn - dOut) < 0);

    // 4) [V] SquadCam enter -> Shot 2 -> [Q]/[E] rotate in SquadCam -> [V] exit back to Overview
    await clickCenterBySelector(page, '#hud6a-dock-immersion');
    await sleep(550);
    await waitFrames(page, 12);
    const sqSnap = await page.evaluate(() => ({
      inSquadCam: Boolean(window.__gzLoop.isSquadCamActive()),
      title: (document.getElementById('hud6a-dock-imm-title')?.textContent || '').trim(),
      isActiveClass: Boolean(document.getElementById('hud6a-dock-immersion')?.classList.contains('is-active')),
      hotkeysCardExistsInSquadCam: Boolean(document.getElementById('hud6a-hotkeys-card'))
    }));
    await page.screenshot({ path: path.join(OUT_DIR, '223b_gh_live_squadcam_clean_top_right_and_active_dock.png') });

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

    await clickCenterBySelector(page, '#hud6a-dock-immersion');
    await sleep(550);
    await waitCameraSettle(page);
    const returnedToOverview = await page.evaluate(() => !window.__gzLoop.isSquadCamActive());

    // 5) Real mouse +1 step on ШТ-2 in Overview -> verify ov:movePerim stays alive (> 0)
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
        spent: u.moveApSpentThisTurn || 0,
        perimVerts: app.renderer.renderer3d.cache?._map?.get?.('ov:movePerim')?.count || 0
      };
    }, sht2Uid);

    // 6) Digit4 -> ОБОРОНА & End Turn meta
    const actionCheck = await page.evaluate(() => ({
      keys: ['#hud6a-w-mg', '#hud6a-w-grenade', '#hud6a-w-rpg', '#hud6a-tact-defend'].map((s) => (document.querySelector(`${s} .hud6a-tile-key`)?.textContent || '').trim()),
      endMeta: (document.getElementById('hud6a-end-turn-meta')?.textContent || '').trim()
    }));
    await page.keyboard.press('Digit4');
    await waitFrames(page, 10);
    const digit4DefendWorks = await page.evaluate((uid) => {
      const u = window.__gzLoop.state.units.find((x) => x.uid === uid);
      return Boolean(u?.entrenched || window.__gzLoop._heldUnitIdsThisTurn?.has?.(uid));
    }, sht2Uid);

    const p95FrameMs = await measureP95FrameMs(page, 60);

    // 7) 1280x720 zero-overlap layout audit
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => {
      window.dispatchEvent(new Event('resize'));
      window.__gzLoop?.ui?.updateHud?.(window.__gzLoop.state, window.__gzLoop.uiState);
    });
    await sleep(320);
    await waitFrames(page, 10);
    const geom720 = await auditHudGeometry(page);

    const metrics = {
      targetUrl: TARGET_URL,
      hotkeysCardExists: geom1080.hotkeysCardExists || geom720.hotkeysCardExists || sqSnap.hotkeysCardExistsInSquadCam,
      topDockCutawayToggleWorks,
      topDockRotateOverviewWorks,
      topDockZoomButtonsWork,
      topDockImmersionToggleWorks: Boolean(sqSnap.inSquadCam && sqSnap.isActiveClass && /ОБЗОР|OVERVIEW/i.test(sqSnap.title) && returnedToOverview),
      topDockRotateSquadCamWorks,
      step1Ap: afterStep1.ap,
      step1PerimVerts: afterStep1.perimVerts,
      actionKeycaps: actionCheck.keys,
      digit4DefendWorks,
      endTurnMetaText: actionCheck.endMeta,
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
      !metrics.hotkeysCardExists &&
      metrics.topDockCutawayToggleWorks &&
      metrics.topDockRotateOverviewWorks &&
      metrics.topDockZoomButtonsWork &&
      metrics.topDockImmersionToggleWorks &&
      metrics.topDockRotateSquadCamWorks &&
      metrics.step1Ap === 4 &&
      metrics.step1PerimVerts > 0 &&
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

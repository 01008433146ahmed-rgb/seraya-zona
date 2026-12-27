#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════════
// Stage 2.23d Real-Mouse E2E Audit (1 Chromium, 1 Page, 1920x1080 + 1280x720):
//   Works for BOTH local (http://127.0.0.1:8765/) and Live GitHub Pages (AUDIT_URL).
//   Verifies:
//     1) Decoupled Smooth Zoom in Overview & SquadCam:
//        - #hud6a-cam-zoom-out (–) from start -> >= 2 real steps to maxOverviewDist,
//          camMode === 'overview', .is-at-limit + aria-disabled="true"
//        - 4x 90° rotation via [E] at max zoom-out -> 0 black voids on all 4 angles (18 < meanLuma < 92)
//        - 6x real-mouse clicks on #hud6a-cam-zoom-in (+) -> monotonic zoom-in, camMode === 'overview',
//          dockZoomLateralDriftPx < 25
//        - LMB hold auto-repeat on zoom button
//        - Wheel(0, -360) & Wheel(0, 360) at (1380, 175) under dock -> selected unit stays in working frame,
//          after 350ms rest hoverEyeDrift === 0
//        - Enter SquadCam via [V] (#hud6a-cam-mode-btn) -> + and – smoothly adjust street distance inside SquadCam
//     2) Split movement and combat AP, then smart auto-switch:
//        - ШТ-1 spends 3 AP walking, keeps 2 AP until the player chooses defense.
//        - ШТ-2 also keeps 2 AP, focus and the defense button after 3 AP of movement.
//          real-mouse click [4] ОБОРОНА -> crouch settles -> ШТ-2 gets .is-turn-done, auto-switches to ШТ-3
//        - Manual click on done ШТ-1 card + 600ms -> stays on ШТ-1 (manualInspectStaysSelected === true);
//          press Tab -> jumps to next ready unexhausted squad (ШТ-3)
//     3) HUD & Performance Invariants @ 1080p & 720p + 3 required screenshots
// ═══════════════════════════════════════════════════════════════════════════════
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const TARGET_URL = process.env.AUDIT_URL || `http://127.0.0.1:${PORT}/`;
const OUT_DIR = process.env.AUDIT_OUT_DIR || path.join(ROOT, 'tmp_223d_verify');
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
    const tx = Number(cam.targetX ?? 0);
    const tz = Number(cam.targetZ ?? 0);
    const dist = Number(cam.distance ?? 0);
    const yaw = Number(cam.yaw ?? 0);
    const cur = `${tx.toFixed(3)},${tz.toFixed(3)},${dist.toFixed(3)},${yaw.toFixed(3)}`;
    if (window.__lastCamSnap223d === cur) {
      window.__lastCamStable223d = (window.__lastCamStable223d || 0) + 1;
    } else {
      window.__lastCamSnap223d = cur;
      window.__lastCamStable223d = 0;
    }
    return window.__lastCamStable223d >= 4;
  }, null, { timeout: 4500 }).catch(() => {});
  await waitFrames(page, 6);
}

async function waitMarchStop(page) {
  await page.waitForFunction(() => {
    const r3d = window.__gzLoop?.renderer?.renderer3d;
    return !r3d || !r3d._unitMarches || r3d._unitMarches.size === 0;
  }, null, { timeout: 12000 });
}

async function waitActionAnimStop(page) {
  await page.waitForFunction(() => {
    const r3d = window.__gzLoop?.renderer?.renderer3d;
    return !r3d || !r3d._unitActionAnims || r3d._unitActionAnims.size === 0;
  }, null, { timeout: 6000 });
}

async function clickCenterBySelector(page, sel, postFrames = 8) {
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
  if (postFrames > 0) await waitFrames(page, postFrames);
}

async function sampleCanvasLumaAndCorners(page) {
  return await page.evaluate(() => {
    const glCanvas = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
    if (!glCanvas) return { meanLuma: 0, pureBlackCornerRatio: 1 };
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
    let cornerTotal = 0;
    let cornerPitchBlack = 0;
    const patches = [
      [0, 0, 44, 30],
      [w - 44, 0, w, 30],
      [0, h - 30, 44, h],
      [w - 44, h - 30, w, h]
    ];
    for (const [x0, y0, x1, y1] of patches) {
      for (let y = y0; y < y1; y++) {
        for (let x = x0; x < x1; x++) {
          cornerTotal++;
          const o = (y * w + x) * 4;
          if (d[o] <= 2 && d[o + 1] <= 2 && d[o + 2] <= 3) cornerPitchBlack++;
        }
      }
    }
    return {
      meanLuma: Number((sum / px).toFixed(2)),
      pureBlackCornerRatio: Number((cornerPitchBlack / Math.max(1, cornerTotal)).toFixed(4))
    };
  });
}

async function measureHoverEyeDrift(page, frames = 14) {
  return await page.evaluate((count) => new Promise((resolve) => {
    const getEye = () => {
      const app = window.__gzLoop;
      const r3d = app?.renderer?.renderer3d;
      if (app?.isSquadCamActive?.() && r3d?._squadCam) {
        const sc = r3d._squadCam;
        return [Number(sc.curEyeX || 0), Number(sc.curEyeY || 0), Number(sc.curEyeZ || 0)];
      }
      const ep = r3d?.camera?.eyePos || [0, 0, 0];
      return [Number(ep[0] || 0), Number(ep[1] || 0), Number(ep[2] || 0)];
    };
    const e0 = getEye();
    let maxDrift = 0;
    let i = 0;
    const step = () => {
      const e = getEye();
      const d = Math.hypot(e[0] - e0[0], e[1] - e0[1], e[2] - e0[2]);
      if (d > maxDrift) maxDrift = d;
      if (++i >= count) {
        resolve(maxDrift < 1e-5 ? 0 : Number(maxDrift.toFixed(6)));
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }), frames);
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

async function auditHudGeometry(page) {
  return await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const weatherLightingToggleExists = Boolean(document.getElementById('hud6a-btn-weather'));
    const trBtns = Array.from(document.querySelectorAll('#hud6a-tr button'));
    const visibleTrIds = trBtns.filter((b) => {
      const cs = getComputedStyle(b);
      const r = b.getBoundingClientRect();
      return cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 4 && r.height > 4;
    }).map((b) => b.id);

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
      vw, vh,
      weatherLightingToggleExists,
      topRightUtilityButtonsVisibleCount: visibleTrIds.length,
      visibleTrIds,
      hudOverlapCount: overlaps.length,
      overlaps,
      offscreenHudElementsCount: offscreen.length,
      offscreen,
      hqButtonsVisibleCount,
      rosterTotalCardsCount,
      rosterHorizontalScrollPx
    };
  });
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
  await waitCameraSettle(page);
}

async function clickMoveTileWithRealMouse(page, uid, targetCost) {
  // Pick a clean HUD-unobstructed reachable move tile with exact cost === targetCost
  const pick = await page.evaluate(({ unitId, costWant }) => {
    const app = window.__gzLoop;
    const s = app.state;
    const r3d = app.renderer.renderer3d;
    const cv = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
    const cr = cv ? cv.getBoundingClientRect() : { left: 0, top: 0, width: 1920, height: 1080 };
    const u = s.units.find((x) => x && x.uid === unitId);
    const moves = (s.highlights?.move || []).filter((m) => Math.abs((Number(m.cost) || 0) - costWant) < 1e-4);
    const hudSels = ['#hud6a-tc', '#hud6a-compass', '#hud6a-cam-dock .hud6a-cam-dock-frame', '#hud6a-tr', '#hud6a-minimap', '#hud6a-unit-card', '#hud6a-orders-group', '#hud6a-hq', '#hud6a-squad-strip', '#hud6a-end-turn'];
    const hudBoxes = hudSels.map((sel) => {
      const el = document.querySelector(sel);
      if (!el || el.classList.contains('hidden')) return null;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden') return null;
      return el.getBoundingClientRect();
    }).filter(Boolean);

    const hitsHud = (sx, sy) => hudBoxes.some((b) => sx >= b.left - 3 && sx <= b.right + 3 && sy >= b.top - 3 && sy <= b.bottom + 3);

    // Prefer tiles closer to screen center and north/forward
    const scored = [];
    for (const m of moves) {
      const p = r3d.projectTileToScreen(s, m.x, m.y, 0.05);
      if (!p || !p.visible) continue;
      const sx = cr.left + p.x;
      const sy = cr.top + p.y;
      if (sx < 24 || sx > window.innerWidth - 24 || sy < 48 || sy > window.innerHeight - 96) continue;
      if (hitsHud(sx, sy)) continue;
      const hitTile = app.renderer.screenToMapTile(s, p.x, p.y);
      const exactHit = Boolean(hitTile && hitTile.x === m.x && hitTile.y === m.y);
      // Prefer ambush-free paths in test so a 3-AP march verification reaches its full target distance
      const enemyNearPath = (m.path || []).some((pt, idx) => idx > 0 && (s.units || []).some(
        (eu) => eu && eu.alive && eu.team !== 'player' && Math.abs(eu.x - pt.x) + Math.abs(eu.y - pt.y) <= 2
      ));
      const manh = Math.abs(m.x - u.x) + Math.abs(m.y - u.y);
      scored.push({
        x: m.x,
        y: m.y,
        cost: m.cost,
        manh,
        sx,
        sy,
        exactHit,
        enemyNearPath,
        centerScore: Math.hypot(sx - window.innerWidth * 0.5, sy - window.innerHeight * 0.45)
          - (exactHit ? 2000 : 0)
          + (enemyNearPath ? 4000 : 0)
          - manh * 40
      });
    }
    scored.sort((a, b) => a.centerScore - b.centerScore);
    return { best: scored[0] || null, totalCostMatches: moves.length };
  }, { unitId: uid, costWant: targetCost });

  if (!pick?.best) {
    throw new Error(`No unobstructed clickable move tile with cost=${targetCost} (matches=${pick?.totalCostMatches}) found for uid=${uid}`);
  }
  const bestPick = pick.best;

  // Hover first so local front-wall cutaway settles if a building stood in front of the tile, then re-project center
  await page.mouse.move(bestPick.sx, bestPick.sy);
  await sleep(160);
  await waitFrames(page, 8);
  const refined = await page.evaluate(({ gx, gy }) => {
    const app = window.__gzLoop;
    const p = app.renderer.renderer3d.projectTileToScreen(app.state, gx, gy, 0.05);
    const cv = document.getElementById('game-canvas-3d') || document.querySelector('canvas');
    const cr = cv ? cv.getBoundingClientRect() : { left: 0, top: 0 };
    return p && p.visible ? { sx: cr.left + p.x, sy: cr.top + p.y } : null;
  }, { gx: bestPick.x, gy: bestPick.y });

  const clickX = refined ? refined.sx : bestPick.sx;
  const clickY = refined ? refined.sy : bestPick.sy;
  await page.mouse.move(clickX, clickY);
  await waitFrames(page, 4);
  await page.mouse.click(clickX, clickY);
  return bestPick;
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

    await page.goto(`${TARGET_URL}${TARGET_URL.includes('?') ? '&' : '?'}cb=${Date.now()}`, { waitUntil: 'networkidle', timeout: 60000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });
    await startBakhmut(page);

    // ═══════════════════════════════════════════════════════════════════════════
    // PART 1: OVERVIEW & SQUADCAM ZOOM AUDIT
    // ═══════════════════════════════════════════════════════════════════════════
    const getOverviewState = () => page.evaluate(() => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      const cam = r3d.camera;
      const zOut = document.getElementById('hud6a-cam-zoom-out');
      const zIn = document.getElementById('hud6a-cam-zoom-in');
      const sel = app.state.units.find((u) => u && u.uid === app.state.selectedUnitId);
      const sp = sel ? r3d.projectTileToScreen(app.state, sel.x, sel.y, 0.35) : null;
      return {
        camMode: app.isSquadCamActive() ? 'squad' : 'overview',
        dist: Number((cam.distance || 0).toFixed(3)),
        goalDist: Number((cam.goalDistance || 0).toFixed(3)),
        yawDeg: Math.round(((cam.yaw || 0) * 180) / Math.PI),
        zoomOutAtLimit: Boolean(zOut?.classList.contains('is-at-limit') && zOut?.getAttribute('aria-disabled') === 'true'),
        zoomInAtLimit: Boolean(zIn?.classList.contains('is-at-limit') && zIn?.getAttribute('aria-disabled') === 'true'),
        selScreenX: sp ? Number(sp.x.toFixed(2)) : null,
        selScreenY: sp ? Number(sp.y.toFixed(2)) : null
      };
    });

    const ovStart = await getOverviewState();
    const distStart = ovStart.dist;
    const zoomOutTrace = [distStart];
    let zoomOutRealSteps = 0;
    for (let k = 0; k < 6; k++) {
      const before = await getOverviewState();
      if (before.zoomOutAtLimit) break;
      await clickCenterBySelector(page, '#hud6a-cam-zoom-out', 4);
      await sleep(240);
      await waitFrames(page, 6);
      const after = await getOverviewState();
      if (after.dist > zoomOutTrace[zoomOutTrace.length - 1] + 0.15) {
        zoomOutRealSteps++;
      }
      zoomOutTrace.push(after.dist);
      if (after.zoomOutAtLimit) break;
    }
    await sleep(280);
    const ovAtMax = await getOverviewState();
    const distOutMax = ovAtMax.dist;

    // Rotate [E] 4 times by 90° at max zoom-out -> check all 4 angles for luma in (18, 92) and 0 black corner void
    const fourAnglesLuma = [];
    for (let r = 0; r < 4; r++) {
      await page.keyboard.press('KeyE');
      await sleep(340);
      await waitCameraSettle(page);
      const lum = await sampleCanvasLumaAndCorners(page);
      const st = await getOverviewState();
      fourAnglesLuma.push({ step: r + 1, yawDeg: st.yawDeg, ...lum });
    }
    const all4AnglesLumaOk = fourAnglesLuma.every((a) => a.meanLuma > 18 && a.meanLuma < 92 && a.pureBlackCornerRatio <= 0.02);

    // Select ШТ-2 (central 5/5 AP infantry squad) so we also verify 3-AP plates on zoomed-in Overview + lateral drift < 25px!
    const rosterIds = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      return cards.map((c) => ({
        id: c.id,
        uid: Number(c.dataset.uid),
        callsign: c.dataset.callsign,
        unitClass: c.dataset.unitClass
      }));
    });
    const sht1Card = rosterIds[0];
    const sht2Card = rosterIds[1];
    const sht3Card = rosterIds[2];

    await clickCenterBySelector(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${sht2Card.uid}"]`, 6);
    await sleep(320);
    await waitCameraSettle(page);
    // Zoom back out to max so we test 6 full clicks of #hud6a-cam-zoom-in (+) from wide view into street courtyard
    for (let k = 0; k < 4; k++) {
      const st = await getOverviewState();
      if (st.zoomOutAtLimit) break;
      await clickCenterBySelector(page, '#hud6a-cam-zoom-out', 4);
      await sleep(200);
    }
    await sleep(280);
    await waitCameraSettle(page);

    const beforeZoomIn6 = await getOverviewState();
    const zoomInTrace = [beforeZoomIn6.dist];
    let zoomInModesAllOverview = beforeZoomIn6.camMode === 'overview';
    for (let k = 0; k < 6; k++) {
      await clickCenterBySelector(page, '#hud6a-cam-zoom-in', 4);
      await sleep(220);
      await waitFrames(page, 4);
      const st = await getOverviewState();
      zoomInTrace.push(st.dist);
      if (st.camMode !== 'overview') zoomInModesAllOverview = false;
    }
    await sleep(300);
    await waitFrames(page, 6);
    const afterZoomIn6 = await getOverviewState();
    zoomInTrace[zoomInTrace.length - 1] = afterZoomIn6.dist;

    let zoomIn6Monotonic = true;
    for (let i = 1; i < zoomInTrace.length; i++) {
      if (!(zoomInTrace[i] < zoomInTrace[i - 1] - 0.08)) {
        zoomIn6Monotonic = false;
      }
    }
    const dockZoomLateralDriftPx = Number(
      Math.abs((afterZoomIn6.selScreenX ?? 960) - (beforeZoomIn6.selScreenX ?? 960)).toFixed(2)
    );

    // Confirm native untouched ШТ-2 (5/5 AP) has 3-AP move plates on zoomed-in Overview
    const nativeSht2PlateCheck = await page.evaluate((u2) => {
      const app = window.__gzLoop;
      const s = app.state;
      const u = s.units.find((x) => x.uid === u2);
      const moves = s.highlights?.move || [];
      let maxCost = 0;
      let maxManh = 0;
      for (const m of moves) {
        if ((m.cost || 0) > maxCost) maxCost = m.cost;
        const d = Math.abs(m.x - u.x) + Math.abs(m.y - u.y);
        if (d > maxManh) maxManh = d;
      }
      const plateVerts = app.renderer.renderer3d.cache?._map?.get?.('terrain:grid')?.count || 0;
      return { ap: u.ap, maxAp: u.maxAp, moveCount: moves.length, maxCost, maxManh, plateVerts };
    }, sht2Card.uid);

    // Screenshot 1: Infantry squad 5/5 AP with 3-AP movement limit on zoomed-in Overview via (+) without SquadCam drop
    await page.screenshot({ path: path.join(OUT_DIR, '223d_gh_live_3ap_plates_and_zoom_in_overview_1080p.png') });

    // Also test LMB hold auto-repeat on #hud6a-cam-zoom-out (pointerdown -> 420ms -> pointerup)
    const zOutBox = await page.evaluate(() => {
      const r = document.getElementById('hud6a-cam-zoom-out').getBoundingClientRect();
      return { x: r.left + r.width * 0.5, y: r.top + r.height * 0.5 };
    });
    const distBeforeHold = (await getOverviewState()).dist;
    await page.mouse.move(zOutBox.x, zOutBox.y);
    await page.mouse.down();
    await sleep(430);
    await page.mouse.up();
    await sleep(300);
    const distAfterHold = (await getOverviewState()).dist;
    const holdZoomAutoRepeatWorks = distAfterHold > distBeforeHold + 1.5;

    // Move cursor to corner under top dock (x = 1380, y = 175), scroll wheel(0, -360) and wheel(0, 360)
    await page.mouse.move(1380, 175);
    await waitFrames(page, 4);
    await page.mouse.wheel(0, -360);
    await sleep(220);
    const afterWheelIn = await getOverviewState();
    const unitInWorkAreaOnWheelIn = Boolean(
      afterWheelIn.camMode === 'overview' &&
      afterWheelIn.selScreenX != null &&
      afterWheelIn.selScreenX >= 1920 * 0.12 && afterWheelIn.selScreenX <= 1920 * 0.88 &&
      afterWheelIn.selScreenY >= 1080 * 0.13 && afterWheelIn.selScreenY <= 1080 * 0.80
    );
    await page.mouse.wheel(0, 360);
    await sleep(350);
    const afterWheelOut = await getOverviewState();
    const unitInWorkAreaAfterWheel = Boolean(
      unitInWorkAreaOnWheelIn &&
      afterWheelOut.camMode === 'overview' &&
      afterWheelOut.selScreenX != null &&
      afterWheelOut.selScreenX >= 1920 * 0.12 && afterWheelOut.selScreenX <= 1920 * 0.88 &&
      afterWheelOut.selScreenY >= 1080 * 0.13 && afterWheelOut.selScreenY <= 1080 * 0.80
    );
    const hoverEyeDrift = await measureHoverEyeDrift(page, 14);

    // Enter SquadCam via [V] (#hud6a-cam-mode-btn) -> test + and – inside SquadCam without mode drop
    await clickCenterBySelector(page, '#hud6a-cam-mode-btn', 8);
    await sleep(520);
    await waitFrames(page, 10);
    const getSquadCamZoomSnap = () => page.evaluate(() => {
      const app = window.__gzLoop;
      const sc = app.renderer.renderer3d._squadCam;
      return {
        camMode: app.isSquadCamActive() ? 'squad' : 'overview',
        backDist: sc ? Number((sc.curBackDist || 0).toFixed(3)) : 0,
        zoomOffset: sc ? Number((sc.zoomOffset || 0).toFixed(3)) : 0
      };
    });
    const sqDefault = await getSquadCamZoomSnap();
    await clickCenterBySelector(page, '#hud6a-cam-zoom-in', 6);
    await clickCenterBySelector(page, '#hud6a-cam-zoom-in', 6);
    await sleep(300);
    const sqZoomedIn = await getSquadCamZoomSnap();
    await clickCenterBySelector(page, '#hud6a-cam-zoom-out', 6);
    await clickCenterBySelector(page, '#hud6a-cam-zoom-out', 6);
    await clickCenterBySelector(page, '#hud6a-cam-zoom-out', 6);
    await clickCenterBySelector(page, '#hud6a-cam-zoom-out', 6);
    // Exercise mouse move on canvas + [E] cardinal step mid-zoom (while sc.zoomTimerMs > 0)
    await page.mouse.move(960, 540, { steps: 3 });
    await page.keyboard.press('KeyE');
    await sleep(340);
    const sqZoomedOut = await getSquadCamZoomSnap();
    const squadCamZoomWorksWithoutModeDrop = Boolean(
      sqDefault.camMode === 'squad' &&
      sqZoomedIn.camMode === 'squad' &&
      sqZoomedOut.camMode === 'squad' &&
      sqZoomedIn.backDist < sqDefault.backDist - 0.25 &&
      sqZoomedOut.backDist > sqDefault.backDist + 0.25
    );

    // ═══════════════════════════════════════════════════════════════════════════
    // PART 2: 3+2 AP INFANTRY & SMART AUTO-SWITCH AUDIT (FRESH TURN 1)
    // ═══════════════════════════════════════════════════════════════════════════
    await startBakhmut(page);

    const freshRoster = await page.evaluate(() => {
      const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      return cards.map((c) => ({
        uid: Number(c.dataset.uid),
        callsign: c.dataset.callsign
      }));
    });
    const uidSht1 = freshRoster[0].uid;
    const uidSht2 = freshRoster[1].uid;
    const uidSht3 = freshRoster[2].uid;

    // 1) Ensure ШТ-1 starts in-supply at full 5/5 AP (matching audit_222b left-flank 5/5 AP baseline) and select via real mouse click
    await page.evaluate((uid) => {
      const app = window.__gzLoop;
      const u = app.state.units.find((x) => x.uid === uid);
      if (u) {
        u.ap = u.maxAp || 5;
        u.inSupply = true;
        u.status = 'combat_ready';
      }
      app._recomputeHighlights();
      app.ui.updateHud(app.state, app.uiState);
    }, uidSht1);
    await clickCenterBySelector(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${uidSht1}"]`, 8);
    await sleep(350);
    await waitCameraSettle(page);

    const sht1StartCheck = await page.evaluate((uid) => {
      const app = window.__gzLoop;
      const s = app.state;
      const u = s.units.find((x) => x.uid === uid);
      const moves = s.highlights?.move || [];
      let maxCost = 0;
      let maxManh = 0;
      for (const m of moves) {
        if ((m.cost || 0) > maxCost) maxCost = m.cost;
        const d = Math.abs(m.x - u.x) + Math.abs(m.y - u.y);
        if (d > maxManh) maxManh = d;
      }
      const plateVerts = app.renderer.renderer3d.cache?._map?.get?.('terrain:grid')?.count || 0;
      return { ap: u.ap, maxAp: u.maxAp, moveCount: moves.length, maxCost, maxManh, plateVerts };
    }, uidSht1);

    // Keep focus until the player explicitly spends the reserve on defense.
    await clickMoveTileWithRealMouse(page, uidSht1, 3);
    await waitMarchStop(page);
    await sleep(400);
    await waitFrames(page, 8);

    const afterSht1Move3 = await page.evaluate(uid => {
      const s = window.__gzLoop.state;
      const u = s.units.find(x => x.uid === uid);
      return s.selectedUnitId === uid && u.ap === 2 && u.moveApSpent === 3 && s.highlights.move.length === 0;
    }, uidSht1);
    await clickCenterBySelector(page, '#hud6a-tact-defend', 6);
    await waitActionAnimStop(page);
    await sleep(400);
    await waitFrames(page, 8);
    const afterSht1Defend = await page.evaluate(({ u1, u2 }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const unit1 = s.units.find((x) => x.uid === u1);
      const unit2 = s.units.find((x) => x.uid === u2);
      const card1 = document.querySelector(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${u1}"]`);
      const plateVerts = app.renderer.renderer3d.cache?._map?.get?.('terrain:grid')?.count || 0;
      return {
        sht1Ap: unit1.ap,
        sht1Exhausted: app.isUnitExhaustedForTurn(unit1),
        sht1CardTurnDone: Boolean(card1?.classList.contains('is-turn-done')),
        selectedUid: s.selectedUnitId,
        switchedToSht2: s.selectedUnitId === u2,
        sht2Ap: unit2.ap,
        sht2PlateVerts: plateVerts
      };
    }, { u1: uidSht1, u2: uidSht2 });

    await waitCameraSettle(page);

    // 2) Move ШТ-2 by 3 tiles (2/5 AP left) -> verify NO premature auto-switch, [4] ОБОРОНА ready
    await clickMoveTileWithRealMouse(page, uidSht2, 3);
    await waitMarchStop(page);
    await sleep(420);
    await waitFrames(page, 8);

    const afterSht2Move3 = await page.evaluate((u2) => {
      const app = window.__gzLoop;
      const s = app.state;
      const unit2 = s.units.find((x) => x.uid === u2);
      const card2 = document.querySelector(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${u2}"]`);
      const defBtn = document.getElementById('hud6a-tact-defend');
      return {
        sht2Ap: unit2.ap,
        sht2Exhausted: app.isUnitExhaustedForTurn(unit2),
        sht2CardTurnDone: Boolean(card2?.classList.contains('is-turn-done')),
        stayedOnSht2: s.selectedUnitId === u2,
        defendReady: Boolean(defBtn && !defBtn.disabled && !defBtn.classList.contains('hidden'))
      };
    }, uidSht2);

    // Click [4] ОБОРОНА (#hud6a-tact-defend) -> wait crouch stop + 400ms -> verify auto-switched to ШТ-3!
    await clickCenterBySelector(page, '#hud6a-tact-defend', 6);
    await waitActionAnimStop(page);
    await sleep(400);
    await waitFrames(page, 8);
    await waitCameraSettle(page);

    const afterSht2Defend = await page.evaluate(({ u2, u3 }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const unit2 = s.units.find((x) => x.uid === u2);
      const unit3 = s.units.find((x) => x.uid === u3);
      const card2 = document.querySelector(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${u2}"]`);
      const plateVerts = app.renderer.renderer3d.cache?._map?.get?.('terrain:grid')?.count || 0;
      return {
        sht2Ap: unit2.ap,
        sht2Entrenched: Boolean(unit2.entrenched),
        sht2Exhausted: app.isUnitExhaustedForTurn(unit2),
        sht2CardTurnDone: Boolean(card2?.classList.contains('is-turn-done')),
        selectedUid: s.selectedUnitId,
        switchedToSht3: s.selectedUnitId === u3,
        sht3Ap: unit3.ap,
        sht3PlateVerts: plateVerts
      };
    }, { u2: uidSht2, u3: uidSht3 });

    // Screenshot 2: Overview after ШТ-1 and ШТ-2 3-AP moves + ОБОРОНА (both .is-turn-done, focus on fresh ШТ-3)
    await page.screenshot({ path: path.join(OUT_DIR, '223d_gh_live_autoswitch_after_3ap_defend_1080p.png') });

    // 3) Manually click done card ШТ-1 in bottom roster + wait 600ms -> stays on ШТ-1; press Tab -> jumps to ШТ-3!
    await clickCenterBySelector(page, `#hud6a-squad-strip .hud6a-sq-tile[data-uid="${uidSht1}"]`, 6);
    await sleep(620);
    await waitFrames(page, 6);
    const manualInspectStaysSelected = await page.evaluate((u1) => window.__gzLoop.state.selectedUnitId === u1, uidSht1);

    await page.keyboard.press('Tab');
    await sleep(220);
    await waitFrames(page, 8);
    const afterTabFromDoneSht1 = await page.evaluate((u3) => ({
      selectedUid: window.__gzLoop.state.selectedUnitId,
      jumpedToNextReadySht3: window.__gzLoop.state.selectedUnitId === u3
    }), uidSht3);

    // ═══════════════════════════════════════════════════════════════════════════
    // PART 3: 1080p & 720p HUD + FPS INVARIANTS + 720p MAX ZOOM-OUT SCREENSHOT
    // ═══════════════════════════════════════════════════════════════════════════
    const geom1080 = await auditHudGeometry(page);
    const p95FrameMs1080 = await measureP95FrameMs(page, 60);
    const luma1080 = await sampleCanvasLumaAndCorners(page);

    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => {
      window.dispatchEvent(new Event('resize'));
      window.__gzLoop?.ui?.updateHud?.(window.__gzLoop.state, window.__gzLoop.uiState);
    });
    await sleep(260);
    await waitFrames(page, 10);

    // Zoom out to upper limit (–) at 1280x720 -> verify .is-at-limit, clean edges, 0 HUD overlaps
    for (let k = 0; k < 6; k++) {
      const st = await getOverviewState();
      if (st.zoomOutAtLimit) break;
      await clickCenterBySelector(page, '#hud6a-cam-zoom-out', 4);
      await sleep(210);
    }
    await sleep(300);
    await waitCameraSettle(page);

    const ov720Max = await getOverviewState();
    const geom720 = await auditHudGeometry(page);
    const luma720 = await sampleCanvasLumaAndCorners(page);
    const p95FrameMs720 = await measureP95FrameMs(page, 60);

    // Screenshot 3: 1280x720 at upper zoom-out limit (–) with .is-at-limit, clean scene edges, and 0 HUD overlaps
    await page.screenshot({ path: path.join(OUT_DIR, '223d_gh_live_overview_720p_max_zoom_out_clean_edges.png') });

    const p95FrameMs = Math.max(p95FrameMs1080, p95FrameMs720);

    const metrics = {
      targetUrl: TARGET_URL,
      distStart,
      distOutMax,
      zoomOutRealSteps,
      zoomOutTrace,
      zoomOutAtLimit1080: ovAtMax.zoomOutAtLimit,
      zoomOutAtLimit720: ov720Max.zoomOutAtLimit,
      camModeAfterZoomOut: ovAtMax.camMode,
      fourAnglesLuma,
      all4AnglesLumaOk,
      zoomInTrace,
      zoomIn6Monotonic,
      zoomInModesAllOverview,
      dockZoomLateralDriftPx,
      holdZoomAutoRepeatWorks,
      unitInWorkAreaAfterWheel,
      hoverEyeDrift,
      squadCamZoom: {
        defaultDist: sqDefault.backDist,
        zoomInDist: sqZoomedIn.backDist,
        zoomOutDist: sqZoomedOut.backDist,
        squadCamZoomWorksWithoutModeDrop
      },
      infantrySplitApAndAutoSwitch: {
        nativeSht2PlateCheck,
        sht1StartAp: sht1StartCheck.ap,
        sht1MaxMoveCost: sht1StartCheck.maxCost,
        sht1MaxMoveManh: sht1StartCheck.maxManh,
        sht1StartPlateVerts: sht1StartCheck.plateVerts,
        afterSht1Move3,
        afterSht1Defend,
        afterSht2Move3,
        afterSht2Defend,
        manualInspectStaysSelected,
        afterTabFromDoneSht1
      },
      overviewMeanLuma1080: luma1080.meanLuma,
      overviewMeanLuma720: luma720.meanLuma,
      pureBlackCornerRatio720: luma720.pureBlackCornerRatio,
      weatherLightingToggleExists: geom1080.weatherLightingToggleExists || geom720.weatherLightingToggleExists,
      topRightUtilityButtonsVisibleCount: geom1080.topRightUtilityButtonsVisibleCount,
      hqButtonsVisibleCount: geom1080.hqButtonsVisibleCount,
      hqButtonsVisibleCount720: geom720.hqButtonsVisibleCount,
      rosterTotalCardsCount: geom1080.rosterTotalCardsCount,
      rosterTotalCardsCount720: geom720.rosterTotalCardsCount,
      rosterHorizontalScrollPx: Math.max(geom1080.rosterHorizontalScrollPx, geom720.rosterHorizontalScrollPx),
      hudOverlapCount1080: geom1080.hudOverlapCount,
      hudOverlapCount720: geom720.hudOverlapCount,
      offscreenHudElementsCount: geom1080.offscreenHudElementsCount + geom720.offscreenHudElementsCount,
      p95FrameMs1080,
      p95FrameMs720,
      p95FrameMs,
      failedRequestsCount: failedRequests.length,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };

    const ok = Boolean(
      metrics.distStart < metrics.distOutMax &&
      metrics.zoomOutRealSteps >= 2 &&
      metrics.zoomOutAtLimit1080 &&
      metrics.zoomOutAtLimit720 &&
      metrics.camModeAfterZoomOut === 'overview' &&
      metrics.all4AnglesLumaOk &&
      metrics.zoomIn6Monotonic &&
      metrics.zoomInModesAllOverview &&
      metrics.dockZoomLateralDriftPx < 25 &&
      metrics.holdZoomAutoRepeatWorks &&
      metrics.unitInWorkAreaAfterWheel &&
      metrics.hoverEyeDrift === 0 &&
      metrics.squadCamZoom.squadCamZoomWorksWithoutModeDrop &&
      metrics.infantrySplitApAndAutoSwitch.nativeSht2PlateCheck.ap === 5 &&
      metrics.infantrySplitApAndAutoSwitch.nativeSht2PlateCheck.maxCost === 3 &&
      metrics.infantrySplitApAndAutoSwitch.nativeSht2PlateCheck.maxManh === 3 &&
      metrics.infantrySplitApAndAutoSwitch.nativeSht2PlateCheck.plateVerts > 0 &&
      metrics.infantrySplitApAndAutoSwitch.sht1StartAp === 5 &&
      metrics.infantrySplitApAndAutoSwitch.sht1MaxMoveCost === 3 &&
      metrics.infantrySplitApAndAutoSwitch.sht1MaxMoveManh === 3 &&
      metrics.infantrySplitApAndAutoSwitch.sht1StartPlateVerts > 0 &&
      metrics.infantrySplitApAndAutoSwitch.afterSht1Move3 &&
      metrics.infantrySplitApAndAutoSwitch.afterSht1Defend.sht1Ap === 0 &&
      metrics.infantrySplitApAndAutoSwitch.afterSht1Defend.sht1CardTurnDone === true &&
      metrics.infantrySplitApAndAutoSwitch.afterSht1Defend.switchedToSht2 === true &&
      metrics.infantrySplitApAndAutoSwitch.afterSht1Defend.sht2Ap === 5 &&
      metrics.infantrySplitApAndAutoSwitch.afterSht1Defend.sht2PlateVerts > 0 &&
      metrics.infantrySplitApAndAutoSwitch.afterSht2Move3.sht2Ap === 2 &&
      metrics.infantrySplitApAndAutoSwitch.afterSht2Move3.stayedOnSht2 === true &&
      metrics.infantrySplitApAndAutoSwitch.afterSht2Move3.defendReady === true &&
      metrics.infantrySplitApAndAutoSwitch.afterSht2Move3.sht2CardTurnDone === false &&
      metrics.infantrySplitApAndAutoSwitch.afterSht2Defend.sht2Ap === 0 &&
      metrics.infantrySplitApAndAutoSwitch.afterSht2Defend.sht2CardTurnDone === true &&
      metrics.infantrySplitApAndAutoSwitch.afterSht2Defend.switchedToSht3 === true &&
      metrics.infantrySplitApAndAutoSwitch.afterSht2Defend.sht3PlateVerts > 0 &&
      metrics.infantrySplitApAndAutoSwitch.manualInspectStaysSelected === true &&
      metrics.infantrySplitApAndAutoSwitch.afterTabFromDoneSht1.jumpedToNextReadySht3 === true &&
      metrics.overviewMeanLuma1080 > 18 && metrics.overviewMeanLuma1080 < 92 &&
      metrics.overviewMeanLuma720 > 18 && metrics.overviewMeanLuma720 < 92 &&
      metrics.pureBlackCornerRatio720 <= 0.02 &&
      metrics.weatherLightingToggleExists === false &&
      metrics.topRightUtilityButtonsVisibleCount === 2 &&
      metrics.hqButtonsVisibleCount === 4 &&
      metrics.hqButtonsVisibleCount720 === 4 &&
      metrics.rosterTotalCardsCount === 13 &&
      metrics.rosterTotalCardsCount720 === 13 &&
      metrics.rosterHorizontalScrollPx === 0 &&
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

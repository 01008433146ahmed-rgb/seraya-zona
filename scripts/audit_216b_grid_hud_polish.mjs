import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const PORT = 8765;
const BASE_URL = `http://127.0.0.1:${PORT}/index.html`;
const ROOT_DIR = path.resolve('.');
const OUT_DIR = path.resolve('tmp_216b_verify');
fs.mkdirSync(OUT_DIR, { recursive: true });

const MIME_MAP = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ico': 'image/x-icon'
};

function probeServer(url) {
  return new Promise((resolve) => {
    const req = http.get(url, { timeout: 1500 }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function startLocalStaticServer(rootDir, port) {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      try {
        const rawUrl = decodeURIComponent((req.url || '/').split('?')[0]);
        const rel = rawUrl === '/' ? '/index.html' : rawUrl;
        const absPath = path.resolve(rootDir, '.' + rel);
        if (!absPath.startsWith(rootDir)) {
          res.writeHead(403);
          res.end('Forbidden');
          return;
        }
        fs.stat(absPath, (err, st) => {
          if (err || !st.isFile()) {
            res.writeHead(404);
            res.end('Not found');
            return;
          }
          const ext = path.extname(absPath).toLowerCase();
          res.writeHead(200, {
            'Content-Type': MIME_MAP[ext] || 'application/octet-stream',
            'Cache-Control': 'no-cache'
          });
          fs.createReadStream(absPath).pipe(res);
        });
      } catch (e) {
        res.writeHead(500);
        res.end(String(e));
      }
    });
    srv.on('error', reject);
    srv.listen(port, '127.0.0.1', () => resolve(srv));
  });
}

async function waitFrames(page, n = 8) {
  await page.evaluate((count) => new Promise((resolve) => {
    let left = count;
    const step = () => {
      if (--left <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), n);
}

async function countScreenRefusalPills(page) {
  return page.evaluate(() => {
    const domIds = ['click-feedback-toast', 'hover-warn-pill', 'mode-banner', 'hud6a-enemy-turn-banner'];
    const domVisible = [];
    for (const id of domIds) {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 4 && r.height > 4) {
        domVisible.push({
          id,
          top: Math.round(r.top),
          bottom: Math.round(r.bottom),
          text: (el.textContent || '').trim().slice(0, 90)
        });
      }
    }
    const loop = window.__gzLoop;
    const rend = loop?.renderer;
    const fts = Array.isArray(rend?.floatingTexts) ? rend.floatingTexts : [];
    const refusalRe = /не\s+дойти|не\s+хватает|занята|вне\s+дальности|вне\s+зоны|нельзя|заблок|нет\s+од|нет\s+бк|out\s+of\s+range|not\s+enough|blocked|occupied|cannot\s+reach/i;
    const canvasFloats = fts
      .filter((ft) => ft && refusalRe.test(String(ft.text || '')))
      .map((ft) => ({ text: ft.text, x: ft.x, y: ft.y }));
    const canvasRefusalPlates = Number(rend?._canvasFloatingRefusalPillsDrawn || 0) + canvasFloats.length;
    return {
      domCount: domVisible.length,
      domPills: domVisible,
      canvasFloatingRefusalPillsDrawn: canvasRefusalPlates,
      canvasFloats,
      totalScreenRefusalPillsDomPlusCanvas: domVisible.length + canvasRefusalPlates
    };
  });
}

async function measureUnitCardInnerOverlaps(page, vw, vh) {
  await page.setViewportSize({ width: vw, height: vh });
  await page.evaluate(() => window.__gzLoop?.renderer?.resize?.());
  await waitFrames(page, 10);
  return page.evaluate(({ vwIn, vhIn }) => {
    const card = document.getElementById('hud6a-unit-card');
    if (!card || card.classList.contains('hidden')) {
      return { viewport: `${vwIn}x${vhIn}`, overlapCount: 999, pairs: ['unit-card-hidden'], itemCount: 0 };
    }
    const selectors = [
      '#hud6a-uc-role',
      '#hud6a-unit-card .hud6a-uc-sep',
      '#hud6a-uc-wpn-name',
      '#hud6a-uc-ap',
      '#hud6a-uc-apbar',
      '#hud6a-uc-status-badge',
      '#hud6a-uc-svg',
      '#hud6a-uc-cost',
      '#hud6a-uc-ammo',
      '#hud6a-uc-stats'
    ];
    const items = [];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el || el.classList.contains('hidden')) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0.5 || r.height <= 0.5) continue;
      items.push({
        sel,
        text: (el.textContent || '').trim().slice(0, 32),
        left: +r.left.toFixed(2),
        top: +r.top.toFixed(2),
        right: +r.right.toFixed(2),
        bottom: +r.bottom.toFixed(2),
        width: +r.width.toFixed(2),
        height: +r.height.toFixed(2)
      });
    }
    const pairs = [];
    for (let i = 0; i < items.length; i++) {
      for (let j = i + 1; j < items.length; j++) {
        const a = items[i];
        const b = items[j];
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 0.5 && oy > 0.5) {
          pairs.push({ a: a.sel, b: b.sel, ox: +ox.toFixed(2), oy: +oy.toFixed(2) });
        }
      }
    }
    // Also check top-level HUD container overlaps at this viewport
    const hudEls = [
      document.getElementById('hud6a-unit-card'),
      document.getElementById('hud6a-orders-group'),
      document.getElementById('hud6a-hq'),
      document.getElementById('hud6a-squad-strip'),
      document.getElementById('hud6a-end-turn')
    ].filter((el) => el && !el.classList.contains('hidden'));
    const hudRects = hudEls.map((el) => el.getBoundingClientRect());
    let hudOverlapCount = 0;
    for (let i = 0; i < hudRects.length; i++) {
      for (let j = i + 1; j < hudRects.length; j++) {
        const a = hudRects[i], b = hudRects[j];
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 2 && oy > 2) hudOverlapCount++;
      }
    }
    return {
      viewport: `${vwIn}x${vhIn}`,
      itemCount: items.length,
      overlapCount: pairs.length,
      pairs,
      hudOverlapCount,
      items
    };
  }, { vwIn: vw, vhIn: vh });
}

async function measureWeaponIconLumasFromPng(page, pngBuffer) {
  const b64 = pngBuffer.toString('base64');
  return page.evaluate(async (dataUrl) => {
    const resp = await fetch(dataUrl);
    const blob = await resp.blob();
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    bmp.close();

    const out = {};
    for (const id of ['hud6a-w-mg', 'hud6a-w-grenade', 'hud6a-w-rpg']) {
      const svg = document.querySelector(`#${id} .hud6a-tile-svg`);
      if (!svg) {
        out[id] = { peakLuma: 0 };
        continue;
      }
      const r = svg.getBoundingClientRect();
      const x0 = Math.max(0, Math.floor(r.left));
      const y0 = Math.max(0, Math.floor(r.top));
      const w = Math.max(1, Math.min(c.width - x0, Math.ceil(r.width)));
      const h = Math.max(1, Math.min(c.height - y0, Math.ceil(r.height)));
      const data = ctx.getImageData(x0, y0, w, h).data;
      let peakLuma = 0;
      for (let i = 0; i < data.length; i += 4) {
        const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
        if (luma > peakLuma) peakLuma = luma;
      }
      out[id] = { peakLuma: +peakLuma.toFixed(1), rect: { x0, y0, w, h } };
    }
    return out;
  }, `data:image/png;base64,${b64}`);
}

async function scanSquadCamCrossBuildingGlitchLines(page, pngBuffer) {
  const b64 = pngBuffer.toString('base64');
  return page.evaluate(async (dataUrl) => {
    const resp = await fetch(dataUrl);
    const blob = await resp.blob();
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    bmp.close();

    // Scan upper/mid facade band (y in 150..500, x in 120..1800) for inverted near-plane white horizontal streaks (>= 220px continuous bright run)
    const xStart = 120;
    const xEnd = Math.min(c.width - 120, 1800);
    const w = xEnd - xStart;
    const yStart = 150;
    const yEnd = 500;
    const h = yEnd - yStart;
    const data = ctx.getImageData(xStart, yStart, w, h).data;
    let glitchRows = 0;
    let maxBrightRunPx = 0;
    for (let py = 0; py < h; py++) {
      let run = 0;
      for (let px = 0; px < w; px++) {
        const i = (py * w + px) * 4;
        const r = data[i], g = data[i + 1], b = data[i + 2];
        const luma = 0.299 * r + 0.587 * g + 0.114 * b;
        const isNeutralBright = luma >= 205 && Math.abs(r - b) <= 34;
        if (isNeutralBright) {
          run++;
          if (run > maxBrightRunPx) maxBrightRunPx = run;
        } else {
          run = 0;
        }
      }
      if (maxBrightRunPx >= 240 && run >= 240) glitchRows++;
    }
    return {
      glitchCount: maxBrightRunPx >= 240 ? Math.max(1, glitchRows) : 0,
      maxBrightRunPx
    };
  }, `data:image/png;base64,${b64}`);
}

async function run() {
  let localServer = null;
  const serverWasUp = await probeServer(BASE_URL);
  if (!serverWasUp) {
    localServer = await startLocalStaticServer(ROOT_DIR, PORT);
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

  const report = {
    ok: false,
    reusedExistingServer: serverWasUp,
    failed: [],
    metrics: {},
    screenshots: {}
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('pageerror', (err) => consoleErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 25000 });
    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'advantage',
        combatDifficulty: 'standard',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
    });
    await page.waitForFunction(() => {
      return document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile').length >= 13 &&
        Boolean(window.__gzLoop?.renderer?.renderer3d?.camera);
    }, { timeout: 25000 });
    await page.evaluate(() => window.__gzLoop?.renderer?.resize?.());
    await waitFrames(page, 16);

    // ── 1) OVERVIEW ON SUPPRESSED ШТ-1: Complete 4-sided cell grid + dimmed 2 ГРАНАТА (0 targets) + clean suppressed unit card ──
    const sht1Setup = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const sht1 = st.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (sht1) {
        sht1.status = 'suppressed';
        sht1.suppressed = true;
        sht1.suppressedTurns = 1;
        sht1.suppressedApPenalty = 3;
      }
      st.turn = 2;
      st.activeTeam = 'player';
      const mod = await import('./src/core/units.js');
      mod.startTeamTurn(st, 'player');
      // Ensure 0 visible enemies within throw range 2 of ШТ-1 for clean 0-target grenade baseline
      for (const eu of st.units) {
        if (!eu || !eu.alive || eu.team === 'player') continue;
        if (sht1 && Math.abs(eu.x - sht1.x) + Math.abs(eu.y - sht1.y) <= 2) {
          eu.spotted = false;
          if (st.fog?.player?.[eu.y]) st.fog.player[eu.y][eu.x] = 1;
        }
      }
      if (sht1) loop.selectUnitById(sht1.uid);
      loop.ui?.hideClickFeedback?.();
      loop.ui?.updateHoverWarning?.(0, 0, '');
      loop._recomputeHighlights();
      loop.renderer.renderer3d._overlaySig = '';
      loop.ui?.invalidateHud6aCache?.();
      loop.ui.updateHud(st, loop.uiState);
      return {
        sht1Uid: sht1?.uid ?? -1,
        sht1Ap: sht1?.ap ?? 0,
        badgeText: (document.getElementById('hud6a-uc-status-badge')?.textContent || '').trim(),
        grenadeNativeDisabled: Boolean(document.getElementById('hud6a-w-grenade')?.disabled),
        grenadeReadyTargets: Number(document.getElementById('hud6a-w-grenade')?.dataset?.readyTargets || 0)
      };
    });
    await page.mouse.move(960, 40);
    await waitFrames(page, 12);

    const shot1Path = path.join(OUT_DIR, '216b_overview_complete_cell_grid_dimmed_grenade_clean_suppressed_card.png');
    const shot1Buf = await page.screenshot({ path: shot1Path });
    report.screenshots.shot1 = shot1Path;

    // 320x130 px 1:1 closeup crop of bottom-left #hud6a-unit-card
    const shot2Path = path.join(OUT_DIR, '216b_unit_card_suppressed_closeup_crop.png');
    await page.screenshot({
      path: shot2Path,
      clip: { x: 0, y: 1080 - 130, width: 320, height: 130 }
    });
    report.screenshots.shot2 = shot2Path;

    const iconLumas = await measureWeaponIconLumasFromPng(page, shot1Buf);
    const sht1GridMetrics = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const tel = r3d._bakhmutMoveCellTelemetry || {};
      return {
        coreReachableMoveTiles: r3d._lastCoreReachableMoveTiles || 0,
        renderedMoveTiles: r3d._lastRenderedMoveTiles || 0,
        renderedInternalMoveEdges: r3d._lastRenderedInternalMoveEdges || 0,
        renderedOuterMoveEdges: r3d._lastRenderedOuterMoveEdges || 0,
        everyCellBoundedOn4Sides: Boolean(tel.everyCellBoundedOn4Sides),
        roofHighlightBleedCount: r3d._roofHighlightBleedCount || 0
      };
    });

    // Test manual click on dimmed `2 ГРАНАТА`: activates amber manual aim, 2nd click deactivates back to dimmed slate
    await page.locator('#hud6a-w-grenade').click();
    await waitFrames(page, 6);
    const grenadeArmedState = await page.evaluate(() => {
      const btn = document.getElementById('hud6a-w-grenade');
      const cs = btn ? getComputedStyle(btn) : null;
      return {
        assaultWeaponMode: window.__gzLoop.uiState.assaultWeaponMode,
        isActiveClass: Boolean(btn?.classList.contains('is-active')),
        isManualAimClass: Boolean(btn?.classList.contains('is-manual-aim')),
        borderTopColor: cs?.borderTopColor || ''
      };
    });
    await page.locator('#hud6a-w-grenade').click();
    await waitFrames(page, 6);
    const grenadeDisarmedState = await page.evaluate(() => {
      const btn = document.getElementById('hud6a-w-grenade');
      return {
        assaultWeaponMode: window.__gzLoop.uiState.assaultWeaponMode,
        isActiveClass: Boolean(btn?.classList.contains('is-active')),
        isNoTargetClass: Boolean(btn?.classList.contains('is-no-target'))
      };
    });

    // Measure pairwise BBox overlap of ALL elements inside #hud6a-unit-card on 1920x1080 and 1280x720
    const unitCard1080 = await measureUnitCardInnerOverlaps(page, 1920, 1080);
    const unitCard720 = await measureUnitCardInnerOverlaps(page, 1280, 720);
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => window.__gzLoop?.renderer?.resize?.());
    await waitFrames(page, 10);

    // ── 2) OVERVIEW ON МН-1: Check complete cell grid at full AP, then 1/3 AP hover + click far northern road -> STRICTLY 1 top pill, 0 Canvas duplicates! ──
    await page.locator('#hud6a-squad-strip .hud6a-sq-tile').filter({ hasText: 'МН-1' }).first().click();
    await waitFrames(page, 10);
    const morGridMetrics = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      return {
        coreReachableMoveTiles: r3d._lastCoreReachableMoveTiles || 0,
        renderedMoveTiles: r3d._lastRenderedMoveTiles || 0,
        renderedInternalMoveEdges: r3d._lastRenderedInternalMoveEdges || 0,
        everyCellBoundedOn4Sides: Boolean(r3d._bakhmutMoveCellTelemetry?.everyCellBoundedOn4Sides)
      };
    });

    const morFarRoadTarget = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const mor = st.units.find((u) => u && u.uid === st.selectedUnitId);
      if (!mor) return null;
      mor.ap = 1;
      st.activeActionMode = 'normal';
      loop.uiState.weaponExplicitUid = null;
      loop.uiState.weaponExplicitSlot = null;
      loop._recomputeHighlights();
      loop.renderer.renderer3d._overlaySig = '';
      loop.ui?.invalidateHud6aCache?.();
      loop.ui.updateHud(st, loop.uiState);
      // Pick empty road/passable tile ~4 tiles north of МН-1
      let bestTx = mor.x;
      let bestTy = Math.max(1, mor.y - 4);
      for (let dy = 4; dy >= 3; dy--) {
        for (const dx of [0, -1, 1, -2, 2]) {
          const cx = mor.x + dx;
          const cy = mor.y - dy;
          if (cy < 1 || cx < 1 || cx >= st.width - 1) continue;
          const tl = st.grid?.[cy]?.[cx];
          const occ = st.units.some((u) => u && u.alive && u.x === cx && u.y === cy);
          if (tl && (tl.type === 'road' || tl.type === 'crater' || tl.type === 'grass') && !occ) {
            bestTx = cx;
            bestTy = cy;
            break;
          }
        }
      }
      const pt = loop.renderer.renderer3d.projectTileToScreen(st, bestTx, bestTy, 0.08);
      return { tx: bestTx, ty: bestTy, sx: pt?.x || 960, sy: pt?.y || 540 };
    });
    await waitFrames(page, 6);
    await page.mouse.move(morFarRoadTarget.sx, morFarRoadTarget.sy, { steps: 6 });
    await waitFrames(page, 6);
    await page.mouse.click(morFarRoadTarget.sx, morFarRoadTarget.sy);
    await waitFrames(page, 8);

    const morRefusalCheck = await countScreenRefusalPills(page);
    const shot3Path = path.join(OUT_DIR, '216b_mortar_hover_far_road_single_top_pill_zero_canvas_duplicate.png');
    await page.screenshot({ path: shot3Path });
    report.screenshots.shot3 = shot3Path;

    // Restore МН-1 AP to 3 for subsequent checks
    await page.evaluate(() => {
      const st = window.__gzLoop.state;
      const mor = st.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
      if (mor) mor.ap = mor.maxAp || 3;
    });

    // ── 3) OVERVIEW ON РЭБ: Complete cell grid + smooth 72-segment circular EW dome clipped against building AABBs ──
    await page.locator('#hud6a-squad-strip .hud6a-sq-tile').filter({ hasText: 'РЭБ' }).first().click();
    await page.evaluate(() => {
      window.__gzLoop.ui?.hideClickFeedback?.();
      window.__gzLoop.ui?.updateHoverWarning?.(0, 0, '');
    });
    await page.mouse.move(960, 40);
    await waitFrames(page, 12);

    const ewNormalMetrics = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      return {
        coreReachableMoveTiles: r3d._lastCoreReachableMoveTiles || 0,
        renderedMoveTiles: r3d._lastRenderedMoveTiles || 0,
        renderedInternalMoveEdges: r3d._lastRenderedInternalMoveEdges || 0,
        everyCellBoundedOn4Sides: Boolean(r3d._bakhmutMoveCellTelemetry?.everyCellBoundedOn4Sides),
        ewDomeSegments: r3d._lastEwDomeSegments || 0,
        ewDomeInsideBuildingSegments: r3d._lastEwDomeInsideBuildingSegments || 0
      };
    });
    const shot4Path = path.join(OUT_DIR, '216b_ew_smooth_circular_dome_no_jagged_wall_stubs.png');
    await page.screenshot({ path: shot4Path });
    report.screenshots.shot4 = shot4Path;

    // ── 4) ПОДВОЗ (hq_resupply) OVER SELECTED РЭБ: 100% isolated from РЭБ, hollow #2DD4BF frame on МН-1 (0 fill), out-of-range northern ally click ──
    const podvozSetup = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const hqBase = st.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
      const mor = st.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
      if (mor) mor.ammo = Math.max(0, (mor.maxAmmo || 3) - 1);
      // Pick a northern player squad and ensure it sits >= 5.5 tiles north of hq_bunker in visible view
      const farAlly = st.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      let savedPos = null;
      if (farAlly && hqBase) {
        savedPos = { uid: farAlly.uid, x: farAlly.x, y: farAlly.y, ammo: farAlly.ammo };
        let bestX = hqBase.x;
        let bestY = Math.max(2, hqBase.y - 6);
        for (let cy = Math.max(2, hqBase.y - 6); cy <= Math.max(2, hqBase.y - 5); cy++) {
          for (let dx = -3; dx <= 3; dx++) {
            const cx = hqBase.x + dx;
            if (cx < 1 || cx >= st.width - 1) continue;
            if (Math.hypot(cx - hqBase.x, cy - hqBase.y) <= 4.6) continue;
            const tl = st.grid?.[cy]?.[cx];
            const occ = st.units.some((u) => u && u.alive && u.uid !== farAlly.uid && u.x === cx && u.y === cy);
            if (tl && (tl.type === 'road' || tl.type === 'grass' || tl.type === 'trench' || tl.type === 'ruins') && !occ) {
              bestX = cx;
              bestY = cy;
              break;
            }
          }
        }
        farAlly.x = bestX;
        farAlly.y = bestY;
        if (st.fog?.player?.[bestY]) st.fog.player[bestY][bestX] = 0;
      }
      loop.ui?.invalidateHud6aCache?.();
      loop.ui.updateHud(st, loop.uiState);
      return { savedPos };
    });
    await waitFrames(page, 6);
    await page.locator('#hud6a-hq-sup').click();
    await waitFrames(page, 10);

    // Click the distant northern ally outside 4 tiles from hq_bunker using real mouse click
    const farAllyScreen = await page.evaluate((uid) => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const u = st.units.find((it) => it && it.uid === uid);
      if (!u) return { sx: 960, sy: 250 };
      const pt = loop.renderer.renderer3d.projectTileToScreen(st, u.x, u.y, 0.5);
      return { sx: pt?.x || 960, sy: pt?.y || 250, x: u.x, y: u.y };
    }, podvozSetup.savedPos?.uid ?? -1);

    await page.mouse.move(farAllyScreen.sx, farAllyScreen.sy, { steps: 5 });
    await waitFrames(page, 4);
    await page.mouse.click(farAllyScreen.sx, farAllyScreen.sy);
    await waitFrames(page, 8);

    const podvozMetrics = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const r3d = loop.renderer.renderer3d;
      const rend = loop.renderer;
      const ewCard = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile')).find((el) => (el.textContent || '').includes('РЭБ'));
      const supBtn = document.getElementById('hud6a-hq-sup');
      const ewCs = ewCard ? getComputedStyle(ewCard) : null;
      const supCs = supBtn ? getComputedStyle(supBtn) : null;
      return {
        activeActionMode: st.activeActionMode,
        hqModeActiveUnitOverlayCount: (r3d._hqModeActiveUnitOverlayCount || 0) + (rend._lastSelRingDrawnInHqMode ? 1 : 0),
        ewDomeSegmentsDuringPodvoz: r3d._lastEwDomeSegments || 0,
        renderedMoveTilesDuringPodvoz: r3d._lastRenderedMoveTiles || 0,
        podvozZonePerimeterEdges: r3d._lastPodvozZonePerimeterEdges || 0,
        podvozTargetInteriorFillAlpha: r3d._podvozTargetInteriorFillAlpha ?? -1,
        ewRosterCardMuted: Boolean(ewCard?.classList.contains('is-hq-muted')),
        ewRosterBorderColor: ewCs?.borderTopColor || '',
        ewRosterIsAmber: (ewCs?.borderTopColor || '') === 'rgb(245, 185, 66)',
        podvozBtnBorderColor: supCs?.borderTopColor || '',
        podvozBtnIsAmber: (supCs?.borderTopColor || '') === 'rgb(245, 185, 66)'
      };
    });
    const podvozRefusalPills = await countScreenRefusalPills(page);

    const shot5Path = path.join(OUT_DIR, '216b_podvoz_isolated_from_ew_hollow_frame_and_out_of_range_click.png');
    await page.screenshot({ path: shot5Path });
    report.screenshots.shot5 = shot5Path;

    // Restore northern ally position & verify clicking a roster card cleanly exits hq_resupply and restores amber roster border
    await page.evaluate((saved) => {
      if (!saved) return;
      const st = window.__gzLoop.state;
      const u = st.units.find((it) => it && it.uid === saved.uid);
      if (u) {
        u.x = saved.x;
        u.y = saved.y;
      }
    }, podvozSetup.savedPos);
    await page.locator('#hud6a-squad-strip .hud6a-sq-tile').filter({ hasText: 'ТНК-1' }).first().click();
    await page.waitForTimeout(260);
    await waitFrames(page, 10);
    const podvozExitState = await page.evaluate(() => {
      const st = window.__gzLoop.state;
      const tnkCard = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile')).find((el) => (el.textContent || '').includes('ТНК-1'));
      const cs = tnkCard ? getComputedStyle(tnkCard) : null;
      const bCol = cs?.borderTopColor || '';
      return {
        activeActionMode: st.activeActionMode,
        tnkSelectedClass: Boolean(tnkCard?.classList.contains('is-selected')),
        tnkMuted: Boolean(tnkCard?.classList.contains('is-hq-muted')),
        tnkBorderColor: bCol,
        tnkBorderAmberRestored: Boolean(tnkCard?.classList.contains('is-selected') && !tnkCard?.classList.contains('is-hq-muted') && /245,\s*185,\s*66/.test(bCol))
      };
    });

    // ── 5) SQUADCAM ON 4/5 AP INFANTRY NEAR HOUSES WITH VISIBLE ENEMY IN RIFLE RANGE (⌖1) IN NORMAL MODE ──
    const sqSetup = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      loop.ui?.hideClickFeedback?.();
      loop.ui?.updateHoverWarning?.(0, 0, '');
      // Pick an assault squad near urban houses and give it 4/5 AP in normal mode (weapon NOT pressed)
      const assUnits = st.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sq = assUnits[1] || assUnits[0];
      sq.ap = 4;
      sq.maxAp = 5;
      sq.acted = false;
      sq.attacked = false;
      st.activeActionMode = 'normal';
      loop.uiState.assaultWeaponMode = 'mg';
      loop.uiState.weaponSelectActive = false;
      loop.uiState.weaponExplicitUid = null;
      loop.uiState.weaponExplicitSlot = null;
      loop.uiState.hoverWeaponPreview = null;
      st.hoverTile = null;

      // Ensure a visible enemy infantry squad stands at rifle range 3 tiles (so ONLY `1 АВТОМАТ` shows `⌖1`, while `2 ГРАНАТА` at range 2 has 0 targets!),
      // AND populate pendingTelegraphs + armorFireLanes in state to prove SquadCam normal mode suppresses 100% of background orange rails!
      const enemy = st.units.find((e) => e && e.alive && e.team !== 'player' && (e.typeId === 'inf' || e.typeId === 'ass'))
        || st.units.find((e) => e && e.alive && e.team !== 'player' && e.typeId !== 'hq_bunker');
      let placedEnemy = null;
      if (enemy && sq) {
        const candidates = [
          [0, -3], [1, -2], [-1, -2], [2, -1], [-2, -1], [0, -2]
        ];
        for (const [dx, dy] of candidates) {
          const ex = sq.x + dx;
          const ey = sq.y + dy;
          if (ey < 1 || ex < 1 || ex >= st.width - 1) continue;
          const tl = st.grid?.[ey]?.[ex];
          const occ = st.units.some((u) => u && u.alive && u.uid !== enemy.uid && u.x === ex && u.y === ey);
          if (tl && (tl.type === 'road' || tl.type === 'grass' || tl.type === 'trench') && !occ) {
            enemy.x = ex;
            enemy.y = ey;
            enemy.spotted = true;
            enemy.ambushMode = false;
            if (enemy.concealedFor) enemy.concealedFor.player = false;
            for (let fy = Math.min(sq.y, ey) - 1; fy <= Math.max(sq.y, ey) + 1; fy++) {
              for (let fx = Math.min(sq.x, ex) - 1; fx <= Math.max(sq.x, ex) + 1; fx++) {
                if (st.fog?.player?.[fy] && fx >= 0 && fx < st.width) st.fog.player[fy][fx] = 0;
              }
            }
            placedEnemy = { uid: enemy.uid, x: ex, y: ey, typeId: enemy.typeId };
            break;
          }
        }
      }
      st.pendingTelegraphs = [
        {
          sourceUid: 999,
          tx: sq.x,
          ty: Math.max(1, sq.y - 2),
          impactTiles: [
            { x: sq.x, y: Math.max(1, sq.y - 2), isCenter: true },
            { x: Math.max(0, sq.x - 1), y: Math.max(1, sq.y - 2), isCenter: false }
          ]
        }
      ];
      st.armorFireLanes = [
        {
          sourceUid: 998,
          fromX: sq.x,
          fromY: Math.max(0, sq.y - 4),
          tiles: [
            { x: sq.x, y: Math.max(1, sq.y - 1) },
            { x: sq.x, y: Math.max(1, sq.y - 2) },
            { x: sq.x, y: Math.max(1, sq.y - 3) }
          ]
        }
      ];

      loop.selectUnitById(sq.uid);
      loop.enterSquadCam(sq.uid, { silent: true, noDiveSfx: true });
      loop._recomputeHighlights();
      loop.renderer.renderer3d._overlaySig = '';
      loop.ui?.invalidateHud6aCache?.();
      loop.ui.updateHud(st, loop.uiState);
      return { sqUid: sq.uid, sqX: sq.x, sqY: sq.y, placedEnemy };
    });
    // Move mouse to neutral HUD top sky so hoverTile is null (normal unhovered SquadCam with enemy in rifle range)
    await page.mouse.move(960, 18);
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.state.hoverTile = null;
      loop.uiState.hoveredEnemy = null;
      loop.uiState.hoverFireLine = null;
      loop.renderer.renderer3d._overlaySig = '';
    });
    await page.waitForTimeout(550);
    await waitFrames(page, 18);

    // Rotate SquadCam across all 4 cardinal directions near brick buildings to stress near-plane clipping on cells behind/under camera eye!
    let maxBehindNearVertsAcrossRotations = 0;
    for (let rot = 0; rot < 4; rot++) {
      await page.evaluate(() => {
        const loop = window.__gzLoop;
        loop.renderer?.renderer3d?.rotateSquadCamCardinal?.(1);
        loop.renderer.renderer3d._overlaySig = '';
      });
      await page.waitForTimeout(140);
      await waitFrames(page, 8);
      const nearV = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._squadCamBehindNearUnclippedVerts || 0);
      if (nearV > maxBehindNearVertsAcrossRotations) maxBehindNearVertsAcrossRotations = nearV;
    }

    const sqCamMetrics = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const r3d = loop.renderer.renderer3d;
      const mgBtn = document.getElementById('hud6a-w-mg');
      const mgTgtEl = document.getElementById('hud6a-w-mg-tgt');
      return {
        inSquadCam: Boolean(loop.isSquadCamActive()),
        activeActionMode: st.activeActionMode,
        rifleReadyTargets: Number(mgBtn?.dataset?.readyTargets || 0),
        rifleTgtBadgeText: (mgTgtEl && !mgTgtEl.classList.contains('hidden')) ? (mgTgtEl.textContent || '').trim() : '',
        coreReachableMoveTiles: (st.highlights?.move || []).length,
        squadCamRenderedMoveTiles: r3d._lastSquadCamRenderedMoveTiles || 0,
        squadCamRenderedInternalMoveEdges: r3d._lastSquadCamRenderedInternalMoveEdges || 0,
        everyCellBoundedOn4Sides: Boolean(r3d._bakhmutMoveCellTelemetry?.everyCellBoundedOn4Sides),
        squadCamBehindNearUnclippedVerts: r3d._squadCamBehindNearUnclippedVerts || 0,
        squadCamNormalOrangeEdgesWithEnemyInRange: r3d._squadCamNormalOrangeEdgesWithEnemyInRange || 0
      };
    });

    const shot6Path = path.join(OUT_DIR, '216b_squadcam_closed_cells_near_clip_zero_orange_rails.png');
    const shot6Buf = await page.screenshot({ path: shot6Path });
    report.screenshots.shot6 = shot6Path;

    const sqGlitchScan = await scanSquadCamCrossBuildingGlitchLines(page, shot6Buf);

    // Switch between 3 neighboring squad cards inside SquadCam and sample every frame for building AABB eye intersection!
    await page.evaluate(() => {
      window.__gzLoop.renderer.renderer3d._squadCamSwitchInsideBuildingFrames = 0;
    });
    const rosterCount = await page.locator('#hud6a-squad-strip .hud6a-sq-tile').count();
    let sampledInsideBldgFrames = 0;
    for (const cardIdx of [0, 1, 2, 3].filter((idx) => idx < rosterCount)) {
      await page.locator('#hud6a-squad-strip .hud6a-sq-tile').nth(cardIdx).click();
      for (let f = 0; f < 8; f++) {
        await waitFrames(page, 2);
        const inBldg = await page.evaluate(() => {
          const loop = window.__gzLoop;
          const r3d = loop.renderer.renderer3d;
          const eye = r3d.camera?.eyePos;
          const hitNow = eye ? r3d._isPointInAnyBuildingAABB(loop.state, eye[0], eye[1], eye[2], 0.0) : false;
          return (r3d._squadCamSwitchInsideBuildingFrames || 0) + (hitNow ? 1 : 0);
        });
        if (inBldg > sampledInsideBldgFrames) sampledInsideBldgFrames = inBldg;
      }
    }

    // Exit SquadCam and verify 0 idle HUD DOM writes & 0 console errors
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.state.pendingTelegraphs = [];
      loop.state.armorFireLanes = [];
      loop.exitSquadCam(true);
      loop.ui?.hideClickFeedback?.();
      loop.ui?.updateHoverWarning?.(0, 0, '');
    });
    await page.waitForTimeout(450);
    await waitFrames(page, 10);

    const idleHudDomWrites = await page.evaluate(async () => {
      let writes = 0;
      const obs = new MutationObserver((m) => { writes += m.length; });
      const hud = document.getElementById('hud-6a');
      if (hud) obs.observe(hud, { attributes: true, childList: true, subtree: true, characterData: true });
      await new Promise((r) => setTimeout(r, 320));
      obs.disconnect();
      return writes;
    });

    report.metrics = {
      node1_overviewGrid: {
        sht1: sht1GridMetrics,
        mor: morGridMetrics,
        ew: {
          coreReachableMoveTiles: ewNormalMetrics.coreReachableMoveTiles,
          renderedMoveTiles: ewNormalMetrics.renderedMoveTiles,
          renderedInternalMoveEdges: ewNormalMetrics.renderedInternalMoveEdges,
          everyCellBoundedOn4Sides: ewNormalMetrics.everyCellBoundedOn4Sides
        }
      },
      node1_squadCam: {
        ...sqCamMetrics,
        maxBehindNearVertsAcrossRotations,
        squadCamCrossBuildingLineGlitchCount: sqGlitchScan.glitchCount,
        squadCamMaxNeutralBrightRunPx: sqGlitchScan.maxBrightRunPx,
        squadCamSwitchInsideBuildingFrames: sampledInsideBldgFrames
      },
      node2_ewAndPodvoz: {
        ewDomeSegments: ewNormalMetrics.ewDomeSegments,
        ewDomeInsideBuildingSegments: ewNormalMetrics.ewDomeInsideBuildingSegments,
        ...podvozMetrics,
        podvozOutOfRangeRefusalPills: podvozRefusalPills,
        podvozExitState
      },
      node3_hudAndRefusals: {
        sht1SuppressedSetup: sht1Setup,
        mgIconPeakLumaZeroTargets: iconLumas['hud6a-w-mg']?.peakLuma ?? 0,
        grenadeIconPeakLumaZeroTargets: iconLumas['hud6a-w-grenade']?.peakLuma ?? 0,
        rpgIconPeakLumaZeroTargets: iconLumas['hud6a-w-rpg']?.peakLuma ?? 0,
        grenadeManualToggleOn: grenadeArmedState,
        grenadeManualToggleOff: grenadeDisarmedState,
        mortarFarRoadRefusal: morRefusalCheck,
        unitCardInnerOverlapCount1080: unitCard1080.overlapCount,
        unitCardInnerOverlapPairs1080: unitCard1080.pairs,
        unitCardInnerOverlapCount720: unitCard720.overlapCount,
        unitCardInnerOverlapPairs720: unitCard720.pairs,
        hudOverlapCount1080: unitCard1080.hudOverlapCount,
        hudOverlapCount720: unitCard720.hudOverlapCount
      },
      roofHighlightBleedCount: sht1GridMetrics.roofHighlightBleedCount,
      idleHudDomWrites,
      consoleErrorsCount: consoleErrors.length,
      consoleErrors
    };

    // ── STRICT ANTI-CHEAT ASSERTIONS ──
    const fail = (msg) => report.failed.push(msg);

    // Node 1 assertions
    if (sht1GridMetrics.renderedInternalMoveEdges <= 0 || !sht1GridMetrics.everyCellBoundedOn4Sides) {
      fail(`Overview ШТ-1 grid incomplete: internal=${sht1GridMetrics.renderedInternalMoveEdges}, 4sided=${sht1GridMetrics.everyCellBoundedOn4Sides}`);
    }
    if (morGridMetrics.renderedInternalMoveEdges <= 0 || !morGridMetrics.everyCellBoundedOn4Sides) {
      fail(`Overview МН-1 grid incomplete: internal=${morGridMetrics.renderedInternalMoveEdges}, 4sided=${morGridMetrics.everyCellBoundedOn4Sides}`);
    }
    if (ewNormalMetrics.renderedInternalMoveEdges <= 0 || !ewNormalMetrics.everyCellBoundedOn4Sides) {
      fail(`Overview РЭБ grid incomplete: internal=${ewNormalMetrics.renderedInternalMoveEdges}, 4sided=${ewNormalMetrics.everyCellBoundedOn4Sides}`);
    }
    if (sqCamMetrics.squadCamRenderedMoveTiles !== sqCamMetrics.coreReachableMoveTiles || sqCamMetrics.squadCamRenderedMoveTiles < 10) {
      fail(`SquadCam move tiles mismatch: rendered=${sqCamMetrics.squadCamRenderedMoveTiles} vs core=${sqCamMetrics.coreReachableMoveTiles}`);
    }
    if (sqCamMetrics.squadCamRenderedInternalMoveEdges <= 0) {
      fail(`SquadCam internal move edges = ${sqCamMetrics.squadCamRenderedInternalMoveEdges}`);
    }
    if (sqCamMetrics.squadCamBehindNearUnclippedVerts !== 0 || maxBehindNearVertsAcrossRotations !== 0) {
      fail(`SquadCam unclipped behind-near verts = ${Math.max(sqCamMetrics.squadCamBehindNearUnclippedVerts, maxBehindNearVertsAcrossRotations)}`);
    }
    if (sqGlitchScan.glitchCount !== 0) {
      fail(`SquadCam cross-building white line glitch count = ${sqGlitchScan.glitchCount} (maxRun=${sqGlitchScan.maxBrightRunPx})`);
    }
    if (sqCamMetrics.rifleReadyTargets < 1) {
      fail(`SquadCam test setup missing visible enemy in rifle range (rifleReadyTargets=${sqCamMetrics.rifleReadyTargets})`);
    }
    if (sqCamMetrics.squadCamNormalOrangeEdgesWithEnemyInRange !== 0) {
      fail(`SquadCam normal orange edges with enemy in range = ${sqCamMetrics.squadCamNormalOrangeEdgesWithEnemyInRange}`);
    }
    if (sampledInsideBldgFrames !== 0) {
      fail(`SquadCam switch inside building frames = ${sampledInsideBldgFrames}`);
    }

    // Node 2 assertions
    if (ewNormalMetrics.ewDomeSegments < 36) {
      fail(`EW circular dome segments = ${ewNormalMetrics.ewDomeSegments} (< 36)`);
    }
    if (podvozMetrics.hqModeActiveUnitOverlayCount !== 0) {
      fail(`hqModeActiveUnitOverlayCount = ${podvozMetrics.hqModeActiveUnitOverlayCount}`);
    }
    if (podvozMetrics.ewRosterIsAmber || !podvozMetrics.ewRosterCardMuted || !podvozMetrics.podvozBtnIsAmber) {
      fail(`Roster/HQ amber isolation failed: ewAmber=${podvozMetrics.ewRosterIsAmber}, podvozAmber=${podvozMetrics.podvozBtnIsAmber}`);
    }
    if (podvozMetrics.podvozTargetInteriorFillAlpha !== 0) {
      fail(`podvozTargetInteriorFillAlpha = ${podvozMetrics.podvozTargetInteriorFillAlpha}`);
    }
    if (podvozRefusalPills.totalScreenRefusalPillsDomPlusCanvas !== 1 || !/вне\s+зоны\s+штаба/i.test(podvozRefusalPills.domPills[0]?.text || '')) {
      fail(`Podvoz out-of-range refusal pill check failed: ${JSON.stringify(podvozRefusalPills)}`);
    }
    if (podvozExitState.activeActionMode !== 'normal' || !podvozExitState.tnkBorderAmberRestored) {
      fail(`Podvoz exit state failed: ${JSON.stringify(podvozExitState)}`);
    }

    // Node 3 assertions
    const gLuma = iconLumas['hud6a-w-grenade']?.peakLuma ?? 0;
    if (gLuma < 75 || gLuma > 122) {
      fail(`grenadeIconPeakLumaZeroTargets = ${gLuma} (expected 75..122)`);
    }
    if (sht1Setup.grenadeNativeDisabled) {
      fail('hud6a-w-grenade has native disabled=true despite ammo > 0 and AP >= 2');
    }
    if (!grenadeArmedState.isActiveClass || grenadeArmedState.assaultWeaponMode !== 'grenade') {
      fail(`Clicking dimmed 2 ГРАНАТА did not arm manual aim: ${JSON.stringify(grenadeArmedState)}`);
    }
    if (grenadeDisarmedState.isActiveClass || grenadeDisarmedState.assaultWeaponMode !== 'mg' || !grenadeDisarmedState.isNoTargetClass) {
      fail(`Second click on 2 ГРАНАТА did not disarm back to dimmed state: ${JSON.stringify(grenadeDisarmedState)}`);
    }
    if (morRefusalCheck.canvasFloatingRefusalPillsDrawn !== 0 || morRefusalCheck.totalScreenRefusalPillsDomPlusCanvas !== 1) {
      fail(`Mortar far-road refusal pill check failed: ${JSON.stringify(morRefusalCheck)}`);
    }
    if (unitCard1080.overlapCount !== 0) {
      fail(`unitCardInnerOverlapCount1080 = ${unitCard1080.overlapCount}: ${JSON.stringify(unitCard1080.pairs)}`);
    }
    if (unitCard720.overlapCount !== 0) {
      fail(`unitCardInnerOverlapCount720 = ${unitCard720.overlapCount}: ${JSON.stringify(unitCard720.pairs)}`);
    }
    if (sht1GridMetrics.roofHighlightBleedCount !== 0) {
      fail(`roofHighlightBleedCount = ${sht1GridMetrics.roofHighlightBleedCount}`);
    }
    if (idleHudDomWrites !== 0) {
      fail(`idleHudDomWrites = ${idleHudDomWrites}`);
    }
    if (unitCard1080.hudOverlapCount !== 0 || unitCard720.hudOverlapCount !== 0) {
      fail(`hudOverlapCount > 0 (1080p=${unitCard1080.hudOverlapCount}, 720p=${unitCard720.hudOverlapCount})`);
    }
    if (consoleErrors.length !== 0) {
      fail(`consoleErrorsCount = ${consoleErrors.length}: ${consoleErrors.join(' | ')}`);
    }

    report.ok = report.failed.length === 0;
  } finally {
    await browser.close();
    if (localServer) {
      await new Promise((r) => localServer.close(() => r()));
    }
  }

  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

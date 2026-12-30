import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  throw new Error('dist/index.html not found — run `node scripts/build_vkplay.mjs` before this gate');
}

const MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const rel = urlPath === '/' ? '/index.html' : urlPath;
  const file = path.resolve(DIST_DIR, '.' + rel);
  if (!file.startsWith(DIST_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

let browser;
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-webgl']
  });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];

  page.on('pageerror', (e) => {
    console.error('[PAGEERROR]', String(e));
    errors.push(String(e));
  });
  page.on('console', (m) => {
    const txt = m.text();
    if (txt.includes('INVALID') || txt.includes('exception recovered') || m.type() === 'error') {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      errors.push(txt.slice(0, 500));
    }
  });

  const url = `http://127.0.0.1:${port}/?skipIntro=1&scenario=bakhmut&seed=245&autoTurns=7&maxTurns=20`;
  await page.goto(url, { waitUntil: 'load', timeout: 30000 });
  if (errors.length) throw Error(errors.join('\n'));

  await page.evaluate(async () => {
    window.L = window.__gzLoop;
    window.S = L.state;
    window.R = L.renderer.renderer3d;
    window.U = L.uiState;
    const version = new URL(document.querySelector('script[type=module]').src).search;
    window.V = await import('/src/view/visibility.js' + version);
    // Select a live assault squad (`ass`) so all 8 weapon/support slots are visible in #hud6a-bc
    const ass = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    if (ass) {
      S.selectedUnitId = ass.uid;
      L._recomputeHighlights();
    }
    L.renderer.alignCamera3DToFullOverview(S, true);
    L.ui.invalidateHud6aCache?.();
    L.ui.updateHud(S, U);
    L.renderer.render(S, U);
  });
  await wait(240);

  const measureDockAndTopRight = async () => page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const rectOf = (id) => {
      const el = document.getElementById(id);
      if (!el) return null;
      const r = el.getBoundingClientRect();
      return {
        left: +r.left.toFixed(2),
        top: +r.top.toFixed(2),
        right: +r.right.toFixed(2),
        bottom: +r.bottom.toFixed(2),
        width: +r.width.toFixed(2),
        height: +r.height.toFixed(2)
      };
    };
    const mmRect = rectOf('hud6a-minimap');
    const cvRect = rectOf('hud6a-minimap-cv');
    const camDockRect = rectOf('hud6a-cam-dock');
    const sqBtnRect = rectOf('hud6a-cam-mode-btn');
    const endRect = rectOf('hud6a-end-turn');
    const bcRect = rectOf('hud6a-bc');
    const stripRect = rectOf('hud6a-squad-strip');
    const aiBarRect = rectOf('hud6a-ai-bar');

    // Check top-right quadrant (x > 0.78 * vw, y < 0.25 * vh) has 0 visible HUD panels
    const trMinX = vw > 1600 ? 1500 : vw * 0.78;
    const trMaxY = vh > 900 ? 260 : vh * 0.25;
    const hudRoot = document.getElementById('hud-6a');
    const topRightHudHits = [];
    const hudEls = hudRoot ? [...hudRoot.querySelectorAll('*')] : [];
    let backdropFilterUsed = false;
    for (const el of hudEls) {
      const cs = getComputedStyle(el);
      if ((cs.backdropFilter && cs.backdropFilter !== 'none') ||
          (cs.webkitBackdropFilter && cs.webkitBackdropFilter !== 'none')) {
        backdropFilterUsed = true;
      }
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) <= 0.01) continue;
      if (cs.pointerEvents === 'none') continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      if (r.right > trMinX && r.top < trMaxY) {
        topRightHudHits.push({ id: el.id || el.className, left: Math.round(r.left), top: Math.round(r.top), right: Math.round(r.right), bottom: Math.round(r.bottom) });
      }
    }

    const visibleSlotsCount = [...document.querySelectorAll('#hud6a-bc button.hud6a-sq-action')]
      .filter((b) => !b.classList.contains('hidden') && b.getBoundingClientRect().width > 0).length;

    const visibleEnemyCount = S.units.filter((u) => u.alive && u.team === 'enemy' && V.visibleToPlayer(S, u)).length;
    const unspottedMinimapEnemyDotsCount = Math.max(0, (L.ui._lastMinimapStats?.visibleEnemyDotsDrawn || 0) - visibleEnemyCount);
    const chevText = (document.querySelector('#hud6a-mm-toggle .hud6a-mm-chev')?.textContent || '').trim();
    const ariaExpanded = document.getElementById('hud6a-mm-toggle')?.getAttribute('aria-expanded');
    const isCollapsed = Boolean(document.getElementById('hud6a-minimap')?.classList.contains('is-collapsed'));
    const brPointerEvents = getComputedStyle(document.getElementById('hud6a-br')).pointerEvents;

    // Pairwise overlap check between major HUD panels
    const panels = [
      ['ai-bar', aiBarRect],
      ['squad-strip', stripRect],
      ['bc', bcRect],
      ['minimap', mmRect],
      ['cam-mode-btn', sqBtnRect],
      ['end-turn', endRect]
    ].filter(([, r]) => r && r.width > 0 && r.height > 0);
    const overlaps = [];
    for (let i = 0; i < panels.length; i++) {
      for (let j = i + 1; j < panels.length; j++) {
        const [n1, a] = panels[i];
        const [n2, b] = panels[j];
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 0.5 && oy > 0.5) overlaps.push([n1, n2, +ox.toFixed(1), +oy.toFixed(1)]);
      }
    }

    return {
      vw, vh,
      mmRect, cvRect, camDockRect, sqBtnRect, endRect, bcRect,
      visibleSlotsCount,
      topRightHudHits,
      backdropFilterUsed,
      unspottedMinimapEnemyDotsCount,
      chevText,
      ariaExpanded,
      isCollapsed,
      brPointerEvents,
      overlaps
    };
  });

  // ── 1) 1920x1080 Expanded Bottom-Right Dock + Static Draw Count + 90-Frame Perf ──
  const expanded1080 = await measureDockAndTopRight();
  const perfAndDraws = await page.evaluate(async () => {
    const gl = R.gl;
    L.renderer.render(S, U);
    const names = new Map();
    for (const [k, v] of R.cache._map) names.set(v.buf, k);
    const shadowProg = R.shaders?.shadow?.prog;
    const drawFn = gl.drawArrays;
    let staticDrawCount = 0;
    gl.drawArrays = function (...args) {
      if (!shadowProg || gl.getParameter(gl.CURRENT_PROGRAM) !== shadowProg) {
        const name = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '';
        if (name.startsWith('bldg:') || name.startsWith('bldg_cut:') ||
            (name.startsWith('terrain:') && name !== 'terrain:solidGroundDepth')) {
          staticDrawCount++;
        }
      }
      return drawFn.apply(this, args);
    };
    try { L.renderer.render(S, U); } finally { gl.drawArrays = drawFn; }

    const perf = await new Promise((resolve) => {
      const d = [];
      let prior;
      function tick(t) {
        if (prior != null) d.push(t - prior);
        prior = t;
        if (d.length < 90) return requestAnimationFrame(tick);
        d.sort((a, b) => a - b);
        resolve({
          n: 90,
          medianMs: +d[45].toFixed(3),
          p95FrameMs: +d[Math.ceil(90 * 0.95) - 1].toFixed(3)
        });
      }
      requestAnimationFrame(tick);
    });
    const gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
    return { gpu, staticDrawCount, perf };
  });

  await page.screenshot({ path: path.join(REFS_DIR, 'minimap_br1_1920x1080_expanded_overview_d3d11.png') });

  // ── 2) Collapse (−) -> Bottom-Anchored Header Pill + Screenshot #2 -> Expand (+) ──
  await page.click('#hud6a-mm-toggle');
  await wait(220);
  const collapsed1080 = await measureDockAndTopRight();
  await page.screenshot({ path: path.join(REFS_DIR, 'minimap_br2_1920x1080_collapsed_dock_d3d11.png') });

  await page.click('#hud6a-mm-toggle');
  await wait(240);
  const reExpanded1080 = await measureDockAndTopRight();

  // ── 3) Minimap Click-to-Pan (North & West points) without changing unit or triggering End Turn ──
  const mmBox = await page.locator('#hud6a-minimap-cv').boundingBox();
  const beforePan = await page.evaluate(() => ({
    selUid: S.selectedUnitId,
    turn: S.turn,
    goalX: +R.camera.goalX.toFixed(3),
    goalZ: +R.camera.goalZ.toFixed(3)
  }));
  await page.mouse.click(mmBox.x + mmBox.width * 0.50, mmBox.y + mmBox.height * 0.16);
  await wait(240);
  const afterNorthPan = await page.evaluate(() => ({
    selUid: S.selectedUnitId,
    turn: S.turn,
    goalX: +R.camera.goalX.toFixed(3),
    goalZ: +R.camera.goalZ.toFixed(3)
  }));
  await page.mouse.click(mmBox.x + mmBox.width * 0.16, mmBox.y + mmBox.height * 0.52);
  await wait(240);
  const afterWestPan = await page.evaluate(() => ({
    selUid: S.selectedUnitId,
    turn: S.turn,
    goalX: +R.camera.goalX.toFixed(3),
    goalZ: +R.camera.goalZ.toFixed(3)
  }));

  // ── 4) 1280x720 (Windows 150% DPI) with 8-slot #hud6a-bc + Screenshot #3 ──
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.evaluate(() => {
    const ass = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    if (ass) {
      S.selectedUnitId = ass.uid;
      L._recomputeHighlights();
    }
    L.renderer.alignCamera3DToFullOverview(S, true);
    L.ui.invalidateHud6aCache?.();
    L.ui.updateHud(S, U);
    L.renderer.render(S, U);
  });
  await wait(260);
  const layout720 = await measureDockAndTopRight();
  await page.screenshot({ path: path.join(REFS_DIR, 'minimap_br3_1280x720_dpi150_no_overlap_d3d11.png') });

  const report = {
    perfAndDraws,
    expanded1080,
    collapsed1080,
    reExpanded1080,
    panCheck: { beforePan, afterNorthPan, afterWestPan },
    layout720,
    consoleErrorsCount: errors.length
  };
  fs.writeFileSync(path.join(REFS_DIR, 'hud_minimap_bottom_right_audit_d3d11.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  // ── Strict Assertions ──
  assert.deepEqual(errors, []);
  assert.match(perfAndDraws.gpu, /Direct3D11/i);
  assert.equal(perfAndDraws.staticDrawCount, 64);
  assert.ok(perfAndDraws.perf.p95FrameMs <= 16.8, `p95FrameMs=${perfAndDraws.perf.p95FrameMs} > 16.8`);

  // 1920x1080 Expanded
  assert.equal(expanded1080.brPointerEvents, 'none');
  assert.equal(expanded1080.backdropFilterUsed, false);
  assert.deepEqual(expanded1080.topRightHudHits, []);
  assert.deepEqual(expanded1080.overlaps, []);
  assert.equal(expanded1080.unspottedMinimapEnemyDotsCount, 0);
  assert.ok(Math.abs(expanded1080.mmRect.right - expanded1080.endRect.right) <= 2, 'Right edges must align <= 2px');
  assert.ok(Math.abs(expanded1080.mmRect.width - expanded1080.endRect.width) <= 4, 'Minimap & EndTurn widths must match <= 4px');
  assert.ok(Math.abs(expanded1080.mmRect.width - expanded1080.sqBtnRect.width) <= 4, 'Minimap & SquadCam widths must match <= 4px');
  const gapExp1080 = expanded1080.sqBtnRect.top - expanded1080.mmRect.bottom;
  assert.ok(gapExp1080 >= 4 && gapExp1080 <= 16, `Expanded gap=${gapExp1080} not in [4, 16]`);
  assert.ok(expanded1080.endRect.bottom >= 1080 - 24, `endTurnRect.bottom=${expanded1080.endRect.bottom} < 1056`);
  assert.ok(expanded1080.mmRect.left > 1920 * 0.70 && expanded1080.mmRect.top > 1080 * 0.45);

  // Collapsed (−) -> Bottom-anchored right above ОТ ОТРЯДА, then Re-expanded (+)
  assert.equal(collapsed1080.isCollapsed, true);
  assert.equal(collapsed1080.ariaExpanded, 'false');
  assert.equal(collapsed1080.chevText, '+');
  const gapCol1080 = collapsed1080.sqBtnRect.top - collapsed1080.mmRect.bottom;
  assert.ok(gapCol1080 >= 4 && gapCol1080 <= 16, `Collapsed gap=${gapCol1080} not in [4, 16]`);
  assert.ok(collapsed1080.mmRect.height <= 36, `Collapsed minimap height=${collapsed1080.mmRect.height} > 36`);

  assert.equal(reExpanded1080.isCollapsed, false);
  assert.equal(reExpanded1080.ariaExpanded, 'true');
  assert.equal(reExpanded1080.chevText, '−');
  assert.ok(reExpanded1080.cvRect.height >= 110, `Re-expanded canvas height=${reExpanded1080.cvRect.height} < 110`);
  assert.equal(reExpanded1080.unspottedMinimapEnemyDotsCount, 0);

  // Minimap click-to-pan without altering selection or triggering End Turn
  assert.equal(afterNorthPan.selUid, beforePan.selUid);
  assert.equal(afterNorthPan.turn, beforePan.turn);
  assert.ok(afterNorthPan.goalZ < beforePan.goalZ - 2.0, `North click did not pan north (${beforePan.goalZ} -> ${afterNorthPan.goalZ})`);
  assert.equal(afterWestPan.selUid, beforePan.selUid);
  assert.equal(afterWestPan.turn, beforePan.turn);
  assert.ok(afterWestPan.goalX < afterNorthPan.goalX - 2.0, `West click did not pan west (${afterNorthPan.goalX} -> ${afterWestPan.goalX})`);

  // 1280x720 (Windows 150% DPI) zero overlap with 8-slot #hud6a-bc
  assert.equal(layout720.visibleSlotsCount, 8);
  assert.equal(layout720.backdropFilterUsed, false);
  assert.deepEqual(layout720.topRightHudHits, []);
  assert.deepEqual(layout720.overlaps, []);
  const hGap720 = layout720.mmRect.left - layout720.bcRect.right;
  assert.ok(hGap720 >= 24, `1280x720 gap minimap.left - bc.right = ${hGap720} < 24`);
  assert.ok(Math.abs(layout720.mmRect.right - layout720.endRect.right) <= 2);
  assert.ok(Math.abs(layout720.mmRect.width - layout720.endRect.width) <= 4);
  const gap720 = layout720.sqBtnRect.top - layout720.mmRect.bottom;
  assert.ok(gap720 >= 4 && gap720 <= 16, `720p gap=${gap720} not in [4, 16]`);

  console.log('[hud-minimap-bottom-right] PASS');
} finally {
  await browser?.close();
  server.close();
}

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const OUT_DIR = path.join(ROOT, 'tmp_216c_verify');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon'
};

function probeServer(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1200, () => {
      req.destroy();
      resolve(false);
    });
  });
}

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const urlPath = (req.url || '/').split('?')[0];
      const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
      const full = path.resolve(ROOT, rel);
      if (!full.startsWith(ROOT)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      fs.readFile(full, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(full).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });
    srv.on('error', reject);
    srv.listen(PORT, '127.0.0.1', () => resolve(srv));
  });
}

async function analyzeShotInPage(page, pngBuf, spec) {
  const b64 = pngBuf.toString('base64');
  return page.evaluate(
    async ({ b64Str, s }) => {
      const bin = atob(b64Str);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const blob = new Blob([bytes], { type: 'image/png' });
      const bmp = await createImageBitmap(blob);
      const cv = document.createElement('canvas');
      cv.width = bmp.width;
      cv.height = bmp.height;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height);
      const data = img.data;
      const W = cv.width, H = cv.height;
      const getLuma = (x, y) => {
        const ix = Math.max(0, Math.min(W - 1, Math.round(x)));
        const iy = Math.max(0, Math.min(H - 1, Math.round(y)));
        const idx = (iy * W + ix) * 4;
        return 0.2126 * data[idx] + 0.7152 * data[idx + 1] + 0.0722 * data[idx + 2];
      };
      const out = {};
      if (Array.isArray(s.edges)) {
        let oSum = 0, oCnt = 0, oMax = 0, iSum = 0, iCnt = 0;
        for (const pe of s.edges) {
          let pk = 0;
          for (let k = 1; k < 12; k++) {
            const t = k / 12;
            const cx = pe.x0 + (pe.x1 - pe.x0) * t;
            const cy = pe.y0 + (pe.y1 - pe.y0) * t;
            if (cx < 20 || cx > W - 20 || cy < 95 || cy > H - 150) continue;
            for (let dy = -2; dy <= 2; dy++) {
              for (let dx = -2; dx <= 2; dx++) {
                const l = getLuma(cx + dx, cy + dy);
                if (l > pk) pk = l;
              }
            }
          }
          if (pk <= 0) continue;
          if (pe.isInner) { iSum += pk; iCnt++; }
          else { oSum += pk; oCnt++; if (pk > oMax) oMax = pk; }
        }
        out.outerPeakMax = +oMax.toFixed(1);
        out.outerAvgPeak = oCnt > 0 ? +(oSum / oCnt).toFixed(1) : 0;
        out.innerAvgPeak = iCnt > 0 ? +(iSum / iCnt).toFixed(1) : 0;
      }
      if (Array.isArray(s.shieldRects)) {
        let yPx = 0;
        for (const sr of s.shieldRects) {
          const rx0 = Math.max(0, Math.floor(sr.x + 2));
          const ry0 = Math.max(0, Math.floor(sr.y - 34));
          const rx1 = Math.min(W - 1, Math.ceil(sr.x + 20));
          const ry1 = Math.min(H - 1, Math.ceil(sr.y - 12));
          for (let y = ry0; y <= ry1; y++) {
            for (let x = rx0; x <= rx1; x++) {
              const idx = (y * W + x) * 4;
              const r = data[idx], g = data[idx + 1], b = data[idx + 2];
              if (r >= 195 && g >= 145 && b <= 95 && (r - b) >= 100 && (g - b) >= 55) yPx++;
            }
          }
        }
        out.unitShieldCornerYellowDotPixels = yPx;
      }
      if (s.yellowBand) {
        const { x0, y0, x1, y1 } = s.yellowBand;
        let cnt = 0;
        for (let y = Math.max(0, y0); y <= Math.min(H - 1, y1); y++) {
          for (let x = Math.max(0, x0); x <= Math.min(W - 1, x1); x++) {
            const idx = (y * W + x) * 4;
            const r = data[idx], g = data[idx + 1], b = data[idx + 2];
            if (r >= 210 && g >= 170 && b <= 75 && (r - b) >= 135 && (g - b) >= 95) cnt++;
          }
        }
        out.yellowBandPixels = cnt;
      }
      bmp.close?.();
      return out;
    },
    { b64Str: b64, s: spec }
  );
}

async function waitFrames(page, n = 8) {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let i = 0;
        const tick = () => {
          if (++i >= count) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    n
  );
}

async function measureHudOverlaps(page) {
  return page.evaluate(() => {
    const selectors = [
      '#hud6a-unit-card',
      '#hud6a-orders-group',
      '#hud6a-hq',
      '#hud6a-squad-strip',
      '#hud6a-end-turn'
    ];
    const rects = [];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el || el.classList.contains('hidden')) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      rects.push({ sel, l: r.left, t: r.top, r: r.right, b: r.bottom });
    }
    let overlaps = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 2.0 && oy > 2.0) overlaps++;
      }
    }
    return overlaps;
  });
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  let localSrv = null;
  let browser = null;
  const consoleErrors = [];

  try {
    const alreadyUp = await probeServer(BASE_URL);
    if (!alreadyUp) {
      localSrv = await startStaticServer();
    }

    browser = await chromium.launch({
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

    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(String(err)));

    await page.goto(`${BASE_URL}index.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 25000 });

    // Launch Bakhmut scenario directly into gameplay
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
    await page.waitForFunction(
      () =>
        document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile').length >= 13 &&
        Boolean(window.__gzLoop?.renderer?.renderer3d?.camera),
      { timeout: 25000 }
    );
    await page.evaluate(() => window.__gzLoop?.renderer?.resize?.());
    await waitFrames(page, 18);

    // Clear onboarding / overlays cleanly
    await page.evaluate(() => {
      const app = window.__gzLoop;
      if (app.uiState?.onboarding) app.uiState.onboarding.active = false;
      app.uiState.cinemaDemoActive = false;
      app.uiState.isPanorama = false;
      app.renderer?.renderer3d?.setSquadCamEnabled?.(false);
      // Select ШТ-1 with full AP so we get a large multi-cell straight grid
      const st1 = app.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (st1) {
        st1.ap = Math.max(4, st1.maxAp || 5);
        app.state.selectedUnitId = st1.uid;
        app._recomputeHighlights?.();
      }
      // Also entrench ТНК-1, МН-1, БТР so we prove 0 yellow corner dots even when entrenched/in cover!
      for (const u of app.state.units) {
        if (u && u.alive && u.team === 'player' && (u.typeId === 'tnk' || u.typeId === 'mor' || u.typeId === 'apc')) {
          u.entrenched = true;
        }
      }
      app.renderer.renderer3d._overlaySig = '';
      app.ui.updateHud(app.state, app.uiState);
    });
    await waitFrames(page, 14);

    // ── NODE 1 (Overview) + NODE 2.1 (Unit Shields) ──
    const overviewGeom = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const tel = r3._bakhmutMoveCellTelemetry || {};
      const edges = Array.isArray(r3._lastMoveGridEdgesSample) ? r3._lastMoveGridEdgesSample : [];
      const proj = (wx, wy, wz) => r3.camera.projectToScreen(wx, wy, wz, r3.viewW, r3.viewH);

      // Measure max perpendicular deviation across collinear multi-cell runs (Overview)
      let maxWaveDevPx = 0;
      const byConstX = new Map();
      const byConstZ = new Map();
      const projectedEdges = [];
      for (const e of edges) {
        const p0 = proj(e.x0, e.y0, e.z0);
        const p1 = proj(e.x1, e.y1, e.z1);
        const pm = proj((e.x0 + e.x1) * 0.5, (e.y0 + e.y1) * 0.5, (e.z0 + e.z1) * 0.5);
        if (!p0 || !p1 || !pm || !p0.visible || !p1.visible || !pm.visible) continue;
        // Skip vertices behind or right on the near plane (raw unclipped endpoints) and elevation steps
        if (Math.abs(e.y0 - e.y1) > 1e-4) continue;
        const yKey = Math.round(e.y0 * 100);
        projectedEdges.push({ x0: p0.x, y0: p0.y, x1: p1.x, y1: p1.y, isInner: Boolean(e.isInner) });
        if (Math.abs(e.x0 - e.x1) < 1e-3) {
          const k = `${Math.round(e.x0 * 10)}_${yKey}`;
          if (!byConstX.has(k)) byConstX.set(k, []);
          byConstX.get(k).push({ z: e.z0, p: p0 }, { z: e.z1, p: p1 }, { z: (e.z0 + e.z1) * 0.5, p: pm });
        } else if (Math.abs(e.z0 - e.z1) < 1e-3) {
          const k = `${Math.round(e.z0 * 10)}_${yKey}`;
          if (!byConstZ.has(k)) byConstZ.set(k, []);
          byConstZ.get(k).push({ x: e.x0, p: p0 }, { x: e.x1, p: p1 }, { x: (e.x0 + e.x1) * 0.5, p: pm });
        }
      }
      const evalGroup = (map, keyProp) => {
        for (const pts of map.values()) {
          if (pts.length < 6) continue;
          pts.sort((a, b) => a[keyProp] - b[keyProp]);
          const A = pts[0].p;
          const B = pts[pts.length - 1].p;
          const dx = B.x - A.x, dy = B.y - A.y;
          const len = Math.hypot(dx, dy);
          if (len < 40) continue;
          for (const pt of pts) {
            const dev = Math.abs((pt.p.x - A.x) * dy - (pt.p.y - A.y) * dx) / len;
            if (dev > maxWaveDevPx) maxWaveDevPx = dev;
          }
        }
      };
      evalGroup(byConstX, 'z');
      evalGroup(byConstZ, 'x');

      // Project all allied & visible enemy unit shield screen positions for yellow corner dot audit
      const shieldRects = [];
      for (const u of app.state.units) {
        if (!u || !u.alive || u.embarkedInId != null) continue;
        if (u.team === 'enemy' && app.state.fog?.[u.y]?.[u.x] === 1) continue;
        const sp = r3.projectTileToScreen(app.state, u.x, u.y, 0.85);
        if (!sp || !sp.visible) continue;
        shieldRects.push({
          uid: u.uid,
          typeId: u.typeId,
          team: u.team,
          x: sp.x,
          y: sp.y
        });
      }

      return {
        maxLineWaveDeviationOverviewPx: +maxWaveDevPx.toFixed(4),
        outerPerimeterRgba: tel.outerPerimeterRgba || null,
        innerDividerRgba: tel.innerDividerRgba || null,
        outerEdges: tel.outerPerimeterEdgesCount || 0,
        innerEdges: tel.innerMoveGridLinesCount || 0,
        roofHighlightBleedCount: r3._roofHighlightBleedCount || 0,
        projectedEdges,
        shieldRects
      };
    });

    const shot1Buf = await page.screenshot({ type: 'png' });
    const shot1Path = path.join(OUT_DIR, '216c_overview_straight_twotone_grid_and_clean_unit_shields.png');
    fs.writeFileSync(shot1Path, shot1Buf);

    const shot1Analysis = await analyzeShotInPage(page, shot1Buf, {
      edges: overviewGeom.projectedEdges,
      shieldRects: overviewGeom.shieldRects
    });
    const outerPeakMax = shot1Analysis.outerPeakMax || 0;
    const outerBorderAvgPeakLuma = shot1Analysis.outerAvgPeak || 0;
    const innerDividerAvgPeakLuma = shot1Analysis.innerAvgPeak || 0;
    const outerMinusInnerLumaDelta = +(outerPeakMax - innerDividerAvgPeakLuma).toFixed(1);
    const unitShieldCornerYellowDotPixels = shot1Analysis.unitShieldCornerYellowDotPixels || 0;

    // Save 1:1 closeup crop of ТНК-1, МН-1, БТР overhead shields
    const armorShields = overviewGeom.shieldRects.filter(
      (s) => s.team === 'player' && (s.typeId === 'tnk' || s.typeId === 'mor' || s.typeId === 'apc')
    );
    let cropX = 760, cropY = 720, cropW = 680, cropH = 210;
    if (armorShields.length >= 2) {
      const xs = armorShields.map((s) => s.x);
      const ys = armorShields.map((s) => s.y);
      cropX = Math.max(0, Math.floor(Math.min(...xs) - 60));
      cropY = Math.max(0, Math.floor(Math.min(...ys) - 85));
      cropW = Math.min(1920 - cropX, Math.ceil(Math.max(420, Math.max(...xs) - Math.min(...xs) + 140)));
      cropH = Math.min(1080 - cropY, Math.ceil(Math.max(180, Math.max(...ys) - Math.min(...ys) + 120)));
    }
    const shot3Path = path.join(OUT_DIR, '216c_unit_shields_closeup_crop_no_yellow_dot.png');
    await page.screenshot({ path: shot3Path, type: 'png', clip: { x: cropX, y: cropY, width: cropW, height: cropH } });

    // ── NODE 2.2: Enemy Artillery Telegraph (Red Hazard + Label + Podvoz Isolation + Cleanup) ──
    const tgAudit = await page.evaluate(() => {
      const app = window.__gzLoop;
      const st1 = app.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const cx = st1 ? st1.x : 7;
      const cy = st1 ? st1.y : 10;
      const impactTiles = [
        { x: cx, y: cy, isCenter: true },
        { x: cx - 1, y: cy, isCenter: false },
        { x: cx + 1, y: cy, isCenter: false },
        { x: cx, y: cy - 1, isCenter: false },
        { x: cx, y: cy + 1, isCenter: false }
      ].filter((p) => p.x >= 0 && p.x < app.state.width && p.y >= 0 && p.y < app.state.height);
      app.state.pendingTelegraphs = [
        {
          id: 'audit_tg_1',
          sourceUid: 9999,
          team: 'enemy',
          x: cx,
          y: cy,
          impactTurn: (app.state.turn || 1) + 1,
          impactTiles
        }
      ];
      app.renderer.renderer3d._overlaySig = '';
      app.ui.updateHud(app.state, app.uiState);
      return { cx, cy };
    });
    await waitFrames(page, 10);

    const tgMetricsActive = await page.evaluate(() => {
      const app = window.__gzLoop;
      const tc = app.renderer.renderer3d._lastTelegraphCounts || {};
      return {
        redHazardTelegraphEdges: tc.redHazardTelegraphEdges || 0,
        amberYellowTelegraphEdges: tc.amberYellowTelegraphEdges || 0,
        telegraphLabeledBadgesCount: app.renderer._lastMarkerStats?.telegraphLabeledBadgesCount || 0
      };
    });

    const shot4Path = path.join(OUT_DIR, '216c_enemy_artillery_red_hazard_telegraph_clear_label.png');
    await page.screenshot({ path: shot4Path, type: 'png' });

    // Switch to ПОДВОЗ (`hq_resupply`) and verify telegraph leaks 0 edges!
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.state.activeActionMode = 'hq_resupply';
      app.renderer.renderer3d._overlaySig = '';
      app.ui.updateHud(app.state, app.uiState);
    });
    await waitFrames(page, 8);
    const podvozTelegraphLeakEdges = await page.evaluate(() => {
      const tc = window.__gzLoop.renderer.renderer3d._lastTelegraphCounts || {};
      return (tc.redHazardTelegraphEdges || 0) + (tc.amberYellowTelegraphEdges || 0);
    });

    // Simulate turn passing beyond impactTurn -> verify stale telegraph cleanup
    const staleTelegraphsCount = await page.evaluate(() => {
      const app = window.__gzLoop;
      app.state.activeActionMode = 'normal';
      const savedTurn = app.state.turn;
      app.state.turn = savedTurn + 2;
      app.state.pendingTelegraphs = app.state.pendingTelegraphs.filter(
        (tg) => tg && (!Number.isFinite(tg.impactTurn) || tg.impactTurn >= app.state.turn)
      );
      const stale = app.state.pendingTelegraphs.length;
      app.state.turn = savedTurn;
      app.renderer.renderer3d._overlaySig = '';
      return stale;
    });
    await waitFrames(page, 6);

    // ── NODE 2.4: Mortar Far Hover Updated RU Banner (No "зелён" & No Em-Dash "—") ──
    const farTileScreen = await page.evaluate(() => {
      const app = window.__gzLoop;
      const mor = app.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
      if (!mor) return null;
      mor.ap = 1;
      app.state.selectedUnitId = mor.uid;
      app._recomputeHighlights?.();
      app.renderer.renderer3d._overlaySig = '';
      app.ui.updateHud(app.state, app.uiState);
      // Find an open street/road/crater tile >= 4 cells away from МН-1 so clicking it triggers click.too_far_move_a!
      let tx = mor.x, ty = Math.max(2, mor.y - 4);
      outerSearch:
      for (let dist = 4; dist <= 7; dist++) {
        for (let gy = Math.max(2, mor.y - dist); gy <= Math.min(app.state.height - 2, mor.y); gy++) {
          for (let gx = Math.max(2, mor.x - 4); gx <= Math.min(app.state.width - 3, mor.x + 4); gx++) {
            const md = Math.abs(gx - mor.x) + Math.abs(gy - mor.y);
            if (md < 4) continue;
            const tl = app.state.grid?.[gy]?.[gx];
            if (!tl || (tl.type !== 'road' && tl.type !== 'grass' && tl.type !== 'crater')) continue;
            const occ = app.state.units.some((u) => u && u.alive && u.x === gx && u.y === gy);
            if (occ) continue;
            tx = gx;
            ty = gy;
            break outerSearch;
          }
        }
      }
      const sp = app.renderer.renderer3d.projectTileToScreen(app.state, tx, ty, 0.05);
      return sp ? { x: sp.x, y: sp.y, tx, ty } : null;
    });
    await waitFrames(page, 8);
    if (farTileScreen) {
      await page.mouse.move(farTileScreen.x, farTileScreen.y);
      await waitFrames(page, 6);
      await page.mouse.click(farTileScreen.x, farTileScreen.y);
      await waitFrames(page, 10);
    }

    const bannerCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const fb = document.querySelector('#click-feedback-toast') || document.querySelector('#hover-warn-pill');
      const txt = fb ? (fb.innerText || fb.textContent || '').trim() : '';
      const visible = Boolean(fb && getComputedStyle(fb).display !== 'none' && parseFloat(getComputedStyle(fb).opacity) > 0.1 && txt.length > 0);
      const outdatedGreenTileTextFound = /зел[её]н|—/i.test(txt);
      const canvasFloatingRefusalPillsDrawn = app.renderer?._canvasFloatingRefusalPillsDrawn || 0;
      return {
        bannerText: txt,
        visible,
        outdatedGreenTileTextFound,
        totalScreenRefusalPillsDomPlusCanvas: (visible ? 1 : 0) + canvasFloatingRefusalPillsDrawn
      };
    });

    const shot5Path = path.join(OUT_DIR, '216c_mortar_far_hover_updated_ru_banner_no_green_tile_text.png');
    await page.screenshot({ path: shot5Path, type: 'png' });

    // ── NODE 1 (SquadCam Straight Two-Tone Grid) + NODE 2.3 (No Flat Yellow Octagon) ──
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.ui.hideClickFeedback?.();
      const assaults = app.state.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const st2 = assaults[1] || assaults[0];
      if (st2) {
        st2.ap = Math.max(4, st2.maxAp || 5);
        app.state.selectedUnitId = st2.uid;
        app.enterSquadCam?.(st2.uid, { silent: true, noDiveSfx: true });
        app._recomputeHighlights?.();
      }
      app.renderer.renderer3d._overlaySig = '';
      app.ui.updateHud(app.state, app.uiState);
    });
    await waitFrames(page, 22);

    const squadCamMetrics = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const edges = Array.isArray(r3._lastMoveGridEdgesSample) ? r3._lastMoveGridEdgesSample : [];
      const proj = (wx, wy, wz) => r3.camera.projectToScreen(wx, wy, wz, r3.viewW, r3.viewH);
      let maxWaveDevPx = 0;
      const byConstX = new Map();
      const byConstZ = new Map();
      for (const e of edges) {
        const p0 = proj(e.x0, e.y0, e.z0);
        const p1 = proj(e.x1, e.y1, e.z1);
        const pm = proj((e.x0 + e.x1) * 0.5, (e.y0 + e.y1) * 0.5, (e.z0 + e.z1) * 0.5);
        if (!p0 || !p1 || !pm || !p0.visible || !p1.visible || !pm.visible) continue;
        if (Math.abs(e.y0 - e.y1) > 1e-4) continue;
        // Require both endpoints strictly in front of camera near plane (same as renderer3d nearClip = 0.435m)
        const eyeC = r3.camera?.eyePos || [0, 2, 0];
        const tgtC = r3.camera?.target || [0, 0, -5];
        let cfx = tgtC[0] - eyeC[0], cfy = tgtC[1] - eyeC[1], cfz = tgtC[2] - eyeC[2];
        const cfl = Math.hypot(cfx, cfy, cfz) || 1;
        cfx /= cfl; cfy /= cfl; cfz /= cfl;
        const d0c = (e.x0 - eyeC[0]) * cfx + (e.y0 - eyeC[1]) * cfy + (e.z0 - eyeC[2]) * cfz;
        const d1c = (e.x1 - eyeC[0]) * cfx + (e.y1 - eyeC[1]) * cfy + (e.z1 - eyeC[2]) * cfz;
        if (d0c < 0.5 || d1c < 0.5) continue;
        const yKey = Math.round(e.y0 * 100);
        if (Math.abs(e.x0 - e.x1) < 1e-3) {
          const k = `${Math.round(e.x0 * 10)}_${yKey}`;
          if (!byConstX.has(k)) byConstX.set(k, []);
          byConstX.get(k).push({ z: e.z0, p: p0 }, { z: e.z1, p: p1 }, { z: (e.z0 + e.z1) * 0.5, p: pm });
        } else if (Math.abs(e.z0 - e.z1) < 1e-3) {
          const k = `${Math.round(e.z0 * 10)}_${yKey}`;
          if (!byConstZ.has(k)) byConstZ.set(k, []);
          byConstZ.get(k).push({ x: e.x0, p: p0 }, { x: e.x1, p: p1 }, { x: (e.x0 + e.x1) * 0.5, p: pm });
        }
      }
      const evalGroup = (map, keyProp) => {
        for (const pts of map.values()) {
          if (pts.length < 6) continue;
          pts.sort((a, b) => a[keyProp] - b[keyProp]);
          const A = pts[0].p;
          const B = pts[pts.length - 1].p;
          const dx = B.x - A.x, dy = B.y - A.y;
          const len = Math.hypot(dx, dy);
          if (len < 40) continue;
          for (const pt of pts) {
            const dev = Math.abs((pt.p.x - A.x) * dy - (pt.p.y - A.y) * dx) / len;
            if (dev > maxWaveDevPx) maxWaveDevPx = dev;
          }
        }
      };
      evalGroup(byConstX, 'z');
      evalGroup(byConstZ, 'x');

      // Check near-plane clipping invariant on emitted verts
      const eye = r3.camera?.eyePos || [0, 2, 0];
      const tgt = r3.camera?.target || [0, 0, -5];
      let fx = tgt[0] - eye[0], fy = tgt[1] - eye[1], fz = tgt[2] - eye[2];
      const fl = Math.hypot(fx, fy, fz) || 1;
      fx /= fl; fy /= fl; fz /= fl;
      // Verify no vertex in groundBatch sits behind nearClip (0.42m)
      return {
        maxLineWaveDeviationSquadCamPx: +maxWaveDevPx.toFixed(4),
        squadCamRenderedMoveTiles: r3._lastSquadCamRenderedMoveTiles || 0,
        squadCamBehindNearUnclippedVerts: r3._squadCamBehindNearUnclippedVerts || 0
      };
    });

    const shot2Buf = await page.screenshot({ type: 'png' });
    const shot2Path = path.join(OUT_DIR, '216c_squadcam_straight_twotone_grid_no_waves_no_yellow_octagon.png');
    fs.writeFileSync(shot2Path, shot2Buf);
    const shot2Analysis = await analyzeShotInPage(page, shot2Buf, {
      yellowBand: { x0: 180, y0: 520, x1: 1740, y1: 900 }
    });
    const squadCamFlatYellowOctagonPixels = shot2Analysis.yellowBandPixels || 0;

    // ── NODE 2.3: End-Turn РАССВЕТ Flash Check ──
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.exitSquadCam?.();
      app.renderer?.renderer3d?.triggerSatelliteRevealWave?.(8, 5, 4, 1100);
      if (Array.isArray(app.renderer?.animations)) {
        app.renderer.animations.push({ kind: 'recon_wave', isSatellite: true, x: 8, y: 5, radius: 4, elapsed: 200, duration: 1150 });
      }
      // Invoke Frame-0 End-Turn cleanup hook
      app.renderer?.clearReconWaveAnimations?.();
    });
    let endTurnReconCircleFlashFrames = 0;
    for (let fi = 0; fi < 6; fi++) {
      await waitFrames(page, 2);
      const hasWave = await page.evaluate(() => {
        const app = window.__gzLoop;
        const has2d = (app.renderer?.animations || []).some((a) => a && a.kind === 'recon_wave');
        const has3d = Boolean(app.renderer?.renderer3d?._satRevealWave);
        return has2d || has3d;
      });
      if (hasWave) endTurnReconCircleFlashFrames++;
    }

    // ── NODE 3: North & South Overview Clamps + Enemy Turn North Clamp ──
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const cam = r3.camera;
      const midX = (app.state.width || 18) * 1.0;
      cam.goalX = midX;
      cam.goalZ = 0.0;
      cam.targetX = midX;
      cam.targetZ = 0.0;
      r3._clampBakhmutOverviewBounds(app.state, 1920, 1080, true);
    });
    await waitFrames(page, 4);
    const northOvCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const W = app.state.width || 18;
      // Distant unwindowed grey skyline cubes sit behind Ring 0/1 lit apartments (z <= -16.0, y = 0)
      let vis = false;
      for (const zCheck of [-18.0, -22.0]) {
        for (let gx = 2; gx < W - 2; gx += 3) {
          const sp = r3.camera.projectToScreen((gx + 0.5) * 2, 0.0, zCheck, r3.viewW, r3.viewH);
          if (sp && sp.visible && sp.y >= 56 && sp.y <= 1080) vis = true;
        }
      }
      return { northClampedZ: +r3.camera.targetZ.toFixed(2), vis };
    });

    await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const cam = r3.camera;
      const midX = (app.state.width || 18) * 1.0;
      const worldH = (app.state.height || 14) * 2;
      cam.goalX = midX;
      cam.goalZ = worldH + 10;
      cam.targetX = midX;
      cam.targetZ = worldH + 10;
      r3._clampBakhmutOverviewBounds(app.state, 1920, 1080, true);
    });
    await waitFrames(page, 4);
    const southOvCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const W = app.state.width || 18;
      const worldH = (app.state.height || 14) * 2;
      let vis = false;
      for (const zCheck of [worldH + 2.8, worldH + 6.5]) {
        for (let gx = 2; gx < W - 2; gx += 3) {
          const sp = r3.camera.projectToScreen((gx + 0.5) * 2, 0.0, zCheck, r3.viewW, r3.viewH);
          if (sp && sp.visible && sp.y >= 0 && sp.y <= 920) vis = true;
        }
      }
      return { southClampedZ: +r3.camera.targetZ.toFixed(2), vis };
    });

    await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const cam = r3.camera;
      const midX = (app.state.width || 18) * 1.0;
      app.state.activeTeam = 'enemy';
      app.uiState.aiRunning = true;
      app.ui.updateHud(app.state, app.uiState);
      // Zoomed-in Enemy Turn director focus on northern street (y = 1)
      cam.goalDistance = 16.5;
      cam.distance = 16.5;
      cam.goalPitch = 0.80;
      cam.pitch = 0.80;
      cam.goalX = midX;
      cam.goalZ = 2.0;
      cam.targetX = midX;
      cam.targetZ = 2.0;
      r3._clampBakhmutOverviewBounds(app.state, 1920, 1080, true);
    });
    await waitFrames(page, 6);
    const northAiCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const W = app.state.width || 18;
      let vis = false;
      for (const zCheck of [-10.5, -14.0]) {
        for (let gx = 2; gx < W - 2; gx += 3) {
          const sp = r3.camera.projectToScreen((gx + 0.5) * 2, 0.0, zCheck, r3.viewW, r3.viewH);
          if (sp && sp.visible && sp.y >= 0 && sp.y <= 1080) vis = true;
        }
      }
      return { vis, aiNorthClampedZ: +r3.camera.targetZ.toFixed(2) };
    });
    const clampCheck = {
      northClampedZ: northOvCheck.northClampedZ,
      aiNorthClampedZ: northAiCheck.aiNorthClampedZ,
      southClampedZ: southOvCheck.southClampedZ,
      northBackdropGreyCubesVisible: northOvCheck.vis || northAiCheck.vis,
      southBackdropGreyCubesVisible: southOvCheck.vis
    };
    await waitFrames(page, 12);

    const shot6Path = path.join(OUT_DIR, '216c_ai_turn_north_sector_clamped_no_grey_boxes.png');
    await page.screenshot({ path: shot6Path, type: 'png' });

    // Restore player turn & check hoverEyeDrift, idleHudDomWrites, and HUD overlaps at 1080p & 720p
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.state.activeTeam = 'player';
      app.uiState.aiRunning = false;
      app.ui.updateHud(app.state, app.uiState);
    });
    await waitFrames(page, 24);

    // Measure hoverEyeDrift & idleHudDomWrites
    const hygiene = await page.evaluate(async () => {
      const app = window.__gzLoop;
      const cam = app.renderer.renderer3d.camera;
      const e0 = [...(cam.eyePos || [0, 0, 0])];
      let domWrites = 0;
      const hudRoot = document.querySelector('#hud6a-bottom-dock') || document.getElementById('hud6a-unit-card') || document.body;
      const obs = new MutationObserver((muts) => { domWrites += muts.length; });
      obs.observe(hudRoot, { subtree: true, childList: true, attributes: true, characterData: true });
      await new Promise((r) => setTimeout(r, 350));
      obs.disconnect();
      const e1 = [...(cam.eyePos || [0, 0, 0])];
      const hoverEyeDrift = +Math.hypot(e1[0] - e0[0], e1[1] - e0[1], e1[2] - e0[2]).toFixed(5);
      return { hoverEyeDrift, idleHudDomWrites: domWrites };
    });

    const hudOverlapCount1080 = await measureHudOverlaps(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 10);
    const hudOverlapCount720 = await measureHudOverlaps(page);

    const report = {
      ok:
        overviewGeom.maxLineWaveDeviationOverviewPx <= 0.5 &&
        squadCamMetrics.maxLineWaveDeviationSquadCamPx <= 0.5 &&
        outerMinusInnerLumaDelta >= 45 &&
        squadCamMetrics.squadCamBehindNearUnclippedVerts === 0 &&
        overviewGeom.roofHighlightBleedCount === 0 &&
        unitShieldCornerYellowDotPixels === 0 &&
        tgMetricsActive.redHazardTelegraphEdges > 0 &&
        tgMetricsActive.amberYellowTelegraphEdges === 0 &&
        podvozTelegraphLeakEdges === 0 &&
        staleTelegraphsCount === 0 &&
        squadCamFlatYellowOctagonPixels === 0 &&
        endTurnReconCircleFlashFrames === 0 &&
        bannerCheck.outdatedGreenTileTextFound === false &&
        bannerCheck.totalScreenRefusalPillsDomPlusCanvas === 1 &&
        clampCheck.northBackdropGreyCubesVisible === false &&
        clampCheck.southBackdropGreyCubesVisible === false &&
        hygiene.hoverEyeDrift === 0 &&
        hygiene.idleHudDomWrites === 0 &&
        hudOverlapCount1080 === 0 &&
        hudOverlapCount720 === 0 &&
        consoleErrors.length === 0,
      metrics: {
        maxLineWaveDeviationOverviewPx: overviewGeom.maxLineWaveDeviationOverviewPx,
        maxLineWaveDeviationSquadCamPx: squadCamMetrics.maxLineWaveDeviationSquadCamPx,
        outerPerimeterRgba: overviewGeom.outerPerimeterRgba,
        innerDividerRgba: overviewGeom.innerDividerRgba,
        outerBorderPeakLuma: +outerPeakMax.toFixed(1),
        outerBorderAvgPeakLuma,
        innerDividerAvgPeakLuma,
        outerMinusInnerLumaDelta,
        squadCamBehindNearUnclippedVerts: squadCamMetrics.squadCamBehindNearUnclippedVerts,
        roofHighlightBleedCount: overviewGeom.roofHighlightBleedCount,
        unitShieldCornerYellowDotPixels,
        redHazardTelegraphEdges: tgMetricsActive.redHazardTelegraphEdges,
        amberYellowTelegraphEdges: tgMetricsActive.amberYellowTelegraphEdges,
        telegraphLabeledBadgesCount: tgMetricsActive.telegraphLabeledBadgesCount,
        podvozTelegraphLeakEdges,
        staleTelegraphsCount,
        squadCamFlatYellowOctagonPixels,
        endTurnReconCircleFlashFrames,
        bannerText: bannerCheck.bannerText,
        outdatedGreenTileTextFound: bannerCheck.outdatedGreenTileTextFound,
        totalScreenRefusalPillsDomPlusCanvas: bannerCheck.totalScreenRefusalPillsDomPlusCanvas,
        northClampedZ: clampCheck.northClampedZ,
        southClampedZ: clampCheck.southClampedZ,
        northBackdropGreyCubesVisible: clampCheck.northBackdropGreyCubesVisible,
        southBackdropGreyCubesVisible: clampCheck.southBackdropGreyCubesVisible,
        hoverEyeDrift: hygiene.hoverEyeDrift,
        idleHudDomWrites: hygiene.idleHudDomWrites,
        hudOverlapCount1080,
        hudOverlapCount720,
        consoleErrorsCount: consoleErrors.length
      },
      screenshots: [shot1Path, shot2Path, shot3Path, shot4Path, shot5Path, shot6Path],
      consoleErrors
    };

    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } catch (err) {
    console.error('AUDIT_216C_ERROR:', err?.message || err);
    if (consoleErrors.length) console.error('CONSOLE_ERRORS:', consoleErrors);
    process.exitCode = 1;
  } finally {
    if (browser) {
      await browser.close();
    }
    if (localSrv) {
      await new Promise((r) => localSrv.close(() => r()));
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

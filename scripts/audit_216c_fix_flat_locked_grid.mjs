import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const OUT_DIR = path.join(ROOT, 'tmp_216c_fix_verify');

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

async function countYellowCornerPixelsInShot(page, pngBuf, shieldRects) {
  const b64 = pngBuf.toString('base64');
  return page.evaluate(
    async ({ b64Str, rects }) => {
      const bin = atob(b64Str);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width;
      cv.height = bmp.height;
      const ctx = cv.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(bmp, 0, 0);
      const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
      const W = cv.width, H = cv.height;
      let yPx = 0;
      for (const sr of rects) {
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
      bmp.close?.();
      return yPx;
    },
    { b64Str: b64, rects: shieldRects }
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
    if (!alreadyUp) localSrv = await startStaticServer();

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

    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(String(err)));

    await page.goto(`${BASE_URL}index.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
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
    await page.waitForFunction(
      () =>
        document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile').length >= 13 &&
        Boolean(window.__gzLoop?.renderer?.renderer3d?.camera),
      { timeout: 25000 }
    );
    await page.evaluate(() => window.__gzLoop?.renderer?.resize?.());
    await waitFrames(page, 18);

    // ── 1) OVERVIEW ON ШТ-1: Flat Y_GRID_FLAT, multi-tile white+grey collinearity, T-junctions, no skewed trapezoid ──
    await page.evaluate(() => {
      const app = window.__gzLoop;
      if (app.uiState?.onboarding) app.uiState.onboarding.active = false;
      app.uiState.cinemaDemoActive = false;
      app.uiState.isPanorama = false;
      app.state.hoverTile = null;
      app.renderer?.renderer3d?.setSquadCamEnabled?.(false);
      const st1 = app.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (st1) {
        st1.ap = Math.max(5, st1.maxAp || 5);
        app.state.selectedUnitId = st1.uid;
        app._recomputeHighlights?.();
      }
      // Entrench vehicles to verify 0 yellow shield corner dots lock still holds
      for (const u of app.state.units) {
        if (u && u.alive && u.team === 'player' && (u.typeId === 'tnk' || u.typeId === 'mor' || u.typeId === 'apc')) {
          u.entrenched = true;
        }
      }
      app.renderer.renderer3d._overlaySig = '';
      app.ui.updateHud(app.state, app.uiState);
    });
    await waitFrames(page, 14);

    const ovGridAudit = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const verts = r3._lastMoveGridVertsSnapshot;
      const edges = Array.isArray(r3._lastMoveGridEdgesSample) ? r3._lastMoveGridEdgesSample : [];
      const STRIDE = 11;

      // 1) Check ALL VBO vertex Y coordinates across the entire movement grid
      let minY = Infinity, maxY = -Infinity, vertCount = 0;
      if (verts && verts.length >= STRIDE) {
        vertCount = Math.floor(verts.length / STRIDE);
        for (let i = 0; i < vertCount; i++) {
          const y = verts[i * STRIDE + 1];
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      const gridVertexYMaxMinusMin = vertCount > 0 ? +(maxY - minY).toFixed(7) : -1;

      // 2) Multi-tile (>= 4 cells) white + grey collinearity error in screen space
      const projWithMat = (mat, wx, wy, wz) => {
        const cx = mat[0] * wx + mat[4] * wy + mat[8] * wz + mat[12];
        const cy = mat[1] * wx + mat[5] * wy + mat[9] * wz + mat[13];
        const cw = mat[3] * wx + mat[7] * wy + mat[11] * wz + mat[15];
        if (cw <= 1e-4) return null;
        return {
          x: (cx / cw * 0.5 + 0.5) * r3.viewW,
          y: (0.5 - cy / cw * 0.5) * r3.viewH
        };
      };
      const vpStd = r3.camera.vpMat;
      const vpBias = r3._getOvGroundVpMat(false);

      // Verify GPU projMat[14] Z-bias shifts screen (x,y) by 0.00000 px!
      let gpuZBiasScreenShiftPx = 0;
      const byX = new Map();
      const byZ = new Map();
      for (const e of edges) {
        for (const [px, pz] of [[e.x0, e.z0], [e.x1, e.z1]]) {
          const s0 = projWithMat(vpStd, px, e.y0, pz);
          const s1 = projWithMat(vpBias, px, e.y0, pz);
          if (s0 && s1) {
            const d = Math.hypot(s1.x - s0.x, s1.y - s0.y);
            if (d > gpuZBiasScreenShiftPx) gpuZBiasScreenShiftPx = d;
          }
        }
        if (Math.abs(e.x0 - e.x1) < 1e-4) {
          const k = Math.round(e.x0 * 100);
          if (!byX.has(k)) byX.set(k, []);
          byX.get(k).push(e);
        } else if (Math.abs(e.z0 - e.z1) < 1e-4) {
          const k = Math.round(e.z0 * 100);
          if (!byZ.has(k)) byZ.set(k, []);
          byZ.get(k).push(e);
        }
      }

      let multiTileWhiteGreyCollinearityMaxErrPx = 0;
      let mixedMultiTileLinesTested = 0;
      const evalMixedRuns = (map, axis) => {
        for (const list of map.values()) {
          let hasWhite = false, hasGrey = false;
          const pts = [];
          for (const e of list) {
            if (e.isInner) hasGrey = true;
            else hasWhite = true;
            const c0 = axis === 'z' ? e.z0 : e.x0;
            const c1 = axis === 'z' ? e.z1 : e.x1;
            const p0 = projWithMat(vpBias, e.x0, e.y0, e.z0);
            const p1 = projWithMat(vpBias, e.x1, e.y1, e.z1);
            if (p0) pts.push({ c: c0, p: p0 });
            if (p1) pts.push({ c: c1, p: p1 });
          }
          if (!hasWhite || !hasGrey || pts.length < 8) continue;
          pts.sort((a, b) => a.c - b.c);
          const spanM = pts[pts.length - 1].c - pts[0].c;
          if (spanM < 7.5) continue; // strictly >= 4 cells (8m)
          mixedMultiTileLinesTested++;
          const A = pts[0].p;
          const B = pts[pts.length - 1].p;
          const dx = B.x - A.x, dy = B.y - A.y;
          const len = Math.hypot(dx, dy);
          if (len < 40) continue;
          for (const pt of pts) {
            const err = Math.abs((pt.p.x - A.x) * dy - (pt.p.y - A.y) * dx) / len;
            if (err > multiTileWhiteGreyCollinearityMaxErrPx) multiTileWhiteGreyCollinearityMaxErrPx = err;
          }
        }
      };
      evalMixedRuns(byX, 'z');
      evalMixedRuns(byZ, 'x');

      // 3) T-junction 3D gap: every grey internal edge endpoint that lies on a white outer edge line
      const outerEdges = edges.filter((e) => !e.isInner);
      const innerEdges = edges.filter((e) => e.isInner);
      let tJunctionCount = 0;
      let tJunctionMax3dGapM = 0;
      const ptToSeg3d = (px, py, pz, e) => {
        const dx = e.x1 - e.x0, dy = e.y1 - e.y0, dz = e.z1 - e.z0;
        const l2 = dx * dx + dy * dy + dz * dz;
        let t = l2 > 1e-8 ? ((px - e.x0) * dx + (py - e.y0) * dy + (pz - e.z0) * dz) / l2 : 0;
        t = Math.max(0, Math.min(1, t));
        return Math.hypot(px - (e.x0 + dx * t), py - (e.y0 + dy * t), pz - (e.z0 + dz * t));
      };
      for (const ie of innerEdges) {
        for (const [px, py, pz] of [[ie.x0, ie.y0, ie.z0], [ie.x1, ie.y1, ie.z1]]) {
          let best = Infinity;
          for (const oe of outerEdges) {
            const d = ptToSeg3d(px, py, pz, oe);
            if (d < best) best = d;
          }
          if (best < 0.25) {
            tJunctionCount++;
            if (best > tJunctionMax3dGapM) tJunctionMax3dGapM = best;
          }
        }
      }

      // Collect shield positions for yellow dot scan & railway junction crop
      const shieldRects = [];
      for (const u of app.state.units) {
        if (!u || !u.alive || u.embarkedInId != null) continue;
        if (u.team === 'enemy' && app.state.fog?.[u.y]?.[u.x] === 1) continue;
        const sp = r3.projectTileToScreen(app.state, u.x, u.y, 0.85);
        if (sp && sp.visible) shieldRects.push({ uid: u.uid, typeId: u.typeId, team: u.team, x: sp.x, y: sp.y });
      }

      return {
        vertCount,
        minY: +minY.toFixed(6),
        maxY: +maxY.toFixed(6),
        gridVertexYMaxMinusMin,
        gpuZBiasScreenShiftPx: +gpuZBiasScreenShiftPx.toFixed(6),
        mixedMultiTileLinesTested,
        multiTileWhiteGreyCollinearityMaxErrPx: +multiTileWhiteGreyCollinearityMaxErrPx.toFixed(5),
        tJunctionCount,
        tJunctionMax3dGapM: +tJunctionMax3dGapM.toFixed(7),
        rebuildCountBeforePan: r3._lastMoveGridRebuildCount || 0,
        roofHighlightBleedCount: r3._roofHighlightBleedCount || 0,
        selectedTileSkewedTrapezoidRemoved: vertCount > 0 && gridVertexYMaxMinusMin < 1e-5,
        shieldRects
      };
    });

    const shot1Path = path.join(OUT_DIR, '216c_fix_overview_sht1_flat_locked_grid_no_trapezoid.png');
    const shot1Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot1Path, shot1Buf);
    const unitShieldCornerYellowDotPixels = await countYellowCornerPixelsInShot(page, shot1Buf, ovGridAudit.shieldRects);

    // 1:1 960x260 crop of railway junction (БТР – БПЛА – ТНК-1)
    const railUnits = ovGridAudit.shieldRects.filter(
      (s) => s.team === 'player' && (s.typeId === 'apc' || s.typeId === 'tnk' || s.typeId === 'fpv' || s.typeId === 'mor')
    );
    let rCropX = 240, rCropY = 690;
    if (railUnits.length >= 2) {
      const xs = railUnits.map((u) => u.x);
      const ys = railUnits.map((u) => u.y);
      rCropX = Math.max(0, Math.min(1920 - 960, Math.floor(Math.min(...xs) - 70)));
      rCropY = Math.max(0, Math.min(1080 - 260, Math.floor(Math.min(...ys) - 70)));
    }
    const shot2Path = path.join(OUT_DIR, '216c_fix_railway_junction_closeup_crop_zero_step.png');
    await page.screenshot({ path: shot2Path, type: 'png', clip: { x: rCropX, y: rCropY, width: 960, height: 260 } });

    // Also verify gridVertexYMaxMinusMin on ТНК-1, БТР, МН-1
    const otherUnitsYSpread = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      let worstSpread = 0;
      for (const tid of ['tnk', 'apc', 'mor']) {
        const u = app.state.units.find((x) => x && x.alive && x.team === 'player' && x.typeId === tid);
        if (!u) continue;
        u.ap = Math.max(3, u.maxAp || 4);
        app.state.selectedUnitId = u.uid;
        app._recomputeHighlights?.();
        r3._ensureOverlayBuffer(app.state, app.uiState);
        const verts = r3._lastMoveGridVertsSnapshot;
        if (verts && verts.length >= 11) {
          let mn = Infinity, mx = -Infinity;
          for (let i = 0; i < Math.floor(verts.length / 11); i++) {
            const y = verts[i * 11 + 1];
            if (y < mn) mn = y;
            if (y > mx) mx = y;
          }
          if (mx - mn > worstSpread) worstSpread = mx - mn;
        }
      }
      // Restore ШТ-1 for pan independence check
      const st1 = app.state.units.find((x) => x && x.alive && x.team === 'player' && x.typeId === 'ass');
      if (st1) {
        st1.ap = Math.max(5, st1.maxAp || 5);
        app.state.selectedUnitId = st1.uid;
        app._recomputeHighlights?.();
      }
      return +worstSpread.toFixed(7);
    });
    await waitFrames(page, 6);

    // ── 2) VBO CAMERA INDEPENDENCE & ZERO DRIFT ON 6m OVERVIEW PAN ──
    const panBefore = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      return {
        rebuildCount: r3._lastMoveGridRebuildCount || 0,
        snapLen: r3._lastMoveGridVertsSnapshot?.length || 0,
        snapSum: r3._lastMoveGridVertsSnapshot ? Array.from(r3._lastMoveGridVertsSnapshot.slice(0, 88)).reduce((a, b) => a + b, 0) : 0
      };
    });
    await page.evaluate(() => {
      const cam = window.__gzLoop.renderer.renderer3d.camera;
      cam.goalX += 6.0;
      cam.targetX += 6.0;
      cam.goalZ -= 3.0;
      cam.targetZ -= 3.0;
    });
    await waitFrames(page, 6);
    const panAfter = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      const vpStd = r3.camera.vpMat;
      const vpBias = r3._getOvGroundVpMat(false);
      const edges = Array.isArray(r3._lastMoveGridEdgesSample) ? r3._lastMoveGridEdgesSample : [];
      const proj = (mat, wx, wy, wz) => {
        const cx = mat[0] * wx + mat[4] * wy + mat[8] * wz + mat[12];
        const cy = mat[1] * wx + mat[5] * wy + mat[9] * wz + mat[13];
        const cw = mat[3] * wx + mat[7] * wy + mat[11] * wz + mat[15];
        if (cw <= 1e-4) return null;
        return { x: (cx / cw * 0.5 + 0.5) * r3.viewW, y: (0.5 - cy / cw * 0.5) * r3.viewH };
      };
      let maxDrift = 0;
      for (const e of edges) {
        const a = proj(vpStd, e.x0, 0.035, e.z0);
        const b = proj(vpBias, e.x0, e.y0, e.z0);
        if (a && b) {
          const d = Math.hypot(b.x - a.x, b.y - a.y);
          if (d > maxDrift) maxDrift = d;
        }
      }
      return {
        rebuildCount: r3._lastMoveGridRebuildCount || 0,
        snapLen: r3._lastMoveGridVertsSnapshot?.length || 0,
        snapSum: r3._lastMoveGridVertsSnapshot ? Array.from(r3._lastMoveGridVertsSnapshot.slice(0, 88)).reduce((a, b) => a + b, 0) : 0,
        cameraPanGridDriftPx: +maxDrift.toFixed(6)
      };
    });
    const vboRebuiltOnCameraPan = panAfter.rebuildCount !== panBefore.rebuildCount || panAfter.snapLen !== panBefore.snapLen || Math.abs(panAfter.snapSum - panBefore.snapSum) > 1e-5;

    // ── 3) SQUADCAM ON ШТ-2: Wet street + rubble mound right side + 360° 12-angle rotation without VBO rebuild! ──
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.state.hoverTile = null;
      const assaults = app.state.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const st2 = assaults[1] || assaults[0];
      if (st2) {
        st2.ap = Math.max(5, st2.maxAp || 5);
        app.state.selectedUnitId = st2.uid;
        app.enterSquadCam?.(st2.uid, { silent: true, noDiveSfx: true });
        app._recomputeHighlights?.();
      }
      app.renderer.renderer3d._overlaySig = '';
      app.ui.updateHud(app.state, app.uiState);
    });
    await waitFrames(page, 20);

    const shot3Path = path.join(OUT_DIR, '216c_fix_squadcam_wet_street_and_rubble_clean_occlusion.png');
    await page.screenshot({ path: shot3Path, type: 'png' });

    const sqStartRebuild = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      const verts = r3._lastMoveGridVertsSnapshot;
      let mn = Infinity, mx = -Infinity;
      if (verts && verts.length >= 11) {
        for (let i = 0; i < Math.floor(verts.length / 11); i++) {
          const y = verts[i * 11 + 1];
          if (y < mn) mn = y;
          if (y > mx) mx = y;
        }
      }
      return {
        rebuildCount: r3._lastMoveGridRebuildCount || 0,
        sqGridYSpread: verts && verts.length >= 11 ? +(mx - mn).toFixed(7) : -1,
        edgeCount: (r3._lastMoveGridEdgesSample || []).length,
        snapLen: verts ? verts.length : 0,
        snapChecksum: verts ? Array.from(verts).reduce((acc, v, idx) => acc + v * ((idx % 11) + 1), 0) : 0
      };
    });

    // Rotate SquadCam 360° in 12 steps of 30° and verify 0 VBO rebuilds + 0 collinearity drift!
    let sqMaxCollinearErr360 = 0;
    let sqMinVisibleEdgesAcross360 = Infinity;
    for (let step = 1; step <= 12; step++) {
      await page.evaluate((deg) => {
        const r3 = window.__gzLoop.renderer.renderer3d;
        if (r3._squadCam) {
          r3._squadCam.yawOffset = (deg * Math.PI) / 180;
        }
      }, step * 30);
      await waitFrames(page, 3);
      const stepRes = await page.evaluate(() => {
        const r3 = window.__gzLoop.renderer.renderer3d;
        const vpBias = r3._getOvGroundVpMat(true);
        const edges = Array.isArray(r3._lastMoveGridEdgesSample) ? r3._lastMoveGridEdgesSample : [];
        const proj = (wx, wy, wz) => {
          const cx = vpBias[0] * wx + vpBias[4] * wy + vpBias[8] * wz + vpBias[12];
          const cy = vpBias[1] * wx + vpBias[5] * wy + vpBias[9] * wz + vpBias[13];
          const cw = vpBias[3] * wx + vpBias[7] * wy + vpBias[11] * wz + vpBias[15];
          if (cw <= 0.6) return null;
          return { x: (cx / cw * 0.5 + 0.5) * r3.viewW, y: (0.5 - cy / cw * 0.5) * r3.viewH };
        };
        let visEdges = 0;
        let maxErr = 0;
        const byX = new Map();
        for (const e of edges) {
          const p0 = proj(e.x0, e.y0, e.z0);
          const p1 = proj(e.x1, e.y1, e.z1);
          if (p0 && p1) visEdges++;
          if (Math.abs(e.x0 - e.x1) < 1e-4 && p0 && p1) {
            const k = Math.round(e.x0 * 100);
            if (!byX.has(k)) byX.set(k, []);
            byX.get(k).push({ c: e.z0, p: p0 }, { c: e.z1, p: p1 });
          }
        }
        for (const pts of byX.values()) {
          if (pts.length < 6) continue;
          pts.sort((a, b) => a.c - b.c);
          const A = pts[0].p, B = pts[pts.length - 1].p;
          const dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy);
          if (len < 40) continue;
          for (const pt of pts) {
            const err = Math.abs((pt.p.x - A.x) * dy - (pt.p.y - A.y) * dx) / len;
            if (err > maxErr) maxErr = err;
          }
        }
        return { visEdges, maxErr };
      });
      if (stepRes.maxErr > sqMaxCollinearErr360) sqMaxCollinearErr360 = stepRes.maxErr;
      if (stepRes.visEdges < sqMinVisibleEdgesAcross360) sqMinVisibleEdgesAcross360 = stepRes.visEdges;
    }
    const sqEndSnap = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      const verts = r3._lastMoveGridVertsSnapshot;
      return {
        snapLen: verts ? verts.length : 0,
        snapChecksum: verts ? Array.from(verts).reduce((acc, v, idx) => acc + v * ((idx % 11) + 1), 0) : 0
      };
    });
    const vboVertsBitIdenticalAcross360 =
      sqEndSnap.snapLen === sqStartRebuild.snapLen &&
      sqEndSnap.snapLen > 0 &&
      Math.abs(sqEndSnap.snapChecksum - sqStartRebuild.snapChecksum) < 1e-6;

    // ── 4) ENEMY TURN ("ХОД ПРОТИВНИКА") AT NORTH EDGE: 0 player white squares & 0 north grey boxes ──
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.exitSquadCam?.({ silent: true, instant: true });
      app.state.activeTeam = 'enemy';
      app.uiState.aiRunning = true;
      app.state.hoverTile = null;
      app.ui.updateHud(app.state, app.uiState);
    });
    await waitFrames(page, 30);
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const cam = r3.camera;
      const midX = (app.state.width || 18) * 1.0;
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
    await waitFrames(page, 8);

    const enemyTurnAudit = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const W = app.state.width || 18;
      let northBackdropGreyCubesVisible = false;
      for (const zCheck of [-10.5, -14.0]) {
        for (let gx = 2; gx < W - 2; gx += 3) {
          const sp = r3.camera.projectToScreen((gx + 0.5) * 2, 0.0, zCheck, r3.viewW, r3.viewH);
          if (sp && sp.visible && sp.y >= 0 && sp.y <= 1080) northBackdropGreyCubesVisible = true;
        }
      }
      const ovMovePerim = r3.cache._map.get('ov:movePerim');
      const playerVerts = (r3._lastMoveGridVertsSnapshot ? r3._lastMoveGridVertsSnapshot.length / 11 : 0) + (ovMovePerim && (!app.state.pendingTelegraphs || app.state.pendingTelegraphs.length === 0) ? ovMovePerim.count : 0);
      return {
        enemyTurnPlayerGridVerts: playerVerts,
        northBackdropGreyCubesVisible,
        amberYellowTelegraphEdges: r3._lastTelegraphCounts?.amberYellowTelegraphEdges || 0
      };
    });

    const shot4Path = path.join(OUT_DIR, '216c_fix_ai_turn_north_no_player_white_square.png');
    await page.screenshot({ path: shot4Path, type: 'png' });

    // South clamp check & restore player turn for hygiene + 1080p/720p HUD overlap checks
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.state.activeTeam = 'player';
      app.uiState.aiRunning = false;
      app.ui.updateHud(app.state, app.uiState);
      const r3 = app.renderer.renderer3d;
      const cam = r3.camera;
      const worldH = (app.state.height || 14) * 2;
      cam.goalZ = worldH + 10;
      cam.targetZ = worldH + 10;
      r3._clampBakhmutOverviewBounds(app.state, 1920, 1080, true);
    });
    await waitFrames(page, 20);

    const southAndHygiene = await page.evaluate(async () => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const W = app.state.width || 18;
      const worldH = (app.state.height || 14) * 2;
      let southBackdropGreyCubesVisible = false;
      for (const zCheck of [worldH + 2.8, worldH + 6.5]) {
        for (let gx = 2; gx < W - 2; gx += 3) {
          const sp = r3.camera.projectToScreen((gx + 0.5) * 2, 0.0, zCheck, r3.viewW, r3.viewH);
          if (sp && sp.visible && sp.y >= 0 && sp.y <= 920) southBackdropGreyCubesVisible = true;
        }
      }
      const cam = r3.camera;
      const e0 = [...(cam.eyePos || [0, 0, 0])];
      let domWrites = 0;
      const hudRoot = document.querySelector('#hud6a-bottom-dock') || document.getElementById('hud6a-unit-card') || document.body;
      const obs = new MutationObserver((muts) => { domWrites += muts.length; });
      obs.observe(hudRoot, { subtree: true, childList: true, attributes: true, characterData: true });
      await new Promise((r) => setTimeout(r, 350));
      obs.disconnect();
      const e1 = [...(cam.eyePos || [0, 0, 0])];
      return {
        southBackdropGreyCubesVisible,
        hoverEyeDrift: +Math.hypot(e1[0] - e0[0], e1[1] - e0[1], e1[2] - e0[2]).toFixed(5),
        idleHudDomWrites: domWrites
      };
    });

    const hudOverlapCount1080 = await measureHudOverlaps(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 10);
    const hudOverlapCount720 = await measureHudOverlaps(page);

    const maxAllYSpread = Math.max(ovGridAudit.gridVertexYMaxMinusMin, otherUnitsYSpread, sqStartRebuild.sqGridYSpread);
    const maxCollinearErr = Math.max(ovGridAudit.multiTileWhiteGreyCollinearityMaxErrPx, +sqMaxCollinearErr360.toFixed(5));

    const report = {
      ok:
        maxAllYSpread >= 0 &&
        maxAllYSpread < 1e-5 &&
        ovGridAudit.mixedMultiTileLinesTested > 0 &&
        maxCollinearErr <= 0.35 &&
        ovGridAudit.tJunctionCount > 0 &&
        ovGridAudit.tJunctionMax3dGapM < 1e-4 &&
        !vboRebuiltOnCameraPan &&
        vboVertsBitIdenticalAcross360 &&
        panAfter.cameraPanGridDriftPx <= 0.05 &&
        ovGridAudit.gpuZBiasScreenShiftPx <= 0.001 &&
        sqMinVisibleEdgesAcross360 > 0 &&
        ovGridAudit.selectedTileSkewedTrapezoidRemoved === true &&
        enemyTurnAudit.enemyTurnPlayerGridVerts === 0 &&
        unitShieldCornerYellowDotPixels === 0 &&
        enemyTurnAudit.amberYellowTelegraphEdges === 0 &&
        enemyTurnAudit.northBackdropGreyCubesVisible === false &&
        southAndHygiene.southBackdropGreyCubesVisible === false &&
        ovGridAudit.roofHighlightBleedCount === 0 &&
        southAndHygiene.hoverEyeDrift === 0 &&
        southAndHygiene.idleHudDomWrites === 0 &&
        hudOverlapCount1080 === 0 &&
        hudOverlapCount720 === 0 &&
        consoleErrors.length === 0,
      metrics: {
        gridVertexYMaxMinusMin: maxAllYSpread,
        gridVertexYMin: ovGridAudit.minY,
        gridVertexYMax: ovGridAudit.maxY,
        mixedMultiTileLinesTested: ovGridAudit.mixedMultiTileLinesTested,
        multiTileWhiteGreyCollinearityMaxErrPx: maxCollinearErr,
        tJunctionCount: ovGridAudit.tJunctionCount,
        tJunctionMax3dGapM: ovGridAudit.tJunctionMax3dGapM,
        vboRebuiltOnCameraPan,
        vboVertsBitIdenticalAcross360,
        cameraPanGridDriftPx: panAfter.cameraPanGridDriftPx,
        gpuZBiasScreenShiftPx: ovGridAudit.gpuZBiasScreenShiftPx,
        sqMinVisibleEdgesAcross360,
        selectedTileSkewedTrapezoidRemoved: ovGridAudit.selectedTileSkewedTrapezoidRemoved,
        enemyTurnPlayerGridVerts: enemyTurnAudit.enemyTurnPlayerGridVerts,
        unitShieldCornerYellowDotPixels,
        amberYellowTelegraphEdges: enemyTurnAudit.amberYellowTelegraphEdges,
        northBackdropGreyCubesVisible: enemyTurnAudit.northBackdropGreyCubesVisible,
        southBackdropGreyCubesVisible: southAndHygiene.southBackdropGreyCubesVisible,
        roofHighlightBleedCount: ovGridAudit.roofHighlightBleedCount,
        hoverEyeDrift: southAndHygiene.hoverEyeDrift,
        idleHudDomWrites: southAndHygiene.idleHudDomWrites,
        hudOverlapCount1080,
        hudOverlapCount720,
        consoleErrorsCount: consoleErrors.length
      },
      screenshots: [shot1Path, shot2Path, shot3Path, shot4Path],
      consoleErrors
    };

    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } catch (err) {
    console.error('AUDIT_216C_FIX_ERROR:', err?.message || err);
    if (consoleErrors.length) console.error('CONSOLE_ERRORS:', consoleErrors);
    process.exitCode = 1;
  } finally {
    if (browser) await browser.close();
    if (localSrv) await new Promise((r) => localSrv.close(() => r()));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

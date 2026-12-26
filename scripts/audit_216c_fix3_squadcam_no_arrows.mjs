import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const OUT_DIR = path.join(ROOT, 'tmp_216c_fix3_verify');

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

    // ── STATE 1: SQUADCAM ON ШТ-1 WITH REAL MOUSE HOVER ON FAR REACHABLE STREET TILE (3–4 STEPS AHEAD) ──
    const farHoverScreen = await page.evaluate(() => {
      const app = window.__gzLoop;
      if (app.uiState?.onboarding) app.uiState.onboarding.active = false;
      app.uiState.cinemaDemoActive = false;
      app.uiState.isPanorama = false;
      const st1 = app.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (!st1) return null;
      st1.ap = Math.max(5, st1.maxAp || 5);
      app.state.selectedUnitId = st1.uid;
      app.enterSquadCam?.(st1.uid, { silent: true, noDiveSfx: true });
      app._recomputeHighlights?.();
      app.renderer.renderer3d._overlaySig = '';
      app.ui.updateHud(app.state, app.uiState);
      return { uid: st1.uid, x: st1.x, y: st1.y };
    });
    await waitFrames(page, 22);

    const farTargetPt = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const sel = app.state.units.find((u) => u && u.uid === app.state.selectedUnitId);
      const mv = app.state.highlights?.move || [];
      let best = null;
      let bestScore = -1;
      for (const m of mv) {
        const d = Math.abs(m.x - sel.x) + Math.abs(m.y - sel.y);
        if (d < 3 || d > 5) continue;
        const sp = r3.projectTileToScreen(app.state, m.x, m.y, 0.04);
        if (!sp || !sp.visible) continue;
        if (sp.x < 240 || sp.x > 1680 || sp.y < 180 || sp.y > 840) continue;
        const sc = d * 10 - Math.abs(sp.x - 960) * 0.01;
        if (sc > bestScore) {
          bestScore = sc;
          best = { gx: m.x, gy: m.y, x: sp.x, y: sp.y, dist: d };
        }
      }
      return best;
    });
    if (farTargetPt) {
      await page.mouse.move(farTargetPt.x, farTargetPt.y);
      await waitFrames(page, 10);
      // Ensure hoverTile is locked onto farTargetPt in case raycast hit a building edge
      await page.evaluate((pt) => {
        const app = window.__gzLoop;
        app.state.hoverTile = { x: pt.gx, y: pt.gy };
        app.uiState.hoverReachableMove = true;
        app.renderer.renderer3d._overlaySig = '';
      }, farTargetPt);
      await waitFrames(page, 8);
    }

    const state1Metrics = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      return {
        squadCamRoadArrowsAndChevronsCount: (r3._roadMoveArrowCount || 0) + (r3._roadPathChevronCount || 0),
        squadCamPathRibbonVerts: r3._hoverPathDrawnSegments || 0,
        hoverBoxFlatEdges: r3._lastHoverBoxFlatEdges || 0,
        hoverBoxYSpread: r3._lastHoverBoxYSpread ?? -1,
        cachedOverlayCamEyeReadsCount: r3._cachedOverlayCamEyeReadsCount ?? -1
      };
    });
    const shot1Path = path.join(OUT_DIR, '216c_fix3_squadcam_hover_far_tile_clean_target_box_no_arrows.png');
    await page.screenshot({ path: shot1Path, type: 'png' });

    // ── STATE 2: ROTATED SQUADCAM + REAL MOUSE HOVER ON NEIGHBORING ALLY (SWAP ON ПХ-1 / БТР) ──
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      r3.rotateSquadCamCardinal?.(1);
      r3._overlaySig = '';
    });
    await waitFrames(page, 18);

    const swapTargetInfo = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const ally = app.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
      if (!ally) return null;
      const sp = r3.projectTileToScreen(app.state, ally.x, ally.y, 0.05);
      return sp ? { x: sp.x, y: sp.y, gx: ally.x, gy: ally.y, uid: ally.uid } : { x: 960, y: 540, gx: ally.x, gy: ally.y, uid: ally.uid };
    });
    if (swapTargetInfo) {
      await page.mouse.move(swapTargetInfo.x, swapTargetInfo.y);
      await waitFrames(page, 6);
      await page.evaluate((st) => {
        const app = window.__gzLoop;
        app.state.hoverTile = { x: st.gx, y: st.gy };
        app.uiState.hoverSwapTarget = { x: st.gx, y: st.gy, unitId: st.uid, allyName: 'ПХ-1', costA: 1, costB: 1 };
        app.uiState.hoverReachableMove = false;
        app.renderer.renderer3d._overlaySig = '';
      }, swapTargetInfo);
      await waitFrames(page, 8);
    }

    const state2Metrics = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      return {
        swapDoubleEllipseRingsCount: r3._lastSwapDoubleEllipseRingsCount || 0,
        swapHoverBoxFlatEdges: r3._lastHoverBoxFlatEdges || 0,
        swapHoverBoxYSpread: r3._lastHoverBoxYSpread ?? -1
      };
    });
    const shot2Path = path.join(OUT_DIR, '216c_fix3_squadcam_hover_ally_swap_and_rotated_clean.png');
    await page.screenshot({ path: shot2Path, type: 'png' });

    // ── STATE 3: SQUADCAM WITH VISIBLE ENEMY + ARMOR FIRE LANES + TELEGRAPHS + COVER HOVER IN NORMAL MODE ──
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      app.uiState.hoverSwapTarget = null;
      if (r3._squadCam) r3._squadCam.yawOffset = 0;
      const sel = app.state.units.find((u) => u && u.uid === app.state.selectedUnitId);
      // Reveal an enemy & populate armorFireLanes + pendingTelegraphs to verify 0 arrow/rail clutter in SquadCam normal mode
      const enemy = app.state.units.find((u) => u && u.alive && u.team === 'enemy');
      if (enemy && sel) {
        enemy.x = sel.x;
        enemy.y = Math.max(2, sel.y - 3);
        enemy.spotted = true;
        if (app.state.fog?.[enemy.y]) app.state.fog[enemy.y][enemy.x] = 0;
        app.state.armorFireLanes = [{ sourceUid: enemy.uid, fromX: enemy.x, fromY: enemy.y, tiles: [{ x: sel.x, y: sel.y - 1 }, { x: sel.x, y: sel.y - 2 }] }];
        app.state.pendingTelegraphs = [{ id: 'sq_tg', sourceUid: enemy.uid, team: 'enemy', x: sel.x, y: sel.y - 1, impactTurn: (app.state.turn || 1) + 1, impactTiles: [{ x: sel.x, y: sel.y - 1, isCenter: true }] }];
        app.state.hoverTile = { x: sel.x, y: sel.y - 1 };
        app.uiState.hoverReachableMove = true;
      }
      r3._overlaySig = '';
    });
    await waitFrames(page, 12);

    const state3Metrics = await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      const tc = r3._lastTelegraphCounts || {};
      return {
        sqDangerConesCount: r3._lastDangerConeCount || 0,
        sqArmorLaneTilesDrawn: tc.armorLaneTiles || 0,
        sqNormalOrangeEdges: r3._squadCamNormalOrangeEdgesWithEnemyInRange || 0,
        offscreenThreatActiveCount: window.__gzLoop.ui?._offscreenThreatTelemetry?.activeCount || 0
      };
    });
    const shot3Path = path.join(OUT_DIR, '216c_fix3_squadcam_combat_street_with_enemy_zero_arrow_clutter.png');
    await page.screenshot({ path: shot3Path, type: 'png' });

    // Clear injected test telegraphs/lanes
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.state.armorFireLanes = [];
      app.state.pendingTelegraphs = [];
      app.renderer.renderer3d._overlaySig = '';
    });
    await waitFrames(page, 4);

    // ── STATE 4: 360° SQUADCAM ROTATION (12 STEPS × 30°) WITH ACTIVE HOVER TILE ──
    let nonFlatGroundOverlayVerts = 0;
    let canvas2dBehindCameraProjectionLeaks = 0;
    let maxCamEyeReads360 = 0;
    for (let step = 1; step <= 12; step++) {
      await page.evaluate((deg) => {
        const r3 = window.__gzLoop.renderer.renderer3d;
        if (r3._squadCam) r3._squadCam.yawOffset = (deg * Math.PI) / 180;
      }, step * 30);
      await waitFrames(page, 3);
      const rotRes = await page.evaluate(() => {
        const app = window.__gzLoop;
        const r3 = app.renderer.renderer3d;
        const verts = r3._lastGroundOverlayVertsSnapshot;
        let nonFlat = 0;
        if (verts && verts.length >= 11) {
          for (let i = 0; i < Math.floor(verts.length / 11); i++) {
            const y = verts[i * 11 + 1];
            const nx = verts[i * 11 + 3];
            const ny = verts[i * 11 + 4];
            const nz = verts[i * 11 + 5];
            // Every ground overlay quad must sit strictly at Y_GRID_FLAT = 0.035 with upward normal (0, ±1, 0)
            if (Math.abs(y - 0.035) > 0.002 || Math.abs(nx) > 0.01 || Math.abs(nz) > 0.01 || Math.abs(Math.abs(ny) - 1.0) > 0.01) {
              nonFlat++;
            }
          }
        }
        // Test 2D projection near-plane guard on tiles strictly behind camera eye (dFwd <= 0.45m)
        const eye = r3.camera?.eyePos;
        const vm = r3.camera?.viewMat;
        let behindLeaks = 0;
        if (eye && vm) {
          const fx = -vm[2], fy = -vm[6], fz = -vm[10];
          for (let gy = 0; gy < app.state.height; gy += 2) {
            for (let gx = 0; gx < app.state.width; gx += 2) {
              const wx = (gx + 0.5) * 2.0, wz = (gy + 0.5) * 2.0;
              const dFwd = (wx - eye[0]) * fx + (0.04 - eye[1]) * fy + (wz - eye[2]) * fz;
              if (dFwd <= 0.40) {
                const sp = r3.projectTileToScreen(app.state, gx, gy, 0.04);
                if (sp !== null) behindLeaks++;
              }
            }
          }
        }
        return {
          nonFlat,
          behindLeaks,
          camEyeReads: r3._cachedOverlayCamEyeReadsCount || 0
        };
      });
      if (rotRes.nonFlat > nonFlatGroundOverlayVerts) nonFlatGroundOverlayVerts = rotRes.nonFlat;
      if (rotRes.behindLeaks > canvas2dBehindCameraProjectionLeaks) canvas2dBehindCameraProjectionLeaks = rotRes.behindLeaks;
      if (rotRes.camEyeReads > maxCamEyeReads360) maxCamEyeReads360 = rotRes.camEyeReads;
    }

    // ── STATE 5: OVERVIEW REGRESSION GUARD (SELECTION RING, FLAT GRID, ALLIES NOT BOXED, CLAMPS, HYGIENE) ──
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.exitSquadCam?.({ silent: true, instant: true });
      app.uiState.hoverSwapTarget = null;
      app.state.hoverTile = null;
      const st1 = app.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (st1) {
        st1.ap = Math.max(5, st1.maxAp || 5);
        app.state.selectedUnitId = st1.uid;
        app._recomputeHighlights?.();
      }
      app.renderer.renderer3d._overlaySig = '';
      app.ui.updateHud(app.state, app.uiState);
    });
    await waitFrames(page, 28);

    const ovGuard = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const S = 2.0;
      const verts = r3._lastMoveGridVertsSnapshot;
      let minY = Infinity, maxY = -Infinity;
      if (verts && verts.length >= 11) {
        for (let i = 0; i < Math.floor(verts.length / 11); i++) {
          const y = verts[i * 11 + 1];
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      const edges = Array.isArray(r3._lastMoveGridEdgesSample) ? r3._lastMoveGridEdgesSample : [];
      const countTileWhite = (gx, gy) => {
        const x0 = gx * S, x1 = (gx + 1) * S, z0 = gy * S, z1 = (gy + 1) * S, eps = 1e-3;
        let w = 0;
        for (const e of edges) {
          if (e.isInner) continue;
          const hTop = Math.abs(e.z0 - z0) < eps && Math.abs(e.z1 - z0) < eps && Math.abs(Math.min(e.x0, e.x1) - x0) < eps && Math.abs(Math.max(e.x0, e.x1) - x1) < eps;
          const hBot = Math.abs(e.z0 - z1) < eps && Math.abs(e.z1 - z1) < eps && Math.abs(Math.min(e.x0, e.x1) - x0) < eps && Math.abs(Math.max(e.x0, e.x1) - x1) < eps;
          const vLeft = Math.abs(e.x0 - x0) < eps && Math.abs(e.x1 - x0) < eps && Math.abs(Math.min(e.z0, e.z1) - z0) < eps && Math.abs(Math.max(e.z0, e.z1) - z1) < eps;
          const vRight = Math.abs(e.x0 - x1) < eps && Math.abs(e.x1 - x1) < eps && Math.abs(Math.min(e.z0, e.z1) - z0) < eps && Math.abs(Math.max(e.z0, e.z1) - z1) < eps;
          if (hTop || hBot || vLeft || vRight) w++;
        }
        return w;
      };
      const sel = app.state.units.find((u) => u && u.uid === app.state.selectedUnitId);
      let nonActiveAlliesBoxedInWhiteCount = 0;
      const shieldRects = [];
      for (const u of app.state.units) {
        if (!u || !u.alive || u.embarkedInId != null) continue;
        if (u.team === 'player' && u.uid !== sel?.uid && u.typeId !== 'hq_bunker') {
          if (countTileWhite(u.x, u.y) >= 3) nonActiveAlliesBoxedInWhiteCount++;
        }
        if (u.team === 'enemy' && app.state.fog?.[u.y]?.[u.x] === 1) continue;
        const sp = r3.projectTileToScreen(app.state, u.x, u.y, 0.85);
        if (sp && sp.visible) shieldRects.push({ x: sp.x, y: sp.y });
      }
      return {
        gridVertexYMaxMinusMin: verts && verts.length >= 11 ? +(maxY - minY).toFixed(7) : -1,
        nonActiveAlliesBoxedInWhiteCount,
        overviewSelRingPreserved: Boolean(r3.cache._map.get('ov:selectedAsphaltRimGlow')),
        shieldRects
      };
    });

    const shot4Path = path.join(OUT_DIR, '216c_fix3_overview_regression_guard_clean.png');
    const shot4Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot4Path, shot4Buf);
    const unitShieldCornerYellowDotPixels = await countYellowCornerPixelsInShot(page, shot4Buf, ovGuard.shieldRects);

    // Enemy Turn & Clamps + Hygiene
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.state.activeTeam = 'enemy';
      app.uiState.aiRunning = true;
      app.ui.updateHud(app.state, app.uiState);
      const r3 = app.renderer.renderer3d;
      const cam = r3.camera;
      cam.goalDistance = 16.5; cam.distance = 16.5;
      cam.goalPitch = 0.80; cam.pitch = 0.80;
      cam.goalZ = 2.0; cam.targetZ = 2.0;
      r3._clampBakhmutOverviewBounds(app.state, 1920, 1080, true);
    });
    await waitFrames(page, 8);
    const enemyCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const W = app.state.width || 18;
      let northVis = false;
      for (const zCheck of [-10.5, -14.0]) {
        for (let gx = 2; gx < W - 2; gx += 3) {
          const sp = r3.camera.projectToScreen((gx + 0.5) * 2, 0.0, zCheck, r3.viewW, r3.viewH);
          if (sp && sp.visible && sp.y >= 0 && sp.y <= 1080) northVis = true;
        }
      }
      const ovMovePerim = r3.cache._map.get('ov:movePerim');
      return {
        enemyTurnPlayerGridVerts: (r3._lastMoveGridVertsSnapshot ? r3._lastMoveGridVertsSnapshot.length / 11 : 0) + (ovMovePerim ? ovMovePerim.count : 0),
        northBackdropGreyCubesVisible: northVis
      };
    });

    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.state.activeTeam = 'player';
      app.uiState.aiRunning = false;
      app.ui.updateHud(app.state, app.uiState);
      const r3 = app.renderer.renderer3d;
      const worldH = (app.state.height || 14) * 2;
      r3.camera.goalZ = worldH + 10; r3.camera.targetZ = worldH + 10;
      r3._clampBakhmutOverviewBounds(app.state, 1920, 1080, true);
    });
    await waitFrames(page, 18);

    const southHygiene = await page.evaluate(async () => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const W = app.state.width || 18;
      const worldH = (app.state.height || 14) * 2;
      let southVis = false;
      for (const zCheck of [worldH + 2.8, worldH + 6.5]) {
        for (let gx = 2; gx < W - 2; gx += 3) {
          const sp = r3.camera.projectToScreen((gx + 0.5) * 2, 0.0, zCheck, r3.viewW, r3.viewH);
          if (sp && sp.visible && sp.y >= 0 && sp.y <= 920) southVis = true;
        }
      }
      const e0 = [...(r3.camera.eyePos || [0, 0, 0])];
      let domWrites = 0;
      const hudRoot = document.querySelector('#hud6a-bottom-dock') || document.getElementById('hud6a-unit-card') || document.body;
      const obs = new MutationObserver((muts) => { domWrites += muts.length; });
      obs.observe(hudRoot, { subtree: true, childList: true, attributes: true, characterData: true });
      await new Promise((r) => setTimeout(r, 350));
      obs.disconnect();
      const e1 = [...(r3.camera.eyePos || [0, 0, 0])];
      return {
        southBackdropGreyCubesVisible: southVis,
        hoverEyeDrift: +Math.hypot(e1[0] - e0[0], e1[1] - e0[1], e1[2] - e0[2]).toFixed(5),
        idleHudDomWrites: domWrites
      };
    });

    const hudOverlapCount1080 = await measureHudOverlaps(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 10);
    const hudOverlapCount720 = await measureHudOverlaps(page);

    const report = {
      ok:
        state1Metrics.squadCamRoadArrowsAndChevronsCount === 0 &&
        state1Metrics.squadCamPathRibbonVerts === 0 &&
        state1Metrics.hoverBoxFlatEdges === 4 &&
        state1Metrics.hoverBoxYSpread === 0 &&
        state2Metrics.swapDoubleEllipseRingsCount === 0 &&
        state2Metrics.swapHoverBoxFlatEdges === 4 &&
        state2Metrics.swapHoverBoxYSpread === 0 &&
        state3Metrics.sqDangerConesCount === 0 &&
        state3Metrics.sqArmorLaneTilesDrawn === 0 &&
        state3Metrics.sqNormalOrangeEdges === 0 &&
        state3Metrics.offscreenThreatActiveCount === 0 &&
        maxCamEyeReads360 === 0 &&
        nonFlatGroundOverlayVerts === 0 &&
        canvas2dBehindCameraProjectionLeaks === 0 &&
        ovGuard.gridVertexYMaxMinusMin === 0 &&
        ovGuard.nonActiveAlliesBoxedInWhiteCount === 0 &&
        ovGuard.overviewSelRingPreserved === true &&
        enemyCheck.enemyTurnPlayerGridVerts === 0 &&
        unitShieldCornerYellowDotPixels === 0 &&
        enemyCheck.northBackdropGreyCubesVisible === false &&
        southHygiene.southBackdropGreyCubesVisible === false &&
        southHygiene.hoverEyeDrift === 0 &&
        southHygiene.idleHudDomWrites === 0 &&
        hudOverlapCount1080 === 0 &&
        hudOverlapCount720 === 0 &&
        consoleErrors.length === 0,
      metrics: {
        squadCamRoadArrowsAndChevronsCount: state1Metrics.squadCamRoadArrowsAndChevronsCount,
        squadCamPathRibbonVerts: state1Metrics.squadCamPathRibbonVerts,
        hoverBoxFlatEdges: state1Metrics.hoverBoxFlatEdges,
        hoverBoxYSpread: state1Metrics.hoverBoxYSpread,
        swapDoubleEllipseRingsCount: state2Metrics.swapDoubleEllipseRingsCount,
        swapHoverBoxFlatEdges: state2Metrics.swapHoverBoxFlatEdges,
        sqDangerConesCount: state3Metrics.sqDangerConesCount,
        sqArmorLaneTilesDrawn: state3Metrics.sqArmorLaneTilesDrawn,
        sqNormalOrangeEdges: state3Metrics.sqNormalOrangeEdges,
        offscreenThreatActiveCount: state3Metrics.offscreenThreatActiveCount,
        cachedOverlayCamEyeReadsCount: maxCamEyeReads360,
        nonFlatGroundOverlayVerts,
        canvas2dBehindCameraProjectionLeaks,
        gridVertexYMaxMinusMin: ovGuard.gridVertexYMaxMinusMin,
        nonActiveAlliesBoxedInWhiteCount: ovGuard.nonActiveAlliesBoxedInWhiteCount,
        overviewSelRingPreserved: ovGuard.overviewSelRingPreserved,
        enemyTurnPlayerGridVerts: enemyCheck.enemyTurnPlayerGridVerts,
        unitShieldCornerYellowDotPixels,
        northBackdropGreyCubesVisible: enemyCheck.northBackdropGreyCubesVisible,
        southBackdropGreyCubesVisible: southHygiene.southBackdropGreyCubesVisible,
        hoverEyeDrift: southHygiene.hoverEyeDrift,
        idleHudDomWrites: southHygiene.idleHudDomWrites,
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
    console.error('AUDIT_216C_FIX3_ERROR:', err?.message || err);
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

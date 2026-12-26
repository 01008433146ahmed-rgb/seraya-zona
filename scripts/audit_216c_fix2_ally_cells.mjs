import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const OUT_DIR = path.join(ROOT, 'tmp_216c_fix2_verify');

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

    // Move mouse to neutral top-left corner (no unit hover) & select ШТ-1 (5/5 AP)
    await page.mouse.move(10, 10);
    await page.evaluate(() => {
      const app = window.__gzLoop;
      if (app.uiState?.onboarding) app.uiState.onboarding.active = false;
      app.uiState.cinemaDemoActive = false;
      app.uiState.isPanorama = false;
      app.state.hoverTile = null;
      app.uiState.hoverSwapTarget = null;
      const st1 = app.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (st1) {
        st1.ap = Math.max(5, st1.maxAp || 5);
        app.state.selectedUnitId = st1.uid;
        app._recomputeHighlights?.();
      }
      app.renderer.renderer3d._overlaySig = '';
      app.ui.updateHud(app.state, app.uiState);
    });
    await waitFrames(page, 14);

    // ── 1) OVERVIEW AUDIT: Ally cells inside vs outside move zone + flat grid locks ──
    const ovAudit = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const S = 2.0;
      const edges = Array.isArray(r3._lastMoveGridEdgesSample) ? r3._lastMoveGridEdgesSample : [];
      const verts = r3._lastMoveGridVertsSnapshot;
      const sel = app.state.units.find((u) => u && u.uid === app.state.selectedUnitId);

      // Helper: count white outer & grey internal edges bounding a given tile (gx, gy)
      const countTileEdges = (gx, gy) => {
        const x0 = gx * S, x1 = (gx + 1) * S, z0 = gy * S, z1 = (gy + 1) * S;
        const eps = 1e-3;
        let white = 0, grey = 0;
        const matchesSide = (e) => {
          const hTop = Math.abs(e.z0 - z0) < eps && Math.abs(e.z1 - z0) < eps && Math.abs(Math.min(e.x0, e.x1) - x0) < eps && Math.abs(Math.max(e.x0, e.x1) - x1) < eps;
          const hBot = Math.abs(e.z0 - z1) < eps && Math.abs(e.z1 - z1) < eps && Math.abs(Math.min(e.x0, e.x1) - x0) < eps && Math.abs(Math.max(e.x0, e.x1) - x1) < eps;
          const vLeft = Math.abs(e.x0 - x0) < eps && Math.abs(e.x1 - x0) < eps && Math.abs(Math.min(e.z0, e.z1) - z0) < eps && Math.abs(Math.max(e.z0, e.z1) - z1) < eps;
          const vRight = Math.abs(e.x0 - x1) < eps && Math.abs(e.x1 - x1) < eps && Math.abs(Math.min(e.z0, e.z1) - z0) < eps && Math.abs(Math.max(e.z0, e.z1) - z1) < eps;
          return hTop || hBot || vLeft || vRight;
        };
        for (const e of edges) {
          if (!matchesSide(e)) continue;
          if (e.isInner) grey++;
          else white++;
        }
        return { white, grey };
      };

      const btr = app.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'apc');
      const inf1 = app.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
      const btrEdges = btr ? countTileEdges(btr.x, btr.y) : { white: -1, grey: -1 };
      const inf1Edges = inf1 ? countTileEdges(inf1.x, inf1.y) : { white: -1, grey: -1 };

      // Check ALL 12 non-active player units
      const nonActiveAllies = app.state.units.filter(
        (u) => u && u.alive && u.team === 'player' && u.uid !== sel?.uid && u.embarkedInId == null && u.typeId !== 'hq_bunker'
      );
      let nonActiveAlliesBoxedInWhiteCount = 0;
      const allyBreakdown = [];
      for (const u of nonActiveAllies) {
        const ce = countTileEdges(u.x, u.y);
        if (ce.white >= 3) nonActiveAlliesBoxedInWhiteCount++;
        allyBreakdown.push({ typeId: u.typeId, x: u.x, y: u.y, white: ce.white, grey: ce.grey });
      }

      // Far allies (МН-1, МН-2, ТНК-2, РЭБ) must have 0 edges around their tiles
      const farOutsideAllies = app.state.units.filter(
        (u) => u && u.alive && u.team === 'player' && (u.typeId === 'mor' || u.typeId === 'ew' || (u.typeId === 'tnk' && u.x >= 9))
      );
      let farAlliesMaxEdges = 0;
      for (const fu of farOutsideAllies) {
        const ce = countTileEdges(fu.x, fu.y);
        if (ce.white + ce.grey > farAlliesMaxEdges) farAlliesMaxEdges = ce.white + ce.grey;
      }

      // Y-flatness & multi-tile white+grey collinearity check
      let minY = Infinity, maxY = -Infinity;
      if (verts && verts.length >= 11) {
        for (let i = 0; i < Math.floor(verts.length / 11); i++) {
          const y = verts[i * 11 + 1];
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
      const gridVertexYMaxMinusMin = verts && verts.length >= 11 ? +(maxY - minY).toFixed(7) : -1;

      const vpBias = r3._getOvGroundVpMat(false);
      const proj = (wx, wy, wz) => {
        const cx = vpBias[0] * wx + vpBias[4] * wy + vpBias[8] * wz + vpBias[12];
        const cy = vpBias[1] * wx + vpBias[5] * wy + vpBias[9] * wz + vpBias[13];
        const cw = vpBias[3] * wx + vpBias[7] * wy + vpBias[11] * wz + vpBias[15];
        if (cw <= 1e-4) return null;
        return { x: (cx / cw * 0.5 + 0.5) * r3.viewW, y: (0.5 - cy / cw * 0.5) * r3.viewH };
      };
      let multiTileWhiteGreyCollinearityMaxErrPx = 0;
      const byZ = new Map();
      for (const e of edges) {
        if (Math.abs(e.z0 - e.z1) < 1e-4) {
          const k = Math.round(e.z0 * 100);
          if (!byZ.has(k)) byZ.set(k, []);
          byZ.get(k).push(e);
        }
      }
      for (const list of byZ.values()) {
        const hasW = list.some((e) => !e.isInner);
        const hasG = list.some((e) => e.isInner);
        if (!hasW || !hasG || list.length < 4) continue;
        const pts = [];
        for (const e of list) {
          const p0 = proj(e.x0, e.y0, e.z0), p1 = proj(e.x1, e.y1, e.z1);
          if (p0) pts.push({ x: e.x0, p: p0 });
          if (p1) pts.push({ x: e.x1, p: p1 });
        }
        pts.sort((a, b) => a.x - b.x);
        const A = pts[0].p, B = pts[pts.length - 1].p;
        const dx = B.x - A.x, dy = B.y - A.y, len = Math.hypot(dx, dy);
        if (len < 40) continue;
        for (const pt of pts) {
          const err = Math.abs((pt.p.x - A.x) * dy - (pt.p.y - A.y) * dx) / len;
          if (err > multiTileWhiteGreyCollinearityMaxErrPx) multiTileWhiteGreyCollinearityMaxErrPx = err;
        }
      }

      const shieldRects = [];
      for (const u of app.state.units) {
        if (!u || !u.alive || u.embarkedInId != null) continue;
        if (u.team === 'enemy' && app.state.fog?.[u.y]?.[u.x] === 1) continue;
        const sp = r3.projectTileToScreen(app.state, u.x, u.y, 0.85);
        if (sp && sp.visible) shieldRects.push({ uid: u.uid, typeId: u.typeId, team: u.team, x: sp.x, y: sp.y });
      }

      return {
        btrPos: btr ? [btr.x, btr.y] : null,
        inf1Pos: inf1 ? [inf1.x, inf1.y] : null,
        btrWhitePerimeterEdges: btrEdges.white,
        btrGreyInternalEdges: btrEdges.grey,
        inf1WhitePerimeterEdges: inf1Edges.white,
        inf1GreyInternalEdges: inf1Edges.grey,
        nonActiveAlliesBoxedInWhiteCount,
        farAlliesMaxEdges,
        allyBreakdown,
        gridVertexYMaxMinusMin,
        multiTileWhiteGreyCollinearityMaxErrPx: +multiTileWhiteGreyCollinearityMaxErrPx.toFixed(5),
        shieldRects
      };
    });

    const shot1Path = path.join(OUT_DIR, '216c_fix2_overview_sht1_allies_grey_not_boxed.png');
    const shot1Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot1Path, shot1Buf);
    const unitShieldCornerYellowDotPixels = await countYellowCornerPixelsInShot(page, shot1Buf, ovAudit.shieldRects);

    // 1:1 960x420 crop of ШТ-1 – БТР – ШТ-2 – ТНК-1
    const shot2Path = path.join(OUT_DIR, '216c_fix2_allies_btr_sht2_closeup_crop.png');
    await page.screenshot({ path: shot2Path, type: 'png', clip: { x: 110, y: 490, width: 960, height: 420 } });

    // Camera pan drift check (6m)
    await page.evaluate(() => {
      const cam = window.__gzLoop.renderer.renderer3d.camera;
      cam.goalX += 6.0;
      cam.targetX += 6.0;
    });
    await waitFrames(page, 4);
    const cameraPanGridDriftPx = await page.evaluate(() => {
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
      let maxD = 0;
      for (const e of edges) {
        const a = proj(vpStd, e.x0, 0.035, e.z0);
        const b = proj(vpBias, e.x0, e.y0, e.z0);
        if (a && b) {
          const d = Math.hypot(b.x - a.x, b.y - a.y);
          if (d > maxD) maxD = d;
        }
      }
      return +maxD.toFixed(6);
    });

    // ── 2) SQUADCAM ON ШТ-1 LOOKING TOWARD NEIGHBORING ALLY (ШТ-2 / БТР) INSIDE MOVE ZONE ──
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.state.hoverTile = null;
      const st1 = app.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (st1) {
        st1.ap = Math.max(5, st1.maxAp || 5);
        app.state.selectedUnitId = st1.uid;
        app.enterSquadCam?.(st1.uid, { silent: true, noDiveSfx: true });
        app._recomputeHighlights?.();
      }
      // Aim SquadCam slightly East/South-East so ШТ-2 / БТР inside the move zone is in clear view
      const r3 = app.renderer.renderer3d;
      if (r3._squadCam) {
        r3._squadCam.yawOffset = -Math.PI * 0.45;
      }
      r3._overlaySig = '';
      app.ui.updateHud(app.state, app.uiState);
    });
    await waitFrames(page, 20);

    const sqAudit = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const S = 2.0;
      const edges = Array.isArray(r3._lastMoveGridEdgesSample) ? r3._lastMoveGridEdgesSample : [];
      const countTileEdges = (gx, gy) => {
        const x0 = gx * S, x1 = (gx + 1) * S, z0 = gy * S, z1 = (gy + 1) * S;
        const eps = 1e-3;
        let white = 0, grey = 0;
        for (const e of edges) {
          const hTop = Math.abs(e.z0 - z0) < eps && Math.abs(e.z1 - z0) < eps && Math.abs(Math.min(e.x0, e.x1) - x0) < eps && Math.abs(Math.max(e.x0, e.x1) - x1) < eps;
          const hBot = Math.abs(e.z0 - z1) < eps && Math.abs(e.z1 - z1) < eps && Math.abs(Math.min(e.x0, e.x1) - x0) < eps && Math.abs(Math.max(e.x0, e.x1) - x1) < eps;
          const vLeft = Math.abs(e.x0 - x0) < eps && Math.abs(e.x1 - x0) < eps && Math.abs(Math.min(e.z0, e.z1) - z0) < eps && Math.abs(Math.max(e.z0, e.z1) - z1) < eps;
          const vRight = Math.abs(e.x0 - x1) < eps && Math.abs(e.x1 - x1) < eps && Math.abs(Math.min(e.z0, e.z1) - z0) < eps && Math.abs(Math.max(e.z0, e.z1) - z1) < eps;
          if (hTop || hBot || vLeft || vRight) {
            if (e.isInner) grey++;
            else white++;
          }
        }
        return { white, grey };
      };
      const btr = app.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'apc');
      const inf1 = app.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
      return {
        sqBtrEdges: btr ? countTileEdges(btr.x, btr.y) : { white: -1, grey: -1 },
        sqInf1Edges: inf1 ? countTileEdges(inf1.x, inf1.y) : { white: -1, grey: -1 }
      };
    });

    const shot3Path = path.join(OUT_DIR, '216c_fix2_squadcam_ally_in_zone_quiet_grey_cells.png');
    await page.screenshot({ path: shot3Path, type: 'png' });

    // ── 3) PRESERVED LOCKS: Enemy Turn (0 player verts + north clamp) & South clamp + Hygiene ──
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.exitSquadCam?.({ silent: true, instant: true });
      app.state.activeTeam = 'enemy';
      app.uiState.aiRunning = true;
      app.state.hoverTile = null;
      app.ui.updateHud(app.state, app.uiState);
    });
    await waitFrames(page, 28);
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

    const enemyLocks = await page.evaluate(() => {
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
      const playerVerts = (r3._lastMoveGridVertsSnapshot ? r3._lastMoveGridVertsSnapshot.length / 11 : 0) + (ovMovePerim ? ovMovePerim.count : 0);
      return { enemyTurnPlayerGridVerts: playerVerts, northBackdropGreyCubesVisible };
    });

    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.state.activeTeam = 'player';
      app.uiState.aiRunning = false;
      app.ui.updateHud(app.state, app.uiState);
      const r3 = app.renderer.renderer3d;
      const worldH = (app.state.height || 14) * 2;
      r3.camera.goalZ = worldH + 10;
      r3.camera.targetZ = worldH + 10;
      r3._clampBakhmutOverviewBounds(app.state, 1920, 1080, true);
    });
    await waitFrames(page, 18);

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
      const e0 = [...(r3.camera.eyePos || [0, 0, 0])];
      let domWrites = 0;
      const hudRoot = document.querySelector('#hud6a-bottom-dock') || document.getElementById('hud6a-unit-card') || document.body;
      const obs = new MutationObserver((muts) => { domWrites += muts.length; });
      obs.observe(hudRoot, { subtree: true, childList: true, attributes: true, characterData: true });
      await new Promise((r) => setTimeout(r, 350));
      obs.disconnect();
      const e1 = [...(r3.camera.eyePos || [0, 0, 0])];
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

    const report = {
      ok:
        ovAudit.btrWhitePerimeterEdges === 0 &&
        ovAudit.btrGreyInternalEdges === 4 &&
        ovAudit.inf1WhitePerimeterEdges === 0 &&
        ovAudit.inf1GreyInternalEdges === 4 &&
        sqAudit.sqBtrEdges.white === 0 &&
        sqAudit.sqBtrEdges.grey === 4 &&
        sqAudit.sqInf1Edges.white === 0 &&
        sqAudit.sqInf1Edges.grey === 4 &&
        ovAudit.nonActiveAlliesBoxedInWhiteCount === 0 &&
        ovAudit.farAlliesMaxEdges === 0 &&
        ovAudit.gridVertexYMaxMinusMin === 0 &&
        ovAudit.multiTileWhiteGreyCollinearityMaxErrPx <= 0.35 &&
        cameraPanGridDriftPx === 0 &&
        enemyLocks.enemyTurnPlayerGridVerts === 0 &&
        unitShieldCornerYellowDotPixels === 0 &&
        enemyLocks.northBackdropGreyCubesVisible === false &&
        southAndHygiene.southBackdropGreyCubesVisible === false &&
        southAndHygiene.hoverEyeDrift === 0 &&
        southAndHygiene.idleHudDomWrites === 0 &&
        hudOverlapCount1080 === 0 &&
        hudOverlapCount720 === 0 &&
        consoleErrors.length === 0,
      metrics: {
        btrPos: ovAudit.btrPos,
        inf1Pos: ovAudit.inf1Pos,
        btrWhitePerimeterEdges: ovAudit.btrWhitePerimeterEdges,
        btrGreyInternalEdges: ovAudit.btrGreyInternalEdges,
        inf1WhitePerimeterEdges: ovAudit.inf1WhitePerimeterEdges,
        inf1GreyInternalEdges: ovAudit.inf1GreyInternalEdges,
        sqBtrWhitePerimeterEdges: sqAudit.sqBtrEdges.white,
        sqBtrGreyInternalEdges: sqAudit.sqBtrEdges.grey,
        sqInf1WhitePerimeterEdges: sqAudit.sqInf1Edges.white,
        sqInf1GreyInternalEdges: sqAudit.sqInf1Edges.grey,
        nonActiveAlliesBoxedInWhiteCount: ovAudit.nonActiveAlliesBoxedInWhiteCount,
        farAlliesMaxEdges: ovAudit.farAlliesMaxEdges,
        gridVertexYMaxMinusMin: ovAudit.gridVertexYMaxMinusMin,
        multiTileWhiteGreyCollinearityMaxErrPx: ovAudit.multiTileWhiteGreyCollinearityMaxErrPx,
        cameraPanGridDriftPx,
        enemyTurnPlayerGridVerts: enemyLocks.enemyTurnPlayerGridVerts,
        unitShieldCornerYellowDotPixels,
        northBackdropGreyCubesVisible: enemyLocks.northBackdropGreyCubesVisible,
        southBackdropGreyCubesVisible: southAndHygiene.southBackdropGreyCubesVisible,
        hoverEyeDrift: southAndHygiene.hoverEyeDrift,
        idleHudDomWrites: southAndHygiene.idleHudDomWrites,
        hudOverlapCount1080,
        hudOverlapCount720,
        consoleErrorsCount: consoleErrors.length
      },
      allyBreakdown: ovAudit.allyBreakdown,
      screenshots: [shot1Path, shot2Path, shot3Path],
      consoleErrors
    };

    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } catch (err) {
    console.error('AUDIT_216C_FIX2_ERROR:', err?.message || err);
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

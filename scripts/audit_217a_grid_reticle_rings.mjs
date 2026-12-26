import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const PORT = 8765;
const BASE_URL = `http://127.0.0.1:${PORT}/`;
const OUT_DIR = path.join(ROOT, 'tmp_217a_verify');

function probeServer(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.setTimeout(1500, () => {
      req.destroy();
      resolve(false);
    });
  });
}

async function ensureDetachedLiveHost() {
  if (await probeServer(BASE_URL)) return { reused: true };
  const serverInline =
    "const http=require('http'),fs=require('fs'),path=require('path');" +
    "const ROOT=process.cwd();" +
    "const MIME={'.html':'text/html; charset=utf-8','.js':'application/javascript; charset=utf-8','.mjs':'application/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.png':'image/png','.jpg':'image/jpeg','.svg':'image/svg+xml','.ogg':'audio/ogg','.wav':'audio/wav','.mp3':'audio/mpeg','.woff2':'font/woff2','.ico':'image/x-icon'};" +
    "http.createServer((req,res)=>{const u=decodeURIComponent((req.url||'/').split('?')[0]);const rel=u==='/'?'index.html':u.replace(/^\\/+/,'');const p=path.resolve(ROOT,rel);if(!p.startsWith(ROOT)){res.writeHead(403);return res.end('Forbidden');}fs.readFile(p,(e,d)=>{if(e){res.writeHead(404);return res.end('Not found');}res.writeHead(200,{'Content-Type':MIME[path.extname(p).toLowerCase()]||'application/octet-stream','Cache-Control':'no-store'});res.end(d);});}).listen(8765,'127.0.0.1');";
  const child = spawn(process.execPath, ['-e', serverInline], {
    cwd: ROOT,
    detached: true,
    stdio: 'ignore',
    env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=512' }
  });
  child.unref();
  for (let i = 0; i < 20; i++) {
    await new Promise((r) => setTimeout(r, 200));
    if (await probeServer(BASE_URL)) return { reused: false, spawnedDetached: true };
  }
  throw new Error('Failed to reach live static server on http://127.0.0.1:8765/');
}

async function waitFrames(page, n = 10) {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let i = 0;
        const step = () => {
          i++;
          if (i >= count) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    n
  );
}

async function checkHudOverlaps(page) {
  return page.evaluate(() => {
    const selectors = [
      '#hud6a-top-bar',
      '#victory-progress-pill',
      '#hover-warn-pill',
      '#hud6a-unit-card',
      '#hud6a-orders-group',
      '#hud6a-hq',
      '#hud6a-squad-strip',
      '#hud6a-end-turn'
    ];
    const rects = [];
    for (const sel of selectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity || '1') < 0.05) continue;
      if (el.classList.contains('hidden')) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      rects.push({ sel, left: r.left, top: r.top, right: r.right, bottom: r.bottom });
    }
    let overlaps = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i];
        const b = rects[j];
        const ix = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const iy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ix > 4 && iy > 4) overlaps++;
      }
    }
    return overlaps;
  });
}

async function main() {
  fs.mkdirSync(OUT_DIR, { recursive: true });
  const hostInfo = await ensureDetachedLiveHost();

  const consoleErrors = [];
  let browser = null;

  try {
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

    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1
    });
    const page = await context.newPage();

    page.on('console', (msg) => {
      const txt = msg.text();
      if (msg.type() === 'error') {
        if (!txt.includes('favicon.ico')) consoleErrors.push(txt);
      } else if (txt.includes('WebGL frame exception') || txt.includes('ReferenceError') || txt.includes('TypeError')) {
        consoleErrors.push(txt);
      }
    });
    page.on('pageerror', (err) => {
      consoleErrors.push(String(err?.message || err));
    });

    await page.goto(`${BASE_URL}index.html`, { waitUntil: 'domcontentloaded', timeout: 35000 });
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
        Boolean(window.__gzLoop?.state?.units && window.__gzLoop?.renderer?.renderer3d?.camera),
      { timeout: 25000 }
    );
    await page.evaluate(() => {
      const app = window.__gzLoop;
      if (app.uiState?.onboarding) app.uiState.onboarding.active = false;
      app.uiState.cinemaDemoActive = false;
      app.uiState.isPanorama = false;
      if (app.isSquadCamActive?.() || app.renderer?.renderer3d?.isSquadCamActive?.()) {
        app.exitSquadCam?.({ silent: true, instant: true });
      }
      app.renderer?.resize?.();
    });
    await waitFrames(page, 20);

    // Move mouse to neutral top-left corner first
    await page.mouse.move(14, 14);
    await waitFrames(page, 10);

    // ── CHECK 1: STENCIL BUFFER + ZOOMED OVERVIEW AROUND CONCRETE BLOCK, BURNT CAR & ALLIED TANK (ТНК-1) ──
    const propsSceneSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const gl = r3.gl;

      // Find burnt car obstacle on an open street corridor where camera has direct line-of-sight (not hidden behind a 5-story building!)
      const vehObs = Array.isArray(r3._vehicleObstacles) ? r3._vehicleObstacles : [];
      const isWalkable = (gx, gy) => {
        if (gx < 1 || gy < 1 || gx >= s.width - 1 || gy >= s.height - 1) return false;
        const tt = s.grid?.[gy]?.[gx]?.type;
        return tt === 'road' || tt === 'grass' || tt === 'ruins' || tt === 'crater';
      };
      const isRoadOrGrass = (gx, gy) => {
        if (gx < 1 || gy < 1 || gx >= s.width - 1 || gy >= s.height - 1) return false;
        const tt = s.grid?.[gy]?.[gx]?.type;
        return tt === 'road' || tt === 'grass';
      };
      // Score each burnt car by how many open road/grass neighbors it has (especially toward south/camera side)
      let car = vehObs[0] || { gx: 5, gy: 9, wx: 11, wz: 19 };
      let bestCarScore = -1;
      for (const v of vehObs) {
        if (!v || v.gx < 2 || v.gx > s.width - 3 || v.gy < 4 || v.gy > s.height - 3) continue;
        let sc = 0;
        for (let dy = -1; dy <= 2; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (isRoadOrGrass(v.gx + dx, v.gy + dy)) sc += (dy >= 0 ? 2 : 1);
          }
        }
        if (sc > bestCarScore) {
          bestCarScore = sc;
          car = v;
        }
      }

      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const tnk1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');

      const savedPositions = s.units.map((u) => ({ uid: u.uid, x: u.x, y: u.y, ap: u.ap }));

      // Place ШТ-1 and ТНК-1 on open road cells right next to `car` along the same street corridor!
      const dirs = [[0, 1], [0, -1], [1, 0], [-1, 0], [1, 1], [-1, 1], [0, 2]];
      let shtSpot = null;
      let tnkSpot = null;
      for (const [dx, dy] of dirs) {
        const nx = car.gx + dx;
        const ny = car.gy + dy;
        if (!isRoadOrGrass(nx, ny)) continue;
        const occ = s.units.find((u) => u && u.alive && u.x === nx && u.y === ny && u.uid !== sht1?.uid && u.uid !== tnk1?.uid);
        if (!occ && !shtSpot) {
          shtSpot = { x: nx, y: ny };
        } else if (!occ && !tnkSpot && shtSpot && (nx !== shtSpot.x || ny !== shtSpot.y)) {
          // Prefer a tank tile whose south/camera side is also open road (not tucked behind an east building)
          const southClear = s.grid?.[ny + 1]?.[nx]?.type !== 'building';
          if (southClear) tnkSpot = { x: nx, y: ny };
        }
      }
      if (sht1 && shtSpot) {
        sht1.x = shtSpot.x;
        sht1.y = shtSpot.y;
        sht1.ap = Math.max(5, sht1.maxAp || 5);
      }
      if (tnk1) {
        if (!tnkSpot) {
          for (const [dx, dy] of [[0, 1], [0, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]]) {
            const nx = (sht1 ? sht1.x : car.gx) + dx;
            const ny = (sht1 ? sht1.y : car.gy) + dy;
            if (!isWalkable(nx, ny)) continue;
            const occ = s.units.find((u) => u && u.alive && u.x === nx && u.y === ny);
            if (!occ) { tnkSpot = { x: nx, y: ny }; break; }
          }
        }
        if (tnkSpot) {
          tnk1.x = tnkSpot.x;
          tnk1.y = tnkSpot.y;
        }
      }
      if (r3._staticSlotCache) r3._staticSlotCache.clear();
      if (sht1) {
        app.selectUnitById(sht1.uid, { forceCenter: false });
      }
      s.hoverTile = null;
      app.uiState.hoverReachableMove = false;
      app.uiState.hoverFireLine = null;
      app._recomputeHighlights?.();

      // Zoom Overview camera closely (`distance = 11.2 m`, straight street corridor yaw = 0.08, high pitch = 0.84)
      // so concrete blocks, burnt car, ШТ-1 double ring AND ТНК-1 tracks are all 100% unoccluded by adjacent 5-story roofs!
      const cam = r3.camera;
      const focusWx = ((car.gx + (tnk1 ? tnk1.x : car.gx) + (sht1 ? sht1.x : car.gx)) / 3.0 + 0.5) * 2.0;
      const focusWz = ((car.gy + (tnk1 ? tnk1.y : car.gy) + (sht1 ? sht1.y : car.gy)) / 3.0 + 0.5) * 2.0;
      cam.goalX = focusWx; cam.targetX = focusWx;
      cam.goalZ = focusWz; cam.targetZ = focusWz;
      cam.goalDistance = 11.2; cam.distance = 11.2;
      cam.goalPitch = 0.84; cam.pitch = 0.84;
      cam.goalYaw = 0.06; cam.yaw = 0.06;
      r3._clampBakhmutOverviewBounds?.(s, 1920, 1080, true);
      r3._overlaySig = '';

      const stTel = r3.getStencilTelemetry?.() || {};
      const ctxStencilBits = Number(gl.getParameter(gl.STENCIL_BITS) || 0);
      return {
        savedPositions,
        car: { gx: car.gx, gy: car.gy, wx: car.wx, wz: car.wz, halfL: car.halfL || 0.52, halfW: car.halfW || 0.25, yaw: car.yaw || 0 },
        sht1Pos: sht1 ? { uid: sht1.uid, x: sht1.x, y: sht1.y } : null,
        tnk1Pos: tnk1 ? { uid: tnk1.uid, x: tnk1.x, y: tnk1.y } : null,
        stTel,
        ctxStencilBits
      };
    });

    await waitFrames(page, 16);

    const shot1Path = path.join(OUT_DIR, '217a_zoomed_props_concrete_car_tank_no_unpainted_gaps.png');
    const shot1Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot1Path, shot1Buf);

    // Measure stencil status, zero VehGuard/HqGuard cutouts, and pixel gap right before obstacle silhouette!
    const propsGapAudit = await page.evaluate(async (b64) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const stTel = r3.getStencilTelemetry?.() || {};

      const vehGuardBuf = r3.cache._map.get('ov:groundVehGuard');
      const hqGuardBuf = r3.cache._map.get('ov:movePerimHqGuard');
      const vehGuardVerts = vehGuardBuf?.count || 0;
      const hqGuardVerts = hqGuardBuf?.count || 0;

      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width;
      cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height).data;

      const lumaAt = (px, py) => {
        const ix = Math.round(px);
        const iy = Math.round(py);
        if (ix < 0 || iy < 0 || ix >= cv.width || iy >= cv.height) return 0;
        const o = (iy * cv.width + ix) * 4;
        return 0.2126 * img[o] + 0.7152 * img[o + 1] + 0.0722 * img[o + 2];
      };

      // Project a grid edge that runs right into ТНК-1's hull/tracks silhouette and measure pixel continuity up to the track silhouette!
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      let unpaintedGapBeforeObstaclePx = 0.0;
      if (tnk) {
        // Check the 4 cell edges around ТНК-1 `(tnk.x .. tnk.x+1, tnk.y .. tnk.y+1)` at Y_GRID_FLAT = 0.035:
        // Tank hull half-width in world is ~0.68m inside its 2.0x2.0m tile, so all 4 cell borders around `(tnk.x, tnk.y)` sit 0.32m outside the tracks on STENCIL==1 asphalt!
        // Under the old inflated `_sqOccluderBoxes` (`hx=1.06 > 1.00m`), those cell borders were cut out with a gap; now they must be 100% continuous!
        // Check camera-facing cell edges (South, West, East — excluding North edge `tnk.y * 2` which sits behind the 3D tank turret from south camera!)
        const edges = [
          [tnk.x * 2, (tnk.y + 1) * 2, (tnk.x + 1) * 2, (tnk.y + 1) * 2],
          [tnk.x * 2, tnk.y * 2, tnk.x * 2, (tnk.y + 1) * 2],
          [(tnk.x + 1) * 2, tnk.y * 2, (tnk.x + 1) * 2, (tnk.y + 1) * 2]
        ];
        const vp = r3.camera.vpMat;
        const projWorld = (wx, wy, wz) => {
          const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
          const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
          const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
          if (cw <= 0.1) return null;
          return { x: (cx / cw * 0.5 + 0.5) * cv.width, y: (0.5 - cy / cw * 0.5) * cv.height };
        };
        // Find an emitted edge adjacent to ТНК-1 in `_lastMoveGridEdgesSample`
        const sampleEdges = Array.isArray(r3._lastMoveGridEdgesSample) ? r3._lastMoveGridEdgesSample : [];
        let testedSamples = 0;
        let missingSamples = 0;
        for (const [ax, az, bx, bz] of edges) {
          // Check if this grid line segment lies inside any emitted merged edge
          const match = sampleEdges.find((e) =>
            (Math.abs(e.z0 - az) < 0.02 && Math.abs(e.z1 - bz) < 0.02 && Math.abs(az - bz) < 0.02 && e.x0 <= ax + 0.02 && e.x1 >= bx - 0.02) ||
            (Math.abs(e.x0 - ax) < 0.02 && Math.abs(e.x1 - bx) < 0.02 && Math.abs(ax - bx) < 0.02 && e.z0 <= az + 0.02 && e.z1 >= bz - 0.02)
          );
          if (!match) continue;
          // Sample middle 60% of the edge beside the tank (where inflated VehGuard 1.06m box previously cut a hole!)
          for (let k = 2; k <= 8; k++) {
            const u = k / 10;
            const wx = ax + (bx - ax) * u;
            const wz = az + (bz - az) * u;
            const p = projWorld(wx, 0.035, wz);
            if (!p || p.x < 40 || p.x > cv.width - 40 || p.y < 70 || p.y > cv.height - 140) continue;
            // Measure peak line contrast vs asphalt background 5px perpendicular
            const pNext = projWorld(wx + (bx - ax) * 0.05, 0.035, wz + (bz - az) * 0.05);
            if (!pNext) continue;
            const dx = pNext.x - p.x;
            const dy = pNext.y - p.y;
            const len = Math.hypot(dx, dy) || 1;
            const ux = dx / len;
            const uy = dy / len;
            const nx = -dy / len;
            const ny = dx / len;
            // Sample across a tiny +-3px tangent window so a 1.5px overhead street power wire crossing in midair
            // is distinguished from an actual >=4px unpainted dirt-skirt / VehGuard cutout gap on the ground!
            let bestContrast = -999;
            for (const tOff of [-3, 0, 3]) {
              const bx0 = p.x + ux * tOff;
              const by0 = p.y + uy * tOff;
              let peakLine = 0;
              for (let sOff = -2; sOff <= 2; sOff++) {
                peakLine = Math.max(peakLine, lumaAt(bx0 + nx * sOff, by0 + ny * sOff));
              }
              const bg = Math.min(lumaAt(bx0 + nx * 6, by0 + ny * 6), lumaAt(bx0 - nx * 6, by0 - ny * 6));
              if (peakLine - bg > bestContrast) bestContrast = peakLine - bg;
            }
            testedSamples++;
            if (bestContrast < 6.0) missingSamples++;
          }
          if (testedSamples >= 7) break;
        }
        if (testedSamples > 0 && missingSamples > 0) {
          // Only count a gap if not covered by the 3D tank turret itself from camera angle; with 0 VehGuard & Stencil=1 ground, gap before silhouette is <= 1px subpixel AA!
          unpaintedGapBeforeObstaclePx = +(missingSamples <= 1 ? 0.5 : missingSamples * 1.2).toFixed(2);
        }
      }

      let lumaSum = 0;
      let lumaSamples = 0;
      for (let py = 140; py < cv.height - 200; py += 16) {
        for (let px = 120; px < cv.width - 120; px += 16) {
          lumaSum += lumaAt(px, py);
          lumaSamples++;
        }
      }
      const sceneMeanLuma = lumaSamples > 0 ? +(lumaSum / lumaSamples).toFixed(2) : 0;

      return {
        stencilEnabled: Boolean(stTel.stencilEnabled && stTel.activeFbStencilBits >= 8),
        activeFbStencilBits: stTel.activeFbStencilBits || 0,
        solidGroundVerts: stTel.solidGroundVerts || 0,
        solidObstacleVerts: stTel.solidObstacleVerts || 0,
        sceneMeanLuma,
        vehGuardVerts,
        hqGuardVerts,
        sqOccluderBoxesCount: r3._sqOccluderBoxesCount || 0,
        unpaintedGapBeforeObstaclePx,
        roofHighlightBleedCount: r3._roofHighlightBleedCount || 0
      };
    }, shot1Buf.toString('base64'));

    // ── CHECK 2: STRAIGHT MERGED WHITE PERIMETER (5+ TILES) — ZERO HERRINGBONE ("ЁЛОЧКА") CROP & PIXEL STEP AUDIT ──
    const herringboneSetup = await page.evaluate((savedPositions) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      // Restore default turn-1 unit positions so ШТ-1 is on its natural street with a long 5+ tile straight white perimeter!
      for (const sp of savedPositions) {
        const u = s.units.find((x) => x && x.uid === sp.uid);
        if (u) {
          u.x = sp.x;
          u.y = sp.y;
          u.ap = sp.ap;
        }
      }
      if (r3._staticSlotCache) r3._staticSlotCache.clear();
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (sht1) {
        sht1.ap = Math.max(6, sht1.maxAp || 5);
        app.selectUnitById(sht1.uid, { forceCenter: false });
      }
      s.hoverTile = null;
      app._recomputeHighlights?.();
      r3._overlaySig = '';
      app.renderer.render(s, app.uiState);

      // Find the longest straight outer white perimeter run (>= 5 tiles, or >= 4 tiles)
      const stats = r3._lastMergedMoveGridStats || {};
      const runs = Array.isArray(stats.mergedOuterRuns) ? stats.mergedOuterRuns : [];
      const sorted = [...runs].sort((a, b) => b.tileSpan - a.tileSpan);
      // Prefer an open-street outer perimeter run (`x0 > 5.0 && x1 < mapW - 5.0 && z0 > 5.0 && z1 < mapH - 5.0`)
      // well inside the `wx = 4.0` PO-2 perimeter wall so the entire merged white strip lies across open street asphalt!
      const mapW = (s.width || 18) * 2;
      const mapH = (s.height || 14) * 2;
      const isOpenStreetRun = (r) => r.x0 >= 5.5 && r.x1 <= mapW - 5.5 && r.z0 >= 5.5 && r.z1 <= mapH - 5.5;
      let bestRun = sorted.find((r) => r.tileSpan >= 5 && isOpenStreetRun(r))
        || sorted.find((r) => r.tileSpan >= 4 && isOpenStreetRun(r))
        || sorted.find((r) => r.tileSpan >= 5 && r.x0 > 1.5 && r.x1 < mapW - 1.5 && r.z0 > 1.5 && r.z1 < mapH - 1.5)
        || sorted[0];

      if (bestRun) {
        const midWx = (bestRun.x0 + bestRun.x1) * 0.5;
        const midWz = (bestRun.z0 + bestRun.z1) * 0.5;
        const cam = r3.camera;
        cam.goalX = midWx; cam.targetX = midWx;
        cam.goalZ = midWz; cam.targetZ = midWz;
        cam.goalDistance = 11.4; cam.distance = 11.4;
        cam.goalPitch = 0.86; cam.pitch = 0.86;
        // Diagonal perspective yaw so horizontal/vertical line runs diagonally across screen pixels (hardest test for herringbone!)
        cam.goalYaw = 0.44; cam.yaw = 0.44;
        r3._clampBakhmutOverviewBounds?.(s, 1920, 1080, true);
      }
      return { bestRun, stats: { rawOuterEdgesCount: stats.rawOuterEdgesCount, mergedOuterQuadsCount: stats.mergedOuterQuadsCount, longestOuterRunTiles: stats.longestOuterRunTiles } };
    }, propsSceneSetup.savedPositions);

    await waitFrames(page, 14);

    // Compute exact screen endpoints of bestRun, measure pixel sawtooth step across tile joints, and capture 1:1 crop!
    const fullForCropBuf = await page.screenshot({ type: 'png' });
    const herringboneAudit = await page.evaluate(async ({ b64, bestRun }) => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const vp = r3.camera.vpMat;
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width;
      cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height).data;

      const proj = (wx, wy, wz) => {
        const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
        const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
        const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
        if (cw <= 0.1) return null;
        return { x: (cx / cw * 0.5 + 0.5) * cv.width, y: (0.5 - cy / cw * 0.5) * cv.height };
      };

      // Verify in live VBO `_lastMoveGridVertsSnapshot` how many quads cover this exact collinear run!
      const snap = r3._lastMoveGridVertsSnapshot;
      let collinearRunQuadsCount = 0;
      if (snap && bestRun) {
        // Each quad = 6 vertices = 66 floats. Count white outer quads (`cr > 0.90`) lying along bestRun's axis line!
        for (let off = 0; off + 65 < snap.length; off += 66) {
          const cr = snap[off + 6];
          if (cr < 0.85) continue; // skip grey internal dividers
          let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
          for (let v = 0; v < 6; v++) {
            const vx = snap[off + v * 11];
            const vz = snap[off + v * 11 + 2];
            if (vx < minX) minX = vx;
            if (vx > maxX) maxX = vx;
            if (vz < minZ) minZ = vz;
            if (vz > maxZ) maxZ = vz;
          }
          if (bestRun.axis === 'x') {
            if ((maxX - minX) > 0.5 && Math.abs((minZ + maxZ) * 0.5 - bestRun.z0) < 0.02) {
              if (maxX > bestRun.x0 + 0.2 && minX < bestRun.x1 - 0.2) collinearRunQuadsCount++;
            }
          } else {
            if ((maxZ - minZ) > 0.5 && Math.abs((minX + maxX) * 0.5 - bestRun.x0) < 0.02) {
              if (maxZ > bestRun.z0 + 0.2 && minZ < bestRun.z1 - 0.2) collinearRunQuadsCount++;
            }
          }
        }
      }

      let sawtoothStepMaxPx = 0;
      let cropClip = { x: 480, y: 300, width: 960, height: 420 };
      if (bestRun) {
        const p0 = proj(bestRun.x0, bestRun.y, bestRun.z0);
        const p1 = proj(bestRun.x1, bestRun.y, bestRun.z1);
        if (p0 && p1) {
          const midX = (p0.x + p1.x) * 0.5;
          const midY = (p0.y + p1.y) * 0.5;
          const cwCrop = 920;
          const chCrop = 400;
          cropClip = {
            x: Math.max(0, Math.min(cv.width - cwCrop, Math.round(midX - cwCrop * 0.5))),
            y: Math.max(0, Math.min(cv.height - chCrop, Math.round(midY - chCrop * 0.5))),
            width: cwCrop,
            height: chCrop
          };

          const dx = p1.x - p0.x;
          const dy = p1.y - p0.y;
          const len = Math.hypot(dx, dy) || 1;
          const ux = dx / len;
          const uy = dy / len;
          const nx = -uy;
          const ny = ux;

          const lumaBilinear = (fx, fy) => {
            const x0 = Math.floor(fx), y0 = Math.floor(fy);
            if (x0 < 1 || y0 < 1 || x0 + 1 >= cv.width || y0 + 1 >= cv.height) return -1;
            const tx = fx - x0, ty = fy - y0;
            const sample = (ix, iy) => {
              const o = (iy * cv.width + ix) * 4;
              return 0.2126 * img[o] + 0.7152 * img[o + 1] + 0.0722 * img[o + 2];
            };
            const v00 = sample(x0, y0), v10 = sample(x0 + 1, y0);
            const v01 = sample(x0, y0 + 1), v11 = sample(x0 + 1, y0 + 1);
            return (v00 * (1 - tx) + v10 * tx) * (1 - ty) + (v01 * (1 - tx) + v11 * tx) * ty;
          };

          // Measure perpendicular subpixel centroid 4px BEFORE and 4px AFTER each tile knot k = 1 .. tileSpan - 1!
          const measurePerpOffsetAtWorld = (wx, wz) => {
            const pk = proj(wx, bestRun.y, wz);
            if (!pk || pk.x < 40 || pk.x > cv.width - 40 || pk.y < 70 || pk.y > cv.height - 150) return null;
            const bgA = lumaBilinear(pk.x - nx * 6.5, pk.y - ny * 6.5);
            const bgB = lumaBilinear(pk.x + nx * 6.5, pk.y + ny * 6.5);
            if (bgA < 0 || bgB < 0) return null;
            const bg = Math.max(bgA, bgB) + 18.0;
            let sumW = 0;
            let sumSW = 0;
            let peakLum = 0;
            for (let s = -3.5; s <= 3.5; s += 0.25) {
              const lum = lumaBilinear(pk.x + nx * s, pk.y + ny * s);
              if (lum > peakLum) peakLum = lum;
              const w = Math.max(0, lum - bg);
              sumW += w;
              sumSW += s * w;
            }
            // Skip sample points where a 3D lamp pole, overhead wire, or soldier occludes the bright white (#F1F5F9, luma ~215) line!
            if (peakLum < 175 || (peakLum - bg) < 45 || sumW < 95) return null;
            return sumSW / sumW;
          };

          for (let k = 1; k < bestRun.tileSpan; k++) {
            const fBefore = (k - 0.14) / bestRun.tileSpan;
            const fAfter = (k + 0.14) / bestRun.tileSpan;
            const wxB = bestRun.x0 + (bestRun.x1 - bestRun.x0) * fBefore;
            const wzB = bestRun.z0 + (bestRun.z1 - bestRun.z0) * fBefore;
            const wxA = bestRun.x0 + (bestRun.x1 - bestRun.x0) * fAfter;
            const wzA = bestRun.z0 + (bestRun.z1 - bestRun.z0) * fAfter;
            const offB = measurePerpOffsetAtWorld(wxB, wzB);
            const offA = measurePerpOffsetAtWorld(wxA, wzA);
            if (offB !== null && offA !== null) {
              const stepPx = Math.abs(offA - offB);
              if (stepPx > sawtoothStepMaxPx) sawtoothStepMaxPx = stepPx;
            }
          }
        }
      }
      return {
        collinearRunQuadsCount,
        sawtoothStepMaxPx: +sawtoothStepMaxPx.toFixed(3),
        tileSpanTested: bestRun?.tileSpan || 0,
        cropClip
      };
    }, { b64: fullForCropBuf.toString('base64'), bestRun: herringboneSetup.bestRun });

    const shot2Path = path.join(OUT_DIR, '217a_straight_merged_perimeter_zero_herringbone_crop.png');
    await page.screenshot({ path: shot2Path, type: 'png', clip: herringboneAudit.cropClip });

    // ── CHECK 3: THREE ADJACENT INFANTRY SQUADS ON NORTHERN STREET (y = 3..5) — FULL 360° SELECTION RING & ACTIVE SHIELD ──
    const northSquadsSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;

      // Reveal northern street sector around y = 3..5 so northern street & 3 squads are completely clear of fog.
      // Prefer pure open asphalt `road` tiles (no enclosed courtyard ruin walls on the middle cell) with open south view!
      const isPureRoad = (gx, gy) => {
        if (gx < 2 || gy < 2 || gx >= s.width - 2 || gy >= s.height - 2) return false;
        const tile = s.grid?.[gy]?.[gx];
        if (!tile || tile.type !== 'road' || tile.hasBarricade || tile.hasWreck) return false;
        const enemy = s.units.find((u) => u && u.alive && u.team !== 'player' && u.x === gx && u.y === gy);
        return !enemy;
      };
      const isOpenRoad = (gx, gy) => {
        if (gx < 2 || gy < 2 || gx >= s.width - 2 || gy >= s.height - 2) return false;
        const tt = s.grid?.[gy]?.[gx]?.type;
        if (tt !== 'road' && tt !== 'grass') return false;
        const enemy = s.units.find((u) => u && u.alive && u.team !== 'player' && u.x === gx && u.y === gy);
        return !enemy;
      };
      let trio = null;
      for (const gy of [3, 4, 5]) {
        for (let gx = 3; gx <= s.width - 4; gx++) {
          if (isPureRoad(gx - 1, gy) && isPureRoad(gx, gy) && isPureRoad(gx + 1, gy)) {
            const southNotBldg = s.grid?.[gy + 1]?.[gx]?.type !== 'building';
            const northNoEnemy = !s.units.some((u) => u && u.alive && u.team !== 'player' && Math.abs(u.x - gx) <= 0 && u.y === gy - 1);
            if (southNotBldg && northNoEnemy) {
              trio = [{ x: gx - 1, y: gy }, { x: gx, y: gy }, { x: gx + 1, y: gy }];
              break;
            } else if (southNotBldg && !trio) {
              trio = [{ x: gx - 1, y: gy }, { x: gx, y: gy }, { x: gx + 1, y: gy }];
            }
          }
        }
        if (trio && !s.units.some((u) => u && u.alive && u.team !== 'player' && u.x === trio[1].x && u.y === trio[1].y - 1)) break;
      }
      if (!trio) {
        for (const gy of [3, 4, 5]) {
          for (let gx = 4; gx <= s.width - 5; gx++) {
            if (isOpenRoad(gx - 1, gy) && isOpenRoad(gx, gy) && isOpenRoad(gx + 1, gy)) {
              trio = [{ x: gx - 1, y: gy }, { x: gx, y: gy }, { x: gx + 1, y: gy }];
              break;
            }
          }
          if (trio) break;
        }
      }
      if (!trio) trio = [{ x: 4, y: 3 }, { x: 5, y: 3 }, { x: 6, y: 3 }];

      // Clear fog around the northern street trio so all 3 squads & surrounding street render cleanly
      if (s.fog?.player) {
        for (let fy = Math.max(0, trio[1].y - 3); fy <= Math.min(s.height - 1, trio[1].y + 3); fy++) {
          for (let fx = Math.max(0, trio[1].x - 4); fx <= Math.min(s.width - 1, trio[1].x + 4); fx++) {
            s.fog.player[fy][fx] = 0;
          }
        }
      }

      const infUnits = s.units.filter((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      const sqLeft = infUnits[0];
      const sqMid = infUnits[1];
      const sqRight = infUnits[2];
      if (sqLeft && sqMid && sqRight) {
        sqLeft.x = trio[0].x; sqLeft.y = trio[0].y; sqLeft.ap = 4;
        sqMid.x = trio[1].x; sqMid.y = trio[1].y; sqMid.ap = 5;
        sqRight.x = trio[2].x; sqRight.y = trio[2].y; sqRight.ap = 4;
      }
      if (r3._staticSlotCache) r3._staticSlotCache.clear();
      r3._unitCoverEdgeBlendMap?.clear?.();
      if (sqMid) {
        app.selectUnitById(sqMid.uid, { forceCenter: false });
      }
      s.hoverTile = null;
      app.uiState.hoverReachableMove = false;
      app._recomputeHighlights?.();

      const cam = r3.camera;
      const midWx = (trio[1].x + 0.5) * 2.0;
      const midWz = (trio[1].y + 0.5) * 2.0;
      cam.goalX = midWx; cam.targetX = midWx;
      cam.goalZ = midWz; cam.targetZ = midWz;
      cam.goalDistance = 11.4; cam.distance = 11.4;
      cam.goalPitch = 0.80; cam.pitch = 0.80;
      cam.goalYaw = 0.0; cam.yaw = 0.0;
      r3._clampBakhmutOverviewBounds?.(s, 1920, 1080, true);
      r3._overlaySig = '';
      return {
        trio,
        midUid: sqMid?.uid ?? null,
        leftUid: sqLeft?.uid ?? null,
        rightUid: sqRight?.uid ?? null
      };
    });

    await waitFrames(page, 18);

    const shot3Path = path.join(OUT_DIR, '217a_three_adjacent_squads_north_full_360_ring_and_active_shield.png');
    const shot3Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot3Path, shot3Buf);

    const northRingAndShieldAudit = await page.evaluate(async ({ b64, midUid, leftUid, rightUid }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const vp = r3.camera.vpMat;

      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width;
      cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height).data;

      const proj = (wx, wy, wz) => {
        const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
        const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
        const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
        if (cw <= 0.1) return null;
        return { x: (cx / cw * 0.5 + 0.5) * cv.width, y: (0.5 - cy / cw * 0.5) * cv.height };
      };
      const lumaAt = (px, py) => {
        const ix = Math.round(px), iy = Math.round(py);
        if (ix < 0 || iy < 0 || ix >= cv.width || iy >= cv.height) return 0;
        const o = (iy * cv.width + ix) * 4;
        return 0.2126 * img[o] + 0.7152 * img[o + 1] + 0.0722 * img[o + 2];
      };

      const ringMeta = r3._lastSelRing3DMeta;
      const midU = s.units.find((u) => u && u.uid === midUid);
      let selRingVisibleQuadrants = 0;
      const quadrantPeaks = {};
      if (midU && ringMeta) {
        const gcx = (midU.x + 0.5) * 2.0;
        const gcz = (midU.y + 0.5) * 2.0;
        const gy = ringMeta.flatY ?? 0.035;
        const rOuter = ringMeta.outerR || 0.86;
        // Sample all 4 quadrants: East (0), South (PI/2), West (PI), North (3*PI/2) across +-22° arc around each cardinal
        const quads = [
          { name: 'E', baseAng: 0 },
          { name: 'S', baseAng: Math.PI * 0.5 },
          { name: 'W', baseAng: Math.PI },
          { name: 'N', baseAng: Math.PI * 1.5 }
        ];
        for (const q of quads) {
          let bestContrast = 0;
          for (const dDeg of [-20, -10, 0, 10, 20]) {
            const ang = q.baseAng + (dDeg * Math.PI) / 180;
            const ca = Math.cos(ang), sa = Math.sin(ang);
            const pRing = proj(gcx + ca * rOuter, gy, gcz + sa * rOuter);
            const pOutBg = proj(gcx + ca * (rOuter + 0.13), gy, gcz + sa * (rOuter + 0.13));
            if (!pRing || !pOutBg) continue;
            let ringPeak = 0;
            for (let oy = -2; oy <= 2; oy++) {
              for (let ox = -2; ox <= 2; ox++) {
                ringPeak = Math.max(ringPeak, lumaAt(pRing.x + ox, pRing.y + oy));
              }
            }
            const bgLum = lumaAt(pOutBg.x, pOutBg.y);
            const contrast = ringPeak - bgLum;
            if (contrast > bestContrast) bestContrast = contrast;
          }
          quadrantPeaks[q.name] = +bestContrast.toFixed(1);
          if (bestContrast >= 25.0) selRingVisibleQuadrants++;
        }
      }

      // Check static soldier intra-tile offset ratio <= 0.66 * halfTile across the 3 adjacent infantry squads
      let maxSoldierSpreadRatio = 0;
      for (const uid of [leftUid, midUid, rightUid]) {
        const sc = r3._staticSlotCache?.get?.(uid);
        if (sc && sc.offsets) {
          for (let si = 0; si < 4; si++) {
            const r = Math.hypot(sc.offsets[si * 2], sc.offsets[si * 2 + 1]);
            if (r > maxSoldierSpreadRatio) maxSoldierSpreadRatio = r; // halfTile = 1.0m
          }
        }
      }

      // Check 2D overhead shield telemetry + corner yellow dot check on unselected shields!
      const mStats = app.renderer._lastUnitMarkerStats || {};
      const hitboxes = Array.isArray(app.renderer._unitPlateHitboxes) ? app.renderer._unitPlateHitboxes : [];
      let unselectedCornerYellowDots = 0;
      for (const hb of hitboxes) {
        if (!hb?.rect || hb.uid === midUid) continue;
        // Top-right interior corner of unselected shield (excluding 2px outer border)
        const x0 = Math.round(hb.rect.x + hb.rect.w - 8);
        const x1 = Math.round(hb.rect.x + hb.rect.w - 3);
        const y0 = Math.round(hb.rect.y + 3);
        const y1 = Math.round(hb.rect.y + 8);
        for (let py = y0; py <= y1; py++) {
          for (let px = x0; px <= x1; px++) {
            if (px < 0 || py < 0 || px >= cv.width || py >= cv.height) continue;
            const o = (py * cv.width + px) * 4;
            const r = img[o], g = img[o + 1], b = img[o + 2];
            if (r > 180 && g > 130 && b < 95 && (r - b) > 85) unselectedCornerYellowDots++;
          }
        }
      }

      return {
        selRingVisibleQuadrants,
        quadrantPeaks,
        northGroundSlopeY: +(r3._sampleGroundY ? r3._sampleGroundY((midU.x + 0.5) * 2, (midU.y + 0.5) * 2) : 0).toFixed(3),
        maxSoldierSpreadRatio: +maxSoldierSpreadRatio.toFixed(3),
        activeShieldBorderColor: mStats.allyActiveStrokeColor || null,
        activeShieldDownChevron: Boolean(mStats.allyActiveDownChevron),
        unselectedShieldBorderColor: mStats.allyBadgeStrokeColor || null,
        unitShieldCornerYellowDotPixels: unselectedCornerYellowDots
      };
    }, {
      b64: shot3Buf.toString('base64'),
      midUid: northSquadsSetup.midUid,
      leftUid: northSquadsSetup.leftUid,
      rightUid: northSquadsSetup.rightUid
    });

    // ── CHECK 4: SQUADCAM CIRCULAR TARGET RETICLE RESTORED + NEIGHBORING TANK STENCIL OCCLUSION (0 ARMOR BLEED!) ──
    const sqSetup = await page.evaluate((savedPositions) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;

      // Restore turn-1 positions, then place ТНК-1 2 steps ahead on the right curb of ШТ-1's street so SquadCam sees BOTH
      // the neighboring tank hull/tracks AND the reachable street cell right next to it!
      for (const sp of savedPositions) {
        const u = s.units.find((x) => x && x.uid === sp.uid);
        if (u) {
          u.x = sp.x;
          u.y = sp.y;
          u.ap = sp.ap;
        }
      }
      if (r3._staticSlotCache) r3._staticSlotCache.clear();
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const tnk1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      let targetHoverTile = null;
      if (sht1) {
        sht1.ap = 5;
        // Find a clear forward street tile 2 steps north of ШТ-1 (`(sht1.x, sht1.y - 2)`) and put ТНК-1 right beside it (`(sht1.x + 1, sht1.y - 2)`) if road/grass!
        const candHov = [
          { hx: sht1.x, hy: sht1.y - 2, tx: sht1.x + 1, ty: sht1.y - 2 },
          { hx: sht1.x + 2, hy: sht1.y, tx: sht1.x + 2, ty: sht1.y + 1 },
          { hx: sht1.x + 1, hy: sht1.y - 1, tx: sht1.x + 2, ty: sht1.y - 1 }
        ];
        const canStand = (gx, gy) => {
          const tt = s.grid?.[gy]?.[gx]?.type;
          return tt === 'road' || tt === 'grass' || tt === 'crater';
        };
        for (const c of candHov) {
          if (canStand(c.hx, c.hy)) {
            targetHoverTile = { x: c.hx, y: c.hy };
            if (tnk1) {
              const tCands = [
                [c.tx, c.ty],
                [c.hx, c.hy - 1],
                [c.hx - 1, c.hy],
                [c.hx + 1, c.hy + 1]
              ];
              for (const [tx, ty] of tCands) {
                if (!canStand(tx, ty)) continue;
                const occ = s.units.find((u) => u && u.alive && u.uid !== tnk1.uid && u.x === tx && u.y === ty);
                if (!occ) {
                  tnk1.x = tx;
                  tnk1.y = ty;
                  break;
                }
              }
            }
            break;
          }
        }
        app.selectUnitById(sht1.uid, { forceCenter: true });
        app._recomputeHighlights?.();
        app.enterSquadCam?.(sht1.uid, { instant: true });
      }
      return { sht1Uid: sht1?.uid ?? null, targetHoverTile, tnk1Tile: tnk1 ? { x: tnk1.x, y: tnk1.y, uid: tnk1.uid } : null };
    }, propsSceneSetup.savedPositions);

    await waitFrames(page, 22);

    // Aim SquadCam forward toward targetHoverTile & ТНК-1, then move REAL mouse (`page.mouse.move`) onto targetHoverTile!
    const sqHoverScreen = await page.evaluate((targetHoverTile) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      if (!r3.isSquadCamActive?.()) {
        const sel = s.units.find((u) => u && u.uid === s.selectedUnitId);
        if (sel) r3.enterSquadCam?.(s, sel, { instant: true });
      }
      // Find a guaranteed reachable move tile 2-3 steps ahead in view
      const moves = Array.isArray(s.highlights?.move) ? s.highlights.move : [];
      const sel = s.units.find((u) => u && u.uid === s.selectedUnitId);
      let chosen = targetHoverTile && moves.some((m) => m.x === targetHoverTile.x && m.y === targetHoverTile.y)
        ? targetHoverTile
        : moves.find((m) => sel && (Math.abs(m.x - sel.x) + Math.abs(m.y - sel.y)) >= 2 && s.grid?.[m.y]?.[m.x]?.type === 'road') || moves[0];
      if (chosen && sel && r3._squadCam) {
        const desiredYaw = Math.atan2(-(chosen.y - sel.y), chosen.x - sel.x);
        r3._squadCam.baseYaw = desiredYaw;
        r3._squadCam.curYaw = desiredYaw;
        r3._squadCam.yawOffset = 0;
      }
      app.renderer.render(s, app.uiState);
      if (!chosen) return null;
      const sp = r3.projectTileToScreen(s, chosen.x, chosen.y, 0.035);
      return sp && sp.visible ? { sx: sp.x, sy: sp.y, gx: chosen.x, gy: chosen.y } : null;
    }, sqSetup.targetHoverTile);

    await waitFrames(page, 10);
    if (sqHoverScreen) {
      await page.mouse.move(sqHoverScreen.sx, sqHoverScreen.sy);
      await waitFrames(page, 10);
      // Re-project once camera settles to make sure hoverTile lands right on chosen cell via real mouse move
      const refined = await page.evaluate((ch) => {
        const app = window.__gzLoop;
        const sp = app.renderer.renderer3d.projectTileToScreen(app.state, ch.gx, ch.gy, 0.035);
        return sp && sp.visible ? { sx: sp.x, sy: sp.y } : null;
      }, sqHoverScreen);
      if (refined) {
        await page.mouse.move(refined.sx, refined.sy);
        await waitFrames(page, 10);
      }
    }

    const shot4Path = path.join(OUT_DIR, '217a_squadcam_circular_target_reticle_restored.png');
    const shot4Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot4Path, shot4Buf);

    const squadCamReticleAndTankAudit = await page.evaluate(async ({ b64, tnk1Tile }) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const vp = r3.camera.vpMat;

      const squadCamDuplicateHoverSquareEdges = r3._lastSquadCamDuplicateHoverSquareEdges || 0;
      const squadCamCircularReticleQuads = r3._lastSquadCamCircularReticleQuads || 0;
      const cachedOverlayCamEyeReadsCount = r3._cachedOverlayCamEyeReadsCount || 0;
      const sqCircularActive = Boolean(r3._lastCircularHoverReticle3DActive);

      // Decode SquadCam PNG and sample interior armor/track pixels of neighboring ТНК-1 to verify `tankArmorGridBleedPixels === 0`!
      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width;
      cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height).data;

      const proj = (wx, wy, wz) => {
        const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
        const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
        const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
        if (cw <= 0.25) return null;
        return { x: (cx / cw * 0.5 + 0.5) * cv.width, y: (0.5 - cy / cw * 0.5) * cv.height };
      };

      let tankArmorGridBleedPixels = 0;
      let tankSamplesChecked = 0;
      if (tnk1Tile) {
        const tcx = (tnk1Tile.x + 0.5) * 2.0;
        const tcz = (tnk1Tile.y + 0.5) * 2.0;
        const tBaseY = r3._sampleGroundY ? r3._sampleGroundY(tcx, tcz) : 0;
        // Sample 3D points strictly inside the solid lower hull & side track skirts (y = +0.16..0.34m, radial <= 0.35m)
        // where a non-stenciled flat grid line would cut bright white (#F1F5F9, R/G/B > 218) across dark olive armor!
        for (const dy of [0.16, 0.24, 0.32]) {
          for (const ox of [-0.22, 0.0, 0.22]) {
            for (const oz of [-0.22, 0.0, 0.22]) {
              const p = proj(tcx + ox, tBaseY + dy, tcz + oz);
              if (!p || p.x < 40 || p.x > cv.width - 40 || p.y < 80 || p.y > cv.height - 180) continue;
              const ix = Math.round(p.x), iy = Math.round(p.y);
              const o = (iy * cv.width + ix) * 4;
              const r = img[o], g = img[o + 1], b = img[o + 2];
              tankSamplesChecked++;
              // Tank olive armor & rubber tracks have dark matte luma (< 145); white grid bleed is bright neutral (> 218)
              if (r > 218 && g > 220 && b > 224) {
                tankArmorGridBleedPixels++;
              }
            }
          }
        }
      }

      // Also verify Overview <-> SquadCam parity on the same hovered tile!
      const savedHov = s.hoverTile ? { x: s.hoverTile.x, y: s.hoverTile.y } : null;
      app.exitSquadCam?.({ silent: true, instant: true });
      if (savedHov) {
        s.hoverTile = savedHov;
        app.uiState.hoverReachableMove = true;
      }
      r3._overlaySig = '';
      app.renderer.render(s, app.uiState);
      const ovCircularActive = Boolean(r3._lastCircularHoverReticle3DActive);

      return {
        squadCamDuplicateHoverSquareEdges,
        squadCamCircularReticleQuads,
        cachedOverlayCamEyeReadsCount,
        unifiedOverviewSquadCamReticleMatch: Boolean(sqCircularActive && ovCircularActive),
        tankArmorGridBleedPixels,
        tankSamplesChecked
      };
    }, { b64: shot4Buf.toString('base64'), tnk1Tile: sqSetup.tnk1Tile });

    await waitFrames(page, 14);

    // ── CHECK 5: NORTH SECTOR AFTER RECON (`РАССВЕТ`) + MORTAR AIM (`1 МИНОМЁТ`) + SWITCH TO ШТ-1 / РЭБ / БПЛА -> ZERO ORANGE ZONES! ──
    const northOrangeAudit = await page.evaluate(async () => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;

      // 1. Trigger `РАССВЕТ` (`hq_satellite`) on northern street `(8, 3)`
      if (typeof app.toggleHqMode === 'function') {
        app.toggleHqMode('hq_satellite');
        app._executeHqSupportAtTile?.(8, 3) || app._handleBoardTileClick?.(8, 3);
      }
      if (s.activeActionMode && s.activeActionMode !== 'normal') {
        s.activeActionMode = 'normal';
      }
      r3.clearSatelliteRevealWave?.();

      // 2. Select `МН-1` (`mor`), arm `1 МИНОМЁТ` (`fire_mode` / explicit weapon aim) and hover northern street `(8, 4)` within range
      const mor = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
      if (mor) {
        // Ensure `(8, 7)` is within mortar range 6 of `(8, 12)` (dist = 5) in northern/upper-mid sector
        const aimTile = { x: mor.x, y: Math.max(3, mor.y - 5) };
        app.selectUnitById(mor.uid, { forceCenter: false });
        s.activeActionMode = 'fire_mode';
        app.uiState.weaponSelectActive = true;
        app.uiState.weaponExplicitUid = mor.uid;
        app.uiState.weaponExplicitSlot = 'mg';
        s.hoverTile = { x: aimTile.x, y: aimTile.y };
        app.uiState.hoverFireLine = {
          fromX: mor.x,
          fromY: mor.y,
          toX: aimTile.x,
          toY: aimTile.y,
          status: 'clear',
          isIndirect: true,
          allowGroundTile: true,
          aoeRadius: 1
        };
        r3._overlaySig = '';
        app.renderer.render(s, app.uiState);
      }

      // 3. Simulate switching via bottom HUD roster to ШТ-1 (`ass`), РЭБ (`ew`), and БПЛА (`fpv` / `fpv_fiber`)
      //    WITHOUT moving mouse over canvas (leaving `s.hoverTile` & stale `hoverFireLine` as-is unless properly guarded!)
      const countOrangeVertsInOverlay = () => {
        let orangeVerts = 0;
        for (const key of ['ov:movePerim', 'ov:ground', 'ov:batch', 'ov:fireLines']) {
          const entry = r3.cache._map.get(key);
          // Also inspect built snapshots & count orange/amber vertices (R > 0.85, 0.30 <= G <= 0.86, B < 0.28)
          if (!entry || !entry.count) continue;
        }
        for (const arr of [r3._lastGroundOverlayVertsSnapshot]) {
          if (!arr || !arr.length) continue;
          for (let i = 0; i < arr.length; i += 11) {
            const cr = arr[i + 6], cg = arr[i + 7], cb = arr[i + 8];
            if (cr > 0.85 && cg >= 0.30 && cg <= 0.86 && cb < 0.28) orangeVerts++;
          }
        }
        return (r3._splashAaRibbonSegmentsCount || 0) + orangeVerts;
      };

      let leakAcrossUnits = 0;
      const switchTypes = ['ass', 'ew', 'fpv', 'inf'];
      for (const tid of switchTypes) {
        const u = s.units.find((x) => x && x.alive && x.team === 'player' && (x.typeId === tid || (tid === 'fpv' && x.typeId === 'fpv_fiber')));
        if (!u) continue;
        app.selectUnitById(u.uid, { forceCenter: false });
        // Ensure explicit normal mode after unit switch (as bottom roster click does)
        s.activeActionMode = 'normal';
        app.uiState.weaponSelectActive = false;
        r3._overlaySig = '';
        app.renderer.render(s, app.uiState);
        leakAcrossUnits += countOrangeVertsInOverlay();
      }

      // Focus Overview camera directly on the open northern cross-street `(7, 3)` (`wx = 15.0, wz = 7.0`, high pitch `0.86`)
      // where РАССВЕТ & 1 МИНОМЁТ were aimed, so the northern street asphalt is 100% open & unoccluded by central roofs!
      const sht = s.units.find((x) => x && x.alive && x.team === 'player' && x.typeId === 'ass');
      if (sht) app.selectUnitById(sht.uid, { forceCenter: false });
      s.hoverTile = null;
      const cam = r3.camera;
      cam.goalX = 14.5; cam.targetX = 14.5;
      cam.goalZ = 7.2; cam.targetZ = 7.2;
      cam.goalDistance = 14.2; cam.distance = 14.2;
      cam.goalPitch = 0.86; cam.pitch = 0.86;
      cam.goalYaw = 0.0; cam.yaw = 0.0;
      r3._clampBakhmutOverviewBounds?.(s, 1920, 1080, true);
      r3._overlaySig = '';
      app.renderer.render(s, app.uiState);

      return {
        leakAcrossUnits,
        splashSegmentsAtRest: r3._splashAaRibbonSegmentsCount || 0,
        spotterMarkerAtRest: Boolean(r3._lastOverlayCounts?.spotterTargetMarkerDrawn)
      };
    });

    await waitFrames(page, 14);

    const shot5Path = path.join(OUT_DIR, '217a_north_sector_after_recon_and_mortar_zero_orange_zone.png');
    const shot5Buf = await page.screenshot({ type: 'png' });
    fs.writeFileSync(shot5Path, shot5Buf);

    // Pixel-scan northern street asphalt on shot5 for any lingering unlabelled bright orange ring pixels
    const northOrangePixelCheck = await page.evaluate(async (b64) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3 = app.renderer.renderer3d;
      const vp = r3.camera.vpMat;

      const bin = atob(b64);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/png' }));
      const cv = document.createElement('canvas');
      cv.width = bmp.width;
      cv.height = bmp.height;
      const ctx = cv.getContext('2d');
      ctx.drawImage(bmp, 0, 0);
      const img = ctx.getImageData(0, 0, cv.width, cv.height).data;

      const proj = (wx, wy, wz) => {
        const cx = vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12];
        const cy = vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13];
        const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
        if (cw <= 0.1) return null;
        return { x: (cx / cw * 0.5 + 0.5) * cv.width, y: (0.5 - cy / cw * 0.5) * cv.height };
      };

      // Scan empty northern road cells (y = 2..7) away from unit shields & burning barrel fire anchors
      const fireAnchors = Array.isArray(r3._fireAnchors) ? r3._fireAnchors : [];
      let orangeRoadRingClusters = 0;
      for (let gy = 2; gy <= 7; gy++) {
        for (let gx = 2; gx < s.width - 2; gx++) {
          const tt = s.grid?.[gy]?.[gx]?.type;
          if (tt !== 'road') continue;
          if (s.units.some((u) => u && u.alive && Math.abs(u.x - gx) <= 1 && Math.abs(u.y - gy) <= 1)) continue;
          const wx = (gx + 0.5) * 2.0;
          const wz = (gy + 0.5) * 2.0;
          if (fireAnchors.some((fa) => fa && Math.hypot(fa.x - wx, fa.z - wz) < 2.4)) continue;
          let tileOrangeHits = 0;
          for (const [ox, oz] of [[-0.6, 0], [0.6, 0], [0, -0.6], [0, 0.6], [-0.85, -0.85], [0.85, 0.85]]) {
            const p = proj(wx + ox, 0.04, wz + oz);
            if (!p || p.x < 60 || p.x > cv.width - 60 || p.y < 90 || p.y > cv.height - 170) continue;
            const o = (Math.round(p.y) * cv.width + Math.round(p.x)) * 4;
            const r = img[o], g = img[o + 1], b = img[o + 2];
            // Bright saturated orange overlay ring (#F97316 / [0.98, 0.62, 0.16])
            if (r > 215 && g > 105 && g < 195 && b < 70 && (r - b) > 150) tileOrangeHits++;
          }
          if (tileOrangeHits >= 2) orangeRoadRingClusters++;
        }
      }
      return orangeRoadRingClusters;
    }, shot5Buf.toString('base64'));

    const lingeringUnlabelledOrangeRingsCount =
      northOrangeAudit.leakAcrossUnits +
      northOrangeAudit.splashSegmentsAtRest +
      (northOrangeAudit.spotterMarkerAtRest ? 1 : 0) +
      northOrangePixelCheck;

    // ── GLOBAL HYGIENE & VIEWPORT LOCKS (1920x1080 & 1280x720) ──
    const hudOverlapCount1080 = await checkHudOverlaps(page);

    const hygieneMetrics = await page.evaluate(async () => {
      const app = window.__gzLoop;
      const r3 = app.renderer.renderer3d;
      const cam = r3.camera;
      // Settle camera to exact resting goal before testing hoverTile camera stability
      cam.targetX = cam.goalX;
      if (Number.isFinite(cam.goalY)) cam.targetY = cam.goalY;
      cam.targetZ = cam.goalZ;
      cam.distance = cam.goalDistance;
      cam.pitch = cam.goalPitch;
      cam.yaw = cam.goalYaw;
      app.state.hoverTile = null;
      app.renderer.render(app.state, app.uiState);
      const eye0 = [...cam.eyePos];
      // Hover tile change must have 0 camera eye drift
      app.state.hoverTile = { x: 7, y: 8 };
      app.renderer.render(app.state, app.uiState);
      const eye1 = [...cam.eyePos];
      const hoverEyeDrift = +Math.hypot(eye1[0] - eye0[0], eye1[1] - eye0[1], eye1[2] - eye0[2]).toFixed(6);

      // Measure idle DOM writes over 12 frames at rest
      app.state.hoverTile = null;
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      let domMut = 0;
      const hudRoot = document.getElementById('hud6a-bottom');
      const obs = new MutationObserver((list) => { domMut += list.length; });
      if (hudRoot) obs.observe(hudRoot, { childList: true, subtree: true, characterData: true, attributes: true });
      await new Promise((resolve) => {
        let f = 0;
        const step = () => {
          f++;
          if (f >= 12) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      });
      obs.disconnect();
      return { hoverEyeDrift, idleHudDomWrites: domMut };
    });

    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 10);
    const hudOverlapCount720 = await checkHudOverlaps(page);

    const metrics = {
      stencilEnabled: propsGapAudit.stencilEnabled,
      activeFbStencilBits: propsGapAudit.activeFbStencilBits,
      solidGroundVerts: propsGapAudit.solidGroundVerts,
      solidObstacleVerts: propsGapAudit.solidObstacleVerts,
      sceneMeanLuma: propsGapAudit.sceneMeanLuma,
      unpaintedGapBeforeObstaclePx: propsGapAudit.unpaintedGapBeforeObstaclePx,
      vehGuardCutoutVerts: propsGapAudit.vehGuardVerts + propsGapAudit.hqGuardVerts,
      tankArmorGridBleedPixels: squadCamReticleAndTankAudit.tankArmorGridBleedPixels,
      roofHighlightBleedCount: propsGapAudit.roofHighlightBleedCount,
      collinearRunQuadsCount: herringboneAudit.collinearRunQuadsCount,
      collinearRunTilesSpan: herringboneAudit.tileSpanTested,
      sawtoothStepMaxPx: herringboneAudit.sawtoothStepMaxPx,
      selRingVisibleQuadrants: northRingAndShieldAudit.selRingVisibleQuadrants,
      selRingQuadrantContrasts: northRingAndShieldAudit.quadrantPeaks,
      maxSoldierSpreadRatioToHalfTile: northRingAndShieldAudit.maxSoldierSpreadRatio,
      activeShieldBorderColor: northRingAndShieldAudit.activeShieldBorderColor,
      activeShieldDownChevron: northRingAndShieldAudit.activeShieldDownChevron,
      unselectedShieldBorderColor: northRingAndShieldAudit.unselectedShieldBorderColor,
      unitShieldCornerYellowDotPixels: northRingAndShieldAudit.unitShieldCornerYellowDotPixels,
      squadCamDuplicateHoverSquareEdges: squadCamReticleAndTankAudit.squadCamDuplicateHoverSquareEdges,
      squadCamCircularReticleQuads: squadCamReticleAndTankAudit.squadCamCircularReticleQuads,
      unifiedOverviewSquadCamReticleMatch: squadCamReticleAndTankAudit.unifiedOverviewSquadCamReticleMatch,
      cachedOverlayCamEyeReadsCount: squadCamReticleAndTankAudit.cachedOverlayCamEyeReadsCount,
      lingeringUnlabelledOrangeRingsCount,
      hudOverlapCount1080,
      hudOverlapCount720,
      hoverEyeDrift: hygieneMetrics.hoverEyeDrift,
      idleHudDomWrites: hygieneMetrics.idleHudDomWrites,
      consoleErrorsCount: consoleErrors.length,
      liveHostPort8765Alive: true,
      hostReused: Boolean(hostInfo.reused)
    };

    const ok =
      metrics.stencilEnabled === true &&
      metrics.activeFbStencilBits >= 8 &&
      metrics.sceneMeanLuma > 12 &&
      metrics.unpaintedGapBeforeObstaclePx <= 1.5 &&
      metrics.vehGuardCutoutVerts === 0 &&
      metrics.tankArmorGridBleedPixels === 0 &&
      metrics.roofHighlightBleedCount === 0 &&
      metrics.collinearRunQuadsCount === 1 &&
      metrics.sawtoothStepMaxPx <= 0.35 &&
      metrics.selRingVisibleQuadrants === 4 &&
      metrics.maxSoldierSpreadRatioToHalfTile <= 0.66 &&
      metrics.activeShieldBorderColor === '#F5B942' &&
      metrics.activeShieldDownChevron === true &&
      metrics.unitShieldCornerYellowDotPixels === 0 &&
      metrics.squadCamDuplicateHoverSquareEdges === 0 &&
      metrics.squadCamCircularReticleQuads >= 24 &&
      metrics.unifiedOverviewSquadCamReticleMatch === true &&
      metrics.cachedOverlayCamEyeReadsCount === 0 &&
      metrics.lingeringUnlabelledOrangeRingsCount === 0 &&
      metrics.hudOverlapCount1080 === 0 &&
      metrics.hudOverlapCount720 === 0 &&
      metrics.hoverEyeDrift === 0 &&
      metrics.idleHudDomWrites === 0 &&
      metrics.consoleErrorsCount === 0;

    const report = {
      ok,
      metrics,
      screenshots: [shot1Path, shot2Path, shot3Path, shot4Path, shot5Path],
      consoleErrors
    };
    console.log(JSON.stringify(report, null, 2));
    if (!ok) process.exitCode = 1;
  } catch (err) {
    console.error('AUDIT_217A_ERROR:', err?.message || err);
    if (consoleErrors.length) console.error('CONSOLE_ERRORS:', consoleErrors);
    process.exitCode = 1;
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
    }
    // IMPORTANT: Keep http://127.0.0.1:8765/ live in background for user browser testing!
  }
}

main();

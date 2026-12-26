import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_219e_verify');
const BASE_URL = 'http://127.0.0.1:8765/';

fs.mkdirSync(OUT_DIR, { recursive: true });

async function ensureHostAlive() {
  try {
    const res = await fetch(`${BASE_URL}index.html`, { signal: AbortSignal.timeout(2500) });
    if (res.ok) return { reused: true, server: null };
  } catch (_) {}
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
    '.json': 'application/json; charset=utf-8'
  };
  const server = http.createServer((req, res) => {
    const clean = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
    const full = path.join(ROOT, rel);
    if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    fs.createReadStream(full).pipe(res);
  });
  await new Promise((resolve) => server.listen(8765, '127.0.0.1', resolve));
  return { reused: false, server };
}

async function waitFrames(page, n = 12) {
  await page.evaluate(
    (cnt) =>
      new Promise((resolve) => {
        let i = 0;
        const step = () => {
          if (++i >= cnt) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    n
  );
}

async function countVisibleVButtons(page) {
  return page.evaluate(() => {
    const isVis = (el) => {
      if (!el || el.classList.contains('hidden')) return false;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return false;
      const r = el.getBoundingClientRect();
      return r.width > 4 && r.height > 4;
    };
    const btns = Array.from(document.querySelectorAll('#hud-6a button')).filter((b) => {
      if (!isVis(b)) return false;
      const kbd = b.querySelector('kbd');
      if (kbd && kbd.textContent.trim().toUpperCase() === 'V') return true;
      return b.id === 'hud6a-btn-cam' || b.id === 'hud6a-immersion-pill';
    });
    return { count: btns.length, ids: btns.map((b) => b.id) };
  });
}

async function checkHudLayout(page) {
  return page.evaluate(() => {
    const visRect = (id) => {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) return null;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return null;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return null;
      return { id, left: r.left, top: r.top, right: r.right, bottom: r.bottom };
    };
    const rectsOverlap = (a, b, pad = 2) =>
      a && b && a.left < b.right - pad && a.right > b.left + pad && a.top < b.bottom - pad && a.bottom > b.top + pad;
    const allRects = [
      'hud6a-compass', 'hud6a-immersion-pill', 'hud6a-top-right', 'hud6a-minimap-wrap',
      'hud6a-weapon-card', 'hud6a-weapons', 'hud6a-squad-strip', 'hud6a-end-turn-wrap'
    ].map(visRect).filter(Boolean);
    let hudOverlaps = 0;
    for (let i = 0; i < allRects.length; i++) {
      for (let j = i + 1; j < allRects.length; j++) {
        if (rectsOverlap(allRects[i], allRects[j], 2)) hudOverlaps++;
      }
    }
    return { hudOverlaps };
  });
}

async function main() {
  const hostInfo = await ensureHostAlive();
  const pageErrors = [];
  const consoleErrors = [];
  const metrics = {};

  const cssText = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  metrics.cssHasCount = (cssText.match(/:has\s*\(/g) || []).length;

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

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();

    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(`${BASE_URL}index.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 25000 });

    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        playerFaction: 'blue',
        aiDifficulty: 'medium',
        weather: 'clear',
        lang: 'ru',
        skipIntro: true,
        skipFlyover: true,
        skipBriefing: true
      });
    });
    await page.waitForFunction(
      () => {
        const l = window.__gzLoop;
        return Boolean(l && l.inGame && l.state && l.renderer?.renderer3d?._buildings?.length > 10);
      },
      { timeout: 25000 }
    );
    await waitFrames(page, 10);
    await page.evaluate(() => {
      const btn = document.querySelector('#briefing-start-btn, #btn-briefing-start, #btn-start-operation, .briefing-start-btn');
      if (btn) btn.click();
      window.__gzLoop?.ui?.hideBriefing?.();
    });
    await page.keyboard.press('Enter').catch(() => {});
    await waitFrames(page, 14);

    // =========================================================================
    // REGRESSION: Perimeter (ШТАБ, МН-1/МН-2, ТНК-1) + Single [V] button check + Idle DOM writes
    // =========================================================================
    const perimReg = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const assList = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sht2 = assList[1] || assList[0];
      const tnk1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const hq = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
      const mortars = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
      if (sht2) app.selectUnitById(sht2.uid);
      r3d._overlaySig = '';
      app.renderer.render(s, app.uiState);

      const perimMask = r3d._scratchFlatPerimMask;
      const gW = s.width || 18;
      const gH = s.height || 14;
      const countInternalWhiteEdgesAround = (gx, gy) => {
        if (!perimMask || gx == null || gy == null) return 0;
        const selfIn = perimMask[gy * gW + gx] === 1;
        let edges = 0;
        if (gy > 0 && (perimMask[(gy - 1) * gW + gx] === 1) !== selfIn) edges++;
        if (gy + 1 < gH && (perimMask[(gy + 1) * gW + gx] === 1) !== selfIn) edges++;
        if (gx > 0 && (perimMask[gy * gW + (gx - 1)] === 1) !== selfIn) edges++;
        if (gx + 1 < gW && (perimMask[gy * gW + (gx + 1)] === 1) !== selfIn) edges++;
        return edges;
      };
      const hqBunkerWhitePerimEdgesCount = hq ? countInternalWhiteEdgesAround(hq.x, hq.y) : 0;
      let rearMortarWhitePocketEdgesCount = 0;
      for (const m of mortars) {
        if (m.y >= gH - 2 && perimMask) {
          const nIn = m.y > 0 && perimMask[(m.y - 1) * gW + m.x] === 1;
          const wIn = m.x > 0 && perimMask[m.y * gW + (m.x - 1)] === 1;
          const eIn = m.x + 1 < gW && perimMask[m.y * gW + (m.x + 1)] === 1;
          if ((nIn ? 1 : 0) + (wIn ? 1 : 0) + (eIn ? 1 : 0) >= 2 && perimMask[m.y * gW + m.x] !== 1) {
            rearMortarWhitePocketEdgesCount += countInternalWhiteEdgesAround(m.x, m.y);
          }
        }
      }
      const sht2StartPerimSwallowsTnk1 = Boolean(perimMask && tnk1 && perimMask[tnk1.y * gW + tnk1.x] === 1);

      let selectedUnitShieldYellowPixels = 0;
      const c2d = app.renderer?.canvas;
      const ctx2d = c2d?.getContext('2d');
      if (ctx2d && sht2 && r3d?.projectTileToScreen) {
        const spA = r3d.projectTileToScreen(s, sht2.x, sht2.y, 1.85);
        if (spA && spA.visible) {
          const dpr = window.devicePixelRatio || 1;
          const x0 = Math.max(0, Math.round((spA.x - 18) * dpr));
          const y0 = Math.max(0, Math.round((spA.y - 18) * dpr));
          const dA = ctx2d.getImageData(x0, y0, 36, 36).data;
          for (let i = 0; i < dA.length; i += 4) {
            if (dA[i] > 210 && dA[i + 1] > 155 && dA[i + 2] < 95) selectedUnitShieldYellowPixels++;
          }
        }
      }
      return {
        hqBunkerWhitePerimEdgesCount,
        rearMortarWhitePocketEdgesCount,
        sht2StartPerimSwallowsTnk1,
        selectedUnitShieldYellowPixels
      };
    });

    // Check simultaneousVisibleVButtonsCount across ШТ-1, ТНК-1, РЭБ in Overview
    let maxVisibleVButtons = 0;
    for (const typeId of ['ass', 'tnk', 'ew']) {
      await page.evaluate((tid) => {
        const app = window.__gzLoop;
        const u = app.state.units.find((x) => x && x.alive && x.team === 'player' && x.typeId === tid);
        if (u) app.selectUnitById(u.uid, { fromSquadStrip: true });
        app.ui.updateHud(app.state, app.uiState);
      }, typeId);
      await waitFrames(page, 4);
      const vb = await countVisibleVButtons(page);
      if (vb.count > maxVisibleVButtons) maxVisibleVButtons = vb.count;
    }

    // Idle HUD DOM writes check
    await waitFrames(page, 22);
    const idleHudDomWrites = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const hudIds = ['hud6a-weapon-card', 'hud6a-weapons', 'hud6a-squad-strip', 'hud6a-end-turn-wrap', 'hud6a-compass', 'hud6a-immersion-pill'];
          const hudEls = hudIds.map((id) => document.getElementById(id)).filter(Boolean);
          let writes = 0;
          const obs = new MutationObserver((muts) => { writes += muts.length; });
          for (const el of hudEls) obs.observe(el, { subtree: true, attributes: true, childList: true, characterData: true });
          let f = 0;
          const tick = () => {
            if (++f >= 15) { obs.disconnect(); resolve(writes); }
            else requestAnimationFrame(tick);
          };
          requestAnimationFrame(tick);
        })
    );

    // =========================================================================
    // NODE 1: Dark-Ash Organic Smoke + True 3D DEPTH_TEST for Arty & Enemy EW Dome (0 roof/wall bleed!)
    // =========================================================================
    const node1Setup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (sht1) {
        sht1.x = 7;
        sht1.y = 7;
        sht1.ap = 5;
        app.selectUnitById(sht1.uid);
      }
      for (let gy = 0; gy < s.height; gy++) {
        for (let gx = 0; gx < s.width; gx++) {
          if (s.fog?.player?.[gy]?.[gx] != null) s.fog.player[gy][gx] = 0;
        }
      }
      const enemyEw = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'ew' || u.typeId === 'rer_station'));
      const ewX = 9;
      const ewY = 5;
      if (enemyEw) {
        enemyEw.x = ewX;
        enemyEw.y = ewY;
        enemyEw.spotted = true;
      }
      s.ewZones = [{ x: ewX, y: ewY, radius: 3, team: 'enemy', unitUid: enemyEw?.uid ?? 99999, active: true, detectedByPlayer: true }];
      s.pendingTelegraphs = [
        {
          sourceUid: 9001,
          team: 'enemy',
          tx: 8,
          ty: 8,
          impactTurn: s.turn || 1,
          impactTiles: [
            { x: 7, y: 7 }, { x: 8, y: 7 }, { x: 9, y: 7 },
            { x: 7, y: 8 }, { x: 8, y: 8, isCenter: true }, { x: 9, y: 8 },
            { x: 7, y: 9 }, { x: 8, y: 9 }, { x: 9, y: 9 }
          ]
        }
      ];
      s.smokeTiles = [{ x: 10, y: 7, turnsLeft: 2 }, { x: 10, y: 8, turnsLeft: 2 }];
      app._focusOverviewOnTileOptical?.(s, 8.8, 6.6, true, 0.45, 0.08);
      if (r3d.camera) {
        r3d.camera.distance = 22.0;
        r3d.camera.goalDistance = 22.0;
      }
      r3d._overlaySig = '';
      r3d._artyTelegraphsSig = '';
      r3d._enemyEwDomeSig = '';
      app.renderer.render(s, app.uiState);
      return { ewX, ewY, ewR: 3 };
    });
    await waitFrames(page, 16);

    const node1Metrics = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(s, app.uiState);
      const gl = r3d.gl;
      const w = gl.drawingBufferWidth;
      const h = gl.drawingBufferHeight;
      const fullPx = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, fullPx);

      const sampleBoxStats = (sx, sy, rad = 16) => {
        const cx = Math.round(sx);
        const cy = Math.round(h - 1 - sy);
        let sumL = 0, maxL = 0, cnt = 0, redPx = 0;
        for (let dy = -rad; dy <= rad; dy++) {
          const py = cy + dy;
          if (py < 0 || py >= h) continue;
          for (let dx = -rad; dx <= rad; dx++) {
            const px = cx + dx;
            if (px < 0 || px >= w) continue;
            const idx = (py * w + px) * 4;
            const r = fullPx[idx], g = fullPx[idx + 1], b = fullPx[idx + 2];
            const lum = 0.299 * r + 0.587 * g + 0.114 * b;
            sumL += lum;
            if (lum > maxL) maxL = lum;
            cnt++;
            if (r - Math.max(g, b) > 36 && r > 95) redPx++;
          }
        }
        return { meanLuma: cnt ? sumL / cnt : 0, maxLuma: maxL, redPx };
      };

      // 1) Smoke tile real pixel stats (sampling inner 17x17px smoke cloud core on open street tiles (10,7) & (10,8))
      const spSm0 = r3d.camera.projectToScreen((10 + 0.5) * 2.0, 0.45, (7 + 0.5) * 2.0, r3d.viewW, r3d.viewH);
      const spSm1 = r3d.camera.projectToScreen((10 + 0.5) * 2.0, 0.45, (8 + 0.5) * 2.0, r3d.viewW, r3d.viewH);
      const spRef = r3d.camera.projectToScreen((10 + 0.5) * 2.0, 0.05, (9 + 0.5) * 2.0, r3d.viewW, r3d.viewH);
      const st0 = spSm0?.visible ? sampleBoxStats(spSm0.x, spSm0.y, 8) : { meanLuma: 0, maxLuma: 0 };
      const st1 = spSm1?.visible ? sampleBoxStats(spSm1.x, spSm1.y, 8) : { meanLuma: 0, maxLuma: 0 };
      const stRef = spRef?.visible ? sampleBoxStats(spRef.x, spRef.y, 14) : { meanLuma: 25 };
      const meanSmokeTileLuma = +((st0.meanLuma + st1.meanLuma) * 0.5).toFixed(1);
      const maxSmokePixelLuma = Math.round(Math.max(st0.maxLuma, st1.maxLuma));
      const smokeCloudLumaDeltaOverAsphalt = Math.round(meanSmokeTileLuma - stRef.meanLuma);

      // 2) Scan roofs and upper floors (y >= 3.0m) of uncut full-height buildings around arty courtyard & EW dome for red overlay bleed!
      let artyRedPixelsOnUpperBuildingWallsOrRoofs = 0;
      let ewDomeRedPixelsOnBuildingRoofs = 0;
      for (const b of r3d._buildings || []) {
        if (!b || (b.currentCut || 0) > 0.1 || (b.fullHeight || 0) < 3.2) continue;
        // Check buildings adjacent to arty box (7..9, 6..8)
        const nearArty = b.gx >= 6 && b.gx <= 10 && b.gy >= 5 && b.gy <= 9;
        // Check buildings intersecting EW ring radius (r = 3.35 tiles around 9,5)
        const dEw = Math.hypot(b.gx - info.ewX, b.gy - info.ewY);
        const nearEw = dEw >= 2.0 && dEw <= 4.5;
        if (nearArty) {
          const spWall = r3d.camera.projectToScreen(b.wx, b.wy + Math.min(b.fullHeight - 0.3, 3.6), b.wz, r3d.viewW, r3d.viewH);
          if (spWall?.visible) {
            artyRedPixelsOnUpperBuildingWallsOrRoofs += sampleBoxStats(spWall.x, spWall.y, 10).redPx;
          }
        }
        if (nearEw) {
          const spRoof = r3d.camera.projectToScreen(b.wx, b.wy + b.fullHeight, b.wz, r3d.viewW, r3d.viewH);
          if (spRoof?.visible) {
            ewDomeRedPixelsOnBuildingRoofs += sampleBoxStats(spRoof.x, spRoof.y, 10).redPx;
          }
        }
      }

      // 3) Check arty courtyard ground perimeter continuity over low ruins (actual non-building courtyard edges: x=14..18, z=14..20)
      const courtyardSides = [
        { x0: 14, z0: 14, x1: 18, z1: 14 },
        { x0: 14, z0: 20, x1: 18, z1: 20 },
        { x0: 14, z0: 14, x1: 14, z1: 20 }
      ];
      let solidCourtyardSides = 0;
      const courtyardSideHits = [];
      for (const sd of courtyardSides) {
        let hits = 0;
        for (let k = 1; k <= 12; k++) {
          const u = k / 13;
          const wxS = sd.x0 + (sd.x1 - sd.x0) * u;
          const wzS = sd.z0 + (sd.z1 - sd.z0) * u;
          const spLo = r3d.camera.projectToScreen(wxS, 0.08, wzS, r3d.viewW, r3d.viewH);
          const spHi = r3d.camera.projectToScreen(wxS, 0.88, wzS, r3d.viewW, r3d.viewH);
          const hitLo = spLo?.visible && sampleBoxStats(spLo.x, spLo.y, 6).redPx >= 2;
          const hitHi = spHi?.visible && sampleBoxStats(spHi.x, spHi.y, 6).redPx >= 2;
          if (hitLo || hitHi) hits++;
        }
        courtyardSideHits.push(hits);
        if (hits >= 4) solidCourtyardSides++;
      }

      // 4) Count visible red dashes of Enemy EW Dome on open streets/courtyards around the station
      const ewCx = (info.ewX + 0.5) * 2.0;
      const ewCz = (info.ewY + 0.5) * 2.0;
      const ewRWorld = (info.ewR + 0.35) * 2.0;
      let ewDomeGroundVisibleDashCount = 0;
      for (let di = 0; di < 84; di++) {
        const ang = ((di + 0.26) / 84) * Math.PI * 2;
        const wx = ewCx + Math.cos(ang) * ewRWorld;
        const wz = ewCz + Math.sin(ang) * ewRWorld;
        const sp = r3d.camera.projectToScreen(wx, 0.072, wz, r3d.viewW, r3d.viewH);
        if (sp?.visible && sp.x >= 4 && sp.x < r3d.viewW - 4 && sp.y >= 4 && sp.y < r3d.viewH - 4) {
          if (sampleBoxStats(sp.x, sp.y, 4).redPx >= 1) ewDomeGroundVisibleDashCount++;
        }
      }

      return {
        meanSmokeTileLuma,
        maxSmokePixelLuma,
        smokeCloudLumaDeltaOverAsphalt,
        asphaltRefLuma: Math.round(stRef.meanLuma),
        artyRedPixelsOnUpperBuildingWallsOrRoofs,
        courtyardSideHits,
        artyInternalRuinFragmentation: solidCourtyardSides < 3,
        ewDomeRedPixelsOnBuildingRoofs,
        ewDomeGroundVisibleDashCount
      };
    }, node1Setup);
    await page.screenshot({ path: path.join(OUT_DIR, '219e_courtyard_dark_ash_smoke_depth_tested_arty_and_ew_dome_off_roofs.png') });
    metrics.node1_smokeArtyEw = node1Metrics;

    // =========================================================================
    // NODE 2A: SquadCam Infantry — 0 wall-occluded enemy shields, 4/4 soldiers in frame, readable ambush facade
    // =========================================================================
    const node2InfSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      s.pendingTelegraphs = [];
      s.smokeTiles = [];
      s.ewZones = [];
      const isWalk = (tile) => tile && (tile.type === 'road' || tile.type === 'grass' || tile.type === 'crater' || tile.type === 'trench' || tile.type === 'ruins');
      const isBldg = (tile) => tile && (tile.type === 'building' || tile.type === 'urban_block');
      let ambBldg = null, streetTile = null, leftWallBldg = null;
      for (let gy = 2; gy <= s.height - 5 && !ambBldg; gy++) {
        for (let gx = 3; gx <= s.width - 3 && !ambBldg; gx++) {
          if (isBldg(s.grid[gy]?.[gx]) && isWalk(s.grid[gy + 1]?.[gx]) && isWalk(s.grid[gy + 2]?.[gx]) && isBldg(s.grid[gy + 1]?.[gx - 1])) {
            ambBldg = { x: gx, y: gy };
            streetTile = { x: gx, y: gy + 2 };
            leftWallBldg = { x: gx - 1, y: gy + 1 };
          }
        }
      }
      const sht = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const eInf = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
      const eTnk = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc'));
      if (sht && eInf && ambBldg) {
        sht.x = streetTile.x; sht.y = streetTile.y; sht.ap = 5; sht.hp = sht.maxHp || 75;
        eInf.x = ambBldg.x; eInf.y = ambBldg.y; eInf.ambushRevealed = true;
        s.grid[ambBldg.y][ambBldg.x].hasAmbush = true;
        // Place enemy tank behind the solid brick building on the left (should be occluded by the brick wall!)
        if (eTnk && leftWallBldg) {
          eTnk.x = Math.max(0, leftWallBldg.x - 1);
          eTnk.y = Math.max(0, leftWallBldg.y - 1);
          eTnk.spotted = true;
        }
        app.selectUnitById(sht.uid);
        if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
        if (r3d._squadCam) {
          r3d._squadCam.curForwardYaw = Math.PI * 0.5;
          r3d._squadCam.freeYaw = Math.PI * 0.5;
          r3d._squadCam.yawOffset = 0;
          r3d._squadCam.targetYawOffset = 0;
        }
        r3d._overlaySig = '';
        r3d._ambushHexHash = -1;
        app.renderer.render(s, app.uiState);
      }
      return { ambBldg, streetTile, eTnkUid: eTnk?.uid ?? null };
    });
    await waitFrames(page, 22);

    const vbSqInf = await countVisibleVButtons(page);
    if (vbSqInf.count > maxVisibleVButtons) maxVisibleVButtons = vbSqInf.count;

    const node2InfMetrics = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(s, app.uiState);
      const vw = r3d.viewW || window.innerWidth;
      const vh = r3d.viewH || window.innerHeight;

      // 1) Check wall-occluded enemy shields drawn in SquadCam
      let squadCamWallOccludedEnemyShieldsCount = 0;
      const markers = app.renderer._lastRenderedUnitMarkers || app.renderer._lastMarkerStats?.renderedUnits || null;
      if (info.eTnkUid != null) {
        const eTnk = s.units.find((u) => u && u.uid === info.eTnkUid);
        if (eTnk) {
          const eWx = (eTnk.x + 0.5) * 2.0;
          const eWz = (eTnk.y + 0.5) * 2.0;
          const eGy = r3d._sampleGroundY ? r3d._sampleGroundY(eWx, eWz) : 0;
          const occHi = r3d.isWorldPointOccludedBySolidBuilding?.(s, eWx, eGy + 1.35, eWz, eTnk.x, eTnk.y);
          const occLo = r3d.isWorldPointOccludedBySolidBuilding?.(s, eWx, eGy + 0.85, eWz, eTnk.x, eTnk.y);
          if (occHi && occLo) {
            const spE = r3d.projectTileToScreen(s, eTnk.x, eTnk.y, 1.85);
            if (spE?.visible && spE.x >= 0 && spE.x < vw && spE.y >= 0 && spE.y < vh) {
              // Verify 0 red shield pixels on 2D canvas at projected occluded enemy position!
              const ctx2d = app.renderer?.canvas?.getContext('2d');
              if (ctx2d) {
                const dpr = window.devicePixelRatio || 1;
                const x0 = Math.max(0, Math.round((spE.x - 16) * dpr));
                const y0 = Math.max(0, Math.round((spE.y - 16) * dpr));
                const d = ctx2d.getImageData(x0, y0, 32, 32).data;
                let redShieldPx = 0;
                for (let i = 0; i < d.length; i += 4) {
                  if (d[i] > 160 && d[i + 1] < 80 && d[i + 2] < 80 && d[i + 3] > 120) redShieldPx++;
                }
                if (redShieldPx > 8) squadCamWallOccludedEnemyShieldsCount++;
              }
            }
          }
        }
      }

      // 2) Count live squad soldiers visible in frame above bottom HUD (yScreen <= H - 118) using exact live 3D soldier positions
      let visibleSquadSoldiersInFrameCount = 0;
      const selSqU = s.units.find((u) => u && u.uid === s.selectedUnitId);
      const muzRec = selSqU ? r3d._liveSquadMuzzles?.get?.(selSqU.uid) : null;
      const soldierCoords = [];
      const sCount = muzRec ? Math.min(4, muzRec.count || 0) : 0;
      for (let i = 0; i < sCount; i++) {
        const spS = r3d.camera.projectToScreen(muzRec.x[i], muzRec.y[i], muzRec.z[i], vw, vh);
        const inFrame = Boolean(spS && spS.visible && spS.x >= 24 && spS.x <= vw - 24 && spS.y >= 60 && spS.y <= vh - 118);
        soldierCoords.push({ x: Math.round(spS?.x || -1), y: Math.round(spS?.y || -1), inFrame });
        if (inFrame) visibleSquadSoldiersInFrameCount++;
      }

      // 3) Measure ambush facade horizontal crimson span & neon hot pixels
      const gl = r3d.gl;
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      let ambushVisibleFacadeSpanPx = 0;
      let ambushPlinthNeonHotPixelsCount = 0;
      let squadForegroundHazeVeilDetected = false;
      if (gl && info.ambBldg && r3d.camera?.projectToScreen) {
        const spAmb = r3d.camera.projectToScreen((info.ambBldg.x + 0.5) * 2.0, 1.15, (info.ambBldg.y + 1.0) * 2.0, vw, vh);
        if (spAmb?.visible) {
          const x0 = Math.max(0, Math.round(spAmb.x - 260));
          const y0 = Math.max(0, Math.round(h - 1 - (spAmb.y + 150)));
          const bw = Math.min(w - x0, 520);
          const bh = Math.min(h - y0, 300);
          if (bw > 0 && bh > 0) {
            const px = new Uint8Array(bw * bh * 4);
            gl.readPixels(x0, y0, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, px);
            let minRx = 99999, maxRx = -1;
            for (let row = 0; row < bh; row++) {
              for (let col = 0; col < bw; col++) {
                const idx = (row * bw + col) * 4;
                const r = px[idx], g = px[idx + 1], b = px[idx + 2];
                if (r >= 62 && r > g * 1.45 && r > b * 1.35) {
                  if (col < minRx) minRx = col;
                  if (col > maxRx) maxRx = col;
                }
                if (r > 210 && g < 60 && b < 60) ambushPlinthNeonHotPixelsCount++;
              }
            }
            if (maxRx > minRx) ambushVisibleFacadeSpanPx = maxRx - minRx;
          }
        }
        // Check foreground blue-grey haze veil regression
        const bwH = 420, bhH = 140;
        const x0H = Math.round((w - bwH) * 0.5), y0H = Math.round(h * 0.14);
        const pxH = new Uint8Array(bwH * bhH * 4);
        gl.readPixels(x0H, y0H, bwH, bhH, gl.RGBA, gl.UNSIGNED_BYTE, pxH);
        let blueHaze = 0;
        for (let i = 0; i < pxH.length; i += 4) {
          const r = pxH[i], g = pxH[i + 1], b = pxH[i + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          if (b > 72 && b - r > 18 && lum > 55 && lum < 115) blueHaze++;
        }
        squadForegroundHazeVeilDetected = (blueHaze / (bwH * bhH)) > 0.35;
      }

      return {
        squadCamWallOccludedEnemyShieldsCount,
        visibleSquadSoldiersInFrameCount,
        soldierCoords,
        ambushVisibleFacadeSpanPx,
        ambushPlinthNeonHotPixelsCount,
        squadForegroundHazeVeilDetected
      };
    }, node2InfSetup);
    await page.screenshot({ path: path.join(OUT_DIR, '219e_squadcam_4_soldiers_no_wall_xray_enemy_shield_clear_ambush.png') });
    metrics.node2a_squadcamInfantry = node2InfMetrics;

    // =========================================================================
    // NODE 2B: Tank Corridor 90 deg Turn — 0 Orphan Floating Lamp Cones + Aimed 125mm Barrel
    // =========================================================================
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      let corr = null;
      for (let gy = 4; gy <= s.height - 5 && !corr; gy++) {
        for (let gx = 2; gx <= s.width - 3 && !corr; gx++) {
          const t = s.grid[gy]?.[gx];
          const isB = (x) => x && (x.type === 'building' || x.type === 'urban_block');
          if (t && t.type === 'road' && isB(s.grid[gy]?.[gx - 1]) && isB(s.grid[gy]?.[gx + 1])) {
            corr = { x: gx, y: gy };
          }
        }
      }
      if (tnk && corr) { tnk.x = corr.x; tnk.y = corr.y; }
      if (tnk) {
        app.selectUnitById(tnk.uid);
        if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
        r3d.adjustSquadCamOrbit?.(Math.PI * 0.5, 0);
        r3d._overlaySig = '';
        app.renderer.render(s, app.uiState);
      }
    });
    await waitFrames(page, 24);

    const vbSqTnk = await countVisibleVButtons(page);
    if (vbSqTnk.count > maxVisibleVButtons) maxVisibleVButtons = vbSqTnk.count;

    const node2TankMetrics = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(app.state, app.uiState);
      const bw = r3d._lastSelectedTankBarrelWorld;
      let tankTurretToCameraYawDeltaDeg = 999;
      if (bw) {
        let dYaw = bw.turretWorldYaw - bw.camForwardYaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw <= -Math.PI) dYaw += Math.PI * 2;
        tankTurretToCameraYawDeltaDeg = +Math.abs(dYaw * (180 / Math.PI)).toFixed(2);
      }
      // Verify 0 active lamp cones closer than 4.8m or attached to culled buildings/off-frustum poles
      let orphanFloatingLampConesInSquadCam = 0;
      const eye = r3d.camera?.eyePos || [0, 0, 0];
      const activeLamps = r3d._activeLampsScratch || [];
      for (const lp of activeLamps) {
        if (!lp) continue;
        const d = Math.hypot(lp.x - eye[0], lp.z - eye[2]);
        const sp = r3d.camera?.projectToScreen?.(lp.x, lp.bulbY ?? lp.y, lp.z, r3d.viewW, r3d.viewH);
        const outOfFrame = !sp || !sp.visible || sp.x < 16 || sp.x > r3d.viewW - 16 || sp.y < 6 || sp.y > r3d.viewH - 16;
        const hKey = Number.isFinite(lp.hostGx) ? (lp.hostGx * 1024 + lp.hostGy) : -1;
        const onCulled = hKey >= 0 && (r3d._squadNearCameraFullCullKeys?.has?.(hKey) || r3d._squadOrbitCutKeys?.has?.(hKey));
        if (d < 4.75 || outOfFrame || onCulled) orphanFloatingLampConesInSquadCam++;
      }
      return {
        orphanFloatingLampConesInSquadCam,
        activeLampCones: r3d._activeLampConeCount || 0,
        tankTurretToCameraYawDeltaDeg
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '219e_squadcam_tank_corridor_aimed_barrel_zero_floating_lamp_cones.png') });
    metrics.node2b_squadcamTank = node2TankMetrics;

    // =========================================================================
    // NODE 3A: SquadCam inside Occupied Ruin -> Parapets Auto-Cut across all 4 Q/E Directions
    // =========================================================================
    const ruinTile = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      let rt = null;
      for (let gy = 4; gy <= s.height - 4 && !rt; gy++) {
        for (let gx = 4; gx <= s.width - 4 && !rt; gx++) {
          if (s.grid[gy]?.[gx]?.type === 'ruins') rt = { x: gx, y: gy };
        }
      }
      const sht = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (sht && rt) {
        sht.x = rt.x;
        sht.y = rt.y;
        app.selectUnitById(sht.uid);
        if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
        r3d._overlaySig = '';
        app.renderer.render(s, app.uiState);
      }
      return rt;
    });
    await waitFrames(page, 16);
    let ruinBlockedDirs = 0;
    for (let dir = 0; dir < 4; dir++) {
      if (dir > 0) {
        await page.evaluate(() => {
          window.__gzLoop.renderer.renderer3d.adjustSquadCamOrbit?.(Math.PI * 0.5, 0);
        });
        await waitFrames(page, 14);
      }
      const dirOk = await page.evaluate(() => {
        const app = window.__gzLoop;
        const r3d = app.renderer.renderer3d;
        app.renderer.render(app.state, app.uiState);
        return Boolean(r3d._lastOccupiedRuinParapetCutActive);
      });
      if (!dirOk) ruinBlockedDirs++;
      if (dir === 0) {
        await page.screenshot({ path: path.join(OUT_DIR, '219e_squadcam_inside_occupied_ruin_unobstructed_street_aim.png') });
      }
    }
    const occupiedRuinOutwardViewBlockedRatio = +(ruinBlockedDirs / 4).toFixed(2);

    // Exit SquadCam for Overview Left-Flank Pan + Viewport Layout checks
    await page.evaluate(() => {
      const app = window.__gzLoop;
      if (app.renderer.renderer3d.isSquadCamActive?.()) app.toggleSquadCam?.();
    });
    await waitFrames(page, 14);

    // =========================================================================
    // NODE 3B: Overview Far-Left Flank (`tileX = 1`) Centered + 0 East/West Void Pixels
    // =========================================================================
    const leftFlankSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      let leftTile = null;
      for (let gy = 5; gy <= 11 && !leftTile; gy++) {
        const tt = s.grid[gy]?.[1]?.type;
        if (tt === 'road' || tt === 'grass' || tt === 'crater') leftTile = { x: 1, y: gy };
      }
      const sht = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (sht && leftTile) {
        sht.x = leftTile.x;
        sht.y = leftTile.y;
        app.selectUnitById(sht.uid);
        app._focusOverviewOnTileOptical?.(s, leftTile.x, leftTile.y, true, 0.50, 0.0);
        if (r3d.camera) {
          r3d.camera.distance = 20.0;
          r3d.camera.goalDistance = 20.0;
          r3d._clampBakhmutOverviewBounds?.(s, r3d.viewW, r3d.viewH, true);
        }
        r3d._overlaySig = '';
        app.renderer.render(s, app.uiState);
      }
      return leftTile;
    });
    await waitFrames(page, 16);

    const leftFlankMetrics = await page.evaluate((lt) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(s, app.uiState);
      const sp = lt ? r3d.projectTileToScreen(s, lt.x, lt.y, 0.5) : null;
      const leftFlankUnitScreenXRatio = sp?.visible ? +(sp.x / Math.max(1, r3d.viewW)).toFixed(3) : -1;

      // Helper: count pure black/void background pixels along the left/right 12% vertical edge strip (y = 35%..75% ground zone)
      const countSideVoid = (side) => {
        const gl = r3d.gl;
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const bw = Math.round(w * 0.08);
        const bh = Math.round(h * 0.35);
        const x0 = side === 'west' ? 0 : (w - bw);
        const y0 = Math.round(h * 0.25);
        const px = new Uint8Array(bw * bh * 4);
        gl.readPixels(x0, y0, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, px);
        let pureVoid = 0;
        for (let i = 0; i < px.length; i += 4) {
          // True clear-color void has R<=4, G<=5, B<=8 (skyClear nocturnal is ~5,7,10; buildings/asphalt are brighter)
          if (px[i] <= 3 && px[i + 1] <= 4 && px[i + 2] <= 6) pureVoid++;
        }
        return pureVoid;
      };

      const westVoid = countSideVoid('west');
      return { leftFlankUnitScreenXRatio, westVoid };
    }, leftFlankSetup);
    await page.screenshot({ path: path.join(OUT_DIR, '219e_overview_far_left_flank_centered_comfortable_pan_no_void.png') });

    // Also test East clamp limit for void pixels
    const eastVoid = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      if (r3d.camera) {
        r3d.camera.goalX = (s.width - 1) * 2.0;
        r3d.camera.targetX = (s.width - 1) * 2.0;
        r3d._clampBakhmutOverviewBounds?.(s, r3d.viewW, r3d.viewH, true);
      }
      app.renderer.render(s, app.uiState);
      const gl = r3d.gl;
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const bw = Math.round(w * 0.08), bh = Math.round(h * 0.35);
      const px = new Uint8Array(bw * bh * 4);
      gl.readPixels(w - bw, Math.round(h * 0.25), bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let pureVoid = 0;
      for (let i = 0; i < px.length; i += 4) {
        if (px[i] <= 3 && px[i + 1] <= 4 && px[i + 2] <= 6) pureVoid++;
      }
      return pureVoid;
    });

    metrics.node3_ruinsPanSingleV = {
      occupiedRuinOutwardViewBlockedRatio,
      leftFlankUnitScreenXRatio: leftFlankMetrics.leftFlankUnitScreenXRatio,
      eastWestOverviewVoidPixels: leftFlankMetrics.westVoid + eastVoid,
      simultaneousVisibleVButtonsCount: maxVisibleVButtons
    };

    // =========================================================================
    // VIEWPORT HUD LAYOUT CHECKS (1920x1080 & 1280x720)
    // =========================================================================
    const layout1080 = await checkHudLayout(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 14);
    const layout720 = await checkHudLayout(page);

    metrics.regressions = {
      hqBunkerWhitePerimEdgesCount: perimReg.hqBunkerWhitePerimEdgesCount,
      rearMortarWhitePocketEdgesCount: perimReg.rearMortarWhitePocketEdgesCount,
      sht2StartPerimSwallowsTnk1: perimReg.sht2StartPerimSwallowsTnk1,
      squadForegroundHazeVeilDetected: node2InfMetrics.squadForegroundHazeVeilDetected,
      hudOverlapCount1080: layout1080.hudOverlaps,
      hudOverlapCount720: layout720.hudOverlaps,
      selectedUnitShieldYellowPixels: perimReg.selectedUnitShieldYellowPixels,
      idleHudDomWrites,
      consoleErrorsCount: consoleErrors.length + pageErrors.length,
      cssHasCount: metrics.cssHasCount
    };
    if (pageErrors.length) metrics.pageErrorSamples = pageErrors.slice(0, 5);
    if (consoleErrors.length) metrics.consoleErrorSamples = consoleErrors.slice(0, 5);

    const ok =
      metrics.regressions.cssHasCount === 0 &&
      metrics.regressions.consoleErrorsCount === 0 &&
      metrics.regressions.hqBunkerWhitePerimEdgesCount === 0 &&
      metrics.regressions.rearMortarWhitePocketEdgesCount === 0 &&
      metrics.regressions.sht2StartPerimSwallowsTnk1 === false &&
      metrics.regressions.squadForegroundHazeVeilDetected === false &&
      metrics.regressions.hudOverlapCount1080 === 0 &&
      metrics.regressions.hudOverlapCount720 === 0 &&
      metrics.regressions.selectedUnitShieldYellowPixels === 0 &&
      metrics.regressions.idleHudDomWrites === 0 &&
      metrics.node1_smokeArtyEw.meanSmokeTileLuma >= 44 &&
      metrics.node1_smokeArtyEw.meanSmokeTileLuma <= 74 &&
      metrics.node1_smokeArtyEw.maxSmokePixelLuma <= 94 &&
      metrics.node1_smokeArtyEw.smokeCloudLumaDeltaOverAsphalt >= 16 &&
      metrics.node1_smokeArtyEw.smokeCloudLumaDeltaOverAsphalt <= 46 &&
      metrics.node1_smokeArtyEw.artyRedPixelsOnUpperBuildingWallsOrRoofs === 0 &&
      metrics.node1_smokeArtyEw.artyInternalRuinFragmentation === false &&
      metrics.node1_smokeArtyEw.ewDomeRedPixelsOnBuildingRoofs === 0 &&
      metrics.node1_smokeArtyEw.ewDomeGroundVisibleDashCount >= 14 &&
      metrics.node2a_squadcamInfantry.squadCamWallOccludedEnemyShieldsCount === 0 &&
      metrics.node2a_squadcamInfantry.visibleSquadSoldiersInFrameCount === 4 &&
      metrics.node2a_squadcamInfantry.ambushVisibleFacadeSpanPx >= 75 &&
      metrics.node2a_squadcamInfantry.ambushPlinthNeonHotPixelsCount === 0 &&
      metrics.node2b_squadcamTank.orphanFloatingLampConesInSquadCam === 0 &&
      metrics.node2b_squadcamTank.tankTurretToCameraYawDeltaDeg <= 5.0 &&
      metrics.node3_ruinsPanSingleV.occupiedRuinOutwardViewBlockedRatio === 0 &&
      metrics.node3_ruinsPanSingleV.leftFlankUnitScreenXRatio >= 0.38 &&
      metrics.node3_ruinsPanSingleV.leftFlankUnitScreenXRatio <= 0.62 &&
      metrics.node3_ruinsPanSingleV.eastWestOverviewVoidPixels === 0 &&
      metrics.node3_ruinsPanSingleV.simultaneousVisibleVButtonsCount <= 1;

    console.log(JSON.stringify({ ok, ...metrics }, null, 2));
    if (!ok) process.exitCode = 1;
  } finally {
    await browser.close();
    if (!hostInfo.reused && hostInfo.server) {
      hostInfo.server.close();
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

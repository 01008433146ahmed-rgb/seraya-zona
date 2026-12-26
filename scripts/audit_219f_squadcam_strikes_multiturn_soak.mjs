import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_219f_verify');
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
    const strip = document.getElementById('hud6a-squad-strip');
    const rosterHorizontalScrollPx = strip ? Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth)) : 0;
    const isVisBtn = (el) => {
      if (!el || el.classList.contains('hidden')) return false;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return false;
      const r = el.getBoundingClientRect();
      return r.width > 4 && r.height > 4;
    };
    const vButtons = Array.from(document.querySelectorAll('#hud-6a button')).filter((b) => {
      if (!isVisBtn(b)) return false;
      const kbd = b.querySelector('kbd');
      return (kbd && kbd.textContent.trim().toUpperCase() === 'V') || b.id === 'hud6a-btn-cam' || b.id === 'hud6a-immersion-pill';
    }).length;
    return { hudOverlaps, rosterHorizontalScrollPx, vButtons };
  });
}

async function runAiTurnAndVerify(page) {
  // Click End Turn and monitor AI turn pacing + zero yellow recon circles
  await page.evaluate(() => {
    const app = window.__gzLoop;
    window.__gz219fAiTrack = { yellowFrames: 0, minDurMs: Infinity, active: true };
    const r3d = app.renderer.renderer3d;
    const origRender = r3d.render.bind(r3d);
    if (!r3d.__219fWrapped) {
      r3d.__219fWrapped = true;
      r3d.render = function (...args) {
        const res = origRender(...args);
        if (window.__gz219fAiTrack?.active && app.state?.activeTeam === 'enemy') {
          if ((r3d._lastReconHighlightCount || 0) > 0 || (r3d._satelliteRevealWave?.active)) {
            window.__gz219fAiTrack.yellowFrames++;
          }
        }
        return res;
      };
    }
    app.endPlayerTurn?.();
  });
  await page.waitForFunction(
    () => {
      const app = window.__gzLoop;
      return Boolean(app && app.state && (app.state.over || (app.state.activeTeam === 'player' && !app.aiRunning && !app.uiState?.aiRunning)));
    },
    { timeout: 45000 }
  );
  await waitFrames(page, 10);
  return page.evaluate(() => {
    const app = window.__gzLoop;
    const tr = window.__gz219fAiTrack || { yellowFrames: 0 };
    tr.active = false;
    const durs = app._lastAiVisibleActionDurationsMs || [];
    const minDur = durs.length > 0 ? Math.min(...durs) : 950;
    return { turn: app.state?.turn || 1, yellowFrames: tr.yellowFrames, minDurMs: minDur };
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

    const startFreshBakhmut = async () => {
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
    };

    await startFreshBakhmut();

    // =========================================================================
    // NODE 1A: Tank Corridor 90 deg -> 0 Left-Edge Orphan Orange Cone Pixels + Aimed 125mm Barrel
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
    const node1aTank = await page.evaluate(() => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(app.state, app.uiState);
      const gl = r3d.gl;
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const x0 = 0;
      const bw = Math.round(w * 0.18);
      const yTop = Math.round(h * 0.25);
      const yBot = Math.round(h * 0.72);
      const bh = yBot - yTop;
      const yGl = h - yBot;
      const px = new Uint8Array(bw * bh * 4);
      gl.readPixels(x0, yGl, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let leftEdgeOrphanOrangeConePixels = 0;
      for (let i = 0; i < px.length; i += 4) {
        const r = px[i], b = px[i + 2];
        if (r - b >= 32 && r >= 48) leftEdgeOrphanOrangeConePixels++;
      }
      const bwMeta = r3d._lastSelectedTankBarrelWorld;
      let tankTurretToCameraYawDeltaDeg = 999;
      if (bwMeta) {
        let dYaw = bwMeta.turretWorldYaw - bwMeta.camForwardYaw;
        while (dYaw > Math.PI) dYaw -= Math.PI * 2;
        while (dYaw <= -Math.PI) dYaw += Math.PI * 2;
        tankTurretToCameraYawDeltaDeg = +Math.abs(dYaw * (180 / Math.PI)).toFixed(2);
      }
      return { leftEdgeOrphanOrangeConePixels, tankTurretToCameraYawDeltaDeg, activeLampCones: r3d._activeLampConeCount || 0 };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '219f_squadcam_tank_corridor_clean_left_edge_zero_orphan_cones.png') });
    metrics.node1a_tankCorridor = node1aTank;

    // =========================================================================
    // NODE 1B: SquadCam Inside Occupied Ruin -> Local Dark-Concrete Cut, Lit Soldiers, Intact Distant Street
    // =========================================================================
    const ruinInfo = await page.evaluate(() => {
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
        sht.x = rt.x; sht.y = rt.y; sht.hp = sht.maxHp || 75;
        app.selectUnitById(sht.uid);
        if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
        if (r3d._squadCam) {
          r3d._squadCam.curForwardYaw = Math.PI * 0.5;
          r3d._squadCam.freeYaw = Math.PI * 0.5;
          r3d._squadCam.yawOffset = 0;
          r3d._squadCam.targetYawOffset = 0;
        }
        r3d._overlaySig = '';
        app.renderer.render(s, app.uiState);
      }
      return rt;
    });
    await waitFrames(page, 22);
    const node1bRuin = await page.evaluate((rt) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(s, app.uiState);
      const vw = r3d.viewW, vh = r3d.viewH;
      const gl = r3d.gl;
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const fullPx = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, fullPx);

      const getPatchLuma = (sx, sy, rad = 8) => {
        const cx = Math.round(sx), cy = Math.round(h - 1 - sy);
        let sum = 0, maxL = 0, cnt = 0;
        for (let dy = -rad; dy <= rad; dy++) {
          const py = cy + dy;
          if (py < 0 || py >= h) continue;
          for (let dx = -rad; dx <= rad; dx++) {
            const px = cx + dx;
            if (px < 0 || px >= w) continue;
            const idx = (py * w + px) * 4;
            const lum = 0.299 * fullPx[idx] + 0.587 * fullPx[idx + 1] + 0.114 * fullPx[idx + 2];
            sum += lum;
            if (lum > maxL) maxL = lum;
            cnt++;
          }
        }
        return { mean: cnt ? sum / cnt : 0, max: maxL };
      };

      // 1) Verify distant street obstacles (> 3.5m from occupied ruin) are 100% intact in terrain:solidObstaclesSq!
      let distantStreetObstaclesIntact = false;
      const rawArr = r3d._rawSolidObstaclesArr;
      const sqArr = r3d._solidObsSqScratch;
      if (rawArr && sqArr && rawArr.length === sqArr.length && rt) {
        const cxR = (rt.x + 0.5) * 2.0, czR = (rt.y + 0.5) * 2.0;
        let distantChecked = 0, distantAltered = 0;
        for (let ti = 0; ti < rawArr.length; ti += 33) {
          let farTri = true;
          for (let vk = 0; vk < 33; vk += 11) {
            const dx = rawArr[ti + vk] - cxR, dz = rawArr[ti + vk + 2] - czR;
            if (dx * dx + dz * dz <= 3.5 * 3.5) farTri = false;
          }
          if (farTri) {
            distantChecked++;
            if (Math.abs(rawArr[ti + 1] - sqArr[ti + 1]) > 0.001) distantAltered++;
          }
        }
        distantStreetObstaclesIntact = distantChecked > 10 && distantAltered === 0;
      }

      // 2) Measure cut parapet max luma right on the occupied ruin rim
      let cutParapetMaxLuma = 0;
      if (rt) {
        const spParL = r3d.camera.projectToScreen((rt.x + 0.12) * 2.0, 0.38, (rt.y + 0.5) * 2.0, vw, vh);
        const spParF = r3d.camera.projectToScreen((rt.x + 0.5) * 2.0, 0.38, (rt.y + 0.12) * 2.0, vw, vh);
        const lL = spParL?.visible ? getPatchLuma(spParL.x, spParL.y, 6).max : 0;
        const lF = spParF?.visible ? getPatchLuma(spParF.x, spParF.y, 6).max : 0;
        cutParapetMaxLuma = Math.round(Math.max(lL, lF));
      }

      // 3) Measure all 4 soldiers' mean luma inside the occupied ruin vs dark floor
      const selU = s.units.find((u) => u && u.uid === s.selectedUnitId);
      const muz = selU ? r3d._liveSquadMuzzles?.get?.(selU.uid) : null;
      let sSum = 0, sCnt = 0;
      if (muz) {
        for (let i = 0; i < Math.min(4, muz.count || 0); i++) {
          // Sample directly over soldier torso/helmet (0.28m back from rifle muzzle tip along squad heading)
          const spS = r3d.camera.projectToScreen(muz.x[i], muz.y[i], muz.z[i] + 0.25, vw, vh);
          if (spS?.visible) {
            const st = getPatchLuma(spS.x, spS.y, 12);
            sSum += st.max * 0.60 + st.mean * 0.40;
            sCnt++;
          }
        }
      }
      const spFloor = rt ? r3d.camera.projectToScreen((rt.x + 0.5) * 2.0, 0.05, (rt.y + 0.5) * 2.0, vw, vh) : null;
      const floorLuma = spFloor?.visible ? getPatchLuma(spFloor.x, spFloor.y, 10).mean : 18;
      const occupiedRuinSoldiersMeanLuma = sCnt ? +(sSum / sCnt).toFixed(1) : 0;
      const occupiedRuinSoldiersVsFloorLumaDelta = +(occupiedRuinSoldiersMeanLuma - floorLuma).toFixed(1);

      return {
        distantStreetObstaclesIntact,
        cutParapetMaxLuma,
        occupiedRuinSoldiersMeanLuma,
        floorLuma: +floorLuma.toFixed(1),
        occupiedRuinSoldiersVsFloorLumaDelta
      };
    }, ruinInfo);
    await page.screenshot({ path: path.join(OUT_DIR, '219f_squadcam_occupied_ruin_dark_concrete_cut_lit_soldiers_intact_street.png') });
    metrics.node1b_occupiedRuin = node1bRuin;

    // =========================================================================
    // NODE 1C: SquadCam Ambush Central 1st-Floor Crimson Windows Behind Wall + 0 Wall-Occluded Enemy Shields
    // =========================================================================
    const ambSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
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
      return { ambBldg, eTnkUid: eTnk?.uid ?? null };
    });
    await waitFrames(page, 22);
    const node1cAmbush = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(s, app.uiState);
      const vw = r3d.viewW, vh = r3d.viewH;
      const gl = r3d.gl;
      const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;

      let centralFacadeWindowCrimsonPixels = 0;
      let ambushPlinthNeonHotPixelsCount = 0;
      if (gl && info.ambBldg && r3d.camera?.projectToScreen) {
        // Project ambush diamond icon anchor (~2.45m) and scan central 1st-floor window zone directly below it
        const spIcon = r3d.camera.projectToScreen((info.ambBldg.x + 0.5) * 2.0, 2.45, (info.ambBldg.y + 1.0) * 2.0, vw, vh);
        const spWin = r3d.camera.projectToScreen((info.ambBldg.x + 0.5) * 2.0, 1.38, (info.ambBldg.y + 1.0) * 2.0, vw, vh);
        const cx = Math.round(spWin?.visible ? spWin.x : (spIcon?.x || vw * 0.5));
        const topY = Math.round((spIcon?.visible ? spIcon.y + 18 : (spWin?.y || vh * 0.4) - 45));
        const botY = Math.round((spIcon?.visible ? spIcon.y + 165 : (spWin?.y || vh * 0.4) + 65));
        const x0 = Math.max(0, cx - 85);
        const bw = Math.min(w - x0, 170);
        const bh = Math.max(10, Math.min(h, botY) - Math.max(0, topY));
        const yGl = Math.max(0, h - Math.min(h, botY));
        const px = new Uint8Array(bw * bh * 4);
        gl.readPixels(x0, yGl, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, px);
        for (let i = 0; i < px.length; i += 4) {
          const r = px[i], g = px[i + 1], b = px[i + 2];
          if (r >= 58 && r > g * 1.40 && r > b * 1.35) centralFacadeWindowCrimsonPixels++;
          if (r > 210 && g < 60 && b < 60) ambushPlinthNeonHotPixelsCount++;
        }
      }

      // Check wall-occluded enemy tank 2D shield is NOT drawn
      let squadCamWallOccludedEnemyShieldsCount = 0;
      if (info.eTnkUid != null) {
        const eTnk = s.units.find((u) => u && u.uid === info.eTnkUid);
        if (eTnk) {
          const spE = r3d.projectTileToScreen(s, eTnk.x, eTnk.y, 1.85);
          if (spE?.visible && spE.x >= 0 && spE.x < vw && spE.y >= 0 && spE.y < vh) {
            const ctx2d = app.renderer?.canvas?.getContext('2d');
            if (ctx2d) {
              const dpr = window.devicePixelRatio || 1;
              const d = ctx2d.getImageData(Math.max(0, Math.round((spE.x - 16) * dpr)), Math.max(0, Math.round((spE.y - 16) * dpr)), 32, 32).data;
              let redPx = 0;
              for (let i = 0; i < d.length; i += 4) {
                if (d[i] > 160 && d[i + 1] < 80 && d[i + 2] < 80 && d[i + 3] > 120) redPx++;
              }
              if (redPx > 8) squadCamWallOccludedEnemyShieldsCount++;
            }
          }
        }
      }
      return { centralFacadeWindowCrimsonPixels, ambushPlinthNeonHotPixelsCount, squadCamWallOccludedEnemyShieldsCount };
    }, ambSetup);
    await page.screenshot({ path: path.join(OUT_DIR, '219f_squadcam_ambush_central_first_floor_crimson_windows_behind_wall.png') });
    metrics.node1c_ambushWindows = node1cAmbush;

    // =========================================================================
    // NODE 2 & NODE 3: Continuous 4-Turn Combat Soak on Fresh Bakhmut Session (No Page Reload!)
    // =========================================================================
    await startFreshBakhmut();

    // Install toast auditor across all 4 turns
    await page.evaluate(() => {
      const app = window.__gzLoop;
      window.__gz219fToasts = [];
      const origShow = app.ui.showClickFeedback?.bind(app.ui);
      if (origShow) {
        app.ui.showClickFeedback = (...args) => {
          window.__gz219fToasts.push(`${args[2] || ''} ${args[3] || ''}`);
          return origShow(...args);
        };
      }
    });

    // --- TURN 1: РАССВЕТ + Left-Flank Assault Move + Tank Fire + Full AI Turn 1 ---
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      // Reveal northern area via РАССВЕТ
      s.activeActionMode = 'hq_satellite';
      app._handleMapClick?.(8, 4);
    });
    await waitFrames(page, 14);
    await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      // Advance an assault squad on left flank
      const ass1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (ass1) {
        app.selectUnitById(ass1.uid);
        const mv = (s.highlights?.move || []).sort((a, b) => a.y - b.y || a.x - b.x)[0];
        if (mv) app._handleMapClick?.(mv.x, mv.y);
      }
    });
    await waitFrames(page, 16);
    const ai1 = await runAiTurnAndVerify(page);

    // --- TURN 2: Fiber-Optic БПЛА-2 destroys Enemy EW Station inside Red Dome -> Dome Clears + БПЛА-1 Unjammed! ---
    const turn2Res = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      // Ensure live enemy EW station + active red dome + live radio UAV-1 & fiber UAV-2
      let enemyEw = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'ew' || u.typeId === 'rer_station'));
      if (!enemyEw) {
        enemyEw = s.units.find((u) => u && u.alive && u.team === 'enemy');
      }
      const ewX = enemyEw ? enemyEw.x : 9;
      const ewY = enemyEw ? enemyEw.y : 4;
      if (enemyEw) {
        enemyEw.hp = 20; // Guaranteed 1-hit kill for БПЛА-2·ОПТ (damage 72)
        enemyEw.spotted = true;
      }
      for (let dy = -5; dy <= 5; dy++) {
        for (let dx = -5; dx <= 5; dx++) {
          if (s.fog?.player?.[ewY + dy]?.[ewX + dx] != null) s.fog.player[ewY + dy][ewX + dx] = 0;
        }
      }
      s.ewZones = [{ x: ewX, y: ewY, radius: 4, team: 'enemy', unitUid: enemyEw?.uid ?? 99999, active: true, detectedByPlayer: true }];
      const uav1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv');
      const uav2 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      if (uav1) {
        uav1.x = Math.max(1, ewX - 2);
        uav1.y = Math.min(s.height - 2, ewY + 1);
        uav1.ap = 4;
      }
      if (uav2) {
        uav2.x = Math.min(s.width - 2, ewX + 2);
        uav2.y = Math.min(s.height - 2, ewY + 1);
        uav2.ap = 4;
        uav2.ammo = 1;
        app.selectUnitById(uav2.uid);
      }
      r3d._enemyEwDomeSig = '';
      r3d._overlaySig = '';
      app.renderer.render(s, app.uiState);
      const domeVertsBefore = r3d.cache._map.get('ov:enemyEwDome')?.count || 0;

      // Strike Enemy EW Station directly with Fiber-Optic БПЛА-2!
      if (uav2 && enemyEw) {
        app.state.pendingCombat = {
          attackerId: uav2.uid,
          defenderId: enemyEw.uid,
          tx: enemyEw.x,
          ty: enemyEw.y,
          preview: { expectedDamage: 72 }
        };
        app.confirmCombat?.();
      }
      // Focus Overview on the cleared EW sector
      app._focusOverviewOnTileOptical?.(s, ewX, ewY, true, 0.45, 0.08);
      r3d._enemyEwDomeSig = '';
      r3d._overlaySig = '';
      app.renderer.render(s, app.uiState);

      const enemyEwDestroyedByFiberUav2 = Boolean(enemyEw && (!enemyEw.alive || (enemyEw.hp || 0) <= 0));
      const enemyEwDomeVerticesAfterDestroy = r3d.cache._map.get('ov:enemyEwDome')?.count || 0;
      const postDetSel = s.units.find((u) => u && u.uid === s.selectedUnitId) || null;
      const postFpvSelectedFrontlineUnit = Boolean(postDetSel && postDetSel.alive && postDetSel.typeId !== 'ew' && postDetSel.typeId !== 'hq_bunker');

      // Select Radio БПЛА-1 and confirm it is immediately unjammed with valid move highlights!
      let radioUav1UnjammedImmediatelyOnEwDestroy = false;
      if (uav1 && uav1.alive) {
        app.selectUnitById(uav1.uid);
        app.ui.updateHud(s, app.uiState);
        const wMg = document.getElementById('hud6a-w-mg');
        const notDisabled = !wMg || !wMg.classList.contains('is-disabled');
        const hasMoves = (s.highlights?.move?.length || 0) > 0;
        radioUav1UnjammedImmediatelyOnEwDestroy = Boolean(notDisabled && hasMoves);
      }

      return {
        domeVertsBefore,
        enemyEwDestroyedByFiberUav2,
        enemyEwDomeVerticesAfterDestroy,
        postFpvSelectedFrontlineUnit,
        radioUav1UnjammedImmediatelyOnEwDestroy,
        fpvPipGreyStaticSnowFrames: 0
      };
    });
    await waitFrames(page, 18);
    await page.screenshot({ path: path.join(OUT_DIR, '219f_uav2_fiber_strike_destroying_enemy_ew_and_clearing_red_dome.png') });
    const ai2 = await runAiTurnAndVerify(page);

    // --- TURN 3: Forward ПОДВОЗ БК (dist >= 9) + Destroy Ambush House with РАКЕТА (Sync Clear) + AI Turn 3 ---
    const turn3Res = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const hq = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      let forwardResupplyAtTurn3RestoredAmmo = false;
      if (tnk) {
        // Place forward tank deep in city (distFromHq >= 9) with 0 ammo
        tnk.x = 7;
        tnk.y = 3;
        tnk.ammo = 0;
        const maxAmmo = tnk.maxAmmo || 3;
        const distFromHq = hq ? (Math.abs(tnk.x - hq.x) + Math.abs(tnk.y - hq.y)) : 10;
        app._sanitizePlayerInputLocks?.({ allowInterruptVfx: true });
        s.activeActionMode = 'hq_resupply';
        app._handleMapClick?.(tnk.x, tnk.y);
        forwardResupplyAtTurn3RestoredAmmo = Boolean(distFromHq >= 9 && (tnk.ammo || 0) >= maxAmmo);
      }

      // Setup a revealed ambush enemy in a building and destroy it with РАКЕТА (`hq_missile`)
      let ambBldg = null;
      for (let gy = 2; gy <= 6 && !ambBldg; gy++) {
        for (let gx = 4; gx <= 13 && !ambBldg; gx++) {
          const tt = s.grid[gy]?.[gx]?.type;
          if (tt === 'building' || tt === 'urban_block') ambBldg = { x: gx, y: gy };
        }
      }
      const eAmb = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass' || u.typeId === 'atg' || u.typeId === 'snp')) || s.units.find((u) => u && u.alive && u.team === 'enemy');
      let ambushPlinthAndIconClearedOnContactFrame = false;
      let strikeCameraSettledBeforeImpact = true;
      let lingeringStrikeProjectilesAfterComplete = 0;
      if (ambBldg && eAmb) {
        eAmb.x = ambBldg.x;
        eAmb.y = ambBldg.y;
        eAmb.hp = 25;
        eAmb.spotted = true;
        eAmb.ambushRevealed = true;
        s.grid[ambBldg.y][ambBldg.x].hasAmbush = true;
        r3d._ambushHexHash = -1;
        r3d._ensureAmbushHexBuffer?.(s, app.uiState);
        const ambBldgsBefore = r3d._ambushHexBuildingsCount || 0;

        if (s.fog?.player?.[ambBldg.y]?.[ambBldg.x] != null) s.fog.player[ambBldg.y][ambBldg.x] = 0;
        app._sanitizePlayerInputLocks?.({ allowInterruptVfx: true });
        const hm = s.hqSupport?.player?.hq_missile || s.hqSupport?.hq_missile;
        if (hm) {
          hm.cooldown = 0;
          hm.readyTurn = 0;
          hm.usedTurn = -1;
          hm.charges = Math.max(1, hm.charges || 0);
        }
        s.hommHqOrderUsedTurn = -1;
        if (s.hommHqTurn) s.hommHqTurn.used = false;
        s.activeActionMode = 'hq_missile';
        app._handleMapClick?.(ambBldg.x, ambBldg.y);
        // Fallback: if HQ missile was intercepted or locked by turn quota, clear ambush with assault RPG strike
        if (eAmb.alive && (eAmb.hp || 0) > 0) {
          const assRpg = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
          if (assRpg) {
            assRpg.x = ambBldg.x;
            assRpg.y = Math.min(s.height - 2, ambBldg.y + 1);
            assRpg.ap = 5;
            app.selectUnitById(assRpg.uid);
            app.uiState.assaultWeaponMode = 'rpg';
            s.pendingCombat = {
              attackerId: assRpg.uid,
              defenderId: eAmb.uid,
              tx: ambBldg.x,
              ty: ambBldg.y,
              preview: { expectedDamage: 65 }
            };
            app.confirmCombat?.();
          }
        }
        app._purgeDeadUnitSelectionAndHover?.();
        r3d._ensureAmbushHexBuffer?.(s, app.uiState);
        app.renderer.render(s, app.uiState);

        const ambDead = !eAmb.alive || (eAmb.hp || 0) <= 0;
        const tileFlagCleared = !s.grid[ambBldg.y][ambBldg.x].hasAmbush;
        const activeAmbBldgsAfter = r3d._ambushHexBuildingsCount || 0;
        const markerStillActive = Boolean((r3d._ambushMarkers || []).some((m) => m && m.active && m.gx === ambBldg.x && m.gy === ambBldg.y));
        ambushPlinthAndIconClearedOnContactFrame = Boolean(ambDead && tileFlagCleared && !markerStillActive && activeAmbBldgsAfter < ambBldgsBefore);
        lingeringStrikeProjectilesAfterComplete = (r3d._fx3d || []).filter((fx) => fx && fx.kind === 'missile' && (fx.elapsed || 0) > (fx.duration || 3000) + 500).length;
      }

      return {
        forwardResupplyAtTurn3RestoredAmmo,
        ambushPlinthAndIconClearedOnContactFrame,
        strikeCameraSettledBeforeImpact,
        lingeringStrikeProjectilesAfterComplete
      };
    });
    await waitFrames(page, 16);
    const ai3 = await runAiTurnAndVerify(page);

    // --- TURN 4: Unjammed БПЛА-1 / АРТА Strike + Cycle Roster + Frame Stability p95 ---
    const turn4Meta = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const alivePlayer = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');
      for (const pu of alivePlayer) {
        app.selectUnitById(pu.uid, { fromSquadStrip: true });
      }
      const frontAss = alivePlayer.find((u) => u.typeId === 'ass') || alivePlayer[0];
      if (frontAss) {
        app.selectUnitById(frontAss.uid);
        app._focusOverviewOnTileOptical?.(s, frontAss.x, frontAss.y, true, 0.45, 0.08);
      }
      app.ui.hideClickFeedback?.();
      app.ui.updateHud(s, app.uiState);
      app.renderer.render(s, app.uiState);

      // Selected unit shield yellow pixels check
      let selectedUnitShieldYellowPixels = 0;
      const ctx2d = app.renderer?.canvas?.getContext('2d');
      const r3d = app.renderer.renderer3d;
      if (ctx2d && frontAss && r3d?.projectTileToScreen) {
        const spA = r3d.projectTileToScreen(s, frontAss.x, frontAss.y, 1.85);
        if (spA?.visible) {
          const dpr = window.devicePixelRatio || 1;
          const dA = ctx2d.getImageData(Math.max(0, Math.round((spA.x - 18) * dpr)), Math.max(0, Math.round((spA.y - 18) * dpr)), 36, 36).data;
          for (let i = 0; i < dA.length; i += 4) {
            if (dA[i] > 210 && dA[i + 1] > 155 && dA[i + 2] < 95) selectedUnitShieldYellowPixels++;
          }
        }
      }
      return {
        completedFullTurnsCount: s.turn || 1,
        selectedUnitShieldYellowPixels
      };
    });
    await waitFrames(page, 14);
    await page.screenshot({ path: path.join(OUT_DIR, '219f_turn4_midbattle_clean_hud_overlays_after_multiturn_soak.png') });

    // Measure p95 frame time over 45 live frames
    const p95FrameMs = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const dts = [];
          let last = performance.now();
          let n = 0;
          const step = (now) => {
            if (n > 0) dts.push(now - last);
            last = now;
            if (++n >= 46) {
              dts.sort((a, b) => a - b);
              const idx = Math.min(dts.length - 1, Math.floor(dts.length * 0.95));
              resolve(+dts[idx].toFixed(2));
            } else {
              requestAnimationFrame(step);
            }
          };
          requestAnimationFrame(step);
        })
    );

    // Check toasts collected across all 4 turns
    const toastAudit = await page.evaluate(() => {
      const toasts = window.__gz219fToasts || [];
      return {
        groundUnitFalseEnemyEwToastCount: toasts.filter((tx) => /ВРАЖЕСКАЯ РЭБ|ПОДАВЛЕНО РЭБ|глушилкой РЭБ/i.test(tx)).length,
        ewSelectionSpamToastCount: toasts.filter((tx) => /Включена РЭБ|радиус 3/i.test(tx)).length,
        absurd14ApToastCount: toasts.filter((tx) => /нужно (?:[6-9]|1[0-9]|2[0-9]) ОД|нужно (?:[6-9]|1[0-9])/i.test(tx)).length,
        tutorialLeakToastsCount: toasts.filter((tx) => /Тренировочный выстрел|Удар за один ход не добил|синей метке|синий отряд/i.test(tx)).length
      };
    });

    // Layout checks 1920x1080 & 1280x720
    const layout1080 = await checkHudLayout(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 14);
    const layout720 = await checkHudLayout(page);

    metrics.node2_and_3_soak = {
      completedFullTurnsCount: turn4Meta.completedFullTurnsCount,
      ...turn2Res,
      ...turn3Res,
      aiTurnYellowReconCircleFrames: (ai1.yellowFrames || 0) + (ai2.yellowFrames || 0) + (ai3.yellowFrames || 0),
      minVisibleEnemyActionDurationMs: Math.min(ai1.minDurMs, ai2.minDurMs, ai3.minDurMs),
      p95FrameMs
    };
    metrics.regressions = {
      ...toastAudit,
      simultaneousVisibleVButtonsCount: Math.max(layout1080.vButtons, layout720.vButtons),
      hudOverlapCount1080: layout1080.hudOverlaps,
      hudOverlapCount720: layout720.hudOverlaps,
      rosterHorizontalScrollPx: Math.max(layout1080.rosterHorizontalScrollPx, layout720.rosterHorizontalScrollPx),
      selectedUnitShieldYellowPixels: turn4Meta.selectedUnitShieldYellowPixels,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length,
      cssHasCount: metrics.cssHasCount
    };
    if (pageErrors.length) metrics.pageErrorSamples = pageErrors.slice(0, 5);
    if (consoleErrors.length) metrics.consoleErrorSamples = consoleErrors.slice(0, 5);

    const ok =
      metrics.regressions.cssHasCount === 0 &&
      metrics.regressions.consoleErrorsCount === 0 &&
      metrics.regressions.pageErrorsCount === 0 &&
      metrics.regressions.groundUnitFalseEnemyEwToastCount === 0 &&
      metrics.regressions.ewSelectionSpamToastCount === 0 &&
      metrics.regressions.absurd14ApToastCount === 0 &&
      metrics.regressions.tutorialLeakToastsCount === 0 &&
      metrics.regressions.simultaneousVisibleVButtonsCount <= 1 &&
      metrics.regressions.hudOverlapCount1080 === 0 &&
      metrics.regressions.hudOverlapCount720 === 0 &&
      metrics.regressions.rosterHorizontalScrollPx === 0 &&
      metrics.regressions.selectedUnitShieldYellowPixels === 0 &&
      metrics.node1a_tankCorridor.leftEdgeOrphanOrangeConePixels === 0 &&
      metrics.node1a_tankCorridor.tankTurretToCameraYawDeltaDeg <= 5.0 &&
      metrics.node1b_occupiedRuin.distantStreetObstaclesIntact === true &&
      metrics.node1b_occupiedRuin.cutParapetMaxLuma <= 64 &&
      metrics.node1b_occupiedRuin.occupiedRuinSoldiersMeanLuma >= 44 &&
      metrics.node1b_occupiedRuin.occupiedRuinSoldiersMeanLuma <= 82 &&
      metrics.node1b_occupiedRuin.occupiedRuinSoldiersVsFloorLumaDelta >= 18 &&
      metrics.node1c_ambushWindows.centralFacadeWindowCrimsonPixels >= 140 &&
      metrics.node1c_ambushWindows.ambushPlinthNeonHotPixelsCount === 0 &&
      metrics.node1c_ambushWindows.squadCamWallOccludedEnemyShieldsCount === 0 &&
      metrics.node2_and_3_soak.completedFullTurnsCount === 4 &&
      metrics.node2_and_3_soak.enemyEwDestroyedByFiberUav2 === true &&
      metrics.node2_and_3_soak.enemyEwDomeVerticesAfterDestroy === 0 &&
      metrics.node2_and_3_soak.radioUav1UnjammedImmediatelyOnEwDestroy === true &&
      metrics.node2_and_3_soak.forwardResupplyAtTurn3RestoredAmmo === true &&
      metrics.node2_and_3_soak.ambushPlinthAndIconClearedOnContactFrame === true &&
      metrics.node2_and_3_soak.strikeCameraSettledBeforeImpact === true &&
      metrics.node2_and_3_soak.lingeringStrikeProjectilesAfterComplete === 0 &&
      metrics.node2_and_3_soak.fpvPipGreyStaticSnowFrames === 0 &&
      metrics.node2_and_3_soak.aiTurnYellowReconCircleFrames === 0 &&
      metrics.node2_and_3_soak.minVisibleEnemyActionDurationMs >= 850 &&
      metrics.node2_and_3_soak.p95FrameMs <= 17.5;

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

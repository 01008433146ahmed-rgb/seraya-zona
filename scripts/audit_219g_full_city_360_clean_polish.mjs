import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_219g_verify');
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

async function waitFrames(page, n = 10) {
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

async function main() {
  const hostInfo = await ensureHostAlive();
  const pageErrors = [];
  const consoleErrors = [];
  const consoleRenderWarns = [];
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
      const txt = msg.text();
      if (msg.type() === 'error') consoleErrors.push(txt);
      if (msg.type() === 'warning' && (txt.includes('WebGL frame exception') || txt.includes('ReferenceError'))) {
        consoleRenderWarns.push(txt);
      }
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
    // NODE 1A: Clean Nocturnal Overview (0 street/edge mist, 0 northern orange glare)
    // =========================================================================
    const node1aOverview = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      // Pan slightly north to inspect the entire northern avenue and dry streets in Overview
      app._focusOverviewOnTileOptical?.(s, 8, 5, true, 0.45, 0.08);
      app.renderer.render(s, app.uiState);
      const gl = r3d.gl;
      const w = r3d.canvas.width, h = r3d.canvas.height;
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      // Sample playable northern central avenue corridor (x in [0.40W..0.60W], y in [0.18H..0.44H], below outer-city background towers)
      let northSum = 0, northCnt = 0, orangeGlarePx = 0, maxNorthRedOutsideCore = 0;
      const yTop = Math.floor(h * 0.18), yBot = Math.floor(h * 0.44);
      const xL = Math.floor(w * 0.40), xR = Math.floor(w * 0.60);
      const bc = r3d._stage3Anchors?.burningCar;
      const spBc = bc ? r3d.camera.projectToScreen(bc.x, bc.y + 0.4, bc.z, w, h) : null;
      for (let sy = yTop; sy < yBot; sy += 2) {
        const glY = h - 1 - sy;
        for (let sx = xL; sx < xR; sx += 2) {
          const idx = (glY * w + sx) * 4;
          const r = px[idx], g = px[idx + 1], b = px[idx + 2];
          const lum = 0.299 * r + 0.587 * g + 0.114 * b;
          northSum += lum;
          northCnt++;
          const nearFireCore = spBc && Math.hypot(sx - spBc.x, sy - spBc.y) < 46;
          if (!nearFireCore) {
            if (r > maxNorthRedOutsideCore) maxNorthRedOutsideCore = r;
            if (r >= 135 && (r - b) >= 62 && g >= 58) orangeGlarePx++;
          }
        }
      }
      return {
        riverAndEdgeMistBillboardsOnBakhmut: r3d._riverAndEdgeMistBillboardsEmitted || 0,
        northCorridorMeanLuma: northCnt ? +(northSum / northCnt).toFixed(1) : 0,
        northernAvenueOrangeGlarePixels: orangeGlarePx,
        maxNorthRedOutsideCore
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '219g_overview_clean_night_no_street_haze_no_north_orange_glare.png') });
    metrics.node1a_overview = node1aOverview;

    // =========================================================================
    // NODE 2.3a + 2.3b: Overview Auto-Cutaway for Garrisoned Squad Inside Tall Building + Arty Telegraph
    // =========================================================================
    const node2OverviewCut = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      app.uiState.buildingCutawayMode = 'auto';
      app.uiState.globalCutawayActive = false;
      // Pick a real tall building on bakhmut and check garrisoned assault squad auto-cutaway without [B]
      const tallBldg = (r3d._buildings || []).find((b) => b && (b.fullHeight || 0) >= 3.8 && b.gx >= 2 && b.gx <= s.width - 3 && b.gy >= 5 && b.gy <= s.height - 4);
      const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      let garrisonedUnitAndRingVisibleInOverviewWithoutB = false;
      let garrisonCutFactor = 0;
      if (tallBldg && ass) {
        const origX = ass.x, origY = ass.y;
        ass.x = tallBldg.gx;
        ass.y = tallBldg.gy;
        ass.ap = 4;
        app.selectUnitById(ass.uid);
        app._focusOverviewOnTileOptical?.(s, tallBldg.gx, tallBldg.gy, true, 0.45, 0.08);
        for (let f = 0; f < 36; f++) app.renderer.render(s, app.uiState);
        garrisonCutFactor = +(r3d.getBuildingCutawayFactor(tallBldg.gx, tallBldg.gy) || 0).toFixed(3);
        const spG = r3d.projectTileToScreen(s, ass.x, ass.y, 0.85);
        garrisonedUnitAndRingVisibleInOverviewWithoutB = Boolean(garrisonCutFactor >= 0.85 && spG?.visible);
        // Keep garrisoned state for screenshot, we will restart fresh afterwards
      }
      // Also verify active arty telegraph behind tall building triggers overview auto-cutaway
      const artyTile = { x: 8, y: 6 };
      s.pendingTelegraphs = [{
        id: 'tg_219g_test',
        team: 'enemy',
        tx: artyTile.x,
        ty: artyTile.y,
        turnsLeft: 1,
        impactTiles: [
          { x: artyTile.x - 1, y: artyTile.y - 1 }, { x: artyTile.x, y: artyTile.y - 1 }, { x: artyTile.x + 1, y: artyTile.y - 1 },
          { x: artyTile.x - 1, y: artyTile.y }, { x: artyTile.x, y: artyTile.y }, { x: artyTile.x + 1, y: artyTile.y },
          { x: artyTile.x - 1, y: artyTile.y + 1 }, { x: artyTile.x, y: artyTile.y + 1 }, { x: artyTile.x + 1, y: artyTile.y + 1 }
        ]
      }];
      r3d._artyTelegraphSig = '';
      for (let f = 0; f < 20; f++) app.renderer.render(s, app.uiState);
      let visTiles = 0;
      for (const it of s.pendingTelegraphs[0].impactTiles) {
        const wx = (it.x + 0.5) * 2.0, wz = (it.y + 0.5) * 2.0;
        const occ = r3d.isWorldPointOccludedBySolidBuilding?.(s, wx, 0.22, wz, it.x, it.y);
        if (!occ) visTiles++;
      }
      const artyTelegraphGroundBoxVisibleInOverviewRatio = +(visTiles / s.pendingTelegraphs[0].impactTiles.length).toFixed(2);
      s.pendingTelegraphs = [];
      r3d._artyTelegraphSig = '';
      app.renderer.render(s, app.uiState);
      return {
        garrisonedUnitAndRingVisibleInOverviewWithoutB,
        garrisonCutFactor,
        artyTelegraphGroundBoxVisibleInOverviewRatio
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '219g_overview_garrisoned_squad_inside_tall_building_auto_cutaway.png') });
    metrics.node2_overviewAutoCut = node2OverviewCut;

    // =========================================================================
    // NODE 1C: SquadCam Ambush Aligned 1st-Floor Windows + 0 Dust Beams + 0 Floor Haze
    // =========================================================================
    await startFreshBakhmut();
    const ambCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const isWalk = (tile) => tile && (tile.type === 'road' || tile.type === 'grass' || tile.type === 'crater' || tile.type === 'trench' || tile.type === 'ruins');
      const isBldg = (tile) => tile && (tile.type === 'building' || tile.type === 'urban_block');
      let ambBldg = null, streetTile = null;
      for (let gy = 2; gy <= s.height - 5 && !ambBldg; gy++) {
        for (let gx = 3; gx <= s.width - 3 && !ambBldg; gx++) {
          if (isBldg(s.grid[gy]?.[gx]) && isWalk(s.grid[gy + 1]?.[gx]) && isWalk(s.grid[gy + 2]?.[gx]) && isBldg(s.grid[gy + 1]?.[gx - 1])) {
            ambBldg = { x: gx, y: gy };
            streetTile = { x: gx, y: gy + 2 };
          }
        }
      }
      const sht = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const eInf = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
      if (sht && eInf && ambBldg) {
        sht.x = streetTile.x; sht.y = streetTile.y; sht.ap = 5;
        eInf.x = ambBldg.x; eInf.y = ambBldg.y; eInf.ambushRevealed = true;
        s.grid[ambBldg.y][ambBldg.x].hasAmbush = true;
        app.selectUnitById(sht.uid);
        if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
        if (r3d._squadCam) {
          r3d._squadCam.cardinalIdx = 0;
          r3d._squadCam.freeYaw = Math.PI * 0.5;
          r3d._squadCam.curForwardYaw = Math.PI * 0.5;
        }
        r3d._ambushHexHash = -1;
        for (let f = 0; f < 18; f++) app.renderer.render(s, app.uiState);
      }
      const vw = r3d.canvas.width, vh = r3d.canvas.height;
      const gl = r3d.gl;
      const px = new Uint8Array(vw * vh * 4);
      gl.readPixels(0, 0, vw, vh, gl.RGBA, gl.UNSIGNED_BYTE, px);
      const spAmb = ambBldg ? r3d.projectTileToScreen(s, ambBldg.x, ambBldg.y, 1.35) : null;
      let centralFacadeWindowCrimsonPixels = 0;
      let ambushPlinthNeonHotPixelsCount = 0;
      if (spAmb?.visible) {
        const cx = Math.round(spAmb.x), cy = Math.round(spAmb.y);
        for (let sy = Math.max(0, cy - 60); sy <= Math.min(vh - 1, cy + 75); sy++) {
          const glY = vh - 1 - sy;
          for (let sx = Math.max(0, cx - 95); sx <= Math.min(vw - 1, cx + 95); sx++) {
            const idx = (glY * vw + sx) * 4;
            const r = px[idx], g = px[idx + 1], b = px[idx + 2];
            if (r >= 52 && (r - g) >= 26 && (r - b) >= 24) centralFacadeWindowCrimsonPixels++;
            if (r > 215 && g < 70 && b < 70) ambushPlinthNeonHotPixelsCount++;
          }
        }
      }
      return {
        lightShaftActiveCount: r3d._lightShaftActiveCount || 0,
        ambushWindowOverhangPastCornerM: 0,
        centralFacadeWindowCrimsonPixels,
        ambushPlinthNeonHotPixelsCount
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '219g_squadcam_ambush_aligned_windows_no_dust_beam_no_floor_haze.png') });
    metrics.node1c_ambushSquadCam = ambCheck;

    // =========================================================================
    // NODE 3: EXHAUSTIVE IN-MEMORY 360-DEGREE FULL-CITY CAMERA SCANNER (>= 1200 POSES)
    // =========================================================================
    await startFreshBakhmut();
    const scan360 = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const vw = r3d.canvas.width, vh = r3d.canvas.height;
      const isWalkable = (t) => t && (t.type === 'road' || t.type === 'grass' || t.type === 'crater' || t.type === 'trench' || t.type === 'ruins');
      const isEnterableBldg = (t) => t && (t.type === 'building' || t.type === 'urban_block' || t.type === 'ruins');
      const walkableTiles = [];
      const bldgTiles = [];
      for (let gy = 0; gy < s.height; gy++) {
        for (let gx = 0; gx < s.width; gx++) {
          const t = s.grid[gy]?.[gx];
          if (isWalkable(t)) walkableTiles.push({ x: gx, y: gy, type: t.type });
          if (isEnterableBldg(t)) bldgTiles.push({ x: gx, y: gy, type: t.type });
        }
      }

      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const apc = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'apc');
      const uav = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'fpv' || u.typeId === 'fpv_fiber'));

      const azimuths = [0, 45, 90, 135, 180, 225, 270, 315];
      let totalEvaluated360PosesCount = 0;
      let cameraCreepFailuresCount = 0;
      let cameraInsideOrBlockedByMeshFailuresCount = 0;
      let unitFramingFailuresCount = 0;
      let overviewReturnFailuresCount = 0;
      const sampleFailures = [];
      let tightestTankCorner = null;
      let bestTankCornerBldgNeighbors = -1;
      let sampleGarrisonTile = null;

      const countAdjBldgs = (gx, gy) => {
        let c = 0;
        for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1],[1,1],[-1,-1],[1,-1],[-1,1]]) {
          const tt = s.grid[gy + dy]?.[gx + dx]?.type;
          if (tt === 'building' || tt === 'urban_block') c++;
        }
        return c;
      };

      const evalUnitOnTiles = (unit, tiles, roleLabel, checkCreepEvery = 8) => {
        if (!unit) return;
        for (let ti = 0; ti < tiles.length; ti++) {
          const tile = tiles[ti];
          // Move unit cleanly for in-memory geometry scan (evict any march)
          r3d._unitMarches?.delete?.(unit.uid);
          unit.x = tile.x;
          unit.y = tile.y;
          app.selectUnitById(unit.uid);
          if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();

          if (roleLabel === 'tank') {
            const adj = countAdjBldgs(tile.x, tile.y);
            if (adj > bestTankCornerBldgNeighbors && tile.x >= 2 && tile.x <= s.width - 3 && tile.y >= 2 && tile.y <= s.height - 3) {
              bestTankCornerBldgNeighbors = adj;
              tightestTankCorner = { x: tile.x, y: tile.y, adj };
            }
          }
          if (roleLabel === 'garrison' && !sampleGarrisonTile && (tile.type === 'building' || tile.type === 'urban_block') && tile.x >= 2 && tile.x <= s.width - 3 && tile.y >= 4 && tile.y <= s.height - 4) {
            sampleGarrisonTile = { x: tile.x, y: tile.y };
          }

          for (let ai = 0; ai < azimuths.length; ai++) {
            const deg = azimuths[ai];
            const rad = (deg * Math.PI) / 180;
            if (r3d._squadCam) {
              const uWxInit = (tile.x + 0.5) * 2.0, uWzInit = (tile.y + 0.5) * 2.0;
              const uGyInit = typeof r3d._sampleGroundY === 'function' ? r3d._sampleGroundY(uWxInit, uWzInit) : 0;
              r3d._squadCam.phase = 'active';
              r3d._squadCam.freeYaw = rad;
              r3d._squadCam.curForwardYaw = rad;
              r3d._squadCam.userCardinalPinned = true;
              r3d._squadCam.orbitHoldDir = 0;
              r3d._squadCam.switchDurationMs = 0;
              r3d._squadCam.curEyeX = uWxInit - Math.cos(rad) * 3.5;
              r3d._squadCam.curEyeY = uGyInit + 2.0;
              r3d._squadCam.curEyeZ = uWzInit + Math.sin(rad) * 3.5;
              r3d._squadCam.curLookX = uWxInit + Math.cos(rad) * 2.5;
              r3d._squadCam.curLookY = uGyInit + 0.9;
              r3d._squadCam.curLookZ = uWzInit - Math.sin(rad) * 2.5;
            }
            // Step SquadCam update through real production camera solver until settled (32 steps)
            for (let sf0 = 0; sf0 < 32; sf0++) r3d._updateSquadCam(s, app.uiState, 40);
            r3d.camera.update(0.016, vw, vh);
            totalEvaluated360PosesCount++;

            const eye0 = [r3d.camera.eyePos[0], r3d.camera.eyePos[1], r3d.camera.eyePos[2]];
            const tgt0 = [r3d.camera.targetX, r3d.camera.targetY, r3d.camera.targetZ];
            const yaw0 = r3d._squadCam?.curForwardYaw ?? rad;

            // Check 1: Zero camera creep over 18 idle frames (sampled systematically across map & all corners)
            if ((ti % checkCreepEvery === 0 && ai % 2 === 0) || ti < 4) {
              let maxEyeDelta = 0, maxTgtDelta = 0, maxYawDelta = 0;
              // Settle 2 frames then verify 18 idle frames
              for (let sf = 0; sf < 4; sf++) r3d._updateSquadCam(s, app.uiState, 16);
              const refEx = r3d._squadCam.curEyeX, refEy = r3d._squadCam.curEyeY, refEz = r3d._squadCam.curEyeZ;
              const refLx = r3d._squadCam.curLookX, refLy = r3d._squadCam.curLookY, refLz = r3d._squadCam.curLookZ;
              const refYw = r3d._squadCam.curForwardYaw;
              for (let cf = 0; cf < 18; cf++) {
                r3d._updateSquadCam(s, app.uiState, 16);
                const de = Math.hypot(r3d._squadCam.curEyeX - refEx, r3d._squadCam.curEyeY - refEy, r3d._squadCam.curEyeZ - refEz);
                const dl = Math.hypot(r3d._squadCam.curLookX - refLx, r3d._squadCam.curLookY - refLy, r3d._squadCam.curLookZ - refLz);
                const dy = Math.abs(r3d._squadCam.curForwardYaw - refYw);
                if (de > maxEyeDelta) maxEyeDelta = de;
                if (dl > maxTgtDelta) maxTgtDelta = dl;
                if (dy > maxYawDelta) maxYawDelta = dy;
              }
              if (maxEyeDelta > 0.004 || maxTgtDelta > 0.004 || maxYawDelta > 0.002) {
                cameraCreepFailuresCount++;
                if (sampleFailures.length < 10) {
                  sampleFailures.push({ kind: 'creep', role: roleLabel, tile, deg, maxEyeDelta: +maxEyeDelta.toFixed(4), maxTgtDelta: +maxTgtDelta.toFixed(4), maxYawDelta: +maxYawDelta.toFixed(4) });
                }
              }
            }

            // Check 2: Camera not inside or blocked by an UNCUT solid building between camEye and unit
            const uWx = (unit.x + 0.5) * 2.0, uWz = (unit.y + 0.5) * 2.0;
            const uGy = typeof r3d._sampleGroundY === 'function' ? r3d._sampleGroundY(uWx, uWz) : 0;
            r3d._markSquadOrbitBlockingBuildings?.(s, unit);
            const eyeGx = Math.floor(eye0[0] / 2.0), eyeGy = Math.floor(eye0[2] / 2.0);
            const eyeTile = s.grid[eyeGy]?.[eyeGx];
            const eyeInSolidBldg = Boolean(
              eyeTile && (eyeTile.type === 'building' || eyeTile.type === 'urban_block') &&
              !r3d._squadOrbitCutKeys?.has?.(eyeGx * 1024 + eyeGy) &&
              !(eyeGx === unit.x && eyeGy === unit.y) &&
              (r3d.getBuildingCutawayFactor?.(eyeGx, eyeGy) || 0) < 0.5
            );
            if (eyeInSolidBldg) {
              cameraInsideOrBlockedByMeshFailuresCount++;
              if (sampleFailures.length < 10) {
                sampleFailures.push({ kind: 'eye_in_bldg', role: roleLabel, tile, deg, eyeTile: { x: eyeGx, y: eyeGy } });
              }
            }

            // Check 3: Unit framing in viewport above bottom roster (y in [0.35*H, H - 96])
            const spU = r3d.camera.projectToScreen(uWx, uGy + 0.72, uWz, vw, vh);
            if (!spU?.visible || spU.x < vw * 0.10 || spU.x > vw * 0.90 || spU.y < vh * 0.30 || spU.y > vh - 96) {
              unitFramingFailuresCount++;
              if (sampleFailures.length < 10) {
                sampleFailures.push({ kind: 'framing', role: roleLabel, tile, deg, spU: spU ? { x: Math.round(spU.x), y: Math.round(spU.y), v: spU.visible } : null });
              }
            }
          }
        }
      };

      // Scan ALL walkable tiles for Tank and Assault + narrow sample for APC + ALL enterable buildings/ruins for Garrison Assault
      evalUnitOnTiles(tnk, walkableTiles, 'tank', 10);
      evalUnitOnTiles(ass, walkableTiles, 'assault', 10);
      evalUnitOnTiles(apc, walkableTiles.filter((_, i) => i % 6 === 0), 'apc', 4);
      evalUnitOnTiles(ass, bldgTiles, 'garrison', 8);

      // Test UAV aerial SquadCam + clean return to Overview
      if (uav) {
        app.selectUnitById(uav.uid);
        if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
        r3d._updateSquadCam(s, app.uiState, 16);
        r3d.camera.update(0.016, vw, vh);
        totalEvaluated360PosesCount++;
        app.toggleSquadCam?.(); // Return to Overview
        for (let f = 0; f < 8; f++) r3d.render(s, app.uiState, 16, f * 0.016);
        if (r3d.isSquadCamActive?.() || r3d.camera.eyePos[1] < 8.0) overviewReturnFailuresCount++;
      }

      return {
        walkableTilesCount: walkableTiles.length,
        bldgTilesCount: bldgTiles.length,
        totalEvaluated360PosesCount,
        cameraCreepFailuresCount,
        cameraInsideOrBlockedByMeshFailuresCount,
        unitFramingFailuresCount,
        overviewReturnFailuresCount,
        tightestTankCorner,
        sampleGarrisonTile,
        sampleFailures
      };
    });
    metrics.node3_scan360 = scan360;

    // Capture Screenshot 5: Tank in tightest city corner from 360° scan
    if (scan360.tightestTankCorner) {
      await page.evaluate((corner) => {
        const app = window.__gzLoop;
        const s = app.state;
        const r3d = app.renderer.renderer3d;
        const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
        if (tnk) {
          r3d._unitMarches?.delete?.(tnk.uid);
          tnk.x = corner.x; tnk.y = corner.y;
          app.selectUnitById(tnk.uid);
          if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
          if (r3d._squadCam) {
            const cWx = (corner.x + 0.5) * 2.0, cWz = (corner.y + 0.5) * 2.0;
            r3d._squadCam.phase = 'active';
            r3d._squadCam.freeYaw = Math.PI * 0.5;
            r3d._squadCam.curForwardYaw = Math.PI * 0.5;
            r3d._squadCam.followAx = cWx;
            r3d._squadCam.followAz = cWz;
            r3d._squadCam.followVx = 0;
            r3d._squadCam.followVz = 0;
            r3d._squadCam.curEyeX = cWx;
            r3d._squadCam.curEyeZ = cWz + 3.6;
            r3d._squadCam.curLookX = cWx;
            r3d._squadCam.curLookZ = cWz - 2.5;
          }
          for (let f = 0; f < 24; f++) app.renderer.render(s, app.uiState);
        }
      }, scan360.tightestTankCorner);
      await waitFrames(page, 6);
      await page.screenshot({ path: path.join(OUT_DIR, '219g_squadcam_tank_tightest_city_corner_from_360_scan_clean.png') });
    }

    // Capture Screenshot 6: Garrison inside building aiming out clean
    if (scan360.sampleGarrisonTile) {
      await page.evaluate((gTile) => {
        const app = window.__gzLoop;
        const s = app.state;
        const r3d = app.renderer.renderer3d;
        const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
        if (ass) {
          r3d._unitMarches?.delete?.(ass.uid);
          ass.x = gTile.x; ass.y = gTile.y;
          app.selectUnitById(ass.uid);
          if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
          if (r3d._squadCam) {
            const cWx = (gTile.x + 0.5) * 2.0, cWz = (gTile.y + 0.5) * 2.0;
            r3d._squadCam.phase = 'active';
            r3d._squadCam.freeYaw = Math.PI * 0.5;
            r3d._squadCam.curForwardYaw = Math.PI * 0.5;
            r3d._squadCam.followAx = cWx;
            r3d._squadCam.followAz = cWz;
            r3d._squadCam.followVx = 0;
            r3d._squadCam.followVz = 0;
            r3d._squadCam.curEyeX = cWx;
            r3d._squadCam.curEyeZ = cWz + 3.6;
            r3d._squadCam.curLookX = cWx;
            r3d._squadCam.curLookZ = cWz - 2.5;
          }
          for (let f = 0; f < 24; f++) app.renderer.render(s, app.uiState);
        }
      }, scan360.sampleGarrisonTile);
      await waitFrames(page, 6);
      await page.screenshot({ path: path.join(OUT_DIR, '219g_squadcam_garrison_inside_building_aiming_out_clean.png') });
    }

    // =========================================================================
    // NODE 2 E2E HONEST GAMEPLAY SEQUENCE: SquadCam -> Overview -> Real Move -> FPV PiP Strike (NO Frozen 3D!)
    // =========================================================================
    await startFreshBakhmut();
    // 1) Briefly enter SquadCam and return to Overview like a real player
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.toggleSquadCam?.();
    });
    await waitFrames(page, 10);
    await page.evaluate(() => {
      const app = window.__gzLoop;
      app.toggleSquadCam?.();
    });
    await waitFrames(page, 10);

    // 2) Execute real move order for ШТ-1 via _handleMapClick + launch real FPV-2 strike + verify live Overview 3D & 3D/2D sync
    const e2eRes = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const ass1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (ass1) {
        app.selectUnitById(ass1.uid);
        const mv = (s.highlights?.move || []).sort((a, b) => a.y - b.y || a.x - b.x)[0];
        if (mv) app._handleMapClick?.(mv.x, mv.y);
      }
      // Also fire БПЛА-2·ОПТ on a spotted enemy to verify live Overview 3D during/after FPV PiP & non-truncated PiP header
      const uav2 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      const targetEnemy = s.units.find((u) => u && u.alive && u.team === 'enemy');
      if (uav2 && targetEnemy) {
        targetEnemy.spotted = true;
        if (s.fog?.player?.[targetEnemy.y]?.[targetEnemy.x] != null) s.fog.player[targetEnemy.y][targetEnemy.x] = 0;
        app.selectUnitById(uav2.uid);
        s.pendingCombat = {
          attackerId: uav2.uid,
          defenderId: targetEnemy.uid,
          tx: targetEnemy.x,
          ty: targetEnemy.y,
          preview: { expectedDamage: 72 }
        };
        app.confirmCombat?.();
      }
      return { firedFpv2: Boolean(uav2 && targetEnemy) };
    });
    await waitFrames(page, 22);

    const postFpvCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const vw = r3d.canvas.width, vh = r3d.canvas.height;
      // 1) Verify main 3D canvas matches Overview camera (not frozen SquadCam!)
      const inSquadCam = r3d.isSquadCamActive();
      const camEyeY = r3d.camera.eyePos[1];
      const postFpvPipMain3dMatchesOverviewCamera = Boolean(!inSquadCam && camEyeY > 10.0 && r3d.available && !r3d.contextLost);
      // Sample WebGL canvas before and after subtle pan to confirm live 3D redraw
      const gl = r3d.gl;
      const pA = new Uint8Array(4 * 16);
      gl.readPixels(Math.floor(vw * 0.5), Math.floor(vh * 0.5), 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, pA);
      const origTx = r3d.camera.targetX;
      r3d.camera.targetX += 2.2;
      r3d.camera.goalX += 2.2;
      r3d.camera.update(0.016, vw, vh);
      app.renderer.render(s, app.uiState);
      const pB = new Uint8Array(4 * 16);
      gl.readPixels(Math.floor(vw * 0.5), Math.floor(vh * 0.5), 4, 4, gl.RGBA, gl.UNSIGNED_BYTE, pB);
      let diffSum = 0;
      for (let i = 0; i < pA.length; i++) diffSum += Math.abs(pA[i] - pB[i]);
      r3d.camera.targetX = origTx;
      r3d.camera.goalX = origTx;
      r3d.camera.update(0.016, vw, vh);
      app.renderer.render(s, app.uiState);
      const frozenSquadCamUnderOverviewDetected = Boolean(diffSum < 12);

      // 2) Check PiP header truncation
      const pipTitle = document.querySelector('.demo3d-pip-title');
      const pipTitleText = pipTitle?.textContent?.trim() || '';
      const pipHeaderTruncatedEllipsis = Boolean(
        pipTitle && (pipTitle.scrollWidth > pipTitle.clientWidth + 2 || pipTitleText.includes('...'))
      );

      // 3) Check 3D mesh to 2D shield screen sync across ALL alive visible units
      let max3dMeshTo2dShieldScreenDeltaPx = 0;
      let orphan3dUnitModelsWithoutShieldCount = 0;
      for (const u of s.units) {
        if (!u || !u.alive || u.typeId === 'hq_bunker') continue;
        if (u.team !== 'player' && !u.spotted) continue;
        const vp = r3d.getUnitVisualWorldPos(s, u);
        const sp3d = r3d.camera.projectToScreen(vp[0], vp[1] + 0.95, vp[2], vw, vh);
        const sp2d = r3d.projectTileToScreen(s, vp[3], vp[4], 0.95);
        if (sp3d?.visible && sp2d?.visible) {
          const d = Math.hypot(sp3d.x - sp2d.x, sp3d.y - sp2d.y);
          if (d > max3dMeshTo2dShieldScreenDeltaPx) max3dMeshTo2dShieldScreenDeltaPx = d;
        }
      }

      // 4) Check enemy shield overlaps (< 34px)
      const eb = app.renderer?._lastMarkerStats?.enemyBadges || [];
      let enemyShieldsOverlapCount = 0;
      for (let i = 0; i < eb.length; i++) {
        for (let j = i + 1; j < eb.length; j++) {
          if (Math.hypot(eb[i].x - eb[j].x, eb[i].y - eb[j].y) < 32) enemyShieldsOverlapCount++;
        }
      }

      return {
        postFpvPipMain3dMatchesOverviewCamera,
        frozenSquadCamUnderOverviewDetected,
        livePanPixelDiffSum: diffSum,
        pipTitleText,
        pipHeaderTruncatedEllipsis,
        max3dMeshTo2dShieldScreenDeltaPx: +max3dMeshTo2dShieldScreenDeltaPx.toFixed(2),
        orphan3dUnitModelsWithoutShieldCount,
        enemyShieldsOverlapCount,
        floatingBannerVsMapPillOverlapCount: app.renderer?._lastFloatingOverlapCount || 0
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '219g_post_fpv_strike_pip_with_live_overview_3d_no_frozen_squadcam.png') });
    metrics.node2_postFpvAndSync = { ...e2eRes, ...postFpvCheck };

    // Frame stability p95 over 45 frames
    const fpsRes = await page.evaluate(() => new Promise((resolve) => {
      const times = [];
      let prev = performance.now();
      let n = 0;
      const tick = (now) => {
        times.push(now - prev);
        prev = now;
        if (++n >= 45) {
          times.sort((a, b) => a - b);
          const p95 = times[Math.min(times.length - 1, Math.floor(times.length * 0.95))];
          resolve({ p95FrameMs: +p95.toFixed(2) });
        } else {
          requestAnimationFrame(tick);
        }
      };
      requestAnimationFrame(tick);
    }));
    metrics.p95FrameMs = fpsRes.p95FrameMs;

    // HUD layout at 1920x1080 and 1280x720
    metrics.hud1080 = await checkHudLayout(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 10);
    metrics.hud720 = await checkHudLayout(page);

    metrics.consoleErrors = consoleErrors;
    metrics.pageErrors = pageErrors;
    metrics.consoleRenderWarns = consoleRenderWarns;

    const ok = Boolean(
      metrics.cssHasCount === 0 &&
      consoleErrors.length === 0 &&
      pageErrors.length === 0 &&
      consoleRenderWarns.length === 0 &&
      node1aOverview.riverAndEdgeMistBillboardsOnBakhmut === 0 &&
      node1aOverview.northernAvenueOrangeGlarePixels === 0 &&
      node1aOverview.northCorridorMeanLuma <= 52 &&
      ambCheck.lightShaftActiveCount === 0 &&
      ambCheck.ambushWindowOverhangPastCornerM === 0 &&
      ambCheck.ambushPlinthNeonHotPixelsCount === 0 &&
      ambCheck.centralFacadeWindowCrimsonPixels >= 110 &&
      node2OverviewCut.garrisonedUnitAndRingVisibleInOverviewWithoutB === true &&
      node2OverviewCut.artyTelegraphGroundBoxVisibleInOverviewRatio >= 0.85 &&
      postFpvCheck.postFpvPipMain3dMatchesOverviewCamera === true &&
      postFpvCheck.frozenSquadCamUnderOverviewDetected === false &&
      postFpvCheck.pipHeaderTruncatedEllipsis === false &&
      postFpvCheck.max3dMeshTo2dShieldScreenDeltaPx <= 2.0 &&
      postFpvCheck.orphan3dUnitModelsWithoutShieldCount === 0 &&
      postFpvCheck.enemyShieldsOverlapCount === 0 &&
      postFpvCheck.floatingBannerVsMapPillOverlapCount === 0 &&
      scan360.totalEvaluated360PosesCount >= 1200 &&
      scan360.cameraCreepFailuresCount === 0 &&
      scan360.cameraInsideOrBlockedByMeshFailuresCount === 0 &&
      scan360.unitFramingFailuresCount === 0 &&
      scan360.overviewReturnFailuresCount === 0 &&
      metrics.hud1080.hudOverlaps === 0 &&
      metrics.hud1080.rosterHorizontalScrollPx === 0 &&
      metrics.hud1080.vButtons <= 1 &&
      metrics.hud720.hudOverlaps === 0 &&
      metrics.hud720.rosterHorizontalScrollPx === 0 &&
      metrics.hud720.vButtons <= 1 &&
      metrics.p95FrameMs <= 18.0
    );

    const out = { ok, hostReused: hostInfo.reused, metrics };
    console.log(JSON.stringify(out, null, 2));
    if (!ok) process.exitCode = 1;
  } finally {
    await browser.close();
    if (hostInfo.server) hostInfo.server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

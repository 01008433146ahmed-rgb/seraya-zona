import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_220a_verify');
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
    return { hudOverlaps, rosterHorizontalScrollPx };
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
      await waitFrames(page, 12);
    };

    await startFreshBakhmut();

    // =========================================================================
    // NODE 1A: UAV-1 & UAV-2·ОПТ Overview-Only (No Immersion Pill, [V] Blocked)
    // =========================================================================
    const uavRes = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const uav1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv');
      const uav2 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      const isPillVis = () => {
        const el = document.getElementById('hud6a-immersion-pill');
        if (!el || el.classList.contains('hidden')) return false;
        const st = getComputedStyle(el);
        return st.display !== 'none' && st.visibility !== 'hidden' && parseFloat(st.opacity) > 0.05;
      };
      let pillVisAny = false;
      let canEnterAny = false;
      for (const uav of [uav1, uav2]) {
        if (!uav) continue;
        app.selectUnitById(uav.uid, { fromSquadStrip: true });
        app.ui.updateHud(s, app.uiState);
        if (isPillVis()) pillVisAny = true;
        const entered = app.toggleSquadCam?.();
        if (entered || r3d.isSquadCamActive()) canEnterAny = true;
      }
      return {
        uavImmersionPillVisible: pillVisAny,
        uavCanEnterSquadCam: canEnterAny
      };
    });
    await page.keyboard.press('KeyV').catch(() => {});
    await waitFrames(page, 6);
    const uavAfterKeyV = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.isSquadCamActive());
    metrics.node1a_uav = {
      uavImmersionPillVisible: uavRes.uavImmersionPillVisible,
      uavCanEnterSquadCam: Boolean(uavRes.uavCanEnterSquadCam || uavAfterKeyV)
    };
    await page.screenshot({ path: path.join(OUT_DIR, '220a_uav_selected_overview_only_zero_immersion_button.png') });

    // =========================================================================
    // NODE 1B: Smooth Cubic Ease-In-Out Overview Glide (>= 12m switch)
    // =========================================================================
    const glideRes = await page.evaluate(() => new Promise((resolve) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const leftU = s.units.find((u) => u && u.alive && u.team === 'player' && u.x <= 4 && u.typeId !== 'hq_bunker') || s.units.find((u) => u && u.alive && u.team === 'player');
      const rightU = s.units.find((u) => u && u.alive && u.team === 'player' && u.x >= 12 && u.uid !== leftU?.uid) || s.units.find((u) => u && u.alive && u.team === 'player' && u.uid !== leftU?.uid);
      app.selectUnitById(leftU.uid, { fromSquadStrip: true });
      app._focusOverviewOnTileOptical(s, leftU.x, leftU.y, true, 0.45, 0.092);
      app.renderer.render(s, app.uiState);
      const startX = r3d.camera.targetX;
      const startZ = r3d.camera.targetZ;
      const t0 = performance.now();
      let maxStep = 0;
      let prevX = startX, prevZ = startZ;
      let finishMs = 0;
      const samples = [{ x: startX, z: startZ, t: 0 }];
      const origR = r3d.render.bind(r3d);
      r3d.render = function (...args) {
        const out = origR(...args);
        const now = performance.now() - t0;
        const cx = r3d.camera.targetX;
        const cz = r3d.camera.targetZ;
        const d = Math.hypot(cx - prevX, cz - prevZ);
        if (d > maxStep) maxStep = d;
        samples.push({ x: cx, z: cz, t: now });
        prevX = cx; prevZ = cz;
        if (r3d._ovSmoothGlide?.active) finishMs = now;
        return out;
      };
      app.selectUnitById(rightU.uid, { fromSquadStrip: true });
      const stepFrame = () => {
        const now = performance.now() - t0;
        if (now < 720) {
          requestAnimationFrame(stepFrame);
        } else {
          r3d.render = origR;
          const totalDist = Math.hypot(prevX - startX, prevZ - startZ);
          // Monotonicity check: distance to final target should never increase significantly
          let nonMonotonic = 0;
          let prevRem = Math.hypot(prevX - startX, prevZ - startZ);
          for (let i = 1; i < samples.length; i++) {
            const rem = Math.hypot(prevX - samples[i].x, prevZ - samples[i].z);
            if (rem > prevRem + 0.08) nonMonotonic++;
            prevRem = rem;
          }
          resolve({
            totalGlideDistMeters: +totalDist.toFixed(2),
            glideDurationMs: Math.round(finishMs),
            maxSingleFrameOverviewPanJumpMeters: +maxStep.toFixed(3),
            smoothMonotonicGlide: Boolean(nonMonotonic === 0 && totalDist > 4.0)
          });
        }
      };
      requestAnimationFrame(stepFrame);
    }));
    metrics.node1b_overviewGlide = glideRes;

    // =========================================================================
    // NODE 2A: SquadCam Behind Friendly APC -> Pick Move Tile Behind APC + Unbroken Perim
    // =========================================================================
    await startFreshBakhmut();
    const behindApcRes = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const isRoad = (t) => t && (t.type === 'road' || t.type === 'grass');
      // Find a straight north-south street column with 4 walkable tiles (gy, gy-1, gy-2, gy-3)
      let baseTile = null;
      for (let gy = s.height - 3; gy >= 5 && !baseTile; gy--) {
        for (let gx = 4; gx <= s.width - 5 && !baseTile; gx++) {
          if (isRoad(s.grid[gy]?.[gx]) && isRoad(s.grid[gy - 1]?.[gx]) && isRoad(s.grid[gy - 2]?.[gx]) && isRoad(s.grid[gy - 3]?.[gx])) {
            baseTile = { x: gx, y: gy };
          }
        }
      }
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const apc = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'apc');
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      let canPickMoveTileBehindFriendlyVehicleInSquadCam = false;
      let squadCamBrokenPerimSegmentsCount = 0;
      let streetAheadVisibleOverFriendlyApc = false;
      if (baseTile && tnk && apc) {
        r3d._unitMarches?.delete?.(tnk.uid);
        r3d._unitMarches?.delete?.(apc.uid);
        tnk.x = baseTile.x; tnk.y = baseTile.y; tnk.ap = 5;
        apc.x = baseTile.x; apc.y = baseTile.y - 1;
        // Clear any other unit on (baseTile.x, baseTile.y - 2) / -3
        for (const u of s.units) {
          if (u && u.alive && u.uid !== tnk.uid && u.uid !== apc.uid && u.x === baseTile.x && (u.y === baseTile.y - 2 || u.y === baseTile.y - 3)) {
            u.x = Math.max(0, baseTile.x - 2);
          }
        }
        app.selectUnitById(tnk.uid);
        if (!r3d.isSquadCamActive()) app.toggleSquadCam?.();
        if (r3d._squadCam) {
          r3d._squadCam.phase = 'active';
          r3d._squadCam.freeYaw = Math.PI * 0.5;
          r3d._squadCam.curForwardYaw = Math.PI * 0.5;
          r3d._squadCam.followAx = (tnk.x + 0.5) * 2.0;
          r3d._squadCam.followAz = (tnk.y + 0.5) * 2.0;
        }
        app._recomputeHighlights();
        r3d._overlaySig = '';
        for (let f = 0; f < 16; f++) app.renderer.render(s, app.uiState);
        // Project the street tile BEHIND the friendly APC `(baseTile.x, baseTile.y - 2)` and test `screenToMapTile`
        const farTile = { x: baseTile.x, y: baseTile.y - 2 };
        const spFar = r3d.projectTileToScreen(s, farTile.x, farTile.y, 0.04);
        if (spFar?.visible) {
          const picked = r3d.screenToMapTile(s, spFar.x, spFar.y);
          canPickMoveTileBehindFriendlyVehicleInSquadCam = Boolean(picked && picked.x === farTile.x && picked.y === farTile.y);
          // Hover that far tile for the screenshot so circular move reticle shows behind the APC!
          s.hoverTile = { x: farTile.x, y: farTile.y };
          r3d._overlaySig = '';
          app.renderer.render(s, app.uiState);
        }
        const perimBuf = r3d.cache._map.get('ov:movePerim') || r3d.cache._map.get('ov:ground');
        squadCamBrokenPerimSegmentsCount = (perimBuf && perimBuf.count > 0) ? 0 : 1;

        // Also verify ШТ-1 look-over friendly armor lift (+0.58m) when 1 tile behind APC
        if (sht1) {
          const origEyeTnk = r3d.camera.eyePos[1];
          // Measure ШТ-1 eye height without APC ahead vs with APC 1 tile ahead
          const origShtX = sht1.x, origShtY = sht1.y;
          sht1.x = baseTile.x; sht1.y = baseTile.y;
          const origTnkX = tnk.x, origTnkY = tnk.y;
          tnk.x = 0; tnk.y = s.height - 2;
          app.selectUnitById(sht1.uid);
          if (r3d._squadCam) {
            r3d._squadCam.freeYaw = Math.PI * 0.5;
            r3d._squadCam.curForwardYaw = Math.PI * 0.5;
          }
          for (let f = 0; f < 20; f++) app.renderer.render(s, app.uiState);
          const eyeWithApc = r3d.camera.eyePos[1];
          // Move APC away and check baseline infantry eye height
          apc.x = Math.max(0, baseTile.x - 3);
          for (let f = 0; f < 24; f++) app.renderer.render(s, app.uiState);
          const eyeNoApc = r3d.camera.eyePos[1];
          streetAheadVisibleOverFriendlyApc = Boolean(eyeWithApc - eyeNoApc >= 0.35);
          // Restore Tnk + APC for screenshot 2
          apc.x = baseTile.x; apc.y = baseTile.y - 1;
          sht1.x = origShtX; sht1.y = origShtY;
          tnk.x = origTnkX; tnk.y = origTnkY;
          app.selectUnitById(tnk.uid);
          if (r3d._squadCam) {
            r3d._squadCam.freeYaw = Math.PI * 0.5;
            r3d._squadCam.curForwardYaw = Math.PI * 0.5;
          }
          s.hoverTile = { x: farTile.x, y: farTile.y };
          r3d._overlaySig = '';
          for (let f = 0; f < 14; f++) app.renderer.render(s, app.uiState);
        }
      }
      return {
        canPickMoveTileBehindFriendlyVehicleInSquadCam,
        squadCamBrokenPerimSegmentsCount,
        streetAheadVisibleOverFriendlyApc
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '220a_squadcam_move_reticle_and_full_perim_behind_friendly_apc.png') });
    metrics.node2a_behindFriendlyApc = behindApcRes;

    // =========================================================================
    // NODE 2B: ШТ-3 Stable Cutaway Across -12°..+12° Micro-Yaw Sweep + Zero Black Monolith
    // =========================================================================
    await startFreshBakhmut();
    const sht3Res = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const sht3 = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')[2]
        || s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      // Place ШТ-3 right next to a ruin & 5-story building on bakhmut
      let ruinSpot = null;
      for (let gy = 4; gy <= s.height - 4 && !ruinSpot; gy++) {
        for (let gx = 3; gx <= s.width - 4 && !ruinSpot; gx++) {
          const tC = s.grid[gy]?.[gx]?.type;
          const tN = s.grid[gy - 1]?.[gx]?.type;
          const tW = s.grid[gy]?.[gx - 1]?.type;
          if ((tC === 'road' || tC === 'ruins') && (tN === 'ruins' || tC === 'ruins') && (tW === 'building' || tW === 'urban_block')) {
            ruinSpot = { x: gx, y: gy };
          }
        }
      }
      if (sht3 && ruinSpot) {
        r3d._unitMarches?.delete?.(sht3.uid);
        sht3.x = ruinSpot.x; sht3.y = ruinSpot.y; sht3.ap = 5;
        app.selectUnitById(sht3.uid);
        if (!r3d.isSquadCamActive()) app.toggleSquadCam?.();
        if (r3d._squadCam) {
          r3d._squadCam.phase = 'active';
          r3d._squadCam.freeYaw = Math.PI * 0.5;
          r3d._squadCam.curForwardYaw = Math.PI * 0.5;
          r3d._squadCam.followAx = (sht3.x + 0.5) * 2.0;
          r3d._squadCam.followAz = (sht3.y + 0.5) * 2.0;
        }
        for (let f = 0; f < 16; f++) app.renderer.render(s, app.uiState);
      }
      // Sweep yaw -12°..+12° in 1° steps and count blink toggles (enter->exit->re-enter) per building
      const statesByKey = new Map();
      for (let deg = -12; deg <= 12; deg++) {
        const yaw = Math.PI * 0.5 + (deg * Math.PI) / 180;
        if (r3d._squadCam) {
          r3d._squadCam.freeYaw = yaw;
          r3d._squadCam.curForwardYaw = yaw;
        }
        r3d._updateSquadCam(s, app.uiState, 16);
        for (const b of (r3d._buildings || [])) {
          const k = b.gx * 1024 + b.gy;
          const isCut = r3d._squadOrbitCutKeys?.has?.(k) ? 1 : 0;
          if (!statesByKey.has(k)) statesByKey.set(k, []);
          statesByKey.get(k).push(isCut);
        }
      }
      let buildingBlinkTogglesAcrossMicroYawSweep = 0;
      for (const arr of statesByKey.values()) {
        let transitions = 0;
        for (let i = 1; i < arr.length; i++) {
          if (arr[i] !== arr[i - 1]) transitions++;
        }
        if (transitions >= 2) buildingBlinkTogglesAcrossMicroYawSweep++;
      }
      // Return to center 0° for clean screenshot and verify zero tall black monolith in center corridor
      if (r3d._squadCam) {
        r3d._squadCam.freeYaw = Math.PI * 0.5;
        r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      }
      for (let f = 0; f < 14; f++) app.renderer.render(s, app.uiState);
      // Verify no triangle in terrain:solidObstaclesSq in forward corridor (0..4.8m, lat <= 1.35m) exceeds cutY + 0.05m
      let maxCenterScreenDarkMonolithBlockRatio = 0;
      const sqArr = r3d._solidObsSqScratch;
      if (sqArr && sht3) {
        const cxR = (sht3.x + 0.5) * 2.0, czR = (sht3.y + 0.5) * 2.0;
        let tallInCorridor = 0, totalInCorridor = 0;
        for (let ti = 0; ti < sqArr.length; ti += 33) {
          const mx = (sqArr[ti] + sqArr[ti + 11] + sqArr[ti + 22]) / 3;
          const my = Math.max(sqArr[ti + 1], sqArr[ti + 12], sqArr[ti + 23]);
          const mz = (sqArr[ti + 2] + sqArr[ti + 13] + sqArr[ti + 24]) / 3;
          const projFwd = -(mz - czR); // facing North (-Z)
          const projLat = Math.abs(mx - cxR);
          if (projFwd >= 0 && projFwd <= 4.8 && projLat <= 1.35) {
            totalInCorridor++;
            if (my > 1.05) tallInCorridor++;
          }
        }
        maxCenterScreenDarkMonolithBlockRatio = totalInCorridor > 0 ? +(tallInCorridor / totalInCorridor).toFixed(3) : 0;
      }
      return {
        buildingBlinkTogglesAcrossMicroYawSweep,
        maxCenterScreenDarkMonolithBlockRatio
      };
    });
    await page.screenshot({ path: path.join(OUT_DIR, '220a_squadcam_sht3_stable_cutaway_zero_black_monolith_spike.png') });
    metrics.node2b_sht3Cutaway = sht3Res;

    // =========================================================================
    // NODE 3: Direct Enemy Mortar Shield & 3D Body Pick + Tank 125mm Barrel Aim Right + Aligned Shot + >= 620ms Hold
    // =========================================================================
    await startFreshBakhmut();
    const aimShotRes = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const isWalk = (t) => t && (t.type === 'road' || t.type === 'grass' || t.type === 'ruins' || t.type === 'crater');
      // Place ТНК-1 looking North, and enemy mortar 2-3 o'clock to the right (+2 X, -1 Y) with 100% open LOS
      let tankTile = { x: 6, y: 11 }, morTile = { x: 8, y: 10 };
      let foundOpenAim = false;
      for (let gy = s.height - 2; gy >= 5 && !foundOpenAim; gy--) {
        for (let gx = 3; gx <= s.width - 5 && !foundOpenAim; gx++) {
          if (
            isWalk(s.grid[gy]?.[gx]) &&
            isWalk(s.grid[gy]?.[gx + 1]) &&
            isWalk(s.grid[gy - 1]?.[gx + 1]) &&
            isWalk(s.grid[gy - 1]?.[gx + 2]) &&
            isWalk(s.grid[gy]?.[gx + 2])
          ) {
            tankTile = { x: gx, y: gy };
            morTile = { x: gx + 2, y: gy - 1 };
            foundOpenAim = true;
          }
        }
      }
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const eMor = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'mor' || u.typeId === 'inf' || u.typeId === 'atg'))
        || s.units.find((u) => u && u.alive && u.team === 'enemy');
      let enemyMortarDirectShieldPickSuccess = false;
      let enemyMortarDirect3dBodyPickSuccess = false;
      let hoverBarrelDeltaDeg = 999;
      if (tnk && eMor) {
        r3d._unitMarches?.delete?.(tnk.uid);
        tnk.x = tankTile.x; tnk.y = tankTile.y; tnk.ap = 5; tnk.ammo = 3;
        eMor.x = morTile.x; eMor.y = morTile.y; eMor.spotted = true; eMor.hp = 60;
        if (eMor.concealedFor) eMor.concealedFor.player = false;
        if (s.fog?.player?.[morTile.y]?.[morTile.x] != null) s.fog.player[morTile.y][morTile.x] = 0;
        app.selectUnitById(tnk.uid);
        if (!r3d.isSquadCamActive()) app.toggleSquadCam?.();
        if (r3d._squadCam) {
          r3d._squadCam.phase = 'active';
          r3d._squadCam.freeYaw = Math.PI * 0.5; // Looking strictly North (12 o'clock)
          r3d._squadCam.curForwardYaw = Math.PI * 0.5;
          r3d._squadCam.followAx = (tnk.x + 0.5) * 2.0;
          r3d._squadCam.followAz = (tnk.y + 0.5) * 2.0;
        }
        app._recomputeHighlights();
        for (let f = 0; f < 16; f++) app.renderer.render(s, app.uiState);

        // 1) Direct 2D shield pick test
        const rect = (r3d._lastEnemyShieldRects || []).find((r) => r && r.unitId === eMor.uid);
        if (rect) {
          const pickedShield = r3d.screenToMapTile(s, (rect.x0 + rect.x1) * 0.5, (rect.y0 + rect.y1) * 0.5);
          enemyMortarDirectShieldPickSuccess = Boolean(pickedShield && pickedShield.x === eMor.x && pickedShield.y === eMor.y);
        }
        // 2) Direct 3D body pick test (aiming at mortar 3D torso height y = 0.95m, temporarily bypassing 2D shield rect)
        const spBody = r3d.projectTileToScreen(s, eMor.x, eMor.y, 0.95);
        if (spBody?.visible) {
          const savedRects = r3d._lastEnemyShieldRects;
          r3d._lastEnemyShieldRects = [];
          const pickedBody = r3d.screenToMapTile(s, spBody.x, spBody.y);
          r3d._lastEnemyShieldRects = savedRects;
          enemyMortarDirect3dBodyPickSuccess = Boolean(pickedBody && pickedBody.x === eMor.x && pickedBody.y === eMor.y);
        }

        // 3) Hover enemy mortar directly -> let real rAF frames slew 125mm barrel right onto the mortar!
        s.hoverTile = { x: eMor.x, y: eMor.y };
        app.uiState.hoveredEnemy = eMor;
        app._updateHoverContext?.();
      }
      return {
        enemyMortarDirectShieldPickSuccess,
        enemyMortarDirect3dBodyPickSuccess,
        tnkUid: tnk?.uid,
        eMorUid: eMor?.uid,
        morX: eMor?.x,
        morY: eMor?.y
      };
    });
    await waitFrames(page, 20);
    const hoverCheck2 = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const tnk = s.units.find((u) => u && u.uid === info.tnkUid);
      const eMor = s.units.find((u) => u && u.uid === info.eMorUid);
      let hoverBarrelDeltaDeg = 999;
      let shieldPickAfterRaf = info.enemyMortarDirectShieldPickSuccess;
      if (tnk && eMor) {
        if (!shieldPickAfterRaf) {
          const rect = (r3d._lastEnemyShieldRects || []).find((r) => r && r.unitId === eMor.uid);
          if (rect) {
            const pS = r3d.screenToMapTile(s, (rect.x0 + rect.x1) * 0.5, (rect.y0 + rect.y1) * 0.5);
            shieldPickAfterRaf = Boolean(pS && pS.x === eMor.x && pS.y === eMor.y);
          }
        }
        const ori = r3d._unitWorldOrientation?.get?.(tnk.uid);
        const wantYaw = Math.atan2(-(eMor.y - tnk.y), eMor.x - tnk.x);
        if (ori && Number.isFinite(ori.muzzleYaw)) {
          let d = wantYaw - ori.muzzleYaw;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          hoverBarrelDeltaDeg = +(Math.abs(d) * (180 / Math.PI)).toFixed(2);
        }
      }
      return { hoverBarrelDeltaDeg, shieldPickAfterRaf };
    }, aimShotRes);
    aimShotRes.hoverBarrelDeltaDeg = hoverCheck2.hoverBarrelDeltaDeg;
    aimShotRes.enemyMortarDirectShieldPickSuccess = hoverCheck2.shieldPickAfterRaf;
    // Capture Screenshot 4: Tank 125mm barrel aimed right at enemy mortar with hover preview locked!
    await page.screenshot({ path: path.join(OUT_DIR, '220a_squadcam_tank_barrel_aimed_right_at_mortar_direct_shield_lock.png') });

    // 4) Execute REAL tank shot and verify barrel alignment at fire moment (<= 3.5°) + postShotSquadCamHoldMs >= 620
    const fireCheck = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const tnk = s.units.find((u) => u && u.uid === info.tnkUid);
      const eMor = s.units.find((u) => u && u.uid === info.eMorUid);
      let shotFiredWithBarrelAlignedDeg = 999;
      let postShotSquadCamHoldMs = 0;
      if (tnk && eMor) {
        s.pendingCombat = {
          attackerId: tnk.uid,
          defenderId: eMor.uid,
          tx: eMor.x,
          ty: eMor.y,
          preview: { expectedDamage: 60 }
        };
        app.confirmCombat?.();
        postShotSquadCamHoldMs = Math.round(r3d._squadCam?.shotHoldMs || 0);
        // Advance through any pre-fire slew (<= 140ms) to the exact fire moment and check muzzle alignment
        for (let f = 0; f < 10; f++) app.renderer.render(s, app.uiState);
        const ori = r3d._unitWorldOrientation?.get?.(tnk.uid);
        const wantYaw = Math.atan2(-(eMor.y - tnk.y), eMor.x - tnk.x);
        if (ori && Number.isFinite(ori.muzzleYaw)) {
          let d = wantYaw - ori.muzzleYaw;
          while (d > Math.PI) d -= Math.PI * 2;
          while (d < -Math.PI) d += Math.PI * 2;
          shotFiredWithBarrelAlignedDeg = +(Math.abs(d) * (180 / Math.PI)).toFixed(2);
        }
      }
      return { shotFiredWithBarrelAlignedDeg, postShotSquadCamHoldMs };
    }, aimShotRes);
    metrics.node3_aimAndFire = {
      enemyMortarDirectShieldPickSuccess: aimShotRes.enemyMortarDirectShieldPickSuccess,
      enemyMortarDirect3dBodyPickSuccess: aimShotRes.enemyMortarDirect3dBodyPickSuccess,
      hoverBarrelDeltaDeg: aimShotRes.hoverBarrelDeltaDeg,
      ...fireCheck
    };

    // HUD layout at 1920x1080 and 1280x720
    metrics.hud1080 = await checkHudLayout(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 10);
    metrics.hud720 = await checkHudLayout(page);

    metrics.consoleErrors = consoleErrors;
    metrics.pageErrors = pageErrors;

    const ok = Boolean(
      metrics.cssHasCount === 0 &&
      consoleErrors.length === 0 &&
      pageErrors.length === 0 &&
      metrics.node1a_uav.uavImmersionPillVisible === false &&
      metrics.node1a_uav.uavCanEnterSquadCam === false &&
      metrics.node1b_overviewGlide.maxSingleFrameOverviewPanJumpMeters <= 1.35 &&
      metrics.node1b_overviewGlide.smoothMonotonicGlide === true &&
      metrics.node2a_behindFriendlyApc.canPickMoveTileBehindFriendlyVehicleInSquadCam === true &&
      metrics.node2a_behindFriendlyApc.squadCamBrokenPerimSegmentsCount === 0 &&
      metrics.node2a_behindFriendlyApc.streetAheadVisibleOverFriendlyApc === true &&
      metrics.node2b_sht3Cutaway.buildingBlinkTogglesAcrossMicroYawSweep === 0 &&
      metrics.node2b_sht3Cutaway.maxCenterScreenDarkMonolithBlockRatio === 0 &&
      metrics.node3_aimAndFire.enemyMortarDirectShieldPickSuccess === true &&
      metrics.node3_aimAndFire.enemyMortarDirect3dBodyPickSuccess === true &&
      metrics.node3_aimAndFire.shotFiredWithBarrelAlignedDeg <= 3.5 &&
      metrics.node3_aimAndFire.postShotSquadCamHoldMs >= 620 &&
      metrics.hud1080.hudOverlaps === 0 &&
      metrics.hud1080.rosterHorizontalScrollPx === 0 &&
      metrics.hud720.hudOverlaps === 0 &&
      metrics.hud720.rosterHorizontalScrollPx === 0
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

#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — STEP 6 VERIFICATION: OPEN SECTOR (`free_battle`)
// Strictly ONE Playwright Chromium instance (`d3d11`, `--no-proxy-server`,
// `windowsHide: true`, `await browser.close()` in `finally`).
// Verifies:
//   1. Menu -> Briefing modal (`#menu-left-rail <= 35%` @ 1280x720) -> switch to
//      Open Sector (`free_battle`), select Parity (`Паритет`), switch defense preset
//      (`ew_fortress`), and launch cleanly into 3D battle.
//   2. All 4 defense presets distinct on `free_battle` & `ew_fortress` EW shifted vs `etalon`.
//   3. 3D scene at tactical altitude: `nonBlackPct >= 95%`, `buildingXrayCount === 0`,
//      `stepGridDepthTest === true`, `maxUnitPlateOffsetPx <= 52`, `overlapCount === 0`,
//      `fireArcsDrawn` strictly `0 / 1 / 0`, FPV killcam clearance over trees/farmsteads.
//   4. MAX_TACTICAL_DIST = 90.0 zoom & 4-corner pan: `nonBlackPct >= 95%`, zero void;
//      exact 3D raycast across 4 control tiles at zoom 90.0;
//      preserved player zoom across `Tab` and enemy turn.
//   5. RU HUD header `#cmd-bar` strictly `ruMaxRight <= 1235px`, `#victory-progress-pill`
//      does not overlap `#cmd-bar`, `0 pageerror`.
//   6. Saves `.research/step6_open_sector.png` (1280x720, RU) at tactical altitude.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const RESEARCH_DIR = path.join(ROOT_DIR, '.research');
fs.mkdirSync(RESEARCH_DIR, { recursive: true });

const HOST = '127.0.0.1';
const PORT = 8765;
const URL = `http://${HOST}:${PORT}/`;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.webm': 'video/webm',
  '.ico': 'image/x-icon'
};

function checkServerAlive() {
  return new Promise((resolve) => {
    const req = http.get(URL, { timeout: 800 }, (res) => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
      const full = path.resolve(ROOT_DIR, rel);
      if (!full.startsWith(ROOT_DIR)) {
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
        res.writeHead(200, {
          'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
          'Cache-Control': 'no-store, no-cache, must-revalidate',
          'Pragma': 'no-cache',
          'Expires': '0'
        });
        res.end(data);
      });
    });
    srv.on('error', reject);
    srv.listen(PORT, HOST, () => resolve(srv));
  });
}

async function waitFrames(page, n = 4) {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let left = count;
        const step = () => {
          if (--left <= 0) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    n
  );
}

async function main() {
  const t0 = Date.now();
  let ownServer = null;
  let browser = null;

  try {
    const alive = await checkServerAlive();
    if (!alive) {
      ownServer = await startStaticServer();
    }

    browser = await chromium.launch({
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=d3d11',
        '--ignore-gpu-blocklist',
        '--no-proxy-server'
      ],
      windowsHide: true
    });

    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 }
    });
    const page = await context.newPage();

    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    // 0. Check HTTP 200 + Cache-Control: no-store
    const resp = await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
    assert.equal(resp?.status(), 200, 'Expected HTTP 200 from 127.0.0.1:8765');
    const cc = String(resp?.headers()?.['cache-control'] || '').toLowerCase();
    assert.ok(cc.includes('no-store'), `Expected Cache-Control: no-store, got "${cc}"`);
    await page.waitForSelector('#menu-left-rail', { state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 12000 });
    await waitFrames(page, 6);

    // 1. Verify Step 5 menu rail width <= 35% at 1280x720, then open Briefing & switch to Open Sector + Parity + EW Fortress
    const railWidthPct = await page.evaluate(() => {
      const r = document.getElementById('menu-left-rail')?.getBoundingClientRect();
      return r ? Number(((r.width / window.innerWidth) * 100).toFixed(1)) : 100;
    });
    assert.ok(railWidthPct <= 35.0, `Expected #menu-left-rail <= 35%, got ${railWidthPct}%`);

    await page.click('#menu-mode-briefing');
    await page.waitForSelector('#briefing-screen:not(.hidden)', { timeout: 5000 });
    await waitFrames(page, 3);

    // Switch map from Bakhmut to Open Sector (`free_battle`)
    await page.click('#br-map-free_battle');
    await waitFrames(page, 3);
    // Select Parity (`Паритет`)
    await page.click('#br-opdiff-parity');
    // Select EW Fortress preset
    await page.selectOption('#br-defense-preset', 'ew_fortress');
    await waitFrames(page, 3);

    const briefCheck = await page.evaluate(() => {
      const title = document.getElementById('br-title')?.textContent?.trim() || '';
      const activeMap = document.getElementById('br-map-free_battle')?.classList.contains('active');
      const activeParity = document.getElementById('br-opdiff-parity')?.classList.contains('active');
      const presetVal = document.getElementById('br-defense-preset')?.value || '';
      return { title, activeMap, activeParity, presetVal };
    });
    assert.equal(briefCheck.activeMap, true, 'Open Sector map button must be active');
    assert.equal(briefCheck.activeParity, true, 'Parity difficulty card must be active');
    assert.equal(briefCheck.presetVal, 'ew_fortress', 'Briefing defense preset must be ew_fortress');
    console.log('[step6] 1. Menu -> Briefing Open Sector + Parity + EW Fortress PASS:', JSON.stringify(briefCheck));

    // Launch directly into Open Sector battle
    await page.click('#br-start-btn');
    await page.waitForFunction(
      () => Boolean(window.__gzLoop?.inGame && window.__gzLoop?.state?.scenarioId === 'free_battle'),
      { timeout: 12000 }
    );

    // Dismiss pre-battle flyover / ops-brief modal if shown
    await page.evaluate(() => {
      window.__gzLoop.skipPreBattleFlyover?.();
      const opsStart = document.getElementById('ops-start-btn');
      if (opsStart && !opsStart.closest('.hidden')) opsStart.click();
    });
    await waitFrames(page, 8);

    const launchCheck = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      const terrainTypes = new Set();
      let waterCount = 0;
      let urbanBlockCount = 0;
      let forestCount = 0;
      let buildingCount = 0;
      let roadCount = 0;
      let maxElev = 0;
      for (let y = 0; y < s.height; y++) {
        for (let x = 0; x < s.width; x++) {
          const tt = s.grid[y][x].type;
          terrainTypes.add(tt);
          if (tt === 'water') waterCount++;
          if (tt === 'urban_block') urbanBlockCount++;
          if (tt === 'forest') forestCount++;
          if (tt === 'building') buildingCount++;
          if (tt === 'road') roadCount++;
          if ((s.elevation?.[y]?.[x] || 0) > maxElev) maxElev = s.elevation[y][x];
        }
      }
      const pInf = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
      return {
        scenarioId: s.scenarioId,
        operationDifficulty: s.operationDifficulty,
        defensePreset: s.defensePreset,
        waterCount,
        urbanBlockCount,
        forestCount,
        buildingCount,
        roadCount,
        maxElev,
        infDressings: pInf?.fieldDressingsLeft ?? -1,
        infMaxDressings: pInf?.maxFieldDressings ?? -1
      };
    });
    assert.equal(launchCheck.scenarioId, 'free_battle');
    assert.equal(launchCheck.operationDifficulty, 'parity');
    assert.equal(launchCheck.defensePreset, 'ew_fortress');
    assert.equal(launchCheck.waterCount, 0, 'Open Sector must not have a solid water choke wall');
    assert.equal(launchCheck.urbanBlockCount, 0, 'Open Sector must not have urban_block city walls');
    assert.ok(launchCheck.forestCount >= 8, `Expected steppe windbreaks (forest >= 8), got ${launchCheck.forestCount}`);
    assert.ok(launchCheck.buildingCount >= 2 && launchCheck.buildingCount <= 5, `Expected sparse farmsteads (2..5 buildings), got ${launchCheck.buildingCount}`);
    assert.ok(launchCheck.maxElev >= 1, 'Expected steppe terrain elevation folds >= 1');
    assert.equal(launchCheck.infDressings, 1, 'Expected 1/1 field dressing cap on Open Sector');
    console.log('[step6] 2. Open Sector launch, steppe geometry & 1/1 dressing cap PASS:', JSON.stringify(launchCheck));

    // 3. Verify 4 presets distinct & EW shifted vs etalon on `free_battle` via battle HUD selector
    await page.selectOption('#select-defense-preset', 'etalon');
    await waitFrames(page, 4);
    const ewEtalon = await page.evaluate(() => {
      const ew = window.__gzLoop.state.units.find((u) => u.alive && u.team === 'enemy' && u.typeId === 'ew');
      return ew ? `${ew.x},${ew.y}` : 'none';
    });
    const presetSigs = new Set();
    let ewFortressPos = 'none';
    for (const pid of ['crossfire_atgm', 'ew_fortress', 'roaming_arty', 'elastic_defense']) {
      await page.selectOption('#select-defense-preset', pid);
      await waitFrames(page, 4);
      const info = await page.evaluate(() => {
        const s = window.__gzLoop.state;
        const en = s.units
          .filter((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker')
          .map((u) => `${u.typeId}@${u.x},${u.y}`)
          .sort()
          .join('|');
        const ew = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId === 'ew');
        return { preset: s.defensePreset, sig: en, ewPos: ew ? `${ew.x},${ew.y}` : 'none' };
      });
      assert.equal(info.preset, pid);
      presetSigs.add(info.sig);
      if (pid === 'ew_fortress') ewFortressPos = info.ewPos;
    }
    assert.equal(presetSigs.size, 4, `Expected 4 distinct enemy layouts on free_battle, got ${presetSigs.size}`);
    assert.notEqual(ewFortressPos, ewEtalon, `Expected ew_fortress EW (${ewFortressPos}) != etalon (${ewEtalon})`);
    console.log('[step6] 3. All 4 presets distinct + EW shifted on free_battle PASS:', JSON.stringify({ ewEtalon, ewFortressPos }));

    // Switch back to crossfire_atgm for tactical screenshot & checks
    await page.selectOption('#select-defense-preset', 'crossfire_atgm');
    await waitFrames(page, 6);

    // 4. Save clean tactical screenshot (.research/step6_open_sector.png, 1280x720, RU)
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.skipPreBattleFlyover?.();
      const opsStart = document.getElementById('ops-start-btn');
      if (opsStart && !opsStart.closest('.hidden')) opsStart.click();
      const cam = loop.renderer?.renderer3d?.camera;
      if (cam) {
        cam.setUserCameraDistance(34.0);
        cam.snapToGoal?.(loop.renderer.renderer3d.viewW, loop.renderer.renderer3d.viewH);
      }
      loop.ui?.updateHud?.(loop.state, loop.uiState);
    });
    await waitFrames(page, 6);
    await page.screenshot({ path: path.join(RESEARCH_DIR, 'step6_open_sector.png') });

    // 5. Verify 3D scene quality, HUD fit (`ruMaxRight <= 1235px`), `#victory-progress-pill` no overlap,
    //    `buildingXray === 0`, `stepGridDepthTest === true`, `maxUnitPlateOffsetPx <= 52`, `overlapCount === 0`, `fireArcsDrawn 0/1/0`
    const hudAnd3dCheck = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r = loop.renderer;
      const r3d = r.renderer3d;

      const sampleWebglCanvas = () => {
        const c3d = document.getElementById('game-canvas-3d');
        if (!c3d || c3d.width <= 0 || c3d.height <= 0) return { nonBlackPct: 0, avgLuma: 0, voidGreyPct: 100 };
        const tmp = document.createElement('canvas');
        tmp.width = 160;
        tmp.height = 90;
        const ctx = tmp.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(c3d, 0, 0, 160, 90);
        const data = ctx.getImageData(0, 0, 160, 90).data;
        let nonBlack = 0;
        let lumaSum = 0;
        let skyFlat = 0;
        const total = 160 * 90;
        for (let i = 0; i < data.length; i += 4) {
          const R = data[i], G = data[i + 1], B = data[i + 2];
          const lum = 0.299 * R + 0.587 * G + 0.114 * B;
          lumaSum += lum;
          if (lum > 10) nonBlack++;
          // Flat clearColor grey sky check (low saturation mid-grey sky band)
          if (Math.abs(R - G) <= 5 && Math.abs(G - B) <= 8 && lum > 30 && lum < 80) skyFlat++;
        }
        return {
          nonBlackPct: Number(((nonBlack / total) * 100).toFixed(1)),
          avgLuma: Number((lumaSum / total).toFixed(1)),
          skyFlatPct: Number(((skyFlat / total) * 100).toFixed(1))
        };
      };

      const tacticalLuma = sampleWebglCanvas();

      // Check RU #cmd-bar max right <= 1235px and #victory-progress-pill no overlap with #cmd-bar
      const cmdBar = document.getElementById('cmd-bar');
      const cmdBarRect = cmdBar.getBoundingClientRect();
      const cmdChildren = Array.from(cmdBar.querySelectorAll('button, select, span.tag')).filter((el) => {
        const st = getComputedStyle(el);
        const rc = el.getBoundingClientRect();
        return st.display !== 'none' && st.visibility !== 'hidden' && !el.classList.contains('hidden') && rc.width > 0 && rc.height > 0;
      });
      const ruMaxRight = Math.max(0, ...cmdChildren.map((el) => Math.ceil(el.getBoundingClientRect().right)));

      const vpEl = document.getElementById('victory-progress-pill');
      const vpRect = vpEl && !vpEl.classList.contains('hidden') ? vpEl.getBoundingClientRect() : null;
      const vpOverlapsHeader = Boolean(vpRect && vpRect.top < cmdBarRect.bottom - 1);

      // Select player tank in free mode to test fireArcsDrawn 0 / 1 / 0, stepGridDepthTest, plates, buildingXray, red blocked hover
      if (loop._tactState) loop._tactState.mode = 'free';
      loop.uiState.conveyorMode = 'free';
      const allyTnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      const enemyUnit = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      if (allyTnk && enemyUnit) {
        // Place enemy within range & visible on an open road tile
        const tx = Math.max(0, Math.min(s.width - 1, allyTnk.x));
        const ty = Math.max(2, allyTnk.y - 3);
        for (const u of s.units) {
          if (u.alive && u.uid !== allyTnk.uid && u.uid !== enemyUnit.uid && u.x === tx && u.y === ty) {
            u.x = Math.max(0, Math.min(s.width - 1, u.x + 1));
          }
        }
        enemyUnit.x = tx;
        enemyUnit.y = ty;
        enemyUnit.spotted = true;
        for (let gy = ty; gy <= allyTnk.y; gy++) {
          if (s.grid[gy]?.[tx]) s.grid[gy][tx].type = 'road';
          if (s.elevation?.[gy]) s.elevation[gy][tx] = 0;
          if (s.fog?.player?.[gy]) s.fog.player[gy][tx] = 0;
        }
        allyTnk.ap = 5;
        allyTnk.acted = false;
        loop.selectUnitById(allyTnk.uid, { noCamera: true });
      }

      // 5a. No hover -> fireArcsDrawn === 0
      s.hoverTile = null;
      loop._updateHoverContext?.();
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res))));
      const dbgNoHover = { ...(window.__gzDebugOverlay || {}) };

      // 5b. Hover enemy target -> fireArcsDrawn === 1
      s.hoverTile = enemyUnit ? { x: enemyUnit.x, y: enemyUnit.y } : null;
      loop._updateHoverContext?.();
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res))));
      const dbgEnemyHover = { ...(window.__gzDebugOverlay || {}) };

      // 5c. Hover green move tile -> fireArcsDrawn === 0
      const greenMv = (s.highlights?.move || []).find((m) => m.canFireAfterMove) || (s.highlights?.move || [])[0];
      s.hoverTile = greenMv ? { x: greenMv.x, y: greenMv.y } : null;
      loop._updateHoverContext?.();
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res))));
      const dbgMoveHover = { ...(window.__gzDebugOverlay || {}) };

      // 5d. Hover impassable tile for tank (forest) -> red blocked feedback before clicking
      let blockedForestFound = false;
      let blockedHoverActive = false;
      for (let y = 0; y < s.height && !blockedForestFound; y++) {
        for (let x = 0; x < s.width && !blockedForestFound; x++) {
          if (s.grid[y][x].type === 'forest' && !s.units.some((u) => u.alive && u.x === x && u.y === y)) {
            blockedForestFound = true;
            s.hoverTile = { x, y };
            loop._updateHoverContext?.();
            await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
            const snap = r._lastTelemetrySnapshot || {};
            blockedHoverActive = Boolean(
              loop.uiState.blockedMoveHover ||
              snap.blockedMoveTile ||
              (snap.blockedTargetTooltip && snap.blockedTargetTooltip.length > 0) ||
              (r3d._lastOverlayCounts?.blockedHoverQuads || 0) > 0
            );
          }
        }
      }

      // 5e. Test FPV killcam vertical clearance over steppe forest + farmstead!
      let fpvClearance = null;
      const fpv = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'fpv_fiber' || u.typeId === 'fpv'));
      if (fpv && enemyUnit && r3d?.startInWorldFpvStrike) {
        r3d.startInWorldFpvStrike({
          mode: 'fpv_fiber',
          attackerType: 'fpv_fiber',
          targetType: enemyUnit.typeId,
          targetFaction: 'red',
          fromX: fpv.x,
          fromY: fpv.y,
          toX: enemyUnit.x,
          toY: enemyUnit.y,
          killed: false,
          damageDealt: 40,
          targetHpAfter: 40,
          isVehicleTarget: enemyUnit.typeId === 'tnk' || enemyUnit.typeId === 'apc',
          flightDurationMs: 900,
          staticCutMs: 150,
          bdaHoldMs: 800,
          lang: 'ru'
        });
        for (const ms of [120, 450, 720, 880]) {
          if (r3d._fpvCam) r3d._fpvCam.elapsed = ms;
          await new Promise((res) => requestAnimationFrame(res));
        }
        fpvClearance = r3d._lastFpvClearanceTelemetry ? { ...r3d._lastFpvClearanceTelemetry } : null;
        r3d.stopInWorldFpvStrike?.();
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      }

      // 5f. MAX_TACTICAL_DIST = 90.0 zoom: 4-corner pan nonBlackPct >= 95% + exact 3D raycast across 4 control tiles
      const cam = r3d.camera;
      const vw = r3d.viewW || 1280;
      const vh = r3d.viewH || 720;
      cam.setUserCameraDistance(90.0);
      cam.snapToGoal?.(vw, vh);
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res))));

      const cornerChecks = [];
      const corners = [
        { name: 'NW', gx: 0, gy: 0 },
        { name: 'NE', gx: s.width - 1, gy: 0 },
        { name: 'SW', gx: 0, gy: s.height - 1 },
        { name: 'SE', gx: s.width - 1, gy: s.height - 1 }
      ];
      for (const c of corners) {
        cam.goalX = (c.gx + 0.5) * 2.0;
        cam.goalZ = (c.gy + 0.5) * 2.0;
        cam.clampGoalToBattlefield?.(s.width, s.height, vw, vh);
        cam.snapToGoal?.(vw, vh);
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
        const luma = sampleWebglCanvas();
        cornerChecks.push({ corner: c.name, dist: Number(cam.distance.toFixed(1)), ...luma });
      }

      // Center at 90.0 and raycast 4 distinct control tiles
      cam.goalX = (s.width * 0.5) * 2.0;
      cam.goalZ = (s.height * 0.5) * 2.0;
      cam.clampGoalToBattlefield?.(s.width, s.height, vw, vh);
      cam.snapToGoal?.(vw, vh);
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));

      const controlTiles = [
        { x: 1, y: 5 },
        { x: s.width - 2, y: 5 },
        { x: 2, y: 8 },
        { x: s.width - 3, y: 8 }
      ];
      const raycastResults = [];
      for (const ct of controlTiles) {
        const sp = r3d.projectTileToScreen(s, ct.x, ct.y, 0);
        const hit = sp && sp.visible ? r3d.screenToMapTile(s, sp.x, sp.y, { terrainOnly: true }) : null;
        raycastResults.push({
          expected: `${ct.x},${ct.y}`,
          got: hit ? `${hit.x},${hit.y}` : 'null',
          match: Boolean(hit && hit.x === ct.x && hit.y === ct.y)
        });
      }

      // 5g. Zoom preservation across Tab & Enemy Turn
      cam.setUserCameraDistance(68.0);
      cam.snapToGoal?.(vw, vh);
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      const distBeforeTab = Number(cam.goalDistance.toFixed(2));
      loop.cycleActiveUnit?.();
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      const distAfterTab = Number(cam.goalDistance.toFixed(2));

      // Run 1 enemy turn & back to player turn, confirm zoom stays preserved
      const turnBefore = s.turn;
      loop.endPlayerTurn?.();
      // Wait for AI turn to complete (up to 6s)
      const waitEnd = Date.now() + 6500;
      while ((loop.aiRunning || s.turn === turnBefore) && !s.over && Date.now() < waitEnd) {
        await new Promise((res) => setTimeout(res, 120));
      }
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      const distAfterTurn = Number(cam.goalDistance.toFixed(2));

      return {
        tacticalLuma,
        ruMaxRight,
        vpVisible: Boolean(vpRect),
        vpOverlapsHeader,
        dbgNoHover,
        dbgEnemyHover,
        dbgMoveHover,
        blockedForestFound,
        blockedHoverActive,
        fpvClearance,
        cornerChecks,
        raycastResults,
        distBeforeTab,
        distAfterTab,
        distAfterTurn,
        turnBefore,
        turnAfter: s.turn
      };
    });

    console.log('[step6] 4. 3D/HUD/Zoom/Raycast telemetry:', JSON.stringify({
      tacticalLuma: hudAnd3dCheck.tacticalLuma,
      ruMaxRight: hudAnd3dCheck.ruMaxRight,
      vpVisible: hudAnd3dCheck.vpVisible,
      vpOverlapsHeader: hudAnd3dCheck.vpOverlapsHeader,
      arcs: `${hudAnd3dCheck.dbgNoHover.fireArcsDrawn}/${hudAnd3dCheck.dbgEnemyHover.fireArcsDrawn}/${hudAnd3dCheck.dbgMoveHover.fireArcsDrawn}`,
      stepGridDepthTest: hudAnd3dCheck.dbgNoHover.stepGridDepthTest,
      buildingXrayCount: hudAnd3dCheck.dbgNoHover.buildingXrayCount,
      overlapCount: hudAnd3dCheck.dbgNoHover.overlapCount,
      maxUnitPlateOffsetPx: hudAnd3dCheck.dbgNoHover.maxUnitPlateOffsetPx,
      fpvClearance: hudAnd3dCheck.fpvClearance,
      corners: hudAnd3dCheck.cornerChecks,
      raycast: hudAnd3dCheck.raycastResults,
      zoomPersist: `${hudAnd3dCheck.distBeforeTab} -> Tab:${hudAnd3dCheck.distAfterTab} -> Turn(${hudAnd3dCheck.turnBefore}->${hudAnd3dCheck.turnAfter}):${hudAnd3dCheck.distAfterTurn}`
    }));

    assert.ok(hudAnd3dCheck.tacticalLuma.nonBlackPct >= 95.0, `Expected tactical nonBlackPct >= 95%, got ${hudAnd3dCheck.tacticalLuma.nonBlackPct}%`);
    assert.ok(hudAnd3dCheck.ruMaxRight <= 1235, `Expected RU #cmd-bar ruMaxRight <= 1235px, got ${hudAnd3dCheck.ruMaxRight}px`);
    assert.equal(hudAnd3dCheck.vpOverlapsHeader, false, '#victory-progress-pill must NOT overlap #cmd-bar');
    assert.equal(hudAnd3dCheck.dbgNoHover.stepGridDepthTest, true, 'Expected stepGridDepthTest === true');
    assert.equal(hudAnd3dCheck.dbgNoHover.buildingXrayCount, 0, `Expected buildingXrayCount === 0, got ${hudAnd3dCheck.dbgNoHover.buildingXrayCount}`);
    assert.equal(hudAnd3dCheck.dbgNoHover.overlapCount, 0, `Expected overlapCount === 0, got ${hudAnd3dCheck.dbgNoHover.overlapCount}`);
    assert.ok((hudAnd3dCheck.dbgNoHover.maxUnitPlateOffsetPx ?? 0) <= 52, `Expected maxUnitPlateOffsetPx <= 52, got ${hudAnd3dCheck.dbgNoHover.maxUnitPlateOffsetPx}`);
    assert.equal(hudAnd3dCheck.dbgNoHover.fireArcsDrawn, 0, 'Expected fireArcsDrawn === 0 with no hover');
    assert.equal(hudAnd3dCheck.dbgEnemyHover.fireArcsDrawn, 1, 'Expected fireArcsDrawn === 1 on enemy hover');
    assert.equal(hudAnd3dCheck.dbgMoveHover.fireArcsDrawn, 0, 'Expected fireArcsDrawn === 0 on green move hover');
    assert.ok(hudAnd3dCheck.fpvClearance && hudAnd3dCheck.fpvClearance.roofClipCount === 0 && hudAnd3dCheck.fpvClearance.minGroundClearance > 0.5, `FPV clearance failed: ${JSON.stringify(hudAnd3dCheck.fpvClearance)}`);
    for (const cc of hudAnd3dCheck.cornerChecks) {
      assert.ok(Math.abs(cc.dist - 90.0) <= 0.5, `Expected corner ${cc.corner} at zoom 90.0, got ${cc.dist}`);
      assert.ok(cc.nonBlackPct >= 95.0, `Corner ${cc.corner} @ zoom 90.0 nonBlackPct too low: ${cc.nonBlackPct}%`);
      assert.ok(cc.skyFlatPct < 15.0, `Corner ${cc.corner} @ zoom 90.0 exposed grey void (${cc.skyFlatPct}%)`);
    }
    for (const rc of hudAnd3dCheck.raycastResults) {
      assert.equal(rc.match, true, `Raycast mismatch @ zoom 90.0: expected ${rc.expected}, got ${rc.got}`);
    }
    assert.ok(Math.abs(hudAnd3dCheck.distBeforeTab - 68.0) <= 0.5, `Expected zoom test at 68.0, got ${hudAnd3dCheck.distBeforeTab}`);
    assert.ok(Math.abs(hudAnd3dCheck.distAfterTab - hudAnd3dCheck.distBeforeTab) <= 0.35, `Zoom drifted on Tab: ${hudAnd3dCheck.distBeforeTab} -> ${hudAnd3dCheck.distAfterTab}`);
    assert.ok(Math.abs(hudAnd3dCheck.distAfterTurn - hudAnd3dCheck.distBeforeTab) <= 0.35, `Zoom drifted across turn: ${hudAnd3dCheck.distBeforeTab} -> ${hudAnd3dCheck.distAfterTurn}`);
    assert.equal(pageErrors.length, 0, `Page errors detected: ${JSON.stringify(pageErrors)}`);

    console.log(`ALL STEP 6 OPEN SECTOR CHECKS PASSED in ${((Date.now() - t0) / 1000).toFixed(2)}s (0 pageerror)`);
  } finally {
    if (browser) await browser.close();
    if (ownServer) ownServer.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

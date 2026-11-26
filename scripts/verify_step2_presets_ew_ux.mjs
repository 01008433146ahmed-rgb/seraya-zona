#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Step 2 Live Browser Smoke Verification:
//   - Starting roster scarcity: 1x fpv (ammo 3), 1x fpv_fiber (ammo 2), supplyPool=6, smokeCharges
//   - 4 procedural defense presets differ cleanly via #select-defense-preset
//   - Active selection UX: golden ring + vertical chevron + dimmed allies + dashed anchor line
//   - Zero Turn-1 `👁 ПЕРЕХВАТ` / ambush noise on allied tanks
//   - Truthful `-70%` building cover tooltip (not +25%/+35%)
//   - EW Dome pre-click hover: RED `85% СРЫВ` (fpv) vs GREEN `100% ПРОБОЙ` (fpv_fiber)
//   - Counter-battery diamond (`cbSignatures` / `ЗАСЕЧКА ЗАЛПА`) through fog
//   - Clean combat log: zero `(badge)`, zero tank locations (`БАШНЯ`/`ДЗ`/`МАНТА`) on infantry/HQ
//   - Dry 16+ allied loss: `playLostContactStatic` + strikethrough `СВЯЗЬ ПОТЕРЯНА`
//   - Mobile reserve arrival + live browser victory with 0 pageerror!
// Strictly ONE Playwright Chromium instance on 127.0.0.1:8765 with d3d11 & browser.close() in finally.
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
const PORT = 8765;
const HOST = '127.0.0.1';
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
      resolve(res.statusCode >= 200 && res.statusCode < 500);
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
    const alreadyUp = await checkServerAlive();
    if (!alreadyUp) {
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

    // 0. Verify HTTP 200 + Cache-Control: no-store on http://127.0.0.1:8765 for HTML, JS & CSS
    const mainResp = await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 15000 });
    assert.equal(mainResp?.status(), 200, 'Expected HTTP 200 from http://127.0.0.1:8765/');
    const htmlCacheHdr = String(mainResp?.headers()?.['cache-control'] || '').toLowerCase();
    assert.ok(htmlCacheHdr.includes('no-store'), `Expected Cache-Control: no-store on index.html, got: "${htmlCacheHdr}"`);
    const assetCacheCheck = await page.evaluate(async () => {
      const jsRes = await fetch('/src/core/combat.js');
      const cssRes = await fetch('/styles/main.css');
      return {
        jsStatus: jsRes.status,
        jsCache: String(jsRes.headers.get('cache-control') || '').toLowerCase(),
        cssStatus: cssRes.status,
        cssCache: String(cssRes.headers.get('cache-control') || '').toLowerCase()
      };
    });
    assert.equal(assetCacheCheck.jsStatus, 200);
    assert.ok(assetCacheCheck.jsCache.includes('no-store'), `Expected no-store on JS, got: "${assetCacheCheck.jsCache}"`);
    assert.equal(assetCacheCheck.cssStatus, 200);
    assert.ok(assetCacheCheck.cssCache.includes('no-store'), `Expected no-store on CSS, got: "${assetCacheCheck.cssCache}"`);
    console.log('[step2-smoke] 0. Dev server 127.0.0.1:8765 Cache-Control: no-store PASS:', JSON.stringify({ htmlCacheHdr, ...assetCacheCheck }));
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 12000 });

    // 1. Launch Bakhmut campaign & verify starting roster scarcity + Turn-1 tank ambush fix
    await page.click('#menu-route-bakhmut');
    await page.waitForFunction(() => Boolean(window.__gzLoop.inGame && window.__gzLoop.state?.scenarioId === 'bakhmut'), { timeout: 10000 });

    // Dismiss ops briefing / flyover cleanly if shown
    await page.evaluate(() => {
      window.__gzLoop.skipPreBattleFlyover?.();
      const opsStart = document.getElementById('ops-start-btn');
      if (opsStart && !opsStart.closest('.hidden')) opsStart.click();
    });
    await waitFrames(page, 6);

    const startCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const pUnits = s.units.filter((u) => u.alive && u.team === 'player');
      const fpv = pUnits.filter((u) => u.typeId === 'fpv');
      const fiber = pUnits.filter((u) => u.typeId === 'fpv_fiber');
      const truck = pUnits.find((u) => u.typeId === 'supply_truck');
      const inf = pUnits.find((u) => u.typeId === 'inf');
      const mor = pUnits.find((u) => u.typeId === 'mor');
      const snap = loop.renderer?._lastTelemetrySnapshot || null;
      return {
        fpvCount: fpv.length,
        fpvMaxAmmo: fpv[0]?.maxAmmo ?? null,
        fiberCount: fiber.length,
        fiberMaxAmmo: fiber[0]?.maxAmmo ?? null,
        supplyPool: truck?.supplyPool ?? null,
        maxSupplyPool: truck?.maxSupplyPool ?? null,
        infSmoke: inf?.smokeCharges ?? null,
        morSmoke: mor?.smokeCharges ?? null,
        allyTankAmbushPills: snap?.unitMarkerStats?.allyTankAmbushPills ?? -1
      };
    });

    assert.equal(startCheck.fpvCount, 1, 'Expected 1x radio fpv');
    assert.equal(startCheck.fpvMaxAmmo, 3, 'Expected radio fpv maxAmmo=3');
    assert.equal(startCheck.fiberCount, 1, 'Expected 1x fpv_fiber');
    assert.equal(startCheck.fiberMaxAmmo, 2, 'Expected fpv_fiber maxAmmo=2');
    assert.equal(startCheck.supplyPool, 6, 'Expected supply_truck supplyPool=6');
    assert.equal(startCheck.maxSupplyPool, 6, 'Expected supply_truck maxSupplyPool=6');
    assert.equal(startCheck.infSmoke, 2, 'Expected inf smokeCharges=2');
    assert.equal(startCheck.morSmoke, 3, 'Expected mor smokeCharges=3');
    assert.equal(startCheck.allyTankAmbushPills, 0, 'Expected ZERO Turn-1 ambush/overwatch pills on allied tanks');
    console.log('[step2-smoke] 1. Scarcity roster & zero Turn-1 tank ambush noise PASS:', JSON.stringify(startCheck));

    // 2. Verify selection UX (golden ring, vertical chevron, dimmed allies, anchor line) + supply_truck card `📦 Кузов: 6/6` + building tooltip `-70%`
    const uxCheck = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      // Select supply_truck and read inspector text
      const truck = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');
      loop.selectUnitById(truck.uid, { noCamera: true });
      loop.ui.updateHud(s, loop.uiState);
      const truckCardText = document.getElementById('unit-inspector')?.textContent || '';

      // Select infantry (in Tact 3), hover a reachable building tile, and verify -70% tooltip + golden ring + chevron + anchor line + dimmed allies
      const inf = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
      if (loop._tactState) loop._tactState.currentTact = 3;
      loop.selectUnitById(inf.uid, { noCamera: true });
      const bldgMove = (s.highlights?.move || []).find((m) => s.grid[m.y]?.[m.x]?.type === 'building');
      const fallbackHover = bldgMove || (s.highlights?.move || [])[0] || { x: Math.max(0, inf.x - 1), y: Math.max(0, inf.y - 1) };
      if (!bldgMove && fallbackHover) {
        s.grid[fallbackHover.y][fallbackHover.x].type = 'building';
        s.grid[fallbackHover.y][fallbackHover.x].hp = 140;
        s.grid[fallbackHover.y][fallbackHover.x].maxHp = 140;
      }
      s.hoverTile = { x: fallbackHover.x, y: fallbackHover.y };
      loop._updateHoverContext?.();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      const snap = loop.renderer?._lastTelemetrySnapshot || {};
      return {
        truckCardHasCargo: truckCardText.includes('Кузов: 6/6') || truckCardText.includes('6/6'),
        selectedGoldenRingDrawn: Boolean(snap.unitMarkerStats?.selectedGoldenRingDrawn),
        selectedChevronDrawn: Boolean(snap.unitMarkerStats?.selectedChevronDrawn),
        anchorLineDrawn: Boolean(snap.unitMarkerStats?.anchorLineDrawn),
        dimmedAllyBadges: snap.unitMarkerStats?.dimmedAllyBadges || 0,
        coverTooltipText: snap.coverTooltipText || ''
      };
    });

    assert.ok(uxCheck.truckCardHasCargo, 'Expected supply_truck card to show Кузов: 6/6');
    assert.ok(uxCheck.selectedGoldenRingDrawn, 'Expected golden ring under selected ally');
    assert.ok(uxCheck.selectedChevronDrawn, 'Expected vertical golden chevron above selected ally');
    assert.ok(uxCheck.anchorLineDrawn, 'Expected thin dashed anchor line to hovered tile');
    assert.ok(uxCheck.dimmedAllyBadges > 0, 'Expected non-selected allied badges to be dimmed');
    assert.ok(uxCheck.coverTooltipText.includes('-70%'), `Expected -70% building cover tooltip, got: "${uxCheck.coverTooltipText}"`);
    console.log('[step2-smoke] 2. Selection UX, cargo 6/6 & -70% cover tooltip PASS:', JSON.stringify(uxCheck));

    // 3. Verify 4 distinct procedural defense presets via #select-defense-preset AND EW coordinate shift in ew_fortress vs etalon
    await page.selectOption('#select-defense-preset', 'etalon');
    await waitFrames(page, 4);
    const ewEtalonPos = await page.evaluate(() => {
      const ew = window.__gzLoop.state.units.find((u) => u.alive && u.team === 'enemy' && u.typeId === 'ew');
      return ew ? `${ew.x},${ew.y}` : 'none';
    });

    const presetSnapshots = {};
    for (const presetId of ['crossfire_atgm', 'ew_fortress', 'roaming_arty', 'elastic_defense']) {
      await page.selectOption('#select-defense-preset', presetId);
      await waitFrames(page, 4);
      presetSnapshots[presetId] = await page.evaluate(() => {
        const s = window.__gzLoop.state;
        const enemies = s.units
          .filter((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker')
          .map((u) => `${u.typeId}@${u.x},${u.y}`)
          .sort()
          .join('|');
        const ew = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId === 'ew');
        return { preset: s.defensePreset, sig: enemies, ewPos: ew ? `${ew.x},${ew.y}` : 'none' };
      });
      assert.equal(presetSnapshots[presetId].preset, presetId, `Preset ${presetId} did not activate`);
    }
    const uniquePresetLayouts = new Set(Object.values(presetSnapshots).map((p) => p.sig));
    assert.equal(uniquePresetLayouts.size, 4, `Expected 4 distinct enemy layouts across 4 presets, got ${uniquePresetLayouts.size}`);
    assert.notEqual(
      presetSnapshots.ew_fortress.ewPos,
      ewEtalonPos,
      `Expected ew_fortress EW (${presetSnapshots.ew_fortress.ewPos}) to shift from etalon (${ewEtalonPos})`
    );
    console.log('[step2-smoke] 3. All 4 defense presets distinct + EW shifted PASS:', {
      etalonEw: ewEtalonPos,
      ewFortressEw: presetSnapshots.ew_fortress.ewPos
    });

    // 4. Verify Step 2.1 WebGL non-black aiming frames, honest FPV killcam BDA, Overwatch log, Fog compass,
    //    unified preview (cover 70%), two-zone sprint, strict fire-denial priority, range contour, calm camera, Tab & badges!
    await page.selectOption('#select-defense-preset', 'ew_fortress');
    await waitFrames(page, 4);

    const step21Check = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r = loop.renderer;

      const sampleWebglLuma = () => {
        const c3d = document.getElementById('game-canvas-3d');
        if (!c3d || c3d.width <= 0 || c3d.height <= 0) return { avgLuma: 0, nonBlackPct: 0 };
        const tmp = document.createElement('canvas');
        tmp.width = 64;
        tmp.height = 36;
        const c2 = tmp.getContext('2d');
        c2.drawImage(c3d, 0, 0, 64, 36);
        const data = c2.getImageData(0, 0, 64, 36).data;
        let sum = 0;
        let nonBlack = 0;
        const px = 64 * 36;
        for (let i = 0; i < data.length; i += 4) {
          const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          sum += lum;
          if (lum > 8) nonBlack++;
        }
        return { avgLuma: Number((sum / px).toFixed(1)), nonBlackPct: Number(((nonBlack / px) * 100).toFixed(1)) };
      };

      // Switch conveyor to free mode for direct manual ergonomics testing (Fire mode, Mortar, Inf, Tab, etc.)
      if (loop._tactState) loop._tactState.mode = 'free';
      loop.uiState.conveyorMode = 'free';

      // 4a. Check WebGL non-black frames in Fire Mode while hovering target with Radio FPV and 82mm Mortar!
      const ew = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId === 'ew');
      ew.spotted = true;
      s.fog.player[ew.y][ew.x] = 0;
      const shieldedEnemy = s.units.find(
        (u) => u.alive && u.team === 'enemy' && u.uid !== ew.uid && Math.abs(u.x - ew.x) + Math.abs(u.y - ew.y) <= 4
      ) || ew;
      shieldedEnemy.spotted = true;
      s.fog.player[shieldedEnemy.y][shieldedEnemy.x] = 0;

      // Put an enemy infantry into a building tile within range of our mortar/rifle to verify unified 70% cover preview!
      const mor = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      const radioFpv = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv');
      const enemyInf = s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
      if (enemyInf && mor) {
        const tx = Math.max(0, Math.min(s.width - 1, mor.x));
        const ty = Math.max(0, Math.min(s.height - 1, mor.y - 4));
        if (!s.units.some((u) => u.alive && u.x === tx && u.y === ty && u.uid !== enemyInf.uid)) {
          enemyInf.x = tx;
          enemyInf.y = ty;
        }
        s.grid[enemyInf.y][enemyInf.x].type = 'building';
        s.grid[enemyInf.y][enemyInf.x].hp = 140;
        s.grid[enemyInf.y][enemyInf.x].maxHp = 140;
        enemyInf.spotted = true;
        s.fog.player[enemyInf.y][enemyInf.x] = 0;
      }

      // Aim with radio FPV in fpv_launch mode
      loop.selectUnitById(radioFpv.uid, { noCamera: true });
      loop.handleUnitActionButton('fpv_launch');
      s.hoverTile = { x: shieldedEnemy.x, y: shieldedEnemy.y };
      loop._updateHoverContext();
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res))));
      const fpvAimLuma = sampleWebglLuma();
      const radioSnap = { ...(r?._lastTelemetrySnapshot || {}) };

      // Aim with 82mm mortar in fire_mode at garrisoned infantry in building -> check non-black WebGL + unified 70% cover & matching damage!
      loop.selectUnitById(mor.uid, { noCamera: true });
      loop.handleUnitActionButton('fire_mode');
      s.hoverTile = { x: enemyInf.x, y: enemyInf.y };
      loop._updateHoverContext();
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res))));
      const morAimLuma = sampleWebglLuma();
      const morSnap = { ...(r?._lastTelemetrySnapshot || {}) };
      const morCallout = (loop.uiState.targetCallouts?.available || []).find((a) => a.x === enemyInf.x && a.y === enemyInf.y) || null;
      const morRangeGrid = loop.uiState.attackRangeGrid || null;

      // 4b. Check strict fire-denial priority (already_acted -> УЖЕ СТРЕЛЯЛ, low AP -> НЕ ХВАТАЕТ ОД, disabled Fire button!)
      loop.cancelActionMode();
      const savedMorActed = mor.acted;
      const savedMorAp = mor.ap;
      mor.acted = true;
      loop._recomputeHighlights();
      loop.ui.updateHud(s, loop.uiState);
      const fireBtnDisabledActed = Boolean(document.getElementById('cbar-action-fire_mode')?.disabled);
      s.hoverTile = { x: enemyInf.x, y: enemyInf.y };
      loop._updateHoverContext();
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      const actedBlockedTxt = r?._lastTelemetrySnapshot?.blockedTargetTooltip || '';

      mor.acted = false;
      mor.ap = 1;
      loop._recomputeHighlights();
      loop.ui.updateHud(s, loop.uiState);
      const fireBtnDisabledLowAp = Boolean(document.getElementById('cbar-action-fire_mode')?.disabled);
      s.hoverTile = { x: enemyInf.x, y: enemyInf.y };
      loop._updateHoverContext();
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      const lowApBlockedTxt = r?._lastTelemetrySnapshot?.blockedTargetTooltip || '';
      mor.acted = savedMorActed;
      mor.ap = savedMorAp;
      loop._recomputeHighlights();

      // 4c. Check two-zone movement highlight (`isSprintNoFire` -> amber + `РЫВОК: БЕЗ ВЫСТРЕЛА`) & calm manual camera height preservation on step + Tab button!
      const inf = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
      loop.selectUnitById(inf.uid, { noCamera: true });
      const mvList = s.highlights?.move || [];
      const greenMv = mvList.find((m) => m.canFireAfterMove);
      const sprintMv = mvList.find((m) => m.isSprintNoFire);
      let sprintTooltipTxt = '';
      if (sprintMv) {
        s.hoverTile = { x: sprintMv.x, y: sprintMv.y };
        loop._updateHoverContext();
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
        sprintTooltipTxt = r?._lastTelemetrySnapshot?.sprintTooltip || '';
      }
      const supplyBadgeTxt = r?._lastTelemetrySnapshot?.unitMarkerStats?.supplyTruckBadgeText || '';

      // Record camera distance before manual 1-tile move & Tab switch
      const cam = r?.renderer3d?.camera;
      const distBeforeStep = cam ? cam.goalDistance : 0;
      if (greenMv) {
        loop._onCanvasTileClick?.(greenMv.x, greenMv.y, 400, 400, {});
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      }
      const distAfterStep = cam ? cam.goalDistance : 0;
      const storyCamStarted = Boolean(r?.isStoryMoveCamActive?.());

      // Check bottom order-bar Next Squad [Tab] button & Tab cycling without zoom jump
      loop.ui.updateHud(s, loop.uiState);
      const nextBtnText = document.getElementById('cbar-next-squad')?.textContent || '';
      const selBeforeTab = s.selectedUnitId;
      loop.cycleActiveUnit();
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      const selAfterTab = s.selectedUnitId;
      const distAfterTab = cam ? cam.goalDistance : 0;

      // 4d. Check honest FPV killcam BDA banner on non-lethal infantry hit (hp > 0 -> NO "ЦЕЛЬ УНИЧТОЖЕНА" / NO "ДЕТОНАЦИЯ БК")
      let nonLethalBdaTxt = '';
      if (r?.renderer3d) {
        r.renderer3d.startInWorldFpvStrike({
          mode: 'fpv_radio',
          attackerType: 'fpv',
          targetType: 'inf',
          targetFaction: 'red',
          fromX: radioFpv.x,
          fromY: radioFpv.y,
          toX: enemyInf.x,
          toY: enemyInf.y,
          killed: false,
          damageDealt: 18,
          targetHpAfter: 82,
          targetSuppressed: true,
          isVehicleTarget: false,
          flightDurationMs: 600,
          staticCutMs: 100,
          bdaHoldMs: 1500,
          lang: 'ru'
        });
        // Advance directly into bda_recon phase (past launchEnd=420 & staticEndMs=700)
        if (r.renderer3d._fpvCam) {
          r.renderer3d._fpvCam.elapsed = 780;
        }
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
        nonLethalBdaTxt = r._lastFpvBdaText || '';
        r.renderer3d.stopInWorldFpvStrike?.();
      }

      // 4e. Check Overwatch combat log recording & Fog compass vector sign (shooter.y < target.y -> С СЕВЕРА, shooter.y > target.y -> С ЮГА)
      const enemyAtg = s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'atg' || u.typeId === 'tnk')) || shieldedEnemy;
      const allyRec = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'rec') || inf;
      loop._recordMoveOverwatchEvents(
        [
          {
            type: 'overwatch',
            watcherId: enemyAtg.uid,
            watcherTypeId: enemyAtg.typeId,
            fromX: enemyAtg.x,
            fromY: enemyAtg.y,
            toX: allyRec.x,
            toY: allyRec.y,
            targetId: allyRec.uid,
            damage: 8,
            apLost: 1,
            killed: false
          }
        ],
        allyRec
      );
      loop.ui.updateHud(s, loop.uiState);
      const owLogText = document.getElementById('combat-log-list')?.textContent || '';
      const dirNorth = loop._getCompassDirKey(5, 1, 5, 9);
      const dirSouth = loop._getCompassDirKey(5, 9, 5, 1);

      // 4f. Check mobile vehicles NEVER get fortification hit-locations (БРУСТВЕР / НАКАТ / ПОЛЕВОЙ БК)
      const mobileTypes = ['tnk', 'apc', 'mrl', 'supply_truck', 'ew'];
      const mobileBadges = [];
      for (const mt of mobileTypes) {
        const mu = s.units.find((u) => u.typeId === mt) || { uid: 9900 + mobileTypes.indexOf(mt), typeId: mt, x: 5, y: 5, hp: 50, maxHp: 100, alive: true, team: 'enemy' };
        loop._enrichDamageEvents(
          [{ type: 'damage', targetId: mu.uid, x: mu.x, y: mu.y, amount: 20, killed: false }],
          inf,
          mu,
          { fromX: inf.x, fromY: inf.y }
        );
      }
      loop.ui.updateHud(s, loop.uiState);
      const allLogAfterMob = document.getElementById('combat-log-list')?.textContent || '';

      // 4g. Check deduplication of top toast (showClickFeedback hides hover-warn-pill)
      loop.ui.showClickFeedback(400, 200, 'ТЕСТ ТОСТ', 'строка', 'danger');
      loop.ui.showClickFeedback(400, 200, 'ТЕСТ ТОСТ', 'строка', 'danger');
      const warnPillHidden = Boolean(document.getElementById('hover-warn-pill')?.classList.contains('hidden'));
      loop.ui.hideClickFeedback();

      // 4h. Hover with `fpv_fiber` inside EW dome -> expect GREEN 100% ПРОБОЙ РЭБ tooltip
      const fiberFpv = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      loop.selectUnitById(fiberFpv.uid, { noCamera: true });
      s.hoverTile = { x: shieldedEnemy.x, y: shieldedEnemy.y };
      loop._updateHoverContext?.();
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res))));
      const fiberSnap = { ...(r?._lastTelemetrySnapshot || {}) };

      // 4i. Inject an enemy counter-battery signature in fog and check orange diamond `ЗАСЕЧКА ЗАЛПА`
      s.cbSignatures.push({
        x: 3,
        y: 1,
        team: 'enemy',
        observerTeam: 'player',
        unitType: 'mrl',
        unitId: 999,
        createdTurn: s.turn,
        expiresTurn: s.turn + 1
      });
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res))));
      const cbDiamondsDrawn = r?._lastTelemetrySnapshot?.cbDiamondsDrawn || 0;

      // 4j. Test 16+ allied loss -> dry static + СВЯЗЬ ПОТЕРЯНА in roster & combat log
      const doomedAlly = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
      doomedAlly.hp = 0;
      doomedAlly.alive = false;
      loop._enrichDamageEvents(
        [{ type: 'damage', targetId: doomedAlly.uid, x: doomedAlly.x, y: doomedAlly.y, amount: 80, killed: true }],
        shieldedEnemy,
        doomedAlly,
        { fromX: shieldedEnemy.x, fromY: shieldedEnemy.y }
      );
      loop.ui.updateHud(s, loop.uiState);
      const rosterHtml = document.getElementById('player-roster')?.innerHTML || '';
      const logText = document.getElementById('combat-log-list')?.textContent || '';

      return {
        fpvAimLuma,
        morAimLuma,
        morCalloutDmg: morCallout?.expectedDamage ?? null,
        morCalloutCov: morCallout?.coverPct ?? null,
        morCardDmg: morSnap.hoverFireCard?.expectedDamage ?? null,
        morCardCov: morSnap.hoverFireCard?.coverPct ?? null,
        morRangeHasMinRing: Boolean(morRangeGrid && morRangeGrid.minRange > 1 && (morRangeGrid.borderTiles?.length || 0) > 0),
        fireBtnDisabledActed,
        actedBlockedTxt,
        fireBtnDisabledLowAp,
        lowApBlockedTxt,
        hasGreenAndSprint: Boolean(greenMv && sprintMv),
        sprintTooltipTxt,
        supplyBadgeTxt,
        distBeforeStep,
        distAfterStep,
        storyCamStarted,
        nextBtnText,
        tabSwitched: selBeforeTab !== selAfterTab,
        distAfterTab,
        nonLethalBdaTxt,
        owLogText,
        dirNorth,
        dirSouth,
        allLogAfterMob,
        warnPillHidden,
        radioTooltip: radioSnap.ewHoverTooltip || '',
        radioKind: radioSnap.ewHoverKind || null,
        fiberTooltip: fiberSnap.ewHoverTooltip || '',
        fiberKind: fiberSnap.ewHoverKind || null,
        cbDiamondsDrawn,
        lostContactAudioEvents: window.__gzRadioQueue?.lostContactEvents?.length || 0,
        rosterHasLostContact: rosterHtml.includes('СВЯЗЬ ПОТЕРЯНА') && rosterHtml.includes('line-through'),
        logText
      };
    });

    assert.ok(step21Check.fpvAimLuma.avgLuma > 15 && step21Check.fpvAimLuma.nonBlackPct > 55, `WebGL black frame detected on FPV aim! ${JSON.stringify(step21Check.fpvAimLuma)}`);
    assert.ok(step21Check.morAimLuma.avgLuma > 15 && step21Check.morAimLuma.nonBlackPct > 55, `WebGL black frame detected on Mortar aim! ${JSON.stringify(step21Check.morAimLuma)}`);
    assert.equal(step21Check.morCalloutDmg, step21Check.morCardDmg, 'Callout and hover tooltip expectedDamage must match');
    assert.equal(step21Check.morCalloutCov, 70, `Expected truthful 70% building cover, got ${step21Check.morCalloutCov}`);
    assert.equal(step21Check.morCardCov, 70, `Expected tooltip cover 70%, got ${step21Check.morCardCov}`);
    assert.ok(step21Check.morRangeHasMinRing, 'Expected mortar attackRangeGrid with minRange > 1 border ring');
    assert.ok(step21Check.fireBtnDisabledActed, 'Expected Fire button disabled when acted === true');
    assert.ok(step21Check.actedBlockedTxt.includes('УЖЕ СТРЕЛЯЛ'), `Expected priority УЖЕ СТРЕЛЯЛ, got: "${step21Check.actedBlockedTxt}"`);
    assert.ok(step21Check.fireBtnDisabledLowAp, 'Expected Fire button disabled when ap < 2');
    assert.ok(step21Check.lowApBlockedTxt.includes('НЕ ХВАТАЕТ ОД'), `Expected priority НЕ ХВАТАЕТ ОД, got: "${step21Check.lowApBlockedTxt}"`);
    assert.ok(step21Check.hasGreenAndSprint, 'Expected two-zone movement highlights (green canFireAfterMove + amber isSprintNoFire)');
    assert.ok(step21Check.sprintTooltipTxt.includes('РЫВОК'), `Expected sprint warning tooltip, got: "${step21Check.sprintTooltipTxt}"`);
    assert.ok(step21Check.supplyBadgeTxt.includes('ТЫЛ 6/6'), `Expected 3D supply truck badge ТЫЛ 6/6, got: "${step21Check.supplyBadgeTxt}"`);
    assert.equal(step21Check.storyCamStarted, false, 'Manual 3D step must NOT trigger tight zoom StoryMoveCam');
    assert.ok(Math.abs(step21Check.distAfterStep - step21Check.distBeforeStep) < 0.35, `Camera zoom jumped on manual step: ${step21Check.distBeforeStep} -> ${step21Check.distAfterStep}`);
    assert.ok(step21Check.nextBtnText.includes('След. отряд') && step21Check.nextBtnText.includes('[Tab]'), `Expected bottom Next Squad [Tab] button, got: "${step21Check.nextBtnText}"`);
    assert.ok(step21Check.tabSwitched, 'Expected Tab cycleActiveUnit to switch selected squad');
    assert.ok(Math.abs(step21Check.distAfterTab - step21Check.distAfterStep) < 0.35, `Camera zoom jumped on Tab: ${step21Check.distAfterStep} -> ${step21Check.distAfterTab}`);
    assert.ok(step21Check.nonLethalBdaTxt.includes('ПОПАДАНИЕ') && !step21Check.nonLethalBdaTxt.includes('УНИЧТОЖЕНА') && !step21Check.nonLethalBdaTxt.includes('ДЕТОНАЦИЯ БК'), `Expected honest non-lethal FPV BDA banner, got: "${step21Check.nonLethalBdaTxt}"`);
    assert.ok(step21Check.owLogText.includes('(ЗАСАДА)') && step21Check.owLogText.includes('-8 HP'), `Expected Overwatch shot recorded in combat log, got: "${step21Check.owLogText}"`);
    assert.equal(step21Check.dirNorth, 'log.dir.n', 'Expected shooter.y < target.y -> log.dir.n (С СЕВЕРА)');
    assert.equal(step21Check.dirSouth, 'log.dir.s', 'Expected shooter.y > target.y -> log.dir.s (С ЮГА)');
    assert.ok(!/БРУСТВЕР|НАКАТ|ПОЛЕВОЙ БК|МАНТА/i.test(step21Check.allLogAfterMob), `Mobile vehicles must NOT get fortification locations or МАНТА! Got: ${step21Check.allLogAfterMob}`);
    assert.ok(step21Check.warnPillHidden, 'Expected hover-warn-pill hidden when click-feedback-toast is active (no toast stack)');
    assert.equal(step21Check.radioKind, 'jam_risk', 'Expected radio FPV in EW dome to show jam_risk');
    assert.ok(step21Check.radioTooltip.includes('85%'), `Expected 85% СРЫВ tooltip, got: "${step21Check.radioTooltip}"`);
    assert.equal(step21Check.fiberKind, 'pierce', 'Expected fiber FPV in EW dome to show pierce');
    assert.ok(step21Check.fiberTooltip.includes('100%'), `Expected 100% ПРОБОЙ tooltip, got: "${step21Check.fiberTooltip}"`);
    assert.ok(step21Check.cbDiamondsDrawn >= 1, 'Expected orange cbSignatures diamond to render through fog');
    assert.ok(step21Check.lostContactAudioEvents >= 1, 'Expected radioQueue.interruptOnUnitLost on allied loss');
    assert.ok(step21Check.rosterHasLostContact, 'Expected strikethrough + СВЯЗЬ ПОТЕРЯНА in #player-roster');
    assert.ok(step21Check.logText.includes('СВЯЗЬ ПОТЕРЯНА'), 'Expected СВЯЗЬ ПОТЕРЯНА in combat log');
    assert.ok(!step21Check.logText.includes('(badge)'), 'Combat log must NOT contain (badge)');
    console.log('[step2-smoke] 4. All Step 2.1 WebGL/BDA/Overwatch/Compass/Ergonomics checks PASS:', JSON.stringify({
      fpvAimLuma: step21Check.fpvAimLuma,
      morAimLuma: step21Check.morAimLuma,
      morCardCov: step21Check.morCardCov,
      supplyBadgeTxt: step21Check.supplyBadgeTxt,
      nonLethalBdaTxt: step21Check.nonLethalBdaTxt,
      nextBtnText: step21Check.nextBtnText
    }));

    // 4.5. Verify Step 2.2 Manual Polish Pack (Overwatch single-shot & exact delta, Reserve banner/ping,
    //      Instant reachable targets respecting LOS, Honest sprint 0 arcs + AP preview, Unified click toast,
    //      Clean HQ artillery aim, Smart auto-cycle <=1 AP + manual re-click, 1280x720 header fit, Camera clamp + Off-screen edge markers!)
    const step22Check = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r = loop.renderer;
      if (loop._tactState) loop._tactState.mode = 'free';
      loop.uiState.conveyorMode = 'free';

      // A. Top header #cmd-bar fit at 1280x720 (no duplicate #hud-active-units, #btn-record-run right <= 1280!)
      const activeUnitsStyle = getComputedStyle(document.getElementById('hud-active-units'));
      const activeUnitsHidden = activeUnitsStyle.display === 'none' || document.getElementById('hud-active-units').classList.contains('hidden');
      const cmdBar = document.getElementById('cmd-bar');
      const cmdChildren = Array.from(cmdBar.querySelectorAll('button, select, span.tag')).filter((el) => {
        const st = getComputedStyle(el);
        const rc = el.getBoundingClientRect();
        return st.display !== 'none' && st.visibility !== 'hidden' && !el.classList.contains('hidden') && rc.width > 0 && rc.height > 0;
      });
      const maxCmdRight = Math.max(0, ...cmdChildren.map((el) => Math.ceil(el.getBoundingClientRect().right)));
      const recRect = document.getElementById('btn-record-run')?.getBoundingClientRect();
      const recRight = recRect ? Math.ceil(recRect.right) : 9999;

      // B. Single-shot Overwatch consumption + exact hpBefore-hpAfter log delta + path hover sync (enemy tank vs 2 allied armor units!)
      const enemyTnk = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId === 'tnk') || s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId === 'atg');
      const allyArm1 = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      const allyArm2 = s.units.find((u) => u.alive && u.team === 'player' && u.uid !== allyArm1?.uid && (u.typeId === 'apc' || u.typeId === 'tnk'));
      let owFirstShots = 0;
      let owSecondShots = 0;
      let owFlagAfter = true;
      let owExactDeltaMatch = false;
      let owPathHoverSynced = false;
      if (enemyTnk && allyArm1 && allyArm2) {
        // Place enemy tank in open & two player armored units nearby on clean grass tiles
        const cx = 6;
        const cy = 5;
        for (let gy = cy - 1; gy <= cy + 3; gy++) {
          for (let gx = cx - 2; gx <= cx + 2; gx++) {
            if (s.grid[gy]?.[gx]) s.grid[gy][gx].type = 'road';
            if (s.elevation?.[gy]) s.elevation[gy][gx] = 0;
            if (s.fog?.player?.[gy]) s.fog.player[gy][gx] = 0;
          }
        }
        // Clear any other units from test patch
        for (const u of s.units) {
          if (u.alive && u.uid !== enemyTnk.uid && u.uid !== allyArm1.uid && u.uid !== allyArm2.uid) {
            if (Math.abs(u.x - cx) <= 2 && Math.abs(u.y - (cy + 1)) <= 2) {
              u.x = Math.max(0, Math.min(s.width - 1, u.team === 'enemy' ? 1 : s.width - 2));
              u.y = u.team === 'enemy' ? 1 : s.height - 2;
            }
          }
        }
        enemyTnk.x = cx;
        enemyTnk.y = cy;
        enemyTnk.spotted = true;
        enemyTnk.suppressed = false;
        enemyTnk.status = 'combat_ready';
        enemyTnk.overwatchUsedThisTurn = false;
        enemyTnk.overwatchReady = true;
        enemyTnk.overwatch = true;
        enemyTnk.ammo = 6;
        allyArm1.x = cx;
        allyArm1.y = cy + 3;
        allyArm1.hp = 98;
        allyArm1.maxHp = 100;
        allyArm1.ap = 6;
        allyArm2.x = cx + 1;
        allyArm2.y = cy + 3;
        allyArm2.hp = 100;
        allyArm2.ap = 6;
        // Put crater cover on (cx, cy+1) (vehiclePassable + cover>0) so stepping (cx,cy+3)->(cx,cy+2 road/open)->(cx,cy+1 crater) triggers overwatch on intermediate tile!
        s.grid[cy + 1][cx].type = 'crater';
        s.smokeTiles = [];
        loop.cancelActionMode?.();
        loop.selectUnitById(allyArm1.uid, { noCamera: true });
        s.hoverTile = { x: cx, y: cy + 1 };
        loop._updateHoverContext();
        owPathHoverSynced = Array.isArray(loop.uiState.hoverOverwatchThreats) && loop.uiState.hoverOverwatchThreats.some((w) => w.watcherId === enemyTnk.uid);

        const hpBefore1 = allyArm1.hp;
        const mv1 = await import('/src/core/units.js').then((m) => m.UnitManager.moveUnit(s, allyArm1, cx, cy + 1));
        const hpAfter1 = allyArm1.hp;
        owFirstShots = (mv1?.overwatchEvents || []).filter((ev) => ev.watcherId === enemyTnk.uid).length;
        owFlagAfter = Boolean(enemyTnk.overwatch || enemyTnk.overwatchReady || !enemyTnk.overwatchUsedThisTurn);
        const ev0 = (mv1?.overwatchEvents || []).find((ev) => ev.watcherId === enemyTnk.uid);
        owExactDeltaMatch = Boolean(ev0 && ev0.hpBefore === hpBefore1 && ev0.hpAfter === hpAfter1 && ev0.damage === (hpBefore1 - hpAfter1));
        loop._recordMoveOverwatchEvents(mv1?.overwatchEvents, allyArm1);

        // Second armored unit steps into open tile right next to tank on SAME turn -> tank MUST NOT fire Overwatch a 2nd time!
        const mv2 = await import('/src/core/units.js').then((m) => m.UnitManager.moveUnit(s, allyArm2, cx + 1, cy + 2));
        owSecondShots = (mv2?.overwatchEvents || []).filter((ev) => ev.watcherId === enemyTnk.uid).length;
        s.grid[cy + 1][cx].type = 'grass';
      }

      // C. Reserve arrival banner (3.0s with [x,y]) + procedural pulsing ping
      r.showTacticalAlert('⚠ МОБИЛЬНЫЙ РЕЗЕРВ ВРАГА НА ФЛАНГЕ [1,2]', 'danger', 3000, { preserveCoords: true, maxDurationMs: 3200 });
      r.spawnReservePing(1, 2, 3000);
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      const resSnap = r._lastTelemetrySnapshot || {};
      const reserveBannerOk = Boolean(resSnap.tacticalAlert?.text?.includes('[1,2]') && resSnap.reservePingActive);

      // D. Instant reachable targets on selection (fpv_fiber & tnk) respecting buildings/range
      const fiber = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      const allyTnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      let fiberInstantCount = 0;
      if (fiber) {
        fiber.acted = false;
        fiber.ap = 4;
        fiber.ammo = 2;
        if (enemyTnk) {
          fiber.x = enemyTnk.x;
          fiber.y = Math.min(s.height - 1, enemyTnk.y + 4);
        }
        loop.selectUnitById(fiber.uid, { noCamera: true });
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
        fiberInstantCount = r._lastTelemetrySnapshot?.instantReachableCount || 0;
      }
      let tnkBlockedBehindBldgExcluded = true;
      if (allyTnk && enemyTnk) {
        allyTnk.acted = false;
        allyTnk.ap = 4;
        allyTnk.ammo = 6;
        allyTnk.x = 6;
        allyTnk.y = 8;
        enemyTnk.x = 6;
        enemyTnk.y = 5;
        s.grid[6][6].type = 'building';
        s.grid[7][6].type = 'building';
        loop.selectUnitById(allyTnk.uid, { noCamera: true });
        const availIds = (loop.uiState.targetCallouts?.available || []).map((a) => a.uid);
        tnkBlockedBehindBldgExcluded = !availIds.includes(enemyTnk.uid);
        s.grid[6][6].type = 'grass';
        s.grid[7][6].type = 'grass';
      }

      // E. Honest sprint (0 bright arcs on amber tile) + AP preview in hover & inspector
      let sprintArcCount = -1;
      let apPreviewText = '';
      let inspApText = '';
      if (allyTnk) {
        allyTnk.ap = 4;
        allyTnk.acted = false;
        loop.selectUnitById(allyTnk.uid, { noCamera: true });
        const spTile = (s.highlights?.move || []).find((m) => m.isSprintNoFire);
        if (spTile) {
          s.hoverTile = { x: spTile.x, y: spTile.y };
          loop._updateHoverContext();
          loop.ui.updateHud(s, loop.uiState);
          await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
          sprintArcCount = r._lastTelemetrySnapshot?.sprintHoverArcCount ?? -1;
          apPreviewText = r._lastTelemetrySnapshot?.apPreviewText || '';
          inspApText = document.getElementById('insp-ap-label')?.textContent || '';
        }
      }

      // F. Unified click error toast at AP 0/4 -> "НЕ ХВАТАЕТ ОД" (never "Враг слишком далеко")
      let clickLowApTitle = '';
      if (allyTnk && enemyTnk) {
        allyTnk.ap = 0;
        allyTnk.acted = false;
        loop._recomputeHighlights();
        const pv0 = await import('/src/core/combat.js').then((m) => m.CombatSystem.previewAttack(s, allyTnk, enemyTnk.x, enemyTnk.y));
        loop._explainInvalidAttack(allyTnk, null, enemyTnk, pv0, enemyTnk.x, enemyTnk.y, 400, 300);
        clickLowApTitle = document.getElementById('click-feedback-toast')?.textContent || '';
        loop.ui.hideClickFeedback();
      }

      // G. Clean HQ artillery aim: 0 unit arcs & 0 unit target callouts
      loop.toggleHqMode('hq_artillery');
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
      const hqSnap = r._lastTelemetrySnapshot || {};
      const hqAimClean = (hqSnap.activeArcCount || 0) === 0 && (hqSnap.instantReachableCount || 0) === 0;
      loop.cancelActionMode();

      // H. Smart auto-cycle when acted && ap <= 1 (excluded from Tab, still manually clickable!)
      let autoSwitched = false;
      let manualReclickWorked = false;
      let exhaustedInTabPool = true;
      if (allyTnk) {
        allyTnk.acted = true;
        allyTnk.ap = 1;
        loop.selectUnitById(allyTnk.uid, { noCamera: true });
        const tabPoolIds = loop._getActionablePlayerSquads(s).map((u) => u.uid);
        exhaustedInTabPool = tabPoolIds.includes(allyTnk.uid);
        loop._scheduleAutoNextSquad(allyTnk.uid, 380);
        await new Promise((res) => setTimeout(res, 520));
        autoSwitched = s.selectedUnitId !== allyTnk.uid;
        // Manually clicking exhausted tank still selects it
        loop.selectUnitById(allyTnk.uid, { noCamera: true });
        manualReclickWorked = s.selectedUnitId === allyTnk.uid;
      }

      // I. Strict camera clamp & clickable off-screen enemy edge markers (mouse move never changes zoom)
      const cam = r?.renderer3d?.camera;
      let camClampedOk = false;
      let edgeMarkersCount = 0;
      let zoomUnchangedOnPan = true;
      if (cam) {
        const distInit = cam.goalDistance;
        cam.goalX = -500;
        cam.goalZ = -500;
        cam.clampGoalToBattlefield(s.width, s.height, 1280, 720);
        const minClampedX = cam.goalX;
        const minClampedZ = cam.goalZ;
        cam.goalX = 500;
        cam.goalZ = 500;
        cam.clampGoalToBattlefield(s.width, s.height, 1280, 720);
        const maxClampedX = cam.goalX;
        const maxClampedZ = cam.goalZ;
        camClampedOk = minClampedX > 2 && minClampedZ > 2 && maxClampedX < s.width * 2.2 && maxClampedZ < s.height * 2.2;

        // Zoom close to bottom-right so northern visible enemies fall off-screen -> check red edge markers!
        cam.goalDistance = 9.0;
        cam.userCameraDistance = 9.0;
        cam.goalX = s.width * 1.8;
        cam.goalZ = s.height * 1.8;
        cam.snapToGoal(1280, 720);
        await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
        edgeMarkersCount = (r._lastTelemetrySnapshot?.offscreenEdgeMarkers || []).length;
        const distBeforeEdge = cam.goalDistance;
        if (r._edgeEnemyMarkers?.[0]) {
          const em = r._edgeEnemyMarkers[0];
          r.centerOn(s, em.targetX, em.targetY, false);
          cam.restoreUserCameraDistance?.();
        }
        zoomUnchangedOnPan = Math.abs(cam.goalDistance - distBeforeEdge) < 0.05;
        cam.goalDistance = distInit;
        cam.userCameraDistance = distInit;
        cam.snapToGoal(1280, 720);
      }

      return {
        activeUnitsHidden,
        maxCmdRight,
        recRight,
        owPathHoverSynced,
        owFirstShots,
        owSecondShots,
        owFlagAfter,
        owExactDeltaMatch,
        reserveBannerOk,
        fiberInstantCount,
        tnkBlockedBehindBldgExcluded,
        sprintArcCount,
        apPreviewText,
        inspApText,
        clickLowApTitle,
        hqAimClean,
        exhaustedInTabPool,
        autoSwitched,
        manualReclickWorked,
        camClampedOk,
        edgeMarkersCount,
        zoomUnchangedOnPan
      };
    });

    assert.ok(step22Check.activeUnitsHidden, 'Duplicate #hud-active-units must be hidden from top #cmd-bar');
    assert.ok(step22Check.maxCmdRight <= 1280, `Top #cmd-bar overflowed 1280px: maxRight=${step22Check.maxCmdRight}`);
    assert.ok(step22Check.recRight <= 1280, `#btn-record-run clipped beyond 1280px: right=${step22Check.recRight}`);
    assert.ok(step22Check.owPathHoverSynced, 'Hover overwatch warning must detect ambush along intermediate path steps');
    assert.equal(step22Check.owFirstShots, 1, 'Expected 1 Overwatch shot on first exposure');
    assert.equal(step22Check.owFlagAfter, false, 'Overwatch flag must immediately reset to false after firing');
    assert.equal(step22Check.owSecondShots, 0, 'Same tank must NOT fire Overwatch twice in one turn');
    assert.ok(step22Check.owExactDeltaMatch, 'Overwatch event must carry exact hpBefore - hpAfter delta');
    assert.ok(step22Check.reserveBannerOk, 'Reserve arrival must show [x,y] tactical banner and pulsing ping');
    assert.ok(step22Check.fiberInstantCount > 0, 'Expected instant reachable targets immediately on fpv_fiber selection');
    assert.ok(step22Check.tnkBlockedBehindBldgExcluded, 'Enemy behind buildings must be excluded from direct-fire reachable targets');
    assert.equal(step22Check.sprintArcCount, 0, 'Amber sprint tile hover must render 0 bright attack arcs');
    assert.ok(step22Check.apPreviewText.includes('→'), `Expected ОД: X → Y preview in hover, got: "${step22Check.apPreviewText}"`);
    assert.ok(step22Check.inspApText.includes('→'), `Expected AP preview on inspector card, got: "${step22Check.inspApText}"`);
    assert.ok(step22Check.clickLowApTitle.includes('НЕ ХВАТАЕТ ОД'), `Expected unified click toast НЕ ХВАТАЕТ ОД, got: "${step22Check.clickLowApTitle}"`);
    assert.ok(step22Check.hqAimClean, 'HQ artillery mode must hide all unit arcs and unit target callouts');
    assert.equal(step22Check.exhaustedInTabPool, false, 'Exhausted squad (acted && ap<=1) must be excluded from Tab cycle');
    assert.ok(step22Check.autoSwitched, 'Exhausted squad must auto-switch to next actionable squad after ~380ms');
    assert.ok(step22Check.manualReclickWorked, 'Exhausted squad must remain manually selectable by click');
    assert.ok(step22Check.camClampedOk, 'Camera clamp must keep goal target strictly within battlefield margins');
    assert.ok(step22Check.edgeMarkersCount > 0, 'Expected red off-screen enemy edge markers when visible enemies are outside viewport');
    assert.ok(step22Check.zoomUnchangedOnPan, 'Panning via edge marker must preserve camera zoom');
    console.log('[step2-smoke] 4.5. All Step 2.2 Manual Polish checks PASS:', JSON.stringify({
      maxCmdRight: step22Check.maxCmdRight,
      recRight: step22Check.recRight,
      owFirstShots: step22Check.owFirstShots,
      owSecondShots: step22Check.owSecondShots,
      fiberInstantCount: step22Check.fiberInstantCount,
      sprintArcCount: step22Check.sprintArcCount,
      apPreviewText: step22Check.apPreviewText,
      edgeMarkersCount: step22Check.edgeMarkersCount
    }));

    // 4.6. Verify Step 2.3 Final Repair Pack:
    //   - Honest mortar previewAttack vs tnk (<= 11 HP) and vs apc (matches actual resolveAttack range)
    //   - Multi-Overwatch (2 watchers on 1 step -> 2 events whose damage sum === exact HP delta)
    //   - Hard prohibition on hover attack arcs when acted/attacked === true + 0 green tiles on fpv_fiber at ap === fireApCost
    //   - Two-round queue: Round 1 empty -> NO auto-jump to Round 2, End Turn highlighted, button switches to Доводка (M) [Tab], Tab cycles Round 2
    //   - Russian #cmd-bar header at 1280x720 with longest preset: maxRight <= 1268 (>= 12px margin) & ⏺ Запись visible
    //   - Right-flank camera viewport clamp: no 35-40% grey void on right when selecting right-flank unit!
    await page.selectOption('#select-defense-preset', 'auto');
    await waitFrames(page, 4);
    const step23Check = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r = loop.renderer;
      const { CombatSystem } = await import('/src/core/combat.js');
      const { UnitManager } = await import('/src/core/units.js');
      const { GAME_CONSTANTS } = await import('/src/core/config.js');
      if (loop._tactState) loop._tactState.mode = 'free';
      loop.uiState.conveyorMode = 'free';
      s.lang = 'ru';
      loop.ui.setLanguage?.('ru');
      loop.ui.updateHud(s, loop.uiState);
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));

      // A. Russian #cmd-bar fit at 1280x720 with >= 12px right margin (maxRight <= 1268) & ⏺ Запись visible
      const cmdBar = document.getElementById('cmd-bar');
      const cmdChildren = Array.from(cmdBar.querySelectorAll('button, select, span.tag')).filter((el) => {
        const st = getComputedStyle(el);
        const rc = el.getBoundingClientRect();
        return st.display !== 'none' && st.visibility !== 'hidden' && !el.classList.contains('hidden') && rc.width > 0 && rc.height > 0;
      });
      const ruMaxRight = Math.max(0, ...cmdChildren.map((el) => Math.ceil(el.getBoundingClientRect().right)));
      const recBtn = document.getElementById('btn-record-run');
      const recRect = recBtn?.getBoundingClientRect();
      const ruRecRight = recRect ? Math.ceil(recRect.right) : 9999;
      const ruRecVisible = Boolean(recRect && recRect.width > 20 && ruRecRight <= 1235 && recBtn.textContent.includes('Запись'));
      const cmdBarNoOverflow = cmdBar.scrollWidth <= cmdBar.clientWidth + 1;

      // B. Honest Mortar previewAttack vs tnk (<= 11 HP) and vs apc (matches actual resolveAttack range)
      const mor = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      const enemyTnk = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId === 'tnk');
      const enemyApc = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId === 'apc');
      let morVsTnkPrev = null;
      let morVsTnkCallout = null;
      let morVsTnkActual = null;
      let morVsApcPrev = null;
      let morVsApcActual = null;
      if (mor && enemyTnk && enemyApc) {
        mor.acted = false;
        mor.ap = 3;
        mor.ammo = 6;
        // Put tnk & apc cleanly in mortar range (dist 4) on open road tiles
        const txTnk = Math.max(1, Math.min(s.width - 2, mor.x));
        const tyTnk = Math.max(1, mor.y - 4);
        const txApc = Math.max(1, Math.min(s.width - 2, mor.x + 1));
        const tyApc = Math.max(1, mor.y - 4);
        for (const u of s.units) {
          if (u.alive && u.uid !== mor.uid && u.uid !== enemyTnk.uid && u.uid !== enemyApc.uid) {
            if ((u.x === txTnk && u.y === tyTnk) || (u.x === txApc && u.y === tyApc)) {
              u.x = 0;
              u.y = u.team === 'enemy' ? 0 : s.height - 1;
            }
          }
        }
        s.grid[tyTnk][txTnk].type = 'road';
        s.grid[tyApc][txApc].type = 'road';
        enemyTnk.x = txTnk;
        enemyTnk.y = tyTnk;
        enemyTnk.hp = enemyTnk.maxHp;
        enemyTnk.spotted = true;
        s.fog.player[tyTnk][txTnk] = 0;
        enemyApc.x = txApc;
        enemyApc.y = tyApc;
        enemyApc.hp = enemyApc.maxHp;
        enemyApc.spotted = true;
        s.fog.player[tyApc][txApc] = 0;

        loop.selectUnitById(mor.uid, { noCamera: true });
        morVsTnkPrev = CombatSystem.previewAttack(s, mor, enemyTnk.x, enemyTnk.y);
        morVsTnkCallout = (loop.uiState.targetCallouts?.available || []).find((a) => a.uid === enemyTnk.uid) || null;
        morVsApcPrev = CombatSystem.previewAttack(s, mor, enemyApc.x, enemyApc.y);

        // Resolve actual hits on cloned state snapshots so live state stays pristine
        const clone1 = JSON.parse(JSON.stringify(s));
        const morC1 = clone1.units.find((u) => u.uid === mor.uid);
        const tnkC1 = clone1.units.find((u) => u.uid === enemyTnk.uid);
        const hpBeforeTnk = tnkC1.hp;
        CombatSystem.resolveAttack(clone1, morC1, tnkC1.x, tnkC1.y);
        morVsTnkActual = hpBeforeTnk - tnkC1.hp;

        const clone2 = JSON.parse(JSON.stringify(s));
        const morC2 = clone2.units.find((u) => u.uid === mor.uid);
        const apcC2 = clone2.units.find((u) => u.uid === enemyApc.uid);
        const hpBeforeApc = apcC2.hp;
        CombatSystem.resolveAttack(clone2, morC2, apcC2.x, apcC2.y);
        morVsApcActual = hpBeforeApc - apcC2.hp;
      }

      // C. Multi-Overwatch (2 watchers on 1 step -> 2 separate events summing strictly to exact HP loss + 2 log lines!)
      const cloneOw = JSON.parse(JSON.stringify(s));
      const owTarget = cloneOw.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
      const owWatchers = cloneOw.units.filter((u) => u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass')).slice(0, 2);
      let multiOwCount = 0;
      let multiOwSumMatch = false;
      if (owTarget && owWatchers.length === 2) {
        for (let gy = 4; gy <= 8; gy++) {
          for (let gx = 4; gx <= 9; gx++) {
            cloneOw.grid[gy][gx].type = 'road';
            if (cloneOw.elevation?.[gy]) cloneOw.elevation[gy][gx] = 0;
          }
        }
        for (const u of cloneOw.units) {
          if (u.alive && u.uid !== owTarget.uid && u.uid !== owWatchers[0].uid && u.uid !== owWatchers[1].uid) {
            if (u.x >= 4 && u.x <= 9 && u.y >= 4 && u.y <= 8) {
              u.x = 0;
              u.y = u.team === 'enemy' ? 0 : cloneOw.height - 1;
            }
          }
        }
        cloneOw.grid[5][5].type = 'trench';
        cloneOw.grid[5][7].type = 'trench';
        owWatchers[0].x = 5; owWatchers[0].y = 5;
        owWatchers[1].x = 7; owWatchers[1].y = 5;
        for (const w of owWatchers) {
          w.overwatchUsedThisTurn = false;
          w.overwatchReady = true;
          w.overwatch = true;
          w.suppressed = false;
          w.status = 'combat_ready';
          w.ammo = 6;
        }
        owTarget.x = 6; owTarget.y = 8; owTarget.ap = 4; owTarget.hp = 80; owTarget.maxHp = 80;
        const hpStartOw = owTarget.hp;
        const mvOw = UnitManager.moveUnit(cloneOw, owTarget, 6, 7);
        const evs = mvOw?.overwatchEvents || [];
        multiOwCount = evs.length;
        const sumEv = evs.reduce((acc, ev) => acc + (ev.hpBefore - ev.hpAfter), 0);
        const logLenBefore = (loop.uiState.combatLog || []).length;
        loop._recordMoveOverwatchEvents(evs, owTarget);
        const addedLogs = (loop.uiState.combatLog || []).slice(logLenBefore);
        const sumLogDmg = addedLogs.reduce((acc, l) => acc + (l?.params?.dmg || 0), 0);
        multiOwSumMatch =
          multiOwCount === 2 &&
          addedLogs.length === 2 &&
          sumEv === (hpStartOw - owTarget.hp) &&
          sumLogDmg === (hpStartOw - owTarget.hp) &&
          evs.every((ev) => ev.damage === (ev.hpBefore - ev.hpAfter));
      }

      // D. fpv_fiber at ap === fireApCost (2/4): 0 green tiles (ALL tiles isSprintNoFire) + acted === true: 0 hover arcs / В ДОСЯГАЕМОСТИ!
      const fiber = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      let fiberGreenAtAp2 = -1;
      let fiberAmberAtAp2 = 0;
      let actedHoverGridNull = false;
      let actedHoverArcCount = -1;
      if (fiber) {
        const fireAp = GAME_CONSTANTS.ATTACK_AP_COST || 2;
        fiber.acted = false;
        fiber.attacked = false;
        fiber.ap = fireAp;
        fiber.ammo = 2;
        loop.selectUnitById(fiber.uid, { noCamera: true });
        const mvF = (s.highlights?.move || []).filter((m) => m.smartTier !== 'forbidden');
        fiberGreenAtAp2 = mvF.filter((m) => m.canFireAfterMove || !m.isSprintNoFire).length;
        fiberAmberAtAp2 = mvF.filter((m) => m.isSprintNoFire).length;

        // Now mark fiber as already fired (`acted = true`, `attacked = true`) with 2 AP remaining -> hover move tile MUST draw 0 arcs!
        fiber.acted = true;
        fiber.attacked = true;
        fiber.ap = 2;
        loop.selectUnitById(fiber.uid, { noCamera: true });
        const mvAfter = (s.highlights?.move || [])[0];
        if (mvAfter) {
          s.hoverTile = { x: mvAfter.x, y: mvAfter.y };
          loop._updateHoverContext();
          await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
          actedHoverGridNull = loop.uiState.hoverAttackRangeGrid === null;
          actedHoverArcCount = r._lastTelemetrySnapshot?.sprintHoverArcCount ?? -1;
        }
      }

      // E. Two-round queue: empty Round 1 while 2 squads remain in Round 2 (ap=1, acted=true) ->
      //    NO auto-jump, End Turn highlighted (.end-turn-ready), button switches to `Доводка (M) [Tab]`, Tab switches to Round 2!
      const savedUnitStates = s.units.map((u) => ({ uid: u.uid, ap: u.ap, acted: u.acted, smokeCharges: u.smokeCharges, ewActive: u.ewActive }));
      const mobileAllies = s.units.filter((u) => u.alive && u.team === 'player' && u.typeId !== 'hq_bunker' && u.typeId !== 'for' && u.typeId !== 'supply_truck');
      for (const u of mobileAllies) {
        u.acted = true;
        u.ap = 0;
        if (u.smokeCharges != null) u.smokeCharges = 0;
      }
      const infCandidates = mobileAllies.filter((u) => u.typeId === 'inf' || u.typeId === 'ass');
      const cleanupPair = infCandidates.length >= 2 ? infCandidates.slice(0, 2) : mobileAllies.slice(0, 2);
      for (const cu of cleanupPair) {
        cu.acted = true;
        cu.ap = 1;
      }
      const originCleanup = cleanupPair[0];
      loop.selectUnitById(originCleanup.uid, { noCamera: true });
      loop._recomputeHighlights();
      loop.ui.updateHud(s, loop.uiState);
      const cleanupBtnText = document.getElementById('cbar-next-squad')?.textContent || '';
      const cleanupBtnHasClass = Boolean(document.getElementById('cbar-next-squad')?.classList.contains('cbar-btn-cleanup'));
      const endTurnHighlighted = Boolean(document.getElementById('btn-end-turn')?.classList.contains('end-turn-ready'));
      loop._scheduleAutoNextSquad(originCleanup.uid, 380);
      await new Promise((res) => setTimeout(res, 500));
      const noAutoJumpOnEmptyPrimary = s.selectedUnitId === originCleanup.uid;
      loop.cycleActiveUnit();
      const tabCyclesCleanup = s.selectedUnitId === cleanupPair[1].uid;

      // Restore unit AP/acted state for remaining checks
      for (const sv of savedUnitStates) {
        const u = s.units.find((x) => x.uid === sv.uid);
        if (u) {
          u.ap = sv.ap;
          u.acted = sv.acted;
          u.smokeCharges = sv.smokeCharges;
          u.ewActive = sv.ewActive;
          delete u.attacked;
        }
      }
      loop._recomputeHighlights();

      // F. Right-flank camera viewport clamp: select rightmost flank tile ->
      //    mid-row map right border stays >= 80% of canvas width (no 35-40% grey void) AND flank tile (s.width-2, s.height-2) stays clickable inside canvas!
      const cam = r?.renderer3d?.camera;
      let rightBorderPct = 0;
      let rightFlankUnitClickable = false;
      if (cam && r?.renderer3d) {
        const cvW = r.renderer3d.viewW || 866;
        const cvH = r.renderer3d.viewH || 676;
        cam.goalDistance = 23.6;
        cam.userCameraDistance = 23.6;
        cam.goalYaw = 0;
        cam.centerOnTile(s.width - 1, s.height - 2, 0, true);
        cam.snapToGoal(cvW, cvH);
        const rightEdgeSp = cam.projectToScreen(s.width * 2.0, 0, cam.goalZ, cvW, cvH);
        const flankUnitSp = cam.projectToScreen((s.width - 2 + 0.5) * 2.0, 0, (s.height - 2 + 0.5) * 2.0, cvW, cvH);
        rightBorderPct = rightEdgeSp ? Number(((rightEdgeSp.x / cvW) * 100).toFixed(1)) : 0;
        rightFlankUnitClickable = Boolean(flankUnitSp && flankUnitSp.visible && flankUnitSp.x >= 12 && flankUnitSp.x <= cvW - 12 && flankUnitSp.y >= 12 && flankUnitSp.y <= cvH - 12);
      }

      return {
        ruMaxRight,
        ruRecRight,
        ruRecVisible,
        cmdBarNoOverflow,
        morVsTnkExpected: morVsTnkPrev?.expectedDamage ?? null,
        morVsTnkMax: morVsTnkPrev?.maxDamage ?? null,
        morVsTnkCalloutDmg: morVsTnkCallout?.expectedDamage ?? null,
        morVsTnkActual,
        morVsApcExpected: morVsApcPrev?.expectedDamage ?? null,
        morVsApcMin: morVsApcPrev?.minDamage ?? null,
        morVsApcMax: morVsApcPrev?.maxDamage ?? null,
        morVsApcActual,
        multiOwCount,
        multiOwSumMatch,
        fiberGreenAtAp2,
        fiberAmberAtAp2,
        actedHoverGridNull,
        actedHoverArcCount,
        cleanupBtnText,
        cleanupBtnHasClass,
        endTurnHighlighted,
        noAutoJumpOnEmptyPrimary,
        tabCyclesCleanup,
        rightBorderPct,
        rightFlankUnitClickable
      };
    });

    assert.ok(step23Check.ruMaxRight <= 1235, `Russian #cmd-bar at 1280x720 must keep >= 45px margin (<= 1235), got ${step23Check.ruMaxRight}`);
    assert.ok(step23Check.ruRecVisible && step23Check.ruRecRight <= 1235, `Expected ⏺ Запись visible and <= 1235px on RU 1280x720 header, got right=${step23Check.ruRecRight}`);
    assert.ok(step23Check.cmdBarNoOverflow, 'Expected zero horizontal overflow in #cmd-bar at 1280x720');
    assert.ok(step23Check.morVsTnkExpected <= 11 && step23Check.morVsTnkMax <= 11, `Mortar preview vs tnk must be <= 11 HP, got exp=${step23Check.morVsTnkExpected} max=${step23Check.morVsTnkMax}`);
    assert.ok(step23Check.morVsTnkCalloutDmg <= 11, `Mortar В ПРИЦЕЛЕ callout vs tnk must be <= 11 HP, got ${step23Check.morVsTnkCalloutDmg}`);
    assert.ok(step23Check.morVsTnkActual <= 11 && step23Check.morVsTnkActual >= 6, `Mortar actual dmg vs tnk must be in 6..11 HP, got ${step23Check.morVsTnkActual}`);
    assert.ok(step23Check.morVsApcActual >= step23Check.morVsApcMin && step23Check.morVsApcActual <= step23Check.morVsApcMax, `Mortar actual dmg vs apc (${step23Check.morVsApcActual}) must match preview range [${step23Check.morVsApcMin}, ${step23Check.morVsApcMax}]`);
    assert.ok(step23Check.multiOwSumMatch, `Expected 2+ Overwatch events with exact HP delta sum, got count=${step23Check.multiOwCount}`);
    assert.equal(step23Check.fiberGreenAtAp2, 0, `fpv_fiber at ap === fireApCost must have 0 green tiles, got ${step23Check.fiberGreenAtAp2}`);
    assert.ok(step23Check.fiberAmberAtAp2 > 0, 'fpv_fiber at ap === fireApCost must have amber sprint tiles');
    assert.ok(step23Check.actedHoverGridNull && step23Check.actedHoverArcCount === 0, `Already-fired unit must NEVER draw hover attack arcs: gridNull=${step23Check.actedHoverGridNull}, arcs=${step23Check.actedHoverArcCount}`);
    assert.ok(step23Check.cleanupBtnText.includes('Доводка (2) [Tab]') && step23Check.cleanupBtnHasClass, `Expected muted Доводка (2) [Tab] button when Round 1 empty, got: "${step23Check.cleanupBtnText}"`);
    assert.ok(step23Check.endTurnHighlighted, 'Expected End Turn button highlighted when Round 1 empty');
    assert.ok(step23Check.noAutoJumpOnEmptyPrimary, 'Must NOT auto-jump to Round 2 when Round 1 empties');
    assert.ok(step23Check.tabCyclesCleanup, 'Tab must cycle Round 2 (Cleanup) squads');
    assert.ok(step23Check.rightBorderPct >= 80, `Right flank viewport clamp failed (too much grey void on right): map right border at ${step23Check.rightBorderPct}% of canvas width`);
    assert.ok(step23Check.rightFlankUnitClickable, 'Right flank squad must remain visible and clickable inside viewport after clamp');
    console.log('[step2-smoke] 4.6. All Step 2.3 Final Repair checks PASS:', JSON.stringify(step23Check));

    // 4.7. Verify Step 2.4 Final UX Close Pack:
    //   - fpv & fpv_fiber can enter building & ruins and get 70% ranged cover + green fire-capable tiles at AP=4/4
    //   - Clean Round 1 exit: tank/mortar/fpv exit Round 1 immediately after firing (even with smoke charges & pullback AP),
    //     recon exits Round 1 after 1st move, 0.5 AP unusable stub trimmed to 0
    //   - Explicit hover tooltip on inaccessible building (vehicle -> Техника не входит в здания, sealed -> Непроходимый блок)
    //   - Tab / auto-switch camera centering places selected unit inside clean central visible canvas region!
    const step24Check = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r = loop.renderer;
      const { CombatSystem } = await import('/src/core/combat.js');
      const { UnitManager } = await import('/src/core/units.js');
      const { isPrimaryReady, isCleanupReady } = await import('/src/ui/tacticalDirector.js');
      if (loop._tactState) loop._tactState.mode = 'free';
      loop.uiState.conveyorMode = 'free';

      // A. fpv & fpv_fiber enter building (cost 2, leaving 2/4 AP -> GREEN canFireAfterMove!) & get 70% cover from ranged fire
      const fpv = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv');
      const fiber = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      const enemyInf = s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
      let fpvGreenAt4 = 0;
      let fiberGreenAt4 = 0;
      let fpvEnteredBuilding = false;
      let fpvBuildingCoverPct = 0;
      if (fpv && fiber) {
        fpv.acted = false; fpv.ap = 4; fpv.ammo = 3;
        fiber.acted = false; fiber.ap = 4; fiber.ammo = 2;
        const bx = Math.max(1, Math.min(s.width - 2, fpv.x));
        const by = Math.max(1, fpv.y - 1);
        for (const u of s.units) {
          if (u.alive && u.uid !== fpv.uid && u.x === bx && u.y === by) {
            u.x = 0; u.y = u.team === 'enemy' ? 0 : s.height - 1;
          }
        }
        const savedTileType = s.grid[by][bx].type;
        const savedElev = s.elevation?.[by]?.[bx] ?? 0;
        s.grid[by][bx].type = 'building';
        s.grid[by][bx].hp = 140;
        s.grid[by][bx].maxHp = 140;
        if (s.elevation?.[by]) s.elevation[by][bx] = 1;

        loop.selectUnitById(fpv.uid, { noCamera: true });
        const fpvMv = s.highlights?.move || [];
        fpvGreenAt4 = fpvMv.filter((m) => m.canFireAfterMove && !m.isSprintNoFire).length;
        const bldgEntry = fpvMv.find((m) => m.x === bx && m.y === by);
        const bldgEntryIsGreen = Boolean(bldgEntry && bldgEntry.canFireAfterMove && !bldgEntry.isSprintNoFire);

        const cloneB = JSON.parse(JSON.stringify(s));
        const fpvB = cloneB.units.find((u) => u.uid === fpv.uid);
        const mvB = UnitManager.moveUnit(cloneB, fpvB, bx, by);
        fpvEnteredBuilding = Boolean(mvB?.ok && fpvB.x === bx && fpvB.y === by && bldgEntryIsGreen);
        if (enemyInf) {
          const enB = cloneB.units.find((u) => u.uid === enemyInf.uid);
          if (enB) {
            enB.x = bx;
            enB.y = Math.max(0, by - 2);
            enB.ap = 4;
            enB.acted = false;
            enB.ammo = 5;
            const pvB = CombatSystem.previewAttack(cloneB, enB, bx, by);
            fpvBuildingCoverPct = pvB?.coverPct || 0;
          }
        }
        s.grid[by][bx].type = savedTileType;
        if (s.elevation?.[by]) s.elevation[by][bx] = savedElev;

        loop.selectUnitById(fiber.uid, { noCamera: true });
        fiberGreenAt4 = (s.highlights?.move || []).filter((m) => m.canFireAfterMove && !m.isSprintNoFire).length;
      }

      // B. Clean Round 1 auto-switch: mortar/tank/fpv after firing exit Round 1 (even with smoke & leftover AP), recon exits after 1st move, 0.5 AP stub -> 0!
      const mor = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      const tnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      const rec = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'rec');
      let morExitsWithSmoke = false;
      let tnkExitsAfterFireWithPullback = false;
      let tnkAutoSwitched = false;
      let recExitsAfter1Move = false;
      let halfApTrimmedToZero = false;
      const ctxQ = { ...loop.uiState, heldUnitIds: loop._heldUnitIdsThisTurn, tactState: loop._tactState };
      if (mor) {
        const sv = { ap: mor.ap, acted: mor.acted, sm: mor.smokeCharges, cd: mor.smokeCooldown };
        mor.acted = false; mor.ap = 1; mor.smokeCharges = 3; mor.smokeCooldown = 0;
        const primaryAt1WithSmoke = isPrimaryReady(mor, s, ctxQ);
        mor.acted = true; mor.ap = 1;
        const primaryAfterFire = isPrimaryReady(mor, s, ctxQ);
        morExitsWithSmoke = !primaryAt1WithSmoke && !primaryAfterFire;
        mor.ap = sv.ap; mor.acted = sv.acted; mor.smokeCharges = sv.sm; mor.smokeCooldown = sv.cd;
      }
      if (tnk) {
        const sv = { ap: tnk.ap, acted: tnk.acted };
        tnk.acted = true;
        tnk.ap = 3; // 3 AP left for pullback after firing
        tnkExitsAfterFireWithPullback = !isPrimaryReady(tnk, s, ctxQ) && isCleanupReady(tnk, s, ctxQ);
        loop.selectUnitById(tnk.uid, { noCamera: true });
        loop._scheduleAutoNextSquad(tnk.uid, 350);
        await new Promise((res) => setTimeout(res, 480));
        tnkAutoSwitched = s.selectedUnitId !== tnk.uid;
        tnk.ap = sv.ap; tnk.acted = sv.acted;
      }
      if (rec) {
        const sv = { ap: rec.ap, moved: rec.moved, acted: rec.acted };
        rec.moved = true; rec.acted = false; rec.ap = 3;
        // Step 7.2: Recon drone exits Round 1 after its 1st move AND never enters Round 2 Cleanup at any AP!
        recExitsAfter1Move = !isPrimaryReady(rec, s, ctxQ) && !isCleanupReady(rec, s, ctxQ);
        rec.ap = sv.ap; rec.moved = sv.moved; rec.acted = sv.acted;
      }
      if (fpv) {
        const cloneTrim = JSON.parse(JSON.stringify(s));
        const fpvT = cloneTrim.units.find((u) => u.uid === fpv.uid);
        fpvT.acted = true;
        fpvT.ap = 0.5;
        UnitManager.trimUnusableFractionalAp(cloneTrim, fpvT);
        halfApTrimmedToZero = fpvT.ap === 0;
      }

      // C. Inaccessible building hover tooltip (Tank hovering a building -> Техника не входит в здания!)
      let vehicleBldgTooltip = '';
      if (tnk) {
        const bTilePos = (() => {
          for (let y = 0; y < s.height; y++) {
            for (let x = 0; x < s.width; x++) {
              if (s.grid[y]?.[x]?.type === 'building') {
                s.fog.player[y][x] = 0;
                return { x, y };
              }
            }
          }
          return null;
        })();
        if (bTilePos) {
          // Ensure no enemy occupies that building for vehicle-entry reason check
          for (const u of s.units) {
            if (u.alive && u.x === bTilePos.x && u.y === bTilePos.y) {
              u.x = 0; u.y = u.team === 'enemy' ? 0 : s.height - 1;
            }
          }
          loop.selectUnitById(tnk.uid, { noCamera: true });
          s.hoverTile = { x: bTilePos.x, y: bTilePos.y };
          loop._updateHoverContext();
          await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(res)));
          vehicleBldgTooltip = r._lastTelemetrySnapshot?.inaccessibleBuildingTooltip || '';
        }
      }

      // D. Camera centering on Tab: cycle to next unit, settle camera, check unit projects cleanly inside visible central canvas (NOT under bottom bar / off-screen!)
      const cam = r?.renderer3d?.camera;
      let tabCenteredOk = false;
      let tabScreenPos = null;
      if (cam && r?.renderer3d) {
        const cvW = r.renderer3d.viewW || 866;
        const cvH = r.renderer3d.viewH || 676;
        cam.goalDistance = 23.6;
        cam.userCameraDistance = 23.6;
        cam.goalYaw = 0;
        // Start camera far away (top-left) then Tab to a squad
        cam.goalX = 4;
        cam.goalZ = 4;
        cam.snapToGoal(cvW, cvH);
        loop.cycleActiveUnit();
        cam.snapToGoal(cvW, cvH);
        const selNow = s.units.find((u) => u.uid === s.selectedUnitId);
        if (selNow) {
          const sp = r.renderer3d.projectTileToScreen(s, selNow.x, selNow.y, 0.5);
          tabScreenPos = sp ? { x: Math.round(sp.x), y: Math.round(sp.y), cvW, cvH } : null;
          // Must sit cleanly inside central visible zone: [12%..88%] W and [14%..78%] H (strictly above bottom order bar!)
          tabCenteredOk = Boolean(sp && sp.visible && sp.x >= cvW * 0.12 && sp.x <= cvW * 0.88 && sp.y >= cvH * 0.14 && sp.y <= cvH * 0.78);
        }
      }

      return {
        fpvGreenAt4,
        fiberGreenAt4,
        fpvEnteredBuilding,
        fpvBuildingCoverPct,
        morExitsWithSmoke,
        tnkExitsAfterFireWithPullback,
        tnkAutoSwitched,
        recExitsAfter1Move,
        halfApTrimmedToZero,
        vehicleBldgTooltip,
        tabCenteredOk,
        tabScreenPos
      };
    });

    assert.ok(step24Check.fpvGreenAt4 > 0 && step24Check.fiberGreenAt4 > 0, `fpv & fpv_fiber at AP=4/4 must have green fire-capable move tiles, got fpv=${step24Check.fpvGreenAt4}, fiber=${step24Check.fiberGreenAt4}`);
    assert.ok(step24Check.fpvEnteredBuilding, 'fpv crew must be able to enter building with green remaining AP');
    assert.equal(step24Check.fpvBuildingCoverPct, 70, `fpv crew inside building must get 70% ranged cover, got ${step24Check.fpvBuildingCoverPct}`);
    assert.ok(step24Check.morExitsWithSmoke, 'Mortar with smoke charges must NOT stick in Round 1');
    assert.ok(step24Check.tnkExitsAfterFireWithPullback, 'Fired tank with pullback AP must exit Round 1 into Round 2 Cleanup');
    assert.ok(step24Check.tnkAutoSwitched, 'Fired tank must auto-switch to next Round 1 squad in ~350ms');
    assert.ok(step24Check.recExitsAfter1Move, 'Recon drone must exit Round 1 after its 1st move');
    assert.ok(step24Check.halfApTrimmedToZero, 'Unusable 0.5 AP stub must be trimmed to 0');
    assert.ok(step24Check.vehicleBldgTooltip.includes('Техника не входит в здания'), `Expected vehicle inaccessible building hover tooltip, got: "${step24Check.vehicleBldgTooltip}"`);
    assert.ok(step24Check.tabCenteredOk, `Selected squad after Tab must project inside clean visible center, got: ${JSON.stringify(step24Check.tabScreenPos)}`);
    console.log('[step2-smoke] 4.7. All Step 2.4 Final UX Close checks PASS:', JSON.stringify(step24Check));

    // 4.8. Verify Step 2.5 Idle Recovery, Supply Truck Field Repair, Real Manual Round-1 Auto-Switch,
    //      Reserve Canvas Label Pin & Clean Recorder Auto-Stop on Exit to Menu!
    const step25Check = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r = loop.renderer;
      const { UnitManager, previewIdleRecovery } = await import('/src/core/units.js');
      if (loop._tactState) loop._tactState.mode = 'free';
      loop.uiState.conveyorMode = 'free';
      s.lang = 'ru';
      loop.ui.setLanguage?.('ru');

      // A. Symmetric idle recovery unit tests on isolated cloned state + live UI preview & combat log
      const cloneRec = JSON.parse(JSON.stringify(s));
      cloneRec.over = false;
      cloneRec.activeTeam = 'player';
      cloneRec._currentTurnOwner = 'player';
      // Clear positions cleanly
      const pInf = cloneRec.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
      const pAss = cloneRec.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
      const eInf = cloneRec.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
      const pTnk = cloneRec.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      const pApc = cloneRec.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'apc');
      const pTruck = cloneRec.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');
      // Spread all other units away from test strip
      for (const u of cloneRec.units) {
        if (!u.alive) continue;
        u.moved = false;
        u.acted = false;
        u.didActionThisTurn = false;
        u.overwatchUsedThisTurn = false;
        u.inSupply = true;
        u.suppressed = false;
        u.status = 'combat_ready';
        if (u.uid !== pInf?.uid && u.uid !== pAss?.uid && u.uid !== eInf?.uid && u.uid !== pTnk?.uid && u.uid !== pApc?.uid && u.uid !== pTruck?.uid) {
          u.x = u.team === 'enemy' ? 0 : cloneRec.width - 1;
          u.y = u.team === 'enemy' ? 0 : cloneRec.height - 1;
        }
      }
      // 1) Player infantry in building at 50/80 HP (cap = floor(80*0.8)=64, +round(80*0.12)=+10 -> 60/80)
      cloneRec.grid[8][4].type = 'building';
      pInf.x = 4; pInf.y = 8; pInf.maxHp = 80; pInf.hp = 50;
      const infPreview = previewIdleRecovery(pInf, cloneRec);
      // 2) Second infantry in building that ALREADY acted -> must NOT heal!
      cloneRec.grid[8][6].type = 'building';
      pAss.x = 6; pAss.y = 8; pAss.maxHp = 75; pAss.hp = 40; pAss.acted = true; pAss.didActionThisTurn = true;
      // 3) Enemy infantry in building at 55/80 HP -> symmetric healing on enemy turn end (55 + 10 = 65 -> capped at 64!)
      cloneRec.grid[2][4].type = 'building';
      eInf.x = 4; eInf.y = 2; eInf.maxHp = 80; eInf.hp = 55;
      // 4) Player tank suppressed & wounded (120/265 HP) + APC wounded (100/155 HP) near supply_truck (cargo=6 -> 5 for tnk, 4 for apc; tnk has higher loss ratio 54.7% > 35.5% -> priority 1!)
      cloneRec.grid[10][8].type = 'road';
      cloneRec.grid[10][9].type = 'road';
      cloneRec.grid[10][10].type = 'road';
      pTnk.x = 8; pTnk.y = 10; pTnk.maxHp = 265; pTnk.hp = 120; pTnk.suppressed = true; pTnk.status = 'suppressed';
      pTruck.x = 9; pTruck.y = 10; pTruck.supplyPool = 6; pTruck.resupplyCharges = 6; pTruck.maxSupplyPool = 6;
      pApc.x = 10; pApc.y = 10; pApc.maxHp = 155; pApc.hp = 100;
      const tnkPreview = previewIdleRecovery(pTnk, cloneRec);

      const pEnd = UnitManager.endTeamTurn(cloneRec, 'player');
      const pInfHealedTo = pInf.hp;
      const pAssStayedAt = pAss.hp;
      const pTnkHpAfter = pTnk.hp;
      const pTnkSuppressedAfter = Boolean(pTnk.suppressed || pTnk.status === 'suppressed');
      const truckPoolAfterBoth = pTruck.supplyPool;
      const repairOrderFirstUid = (pEnd.recoveryEvents || []).find((e) => e.type === 'field_repair')?.unitId ?? null;

      // Test enemy-adjacent blocks infantry dressing
      pInf.hp = 45;
      pInf.acted = false; pInf.moved = false; pInf.didActionThisTurn = false;
      eInf.x = 4; eInf.y = 7; eInf.spotted = true; // dist === 1 from pInf(4,8)!
      cloneRec.fog.player[7][4] = 0;
      const adjBlockedPreview = previewIdleRecovery(pInf, cloneRec);
      UnitManager.endTeamTurn(cloneRec, 'player');
      const infHpWithAdjEnemy = pInf.hp;

      // Move enemy back to (4,2) and verify symmetric enemy dressing capped strictly at floor(80*0.80) = 64!
      eInf.x = 4; eInf.y = 2; eInf.hp = 58; eInf.acted = false; eInf.moved = false; eInf.didActionThisTurn = false;
      const eEnd = UnitManager.endTeamTurn(cloneRec, 'enemy');
      const eInfCappedAt = eInf.hp;

      // Verify UI preview on live Hold Position button + Unit Inspector card + combat log formatting for ПЕРЕВЯЗКА & ПОЛЕВОЙ РЕМОНТ!
      const liveInf = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
      let holdBtnHasHealPreview = false;
      let inspCardHasHealPreview = false;
      let holdBtnHasRepairPreview = false;
      if (liveInf) {
        const svInf = { x: liveInf.x, y: liveInf.y, hp: liveInf.hp, acted: liveInf.acted, moved: liveInf.moved, did: liveInf.didActionThisTurn, tile: s.grid[liveInf.y][liveInf.x].type };
        s.grid[liveInf.y][liveInf.x].type = 'building';
        liveInf.hp = Math.floor(liveInf.maxHp * 0.5);
        liveInf.ap = liveInf.maxAp;
        liveInf.acted = false; liveInf.moved = false; liveInf.didActionThisTurn = false; liveInf.overwatchUsedThisTurn = false;
        liveInf.inSupply = true; liveInf.suppressed = false; liveInf.status = 'combat_ready';
        // Ensure no enemy adjacent
        for (const en of s.units) {
          if (en.alive && en.team === 'enemy' && Math.abs(en.x - liveInf.x) + Math.abs(en.y - liveInf.y) <= 1) {
            en.y = Math.max(0, en.y - 3);
          }
        }
        loop.selectUnitById(liveInf.uid, { noCamera: true });
        loop.ui.updateHud(s, loop.uiState);
        const holdBtnTxt = document.getElementById('cbar-action-hold_position')?.textContent || '';
        const inspRecTxt = document.getElementById('insp-idle-recovery')?.textContent || '';
        holdBtnHasHealPreview = holdBtnTxt.includes('HP') && holdBtnTxt.includes('конце хода');
        inspCardHasHealPreview = inspRecTxt.includes('HP') && inspRecTxt.includes('конце хода');
        s.grid[svInf.y][svInf.x].type = svInf.tile;
        liveInf.hp = svInf.hp; liveInf.acted = svInf.acted; liveInf.moved = svInf.moved; liveInf.didActionThisTurn = svInf.did;
      }

      const liveTnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      const liveTruck = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');
      if (liveTnk && liveTruck) {
        const svT = { x: liveTnk.x, y: liveTnk.y, hp: liveTnk.hp, acted: liveTnk.acted, moved: liveTnk.moved, did: liveTnk.didActionThisTurn };
        const svTr = { x: liveTruck.x, y: liveTruck.y, pool: liveTruck.supplyPool };
        liveTnk.hp = Math.floor(liveTnk.maxHp * 0.5);
        liveTnk.ap = liveTnk.maxAp;
        liveTnk.acted = false; liveTnk.moved = false; liveTnk.didActionThisTurn = false; liveTnk.overwatchUsedThisTurn = false;
        liveTruck.x = Math.max(0, Math.min(s.width - 1, liveTnk.x + (liveTnk.x < s.width - 1 ? 1 : -1)));
        liveTruck.y = liveTnk.y;
        liveTruck.supplyPool = 6; liveTruck.resupplyCharges = 6;
        loop.selectUnitById(liveTnk.uid, { noCamera: true });
        loop.ui.updateHud(s, loop.uiState);
        const holdTnkTxt = document.getElementById('cbar-action-hold_position')?.textContent || '';
        holdBtnHasRepairPreview = holdTnkTxt.includes('Ремонт') && holdTnkTxt.includes('ТЫЛ');
        liveTnk.x = svT.x; liveTnk.y = svT.y; liveTnk.hp = svT.hp; liveTnk.acted = svT.acted; liveTnk.moved = svT.moved; liveTnk.didActionThisTurn = svT.did;
        liveTruck.x = svTr.x; liveTruck.y = svTr.y; liveTruck.supplyPool = svTr.pool; liveTruck.resupplyCharges = svTr.pool;
      }

      // Feed recovery events into live _handleRecoveryEvents & verify combat log contains ПЕРЕВЯЗКА & ПОЛЕВОЙ РЕМОНТ!
      loop._handleRecoveryEvents([
        { type: 'field_dressing', team: 'player', unitId: liveInf?.uid || 1, typeId: 'inf', x: 4, y: 8, hpBefore: 50, hpAfter: 60, healed: 10, maxHp: 80, capHp: 64 },
        { type: 'field_repair', team: 'player', unitId: liveTnk?.uid || 2, typeId: 'tnk', x: 8, y: 10, hpBefore: 120, hpAfter: 160, healed: 40, maxHp: 265, capHp: 212, truckId: liveTruck?.uid || 3, poolBefore: 6, poolAfter: 5, maxPool: 6 }
      ]);
      loop.ui.updateHud(s, loop.uiState);
      const recLogText = document.getElementById('combat-log-list')?.textContent || '';

      // B. REAL manual Round-1 auto-switch flow (NO direct _scheduleAutoNextSquad call — actual _onCanvasTileClick!):
      //    1) Click mortar shot with 3/3 AP -> leaves 1/3 AP, cursor STILL on enemy tile -> after 500ms selectedUnitId MUST change!
      //    2) Click tank step leaving 1/5 AP (unable to fire) -> after 500ms selectedUnitId MUST change!
      const mor = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      const enemyTarget = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      let morManualShotAutoSwitched = false;
      let morApAfterShot = -1;
      let tnkManualStepAutoSwitched = false;
      let tnkApAfterStep = -1;

      // Ensure at least 2 other player units are ready in Round 1
      for (const pu of s.units) {
        if (pu.alive && pu.team === 'player' && pu.typeId !== 'hq_bunker' && pu.typeId !== 'for' && pu.typeId !== 'supply_truck') {
          pu.acted = false; pu.moved = false; pu.ap = pu.maxAp; pu.ammo = pu.maxAmmo;
        }
      }
      loop._heldUnitIdsThisTurn = new Set();
      loop.uiState.heldUnitIds = loop._heldUnitIdsThisTurn;

      if (mor && enemyTarget) {
        mor.acted = false; mor.ap = 3; mor.ammo = 6;
        const tx = Math.max(1, Math.min(s.width - 2, mor.x));
        const ty = Math.max(1, mor.y - 4);
        for (const u of s.units) {
          if (u.alive && u.uid !== mor.uid && u.uid !== enemyTarget.uid && u.x === tx && u.y === ty) {
            u.x = 0; u.y = u.team === 'enemy' ? 0 : s.height - 1;
          }
        }
        enemyTarget.x = tx; enemyTarget.y = ty; enemyTarget.hp = Math.max(80, enemyTarget.maxHp); enemyTarget.spotted = true;
        s.fog.player[ty][tx] = 0;
        loop.selectUnitById(mor.uid, { noCamera: true });
        // Ensure no leftover animations from previous step block the click
        r.animations = [];
        r.projectiles = [];
        // Keep mouse hover RIGHT OVER the enemy tile (real user click flow!)
        s.hoverTile = { x: tx, y: ty };
        loop._updateHoverContext();
        loop._handleMapClick(tx, ty, 500, 350, {});
        morApAfterShot = mor.ap;
        await new Promise((res) => setTimeout(res, 500));
        morManualShotAutoSwitched = s.selectedUnitId !== mor.uid && s.selectedUnitId != null;
      }

      if (liveTnk) {
        r.animations = [];
        r.projectiles = [];
        liveTnk.acted = false; liveTnk.moved = false; liveTnk.ap = 2; liveTnk.ammo = 5;
        // Clear 1 adjacent road tile so moving 1 step costs 1 AP and leaves 1/5 AP (cannot fire!)
        const stepX = Math.max(1, Math.min(s.width - 2, liveTnk.x));
        const stepY = Math.max(1, liveTnk.y - 1);
        for (const u of s.units) {
          if (u.alive && u.uid !== liveTnk.uid && u.x === stepX && u.y === stepY) {
            u.x = 0; u.y = u.team === 'enemy' ? 0 : s.height - 1;
          }
        }
        s.grid[liveTnk.y][liveTnk.x].type = 'road';
        s.grid[stepY][stepX].type = 'road';
        if (s.elevation?.[liveTnk.y]) s.elevation[liveTnk.y][liveTnk.x] = 0;
        if (s.elevation?.[stepY]) s.elevation[stepY][stepX] = 0;
        loop.selectUnitById(liveTnk.uid, { noCamera: true });
        s.hoverTile = { x: stepX, y: stepY };
        loop._updateHoverContext();
        loop._handleMapClick(stepX, stepY, 520, 420, {});
        tnkApAfterStep = liveTnk.ap;
        await new Promise((res) => setTimeout(res, 500));
        tnkManualStepAutoSwitched = s.selectedUnitId !== liveTnk.uid && s.selectedUnitId != null;
      }

      // C. Reserve arrival canvas ping + contrasting text label on 2D overlay
      r.spawnReservePing(1, 2, 3600, '⚠ РЕЗЕРВ ВРАГА [1,2]');
      r.centerOn(s, 1, 2, true);
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res))));
      const pingSnap = r._lastTelemetrySnapshot || {};
      const reserveCanvasLabelOk = Boolean(pingSnap.reservePingActive && String(pingSnap.reservePingLabel || '').includes('[1,2]'));

      return {
        infPreviewOk: Boolean(infPreview.eligible && infPreview.kind === 'field_dressing' && infPreview.healAmount === 10),
        tnkPreviewOk: Boolean(tnkPreview.eligible && tnkPreview.kind === 'field_repair' && tnkPreview.healAmount === 40 && tnkPreview.supplyCost === 1),
        pInfHealedTo,
        pAssStayedAt,
        pTnkHpAfter,
        pTnkSuppressedAfter,
        truckPoolAfterBoth,
        repairPriorityCorrect: repairOrderFirstUid === pTnk.uid,
        adjBlockedOk: !adjBlockedPreview.eligible && infHpWithAdjEnemy === 45,
        eInfCappedAt,
        holdBtnHasHealPreview,
        inspCardHasHealPreview,
        holdBtnHasRepairPreview,
        recLogHasDressing: recLogText.includes('ПЕРЕВЯЗКА') && recLogText.includes('50→60'),
        recLogHasRepair: recLogText.includes('ПОЛЕВОЙ РЕМОНТ') && recLogText.includes('120→160') && recLogText.includes('ТЫЛ 5/6'),
        morApAfterShot,
        morManualShotAutoSwitched,
        tnkApAfterStep,
        tnkManualStepAutoSwitched,
        reserveCanvasLabelOk
      };
    });

    // D. Real user click flow for composite recorder auto-stop on exit to Main Menu (`#btn-record-run` -> `#btn-menu`)
    await page.evaluate(() => {
      window.__gzSkipRecordDownload = true;
      window.__gzLoop._lastRecordedRun = null;
    });
    await page.mouse.move(640, 360);
    await page.click('#btn-record-run');
    await page.waitForTimeout(800);
    const recPreExit = await page.evaluate(() => ({
      recStarted: Boolean(window.__gzLoop?._compositeRecorder?.active),
      recActiveBeforeExit: Boolean(window.__gzLoop?._compositeRecorder?.active && window.__gzLoop?.uiState?.recordingActive),
      framesBeforeExit: window.__gzLoop?._compositeRecorder?._frameCount || 0
    }));
    await page.click('#btn-menu');
    const recPostExit = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const recActiveAfterExit = Boolean(loop?._compositeRecorder?.active || loop?.uiState?.recordingActive);
      const framesAtExit = loop?._compositeRecorder?._frameCount || 0;
      // Attempting to render composite frame with null state must be ignored (0 extra frames)
      loop?._compositeRecorder?.renderCompositeFrame({ state: null, uiState: loop?.uiState }, true);
      const framesAfterNullAttempt = loop?._compositeRecorder?._frameCount || 0;
      return {
        recActiveAfterExit,
        noNullTailFrames: framesAfterNullAttempt === framesAtExit
      };
    });
    await page.waitForFunction(() => Boolean(window.__gzLoop?._lastRecordedRun?.size > 0), null, { timeout: 8000 });
    const recFinalized = await page.evaluate(() => Boolean(window.__gzLoop?._lastRecordedRun?.size > 0));
    Object.assign(step25Check, recPreExit, recPostExit, { recFinalized });

    assert.ok(step25Check.infPreviewOk, 'previewIdleRecovery must predict +10 HP field_dressing for wounded idle infantry in building');
    assert.ok(step25Check.tnkPreviewOk, 'previewIdleRecovery must predict +40 HP field_repair (1 supply) for wounded tank near supply_truck');
    assert.equal(step25Check.pInfHealedTo, 60, `Expected player inf 50 -> 60 HP, got ${step25Check.pInfHealedTo}`);
    assert.equal(step25Check.pAssStayedAt, 40, `Acted infantry must NOT heal, got ${step25Check.pAssStayedAt}`);
    assert.equal(step25Check.pTnkHpAfter, 160, `Expected wounded tank 120 -> 160 HP repair, got ${step25Check.pTnkHpAfter}`);
    assert.equal(step25Check.pTnkSuppressedAfter, false, 'Idle armor must clear suppression at end of turn');
    assert.equal(step25Check.truckPoolAfterBoth, 4, `Expected supply_truck cargo 6 -> 4 after 2 vehicle repairs, got ${step25Check.truckPoolAfterBoth}`);
    assert.ok(step25Check.repairPriorityCorrect, 'Higher loss-ratio vehicle must receive repair priority first');
    assert.ok(step25Check.adjBlockedOk, 'Infantry with adjacent enemy (dist<=1) must NOT dress wounds');
    assert.equal(step25Check.eInfCappedAt, 64, `Symmetric enemy infantry healing must cap strictly at floor(80*0.8)=64, got ${step25Check.eInfCappedAt}`);
    assert.ok(step25Check.holdBtnHasHealPreview, 'Hold Position button must show +X HP в конце хода preview');
    assert.ok(step25Check.inspCardHasHealPreview, 'Unit inspector card must show +X HP в конце хода preview');
    assert.ok(step25Check.holdBtnHasRepairPreview, 'Hold Position button must show Ремонт +X HP (1 ТЫЛ) preview');
    assert.ok(step25Check.recLogHasDressing, 'Combat log must record ПЕРЕВЯЗКА with exact hpBefore→hpAfter');
    assert.ok(step25Check.recLogHasRepair, 'Combat log must record ПОЛЕВОЙ РЕМОНТ with exact hpBefore→hpAfter and ТЫЛ 5/6');
    assert.equal(step25Check.morApAfterShot, 1, `Expected mortar AP=1 after shot, got ${step25Check.morApAfterShot}`);
    assert.ok(step25Check.morManualShotAutoSwitched, 'Real manual mortar shot leaving 1/3 AP must auto-switch Round 1 squad within 500ms without Tab');
    assert.equal(step25Check.tnkApAfterStep, 1, `Expected tank AP=1 after step, got ${step25Check.tnkApAfterStep}`);
    assert.ok(step25Check.tnkManualStepAutoSwitched, 'Real manual tank step leaving 1/5 AP must auto-switch Round 1 squad within 500ms without Tab');
    assert.ok(step25Check.reserveCanvasLabelOk, 'Reserve arrival ping must render pulsing rings AND contrasting [x,y] text label on canvas');
    assert.ok(step25Check.recStarted && step25Check.recActiveBeforeExit, 'Composite recorder must start cleanly');
    assert.equal(step25Check.recActiveAfterExit, false, 'Exiting to menu must immediately auto-stop recorder');
    assert.ok(step25Check.noNullTailFrames, 'Recorder must refuse to paint tail frames after state becomes null');
    assert.ok(step25Check.recFinalized, 'Auto-stopped recorder must finalize a valid non-empty WebM blob');
    console.log('[step2-smoke] 4.8. All Step 2.5 Idle Recovery, Repair, Real Round-1 Auto-Switch & Recorder Auto-Stop checks PASS:', JSON.stringify(step25Check));

    // Re-enter Bakhmut battle after returnToMenu() test for Step 3 checks & Step 5 live auto-battle victory verification!
    await page.click('#menu-route-bakhmut');
    await page.waitForFunction(() => Boolean(window.__gzLoop.inGame && window.__gzLoop.state?.scenarioId === 'bakhmut'), { timeout: 10000 });
    await page.waitForFunction(() => !document.getElementById('ops-brief-modal')?.classList.contains('hidden'), { timeout: 6000 });

    // 4.9. Verify Step 3: 3-Difficulty UI Factory (Перевес / Паритет / Меньшинство), Victory Progress Pill,
    //      Muted Dashed EW Dome, SE Camera Clamp (no clipped ring + no grey void), and ОБНАРУЖЕН / SPOTTED reveal!
    const diffSnapshots = {};
    for (const opDiffId of ['advantage', 'parity', 'minority']) {
      await page.click(`#ops-diff-${opDiffId}`);
      await waitFrames(page, 4);
      diffSnapshots[opDiffId] = await page.evaluate(async () => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const { getHommHqState } = await import('/src/ui/hommLoopHud.js');
        const hq = getHommHqState(s);
        const pUnits = s.units.filter((u) => u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');
        const eUnits = s.units.filter((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
        const tnk = pUnits.find((u) => u.typeId === 'tnk');
        const apcCount = pUnits.filter((u) => u.typeId === 'apc').length;
        const tnkCount = pUnits.filter((u) => u.typeId === 'tnk').length;
        const truck = pUnits.find((u) => u.typeId === 'supply_truck');
        const fpv = pUnits.find((u) => u.typeId === 'fpv');
        return {
          opDiff: s.operationDifficulty,
          aiDiff: s.aiDifficulty,
          hqBudget: s.hqSupplyBudget,
          hommSupply: hq?.supplyPoints ?? null,
          playerCount: pUnits.length,
          enemyCount: eUnits.length,
          tnkCount,
          apcCount,
          tnkMaxHp: tnk?.maxHp ?? null,
          supplyPool: truck?.supplyPool ?? null,
          fpvAmmo: fpv?.ammo ?? null,
          reserveLossRatio: s.reserveLossRatio,
          opsModalStillOpen: !document.getElementById('ops-brief-modal')?.classList.contains('hidden'),
          cmdSelectCount: document.querySelectorAll('#cmd-bar select').length
        };
      });
    }
    // Reset back to advantage and close Ops Briefing via UI button
    await page.click('#ops-diff-advantage');
    await waitFrames(page, 3);
    await page.click('#ops-start-btn');
    await waitFrames(page, 4);

    assert.equal(diffSnapshots.advantage.opDiff, 'advantage');
    assert.equal(diffSnapshots.advantage.hqBudget, 150);
    assert.equal(diffSnapshots.advantage.hommSupply, 150);
    assert.equal(diffSnapshots.advantage.supplyPool, 6);
    assert.equal(diffSnapshots.advantage.tnkCount, 2);
    assert.equal(diffSnapshots.advantage.apcCount, 2);
    assert.equal(diffSnapshots.advantage.fpvAmmo, 3);
    assert.equal(diffSnapshots.advantage.reserveLossRatio, 0.45);
    assert.equal(diffSnapshots.advantage.cmdSelectCount, 3, 'Must NOT add any new <select> to #cmd-bar');

    assert.equal(diffSnapshots.parity.opDiff, 'parity');
    assert.equal(diffSnapshots.parity.hqBudget, 100);
    assert.equal(diffSnapshots.parity.hommSupply, 100);
    assert.equal(diffSnapshots.parity.supplyPool, 5);
    assert.equal(diffSnapshots.parity.apcCount, 1, 'Parity removes 1 APC');
    assert.equal(diffSnapshots.parity.fpvAmmo, 2, 'Parity reduces starting ammo by 1');
    assert.equal(diffSnapshots.parity.reserveLossRatio, 0.36);
    assert.equal(diffSnapshots.parity.tnkMaxHp, diffSnapshots.advantage.tnkMaxHp, 'Zero synthetic HP bloat on Parity');

    assert.equal(diffSnapshots.minority.opDiff, 'minority');
    assert.equal(diffSnapshots.minority.hqBudget, 90);
    assert.equal(diffSnapshots.minority.hommSupply, 90);
    assert.equal(diffSnapshots.minority.supplyPool, 4);
    assert.equal(diffSnapshots.minority.tnkCount, 1, 'Minority removes 1 MBT');
    assert.equal(diffSnapshots.minority.fpvAmmo, 2, 'Minority reduces starting ammo by 1');
    assert.equal(diffSnapshots.minority.reserveLossRatio, 0.30);
    assert.equal(diffSnapshots.minority.tnkMaxHp, diffSnapshots.advantage.tnkMaxHp, 'Zero synthetic HP bloat on Minority');

    const step3Check = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r = loop.renderer;
      const { CombatSystem } = await import('/src/core/combat.js');

      // A. Victory progress pill visible + live update when an enemy combat threat is destroyed + anti-drag collapse check
      s.lang = 'ru';
      loop.ui.setLanguage?.('ru');
      loop.ui.updateHud(s, loop.uiState);
      const pill = document.getElementById('victory-progress-pill');
      const pillVisible = Boolean(pill && !pill.classList.contains('hidden'));
      const progBefore = CombatSystem.getVictoryProgress(s);
      const pillPctBefore = Number(pill?.dataset?.collapsePct ?? -1);
      const pillThrBefore = Number(pill?.dataset?.threatsLeft ?? -1);

      const victim = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker' && u.typeId !== 'for' && u.typeId !== 'ew' && u.typeId !== 'supply_truck' && u.typeId !== 'rec');
      let pillPctAfter = pillPctBefore;
      let pillThrAfter = pillThrBefore;
      let pillTextAfter = '';
      if (victim) {
        victim.hp = 0;
        victim.alive = false;
        loop.ui.updateHud(s, loop.uiState);
        pillPctAfter = Number(pill?.dataset?.collapsePct ?? -1);
        pillThrAfter = Number(pill?.dataset?.threatsLeft ?? -1);
        pillTextAfter = pill?.textContent || '';
        victim.hp = victim.maxHp;
        victim.alive = true;
        loop.ui.updateHud(s, loop.uiState);
      }

      // Verify core anti-drag collapse: on isolated clone with reserveTriggered=true, no enemy HQ & 1 broken lone survivor -> immediate player victory!
      const collapseClone = JSON.parse(JSON.stringify(s));
      collapseClone.over = false;
      collapseClone.winner = null;
      collapseClone.reserveTriggered = true;
      let keptOne = false;
      for (const u of collapseClone.units) {
        if (u.team === 'enemy' && u.alive) {
          if (u.typeId === 'hq_bunker' || u.typeId === 'for') {
            u.hp = 0; u.alive = false;
          } else if (!keptOne && u.typeId === 'ew') {
            keptOne = true;
          } else {
            u.hp = 0; u.alive = false;
          }
        }
      }
      const collapseCheck = CombatSystem.checkVictory(collapseClone);

      // B. Muted EW dome telemetry check (dashed perimeter, low fill & ring alpha, 1 wave)
      const ew = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId === 'ew');
      if (ew) {
        ew.spotted = true;
        s.fog.player[ew.y][ew.x] = 0;
      }
      await new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res))));
      const ewStyle = r?._lastTelemetrySnapshot?.ewDomeStyle || null;

      // C. SE corner camera clamp: place fpv_fiber at extreme SE tile (W-2, H-2), select & focus -> ring not clipped, rightBorderPct >= 80
      const fiber = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      const cam = r?.renderer3d?.camera;
      let seUnitScreen = null;
      let seRingNotClipped = false;
      let seRightBorderPct = 0;
      if (fiber && cam && r?.renderer3d) {
        const svF = { x: fiber.x, y: fiber.y };
        const seX = Math.max(0, s.width - 2);
        const seY = Math.max(0, s.height - 2);
        const occ = s.units.find((u) => u.alive && u.uid !== fiber.uid && u.x === seX && u.y === seY);
        if (occ) { occ.x = svF.x; occ.y = svF.y; }
        fiber.x = seX;
        fiber.y = seY;
        const cvW = r.renderer3d.viewW || 866;
        const cvH = r.renderer3d.viewH || 676;
        cam.goalDistance = 23.6;
        cam.userCameraDistance = 23.6;
        cam.goalYaw = 0;
        loop.selectUnitById(fiber.uid, { noCamera: false });
        cam.snapToGoal(cvW, cvH);
        const sp = r.renderer3d.projectTileToScreen(s, fiber.x, fiber.y, 0.25);
        const rb = cam.projectToScreen(s.width * 2.0, 0, cam.goalZ, cvW, cvH);
        seUnitScreen = sp ? { x: Math.round(sp.x), y: Math.round(sp.y), cvW, cvH } : null;
        seRingNotClipped = Boolean(sp && sp.visible && sp.x >= 44 && sp.x <= cvW - 44 && sp.y >= 48 && sp.y <= cvH - 58);
        seRightBorderPct = rb && rb.visible ? Number(((rb.x / cvW) * 100).toFixed(1)) : 100;
        if (occ) { occ.x = seX; occ.y = seY; }
        fiber.x = svF.x;
        fiber.y = svF.y;
      }

      // D. Fog reveal during player turn shows ОБНАРУЖЕН (RU) and SPOTTED (EN) instead of ⚠ КОНТАКТ!
      const hiddenEn = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      let revealLabelRu = '';
      let revealLabelEn = '';
      if (hiddenEn) {
        s.activeTeam = 'player';
        s.lang = 'ru';
        hiddenEn.spotted = true;
        s.fog.player[hiddenEn.y][hiddenEn.x] = 0;
        loop._handleNewlyRevealedEnemies([], { x: fiber?.x ?? 5, y: fiber?.y ?? 10 });
        revealLabelRu = r?._lastContactRevealLabel || '';
        s.lang = 'en';
        loop._handleNewlyRevealedEnemies([], { x: fiber?.x ?? 5, y: fiber?.y ?? 10 });
        revealLabelEn = r?._lastContactRevealLabel || '';
        s.lang = 'ru';
        loop.ui.setLanguage?.('ru');
      }

      // Re-verify RU 1280x720 header <= 1235px and Record button fully inside viewport
      const cmdBar = document.getElementById('cmd-bar');
      const cmdChildren = Array.from(cmdBar.querySelectorAll('button, select, span.tag')).filter((el) => {
        const st = getComputedStyle(el);
        const rc = el.getBoundingClientRect();
        return st.display !== 'none' && st.visibility !== 'hidden' && !el.classList.contains('hidden') && rc.width > 0 && rc.height > 0;
      });
      const ruMaxRight = Math.max(0, ...cmdChildren.map((el) => Math.ceil(el.getBoundingClientRect().right)));
      const recRight = Math.ceil(document.getElementById('btn-record-run')?.getBoundingClientRect()?.right || 9999);

      return {
        pillVisible,
        progBeforePct: progBefore.collapsePct,
        pillPctBefore,
        pillPctAfter,
        pillThrBefore,
        pillThrAfter,
        pillTextAfter,
        collapseOver: collapseCheck.over,
        collapseWinner: collapseCheck.winner,
        ewStyle,
        seUnitScreen,
        seRingNotClipped,
        seRightBorderPct,
        revealLabelRu,
        revealLabelEn,
        ruMaxRight,
        recRight
      };
    });

    assert.ok(step3Check.pillVisible, 'Victory progress pill must be visible in battle');
    assert.equal(step3Check.pillPctBefore, step3Check.progBeforePct, 'Victory pill % must match getVictoryProgress(state)');
    assert.ok(step3Check.pillPctAfter > step3Check.pillPctBefore, `Victory pill % must increase on kill (${step3Check.pillPctBefore} -> ${step3Check.pillPctAfter})`);
    assert.equal(step3Check.pillThrAfter, step3Check.pillThrBefore - 1, `Threats left must decrement by 1 (${step3Check.pillThrBefore} -> ${step3Check.pillThrAfter})`);
    assert.ok(step3Check.collapseOver && step3Check.collapseWinner === 'player', 'Anti-drag core collapse must end battle cleanly when only non-threat EW remains');
    assert.ok(step3Check.ewStyle?.dashedPerimeter && step3Check.ewStyle.domeAlpha <= 0.25 && step3Check.ewStyle.maxRingAlpha <= 0.30, `Expected muted dashed EW style, got: ${JSON.stringify(step3Check.ewStyle)}`);
    assert.ok(step3Check.seRingNotClipped, `SE corner unit selection ring must NOT clip screen edge: ${JSON.stringify(step3Check.seUnitScreen)}`);
    assert.ok(step3Check.seRightBorderPct >= 80, `SE clamp must not open grey void (rightBorderPct=${step3Check.seRightBorderPct}%)`);
    assert.equal(step3Check.revealLabelRu, 'ОБНАРУЖЕН', `Expected RU fog reveal ОБНАРУЖЕН, got "${step3Check.revealLabelRu}"`);
    assert.equal(step3Check.revealLabelEn, 'SPOTTED', `Expected EN fog reveal SPOTTED, got "${step3Check.revealLabelEn}"`);
    assert.ok(step3Check.ruMaxRight <= 1235, `Expected RU #cmd-bar maxRight <= 1235px, got ${step3Check.ruMaxRight}`);
    assert.ok(step3Check.recRight <= 1280, `Expected ⏺ Запись inside 1280px viewport, got right=${step3Check.recRight}`);
    console.log('[step2-smoke] 4.9. All Step 3 Difficulties, Victory Progress, Muted EW, SE Camera & SPOTTED checks PASS:', JSON.stringify({
      diffs: {
        adv: { hq: diffSnapshots.advantage.hqBudget, sup: diffSnapshots.advantage.supplyPool, p: diffSnapshots.advantage.playerCount },
        par: { hq: diffSnapshots.parity.hqBudget, sup: diffSnapshots.parity.supplyPool, p: diffSnapshots.parity.playerCount },
        min: { hq: diffSnapshots.minority.hqBudget, sup: diffSnapshots.minority.supplyPool, p: diffSnapshots.minority.playerCount }
      },
      victoryPill: { before: step3Check.pillPctBefore, after: step3Check.pillPctAfter, thr: `${step3Check.pillThrBefore}->${step3Check.pillThrAfter}` },
      ewStyle: step3Check.ewStyle,
      seUnitScreen: step3Check.seUnitScreen,
      seRightBorderPct: step3Check.seRightBorderPct,
      reveal: `${step3Check.revealLabelRu}/${step3Check.revealLabelEn}`,
      ruMaxRight: step3Check.ruMaxRight
    }));

    // 4.10. Verify Step 3.1 Overlay Cleanup:
    //   - Single hover fire arc (0 arcs without target hover, strictly 1 arc on hovered enemy, 0 rooftop fan on green move tile)
    //   - Threat/overwatch lines only on hovered move tile or hovered enemy (0 map-wide spiderweb)
    //   - Deterministic 2D AABB plate de-overlap (overlapCount === 0), Z-top hoverFireCard auto-placement,
    //     deduplicated ОБНАРУЖЕН (contactRevealCount === 1), victory pill clear of #cmd-bar
    //   - Honest 3D depthTest + gentle polygonOffset for ground step grid & route
    const step31Check = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r = loop.renderer;
      if (loop._tactState) loop._tactState.mode = 'free';
      loop.uiState.conveyorMode = 'free';
      s.lang = 'ru';
      loop.ui.setLanguage?.('ru');
      loop.cancelActionMode?.();

      const wait3 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res))));

      // Ensure mortar & 2 visible enemies in range for clean arc/fan tests
      const mor = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      const enemies = s.units.filter((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker').slice(0, 2);
      const savedPos = [];
      if (mor && enemies.length >= 1) {
        savedPos.push({ u: mor, ap: mor.ap, acted: mor.acted, ammo: mor.ammo });
        mor.ap = 4;
        mor.acted = false;
        mor.attacked = false;
        mor.ammo = 6;
        for (let i = 0; i < enemies.length; i++) {
          const en = enemies[i];
          savedPos.push({ u: en, x: en.x, y: en.y, spotted: en.spotted });
          const tx = Math.max(1, Math.min(s.width - 2, mor.x + i));
          const ty = Math.max(1, mor.y - 4);
          const blocker = s.units.find((u) => u.alive && u.uid !== mor.uid && u.uid !== en.uid && u.x === tx && u.y === ty);
          if (!blocker) {
            en.x = tx;
            en.y = ty;
          }
          en.spotted = true;
          s.fog.player[en.y][en.x] = 0;
        }
        loop.selectUnitById(mor.uid, { noCamera: false });
        r.renderer3d?.camera?.snapToGoal?.(r.renderer3d.viewW || 866, r.renderer3d.viewH || 676);
      }

      // A. No hover tile -> 0 fire arcs, 0 threat lines, depthTest active, 0 AABB overlaps
      s.hoverTile = null;
      loop._updateHoverContext();
      await wait3();
      const noHoverDbg = { ...(window.__gzDebugOverlay || {}) };

      // B. Hover a visible enemy in mortar range -> strictly 1 fire arc, hoverFireCard visible, 0 AABB overlaps
      const avail0 = (loop.uiState.targetCallouts?.available || [])[0] || enemies[0];
      let enemyHoverDbg = null;
      if (avail0) {
        s.hoverTile = { x: avail0.x, y: avail0.y };
        loop._updateHoverContext();
        await wait3();
        enemyHoverDbg = { ...(window.__gzDebugOverlay || {}) };
      }

      // C. Hover a reachable green move tile -> 0 fire arcs (zero rooftop fan!)
      const mvTile = (s.highlights?.move || []).find((m) => m && !m.isSprintNoFire && m.smartTier !== 'forbidden') || (s.highlights?.move || [])[0];
      let moveHoverDbg = null;
      if (mvTile) {
        s.hoverTile = { x: mvTile.x, y: mvTile.y };
        loop._updateHoverContext();
        await wait3();
        moveHoverDbg = { ...(window.__gzDebugOverlay || {}) };
      }

      // D. Deduplicate ОБНАРУЖЕН when triggered twice for same unit/tile -> contactRevealCount === 1 & overlapCount === 0
      r.contactReveals = [];
      let dedupDbg = null;
      if (avail0) {
        const fakeDiscover = [{ uid: avail0.uid ?? 901, x: avail0.x, y: avail0.y }];
        r.spawnEnemyContactReveal(fakeDiscover, { x: mor?.x ?? 5, y: mor?.y ?? 10 }, 'ru', { duringPlayerTurn: true });
        r.spawnEnemyContactReveal(fakeDiscover, { x: mor?.x ?? 5, y: mor?.y ?? 10 }, 'ru', { duringPlayerTurn: true });
        r.spawnEnemyContactReveal([{ uid: null, x: avail0.x, y: avail0.y }], { x: mor?.x ?? 5, y: mor?.y ?? 10 }, 'ru', { duringPlayerTurn: true });
        s.hoverTile = { x: avail0.x, y: avail0.y };
        loop._updateHoverContext();
        await wait3();
        dedupDbg = { ...(window.__gzDebugOverlay || {}), rawRevealArrayLen: r.contactReveals.length };
        r.contactReveals = [];
      }

      // Restore positions & clear hover
      for (const sv of savedPos) {
        if (sv.x != null) sv.u.x = sv.x;
        if (sv.y != null) sv.u.y = sv.y;
        if (sv.ap != null) sv.u.ap = sv.ap;
        if (sv.acted != null) sv.u.acted = sv.acted;
        if (sv.ammo != null) sv.u.ammo = sv.ammo;
        if (sv.spotted != null) sv.u.spotted = sv.spotted;
      }
      s.hoverTile = null;
      loop._updateHoverContext();

      return { noHoverDbg, enemyHoverDbg, moveHoverDbg, dedupDbg };
    });

    assert.equal(step31Check.noHoverDbg.fireArcsDrawn, 0, `Expected 0 fire arcs with no target hover, got ${step31Check.noHoverDbg.fireArcsDrawn}`);
    assert.equal(step31Check.noHoverDbg.threatLinesDrawn, 0, `Expected 0 threat lines with no hover, got ${step31Check.noHoverDbg.threatLinesDrawn}`);
    assert.equal(step31Check.noHoverDbg.overlapCount, 0, `Expected 0 2D plate AABB overlaps (no hover), got ${step31Check.noHoverDbg.overlapCount}`);
    assert.equal(step31Check.noHoverDbg.stepGridDepthTest, true, 'Expected honest 3D depthTest enabled for ground step grid & route');
    assert.equal(step31Check.noHoverDbg.victoryPillClearOfCmdBar, true, '#victory-progress-pill must sit cleanly below #cmd-bar');

    assert.equal(step31Check.enemyHoverDbg?.fireArcsDrawn, 1, `Expected strictly 1 fire arc on hovered enemy, got ${step31Check.enemyHoverDbg?.fireArcsDrawn}`);
    assert.equal(step31Check.enemyHoverDbg?.hoverCardVisible, true, 'Black hover fire card must be visible on hovered enemy');
    assert.ok(['right', 'left', 'top', 'bottom'].includes(step31Check.enemyHoverDbg?.hoverCardSide), `Invalid hoverCardSide: ${step31Check.enemyHoverDbg?.hoverCardSide}`);
    assert.equal(step31Check.enemyHoverDbg?.overlapCount, 0, `Expected 0 overlaps when hoverFireCard is active, got ${step31Check.enemyHoverDbg?.overlapCount}`);

    assert.equal(step31Check.moveHoverDbg?.fireArcsDrawn, 0, `Expected 0 rooftop fire-arc fan on green move tile hover, got ${step31Check.moveHoverDbg?.fireArcsDrawn}`);
    assert.equal(step31Check.moveHoverDbg?.overlapCount, 0, `Expected 0 overlaps on move tile hover, got ${step31Check.moveHoverDbg?.overlapCount}`);

    assert.equal(step31Check.dedupDbg?.rawRevealArrayLen, 1, `Expected deduplicated contactReveals array length 1, got ${step31Check.dedupDbg?.rawRevealArrayLen}`);
    assert.equal(step31Check.dedupDbg?.contactRevealCount, 1, `Expected 1 rendered ОБНАРУЖЕН badge, got ${step31Check.dedupDbg?.contactRevealCount}`);
    assert.equal(step31Check.dedupDbg?.overlapCount, 0, `Expected 0 overlaps with ОБНАРУЖЕН + hoverFireCard active, got ${step31Check.dedupDbg?.overlapCount}`);

    console.log('[step2-smoke] 4.10. All Step 3.1 Overlay Cleanup checks PASS:', JSON.stringify({
      noHover: { arcs: step31Check.noHoverDbg.fireArcsDrawn, threats: step31Check.noHoverDbg.threatLinesDrawn, overlaps: step31Check.noHoverDbg.overlapCount, depthTest: step31Check.noHoverDbg.stepGridDepthTest, polyOffset: step31Check.noHoverDbg.stepGridPolygonOffset },
      enemyHover: { arcs: step31Check.enemyHoverDbg.fireArcsDrawn, cardSide: step31Check.enemyHoverDbg.hoverCardSide, plates: step31Check.enemyHoverDbg.platesDrawn, overlaps: step31Check.enemyHoverDbg.overlapCount },
      moveHover: { arcs: step31Check.moveHoverDbg.fireArcsDrawn, overlaps: step31Check.moveHoverDbg.overlapCount },
      dedup: { contactReveals: step31Check.dedupDbg.contactRevealCount, overlaps: step31Check.dedupDbg.overlapCount }
    }));

    // 4.11. Verify Step 3.2:
    //   - Symmetric field-dressing medkit limit in state (charge consumption & strict block at 0 for both player & enemy + inspector badge)
    //   - Expanded 3D zoom-out ceiling (MAX_TACTICAL_DIST ~90 > old 74), simultaneous dual-flank view in Bakhmut,
    //     dynamic corner clamp with zero grey void outside terrain skirt, SE corner unit unclipped,
    //     exact 3D raycast accuracy on 4 spread tiles, and Step 3.1 AABB/depthTest preserved at max zoom-out!
    const step32Check = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r = loop.renderer;
      const r3d = r?.renderer3d;
      const cam = r3d?.camera;
      const { UnitManager, previewIdleRecovery } = await import('/src/core/units.js');
      const { GAME_CONSTANTS } = await import('/src/core/config.js');
      const { MAX_TACTICAL_DIST, TILE_WORLD_SIZE } = await import('/src/view/engine3d/math3d.js');
      const wait3 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res))));

      // A. Symmetric field dressing medkit limit on isolated JSON-cloned state
      const clone = JSON.parse(JSON.stringify(s));
      const pInf = clone.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
      const eInf = clone.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
      for (const u of clone.units) {
        if (!u.alive) continue;
        if (u.uid !== pInf?.uid && u.uid !== eInf?.uid) {
          u.x = u.team === 'enemy' ? 0 : clone.width - 1;
          u.y = u.team === 'enemy' ? 0 : clone.height - 1;
        }
      }
      const expectedCharges = GAME_CONSTANTS.IDLE_FIELD_DRESSING_CHARGES ?? 1;
      let playerInitial = -1;
      let playerAfterSpend = -1;
      let playerExhaustedBlocked = false;
      let playerExhaustedReason = null;
      let playerExhaustedHpStayed = false;
      let enemyInitial = -1;
      let enemyExhaustedBlocked = false;
      let enemyExhaustedHpStayed = false;

      if (pInf && eInf) {
        clone.grid[8][4].type = 'building';
        clone.grid[2][4].type = 'building';
        pInf.x = 4; pInf.y = 8; pInf.maxHp = 80; pInf.hp = 40; pInf.inSupply = true; pInf.suppressed = false; pInf.status = 'combat_ready';
        eInf.x = 4; eInf.y = 2; eInf.maxHp = 80; eInf.hp = 40; eInf.inSupply = true; eInf.suppressed = false; eInf.status = 'combat_ready';
        playerInitial = pInf.fieldDressingsLeft;
        enemyInitial = eInf.fieldDressingsLeft;

        for (let k = 0; k < expectedCharges; k++) {
          pInf.hp = 40;
          pInf.acted = false; pInf.moved = false; pInf.attacked = false; pInf.didActionThisTurn = false; pInf.overwatchUsedThisTurn = false;
          UnitManager.endTeamTurn(clone, 'player');
        }
        playerAfterSpend = pInf.fieldDressingsLeft;
        pInf.hp = 40;
        pInf.acted = false; pInf.moved = false; pInf.attacked = false; pInf.didActionThisTurn = false; pInf.overwatchUsedThisTurn = false;
        const pExPrev = previewIdleRecovery(pInf, clone);
        playerExhaustedBlocked = !pExPrev.eligible;
        playerExhaustedReason = pExPrev.reason;
        UnitManager.endTeamTurn(clone, 'player');
        playerExhaustedHpStayed = pInf.hp === 40 && pInf.fieldDressingsLeft === 0;

        for (let k = 0; k < expectedCharges; k++) {
          eInf.hp = 40;
          eInf.acted = false; eInf.moved = false; eInf.attacked = false; eInf.didActionThisTurn = false; eInf.overwatchUsedThisTurn = false;
          UnitManager.endTeamTurn(clone, 'enemy');
        }
        eInf.hp = 40;
        eInf.acted = false; eInf.moved = false; eInf.attacked = false; eInf.didActionThisTurn = false; eInf.overwatchUsedThisTurn = false;
        const eExPrev = previewIdleRecovery(eInf, clone);
        enemyExhaustedBlocked = !eExPrev.eligible && eExPrev.reason === 'no_medkits';
        UnitManager.endTeamTurn(clone, 'enemy');
        enemyExhaustedHpStayed = eInf.hp === 40 && eInf.fieldDressingsLeft === 0;
      }

      // Live inspector medkit badge check
      const liveInf = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
      let medkitTagText = '';
      if (liveInf) {
        loop.selectUnitById(liveInf.uid, { noCamera: true });
        loop.ui.updateHud(s, loop.uiState);
        medkitTagText = document.getElementById('insp-medkits-tag')?.textContent || '';
      }

      // B. Expanded zoom-out ceiling, dual-flank visibility, dynamic clamp, zero grey void, SE unclipped & exact raycast!
      const cvW = r3d?.viewW || 866;
      const cvH = r3d?.viewH || 676;
      const savedCam = cam ? { x: cam.goalX, z: cam.goalZ, dist: cam.goalDistance, userDist: cam.userCameraDistance, yaw: cam.goalYaw } : null;
      let zoomedOutDist = 0;
      let bothFlanksVisible = false;
      let seUnitVisibleAtMaxZoom = false;
      let seUnitScreenMaxZoom = null;
      let panClampedCenterOk = false;
      let allFourCornersOnTerrainSkirt = false;
      let raycastAllExact = false;
      let raycastResults = [];
      let maxZoomOverlaps = -1;
      let maxZoomDepthTest = false;
      let maxZoomLuma = { avgLuma: 0, nonBlackPct: 0 };

      if (cam && r3d) {
        cam.goalYaw = 0;
        cam.setUserCameraDistance(23.6);
        for (let z = 0; z < 20; z++) {
          r.zoomBy(0.87);
        }
        zoomedOutDist = Number(cam.goalDistance.toFixed(2));
        cam.snapToGoal(cvW, cvH);
        await wait3();

        // Check both west & east flanks simultaneously inside viewport
        const westSp = r3d.projectTileToScreen(s, 1, Math.floor(s.height * 0.5), 0.25);
        const eastSp = r3d.projectTileToScreen(s, s.width - 2, Math.floor(s.height * 0.5), 0.25);
        bothFlanksVisible = Boolean(
          westSp?.visible && eastSp?.visible &&
          westSp.x >= 20 && westSp.x <= cvW - 20 &&
          eastSp.x >= 20 && eastSp.x <= cvW - 20 &&
          westSp.y >= 20 && westSp.y <= cvH - 20 &&
          eastSp.y >= 20 && eastSp.y <= cvH - 20
        );

        // Check extreme SE corner tile (W-2, H-2) unclipped at max zoom-out
        const seSp = r3d.projectTileToScreen(s, s.width - 2, s.height - 2, 0.25);
        seUnitScreenMaxZoom = seSp ? { x: Math.round(seSp.x), y: Math.round(seSp.y), cvW, cvH } : null;
        seUnitVisibleAtMaxZoom = Boolean(seSp?.visible && seSp.x >= 44 && seSp.x <= cvW - 44 && seSp.y >= 48 && seSp.y <= cvH - 58);

        // Attempt aggressive panning toward extreme SE & NW corners -> clamp must hold center & zero grey void outside terrain skirt (pad=168)!
        cam.panScreenDelta(4000, 4000, s.width, s.height);
        cam.snapToGoal(cvW, cvH);
        const seClampOk = Math.abs(cam.goalX - s.width * TILE_WORLD_SIZE * 0.5) <= 2.5 && Math.abs(cam.goalZ - s.height * TILE_WORLD_SIZE * 0.5) <= 2.5;
        cam.panScreenDelta(-4000, -4000, s.width, s.height);
        cam.snapToGoal(cvW, cvH);
        const nwClampOk = Math.abs(cam.goalX - s.width * TILE_WORLD_SIZE * 0.5) <= 2.5 && Math.abs(cam.goalZ - s.height * TILE_WORLD_SIZE * 0.5) <= 2.5;
        panClampedCenterOk = seClampOk && nwClampOk;

        const worldW = s.width * TILE_WORLD_SIZE;
        const worldH = s.height * TILE_WORLD_SIZE;
        const skirtPad = 165;
        const cornerPts = [[8, 8], [cvW - 8, 8], [8, cvH - 8], [cvW - 8, cvH - 8]];
        allFourCornersOnTerrainSkirt = cornerPts.every(([sx, sy]) => {
          const ray = cam.screenToRay(sx, sy, cvW, cvH);
          if (!ray || ray.dir[1] >= -0.02) return false;
          const tHit = (-0.35 - ray.origin[1]) / ray.dir[1];
          if (tHit <= 0) return false;
          const hx = ray.origin[0] + ray.dir[0] * tHit;
          const hz = ray.origin[2] + ray.dir[2] * tHit;
          return hx >= -skirtPad && hx <= worldW + skirtPad && hz >= -skirtPad && hz <= worldH + skirtPad;
        });

        // Exact 3D raycast accuracy on 4 spread tiles at max zoom-out
        const probeTiles = [
          { x: Math.floor(s.width * 0.5), y: Math.floor(s.height * 0.5) },
          { x: 2, y: Math.floor(s.height * 0.5) },
          { x: s.width - 3, y: Math.floor(s.height * 0.5) },
          { x: s.width - 2, y: s.height - 2 }
        ];
        raycastResults = probeTiles.map((pt) => {
          const sp = r3d.projectTileToScreen(s, pt.x, pt.y, 0);
          const hit = sp ? r3d.screenToMapTile(s, sp.x, sp.y, { terrainOnly: true }) : null;
          return { expected: pt, hit, ok: Boolean(hit && hit.x === pt.x && hit.y === pt.y) };
        });
        raycastAllExact = raycastResults.every((item) => item.ok);

        await wait3();
        const maxDbg = window.__gzDebugOverlay || {};
        maxZoomOverlaps = maxDbg.overlapCount ?? -1;
        maxZoomDepthTest = Boolean(maxDbg.stepGridDepthTest);

        // Verify WebGL frame is crisp & non-black at max zoom-out
        const c3d = document.getElementById('game-canvas-3d');
        if (c3d && c3d.width > 0 && c3d.height > 0) {
          const tmp = document.createElement('canvas');
          tmp.width = 64; tmp.height = 36;
          const c2 = tmp.getContext('2d');
          c2.drawImage(c3d, 0, 0, 64, 36);
          const data = c2.getImageData(0, 0, 64, 36).data;
          let sum = 0; let nb = 0;
          for (let i = 0; i < data.length; i += 4) {
            const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            sum += lum;
            if (lum > 8) nb++;
          }
          maxZoomLuma = { avgLuma: Number((sum / (64 * 36)).toFixed(1)), nonBlackPct: Number(((nb / (64 * 36)) * 100).toFixed(1)) };
        }

        // Restore camera to normal tactical distance
        if (savedCam) {
          cam.goalYaw = savedCam.yaw;
          cam.userCameraDistance = savedCam.userDist;
          cam.goalDistance = savedCam.dist;
          cam.goalX = savedCam.x;
          cam.goalZ = savedCam.z;
          cam.snapToGoal(cvW, cvH);
        }
      }

      return {
        expectedCharges,
        playerInitial,
        playerAfterSpend,
        playerExhaustedBlocked,
        playerExhaustedReason,
        playerExhaustedHpStayed,
        enemyInitial,
        enemyExhaustedBlocked,
        enemyExhaustedHpStayed,
        medkitTagText,
        maxTacticalDist: MAX_TACTICAL_DIST,
        zoomedOutDist,
        bothFlanksVisible,
        seUnitVisibleAtMaxZoom,
        seUnitScreenMaxZoom,
        panClampedCenterOk,
        allFourCornersOnTerrainSkirt,
        raycastAllExact,
        raycastResults,
        maxZoomOverlaps,
        maxZoomDepthTest,
        maxZoomLuma
      };
    });

    assert.equal(step32Check.playerInitial, step32Check.expectedCharges, `Expected player inf initial fieldDressingsLeft=${step32Check.expectedCharges}, got ${step32Check.playerInitial}`);
    assert.equal(step32Check.enemyInitial, step32Check.expectedCharges, `Expected symmetric enemy inf initial fieldDressingsLeft=${step32Check.expectedCharges}, got ${step32Check.enemyInitial}`);
    assert.equal(step32Check.playerAfterSpend, 0, `Expected player fieldDressingsLeft=0 after exhausting charges, got ${step32Check.playerAfterSpend}`);
    assert.ok(step32Check.playerExhaustedBlocked && step32Check.playerExhaustedReason === 'no_medkits', `Expected previewIdleRecovery blocked with no_medkits, got ${step32Check.playerExhaustedReason}`);
    assert.ok(step32Check.playerExhaustedHpStayed, 'Player infantry MUST NOT heal after medkits reach 0');
    assert.ok(step32Check.enemyExhaustedBlocked && step32Check.enemyExhaustedHpStayed, 'Enemy infantry MUST symmetrically stop healing after medkits reach 0');
    assert.ok(step32Check.medkitTagText.includes('Аптечки:'), `Expected inspector medkit badge Аптечки:, got "${step32Check.medkitTagText}"`);

    assert.ok(step32Check.maxTacticalDist >= 88 && step32Check.maxTacticalDist <= 95, `Expected expanded MAX_TACTICAL_DIST in [88..95], got ${step32Check.maxTacticalDist}`);
    assert.ok(step32Check.zoomedOutDist > 78 && Math.abs(step32Check.zoomedOutDist - step32Check.maxTacticalDist) < 0.2, `Expected zoom-out to reach ${step32Check.maxTacticalDist}, got ${step32Check.zoomedOutDist}`);
    assert.ok(step32Check.bothFlanksVisible, 'Expected both west & east Bakhmut flanks simultaneously visible at max zoom-out');
    assert.ok(step32Check.seUnitVisibleAtMaxZoom, `SE corner unit must stay unclipped at max zoom-out: ${JSON.stringify(step32Check.seUnitScreenMaxZoom)}`);
    assert.ok(step32Check.panClampedCenterOk, 'Panning toward corners at max zoom-out must stay clamped near battlefield center');
    assert.ok(step32Check.allFourCornersOnTerrainSkirt, 'All 4 viewport corners at max zoom-out must land on terrain skirt (zero grey backdrop void)');
    assert.ok(step32Check.raycastAllExact, `Exact 3D raycast failed at max zoom-out: ${JSON.stringify(step32Check.raycastResults)}`);
    assert.equal(step32Check.maxZoomOverlaps, 0, `Expected 0 AABB plate overlaps at max zoom-out, got ${step32Check.maxZoomOverlaps}`);
    assert.equal(step32Check.maxZoomDepthTest, true, 'Expected depthTest active for step grid at max zoom-out');
    assert.ok(step32Check.maxZoomLuma.avgLuma > 15 && step32Check.maxZoomLuma.nonBlackPct > 55, `WebGL black/washed frame at max zoom-out: ${JSON.stringify(step32Check.maxZoomLuma)}`);
    console.log('[step2-smoke] 4.11. All Step 3.2 Medkit Limit & Expanded Zoom-Out Camera checks PASS:', JSON.stringify({
      medkits: { init: step32Check.playerInitial, after: step32Check.playerAfterSpend, reason: step32Check.playerExhaustedReason, symEnemyBlock: step32Check.enemyExhaustedBlocked, tag: step32Check.medkitTagText },
      camera: { maxDist: step32Check.maxTacticalDist, reached: step32Check.zoomedOutDist, bothFlanks: step32Check.bothFlanksVisible, seOk: step32Check.seUnitVisibleAtMaxZoom, clampOk: step32Check.panClampedCenterOk, skirtOk: step32Check.allFourCornersOnTerrainSkirt, raycastExact: step32Check.raycastAllExact, luma: step32Check.maxZoomLuma }
    }));

    // 4.12. Verify Step 4 Combat Polish:
    //   - buildingXrayCount === 0 at turn start & on Recon Drone selection; solid recon grid fill disabled (perimeter only)
    //   - player zoom (distance >= 85) preserved across Tab switching AND full enemy turn cycle (|distAfter - distBefore| <= 1.0)
    //   - FPV killcam trajectory clearance over 3D building roofs, ground clearance >= 1.2 (incl. EW jam), safe target standoff
    //   - radio FPV in EW zone: fixed top EW banner outside AABB obstacles, maxUnitPlateOffsetPx <= 52, overlapCount === 0
    //   - red pre-click impassable hover cut-off outline rendered with depthTest: true
    //   - dead-end 1-AP unit auto-skipped from Tab & Round 2, while actionable 1-AP unit stays in Round 2 Cleanup
    //   - turn-start autofocus is NOT on Recon Drone (`rec`/`uav`)
    //   - ready left-panel HQ button gets `.hq-ready` + `.hq-hotkey-badge` and arming it NEVER moves camera!
    const step412Check = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const r = loop.renderer;
      const r3d = r?.renderer3d;
      const cam = r3d?.camera;
      const { computeFpvFlightPose, computeFpvRoofEnvelopeY, tileToWorld3D, FPV_MIN_GROUND_CLEARANCE } = await import('/src/view/engine3d/math3d.js');
      const { hasMeaningfulActions, isCleanupReady, pickFirstTurnSquad } = await import('/src/ui/tacticalDirector.js');
      const { MapEngine } = await import('/src/core/map.js');
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));

      // Start fresh Bakhmut turn-1 state to inspect true turn-start autofocus & monolithic buildings
      loop.startMatch({ scenarioId: 'bakhmut', defensePreset: 'ew_fortress', skipFlyover: true, skipOpsBrief: true, skipSeamless: true });
      await wait4();
      const s = loop.state;

      // A. Turn-start autofocus must NOT be on Recon Drone (`rec`/`uav`) + buildingXrayCount === 0!
      const startSel = s.units.find((u) => u.uid === s.selectedUnitId) || null;
      const turnStartTypeId = startSel?.typeId || null;
      const pickedFirst = pickFirstTurnSquad(s);
      s.hoverTile = null;
      loop._updateHoverContext();
      await wait4();
      const startOverlayDbg = { ...(window.__gzDebugOverlay || {}) };

      // B. Select Recon Drone (with full active flight + recon radius in free mode) ->
      //    buildingXrayCount === 0, solid city grid disabled (0 interior quads), clean outer perimeter edges > 12!
      loop._tactState.mode = 'free';
      loop.uiState.conveyorMode = 'free';
      const recDrone = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'rec' || u.typeId === 'uav'));
      let reconOverlayDbg = null;
      if (recDrone) {
        loop.selectUnitById(recDrone.uid, { noCamera: true });
        s.hoverTile = null;
        loop._updateHoverContext();
        await wait4();
        reconOverlayDbg = { ...(window.__gzDebugOverlay || {}) };
      }

      // C. Impassable tile hover -> red ground-level cut-off outline (`blockedHoverOutlineDrawn === true`)
      const groundInf = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
      let blockedHoverDbg = null;
      if (groundInf) {
        loop.selectUnitById(groundInf.uid, { noCamera: true });
        let blkCoord = null;
        for (let gy = 0; gy < s.height && !blkCoord; gy++) {
          for (let gx = 0; gx < s.width && !blkCoord; gx++) {
            const tl = s.grid[gy]?.[gx];
            if (tl && (tl.type === 'urban_block' || tl.type === 'water') && s.fog.player[gy]?.[gx] !== 1) {
              blkCoord = { x: gx, y: gy };
            }
          }
        }
        if (!blkCoord) {
          const bx = Math.min(s.width - 1, groundInf.x + 1);
          const by = groundInf.y;
          s.grid[by][bx].type = 'urban_block';
          s.fog.player[by][bx] = 0;
          blkCoord = { x: bx, y: by };
        }
        s.hoverTile = blkCoord;
        loop._updateHoverContext();
        await wait4();
        blockedHoverDbg = { ...(window.__gzDebugOverlay || {}), hasHoverBlockedState: Boolean(loop.uiState.hoverBlockedTile) };
        s.hoverTile = null;
        loop._updateHoverContext();
      }

      // D. Player zoom preservation (distance >= 85) across Tab switching AND full enemy turn cycle!
      const cvW = r3d?.viewW || 866;
      const cvH = r3d?.viewH || 676;
      let distBefore = 0;
      let distAfterTab = 0;
      let distAfterEnemyTurn = 0;
      let turnAfterEnemy = s.turn;
      let turn2StartTypeId = null;
      if (cam) {
        cam.setUserCameraDistance(88.0);
        cam.snapToGoal(cvW, cvH);
        await wait4();
        distBefore = Number(cam.distance.toFixed(2));

        // Tab switch 3 times
        loop.cycleActiveUnit();
        await wait4();
        loop.cycleActiveUnit();
        await wait4();
        cam.snapToGoal(cvW, cvH);
        distAfterTab = Number(cam.distance.toFixed(2));

        // Complete full enemy turn and return to player turn
        const prevFast = window.__gzFastAutoBattle;
        window.__gzFastAutoBattle = true;
        await loop.endPlayerTurn();
        window.__gzFastAutoBattle = prevFast;
        await wait4();
        cam.snapToGoal(cvW, cvH);
        distAfterEnemyTurn = Number(cam.distance.toFixed(2));
        turnAfterEnemy = loop.state.turn;
        const turn2Sel = loop.state.units.find((u) => u.uid === loop.state.selectedUnitId) || null;
        turn2StartTypeId = turn2Sel?.typeId || null;
      }
      const turn2ReconAlive = Boolean(loop.state.units.some((u) => u.alive && u.team === 'player' && (u.typeId === 'rec' || u.typeId === 'uav') && (u.ap || 0) >= 1 && !loop._isSkippingReconDrone(loop.state, u)));

      // E. FPV killcam clearance over 3D building roofs, EW jam ground floor >= 1.2, and safe standoff!
      const bldgs = r3d?._buildings || [];
      let sampleBldg = bldgs[0] || { gx: 6, gy: 5, wx: 13, wy: 0, wz: 11, fullHeight: 3.2 };
      for (let i = 0; i < bldgs.length; i++) {
        if ((bldgs[i]?.fullHeight || 0) > (sampleBldg.fullHeight || 0)) sampleBldg = bldgs[i];
      }
      const fromGx = Math.max(1, sampleBldg.gx - 3);
      const fromGy = sampleBldg.gy;
      const toGx = Math.min(loop.state.width - 2, sampleBldg.gx + 3);
      const toGy = sampleBldg.gy;
      const [sx0, sy0, sz0] = tileToWorld3D(fromGx, fromGy, 0);
      const [tx0, ty0, tz0] = tileToWorld3D(toGx, toGy, 0);
      const dx = tx0 - sx0;
      const dz = tz0 - sz0;
      const dLen = Math.hypot(dx, dz) || 1;
      const dirX = dx / dLen;
      const dirZ = dz / dLen;
      const rightX = -dirZ;
      const rightZ = dirX;
      const corridorRoof = Math.max(sampleBldg.wy + sampleBldg.fullHeight, computeFpvRoofEnvelopeY(bldgs, sampleBldg.wx, sampleBldg.wz, null, 1.52));
      const startY = Math.max(sy0 + 4.0, ty0 + 4.0, corridorRoof + 1.85);
      const impactPtVeh = [tx0, ty0 + 0.62, tz0];

      const evalFpvSweep = (jammed, isVehicle) => {
        let minGroundClr = Infinity;
        let minRoofMargin = Infinity;
        let roofClips = 0;
        let minTargetDist = Infinity;
        for (let k = 0; k <= 24; k++) {
          const fp = k / 24;
          const p = computeFpvFlightPose({
            fp,
            startX: sx0,
            startY,
            startZ: sz0,
            impactPt: impactPtVeh,
            dirX,
            dirZ,
            rightX,
            rightZ,
            ty0,
            groundY: ty0,
            buildings: bldgs,
            targetTile: { x: toGx, y: toGy },
            isVehicleTarget: isVehicle,
            jammed
          });
          const gClr = p.pos[1] - ty0;
          if (gClr < minGroundClr) minGroundClr = gClr;
          if (Number.isFinite(p.localRoofY)) {
            const rMargin = p.pos[1] - p.localRoofY;
            if (rMargin < minRoofMargin) minRoofMargin = rMargin;
            if (rMargin <= 0) roofClips++;
          }
          if (p.distToTarget < minTargetDist) minTargetDist = p.distToTarget;
        }
        return {
          minGroundClr: Number(minGroundClr.toFixed(3)),
          minRoofMargin: Number.isFinite(minRoofMargin) ? Number(minRoofMargin.toFixed(3)) : 99,
          roofClips,
          minTargetDist: Number(minTargetDist.toFixed(3))
        };
      };
      const fpvClearanceVehicle = evalFpvSweep(false, true);
      const fpvClearanceJammed = evalFpvSweep(true, true);
      const fpvClearanceInfantry = evalFpvSweep(false, false);

      // F. Radio FPV in EW zone: fixed top EW banner outside AABB obstacles, maxUnitPlateOffsetPx <= 52, overlapCount === 0!
      const curS = loop.state;
      loop._tactState.mode = 'free';
      loop.uiState.conveyorMode = 'free';
      if (cam) {
        cam.setUserCameraDistance(28.0);
        cam.snapToGoal(cvW, cvH);
      }
      const radioFpv = curS.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv');
      const ewZone = (curS.ewZones || []).find((z) => z && z.active && z.team !== 'player');
      let ewPlateDbg = null;
      if (radioFpv && ewZone) {
        curS.fog.player[ewZone.y][ewZone.x] = 0;
        const enemiesInView = curS.units.filter((u) => u.alive && u.team !== 'player').slice(0, 3);
        for (const en of enemiesInView) {
          en.spotted = true;
          curS.fog.player[en.y][en.x] = 0;
        }
        loop.selectUnitById(radioFpv.uid, { noCamera: true });
        curS.hoverTile = { x: ewZone.x, y: ewZone.y };
        loop._updateHoverContext();
        await wait4();
        ewPlateDbg = { ...(window.__gzDebugOverlay || {}) };
        curS.hoverTile = null;
        loop._updateHoverContext();
      }

      // G. Dead-end 1-AP unit auto-skipped from Tab & Round 2, while actionable 1-AP unit stays in Round 2 Cleanup!
      const mobileAllies = curS.units.filter((u) => u.alive && u.team === 'player' && u.typeId !== 'hq_bunker' && u.typeId !== 'supply_truck');
      let deadEndAutoSkipped = false;
      let deadEndMeaningful = true;
      let actionable1ApMeaningful = false;
      let actionable1ApInRound2 = false;
      let tabVisitedDeadEnd = true;
      let tabReachedActionable1Ap = false;

      if (mobileAllies.length >= 2) {
        // Exhaust all other units so Round 1 is empty and only our 2 test units have 1 AP left!
        const deadU = curS.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'atg')) || mobileAllies[0];
        const actU = curS.units.find((u) => u.alive && u.team === 'player' && u.uid !== deadU.uid && (u.typeId === 'inf' || u.typeId === 'ass')) || mobileAllies[1];
        for (const u of mobileAllies) {
          if (u.uid !== deadU.uid && u.uid !== actU.uid) {
            u.ap = 0;
            u.acted = true;
          }
        }
        // Surround deadU with impassable urban_blocks so 1 AP has 0 reachable tiles, 0 fire targets, 0 skills!
        deadU.ap = 1;
        deadU.acted = true;
        deadU.attacked = true;
        deadU.moved = true;
        deadU.smokeCharges = 0;
        deadU.fieldDressingsLeft = 0;
        for (const [dxN, dyN] of [[0, -1], [1, 0], [-1, 0], [0, 1]]) {
          const nx = deadU.x + dxN;
          const ny = deadU.y + dyN;
          if (nx >= 0 && ny >= 0 && nx < curS.width && ny < curS.height) {
            if (!curS.units.some((u) => u.alive && u.x === nx && u.y === ny)) {
              curS.grid[ny][nx].type = 'urban_block';
            }
          }
        }
        // Give actU 1 AP on open road/grass so it has >= 1 real reachable step (or smoke)!
        actU.ap = 1;
        actU.acted = true;
        actU.attacked = true;
        actU.moved = false;
        for (const [dxN, dyN] of [[0, -1], [1, 0], [-1, 0], [0, 1]]) {
          const nx = actU.x + dxN;
          const ny = actU.y + dyN;
          if (nx >= 0 && ny >= 0 && nx < curS.width && ny < curS.height) {
            if (!curS.units.some((u) => u.alive && u.x === nx && u.y === ny)) {
              curS.grid[ny][nx].type = 'road';
              break;
            }
          }
        }
        loop._heldUnitIdsThisTurn.clear();
        loop._tabVisitedThisTurn.clear();
        const deadMoves = MapEngine.getReachableTiles(curS, deadU) || [];
        const actMoves = MapEngine.getReachableTiles(curS, actU) || [];
        deadEndMeaningful = hasMeaningfulActions(curS, deadU, { ...loop.uiState, tactState: loop._tactState });
        actionable1ApMeaningful = hasMeaningfulActions(curS, actU, { ...loop.uiState, tactState: loop._tactState });
        const round2List = loop._getCleanupPlayerSquads(curS);
        deadEndAutoSkipped = !round2List.some((u) => u.uid === deadU.uid) && loop._heldUnitIdsThisTurn.has(deadU.uid);
        actionable1ApInRound2 = round2List.some((u) => u.uid === actU.uid) && isCleanupReady(actU, curS, { ...loop.uiState, heldUnitIds: loop._heldUnitIdsThisTurn, tactState: loop._tactState });

        curS.selectedUnitId = null;
        loop.cycleActiveUnit();
        const firstTabUid = curS.selectedUnitId;
        loop.cycleActiveUnit();
        const secondTabUid = curS.selectedUnitId;
        tabVisitedDeadEnd = firstTabUid === deadU.uid || secondTabUid === deadU.uid;
        tabReachedActionable1Ap = firstTabUid === actU.uid || secondTabUid === actU.uid;
        void deadMoves;
        void actMoves;
      }

      // H. Ready left-panel HQ button gets `.hq-ready` + `.hq-hotkey-badge`, and clicking it NEVER moves camera!
      curS.hqSupport.player.hq_satellite = { charges: 2, cooldownLeft: 0 };
      if (curS.hommHq?.player) {
        curS.hommHq.player.supplyPoints = Math.max(curS.hommHq.player.supplyPoints || 0, 120);
        curS.hommHq.player.ordersLeft = 1;
      }
      curS.activeActionMode = 'normal';
      loop.ui.updateHud(curS, loop.uiState);
      await wait4();
      const satBtn = document.getElementById('hq-btn-hq_satellite');
      const hqReadyClass = Boolean(satBtn?.classList.contains('hq-ready'));
      const hqHotkeyBadge = satBtn?.querySelector('.hq-hotkey-badge')?.textContent?.trim() || '';
      const camBeforeHq = cam ? { x: cam.goalX, z: cam.goalZ, dist: cam.goalDistance } : null;
      satBtn?.click();
      await wait4();
      const camAfterHq = cam ? { x: cam.goalX, z: cam.goalZ, dist: cam.goalDistance } : null;
      const hqArmedAfterClick = curS.activeActionMode === 'hq_satellite';
      const hqCamDelta = camBeforeHq && camAfterHq
        ? Number((Math.abs(camAfterHq.x - camBeforeHq.x) + Math.abs(camAfterHq.z - camBeforeHq.z) + Math.abs(camAfterHq.dist - camBeforeHq.dist)).toFixed(4))
        : 0;
      loop.cancelActionMode();
      // Cleanly dismiss any turn-summary modal & restore camera/conveyor before Step 5 Auto-Battle
      document.getElementById('turn-summary')?.classList.add('hidden');
      if (cam) cam.userCameraDistance = null;
      loop._tactState.mode = 'strict';
      loop.uiState.conveyorMode = 'strict';

      return {
        turnStartTypeId,
        pickedFirstTypeId: pickedFirst?.typeId || null,
        turn2StartTypeId,
        turn2ReconAlive,
        startBuildingXray: startOverlayDbg.buildingXrayCount,
        reconBuildingXray: reconOverlayDbg?.buildingXrayCount,
        reconSolidGridTilesDrawn: reconOverlayDbg?.reconSolidGridTilesDrawn,
        reconPerimeterEdgesDrawn: reconOverlayDbg?.reconPerimeterEdgesDrawn,
        blockedHoverOutlineDrawn: blockedHoverDbg?.blockedHoverOutlineDrawn,
        hasHoverBlockedState: blockedHoverDbg?.hasHoverBlockedState,
        distBefore,
        distAfterTab,
        distAfterEnemyTurn,
        turnAfterEnemy,
        fpvMinGroundThreshold: FPV_MIN_GROUND_CLEARANCE,
        fpvClearanceVehicle,
        fpvClearanceJammed,
        fpvClearanceInfantry,
        ewPlateDbg: ewPlateDbg ? {
          ewBannerVisible: ewPlateDbg.ewBannerVisible,
          ewBannerFixedTop: ewPlateDbg.ewBannerFixedTop,
          ewBannerInAabbObstacles: ewPlateDbg.ewBannerInAabbObstacles,
          ewBannerBelowVictoryPill: ewPlateDbg.ewBannerBelowVictoryPill,
          maxUnitPlateOffsetPx: ewPlateDbg.maxUnitPlateOffsetPx,
          overlapCount: ewPlateDbg.overlapCount
        } : null,
        deadEndMeaningful,
        deadEndAutoSkipped,
        actionable1ApMeaningful,
        actionable1ApInRound2,
        tabVisitedDeadEnd,
        tabReachedActionable1Ap,
        hqReadyClass,
        hqHotkeyBadge,
        hqArmedAfterClick,
        hqCamDelta
      };
    });

    assert.equal(step412Check.startBuildingXray, 0, `Expected buildingXrayCount===0 at turn start, got ${step412Check.startBuildingXray}`);
    assert.equal(step412Check.reconBuildingXray, 0, `Expected buildingXrayCount===0 on Recon Drone select, got ${step412Check.reconBuildingXray}`);
    assert.equal(step412Check.reconSolidGridTilesDrawn, 0, `Expected 0 solid interior recon grid tiles, got ${step412Check.reconSolidGridTilesDrawn}`);
    assert.ok(step412Check.reconPerimeterEdgesDrawn > 12, `Expected clean recon perimeter contour edges > 12, got ${step412Check.reconPerimeterEdgesDrawn}`);
    assert.equal(step412Check.blockedHoverOutlineDrawn, true, 'Expected red ground-level blocked cut-off outline on impassable hover');
    assert.equal(step412Check.hasHoverBlockedState, true, 'Expected hoverBlockedTile state populated on impassable hover');

    assert.ok(step412Check.distBefore >= 85, `Expected user zoom >= 85 before test, got ${step412Check.distBefore}`);
    assert.ok(Math.abs(step412Check.distAfterTab - step412Check.distBefore) <= 1.0, `Zoom drifted after Tab: before=${step412Check.distBefore}, after=${step412Check.distAfterTab}`);
    assert.ok(step412Check.turnAfterEnemy >= 2, `Expected turn to advance after enemy turn, got ${step412Check.turnAfterEnemy}`);
    assert.ok(Math.abs(step412Check.distAfterEnemyTurn - step412Check.distBefore) <= 1.0, `Zoom drifted after enemy turn: before=${step412Check.distBefore}, after=${step412Check.distAfterEnemyTurn}`);

    assert.equal(step412Check.fpvClearanceVehicle.roofClips, 0, `FPV vehicle dive clipped roofs: ${JSON.stringify(step412Check.fpvClearanceVehicle)}`);
    assert.ok(step412Check.fpvClearanceVehicle.minGroundClr >= 1.2, `FPV vehicle ground clearance < 1.2: ${JSON.stringify(step412Check.fpvClearanceVehicle)}`);
    assert.ok(step412Check.fpvClearanceVehicle.minTargetDist >= 1.5, `FPV vehicle clipped into hull: ${JSON.stringify(step412Check.fpvClearanceVehicle)}`);
    assert.equal(step412Check.fpvClearanceJammed.roofClips, 0, `FPV EW-jammed dive clipped roofs: ${JSON.stringify(step412Check.fpvClearanceJammed)}`);
    assert.ok(step412Check.fpvClearanceJammed.minGroundClr >= 1.2, `FPV EW-jammed ground clearance < 1.2: ${JSON.stringify(step412Check.fpvClearanceJammed)}`);
    assert.ok(step412Check.fpvClearanceInfantry.minTargetDist >= 1.9, `FPV infantry dive clipped inside soldier meshes: ${JSON.stringify(step412Check.fpvClearanceInfantry)}`);

    assert.ok(step412Check.ewPlateDbg, 'Expected EW plate check result');
    assert.equal(step412Check.ewPlateDbg.ewBannerVisible, true, 'Expected fixed top EW banner visible for radio FPV in EW zone');
    assert.equal(step412Check.ewPlateDbg.ewBannerFixedTop, true, 'Expected EW banner fixed at top band');
    assert.equal(step412Check.ewPlateDbg.ewBannerInAabbObstacles, false, 'EW banner MUST NOT be an AABB obstacle pushing unit plates');
    assert.equal(step412Check.ewPlateDbg.ewBannerBelowVictoryPill, true, 'EW banner must sit cleanly below #victory-progress-pill');
    assert.ok(step412Check.ewPlateDbg.maxUnitPlateOffsetPx <= 52, `Unit plate offset exceeded 52px: ${step412Check.ewPlateDbg.maxUnitPlateOffsetPx}`);
    assert.equal(step412Check.ewPlateDbg.overlapCount, 0, `Expected 0 AABB overlaps with radio FPV in EW zone, got ${step412Check.ewPlateDbg.overlapCount}`);

    assert.equal(step412Check.deadEndMeaningful, false, 'Dead-end 1-AP unit must have hasMeaningfulActions === false');
    assert.equal(step412Check.deadEndAutoSkipped, true, 'Dead-end 1-AP unit must be auto-closed and excluded from Round 2 without pressing Q');
    assert.equal(step412Check.tabVisitedDeadEnd, false, 'Tab cycle must skip dead-end 1-AP unit');
    assert.equal(step412Check.actionable1ApMeaningful, true, 'Actionable 1-AP unit must have hasMeaningfulActions === true');
    assert.equal(step412Check.actionable1ApInRound2, true, 'Actionable 1-AP unit must remain in Round 2 Cleanup');
    assert.equal(step412Check.tabReachedActionable1Ap, true, 'Tab cycle must reach actionable 1-AP unit in Round 2');

    assert.equal(step412Check.turnStartTypeId, 'rec', `Step 6.3: Turn 1 autofocus must open on Recon Drone (rec), got ${step412Check.turnStartTypeId}`);
    assert.equal(step412Check.pickedFirstTypeId, 'rec', `Step 6.3: pickFirstTurnSquad must open on Recon Drone (rec) when alive, got ${step412Check.pickedFirstTypeId}`);
    if (step412Check.turn2ReconAlive) {
      assert.equal(step412Check.turn2StartTypeId, 'rec', `Step 6.3: Turn 2 autofocus must open on Recon Drone when alive & active, got ${step412Check.turn2StartTypeId}`);
    } else {
      assert.ok(step412Check.turn2StartTypeId, `Expected valid Turn 2 autofocus squad, got ${step412Check.turn2StartTypeId}`);
    }

    assert.equal(step412Check.hqReadyClass, true, 'Ready HQ button must receive .hq-ready class');
    assert.equal(step412Check.hqHotkeyBadge, '1', `Expected HQ Satellite hotkey badge "1", got "${step412Check.hqHotkeyBadge}"`);
    assert.equal(step412Check.hqArmedAfterClick, true, 'Clicking ready HQ button must arm HQ mode');
    assert.ok(step412Check.hqCamDelta <= 0.01, `Clicking left HQ button MUST NOT move camera, got delta=${step412Check.hqCamDelta}`);

    console.log('[step2-smoke] 4.12. All Step 4 Combat Polish checks PASS:', JSON.stringify(step412Check));

    // 5. Run live Auto-Battle in browser on Bakhmut (`elastic_defense`) -> verify reserveTriggered & clean player victory with 0 pageerror!
    await page.selectOption('#select-defense-preset', 'elastic_defense');
    await waitFrames(page, 4);
    await page.evaluate(() => {
      window.__gzFastAutoBattle = true;
      window.__gzLoop.setAutoBattleDoctrine?.('urban_assault');
    });
    await page.click('#btn-autobattle-toggle');
    await page.waitForFunction(() => Boolean(window.__gzLoop.uiState?.autoBattleActive), { timeout: 5000 });

    await page.waitForFunction(
      () => Boolean(window.__gzLoop.state?.over),
      null,
      { timeout: 65000 }
    );

    const victoryStats = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const logItems = Array.from(document.querySelectorAll('#combat-log-list li')).map((li) => li.textContent || '');
      const hasRawBadge = logItems.some((txt) => txt.includes('(badge)') || /\{[a-z_]+\}/i.test(txt));
      const hasMantaTypo = logItems.some((txt) => /МАНТА/i.test(txt));
      return {
        over: s.over,
        winner: s.winner,
        turns: s.turn,
        defensePreset: s.defensePreset,
        reserveTriggered: Boolean(s.reserveTriggered),
        cbSignaturesCreated: s.stats?.cbSignaturesCreated || 0,
        hasRawBadge,
        hasMantaTypo
      };
    });

    assert.equal(victoryStats.over, true, 'Battle did not finish');
    assert.equal(victoryStats.winner, 'player', `Expected player victory in live browser, got ${victoryStats.winner}`);
    assert.equal(victoryStats.reserveTriggered, true, 'Expected enemy mobile reserve to trigger during battle');
    assert.equal(victoryStats.hasRawBadge, false, 'Combat log contained raw (badge) placeholder');
    assert.equal(victoryStats.hasMantaTypo, false, 'Combat log contained МАНТА typo');
    assert.equal(pageErrors.length, 0, `Unexpected pageerrors: ${pageErrors.join(' | ')}`);

    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
    console.log(`[step2-smoke] 5. Live browser victory PASS (${elapsedSec}s):`, JSON.stringify(victoryStats));
    console.log('[step2-smoke] ALL STEP 2 CHECKS PASSED WITH 0 PAGEERRORS!');
  } finally {
    if (browser) {
      await browser.close();
    }
    if (ownServer) {
      await new Promise((resolve) => ownServer.close(resolve));
    }
  }
}

main().catch((err) => {
  console.error('[step2-smoke] FAILED:', err);
  process.exit(1);
});

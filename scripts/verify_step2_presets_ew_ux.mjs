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
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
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

    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 15000 });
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

      // Select infantry, hover a reachable building tile, and verify -70% tooltip + golden ring + chevron + anchor line + dimmed allies
      const inf = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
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

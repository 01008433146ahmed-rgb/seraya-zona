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

    // 3. Verify 4 distinct procedural defense presets via #select-defense-preset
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
        return { preset: s.defensePreset, sig: enemies };
      });
      assert.equal(presetSnapshots[presetId].preset, presetId, `Preset ${presetId} did not activate`);
    }
    const uniquePresetLayouts = new Set(Object.values(presetSnapshots).map((p) => p.sig));
    assert.equal(uniquePresetLayouts.size, 4, `Expected 4 distinct enemy layouts across 4 presets, got ${uniquePresetLayouts.size}`);
    console.log('[step2-smoke] 3. All 4 defense presets produce distinct layouts PASS');

    // 4. Verify EW Dome Hover Telemetry (`85% СРЫВ` vs `100% ПРОБОЙ`), `cbSignatures` diamond, clean infantry/HQ log, and 16+ `СВЯЗЬ ПОТЕРЯНА`
    await page.selectOption('#select-defense-preset', 'ew_fortress');
    await waitFrames(page, 4);

    const telemetryCheck = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      // Reveal enemy EW & an enemy inside its radius-4 dome
      const ew = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId === 'ew');
      ew.spotted = true;
      s.fog.player[ew.y][ew.x] = 0;
      const shieldedEnemy = s.units.find(
        (u) => u.alive && u.team === 'enemy' && u.uid !== ew.uid && Math.abs(u.x - ew.x) + Math.abs(u.y - ew.y) <= 4
      ) || ew;
      shieldedEnemy.spotted = true;
      s.fog.player[shieldedEnemy.y][shieldedEnemy.x] = 0;

      // Hover with radio `fpv` -> expect RED 85% СРЫВ tooltip
      const radioFpv = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv');
      loop.selectUnitById(radioFpv.uid, { noCamera: true });
      s.hoverTile = { x: shieldedEnemy.x, y: shieldedEnemy.y };
      loop._updateHoverContext?.();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      const radioSnap = { ...(loop.renderer?._lastTelemetrySnapshot || {}) };

      // Hover with `fpv_fiber` -> expect GREEN 100% ПРОБОЙ РЭБ tooltip
      const fiberFpv = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      loop.selectUnitById(fiberFpv.uid, { noCamera: true });
      s.hoverTile = { x: shieldedEnemy.x, y: shieldedEnemy.y };
      loop._updateHoverContext?.();
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      const fiberSnap = { ...(loop.renderer?._lastTelemetrySnapshot || {}) };

      // Inject an enemy counter-battery signature in fog and check orange diamond `ЗАСЕЧКА ЗАЛПА`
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
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));
      const cbDiamondsDrawn = loop.renderer?._lastTelemetrySnapshot?.cbDiamondsDrawn || 0;

      // Test infantry & HQ combat log formatting (zero tank hit zones, zero `(badge)`)
      const enemyInf = s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
      const enemyHq = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId === 'hq_bunker');
      const allyInf = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
      if (enemyInf) {
        enemyInf.spotted = true;
        s.fog.player[enemyInf.y][enemyInf.x] = 0;
        enemyInf.hp = Math.max(10, enemyInf.hp - 25);
        loop._enrichDamageEvents(
          [{ type: 'damage', targetId: enemyInf.uid, x: enemyInf.x, y: enemyInf.y, amount: 25, killed: false }],
          allyInf,
          enemyInf,
          { fromX: allyInf.x, fromY: allyInf.y }
        );
      }
      if (enemyHq) {
        enemyHq.spotted = true;
        s.fog.player[enemyHq.y][enemyHq.x] = 0;
        enemyHq.hp = Math.max(100, enemyHq.hp - 30);
        loop._enrichDamageEvents(
          [{ type: 'damage', targetId: enemyHq.uid, x: enemyHq.x, y: enemyHq.y, amount: 30, killed: false }],
          allyInf,
          enemyHq,
          { fromX: allyInf.x, fromY: allyInf.y }
        );
      }

      // Test 16+ allied loss -> dry static + СВЯЗЬ ПОТЕРЯНА in roster & combat log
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

    assert.equal(telemetryCheck.radioKind, 'jam_risk', 'Expected radio FPV in EW dome to show jam_risk');
    assert.ok(telemetryCheck.radioTooltip.includes('85%'), `Expected 85% СРЫВ tooltip, got: "${telemetryCheck.radioTooltip}"`);
    assert.equal(telemetryCheck.fiberKind, 'pierce', 'Expected fiber FPV in EW dome to show pierce');
    assert.ok(telemetryCheck.fiberTooltip.includes('100%'), `Expected 100% ПРОБОЙ tooltip, got: "${telemetryCheck.fiberTooltip}"`);
    assert.ok(telemetryCheck.cbDiamondsDrawn >= 1, 'Expected orange cbSignatures diamond to render through fog');
    assert.ok(telemetryCheck.lostContactAudioEvents >= 1, 'Expected radioQueue.interruptOnUnitLost on allied loss');
    assert.ok(telemetryCheck.rosterHasLostContact, 'Expected strikethrough + СВЯЗЬ ПОТЕРЯНА in #player-roster');
    assert.ok(telemetryCheck.logText.includes('СВЯЗЬ ПОТЕРЯНА'), 'Expected СВЯЗЬ ПОТЕРЯНА in combat log');
    assert.ok(!telemetryCheck.logText.includes('(badge)'), 'Combat log must NOT contain (badge)');
    assert.ok(!/БАШНЯ|ДЗ СОРВАНА|ПРАВ\. БОРТ|МАНТА/i.test(telemetryCheck.logText), `Infantry/HQ log must NOT contain tank hit zones! Got: ${telemetryCheck.logText}`);
    console.log('[step2-smoke] 4. EW 85% vs 100% tooltips, CB diamond, clean log & 16+ СВЯЗЬ ПОТЕРЯНА PASS');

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

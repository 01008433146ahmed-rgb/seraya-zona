#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Step 1 Telemetry, Manual Smoke, Takeover & WebM Smoke Test
// Strictly ONE Playwright Chromium instance on 127.0.0.1:8765 (<= 25s):
//   args: ['--use-gl=angle', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--no-proxy-server']
//   windowsHide: true, browser.close() in finally
// Verifies:
//   1) Etalon A launch, 0 console/page errors, single-row #cmd-bar (scrollWidth <= clientWidth)
//   2) Pre-click Overwatch hover -> red dashed line + `ПЕРЕХВАТ` tooltip
//   3) Pre-click Armor Shielding hover behind tnk/apc -> `ЗА БРОНЁЙ` tooltip
//   4) Manual `Дым` click & tile deployment -> state.smokeTiles.length > 0 + 1 log line
//   5) `🤖 Автобой` -> `⏸ Пауза` -> `▶ Шаг` -> `🕹 Взять управление` mid-turn
//   6) Single crisp aiming line on enemy hover (no duplicate pale-yellow arc)
//   7) Dead tank (`hp <= 0`) immediately resets selection, hover & targeting highlights
//   8) `⏺ Запись прогона` (MediaRecorder) -> valid non-empty `.webm` blob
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
      viewport: { width: 1920, height: 1080 },
      acceptDownloads: true
    });
    const page = await context.newPage();

    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 12000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 10000 });

    // 1. Start Etalon Seed A (Bakhmut #1101) & verify single-row #cmd-bar
    const etalonOk = await page.evaluate(() => {
      return Boolean(window.__gzLoop.startEtalonSeed('A'));
    });
    assert.equal(etalonOk, true, 'Etalon Seed A failed to launch');
    await page.waitForTimeout(350);

    const headerCheck = await page.evaluate(() => {
      const bar = document.getElementById('cmd-bar');
      const s = window.__gzLoop.state;
      return {
        scenarioId: s?.scenarioId,
        launchSeed: window.__gzLoop.lastLaunchConfig?.rngSeed,
        activeEtalonSeed: window.__gzLoop.uiState?.activeEtalonSeed,
        scrollWidth: bar?.scrollWidth || 0,
        clientWidth: bar?.clientWidth || 0,
        hasEtalonSelect: Boolean(document.getElementById('select-etalon-seed')),
        hasPauseBtn: Boolean(document.getElementById('btn-test-pause')),
        hasStepBtn: Boolean(document.getElementById('btn-test-step')),
        hasRecordBtn: Boolean(document.getElementById('btn-record-run'))
      };
    });
    assert.equal(headerCheck.scenarioId, 'bakhmut', 'Etalon A must load bakhmut');
    assert.equal(headerCheck.launchSeed, 1101, 'Etalon A must use deterministic seed 1101');
    assert.equal(headerCheck.activeEtalonSeed, 'A', 'activeEtalonSeed must be A');
    assert.ok(headerCheck.hasEtalonSelect && headerCheck.hasPauseBtn && headerCheck.hasStepBtn && headerCheck.hasRecordBtn, 'Missing testing/recording controls');
    assert.ok(
      headerCheck.scrollWidth <= headerCheck.clientWidth + 2,
      `#cmd-bar overflowed horizontally: scrollWidth=${headerCheck.scrollWidth} > clientWidth=${headerCheck.clientWidth}`
    );

    // 2. Pre-click Overwatch hover telemetry (`⚠ ПЕРЕХВАТ (-50% урона, -1 ОД)`)
    const owCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      // Find a friendly infantry unit and an open tile in its reach; place an unsuppressed visible enemy inf in nearby building
      const inf = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
      const eInf = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
      if (!inf || !eInf) return { error: 'missing inf units' };

      // Clear smoke and make sure a clean open road/grass tile adjacent to inf is within <=3 tiles of a building tile for eInf
      s.smokeTiles = [];
      // Pick an open tile in reach of inf that is NOT adjacent to friendly tnk/apc
      loop.selectUnitById(inf.uid, { noCamera: true });
      const mv = s.highlights?.move || [];
      let openTile = null;
      let bldgTile = null;
      for (const m of mv) {
        const tl = s.grid[m.y]?.[m.x];
        if (!tl || (tl.type !== 'road' && tl.type !== 'grass')) continue;
        // Make sure no friendly tnk/apc adjacent
        const nearArmor = s.units.some(
          (a) => a && a.alive && a.team === 'player' && (a.typeId === 'tnk' || a.typeId === 'apc') &&
            Math.abs(a.x - m.x) + Math.abs(a.y - m.y) === 1
        );
        if (nearArmor) continue;
        // Find a building/ruins/trench tile within 2..3 tiles with clear LOS
        for (let gy = Math.max(0, m.y - 3); gy <= Math.min(s.height - 1, m.y + 3); gy++) {
          for (let gx = Math.max(0, m.x - 3); gx <= Math.min(s.width - 1, m.x + 3); gx++) {
            const d = Math.abs(gx - m.x) + Math.abs(gy - m.y);
            if (d < 2 || d > 3) continue;
            const bt = s.grid[gy]?.[gx];
            if (!bt || (bt.type !== 'building' && bt.type !== 'ruins' && bt.type !== 'trench')) continue;
            const occ = s.units.some((u) => u && u.alive && u.uid !== eInf.uid && u.x === gx && u.y === gy);
            if (occ) continue;
            openTile = m;
            bldgTile = { x: gx, y: gy };
            break;
          }
          if (openTile) break;
        }
        if (openTile) break;
      }
      if (!openTile || !bldgTile) return { error: 'could not pair openTile + bldgTile' };
      eInf.x = bldgTile.x;
      eInf.y = bldgTile.y;
      eInf.suppressed = false;
      eInf.status = 'combat_ready';
      eInf.overwatchUsedThisTurn = false;
      eInf.overwatchReady = true;
      eInf.spotted = true;
      if (s.fog?.player?.[bldgTile.y]) s.fog.player[bldgTile.y][bldgTile.x] = 0;

      // Recompute highlights and hover openTile
      loop._recomputeHighlights();
      s.hoverTile = { x: openTile.x, y: openTile.y };
      loop._updateHoverContext();
      loop.renderer?.render(s, loop.uiState);
      return {
        threatsCount: loop.uiState.hoverOverwatchThreats?.length || 0,
        tooltip: loop.renderer?._lastTelemetrySnapshot?.overwatchTooltip || '',
        openTile,
        bldgTile
      };
    });
    assert.ok(!owCheck.error, `Overwatch setup error: ${owCheck.error}`);
    assert.ok(owCheck.threatsCount > 0, 'Expected hoverOverwatchThreats.length > 0 on exposed tile');
    assert.ok(owCheck.tooltip.includes('ПЕРЕХВАТ'), `Expected ПЕРЕХВАТ tooltip, got "${owCheck.tooltip}"`);

    // 3. Pre-click Armor Shielding hover behind friendly tank (`🛡 ЗА БРОНЁЙ (+35%, без перехвата)`)
    const shieldCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'tnk' || u.typeId === 'apc'));
      const inf = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
      if (!tnk || !inf) return { error: 'missing tnk/inf' };
      // Pick an empty open tile adjacent to tnk and put inf 1 tile away so it can reach that shielded tile
      let shieldTile = null;
      for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
        const nx = tnk.x + dx;
        const ny = tnk.y + dy;
        const tl = s.grid[ny]?.[nx];
        if (!tl || (tl.type !== 'road' && tl.type !== 'grass')) continue;
        const occ = s.units.some((u) => u && u.alive && u.uid !== inf.uid && u.x === nx && u.y === ny);
        if (!occ) {
          shieldTile = { x: nx, y: ny };
          break;
        }
      }
      if (!shieldTile) return { error: 'no empty tile adjacent to tank' };
      // Position inf adjacent to shieldTile if not already in reach
      loop.selectUnitById(inf.uid, { noCamera: true });
      let inReach = (s.highlights?.move || []).some((m) => m.x === shieldTile.x && m.y === shieldTile.y);
      if (!inReach) {
        for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1]]) {
          const sx = shieldTile.x + dx;
          const sy = shieldTile.y + dy;
          const tl = s.grid[sy]?.[sx];
          const occ = s.units.some((u) => u && u.alive && u.uid !== inf.uid && u.x === sx && u.y === sy);
          if (tl && tl.type !== 'water' && tl.type !== 'urban_block' && !occ) {
            inf.x = sx;
            inf.y = sy;
            break;
          }
        }
        loop.selectUnitById(inf.uid, { noCamera: true });
      }
      s.hoverTile = { x: shieldTile.x, y: shieldTile.y };
      loop._updateHoverContext();
      loop.renderer?.render(s, loop.uiState);
      return {
        armorShielded: Boolean(loop.uiState.hoverArmorShielded),
        owCountWhenShielded: loop.uiState.hoverOverwatchThreats?.length || 0,
        tooltip: loop.renderer?._lastTelemetrySnapshot?.armorShieldTooltip || ''
      };
    });
    assert.ok(!shieldCheck.error, `Armor shield setup error: ${shieldCheck.error}`);
    assert.equal(shieldCheck.armorShielded, true, 'Expected hoverArmorShielded === true next to friendly tank');
    assert.equal(shieldCheck.owCountWhenShielded, 0, 'Armor-shielded tile must be immune to Overwatch');
    assert.ok(shieldCheck.tooltip.includes('ЗА БРОНЁЙ'), `Expected ЗА БРОНЁЙ tooltip, got "${shieldCheck.tooltip}"`);

    // 4. Manual `Дым` button click + tile deployment
    const smokeBtnReady = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const mor = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
      if (!mor) return { error: 'no mortar' };
      loop.selectUnitById(mor.uid, { noCamera: true });
      loop.ui.updateHud(s, loop.uiState);
      return {
        hasCbarSmoke: Boolean(document.getElementById('cbar-action-smoke')),
        hasCardSmoke: Boolean(document.getElementById('btn-action-smoke'))
      };
    });
    assert.ok(!smokeBtnReady.error, `Smoke setup error: ${smokeBtnReady.error}`);
    assert.ok(smokeBtnReady.hasCbarSmoke || smokeBtnReady.hasCardSmoke, 'Missing clickable Дым button on squad bar');
    if (smokeBtnReady.hasCbarSmoke) {
      await page.click('#cbar-action-smoke');
    } else {
      await page.click('#btn-action-smoke');
    }
    const smokeDeployRes = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const modeAfterBtn = s.activeActionMode;
      const hl = s.highlights?.smoke || [];
      if (!hl.length) return { modeAfterBtn, hlCount: 0, deployed: 0 };
      const tgt = hl[0];
      const beforeLogLen = (loop.uiState.combatLog || []).length;
      loop._handleMapClick(tgt.x, tgt.y, 400, 400);
      const afterLog = loop.uiState.combatLog || [];
      return {
        modeAfterBtn,
        hlCount: hl.length,
        deployed: (s.smokeTiles || []).length,
        modeAfterClick: s.activeActionMode,
        logDelta: afterLog.length - beforeLogLen,
        lastLogText: afterLog[afterLog.length - 1]?.text || ''
      };
    });
    assert.equal(smokeDeployRes.modeAfterBtn, 'smoke', 'Clicking Дым must activate smoke mode');
    assert.ok(smokeDeployRes.hlCount > 0, 'Smoke mode must highlight valid target tiles');
    assert.ok(smokeDeployRes.deployed > 0, 'Clicking a valid smoke tile must deploy smokeTiles');
    assert.equal(smokeDeployRes.modeAfterClick, 'normal', 'Mode must return to normal after deploying smoke');
    assert.equal(smokeDeployRes.logDelta, 1, 'Smoke deployment must emit strictly 1 dry log line');

    // 5. Single aiming line on enemy hover (no duplicate pale-yellow arc) + Dead tank highlight reset
    const aimAndDeadCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const eTnk = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc'));
      if (!tnk || !eTnk) return { error: 'missing tanks' };
      eTnk.spotted = true;
      if (s.fog?.player?.[eTnk.y]) s.fog.player[eTnk.y][eTnk.x] = 0;
      loop.selectUnitById(tnk.uid, { noCamera: true });
      s.hoverTile = { x: eTnk.x, y: eTnk.y };
      loop._updateHoverContext();
      loop.renderer?.render(s, loop.uiState);
      const fireLineBefore = loop.uiState.hoverFireLine ? { ...loop.uiState.hoverFireLine } : null;
      const activeArcCount = loop.renderer?._lastTelemetrySnapshot?.activeArcCount ?? -1;

      // Kill enemy tank (`hp <= 0`) and verify instant reset of hover/selection/targeting highlights
      eTnk.hp = 0;
      eTnk.alive = false;
      loop._purgeDeadUnitSelectionAndHover();
      loop._updateHoverContext();
      loop.renderer?.render(s, loop.uiState);
      const deadStillInAttack = (s.highlights?.attack || []).some((a) => a.targetId === eTnk.uid);
      return {
        fireLineBefore,
        activeArcCount,
        hoveredEnemyAfterDeath: loop.uiState.hoveredEnemy,
        hoverFireLineAfterDeath: loop.uiState.hoverFireLine,
        deadStillInAttack
      };
    });
    assert.ok(!aimAndDeadCheck.error, `Aim/dead setup error: ${aimAndDeadCheck.error}`);
    assert.ok(aimAndDeadCheck.fireLineBefore && ['clear', 'cover', 'blocked'].includes(aimAndDeadCheck.fireLineBefore.status), 'Hovering visible enemy must build crisp color-coded hoverFireLine');
    assert.equal(aimAndDeadCheck.activeArcCount, 1, 'Expected strictly 1 aiming line on hover');
    assert.equal(aimAndDeadCheck.hoveredEnemyAfterDeath, null, 'Dead tank hover must clear immediately');
    assert.equal(aimAndDeadCheck.hoverFireLineAfterDeath, null, 'Dead tank fire line must clear immediately');
    assert.equal(aimAndDeadCheck.deadStillInAttack, false, 'Dead tank must be purged from attack highlights immediately');

    // 6. Auto-Battle -> `⏸ Пауза` -> `▶ Шаг` -> `🕹 Взять управление` mid-turn
    await page.click('#btn-autobattle-toggle');
    await page.waitForTimeout(180);
    await page.click('#btn-test-pause');
    const pausedState = await page.evaluate(() => ({
      active: Boolean(window.__gzLoop._autoBattle?.active),
      paused: Boolean(window.__gzLoop._autoBattle?.paused)
    }));
    assert.equal(pausedState.active, true, 'Auto-Battle should be active after clicking toggle');
    assert.equal(pausedState.paused, true, '⏸ Пауза should pause Auto-Battle');

    await page.click('#btn-test-step');
    await page.waitForTimeout(180);
    await page.click('#btn-autobattle-toggle'); // `🕹 Взять управление`
    const takeoverState = await page.evaluate(() => ({
      active: Boolean(window.__gzLoop._autoBattle?.active),
      selectedUnitId: window.__gzLoop.state?.selectedUnitId,
      mode: window.__gzLoop.state?.activeActionMode
    }));
    assert.equal(takeoverState.active, false, '🕹 Взять управление must immediately exit Auto-Battle');
    assert.equal(takeoverState.mode, 'normal', 'Manual mode must be normal after takeover');

    // 7. Run Video Recording (`MediaRecorder` -> valid `.webm` blob)
    await page.click('#btn-more-settings');
    await page.waitForTimeout(120);
    await page.click('#btn-record-run');
    const recStarted = await page.evaluate(() => ({
      recordingActive: Boolean(window.__gzLoop.uiState.recordingActive),
      btnText: document.getElementById('btn-record-run')?.textContent || ''
    }));
    assert.equal(recStarted.recordingActive, true, '⏺ Запись прогона must start MediaRecorder');
    assert.ok(recStarted.btnText.includes('⏹'), `Expected stop timer button text, got "${recStarted.btnText}"`);

    await page.waitForTimeout(1150);
    await page.click('#btn-record-run');
    await page.waitForFunction(() => Boolean(window.__gzLoop._lastRecordedRun && window.__gzLoop._lastRecordedRun.size > 0), { timeout: 5000 });
    const recResult = await page.evaluate(() => window.__gzLoop._lastRecordedRun);
    assert.ok(recResult.size > 0, `Recorded WebM blob must be non-empty (got ${recResult.size} bytes)`);
    assert.ok(String(recResult.type).toLowerCase().includes('webm'), `Expected webm mimeType, got "${recResult.type}"`);

    assert.equal(pageErrors.length, 0, `Uncaught page errors: ${pageErrors.join(' | ')}`);
    assert.equal(consoleErrors.length, 0, `Console errors: ${consoleErrors.join(' | ')}`);

    const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
    console.log('═══════════════════════════════════════════════════════════════════════');
    console.log(`VERIFY_STEP1_TELEMETRY_AND_MANUAL PASS (${elapsedSec}s, 1 Chromium instance)`);
    console.log(`  Header #cmd-bar  : ${headerCheck.scrollWidth}/${headerCheck.clientWidth}px (single-row OK)`);
    console.log(`  Pre-click OW     : threats=${owCheck.threatsCount}, tooltip="${owCheck.tooltip}"`);
    console.log(`  Pre-click Shield : shielded=${shieldCheck.armorShielded}, ow=${shieldCheck.owCountWhenShielded}, tooltip="${shieldCheck.tooltip}"`);
    console.log(`  Manual Smoke     : tiles=${smokeDeployRes.deployed}, log="${smokeDeployRes.lastLogText}"`);
    console.log(`  Aim & Dead Reset : arcs=${aimAndDeadCheck.activeArcCount}, status=${aimAndDeadCheck.fireLineBefore.status}, deadPurged=true`);
    console.log(`  Pause/Step/Take  : paused=${pausedState.paused}, manualTakeover=${!takeoverState.active}`);
    console.log(`  MediaRecorder    : ${recResult.size} bytes (${recResult.type}, ${recResult.chunksCount} chunks)`);
    console.log('═══════════════════════════════════════════════════════════════════════');
  } finally {
    if (browser) {
      await browser.close();
    }
    if (ownServer) {
      await new Promise((res) => ownServer.close(res));
    }
  }
}

main().catch((err) => {
  console.error('[verify_step1_telemetry_and_manual] FAIL:', err);
  process.exit(1);
});

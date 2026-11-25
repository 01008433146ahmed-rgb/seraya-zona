#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Step 1.6 Live Browser Victory, Roster Parity, Fair Defeat,
// FPV-Fiber Firing, HQ Support, Clean Combat Log & Zero Persistent Wreck Glow
// Strictly ONE Playwright Chromium instance on 127.0.0.1:8765:
//   args: ['--use-gl=angle', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--no-proxy-server']
//   windowsHide: true, await browser.close() in finally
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
      viewport: { width: 1280, height: 720 }
    });
    const page = await context.newPage();

    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 15000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 12000 });

    // 1. Verify "ОПЕРАЦИЯ: БАХМУТ" manual campaign launch starts in РУЧНОЙ 3D with unified 2x tnk + 2x apc roster!
    await page.click('#menu-route-bakhmut');
    await page.waitForFunction(() => Boolean(window.__gzLoop.inGame && window.__gzLoop.state?.scenarioId === 'bakhmut'), { timeout: 10000 });
    await page.evaluate(() => window.__gzLoop.skipPreBattleFlyover?.());
    await page.waitForTimeout(300);

    const bakhmutManualCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const counts = {};
      for (const u of s.units || []) {
        if (u.alive && u.team === 'player' && u.typeId !== 'hq_bunker') {
          counts[u.typeId] = (counts[u.typeId] || 0) + 1;
        }
      }
      return {
        scenarioId: s.scenarioId,
        autoBattleActive: Boolean(loop.uiState?.autoBattleActive),
        ctrlModeText: document.getElementById('hud-ctrl-mode')?.textContent?.trim() || '',
        toggleBtnText: document.getElementById('btn-autobattle-toggle')?.textContent?.trim() || '',
        counts
      };
    });
    assert.equal(bakhmutManualCheck.scenarioId, 'bakhmut', 'Expected Bakhmut scenario');
    assert.equal(bakhmutManualCheck.autoBattleActive, false, 'ОПЕРАЦИЯ: БАХМУТ must start in MANUAL 3D (not auto-battle)');
    assert.equal(bakhmutManualCheck.ctrlModeText, 'РУЧНОЙ 3D', `Expected РУЧНОЙ 3D mode badge, got "${bakhmutManualCheck.ctrlModeText}"`);
    assert.ok(
      bakhmutManualCheck.toggleBtnText.includes('Автобой: ВЫКЛ'),
      `Expected toggle button "Автобой: ВЫКЛ", got "${bakhmutManualCheck.toggleBtnText}"`
    );
    assert.equal(bakhmutManualCheck.counts.tnk, 2, `Expected 2x tnk in Bakhmut, got ${bakhmutManualCheck.counts.tnk}`);
    assert.equal(bakhmutManualCheck.counts.apc, 2, `Expected 2x apc in Bakhmut, got ${bakhmutManualCheck.counts.apc}`);
    assert.equal(bakhmutManualCheck.counts.ass, 2, `Expected 2x ass in Bakhmut, got ${bakhmutManualCheck.counts.ass}`);
    assert.equal(bakhmutManualCheck.counts.inf, 2, `Expected 2x inf in Bakhmut, got ${bakhmutManualCheck.counts.inf}`);
    assert.equal(bakhmutManualCheck.counts.mor, 2, `Expected 2x mor in Bakhmut, got ${bakhmutManualCheck.counts.mor}`);
    assert.equal(bakhmutManualCheck.counts.fpv_fiber, 2, `Expected 2x fpv_fiber in Bakhmut, got ${bakhmutManualCheck.counts.fpv_fiber}`);
    assert.equal(bakhmutManualCheck.counts.rec, 1, `Expected 1x rec in Bakhmut, got ${bakhmutManualCheck.counts.rec}`);
    assert.equal(bakhmutManualCheck.counts.supply_truck, 1, `Expected 1x supply_truck in Bakhmut, got ${bakhmutManualCheck.counts.supply_truck}`);

    // 2. Unit-case: Fair Defeat check — if ONLY mor + fpv_fiber (with ammo > 0) survive (even with fog closed!), battle MUST NOT end in defeat!
    const fairDefeatCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      // Keep only 1 mor, 1 fpv_fiber (with ammo > 0), and player HQ alive; eliminate all frontline inf/ass/tnk/apc
      let keptMor = false;
      let keptFpv = false;
      for (const u of s.units) {
        if (u.team !== 'player') continue;
        if (u.typeId === 'hq_bunker') continue;
        if (u.typeId === 'mor' && !keptMor) {
          keptMor = true;
          u.alive = true;
          u.ammo = 4;
        } else if (u.typeId === 'fpv_fiber' && !keptFpv) {
          keptFpv = true;
          u.alive = true;
          u.ammo = 3;
          u.battery = 3;
        } else {
          u.alive = false;
          u.hp = 0;
        }
      }
      // Also close fog over all enemies so 0 enemies are currently visible
      if (Array.isArray(s.fog?.player)) {
        for (let y = 0; y < s.height; y++) {
          for (let x = 0; x < s.width; x++) {
            s.fog.player[y][x] = 1;
          }
        }
      }
      for (const e of s.units) {
        if (e.team === 'enemy') e.spotted = false;
      }
      s.over = false;
      s.winner = null;
      const vic = loop._checkVictoryWithSectorCollapse(s);
      return {
        over: Boolean(s.over || vic?.over),
        winner: s.winner || vic?.winner || null,
        keptMor,
        keptFpv
      };
    });
    assert.equal(fairDefeatCheck.keptMor && fairDefeatCheck.keptFpv, true, 'Unit case must keep mor + fpv_fiber alive');
    assert.equal(fairDefeatCheck.over, false, `Battle MUST NOT end in defeat while mor & fpv_fiber have ammo > 0 (got winner=${fairDefeatCheck.winner})`);

    // 3. Load Etalon Seed A (Bakhmut) cleanly, verify РУЧНОЙ 3D + 2x tnk + 2x apc parity
    const startedEtalonA = await page.evaluate(() => Boolean(window.__gzLoop.startEtalonSeed('A')));
    assert.equal(startedEtalonA, true, 'Failed to launch Etalon Seed A');
    await page.waitForTimeout(250);

    const etalonStartInfo = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const counts = {};
      for (const u of s.units || []) {
        if (u.alive && u.team === 'player' && u.typeId !== 'hq_bunker') {
          counts[u.typeId] = (counts[u.typeId] || 0) + 1;
        }
      }
      return {
        scenarioId: s.scenarioId,
        seed: loop.lastLaunchConfig?.rngSeed,
        autoBattleActive: Boolean(loop.uiState?.autoBattleActive),
        ctrlModeText: document.getElementById('hud-ctrl-mode')?.textContent?.trim() || '',
        counts
      };
    });
    assert.equal(etalonStartInfo.scenarioId, 'bakhmut', 'Etalon A must load bakhmut');
    assert.equal(etalonStartInfo.autoBattleActive, false, 'Etalon A must start in РУЧНОЙ 3D');
    assert.equal(etalonStartInfo.ctrlModeText, 'РУЧНОЙ 3D', `Expected РУЧНОЙ 3D on Etalon A start, got "${etalonStartInfo.ctrlModeText}"`);
    assert.equal(etalonStartInfo.counts.tnk, 2, 'Etalon A must have 2x tnk');
    assert.equal(etalonStartInfo.counts.apc, 2, 'Etalon A must have 2x apc');

    // 4. Enable Auto-Battle on Etalon A (with test animation acceleration) and run real live browser match to VICTORY!
    await page.evaluate(() => {
      window.__gzFastAutoBattle = true;
    });
    await page.click('#btn-autobattle-toggle');
    await page.waitForFunction(() => Boolean(window.__gzLoop.uiState?.autoBattleActive), { timeout: 5000 });

    const autoModeBadge = await page.evaluate(() => ({
      ctrlMode: document.getElementById('hud-ctrl-mode')?.textContent?.trim() || '',
      btnText: document.getElementById('btn-autobattle-toggle')?.textContent?.trim() || ''
    }));
    assert.equal(autoModeBadge.ctrlMode, 'АВТОБОЙ', `Expected АВТОБОЙ badge while running, got "${autoModeBadge.ctrlMode}"`);
    assert.ok(autoModeBadge.btnText.includes('Автобой: ВКЛ'), `Expected "Автобой: ВКЛ", got "${autoModeBadge.btnText}"`);

    // Wait for match completion in live browser (target: Victory in <= 90s; fast mode finishes in ~5-15s)
    await page.waitForFunction(
      () => Boolean(window.__gzLoop.state?.over && !document.getElementById('gameover-modal')?.classList.contains('hidden')),
      { timeout: 90000 }
    );

    const victoryResult = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const goTitle = document.getElementById('go-title')?.textContent?.trim() || '';
      const logDomLines = Array.from(document.querySelectorAll('#combat-log-list li')).map((el) => el.textContent?.trim() || '');
      const aarDomLines = Array.from(document.querySelectorAll('#aar-turning-list li')).map((el) => el.textContent?.trim() || '');
      const rawLogEntries = (loop.uiState?.combatLog || []).map((ev) => ({ key: ev.key || null, text: ev.text || null, params: ev.params || null }));
      const wrecksCount = Array.isArray(s.wrecks) ? s.wrecks.length : 0;
      const burntCount = loop.renderer?.renderer3d?._burntWrecks?.length || 0;
      return {
        winner: s.winner,
        turn: s.turn,
        winReasonKey: s.winReasonKey,
        goTitle,
        playerHqOrders: s.stats?.playerHqOrders || 0,
        playerFpvFiberShots: s.stats?.playerFpvFiberShots || 0,
        playerFpvShots: s.stats?.playerFpvShots || 0,
        urbanBreaches: s.stats?.urbanBreaches || 0,
        wrecksCount,
        burntCount,
        logDomLines,
        aarDomLines,
        rawLogEntriesCount: rawLogEntries.length
      };
    });

    assert.equal(victoryResult.winner, 'player', `Live browser Etalon A MUST end in VICTORY, got winner=${victoryResult.winner} at turn=${victoryResult.turn} (${victoryResult.winReasonKey})`);
    assert.ok(
      victoryResult.goTitle.toUpperCase().includes('ПОБЕДА') || victoryResult.goTitle.toUpperCase().includes('VICTORY'),
      `Expected ПОБЕДА on Game Over screen, got "${victoryResult.goTitle}"`
    );
    assert.ok(victoryResult.playerHqOrders >= 1, `Expected >= 1 HQ support order used in live Auto-Battle, got ${victoryResult.playerHqOrders}`);
    assert.ok(victoryResult.playerFpvFiberShots >= 1, `Expected >= 1 fpv_fiber shot in live Auto-Battle, got ${victoryResult.playerFpvFiberShots}`);

    // Verify ZERO "(badge)" or "{badge}" artifacts in combat log & AAR turning points!
    const allRenderedLogLines = [...victoryResult.logDomLines, ...victoryResult.aarDomLines];
    const badBadgeLines = allRenderedLogLines.filter((line) => /\(\s*\{?badge\}?\s*\)|\{badge\}/i.test(line));
    assert.equal(badBadgeLines.length, 0, `Found forbidden (badge) tag in combat log: ${badBadgeLines.join(' | ')}`);

    // 5. Inspect battlefield & verify ZERO bright orange glow spots on wrecks 2s after vehicle destruction!
    await page.click('#go-inspect-btn');
    await page.waitForTimeout(150);

    // Ensure at least one visible wreck exists on a road tile, render, wait 2.1s, and verify 0 active orange glow / scars!
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      if (!Array.isArray(s.wrecks) || s.wrecks.length === 0) {
        s.wrecks = [{ id: 'verify_step16_wreck', typeId: 'tnk', faction: 'red', x: 8, y: 7, yaw: 0.45, turretOff: true }];
      }
      const w = s.wrecks[0];
      if (s.fog?.player?.[w.y]) s.fog.player[w.y][w.x] = 0;
      loop.renderer?.renderer3d?.camera?.centerOnTile?.(w.x, w.y, 0, true);
      loop.renderer.render(s, loop.uiState);
    });
    await page.waitForTimeout(2100);
    const wreckAfter2s = await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.renderer.render(loop.state, loop.uiState);
      return {
        orangeGlowCount: loop.renderer?.renderer3d?.getActiveWreckOrangeGlowCount?.() ?? -1,
        wrecksTotal: loop.state?.wrecks?.length || 0
      };
    });
    assert.equal(wreckAfter2s.orangeGlowCount, 0, `Expected 0 orange wreck glow spots 2.1s after destruction, got ${wreckAfter2s.orangeGlowCount}`);

    assert.equal(pageErrors.length, 0, `Page errors occurred: ${pageErrors.join(' | ')}`);
    assert.equal(consoleErrors.length, 0, `Console errors occurred: ${consoleErrors.join(' | ')}`);

    console.log('═══════════════════════════════════════════════════════════════════════');
    console.log(`VERIFY_STEP1_6_BROWSER_VICTORY PASS (${((Date.now() - t0) / 1000).toFixed(2)}s)`);
    console.log(`  Manual Start     : mode="${bakhmutManualCheck.ctrlModeText}", toggle="${bakhmutManualCheck.toggleBtnText}"`);
    console.log(`  Roster Parity    : tnk=${bakhmutManualCheck.counts.tnk}, apc=${bakhmutManualCheck.counts.apc}, ass=${bakhmutManualCheck.counts.ass}, inf=${bakhmutManualCheck.counts.inf}, mor=${bakhmutManualCheck.counts.mor}, fpv_fiber=${bakhmutManualCheck.counts.fpv_fiber}, rec=${bakhmutManualCheck.counts.rec}, truck=${bakhmutManualCheck.counts.supply_truck}`);
    console.log(`  Fair Defeat Test : mor + fpv_fiber (ammo>0, fog closed) -> over=${fairDefeatCheck.over} (PASS)`);
    console.log(`  Etalon A Victory : winner=${victoryResult.winner} ("${victoryResult.goTitle}") in ${victoryResult.turn} turns | HQ orders=${victoryResult.playerHqOrders} | fpv_fiber shots=${victoryResult.playerFpvFiberShots} | breaches=${victoryResult.urbanBreaches}`);
    console.log(`  Combat Log Clean : ${allRenderedLogLines.length} lines checked, 0 "(badge)" artifacts`);
    console.log(`  Wreck Glow (>2s) : wrecks=${wreckAfter2s.wrecksTotal}, activeOrangeGlow=${wreckAfter2s.orangeGlowCount} (0 permanent spots!)`);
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
  console.error('[verify_step1_6_browser_victory] FAIL:', err);
  process.exit(1);
});

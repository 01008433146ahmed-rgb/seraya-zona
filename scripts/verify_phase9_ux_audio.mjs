#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 9 Army Builder UX, Battleships Paper-Doll & WebAudio Test
// ═══════════════════════════════════════════════════════════════════════

import http from 'node:http';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';

const ROOT = resolve(import.meta.dirname, '..');
const ARTIFACTS = resolve(ROOT, '.research/artifacts');
const SHOWCASE = resolve(ARTIFACTS, 'morning_showcase');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png'
};

function startServer() {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = urlPath === '/' ? 'army-builder-pro.html' : urlPath.replace(/^\/+/, '');
    const full = resolve(ROOT, rel);
    if (!full.startsWith(ROOT) || !existsSync(full) || statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[extname(full).toLowerCase()] || 'application/octet-stream' });
    createReadStream(full).pipe(res);
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res({ server, port: server.address().port })));
}

async function main() {
  mkdirSync(SHOWCASE, { recursive: true });
  const { server, port } = await startServer();
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--disable-accelerated-2d-canvas',
      '--enable-unsafe-swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist'
    ]
  });

  try {
    const ctx = await browser.newContext({ viewport: { width: 1366, height: 820 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const errors = [];
    const external = [];

    page.on('request', (req) => {
      const u = req.url();
      if (/^https?:\/\//i.test(u) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(u)) external.push(u);
    });
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`http://127.0.0.1:${port}/army-builder-pro.html`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__SZ_PRO__?.ready === true, null, { timeout: 60000 });

    // 1. Test Army Builder hotkeys (1, Ctrl+Z, Ctrl+Y), formations, and Base64URL+CRC32 export/import
    const initialCount = await page.evaluate(() => window.__SZ_PRO__.armyBuilder.getTotals().count);
    await page.keyboard.press('1');
    const afterKey1 = await page.evaluate(() => window.__SZ_PRO__.armyBuilder.getTotals().count);
    await page.keyboard.press('Control+z');
    const afterUndo = await page.evaluate(() => window.__SZ_PRO__.armyBuilder.getTotals().count);
    await page.keyboard.press('Control+y');
    const afterRedo = await page.evaluate(() => window.__SZ_PRO__.armyBuilder.getTotals().count);

    await page.click('[data-formation="perimeter"]');
    const exportedCode = await page.evaluate(() => window.__SZ_PRO__.armyBuilder.exportCode());
    const tamperRes = await page.evaluate((code) => {
      const bad = code.slice(0, -1) + (code.endsWith('0') ? '1' : '0');
      return window.__SZ_PRO__.armyBuilder.importCode(bad);
    }, exportedCode);
    const goodImportRes = await page.evaluate((code) => window.__SZ_PRO__.armyBuilder.importCode(code), exportedCode);

    // 2. Test Battleships Paper-Doll sandbox firing -> updates src/core HP + aDamageMask + VFX + Audio!
    const hpBefore = await page.evaluate(() => window.__SZ_PRO__.getLeadUnit().hp);
    await page.click('[data-fire-node="engine_mto"]');
    await page.click('[data-fire-node="engine_mto"]');
    await page.click('[data-fire-node="turret_drive"]');
    await page.click('[data-fire-node="optics_comms"]');
    await page.click('[data-fire-node="track_left"]');
    const afterFire = await page.evaluate(() => ({
      hp: window.__SZ_PRO__.getLeadUnit().hp,
      mask: window.__SZ_PRO__.getDamageMask(),
      vfxCount: window.__SZ_PRO__.renderer.vfx?.getActiveSystemCount() || 0,
      audioStats: { ...window.__SZ_PRO__.tacticalAudio.stats },
      busVolumes: window.__SZ_PRO__.tacticalAudio.getBusVolumes()
    }));

    // 3. Test Spatial WebAudio Shot + Radio PTT + Bus persistence (zero autoplay exceptions)
    await page.click('#btn-test-shot');
    await page.click('#btn-test-radio');
    await page.evaluate(() => {
      window.__SZ_PRO__.tacticalAudio.setBusVolume('radio', 0.65);
    });
    const audioAfter = await page.evaluate(() => ({
      stats: { ...window.__SZ_PRO__.tacticalAudio.stats },
      vols: window.__SZ_PRO__.tacticalAudio.getBusVolumes()
    }));

    // Capture showcase screenshots for morning_showcase/
    await page.screenshot({ path: join(SHOWCASE, 'army_builder_and_battleships_ux.png') });
    const pdEl = await page.$('#paperdoll-mount');
    if (pdEl) await pdEl.screenshot({ path: join(SHOWCASE, 'battleships_damage_widget.png') });

    const report = {
      armyBuilder: {
        initialCount,
        afterKey1,
        afterUndo,
        afterRedo,
        exportedCode,
        tamperRejected: !tamperRes.ok,
        reimportSucceeded: goodImportRes.ok
      },
      battleshipsSandbox: {
        hpBefore,
        hpAfter: afterFire.hp,
        aDamageMask: afterFire.mask,
        aDamageMaskHex: '0x' + afterFire.mask.toString(16).padStart(3, '0'),
        activeVfxSystems: afterFire.vfxCount
      },
      tacticalAudio: audioAfter,
      externalRequests: external,
      consoleErrors: errors
    };

    writeFileSync(join(ARTIFACTS, 'phase9_ux_audio_metrics.json'), JSON.stringify(report, null, 2));
    console.log('[phase9-ux] REPORT:', JSON.stringify(report, null, 2));

    if (afterKey1 <= initialCount || afterUndo !== initialCount || afterRedo !== afterKey1) {
      throw new Error('ArmyBuilder hotkey / Ctrl+Z / Ctrl+Y contract failed');
    }
    if (tamperRes.ok || !goodImportRes.ok) {
      throw new Error('ArmyCode Base64URL + CRC32 validation failed');
    }
    if (afterFire.hp >= hpBefore || afterFire.mask === 0 || afterFire.vfxCount < 1) {
      throw new Error('Battleships sandbox -> aDamageMask -> VFX linkage failed');
    }
    if (audioAfter.stats.shotsPlayed < 1 || audioAfter.stats.radioPlayed < 1 || audioAfter.stats.alarmsPlayed < 1) {
      throw new Error('Tactical WebAudio procedural triggers incomplete');
    }
    if (errors.length > 0) throw new Error(`Console errors: ${errors.join('; ')}`);
    if (external.length > 0) throw new Error(`External requests: ${external.join(', ')}`);

    console.log('[phase9-ux] PASS — ArmyBuilderV2, Battleships Paper-Doll & Spatial/Radio WebAudio verified with 0 errors!');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('[phase9-ux] FAILED:', err);
  process.exit(1);
});

#!/usr/bin/env node
// Synced with locked v1.1-polish (5.16h + Steps 1-9)
// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 8 Battle Render Verification (Playwright)
// Tests:
//   - Directional rim-light + dynamic muzzle/impact flash illumination
//   - three.quarks BatchedRenderer (muzzle flash, sparks, black engine smoke, dust, shockwave)
//   - GPU Fog-of-War bilinear shader + hidden enemy masking
//   - Byte-identical determinism across 2 fresh contexts with quarks + fog active
//   - Strict fragment sampler budget (< 16) and low batched draw calls
//   - Captures showcase night/smoke/fog PNG into .research/artifacts/morning_showcase/
// ═══════════════════════════════════════════════════════════════════════

import http from 'node:http';
import crypto from 'node:crypto';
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
    const rel = urlPath === '/' ? 'hd25d-three.html' : urlPath.replace(/^\/+/, '');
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

const sha256 = (b) => crypto.createHash('sha256').update(b).digest('hex');

async function runBattlePass(browser, port) {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  const errors = [];
  const external = [];

  page.on('request', (req) => {
    const u = req.url();
    if (/^https?:\/\//i.test(u) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(u)) external.push(u);
  });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(`http://127.0.0.1:${port}/hd25d-three.html?vfx=1&fog=1&night=0.72`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => window.__SZ_25D__?.ready === true, null, { timeout: 60000 });

  const diag = await page.evaluate(async () => {
    // Bakhmut currently uses concealment on explored cells. Exercise the
    // renderer's separate shroud path on a copy of one live opponent's row.
    const { Three25DRenderer } = await import('/src/view/three25dRenderer.js');
    const proto = Three25DRenderer.prototype, sync = proto.syncFromState;
    let expected = 0;
    proto.syncFromState = function (state, opts) {
      const enemies = state.units.filter(u => u.team === 'enemy' && u.hp > 0);
      const hidden = enemies.find(u => u.concealedFor?.player) || enemies[0];
      const player = state.fog.player.map(row => row.slice());
      player[hidden.y][hidden.x] = 1;
      expected = enemies.filter(u => player[u.y][u.x] !== 0).length;
      return sync.call(this, { ...state, fog: { ...state.fog, player } }, opts);
    };
    try {
      const api = window.__SZ_25D__;
      api.initScenario('bakhmut', 20261121);
      api.step(75, 1 / 60);
      const diag = api.getDiagnostics();
      if (!expected || diag.hiddenEnemiesMasked !== expected) throw Error('Incorrect shroud count ' + expected);
      return { ...diag, expected };
    } finally { proto.syncFromState = sync; }
  });

  const canvas = await page.$('#gl-canvas');
  const png = await canvas.screenshot();
  await ctx.close();
  return { png, hash: sha256(png), diag, errors, external };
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
    const r1 = await runBattlePass(browser, port);
    const r2 = await runBattlePass(browser, port);
    const byteIdentical = Buffer.compare(r1.png, r2.png) === 0;

    writeFileSync(join(SHOWCASE, 'battle_25d_night_smoke_fog.png'), r1.png);
    const report = {
      byteIdentical,
      sha256Run1: r1.hash,
      sha256Run2: r2.hash,
      diagnostics: r1.diag,
      externalRequests: [...r1.external, ...r2.external],
      consoleErrors: [...r1.errors, ...r2.errors]
    };
    writeFileSync(join(ARTIFACTS, 'phase8_battle_render_metrics.json'), JSON.stringify(report, null, 2));
    console.log('[phase8-battle] REPORT:', JSON.stringify(report, null, 2));

    if (!byteIdentical) throw new Error(`Phase 8 determinism mismatch: ${r1.hash} != ${r2.hash}`);
    if (r1.diag.activeFragmentSamplers >= 16) throw new Error(`Sampler budget exceeded: ${r1.diag.activeFragmentSamplers}`);
    if (r1.diag.drawCalls > 10) throw new Error(`Draw calls too high with quarks+fog: ${r1.diag.drawCalls}`);
    if (r1.diag.activeVfxSystems < 1) throw new Error('Expected active three.quarks VFX emitters');
    if (r1.diag.hiddenEnemiesMasked < 1) throw new Error('Expected Fog-of-War to mask at least 1 hidden enemy unit');
    if (report.consoleErrors.length > 0) throw new Error(`Console errors: ${report.consoleErrors.join('; ')}`);
    if (report.externalRequests.length > 0) throw new Error(`External requests: ${report.externalRequests.join(', ')}`);

    console.log(`[phase8-battle] PASS — Night/Smoke/Fog/Quarks byte-identical (${r1.hash.slice(0, 16)}...), DrawCalls=${r1.diag.drawCalls}, Samplers=${r1.diag.activeFragmentSamplers}/15, HiddenMasked=${r1.diag.hiddenEnemiesMasked}`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('[phase8-battle] FAILED:', err);
  process.exit(1);
});

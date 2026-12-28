#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 4 Deterministic Visual Regression Gate (Playwright)
// Modeled on The-Ninth-Vigil/tools/shot.mjs + diff.mjs:
//   - Launches hd25d-three.html twice in two completely fresh browser contexts
//   - Runs the EXACT same battle scenario, fixed seed, and N=60 deterministic ticks
//   - Captures canvas PNG #1 and PNG #2, asserts BYTE-FOR-BYTE SHA-256 identity
//   - Verifies non-blank / non-white rendering (Guards against silent 16-sampler whiteout)
//   - Logs draw calls (batched vs unbatched baseline) & active fragment samplers (<16)
// ═══════════════════════════════════════════════════════════════════════

import { createScenarioBattle, moveUnit } from '../src/core/units.js';
import http from 'node:http';
import crypto from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';

const ROOT = resolve(import.meta.dirname, '..');
const ARTIFACTS = resolve(ROOT, '.research/artifacts');
const SEED = 20261121;
const SCENARIO = 'kyiv_highway_2022';
const TICKS = 60;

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
  return new Promise((resolveServer) => {
    server.listen(0, '127.0.0.1', () => resolveServer({ server, port: server.address().port }));
  });
}

function sha256(buf) {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

async function captureRun(browser, port, runLabel) {
  const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
  const page = await context.newPage();
  const externalRequests = [];
  const errors = [];

  await page.addInitScript(() => {
    window.__webglContextLost = 0;
    document.addEventListener('webglcontextlost', () => { window.__webglContextLost++; }, true);
  });

  page.on('request', (req) => {
    const u = req.url();
    if (/^https?:\/\//i.test(u) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(u)) {
      externalRequests.push(u);
    }
  });
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(`http://127.0.0.1:${port}/hd25d-three.html?skipIntro=1`, { waitUntil: 'load', timeout: 60000 });
  await page.waitForFunction(() => window.__SZ_25D__ && window.__SZ_25D__.ready === true, null, { timeout: 60000 });

  const diag = await page.evaluate(({ scenario, seed, ticks }) => {
    window.__SZ_25D__.initScenario(scenario, seed);
    window.__SZ_25D__.step(ticks, 1 / 60);
    return window.__SZ_25D__.getDiagnostics();
  }, { scenario: SCENARIO, seed: SEED, ticks: TICKS });

  const canvas = await page.$('#gl-canvas');
  const pngBuffer = await canvas.screenshot();
  const webglDataUrl = await page.evaluate(() => document.getElementById('gl-canvas').toDataURL('image/png'));
  const rawCanvasHash = crypto.createHash('sha256').update(webglDataUrl).digest('hex');

  // Sample non-white / non-black variance inside canvas to catch silent GPU whiteout bugs
  const pixelStats = await page.evaluate(() => {
    const glCanvas = document.getElementById('gl-canvas');
    const probe = document.createElement('canvas');
    probe.width = 160;
    probe.height = 90;
    const ctx = probe.getContext('2d');
    ctx.drawImage(glCanvas, 0, 0, 160, 90);
    const data = ctx.getImageData(0, 0, 160, 90).data;
    let sum = 0;
    let nonBg = 0;
    let pureWhite = 0;
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i], g = data[i + 1], b = data[i + 2];
      sum += r + g + b;
      if (r > 20 || g > 20 || b > 28) nonBg++;
      if (r > 250 && g > 250 && b > 250) pureWhite++;
    }
    const px = 160 * 90;
    return {
      meanLuma: Number((sum / (px * 3)).toFixed(2)),
      nonBgRatio: Number((nonBg / px).toFixed(4)),
      pureWhiteRatio: Number((pureWhite / px).toFixed(4)),
      contextLost: window.__webglContextLost || 0
    };
  });

  const state = createScenarioBattle({ scenarioId: 'bakhmut', rngSeed: SEED });
  const squad = state.units.find(u => u.team === 'player' && u.x === 10 && u.y === 10);
  if (!moveUnit(state, squad, 10, 7).ok) throw Error('Alley move failed');
  const canonical = state.units.map(u => [u.uid, u.x, u.y, u.hp, u.maxMoveAp, u.moveApSpent, u.maxCombatAp, u.combatApSpent]);
  const coreHash = crypto.createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
  await context.close();
  return { coreHash, runLabel, pngBuffer, hash: sha256(pngBuffer), rawCanvasHash, diag, pixelStats, externalRequests, errors };
}

export async function verifyDeterminism(sharedBrowser = null) {
  mkdirSync(ARTIFACTS, { recursive: true });
  const { server, port } = await startServer();

  const browser = sharedBrowser ?? await chromium.launch({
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
    console.log(`[25d-determinism] Run #1 (scenario=${SCENARIO}, seed=${SEED}, ticks=${TICKS})...`);
    const r1 = await captureRun(browser, port, 'run1');
    console.log(`[25d-determinism] Run #2 (fresh context, identical seed & ticks)...`);
    const r2 = await captureRun(browser, port, 'run2');

    const p1 = join(ARTIFACTS, 'hd25d_determinism_run1.png');
    const p2 = join(ARTIFACTS, 'hd25d_determinism_run2.png');
    writeFileSync(p1, r1.pngBuffer);
    writeFileSync(p2, r2.pngBuffer);

    const byteIdentical = r1.coreHash === r2.coreHash && Buffer.compare(r1.pngBuffer, r2.pngBuffer) === 0;
    const report = {
      scenario: SCENARIO,
      seed: SEED,
      ticks: TICKS,
      run1: { bytes: r1.pngBuffer.length, sha256: r1.hash, pixelStats: r1.pixelStats },
      run2: { bytes: r2.pngBuffer.length, sha256: r2.hash, pixelStats: r2.pixelStats },
      byteIdentical, coreHash: r1.coreHash,
      diagnostics: r1.diag,
      externalRequests: [...r1.externalRequests, ...r2.externalRequests],
      consoleErrors: [...r1.errors, ...r2.errors]
    };

    writeFileSync(join(ARTIFACTS, 'hd25d_phase4_metrics.json'), JSON.stringify(report, null, 2));
    console.log('[25d-determinism] REPORT:', JSON.stringify(report, null, 2));

    if (!byteIdentical) {
      throw new Error(`Determinism FAILED! SHA-256 mismatch: run1=${r1.hash} vs run2=${r2.hash}`);
    }
    if (r1.diag.activeFragmentSamplers >= 16) {
      throw new Error(`Shader sampler budget EXCEEDED: ${r1.diag.activeFragmentSamplers} >= 16`);
    }
    if (r1.diag.drawCalls > 4) {
      throw new Error(`Instancing regression: expected <= 4 draw calls, got ${r1.diag.drawCalls}`);
    }
    if (r1.pixelStats.contextLost > 0 || r2.pixelStats.contextLost > 0) {
      throw new Error('WebGL context lost during determinism capture');
    }
    if (r1.pixelStats.pureWhiteRatio > 0.5 || r1.pixelStats.nonBgRatio < 0.05) {
      throw new Error(`Suspicious frame render (whiteout or blank): ${JSON.stringify(r1.pixelStats)}`);
    }
    if (report.externalRequests.length > 0) {
      throw new Error(`External network requests detected: ${report.externalRequests.join(', ')}`);
    }
    if (report.consoleErrors.length > 0) {
      throw new Error(`Console errors detected: ${report.consoleErrors.join('; ')}`);
    }

    console.log(`[25d-determinism] PASS — Byte-identical PNGs (${r1.hash.slice(0, 16)}...), DrawCalls=${r1.diag.drawCalls} (vs ${r1.diag.unbatchedBaselineCalls} unbatched), Samplers=${r1.diag.activeFragmentSamplers}/15!`);
    return report;
  } finally {
    if (!sharedBrowser) await browser.close();
    server.close();
  }
}

if (process.argv[1] && resolve(process.argv[1]) === import.meta.filename) verifyDeterminism().catch((err) => {
  console.error('[25d-determinism] FAILED:', err);
  process.exit(1);
});

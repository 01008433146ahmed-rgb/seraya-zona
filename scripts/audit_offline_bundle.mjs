#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 5 VK Play Offline Web Bundle & Tauri v2 Audit
// 1. Stages clean self-contained dist/ bundle (no .research, no node_modules)
// 2. Statically scans dist/ for ANY external CDN/font/script/tile URLs
// 3. Boots ALL 4 entry pages in headless Playwright over local HTTP and
//    verifies ZERO external requests, ZERO 404s, and ZERO page/console errors
// 4. Validates Tauri v2 Windows VK Play config (including --use-angle=d3d11)
// ═══════════════════════════════════════════════════════════════════════

import http from 'node:http';
import {
  cpSync,
  createReadStream,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { extname, join, relative, resolve } from 'node:path';
import { chromium } from 'playwright';

const ROOT = resolve(import.meta.dirname, '..');
const DIST = resolve(ROOT, 'dist');
const ARTIFACTS = resolve(ROOT, '.research/artifacts');

const STAGE_ITEMS = [
  'index.html',
  'game.html',
  'doc-map.html',
  'doc-map-master.html',
  'hd25d-three.html',
  'army-builder-pro.html',
  'src',
  'styles',
  'vendor',
  'assets'
];

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.pmtiles': 'application/octet-stream',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm'
};

function stageDist() {
  if (existsSync(DIST)) rmSync(DIST, { recursive: true, force: true });
  mkdirSync(DIST, { recursive: true });
  let totalBytes = 0;
  let totalFiles = 0;

  for (const item of STAGE_ITEMS) {
    const src = resolve(ROOT, item);
    if (!existsSync(src)) continue;
    const dst = resolve(DIST, item);
    cpSync(src, dst, { recursive: true });
  }

  const walkCount = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const st = statSync(full);
      if (st.isDirectory()) walkCount(full);
      else {
        totalFiles++;
        totalBytes += st.size;
      }
    }
  };
  walkCount(DIST);
  return { totalFiles, totalBytes };
}

function staticScanDistForCdns() {
  const hits = [];
  const cdnRe = /(?:https?:)?\/\/(?!(?:127\.0\.0\.1|localhost|www\.w3\.org|schema\.tauri\.app))[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s"'`<>)]*)?/gi;

  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const full = join(dir, name);
      const rel = relative(DIST, full).replace(/\\/g, '/');
      const st = statSync(full);
      if (st.isDirectory()) {
        // Vendor minified libs contain license comment links (e.g. maplibre.org/license) — scanned dynamically via Playwright
        if (rel === 'vendor') continue;
        walk(full);
      } else if (/\.(html|js|mjs|css)$/i.test(name)) {
        const raw = readFileSync(full, 'utf8');
        // Strip block and line comments before scanning URLs
        const clean = raw
          .replace(/<!--[\s\S]*?-->/g, '')
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
        cdnRe.lastIndex = 0;
        let m;
        while ((m = cdnRe.exec(clean)) !== null) {
          hits.push({ file: rel, url: m[0] });
        }
      }
    }
  };
  walk(DIST);
  return hits;
}

function validateTauriV2Config() {
  const confPath = resolve(ROOT, 'src-tauri/tauri.conf.json');
  const capPath = resolve(ROOT, 'src-tauri/capabilities/default.json');
  const cargoPath = resolve(ROOT, 'src-tauri/Cargo.toml');
  const mainRsPath = resolve(ROOT, 'src-tauri/src/main.rs');
  const libRsPath = resolve(ROOT, 'src-tauri/src/lib.rs');
  const buildRsPath = resolve(ROOT, 'src-tauri/build.rs');

  const requiredFiles = [confPath, capPath, cargoPath, mainRsPath, libRsPath, buildRsPath];
  const missing = requiredFiles.filter((p) => !existsSync(p)).map((p) => relative(ROOT, p));
  if (missing.length) {
    throw new Error(`Missing Tauri v2 files: ${missing.join(', ')}`);
  }

  const conf = JSON.parse(readFileSync(confPath, 'utf8'));
  const cap = JSON.parse(readFileSync(capPath, 'utf8'));
  const cargo = readFileSync(cargoPath, 'utf8');
  const mainRs = readFileSync(mainRsPath, 'utf8');

  const win0 = conf.app?.windows?.[0] || {};
  const csp = String(conf.app?.security?.csp || '');
  const checks = {
    hasProductName: Boolean(conf.productName),
    hasIdentifier: /^[a-z0-9-]+(\.[a-z0-9-]+)+$/i.test(conf.identifier || ''),
    frontendDistPointsToDist: conf.build?.frontendDist === '../dist',
    windowAdditionalBrowserArgsHasD3D11: String(win0.additionalBrowserArgs || '').includes('--use-angle=d3d11'),
    mainRsSetsWebView2D3D11Env: mainRs.includes('WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS') && mainRs.includes('--use-angle=d3d11'),
    windowsSubsystemHiddenInRelease: mainRs.includes('windows_subsystem = "windows"'),
    cspBlocksExternalOrigins: csp.includes("default-src 'self'") && !/https?:\/\//i.test(csp),
    cargoUsesTauriV2: /tauri\s*=\s*\{\s*version\s*=\s*"2"/.test(cargo) && /tauri-build\s*=\s*\{\s*version\s*=\s*"2"/.test(cargo),
    capabilityCoversMainWindow: Array.isArray(cap.windows) && cap.windows.includes('main')
  };

  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  return { ok: failed.length === 0, checks, failed };
}

function startDistServer() {
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const full = resolve(DIST, rel);
    if (!full.startsWith(DIST) || !existsSync(full) || statSync(full).isDirectory()) {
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

async function auditPagesRuntime(port) {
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

  const pages = [
    { path: 'index.html', waitFn: () => Boolean(document.getElementById('scenario-grid')?.children.length > 0) },
    { path: 'game.html', waitFn: () => Boolean(document.getElementById('scenario-grid')?.children.length > 0) },
    { path: 'doc-map.html', waitFn: () => Boolean(window.__SZ_DOCMAP__?.ready === true) },
    { path: 'doc-map-master.html', waitFn: () => Boolean(window.__SZ_DIRECTOR__?.ready === true) },
    { path: 'hd25d-three.html', waitFn: () => Boolean(window.__SZ_25D__?.ready === true) },
    { path: 'army-builder-pro.html', waitFn: () => Boolean(window.__SZ_PRO__?.ready === true) }
  ];

  const results = [];
  try {
    for (const p of pages) {
      const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();
      const externalRequests = [];
      const failedLocal = [];
      const consoleErrors = [];
      let localRequests = 0;

      page.on('request', (req) => {
        const u = req.url();
        if (/^(data:|blob:)/i.test(u)) return;
        if (/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(u)) {
          localRequests++;
        } else {
          externalRequests.push(u);
        }
      });
      page.on('response', (resp) => {
        if (resp.status() >= 400 && /^https?:\/\/(127\.0\.0\.1|localhost)/i.test(resp.url())) {
          failedLocal.push(`${resp.status()} ${resp.url()}`);
        }
      });
      page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
      page.on('pageerror', (e) => consoleErrors.push(e.message));

      await page.goto(`http://127.0.0.1:${port}/${p.path}`, { waitUntil: 'load', timeout: 60000 });
      await page.waitForFunction(p.waitFn, null, { timeout: 60000 });

      // For index.html, also click into a scenario briefing & start battle to verify zero runtime CDN calls in gameplay
      if (p.path === 'index.html') {
        const firstCard = await page.$('#scenario-grid .scenario-card, #scenario-grid button');
        if (firstCard) {
          await firstCard.click();
          await page.waitForTimeout(250);
          const startBtn = await page.$('#br-start-btn');
          if (startBtn && (await startBtn.isVisible())) {
            await startBtn.click();
            await page.waitForTimeout(500);
          }
        }
      }

      results.push({
        page: p.path,
        localRequests,
        externalRequests,
        failedLocal,
        consoleErrors,
        ok: externalRequests.length === 0 && failedLocal.length === 0 && consoleErrors.length === 0
      });
      await ctx.close();
    }
  } finally {
    await browser.close();
  }
  return results;
}

async function main() {
  const stageOnly = process.argv.includes('--stage-only');
  const distStats = stageDist();
  console.log(`[offline-audit] Staged dist/: ${distStats.totalFiles} files (${(distStats.totalBytes / (1024 * 1024)).toFixed(2)} MB)`);
  if (stageOnly) return;

  mkdirSync(ARTIFACTS, { recursive: true });
  const staticCdnHits = staticScanDistForCdns();
  const tauriAudit = validateTauriV2Config();
  const { server, port } = await startDistServer();
  let runtimePages = [];
  try {
    runtimePages = await auditPagesRuntime(port);
  } finally {
    server.close();
  }

  const ok =
    staticCdnHits.length === 0 &&
    tauriAudit.ok &&
    runtimePages.every((r) => r.ok);

  const report = {
    ok,
    distStats,
    staticCdnHits,
    tauriAudit,
    runtimePages
  };

  writeFileSync(join(ARTIFACTS, 'phase5_vkplay_audit.json'), JSON.stringify(report, null, 2));
  console.log('[offline-audit] REPORT:', JSON.stringify(report, null, 2));

  if (!ok) {
    process.exit(1);
  }
  console.log(`[offline-audit] PASS — 100% offline Web bundle (0 external requests across all ${runtimePages.length} apps) & Tauri v2 d3d11 config validated!`);
}

main().catch((err) => {
  console.error('[offline-audit] FAILED:', err);
  process.exit(1);
});

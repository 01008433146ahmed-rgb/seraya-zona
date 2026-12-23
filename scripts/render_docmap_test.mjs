#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 2 Verification: Deterministic 60 FPS Map Export
// Launches doc-map.html over local HTTP, verifies:
//   1. ZERO external network requests (100% offline assets & vendor libs)
//   2. Shared DEM cache deduplication (0 duplicate HTTP GETs per DEM tile)
//   3. Spatial-hash callouts have 0 pairwise overlaps (main + tactical lens)
//   4. Exports a 5-second 60 FPS video (300 frames) via setNow() + WebCodecs + mediabunny
//   5. Validates exact 300 frames and 60.0 fps via portable ffprobe
// ═══════════════════════════════════════════════════════════════════════

import http from 'node:http';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = resolve(import.meta.dirname, '..');
const ARTIFACTS = resolve(ROOT, '.research/artifacts');
const FFPROBE = resolve(ROOT, '.research/bin/ffprobe.exe');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.png': 'image/png',
  '.wasm': 'application/wasm'
};

function startLocalServer() {
  const demRequestCounts = new Map();
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const cleanRel = urlPath === '/' ? 'doc-map.html' : urlPath.replace(/^\/+/, '');
    const full = resolve(ROOT, cleanRel);
    if (!full.startsWith(ROOT) || !existsSync(full) || statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }

    if (cleanRel.startsWith('assets/docmap/dem/')) {
      demRequestCounts.set(cleanRel, (demRequestCounts.get(cleanRel) || 0) + 1);
    }

    const mime = MIME[extname(full).toLowerCase()] || 'application/octet-stream';
    res.writeHead(200, {
      'Content-Type': mime,
      'Cache-Control': 'public, max-age=3600'
    });
    createReadStream(full).pipe(res);
  });

  return new Promise((resolveServer) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolveServer({ server, port: addr.port, demRequestCounts });
    });
  });
}

async function main() {
  mkdirSync(ARTIFACTS, { recursive: true });
  const { server, port, demRequestCounts } = await startLocalServer();
  const externalRequests = [];
  const consoleErrors = [];

  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--enable-unsafe-swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist'
    ]
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await context.newPage();

    page.on('request', (req) => {
      const u = req.url();
      if (/^https?:\/\//i.test(u) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(u)) {
        externalRequests.push(u);
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => consoleErrors.push(err.message));

    console.log(`[docmap-test] Loading http://127.0.0.1:${port}/doc-map.html ...`);
    await page.goto(`http://127.0.0.1:${port}/doc-map.html`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__SZ_DOCMAP__ && (window.__SZ_DOCMAP__.ready === true || window.__SZ_DOCMAP__.error), null, {
      timeout: 60000
    });

    const bootState = await page.evaluate(() => ({
      ready: window.__SZ_DOCMAP__.ready,
      error: window.__SZ_DOCMAP__.error || null,
      powerFeatureCount: window.__SZ_DOCMAP__.powerFeatureCount,
      calloutStats: window.__SZ_DOCMAP__.getCalloutStats ? window.__SZ_DOCMAP__.getCalloutStats() : null
    }));

    if (!bootState.ready) {
      throw new Error(`doc-map failed to boot: ${bootState.error}`);
    }
    console.log('[docmap-test] Booted:', JSON.stringify(bootState));

    // Capture a preview screenshot for visual inspection / morning artifacts
    await page.screenshot({ path: join(ARTIFACTS, 'docmap_preview.png') });

    // Run deterministic 5-second 60 FPS video export (300 frames)
    console.log('[docmap-test] Exporting 300 frames @ 60 FPS via setNow() + WebCodecs + mediabunny...');
    const exportResult = await page.evaluate(async () => {
      return await window.__SZ_DOCMAP__.exportVideoBase64({
        totalFrames: 300,
        fps: 60,
        format: 'webm'
      });
    });

    const outVideoPath = join(ARTIFACTS, 'docmap_5s_60fps.webm');
    const buf = Buffer.from(exportResult.base64, 'base64');
    writeFileSync(outVideoPath, buf);

    // Inspect exported video with portable ffprobe (count exact decoded frames!)
    const ffprobeRaw = execFileSync(FFPROBE, [
      '-v', 'error',
      '-count_frames',
      '-select_streams', 'v:0',
      '-show_entries', 'stream=codec_name,width,height,r_frame_rate,avg_frame_rate,nb_read_frames:format=duration,size',
      '-of', 'json',
      outVideoPath
    ], { encoding: 'utf8', windowsHide: true });

    const probe = JSON.parse(ffprobeRaw);
    const stream = probe.streams?.[0] || {};
    const readFrames = Number(stream.nb_read_frames || 0);
    const durationSec = Number(probe.format?.duration || 0);

    // Compute actual FPS from frame count / duration and r_frame_rate
    const parseFrac = (f) => {
      if (!f || !String(f).includes('/')) return Number(f || 0);
      const [n, d] = String(f).split('/').map(Number);
      return d ? n / d : 0;
    };
    const rFps = parseFrac(stream.r_frame_rate);
    const avgFps = parseFrac(stream.avg_frame_rate);
    const effectiveFps = durationSec > 0 ? readFrames / durationSec : 0;

    // DEM cache deduplication audit
    let uniqueDemTiles = 0;
    let totalDemGets = 0;
    let duplicateDemGets = 0;
    for (const count of demRequestCounts.values()) {
      uniqueDemTiles++;
      totalDemGets += count;
      if (count > 1) duplicateDemGets += (count - 1);
    }

    const report = {
      videoPath: outVideoPath,
      videoBytes: buf.byteLength,
      exportStats: exportResult.stats,
      ffprobe: {
        codec: stream.codec_name,
        width: stream.width,
        height: stream.height,
        nb_read_frames: readFrames,
        r_frame_rate: stream.r_frame_rate,
        avg_frame_rate: stream.avg_frame_rate,
        rFps: Number(rFps.toFixed(3)),
        avgFps: Number(avgFps.toFixed(3)),
        effectiveFps: Number(effectiveFps.toFixed(3)),
        durationSec: Number(durationSec.toFixed(4))
      },
      demCacheAudit: {
        uniqueDemTiles,
        totalDemGets,
        duplicateDemGets,
        contourTilesBuilt: exportResult.stats.demContourTilesBuilt
      },
      externalRequests,
      consoleErrors
    };

    writeFileSync(join(ARTIFACTS, 'docmap_phase2_metrics.json'), JSON.stringify(report, null, 2));
    console.log('[docmap-test] METRICS:', JSON.stringify(report, null, 2));

    // Hard assertions
    if (readFrames !== 300) {
      throw new Error(`Expected exactly 300 frames, ffprobe read ${readFrames}`);
    }
    if (Math.abs(effectiveFps - 60.0) > 0.2 && Math.abs(avgFps - 60.0) > 0.2) {
      throw new Error(`Expected 60.0 fps, got effective=${effectiveFps}, avg=${avgFps}, r=${rFps}`);
    }
    if (duplicateDemGets > 0) {
      throw new Error(`Expected 0 duplicate DEM HTTP fetches, got ${duplicateDemGets}`);
    }
    if (exportResult.stats.maxCalloutOverlaps > 0 || exportResult.stats.maxLensCalloutOverlaps > 0) {
      throw new Error(`Callout spatial-hash overlap detected! main=${exportResult.stats.maxCalloutOverlaps}, lens=${exportResult.stats.maxLensCalloutOverlaps}`);
    }
    if (externalRequests.length > 0) {
      throw new Error(`External network requests detected during offline docmap run: ${externalRequests.join(', ')}`);
    }
    if (consoleErrors.length > 0) {
      throw new Error(`Console errors detected (${consoleErrors.length}): ${consoleErrors[0]}`);
    }

    console.log('[docmap-test] PASS — 300/300 frames @ 60.0 FPS, 0 duplicate DEM fetches, 0 callout overlaps, 0 external requests!');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('[docmap-test] FAILED:', err);
  process.exit(1);
});

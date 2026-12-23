#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 10 Soak & Memory Leak Audit (1000 Ticks + 10 Reloads)
// Uses Playwright + CDP (Performance.getMetrics / HeapProfiler):
//   1. Unit-tests VkPlayPlatformBridge chunking <= 4000 bytes, CRC32 & backup recovery
//   2. Spawns 216+ active 2.5D HD units, GPU Fog-of-War, three.quarks BatchedRenderer
//   3. Runs 1000 deterministic combat ticks with heavy node breaches & VFX bursts
//   4. Executes 10 full cycles: Army Builder -> change preset -> start battle -> dispose()
//   5. Verifies flat GPU memory (renderer.info.memory.geometries & textures) & bounded JS Heap
// ═══════════════════════════════════════════════════════════════════════

import http from 'node:http';
import { createReadStream, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { chromium } from 'playwright';
import {
  VkPlayPlatformBridge,
  MemoryStorageBackend,
  VK_STORAGE_CHUNK_MAX_BYTES
} from '../src/platform/vkplayBridge.js';

const ROOT = resolve(import.meta.dirname, '..');
const ARTIFACTS = resolve(ROOT, '.research/artifacts');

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

async function testVkPlayBridgeStorage() {
  const mem = new MemoryStorageBackend();
  const bridge = new VkPlayPlatformBridge({ storage: mem, env: {} });
  await bridge.init();

  // Build large realistic save (> 12 KB raw JSON -> forces multi-chunk <= 4000 bytes!)
  const largePayload = {
    campaign: 'kyiv_highway_2022',
    turn: 19,
    presets: Array.from({ length: 48 }, (_, i) => ({
      id: `preset_${i}`,
      name: `Штурмовая группа ${i} — Сектор ${i % 5}`,
      seed: 10000 + i * 7919,
      units: Array.from({ length: 14 }, (__, k) => ({
        uid: i * 100 + k,
        typeId: ['tnk', 'apc', 'fpv_fiber', 'mor', 'ew', 'inf'][k % 6],
        hp: 100 + ((i * 31 + k * 17) % 150),
        hash: `${(i * 9973 + k * 3571).toString(36)}_salt_${i}_${k}`
      }))
    }))
  };

  const saved = await bridge.saveSlot('campaign_slot_1', largePayload);
  if (saved.chunks < 2) throw new Error(`Expected multi-chunk save, got ${saved.chunks} chunks`);
  if (saved.maxChunkBytes > VK_STORAGE_CHUNK_MAX_BYTES) {
    throw new Error(`Chunk exceeded 4000 bytes: ${saved.maxChunkBytes}`);
  }

  const loadedClean = await bridge.loadSlot('campaign_slot_1');
  if (!loadedClean.ok || loadedClean.recoveredFromBackup || loadedClean.data.turn !== 19) {
    throw new Error('Clean loadSlot failed');
  }

  // Corrupt primary chunk #0 -> must detect CRC32 mismatch and recover automatically from _bak!
  mem._corruptKeyForTest('sz_campaign_slot_1_c0', 'CORRUPTED_BASE64_PAYLOAD_XXXX');
  const recovered = await bridge.loadSlot('campaign_slot_1');
  if (!recovered.ok || !recovered.recoveredFromBackup || recovered.data.presets.length !== 48) {
    throw new Error(`Backup recovery failed: ${JSON.stringify(recovered)}`);
  }

  return {
    runtime: bridge.runtime,
    chunks: saved.chunks,
    maxChunkBytes: saved.maxChunkBytes,
    crc32: saved.crc32,
    backupRecoveryVerified: true
  };
}

async function main() {
  mkdirSync(ARTIFACTS, { recursive: true });
  const bridgeAudit = await testVkPlayBridgeStorage();
  console.log('[soak-1000] VkPlayPlatformBridge storage audit PASS:', JSON.stringify(bridgeAudit));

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
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Performance.enable');

    const errors = [];
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    page.on('pageerror', (e) => errors.push(e.message));

    await page.goto(`http://127.0.0.1:${port}/hd25d-three.html?vfx=1&fog=1&soak=1`, { waitUntil: 'load', timeout: 60000 });
    await page.waitForFunction(() => window.__SZ_25D__?.ready === true, null, { timeout: 60000 });

    const getHeapMb = async () => {
      await cdp.send('HeapProfiler.collectGarbage').catch(() => {});
      const m = await cdp.send('Performance.getMetrics');
      const used = m.metrics.find((x) => x.name === 'JSHeapUsedSize')?.value || 0;
      return Number((used / (1024 * 1024)).toFixed(2));
    };

    // Part A: 1000 ticks soak with 216+ active units, quarks particles, and fog-of-war
    const soakRes = await page.evaluate(() => window.__SZ_25D__.runSoak1000Ticks(216, 1000));
    const heapAfterSoak = await getHeapMb();
    console.log('[soak-1000] 1000-tick combat soak complete:', JSON.stringify({ ...soakRes, heapAfterSoakMb: heapAfterSoak }));

    // Part B: 10 full reload cycles (Army Builder preset switch -> Battle -> dispose())
    const cycleSamples = [];
    for (let cycle = 1; cycle <= 10; cycle++) {
      const stats = await page.evaluate((c) => window.__SZ_25D__.runReloadCycle(c), cycle);
      const heapMb = await getHeapMb();
      cycleSamples.push({ cycle, ...stats, heapMb });
    }

    const first = cycleSamples[0];
    const last = cycleSamples[cycleSamples.length - 1];
    const geoDelta = last.afterDisposeGeometries - first.afterDisposeGeometries;
    const texDelta = last.afterDisposeTextures - first.afterDisposeTextures;
    const activeGeoDelta = last.activeGeometries - first.activeGeometries;
    const activeTexDelta = last.activeTextures - first.activeTextures;
    const heapGrowthMb = Number((last.heapMb - first.heapMb).toFixed(2));

    const report = {
      bridgeAudit,
      soak1000: { ...soakRes, heapAfterSoakMb: heapAfterSoak },
      reloadCycles10: {
        first,
        last,
        geoDeltaAfterDispose: geoDelta,
        texDeltaAfterDispose: texDelta,
        activeGeoDelta,
        activeTexDelta,
        heapGrowthMb,
        samples: cycleSamples
      },
      consoleErrors: errors
    };

    writeFileSync(join(ARTIFACTS, 'phase10_soak_memory_metrics.json'), JSON.stringify(report, null, 2));
    console.log('[soak-1000] SUMMARY:', JSON.stringify({
      units: soakRes.unitInstances,
      ticks: soakRes.ticks,
      drawCalls: soakRes.drawCalls,
      samplers: soakRes.activeFragmentSamplers,
      geoDelta,
      texDelta,
      activeGeoDelta,
      activeTexDelta,
      heapGrowthMb,
      errors: errors.length
    }, null, 2));

    if (soakRes.unitInstances < 200) throw new Error(`Expected >= 200 active units, got ${soakRes.unitInstances}`);
    if (soakRes.activeFragmentSamplers >= 16) throw new Error(`Sampler limit exceeded: ${soakRes.activeFragmentSamplers}`);
    if (last.afterDisposeGeometries > 0 || last.afterDisposeTextures > 0) {
      throw new Error(`GPU resource leak after dispose(): geometries=${last.afterDisposeGeometries}, textures=${last.afterDisposeTextures}`);
    }
    if (activeGeoDelta > 0 || activeTexDelta > 0) {
      throw new Error(`GPU resource growth across 10 reload cycles: geoDelta=${activeGeoDelta}, texDelta=${activeTexDelta}`);
    }
    if (heapGrowthMb > 25) {
      throw new Error(`Excessive JS heap growth across 10 cycles: +${heapGrowthMb} MB`);
    }
    if (errors.length > 0) throw new Error(`Console errors: ${errors.join('; ')}`);

    console.log('[soak-1000] PASS — 216 units × 1000 ticks + 10 dispose() reload cycles: 0 leaked GPU geometries/textures, flat memory!');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('[soak-1000] FAILED:', err);
  process.exit(1);
});

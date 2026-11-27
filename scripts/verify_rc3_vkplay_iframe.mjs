#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — RC3 VK PLAY IFRAME HANDSHAKE, BLOCKED STORAGE & UI VERIFY
// Strictly ONE Playwright Chromium instance (`d3d11`, `--no-proxy-server`,
// `windowsHide: true`), temporary static HTTP server serving `dist/` on
// `127.0.0.1:8766` (closed along with browser in `finally`).
//
// Verifies:
//   1. Launching `dist/index.html` inside a parent VK Games-like `<iframe>`
//      with `window.localStorage` and `window.sessionStorage` getters throwing
//      `DOMException('SecurityError')` (Edge Tracking Prevention / Safari ITP):
//      - `postMessage({ handler: 'VKWebAppInit', params: {}, type: 'vk-connect' })`
//        is sent on init AND resent on scene ready (`>= 2` messages captured).
//      - Title menu opens cleanly (`СЕРАЯ ЗОНА`), RU/EN toggle works via
//        in-memory storage fallback.
//      - ZERO `externalRequests`, ZERO `console.error`, ZERO `pageerror`.
//   2. RC3 UI Fix #1 — `ТОЧКА РАЗВЕДКИ` on Turn 2 after Satellite:
//      - Never marks an already-revealed tile with `revealCount === 0`.
//   3. RC3 UI Fix #2 — Mobile Reserve spawn on Turn 4:
//      - Never duplicates `⚠ РЕЗЕРВ ВРАГА [x,y]` and `⚠ РЕЗЕРВ ВРАГА`
//        simultaneously on screen.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST = path.resolve(ROOT, 'dist');

const HOST = '127.0.0.1';
const PORT = 8766;
const HOST_URL = `http://${HOST}:${PORT}/__vk_iframe_host.html`;

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mp3': 'audio/mpeg',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
  '.glb': 'model/gltf-binary',
  '.wasm': 'application/wasm'
};

const HOST_HTML = `<!DOCTYPE html>
<html lang="ru">
<head><meta charset="utf-8"><title>VK Games Host Harness</title></head>
<body style="margin:0;background:#000;overflow:hidden">
  <script>
    window.__capturedPostMessages = [];
    window.addEventListener('message', (ev) => {
      window.__capturedPostMessages.push(ev.data);
    });
  </script>
  <iframe id="vk-game-frame" src="/index.html?vk_app_id=51888888&vk_platform=desktop_web" style="width:1280px;height:720px;border:0;display:block"></iframe>
</body>
</html>`;

function startDistIframeServer() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    throw new Error('dist/index.html missing — run `npm.cmd run build:vkplay` first!');
  }
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    if (urlPath === '/__vk_iframe_host.html') {
      res.writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Cache-Control': 'no-store, no-cache, must-revalidate'
      });
      res.end(HOST_HTML);
      return;
    }
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const full = path.resolve(DIST, rel);
    if (!full.startsWith(DIST) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404, { 'Cache-Control': 'no-store' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store, no-cache, must-revalidate'
    });
    fs.createReadStream(full).pipe(res);
  });
  return new Promise((resolveServer, rejectServer) => {
    server.on('error', rejectServer);
    server.listen(PORT, HOST, () => resolveServer(server));
  });
}

async function waitFrames(frame, n = 6) {
  await frame.evaluate(
    (count) =>
      new Promise((resolve) => {
        let left = count;
        const step = () => (--left <= 0 ? resolve() : requestAnimationFrame(step));
        requestAnimationFrame(step);
      }),
    n
  );
}

async function main() {
  const t0 = Date.now();
  let server = null;
  let browser = null;

  try {
    server = await startDistIframeServer();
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

    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });

    // Simulate Edge Tracking Prevention / Safari ITP inside child iframe:
    // accessing window.localStorage or window.sessionStorage getter throws SecurityError!
    await context.addInitScript(() => {
      if (window.parent && window.parent !== window) {
        const deny = () => {
          throw new DOMException('Access is denied for this document (Edge Tracking Prevention)', 'SecurityError');
        };
        try {
          Object.defineProperty(window, 'localStorage', { get: deny, configurable: true });
        } catch {}
        try {
          Object.defineProperty(window, 'sessionStorage', { get: deny, configurable: true });
        } catch {}
      }
    });

    const page = await context.newPage();
    const externalRequests = [];
    const failedLocal = [];
    const consoleErrors = [];
    const pageErrors = [];
    let localRequests = 0;

    page.on('request', (req) => {
      const u = req.url();
      if (/^(data:|blob:)/i.test(u)) return;
      if (u.startsWith(`http://${HOST}:${PORT}/`) || u === `http://${HOST}:${PORT}`) {
        localRequests++;
      } else {
        externalRequests.push(u);
      }
    });
    page.on('response', (resp) => {
      if (resp.status() >= 400) failedLocal.push(`${resp.status()} ${resp.url()}`);
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    const resp = await page.goto(HOST_URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
    assert.equal(resp?.status(), 200, `Expected HTTP 200 for iframe host, got ${resp?.status()}`);

    const frameHandle = await page.waitForSelector('#vk-game-frame', { state: 'visible', timeout: 10000 });
    const gameFrame = await frameHandle.contentFrame();
    assert.ok(gameFrame, 'Could not access child iframe contentFrame');

    await gameFrame.waitForSelector('#menu-left-rail', { state: 'visible', timeout: 15000 });
    await gameFrame.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui && window.__gzDebugPlatform), { timeout: 15000 });
    await waitFrames(gameFrame, 10);

    // 1. Verify VKWebAppInit postMessage handshake (init + scene_ready) + blocked storage survival
    const capturedMessages = await page.evaluate(() => window.__capturedPostMessages || []);
    const vkInitMsgs = capturedMessages.filter(
      (m) => m && m.handler === 'VKWebAppInit' && m.type === 'vk-connect' && typeof m.params === 'object'
    );

    const iframeStatus = await gameFrame.evaluate(() => {
      let storageBlocked = false;
      try {
        void window.localStorage;
      } catch (e) {
        storageBlocked = e?.name === 'SecurityError';
      }
      const title = document.getElementById('title-heading')?.textContent?.trim() || '';
      const dbg = window.__gzDebugPlatform || {};
      return {
        storageBlocked,
        title,
        inIframe: dbg.inIframe,
        iframeInitSentCount: dbg.iframeInitSentCount,
        lastIframeInitStage: dbg.lastIframeInitStage
      };
    });

    // Verify RU -> EN -> RU toggle works cleanly via in-memory fallback with zero console errors
    await gameFrame.click('#title-lang-btn');
    await waitFrames(gameFrame, 3);
    const enTitle = await gameFrame.evaluate(() => document.getElementById('title-heading')?.textContent?.trim() || '');
    await gameFrame.click('#title-lang-btn');
    await waitFrames(gameFrame, 3);

    console.log('[rc3-iframe] 1. Handshake & Blocked Storage:', JSON.stringify({
      vkInitCount: vkInitMsgs.length,
      firstPayload: vkInitMsgs[0] || null,
      iframeStatus,
      enTitle
    }));

    assert.equal(iframeStatus.storageBlocked, true, 'Test harness must genuinely block localStorage with SecurityError');
    assert.ok(vkInitMsgs.length >= 2, `Expected >= 2 VKWebAppInit postMessages (init + scene_ready), got ${vkInitMsgs.length}`);
    assert.deepEqual(vkInitMsgs[0], { handler: 'VKWebAppInit', params: {}, type: 'vk-connect' });
    assert.equal(iframeStatus.title, 'СЕРАЯ ЗОНА', `Expected menu title "СЕРАЯ ЗОНА", got "${iframeStatus.title}"`);
    assert.equal(enTitle, 'GREY ZONE', `Expected EN menu title "GREY ZONE" after toggle under blocked storage, got "${enTitle}"`);

    // 2. Verify RC3 UI Fixes inside dist/ iframe:
    //    - Fix #1: Recon waypoint ("ТОЧКА РАЗВЕДКИ") on Turn 2 after Satellite NEVER targets revealCount === 0
    //    - Fix #2: Reserve spawn on Turn 4 NEVER renders duplicate red plaques simultaneously
    const uiFixes = await gameFrame.evaluate(async () => {
      const loop = window.__gzLoop;
      const wait4 = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));
      loop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'parity',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait4();
      const s = loop.state;
      const rec = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'rec');

      // 2a. Turn 2 after Satellite: clear all fog around reachable recon radius -> waypoint MUST vanish!
      s.turn = 2;
      for (let y = 0; y < s.height; y++) {
        for (let x = 0; x < s.width; x++) {
          if (s.fog?.player?.[y]) s.fog.player[y][x] = 0;
        }
      }
      loop._recomputeHighlights();
      await wait4();
      const waypointWhenAllRevealed = loop.uiState.recommendedReconTile;
      const markerWhenAllRevealed = window.__gzDebugOverlay?.reconTargetMarker || null;

      // Now add a small northern fog patch within recon radius of a reachable tile -> waypoint MUST have revealCount > 0!
      if (rec) {
        const fx = Math.min(s.width - 2, Math.max(1, rec.x));
        const fy = Math.max(1, rec.y - 6);
        if (s.fog?.player?.[fy]) s.fog.player[fy][fx] = 1;
        if (s.fog?.player?.[fy + 1]) s.fog.player[fy + 1][fx] = 1;
      }
      loop._recomputeHighlights();
      await wait4();
      const waypointWithFog = loop.uiState.recommendedReconTile;

      // 2b. Turn 4 Mobile Reserve spawn: while arrival ping is active, flank-edge plaque MUST NOT duplicate!
      s.turn = 4;
      s.reserveTriggered = true;
      s.reserveTriggerTurn = 4;
      s.reserveSpawnCoords = [{ uid: 998, typeId: 'tnk', x: 17, y: 9 }];
      loop.renderer.spawnReservePing(17, 9, 3800, '⚠ РЕЗЕРВ ВРАГА [17,9]');
      await wait4();
      const duringPingSnap = {
        reservePingActive: Boolean(loop.renderer?._lastTelemetrySnapshot?.reservePingActive),
        reservePingLabel: loop.renderer?._lastTelemetrySnapshot?.reservePingLabel || '',
        reserveFlankMarkerVisible: Boolean(window.__gzDebugOverlay?.reserveFlankMarkerVisible)
      };

      // After arrival ping expires, single 1-turn flank marker takes over cleanly
      loop.renderer._reservePings = [];
      await wait4();
      const afterPingSnap = {
        reservePingActive: Boolean(loop.renderer?._lastTelemetrySnapshot?.reservePingActive),
        reserveFlankMarkerVisible: Boolean(window.__gzDebugOverlay?.reserveFlankMarkerVisible),
        reserveFlankMarkerLabel: window.__gzDebugOverlay?.reserveFlankMarkerLabel || ''
      };

      return {
        waypointWhenAllRevealed,
        markerWhenAllRevealed,
        waypointWithFog,
        duringPingSnap,
        afterPingSnap
      };
    });

    console.log('[rc3-iframe] 2. RC3 UI Fixes:', JSON.stringify(uiFixes));
    assert.equal(uiFixes.waypointWhenAllRevealed, null, 'Recon waypoint must be null when all tiles have revealCount === 0');
    assert.equal(uiFixes.markerWhenAllRevealed, null, 'Recon waypoint marker must NOT draw when revealCount === 0');
    assert.ok(uiFixes.waypointWithFog && uiFixes.waypointWithFog.revealCount > 0, `Expected recon waypoint with revealCount > 0, got ${JSON.stringify(uiFixes.waypointWithFog)}`);
    assert.equal(uiFixes.duringPingSnap.reservePingActive, true, 'Reserve arrival ping must be active during spawn');
    assert.equal(uiFixes.duringPingSnap.reserveFlankMarkerVisible, false, 'Reserve flank-edge plaque must NOT duplicate while arrival ping is active');
    assert.equal(uiFixes.afterPingSnap.reservePingActive, false, 'Arrival ping should be inactive after expiry');
    assert.equal(uiFixes.afterPingSnap.reserveFlankMarkerVisible, true, 'Single 1-turn flank-edge marker must show after arrival ping fades');

    // 3. RC3.1 Rate-Limit & Local-First Autosave Audit (mocked VKWebAppStorageSet):
    //    - In-battle _autosaveActiveMatch() writes locally ONLY (0 VKWebAppStorageSet bursts)
    //    - Concurrent cloud saves serialize strictly (maxInFlight === 1)
    //    - Consecutive VKWebAppStorageSet calls have >= 350 ms pause
    //    - Every chunk <= 4000 bytes, and primary CRC32 manifest (_meta) is written STRICTLY LAST
    const rateLimitAudit = await gameFrame.evaluate(async () => {
      const loop = window.__gzLoop;
      const enc = new TextEncoder();
      const cloudMap = new Map();
      const events = [];
      let inFlight = 0;
      let maxInFlight = 0;

      window.vkBridge = {
        async send(method, params = {}) {
          if (method === 'VKWebAppInit') return { result: true };
          if (method === 'VKWebAppStorageSet') {
            const startMs = Date.now();
            inFlight++;
            if (inFlight > maxInFlight) maxInFlight = inFlight;
            const key = String(params.key || '');
            const value = String(params.value || '');
            const bytes = enc.encode(value).byteLength;
            // Small async latency to expose any concurrent burst immediately
            await new Promise((r) => setTimeout(r, 15));
            cloudMap.set(key, value);
            const endMs = Date.now();
            inFlight--;
            events.push({ key, bytes, startMs, endMs, value });
            return { result: true };
          }
          if (method === 'VKWebAppStorageGet') {
            const keys = (params.keys || []).map((k) => ({ key: k, value: cloudMap.has(k) ? cloudMap.get(k) : '' }));
            return { keys };
          }
          return { result: true };
        }
      };

      const syncVk = window.__gzDebugPlatform.syncBridge();

      // 3a. Trigger 3 rapid in-battle autosaves -> MUST NOT emit any VKWebAppStorageSet calls!
      loop._autosaveActiveMatch();
      loop._autosaveActiveMatch();
      loop._autosaveActiveMatch();
      await new Promise((r) => setTimeout(r, 80));
      const autosaveVkSetCalls = events.length;

      // 3b. Fire TWO concurrent cloud saves (multi-chunk active_match + profile) to verify
      //     strict serialization, >= 350ms spacing, <= 4000B chunks, and CRC32 _meta strictly LAST.
      const multiChunkPayload = {
        v: 2,
        scenarioId: loop.state?.scenarioId || 'bakhmut',
        turn: loop.state?.turn || 4,
        entropy: Array.from({ length: 320 }, (_, i) => `k${i}_${((i * 2654435761) >>> 0).toString(36)}_${((i * 2246822519) >>> 0).toString(36)}`).join('|')
      };
      const profilePayload = {
        v: 1,
        lang: 'ru',
        completed: { bakhmut: { stars: 3, bestTurns: 6 } }
      };

      const [matchSaveRes, profileSaveRes] = await Promise.all([
        window.__gzDebugPlatform.saveCloudSlot('active_match', multiChunkPayload),
        window.__gzDebugPlatform.saveCloudSlot('profile', profilePayload)
      ]);

      // Compute consecutive gaps between calls
      const gapStartToStartMs = [];
      const gapEndToStartMs = [];
      for (let i = 1; i < events.length; i++) {
        gapStartToStartMs.push(events[i].startMs - events[i - 1].startMs);
        gapEndToStartMs.push(events[i].startMs - events[i - 1].endMs);
      }

      const matchEvents = events.filter((e) => e.key.startsWith('sz_active_match'));
      const profileEvents = events.filter((e) => e.key.startsWith('sz_profile'));
      const matchLast = matchEvents[matchEvents.length - 1] || null;
      const profileLast = profileEvents[profileEvents.length - 1] || null;
      const matchLastMeta = matchLast ? JSON.parse(matchLast.value) : null;
      const profileLastMeta = profileLast ? JSON.parse(profileLast.value) : null;

      // Verify clean readback via cloud load
      const loadBack = await window.__gzDebugPlatform.loadCloudSlot('active_match');

      // Teardown mock vkBridge
      delete window.vkBridge;
      const syncLocal = window.__gzDebugPlatform.syncBridge();

      return {
        syncVk,
        syncLocal,
        autosaveVkSetCalls,
        totalVkSetCalls: events.length,
        maxInFlight,
        maxBytes: events.reduce((m, e) => Math.max(m, e.bytes), 0),
        minGapStartToStartMs: gapStartToStartMs.length ? Math.min(...gapStartToStartMs) : null,
        minGapEndToStartMs: gapEndToStartMs.length ? Math.min(...gapEndToStartMs) : null,
        matchChunks: matchSaveRes.chunks,
        matchCrc32: matchSaveRes.crc32,
        matchKeys: matchEvents.map((e) => e.key),
        matchLastKey: matchLast?.key || null,
        matchLastCrc32: matchLastMeta?.crc32 || null,
        profileKeys: profileEvents.map((e) => e.key),
        profileLastKey: profileLast?.key || null,
        profileLastCrc32: profileLastMeta?.crc32 || null,
        profileCrc32: profileSaveRes.crc32,
        loadBackOk: Boolean(loadBack?.ok && loadBack?.data?.entropy === multiChunkPayload.entropy)
      };
    });

    console.log('[rc3-iframe] 3. RC3.1 Rate-Limit & CRC32-Last Audit:', JSON.stringify(rateLimitAudit));
    assert.equal(rateLimitAudit.syncVk.storageBackend, 'vkBridge', 'Expected vkBridge backend when mock vkBridge attached');
    assert.equal(rateLimitAudit.autosaveVkSetCalls, 0, `In-battle _autosaveActiveMatch must NOT burst VKWebAppStorageSet (got ${rateLimitAudit.autosaveVkSetCalls})`);
    assert.equal(rateLimitAudit.maxInFlight, 1, `Expected strictly sequential VKWebAppStorageSet (maxInFlight === 1), got ${rateLimitAudit.maxInFlight}`);
    assert.ok(rateLimitAudit.matchChunks >= 2, `Expected multi-chunk cloud save (>= 2 chunks), got ${rateLimitAudit.matchChunks}`);
    assert.ok(rateLimitAudit.maxBytes <= 4000, `VKWebAppStorageSet exceeded 4000 bytes: ${rateLimitAudit.maxBytes}`);
    assert.ok(rateLimitAudit.minGapEndToStartMs >= 350, `Expected >= 350ms pause between VKWebAppStorageSet calls, got ${rateLimitAudit.minGapEndToStartMs}ms`);
    assert.ok(rateLimitAudit.minGapStartToStartMs >= 350, `Expected >= 350ms interval between VKWebAppStorageSet starts, got ${rateLimitAudit.minGapStartToStartMs}ms`);
    assert.equal(rateLimitAudit.matchLastKey, 'sz_active_match_meta', `Expected CRC32 manifest sz_active_match_meta STRICTLY LAST, got ${rateLimitAudit.matchLastKey}`);
    assert.equal(rateLimitAudit.matchLastCrc32, rateLimitAudit.matchCrc32, 'Final sz_active_match_meta CRC32 mismatch');
    assert.equal(rateLimitAudit.profileLastKey, 'sz_profile_meta', `Expected CRC32 manifest sz_profile_meta STRICTLY LAST, got ${rateLimitAudit.profileLastKey}`);
    assert.equal(rateLimitAudit.profileLastCrc32, rateLimitAudit.profileCrc32, 'Final sz_profile_meta CRC32 mismatch');
    assert.equal(rateLimitAudit.loadBackOk, true, 'Cloud loadBack verification failed');

    console.log('[rc3-iframe] 4. Network & Console Audit:', JSON.stringify({
      localRequests,
      externalRequests,
      failedLocal,
      consoleErrors,
      pageErrors
    }));
    assert.equal(externalRequests.length, 0, `Forbidden external requests: ${JSON.stringify(externalRequests)}`);
    assert.equal(failedLocal.length, 0, `Local HTTP errors: ${JSON.stringify(failedLocal)}`);
    assert.equal(consoleErrors.length, 0, `Console errors under blocked storage: ${JSON.stringify(consoleErrors)}`);
    assert.equal(pageErrors.length, 0, `Page errors under blocked storage: ${JSON.stringify(pageErrors)}`);

    console.log(`ALL RC3/RC3.1 VK PLAY IFRAME, UI & RATE-LIMIT CHECKS PASSED in ${((Date.now() - t0) / 1000).toFixed(2)}s (0 errors, 0 external requests)`);
  } finally {
    if (browser) await browser.close();
    if (server) await new Promise((resolveClose) => server.close(resolveClose));
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

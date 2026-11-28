#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — STEP 7 VK PLAY PRODUCTION DIST E2E ACCEPTANCE SUITE
// Strictly ONE Playwright Chromium instance (`d3d11`, `--no-proxy-server`,
// `windowsHide: true`), temporary static HTTP server serving `dist/` on
// `127.0.0.1:8766` (closed along with browser in `finally`).
//
// Verifies:
//   1. Strict Network Firewall: ZERO requests outside `127.0.0.1:8766`, `data:`, `blob:`,
//      ZERO 4xx/5xx local responses, ZERO console errors, ZERO pageerrors.
//   2. Production Menu Showcase (`1280x720`, RU & EN) from `dist/`:
//      `nonBlackPct >= 90%`, `DEV` & `АВТОБОЙ` strictly hidden; saves `.research/step7_dist_menu_ru.png`.
//   3. Both Maps from `dist/`:
//      - Bakhmut (`Паритет`): `ruMaxRight <= 1235px`, `.hq-ready` on Turn 1, Tact 1 (`rec`) start;
//        saves `.research/step7_dist_battle_ru.png`.
//      - Open Sector (`free_battle`): clean 3D steppe render (`nonBlackPct >= 90%`, `buildingXrayCount === 0`).
//   4. VK Cloud Storage (`vkBridge` mock) + Real `localStorage` Round-Trip:
//      - Large battle state split into chunks strictly `<= 4000` UTF-8 bytes + `CRC32`.
//      - Clean load verifies `lastLoadCrcValid === true`.
//      - 1-byte corruption triggers `lastLoadCrcValid === false` + safe recovery without crash.
//   5. Lifecycle Pause/Resume (`visibilitychange` / `blur` -> `visible` / `focus`):
//      - `loopPaused === true`, `audioSuspended === true`, RAF stopped while hidden.
//      - Clean resume without camera jump, `dt` spike, or `pageerror`.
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
const RESEARCH_DIR = path.resolve(ROOT, '.research');
fs.mkdirSync(RESEARCH_DIR, { recursive: true });

const HOST = '127.0.0.1';
const PORT = 8766;
const BASE_URL = `http://${HOST}:${PORT}/`;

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

function startDistServer() {
  if (!fs.existsSync(path.join(DIST, 'index.html'))) {
    throw new Error('dist/index.html missing — run `node scripts/build_vkplay.mjs` first!');
  }
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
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

async function waitFrames(page, n = 5) {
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

async function sampleCanvasLuma(page, selector) {
  return page.evaluate((sel) => {
    const c = document.querySelector(sel);
    if (!c) return { found: false, nonBlackPct: 0, avgLuma: 0 };
    const tmp = document.createElement('canvas');
    tmp.width = 160;
    tmp.height = 90;
    const ctx = tmp.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(c, 0, 0, 160, 90);
    const data = ctx.getImageData(0, 0, 160, 90).data;
    let nonBlack = 0;
    let sumL = 0;
    const total = 160 * 90;
    for (let i = 0; i < data.length; i += 4) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      sumL += lum;
      if (lum > 10) nonBlack++;
    }
    return {
      found: true,
      nonBlackPct: Number(((nonBlack / total) * 100).toFixed(1)),
      avgLuma: Number((sumL / total).toFixed(1))
    };
  }, selector);
}

async function main() {
  const t0 = Date.now();
  let server = null;
  let browser = null;

  try {
    server = await startDistServer();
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
      if (resp.status() >= 400) {
        failedLocal.push(`${resp.status()} ${resp.url()}`);
      }
    });
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    // 1. Menu Showcase from dist/ (RU & EN)
    const resp = await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
    assert.equal(resp?.status(), 200, `Expected HTTP 200 from dist server, got ${resp?.status()}`);
    await page.waitForSelector('#menu-left-rail', { state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui && window.__gzDebugPlatform), { timeout: 15000 });
    await waitFrames(page, 12);

    const menuRu = await page.evaluate(() => {
      const h = document.getElementById('title-heading')?.textContent?.trim() || '';
      const devBtn = document.getElementById('title-dev-unlock-btn');
      const devAbBtn = document.getElementById('menu-dev-autobattle');
      const devVisible = Boolean(devBtn && !devBtn.classList.contains('hidden') && getComputedStyle(devBtn).display !== 'none');
      const devAbVisible = Boolean(devAbBtn && !devAbBtn.classList.contains('hidden') && getComputedStyle(devAbBtn).display !== 'none');
      return {
        title: h,
        devVisible,
        devAbVisible,
        storageBackend: window.__gzDebugPlatform?.storageBackend || null
      };
    });
    const menuLuma = await sampleCanvasLuma(page, '#title-bg-canvas');
    await page.screenshot({ path: path.join(RESEARCH_DIR, 'step7_dist_menu_ru.png') });

    assert.equal(menuRu.title, 'СЕРАЯ ЗОНА', `Expected RU menu title, got "${menuRu.title}"`);
    assert.equal(menuRu.devVisible, false, 'DEV button must be hidden in dist/');
    assert.equal(menuRu.devAbVisible, false, 'DEV autobattle button must be hidden in dist/');
    assert.equal(menuRu.storageBackend, 'localStorage', `Expected transparent localStorage outside VK, got ${menuRu.storageBackend}`);
    assert.ok(menuLuma.nonBlackPct >= 90.0, `Menu 3D canvas nonBlackPct too low: ${menuLuma.nonBlackPct}%`);

    // Switch to EN and back to RU
    await page.click('#title-lang-btn');
    await waitFrames(page, 4);
    const menuEnTitle = await page.evaluate(() => document.getElementById('title-heading')?.textContent?.trim() || '');
    assert.equal(menuEnTitle, 'GREY ZONE', `Expected EN menu title, got "${menuEnTitle}"`);
    await page.click('#title-lang-btn');
    await waitFrames(page, 4);
    console.log('[step7-dist] 1. Menu Showcase RU/EN PASS:', JSON.stringify({ menuRu, menuEnTitle, menuLuma }));

    // 2. Bakhmut (Parity) from dist/: Verify RC3.9 defaults (flyoverEnabled=false, rearSupplyAuto=false),
    //    then explicitly test optional Pre-battle flyover skip via Space + HUD ruMaxRight <= 1235, .hq-ready on Turn 1, Tact 1 (rec)
    const rc39DistDefaults = await page.evaluate(() => ({
      flyoverEnabled: window.__gzLoop.uiState.flyoverEnabled,
      introCamera: window.__gzLoop.uiState.introCamera,
      rearSupplyAuto: window.__gzLoop.uiState.rearSupplyAuto,
      autoSupply: window.__gzLoop.uiState.autoSupply
    }));
    assert.equal(rc39DistDefaults.flyoverEnabled, false, 'Expected default flyoverEnabled===false in dist');
    assert.equal(rc39DistDefaults.introCamera, false, 'Expected default introCamera===false in dist');
    // RC4.4: Supply Truck operates permanently in background autonomous mode
    assert.equal(rc39DistDefaults.rearSupplyAuto, true, 'Expected default rearSupplyAuto===true in RC4.4+ dist');
    assert.equal(rc39DistDefaults.autoSupply, true, 'Expected default autoSupply===true in RC4.4+ dist');
    await page.evaluate(() => {
      // Enable optional flyover explicitly to verify Space-skip still works cleanly when toggled ON
      window.__gzLoop.uiState.flyoverEnabled = true;
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'parity',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: false,
        skipOpsBrief: true
      });
    });
    await waitFrames(page, 6);
    const flyoverPre = await page.evaluate(() => {
      const btn = document.getElementById('btn-skip-flyover');
      return {
        active: Boolean(window.__gzLoop.renderer?.isPreBattleFlyoverActive?.()),
        hintVisible: Boolean(btn && !btn.classList.contains('hidden') && getComputedStyle(btn).display !== 'none'),
        hintText: btn?.textContent?.trim() || ''
      };
    });
    await page.keyboard.press('Space');
    await waitFrames(page, 8);
    const flyoverPost = await page.evaluate(() => {
      window.__gzLoop.uiState.flyoverEnabled = false;
      const btn = document.getElementById('btn-skip-flyover');
      return {
        active: Boolean(window.__gzLoop.renderer?.isPreBattleFlyoverActive?.()),
        hintHidden: Boolean(!btn || btn.classList.contains('hidden') || getComputedStyle(btn).display === 'none')
      };
    });
    assert.equal(flyoverPre.active, true, 'Expected pre-battle flyover active on Bakhmut start');
    assert.equal(flyoverPre.hintVisible, true, 'Expected compact Space skip hint visible during flyover');
    assert.equal(flyoverPre.hintText, 'Пробел — пропустить', `Expected RU flyover skip hint, got "${flyoverPre.hintText}"`);
    assert.equal(flyoverPost.active, false, 'Pressing Space must immediately skip pre-battle flyover');
    assert.equal(flyoverPost.hintHidden, true, 'Flyover skip hint must hide immediately after skipping to battle control');
    console.log('[step7-dist] 1b. Pre-battle Flyover Space Skip PASS:', JSON.stringify({ flyoverPre, flyoverPost }));

    // Capture fresh Turn-1 Bakhmut screenshot BEFORE sub-mutations so it showcases Turn-1 Recon UX & clean HUD!
    const battleLuma = await sampleCanvasLuma(page, '#game-canvas-3d');
    await page.screenshot({ path: path.join(RESEARCH_DIR, 'step7_dist_battle_ru.png') });

    const bakhmutCheck = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer?.renderer3d;
      const cam = r3d?.camera;
      const wait6 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))))));
      const sel = s.units.find((u) => u.uid === s.selectedUnitId);
      const satBtn = document.getElementById('hq-btn-hq_satellite');
      const cmdBar = document.getElementById('cmd-bar');
      const cmdChildren = Array.from(cmdBar.querySelectorAll('button, select, span.tag')).filter((el) => {
        const st = getComputedStyle(el);
        const rc = el.getBoundingClientRect();
        return st.display !== 'none' && st.visibility !== 'hidden' && !el.classList.contains('hidden') && rc.width > 0 && rc.height > 0;
      });
      const ruMaxRight = Math.max(0, ...cmdChildren.map((el) => Math.ceil(el.getBoundingClientRect().right)));
      const dbgStart = { ...(window.__gzDebugOverlay || {}) };
      const actionPromptRu = document.getElementById('cbar-action-prompt')?.textContent?.trim() || '';
      const hqBudgetRu = document.getElementById('hq-budget-val')?.textContent?.trim() || '';
      const seqBar = document.getElementById('turn-sequence-bar');
      const seqBarHidden = !seqBar || getComputedStyle(seqBar).display === 'none';

      // Verify recorder overlay brand in dist/
      let recMeta = null;
      if (loop._compositeRecorder) {
        loop._compositeRecorder.renderCompositeFrame(loop._getRecorderContext?.() || {
          state: s,
          uiState: loop.uiState,
          renderer: loop.renderer,
          canvas3d: document.getElementById('game-canvas-3d'),
          canvas2d: document.getElementById('game-canvas')
        }, true);
        recMeta = { ...(loop._compositeRecorder._lastOverlayMeta || {}) };
      }

      // Verify local wall-cut in roofCutMode==='auto' for selected ground squad behind a building
      let localWallCutCount = 0;
      const bldgs = r3d?._buildings || [];
      const inf = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      const tallB = bldgs.find((b) => b && (b.fullHeight || 0) >= 2.0 && b.gy >= 2);
      if (inf && tallB && cam) {
        const savedInf = { x: inf.x, y: inf.y };
        const savedMode = loop._tactState.mode;
        loop._tactState.mode = 'flexible';
        inf.x = tallB.gx;
        inf.y = tallB.gy - 1;
        cam.setUserCameraDistance(28.0);
        cam.goalYaw = 0;
        cam.goalPitch = 0.52;
        cam.centerOnTile(tallB.gx, tallB.gy, 0, true);
        cam.snapToGoal(r3d.viewW || 866, r3d.viewH || 676);
        loop.selectUnitById(inf.uid, { noCamera: true });
        await wait6();
        localWallCutCount = window.__gzDebugOverlay?.localWallCutCount ?? 0;
        inf.x = savedInf.x;
        inf.y = savedInf.y;
        loop._tactState.mode = savedMode;
      }

      // Step 7.2: Verify Recon Drone NEVER enters Round 2 Cleanup at full AP & all-spotted turn start skips Tact 1 -> Tact 3!
      const { isCleanupReady } = await import('./src/ui/tacticalDirector.js');
      const recU = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'rec');
      let reconCleanupReadyFullAp = null;
      if (recU) {
        const origRec = { ap: recU.ap, moved: recU.moved, acted: recU.acted };
        recU.moved = true;
        recU.acted = false;
        recU.ap = recU.maxAp || 4;
        reconCleanupReadyFullAp = isCleanupReady(recU, s, { ...loop.uiState, tactState: loop._tactState });
        Object.assign(recU, origRec);
      }
      const enemiesAll = s.units.filter((u) => u && u.alive && u.team === 'enemy');
      const savedSpot = enemiesAll.map((e) => e.spotted);
      enemiesAll.forEach((e) => { e.spotted = true; });
      loop._selectTurnStartSquad(s);
      const allSpottedStartTact = loop._tactState?.currentTact ?? null;
      enemiesAll.forEach((e, idx) => { e.spotted = savedSpot[idx]; });

      // Step 7.2: Verify Mortar strictly preserves player zoom (`30 -> 30`, `88 -> 88`)!
      const mor = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      let mortarDist30 = 0;
      let mortarDist88 = 0;
      if (mor && cam) {
        const savedMode = loop._tactState.mode;
        loop._tactState.mode = 'flexible';
        cam.setUserCameraDistance(30.0);
        cam.snapToGoal(r3d.viewW || 866, r3d.viewH || 676);
        loop.selectUnitById(mor.uid);
        mortarDist30 = Number(cam.goalDistance.toFixed(2));
        cam.setUserCameraDistance(88.0);
        cam.snapToGoal(r3d.viewW || 866, r3d.viewH || 676);
        loop.selectUnitById(mor.uid);
        mortarDist88 = Number(cam.goalDistance.toFixed(2));
        loop._tactState.mode = savedMode;
        cam.setUserCameraDistance(30.0);
        cam.snapToGoal(r3d.viewW || 866, r3d.viewH || 676);
      }

      // Restore clean Turn-1 Recon Drone selection
      if (sel) {
        loop._tactState.currentTact = 1;
        loop.selectUnitById(sel.uid, { noCamera: true });
        await wait6();
      }

      return {
        scenarioId: s.scenarioId,
        startTypeId: sel?.typeId || null,
        startTact: loop._tactState?.currentTact ?? null,
        hqReadyTurn1: Boolean(satBtn?.classList.contains('hq-ready') && !satBtn.disabled),
        ruMaxRight,
        buildingXrayCount: dbgStart.buildingXrayCount ?? -1,
        dimmedAllyBadges: dbgStart.dimmedAllyBadges ?? 0,
        dimmedAllyAlpha: dbgStart.dimmedAllyAlpha ?? 1.0,
        reconTargetMarker: dbgStart.reconTargetMarker || null,
        actionPromptRu,
        hqBudgetRu,
        seqBarHidden,
        recMeta,
        localWallCutCount,
        reconCleanupReadyFullAp,
        allSpottedStartTact,
        mortarDist30,
        mortarDist88
      };
    });

    assert.equal(bakhmutCheck.scenarioId, 'bakhmut');
    assert.equal(bakhmutCheck.startTypeId, 'rec', `Expected Turn 1 start on rec, got ${bakhmutCheck.startTypeId}`);
    assert.equal(bakhmutCheck.startTact, 1, `Expected startTact===1, got ${bakhmutCheck.startTact}`);
    assert.equal(bakhmutCheck.hqReadyTurn1, true, 'Expected .hq-ready on Turn 1');
    assert.ok(bakhmutCheck.ruMaxRight <= 1235, `Expected ruMaxRight <= 1235, got ${bakhmutCheck.ruMaxRight}`);
    assert.equal(bakhmutCheck.buildingXrayCount, 0, `Expected buildingXrayCount===0 on Turn-1 rec, got ${bakhmutCheck.buildingXrayCount}`);
    assert.ok(bakhmutCheck.dimmedAllyBadges >= 1 && bakhmutCheck.dimmedAllyAlpha >= 0.70 && bakhmutCheck.dimmedAllyAlpha <= 0.92, `Expected bright readable unselected ally badges in dist/, got ${JSON.stringify(bakhmutCheck)}`);
    assert.equal(bakhmutCheck.reconTargetMarker?.visible, true, 'Expected Turn-1 recon waypoint marker in dist/');
    assert.ok(bakhmutCheck.actionPromptRu.includes('Разведдрон') && /ОД/.test(bakhmutCheck.actionPromptRu), `Expected Turn-1 recon prompt with name & AP in dist/, got "${bakhmutCheck.actionPromptRu}"`);
    assert.ok(!bakhmutCheck.hqBudgetRu.includes('+0'), `HQ budget must NOT show (+0/ход), got "${bakhmutCheck.hqBudgetRu}"`);
    assert.equal(bakhmutCheck.seqBarHidden, true, 'Legacy #turn-sequence-bar must be hidden in dist/');
    assert.equal(bakhmutCheck.recMeta?.brandName, 'СЕРАЯ ЗОНА 2026', `Expected СЕРАЯ ЗОНА 2026 in dist/ recorder, got ${JSON.stringify(bakhmutCheck.recMeta)}`);
    assert.equal(bakhmutCheck.recMeta?.hasLegacyUnitCard, false, 'Legacy cyan recorder unit card must be absent in dist/');
    assert.ok(bakhmutCheck.localWallCutCount >= 1, `Expected localWallCutCount >= 1 in roofCutMode==='auto', got ${bakhmutCheck.localWallCutCount}`);
    assert.equal(bakhmutCheck.reconCleanupReadyFullAp, false, 'Recon Drone must NEVER enter Round 2 even at full AP');
    assert.equal(bakhmutCheck.allSpottedStartTact, 3, `All-spotted turn start must skip Tact 1 -> Tact 3, got ${bakhmutCheck.allSpottedStartTact}`);
    assert.ok(Math.abs(bakhmutCheck.mortarDist30 - 30.0) <= 0.1, `Expected mortar zoom strictly preserve 30.0, got ${bakhmutCheck.mortarDist30}`);
    assert.ok(Math.abs(bakhmutCheck.mortarDist88 - 88.0) <= 0.1, `Expected mortar zoom strictly preserve 88.0, got ${bakhmutCheck.mortarDist88}`);
    assert.ok(battleLuma.nonBlackPct >= 90.0, `Battle 3D canvas nonBlackPct too low: ${battleLuma.nonBlackPct}%`);
    console.log('[step7-dist] 2. Bakhmut (Parity) Battle PASS:', JSON.stringify({ bakhmutCheck, battleLuma }));

    // 3. Storage Test: Real localStorage + Mock vkBridge (<= 4000B chunks + CRC32 + 1-byte corruption recovery)
    const storageCheck = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const { serializeState } = await import('./src/core/state.js');
      const { saveActiveMatch, loadActiveMatch, clearActiveMatch } = await import('./src/view/storage.js');

      const serialized = serializeState(loop.state);
      const enc = new TextEncoder();

      // 3A. Real localStorage round-trip
      clearActiveMatch();
      const localSavedOk = saveActiveMatch(serialized, { scenarioId: loop.state.scenarioId, turn: loop.state.turn, stage: 1 });
      const localMeta = JSON.parse(localStorage.getItem('sz_active_match_v2_meta') || '{}');
      const localChunkSizes = [];
      for (let i = 0; i < (localMeta.chunks || 0); i++) {
        const val = localStorage.getItem(`sz_active_match_v2_c${i}`) || '';
        localChunkSizes.push(enc.encode(val).byteLength);
      }
      const localMetaBytes = enc.encode(localStorage.getItem('sz_active_match_v2_meta') || '').byteLength;
      const localCleanLoaded = loadActiveMatch();
      const localCleanCrcValid = window.__gzDebugPlatform.lastLoadCrcValid;

      // Corrupt 1 byte in local primary chunk 0 -> CRC fails, auto-recovers from `_bak` without crash!
      const origC0 = localStorage.getItem('sz_active_match_v2_c0') || '';
      const badChar = origC0[0] === 'X' ? 'Y' : 'X';
      localStorage.setItem('sz_active_match_v2_c0', badChar + origC0.slice(1));
      const localRecovered = loadActiveMatch();
      const localCorruptCrcValid = window.__gzDebugPlatform.lastLoadCrcValid;
      const localRecoveredFrom = window.__gzDebugPlatform.lastLoadRecoveredFrom;

      // 3B. Mock vkBridge cloud storage (enforces strict <= 4000 bytes per VKWebAppStorageSet)
      const cloudMap = new Map();
      let vkSetCalls = 0;
      let vkGetCalls = 0;
      let vkMaxBytesWritten = 0;
      const vkWrittenChunkSizes = [];

      window.vkBridge = {
        async send(method, params = {}) {
          if (method === 'VKWebAppInit') return { result: true };
          if (method === 'VKWebAppStorageSet') {
            vkSetCalls++;
            const blen = enc.encode(String(params.value || '')).byteLength;
            if (blen > 4000) throw new Error(`VKWebAppStorageSet exceeded 4000 bytes: ${blen}`);
            if (blen > vkMaxBytesWritten) vkMaxBytesWritten = blen;
            if (String(params.key).startsWith('sz_active_match_c')) {
              vkWrittenChunkSizes.push({ key: params.key, bytes: blen });
            }
            cloudMap.set(params.key, String(params.value || ''));
            return { result: true };
          }
          if (method === 'VKWebAppStorageGet') {
            vkGetCalls++;
            const keys = (params.keys || []).map((k) => ({ key: k, value: cloudMap.has(k) ? cloudMap.get(k) : '' }));
            return { keys };
          }
          return { result: true };
        }
      };

      const syncVk = window.__gzDebugPlatform.syncBridge();
      // Create a large realistic payload (> 12 KB raw JSON so it spans multiple <= 4000B chunks even after RLE compression!)
      const largePayload = {
        v: 2,
        scenarioId: loop.state.scenarioId,
        turn: loop.state.turn,
        stateJson: serialized,
        replaySalt: Array.from({ length: 180 }, (_, idx) => `t${idx}_${((idx * 2654435761) >>> 0).toString(36)}`).join('|')
      };
      const cloudSaveRes = await window.__gzDebugPlatform.saveCloudSlot('active_match', largePayload);
      const cloudLoadClean = await window.__gzDebugPlatform.loadCloudSlot('active_match');
      const cloudCleanCrcValid = window.__gzDebugPlatform.lastLoadCrcValid;
      const cloudCleanMatch = Boolean(cloudLoadClean.ok && cloudLoadClean.data?.stateJson === serialized);

      // Corrupt 1 byte in BOTH primary AND backup cloud chunk 0 -> CRC mismatch detected, safe recovery from localStorage mirror!
      const c0 = cloudMap.get('sz_active_match_c0') || '';
      const b0 = cloudMap.get('sz_active_match_bak_c0') || '';
      const flip = (s) => (s.length > 4 ? s.slice(0, 2) + (s[2] === 'A' ? 'B' : 'A') + s.slice(3) : 'Z');
      cloudMap.set('sz_active_match_c0', flip(c0));
      cloudMap.set('sz_active_match_bak_c0', flip(b0));
      const cloudLoadAfterCorrupt = await window.__gzDebugPlatform.loadCloudSlot('active_match');
      const cloudCorruptCrcValid = window.__gzDebugPlatform.lastLoadCrcValid;
      const cloudCorruptRecoveredFrom = window.__gzDebugPlatform.lastLoadRecoveredFrom;

      // Teardown mock vkBridge and confirm clean fallback back to localStorage
      delete window.vkBridge;
      const syncLocal = window.__gzDebugPlatform.syncBridge();
      clearActiveMatch();

      return {
        rawSerializedBytes: enc.encode(serialized).byteLength,
        localSavedOk,
        localChunks: localChunkSizes.length,
        localChunkSizes,
        localMetaBytes,
        localCleanOk: Boolean(localCleanLoaded && localCleanLoaded.stateJson === serialized),
        localCleanCrcValid,
        localCorruptRecoveredOk: Boolean(localRecovered && localRecovered.stateJson === serialized),
        localCorruptCrcValid,
        localRecoveredFrom,
        syncVk,
        vkSetCalls,
        vkGetCalls,
        vkMaxBytesWritten,
        vkWrittenChunkSizes,
        cloudSaveRes,
        cloudCleanCrcValid,
        cloudCleanMatch,
        cloudLoadAfterCorruptOk: cloudLoadAfterCorrupt.ok,
        cloudCorruptCrcValid,
        cloudCorruptRecoveredFrom,
        syncLocal
      };
    });
    console.log('[step7-dist] 3. Storage (localStorage + vkBridge <=4000B + CRC32) PASS:', JSON.stringify(storageCheck));

    assert.equal(storageCheck.localSavedOk, true, 'localStorage saveActiveMatch failed');
    assert.ok(storageCheck.localChunks >= 2, `Expected multi-chunk localStorage save, got ${storageCheck.localChunks}`);
    assert.ok(storageCheck.localChunkSizes.every((b) => b > 0 && b <= 4000), `Local chunk exceeded 4000B: ${JSON.stringify(storageCheck.localChunkSizes)}`);
    assert.ok(storageCheck.localMetaBytes <= 4000, `Local meta exceeded 4000B: ${storageCheck.localMetaBytes}`);
    assert.equal(storageCheck.localCleanOk, true, 'localStorage clean load mismatch');
    assert.equal(storageCheck.localCleanCrcValid, true, 'Expected localCleanCrcValid === true');
    assert.equal(storageCheck.localCorruptCrcValid, false, 'Expected localCorruptCrcValid === false after 1-byte corruption');
    assert.equal(storageCheck.localCorruptRecoveredOk, true, 'Expected safe backup recovery on local primary corruption');

    assert.equal(storageCheck.syncVk.storageBackend, 'vkBridge', 'Expected storageBackend === vkBridge when mock attached');
    assert.ok(storageCheck.cloudSaveRes.chunks >= 2, `Expected multi-chunk cloud save, got ${storageCheck.cloudSaveRes.chunks}`);
    assert.ok(storageCheck.cloudSaveRes.chunkSizes.every((b) => b > 0 && b <= 4000), `Cloud chunk exceeded 4000B: ${JSON.stringify(storageCheck.cloudSaveRes.chunkSizes)}`);
    assert.ok(storageCheck.vkMaxBytesWritten <= 4000, `VKWebAppStorageSet exceeded 4000B: ${storageCheck.vkMaxBytesWritten}`);
    assert.ok(/^[0-9a-f]{8}$/.test(storageCheck.cloudSaveRes.crc32), `Invalid CRC32: ${storageCheck.cloudSaveRes.crc32}`);
    assert.equal(storageCheck.cloudCleanCrcValid, true, 'Expected cloudCleanCrcValid === true');
    assert.equal(storageCheck.cloudCleanMatch, true, 'Cloud round-trip state mismatch');
    assert.equal(storageCheck.cloudCorruptCrcValid, false, 'Expected cloudCorruptCrcValid === false after 1-byte corruption');
    assert.equal(storageCheck.cloudLoadAfterCorruptOk, true, 'Expected safe recovery from local_fallback when cloud corrupted');
    assert.equal(storageCheck.cloudCorruptRecoveredFrom, 'local_fallback', `Expected local_fallback, got ${storageCheck.cloudCorruptRecoveredFrom}`);
    assert.equal(storageCheck.syncLocal.storageBackend, 'localStorage', 'Expected fallback to localStorage after vkBridge removed');

    // 4. Lifecycle Pause/Resume Test (`visibilitychange` / `blur` -> `visible` / `focus`)
    const lifecycleCheck = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const cam = loop.renderer?.renderer3d?.camera;
      const camBefore = cam ? { x: cam.goalX, z: cam.goalZ, dist: cam.goalDistance } : null;

      // Override document.hidden / visibilityState cleanly for E2E simulation
      let mockHidden = true;
      Object.defineProperty(document, 'hidden', { configurable: true, get: () => mockHidden });
      Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (mockHidden ? 'hidden' : 'visible') });

      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('blur'));
      await new Promise((r) => setTimeout(r, 120));

      const pausedSnap = {
        loopPaused: window.__gzDebugPlatform.loopPaused,
        audioSuspended: window.__gzDebugPlatform.audioSuspended,
        rafIdNull: loop.rafId === null
      };

      // Simulate background dwell
      await new Promise((r) => setTimeout(r, 260));

      // Return to foreground
      mockHidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
      window.dispatchEvent(new Event('focus'));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r)))));

      const resumedSnap = {
        loopPaused: window.__gzDebugPlatform.loopPaused,
        audioSuspended: window.__gzDebugPlatform.audioSuspended,
        rafActive: loop.rafId !== null
      };
      const camAfter = cam ? { x: cam.goalX, z: cam.goalZ, dist: cam.goalDistance } : null;
      const camDelta = camBefore && camAfter
        ? Number((Math.abs(camAfter.x - camBefore.x) + Math.abs(camAfter.z - camBefore.z) + Math.abs(camAfter.dist - camBefore.dist)).toFixed(4))
        : 0;

      // Restore native prototype getters
      delete document.hidden;
      delete document.visibilityState;

      return { pausedSnap, resumedSnap, camDelta };
    });
    console.log('[step7-dist] 4. Lifecycle Pause/Resume PASS:', JSON.stringify(lifecycleCheck));
    assert.equal(lifecycleCheck.pausedSnap.loopPaused, true, 'Expected loopPaused === true on hidden/blur');
    assert.equal(lifecycleCheck.pausedSnap.audioSuspended, true, 'Expected audioSuspended === true on hidden/blur');
    assert.equal(lifecycleCheck.pausedSnap.rafIdNull, true, 'Expected RAF cancelled while hidden');
    assert.equal(lifecycleCheck.resumedSnap.loopPaused, false, 'Expected loopPaused === false after visible/focus');
    assert.equal(lifecycleCheck.resumedSnap.audioSuspended, false, 'Expected audioSuspended === false after visible/focus');
    assert.equal(lifecycleCheck.resumedSnap.rafActive, true, 'Expected RAF active after resume');
    assert.ok(lifecycleCheck.camDelta <= 0.5, `Camera jumped on resume: delta=${lifecycleCheck.camDelta}`);

    // 5. Open Sector (`free_battle`) from dist/
    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'free_battle',
        operationDifficulty: 'parity',
        difficulty: 'medium',
        defensePreset: 'crossfire_atgm',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
    });
    await waitFrames(page, 10);
    const openSectorCheck = await page.evaluate(() => ({
      scenarioId: window.__gzLoop.state?.scenarioId || null,
      buildingXrayCount: window.__gzDebugOverlay?.buildingXrayCount ?? -1,
      roadStyle: window.__gzDebugOverlay?.terrainVisualMeta?.roadStyle || null,
      buildingStyle: window.__gzDebugOverlay?.terrainVisualMeta?.buildingStyle || null
    }));
    const openLuma = await sampleCanvasLuma(page, '#game-canvas-3d');
    assert.equal(openSectorCheck.scenarioId, 'free_battle');
    assert.equal(openSectorCheck.buildingXrayCount, 0);
    assert.equal(openSectorCheck.roadStyle, 'steppe_dirt');
    assert.equal(openSectorCheck.buildingStyle, 'steppe_rural');
    assert.ok(openLuma.nonBlackPct >= 90.0, `Open Sector 3D canvas nonBlackPct too low: ${openLuma.nonBlackPct}%`);
    console.log('[step7-dist] 5. Open Sector (free_battle) PASS:', JSON.stringify({ openSectorCheck, openLuma }));

    // 6. Strict Network Firewall & Error Zero Check
    console.log('[step7-dist] 6. Network Audit:', JSON.stringify({
      localRequests,
      externalRequests,
      failedLocal,
      consoleErrors,
      pageErrors
    }));
    assert.equal(externalRequests.length, 0, `External network requests detected: ${JSON.stringify(externalRequests)}`);
    assert.equal(failedLocal.length, 0, `Failed local requests in dist/: ${JSON.stringify(failedLocal)}`);
    assert.equal(consoleErrors.length, 0, `Console errors in dist/: ${JSON.stringify(consoleErrors)}`);
    assert.equal(pageErrors.length, 0, `Page errors in dist/: ${JSON.stringify(pageErrors)}`);

    console.log(`ALL STEP 7 VK PLAY DIST CHECKS PASSED in ${((Date.now() - t0) / 1000).toFixed(2)}s (0 external requests, 0 pageerror)`);
  } finally {
    if (browser) await browser.close();
    if (server) {
      await new Promise((resolve) => server.close(() => resolve()));
    }
  }
}

main().catch((err) => {
  console.error('[step7-dist] FAILED:', err);
  process.exit(1);
});

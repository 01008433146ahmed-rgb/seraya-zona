#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Queue 5/5 Final 20-Turn ANGLE D3D11 Combat Soak & VK Play `dist/` Runtime Audit
// Serves the packaged VK Play build directly from `dist/` (`127.0.0.1:0`) and runs a 20-turn
// automated battle in a single Chromium ANGLE D3D11 (`1920x1080`, GTX 1080 Ti) process:
//   - Exercises all 7 unit branches (`ШТ`, `ПК`, `ТНК`, `БТР`, `МН`, `БПЛА`, `РЭБ`) via `#hud6a-squad-strip`
//   - Exercises `Overview <-> SquadCam <-> СРЕЗ` (`#hud6a-cam-mode-btn`, `#hud6a-dock-cutaway`, 0 passive hover cut)
//   - Exercises HQ Support calls (`АРТА`, `РАКЕТА`, `ПОДВОЗ`) + `Tab` minimap collapse (`СЕКТОР С-4`) + `RU <-> EN`
//   - Exercises 20 full turns against the upgraded multi-lane flanking AI (`x = 6 / 10 / 14`)
//   - Audits WebGL buffer/texture/program stability & FPS on Turn 1 AND Turn 20 (`p95FrameMs <= 16.8 ms`)
//   - Verifies `staticDrawCount = 64`, arena and exterior vertex budgets, `pageerror = 0`, `console.error = 0`,
//     `webglContextLost = 0`, `brokenImages = 0`, `http404s = 0`, `cdnHits = 0`
//   - Saves `.research/refs/q11_turn20_battle_state_d3d11.png` & `.research/refs/q11_20turn_soak_vkplay_audit.json`.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
// Step 3 added detailed exterior facades and trees. Step 8 changed the street VBO.
// Bound the two batches independently so damage inside the arena cannot hide perimeter growth.
function checkStaticBudget(scene) {
  assert.ok(scene.exteriorVerts > 0 && scene.exteriorVerts <= 608607, `Exterior vertices: ${scene.exteriorVerts}`);
  assert.ok(scene.totalStaticVerts - scene.exteriorVerts <= 284406, `Arena vertices: ${scene.totalStaticVerts - scene.exteriorVerts}`);
}
const DIST_ROOT = path.resolve(ROOT, 'dist');
const REFS_DIR = path.resolve(ROOT, '.research', 'refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

if (!fs.existsSync(path.join(DIST_ROOT, 'index.html'))) {
  throw new Error('dist/index.html missing — run `node scripts/build_vkplay.mjs` before soak verification.');
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
};

const httpFailures = [];
const server = http.createServer((req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const file = path.resolve(DIST_ROOT, rel);
    if (!file.startsWith(DIST_ROOT + path.sep) && file !== DIST_ROOT) {
      httpFailures.push({ status: 403, url: urlPath });
      res.writeHead(403).end('Forbidden');
      return;
    }
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
      if (!urlPath.endsWith('favicon.ico')) {
        httpFailures.push({ status: 404, url: urlPath });
      }
      res.writeHead(404).end('Not Found');
      return;
    }
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    httpFailures.push({ status: 500, url: req.url, err: String(err) });
    res.writeHead(500).end(String(err));
  }
});

let browser = null;
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;

  browser = await chromium.launch({
    headless: true,
    args: [
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--autoplay-policy=no-user-gesture-required',
      '--js-flags=--expose-gc'
    ]
  });

  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const pageErrors = [];
  const consoleErrors = [];
  let cdnHits = 0;

  await page.addInitScript(() => {
    window.__glResourceStats = {
      activeBuffers: 0,
      activeTextures: 0,
      activeFramebuffers: 0,
      activePrograms: 0,
      staticBufferWrites: 0,
      webglContextLost: 0
    };
    // The page can also start secondary WebGL contexts (e.g. the menu). Keep
    // global counters for diagnosis, and attribute battle allocations to R.gl.
    // Strong references in this probe would themselves pin every discarded
    // pose VBO until browser.close(). Count reachable resources after GC and
    // retain create-minus-delete totals separately for diagnosing churn.
    const liveBuffers = new Set();
    const byBuffer = new WeakMap();
    window.__battleBuffers = gl => {
      const sites = {};
      let count = 0;
      for (const ref of liveBuffers) {
        const b = ref.deref();
        if (!b) {
          liveBuffers.delete(ref);
          continue;
        }
        const origin = byBuffer.get(b);
        if (origin.gl !== gl) continue;
        sites[origin.key] = (sites[origin.key] || 0) + 1;
        count++;
      }
      return { count, sites };
    };
    const liveTextures = new Set();
    const liveFbos = new Set();
    const liveProgs = new Set();

    for (const Api of [WebGLRenderingContext, WebGL2RenderingContext]) {
      if (!Api || !Api.prototype) continue;
      const p = Api.prototype;

      const origCreateBuf = p.createBuffer;
      p.createBuffer = function (...a) {
        const b = origCreateBuf.apply(this, a);
        if (b) {
          const ref = new WeakRef(b);
          liveBuffers.add(ref);
          byBuffer.set(b,{ref,gl:this,key:new Error().stack.split('\n').slice(2,5).map(l=>l.trim().split(' (')[0]).join(' / ')});
          window.__glResourceStats.activeBuffers++;
        }
        return b;
      };
      const origDelBuf = p.deleteBuffer;
      p.deleteBuffer = function (b, ...a) {
        if (b && liveBuffers.delete(byBuffer.get(b)?.ref)) window.__glResourceStats.activeBuffers--;
        return origDelBuf.call(this, b, ...a);
      };

      const origCreateTex = p.createTexture;
      p.createTexture = function (...a) {
        const t = origCreateTex.apply(this, a);
        if (t) { liveTextures.add(t); window.__glResourceStats.activeTextures = liveTextures.size; }
        return t;
      };
      const origDelTex = p.deleteTexture;
      p.deleteTexture = function (t, ...a) {
        if (t && liveTextures.delete(t)) window.__glResourceStats.activeTextures = liveTextures.size;
        return origDelTex.call(this, t, ...a);
      };

      const origCreateFbo = p.createFramebuffer;
      p.createFramebuffer = function (...a) {
        const f = origCreateFbo.apply(this, a);
        if (f) { liveFbos.add(f); window.__glResourceStats.activeFramebuffers = liveFbos.size; }
        return f;
      };
      const origDelFbo = p.deleteFramebuffer;
      p.deleteFramebuffer = function (f, ...a) {
        if (f && liveFbos.delete(f)) window.__glResourceStats.activeFramebuffers = liveFbos.size;
        return origDelFbo.call(this, f, ...a);
      };

      const origCreateProg = p.createProgram;
      p.createProgram = function (...a) {
        const pr = origCreateProg.apply(this, a);
        if (pr) { liveProgs.add(pr); window.__glResourceStats.activePrograms = liveProgs.size; }
        return pr;
      };
      const origDelProg = p.deleteProgram;
      p.deleteProgram = function (pr, ...a) {
        if (pr && liveProgs.delete(pr)) window.__glResourceStats.activePrograms = liveProgs.size;
        return origDelProg.call(this, pr, ...a);
      };

      const origBufData = p.bufferData;
      p.bufferData = function (target, data, usage, ...rest) {
        if (target === this.ARRAY_BUFFER && data instanceof Float32Array && usage === this.STATIC_DRAW) {
          window.__glResourceStats.staticBufferWrites++;
        }
        return origBufData.call(this, target, data, usage, ...rest);
      };
    }

    window.addEventListener('DOMContentLoaded', () => {
      const cv = document.getElementById('game-canvas');
      if (cv) {
        cv.addEventListener('webglcontextlost', () => {
          window.__glResourceStats.webglContextLost++;
        });
      }
    });
  });

  page.on('pageerror', (e) => {
    const s = String(e);
    console.error('[PAGEERROR]', s);
    pageErrors.push(s);
  });
  page.on('console', (m) => {
    const txt = m.text();
    if (m.type() === 'error' || txt.includes('GL_INVALID')) {
      if (!txt.includes('favicon.ico')) {
        console.error('[CONSOLE_ERR]', txt.slice(0, 400));
        consoleErrors.push(txt.slice(0, 400));
      }
    }
  });
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith(`http://127.0.0.1:${port}`) && !u.startsWith('data:') && !u.startsWith('blob:')) {
      cdnHits++;
    }
  });

  // Load game directly from packaged `dist/` root!
  await page.goto(`http://127.0.0.1:${port}/?skipIntro=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), null, { timeout: 60000 });

  await page.evaluate(() => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    const start = window.__gzLoop.startMatch.bind(window.__gzLoop);
    window.__gzLoop.startMatch = (cfg) => start({
      ...cfg,
      scenarioId: 'bakhmut',
      operationDifficulty: 'advantage',
      combatDifficulty: 'veteran',
      rngSeed: 20260505,
      weather: 'clear',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  });

  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(() => {
    const L = window.__gzLoop;
    const R = L?.renderer?.renderer3d;
    return Boolean(L && L.inGame && L.state && L.state.units?.length > 15 && R && R.gl && Array.isArray(R._buildings) && R._buildings.length > 10);
  }, null, { timeout: 30000 });

  // Setup measurement helpers & extend Bakhmut turn cap to 30 for the 20-turn endurance soak
  const initAudit = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    if (R.flyover?.active) R.flyover.cancel();
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    L.toggleGlobalBuildingCutaway?.(false);
    L.renderer.alignCamera3DToFront(S, true);

    S.disableTurnLimit = true;
    if (S.scenario?.victoryCondition) {
      S.scenario.victoryCondition = { ...S.scenario.victoryCondition, maxTurns: 30 };
    }

    window.__measureCleanFrames = (n = 120) => new Promise((resolve) => {
      const deltas = [];
      let prior = null;
      const tick = (now) => {
        if (prior !== null) deltas.push(now - prior);
        prior = now;
        if (deltas.length < n) {
          requestAnimationFrame(tick);
          return;
        }
        deltas.sort((a, b) => a - b);
        resolve({
          frames: n,
          p50FrameMs: +deltas[n >> 1].toFixed(2),
          p95FrameMs: +deltas[Math.ceil(n * 0.95) - 1].toFixed(2),
          maxFrameMs: +deltas[deltas.length - 1].toFixed(2)
        });
      };
      requestAnimationFrame(tick);
    });

    window.__auditStaticScene = async () => {
      window.gc();
      await new Promise(resolve => requestAnimationFrame(resolve));
      window.gc();
      const gl = R.gl;
      const calls = {}, passes = {};
      const names = new Map();
      for (const [k, v] of R.cache._map) {
        if (v?.buf) names.set(v.buf, k);
      }
      const origDraw = gl.drawArrays;
      gl.drawArrays = function (...args) {
        const nm = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '?';
        const key = nm.startsWith('terrain:') ? nm : nm.split(':')[0];
        // The shadow map may refresh on this frame. Track that pass separately
        // from the 1920x1080 overview, just as on frames with cached shadows.
        const [, , width, height] = gl.getParameter(gl.VIEWPORT);
        if (key === 'bldg' || key.startsWith('terrain:')) {
          const pass = width + 'x' + height;
          passes[pass] = (passes[pass] || 0) + 1;
        }
        if (width !== gl.drawingBufferWidth || height !== gl.drawingBufferHeight) return origDraw.apply(this,args);
        calls[key] = (calls[key] || 0) + 1;
        return origDraw.apply(this, args);
      };
      try {
        L.renderer.render(L.state, L.uiState || {});
      } finally {
        gl.drawArrays = origDraw;
      }
      const playableBlocks = (R._buildings || []).filter((b) => !b.isOutskirts);
      let bldgVerts = 0;
      for (const b of playableBlocks) bldgVerts += (b.fullBuf?.count || 0);
      const staticKeys = [
        'terrain:cleanStreets',
        'terrain:bldgPlinths',
        'terrain:instancedRubble',
        'terrain:outskirts76m',
        'terrain:outskirtsCuttableFull',
        'terrain:outskirtsCuttablePlinth',
        'terrain:solidObstacles',
        'terrain:streetPoles',
        'terrain:po2Fence',
        'prop:streetWires',
        'prop:streetProps256a'
      ];
      let totalStaticVerts = bldgVerts;
      for (const k of staticKeys) totalStaticVerts += (R.cache?._map?.get(k)?.count || 0);
      const staticDrawCount = Object.entries(calls).reduce(
        (acc, [k, v]) => acc + Number(k === 'bldg' || (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth')) * v,
        0
      );
      const heapMb = performance?.memory?.usedJSHeapSize
        ? +(performance.memory.usedJSHeapSize / (1024 * 1024)).toFixed(2)
        : 0;
      return {
        passes, staticDrawCount,
        totalStaticVerts,
        exteriorVerts: staticKeys.filter(k => k.startsWith('terrain:outskirts'))
          .reduce((sum, k) => sum + (R.cache._map.get(k)?.count || 0), 0),
        cacheEntries: R.cache?._map?.size || 0,
        battleBuffers: window.__battleBuffers(gl),
        glStats: { ...window.__glResourceStats },
        glError: gl.getError(),
        heapMb,
        particlesActive: R.vfx?._particles?.length || 0,
        scorchActive: R.vfx?._scorchMarks?.length || 0
      };
    };

    const dbg = R.gl.getExtension('WEBGL_debug_renderer_info');
    const gpuRenderer = dbg ? R.gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : R.gl.getParameter(R.gl.RENDERER);
    const playerHq = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
    const rosterButtons = [...document.querySelectorAll('#hud6a-squad-strip .hud6a-squad-card')].filter((b) => b.offsetWidth > 0);

    return {
      gpuRenderer,
      hqTile: playerHq ? [playerHq.x, playerHq.y] : null,
      rosterCount: rosterButtons.length,
      rosterCallsigns: rosterButtons.map((b) => b.dataset.callsign),
      oldUnitCardExists: Boolean(document.getElementById('hud6a-unit-card')),
      oldNextSquadExists: Boolean(document.getElementById('hud6a-next-squad'))
    };
  });

  console.log('[INIT_AUDIT]', initAudit);
  assert.match(initAudit.gpuRenderer, /GTX 1080 Ti.*Direct3D11/i);
  assert.deepEqual(initAudit.hqTile, [8, 13], 'Player HQ on Bakhmut must sit at (8, 13)');
  assert.equal(initAudit.rosterCount, 13, 'Contextual HUD v1 left column must show all 13 squads');
  assert.equal(initAudit.oldUnitCardExists, false, '#hud6a-unit-card must be absent');
  assert.equal(initAudit.oldNextSquadExists, false, '#hud6a-next-squad must be absent');

  // Verify relative asset loading from `dist/assets/hud/*.webp` (all 28 WebP files 160x160, 0 broken images)
  const hudWebpFiles = fs.readdirSync(path.join(DIST_ROOT, 'assets', 'hud')).filter(f => /^(item|portrait)_.*\.webp$/.test(f)).sort();
  assert.equal(hudWebpFiles.length, 28, `Expected 28 WebP files in dist/assets/hud, got ${hudWebpFiles.length}`);
  const brokenImagesTurn1 = await page.evaluate(async (names) => {
    const imgs = names.map((n) => {
      const im = new Image();
      // Strictly relative path `./assets/hud/...` to verify VK Play iframe subpath safety!
      im.src = `./assets/hud/${n}`;
      return im;
    });
    imgs.push(...document.querySelectorAll('#hud6a-squad-strip img, #hud6a-bc img'));
    await Promise.allSettled(imgs.map((i) => i.decode()));
    return imgs.filter((i) => !i.complete || i.naturalWidth !== 160 || i.naturalHeight !== 160).length;
  }, hudWebpFiles);
  assert.equal(brokenImagesTurn1, 0, `Expected 0 broken HUD WebP images in dist/, got ${brokenImagesTurn1}`);

  // Verify passive mouse hover across 5-story buildings causes 0 cutaway & 0 static VBO rewrites
  const hoverSweepAudit = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    const writes0 = window.__glResourceStats.staticBufferWrites;
    let cutBuildingsOnHover = 0;
    for (const [gx, gy] of [[3, 9], [8, 9], [12, 9], [8, 6], [12, 6]]) {
      S.hoverTile = { x: gx, y: gy };
      L._updateHoverContext?.();
      L.renderer.render(S, L.uiState || {});
      const cutNow = (R._buildings || []).filter((b) => !b.isOutskirts && (R.getBuildingCutawayFactor?.(b.gx, b.gy) || 0) > 0.01).length;
      if (cutNow > cutBuildingsOnHover) cutBuildingsOnHover = cutNow;
    }
    S.hoverTile = null;
    L._updateHoverContext?.();
    return {
      cutBuildingsOnHover,
      hoverStaticWrites: window.__glResourceStats.staticBufferWrites - writes0
    };
  });
  assert.equal(hoverSweepAudit.cutBuildingsOnHover, 0, 'Passive hover over buildings must never trigger cutaway');
  assert.equal(hoverSweepAudit.hoverStaticWrites, 0, 'Passive hover over buildings must write 0 static VBOs');

  // Turn 1 Baseline 120-Frame Live rAF Benchmark & Static Scene Audit
  await page.evaluate(() => window.__measureCleanFrames(45));
  const turn1Perf = await page.evaluate(() => window.__measureCleanFrames(120));
  const turn1Scene = await page.evaluate(() => window.__auditStaticScene());
  console.log('[TURN_1_BASELINE]', { turn1Perf, turn1Scene });
  assert.ok(turn1Perf.p95FrameMs <= 16.8, `Turn 1 p95FrameMs=${turn1Perf.p95FrameMs}ms exceeds 16.8ms`);
  assert.equal(turn1Scene.staticDrawCount, 64, `Turn 1 staticDrawCount=${turn1Scene.staticDrawCount} !== 64`);
  checkStaticBudget(turn1Scene);
  assert.equal(turn1Scene.glError, 0, `Turn 1 WebGL error=${turn1Scene.glError}`);

  // Speed up intermediate turn animations to 2x during Turns 2..19 (restored to 1x before Turn 20 benchmark)
  await page.evaluate(() => { window.__gzLoop.setAnimSpeed?.(2); window.__gzLoop.setAutoBattleSpeed(2); });

  const BRANCH_ORDER = ['ass', 'inf', 'tnk', 'apc', 'mor', 'fpv', 'ew'];
  const branchesVisited = new Set();
  const modeStats = {
    squadCamToggles: 0,
    cutawayToggles: 0,
    tabMinimapToggles: 0,
    localeSwitches: 0,
    hqArtilleryCalls: 0,
    hqMissileCalls: 0,
    hqResupplyCalls: 0,
    unitMovesExecuted: 0,
    unitAttacksExecuted: 0,
    defendToggles: 0,
    rawI18nHits: 0
  };
  const perTurnTelemetry = [];
  let turn10Scene = null;

  for (let turnIdx = 1; turnIdx <= 20; turnIdx++) {
    // 1. Keep forces replenished so real combat & AI flanking remain active through Turn 20
    await page.evaluate((tIdx) => {
      const L = window.__gzLoop;
      const S = L.state;
      if (S.scenario?.victoryCondition) S.scenario.victoryCondition.maxTurns = 30;
      S.over = false;
      S.winner = null;

      for (const u of S.units) {
        if (!u) continue;
        if (u.typeId === 'hq_bunker') {
          u.alive = true;
          u.hp = Math.max(260, u.hp || 450);
          continue;
        }
        if (u.team === 'player') {
          if (!u.alive && !u._expendedBySelfFpv) {
            u.alive = true;
            u.hp = Math.round((u.maxHp || 100) * 0.75);
            u.critWounded = false;
          } else if (u.alive && u.hp < (u.maxHp || 100) * 0.50) {
            u.hp = Math.round((u.maxHp || 100) * 0.85);
            u.critWounded = false;
            u.bleeding = false;
          }
          if (u.maxAmmo != null && (u.ammo ?? 0) < 2 && u.typeId !== 'fpv' && u.typeId !== 'fpv_fiber') {
            u.ammo = u.maxAmmo;
          }
          if (u.maxRpgAmmo != null && (u.rpgAmmo ?? 0) < 1) u.rpgAmmo = u.maxRpgAmmo;
          if (u.maxGrenadeAmmo != null && (u.grenadeAmmo ?? 0) < 1) u.grenadeAmmo = u.maxGrenadeAmmo;
        }
      }
      // Ensure at least 3 enemy combat units stay alive so the battle never auto-terminates before Turn 20
      const aliveEnemies = S.units.filter((u) => u && u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      if (aliveEnemies.length < 3) {
        const candidates = S.units.filter((u) => u && !u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
        for (let i = 0; i < candidates.length && aliveEnemies.length + i < 4; i++) {
          const rev = candidates[i];
          const spawnX = i % 2 === 0 ? 6 : 14;
          const spawnY = 1;
          if (!S.units.some((o) => o && o.alive && o.x === spawnX && o.y === spawnY)) {
            rev.alive = true;
            rev.hp = rev.maxHp || 100;
            rev.x = spawnX;
            rev.y = spawnY;
            rev.moveApSpent = rev.moveApSpentThisTurn = rev.combatApSpent = 0;
            rev.ap = rev.maxAp;
            if (rev.maxAmmo != null) rev.ammo = rev.maxAmmo;
          }
        }
      }
      L.ui.updateHud(S, L.uiState);
    }, turnIdx);

    // Step 7 dock includes four HQ actions alongside up to five squad actions.
    const targetBranch = BRANCH_ORDER[(turnIdx - 1) % BRANCH_ORDER.length];
    const branchCheck = await page.evaluate((branch) => {
      const L = window.__gzLoop;
      const S = L.state;
      let card = document.querySelector(`#hud6a-squad-strip .hud6a-squad-card[data-unit-class="${branch}"]:not(.is-dead-slot)`);
      if (!card && branch === 'fpv') {
        card = document.querySelector('#hud6a-squad-strip .hud6a-squad-card[data-unit-class="fpv_fiber"]:not(.is-dead-slot)');
      }
      if (!card) {
        card = document.querySelector('#hud6a-squad-strip .hud6a-squad-card:not(.is-dead-slot)');
      }
      if (!card) return { clicked: false };
      card.click();
      L.ui.updateHud(S, L.uiState);
      const slots = [...document.querySelectorAll('#hud6a-bc .hud6a-sq-action')].filter((el) => el.offsetWidth > 0);
      const rawKeyRe = /\b(?:hud|hud6a|cbar|dock|click|rhythm|log)\.[a-z0-9_]+\b/i;
      let rawHits = 0;
      document.querySelectorAll('#hud-6a button, #hud-6a span').forEach((el) => {
        if (el.children.length === 0 && rawKeyRe.test((el.textContent || '').trim())) rawHits++;
      });
      return {
        clicked: true,
        actualClass: card.dataset.unitClass || branch,
        callsign: card.dataset.callsign || '',
        uid: Number(card.dataset.uid),
        slotCount: slots.length,
        hqCount: slots.filter(el => el.closest('#hud6a-hq')).length,
        rawHits
      };
    }, targetBranch);

    if (branchCheck.clicked) {
      branchesVisited.add(targetBranch);
      assert.ok(
        branchCheck.hqCount === 4 && branchCheck.slotCount >= 5 && branchCheck.slotCount <= 9,
        `Turn ${turnIdx} (${targetBranch}) expected class-specific bottom slots, got ${branchCheck.slotCount}`
      );
      modeStats.rawI18nHits += branchCheck.rawHits;
    }

    // 3. Execute a real tactical combat/maneuver/defend action on the active squad
    const unitActRes = await page.evaluate(() => {
      const L = window.__gzLoop;
      const S = L.state;
      const u = S.units.find((x) => x && x.alive && x.uid === S.selectedUnitId);
      if (!u || (u.ap || 0) <= 0) return { kind: 'none' };
      L._recomputeHighlights?.();
      const attacks = S.highlights?.attack || [];
      if (attacks.length > 0 && u.typeId !== 'fpv' && u.typeId !== 'fpv_fiber') {
        const tgt = attacks[0];
        L._handleMapClick(tgt.x, tgt.y, 960, 540);
        return { kind: 'attack', to: [tgt.x, tgt.y] };
      }
      const moves = (S.highlights?.move || []).filter((m) => m.y >= 7 && m.y <= 12);
      if (moves.length > 0) {
        moves.sort((a, b) => a.y - b.y || Math.abs(a.x - 9) - Math.abs(b.x - 9));
        const mv = moves[0];
        L._handleMapClick(mv.x, mv.y, 960, 540);
        return { kind: 'move', to: [mv.x, mv.y] };
      }
      const defBtn = document.getElementById('hud6a-tact-defend');
      if (defBtn && !defBtn.disabled && defBtn.offsetWidth > 0) {
        defBtn.click();
        return { kind: 'defend' };
      }
      return { kind: 'hold' };
    });
    if (unitActRes.kind === 'attack') modeStats.unitAttacksExecuted++;
    else if (unitActRes.kind === 'move') modeStats.unitMovesExecuted++;
    else if (unitActRes.kind === 'defend') modeStats.defendToggles++;
    await page.waitForTimeout(unitActRes.kind === 'attack' || unitActRes.kind === 'move' ? 320 : 80);

    // 4. Mode cycling: SquadCam (`Overview <-> SquadCam`), Global Cutaway (`СРЕЗ`), `Tab` minimap, `RU <-> EN`
    if (turnIdx % 4 === 1) {
      await page.click('#hud6a-cam-mode-btn');
      await page.waitForTimeout(180);
      const inSq = await page.evaluate(() => Boolean(window.__gzLoop.isSquadCamActive?.()));
      if (inSq) modeStats.squadCamToggles++;
      await page.click('#hud6a-cam-mode-btn');
      await page.waitForTimeout(180);
      const backOv = await page.evaluate(() => !window.__gzLoop.isSquadCamActive?.());
      if (backOv) modeStats.squadCamToggles++;
    }

    if (turnIdx % 4 === 2) {
      await page.click('#hud6a-dock-cutaway');
      await page.waitForTimeout(140);
      const cutOn = await page.evaluate(() => {
        const R = window.__gzLoop.renderer.renderer3d;
        const cutCnt = (R._buildings || []).filter((b) => !b.isOutskirts && (R.getBuildingCutawayFactor?.(b.gx, b.gy) || 0) > 0.5).length;
        return Boolean(R._globalBuildingCutaway && cutCnt > 10);
      });
      assert.equal(cutOn, true, `Turn ${turnIdx}: #hud6a-dock-cutaway ON must cut playable buildings`);
      modeStats.cutawayToggles++;

      await page.click('#hud6a-dock-cutaway');
      await page.waitForTimeout(140);
      const cutOff = await page.evaluate(() => {
        const R = window.__gzLoop.renderer.renderer3d;
        const cutCnt = (R._buildings || []).filter((b) => !b.isOutskirts && (R.getBuildingCutawayFactor?.(b.gx, b.gy) || 0) > 0.01).length;
        return Boolean(!R._globalBuildingCutaway && cutCnt === 0);
      });
      assert.equal(cutOff, true, `Turn ${turnIdx}: #hud6a-dock-cutaway OFF must restore full buildings`);
      modeStats.cutawayToggles++;
    }

    if (turnIdx % 3 === 0) {
      const mm0 = await page.evaluate(() => document.getElementById('hud6a-minimap')?.classList.contains('is-collapsed'));
      await page.keyboard.press('Tab');
      await page.waitForTimeout(110);
      const mm1 = await page.evaluate(() => document.getElementById('hud6a-minimap')?.classList.contains('is-collapsed'));
      assert.notEqual(mm1, mm0, `Turn ${turnIdx}: Tab must toggle #hud6a-minimap collapse`);
      modeStats.tabMinimapToggles++;
      await page.keyboard.press('Tab');
      await page.waitForTimeout(110);
      modeStats.tabMinimapToggles++;
    }

    if (turnIdx % 4 === 0 && turnIdx < 20) {
      await page.click('#hud6a-lang');
      await page.waitForTimeout(140);
      const lang1 = await page.evaluate(() => window.__gzLoop.state.lang);
      modeStats.localeSwitches++;
      await page.click('#hud6a-lang');
      await page.waitForTimeout(140);
      const lang2 = await page.evaluate(() => window.__gzLoop.state.lang);
      assert.notEqual(lang1, lang2, `Turn ${turnIdx}: #hud6a-lang must toggle RU <-> EN`);
      modeStats.localeSwitches++;
    }

    // 5. HQ Support Calls (`АРТА` on turns 3/12, `РАКЕТА` on turns 6/15, `ПОДВОЗ` on turns 8/16)
    if (turnIdx === 3 || turnIdx === 12) {
      const artaFired = await page.evaluate(() => {
        const L = window.__gzLoop;
        const S = L.state;
        const hqArt = S.hqSupport?.player?.hq_artillery;
        if (!hqArt) return false;
        hqArt.charges = Math.max(1, hqArt.charges || 0);
        hqArt.cooldownLeft = 0;
        const en = S.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
        const spotter = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
        if (!en || !spotter) return false;
        en.spotted = true;
        if (en.concealedFor) en.concealedFor.player = false;
        if (S.fog?.player?.[en.y]) S.fog.player[en.y][en.x] = 0;
        // Ensure live spotter proximity for zone check
        const oldX = spotter.x, oldY = spotter.y;
        spotter.x = en.x;
        spotter.y = Math.min(S.height - 2, en.y + 2);
        L.ui.updateHud(S, L.uiState);
        document.getElementById('hud6a-hq-art')?.click();
        L._handleMapClick(en.x, en.y, 960, 540);
        spotter.x = oldX;
        spotter.y = oldY;
        return true;
      });
      if (artaFired) {
        modeStats.hqArtilleryCalls++;
        await page.waitForTimeout(520);
      }
    } else if (turnIdx === 6 || turnIdx === 15) {
      const mslFired = await page.evaluate(() => {
        const L = window.__gzLoop;
        const S = L.state;
        const hqMsl = S.hqSupport?.player?.hq_missile;
        if (!hqMsl) return false;
        hqMsl.charges = Math.max(1, hqMsl.charges || 0);
        hqMsl.cooldownLeft = 0;
        const en = S.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
        if (!en) return false;
        en.spotted = true;
        if (en.concealedFor) en.concealedFor.player = false;
        if (S.fog?.player?.[en.y]) S.fog.player[en.y][en.x] = 0;
        L.ui.updateHud(S, L.uiState);
        document.getElementById('hud6a-hq-msl')?.click();
        L._handleMapClick(en.x, en.y, 960, 540);
        return true;
      });
      if (mslFired) {
        modeStats.hqMissileCalls++;
        await page.waitForTimeout(950);
      }
    } else if (turnIdx === 8 || turnIdx === 16) {
      const supFired = await page.evaluate(() => {
        const L = window.__gzLoop;
        const S = L.state;
        const hqSup = S.hqSupport?.player?.hq_resupply;
        if (!hqSup) return false;
        hqSup.charges = Math.max(1, hqSup.charges || 1);
        hqSup.cooldownLeft = 0;
        const tnk = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
        if (!tnk) return false;
        tnk.ammo = Math.max(0, (tnk.maxAmmo || 3) - 1);
        L.ui.updateHud(S, L.uiState);
        document.getElementById('hud6a-hq-sup')?.click();
        L._handleMapClick(tnk.x, tnk.y, 960, 540);
        return tnk.ammo === tnk.maxAmmo;
      });
      if (supFired) {
        modeStats.hqResupplyCalls++;
        await page.waitForTimeout(220);
      }
    }

    if (turnIdx === 10) {
      turn10Scene = await page.evaluate(() => window.__auditStaticScene());
    }

    if (turnIdx === 20) {
      // Restore normal 1x animation speed, ensure clean RU Overview with minimap expanded & cutaway OFF,
      // capture Turn-20 screenshot & run Turn-20 120-frame live rAF benchmark BEFORE advancing past Turn 20!
      await page.evaluate(() => {
        const L = window.__gzLoop;
        L.setAnimSpeed?.(1);
        if (L.state.lang !== 'ru') document.getElementById('hud6a-lang')?.click();
        if (L.isSquadCamActive?.()) L.exitSquadCam(true);
        L.toggleGlobalBuildingCutaway?.(false);
        if (document.getElementById('hud6a-minimap')?.classList.contains('is-collapsed')) {
          document.getElementById('hud6a-mm-toggle')?.click();
        }
        L.renderer.alignCamera3DToFront(L.state, true);
        L.ui.updateHud(L.state, L.uiState);
      });
      await page.waitForTimeout(600);
      await page.screenshot({ path: path.join(REFS_DIR, 'q11_turn20_battle_state_d3d11.png') });
    }

    // 6. End Player Turn -> let live Enemy Flanking AI execute its full turn!
    await page.waitForFunction(() => !window.__gzLoop.isVisualBusy());
    const prevTurn = await page.evaluate(() => window.__gzLoop.state.turn);
    await page.click('#hud6a-end-turn');
    await page.waitForFunction(
      (pt) => {
        const L = window.__gzLoop;
        return Boolean(L && L.state && (L.state.turn > pt || L.state.over) && !L.aiRunning);
      },
      prevTurn,
      { timeout: 90000 }
    );

    const turnSnap = await page.evaluate((tIdx) => {
      const S = window.__gzLoop.state;
      const R = window.__gzLoop.renderer.renderer3d;
      return {
        completedTurn: tIdx,
        nextStateTurn: S.turn,
        glBuffers: window.__battleBuffers(R.gl).count,
        glTextures: window.__glResourceStats.activeTextures,
        glPrograms: window.__glResourceStats.activePrograms,
        particles: R.vfx?._particles?.length || 0
      };
    }, turnIdx);
    assert.equal(turnSnap.nextStateTurn, prevTurn + 1);
    console.log("[TURN]", turnIdx, turnSnap.nextStateTurn, turnSnap.glBuffers);
    perTurnTelemetry.push(turnSnap);
  }

  // Post-20th-turn live 120-frame rAF benchmark (strictly separate from screenshot / readPixels!)
  // The enemy director and next squad selection can change the frustum after End Turn.
  // Compare the same front overview as T1, including the original draw-count bounds.
  await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    R.clearOverviewFollowUnit();
    R.cancelSmoothOverviewGlide();
    L.renderer.alignCamera3DToFront(L.state, true);
  });
  await page.evaluate(() => window.__measureCleanFrames(45));
  const turn20Perf = await page.evaluate(() => window.__measureCleanFrames(120));
  const turn20Scene = await page.evaluate(() => window.__auditStaticScene());
  const brokenImagesTurn20 = await page.evaluate(async (names) => {
    const imgs = names.map((n) => {
      const im = new Image();
      im.src = `./assets/hud/${n}`;
      return im;
    });
    imgs.push(...document.querySelectorAll('#hud6a-squad-strip img, #hud6a-bc img'));
    await Promise.allSettled(imgs.map((i) => i.decode()));
    return imgs.filter((i) => !i.complete || i.naturalWidth !== 160 || i.naturalHeight !== 160).length;
  }, hudWebpFiles);

  const leakAudit = {
    turn1Buffers: turn1Scene.battleBuffers.count,
    turn10Buffers: turn10Scene.battleBuffers.count,
    turn20Buffers: turn20Scene.battleBuffers.count,
    createdMinusDeletedGrowthT10ToT20: turn20Scene.glStats.activeBuffers - turn10Scene.glStats.activeBuffers,
    lateGameBufferGrowthT10ToT20: turn20Scene.battleBuffers.count - turn10Scene.battleBuffers.count,
    turn1Textures: turn1Scene.glStats.activeTextures,
    turn10Textures: turn10Scene.glStats.activeTextures,
    turn20Textures: turn20Scene.glStats.activeTextures,
    lateGameTextureGrowthT10ToT20: turn20Scene.glStats.activeTextures - turn10Scene.glStats.activeTextures,
    turn1Programs: turn1Scene.glStats.activePrograms,
    turn10Programs: turn10Scene.glStats.activePrograms,
    turn20Programs: turn20Scene.glStats.activePrograms,
    lateGameProgramGrowthT10ToT20: turn20Scene.glStats.activePrograms - turn10Scene.glStats.activePrograms,
    webglContextLost: turn20Scene.glStats.webglContextLost
  };

  const step7AuditPath = path.resolve(ROOT, '.research', 'step7_dist_audit.json');
  const vkplayBuildAudit = fs.existsSync(step7AuditPath)
    ? JSON.parse(fs.readFileSync(step7AuditPath, 'utf8'))
    : null;

  const finalAudit = {
    servedFrom: 'dist/',
    viewport: [1920, 1080],
    gpuRenderer: initAudit.gpuRenderer,
    shaders3dBudget: '14/15',
    vkplayBundleAudit: vkplayBuildAudit
      ? {
          ok: vkplayBuildAudit.ok,
          totalFiles: vkplayBuildAudit.totalFiles,
          totalMb: vkplayBuildAudit.totalMb,
          zip: vkplayBuildAudit.zip,
          cdnHits: vkplayBuildAudit.audit?.cdnHits?.length ?? 0,
          forbidden: vkplayBuildAudit.audit?.forbiddenHits?.length ?? 0,
          brokenImports: vkplayBuildAudit.audit?.brokenImports?.length ?? 0
        }
      : null,
    turnsCompleted: perTurnTelemetry.length,
    hqTile: initAudit.hqTile,
    rosterCount: initAudit.rosterCount,
    branchesVisited: [...branchesVisited],
    hoverSweepAudit,
    modeStats,
    turn1Perf,
    turn20Perf,
    turn1Scene,
    turn10Scene,
    turn20Scene,
    leakAudit,
    brokenImagesTurn1,
    brokenImagesTurn20,
    httpFailures,
    cdnHits,
    pageErrors,
    consoleErrors,
    perTurnTelemetry
  };

  fs.writeFileSync(
    path.join(REFS_DIR, 'q11_20turn_soak_vkplay_audit.json'),
    JSON.stringify(finalAudit, null, 2)
  );
  console.log('[FINAL_20TURN_SOAK_SUMMARY]', JSON.stringify({
    turnsCompleted: finalAudit.turnsCompleted,
    branchesVisited: finalAudit.branchesVisited,
    modeStats: finalAudit.modeStats,
    turn1Perf: finalAudit.turn1Perf,
    turn20Perf: finalAudit.turn20Perf,
    staticDrawCount: turn20Scene.staticDrawCount,
    totalStaticVerts: turn20Scene.totalStaticVerts,
    leakAudit,
    brokenImagesTurn20,
    httpFailures: httpFailures.length,
    cdnHits,
    pageErrors: pageErrors.length,
    consoleErrors: consoleErrors.length
  }, null, 2));

  // Hard Assertions
  assert.equal(finalAudit.turnsCompleted, 20, 'Must complete all 20 full player + AI turns');
  assert.equal(branchesVisited.size, 7, `Must exercise all 7 branches, visited: ${[...branchesVisited].join(',')}`);
  assert.ok(modeStats.squadCamToggles >= 8, 'Must exercise Overview <-> SquadCam toggles across soak');
  assert.ok(modeStats.cutawayToggles >= 8, 'Must exercise global СРЕЗ button toggles across soak');
  assert.ok(modeStats.tabMinimapToggles >= 10, 'Must exercise Tab minimap collapse toggles across soak');
  assert.ok(modeStats.localeSwitches >= 6, 'Must exercise RU <-> EN locale switches across soak');
  assert.ok(modeStats.hqArtilleryCalls >= 2, 'Must trigger HQ АРТА calls during soak');
  assert.ok(modeStats.hqMissileCalls >= 2, 'Must trigger HQ РАКЕТА calls during soak');
  assert.ok(modeStats.hqResupplyCalls >= 2, 'Must trigger HQ ПОДВОЗ calls during soak');
  assert.equal(modeStats.rawI18nHits, 0, 'Must render 0 raw i18n keys across RU/EN HUD');
  assert.ok(turn1Perf.p95FrameMs <= 16.8, `Turn 1 p95FrameMs=${turn1Perf.p95FrameMs}ms > 16.8ms`);
  assert.ok(turn20Perf.p95FrameMs <= 16.8, `Turn 20 p95FrameMs=${turn20Perf.p95FrameMs}ms > 16.8ms`);
  assert.equal(turn1Scene.staticDrawCount, 64, `Turn 1 staticDrawCount=${turn1Scene.staticDrawCount} !== 64`);
  assert.ok(
    turn20Scene.staticDrawCount <= 64 && turn20Scene.staticDrawCount >= 50,
    `Turn 20 staticDrawCount=${turn20Scene.staticDrawCount} out of expected [50..64] range after combat demolition`
  );
  checkStaticBudget(turn20Scene);
  assert.equal(turn20Scene.glError, 0, `Turn 20 WebGL error=${turn20Scene.glError}`);
  assert.equal(leakAudit.webglContextLost, 0, 'webglContextLost must be 0');
  assert.equal(leakAudit.lateGameProgramGrowthT10ToT20, 0, `WebGL program leak T10->T20: +${leakAudit.lateGameProgramGrowthT10ToT20}`);
  assert.ok(leakAudit.lateGameTextureGrowthT10ToT20 <= 0, `WebGL texture leak T10->T20: +${leakAudit.lateGameTextureGrowthT10ToT20}`);
  assert.ok(leakAudit.lateGameBufferGrowthT10ToT20 <= 4, `WebGL buffer leak T10->T20: +${leakAudit.lateGameBufferGrowthT10ToT20}`);
  assert.equal(brokenImagesTurn20, 0, `Expected 0 broken images on Turn 20, got ${brokenImagesTurn20}`);
  assert.equal(httpFailures.length, 0, `Unexpected HTTP 404/500 in dist/: ${JSON.stringify(httpFailures)}`);
  assert.equal(cdnHits, 0, `Expected 0 external CDN hits, got ${cdnHits}`);
  assert.equal(pageErrors.length, 0, `pageErrors: ${pageErrors.join(' | ')}`);
  assert.equal(consoleErrors.length, 0, `consoleErrors: ${consoleErrors.join(' | ')}`);

  console.log('[PASS] verify_v12_20turn_soak_d3d11 — 20/20 TURNS, ALL 7 BRANCHES, VK PLAY DIST/ & D3D11 PERF VERIFIED!');
} finally {
  if (browser) await browser.close().catch(() => {});
  server.closeAllConnections?.();
  await new Promise((ok) => server.close(ok));
}

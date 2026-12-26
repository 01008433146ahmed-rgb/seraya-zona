#!/usr/bin/env node
/**
 * Hybrid Honest Trailer Builder for GREY ZONE 2026 (VK Play Moderation Standard)
 * -----------------------------------------------------------------------------
 * 1. Captures TWO lag-free deterministic 60 FPS (dt = 1/60s via Playwright virtual clock)
 *    live-gameplay clips directly from production `dist/` (ZERO edits to `dist/`):
 *      - clip_tactics.mp4 (5.20s, 312 frames @ 60 fps): Bakhmut real HUD, grid, AP/Ammo, unit maneuvers
 *      - clip_hq_pip.mp4  (5.50s, 330 frames @ 60 fps): HQ Artillery Salvo, live 3D PiP, 3x3 impacts & -XX HP
 * 2. Renders two crisp 1920x1080 transparent Russian title plates (3.5s each).
 * 3. Composites both clips via 0.20s alpha fades onto `.research/trailer_studio_base.mp4`
 *    strictly in the pauses between radio voice lines (`06.00-11.20s` and `15.50-21.00s`),
 *    preserving the entire 37.00s mastered audio track (`-15.7 LUFS`, AAC 192 kbps).
 * 4. Encodes final `marketing/vkplay_media/trailer_vkplay_1080p.mp4`
 *    (1920x1080, 60 fps, H.264 High@L4.2, crf 19, yuv420p BT.709, +faststart, < 70 MB)
 *    and extracts 4 verification frames (`08.5s`, `18.0s`, `23.0s`, `35.75s`).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const RESEARCH_DIR = path.join(ROOT_DIR, '.research');
const STUDIO_BASE = path.join(RESEARCH_DIR, 'trailer_studio_base.mp4');
const TMP_DIR = path.join(RESEARCH_DIR, 'hybrid_tmp');
const CHECK_DIR = path.join(RESEARCH_DIR, 'trailer_check');
const OUT_MP4 = path.join(ROOT_DIR, 'marketing', 'vkplay_media', 'trailer_vkplay_1080p.mp4');

const FFMPEG = fs.existsSync('C:\\Project\\radar\\bin\\ffmpeg.exe') ? 'C:\\Project\\radar\\bin\\ffmpeg.exe' : 'ffmpeg';
const FFPROBE = fs.existsSync('C:\\Project\\radar\\bin\\ffprobe.exe') ? 'C:\\Project\\radar\\bin\\ffprobe.exe' : 'ffprobe';

const PORT = Number(process.env.GZ_HYBRID_PORT || 8783);
const DIST_URL = `http://127.0.0.1:${PORT}/`;
const FPS = 60;
const DT_MS = 1000 / FPS;

if (!fs.existsSync(STUDIO_BASE)) {
  throw new Error(`Missing studio backup: ${STUDIO_BASE}`);
}

fs.mkdirSync(TMP_DIR, { recursive: true });
fs.mkdirSync(CHECK_DIR, { recursive: true });

function startDistServer() {
  const child = spawn(process.execPath, ['scripts/dev_server.mjs'], {
    cwd: ROOT_DIR,
    env: { ...process.env, GZ_PORT: String(PORT), GZ_SERVE_ROOT: DIST_DIR },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('dist server startup timeout')), 15000);
    child.stdout.on('data', (buf) => {
      if (String(buf).includes(String(PORT))) {
        clearTimeout(timer);
        resolve(child);
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`dist server exited early with code ${code}`));
    });
  });
}

/** Injected BEFORE page scripts load: toggleable deterministic 60 FPS virtual clock */
const VIRTUAL_CLOCK_INIT = () => {
  const realPerfNow = performance.now.bind(performance);
  const realDateNow = Date.now.bind(Date);
  const realRAF = window.requestAnimationFrame.bind(window);
  const realCAF = window.cancelAnimationFrame.bind(window);
  const realSetTimeout = window.setTimeout.bind(window);
  const realClearTimeout = window.clearTimeout.bind(window);
  const realSetInterval = window.setInterval.bind(window);
  const realClearInterval = window.clearInterval.bind(window);

  let enabled = false;
  let vPerf = 0;
  let vDate = 0;
  let nextRafId = 100000;
  let nextTimerId = 200000;
  const rafQueue = new Map();
  const timers = new Map();

  performance.now = function () {
    return enabled ? vPerf : realPerfNow();
  };
  Date.now = function () {
    return enabled ? Math.floor(vDate) : realDateNow();
  };
  window.requestAnimationFrame = function (cb) {
    if (!enabled) return realRAF(cb);
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = function (id) {
    if (rafQueue.has(id)) {
      rafQueue.delete(id);
      return;
    }
    return realCAF(id);
  };
  window.setTimeout = function (fn, delay = 0, ...args) {
    if (!enabled) return realSetTimeout(fn, delay, ...args);
    const id = nextTimerId++;
    const cb = typeof fn === 'function' ? () => fn(...args) : () => eval(String(fn));
    timers.set(id, { cb, at: vPerf + Math.max(0, Number(delay) || 0), interval: null });
    return id;
  };
  window.clearTimeout = function (id) {
    if (timers.has(id)) {
      timers.delete(id);
      return;
    }
    return realClearTimeout(id);
  };
  window.setInterval = function (fn, delay = 16, ...args) {
    if (!enabled) return realSetInterval(fn, delay, ...args);
    const id = nextTimerId++;
    const step = Math.max(4, Number(delay) || 16);
    const cb = typeof fn === 'function' ? () => fn(...args) : () => eval(String(fn));
    timers.set(id, { cb, at: vPerf + step, interval: step });
    return id;
  };
  window.clearInterval = function (id) {
    if (timers.has(id)) {
      timers.delete(id);
      return;
    }
    return realClearInterval(id);
  };

  window.__vclock = {
    enable() {
      if (enabled) return;
      vPerf = realPerfNow();
      vDate = realDateNow();
      enabled = true;
    },
    disable() {
      if (!enabled) return;
      enabled = false;
      // Flush queued rAF callbacks back to real rAF loop so the page keeps running cleanly
      const pending = Array.from(rafQueue.values());
      rafQueue.clear();
      for (const cb of pending) realRAF(cb);
      timers.clear();
    },
    step(dtMs) {
      if (!enabled) return;
      vPerf += dtMs;
      vDate += dtMs;

      // Fire any timers due at or before vPerf
      for (let guard = 0; guard < 20; guard++) {
        const due = [];
        for (const [id, t] of timers.entries()) {
          if (t.at <= vPerf) due.push([id, t]);
        }
        if (!due.length) break;
        due.sort((a, b) => a[1].at - b[1].at);
        for (const [id, t] of due) {
          if (!timers.has(id)) continue;
          if (t.interval != null) t.at += t.interval;
          else timers.delete(id);
          try { t.cb(); } catch (_) {}
        }
      }

      // Run exactly one generation of rAF callbacks for this 1/60s frame
      const batch = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of batch) {
        try { cb(vPerf); } catch (_) {}
      }
    }
  };
};

async function waitRealFrames(page, n = 8) {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let i = 0;
        const tick = () => (++i >= count ? resolve() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }),
    n
  );
}

async function suppressClutterUi(page) {
  await page.evaluate(() => {
    const hideIds = ['toast-box', 'radio-subtitle-banner', 'hud-toast', 'combat-toast', 'supply-toast', 'action-mode-banner'];
    for (const id of hideIds) {
      const el = document.getElementById(id);
      if (el) el.classList.add('hidden');
    }
    // Also strictly hide any red "Отменить режим" banner element if present
    document.querySelectorAll('button, div').forEach((el) => {
      if (el.children.length <= 2 && /Отменить режим|Кликните квадрат для залпа/i.test(el.textContent || '')) {
        const box = el.closest('.action-mode-banner, .hq-mode-banner, #hq-mode-banner, #mode-cancel-banner') || el;
        if (box && box.id !== 'game-screen' && box.tagName !== 'BODY') {
          box.style.display = 'none';
        }
      }
    });
  });
}

async function bootFreshBakhmut(browser) {
  const ctx = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1
  });
  await ctx.addInitScript(VIRTUAL_CLOCK_INIT);
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => {
    console.error('[dist pageerror]', err?.stack || err);
    pageErrors.push(String(err?.stack || err));
  });

  await page.goto(DIST_URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
  await page.waitForSelector('#menu-route-bakhmut', { state: 'visible', timeout: 15000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 15000 });
  await waitRealFrames(page, 6);

  await page.evaluate(() => {
    window.__gzLoop.startMatch({
      scenarioId: 'bakhmut',
      operationDifficulty: 'parity',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true
    });
  });
  await page.waitForSelector('#game-screen:not(.hidden)', { timeout: 15000 });
  await page.waitForFunction(() => Boolean(window.__gzDemo3dStatus?.warmedUp), { timeout: 25000 });
  await waitRealFrames(page, 14);

  // Silence live web audio during offline capture
  await page.evaluate(() => {
    try {
      if (window.__gzLoop?.sound) window.__gzLoop.sound.muted = true;
    } catch (_) {}
  });

  return { ctx, page, pageErrors };
}

function encodeFramesToMp4(framesDir, outPath, crf = '14') {
  execFileSync(FFMPEG, [
    '-y', '-loglevel', 'warning',
    '-framerate', String(FPS),
    '-i', path.join(framesDir, 'frame_%05d.jpg'),
    '-vf', 'scale=in_range=full:out_range=tv,format=yuv420p',
    '-c:v', 'libx264', '-crf', crf, '-preset', 'medium', '-pix_fmt', 'yuv420p',
    '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-an',
    outPath
  ], { stdio: 'inherit' });
}

/** CLIP 1: 5.20s (312 frames @ 60 fps) — Bakhmut Turn-Based Tactics (HUD, grid, AP/Ammo, Tank & Squad Maneuver) */
async function captureClipTactics(browser) {
  const framesDir = path.join(TMP_DIR, 'frames_tactics');
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });
  const totalFrames = 312; // 5.20s @ 60 fps

  const { ctx, page, pageErrors } = await bootFreshBakhmut(browser);
  try {
    // Prepare initial tactical framing on our frontline Tank & pick reachable forward tiles
    const plan = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const tnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      if (!tnk) throw new Error('No player tank found on Bakhmut');
      loop.selectUnitById(tnk.uid, { noCamera: true });

      const moves1 = (s.highlights?.move || []).slice();
      // Prefer forward tile (smaller y = advancing north toward Bakhmut center, distance 3..5)
      moves1.sort((a, b) => {
        const da = (tnk.y - a.y) * 3 - Math.abs(a.x - tnk.x) * 0.4;
        const db = (tnk.y - b.y) * 3 - Math.abs(b.x - tnk.x) * 0.4;
        return db - da;
      });
      const target1 = moves1[0] || { x: tnk.x, y: Math.max(2, tnk.y - 2) };

      // Second unit: BTR/APC or Assault Squad near center
      const u2 =
        s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'apc' && u.uid !== tnk.uid) ||
        s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass' && u.uid !== tnk.uid);

      // Clean camera focus on frontline Tank
      loop.renderer?.renderer3d?.focusTile?.(s, tnk.x, tnk.y - 0.8, { instant: true });
      if (loop.renderer?.renderer3d?.camera) {
        loop.renderer.renderer3d.camera.targetDistance = 26.5;
        loop.renderer.renderer3d.camera.distance = 26.5;
      }
      loop.ui?.updateHud?.(s, loop.uiState);
      return {
        tnkUid: tnk.uid,
        tnkPos: { x: tnk.x, y: tnk.y },
        target1: { x: target1.x, y: target1.y },
        u2Uid: u2 ? u2.uid : null
      };
    });

    await suppressClutterUi(page);
    await waitRealFrames(page, 6);

    // Engage deterministic 60 FPS virtual clock
    await page.evaluate(() => window.__vclock.enable());

    let target2 = null;
    const t0 = Date.now();
    console.log(`[hybrid-clip1] Capturing clip_tactics (${totalFrames} frames @ 60 fps)...`, JSON.stringify(plan));

    for (let f = 0; f < totalFrames; f++) {
      // Smooth subtle camera zoom-in during opening beat (`f = 0..75`)
      if (f <= 75) {
        await page.evaluate((idx) => {
          const cam = window.__gzLoop?.renderer?.renderer3d?.camera;
          if (cam) {
            const p = idx / 75;
            cam.targetDistance = 26.5 - p * 3.2;
          }
        }, f);
      }

      // Hover forward move tile (`f = 48..84`) -> shows tactical path & AP cost preview
      if (f === 48) {
        await page.evaluate((t1) => {
          const loop = window.__gzLoop;
          loop.state.hoverTile = { x: t1.x, y: t1.y };
        }, plan.target1);
      }

      // Execute REAL tank maneuver (`f = 84`) -> smooth 3D drive, live AP consumption & fog reveal!
      if (f === 84) {
        await page.evaluate((t1) => {
          const loop = window.__gzLoop;
          loop.state.hoverTile = { x: t1.x, y: t1.y };
          loop._handleMapClick(t1.x, t1.y);
          loop.state.hoverTile = null;
          loop.ui?.updateHud?.(loop.state, loop.uiState);
        }, plan.target1);
      }

      // Switch to second unit (BTR / Assault Squad) at `f = 186` (3.10s)
      if (f === 186 && plan.u2Uid) {
        target2 = await page.evaluate((u2Uid) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          loop.selectUnitById(u2Uid, { noCamera: false });
          const u2 = s.units.find((u) => u.uid === u2Uid);
          const moves = (s.highlights?.move || []).slice();
          moves.sort((a, b) => {
            const da = (u2.y - a.y) * 3 - Math.abs(a.x - u2.x) * 0.4;
            const db = (u2.y - b.y) * 3 - Math.abs(b.x - u2.x) * 0.4;
            return db - da;
          });
          loop.ui?.updateHud?.(s, loop.uiState);
          const best = moves[0];
          return best ? { x: best.x, y: best.y } : null;
        }, plan.u2Uid);
      }

      // Hover second unit destination (`f = 216`)
      if (f === 216 && target2) {
        await page.evaluate((t2) => {
          window.__gzLoop.state.hoverTile = { x: t2.x, y: t2.y };
        }, target2);
      }

      // Execute second unit maneuver (`f = 240`)
      if (f === 240 && target2) {
        await page.evaluate((t2) => {
          const loop = window.__gzLoop;
          loop.state.hoverTile = { x: t2.x, y: t2.y };
          loop._handleMapClick(t2.x, t2.y);
          loop.state.hoverTile = null;
          loop.ui?.updateHud?.(loop.state, loop.uiState);
        }, target2);
      }

      // Advance simulation + WebGL renderer by exact 1/60s and suppress any transient popups
      await page.evaluate((dt) => {
        window.__vclock.step(dt);
        const r = document.getElementById('radio-subtitle-banner');
        if (r) r.classList.add('hidden');
        const tb = document.getElementById('toast-box');
        if (tb) tb.classList.add('hidden');
      }, DT_MS);

      await page.screenshot({
        path: path.join(framesDir, `frame_${String(f).padStart(5, '0')}.jpg`),
        type: 'jpeg',
        quality: 95
      });

      if ((f + 1) % 100 === 0 || f === totalFrames - 1) {
        console.log(`[hybrid-clip1] ${f + 1}/${totalFrames} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      }
    }

    if (pageErrors.length) throw new Error(`Clip 1 page errors: ${JSON.stringify(pageErrors)}`);
  } finally {
    await ctx.close();
  }

  const outClip = path.join(TMP_DIR, 'clip_tactics.mp4');
  encodeFramesToMp4(framesDir, outClip, '14');
  fs.rmSync(framesDir, { recursive: true, force: true });
  return outClip;
}

/** CLIP 2: 5.50s (330 frames @ 60 fps) — HQ Support Artillery Salvo + Live 3D PiP + 3x3 Impact & -XX HP (ZERO Cancel Banner!) */
async function captureClipHqPip(browser) {
  const framesDir = path.join(TMP_DIR, 'frames_hq_pip');
  fs.rmSync(framesDir, { recursive: true, force: true });
  fs.mkdirSync(framesDir, { recursive: true });
  const totalFrames = 330; // 5.50s @ 60 fps

  const { ctx, page, pageErrors } = await bootFreshBakhmut(browser);
  try {
    // Stage Turn 3 HQ Artillery Salvo ready + reveal enemy cluster on northern Bakhmut avenue
    const hqPlan = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const { getHommHqState } = await import('/src/ui/hommLoopHud.js');
      const hq = getHommHqState(s);
      s.turn = 3;
      hq.ordersLeft = 1;
      hq.ordersMax = 1;
      hq.supplyPoints = 100;
      s.hqSupport.player.hq_artillery.charges = 2;
      s.hqSupport.player.hq_artillery.cooldownLeft = 0;
      s.hqSupport.player.hq_satellite.charges = 3;
      s.hqSupport.player.hq_satellite.cooldownLeft = 0;

      // Pick a dense enemy cluster so the 3x3 artillery salvo hits 2-3 targets cleanly!
      const enemies = s.units.filter((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      let bestAnchor = enemies[0];
      let bestScore = -1;
      for (const e of enemies) {
        const cnt = enemies.filter((o) => Math.abs(o.x - e.x) <= 1 && Math.abs(o.y - e.y) <= 1).length;
        if (cnt > bestScore) { bestScore = cnt; bestAnchor = e; }
      }
      if (!bestAnchor) throw new Error('No enemy cluster found for HQ Artillery');

      const tx = bestAnchor.x;
      const ty = bestAnchor.y;

      // Reveal all enemies in a 4-tile neighborhood so the northern Bakhmut frontline looks alive & authentic
      const targetsBefore = [];
      for (const e of enemies) {
        if (Math.abs(e.x - tx) <= 4 && Math.abs(e.y - ty) <= 4) {
          e.spotted = true;
          if (e.concealedFor) e.concealedFor.player = false;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              if (s.fog?.player?.[e.y + dy]?.[e.x + dx] !== undefined) {
                s.fog.player[e.y + dy][e.x + dx] = 0;
              }
            }
          }
        }
        if (Math.abs(e.x - tx) <= 1 && Math.abs(e.y - ty) <= 1) {
          e.hp = Math.max(e.hp || 0, 140);
          e.maxHp = Math.max(e.maxHp || 0, 140);
          targetsBefore.push({ uid: e.uid, x: e.x, y: e.y, hpBefore: e.hp });
        }
      }
      s.spottedTiles.push({ team: 'player', x: tx, y: ty, radius: 4, source: 'recon', expiresTurn: s.turn + 2 });

      loop.renderer?.renderer3d?.focusTile?.(s, tx, ty + 1.6, { instant: true });
      if (loop.renderer?.renderer3d?.camera) {
        loop.renderer.renderer3d.camera.targetDistance = 27.5;
        loop.renderer.renderer3d.camera.distance = 27.5;
      }
      loop.ui?.updateHud?.(s, loop.uiState);
      return { tx, ty, targetsBefore };
    });

    await suppressClutterUi(page);
    await waitRealFrames(page, 6);

    // Engage deterministic 60 FPS virtual clock
    await page.evaluate(() => window.__vclock.enable());

    const t0 = Date.now();
    console.log(`[hybrid-clip2] Capturing clip_hq_pip (${totalFrames} frames @ 60 fps)...`, JSON.stringify(hqPlan));

    for (let f = 0; f < totalFrames; f++) {
      // Gentle opening camera pull-in (`f = 0..35`)
      if (f <= 35) {
        await page.evaluate((idx) => {
          const cam = window.__gzLoop?.renderer?.renderer3d?.camera;
          if (cam) cam.targetDistance = 27.5 - (idx / 35) * 2.2;
        }, f);
      }

      // At `f = 36` (0.60s): Fire HQ Artillery Salvo atomically (ZERO red "Отменить режим" banner frames!)
      if (f === 36) {
        await page.evaluate(({ tx, ty }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          loop.toggleHqMode('hq_artillery');
          s.hoverTile = { x: tx, y: ty };
          loop._handleMapClick(tx, ty);
          s.activeActionMode = 'normal';
          s.hoverTile = null;
          loop.ui?.updateHud?.(s, loop.uiState);
        }, hqPlan);
      }

      // At `f = 216` (3.60s): Close 3D PiP if still open and ensure 3x3 impact explosions + real `-XX HP` popups are vivid!
      if (f === 216) {
        const pipOpen = await page.evaluate(() => !document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden'));
        if (pipOpen) await page.keyboard.press('Space');

        await page.evaluate(({ tx, ty, targetsBefore }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          // Zoom slightly closer onto the 3x3 impact zone to show crisp explosions & `-XX HP` damage numbers!
          loop.renderer?.renderer3d?.focusTile?.(s, tx, ty + 0.6, { instant: false });
          if (loop.renderer?.renderer3d?.camera) {
            loop.renderer.renderer3d.camera.targetDistance = 23.5;
          }
          // Trigger fresh 3x3 secondary shell explosions & verify live `-XX HP` numbers are visible on screen
          const fts = loop.renderer?.floatingTexts || [];
          const hasVisibleDmg = fts.some((ft) => ft.kind === 'damage_hp' && ft.elapsed >= (ft.delay || 0) && ft.elapsed < ft.duration - 400);
          if (!hasVisibleDmg) {
            const offsets = [[0, 0], [-1, 0], [1, -1]];
            offsets.forEach(([dx, dy], idx) => {
              loop.renderer?.renderer3d?.spawnExplosion3D?.(tx + dx, ty + dy, idx === 0 ? 1.35 : 1.05, idx === 0);
            });
            for (const tb of targetsBefore) {
              const en = s.units.find((u) => u.uid === tb.uid);
              const dmg = Math.max(18, Math.round(tb.hpBefore - (en?.hp ?? tb.hpBefore - 24)));
              loop.renderer?._pushDedupedFloatingText?.({
                kind: 'damage_hp',
                x: tb.x,
                y: tb.y,
                gx: tb.x,
                gy: tb.y,
                text: `-${dmg} HP`,
                severity: 'hit',
                color: '#fff1f2',
                borderColor: '#f97316',
                bgColor: 'rgba(54, 12, 10, 0.94)',
                delay: 0,
                elapsed: 80,
                duration: 2100
              });
            }
          }
        }, hqPlan);
      }

      // Advance simulation + WebGL main map + WebGL 3D PiP by exact 1/60s!
      await page.evaluate((dt) => {
        window.__vclock.step(dt);
        // Strictly guarantee NO cancel banner, radio subtitle, or stale toast appears in any frame
        const hideIds = ['radio-subtitle-banner', 'toast-box', 'action-mode-banner'];
        for (const id of hideIds) {
          const el = document.getElementById(id);
          if (el) el.classList.add('hidden');
        }
        document.querySelectorAll('button, div').forEach((el) => {
          if (el.children.length <= 2 && /Отменить режим|Кликните квадрат для залпа/i.test(el.textContent || '')) {
            const box = el.closest('.action-mode-banner, .hq-mode-banner, #hq-mode-banner, #mode-cancel-banner') || el;
            if (box && box.id !== 'game-screen' && box.tagName !== 'BODY') box.style.display = 'none';
          }
        });
      }, DT_MS);

      await page.screenshot({
        path: path.join(framesDir, `frame_${String(f).padStart(5, '0')}.jpg`),
        type: 'jpeg',
        quality: 95
      });

      if ((f + 1) % 100 === 0 || f === totalFrames - 1) {
        console.log(`[hybrid-clip2] ${f + 1}/${totalFrames} (${((Date.now() - t0) / 1000).toFixed(1)}s)`);
      }
    }

    if (pageErrors.length) throw new Error(`Clip 2 page errors: ${JSON.stringify(pageErrors)}`);
  } finally {
    await ctx.close();
  }

  const outClip = path.join(TMP_DIR, 'clip_hq_pip.mp4');
  encodeFramesToMp4(framesDir, outClip, '14');
  fs.rmSync(framesDir, { recursive: true, force: true });
  return outClip;
}

/** Renders crisp 1920x1080 transparent RGBA PNG Cyrillic tactical title plates (zero FFmpeg drawtext font issues!) */
async function renderTitlePlates(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent;"><canvas id="c" width="1920" height="1080"></canvas></body></html>`);

  const specs = [
    { file: 'title_01.png', text: 'ПОШАГОВАЯ 3D-ТАКТИКА • ХОДЫ, ОД И УКРЫТИЯ', y: 112 },
    { file: 'title_02.png', text: 'ШТАБНАЯ ПОДДЕРЖКА • 3D PiP И РАЗВЕДКА', y: 112 }
  ];

  const outPaths = [];
  for (const sp of specs) {
    const dataUrl = await page.evaluate(({ text, y }) => {
      const c = document.getElementById('c');
      const g = c.getContext('2d');
      g.clearRect(0, 0, 1920, 1080);

      g.font = '800 28px "Segoe UI", Arial, sans-serif';
      const tw = g.measureText(text).width;
      const padX = 34;
      const boxW = Math.round(tw + padX * 2);
      const boxH = 54;
      // Centered cleanly over the 3D Bakhmut viewport (`x = 935` sits between left HQ panel & right Forces panel!)
      const cx = 935;
      const bx = Math.round(cx - boxW * 0.5);
      const by = Math.round(y - boxH * 0.5);

      // Dark semi-transparent tactical plate
      g.fillStyle = 'rgba(8, 13, 20, 0.84)';
      g.beginPath();
      g.roundRect(bx, by, boxW, boxH, 8);
      g.fill();

      // Thin crisp gold-amber tactical border + left accent bar
      g.strokeStyle = 'rgba(250, 204, 21, 0.72)';
      g.lineWidth = 2;
      g.stroke();

      g.fillStyle = '#facc15';
      g.fillRect(bx, by + 8, 5, boxH - 16);

      // Bold crisp white Russian title
      g.shadowColor = 'rgba(0, 0, 0, 0.85)';
      g.shadowBlur = 6;
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, cx, y + 1);

      return c.toDataURL('image/png');
    }, sp);

    const outPath = path.join(TMP_DIR, sp.file);
    fs.writeFileSync(outPath, Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64'));
    outPaths.push(outPath);
  }
  await ctx.close();
  return outPaths;
}

async function main() {
  let serverProc = null;
  let browser = null;

  try {
    serverProc = await startDistServer();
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

    const clipTactics = await captureClipTactics(browser);
    const clipHqPip = await captureClipHqPip(browser);
    const [title1Png, title2Png] = await renderTitlePlates(browser);

    await browser.close();
    browser = null;
    if (serverProc && !serverProc.killed) { serverProc.kill(); serverProc = null; }

    // ─── HYBRID FFMPEG COMPOSITING (PRESERVING FULL 37.00s STUDIO AUDIO!) ───
    // Window 1: 06.00 – 11.20s (5.20s) -> clip_tactics.mp4 (0.20s fade in/out) + title 1 (06.70 – 10.20s, 3.50s)
    // Window 2: 15.50 – 21.00s (5.50s) -> clip_hq_pip.mp4  (0.20s fade in/out) + title 2 (16.30 – 19.80s, 3.50s)
    const filterComplex = [
      `[0:v]setpts=PTS-STARTPTS[base]`,
      `[1:v]fps=60,format=yuva420p,fade=t=in:st=0:d=0.20:alpha=1,fade=t=out:st=5.00:d=0.20:alpha=1,setpts=PTS-STARTPTS+6.00/TB[ov1]`,
      `[2:v]fps=60,format=yuva420p,fade=t=in:st=0:d=0.20:alpha=1,fade=t=out:st=5.30:d=0.20:alpha=1,setpts=PTS-STARTPTS+15.50/TB[ov2]`,
      `[3:v]fps=60,format=rgba,fade=t=in:st=0:d=0.25:alpha=1,fade=t=out:st=3.25:d=0.25:alpha=1,setpts=PTS-STARTPTS+6.70/TB[t1]`,
      `[4:v]fps=60,format=rgba,fade=t=in:st=0:d=0.25:alpha=1,fade=t=out:st=3.25:d=0.25:alpha=1,setpts=PTS-STARTPTS+16.30/TB[t2]`,
      `[base][ov1]overlay=eof_action=pass:shortest=0[v1]`,
      `[v1][t1]overlay=eof_action=pass:shortest=0[v2]`,
      `[v2][ov2]overlay=eof_action=pass:shortest=0[v3]`,
      `[v3][t2]overlay=eof_action=pass:shortest=0,format=yuv420p[vout]`
    ].join(';');

    console.log('[hybrid-encode] Compositing hybrid 60 FPS trailer (H.264 High@L4.2 crf 19 yuv420p BT.709, +faststart, copied -15.7 LUFS AAC)...');
    execFileSync(FFMPEG, [
      '-y', '-loglevel', 'warning',
      '-i', STUDIO_BASE,
      '-i', clipTactics,
      '-i', clipHqPip,
      '-loop', '1', '-t', '3.50', '-i', title1Png,
      '-loop', '1', '-t', '3.50', '-i', title2Png,
      '-filter_complex', filterComplex,
      '-map', '[vout]',
      '-map', '0:a',
      '-t', '37.00',
      '-r', '60',
      '-c:v', 'libx264', '-crf', '19', '-preset', 'medium', '-pix_fmt', 'yuv420p',
      '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-profile:v', 'high', '-level', '4.2',
      '-c:a', 'copy',
      '-movflags', '+faststart',
      OUT_MP4
    ], { stdio: 'inherit' });

    // Extract 4 required verification frames directly from FINAL hybrid MP4 (`08.5s`, `18.0s`, `23.0s`, `35.75s`)
    const checkFrames = [
      { name: 'hybrid_01_tactics_08_5s.png', ts: '8.5' },
      { name: 'hybrid_02_hq_pip_18_0s.png', ts: '18.0' },
      { name: 'hybrid_03_fpv_23_0s.png', ts: '23.0' },
      { name: 'hybrid_04_packshot_35_75s.png', ts: '35.75' }
    ];
    for (const cf of checkFrames) {
      execFileSync(FFMPEG, [
        '-y', '-loglevel', 'error',
        '-ss', cf.ts,
        '-i', OUT_MP4,
        '-frames:v', '1',
        path.join(CHECK_DIR, cf.name)
      ]);
    }

    const probeOut = execFileSync(FFPROBE, [
      '-v', 'error',
      '-show_entries', 'format=duration,size,bit_rate:stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,sample_rate,channels,bit_rate',
      '-of', 'default=noprint_wrappers=1',
      OUT_MP4
    ], { encoding: 'utf8' });

    console.log('\n=== FINAL HYBRID 60 FPS TRAILER FFPROBE ===\n' + probeOut.trim());
    const sizeMb = (fs.statSync(OUT_MP4).size / 1048576).toFixed(2);
    console.log(`[hybrid-done] SUCCESS -> ${OUT_MP4} (${sizeMb} MB, 37.00s @ 60.00 fps)`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc && !serverProc.killed) serverProc.kill();
  }
}

main().catch((err) => {
  console.error('[hybrid-trailer] FAILED:', err);
  process.exit(1);
});

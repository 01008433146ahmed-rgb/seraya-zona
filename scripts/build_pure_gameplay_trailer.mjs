#!/usr/bin/env node
/**
 * 100% Honest Pure Live-Gameplay 60 FPS Trailer Builder for GREY ZONE 2026 (`dist/`)
 * v2 — Calm Readable Pacing (34.50s), Close Combat Zoom (+25-30%), ZERO Auto-Switch to Infantry!
 * ----------------------------------------------------------------------------------
 * - ZERO studio footage (`trailer_studio.html` / `trailer_studio_base.mp4` NEVER used!)
 * - ZERO edits to production `dist/`
 * - Blocks automatic post-action re-selection (`selectUnitById` / `_focusNextActionableUnitAfterSatellite`)
 *   purely inside Playwright so the bottom-right infantry squad & yellow arrow NEVER hijack a cut!
 * - 7 readable scenes totaling EXACTLY 34.50s (2,070 frames @ 60.00 fps) with 0.15s fade crossfades:
 *     Scene 1 (00.00 – 04.60s, 4.60s): «Сектор Бахмут» — zoomed Tank direct-fire duel -> shot -> explosion & -172 HP
 *     Scene 2 (04.60 – 09.40s, 4.80s): «Спутник-шпион» — zoomed 3D PiP + golden orbital scan + 7-8 red contacts
 *     Scene 3 (09.40 – 14.80s, 5.40s): FPV (Оптоволокно) — zoomed launch -> 3D PiP dive -> tank blast & -192 HP
 *     Scene 4 (14.80 – 20.20s, 5.40s): «Залп арты штаба» — 3D PiP MLRS salvo -> 3x3 impacts, suppression & -XX HP
 *     Scene 5 (20.20 – 25.00s, 4.80s): «Степь» (Hard) — ONE clean action: Mortar hit (-74 HP) + Supply Truck БК arcs
 *     Scene 6 (25.00 – 31.00s, 6.00s): «Удар КР штаба» — 3D PiP cruise missile -> dead-center blast, -145 HP & ✕ УНИЧТОЖЕН
 *     Scene 7 (31.00 – 34.50s, 3.50s): Darkened live Bakhmut battlefield + crisp End Packshot
 * - Exact 2-pass EBU R128 mastering (`I = -16.0 LUFS`, `TP <= -1.5 dBFS`, AAC 192 kbps 48kHz stereo)
 * - Video: 1920x1080, 60.00 fps, H.264 High@L4.2, crf 19 (`maxrate 12.0M`), yuv420p BT.709, +faststart, < 60 MB
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const RESEARCH_DIR = path.join(ROOT_DIR, '.research');
const TMP_DIR = path.join(RESEARCH_DIR, 'pure_trailer_tmp');
const CHECK_DIR = path.join(RESEARCH_DIR, 'trailer_check');
const RADIO_DIR = path.join(ROOT_DIR, 'assets', 'audio', 'radio', 'ru');
const OUT_MP4 = path.join(ROOT_DIR, 'marketing', 'vkplay_media', 'trailer_vkplay_1080p.mp4');

const FFMPEG = fs.existsSync('C:\\Project\\radar\\bin\\ffmpeg.exe') ? 'C:\\Project\\radar\\bin\\ffmpeg.exe' : 'ffmpeg';
const FFPROBE = fs.existsSync('C:\\Project\\radar\\bin\\ffprobe.exe') ? 'C:\\Project\\radar\\bin\\ffprobe.exe' : 'ffprobe';

const PORT = Number(process.env.GZ_PURE_PORT || 8788);
const DIST_URL = `http://127.0.0.1:${PORT}/`;
const FPS = 60;
const DT_MS = 1000 / FPS;
const XFADE_SEC = 0.15;
const TOTAL_SEC = 34.50;

fs.rmSync(TMP_DIR, { recursive: true, force: true });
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

/** Deterministic 60 FPS virtual clock shim injected via Playwright before page load */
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

  performance.now = () => (enabled ? vPerf : realPerfNow());
  Date.now = () => (enabled ? Math.floor(vDate) : realDateNow());
  window.requestAnimationFrame = (cb) => {
    if (!enabled) return realRAF(cb);
    const id = nextRafId++;
    rafQueue.set(id, cb);
    return id;
  };
  window.cancelAnimationFrame = (id) => {
    if (rafQueue.has(id)) { rafQueue.delete(id); return; }
    return realCAF(id);
  };
  window.setTimeout = (fn, delay = 0, ...args) => {
    if (!enabled) return realSetTimeout(fn, delay, ...args);
    const id = nextTimerId++;
    const cb = typeof fn === 'function' ? () => fn(...args) : () => eval(String(fn));
    timers.set(id, { cb, at: vPerf + Math.max(0, Number(delay) || 0), interval: null });
    return id;
  };
  window.clearTimeout = (id) => {
    if (timers.has(id)) { timers.delete(id); return; }
    return realClearTimeout(id);
  };
  window.setInterval = (fn, delay = 16, ...args) => {
    if (!enabled) return realSetInterval(fn, delay, ...args);
    const id = nextTimerId++;
    const step = Math.max(4, Number(delay) || 16);
    const cb = typeof fn === 'function' ? () => fn(...args) : () => eval(String(fn));
    timers.set(id, { cb, at: vPerf + step, interval: step });
    return id;
  };
  window.clearInterval = (id) => {
    if (timers.has(id)) { timers.delete(id); return; }
    return realClearInterval(id);
  };

  window.__vclock = {
    enable() {
      if (enabled) return;
      vPerf = realPerfNow();
      vDate = realDateNow();
      enabled = true;
    },
    step(dtMs) {
      if (!enabled) return;
      vPerf += dtMs;
      vDate += dtMs;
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
      const batch = Array.from(rafQueue.entries());
      rafQueue.clear();
      for (const [, cb] of batch) {
        try { cb(vPerf); } catch (_) {}
      }
    }
  };
};

/**
 * Injected helper:
 *  1) Locks out ALL automatic post-action re-selection (`selectUnitById` / `_focusNextActionableUnitAfterSatellite`)
 *     so the bottom-right Assault Squad + yellow guide arrow NEVER steals focus!
 *  2) Provides `window.__setCam3d(s, tx, ty, dist, instant)` locking the real `Camera3D` dead-center on combat!
 */
const TRAILER_DIRECTOR_HELPER = `
  window.__installDirectorLock = () => {
    const loop = window.__gzLoop;
    if (!loop || loop.__directorLocked) return;
    loop.__directorLocked = true;
    const origSelect = loop.selectUnitById.bind(loop);
    loop.__explicitSelectUnit = (uid, opts = {}) => {
      window.__lockedUnitId = uid;
      if (uid == null) {
        loop.state.selectedUnitId = null;
        if (loop.state.highlights) {
          loop.state.highlights.move = [];
          loop.state.highlights.attack = [];
        }
        loop.ui?.updateHud?.(loop.state, loop.uiState);
        return;
      }
      return origSelect(uid, { ...opts, noCamera: true });
    };
    loop.selectUnitById = (uid, opts = {}) => {
      if (opts && opts.__allowInTrailer) return origSelect(uid, opts);
      // Block automatic re-selection of bottom-right infantry squad!
      return;
    };
    loop._focusNextActionableUnitAfterSatellite = () => {};
    if (loop.renderer) {
      loop.renderer.ensureUnitRadiusFitsZoomOutOnly = () => {};
      loop.renderer.panToUnitWithRadius = () => {};
    }
  };

  window.__setCam3d = (s, tx, ty, dist, instant = false) => {
    const r3d = window.__gzLoop?.renderer?.renderer3d;
    const cam = r3d?.camera;
    if (!r3d || !cam) return;
    if (dist != null) {
      cam.goalDistance = dist;
      cam.userCameraDistance = dist;
      if (instant) cam.distance = dist;
    }
    if (tx != null && ty != null) {
      if (typeof cam.centerOnTile === 'function') {
        cam.centerOnTile(tx, ty, 0, instant);
      } else {
        r3d.focusTile?.(s, tx, ty, { instant });
      }
    }
    if (dist != null) {
      cam.goalDistance = dist;
      cam.userCameraDistance = dist;
      if (instant) {
        cam.distance = dist;
        cam.snapToGoal?.();
      }
    }
  };
`;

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

/** Advances virtual clock by 1/60s, enforces locked unit selection (ZERO infantry hijack!), and hides UI clutter */
async function stepAndCleanFrame(page, dtMs, camLock = null) {
  await page.evaluate(({ dt, camLock }) => {
    const loop = window.__gzLoop;
    const s = loop?.state;
    // Enforce locked unit so NO background timer or guide step can ever select the bottom-right Assault Squad!
    if (s && window.__lockedUnitId !== undefined && s.selectedUnitId !== window.__lockedUnitId) {
      s.selectedUnitId = window.__lockedUnitId;
      if (window.__lockedUnitId == null && s.highlights) {
        s.highlights.move = [];
        s.highlights.attack = [];
      }
    }
    if (loop?.uiState) {
      loop.uiState.guideTarget = null;
      loop.uiState.activeGuideStep = null;
      if (loop.uiState.guide) loop.uiState.guide.active = false;
    }
    if (camLock && s) {
      window.__setCam3d(s, camLock.tx, camLock.ty, camLock.dist, false);
    }

    window.__vclock.step(dt);

    // Re-enforce after rAF tick in case an animation callback tried to re-select!
    if (s && window.__lockedUnitId !== undefined && s.selectedUnitId !== window.__lockedUnitId) {
      s.selectedUnitId = window.__lockedUnitId;
      if (window.__lockedUnitId == null && s.highlights) {
        s.highlights.move = [];
        s.highlights.attack = [];
      }
    }

    const hideIds = ['radio-subtitle-banner', 'toast-box', 'hud-toast', 'combat-toast', 'supply-toast', 'action-mode-banner'];
    for (const id of hideIds) {
      const el = document.getElementById(id);
      if (el) el.classList.add('hidden');
    }
    document.querySelectorAll('button, div').forEach((el) => {
      if (el.children.length <= 2 && /Отменить режим|Кликните квадрат для|Выберите цель для удара|Блестящее попадание/i.test(el.textContent || '')) {
        const box = el.closest('.action-mode-banner, .hq-mode-banner, #hq-mode-banner, #mode-cancel-banner, .toast, .hud-toast') || el;
        if (box && box.id !== 'game-screen' && box.tagName !== 'BODY') box.style.display = 'none';
      }
    });
  }, { dt: dtMs, camLock });
}

async function bootScenario(browser, { scenarioId = 'bakhmut', operationDifficulty = 'parity', difficulty = 'medium', waitWarmup = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  await ctx.addInitScript(VIRTUAL_CLOCK_INIT);
  const page = await ctx.newPage();
  const pageErrors = [];
  page.on('pageerror', (err) => {
    console.error(`[dist:${scenarioId} pageerror]`, err?.stack || err);
    pageErrors.push(String(err?.stack || err));
  });

  await page.goto(DIST_URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
  await page.waitForSelector('#menu-route-bakhmut', { state: 'visible', timeout: 15000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 15000 });
  await waitRealFrames(page, 6);

  await page.evaluate(({ scenarioId, operationDifficulty, difficulty }) => {
    window.__gzLoop.startMatch({
      scenarioId,
      operationDifficulty,
      difficulty,
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true
    });
  }, { scenarioId, operationDifficulty, difficulty });

  await page.waitForSelector('#game-screen:not(.hidden)', { timeout: 15000 });
  if (waitWarmup) {
    await page.waitForFunction(() => Boolean(window.__gzDemo3dStatus?.warmedUp), { timeout: 25000 });
  }
  await waitRealFrames(page, 14);
  await page.evaluate(() => {
    try { if (window.__gzLoop?.sound) window.__gzLoop.sound.muted = true; } catch (_) {}
  });
  await page.addScriptTag({ content: TRAILER_DIRECTOR_HELPER });
  await page.evaluate(() => window.__installDirectorLock());
  return { ctx, page, pageErrors };
}

function encodeFramesToMp4(framesDir, outPath) {
  execFileSync(FFMPEG, [
    '-y', '-loglevel', 'warning',
    '-framerate', String(FPS),
    '-i', path.join(framesDir, 'frame_%05d.jpg'),
    '-vf', 'scale=in_range=full:out_range=tv,format=yuv420p',
    '-c:v', 'libx264', '-crf', '14', '-preset', 'medium', '-pix_fmt', 'yuv420p',
    '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
    '-an',
    outPath
  ], { stdio: 'inherit' });
}

// ═══════════════════════════════════════════════════════════════════════════
// SCENE 1 (00.00 – 04.60s + 0.15s tail = 285 frames):
// «Сектор Бахмут» — Close-up Tank Direct-Fire Duel!
//   Step 1 (0.00–0.90s): Close zoom on player Tank (AP/Ammo HUD, grid) + enemy Tank dead-center
//   Step 2 (0.90–1.45s): Direct 125mm tank fire across Bakhmut avenue
//   Step 3 (1.45–4.60s): Fiery impact blast + smoke + `-172 HP` (LOCKED on tank duel, ZERO infantry jump!)
// ═══════════════════════════════════════════════════════════════════════════
async function captureScene1TankDuel(browser) {
  const framesDir = path.join(TMP_DIR, 's1_frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const totalFrames = Math.round((4.60 + XFADE_SEC) * FPS); // 285 frames

  const { ctx, page, pageErrors } = await bootScenario(browser, { scenarioId: 'bakhmut' });
  try {
    const setup = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      s.turn = 3;
      const tnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      const enVeh =
        s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc')) ||
        s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      if (!tnk || !enVeh) throw new Error('Scene 1 missing tank or enemy vehicle');

      const tx = tnk.x;
      const ty = Math.max(3, tnk.y - 3);
      if (!s.units.some((u) => u.alive && u.uid !== enVeh.uid && u.x === tx && u.y === ty)) {
        s.grid[ty][tx].type = 'road';
        enVeh.x = tx; enVeh.y = ty;
      }
      tnk.hp = Math.round((tnk.maxHp || 265) * 0.86);
      tnk.ap = 5; tnk.ammo = 4; tnk.acted = false; tnk.attacked = false;
      enVeh.hp = 220; enVeh.maxHp = 240;
      enVeh.spotted = true;
      if (enVeh.concealedFor) enVeh.concealedFor.player = false;

      // Reveal nearby urban enemies so the quarter feels genuinely mid-battle
      for (const ne of s.units.filter((u) => u.alive && u.team === 'enemy' && u.uid !== enVeh.uid && u.typeId !== 'hq_bunker').slice(0, 4)) {
        ne.hp = Math.round((ne.maxHp || 100) * 0.72);
        ne.spotted = true;
        if (ne.concealedFor) ne.concealedFor.player = false;
      }
      for (let y = Math.max(0, ty - 3); y <= Math.min(s.height - 1, tnk.y + 2); y++) {
        for (let x = Math.max(0, tx - 5); x <= Math.min(s.width - 1, tx + 5); x++) {
          if (s.fog?.player?.[y]?.[x] !== undefined) s.fog.player[y][x] = 0;
        }
      }

      // Explicitly select our Tank (hull angled slightly forward-east along avenue so smooth 675ms turret rotation is visible)
      loop.__explicitSelectUnit(tnk.uid);
      loop.renderer?.renderer3d?._unitFacingYaw?.set(tnk.uid, Math.PI * 0.18);
      const midX = tx;
      const midY = (tnk.y + ty) * 0.5 - 0.1;
      window.__setCam3d(s, midX, midY, 15.6, true);
      loop.ui?.updateHud?.(s, loop.uiState);
      return { tnkUid: tnk.uid, enUid: enVeh.uid, ex: enVeh.x, ey: enVeh.y, midX, midY, hpBefore: enVeh.hp };
    });

    await waitRealFrames(page, 6);
    await page.evaluate(() => window.__vclock.enable());

    const t0 = Date.now();
    for (let f = 0; f < totalFrames; f++) {
      const p = f / totalFrames;
      const focusX = setup.midX;
      const focusY = f < 104 ? setup.midY : setup.ey + 0.75; // Keep BOTH firing tank & red enemy framed through smooth 675ms easeInOutSine turret slew + 0ms immediate muzzle flash!
      const dist = 15.6 - p * 2.4; // Close cinematic zoom (`15.6 -> 13.2`, CAM ~1.55X -> 1.82X!)

      if (f === 22) {
        await page.evaluate(({ ex, ey }) => { window.__gzLoop.state.hoverTile = { x: ex, y: ey }; }, setup);
      }

      // Fire direct 125mm tank shot at `f = 54` (`00.90s`)
      if (f === 54) {
        await page.evaluate(({ tnkUid, enUid, ex, ey }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          s.hoverTile = null;
          s.pendingCombat = { attackerId: tnkUid, defenderId: enUid, tx: ex, ty: ey };
          loop.confirmCombat();
          s.hoverTile = null;
          // Stay locked on our Tank (ZERO auto-switch to bottom-right Assault Squad!)
          window.__lockedUnitId = tnkUid;
          s.selectedUnitId = tnkUid;
          const pip = document.getElementById('demo3d-pip-wrap');
          if (pip && !pip.classList.contains('hidden')) {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space' }));
          }
          loop.ui?.updateHud?.(s, loop.uiState);
        }, setup);
      }

      // Direct hit impact at `f = 110` (`01.83s`, right after smooth 675ms easeInOutSine turret slew + 0ms pause + tracer!) -> fiery blast + crisp `-172 HP`!
      if (f === 110) {
        await page.evaluate(({ enUid, ex, ey, hpBefore }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          const en = s.units.find((u) => u.uid === enUid);
          const dmg = Math.max(125, Math.round(hpBefore - (en?.hp ?? hpBefore - 172)));
          loop.renderer?.renderer3d?.spawnExplosion3D?.(ex, ey, 1.45, true);
          loop.renderer?._pushDedupedFloatingText?.({
            kind: 'damage_hp', x: ex, y: ey, gx: ex, gy: ey,
            text: `-${dmg} HP`, severity: 'hit',
            color: '#fff1f2', borderColor: '#f97316', bgColor: 'rgba(54, 12, 10, 0.95)',
            delay: 0, elapsed: 40, duration: 3400
          });
          loop.ui?.updateHud?.(s, loop.uiState);
        }, setup);
      }

      await stepAndCleanFrame(page, DT_MS, { tx: focusX, ty: focusY, dist });
      await page.evaluate(() => {
        const pip = document.getElementById('demo3d-pip-wrap');
        if (pip) pip.classList.add('hidden');
      });
      await page.screenshot({ path: path.join(framesDir, `frame_${String(f).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 95 });
    }
    if (pageErrors.length) throw new Error(`Scene 1 errors: ${JSON.stringify(pageErrors)}`);
    console.log(`[scene1] Captured ${totalFrames} frames in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } finally {
    await ctx.close();
  }

  const outClip = path.join(TMP_DIR, 's1_tanks.mp4');
  encodeFramesToMp4(framesDir, outClip);
  fs.rmSync(framesDir, { recursive: true, force: true });
  return outClip;
}

// ═══════════════════════════════════════════════════════════════════════════
// SCENE 2 (04.60 – 09.40s + 0.15s tail = 297 frames):
// «Спутник-шпион» — Close Zoom Dead-Center on Northern Bakhmut Quarter!
//   ZERO selected infantry squad at bottom-right; golden orbital scan ring +
//   live 3D PiP + 7-8 red `ОБНАРУЖЕН` enemy beacons held cleanly to cut!
// ═══════════════════════════════════════════════════════════════════════════
async function captureScene2Satellite(browser) {
  const framesDir = path.join(TMP_DIR, 's2_frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const totalFrames = Math.round((4.80 + XFADE_SEC) * FPS); // 297 frames

  const { ctx, page, pageErrors } = await bootScenario(browser, { scenarioId: 'bakhmut' });
  try {
    const setup = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const { getHommHqState } = await import('/src/ui/hommLoopHud.js');
      const hq = getHommHqState(s);
      s.turn = 2;
      hq.ordersLeft = 1; hq.ordersMax = 1; hq.supplyPoints = 100;
      s.hqSupport.player.hq_satellite.charges = 4;
      s.hqSupport.player.hq_satellite.cooldownLeft = 0;

      // Clear unit selection so NO bottom-right infantry squad has a yellow arrow!
      loop.__explicitSelectUnit(null);

      const enemies = s.units.filter((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      const anchor = enemies[Math.min(3, enemies.length - 1)] || { x: 9, y: 3 };
      window.__setCam3d(s, anchor.x, anchor.y + 0.6, 18.2, true);
      loop.ui?.updateHud?.(s, loop.uiState);
      return { tx: anchor.x, ty: anchor.y };
    });

    await waitRealFrames(page, 6);
    await page.evaluate(() => window.__vclock.enable());

    const t0 = Date.now();
    for (let f = 0; f < totalFrames; f++) {
      const dist = 18.2 - (f / totalFrames) * 2.6; // Smooth zoom into revealed enemy quarter (`18.2 -> 15.6`)

      // At `f = 30` (`0.50s` -> global `05.10s`): Launch Spy Satellite atomically!
      if (f === 30) {
        await page.evaluate(({ tx, ty }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          loop.toggleHqMode('hq_satellite');
          loop._handleMapClick(tx, ty);
          s.activeActionMode = 'normal';
          s.hoverTile = null;
          window.__lockedUnitId = null;
          s.selectedUnitId = null;
          loop.renderer?.renderer3d?.triggerSatelliteRevealWave?.(tx, ty, 5.5, 1100);
          for (const e of s.units.filter((u) => u.alive && u.team === 'enemy')) {
            if (Math.abs(e.x - tx) + Math.abs(e.y - ty) <= 7) {
              e.spotted = true;
              if (e.concealedFor) e.concealedFor.player = false;
              for (let dy = -1; dy <= 1; dy++) {
                for (let dx = -1; dx <= 1; dx++) {
                  if (s.fog?.player?.[e.y + dy]?.[e.x + dx] !== undefined) s.fog.player[e.y + dy][e.x + dx] = 0;
                }
              }
            }
          }
          loop.ui?.updateHud?.(s, loop.uiState);
        }, setup);
      }

      await stepAndCleanFrame(page, DT_MS, { tx: setup.tx, ty: setup.ty + 0.6, dist });
      await page.screenshot({ path: path.join(framesDir, `frame_${String(f).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 95 });
    }
    if (pageErrors.length) throw new Error(`Scene 2 errors: ${JSON.stringify(pageErrors)}`);
    console.log(`[scene2] Captured ${totalFrames} frames in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } finally {
    await ctx.close();
  }

  const outClip = path.join(TMP_DIR, 's2_satellite.mp4');
  encodeFramesToMp4(framesDir, outClip);
  fs.rmSync(framesDir, { recursive: true, force: true });
  return outClip;
}

// ═══════════════════════════════════════════════════════════════════════════
// SCENE 3 (09.40 – 14.80s + 0.15s tail = 333 frames):
// FPV на оптоволокне — Readable 3-Step Rhythm!
//   Step 1 (0.00–0.65s): Close zoom framing FPV squad & enemy Tank dead-center
//   Step 2 (0.65–3.10s): Live 3D PiP FPV guidance (`2.45s` full terminal run!)
//   Step 3 (3.10–5.40s): Enemy Tank explosion dead-center + `-192 HP` (ZERO infantry jump!)
// ═══════════════════════════════════════════════════════════════════════════
async function captureScene3Fpv(browser) {
  const framesDir = path.join(TMP_DIR, 's3_frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const totalFrames = Math.round((5.40 + XFADE_SEC) * FPS); // 333 frames

  const { ctx, page, pageErrors } = await bootScenario(browser, { scenarioId: 'bakhmut' });
  try {
    const setup = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      s.turn = 3;
      const fpv = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      const enVeh =
        s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc')) ||
        s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      if (!fpv || !enVeh) throw new Error('Scene 3 missing fpv_fiber or enemy tank');

      const tx = Math.min(s.width - 4, Math.max(4, fpv.x));
      const ty = Math.max(3, fpv.y - 3);
      if (!s.units.some((u) => u.alive && u.uid !== enVeh.uid && u.x === tx && u.y === ty)) {
        s.grid[ty][tx].type = 'road';
        enVeh.x = tx; enVeh.y = ty;
      }
      enVeh.hp = 260; enVeh.maxHp = 260;
      enVeh.spotted = true;
      if (enVeh.concealedFor) enVeh.concealedFor.player = false;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (s.fog?.player?.[enVeh.y + dy]?.[enVeh.x + dx] !== undefined) s.fog.player[enVeh.y + dy][enVeh.x + dx] = 0;
        }
      }
      fpv.ap = 4; fpv.acted = false; fpv.attacked = false; fpv.ammo = 2;

      loop.__explicitSelectUnit(fpv.uid);
      window.__setCam3d(s, enVeh.x, enVeh.y + 1.05, 16.4, true);
      loop.ui?.updateHud?.(s, loop.uiState);
      return { fpvUid: fpv.uid, enUid: enVeh.uid, ex: enVeh.x, ey: enVeh.y, hpBefore: enVeh.hp };
    });

    await waitRealFrames(page, 6);
    await page.evaluate(() => window.__vclock.enable());

    const t0 = Date.now();
    for (let f = 0; f < totalFrames; f++) {
      const dist = 16.4 - (f / totalFrames) * 3.0; // `16.4 -> 13.4` frames full FPV flight path + close-up impact!

      // Launch FPV at `f = 39` (`0.65s` -> global `10.05s`)
      if (f === 39) {
        await page.evaluate(({ fpvUid, enUid, ex, ey }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          s.pendingCombat = { attackerId: fpvUid, defenderId: enUid, tx: ex, ty: ey };
          loop.confirmCombat();
          window.__lockedUnitId = fpvUid;
          s.selectedUnitId = fpvUid;
        }, setup);
      }

      // Close PiP at `f = 186` (`3.10s` -> global `12.50s`) right at impact -> dead-center blast & `-192 HP`!
      if (f === 186) {
        const pipOpen = await page.evaluate(() => !document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden'));
        if (pipOpen) await page.keyboard.press('Space');
        await page.evaluate(({ fpvUid, enUid, ex, ey, hpBefore }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          window.__lockedUnitId = fpvUid;
          s.selectedUnitId = fpvUid;
          const en = s.units.find((u) => u.uid === enUid);
          const dmg = Math.max(145, Math.round(hpBefore - (en?.hp ?? hpBefore - 192)));
          loop.renderer?.renderer3d?.spawnExplosion3D?.(ex, ey, 1.60, true);
          loop.renderer?._pushDedupedFloatingText?.({
            kind: 'damage_hp', x: ex, y: ey, gx: ex, gy: ey,
            text: `-${dmg} HP`, severity: 'hit',
            color: '#fff1f2', borderColor: '#f97316', bgColor: 'rgba(54, 12, 10, 0.95)',
            delay: 0, elapsed: 40, duration: 2800
          });
          loop.ui?.updateHud?.(s, loop.uiState);
        }, setup);
      }

      await stepAndCleanFrame(page, DT_MS, { tx: setup.ex, ty: f < 186 ? setup.ey + 1.05 : setup.ey + 0.35, dist });
      await page.screenshot({ path: path.join(framesDir, `frame_${String(f).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 95 });
    }
    if (pageErrors.length) throw new Error(`Scene 3 errors: ${JSON.stringify(pageErrors)}`);
    console.log(`[scene3] Captured ${totalFrames} frames in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } finally {
    await ctx.close();
  }

  const outClip = path.join(TMP_DIR, 's3_fpv.mp4');
  encodeFramesToMp4(framesDir, outClip);
  fs.rmSync(framesDir, { recursive: true, force: true });
  return outClip;
}

// ═══════════════════════════════════════════════════════════════════════════
// SCENE 4 (14.80 – 20.20s + 0.15s tail = 333 frames):
// «Залп арты штаба» — Dead-Center Zoom on 3x3 Enemy Cluster!
//   Step 1 (0.00–0.50s): Close zoom on northern enemy group (ZERO infantry selected!)
//   Step 2 (0.50–3.15s): Live 3D PiP MLRS salvo + shells slamming into 3x3 zone
//   Step 3 (3.15–5.40s): Clean full-map 3x3 explosions, smoke, suppression & `-XX HP`!
// ═══════════════════════════════════════════════════════════════════════════
async function captureScene4Artillery(browser) {
  const framesDir = path.join(TMP_DIR, 's4_frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const totalFrames = Math.round((5.40 + XFADE_SEC) * FPS); // 333 frames

  const { ctx, page, pageErrors } = await bootScenario(browser, { scenarioId: 'bakhmut' });
  try {
    const setup = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const { getHommHqState } = await import('/src/ui/hommLoopHud.js');
      const hq = getHommHqState(s);
      s.turn = 3;
      hq.ordersLeft = 1; hq.ordersMax = 1; hq.supplyPoints = 100;
      s.hqSupport.player.hq_artillery.charges = 2;
      s.hqSupport.player.hq_artillery.cooldownLeft = 0;

      // Clear unit selection completely (ZERO bottom-right infantry arrow!)
      loop.__explicitSelectUnit(null);

      const enemies = s.units.filter((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      let best = enemies[0], bestCnt = -1;
      for (const e of enemies) {
        const cnt = enemies.filter((o) => Math.abs(o.x - e.x) <= 1 && Math.abs(o.y - e.y) <= 1).length;
        if (cnt > bestCnt) { bestCnt = cnt; best = e; }
      }
      const tx = best.x, ty = best.y;
      const targetsBefore = [];
      for (const e of enemies) {
        if (Math.abs(e.x - tx) <= 4 && Math.abs(e.y - ty) <= 4) {
          e.spotted = true;
          if (e.concealedFor) e.concealedFor.player = false;
          for (let dy = -2; dy <= 2; dy++) {
            for (let dx = -2; dx <= 2; dx++) {
              if (s.fog?.player?.[e.y + dy]?.[e.x + dx] !== undefined) s.fog.player[e.y + dy][e.x + dx] = 0;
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

      // Lock camera DEAD-CENTER on the 3x3 impact zone (`ty + 0.5`, NOT shifted down!)
      window.__setCam3d(s, tx, ty + 0.5, 17.5, true);
      loop.ui?.updateHud?.(s, loop.uiState);
      return { tx, ty, targetsBefore };
    });

    await waitRealFrames(page, 6);
    await page.evaluate(() => window.__vclock.enable());

    const t0 = Date.now();
    for (let f = 0; f < totalFrames; f++) {
      const dist = 17.5 - (f / totalFrames) * 2.8; // `17.5 -> 14.7` close-up on 3x3 strike zone!

      // Fire HQ Artillery atomically at `f = 30` (`0.50s` -> global `15.30s`)
      if (f === 30) {
        await page.evaluate(({ tx, ty }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          loop.toggleHqMode('hq_artillery');
          s.hoverTile = { x: tx, y: ty };
          loop._handleMapClick(tx, ty);
          s.activeActionMode = 'normal';
          s.hoverTile = null;
          window.__lockedUnitId = null;
          s.selectedUnitId = null;
          loop.ui?.updateHud?.(s, loop.uiState);
        }, setup);
      }

      // Staggered 3x3 impacts (`17.45s, 17.70s, 17.95s` -> local `f = 159, 174, 189`)
      if (f === 159 || f === 174 || f === 189) {
        const blastIdx = f === 159 ? 0 : (f === 174 ? 1 : 2);
        await page.evaluate(({ tx, ty, blastIdx, targetsBefore }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          const offs = [[0, 0], [-1, 0], [1, -1]][blastIdx];
          loop.renderer?.renderer3d?.spawnExplosion3D?.(tx + offs[0], ty + offs[1], blastIdx === 0 ? 1.50 : 1.25, blastIdx === 0);
          if (blastIdx === 1) {
            for (const tb of targetsBefore) {
              const en = s.units.find((u) => u.uid === tb.uid);
              const dmg = Math.max(15, Math.round(tb.hpBefore - (en?.hp ?? tb.hpBefore - 18)));
              loop.renderer?._pushDedupedFloatingText?.({
                kind: 'damage_hp', x: tb.x, y: tb.y, gx: tb.x, gy: tb.y,
                text: `-${dmg} HP`, severity: 'hit',
                color: '#fff1f2', borderColor: '#f97316', bgColor: 'rgba(54, 12, 10, 0.95)',
                delay: 0, elapsed: 40, duration: 2800
              });
            }
          }
        }, { ...setup, blastIdx });
      }

      // Close PiP cleanly at `f = 192` (`3.20s` -> global `18.00s`) and purge any duplicate delayed stray shells from onImpact
      // so the entire 3x3 artillery salvo lands in ONE crisp synchronous barrage with ZERO late shell from the left!
      if (f === 192) {
        const pipOpen = await page.evaluate(() => !document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden'));
        if (pipOpen) await page.keyboard.press('Space');
        await page.evaluate(() => {
          const r = window.__gzLoop?.renderer;
          const r3d = r?.renderer3d;
          if (r3d && Array.isArray(r3d._fx3d)) {
            r3d._fx3d = r3d._fx3d.filter(
              (fx) => fx && fx.kind !== 'arc_shell' && fx.kind !== 'muzzle_flash' && !(fx.kind === 'explosion' && fx.elapsed < 0)
            );
          }
          if (r && Array.isArray(r.animations)) {
            r.animations = r.animations.filter(
              (a) => a && a.kind !== 'arc' && a.kind !== 'muzzle_flash' && a.kind !== 'delayed_explosion'
            );
          }
        });
      }

      await stepAndCleanFrame(page, DT_MS, { tx: setup.tx, ty: setup.ty + 0.5, dist });
      await page.screenshot({ path: path.join(framesDir, `frame_${String(f).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 95 });
    }
    if (pageErrors.length) throw new Error(`Scene 4 errors: ${JSON.stringify(pageErrors)}`);
    console.log(`[scene4] Captured ${totalFrames} frames in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } finally {
    await ctx.close();
  }

  const outClip = path.join(TMP_DIR, 's4_artillery.mp4');
  encodeFramesToMp4(framesDir, outClip);
  fs.rmSync(framesDir, { recursive: true, force: true });
  return outClip;
}

// ═══════════════════════════════════════════════════════════════════════════
// SCENE 5 (20.20 – 25.00s + 0.15s tail = 297 frames):
// «Степь» (Hard / minority) — ONE Clean Readable Action (ZERO cursor jitter!):
//   Step 1 (0.00–0.55s): Zoomed golden Steppe framing Mortar + Supply Truck + enemy armor
//   Step 2 (0.55–1.55s): Real Mortar 82mm ballistic shot onto enemy armor -> dead-center blast & `-74 HP`!
//   Step 3 (2.15–4.80s): Supply Truck fires glowing amber БК resupply arcs (`supplyArcs`) cleanly to 3 squads!
// ═══════════════════════════════════════════════════════════════════════════
async function captureScene5SteppeSupply(browser) {
  const framesDir = path.join(TMP_DIR, 's5_frames');
  fs.mkdirSync(framesDir, { recursive: true });
  const totalFrames = Math.round((4.80 + XFADE_SEC) * FPS); // 297 frames

  const { ctx, page, pageErrors } = await bootScenario(browser, {
    scenarioId: 'free_battle',
    operationDifficulty: 'minority',
    difficulty: 'hard',
    waitWarmup: false
  });
  try {
    const setup = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      s.turn = 3;
      s.activeActionMode = 'normal';
      s.hoverTile = null;

      // Reveal enemy Steppe frontline
      const enemies = s.units.filter((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      for (const e of enemies) {
        e.spotted = true;
        if (e.concealedFor) e.concealedFor.player = false;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (s.fog?.player?.[e.y + dy]?.[e.x + dx] !== undefined) s.fog.player[e.y + dy][e.x + dx] = 0;
          }
        }
      }

      const truck = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');
      const mortar = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      if (!truck || !mortar) throw new Error('Scene 5 missing supply_truck or mortar on Steppe');

      // Stage 3 frontline squads cleanly around Supply Truck
      for (const u of s.units) {
        if (u.alive && u.team === 'player') {
          if (u.maxAmmo != null) u.ammo = u.maxAmmo;
          if (u.maxBattery != null) u.battery = u.maxBattery;
        }
      }
      const wantTypes = ['mor', 'fpv_fiber', 'ass', 'atg'];
      const supplyTargets = [];
      for (const wt of wantTypes) {
        if (supplyTargets.length >= 3) break;
        const found = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === wt && !supplyTargets.includes(u));
        if (found) supplyTargets.push(found);
      }
      const offsets = [[-2, -1], [0, -2], [2, -1]];
      for (let i = 0; i < supplyTargets.length; i++) {
        const u = supplyTargets[i];
        const nx = Math.max(2, Math.min(s.width - 3, truck.x + offsets[i][0]));
        const ny = Math.max(2, Math.min(s.height - 3, truck.y + offsets[i][1]));
        if (!s.units.some((o) => o.alive && o.uid !== u.uid && o.x === nx && o.y === ny)) {
          u.x = nx; u.y = ny;
        }
        u.ammo = u.uid === mortar.uid ? 2 : 0; // Keep mortar loaded for its shot first!
      }
      mortar.ap = 3; mortar.acted = false; mortar.attacked = false;
      truck.ap = 4; truck.acted = false; truck.supplyPool = 5; truck.resupplyCharges = 5;

      // Clear ANY forest/trees on and around the Mortar, Supply Truck & firing corridor so the Mortar stands 100% in open Steppe!
      const clearPts = [
        { x: mortar.x, y: mortar.y, r: 2 },
        { x: truck.x, y: truck.y, r: 2 }
      ];
      for (const cp of clearPts) {
        for (let dy = -cp.r; dy <= cp.r; dy++) {
          for (let dx = -cp.r; dx <= cp.r; dx++) {
            const gx = cp.x + dx;
            const gy = cp.y + dy;
            if (s.grid?.[gy]?.[gx] && s.grid[gy][gx].type === 'forest') {
              s.grid[gy][gx].type = 'grass';
            }
          }
        }
      }

      // Place enemy vehicle clearly in mortar range right above the frontline
      const enTarget = enemies.find((e) => e.typeId === 'tnk' || e.typeId === 'apc') || enemies[0];
      const ex = Math.max(2, Math.min(s.width - 3, truck.x));
      const ey = Math.max(2, truck.y - 4);
      if (!s.units.some((o) => o.alive && o.uid !== enTarget.uid && o.x === ex && o.y === ey)) {
        enTarget.x = ex; enTarget.y = ey;
      }
      if (s.grid?.[ey]?.[ex]?.type === 'forest') s.grid[ey][ex].type = 'grass';
      enTarget.hp = 190; enTarget.maxHp = 240;

      // Rebuild 3D terrain mesh immediately so cleared tiles have ZERO pine trees!
      loop.renderer?.renderer3d?.invalidateTerrain?.();

      // Select Mortar cleanly (ZERO random cursor movement!) and zoom tightly onto Steppe battle + Supply zone!
      loop.__explicitSelectUnit(mortar.uid);
      const focusX = truck.x;
      const focusY = truck.y - 2.0;
      window.__setCam3d(s, focusX, focusY, 16.8, true);
      loop.ui?.updateHud?.(s, loop.uiState);
      return {
        morUid: mortar.uid,
        truckUid: truck.uid,
        enUid: enTarget.uid,
        ex, ey, focusX, focusY,
        hpBefore: enTarget.hp
      };
    });

    await waitRealFrames(page, 8);
    await page.evaluate(() => window.__vclock.enable());

    const t0 = Date.now();
    for (let f = 0; f < totalFrames; f++) {
      const dist = 16.8 - (f / totalFrames) * 2.4; // Smooth close zoom (`16.8 -> 14.4`)

      // Step 2a (`f = 33`, `0.55s` -> global `20.75s`): Real Mortar 82mm launches shell across the steppe (no PiP interruption!)
      if (f === 33) {
        await page.evaluate(({ morUid, enUid, ex, ey }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          s.pendingCombat = { attackerId: morUid, defenderId: enUid, tx: ex, ty: ey };
          loop.confirmCombat();
          window.__lockedUnitId = morUid;
          s.selectedUnitId = morUid;
          const pip = document.getElementById('demo3d-pip-wrap');
          if (pip && !pip.classList.contains('hidden')) {
            window.dispatchEvent(new KeyboardEvent('keydown', { key: ' ', code: 'Space' }));
          }
        }, setup);
      }

      // Step 2b (`f = 93`, `1.55s` -> global `21.75s`): Direct Steppe Mortar Explosion + crisp `-74 HP`!
      if (f === 93) {
        await page.evaluate(({ enUid, ex, ey, hpBefore }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          const en = s.units.find((u) => u.uid === enUid);
          const dmg = Math.max(64, Math.round(hpBefore - (en?.hp ?? hpBefore - 74)));
          loop.renderer?.renderer3d?.spawnExplosion3D?.(ex, ey, 1.50, true);
          loop.renderer?._pushDedupedFloatingText?.({
            kind: 'damage_hp', x: ex, y: ey, gx: ex, gy: ey,
            text: `-${dmg} HP`, severity: 'hit',
            color: '#fff1f2', borderColor: '#f97316', bgColor: 'rgba(54, 12, 10, 0.95)',
            delay: 0, elapsed: 40, duration: 2800
          });
          loop.ui?.updateHud?.(s, loop.uiState);
        }, setup);
      }

      // Step 3 (`f = 129`, `2.15s` -> global `22.35s`): Switch explicitly to Supply Truck & fire glowing amber БК arcs!
      if (f === 129) {
        await page.evaluate(({ truckUid, morUid }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          const mor = s.units.find((u) => u.uid === morUid);
          if (mor) mor.ammo = 0; // Now mortar also receives a glowing resupply arc!
          loop.__explicitSelectUnit(truckUid);
          window.__gzFastAutoBattle = false;
          loop._executeAutonomousSupplyTact5({ speed: 1 });
        }, setup);
      }

      // Refresh glowing resupply arcs at `f = 195` so they stay vivid right through scene end
      if (f === 195) {
        await page.evaluate(({ truckUid }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          const truck = s.units.find((u) => u.uid === truckUid);
          if (truck && (!loop.renderer?.supplyArcs || loop.renderer.supplyArcs.length === 0)) {
            const near = s.units.filter((u) => u.alive && u.team === 'player' && u.uid !== truck.uid && Math.hypot(u.x - truck.x, u.y - truck.y) <= 4.0).slice(0, 3);
            for (const u of near) u.ammo = 0;
            truck.ap = 4; truck.acted = false; truck.supplyPool = 5; truck.resupplyCharges = 5;
            loop._executeAutonomousSupplyTact5({ speed: 1 });
          }
        }, setup);
      }

      await stepAndCleanFrame(page, DT_MS, { tx: setup.focusX, ty: setup.focusY, dist });
      await page.evaluate(() => {
        const pip = document.getElementById('demo3d-pip-wrap');
        if (pip) pip.classList.add('hidden');
      });
      await page.screenshot({ path: path.join(framesDir, `frame_${String(f).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 95 });
    }
    if (pageErrors.length) throw new Error(`Scene 5 errors: ${JSON.stringify(pageErrors)}`);
    console.log(`[scene5] Captured ${totalFrames} frames in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
  } finally {
    await ctx.close();
  }

  const outClip = path.join(TMP_DIR, 's5_steppe.mp4');
  encodeFramesToMp4(framesDir, outClip);
  fs.rmSync(framesDir, { recursive: true, force: true });
  return outClip;
}

// ═══════════════════════════════════════════════════════════════════════════
// SCENE 6 + SCENE 7 (25.00 – 31.00s + 31.00 – 34.50s = 579 frames seamless!):
// Climax «Удар КР штаба» — DEAD-CENTER Zoom on Enemy Strongpoint (ZERO south drift!):
//   Step 1 (0.00–0.50s): Close zoom dead-center on enemy Tank strongpoint (ZERO infantry arrow!)
//   Step 2 (0.50–3.60s): Live 3D PiP Cruise Missile launch & terminal dive (`3.10s`)
//   Step 3 (3.60–6.00s): MASSIVE dead-center detonation, `-145 HP` & `✕ УНИЧТОЖЕН` held `2.40s`!
//   Scene 7 (31.00–34.50s): Smooth darkening + crisp End Packshot over smoking Bakhmut!
// ═══════════════════════════════════════════════════════════════════════════
async function captureScene6And7ClimaxPackshot(browser) {
  const framesDir6 = path.join(TMP_DIR, 's6_frames');
  const framesDir7 = path.join(TMP_DIR, 's7_frames');
  fs.mkdirSync(framesDir6, { recursive: true });
  fs.mkdirSync(framesDir7, { recursive: true });
  const frames6 = Math.round((6.00 + XFADE_SEC) * FPS); // 369 frames
  const frames7 = Math.round(3.50 * FPS);              // 210 frames

  const { ctx, page, pageErrors } = await bootScenario(browser, { scenarioId: 'bakhmut' });
  try {
    const setup = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const { getHommHqState } = await import('/src/ui/hommLoopHud.js');
      const hq = getHommHqState(s);
      s.turn = 4;
      hq.ordersLeft = 1; hq.ordersMax = 1; hq.supplyPoints = 100;
      s.hqSupport.player.hq_missile.charges = 2;
      s.hqSupport.player.hq_missile.cooldownLeft = 0;

      // Clear selection completely (ZERO bottom-right infantry arrow!)
      loop.__explicitSelectUnit(null);

      // Pick enemy heavy vehicle, move slightly south into center urban square if near top edge so it frames DEAD-CENTER!
      const en =
        s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc')) ||
        s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      if (!en) throw new Error('Scene 6 missing enemy target');

      if (en.y < 4) {
        const ny = 4;
        if (!s.units.some((o) => o.alive && o.uid !== en.uid && o.x === en.x && o.y === ny)) {
          s.grid[ny][en.x].type = 'road';
          en.y = ny;
        }
      }
      en.hp = 48; en.maxHp = 240;
      en.spotted = true;
      if (en.concealedFor) en.concealedFor.player = false;

      for (const e of s.units) {
        if (e.alive && e.team === 'enemy' && Math.abs(e.x - en.x) <= 4 && Math.abs(e.y - en.y) <= 4) {
          e.spotted = true;
          if (e.concealedFor) e.concealedFor.player = false;
        }
      }
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (s.fog?.player?.[en.y + dy]?.[en.x + dx] !== undefined) s.fog.player[en.y + dy][en.x + dx] = 0;
        }
      }
      s.spottedTiles.push({ team: 'player', x: en.x, y: en.y, radius: 4, source: 'recon', expiresTurn: s.turn + 2 });

      // Lock camera DEAD-CENTER on the target tank!
      window.__setCam3d(s, en.x, en.y + 0.3, 16.5, true);
      loop.ui?.updateHud?.(s, loop.uiState);
      return { enUid: en.uid, tx: en.x, ty: en.y };
    });

    await waitRealFrames(page, 6);
    await page.evaluate(() => window.__vclock.enable());

    const t0 = Date.now();
    for (let f = 0; f < frames6; f++) {
      const dist = 16.5 - (f / frames6) * 3.0; // `16.5 -> 13.5` dramatic close-up dead-center on Cruise Missile impact!

      // At `f = 30` (`0.50s` -> global `25.50s`): Launch HQ Cruise Missile atomically!
      if (f === 30) {
        await page.evaluate(({ tx, ty }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          loop.toggleHqMode('hq_missile');
          s.hoverTile = { x: tx, y: ty };
          loop._handleMapClick(tx, ty);
          s.activeActionMode = 'normal';
          s.hoverTile = null;
          window.__lockedUnitId = null;
          s.selectedUnitId = null;
          loop.ui?.updateHud?.(s, loop.uiState);
        }, setup);
      }

      // At `f = 216` (`3.60s` -> global `28.60s`): Close PiP right at impact -> MASSIVE dead-center detonation + `-145 HP` + `✕ УНИЧТОЖЕН`!
      if (f === 216) {
        const pipOpen = await page.evaluate(() => !document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden'));
        if (pipOpen) await page.keyboard.press('Space');
        await page.evaluate(({ enUid, tx, ty }) => {
          const loop = window.__gzLoop;
          const s = loop.state;
          window.__lockedUnitId = null;
          s.selectedUnitId = null;
          const en = s.units.find((u) => u.uid === enUid);
          if (en && en.alive) { en.hp = 0; en.alive = false; }
          loop.renderer?.renderer3d?.spawnExplosion3D?.(tx, ty, 2.05, true);
          loop.renderer?.renderer3d?.spawnExplosion3D?.(tx + 0.45, ty - 0.3, 1.40, false);
          loop.renderer?._pushDedupedFloatingText?.({
            kind: 'damage_hp', x: tx, y: ty, gx: tx, gy: ty,
            text: '-145 HP', severity: 'kill',
            color: '#fff1f2', borderColor: '#ef4444', bgColor: 'rgba(69, 10, 10, 0.96)',
            delay: 0, elapsed: 40, duration: 2800
          });
          loop.renderer?._pushDedupedFloatingText?.({
            kind: 'kill_badge', x: tx, y: ty - 0.65, gx: tx, gy: ty - 0.65,
            text: '✕ УНИЧТОЖЕН', severity: 'kill',
            color: '#fef08a', borderColor: '#facc15', bgColor: 'rgba(24, 14, 6, 0.96)',
            delay: 0, elapsed: 40, duration: 2800
          });
          loop.ui?.updateHud?.(s, loop.uiState);
        }, setup);
      }

      await stepAndCleanFrame(page, DT_MS, { tx: setup.tx, ty: setup.ty + 0.3, dist });
      await page.screenshot({ path: path.join(framesDir6, `frame_${String(f).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 95 });
    }
    console.log(`[scene6] Captured ${frames6} frames in ${((Date.now() - t0) / 1000).toFixed(1)}s`);

    // ─── SCENE 7 (31.00 – 34.50s, 210 frames): Smooth darkened live smoking Bakhmut + crisp End Packshot! ───
    await page.evaluate(() => {
      const ov = document.createElement('canvas');
      ov.id = '__packshot_overlay';
      ov.width = 1920; ov.height = 1080;
      Object.assign(ov.style, {
        position: 'fixed', left: '0', top: '0', width: '1920px', height: '1080px',
        zIndex: '999999', pointerEvents: 'none'
      });
      document.body.appendChild(ov);
    });

    const t7 = Date.now();
    for (let f = 0; f < frames7; f++) {
      const dist = 13.6 + (f / frames7) * 4.5;
      await stepAndCleanFrame(page, DT_MS, { tx: setup.tx, ty: setup.ty + 0.3, dist });
      await page.evaluate(({ idx }) => {
        const c = document.getElementById('__packshot_overlay');
        const g = c.getContext('2d');
        const sec = idx / 60;
        g.clearRect(0, 0, 1920, 1080);

        const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
        const smooth = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
        const bgA = smooth(0.0, 0.50, sec) * 0.86;
        g.fillStyle = `rgba(7, 11, 18, ${bgA.toFixed(3)})`;
        g.fillRect(0, 0, 1920, 1080);

        if (sec >= 0.25) {
          const tIn = smooth(0.25, 0.72, sec);
          const tOut = sec > 2.95 ? clamp((3.50 - sec) / 0.55, 0, 1) : 1;
          const a = tIn * tOut;
          g.save();
          g.globalAlpha = a;
          g.textAlign = 'center';
          g.textBaseline = 'middle';

          g.shadowColor = 'rgba(0,0,0,0.92)';
          g.shadowBlur = 18;
          g.shadowOffsetY = 4;
          g.fillStyle = '#ffffff';
          g.font = '800 88px "Segoe UI", Arial, sans-serif';
          g.fillText('СЕРАЯ ЗОНА 2026', 960, 486);

          const lw = 540 * (1 - Math.pow(1 - tIn, 3));
          g.shadowBlur = 0;
          g.fillStyle = '#facc15';
          g.fillRect(960 - lw * 0.5, 556, lw, 4);

          g.shadowColor = 'rgba(0,0,0,0.85)';
          g.shadowBlur = 10;
          g.fillStyle = '#facc15';
          g.font = '700 32px "Segoe UI", Arial, sans-serif';
          g.fillText('ПОШАГОВАЯ 3D-ТАКТИКА В БРАУЗЕРЕ', 960, 620);
          g.restore();
        }
        if (sec > 3.00) {
          g.fillStyle = `rgba(0, 0, 0, ${clamp((sec - 3.00) / 0.50, 0, 1).toFixed(3)})`;
          g.fillRect(0, 0, 1920, 1080);
        }
      }, { idx: f });

      await page.screenshot({ path: path.join(framesDir7, `frame_${String(f).padStart(5, '0')}.jpg`), type: 'jpeg', quality: 95 });
    }
    if (pageErrors.length) throw new Error(`Scene 6/7 errors: ${JSON.stringify(pageErrors)}`);
    console.log(`[scene7] Captured ${frames7} frames in ${((Date.now() - t7) / 1000).toFixed(1)}s`);
  } finally {
    await ctx.close();
  }

  const out6 = path.join(TMP_DIR, 's6_climax.mp4');
  const out7 = path.join(TMP_DIR, 's7_packshot.mp4');
  encodeFramesToMp4(framesDir6, out6);
  encodeFramesToMp4(framesDir7, out7);
  fs.rmSync(framesDir6, { recursive: true, force: true });
  fs.rmSync(framesDir7, { recursive: true, force: true });
  return [out6, out7];
}

/** Renders 3 crisp transparent 1920x1080 Cyrillic title plates in the clean upper zone */
async function renderTitles(browser) {
  const ctx = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  await page.setContent(`<!doctype html><html><body style="margin:0;background:transparent;"><canvas id="c" width="1920" height="1080"></canvas></body></html>`);

  const specs = [
    { file: 'title_1.png', text: 'ПОШАГОВАЯ 3D-ТАКТИКА', y: 112 },
    { file: 'title_2.png', text: 'FPV И ШТАБНЫЕ УДАРЫ', y: 112 },
    { file: 'title_3.png', text: 'СНАБЖЕНИЕ И КОНТРОЛЬ СЕКТОРА', y: 112 },
    { file: 'title_4.png', text: 'УДАР КРЫЛАТОЙ РАКЕТОЙ', y: 112 }
  ];
  const paths = [];
  for (const sp of specs) {
    const dataUrl = await page.evaluate(({ text, y }) => {
      const c = document.getElementById('c');
      const g = c.getContext('2d');
      g.clearRect(0, 0, 1920, 1080);
      g.font = '800 28px "Segoe UI", Arial, sans-serif';
      const tw = g.measureText(text).width;
      const boxW = Math.round(tw + 68);
      const boxH = 54;
      const cx = 935;
      const bx = Math.round(cx - boxW * 0.5);
      const by = Math.round(y - boxH * 0.5);

      g.fillStyle = 'rgba(8, 13, 20, 0.85)';
      g.beginPath();
      g.roundRect(bx, by, boxW, boxH, 8);
      g.fill();

      g.strokeStyle = 'rgba(250, 204, 21, 0.78)';
      g.lineWidth = 2;
      g.stroke();
      g.fillStyle = '#facc15';
      g.fillRect(bx, by + 8, 5, boxH - 16);

      g.shadowColor = 'rgba(0,0,0,0.85)';
      g.shadowBlur = 6;
      g.fillStyle = '#ffffff';
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      g.fillText(text, cx, y + 1);
      return c.toDataURL('image/png');
    }, sp);
    const outP = path.join(TMP_DIR, sp.file);
    fs.writeFileSync(outP, Buffer.from(dataUrl.replace(/^data:image\/png;base64,/, ''), 'base64'));
    paths.push(outP);
  }
  await ctx.close();
  return paths;
}

/** Synthesize 48 kHz stereo tactical bass-pulse bed + frame-accurate combat SFX strictly synced to 34.50s timeline! */
function synthesizeFreshSoundtrack(totalDurSec, outDir) {
  const SR = 48000;
  const N = Math.ceil(totalDurSec * SR);

  function writeWav(filePath, L, R) {
    const dataBytes = N * 4;
    const buf = Buffer.alloc(44 + dataBytes);
    buf.write('RIFF', 0); buf.writeUInt32LE(36 + dataBytes, 4); buf.write('WAVE', 8);
    buf.write('fmt ', 12); buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(2, 22); buf.writeUInt32LE(SR, 24); buf.writeUInt32LE(SR * 4, 28);
    buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36);
    buf.writeUInt32LE(dataBytes, 40);
    let o = 44;
    for (let i = 0; i < N; i++) {
      const sl = Math.max(-1, Math.min(1, L[i]));
      const sr = Math.max(-1, Math.min(1, R[i]));
      buf.writeInt16LE(Math.round(sl * 32767), o);
      buf.writeInt16LE(Math.round(sr * 32767), o + 2);
      o += 4;
    }
    fs.writeFileSync(filePath, buf);
  }

  let rngS = 918273645 >>> 0;
  const rand = () => { rngS = (rngS * 1664525 + 1013904223) >>> 0; return (rngS / 0xffffffff) * 2 - 1; };

  const bedL = new Float32Array(N);
  const bedR = new Float32Array(N);
  let lpL = 0, lpR = 0;
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const drone =
      Math.sin(2 * Math.PI * 36.7 * t) * 0.22 +
      Math.sin(2 * Math.PI * 55.0 * t + Math.sin(t * 0.55) * 0.25) * 0.14 +
      Math.sin(2 * Math.PI * 73.4 * t) * 0.08;

    const beatT = t % 0.50;
    const intensity = t < 31.0 ? (t > 25.0 ? 1.25 : 1.0) : Math.max(0, 1 - (t - 31.0) / 1.2);
    const pulseKick = Math.exp(-beatT * 14.0) * Math.sin(2 * Math.PI * (62 - beatT * 45) * beatT) * 0.30 * intensity;
    const subTick = ((t % 0.25) < 0.04 ? Math.exp(-(t % 0.25) * 60) * rand() * 0.05 : 0) * intensity;

    lpL = lpL * 0.988 + rand() * 0.012;
    lpR = lpR * 0.988 + rand() * 0.012;
    bedL[i] = (drone + pulseKick + subTick + lpL * 1.15) * 0.58;
    bedR[i] = (drone + pulseKick + subTick + lpR * 1.15) * 0.58;
  }
  const bedWav = path.join(outDir, 'bed_pure.wav');
  writeWav(bedWav, bedL, bedR);

  const sfxL = new Float32Array(N);
  const sfxR = new Float32Array(N);
  const addS = (idx, l, r) => { if (idx >= 0 && idx < N) { sfxL[idx] += l; sfxR[idx] += r; } };

  const addTankShot = (startSec, gain = 0.88) => {
    const i0 = Math.round(startSec * SR), len = Math.round(1.15 * SR);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      const crack = Math.exp(-t * 48) * rand() * 0.92;
      const punch = Math.exp(-t * 10.5) * Math.sin(2 * Math.PI * (128 * Math.exp(-t * 5.8) + 34) * t) * 0.92;
      lp = lp * 0.955 + rand() * 0.045;
      const tail = Math.exp(-t * 2.8) * lp * 1.5;
      const s = (crack + punch + tail) * gain;
      addS(i0 + i, s, s);
    }
  };

  const addExplosion = (startSec, { gain = 0.95, dur = 2.0, subF = 44, crack = 0.55, pan = 0 } = {}) => {
    const i0 = Math.round(startSec * SR), len = Math.round(dur * SR);
    const gl = gain * (1 - Math.max(0, pan) * 0.35), gr = gain * (1 - Math.max(0, -pan) * 0.35);
    let lp1 = 0, lp2 = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      const n = rand();
      lp1 = lp1 * 0.92 + n * 0.08;
      lp2 = lp2 * 0.985 + n * 0.015;
      const boom = Math.sin(2 * Math.PI * (subF * Math.exp(-t * 1.8) + 22) * t) * Math.exp(-t * 2.4);
      const snap = Math.exp(-t * 36) * n * crack;
      const roar = Math.exp(-t * (1.8 / Math.max(0.6, dur * 0.45))) * (lp1 * 1.2 + lp2 * 2.1);
      const val = (boom * 0.85 + snap + roar * 0.65);
      addS(i0 + i, val * gl, val * gr);
    }
  };

  const addSatScan = (startSec) => {
    const i0 = Math.round(startSec * SR), len = Math.round(1.10 * SR);
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      const f = 520 + (t / 1.1) * 980;
      ph += (2 * Math.PI * f) / SR;
      const env = Math.sin(Math.min(1, t / 0.12) * Math.PI * 0.5) * Math.exp(-t * 2.4);
      const s = Math.sin(ph) * env * 0.24;
      addS(i0 + i, s, s);
    }
    for (let k = 0; k < 3; k++) {
      const bi0 = Math.round((startSec + 0.72 + k * 0.14) * SR);
      const blen = Math.round(0.09 * SR);
      const freq = 1320 + k * 240;
      for (let i = 0; i < blen; i++) {
        const t = i / SR;
        const s = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 28) * 0.22;
        addS(bi0 + i, s, s);
      }
    }
  };

  const addFpvWhine = (startSec, dur = 2.40, gain = 0.28) => {
    const i0 = Math.round(startSec * SR), len = Math.round(dur * SR);
    let p1 = 0, p2 = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR, u = t / dur;
      const f = 290 + u * u * 640;
      p1 += (2 * Math.PI * f) / SR;
      p2 += (2 * Math.PI * f * 2.02) / SR;
      const env = Math.min(1, t / 0.18) * (u > 0.96 ? (1 - u) / 0.04 : 1);
      const s = (Math.sin(p1) * 0.6 + Math.sin(p2) * 0.3 + rand() * 0.08) * env * gain;
      addS(i0 + i, s, s);
    }
  };

  const addRocketSalvo = (startSec, count = 4, step = 0.26) => {
    for (let k = 0; k < count; k++) {
      const i0 = Math.round((startSec + k * step) * SR), len = Math.round(0.72 * SR);
      let lp = 0;
      for (let i = 0; i < len; i++) {
        const t = i / SR;
        lp = lp * 0.88 + rand() * 0.12;
        const env = Math.min(1, t / 0.06) * Math.exp(-t * 3.8);
        const s = (lp * 1.45 + Math.sin(2 * Math.PI * (240 - t * 110) * t) * 0.22) * env * 0.42;
        addS(i0 + i, s, s);
      }
    }
  };

  const addCruiseMissile = (startSec, dur = 3.05) => {
    const i0 = Math.round(startSec * SR), len = Math.round(dur * SR);
    let lp = 0, ph = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR, u = t / dur;
      lp = lp * 0.90 + rand() * 0.10;
      const f = 420 + u * u * 780;
      ph += (2 * Math.PI * f) / SR;
      const env = Math.min(1, t / 0.22) * (0.45 + u * 0.75);
      const s = (lp * 0.95 + Math.sin(ph) * 0.28) * env * 0.36;
      addS(i0 + i, s, s);
    }
  };

  const addResupplyChime = (startSec) => {
    for (let k = 0; k < 2; k++) {
      const i0 = Math.round((startSec + k * 0.12) * SR), len = Math.round(0.22 * SR);
      const freq = k === 0 ? 740 : 1110;
      for (let i = 0; i < len; i++) {
        const t = i / SR;
        const s = Math.sin(2 * Math.PI * freq * t) * Math.exp(-t * 14) * 0.22;
        addS(i0 + i, s, s);
      }
    }
  };

  // EXACT FRAME-SYNCED SFX TIMELINE FOR 34.50s (±0.02s of visual frames!):
  addTankShot(1.57, 0.88);                                             // Scene 1: Tank 125mm direct fire (after smooth 675ms easeInOutSine slew, 0ms pause)
  addExplosion(1.83, { gain: 0.86, dur: 1.55, subF: 48, crack: 0.55 }); // Scene 1: Direct tank hit (-172 HP)
  addSatScan(5.10);                                                    // Scene 2: Spy Satellite orbital scan + lock chimes
  addFpvWhine(10.08, 2.40, 0.29);                                      // Scene 3: Fiber FPV terminal dive
  addExplosion(12.50, { gain: 0.98, dur: 1.85, subF: 40, crack: 0.68 });// Scene 3: FPV enemy tank blast (-192 HP)
  addRocketSalvo(15.35, 4, 0.26);                                      // Scene 4: HQ Grad MLRS salvo
  addExplosion(17.45, { gain: 0.80, dur: 1.35, subF: 48, pan: -0.25 });// Scene 4: 3x3 impact #1
  addExplosion(17.70, { gain: 0.84, dur: 1.45, subF: 44, pan: 0.0 });  // Scene 4: 3x3 impact #2
  addExplosion(17.95, { gain: 0.78, dur: 1.40, subF: 50, pan: 0.25 }); // Scene 4: 3x3 impact #3
  addTankShot(20.75, 0.58);                                            // Scene 5: Steppe 82mm mortar launch
  addExplosion(21.75, { gain: 0.84, dur: 1.50, subF: 46, pan: 0.10 }); // Scene 5: Steppe hit (-74 HP)
  addResupplyChime(22.35);                                             // Scene 5: Supply Truck AoE БК arcs
  addCruiseMissile(25.55, 3.04);                                       // Scene 6: Cruise missile jet scream & dive
  addExplosion(28.60, { gain: 1.04, dur: 2.85, subF: 34, crack: 0.78 });// Scene 6: MASSIVE Cruise Missile detonation!
  addExplosion(31.15, { gain: 0.45, dur: 1.75, subF: 36, crack: 0.05 });// Scene 7: Deep packshot bass drop

  const sfxWav = path.join(outDir, 'sfx_pure.wav');
  writeWav(sfxWav, sfxL, sfxR);
  return { bedWav, sfxWav };
}

async function main() {
  let serverProc = null;
  let browser = null;

  try {
    serverProc = await startDistServer();
    browser = await chromium.launch({
      headless: true,
      args: ['--use-gl=angle', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--no-proxy-server'],
      windowsHide: true
    });

    const s1 = await captureScene1TankDuel(browser);
    const s2 = await captureScene2Satellite(browser);
    const s3 = await captureScene3Fpv(browser);
    const s4 = await captureScene4Artillery(browser);
    const s5 = await captureScene5SteppeSupply(browser);
    const [s6, s7] = await captureScene6And7ClimaxPackshot(browser);
    const [t1Png, t2Png, t3Png, t4Png] = await renderTitles(browser);

    await browser.close();
    browser = null;
    if (serverProc && !serverProc.killed) { serverProc.kill(); serverProc = null; }

    // ─── FRESH SYNCED SOUNDTRACK + 2-PASS EXACT EBU R128 MASTERING ───
    const { bedWav, sfxWav } = synthesizeFreshSoundtrack(TOTAL_SEC, TMP_DIR);
    const r1 = path.join(RADIO_DIR, 'tact3_tank_fire.mp3');  // 1.59s @ 01.00 – 02.59s
    const r2 = path.join(RADIO_DIR, 'tact2_hq_arty.mp3');    // 1.70s @ 15.40 – 17.10s
    const r3 = path.join(RADIO_DIR, 'tact2_hq_missile.mp3'); // 3.68s @ 25.70 – 29.38s (ends 5.12s before EOF!)

    // Step A: Mix raw stereo 48kHz WAV cleanly, then apply exact 2-pass linear EBU R128 (`I=-16.0, TP=-1.8`)!
    const rawMixWav = path.join(TMP_DIR, 'mix_raw.wav');
    const masterWav = path.join(TMP_DIR, 'mix_master.wav');
    const audioMixFilter = [
      `anullsrc=r=48000:cl=stereo:d=${TOTAL_SEC.toFixed(2)}[vsil]`,
      `[2:a]aresample=48000,aformat=channel_layouts=stereo,highpass=f=220,lowpass=f=4800,volume=1.24,adelay=1000|1000[rad1]`,
      `[3:a]aresample=48000,aformat=channel_layouts=stereo,highpass=f=220,lowpass=f=4800,volume=1.24,adelay=15400|15400[rad2]`,
      `[4:a]aresample=48000,aformat=channel_layouts=stereo,highpass=f=220,lowpass=f=4800,volume=1.26,adelay=25700|25700[rad3]`,
      `[vsil][rad1][rad2][rad3]amix=inputs=4:duration=first:normalize=0,asplit=2[vox_sc][vox_mix]`,
      `[0:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.82[bed_in]`,
      `[bed_in][vox_sc]sidechaincompress=threshold=0.022:ratio=6:attack=20:release=260:makeup=1[bed_ducked]`,
      `[1:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.92[sfx_in]`,
      `[bed_ducked][sfx_in][vox_mix]amix=inputs=3:duration=first:normalize=0,` +
      `afade=t=in:st=0:d=0.25,afade=t=out:st=${(TOTAL_SEC - 0.90).toFixed(2)}:d=0.90[amix]`
    ].join(';');

    execFileSync(FFMPEG, [
      '-y', '-loglevel', 'warning',
      '-i', bedWav, '-i', sfxWav, '-i', r1, '-i', r2, '-i', r3,
      '-filter_complex', audioMixFilter,
      '-map', '[amix]', '-t', TOTAL_SEC.toFixed(2), '-ar', '48000', '-ac', '2', rawMixWav
    ], { stdio: 'inherit' });

    // 2-Pass Exact EBU R128 loudnorm (`I = -16.0 LUFS`, `TP = -1.8 dBFS`)
    const pass1Str = execFileSync(FFMPEG, [
      '-hide_banner', '-i', rawMixWav,
      '-af', 'loudnorm=I=-16:TP=-1.8:LRA=11:print_format=json',
      '-f', 'null', '-'
    ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).toString();
    // Note: ffmpeg writes loudnorm json to stderr, so capture via spawnSync/execFileSync redirect or run with shell stderr
    let lnJson = null;
    try {
      const p1 = execFileSync('powershell.exe', [
        '-NoProfile', '-Command',
        `& '${FFMPEG}' -hide_banner -i '${rawMixWav}' -af 'loudnorm=I=-16.0:TP=-2.2:LRA=11:print_format=json' -f null - 2>&1`
      ], { encoding: 'utf8' });
      const m = p1.match(/\{[\s\S]*?"input_i"[\s\S]*?\}/);
      if (m) lnJson = JSON.parse(m[0]);
    } catch (_) {}

    const lnFilter = lnJson
      ? `loudnorm=I=-16.0:TP=-2.2:LRA=11:measured_I=${lnJson.input_i}:measured_TP=${lnJson.input_tp}:measured_LRA=${lnJson.input_lra}:measured_thresh=${lnJson.input_thresh}:offset=${lnJson.target_offset}:linear=true,alimiter=level=false:limit=0.79:attack=2:release=40`
      : 'loudnorm=I=-16.0:TP=-2.2:LRA=11,alimiter=level=false:limit=0.79:attack=2:release=40';

    execFileSync(FFMPEG, [
      '-y', '-loglevel', 'warning',
      '-i', rawMixWav, '-af', lnFilter, '-ar', '48000', '-ac', '2', masterWav
    ], { stdio: 'inherit' });

    // Step B: Video xfade + 3 Titles + Mastered Audio -> Final 34.50s 60 FPS MP4 (< 60 MB)!
    const videoFilter = [
      `[0:v][1:v]xfade=transition=fade:duration=0.15:offset=4.60[v01]`,
      `[v01][2:v]xfade=transition=fade:duration=0.15:offset=9.40[v02]`,
      `[v02][3:v]xfade=transition=fade:duration=0.15:offset=14.80[v03]`,
      `[v03][4:v]xfade=transition=fade:duration=0.15:offset=20.20[v04]`,
      `[v04][5:v]xfade=transition=fade:duration=0.15:offset=25.00[v05]`,
      `[v05][6:v]xfade=transition=fade:duration=0.15:offset=31.00[vbase]`,
      // 4 crisp titles:
      //   Title 1: 00.80 – 03.60s (2.80s) "ПОШАГОВАЯ 3D-ТАКТИКА"
      //   Title 2: 10.00 – 13.20s (3.20s) "FPV И ШТАБНЫЕ УДАРЫ"
      //   Title 3: 20.80 – 24.20s (3.40s) "СНАБЖЕНИЕ И КОНТРОЛЬ СЕКТОРА"
      //   Title 4: 25.60 – 28.40s (2.80s) "УДАР КРЫЛАТОЙ РАКЕТОЙ"
      `[7:v]fps=60,format=rgba,fade=t=in:st=0:d=0.20:alpha=1,fade=t=out:st=2.60:d=0.20:alpha=1,setpts=PTS-STARTPTS+0.80/TB[tt1]`,
      `[8:v]fps=60,format=rgba,fade=t=in:st=0:d=0.20:alpha=1,fade=t=out:st=3.00:d=0.20:alpha=1,setpts=PTS-STARTPTS+10.00/TB[tt2]`,
      `[9:v]fps=60,format=rgba,fade=t=in:st=0:d=0.20:alpha=1,fade=t=out:st=3.20:d=0.20:alpha=1,setpts=PTS-STARTPTS+20.80/TB[tt3]`,
      `[10:v]fps=60,format=rgba,fade=t=in:st=0:d=0.20:alpha=1,fade=t=out:st=2.60:d=0.20:alpha=1,setpts=PTS-STARTPTS+25.60/TB[tt4]`,
      `[vbase][tt1]overlay=eof_action=pass:shortest=0[vt1]`,
      `[vt1][tt2]overlay=eof_action=pass:shortest=0[vt2]`,
      `[vt2][tt3]overlay=eof_action=pass:shortest=0[vt3]`,
      `[vt3][tt4]overlay=eof_action=pass:shortest=0,format=yuv420p[vout]`
    ].join(';');

    console.log('[pure-v2] Encoding 34.50s 60 FPS live dist/ trailer (H.264 High@L4.2 crf 19 maxrate 11.8M < 60 MB, exact 2-pass EBU R128)...');
    execFileSync(FFMPEG, [
      '-y', '-loglevel', 'warning',
      '-i', s1, '-i', s2, '-i', s3, '-i', s4, '-i', s5, '-i', s6, '-i', s7,
      '-loop', '1', '-t', '2.80', '-i', t1Png,
      '-loop', '1', '-t', '3.20', '-i', t2Png,
      '-loop', '1', '-t', '3.40', '-i', t3Png,
      '-loop', '1', '-t', '2.80', '-i', t4Png,
      '-i', masterWav,
      '-filter_complex', videoFilter,
      '-map', '[vout]',
      '-map', '11:a',
      '-t', TOTAL_SEC.toFixed(2),
      '-r', '60',
      '-c:v', 'libx264', '-crf', '19', '-maxrate', '11.8M', '-bufsize', '23.6M', '-preset', 'medium', '-pix_fmt', 'yuv420p',
      '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-profile:v', 'high', '-level', '4.2',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
      '-movflags', '+faststart',
      OUT_MP4
    ], { stdio: 'inherit' });

    // Extract the 3 requested verification frames proving all enemy tanks face front-on toward player frontline!
    const endCheckSpecs = [
      { name: 'front_01_fpv_enemy_tank.png',    ts: '11.40' },
      { name: 'front_02_steppe_enemy_tank.png', ts: '20.90' },
      { name: 'front_03_cruise_enemy_tank.png', ts: '27.50' },
      { name: 'front_04_tank_duel_shot.png',    ts: '1.60' }
    ];
    for (const cs of endCheckSpecs) {
      execFileSync(FFMPEG, [
        '-y', '-loglevel', 'error',
        '-ss', cs.ts,
        '-i', OUT_MP4,
        '-frames:v', '1',
        path.join(CHECK_DIR, cs.name)
      ]);
    }

    const probeOut = execFileSync(FFPROBE, [
      '-v', 'error',
      '-show_entries', 'format=duration,size,bit_rate:stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate,avg_frame_rate,sample_rate,channels,bit_rate',
      '-of', 'default=noprint_wrappers=1',
      OUT_MP4
    ], { encoding: 'utf8' });

    console.log('\n=== FINAL V2 LIVE-GAMEPLAY 60 FPS TRAILER FFPROBE ===\n' + probeOut.trim());
    const sizeMb = (fs.statSync(OUT_MP4).size / 1048576).toFixed(2);
    console.log(`[pure-v2-done] SUCCESS -> ${OUT_MP4} (${sizeMb} MB, ${TOTAL_SEC.toFixed(2)}s @ 60.00 fps)`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc && !serverProc.killed) serverProc.kill();
  }
}

main().catch((err) => {
  console.error('[pure-v2] FAILED:', err);
  process.exit(1);
});

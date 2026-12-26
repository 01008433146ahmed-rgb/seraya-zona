#!/usr/bin/env node
/**
 * Records 6 dynamic, close-up 1920x1080 live gameplay scenes from production `dist/`
 * for the reworked VK Play trailer (32.5s total with packshot, zero UI clutter, zero pauses > 1s).
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const TMP_DIR = path.join(ROOT_DIR, 'marketing', 'vkplay_media', '_tmp_v2');
const PORT = Number(process.env.GZ_TRAILER_V2_PORT || 8774);
const URL = `http://127.0.0.1:${PORT}/`;

fs.rmSync(TMP_DIR, { recursive: true, force: true });
fs.mkdirSync(TMP_DIR, { recursive: true });

async function startDistServer() {
  const child = spawn(process.execPath, ['scripts/dev_server.mjs'], {
    cwd: ROOT_DIR,
    env: { ...process.env, GZ_PORT: String(PORT), GZ_SERVE_ROOT: DIST_DIR },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('dist server startup timeout')), 12000);
    child.stdout.on('data', (buf) => {
      if (String(buf).includes(String(PORT))) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`dist server exited early with code ${code}`));
    });
  });
  return child;
}

const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));
async function waitFrames(page, n = 4) {
  await page.evaluate(
    (count) =>
      new Promise((res) => {
        let i = 0;
        const tick = () => (++i >= count ? res() : requestAnimationFrame(tick));
        requestAnimationFrame(tick);
      }),
    n
  );
}

/**
 * Hides any system targeting/cancel bars ("Кликните квадрат... [Отменить режим]"),
 * stale toasts, or overlapping banners so gameplay footage stays 100% clean.
 */
async function installTrailerUiCleaner(page) {
  await page.evaluate(() => {
    const style = document.createElement('style');
    style.id = 'trailer-clean-css';
    style.textContent = `
      #mode-banner, .mode-banner, #hq-mode-banner, #targeting-banner,
      #toast-box, .toast-banner, #radio-subtitle-banner, #radio-comms-banner {
        display: none !important;
        opacity: 0 !important;
        visibility: hidden !important;
      }
    `;
    document.head.appendChild(style);
    // Helper for exact 3D camera center + close-up zoom (`centerOnTile` + `goalDistance`)
    window.__trailerFocus = (gx, gy, dist, instant = false) => {
      const cam = window.__gzLoop?.renderer?.renderer3d?.camera;
      if (!cam) return;
      if (gx != null && gy != null && typeof cam.centerOnTile === 'function') {
        cam.centerOnTile(gx, gy, 0, instant);
      }
      if (Number.isFinite(dist)) {
        cam.goalDistance = dist;
        cam.userCameraDistance = dist;
        if (instant) cam.distance = dist;
      }
    };
    window.__trailerCam = (dist, instant = false) => window.__trailerFocus(null, null, dist, instant);
  });
}

async function recordScene(browser, name, setupFn, actionFn) {
  const ctx = await browser.newContext({
    viewport: { width: 1920, height: 1080 },
    deviceScaleFactor: 1,
    recordVideo: { dir: TMP_DIR, size: { width: 1920, height: 1080 } }
  });
  const t0 = Date.now();
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(String(e?.stack || e)));

  await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
  await page.waitForSelector('#menu-route-bakhmut', { state: 'visible', timeout: 15000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 15000 });
  await installTrailerUiCleaner(page);

  const setupRes = await setupFn(page);
  await waitFrames(page, 6);

  const trimStart = (Date.now() - t0) / 1000;
  const beats = {};
  const markBeat = (bName) => {
    beats[bName] = Number((((Date.now() - t0) / 1000) - trimStart).toFixed(2));
  };

  await actionFn(page, setupRes, markBeat);
  await waitFrames(page, 3);
  const trimEnd = (Date.now() - t0) / 1000;
  const videoPath = await page.video().path();
  await ctx.close();

  if (errors.length > 0) {
    throw new Error(`Page errors in scene ${name}: ${JSON.stringify(errors)}`);
  }
  const rec = {
    name,
    path: videoPath,
    trimStart: Number(trimStart.toFixed(2)),
    trimEnd: Number(trimEnd.toFixed(2)),
    duration: Number((trimEnd - trimStart).toFixed(2)),
    beats
  };
  console.log(`[trailer-v2] Scene ${name}:`, JSON.stringify(rec));
  return rec;
}

async function startBakhmut(page) {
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
  await page.waitForFunction(() => Boolean(window.__gzDemo3dStatus?.warmedUp), { timeout: 20000 });
  await waitFrames(page, 10);
}

async function main() {
  let serverProc = null;
  let browser = null;
  const scenes = [];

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

    // ─── SCENE 1 (4.5s): Bakhmut Panorama + Smooth Push-In + Tank Maneuver ───
    scenes.push(
      await recordScene(
        browser,
        's1_bakhmut_tank',
        async (page) => {
          await startBakhmut(page);
          await page.evaluate(() => {
            const loop = window.__gzLoop;
            const s = loop.state;
            const tnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
            if (tnk) loop.selectUnitById(tnk.uid, { noCamera: true });
            window.__trailerFocus(tnk ? tnk.x : 8.5, tnk ? tnk.y - 1.5 : 10.5, 25.5, true);
            loop.ui?.updateHud?.(s, loop.uiState);
          });
        },
        async (page, _s, mark) => {
          mark('push_in');
          // Immediate dramatic camera push-in onto the 3D armored column (25.5 -> 16.5!)
          await page.evaluate(() => {
            const s = window.__gzLoop.state;
            const tnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
            window.__trailerFocus(tnk ? tnk.x : 8.5, tnk ? tnk.y - 2.0 : 10.0, 16.5, false);
          });
          await waitMs(750);
          mark('tank_roll');
          await page.evaluate(async () => {
            const loop = window.__gzLoop;
            const s = loop.state;
            const { MapEngine } = await import('/src/core/map.js');
            const tnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
            if (!tnk) return;
            loop.selectUnitById(tnk.uid, { noCamera: true });
            const reach = MapEngine.getReachableTiles(s, tnk) || [];
            reach.sort((a, b) => a.y - b.y || Math.abs(a.x - tnk.x) - Math.abs(b.x - tnk.x));
            if (reach[0]) {
              loop.renderer?.glideTo?.(s, reach[0].x, reach[0].y, 850);
              loop._handleMapClick(reach[0].x, reach[0].y);
            }
          });
          await waitMs(2300);
          // Follow with second unit quick advance so zero stillness in final second
          await page.evaluate(async () => {
            const loop = window.__gzLoop;
            const s = loop.state;
            const { MapEngine } = await import('/src/core/map.js');
            const apc = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'apc');
            if (!apc) return;
            const reach = MapEngine.getReachableTiles(s, apc) || [];
            reach.sort((a, b) => a.y - b.y);
            if (reach[0]) {
              loop.selectUnitById(apc.uid, { noCamera: true });
              loop._handleMapClick(reach[0].x, reach[0].y);
            }
          });
          await waitMs(1400);
        }
      )
    );

    // ─── SCENE 2 (5.4s): Close-Up Fiber FPV 3D PiP + Fiery Blast & -192 HP ───
    scenes.push(
      await recordScene(
        browser,
        's2_fpv_fiber',
        async (page) => {
          await startBakhmut(page);
          return page.evaluate(() => {
            const loop = window.__gzLoop;
            const s = loop.state;
            const fpv = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
            const enVeh =
              s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc')) ||
              s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
            const tx = Math.min(s.width - 3, Math.max(3, fpv.x));
            const ty = Math.max(3, fpv.y - 3);
            if (!s.units.some((u) => u.alive && u.uid !== enVeh.uid && u.x === tx && u.y === ty)) {
              s.grid[ty][tx].type = 'road';
              enVeh.x = tx;
              enVeh.y = ty;
            }
            enVeh.hp = 260;
            enVeh.maxHp = 260;
            enVeh.spotted = true;
            if (enVeh.concealedFor) enVeh.concealedFor.player = false;
            for (let dy = -3; dy <= 3; dy++) {
              for (let dx = -3; dx <= 3; dx++) {
                if (s.fog?.player?.[enVeh.y + dy]?.[enVeh.x + dx] !== undefined) s.fog.player[enVeh.y + dy][enVeh.x + dx] = 0;
              }
            }
            fpv.ap = 4;
            fpv.acted = false;
            fpv.attacked = false;
            fpv.ammo = 2;
            loop.selectUnitById(fpv.uid, { noCamera: true });
            window.__trailerFocus(enVeh.x, enVeh.y + 0.5, 19.5, true);
            loop.ui?.updateHud?.(s, loop.uiState);
            return { fpvUid: fpv.uid, enUid: enVeh.uid, ex: enVeh.x, ey: enVeh.y, hpBefore: enVeh.hp };
          });
        },
        async (page, info, mark) => {
          mark('fpv_launch');
          await page.evaluate(({ fpvUid, enUid, ex, ey }) => {
            const loop = window.__gzLoop;
            const s = loop.state;
            window.__trailerFocus(ex, ey + 0.3, 16.5, false);
            s.pendingCombat = { attackerId: fpvUid, defenderId: enUid, tx: ex, ty: ey };
            loop.confirmCombat();
          }, info);
          await page.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 6000 }).catch(() => {});
          await waitMs(2550);
          mark('fpv_impact');
          const pipOpen = await page.evaluate(() => !document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden'));
          if (pipOpen) await page.keyboard.press('Space');
          await waitMs(260);
          await page.evaluate(({ enUid, ex, ey, hpBefore }) => {
            const loop = window.__gzLoop;
            const en = loop.state.units.find((u) => u.uid === enUid);
            const dmg = Math.max(96, Math.round(hpBefore - (en?.hp ?? 0)));
            loop.renderer?.renderer3d?.spawnExplosion3D?.(ex, ey, 1.45, true);
            loop.renderer?._pushDedupedFloatingText?.({
              kind: 'damage_hp',
              x: ex,
              y: ey,
              gx: ex,
              gy: ey,
              text: `-${dmg} HP`,
              severity: 'hit',
              color: '#fff1f2',
              borderColor: '#f97316',
              bgColor: 'rgba(54, 12, 10, 0.96)',
              delay: 0,
              elapsed: 40,
              duration: 2400
            });
            window.__trailerCam(15.0, false);
          }, info);
          await waitMs(2350);
        }
      )
    );

    // ─── SCENE 3 (5.4s): HQ Spy Satellite 3D PiP + Golden Orbital Reveal ───
    scenes.push(
      await recordScene(
        browser,
        's3_satellite_pip',
        async (page) => {
          await startBakhmut(page);
          return page.evaluate(async () => {
            const loop = window.__gzLoop;
            const s = loop.state;
            const { getHommHqState } = await import('/src/ui/hommLoopHud.js');
            const hq = getHommHqState(s);
            hq.ordersLeft = 1;
            hq.ordersMax = 1;
            hq.supplyPoints = 100;
            s.hqSupport.player.hq_satellite.charges = 4;
            s.hqSupport.player.hq_satellite.cooldownLeft = 0;
            const enemies = s.units.filter((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
            const anchor = enemies[Math.min(2, enemies.length - 1)] || { x: 9, y: 4 };
            window.__trailerFocus(anchor.x + 0.5, anchor.y + 1.0, 24.0, true);
            loop.ui?.updateHud?.(s, loop.uiState);
            return { tx: anchor.x, ty: anchor.y };
          });
        },
        async (page, info, mark) => {
          mark('sat_trigger');
          await page.evaluate(({ tx, ty }) => {
            const loop = window.__gzLoop;
            loop.toggleHqMode('hq_satellite');
            loop._handleMapClick(tx, ty);
            loop.state.activeActionMode = 'normal';
            window.__trailerFocus(tx + 0.5, ty + 0.8, 19.5, false);
            loop.ui?.updateHud?.(loop.state, loop.uiState);
          }, info);
          await page.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 6000 }).catch(() => {});
          await waitMs(1700);
          mark('sat_reveal');
          // Keep camera smoothly centered on revealed enemy cluster (prevent auto-focus back to south ally!)
          await page.evaluate(({ tx, ty }) => window.__trailerFocus(tx + 0.5, ty + 0.8, 19.0, false), info);
          await waitMs(2300);
          const pipOpen = await page.evaluate(() => !document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden'));
          if (pipOpen) await page.keyboard.press('Space');
          await page.evaluate(({ tx, ty }) => window.__trailerFocus(tx + 0.5, ty + 0.8, 18.5, false), info);
          await waitMs(1350);
        }
      )
    );

    // ─── SCENE 4 (5.4s): HQ Artillery Salvo 3D PiP + 3x3 Impact (ZERO cancel button!) ───
    scenes.push(
      await recordScene(
        browser,
        's4_artillery_pip',
        async (page) => {
          await startBakhmut(page);
          return page.evaluate(async () => {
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

            const enemies = s.units.filter((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
            const en = enemies[0] || { x: 6, y: 3 };
            for (const e of enemies) {
              if (Math.abs(e.x - en.x) + Math.abs(e.y - en.y) <= 4) {
                e.spotted = true;
                e.hp = Math.max(e.hp || 0, 180);
                e.maxHp = Math.max(e.maxHp || 0, 180);
                if (e.concealedFor) e.concealedFor.player = false;
                for (let dy = -2; dy <= 2; dy++) {
                  for (let dx = -2; dx <= 2; dx++) {
                    if (s.fog?.player?.[e.y + dy]?.[e.x + dx] !== undefined) s.fog.player[e.y + dy][e.x + dx] = 0;
                  }
                }
              }
            }
            s.spottedTiles.push({ team: 'player', x: en.x, y: en.y, radius: 3, source: 'recon', expiresTurn: s.turn + 1 });
            window.__trailerFocus(en.x + 0.5, en.y + 0.8, 21.5, true);
            loop.ui?.updateHud?.(s, loop.uiState);
            return { tx: en.x, ty: en.y };
          });
        },
        async (page, info, mark) => {
          mark('arty_launch');
          await page.evaluate(({ tx, ty }) => {
            const loop = window.__gzLoop;
            const s = loop.state;
            loop.toggleHqMode('hq_artillery');
            loop._handleMapClick(tx, ty);
            // Strictly exit targeting mode immediately so NO red cancel bar EVER renders!
            s.activeActionMode = 'normal';
            s.hoverTile = null;
            window.__trailerFocus(tx + 0.5, ty + 0.8, 17.5, false);
            loop.ui?.updateHud?.(s, loop.uiState);
          }, info);
          await page.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 6000 }).catch(() => {});
          await waitMs(2550);
          mark('arty_impact');
          const pipOpen = await page.evaluate(() => !document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden'));
          if (pipOpen) await page.keyboard.press('Space');
          await waitMs(220);
          // Staggered dramatic 3x3 explosions dead-center on screen!
          await page.evaluate(({ tx, ty }) => {
            window.__trailerFocus(tx + 0.5, ty + 0.5, 16.5, false);
            const r3d = window.__gzLoop?.renderer?.renderer3d;
            r3d?.spawnExplosion3D?.(tx, ty, 1.45, false);
            setTimeout(() => r3d?.spawnExplosion3D?.(Math.max(1, tx - 1), ty, 1.25, false), 260);
            setTimeout(() => r3d?.spawnExplosion3D?.(Math.min(16, tx + 1), Math.max(1, ty - 1), 1.35, false), 520);
          }, info);
          await waitMs(2500);
        }
      )
    );

    // ─── SCENE 5 (5.5s): Steppe Hard Real Contact + Supply Truck AoE Blue Arcs ───
    scenes.push(
      await recordScene(
        browser,
        's5_steppe_combat_supply',
        async (page) => {
          await page.evaluate(() => {
            window.__gzLoop.startMatch({
              scenarioId: 'free_battle',
              operationDifficulty: 'minority',
              difficulty: 'hard',
              weather: 'clear',
              playerFaction: 'blue',
              skipFlyover: true,
              skipOpsBrief: true
            });
          });
          await page.waitForSelector('#game-screen:not(.hidden)', { timeout: 15000 });
          await waitFrames(page, 14);
          return page.evaluate(() => {
            const loop = window.__gzLoop;
            const s = loop.state;
            const mor = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
            const truck = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');
            const en = s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'apc' || u.typeId === 'tnk')) ||
                       s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
            // Reveal enemy armored target within tight mortar/combat range near the front
            const tx = Math.max(3, Math.min(s.width - 4, truck.x));
            const ty = Math.max(3, truck.y - 4);
            if (!s.units.some((u) => u.alive && u.uid !== en.uid && u.x === tx && u.y === ty)) {
              s.grid[ty][tx].type = 'grass';
              en.x = tx;
              en.y = ty;
            }
            en.spotted = true;
            en.hp = 175;
            en.maxHp = 175;
            if (en.concealedFor) en.concealedFor.player = false;
            for (let dy = -3; dy <= 3; dy++) {
              for (let dx = -3; dx <= 3; dx++) {
                if (s.fog?.player?.[en.y + dy]?.[en.x + dx] !== undefined) s.fog.player[en.y + dy][en.x + dx] = 0;
              }
            }
            // Place mortar & two allies around truck so BOTH combat hit AND supply arcs sit in one tight frame!
            const allies = [
              mor,
              s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber'),
              s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass')
            ].filter(Boolean);
            const offs = [[-2, -1], [0, -2], [2, -1]];
            for (let i = 0; i < allies.length; i++) {
              const u = allies[i];
              const nx = Math.max(1, Math.min(s.width - 2, truck.x + offs[i][0]));
              const ny = Math.max(1, Math.min(s.height - 2, truck.y + offs[i][1]));
              if (!s.units.some((o) => o.alive && o.uid !== u.uid && o.x === nx && o.y === ny)) {
                s.grid[ny][nx].type = 'grass';
                u.x = nx;
                u.y = ny;
              }
            }
            loop.selectUnitById(mor.uid, { noCamera: true });
            window.__trailerFocus(truck.x, truck.y - 2.0, 21.5, true);
            loop.ui?.updateHud?.(s, loop.uiState);
            return { morUid: mor.uid, truckUid: truck.uid, enUid: en.uid, ex: en.x, ey: en.y, allyUids: allies.map((u) => u.uid) };
          });
        },
        async (page, info, mark) => {
          // 1) First 2.3s: Real Steppe mortar salvo hits enemy armored vehicle!
          mark('steppe_fire');
          await page.evaluate(({ morUid, enUid, ex, ey }) => {
            const loop = window.__gzLoop;
            const s = loop.state;
            window.__trailerCam(18.0, false);
            s.pendingCombat = { attackerId: morUid, defenderId: enUid, tx: ex, ty: ey };
            loop.confirmCombat();
          }, info);
          await waitMs(1150);
          mark('steppe_impact');
          await waitMs(1250);

          // 2) Immediately at 2.4s: Supply Truck AoE replenishment fires 3 glowing sky-blue supply arcs!
          mark('supply_arcs');
          await page.evaluate(({ truckUid, allyUids }) => {
            const loop = window.__gzLoop;
            const s = loop.state;
            for (const u of s.units) {
              if (u.alive && u.team === 'player') {
                u.hp = u.maxHp;
                if (u.maxAmmo != null) u.ammo = u.maxAmmo;
                if (u.maxBattery != null) u.battery = u.maxBattery;
              }
            }
            for (const uid of allyUids) {
              const u = s.units.find((x) => x.uid === uid);
              if (u && u.maxAmmo != null) u.ammo = 0;
            }
            const truck = s.units.find((x) => x.uid === truckUid);
            if (!truck) return;
            truck.ap = truck.maxAp || 4;
            truck.acted = false;
            truck.supplyPool = 5;
            truck.resupplyCharges = 5;
            loop.selectUnitById(truck.uid, { noCamera: true });
            loop.renderer?.glideTo?.(s, truck.x, truck.y - 1.0, 400);
            window.__trailerCam(16.5, false);
            window.__gzFastAutoBattle = false;
            loop._executeAutonomousSupplyTact5({ speed: 1 });
          }, info);
          await waitMs(2950);
        }
      )
    );

    // ─── SCENE 6 (5.5s): HQ Cruise Missile 3D PiP + Massive Target Destruction ───
    scenes.push(
      await recordScene(
        browser,
        's6_cruise_missile',
        async (page) => {
          await startBakhmut(page);
          return page.evaluate(async () => {
            const loop = window.__gzLoop;
            const s = loop.state;
            const { getHommHqState } = await import('/src/ui/hommLoopHud.js');
            const hq = getHommHqState(s);
            s.turn = 4;
            hq.ordersLeft = 1;
            hq.ordersMax = 1;
            hq.supplyPoints = 100;
            s.hqSupport.player.hq_missile.charges = 1;
            s.hqSupport.player.hq_missile.cooldownLeft = 0;
            for (const u of s.units) {
              if (u.team === 'enemy' && (u.typeId === 'sam' || u.typeId === 'ew')) u.alive = false;
            }
            const en = s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc')) ||
                       s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
            const tx = 9;
            const ty = 8;
            if (!s.units.some((u) => u.alive && u.uid !== en.uid && u.x === tx && u.y === ty)) {
              s.grid[ty][tx].type = 'road';
              en.x = tx;
              en.y = ty;
            }
            en.spotted = true;
            en.hp = 140; // Guarantees dramatic full kill (-XX HP ✕ + turret cook-off!)
            en.maxHp = 260;
            if (en.concealedFor) en.concealedFor.player = false;
            for (let dy = -3; dy <= 3; dy++) {
              for (let dx = -3; dx <= 3; dx++) {
                if (s.fog?.player?.[en.y + dy]?.[en.x + dx] !== undefined) s.fog.player[en.y + dy][en.x + dx] = 0;
              }
            }
            window.__trailerFocus(en.x, en.y + 0.5, 20.0, true);
            loop.ui?.updateHud?.(s, loop.uiState);
            return { tx: en.x, ty: en.y, enUid: en.uid };
          });
        },
        async (page, info, mark) => {
          mark('missile_launch');
          await page.evaluate(({ tx, ty }) => {
            const loop = window.__gzLoop;
            const s = loop.state;
            loop.toggleHqMode('hq_missile');
            loop._handleMapClick(tx, ty);
            // Exit mode immediately -> zero red cancel bar!
            s.activeActionMode = 'normal';
            s.hoverTile = null;
            window.__trailerFocus(tx, ty + 0.4, 16.5, false);
            loop.ui?.updateHud?.(s, loop.uiState);
          }, info);
          await page.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 6000 }).catch(() => {});
          await waitMs(2850);
          mark('missile_impact');
          const pipOpen = await page.evaluate(() => !document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden'));
          if (pipOpen) await page.keyboard.press('Space');
          await waitMs(220);
          await page.evaluate(({ tx, ty }) => {
            const loop = window.__gzLoop;
            window.__trailerFocus(tx, ty + 0.3, 15.0, false);
            loop.renderer?.renderer3d?.spawnExplosion3D?.(tx, ty, 1.65, true);
          }, info);
          await waitMs(2300);
        }
      )
    );

    fs.writeFileSync(path.join(TMP_DIR, 'scenes_meta.json'), JSON.stringify({ scenes }, null, 2));
    console.log('[trailer-v2] ALL 6 DYNAMIC SCENES RECORDED SUCCESSFULLY!');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc && !serverProc.killed) serverProc.kill();
  }
}

main().catch((err) => {
  console.error('[trailer-v2] FAILED:', err);
  process.exit(1);
});

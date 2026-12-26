#!/usr/bin/env node
/**
 * Records dynamic 1920x1080 live gameplay clips from production `dist/` via Playwright `recordVideo`
 * and prints exact beat timestamps for zero-pause 30-40s H.264+AAC trailer assembly with ffmpeg.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const TMP_VIDEO_DIR = path.join(ROOT_DIR, 'marketing', 'vkplay_media', '_tmp_clips');
const PORT = Number(process.env.GZ_TRAILER_PORT || 8772);
const URL = `http://127.0.0.1:${PORT}/`;

fs.rmSync(TMP_VIDEO_DIR, { recursive: true, force: true });
fs.mkdirSync(TMP_VIDEO_DIR, { recursive: true });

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

async function waitMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function waitFrames(page, n = 4) {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let i = 0;
        const tick = () => {
          if (++i >= count) resolve();
          else requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      }),
    n
  );
}

async function main() {
  let serverProc = null;
  let browser = null;
  const pageErrors = [];
  const meta = { clips: [] };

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

    // ═══════════════════════════════════════════════════════════════════════
    // CLIP 1 (Bakhmut Live Action: ~27s):
    //   1. Bakhmut start & Tank select + forward street maneuver (~4.5s)
    //   2. Fiber FPV strike with 3D PiP + fiery -XX HP explosion (~5.5s)
    //   3. HQ Spy Satellite 3D PiP + enemy sector reveal (~5.0s)
    //   4. HQ Artillery Salvo 3D PiP + bombardment impact (~5.5s)
    //   5. Supply Truck AoE convoy with glowing blue arcs to 3 squads (~4.5s)
    //   6. End Turn transition (~1.5s)
    // ═══════════════════════════════════════════════════════════════════════
    const ctx1 = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      recordVideo: {
        dir: TMP_VIDEO_DIR,
        size: { width: 1920, height: 1080 }
      }
    });
    const tCtx1Start = Date.now();
    const page1 = await ctx1.newPage();
    page1.on('pageerror', (err) => pageErrors.push(String(err?.stack || err)));

    await page1.goto(URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page1.waitForSelector('#menu-route-bakhmut', { state: 'visible', timeout: 15000 });
    await page1.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 15000 });

    await page1.evaluate(() => {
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
    await page1.waitForSelector('#game-screen:not(.hidden)', { timeout: 15000 });
    await page1.waitForFunction(() => Boolean(window.__gzDemo3dStatus?.warmedUp), { timeout: 20000 });
    await waitFrames(page1, 10);

    // Position starting camera cleanly & mark exact start of Clip 1 action!
    await page1.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const tnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      if (tnk) loop.selectUnitById(tnk.uid, { noCamera: true });
      loop.renderer?.renderer3d?.focusTile?.(s, 8.5, 11.2, { instant: true });
      if (loop.renderer?.renderer3d?.camera) {
        loop.renderer.renderer3d.camera.targetDistance = 29;
        loop.renderer.renderer3d.camera.distance = 29;
      }
      loop.ui?.updateHud?.(s, loop.uiState);
    });
    await waitFrames(page1, 6);

    const clip1StartSec = (Date.now() - tCtx1Start) / 1000;
    const beats1 = {};
    const markBeat1 = (name) => {
      beats1[name] = Number((((Date.now() - tCtx1Start) / 1000) - clip1StartSec).toFixed(2));
    };

    markBeat1('bakhmut_intro');
    // Smooth gentle camera zoom-in during first 1.1s so frame is immediately alive
    await page1.evaluate(() => {
      const cam = window.__gzLoop?.renderer?.renderer3d?.camera;
      if (cam) cam.targetDistance = 26;
    });
    await waitMs(1250);

    // BEAT 1: Tank forward tactical maneuver along Bakhmut avenue
    markBeat1('tank_maneuver');
    await page1.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const { MapEngine } = await import('/src/core/map.js');
      const tnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      if (!tnk) return;
      loop.selectUnitById(tnk.uid, { noCamera: true });
      const reach = MapEngine.getReachableTiles(s, tnk) || [];
      // Pick the furthest northward road tile (lowest y) for a dramatic armored roll-out
      reach.sort((a, b) => a.y - b.y || Math.abs(a.x - tnk.x) - Math.abs(b.x - tnk.x));
      const dest = reach[0];
      if (dest) {
        s.hoverTile = { x: dest.x, y: dest.y };
        loop._handleMapClick(dest.x, dest.y);
      }
    });
    await waitMs(2200);

    // BEAT 2: Select Fiber FPV & launch strike on spotted enemy Tank with 3D PiP + -XX HP detonation!
    markBeat1('fpv_launch');
    const fpvMeta = await page1.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const fpv = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      const enVeh =
        s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc')) ||
        s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      if (!fpv || !enVeh) return null;
      const tx = Math.min(s.width - 3, Math.max(3, fpv.x));
      const ty = Math.max(3, fpv.y - 3);
      if (!s.units.some((u) => u.alive && u.uid !== enVeh.uid && u.x === tx && u.y === ty)) {
        s.grid[ty][tx].type = 'road';
        enVeh.x = tx;
        enVeh.y = ty;
      }
      enVeh.hp = 260;
      enVeh.maxHp = 260;
      const hpBefore = enVeh.hp;
      enVeh.spotted = true;
      if (enVeh.concealedFor) enVeh.concealedFor.player = false;
      for (let dy = -3; dy <= 3; dy++) {
        for (let dx = -3; dx <= 3; dx++) {
          if (s.fog?.player?.[enVeh.y + dy]?.[enVeh.x + dx] !== undefined) {
            s.fog.player[enVeh.y + dy][enVeh.x + dx] = 0;
          }
        }
      }
      fpv.ap = Math.max(fpv.ap || 0, 4);
      fpv.acted = false;
      fpv.attacked = false;
      fpv.ammo = 2;
      loop.selectUnitById(fpv.uid, { noCamera: true });
      loop.renderer?.glideTo?.(s, enVeh.x, enVeh.y + 0.8, 420);
      if (loop.renderer?.renderer3d?.camera) loop.renderer.renderer3d.camera.targetDistance = 25;
      s.pendingCombat = {
        attackerId: fpv.uid,
        defenderId: enVeh.uid,
        tx: enVeh.x,
        ty: enVeh.y
      };
      loop.confirmCombat();
      return { enUid: enVeh.uid, ex: enVeh.x, ey: enVeh.y, hpBefore };
    });
    await page1.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 6000 }).catch(() => {});
    await waitMs(2300);
    // Resolve impact right on beat with explosion + crisp -XX HP popup
    const pipOpen1 = await page1.evaluate(() => !document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden'));
    if (pipOpen1) await page1.keyboard.press('Space');
    await waitMs(350);
    if (fpvMeta) {
      await page1.evaluate(({ enUid, ex, ey, hpBefore }) => {
        const loop = window.__gzLoop;
        const en = loop.state.units.find((u) => u.uid === enUid);
        const dmg = Math.max(64, Math.round(hpBefore - (en?.hp ?? 0)));
        loop.renderer?.renderer3d?.spawnExplosion3D?.(ex, ey, 1.35, true);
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
          bgColor: 'rgba(54, 12, 10, 0.95)',
          delay: 0,
          elapsed: 60,
          duration: 1900
        });
      }, fpvMeta);
    }
    await waitMs(1350);

    // BEAT 3: HQ Spy Satellite 3D PiP + Sector Enemy Reveal!
    markBeat1('satellite_pip');
    await page1.evaluate(async () => {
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
      loop.renderer?.glideTo?.(s, anchor.x, anchor.y + 1.5, 420);
      if (loop.renderer?.renderer3d?.camera) loop.renderer.renderer3d.camera.targetDistance = 29;
      loop.toggleHqMode('hq_satellite');
      loop._handleMapClick(anchor.x, anchor.y);
      loop.ui?.updateHud?.(s, loop.uiState);
    });
    await page1.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 6000 }).catch(() => {});
    await waitMs(2800);
    const pipOpen2 = await page1.evaluate(() => !document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden'));
    if (pipOpen2) await page1.keyboard.press('Space');
    await waitMs(1050);

    // BEAT 4: HQ Artillery Salvo 3D PiP + Bombardment Impact!
    markBeat1('artillery_pip');
    await page1.evaluate(async () => {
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

      const en = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      if (!en) return;
      en.spotted = true;
      en.hp = Math.max(en.hp || 0, 260);
      en.maxHp = Math.max(en.maxHp || 0, 260);
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (s.fog?.player?.[en.y + dy]?.[en.x + dx] !== undefined) {
            s.fog.player[en.y + dy][en.x + dx] = 0;
          }
        }
      }
      s.spottedTiles.push({ team: 'player', x: en.x, y: en.y, radius: 3, source: 'recon', expiresTurn: s.turn + 1 });
      loop.renderer?.glideTo?.(s, en.x, en.y + 1.0, 420);
      if (loop.renderer?.renderer3d?.camera) loop.renderer.renderer3d.camera.targetDistance = 28;
      loop.toggleHqMode('hq_artillery');
      s.hoverTile = { x: en.x, y: en.y };
      loop._handleMapClick(en.x, en.y);
      s.activeActionMode = 'hq_artillery';
      s.hoverTile = { x: en.x, y: en.y };
      loop._showRadioSubtitleBanner?.('ШТАБ-АРТА', 'Батарея, залп!', { ttlMs: 2800 });
      loop.ui?.updateHud?.(s, loop.uiState);
    });
    await page1.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 6000 }).catch(() => {});
    await waitMs(2500);
    const pipOpen3 = await page1.evaluate(() => !document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden'));
    if (pipOpen3) await page1.keyboard.press('Space');
    await waitMs(1300);

    // BEAT 5: Supply Truck AoE Convoy Refilling FPV, Mortar & Tank with Glowing Blue Arcs!
    markBeat1('supply_convoy');
    await page1.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      s.activeActionMode = 'normal';
      s.hoverTile = null;
      const truck = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');
      if (!truck) return;
      for (const u of s.units) {
        if (u.alive && u.team === 'player') {
          u.hp = u.maxHp;
          if (u.maxAmmo != null) u.ammo = u.maxAmmo;
          if (u.maxBattery != null) u.battery = u.maxBattery;
        }
      }
      const wantTypes = ['fpv_fiber', 'mor', 'tnk'];
      const targets = [];
      for (const wt of wantTypes) {
        const found = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === wt && !targets.includes(u));
        if (found) targets.push(found);
      }
      const offsets = [[-3, 0], [0, -2], [2, -1]];
      for (let i = 0; i < targets.length; i++) {
        const u = targets[i];
        const nx = Math.max(1, Math.min(s.width - 2, truck.x + offsets[i][0]));
        const ny = Math.max(1, Math.min(s.height - 2, truck.y + offsets[i][1]));
        if (!s.units.some((o) => o.alive && o.uid !== u.uid && o.x === nx && o.y === ny)) {
          s.grid[ny][nx].type = 'road';
          u.x = nx;
          u.y = ny;
        }
        u.ammo = 0;
      }
      truck.ap = truck.maxAp || 4;
      truck.acted = false;
      truck.supplyPool = 5;
      truck.resupplyCharges = 5;
      loop.selectUnitById(truck.uid, { noCamera: true });
      loop.renderer?.glideTo?.(s, truck.x - 0.5, truck.y - 0.8, 420);
      if (loop.renderer?.renderer3d?.camera) loop.renderer.renderer3d.camera.targetDistance = 26;
      window.__gzFastAutoBattle = false;
      loop._executeAutonomousSupplyTact5({ speed: 1 });
    });
    await waitMs(2900);

    // BEAT 6: End Turn trigger (live enemy turn banner + battlefield momentum!)
    markBeat1('end_turn');
    await page1.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.endPlayerTurn) loop.endPlayerTurn();
    });
    await waitMs(2200);

    const clip1EndSec = (Date.now() - tCtx1Start) / 1000;
    const video1Path = await page1.video().path();
    await ctx1.close();
    meta.clips.push({
      name: 'bakhmut_action',
      path: video1Path,
      trimStart: Number(clip1StartSec.toFixed(2)),
      trimEnd: Number(clip1EndSec.toFixed(2)),
      duration: Number((clip1EndSec - clip1StartSec).toFixed(2)),
      beats: beats1
    });
    console.log('[trailer] Recorded Clip 1 (Bakhmut):', JSON.stringify(meta.clips[0]));

    // ═══════════════════════════════════════════════════════════════════════
    // CLIP 2 (Steppe Breakthrough Hard Mode Finale: ~7.5s):
    //   Full Steppe formation + revealed enemy armor vanguard + Assault/ATGM maneuver + camera sweep
    // ═══════════════════════════════════════════════════════════════════════
    const ctx2 = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      recordVideo: {
        dir: TMP_VIDEO_DIR,
        size: { width: 1920, height: 1080 }
      }
    });
    const tCtx2Start = Date.now();
    const page2 = await ctx2.newPage();
    page2.on('pageerror', (err) => pageErrors.push(String(err?.stack || err)));

    await page2.goto(URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page2.waitForSelector('#menu-route-bakhmut', { state: 'visible', timeout: 15000 });
    await page2.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 15000 });

    await page2.evaluate(() => {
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
    await page2.waitForSelector('#game-screen:not(.hidden)', { timeout: 15000 });
    await waitFrames(page2, 16);

    await page2.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const enemies = s.units.filter((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      for (const e of enemies) {
        if (e.y >= 5 || e.typeId === 'tnk' || e.typeId === 'apc' || e.typeId === 'ifv') {
          e.spotted = true;
          if (e.concealedFor) e.concealedFor.player = false;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (s.fog?.player?.[e.y + dy]?.[e.x + dx] !== undefined) {
                s.fog.player[e.y + dy][e.x + dx] = 0;
              }
            }
          }
        }
      }
      const ass = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
      if (ass) loop.selectUnitById(ass.uid, { noCamera: true });
      loop.ui?.updateHud?.(s, loop.uiState);
    });
    await waitFrames(page2, 6);

    const clip2StartSec = (Date.now() - tCtx2Start) / 1000;
    // Dynamic steppe push: smooth zoom + Assault squad advances + Mortar fires smoke/shell!
    await page2.evaluate(() => {
      const cam = window.__gzLoop?.renderer?.renderer3d?.camera;
      if (cam) cam.targetDistance = 32;
    });
    await waitMs(1300);

    await page2.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const { MapEngine } = await import('/src/core/map.js');
      const ass = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
      if (!ass) return;
      loop.selectUnitById(ass.uid, { noCamera: true });
      const reach = MapEngine.getReachableTiles(s, ass) || [];
      reach.sort((a, b) => a.y - b.y);
      if (reach[0]) {
        loop._handleMapClick(reach[0].x, reach[0].y);
      }
    });
    await waitMs(2200);

    // Mortar volley onto advancing enemy BTR across the steppe!
    await page2.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const mor = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      const en = s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'apc' || u.typeId === 'tnk'));
      if (!mor || !en) return;
      const tx = Math.max(2, Math.min(s.width - 3, mor.x));
      const ty = Math.max(3, mor.y - 4);
      if (!s.units.some((u) => u.alive && u.uid !== en.uid && u.x === tx && u.y === ty)) {
        s.grid[ty][tx].type = 'grass';
        en.x = tx;
        en.y = ty;
      }
      en.spotted = true;
      en.hp = 175;
      en.maxHp = 175;
      s.fog.player[en.y][en.x] = 0;
      mor.ap = Math.max(mor.ap || 0, 4);
      mor.acted = false;
      mor.attacked = false;
      loop.selectUnitById(mor.uid, { noCamera: true });
      loop.renderer?.glideTo?.(s, en.x, en.y + 1.5, 420);
      s.pendingCombat = { attackerId: mor.uid, defenderId: en.uid, tx: en.x, ty: en.y };
      loop.confirmCombat();
    });
    await waitMs(2800);

    const clip2EndSec = (Date.now() - tCtx2Start) / 1000;
    const video2Path = await page2.video().path();
    await ctx2.close();
    meta.clips.push({
      name: 'steppe_hard_finale',
      path: video2Path,
      trimStart: Number(clip2StartSec.toFixed(2)),
      trimEnd: Number(clip2EndSec.toFixed(2)),
      duration: Number((clip2EndSec - clip2StartSec).toFixed(2))
    });
    console.log('[trailer] Recorded Clip 2 (Steppe Hard):', JSON.stringify(meta.clips[1]));

    fs.writeFileSync(path.join(TMP_VIDEO_DIR, 'clips_meta.json'), JSON.stringify(meta, null, 2));
    if (pageErrors.length > 0) {
      throw new Error(`Page errors during trailer recording: ${JSON.stringify(pageErrors)}`);
    }
    console.log('[trailer] ALL RAW CLIPS RECORDED SUCCESSFULLY!');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc && !serverProc.killed) serverProc.kill();
  }
}

main().catch((err) => {
  console.error('[trailer] FAILED:', err);
  process.exit(1);
});

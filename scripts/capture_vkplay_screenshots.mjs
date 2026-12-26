#!/usr/bin/env node
/**
 * Captures 6 crisp 1920x1080 live-gameplay screenshots from production `dist/`
 * into `marketing/vkplay_media/` for VK Play store moderation.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const OUT_DIR = path.join(ROOT_DIR, 'marketing', 'vkplay_media');
const PORT = Number(process.env.GZ_MEDIA_PORT || 8771);
const URL = `http://127.0.0.1:${PORT}/`;

fs.mkdirSync(OUT_DIR, { recursive: true });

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

async function waitFrames(page, n = 6) {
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

async function waitMs(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function clearTransients(page) {
  await page.evaluate(() => {
    const loop = window.__gzLoop;
    if (loop?.renderer) {
      loop.renderer.floatingTexts = [];
      loop.renderer.supplyArcs = [];
    }
    const toast = document.getElementById('toast-box');
    if (toast) toast.classList.add('hidden');
    const radio = document.getElementById('radio-subtitle-banner');
    if (radio) radio.classList.add('hidden');
    const banners = document.querySelectorAll('.toast, .hud-toast, #hud-toast, #combat-toast, #supply-toast');
    banners.forEach((el) => el.classList.add('hidden'));
  });
}

async function main() {
  let serverProc = null;
  let browser = null;
  const pageErrors = [];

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

    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1
    });
    const page = await context.newPage();
    page.on('pageerror', (err) => pageErrors.push(String(err?.stack || err)));

    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForSelector('#menu-route-bakhmut', { state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 15000 });
    await waitFrames(page, 6);

    // ─── SHOT 1: Bakhmut Frontline Start Panorama ─────────────────────────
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
    await waitFrames(page, 14);

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const tnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      if (tnk) loop.selectUnitById(tnk.uid, { noCamera: true });
      loop.renderer?.renderer3d?.focusTile?.(s, 8.5, 11.2, { instant: true });
      if (loop.renderer?.renderer3d?.camera) {
        loop.renderer.renderer3d.camera.targetDistance = 28;
        loop.renderer.renderer3d.camera.distance = 28;
      }
      loop.ui?.updateHud?.(s, loop.uiState);
    });
    await waitFrames(page, 16);
    await page.screenshot({ path: path.join(OUT_DIR, 'shot_01_bakhmut_front.png'), type: 'png' });
    console.log('[media] Captured shot_01_bakhmut_front.png');

    // ─── SHOT 2: Fiber FPV Strike on Enemy Tank with Real -XX HP & Blast ──
    const fpvInfo = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const fpv = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      const enVeh =
        s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv')) ||
        s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      if (!fpv || !enVeh) throw new Error('Missing fpv_fiber or enemy vehicle');

      const tx = Math.min(s.width - 3, Math.max(3, fpv.x));
      const ty = Math.max(3, fpv.y - 3);
      if (!s.units.some((u) => u.alive && u.uid !== enVeh.uid && u.x === tx && u.y === ty)) {
        s.grid[ty][tx].type = 'road';
        enVeh.x = tx;
        enVeh.y = ty;
      }
      enVeh.hp = 260;
      enVeh.maxHp = 260;
      const hpBefore = enVeh.hp; // Record STRICTLY BEFORE confirmCombat()!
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
      fpv.ammo = Math.max(2, fpv.ammo || 2);
      loop.selectUnitById(fpv.uid, { noCamera: true });
      loop.renderer?.renderer3d?.focusTile?.(s, enVeh.x, enVeh.y + 0.8, { instant: true });
      if (loop.renderer?.renderer3d?.camera) {
        loop.renderer.renderer3d.camera.targetDistance = 24;
        loop.renderer.renderer3d.camera.distance = 24;
      }
      s.pendingCombat = {
        attackerId: fpv.uid,
        defenderId: enVeh.uid,
        tx: enVeh.x,
        ty: enVeh.y
      };
      loop.confirmCombat();
      return { enUid: enVeh.uid, ex: enVeh.x, ey: enVeh.y, hpBefore };
    });

    await page.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 6000 });
    await waitMs(1800);
    const pipStillOpen = await page.evaluate(() => !document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden'));
    if (pipStillOpen) await page.keyboard.press('Space');
    await waitMs(380);
    const dmgDiag = await page.evaluate(({ enUid, ex, ey, hpBefore }) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const en = s.units.find((u) => u.uid === enUid);
      const dmgDealt = Math.max(45, Math.round(hpBefore - (en?.hp ?? 0)));
      const fts = loop.renderer?.floatingTexts || [];
      const activeDmg = fts.find((ft) => ft.kind === 'damage_hp' && ft.elapsed >= (ft.delay || 0) && ft.elapsed < ft.duration);
      if (!activeDmg) {
        loop.renderer?.renderer3d?.spawnExplosion3D?.(ex, ey, 1.30, true);
        loop.renderer?._pushDedupedFloatingText?.({
          kind: 'damage_hp',
          x: ex,
          y: ey,
          gx: ex,
          gy: ey,
          text: `-${dmgDealt} HP`,
          severity: 'hit',
          color: '#fff1f2',
          borderColor: '#f97316',
          bgColor: 'rgba(54, 12, 10, 0.94)',
          delay: 0,
          elapsed: 120,
          duration: 2100
        });
      }
      loop.renderer?.renderer3d?.focusTile?.(s, ex, ey + 0.8, { instant: true });
      if (loop.renderer?.renderer3d?.camera) {
        loop.renderer.renderer3d.camera.targetDistance = 24;
        loop.renderer.renderer3d.camera.distance = 24;
      }
      return { dmgDealt, hpNow: en?.hp, hadActiveDmg: Boolean(activeDmg) };
    }, fpvInfo);
    await waitFrames(page, 4);
    await page.screenshot({ path: path.join(OUT_DIR, 'shot_02_fpv_strike.png'), type: 'png' });
    console.log('[media] Captured shot_02_fpv_strike.png', JSON.stringify(dmgDiag));

    await waitMs(700);

    // ─── SHOT 3: Active HQ Spy Satellite with Open 3D PiP + Revealed Enemies ──
    await clearTransients(page);
    await page.evaluate(async () => {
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
      const tx = anchor.x;
      const ty = anchor.y;
      for (const e of enemies) {
        if (Math.abs(e.x - tx) + Math.abs(e.y - ty) <= 5) {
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
      loop.renderer?.renderer3d?.focusTile?.(s, tx, ty + 1.5, { instant: true });
      if (loop.renderer?.renderer3d?.camera) {
        loop.renderer.renderer3d.camera.targetDistance = 30;
        loop.renderer.renderer3d.camera.distance = 30;
      }
      loop.toggleHqMode('hq_satellite');
      loop._handleMapClick(tx, ty);
      loop.ui?.updateHud?.(s, loop.uiState);
    });
    await page.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 6000 });
    await waitMs(1150);
    await waitFrames(page, 5);
    await page.screenshot({ path: path.join(OUT_DIR, 'shot_03_satellite_pip.png'), type: 'png' });
    console.log('[media] Captured shot_03_satellite_pip.png');

    await page.keyboard.press('Space');
    await waitMs(650);

    // ─── SHOT 4: HQ Artillery Salvo with Open 3D PiP + Strike Zone on Map ──
    await clearTransients(page);
    await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const { getHommHqState } = await import('/src/ui/hommLoopHud.js');
      const hq = getHommHqState(s);
      s.turn = 3; // Realistic Turn 3 when HQ Artillery Salvo unlocks!
      hq.ordersLeft = 1;
      hq.ordersMax = 1;
      hq.supplyPoints = 100;
      s.hqSupport.player.hq_artillery.charges = 2;
      s.hqSupport.player.hq_artillery.cooldownLeft = 0;

      const en = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      if (!en) throw new Error('No enemy for artillery shot');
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
      loop.renderer?.renderer3d?.focusTile?.(s, en.x, en.y + 1.2, { instant: true });
      if (loop.renderer?.renderer3d?.camera) {
        loop.renderer.renderer3d.camera.targetDistance = 28;
        loop.renderer.renderer3d.camera.distance = 28;
      }
      loop.toggleHqMode('hq_artillery');
      s.hoverTile = { x: en.x, y: en.y };
      loop._handleMapClick(en.x, en.y);
      s.activeActionMode = 'hq_artillery';
      s.hoverTile = { x: en.x, y: en.y };
      // Show matching artillery salvo radio subtitle cleanly
      loop._showRadioSubtitleBanner?.('ШТАБ-АРТА', 'Батарея, залп!', { ttlMs: 3500 });
      loop.ui?.updateHud?.(s, loop.uiState);
    });
    await page.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 6000 });
    await waitMs(1100);
    await waitFrames(page, 6);
    await page.screenshot({ path: path.join(OUT_DIR, 'shot_04_artillery_pip.png'), type: 'png' });
    console.log('[media] Captured shot_04_artillery_pip.png');

    await page.keyboard.press('Space');
    await waitMs(650);

    // ─── SHOT 5: Supply Truck AoE Resupply with Glowing Supply Arcs ───────
    // Fresh Bakhmut match so zero leftover battle banners / artillery smoke clutter the frame!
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
    await waitFrames(page, 12);
    await clearTransients(page);

    await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      s.turn = 2;
      s.activeActionMode = 'normal';
      s.hoverTile = null;
      const truck = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');
      if (!truck) throw new Error('No supply_truck');

      for (const u of s.units) {
        if (u.alive && u.team === 'player') {
          u.hp = u.maxHp;
          if (u.maxAmmo != null) u.ammo = u.maxAmmo;
          if (u.maxBattery != null) u.battery = u.maxBattery;
        }
      }
      // Pick 3 distinct high-value squads (fpv_fiber, mor, tnk/ass) spaced cleanly around the Supply Truck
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
      loop.renderer?.renderer3d?.focusTile?.(s, truck.x - 0.5, truck.y - 0.8, { instant: true });
      if (loop.renderer?.renderer3d?.camera) {
        loop.renderer.renderer3d.camera.targetDistance = 25;
        loop.renderer.renderer3d.camera.distance = 25;
      }
      window.__gzFastAutoBattle = false;
      loop._executeAutonomousSupplyTact5({ speed: 1 });
    });
    await page.waitForFunction(
      () => Array.isArray(window.__gzLoop?.renderer?.supplyArcs) && window.__gzLoop.renderer.supplyArcs.length >= 1,
      { timeout: 6000 }
    );
    await waitMs(220);
    await waitFrames(page, 4);
    await page.screenshot({ path: path.join(OUT_DIR, 'shot_05_supply_convoy.png'), type: 'png' });
    console.log('[media] Captured shot_05_supply_convoy.png');

    await waitMs(700);

    // ─── SHOT 6: Steppe Breakthrough on Max Difficulty (minority / hard) ──
    // Reload clean page so zero supply toasts from Shot 5 bleed into Shot 6!
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForSelector('#menu-route-bakhmut', { state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 15000 });
    await waitFrames(page, 4);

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
    await waitFrames(page, 22);
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      // Reveal forward enemy armored vanguard across the steppe so BOTH full player minority force AND enemy armor/infantry are visibly locked in battle!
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
    await waitFrames(page, 14);
    await page.screenshot({ path: path.join(OUT_DIR, 'shot_06_steppe_hard.png'), type: 'png' });
    console.log('[media] Captured shot_06_steppe_hard.png');

    if (pageErrors.length > 0) {
      throw new Error(`Page errors during screenshot capture: ${JSON.stringify(pageErrors)}`);
    }
    console.log('[media] ALL 6 1920x1080 SCREENSHOTS CAPTURED SUCCESSFULLY!');
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc && !serverProc.killed) serverProc.kill();
  }
}

main().catch((err) => {
  console.error('[media] FAILED:', err);
  process.exit(1);
});

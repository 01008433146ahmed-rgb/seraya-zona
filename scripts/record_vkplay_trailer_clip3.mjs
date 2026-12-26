#!/usr/bin/env node
/**
 * Records Clip 3 (~7s): Bakhmut Tank direct cannon fire + HQ Cruise Missile 3D PiP strike climax.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const TMP_VIDEO_DIR = path.join(ROOT_DIR, 'marketing', 'vkplay_media', '_tmp_clips');
const PORT = Number(process.env.GZ_TRAILER_PORT || 8773);
const URL = `http://127.0.0.1:${PORT}/`;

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
  await page.evaluate((count) => new Promise((res) => { let i = 0; const f = () => (++i >= count ? res() : requestAnimationFrame(f)); requestAnimationFrame(f); }), n);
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
    const ctx = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      recordVideo: { dir: TMP_VIDEO_DIR, size: { width: 1920, height: 1080 } }
    });
    const t0 = Date.now();
    const page = await ctx.newPage();
    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForSelector('#menu-route-bakhmut', { state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 15000 });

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

    // Prepare enemy armor + clear LOS for Tank shot + HQ Cruise Missile climax!
    await page.evaluate(async () => {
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
      const tnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      const en = s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc')) ||
                 s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      if (tnk && en) {
        const tx = tnk.x;
        const ty = Math.max(2, tnk.y - 3);
        for (let gy = ty; gy <= tnk.y; gy++) {
          if (s.grid[gy]?.[tx]) s.grid[gy][tx].type = 'road';
        }
        en.x = tx;
        en.y = ty;
        en.hp = 260;
        en.maxHp = 260;
        en.spotted = true;
        if (en.concealedFor) en.concealedFor.player = false;
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            if (s.fog?.player?.[en.y + dy]?.[en.x + dx] !== undefined) s.fog.player[en.y + dy][en.x + dx] = 0;
          }
        }
        loop.selectUnitById(tnk.uid, { noCamera: true });
        loop.renderer?.renderer3d?.focusTile?.(s, en.x, en.y + 1.4, { instant: true });
        if (loop.renderer?.renderer3d?.camera) {
          loop.renderer.renderer3d.camera.targetDistance = 26;
          loop.renderer.renderer3d.camera.distance = 26;
        }
      }
      loop.ui?.updateHud?.(s, loop.uiState);
    });
    await waitFrames(page, 6);

    const trimStart = (Date.now() - t0) / 1000;

    // 1. Tank direct armor-piercing shot (no PiP, pure main-map ballistic blast!)
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const tnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      const en = s.units.find((u) => u.alive && u.team === 'enemy' && u.spotted && u.typeId !== 'hq_bunker');
      if (!tnk || !en) return;
      s.pendingCombat = { attackerId: tnk.uid, defenderId: en.uid, tx: en.x, ty: en.y };
      loop.confirmCombat();
    });
    await waitMs(2200);

    // 2. HQ Cruise Missile 3D PiP climax strike!
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const en = s.units.find((u) => u.alive && u.team === 'enemy' && u.spotted && u.typeId !== 'hq_bunker') ||
                 s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      if (!en) return;
      en.spotted = true;
      s.fog.player[en.y][en.x] = 0;
      loop.toggleHqMode('hq_missile');
      s.hoverTile = { x: en.x, y: en.y };
      loop._handleMapClick(en.x, en.y);
      loop._showRadioSubtitleBanner?.('ШТАБ-КР', 'Пуск крылатой ракеты по узлу обороны. Ждите прилёт!', { ttlMs: 3200 });
    });
    await page.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 6000 }).catch(() => {});
    await waitMs(2800);
    const pipOpen = await page.evaluate(() => !document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden'));
    if (pipOpen) await page.keyboard.press('Space');
    await waitMs(1500);

    const trimEnd = (Date.now() - t0) / 1000;
    const videoPath = await page.video().path();
    await ctx.close();

    const metaPath = path.join(TMP_VIDEO_DIR, 'clips_meta.json');
    const meta = JSON.parse(fs.readFileSync(metaPath, 'utf8'));
    meta.clips.push({
      name: 'cruise_missile_climax',
      path: videoPath,
      trimStart: Number(trimStart.toFixed(2)),
      trimEnd: Number(trimEnd.toFixed(2)),
      duration: Number((trimEnd - trimStart).toFixed(2))
    });
    fs.writeFileSync(metaPath, JSON.stringify(meta, null, 2));
    console.log('[trailer] Recorded Clip 3 (Cruise Missile Climax):', JSON.stringify(meta.clips[2]));
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc && !serverProc.killed) serverProc.kill();
  }
}

main().catch((err) => {
  console.error('[trailer-clip3] FAILED:', err);
  process.exit(1);
});

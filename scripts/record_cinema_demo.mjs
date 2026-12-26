#!/usr/bin/env node
/**
 * Launches production `dist/` in Playwright (1920x1080, deviceScaleFactor: 1),
 * triggers the built-in scripted Cinema Demo (`window.__gzLoop.startCinemaDemo()`),
 * hides demo overlay controls ("Перехватить управление" / `#cinema-demo-bar`) via CSS,
 * and records the entire 37-second showcase hands-free with zero manual grid clicks.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.join(ROOT_DIR, 'dist');
const TMP_DIR = path.join(ROOT_DIR, 'marketing', 'vkplay_media', '_tmp_cinema');
const PORT = Number(process.env.GZ_CINEMA_PORT || 8775);
const URL = `http://127.0.0.1:${PORT}/`;
const FFPROBE = 'C:\\Project\\radar\\bin\\ffprobe.exe';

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

    const ctx = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
      recordVideo: {
        dir: TMP_DIR,
        size: { width: 1920, height: 1080 }
      }
    });
    const tCtxStart = Date.now();
    const page = await ctx.newPage();
    page.on('pageerror', (e) => pageErrors.push(String(e?.stack || e)));

    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
    await page.waitForSelector('#menu-route-bakhmut', { state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && typeof window.__gzLoop.startCinemaDemo === 'function'), { timeout: 15000 });

    // Hide the "Перехватить управление" bar & demo chrome cleanly so the 1920x1080 canvas is spotless!
    await page.evaluate(() => {
      const style = document.createElement('style');
      style.id = 'cinema-trailer-clean-css';
      style.textContent = `
        #cinema-demo-bar, #btn-demo-takeover, #btn-demo-exit, #btn-demo-audio-mode,
        #cinema-scene-pill, #praise-toast, #toast-box, #radio-comms-banner {
          display: none !important;
          opacity: 0 !important;
          visibility: hidden !important;
        }
      `;
      document.head.appendChild(style);
    });

    // Launch the built-in Cinema Demo hands-free!
    const tDemoLaunch = Date.now();
    await page.evaluate(() => {
      window.__gzLoop.startCinemaDemo();
    });
    await page.waitForSelector('#game-screen:not(.hidden)', { timeout: 15000 });

    // Poll demo elapsed clock passively (ZERO clicks!) until right before the 37.2s loop reset (~36.7s)
    const stageMarks = [];
    let lastStage = -1;
    const tPollLimit = Date.now() + 55000;
    let finalDemoSec = 0;

    while (Date.now() < tPollLimit) {
      const snap = await page.evaluate(() => {
        const d = window.__gzLoop?._cinemaDemo;
        return d
          ? { active: Boolean(d.active), sec: Number(((d.elapsedMs || 0) / 1000).toFixed(3)), stage: d.stage || 0 }
          : { active: false, sec: 0, stage: 0 };
      });
      if (snap.stage !== lastStage && snap.stage > 0) {
        lastStage = snap.stage;
        stageMarks.push({
          stage: snap.stage,
          demoSec: snap.sec,
          wallFromDemoMs: Date.now() - tDemoLaunch,
          wallFromCtxMs: Date.now() - tCtxStart
        });
      }
      finalDemoSec = snap.sec;
      if (snap.sec >= 36.6) break;
      await waitMs(120);
    }

    const tDemoEnd = Date.now();
    const videoPath = await page.video().path();
    await ctx.close();

    const actualWebmDur = Number(
      execFileSync(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', videoPath], { encoding: 'utf8' }).trim()
    );
    const wallDemoDur = Number(((tDemoEnd - tDemoLaunch) / 1000).toFixed(3));
    const exactDemoStartInWebm = Number(Math.max(0, actualWebmDur - wallDemoDur).toFixed(3));

    const meta = {
      videoPath,
      actualWebmDur,
      wallDemoDur,
      finalDemoSec,
      exactDemoStartInWebm,
      stageMarks
    };
    fs.writeFileSync(path.join(TMP_DIR, 'cinema_meta.json'), JSON.stringify(meta, null, 2));
    console.log('[cinema-rec] Recorded full Cinema Demo:', JSON.stringify(meta, null, 2));
    if (pageErrors.length > 0) {
      throw new Error(`Page errors during Cinema Demo: ${JSON.stringify(pageErrors)}`);
    }
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc && !serverProc.killed) serverProc.kill();
  }
}

main().catch((err) => {
  console.error('[cinema-rec] FAILED:', err);
  process.exit(1);
});

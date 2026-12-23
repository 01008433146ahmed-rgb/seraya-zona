#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Voiced 1920x1080 Demo Showcase Video Capture (Block 4)
// Composites EVERY frame honestly: `webglCanvas` (`#game-canvas-3d`) FIRST,
// then `hud2dCanvas` (`#game-canvas`) + Demo caption pill on top (ZERO black
// background, ZERO interference bars in Scenes 1–4!), captures live stereo
// WebAudio + unclipped RU walkie-talkie voiceover over the full `46.5s` loop,
// and masters to `-16 LUFS` MP4 at `.research/demo_voiced_showcase.mp4`
// strictly within `<= 75s`!
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const RESEARCH_DIR = path.join(ROOT_DIR, '.research');
const TMP_VIDEO_DIR = path.join(RESEARCH_DIR, '_tmp_demo_cap');
const OUTPUT_MP4 = path.join(RESEARCH_DIR, 'demo_voiced_showcase.mp4');

const FFMPEG_BIN = 'C:\\Project\\radar\\bin\\ffmpeg.exe';
const FFPROBE_BIN = 'C:\\Project\\radar\\bin\\ffprobe.exe';
const HOST = '127.0.0.1';
const PORT = 8765;
const BASE_URL = `http://${HOST}:${PORT}/index.html`;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg'
};

async function ensurePort8765Server() {
  try {
    const probe = await fetch(BASE_URL);
    if (probe.ok) return { server: null, owned: false };
  } catch (_) {}
  const server = http.createServer((req, res) => {
    const rawUrl = (req.url || '/').split('?')[0];
    const relPath = decodeURIComponent(rawUrl === '/' ? '/index.html' : rawUrl);
    const safePath = path.normalize(path.join(ROOT_DIR, relPath));
    if (!safePath.startsWith(ROOT_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.stat(safePath, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(safePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      fs.createReadStream(safePath).pipe(res);
    });
  });
  await new Promise((resolve) => server.listen(PORT, HOST, resolve));
  return { server, owned: true };
}

async function main() {
  const t0 = Date.now();
  fs.mkdirSync(RESEARCH_DIR, { recursive: true });
  fs.rmSync(TMP_VIDEO_DIR, { recursive: true, force: true });
  fs.mkdirSync(TMP_VIDEO_DIR, { recursive: true });

  const srv = await ensurePort8765Server();
  const rawMuxWebm = path.join(TMP_VIDEO_DIR, 'demo_av_raw.webm');
  let browser = null;
  let capturedMimeType = '';

  try {
    browser = await chromium.launch({
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=d3d11',
        '--enable-webgl',
        '--ignore-gpu-blocklist',
        '--autoplay-policy=no-user-gesture-required',
        '--use-fake-device-for-media-stream',
        '--use-fake-ui-for-media-stream',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows'
      ]
    });

    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1
    });

    const page = await context.newPage();
    await page.bringToFront();
    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), { timeout: 6000 });

    const prepInfo = await page.evaluate(async () => {
      const { soundEngine } = await import('/src/view/sound.js');
      const { radioQueue } = await import('/src/view/radioQueue.js');
      const loop = window.__gzLoop;
      if (loop.ui.lang !== 'ru') {
        loop.setLanguage?.('ru');
      }

      // Prevent headless window focus absence from pausing the render loop during showcase capture
      loop.pauseForBackground = () => {};
      if (loop._bgPaused) {
        loop.resumeFromBackground();
      }

      soundEngine.setAudioMode('all');
      soundEngine.resumeAudio();
      if (soundEngine.ctx && soundEngine.ctx.state !== 'running') {
        await soundEngine.ctx.resume();
      }
      await radioQueue.preloadDemoClips('ru');

      // Dedicated 1920x1080 composite canvas: draws `webglCanvas` FIRST, then `hud2dCanvas`, then Demo pill/caption!
      const compCanvas = document.createElement('canvas');
      compCanvas.width = 1920;
      compCanvas.height = 1080;
      const compCtx = compCanvas.getContext('2d', { alpha: false });

      const webglCanvas = document.getElementById('game-canvas-3d');
      const hud2dCanvas = document.getElementById('game-canvas');
      const lumaSamples = [];
      let sampleCounter = 0;

      const compositeFrame = () => {
        const W = 1920;
        const H = 1080;
        compCtx.fillStyle = '#11161f';
        compCtx.fillRect(0, 0, W, H);

        // 1) Base 3D WebGL scene (captured synchronously in the exact same tick right after gl.drawElements!)
        if (webglCanvas && webglCanvas.width > 0 && webglCanvas.height > 0 && !webglCanvas.classList.contains('hidden')) {
          compCtx.drawImage(webglCanvas, 0, 0, W, H);
        }
        // 2) Crisp 2D HUD / FPV OSD / BDA overlay directly on top
        if (hud2dCanvas && hud2dCanvas.width > 0 && hud2dCanvas.height > 0) {
          compCtx.drawImage(hud2dCanvas, 0, 0, W, H);
        }
        // 3) Lower Demo scene pill, caption bar & smooth cross-fade curtain
        const pillText = document.getElementById('cinema-demo-scene-pill')?.textContent?.trim() || '';
        const capText = document.getElementById('cinema-demo-caption')?.textContent?.trim() || '';
        const fadeEl = document.getElementById('cinema-demo-fade');
        const fadeOp = fadeEl ? Number(fadeEl.style.opacity || 0) : 0;

        compCtx.save();
        if (pillText) {
          compCtx.font = '700 15px "Segoe UI", system-ui, sans-serif';
          const pw = Math.ceil(compCtx.measureText(pillText).width) + 28;
          compCtx.fillStyle = 'rgba(11, 18, 30, 0.84)';
          compCtx.strokeStyle = 'rgba(56, 189, 248, 0.58)';
          compCtx.lineWidth = 1.5;
          compCtx.beginPath();
          compCtx.roundRect(28, H - 56, pw, 32, 6);
          compCtx.fill();
          compCtx.stroke();
          compCtx.fillStyle = '#7dd3fc';
          compCtx.textBaseline = 'middle';
          compCtx.fillText(pillText, 42, H - 40);
        }
        if (capText) {
          compCtx.font = '600 18px "Segoe UI", system-ui, sans-serif';
          const cw = Math.min(W - 420, Math.ceil(compCtx.measureText(capText).width) + 44);
          const cx = Math.round((W - cw) * 0.5);
          compCtx.fillStyle = 'rgba(9, 14, 23, 0.82)';
          compCtx.strokeStyle = 'rgba(148, 163, 184, 0.36)';
          compCtx.lineWidth = 1;
          compCtx.beginPath();
          compCtx.roundRect(cx, H - 60, cw, 38, 8);
          compCtx.fill();
          compCtx.stroke();
          compCtx.fillStyle = '#f1f5f9';
          compCtx.textAlign = 'center';
          compCtx.textBaseline = 'middle';
          compCtx.fillText(capText, Math.round(W * 0.5), H - 41);
        }
        if (fadeOp > 0.01) {
          compCtx.fillStyle = `rgba(5, 8, 14, ${Math.min(1, fadeOp).toFixed(3)})`;
          compCtx.fillRect(0, 0, W, H);
        }
        compCtx.restore();

        // Sample average center brightness every ~3s to prove WebGL frames are genuinely composited (not black!)
        sampleCounter++;
        if (sampleCounter % 90 === 15) {
          const px = compCtx.getImageData(860, 480, 200, 120).data;
          let lum = 0;
          for (let i = 0; i < px.length; i += 16) {
            lum += px[i] * 0.299 + px[i + 1] * 0.587 + px[i + 2] * 0.114;
          }
          lumaSamples.push(Math.round(lum / (px.length / 16)));
        }
      };

      const origRender = loop.renderer.render.bind(loop.renderer);
      loop.renderer.render = function (state, uiState) {
        origRender(state, uiState);
        if (uiState?.isDemoMode) {
          compositeFrame();
        }
      };

      // Click «СМОТРЕТЬ БОЙ» so both 3D WebGL & 2D HUD canvases resize to 1920x1080
      document.getElementById('menu-mode-demo').click();
      loop.renderer.resize();
      loop.renderer.render(loop.state, loop.uiState);

      // Drive deterministic 30 FPS pump in headless mode (where rAF lacks display VSync)
      if (loop.rafId) {
        cancelAnimationFrame(loop.rafId);
        loop.rafId = null;
      }
      const pumpId = setInterval(() => {
        if (!loop.inGame || !loop.state || !loop.renderer) return;
        if (loop._cinemaDemo?.active) {
          loop._tickCinemaDemo();
        }
        loop.renderer.render(loop.state, loop.uiState);
      }, 33);

      const vStream = compCanvas.captureStream(30);
      const aStream = soundEngine.enableRecordingTap();
      if (!aStream) throw new Error('Failed to create WebAudio MediaStreamDestination');

      const combined = new MediaStream([
        ...vStream.getVideoTracks(),
        ...aStream.getAudioTracks()
      ]);

      const candidates = [
        'video/webm;codecs=h264,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm'
      ];
      const mimeType = candidates.find((m) => MediaRecorder.isTypeSupported(m)) || 'video/webm';
      const chunks = [];
      const rec = new MediaRecorder(combined, {
        mimeType,
        videoBitsPerSecond: 9_000_000,
        audioBitsPerSecond: 160_000
      });
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      rec.start(250);
      window.__demoMuxRecorder = { rec, chunks, pumpId, lumaSamples };

      return {
        ctxState: soundEngine.ctx?.state || 'none',
        sampleRate: soundEngine.ctx?.sampleRate || 0,
        webglSize: `${webglCanvas?.width || 0}x${webglCanvas?.height || 0}`,
        hudSize: `${hud2dCanvas?.width || 0}x${hud2dCanvas?.height || 0}`,
        mimeType
      };
    });

    capturedMimeType = prepInfo.mimeType || '';
    console.log(
      `[capture_voiced_demo] Compositing WebGL(${prepInfo.webglSize}) + HUD(${prepInfo.hudSize}) (${prepInfo.mimeType}), Audio=${prepInfo.ctxState}@${prepInfo.sampleRate}Hz`
    );

    // Wait until full 37.2s Demo finishes Scene 5 BDA voiceover (`36.85s`, cleanly before `37.2s` loop reset!)
    await page.waitForFunction(
      () => {
        const d = window.__gzLoop?._cinemaDemo;
        return Boolean(d && d.active && performance.now() - d.startMs >= 36850);
      },
      undefined,
      { polling: 50, timeout: 48000 }
    );

    const recSummary = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const finalStage = loop._cinemaDemo?.stage ?? -1;
      const interruptedCount = window.__gzRadioQueue?.interruptedCount ?? 0;
      const playHistory = [...(window.__gzRadioQueue?.playHistory || [])].map((h) => h.clipId);
      loop.stopCinemaDemo();

      const { rec, chunks, pumpId, lumaSamples } = window.__demoMuxRecorder;
      if (pumpId) clearInterval(pumpId);
      await new Promise((resolve) => {
        if (rec.state === 'inactive') {
          resolve();
          return;
        }
        rec.addEventListener('stop', () => resolve(), { once: true });
        rec.stop();
      });

      const blob = new Blob(chunks, { type: rec.mimeType || 'video/webm' });
      const buf = await blob.arrayBuffer();
      const bytes = new Uint8Array(buf);
      const parts = [];
      const step = 0x8000;
      for (let i = 0; i < bytes.length; i += step) {
        parts.push(String.fromCharCode(...bytes.subarray(i, i + step)));
      }
      return {
        base64: btoa(parts.join('')),
        byteLength: bytes.length,
        finalStage,
        interruptedCount,
        playHistory,
        lumaSamples
      };
    });

    fs.writeFileSync(rawMuxWebm, Buffer.from(recSummary.base64, 'base64'));
    const avgLuma = recSummary.lumaSamples.length
      ? Math.round(recSummary.lumaSamples.reduce((a, b) => a + b, 0) / recSummary.lumaSamples.length)
      : 0;
    console.log(
      `[capture_voiced_demo] Raw AV=${(recSummary.byteLength / (1024 * 1024)).toFixed(2)} MB, finalStage=${recSummary.finalStage}, avgLuma=${avgLuma}, interrupted=${recSummary.interruptedCount}, voiced=[${recSummary.playHistory.join(', ')}]`
    );

    assert.ok(recSummary.finalStage >= 9, `Demo did not reach Scene 5 (finalStage=${recSummary.finalStage})`);
    assert.equal(recSummary.interruptedCount, 0, 'Zero radio clips may be interrupted mid-sentence');
    assert.ok(avgLuma >= 24, `Composite frames appear black (avgLuma=${avgLuma}) — WebGL canvas missing!`);
    assert.ok(
      recSummary.playHistory.includes('demo_s1_breach') &&
        recSummary.playHistory.includes('demo_s5_fpv_in') &&
        recSummary.playHistory.includes('demo_s5_bda'),
      `Missing expected Demo radio clips: [${recSummary.playHistory.join(', ')}]`
    );

    await page.close();
    await context.close();
  } finally {
    if (browser) {
      await browser.close().catch(() => {});
      browser = null;
    }
    if (srv?.owned && srv.server) {
      await new Promise((r) => srv.server.close(r));
    }
  }

  // Fast FFmpeg H.264 + EBU R128 -16 LUFS stereo AAC master into .research/demo_voiced_showcase.mp4!
  const vArgs = capturedMimeType.includes('h264')
    ? ['-c:v', 'copy']
    : ['-vf', 'fps=30,format=yuv420p', '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '20', '-threads', '0'];
  execFileSync(
    FFMPEG_BIN,
    [
      '-y',
      '-i', rawMuxWebm,
      '-t', '36.9',
      ...vArgs,
      '-af', 'loudnorm=I=-16:TP=-1.5:LRA=7',
      '-c:a', 'aac',
      '-b:a', '160k',
      '-ar', '48000',
      '-ac', '2',
      '-movflags', '+faststart',
      OUTPUT_MP4
    ],
    { cwd: ROOT_DIR, stdio: 'pipe', windowsHide: true }
  );

  fs.rmSync(TMP_VIDEO_DIR, { recursive: true, force: true });

  const probeRaw = execFileSync(
    FFPROBE_BIN,
    [
      '-v', 'error',
      '-print_format', 'json',
      '-show_format',
      '-show_streams',
      OUTPUT_MP4
    ],
    { cwd: ROOT_DIR, encoding: 'utf8', windowsHide: true }
  );
  const probe = JSON.parse(probeRaw);
  const vStream = (probe.streams || []).find((s) => s.codec_type === 'video');
  const aStream = (probe.streams || []).find((s) => s.codec_type === 'audio');
  const durSec = Number(probe.format?.duration || 0);
  const sizeMb = (fs.statSync(OUTPUT_MP4).size / (1024 * 1024)).toFixed(2);
  const totalElapsedSec = ((Date.now() - t0) / 1000).toFixed(2);

  assert.ok(vStream && vStream.width === 1920 && vStream.height === 1080, 'Output MP4 must be 1920x1080');
  assert.ok(aStream && aStream.codec_name === 'aac', 'Output MP4 must contain AAC audio stream');
  assert.ok(durSec >= 34.0 && durSec <= 40.0, `Unexpected MP4 duration: ${durSec}s`);
  assert.ok(Number(totalElapsedSec) <= 75.0, `capture_voiced_demo exceeded 75s budget: ${totalElapsedSec}s`);

  console.log(
    `[capture_voiced_demo] PASS in ${totalElapsedSec}s (<= 75s): ${OUTPUT_MP4} (${vStream.width}x${vStream.height}, ${durSec.toFixed(1)}s, ${sizeMb} MB, -16 LUFS AAC)`
  );
}

main().catch((err) => {
  console.error('[capture_voiced_demo] FAILED:', err);
  process.exit(1);
});

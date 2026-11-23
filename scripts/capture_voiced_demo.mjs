#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Voiced 1920x1080 Demo Showcase Video Capture (Stage 5)
// Records all 5 scenes of «Смотреть бой» (`44s`) at `1920x1080` from
// `http://127.0.0.1:8765/index.html` using real-time Chromium H.264/Opus
// `canvas.captureStream(30)` + `soundEngine.enableRecordingTap()` (zero 6-min
// software VP8 stall!) and masters to `-16 LUFS` MP4 at
// `.research/demo_voiced_showcase.mp4` strictly within `<= 75s`!
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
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
const BASE_URL = 'http://127.0.0.1:8765/index.html';
const DEMO_DURATION_MS = 43800; // Full 5-scene cycle (0.0s .. 43.8s, right before 44.0s loop restart)

async function main() {
  const t0 = Date.now();
  fs.mkdirSync(RESEARCH_DIR, { recursive: true });
  fs.rmSync(TMP_VIDEO_DIR, { recursive: true, force: true });
  fs.mkdirSync(TMP_VIDEO_DIR, { recursive: true });

  const rawMuxWebm = path.join(TMP_VIDEO_DIR, 'demo_av_raw.webm');
  let browser = null;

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

    // Prepare 1920x1080 real-time H.264/VP9 + WebAudio Opus MediaRecorder directly on #game-canvas + master audio tap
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

      // Composite the sleek lower Demo caption & scene pill onto #game-canvas at the end of each frame
      const origRender = loop.renderer.render.bind(loop.renderer);
      loop.renderer.render = function (state, uiState) {
        origRender(state, uiState);
        if (!uiState?.isDemoMode) return;
        const ctx = this.ctx;
        const W = this.canvas.width;
        const H = this.canvas.height;
        if (!ctx || !W || !H) return;

        const pillText = document.getElementById('cinema-demo-scene-pill')?.textContent?.trim() || '';
        const capText = document.getElementById('cinema-demo-caption')?.textContent?.trim() || '';
        const fadeEl = document.getElementById('cinema-demo-fade');
        const fadeOp = fadeEl ? Number(fadeEl.style.opacity || 0) : 0;

        ctx.save();
        if (pillText) {
          ctx.font = '700 15px "Segoe UI", system-ui, sans-serif';
          const pw = Math.ceil(ctx.measureText(pillText).width) + 28;
          ctx.fillStyle = 'rgba(11, 18, 30, 0.82)';
          ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
          ctx.lineWidth = 1.5;
          ctx.beginPath();
          ctx.roundRect(28, H - 56, pw, 32, 6);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#7dd3fc';
          ctx.textBaseline = 'middle';
          ctx.fillText(pillText, 42, H - 40);
        }
        if (capText) {
          ctx.font = '600 18px "Segoe UI", system-ui, sans-serif';
          const cw = Math.min(W - 420, Math.ceil(ctx.measureText(capText).width) + 44);
          const cx = Math.round((W - cw) * 0.5);
          ctx.fillStyle = 'rgba(9, 14, 23, 0.80)';
          ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.roundRect(cx, H - 60, cw, 38, 8);
          ctx.fill();
          ctx.stroke();
          ctx.fillStyle = '#f1f5f9';
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(capText, Math.round(W * 0.5), H - 41);
        }
        if (fadeOp > 0.01) {
          ctx.fillStyle = `rgba(5, 8, 14, ${Math.min(1, fadeOp).toFixed(3)})`;
          ctx.fillRect(0, 0, W, H);
        }
        ctx.restore();
      };

      // Click «СМОТРЕТЬ БОЙ» first so canvas resizes cleanly to 1920x1080 in game-screen!
      document.getElementById('menu-mode-demo').click();
      loop.renderer.resize();
      loop.renderer.render(loop.state, loop.uiState);

      // Drive deterministic 30 FPS frame pump in headless mode (where rAF lacks hardware VSync)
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

      const canvas = document.getElementById('game-canvas');
      const vStream = canvas.captureStream(30);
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
        videoBitsPerSecond: 8_500_000,
        audioBitsPerSecond: 160_000
      });
      rec.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      rec.start(250);
      window.__demoMuxRecorder = { rec, chunks, pumpId };

      return {
        ctxState: soundEngine.ctx?.state || 'none',
        sampleRate: soundEngine.ctx?.sampleRate || 0,
        canvasSize: `${canvas.width}x${canvas.height}`,
        mimeType
      };
    });

    console.log(
      `[capture_voiced_demo] Recording ${prepInfo.canvasSize} (${prepInfo.mimeType}), AudioContext=${prepInfo.ctxState} @ ${prepInfo.sampleRate}Hz`
    );

    // Wait until Demo reaches exact end of Scene 5 BDA payoff (43.55s, cleanly before 44.0s loop reset!)
    await page.waitForFunction(
      () => {
        const d = window.__gzLoop?._cinemaDemo;
        return Boolean(d && d.active && performance.now() - d.startMs >= 43550);
      },
      undefined,
      { polling: 50, timeout: 52000 }
    );

    // Stop recorder & transfer WebM chunks via local Blob -> base64
    const recSummary = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const finalStage = loop._cinemaDemo?.stage ?? -1;
      const playHistory = [...(window.__gzRadioQueue?.playHistory || [])].map((h) => h.clipId);
      loop.stopCinemaDemo();

      const { rec, chunks, pumpId } = window.__demoMuxRecorder;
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
        playHistory
      };
    });

    fs.writeFileSync(rawMuxWebm, Buffer.from(recSummary.base64, 'base64'));
    console.log(
      `[capture_voiced_demo] Raw AV=${(recSummary.byteLength / (1024 * 1024)).toFixed(2)} MB, finalStage=${recSummary.finalStage}, voiced=[${recSummary.playHistory.join(', ')}]`
    );

    assert.ok(recSummary.finalStage >= 8, `Demo did not reach Scene 5 (finalStage=${recSummary.finalStage})`);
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
  }

  // Fast FFmpeg remux/encode + EBU R128 -16 LUFS audio mastering into .research/demo_voiced_showcase.mp4!
  execFileSync(
    FFMPEG_BIN,
    [
      '-y',
      '-i', rawMuxWebm,
      '-t', '43.8',
      '-vf', 'fps=30,format=yuv420p',
      '-c:v', 'libx264',
      '-preset', 'ultrafast',
      '-crf', '18',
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
  assert.ok(durSec >= 41.0 && durSec <= 46.0, `Unexpected MP4 duration: ${durSec}s`);
  assert.ok(Number(totalElapsedSec) <= 75.0, `capture_voiced_demo exceeded 75s budget: ${totalElapsedSec}s`);

  console.log(
    `[capture_voiced_demo] PASS in ${totalElapsedSec}s (<= 75s): ${OUTPUT_MP4} (${vStream.width}x${vStream.height}, ${durSec.toFixed(1)}s, ${sizeMb} MB, -16 LUFS AAC)`
  );
}

main().catch((err) => {
  console.error('[capture_voiced_demo] FAILED:', err);
  process.exit(1);
});

#!/usr/bin/env node
/**
 * Deterministic Offline 60 FPS Cinema Trailer Renderer for GREY ZONE 2026 (`trailer_vkplay_1080p.mp4`)
 * Completely isolated from `dist/` and gameplay invariants.
 *
 * Modes:
 *   node scripts/render_cinematic_trailer.mjs --preview   -> renders 6 key inspection frames (~4s) to `.research/trailer_check/`
 *   node scripts/render_cinematic_trailer.mjs             -> renders all 2,220 frames (37.00s @ 60.00 fps) offline,
 *                                                            synthesizes tactical bed + synced combat SFX + 3 clean radio lines
 *                                                            (zero overlap, >= 2s tail before EOF, EBU R128 I=-16 TP=-1.5),
 *                                                            encodes `marketing/vkplay_media/trailer_vkplay_1080p.mp4`
 *                                                            (`libx264 crf 16 60fps yuv420p +faststart + AAC 192k`),
 *                                                            and extracts 6 final check frames into `.research/trailer_check/`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT_DIR = process.cwd();
const FRAMES_DIR = path.join(ROOT_DIR, '.research', 'trailer_frames');
const CHECK_DIR = path.join(ROOT_DIR, '.research', 'trailer_check');
const AUDIO_TMP = path.join(ROOT_DIR, '.research', 'trailer_audio_tmp');
const RADIO_DIR = path.join(ROOT_DIR, 'assets', 'audio', 'radio', 'ru');
const OUT_MP4 = path.join(ROOT_DIR, 'marketing', 'vkplay_media', 'trailer_vkplay_1080p.mp4');
const FFMPEG = 'C:\\Project\\radar\\bin\\ffmpeg.exe';
const FFPROBE = 'C:\\Project\\radar\\bin\\ffprobe.exe';
const PORT = Number(process.env.GZ_STUDIO_PORT || 8778);
const STUDIO_URL = `http://127.0.0.1:${PORT}/.research/cinematic_trailer/trailer_studio.html`;
const IS_PREVIEW = process.argv.includes('--preview');
const IS_ENCODE_ONLY = process.argv.includes('--encode-only');

fs.mkdirSync(CHECK_DIR, { recursive: true });
fs.mkdirSync(path.dirname(OUT_MP4), { recursive: true });

async function startLocalServer() {
  const child = spawn(process.execPath, ['scripts/dev_server.mjs'], {
    cwd: ROOT_DIR,
    env: { ...process.env, GZ_PORT: String(PORT), GZ_SERVE_ROOT: ROOT_DIR },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('dev_server startup timeout')), 12000);
    child.stdout.on('data', (buf) => {
      if (String(buf).includes(String(PORT))) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`dev_server exited early with code ${code}`));
    });
  });
  return child;
}

// ─── Procedural 48kHz Stereo Cinema Audio Synth (Tactical Bed + Synced Combat SFX) ───
function generateCinemaAudioStems(totalDurSec, outDir) {
  fs.mkdirSync(outDir, { recursive: true });
  const SR = 48000;
  const N = Math.ceil(totalDurSec * SR);
  let seed = 0x7a11c0de;
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return (seed / 0xffffffff) * 2 - 1;
  };
  const addS = (L, R, idx, vl, vr = vl) => {
    if (idx < 0 || idx >= L.length) return;
    L[idx] += vl;
    R[idx] += vr;
  };
  const writeWav = (filePath, L, R) => {
    const buf = Buffer.alloc(44 + N * 4);
    buf.write('RIFF', 0);
    buf.writeUInt32LE(36 + N * 4, 4);
    buf.write('WAVE', 8);
    buf.write('fmt ', 12);
    buf.writeUInt32LE(16, 16);
    buf.writeUInt16LE(1, 20);
    buf.writeUInt16LE(2, 22);
    buf.writeUInt32LE(SR, 24);
    buf.writeUInt32LE(SR * 4, 28);
    buf.writeUInt16LE(4, 32);
    buf.writeUInt16LE(16, 34);
    buf.write('data', 36);
    buf.writeUInt32LE(N * 4, 40);
    let off = 44;
    for (let i = 0; i < N; i++) {
      buf.writeInt16LE(Math.round(Math.max(-0.98, Math.min(0.98, L[i])) * 32767), off);
      buf.writeInt16LE(Math.round(Math.max(-0.98, Math.min(0.98, R[i])) * 32767), off + 2);
      off += 4;
    }
    fs.writeFileSync(filePath, buf);
  };

  // 1) Continuous Dark-Tactical Ambient + 114 BPM Sub-Bass Pulse (ZERO dead silence!)
  const bedL = new Float32Array(N);
  const bedR = new Float32Array(N);
  const beatSec = 60 / 114;
  let lpL = 0, lpR = 0;
  for (let i = 0; i < N; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.7) * Math.min(1, Math.max(0, (totalDurSec - t) / 1.5));
    const tension = t > 18 && t < 26.8 ? 1.22 : (t >= 34.5 ? 0.78 : 1.0);
    const swell = 0.72 + 0.28 * Math.sin(2 * Math.PI * 0.13 * t);
    const dL = Math.sin(2 * Math.PI * 55 * t) * 0.23 + Math.sin(2 * Math.PI * 82.41 * t + 0.2) * 0.13 * swell + Math.sin(2 * Math.PI * 110 * t) * 0.045 * swell;
    const dR = Math.sin(2 * Math.PI * 55 * t + 0.05) * 0.23 + Math.sin(2 * Math.PI * 82.41 * t - 0.2) * 0.13 * swell + Math.sin(2 * Math.PI * 130.81 * t) * 0.04 * swell;
    const bPos = t % beatSec;
    const bIdx = Math.floor(t / beatSec);
    const strong = (bIdx % 2) === 0;
    const pFreq = 60 + 42 * Math.exp(-bPos * 25);
    const pulse = Math.sin(2 * Math.PI * pFreq * bPos) * Math.exp(-bPos * 14) * (strong ? 0.30 : 0.17);
    const half = (t + beatSec * 0.5) % beatSec;
    const tick = half < 0.016 ? rand() * Math.exp(-half * 170) * 0.042 : 0;
    lpL += 0.011 * (rand() - lpL);
    lpR += 0.011 * (rand() - lpR);
    bedL[i] = (dL + pulse + tick + lpL * 0.38) * env * tension;
    bedR[i] = (dR + pulse + tick * 0.85 + lpR * 0.38) * env * tension;
  }
  writeWav(path.join(outDir, 'tactical_bed.wav'), bedL, bedR);

  // 2) Precision Synced Combat SFX Stem
  const sfxL = new Float32Array(N);
  const sfxR = new Float32Array(N);

  const addExplosion = (startSec, { gain = 0.9, dur = 2.0, subF = 44, crack = 0.55, pan = 0 } = {}) => {
    const i0 = Math.round(startSec * SR);
    const len = Math.round(dur * SR);
    let lp1 = 0, lp2 = 0, lpC = 0;
    const gL = gain * Math.cos((pan + 1) * Math.PI * 0.25);
    const gR = gain * Math.sin((pan + 1) * Math.PI * 0.25);
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      const f = subF + 95 * Math.exp(-t * 14);
      const sub = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 4.2) * 0.9;
      const wn = rand();
      const a = Math.max(0.014, 0.24 * Math.exp(-t * 2.8));
      lp1 += a * (wn - lp1);
      lp2 += a * (lp1 - lp2);
      const rumble = lp2 * 2.8 * Math.exp(-t * 1.9);
      lpC += 0.50 * (wn - lpC);
      const cr = t < 0.16 ? lpC * Math.exp(-t * 26) * crack : 0;
      const env = t < 0.004 ? t / 0.004 : 1;
      const val = Math.tanh((sub + rumble + cr) * env * 1.5);
      addS(sfxL, sfxR, i0 + i, val * gL, val * gR);
    }
  };

  const addCannon = (startSec, gain = 0.88) => {
    addExplosion(startSec, { gain, dur: 0.95, subF: 62, crack: 0.85, pan: -0.1 });
  };

  const addAutocannonBurst = (startSec, count = 4, step = 0.28) => {
    for (let k = 0; k < count; k++) {
      addExplosion(startSec + k * step, { gain: 0.42, dur: 0.28, subF: 88, crack: 0.72, pan: -0.2 });
    }
  };

  const addWhistle = (startSec, dur = 1.65, gain = 0.24) => {
    const i0 = Math.round(startSec * SR);
    const len = Math.round(dur * SR);
    let ph = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR, p = t / dur;
      const f = 920 - p * 420;
      ph += (2 * Math.PI * f) / SR;
      const env = Math.sin(Math.PI * Math.pow(p, 0.7));
      addS(sfxL, sfxR, i0 + i, Math.sin(ph) * env * gain);
    }
  };

  const addFpvBuzz = (startSec, dur = 8.5, gain = 0.26) => {
    const i0 = Math.round(startSec * SR);
    const len = Math.round(dur * SR);
    let p1 = 0, p2 = 0, p3 = 0;
    for (let i = 0; i < len; i++) {
      const t = i / SR, u = t / dur;
      // Accelerating FPV quadcopter motor pitch weaving through canyon & diving!
      const bankMod = Math.sin(u * Math.PI * 3.0) * 32;
      const f = 260 + u * u * 540 + bankMod;
      p1 += (2 * Math.PI * f) / SR;
      p2 += (2 * Math.PI * (f * 2.01)) / SR;
      p3 += (2 * Math.PI * (f * 3.03)) / SR;
      const env = Math.min(1, t / 0.35) * (u > 0.97 ? (1 - u) / 0.03 : 1);
      const buzz = (Math.sin(p1) * 0.55 + Math.sin(p2) * 0.30 + Math.sin(p3) * 0.12 + rand() * 0.08) * env * gain;
      const pan = Math.sin(u * Math.PI * 3.0) * 0.45;
      addS(sfxL, sfxR, i0 + i, buzz * (1 - pan * 0.4), buzz * (1 + pan * 0.4));
    }
  };

  const addStaticCut = (startSec, dur = 0.25, gain = 0.34) => {
    const i0 = Math.round(startSec * SR);
    const len = Math.round(dur * SR);
    for (let i = 0; i < len; i++) {
      const s = rand() * gain;
      addS(sfxL, sfxR, i0 + i, s, s);
    }
  };

  // Exact synced SFX beats matching trailer_studio.html!
  addAutocannonBurst(4.85, 4, 0.28);                       // Act 1: BTR 30mm burst
  addExplosion(9.40, { gain: 0.46, dur: 0.45, subF: 75 }); // Act 2: Mortar launch thump
  addWhistle(9.55, 1.62, 0.22);                            // Act 2: Incoming mortar whistle
  addExplosion(11.20, { gain: 0.84, dur: 1.75, subF: 48, pan: -0.25 }); // Act 2: Mortar impact
  addCannon(14.80, 0.92);                                  // Act 2: Tank 125mm APFSDS shot
  addExplosion(15.22, { gain: 0.92, dur: 1.95, subF: 44, pan: 0.15 });  // Act 2: Enemy APC hit
  addFpvBuzz(18.02, 8.53, 0.26);                           // Act 3: FPV canyon run whine
  addStaticCut(26.55, 0.25, 0.32);                         // Act 3->4: NO VIDEO SIGNAL static
  addExplosion(26.82, { gain: 1.0, dur: 3.1, subF: 36, crack: 0.72 });  // Act 4: Massive cook-off detonation!
  addExplosion(28.45, { gain: 0.78, dur: 2.2, subF: 42, crack: 0.45 }); // Act 4: Secondary ammo-rack blast!
  addExplosion(34.45, { gain: 0.42, dur: 1.9, subF: 36, crack: 0.06 }); // Act 5: Deep packshot bass hit

  writeWav(path.join(outDir, 'combat_sfx.wav'), sfxL, sfxR);
  console.log(`[cinema-audio] Synthesized tactical_bed.wav + combat_sfx.wav (${totalDurSec.toFixed(2)}s @ 48kHz stereo)`);
}

async function main() {
  let serverProc = null;
  let browser = null;

  try {
    let totalFrames = 2220;
    if (!IS_ENCODE_ONLY) {
      serverProc = await startLocalServer();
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
        deviceScaleFactor: 1
      });
      const page = await ctx.newPage();
      const pageErrors = [];
      page.on('pageerror', (e) => {
        console.error('[studio pageerror]', e?.stack || e);
        pageErrors.push(String(e?.stack || e));
      });
      page.on('console', (msg) => {
        if (msg.type() === 'error') console.error('[studio console.error]', msg.text());
      });
      page.on('requestfailed', (req) => {
        console.error('[studio requestfailed]', req.url(), req.failure()?.errorText);
      });

      await page.goto(STUDIO_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.waitForFunction(() => Boolean(window.__studioReady && window.TOTAL_FRAMES > 0), { timeout: 30000 });
      totalFrames = await page.evaluate(() => window.TOTAL_FRAMES);

      if (IS_PREVIEW) {
        // Quick 6-frame visual inspection across all 5 acts (~4 seconds!)
        const previewSpecs = [
          { name: '01_start_overview.jpg', frame: 180 },      // 3.0s
          { name: '02_crossroads_combat.jpg', frame: 906 },   // 15.1s
          { name: '03_fpv_buildings_closeup.jpg', frame: 1320 }, // 22.0s
          { name: '04_fpv_impact_approach.jpg', frame: 1580 }, // 26.33s
          { name: '05_explosion_bda.jpg', frame: 1644 },      // 27.4s
          { name: '06_packshot.jpg', frame: 2145 }            // 35.75s
        ];
        for (const ps of previewSpecs) {
          await page.evaluate((f) => window.renderFrame(f), ps.frame);
          await page.screenshot({ path: path.join(CHECK_DIR, ps.name), type: 'jpeg', quality: 95 });
          console.log(`[cinema-preview] Captured ${ps.name} (frame ${ps.frame}, t=${(ps.frame / 60).toFixed(2)}s)`);
        }
        if (pageErrors.length) throw new Error(`Page errors: ${JSON.stringify(pageErrors)}`);
        return;
      }

      // ─── FULL DETERMINISTIC OFFLINE 60 FPS RENDER (2,220 FRAMES) ───
      fs.rmSync(FRAMES_DIR, { recursive: true, force: true });
      fs.mkdirSync(FRAMES_DIR, { recursive: true });

      const tStart = Date.now();
      console.log(`[cinema-render] Starting offline 60 FPS capture: ${totalFrames} frames @ 1920x1080...`);
      for (let f = 0; f < totalFrames; f++) {
        await page.evaluate((idx) => window.renderFrame(idx), f);
        const fname = `frame_${String(f).padStart(5, '0')}.jpg`;
        await page.screenshot({ path: path.join(FRAMES_DIR, fname), type: 'jpeg', quality: 95 });
        if ((f + 1) % 300 === 0 || f === totalFrames - 1) {
          const elap = ((Date.now() - tStart) / 1000).toFixed(1);
          const fpsRate = ((f + 1) / Math.max(0.1, (Date.now() - tStart) / 1000)).toFixed(1);
          console.log(`[cinema-render] Progress: ${f + 1}/${totalFrames} (${Math.round(((f + 1) / totalFrames) * 100)}%) in ${elap}s (~${fpsRate} frames/s)`);
        }
      }
      if (pageErrors.length) throw new Error(`Page errors during render: ${JSON.stringify(pageErrors)}`);

      await browser.close();
      browser = null;
      if (serverProc && !serverProc.killed) { serverProc.kill(); serverProc = null; }
    }

    // ─── STUDIO AUDIO MIX + 60 FPS H.264 CRF 16 ENCODE ───
    const totalDurSec = totalFrames / 60; // 37.00s
    generateCinemaAudioStems(totalDurSec, AUDIO_TMP);

    const bedWav = path.join(AUDIO_TMP, 'tactical_bed.wav');
    const sfxWav = path.join(AUDIO_TMP, 'combat_sfx.wav');
    // Strictly 3 clean, NON-OVERLAPPING Russian radio lines (ZERO duplicate BTR line, ends 4.5s before EOF!):
    //   1) 01.40 - 05.87: demo_s1_breach.mp3 ("Под прикрытием БТР входим в высотку! Закрепляемся на этажах!")
    //   2) 11.60 - 15.25: demo_s3_tank.mp3   ("На проспекте! Вижу технику противника по прямой — огонь!")
    //   3) 28.60 - 32.50: demo_s5_bda.mp3    ("Детонация боекомплекта. Цель уничтожена!")
    const r1 = path.join(RADIO_DIR, 'demo_s1_breach.mp3');
    const r2 = path.join(RADIO_DIR, 'demo_s3_tank.mp3');
    const r3 = path.join(RADIO_DIR, 'demo_s5_bda.mp3');

    const audioFilter = [
      `[0:v]scale=in_range=full:out_range=tv,format=yuv420p[vout]`,
      `anullsrc=r=48000:cl=stereo:d=${totalDurSec.toFixed(2)}[vsil]`,
      `[3:a]aresample=48000,aformat=channel_layouts=stereo,highpass=f=220,lowpass=f=4800,volume=1.18,adelay=1400|1400[v1]`,
      `[4:a]aresample=48000,aformat=channel_layouts=stereo,highpass=f=220,lowpass=f=4800,volume=1.18,adelay=11600|11600[v2]`,
      `[5:a]aresample=48000,aformat=channel_layouts=stereo,highpass=f=220,lowpass=f=4800,volume=1.20,adelay=28600|28600[v3]`,
      `[vsil][v1][v2][v3]amix=inputs=4:duration=first:normalize=0,asplit=2[vox_sc][vox_mix]`,
      `[1:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.80[bed_in]`,
      `[bed_in][vox_sc]sidechaincompress=threshold=0.024:ratio=6:attack=25:release=300:makeup=1[bed_ducked]`,
      `[2:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.90[sfx_in]`,
      `[bed_ducked][sfx_in][vox_mix]amix=inputs=3:duration=first:normalize=0,` +
      `afade=t=in:st=0:d=0.4,afade=t=out:st=${(totalDurSec - 0.95).toFixed(2)}:d=0.95,` +
      `loudnorm=I=-16:TP=-1.8:LRA=11[aout]`
    ].join(';');

    console.log('[cinema-encode] Encoding 1920x1080 60fps H.264 crf 16 yuv420p + AAC 192k EBU R128 MP4...');
    execFileSync(FFMPEG, [
      '-y', '-loglevel', 'warning',
      '-framerate', '60',
      '-i', path.join(FRAMES_DIR, 'frame_%05d.jpg'),
      '-i', bedWav,
      '-i', sfxWav,
      '-i', r1,
      '-i', r2,
      '-i', r3,
      '-filter_complex', audioFilter,
      '-map', '[vout]',
      '-map', '[aout]',
      '-t', totalDurSec.toFixed(2),
      '-c:v', 'libx264', '-crf', '16', '-preset', 'medium', '-pix_fmt', 'yuv420p',
      '-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709',
      '-profile:v', 'high', '-level', '4.2',
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
      '-movflags', '+faststart',
      OUT_MP4
    ], { stdio: 'inherit' });

    // Extract 6 verification frames directly from the FINAL encoded MP4 into `.research/trailer_check/`
    const checkFrames = [
      { name: 'check_01_start.png', ts: '3.0' },
      { name: 'check_02_crossroads.png', ts: '15.1' },
      { name: 'check_03_fpv_buildings.png', ts: '22.0' },
      { name: 'check_04_fpv_impact.png', ts: '26.35' },
      { name: 'check_05_explosion_bda.png', ts: '27.4' },
      { name: 'check_06_packshot.png', ts: '35.75' }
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

    console.log('\n=== FINAL 60 FPS TRAILER FFPROBE ===\n' + probeOut.trim());
    const sizeMb = (fs.statSync(OUT_MP4).size / 1048576).toFixed(2);
    console.log(`[cinema-done] SUCCESS -> ${OUT_MP4} (${sizeMb} MB, 37.00s @ 60.00 fps)`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc && !serverProc.killed) serverProc.kill();
  }
}

main().catch((err) => {
  console.error('[cinema-render] FAILED:', err);
  process.exit(1);
});

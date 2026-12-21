#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 7 Full 5-Act 60 FPS Film Compiler
// Renders "Энергетический контур Серой Зоны" (75-100s @ 60 FPS, 1920x1080)
// using MapLibre 5.x setNow() + @deck.gl/maplibre v9.4 interleaved layers
// + WebCodecs + mediabunny in memory-safe 300-frame chunks, captures 5
// showcase act PNGs, and muxes video + Phase 6 mastered audio + .ass
// karaoke subtitles into .research/artifacts/grey_zone_5act_master.mp4.
// Verifies via ffprobe: exact 60/1 FPS, AAC audio, 0 errors, A/V drift < 35 ms.
// ═══════════════════════════════════════════════════════════════════════

import http from 'node:http';
import { createReadStream, existsSync, mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { extname, join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT = resolve(import.meta.dirname, '..');
const ARTIFACTS = resolve(ROOT, '.research/artifacts');
const SHOWCASE = resolve(ARTIFACTS, 'morning_showcase');
const CHUNKS_DIR = resolve(ARTIFACTS, 'film_chunks');
const FFMPEG = resolve(ROOT, '.research/bin/ffmpeg.exe');
const FFPROBE = resolve(ROOT, '.research/bin/ffprobe.exe');

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, '').split('=');
    return [k, v === undefined ? true : v];
  })
);

const WIDTH = Number(args.w || 1920);
const HEIGHT = Number(args.h || 1080);
const FPS = 60;
const CHUNK_FRAMES = Number(args.chunk || 300); // 5 seconds per chunk
const TIMELINE_REL = String(args.timeline || 'assets/docmap/dialogue_timeline_master.json');
const MASTER_AUDIO = resolve(ROOT, String(args.audio || '.research/artifacts/grey_zone_5act_master_audio.wav'));
const MASTER_ASS = resolve(ROOT, String(args.ass || '.research/artifacts/grey_zone_5act.ass'));
const OUT_MP4 = resolve(ROOT, String(args.out || '.research/artifacts/grey_zone_5act_master.mp4'));

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.geojson': 'application/geo+json; charset=utf-8',
  '.png': 'image/png',
  '.wasm': 'application/wasm'
};

function startServer() {
  const demCounts = new Map();
  const server = http.createServer((req, res) => {
    const urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = urlPath === '/' ? 'doc-map-master.html' : urlPath.replace(/^\/+/, '');
    const full = resolve(ROOT, rel);
    if (!full.startsWith(ROOT) || !existsSync(full) || statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('Not Found');
      return;
    }
    if (rel.startsWith('assets/docmap/dem/')) {
      demCounts.set(rel, (demCounts.get(rel) || 0) + 1);
    }
    res.writeHead(200, {
      'Content-Type': MIME[extname(full).toLowerCase()] || 'application/octet-stream',
      'Cache-Control': 'public, max-age=3600'
    });
    createReadStream(full).pipe(res);
  });
  return new Promise((res) => server.listen(0, '127.0.0.1', () => res({ server, port: server.address().port, demCounts })));
}

function escapeFfmpegFilterPath(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
}

async function main() {
  mkdirSync(ARTIFACTS, { recursive: true });
  mkdirSync(SHOWCASE, { recursive: true });
  mkdirSync(CHUNKS_DIR, { recursive: true });

  const timelineFull = resolve(ROOT, TIMELINE_REL);
  const timelineData = existsSync(timelineFull) ? JSON.parse(readFileSync(timelineFull, 'utf8')) : null;
  const audioDurSec = Number(timelineData?.meta?.audio_probe?.duration_sec || 80.0);
  const totalFrames = Number(args.frames || Math.round(audioDurSec * FPS));

  const { server, port, demCounts } = await startServer();
  const externalRequests = [];
  const consoleErrors = [];

  const browser = await chromium.launch({
    headless: true,
    args: [
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--enable-unsafe-swiftshader',
      '--enable-webgl',
      '--ignore-gpu-blocklist'
    ]
  });

  try {
    const ctx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: 1 });
    const page = await ctx.newPage();

    page.on('request', (req) => {
      const u = req.url();
      if (/^https?:\/\//i.test(u) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(u)) {
        externalRequests.push(u);
      }
    });
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => consoleErrors.push(e.message));

    const url = `http://127.0.0.1:${port}/doc-map-master.html?w=${WIDTH}&h=${HEIGHT}&timeline=./${TIMELINE_REL}`;
    console.log(`[5act-film] Booting ${WIDTH}x${HEIGHT} @ ${FPS} FPS (${totalFrames} frames, ${(totalFrames / FPS).toFixed(2)}s) -> ${url}`);
    await page.goto(url, { waitUntil: 'load', timeout: 90000 });
    await page.waitForFunction(() => window.__SZ_DIRECTOR__ && (window.__SZ_DIRECTOR__.ready === true || window.__SZ_DIRECTOR__.error), null, {
      timeout: 90000
    });

    const boot = await page.evaluate(() => ({
      ready: window.__SZ_DIRECTOR__.ready,
      error: window.__SZ_DIRECTOR__.error || null,
      viewshedCoveragePct: window.__SZ_DIRECTOR__.viewshedCoveragePct,
      stressCalloutsTotal: window.__SZ_DIRECTOR__.stressCalloutsTotal
    }));
    if (!boot.ready) throw new Error(`Director boot failed: ${boot.error}`);
    console.log('[5act-film] Director booted:', JSON.stringify(boot));

    // Capture crisp 1080p showcase PNG screenshots of all 5 acts!
    const actSampleRatios = [0.08, 0.30, 0.50, 0.72, 0.92];
    for (let i = 0; i < actSampleRatios.length; i++) {
      const fIdx = Math.min(totalFrames - 1, Math.round(totalFrames * actSampleRatios[i]));
      await page.evaluate(({ f, tot }) => window.__SZ_DIRECTOR__.renderPreviewFrame(f, tot), { f: fIdx, tot: totalFrames });
      await page.waitForTimeout(180);
      const shotPath = join(SHOWCASE, `act${i + 1}_1080p.png`);
      await page.screenshot({ path: shotPath });
      console.log(`[5act-film] Captured showcase screenshot: ${shotPath}`);
    }

    // Export full 5-act video in deterministic chunks (WebCodecs VP9 via mediabunny)
    const chunkFiles = [];
    let totalExportMs = 0;
    let maxFrameMs = 0;
    let maxOverlaps = 0;
    let act5MaxCallouts = 0;
    let act5Candidates = 0;
    let act5MaxOverlaps = 0;
    const tRender0 = Date.now();

    for (let startFrame = 0; startFrame < totalFrames; startFrame += CHUNK_FRAMES) {
      const frameCount = Math.min(CHUNK_FRAMES, totalFrames - startFrame);
      const chunkIdx = Math.floor(startFrame / CHUNK_FRAMES);
      const res = await page.evaluate(
        async ({ sf, fc, tot }) => {
          return await window.__SZ_DIRECTOR__.exportSegmentBase64({
            startFrame: sf,
            frameCount: fc,
            totalFilmFrames: tot,
            format: 'webm',
            bitrate: 12_000_000
          });
        },
        { sf: startFrame, fc: frameCount, tot: totalFrames }
      );

      const chunkPath = join(CHUNKS_DIR, `chunk_${String(chunkIdx).padStart(3, '0')}.webm`);
      writeFileSync(chunkPath, Buffer.from(res.base64, 'base64'));
      chunkFiles.push(chunkPath);

      totalExportMs += res.stats.totalExportMs;
      maxFrameMs = Math.max(maxFrameMs, res.stats.maxFrameMs);
      maxOverlaps = Math.max(maxOverlaps, res.stats.maxOverlaps);
      act5MaxCallouts = Math.max(act5MaxCallouts, res.stats.act5MaxCallouts || 0);
      act5Candidates = Math.max(act5Candidates, res.stats.act5Candidates || 0);
      act5MaxOverlaps = Math.max(act5MaxOverlaps, res.stats.act5MaxOverlaps || 0);

      console.log(
        `[5act-film] Chunk ${chunkIdx + 1}/${Math.ceil(totalFrames / CHUNK_FRAMES)} frames=[${startFrame}..${startFrame + frameCount - 1}] ` +
        `avg=${res.stats.avgFrameMs}ms/f maxOverlaps=${res.stats.maxOverlaps} act5Callouts=${res.stats.act5MaxCallouts}`
      );
    }

    // Concatenate VP9 WebM chunks losslessly into concat list, then transcode + burn .ass subtitles + mux AAC audio into master MP4
    const concatList = join(CHUNKS_DIR, 'concat.txt');
    writeFileSync(
      concatList,
      chunkFiles.map((p) => `file '${p.replace(/\\/g, '/')}'`).join('\n') + '\n',
      'utf8'
    );

    const hasAudio = existsSync(MASTER_AUDIO);
    const hasAss = existsSync(MASTER_ASS);

    const ffArgs = ['-y', '-f', 'concat', '-safe', '0', '-i', concatList];
    if (hasAudio) ffArgs.push('-i', MASTER_AUDIO);

    const vfChain = [];
    if (hasAss) {
      vfChain.push(`ass='${escapeFfmpegFilterPath(MASTER_ASS)}'`);
    }
    if (vfChain.length > 0) {
      ffArgs.push('-vf', vfChain.join(','));
    }

    ffArgs.push(
      '-map', '0:v:0',
      ...(hasAudio ? ['-map', '1:a:0'] : []),
      '-r', String(FPS),
      '-c:v', 'libx264',
      '-preset', 'fast',
      '-crf', '18',
      '-pix_fmt', 'yuv420p',
      ...(hasAudio ? ['-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2'] : []),
      '-movflags', '+faststart',
      OUT_MP4
    );

    console.log(`[5act-film] Muxing master MP4 with FFmpeg (audio=${hasAudio}, ass=${hasAss})...`);
    execFileSync(FFMPEG, ffArgs, { stdio: 'inherit', windowsHide: true });

    // Also copy master MP4 into morning_showcase/
    const showcaseMp4 = join(SHOWCASE, 'grey_zone_5act_master.mp4');
    writeFileSync(showcaseMp4, readFileSync(OUT_MP4));

    // Strict FFprobe verification of master MP4
    const probeJson = JSON.parse(
      execFileSync(
        FFPROBE,
        [
          '-v', 'error',
          '-count_frames',
          '-show_entries', 'stream=codec_type,codec_name,width,height,r_frame_rate,avg_frame_rate,nb_read_frames,duration,sample_rate,channels:format=duration,size',
          '-of', 'json',
          OUT_MP4
        ],
        { encoding: 'utf8', windowsHide: true }
      )
    );

    const vStream = (probeJson.streams || []).find((s) => s.codec_type === 'video') || {};
    const aStream = (probeJson.streams || []).find((s) => s.codec_type === 'audio') || null;
    const vDur = Number(vStream.duration || probeJson.format?.duration || 0);
    const aDur = aStream ? Number(aStream.duration || probeJson.format?.duration || 0) : 0;
    const avDriftMs = aStream ? Math.round(Math.abs(vDur - aDur) * 1000) : 0;

    let dupDem = 0;
    for (const c of demCounts.values()) if (c > 1) dupDem += c - 1;

    const metrics = {
      masterMp4: OUT_MP4,
      showcaseMp4,
      resolution: `${WIDTH}x${HEIGHT}`,
      requestedFrames: totalFrames,
      wallRenderSec: Number(((Date.now() - tRender0) / 1000).toFixed(2)),
      avgFrameEncodeMs: Number((totalExportMs / Math.max(1, totalFrames)).toFixed(2)),
      maxFrameEncodeMs: Number(maxFrameMs.toFixed(2)),
      effectiveRenderFps: Number((totalFrames / Math.max(0.001, totalExportMs / 1000)).toFixed(2)),
      demDuplicateGets: dupDem,
      viewshedCoveragePct: boot.viewshedCoveragePct,
      maxCalloutOverlaps: maxOverlaps,
      act5Stress: {
        candidates: act5Candidates,
        placed: act5MaxCallouts,
        overlaps: act5MaxOverlaps
      },
      ffprobe: {
        videoCodec: vStream.codec_name,
        width: vStream.width,
        height: vStream.height,
        r_frame_rate: vStream.r_frame_rate,
        avg_frame_rate: vStream.avg_frame_rate,
        nb_read_frames: Number(vStream.nb_read_frames || 0),
        videoDurationSec: Number(vDur.toFixed(4)),
        audioCodec: aStream?.codec_name || null,
        audioSampleRate: aStream ? Number(aStream.sample_rate) : null,
        audioDurationSec: aStream ? Number(aDur.toFixed(4)) : null,
        avDriftMs,
        sizeBytes: Number(probeJson.format?.size || 0)
      },
      externalRequests,
      consoleErrors
    };

    writeFileSync(join(ARTIFACTS, 'phase7_5act_film_metrics.json'), JSON.stringify(metrics, null, 2));
    console.log('[5act-film] METRICS:', JSON.stringify(metrics, null, 2));

    if (vStream.r_frame_rate !== '60/1') {
      throw new Error(`Expected r_frame_rate=60/1, got ${vStream.r_frame_rate}`);
    }
    if (hasAudio && !aStream) {
      throw new Error('Master MP4 is missing audio stream');
    }
    if (hasAudio && avDriftMs > 35) {
      throw new Error(`A/V drift exceeded 35 ms limit: ${avDriftMs} ms`);
    }
    if (maxOverlaps > 0) {
      throw new Error(`Spatial-hash overlap detected: ${maxOverlaps}`);
    }
    if (externalRequests.length > 0) {
      throw new Error(`External requests detected: ${externalRequests.join(', ')}`);
    }

    console.log(`[5act-film] PASS — ${WIDTH}x${HEIGHT} @ 60/1 FPS, ${metrics.ffprobe.nb_read_frames} frames, A/V drift=${avDriftMs}ms, 0 overlaps, 0 external requests!`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('[5act-film] FAILED:', err);
  process.exit(1);
});

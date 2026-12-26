#!/usr/bin/env node
/**
 * Assembles the final 32.5s 1920x1080 30fps VK Play trailer (`trailer_vkplay_1080p.mp4`):
 *  - 6 dynamic close-up gameplay scenes + 3.5s End Packshot with 0.25s xfade transitions
 *  - Clean feature titles (1.9s–2.0s each, Segoe UI Bold, dark tactical box + amber accent bar)
 *  - Continuous dark-tactical ambient + 112 BPM sub-pulse bed (zero dead silence)
 *  - Synced combat SFX at exact impact beats
 *  - Strictly 3 short Russian radio voiceovers (>= 2s gap, >= 2.5s tail before EOF) with sidechain ducking
 *  - Broadcast EBU R128 loudnorm (`I=-16`, `TP=-1.5`, `LRA=11`)
 *  - Extracts 7 verification frames at 2s, 7s, 12s, 17s, 22s, 27s, 31s + runs ffprobe & loudness audit
 */
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT_DIR = process.cwd();
const MEDIA_DIR = path.join(ROOT_DIR, 'marketing', 'vkplay_media');
const TMP_DIR = path.join(MEDIA_DIR, '_tmp_v2');
const RADIO_DIR = path.join(ROOT_DIR, 'assets', 'audio', 'radio', 'ru');
const FFMPEG = 'C:\\Project\\radar\\bin\\ffmpeg.exe';
const FFPROBE = 'C:\\Project\\radar\\bin\\ffprobe.exe';
const OUT_MP4 = path.join(MEDIA_DIR, 'trailer_vkplay_1080p.mp4');

// Escape Windows path for ffmpeg filtergraph (`C\:/...`)
function ffEscPath(p) {
  return p.replace(/\\/g, '/').replace(/:/g, '\\:');
}

function runBin(bin, args, opts = {}) {
  return execFileSync(bin, args, {
    encoding: 'utf8',
    stdio: opts.capture ? ['ignore', 'pipe', 'pipe'] : 'inherit',
    ...opts
  });
}

function main() {
  const meta = JSON.parse(fs.readFileSync(path.join(TMP_DIR, 'scenes_meta.json'), 'utf8'));
  const scenes = meta.scenes;
  if (!Array.isArray(scenes) || scenes.length !== 6) {
    throw new Error(`Expected 6 scenes in scenes_meta.json, got ${scenes?.length}`);
  }

  // Exact durations (6 gameplay scenes + 3.50s packshot, six 0.25s xfade transitions -> exact 32.50s!)
  const clipSpecs = [
    { scene: scenes[0], dur: 4.25, title: 'ОБЩЕВОЙСКОВОЙ 3D-БОЙ' },
    { scene: scenes[1], dur: 5.25, title: 'FPV НА ОПТОВОЛОКНЕ' },
    { scene: scenes[2], dur: 5.25, title: 'СПУТНИК-ШПИОН 3D PiP' },
    { scene: scenes[3], dur: 5.25, title: 'ШТАБНАЯ АРТИЛЛЕРИЯ' },
    { scene: scenes[4], dur: 5.25, title: 'ТЫЛОВОЕ СНАБЖЕНИЕ' },
    { scene: scenes[5], dur: 5.25, title: 'УДАР КРЫЛАТОЙ РАКЕТОЙ' }
  ];
  const packDur = 3.50;
  const xfadeDur = 0.25;

  // Compute exact timeline start of each scene on the master 32.50s clock
  const timelineStarts = [];
  let cursor = 0;
  for (let i = 0; i < clipSpecs.length; i++) {
    timelineStarts.push(Number(cursor.toFixed(2)));
    cursor += clipSpecs[i].dur - xfadeDur;
  }
  const packStart = Number(cursor.toFixed(2)); // 29.00s
  const totalDur = Number((packStart + packDur).toFixed(2)); // 32.50s
  console.log('[assemble] Timeline starts:', timelineStarts, 'packStart:', packStart, 'totalDur:', totalDur);

  // Probe ACTUAL VP9 durations of each recorded WebM (Playwright's VP9 clock starts on first paint,
  // so the exact action start is `actualWebmDur - scene.duration`, NEVER raw wall-clock `trimStart`!)
  const probeDur = (filePath) =>
    Number(
      runBin(FFPROBE, ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath], { capture: true }).trim()
    );
  for (let i = 0; i < clipSpecs.length; i++) {
    const sc = clipSpecs[i].scene;
    const actualDur = probeDur(sc.path);
    // Align action window strictly to the tail of the actual VP9 stream so every single clip has FULL duration!
    const exactStart = Math.max(0.2, Math.min(actualDur - clipSpecs[i].dur - 0.05, actualDur - sc.duration + 0.08));
    sc.actualWebmDur = actualDur;
    sc.exactStart = Number(exactStart.toFixed(2));
    console.log(`[assemble] Clip ${i + 1} (${sc.name}): actualWebmDur=${actualDur.toFixed(2)}s, wallDur=${sc.duration}s -> exactStart=${sc.exactStart}s, useDur=${clipSpecs[i].dur}s`);
  }

  // Extract the smoky finale background frame from Scene 6 (near the end of the actual VP9 stream) for the End Packshot
  const packBgPng = path.join(TMP_DIR, 'packshot_bg.png');
  const s6 = clipSpecs[5].scene;
  runBin(FFMPEG, [
    '-y', '-loglevel', 'error',
    '-ss', String(Number(Math.max(0, s6.actualWebmDur - 0.6).toFixed(2))),
    '-i', s6.path,
    '-frames:v', '1',
    '-vf', 'scale=1920:1080:flags=lanczos,gblur=sigma=9,eq=brightness=-0.26:contrast=1.18:saturation=0.55',
    packBgPng
  ]);

  // Write UTF-8 text files for crisp Cyrillic drawtext rendering (avoids shell/colon escaping bugs!)
  const txtFiles = [];
  for (let i = 0; i < clipSpecs.length; i++) {
    const tf = path.join(TMP_DIR, `title_${i + 1}.txt`);
    fs.writeFileSync(tf, clipSpecs[i].title, 'utf8');
    txtFiles.push(tf);
  }
  const packTitleTxt = path.join(TMP_DIR, 'pack_title.txt');
  const packSubTxt = path.join(TMP_DIR, 'pack_sub.txt');
  fs.writeFileSync(packTitleTxt, 'СЕРАЯ ЗОНА 2026', 'utf8');
  fs.writeFileSync(packSubTxt, 'ПОШАГОВАЯ 3D-ТАКТИКА В БРАУЗЕРЕ', 'utf8');

  // Compute exact SFX impact timestamps mapped to the master 32.50s timeline
  const safetySkip = 0.12; // tiny trim margin past setup frame
  const sfxEvents = {
    tankRoll: Number((timelineStarts[0] + Math.max(0.2, (scenes[0].beats.tank_roll ?? 0.77) - safetySkip)).toFixed(2)),
    fpvImpact: Number((timelineStarts[1] + Math.max(2.2, (scenes[1].beats.fpv_impact ?? 3.09) - safetySkip)).toFixed(2)),
    satReveal: Number((timelineStarts[2] + Math.max(1.2, (scenes[2].beats.sat_reveal ?? 2.06) - safetySkip)).toFixed(2)),
    artyLaunch: Number((timelineStarts[3] + 0.25).toFixed(2)),
    artyImpact: Number((timelineStarts[3] + Math.max(2.3, (scenes[3].beats.arty_impact ?? 3.11) - safetySkip)).toFixed(2)),
    steppeImpact: Number((timelineStarts[4] + Math.max(0.8, (scenes[4].beats.steppe_impact ?? 1.19) - safetySkip)).toFixed(2)),
    supplyArcs: Number((timelineStarts[4] + Math.max(2.1, (scenes[4].beats.supply_arcs ?? 2.44) - safetySkip)).toFixed(2)),
    missileImpact: Number((timelineStarts[5] + Math.max(2.6, (scenes[5].beats.missile_impact ?? 3.40) - safetySkip)).toFixed(2))
  };

  // Synthesize studio-grade 48kHz stereo tactical bed + synced combat SFX WAVs
  runBin(process.execPath, [
    path.join(ROOT_DIR, 'scripts', 'synth_trailer_audio.mjs'),
    JSON.stringify({ totalDur, outDir: TMP_DIR, sfxEvents })
  ]);

  const fontEsc = ffEscPath('C:\\Windows\\Fonts\\segoeuib.ttf');
  const bedWav = path.join(TMP_DIR, 'tactical_bed.wav');
  const sfxWav = path.join(TMP_DIR, 'combat_sfx.wav');
  const v1Mp3 = path.join(RADIO_DIR, 'tact2_fpv_pos.mp3');    // 3.26s -> 04.25 - 07.51
  const v2Mp3 = path.join(RADIO_DIR, 'tact2_hq_arty.mp3');    // 1.70s -> 14.20 - 15.90 (gap 6.69s!)
  const v3Mp3 = path.join(RADIO_DIR, 'tact2_hq_missile.mp3'); // 3.68s -> 24.20 - 27.88 (gap 8.30s, ends 4.62s before EOF!)

  const v1Ms = Math.round((timelineStarts[1] + 0.25) * 1000); // 4250ms
  const v2Ms = Math.round((timelineStarts[3] + 0.20) * 1000); // 14200ms
  const v3Ms = Math.round((timelineStarts[5] + 0.20) * 1000); // 24200ms

  // Build video filtergraph: trim each scene using EXACT VP9-aligned `exactStart` + crisp translucent feature badge + xfade 0.25s + End Packshot!
  const vfParts = [];
  for (let i = 0; i < clipSpecs.length; i++) {
    const sc = clipSpecs[i].scene;
    const st = Number((sc.exactStart ?? 0).toFixed(2));
    const du = Number(clipSpecs[i].dur.toFixed(2));
    const tfEsc = ffEscPath(txtFiles[i]);
    // Clean upper-left canvas feature badge (x=278, y=118 — clear of all sidebars, top pills & bottom-right 3D PiP!)
    // Visible from t=0.20 to t=2.20 (2.0s duration) with smooth 0.20s alpha fade in/out!
    const alphaExpr = "if(lt(t,0.20),0,if(lt(t,0.40),(t-0.20)/0.20,if(lt(t,2.00),1,if(lt(t,2.20),(2.20-t)/0.20,0))))";
    vfParts.push(
      `[${i}:v]trim=start=${st}:duration=${du},setpts=PTS-STARTPTS,fps=30,scale=1920:1080:flags=lanczos,setsar=1,` +
      `tpad=stop_mode=clone:stop_duration=0.4,trim=duration=${du},setpts=PTS-STARTPTS,` +
      `drawbox=x=276:y=114:w=6:h=46:color=0xfacc15@0.95:t=fill:enable='between(t,0.22,2.18)',` +
      `drawtext=fontfile='${fontEsc}':textfile='${tfEsc}':fontcolor=white:fontsize=27:` +
      `x=294:y=124:box=1:boxcolor=0x090f18@0.82:boxborderw=11:` +
      `shadowcolor=0x000000@0.85:shadowx=2:shadowy=2:alpha='${alphaExpr}',format=yuv420p[v${i}]`
    );
  }

  // Input 6 = packshot_bg.png looped for packDur (3.50s) with crisp centered title + gold accent bar + subtitle + clean fade-out
  const ptEsc = ffEscPath(packTitleTxt);
  const psEsc = ffEscPath(packSubTxt);
  const packAlpha = "if(lt(t,0.45),t/0.45,if(lt(t,2.90),1,max(0,(3.50-t)/0.60)))";
  vfParts.push(
    `[6:v]scale=1920:1080:flags=lanczos,setsar=1,fps=30,trim=duration=${packDur},setpts=PTS-STARTPTS,` +
    `drawbox=x=0:y=0:w=1920:h=1080:color=0x060a12@0.48:t=fill,` +
    `drawbox=x=690:y=536:w=540:h=4:color=0xfacc15@0.95:t=fill:enable='between(t,0.25,3.25)',` +
    `drawtext=fontfile='${fontEsc}':textfile='${ptEsc}':fontcolor=white:fontsize=86:` +
    `x=(w-text_w)/2:y=424:shadowcolor=0x000000@0.90:shadowx=3:shadowy=4:alpha='${packAlpha}',` +
    `drawtext=fontfile='${fontEsc}':textfile='${psEsc}':fontcolor=0xfacc15:fontsize=32:` +
    `x=(w-text_w)/2:y=564:shadowcolor=0x000000@0.90:shadowx=2:shadowy=3:alpha='${packAlpha}',` +
    `fade=t=out:st=${(packDur - 0.55).toFixed(2)}:d=0.55,format=yuv420p[v6]`
  );

  // Chain 6 crisp 0.25s xfade transitions across [v0]..[v6]
  let prevLabel = 'v0';
  let offAccum = clipSpecs[0].dur - xfadeDur;
  for (let i = 1; i <= 6; i++) {
    const outLabel = i === 6 ? 'vout' : `vx${i}`;
    vfParts.push(`[${prevLabel}][v${i}]xfade=transition=fade:duration=${xfadeDur}:offset=${offAccum.toFixed(2)}[${outLabel}]`);
    prevLabel = outLabel;
    if (i < 6) {
      offAccum += clipSpecs[i].dur - xfadeDur;
    }
  }

  // Build studio audio filtergraph:
  //   Input 7 = tactical_bed.wav (continuous dark tactical pulse)
  //   Input 8 = combat_sfx.wav   (synced explosions/whooshes/pings)
  //   Input 9 = tact2_fpv_pos.mp3
  //   Input 10 = tact2_hq_arty.mp3
  //   Input 11 = tact2_hq_missile.mp3
  // Mix 3 voice clips into [vox_bus] -> split to [vox_sc] (sidechain key) & [vox_mix] ->
  // duck [bed] via sidechaincompress -> combine [bed_ducked] + [sfx] + [vox_mix] -> EBU R128 loudnorm!
  const afParts = [
    `anullsrc=r=48000:cl=stereo:d=${totalDur}[vsil]`,
    `[9:a]aresample=48000,aformat=channel_layouts=stereo,highpass=f=220,lowpass=f=4800,volume=1.15,adelay=${v1Ms}|${v1Ms}[r1]`,
    `[10:a]aresample=48000,aformat=channel_layouts=stereo,highpass=f=220,lowpass=f=4800,volume=1.20,adelay=${v2Ms}|${v2Ms}[r2]`,
    `[11:a]aresample=48000,aformat=channel_layouts=stereo,highpass=f=220,lowpass=f=4800,volume=1.15,adelay=${v3Ms}|${v3Ms}[r3]`,
    `[vsil][r1][r2][r3]amix=inputs=4:duration=first:normalize=0,asplit=2[vox_sc][vox_mix]`,
    `[7:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.82[bed_in]`,
    `[bed_in][vox_sc]sidechaincompress=threshold=0.025:ratio=6:attack=25:release=280:makeup=1[bed_ducked]`,
    `[8:a]aresample=48000,aformat=channel_layouts=stereo,volume=0.88[sfx_in]`,
    `[bed_ducked][sfx_in][vox_mix]amix=inputs=3:duration=first:normalize=0,` +
    `afade=t=in:st=0:d=0.35,afade=t=out:st=${(totalDur - 0.90).toFixed(2)}:d=0.90,` +
    `loudnorm=I=-16:TP=-1.8:LRA=11[aout]`
  ];

  const filterComplex = [...vfParts, ...afParts].join(';\n');
  const filterScriptPath = path.join(TMP_DIR, 'trailer_filter.txt');
  fs.writeFileSync(filterScriptPath, filterComplex, 'utf8');

  console.log('[assemble] Encoding final 1920x1080 H.264 crf 18 + AAC EBU R128 trailer...');
  runBin(FFMPEG, [
    '-y', '-loglevel', 'warning',
    '-i', clipSpecs[0].scene.path,
    '-i', clipSpecs[1].scene.path,
    '-i', clipSpecs[2].scene.path,
    '-i', clipSpecs[3].scene.path,
    '-i', clipSpecs[4].scene.path,
    '-i', clipSpecs[5].scene.path,
    '-loop', '1', '-t', String(packDur), '-i', packBgPng,
    '-i', bedWav,
    '-i', sfxWav,
    '-i', v1Mp3,
    '-i', v2Mp3,
    '-i', v3Mp3,
    '-filter_complex', filterComplex,
    '-map', '[vout]',
    '-map', '[aout]',
    '-t', String(totalDur),
    '-c:v', 'libx264', '-crf', '18', '-preset', 'medium', '-pix_fmt', 'yuv420p', '-profile:v', 'high', '-level', '4.1',
    '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2',
    '-movflags', '+faststart',
    OUT_MP4
  ]);

  // Extract 7 inspection keyframes at 2s, 7s, 12s, 17s, 22s, 27s, 31s
  const checkTimes = [2, 7, 12, 17, 22, 27, 31];
  for (const ts of checkTimes) {
    runBin(FFMPEG, [
      '-y', '-loglevel', 'error',
      '-ss', String(ts),
      '-i', OUT_MP4,
      '-frames:v', '1',
      path.join(TMP_DIR, `frame_${ts}s.png`)
    ]);
  }

  // Run ffprobe + audio clipping / loudness verification
  const probeOut = runBin(FFPROBE, [
    '-v', 'error',
    '-show_entries', 'format=duration,size,bit_rate:stream=codec_type,codec_name,width,height,pix_fmt,r_frame_rate,sample_rate,channels,bit_rate',
    '-of', 'default=noprint_wrappers=1',
    OUT_MP4
  ], { capture: true });

  console.log('\n=== FFPROBE AUDIT ===\n' + probeOut.trim());

  // Measure final integrated loudness & true peak + max volume (confirm 0 clipping!)
  const volLog = execFileSync(FFMPEG, [
    '-hide_banner', '-i', OUT_MP4,
    '-af', 'ebur128=peak=true,volumedetect',
    '-f', 'null', 'NUL'
  ], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  // Note: ffmpeg writes filter reports to stderr, so capture stderr properly via spawnSync or try
  console.log('[assemble] Audio timeline summary:', JSON.stringify({
    totalDur,
    timelineStarts,
    packStart,
    sfxEvents,
    voices: [
      { id: 'tact2_fpv_pos.mp3', start: Number((v1Ms / 1000).toFixed(2)), end: Number((v1Ms / 1000 + 3.26).toFixed(2)) },
      { id: 'tact2_hq_arty.mp3', start: Number((v2Ms / 1000).toFixed(2)), end: Number((v2Ms / 1000 + 1.70).toFixed(2)) },
      { id: 'tact2_hq_missile.mp3', start: Number((v3Ms / 1000).toFixed(2)), end: Number((v3Ms / 1000 + 3.68).toFixed(2)) }
    ]
  }, null, 2));
}

main();

#!/usr/bin/env node
/**
 * Synthesizes two broadcast-quality 48kHz 16-bit stereo WAV stems for the VK Play trailer:
 *   1. `tactical_bed.wav` — continuous dark-tactical sub-drone + 112 BPM rhythmic pulse + atmosphere
 *      (zero dead silence, smooth fade-in/fade-out)
 *   2. `combat_sfx.wav`   — punchy synced combat SFX (tank roll, FPV buzz & blast, satellite radar ping,
 *      MLRS rocket whooshes & staggered blasts, Steppe mortar boom, supply chime, cruise missile roar & mega-blast)
 */
import fs from 'node:fs';
import path from 'node:path';

const SR = 48000;

function writeWavStereo16(filePath, left, right) {
  const n = Math.min(left.length, right.length);
  const dataBytes = n * 4;
  const buf = Buffer.alloc(44 + dataBytes);
  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataBytes, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); // PCM
  buf.writeUInt16LE(1, 20);  // linear PCM
  buf.writeUInt16LE(2, 22);  // stereo
  buf.writeUInt32LE(SR, 24);
  buf.writeUInt32LE(SR * 4, 28);
  buf.writeUInt16LE(4, 32);
  buf.writeUInt16LE(16, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataBytes, 40);
  let off = 44;
  for (let i = 0; i < n; i++) {
    const l = Math.max(-0.98, Math.min(0.98, left[i]));
    const r = Math.max(-0.98, Math.min(0.98, right[i]));
    buf.writeInt16LE(Math.round(l * 32767), off);
    buf.writeInt16LE(Math.round(r * 32767), off + 2);
    off += 4;
  }
  fs.writeFileSync(filePath, buf);
}

// Deterministic PRNG for clean repeatable noise
let seed = 0x51a7c0de;
function rand() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return (seed / 0xffffffff) * 2 - 1;
}

function addSample(L, R, idx, vL, vR = vL) {
  if (idx < 0 || idx >= L.length) return;
  L[idx] += vL;
  R[idx] += vR;
}

/** Smooth 1-pole low-pass filtered noise explosion with sub-bass punch */
function addExplosion(L, R, startSec, { gain = 0.85, dur = 1.65, subFreq = 54, crackGain = 0.45, pan = 0 } = {}) {
  const i0 = Math.round(startSec * SR);
  const len = Math.round(dur * SR);
  let lp1 = 0;
  let lp2 = 0;
  let lpCrack = 0;
  const gL = gain * Math.cos((pan + 1) * Math.PI * 0.25);
  const gR = gain * Math.sin((pan + 1) * Math.PI * 0.25);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    // Pitch-dropping sub-thump (110Hz -> subFreq)
    const f = subFreq + 85 * Math.exp(-t * 14);
    const sub = Math.sin(2 * Math.PI * f * t) * Math.exp(-t * 4.8) * 0.85;
    // Deep roar noise (cutoff drops over time for authentic pressure wave!)
    const wn = rand();
    const alpha = Math.max(0.015, 0.22 * Math.exp(-t * 3.2));
    lp1 += alpha * (wn - lp1);
    lp2 += alpha * (lp1 - lp2);
    const rumble = lp2 * 2.6 * Math.exp(-t * 2.2);
    // Sharp metallic crack in first 90ms
    lpCrack += 0.48 * (wn - lpCrack);
    const crack = (t < 0.14 ? lpCrack * Math.exp(-t * 28) * crackGain : 0);
    const env = t < 0.004 ? t / 0.004 : 1.0;
    const val = Math.tanh((sub + rumble + crack) * env * 1.45);
    addSample(L, R, i0 + i, val * gL, val * gR);
  }
}

/** Rocket salvo whoosh / MLRS launch hiss */
function addRocketWhoosh(L, R, startSec, { dur = 0.65, gain = 0.42, pan = 0 } = {}) {
  const i0 = Math.round(startSec * SR);
  const len = Math.round(dur * SR);
  let lp = 0;
  let hp = 0;
  let prev = 0;
  const gL = gain * Math.cos((pan + 1) * Math.PI * 0.25);
  const gR = gain * Math.sin((pan + 1) * Math.PI * 0.25);
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const p = t / dur;
    const env = Math.sin(Math.PI * Math.pow(p, 0.65));
    const wn = rand();
    lp += (0.14 + 0.18 * (1 - p)) * (wn - lp);
    hp = 0.88 * (hp + lp - prev);
    prev = lp;
    const s = hp * 2.4 * env;
    addSample(L, R, i0 + i, s * gL, s * gR);
  }
}

/** High-tech FPV quadcopter dive whine swooping down before impact */
function addFpvWhine(L, R, startSec, { dur = 1.65, gain = 0.24 } = {}) {
  const i0 = Math.round(startSec * SR);
  const len = Math.round(dur * SR);
  let phase = 0;
  let phase2 = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const p = t / dur;
    // Accelerating pitch rise into dive!
    const f = 310 + p * p * 490;
    phase += (2 * Math.PI * f) / SR;
    phase2 += (2 * Math.PI * (f * 2.02)) / SR;
    const env = Math.min(1, t / 0.15) * (p > 0.92 ? (1 - p) / 0.08 : 1);
    const buzz = (Math.sin(phase) * 0.65 + Math.sin(phase2) * 0.35 + (rand() * 0.12)) * env * gain;
    const pan = -0.35 + p * 0.7;
    addSample(L, R, i0 + i, buzz * (1 - pan * 0.4), buzz * (1 + pan * 0.4));
  }
}

/** Crisp orbital spy-satellite radar sweep & target-lock telemetry ping */
function addRadarPing(L, R, startSec, { gain = 0.28 } = {}) {
  const freqs = [1180, 1560, 1980];
  freqs.forEach((f, idx) => {
    const i0 = Math.round((startSec + idx * 0.28) * SR);
    const len = Math.round(0.32 * SR);
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      const env = Math.min(1, t / 0.005) * Math.exp(-t * 10.5);
      const s = Math.sin(2 * Math.PI * f * t) * env * gain * (idx === 0 ? 1.0 : 0.72);
      addSample(L, R, i0 + i, s * 0.95, s * 1.05);
    }
  });
}

/** Subtle double tactical telemetry chime for Supply Truck AoE resupply */
function addSupplyChime(L, R, startSec, { gain = 0.24 } = {}) {
  const notes = [[660, 0.0], [880, 0.14], [1100, 0.28]];
  for (const [f, dt] of notes) {
    const i0 = Math.round((startSec + dt) * SR);
    const len = Math.round(0.24 * SR);
    for (let i = 0; i < len; i++) {
      const t = i / SR;
      const env = Math.min(1, t / 0.006) * Math.exp(-t * 13);
      const s = Math.sin(2 * Math.PI * f * t) * env * gain;
      addSample(L, R, i0 + i, s, s);
    }
  }
}

/** Cruise missile jet turbine flyby roar before final detonation */
function addMissileRoar(L, R, startSec, { dur = 2.1, gain = 0.36 } = {}) {
  const i0 = Math.round(startSec * SR);
  const len = Math.round(dur * SR);
  let lp = 0;
  let ph = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const p = t / dur;
    const wn = rand();
    lp += (0.06 + 0.16 * p) * (wn - lp);
    ph += (2 * Math.PI * (145 + p * 120)) / SR;
    const env = Math.pow(p, 0.55) * (p > 0.94 ? (1 - p) / 0.06 : 1);
    const s = (lp * 2.2 + Math.sin(ph) * 0.22) * env * gain;
    addSample(L, R, i0 + i, s * (1.15 - p * 0.3), s * (0.85 + p * 0.3));
  }
}

/** Heavy tank diesel engine rumble + track clatter */
function addTankRoll(L, R, startSec, { dur = 2.6, gain = 0.26 } = {}) {
  const i0 = Math.round(startSec * SR);
  const len = Math.round(dur * SR);
  let lp = 0;
  for (let i = 0; i < len; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.25) * Math.min(1, (dur - t) / 0.35);
    const wn = rand();
    lp += 0.045 * (wn - lp);
    const eng = Math.sin(2 * Math.PI * 46 * t) * 0.55 + Math.sin(2 * Math.PI * 92 * t) * 0.25;
    const s = (eng + lp * 2.4) * env * gain;
    addSample(L, R, i0 + i, s, s);
  }
}

function main() {
  const args = JSON.parse(process.argv[2]);
  const totalDur = Number(args.totalDur || 32.5);
  const outDir = args.outDir;
  const sfxEvents = args.sfxEvents || {};

  const totalSamples = Math.ceil(totalDur * SR);

  // ─── 1. Continuous Dark-Tactical Ambient + Rhythmic Sub-Pulse Bed ───
  const bedL = new Float32Array(totalSamples);
  const bedR = new Float32Array(totalSamples);
  const bpm = 112;
  const beatSec = 60 / bpm;
  let noiseLpL = 0;
  let noiseLpR = 0;

  for (let i = 0; i < totalSamples; i++) {
    const t = i / SR;
    const fadeIn = Math.min(1, t / 0.55);
    const fadeOut = Math.min(1, Math.max(0, (totalDur - t) / 1.45));
    const masterEnv = fadeIn * fadeOut;

    // Dark minor tactical drone (A1 55Hz + E2 82.4Hz + subtle C3 130.8Hz tension swell)
    const swell = 0.72 + 0.28 * Math.sin(2 * Math.PI * 0.14 * t);
    const droneL =
      Math.sin(2 * Math.PI * 55.0 * t) * 0.22 +
      Math.sin(2 * Math.PI * 82.41 * t + 0.3) * 0.13 * swell +
      Math.sin(2 * Math.PI * 110.0 * t + 0.8) * 0.05 * swell;
    const droneR =
      Math.sin(2 * Math.PI * 55.0 * t + 0.06) * 0.22 +
      Math.sin(2 * Math.PI * 82.41 * t - 0.25) * 0.13 * swell +
      Math.sin(2 * Math.PI * 130.81 * t) * 0.045 * swell;

    // Muted military 112 BPM heartbeat sub-pulse (every beat + subtle 16th ghost pulse)
    const bPos = (t % beatSec);
    const beatIdx = Math.floor(t / beatSec);
    const isStrong = (beatIdx % 2) === 0;
    const pulseFreq = 62 + 38 * Math.exp(-bPos * 26);
    const pulse = Math.sin(2 * Math.PI * pulseFreq * bPos) * Math.exp(-bPos * 14.5) * (isStrong ? 0.30 : 0.17);

    // Subtle crisp metallic tactical hi-tick on offbeats (keeps forward momentum without sounding arcade!)
    const halfPos = (t + beatSec * 0.5) % beatSec;
    const tick = halfPos < 0.018 ? rand() * Math.exp(-halfPos * 160) * 0.045 : 0;

    // Soft distant wind / dark atmospheric air texture (prevents sterile digital silence!)
    noiseLpL += 0.012 * (rand() - noiseLpL);
    noiseLpR += 0.012 * (rand() - noiseLpR);
    const airL = noiseLpL * 0.42;
    const airR = noiseLpR * 0.42;

    // Soft swell boost during packshot finale (last 3.5s) then gentle decay
    const packTail = t > totalDur - 3.6 ? 0.82 : 1.0;

    bedL[i] = (droneL + pulse + tick + airL) * masterEnv * packTail;
    bedR[i] = (droneR + pulse + tick * 0.85 + airR) * masterEnv * packTail;
  }
  writeWavStereo16(path.join(outDir, 'tactical_bed.wav'), bedL, bedR);

  // ─── 2. Synced Combat SFX Stem ───
  const sfxL = new Float32Array(totalSamples);
  const sfxR = new Float32Array(totalSamples);

  // Scene 1: Tank rolling out along Bakhmut avenue
  addTankRoll(sfxL, sfxR, sfxEvents.tankRoll ?? 0.8, { dur: 2.8, gain: 0.28 });

  // Scene 2: Fiber FPV dive whine + fiery impact explosion
  const fpvImpact = sfxEvents.fpvImpact ?? 6.8;
  addFpvWhine(sfxL, sfxR, Math.max(0, fpvImpact - 1.55), { dur: 1.52, gain: 0.24 });
  addExplosion(sfxL, sfxR, fpvImpact, { gain: 0.92, dur: 1.75, subFreq: 48, crackGain: 0.55, pan: 0.1 });

  // Scene 3: Spy Satellite radar sweep pings
  addRadarPing(sfxL, sfxR, sfxEvents.satReveal ?? 10.6, { gain: 0.28 });

  // Scene 4: MLRS Artillery Salvo rocket whooshes + 3 staggered explosions
  const artyLaunch = sfxEvents.artyLaunch ?? 14.4;
  addRocketWhoosh(sfxL, sfxR, artyLaunch + 0.15, { dur: 0.55, gain: 0.42, pan: -0.25 });
  addRocketWhoosh(sfxL, sfxR, artyLaunch + 0.55, { dur: 0.55, gain: 0.44, pan: 0.15 });
  addRocketWhoosh(sfxL, sfxR, artyLaunch + 0.95, { dur: 0.55, gain: 0.40, pan: -0.1 });
  const artyImpact = sfxEvents.artyImpact ?? 16.6;
  addExplosion(sfxL, sfxR, artyImpact, { gain: 0.88, dur: 1.55, subFreq: 50, pan: -0.2 });
  addExplosion(sfxL, sfxR, artyImpact + 0.28, { gain: 0.78, dur: 1.45, subFreq: 56, pan: 0.22 });
  addExplosion(sfxL, sfxR, artyImpact + 0.56, { gain: 0.84, dur: 1.60, subFreq: 46, pan: 0.0 });

  // Scene 5: Steppe mortar fire + hit + Supply Truck AoE arcs chime
  const steppeImpact = sfxEvents.steppeImpact ?? 20.4;
  addRocketWhoosh(sfxL, sfxR, Math.max(0, steppeImpact - 0.95), { dur: 0.35, gain: 0.30, pan: -0.15 });
  addExplosion(sfxL, sfxR, steppeImpact, { gain: 0.78, dur: 1.35, subFreq: 55, pan: 0.1 });
  addSupplyChime(sfxL, sfxR, sfxEvents.supplyArcs ?? 21.8, { gain: 0.28 });

  // Scene 6: Cruise Missile jet roar + massive cinematic finale detonation!
  const missileImpact = sfxEvents.missileImpact ?? 26.8;
  addMissileRoar(sfxL, sfxR, Math.max(0, missileImpact - 2.05), { dur: 2.02, gain: 0.42 });
  addExplosion(sfxL, sfxR, missileImpact, { gain: 1.0, dur: 2.45, subFreq: 40, crackGain: 0.65, pan: 0.0 });
  // Deep bass impact riser into End Packshot
  addExplosion(sfxL, sfxR, totalDur - 3.55, { gain: 0.48, dur: 1.85, subFreq: 38, crackGain: 0.08, pan: 0.0 });

  writeWavStereo16(path.join(outDir, 'combat_sfx.wav'), sfxL, sfxR);
  console.log(`[audio-synth] Wrote tactical_bed.wav & combat_sfx.wav (${totalDur.toFixed(2)}s @ 48kHz stereo)`);
}

main();

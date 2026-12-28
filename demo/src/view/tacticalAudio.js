// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 9 Autonomous Spatial Tactical WebAudio Engine
// Zero external media files! Pure procedural WebAudio API synthesis:
//   - 4 persisted volume buses: master, sfx, radio, ui
//   - Spatial panning (StereoPannerNode) + distance attenuation +
//     distance-coupled lowpass BiquadFilterNode relative to iso camera
//   - Procedural combat sounds: heavy cannon shot, armor ricochet/breach
//     metallic ring, MTO/optics critical buzzer, tactical UI click, and
//     military radio transceiver (WaveShaperNode overdrive + 350–2800 Hz
//     bandpass + characteristic PTT squelch click)
//   - Autoplay-policy safe in headless browsers & VK Play pause guards
// ═══════════════════════════════════════════════════════════════════════

import { getSafeLocalStorage } from '../platform/vkplayBridge.js?v=7e041e77d854';

const STORAGE_KEY = 'gz2026_audio_buses_v2';

const DEFAULT_VOLUMES = Object.freeze({
  master: 0.85,
  sfx: 0.90,
  radio: 0.80,
  ui: 0.70
});

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function makeRadioOverdriveCurve(amount = 18) {
  const n = 256;
  const curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

function makeAsymmetricBlastCurve(posDrive = 3.1, negDrive = 1.85) {
  const n = 512;
  const curve = new Float32Array(n);
  const normPos = Math.tanh(posDrive) || 1;
  const normNeg = Math.tanh(negDrive) || 1;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = x >= 0 ? Math.tanh(x * posDrive) / normPos : (Math.tanh(x * negDrive) / normNeg) * 0.90;
  }
  return curve;
}

function makeSoftSatCurve(drive = 1.35) {
  const n = 512;
  const curve = new Float32Array(n);
  const norm = Math.tanh(drive) || 1;
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / (n - 1) - 1;
    curve[i] = Math.tanh(x * drive) / norm;
  }
  return curve;
}

export class TacticalAudioEngine {
  constructor() {
    this.ctx = null;
    this.buses = null;
    this.muted = false;
    this.volumes = this._loadVolumes();
    this._noiseBuffer = null;
    this._radioCurve = makeRadioOverdriveCurve(16);
    this._asymCurve = makeAsymmetricBlastCurve(3.1, 1.85);
    this._softCurve = makeSoftSatCurve(1.35);
    this._urbanReverbSend = null;
    this._tankSlapSend = null;
    this._salvoSeed = 0;
    this.stats = {
      shotsPlayed: 0,
      impactsPlayed: 0,
      alarmsPlayed: 0,
      radioPlayed: 0,
      uiClicksPlayed: 0,
      autoplayBlockedCount: 0
    };
  }

  _loadVolumes() {
    try {
      const kv = getSafeLocalStorage();
      const raw = kv ? kv.getItem(STORAGE_KEY) : null;
      if (raw) {
        const parsed = JSON.parse(raw);
        return {
          master: clamp(Number(parsed.master ?? DEFAULT_VOLUMES.master), 0, 1),
          sfx: clamp(Number(parsed.sfx ?? DEFAULT_VOLUMES.sfx), 0, 1),
          radio: clamp(Number(parsed.radio ?? DEFAULT_VOLUMES.radio), 0, 1),
          ui: clamp(Number(parsed.ui ?? DEFAULT_VOLUMES.ui), 0, 1)
        };
      }
    } catch {
      // Restricted storage fallback
    }
    return { ...DEFAULT_VOLUMES };
  }

  _saveVolumes() {
    try {
      const kv = getSafeLocalStorage();
      if (kv) {
        kv.setItem(STORAGE_KEY, JSON.stringify(this.volumes));
      }
    } catch {
      // Ignore storage quota / sandbox restrictions
    }
  }

  /**
   * Safe lazy AudioContext init compatible with strict browser autoplay policies.
   */
  ensureContext() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {
          this.stats.autoplayBlockedCount++;
        });
      }
      return this.ctx;
    }

    const AudioCtx = typeof window !== 'undefined' && (window.AudioContext || window.webkitAudioContext);
    if (!AudioCtx) return null;

    try {
      const ctx = new AudioCtx();
      const master = ctx.createGain();
      const sfx = ctx.createGain();
      const radio = ctx.createGain();
      const ui = ctx.createGain();

      // Soft SFX bus compressor so multi-barrel artillery salvos never clip
      const sfxComp = ctx.createDynamicsCompressor();
      sfxComp.threshold.value = -11.5;
      sfxComp.knee.value = 14;
      sfxComp.ratio.value = 3.5;
      sfxComp.attack.value = 0.004;
      sfxComp.release.value = 0.13;

      // Master safety soft limiter/compressor
      const comp = ctx.createDynamicsCompressor();
      comp.threshold.value = -10;
      comp.knee.value = 12;
      comp.ratio.value = 4;
      comp.attack.value = 0.005;
      comp.release.value = 0.12;

      sfx.connect(sfxComp);
      sfxComp.connect(master);
      radio.connect(master);
      ui.connect(master);
      master.connect(comp);
      comp.connect(ctx.destination);

      this.ctx = ctx;
      this.buses = { master, sfx, sfxComp, radio, ui, comp };
      this._applyVolumes();
      this._buildDeterministicNoiseBuffer();
      this._buildConvolverSends();

      if (ctx.state === 'suspended') {
        ctx.resume().catch(() => {
          this.stats.autoplayBlockedCount++;
        });
      }
      return ctx;
    } catch {
      this.stats.autoplayBlockedCount++;
      return null;
    }
  }

  _buildDeterministicNoiseBuffer() {
    if (!this.ctx) return;
    const len = Math.floor(this.ctx.sampleRate * 1.5);
    const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
    const data = buf.getChannelData(0);
    // Deterministic Mulberry32 white noise buffer
    let a = 0x7a12026;
    for (let i = 0; i < len; i++) {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      data[i] = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
    }
    this._noiseBuffer = buf;
  }

  _buildDeterministicIR(durationSec, seedInit, decayExp, hfAlphaMax) {
    const sr = this.ctx.sampleRate || 44100;
    const len = Math.max(1, Math.floor(sr * durationSec));
    const buf = this.ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let a = (seedInit + ch * 0x9e3779b9) >>> 0;
      let lp = 0;
      for (let i = 0; i < len; i++) {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        const w = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
        const frac = i / len;
        const alpha = 0.045 + hfAlphaMax * Math.pow(1 - frac, 2.0);
        lp += alpha * (w - lp);
        const env = Math.pow(1 - frac, decayExp) * (1 - Math.exp(-i / (sr * 0.008)));
        data[i] = lp * env * 0.48;
      }
    }
    return buf;
  }

  _buildConvolverSends() {
    if (!this.ctx || !this.buses || typeof this.ctx.createConvolver !== 'function') return;
    const uSend = this.ctx.createGain();
    const uConv = this.ctx.createConvolver();
    uConv.normalize = false;
    uConv.buffer = this._buildDeterministicIR(1.15, 0x4a77152, 2.35, 0.42);
    const uRet = this.ctx.createGain();
    uRet.gain.value = 0.60;
    uSend.connect(uConv);
    uConv.connect(uRet);
    uRet.connect(this.buses.sfx);
    this._urbanReverbSend = uSend;

    const tSend = this.ctx.createGain();
    const tConv = this.ctx.createConvolver();
    tConv.normalize = false;
    tConv.buffer = this._buildDeterministicIR(0.42, 0x125ab91, 3.1, 0.58);
    const tRet = this.ctx.createGain();
    tRet.gain.value = 0.46;
    tSend.connect(tConv);
    tConv.connect(tRet);
    tRet.connect(this.buses.sfx);
    this._tankSlapSend = tSend;
  }

  _applyVolumes() {
    if (!this.buses || !this.ctx) return;
    const t = this.ctx.currentTime;
    const m = this.muted ? 0 : this.volumes.master;
    this.buses.master.gain.setTargetAtTime(m, t, 0.015);
    this.buses.sfx.gain.setTargetAtTime(this.volumes.sfx, t, 0.015);
    this.buses.radio.gain.setTargetAtTime(this.volumes.radio, t, 0.015);
    this.buses.ui.gain.setTargetAtTime(this.volumes.ui, t, 0.015);
  }

  setBusVolume(busName, value) {
    if (!(busName in this.volumes)) return;
    this.volumes[busName] = clamp(Number(value), 0, 1);
    this._applyVolumes();
    this._saveVolumes();
  }

  getBusVolumes() {
    return { ...this.volumes, muted: this.muted };
  }

  setMuted(flag) {
    this.muted = Boolean(flag);
    this._applyVolumes();
  }

  getAudioContexts() {
    return this.ctx ? [this.ctx] : [];
  }

  /**
   * Build spatial StereoPannerNode + distance GainNode + distance lowpass BiquadFilterNode.
   */
  _createSpatialBus({ worldX = 0, worldY = 0, camX = 0, camY = 0, maxDist = 720 } = {}) {
    const ctx = this.ctx;
    const dx = worldX - camX;
    const dy = worldY - camY;
    const dist = Math.hypot(dx, dy);
    const normDist = clamp(dist / maxDist, 0, 1);

    const pan = clamp(dx / (maxDist * 0.65), -0.88, 0.88);
    const atten = clamp(1.0 / (1.0 + normDist * normDist * 3.2), 0.14, 1.0);
    const cutoffHz = 14500 * Math.pow(0.11, normDist); // 14.5 kHz close -> ~1.6 kHz far

    const lpf = ctx.createBiquadFilter();
    lpf.type = 'lowpass';
    lpf.frequency.value = clamp(cutoffHz, 1100, 16000);
    lpf.Q.value = 0.7;

    const gain = ctx.createGain();
    gain.gain.value = atten;

    lpf.connect(gain);

    if (typeof ctx.createStereoPanner === 'function') {
      const panner = ctx.createStereoPanner();
      panner.pan.value = pan;
      gain.connect(panner);
      panner.connect(this.buses.sfx);
    } else {
      gain.connect(this.buses.sfx);
    }

    return { input: lpf, pan: Number(pan.toFixed(3)), atten: Number(atten.toFixed(3)), cutoffHz: Math.round(cutoffHz) };
  }

  /**
   * 1. High-velocity 125mm direct-fire tank cannon shot:
   *    Razor-sharp supersonic whip-crack + tight chest-punch low kick (148->38 Hz) +
   *    dry pressurized propellant bark + short hard concrete street slapback (0.42s).
   */
  playHeavyShot(spatial = {}) {
    const ctx = this.ensureContext();
    this.stats.shotsPlayed++;
    if (!ctx || !this.buses) return null;

    const now = ctx.currentTime;
    const sp = this._createSpatialBus(spatial);
    const stem = ctx.createGain();
    stem.gain.value = 1.0;
    stem.connect(sp.input);
    if (this._tankSlapSend) {
      const slapG = ctx.createGain();
      slapG.gain.value = 0.55;
      stem.connect(slapG);
      slapG.connect(this._tankSlapSend);
    }

    // Tight high-pressure low kick (148 -> 38 Hz over 54 ms)
    const osc = ctx.createOscillator();
    const kShaper = ctx.createWaveShaper();
    kShaper.curve = this._asymCurve;
    kShaper.oversample = '2x';
    const oscGain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(148, now);
    osc.frequency.exponentialRampToValueAtTime(38, now + 0.054);
    osc.frequency.exponentialRampToValueAtTime(30, now + 0.19);
    oscGain.gain.setValueAtTime(0.001, now);
    oscGain.gain.linearRampToValueAtTime(0.82, now + 0.0025);
    oscGain.gain.exponentialRampToValueAtTime(0.001, now + 0.21);
    osc.connect(kShaper);
    kShaper.connect(oscGain);
    oscGain.connect(stem);
    osc.start(now);
    osc.stop(now + 0.23);

    if (this._noiseBuffer) {
      // Supersonic whip-crack transient (12 ms, highpass + asymmetric WaveShaperNode)
      const whip = ctx.createBufferSource();
      whip.buffer = this._noiseBuffer;
      const whp = ctx.createBiquadFilter();
      whp.type = 'highpass';
      whp.frequency.setValueAtTime(2150, now);
      const wShaper = ctx.createWaveShaper();
      wShaper.curve = this._asymCurve;
      wShaper.oversample = '2x';
      const wg = ctx.createGain();
      wg.gain.setValueAtTime(0.001, now);
      wg.gain.linearRampToValueAtTime(0.90, now + 0.0008);
      wg.gain.exponentialRampToValueAtTime(0.001, now + 0.014);
      whip.connect(whp);
      whp.connect(wShaper);
      wShaper.connect(wg);
      wg.connect(stem);
      whip.start(now);
      whip.stop(now + 0.024);

      // Dry propellant body (920 -> 290 Hz)
      const noise = ctx.createBufferSource();
      noise.buffer = this._noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(920, now);
      bp.frequency.exponentialRampToValueAtTime(290, now + 0.16);
      bp.Q.value = 0.9;
      const nShaper = ctx.createWaveShaper();
      nShaper.curve = this._asymCurve;
      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.62, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.19);
      noise.connect(bp);
      bp.connect(nShaper);
      nShaper.connect(nGain);
      nGain.connect(stem);
      noise.start(now);
      noise.stop(now + 0.22);
    }
    return sp;
  }

  /**
   * 1b. Dense 4-layer 152mm HQ artillery battery salvo with ±4–7% pitch spread,
   *     organic barrel intervals, and 1.15s in-memory ConvolverNode urban canyon roll.
   */
  playArtillerySalvo({ count = 4, ...spatial } = {}) {
    const ctx = this.ensureContext();
    this.stats.shotsPlayed++;
    if (!ctx || !this.buses) return null;

    const now = ctx.currentTime;
    const sp = this._createSpatialBus(spatial);
    const shells = Math.max(3, Math.min(6, Math.round(Number(count) || 4)));
    const pitchTable = [0.942, 1.056, 0.964, 1.044, 0.935, 1.062];
    const stepGaps = [0.0, 0.235, 0.295, 0.215, 0.275, 0.245];
    const rot = (this._salvoSeed++) % pitchTable.length;

    let cursor = now;
    for (let i = 0; i < shells; i++) {
      const idx = (i + rot) % pitchTable.length;
      if (i > 0) cursor += stepGaps[idx];
      const t0 = cursor;
      const p = pitchTable[idx];

      const stem = ctx.createGain();
      stem.gain.value = 1.0;
      stem.connect(sp.input);
      if (this._urbanReverbSend) {
        const sendG = ctx.createGain();
        sendG.gain.value = 0.62;
        stem.connect(sendG);
        sendG.connect(this._urbanReverbSend);
      }

      // Layer 1: 12 ms muzzle wave transient (highpass + asymmetric WaveShaper)
      if (this._noiseBuffer) {
        const tr = ctx.createBufferSource();
        tr.buffer = this._noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'highpass';
        hp.frequency.setValueAtTime(1650 * p, t0);
        const sh = ctx.createWaveShaper();
        sh.curve = this._asymCurve;
        sh.oversample = '2x';
        const tg = ctx.createGain();
        tg.gain.setValueAtTime(0.001, t0);
        tg.gain.linearRampToValueAtTime(0.74, t0 + 0.0012);
        tg.gain.exponentialRampToValueAtTime(0.001, t0 + 0.014);
        tr.connect(hp);
        hp.connect(sh);
        sh.connect(tg);
        tg.connect(stem);
        tr.start(t0, (i * 0.23) % 0.8, 0.025);
      }

      // Layer 2: Sub-bass thump (105 -> 32 Hz over 62 ms)
      const sub = ctx.createOscillator();
      const sSh = ctx.createWaveShaper();
      sSh.curve = this._softCurve;
      const sg = ctx.createGain();
      sub.type = 'sine';
      sub.frequency.setValueAtTime(106 * p, t0);
      sub.frequency.exponentialRampToValueAtTime(32 * p, t0 + 0.062);
      sg.gain.setValueAtTime(0.001, t0);
      sg.gain.linearRampToValueAtTime(0.68, t0 + 0.004);
      sg.gain.exponentialRampToValueAtTime(0.001, t0 + 0.28);
      sub.connect(sSh);
      sSh.connect(sg);
      sg.connect(stem);
      sub.start(t0);
      sub.stop(t0 + 0.30);

      // Layer 3: Lower-mid propellant body (220-900 Hz bandpass + soft saturation)
      if (this._noiseBuffer) {
        const body = ctx.createBufferSource();
        body.buffer = this._noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(640 * p, t0);
        bp.frequency.exponentialRampToValueAtTime(235 * p, t0 + 0.26);
        bp.Q.value = 0.88;
        const bSh = ctx.createWaveShaper();
        bSh.curve = this._softCurve;
        const bg = ctx.createGain();
        bg.gain.setValueAtTime(0.60, t0);
        bg.gain.exponentialRampToValueAtTime(0.001, t0 + 0.30);
        body.connect(bp);
        bp.connect(bSh);
        bSh.connect(bg);
        bg.connect(stem);
        body.start(t0, (0.35 + i * 0.27) % 0.9, 0.34);
      }
    }
    return sp;
  }

  /**
   * 2. Metallic ricochet ping or armor-plate node breach impact.
   */
  playArmorImpact({ breached = true, ...spatial } = {}) {
    const ctx = this.ensureContext();
    this.stats.impactsPlayed++;
    if (!ctx || !this.buses) return null;

    const now = ctx.currentTime;
    const sp = this._createSpatialBus(spatial);

    // Metallic resonance ping (two detuned inharmonic partials)
    const freqs = breached ? [620, 1480, 2640] : [1820, 2940, 4120];
    for (let i = 0; i < freqs.length; i++) {
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = i === 0 ? 'sawtooth' : 'sine';
      osc.frequency.setValueAtTime(freqs[i], now);
      osc.frequency.exponentialRampToValueAtTime(freqs[i] * (breached ? 0.52 : 1.18), now + (breached ? 0.28 : 0.42));
      g.gain.setValueAtTime(breached ? 0.24 / (i + 1) : 0.28 / (i + 1), now);
      g.gain.exponentialRampToValueAtTime(0.001, now + (breached ? 0.32 : 0.45));
      osc.connect(g);
      g.connect(sp.input);
      osc.start(now);
      osc.stop(now + 0.48);
    }

    if (breached && this._noiseBuffer) {
      const crunch = ctx.createBufferSource();
      crunch.buffer = this._noiseBuffer;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.55, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      crunch.connect(g);
      g.connect(sp.input);
      crunch.start(now);
      crunch.stop(now + 0.26);
    }
    return sp;
  }

  /**
   * 3. Restrained tactical hardware warning double-pip (zero arcade square buzzer).
   */
  playCriticalAlarm({ pulses = 2 } = {}) {
    const ctx = this.ensureContext();
    this.stats.alarmsPlayed++;
    if (!ctx || !this.buses) return;

    const now = ctx.currentTime;
    const count = Math.min(3, Math.max(1, pulses));
    for (let p = 0; p < count; p++) {
      const t0 = now + p * 0.145;
      if (this._noiseBuffer) {
        const n = ctx.createBufferSource();
        n.buffer = this._noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = 1850;
        bp.Q.value = 5.5;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.001, t0);
        ng.gain.linearRampToValueAtTime(0.085, t0 + 0.004);
        ng.gain.exponentialRampToValueAtTime(0.001, t0 + 0.045);
        n.connect(bp);
        bp.connect(ng);
        ng.connect(this.buses.sfx);
        n.start(t0, p * 0.11, 0.055);
      }
      const osc = ctx.createOscillator();
      const g = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(920, t0);
      const lpf = ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.value = 1600;
      g.gain.setValueAtTime(0.001, t0);
      g.gain.linearRampToValueAtTime(0.065, t0 + 0.005);
      g.gain.exponentialRampToValueAtTime(0.001, t0 + 0.065);
      osc.connect(lpf);
      lpf.connect(g);
      g.connect(this.buses.sfx);
      osc.start(t0);
      osc.stop(t0 + 0.075);
    }
  }

  /**
   * 4. Dry military hardware / radio-switch UI relay click (zero cartoonish pitch bloop).
   */
  playUiClick({ variant = 'tap' } = {}) {
    const ctx = this.ensureContext();
    this.stats.uiClicksPlayed++;
    if (!ctx || !this.buses) return;

    const now = ctx.currentTime;
    const centerHz = variant === 'confirm' ? 2650 : variant === 'error' ? 1150 : 2250;
    if (this._noiseBuffer) {
      const n = ctx.createBufferSource();
      n.buffer = this._noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(centerHz, now);
      bp.Q.value = variant === 'error' ? 2.6 : 4.4;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, now);
      ng.gain.linearRampToValueAtTime(0.14, now + 0.0018);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.022);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(this.buses.ui);
      n.start(now, variant === 'error' ? 0.32 : 0.05, 0.03);
    }
    const osc = ctx.createOscillator();
    const lpf = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sine';
    const baseF = variant === 'confirm' ? 310 : variant === 'error' ? 180 : 255;
    osc.frequency.setValueAtTime(baseF, now);
    osc.frequency.exponentialRampToValueAtTime(baseF * 0.68, now + 0.015);
    lpf.type = 'lowpass';
    lpf.frequency.value = 780;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.075, now + 0.002);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.020);
    osc.connect(lpf);
    lpf.connect(g);
    g.connect(this.buses.ui);
    osc.start(now);
    osc.stop(now + 0.024);
  }

  /**
   * 5. Military VHF radio transceiver chain:
   *    WaveShaperNode overdrive + 350–2800 Hz bandpass + PTT open/close squelch clicks.
   */
  playRadioTransmission({ durationSec = 0.55 } = {}) {
    const ctx = this.ensureContext();
    this.stats.radioPlayed++;
    if (!ctx || !this.buses) return;

    const now = ctx.currentTime;
    const dur = clamp(durationSec, 0.25, 2.5);

    // WaveShaper overdrive -> Bandpass 350..2800 Hz (fc = sqrt(350*2800) ≈ 990 Hz, Q ≈ 0.4)
    const shaper = ctx.createWaveShaper();
    shaper.curve = this._radioCurve;
    shaper.oversample = '2x';

    const hp = ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 350;

    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.value = 2800;

    shaper.connect(hp);
    hp.connect(lp);
    lp.connect(this.buses.radio);

    // Opening & closing PTT squelch burst
    const triggerSquelch = (tStart, highHz) => {
      if (this._noiseBuffer) {
        const n = ctx.createBufferSource();
        n.buffer = this._noiseBuffer;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.32, tStart);
        ng.gain.exponentialRampToValueAtTime(0.001, tStart + 0.055);
        n.connect(ng);
        ng.connect(shaper);
        n.start(tStart);
        n.stop(tStart + 0.06);
      }
      const beep = ctx.createOscillator();
      const bg = ctx.createGain();
      beep.type = 'sine';
      beep.frequency.setValueAtTime(highHz, tStart);
      bg.gain.setValueAtTime(0.18, tStart);
      bg.gain.exponentialRampToValueAtTime(0.001, tStart + 0.045);
      beep.connect(bg);
      bg.connect(shaper);
      beep.start(tStart);
      beep.stop(tStart + 0.05);
    };

    triggerSquelch(now, 1420);

    // Subtle carrier static bed during report
    if (this._noiseBuffer) {
      const bed = ctx.createBufferSource();
      bed.buffer = this._noiseBuffer;
      const bedG = ctx.createGain();
      bedG.gain.setValueAtTime(0.055, now + 0.05);
      bedG.gain.setValueAtTime(0.055, now + dur - 0.06);
      bedG.gain.exponentialRampToValueAtTime(0.001, now + dur);
      bed.connect(bedG);
      bedG.connect(shaper);
      bed.start(now + 0.04);
      bed.stop(now + dur);
    }

    triggerSquelch(now + dur - 0.055, 1120);
  }

  dispose() {
    if (this.ctx && this.ctx.state !== 'closed') {
      this.ctx.close().catch(() => {});
    }
    this.ctx = null;
    this.buses = null;
    this._noiseBuffer = null;
  }
}

export const tacticalAudio = new TacticalAudioEngine();

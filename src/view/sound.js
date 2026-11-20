// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Procedural Web Audio Synthesizer
// Pure ES6 module with zero external audio assets.
// ═══════════════════════════════════════════════════════════════════════

/**
 * Procedural tactical audio synthesizer built on Web Audio API.
 * Lazily initializes AudioContext on user gesture and routes through a master gain.
 */
export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.noiseBuffer = null;
    this.muted = false;
  }

  /**
   * Initialize or resume Web Audio context. Safe to call multiple times.
   * @returns {boolean}
   */
  init() {
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = this.muted ? 0 : 0.72;

        // Soft compressor prevents clipping during heavy MLRS/AOE salvos
        if (typeof this.ctx.createDynamicsCompressor === 'function') {
          const comp = this.ctx.createDynamicsCompressor();
          comp.threshold.value = -12;
          comp.knee.value = 18;
          comp.ratio.value = 6;
          comp.attack.value = 0.004;
          comp.release.value = 0.15;
          this.masterGain.connect(comp);
          comp.connect(this.ctx.destination);
        } else {
          this.masterGain.connect(this.ctx.destination);
        }

        this.noiseBuffer = this._createNoiseBuffer(1.5);
      }

      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return true;
    } catch {
      return false;
    }
  }

  /** @private */
  _ensureReady() {
    if (this.muted) return null;
    if (!this.ctx) {
      if (!this.init()) return null;
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  /** @private */
  _createNoiseBuffer(durationSec) {
    const sampleRate = this.ctx.sampleRate || 44100;
    const length = Math.max(1, Math.floor(sampleRate * durationSec));
    const buffer = this.ctx.createBuffer(1, length, sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < length; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    return buffer;
  }

  /**
   * Set mute state.
   * @param {boolean} muted
   */
  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.72, this.ctx.currentTime, 0.02);
    }
  }

  /**
   * Query mute state.
   * @returns {boolean}
   */
  isMuted() {
    return this.muted;
  }

  /**
   * Toggle mute state and return new boolean value.
   * @returns {boolean}
   */
  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /**
   * Crisp military tablet UI click.
   */
  playUiClick() {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.038);

    gain.gain.setValueAtTime(0.08, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  /**
   * Short tactical PTT radio squelch / ether static chirp.
   */
  playRadioClick() {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;

    // Bandpass noise burst (ether hiss)
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2100, now);
      bp.Q.value = 3.2;

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.09, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + 0.08);
    }

    // Squelch chirp
    const osc = ctx.createOscillator();
    const oGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1680, now);
    osc.frequency.exponentialRampToValueAtTime(1120, now + 0.05);
    oGain.gain.setValueAtTime(0.05, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(oGain);
    oGain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  /**
   * Low electromagnetic interference dome hum.
   */
  playEwHum() {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const lfo = ctx.createOscillator();
    const lfoGain = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc1.type = 'sawtooth';
    osc1.frequency.setValueAtTime(74, now);
    osc1.frequency.linearRampToValueAtTime(92, now + 0.18);
    osc1.frequency.linearRampToValueAtTime(64, now + 0.42);

    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(148, now);
    osc2.frequency.linearRampToValueAtTime(128, now + 0.42);

    lfo.type = 'sine';
    lfo.frequency.value = 24;
    lfoGain.gain.value = 18;
    lfo.connect(lfoGain);
    lfoGain.connect(osc1.frequency);

    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(280, now);
    filter.frequency.exponentialRampToValueAtTime(520, now + 0.15);
    filter.frequency.exponentialRampToValueAtTime(180, now + 0.42);
    filter.Q.value = 2.4;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(0.14, now + 0.05);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.45);

    osc1.connect(filter);
    osc2.connect(filter);
    filter.connect(gain);
    gain.connect(this.masterGain);

    lfo.start(now);
    osc1.start(now);
    osc2.start(now);
    lfo.stop(now + 0.46);
    osc1.stop(now + 0.46);
    osc2.stop(now + 0.46);
  }

  /**
   * Rotary UAV buzz. Fiber-optic drone has a tighter, cleaner high-RPM whine.
   * @param {boolean} [isFiber=false]
   */
  playDrone(isFiber = false) {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;
    const dur = isFiber ? 0.34 : 0.38;

    const osc = ctx.createOscillator();
    const mod = ctx.createOscillator();
    const modGain = ctx.createGain();
    const bp = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = isFiber ? 'triangle' : 'sawtooth';
    const baseFreq = isFiber ? 460 : 340;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.48, now + dur * 0.65);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.12, now + dur);

    mod.type = 'sine';
    mod.frequency.value = isFiber ? 34 : 26;
    modGain.gain.value = isFiber ? 20 : 32;
    mod.connect(modGain);
    modGain.connect(osc.frequency);

    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isFiber ? 1150 : 880, now);
    bp.Q.value = isFiber ? 3.5 : 1.8;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isFiber ? 0.08 : 0.095, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(bp);
    bp.connect(gain);
    gain.connect(this.masterGain);

    mod.start(now);
    osc.start(now);
    mod.stop(now + dur + 0.02);
    osc.stop(now + dur + 0.02);

    // Subtle RF flutter on standard radio UAVs
    if (!isFiber && this.noiseBuffer) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const nf = ctx.createBiquadFilter();
      nf.type = 'highpass';
      nf.frequency.value = 2400;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.025, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.16);
      n.connect(nf);
      nf.connect(ng);
      ng.connect(this.masterGain);
      n.start(now);
      n.stop(now + 0.17);
    }
  }

  /**
   * Synthesize distinct weapon launch/fire audio by warhead and unit spriteType.
   * @param {string} warhead
   * @param {string} [spriteType='']
   */
  playShot(warhead, spriteType = '') {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;

    if (spriteType === 'fpv_fiber') {
      this.playDrone(true);
      return;
    }
    if (spriteType === 'fpv' || spriteType === 'bmb' || spriteType === 'aid') {
      this.playDrone(false);
      return;
    }

    // Strategic ballistic / cruise missile roar
    if (spriteType === 'bal' || spriteType === 'crm' || spriteType === 'sbm') {
      this._playMissileRoar(now, spriteType === 'bal' ? 0.62 : 0.48);
      return;
    }

    if (warhead === 'emp_jam') {
      this.playEwHum();
      this._playEmpZap(now);
      return;
    }

    if (warhead === 'recon') {
      this.playAlert('spot');
      return;
    }

    if (warhead === 'he_area') {
      if (spriteType === 'mrl') {
        // Multi-rocket salvo whoosh
        for (let i = 0; i < 4; i++) {
          this._playRocketWhoosh(now + i * 0.065, 0.24, 520 + i * 55);
        }
      } else {
        // Hollow mortar tube thump
        this._playMortarThump(now);
      }
      return;
    }

    if (warhead === 'kinetic') {
      if (spriteType === 'tnk') {
        // Heavy 125mm tank gun boom
        this._playCannonBoom(now);
      } else if (spriteType === 'apc') {
        // 30mm autocannon 2-round thump
        this._playBurst(now, 2, 0.085, 420);
      } else {
        // ATGM missile ignition & whoosh
        this._playRocketWhoosh(now, 0.34, 720);
      }
      return;
    }

    if (warhead === 'top_attack') {
      if (spriteType === 'usv') {
        this._playRocketWhoosh(now, 0.28, 380);
      } else {
        this.playDrone(false);
      }
      return;
    }

    // Default: small_arms rifle/MG burst
    const count = spriteType === 'tec' || spriteType === 'ass' ? 4 : 3;
    this._playBurst(now, count, 0.055, 1350);
  }

  /**
   * Filtered white-noise explosion + sub-bass punch.
   * @param {number} [scale=1]
   */
  playExplosion(scale = 1) {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const s = Math.max(0.45, Math.min(2.2, Number(scale) || 1));
    const now = ctx.currentTime;
    const dur = 0.28 + s * 0.22;

    // Sub-bass body
    const sub = ctx.createOscillator();
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118 / Math.sqrt(s), now);
    sub.frequency.exponentialRampToValueAtTime(28, now + dur * 0.85);
    subGain.gain.setValueAtTime(Math.min(0.32, 0.2 * s), now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.9);
    sub.connect(subGain);
    subGain.connect(this.masterGain);
    sub.start(now);
    sub.stop(now + dur);

    // Debris crackle noise
    if (this.noiseBuffer) {
      const noise = ctx.createBufferSource();
      noise.buffer = this.noiseBuffer;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1800 * Math.min(1.4, s), now);
      lp.frequency.exponentialRampToValueAtTime(110, now + dur);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(Math.min(0.36, 0.22 * s), now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      noise.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.masterGain);
      noise.start(now);
      noise.stop(now + dur + 0.02);
    }
  }

  /**
   * Mechanical crate latch + reload clack for logistics resupply.
   */
  playSupply() {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;
    const freqs = [320, 480, 720];
    freqs.forEach((f, idx) => {
      const t = now + idx * 0.055;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = idx === 2 ? 'triangle' : 'square';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.65, t + 0.045);

      gain.gain.setValueAtTime(idx === 2 ? 0.08 : 0.055, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);

      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.055);
    });
  }

  /**
   * Tactical radar alert / target detected / jam notification.
   * @param {'warn'|'spot'|'jam'|'danger'} [kind='warn']
   */
  playAlert(kind = 'warn') {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;
    if (kind === 'jam') {
      this._playEmpZap(now);
      return;
    }

    const pattern = kind === 'spot'
      ? [1180, 1560]
      : kind === 'danger'
        ? [880, 620, 880]
        : [780, 940];

    pattern.forEach((freq, idx) => {
      const t = now + idx * 0.085;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.075, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
      osc.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.075);
    });
  }

  /**
   * Short triumphant tactical chord sting.
   */
  playVictory() {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [261.63, 329.63, 392.0, 523.25];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.09;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'triangle';
      osc.frequency.setValueAtTime(freq, t);
      filter.type = 'lowpass';
      filter.frequency.value = 1800;

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.03);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.55);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.58);
    });
  }

  /**
   * Short somber tactical defeat chord sting.
   */
  playDefeat() {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [246.94, 220.0, 174.61, 130.81];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.13;
      const osc = ctx.createOscillator();
      const filter = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      filter.type = 'lowpass';
      filter.frequency.value = 720;

      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.08, t + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.55);

      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.58);
    });
  }

  /** @private */
  _playBurst(startTime, shots, interval, centerFreq) {
    const ctx = this.ctx;
    for (let i = 0; i < shots; i++) {
      const t = startTime + i * interval;
      if (this.noiseBuffer) {
        const n = ctx.createBufferSource();
        n.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(centerFreq, t);
        bp.Q.value = 1.2;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.14, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
        n.connect(bp);
        bp.connect(g);
        g.connect(this.masterGain);
        n.start(t);
        n.stop(t + 0.05);
      }

      const osc = ctx.createOscillator();
      const og = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(240, t);
      osc.frequency.exponentialRampToValueAtTime(75, t + 0.035);
      og.gain.setValueAtTime(0.07, t);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.038);
      osc.connect(og);
      og.connect(this.masterGain);
      osc.start(t);
      osc.stop(t + 0.04);
    }
  }

  /** @private */
  _playCannonBoom(startTime) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, startTime);
    osc.frequency.exponentialRampToValueAtTime(36, startTime + 0.28);
    og.gain.setValueAtTime(0.22, startTime);
    og.gain.exponentialRampToValueAtTime(0.001, startTime + 0.3);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + 0.32);

    if (this.noiseBuffer) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1400, startTime);
      lp.frequency.exponentialRampToValueAtTime(180, startTime + 0.25);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.2, startTime);
      ng.gain.exponentialRampToValueAtTime(0.001, startTime + 0.26);
      n.connect(lp);
      lp.connect(ng);
      ng.connect(this.masterGain);
      n.start(startTime);
      n.stop(startTime + 0.27);
    }
  }

  /** @private */
  _playMortarThump(startTime) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, startTime);
    osc.frequency.exponentialRampToValueAtTime(62, startTime + 0.24);
    gain.gain.setValueAtTime(0.18, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.26);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + 0.27);
  }

  /** @private */
  _playRocketWhoosh(startTime, dur, centerFreq) {
    const ctx = this.ctx;
    if (this.noiseBuffer) {
      const n = ctx.createBufferSource();
      n.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(centerFreq * 0.6, startTime);
      bp.frequency.exponentialRampToValueAtTime(centerFreq * 1.8, startTime + dur * 0.5);
      bp.frequency.exponentialRampToValueAtTime(centerFreq * 0.4, startTime + dur);
      bp.Q.value = 2.0;

      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.01, startTime);
      ng.gain.linearRampToValueAtTime(0.14, startTime + 0.04);
      ng.gain.exponentialRampToValueAtTime(0.001, startTime + dur);

      n.connect(bp);
      bp.connect(ng);
      ng.connect(this.masterGain);
      n.start(startTime);
      n.stop(startTime + dur + 0.02);
    }

    const osc = ctx.createOscillator();
    const og = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(220, startTime);
    osc.frequency.exponentialRampToValueAtTime(95, startTime + dur);
    og.gain.setValueAtTime(0.05, startTime);
    og.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
    osc.connect(og);
    og.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.02);
  }

  /** @private */
  _playMissileRoar(startTime, dur) {
    this._playRocketWhoosh(startTime, dur, 480);
    const ctx = this.ctx;
    const sub = ctx.createOscillator();
    const sg = ctx.createGain();
    sub.type = 'sawtooth';
    sub.frequency.setValueAtTime(110, startTime);
    sub.frequency.linearRampToValueAtTime(52, startTime + dur);
    sg.gain.setValueAtTime(0.12, startTime);
    sg.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
    sub.connect(sg);
    sg.connect(this.masterGain);
    sub.start(startTime);
    sub.stop(startTime + dur + 0.02);
  }

  /** @private */
  _playEmpZap(startTime) {
    const ctx = this.ctx;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1400, startTime);
    osc.frequency.exponentialRampToValueAtTime(160, startTime + 0.22);
    gain.gain.setValueAtTime(0.11, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.24);
    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(startTime);
    osc.stop(startTime + 0.25);
  }
}

export const soundEngine = new SoundEngine();

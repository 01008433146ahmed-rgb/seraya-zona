// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Multi-Layer Procedural Combat Audio Engine
// Pure Web Audio API (zero external audio files, zero oscillator leaks,
// instant clean Mute/Unmute across SFX / Cam / Ambience buses).
// ═══════════════════════════════════════════════════════════════════════

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.sfxBus = null;
    this.camBus = null;
    this.ambientBus = null;
    this.noiseBuffer = null;
    this.muted = false;

    // Active node registries for guaranteed leak-free teardown on menu/restart/skip
    this._sfxNodes = new Set();
    this._camNodes = new Set();
    this._ambientNodes = new Set();
    this._timers = new Set();
    this._ambientActive = false;
    this._ambientWeather = 'clear';
    this._rumbleTimer = null;
    this._unlockBound = false;
    this._bgSuspended = false;

    // Stage 3: Anti-clipping per-SFX cooldown (120 ms) preventing stacked audio distortion
    // during multi-enemy "КОНТАКТ!" reveals and rapid tracer/impact salvos
    this.sfxCooldownMs = 120;
    this._sfxCooldowns = new Map();

    this._bindFirstGestureUnlock();
  }

  /**
   * Anti-clipping gate: allows an identical SFX key at most once every `cooldownMs` (default 120 ms).
   * @param {string} key
   * @param {number} [cooldownMs]
   * @returns {boolean}
   */
  _allowSfx(key, cooldownMs = this.sfxCooldownMs) {
    const nowMs = typeof performance !== 'undefined' && typeof performance.now === 'function'
      ? performance.now()
      : Date.now();
    const lastMs = this._sfxCooldowns.get(key);
    if (lastMs !== undefined && nowMs - lastMs < cooldownMs) {
      return false;
    }
    this._sfxCooldowns.set(key, nowMs);
    return true;
  }

  /**
   * VK Play compliance: immediately suspend WebAudio context (radio hiss, engines, breathing,
   * ambient wind) when browser tab is hidden or window loses focus.
   */
  suspendForBackground() {
    this._bgSuspended = true;
    if (this.ctx && this.ctx.state === 'running') {
      try {
        this.ctx.suspend().catch(() => {});
      } catch {
        // ignore WebAudio state race
      }
    }
  }

  /**
   * Resume WebAudio context smoothly when tab/window regains focus (respecting mute flag).
   */
  resumeFromBackground() {
    this._bgSuspended = false;
    if (!this.muted && this.ctx && this.ctx.state === 'suspended') {
      try {
        this.ctx.resume().catch(() => {});
      } catch {
        // ignore WebAudio state race
      }
    }
  }

  /** @private */
  _bindFirstGestureUnlock() {
    if (typeof window === 'undefined' || this._unlockBound) return;
    this._unlockBound = true;
    const unlock = () => {
      if (this.ctx && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      } else if (!this.ctx && !this.muted) {
        this.init();
      }
      window.removeEventListener('pointerdown', unlock, true);
      window.removeEventListener('keydown', unlock, true);
    };
    window.addEventListener('pointerdown', unlock, { capture: true, passive: true });
    window.addEventListener('keydown', unlock, { capture: true, passive: true });
  }

  /**
   * Initialize or resume Web Audio context & 3-bus mixer. Safe to call repeatedly.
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
        this.masterGain.gain.value = this.muted ? 0 : 0.74;

        this.sfxBus = this.ctx.createGain();
        this.sfxBus.gain.value = 1.0;

        this.camBus = this.ctx.createGain();
        this.camBus.gain.value = 1.0;

        this.ambientBus = this.ctx.createGain();
        this.ambientBus.gain.value = 0.85;

        this.sfxBus.connect(this.masterGain);
        this.camBus.connect(this.masterGain);
        this.ambientBus.connect(this.masterGain);

        // Soft limiter prevents clipping during heavy MLRS/AOE salvos & detonations
        if (typeof this.ctx.createDynamicsCompressor === 'function') {
          const comp = this.ctx.createDynamicsCompressor();
          comp.threshold.value = -12;
          comp.knee.value = 18;
          comp.ratio.value = 6;
          comp.attack.value = 0.004;
          comp.release.value = 0.14;
          this.masterGain.connect(comp);
          comp.connect(this.ctx.destination);
        } else {
          this.masterGain.connect(this.ctx.destination);
        }

        this.noiseBuffer = this._createNoiseBuffer(2.0);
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

  /** @private Track a stoppable AudioScheduledSourceNode so zero nodes can ever leak. */
  _track(node, bucket = this._sfxNodes) {
    bucket.add(node);
    const prev = node.onended;
    node.onended = () => {
      bucket.delete(node);
      try { node.disconnect(); } catch {}
      if (typeof prev === 'function') prev();
    };
    return node;
  }

  /** @private Safely stop & clear a bucket of audio nodes. */
  _stopBucket(bucket) {
    for (const node of Array.from(bucket)) {
      bucket.delete(node);
      try { node.stop(0); } catch {}
      try { node.disconnect(); } catch {}
    }
  }

  /** @private Schedule timeout tracked for instant cleanup on menu/restart. */
  _schedule(fn, delayMs) {
    const id = setTimeout(() => {
      this._timers.delete(id);
      if (!this.muted) fn();
    }, delayMs);
    this._timers.add(id);
    return id;
  }

  /**
   * Instant clean Mute/Unmute across all buses without clipped tails.
   */
  setMuted(muted) {
    this.muted = Boolean(muted);
    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : 0.74, now, 0.015);
    }
    if (this.muted) {
      this.stopCamAudio();
    } else if (this._ambientActive && this._ambientNodes.size === 0) {
      this._spawnAmbientLayers(this._ambientWeather);
    }
  }

  isMuted() {
    return this.muted;
  }

  toggleMute() {
    this.setMuted(!this.muted);
    return this.muted;
  }

  /**
   * Immediately cut active FPV/Cutaway camera audio (e.g. on Space/Click skip or menu exit).
   */
  stopCamAudio() {
    if (this.camBus && this.ctx) {
      const now = this.ctx.currentTime;
      this.camBus.gain.cancelScheduledValues(now);
      this.camBus.gain.setValueAtTime(this.camBus.gain.value, now);
      this.camBus.gain.linearRampToValueAtTime(0.0001, now + 0.018);
    }
    this._stopBucket(this._camNodes);
    if (this.camBus && this.ctx) {
      const now = this.ctx.currentTime;
      this.camBus.gain.setValueAtTime(1.0, now + 0.022);
    }
  }

  /**
   * Stop frontline ambient bed & horizon rumble timer cleanly (zero leaks!).
   */
  stopAmbient() {
    this._ambientActive = false;
    if (this._rumbleTimer) {
      clearTimeout(this._rumbleTimer);
      this._rumbleTimer = null;
    }
    this._stopBucket(this._ambientNodes);
  }

  /**
   * Hard cleanup of ALL transient SFX, camera audio, timers, and ambient layers on menu exit / restart.
   */
  stopAll() {
    for (const id of this._timers) clearTimeout(id);
    this._timers.clear();
    this._sfxCooldowns.clear();
    this.stopCamAudio();
    this._stopBucket(this._sfxNodes);
    this.stopAmbient();
  }

  /**
   * Diagnostic count of live scheduled audio nodes (used in Stage 5 leak stress tests).
   */
  getActiveNodeCount() {
    return this._sfxNodes.size + this._camNodes.size + this._ambientNodes.size;
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 1. FRONTLINE AMBIENCE (Wind, Distant Horizon Artillery, HQ Generator)
  // ═══════════════════════════════════════════════════════════════════════

  startAmbient(weather = 'clear') {
    this._ambientWeather = weather || 'clear';
    if (this._ambientActive && this._ambientNodes.size > 0) return;
    this._ambientActive = true;
    if (this.muted) return;
    this._spawnAmbientLayers(this._ambientWeather);
  }

  /** @private */
  _spawnAmbientLayers(weather) {
    const ctx = this._ensureReady();
    if (!ctx || !this.ambientBus || !this.noiseBuffer) return;
    this._stopBucket(this._ambientNodes);
    if (this._rumbleTimer) {
      clearTimeout(this._rumbleTimer);
      this._rumbleTimer = null;
    }

    const now = ctx.currentTime;
    const isWindy = weather === 'fog_wind' || weather === 'winter_frost' || weather === 'mud_thaw';

    // Layer A: Subtle frontline steppe/urban wind bed (LFO-swept bandpass noise)
    const windSrc = this._track(ctx.createBufferSource(), this._ambientNodes);
    windSrc.buffer = this.noiseBuffer;
    windSrc.loop = true;

    const windBp = ctx.createBiquadFilter();
    windBp.type = 'bandpass';
    windBp.frequency.value = isWindy ? 440 : 280;
    windBp.Q.value = 1.6;

    const windLfo = this._track(ctx.createOscillator(), this._ambientNodes);
    const windLfoG = ctx.createGain();
    windLfo.type = 'sine';
    windLfo.frequency.value = isWindy ? 0.24 : 0.13;
    windLfoG.gain.value = isWindy ? 140 : 75;
    windLfo.connect(windLfoG);
    windLfoG.connect(windBp.frequency);

    const windGain = ctx.createGain();
    windGain.gain.setValueAtTime(0.0001, now);
    windGain.gain.linearRampToValueAtTime(isWindy ? 0.022 : 0.013, now + 0.9);

    windSrc.connect(windBp);
    windBp.connect(windGain);
    windGain.connect(this.ambientBus);
    windLfo.start(now);
    windSrc.start(now);

    // Layer B: Steady quiet HQ field diesel-generator hum (52 Hz + 104 Hz soft filtered drone)
    const genOsc = this._track(ctx.createOscillator(), this._ambientNodes);
    const genHarm = this._track(ctx.createOscillator(), this._ambientNodes);
    const genLp = ctx.createBiquadFilter();
    const genGain = ctx.createGain();
    genOsc.type = 'triangle';
    genOsc.frequency.value = 52;
    genHarm.type = 'sine';
    genHarm.frequency.value = 104;
    genLp.type = 'lowpass';
    genLp.frequency.value = 155;
    genGain.gain.setValueAtTime(0.0001, now);
    genGain.gain.linearRampToValueAtTime(0.012, now + 1.1);

    genOsc.connect(genLp);
    genHarm.connect(genLp);
    genLp.connect(genGain);
    genGain.connect(this.ambientBus);
    genOsc.start(now);
    genHarm.start(now);

    // Layer B2: Gentle river water lap & periodic radio static crackle
    const waterSrc = this._track(ctx.createBufferSource(), this._ambientNodes);
    waterSrc.buffer = this.noiseBuffer;
    waterSrc.loop = true;
    const waterBp = ctx.createBiquadFilter();
    waterBp.type = 'bandpass';
    waterBp.frequency.value = 620;
    waterBp.Q.value = 2.4;
    const waterLfo = this._track(ctx.createOscillator(), this._ambientNodes);
    const waterLfoG = ctx.createGain();
    waterLfo.type = 'sine';
    waterLfo.frequency.value = 0.34;
    waterLfoG.gain.value = 180;
    waterLfo.connect(waterLfoG);
    waterLfoG.connect(waterBp.frequency);
    const waterGain = ctx.createGain();
    waterGain.gain.setValueAtTime(0.0001, now);
    waterGain.gain.linearRampToValueAtTime(0.009, now + 1.2);
    waterSrc.connect(waterBp);
    waterBp.connect(waterGain);
    waterGain.connect(this.ambientBus);
    waterLfo.start(now);
    waterSrc.start(now);

    // Layer C: Occasional distant artillery rumble on the horizon (every 10-18s)
    const scheduleRumble = () => {
      if (!this._ambientActive) return;
      const nextMs = 9500 + Math.random() * 8500;
      this._rumbleTimer = setTimeout(() => {
        this._rumbleTimer = null;
        if (!this._ambientActive) return;
        if (!this.muted) this._playDistantHorizonRumble();
        scheduleRumble();
      }, nextMs);
    };
    scheduleRumble();
  }

  /** @private */
  _playDistantHorizonRumble() {
    const ctx = this._ensureReady();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const dur = 1.15;

    const n = this._track(ctx.createBufferSource(), this._ambientNodes);
    n.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(145, now);
    lp.frequency.exponentialRampToValueAtTime(55, now + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.032, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.0005, now + dur);

    n.connect(lp);
    lp.connect(g);
    g.connect(this.ambientBus);
    n.start(now);
    n.stop(now + dur + 0.04);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 2. FPV STRIKE CAM & CRUISE MISSILE AUDIO (Dive Whine, EW Crackle, Cut)
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Escalating brushless FPV quadcopter dive whine + EW RF crackle + analog static impact cut.
   */
  playFpvDive({ isFiber = false, inEwZone = false, jammed = false, durationSec = 1.65 } = {}) {
    const ctx = this._ensureReady();
    if (!ctx) return;

    this.stopCamAudio();
    const now = ctx.currentTime;
    const dur = Math.max(0.55, Math.min(2.6, durationSec));
    const cutTime = jammed ? dur * 0.56 : dur * 0.86;

    // Twin detuned high-RPM brushless motor whine escalating in pitch during dive
    const baseStart = isFiber ? 520 : 410;
    const baseEnd = isFiber ? 1680 : 1420;

    for (const detune of [-14, 17]) {
      const osc = this._track(ctx.createOscillator(), this._camNodes);
      const bp = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = isFiber ? 'triangle' : 'sawtooth';
      osc.detune.value = detune;
      osc.frequency.setValueAtTime(baseStart, now);
      osc.frequency.exponentialRampToValueAtTime(baseStart * 1.32, now + cutTime * 0.5);
      osc.frequency.exponentialRampToValueAtTime(baseEnd, now + cutTime);

      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(baseStart * 2.0, now);
      bp.frequency.exponentialRampToValueAtTime(baseEnd * 1.45, now + cutTime);
      bp.Q.value = isFiber ? 3.4 : 2.2;

      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(isFiber ? 0.055 : 0.068, now + 0.08);
      g.gain.linearRampToValueAtTime(isFiber ? 0.085 : 0.098, now + cutTime - 0.03);
      g.gain.setValueAtTime(0.0001, now + cutTime);

      osc.connect(bp);
      bp.connect(g);
      g.connect(this.camBus);
      osc.start(now);
      osc.stop(now + cutTime + 0.02);
    }

    // Propeller buzz LFO grit
    const lfo = this._track(ctx.createOscillator(), this._camNodes);
    const lfoG = ctx.createGain();
    lfo.type = 'square';
    lfo.frequency.setValueAtTime(32, now);
    lfo.frequency.linearRampToValueAtTime(64, now + cutTime);
    lfoG.gain.value = 0.016;
    lfo.connect(lfoG);
    lfoG.connect(this.camBus);
    lfo.start(now);
    lfo.stop(now + cutTime + 0.01);

    // EW dome radio static crackle bursts during signal sag (non-fiber only!)
    if ((inEwZone || jammed) && !isFiber && this.noiseBuffer) {
      const bursts = jammed ? 5 : 3;
      for (let i = 0; i < bursts; i++) {
        const bt = now + 0.14 + i * (cutTime / (bursts + 0.8));
        const n = this._track(ctx.createBufferSource(), this._camNodes);
        n.buffer = this.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.setValueAtTime(2200 + i * 320, bt);
        hp.Q.value = 2.6;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.075, bt);
        ng.gain.exponentialRampToValueAtTime(0.001, bt + 0.085);
        n.connect(hp);
        hp.connect(ng);
        ng.connect(this.camBus);
        n.start(bt);
        n.stop(bt + 0.095);
      }
    }

    // Hard analog white-noise cut right on detonation / loss of carrier!
    if (this.noiseBuffer) {
      const cutN = this._track(ctx.createBufferSource(), this._camNodes);
      cutN.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 1400;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.11, now + cutTime);
      cg.gain.setValueAtTime(0.085, now + cutTime + 0.11);
      cg.gain.exponentialRampToValueAtTime(0.001, now + cutTime + 0.17);
      cutN.connect(hp);
      hp.connect(cg);
      cg.connect(this.camBus);
      cutN.start(now + cutTime);
      cutN.stop(now + cutTime + 0.18);
    }
  }

  /**
   * Cruise missile turbojet scream & sharp analog cut at terminal dive.
   */
  playCruiseWhistle(durationSec = 0.65) {
    const ctx = this._ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = Math.max(0.35, durationSec);

    const osc = this._track(ctx.createOscillator(), this._camNodes);
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1420, now);
    osc.frequency.exponentialRampToValueAtTime(380, now + dur);
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.075, now + 0.06);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);

    const bp = ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(1500, now);
    bp.frequency.exponentialRampToValueAtTime(480, now + dur);
    bp.Q.value = 3.0;

    osc.connect(bp);
    bp.connect(g);
    g.connect(this.camBus);
    osc.start(now);
    osc.stop(now + dur + 0.02);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 3. 2.5D ARMOR & STRONGPOINT IMPACT CUTAWAY FOLEY
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Multi-layered physical armor/dugout destruction foley synced to ImpactCutaway report:
   * - Shaped-charge HEAT snap
   * - Metallic armor clang & flying ERA brick clatter
   * - Tearing steel tracks & bouncing road wheel (flank)
   * - Muffled internal engine/ammo cook-off blast (rear / killed)
   * - Brick/timber rubble cascade & snapped antenna twang (strongpoint)
   */
  playImpactBreach(report) {
    const ctx = this._ensureReady();
    if (!ctx || !report) return;

    const now = ctx.currentTime;
    const isVeh = report.archetype === 'vehicle';
    const sec = report.sectorIdx ?? 0;

    // Layer 1: Crisp supersonic shaped-charge / penetration snap ("хлесткий кумулятивный хлопок")
    if (this.noiseBuffer) {
      const snap = this._track(ctx.createBufferSource(), this._camNodes);
      snap.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400, now);
      bp.frequency.exponentialRampToValueAtTime(420, now + 0.07);
      bp.Q.value = 1.4;
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.32, now);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.085);
      snap.connect(bp);
      bp.connect(sg);
      sg.connect(this.camBus);
      snap.start(now);
      snap.stop(now + 0.095);
    }

    if (isVeh) {
      // Layer 2: Resonant metallic armor plate ring + ERA brick clatter
      const partials = sec === 2 ? [760, 1480, 2320] : [580, 1140, 1940, 2760];
      partials.forEach((freq, idx) => {
        const osc = this._track(ctx.createOscillator(), this._camNodes);
        const g = ctx.createGain();
        osc.type = idx % 2 === 0 ? 'triangle' : 'square';
        osc.frequency.setValueAtTime(freq, now + 0.01);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.86, now + 0.24 + idx * 0.04);
        g.gain.setValueAtTime(0.055 / (idx + 1), now + 0.01);
        g.gain.exponentialRampToValueAtTime(0.0005, now + 0.26 + idx * 0.04);
        osc.connect(g);
        g.connect(this.camBus);
        osc.start(now + 0.01);
        osc.stop(now + 0.32 + idx * 0.04);
      });

      // Layer 3a: Tearing steel track screech & bouncing road-wheel clang (flank / tracks)
      if (sec === 1) {
        const scr = this._track(ctx.createOscillator(), this._camNodes);
        const sbp = ctx.createBiquadFilter();
        const sg = ctx.createGain();
        scr.type = 'sawtooth';
        scr.frequency.setValueAtTime(340, now + 0.04);
        scr.frequency.linearRampToValueAtTime(165, now + 0.34);
        sbp.type = 'bandpass';
        sbp.frequency.setValueAtTime(1450, now + 0.04);
        sbp.Q.value = 4.2;
        sg.gain.setValueAtTime(0.09, now + 0.04);
        sg.gain.exponentialRampToValueAtTime(0.001, now + 0.36);
        scr.connect(sbp);
        sbp.connect(sg);
        sg.connect(this.camBus);
        scr.start(now + 0.04);
        scr.stop(now + 0.38);
      }

      // Layer 3b: Muffled internal MTO / ammo rack blast & cook-off hiss (rear or kill!)
      if (sec === 3 || report.killed) {
        const t2 = now + (report.killed ? 0.14 : 0.04);
        const sub = this._track(ctx.createOscillator(), this._camNodes);
        const subG = ctx.createGain();
        sub.type = 'sine';
        sub.frequency.setValueAtTime(report.killed ? 98 : 82, t2);
        sub.frequency.exponentialRampToValueAtTime(22, t2 + 0.56);
        subG.gain.setValueAtTime(report.killed ? 0.34 : 0.22, t2);
        subG.gain.exponentialRampToValueAtTime(0.001, t2 + 0.6);
        sub.connect(subG);
        subG.connect(this.camBus);
        sub.start(t2);
        sub.stop(t2 + 0.62);

        if (report.killed && this.noiseBuffer) {
          // Ammo cook-off jet flame roar
          const jet = this._track(ctx.createBufferSource(), this._camNodes);
          jet.buffer = this.noiseBuffer;
          const jbp = ctx.createBiquadFilter();
          jbp.type = 'bandpass';
          jbp.frequency.setValueAtTime(620, t2);
          jbp.frequency.exponentialRampToValueAtTime(180, t2 + 0.72);
          jbp.Q.value = 1.1;
          const jg = ctx.createGain();
          jg.gain.setValueAtTime(0.24, t2);
          jg.gain.exponentialRampToValueAtTime(0.001, t2 + 0.75);
          jet.connect(jbp);
          jbp.connect(jg);
          jg.connect(this.camBus);
          jet.start(t2);
          jet.stop(t2 + 0.78);
        }
      }
    } else {
      // Strongpoint / Dugout foley: cascading brick/earth crumble + snapped antenna wire twang
      if (this.noiseBuffer) {
        for (let k = 0; k < 6; k++) {
          const ct = now + 0.04 + k * 0.062;
          const cr = this._track(ctx.createBufferSource(), this._camNodes);
          cr.buffer = this.noiseBuffer;
          const cbp = ctx.createBiquadFilter();
          cbp.type = 'bandpass';
          cbp.frequency.value = 780 + k * 210;
          cbp.Q.value = 2.4;
          const cg = ctx.createGain();
          cg.gain.setValueAtTime(0.095 * (1 - k * 0.11), ct);
          cg.gain.exponentialRampToValueAtTime(0.001, ct + 0.075);
          cr.connect(cbp);
          cbp.connect(cg);
          cg.connect(this.camBus);
          cr.start(ct);
          cr.stop(ct + 0.085);
        }
      }
      if (sec === 1) {
        // Snapped steel antenna mast twang
        const tw = this._track(ctx.createOscillator(), this._camNodes);
        const twg = ctx.createGain();
        tw.type = 'sawtooth';
        tw.frequency.setValueAtTime(420, now + 0.05);
        tw.frequency.exponentialRampToValueAtTime(115, now + 0.36);
        twg.gain.setValueAtTime(0.075, now + 0.05);
        twg.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
        tw.connect(twg);
        twg.connect(this.camBus);
        tw.start(now + 0.05);
        tw.stop(now + 0.4);
      }
    }
  }

  /**
   * Collapsing building concrete rumble or bridge demolition blast & splash.
   */
  playStructureCollapse(isBridge = false) {
    const ctx = this._ensureReady();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const dur = isBridge ? 0.92 : 0.78;

    const n = this._track(ctx.createBufferSource(), this._sfxNodes);
    n.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(isBridge ? 950 : 620, now);
    lp.frequency.exponentialRampToValueAtTime(95, now + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.22, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    n.connect(lp);
    lp.connect(g);
    g.connect(this.sfxBus);
    n.start(now);
    n.stop(now + dur + 0.03);

    // Cascading concrete rubble impacts
    for (let i = 0; i < 5; i++) {
      const t = now + 0.08 + i * 0.11;
      const r = this._track(ctx.createBufferSource(), this._sfxNodes);
      r.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = isBridge ? 1150 - i * 140 : 650 + i * 180;
      bp.Q.value = 1.8;
      const rg = ctx.createGain();
      rg.gain.setValueAtTime(0.085, t);
      rg.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
      r.connect(bp);
      bp.connect(rg);
      rg.connect(this.sfxBus);
      r.start(t);
      r.stop(t + 0.1);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 4. UI, RADIO PTT, WEAPONS & EXPLOSIONS (All Routed Through sfxBus)
  // ═══════════════════════════════════════════════════════════════════════

  playUiClick() {
    if (!this._allowSfx('ui_click')) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;

    const now = ctx.currentTime;
    const osc = this._track(ctx.createOscillator(), this._sfxNodes);
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(980, now);
    osc.frequency.exponentialRampToValueAtTime(520, now + 0.038);

    gain.gain.setValueAtTime(0.075, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + 0.042);

    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  /**
   * Authentic short tactical PTT tangent click on important Advisor / HQ calls.
   */
  /**
   * Phase 5: Live Commander Radio Voice Callout with authentic PTT squelch burst
   * + Russian/English Web Speech API voice filter (100% offline, graceful fallback).
   */
  playRadioCallout(phraseText, lang = 'ru', volume = 0.88) {
    if (this.muted || !phraseText) return;
    // 1. Authentic PTT squelch open click + radio bandpass static burst
    this.playAdvisorPtt();
    const ctx = this._ensureReady();
    if (ctx && this.sfxBus && this.noiseBuffer) {
      const now = ctx.currentTime;
      const sq = this._track(ctx.createBufferSource(), this._sfxNodes);
      sq.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1550;
      bp.Q.value = 2.6;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.045 * Math.max(0.1, volume), now + 0.04);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
      sq.connect(bp);
      bp.connect(g);
      g.connect(this.sfxBus);
      sq.start(now);
      sq.stop(now + 0.26);
    }
    // 2. Native browser speech synthesis (zero external audio files, zero network calls!)
    try {
      if (typeof window !== 'undefined' && window.speechSynthesis && typeof SpeechSynthesisUtterance !== 'undefined') {
        window.speechSynthesis.cancel();
        const utt = new SpeechSynthesisUtterance(String(phraseText));
        utt.lang = lang === 'en' ? 'en-US' : 'ru-RU';
        utt.rate = 1.12;
        utt.pitch = 0.90;
        utt.volume = Math.max(0, Math.min(1, volume));
        const voices = window.speechSynthesis.getVoices?.() || [];
        const match = voices.find((v) => (v.lang || '').toLowerCase().startsWith(lang === 'en' ? 'en' : 'ru'));
        if (match) utt.voice = match;
        window.speechSynthesis.speak(utt);
      }
    } catch (_) {
      // Headless or speech-restricted WebView -> procedural radio squelch & visual ticker still work!
    }
  }

  playAdvisorPtt() {
    const ctx = this._ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Mechanical PTT micro-switch click
    const clk = this._track(ctx.createOscillator(), this._sfxNodes);
    const cg = ctx.createGain();
    clk.type = 'square';
    clk.frequency.setValueAtTime(1920, now);
    clk.frequency.exponentialRampToValueAtTime(640, now + 0.016);
    cg.gain.setValueAtTime(0.06, now);
    cg.gain.exponentialRampToValueAtTime(0.001, now + 0.018);
    clk.connect(cg);
    cg.connect(this.sfxBus);
    clk.start(now);
    clk.stop(now + 0.02);

    // Subtle 45ms filtered radio squelch tail
    if (this.noiseBuffer) {
      const n = this._track(ctx.createBufferSource(), this._sfxNodes);
      n.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2250;
      bp.Q.value = 3.8;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.045, now + 0.012);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(this.sfxBus);
      n.start(now + 0.012);
      n.stop(now + 0.06);
    }
  }

  playRadioClick() {
    if (!this._allowSfx('radio_click')) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;

    const now = ctx.currentTime;

    if (this.noiseBuffer) {
      const noise = this._track(ctx.createBufferSource(), this._sfxNodes);
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2100, now);
      bp.Q.value = 3.2;

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.085, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.075);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(this.sfxBus);
      noise.start(now);
      noise.stop(now + 0.08);
    }

    const osc = this._track(ctx.createOscillator(), this._sfxNodes);
    const oGain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(1680, now);
    osc.frequency.exponentialRampToValueAtTime(1120, now + 0.05);
    oGain.gain.setValueAtTime(0.05, now);
    oGain.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
    osc.connect(oGain);
    oGain.connect(this.sfxBus);
    osc.start(now);
    osc.stop(now + 0.06);
  }

  playEwHum() {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;
    const osc1 = this._track(ctx.createOscillator(), this._sfxNodes);
    const osc2 = this._track(ctx.createOscillator(), this._sfxNodes);
    const lfo = this._track(ctx.createOscillator(), this._sfxNodes);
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
    gain.connect(this.sfxBus);

    lfo.start(now);
    osc1.start(now);
    osc2.start(now);
    lfo.stop(now + 0.46);
    osc1.stop(now + 0.46);
    osc2.stop(now + 0.46);
  }

  playDrone(isFiber = false) {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;
    const dur = isFiber ? 0.34 : 0.38;

    const osc = this._track(ctx.createOscillator(), this._sfxNodes);
    const mod = this._track(ctx.createOscillator(), this._sfxNodes);
    const modGain = ctx.createGain();
    const bp = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = isFiber ? 'triangle' : 'sawtooth';
    const baseFreq = isFiber ? 480 : 350;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.52, now + dur * 0.65);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.15, now + dur);

    mod.type = 'sine';
    mod.frequency.value = isFiber ? 36 : 26;
    modGain.gain.value = isFiber ? 20 : 32;
    mod.connect(modGain);
    modGain.connect(osc.frequency);

    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isFiber ? 1200 : 900, now);
    bp.Q.value = isFiber ? 3.5 : 1.8;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isFiber ? 0.075 : 0.09, now + 0.04);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(bp);
    bp.connect(gain);
    gain.connect(this.sfxBus);

    mod.start(now);
    osc.start(now);
    mod.stop(now + dur + 0.02);
    osc.stop(now + dur + 0.02);
  }

  playShot(warhead, spriteType = '') {
    if (!this._allowSfx(`shot:${warhead || 'std'}:${spriteType || 'gen'}`)) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;

    const now = ctx.currentTime;

    if (spriteType === 'fpv_fiber') {
      this.playDrone(true);
      return;
    }
    if (spriteType === 'fpv' || spriteType === 'bmb' || spriteType === 'aid') {
      this.playDrone(false);
      return;
    }

    if (spriteType === 'bal' || spriteType === 'crm' || spriteType === 'sbm') {
      this._playMissileRoar(now, spriteType === 'bal' ? 0.65 : 0.5);
      if (spriteType === 'crm') this.playCruiseWhistle(0.55);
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
        // 5-tube roaring MLRS ripple salvo ("залповый рёв пакета РСЗО")
        for (let i = 0; i < 5; i++) {
          this._playRocketWhoosh(now + i * 0.062, 0.28, 490 + i * 52);
        }
      } else {
        // Hollow mortar tube exit + descending whistle before detonation!
        this._playMortarThumpAndWhistle(now);
      }
      return;
    }

    if (warhead === 'kinetic') {
      if (spriteType === 'tnk') {
        this._playCannonBoom(now);
      } else if (spriteType === 'apc') {
        // Crisp 30mm 2A72 autocannon 3-round dry rhythmic bark
        this._playAutocannon30mm(now);
      } else {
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

    const count = spriteType === 'tec' || spriteType === 'ass' ? 4 : 3;
    this._playBurst(now, count, 0.052, 1420);
  }

  playExplosion(scale = 1) {
    if (!this._allowSfx('explosion')) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;

    const s = Math.max(0.45, Math.min(2.2, Number(scale) || 1));
    const now = ctx.currentTime;
    const dur = 0.28 + s * 0.22;

    const sub = this._track(ctx.createOscillator(), this._sfxNodes);
    const subGain = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(118 / Math.sqrt(s), now);
    sub.frequency.exponentialRampToValueAtTime(28, now + dur * 0.85);
    subGain.gain.setValueAtTime(Math.min(0.32, 0.2 * s), now);
    subGain.gain.exponentialRampToValueAtTime(0.001, now + dur * 0.9);
    sub.connect(subGain);
    subGain.connect(this.sfxBus);
    sub.start(now);
    sub.stop(now + dur);

    if (this.noiseBuffer) {
      const noise = this._track(ctx.createBufferSource(), this._sfxNodes);
      noise.buffer = this.noiseBuffer;

      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1800 * Math.min(1.4, s), now);
      lp.frequency.exponentialRampToValueAtTime(110, now + dur);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(Math.min(0.34, 0.21 * s), now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + dur);

      noise.connect(lp);
      lp.connect(nGain);
      nGain.connect(this.sfxBus);
      noise.start(now);
      noise.stop(now + dur + 0.02);
    }
  }

  playSupply() {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;
    const freqs = [320, 480, 720];
    freqs.forEach((f, idx) => {
      const t = now + idx * 0.055;
      const osc = this._track(ctx.createOscillator(), this._sfxNodes);
      const gain = ctx.createGain();
      osc.type = idx === 2 ? 'triangle' : 'square';
      osc.frequency.setValueAtTime(f, t);
      osc.frequency.exponentialRampToValueAtTime(f * 0.65, t + 0.045);

      gain.gain.setValueAtTime(idx === 2 ? 0.08 : 0.055, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.05);

      osc.connect(gain);
      gain.connect(this.sfxBus);
      osc.start(t);
      osc.stop(t + 0.055);
    });
  }

  playAlert(kind = 'warn') {
    if (!this._allowSfx(`alert:${kind || 'warn'}`)) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;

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
      const osc = this._track(ctx.createOscillator(), this._sfxNodes);
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.075, t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.07);
      osc.connect(gain);
      gain.connect(this.sfxBus);
      osc.start(t);
      osc.stop(t + 0.075);
    });
  }

  playVictory() {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [261.63, 329.63, 392.0, 523.25];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.09;
      const osc = this._track(ctx.createOscillator(), this._sfxNodes);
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
      gain.connect(this.sfxBus);
      osc.start(t);
      osc.stop(t + 0.58);
    });
  }

  playDefeat() {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;
    const notes = [246.94, 220.0, 174.61, 130.81];
    notes.forEach((freq, idx) => {
      const t = now + idx * 0.13;
      const osc = this._track(ctx.createOscillator(), this._sfxNodes);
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
      gain.connect(this.sfxBus);
      osc.start(t);
      osc.stop(t + 0.58);
    });
  }

  /** @private 30mm 2A72 APC autocannon dry mechanical 3-round bark */
  _playAutocannon30mm(startTime) {
    const ctx = this.ctx;
    for (let i = 0; i < 3; i++) {
      const t = startTime + i * 0.095;
      const osc = this._track(ctx.createOscillator(), this._sfxNodes);
      const og = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(290, t);
      osc.frequency.exponentialRampToValueAtTime(58, t + 0.065);
      og.gain.setValueAtTime(0.16, t);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.072);
      osc.connect(og);
      og.connect(this.sfxBus);
      osc.start(t);
      osc.stop(t + 0.078);

      if (this.noiseBuffer) {
        const n = this._track(ctx.createBufferSource(), this._sfxNodes);
        n.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(920, t);
        bp.Q.value = 1.4;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.18, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
        n.connect(bp);
        bp.connect(ng);
        ng.connect(this.sfxBus);
        n.start(t);
        n.stop(t + 0.06);
      }
    }
  }

  /** @private */
  _playBurst(startTime, shots, interval, centerFreq) {
    const ctx = this.ctx;
    for (let i = 0; i < shots; i++) {
      const t = startTime + i * interval;
      if (this.noiseBuffer) {
        const n = this._track(ctx.createBufferSource(), this._sfxNodes);
        n.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(centerFreq, t);
        bp.Q.value = 1.25;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.14, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.042);
        n.connect(bp);
        bp.connect(g);
        g.connect(this.sfxBus);
        n.start(t);
        n.stop(t + 0.048);
      }

      const osc = this._track(ctx.createOscillator(), this._sfxNodes);
      const og = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(240, t);
      osc.frequency.exponentialRampToValueAtTime(75, t + 0.032);
      og.gain.setValueAtTime(0.065, t);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.036);
      osc.connect(og);
      og.connect(this.sfxBus);
      osc.start(t);
      osc.stop(t + 0.04);
    }
  }

  /** @private */
  _playCannonBoom(startTime) {
    const ctx = this.ctx;
    const osc = this._track(ctx.createOscillator(), this._sfxNodes);
    const og = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(160, startTime);
    osc.frequency.exponentialRampToValueAtTime(34, startTime + 0.28);
    og.gain.setValueAtTime(0.24, startTime);
    og.gain.exponentialRampToValueAtTime(0.001, startTime + 0.3);
    osc.connect(og);
    og.connect(this.sfxBus);
    osc.start(startTime);
    osc.stop(startTime + 0.32);

    if (this.noiseBuffer) {
      const n = this._track(ctx.createBufferSource(), this._sfxNodes);
      n.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(1450, startTime);
      lp.frequency.exponentialRampToValueAtTime(175, startTime + 0.26);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.21, startTime);
      ng.gain.exponentialRampToValueAtTime(0.001, startTime + 0.27);
      n.connect(lp);
      lp.connect(ng);
      ng.connect(this.sfxBus);
      n.start(startTime);
      n.stop(startTime + 0.28);
    }
  }

  /** @private Mortar tube hollow thump + realistic incoming shell whistle before impact */
  _playMortarThumpAndWhistle(startTime) {
    const ctx = this.ctx;
    const osc = this._track(ctx.createOscillator(), this._sfxNodes);
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(235, startTime);
    osc.frequency.exponentialRampToValueAtTime(60, startTime + 0.22);
    gain.gain.setValueAtTime(0.19, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.24);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(startTime);
    osc.stop(startTime + 0.25);

    // Descending mortar shell whistle before blast ("свист мины перед разрывом")
    const wt = startTime + 0.2;
    const wh = this._track(ctx.createOscillator(), this._sfxNodes);
    const wg = ctx.createGain();
    wh.type = 'sine';
    wh.frequency.setValueAtTime(1240, wt);
    wh.frequency.exponentialRampToValueAtTime(440, wt + 0.36);
    wg.gain.setValueAtTime(0.001, wt);
    wg.gain.linearRampToValueAtTime(0.048, wt + 0.08);
    wg.gain.exponentialRampToValueAtTime(0.001, wt + 0.37);
    wh.connect(wg);
    wg.connect(this.sfxBus);
    wh.start(wt);
    wh.stop(wt + 0.38);
  }

  /** @private */
  _playRocketWhoosh(startTime, dur, centerFreq) {
    const ctx = this.ctx;
    if (this.noiseBuffer) {
      const n = this._track(ctx.createBufferSource(), this._sfxNodes);
      n.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(centerFreq * 0.6, startTime);
      bp.frequency.exponentialRampToValueAtTime(centerFreq * 1.85, startTime + dur * 0.5);
      bp.frequency.exponentialRampToValueAtTime(centerFreq * 0.4, startTime + dur);
      bp.Q.value = 2.0;

      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.01, startTime);
      ng.gain.linearRampToValueAtTime(0.15, startTime + 0.04);
      ng.gain.exponentialRampToValueAtTime(0.001, startTime + dur);

      n.connect(bp);
      bp.connect(ng);
      ng.connect(this.sfxBus);
      n.start(startTime);
      n.stop(startTime + dur + 0.02);
    }

    const osc = this._track(ctx.createOscillator(), this._sfxNodes);
    const og = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(230, startTime);
    osc.frequency.exponentialRampToValueAtTime(92, startTime + dur);
    og.gain.setValueAtTime(0.055, startTime);
    og.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
    osc.connect(og);
    og.connect(this.sfxBus);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.02);
  }

  /** @private */
  _playMissileRoar(startTime, dur) {
    this._playRocketWhoosh(startTime, dur, 480);
    const ctx = this.ctx;
    const sub = this._track(ctx.createOscillator(), this._sfxNodes);
    const sg = ctx.createGain();
    sub.type = 'sawtooth';
    sub.frequency.setValueAtTime(110, startTime);
    sub.frequency.linearRampToValueAtTime(50, startTime + dur);
    sg.gain.setValueAtTime(0.13, startTime);
    sg.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
    sub.connect(sg);
    sg.connect(this.sfxBus);
    sub.start(startTime);
    sub.stop(startTime + dur + 0.02);
  }

  /** @private */
  _playEmpZap(startTime) {
    const ctx = this.ctx;
    const osc = this._track(ctx.createOscillator(), this._sfxNodes);
    const gain = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(1400, startTime);
    osc.frequency.exponentialRampToValueAtTime(160, startTime + 0.22);
    gain.gain.setValueAtTime(0.11, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.24);
    osc.connect(gain);
    gain.connect(this.sfxBus);
    osc.start(startTime);
    osc.stop(startTime + 0.25);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 5. STORY-MOVE REPORTAGE FOLEY (Boot Gravel, Heavy Breath, Ricochet, Breach, Crowbar)
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Synchronized close-mic war-correspondent sprint foley:
   * broken glass & rubble crunching under boots, heavy tactical breathing, and rifle sling clinks.
   */
  playSquadSprintFoley(durationSec = 1.65) {
    const ctx = this._ensureReady();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const dur = Math.max(0.6, Math.min(2.4, durationSec));
    const steps = Math.max(3, Math.floor(dur / 0.195));

    for (let i = 0; i < steps; i++) {
      const st = now + 0.03 + i * 0.19;
      // Boot crunch on broken glass & gravel
      const cr = this._track(ctx.createBufferSource(), this._camNodes);
      cr.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1750 + (i % 3) * 380;
      bp.Q.value = 1.9;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.058, st);
      cg.gain.exponentialRampToValueAtTime(0.001, st + 0.068);
      cr.connect(bp);
      bp.connect(cg);
      cg.connect(this.camBus);
      cr.start(st);
      cr.stop(st + 0.078);

      // Subtle metallic sling/kit rattle every second stride
      if (i % 2 === 1) {
        const cl = this._track(ctx.createOscillator(), this._camNodes);
        const clg = ctx.createGain();
        cl.type = 'triangle';
        cl.frequency.setValueAtTime(2480 + (i % 2) * 310, st + 0.02);
        cl.frequency.exponentialRampToValueAtTime(1180, st + 0.055);
        clg.gain.setValueAtTime(0.018, st + 0.02);
        clg.gain.exponentialRampToValueAtTime(0.0005, st + 0.06);
        cl.connect(clg);
        clg.connect(this.camBus);
        cl.start(st + 0.02);
        cl.stop(st + 0.065);
      }
    }

    // Two muffled close-mic runner breath exhales
    for (let b = 0; b < 2; b++) {
      const bt = now + 0.16 + b * 0.62;
      if (bt + 0.22 > now + dur) break;
      const br = this._track(ctx.createBufferSource(), this._camNodes);
      br.buffer = this.noiseBuffer;
      const bbp = ctx.createBiquadFilter();
      bbp.type = 'bandpass';
      bbp.frequency.value = 720;
      bbp.Q.value = 2.4;
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(0.001, bt);
      bg.gain.linearRampToValueAtTime(0.038, bt + 0.05);
      bg.gain.exponentialRampToValueAtTime(0.001, bt + 0.22);
      br.connect(bbp);
      bbp.connect(bg);
      bg.connect(this.camBus);
      br.start(bt);
      br.stop(bt + 0.24);
    }
  }

  /**
   * Supersonic bullet whip-crack & brick ricochet whine during open-street crossings!
   */
  playNearMissSnap() {
    if (!this._allowSfx('near_miss_snap')) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;
    const now = ctx.currentTime;

    if (this.noiseBuffer) {
      const sn = this._track(ctx.createBufferSource(), this._camNodes);
      sn.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.value = 2100;
      const sg = ctx.createGain();
      sg.gain.setValueAtTime(0.11, now);
      sg.gain.exponentialRampToValueAtTime(0.001, now + 0.048);
      sn.connect(hp);
      hp.connect(sg);
      sg.connect(this.camBus);
      sn.start(now);
      sn.stop(now + 0.055);
    }

    const ric = this._track(ctx.createOscillator(), this._camNodes);
    const rg = ctx.createGain();
    ric.type = 'sine';
    ric.frequency.setValueAtTime(2950, now + 0.025);
    ric.frequency.exponentialRampToValueAtTime(760, now + 0.22);
    rg.gain.setValueAtTime(0.045, now + 0.025);
    rg.gain.exponentialRampToValueAtTime(0.0005, now + 0.23);
    ric.connect(rg);
    rg.connect(this.camBus);
    ric.start(now + 0.025);
    ric.stop(now + 0.24);
  }

  /**
   * Muffled indoor room-clearing grenade thump right before squad dives into building breach!
   */
  playBreachGrenade() {
    if (!this._allowSfx('breach_grenade')) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;
    const now = ctx.currentTime;

    const sub = this._track(ctx.createOscillator(), this._sfxNodes);
    const sg = ctx.createGain();
    sub.type = 'sine';
    sub.frequency.setValueAtTime(145, now);
    sub.frequency.exponentialRampToValueAtTime(36, now + 0.28);
    sg.gain.setValueAtTime(0.22, now);
    sg.gain.exponentialRampToValueAtTime(0.001, now + 0.30);
    sub.connect(sg);
    sg.connect(this.sfxBus);
    sub.start(now);
    sub.stop(now + 0.32);

    if (this.noiseBuffer) {
      const n = this._track(ctx.createBufferSource(), this._sfxNodes);
      n.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(680, now);
      lp.frequency.exponentialRampToValueAtTime(140, now + 0.26);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.14, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      n.connect(lp);
      lp.connect(ng);
      ng.connect(this.sfxBus);
      n.start(now);
      n.stop(now + 0.30);
    }
  }

  /**
   * Heavy tank/APC turbo-diesel rev & steel track-link clatter when cutting urban corners!
   */
  playArmorCornerRumble(durationSec = 1.45) {
    const ctx = this._ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = Math.max(0.6, Math.min(2.2, durationSec));

    const osc = this._track(ctx.createOscillator(), this._camNodes);
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(58, now);
    osc.frequency.linearRampToValueAtTime(92, now + 0.28);
    osc.frequency.linearRampToValueAtTime(64, now + dur);
    lp.type = 'lowpass';
    lp.frequency.value = 220;
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.085, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(lp);
    lp.connect(g);
    g.connect(this.camBus);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  /**
   * Crowbar prying open a wooden weapon cache crate + metallic latch pop!
   */
  playCrowbarCrateOpen() {
    const ctx = this._ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;

    // Metallic crowbar strain & pop
    const pry = this._track(ctx.createOscillator(), this._sfxNodes);
    const pg = ctx.createGain();
    pry.type = 'sawtooth';
    pry.frequency.setValueAtTime(320, now);
    pry.frequency.linearRampToValueAtTime(540, now + 0.12);
    pg.gain.setValueAtTime(0.06, now);
    pg.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
    pry.connect(pg);
    pg.connect(this.sfxBus);
    pry.start(now);
    pry.stop(now + 0.15);

    // Crisp bright artifact unlock chime
    for (const [dt, f] of [[0.14, 660], [0.21, 880], [0.29, 1180]]) {
      const ch = this._track(ctx.createOscillator(), this._sfxNodes);
      const cg = ctx.createGain();
      ch.type = 'triangle';
      ch.frequency.setValueAtTime(f, now + dt);
      cg.gain.setValueAtTime(0.065, now + dt);
      cg.gain.exponentialRampToValueAtTime(0.0008, now + dt + 0.22);
      ch.connect(cg);
      cg.connect(this.sfxBus);
      ch.start(now + dt);
      ch.stop(now + dt + 0.24);
    }
  }
}

export const soundEngine = new SoundEngine();

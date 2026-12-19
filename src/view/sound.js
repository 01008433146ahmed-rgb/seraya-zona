// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Multi-Layer Procedural Combat Audio Engine
// Web Audio API with StereoPannerNode spatialization, WaveShaper saturation,
// 3-state Audio/Radio mode ('all' | 'combat_only' | 'off'), and -7 dB
// Sidechain Ducking on combat & -28 dB ambient buses during radio comms.
// ═══════════════════════════════════════════════════════════════════════

const DUCK_LINEAR_GAIN = Math.pow(10, -7.5 / 20); // Clear -7.5 dB sidechain ducking so radio reports always cut through explosions!
const AMBIENT_BED_GAIN = 0.22; // Subtle urban ambient sub-layers bypassing combatBus
const IMPACT_BUS_GAIN = 0.78; // Clean pre-limiter impact headroom (zero digital clipping!)
const COMBAT_MAKEUP_GAIN = Math.pow(10, 2.5 / 20); // Clean +2.5 dB makeup gain (replaces clipping +15 dB overdrive)
const SUB_OSC_ATTEN_LINEAR = Math.pow(10, -8.0 / 20); // -8 dB attenuation on sub-bass oscillator to remove mud/clipping
const EXPLOSION_LIMITER_THRESHOLD_DB = -3.5; // Hard -3.5 dBFS explosion bus ceiling so radio voice stays intelligible
const EXPLOSION_HPF_HZ = 65; // 65 Hz highpass filter on explosion bus removes sub-sonic rumble & distortion
const DEFAULT_RADIO_VOLUME = 0.85; // Crisp radio speech clarity over -3.5 dBFS mastered blasts

// Stage 3a: Relative URLs for mastered combat SFX (compatible with localhost, GitHub Pages /demo/, and VK Play)
const COMBAT_SFX_URLS = {
  ak_burst: './assets/audio/sfx/sfx_ak_burst.ogg',
  ambush_alert: './assets/audio/sfx/sfx_ambush_alert.ogg',
  ambush_burst: './assets/audio/sfx/sfx_ambush_burst.ogg',
  bullet_impact: './assets/audio/sfx/sfx_bullet_impact.ogg',
  grenade_blast: './assets/audio/sfx/sfx_grenade_blast.ogg',
  grenade_throw: './assets/audio/sfx/sfx_grenade_throw.ogg',
  rpg_impact: './assets/audio/sfx/sfx_rpg_impact.ogg',
  rpg_launch: './assets/audio/sfx/sfx_rpg_launch.ogg',
  squad_run_loop: './assets/audio/sfx/sfx_squad_run_loop.ogg',
  stance_defend: './assets/audio/sfx/sfx_stance_defend.ogg',
  ui_click: './assets/audio/sfx/sfx_ui_click.ogg',
  ui_order: './assets/audio/sfx/sfx_ui_order.ogg'
};

// Stage 3b: Relative URLs for seamless ambience, dynamic music & single-channel tactical radio voice
const AMBIENCE_URLS = {
  city_ruins: './assets/audio/ambience/amb_city_ruins_loop.ogg',
  distant_front: './assets/audio/ambience/amb_distant_front_loop.ogg'
};
const MUSIC_URLS = {
  menu: './assets/audio/music/mus_menu_theme.ogg',
  combat: './assets/audio/music/mus_combat_tension.ogg'
};
const VOICE_GROUPS = {
  select: [
    './assets/audio/voice/vo_select_01.ogg',
    './assets/audio/voice/vo_select_02.ogg',
    './assets/audio/voice/vo_select_03.ogg'
  ],
  move: [
    './assets/audio/voice/vo_move_01.ogg',
    './assets/audio/voice/vo_move_02.ogg',
    './assets/audio/voice/vo_move_03.ogg'
  ],
  defend: [
    './assets/audio/voice/vo_defend_01.ogg',
    './assets/audio/voice/vo_defend_02.ogg'
  ],
  fire: [
    './assets/audio/voice/vo_fire_01.ogg',
    './assets/audio/voice/vo_fire_02.ogg'
  ],
  grenade: [
    './assets/audio/voice/vo_grenade_01.ogg',
    './assets/audio/voice/vo_grenade_02.ogg'
  ],
  rpg: [
    './assets/audio/voice/vo_rpg_01.ogg',
    './assets/audio/voice/vo_rpg_02.ogg'
  ],
  kill: [
    './assets/audio/voice/vo_kill_01.ogg',
    './assets/audio/voice/vo_kill_02.ogg'
  ],
  ambush: [
    './assets/audio/voice/vo_ambush_01.ogg',
    './assets/audio/voice/vo_ambush_02.ogg'
  ],
  hit: [
    './assets/audio/voice/vo_hit_01.ogg',
    './assets/audio/voice/vo_hit_02.ogg'
  ]
};
const VOICE_PRIORITY = {
  select: 0,
  move: 0,
  defend: 0,
  fire: 0,
  grenade: 1,
  rpg: 1,
  kill: 2,
  ambush: 3,
  hit: 3
};
const BG_DUCK_GAIN = 0.58; // ~-4.7 dB soft ducking on ambience & music during shots, blasts & voice
const VOICE_ROUTINE_COOLDOWN_MS = 2800;

function clampPan(pan) {
  const n = Number(pan);
  if (!Number.isFinite(n)) return 0;
  return Math.max(-0.86, Math.min(0.86, n));
}

export class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.duckingBus = null;
    this.combatBus = null;
    this._combatCompressor = null;
    this._combatShaper = null;
    this.combatMakeupGain = null;
    this.uiBus = null;
    this.sfxBus = null;
    this.impactBus = null;
    this.camBus = null;
    this.ambientBus = null;
    this.radioBus = null;
    this._masterCompressor = null;
    this._recordingDest = null;
    this.noiseBuffer = null;
    this._satCurve = null;
    this._asymSatCurve = null;
    this._sfxCompressor = null;
    this._urbanReverbIR = null;
    this._urbanConvolver = null;
    this._urbanReverbSend = null;
    this._tankSlapIR = null;
    this._tankSlapConvolver = null;
    this._tankSlapSend = null;
    this._artillerySalvoSeed = 0;
    this._squadAmbientLpf = null;
    this._squadCamFilterActive = false;
    this._squadCamCutoffHz = 18000;
    this._squadCamAmbientGainScale = 1.0;

    this.muted = false;
    this.radioMuted = false;
    this.audioMode = 'all'; // 'all' | 'combat_only' | 'off'
    this.masterVolume = 0.85;
    this.radioVolume = DEFAULT_RADIO_VOLUME;
    this._duckRefCount = 0;

    // Active node registries for guaranteed leak-free teardown on menu/restart/skip
    this._sfxNodes = new Set();
    this._camNodes = new Set();
    this._ambientNodes = new Set();
    this._radioNodes = new Set();
    this._timers = new Set();
    this._ambientActive = false;
    this._ambientWeather = 'clear';
    this._rumbleTimer = null;
    this._unlockBound = false;
    this._bgSuspended = false;

    // Stage 4/5 local radio buffer cache & active voice handle
    this._radioBufferCache = new Map();
    this._activeRadioSource = null;
    this._activeRadioAudioEl = null;

    // Anti-clipping per-SFX cooldown preventing stacked audio distortion
    this.sfxCooldownMs = 95;
    this._sfxCooldowns = new Map();

    // Stage 3a: Preloaded combat SFX AudioBuffer cache, polyphony limiter & visibility pause guard
    this._sfxSampleBuffers = new Map();
    this._sfxSampleLoading = new Map();
    this._sfxActiveCounts = new Map();
    this._sfxPreloadStarted = false;
    this._sfxJitterSeq = 0;
    this._visibilityBound = false;

    // Stage 3b: Preloaded ambience, music & tactical voice caches + single-channel radio state
    this._stage3bPreloadStarted = false;
    this._ambSampleBuffers = new Map();
    this._musicBuffers = new Map();
    this._voiceBuffers = new Map();
    this._ambSampleNodes = new Set();
    this._musicNodes = new Set();
    this._ambSampleActive = false;
    this._musicState = 'menu'; // 'menu' | 'combat' | 'off'
    this._musicActiveKey = null;
    this._musicActiveEntry = null;
    this.bgDuckBus = null;
    this.ambienceSampleBus = null;
    this.musicBus = null;
    this.voiceBus = null;
    this._bgDuckReleaseTimer = null;
    this._activeTacticalVoice = null;
    this._lastVoiceRoutineMs = -99999;
    this._lastVoiceCriticalMs = -99999;
    this._lastVoiceVariant = new Map();

    this._bindFirstGestureUnlock();
    this._bindVisibilityPause();
  }

  /** @private */
  _bindVisibilityPause() {
    if (typeof window === 'undefined' || typeof document === 'undefined' || this._visibilityBound) return;
    this._visibilityBound = true;
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        this.suspendForBackground();
      } else {
        this.resumeFromBackground();
      }
    });
    window.addEventListener('blur', () => {
      this.suspendForBackground();
    });
    window.addEventListener('focus', () => {
      if (!document.hidden) {
        this.resumeFromBackground();
      }
    });
  }

  /**
   * Stage 3a: Non-blocking async preload & decode of all 12 mastered combat SFX AudioBuffers.
   * Silently falls back to procedural synthesis if fetch/decode fails (0 console errors in headless/offline).
   */
  preloadCombatSfx() {
    if (this._sfxPreloadStarted || !this.ctx || typeof fetch !== 'function') return;
    this._sfxPreloadStarted = true;
    const keys = Object.keys(COMBAT_SFX_URLS);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      const url = COMBAT_SFX_URLS[key];
      if (this._sfxSampleBuffers.has(key) || this._sfxSampleLoading.has(key)) continue;
      const p = fetch(url)
        .then((res) => (res && res.ok ? res.arrayBuffer() : null))
        .then((ab) => {
          if (!ab || !this.ctx || typeof this.ctx.decodeAudioData !== 'function') return null;
          return this.ctx.decodeAudioData(ab).catch(() => null);
        })
        .then((buf) => {
          if (buf) this._sfxSampleBuffers.set(key, buf);
        })
        .catch(() => {})
        .finally(() => {
          this._sfxSampleLoading.delete(key);
        });
      this._sfxSampleLoading.set(key, p);
    }
    this.preloadStage3bAudio();
  }

  /**
   * Stage 3b: Low-overhead sequential async preload for ambience (2) & voice (20) .ogg buffers
   * (1 file at a time with 35ms yield -> 0 frame spikes!), while long 80s music tracks stream via
   * HTMLAudioElement -> MediaElementAudioSourceNode into musicBus (0 PCM decode stall, 0 heap bloat!).
   */
  preloadStage3bAudio() {
    if (this._stage3bPreloadStarted || !this.ctx || typeof fetch !== 'function') return;
    this._stage3bPreloadStarted = true;
    const queue = [];
    for (const key of Object.keys(AMBIENCE_URLS)) {
      queue.push({ kind: 'amb', key, url: AMBIENCE_URLS[key] });
    }
    for (const cat of Object.keys(VOICE_GROUPS)) {
      const urls = VOICE_GROUPS[cat];
      for (let i = 0; i < urls.length; i++) {
        queue.push({ kind: 'voice', key: `${cat}:${i}`, url: urls[i] });
      }
    }
    const stepNext = (idx) => {
      if (idx >= queue.length || !this.ctx) return;
      const item = queue[idx];
      fetch(item.url)
        .then((res) => (res && res.ok ? res.arrayBuffer() : null))
        .then((ab) => {
          if (!ab || !this.ctx || typeof this.ctx.decodeAudioData !== 'function') return null;
          return this.ctx.decodeAudioData(ab).catch(() => null);
        })
        .then((buf) => {
          if (!buf) return;
          if (item.kind === 'amb') {
            this._ambSampleBuffers.set(item.key, buf);
            if (this._ambientActive && !this._ambSampleActive && !this.muted && this.audioMode !== 'off' && !this._bgSuspended) {
              this._startSampleAmbience();
            }
          } else {
            this._voiceBuffers.set(item.key, buf);
          }
        })
        .catch(() => {})
        .finally(() => {
          setTimeout(() => stepNext(idx + 1), 35);
        });
    };
    setTimeout(() => stepNext(0), 60);
  }

  /**
   * Stage 3b: Soft -4.7 dB background ducking on ambience & music during combat SFX and radio voice.
   */
  _pulseBgDuck(holdSec = 0.75) {
    if (!this.bgDuckBus || !this.ctx) return;
    const now = this.ctx.currentTime;
    const hold = Math.max(0.25, Math.min(3.5, Number(holdSec) || 0.75));
    try {
      this.bgDuckBus.gain.cancelScheduledValues(now);
      this.bgDuckBus.gain.setTargetAtTime(BG_DUCK_GAIN, now, 0.035);
      this.bgDuckBus.gain.setTargetAtTime(1.0, now + hold, 0.22);
    } catch {}
  }

  /**
   * Stage 3b: Seamless dual-layer urban ambience loops (city_ruins + distant_front) with fade-in,
   * automatically quieting the synthetic procedural ambient bed so layers never double up.
   */
  _startSampleAmbience() {
    if (!this.ctx || !this.ambienceSampleBus || this.muted || this.audioMode === 'off' || this._bgSuspended) return false;
    const bCity = this._ambSampleBuffers.get('city_ruins');
    const bFront = this._ambSampleBuffers.get('distant_front');
    if (!bCity && !bFront) return false;
    this._stopBucket(this._ambSampleNodes);
    const now = this.ctx.currentTime;
    const spawnLoop = (buf, targetGain) => {
      const src = this._track(this.ctx.createBufferSource(), this._ambSampleNodes);
      src.buffer = buf;
      src.loop = true;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(targetGain, now + 1.15);
      src.connect(g);
      g.connect(this.ambienceSampleBus);
      src.start(now);
    };
    if (bCity) spawnLoop(bCity, 0.62);
    if (bFront) spawnLoop(bFront, 0.44);
    this._ambSampleActive = true;
    // Quiet legacy synthetic procedural ambient bed while real mastered .ogg ambience is active
    if (this.ambientBus) {
      try {
        this.ambientBus.gain.cancelScheduledValues(now);
        this.ambientBus.gain.setTargetAtTime(0.015, now, 0.25);
      } catch {}
    }
    return true;
  }

  /**
   * Stage 3b: Switch seamless tactical music state ('menu' | 'combat' | 'off') with 1.2s crossfade.
   */
  setMusicState(mode = 'combat') {
    const next = mode === 'menu' || mode === 'combat' ? mode : 'off';
    this._musicState = next;
    if (next === 'off' || this.muted || this.audioMode === 'off' || this._bgSuspended) {
      this._stopMusic(0.35);
      return;
    }
    if (!this.ctx) return;
    if (!this._stage3bPreloadStarted) this.preloadStage3bAudio();
    if (this._musicActiveKey === next && this._musicActiveEntry) return;
    this._crossfadeMusicTo(next);
  }

  /** @private */
  _crossfadeMusicTo(key) {
    if (!this.ctx || !this.musicBus || this.muted || this.audioMode === 'off' || this._bgSuspended) return false;
    const url = MUSIC_URLS[key];
    if (!url || typeof Audio !== 'function') return false;
    const now = this.ctx.currentTime;
    const fadeSec = 1.20;
    if (this._musicActiveEntry && this._musicActiveEntry.key === key) {
      try {
        if (this._musicActiveEntry.el.paused && this.ctx.state === 'running') {
          const p = this._musicActiveEntry.el.play();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        }
      } catch {}
      return true;
    }
    if (this._musicActiveEntry) {
      const prev = this._musicActiveEntry;
      this._musicActiveEntry = null;
      try {
        prev.gain.gain.cancelScheduledValues(now);
        prev.gain.gain.setValueAtTime(Math.max(0.001, prev.gain.gain.value), now);
        prev.gain.gain.linearRampToValueAtTime(0.0005, now + fadeSec);
        setTimeout(() => {
          if (this._musicActiveEntry !== prev) {
            try { prev.el.pause(); } catch {}
          }
        }, Math.round((fadeSec + 0.08) * 1000));
      } catch {}
    }
    let entry = this._musicBuffers.get(key);
    if (!entry) {
      try {
        const el = new Audio(url);
        el.loop = true;
        el.preload = 'auto';
        const gain = this.ctx.createGain();
        gain.gain.setValueAtTime(0.0008, now);
        if (typeof this.ctx.createMediaElementSource === 'function') {
          const src = this.ctx.createMediaElementSource(el);
          src.connect(gain);
          gain.connect(this.musicBus);
          entry = { el, src, gain, key };
        } else {
          return false;
        }
        this._musicBuffers.set(key, entry);
      } catch {
        return false;
      }
    }
    const targetGain = key === 'menu' ? 0.85 : 0.72;
    try {
      entry.gain.gain.cancelScheduledValues(now);
      entry.gain.gain.setValueAtTime(0.0008, now);
      entry.gain.gain.linearRampToValueAtTime(targetGain, now + fadeSec);
      const p = entry.el.play();
      if (p && typeof p.catch === 'function') p.catch(() => {});
    } catch {
      return false;
    }
    this._musicActiveKey = key;
    this._musicActiveEntry = entry;
    return true;
  }

  /** @private */
  _stopMusic(fadeSec = 0.15) {
    if (this._musicActiveEntry) {
      const prev = this._musicActiveEntry;
      this._musicActiveEntry = null;
      if (this.ctx && fadeSec > 0.02) {
        const now = this.ctx.currentTime;
        try {
          prev.gain.gain.cancelScheduledValues(now);
          prev.gain.gain.setValueAtTime(Math.max(0.001, prev.gain.gain.value), now);
          prev.gain.gain.linearRampToValueAtTime(0.0005, now + fadeSec);
        } catch {}
        setTimeout(() => {
          if (this._musicActiveEntry !== prev) {
            try { prev.el.pause(); } catch {}
          }
        }, Math.round((fadeSec + 0.05) * 1000));
      } else {
        try { prev.el.pause(); } catch {}
      }
    }
    this._musicActiveKey = null;
  }

  /**
   * Stage 3b: Strict single-channel tactical radio voice playback (20 mastered .ogg clips).
   * - Max 1 voice at a time (zero overlap).
   * - Global routine cooldown (2.8s) + per-category anti-repeat.
   * - Critical events (ambush, hit, kill) may interrupt a routine line via 50ms fade-out.
   */
  playTacticalVoice(category, opts = {}) {
    if (this.muted || this.radioMuted || this.audioMode !== 'all' || this._bgSuspended) return false;
    const urls = VOICE_GROUPS[category];
    if (!urls || urls.length === 0) return false;
    const ctx = this._ensureReady();
    if (!ctx || !this.voiceBus) return false;

    const prio = VOICE_PRIORITY[category] ?? 0;
    const nowMs = (typeof performance !== 'undefined' && typeof performance.now === 'function') ? performance.now() : Date.now();
    if (prio <= 1) {
      if (nowMs - this._lastVoiceRoutineMs < VOICE_ROUTINE_COOLDOWN_MS) return false;
    } else {
      if (nowMs - this._lastVoiceCriticalMs < 700) return false;
    }

    // Collect decoded variants for this category
    const avail = [];
    for (let i = 0; i < urls.length; i++) {
      const b = this._voiceBuffers.get(`${category}:${i}`);
      if (b) avail.push({ idx: i, buf: b });
    }
    if (avail.length === 0) {
      if (!this._stage3bPreloadStarted) this.preloadStage3bAudio();
      return false;
    }

    // Single-channel arbitration
    if (this._activeTacticalVoice) {
      const act = this._activeTacticalVoice;
      if (prio < 2 || prio <= act.prio) {
        return false; // Do not overlap or interrupt equal/higher priority voice
      }
      // Softly fade out lower-priority routine line over 50 ms
      const nowC = ctx.currentTime;
      try {
        act.gain.gain.cancelScheduledValues(nowC);
        act.gain.gain.setValueAtTime(Math.max(0.001, act.gain.gain.value), nowC);
        act.gain.gain.linearRampToValueAtTime(0.0008, nowC + 0.05);
        act.src.stop(nowC + 0.055);
      } catch {}
      this._activeTacticalVoice = null;
    }

    // Anti-repeat deterministic variant pick
    const lastIdx = this._lastVoiceVariant.get(category);
    let pick = avail[0];
    if (avail.length > 1) {
      const candidates = avail.filter((a) => a.idx !== lastIdx);
      const pool = candidates.length > 0 ? candidates : avail;
      this._sfxJitterSeq = (this._sfxJitterSeq + 1) & 1023;
      pick = pool[this._sfxJitterSeq % pool.length];
    }
    this._lastVoiceVariant.set(category, pick.idx);

    const now = ctx.currentTime;
    const src = this._track(ctx.createBufferSource(), this._radioNodes);
    src.buffer = pick.buf;
    const g = ctx.createGain();
    g.gain.setValueAtTime(0.001, now);
    g.gain.linearRampToValueAtTime(0.92, now + 0.015);
    src.connect(g);
    g.connect(this.voiceBus);

    const handle = { src, gain: g, prio, category };
    this._activeTacticalVoice = handle;
    const prevEnded = src.onended;
    src.onended = () => {
      if (this._activeTacticalVoice === handle) {
        this._activeTacticalVoice = null;
      }
      if (typeof prevEnded === 'function') prevEnded();
    };
    try {
      src.start(now);
    } catch {
      if (this._activeTacticalVoice === handle) this._activeTacticalVoice = null;
      return false;
    }

    if (prio <= 1) this._lastVoiceRoutineMs = nowMs;
    else this._lastVoiceCriticalMs = nowMs;
    this._pulseBgDuck((pick.buf.duration || 1.2) + 0.18);
    return true;
  }

  /**
   * Stage 3a: Play a preloaded combat SFX buffer with polyphony cap, cooldown gate,
   * playbackRate micro-variation (±3–5%), stereo panning, and clean bus routing.
   * Returns true if played, false if buffer is not yet decoded (caller falls back to procedural audio).
   */
  _playSfxSample(key, opts = {}) {
    const buf = this._sfxSampleBuffers.get(key);
    if (!buf) {
      if (!this._sfxPreloadStarted && this.ctx) this.preloadCombatSfx();
      return false;
    }
    const ctx = this._ensureReady();
    if (!ctx) return false;
    const maxPoly = opts.maxPolyphony ?? 2;
    const active = this._sfxActiveCounts.get(key) || 0;
    if (active >= maxPoly) return true;

    const now = ctx.currentTime;
    const bus = opts.bus || this.sfxBus || this.masterGain || ctx.destination;
    const out = (opts.pan !== undefined && opts.pan !== 0) ? this._panned(bus, opts.pan, now) : bus;
    const trackSet = opts.trackSet || this._sfxNodes;

    const src = this._track(ctx.createBufferSource(), trackSet);
    src.buffer = buf;
    if (opts.loop) src.loop = true;

    const jitter = opts.rateJitter ?? 0.04;
    if (jitter > 0) {
      this._sfxJitterSeq = (this._sfxJitterSeq + 1) & 1023;
      const norm = (((this._sfxJitterSeq * 37) % 17) - 8) / 8;
      src.playbackRate.setValueAtTime(Math.max(0.75, Math.min(1.25, 1.0 + norm * jitter)), now);
    }

    const gainNode = ctx.createGain();
    const targetGain = Math.max(0.01, Math.min(1.25, opts.gain ?? 0.72));
    const fadeIn = opts.fadeInSec ?? 0;
    if (fadeIn > 0.002) {
      gainNode.gain.setValueAtTime(0.001, now);
      gainNode.gain.linearRampToValueAtTime(targetGain, now + fadeIn);
    } else {
      gainNode.gain.setValueAtTime(targetGain, now);
    }

    const playDur = opts.maxDurationSec
      ? Math.min(buf.duration / (src.playbackRate.value || 1), opts.maxDurationSec)
      : (opts.durationSec || (buf.duration / (src.playbackRate.value || 1)));
    const fadeOut = opts.fadeOutSec ?? (opts.maxDurationSec ? 0.08 : 0);
    if (fadeOut > 0.005 && playDur > fadeOut + 0.02) {
      gainNode.gain.setValueAtTime(targetGain, now + playDur - fadeOut);
      gainNode.gain.exponentialRampToValueAtTime(0.001, now + playDur);
    }

    src.connect(gainNode);
    gainNode.connect(out);
    this._sfxActiveCounts.set(key, active + 1);
    const prevOnEnded = src.onended;
    src.onended = () => {
      const cur = this._sfxActiveCounts.get(key) || 0;
      if (cur <= 1) this._sfxActiveCounts.delete(key);
      else this._sfxActiveCounts.set(key, cur - 1);
      if (typeof prevOnEnded === 'function') prevOnEnded();
    };

    try {
      const offset = opts.offsetSec || 0;
      if (opts.maxDurationSec || opts.durationSec) {
        src.start(now, offset, Math.max(0.04, playDur));
      } else {
        src.start(now, offset);
      }
    } catch {
      const cur = this._sfxActiveCounts.get(key) || 0;
      if (cur <= 1) this._sfxActiveCounts.delete(key);
      else this._sfxActiveCounts.set(key, cur - 1);
      return false;
    }
    return true;
  }

  /**
   * Anti-clipping gate: allows an identical SFX key at most once every `cooldownMs`.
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
   * VK Play & Stage 3 invariant: immediately suspend WebAudio context + HTMLAudio radio
   * when browser tab is hidden or window loses focus.
   */
  suspendForBackground() {
    this._bgSuspended = true;
    if (this._activeRadioAudioEl && !this._activeRadioAudioEl.paused) {
      try { this._activeRadioAudioEl.pause(); } catch {}
    }
    if (this._musicActiveEntry?.el && !this._musicActiveEntry.el.paused) {
      try { this._musicActiveEntry.el.pause(); } catch {}
    }
    if (this.ctx && this.ctx.state === 'running') {
      try {
        this.ctx.suspend().catch(() => {});
      } catch {
        // ignore WebAudio state race
      }
    }
  }

  /**
   * Resume WebAudio context smoothly when tab/window regains focus (respecting mute/audioMode).
   */
  resumeFromBackground() {
    this._bgSuspended = false;
    if (!this.muted && this.audioMode !== 'off' && this.ctx && this.ctx.state === 'suspended') {
      try {
        this.ctx.resume().catch(() => {});
      } catch {
        // ignore WebAudio state race
      }
    }
    if (!this.muted && this.audioMode !== 'off' && this._musicActiveEntry?.el && this._musicActiveEntry.el.paused) {
      try {
        const p = this._musicActiveEntry.el.play();
        if (p && typeof p.catch === 'function') p.catch(() => {});
      } catch {}
    }
  }

  /**
   * Explicit user-gesture AudioContext unlock & resume (called on Main Menu clicks:
   * ОПЕРАЦИЯ: БАХМУТ, ДЕВ: АВТОБОЙ БАХМУТ, СМОТРЕТЬ БОЙ, and HUD audio button).
   */
  resumeAudio() {
    this._bgSuspended = false;
    if (!this.ctx) {
      this.init();
    }
    if (this.ctx && !this.muted && this.audioMode !== 'off') {
      if (this.masterGain) {
        const targetGain = Math.max(0.05, this.masterVolume) * 0.96;
        if (this.masterGain.gain.value <= 0.001) {
          this.masterGain.gain.setValueAtTime(targetGain, this.ctx.currentTime);
        }
      }
      if (this.ctx.state === 'suspended' || this.ctx.state === 'interrupted') {
        try {
          const p = this.ctx.resume();
          if (p && typeof p.catch === 'function') p.catch(() => {});
        } catch {
          // ignore gesture race
        }
      }
      if (this._ambientActive && !this._ambSampleActive) {
        this._startSampleAmbience();
      }
      if (this._musicState !== 'off' && this._musicActiveKey !== this._musicState) {
        this._crossfadeMusicTo(this._musicState);
      }
    }
    return Boolean(this.ctx);
  }

  /** @private */
  _bindFirstGestureUnlock() {
    if (typeof window === 'undefined' || this._unlockBound) return;
    this._unlockBound = true;
    const events = ['pointerdown', 'click', 'keydown', 'touchstart'];
    const detach = () => {
      for (const ev of events) {
        window.removeEventListener(ev, unlock, true);
      }
    };
    const unlock = () => {
      this.resumeAudio();
      if (!this.ctx) return;
      if (this.ctx.state === 'running') {
        detach();
      } else if (typeof this.ctx.resume === 'function') {
        try {
          this.ctx.resume().then(() => {
            if (this.ctx && this.ctx.state === 'running') detach();
          }).catch(() => {});
        } catch {
          // ignore gesture race
        }
      }
    };
    for (const ev of events) {
      window.addEventListener(ev, unlock, { capture: true, passive: true });
    }
  }

  /**
   * Initialize or resume Web Audio context & sidechain-ducked multi-bus mixer.
   */
  init() {
    if (typeof window === 'undefined') return false;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return false;

    try {
      if (!this.ctx) {
        this.ctx = new AudioCtx();
        this.noiseBuffer = this._createNoiseBuffer(2.4);
        this._satCurve = this._createSaturationCurve(1.25);
        this._asymSatCurve = this._createAsymmetricCurve(3.1, 1.85);
        this._urbanReverbIR = this._createUrbanReverbIR(1.15, 0x4a77152);
        this._tankSlapIR = this._createTankSlapIR(0.42, 0x125ab91);

        this.masterGain = this.ctx.createGain();
        this.masterGain.gain.value = (this.muted || this.audioMode === 'off')
          ? 0
          : Math.max(0.05, this.masterVolume) * 0.94;

        // Clean -7.5 dB sidechain ducking bus on combat & ambient beds during radio speech
        this.duckingBus = this.ctx.createGain();
        this.duckingBus.gain.value = this._duckRefCount > 0 ? DUCK_LINEAR_GAIN : 1.0;

        // Clean Combat Mastering Bus: DynamicsCompressor + gentle WaveShaper soft-clip + +2.5 dB makeupGain
        this.combatBus = this.ctx.createGain();
        this.combatBus.gain.value = 1.0;
        this._combatShaper = this.ctx.createWaveShaper();
        this._combatShaper.curve = this._createSaturationCurve(1.15);
        this._combatShaper.oversample = '2x';
        this.combatMakeupGain = this.ctx.createGain();
        this.combatMakeupGain.gain.value = COMBAT_MAKEUP_GAIN;

        if (typeof this.ctx.createDynamicsCompressor === 'function') {
          const cComp = this.ctx.createDynamicsCompressor();
          cComp.threshold.value = -16;
          cComp.knee.value = 12;
          cComp.ratio.value = 4.0;
          cComp.attack.value = 0.003;
          cComp.release.value = 0.14;
          this.combatBus.connect(cComp);
          cComp.connect(this._combatShaper);
          this._combatCompressor = cComp;
        } else {
          this.combatBus.connect(this._combatShaper);
        }
        this._combatShaper.connect(this.combatMakeupGain);
        this.combatMakeupGain.connect(this.duckingBus);

        this.sfxBus = this.ctx.createGain();
        this.sfxBus.gain.value = 0.88;

        // Soft SFX bus compressor prevents clipping across rapid multi-barrel artillery salvos
        if (typeof this.ctx.createDynamicsCompressor === 'function') {
          const sfxComp = this.ctx.createDynamicsCompressor();
          sfxComp.threshold.value = -11.5;
          sfxComp.knee.value = 14;
          sfxComp.ratio.value = 3.5;
          sfxComp.attack.value = 0.004;
          sfxComp.release.value = 0.13;
          this.sfxBus.connect(sfxComp);
          sfxComp.connect(this.combatBus);
          this._sfxCompressor = sfxComp;
        } else {
          this.sfxBus.connect(this.combatBus);
        }

        // In-memory ConvolverNode sends: urban artillery roll (1.15s) & dry tank street slap (0.42s)
        if (typeof this.ctx.createConvolver === 'function') {
          if (this._urbanReverbIR) {
            const uSend = this.ctx.createGain();
            uSend.gain.value = 1.0;
            const uPreLp = this.ctx.createBiquadFilter();
            uPreLp.type = 'lowpass';
            uPreLp.frequency.value = 2100;
            const uConv = this.ctx.createConvolver();
            uConv.normalize = false;
            uConv.buffer = this._urbanReverbIR;
            const uRet = this.ctx.createGain();
            uRet.gain.value = 0.62;
            uSend.connect(uPreLp);
            uPreLp.connect(uConv);
            uConv.connect(uRet);
            uRet.connect(this.sfxBus);
            this._urbanReverbSend = uSend;
            this._urbanConvolver = uConv;
          }
          if (this._tankSlapIR) {
            const tSend = this.ctx.createGain();
            tSend.gain.value = 1.0;
            const tPreLp = this.ctx.createBiquadFilter();
            tPreLp.type = 'lowpass';
            tPreLp.frequency.value = 3200;
            const tConv = this.ctx.createConvolver();
            tConv.normalize = false;
            tConv.buffer = this._tankSlapIR;
            const tRet = this.ctx.createGain();
            tRet.gain.value = 0.48;
            tSend.connect(tPreLp);
            tPreLp.connect(tConv);
            tConv.connect(tRet);
            tRet.connect(this.sfxBus);
            this._tankSlapSend = tSend;
            this._tankSlapConvolver = tConv;
          }
        }

        // Dedicated Explosion / Impact Bus: 65 Hz Highpass -> -3.5 dBFS brickwall limiter -> combatBus
        this.impactBus = this.ctx.createGain();
        this.impactBus.gain.value = IMPACT_BUS_GAIN;
        this._impactHighpass = this.ctx.createBiquadFilter();
        this._impactHighpass.type = 'highpass';
        this._impactHighpass.frequency.value = EXPLOSION_HPF_HZ;
        this._impactHighpass.Q.value = 0.707;
        this.impactBus.connect(this._impactHighpass);

        if (typeof this.ctx.createDynamicsCompressor === 'function') {
          const impLim = this.ctx.createDynamicsCompressor();
          impLim.threshold.value = EXPLOSION_LIMITER_THRESHOLD_DB;
          impLim.knee.value = 2.5;
          impLim.ratio.value = 20.0;
          impLim.attack.value = 0.001;
          impLim.release.value = 0.085;
          this._impactHighpass.connect(impLim);
          impLim.connect(this.combatBus);
          this._impactLimiter = impLim;
        } else {
          this._impactHighpass.connect(this.combatBus);
        }

        this.camBus = this.ctx.createGain();
        this.camBus.gain.value = 0.84;

        this.uiBus = this.ctx.createGain();
        this.uiBus.gain.value = 0.45;

        this.ambientBus = this.ctx.createGain();
        this.ambientBus.gain.value = AMBIENT_BED_GAIN * (this._squadCamAmbientGainScale || 1.0);

        // Squad Cam ("lower-world") ambient low-pass filter: muffles distant background ambience while close gunshots & radio stay crisp
        this._squadAmbientLpf = this.ctx.createBiquadFilter();
        this._squadAmbientLpf.type = 'lowpass';
        this._squadAmbientLpf.frequency.value = this._squadCamCutoffHz || 18000;
        this._squadAmbientLpf.Q.value = 0.707;

        // Stage 3b: Background ducking bus (-4.7 dB during shots/blasts/voice) for mastered ambience & music
        this.bgDuckBus = this.ctx.createGain();
        this.bgDuckBus.gain.value = 1.0;

        this.ambienceSampleBus = this.ctx.createGain();
        this.ambienceSampleBus.gain.value = 0.54;

        this.musicBus = this.ctx.createGain();
        this.musicBus.gain.value = 0.26;

        // Radio & tactical voice buses sit clearly bypassing duckingBus while combat/bg beds duck smoothly!
        this.radioBus = this.ctx.createGain();
        this.radioBus.gain.value = this.radioMuted ? 0 : this.radioVolume;

        this.voiceBus = this.ctx.createGain();
        this.voiceBus.gain.value = this.radioMuted ? 0 : Math.min(1.0, this.radioVolume * 1.05);

        this.camBus.connect(this.combatBus);
        this.ambientBus.connect(this._squadAmbientLpf);
        this.ambienceSampleBus.connect(this._squadAmbientLpf);
        this._squadAmbientLpf.connect(this.bgDuckBus);
        this.musicBus.connect(this.bgDuckBus);
        this.bgDuckBus.connect(this.duckingBus);
        this.duckingBus.connect(this.masterGain);
        this.uiBus.connect(this.masterGain);
        this.radioBus.connect(this.masterGain);
        this.voiceBus.connect(this.masterGain);

        if (typeof this.ctx.createDynamicsCompressor === 'function') {
          const comp = this.ctx.createDynamicsCompressor();
          comp.threshold.value = EXPLOSION_LIMITER_THRESHOLD_DB;
          comp.knee.value = 3;
          comp.ratio.value = 18.0;
          comp.attack.value = 0.001;
          comp.release.value = 0.09;
          this.masterGain.connect(comp);
          comp.connect(this.ctx.destination);
          this._masterCompressor = comp;
        } else {
          this.masterGain.connect(this.ctx.destination);
        }
      }

      if (!this._bgSuspended && !this.muted && this.audioMode !== 'off' && this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Optional MediaStreamAudioDestination tap for headless WebM/MP4 showcase video capture (Stage 5).
   */
  enableRecordingTap() {
    if (!this.init() || !this.ctx || typeof this.ctx.createMediaStreamDestination !== 'function') {
      return null;
    }
    if (!this._recordingDest) {
      this._recordingDest = this.ctx.createMediaStreamDestination();
      const tapSource = this._masterCompressor || this.masterGain;
      tapSource.connect(this._recordingDest);
    }
    return this._recordingDest.stream;
  }

  /** @private */
  _ensureReady() {
    if (this.muted || this.audioMode === 'off' || this._bgSuspended) return null;
    if (!this.ctx) {
      if (!this.init()) return null;
    }
    if (this.ctx && !this._sfxPreloadStarted) {
      this.preloadCombatSfx();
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

  /** @private Warm analog tanh saturation curve for 42-85 Hz mortar/tank/bunker sub-impacts. */
  _createSaturationCurve(drive = 2.5) {
    const n = 1024;
    const curve = new Float32Array(n);
    const norm = Math.tanh(drive) || 1;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      curve[i] = Math.tanh(x * drive) / norm;
    }
    return curve;
  }

  /** @private Asymmetric muzzle-blast WaveShaper curve emphasizing even-harmonic transient snap. */
  _createAsymmetricCurve(posDrive = 3.1, negDrive = 1.85) {
    const n = 1024;
    const curve = new Float32Array(n);
    const normPos = Math.tanh(posDrive) || 1;
    const normNeg = Math.tanh(negDrive) || 1;
    for (let i = 0; i < n; i++) {
      const x = (i * 2) / (n - 1) - 1;
      if (x >= 0) {
        curve[i] = Math.tanh(x * posDrive) / normPos;
      } else {
        curve[i] = (Math.tanh(x * negDrive) / normNeg) * 0.90;
      }
    }
    return curve;
  }

  /** @private Deterministic in-memory urban canyon reverb IR (0.8–1.3s) with progressive HF roll-off. */
  _createUrbanReverbIR(durationSec = 1.15, seedInit = 0x4a77152) {
    const sr = this.ctx?.sampleRate || 44100;
    const len = Math.max(1, Math.floor(sr * durationSec));
    const buf = this.ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let a = (seedInit + ch * 0x9e3779b9) >>> 0;
      let lpState = 0;
      for (let i = 0; i < len; i++) {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        const white = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
        const frac = i / len;
        // Progressive high-frequency air/facade absorption over time
        const alpha = 0.045 + 0.42 * Math.pow(1 - frac, 2.2);
        lpState += alpha * (white - lpState);
        const env = Math.pow(1 - frac, 2.35) * (1 - Math.exp(-i / (sr * 0.012)));
        data[i] = lpState * env * 0.52;
      }
      // Early urban facade reflections
      const taps = ch === 0
        ? [[0.038, 0.44], [0.082, 0.30], [0.148, 0.21], [0.235, 0.14]]
        : [[0.046, 0.42], [0.098, 0.28], [0.168, 0.19], [0.262, 0.13]];
      for (const [sec, amp] of taps) {
        const idx = Math.floor(sec * sr);
        if (idx >= 0 && idx + 6 < len) {
          data[idx] += amp * 0.65;
          data[idx + 2] += amp * 0.35;
          data[idx + 4] -= amp * 0.22;
        }
      }
    }
    return buf;
  }

  /** @private Deterministic short hard street reflection IR (0.42s) for dry 125mm tank cannon shot. */
  _createTankSlapIR(durationSec = 0.42, seedInit = 0x125ab91) {
    const sr = this.ctx?.sampleRate || 44100;
    const len = Math.max(1, Math.floor(sr * durationSec));
    const buf = this.ctx.createBuffer(2, len, sr);
    for (let ch = 0; ch < 2; ch++) {
      const data = buf.getChannelData(ch);
      let a = (seedInit + ch * 0x85ebca6b) >>> 0;
      let lpState = 0;
      for (let i = 0; i < len; i++) {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        const white = (((t ^ (t >>> 14)) >>> 0) / 4294967296) * 2 - 1;
        const frac = i / len;
        const alpha = 0.10 + 0.58 * Math.pow(1 - frac, 1.8);
        lpState += alpha * (white - lpState);
        const env = Math.pow(1 - frac, 3.1) * (1 - Math.exp(-i / (sr * 0.005)));
        data[i] = lpState * env * 0.44;
      }
      const taps = ch === 0
        ? [[0.026, 0.58], [0.064, 0.32], [0.118, 0.16]]
        : [[0.031, 0.55], [0.072, 0.30], [0.132, 0.15]];
      for (const [sec, amp] of taps) {
        const idx = Math.floor(sec * sr);
        if (idx >= 0 && idx + 4 < len) {
          data[idx] += amp * 0.72;
          data[idx + 2] -= amp * 0.25;
        }
      }
    }
    return buf;
  }

  /**
   * @private Create a spatial StereoPannerNode connected to `targetBus` when `pan` != 0.
   */
  _panned(targetBus, pan = 0, atTime = null) {
    const bus = targetBus || this.sfxBus;
    const p = clampPan(pan);
    if (!this.ctx || typeof this.ctx.createStereoPanner !== 'function' || Math.abs(p) < 0.015) {
      return bus;
    }
    const panner = this.ctx.createStereoPanner();
    const t = atTime ?? this.ctx.currentTime;
    panner.pan.setValueAtTime(p, t);
    panner.connect(bus);
    return panner;
  }

  /** @private Dense 160-380 Hz monitor-speaker punch + 750-1800 Hz transient crack for impacts & ordnance. */
  _playCombatBodySnap(startTime, dest, {
    bodyFreqFrom = 310,
    bodyFreqTo = 165,
    bodyDur = 0.24,
    bodyGain = 0.28,
    snapFreq = 1220,
    snapDur = 0.085,
    snapGain = 0.26
  } = {}) {
    const ctx = this.ctx;
    if (!ctx || !dest) return;
    const punch = this._track(ctx.createOscillator(), this._sfxNodes);
    const pShaper = ctx.createWaveShaper();
    const pBp = ctx.createBiquadFilter();
    const pGain = ctx.createGain();
    punch.type = 'triangle';
    punch.frequency.setValueAtTime(Math.max(160, bodyFreqFrom), startTime);
    punch.frequency.exponentialRampToValueAtTime(Math.max(150, bodyFreqTo), startTime + bodyDur * 0.9);
    if (this._satCurve) pShaper.curve = this._satCurve;
    pBp.type = 'bandpass';
    pBp.frequency.setValueAtTime(255, startTime);
    pBp.Q.value = 0.95;
    pGain.gain.setValueAtTime(0.001, startTime);
    pGain.gain.linearRampToValueAtTime(bodyGain, startTime + 0.006);
    pGain.gain.exponentialRampToValueAtTime(0.0008, startTime + bodyDur);
    punch.connect(pShaper);
    pShaper.connect(pBp);
    pBp.connect(pGain);
    pGain.connect(dest);
    punch.start(startTime);
    punch.stop(startTime + bodyDur + 0.02);

    if (this.noiseBuffer) {
      const snap = this._track(ctx.createBufferSource(), this._sfxNodes);
      snap.buffer = this.noiseBuffer;
      const sBp = ctx.createBiquadFilter();
      sBp.type = 'bandpass';
      sBp.frequency.setValueAtTime(Math.max(750, Math.min(1800, snapFreq)), startTime);
      sBp.Q.value = 1.15;
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(snapGain, startTime);
      sGain.gain.exponentialRampToValueAtTime(0.0008, startTime + snapDur);
      snap.connect(sBp);
      sBp.connect(sGain);
      sGain.connect(dest);
      snap.start(startTime);
      snap.stop(startTime + snapDur + 0.015);
    }
  }

  /** @private Create a clean -8 dB attenuated sub-bass punch node chain into `dest` (zero rumble clipping). */
  _playSaturatedSubImpact(startTime, dur, freqStart, freqEnd, peakGain, dest) {
    const ctx = this.ctx;
    if (!ctx) return;
    const osc = this._track(ctx.createOscillator(), this._sfxNodes);
    const shaper = ctx.createWaveShaper();
    const lp = ctx.createBiquadFilter();
    const g = ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(Math.max(68, freqStart), startTime);
    osc.frequency.exponentialRampToValueAtTime(Math.max(58, freqEnd), startTime + dur * 0.88);

    if (this._satCurve) {
      shaper.curve = this._satCurve;
      shaper.oversample = '2x';
    }
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(165, startTime);
    lp.frequency.exponentialRampToValueAtTime(75, startTime + dur);

    const safePeak = Math.max(0.01, peakGain * SUB_OSC_ATTEN_LINEAR);
    g.gain.setValueAtTime(0.001, startTime);
    g.gain.linearRampToValueAtTime(safePeak, startTime + 0.008);
    g.gain.exponentialRampToValueAtTime(0.0008, startTime + dur);

    osc.connect(shaper);
    shaper.connect(lp);
    lp.connect(g);
    g.connect(dest);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.02);
  }

  /** @private Urban canyon concrete slapback echo (two filtered reflections across the street). */
  _playUrbanEcho(startTime, baseGain = 0.08, pan = 0) {
    const ctx = this.ctx;
    if (!ctx || !this.noiseBuffer) return;
    const taps = [
      { dt: 0.145, dur: 0.24, freq: 520, gain: baseGain, pan: clampPan(-pan * 0.55 + 0.18) },
      { dt: 0.295, dur: 0.32, freq: 340, gain: baseGain * 0.58, pan: clampPan(pan * 0.45 - 0.22) }
    ];
    for (const tap of taps) {
      const t = startTime + tap.dt;
      const n = this._track(ctx.createBufferSource(), this._sfxNodes);
      n.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(tap.freq, t);
      bp.Q.value = 1.35;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, t);
      g.gain.linearRampToValueAtTime(tap.gain, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0006, t + tap.dur);
      const out = this._panned(this.sfxBus, tap.pan, t);
      n.connect(bp);
      bp.connect(g);
      g.connect(out);
      n.start(t);
      n.stop(t + tap.dur + 0.02);
    }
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
      if (!this.muted && this.audioMode !== 'off' && !this._bgSuspended) fn();
    }, delayMs);
    this._timers.add(id);
    return id;
  }

  // ═══════════════════════════════════════════════════════════════════════
  // SIDECHAIN DUCKING (-7 dB) & 3-STATE AUDIO / RADIO MODE
  // ═══════════════════════════════════════════════════════════════════════

  /**
   * Smoothly duck combat SFX, camera foley & -28 dB urban ambient bed by -7 dB while radio voice speaks.
   */
  beginRadioDucking() {
    this._duckRefCount = Math.max(0, this._duckRefCount) + 1;
    if (this.duckingBus && this.ctx) {
      const now = this.ctx.currentTime;
      this.duckingBus.gain.cancelScheduledValues(now);
      this.duckingBus.gain.setTargetAtTime(DUCK_LINEAR_GAIN, now, 0.032);
    }
  }

  /**
   * Restore combat & ambient buses smoothly after radio voice finishes.
   */
  endRadioDucking() {
    this._duckRefCount = Math.max(0, this._duckRefCount - 1);
    if (this._duckRefCount === 0 && this.duckingBus && this.ctx) {
      const now = this.ctx.currentTime;
      this.duckingBus.gain.cancelScheduledValues(now);
      this.duckingBus.gain.setTargetAtTime(1.0, now, 0.095);
    }
  }

  isRadioDuckingActive() {
    return this._duckRefCount > 0;
  }

  /**
   * Set 3-state Audio / Radio mode:
   *  - `'all'`: Combat + Ambient + Radio Voice ON
   *  - `'combat_only'`: Combat + Ambient ON, Radio Voice OFF
   *  - `'off'`: All audio muted
   */
  setAudioMode(mode) {
    const valid = mode === 'combat_only' || mode === 'off' ? mode : 'all';
    this.audioMode = valid;
    this.muted = valid === 'off';
    this.radioMuted = valid !== 'all';

    if (!this.muted) {
      this.init();
    }

    if (this.masterGain && this.ctx) {
      const now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      const targetGain = this.muted ? 0 : Math.max(0.05, this.masterVolume) * 0.96;
      this.masterGain.gain.setTargetAtTime(targetGain, now, 0.018);
    }
    if (this.radioBus && this.ctx) {
      const now = this.ctx.currentTime;
      this.radioBus.gain.cancelScheduledValues(now);
      this.radioBus.gain.setTargetAtTime(this.radioMuted ? 0 : this.radioVolume, now, 0.015);
    }
    if (this.voiceBus && this.ctx) {
      const now = this.ctx.currentTime;
      this.voiceBus.gain.cancelScheduledValues(now);
      this.voiceBus.gain.setTargetAtTime(this.radioMuted ? 0 : Math.min(1.0, this.radioVolume * 1.05), now, 0.015);
    }

    if (this.radioMuted) {
      this.stopRadioVoice();
    }
    if (this.muted) {
      this._stopMusic(0.15);
      this._stopBucket(this._ambSampleNodes);
      this._ambSampleActive = false;
      this.stopCamAudio();
      this.stopDiveSfx();
      this._stopTacticalBreathing(true);
      this._stopProximityRadioStatic(true);
      if (this._labyrinthAmbientActive) {
        this._labyrinthAmbientActive = false;
        this._stopBucket(this._labyrinthNodes);
        this._labyrinthGain = null;
        this._canyonWindLpf = null;
      }
    } else {
      if (this._ambientActive && this._ambientNodes.size === 0) {
        this._spawnAmbientLayers(this._ambientWeather);
      }
      if (this._ambientActive && !this._ambSampleActive) {
        this._startSampleAmbience();
      }
      if (this._musicState !== 'off' && this._musicActiveKey !== this._musicState) {
        this._crossfadeMusicTo(this._musicState);
      }
      if (this._labyrinthAmbientWanted && !this._labyrinthAmbientActive) {
        this.setLabyrinthAmbient(true, false);
      }
      if (this._canyonAudioActive && !this._breathingActive) {
        this.setCanyonAtmosphereAudio(
          true,
          this._canyonFactorAudio || 0,
          this._canyonStressLevel || 0,
          false,
          this._radioStaticThreatWanted || 0,
          this._radioStaticEnemyDist ?? null
        );
      }
    }
    return this.audioMode;
  }

  getAudioMode() {
    return this.audioMode;
  }

  cycleAudioMode() {
    const order = ['all', 'combat_only', 'off'];
    const idx = order.indexOf(this.audioMode);
    const next = order[(idx + 1) % order.length];
    return this.setAudioMode(next);
  }

  setMasterVolume(vol) {
    this.masterVolume = Math.max(0, Math.min(1, Number(vol) || 0));
    if (this.masterGain && this.ctx && !this.muted && this.audioMode !== 'off') {
      const now = this.ctx.currentTime;
      this.masterGain.gain.setTargetAtTime(this.masterVolume * 0.96, now, 0.03);
    }
  }

  setRadioVolume(vol) {
    this.radioVolume = Math.max(0, Math.min(1, Number(vol) || 0));
    if (this.radioBus && this.ctx && !this.radioMuted) {
      const now = this.ctx.currentTime;
      this.radioBus.gain.setTargetAtTime(this.radioVolume, now, 0.03);
    }
    if (this.voiceBus && this.ctx && !this.radioMuted) {
      const now = this.ctx.currentTime;
      this.voiceBus.gain.setTargetAtTime(Math.min(1.0, this.radioVolume * 1.05), now, 0.03);
    }
  }

  /**
   * Instant clean Mute/Unmute across all buses without clipped tails.
   */
  setMuted(muted) {
    this.setAudioMode(muted ? 'off' : 'all');
  }

  isMuted() {
    return this.muted || this.audioMode === 'off';
  }

  toggleMute() {
    this.setMuted(!this.isMuted());
    return this.isMuted();
  }

  /**
   * Stop any currently playing walkie-talkie voice clip & release sidechain ducking cleanly.
   */
  stopRadioVoice() {
    if (this._activeTacticalVoice) {
      const tv = this._activeTacticalVoice;
      this._activeTacticalVoice = null;
      try { tv.src.stop(0); } catch {}
      try { tv.src.disconnect(); } catch {}
    }
    if (this._activeRadioSource) {
      const src = this._activeRadioSource;
      this._activeRadioSource = null;
      try { src.stop(0); } catch {}
      try { src.disconnect(); } catch {}
    }
    if (this._activeRadioAudioEl) {
      const el = this._activeRadioAudioEl;
      this._activeRadioAudioEl = null;
      try {
        el.pause();
        el.currentTime = 0;
      } catch {}
    }
    this._stopBucket(this._radioNodes);
    this._duckRefCount = 0;
    if (this.duckingBus && this.ctx) {
      const now = this.ctx.currentTime;
      this.duckingBus.gain.cancelScheduledValues(now);
      this.duckingBus.gain.setTargetAtTime(1.0, now, 0.04);
    }
    try {
      if (typeof window !== 'undefined' && window.speechSynthesis) {
        window.speechSynthesis.cancel();
      }
    } catch {}
  }

  /**
   * Play a pre-generated offline walkie-talkie clip (`assets/audio/radio/...`) through `radioBus`
   * with automatic -7 dB sidechain ducking on combat & ambient buses!
   * Resolves with `{ ok, durationSec }` when playback finishes (or `{ ok: false }` if muted/skipped).
   */
  async playRadioClipUrl(url, { volume = 1.0 } = {}) {
    if (!url || this.muted || this.radioMuted || this.audioMode !== 'all' || this._bgSuspended) {
      return { ok: false, durationSec: 0 };
    }
    const ctx = this._ensureReady();
    if (!ctx || !this.radioBus) return { ok: false, durationSec: 0 };

    try {
      let audioBuf = this._radioBufferCache.get(url);
      if (!audioBuf) {
        const res = await fetch(url);
        if (!res.ok) return { ok: false, durationSec: 0 };
        const arr = await res.arrayBuffer();
        audioBuf = await ctx.decodeAudioData(arr.slice(0));
        this._radioBufferCache.set(url, audioBuf);
      }
      if (this.muted || this.radioMuted || this.audioMode !== 'all' || this._bgSuspended) {
        return { ok: false, durationSec: 0 };
      }

      this.stopRadioVoice();
      this.beginRadioDucking();

      return await new Promise((resolve) => {
        const src = this._track(ctx.createBufferSource(), this._radioNodes);
        src.buffer = audioBuf;
        const g = ctx.createGain();
        g.gain.value = Math.max(0.05, Math.min(1.35, volume));
        src.connect(g);
        g.connect(this.radioBus);
        this._activeRadioSource = src;

        let settled = false;
        const finish = () => {
          if (settled) return;
          settled = true;
          if (this._activeRadioSource === src) this._activeRadioSource = null;
          this.endRadioDucking();
          resolve({ ok: true, durationSec: audioBuf.duration || 0 });
        };

        const prevEnd = src.onended;
        src.onended = () => {
          if (typeof prevEnd === 'function') prevEnd();
          finish();
        };
        src.start(ctx.currentTime);
      });
    } catch {
      this.endRadioDucking();
      return { ok: false, durationSec: 0 };
    }
  }

  /**
   * Step 2 16+ Dry Casualty Audio: immediately cut active radio voice with a dry PTT squelch click
   * followed by 180 ms of narrowband white noise static (zero melodrama, zero blood).
   */
  playLostContactStatic() {
    this.stopRadioVoice();
    this._lostContactStaticCount = (this._lostContactStaticCount || 0) + 1;
    if (this.muted || this.audioMode === 'off' || this._bgSuspended) {
      return { ok: false, durationMs: 180 };
    }
    const ctx = this._ensureReady();
    if (!ctx) return { ok: false, durationMs: 180 };
    try {
      const now = ctx.currentTime;
      const dest = this.radioBus || this.masterBus || ctx.destination;

      // 1. Dry PTT squelch click (~18 ms sharp transient)
      const clickOsc = this._track(ctx.createOscillator(), this._sfxNodes);
      const clickGain = ctx.createGain();
      clickOsc.type = 'square';
      clickOsc.frequency.setValueAtTime(1450, now);
      clickOsc.frequency.exponentialRampToValueAtTime(420, now + 0.016);
      clickGain.gain.setValueAtTime(0.24, now);
      clickGain.gain.exponentialRampToValueAtTime(0.001, now + 0.018);
      clickOsc.connect(clickGain);
      clickGain.connect(dest);
      clickOsc.start(now);
      clickOsc.stop(now + 0.02);

      // 2. 180 ms narrowband white noise static burst (radio carrier drop)
      const durSec = 0.18;
      const sampleRate = ctx.sampleRate || 44100;
      const len = Math.max(1, Math.floor(sampleRate * durSec));
      const buf = ctx.createBuffer(1, len, sampleRate);
      const data = buf.getChannelData(0);
      let seed = 0x5f3759df;
      for (let i = 0; i < len; i++) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        data[i] = ((seed / 4294967296) * 2 - 1);
      }
      const noiseSrc = this._track(ctx.createBufferSource(), this._sfxNodes);
      noiseSrc.buffer = buf;

      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1150, now + 0.015);
      bp.Q.setValueAtTime(2.6, now + 0.015);

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.0001, now + 0.014);
      nGain.gain.linearRampToValueAtTime(0.28, now + 0.024);
      nGain.gain.setValueAtTime(0.25, now + 0.165);
      nGain.gain.linearRampToValueAtTime(0.0001, now + 0.015 + durSec);

      noiseSrc.connect(bp);
      bp.connect(nGain);
      nGain.connect(dest);
      noiseSrc.start(now + 0.015);
      noiseSrc.stop(now + 0.015 + durSec + 0.005);
      return { ok: true, durationMs: 180 };
    } catch {
      return { ok: false, durationMs: 180 };
    }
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
    if (this._crackleTimer) {
      clearTimeout(this._crackleTimer);
      this._crackleTimer = null;
    }
    this._stopBucket(this._ambientNodes);
    this._stopBucket(this._ambSampleNodes);
    this._ambSampleActive = false;
    this.setLabyrinthAmbient(false, true);
    this.setCanyonAtmosphereAudio(false, 0, 0, true);
  }

  /**
   * Procedural eerie immersion-dive transition SFX (~1.05s, 100% Web Audio API, cdnHits=0):
   *  - Low sub-hum drop (86 Hz -> 54 Hz)
   *  - Muffled metallic / subterranean dissonant resonance (214 Hz + 337 Hz through resonant BPF)
   *  - Filtered ashen-air downward whoosh
   * Strictly respects mute/audioMode and handles headless/locked AudioContext without console errors.
   */
  playSquadCamDiveSfx() {
    if (!this._diveSfxNodes) this._diveSfxNodes = new Set();
    if (this.muted || this.audioMode === 'off') {
      this._diveSfxBlockedByMuteCount = (this._diveSfxBlockedByMuteCount || 0) + 1;
      return false;
    }
    const ctx = this._ensureReady();
    if (!ctx) return false;
    try {
      const now = ctx.currentTime || 0;
      const out = this.masterGain || ctx.destination;
      // Cut any overlapping previous dive tail cleanly
      this._stopBucket(this._diveSfxNodes);

      // Master dive envelope (~1.08s smooth ominous decay)
      const diveBus = ctx.createGain();
      diveBus.gain.setValueAtTime(0.0001, now);
      diveBus.gain.linearRampToValueAtTime(0.28, now + 0.065);
      diveBus.gain.exponentialRampToValueAtTime(0.0001, now + 1.08);
      diveBus.connect(out);

      // Layer A: Low sub-hum (86 Hz -> 54 Hz, 50-90 Hz ominous drop)
      const subLpf = ctx.createBiquadFilter();
      subLpf.type = 'lowpass';
      subLpf.frequency.setValueAtTime(165, now);
      subLpf.frequency.exponentialRampToValueAtTime(92, now + 1.02);
      subLpf.connect(diveBus);

      const subOsc = this._track(ctx.createOscillator(), this._diveSfxNodes);
      subOsc.type = 'sine';
      subOsc.frequency.setValueAtTime(86, now);
      subOsc.frequency.exponentialRampToValueAtTime(54, now + 0.96);
      const subGain = ctx.createGain();
      subGain.gain.setValueAtTime(0.68, now);
      subOsc.connect(subGain).connect(subLpf);
      subOsc.start(now);
      subOsc.stop(now + 1.10);

      const subHarm = this._track(ctx.createOscillator(), this._diveSfxNodes);
      subHarm.type = 'triangle';
      subHarm.frequency.setValueAtTime(72, now);
      subHarm.frequency.exponentialRampToValueAtTime(51, now + 0.92);
      const subHarmG = ctx.createGain();
      subHarmG.gain.setValueAtTime(0.24, now);
      subHarm.connect(subHarmG).connect(subLpf);
      subHarm.start(now);
      subHarm.stop(now + 1.08);

      // Layer B: Muffled metallic / subterranean resonance (detuned ominous partials)
      const metalBp = ctx.createBiquadFilter();
      metalBp.type = 'bandpass';
      metalBp.frequency.setValueAtTime(320, now);
      metalBp.frequency.exponentialRampToValueAtTime(185, now + 1.04);
      metalBp.Q.setValueAtTime(5.5, now);
      const metalGain = ctx.createGain();
      metalGain.gain.setValueAtTime(0.0001, now);
      metalGain.gain.linearRampToValueAtTime(0.22, now + 0.14);
      metalGain.gain.exponentialRampToValueAtTime(0.0001, now + 1.08);
      metalBp.connect(metalGain).connect(diveBus);

      const m1 = this._track(ctx.createOscillator(), this._diveSfxNodes);
      m1.type = 'sine';
      m1.frequency.setValueAtTime(214, now);
      m1.frequency.exponentialRampToValueAtTime(178, now + 1.04);
      m1.connect(metalBp);
      m1.start(now);
      m1.stop(now + 1.10);

      const m2 = this._track(ctx.createOscillator(), this._diveSfxNodes);
      m2.type = 'triangle';
      m2.frequency.setValueAtTime(337, now);
      m2.frequency.exponentialRampToValueAtTime(292, now + 1.04);
      const m2G = ctx.createGain();
      m2G.gain.setValueAtTime(0.42, now);
      m2.connect(m2G).connect(metalBp);
      m2.start(now);
      m2.stop(now + 1.10);

      // Layer C: Filtered ashen-air downward plunge whoosh (~0.44s)
      if (this.noiseBuffer) {
        const wSrc = this._track(ctx.createBufferSource(), this._diveSfxNodes);
        wSrc.buffer = this.noiseBuffer;
        const wBp = ctx.createBiquadFilter();
        wBp.type = 'bandpass';
        wBp.frequency.setValueAtTime(920, now);
        wBp.frequency.exponentialRampToValueAtTime(220, now + 0.42);
        wBp.Q.setValueAtTime(1.8, now);
        const wEnv = ctx.createGain();
        wEnv.gain.setValueAtTime(0.0001, now);
        wEnv.gain.linearRampToValueAtTime(0.32, now + 0.055);
        wEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.45);
        wSrc.connect(wBp).connect(wEnv).connect(diveBus);
        wSrc.start(now);
        wSrc.stop(now + 0.48);
      }

      this._diveSfxCount = (this._diveSfxCount || 0) + 1;
      this._lastDiveSfxDurationSec = 1.08;
      return true;
    } catch {
      // Never throw or spam errors in headless/locked AudioContext environments
      return false;
    }
  }

  stopDiveSfx() {
    if (this._diveSfxNodes) {
      this._stopBucket(this._diveSfxNodes);
    }
  }

  /**
   * Procedural Silent Hill / urban labyrinth tense ambient:
   * low ominous sub-drone (46 Hz + 69 Hz) + muffled concrete-alley wind & ashen breeze swept by a slow LFO.
   * Smoothly fades in inside urban quarter SquadCam and fades out on top overview / menu / resetMatch.
   */
  setLabyrinthAmbient(active, immediate = false) {
    const on = Boolean(active);
    this._labyrinthAmbientWanted = on;
    if (!this._labyrinthNodes) this._labyrinthNodes = new Set();
    if (!on) {
      this._labyrinthAmbientActive = false;
      if (this._labyrinthGain && this.ctx) {
        try {
          const now = this.ctx.currentTime || 0;
          this._labyrinthGain.gain.cancelScheduledValues?.(now);
          if (immediate) {
            this._labyrinthGain.gain.setValueAtTime(0.0001, now);
            this._stopBucket(this._labyrinthNodes);
            this._labyrinthGain = null;
          } else {
            this._labyrinthGain.gain.setTargetAtTime(0.0001, now, 0.16);
          }
        } catch {
          this._stopBucket(this._labyrinthNodes);
          this._labyrinthGain = null;
        }
      } else if (immediate) {
        this._stopBucket(this._labyrinthNodes);
        this._labyrinthGain = null;
      }
      return this.getSquadCamAudioState();
    }
    if (this.muted || this.audioMode === 'off') {
      this._labyrinthAmbientActive = false;
      return this.getSquadCamAudioState();
    }
    this._labyrinthAmbientActive = true;
    const ctx = this._ensureReady();
    if (!ctx) return this.getSquadCamAudioState();
    const now = ctx.currentTime || 0;
    try {
      if (!this._labyrinthGain || this._labyrinthNodes.size === 0) {
        this._stopBucket(this._labyrinthNodes);
        const bus = ctx.createGain();
        bus.gain.setValueAtTime(0.0001, now);
        bus.connect(this.masterGain || ctx.destination);
        this._labyrinthGain = bus;

        // Low ominous sub-drone (46 Hz sine + 69 Hz triangle -> 155 Hz LPF)
        const droneLpf = ctx.createBiquadFilter();
        droneLpf.type = 'lowpass';
        droneLpf.frequency.setValueAtTime(155, now);
        droneLpf.connect(bus);

        const osc1 = this._track(ctx.createOscillator(), this._labyrinthNodes);
        osc1.type = 'sine';
        osc1.frequency.setValueAtTime(46, now);
        const g1 = ctx.createGain();
        g1.gain.setValueAtTime(0.32, now);
        osc1.connect(g1).connect(droneLpf);
        osc1.start(now);

        const osc2 = this._track(ctx.createOscillator(), this._labyrinthNodes);
        osc2.type = 'triangle';
        osc2.frequency.setValueAtTime(69.5, now);
        const g2 = ctx.createGain();
        g2.gain.setValueAtTime(0.14, now);
        osc2.connect(g2).connect(droneLpf);
        osc2.start(now);

        // Muffled wind whistling through broken concrete openings (routed through _canyonWindLpf for viscous canyon silence!)
        if (this.noiseBuffer) {
          const canyonWindLpf = ctx.createBiquadFilter();
          canyonWindLpf.type = 'lowpass';
          canyonWindLpf.frequency.setValueAtTime(this._canyonWindCutoffHz || 1600, now);
          canyonWindLpf.Q.setValueAtTime(0.72, now);
          canyonWindLpf.connect(bus);
          this._canyonWindLpf = canyonWindLpf;

          const wSrc = this._track(ctx.createBufferSource(), this._labyrinthNodes);
          wSrc.buffer = this.noiseBuffer;
          wSrc.loop = true;
          const wBp = ctx.createBiquadFilter();
          wBp.type = 'bandpass';
          wBp.frequency.setValueAtTime(300, now);
          wBp.Q.setValueAtTime(2.6, now);
          const lfo = this._track(ctx.createOscillator(), this._labyrinthNodes);
          lfo.type = 'sine';
          lfo.frequency.setValueAtTime(0.13, now);
          const lfoG = ctx.createGain();
          lfoG.gain.setValueAtTime(115, now);
          lfo.connect(lfoG).connect(wBp.frequency);
          lfo.start(now);

          const wGain = ctx.createGain();
          wGain.gain.setValueAtTime(0.22, now);
          // Slow organic "breathing" of empty concrete alleys (0.075 Hz subtle swell, tracked in _labyrinthNodes)
          const breathLfo = this._track(ctx.createOscillator(), this._labyrinthNodes);
          breathLfo.type = 'sine';
          breathLfo.frequency.setValueAtTime(0.075, now);
          const breathDepth = ctx.createGain();
          breathDepth.gain.setValueAtTime(0.065, now);
          breathLfo.connect(breathDepth).connect(wGain.gain);
          breathLfo.start(now);

          wSrc.connect(wBp).connect(wGain).connect(canyonWindLpf);
          wSrc.start(now);

          // Soft high-muffled ash breeze texture (zero external audio files)
          const ashSrc = this._track(ctx.createBufferSource(), this._labyrinthNodes);
          ashSrc.buffer = this.noiseBuffer;
          ashSrc.loop = true;
          const ashBp = ctx.createBiquadFilter();
          ashBp.type = 'bandpass';
          ashBp.frequency.setValueAtTime(680, now);
          ashBp.Q.setValueAtTime(1.4, now);
          const ashGain = ctx.createGain();
          ashGain.gain.setValueAtTime(0.075, now);
          ashSrc.connect(ashBp).connect(ashGain).connect(canyonWindLpf);
          ashSrc.start(now);
        }
      }
      this._labyrinthGain.gain.cancelScheduledValues?.(now);
      if (immediate) this._labyrinthGain.gain.setValueAtTime(0.16, now);
      else this._labyrinthGain.gain.setTargetAtTime(0.16, now, 0.24);
    } catch {
      // ignore WebAudio scheduling edge cases in headless contexts
    }
    return this.getSquadCamAudioState();
  }

  /**
   * Distant muffled horizon rumble triggered 1–1.5s after a horizon fog flash in SquadCam.
   */
  scheduleDistantHorizonRumble(delayMs = 1200) {
    this._horizonRumbleCount = (this._horizonRumbleCount || 0) + 1;
    const wait = Math.max(0, Math.round(Number(delayMs) || 1200));
    const timerId = setTimeout(() => {
      this._timers.delete(timerId);
      if (this.muted || this.audioMode === 'off' || !this._squadCamFilterActive) return;
      const ctx = this._ensureReady();
      if (!ctx || !this.noiseBuffer) return;
      try {
        const now = ctx.currentTime || 0;
        const src = this._track(ctx.createBufferSource(), this._sfxNodes);
        src.buffer = this.noiseBuffer;
        src.loop = true;
        const lpf = ctx.createBiquadFilter();
        lpf.type = 'lowpass';
        lpf.frequency.setValueAtTime(64, now);
        lpf.frequency.exponentialRampToValueAtTime(34, now + 1.45);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0001, now);
        env.gain.linearRampToValueAtTime(0.14, now + 0.18);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 1.55);
        src.connect(lpf).connect(env).connect(this.masterGain || ctx.destination);
        src.start(now);
        src.stop(now + 1.6);
      } catch {
        // ignore headless WebAudio errors
      }
    }, wait);
    this._timers.add(timerId);
    return this._horizonRumbleCount;
  }

  /**
   * Crisp close-quarters metallic knife slash + fiber-optic snap + brief FPV rotor power-down whine (0 external assets).
   */
  playKnifeCut(pan = 0) {
    if (this.muted || this.audioMode === 'off') return;
    const ctx = this._ensureReady();
    if (!ctx) return;
    try {
      const now = ctx.currentTime || 0;
      const baseOut = this.sfxBus || this.masterGain || ctx.destination;
      let out = baseOut;
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(Math.max(-0.85, Math.min(0.85, Number(pan) || 0)), now);
        panner.connect(baseOut);
        out = panner;
      }
      // 1. Sharp metallic blade whoosh + fiber-optic sever crackle
      if (this.noiseBuffer) {
        const src = this._track(ctx.createBufferSource(), this._sfxNodes);
        src.buffer = this.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.setValueAtTime(3200, now);
        hp.frequency.exponentialRampToValueAtTime(1050, now + 0.068);
        hp.Q.setValueAtTime(2.6, now);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.001, now);
        env.gain.linearRampToValueAtTime(0.28, now + 0.007);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.078);
        src.connect(hp).connect(env).connect(out);
        src.start(now);
        src.stop(now + 0.088);

        // Crisp electric fiber-snap spark at +24ms
        const snap = this._track(ctx.createBufferSource(), this._sfxNodes);
        snap.buffer = this.noiseBuffer;
        const snapHp = ctx.createBiquadFilter();
        snapHp.type = 'highpass';
        snapHp.frequency.setValueAtTime(4200, now + 0.024);
        const snapEnv = ctx.createGain();
        snapEnv.gain.setValueAtTime(0.001, now + 0.024);
        snapEnv.gain.linearRampToValueAtTime(0.18, now + 0.03);
        snapEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.072);
        snap.connect(snapHp).connect(snapEnv).connect(out);
        snap.start(now + 0.024);
        snap.stop(now + 0.08);
      }
      // 2. Clean steel impact ping
      const ping = this._track(ctx.createOscillator(), this._sfxNodes);
      ping.type = 'triangle';
      ping.frequency.setValueAtTime(1820, now + 0.01);
      ping.frequency.exponentialRampToValueAtTime(760, now + 0.078);
      const pEnv = ctx.createGain();
      pEnv.gain.setValueAtTime(0.001, now + 0.01);
      pEnv.gain.linearRampToValueAtTime(0.13, now + 0.018);
      pEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.088);
      ping.connect(pEnv).connect(out);
      ping.start(now + 0.01);
      ping.stop(now + 0.098);
      // 3. Brief descending FPV rotor power-down drop (unmistakable close-quarters drone intercept confirmation!)
      const drop = this._track(ctx.createOscillator(), this._sfxNodes);
      drop.type = 'sawtooth';
      drop.frequency.setValueAtTime(880, now + 0.028);
      drop.frequency.exponentialRampToValueAtTime(155, now + 0.21);
      const dropLp = ctx.createBiquadFilter();
      dropLp.type = 'lowpass';
      dropLp.frequency.setValueAtTime(1600, now + 0.028);
      dropLp.frequency.exponentialRampToValueAtTime(360, now + 0.21);
      const dEnv = ctx.createGain();
      dEnv.gain.setValueAtTime(0.001, now + 0.028);
      dEnv.gain.linearRampToValueAtTime(0.075, now + 0.042);
      dEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.22);
      drop.connect(dropLp).connect(dEnv).connect(out);
      drop.start(now + 0.028);
      drop.stop(now + 0.23);
    } catch {
      // ignore headless WebAudio errors
    }
  }

  /**
   * Short muted tactical footsteps cadence for assault/foot squads moving in SquadCam (0 external assets).
   * - kind === 'street': crisp asphalt/broken-brick grit crunch + muted heel tap (3-4 steps over ~0.42-0.52s)
   * - kind === 'garrison': heavier muffled boot thumps + subtle hollow concrete room resonance
   * All scheduled nodes are tracked in `this._sfxNodes` for instant cancellation in stopTransientSfx()/stopAll().
   */
  playSquadFootsteps(kind = 'street', pan = 0, stepCount = 4) {
    const isGarrison = kind === 'garrison';
    if (this.muted || this.audioMode === 'off') {
      this._footstepBlockedByMuteCount = (this._footstepBlockedByMuteCount || 0) + 1;
      return false;
    }
    this._footstepCount = (this._footstepCount || 0) + 1;
    this._lastFootstepKind = isGarrison ? 'garrison' : 'street';
    if (isGarrison) {
      this._garrisonStepCount = (this._garrisonStepCount || 0) + 1;
    }
    const ctx = this._ensureReady();
    if (!ctx) return true;
    const stepDur = Math.max(0.42, Math.min(0.95, (Number(stepCount) || 4) * (isGarrison ? 0.14 : 0.125) + 0.12));
    if (this._playSfxSample('squad_run_loop', {
      bus: this.sfxBus,
      gain: isGarrison ? 0.36 : 0.44,
      pan,
      rateJitter: 0.035,
      maxPolyphony: 1,
      durationSec: stepDur,
      fadeInSec: 0.035,
      fadeOutSec: 0.12,
      loop: true
    })) {
      return true;
    }
    try {
      const now = ctx.currentTime || 0;
      const baseOut = this.sfxBus || this.masterGain || ctx.destination;
      let out = baseOut;
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(Math.max(-0.78, Math.min(0.78, Number(pan) || 0)), now);
        panner.connect(baseOut);
        out = panner;
      }

      const nSteps = Math.max(3, Math.min(4, Math.round(Number(stepCount) || 4)));
      const baseInterval = isGarrison ? 0.135 : 0.122;
      const cadenceOffsets = [0.0, baseInterval, baseInterval * 2.04, baseInterval * 3.1];

      for (let i = 0; i < nSteps; i++) {
        const t0 = now + cadenceOffsets[i];
        const alt = i % 2 === 0 ? 1.0 : 0.88; // Subtle left/right boot alternation
        const fade = i === nSteps - 1 ? 0.82 : 1.0;

        if (isGarrison) {
          // 1. Muffled heavy boot thump on concrete floor
          const thud = this._track(ctx.createOscillator(), this._sfxNodes);
          thud.type = 'triangle';
          thud.frequency.setValueAtTime(92 * alt, t0);
          thud.frequency.exponentialRampToValueAtTime(41, t0 + 0.056);
          const thudLp = ctx.createBiquadFilter();
          thudLp.type = 'lowpass';
          thudLp.frequency.setValueAtTime(240, t0);
          const thudEnv = ctx.createGain();
          thudEnv.gain.setValueAtTime(0.0008, t0);
          thudEnv.gain.linearRampToValueAtTime(0.068 * alt * fade, t0 + 0.008);
          thudEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.066);
          thud.connect(thudLp).connect(thudEnv).connect(out);
          thud.start(t0);
          thud.stop(t0 + 0.072);

          // 2. Dusty concrete scuff + 3. Subtle hollow indoor room resonance (+16ms)
          if (this.noiseBuffer) {
            const scuff = this._track(ctx.createBufferSource(), this._sfxNodes);
            scuff.buffer = this.noiseBuffer;
            const scuffBp = ctx.createBiquadFilter();
            scuffBp.type = 'bandpass';
            scuffBp.frequency.setValueAtTime(760 + (i % 2) * 140, t0);
            scuffBp.Q.setValueAtTime(1.4, t0);
            const scuffEnv = ctx.createGain();
            scuffEnv.gain.setValueAtTime(0.0008, t0);
            scuffEnv.gain.linearRampToValueAtTime(0.032 * alt * fade, t0 + 0.009);
            scuffEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.052);
            scuff.connect(scuffBp).connect(scuffEnv).connect(out);
            scuff.start(t0, (i * 0.09) % 0.4, 0.06);

            const room = this._track(ctx.createBufferSource(), this._sfxNodes);
            room.buffer = this.noiseBuffer;
            const roomBp = ctx.createBiquadFilter();
            roomBp.type = 'bandpass';
            roomBp.frequency.setValueAtTime(285 + (i % 2) * 48, t0 + 0.016);
            roomBp.Q.setValueAtTime(3.2, t0 + 0.016);
            const roomEnv = ctx.createGain();
            roomEnv.gain.setValueAtTime(0.0006, t0 + 0.016);
            roomEnv.gain.linearRampToValueAtTime(0.024 * fade, t0 + 0.032);
            roomEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.132);
            room.connect(roomBp).connect(roomEnv).connect(out);
            room.start(t0 + 0.016, (0.17 + i * 0.11) % 0.4, 0.125);
          }
        } else {
          // 1. Crisp muted asphalt / broken-brick rubble crunch
          if (this.noiseBuffer) {
            const grit = this._track(ctx.createBufferSource(), this._sfxNodes);
            grit.buffer = this.noiseBuffer;
            const gritBp = ctx.createBiquadFilter();
            gritBp.type = 'bandpass';
            gritBp.frequency.setValueAtTime(1580 + (i % 2) * 340, t0);
            gritBp.frequency.exponentialRampToValueAtTime(980, t0 + 0.044);
            gritBp.Q.setValueAtTime(1.55, t0);
            const gritEnv = ctx.createGain();
            gritEnv.gain.setValueAtTime(0.0008, t0);
            gritEnv.gain.linearRampToValueAtTime(0.048 * alt * fade, t0 + 0.006);
            gritEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.048);
            grit.connect(gritBp).connect(gritEnv).connect(out);
            grit.start(t0, (i * 0.13) % 0.4, 0.055);
          }
          // 2. Subtle rubber-sole heel impact
          const heel = this._track(ctx.createOscillator(), this._sfxNodes);
          heel.type = 'sine';
          heel.frequency.setValueAtTime(118 * alt, t0);
          heel.frequency.exponentialRampToValueAtTime(56, t0 + 0.034);
          const heelEnv = ctx.createGain();
          heelEnv.gain.setValueAtTime(0.0008, t0);
          heelEnv.gain.linearRampToValueAtTime(0.036 * alt * fade, t0 + 0.005);
          heelEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.038);
          heel.connect(heelEnv).connect(out);
          heel.start(t0);
          heel.stop(t0 + 0.044);
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Subtle, dry tactical radio micro-click on first direct-LOS contact or sector/squad switch in SquadCam (0 external assets).
   * Strictly bound to mute & tracked in `this._sfxNodes` for instant cleanup on resetMatch()/stopAll().
   */
  playContactFocusTick(pan = 0, kind = 'contact') {
    if (this.muted || this.audioMode === 'off') return false;
    if (kind === 'sector') {
      this._sectorTickCount = (this._sectorTickCount || 0) + 1;
    } else {
      this._contactFocusTickCount = (this._contactFocusTickCount || 0) + 1;
    }
    const ctx = this._ensureReady();
    if (!ctx) return true;
    if (kind === 'sector' && this._playSfxSample('ui_order', {
      bus: this.uiBus || this.sfxBus,
      gain: 0.34,
      pan,
      rateJitter: 0.02,
      maxPolyphony: 2
    })) {
      return true;
    }
    try {
      const now = ctx.currentTime || 0;
      const baseOut = this.sfxBus || this.masterGain || ctx.destination;
      let out = baseOut;
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(Math.max(-0.72, Math.min(0.72, Number(pan) || 0)), now);
        panner.connect(baseOut);
        out = panner;
      }
      // 1. Muffled radio squelch micro-click (~32ms)
      if (this.noiseBuffer) {
        const sq = this._track(ctx.createBufferSource(), this._sfxNodes);
        sq.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(kind === 'contact' ? 2150 : 1650, now);
        bp.Q.setValueAtTime(2.8, now);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0008, now);
        env.gain.linearRampToValueAtTime(kind === 'contact' ? 0.042 : 0.026, now + 0.004);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.036);
        sq.connect(bp).connect(env).connect(out);
        sq.start(now, 0.05, 0.04);
      }
      // 2. Subtle muted double-pip tone ONLY for direct-LOS first contact (restrained, non-arcade)
      if (kind === 'contact') {
        const pip = this._track(ctx.createOscillator(), this._sfxNodes);
        pip.type = 'sine';
        pip.frequency.setValueAtTime(1180, now + 0.012);
        pip.frequency.exponentialRampToValueAtTime(920, now + 0.068);
        const pEnv = ctx.createGain();
        pEnv.gain.setValueAtTime(0.0006, now + 0.012);
        pEnv.gain.linearRampToValueAtTime(0.028, now + 0.018);
        pEnv.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);
        pip.connect(pEnv).connect(out);
        pip.start(now + 0.012);
        pip.stop(now + 0.082);
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * «Эхо переулка»: muffled wall-occluded stereo footsteps behind a solid urban wall (0 external assets).
   * Strictly gated on mute & tracked in `this._sfxNodes` for instant cleanup on resetMatch()/stopAll().
   */
  playAlleyEchoFootsteps(pan = 0, distTiles = 1.5) {
    if (this.muted || this.audioMode === 'off') return false;
    this._alleyEchoAudioCount = (this._alleyEchoAudioCount || 0) + 1;
    const ctx = this._ensureReady();
    if (!ctx) return true;
    try {
      const now = ctx.currentTime || 0;
      const baseOut = this.sfxBus || this.masterGain || ctx.destination;
      let out = baseOut;
      if (typeof ctx.createStereoPanner === 'function') {
        const panner = ctx.createStereoPanner();
        panner.pan.setValueAtTime(Math.max(-0.82, Math.min(0.82, Number(pan) || 0)), now);
        panner.connect(baseOut);
        out = panner;
      }
      const distGain = distTiles <= 1.2 ? 1.0 : 0.78;
      // 3 muted gravel/concrete footfalls behind masonry wall (warm lowpass occlusion 420-520 Hz)
      const offsets = [0.0, 0.19, 0.38];
      for (let i = 0; i < offsets.length; i++) {
        const t0 = now + offsets[i];
        if (this.noiseBuffer) {
          const src = this._track(ctx.createBufferSource(), this._sfxNodes);
          src.buffer = this.noiseBuffer;
          const lp = ctx.createBiquadFilter();
          lp.type = 'lowpass';
          lp.frequency.setValueAtTime(420 + (i % 2) * 85, t0);
          lp.Q.setValueAtTime(1.35, t0);
          const env = ctx.createGain();
          const peak = (0.068 - i * 0.008) * distGain;
          env.gain.setValueAtTime(0.0006, t0);
          env.gain.linearRampToValueAtTime(peak, t0 + 0.018);
          env.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.115);
          src.connect(lp).connect(env).connect(out);
          src.start(t0, 0.12 + i * 0.19, 0.13);
        }
        const thud = this._track(ctx.createOscillator(), this._sfxNodes);
        thud.type = 'sine';
        thud.frequency.setValueAtTime(84 - i * 4, t0);
        thud.frequency.exponentialRampToValueAtTime(46, t0 + 0.09);
        const tEnv = ctx.createGain();
        tEnv.gain.setValueAtTime(0.0005, t0);
        tEnv.gain.linearRampToValueAtTime(0.038 * distGain, t0 + 0.012);
        tEnv.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.095);
        thud.connect(tEnv).connect(out);
        thud.start(t0);
        thud.stop(t0 + 0.105);
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Micro-ritual «Сектор чист» / Sector Clear: dry tactical radio squelch + crisp ascending double-pip (0 external assets).
   * Strictly gated on mute & tracked in `this._sfxNodes` for instant cleanup on resetMatch()/stopAll().
   */
  playSectorClearChirp() {
    if (this.muted || this.audioMode === 'off') return false;
    this._sectorClearAudioCount = (this._sectorClearAudioCount || 0) + 1;
    const ctx = this._ensureReady();
    if (!ctx) return true;
    try {
      const now = ctx.currentTime || 0;
      const out = this.sfxBus || this.masterGain || ctx.destination;
      // 1. Dry radio squelch burst (~34ms)
      if (this.noiseBuffer) {
        const sq = this._track(ctx.createBufferSource(), this._sfxNodes);
        sq.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1950, now);
        bp.Q.setValueAtTime(2.6, now);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0006, now);
        env.gain.linearRampToValueAtTime(0.036, now + 0.005);
        env.gain.exponentialRampToValueAtTime(0.0001, now + 0.036);
        sq.connect(bp).connect(env).connect(out);
        sq.start(now, 0.08, 0.042);
      }
      // 2. Crisp restrained tactical clear double-chirp (960 Hz -> 1220 Hz)
      const tones = [
        { t: 0.022, f0: 960, f1: 980, dur: 0.055 },
        { t: 0.092, f0: 1220, f1: 1250, dur: 0.068 }
      ];
      for (let i = 0; i < tones.length; i++) {
        const tn = tones[i];
        const osc = this._track(ctx.createOscillator(), this._sfxNodes);
        osc.type = 'sine';
        osc.frequency.setValueAtTime(tn.f0, now + tn.t);
        osc.frequency.exponentialRampToValueAtTime(tn.f1, now + tn.t + tn.dur);
        const env = ctx.createGain();
        env.gain.setValueAtTime(0.0005, now + tn.t);
        env.gain.linearRampToValueAtTime(0.028, now + tn.t + 0.008);
        env.gain.exponentialRampToValueAtTime(0.0001, now + tn.t + tn.dur);
        osc.connect(env).connect(out);
        osc.start(now + tn.t);
        osc.stop(now + tn.t + tn.dur + 0.01);
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Toggle "lower-world" Squad Cam audio atmosphere:
   * applies a gentle low-pass filter (780 Hz) & attenuation to distant/ambient layers & urban reverb tails,
   * while keeping close gunshots (sfxBus) and tactical radio (radioBus) crisp and clear.
   */
  setSquadCamFilter(active, immediate = false) {
    const on = Boolean(active);
    const targetHz = on ? 780 : 18000;
    const targetAmbScale = on ? 0.62 : 1.0;
    const targetRevSend = on ? 0.68 : 1.0;
    this._squadCamFilterActive = on;
    this._squadCamCutoffHz = targetHz;
    this._squadCamAmbientGainScale = targetAmbScale;

    if (!this.ctx) return this.getSquadCamAudioState();
    const now = this.ctx.currentTime || 0;
    const tau = immediate ? 0.005 : 0.14;
    try {
      if (this._squadAmbientLpf?.frequency) {
        this._squadAmbientLpf.frequency.cancelScheduledValues?.(now);
        if (immediate) this._squadAmbientLpf.frequency.setValueAtTime(targetHz, now);
        else this._squadAmbientLpf.frequency.setTargetAtTime(targetHz, now, tau);
      }
      if (this.ambientBus?.gain) {
        const gVal = AMBIENT_BED_GAIN * targetAmbScale;
        this.ambientBus.gain.cancelScheduledValues?.(now);
        if (immediate) this.ambientBus.gain.setValueAtTime(gVal, now);
        else this.ambientBus.gain.setTargetAtTime(gVal, now, tau);
      }
      if (this._urbanReverbSend?.gain) {
        this._urbanReverbSend.gain.cancelScheduledValues?.(now);
        if (immediate) this._urbanReverbSend.gain.setValueAtTime(targetRevSend, now);
        else this._urbanReverbSend.gain.setTargetAtTime(targetRevSend, now, tau);
      }
    } catch {
      // ignore WebAudio scheduling edge cases in headless contexts
    }
    return this.getSquadCamAudioState();
  }

  getSquadCamAudioState() {
    return {
      active: Boolean(this._squadCamFilterActive),
      cutoffHz: this._squadCamCutoffHz || 18000,
      ambientGainScale: this._squadCamAmbientGainScale ?? 1.0,
      nodeReady: Boolean(this._squadAmbientLpf),
      labyrinthAmbientActive: Boolean(this._labyrinthAmbientActive),
      labyrinthAmbientWanted: Boolean(this._labyrinthAmbientWanted),
      horizonRumbleCount: this._horizonRumbleCount || 0,
      diveSfxCount: this._diveSfxCount || 0,
      diveSfxBlockedByMuteCount: this._diveSfxBlockedByMuteCount || 0,
      lastDiveSfxDurationSec: this._lastDiveSfxDurationSec || 0,
      footstepCount: this._footstepCount || 0,
      garrisonStepCount: this._garrisonStepCount || 0,
      footstepBlockedByMuteCount: this._footstepBlockedByMuteCount || 0,
      lastFootstepKind: this._lastFootstepKind || null,
      contactFocusTickCount: this._contactFocusTickCount || 0,
      sectorTickCount: this._sectorTickCount || 0,
      canyonSilenceActive: Boolean(this._canyonSilenceActive),
      canyonWindCutoffHz: this._canyonWindCutoffHz || 1600,
      breathingActive: Boolean(this._breathingActive && !this.muted && this.audioMode !== 'off'),
      breathBpm: this._canyonAudioActive ? (this._breathBpm || 15.0) : 0,
      breathStressLevel: this._canyonStressLevel || 0,
      breathCycleCount: this._breathCycleCount || 0,
      breathBlockedByMuteCount: this._breathBlockedByMuteCount || 0,
      radioStaticActive: Boolean(this._radioStaticActive && !this.muted && this.audioMode !== 'off'),
      radioStaticLevel: +(this._radioStaticLevel || 0).toFixed(3),
      radioStaticEnemyDist: this._radioStaticEnemyDist ?? null,
      radioStaticBurstCount: this._radioStaticBurstCount || 0,
      radioStaticBlockedByMuteCount: this._radioStaticBlockedByMuteCount || 0,
      weaponSwapAudioCount: this._weaponSwapAudioCount || 0,
      weaponSwapBlockedByMuteCount: this._weaponSwapBlockedByMuteCount || 0,
      lastWeaponSwapKind: this._lastWeaponSwapKind || null,
      muted: Boolean(this.muted || this.audioMode === 'off')
    };
  }

  /**
   * Procedural tactical weapon-swap SFX (~140ms, 100% Web Audio API, cdnHits=0, strictly respects mute):
   * - 'mg' / 'cannon' / 'autocannon': crisp metallic bolt rack double-click
   * - 'grenade' / 'smoke': dull tactical pouch thud + safety-pin metallic tick
   * - 'rpg' / 'manpads': heavy hollow launcher tube clunk + sight latch click
   * - 'knife': dry steel blade draw shimmer ring
   */
  playWeaponSwap(weaponKind = 'mg', pan = 0) {
    const kind = String(weaponKind || 'mg');
    this._lastWeaponSwapKind = kind;
    if (this.muted || this.audioMode === 'off' || this._bgSuspended) {
      this._weaponSwapBlockedByMuteCount = (this._weaponSwapBlockedByMuteCount || 0) + 1;
      return false;
    }
    this._weaponSwapAudioCount = (this._weaponSwapAudioCount || 0) + 1;
    const ctx = this._ensureReady();
    if (!ctx) return true;
    try {
      const now = ctx.currentTime || 0;
      const dest = this.sfxBus || this.masterGain || ctx.destination;
      const panner = typeof ctx.createStereoPanner === 'function' ? ctx.createStereoPanner() : null;
      if (panner) {
        panner.pan.setValueAtTime(Math.max(-0.8, Math.min(0.8, Number(pan) || 0)), now);
        panner.connect(dest);
      }
      const out = panner || dest;

      if (kind === 'knife') {
        // Dry steel blade draw ring (high-Q metallic dual harmonic sweep + subtle scabbard hiss)
        const o1 = this._track(ctx.createOscillator(), this._sfxNodes);
        const o2 = this._track(ctx.createOscillator(), this._sfxNodes);
        o1.type = 'triangle';
        o2.type = 'sine';
        o1.frequency.setValueAtTime(3250, now);
        o1.frequency.exponentialRampToValueAtTime(4180, now + 0.095);
        o2.frequency.setValueAtTime(4920, now);
        o2.frequency.exponentialRampToValueAtTime(5640, now + 0.11);
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0001, now);
        g.gain.linearRampToValueAtTime(0.095, now + 0.012);
        g.gain.exponentialRampToValueAtTime(0.0001, now + 0.13);
        o1.connect(g);
        o2.connect(g);
        g.connect(out);
        o1.start(now); o1.stop(now + 0.14);
        o2.start(now); o2.stop(now + 0.14);
      } else if (kind === 'rpg' || kind === 'manpads') {
        // Heavy hollow metal launcher tube clunk + mechanical latch snap
        const body = this._track(ctx.createOscillator(), this._sfxNodes);
        body.type = 'triangle';
        body.frequency.setValueAtTime(215, now);
        body.frequency.exponentialRampToValueAtTime(118, now + 0.085);
        const bg = ctx.createGain();
        bg.gain.setValueAtTime(0.0001, now);
        bg.gain.linearRampToValueAtTime(0.24, now + 0.008);
        bg.gain.exponentialRampToValueAtTime(0.0001, now + 0.105);
        body.connect(bg).connect(out);
        body.start(now); body.stop(now + 0.115);

        const latch = this._track(ctx.createOscillator(), this._sfxNodes);
        latch.type = 'square';
        latch.frequency.setValueAtTime(880, now + 0.062);
        latch.frequency.exponentialRampToValueAtTime(520, now + 0.092);
        const lg = ctx.createGain();
        lg.gain.setValueAtTime(0.0001, now + 0.062);
        lg.gain.linearRampToValueAtTime(0.085, now + 0.068);
        lg.gain.exponentialRampToValueAtTime(0.0001, now + 0.102);
        latch.connect(lg).connect(out);
        latch.start(now + 0.062); latch.stop(now + 0.11);
      } else if (kind === 'grenade' || kind === 'smoke') {
        // Dull pouch/canister clack + metallic safety-pin tick
        const thud = this._track(ctx.createOscillator(), this._sfxNodes);
        thud.type = 'sine';
        thud.frequency.setValueAtTime(480, now);
        thud.frequency.exponentialRampToValueAtTime(240, now + 0.055);
        const tg = ctx.createGain();
        tg.gain.setValueAtTime(0.0001, now);
        tg.gain.linearRampToValueAtTime(0.16, now + 0.006);
        tg.gain.exponentialRampToValueAtTime(0.0001, now + 0.062);
        thud.connect(tg).connect(out);
        thud.start(now); thud.stop(now + 0.07);

        const pin = this._track(ctx.createOscillator(), this._sfxNodes);
        pin.type = 'triangle';
        pin.frequency.setValueAtTime(2680, now + 0.044);
        pin.frequency.exponentialRampToValueAtTime(1920, now + 0.078);
        const pg = ctx.createGain();
        pg.gain.setValueAtTime(0.0001, now + 0.044);
        pg.gain.linearRampToValueAtTime(0.09, now + 0.049);
        pg.gain.exponentialRampToValueAtTime(0.0001, now + 0.088);
        pin.connect(pg).connect(out);
        pin.start(now + 0.044); pin.stop(now + 0.095);
      } else {
        // MG / Rifle / Cannon / Autocannon: crisp metallic bolt-rack double-click
        const b1 = this._track(ctx.createOscillator(), this._sfxNodes);
        b1.type = 'square';
        b1.frequency.setValueAtTime(1950, now);
        b1.frequency.exponentialRampToValueAtTime(1120, now + 0.032);
        const g1 = ctx.createGain();
        g1.gain.setValueAtTime(0.0001, now);
        g1.gain.linearRampToValueAtTime(0.09, now + 0.005);
        g1.gain.exponentialRampToValueAtTime(0.0001, now + 0.038);
        b1.connect(g1).connect(out);
        b1.start(now); b1.stop(now + 0.042);

        const b2 = this._track(ctx.createOscillator(), this._sfxNodes);
        b2.type = 'triangle';
        b2.frequency.setValueAtTime(1420, now + 0.056);
        b2.frequency.exponentialRampToValueAtTime(760, now + 0.098);
        const g2 = ctx.createGain();
        g2.gain.setValueAtTime(0.0001, now + 0.056);
        g2.gain.linearRampToValueAtTime(0.12, now + 0.062);
        g2.gain.exponentialRampToValueAtTime(0.0001, now + 0.108);
        b2.connect(g2).connect(out);
        b2.start(now + 0.056); b2.stop(now + 0.115);

        if (this.noiseBuffer) {
          const ns = this._track(ctx.createBufferSource(), this._sfxNodes);
          ns.buffer = this.noiseBuffer;
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(2400, now + 0.045);
          bp.Q.setValueAtTime(2.5, now + 0.045);
          const ng = ctx.createGain();
          ng.gain.setValueAtTime(0.0001, now + 0.045);
          ng.gain.linearRampToValueAtTime(0.075, now + 0.054);
          ng.gain.exponentialRampToValueAtTime(0.0001, now + 0.095);
          ns.connect(bp).connect(ng).connect(out);
          ns.start(now + 0.045); ns.stop(now + 0.10);
        }
      }
      return true;
    } catch {
      return false;
    }
  }

  /**
   * Acoustic contrast in narrow stone canyons ("viscous silence" wind LPF)
   * + procedural quiet tactical soldier breathing + Silent Hill proximity radio static (100% Web Audio API, cdnHits=0).
   * Calm silence: ~15 breaths/min; combat stress: ~24-28 breaths/min.
   * Proximity radio static: wakes softly when an alive enemy is within 1-2 tiles (even behind solid walls, zero fog reveal),
   * intensifies at 1 tile vs 2 tiles, and fades to 0 when no enemy is within 2 tiles.
   * Strictly bound to mute, exitSquadCam(), stopAll(), and resetMatch().
   */
  setCanyonAtmosphereAudio(active, canyonFactor = 0, stressLevel = 0, immediate = false, proximityThreat = 0, enemyDist = null) {
    const on = Boolean(active);
    const cf = Math.max(0, Math.min(1, Number(canyonFactor) || 0));
    const stress = Math.max(0, Math.min(1, Number(stressLevel) || 0));
    const threat = on ? Math.max(0, Math.min(1, Number(proximityThreat) || 0)) : 0;
    const silenceOn = on && cf > 0.45;
    const canyonNorm = silenceOn ? Math.min(1, (cf - 0.45) / 0.55) : 0;
    const targetWindHz = silenceOn ? Math.round(620 - 280 * canyonNorm) : 1600;
    const targetBpm = on ? +(15.0 + 13.0 * stress).toFixed(1) : 0;

    this._canyonAudioActive = on;
    this._canyonFactorAudio = +cf.toFixed(3);
    this._canyonStressLevel = +stress.toFixed(3);
    this._canyonSilenceActive = silenceOn;
    this._canyonWindCutoffHz = targetWindHz;
    this._breathBpm = targetBpm;
    this._radioStaticThreatWanted = +threat.toFixed(3);
    this._radioStaticEnemyDist = (on && threat > 0.05 && Number.isFinite(enemyDist)) ? enemyDist : null;

    if (!this._breathNodes) this._breathNodes = new Set();
    if (!this._radioStaticNodes) this._radioStaticNodes = new Set();

    // Smoothly muffle canyon wind into acoustic "vacuum" before ambush without altering setSquadCamFilter's 780 Hz bus!
    if (this.ctx) {
      const now = this.ctx.currentTime || 0;
      const tau = immediate ? 0.008 : 0.22;
      try {
        if (this._canyonWindLpf?.frequency) {
          this._canyonWindLpf.frequency.cancelScheduledValues?.(now);
          if (immediate) this._canyonWindLpf.frequency.setValueAtTime(targetWindHz, now);
          else this._canyonWindLpf.frequency.setTargetAtTime(targetWindHz, now, tau);
        }
        if (this._labyrinthGain?.gain && this._labyrinthAmbientActive) {
          const targetLabGain = silenceOn ? (0.16 * (1.0 - 0.24 * canyonNorm)) : 0.16;
          this._labyrinthGain.gain.cancelScheduledValues?.(now);
          if (immediate) this._labyrinthGain.gain.setValueAtTime(targetLabGain, now);
          else this._labyrinthGain.gain.setTargetAtTime(targetLabGain, now, tau);
        }
      } catch {
        // ignore headless WebAudio scheduling edge cases
      }
    }

    if (!on) {
      this._stopTacticalBreathing(immediate);
      this._stopProximityRadioStatic(immediate);
      return this.getCanyonAudioState();
    }

    if (this.muted || this.audioMode === 'off' || this._bgSuspended) {
      this._breathBlockedByMuteCount = (this._breathBlockedByMuteCount || 0) + 1;
      if (threat > 0.05) {
        this._radioStaticBlockedByMuteCount = (this._radioStaticBlockedByMuteCount || 0) + 1;
      }
      this._stopTacticalBreathing(true);
      this._stopProximityRadioStatic(true);
      return this.getCanyonAudioState();
    }

    const wasBreathing = Boolean(this._breathingActive);
    this._breathingActive = true;
    if (!wasBreathing || !this._breathTimer) {
      this._scheduleNextBreathCycle(140);
    }

    // Silent Hill proximity radio static (active ONLY when an enemy is within 1-2 tiles)
    this._updateProximityRadioStatic(threat, immediate);
    return this.getCanyonAudioState();
  }

  _updateProximityRadioStatic(threat, immediate = false) {
    const level = Math.max(0, Math.min(1, Number(threat) || 0));
    if (level <= 0.05 || !this._canyonAudioActive || this.muted || this.audioMode === 'off' || this._bgSuspended) {
      this._stopProximityRadioStatic(immediate);
      return;
    }
    const wasActive = Boolean(this._radioStaticActive);
    this._radioStaticActive = true;
    this._radioStaticLevel = +level.toFixed(3);

    const ctx = this._ensureReady();
    if (ctx && this.noiseBuffer) {
      const now = ctx.currentTime || 0;
      const targetGain = 0.012 + level * 0.028; // quiet analog hiss at 2 tiles -> stronger anxious crackle at 1 tile
      try {
        if (!this._radioStaticGain || this._radioStaticNodes.size === 0) {
          this._stopBucket(this._radioStaticNodes);
          const bus = ctx.createGain();
          bus.gain.setValueAtTime(0.0001, now);
          bus.connect(this.masterGain || ctx.destination);
          this._radioStaticGain = bus;

          const src = this._track(ctx.createBufferSource(), this._radioStaticNodes);
          src.buffer = this.noiseBuffer;
          src.loop = true;

          const hp = ctx.createBiquadFilter();
          hp.type = 'highpass';
          hp.frequency.setValueAtTime(920, now);

          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(2150, now);
          bp.Q.setValueAtTime(1.85, now);

          // Uneven analog signal-drop modulation (subtle radio carrier flutter)
          const lfo = this._track(ctx.createOscillator(), this._radioStaticNodes);
          lfo.type = 'triangle';
          lfo.frequency.setValueAtTime(1.8 + level * 2.4, now);
          const lfoGain = ctx.createGain();
          lfoGain.gain.setValueAtTime(0.28, now);
          const modGain = ctx.createGain();
          modGain.gain.setValueAtTime(0.72, now);
          lfo.connect(lfoGain).connect(modGain.gain);
          lfo.start(now);

          src.connect(hp).connect(bp).connect(modGain).connect(bus);
          src.start(now);
        }
        this._radioStaticGain.gain.cancelScheduledValues?.(now);
        if (immediate) this._radioStaticGain.gain.setValueAtTime(targetGain, now);
        else this._radioStaticGain.gain.setTargetAtTime(targetGain, now, 0.16);
      } catch {
        // ignore headless WebAudio edge cases
      }
    }

    if (!wasActive || !this._radioStaticTimer) {
      this._scheduleNextRadioStaticBurst(110);
    }
  }

  _stopProximityRadioStatic(immediate = false) {
    this._radioStaticActive = false;
    this._radioStaticLevel = 0;
    if (this._radioStaticTimer) {
      clearTimeout(this._radioStaticTimer);
      this._radioStaticTimer = null;
    }
    if (this._radioStaticGain && this.ctx) {
      const now = this.ctx.currentTime || 0;
      try {
        this._radioStaticGain.gain.cancelScheduledValues?.(now);
        if (immediate) {
          this._radioStaticGain.gain.setValueAtTime(0.0001, now);
        } else {
          this._radioStaticGain.gain.setTargetAtTime(0.0001, now, 0.08);
        }
      } catch {
        // ignore
      }
    }
    if (this._radioStaticNodes) {
      this._stopBucket(this._radioStaticNodes);
    }
    this._radioStaticGain = null;
  }

  _scheduleNextRadioStaticBurst(delayMs = null) {
    if (this._radioStaticTimer) {
      clearTimeout(this._radioStaticTimer);
      this._radioStaticTimer = null;
    }
    if (!this._canyonAudioActive || !this._radioStaticActive || this.muted || this.audioMode === 'off' || this._bgSuspended) {
      this._radioStaticActive = false;
      return;
    }
    const lvl = Math.max(0.1, Math.min(1, this._radioStaticLevel || 0.5));
    const baseMs = Math.round(1350 - lvl * 780); // ~920ms at 2 tiles, ~570ms at 1 tile
    const jitter = ((this._radioStaticBurstCount || 0) * 137) % 260;
    const waitMs = delayMs != null ? Math.max(30, Math.round(delayMs)) : (baseMs + jitter);
    this._radioStaticTimer = setTimeout(() => {
      this._radioStaticTimer = null;
      if (!this._canyonAudioActive || !this._radioStaticActive || this.muted || this.audioMode === 'off' || this._bgSuspended) {
        this._radioStaticActive = false;
        return;
      }
      this._playRadioStaticCrackle();
      this._scheduleNextRadioStaticBurst();
    }, waitMs);
  }

  _playRadioStaticCrackle() {
    if (this.muted || this.audioMode === 'off' || this._bgSuspended) {
      this._radioStaticBlockedByMuteCount = (this._radioStaticBlockedByMuteCount || 0) + 1;
      return false;
    }
    this._radioStaticBurstCount = (this._radioStaticBurstCount || 0) + 1;
    const ctx = this._ensureReady();
    if (!ctx || !this.noiseBuffer) return true;
    try {
      const now = ctx.currentTime || 0;
      const lvl = Math.max(0.1, Math.min(1, this._radioStaticLevel || 0.5));
      const dur = 0.024 + lvl * 0.036;
      const out = this.masterGain || ctx.destination;

      const src = this._track(ctx.createBufferSource(), this._radioStaticNodes);
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1750 + ((this._radioStaticBurstCount * 313) % 1400), now);
      bp.Q.setValueAtTime(2.6, now);
      const g = ctx.createGain();
      const peak = 0.018 + lvl * 0.034;
      g.gain.setValueAtTime(0.0001, now);
      g.gain.linearRampToValueAtTime(peak, now + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      src.connect(bp).connect(g).connect(out);
      src.start(now);
      src.stop(now + dur + 0.015);
      return true;
    } catch {
      return false;
    }
  }

  _stopTacticalBreathing(_immediate = false) {
    this._breathingActive = false;
    if (this._breathTimer) {
      clearTimeout(this._breathTimer);
      this._breathTimer = null;
    }
    if (this._breathNodes) {
      this._stopBucket(this._breathNodes);
    }
  }

  _scheduleNextBreathCycle(delayMs = null) {
    if (this._breathTimer) {
      clearTimeout(this._breathTimer);
      this._breathTimer = null;
    }
    if (!this._canyonAudioActive || !this._breathingActive || this.muted || this.audioMode === 'off' || this._bgSuspended) {
      this._breathingActive = false;
      return;
    }
    const bpm = Math.max(12, Math.min(32, this._breathBpm || 15.0));
    const cycleMs = Math.round(60000 / bpm);
    const waitMs = delayMs != null ? Math.max(25, Math.round(delayMs)) : cycleMs;
    this._breathTimer = setTimeout(() => {
      this._breathTimer = null;
      if (!this._canyonAudioActive || !this._breathingActive || this.muted || this.audioMode === 'off' || this._bgSuspended) {
        this._breathingActive = false;
        return;
      }
      this._playProceduralBreathCycle();
      this._scheduleNextBreathCycle();
    }, waitMs);
  }

  _playProceduralBreathCycle() {
    if (this.muted || this.audioMode === 'off' || this._bgSuspended) {
      this._breathBlockedByMuteCount = (this._breathBlockedByMuteCount || 0) + 1;
      return false;
    }
    this._breathCycleCount = (this._breathCycleCount || 0) + 1;
    const ctx = this._ensureReady();
    if (!ctx || !this.noiseBuffer) return true;
    try {
      const now = ctx.currentTime || 0;
      const stress = Math.max(0, Math.min(1, this._canyonStressLevel || 0));
      const bpm = Math.max(12, Math.min(32, this._breathBpm || 15.0));
      const cycleSec = 60.0 / bpm;
      const inhaleDur = Math.min(1.15, Math.max(0.42, cycleSec * 0.34));
      const pauseDur = Math.min(0.28, Math.max(0.08, cycleSec * 0.08));
      const exhaleDur = Math.min(1.45, Math.max(0.48, cycleSec * 0.42));
      const baseGain = 0.024 + stress * 0.026;
      const out = this.masterGain || ctx.destination;

      // Soft organic inhale (bandpass-filtered air noise)
      const inSrc = this._track(ctx.createBufferSource(), this._breathNodes);
      inSrc.buffer = this.noiseBuffer;
      const inBp = ctx.createBiquadFilter();
      inBp.type = 'bandpass';
      inBp.frequency.setValueAtTime(560 + stress * 240, now);
      inBp.Q.setValueAtTime(2.4 + stress * 0.5, now);
      const inGain = ctx.createGain();
      inGain.gain.setValueAtTime(0.0001, now);
      inGain.gain.linearRampToValueAtTime(baseGain * 0.85, now + inhaleDur * 0.48);
      inGain.gain.exponentialRampToValueAtTime(0.0001, now + inhaleDur);
      inSrc.connect(inBp).connect(inGain).connect(out);
      inSrc.start(now);
      inSrc.stop(now + inhaleDur + 0.03);

      // Warm quiet exhale (slightly lower formant)
      const exStart = now + inhaleDur + pauseDur;
      const exSrc = this._track(ctx.createBufferSource(), this._breathNodes);
      exSrc.buffer = this.noiseBuffer;
      const exBp = ctx.createBiquadFilter();
      exBp.type = 'bandpass';
      exBp.frequency.setValueAtTime(430 + stress * 190, exStart);
      exBp.frequency.exponentialRampToValueAtTime(320 + stress * 120, exStart + exhaleDur);
      exBp.Q.setValueAtTime(2.1, exStart);
      const exGain = ctx.createGain();
      exGain.gain.setValueAtTime(0.0001, exStart);
      exGain.gain.linearRampToValueAtTime(baseGain, exStart + exhaleDur * 0.24);
      exGain.gain.exponentialRampToValueAtTime(0.0001, exStart + exhaleDur);
      exSrc.connect(exBp).connect(exGain).connect(out);
      exSrc.start(exStart);
      exSrc.stop(exStart + exhaleDur + 0.04);

      // Rare subtle tactical fabric/rig creak every 4th breath cycle (0 external files!)
      if ((this._breathCycleCount % 4) === 0) {
        const rustleAt = now + inhaleDur * 0.35;
        const rSrc = this._track(ctx.createBufferSource(), this._breathNodes);
        rSrc.buffer = this.noiseBuffer;
        const rBp = ctx.createBiquadFilter();
        rBp.type = 'bandpass';
        rBp.frequency.setValueAtTime(1380, rustleAt);
        rBp.Q.setValueAtTime(3.2, rustleAt);
        const rGain = ctx.createGain();
        rGain.gain.setValueAtTime(0.0001, rustleAt);
        rGain.gain.linearRampToValueAtTime(0.011 + stress * 0.006, rustleAt + 0.025);
        rGain.gain.exponentialRampToValueAtTime(0.0001, rustleAt + 0.095);
        rSrc.connect(rBp).connect(rGain).connect(out);
        rSrc.start(rustleAt);
        rSrc.stop(rustleAt + 0.11);
      }
      return true;
    } catch {
      return false;
    }
  }

  getCanyonAudioState() {
    return {
      active: Boolean(this._canyonAudioActive),
      canyonFactor: this._canyonFactorAudio || 0,
      silenceFilterActive: Boolean(this._canyonSilenceActive),
      windCutoffHz: this._canyonWindCutoffHz || 1600,
      breathingActive: Boolean(this._breathingActive && !this.muted && this.audioMode !== 'off'),
      stressLevel: this._canyonStressLevel || 0,
      breathBpm: this._canyonAudioActive ? (this._breathBpm || 15.0) : 0,
      breathCycleCount: this._breathCycleCount || 0,
      breathBlockedByMuteCount: this._breathBlockedByMuteCount || 0,
      radioStaticActive: Boolean(this._radioStaticActive && !this.muted && this.audioMode !== 'off'),
      radioStaticLevel: +(this._radioStaticLevel || 0).toFixed(3),
      radioStaticEnemyDist: this._radioStaticEnemyDist ?? null,
      radioStaticBurstCount: this._radioStaticBurstCount || 0,
      radioStaticBlockedByMuteCount: this._radioStaticBlockedByMuteCount || 0,
      weaponSwapAudioCount: this._weaponSwapAudioCount || 0,
      weaponSwapBlockedByMuteCount: this._weaponSwapBlockedByMuteCount || 0,
      lastWeaponSwapKind: this._lastWeaponSwapKind || null,
      muted: Boolean(this.muted || this.audioMode === 'off')
    };
  }

  /**
   * Immediately cut scheduled transient combat/salvo SFX without stopping ambient or UI readiness.
   * Called on resetMatch() / scenario switch so in-flight artillery cascades never bleed into the next match.
   */
  stopTransientSfx() {
    for (const id of this._timers) clearTimeout(id);
    this._timers.clear();
    this._stopBucket(this._sfxNodes);
    this.stopDiveSfx();
    this.setSquadCamFilter(false, true);
    this.setLabyrinthAmbient(false, true);
    this.setCanyonAtmosphereAudio(false, 0, 0, true, 0, null);
    this._breathCycleCount = 0;
    this._radioStaticBurstCount = 0;
    this._weaponSwapAudioCount = 0;
    this._alleyEchoAudioCount = 0;
    this._sectorClearAudioCount = 0;
  }

  /**
   * Hard cleanup of ALL transient SFX, camera audio, radio voice, timers, and ambient layers.
   */
  stopAll() {
    for (const id of this._timers) clearTimeout(id);
    this._timers.clear();
    this._sfxCooldowns.clear();
    this.stopRadioVoice();
    this.stopCamAudio();
    this.stopDiveSfx();
    this._stopBucket(this._sfxNodes);
    this.setSquadCamFilter(false, true);
    this.setLabyrinthAmbient(false, true);
    this.setCanyonAtmosphereAudio(false, 0, 0, true, 0, null);
    this._breathCycleCount = 0;
    this._radioStaticBurstCount = 0;
    this._weaponSwapAudioCount = 0;
    this._horizonRumbleCount = 0;
    this._alleyEchoAudioCount = 0;
    this._sectorClearAudioCount = 0;
    this.stopAmbient();
    this._stopMusic(0.02);
  }

  /**
   * Diagnostic count of live scheduled audio nodes.
   */
  getActiveNodeCount() {
    return this._sfxNodes.size
      + this._camNodes.size
      + this._ambientNodes.size
      + this._ambSampleNodes.size
      + this._musicNodes.size
      + this._radioNodes.size
      + (this._breathNodes?.size || 0)
      + (this._radioStaticNodes?.size || 0);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 1. FRONTLINE AMBIENCE (-28 dB Urban Wind, Distant Artillery, Generator)
  // ═══════════════════════════════════════════════════════════════════════

  startAmbient(weather = 'clear') {
    this._ambientWeather = weather || 'clear';
    if (this._ambientActive && (this._ambientNodes.size > 0 || this._ambSampleActive)) return;
    this._ambientActive = true;
    if (this.muted || this.audioMode === 'off') return;
    if (!this._startSampleAmbience()) {
      this._spawnAmbientLayers(this._ambientWeather);
    }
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
    if (this._crackleTimer) {
      clearTimeout(this._crackleTimer);
      this._crackleTimer = null;
    }

    const now = ctx.currentTime;
    const isWindy = weather === 'fog_wind' || weather === 'winter_frost' || weather === 'mud_thaw';

    // Layer A: Subtle -28 dB urban frontline wind bed (LFO-swept bandpass noise)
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
    windGain.gain.linearRampToValueAtTime(isWindy ? 0.036 : 0.024, now + 0.9);

    windSrc.connect(windBp);
    windBp.connect(windGain);
    windGain.connect(this.ambientBus);
    windLfo.start(now);
    windSrc.start(now);

    // Layer B: Quiet field diesel-generator hum (52 Hz + 104 Hz soft filtered drone)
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
    genGain.gain.linearRampToValueAtTime(0.020, now + 1.1);

    genOsc.connect(genLp);
    genHarm.connect(genLp);
    genLp.connect(genGain);
    genGain.connect(this.ambientBus);
    genOsc.start(now);
    genHarm.start(now);

    // Layer C: Occasional distant artillery rumble on the horizon (every 9-16s, stereo panned)
    const scheduleRumble = () => {
      if (!this._ambientActive) return;
      const nextMs = 9000 + Math.random() * 7500;
      this._rumbleTimer = setTimeout(() => {
        this._rumbleTimer = null;
        if (!this._ambientActive) return;
        if (!this.muted && this.audioMode !== 'off' && !this._bgSuspended) {
          this._playDistantHorizonRumble((Math.random() * 1.4) - 0.7);
        }
        scheduleRumble();
      }, nextMs);
    };
    scheduleRumble();

    // Layer D: Barely-audible night streetlamp electrical ballast hum (100 Hz + 200 Hz soft LPF, cdnHits=0!)
    const humOsc1 = this._track(ctx.createOscillator(), this._ambientNodes);
    const humOsc2 = this._track(ctx.createOscillator(), this._ambientNodes);
    const humLp = ctx.createBiquadFilter();
    const humGain = ctx.createGain();
    humOsc1.type = 'sine';
    humOsc1.frequency.value = 100;
    humOsc2.type = 'triangle';
    humOsc2.frequency.value = 200;
    humLp.type = 'lowpass';
    humLp.frequency.value = 260;
    humGain.gain.setValueAtTime(0.0001, now);
    humGain.gain.linearRampToValueAtTime(0.0075, now + 1.2);
    humOsc1.connect(humLp);
    humOsc2.connect(humLp);
    humLp.connect(humGain);
    humGain.connect(this.ambientBus);
    humOsc1.start(now);
    humOsc2.start(now);

    // Layer E: Rare subtle ember/barrel fire crackle pops in night city (strictly respects Mute!)
    const scheduleCrackle = () => {
      if (!this._ambientActive) return;
      const nextMs = 2800 + Math.random() * 3800;
      this._crackleTimer = setTimeout(() => {
        this._crackleTimer = null;
        if (!this._ambientActive) return;
        if (!this.muted && this.audioMode !== 'off' && !this._bgSuspended) {
          this._playSoftFireCrackle((Math.random() * 1.2) - 0.6);
        }
        scheduleCrackle();
      }, nextMs);
    };
    scheduleCrackle();
  }

  /** @private Subtle short procedural wood/barrel ember crackle pop (zero external assets). */
  _playSoftFireCrackle(pan = 0) {
    const ctx = this._ensureReady();
    if (!ctx || !this.noiseBuffer || this.muted || this.audioMode === 'off' || this._bgSuspended) return;
    const now = ctx.currentTime;
    const pops = 1 + (Math.random() < 0.45 ? 1 : 0);
    for (let i = 0; i < pops; i++) {
      const t0 = now + i * (0.045 + Math.random() * 0.07);
      const dur = 0.018 + Math.random() * 0.016;
      const src = this._track(ctx.createBufferSource(), this._ambientNodes);
      src.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 1900 + Math.random() * 1600;
      bp.Q.value = 3.2;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.linearRampToValueAtTime(0.014, t0 + 0.003);
      g.gain.exponentialRampToValueAtTime(0.0004, t0 + dur);
      const out = this._panned(this.ambientBus, pan, t0);
      src.connect(bp);
      bp.connect(g);
      g.connect(out);
      src.start(t0, Math.random() * Math.max(0.1, (this.noiseBuffer.duration || 1.0) - 0.05), dur + 0.01);
    }
  }

  /** @private */
  _playDistantHorizonRumble(pan = 0) {
    const ctx = this._ensureReady();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const dur = 1.25;

    const n = this._track(ctx.createBufferSource(), this._ambientNodes);
    n.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(140, now);
    lp.frequency.exponentialRampToValueAtTime(48, now + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.0001, now);
    g.gain.linearRampToValueAtTime(0.055, now + 0.14);
    g.gain.exponentialRampToValueAtTime(0.0005, now + dur);

    const out = this._panned(this.ambientBus, pan, now);
    n.connect(lp);
    lp.connect(g);
    g.connect(out);
    n.start(now);
    n.stop(now + dur + 0.04);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 2. FPV STRIKE CAM & CRUISE MISSILE AUDIO
  //    Twin-motor rising dive whine -> instant NO SIGNAL white-noise burst ->
  //    0.25s speed-of-sound delay -> deep muffled tank ammo cook-off blast!
  // ═══════════════════════════════════════════════════════════════════════

  playFpvDive({
    isFiber = false,
    inEwZone = false,
    jammed = false,
    durationSec = 3.6,
    contactTimeSec = null,
    pan = 0,
    triggerCookoff = true
  } = {}) {
    const ctx = this._ensureReady();
    if (!ctx) return;

    this.stopCamAudio();
    const now = ctx.currentTime;
    const dur = Math.max(0.65, Math.min(8.5, Number(durationSec) || 3.6));
    const cutTime = Number.isFinite(contactTimeSec) && contactTimeSec > 0.25
      ? Math.min(dur, contactTimeSec)
      : (jammed ? dur * 0.62 : dur);

    const outCam = this._panned(this.camBus, pan * 0.45, now);

    // 1. Twin detuned high-RPM brushless motor whine rising steeply in pitch on terminal dive
    const baseStart = isFiber ? 500 : 410;
    const baseMid = isFiber ? 820 : 690;
    const baseEnd = isFiber ? 1820 : 1580;

    for (const detune of [-16, 19]) {
      const osc = this._track(ctx.createOscillator(), this._camNodes);
      const bp = ctx.createBiquadFilter();
      const g = ctx.createGain();
      osc.type = isFiber ? 'sawtooth' : 'sawtooth';
      osc.detune.value = detune;
      osc.frequency.setValueAtTime(baseStart, now);
      osc.frequency.exponentialRampToValueAtTime(baseMid, now + cutTime * 0.62);
      osc.frequency.exponentialRampToValueAtTime(baseEnd, now + cutTime);

      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(baseStart * 1.9, now);
      bp.frequency.exponentialRampToValueAtTime(baseEnd * 1.38, now + cutTime);
      bp.Q.value = isFiber ? 3.0 : 2.1;

      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(isFiber ? 0.092 : 0.110, now + Math.min(0.16, cutTime * 0.2));
      g.gain.linearRampToValueAtTime(isFiber ? 0.175 : 0.198, Math.max(now + 0.18, now + cutTime - 0.02));
      // Instant carrier cut at contact!
      g.gain.setValueAtTime(0.0001, now + cutTime);

      osc.connect(bp);
      bp.connect(g);
      g.connect(outCam);
      osc.start(now);
      osc.stop(now + cutTime + 0.015);
    }

    // Quadrotor prop-blade chop modulation rising with dive airspeed
    const lfo = this._track(ctx.createOscillator(), this._camNodes);
    const lfoG = ctx.createGain();
    lfo.type = 'square';
    lfo.frequency.setValueAtTime(34, now);
    lfo.frequency.linearRampToValueAtTime(78, now + cutTime);
    lfoG.gain.setValueAtTime(0.018, now);
    lfoG.gain.setValueAtTime(0.0001, now + cutTime);
    lfo.connect(lfoG);
    lfoG.connect(outCam);
    lfo.start(now);
    lfo.stop(now + cutTime + 0.01);

    // EW dome radio static sag bursts (radio-link drones only; fiber-optic stays clean!)
    if ((inEwZone || jammed) && !isFiber && this.noiseBuffer) {
      const bursts = jammed ? 5 : 3;
      for (let i = 0; i < bursts; i++) {
        const bt = now + 0.18 + i * (cutTime / (bursts + 0.9));
        const n = this._track(ctx.createBufferSource(), this._camNodes);
        n.buffer = this.noiseBuffer;
        const hp = ctx.createBiquadFilter();
        hp.type = 'bandpass';
        hp.frequency.setValueAtTime(2150 + i * 310, bt);
        hp.Q.value = 2.4;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.085, bt);
        ng.gain.exponentialRampToValueAtTime(0.001, bt + 0.09);
        n.connect(hp);
        hp.connect(ng);
        ng.connect(outCam);
        n.start(bt);
        n.stop(bt + 0.10);
      }
    }

    // 2. Instant hard cut into crisp analog white noise "NO SIGNAL" burst (0.28s) right on contact!
    const staticDur = 0.28;
    if (this.noiseBuffer) {
      const cutN = this._track(ctx.createBufferSource(), this._sfxNodes);
      cutN.buffer = this.noiseBuffer;
      cutN.loop = true;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(2450, now + cutTime);
      hp.Q.value = 0.85;
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.0001, now);
      cg.gain.setValueAtTime(0.19, now + cutTime);
      cg.gain.setValueAtTime(0.15, now + cutTime + staticDur * 0.72);
      cg.gain.exponentialRampToValueAtTime(0.0008, now + cutTime + staticDur);
      cutN.connect(hp);
      hp.connect(cg);
      cg.connect(this.sfxBus);
      cutN.start(now + cutTime);
      cutN.stop(now + cutTime + staticDur + 0.02);
    }

    // 3. Speed-of-sound 0.22s delay -> deep muffled heavy tank ammo cook-off detonation (-3..-2 dBFS punch)!
    if (triggerCookoff && !jammed) {
      const boomAt = now + cutTime + 0.22;
      const outBoom = this._panned(this.impactBus || this.sfxBus, pan, boomAt);
      this._playSaturatedSubImpact(boomAt, 1.05, 74, 34, 0.44, outBoom);
      this._playCombatBodySnap(boomAt, outBoom, {
        bodyFreqFrom: 300,
        bodyFreqTo: 165,
        bodyDur: 0.34,
        bodyGain: 0.30,
        snapFreq: 1180,
        snapDur: 0.095,
        snapGain: 0.28
      });

      if (this.noiseBuffer) {
        // Muffled internal armor hull blast + roaring turret cook-off flame
        const hull = this._track(ctx.createBufferSource(), this._sfxNodes);
        hull.buffer = this.noiseBuffer;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(780, boomAt);
        lp.frequency.exponentialRampToValueAtTime(115, boomAt + 1.02);
        const hg = ctx.createGain();
        hg.gain.setValueAtTime(0.38, boomAt);
        hg.gain.exponentialRampToValueAtTime(0.001, boomAt + 1.05);
        hull.connect(lp);
        lp.connect(hg);
        hg.connect(outBoom);
        hull.start(boomAt);
        hull.stop(boomAt + 1.08);

        // Secondary ammunition propellant pop + flame hiss (+0.18s)
        const cook = this._track(ctx.createBufferSource(), this._sfxNodes);
        cook.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(980, boomAt + 0.18);
        bp.frequency.exponentialRampToValueAtTime(240, boomAt + 1.25);
        bp.Q.value = 1.2;
        const kg = ctx.createGain();
        kg.gain.setValueAtTime(0.001, boomAt + 0.16);
        kg.gain.linearRampToValueAtTime(0.30, boomAt + 0.23);
        kg.gain.exponentialRampToValueAtTime(0.001, boomAt + 1.32);
        cook.connect(bp);
        bp.connect(kg);
        kg.connect(outBoom);
        cook.start(boomAt + 0.16);
        cook.stop(boomAt + 1.35);
      }
      this._playUrbanEcho(boomAt + 0.08, 0.115, pan);
    }
  }

  /**
   * Cruise missile dry subsonic turbojet roar (filtered broadband jet airflow, zero cartoon whistle!).
   */
  playCruiseWhistle(durationSec = 0.72, pan = 0) {
    const ctx = this._ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = Math.max(0.35, durationSec);
    const out = this._panned(this.sfxBus, pan, now);

    // Filtered broadband turbojet air-shear (ZERO tonal pitch-sweep whistle!)
    if (this.noiseBuffer) {
      const air = this._track(ctx.createBufferSource(), this._sfxNodes);
      air.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(920, now);
      bp.frequency.exponentialRampToValueAtTime(310, now + dur);
      bp.Q.value = 1.9;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, now);
      g.gain.linearRampToValueAtTime(0.20, now + 0.10);
      g.gain.exponentialRampToValueAtTime(0.001, now + dur);
      air.connect(bp);
      bp.connect(g);
      g.connect(out);
      air.start(now);
      air.stop(now + dur + 0.02);

      // Low turbine exhaust rumble
      const low = this._track(ctx.createBufferSource(), this._sfxNodes);
      low.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(210, now);
      lp.frequency.exponentialRampToValueAtTime(95, now + dur);
      const lg = ctx.createGain();
      lg.gain.setValueAtTime(0.001, now);
      lg.gain.linearRampToValueAtTime(0.18, now + 0.12);
      lg.gain.exponentialRampToValueAtTime(0.001, now + dur);
      low.connect(lp);
      lp.connect(lg);
      lg.connect(out);
      low.start(now);
      low.stop(now + dur + 0.02);
    }
  }

  /**
   * @private Dense 4-layer 152mm howitzer battery shot (ZERO cartoon mortar "puk"):
   *   1) Sharp muzzle wave transient (12 ms, highpass + asymmetric WaveShaperNode)
   *   2) Sub-bass chest thump (105 -> 32 Hz over 62 ms)
   *   3) Lower-mid propellant body (220–900 Hz bandpass + soft saturation)
   *   4) Urban canyon roll/echo via in-memory ConvolverNode (1.15 s HF-damped IR)
   */
  _playArtilleryBarrelShot(startTime, pan = 0, pitchMul = 1.0, gainScale = 1.0, noiseOffsetSec = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const out = this._panned(this.sfxBus, pan, startTime);
    const p = Math.max(0.88, Math.min(1.12, Number(pitchMul) || 1.0));
    const gMul = Math.max(0.4, Math.min(1.3, Number(gainScale) || 1.0));
    const nOff = this.noiseBuffer ? (Math.abs(noiseOffsetSec) % Math.max(0.1, this.noiseBuffer.duration - 0.6)) : 0;

    // Combine barrel layers into a per-shot stem so ConvolverNode gets the true 4-layer body
    const stem = ctx.createGain();
    stem.gain.value = 1.0;
    stem.connect(out);
    if (this._urbanReverbSend) {
      const sendG = ctx.createGain();
      sendG.gain.value = 0.62 * gMul;
      stem.connect(sendG);
      sendG.connect(this._urbanReverbSend);
    }

    // Layer 1: Sharp muzzle wave transient (12 ms, highpass + asymmetric WaveShaperNode)
    if (this.noiseBuffer) {
      const crack = this._track(ctx.createBufferSource(), this._sfxNodes);
      crack.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'highpass';
      hp.frequency.setValueAtTime(1650 * p, startTime);
      hp.Q.value = 0.85;
      const shaper = ctx.createWaveShaper();
      if (this._asymSatCurve) {
        shaper.curve = this._asymSatCurve;
        shaper.oversample = '2x';
      }
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.001, startTime);
      cg.gain.linearRampToValueAtTime(0.76 * gMul, startTime + 0.0012);
      cg.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.014);
      crack.connect(hp);
      hp.connect(shaper);
      shaper.connect(cg);
      cg.connect(stem);
      crack.start(startTime, nOff, 0.025);
    }

    // Layer 2: Heavy sub-bass thump (105 -> 32 Hz over 62 ms, grounded chest impact)
    const subOsc = this._track(ctx.createOscillator(), this._sfxNodes);
    const subShaper = ctx.createWaveShaper();
    const subLp = ctx.createBiquadFilter();
    const subGain = ctx.createGain();
    subOsc.type = 'sine';
    subOsc.frequency.setValueAtTime(106 * p, startTime);
    subOsc.frequency.exponentialRampToValueAtTime(32 * p, startTime + 0.062);
    subOsc.frequency.exponentialRampToValueAtTime(26 * p, startTime + 0.28);
    if (this._satCurve) {
      subShaper.curve = this._satCurve;
      subShaper.oversample = '2x';
    }
    subLp.type = 'lowpass';
    subLp.frequency.setValueAtTime(185, startTime);
    subLp.frequency.exponentialRampToValueAtTime(72, startTime + 0.28);
    subGain.gain.setValueAtTime(0.001, startTime);
    subGain.gain.linearRampToValueAtTime(0.66 * gMul, startTime + 0.004);
    subGain.gain.exponentialRampToValueAtTime(0.18 * gMul, startTime + 0.095);
    subGain.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.30);
    subOsc.connect(subShaper);
    subShaper.connect(subLp);
    subLp.connect(subGain);
    subGain.connect(stem);
    subOsc.start(startTime);
    subOsc.stop(startTime + 0.32);

    // Layer 3: Lower-mid propellant body (220–900 Hz bandpass + soft saturation)
    if (this.noiseBuffer) {
      const body = this._track(ctx.createBufferSource(), this._sfxNodes);
      body.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(640 * p, startTime);
      bp.frequency.exponentialRampToValueAtTime(235 * p, startTime + 0.26);
      bp.Q.value = 0.88;
      const bShaper = ctx.createWaveShaper();
      if (this._satCurve) {
        bShaper.curve = this._satCurve;
        bShaper.oversample = '2x';
      }
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(0.001, startTime);
      bg.gain.linearRampToValueAtTime(0.62 * gMul, startTime + 0.004);
      bg.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.32);
      body.connect(bp);
      bp.connect(bShaper);
      bShaper.connect(bg);
      bg.connect(stem);
      body.start(startTime, (nOff + 0.37) % Math.max(0.1, this.noiseBuffer.duration - 0.5), 0.36);

      // Low pressure roar tail (80–260 Hz) bridging shot into the urban reverb roll
      const roar = this._track(ctx.createBufferSource(), this._sfxNodes);
      roar.buffer = this.noiseBuffer;
      const rLp = ctx.createBiquadFilter();
      rLp.type = 'lowpass';
      rLp.frequency.setValueAtTime(360 * p, startTime);
      rLp.frequency.exponentialRampToValueAtTime(92, startTime + 0.44);
      const rg = ctx.createGain();
      rg.gain.setValueAtTime(0.001, startTime);
      rg.gain.linearRampToValueAtTime(0.36 * gMul, startTime + 0.012);
      rg.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.46);
      roar.connect(rLp);
      rLp.connect(rg);
      rg.connect(stem);
      roar.start(startTime, (nOff + 0.79) % Math.max(0.1, this.noiseBuffer.duration - 0.6), 0.50);
    }
  }

  /**
   * Off-map HQ Artillery Salvo ("батарея, беглым огонь"):
   * Dense 4-layer 152mm howitzer battery salvo with organic pitch (±4–7%) & interval jitter,
   * in-memory ConvolverNode urban canyon roll, and delayed heavy concrete target impacts.
   */
  playHqArtillerySalvo({ pan = 0, count = 5, firstImpactDelaySec = 0.06, stepScheduleSec = null } = {}) {
    const ctx = this._ensureReady();
    if (!ctx) return false;
    const now = ctx.currentTime;
    const shells = Math.max(4, Math.min(6, Math.round(Number(count) || 5)));
    const offsets = [-0.42, 0.28, -0.22, 0.44, -0.32, 0.36];
    // Deterministic organic pitch spread (±4–7%) and synchronized 140–160ms burst cascade cadence
    const pitchTable = [0.942, 1.056, 0.964, 1.044, 0.935, 1.062];
    const defaultSchedule = [0.0, 0.140, 0.295, 0.440, 0.600, 0.755];
    const schedule = Array.isArray(stepScheduleSec) && stepScheduleSec.length >= shells
      ? stepScheduleSec
      : defaultSchedule;
    const gainTable = [1.0, 0.94, 1.04, 0.92, 0.98, 1.01];
    const rot = (this._artillerySalvoSeed++) % pitchTable.length;
    const baseDelay = Math.max(0.01, Number(firstImpactDelaySec) || 0.06);

    for (let i = 0; i < shells; i++) {
      const idx = (i + rot) % pitchTable.length;
      const relImpact = Number(schedule[i] ?? (i * 0.15));
      const impactAt = now + baseDelay + relImpact;
      const fireAt = Math.max(now, impactAt - 0.055);
      const pitchMul = pitchTable[idx];
      const gainScale = gainTable[idx];
      const shellPan = clampPan(pan + (offsets[i % offsets.length] || 0));
      const noiseOff = 0.13 + i * 0.29;
      this._playArtilleryBarrelShot(fireAt, shellPan, pitchMul, gainScale * 0.78, noiseOff);
      this._playHeavyConcreteImpact(impactAt, 1.48 * gainScale, shellPan);
    }
    return true;
  }

  /**
   * Off-map HQ Cruise Missile Strike: low turbojet flyby sweep -> heavy bunker-buster concrete blast!
   */
  playHqCruiseStrike({ pan = 0 } = {}) {
    const ctx = this._ensureReady();
    if (!ctx) return false;
    const now = ctx.currentTime;
    const flyDur = 0.82;

    if (typeof ctx.createStereoPanner === 'function') {
      const sweepPan = ctx.createStereoPanner();
      sweepPan.pan.setValueAtTime(clampPan(pan - 0.65), now);
      sweepPan.pan.linearRampToValueAtTime(clampPan(pan), now + flyDur);
      sweepPan.connect(this.sfxBus);

      if (this.noiseBuffer) {
        const jet = this._track(ctx.createBufferSource(), this._sfxNodes);
        jet.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(720, now);
        bp.frequency.exponentialRampToValueAtTime(280, now + flyDur);
        bp.Q.value = 1.4;
        const jg = ctx.createGain();
        jg.gain.setValueAtTime(0.01, now);
        jg.gain.linearRampToValueAtTime(0.22, now + flyDur * 0.65);
        jg.gain.exponentialRampToValueAtTime(0.001, now + flyDur);
        jet.connect(bp);
        bp.connect(jg);
        jg.connect(sweepPan);
        jet.start(now);
        jet.stop(now + flyDur + 0.02);
      }
    }
    this.playCruiseWhistle(flyDur, pan);
    this._playHeavyConcreteImpact(now + flyDur - 0.04, 1.85, pan);
    return true;
  }

  /** @private Sharp shockwave sub-punch (52 Hz) + 160-380 Hz body + 750-1800 Hz crack + concrete rubble + echo. */
  _playHeavyConcreteImpact(startTime, scale = 1.4, pan = 0) {
    const ctx = this.ctx;
    if (!ctx) return;
    const s = Math.max(0.7, Math.min(2.2, scale));
    const dur = 0.50 + s * 0.22;
    const out = this._panned(this.impactBus || this.sfxBus, pan, startTime);

    // 52 Hz sharp shockwave sub-bass punch
    this._playSaturatedSubImpact(startTime, dur, 78, 52, Math.min(0.46, 0.28 * s), out);
    // Dense 160-380 Hz mid-bass impact punch & 750-1800 Hz sharp crack for monitor speakers
    this._playCombatBodySnap(startTime, out, {
      bodyFreqFrom: 340,
      bodyFreqTo: 165,
      bodyDur: 0.28,
      bodyGain: Math.min(0.36, 0.24 * s),
      snapFreq: 1320,
      snapDur: 0.09,
      snapGain: Math.min(0.36, 0.23 * s)
    });

    if (this.noiseBuffer) {
      // Crisp supersonic wideband crack (initial 65ms transient snap)
      const crack = this._track(ctx.createBufferSource(), this._sfxNodes);
      crack.buffer = this.noiseBuffer;
      const chp = ctx.createBiquadFilter();
      chp.type = 'highpass';
      chp.frequency.setValueAtTime(950, startTime);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(Math.min(0.50, 0.32 * s), startTime);
      cg.gain.exponentialRampToValueAtTime(0.001, startTime + 0.075);
      crack.connect(chp);
      chp.connect(cg);
      cg.connect(out);
      crack.start(startTime);
      crack.stop(startTime + 0.085);

      // Dense blast body
      const blast = this._track(ctx.createBufferSource(), this._sfxNodes);
      blast.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(2400, startTime);
      lp.frequency.exponentialRampToValueAtTime(110, startTime + dur);
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(Math.min(0.50, 0.31 * s), startTime);
      bg.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
      blast.connect(lp);
      lp.connect(bg);
      bg.connect(out);
      blast.start(startTime);
      blast.stop(startTime + dur + 0.02);

      // Cascading concrete & brick debris crumble
      for (let r = 0; r < 4; r++) {
        const rt = startTime + 0.09 + r * 0.095;
        const deb = this._track(ctx.createBufferSource(), this._sfxNodes);
        deb.buffer = this.noiseBuffer;
        const dbp = ctx.createBiquadFilter();
        dbp.type = 'bandpass';
        dbp.frequency.setValueAtTime(640 + r * 230, rt);
        dbp.Q.value = 1.9;
        const dg = ctx.createGain();
        dg.gain.setValueAtTime(0.095 * (1 - r * 0.16), rt);
        dg.gain.exponentialRampToValueAtTime(0.001, rt + 0.11);
        deb.connect(dbp);
        dbp.connect(dg);
        dg.connect(out);
        deb.start(rt);
        deb.stop(rt + 0.12);
      }
    }
    this._playUrbanEcho(startTime + 0.06, Math.min(0.11, 0.065 * s), pan);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 3. 2.5D ARMOR & STRONGPOINT IMPACT CUTAWAY FOLEY
  // ═══════════════════════════════════════════════════════════════════════

  playImpactBreach(report, pan = 0) {
    const ctx = this._ensureReady();
    if (!ctx || !report) return;

    const now = ctx.currentTime;
    const isVeh = report.archetype === 'vehicle';
    const sec = report.sectorIdx ?? 0;
    const out = this._panned(this.camBus, pan, now);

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
      sg.connect(out);
      snap.start(now);
      snap.stop(now + 0.095);
    }

    if (isVeh) {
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
        g.connect(out);
        osc.start(now + 0.01);
        osc.stop(now + 0.32 + idx * 0.04);
      });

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
        sg.connect(out);
        scr.start(now + 0.04);
        scr.stop(now + 0.38);
      }

      if (sec === 3 || report.killed) {
        const t2 = now + (report.killed ? 0.14 : 0.04);
        this._playSaturatedSubImpact(t2, 0.62, report.killed ? 84 : 72, 34, report.killed ? 0.36 : 0.24, out);
        if (report.killed && this.noiseBuffer) {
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
          jg.connect(out);
          jet.start(t2);
          jet.stop(t2 + 0.78);
        }
      }
    } else {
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
          cg.connect(out);
          cr.start(ct);
          cr.stop(ct + 0.085);
        }
      }
      if (sec === 1) {
        const tw = this._track(ctx.createOscillator(), this._camNodes);
        const twg = ctx.createGain();
        tw.type = 'sawtooth';
        tw.frequency.setValueAtTime(420, now + 0.05);
        tw.frequency.exponentialRampToValueAtTime(115, now + 0.36);
        twg.gain.setValueAtTime(0.075, now + 0.05);
        twg.gain.exponentialRampToValueAtTime(0.001, now + 0.38);
        tw.connect(twg);
        twg.connect(out);
        tw.start(now + 0.05);
        tw.stop(now + 0.4);
      }
    }
  }

  /**
   * Collapsing building concrete rumble or bridge demolition blast & splash.
   */
  playStructureCollapse(isBridge = false, pan = 0) {
    const ctx = this._ensureReady();
    if (!ctx || !this.noiseBuffer) return;
    const now = ctx.currentTime;
    const dur = isBridge ? 0.95 : 0.85;
    const out = this._panned(this.impactBus || this.sfxBus, pan, now);

    this._playSaturatedSubImpact(now, dur * 0.85, 76, 38, 0.28, out);

    const n = this._track(ctx.createBufferSource(), this._sfxNodes);
    n.buffer = this.noiseBuffer;
    const lp = ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(isBridge ? 980 : 680, now);
    lp.frequency.exponentialRampToValueAtTime(95, now + dur);

    const g = ctx.createGain();
    g.gain.setValueAtTime(0.24, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    n.connect(lp);
    lp.connect(g);
    g.connect(out);
    n.start(now);
    n.stop(now + dur + 0.03);

    for (let i = 0; i < 5; i++) {
      const t = now + 0.08 + i * 0.11;
      const r = this._track(ctx.createBufferSource(), this._sfxNodes);
      r.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = isBridge ? 1150 - i * 140 : 620 + i * 190;
      bp.Q.value = 1.8;
      const rg = ctx.createGain();
      rg.gain.setValueAtTime(0.095, t);
      rg.gain.exponentialRampToValueAtTime(0.001, t + 0.095);
      r.connect(bp);
      bp.connect(rg);
      rg.connect(out);
      r.start(t);
      r.stop(t + 0.11);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 4. UI, RADIO PTT, WEAPONS, ENGINEER & LOGISTICS FOLEY
  // ═══════════════════════════════════════════════════════════════════════

  playUiClick(opts = null) {
    this.resumeAudio();
    if (!this._allowSfx('ui_click', 45)) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;

    const softUav = Boolean(opts && opts.softUav);
    const isOrder = Boolean(opts && opts.order);
    if (!softUav && this._playSfxSample(isOrder ? 'ui_order' : 'ui_click', {
      bus: this.uiBus || this.sfxBus,
      gain: isOrder ? 0.44 : 0.40,
      rateJitter: 0.025,
      maxPolyphony: 2
    })) {
      return true;
    }
    const now = ctx.currentTime;
    const bus = this.uiBus || this.sfxBus;

    // RC4.1 Dry tactical radio-switch / damped metallic detent click (zero cartoonish pitch-bend bloop!)
    if (this.noiseBuffer) {
      const clickNoise = this._track(ctx.createBufferSource(), this._sfxNodes);
      clickNoise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(softUav ? 1680 : 2350, now);
      bp.Q.value = softUav ? 3.2 : 4.4;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.0008, now);
      ng.gain.linearRampToValueAtTime(softUav ? 0.042 : 0.068, now + 0.0018);
      ng.gain.exponentialRampToValueAtTime(0.0006, now + (softUav ? 0.016 : 0.020));
      clickNoise.connect(bp);
      bp.connect(ng);
      ng.connect(bus);
      clickNoise.start(now, softUav ? 0.14 : 0.04, 0.028);
    }

    // Damped mechanical switch body detent (muted low metallic thock, 14 ms)
    const body = this._track(ctx.createOscillator(), this._sfxNodes);
    const lpf = ctx.createBiquadFilter();
    const bg = ctx.createGain();
    body.type = 'sine';
    body.frequency.setValueAtTime(softUav ? 210 : 275, now);
    body.frequency.exponentialRampToValueAtTime(softUav ? 140 : 175, now + 0.013);
    lpf.type = 'lowpass';
    lpf.frequency.setValueAtTime(760, now);
    bg.gain.setValueAtTime(0.0008, now);
    bg.gain.linearRampToValueAtTime(softUav ? 0.026 : 0.036, now + 0.002);
    bg.gain.exponentialRampToValueAtTime(0.0006, now + 0.018);
    body.connect(lpf);
    lpf.connect(bg);
    bg.connect(bus);
    body.start(now);
    body.stop(now + 0.022);
    return true;
  }

  /**
   * Dry PTT squelch callout when no pre-generated MP3 clip ID is mapped.
   * Browser `window.speechSynthesis` fallback is permanently disabled so robotic OS voices never play.
   */
  playRadioCallout(phraseText, lang = 'ru', volume = DEFAULT_RADIO_VOLUME) {
    if (this.muted || this.radioMuted || this.audioMode !== 'all' || !phraseText) return;
    this.playAdvisorPtt();
    const ctx = this._ensureReady();
    if (ctx && this.radioBus && this.noiseBuffer) {
      const now = ctx.currentTime;
      const sq = this._track(ctx.createBufferSource(), this._radioNodes);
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
      g.connect(this.radioBus);
      sq.start(now);
      sq.stop(now + 0.26);
    }
  }

  playAdvisorPtt() {
    if (this.radioMuted || this.audioMode !== 'all') return;
    const ctx = this._ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;
    const bus = this.radioBus || this.sfxBus;

    // RC4.1 Dry dual-tap military VHF PTT switch click (zero arcade square-wave chirp!)
    if (this.noiseBuffer) {
      const tap = this._track(ctx.createBufferSource(), this._sfxNodes);
      tap.buffer = this.noiseBuffer;
      const tbp = ctx.createBiquadFilter();
      tbp.type = 'bandpass';
      tbp.frequency.value = 2850;
      tbp.Q.value = 4.6;
      const tg = ctx.createGain();
      tg.gain.setValueAtTime(0.0008, now);
      tg.gain.linearRampToValueAtTime(0.056, now + 0.0015);
      tg.gain.exponentialRampToValueAtTime(0.0008, now + 0.015);
      tap.connect(tbp);
      tbp.connect(tg);
      tg.connect(bus);
      tap.start(now, 0.08, 0.02);

      const n = this._track(ctx.createBufferSource(), this._sfxNodes);
      n.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.value = 2150;
      bp.Q.value = 3.6;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.038, now + 0.014);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.052);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(bus);
      n.start(now + 0.014, 0.22, 0.044);
    }
  }

  playRadioClick() {
    if (!this._allowSfx('radio_click', 60)) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;

    const now = ctx.currentTime;
    const bus = this.uiBus || this.sfxBus;
    if (this.noiseBuffer) {
      const noise = this._track(ctx.createBufferSource(), this._sfxNodes);
      noise.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(2400, now);
      bp.Q.value = 4.2;

      const nGain = ctx.createGain();
      nGain.gain.setValueAtTime(0.068, now);
      nGain.gain.exponentialRampToValueAtTime(0.001, now + 0.038);

      noise.connect(bp);
      bp.connect(nGain);
      nGain.connect(bus);
      noise.start(now);
      noise.stop(now + 0.042);
    }

    // Dry constant-pitch PTT relay click (zero cartoonish pitch-bend bloop!)
    const osc = this._track(ctx.createOscillator(), this._sfxNodes);
    const oGain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1620, now);
    oGain.gain.setValueAtTime(0.001, now);
    oGain.gain.linearRampToValueAtTime(0.032, now + 0.002);
    oGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.018);
    osc.connect(oGain);
    oGain.connect(bus);
    osc.start(now);
    osc.stop(now + 0.022);
    return true;
  }

  /**
   * RC3.5: Dry tactical SAR radar / orbital telemetry lock signal for HQ Spy Satellite activation.
   * Pure WebAudio synthesis (zero external assets, zero cartoonish bloop-whistle), gain-matched to sfxBus.
   */
  playSatelliteRadarScan({ pan = 0 } = {}) {
    if (!this._allowSfx('sat_radar', 120)) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;

    const now = ctx.currentTime;
    const out = this._panned(this.sfxBus, pan, now);

    // 1. Hardware uplink relay transient (0..18 ms)
    if (this.noiseBuffer) {
      const relay = this._track(ctx.createBufferSource(), this._sfxNodes);
      relay.buffer = this.noiseBuffer;
      const rBp = ctx.createBiquadFilter();
      rBp.type = 'bandpass';
      rBp.frequency.setValueAtTime(2750, now);
      rBp.Q.value = 4.5;
      const rGain = ctx.createGain();
      rGain.gain.setValueAtTime(0.001, now);
      rGain.gain.linearRampToValueAtTime(0.11, now + 0.002);
      rGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.022);
      relay.connect(rBp);
      rBp.connect(rGain);
      rGain.connect(out);
      relay.start(now, 0.05, 0.03);
    }

    // 2. Primary dry tactical radar ping (1320 Hz fundamental + restrained 2640 Hz harmonic, crisp 55 ms decay)
    const scheduleTone = (t0, freq, durSec, amp) => {
      const o1 = this._track(ctx.createOscillator(), this._sfxNodes);
      const o2 = this._track(ctx.createOscillator(), this._sfxNodes);
      const bp = ctx.createBiquadFilter();
      const g1 = ctx.createGain();
      const g2 = ctx.createGain();
      o1.type = 'sine';
      o2.type = 'triangle';
      o1.frequency.setValueAtTime(freq, t0);
      o2.frequency.setValueAtTime(freq * 2, t0);
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(freq * 1.15, t0);
      bp.Q.value = 2.2;
      g1.gain.setValueAtTime(0.0008, t0);
      g1.gain.linearRampToValueAtTime(amp, t0 + 0.003);
      g1.gain.exponentialRampToValueAtTime(0.0008, t0 + durSec);
      g2.gain.setValueAtTime(0.0004, t0);
      g2.gain.linearRampToValueAtTime(amp * 0.16, t0 + 0.002);
      g2.gain.exponentialRampToValueAtTime(0.0004, t0 + durSec * 0.65);
      o1.connect(g1);
      o2.connect(g2);
      g1.connect(bp);
      g2.connect(bp);
      bp.connect(out);
      o1.start(t0);
      o2.start(t0);
      o1.stop(t0 + durSec + 0.01);
      o2.stop(t0 + durSec + 0.01);
    };

    scheduleTone(now + 0.024, 1320, 0.072, 0.15);

    // 3. Dry narrowband SAR telemetry sweep bed (145..450 ms, subtle high-Q filtered noise, no tonal whistle)
    if (this.noiseBuffer) {
      const scan = this._track(ctx.createBufferSource(), this._sfxNodes);
      scan.buffer = this.noiseBuffer;
      const sBp = ctx.createBiquadFilter();
      sBp.type = 'bandpass';
      sBp.frequency.setValueAtTime(1950, now + 0.09);
      sBp.frequency.linearRampToValueAtTime(3050, now + 0.42);
      sBp.Q.value = 6.5;
      const sGain = ctx.createGain();
      sGain.gain.setValueAtTime(0.0008, now + 0.09);
      sGain.gain.linearRampToValueAtTime(0.048, now + 0.16);
      sGain.gain.exponentialRampToValueAtTime(0.0008, now + 0.44);
      scan.connect(sBp);
      sBp.connect(sGain);
      sGain.connect(out);
      scan.start(now + 0.09, 0.19, 0.37);
    }

    // 4. Crisp twin telemetry data-lock ticks (385 ms & 455 ms at 1760 Hz)
    scheduleTone(now + 0.385, 1760, 0.032, 0.115);
    scheduleTone(now + 0.455, 1760, 0.036, 0.125);
    return true;
  }

  playEwHum(pan = 0) {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;
    const out = this._panned(this.sfxBus, pan, now);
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
    gain.connect(out);

    lfo.start(now);
    osc1.start(now);
    osc2.start(now);
    lfo.stop(now + 0.46);
    osc1.stop(now + 0.46);
    osc2.stop(now + 0.46);
  }

  /**
   * Procedural FPV drone terminal approach sound (Web Audio API, zero external assets):
   *  - Multi-motor detuned brushless whine rising during approach ramp
   *  - Characteristic Doppler pitch drop right before detonation + clean cut on contact
   *  - Strictly obeys muted / audioMode / masterVolume / first-gesture AudioContext unlock
   */
  playFpvApproach({ isFiber = false, durationSec = 1.55, pan = 0 } = {}) {
    const ctx = this._ensureReady();
    if (!ctx) return false;

    const now = ctx.currentTime;
    const dur = Math.max(0.55, Math.min(3.4, Number(durationSec) || 1.55));
    const peakAt = now + dur * 0.78;
    const endAt = now + dur;
    const out = this._panned(this.sfxBus, pan * 0.65, now);

    // 4-motor brushless harmonics: 3 detuned saws + high whine harmonic
    const baseStart = isFiber ? 470 : 410;
    const basePeak = isFiber ? 1680 : 1480;
    const baseDoppler = isFiber ? 1240 : 1090; // subtle Doppler drop right before impact

    const detunes = [-22, 0, 24];
    for (let i = 0; i < detunes.length; i++) {
      const osc = this._track(ctx.createOscillator(), this._sfxNodes);
      const bp = ctx.createBiquadFilter();
      const gain = ctx.createGain();

      osc.type = i === 1 ? 'triangle' : 'sawtooth';
      osc.detune.value = detunes[i];
      osc.frequency.setValueAtTime(baseStart, now);
      osc.frequency.exponentialRampToValueAtTime(basePeak, peakAt);
      osc.frequency.exponentialRampToValueAtTime(baseDoppler, endAt);

      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(baseStart * 2.0, now);
      bp.frequency.exponentialRampToValueAtTime(basePeak * 1.45, peakAt);
      bp.frequency.exponentialRampToValueAtTime(baseDoppler * 1.28, endAt);
      bp.Q.value = isFiber ? 2.9 : 2.2;

      const peakVol = (isFiber ? 0.056 : 0.068) * (i === 1 ? 0.85 : 1.0);
      gain.gain.setValueAtTime(0.001, now);
      gain.gain.exponentialRampToValueAtTime(peakVol * 0.45, now + Math.min(0.18, dur * 0.2));
      gain.gain.exponentialRampToValueAtTime(peakVol, peakAt);
      gain.gain.linearRampToValueAtTime(peakVol * 0.92, Math.max(peakAt + 0.02, endAt - 0.025));
      gain.gain.exponentialRampToValueAtTime(0.0005, endAt);

      osc.connect(bp);
      bp.connect(gain);
      gain.connect(out);
      osc.start(now);
      osc.stop(endAt + 0.02);
    }

    // Quadrotor prop-blade chop modulation accelerating through the dive
    const chopOsc = this._track(ctx.createOscillator(), this._sfxNodes);
    const chopGain = ctx.createGain();
    chopOsc.type = 'square';
    chopOsc.frequency.setValueAtTime(38, now);
    chopOsc.frequency.linearRampToValueAtTime(84, peakAt);
    chopOsc.frequency.linearRampToValueAtTime(66, endAt);
    chopGain.gain.setValueAtTime(0.001, now);
    chopGain.gain.linearRampToValueAtTime(0.015, peakAt);
    chopGain.gain.exponentialRampToValueAtTime(0.0005, endAt);
    chopOsc.connect(chopGain);
    chopGain.connect(out);
    chopOsc.start(now);
    chopOsc.stop(endAt + 0.02);

    this._fpvApproachCount = (this._fpvApproachCount || 0) + 1;
    return true;
  }

  playDrone(isFiber = false, pan = 0) {
    const ctx = this._ensureReady();
    if (!ctx) return;

    const now = ctx.currentTime;
    const dur = isFiber ? 0.38 : 0.42;
    const out = this._panned(this.sfxBus, pan, now);

    const osc = this._track(ctx.createOscillator(), this._sfxNodes);
    const mod = this._track(ctx.createOscillator(), this._sfxNodes);
    const modGain = ctx.createGain();
    const bp = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc.type = isFiber ? 'triangle' : 'sawtooth';
    const baseFreq = isFiber ? 390 : 350;
    osc.frequency.setValueAtTime(baseFreq, now);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.42, now + dur * 0.68);
    osc.frequency.exponentialRampToValueAtTime(baseFreq * 1.15, now + dur);

    mod.type = 'sine';
    mod.frequency.value = isFiber ? 32 : 28;
    modGain.gain.value = isFiber ? 16 : 30;
    mod.connect(modGain);
    modGain.connect(osc.frequency);

    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isFiber ? 780 : 880, now);
    bp.Q.value = isFiber ? 1.6 : 1.7;

    gain.gain.setValueAtTime(0.001, now);
    gain.gain.linearRampToValueAtTime(isFiber ? 0.058 : 0.088, now + 0.055);
    gain.gain.exponentialRampToValueAtTime(0.001, now + dur);

    osc.connect(bp);
    bp.connect(gain);
    gain.connect(out);

    mod.start(now);
    osc.start(now);
    mod.stop(now + dur + 0.02);
    osc.stop(now + dur + 0.02);
  }

  /**
   * Main weapon fire synthesis with spatial `pan` and physical weapon signatures:
   * - `mor`: hollow tube exit thump -> 0.95s descending mortar whistle
   * - `tnk`: supersonic cannon crack + metallic breech clank
   * - `apc`: 3-round 30mm autocannon burst
   * - `atg` / `atgm`: hissing solid-rocket ATGM launch + shaped-charge HEAT breach
   * - `inf` / `ass`: crisp dry urban bursts with concrete wall reflection
   */
  playShot(warhead, spriteType = '', opts = {}) {
    const pan = typeof opts === 'number' ? opts : (opts?.pan ?? 0);
    if (!this._allowSfx(`shot:${warhead || 'std'}:${spriteType || 'gen'}`, 45)) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;

    const now = ctx.currentTime;

    if (spriteType === 'fpv_fiber') {
      return this.playFpvApproach({ isFiber: true, durationSec: 1.55, pan });
    }
    if (spriteType === 'fpv' || spriteType === 'bmb' || spriteType === 'aid') {
      return this.playFpvApproach({ isFiber: false, durationSec: 1.55, pan });
    }

    if (spriteType === 'bal' || spriteType === 'crm' || spriteType === 'sbm') {
      this._playMissileRoar(now, spriteType === 'bal' ? 0.68 : 0.55, pan);
      if (spriteType === 'crm') this.playCruiseWhistle(0.65, pan);
      return true;
    }

    if (warhead === 'emp_jam') {
      this.playEwHum(pan);
      this._playEmpZap(now, pan);
      return true;
    }

    if (warhead === 'recon') {
      this.playAlert('spot');
      return true;
    }

    if (warhead === 'he_area') {
      if (spriteType === 'mrl') {
        for (let i = 0; i < 5; i++) {
          this._playRocketWhoosh(now + i * 0.068, 0.30, 490 + i * 52, pan);
        }
      } else {
        const approachSec = Number.isFinite(opts?.whistleSec) ? opts.whistleSec : 0.35;
        this._playMortarThumpAndWhistle(now, pan, approachSec);
      }
      return true;
    }

    if (spriteType === 'atg' || spriteType === 'atgm' || (warhead === 'top_attack' && spriteType !== 'usv')) {
      if (this._playSfxSample('rpg_launch', {
        bus: this.sfxBus,
        gain: 0.80,
        pan,
        rateJitter: 0.035,
        maxPolyphony: 2
      })) {
        return true;
      }
      this._playAtgmLaunchAndBreach(now, pan);
      return true;
    }

    if (warhead === 'kinetic') {
      if (spriteType === 'tnk') {
        this._playCannonBoom(now, pan);
      } else if (spriteType === 'apc' || spriteType === 'ifv') {
        this._playAutocannon30mm(now, pan);
      } else {
        if (this._playSfxSample('rpg_launch', {
          bus: this.sfxBus,
          gain: 0.78,
          pan,
          rateJitter: 0.035,
          maxPolyphony: 2
        })) {
          return true;
        }
        this._playAtgmLaunchAndBreach(now, pan);
      }
      return true;
    }

    if (warhead === 'top_attack') {
      this._playRocketWhoosh(now, 0.30, 420, pan);
      return true;
    }

    // Infantry / Assault / Sniper: mastered AK or muffled ambush burst with ±4.5% playbackRate variation
    const isAmbush = Boolean(opts && opts.ambush);
    this._pulseBgDuck(0.65);
    if (this._playSfxSample(isAmbush ? 'ambush_burst' : 'ak_burst', {
      bus: this.sfxBus,
      gain: isAmbush ? 0.76 : (spriteType === 'snp' ? 0.62 : 0.72),
      pan,
      rateJitter: 0.045,
      maxPolyphony: 2,
      maxDurationSec: spriteType === 'snp' ? 0.34 : 0.78,
      fadeOutSec: 0.09
    })) {
      return true;
    }
    const count = spriteType === 'tec' || spriteType === 'ass' ? 4 : (spriteType === 'snp' ? 1 : 3);
    this._playBurst(now, count, 0.056, spriteType === 'snp' ? 1780 : 1480, pan);
    return true;
  }

  /**
   * Stage 3a: Mastered grenade throw cue with procedural click fallback.
   */
  playGrenadeThrow(pan = 0) {
    if (!this._allowSfx('grenade_throw', 90)) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;
    if (this._playSfxSample('grenade_throw', {
      bus: this.sfxBus,
      gain: 0.72,
      pan,
      rateJitter: 0.03,
      maxPolyphony: 2,
      maxDurationSec: 0.90,
      fadeOutSec: 0.08
    })) {
      return true;
    }
    return this.playUiClick();
  }

  /**
   * Stage 3a: Mastered bullet impact / ricochet cue with procedural snap fallback.
   */
  playBulletImpact(pan = 0) {
    if (!this._allowSfx('bullet_impact', 85)) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;
    if (this._playSfxSample('bullet_impact', {
      bus: this.sfxBus,
      gain: 0.56,
      pan,
      rateJitter: 0.05,
      maxPolyphony: 2,
      maxDurationSec: 0.75,
      fadeOutSec: 0.08
    })) {
      return true;
    }
    return this.playNearMissSnap(pan);
  }

  /**
   * Stage 3a: Mastered tactical defend / cover stance drop cue.
   */
  playStanceDefend(pan = 0) {
    if (!this._allowSfx('stance_defend', 120)) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;
    if (this._playSfxSample('stance_defend', {
      bus: this.sfxBus,
      gain: 0.68,
      pan,
      rateJitter: 0.03,
      maxPolyphony: 2
    })) {
      return true;
    }
    return this.playTrenchDig(pan);
  }

  /**
   * Multi-layered physical explosion with 42-85 Hz WaveShaper sub-bass, concrete rubble & urban echo.
   */
  playExplosion(scale = 1, opts = {}) {
    const pan = typeof opts === 'number' ? opts : (opts?.pan ?? 0);
    if (!this._allowSfx('explosion', 45)) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;

    const s = Math.max(0.45, Math.min(2.2, Number(scale) || 1));
    this._pulseBgDuck(1.15);
    const kind = typeof opts === 'object' && opts ? opts.kind : '';
    const sampleKey = kind === 'grenade'
      ? 'grenade_blast'
      : (kind === 'rpg' || s >= 1.05)
        ? 'rpg_impact'
        : (s >= 0.72 ? 'grenade_blast' : '');
    if (sampleKey && this._playSfxSample(sampleKey, {
      bus: this.impactBus || this.sfxBus,
      gain: Math.min(0.95, 0.72 + s * 0.14),
      pan,
      rateJitter: 0.035,
      maxPolyphony: 2,
      maxDurationSec: sampleKey === 'rpg_impact' ? 2.8 : 2.4,
      fadeOutSec: 0.16
    })) {
      return true;
    }
    this._playHeavyConcreteImpact(ctx.currentTime, s, pan);
    return true;
  }

  /**
   * Sapper Mine Arming: crisp metallic safety-pin pull & pressure-plate arming click.
   */
  playMineArm(pan = 0) {
    const ctx = this._ensureReady();
    if (!ctx) return false;
    const now = ctx.currentTime;
    const out = this._panned(this.sfxBus, pan, now);

    // RC4.1 Dry metallic pin-pull scrape + damped steel fuze click (zero square-wave arcade bloop!)
    const taps = [
      [0.00, 2900, 0.085, 0.024],
      [0.08, 3450, 0.095, 0.020],
      [0.15, 1650, 0.075, 0.032]
    ];
    for (const [dt, freq, gVal, dur] of taps) {
      if (this.noiseBuffer) {
        const src = this._track(ctx.createBufferSource(), this._sfxNodes);
        src.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(freq, now + dt);
        bp.Q.value = 5.2;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.0008, now + dt);
        g.gain.linearRampToValueAtTime(gVal, now + dt + 0.002);
        g.gain.exponentialRampToValueAtTime(0.0008, now + dt + dur);
        src.connect(bp);
        bp.connect(g);
        g.connect(out);
        src.start(now + dt, dt * 1.3, dur + 0.01);
      }
    }
    return true;
  }

  /**
   * Sapper Trench / Fortification: gritty canvas sandbag rustle & shovel earth scrape.
   */
  playTrenchDig(pan = 0) {
    if (!this._allowSfx('trench_dig', 120)) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;
    if (this._playSfxSample('stance_defend', {
      bus: this.sfxBus,
      gain: 0.68,
      pan,
      rateJitter: 0.03,
      maxPolyphony: 2
    })) {
      return true;
    }
    if (!this.noiseBuffer) return false;
    const now = ctx.currentTime;
    const out = this._panned(this.sfxBus, pan, now);

    for (let i = 0; i < 3; i++) {
      const st = now + i * 0.155;
      const bag = this._track(ctx.createBufferSource(), this._sfxNodes);
      bag.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(980 + i * 240, st);
      bp.Q.value = 1.65;
      const g = ctx.createGain();
      g.gain.setValueAtTime(0.001, st);
      g.gain.linearRampToValueAtTime(0.11, st + 0.028);
      g.gain.exponentialRampToValueAtTime(0.001, st + 0.13);
      bag.connect(bp);
      bp.connect(g);
      g.connect(out);
      bag.start(st);
      bag.stop(st + 0.14);

      // Soft sandbag thud
      const th = this._track(ctx.createOscillator(), this._sfxNodes);
      const tg = ctx.createGain();
      th.type = 'sine';
      th.frequency.setValueAtTime(135, st + 0.04);
      th.frequency.exponentialRampToValueAtTime(52, st + 0.12);
      tg.gain.setValueAtTime(0.09, st + 0.04);
      tg.gain.exponentialRampToValueAtTime(0.001, st + 0.13);
      th.connect(tg);
      tg.connect(out);
      th.start(st + 0.04);
      th.stop(st + 0.14);
    }
    return true;
  }

  /**
   * Supply Truck Resupply: dry heavy wooden/metal ammo crate thuds & steel latch clank (ZERO 8-bit melody!).
   */
  playSupply(pan = 0) {
    const ctx = this._ensureReady();
    if (!ctx) return false;
    const now = ctx.currentTime;
    const out = this._panned(this.sfxBus, pan, now);

    // Two dry heavy ammo crate drops + filtered wood/metal scuff
    for (let c = 0; c < 2; c++) {
      const ct = now + c * 0.145;
      if (this.noiseBuffer) {
        const thud = this._track(ctx.createBufferSource(), this._sfxNodes);
        thud.buffer = this.noiseBuffer;
        const lp = ctx.createBiquadFilter();
        lp.type = 'lowpass';
        lp.frequency.setValueAtTime(290 - c * 40, ct);
        const tg = ctx.createGain();
        tg.gain.setValueAtTime(0.24, ct);
        tg.gain.exponentialRampToValueAtTime(0.001, ct + 0.085);
        thud.connect(lp);
        lp.connect(tg);
        tg.connect(out);
        thud.start(ct);
        thud.stop(ct + 0.09);

        const clank = this._track(ctx.createBufferSource(), this._sfxNodes);
        clank.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1750 + c * 320, ct + 0.02);
        bp.Q.value = 3.2;
        const cg = ctx.createGain();
        cg.gain.setValueAtTime(0.11, ct + 0.02);
        cg.gain.exponentialRampToValueAtTime(0.001, ct + 0.075);
        clank.connect(bp);
        bp.connect(cg);
        cg.connect(out);
        clank.start(ct + 0.02);
        clank.stop(ct + 0.082);
      }
    }

    // Dry steel crate latch snap (noise burst, no tonal arpeggio)
    if (this.noiseBuffer) {
      const latch = this._track(ctx.createBufferSource(), this._sfxNodes);
      latch.buffer = this.noiseBuffer;
      const hp = ctx.createBiquadFilter();
      hp.type = 'bandpass';
      hp.frequency.setValueAtTime(2850, now + 0.28);
      hp.Q.value = 4.2;
      const lg = ctx.createGain();
      lg.gain.setValueAtTime(0.12, now + 0.28);
      lg.gain.exponentialRampToValueAtTime(0.001, now + 0.325);
      latch.connect(hp);
      hp.connect(lg);
      lg.connect(out);
      latch.start(now + 0.28);
      latch.stop(now + 0.33);
    }
    return true;
  }

  playAlert(kind = 'warn') {
    if (!this._allowSfx(`alert:${kind || 'warn'}`)) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;

    const now = ctx.currentTime;
    if (kind === 'jam') {
      this._playEmpZap(now, 0);
      return true;
    }
    if ((kind === 'danger' || kind === 'ambush') && this._playSfxSample('ambush_alert', {
      bus: this.uiBus || this.sfxBus,
      gain: 0.64,
      rateJitter: 0.02,
      maxPolyphony: 1
    })) {
      this._ambushAlarmPlayCount = (this._ambushAlarmPlayCount || 0) + 1;
      return true;
    }

    // Dry tactical comms click/pip (no musical 8-bit jingle)
    if (this.noiseBuffer) {
      const burst = this._track(ctx.createBufferSource(), this._sfxNodes);
      burst.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(kind === 'danger' ? 1450 : 2100, now);
      bp.Q.value = 3.8;
      const g = ctx.createGain();
      g.gain.setValueAtTime(kind === 'danger' ? 0.11 : 0.065, now);
      g.gain.exponentialRampToValueAtTime(0.001, now + 0.055);
      burst.connect(bp);
      bp.connect(g);
      g.connect(this.sfxBus);
      burst.start(now);
      burst.stop(now + 0.06);
    }
    return true;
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

  /** @private 30mm 2A72 APC autocannon 3-round burst with metallic bolt clatter & street slapback. */
  _playAutocannon30mm(startTime, pan = 0) {
    const ctx = this.ctx;
    const out = this._panned(this.sfxBus, pan, startTime);
    for (let i = 0; i < 3; i++) {
      const t = startTime + i * 0.098;
      const osc = this._track(ctx.createOscillator(), this._sfxNodes);
      const og = ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(310, t);
      osc.frequency.exponentialRampToValueAtTime(54, t + 0.07);
      og.gain.setValueAtTime(0.22, t);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.078);
      osc.connect(og);
      og.connect(out);
      osc.start(t);
      osc.stop(t + 0.082);

      if (this.noiseBuffer) {
        const n = this._track(ctx.createBufferSource(), this._sfxNodes);
        n.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(1120, t);
        bp.Q.value = 1.3;
        const ng = ctx.createGain();
        ng.gain.setValueAtTime(0.22, t);
        ng.gain.exponentialRampToValueAtTime(0.001, t + 0.06);
        n.connect(bp);
        bp.connect(ng);
        ng.connect(out);
        n.start(t);
        n.stop(t + 0.065);
      }

      // Feeder bolt clack
      const bolt = this._track(ctx.createOscillator(), this._sfxNodes);
      const bg = ctx.createGain();
      bolt.type = 'square';
      bolt.frequency.setValueAtTime(2250, t + 0.035);
      bolt.frequency.exponentialRampToValueAtTime(1100, t + 0.055);
      bg.gain.setValueAtTime(0.045, t + 0.035);
      bg.gain.exponentialRampToValueAtTime(0.0008, t + 0.06);
      bolt.connect(bg);
      bg.connect(out);
      bolt.start(t + 0.035);
      bolt.stop(t + 0.064);
    }
    this._playUrbanEcho(startTime + 0.24, 0.065, pan);
  }

  /** @private Crisp dry infantry bursts in urban cover with tight concrete wall slap. */
  _playBurst(startTime, shots, interval, centerFreq, pan = 0) {
    const ctx = this.ctx;
    const out = this._panned(this.sfxBus, pan, startTime);
    for (let i = 0; i < shots; i++) {
      const t = startTime + i * interval;
      if (this.noiseBuffer) {
        const n = this._track(ctx.createBufferSource(), this._sfxNodes);
        n.buffer = this.noiseBuffer;
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.setValueAtTime(centerFreq + (i % 2) * 140, t);
        bp.Q.value = 1.45;
        const g = ctx.createGain();
        g.gain.setValueAtTime(0.16, t);
        g.gain.exponentialRampToValueAtTime(0.001, t + 0.038);
        n.connect(bp);
        bp.connect(g);
        g.connect(out);
        n.start(t);
        n.stop(t + 0.044);
      }

      const osc = this._track(ctx.createOscillator(), this._sfxNodes);
      const og = ctx.createGain();
      osc.type = 'square';
      osc.frequency.setValueAtTime(255, t);
      osc.frequency.exponentialRampToValueAtTime(78, t + 0.030);
      og.gain.setValueAtTime(0.072, t);
      og.gain.exponentialRampToValueAtTime(0.001, t + 0.034);
      osc.connect(og);
      og.connect(out);
      osc.start(t);
      osc.stop(t + 0.038);
    }
    this._playUrbanEcho(startTime + shots * interval, 0.042, pan);
  }

  /**
   * @private High-velocity 125mm APFSDS direct-fire tank cannon shot:
   * Dry, razor-sharp supersonic whip-crack + tight chest-punch low kick +
   * pressurized propellant snap + short hard concrete street slapback (0.42s) + autoloader breech clank.
   */
  _playCannonBoom(startTime, pan = 0) {
    const ctx = this.ctx;
    const out = this._panned(this.sfxBus, pan, startTime);

    const stem = ctx.createGain();
    stem.gain.value = 1.0;
    stem.connect(out);
    if (this._tankSlapSend) {
      const slapG = ctx.createGain();
      slapG.gain.value = 0.56;
      stem.connect(slapG);
      slapG.connect(this._tankSlapSend);
    }

    // 1. Tight high-pressure low kick (148 -> 38 Hz over 54 ms, drier & tighter than 152mm howitzer)
    const kick = this._track(ctx.createOscillator(), this._sfxNodes);
    const kShaper = ctx.createWaveShaper();
    const kLp = ctx.createBiquadFilter();
    const kGain = ctx.createGain();
    kick.type = 'triangle';
    kick.frequency.setValueAtTime(148, startTime);
    kick.frequency.exponentialRampToValueAtTime(38, startTime + 0.054);
    kick.frequency.exponentialRampToValueAtTime(30, startTime + 0.19);
    if (this._asymSatCurve) {
      kShaper.curve = this._asymSatCurve;
      kShaper.oversample = '2x';
    }
    kLp.type = 'lowpass';
    kLp.frequency.setValueAtTime(240, startTime);
    kLp.frequency.exponentialRampToValueAtTime(85, startTime + 0.20);
    kGain.gain.setValueAtTime(0.001, startTime);
    kGain.gain.linearRampToValueAtTime(0.72, startTime + 0.0025);
    kGain.gain.exponentialRampToValueAtTime(0.14, startTime + 0.075);
    kGain.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.21);
    kick.connect(kShaper);
    kShaper.connect(kLp);
    kLp.connect(kGain);
    kGain.connect(stem);
    kick.start(startTime);
    kick.stop(startTime + 0.23);

    // Mid-low kinetic breech thump (190-360 Hz monitor punch)
    this._playCombatBodySnap(startTime, stem, {
      bodyFreqFrom: 340,
      bodyFreqTo: 172,
      bodyDur: 0.17,
      bodyGain: 0.34,
      snapFreq: 1680,
      snapDur: 0.055,
      snapGain: 0.34
    });

    if (this.noiseBuffer) {
      // 2. Razor-sharp supersonic APFSDS whip-crack (11 ms asymmetric peak transient)
      const whip = this._track(ctx.createBufferSource(), this._sfxNodes);
      whip.buffer = this.noiseBuffer;
      const whp = ctx.createBiquadFilter();
      whp.type = 'highpass';
      whp.frequency.setValueAtTime(2150, startTime);
      const wPeak = ctx.createBiquadFilter();
      wPeak.type = 'peaking';
      wPeak.frequency.setValueAtTime(3400, startTime);
      wPeak.Q.value = 1.2;
      wPeak.gain.value = 6.0;
      const wShaper = ctx.createWaveShaper();
      if (this._asymSatCurve) {
        wShaper.curve = this._asymSatCurve;
        wShaper.oversample = '2x';
      }
      const wg = ctx.createGain();
      wg.gain.setValueAtTime(0.001, startTime);
      wg.gain.linearRampToValueAtTime(0.92, startTime + 0.0008);
      wg.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.014);
      whip.connect(whp);
      whp.connect(wPeak);
      wPeak.connect(wShaper);
      wShaper.connect(wg);
      wg.connect(stem);
      whip.start(startTime, 0.05, 0.024);

      // Supersonic shock-cone secondary crack (45 ms dry high-mid tail)
      const cone = this._track(ctx.createBufferSource(), this._sfxNodes);
      cone.buffer = this.noiseBuffer;
      const chp = ctx.createBiquadFilter();
      chp.type = 'highpass';
      chp.frequency.setValueAtTime(1450, startTime);
      const cg = ctx.createGain();
      cg.gain.setValueAtTime(0.42, startTime);
      cg.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.048);
      cone.connect(chp);
      chp.connect(cg);
      cg.connect(stem);
      cone.start(startTime, 0.41, 0.06);

      // 3. Dry pressurized propellant bark (300–1200 Hz, tight 0.19s decay — no boomy howitzer tail)
      const bark = this._track(ctx.createBufferSource(), this._sfxNodes);
      bark.buffer = this.noiseBuffer;
      const bBp = ctx.createBiquadFilter();
      bBp.type = 'bandpass';
      bBp.frequency.setValueAtTime(920, startTime);
      bBp.frequency.exponentialRampToValueAtTime(290, startTime + 0.16);
      bBp.Q.value = 0.9;
      const bShaper = ctx.createWaveShaper();
      if (this._asymSatCurve) {
        bShaper.curve = this._asymSatCurve;
        bShaper.oversample = '2x';
      }
      const bg = ctx.createGain();
      bg.gain.setValueAtTime(0.54, startTime);
      bg.gain.exponentialRampToValueAtTime(0.0008, startTime + 0.19);
      bark.connect(bBp);
      bBp.connect(bShaper);
      bShaper.connect(bg);
      bg.connect(stem);
      bark.start(startTime, 0.83, 0.22);
    }

    // 4. Hard metallic autoloader breech block clank & stub-case ring (+0.24s)
    for (const [dt, f0, f1, gVal] of [
      [0.24, 2120, 1180, 0.092],
      [0.30, 2940, 1740, 0.068]
    ]) {
      const cl = this._track(ctx.createOscillator(), this._sfxNodes);
      const clg = ctx.createGain();
      cl.type = 'triangle';
      cl.frequency.setValueAtTime(f0, startTime + dt);
      cl.frequency.exponentialRampToValueAtTime(f1, startTime + dt + 0.068);
      clg.gain.setValueAtTime(gVal, startTime + dt);
      clg.gain.exponentialRampToValueAtTime(0.0006, startTime + dt + 0.078);
      cl.connect(clg);
      clg.connect(out);
      cl.start(startTime + dt);
      cl.stop(startTime + dt + 0.085);
    }
  }

  /** @private ATGM Kornet/Javelin hissing tube launch -> shaped-charge HEAT armor breach! */
  _playAtgmLaunchAndBreach(startTime, pan = 0) {
    const ctx = this.ctx;
    const out = this._panned(this.sfxBus, pan, startTime);

    // Expulsion charge pop + sustained solid-propellant hiss (0.42s)
    this._playCombatBodySnap(startTime, out, {
      bodyFreqFrom: 295,
      bodyFreqTo: 162,
      bodyDur: 0.16,
      bodyGain: 0.22,
      snapFreq: 1120,
      snapDur: 0.06,
      snapGain: 0.18
    });
    const pop = this._track(ctx.createOscillator(), this._sfxNodes);
    const pg = ctx.createGain();
    pop.type = 'triangle';
    pop.frequency.setValueAtTime(280, startTime);
    pop.frequency.exponentialRampToValueAtTime(84, startTime + 0.11);
    pg.gain.setValueAtTime(0.16, startTime);
    pg.gain.exponentialRampToValueAtTime(0.001, startTime + 0.12);
    pop.connect(pg);
    pg.connect(out);
    pop.start(startTime);
    pop.stop(startTime + 0.13);

    if (this.noiseBuffer) {
      const hiss = this._track(ctx.createBufferSource(), this._sfxNodes);
      hiss.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1850, startTime + 0.03);
      bp.frequency.exponentialRampToValueAtTime(3100, startTime + 0.22);
      bp.frequency.exponentialRampToValueAtTime(1250, startTime + 0.44);
      bp.Q.value = 1.9;
      const hg = ctx.createGain();
      hg.gain.setValueAtTime(0.01, startTime + 0.03);
      hg.gain.linearRampToValueAtTime(0.19, startTime + 0.08);
      hg.gain.exponentialRampToValueAtTime(0.001, startTime + 0.45);
      hiss.connect(bp);
      bp.connect(hg);
      hg.connect(out);
      hiss.start(startTime + 0.03);
      hiss.stop(startTime + 0.46);

      // Shaped-charge HEAT cumulative jet snap (+0.44s)
      const bt = startTime + 0.44;
      const jet = this._track(ctx.createBufferSource(), this._sfxNodes);
      jet.buffer = this.noiseBuffer;
      const jhp = ctx.createBiquadFilter();
      jhp.type = 'bandpass';
      jhp.frequency.setValueAtTime(2600, bt);
      jhp.frequency.exponentialRampToValueAtTime(480, bt + 0.11);
      jhp.Q.value = 1.3;
      const jg = ctx.createGain();
      jg.gain.setValueAtTime(0.28, bt);
      jg.gain.exponentialRampToValueAtTime(0.001, bt + 0.12);
      jet.connect(jhp);
      jhp.connect(jg);
      jg.connect(out);
      jet.start(bt);
      jet.stop(bt + 0.13);

      this._playSaturatedSubImpact(bt, 0.34, 82, 42, 0.28, out);
    }
  }

  /** @private Dry military 120mm mortar physics: dull 105Hz propellant thump + 580Hz 0.08s tube ring -> 0.35s filtered noise air-shear (ZERO tonal pitch-sweep whistle!). */
  _playMortarThumpAndWhistle(startTime, pan = 0, approachSec = 0.35) {
    const ctx = this.ctx;
    const out = this._panned(this.sfxBus, pan, startTime);

    // Dense 160-340 Hz mortar tube kick & 980 Hz primer crack
    this._playCombatBodySnap(startTime, out, {
      bodyFreqFrom: 260,
      bodyFreqTo: 162,
      bodyDur: 0.15,
      bodyGain: 0.24,
      snapFreq: 980,
      snapDur: 0.065,
      snapGain: 0.20
    });
    // 1. Tube exit: short dull metallic propellant charge impulse (105 Hz thump)
    const thump = this._track(ctx.createOscillator(), this._sfxNodes);
    const thumpGain = ctx.createGain();
    thump.type = 'sine';
    thump.frequency.setValueAtTime(105, startTime);
    thumpGain.gain.setValueAtTime(0.28, startTime);
    thumpGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.085);
    thump.connect(thumpGain);
    thumpGain.connect(out);
    thump.start(startTime);
    thump.stop(startTime + 0.095);

    // Brief metallic mortar barrel ring (fixed 580 Hz damped over 0.08s, zero pitch-glide!)
    const ring = this._track(ctx.createOscillator(), this._sfxNodes);
    const ringBp = ctx.createBiquadFilter();
    const ringGain = ctx.createGain();
    ring.type = 'triangle';
    ring.frequency.setValueAtTime(580, startTime);
    ringBp.type = 'bandpass';
    ringBp.frequency.setValueAtTime(580, startTime);
    ringBp.Q.value = 4.5;
    ringGain.gain.setValueAtTime(0.075, startTime);
    ringGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.08);
    ring.connect(ringBp);
    ringBp.connect(ringGain);
    ringGain.connect(out);
    ring.start(startTime);
    ring.stop(startTime + 0.09);

    if (this.noiseBuffer) {
      const puff = this._track(ctx.createBufferSource(), this._sfxNodes);
      puff.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(580, startTime);
      bp.Q.value = 2.0;
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(0.16, startTime);
      pg.gain.exponentialRampToValueAtTime(0.001, startTime + 0.08);
      puff.connect(bp);
      bp.connect(pg);
      pg.connect(out);
      puff.start(startTime);
      puff.stop(startTime + 0.09);
    }

    // 2. Incoming approach (0.35s before burst): quiet narrowband air-shear rustle from filtered noise ONLY
    //    (bandpass noise 950 -> 420 Hz, ZERO tonal sine/triangle oscillator whistle!)
    const shearDur = Math.max(0.28, Math.min(0.45, Number(approachSec) || 0.35));
    const shearStart = startTime + 0.08;
    if (this.noiseBuffer) {
      const air = this._track(ctx.createBufferSource(), this._sfxNodes);
      air.buffer = this.noiseBuffer;
      const abp = ctx.createBiquadFilter();
      abp.type = 'bandpass';
      abp.frequency.setValueAtTime(950, shearStart);
      abp.frequency.exponentialRampToValueAtTime(420, shearStart + shearDur);
      abp.Q.value = 3.2;
      const ag = ctx.createGain();
      ag.gain.setValueAtTime(0.001, shearStart);
      ag.gain.linearRampToValueAtTime(0.052, shearStart + shearDur * 0.65);
      ag.gain.exponentialRampToValueAtTime(0.001, shearStart + shearDur);
      air.connect(abp);
      abp.connect(ag);
      ag.connect(out);
      air.start(shearStart);
      air.stop(shearStart + shearDur + 0.02);
    }
  }

  /** @private */
  _playRocketWhoosh(startTime, dur, centerFreq, pan = 0) {
    const ctx = this.ctx;
    const out = this._panned(this.sfxBus, pan, startTime);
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
      ng.gain.linearRampToValueAtTime(0.16, startTime + 0.04);
      ng.gain.exponentialRampToValueAtTime(0.001, startTime + dur);

      n.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      n.start(startTime);
      n.stop(startTime + dur + 0.02);
    }

    const osc = this._track(ctx.createOscillator(), this._sfxNodes);
    const og = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(230, startTime);
    osc.frequency.exponentialRampToValueAtTime(92, startTime + dur);
    og.gain.setValueAtTime(0.06, startTime);
    og.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
    osc.connect(og);
    og.connect(out);
    osc.start(startTime);
    osc.stop(startTime + dur + 0.02);
  }

  /** @private */
  _playMissileRoar(startTime, dur, pan = 0) {
    this._playRocketWhoosh(startTime, dur, 480, pan);
    const ctx = this.ctx;
    const out = this._panned(this.sfxBus, pan, startTime);
    const sub = this._track(ctx.createOscillator(), this._sfxNodes);
    const sg = ctx.createGain();
    sub.type = 'sawtooth';
    sub.frequency.setValueAtTime(115, startTime);
    sub.frequency.linearRampToValueAtTime(48, startTime + dur);
    sg.gain.setValueAtTime(0.14, startTime);
    sg.gain.exponentialRampToValueAtTime(0.001, startTime + dur);
    sub.connect(sg);
    sg.connect(out);
    sub.start(startTime);
    sub.stop(startTime + dur + 0.02);
  }

  /** @private RC4.1 Dry RF static jammer interference burst (zero arcade laser zap!) */
  _playEmpZap(startTime, pan = 0) {
    const ctx = this.ctx;
    const out = this._panned(this.sfxBus, pan, startTime);
    if (this.noiseBuffer) {
      const n = this._track(ctx.createBufferSource(), this._sfxNodes);
      n.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(1650, startTime);
      bp.Q.value = 3.2;
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.001, startTime);
      ng.gain.linearRampToValueAtTime(0.095, startTime + 0.008);
      ng.gain.exponentialRampToValueAtTime(0.001, startTime + 0.14);
      n.connect(bp);
      bp.connect(ng);
      ng.connect(out);
      n.start(startTime, 0.31, 0.16);
    }
    const hum = this._track(ctx.createOscillator(), this._sfxNodes);
    const lpf = ctx.createBiquadFilter();
    const hg = ctx.createGain();
    hum.type = 'triangle';
    hum.frequency.setValueAtTime(102, startTime);
    lpf.type = 'lowpass';
    lpf.frequency.value = 260;
    hg.gain.setValueAtTime(0.055, startTime);
    hg.gain.exponentialRampToValueAtTime(0.001, startTime + 0.15);
    hum.connect(lpf);
    lpf.connect(hg);
    hg.connect(out);
    hum.start(startTime);
    hum.stop(startTime + 0.16);
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 5. STORY-MOVE REPORTAGE FOLEY (Boot Gravel, Heavy Breath, Ricochet, Breach, Crowbar)
  // ═══════════════════════════════════════════════════════════════════════

  playSquadSprintFoley(durationSec = 1.65) {
    const ctx = this._ensureReady();
    if (!ctx || !this.noiseBuffer) return;
    const dur = Math.max(0.6, Math.min(2.4, durationSec));
    if (this._playSfxSample('squad_run_loop', {
      bus: this.camBus || this.sfxBus,
      gain: 0.42,
      rateJitter: 0.03,
      maxPolyphony: 1,
      durationSec: dur,
      fadeInSec: 0.05,
      fadeOutSec: 0.16,
      loop: true,
      trackSet: this._camNodes
    })) {
      return;
    }
    const now = ctx.currentTime;
    const steps = Math.max(3, Math.floor(dur / 0.195));

    for (let i = 0; i < steps; i++) {
      const st = now + 0.03 + i * 0.19;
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

  playNearMissSnap(pan = 0) {
    if (!this._allowSfx('near_miss_snap')) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;
    if (this._playSfxSample('bullet_impact', {
      bus: this.camBus || this.sfxBus,
      gain: 0.52,
      pan,
      rateJitter: 0.045,
      maxPolyphony: 2,
      maxDurationSec: 0.68,
      fadeOutSec: 0.08,
      trackSet: this._camNodes
    })) {
      return true;
    }
    const now = ctx.currentTime;
    const out = this._panned(this.camBus, pan, now);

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
      sg.connect(out);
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
    rg.connect(out);
    ric.start(now + 0.025);
    ric.stop(now + 0.24);
    return true;
  }

  playBreachGrenade(pan = 0) {
    if (!this._allowSfx('breach_grenade')) return false;
    const ctx = this._ensureReady();
    if (!ctx) return false;
    if (this._playSfxSample('grenade_blast', {
      bus: this.impactBus || this.sfxBus,
      gain: 0.78,
      pan,
      rateJitter: 0.03,
      maxPolyphony: 2,
      maxDurationSec: 2.2,
      fadeOutSec: 0.14
    })) {
      return true;
    }
    const now = ctx.currentTime;
    const out = this._panned(this.sfxBus, pan, now);

    this._playSaturatedSubImpact(now, 0.32, 138, 42, 0.26, out);

    if (this.noiseBuffer) {
      const n = this._track(ctx.createBufferSource(), this._sfxNodes);
      n.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(680, now);
      lp.frequency.exponentialRampToValueAtTime(140, now + 0.26);
      const ng = ctx.createGain();
      ng.gain.setValueAtTime(0.15, now);
      ng.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
      n.connect(lp);
      lp.connect(ng);
      ng.connect(out);
      n.start(now);
      n.stop(now + 0.30);
    }
    return true;
  }

  playArmorCornerRumble(durationSec = 1.45, pan = 0) {
    const ctx = this._ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;
    const dur = Math.max(0.6, Math.min(2.2, durationSec));
    const out = this._panned(this.camBus, pan, now);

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
    g.connect(out);
    osc.start(now);
    osc.stop(now + dur + 0.03);
  }

  playCrowbarCrateOpen(pan = 0) {
    const ctx = this._ensureReady();
    if (!ctx) return;
    const now = ctx.currentTime;
    const out = this._panned(this.sfxBus, pan, now);

    // Dry steel crowbar pry + wood splinter + heavy metal crate latch clank (ZERO 8-bit arpeggio!)
    if (this.noiseBuffer) {
      const pry = this._track(ctx.createBufferSource(), this._sfxNodes);
      pry.buffer = this.noiseBuffer;
      const bp = ctx.createBiquadFilter();
      bp.type = 'bandpass';
      bp.frequency.setValueAtTime(920, now);
      bp.frequency.exponentialRampToValueAtTime(2200, now + 0.13);
      bp.Q.value = 2.6;
      const pg = ctx.createGain();
      pg.gain.setValueAtTime(0.14, now);
      pg.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
      pry.connect(bp);
      bp.connect(pg);
      pg.connect(out);
      pry.start(now);
      pry.stop(now + 0.15);

      const lid = this._track(ctx.createBufferSource(), this._sfxNodes);
      lid.buffer = this.noiseBuffer;
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(420, now + 0.15);
      const lg = ctx.createGain();
      lg.gain.setValueAtTime(0.20, now + 0.15);
      lg.gain.exponentialRampToValueAtTime(0.001, now + 0.26);
      lid.connect(lp);
      lp.connect(lg);
      lg.connect(out);
      lid.start(now + 0.15);
      lid.stop(now + 0.27);
    }
    this.playSupply(pan);
  }

  /**
   * Procedural heavy folded-paper map rustle SFX (Silent Hill 2 handheld document inspection).
   * Strictly Web Audio API (cdnHits = 0), strictly respects mute / audioMode === 'off'.
   */
  playPaperMapRustleSfx(action = 'open') {
    const isClose = action === 'close';
    if (this.muted || this.audioMode === 'off' || this._bgSuspended) {
      this._paperRustleBlockedByMuteCount = (this._paperRustleBlockedByMuteCount || 0) + 1;
      return { played: false, muted: true, action };
    }
    this._paperRustleCount = (this._paperRustleCount || 0) + 1;
    this._lastPaperRustleAction = action;
    const ctx = this._ensureReady();
    if (!ctx) return { played: true, muted: false, action, unlocked: false };
    const now = ctx.currentTime || 0;
    const out = this.sfxBus || this.masterGain || ctx.destination;
    try {
      if (this.noiseBuffer) {
        // 3 staggered crinkling bandpass noise sweeps mimicking thick unfolded/folded map parchment
        const layers = isClose
          ? [
              { delay: 0.00, dur: 0.11, f0: 1950, f1: 1120, q: 2.2, peak: 0.13 },
              { delay: 0.06, dur: 0.12, f0: 1450, f1: 780,  q: 1.9, peak: 0.10 }
            ]
          : [
              { delay: 0.00, dur: 0.12, f0: 1180, f1: 2350, q: 2.1, peak: 0.14 },
              { delay: 0.075, dur: 0.14, f0: 2100, f1: 1420, q: 2.4, peak: 0.16 },
              { delay: 0.155, dur: 0.13, f0: 1620, f1: 2680, q: 2.0, peak: 0.11 }
            ];
        for (let i = 0; i < layers.length; i++) {
          const L = layers[i];
          const src = this._track(ctx.createBufferSource(), this._sfxNodes);
          src.buffer = this.noiseBuffer;
          const hp = ctx.createBiquadFilter();
          hp.type = 'highpass';
          hp.frequency.setValueAtTime(520, now + L.delay);
          const bp = ctx.createBiquadFilter();
          bp.type = 'bandpass';
          bp.frequency.setValueAtTime(L.f0, now + L.delay);
          bp.frequency.exponentialRampToValueAtTime(L.f1, now + L.delay + L.dur);
          bp.Q.setValueAtTime(L.q, now + L.delay);
          const g = ctx.createGain();
          g.gain.setValueAtTime(0.0001, now + L.delay);
          g.gain.linearRampToValueAtTime(L.peak, now + L.delay + 0.022);
          g.gain.exponentialRampToValueAtTime(0.0008, now + L.delay + L.dur);
          src.connect(hp).connect(bp).connect(g).connect(out);
          src.start(now + L.delay, (i * 0.37) % 1.2, L.dur + 0.02);
        }
      }
      // Subtle muffled crease-fold tap (low body snap of stiff paper stock)
      const osc = this._track(ctx.createOscillator(), this._sfxNodes);
      osc.type = 'triangle';
      const tapT = now + (isClose ? 0.04 : 0.09);
      osc.frequency.setValueAtTime(isClose ? 215 : 265, tapT);
      osc.frequency.exponentialRampToValueAtTime(98, tapT + 0.055);
      const og = ctx.createGain();
      og.gain.setValueAtTime(0.0001, tapT);
      og.gain.linearRampToValueAtTime(0.045, tapT + 0.009);
      og.gain.exponentialRampToValueAtTime(0.0008, tapT + 0.062);
      osc.connect(og).connect(out);
      osc.start(tapT);
      osc.stop(tapT + 0.07);
    } catch {}
    return { played: true, muted: false, action };
  }

  getPaperMapAudioState() {
    return {
      muted: Boolean(this.muted || this.audioMode === 'off'),
      playCount: this._paperRustleCount || 0,
      blockedByMuteCount: this._paperRustleBlockedByMuteCount || 0,
      lastAction: this._lastPaperRustleAction || null
    };
  }
}

export const soundEngine = new SoundEngine();

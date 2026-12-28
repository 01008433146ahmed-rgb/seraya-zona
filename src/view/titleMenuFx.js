// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Dynamic 60 FPS Main Menu Atmospheric Layer (Canvas 2D)
// Synchronized strictly to the photorealistic street-combat key-art
// (`assets/hud/menu_splash_bakhmut.webp`):
//   - Inertial mouse parallax (±14 px X, ±8 px Y, scale(1.055)) + handheld breathing
//   - Multi-frequency live firelight & reflections at exact art fire sources
//   - Soft translucent smoke wisps (`alpha 0.05..0.14`) from left balcony & deep street
//   - High-frequency rotor-disc shimmer & tiny LED heartbeat locked onto the art's
//     existing FPV drone at (72.8%, 30.8%) — ZERO duplicate vector drone silhouette!
//   - 68 foreground wind-swept embers & ash flakes over cracked asphalt & tracks
// Strict lifecycle: pauses on `document.hidden` / `window.blur`, and fully
// cancels rAF + detaches listeners with 0.00 ms overhead once battle starts.
// ═══════════════════════════════════════════════════════════════════════════

export class TitleMenuFxController {
  constructor() {
    this._rafId = null;
    this._active = false;
    this._pausedByVisibility = false;
    this._canvas = null;
    this._ctx = null;
    this._splashImg = null;
    this._w = 1920;
    this._h = 1080;
    this._lastTs = 0;
    this._elapsed = 0;

    // Smooth mouse parallax (±14 px X, ±8 px Y) + handheld camera breathing
    this._mouseNormX = 0;
    this._mouseNormY = 0;
    this._parX = 0;
    this._parY = 0;

    this._smokeDarkSprite = null;
    this._smokeWarmSprite = null;
    this._smokePuffs = [];
    this._embers = [];
    this._ash = [];

    this._onMouseMove = this._handleMouseMove.bind(this);
    this._onResize = this._handleResize.bind(this);
    this._onVisChange = this._handleVisChange.bind(this);
    this._onBlur = this._handleBlur.bind(this);
    this._onFocus = this._handleFocus.bind(this);
    this._tickBound = this._tick.bind(this);
  }

  isActive() {
    return Boolean(this._active && this._rafId !== null);
  }

  start() {
    if (typeof window === 'undefined' || typeof document === 'undefined') return;
    try {
      const qs = new URLSearchParams(window.location.search || '');
      if (qs.get('skipIntro') === '1') {
        this.stop();
        return;
      }
    } catch (_) {}

    const titleEl = document.getElementById('title-screen');
    if (!titleEl || titleEl.classList.contains('hidden')) {
      this.stop();
      return;
    }

    this._canvas = document.getElementById('title-bg-canvas');
    this._splashImg = document.getElementById('title-splash-img');
    if (!this._canvas) return;
    this._ctx = this._canvas.getContext('2d', { alpha: true });
    if (!this._ctx) return;

    this._canvas.style.display = 'block';
    this._handleResize();
    this._ensureSpritesAndParticles();

    if (!this._active) {
      this._active = true;
      this._pausedByVisibility = Boolean(document.hidden);
      this._lastTs = 0;
      window.addEventListener('mousemove', this._onMouseMove, { passive: true });
      window.addEventListener('resize', this._onResize, { passive: true });
      document.addEventListener('visibilitychange', this._onVisChange);
      window.addEventListener('blur', this._onBlur);
      window.addEventListener('focus', this._onFocus);
    }

    if (!this._pausedByVisibility && this._rafId === null) {
      this._rafId = requestAnimationFrame(this._tickBound);
    }
    window.__gzMenuFxActive = this.isActive();
  }

  stop() {
    this._active = false;
    this._pausedByVisibility = false;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (typeof window !== 'undefined') {
      window.removeEventListener('mousemove', this._onMouseMove);
      window.removeEventListener('resize', this._onResize);
      window.removeEventListener('blur', this._onBlur);
      window.removeEventListener('focus', this._onFocus);
      window.__gzMenuFxActive = false;
    }
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', this._onVisChange);
    }
    if (this._ctx && this._canvas) {
      this._ctx.clearRect(0, 0, this._canvas.width, this._canvas.height);
      this._canvas.style.display = 'none';
    }
    if (this._splashImg) {
      this._splashImg.style.transform = '';
    }
    this._mouseNormX = 0;
    this._mouseNormY = 0;
    this._parX = 0;
    this._parY = 0;
  }

  _handleMouseMove(e) {
    const w = Math.max(1, window.innerWidth);
    const h = Math.max(1, window.innerHeight);
    this._mouseNormX = ((e.clientX / w) - 0.5) * 2.0;
    this._mouseNormY = ((e.clientY / h) - 0.5) * 2.0;
  }

  _handleResize() {
    if (!this._canvas) return;
    const w = Math.max(320, Math.round(window.innerWidth || 1920));
    const h = Math.max(240, Math.round(window.innerHeight || 1080));
    if (this._canvas.width !== w || this._canvas.height !== h) {
      this._canvas.width = w;
      this._canvas.height = h;
    }
    this._w = w;
    this._h = h;
  }

  _handleVisChange() {
    if (!this._active) return;
    if (document.hidden) {
      this._pausedByVisibility = true;
      if (this._rafId !== null) {
        cancelAnimationFrame(this._rafId);
        this._rafId = null;
      }
    } else {
      this._pausedByVisibility = false;
      this._lastTs = 0;
      if (this._rafId === null) {
        this._rafId = requestAnimationFrame(this._tickBound);
      }
    }
    if (typeof window !== 'undefined') window.__gzMenuFxActive = this.isActive();
  }

  _handleBlur() {
    if (!this._active) return;
    this._pausedByVisibility = true;
    if (this._rafId !== null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
    if (typeof window !== 'undefined') window.__gzMenuFxActive = this.isActive();
  }

  _handleFocus() {
    if (!this._active || document.hidden) return;
    this._pausedByVisibility = false;
    this._lastTs = 0;
    if (this._rafId === null) {
      this._rafId = requestAnimationFrame(this._tickBound);
    }
    if (typeof window !== 'undefined') window.__gzMenuFxActive = this.isActive();
  }

  _ensureSpritesAndParticles() {
    if (!this._smokeDarkSprite) {
      // Very soft feathered translucent wisps (`alpha 0.05..0.14`, ZERO harsh grey discs)
      this._smokeDarkSprite = this._makePuffSprite(160, [
        [0.00, 'rgba(28, 30, 34, 0.24)'],
        [0.34, 'rgba(38, 40, 45, 0.16)'],
        [0.68, 'rgba(46, 48, 52, 0.06)'],
        [1.00, 'rgba(30, 32, 36, 0.00)']
      ]);
      this._smokeWarmSprite = this._makePuffSprite(160, [
        [0.00, 'rgba(225, 122, 46, 0.20)'],
        [0.36, 'rgba(130, 72, 38, 0.12)'],
        [0.70, 'rgba(54, 44, 38, 0.05)'],
        [1.00, 'rgba(30, 26, 24, 0.00)']
      ]);
    }

    if (this._smokePuffs.length === 0) {
      let seed = 482711;
      const rand = () => {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        return seed / 4294967296;
      };

      // Two smoke emitters strictly locked to art coordinates:
      // 0: Burning left 1-464 balcony (0.410, 0.230), drifting up-left
      // 1: Deep street battle haze behind BTR-82A (0.815, 0.435), drifting slowly up-right
      for (let i = 0; i < 22; i++) {
        const isBalcony = i < 14;
        this._smokePuffs.push({
          emitter: isBalcony ? 0 : 1,
          age: rand(),
          speed: isBalcony ? (0.065 + rand() * 0.042) : (0.042 + rand() * 0.028),
          driftX: isBalcony ? (-0.045 - rand() * 0.045) : (0.032 + rand() * 0.038),
          riseY: isBalcony ? (0.24 + rand() * 0.10) : (0.18 + rand() * 0.08),
          baseR: isBalcony ? (0.034 + rand() * 0.024) : (0.040 + rand() * 0.028),
          growR: isBalcony ? (0.088 + rand() * 0.048) : (0.095 + rand() * 0.052),
          phase: rand() * Math.PI * 2,
          warm: isBalcony && (i % 3 === 0)
        });
      }

      // 50 bright orange-gold embers with velocity trails sweeping low across cracked asphalt,
      // tank tracks & concrete blocks in front of the advancing assault squad
      for (let i = 0; i < 50; i++) {
        this._embers.push({
          x: 0.18 + rand() * 0.82,
          y: 0.44 + rand() * 0.56,
          vx: 0.080 + rand() * 0.140,
          vy: -(0.018 + rand() * 0.048),
          size: 1.3 + rand() * 2.0,
          alpha: 0.52 + rand() * 0.46,
          phase: rand() * Math.PI * 2,
          hueShift: rand()
        });
      }

      // 18 small dark ash flakes drifting across mid-foreground
      for (let i = 0; i < 18; i++) {
        this._ash.push({
          x: rand(),
          y: 0.18 + rand() * 0.78,
          vx: 0.028 + rand() * 0.042,
          vy: 0.006 + rand() * 0.018,
          size: 1.8 + rand() * 2.4,
          angle: rand() * Math.PI * 2,
          spin: (rand() - 0.5) * 2.4,
          phase: rand() * Math.PI * 2
        });
      }
    }
  }

  _makePuffSprite(size, stops) {
    const cv = document.createElement('canvas');
    cv.width = size;
    cv.height = size;
    const ctx = cv.getContext('2d');
    const c = size * 0.5;
    const g = ctx.createRadialGradient(c, c, size * 0.04, c, c, c);
    for (const [t, col] of stops) g.addColorStop(t, col);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, size, size);
    return cv;
  }

  _tick(ts) {
    if (!this._active || this._pausedByVisibility) {
      this._rafId = null;
      return;
    }
    this._rafId = requestAnimationFrame(this._tickBound);

    if (!this._lastTs) this._lastTs = ts;
    const dt = Math.min(0.05, Math.max(0.001, (ts - this._lastTs) * 0.001));
    this._lastTs = ts;
    this._elapsed += dt;
    const t = this._elapsed;

    // 1. Inertial mouse parallax (±14 px X, ±8 px Y) + smooth handheld breathing (~0.18 Hz)
    const SCALE = 1.055;
    const breathX = Math.sin(t * Math.PI * 2 * 0.18) * 3.4;
    const breathY = Math.cos(t * Math.PI * 2 * 0.14) * 2.2;
    const targetParX = -this._mouseNormX * 14.0 + breathX;
    const targetParY = -this._mouseNormY * 8.0 + breathY;
    const k = 1.0 - Math.exp(-dt * 4.8);
    this._parX += (targetParX - this._parX) * k;
    this._parY += (targetParY - this._parY) * k;

    if (this._splashImg) {
      this._splashImg.style.transform = `translate3d(${this._parX.toFixed(2)}px, ${this._parY.toFixed(2)}px, 0) scale(${SCALE})`;
    }

    const ctx = this._ctx;
    const w = this._w;
    const h = this._h;
    ctx.clearRect(0, 0, w, h);

    // Helper: map normalized [0..1] art coordinates through the EXACT same transform
    // (`translate3d(parX, parY, 0) scale(1.055)` around center) so anchored FX never drift off the art!
    const artX = (nx) => w * 0.5 + (nx - 0.5) * w * SCALE + this._parX;
    const artY = (ny) => h * 0.5 + (ny - 0.5) * h * SCALE + this._parY;

    // 2. Soft translucent smoke wisps (`alpha 0.05..0.14`) from left balcony & deep street behind BTR-82A
    for (let i = 0; i < this._smokePuffs.length; i++) {
      const p = this._smokePuffs[i];
      p.age += p.speed * dt;
      if (p.age >= 1.0) p.age -= 1.0;

      const u = p.age;
      const emX = p.emitter === 0 ? 0.410 : 0.815;
      const emY = p.emitter === 0 ? 0.230 : 0.435;
      const sway = Math.sin(t * 0.82 + p.phase + u * 3.2) * 0.012 * u;
      const sx = artX(emX + p.driftX * u + sway);
      const sy = artY(emY - p.riseY * u);
      const rad = (p.baseR + p.growR * u) * w;
      const fadeIn = Math.min(1.0, u / 0.18);
      const fadeOut = Math.max(0.0, 1.0 - Math.max(0.0, (u - 0.50) / 0.50));
      const alpha = fadeIn * fadeOut * (p.warm ? 0.54 : 0.46);
      if (alpha <= 0.008) continue;

      ctx.globalAlpha = alpha;
      const sprite = (p.warm && u < 0.42) ? this._smokeWarmSprite : this._smokeDarkSprite;
      ctx.drawImage(sprite, sx - rad, sy - rad, rad * 2, rad * 2);
    }
    ctx.globalAlpha = 1.0;

    // 3. Multi-frequency live firelight & reflections strictly at the art's 4 fire sources + tank ERA/asphalt
    const f1 = 0.72 + 0.14 * Math.sin(t * 7.6) + 0.09 * Math.sin(t * 14.3 + 1.2) + 0.05 * Math.cos(t * 22.1);
    const f2 = 0.74 + 0.13 * Math.sin(t * 6.4 + 2.1) + 0.08 * Math.cos(t * 15.8 + 0.4) + 0.05 * Math.sin(t * 19.7);

    ctx.save();
    ctx.globalCompositeOperation = 'screen';

    const fireSources = [
      [0.410, 0.230, 0.092, 0.34 * f1], // Burning left 1-464 balcony
      [0.328, 0.588, 0.068, 0.28 * f2], // Ground fire near plinth left of tank
      [0.682, 0.382, 0.048, 0.24 * f2], // Mid-street burning building window
      [0.880, 0.520, 0.054, 0.22 * f1]  // Deep street fire behind BTR-82A
    ];
    for (const [fxN, fyN, frN, peak] of fireSources) {
      const fx = artX(fxN);
      const fy = artY(fyN);
      const fr = frN * w;
      const g = ctx.createRadialGradient(fx, fy, fr * 0.06, fx, fy, fr);
      g.addColorStop(0.00, `rgba(255, 174, 72, ${peak.toFixed(3)})`);
      g.addColorStop(0.42, `rgba(232, 102, 34, ${(peak * 0.48).toFixed(3)})`);
      g.addColorStop(1.00, 'rgba(120, 42, 12, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(fx, fy, fr, 0, Math.PI * 2);
      ctx.fill();
    }

    // Warm firelight bounce on tank ERA skirt & wet cracked asphalt
    for (const [rxN, ryN, rrN, peak] of [
      [0.465, 0.585, 0.110, 0.11 * f1],
      [0.425, 0.825, 0.135, 0.09 * f2]
    ]) {
      const rx = artX(rxN);
      const ry = artY(ryN);
      const rr = rrN * w;
      const rg = ctx.createRadialGradient(rx, ry, rr * 0.08, rx, ry, rr);
      rg.addColorStop(0.00, `rgba(255, 146, 56, ${peak.toFixed(3)})`);
      rg.addColorStop(0.55, `rgba(198, 86, 30, ${(peak * 0.42).toFixed(3)})`);
      rg.addColorStop(1.00, 'rgba(0, 0, 0, 0)');
      ctx.fillStyle = rg;
      ctx.beginPath();
      ctx.arc(rx, ry, rr, 0, Math.PI * 2);
      ctx.fill();
    }

    // 4. High-frequency rotor-disc shimmer & tiny LED pulse locked onto the art's EXISTING FPV drone (72.8%, 30.8%)
    //    (ZERO duplicate vector drone silhouette!)
    const dx = artX(0.728);
    const dy = artY(0.308);
    const s = (w / 1920) * SCALE;
    const rotorOffsets = [[-22, -7], [22, -7], [-17, 2], [17, 2]];
    for (let i = 0; i < rotorOffsets.length; i++) {
      const [ox, oy] = rotorOffsets[i];
      const shimmer = 0.10 + 0.12 * Math.sin(t * 58.0 + i * 1.9);
      ctx.fillStyle = `rgba(220, 232, 245, ${shimmer.toFixed(3)})`;
      ctx.beginPath();
      ctx.ellipse(dx + ox * s, dy + oy * s, 11.5 * s, 1.9 * s, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    // Tiny tactical status LED heartbeat on the existing drone chassis
    const ledPulse = Math.max(0, Math.sin(t * 5.6));
    if (ledPulse > 0.25) {
      const la = (ledPulse - 0.25) / 0.75;
      ctx.fillStyle = `rgba(255, 92, 48, ${(0.82 * la).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(dx + 1.5 * s, dy + 2.0 * s, 1.7 * s, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = `rgba(255, 112, 58, ${(0.28 * la).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(dx + 1.5 * s, dy + 2.0 * s, 6.0 * s, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 5. Drifting small dark ash flakes
    ctx.fillStyle = 'rgba(22, 22, 24, 0.50)';
    for (let i = 0; i < this._ash.length; i++) {
      const a = this._ash[i];
      a.x += a.vx * dt;
      a.y += (a.vy + Math.sin(t * 1.6 + a.phase) * 0.007) * dt;
      a.angle += a.spin * dt;
      if (a.x > 1.05) { a.x = -0.04; a.y = 0.16 + ((a.y * 1.37) % 0.75); }
      if (a.y > 1.04) { a.y = 0.14; }
      const ax = a.x * w + this._parX * 1.25;
      const ay = a.y * h + this._parY * 1.25;
      ctx.save();
      ctx.translate(ax, ay);
      ctx.rotate(a.angle);
      ctx.fillRect(-a.size * 0.5, -a.size * 0.28, a.size, a.size * 0.56);
      ctx.restore();
    }

    // 6. Foreground wind-swept orange-gold embers with short velocity trails over cracked asphalt,
    //    tank tracks & concrete blocks in front of the assault squad
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';
    for (let i = 0; i < this._embers.length; i++) {
      const e = this._embers[i];
      const turbY = Math.sin(t * 3.4 + e.phase + e.x * 8.5) * 0.016;
      e.x += e.vx * dt;
      e.y += (e.vy + turbY) * dt;
      if (e.x > 1.04 || e.y < 0.20) {
        e.x = 0.16 + ((i * 0.041) % 0.62);
        e.y = 0.62 + ((i * 0.057) % 0.38);
      }
      const ex = e.x * w + this._parX * 1.32;
      const ey = e.y * h + this._parY * 1.32;
      const trailX = ex - e.vx * w * 0.022;
      const trailY = ey - (e.vy + turbY) * h * 0.022;
      const twinkle = 0.65 + 0.35 * Math.sin(t * 9.8 + e.phase);
      const a = e.alpha * twinkle;

      const gCol = Math.round(138 + e.hueShift * 78);
      const bCol = Math.round(30 + e.hueShift * 34);
      ctx.strokeStyle = `rgba(255, ${gCol}, ${bCol}, ${(a * 0.85).toFixed(3)})`;
      ctx.lineWidth = e.size * 0.85;
      ctx.beginPath();
      ctx.moveTo(trailX, trailY);
      ctx.lineTo(ex, ey);
      ctx.stroke();

      ctx.fillStyle = `rgba(255, 228, 152, ${Math.min(1, a * 1.1).toFixed(3)})`;
      ctx.beginPath();
      ctx.arc(ex, ey, e.size * 0.50, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
}

export const titleMenuFx = new TitleMenuFxController();

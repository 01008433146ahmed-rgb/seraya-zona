// ═══════════════════════════════════════════════════════════════════════
// OPTIC & OSD OVERLAY — 2D Canvas Renderer for 1st-Person Sights & FPV
// Supports: fpv_fiber, fpv_radio, tank_sight, sniper_pso, atgm_thermal,
// ai_drone, bomber_cam, heli_hud, plus static signal loss cut on impact.
// ═══════════════════════════════════════════════════════════════════════

export function createOpticOverlay(canvas) {
  const ctx = canvas.getContext('2d');
  let width = 1920;
  let height = 1080;
  let renderedThisFrame = false;

  function resize(w, h) {
    width = w;
    height = h;
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
  }

  function clear() {
    renderedThisFrame = false;
    ctx.clearRect(0, 0, width, height);
  }

  // Lazily cached high-frequency analog grain tiles (strictly 192x108 <= 256x256, 2D canvas only -> 0 WebGL VRAM!)
  const GRAIN_W = 192;
  const GRAIN_H = 108;
  let grainTiles = null;

  function ensureGrainTiles() {
    if (grainTiles) return grainTiles;
    grainTiles = [];
    if (typeof document === 'undefined') return grainTiles;
    for (let t = 0; t < 3; t++) {
      const c = document.createElement('canvas');
      c.width = GRAIN_W;
      c.height = GRAIN_H;
      const gctx = c.getContext('2d');
      if (!gctx) continue;
      const img = gctx.createImageData(GRAIN_W, GRAIN_H);
      const data = img.data;
      let s = ((t + 1) * 2654435761) >>> 0;
      const next = () => {
        s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
        return s / 4294967296;
      };
      for (let i = 0; i < data.length; i += 4) {
        // Fine monochrome analog snow with subtle horizontal correlation (TV scan grain, zero coarse bricks)
        const r = next();
        const r2 = next();
        const lum = Math.floor((r * 0.65 + r2 * 0.35) * 235 + 10);
        data[i] = lum;
        data[i + 1] = lum;
        data[i + 2] = Math.min(255, lum + 4);
        // Vary alpha per pixel so semi-transparent static melts naturally over live video
        data[i + 3] = Math.floor(85 + Math.abs(r - 0.5) * 340);
      }
      gctx.putImageData(img, 0, 0);
      grainTiles.push(c);
    }
    return grainTiles;
  }

  function drawStaticNoise(amount, seed = 1) {
    if (amount <= 0.01) return;
    ctx.save();
    // Authentic 5.8GHz analog FPV VTX interference: fine high-frequency analog grain + thin 1px horizontal scanline jitter
    // (ZERO coarse rectangular bricks!)
    let s = (Math.floor(seed * 9973) + 1337) >>> 0;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };

    const fullLoss = amount >= 0.84;
    if (fullLoss) {
      ctx.fillStyle = `rgba(14, 16, 19, ${Math.min(0.84, 0.56 + (amount - 0.84) * 1.6).toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
    } else if (amount > 0.22) {
      // Soft desaturating RF wash as signal weakens near ground
      ctx.fillStyle = `rgba(14, 16, 19, ${(amount * 0.18).toFixed(3)})`;
      ctx.fillRect(0, 0, width, height);
    }

    // 1. High-frequency per-pixel analog grain snow (tiled from 192x108 micro-grain frames, randomized flip/offset)
    const tiles = ensureGrainTiles();
    if (tiles.length > 0) {
      const tileIdx = Math.floor(rnd() * tiles.length);
      const tile = tiles[tileIdx];
      const flipX = rnd() > 0.5 ? -1 : 1;
      const flipY = rnd() > 0.5 ? -1 : 1;
      const jitterX = (rnd() - 0.5) * 18;
      const jitterY = (rnd() - 0.5) * 10;
      ctx.save();
      ctx.globalAlpha = fullLoss ? Math.min(0.76, 0.58 + (amount - 0.84) * 1.1) : Math.min(0.54, amount * 0.62);
      ctx.imageSmoothingEnabled = true;
      ctx.translate(width * 0.5 + jitterX, height * 0.5 + jitterY);
      ctx.scale(flipX, flipY);
      ctx.drawImage(tile, -width * 0.54, -height * 0.54, width * 1.08, height * 1.08);
      ctx.restore();
    } else {
      // Headless fallback: crisp 1.2px micro-specks
      const speckCount = Math.round(fullLoss ? 900 : 140 + amount * 520);
      for (let i = 0; i < speckCount; i++) {
        const x = rnd() * width;
        const y = rnd() * height;
        const lum = rnd() > 0.5 ? 215 : 22;
        const a = amount * (0.18 + rnd() * 0.34);
        ctx.fillStyle = `rgba(${lum}, ${lum}, ${lum}, ${a.toFixed(3)})`;
        ctx.fillRect(x, y, 1.5, 1.0);
      }
    }

    // 2. Thin horizontal scanline jitter tears (0.8..1.3px tall fine RF sync lines, NEVER thick blocks!)
    const tearCount = Math.round(fullLoss ? 44 : 6 + amount * 30);
    for (let i = 0; i < tearCount; i++) {
      const y = Math.floor(rnd() * height) + 0.5;
      const bw = width * (0.06 + rnd() * 0.38);
      const bx = rnd() * (width - bw);
      const bright = rnd() > 0.42;
      const lum = bright ? Math.floor(205 + rnd() * 48) : Math.floor(10 + rnd() * 26);
      const a = (fullLoss ? 0.36 : amount * 0.42) * (0.35 + rnd() * 0.65);
      const h = 0.8 + rnd() * 0.65;
      ctx.fillStyle = `rgba(${lum}, ${lum}, ${lum}, ${a.toFixed(3)})`;
      ctx.fillRect(bx, y, bw, h);
    }

    // 3. Soft feathered rolling V-sync RF hum gradient (smooth analog roll, zero hard rectangular slabs)
    const bandCount = fullLoss ? 2 : amount > 0.30 ? 2 : 1;
    for (let b = 0; b < bandCount; b++) {
      const by = rnd() * height;
      const bh = Math.max(10, height * (0.04 + rnd() * 0.08));
      const grad = ctx.createLinearGradient(0, by, 0, by + bh);
      const peakA = (amount * (fullLoss ? 0.14 : 0.11)).toFixed(3);
      grad.addColorStop(0, 'rgba(210, 218, 226, 0)');
      grad.addColorStop(0.5, `rgba(210, 218, 226, ${peakA})`);
      grad.addColorStop(1, 'rgba(210, 218, 226, 0)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, by, width, bh);
    }

    if (fullLoss) {
      const fs = Math.round(height * 0.040);
      ctx.font = `700 ${fs}px "Cascadia Mono", Consolas, monospace`;
      const txt = 'NO VIDEO SIGNAL';
      const tw = ctx.measureText(txt).width;
      ctx.fillStyle = 'rgba(10, 12, 14, 0.72)';
      ctx.fillRect(width * 0.5 - tw * 0.5 - 16, height * 0.5 - fs * 0.76, tw + 32, fs * 1.28);
      ctx.fillStyle = 'rgba(238, 244, 240, 0.94)';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(txt, width * 0.5, height * 0.5 - fs * 0.10);
    }
    ctx.restore();
  }

  function drawScanlines(alpha = 0.08) {
    ctx.save();
    ctx.fillStyle = `rgba(0, 0, 0, ${alpha})`;
    for (let y = 0; y < height; y += 4) {
      ctx.fillRect(0, y, width, 1.5);
    }
    ctx.restore();
  }

  /**
   * Subtle documentary CMOS sensor grain + natural optical vignette.
   * Zero allocations, <0.3ms at 960x540 — gives every camera feed authentic frontline footage grit.
   */
  function drawSensorGrain(alpha = 0.055, seed = 1) {
    if (alpha <= 0.005) return;
    ctx.save();
    let s = (Math.floor(seed * 7919) + 4219) >>> 0;
    const rnd = () => {
      s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
      return s / 4294967296;
    };
    const count = 160;
    for (let i = 0; i < count; i++) {
      const gx = rnd() * width;
      const gy = rnd() * height;
      const bright = rnd() > 0.5 ? 235 : 14;
      const a = alpha * (0.45 + rnd() * 0.55);
      ctx.fillStyle = `rgba(${bright}, ${bright}, ${bright}, ${a.toFixed(3)})`;
      ctx.fillRect(gx, gy, 2.2, 2.2);
    }
    ctx.restore();
  }

  function drawCameraFilmFinish(seed = 1, opts = {}) {
    const {
      vignetteStrength = 0.42,
      grainAlpha = 0.048,
      showCornerTicks = true
    } = opts;
    const cx = width * 0.5;
    const cy = height * 0.5;

    ctx.save();
    // Subtle dark optical edge vignette (draws eye to muzzle/target, removes flat CG border look)
    const vig = ctx.createRadialGradient(cx, cy, height * 0.34, cx, cy, width * 0.64);
    vig.addColorStop(0, 'rgba(0, 0, 0, 0)');
    vig.addColorStop(0.76, `rgba(4, 6, 8, ${(vignetteStrength * 0.32).toFixed(3)})`);
    vig.addColorStop(1, `rgba(2, 4, 6, ${vignetteStrength.toFixed(3)})`);
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);

    if (showCornerTicks) {
      const mX = Math.round(width * 0.032);
      const mY = Math.round(height * 0.045);
      const len = Math.round(height * 0.038);
      ctx.strokeStyle = 'rgba(203, 213, 225, 0.28)';
      ctx.lineWidth = 1.6;
      const corners = [
        [mX, mY, 1, 1],
        [width - mX, mY, -1, 1],
        [mX, height - mY, 1, -1],
        [width - mX, height - mY, -1, -1]
      ];
      for (const [x0, y0, sx, sy] of corners) {
        ctx.beginPath();
        ctx.moveTo(x0, y0 + sy * len);
        ctx.lineTo(x0, y0);
        ctx.lineTo(x0 + sx * len, y0);
        ctx.stroke();
      }
    }
    ctx.restore();
    drawSensorGrain(grainAlpha, seed);
  }

  function drawFpvOsd(state) {
    const {
      isFiber = true,
      voltage = 23.4,
      timerSec = 0,
      pitchDeg = 0,
      rollDeg = 0,
      altM = 1.2,
      speedKmh = 0,
      distM = 52,
      staticLevel = 0.04,
      armed = true,
      seed = 1,
      batLabel = null,
      armLabel = null,
      linkLabel = null,
      warheadLabel = null
    } = state;

    const cx = width * 0.5;
    const cy = height * 0.5;
    const fs = Math.round(height * 0.022);

    // Slight goggles dark corners
    const vig = ctx.createRadialGradient(cx, cy, height * 0.34, cx, cy, width * 0.62);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(0.82, 'rgba(0,0,0,0.28)');
    vig.addColorStop(1, 'rgba(0,0,0,0.82)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);

    drawScanlines(isFiber ? 0.06 : 0.13);

    // Subtle film/CMOS grain on FPV optical feed
    drawSensorGrain(isFiber ? 0.032 : 0.068, seed);

    // Subtle analog video noise (zero on fiber, clean radio snow only when staticLevel > 0.02)
    if (staticLevel > 0.02 && staticLevel < 0.78) {
      drawStaticNoise(staticLevel, seed);
    }

    ctx.save();
    ctx.font = `700 ${fs}px "Cascadia Mono", Consolas, monospace`;
    ctx.fillStyle = 'rgba(238, 244, 232, 0.92)';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.lineWidth = 3;

    const drawOsdText = (txt, x, y, align = 'left') => {
      ctx.textAlign = align;
      ctx.strokeText(txt, x, y);
      ctx.fillText(txt, x, y);
    };

    const padX = width * 0.055;
    const padY = height * 0.11;

    // Top-left: Battery & Arming
    drawOsdText(batLabel || `BAT ${voltage.toFixed(1)}V [6S]`, padX, padY);
    drawOsdText(armLabel || (armed ? 'ARMED // ACRO' : 'DISARMED'), padX, padY + fs * 1.45);

    // Top-right: Link type & Flight Timer
    const mins = Math.floor(timerSec / 60).toString().padStart(2, '0');
    const secs = Math.floor(timerSec % 60).toString().padStart(2, '0');
    const ms = Math.floor((timerSec % 1) * 10);
    drawOsdText(
      linkLabel || (isFiber ? 'FIBER OPTIC: 100% [EW IMMUNE]' : `RSSI: ${Math.max(12, Math.round(92 - staticLevel * 120))}% 5.8G`),
      width - padX,
      padY,
      'right'
    );
    drawOsdText(`T+ ${mins}:${secs}.${ms}`, width - padX, padY + fs * 1.45, 'right');

    // Bottom-left: Altitude & Speed
    drawOsdText(`ALT ${altM.toFixed(1)} M`, padX, height - padY - fs * 1.45);
    drawOsdText(`SPD ${Math.round(speedKmh)} KM/H`, padX, height - padY);

    // Bottom-right: Range & Warhead
    drawOsdText(`RNG ${Math.max(0, Math.round(distM))} M`, width - padX, height - padY - fs * 1.45, 'right');
    drawOsdText(warheadLabel || 'WH: PG-7VL [LIVE]', width - padX, height - padY, 'right');

    // Subtle LOW RSSI warning when analog radio link degrades near horizon/EW zone
    if (!isFiber && staticLevel > 0.28 && staticLevel < 0.82) {
      ctx.save();
      ctx.fillStyle = 'rgba(244, 198, 108, 0.92)';
      drawOsdText('! LOW RSSI // EW INTERFERENCE !', cx, padY + fs * 0.5, 'center');
      ctx.restore();
    }

    // Artificial Horizon & Pitch Ladder (clean restrained Betaflight OSD with wide center target clearance)
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate((rollDeg * Math.PI) / 180);
    const pitchPx = (pitchDeg / 30) * (height * 0.14);
    ctx.strokeStyle = 'rgba(222, 236, 218, 0.42)';
    ctx.lineWidth = 1.5;
    for (let deg = -10; deg <= 10; deg += 10) {
      const y = pitchPx - (deg / 30) * (height * 0.14);
      const innerGap = width * 0.036;
      const halfW = deg === 0 ? width * 0.072 : width * 0.052;
      ctx.beginPath();
      ctx.moveTo(-halfW, y);
      ctx.lineTo(-innerGap, y);
      ctx.moveTo(innerGap, y);
      ctx.lineTo(halfW, y);
      ctx.stroke();
    }
    ctx.restore();

    // Center Crosshair
    ctx.strokeStyle = 'rgba(245, 250, 240, 0.92)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(cx - 26, cy);
    ctx.lineTo(cx - 8, cy);
    ctx.moveTo(cx + 8, cy);
    ctx.lineTo(cx + 26, cy);
    ctx.moveTo(cx, cy - 22);
    ctx.lineTo(cx, cy - 7);
    ctx.moveTo(cx, cy + 7);
    ctx.lineTo(cx, cy + 22);
    ctx.stroke();

    ctx.restore();

    if (staticLevel >= 0.78) {
      drawStaticNoise(staticLevel, seed);
    }
  }

  function drawTankSight(state) {
    const { alpha = 1.0, rangeM = 52, ready = true, recoilKick = 0 } = state;
    if (alpha <= 0.01) return;
    const cx = width * 0.5;
    const cy = height * 0.5 + recoilKick * 28;
    const r = Math.min(width, height) * 0.44;

    ctx.save();
    ctx.globalAlpha = alpha;

    // Greenish optical lens tint
    ctx.fillStyle = 'rgba(22, 58, 42, 0.14)';
    ctx.fillRect(0, 0, width, height);

    // Circular armored periscope vignette mask
    const mask = ctx.createRadialGradient(cx, cy, r * 0.72, cx, cy, r * 1.15);
    mask.addColorStop(0, 'rgba(0,0,0,0)');
    mask.addColorStop(0.76, 'rgba(5,9,7,0.35)');
    mask.addColorStop(0.95, 'rgba(3,5,4,0.94)');
    mask.addColorStop(1, 'rgba(2,3,3,0.98)');
    ctx.fillStyle = mask;
    ctx.fillRect(0, 0, width, height);

    // Restrained Sosna-U / 1G46 military phosphor reticle (authentic muted military green, no acid neon!)
    ctx.strokeStyle = 'rgba(154, 214, 168, 0.84)';
    ctx.lineWidth = 2;

    // Horizontal stadia with mil ticks
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.65, cy);
    ctx.lineTo(cx - 18, cy);
    ctx.moveTo(cx + 18, cy);
    ctx.lineTo(cx + r * 0.65, cy);
    for (let i = 1; i <= 5; i++) {
      const dx = i * 38;
      ctx.moveTo(cx - dx, cy - 8);
      ctx.lineTo(cx - dx, cy + 8);
      ctx.moveTo(cx + dx, cy - 8);
      ctx.lineTo(cx + dx, cy + 8);
    }
    ctx.stroke();

    // Central amber-red chevron & BDC vertical drop ladder
    ctx.strokeStyle = 'rgba(226, 118, 76, 0.92)';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(cx - 12, cy + 12);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx + 12, cy + 12);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(154, 214, 168, 0.74)';
    ctx.lineWidth = 1.6;
    for (let k = 1; k <= 3; k++) {
      const dy = k * 34;
      const w = 16 - k * 3;
      ctx.beginPath();
      ctx.moveTo(cx - w, cy + dy);
      ctx.lineTo(cx + w, cy + dy);
      ctx.stroke();
    }

    // Gunner telemetry text
    const fs = Math.round(height * 0.022);
    ctx.font = `700 ${fs}px "Cascadia Mono", Consolas, monospace`;
    ctx.fillStyle = 'rgba(176, 224, 186, 0.90)';
    ctx.textAlign = 'left';
    ctx.fillText(`Д = ${rangeM} м`, cx - r * 0.62, cy + r * 0.52);
    ctx.fillText('125мм БПС 3БМ60', cx - r * 0.62, cy + r * 0.60);
    ctx.textAlign = 'right';
    ctx.fillStyle = ready ? 'rgba(176, 224, 186, 0.92)' : 'rgba(228, 164, 88, 0.92)';
    ctx.fillText(ready ? 'ГОТОВ // СТБ ВКЛ' : 'ВЫСТРЕЛ // ЗАРЯЖ.', cx + r * 0.62, cy + r * 0.52);

    ctx.restore();
    drawSensorGrain(0.04, rangeM + recoilKick * 100);
  }

  function drawSniperPso(state) {
    const { alpha = 1.0, recoilKick = 0 } = state;
    if (alpha <= 0.01) return;
    const cx = width * 0.5;
    const cy = height * 0.5 + recoilKick * 34;
    const r = Math.min(width, height) * 0.42;

    ctx.save();
    ctx.globalAlpha = alpha;

    // Hard circular scope tube cutout
    ctx.fillStyle = 'rgba(4, 6, 6, 0.96)';
    ctx.beginPath();
    ctx.rect(0, 0, width, height);
    ctx.arc(cx, cy, r, 0, Math.PI * 2, true);
    ctx.fill();

    // Subtle rim ring
    ctx.strokeStyle = 'rgba(70, 88, 78, 0.6)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    // Classic PSO-1M2 reticle
    ctx.strokeStyle = 'rgba(22, 26, 22, 0.92)';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(cx - r * 0.92, cy);
    ctx.lineTo(cx - 20, cy);
    ctx.moveTo(cx + 20, cy);
    ctx.lineTo(cx + r * 0.92, cy);
    ctx.moveTo(cx, cy + 48);
    ctx.lineTo(cx, cy + r * 0.92);
    ctx.stroke();

    // Illuminated red-amber chevrons
    ctx.strokeStyle = 'rgba(255, 86, 54, 0.95)';
    ctx.lineWidth = 2.2;
    for (let i = 0; i < 4; i++) {
      const y = cy + i * 24;
      const sz = i === 0 ? 11 : 8;
      ctx.beginPath();
      ctx.moveTo(cx - sz, y + sz);
      ctx.lineTo(cx, y);
      ctx.lineTo(cx + sz, y + sz);
      ctx.stroke();
    }

    // Stadiametric rangefinder curve (bottom-left of reticle)
    ctx.strokeStyle = 'rgba(255, 86, 54, 0.8)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(cx - 170, cy + 120);
    ctx.lineTo(cx - 45, cy + 120);
    ctx.moveTo(cx - 170, cy + 68);
    ctx.quadraticCurveTo(cx - 110, cy + 95, cx - 45, cy + 105);
    ctx.stroke();

    ctx.restore();
  }

  function drawAtgmThermal(state) {
    const { alpha = 1.0, laserOn = false, distM = 52, seed = 1 } = state;
    if (alpha <= 0.01) return;
    const cx = width * 0.5;
    const cy = height * 0.5;
    const fs = Math.round(height * 0.024);

    ctx.save();
    ctx.globalAlpha = alpha;
    // Muted military thermal olive-charcoal wash + vignette
    ctx.fillStyle = 'rgba(24, 34, 28, 0.18)';
    ctx.fillRect(0, 0, width, height);
    drawScanlines(0.08);

    // Tracking box brackets (restrained amber-red / muted phosphor)
    const bw = 96;
    const bh = 74;
    ctx.strokeStyle = laserOn ? 'rgba(228, 122, 74, 0.94)' : 'rgba(166, 214, 178, 0.84)';
    ctx.lineWidth = 2.2;
    const corner = 22;
    for (const sx of [-1, 1]) {
      for (const sy of [-1, 1]) {
        ctx.beginPath();
        ctx.moveTo(cx + sx * bw, cy + sy * (bh - corner));
        ctx.lineTo(cx + sx * bw, cy + sy * bh);
        ctx.lineTo(cx + sx * (bw - corner), cy + sy * bh);
        ctx.stroke();
      }
    }

    // Center pip
    ctx.beginPath();
    ctx.moveTo(cx - 24, cy);
    ctx.lineTo(cx + 24, cy);
    ctx.moveTo(cx, cy - 24);
    ctx.lineTo(cx, cy + 24);
    ctx.stroke();

    ctx.font = `700 ${fs}px "Cascadia Mono", Consolas, monospace`;
    ctx.fillStyle = 'rgba(196, 224, 202, 0.90)';
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.lineWidth = 3;
    ctx.textAlign = 'left';
    ctx.strokeText('1ПН79 «КОРНЕТ» · ТПВ', width * 0.055, height * 0.12);
    ctx.fillText('1ПН79 «КОРНЕТ» · ТПВ', width * 0.055, height * 0.12);
    ctx.strokeText(`ЦЕЛЬ: ${distM} м`, width * 0.055, height * 0.165);
    ctx.fillText(`ЦЕЛЬ: ${distM} м`, width * 0.055, height * 0.165);
    ctx.fillStyle = laserOn ? 'rgba(232, 132, 78, 0.96)' : 'rgba(170, 214, 180, 0.85)';
    ctx.textAlign = 'right';
    const st = laserOn ? '● ЛУЧ СОПРОВОЖДЕНИЯ ВКЛ' : 'ОЖИДАНИЕ ПУСКА';
    ctx.strokeText(st, width * 0.945, height * 0.12);
    ctx.fillText(st, width * 0.945, height * 0.12);

    ctx.restore();
    drawSensorGrain(0.052, seed);
  }

  function drawAiDrone(state) {
    const { alpha = 1.0, lockProgress = 1.0, distM = 45, staticLevel = 0, seed = 1 } = state;
    if (alpha <= 0.01) return;
    const cx = width * 0.5;
    const cy = height * 0.5;
    const fs = Math.round(height * 0.02);

    ctx.save();
    ctx.globalAlpha = alpha;
    drawScanlines(0.06);

    const boxS = 140 - lockProgress * 46;
    ctx.strokeStyle = lockProgress > 0.4 ? 'rgba(95, 255, 145, 0.95)' : 'rgba(255, 215, 95, 0.9)';
    ctx.lineWidth = 2.5;
    ctx.strokeRect(cx - boxS, cy - boxS * 0.72, boxS * 2, boxS * 1.44);

    ctx.font = `700 ${fs}px "Cascadia Mono", Consolas, monospace`;
    ctx.fillStyle = 'rgba(110, 255, 155, 0.95)';
    ctx.textAlign = 'left';
    ctx.fillText(`AI TRACK: ARMOR [98.${Math.floor(lockProgress * 9)}%]`, cx - boxS, cy - boxS * 0.72 - 10);
    ctx.fillText('AUTONOMOUS TERMINAL GUIDANCE', width * 0.055, height * 0.11);
    ctx.textAlign = 'right';
    ctx.fillText(`DIST: ${Math.max(0, Math.round(distM))} M`, width * 0.945, height * 0.11);
    ctx.restore();

    if (staticLevel > 0.05) drawStaticNoise(staticLevel, seed);
  }

  function drawHeliHud(state) {
    const { alpha = 1.0, pitchDeg = 0, firing = false } = state;
    if (alpha <= 0.01) return;
    const cx = width * 0.5;
    const cy = height * 0.5;
    const fs = Math.round(height * 0.02);

    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.strokeStyle = 'rgba(85, 255, 130, 0.88)';
    ctx.fillStyle = 'rgba(95, 255, 140, 0.92)';
    ctx.lineWidth = 2.2;

    // Velocity vector & launch reticle
    ctx.beginPath();
    ctx.arc(cx, cy, 24, 0, Math.PI * 2);
    ctx.moveTo(cx - 46, cy);
    ctx.lineTo(cx - 24, cy);
    ctx.moveTo(cx + 24, cy);
    ctx.lineTo(cx + 46, cy);
    ctx.moveTo(cx, cy - 24);
    ctx.lineTo(cx, cy - 42);
    ctx.stroke();

    // Side scale bars
    for (let i = -3; i <= 3; i++) {
      const y = cy + i * 42 + pitchDeg * 4;
      ctx.beginPath();
      ctx.moveTo(cx - 220, y);
      ctx.lineTo(cx - 185, y);
      ctx.moveTo(cx + 185, y);
      ctx.lineTo(cx + 220, y);
      ctx.stroke();
    }

    ctx.font = `700 ${fs}px "Cascadia Mono", Consolas, monospace`;
    ctx.textAlign = 'left';
    ctx.fillText('ИЛС-31 // КА-52', width * 0.06, height * 0.12);
    ctx.fillText('ПТУР «ВИХРЬ» + НАР С-8', width * 0.06, height * 0.155);
    ctx.textAlign = 'right';
    ctx.fillText(firing ? '● ПУСК РАЗРЕШЁН' : 'ЗАХВАТ ЦЕЛИ · 52м', width * 0.94, height * 0.12);
    ctx.restore();
  }

  function drawReconTargetMarkers(targets, opts = {}) {
    const {
      sweepY = height,
      locked = false,
      scanDone = false,
      bracketColor = 'rgba(250, 204, 21, 0.96)',
      hotColor = 'rgba(248, 113, 113, 0.98)',
      clearColor = 'rgba(134, 239, 172, 0.96)',
      cx = width * 0.5,
      cy = height * 0.5,
      spanX = width * 0.25,
      spanY = height * 0.22
    } = opts;

    const list = Array.isArray(targets) ? targets : [];
    const labelFs = Math.max(18, Math.round(height * 0.032));

    if (list.length === 0) {
      if (scanDone || locked) {
        ctx.save();
        ctx.font = `700 ${Math.round(height * 0.034)}px "Cascadia Mono", Consolas, monospace`;
        const txt = 'SECTOR CLEAR';
        const tw = ctx.measureText(txt).width;
        const bw = tw + 34;
        const bh = Math.round(height * 0.064);
        const bx = cx - bw * 0.5;
        const by = cy + spanY * 0.82;
        ctx.fillStyle = 'rgba(8, 18, 14, 0.82)';
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = clearColor;
        ctx.lineWidth = 2;
        ctx.strokeRect(bx, by, bw, bh);
        ctx.fillStyle = clearColor;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(txt, cx, by + bh * 0.5);
        ctx.restore();
      }
      return 0;
    }

    let revealed = 0;
    const placed = [];

    for (let i = 0; i < list.length; i++) {
      const tgt = list[i] || {};
      const nx = Number.isFinite(tgt.nx) ? tgt.nx : ((i % 3) - 1) * 0.45;
      const ny = Number.isFinite(tgt.ny) ? tgt.ny : (Math.floor(i / 3) - 0.5) * 0.45;
      let px = cx + nx * spanX;
      let py = cy + ny * spanY;

      // Deterministic iterative anti-collision so closely packed target brackets & label pills NEVER overlap
      for (let pass = 0; pass < 4; pass++) {
        let moved = false;
        for (let j = 0; j < placed.length; j++) {
          const dx = px - placed[j].px;
          const dy = py - placed[j].py;
          if (Math.abs(dx) < 190 && Math.abs(dy) < 102) {
            const pushX = dx >= 0 ? 1 : -1;
            const pushY = dy >= 0 ? 1 : -1;
            if (Math.abs(dx) < 110) {
              py += pushY * (106 - Math.abs(dy) * 0.5);
            } else {
              px += pushX * (196 - Math.abs(dx) * 0.5);
            }
            px = Math.max(width * 0.17, Math.min(width * 0.83, px));
            py = Math.max(height * 0.25, Math.min(height * 0.78, py));
            moved = true;
          }
        }
        if (!moved) break;
      }
      placed.push({ px, py });

      if (!locked && sweepY < py - 10) continue;
      revealed += 1;

      const justAcquired = !locked && sweepY < py + 42;
      const col = justAcquired ? hotColor : bracketColor;
      const halfW = Math.round(height * 0.048);
      const halfH = Math.round(height * 0.036);
      const corner = Math.round(halfH * 0.48);

      ctx.save();
      // Subtle translucent lock fill for crisp contrast against bright concrete/rubble
      ctx.fillStyle = justAcquired ? 'rgba(248, 113, 113, 0.16)' : 'rgba(15, 23, 30, 0.28)';
      ctx.fillRect(px - halfW, py - halfH, halfW * 2, halfH * 2);

      // 4 crisp acquisition corner brackets
      ctx.strokeStyle = 'rgba(0, 0, 0, 0.78)';
      ctx.lineWidth = 4.5;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(px + sx * halfW, py + sy * (halfH - corner));
          ctx.lineTo(px + sx * halfW, py + sy * halfH);
          ctx.lineTo(px + sx * (halfW - corner), py + sy * halfH);
          ctx.stroke();
        }
      }
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.4;
      for (const sx of [-1, 1]) {
        for (const sy of [-1, 1]) {
          ctx.beginPath();
          ctx.moveTo(px + sx * halfW, py + sy * (halfH - corner));
          ctx.lineTo(px + sx * halfW, py + sy * halfH);
          ctx.lineTo(px + sx * (halfW - corner), py + sy * halfH);
          ctx.stroke();
        }
      }

      // Center diamond pip
      ctx.beginPath();
      ctx.moveTo(px, py - 5);
      ctx.lineTo(px + 5, py);
      ctx.lineTo(px, py + 5);
      ctx.lineTo(px - 5, py);
      ctx.closePath();
      ctx.fillStyle = col;
      ctx.fill();

      // Target ID + Type pill label above bracket
      const label = `${tgt.id || `TGT-${String(i + 1).padStart(2, '0')}`} [${tgt.tag || 'INF'}]`;
      ctx.font = `700 ${labelFs}px "Cascadia Mono", Consolas, monospace`;
      const tw = ctx.measureText(label).width;
      const pillW = tw + 12;
      const pillH = labelFs + 8;
      const pillX = Math.max(12, Math.min(width - pillW - 12, px - pillW * 0.5));
      const pillY = py - halfH - pillH - 4;
      ctx.fillStyle = 'rgba(6, 10, 14, 0.86)';
      ctx.fillRect(pillX, pillY, pillW, pillH);
      ctx.strokeStyle = col;
      ctx.lineWidth = 1.4;
      ctx.strokeRect(pillX, pillY, pillW, pillH);
      ctx.fillStyle = col;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, pillX + pillW * 0.5, pillY + pillH * 0.5 + 0.5);
      ctx.restore();
    }

    return revealed;
  }

  function drawReconUavOsd(state) {
    const {
      altM = 380,
      speedKmh = 114,
      zoomX = 4.0,
      scanProgress = 0.5,
      locked = false,
      gridX = 9,
      gridY = 5,
      timerSec = 0,
      detectedTargets = []
    } = state;
    const cx = width * 0.5;
    const cy = height * 0.5;
    const fs = Math.round(height * 0.028);

    ctx.save();
    // Authentic cold EO/TV daylight-camera optical color grade + gimbal vignette + subtle scanlines
    ctx.fillStyle = 'rgba(12, 34, 28, 0.16)';
    ctx.fillRect(0, 0, width, height);
    const vig = ctx.createRadialGradient(cx, cy, height * 0.30, cx, cy, width * 0.62);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(0.84, 'rgba(0,12,8,0.28)');
    vig.addColorStop(1, 'rgba(0,6,4,0.80)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);
    drawScanlines(0.075);

    // Top gyro-stabilized compass heading tape (authentic Orlan / Supercam EO-TV gimbal telemetry)
    const tapeY = Math.round(height * 0.058);
    const tapeW = Math.round(width * 0.36);
    ctx.strokeStyle = 'rgba(176, 224, 196, 0.55)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(cx - tapeW * 0.5, tapeY);
    ctx.lineTo(cx + tapeW * 0.5, tapeY);
    const hdgShift = Math.sin(timerSec * 0.85) * 18;
    for (let t = -6; t <= 6; t++) {
      const tx = cx + t * (tapeW / 12) + hdgShift;
      if (tx < cx - tapeW * 0.5 || tx > cx + tapeW * 0.5) continue;
      ctx.moveTo(tx, tapeY);
      ctx.lineTo(tx, tapeY + (t % 2 === 0 ? 9 : 5));
    }
    ctx.stroke();
    // Center lubber caret on heading tape
    ctx.fillStyle = 'rgba(176, 224, 196, 0.88)';
    ctx.beginPath();
    ctx.moveTo(cx, tapeY - 1);
    ctx.lineTo(cx - 5, tapeY - 8);
    ctx.lineTo(cx + 5, tapeY - 8);
    ctx.closePath();
    ctx.fill();

    // Animated gimbal acquisition bracket tightening onto target sector (restrained tactical EO green)
    const halfBox = Math.round(height * (locked ? 0.14 : 0.24 - Math.min(1, scanProgress) * 0.095));
    const corner = Math.round(halfBox * 0.34);
    const col = locked ? 'rgba(154, 214, 174, 0.94)' : 'rgba(184, 222, 196, 0.84)';
    ctx.strokeStyle = col;
    ctx.lineWidth = locked ? 2.6 : 2.0;

    const drawCorner = (sx, sy) => {
      ctx.beginPath();
      ctx.moveTo(cx + sx * halfBox, cy + sy * (halfBox - corner));
      ctx.lineTo(cx + sx * halfBox, cy + sy * halfBox);
      ctx.lineTo(cx + sx * (halfBox - corner), cy + sy * halfBox);
      ctx.stroke();
    };
    drawCorner(-1, -1);
    drawCorner(1, -1);
    drawCorner(-1, 1);
    drawCorner(1, 1);

    // Center crosshair
    ctx.beginPath();
    ctx.moveTo(cx - 24, cy);
    ctx.lineTo(cx - 8, cy);
    ctx.moveTo(cx + 8, cy);
    ctx.lineTo(cx + 24, cy);
    ctx.moveTo(cx, cy - 20);
    ctx.lineTo(cx, cy - 6);
    ctx.moveTo(cx, cy + 6);
    ctx.lineTo(cx, cy + 20);
    ctx.stroke();

    // Top-to-bottom EO laser scan sweep across gimbal frame
    const sweepY = Math.min(height * 0.84, height * 0.18 + Math.min(1, scanProgress * 1.18) * (height * 0.66));
    if (!locked) {
      ctx.strokeStyle = 'rgba(74, 222, 128, 0.68)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(width * 0.14, sweepY);
      ctx.lineTo(width * 0.86, sweepY);
      ctx.stroke();
    }

    // Real detected enemy unit acquisition brackets revealed as sweep crosses
    const revealedTargets = drawReconTargetMarkers(detectedTargets, {
      sweepY,
      locked,
      scanDone: scanProgress >= 0.55,
      bracketColor: 'rgba(154, 216, 176, 0.94)',
      hotColor: 'rgba(226, 184, 88, 0.96)',
      clearColor: 'rgba(154, 216, 176, 0.94)',
      cx,
      cy,
      spanX: width * 0.24,
      spanY: height * 0.20
    });

    ctx.font = `700 ${fs}px "Cascadia Mono", Consolas, monospace`;
    ctx.fillStyle = col;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.85)';
    ctx.lineWidth = 3;
    const drawTxt = (txt, x, y, align = 'left') => {
      ctx.textAlign = align;
      ctx.strokeText(txt, x, y);
      ctx.fillText(txt, x, y);
    };

    const padX = width * 0.055;
    const padY = height * 0.11;
    drawTxt('UAV-REC // EO-TV GIMBAL', padX, padY);
    drawTxt(`OPTIC ${zoomX.toFixed(1)}X  HDG 014°`, padX, padY + fs * 1.45);
    const statusLabel = revealedTargets > 0
      ? `● LOCKED [${revealedTargets} TGT]`
      : locked
        ? '● SECTOR CLEAR'
        : '◎ SCANNING GRID...';
    drawTxt(statusLabel, width - padX, padY, 'right');
    drawTxt(`T+ 00:0${Math.floor(timerSec)}.${Math.floor((timerSec % 1) * 10)}`, width - padX, padY + fs * 1.45, 'right');

    drawTxt(`ALT ${Math.round(altM)} M`, padX, height - padY - fs * 1.45);
    drawTxt(`SPD ${Math.round(speedKmh)} KM/H`, padX, height - padY);
    drawTxt(`GRID X:${String(gridX).padStart(2, '0')} Y:${String(gridY).padStart(2, '0')}`, width - padX, height - padY - fs * 1.45, 'right');
    drawTxt('LINK: AES-256 [CLEAN]', width - padX, height - padY, 'right');
    ctx.restore();
    drawSensorGrain(0.055, timerSec * 60 + 11);
  }

  function drawSatReconOsd(state) {
    const {
      altKm = 482,
      resM = 0.30,
      sweepNorm = 0.5,
      locked = false,
      gridX = 9,
      gridY = 5,
      timerSec = 0,
      detectedTargets = []
    } = state;
    const cx = width * 0.5;
    const cy = height * 0.5;
    const fs = Math.round(height * 0.028);

    ctx.save();
    // High-contrast monochrome/cool-slate orbital SAR+EO color grade + fine coordinate grid
    ctx.fillStyle = 'rgba(10, 16, 24, 0.28)';
    ctx.fillRect(0, 0, width, height);
    drawScanlines(0.065);

    // Subtle orbital coordinate grid lines
    ctx.strokeStyle = 'rgba(203, 213, 225, 0.16)';
    ctx.lineWidth = 1;
    const stepX = width / 8;
    const stepY = height / 6;
    for (let x = stepX; x < width; x += stepX) {
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
    for (let y = stepY; y < height; y += stepY) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
      ctx.stroke();
    }

    // Sweeping orbital SAR/EO scan bar
    const sweepY = Math.min(height, Math.max(0, sweepNorm * height));
    const grad = ctx.createLinearGradient(0, sweepY - 38, 0, sweepY + 8);
    grad.addColorStop(0, 'rgba(226, 232, 240, 0)');
    grad.addColorStop(0.85, 'rgba(226, 232, 240, 0.28)');
    grad.addColorStop(1, 'rgba(248, 250, 252, 0.78)');
    ctx.fillStyle = grad;
    ctx.fillRect(0, sweepY - 38, width, 46);

    // Center orbital target sector frame (restrained military amber / cool slate)
    const boxW = Math.round(height * (locked ? 0.34 : 0.44 - Math.min(1, sweepNorm) * 0.09));
    const col = locked ? 'rgba(226, 194, 96, 0.94)' : 'rgba(208, 218, 228, 0.86)';
    ctx.strokeStyle = col;
    ctx.lineWidth = locked ? 2.6 : 2;
    ctx.strokeRect(cx - boxW * 0.5, cy - boxW * 0.5, boxW, boxW);

    // Cross ticks on orbital reticle
    ctx.beginPath();
    ctx.moveTo(cx - boxW * 0.62, cy);
    ctx.lineTo(cx - boxW * 0.44, cy);
    ctx.moveTo(cx + boxW * 0.44, cy);
    ctx.lineTo(cx + boxW * 0.62, cy);
    ctx.moveTo(cx, cy - boxW * 0.62);
    ctx.lineTo(cx, cy - boxW * 0.44);
    ctx.moveTo(cx, cy + boxW * 0.44);
    ctx.lineTo(cx, cy + boxW * 0.62);
    ctx.stroke();

    // Vignette framing
    const vig = ctx.createRadialGradient(cx, cy, height * 0.32, cx, cy, width * 0.64);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(0.82, 'rgba(0,0,0,0.28)');
    vig.addColorStop(1, 'rgba(0,0,0,0.78)');
    ctx.fillStyle = vig;
    ctx.fillRect(0, 0, width, height);

    // Real detected enemy unit acquisition brackets revealed as SAR sweep line passes
    const revealedTargets = drawReconTargetMarkers(detectedTargets, {
      sweepY,
      locked,
      scanDone: sweepNorm >= 0.55,
      bracketColor: 'rgba(228, 194, 94, 0.95)',
      hotColor: 'rgba(224, 102, 92, 0.96)',
      clearColor: 'rgba(154, 214, 174, 0.94)',
      cx,
      cy,
      spanX: width * 0.25,
      spanY: height * 0.21
    });

    ctx.font = `700 ${fs}px "Cascadia Mono", Consolas, monospace`;
    ctx.fillStyle = col;
    ctx.strokeStyle = 'rgba(0, 0, 0, 0.88)';
    ctx.lineWidth = 3;
    const drawTxt = (txt, x, y, align = 'left') => {
      ctx.textAlign = align;
      ctx.strokeText(txt, x, y);
      ctx.fillText(txt, x, y);
    };

    const padX = width * 0.055;
    const padY = height * 0.11;
    drawTxt('SAT-PASS // LEO-07 SAR+EO', padX, padY);
    drawTxt(`ALT ${Math.round(altKm)} KM  RES ${resM.toFixed(2)}M/PX`, padX, padY + fs * 1.45);
    const satStatus = revealedTargets > 0
      ? `● CONTACTS: ${revealedTargets}`
      : locked
        ? '● SECTOR CLEAR'
        : '◎ ORBITAL SCAN';
    drawTxt(satStatus, width - padX, padY, 'right');
    drawTxt(`PASS T+00:0${Math.floor(timerSec)}.${Math.floor((timerSec % 1) * 10)}`, width - padX, padY + fs * 1.45, 'right');

    drawTxt(`GRID X:${String(gridX).padStart(2, '0')} Y:${String(gridY).padStart(2, '0')}`, padX, height - padY);
    drawTxt('MODE: THERMAL / MONO', width - padX, height - padY, 'right');
    ctx.restore();
    drawSensorGrain(0.06, timerSec * 48 + 3);
  }

  function render(mode, state = {}) {
    clear();
    if (!mode || mode === 'none') return;
    renderedThisFrame = true;
    if (mode === 'fpv_fiber') drawFpvOsd({ ...state, isFiber: true });
    else if (mode === 'fpv_radio') drawFpvOsd({ ...state, isFiber: false });
    else if (mode === 'tank_sight') drawTankSight(state);
    else if (mode === 'sniper_pso') drawSniperPso(state);
    else if (mode === 'atgm_thermal') drawAtgmThermal(state);
    else if (mode === 'ai_drone') drawAiDrone(state);
    else if (mode === 'heli_hud') drawHeliHud(state);
    else if (mode === 'recon_uav') drawReconUavOsd(state);
    else if (mode === 'sat_recon') drawSatReconOsd(state);
  }

  function applyExteriorFinishIfClear(seed = 1) {
    if (!renderedThisFrame) {
      drawCameraFilmFinish(seed, {
        vignetteStrength: 0.44,
        grainAlpha: 0.048,
        showCornerTicks: true
      });
    }
  }

  return {
    resize,
    clear,
    render,
    drawStaticNoise,
    drawSensorGrain,
    drawCameraFilmFinish,
    applyExteriorFinishIfClear
  };
}

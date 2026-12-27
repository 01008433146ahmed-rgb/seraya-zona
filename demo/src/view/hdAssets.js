// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Pre-Baked 2.5D HD Isometric Asset Atlas
// Grim Eastern-Front 2.5D Wargame Diorama + Crisp White-Hot FLIR Atlas.
// High internal resolution (152x92..200x220 offscreen canvases, 2x supersampled).
// STRICT PERF: ZERO ctx.filter, ZERO getImageData/putImageData, ZERO shadowBlur!
// ═══════════════════════════════════════════════════════════════════════

const SCALE = 2;
const HW = 32; // TILE_W / 2
const HH = 16; // TILE_H / 2

// ── Deterministic Local PRNG (Mulberry32) ────────────────────────────────

function makeRng(seed) {
  let a = (seed >>> 0) || 1;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function createSprite(logicalW, logicalH, ax, ay, drawFn) {
  if (typeof document === 'undefined') return null;
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(logicalW * SCALE);
  canvas.height = Math.ceil(logicalH * SCALE);
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  ctx.save();
  ctx.scale(SCALE, SCALE);
  ctx.translate(ax, ay);
  drawFn(ctx);
  ctx.restore();
  return { canvas, w: logicalW, h: logicalH, ax, ay };
}

function isoDiamondPath(ctx, hw = HW + 0.6, hh = HH + 0.35) {
  ctx.beginPath();
  ctx.moveTo(0, -hh);
  ctx.lineTo(hw, 0);
  ctx.lineTo(0, hh);
  ctx.lineTo(-hw, 0);
  ctx.closePath();
}

/**
 * Dense multi-ring ambient occlusion & soft cast shadow (ZERO shadowBlur).
 */
function drawSoftShadow(ctx, cx, cy, rx, ry, maxAlpha = 0.52) {
  const layers = [
    [1.22, maxAlpha * 0.22],
    [1.02, maxAlpha * 0.42],
    [0.78, maxAlpha * 0.68],
    [0.54, maxAlpha * 0.88]
  ];
  for (const [m, a] of layers) {
    ctx.fillStyle = `rgba(5, 7, 10, ${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * m, ry * m, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * Draw an isometric 3D box aligned with the 2:1 grid axes (NW directional light, SE shadow).
 * Origin (ox, oy) is the lowest front corner.
 * lenSW extends toward (-1, -0.5), lenSE extends toward (+1, -0.5), h extends upward (-y).
 */
function drawIsoBox(ctx, ox, oy, lenSW, lenSE, h, colors) {
  const swX = -lenSW;
  const swY = -lenSW * 0.5;
  const seX = lenSE;
  const seY = -lenSE * 0.5;

  const pB = [ox, oy];
  const pL = [ox + swX, oy + swY];
  const pR = [ox + seX, oy + seY];
  const pT = [ox + swX + seX, oy + swY + seY];

  // Top face
  ctx.fillStyle = colors.top;
  ctx.beginPath();
  ctx.moveTo(pB[0], pB[1] - h);
  ctx.lineTo(pL[0], pL[1] - h);
  ctx.lineTo(pT[0], pT[1] - h);
  ctx.lineTo(pR[0], pR[1] - h);
  ctx.closePath();
  ctx.fill();

  // Left / SW sunlit face
  ctx.fillStyle = colors.left;
  ctx.beginPath();
  ctx.moveTo(pL[0], pL[1] - h);
  ctx.lineTo(pB[0], pB[1] - h);
  ctx.lineTo(pB[0], pB[1]);
  ctx.lineTo(pL[0], pL[1]);
  ctx.closePath();
  ctx.fill();

  // Right / SE shaded face
  ctx.fillStyle = colors.right;
  ctx.beginPath();
  ctx.moveTo(pB[0], pB[1] - h);
  ctx.lineTo(pR[0], pR[1] - h);
  ctx.lineTo(pR[0], pR[1]);
  ctx.lineTo(pB[0], pB[1]);
  ctx.closePath();
  ctx.fill();

  if (colors.edgeLight) {
    ctx.strokeStyle = colors.edgeLight;
    ctx.lineWidth = colors.edgeLightWidth || 0.75;
    ctx.beginPath();
    ctx.moveTo(pL[0], pL[1] - h);
    ctx.lineTo(pT[0], pT[1] - h);
    ctx.lineTo(pR[0], pR[1] - h);
    ctx.stroke();
  }
  if (colors.outline) {
    ctx.strokeStyle = colors.outline;
    ctx.lineWidth = colors.outlineWidth || 1.05;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(pL[0], pL[1] - h);
    ctx.lineTo(pL[0], pL[1]);
    ctx.lineTo(pB[0], pB[1]);
    ctx.lineTo(pR[0], pR[1]);
    ctx.lineTo(pR[0], pR[1] - h);
    ctx.lineTo(pT[0], pT[1] - h);
    ctx.closePath();
    ctx.stroke();
  }

  return { pB, pL, pR, pT };
}

/**
 * Dual-mode palette: grim military Optic camouflage OR crisp White-Hot FLIR thermal contrast.
 * In FLIR mode, armor shells remain distinct dark-slate silhouettes while engines, tracks,
 * barrels, hoods, antennas, and personnel helmets/torsos render razor-sharp White-Hot!
 */
function getHdFactionPalette(faction, isFlir = false) {
  if (isFlir) {
    return {
      isFlir: true,
      hullTop: '#7b8a99',
      hullLeft: '#5f6d7b',
      hullRight: '#3c4652',
      hullEdge: 'rgba(245, 250, 255, 0.85)',
      outline: '#090c10',
      turretTop: '#9aaab8',
      turretLeft: '#707f8d',
      turretRight: '#46515e',
      era: '#586673',
      eraHi: '#cad7e3',
      hotPrimary: '#ffffff',
      hotSecondary: '#dce9f7',
      hotTrack: '#c4d6e8',
      barrel: '#eef6ff',
      uniform: '#dce8f5',
      uniformDark: '#9fb0c2',
      helmet: '#ffffff',
      vest: '#7b8b9c',
      canvasTop: '#647280',
      canvasLeft: '#4e5b68',
      canvasRight: '#36404b',
      iff: faction === 'red' ? '#ef4444' : '#38bdf8',
      iffHi: '#ffffff'
    };
  }
  if (faction === 'red') {
    return {
      isFlir: false,
      hullTop: '#665041',
      hullLeft: '#524034',
      hullRight: '#362921',
      hullEdge: 'rgba(232, 202, 178, 0.4)',
      outline: '#0d1012',
      turretTop: '#725949',
      turretLeft: '#5b4639',
      turretRight: '#3c2d24',
      era: '#4c3c31',
      eraHi: '#8a725e',
      hotPrimary: '#302924',
      hotSecondary: '#473c33',
      hotTrack: '#22201e',
      barrel: '#5a4c42',
      uniform: '#5f493b',
      uniformDark: '#3c2d24',
      helmet: '#4a392d',
      vest: '#28221e',
      canvasTop: '#685940',
      canvasLeft: '#544732',
      canvasRight: '#3b3223',
      iff: '#ef4444',
      iffHi: '#fca5a5'
    };
  }
  return {
    isFlir: false,
    hullTop: '#566d4a',
    hullLeft: '#44573a',
    hullRight: '#2d3b26',
    hullEdge: 'rgba(218, 236, 206, 0.4)',
    outline: '#0c100e',
    turretTop: '#627b54',
    turretLeft: '#4d6242',
    turretRight: '#32412b',
    era: '#425538',
    eraHi: '#7b986b',
    hotPrimary: '#2a3027',
    hotSecondary: '#3b4437',
    hotTrack: '#1f2220',
    barrel: '#4a5a44',
    uniform: '#4f6543',
    uniformDark: '#31412a',
    helmet: '#3a4c33',
    vest: '#232a24',
    canvasTop: '#5d6b45',
    canvasLeft: '#4a5637',
    canvasRight: '#343e27',
    iff: '#38bdf8',
    iffHi: '#bae6fd'
  };
}

// ═══════════════════════════════════════════════════════════════════════
// GROUND TILE BAKERS (76×46 logical = 152×92 px @ 2x, seamless organic edges)
// ═══════════════════════════════════════════════════════════════════════

/**
 * Draw feathered dust/mud/gravel overlap fringes outside the base diamond
 * so adjacent tiles blend naturally into a unified war diorama canvas.
 */
function paintSeamlessEdgeFeathers(ctx, rng, weather, style = 'soil') {
  const isFlir = weather === 'flir';
  const frost = weather === 'winter_frost';
  const colA = isFlir
    ? 'rgba(42, 49, 57, 0.34)'
    : frost
      ? 'rgba(130, 146, 158, 0.36)'
      : style === 'rubble'
        ? 'rgba(116, 110, 98, 0.36)'
        : style === 'road'
          ? 'rgba(72, 66, 56, 0.32)'
          : 'rgba(54, 48, 36, 0.32)';

  ctx.fillStyle = colA;
  // Soft organic specks along the 4 diamond edges (extending 1.5–3px smoothly)
  for (let i = 0; i < 14; i++) {
    const edge = i % 4;
    const t = 0.12 + rng() * 0.76;
    let ex, ey;
    if (edge === 0) { ex = HW * t; ey = -HH * (1 - t); }
    else if (edge === 1) { ex = HW * (1 - t); ey = HH * t; }
    else if (edge === 2) { ex = -HW * t; ey = HH * (1 - t); }
    else { ex = -HW * (1 - t); ey = -HH * t; }
    ctx.beginPath();
    ctx.ellipse(ex, ey, 2.2 + rng() * 2.8, 1.1 + rng() * 1.4, (rng() - 0.5) * 0.6, 0, Math.PI * 2);
    ctx.fill();
  }
}

function paintHdSoilBase(ctx, weather, rng, opts = {}) {
  const { darker = false, trackRuts = false, urbanDust = false } = opts;
  const isFlir = weather === 'flir';
  const g = ctx.createLinearGradient(-HW, -HH, HW, HH);

  if (isFlir) {
    if (urbanDust) {
      g.addColorStop(0, '#2a3038');
      g.addColorStop(0.5, '#22272e');
      g.addColorStop(1, '#1a1e24');
    } else {
      g.addColorStop(0, darker ? '#1d2228' : '#242a31');
      g.addColorStop(0.5, darker ? '#181c22' : '#1e242b');
      g.addColorStop(1, darker ? '#14171c' : '#181d23');
    }
  } else if (weather === 'winter_frost') {
    if (urbanDust) {
      g.addColorStop(0, '#727c85');
      g.addColorStop(0.5, '#626c75');
      g.addColorStop(1, '#505962');
    } else {
      g.addColorStop(0, darker ? '#76858d' : '#8d9da6');
      g.addColorStop(0.5, darker ? '#63737b' : '#798992');
      g.addColorStop(1, darker ? '#55636b' : '#697982');
    }
  } else if (weather === 'mud_thaw') {
    g.addColorStop(0, darker ? '#352f22' : '#453e2c');
    g.addColorStop(0.5, darker ? '#2c271c' : '#3a3324');
    g.addColorStop(1, darker ? '#231e15' : '#2e291c');
  } else if (urbanDust) {
    g.addColorStop(0, '#4a4943');
    g.addColorStop(0.5, '#3e3d38');
    g.addColorStop(1, '#31302c');
  } else {
    // Grim autumn-winter Donbas steppe mud & muted burnt turf
    g.addColorStop(0, darker ? '#3d3f2d' : '#4c4f38');
    g.addColorStop(0.5, darker ? '#333526' : '#40422f');
    g.addColorStop(1, darker ? '#292b1f' : '#343627');
  }
  ctx.fillStyle = g;
  ctx.fill();

  // Organic damp soil, puddle & ash blotches
  for (let i = 0; i < 11; i++) {
    const bx = (rng() - 0.5) * 48;
    const by = (rng() - 0.5) * 23;
    const rx = 3.5 + rng() * 9.5;
    const ry = rx * (0.4 + rng() * 0.16);
    if (isFlir) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(54, 62, 72, 0.24)' : 'rgba(12, 15, 19, 0.34)';
    } else if (weather === 'winter_frost') {
      ctx.fillStyle = rng() > 0.45 ? 'rgba(218, 230, 240, 0.22)' : 'rgba(56, 66, 76, 0.24)';
    } else if (urbanDust) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(104, 100, 90, 0.24)' : 'rgba(22, 21, 19, 0.3)';
    } else {
      ctx.fillStyle = rng() > 0.45 ? 'rgba(52, 40, 26, 0.4)' : 'rgba(84, 86, 56, 0.22)';
    }
    ctx.beginPath();
    ctx.ellipse(bx, by, rx, ry, (rng() - 0.5) * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine soil grit / pebble / debris speckling
  for (let i = 0; i < 56; i++) {
    const sx = (rng() - 0.5) * 58;
    const sy = (rng() - 0.5) * 27;
    const bright = rng() > 0.54;
    ctx.fillStyle = isFlir
      ? (bright ? 'rgba(88, 98, 110, 0.22)' : 'rgba(10, 12, 15, 0.34)')
      : bright
        ? (weather === 'winter_frost' ? 'rgba(235, 244, 252, 0.24)' : 'rgba(166, 154, 122, 0.2)')
        : 'rgba(15, 12, 9, 0.34)';
    ctx.fillRect(sx, sy, 1.2 + rng() * 1.1, 0.8 + rng() * 0.8);
  }

  // Heavy armored tank track ruts pressed into damp front-line mud ("танковые траки")
  if (trackRuts) {
    const alongSE = rng() > 0.5;
    const dx = alongSE ? 24 : -24;
    const dy = 12;
    const perpX = 3.2;
    const perpY = alongSE ? -6.4 : 6.4;
    for (const side of [-1, 1]) {
      const ox = side * perpX * 0.65;
      const oy = side * perpY * 0.65;
      ctx.strokeStyle = isFlir
        ? 'rgba(66, 74, 84, 0.32)'
        : weather === 'winter_frost'
          ? 'rgba(208, 220, 230, 0.36)'
          : 'rgba(118, 98, 68, 0.4)';
      ctx.lineWidth = 4.4;
      ctx.beginPath();
      ctx.moveTo(-dx + ox, -dy + oy - 0.6);
      ctx.lineTo(dx + ox, dy + oy - 0.6);
      ctx.stroke();

      ctx.strokeStyle = isFlir
        ? 'rgba(10, 13, 16, 0.65)'
        : weather === 'winter_frost'
          ? 'rgba(50, 60, 70, 0.58)'
          : 'rgba(28, 20, 13, 0.72)';
      ctx.lineWidth = 2.8;
      ctx.beginPath();
      ctx.moveTo(-dx + ox, -dy + oy);
      ctx.lineTo(dx + ox, dy + oy);
      ctx.stroke();

      // Muddy water gleam & track cleat indentations
      if (!isFlir && (weather === 'mud_thaw' || rng() > 0.42)) {
        ctx.strokeStyle = 'rgba(108, 126, 136, 0.28)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(-dx * 0.6 + ox, -dy * 0.6 + oy);
        ctx.lineTo(dx * 0.45 + ox, dy * 0.45 + oy);
        ctx.stroke();
      }
      ctx.strokeStyle = 'rgba(14, 11, 8, 0.48)';
      ctx.lineWidth = 0.75;
      for (let u = -0.82; u <= 0.82; u += 0.2) {
        const cx = dx * u + ox;
        const cy = dy * u + oy;
        ctx.beginPath();
        ctx.moveTo(cx - 1.4, cy - 0.8);
        ctx.lineTo(cx + 1.4, cy + 0.8);
        ctx.stroke();
      }
    }
  }

  // Mud-thaw waterlogged rainwater puddles tucked organically along track ruts (avoid repetitive dots!)
  if (weather === 'mud_thaw' && !isFlir && trackRuts) {
    const puddleCount = 2;
    for (let i = 0; i < puddleCount; i++) {
      const px = (rng() - 0.5) * 26;
      const py = (rng() - 0.5) * 11;
      const rx = 5.0 + rng() * 5.2;
      const ry = rx * (0.28 + rng() * 0.09);
      const ang = (rng() > 0.5 ? 0.44 : -0.44) + (rng() - 0.5) * 0.14;
      // Dark waterlogged mud trough rim
      ctx.fillStyle = 'rgba(18, 13, 9, 0.48)';
      ctx.beginPath();
      ctx.ellipse(px, py + 0.35, rx + 1.4, ry + 0.65, ang, 0, Math.PI * 2);
      ctx.fill();
      // Moody overcast muddy-water reflection
      ctx.fillStyle = 'rgba(58, 72, 82, 0.44)';
      ctx.beginPath();
      ctx.ellipse(px, py, rx, ry, ang, 0, Math.PI * 2);
      ctx.fill();
      // Subtle overcast sky glint
      ctx.fillStyle = 'rgba(136, 158, 174, 0.20)';
      ctx.beginPath();
      ctx.ellipse(px - rx * 0.18, py - ry * 0.16, rx * 0.42, ry * 0.28, ang, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  // Dry steppe grass wisps & autumn leaf debris
  if (!isFlir && !urbanDust && weather !== 'winter_frost') {
    ctx.strokeStyle = 'rgba(136, 126, 80, 0.38)';
    ctx.lineWidth = 0.7;
    for (let i = 0; i < 8; i++) {
      const gx = (rng() - 0.5) * 46;
      const gy = (rng() - 0.5) * 20;
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx - 1.4, gy - 3.0);
      ctx.moveTo(gx + 0.8, gy + 0.2);
      ctx.lineTo(gx + 2.0, gy - 2.5);
      ctx.stroke();
    }
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(154, 96, 42, 0.55)' : 'rgba(128, 66, 34, 0.5)';
      ctx.fillRect((rng() - 0.5) * 46, (rng() - 0.5) * 20, 1.8, 1.1);
    }
  }
}

function bakeGroundGrass(weather, variant) {
  const rng = makeRng(1013 + variant * 7919 + weather.charCodeAt(0) * 97);
  return createSprite(76, 46, 38, 23, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    paintHdSoilBase(ctx, weather, rng, {
      darker: variant === 2,
      trackRuts: variant === 1 || variant === 3
    });
    ctx.restore();
    paintSeamlessEdgeFeathers(ctx, rng, weather, 'soil');
  });
}

/**
 * Wet cracked urban asphalt road with muddy curbs, faded markings, tank tracks,
 * and optional roadside wartime props (burned car wreck, bent pole, anti-tank hedgehogs/blocks).
 */
function bakeGroundRoad(weather, mask, clutterVariant = 0) {
  const rng = makeRng(2401 + mask * 3571 + clutterVariant * 9137 + weather.charCodeAt(0) * 131);
  const isFlir = weather === 'flir';
  const nN = (mask & 1) !== 0;
  const nS = (mask & 2) !== 0;
  const nW = (mask & 4) !== 0;
  const nE = (mask & 8) !== 0;
  const hasNS = nN || nS;
  const hasWE = nW || nE;

  return createSprite(76, 52, 38, 28, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    paintHdSoilBase(ctx, weather, rng, { darker: true, urbanDust: true });

    const segs = [];
    if (!hasNS && !hasWE) {
      segs.push([-20, -10, 20, 10]);
    } else {
      if (nN) segs.push([0, 0, 20, -10]);
      if (nS) segs.push([0, 0, -20, 10]);
      if (nW) segs.push([0, 0, -20, -10]);
      if (nE) segs.push([0, 0, 20, 10]);
      if (hasNS && !nN) segs.push([0, 0, 20, -10]);
      if (hasNS && !nS) segs.push([0, 0, -20, 10]);
      if (hasWE && !nW) segs.push([0, 0, -20, -10]);
      if (hasWE && !nE) segs.push([0, 0, 20, 10]);
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Muddy gravel shoulder ("грязные обочины")
    ctx.strokeStyle = isFlir ? '#232830' : weather === 'winter_frost' ? '#707981' : '#53493a';
    ctx.lineWidth = 21.5;
    for (const [x1, y1, x2, y2] of segs) {
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }

    // 2. Concrete curb stones ("бордюры")
    ctx.strokeStyle = isFlir ? '#38404a' : weather === 'winter_frost' ? '#98a3ad' : '#7a776f';
    ctx.lineWidth = 17.6;
    for (const [x1, y1, x2, y2] of segs) {
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }

    // 3. Wet dark-grey cracked asphalt roadbed ("мокрый потрескавшийся асфальт")
    ctx.strokeStyle = isFlir ? '#1c2128' : weather === 'winter_frost' ? '#495057' : '#383c41';
    ctx.lineWidth = 15.2;
    for (const [x1, y1, x2, y2] of segs) {
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }

    // 4. Damp glossy wheel-rut sheen & mud tracks smeared by armored columns
    ctx.strokeStyle = isFlir ? 'rgba(10, 12, 16, 0.45)' : 'rgba(20, 22, 26, 0.42)';
    ctx.lineWidth = 8.8;
    for (const [x1, y1, x2, y2] of segs) {
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    if (!isFlir) {
      // Damp rain sheen patches + smeared mud tank treads (intensified wet gloss in mud_thaw!)
      const isWet = weather === 'mud_thaw';
      ctx.fillStyle = isWet ? 'rgba(124, 148, 168, 0.30)' : 'rgba(98, 114, 126, 0.16)';
      ctx.beginPath();
      ctx.ellipse((rng() - 0.5) * 14, (rng() - 0.5) * 6, isWet ? 10.5 : 7.5, isWet ? 4.4 : 3.2, 0.25, 0, Math.PI * 2);
      ctx.fill();

      if (isWet) {
        // Glossy wet asphalt specular reflection streaks along roadbed ("мокрый блеск асфальта")
        ctx.strokeStyle = 'rgba(172, 198, 218, 0.28)';
        ctx.lineWidth = 2.6;
        for (const [x1, y1, x2, y2] of segs) {
          ctx.beginPath();
          ctx.moveTo(x1 * 0.72, y1 * 0.72 - 1.4);
          ctx.lineTo(x2 * 0.72, y2 * 0.72 - 1.4);
          ctx.stroke();
        }
        // Curb rainwater puddle sheen
        ctx.fillStyle = 'rgba(96, 122, 142, 0.42)';
        ctx.beginPath();
        ctx.ellipse((rng() - 0.5) * 12, 3.2 + (rng() - 0.5) * 3, 6.2, 2.4, -0.2, 0, Math.PI * 2);
        ctx.fill();
      }

      ctx.strokeStyle = isWet ? 'rgba(78, 60, 38, 0.5)' : 'rgba(92, 74, 50, 0.34)';
      ctx.lineWidth = isWet ? 2.4 : 2.0;
      ctx.setLineDash([1.6, 2.2]);
      for (const [x1, y1, x2, y2] of segs) {
        ctx.beginPath(); ctx.moveTo(x1, y1 + 2.4); ctx.lineTo(x2, y2 + 2.4); ctx.stroke();
      }
      ctx.setLineDash([]);
    }

    // 5. Fine asphalt mineral grain + branching cracks
    for (let i = 0; i < 40; i++) {
      const s = segs[i % segs.length];
      const u = rng();
      const px = s[0] + (s[2] - s[0]) * u + (rng() - 0.5) * 11;
      const py = s[1] + (s[3] - s[1]) * u + (rng() - 0.5) * 6;
      ctx.fillStyle = rng() > 0.5 ? 'rgba(170, 176, 182, 0.14)' : 'rgba(12, 14, 16, 0.3)';
      ctx.fillRect(px, py, 1.2, 0.9);
    }
    for (let c = 0; c < 4; c++) {
      const s = segs[c % segs.length];
      const u = 0.2 + rng() * 0.6;
      let cx = s[0] + (s[2] - s[0]) * u + (rng() - 0.5) * 7;
      let cy = s[1] + (s[3] - s[1]) * u + (rng() - 0.5) * 3.5;
      ctx.strokeStyle = 'rgba(10, 12, 14, 0.8)';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let k = 0; k < 3; k++) {
        cx += (rng() - 0.5) * 6.5;
        cy += (rng() - 0.5) * 3.6;
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
    }

    // 6. Chipped / worn road center markings ("стёртая разметка")
    ctx.strokeStyle = isFlir
      ? 'rgba(92, 102, 114, 0.35)'
      : weather === 'winter_frost'
        ? 'rgba(205, 200, 178, 0.38)'
        : 'rgba(196, 178, 122, 0.44)';
    ctx.lineWidth = 0.95;
    ctx.setLineDash([3.6, 5.2]);
    for (const [x1, y1, x2, y2] of segs) {
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    }
    ctx.setLineDash([]);

    // 7. Curb rubble, mud spills & autumn leaves
    if (!isFlir) {
      const leafCols = ['#a65c29', '#bc7f32', '#7e3f20', '#7e786c'];
      for (let i = 0; i < 14; i++) {
        const s = segs[i % segs.length];
        const u = rng();
        const side = rng() > 0.5 ? 1 : -1;
        const lx = s[0] + (s[2] - s[0]) * u + side * (5.5 + rng() * 5.0);
        const ly = s[1] + (s[3] - s[1]) * u + side * (2.2 + rng() * 2.8);
        ctx.fillStyle = leafCols[i % leafCols.length];
        ctx.fillRect(lx, ly, 1.6, 1.0);
      }
    }
    ctx.restore();

    paintSeamlessEdgeFeathers(ctx, rng, weather, 'road');

    // 8. Roadside urban warfare clutter on curb (NEVER blocking center unit space!)
    if (clutterVariant === 1) {
      // Burned-out civilian car hull tucked on upper-left roadside ("остов сгоревшей легковушки")
      const cx = -13;
      const cy = -5.5;
      drawSoftShadow(ctx, cx + 1, cy + 1.8, 6.2, 2.8, 0.45);
      drawIsoBox(ctx, cx, cy + 1.5, 4.5, 7.2, 2.4, {
        top: isFlir ? '#343c45' : '#4a3d35',
        left: isFlir ? '#282e36' : '#3a3029',
        right: isFlir ? '#1b2026' : '#241e1a',
        outline: '#0d0f11',
        outlineWidth: 0.75
      });
      // Burned cabin roof frame + hollow soot windows
      drawIsoBox(ctx, cx + 1, cy - 0.8, 3.6, 4.2, 1.8, {
        top: isFlir ? '#3b444e' : '#3d332d',
        left: '#151312',
        right: '#110f0e',
        outline: '#0d0f11',
        outlineWidth: 0.65
      });
      if (!isFlir) {
        ctx.fillStyle = 'rgba(138, 66, 32, 0.55)';
        ctx.fillRect(cx - 2.5, cy - 1.8, 2.2, 1.2);
      }
    } else if (clutterVariant === 2) {
      // Anti-tank Czech hedgehog ("ёж") + concrete roadblock on roadside curb
      const bx = 13.5;
      const by = -4.5;
      // Concrete roadblock slab
      drawIsoBox(ctx, bx, by + 2, 4.2, 2.4, 2.8, {
        top: isFlir ? '#4b545e' : '#85827a',
        left: isFlir ? '#3b424b' : '#706d65',
        right: isFlir ? '#282d34' : '#4e4c46',
        outline: '#16181a',
        outlineWidth: 0.7
      });
      // Steel hedgehog X-beams
      const hx = -14;
      const hy = 4.5;
      ctx.strokeStyle = isFlir ? '#525c68' : '#5e4636';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(hx - 3.2, hy + 1.8); ctx.lineTo(hx + 3.2, hy - 3.6);
      ctx.moveTo(hx + 3.2, hy + 1.8); ctx.lineTo(hx - 3.2, hy - 3.6);
      ctx.moveTo(hx, hy - 4.4); ctx.lineTo(hx, hy + 2.2);
      ctx.stroke();
    } else if (clutterVariant === 3) {
      // Bent rusted streetlamp pole & hanging cable ("погнутый столб")
      const px = -14.5;
      const py = -5.5;
      ctx.strokeStyle = isFlir ? '#4b5562' : '#585c60';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(px, py + 1);
      ctx.lineTo(px - 1.5, py - 9);
      ctx.lineTo(px + 3.5, py - 14.5);
      ctx.stroke();
      ctx.fillStyle = isFlir ? '#626d7a' : '#8c5334';
      ctx.fillRect(px + 2.5, py - 15.2, 2.6, 1.3);
    } else if (clutterVariant === 4) {
      // Roadside checkpoint ("дорожный блокпост из блоков ФБС и мешков") on upper/lower shoulders
      // 1. Precast concrete FBS foundation blocks on upper-left curb
      const fbsTop = isFlir ? '#4b5562' : '#8b8a82';
      const fbsLeft = isFlir ? '#3d4550' : '#73726b';
      const fbsRight = isFlir ? '#293038' : '#504f4a';
      drawSoftShadow(ctx, -12, -4.5, 8.5, 3.4, 0.44);
      drawIsoBox(ctx, -13.5, -3.5, 5.2, 2.8, 3.3, {
        top: fbsTop, left: fbsLeft, right: fbsRight, outline: '#151719', outlineWidth: 0.75
      });
      drawIsoBox(ctx, -8.2, -6.2, 4.8, 2.6, 3.1, {
        top: fbsTop, left: fbsLeft, right: fbsRight, outline: '#151719', outlineWidth: 0.75
      });
      // Faded yellow/black hazard stripe on FBS block face
      if (!isFlir) {
        ctx.fillStyle = '#eab308';
        ctx.fillRect(-16.2, -6.4, 2.8, 1.3);
        ctx.fillStyle = '#18181b';
        ctx.fillRect(-15.0, -6.4, 1.0, 1.3);
      }
      // 2. Stacked burlap sandbag firing bay on opposite lower-right shoulder
      const bags = [[10.5, 4.5], [13.5, 3.2], [16.2, 1.9], [12.0, 2.6], [14.8, 1.3]];
      for (const [bx, by] of bags) {
        ctx.fillStyle = 'rgba(10, 8, 6, 0.48)';
        ctx.beginPath(); ctx.ellipse(bx + 0.6, by + 0.7, 2.5, 1.3, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = isFlir ? '#4c5662' : weather === 'winter_frost' ? '#adb6bc' : '#a89468';
        ctx.beginPath(); ctx.ellipse(bx, by, 2.4, 1.25, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#241e16'; ctx.lineWidth = 0.5; ctx.stroke();
      }
      // 3. Raised red-white striped checkpoint pole
      ctx.strokeStyle = isFlir ? '#748292' : '#d6d3d1';
      ctx.lineWidth = 1.15;
      ctx.beginPath(); ctx.moveTo(-12.5, -6.5); ctx.lineTo(-10.5, -14.8); ctx.stroke();
      if (!isFlir) {
        ctx.strokeStyle = '#dc2626';
        ctx.lineWidth = 1.25;
        ctx.setLineDash([1.6, 1.6]);
        ctx.beginPath(); ctx.moveTo(-12.2, -7.8); ctx.lineTo(-10.7, -14.2); ctx.stroke();
        ctx.setLineDash([]);
      }
    }
  });
}

/**
 * Dark Eastern-Front river water (4 open variants + 4 shoreline variants):
 * - Deep cold dark-slate river surface with angled directional current ripples ("направленная рябь")
 * - Bank reflections, muddy silt shoals ("илистые отмели") & swaying autumn reeds/cattails ("камыш") on shoreline tiles.
 */
function bakeGroundWater(weather, variant, isShore = false) {
  const rng = makeRng(3109 + variant * 719 + (isShore ? 4099 : 0) + weather.charCodeAt(0) * 53);
  const isFlir = weather === 'flir';
  const frost = weather === 'winter_frost';
  return createSprite(76, 52, 38, 28, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);

    const g = ctx.createLinearGradient(-HW, -HH, HW, HH);
    if (isFlir) {
      g.addColorStop(0, '#12171d');
      g.addColorStop(0.5, '#0d1116');
      g.addColorStop(1, '#080b0f');
    } else if (frost) {
      g.addColorStop(0, '#8db4cb');
      g.addColorStop(0.5, '#719bb5');
      g.addColorStop(1, '#58829d');
    } else {
      // Grim dark river water with subtle depth gradient
      g.addColorStop(0, '#14344c');
      g.addColorStop(0.5, '#0e283c');
      g.addColorStop(1, '#091c2b');
    }
    ctx.fillStyle = g;
    ctx.fill();

    // Subtle dark current eddies / depth ribbons
    for (let i = 0; i < 4; i++) {
      const ex = (rng() - 0.5) * 34;
      const ey = (rng() - 0.5) * 14;
      ctx.fillStyle = isFlir
        ? 'rgba(26, 33, 42, 0.25)'
        : frost
          ? 'rgba(210, 232, 248, 0.18)'
          : 'rgba(5, 14, 24, 0.34)';
      ctx.beginPath();
      ctx.ellipse(ex, ey, 10 + rng() * 8, 3.2 + rng() * 2.2, -0.45, 0, Math.PI * 2);
      ctx.fill();
    }

    if (frost) {
      // Frozen river ice pressure cracks & drifted snow patches
      ctx.strokeStyle = 'rgba(235, 246, 255, 0.56)';
      ctx.lineWidth = 0.75;
      for (let i = 0; i < 5; i++) {
        const x1 = (rng() - 0.5) * 34;
        const y1 = (rng() - 0.5) * 14;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1 + (rng() - 0.5) * 18, y1 + (rng() - 0.5) * 8);
        ctx.stroke();
      }
    } else {
      // Angled directional river current ripples ("направленная рябь") following isometric flow
      for (let i = 0; i < 9; i++) {
        const rx = (rng() - 0.5) * 36;
        const ry = -11 + i * 2.6 + (rng() - 0.5) * 1.4;
        const len = 8 + rng() * 10;
        ctx.strokeStyle = isFlir
          ? 'rgba(42, 52, 64, 0.32)'
          : i % 2 === 0
            ? 'rgba(118, 174, 208, 0.24)'
            : 'rgba(5, 16, 28, 0.42)';
        ctx.lineWidth = i % 3 === 0 ? 1.15 : 0.85;
        ctx.beginPath();
        ctx.moveTo(rx - len * 0.5, ry - len * 0.25);
        ctx.quadraticCurveTo(rx, ry - 1.1, rx + len * 0.5, ry + len * 0.25);
        ctx.stroke();
      }
    }

    // Shoreline features: dark bank reflection + muddy silt shoal ("илистая отмель")
    if (isShore) {
      const side = variant % 2 === 0 ? -1 : 1;
      // Dark tree/bank silhouette reflection shimmering on water edge ("отражение берега")
      ctx.fillStyle = isFlir ? 'rgba(18, 24, 30, 0.48)' : 'rgba(12, 22, 18, 0.44)';
      ctx.beginPath();
      ctx.ellipse(side * 12, -5.5, 17, 7.2, side * 0.45, 0, Math.PI * 2);
      ctx.fill();

      // Muddy silt & gravel shoal hugging shallow edge
      ctx.fillStyle = isFlir
        ? 'rgba(34, 41, 49, 0.65)'
        : frost
          ? 'rgba(116, 128, 138, 0.55)'
          : 'rgba(62, 52, 36, 0.72)';
      ctx.beginPath();
      ctx.ellipse(side * 16.5, -7.2, 13.5, 5.4, side * 0.46, 0, Math.PI * 2);
      ctx.fill();

      // Thin foamy water waterline lapping the silt shoal
      if (!frost) {
        ctx.strokeStyle = isFlir ? 'rgba(66, 78, 92, 0.36)' : 'rgba(176, 206, 222, 0.35)';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(side * 6, -12.5);
        ctx.quadraticCurveTo(side * 14, -7.5, side * 24, -2.5);
        ctx.stroke();
      }
    }
    ctx.restore();

    // Tall swaying river reeds & dark cattails ("камыш") rising cleanly above shoreline water
    if (isShore) {
      const side = variant % 2 === 0 ? -1 : 1;
      const clusters = [
        [side * 14, -6.5],
        [side * 19, -3.5],
        [side * 9.5, -9.2]
      ];
      for (const [cx, cy] of clusters) {
        for (let r = 0; r < 5; r++) {
          const bx = cx + (rng() - 0.5) * 6.5;
          const by = cy + (rng() - 0.5) * 2.6;
          const h = 5.5 + rng() * 5.2;
          const lean = (rng() - 0.5) * 3.0;
          ctx.strokeStyle = isFlir
            ? '#3c4754'
            : frost
              ? '#9da9b2'
              : r % 2 === 0 ? '#786942' : '#564d30';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.moveTo(bx, by);
          ctx.quadraticCurveTo(bx + lean * 0.4, by - h * 0.55, bx + lean, by - h);
          ctx.stroke();
          // Dark brown velvet cattail head ("початок рогоза")
          if (!isFlir && r === 1) {
            ctx.fillStyle = frost ? '#7a6856' : '#4a2f1e';
            ctx.beginPath();
            ctx.ellipse(bx + lean * 0.85, by - h * 0.82, 0.95, 2.0, lean * 0.08, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
  });
}

/**
 * Isometric 2.5D River Crossings:
 * - style 'concrete': Capital concrete highway bridge with piers in river foam, guardrails & shell scars
 * - style 'pontoon': Military PMP floating pontoon bridge with steel floats, wake foam, timber treadway & buoys
 */
function bakeGroundBridge(weather, alongX, style = 'concrete', variant = 0) {
  const rng = makeRng(4011 + (alongX ? 1 : 2) * 313 + (style === 'pontoon' ? 881 : 0) + variant * 97);
  const isFlir = weather === 'flir';
  const frost = weather === 'winter_frost';
  return createSprite(76, 52, 38, 28, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);

    // Dark river surface beneath bridge
    const g = ctx.createLinearGradient(-HW, -HH, HW, HH);
    if (isFlir) {
      g.addColorStop(0, '#12171d');
      g.addColorStop(1, '#090c10');
    } else if (frost) {
      g.addColorStop(0, '#88b2ca');
      g.addColorStop(1, '#628ca5');
    } else {
      g.addColorStop(0, '#13344d');
      g.addColorStop(1, '#091c2b');
    }
    ctx.fillStyle = g;
    ctx.fill();

    // Subtle river current ripples passing under span
    if (!frost) {
      ctx.strokeStyle = isFlir ? 'rgba(42, 52, 64, 0.28)' : 'rgba(115, 172, 206, 0.22)';
      ctx.lineWidth = 0.85;
      for (let i = -2; i <= 2; i++) {
        ctx.beginPath();
        ctx.moveTo(-22, i * 5.2);
        ctx.quadraticCurveTo(0, i * 5.2 - 1.2, 22, i * 5.2 + 1.0);
        ctx.stroke();
      }
    }

    const x1 = alongX ? -22 : 22;
    const y1 = -11;
    const x2 = alongX ? 22 : -22;
    const y2 = 11;

    if (style === 'pontoon') {
      // ── Military PMP Floating Pontoon Bridge ("понтонная переправа") ──
      // Downstream current wake foam around floating pontoons
      if (!frost) {
        ctx.strokeStyle = isFlir ? 'rgba(84, 98, 112, 0.32)' : 'rgba(198, 224, 240, 0.36)';
        ctx.lineWidth = 1.1;
        for (const u of [0.22, 0.5, 0.78]) {
          const px = x1 + (x2 - x1) * u;
          const py = y1 + (y2 - y1) * u;
          ctx.beginPath();
          ctx.ellipse(px, py + 2.5, 12.5, 6.2, alongX ? -0.46 : 0.46, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Shadow under floating pontoons
      ctx.strokeStyle = 'rgba(4, 9, 15, 0.58)';
      ctx.lineWidth = 22;
      ctx.beginPath(); ctx.moveTo(x1, y1 + 2.2); ctx.lineTo(x2, y2 + 2.2); ctx.stroke();

      // Olive steel pontoon hulls protruding on both flanks
      ctx.strokeStyle = isFlir ? '#39434e' : '#4a5738';
      ctx.lineWidth = 19.5;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();

      // Steel/timber ribbed deck surface
      ctx.strokeStyle = isFlir ? '#2c343d' : '#5b5241';
      ctx.lineWidth = 13.6;
      ctx.beginPath(); ctx.moveTo(x1, y1 - 0.5); ctx.lineTo(x2, y2 - 0.5); ctx.stroke();

      // Cross-deck pontoon joint ribs & steel tread strips
      for (let i = 0; i <= 8; i++) {
        const u = i / 8;
        const rx = x1 + (x2 - x1) * u;
        const ry = y1 + (y2 - y1) * u;
        const nx = alongX ? 4.8 : -4.8;
        const ny = -9.2;
        ctx.strokeStyle = i % 2 === 0 ? 'rgba(14, 18, 14, 0.72)' : 'rgba(168, 158, 134, 0.34)';
        ctx.lineWidth = i % 2 === 0 ? 1.2 : 0.8;
        ctx.beginPath();
        ctx.moveTo(rx - nx, ry - ny);
        ctx.lineTo(rx + nx, ry + ny);
        ctx.stroke();
      }

      // Pontoon wheel-guard steel curbs + orange mooring buoys
      ctx.strokeStyle = isFlir ? '#5a6674' : '#738259';
      ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(x1, y1 - 6.8); ctx.lineTo(x2, y2 - 6.8); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(x1, y1 + 6.4); ctx.lineTo(x2, y2 + 6.4); ctx.stroke();

      if (!isFlir) {
        for (const u of [0.25, 0.75]) {
          const bx = x1 + (x2 - x1) * u + (alongX ? -7 : 7);
          const by = y1 + (y2 - y1) * u + 8.5;
          ctx.fillStyle = '#ea580c';
          ctx.beginPath(); ctx.arc(bx, by, 1.5, 0, Math.PI * 2); ctx.fill();
        }
      }
    } else {
      // ── Capital Concrete Highway Bridge ("капитальный бетонный мост с опорами и отбойниками") ──
      // Submerged concrete support piers descending into river + water foam rings
      for (const u of [0.28, 0.72]) {
        const px = x1 + (x2 - x1) * u;
        const py = y1 + (y2 - y1) * u;
        // Pier concrete pillar visible below deck
        ctx.fillStyle = isFlir ? '#2d353e' : '#585c60';
        ctx.fillRect(px - 3.6, py + 4.5, 7.2, 7.8);
        ctx.fillStyle = isFlir ? '#1e242b' : '#3d4044';
        ctx.fillRect(px, py + 4.5, 3.6, 7.8);
        if (!frost) {
          ctx.strokeStyle = isFlir ? 'rgba(76, 88, 102, 0.35)' : 'rgba(195, 224, 240, 0.42)';
          ctx.lineWidth = 0.9;
          ctx.beginPath();
          ctx.ellipse(px, py + 11.4, 5.2, 2.0, 0, 0, Math.PI * 2);
          ctx.stroke();
        }
      }

      // Deep bridge cast shadow onto river surface
      ctx.strokeStyle = 'rgba(4, 9, 15, 0.65)';
      ctx.lineWidth = 22.5;
      ctx.beginPath(); ctx.moveTo(x1, y1 + 4.2); ctx.lineTo(x2, y2 + 4.2); ctx.stroke();

      // Reinforced concrete girder deck underside
      ctx.strokeStyle = isFlir ? '#343c46' : '#6b7075';
      ctx.lineWidth = 18.8;
      ctx.beginPath(); ctx.moveTo(x1, y1 + 1.2); ctx.lineTo(x2, y2 + 1.2); ctx.stroke();

      // Wet dark asphalt roadway deck
      ctx.strokeStyle = isFlir ? '#20262e' : weather === 'mud_thaw' ? '#343a42' : '#3d4147';
      ctx.lineWidth = 14.2;
      ctx.beginPath(); ctx.moveTo(x1, y1 - 0.6); ctx.lineTo(x2, y2 - 0.6); ctx.stroke();

      // Wet specular asphalt sheen on bridge in mud_thaw
      if (!isFlir && weather === 'mud_thaw') {
        ctx.strokeStyle = 'rgba(162, 188, 210, 0.25)';
        ctx.lineWidth = 3.0;
        ctx.beginPath(); ctx.moveTo(x1 * 0.7, y1 * 0.7 - 1.5); ctx.lineTo(x2 * 0.7, y2 * 0.7 - 1.5); ctx.stroke();
      }

      // Raised concrete jersey barriers & steel guardrails ("отбойники")
      ctx.strokeStyle = isFlir ? '#54606d' : '#a0a6ad';
      ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(x1, y1 - 8.6); ctx.lineTo(x2, y2 - 8.6); ctx.stroke();
      ctx.strokeStyle = isFlir ? '#2e353f' : '#53585f';
      ctx.lineWidth = 2.6;
      ctx.beginPath(); ctx.moveTo(x1, y1 + 7.2); ctx.lineTo(x2, y2 + 7.2); ctx.stroke();

      // Steel railing posts along both sides
      ctx.fillStyle = isFlir ? '#6b7888' : '#cbd5e1';
      for (let i = 1; i <= 5; i++) {
        const u = i / 6;
        const rx = x1 + (x2 - x1) * u;
        const ry = y1 + (y2 - y1) * u;
        ctx.fillRect(rx - 0.7, ry - 11.2, 1.4, 2.8);
        ctx.fillRect(rx - 0.7, ry + 5.2, 1.4, 2.5);
      }

      // Faded yellow center lane markings
      ctx.strokeStyle = isFlir ? 'rgba(110, 120, 132, 0.42)' : 'rgba(218, 192, 114, 0.56)';
      ctx.lineWidth = 1;
      ctx.setLineDash([3.2, 3.6]);
      ctx.beginPath(); ctx.moveTo(x1 * 0.9, y1 * 0.9 - 0.6); ctx.lineTo(x2 * 0.9, y2 * 0.9 - 0.6); ctx.stroke();
      ctx.setLineDash([]);

      // Artillery shell blast scars & chipped parapet marks ("следы обстрелов")
      const blastCount = variant === 1 ? 3 : 2;
      for (let b = 0; b < blastCount; b++) {
        const u = 0.26 + b * 0.28 + (rng() - 0.5) * 0.08;
        const bx = x1 + (x2 - x1) * u + (rng() - 0.5) * 3.5;
        const by = y1 + (y2 - y1) * u + (b % 2 ? 4.2 : -5.0);
        ctx.fillStyle = 'rgba(12, 10, 9, 0.75)';
        ctx.beginPath(); ctx.ellipse(bx, by, 3.6, 1.8, 0, 0, Math.PI * 2); ctx.fill();
        ctx.fillStyle = isFlir ? '#48525e' : '#857f74';
        ctx.fillRect(bx - 1.5, by - 0.7, 2.4, 1.2);
      }
      if (!isFlir) {
        ctx.fillStyle = 'rgba(138, 72, 40, 0.45)';
        for (let i = 0; i < 5; i++) {
          const u = rng();
          ctx.fillRect(x1 + (x2 - x1) * u, y1 + (y2 - y1) * u + (i % 2 ? 6.0 : -9.0), 2.2, 1.2);
        }
      }
    }
    ctx.restore();
  });
}

/**
 * Demolished bridge span ("разрушенные пролёты при сносе моста"):
 * Broken jagged concrete abutments collapsing into churning dark river water with bent rusty rebar.
 */
function bakeBrokenBridge(weather, alongX) {
  const isFlir = weather === 'flir';
  const frost = weather === 'winter_frost';
  return createSprite(76, 52, 38, 28, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);

    const g = ctx.createLinearGradient(-HW, -HH, HW, HH);
    if (isFlir) {
      g.addColorStop(0, '#12171d');
      g.addColorStop(1, '#080b0f');
    } else if (frost) {
      g.addColorStop(0, '#84acc4');
      g.addColorStop(1, '#5a829c');
    } else {
      g.addColorStop(0, '#12324a');
      g.addColorStop(1, '#081826');
    }
    ctx.fillStyle = g;
    ctx.fill();

    const dir = alongX ? 1 : -1;
    // Swirling white river foam around collapsed underwater concrete rubble
    if (!frost) {
      ctx.strokeStyle = isFlir ? 'rgba(84, 96, 110, 0.4)' : 'rgba(205, 228, 242, 0.48)';
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.ellipse(0, 1.5, 11, 5.2, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = isFlir ? '#232a32' : '#4a4e52';
      ctx.fillRect(-3.5, -1, 5.2, 3.0);
      ctx.fillRect(2.2, 2.0, 4.0, 2.2);
    }

    // Two shattered jagged abutment stumps jutting from opposite banks
    const drawStump = (endSign) => {
      const xStart = endSign * dir * 24;
      const yStart = endSign * 12;
      const xTip = endSign * dir * 7.5;
      const yTip = endSign * 3.8;

      // Cast shadow onto dark river
      ctx.strokeStyle = 'rgba(4, 8, 12, 0.68)';
      ctx.lineWidth = 19;
      ctx.beginPath(); ctx.moveTo(xStart, yStart + 3.2); ctx.lineTo(xTip, yTip + 3.2); ctx.stroke();

      // Fractured concrete deck stub
      ctx.strokeStyle = isFlir ? '#38414c' : '#6f7479';
      ctx.lineWidth = 16.5;
      ctx.beginPath(); ctx.moveTo(xStart, yStart); ctx.lineTo(xTip, yTip); ctx.stroke();

      // Scorched asphalt top
      ctx.strokeStyle = isFlir ? '#20262e' : '#32363b';
      ctx.lineWidth = 12.2;
      ctx.beginPath(); ctx.moveTo(xStart, yStart - 0.5); ctx.lineTo(xTip, yTip - 0.5); ctx.stroke();

      // Soot blast char at sheared edge
      ctx.fillStyle = 'rgba(10, 9, 8, 0.8)';
      ctx.beginPath(); ctx.ellipse(xTip, yTip, 6.2, 3.2, 0, 0, Math.PI * 2); ctx.fill();

      // Twisted rusted steel rebar rods poking out over the water gap
      ctx.strokeStyle = isFlir ? '#6c7a8a' : '#a1532b';
      ctx.lineWidth = 1.05;
      for (const off of [-4.2, -1.2, 1.8, 4.4]) {
        ctx.beginPath();
        ctx.moveTo(xTip, yTip + off);
        ctx.lineTo(xTip - endSign * dir * 5.2, yTip + off + 1.8);
        ctx.stroke();
      }
    };

    drawStump(-1);
    drawStump(1);
    ctx.restore();
  });
}

/**
 * Industrial Zone ground tiles for Avdiivka / Siege / Industrial maps (4 variants):
 * Variants 0 & 1: Steel railway tracks on weathered wooden sleepers ("железнодорожные пути со шпалами")
 * Variants 2 & 3: Oil-stained concrete factory yard slabs, coal dust & industrial grates.
 */
function bakeIndustrialGround(weather, variant) {
  const rng = makeRng(4783 + variant * 1993 + weather.charCodeAt(0) * 71);
  const isFlir = weather === 'flir';
  const frost = weather === 'winter_frost';

  return createSprite(76, 46, 38, 23, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);

    // Dark industrial concrete / coal-dust base
    const g = ctx.createLinearGradient(-HW, -HH, HW, HH);
    if (isFlir) {
      g.addColorStop(0, '#272d35');
      g.addColorStop(1, '#181c22');
    } else if (frost) {
      g.addColorStop(0, '#6c767f');
      g.addColorStop(1, '#4c545c');
    } else {
      g.addColorStop(0, '#3e3d3a');
      g.addColorStop(0.5, '#33322f');
      g.addColorStop(1, '#262523');
    }
    ctx.fillStyle = g;
    ctx.fill();

    // Coal dust & dark oil blotches
    for (let i = 0; i < 9; i++) {
      ctx.fillStyle = isFlir
        ? 'rgba(14, 17, 22, 0.34)'
        : i % 2 === 0 ? 'rgba(16, 16, 18, 0.42)' : 'rgba(116, 66, 36, 0.24)';
      ctx.beginPath();
      ctx.ellipse((rng() - 0.5) * 44, (rng() - 0.5) * 20, 4 + rng() * 7, 2 + rng() * 3.5, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    if (variant === 0 || variant === 1) {
      // Crushed grey ballast gravel bed + railway sleepers + twin steel rails ("ж/д пути со шпалами")
      const alongX = variant === 0;
      const x1 = alongX ? -24 : 24;
      const y1 = -12;
      const x2 = alongX ? 24 : -24;
      const y2 = 12;

      // Crushed stone railway ballast
      ctx.strokeStyle = isFlir ? '#2e3640' : frost ? '#7c8690' : '#59554d';
      ctx.lineWidth = 14.5;
      ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();

      // Creosote wooden sleepers ("деревянные шпалы")
      ctx.strokeStyle = isFlir ? '#1e242c' : '#3a2c20';
      ctx.lineWidth = 2.0;
      const nx = alongX ? 2.6 : -2.6;
      const ny = -5.2;
      for (let i = 0; i <= 11; i++) {
        const u = i / 11;
        const sx = x1 + (x2 - x1) * u;
        const sy = y1 + (y2 - y1) * u;
        ctx.beginPath();
        ctx.moveTo(sx - nx, sy - ny);
        ctx.lineTo(sx + nx, sy + ny);
        ctx.stroke();
      }

      // Twin glinting rusted steel rails
      for (const off of [-3.0, 3.0]) {
        const ox = (alongX ? -0.5 : 0.5) * off;
        const oy = off;
        ctx.strokeStyle = isFlir ? '#4d5866' : '#7a4a2e';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(x1 + ox, y1 + oy); ctx.lineTo(x2 + ox, y2 + oy); ctx.stroke();
        ctx.strokeStyle = isFlir ? '#8494a6' : '#b8c0c8';
        ctx.lineWidth = 0.65;
        ctx.beginPath(); ctx.moveTo(x1 + ox, y1 + oy - 0.4); ctx.lineTo(x2 + ox, y2 + oy - 0.4); ctx.stroke();
      }
    } else {
      // Heavy precast factory concrete yard slabs + rusted steel drainage grating
      ctx.strokeStyle = 'rgba(12, 14, 16, 0.55)';
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(-20, -10); ctx.lineTo(20, 10);
      ctx.moveTo(20, -10); ctx.lineTo(-20, 10);
      ctx.moveTo(-10, -15); ctx.lineTo(30, 5);
      ctx.stroke();

      // Industrial iron floor grate
      ctx.fillStyle = '#14171a';
      ctx.fillRect(-5, -2.5, 10, 5);
      ctx.strokeStyle = isFlir ? '#5a6674' : '#785038';
      ctx.lineWidth = 0.7;
      for (let gx = -3.5; gx <= 3.5; gx += 2.2) {
        ctx.beginPath(); ctx.moveTo(gx, -2.5); ctx.lineTo(gx, 2.5); ctx.stroke();
      }
    }
    ctx.restore();
    paintSeamlessEdgeFeathers(ctx, rng, weather, 'rubble');
  });
}

/**
 * Steppe Fortified Zone ground variants (4 deterministic variants for defense / highway_ambush):
 * - Variants 0 & 2: Staggered rows of concrete pyramidal "dragon's teeth" ("зубы дракона") + wire
 * - Variants 1 & 3: Excavated anti-tank ditch ("противотанковый ров") with clay berm & rainwater
 */
function bakeFortifiedGrass(weather, variant) {
  const rng = makeRng(5527 + variant * 2113 + weather.charCodeAt(0) * 61);
  const isFlir = weather === 'flir';
  const frost = weather === 'winter_frost';

  return createSprite(76, 50, 38, 26, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    paintHdSoilBase(ctx, weather, rng, { darker: variant >= 2, trackRuts: variant === 2 });

    if (variant === 1 || variant === 3) {
      // ── Excavated Anti-Tank Ditch ("противотанковый ров") ──
      const alongX = variant === 1;
      const x1 = alongX ? -22 : 22;
      const y1 = -11;
      const x2 = alongX ? 22 : -22;
      const y2 = 11;

      // Pale clay excavated spoil embankment on upper side
      ctx.strokeStyle = isFlir ? '#343c46' : frost ? '#929ca4' : '#7a6343';
      ctx.lineWidth = 14.5;
      ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(x1, y1 - 3.6); ctx.lineTo(x2, y2 - 3.6); ctx.stroke();

      // Steep shadowed ditch cut wall
      ctx.strokeStyle = isFlir ? '#1c2128' : '#3a2b1c';
      ctx.lineWidth = 10.5;
      ctx.beginPath(); ctx.moveTo(x1, y1 + 0.8); ctx.lineTo(x2, y2 + 0.8); ctx.stroke();

      // Deep shadowed ditch trough floor
      ctx.strokeStyle = '#0e0b08';
      ctx.lineWidth = 5.4;
      ctx.beginPath(); ctx.moveTo(x1, y1 + 1.6); ctx.lineTo(x2, y2 + 1.6); ctx.stroke();

      // Muddy rainwater gleaming in ditch bottom (especially in mud_thaw)
      if (!isFlir && !frost) {
        ctx.strokeStyle = weather === 'mud_thaw' ? 'rgba(92, 118, 136, 0.56)' : 'rgba(72, 92, 102, 0.32)';
        ctx.lineWidth = 2.0;
        ctx.beginPath(); ctx.moveTo(x1 * 0.65, y1 * 0.65 + 2.0); ctx.lineTo(x2 * 0.65, y2 * 0.65 + 2.0); ctx.stroke();
      }
    } else {
      // ── Staggered Concrete Pyramidal "Dragon's Teeth" ("зубы дракона") ──
      // Concertina wire line threading behind the pyramids
      ctx.strokeStyle = isFlir ? 'rgba(92, 104, 118, 0.45)' : 'rgba(130, 134, 138, 0.52)';
      ctx.lineWidth = 0.7;
      for (let w = -15; w <= 15; w += 4.2) {
        ctx.beginPath();
        ctx.ellipse(w, -w * 0.42 - 3.2, 2.8, 1.8, 0.3, 0, Math.PI * 2);
        ctx.stroke();
      }

      const teeth = variant === 0
        ? [[-13, -5.5], [-4.5, -1.5], [4.5, 2.5], [13.5, 6.2], [-10, 3.2], [-1, 7.2]]
        : [[-13, 5.5], [-4, 1.2], [5, -3.0], [13.5, -6.8], [-3, -7.2], [6.5, 4.8]];
      for (const [tx, ty] of teeth) {
        // Pyramid cast shadow
        ctx.fillStyle = 'rgba(8, 10, 12, 0.48)';
        ctx.beginPath();
        ctx.moveTo(tx, ty + 1.8); ctx.lineTo(tx + 5.8, ty + 0.6); ctx.lineTo(tx + 2.6, ty - 2.0);
        ctx.closePath();
        ctx.fill();

        // Sunlit NW concrete pyramid face
        ctx.fillStyle = isFlir ? '#525d6a' : frost ? '#bccad4' : '#9c9990';
        ctx.beginPath();
        ctx.moveTo(tx, ty - 6.2); ctx.lineTo(tx - 3.6, ty + 0.5); ctx.lineTo(tx, ty + 2.1);
        ctx.closePath();
        ctx.fill();

        // Shaded SE concrete pyramid face
        ctx.fillStyle = isFlir ? '#323a44' : frost ? '#84929e' : '#63615a';
        ctx.beginPath();
        ctx.moveTo(tx, ty - 6.2); ctx.lineTo(tx, ty + 2.1); ctx.lineTo(tx + 3.6, ty + 0.5);
        ctx.closePath();
        ctx.fill();

        ctx.strokeStyle = '#181a1d';
        ctx.lineWidth = 0.65;
        ctx.beginPath();
        ctx.moveTo(tx, ty - 6.2); ctx.lineTo(tx - 3.6, ty + 0.5); ctx.lineTo(tx, ty + 2.1); ctx.lineTo(tx + 3.6, ty + 0.5);
        ctx.closePath();
        ctx.stroke();
      }
    }
    ctx.restore();
    paintSeamlessEdgeFeathers(ctx, rng, weather, 'soil');
  });
}

function bakeGroundCrater(weather, variant) {
  const rng = makeRng(5113 + variant * 2711 + weather.charCodeAt(0) * 67);
  const isFlir = weather === 'flir';
  return createSprite(76, 46, 38, 23, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    paintHdSoilBase(ctx, weather, rng, { darker: true });

    // Radial charred blast ejecta streaks
    for (let i = 0; i < 14; i++) {
      const ang = (i / 14) * Math.PI * 2 + (rng() - 0.5) * 0.28;
      const r1 = 8.5 + rng() * 3;
      const r2 = 17 + rng() * 6.5;
      ctx.strokeStyle = isFlir ? 'rgba(10, 13, 17, 0.55)' : 'rgba(14, 11, 9, 0.55)';
      ctx.lineWidth = 1.0 + rng() * 1.1;
      ctx.beginPath();
      ctx.moveTo(Math.cos(ang) * r1, Math.sin(ang) * r1 * 0.52);
      ctx.lineTo(Math.cos(ang) * r2, Math.sin(ang) * r2 * 0.52);
      ctx.stroke();
    }

    const jaggedPath = (rx, ry, pts = 14) => {
      ctx.beginPath();
      for (let i = 0; i < pts; i++) {
        const a = (i / pts) * Math.PI * 2;
        const j = 0.84 + rng() * 0.3;
        const px = Math.cos(a) * rx * j;
        const py = Math.sin(a) * ry * j;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    };

    // Raised jagged earth lip
    jaggedPath(16.8, 8.8);
    const rimGrad = ctx.createLinearGradient(-15, -8, 15, 8);
    if (isFlir) {
      rimGrad.addColorStop(0, '#363f4a');
      rimGrad.addColorStop(0.5, '#252c34');
      rimGrad.addColorStop(1, '#161b21');
    } else {
      rimGrad.addColorStop(0, weather === 'winter_frost' ? '#7a8086' : '#745b3e');
      rimGrad.addColorStop(0.5, weather === 'winter_frost' ? '#585d63' : '#513e29');
      rimGrad.addColorStop(1, '#261d14');
    }
    ctx.fillStyle = rimGrad;
    ctx.fill();

    // Burned soot collar
    jaggedPath(13.4, 7.0);
    ctx.fillStyle = isFlir ? 'rgba(12, 15, 19, 0.88)' : 'rgba(18, 14, 11, 0.9)';
    ctx.fill();

    // Concave shadowed crater wall (SE inner wall catches NW light)
    jaggedPath(11.4, 5.9);
    const bowlGrad = ctx.createLinearGradient(-10, -5, 10, 5);
    if (isFlir) {
      bowlGrad.addColorStop(0, '#0b0e12');
      bowlGrad.addColorStop(0.6, '#1a2028');
      bowlGrad.addColorStop(1, '#2c343f');
    } else {
      bowlGrad.addColorStop(0, '#0b0806');
      bowlGrad.addColorStop(0.55, '#241b13');
      bowlGrad.addColorStop(1, weather === 'winter_frost' ? '#60666c' : '#58422d');
    }
    ctx.fillStyle = bowlGrad;
    ctx.fill();

    // Deepest dark crater pit + rainwater mud puddle
    jaggedPath(6.0, 3.1, 10);
    ctx.fillStyle = '#080605';
    ctx.fill();
    if (!isFlir && variant === 1 && weather !== 'winter_frost') {
      ctx.fillStyle = 'rgba(64, 84, 92, 0.56)';
      ctx.beginPath();
      ctx.ellipse(0.5, 0.6, 4.4, 2.0, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Scattered clods & burnt splinters
    for (let i = 0; i < 10; i++) {
      const a = rng() * Math.PI * 2;
      const r = 12 + rng() * 6;
      ctx.fillStyle = isFlir
        ? 'rgba(52, 60, 70, 0.55)'
        : i === 0 ? 'rgba(205, 82, 26, 0.45)' : (rng() > 0.4 ? '#695238' : '#201811');
      ctx.fillRect(Math.cos(a) * r, Math.sin(a) * r * 0.52, 2.1, 1.4);
    }
    ctx.restore();
    paintSeamlessEdgeFeathers(ctx, rng, weather, 'soil');
  });
}

function bakeGroundTrench(weather, variant) {
  const rng = makeRng(6217 + variant * 1847 + weather.charCodeAt(0) * 89);
  const isFlir = weather === 'flir';
  const frost = weather === 'winter_frost';

  return createSprite(76, 48, 38, 24, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    paintHdSoilBase(ctx, weather, rng, { darker: false });

    const zig = variant % 2 === 1
      ? [[-19, -2.2], [-9.5, 3.4], [0, -3.2], [9.5, 3.0], [19, -1.6]]
      : [[-19, 2.8], [-9, -3.5], [1, 2.6], [10.5, -3.5], [19, 1.8]];

    const traceZig = (oy = 0) => {
      ctx.beginPath();
      zig.forEach(([x, y], idx) => {
        if (idx === 0) ctx.moveTo(x, y + oy);
        else ctx.lineTo(x, y + oy);
      });
    };

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Excavated chernozem parapet berm
    ctx.strokeStyle = isFlir ? '#2c333c' : frost ? '#757e86' : '#695136';
    ctx.lineWidth = 16.2;
    traceZig(0);
    ctx.stroke();

    // 2. Timber-log shoring walls ("деревянная обшивка")
    ctx.strokeStyle = isFlir ? '#39424d' : '#6e5132';
    ctx.lineWidth = 9.8;
    traceZig(0);
    ctx.stroke();
    ctx.strokeStyle = isFlir ? '#20262e' : '#45311d';
    ctx.lineWidth = 8.0;
    traceZig(0.4);
    ctx.stroke();

    // 3. Deep shadowed zig-zag trench floor
    ctx.strokeStyle = '#110d09';
    ctx.lineWidth = 5.4;
    traceZig(0.6);
    ctx.stroke();

    // 4. Wooden duckboards ("деревянные настилы") & timber stakes
    for (let i = 0; i < zig.length - 1; i++) {
      const [x1, y1] = zig[i];
      const [x2, y2] = zig[i + 1];
      for (let s = 0.18; s <= 0.85; s += 0.24) {
        const px = x1 + (x2 - x1) * s;
        const py = y1 + (y2 - y1) * s;
        ctx.strokeStyle = isFlir ? 'rgba(84, 96, 110, 0.55)' : 'rgba(154, 118, 76, 0.68)';
        ctx.lineWidth = 0.95;
        ctx.beginPath();
        ctx.moveTo(px - 1.7, py - 1.2);
        ctx.lineTo(px + 1.7, py + 1.4);
        ctx.stroke();
        ctx.fillStyle = isFlir ? '#485360' : '#8e6c44';
        ctx.fillRect(px - 0.8, py - 4.6, 1.5, 2.3);
      }
    }

    // 5. Stacked burlap sandbags along upper bends ("мешки с песком")
    for (let i = 0; i < zig.length - 1; i++) {
      const [x1, y1] = zig[i];
      const [x2, y2] = zig[i + 1];
      for (const s of [0.26, 0.72]) {
        const bx = x1 + (x2 - x1) * s;
        const by = y1 + (y2 - y1) * s - 5.4;
        ctx.fillStyle = 'rgba(10, 8, 6, 0.58)';
        ctx.beginPath();
        ctx.ellipse(bx + 0.7, by + 0.8, 3.2, 1.65, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = isFlir ? '#444e5a' : frost ? '#a6afb5' : '#a49065';
        ctx.beginPath();
        ctx.ellipse(bx, by, 3.0, 1.55, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#252018';
        ctx.lineWidth = 0.55;
        ctx.stroke();
      }
    }

    // 6. Draped camouflage netting over dugout bay ("маскировочная сеть")
    if (variant === 0 || variant === 2) {
      const nx = variant === 0 ? -9 : 9.5;
      const ny = variant === 0 ? -3.5 : -3.2;
      ctx.fillStyle = isFlir ? 'rgba(60, 70, 82, 0.72)' : frost ? 'rgba(148, 160, 166, 0.68)' : 'rgba(66, 74, 46, 0.78)';
      ctx.beginPath();
      ctx.ellipse(nx, ny, 7.2, 3.8, -0.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = isFlir ? 'rgba(105, 118, 132, 0.45)' : 'rgba(36, 42, 24, 0.65)';
      ctx.lineWidth = 0.65;
      ctx.beginPath();
      ctx.moveTo(nx - 5, ny - 1.5); ctx.lineTo(nx + 5, ny + 1.5);
      ctx.moveTo(nx - 4, ny + 2); ctx.lineTo(nx + 4, ny - 2);
      ctx.stroke();
    }
    ctx.restore();
    paintSeamlessEdgeFeathers(ctx, rng, weather, 'soil');
  });
}

/**
 * High-res shattered concrete ruins (4 distinct variants) with stepped concrete slabs,
 * twisted rusty rebar, red-brick rubble mounds, and feathered grey gravel skirts.
 */
function bakeGroundRuins(weather, variant) {
  const rng = makeRng(7321 + variant * 1613 + weather.charCodeAt(0) * 101);
  const isFlir = weather === 'flir';
  const frost = weather === 'winter_frost';

  return createSprite(80, 68, 40, 44, (ctx) => {
    // 1. Base cracked urban concrete pad
    ctx.save();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    paintHdSoilBase(ctx, weather, rng, { urbanDust: true });

    // Grey gravel & blast soot foundation apron ("серый щебень у подножия")
    ctx.fillStyle = isFlir ? 'rgba(16, 20, 25, 0.55)' : 'rgba(92, 88, 80, 0.42)';
    ctx.beginPath();
    ctx.ellipse(0, 2, 24, 11.5, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(15, 13, 12, 0.48)';
    ctx.beginPath();
    ctx.ellipse(0, 1, 18, 8.8, 0, 0, Math.PI * 2);
    ctx.fill();

    // Dense crushed brick & grey concrete rubble chunks ("груды битого кирпича")
    const rubbleCols = isFlir
      ? ['#444e5a', '#353d47', '#55606e', '#262c33']
      : frost
        ? ['#8c949c', '#747b83', '#8b5d4e', '#5a6067']
        : ['#8d4c38', '#a45a42', '#7d786d', '#625e55', '#969084', '#45413b'];
    for (let i = 0; i < 62; i++) {
      const ang = rng() * Math.PI * 2;
      const rad = Math.sqrt(rng()) * 22;
      const rx = Math.cos(ang) * rad;
      const ry = Math.sin(ang) * rad * 0.52 + 1.5;
      const w = 1.5 + rng() * 3.0;
      const h = 1.1 + rng() * 2.0;
      ctx.fillStyle = rubbleCols[Math.floor(rng() * rubbleCols.length)];
      ctx.fillRect(rx - w * 0.5, ry - h * 0.5, w, h);
      if (rng() > 0.55) {
        ctx.fillStyle = isFlir ? 'rgba(110, 122, 136, 0.25)' : 'rgba(225, 218, 205, 0.28)';
        ctx.fillRect(rx - w * 0.5, ry - h * 0.5, w, 0.55);
      }
    }
    ctx.restore();

    paintSeamlessEdgeFeathers(ctx, rng, weather, 'rubble');

    // 2. Stepped 2.5D collapsed concrete slabs & jagged broken walls ("ступенчатые обломки плит")
    drawSoftShadow(ctx, 2, 3.5, 19, 8.5, 0.48);

    const wallL = isFlir ? '#424c58' : frost ? '#848c94' : variant % 2 === 0 ? '#7d776c' : '#855847';
    const wallR = isFlir ? '#2c333c' : frost ? '#666e76' : variant % 2 === 0 ? '#57534b' : '#5e3d31';
    const slabTop = isFlir ? '#525d6b' : frost ? '#99a1a9' : '#8c867a';

    // Stepped fallen floor slabs leaning at an angle
    drawIsoBox(ctx, -4, 4.5, 11, 7, 3.4, {
      top: slabTop, left: wallL, right: wallR, outline: '#1a1816', outlineWidth: 0.85
    });
    drawIsoBox(ctx, 5, 2.5, 7, 10, 4.6, {
      top: slabTop, left: wallL, right: wallR, outline: '#1a1816', outlineWidth: 0.85
    });

    // Jagged standing back-left concrete wall corner with hollow blown-out window
    ctx.fillStyle = wallL;
    ctx.beginPath();
    ctx.moveTo(-16, 1.5);
    ctx.lineTo(-16, -12 - (variant % 2) * 3);
    ctx.lineTo(-10.5, -16 - (variant % 2) * 2);
    ctx.lineTo(-6, -10.5);
    ctx.lineTo(-1.5, -13.5);
    ctx.lineTo(1.5, -6.5);
    ctx.lineTo(1.5, 1);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#1d1b18';
    ctx.lineWidth = 0.9;
    ctx.stroke();

    // Exposed brick & hollow window socket
    if (!isFlir) {
      ctx.fillStyle = '#924b37';
      ctx.fillRect(-14.5, -10, 4.2, 5.2);
    }
    ctx.fillStyle = '#141211';
    ctx.fillRect(-10, -8.5, 4.2, 4.8);

    // Jagged back-right wall wing
    ctx.fillStyle = wallR;
    ctx.beginPath();
    ctx.moveTo(4, 0.5);
    ctx.lineTo(4, -12.5);
    ctx.lineTo(9.5, -15.5 + (variant % 3));
    ctx.lineTo(13.5, -8.5);
    ctx.lineTo(16.5, -9.5);
    ctx.lineTo(16.5, 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Exposed twisted rusty steel rebar rods ("торчащая арматура")
    ctx.strokeStyle = isFlir ? '#687686' : '#9c522c';
    ctx.lineWidth = 0.95;
    ctx.beginPath();
    ctx.moveTo(-11, -15); ctx.lineTo(-14.2, -21);
    ctx.moveTo(-9.2, -13.5); ctx.lineTo(-7.5, -19.5);
    ctx.moveTo(-2, -13); ctx.lineTo(1.2, -18.5);
    ctx.moveTo(9.5, -14.5); ctx.lineTo(13.2, -20);
    ctx.moveTo(11.5, -11); ctx.lineTo(15.5, -15);
    ctx.moveTo(-5, -1); ctx.lineTo(-9.5, -4.5);
    ctx.stroke();
  });
}

function bakeGroundForestBase(weather, variant) {
  const rng = makeRng(8423 + variant * 733 + weather.charCodeAt(0) * 59);
  const isFlir = weather === 'flir';
  return createSprite(76, 46, 38, 23, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    paintHdSoilBase(ctx, weather, rng, { darker: true });

    // Muddy shell-torn woodland floor & pine-needle carpet
    ctx.fillStyle = isFlir
      ? 'rgba(12, 15, 19, 0.48)'
      : weather === 'winter_frost'
        ? 'rgba(42, 52, 60, 0.36)'
        : 'rgba(22, 20, 15, 0.48)';
    ctx.beginPath();
    ctx.ellipse(0, 1, 22, 10.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Fallen dead branches & dry brown leaf litter
    if (!isFlir && weather !== 'winter_frost') {
      for (let i = 0; i < 18; i++) {
        ctx.fillStyle = i % 3 === 0 ? 'rgba(138, 80, 38, 0.55)' : 'rgba(78, 60, 38, 0.55)';
        ctx.fillRect((rng() - 0.5) * 42, (rng() - 0.5) * 19, 2.2, 1.0);
      }
    }
    ctx.restore();
    paintSeamlessEdgeFeathers(ctx, rng, weather, 'soil');
  });
}

/**
 * Scorched ash-blackened forest floor after artillery / MLRS strikes ("выжженная земля").
 */
function bakeGroundForestScorchedBase(weather) {
  const rng = makeRng(8497 + weather.charCodeAt(0) * 61);
  const isFlir = weather === 'flir';
  return createSprite(76, 46, 38, 23, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    paintHdSoilBase(ctx, weather, rng, { darker: true });

    // Heavy black soot & grey ash scorch blanket
    ctx.fillStyle = isFlir ? 'rgba(14, 18, 24, 0.72)' : 'rgba(14, 12, 10, 0.74)';
    ctx.beginPath(); ctx.ellipse(0, 0, 26, 12.5, 0, 0, Math.PI * 2); ctx.fill();
    for (let i = 0; i < 20; i++) {
      ctx.fillStyle = isFlir
        ? 'rgba(72, 84, 96, 0.28)'
        : i % 5 === 0 ? 'rgba(180, 82, 28, 0.42)' : 'rgba(128, 124, 118, 0.24)';
      ctx.fillRect((rng() - 0.5) * 44, (rng() - 0.5) * 18, 2.2, 1.2);
    }
    ctx.restore();
    paintSeamlessEdgeFeathers(ctx, rng, weather, 'soil');
  });
}

function bakeGroundUrbanBase(weather, variant) {
  const rng = makeRng(9127 + variant * 601 + weather.charCodeAt(0) * 43);
  const isFlir = weather === 'flir';
  return createSprite(76, 46, 38, 23, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    paintHdSoilBase(ctx, weather, rng, { urbanDust: true });

    // Cracked concrete courtyard tiles & brick dust
    ctx.strokeStyle = isFlir ? 'rgba(10, 13, 16, 0.42)' : 'rgba(20, 22, 26, 0.36)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-18, -9); ctx.lineTo(18, 9);
    ctx.moveTo(18, -9); ctx.lineTo(-18, 9);
    ctx.stroke();

    for (let i = 0; i < 20; i++) {
      ctx.fillStyle = isFlir
        ? 'rgba(54, 62, 72, 0.28)'
        : rng() > 0.5 ? 'rgba(136, 130, 118, 0.28)' : 'rgba(142, 72, 50, 0.26)';
      ctx.fillRect((rng() - 0.5) * 44, (rng() - 0.5) * 20, 2.0, 1.2);
    }
    ctx.restore();
    paintSeamlessEdgeFeathers(ctx, rng, weather, 'rubble');
  });
}

/**
 * Minefield tiles (3 deterministic visible variants with TM-62 mines, red-white wooden warning stakes,
 * hazard tape cord & triangular warning signboards — "таблички и вешки минных полей").
 */
function bakeGroundMinefield(weather, visible, variant = 0) {
  const rng = makeRng(9931 + (visible ? 17 + variant * 613 : 3));
  const isFlir = weather === 'flir';
  return createSprite(76, 52, 38, 28, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.65, HH + 0.4);
    paintHdSoilBase(ctx, weather, rng, { darker: variant === 1 });

    if (visible) {
      const mines = variant === 1
        ? [[-10, -1.5], [8, 2.2], [-2, 5.2], [4, -4.5]]
        : variant === 2
          ? [[-7, 3.2], [9, -1.8], [-3, -4.8], [3, 4.2]]
          : [[-9, 1.5], [7, -2.5], [1, 4.8], [-2, -4.5]];
      for (const [mx, my] of mines) {
        // Disturbed soil ring around buried anti-tank mine
        ctx.fillStyle = isFlir ? 'rgba(12, 16, 20, 0.5)' : 'rgba(28, 21, 13, 0.56)';
        ctx.beginPath();
        ctx.ellipse(mx, my + 0.3, 4.4, 2.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = isFlir ? '#626f7d' : '#3a4531';
        ctx.beginPath();
        ctx.ellipse(mx, my, 3.0, 1.55, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = isFlir ? '#dce8f5' : '#ef4444';
        ctx.beginPath();
        ctx.arc(mx, my - 0.2, 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();
    paintSeamlessEdgeFeathers(ctx, rng, weather, 'soil');

    if (visible) {
      // Red-white wooden warning stakes ("вешки минных полей") + tensioned hazard tape
      const stakes = variant === 1
        ? [[-13, -3], [11, 2.5]]
        : variant === 2
          ? [[-11, 3.5], [12, -3.2]]
          : [[-12, -1], [12, 1.5]];
      // Tensioned hazard tape between stakes
      ctx.strokeStyle = isFlir ? 'rgba(180, 196, 212, 0.55)' : 'rgba(239, 68, 68, 0.72)';
      ctx.lineWidth = 0.85;
      ctx.setLineDash([2.2, 1.8]);
      ctx.beginPath();
      ctx.moveTo(stakes[0][0], stakes[0][1] - 6.5);
      ctx.quadraticCurveTo(0, (stakes[0][1] + stakes[1][1]) * 0.5 - 4.0, stakes[1][0], stakes[1][1] - 6.5);
      ctx.stroke();
      ctx.setLineDash([]);

      for (const [sx, sy] of stakes) {
        ctx.strokeStyle = isFlir ? '#9aa8b8' : '#785a38';
        ctx.lineWidth = 1.25;
        ctx.beginPath(); ctx.moveTo(sx, sy + 0.5); ctx.lineTo(sx, sy - 8.5); ctx.stroke();
        // Red & white striped tip
        ctx.fillStyle = isFlir ? '#ffffff' : '#f8fafc';
        ctx.fillRect(sx - 0.9, sy - 9.2, 1.8, 2.2);
        ctx.fillStyle = isFlir ? '#64748b' : '#dc2626';
        ctx.fillRect(sx - 0.9, sy - 7.0, 1.8, 2.0);
      }

      // Triangular minefield hazard signboard ("табличка «МИНЫ»")
      const signX = variant === 1 ? -1.5 : variant === 2 ? 2.0 : 0;
      const signY = variant === 1 ? -1.5 : -1.0;
      ctx.strokeStyle = isFlir ? '#9aa6b2' : '#574632';
      ctx.lineWidth = 1.15;
      ctx.beginPath(); ctx.moveTo(signX, signY + 1); ctx.lineTo(signX, signY - 8.5); ctx.stroke();
      ctx.fillStyle = isFlir ? '#dce8f5' : '#f59e0b';
      ctx.beginPath();
      ctx.moveTo(signX, signY - 13.0);
      ctx.lineTo(signX + 4.8, signY - 6.0);
      ctx.lineTo(signX - 4.8, signY - 6.0);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = isFlir ? '#14181e' : '#b91c1c';
      ctx.lineWidth = 0.9;
      ctx.stroke();
      // Tiny skull/exclamation mark inside warning triangle
      ctx.fillStyle = '#18181b';
      ctx.fillRect(signX - 0.55, signY - 10.6, 1.1, 2.4);
      ctx.fillRect(signX - 0.55, signY - 7.6, 1.1, 1.0);
    }
  });
}

function bakeCoverForeground(weather, kind) {
  const isFlir = weather === 'flir';
  const frost = weather === 'winter_frost';
  return createSprite(46, 26, 23, 9, (ctx) => {
    if (kind === 'trench') {
      ctx.fillStyle = isFlir ? '#2e353f' : frost ? '#687178' : '#614b30';
      ctx.beginPath();
      ctx.moveTo(-17, 7.6); ctx.lineTo(-10, 2.3); ctx.lineTo(0, 4.1);
      ctx.lineTo(10, 2.3); ctx.lineTo(17, 7.6); ctx.lineTo(11, 11.2); ctx.lineTo(-11, 11.2);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#181410';
      ctx.lineWidth = 0.85;
      ctx.stroke();

      const bags = [
        [-10.5, 4.0], [-5.2, 2.9], [0, 3.5], [5.2, 2.9], [10.5, 4.0],
        [-7.6, 6.4], [-2.4, 6.6], [2.6, 6.6], [7.8, 6.4]
      ];
      for (const [bx, by] of bags) {
        ctx.fillStyle = isFlir ? '#48525e' : frost ? '#aab3b9' : '#aa966a';
        ctx.beginPath(); ctx.ellipse(bx, by, 3.2, 1.75, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#262016';
        ctx.lineWidth = 0.65;
        ctx.stroke();
      }
    } else if (kind === 'crater') {
      ctx.fillStyle = isFlir ? '#2b323b' : frost ? '#5b6168' : '#55412c';
      ctx.beginPath();
      ctx.moveTo(-15.5, 6.8); ctx.lineTo(-10, 3.0); ctx.lineTo(-4, 4.6);
      ctx.lineTo(2, 2.6); ctx.lineTo(9, 4.3); ctx.lineTo(15.5, 7.0);
      ctx.lineTo(10, 10.6); ctx.lineTo(-10, 10.6);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#18130d';
      ctx.lineWidth = 0.85;
      ctx.stroke();
    } else if (kind === 'ruins') {
      ctx.fillStyle = isFlir ? '#3c4550' : frost ? '#7e868e' : '#6e665b';
      ctx.beginPath();
      ctx.moveTo(-15.5, 9.8); ctx.lineTo(-15.5, 1.5); ctx.lineTo(-9, 0.2);
      ctx.lineTo(-4, 3.6); ctx.lineTo(3, 3.2); ctx.lineTo(8, 0.1);
      ctx.lineTo(15, 2.0); ctx.lineTo(15, 9.8);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#1a1714';
      ctx.lineWidth = 0.85;
      ctx.stroke();
      if (!isFlir) {
        ctx.fillStyle = '#924f3b';
        ctx.fillRect(-13, 3.4, 4.8, 2.6);
        ctx.fillRect(8.5, 3.0, 4.2, 2.6);
      }
      ctx.strokeStyle = isFlir ? '#64707d' : '#9a5430';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(-9, 0.2); ctx.lineTo(-11.2, -3.4);
      ctx.moveTo(8, 0.1); ctx.lineTo(10.8, -3.0);
      ctx.stroke();
    }
  });
}

// ═══════════════════════════════════════════════════════════════════════
// ELEVATED 2.5D STRUCTURES — Bakhmut Showcase Architecture & Shattered Forests
// ═══════════════════════════════════════════════════════════════════════

/**
 * 4 Unique Urban Building Archetypes (100×110 logical = 200×220 px @ 2x):
 *   0: Soviet 9-story panel high-rise with collapsed upper corner & soot
 *   1: Old red-brick 5-story apartment with balconies, pitched roof & facade breach
 *   2: Corner stucco Stalinka/Khrushchevka with peeling plaster & rooftop OP
 *   3: War-scarred mid-rise panel block with exposed upper slab & heavy blast soot
 */
function bakeBuilding(weather, variant, damaged) {
  const rng = makeRng(11003 + variant * 2999 + (damaged ? 777 : 0));
  const isFlir = weather === 'flir';
  const frost = weather === 'winter_frost';

  return createSprite(100, 112, 50, 86, (ctx) => {
    const arch = variant % 4;
    const isBrick = arch === 1;
    const isTallPanel = arch === 0;

    const lenSW = isTallPanel ? 22 : isBrick ? 21 : 23;
    const lenSE = isTallPanel ? 20 : isBrick ? 19 : 20;
    const floors = isTallPanel ? 5 : isBrick ? 3 : arch === 2 ? 4 : 4;
    const floorH = isTallPanel ? 7.6 : isBrick ? 9.0 : 8.2;
    const bh = floors * floorH + 3.5;
    const ox = 0;
    const oy = 12;

    // 1. Soft rubble/dust skirt around building footprint ("плавные переходы")
    ctx.fillStyle = isFlir ? 'rgba(20, 24, 30, 0.5)' : 'rgba(92, 86, 76, 0.34)';
    ctx.beginPath();
    ctx.ellipse(ox, oy - 3, 28, 13.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // 2. Deep ground cast shadow stretching SE
    ctx.fillStyle = 'rgba(5, 7, 11, 0.45)';
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + lenSE, oy - lenSE * 0.5);
    ctx.lineTo(ox + lenSE + 18, oy - lenSE * 0.5 + 4);
    ctx.lineTo(ox + 16, oy + 8);
    ctx.lineTo(ox - lenSW + 5, oy - lenSW * 0.5 + 6);
    ctx.closePath();
    ctx.fill();

    // Archetype material palettes (cold slate in FLIR)
    let pal;
    if (isFlir) {
      pal = {
        top: '#323a44',
        left: '#3f4854',
        right: '#272e36',
        edge: 'rgba(115, 128, 142, 0.38)'
      };
    } else if (isBrick) {
      pal = {
        top: frost ? '#a8b7c4' : '#4a4340',
        left: damaged ? '#7a4d3f' : '#8e5543',
        right: damaged ? '#52342b' : '#613a2e',
        edge: 'rgba(230, 198, 178, 0.35)'
      };
    } else if (arch === 2) {
      pal = {
        top: frost ? '#bccad6' : '#4e5257',
        left: damaged ? '#726a5e' : '#8a8171',
        right: damaged ? '#4c473f' : '#5e584d',
        edge: 'rgba(238, 228, 206, 0.36)'
      };
    } else {
      pal = {
        top: frost ? '#bccad6' : '#50545a',
        left: damaged ? '#65676b' : '#7b7f83',
        right: damaged ? '#424448' : '#52565b',
        edge: 'rgba(228, 232, 236, 0.36)'
      };
    }

    const box = drawIsoBox(ctx, ox, oy, lenSW, lenSE, bh, {
      top: pal.top,
      left: pal.left,
      right: pal.right,
      edgeLight: pal.edge,
      outline: '#121519',
      outlineWidth: 1.05
    });

    // 3. Facade architectural texture (concrete panel joints OR brickwork + stone cornice)
    if (isBrick && !isFlir) {
      // Limestone floor belt courses & brick mortar texture
      ctx.strokeStyle = 'rgba(205, 194, 174, 0.32)';
      ctx.lineWidth = 1.0;
      for (let f = 1; f < floors; f++) {
        const fy = oy - f * floorH;
        ctx.beginPath();
        ctx.moveTo(ox, fy); ctx.lineTo(ox - lenSW, fy - lenSW * 0.5);
        ctx.moveTo(ox, fy); ctx.lineTo(ox + lenSE, fy - lenSE * 0.5);
        ctx.stroke();
      }
      // Subtle chipped plaster brick flecks
      for (let i = 0; i < 16; i++) {
        const isL = i % 2 === 0;
        const u = 0.1 + rng() * 0.8;
        const hOff = 2 + rng() * (bh - 5);
        const fx = isL ? ox - lenSW * u : ox + lenSE * u;
        const fy = oy - (isL ? lenSW : lenSE) * 0.5 * u - hOff;
        ctx.fillStyle = rng() > 0.5 ? 'rgba(42, 22, 16, 0.28)' : 'rgba(182, 118, 92, 0.25)';
        ctx.fillRect(fx, fy, 2.2, 1.2);
      }
    } else {
      // Soviet panel grid seams + rainwater grime streaks
      ctx.strokeStyle = 'rgba(18, 21, 26, 0.32)';
      ctx.lineWidth = 0.65;
      for (let f = 1; f < floors; f++) {
        const fy = oy - f * floorH;
        ctx.beginPath();
        ctx.moveTo(ox, fy); ctx.lineTo(ox - lenSW, fy - lenSW * 0.5);
        ctx.moveTo(ox, fy); ctx.lineTo(ox + lenSE, fy - lenSE * 0.5);
        ctx.stroke();
      }
      for (let col = 1; col <= 2; col++) {
        const u = col / 3;
        ctx.beginPath();
        ctx.moveTo(ox - lenSW * u, oy - lenSW * 0.5 * u);
        ctx.lineTo(ox - lenSW * u, oy - lenSW * 0.5 * u - bh);
        ctx.moveTo(ox + lenSE * u, oy - lenSE * 0.5 * u);
        ctx.lineTo(ox + lenSE * u, oy - lenSE * 0.5 * u - bh);
        ctx.stroke();
      }
    }

    // 4. Hollow dark blown-out windows ("пустые глазницы окон"), fire soot & 2.5D balconies ("балконы")
    const drawFacade = (isLeft) => {
      const cols = 3;
      const span = isLeft ? lenSW : lenSE;
      const dirX = isLeft ? -1 : 1;
      for (let f = 0; f < floors; f++) {
        for (let c = 0; c < cols; c++) {
          const u1 = (c + 0.17) / cols;
          const u2 = (c + 0.81) / cols;
          const baseH = f * floorH + 1.8;
          const winH = floorH * 0.56;

          const x1 = ox + dirX * span * u1;
          const y1 = oy - span * 0.5 * u1 - baseH;
          const x2 = ox + dirX * span * u2;
          const y2 = oy - span * 0.5 * u2 - baseH;

          // Hollow blown-out dark window opening
          ctx.fillStyle = '#111418';
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.lineTo(x2, y2 - winH);
          ctx.lineTo(x1, y1 - winH);
          ctx.closePath();
          ctx.fill();

          // Pale lintel / sill edge
          ctx.strokeStyle = isFlir
            ? 'rgba(105, 118, 130, 0.3)'
            : isLeft ? 'rgba(218, 214, 204, 0.42)' : 'rgba(130, 134, 140, 0.3)';
          ctx.lineWidth = 0.65;
          ctx.beginPath();
          ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
          ctx.stroke();

          // Black soot tongue licking up above burned apartments ("копоть над пустыми окнами")
          if (damaged || isTallPanel || rng() > 0.66) {
            ctx.fillStyle = isFlir ? 'rgba(14, 17, 22, 0.45)' : 'rgba(14, 12, 11, 0.52)';
            ctx.beginPath();
            ctx.ellipse((x1 + x2) * 0.5, (y1 + y2) * 0.5 - winH - 1.2, 2.4, 2.8, 0, 0, Math.PI * 2);
            ctx.fill();
          }

          // Protruding 2.5D Concrete / Iron Balconies
          const hasBalcony =
            f >= 1 &&
            ((isLeft && c === 1) || (!isLeft && c === 0 && arch !== 3) || (isBrick && isLeft && c === 2));
          if (hasBalcony) {
            const outX = isLeft ? -2.4 : 2.4;
            const outY = 1.2;
            ctx.fillStyle = 'rgba(10, 12, 16, 0.56)';
            ctx.beginPath();
            ctx.moveTo(x1, y1 + 0.5); ctx.lineTo(x2, y2 + 0.5);
            ctx.lineTo(x2 + outX, y2 + outY + 1.9); ctx.lineTo(x1 + outX, y1 + outY + 1.9);
            ctx.closePath();
            ctx.fill();

            ctx.fillStyle = isFlir
              ? '#4b5562'
              : isBrick
                ? (isLeft ? '#4e4844' : '#34302e')
                : (isLeft ? '#919089' : '#63666a');
            ctx.beginPath();
            ctx.moveTo(x1 + outX, y1 + outY); ctx.lineTo(x2 + outX, y2 + outY);
            ctx.lineTo(x2 + outX, y2 + outY - 2.8); ctx.lineTo(x1 + outX, y1 + outY - 2.8);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = 'rgba(16, 18, 22, 0.72)';
            ctx.lineWidth = 0.55;
            ctx.stroke();
          }
        }
      }
    };
    drawFacade(true);
    drawFacade(false);

    // 5. Roof architecture (pitched slate roof on brick 5-story OR panel roof with penthouse/antennas)
    const roofTop = [box.pT[0], box.pT[1] - bh];
    const roofL = [box.pL[0], box.pL[1] - bh];
    const roofR = [box.pR[0], box.pR[1] - bh];
    const roofB = [box.pB[0], box.pB[1] - bh];

    if (isBrick) {
      // Pitched slate/metal gable roof + brick chimney
      const ridge1 = [(roofL[0] + roofB[0]) * 0.5, (roofL[1] + roofB[1]) * 0.5 - 5.2];
      const ridge2 = [(roofTop[0] + roofR[0]) * 0.5, (roofTop[1] + roofR[1]) * 0.5 - 5.2];
      ctx.fillStyle = isFlir ? '#3c4550' : frost ? '#b9c9d6' : '#585c62';
      ctx.beginPath();
      ctx.moveTo(roofL[0], roofL[1]); ctx.lineTo(roofTop[0], roofTop[1]);
      ctx.lineTo(ridge2[0], ridge2[1]); ctx.lineTo(ridge1[0], ridge1[1]);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = isFlir ? '#282f38' : frost ? '#8ea0ae' : '#3c4047';
      ctx.beginPath();
      ctx.moveTo(roofB[0], roofB[1]); ctx.lineTo(roofR[0], roofR[1]);
      ctx.lineTo(ridge2[0], ridge2[1]); ctx.lineTo(ridge1[0], ridge1[1]);
      ctx.closePath();
      ctx.fill();
      // Brick chimney
      drawIsoBox(ctx, ridge2[0] - 4, ridge2[1] + 2, 2.5, 2.5, 5.2, {
        top: isFlir ? '#48525e' : '#7b4c3d',
        left: isFlir ? '#3b444f' : '#8e5543',
        right: isFlir ? '#252b32' : '#59362b',
        outline: '#141618',
        outlineWidth: 0.7
      });
    } else {
      // Flat Soviet tar-paper roof with recessed inner deck, elevator box, sandbags & comms mast
      ctx.fillStyle = isFlir ? '#222830' : frost ? '#c2d2de' : '#35393f';
      ctx.beginPath();
      ctx.moveTo(roofB[0], roofB[1] - 1.5);
      ctx.lineTo(roofL[0] + 2.5, roofL[1]);
      ctx.lineTo(roofTop[0], roofTop[1] + 1.5);
      ctx.lineTo(roofR[0] - 2.5, roofR[1]);
      ctx.closePath();
      ctx.fill();

      const midX = (roofB[0] + roofTop[0]) * 0.5 - 2;
      const midY = (roofB[1] + roofTop[1]) * 0.5 + 1.2;
      drawIsoBox(ctx, midX, midY, 5.8, 5.2, 4.8, {
        top: isFlir ? '#3f4954' : frost ? '#c4d2de' : '#63676d',
        left: isFlir ? '#343c46' : '#727579',
        right: isFlir ? '#232930' : '#4a4d52',
        outline: '#13161a',
        outlineWidth: 0.8
      });

      // Rooftop sandbag firing parapet
      for (let sb = -2; sb <= 2; sb++) {
        const sx = roofB[0] + sb * 3.1;
        const sy = roofB[1] - 1.2 - Math.abs(sb) * 1.4;
        ctx.fillStyle = isFlir ? '#4c5662' : frost ? '#a6b0b8' : '#9c8a62';
        ctx.beginPath(); ctx.ellipse(sx, sy, 2.2, 1.15, 0, 0, Math.PI * 2); ctx.fill();
      }
      // Bent TV / military mast
      ctx.strokeStyle = isFlir ? '#768494' : '#aeb9c4';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(roofR[0] - 6, roofR[1] - 1); ctx.lineTo(roofR[0] - 5, roofR[1] - 12);
      ctx.moveTo(roofR[0] - 8.5, roofR[1] - 9); ctx.lineTo(roofR[0] - 2, roofR[1] - 9.5);
      ctx.stroke();
    }

    // 6. Signature Bakhmut battle scars: collapsed upper corner on 9-story / breach in 5-story / heavy damage
    if (damaged || isTallPanel || isBrick) {
      if (isTallPanel || damaged) {
        // Collapsed upper corner + torn roof slab + dangling rebar ("обрушенный угол и рваная крыша")
        const bx = roofR[0] - 5;
        const by = roofR[1] + 2;
        ctx.fillStyle = '#151211';
        ctx.beginPath();
        ctx.moveTo(bx - 7, by - 4);
        ctx.lineTo(bx + 6, by - 2);
        ctx.lineTo(bx + 6, by + 12);
        ctx.lineTo(bx - 3, by + 9);
        ctx.lineTo(bx - 6, by + 2);
        ctx.closePath();
        ctx.fill();
        // Exposed broken interior floor slab + dangling rebar
        ctx.fillStyle = isFlir ? '#45505c' : '#7d776d';
        ctx.fillRect(bx - 5, by + 4, 8, 2.0);
        ctx.strokeStyle = isFlir ? '#6c7a8a' : '#9a522c';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(bx - 4, by - 1); ctx.lineTo(bx - 8, by - 7);
        ctx.moveTo(bx + 2, by + 1); ctx.lineTo(bx + 7, by - 4);
        ctx.moveTo(bx, by + 5); ctx.lineTo(bx + 4, by + 10);
        ctx.stroke();
      }
      if (isBrick) {
        // Gaping artillery shell hole mid-facade ("пролом в стене") + scattered bricks at foot
        const hx = ox - lenSW * 0.45;
        const hy = oy - lenSW * 0.22 - floorH * 1.4;
        ctx.fillStyle = '#13100f';
        ctx.beginPath();
        ctx.moveTo(hx - 4.5, hy - 3); ctx.lineTo(hx + 3.5, hy - 4.5);
        ctx.lineTo(hx + 5.2, hy + 2.5); ctx.lineTo(hx - 2.5, hy + 4.2);
        ctx.closePath();
        ctx.fill();
        if (!isFlir) {
          ctx.fillStyle = '#9c523c';
          for (let k = 0; k < 8; k++) {
            ctx.fillRect(ox - lenSW * 0.5 + (rng() - 0.5) * 14, oy - 1 + (rng() - 0.5) * 5, 2.2, 1.3);
          }
        }
      }
    }
  });
}

/**
 * 4 Unique Industrial Corrugated-Steel Hangars / Workshops ("промышленный цех с пробитым ржавым профлистом и фермами").
 */
function bakeWarehouseHangar(weather, variant) {
  const rng = makeRng(12041 + variant * 1933);
  const isFlir = weather === 'flir';
  const frost = weather === 'winter_frost';

  return createSprite(94, 86, 47, 64, (ctx) => {
    const lenSW = 24;
    const lenSE = 22;
    const bh = 14 + (variant % 2) * 3.5;
    const ox = 0;
    const oy = 11.5;

    // Gravel industrial apron & cast shadow
    ctx.fillStyle = isFlir ? 'rgba(18, 22, 28, 0.48)' : 'rgba(84, 78, 70, 0.3)';
    ctx.beginPath();
    ctx.ellipse(ox, oy - 2, 27, 13, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = 'rgba(5, 7, 11, 0.48)';
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + lenSE, oy - lenSE * 0.5);
    ctx.lineTo(ox + lenSE + 12, oy - lenSE * 0.5 + 3.5);
    ctx.lineTo(ox + 10, oy + 6);
    ctx.closePath();
    ctx.fill();

    const metalCols = isFlir
      ? [{ top: '#313942', left: '#3d4652', right: '#262d35' }]
      : [
          { top: frost ? '#9eb0be' : '#4a5562', left: '#53606e', right: '#323b45' },
          { top: frost ? '#9eb0be' : '#535852', left: '#5f655d', right: '#3b403a' },
          { top: frost ? '#9eb0be' : '#574e47', left: '#665b52', right: '#403832' },
          { top: frost ? '#9eb0be' : '#465258', left: '#505e64', right: '#2e383d' }
        ];
    const mc = metalCols[variant % metalCols.length];

    const box = drawIsoBox(ctx, ox, oy, lenSW, lenSE, bh, {
      top: mc.top,
      left: mc.left,
      right: mc.right,
      edgeLight: isFlir ? 'rgba(110, 124, 138, 0.35)' : 'rgba(210, 224, 236, 0.34)',
      outline: '#0e1216',
      outlineWidth: 1.05
    });

    // Corrugated sheet-metal vertical ribs ("профлист")
    for (let u = 0.1; u < 0.96; u += 0.11) {
      const lx = ox - lenSW * u;
      const ly = oy - lenSW * 0.5 * u;
      ctx.strokeStyle = 'rgba(12, 16, 20, 0.42)';
      ctx.lineWidth = 0.75;
      ctx.beginPath(); ctx.moveTo(lx, ly - 1); ctx.lineTo(lx, ly - bh + 1); ctx.stroke();

      const rx = ox + lenSE * u;
      const ry = oy - lenSE * 0.5 * u;
      ctx.strokeStyle = 'rgba(8, 11, 15, 0.48)';
      ctx.beginPath(); ctx.moveTo(rx, ry - 1); ctx.lineTo(rx, ry - bh + 1); ctx.stroke();
    }

    // Large rusted steel freight doors on SW wall
    const d1x = ox - lenSW * 0.24;
    const d1y = oy - lenSW * 0.12;
    const d2x = ox - lenSW * 0.74;
    const d2y = oy - lenSW * 0.37;
    ctx.fillStyle = isFlir ? '#1e232a' : '#2a3038';
    ctx.beginPath();
    ctx.moveTo(d1x, d1y); ctx.lineTo(d2x, d2y);
    ctx.lineTo(d2x, d2y - 10); ctx.lineTo(d1x, d1y - 10);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = isFlir ? '#4d5866' : '#854b2c';
    ctx.lineWidth = 0.9;
    ctx.stroke();

    // Pitched corrugated steel roof
    const rRidge1 = [(box.pL[0] + box.pB[0]) * 0.5, (box.pL[1] + box.pB[1]) * 0.5 - bh - 4.2];
    const rRidge2 = [(box.pT[0] + box.pR[0]) * 0.5, (box.pT[1] + box.pR[1]) * 0.5 - bh - 4.2];

    ctx.fillStyle = isFlir ? '#3d4652' : frost ? '#b7c7d4' : '#616d7a';
    ctx.beginPath();
    ctx.moveTo(box.pL[0], box.pL[1] - bh); ctx.lineTo(box.pT[0], box.pT[1] - bh);
    ctx.lineTo(rRidge2[0], rRidge2[1]); ctx.lineTo(rRidge1[0], rRidge1[1]);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = isFlir ? '#283038' : frost ? '#8ea0ae' : '#3c4550';
    ctx.beginPath();
    ctx.moveTo(box.pB[0], box.pB[1] - bh); ctx.lineTo(box.pR[0], box.pR[1] - bh);
    ctx.lineTo(rRidge2[0], rRidge2[1]); ctx.lineTo(rRidge1[0], rRidge1[1]);
    ctx.closePath();
    ctx.fill();

    // Torn roof shell breach exposing internal steel roof trusses ("пробитый ржавый профлист и фермы")
    const hx = (rRidge1[0] + rRidge2[0]) * 0.5 + (variant % 2 === 0 ? -3 : 4);
    const hy = (rRidge1[1] + rRidge2[1]) * 0.5 + 1.5;
    ctx.fillStyle = '#111418';
    ctx.beginPath();
    ctx.moveTo(hx - 7.5, hy - 1.5);
    ctx.lineTo(hx + 2, hy - 4.5);
    ctx.lineTo(hx + 8.5, hy + 0.5);
    ctx.lineTo(hx + 1, hy + 4.8);
    ctx.lineTo(hx - 6.5, hy + 2.5);
    ctx.closePath();
    ctx.fill();

    // Exposed steel roof trusses inside the dark breach
    ctx.strokeStyle = isFlir ? '#637180' : '#8f5a38';
    ctx.lineWidth = 1.0;
    ctx.beginPath();
    ctx.moveTo(hx - 6, hy + 1); ctx.lineTo(hx + 5, hy - 2.5);
    ctx.moveTo(hx - 3, hy + 3); ctx.lineTo(hx + 7, hy - 0.5);
    ctx.moveTo(hx - 3, hy - 2.5); ctx.lineTo(hx + 1, hy + 3.5);
    ctx.moveTo(hx + 2, hy - 3.5); ctx.lineTo(hx + 4, hy + 2.2);
    ctx.stroke();

    // Heavy rust patches on corrugated roof & walls ("ржавчина")
    if (!isFlir) {
      for (let r = 0; r < 7; r++) {
        ctx.fillStyle = 'rgba(138, 64, 30, 0.5)';
        ctx.beginPath();
        ctx.ellipse(
          (rng() - 0.5) * 24,
          -bh - 2 + (rng() - 0.5) * 8,
          2.4 + rng() * 2.8,
          1.2 + rng(),
          0.2,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
    }

    // Industrial exhaust stacks
    for (const u of [0.22, 0.78]) {
      const vx = rRidge1[0] + (rRidge2[0] - rRidge1[0]) * u;
      const vy = rRidge1[1] + (rRidge2[1] - rRidge1[1]) * u;
      ctx.fillStyle = isFlir ? '#4e5966' : '#76808a';
      ctx.fillRect(vx - 1.8, vy - 3.6, 3.6, 3.6);
      ctx.fillStyle = '#252a30';
      ctx.fillRect(vx - 2.3, vy - 4.4, 4.6, 1.1);
    }
  });
}

/**
 * 4 Iconic Donbas Industrial Zone / Avdiivka 2.5D Structures (96×92 logical = 192×184 px @ 2x):
 *   0: Rusted elevated industrial pipelines on concrete trestles ("ржавые трубопроводы")
 *   1: Twin horizontal factory fuel/chemical cisterns & catwalk ("заводские цистерны")
 *   2: Soviet precast diamond-pattern concrete perimeter fence ПО-2 + substation ("бетонные заборы")
 *   3: Dark terraced Donbas coal slag heap / terrikon ("тёмный угольный отвал / террикон")
 */
function bakeIndustrialFeature(weather, variant) {
  const rng = makeRng(12799 + variant * 2381 + weather.charCodeAt(0) * 47);
  const isFlir = weather === 'flir';
  const frost = weather === 'winter_frost';

  return createSprite(96, 92, 48, 68, (ctx) => {
    const kind = variant % 4;

    if (kind === 0) {
      // ── 0. Rusted Elevated Industrial Pipelines ("ржавые трубопроводы") ──
      drawSoftShadow(ctx, 2, 4.5, 25, 11, 0.44);
      // Concrete trestle H-supports standing along isometric diagonal
      const supports = [[-16, -7], [0, 1], [16, 9]];
      for (const [sx, sy] of supports) {
        drawIsoBox(ctx, sx, sy + 2.5, 3.2, 3.2, 13.5, {
          top: isFlir ? '#4a5562' : frost ? '#aebac4' : '#7f7d76',
          left: isFlir ? '#3c4652' : '#6c6a64',
          right: isFlir ? '#283038' : '#4a4945',
          outline: '#131619',
          outlineWidth: 0.8
        });
      }
      // Twin thick weathered oxidized industrial pipes running overhead
      for (const offY of [0, -4.6]) {
        ctx.strokeStyle = '#111418';
        ctx.lineWidth = 5.4;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.moveTo(-24, -19 + offY); ctx.lineTo(24, 5 + offY);
        ctx.stroke();

        ctx.strokeStyle = isFlir ? '#4d5866' : offY === 0 ? '#74513a' : '#58626b';
        ctx.lineWidth = 3.6;
        ctx.beginPath();
        ctx.moveTo(-24, -19 + offY); ctx.lineTo(24, 5 + offY);
        ctx.stroke();

        // Top sunlit pipe highlight ridge + flange collar rings
        ctx.strokeStyle = isFlir ? 'rgba(145, 160, 178, 0.55)' : 'rgba(218, 198, 178, 0.42)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(-23, -20.2 + offY); ctx.lineTo(23, 3.8 + offY);
        ctx.stroke();
      }
      // Overhead pipe expansion U-loop & rusted red valve wheel in center
      ctx.strokeStyle = isFlir ? '#5a6674' : '#855336';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-6, -14.5); ctx.lineTo(-6, -24); ctx.lineTo(6, -18); ctx.lineTo(6, -8.5);
      ctx.stroke();
      if (!isFlir) {
        ctx.strokeStyle = '#b91c1c';
        ctx.lineWidth = 1.1;
        ctx.beginPath(); ctx.arc(0, -21, 2.5, 0, Math.PI * 2); ctx.stroke();
      }
    } else if (kind === 1) {
      // ── 1. Twin Horizontal Factory Cisterns ("заводские цистерны") ──
      drawSoftShadow(ctx, 2, 7.5, 25, 11.5, 0.5);
      const drawCistern = (cx, cy, bodyCol, darkCol, hiCol) => {
        // Concrete cradle saddles
        for (const ox of [-7, 7]) {
          drawIsoBox(ctx, cx + ox, cy + ox * 0.5 + 4.5, 3.2, 3.4, 4.2, {
            top: isFlir ? '#424c58' : '#7a7872',
            left: isFlir ? '#343c46' : '#63615c',
            right: isFlir ? '#242a32' : '#42403c',
            outline: '#121518',
            outlineWidth: 0.75
          });
        }
        // 2.5D cylindrical steel tank body aligned along SE axis
        ctx.save();
        ctx.translate(cx, cy - 3.5);
        // Main shaded drum barrel
        ctx.fillStyle = darkCol;
        ctx.beginPath();
        ctx.moveTo(-12, -10.5); ctx.lineTo(12, 1.5);
        ctx.arc(12, 5.5, 4.4, -Math.PI * 0.5, Math.PI * 0.5);
        ctx.lineTo(-12, -2.5);
        ctx.arc(-12, -6.5, 4.4, Math.PI * 0.5, -Math.PI * 0.5);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#111418';
        ctx.lineWidth = 1.05;
        ctx.stroke();

        // Sunlit upper cylindrical curve
        ctx.fillStyle = bodyCol;
        ctx.beginPath();
        ctx.moveTo(-12, -10.5); ctx.lineTo(12, 1.5);
        ctx.lineTo(12, 5.0); ctx.lineTo(-12, -7.0);
        ctx.closePath();
        ctx.fill();

        // Specular ridge along top of tank
        ctx.strokeStyle = hiCol;
        ctx.lineWidth = 1.25;
        ctx.beginPath(); ctx.moveTo(-11, -9.2); ctx.lineTo(11, 1.8); ctx.stroke();

        // Steel tank seam bands + rust streaks + red hazard stripe
        for (const u of [-0.45, 0, 0.45]) {
          const rx = u * 20;
          const ry = u * 10 - 2;
          ctx.strokeStyle = 'rgba(14, 17, 20, 0.55)';
          ctx.lineWidth = 0.85;
          ctx.beginPath(); ctx.moveTo(rx, ry - 3.6); ctx.lineTo(rx, ry + 4.0); ctx.stroke();
        }
        if (!isFlir) {
          ctx.strokeStyle = 'rgba(185, 58, 36, 0.62)';
          ctx.lineWidth = 2.0;
          ctx.beginPath(); ctx.moveTo(2, -1.5); ctx.lineTo(2, 5.0); ctx.stroke();
        }
        // End cap dome
        ctx.fillStyle = darkCol;
        ctx.beginPath(); ctx.ellipse(12, 5.5, 3.6, 4.4, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#111418'; ctx.lineWidth = 0.9; ctx.stroke();
        ctx.restore();
      };

      const bodyA = isFlir ? '#4a5562' : frost ? '#9eb0bc' : '#7b8085';
      const darkA = isFlir ? '#2d353e' : frost ? '#70808c' : '#4d5156';
      const hiA = isFlir ? 'rgba(145, 160, 178, 0.5)' : 'rgba(225, 232, 238, 0.45)';
      drawCistern(-6, -4.5, bodyA, darkA, hiA);
      drawCistern(6, 4.0, isFlir ? '#444f5c' : '#6c5a4c', isFlir ? '#2a313a' : '#45382e', hiA);

      // Steel catwalk ladder connecting tanks
      ctx.strokeStyle = isFlir ? '#687686' : '#3a3f46';
      ctx.lineWidth = 1.0;
      ctx.beginPath();
      ctx.moveTo(-4, -14.5); ctx.lineTo(7, -6.5);
      ctx.moveTo(-1, -16); ctx.lineTo(10, -8);
      ctx.stroke();
    } else if (kind === 2) {
      // ── 2. Precast Soviet Concrete Fence ПО-2 + Factory Substation ("бетонные заборы") ──
      drawSoftShadow(ctx, 1, 5.5, 24, 10.5, 0.44);
      // Small brick/concrete electrical transformer kiosk behind fence
      drawIsoBox(ctx, -6, 1.5, 10, 9, 11.5, {
        top: isFlir ? '#3e4752' : frost ? '#aebcc7' : '#585c62',
        left: isFlir ? '#343c46' : '#6f6c65',
        right: isFlir ? '#222830' : '#4a4844',
        edgeLight: 'rgba(220, 224, 228, 0.3)',
        outline: '#121518',
        outlineWidth: 0.95
      });
      // High-voltage warning decal & roof ceramic insulators
      if (!isFlir) {
        ctx.fillStyle = '#eab308';
        ctx.fillRect(-13.5, -5.8, 3.2, 3.2);
      }
      ctx.strokeStyle = isFlir ? '#768494' : '#94a3b8';
      ctx.lineWidth = 1.0;
      for (const ox of [-9, -6, -3]) {
        ctx.beginPath(); ctx.moveTo(ox, -13); ctx.lineTo(ox, -17.5); ctx.stroke();
      }

      // Iconic Soviet PO-2 diamond-relief precast concrete wall panels ("забор ПО-2")
      const slabs = [[-14, 7.5], [-6, 11.5], [2, 15.5], [10, 11.5], [18, 7.5]];
      for (let i = 0; i < slabs.length - 1; i++) {
        const [x1, y1] = slabs[i];
        const [x2, y2] = slabs[i + 1];
        const isBreached = i === 1;
        const h = isBreached ? 5.2 : 9.8;
        ctx.fillStyle = isFlir ? '#424c58' : i < 2 ? '#83827a' : '#63625c';
        ctx.beginPath();
        ctx.moveTo(x1, y1); ctx.lineTo(x2, y2);
        ctx.lineTo(x2, y2 - h); ctx.lineTo(x1, y1 - h);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#191b1e';
        ctx.lineWidth = 0.85;
        ctx.stroke();

        // Embossed diamond-grid relief characteristic of Soviet PO-2 slabs
        if (!isBreached) {
          const mx = (x1 + x2) * 0.5;
          const my = (y1 + y2) * 0.5 - h * 0.5;
          ctx.strokeStyle = 'rgba(20, 22, 24, 0.45)';
          ctx.lineWidth = 0.65;
          ctx.beginPath();
          ctx.moveTo(mx - 2.6, my); ctx.lineTo(mx, my - 2.4);
          ctx.lineTo(mx + 2.6, my); ctx.lineTo(mx, my + 2.4);
          ctx.closePath();
          ctx.stroke();
        }
      }
    } else {
      // ── 3. Dark Coal Slag Heap / Terrikon ("тёмный угольный отвал / террикон") ──
      drawSoftShadow(ctx, 3, 7.5, 29, 13.5, 0.58);

      // Dark coal-scree basal apron
      ctx.fillStyle = isFlir ? 'rgba(18, 22, 28, 0.68)' : 'rgba(22, 22, 24, 0.68)';
      ctx.beginPath();
      ctx.ellipse(0, 5.5, 28, 12.8, 0, 0, Math.PI * 2);
      ctx.fill();

      // Sunlit NW coal slag slope face
      const gLeft = ctx.createLinearGradient(-24, -26, 2, 10);
      if (isFlir) {
        gLeft.addColorStop(0, '#3a434e');
        gLeft.addColorStop(0.5, '#2b323b');
        gLeft.addColorStop(1, '#1c2128');
      } else if (frost) {
        gLeft.addColorStop(0, '#9aa8b4');
        gLeft.addColorStop(0.45, '#596068');
        gLeft.addColorStop(1, '#313438');
      } else {
        gLeft.addColorStop(0, '#444549');
        gLeft.addColorStop(0.5, '#303134');
        gLeft.addColorStop(1, '#202124');
      }
      ctx.fillStyle = gLeft;
      ctx.beginPath();
      ctx.moveTo(-26, 4.5);
      ctx.lineTo(-14, -14);
      ctx.lineTo(-2, -31);
      ctx.lineTo(4, -28.5);
      ctx.lineTo(0, 12);
      ctx.closePath();
      ctx.fill();

      // Deep shadowed SE anthracite slope face
      const gRight = ctx.createLinearGradient(0, -30, 26, 8);
      if (isFlir) {
        gRight.addColorStop(0, '#262d36');
        gRight.addColorStop(1, '#13171d');
      } else if (frost) {
        gRight.addColorStop(0, '#6a747e');
        gRight.addColorStop(1, '#24272b');
      } else {
        gRight.addColorStop(0, '#292a2e');
        gRight.addColorStop(0.6, '#1a1b1e');
        gRight.addColorStop(1, '#121316');
      }
      ctx.fillStyle = gRight;
      ctx.beginPath();
      ctx.moveTo(-2, -31);
      ctx.lineTo(4, -28.5);
      ctx.lineTo(15, -13);
      ctx.lineTo(26, 4.5);
      ctx.lineTo(0, 12);
      ctx.closePath();
      ctx.fill();

      // Rain-eroded vertical gully rills & oxidized rust-red burnt-shale streaks ("красная обожжённая порода")
      for (let r = 0; r < 6; r++) {
        const u = (r - 2.5) * 6.5;
        ctx.strokeStyle = !isFlir && r % 2 === 0
          ? 'rgba(124, 62, 38, 0.42)'
          : 'rgba(8, 9, 11, 0.56)';
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.moveTo(-1 + u * 0.16, -26);
        ctx.quadraticCurveTo(u * 0.55, -8, u * 1.15, 6);
        ctx.stroke();
      }

      // Crisp pale ridge rim + dark base outline + scattered coal scree chunks
      ctx.strokeStyle = isFlir ? 'rgba(115, 130, 146, 0.42)' : frost ? 'rgba(225, 238, 248, 0.6)' : 'rgba(136, 140, 148, 0.34)';
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.moveTo(-24, 3.5); ctx.lineTo(-14, -14); ctx.lineTo(-2, -31); ctx.lineTo(4, -28.5);
      ctx.stroke();

      ctx.strokeStyle = '#0c0d0f';
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(-26, 4.5); ctx.lineTo(-14, -14); ctx.lineTo(-2, -31); ctx.lineTo(4, -28.5);
      ctx.lineTo(15, -13); ctx.lineTo(26, 4.5); ctx.lineTo(0, 12);
      ctx.closePath();
      ctx.stroke();

      for (let i = 0; i < 16; i++) {
        ctx.fillStyle = rng() > 0.5 ? 'rgba(58, 60, 66, 0.7)' : 'rgba(12, 13, 15, 0.8)';
        ctx.fillRect((rng() - 0.5) * 40, 4 + rng() * 7, 2.2, 1.3);
      }
    }
  });
}

/**
 * Grim Eastern-Front Autumn-Winter Shattered Shelterbelt ("суровая осенне-зимняя посадка"):
 * Blackened splintered trunks, toppled logs, sparse brown-olive winter needles & bare dead branches.
 * ZERO bright-green toy Christmas trees!
 */
function bakeForestCluster(weather, variant) {
  const rng = makeRng(13229 + variant * 1291 + weather.charCodeAt(0) * 31);
  const isFlir = weather === 'flir';
  const frost = weather === 'winter_frost';

  return createSprite(84, 82, 42, 60, (ctx) => {
    // 1. Fallen toppled shell-snapped tree trunk lying across forest floor ("поваленные деревья")
    drawSoftShadow(ctx, 2, 5.5, 19, 8.5, 0.36);
    ctx.strokeStyle = isFlir ? '#343c46' : '#3a2b1d';
    ctx.lineWidth = 3.0;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-16, 4);
    ctx.lineTo(11, -2.5);
    ctx.stroke();
    ctx.strokeStyle = isFlir ? '#4a5562' : '#5c4631';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-15, 3.2);
    ctx.lineTo(9, -3.1);
    ctx.stroke();

    // 2. Mix of blackened splintered trunks, bare crooked winter trees & sparse brown-pine conifers
    const items = [
      { x: -14, y: -4, h: 21, kind: variant === 0 ? 'bare' : 'pine' },
      { x: 12, y: -3, h: 19, kind: variant === 2 ? 'splinter' : 'bare' },
      { x: -2, y: -9, h: 25, kind: variant === 1 ? 'bare' : 'pine' },
      { x: 5, y: 2, h: 16, kind: 'splinter' },
      { x: -8, y: 3, h: 18, kind: 'bare' }
    ];

    for (const tr of items) {
      const px = tr.x + (rng() - 0.5) * 3.5;
      const py = tr.y + (rng() - 0.5) * 2.5;
      drawSoftShadow(ctx, px + 2.5, py + 6.5, 6.8, 2.8, 0.34);

      if (tr.kind === 'splinter') {
        // Artillery-shattered blackened tree stump ("почерневший расщеплённый ствол")
        ctx.fillStyle = isFlir ? '#2c333c' : '#29211a';
        ctx.beginPath();
        ctx.moveTo(px - 2.2, py + 6);
        ctx.lineTo(px - 1.8, py - tr.h * 0.55);
        ctx.lineTo(px - 0.6, py - tr.h * 0.72);
        ctx.lineTo(px + 0.5, py - tr.h * 0.5);
        ctx.lineTo(px + 1.8, py - tr.h * 0.64);
        ctx.lineTo(px + 2.2, py + 6);
        ctx.closePath();
        ctx.fill();
        // Exposed pale wood splinter tip
        ctx.strokeStyle = isFlir ? '#525d6b' : '#8a7352';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(px - 0.8, py - tr.h * 0.58);
        ctx.lineTo(px - 0.5, py - tr.h * 0.75);
        ctx.stroke();
      } else if (tr.kind === 'bare') {
        // Grim bare autumn-winter deciduous tree with crooked forked branches & sparse dry rust foliage
        ctx.strokeStyle = isFlir ? '#343d48' : '#30251c';
        ctx.lineWidth = 2.4;
        ctx.beginPath();
        ctx.moveTo(px, py + 6.5);
        ctx.lineTo(px - 0.8, py - tr.h * 0.55);
        ctx.stroke();

        // Crooked branches
        ctx.lineWidth = 1.25;
        const branches = [
          [-0.8, -tr.h * 0.45, -8.5, -tr.h * 0.82],
          [-0.5, -tr.h * 0.52, 7.5, -tr.h * 0.86],
          [-0.6, -tr.h * 0.35, -6.5, -tr.h * 0.58],
          [-0.4, -tr.h * 0.4, 6.2, -tr.h * 0.6],
          [-0.8, -tr.h * 0.55, -1.2, -tr.h]
        ];
        for (const [x1, y1, x2, y2] of branches) {
          ctx.beginPath();
          ctx.moveTo(px + x1, py + y1);
          ctx.lineTo(px + x2, py + y2);
          ctx.stroke();
        }

        // Sparse muted dry russet-ochre clinging winter leaves (or frost rime)
        const leafCols = isFlir
          ? ['rgba(58, 68, 78, 0.5)', 'rgba(42, 50, 58, 0.55)']
          : frost
            ? ['rgba(182, 198, 212, 0.55)', 'rgba(112, 122, 130, 0.45)']
            : ['rgba(104, 66, 36, 0.62)', 'rgba(84, 58, 34, 0.58)', 'rgba(124, 86, 44, 0.52)'];
        for (let k = 0; k < 6; k++) {
          ctx.fillStyle = leafCols[k % leafCols.length];
          ctx.beginPath();
          ctx.ellipse(
            px + (rng() - 0.5) * 14,
            py - tr.h * (0.52 + rng() * 0.45),
            2.8 + rng() * 2.4,
            1.8 + rng() * 1.6,
            (rng() - 0.5) * 0.8,
            0,
            Math.PI * 2
          );
          ctx.fill();
        }
      } else {
        // War-scorched sparse dark brown-olive pine ("редкая бурая хвоя") — organic ragged boughs, NOT smooth cones!
        ctx.fillStyle = isFlir ? '#2b323b' : '#35261a';
        ctx.fillRect(px - 1.3, py - tr.h * 0.78, 2.6, tr.h * 0.78 + 6.5);

        const boughY = [0.22, 0.42, 0.62, 0.8, 0.96];
        for (let b = 0; b < boughY.length; b++) {
          const by = py - tr.h * boughY[b];
          const span = (1 - b * 0.16) * 8.5;
          const darkCol = isFlir ? '#242b33' : '#2a2d21';
          const brownCol = isFlir ? '#38424e' : frost ? '#788894' : '#4a432d';
          const needleCol = isFlir ? '#495462' : frost ? '#b4c6d4' : '#5c4e33';

          // Irregular jagged clusters instead of triangle cones
          for (let c = -2; c <= 2; c++) {
            const cx = px + (c / 2) * span + (rng() - 0.5) * 2.2;
            const cy = by + Math.abs(c) * 0.8 + (rng() - 0.5) * 1.4;
            const rx = 2.6 + rng() * 2.0;
            const ry = 1.5 + rng() * 1.3;
            ctx.fillStyle = c < 0 ? needleCol : c === 0 ? brownCol : darkCol;
            ctx.beginPath();
            ctx.ellipse(cx, cy, rx, ry, (rng() - 0.5) * 0.5, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
    }
  });
}

/**
 * Artillery-blasted charred shelterbelt ("обугленные расщеплённые стволы после арты/РСЗО"):
 * Zero green/brown foliage — strictly blackened splintered trunks, toppled burnt logs & ash.
 */
function bakeForestScorched(weather, variant) {
  const rng = makeRng(13877 + variant * 997 + weather.charCodeAt(0) * 37);
  const isFlir = weather === 'flir';
  return createSprite(84, 82, 42, 60, (ctx) => {
    drawSoftShadow(ctx, 2, 5.5, 20, 8.8, 0.42);
    // Fallen charred tree trunks criss-crossing scorched earth
    ctx.strokeStyle = isFlir ? '#2c333c' : '#1b1613';
    ctx.lineWidth = 3.2;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-18, 4); ctx.lineTo(13, -3.5);
    ctx.moveTo(-8, -5); ctx.lineTo(16, 4.5);
    ctx.stroke();

    const stumps = [
      { x: -13, y: -3, h: 17 },
      { x: -2, y: -8, h: 22 },
      { x: 11, y: -2, h: 15 },
      { x: -6, y: 3, h: 13 },
      { x: 6, y: 2, h: 16 }
    ];
    for (const st of stumps) {
      const px = st.x + (rng() - 0.5) * 3;
      const py = st.y + (rng() - 0.5) * 2;
      // Jagged charred stump shaft
      ctx.fillStyle = isFlir ? '#343d48' : '#1a1512';
      ctx.beginPath();
      ctx.moveTo(px - 2.3, py + 6);
      ctx.lineTo(px - 1.8, py - st.h * 0.58);
      ctx.lineTo(px - 0.7, py - st.h * 0.85);
      ctx.lineTo(px + 0.4, py - st.h * 0.54);
      ctx.lineTo(px + 1.8, py - st.h * 0.72);
      ctx.lineTo(px + 2.3, py + 6);
      ctx.closePath();
      ctx.fill();
      // Jagged pale charred wood splinters & broken bare branch snags
      ctx.strokeStyle = isFlir ? '#647486' : '#6b5944';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(px - 0.8, py - st.h * 0.6); ctx.lineTo(px - 0.5, py - st.h * 0.92);
      ctx.moveTo(px + 0.8, py - st.h * 0.4); ctx.lineTo(px + 5.2, py - st.h * 0.62);
      ctx.stroke();
      if (!isFlir && rng() > 0.55) {
        // Smoldering ember fleck at base of scorched trunk
        ctx.fillStyle = 'rgba(234, 88, 12, 0.75)';
        ctx.fillRect(px - 1, py + 3.5, 2.0, 1.2);
      }
    }
  });
}

function bakeFieldBunker(weather) {
  const isFlir = weather === 'flir';
  const frost = weather === 'winter_frost';
  return createSprite(76, 62, 38, 40, (ctx) => {
    drawSoftShadow(ctx, 2, 6, 19, 9, 0.5);

    for (let i = -3; i <= 3; i++) {
      const bx = i * 4.5;
      const by = 5.5 - Math.abs(i) * 0.8;
      ctx.fillStyle = isFlir ? '#48525e' : frost ? '#aab3b9' : '#9c8a62';
      ctx.beginPath(); ctx.ellipse(bx, by, 3.2, 1.85, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = '#252016';
      ctx.lineWidth = 0.65;
      ctx.stroke();
    }

    drawIsoBox(ctx, 0, 6.5, 13.5, 13.5, 10.2, {
      top: isFlir ? '#3e4752' : frost ? '#bccad5' : '#787c7e',
      left: isFlir ? '#353e48' : '#6c7073',
      right: isFlir ? '#242a32' : '#484b4f',
      edgeLight: isFlir ? 'rgba(120, 134, 148, 0.38)' : 'rgba(235, 240, 245, 0.38)',
      outline: '#121518',
      outlineWidth: 1.0
    });

    ctx.fillStyle = '#0c0f12';
    ctx.beginPath();
    ctx.moveTo(-2, -1); ctx.lineTo(-10.5, -5.2); ctx.lineTo(-10.5, -2.4); ctx.lineTo(-2, 1.8);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(2, -1); ctx.lineTo(10.5, -5.2); ctx.lineTo(10.5, -2.4); ctx.lineTo(2, 1.8);
    ctx.closePath();
    ctx.fill();

    // Timber log roof blast layer + camo net
    ctx.strokeStyle = isFlir ? '#4c5662' : '#5d472e';
    ctx.lineWidth = 1.8;
    for (let l = -4.5; l <= 4.5; l += 2.2) {
      ctx.beginPath();
      ctx.moveTo(-8.5 + l, -10.8 + l * 0.5);
      ctx.lineTo(2.5 + l, -16 + l * 0.5);
      ctx.stroke();
    }
    ctx.fillStyle = isFlir ? 'rgba(66, 76, 88, 0.62)' : 'rgba(62, 76, 46, 0.64)';
    ctx.beginPath();
    ctx.ellipse(0, -11.5, 10.5, 4.8, 0, 0, Math.PI * 2);
    ctx.fill();
  });
}

function bakeSupplyHub(faction, isFlir = false) {
  const pal = getHdFactionPalette(faction, isFlir);
  return createSprite(76, 66, 38, 44, (ctx) => {
    drawSoftShadow(ctx, 2, 5.5, 20, 9.5, 0.48);

    ctx.fillStyle = isFlir ? '#2c333c' : '#4e4232';
    ctx.beginPath();
    ctx.moveTo(-16.5, 1); ctx.lineTo(0, -7.2); ctx.lineTo(16.5, 1); ctx.lineTo(0, 9.2);
    ctx.closePath();
    ctx.fill();

    drawIsoBox(ctx, -3, 3.8, 10.5, 9.5, 8.8, {
      top: pal.canvasTop,
      left: pal.canvasLeft,
      right: pal.canvasRight,
      edgeLight: pal.hullEdge,
      outline: pal.outline,
      outlineWidth: 1.0
    });
    ctx.fillStyle = pal.canvasTop;
    ctx.beginPath();
    ctx.moveTo(-13.5, -10); ctx.lineTo(-4, -15.8); ctx.lineTo(6.5, -10.5); ctx.lineTo(-3, -5);
    ctx.closePath();
    ctx.fill();

    drawIsoBox(ctx, 10.5, 4.2, 4.6, 4.2, 4.0, {
      top: isFlir ? '#707e8c' : '#8c7648',
      left: isFlir ? '#55616e' : '#73603a',
      right: isFlir ? '#39424d' : '#4f4126',
      outline: '#161410',
      outlineWidth: 0.85
    });
    drawIsoBox(ctx, 10.5, 0.2, 4.0, 3.6, 3.3, {
      top: isFlir ? '#8493a3' : '#7a8a52',
      left: isFlir ? '#647280' : '#606e3f',
      right: isFlir ? '#424c57' : '#424d2a',
      outline: '#161810',
      outlineWidth: 0.8
    });

    for (const [dx, dy, col] of [[-14.5, 1, isFlir ? '#9eb0c2' : '#924432'], [-10.8, 2.8, isFlir ? '#6d7c8c' : '#4a6845']]) {
      ctx.fillStyle = col;
      ctx.fillRect(dx - 2, dy - 6.2, 4.2, 6.2);
      ctx.strokeStyle = '#121518';
      ctx.lineWidth = 0.7;
      ctx.strokeRect(dx - 2, dy - 6.2, 4.2, 6.2);
    }

    ctx.strokeStyle = '#d0dbe4';
    ctx.lineWidth = 1.15;
    ctx.beginPath(); ctx.moveTo(-4, -15); ctx.lineTo(-4, -27); ctx.stroke();
    ctx.fillStyle = pal.iff;
    ctx.beginPath(); ctx.moveTo(-4, -27); ctx.lineTo(7, -24.2); ctx.lineTo(-4, -21.4); ctx.closePath();
    ctx.fill();
  });
}

// ═══════════════════════════════════════════════════════════════════════
// 2.5D HD ISOMETRIC UNIT SPRITES (80×80 logical = 160×160 px @ 2x)
// Larger, sharper silhouettes with crisp 1.1–1.4px dark outlines,
// dense under-hull AO shadows, and dedicated White-Hot FLIR thermal rendering!
// Anchor at (40, 48) -> local (0, 0) matches UnitGfx center, ground at y = +9.
// ═══════════════════════════════════════════════════════════════════════

function drawHdSoldier(ctx, x, y, pal, opts = {}) {
  const {
    scale = 1,
    kneeling = false,
    hasShield = false,
    hasDetector = false,
    hasGoggles = false,
    gogglesColor = '#38bdf8',
    hasController = false,
    rifleAngle = -0.32
  } = opts;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  // Dense individual AO boot shadow
  drawSoftShadow(ctx, 0.8, kneeling ? 4.4 : 6.8, 4.6, 2.1, 0.5);

  // Boots & trousers with crisp dark outline
  if (kneeling) {
    ctx.fillStyle = pal.isFlir ? '#8496a8' : '#1b1f22';
    ctx.fillRect(-3.8, 2.2, 6.6, 2.6);
    ctx.fillStyle = pal.uniformDark;
    ctx.fillRect(-2.8, 0.2, 5.2, 2.6);
  } else {
    ctx.fillStyle = pal.uniformDark;
    ctx.fillRect(-2.6, 1.2, 2.3, 4.6);
    ctx.fillRect(0.6, 1.2, 2.3, 4.6);
    ctx.fillStyle = pal.isFlir ? '#6d7e90' : '#16191c';
    ctx.fillRect(-2.8, 5.0, 2.6, 1.8);
    ctx.fillRect(0.5, 5.0, 2.7, 1.8);
  }

  // Torso + tactical rucksack + plate carrier ("бронежилет")
  const ty = kneeling ? -4.5 : -6.2;
  ctx.fillStyle = pal.uniformDark;
  ctx.fillRect(-4.5, ty + 0.5, 2.4, 5.5);

  ctx.fillStyle = pal.uniform;
  ctx.fillRect(-3.0, ty, 6.2, 7.6);
  ctx.strokeStyle = pal.outline;
  ctx.lineWidth = 0.9;
  ctx.strokeRect(-3.0, ty, 6.2, 7.6);

  // Plate carrier + MOLLE magazine pouches
  ctx.fillStyle = pal.vest;
  ctx.fillRect(-2.7, ty + 0.8, 5.6, 4.8);
  ctx.fillStyle = pal.isFlir ? 'rgba(255, 255, 255, 0.42)' : 'rgba(220, 226, 212, 0.24)';
  ctx.fillRect(-2.7, ty + 0.8, 2.4, 4.6);
  ctx.fillStyle = pal.isFlir ? '#a8bad0' : '#3a423b';
  ctx.fillRect(-2.2, ty + 3.5, 4.6, 1.5);

  // Faction IFF tactical armband tape ("тактическая повязка на рукаве")
  ctx.fillStyle = pal.iff;
  ctx.fillRect(-3.2, ty + 1.0, 2.0, 2.0);
  ctx.fillStyle = pal.iffHi;
  ctx.fillRect(-3.2, ty + 1.0, 2.0, 0.55);

  // Face / neck (warm bright in FLIR!)
  const hy = ty - 2.4;
  ctx.fillStyle = pal.isFlir ? '#ffffff' : '#d2ad8e';
  ctx.beginPath();
  ctx.arc(0.2, hy, 2.55, 0, Math.PI * 2);
  ctx.fill();

  // Combat helmet ("каска") with crisp dark outline, faction helmet tape & NW specular highlight
  ctx.fillStyle = pal.helmet;
  ctx.beginPath();
  ctx.arc(0.1, hy - 0.6, 3.15, Math.PI * 0.9, Math.PI * 2.1);
  ctx.closePath();
  ctx.fill();
  ctx.strokeStyle = pal.outline;
  ctx.lineWidth = 0.85;
  ctx.stroke();
  // Crisp tactical IFF tape stripe around helmet band ("тактическая лента на каске")
  ctx.fillStyle = pal.iff;
  ctx.fillRect(-2.6, hy - 1.4, 5.4, 1.05);
  ctx.fillStyle = pal.isFlir ? '#ffffff' : 'rgba(235, 242, 230, 0.42)';
  ctx.beginPath();
  ctx.arc(-0.9, hy - 2.1, 1.05, 0, Math.PI * 2);
  ctx.fill();

  if (hasGoggles) {
    ctx.fillStyle = '#0c121a';
    ctx.fillRect(-1.9, hy - 1.0, 4.6, 2.1);
    ctx.fillStyle = pal.isFlir ? '#ffffff' : gogglesColor;
    ctx.fillRect(-1.2, hy - 0.6, 3.4, 1.15);
  }

  // Weapon held at shoulder ("оружие у плеча") / controller / mine detector
  if (hasController) {
    ctx.fillStyle = pal.isFlir ? '#c8daf0' : '#26313e';
    ctx.fillRect(1.8, ty + 2.4, 4.6, 2.7);
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(2.7, ty + 1.4, 0.8, 1.2);
    ctx.fillRect(4.8, ty + 1.4, 0.8, 1.2);
  } else if (hasDetector) {
    ctx.strokeStyle = pal.isFlir ? '#dce8f5' : '#94a3b8';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(1.6, ty + 3);
    ctx.lineTo(9.0, 5.4);
    ctx.stroke();
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.ellipse(9.6, 5.6, 2.8, 1.3, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 0.7;
    ctx.stroke();
  } else {
    ctx.save();
    ctx.translate(0.8, ty + 2.2);
    ctx.rotate(rifleAngle);
    ctx.fillStyle = pal.isFlir ? '#647486' : '#14181c';
    ctx.fillRect(-2.6, -0.9, 10.6, 1.8);
    ctx.fillStyle = pal.isFlir ? '#eef6ff' : '#4a535c';
    ctx.fillRect(1.2, -1.2, 4.2, 0.8);
    ctx.fillRect(1.0, 0.7, 1.3, 2.4); // curved magazine
    ctx.restore();
  }

  if (hasShield) {
    ctx.fillStyle = pal.isFlir ? '#4b5664' : '#242d37';
    ctx.fillRect(2.8, ty - 2.0, 5.4, 11.8);
    ctx.strokeStyle = pal.isFlir ? '#cbd8e6' : pal.iff;
    ctx.lineWidth = 0.95;
    ctx.strokeRect(2.8, ty - 2.0, 5.4, 11.8);
    ctx.fillStyle = '#7dd3fc';
    ctx.fillRect(3.8, ty - 0.4, 3.2, 1.7);
  }

  ctx.restore();
}

/**
 * Draw crisp realistic tactical faction IFF markings directly onto 2.5D vehicle hulls/turrets
 * without losing realistic military camouflage:
 * - BLUE: crisp sky-blue & pale tactical chevron / identification stripe
 * - RED: crisp crimson-red & pale diagonal identification band / chevron
 */
function drawTacticalIffMark(ctx, x, y, pal, style = 'flank') {
  ctx.save();
  ctx.translate(x, y);
  if (style === 'wing') {
    ctx.fillStyle = pal.outline;
    ctx.fillRect(-3.4, -1.6, 6.8, 3.2);
    ctx.fillStyle = pal.iff;
    ctx.fillRect(-2.8, -1.1, 5.6, 2.2);
    ctx.fillStyle = pal.iffHi;
    ctx.fillRect(-2.8, -1.1, 2.0, 2.2);
  } else if (style === 'turret') {
    // High-contrast double chevron / tactical flash on turret flank
    ctx.fillStyle = pal.outline;
    ctx.fillRect(-3.2, -1.8, 6.6, 3.6);
    ctx.fillStyle = pal.iff;
    ctx.fillRect(-2.6, -1.3, 5.4, 2.6);
    ctx.fillStyle = pal.iffHi;
    ctx.fillRect(-2.6, -1.3, 5.4, 0.75);
  } else {
    // Slanted isometric flank identification stripe along hull side
    ctx.fillStyle = pal.outline;
    ctx.beginPath();
    ctx.moveTo(-4.4, 1.4); ctx.lineTo(4.4, -2.8); ctx.lineTo(4.4, 0.4); ctx.lineTo(-4.4, 4.6);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = pal.iff;
    ctx.beginPath();
    ctx.moveTo(-3.8, 1.4); ctx.lineTo(3.8, -2.2); ctx.lineTo(3.8, 0.0); ctx.lineTo(-3.8, 3.6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = pal.iffHi;
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.moveTo(-3.6, 1.5); ctx.lineTo(3.6, -2.0);
    ctx.stroke();
  }
  ctx.restore();
}

/**
 * Battle-wear & damage overlay baked onto vehicles / fortifications when HP < 50%:
 * Charred soot blast streaks, jagged shrapnel scars, and glowing internal ember cracks.
 */
function drawVehicleDamageScars(ctx, pal, isFlir = false, cx = 2, cy = -2) {
  ctx.save();
  // Dark charred soot plume staining rear/mid armor
  ctx.fillStyle = isFlir ? 'rgba(10, 14, 18, 0.58)' : 'rgba(12, 10, 9, 0.68)';
  ctx.beginPath();
  ctx.ellipse(cx, cy, 8.5, 4.2, -0.35, 0, Math.PI * 2);
  ctx.fill();
  ctx.beginPath();
  ctx.ellipse(cx - 5.5, cy + 2.8, 5.0, 2.6, -0.25, 0, Math.PI * 2);
  ctx.fill();

  // Jagged shrapnel gouges / cracked armor seam
  ctx.strokeStyle = '#07080a';
  ctx.lineWidth = 1.25;
  ctx.beginPath();
  ctx.moveTo(cx - 5.5, cy + 1.5);
  ctx.lineTo(cx - 1.5, cy - 1.8);
  ctx.lineTo(cx + 3.2, cy - 0.5);
  ctx.lineTo(cx + 6.0, cy - 3.6);
  ctx.stroke();

  // Smoldering ember core inside armor breach (blazing White-Hot in FLIR!)
  ctx.fillStyle = isFlir ? '#ffffff' : '#ea580c';
  ctx.beginPath();
  ctx.ellipse(cx + 0.5, cy - 1.2, 2.8, 1.4, -0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = isFlir ? '#ffffff' : '#fde047';
  ctx.beginPath();
  ctx.ellipse(cx + 0.3, cy - 1.3, 1.2, 0.65, -0.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

function bakeUnitSprite(spriteType, faction, isFlir = false, isDamaged = false) {
  const pal = getHdFactionPalette(faction, isFlir);
  const isFootCrew = ['inf', 'ass', 'atg', 'mor', 'fpv', 'fpv_fiber', 'rec', 'bmb', 'eng', 'par'].includes(spriteType);
  const isGroundVeh = ['tnk', 'apc', 'mrl', 'ew', 'rer_station', 'supply_truck', 'tec', 'bal'].includes(spriteType);
  return createSprite(80, 80, 40, 48, (ctx) => {
    // Offline 2026 miniature base relief: dugout sandbag parapet for foot/drone crews, sculpted AO plinth for armor
    if (!isFlir && isFootCrew) {
      ctx.save();
      // Subtle earthen foxhole saucer under squad
      ctx.fillStyle = 'rgba(24, 20, 15, 0.42)';
      ctx.beginPath();
      ctx.ellipse(0, 7.2, 16.5, 7.6, 0, 0, Math.PI * 2);
      ctx.fill();
      // Mini sandbag parapet crescent on rear/side rim
      ctx.strokeStyle = 'rgba(138, 122, 94, 0.72)';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.ellipse(0, 6.2, 15.2, 6.8, 0, Math.PI * 0.92, Math.PI * 1.92);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(58, 48, 34, 0.75)';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.ellipse(0, 7.2, 15.4, 6.8, 0, Math.PI * 0.94, Math.PI * 1.9);
      ctx.stroke();
      ctx.restore();
    } else if (!isFlir && isGroundVeh) {
      ctx.save();
      // Crisp metallic undercarriage plinth shadow for instant readability on concrete/mud
      ctx.fillStyle = 'rgba(10, 14, 18, 0.34)';
      ctx.beginPath();
      ctx.ellipse(0, 10.2, 22.5, 10.2, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    switch (spriteType) {
      case 'tnk': {
        // ── Main Battle Tank (ОБТ: клиновидная башня с ДЗ, ВЛД с ДЗ, кормовая ниша, катки, ствол с эжектором) ──
        drawSoftShadow(ctx, 2, 10.5, 24, 11, 0.58);

        // Exposed heavy tracks + 6 detailed road wheels on visible SE flank
        ctx.fillStyle = isFlir ? '#343e48' : '#171a1d';
        ctx.beginPath();
        ctx.moveTo(-3.5, 13.2); ctx.lineTo(19.5, 1.8); ctx.lineTo(19.5, -2.0); ctx.lineTo(-3.5, 9.4);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 1.1;
        ctx.stroke();

        // 6 road wheels (warm friction glow in FLIR!)
        for (let i = 0; i < 6; i++) {
          const wx = -0.8 + i * 3.55;
          const wy = 10.5 - i * 1.78;
          ctx.fillStyle = isFlir ? pal.hotTrack : '#2c2721';
          ctx.beginPath(); ctx.arc(wx, wy, 1.85, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = isFlir ? '#ffffff' : '#515450';
          ctx.beginPath(); ctx.arc(wx, wy, 0.85, 0, Math.PI * 2); ctx.fill();
        }

        // Low-profile sloped MBT hull
        drawIsoBox(ctx, -3.5, 9.2, 15, 23, 6.8, {
          top: pal.hullTop,
          left: pal.hullLeft,
          right: pal.hullRight,
          edgeLight: pal.hullEdge,
          outline: pal.outline,
          outlineWidth: 1.25
        });

        // Hot rear engine deck louvers (blazing White-Hot in FLIR!)
        ctx.fillStyle = isFlir ? pal.hotPrimary : '#272c26';
        ctx.beginPath();
        ctx.moveTo(4, -5.5); ctx.lineTo(13, -10.0); ctx.lineTo(6.5, -13.2); ctx.lineTo(-2.5, -8.8);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = isFlir ? '#b0c4d8' : '#151814';
        ctx.lineWidth = 0.65;
        ctx.stroke();

        // Side skirt + sculpted ERA reactive armor blocks along flank & glacis ("блоки ДЗ")
        for (let i = 0; i < 6; i++) {
          const ex = -1.2 + i * 3.35;
          const ey = 6.8 - i * 1.68;
          ctx.fillStyle = pal.era;
          ctx.beginPath();
          ctx.moveTo(ex, ey);
          ctx.lineTo(ex + 2.8, ey - 1.4);
          ctx.lineTo(ex + 2.8, ey - 3.9);
          ctx.lineTo(ex, ey - 2.5);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = pal.eraHi;
          ctx.lineWidth = 0.6;
          ctx.stroke();
        }
        // Glacis (ВЛД) sloped ERA brick row
        for (let i = 0; i < 4; i++) {
          const gx = -15.5 + i * 3.4;
          const gy = -0.8 + i * 1.7;
          ctx.fillStyle = pal.era;
          ctx.fillRect(gx, gy - 2.6, 2.9, 2.4);
          ctx.strokeStyle = pal.eraHi;
          ctx.lineWidth = 0.55;
          ctx.strokeRect(gx, gy - 2.6, 2.9, 2.4);
        }

        // Rear twin external fuel drums
        ctx.fillStyle = isFlir ? '#8496a8' : pal.hullRight;
        ctx.fillRect(12.2, -12.0, 4.8, 3.4);
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 0.8;
        ctx.strokeRect(12.2, -12.0, 4.8, 3.4);

        // Wedge-shaped turret + rear bustle ("кормовая ниша") + Kontakt-5 cheek ERA wedges
        drawIsoBox(ctx, -1.5, 0.8, 10.5, 12.2, 6.0, {
          top: pal.turretTop,
          left: pal.turretLeft,
          right: pal.turretRight,
          edgeLight: pal.hullEdge,
          outline: pal.outline,
          outlineWidth: 1.2
        });
        // Rear turret bustle box
        drawIsoBox(ctx, 5.5, -3.0, 6.2, 5.2, 4.2, {
          top: pal.turretTop, left: pal.turretLeft, right: pal.turretRight, outline: pal.outline, outlineWidth: 0.9
        });
        // Cheek ERA wedges + commander cupola + AA MG
        ctx.fillStyle = pal.eraHi;
        ctx.beginPath();
        ctx.moveTo(-11.5, -4.5); ctx.lineTo(-6.2, -2.0); ctx.lineTo(-6.2, -5.8); ctx.lineTo(-11.5, -8.0);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 0.8;
        ctx.stroke();

        ctx.fillStyle = isFlir ? pal.hotSecondary : '#232825';
        ctx.beginPath(); ctx.ellipse(1.5, -8.2, 2.8, 1.5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 0.7;
        ctx.stroke();

        // Long 125mm smoothbore main gun with bore evacuator ("ствол с эжектором")
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 4.2;
        ctx.lineCap = 'round';
        ctx.beginPath(); ctx.moveTo(-7, -5.2); ctx.lineTo(-26.5, -14.8); ctx.stroke();
        ctx.strokeStyle = isFlir ? pal.barrel : pal.turretTop;
        ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.moveTo(-7, -5.2); ctx.lineTo(-26.5, -14.8); ctx.stroke();
        // Bore evacuator bulge
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 4.8;
        ctx.beginPath(); ctx.moveTo(-14.5, -8.9); ctx.lineTo(-19.0, -11.1); ctx.stroke();
        ctx.strokeStyle = isFlir ? '#ffffff' : pal.eraHi;
        ctx.lineWidth = 3.0;
        ctx.beginPath(); ctx.moveTo(-14.5, -8.9); ctx.lineTo(-19.0, -11.1); ctx.stroke();

        // Crisp tactical IFF markings on turret & flank (visible in both Optic and FLIR)
        drawTacticalIffMark(ctx, 2.5, -3.8, pal, 'turret');
        drawTacticalIffMark(ctx, 9.5, 0.2, pal, 'flank');
        if (isDamaged) {
          drawVehicleDamageScars(ctx, pal, isFlir, 4.5, -5.5);
        }
        break;
      }

      case 'apc': {
        // ── BTR-82A 8×8 (8 колёс с протектором, волноотражательный щиток, боевой модуль с 30мм пушкой) ──
        drawSoftShadow(ctx, 2, 10.5, 23, 10, 0.54);

        // 4 deep-tread armored tires along SE side (8x8)
        for (let i = 0; i < 4; i++) {
          const wx = -1.2 + i * 5.8;
          const wy = 10.6 - i * 2.9;
          ctx.fillStyle = isFlir ? '#2b333d' : '#14171a';
          ctx.beginPath(); ctx.ellipse(wx, wy, 2.9, 3.4, 0.24, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = pal.outline;
          ctx.lineWidth = 0.9;
          ctx.stroke();
          // Tire tread rim & hub (warm in FLIR!)
          ctx.fillStyle = isFlir ? pal.hotTrack : '#564a3b';
          ctx.beginPath(); ctx.ellipse(wx, wy, 1.5, 1.8, 0.24, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = isFlir ? '#ffffff' : pal.hullTop;
          ctx.beginPath(); ctx.arc(wx, wy, 0.75, 0, Math.PI * 2); ctx.fill();
        }

        // Boat-shaped armored hull
        drawIsoBox(ctx, -3.5, 8.2, 11.8, 24, 7.0, {
          top: pal.hullTop,
          left: pal.hullLeft,
          right: pal.hullRight,
          edgeLight: pal.hullEdge,
          outline: pal.outline,
          outlineWidth: 1.2
        });

        // Hot rear engine deck grille in FLIR
        if (isFlir) {
          ctx.fillStyle = pal.hotPrimary;
          ctx.beginPath();
          ctx.moveTo(8, -6.5); ctx.lineTo(15.5, -10.2); ctx.lineTo(10.5, -12.8); ctx.lineTo(3, -9.0);
          ctx.closePath();
          ctx.fill();
        }

        // Pointed boat nose + trim vane ("волноотражательный щиток") + driver visors
        ctx.fillStyle = pal.hullLeft;
        ctx.beginPath();
        ctx.moveTo(-3.5, 1.2); ctx.lineTo(-15.2, -4.6); ctx.lineTo(-19.5, -1.8); ctx.lineTo(-7.8, 4.6);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 1.1;
        ctx.stroke();

        // Trim vane blade across upper glacis
        ctx.strokeStyle = isFlir ? '#cad7e3' : pal.eraHi;
        ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(-17.8, -2.5); ctx.lineTo(-8.5, 2.3); ctx.stroke();
        // Armored driver viewports
        ctx.fillStyle = '#0e1622';
        ctx.fillRect(-13.5, -2.8, 3.8, 1.4);

        // Side firing ports
        ctx.fillStyle = pal.outline;
        for (let p = 0; p < 3; p++) {
          ctx.beginPath(); ctx.arc(2.5 + p * 4.5, 1.2 - p * 2.25, 0.9, 0, Math.PI * 2); ctx.fill();
        }

        // Remote BTR-82A combat module turret + 30mm 2A72 autocannon
        drawIsoBox(ctx, -2.5, -1.8, 6.2, 7.2, 4.8, {
          top: pal.turretTop, left: pal.turretLeft, right: pal.turretRight, outline: pal.outline, outlineWidth: 1.05
        });
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 3.0;
        ctx.beginPath(); ctx.moveTo(-7, -6.2); ctx.lineTo(-22.5, -13.8); ctx.stroke();
        ctx.strokeStyle = isFlir ? pal.barrel : '#5c6670';
        ctx.lineWidth = 1.6;
        ctx.beginPath(); ctx.moveTo(-7, -6.2); ctx.lineTo(-22.5, -13.8); ctx.stroke();

        // Whip antenna + crisp tactical IFF flank stripe
        ctx.strokeStyle = isFlir ? '#dce8f5' : '#cbd5e1';
        ctx.lineWidth = 0.8;
        ctx.beginPath(); ctx.moveTo(11.5, -10); ctx.lineTo(13.2, -23.5); ctx.stroke();
        drawTacticalIffMark(ctx, 7.2, -1.0, pal, 'flank');
        if (isDamaged) {
          drawVehicleDamageScars(ctx, pal, isFlir, 6.5, -5.0);
        }
        break;
      }

      case 'supply_truck': {
        // ── Ural-4320 6×6 («Урал»: кабина с остеклением, ребристый тент хаки, ящики БК) ──
        drawSoftShadow(ctx, 2, 11, 23.5, 10.2, 0.54);

        // 3 rugged off-road mudded wheels on SE side
        for (const [wx, wy] of [[-1.0, 10.5], [9.2, 5.4], [15.4, 2.3]]) {
          ctx.fillStyle = isFlir ? '#2c343e' : '#15171a';
          ctx.beginPath(); ctx.ellipse(wx, wy, 3.1, 3.6, 0.22, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = pal.outline;
          ctx.lineWidth = 0.9;
          ctx.stroke();
          ctx.fillStyle = isFlir ? pal.hotTrack : '#5c4d3a';
          ctx.beginPath(); ctx.ellipse(wx, wy, 1.5, 1.8, 0.22, 0, Math.PI * 2); ctx.fill();
        }

        // Steel frame chassis
        drawIsoBox(ctx, -2.5, 8.8, 11.2, 22.5, 2.8, {
          top: '#2a2f2a', left: '#202420', right: '#151815', outline: pal.outline, outlineWidth: 1.0
        });

        // Distinctive Ural long hood / engine bonnet (HOT White-Hot in FLIR!)
        drawIsoBox(ctx, -8.0, 3.4, 8.5, 6.8, 4.8, {
          top: isFlir ? pal.hotPrimary : pal.hullTop,
          left: isFlir ? pal.hotSecondary : pal.hullLeft,
          right: isFlir ? '#9cb2c8' : pal.hullRight,
          edgeLight: pal.hullEdge,
          outline: pal.outline,
          outlineWidth: 1.15
        });
        // Radiator grille & headlights
        ctx.fillStyle = isFlir ? '#ffffff' : '#191d1b';
        ctx.fillRect(-15.6, -2.2, 4.0, 2.9);
        if (!isFlir) {
          ctx.fillStyle = '#fef08a';
          ctx.fillRect(-16.0, -0.6, 1.4, 1.2);
          ctx.fillRect(-10.2, 2.0, 1.4, 1.2);
        }

        // Armored cab with glazed multi-pane windshield ("кабина с остеклением")
        drawIsoBox(ctx, -2.0, 0.6, 9.2, 5.8, 8.2, {
          top: pal.hullTop, left: pal.hullLeft, right: pal.hullRight, edgeLight: pal.hullEdge, outline: pal.outline, outlineWidth: 1.15
        });
        // Glazed windshield + specular light bar
        ctx.fillStyle = isFlir ? '#1b222a' : '#243c4c';
        ctx.beginPath();
        ctx.moveTo(-3.0, -4.8); ctx.lineTo(-10.2, -8.4); ctx.lineTo(-10.2, -5.2); ctx.lineTo(-3.0, -1.6);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 0.7;
        ctx.stroke();
        if (!isFlir) {
          ctx.strokeStyle = 'rgba(186, 230, 253, 0.55)';
          ctx.lineWidth = 0.9;
          ctx.beginPath(); ctx.moveTo(-8.8, -7.2); ctx.lineTo(-5.2, -5.4); ctx.stroke();
        }

        // Tall ribbed khaki canvas cargo canopy ("ребристый тент цвета хаки")
        drawIsoBox(ctx, 4.2, 2.6, 10.6, 15.2, 11.6, {
          top: pal.canvasTop,
          left: pal.canvasLeft,
          right: pal.canvasRight,
          edgeLight: pal.hullEdge,
          outline: pal.outline,
          outlineWidth: 1.2
        });
        // Prominent canopy ribs & fabric creases
        for (let r = 1; r <= 4; r++) {
          const u = r / 5;
          const rx = 4.2 + 15.2 * u;
          const ry = 2.6 - 15.2 * 0.5 * u;
          ctx.strokeStyle = isFlir ? 'rgba(18, 22, 28, 0.55)' : 'rgba(20, 24, 17, 0.44)';
          ctx.lineWidth = 1.0;
          ctx.beginPath();
          ctx.moveTo(rx, ry - 1); ctx.lineTo(rx, ry - 11.4); ctx.lineTo(rx - 10.6, ry - 11.4 - 5.3);
          ctx.stroke();
          ctx.strokeStyle = 'rgba(235, 232, 208, 0.2)';
          ctx.lineWidth = 0.6;
          ctx.beginPath(); ctx.moveTo(rx - 0.8, ry - 11.4); ctx.lineTo(rx - 11.4, ry - 11.4 - 5.3); ctx.stroke();
        }
        // Wooden cargo sideboard + ammo crates peeking from rear ("ящики БК")
        ctx.strokeStyle = isFlir ? '#525e6c' : '#74603c';
        ctx.lineWidth = 1.9;
        ctx.beginPath(); ctx.moveTo(4.2, 1.5); ctx.lineTo(19.4, -6.1); ctx.stroke();

        // Ammo crates stacked by tailgate
        drawIsoBox(ctx, 18.5, -3.5, 3.6, 3.2, 3.0, {
          top: isFlir ? '#768696' : '#8e7748',
          left: isFlir ? '#5a6876' : '#736038',
          right: isFlir ? '#3d4752' : '#4d4024',
          outline: pal.outline,
          outlineWidth: 0.75
        });

        // Crisp green supply cross + tactical faction IFF bar on cab/canopy
        if (!isFlir) {
          ctx.fillStyle = '#4ade80';
          ctx.fillRect(10.0, -6.8, 4.8, 1.6);
          ctx.fillRect(11.6, -8.4, 1.6, 4.8);
          ctx.strokeStyle = '#0c120e';
          ctx.lineWidth = 0.5;
          ctx.strokeRect(10.0, -6.8, 4.8, 1.6);
        }
        drawTacticalIffMark(ctx, 0.5, -2.5, pal, 'turret');
        if (isDamaged) {
          drawVehicleDamageScars(ctx, pal, isFlir, -4.5, -2.5);
        }
        break;
      }

      case 'mrl': {
        // ── MLRS Rocket Artillery (РСЗО с пакетом направляющих труб под углом) ──
        drawSoftShadow(ctx, 2, 11, 23.5, 10, 0.55);

        for (const [wx, wy] of [[-1.2, 10.4], [9.0, 5.3], [15.2, 2.2]]) {
          ctx.fillStyle = isFlir ? '#2c343e' : '#15171a';
          ctx.beginPath(); ctx.ellipse(wx, wy, 3.0, 3.5, 0.22, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = isFlir ? pal.hotTrack : '#564838';
          ctx.beginPath(); ctx.ellipse(wx, wy, 1.4, 1.7, 0.22, 0, Math.PI * 2); ctx.fill();
        }
        drawIsoBox(ctx, -2.5, 8.8, 11, 22.5, 3.4, {
          top: pal.hullTop, left: pal.hullLeft, right: pal.hullRight, outline: pal.outline, outlineWidth: 1.15
        });
        // Cab (warm engine hood in FLIR)
        drawIsoBox(ctx, -5.0, 3.8, 9.5, 7.6, 8.0, {
          top: isFlir ? pal.hotSecondary : pal.hullTop,
          left: isFlir ? '#b2c6da' : pal.hullLeft,
          right: pal.hullRight,
          edgeLight: pal.hullEdge,
          outline: pal.outline,
          outlineWidth: 1.15
        });
        ctx.fillStyle = '#192a36';
        ctx.fillRect(-12.2, -4.0, 6.0, 2.5);

        // Elevated multi-barrel rocket tube pack ("пакет направляющих труб под углом")
        ctx.save();
        ctx.translate(6.5, -6.2);
        ctx.rotate(0.34);
        drawIsoBox(ctx, -4.5, 3.2, 8.6, 15.6, 7.2, {
          top: isFlir ? pal.hotPrimary : pal.turretTop,
          left: isFlir ? '#c8daf0' : pal.turretLeft,
          right: pal.turretRight,
          edgeLight: pal.hullEdge,
          outline: pal.outline,
          outlineWidth: 1.15
        });
        // 4×3 dark honeycombed rocket launch tubes on front face
        ctx.fillStyle = '#0e1114';
        for (let ry = 0; ry < 3; ry++) {
          for (let rx = 0; rx < 4; rx++) {
            ctx.beginPath();
            ctx.arc(-11.4 + rx * 1.95, -4.2 + ry * 1.9 + rx * 0.92, 0.78, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
        drawTacticalIffMark(ctx, 6.8, -10.8, pal, 'turret');
        drawTacticalIffMark(ctx, 7.0, 2.0, pal, 'flank');
        if (isDamaged) {
          drawVehicleDamageScars(ctx, pal, isFlir, 2.5, -5.5);
        }
        break;
      }

      case 'hq_bunker': {
        // ── Dug-In Command Bunker (КП: блиндаж с накатом брёвен, мешками, масксетью и узлом связи) ──
        drawSoftShadow(ctx, 2, 10, 25, 11.8, 0.56);

        // Dug-in earthen glacis berm
        ctx.fillStyle = isFlir ? '#232931' : '#4a3c2a';
        ctx.beginPath(); ctx.ellipse(0, 8, 24, 10.8, 0, 0, Math.PI * 2); ctx.fill();

        // Heavy reinforced concrete / timber dugout body
        drawIsoBox(ctx, 0, 9.2, 16.5, 16.5, 11.8, {
          top: isFlir ? '#485462' : '#73787c',
          left: isFlir ? '#3c4652' : '#65696d',
          right: isFlir ? '#28303a' : '#43474b',
          edgeLight: pal.hullEdge,
          outline: pal.outline,
          outlineWidth: 1.2
        });

        // Double-wall stacked sandbag breastwork ("мешки с песком")
        const frontBags = [
          [-14.5, 2.2], [-10.8, 4.1], [-7.0, 6.0], [-3.2, 7.9],
          [3.2, 7.9], [7.0, 6.0], [10.8, 4.1], [14.5, 2.2],
          [-12.5, 0.2], [-8.8, 2.1], [-5.0, 4.0], [5.0, 4.0], [8.8, 2.1], [12.5, 0.2]
        ];
        for (const [bx, by] of frontBags) {
          ctx.fillStyle = isFlir ? '#5a6674' : '#ab976b';
          ctx.beginPath(); ctx.ellipse(bx, by, 2.9, 1.6, 0, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#241e15';
          ctx.lineWidth = 0.6;
          ctx.stroke();
        }

        // Armored blast entrance + glowing command bunker slit (warm in FLIR!)
        ctx.fillStyle = '#1f252c';
        ctx.beginPath();
        ctx.moveTo(4.5, 6.0); ctx.lineTo(11, 2.8); ctx.lineTo(11, -4.5); ctx.lineTo(4.5, -1.2);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = isFlir ? pal.hotPrimary : '#0b0f14';
        ctx.beginPath();
        ctx.moveTo(-3.5, 0); ctx.lineTo(-13, -4.8); ctx.lineTo(-13, -2.0); ctx.lineTo(-3.5, 2.8);
        ctx.closePath();
        ctx.fill();

        // Layered timber log blast roof ("накат брёвен")
        ctx.strokeStyle = isFlir ? '#647282' : '#654b2e';
        ctx.lineWidth = 2.2;
        for (let l = -7; l <= 7; l += 2.6) {
          ctx.beginPath();
          ctx.moveTo(-11 + l, -9.8 + l * 0.5);
          ctx.lineTo(2 + l, -16.4 + l * 0.5);
          ctx.stroke();
        }
        // Draped camouflage netting ("масксеть")
        ctx.fillStyle = isFlir ? 'rgba(84, 96, 110, 0.65)' : 'rgba(62, 78, 46, 0.72)';
        ctx.beginPath();
        ctx.moveTo(0, -4.2); ctx.lineTo(-14.5, -11.4); ctx.lineTo(0, -18.2); ctx.lineTo(14.5, -11.4);
        ctx.closePath();
        ctx.fill();

        // Warm field power generator beside dugout (bright hot spot in FLIR!)
        drawIsoBox(ctx, -17, 6.2, 4.2, 4.2, 3.6, {
          top: isFlir ? pal.hotPrimary : '#526046',
          left: isFlir ? pal.hotSecondary : '#404c37',
          right: isFlir ? '#9cb2c8' : '#2b3325',
          outline: pal.outline,
          outlineWidth: 0.85
        });

        // Comms node ("узел связи"): lattice mast + SATCOM dish + whip antennas
        ctx.strokeStyle = isFlir ? '#eef6ff' : '#d6e0e8';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(-3, -13); ctx.lineTo(-3, -32);
        ctx.moveTo(0, -13); ctx.lineTo(0, -32);
        for (let y = -16; y >= -30; y -= 3.5) {
          ctx.moveTo(-3, y); ctx.lineTo(0, y - 2.2);
          ctx.moveTo(0, y); ctx.lineTo(-3, y - 2.2);
        }
        ctx.stroke();

        ctx.fillStyle = isFlir ? '#ffffff' : '#e2e8f0';
        ctx.beginPath(); ctx.ellipse(7, -15, 4.2, 2.8, -0.45, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 0.8;
        ctx.stroke();

        ctx.fillStyle = pal.iff;
        ctx.beginPath(); ctx.moveTo(0, -32); ctx.lineTo(8.5, -29.2); ctx.lineTo(0, -26.8); ctx.closePath();
        ctx.fill();
        drawTacticalIffMark(ctx, 8.0, -3.5, pal, 'turret');
        if (isDamaged) {
          drawVehicleDamageScars(ctx, pal, isFlir, -2.0, -7.5);
        }
        break;
      }

      case 'inf': {
        // ── Infantry Fireteam (4 soldiers intact -> 2 battered crouched survivors at HP < 50%) ──
        if (isDamaged) {
          // Scorched battle smudge & dropped pack
          ctx.fillStyle = isFlir ? 'rgba(18, 22, 28, 0.55)' : 'rgba(16, 13, 11, 0.52)';
          ctx.beginPath(); ctx.ellipse(-7, 4, 8, 3.8, 0, 0, Math.PI * 2); ctx.fill();
          drawHdSoldier(ctx, -4.5, 1.5, pal, { scale: 1.0, kneeling: true, rifleAngle: -0.28 });
          drawHdSoldier(ctx, 7.5, 2.8, pal, { scale: 0.96, kneeling: true, rifleAngle: -0.2 });
        } else {
          drawHdSoldier(ctx, -11, -2.0, pal, { scale: 0.94, rifleAngle: -0.24 });
          drawHdSoldier(ctx, 8.5, -3.0, pal, { scale: 0.92, rifleAngle: -0.44 });
          drawHdSoldier(ctx, -2.5, 2.6, pal, { scale: 1.04, rifleAngle: -0.3 });
          drawHdSoldier(ctx, 9.5, 3.4, pal, { scale: 0.98, kneeling: true, rifleAngle: -0.2 });
        }
        // Low point-man sandbag parapet rest ("опора на мешки")
        for (const [bx, by] of [[-5.5, 8.8], [-1.5, 9.2], [2.5, 8.8]]) {
          ctx.fillStyle = isFlir ? '#4b5562' : '#a89468';
          ctx.beginPath(); ctx.ellipse(bx, by, 2.6, 1.35, 0, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#241e15'; ctx.lineWidth = 0.55; ctx.stroke();
        }
        break;
      }

      case 'ass': {
        // ── Assault Stormtroopers (3 armored operators intact -> 2 crouched survivors at HP < 50%) ──
        if (isDamaged) {
          ctx.fillStyle = isFlir ? 'rgba(18, 22, 28, 0.55)' : 'rgba(16, 13, 11, 0.52)';
          ctx.beginPath(); ctx.ellipse(6, 3, 7.5, 3.6, 0, 0, Math.PI * 2); ctx.fill();
          drawHdSoldier(ctx, -7.5, 0.5, pal, { scale: 0.98, kneeling: true, rifleAngle: -0.3 });
          drawHdSoldier(ctx, 1.5, 3.2, pal, { scale: 1.08, kneeling: true, hasShield: true, rifleAngle: -0.2 });
        } else {
          drawHdSoldier(ctx, -10, -2.0, pal, { scale: 1.0, rifleAngle: -0.28 });
          drawHdSoldier(ctx, 8.8, -1.2, pal, { scale: 0.98, rifleAngle: -0.4 });
          drawHdSoldier(ctx, -1.2, 3.0, pal, { scale: 1.1, hasShield: true, rifleAngle: -0.22 });
        }
        break;
      }

      case 'eng': {
        // ── Combat Engineers / Sappers (sapper with mine detector, demo crate & yellow mine-tape flag) ──
        drawIsoBox(ctx, -12.5, 8.8, 5.2, 5.0, 3.6, {
          top: isFlir ? '#647280' : '#8a764c',
          left: isFlir ? '#4e5b68' : '#71603c',
          right: isFlir ? '#36404b' : '#4f4228',
          outline: pal.outline,
          outlineWidth: 0.85
        });
        // Yellow sapper hazard marker flag beside engineering crate
        ctx.strokeStyle = isFlir ? '#cbd8e6' : '#d6d3d1';
        ctx.lineWidth = 0.95;
        ctx.beginPath(); ctx.moveTo(-15.5, 6.2); ctx.lineTo(-15.5, -3.5); ctx.stroke();
        ctx.fillStyle = isFlir ? '#ffffff' : '#facc15';
        ctx.beginPath(); ctx.moveTo(-15.5, -3.5); ctx.lineTo(-10.5, -1.8); ctx.lineTo(-15.5, 0); ctx.closePath(); ctx.fill();
        if (isDamaged) {
          drawHdSoldier(ctx, -6.0, 1.2, pal, { scale: 0.96, kneeling: true, rifleAngle: -0.28 });
          drawHdSoldier(ctx, 1.2, 3.0, pal, { scale: 1.02, kneeling: true, hasDetector: true });
        } else {
          drawHdSoldier(ctx, -7.8, -1.8, pal, { scale: 0.96, rifleAngle: -0.3 });
          drawHdSoldier(ctx, 7.2, -2.2, pal, { scale: 0.94, kneeling: true, rifleAngle: -0.2 });
          drawHdSoldier(ctx, -0.5, 2.8, pal, { scale: 1.02, hasDetector: true });
        }
        break;
      }

      case 'par': {
        // ── Airborne Paratroopers ("Десант": dropped cargo chute pack + rapid assault squad) ──
        // Folded olive parachute & dropped airborne supply container beside squad
        drawSoftShadow(ctx, -13.5, 7.5, 6.5, 3.2, 0.45);
        ctx.fillStyle = isFlir ? '#525e6c' : '#94a3b8';
        ctx.beginPath(); ctx.ellipse(-14, 5.2, 5.6, 2.8, -0.2, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 0.75; ctx.stroke();
        drawIsoBox(ctx, -10.5, 8.6, 4.4, 4.2, 3.0, {
          top: isFlir ? '#687686' : pal.hullTop,
          left: pal.hullLeft, right: pal.hullRight, outline: pal.outline, outlineWidth: 0.8
        });
        drawTacticalIffMark(ctx, -10.5, 5.2, pal, 'turret');

        if (isDamaged) {
          drawHdSoldier(ctx, -2.5, 1.8, pal, { scale: 1.02, kneeling: true, rifleAngle: -0.3 });
          drawHdSoldier(ctx, 7.5, 2.6, pal, { scale: 0.96, kneeling: true, rifleAngle: -0.32 });
        } else {
          drawHdSoldier(ctx, -9.0, -3.0, pal, { scale: 0.94, rifleAngle: -0.34 });
          drawHdSoldier(ctx, 8.2, -3.2, pal, { scale: 0.94, rifleAngle: -0.42 });
          drawHdSoldier(ctx, -1.5, 2.4, pal, { scale: 1.04, rifleAngle: -0.28 });
          drawHdSoldier(ctx, 8.2, 3.0, pal, { scale: 0.98, kneeling: true, rifleAngle: -0.3 });
        }
        break;
      }

      case 'mor': {
        // ── 82mm Mortar Crew (расчёт из 2 номеров с опорной плитой, стволом и ящиками мин) ──
        drawSoftShadow(ctx, 0, 10, 18.5, 8.2, 0.48);
        // Heavy ribbed steel baseplate ("опорная плита")
        ctx.fillStyle = isFlir ? '#6d7c8c' : '#3a4149';
        ctx.beginPath(); ctx.ellipse(-2, 7.8, 8.2, 4.0, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.0; ctx.stroke();
        ctx.strokeStyle = isFlir ? '#dce8f5' : '#6c7682';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(-7.8, 7.8); ctx.lineTo(3.8, 7.8);
        ctx.moveTo(-2, 4.8); ctx.lineTo(-2, 10.8);
        ctx.stroke();

        // Stacked wooden mortar shell crates ("ящики мин")
        drawIsoBox(ctx, 12.2, 9.5, 5.2, 4.6, 3.4, {
          top: isFlir ? '#647280' : '#6f7a4a',
          left: isFlir ? '#4e5b68' : '#58623a',
          right: isFlir ? '#36404b' : '#3d4427',
          outline: pal.outline,
          outlineWidth: 0.85
        });
        drawIsoBox(ctx, 13.2, 6.2, 4.5, 4.0, 2.8, {
          top: isFlir ? '#748494' : '#857348',
          left: isFlir ? '#5a6876' : '#6b5c39',
          right: isFlir ? '#3d4752' : '#4a3f26',
          outline: pal.outline,
          outlineWidth: 0.8
        });

        // 2 kneeling mortar crewmen (1 battered survivor when HP < 50%)
        drawHdSoldier(ctx, -11.5, 2.2, pal, { scale: 0.96, kneeling: true, hasController: true });
        if (!isDamaged) {
          drawHdSoldier(ctx, 6.8, 1.8, pal, { scale: 0.98, kneeling: true, rifleAngle: -0.82 });
        }

        // Angled 82mm mortar barrel (hot barrel in FLIR!) + bipod
        ctx.save();
        ctx.translate(-2, 7.0);
        ctx.rotate(-0.46);
        ctx.fillStyle = isFlir ? pal.hotPrimary : '#4d5660';
        ctx.fillRect(-2.1, -18.5, 4.2, 18.5);
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 0.95;
        ctx.strokeRect(-2.1, -18.5, 4.2, 18.5);
        ctx.fillStyle = isFlir ? '#ffffff' : '#8b96a2';
        ctx.fillRect(-1.7, -18.5, 1.3, 18.5);
        ctx.restore();

        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(-6.8, -4.0); ctx.lineTo(-10.5, 7.8);
        ctx.moveTo(-6.8, -4.0); ctx.lineTo(-3.4, 8.8);
        ctx.stroke();
        break;
      }

      case 'atg': {
        // ── ATGM Crew (расчёт из 2 номеров с треногой пусковой трубы и оптикой) ──
        drawSoftShadow(ctx, 1, 10, 18.5, 8.2, 0.48);
        drawHdSoldier(ctx, -9.5, 2.2, pal, { scale: 0.98, kneeling: true, hasController: true });
        if (!isDamaged) {
          drawHdSoldier(ctx, 9.2, 0.8, pal, { scale: 0.94, kneeling: true, rifleAngle: -0.4 });
        }
        // Heavy steel tripod
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(0, -1.8); ctx.lineTo(-5.2, 9.2);
        ctx.moveTo(0, -1.8); ctx.lineTo(5.2, 9.2);
        ctx.moveTo(0, -1.8); ctx.lineTo(0.6, 10.2);
        ctx.stroke();
        // ATGM launch tube + CLU thermal sight
        ctx.save();
        ctx.translate(0, -2.8);
        ctx.rotate(-0.22);
        ctx.fillStyle = isFlir ? pal.hotSecondary : '#4e5e44';
        ctx.fillRect(-8, -2.5, 18.5, 4.1);
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 0.95;
        ctx.strokeRect(-8, -2.5, 18.5, 4.1);
        ctx.fillStyle = isFlir ? '#ffffff' : '#1f252b';
        ctx.fillRect(-2.8, -5.8, 5.0, 3.4);
        ctx.fillStyle = isFlir ? '#ffffff' : '#ea580c';
        ctx.fillRect(9.5, -2.5, 2.6, 4.1);
        ctx.restore();
        break;
      }

      case 'ew': {
        // ── Tracked EW Jamming Station (гусеничная аппаратная с решётчатыми антеннами и генератором) ──
        drawSoftShadow(ctx, 1.5, 10.4, 22.5, 10, 0.54);
        // Tracked armored chassis tread belt + 5 road wheels
        ctx.fillStyle = isFlir ? '#343e48' : '#171a1d';
        ctx.beginPath();
        ctx.moveTo(-2.5, 12.2); ctx.lineTo(15.5, 3.2); ctx.lineTo(15.5, 0.2); ctx.lineTo(-2.5, 9.2);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 0.95; ctx.stroke();
        for (let i = 0; i < 5; i++) {
          ctx.fillStyle = isFlir ? pal.hotTrack : '#4a4d48';
          ctx.beginPath(); ctx.arc(-0.2 + i * 3.5, 9.8 - i * 1.75, 1.35, 0, Math.PI * 2); ctx.fill();
        }
        drawIsoBox(ctx, -1.5, 8.2, 11.2, 17.2, 7.6, {
          top: pal.hullTop, left: pal.hullLeft, right: pal.hullRight, edgeLight: pal.hullEdge, outline: pal.outline, outlineWidth: 1.2
        });
        // Hot field generator box on rear deck
        drawIsoBox(ctx, 12.5, 3.2, 4.6, 4.2, 3.8, {
          top: isFlir ? pal.hotPrimary : '#58664b',
          left: isFlir ? pal.hotSecondary : '#44503a',
          right: isFlir ? '#9cb2c8' : '#2e3627',
          outline: pal.outline,
          outlineWidth: 0.85
        });
        // Lattice mast ("решётчатая мачта") + multi-band EW jammer array
        ctx.strokeStyle = isFlir ? '#eef6ff' : '#d0dbe4';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.moveTo(1.5, -3.5); ctx.lineTo(1.5, -21);
        ctx.moveTo(4.5, -3.5); ctx.lineTo(4.5, -21);
        for (let y = -6; y >= -19; y -= 3.2) {
          ctx.moveTo(1.5, y); ctx.lineTo(4.5, y - 2);
          ctx.moveTo(4.5, y); ctx.lineTo(1.5, y - 2);
        }
        ctx.stroke();
        // Directional lattice EW panel dishes
        ctx.fillStyle = isFlir ? '#ffffff' : '#334155';
        ctx.fillRect(-3.5, -24.5, 13, 4.2);
        ctx.strokeStyle = isFlir ? '#dce8f5' : '#c084fc';
        ctx.lineWidth = 1.1;
        ctx.strokeRect(-3.5, -24.5, 13, 4.2);
        drawTacticalIffMark(ctx, 5.5, 0.2, pal, 'flank');
        if (!isDamaged) {
          drawHdSoldier(ctx, -13.0, 3.4, pal, { scale: 0.9, kneeling: true, hasController: true });
        } else {
          drawVehicleDamageScars(ctx, pal, isFlir, 4.0, -3.0);
        }
        break;
      }

      case 'rer_station': {
        // ── SIGINT / RER Direction-Finding Station (колёсная РЭР с высокой пеленгаторной решёткой Adcock) ──
        drawSoftShadow(ctx, 1.5, 10.4, 22.5, 10, 0.54);
        for (const [wx, wy] of [[1.5, 9.6], [10.8, 5.0]]) {
          ctx.fillStyle = isFlir ? '#2c343e' : '#15181b';
          ctx.beginPath(); ctx.ellipse(wx, wy, 2.7, 3.1, 0.22, 0, Math.PI * 2); ctx.fill();
          ctx.fillStyle = isFlir ? pal.hotTrack : '#584c3c';
          ctx.beginPath(); ctx.ellipse(wx, wy, 1.2, 1.5, 0.22, 0, Math.PI * 2); ctx.fill();
        }
        drawIsoBox(ctx, 2, 7.8, 10.5, 15.0, 8.2, {
          top: pal.hullTop, left: pal.hullLeft, right: pal.hullRight, edgeLight: pal.hullEdge, outline: pal.outline, outlineWidth: 1.2
        });
        // Warm generator unit beside shelter
        drawIsoBox(ctx, 15, 2.2, 4.2, 4.0, 3.6, {
          top: isFlir ? pal.hotPrimary : '#5d684a',
          left: isFlir ? pal.hotSecondary : '#495239',
          right: isFlir ? '#9cb2c8' : '#303626',
          outline: pal.outline,
          outlineWidth: 0.85
        });
        // Tall lattice DF mast + 8-dipole circular Adcock direction-finding array ("пеленгаторная решётка")
        ctx.strokeStyle = isFlir ? '#eef6ff' : '#d6e0e8';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(4, -4.5); ctx.lineTo(4, -27);
        ctx.moveTo(6.8, -4.5); ctx.lineTo(6.8, -27);
        for (let y = -7; y >= -25; y -= 3.5) {
          ctx.moveTo(4, y); ctx.lineTo(6.8, y - 2.2);
          ctx.moveTo(6.8, y); ctx.lineTo(4, y - 2.2);
        }
        ctx.stroke();
        // Upper + lower circular DF rings with 8 vertical dipole rods
        ctx.strokeStyle = isFlir ? '#ffffff' : '#fbbf24';
        ctx.lineWidth = 1.25;
        ctx.beginPath(); ctx.ellipse(5.4, -26.2, 8.6, 3.5, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.strokeStyle = isFlir ? '#cbd8e6' : '#f59e0b';
        ctx.lineWidth = 0.85;
        ctx.beginPath(); ctx.ellipse(5.4, -22.2, 8.6, 3.5, 0, 0, Math.PI * 2); ctx.stroke();
        for (let d = 0; d < 8; d++) {
          const ang = (d / 8) * Math.PI * 2;
          const dx = 5.4 + Math.cos(ang) * 8.4;
          const dy = -24.2 + Math.sin(ang) * 3.3;
          ctx.beginPath(); ctx.moveTo(dx, dy - 3.6); ctx.lineTo(dx, dy + 3.6); ctx.stroke();
        }
        drawTacticalIffMark(ctx, 8.2, -0.5, pal, 'flank');
        drawHdSoldier(ctx, -11.5, 2.6, pal, { scale: 0.94, kneeling: true, hasController: true });
        if (!isDamaged) {
          drawHdSoldier(ctx, -4.0, 5.0, pal, { scale: 0.92, kneeling: true, hasGoggles: true, gogglesColor: '#fbbf24' });
        } else {
          drawVehicleDamageScars(ctx, pal, isFlir, 6.0, -3.5);
        }
        break;
      }

      case 'fpv': {
        drawSoftShadow(ctx, 0, 9.8, 16, 7.2, 0.46);
        if (!isDamaged) {
          drawHdSoldier(ctx, -7.5, 1.8, pal, { scale: 0.96, kneeling: true, rifleAngle: -0.35 });
        }
        drawHdSoldier(ctx, 0.5, 3.4, pal, {
          scale: 1.02, kneeling: true, hasGoggles: true, gogglesColor: '#38bdf8', hasController: true
        });
        // Tripod relay patch-antenna mast
        ctx.strokeStyle = isFlir ? '#d0e0f0' : '#94a3b8';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(11, 8); ctx.lineTo(13, 2.8); ctx.lineTo(15, 8);
        ctx.moveTo(13, 2.8); ctx.lineTo(13, -12.5);
        ctx.stroke();
        ctx.fillStyle = isFlir ? '#ffffff' : '#e2e8f0';
        ctx.fillRect(10.5, -14.8, 5.0, 3.2);
        break;
      }

      case 'fpv_fiber': {
        drawSoftShadow(ctx, 0, 9.8, 17, 7.5, 0.46);
        if (!isDamaged) {
          drawHdSoldier(ctx, -8.5, 1.8, pal, { scale: 0.94, kneeling: true, rifleAngle: -0.35 });
        }
        drawHdSoldier(ctx, -1.0, 3.4, pal, {
          scale: 1.02, kneeling: true, hasGoggles: true, gogglesColor: '#67e8f9', hasController: true
        });
        // Metallic silver-cyan fiber-optic cable spool drum ("катушка оптоволокна")
        drawSoftShadow(ctx, 11.5, 7.2, 5.6, 3.0, 0.44);
        ctx.fillStyle = isFlir ? '#b0c2d4' : '#cbd5e1';
        ctx.beginPath(); ctx.ellipse(11.2, 5.4, 5.0, 3.4, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 0.95; ctx.stroke();
        ctx.fillStyle = '#334155';
        ctx.beginPath(); ctx.arc(11.2, 5.4, 1.7, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#e0f2fe';
        ctx.lineWidth = 0.85;
        ctx.beginPath(); ctx.arc(11.2, 5.4, 3.2, 0.2, 4.9); ctx.stroke();
        break;
      }

      case 'rec': {
        // ── Recon UAV Crew + Ground Catapult Rail & Telemetry Case ──
        drawSoftShadow(ctx, 0, 9.8, 17, 7.4, 0.46);
        // Angled pneumatic catapult launch rail
        ctx.strokeStyle = isFlir ? '#9cb2c8' : '#64748b';
        ctx.lineWidth = 2.0;
        ctx.beginPath(); ctx.moveTo(-14, 7); ctx.lineTo(-4, -3.5); ctx.stroke();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.0;
        ctx.beginPath(); ctx.moveTo(-9, 2); ctx.lineTo(-10, 8.5); ctx.moveTo(-7, 0); ctx.lineTo(-5, 8.2); ctx.stroke();
        if (!isDamaged) {
          drawHdSoldier(ctx, -6.5, 2.2, pal, { scale: 0.94, kneeling: true, hasController: true });
        }
        drawHdSoldier(ctx, 3.8, 3.2, pal, {
          scale: 1.0, kneeling: true, hasGoggles: true, gogglesColor: '#4ade80', hasController: true
        });
        // Open telemetry laptop ground station case
        drawIsoBox(ctx, 12.2, 8.2, 4.8, 4.8, 2.6, {
          top: isFlir ? '#647280' : '#334155',
          left: isFlir ? '#4e5b68' : '#1e293b',
          right: isFlir ? '#36404b' : '#0f172a',
          outline: pal.outline, outlineWidth: 0.85
        });
        ctx.fillStyle = isFlir ? '#ffffff' : '#22c55e';
        ctx.fillRect(10.0, 2.2, 3.6, 2.2);
        break;
      }

      case 'bmb': {
        // ── Heavy Bomber Drone Crew ("Дрон-бомбер со сбросом": ящик миномётных мин + оператор) ──
        drawSoftShadow(ctx, 0, 9.8, 17, 7.4, 0.46);
        // Open wooden munitions box stacked with finned 82mm drop-bombs
        drawIsoBox(ctx, 12.2, 8.4, 5.4, 5.2, 3.2, {
          top: isFlir ? '#647280' : '#7a6a42',
          left: isFlir ? '#4e5b68' : '#5e5132',
          right: isFlir ? '#36404b' : '#403722',
          outline: pal.outline, outlineWidth: 0.85
        });
        for (const ox of [9.5, 12.2]) {
          ctx.fillStyle = isFlir ? '#ffffff' : '#f59e0b';
          ctx.fillRect(ox, 1.8, 1.8, 3.6);
        }
        if (!isDamaged) {
          drawHdSoldier(ctx, -7.2, 2.0, pal, { scale: 0.96, kneeling: true, rifleAngle: -0.32 });
        }
        drawHdSoldier(ctx, 2.8, 3.2, pal, {
          scale: 1.02, kneeling: true, hasGoggles: true, gogglesColor: '#fbbf24', hasController: true
        });
        break;
      }

      case 'aid': {
        // ── AI Autonomous Loitering Drone Crew ("Дрон с ИИ": нейро-терминал + пусковая катапульта) ──
        drawSoftShadow(ctx, 0, 9.8, 17, 7.4, 0.46);
        // Compact folding tube-catapult rail on left
        ctx.strokeStyle = isFlir ? '#9cb2c8' : '#475569';
        ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.moveTo(-13.5, 6.8); ctx.lineTo(-6.5, -2.5); ctx.stroke();
        ctx.strokeStyle = isFlir ? '#ffffff' : '#ef4444';
        ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.moveTo(-7.2, -1.6); ctx.lineTo(-5.5, -3.8); ctx.stroke();
        if (!isDamaged) {
          drawHdSoldier(ctx, -6.2, 2.2, pal, { scale: 0.94, kneeling: true, hasController: true });
        }
        drawHdSoldier(ctx, 3.6, 3.2, pal, {
          scale: 1.0, kneeling: true, hasGoggles: true, gogglesColor: '#f87171', hasController: true
        });
        // Rugged AI guidance terminal with glowing red targeting screen
        drawIsoBox(ctx, 12.0, 8.2, 4.8, 4.6, 2.8, {
          top: isFlir ? '#647280' : '#334155',
          left: isFlir ? '#4e5b68' : '#1e293b',
          right: isFlir ? '#36404b' : '#0f172a',
          outline: pal.outline, outlineWidth: 0.85
        });
        ctx.fillStyle = isFlir ? '#ffffff' : '#ef4444';
        ctx.fillRect(9.8, 2.2, 3.6, 2.2);
        break;
      }

      case 'tec': {
        // ── Tactical Gun-Truck / Buggy with Twin-Barrel ZPU-2 ("Багги с ЗПУ") ──
        drawSoftShadow(ctx, 1.5, 10.2, 21.5, 9.5, 0.54);
        // Oversized knobby off-road tires with suspension clearance
        for (const [wx, wy] of [[-1.6, 10.0], [11.6, 3.6]]) {
          ctx.fillStyle = isFlir ? '#2c343e' : '#14171a';
          ctx.beginPath(); ctx.ellipse(wx, wy, 3.2, 3.6, 0.22, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = pal.outline; ctx.lineWidth = 0.9; ctx.stroke();
          ctx.fillStyle = isFlir ? pal.hotTrack : '#584b3a';
          ctx.beginPath(); ctx.ellipse(wx, wy, 1.5, 1.8, 0.22, 0, Math.PI * 2); ctx.fill();
        }
        // Rugged pickup / buggy bed chassis + bullbar
        drawIsoBox(ctx, -2.5, 7.6, 10.2, 20.0, 4.6, {
          top: isFlir ? pal.hotSecondary : pal.hullTop,
          left: pal.hullLeft, right: pal.hullRight, edgeLight: pal.hullEdge, outline: pal.outline, outlineWidth: 1.15
        });
        // Open-frame cab with armored windscreen & tubular steel roll-cage ("багги с каркасом")
        drawIsoBox(ctx, -5.0, 2.8, 9.0, 6.6, 4.6, {
          top: isFlir ? pal.hotPrimary : pal.turretTop,
          left: pal.turretLeft, right: pal.turretRight, outline: pal.outline, outlineWidth: 1.05
        });
        ctx.fillStyle = isFlir ? '#1a222c' : '#253c4c';
        ctx.fillRect(-11.8, -3.5, 5.4, 2.4);
        // Roll-cage bars over cab & bed
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 1.35;
        ctx.beginPath();
        ctx.moveTo(-3.5, -1.8); ctx.lineTo(-3.5, -7.2); ctx.lineTo(3.5, -10.5); ctx.lineTo(3.5, -5.2);
        ctx.stroke();

        // Gunner behind pedestal-mounted twin-barrel ZPU-2 14.5mm AA gun with gun shield!
        if (!isDamaged) {
          drawHdSoldier(ctx, 10.2, -3.6, pal, { scale: 0.72, kneeling: true, rifleAngle: -0.5 });
        }
        // ZPU-2 pedestal mount + steel gun shield
        ctx.strokeStyle = pal.outline;
        ctx.lineWidth = 2.2;
        ctx.beginPath(); ctx.moveTo(6.2, -0.5); ctx.lineTo(6.2, -9.0); ctx.stroke();
        ctx.fillStyle = isFlir ? '#8496a8' : pal.turretLeft;
        ctx.fillRect(2.4, -12.2, 5.2, 4.8);
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 0.85; ctx.strokeRect(2.4, -12.2, 5.2, 4.8);
        // Twin parallel ZPU-2 barrels ("спаренная ЗПУ")
        for (const off of [-1.2, 1.3]) {
          ctx.strokeStyle = pal.outline;
          ctx.lineWidth = 2.4;
          ctx.beginPath(); ctx.moveTo(5.2, -9.8 + off); ctx.lineTo(-10.5, -17.4 + off); ctx.stroke();
          ctx.strokeStyle = isFlir ? '#ffffff' : '#64748b';
          ctx.lineWidth = 1.1;
          ctx.beginPath(); ctx.moveTo(5.2, -9.8 + off); ctx.lineTo(-10.5, -17.4 + off); ctx.stroke();
        }
        drawTacticalIffMark(ctx, 5.5, 2.2, pal, 'flank');
        if (isDamaged) {
          drawVehicleDamageScars(ctx, pal, isFlir, -3.0, -1.5);
        }
        break;
      }

      case 'for': {
        // ── Mobile Pillbox / Reinforced Concrete DOT ("Мобильное укрепление / ДОТ") ──
        drawSoftShadow(ctx, 1.5, 10.2, 21.5, 9.6, 0.54);
        // Stacked burlap sandbag perimeter skirt
        for (let i = -3; i <= 3; i++) {
          const bx = i * 4.5;
          const by = 8.4 - Math.abs(i) * 1.1;
          ctx.fillStyle = isFlir ? '#4d5866' : '#a89468';
          ctx.beginPath(); ctx.ellipse(bx, by, 3.0, 1.65, 0, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = '#241e15'; ctx.lineWidth = 0.6; ctx.stroke();
        }
        // Heavy prefabricated reinforced concrete DOT blockhouse
        drawIsoBox(ctx, 0, 8.6, 14.2, 14.2, 10.2, {
          top: isFlir ? '#485462' : '#7b8084',
          left: isFlir ? '#3c4652' : '#676c70',
          right: isFlir ? '#28303a' : '#464a4f',
          edgeLight: pal.hullEdge,
          outline: pal.outline,
          outlineWidth: 1.2
        });
        // Deep shadowed armored firing embrasure + protruding heavy MG barrel
        ctx.fillStyle = isFlir ? pal.hotPrimary : '#0b0e12';
        ctx.beginPath();
        ctx.moveTo(-2.2, 0.2); ctx.lineTo(-11.8, -4.6); ctx.lineTo(-11.8, -1.6); ctx.lineTo(-2.2, 3.2);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 2.6;
        ctx.beginPath(); ctx.moveTo(-7.2, -1.5); ctx.lineTo(-18.5, -7.2); ctx.stroke();
        ctx.strokeStyle = isFlir ? '#ffffff' : '#525b64'; ctx.lineWidth = 1.2;
        ctx.beginPath(); ctx.moveTo(-7.2, -1.5); ctx.lineTo(-18.5, -7.2); ctx.stroke();
        // Timber blast cap & camo net drape over concrete roof
        ctx.fillStyle = isFlir ? 'rgba(84, 96, 110, 0.65)' : 'rgba(62, 76, 46, 0.72)';
        ctx.beginPath();
        ctx.moveTo(0, -3.5); ctx.lineTo(-12.5, -9.8); ctx.lineTo(0, -15.8); ctx.lineTo(12.5, -9.8);
        ctx.closePath();
        ctx.fill();
        drawTacticalIffMark(ctx, 7.2, -0.5, pal, 'flank');
        if (isDamaged) {
          drawVehicleDamageScars(ctx, pal, isFlir, -1.5, -6.5);
        }
        break;
      }

      case 'hel': {
        // ── Attack Helicopter (ударный вертолёт с крыльями-пилонами НУРС и ИК-выхлопом) ──
        drawSoftShadow(ctx, 3, 14.5, 19, 7.5, 0.28);
        // Stub weapon wings + rocket pods
        ctx.fillStyle = pal.hullRight;
        ctx.beginPath();
        ctx.moveTo(-7, -7); ctx.lineTo(4, -14.5); ctx.lineTo(7, -12.5); ctx.lineTo(-4, -5);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 0.85; ctx.stroke();
        // Armored gunship fuselage
        ctx.fillStyle = isFlir ? pal.hotSecondary : pal.hullLeft;
        ctx.beginPath(); ctx.ellipse(-2, -7.5, 15.0, 5.8, -0.15, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.15; ctx.stroke();
        // Tail boom + vertical tail fin + horizontal stabilizer
        ctx.strokeStyle = pal.hullRight;
        ctx.lineWidth = 3.8;
        ctx.beginPath(); ctx.moveTo(8, -9); ctx.lineTo(24.5, -14.8); ctx.stroke();
        ctx.fillStyle = pal.turretTop;
        ctx.fillRect(22, -20.0, 3.2, 7.6);
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 0.8; ctx.strokeRect(22, -20.0, 3.2, 7.6);
        // Armored tandem cockpit canopy + nose autocannon
        ctx.fillStyle = isFlir ? '#1a222c' : '#38bdf8';
        ctx.beginPath(); ctx.ellipse(-10.5, -7.2, 5.4, 2.6, -0.2, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.5;
        ctx.beginPath(); ctx.moveTo(-15.5, -4.8); ctx.lineTo(-22.5, -2.5); ctx.stroke();
        // Turbine exhaust (blazing White-Hot in FLIR)
        ctx.fillStyle = isFlir ? '#ffffff' : '#262b30';
        ctx.beginPath(); ctx.ellipse(3.5, -10.6, 4.2, 2.0, -0.15, 0, Math.PI * 2); ctx.fill();
        drawTacticalIffMark(ctx, 14.5, -12.2, pal, 'wing');
        if (isDamaged) {
          drawVehicleDamageScars(ctx, pal, isFlir, 1.5, -9.0);
        }
        break;
      }

      case 'usv': {
        // ── Unmanned Surface Vessel ("Безэкипажный катер" Magura / Sea Baby silhouette) ──
        drawSoftShadow(ctx, 1, 8.8, 18, 6.2, 0.34);
        // Stealth faceted low-profile naval drone hull
        ctx.fillStyle = isFlir ? pal.hullRight : '#1f2937';
        ctx.beginPath();
        ctx.moveTo(-17.5, 1.6); ctx.lineTo(-9.5, -3.8); ctx.lineTo(12.5, -3.2);
        ctx.lineTo(17.5, 1.0); ctx.lineTo(12.0, 5.8); ctx.lineTo(-10.5, 5.4);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.15; ctx.stroke();

        // Angled upper stealth deck
        ctx.fillStyle = isFlir ? pal.hotSecondary : '#334155';
        ctx.beginPath();
        ctx.moveTo(-14.5, 1.2); ctx.lineTo(-8.2, -2.5); ctx.lineTo(10.5, -2.2);
        ctx.lineTo(14.0, 0.8); ctx.lineTo(9.5, 3.6); ctx.lineTo(-8.5, 3.4);
        ctx.closePath();
        ctx.fill();

        // Gyro-stabilized EO/IR mast dome + flat Starlink SATCOM panel + hot waterjet stern
        ctx.fillStyle = isFlir ? '#ffffff' : '#e2e8f0';
        ctx.fillRect(3.5, -3.0, 5.2, 2.6);
        ctx.fillStyle = isFlir ? '#ffffff' : '#0f172a';
        ctx.beginPath(); ctx.arc(-4.5, -3.8, 2.6, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#cbd5e1'; ctx.lineWidth = 0.8; ctx.stroke();
        ctx.fillStyle = isFlir ? '#ffffff' : '#38bdf8';
        ctx.beginPath(); ctx.arc(-5.2, -3.8, 1.0, 0, Math.PI * 2); ctx.fill();
        // Hot waterjet stern outlet
        if (isFlir) {
          ctx.fillStyle = '#ffffff';
          ctx.fillRect(13.0, -0.8, 3.8, 2.8);
        }
        drawTacticalIffMark(ctx, -1.5, 1.8, pal, 'wing');
        if (isDamaged) {
          drawVehicleDamageScars(ctx, pal, isFlir, 2.5, 0.0);
        }
        break;
      }

      case 'crm': {
        // ── Standoff Cruise Missile ("Крылатая ракета" — Storm Shadow / Kalibr low-altitude vector) ──
        // Soft ground shadow far below skimming missile
        drawSoftShadow(ctx, 4, 15.5, 17, 5.5, 0.24);
        ctx.save();
        ctx.translate(0, -10.5);
        ctx.rotate(-0.32);
        // Swept main cruise wings + rear tail fins
        ctx.fillStyle = isFlir ? '#9cb2c8' : '#475569';
        ctx.beginPath();
        ctx.moveTo(2, -1.8); ctx.lineTo(-6, -15.5); ctx.lineTo(-10.5, -14.2); ctx.lineTo(-4.5, -1.5);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 0.9; ctx.stroke();
        ctx.beginPath();
        ctx.moveTo(2, 1.8); ctx.lineTo(-5.5, 15.0); ctx.lineTo(-10.0, 13.8); ctx.lineTo(-4.5, 1.5);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // Faceted stealth fuselage body
        ctx.fillStyle = isFlir ? pal.hotSecondary : '#334155';
        ctx.beginPath();
        ctx.moveTo(19.5, 0); ctx.lineTo(11.5, -3.4); ctx.lineTo(-16.5, -2.8);
        ctx.lineTo(-19.5, 0); ctx.lineTo(-16.5, 2.8); ctx.lineTo(11.5, 3.4);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.15; ctx.stroke();

        // Nose optical terrain-matching seeker + turbojet exhaust core (White-Hot in FLIR)
        ctx.fillStyle = isFlir ? '#ffffff' : '#0f172a';
        ctx.beginPath(); ctx.moveTo(19.5, 0); ctx.lineTo(13.5, -2.2); ctx.lineTo(13.5, 2.2); ctx.closePath(); ctx.fill();
        ctx.fillStyle = isFlir ? '#ffffff' : '#fb923c';
        ctx.fillRect(-20.2, -1.8, 3.2, 3.6);
        // Crisp faction identification band around fuselage
        ctx.fillStyle = pal.iff;
        ctx.fillRect(3.5, -3.1, 4.2, 6.2);
        ctx.fillStyle = pal.iffHi;
        ctx.fillRect(4.8, -3.1, 1.4, 6.2);
        ctx.restore();
        if (isDamaged) {
          drawVehicleDamageScars(ctx, pal, isFlir, -1.0, -10.0);
        }
        break;
      }

      case 'sat': {
        // ── Military Recon Satellite ("Спутник": золотой корпус-модуль, 2 солнечные панели и оптика) ──
        // Subtle ground orbital footprint crosshair on terrain beneath satellite
        ctx.strokeStyle = isFlir ? 'rgba(210, 228, 246, 0.35)' : pal.iff;
        ctx.globalAlpha = 0.42;
        ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.ellipse(0, 11, 13.5, 5.8, 0, 0, Math.PI * 2); ctx.stroke();
        ctx.globalAlpha = 1;

        ctx.save();
        ctx.translate(0, -14.5);
        // Twin deployed deep-navy photovoltaic solar wing arrays with silver cell grid
        const drawSolarWing = (dir) => {
          ctx.fillStyle = isFlir ? '#485666' : '#1e3a5f';
          ctx.beginPath();
          ctx.moveTo(dir * 6.5, -4.5); ctx.lineTo(dir * 25.5, -10.5);
          ctx.lineTo(dir * 25.5, -0.5); ctx.lineTo(dir * 6.5, 4.5);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.05; ctx.stroke();
          // Silver solar cell grid dividers
          ctx.strokeStyle = isFlir ? 'rgba(215, 232, 248, 0.65)' : 'rgba(147, 197, 253, 0.52)';
          ctx.lineWidth = 0.65;
          for (const u of [0.33, 0.66]) {
            const sx = dir * (6.5 + 19 * u);
            ctx.beginPath();
            ctx.moveTo(sx, -4.5 - 6 * u); ctx.lineTo(sx, 4.5 - 5 * u);
            ctx.stroke();
          }
          ctx.beginPath(); ctx.moveTo(dir * 6.5, 0); ctx.lineTo(dir * 25.5, -5.5); ctx.stroke();
        };
        drawSolarWing(-1);
        drawSolarWing(1);

        // Central gold-foil thermal satellite bus ("корпус спутника")
        drawIsoBox(ctx, 0, 5.2, 6.8, 6.8, 9.2, {
          top: isFlir ? '#ffffff' : '#eab308',
          left: isFlir ? '#cbd8e6' : '#ca8a04',
          right: isFlir ? '#7c8ea0' : '#854d0e',
          edgeLight: 'rgba(254, 249, 195, 0.6)',
          outline: pal.outline,
          outlineWidth: 1.05
        });
        // Downward optical recon telescope barrel & blue aperture lens
        ctx.fillStyle = '#1e293b';
        ctx.fillRect(-3.0, 4.8, 6.0, 5.2);
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 0.8; ctx.strokeRect(-3.0, 4.8, 6.0, 5.2);
        ctx.fillStyle = isFlir ? '#ffffff' : '#38bdf8';
        ctx.beginPath(); ctx.ellipse(0, 10.2, 2.7, 1.3, 0, 0, Math.PI * 2); ctx.fill();
        // Parabolic telemetry dish + faction marker band
        ctx.fillStyle = isFlir ? '#ffffff' : '#e2e8f0';
        ctx.beginPath(); ctx.ellipse(6.5, -8.5, 4.2, 2.4, -0.4, 0, Math.PI * 2); ctx.fill();
        drawTacticalIffMark(ctx, 0, -2.5, pal, 'turret');
        ctx.restore();
        break;
      }

      case 'bal': {
        // ── Heavy 8×8 Ballistic Missile TEL ("Искандер / ATACMS" с поднятым пусковым контейнером) ──
        drawSoftShadow(ctx, 2, 11.2, 25, 11, 0.56);
        // 4 massive oversized heavy tires along visible SE flank
        for (let i = 0; i < 4; i++) {
          const wx = -2.0 + i * 6.0;
          const wy = 11.0 - i * 3.0;
          ctx.fillStyle = isFlir ? '#2b333d' : '#14171a';
          ctx.beginPath(); ctx.ellipse(wx, wy, 3.1, 3.6, 0.22, 0, Math.PI * 2); ctx.fill();
          ctx.strokeStyle = pal.outline; ctx.lineWidth = 0.9; ctx.stroke();
          ctx.fillStyle = isFlir ? pal.hotTrack : '#584b3a';
          ctx.beginPath(); ctx.ellipse(wx, wy, 1.4, 1.7, 0.22, 0, Math.PI * 2); ctx.fill();
        }
        // Long 8×8 heavy launcher bed chassis
        drawIsoBox(ctx, -3.5, 9.0, 11.8, 25.0, 4.2, {
          top: pal.hullTop, left: pal.hullLeft, right: pal.hullRight, edgeLight: pal.hullEdge, outline: pal.outline, outlineWidth: 1.2
        });
        // Low flat wide armored TEL cab with dual windshields
        drawIsoBox(ctx, -6.5, 4.2, 10.4, 8.2, 7.6, {
          top: isFlir ? pal.hotSecondary : pal.hullTop,
          left: pal.hullLeft, right: pal.hullRight, edgeLight: pal.hullEdge, outline: pal.outline, outlineWidth: 1.15
        });
        ctx.fillStyle = '#182b3a';
        ctx.fillRect(-14.5, -2.8, 6.4, 2.6);

        // Elevated heavy ballistic missile container + white conical warhead protruding at angle!
        ctx.save();
        ctx.translate(7.5, -4.5);
        ctx.rotate(0.46);
        drawIsoBox(ctx, -4.5, 3.5, 7.6, 17.5, 7.2, {
          top: isFlir ? pal.hotPrimary : pal.turretTop,
          left: pal.turretLeft, right: pal.turretRight, edgeLight: pal.hullEdge, outline: pal.outline, outlineWidth: 1.2
        });
        // Conical ballistic missile nosecone emerging from elevated launcher
        ctx.fillStyle = isFlir ? '#ffffff' : '#e2e8f0';
        ctx.beginPath();
        ctx.moveTo(-19.5, -4.2); ctx.lineTo(-11.5, -7.8); ctx.lineTo(-11.5, -0.8);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 0.9; ctx.stroke();
        ctx.fillStyle = pal.iff;
        ctx.fillRect(-13.8, -6.6, 2.2, 4.8);
        ctx.restore();
        drawTacticalIffMark(ctx, 7.2, 1.5, pal, 'flank');
        if (isDamaged) {
          drawVehicleDamageScars(ctx, pal, isFlir, 3.0, -4.0);
        }
        break;
      }

      case 'sbm':
      default: {
        // ── Heavy Strategic Bomber ("Стратегический бомбардировщик" — стреловидные крылья + 4 двигателя) ──
        drawSoftShadow(ctx, 5, 16.5, 22, 8.5, 0.22);
        ctx.save();
        ctx.translate(0, -11.5);
        ctx.rotate(-0.24);
        // Wide swept strategic bomber wings
        ctx.fillStyle = isFlir ? '#8496a8' : pal.hullLeft;
        ctx.beginPath();
        ctx.moveTo(6, -2.6); ctx.lineTo(-11, -22.5); ctx.lineTo(-16.5, -20.5); ctx.lineTo(-4, -2.0);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.05; ctx.stroke();

        ctx.beginPath();
        ctx.moveTo(6, 2.6); ctx.lineTo(-11, 22.5); ctx.lineTo(-16.5, 20.5); ctx.lineTo(-4, 2.0);
        ctx.closePath();
        ctx.fill();
        ctx.stroke();

        // 4 underwing jet engine nacelles (blazing White-Hot in FLIR!)
        for (const [nx, ny] of [[-2, -9.5], [-7, -15.5], [-2, 9.5], [-7, 15.5]]) {
          ctx.fillStyle = isFlir ? '#ffffff' : '#1f2937';
          ctx.fillRect(nx - 3.6, ny - 1.5, 7.2, 3.0);
          ctx.strokeStyle = pal.outline; ctx.lineWidth = 0.7; ctx.strokeRect(nx - 3.6, ny - 1.5, 7.2, 3.0);
        }

        // Sleek needle-nosed fuselage + tail stabilizers
        ctx.fillStyle = isFlir ? pal.hotSecondary : pal.hullTop;
        ctx.beginPath();
        ctx.moveTo(22.5, 0); ctx.lineTo(13, -3.5); ctx.lineTo(-18, -2.5);
        ctx.lineTo(-22, -9.5); ctx.lineTo(-25, -8.5); ctx.lineTo(-21, 0);
        ctx.lineTo(-25, 8.5); ctx.lineTo(-22, 9.5); ctx.lineTo(-18, 2.5); ctx.lineTo(13, 3.5);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = pal.outline; ctx.lineWidth = 1.15; ctx.stroke();

        // Armored cockpit glazing + crisp wingtip/tail faction markings
        ctx.fillStyle = isFlir ? '#1a222c' : '#38bdf8';
        ctx.beginPath(); ctx.ellipse(13.5, 0, 3.6, 1.7, 0, 0, Math.PI * 2); ctx.fill();
        drawTacticalIffMark(ctx, -11.5, -14.5, pal, 'wing');
        drawTacticalIffMark(ctx, -11.5, 14.5, pal, 'wing');
        ctx.restore();
        if (isDamaged) {
          drawVehicleDamageScars(ctx, pal, isFlir, -2.0, -11.5);
        }
        break;
      }
    }

    // Offline directional top-left miniature specular rim & subtle faction contact bevel (0 runtime cost!)
    if (!isFlir && spriteType !== 'sat') {
      ctx.save();
      ctx.strokeStyle = pal.iff;
      ctx.globalAlpha = 0.42;
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.ellipse(0, isFootCrew ? 9.4 : 11.2, isFootCrew ? 12.5 : 17.5, isFootCrew ? 5.2 : 7.4, 0, 0.28, Math.PI - 0.28);
      ctx.stroke();
      // Top-left directional warm sunlight rim glint across upper hull/helmets
      ctx.strokeStyle = 'rgba(255, 248, 224, 0.20)';
      ctx.globalAlpha = 1;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.moveTo(-10, -10);
      ctx.quadraticCurveTo(-2, -14.5, 7, -11);
      ctx.stroke();
      ctx.restore();
    }
  });
}

// ═══════════════════════════════════════════════════════════════════════
// PRE-BAKED SOFT VFX SPRITES (Smoke, Embers, Muzzle Glow, Compact FLIR Under-Glow, Wrecks)
// ZERO runtime createRadialGradient / shadowBlur!
// ═══════════════════════════════════════════════════════════════════════

function bakeVfxSprites() {
  const makeRadialBlob = (size, stops) =>
    createSprite(size, size, size * 0.5, size * 0.5, (ctx) => {
      const r = size * 0.5;
      const g = ctx.createRadialGradient(0, 0, r * 0.08, 0, 0, r);
      for (const [off, col] of stops) g.addColorStop(off, col);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(0, 0, r, 0, Math.PI * 2); ctx.fill();
    });

  // Volumetric multi-lobe dark smoke puff
  const smokeDark = createSprite(48, 48, 24, 24, (ctx) => {
    const lobes = [[0, 0, 15], [-6.5, 3.2, 11], [6.5, 2.2, 12], [1, -6.5, 11]];
    for (const [lx, ly, r] of lobes) {
      const g = ctx.createRadialGradient(lx, ly, 1, lx, ly, r);
      g.addColorStop(0, 'rgba(14, 15, 17, 0.78)');
      g.addColorStop(0.55, 'rgba(26, 28, 32, 0.44)');
      g.addColorStop(1, 'rgba(26, 28, 32, 0)');
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(lx, ly, r, 0, Math.PI * 2); ctx.fill();
    }
  });

  // Light grey rocket exhaust / urban atmospheric haze puff
  const smokeLight = createSprite(44, 44, 22, 22, (ctx) => {
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 20);
    g.addColorStop(0, 'rgba(218, 224, 232, 0.72)');
    g.addColorStop(0.5, 'rgba(165, 175, 188, 0.34)');
    g.addColorStop(1, 'rgba(145, 155, 168, 0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, 20, 0, Math.PI * 2); ctx.fill();
  });

  // Glowing ember spark
  const emberGlow = makeRadialBlob(16, [
    [0, 'rgba(255, 244, 185, 0.98)'],
    [0.38, 'rgba(255, 122, 28, 0.85)'],
    [1, 'rgba(215, 45, 10, 0)']
  ]);

  // Warm orange-amber muzzle flash ground illumination
  const muzzleGlow = createSprite(64, 36, 32, 18, (ctx) => {
    ctx.save();
    ctx.scale(1, 0.54);
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 30);
    g.addColorStop(0, 'rgba(255, 235, 155, 0.85)');
    g.addColorStop(0.45, 'rgba(255, 145, 42, 0.46)');
    g.addColorStop(1, 'rgba(255, 95, 20, 0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, 30, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  });

  // Compact FLIR thermal ground signature strictly UNDER unit footprint (alpha <= 0.24, fits inside tile!)
  const flirUnderGlow = createSprite(36, 20, 18, 10, (ctx) => {
    ctx.save();
    ctx.scale(1, 0.52);
    const g = ctx.createRadialGradient(0, 0, 1, 0, 0, 16);
    g.addColorStop(0, 'rgba(240, 248, 255, 0.95)');
    g.addColorStop(0.55, 'rgba(210, 226, 242, 0.42)');
    g.addColorStop(1, 'rgba(180, 200, 220, 0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, 16, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  });

  // Explosion fire core
  const fireCore = makeRadialBlob(34, [
    [0, 'rgba(255, 252, 220, 0.96)'],
    [0.4, 'rgba(255, 152, 36, 0.78)'],
    [0.78, 'rgba(225, 60, 16, 0.34)'],
    [1, 'rgba(180, 28, 8, 0)']
  ]);

  // Charred wrecked armor hull decal
  const wreckArmor = createSprite(60, 38, 30, 19, (ctx) => {
    drawSoftShadow(ctx, 1.5, 4.5, 19, 8.5, 0.56);
    ctx.fillStyle = 'rgba(10, 9, 8, 0.78)';
    ctx.beginPath(); ctx.ellipse(0, 3.5, 20, 9, 0, 0, Math.PI * 2); ctx.fill();
    drawIsoBox(ctx, -1.5, 5.0, 11, 16.5, 4.5, {
      top: '#282524', left: '#1e1c1b', right: '#131211', outline: '#080808', outlineWidth: 1.0
    });
    ctx.fillStyle = 'rgba(249, 115, 22, 0.8)';
    ctx.fillRect(-3.5, -1.6, 5.5, 2.0);
  });

  // Warm amber window firelight glow for Dusk/Night ruins (pre-baked, zero runtime gradients)
  const nightFireGlow = makeRadialBlob(36, [
    [0, 'rgba(255, 224, 140, 0.92)'],
    [0.35, 'rgba(249, 128, 32, 0.55)'],
    [0.72, 'rgba(195, 58, 16, 0.18)'],
    [1, 'rgba(160, 32, 8, 0)']
  ]);

  // Wide low-drifting horizontal fog ribbon for fog_wind weather (pre-baked, zero FPS drop!)
  const fogRibbon = createSprite(140, 44, 70, 22, (ctx) => {
    ctx.save();
    ctx.scale(1, 0.32);
    const g = ctx.createRadialGradient(0, 0, 6, 0, 0, 68);
    g.addColorStop(0, 'rgba(196, 210, 224, 0.78)');
    g.addColorStop(0.52, 'rgba(176, 192, 208, 0.36)');
    g.addColorStop(1, 'rgba(165, 182, 198, 0)');
    ctx.fillStyle = g;
    ctx.beginPath(); ctx.arc(0, 0, 68, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  });

  return { smokeDark, smokeLight, emberGlow, muzzleGlow, flirUnderGlow, fireCore, wreckArmor, nightFireGlow, fogRibbon };
}

// ═══════════════════════════════════════════════════════════════════════
// PRE-BAKED PERMANENT SECTOR BATTLE-SCAR DECALS (80×80 logical, anchor 40,48)
// Drawn directly atop wounded 2.5D unit sprites on the map — ZERO FPS drop!
// ═══════════════════════════════════════════════════════════════════════

function bakeScarDecal(archetype, sectorIdx, side = 'right', isFlir = false, isKo = false) {
  return createSprite(80, 80, 40, 48, (ctx) => {
    const sootCol = isFlir ? 'rgba(10, 14, 18, 0.72)' : 'rgba(10, 8, 7, 0.82)';
    const emberOuter = isFlir ? 'rgba(255, 255, 255, 0.92)' : 'rgba(249, 115, 22, 0.94)';
    const emberInner = isFlir ? '#ffffff' : '#fef08a';
    const rScale = isKo ? 1.28 : 0.95;

    const paintBreach = (cx, cy, rx, ry) => {
      // Charred blast soot smudge around penetration
      ctx.fillStyle = sootCol;
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx * 1.65 * rScale, ry * 1.55 * rScale, -0.3, 0, Math.PI * 2);
      ctx.fill();
      // Jagged black penetration hole with molten orange-white rim
      ctx.fillStyle = '#070606';
      ctx.beginPath();
      ctx.moveTo(cx - rx * rScale, cy);
      ctx.lineTo(cx - rx * 0.4 * rScale, cy - ry * rScale);
      ctx.lineTo(cx + rx * 0.7 * rScale, cy - ry * 0.8 * rScale);
      ctx.lineTo(cx + rx * rScale, cy + ry * 0.2 * rScale);
      ctx.lineTo(cx + rx * 0.2 * rScale, cy + ry * rScale);
      ctx.lineTo(cx - rx * 0.7 * rScale, cy + ry * 0.7 * rScale);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = emberOuter;
      ctx.lineWidth = isKo ? 1.35 : 0.95;
      ctx.stroke();
      // Smoldering ember coal core
      ctx.fillStyle = emberInner;
      ctx.beginPath();
      ctx.ellipse(cx + 0.5, cy, rx * 0.34 * rScale, ry * 0.3 * rScale, 0, 0, Math.PI * 2);
      ctx.fill();
    };

    if (archetype === 'vehicle') {
      if (sectorIdx === 0) {
        // FRONT / VLD GLACIS: blasted-off frontal ERA gap + scorched penetration on nose
        paintBreach(-11.5, 1.5, 4.4, 2.8);
        // Bent jagged ERA frame scrap sticking off nose
        ctx.strokeStyle = isFlir ? '#8fa4ba' : '#3a342e';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(-15, -1); ctx.lineTo(-18.5, -3.5);
        ctx.moveTo(-10, 4); ctx.lineTo(-13, 7);
        ctx.stroke();
      } else if (sectorIdx === 1) {
        // FLANK / TRACKS / SIDE SKIRT: ripped ERA skirt panel + dangling snapped track + ember hole
        const fx = side === 'left' ? -1.5 : 7.5;
        const fy = side === 'left' ? 7.2 : 3.2;
        paintBreach(fx, fy, 4.8, 3.0);
        // Crooked peeled-down side skirt & snapped track link hanging onto ground!
        ctx.fillStyle = isFlir ? '#2d353e' : '#1b1d1f';
        ctx.beginPath();
        ctx.moveTo(fx - 4, fy + 2.5);
        ctx.lineTo(fx + 5, fy + 0.2);
        ctx.lineTo(fx + 7.5, fy + 5.8);
        ctx.lineTo(fx - 1.5, fy + 7.4);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#090a0c'; ctx.lineWidth = 0.85; ctx.stroke();
        if (isKo) {
          // Torn loose track loop lying in dirt beneath flank
          ctx.strokeStyle = '#101214';
          ctx.lineWidth = 1.8;
          ctx.beginPath();
          ctx.moveTo(fx - 6, fy + 5.2); ctx.quadraticCurveTo(fx + 2, fy + 9.2, fx + 9.5, fy + 4.2);
          ctx.stroke();
        }
      } else if (sectorIdx === 2) {
        // TURRET / OPTICS / ROOF: blown-open roof hole + crooked smoking hatch
        paintBreach(-1.5, -6.5, 4.4, 2.8);
        ctx.strokeStyle = isFlir ? '#cbd8e6' : '#262b26';
        ctx.lineWidth = 1.5;
        ctx.beginPath();
        ctx.moveTo(1.5, -9.2); ctx.lineTo(6.2, -13.8);
        ctx.stroke();
      } else {
        // REAR / MTO / ENGINE DECK: blackened oil-soot breach + bright orange-hot engine fire crack
        paintBreach(9.5, -6.8, 5.0, 3.1);
        ctx.strokeStyle = isFlir ? '#ffffff' : '#ea580c';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.moveTo(6.5, -7.8); ctx.lineTo(13.5, -5.2);
        ctx.stroke();
      }
    } else {
      // STRONGPOINT / SQUAD PERMANENT SCARS
      if (sectorIdx === 0) {
        // PARAPET / SANDBAGS: blown-open sandbag mound + spilled tan sand & blast scorch
        paintBreach(-3.5, 7.5, 4.8, 2.5);
        if (!isFlir) {
          ctx.fillStyle = 'rgba(182, 158, 110, 0.78)';
          ctx.beginPath(); ctx.ellipse(-7.5, 9.8, 4.2, 1.8, 0.2, 0, Math.PI * 2); ctx.fill();
          ctx.beginPath(); ctx.ellipse(2.2, 10.2, 3.4, 1.5, -0.2, 0, Math.PI * 2); ctx.fill();
        }
      } else if (sectorIdx === 1) {
        // MAST / ANTENNA / WEAPON: snapped bent mast leaning sideways + scorch base
        paintBreach(5.5, -10.5, 3.2, 2.2);
        ctx.strokeStyle = isFlir ? '#cbd8e6' : '#94a3b8';
        ctx.lineWidth = 1.35;
        ctx.beginPath();
        ctx.moveTo(4.5, -9.5); ctx.lineTo(15.5, -15.5); ctx.lineTo(19.5, -6.0);
        ctx.stroke();
      } else if (sectorIdx === 2) {
        // DUGOUT SHELTER: burned tattered camo net & splintered roof timbers
        paintBreach(-1.5, -3.5, 5.2, 3.2);
        ctx.strokeStyle = isFlir ? '#7c8ea0' : '#6e4e2c';
        ctx.lineWidth = 1.4;
        ctx.beginPath();
        ctx.moveTo(-6, -2); ctx.lineTo(-11, -7.5);
        ctx.moveTo(2, -4); ctx.lineTo(8, -9.5);
        ctx.stroke();
      } else {
        // FIELD AMMO / GENERATOR: charred smoking crate / cracked generator with coals
        paintBreach(11.5, 5.2, 4.2, 2.5);
      }
    }
  });
}

// ═══════════════════════════════════════════════════════════════════════
// FORTIFIED GARRISON OVERLAYS (Sandbagged windows, roof camo net, antenna /
// ATGM launch tube & tactical stronghold crest) + PERSISTENT TRACK RUTS
// ═══════════════════════════════════════════════════════════════════════

function bakeGarrisonOverlay(kind, faction = 'blue', isFlir = false) {
  const pal = getHdFactionPalette(faction, isFlir);
  const isRuins = kind === 'ruins';
  return createSprite(100, 112, 50, 86, (ctx) => {
    const bagCol = isFlir ? '#525f6d' : '#b29d6e';
    const bagOutline = '#241e15';

    if (isRuins) {
      // Sandbagged firing breastwork + camouflaged tarp + comms mast tucked into ruin walls
      const bags = [[-13, -4], [-9, -2.5], [-5, -1], [5, -1.5], [9, -3], [13, -4.5]];
      for (const [bx, by] of bags) {
        ctx.fillStyle = bagCol;
        ctx.beginPath(); ctx.ellipse(bx, by, 2.8, 1.5, 0, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = bagOutline; ctx.lineWidth = 0.6; ctx.stroke();
      }
      // Draped woodland camo net over corner
      ctx.fillStyle = isFlir ? 'rgba(92, 106, 120, 0.72)' : 'rgba(66, 84, 48, 0.8)';
      ctx.beginPath();
      ctx.moveTo(-14, -13); ctx.lineTo(0, -17); ctx.lineTo(10, -11); ctx.lineTo(-4, -8);
      ctx.closePath();
      ctx.fill();
      // Extended whip radio antenna + faction fortress chevron
      ctx.strokeStyle = isFlir ? '#ffffff' : '#e2e8f0';
      ctx.lineWidth = 1.15;
      ctx.beginPath(); ctx.moveTo(9, -12); ctx.lineTo(9, -27); ctx.stroke();
      ctx.fillStyle = pal.iff;
      ctx.beginPath(); ctx.moveTo(9, -27); ctx.lineTo(17, -24.5); ctx.lineTo(9, -22); ctx.closePath(); ctx.fill();
      return;
    }

    // ── Garrisoned Building Stronghold ("дом-крепость") ──
    const winBags = [
      // Lower & upper SW sunlit windows packed with sandbags
      [-15.5, -6.5], [-9.2, -3.5], [-3.8, -0.8],
      [-15.5, -15.5], [-9.2, -12.5], [-3.8, -9.8],
      // SE shaded windows packed with sandbags
      [4.5, -1.2], [10.5, -4.2], [15.2, -6.8],
      [4.5, -10.2], [10.5, -13.2]
    ];
    for (const [bx, by] of winBags) {
      ctx.fillStyle = bagCol;
      ctx.beginPath(); ctx.ellipse(bx, by, 2.6, 1.35, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = bagOutline; ctx.lineWidth = 0.55; ctx.stroke();
    }

    // Rooftop draped tactical camouflage netting ("маскировочная сетка на крыше")
    ctx.fillStyle = isFlir ? 'rgba(84, 98, 112, 0.72)' : 'rgba(58, 76, 44, 0.82)';
    ctx.beginPath();
    ctx.moveTo(0, -25); ctx.lineTo(-17, -33.5); ctx.lineTo(-2, -41.5); ctx.lineTo(14, -33);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = isFlir ? 'rgba(165, 182, 200, 0.45)' : 'rgba(28, 38, 22, 0.65)';
    ctx.lineWidth = 0.7;
    ctx.stroke();

    // Rooftop fortified sandbag firing nest
    for (let i = -2; i <= 2; i++) {
      const sx = i * 4.2;
      const sy = -24.5 - Math.abs(i) * 1.9;
      ctx.fillStyle = bagCol;
      ctx.beginPath(); ctx.ellipse(sx, sy, 2.7, 1.4, 0, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = bagOutline; ctx.lineWidth = 0.55; ctx.stroke();
    }

    // Role-specific rooftop weapon / comms signature!
    if (kind === 'atgm') {
      // Protruding ATGM launch tube & tripod on roof/upper window ("труба ПТРК")
      ctx.strokeStyle = '#0f1419';
      ctx.lineWidth = 3.2;
      ctx.beginPath(); ctx.moveTo(-4, -29); ctx.lineTo(-17, -34.5); ctx.stroke();
      ctx.strokeStyle = isFlir ? '#ffffff' : '#657a52';
      ctx.lineWidth = 1.8;
      ctx.beginPath(); ctx.moveTo(-4, -29); ctx.lineTo(-17, -34.5); ctx.stroke();
      ctx.fillStyle = isFlir ? '#ffffff' : '#ea580c';
      ctx.fillRect(-18.5, -35.8, 2.6, 2.6);
    } else if (kind === 'uav') {
      // Extended high-gain UAV directional patch-antenna mast on roof ("выносная антенна БПЛА")
      ctx.strokeStyle = isFlir ? '#ffffff' : '#e2e8f0';
      ctx.lineWidth = 1.25;
      ctx.beginPath(); ctx.moveTo(5, -31); ctx.lineTo(5, -49); ctx.stroke();
      ctx.fillStyle = isFlir ? '#ffffff' : '#38bdf8';
      ctx.fillRect(1.5, -52, 7, 3.8);
      ctx.strokeStyle = '#0e1318'; ctx.lineWidth = 0.7; ctx.strokeRect(1.5, -52, 7, 3.8);
    } else {
      // Extended tactical whip comms mast + heavy rooftop firing slit
      ctx.strokeStyle = isFlir ? '#ffffff' : '#cbd5e1';
      ctx.lineWidth = 1.15;
      ctx.beginPath(); ctx.moveTo(8, -30); ctx.lineTo(8, -48); ctx.stroke();
      ctx.fillStyle = pal.iff;
      ctx.beginPath(); ctx.moveTo(8, -48); ctx.lineTo(17.5, -45.2); ctx.lineTo(8, -42.5); ctx.closePath(); ctx.fill();
    }

    // Crisp illuminated stronghold crest shield badge on upper corner ("индикатор гарнизона")
    const sx = -14;
    const sy = -36;
    ctx.fillStyle = '#0a1017';
    ctx.beginPath();
    ctx.moveTo(sx, sy - 6); ctx.lineTo(sx + 5.5, sy - 4); ctx.lineTo(sx + 5.5, sy + 1.5);
    ctx.lineTo(sx, sy + 5.5); ctx.lineTo(sx - 5.5, sy + 1.5); ctx.lineTo(sx - 5.5, sy - 4);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = pal.iff;
    ctx.lineWidth = 1.35;
    ctx.stroke();
    // Little fortress battlements glyph inside shield
    ctx.fillStyle = pal.iffHi;
    ctx.fillRect(sx - 3, sy - 1.5, 6, 3.4);
    ctx.fillRect(sx - 3, sy - 3.2, 1.5, 1.8);
    ctx.fillRect(sx - 0.75, sy - 3.2, 1.5, 1.8);
    ctx.fillRect(sx + 1.5, sy - 3.2, 1.5, 1.8);
  });
}

/**
 * Persistent battlefield movement ruts ("отпечатки танковых гусениц и грязной колёсной колеи").
 */
function bakeTrackRutDecal(axis = 'x', isTracked = true, isFlir = false) {
  return createSprite(72, 42, 36, 21, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW - 1, HH - 0.5);
    ctx.clip();

    const segs =
      axis === 'x'
        ? [[-22, -11, 22, 11]]
        : axis === 'y'
          ? [[22, -11, -22, 11]]
          : [[-22, -11, 0, 0], [0, 0, -22, 11]];

    const baseCol = isFlir
      ? 'rgba(12, 16, 20, 0.52)'
      : isTracked
        ? 'rgba(26, 19, 12, 0.62)'
        : 'rgba(38, 28, 18, 0.48)';
    const rimCol = isFlir
      ? 'rgba(66, 76, 88, 0.25)'
      : 'rgba(104, 84, 58, 0.34)';

    for (const [x1, y1, x2, y2] of segs) {
      const dx = x2 - x1;
      const dy = y2 - y1;
      const len = Math.hypot(dx, dy) || 1;
      const nx = -dy / len;
      const ny = dx / len;
      const trackSpread = isTracked ? 5.2 : 4.2;
      const width = isTracked ? 3.2 : 1.9;

      for (const side of [-1, 1]) {
        const ox = nx * trackSpread * side;
        const oy = ny * trackSpread * side;
        // Pressed mud shoulder lip
        ctx.strokeStyle = rimCol;
        ctx.lineWidth = width + 1.5;
        ctx.beginPath(); ctx.moveTo(x1 + ox, y1 + oy - 0.4); ctx.lineTo(x2 + ox, y2 + oy - 0.4); ctx.stroke();
        // Dark rut groove
        ctx.strokeStyle = baseCol;
        ctx.lineWidth = width;
        ctx.beginPath(); ctx.moveTo(x1 + ox, y1 + oy); ctx.lineTo(x2 + ox, y2 + oy); ctx.stroke();

        // Heavy tank tread cleat teeth marks
        if (isTracked) {
          ctx.strokeStyle = isFlir ? 'rgba(8, 10, 14, 0.6)' : 'rgba(16, 11, 7, 0.58)';
          ctx.lineWidth = 0.85;
          for (let u = 0.1; u <= 0.9; u += 0.13) {
            const cx = x1 + dx * u + ox;
            const cy = y1 + dy * u + oy;
            ctx.beginPath();
            ctx.moveTo(cx - nx * 1.8, cy - ny * 1.8);
            ctx.lineTo(cx + nx * 1.8, cy + ny * 1.8);
            ctx.stroke();
          }
        }
      }
    }
    ctx.restore();
  });
}

// ═══════════════════════════════════════════════════════════════════════
// PUBLIC HD ATLAS MANAGER (Memoized per weather + FLIR, O(1) drawImage blits)
// ═══════════════════════════════════════════════════════════════════════

export class HdAtlasManager {
  constructor() {
    this._weatherCache = new Map();
    this._units = new Map();
    this._supplyHubs = new Map();
    this._scars = new Map();
    this._garrisons = new Map();
    this._trackRuts = new Map();
    this._vfx = null;
    this._ready = false;
  }

  ensureReady(weather = 'clear') {
    if (typeof document === 'undefined') return false;
    if (!this._vfx) {
      this._vfx = bakeVfxSprites();
    }
    if (!this._weatherCache.has(weather)) {
      this._bakeWeatherPack(weather);
    }
    this._ready = true;
    return true;
  }

  _bakeWeatherPack(weather) {
    // 16 base road masks + 4 roadside clutter/checkpoint variants (car, hedgehog/block, pole, FBS checkpoint)
    const roadClean = Array.from({ length: 16 }, (_, mask) => bakeGroundRoad(weather, mask, 0));
    const roadClutter1 = Array.from({ length: 16 }, (_, mask) => bakeGroundRoad(weather, mask, 1));
    const roadClutter2 = Array.from({ length: 16 }, (_, mask) => bakeGroundRoad(weather, mask, 2));
    const roadClutter3 = Array.from({ length: 16 }, (_, mask) => bakeGroundRoad(weather, mask, 3));
    const roadClutter4 = Array.from({ length: 16 }, (_, mask) => bakeGroundRoad(weather, mask, 4));

    const pack = {
      grass: [0, 1, 2, 3].map((v) => bakeGroundGrass(weather, v)),
      fortifiedGrass: [0, 1, 2, 3].map((v) => bakeFortifiedGrass(weather, v)),
      industrialGround: [0, 1, 2, 3].map((v) => bakeIndustrialGround(weather, v)),
      road: roadClean,
      roadClutter: [roadClean, roadClutter1, roadClutter2, roadClutter3, roadClutter4],
      water: [0, 1, 2, 3].map((v) => bakeGroundWater(weather, v, false)),
      waterShore: [0, 1, 2, 3].map((v) => bakeGroundWater(weather, v, true)),
      bridgeX: bakeGroundBridge(weather, true, 'concrete', 0),
      bridgeY: bakeGroundBridge(weather, false, 'concrete', 0),
      bridgeConcreteX: [0, 1].map((v) => bakeGroundBridge(weather, true, 'concrete', v)),
      bridgeConcreteY: [0, 1].map((v) => bakeGroundBridge(weather, false, 'concrete', v)),
      bridgePontoonX: [0, 1].map((v) => bakeGroundBridge(weather, true, 'pontoon', v)),
      bridgePontoonY: [0, 1].map((v) => bakeGroundBridge(weather, false, 'pontoon', v)),
      brokenBridgeX: bakeBrokenBridge(weather, true),
      brokenBridgeY: bakeBrokenBridge(weather, false),
      crater: [0, 1, 2, 3].map((v) => bakeGroundCrater(weather, v)),
      trench: [0, 1, 2, 3].map((v) => bakeGroundTrench(weather, v)),
      ruins: [0, 1, 2, 3].map((v) => bakeGroundRuins(weather, v)),
      forestBase: [0, 1, 2].map((v) => bakeGroundForestBase(weather, v)),
      forestBaseScorched: bakeGroundForestScorchedBase(weather),
      urbanBase: [0, 1, 2].map((v) => bakeGroundUrbanBase(weather, v)),
      mineVisible: [0, 1, 2].map((v) => bakeGroundMinefield(weather, true, v)),
      mineHidden: bakeGroundMinefield(weather, false, 0),
      coverFg: {
        trench: bakeCoverForeground(weather, 'trench'),
        crater: bakeCoverForeground(weather, 'crater'),
        ruins: bakeCoverForeground(weather, 'ruins')
      },
      buildingIntact: [0, 1, 2, 3].map((v) => bakeBuilding(weather, v, false)),
      buildingDamaged: [0, 1, 2, 3].map((v) => bakeBuilding(weather, v, true)),
      hangar: [0, 1, 2, 3].map((v) => bakeWarehouseHangar(weather, v)),
      industrialFeature: [0, 1, 2, 3].map((v) => bakeIndustrialFeature(weather, v)),
      forest: [0, 1, 2, 3].map((v) => bakeForestCluster(weather, v)),
      forestScorched: [0, 1].map((v) => bakeForestScorched(weather, v)),
      bunker: bakeFieldBunker(weather)
    };
    this._weatherCache.set(weather, pack);
  }

  getWeatherPack(weather = 'clear') {
    this.ensureReady(weather);
    return this._weatherCache.get(weather);
  }

  getUnitSprite(spriteType, faction = 'blue', isFlir = false, isDamaged = false) {
    if (typeof document === 'undefined') return null;
    const key = `${spriteType}:${faction}:${isFlir ? 'flir' : 'opt'}:${isDamaged ? 'dmg' : 'ok'}`;
    let sp = this._units.get(key);
    if (!sp) {
      sp = bakeUnitSprite(spriteType, faction, isFlir, isDamaged);
      this._units.set(key, sp);
    }
    return sp;
  }

  getSupplyHubSprite(faction = 'blue', isFlir = false) {
    if (typeof document === 'undefined') return null;
    const key = `${faction}:${isFlir ? 'flir' : 'opt'}`;
    let sp = this._supplyHubs.get(key);
    if (!sp) {
      sp = bakeSupplyHub(faction, isFlir);
      this._supplyHubs.set(key, sp);
    }
    return sp;
  }

  getScarDecal(archetype, sectorIdx, side = 'right', isFlir = false, isKo = false) {
    if (typeof document === 'undefined') return null;
    const key = `${archetype}:${sectorIdx}:${side}:${isFlir ? 'flir' : 'opt'}:${isKo ? 'ko' : 'dmg'}`;
    let sp = this._scars.get(key);
    if (!sp) {
      sp = bakeScarDecal(archetype, sectorIdx, side, isFlir, isKo);
      this._scars.set(key, sp);
    }
    return sp;
  }

  getGarrisonOverlay(kind = 'inf', faction = 'blue', isFlir = false) {
    if (typeof document === 'undefined') return null;
    const key = `${kind}:${faction}:${isFlir ? 'flir' : 'opt'}`;
    let sp = this._garrisons.get(key);
    if (!sp) {
      sp = bakeGarrisonOverlay(kind, faction, isFlir);
      this._garrisons.set(key, sp);
    }
    return sp;
  }

  getTrackRutDecal(axis = 'x', isTracked = true, isFlir = false) {
    if (typeof document === 'undefined') return null;
    const key = `${axis}:${isTracked ? 'tr' : 'wh'}:${isFlir ? 'flir' : 'opt'}`;
    let sp = this._trackRuts.get(key);
    if (!sp) {
      sp = bakeTrackRutDecal(axis, isTracked, isFlir);
      this._trackRuts.set(key, sp);
    }
    return sp;
  }

  getVfx() {
    if (!this._vfx && typeof document !== 'undefined') {
      this._vfx = bakeVfxSprites();
    }
    return this._vfx;
  }

  blit(ctx, sprite, x = 0, y = 0, alpha = 1) {
    if (!sprite) return;
    if (alpha !== 1) {
      const prev = ctx.globalAlpha;
      ctx.globalAlpha = prev * alpha;
      ctx.drawImage(sprite.canvas, x - sprite.ax, y - sprite.ay, sprite.w, sprite.h);
      ctx.globalAlpha = prev;
    } else {
      ctx.drawImage(sprite.canvas, x - sprite.ax, y - sprite.ay, sprite.w, sprite.h);
    }
  }

  /**
   * Animated aerial drone / helicopter rotor overlay drawn sharply above pre-baked operator base.
   * For fpv_fiber, draws a thin gleaming optical-fiber specular glint curving from spool to quadcopter.
   */
  drawAnimatedUnitOverlay(ctx, spriteType, faction, timeMs, isFlir = false) {
    const tSec = timeMs * 0.001;
    const bob = Math.sin(tSec * 4.4) * 1.6;
    const rot = tSec * 18;

    if (spriteType === 'fpv' || spriteType === 'fpv_fiber') {
      const isFiber = spriteType === 'fpv_fiber';
      const dx = isFiber ? 3.8 : 0;
      const dy = -19 + bob;

      // Thin gleaming specular optical-fiber line ("тонкий световой блик лески")
      if (isFiber) {
        ctx.strokeStyle = isFlir ? 'rgba(235, 248, 255, 0.85)' : 'rgba(224, 244, 255, 0.94)';
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.moveTo(11.2, 3.4);
        ctx.quadraticCurveTo(11.5, -9, dx, dy + 2.0);
        ctx.stroke();
        // Traveling specular light bead sliding along the fiber thread
        const gl = (tSec * 0.85) % 1;
        const gx = (1 - gl) * (1 - gl) * 11.2 + 2 * (1 - gl) * gl * 11.5 + gl * gl * dx;
        const gy = (1 - gl) * (1 - gl) * 3.4 + 2 * (1 - gl) * gl * -9 + gl * gl * (dy + 2.0);
        ctx.fillStyle = '#ffffff';
        ctx.beginPath(); ctx.arc(gx, gy, 1.35, 0, Math.PI * 2); ctx.fill();
      } else {
        const wave = (tSec * 1.4) % 1;
        ctx.strokeStyle = `rgba(250, 204, 21, ${(0.55 * (1 - wave)).toFixed(2)})`;
        ctx.lineWidth = 0.9;
        ctx.beginPath(); ctx.arc(13, -14, 3 + wave * 5, -2.5, -0.6); ctx.stroke();
      }

      // Crisp carbon X-frame + slung warhead ("подвешенный боеприпас") + motion-blurred rotors
      ctx.strokeStyle = '#0e1318';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(dx - 6.8, dy - 3.0); ctx.lineTo(dx + 6.8, dy + 3.0);
      ctx.moveTo(dx - 6.8, dy + 3.0); ctx.lineTo(dx + 6.8, dy - 3.0);
      ctx.stroke();

      ctx.fillStyle = isFlir ? '#ffffff' : isFiber ? '#38bdf8' : '#475569';
      ctx.fillRect(dx - 4.0, dy - 1.8, 8.0, 3.6);
      ctx.strokeStyle = '#0c1014';
      ctx.lineWidth = 0.7;
      ctx.strokeRect(dx - 4.0, dy - 1.8, 8.0, 3.6);

      // Slung PG-7 warhead cylinder under frame
      ctx.fillStyle = isFlir ? '#cbd8e6' : isFiber ? '#d97706' : '#dc2626';
      ctx.fillRect(dx - 3.0, dy + 1.8, 6.0, 2.4);
      ctx.fillStyle = isFlir ? '#ffffff' : '#9ca3af';
      ctx.fillRect(dx + 2.8, dy + 2.2, 1.5, 1.6);

      // Spinning rotors with crisp motion blur arc
      const rotorCol = isFlir ? 'rgba(235, 246, 255, 0.88)' : isFiber ? 'rgba(125, 211, 252, 0.9)' : 'rgba(226, 232, 240, 0.85)';
      ctx.strokeStyle = rotorCol;
      ctx.lineWidth = 1.05;
      const arms = [[dx - 6.8, dy - 3.0], [dx + 6.8, dy - 3.0], [dx - 6.8, dy + 3.0], [dx + 6.8, dy + 3.0]];
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.arc(arms[i][0], arms[i][1], 3.0, rot + i, rot + i + 2.6);
        ctx.stroke();
      }
      return;
    }

    if (spriteType === 'rec') {
      // Twin-boom fixed-wing reconnaissance UAV (Orlan / Leleka silhouette) + optics glint
      const dy = -20.5 + bob * 0.8;
      ctx.fillStyle = isFlir ? '#ffffff' : '#cbd5e1';
      ctx.beginPath();
      ctx.moveTo(-13.5, dy + 0.5); ctx.lineTo(0, dy - 4.2); ctx.lineTo(13.5, dy + 0.5);
      ctx.lineTo(9.5, dy + 2.2); ctx.lineTo(0, dy + 0.2); ctx.lineTo(-9.5, dy + 2.2);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#0f141a'; ctx.lineWidth = 0.85; ctx.stroke();
      // Fuselage pod & twin tail booms
      ctx.strokeStyle = '#1e293b'; ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(-3.5, dy + 0.5); ctx.lineTo(-3.5, dy + 6.2);
      ctx.moveTo(3.5, dy + 0.5); ctx.lineTo(3.5, dy + 6.2);
      ctx.moveTo(-4.5, dy + 6.2); ctx.lineTo(4.5, dy + 6.2);
      ctx.stroke();
      ctx.fillStyle = '#4ade80';
      ctx.beginPath(); ctx.arc(0, dy - 1.2, 1.5, 0, Math.PI * 2); ctx.fill();
      return;
    }

    if (spriteType === 'bmb') {
      // Heavy 6-rotor "Baba Yaga" hexacopter with visibly slung finned 82mm mortar bombs
      const dy = -20.5 + bob;
      ctx.strokeStyle = '#0e1318';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.moveTo(-11, dy); ctx.lineTo(11, dy);
      ctx.moveTo(-7.5, dy - 4.8); ctx.lineTo(7.5, dy + 4.8);
      ctx.moveTo(-7.5, dy + 4.8); ctx.lineTo(7.5, dy - 4.8);
      ctx.stroke();
      ctx.fillStyle = isFlir ? '#ffffff' : '#334155';
      ctx.fillRect(-5.5, dy - 2.3, 11, 4.6);
      // Twin finned 82mm mortar bombs slung under belly
      for (const bx of [-3.2, 1.2]) {
        ctx.fillStyle = isFlir ? '#dce8f5' : '#f59e0b';
        ctx.fillRect(bx, dy + 2.2, 2.2, 4.2);
        ctx.fillStyle = isFlir ? '#ffffff' : '#dc2626';
        ctx.fillRect(bx - 0.5, dy + 5.8, 3.2, 1.1);
      }
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.88)';
      ctx.lineWidth = 1.05;
      for (const [rx, ry] of [[-11, dy], [11, dy], [-7.5, dy - 4.8], [7.5, dy - 4.8], [-7.5, dy + 4.8], [7.5, dy + 4.8]]) {
        ctx.beginPath(); ctx.arc(rx, ry, 3.1, rot, rot + 2.6); ctx.stroke();
      }
      return;
    }

    if (spriteType === 'aid') {
      // Cruciform double-X-wing Lancet-style AI autonomous loitering drone + red AI lock glint
      const dy = -19.5 + bob;
      ctx.fillStyle = isFlir ? '#ffffff' : '#475569';
      // Forward X-wings + rear X-stabilizers
      ctx.beginPath();
      ctx.moveTo(4, dy - 1.2); ctx.lineTo(-2.5, dy - 7.8); ctx.lineTo(-5.5, dy - 6.8); ctx.lineTo(0.2, dy - 1.0);
      ctx.lineTo(-5.5, dy + 6.8); ctx.lineTo(-2.5, dy + 7.8); ctx.lineTo(4, dy + 1.2);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#0e1318'; ctx.lineWidth = 0.85; ctx.stroke();
      // Sleek tubular fuselage + red AI electro-optical seeker nose
      ctx.fillStyle = isFlir ? '#dce8f5' : '#64748b';
      ctx.fillRect(-10.5, dy - 1.5, 19.5, 3.0);
      ctx.strokeStyle = '#0e1318'; ctx.lineWidth = 0.75; ctx.strokeRect(-10.5, dy - 1.5, 19.5, 3.0);
      const pulse = 0.55 + 0.45 * Math.sin(tSec * 6.5);
      ctx.fillStyle = `rgba(239, 68, 68, ${pulse.toFixed(2)})`;
      ctx.beginPath(); ctx.arc(9.4, dy, 2.0, 0, Math.PI * 2); ctx.fill();
      return;
    }

    if (spriteType === 'usv') {
      // Dynamic animated white foaming V-shaped wake trail on water ("пенный кильватерный след на воде")
      const ph = (tSec * 1.8) % 1;
      ctx.save();
      // Twin frothy V-wake ribbons trailing astern (+x, +y)
      ctx.strokeStyle = isFlir ? 'rgba(210, 228, 246, 0.52)' : 'rgba(224, 244, 255, 0.78)';
      ctx.lineWidth = 1.55;
      ctx.beginPath();
      ctx.moveTo(14.5, 1.2); ctx.lineTo(25.5, -2.5);
      ctx.moveTo(14.5, 2.6); ctx.lineTo(25.0, 7.6);
      ctx.stroke();
      // Animated stern waterjet foam chevrons drifting backward
      for (let i = 0; i < 3; i++) {
        const u = (ph + i * 0.33) % 1;
        const fx = 15.0 + u * 13.5;
        const fy = 2.0 + u * 0.8;
        const alpha = (1 - u) * (isFlir ? 0.42 : 0.72);
        ctx.strokeStyle = `rgba(235, 248, 255, ${alpha.toFixed(2)})`;
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.ellipse(fx, fy, 2.0 + u * 3.8, 1.2 + u * 2.2, 0, -1.1, 1.1);
        ctx.stroke();
      }
      ctx.restore();
      return;
    }

    if (spriteType === 'rer_station') {
      // Rotating amber direction-finding radar sweep tick atop Adcock circular DF array
      const sweep = tSec * 2.8;
      const sx = 5.4 + Math.cos(sweep) * 9.5;
      const sy = -24.2 + Math.sin(sweep) * 3.8;
      ctx.strokeStyle = isFlir ? 'rgba(255, 255, 255, 0.78)' : 'rgba(251, 191, 36, 0.85)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(5.4, -24.2); ctx.lineTo(sx, sy);
      ctx.stroke();
      ctx.fillStyle = isFlir ? '#ffffff' : '#fde047';
      ctx.beginPath(); ctx.arc(sx, sy, 1.5, 0, Math.PI * 2); ctx.fill();
      return;
    }

    if (spriteType === 'ew') {
      const wave = (tSec * 1.5) % 1;
      ctx.strokeStyle = isFlir
        ? `rgba(230, 242, 255, ${(0.55 * (1 - wave)).toFixed(2)})`
        : `rgba(192, 132, 252, ${(0.65 * (1 - wave)).toFixed(2)})`;
      ctx.lineWidth = 1.1;
      ctx.beginPath(); ctx.arc(3.0, -22.5, 4 + wave * 9, -2.5, -0.6); ctx.stroke();
      return;
    }

    if (spriteType === 'crm') {
      // Glowing turbojet flame flicker + high-speed exhaust streak
      const flk = 0.75 + 0.25 * Math.sin(tSec * 28);
      ctx.strokeStyle = isFlir ? 'rgba(255, 255, 255, 0.78)' : 'rgba(251, 146, 60, 0.82)';
      ctx.lineWidth = 2.2 * flk;
      ctx.beginPath(); ctx.moveTo(-18.5, -4.2); ctx.lineTo(-28.5, -0.8); ctx.stroke();
      ctx.strokeStyle = 'rgba(241, 245, 249, 0.35)';
      ctx.lineWidth = 1.4;
      ctx.beginPath(); ctx.moveTo(-22, -3.0); ctx.lineTo(-34, 1.2); ctx.stroke();
      return;
    }

    if (spriteType === 'sat') {
      // Animated orbital nadir recon scan cone pulse
      const pulse = (tSec * 0.9) % 1;
      ctx.strokeStyle = isFlir
        ? `rgba(225, 242, 255, ${(0.55 * (1 - pulse)).toFixed(2)})`
        : `rgba(56, 189, 248, ${(0.62 * (1 - pulse)).toFixed(2)})`;
      ctx.lineWidth = 1.0;
      ctx.beginPath(); ctx.ellipse(0, 11, 4 + pulse * 13, 1.8 + pulse * 5.6, 0, 0, Math.PI * 2); ctx.stroke();
      return;
    }

    if (spriteType === 'sbm') {
      // Twin faint high-altitude contrails streaming behind swept engines
      ctx.strokeStyle = isFlir ? 'rgba(235, 246, 255, 0.38)' : 'rgba(226, 232, 240, 0.34)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(-12, -18); ctx.lineTo(-30, -13.5);
      ctx.moveTo(-8, -1); ctx.lineTo(-27, 3.6);
      ctx.stroke();
      return;
    }

    if (spriteType === 'hel') {
      ctx.strokeStyle = isFlir ? 'rgba(240, 248, 255, 0.72)' : 'rgba(226, 232, 240, 0.65)';
      ctx.lineWidth = 1.65;
      ctx.beginPath(); ctx.ellipse(-1, -14.5, 18.5, 5.6, 0, rot, rot + Math.PI * 1.4); ctx.stroke();
      ctx.beginPath(); ctx.ellipse(-1, -14.5, 18.5, 5.6, 0, rot + Math.PI, rot + Math.PI * 2.2); ctx.stroke();
    }
  }
}

export const hdAtlas = new HdAtlasManager();

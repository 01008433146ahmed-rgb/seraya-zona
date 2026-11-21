// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Pre-Baked 2.5D HD Isometric Asset Atlas
// Procedural Mulberry32 PRNG textures + multi-layer isometric 2.5D sprites.
// Baked ONCE into supersampled offscreen canvases (scale = 2x).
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

function isoDiamondPath(ctx, hw = HW + 0.5, hh = HH + 0.3) {
  ctx.beginPath();
  ctx.moveTo(0, -hh);
  ctx.lineTo(hw, 0);
  ctx.lineTo(0, hh);
  ctx.lineTo(-hw, 0);
  ctx.closePath();
}

/**
 * Soft pre-baked elliptical drop shadow using layered alpha (ZERO shadowBlur).
 */
function drawSoftShadow(ctx, cx, cy, rx, ry, maxAlpha = 0.42) {
  const layers = [
    [1.18, maxAlpha * 0.28],
    [1.0, maxAlpha * 0.48],
    [0.74, maxAlpha * 0.72]
  ];
  for (const [m, a] of layers) {
    ctx.fillStyle = `rgba(6, 9, 12, ${a.toFixed(3)})`;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx * m, ry * m, 0, 0, Math.PI * 2);
    ctx.fill();
  }
}

/**
 * Draw an isometric 3D box aligned with the 2:1 grid axes (NW light, SE shadow).
 * Origin (ox, oy) is the bottom-front corner (lowest point of box).
 * lenSW extends toward (-2, -1), lenSE extends toward (+2, -1), h extends upward (-y).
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

  // Top face (warmest NW light)
  ctx.fillStyle = colors.top;
  ctx.beginPath();
  ctx.moveTo(pB[0], pB[1] - h);
  ctx.lineTo(pL[0], pL[1] - h);
  ctx.lineTo(pT[0], pT[1] - h);
  ctx.lineTo(pR[0], pR[1] - h);
  ctx.closePath();
  ctx.fill();

  // Left / SW face (sunlit midtone)
  ctx.fillStyle = colors.left;
  ctx.beginPath();
  ctx.moveTo(pL[0], pL[1] - h);
  ctx.lineTo(pB[0], pB[1] - h);
  ctx.lineTo(pB[0], pB[1]);
  ctx.lineTo(pL[0], pL[1]);
  ctx.closePath();
  ctx.fill();

  // Right / SE face (deeper shadow)
  ctx.fillStyle = colors.right;
  ctx.beginPath();
  ctx.moveTo(pB[0], pB[1] - h);
  ctx.lineTo(pR[0], pR[1] - h);
  ctx.lineTo(pR[0], pR[1]);
  ctx.lineTo(pB[0], pB[1]);
  ctx.closePath();
  ctx.fill();

  // Crisp top-left light edge highlight
  if (colors.edgeLight) {
    ctx.strokeStyle = colors.edgeLight;
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(pL[0], pL[1] - h);
    ctx.lineTo(pT[0], pT[1] - h);
    ctx.lineTo(pR[0], pR[1] - h);
    ctx.stroke();
  }
  if (colors.outline) {
    ctx.strokeStyle = colors.outline;
    ctx.lineWidth = 0.65;
    ctx.beginPath();
    ctx.moveTo(pL[0], pL[1] - h);
    ctx.lineTo(pL[0], pL[1]);
    ctx.lineTo(pB[0], pB[1]);
    ctx.lineTo(pR[0], pR[1]);
    ctx.lineTo(pR[0], pR[1] - h);
    ctx.stroke();
  }

  return { pB, pL, pR, pT };
}

function getHdFactionPalette(faction) {
  if (faction === 'red') {
    return {
      hullTop: '#6b5344',
      hullLeft: '#584336',
      hullRight: '#3c2d24',
      hullEdge: 'rgba(235, 200, 175, 0.35)',
      turretTop: '#765c4b',
      turretLeft: '#5f493b',
      turretRight: '#403026',
      era: '#4f3f33',
      eraHi: '#826b58',
      uniform: '#614a3b',
      uniformDark: '#3f3026',
      helmet: '#4e3c30',
      vest: '#2b2420',
      canvasTop: '#6a5b42',
      canvasLeft: '#564934',
      canvasRight: '#3e3424',
      iff: '#ef4444',
      iffHi: '#fca5a5',
      stripe: '#e11d48'
    };
  }
  return {
    hullTop: '#5b724f',
    hullLeft: '#495d3f',
    hullRight: '#31402a',
    hullEdge: 'rgba(215, 235, 205, 0.35)',
    turretTop: '#667f58',
    turretLeft: '#516746',
    turretRight: '#36462e',
    era: '#46593c',
    eraHi: '#789469',
    uniform: '#526846',
    uniformDark: '#34442c',
    helmet: '#3d4f36',
    vest: '#262d27',
    canvasTop: '#5f6c47',
    canvasLeft: '#4d5839',
    canvasRight: '#374029',
    iff: '#38bdf8',
    iffHi: '#bae6fd',
    stripe: '#2563eb'
  };
}

// ═══════════════════════════════════════════════════════════════════════
// GROUND TILE BAKERS (2.5D HD Terrain with PRNG grit, ruts, cracks, leaves)
// ═══════════════════════════════════════════════════════════════════════

function paintHdSoilBase(ctx, weather, rng, opts = {}) {
  const { darker = false, trackRuts = false, urbanDust = false } = opts;
  const g = ctx.createLinearGradient(-HW, -HH, HW, HH);

  if (weather === 'winter_frost') {
    if (urbanDust) {
      g.addColorStop(0, '#7c8791');
      g.addColorStop(0.5, '#6a757f');
      g.addColorStop(1, '#58626b');
    } else {
      g.addColorStop(0, darker ? '#7f8f97' : '#96a7b0');
      g.addColorStop(0.5, darker ? '#6b7b84' : '#82939c');
      g.addColorStop(1, darker ? '#5d6c74' : '#71828b');
    }
  } else if (weather === 'mud_thaw') {
    g.addColorStop(0, darker ? '#3a3425' : '#4a4330');
    g.addColorStop(0.5, darker ? '#322c1f' : '#3f3827');
    g.addColorStop(1, darker ? '#272218' : '#332d20');
  } else if (urbanDust) {
    g.addColorStop(0, '#4f4e48');
    g.addColorStop(0.5, '#42413c');
    g.addColorStop(1, '#34332f');
  } else {
    // Rich damp Eastern European autumn frontline chernozem + olive turf
    g.addColorStop(0, darker ? '#444631' : '#56593e');
    g.addColorStop(0.5, darker ? '#393b29' : '#474a34');
    g.addColorStop(1, darker ? '#2f3122' : '#3a3d2a');
  }
  ctx.fillStyle = g;
  ctx.fill();

  // Organic damp earth & moss blotches
  for (let i = 0; i < 9; i++) {
    const bx = (rng() - 0.5) * 46;
    const by = (rng() - 0.5) * 22;
    const rx = 4 + rng() * 9;
    const ry = rx * (0.42 + rng() * 0.16);
    if (weather === 'winter_frost') {
      ctx.fillStyle = rng() > 0.45 ? 'rgba(225, 236, 245, 0.24)' : 'rgba(65, 76, 86, 0.22)';
    } else if (urbanDust) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(98, 94, 84, 0.24)' : 'rgba(28, 27, 25, 0.26)';
    } else {
      ctx.fillStyle = rng() > 0.45 ? 'rgba(62, 48, 32, 0.36)' : 'rgba(96, 98, 64, 0.24)';
    }
    ctx.beginPath();
    ctx.ellipse(bx, by, rx, ry, (rng() - 0.5) * 0.4, 0, Math.PI * 2);
    ctx.fill();
  }

  // Fine soil grit / pebble micro-speckling (PRNG texture)
  for (let i = 0; i < 48; i++) {
    const sx = (rng() - 0.5) * 56;
    const sy = (rng() - 0.5) * 26;
    const bright = rng() > 0.52;
    ctx.fillStyle = bright
      ? (weather === 'winter_frost' ? 'rgba(240, 248, 255, 0.26)' : 'rgba(175, 162, 128, 0.2)')
      : 'rgba(18, 15, 11, 0.32)';
    ctx.fillRect(sx, sy, 1.3 + rng() * 1.1, 0.9 + rng() * 0.8);
  }

  // Tank track ruts pressed into damp front-line ground ("танковая колея")
  if (trackRuts) {
    const alongSE = rng() > 0.5;
    const dx = alongSE ? 22 : -22;
    const dy = 11;
    const perpX = alongSE ? 3.2 : 3.2;
    const perpY = alongSE ? -6.4 : 6.4;
    for (const side of [-1, 1]) {
      const ox = side * perpX * 0.65;
      const oy = side * perpY * 0.65;
      // Raised sunlit mud ridge on NW edge
      ctx.strokeStyle = weather === 'winter_frost'
        ? 'rgba(215, 226, 234, 0.38)'
        : 'rgba(128, 108, 76, 0.42)';
      ctx.lineWidth = 4.2;
      ctx.beginPath();
      ctx.moveTo(-dx + ox, -dy + oy - 0.6);
      ctx.lineTo(dx + ox, dy + oy - 0.6);
      ctx.stroke();
      // Dark sunken track rut trough
      ctx.strokeStyle = weather === 'winter_frost'
        ? 'rgba(56, 66, 76, 0.55)'
        : 'rgba(34, 25, 16, 0.68)';
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      ctx.moveTo(-dx + ox, -dy + oy);
      ctx.lineTo(dx + ox, dy + oy);
      ctx.stroke();
      // Subtle muddy water sheen inside rut
      if (weather === 'mud_thaw' || rng() > 0.4) {
        ctx.strokeStyle = 'rgba(115, 134, 142, 0.24)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(-dx * 0.6 + ox, -dy * 0.6 + oy);
        ctx.lineTo(dx * 0.5 + ox, dy * 0.5 + oy);
        ctx.stroke();
      }
      // Track cleat impressions
      ctx.strokeStyle = 'rgba(18, 14, 9, 0.45)';
      ctx.lineWidth = 0.75;
      for (let t = -0.8; t <= 0.8; t += 0.22) {
        const cx = dx * t + ox;
        const cy = dy * t + oy;
        ctx.beginPath();
        ctx.moveTo(cx - 1.3, cy - 0.8);
        ctx.lineTo(cx + 1.3, cy + 0.8);
        ctx.stroke();
      }
    }
  }

  // Dry autumn grass blades & fallen leaves
  if (!urbanDust && weather !== 'winter_frost') {
    ctx.strokeStyle = 'rgba(148, 138, 88, 0.42)';
    ctx.lineWidth = 0.7;
    for (let i = 0; i < 8; i++) {
      const gx = (rng() - 0.5) * 44;
      const gy = (rng() - 0.5) * 19;
      ctx.beginPath();
      ctx.moveTo(gx, gy);
      ctx.lineTo(gx - 1.5, gy - 3.2);
      ctx.moveTo(gx + 0.8, gy + 0.2);
      ctx.lineTo(gx + 2.2, gy - 2.6);
      ctx.stroke();
    }
    // Scattered ochre/rust autumn leaves
    for (let i = 0; i < 5; i++) {
      ctx.fillStyle = i % 2 === 0 ? 'rgba(168, 108, 48, 0.62)' : 'rgba(142, 74, 38, 0.55)';
      ctx.fillRect((rng() - 0.5) * 46, (rng() - 0.5) * 20, 1.8, 1.1);
    }
  }
}

function bakeGroundGrass(weather, variant) {
  const rng = makeRng(1013 + variant * 7919 + weather.charCodeAt(0) * 97);
  return createSprite(68, 40, 34, 20, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    paintHdSoilBase(ctx, weather, rng, {
      darker: variant === 2,
      trackRuts: variant === 1 || variant === 3
    });
    ctx.restore();
  });
}

function bakeGroundRoad(weather, mask) {
  const rng = makeRng(2401 + mask * 3571 + weather.charCodeAt(0) * 131);
  const nN = (mask & 1) !== 0;
  const nS = (mask & 2) !== 0;
  const nW = (mask & 4) !== 0;
  const nE = (mask & 8) !== 0;
  const hasNS = nN || nS;
  const hasWE = nW || nE;

  return createSprite(68, 40, 34, 20, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    paintHdSoilBase(ctx, weather, rng, { darker: true });

    const segs = [];
    if (!hasNS && !hasWE) {
      segs.push([-18, -9, 18, 9]);
    } else {
      if (nN) segs.push([0, 0, 18, -9]);
      if (nS) segs.push([0, 0, -18, 9]);
      if (nW) segs.push([0, 0, -18, -9]);
      if (nE) segs.push([0, 0, 18, 9]);
      if (hasNS && !nN) segs.push([0, 0, 18, -9]);
      if (hasNS && !nS) segs.push([0, 0, -18, 9]);
      if (hasWE && !nW) segs.push([0, 0, -18, -9]);
      if (hasWE && !nE) segs.push([0, 0, 18, 9]);
    }

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Dusty gravel curb & mud shoulder
    ctx.strokeStyle = weather === 'winter_frost' ? '#7b848c' : '#5b5241';
    ctx.lineWidth = 18.5;
    for (const [x1, y1, x2, y2] of segs) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    // 2. Dark weathered asphalt roadbed
    ctx.strokeStyle = weather === 'winter_frost' ? '#4f565d' : weather === 'mud_thaw' ? '#3d3f3c' : '#43464b';
    ctx.lineWidth = 15.2;
    for (const [x1, y1, x2, y2] of segs) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    // 3. Top-left asphalt curb highlight bevel & dark tire-polished tracks
    ctx.strokeStyle = 'rgba(18, 20, 22, 0.34)';
    ctx.lineWidth = 8.4;
    for (const [x1, y1, x2, y2] of segs) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }

    // 4. Asphalt stone aggregate speckling
    for (let i = 0; i < 42; i++) {
      const s = segs[i % segs.length];
      const u = rng();
      const px = s[0] + (s[2] - s[0]) * u + (rng() - 0.5) * 11;
      const py = s[1] + (s[3] - s[1]) * u + (rng() - 0.5) * 6;
      ctx.fillStyle = rng() > 0.5 ? 'rgba(180, 185, 190, 0.16)' : 'rgba(14, 16, 18, 0.28)';
      ctx.fillRect(px, py, 1.2, 0.9);
    }

    // 5. Branching dark asphalt cracks ("потрескавшийся асфальт")
    for (let c = 0; c < 3; c++) {
      const s = segs[c % segs.length];
      const u = 0.25 + rng() * 0.55;
      let cx = s[0] + (s[2] - s[0]) * u + (rng() - 0.5) * 6;
      let cy = s[1] + (s[3] - s[1]) * u + (rng() - 0.5) * 3;
      ctx.strokeStyle = 'rgba(12, 13, 15, 0.78)';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(cx, cy);
      for (let k = 0; k < 3; k++) {
        cx += (rng() - 0.5) * 6;
        cy += (rng() - 0.5) * 3.5;
        ctx.lineTo(cx, cy);
      }
      ctx.stroke();
      // Pale micro-bevel catching NW light
      ctx.strokeStyle = 'rgba(185, 188, 192, 0.22)';
      ctx.lineWidth = 0.45;
      ctx.beginPath();
      ctx.moveTo(cx + 0.5, cy + 0.5);
      ctx.lineTo(cx - 2.2, cy - 1.1);
      ctx.stroke();
    }

    // 6. Worn yellow-white dashed highway road markings ("разметка")
    ctx.strokeStyle = weather === 'winter_frost' ? 'rgba(218, 212, 185, 0.45)' : 'rgba(214, 194, 128, 0.56)';
    ctx.lineWidth = 1.05;
    ctx.setLineDash([4.2, 4.4]);
    for (const [x1, y1, x2, y2] of segs) {
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    ctx.setLineDash([]);

    // 7. Autumn leaves blown along the asphalt edges ("осенняя листва")
    if (weather !== 'winter_frost') {
      const leafCols = ['#b8662c', '#cc8a36', '#8f4724', '#c49d45'];
      for (let i = 0; i < 12; i++) {
        const s = segs[i % segs.length];
        const u = rng();
        const side = rng() > 0.5 ? 1 : -1;
        const lx = s[0] + (s[2] - s[0]) * u + side * (5 + rng() * 4.5);
        const ly = s[1] + (s[3] - s[1]) * u + side * (2 + rng() * 2.5);
        ctx.fillStyle = leafCols[i % leafCols.length];
        ctx.beginPath();
        ctx.ellipse(lx, ly, 1.4, 0.85, rng() * Math.PI, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
  });
}

function bakeGroundWater(weather, variant) {
  const rng = makeRng(3109 + variant * 199 + weather.charCodeAt(0) * 53);
  return createSprite(68, 40, 34, 20, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);

    const g = ctx.createLinearGradient(-HW, -HH, HW, HH);
    if (weather === 'winter_frost') {
      g.addColorStop(0, '#96c2dc');
      g.addColorStop(0.5, '#7eaec9');
      g.addColorStop(1, '#6797b4');
    } else {
      g.addColorStop(0, '#1c4c70');
      g.addColorStop(0.5, '#163e5c');
      g.addColorStop(1, '#102e47');
    }
    ctx.fillStyle = g;
    ctx.fill();

    if (weather === 'winter_frost') {
      // Fractured ice cracks & snow dusting
      ctx.strokeStyle = 'rgba(240, 250, 255, 0.55)';
      ctx.lineWidth = 0.75;
      for (let i = 0; i < 4; i++) {
        const x1 = (rng() - 0.5) * 32;
        const y1 = (rng() - 0.5) * 14;
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x1 + (rng() - 0.5) * 16, y1 + (rng() - 0.5) * 8);
        ctx.stroke();
      }
    } else {
      // Subtle directional water sheen & dark depth bands
      for (let i = 0; i < 6; i++) {
        const wy = -10 + i * 4 + (rng() - 0.5) * 1.5;
        const wx = (rng() - 0.5) * 14;
        ctx.strokeStyle = i % 2 === 0 ? 'rgba(130, 195, 232, 0.24)' : 'rgba(8, 22, 36, 0.32)';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(wx - 14, wy);
        ctx.quadraticCurveTo(wx, wy - 1.4, wx + 14, wy + 0.6);
        ctx.stroke();
      }
    }
    ctx.restore();
  });
}

function bakeGroundBridge(weather, alongX) {
  const rng = makeRng(4011 + (alongX ? 1 : 2) * 313);
  return createSprite(68, 40, 34, 20, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);

    // River water underneath
    const g = ctx.createLinearGradient(-HW, -HH, HW, HH);
    g.addColorStop(0, weather === 'winter_frost' ? '#8eb8d0' : '#184364');
    g.addColorStop(1, weather === 'winter_frost' ? '#6b94ad' : '#0f2b42');
    ctx.fillStyle = g;
    ctx.fill();

    const x1 = alongX ? -19 : 19;
    const y1 = -9.5;
    const x2 = alongX ? 19 : -19;
    const y2 = 9.5;

    // Bridge shadow on water
    ctx.strokeStyle = 'rgba(4, 10, 18, 0.55)';
    ctx.lineWidth = 20;
    ctx.beginPath();
    ctx.moveTo(x1, y1 + 3);
    ctx.lineTo(x2, y2 + 3);
    ctx.stroke();

    // Concrete deck slab
    ctx.strokeStyle = '#696e73';
    ctx.lineWidth = 17;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Asphalt surface + tire wear
    ctx.strokeStyle = '#474a4f';
    ctx.lineWidth = 13.5;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    // Concrete Jersey barrier rails with rust stains
    const nx = alongX ? 0 : 0;
    const ny = -7.8;
    const ny2 = 7.8;
    ctx.strokeStyle = '#9aa1a8';
    ctx.lineWidth = 2.1;
    ctx.beginPath();
    ctx.moveTo(x1 + nx, y1 + ny);
    ctx.lineTo(x2 + nx, y2 + ny);
    ctx.stroke();
    ctx.strokeStyle = '#52575e';
    ctx.lineWidth = 2.2;
    ctx.beginPath();
    ctx.moveTo(x1 + nx, y1 + ny2);
    ctx.lineTo(x2 + nx, y2 + ny2);
    ctx.stroke();

    // Steel expansion seams + dashed center line
    ctx.strokeStyle = 'rgba(225, 200, 118, 0.58)';
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 3.5]);
    ctx.beginPath();
    ctx.moveTo(x1 * 0.9, y1 * 0.9);
    ctx.lineTo(x2 * 0.9, y2 * 0.9);
    ctx.stroke();
    ctx.setLineDash([]);

    // Rust flecks on barriers
    ctx.fillStyle = 'rgba(138, 72, 40, 0.45)';
    for (let i = 0; i < 6; i++) {
      const u = rng();
      ctx.fillRect(x1 + (x2 - x1) * u, y1 + (y2 - y1) * u + (i % 2 ? 6.5 : -8.5), 2, 1.2);
    }
    ctx.restore();
  });
}

function bakeGroundCrater(weather, variant) {
  const rng = makeRng(5113 + variant * 2711 + weather.charCodeAt(0) * 67);
  return createSprite(68, 40, 34, 20, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    paintHdSoilBase(ctx, weather, rng, { darker: true });

    // 1. Charred radial blast soot streaks
    for (let i = 0; i < 12; i++) {
      const ang = (i / 12) * Math.PI * 2 + (rng() - 0.5) * 0.3;
      const r1 = 9 + rng() * 3;
      const r2 = 17 + rng() * 6;
      ctx.strokeStyle = 'rgba(16, 13, 10, 0.52)';
      ctx.lineWidth = 1.1 + rng() * 1.1;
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

    // 2. Raised jagged earth ejecta rim (sunlit NW outer rim, shadowed SE)
    jaggedPath(16.5, 8.6);
    const rimGrad = ctx.createLinearGradient(-15, -8, 15, 8);
    rimGrad.addColorStop(0, weather === 'winter_frost' ? '#7a8086' : '#7a6144');
    rimGrad.addColorStop(0.5, weather === 'winter_frost' ? '#585d63' : '#57432d');
    rimGrad.addColorStop(1, '#2d2217');
    ctx.fillStyle = rimGrad;
    ctx.fill();

    // 3. Burned charcoal soot collar ("обгоревшие края")
    jaggedPath(13.2, 6.9);
    ctx.fillStyle = 'rgba(20, 16, 13, 0.88)';
    ctx.fill();

    // 4. Deep concave crater bowl (opposite lighting: SE inner wall catches NW sun!)
    jaggedPath(11.4, 5.9);
    const bowlGrad = ctx.createLinearGradient(-10, -5, 10, 5);
    bowlGrad.addColorStop(0, '#0d0a08');
    bowlGrad.addColorStop(0.55, '#261d14');
    bowlGrad.addColorStop(1, weather === 'winter_frost' ? '#63696f' : '#5c4630');
    ctx.fillStyle = bowlGrad;
    ctx.fill();

    // 5. Deepest dark pit (+ muddy rainwater pool on variant 1)
    jaggedPath(6.2, 3.2, 10);
    ctx.fillStyle = '#090706';
    ctx.fill();
    if (variant === 1 && weather !== 'winter_frost') {
      ctx.fillStyle = 'rgba(66, 86, 94, 0.55)';
      ctx.beginPath();
      ctx.ellipse(0.5, 0.6, 4.4, 2.0, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 6. Clods, splinters & faint smoldering ash flecks
    for (let i = 0; i < 10; i++) {
      const a = rng() * Math.PI * 2;
      const r = 12 + rng() * 6;
      ctx.fillStyle = i < 2 ? 'rgba(220, 95, 32, 0.55)' : (rng() > 0.4 ? '#6e573c' : '#241b13');
      ctx.fillRect(Math.cos(a) * r, Math.sin(a) * r * 0.52, 2.1, 1.4);
    }

    ctx.restore();
  });
}

function bakeGroundTrench(weather, variant) {
  const rng = makeRng(6217 + variant * 1847 + weather.charCodeAt(0) * 89);
  const frost = weather === 'winter_frost';
  return createSprite(68, 40, 34, 20, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    paintHdSoilBase(ctx, weather, rng, { darker: false });

    const zig = variant === 1
      ? [[-18, -2], [-9, 3.2], [0, -3.2], [9, 2.8], [18, -1.5]]
      : [[-18, 2.8], [-8.5, -3.5], [1, 2.5], [10, -3.5], [18, 1.8]];

    const traceZig = (oy = 0) => {
      ctx.beginPath();
      zig.forEach(([x, y], idx) => {
        if (idx === 0) ctx.moveTo(x, y + oy);
        else ctx.lineTo(x, y + oy);
      });
    };

    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // 1. Excavated dark chernozem spoil berm around zig-zag trench
    ctx.strokeStyle = frost ? '#788088' : '#6f573a';
    ctx.lineWidth = 15.5;
    traceZig(0);
    ctx.stroke();

    // Sunlit NW berm edge
    ctx.strokeStyle = frost ? 'rgba(215, 226, 236, 0.35)' : 'rgba(155, 128, 92, 0.42)';
    ctx.lineWidth = 11.5;
    traceZig(-1.1);
    ctx.stroke();

    // 2. Timber-planked revetment walls ("деревянная обшивка")
    ctx.strokeStyle = '#6c5032';
    ctx.lineWidth = 9.4;
    traceZig(0);
    ctx.stroke();
    ctx.strokeStyle = '#48341f';
    ctx.lineWidth = 7.8;
    traceZig(0.4);
    ctx.stroke();

    // 3. Deep shadowed zig-zag trench floor
    ctx.strokeStyle = '#17110b';
    ctx.lineWidth = 5.2;
    traceZig(0.6);
    ctx.stroke();

    // 4. Wooden duckboards & vertical timber shoring stakes inside zig-zag
    for (let i = 0; i < zig.length - 1; i++) {
      const [x1, y1] = zig[i];
      const [x2, y2] = zig[i + 1];
      for (let s = 0.2; s <= 0.85; s += 0.3) {
        const px = x1 + (x2 - x1) * s;
        const py = y1 + (y2 - y1) * s;
        // Duckboard slat
        ctx.strokeStyle = 'rgba(148, 114, 72, 0.62)';
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.moveTo(px - 1.6, py - 1.2);
        ctx.lineTo(px + 1.6, py + 1.4);
        ctx.stroke();
        // Timber revetment post dot on upper bank
        ctx.fillStyle = '#8b6a42';
        ctx.fillRect(px - 0.8, py - 4.4, 1.5, 2.2);
      }
    }

    // 5. Stacked burlap sandbags along upper parapet ("мешки с песком")
    for (let i = 0; i < zig.length - 1; i++) {
      const [x1, y1] = zig[i];
      const [x2, y2] = zig[i + 1];
      for (const s of [0.28, 0.72]) {
        const bx = x1 + (x2 - x1) * s;
        const by = y1 + (y2 - y1) * s - 5.2;
        // Shadow under sandbag
        ctx.fillStyle = 'rgba(12, 9, 6, 0.55)';
        ctx.beginPath();
        ctx.ellipse(bx + 0.7, by + 0.8, 3.1, 1.6, 0, 0, Math.PI * 2);
        ctx.fill();
        // Burlap bag body
        ctx.fillStyle = frost ? '#aab3b8' : '#a8956a';
        ctx.beginPath();
        ctx.ellipse(bx, by, 3.0, 1.55, 0, 0, Math.PI * 2);
        ctx.fill();
        // Top-left sunlight highlight on sandbag
        ctx.fillStyle = frost ? 'rgba(235, 245, 255, 0.5)' : 'rgba(220, 205, 165, 0.45)';
        ctx.beginPath();
        ctx.ellipse(bx - 0.6, by - 0.4, 1.6, 0.65, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#3c311f';
        ctx.lineWidth = 0.55;
        ctx.beginPath();
        ctx.ellipse(bx, by, 3.0, 1.55, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    }

    ctx.restore();
  });
}

function bakeGroundRuins(weather, variant) {
  const rng = makeRng(7321 + variant * 1613 + weather.charCodeAt(0) * 101);
  const frost = weather === 'winter_frost';
  return createSprite(68, 44, 34, 24, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    paintHdSoilBase(ctx, weather, rng, { urbanDust: true });

    // Concrete foundation debris bed & blast soot
    ctx.fillStyle = 'rgba(18, 16, 15, 0.48)';
    ctx.beginPath();
    ctx.ellipse(0, 1.5, 20, 9.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Dense crushed brick & grey concrete rubble ("кирпичная крошка")
    const rubbleCols = frost
      ? ['#8e969e', '#767d85', '#916354', '#5c6269']
      : ['#8d503c', '#a35e46', '#7a756b', '#5e5a52', '#47433d'];
    for (let i = 0; i < 48; i++) {
      const ang = rng() * Math.PI * 2;
      const rad = Math.sqrt(rng()) * 19;
      const rx = Math.cos(ang) * rad;
      const ry = Math.sin(ang) * rad * 0.52 + 1;
      const w = 1.6 + rng() * 2.8;
      const h = 1.1 + rng() * 1.9;
      ctx.fillStyle = rubbleCols[Math.floor(rng() * rubbleCols.length)];
      ctx.fillRect(rx - w * 0.5, ry - h * 0.5, w, h);
      // Tiny NW highlight edge on rubble chunk
      if (rng() > 0.55) {
        ctx.fillStyle = 'rgba(225, 215, 200, 0.28)';
        ctx.fillRect(rx - w * 0.5, ry - h * 0.5, w, 0.55);
      }
    }
    ctx.restore();

    // Unclipped 2.5D jagged collapsed concrete wall corner + exposed bent rebar ("арматура")
    // Cast wall shadow
    ctx.fillStyle = 'rgba(8, 9, 12, 0.45)';
    ctx.beginPath();
    ctx.moveTo(-14, 1);
    ctx.lineTo(-2, -4);
    ctx.lineTo(14, 2);
    ctx.lineTo(4, 6);
    ctx.closePath();
    ctx.fill();

    // Left broken sunlit concrete wall section
    ctx.fillStyle = frost ? '#889098' : '#7b7469';
    ctx.beginPath();
    ctx.moveTo(-15, 1);
    ctx.lineTo(-15, -10);
    ctx.lineTo(-10, -13.5);
    ctx.lineTo(-6, -9);
    ctx.lineTo(-2, -11.5);
    ctx.lineTo(1, -5.5);
    ctx.lineTo(1, 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#25221e';
    ctx.lineWidth = 0.75;
    ctx.stroke();

    // Exposed brick core inside broken concrete edge
    ctx.fillStyle = '#924c38';
    ctx.fillRect(-13.5, -8.5, 4.2, 4.5);
    ctx.fillStyle = '#1d1917';
    ctx.fillRect(-9.5, -6.5, 3.8, 3.8); // hollow window breach

    // Right shaded concrete wall slab
    ctx.fillStyle = frost ? '#6c737b' : '#58534b';
    ctx.beginPath();
    ctx.moveTo(4, 0);
    ctx.lineTo(4, -10.5);
    ctx.lineTo(9, -13);
    ctx.lineTo(13, -7.5);
    ctx.lineTo(15.5, -8.5);
    ctx.lineTo(15.5, 1.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Tilted collapsed ceiling slab with top-left highlight
    ctx.fillStyle = frost ? '#949ca4' : '#857f74';
    ctx.beginPath();
    ctx.moveTo(-9, 2);
    ctx.lineTo(1, -1.5);
    ctx.lineTo(5, 1.8);
    ctx.lineTo(-5, 5.2);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#2e2a25';
    ctx.lineWidth = 0.65;
    ctx.stroke();

    // Bent rusted steel rebar rods jutting out ("арматура")
    ctx.strokeStyle = '#9a5430';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-10, -12.5); ctx.lineTo(-13, -17.5);
    ctx.moveTo(-8.5, -11); ctx.lineTo(-7.2, -16);
    ctx.moveTo(-2, -11); ctx.lineTo(0.5, -15.5);
    ctx.moveTo(9, -12.5); ctx.lineTo(12.2, -17);
    ctx.moveTo(11, -10); ctx.lineTo(14.5, -13.5);
    ctx.stroke();
  });
}

function bakeGroundForestBase(weather, variant) {
  const rng = makeRng(8423 + variant * 733 + weather.charCodeAt(0) * 59);
  return createSprite(68, 40, 34, 20, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    paintHdSoilBase(ctx, weather, rng, { darker: true });

    // Pine needle & dark moss floor shadow
    ctx.fillStyle = weather === 'winter_frost' ? 'rgba(42, 54, 62, 0.34)' : 'rgba(18, 26, 15, 0.45)';
    ctx.beginPath();
    ctx.ellipse(0, 1, 21, 10, 0, 0, Math.PI * 2);
    ctx.fill();

    // Fallen autumn leaves & pine needles
    if (weather !== 'winter_frost') {
      for (let i = 0; i < 16; i++) {
        ctx.fillStyle = i % 3 === 0 ? 'rgba(155, 92, 42, 0.55)' : 'rgba(92, 72, 42, 0.5)';
        ctx.fillRect((rng() - 0.5) * 40, (rng() - 0.5) * 18, 2, 1);
      }
    }
    ctx.restore();
  });
}

function bakeGroundUrbanBase(weather, variant) {
  const rng = makeRng(9127 + variant * 601 + weather.charCodeAt(0) * 43);
  return createSprite(68, 40, 34, 20, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    paintHdSoilBase(ctx, weather, rng, { urbanDust: true });

    // Isometric concrete courtyard slab joints
    ctx.strokeStyle = 'rgba(20, 22, 26, 0.32)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    ctx.moveTo(-16, -8); ctx.lineTo(16, 8);
    ctx.moveTo(16, -8); ctx.lineTo(-16, 8);
    ctx.stroke();

    // Fine debris & rubble dust
    for (let i = 0; i < 14; i++) {
      ctx.fillStyle = rng() > 0.5 ? 'rgba(135, 128, 118, 0.25)' : 'rgba(140, 74, 52, 0.24)';
      ctx.fillRect((rng() - 0.5) * 40, (rng() - 0.5) * 18, 1.8, 1.1);
    }
    ctx.restore();
  });
}

function bakeGroundMinefield(weather, visible) {
  const rng = makeRng(9931 + (visible ? 17 : 3));
  return createSprite(68, 40, 34, 20, (ctx) => {
    ctx.save();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    ctx.clip();
    isoDiamondPath(ctx, HW + 0.5, HH + 0.3);
    paintHdSoilBase(ctx, weather, rng, { darker: false });

    if (visible) {
      // Half-buried TM-62 anti-tank mines + miniature wooden stake hazard sign
      const mines = [[-9, 1.5], [7, -2.5], [1, 4.8], [-2, -4.5]];
      for (const [mx, my] of mines) {
        ctx.fillStyle = 'rgba(12, 10, 8, 0.55)';
        ctx.beginPath();
        ctx.ellipse(mx + 0.6, my + 0.6, 3.2, 1.7, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#384030';
        ctx.beginPath();
        ctx.ellipse(mx, my, 3.0, 1.6, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(mx, my - 0.2, 0.9, 0, Math.PI * 2);
        ctx.fill();
      }
      // Mini staked warning triangle
      ctx.strokeStyle = '#785a38';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, -1); ctx.lineTo(0, -8);
      ctx.stroke();
      ctx.fillStyle = '#f59e0b';
      ctx.beginPath();
      ctx.moveTo(0, -11.5); ctx.lineTo(4.2, -5.5); ctx.lineTo(-4.2, -5.5);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#1e1b18';
      ctx.lineWidth = 0.7;
      ctx.stroke();
    }
    ctx.restore();
  });
}

// ── Foreground Cover Parapet Overlays (drawn OVER lower half of entrenched squads) ──

function bakeCoverForeground(weather, kind) {
  const frost = weather === 'winter_frost';
  return createSprite(44, 24, 22, 8, (ctx) => {
    if (kind === 'trench') {
      // Timber parapet & packed earth lip
      ctx.fillStyle = frost ? '#687178' : '#644e33';
      ctx.beginPath();
      ctx.moveTo(-16.5, 7.5);
      ctx.lineTo(-10, 2.4);
      ctx.lineTo(0, 4.2);
      ctx.lineTo(10, 2.4);
      ctx.lineTo(16.5, 7.5);
      ctx.lineTo(11, 11);
      ctx.lineTo(-11, 11);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#261c11';
      ctx.lineWidth = 0.8;
      ctx.stroke();

      // Double-stacked HD burlap sandbags
      const bags = [
        [-10.5, 4.0], [-5.2, 2.9], [0, 3.5], [5.2, 2.9], [10.5, 4.0],
        [-7.6, 6.4], [-2.4, 6.6], [2.6, 6.6], [7.8, 6.4]
      ];
      for (const [bx, by] of bags) {
        ctx.fillStyle = frost ? '#adb6bb' : '#ad996c';
        ctx.beginPath();
        ctx.ellipse(bx, by, 3.2, 1.75, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = 'rgba(235, 224, 195, 0.35)';
        ctx.beginPath();
        ctx.ellipse(bx - 0.6, by - 0.45, 1.5, 0.65, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#362c1c';
        ctx.lineWidth = 0.65;
        ctx.beginPath();
        ctx.ellipse(bx, by, 3.2, 1.75, 0, 0, Math.PI * 2);
        ctx.stroke();
      }
    } else if (kind === 'crater') {
      ctx.fillStyle = frost ? '#5b6168' : '#58442e';
      ctx.beginPath();
      ctx.moveTo(-15.5, 6.8);
      ctx.lineTo(-10, 3.0);
      ctx.lineTo(-4, 4.6);
      ctx.lineTo(2, 2.6);
      ctx.lineTo(9, 4.3);
      ctx.lineTo(15.5, 7.0);
      ctx.lineTo(10, 10.6);
      ctx.lineTo(-10, 10.6);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#1f160e';
      ctx.lineWidth = 0.85;
      ctx.stroke();
      ctx.fillStyle = '#211912';
      ctx.fillRect(-7, 4.8, 5, 2.4);
      ctx.fillRect(3, 4.4, 5, 2.3);
    } else if (kind === 'ruins') {
      ctx.fillStyle = frost ? '#7e868e' : '#70685d';
      ctx.beginPath();
      ctx.moveTo(-15.5, 9.8);
      ctx.lineTo(-15.5, 1.5);
      ctx.lineTo(-9, 0.2);
      ctx.lineTo(-4, 3.6);
      ctx.lineTo(3, 3.2);
      ctx.lineTo(8, 0.1);
      ctx.lineTo(15, 2.0);
      ctx.lineTo(15, 9.8);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#201d1a';
      ctx.lineWidth = 0.85;
      ctx.stroke();
      ctx.fillStyle = '#924f3b';
      ctx.fillRect(-13, 3.4, 4.8, 2.6);
      ctx.fillRect(8.5, 3.0, 4.2, 2.6);
      ctx.fillStyle = '#8a8478';
      ctx.fillRect(-6, 5.6, 11.5, 3.8);
      ctx.strokeStyle = '#9a5430';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(-9, 0.2); ctx.lineTo(-11.2, -3.4);
      ctx.moveTo(8, 0.1); ctx.lineTo(10.8, -3.0);
      ctx.stroke();
    }
  });
}

// ═══════════════════════════════════════════════════════════════════════
// ELEVATED 2.5D STRUCTURES (Panel Apartments, Corrugated Hangars, Forest, Bunkers)
// ═══════════════════════════════════════════════════════════════════════

/**
 * Soviet multi-story panel apartment block ("панельная многоэтажка") with
 * prefabricated seams, recessed hollow windows, balconies, rooftop structures & cast shadow.
 */
function bakeBuilding(weather, variant, damaged) {
  const rng = makeRng(11003 + variant * 2999 + (damaged ? 777 : 0));
  const frost = weather === 'winter_frost';

  return createSprite(92, 98, 46, 74, (ctx) => {
    const lenSW = 21 + (variant % 2) * 2; // extends upper-left
    const lenSE = 19 + ((variant + 1) % 2) * 2; // extends upper-right
    const floors = 3 + (variant % 2); // 3 or 4 stories
    const floorH = 8.2;
    const bh = floors * floorH + 3;
    const ox = 0;
    const oy = 11.5;

    // 1. Cast ground shadow stretching SE
    ctx.fillStyle = 'rgba(6, 9, 13, 0.36)';
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + lenSE, oy - lenSE * 0.5);
    ctx.lineTo(ox + lenSE + 16, oy - lenSE * 0.5 + 3);
    ctx.lineTo(ox + 14, oy + 7);
    ctx.lineTo(ox - lenSW + 4, oy - lenSW * 0.5 + 6);
    ctx.closePath();
    ctx.fill();

    // Concrete panel tones (muted Bakhmut grey-beige Soviet khrushchevka / panelka)
    const palettes = [
      { top: frost ? '#bccad6' : '#585c62', left: '#82827c', right: '#5a5b58' },
      { top: frost ? '#bccad6' : '#53575d', left: '#7b8085', right: '#53585e' },
      { top: frost ? '#bccad6' : '#5a5753', left: '#8b7f72', right: '#60584f' },
      { top: frost ? '#bccad6' : '#50555b', left: '#777c79', right: '#4f5452' }
    ];
    const pal = palettes[variant % palettes.length];
    if (damaged) {
      pal.left = '#676460';
      pal.right = '#454340';
    }

    const box = drawIsoBox(ctx, ox, oy, lenSW, lenSE, bh, {
      top: pal.top,
      left: pal.left,
      right: pal.right,
      edgeLight: 'rgba(235, 232, 220, 0.38)',
      outline: 'rgba(18, 20, 24, 0.72)'
    });

    // 2. Concrete panel grid seams on both isometric facades
    ctx.strokeStyle = 'rgba(24, 26, 30, 0.28)';
    ctx.lineWidth = 0.6;
    for (let f = 1; f < floors; f++) {
      const fy = oy - f * floorH;
      // Left (SW) horizontal seam
      ctx.beginPath();
      ctx.moveTo(ox, fy);
      ctx.lineTo(ox - lenSW, fy - lenSW * 0.5);
      // Right (SE) horizontal seam
      ctx.moveTo(ox, fy);
      ctx.lineTo(ox + lenSE, fy - lenSE * 0.5);
      ctx.stroke();
    }
    // Vertical panel joints
    for (let col = 1; col <= 2; col++) {
      const u = col / 3;
      const lx = ox - lenSW * u;
      const ly = oy - lenSW * 0.5 * u;
      ctx.beginPath();
      ctx.moveTo(lx, ly);
      ctx.lineTo(lx, ly - bh);
      ctx.stroke();

      const rx = ox + lenSE * u;
      const ry = oy - lenSE * 0.5 * u;
      ctx.beginPath();
      ctx.moveTo(rx, ry);
      ctx.lineTo(rx, ry - bh);
      ctx.stroke();
    }

    // 3. Recessed dark hollow window openings ("пустые глазницы окон") + concrete balconies ("балконы")
    const drawFacadeWindows = (isLeft) => {
      const cols = 3;
      const span = isLeft ? lenSW : lenSE;
      const dirX = isLeft ? -1 : 1;
      for (let f = 0; f < floors; f++) {
        for (let c = 0; c < cols; c++) {
          const u1 = (c + 0.18) / cols;
          const u2 = (c + 0.80) / cols;
          const baseH = f * floorH + 2.0;
          const topH = baseH + 4.4;

          const x1 = ox + dirX * span * u1;
          const y1 = oy - span * 0.5 * u1 - baseH;
          const x2 = ox + dirX * span * u2;
          const y2 = oy - span * 0.5 * u2 - baseH;

          const destroyedWin = damaged && f === floors - 1 && c === 1;
          const hasBalcony = f >= 1 && ((c === 1 && isLeft) || (c === 0 && !isLeft && variant % 2 === 0));

          // Hollow dark window cavity
          ctx.fillStyle = destroyedWin ? '#110e0d' : '#181c22';
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.lineTo(x2, y2 - (topH - baseH));
          ctx.lineTo(x1, y1 - (topH - baseH));
          ctx.closePath();
          ctx.fill();

          // Recessed window frame & sill highlight
          ctx.strokeStyle = isLeft ? 'rgba(210, 212, 206, 0.35)' : 'rgba(130, 136, 145, 0.28)';
          ctx.lineWidth = 0.6;
          ctx.beginPath();
          ctx.moveTo(x1, y1);
          ctx.lineTo(x2, y2);
          ctx.stroke();

          // Occasional intact pane dim reflection or broken glass shard
          if (!destroyedWin && rng() > 0.62) {
            ctx.fillStyle = isLeft ? 'rgba(110, 145, 168, 0.24)' : 'rgba(72, 98, 120, 0.2)';
            ctx.beginPath();
            ctx.moveTo(x1, y1 - 1);
            ctx.lineTo((x1 + x2) * 0.5, (y1 + y2) * 0.5 - 1);
            ctx.lineTo((x1 + x2) * 0.5, (y1 + y2) * 0.5 - 3.6);
            ctx.lineTo(x1, y1 - 3.6);
            ctx.closePath();
            ctx.fill();
          }

          // Soot fire-tongue rising above blown-out window
          if (damaged || rng() > 0.78) {
            ctx.fillStyle = 'rgba(18, 15, 13, 0.45)';
            ctx.beginPath();
            ctx.ellipse((x1 + x2) * 0.5, (y1 + y2) * 0.5 - 5.2, 2.2, 2.4, 0, 0, Math.PI * 2);
            ctx.fill();
          }

          // 2.5D Protruding Soviet Concrete Balcony ("балкон")
          if (hasBalcony && !destroyedWin) {
            const outX = isLeft ? -2.2 : 2.2;
            const outY = 1.1;
            // Balcony underside shadow
            ctx.fillStyle = 'rgba(12, 14, 18, 0.52)';
            ctx.beginPath();
            ctx.moveTo(x1, y1 + 0.5);
            ctx.lineTo(x2, y2 + 0.5);
            ctx.lineTo(x2 + outX, y2 + outY + 1.8);
            ctx.lineTo(x1 + outX, y1 + outY + 1.8);
            ctx.closePath();
            ctx.fill();
            // Concrete balcony railing front panel
            ctx.fillStyle = isLeft ? '#94948d' : '#65686c';
            ctx.beginPath();
            ctx.moveTo(x1 + outX, y1 + outY);
            ctx.lineTo(x2 + outX, y2 + outY);
            ctx.lineTo(x2 + outX, y2 + outY - 2.6);
            ctx.lineTo(x1 + outX, y1 + outY - 2.6);
            ctx.closePath();
            ctx.fill();
            ctx.strokeStyle = 'rgba(20, 22, 26, 0.65)';
            ctx.lineWidth = 0.55;
            ctx.stroke();
          }
        }
      }
    };

    drawFacadeWindows(true);
    drawFacadeWindows(false);

    // 4. Rooftop parapet rim, tar patches, elevator penthouse, comms mast & rooftop sandbags
    const roofTop = [box.pT[0], box.pT[1] - bh];
    const roofL = [box.pL[0], box.pL[1] - bh];
    const roofR = [box.pR[0], box.pR[1] - bh];
    const roofB = [box.pB[0], box.pB[1] - bh];

    // Recessed inner tar roof slab
    ctx.fillStyle = frost ? '#c6d5e0' : '#3a3e44';
    ctx.beginPath();
    ctx.moveTo(roofB[0], roofB[1] - 1.4);
    ctx.lineTo(roofL[0] + 2.4, roofL[1]);
    ctx.lineTo(roofTop[0], roofTop[1] + 1.4);
    ctx.lineTo(roofR[0] - 2.4, roofR[1]);
    ctx.closePath();
    ctx.fill();

    // Elevator machine room / roof hatch
    const midRoofX = (roofB[0] + roofTop[0]) * 0.5 - 2;
    const midRoofY = (roofB[1] + roofTop[1]) * 0.5 + 1;
    drawIsoBox(ctx, midRoofX, midRoofY, 5.5, 5, 4.5, {
      top: frost ? '#cad8e4' : '#65696f',
      left: '#73767a',
      right: '#4b4e53',
      outline: 'rgba(15, 18, 22, 0.7)'
    });

    // Rooftop tactical sandbag firing parapet on front corner
    for (let sb = -2; sb <= 2; sb++) {
      const sx = roofB[0] + sb * 3.1;
      const sy = roofB[1] - 1.2 - Math.abs(sb) * 1.4;
      ctx.fillStyle = frost ? '#aab4bc' : '#9c8b63';
      ctx.beginPath();
      ctx.ellipse(sx, sy, 2.2, 1.15, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#382f1f';
      ctx.lineWidth = 0.45;
      ctx.stroke();
    }

    // TV / military comms mast on roof
    ctx.strokeStyle = '#b4c0cc';
    ctx.lineWidth = 0.85;
    ctx.beginPath();
    ctx.moveTo(roofR[0] - 6, roofR[1] - 1);
    ctx.lineTo(roofR[0] - 6, roofR[1] - 11);
    ctx.moveTo(roofR[0] - 9, roofR[1] - 8.5);
    ctx.lineTo(roofR[0] - 3, roofR[1] - 8.5);
    ctx.stroke();

    // 5. Heavy battle damage breach on damaged buildings
    if (damaged) {
      // Jagged blasted corner chunk + blackened blast scar + jutting rebar
      ctx.fillStyle = '#1b1715';
      ctx.beginPath();
      ctx.moveTo(roofB[0] - 4, roofB[1] - 1);
      ctx.lineTo(roofB[0] + 6, roofB[1] - 4);
      ctx.lineTo(roofB[0] + 7, roofB[1] + 9);
      ctx.lineTo(roofB[0] - 3, roofB[1] + 7);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#9e5630';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(roofB[0] - 2, roofB[1] + 1); ctx.lineTo(roofB[0] - 6, roofB[1] - 4);
      ctx.moveTo(roofB[0] + 3, roofB[1] - 1); ctx.lineTo(roofB[0] + 7, roofB[1] - 6);
      ctx.stroke();
    }
  });
}

/**
 * Industrial corrugated-metal warehouse / hangar ("складской ангар из профлиста")
 * for impassable urban_block tiles.
 */
function bakeWarehouseHangar(weather, variant) {
  const rng = makeRng(12041 + variant * 1933);
  const frost = weather === 'winter_frost';

  return createSprite(86, 76, 43, 56, (ctx) => {
    const lenSW = 23;
    const lenSE = 21;
    const bh = 14 + (variant % 2) * 3;
    const ox = 0;
    const oy = 11;

    // Ground cast shadow
    ctx.fillStyle = 'rgba(5, 8, 12, 0.44)';
    ctx.beginPath();
    ctx.moveTo(ox, oy);
    ctx.lineTo(ox + lenSE, oy - lenSE * 0.5);
    ctx.lineTo(ox + lenSE + 11, oy - lenSE * 0.5 + 3);
    ctx.lineTo(ox + 9, oy + 5);
    ctx.closePath();
    ctx.fill();

    // Corrugated steel sheet palettes (galvanized slate, weathered industrial teal-grey, rusted zinc)
    const metalCols = [
      { top: frost ? '#9eb0be' : '#4a5562', left: '#525f6d', right: '#323b45' },
      { top: frost ? '#9eb0be' : '#535854', left: '#5f655f', right: '#3b403c' },
      { top: frost ? '#9eb0be' : '#524e4b', left: '#605a54', right: '#3d3834' }
    ];
    const mc = metalCols[variant % metalCols.length];

    const box = drawIsoBox(ctx, ox, oy, lenSW, lenSE, bh, {
      top: mc.top,
      left: mc.left,
      right: mc.right,
      edgeLight: 'rgba(210, 224, 236, 0.34)',
      outline: 'rgba(12, 16, 20, 0.78)'
    });

    // Vertical corrugated sheet-metal ribs ("профлист") along both walls
    for (let u = 0.12; u < 0.96; u += 0.12) {
      // SW wall ribs
      const lx = ox - lenSW * u;
      const ly = oy - lenSW * 0.5 * u;
      ctx.strokeStyle = 'rgba(15, 20, 26, 0.38)';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(lx, ly - 1); ctx.lineTo(lx, ly - bh + 1);
      ctx.stroke();
      ctx.strokeStyle = 'rgba(220, 232, 242, 0.16)';
      ctx.lineWidth = 0.5;
      ctx.beginPath();
      ctx.moveTo(lx - 0.8, ly - 1); ctx.lineTo(lx - 0.8, ly - bh + 1);
      ctx.stroke();

      // SE wall ribs
      const rx = ox + lenSE * u;
      const ry = oy - lenSE * 0.5 * u;
      ctx.strokeStyle = 'rgba(10, 14, 18, 0.44)';
      ctx.lineWidth = 0.75;
      ctx.beginPath();
      ctx.moveTo(rx, ry - 1); ctx.lineTo(rx, ry - bh + 1);
      ctx.stroke();
    }

    // Large sliding rusted steel freight door on SW wall
    const d1x = ox - lenSW * 0.25;
    const d1y = oy - lenSW * 0.125;
    const d2x = ox - lenSW * 0.72;
    const d2y = oy - lenSW * 0.36;
    ctx.fillStyle = '#2d333b';
    ctx.beginPath();
    ctx.moveTo(d1x, d1y);
    ctx.lineTo(d2x, d2y);
    ctx.lineTo(d2x, d2y - 9.5);
    ctx.lineTo(d1x, d1y - 9.5);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = '#7c4c30';
    ctx.lineWidth = 0.8;
    ctx.stroke();

    // Shallow pitched corrugated roof ridge + skylights + rust patches
    const rRidge1 = [(box.pL[0] + box.pB[0]) * 0.5, (box.pL[1] + box.pB[1]) * 0.5 - bh - 3.6];
    const rRidge2 = [(box.pT[0] + box.pR[0]) * 0.5, (box.pT[1] + box.pR[1]) * 0.5 - bh - 3.6];

    // Left sunlit roof slope
    ctx.fillStyle = frost ? '#b7c7d4' : '#626f7d';
    ctx.beginPath();
    ctx.moveTo(box.pL[0], box.pL[1] - bh);
    ctx.lineTo(box.pT[0], box.pT[1] - bh);
    ctx.lineTo(rRidge2[0], rRidge2[1]);
    ctx.lineTo(rRidge1[0], rRidge1[1]);
    ctx.closePath();
    ctx.fill();

    // Right shaded roof slope
    ctx.fillStyle = frost ? '#8ea0ae' : '#3d4752';
    ctx.beginPath();
    ctx.moveTo(box.pB[0], box.pB[1] - bh);
    ctx.lineTo(box.pR[0], box.pR[1] - bh);
    ctx.lineTo(rRidge2[0], rRidge2[1]);
    ctx.lineTo(rRidge1[0], rRidge1[1]);
    ctx.closePath();
    ctx.fill();

    // Roof seam lines + rust patches ("ржавчина")
    ctx.strokeStyle = 'rgba(18, 22, 28, 0.36)';
    ctx.lineWidth = 0.65;
    for (let u = 0.2; u <= 0.8; u += 0.2) {
      const mx = rRidge1[0] + (rRidge2[0] - rRidge1[0]) * u;
      const my = rRidge1[1] + (rRidge2[1] - rRidge1[1]) * u;
      ctx.beginPath();
      ctx.moveTo(mx, my);
      ctx.lineTo(mx - lenSW * 0.45, my - lenSW * 0.22 + 3.4);
      ctx.moveTo(mx, my);
      ctx.lineTo(mx + lenSW * 0.45, my + lenSW * 0.22 + 3.4);
      ctx.stroke();
    }
    for (let r = 0; r < 5; r++) {
      ctx.fillStyle = 'rgba(138, 68, 34, 0.44)';
      ctx.beginPath();
      ctx.ellipse(
        (rng() - 0.5) * 20,
        -bh - 2 + (rng() - 0.5) * 7,
        2.2 + rng() * 2.5,
        1.1 + rng(),
        0.2,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    // Industrial metal exhaust vents on ridge
    for (const u of [0.3, 0.7]) {
      const vx = rRidge1[0] + (rRidge2[0] - rRidge1[0]) * u;
      const vy = rRidge1[1] + (rRidge2[1] - rRidge1[1]) * u;
      ctx.fillStyle = '#7d8792';
      ctx.fillRect(vx - 1.8, vy - 3.2, 3.6, 3.2);
      ctx.fillStyle = '#3c434c';
      ctx.fillRect(vx - 2.3, vy - 4.0, 4.6, 1.1);
    }
  });
}

function bakeForestCluster(weather, variant) {
  const rng = makeRng(13229 + variant * 1291 + weather.charCodeAt(0) * 31);
  const frost = weather === 'winter_frost';

  return createSprite(76, 72, 38, 52, (ctx) => {
    const trees = [
      { x: -13, y: -4, s: 0.92, autumn: variant === 1 },
      { x: 11, y: -3, s: 0.88, autumn: false },
      { x: -2, y: -9, s: 1.08, autumn: variant === 2 },
      { x: 3, y: 2, s: 0.95, autumn: false }
    ];

    for (const tr of trees) {
      const px = tr.x + (rng() - 0.5) * 3;
      const py = tr.y + (rng() - 0.5) * 2.5;
      const s = tr.s;

      drawSoftShadow(ctx, px + 3, py + 7.5 * s, 8 * s, 3.6 * s, 0.34);

      // Textured bark trunk
      ctx.fillStyle = '#47311d';
      ctx.fillRect(px - 1.5 * s, py - 1, 3 * s, 8.5 * s);
      ctx.fillStyle = '#684a2d';
      ctx.fillRect(px - 1.5 * s, py - 1, 1.1 * s, 8.5 * s);

      if (tr.autumn && !frost) {
        // Scarred Donbas autumn birch/oak canopy
        const puffs = [
          [-4 * s, -7 * s, 5.5 * s, '#6c4924'],
          [3.5 * s, -6 * s, 5.2 * s, '#56391d'],
          [0, -11.5 * s, 6.0 * s, '#8d622e'],
          [-2.5 * s, -12.5 * s, 4.0 * s, '#b0803a']
        ];
        for (const [ox, oy, rad, col] of puffs) {
          ctx.fillStyle = col;
          ctx.beginPath();
          ctx.arc(px + ox, py + oy, rad, 0, Math.PI * 2);
          ctx.fill();
        }
      } else {
        // Multi-tier conifer pine/spruce with directional NW needle highlights
        const tiers = [
          { y0: -9, y1: 3, w: 8.8, dark: '#1c2619', mid: '#293722', hi: '#3c4e30' },
          { y0: -14.5, y1: -2.5, w: 7.2, dark: '#212c1d', mid: '#314028', hi: '#465a38' },
          { y0: -19.5, y1: -8, w: 5.0, dark: '#273422', mid: '#384a2f', hi: '#526841' }
        ];
        for (const t of tiers) {
          // Full jagged bough silhouette
          ctx.fillStyle = t.dark;
          ctx.beginPath();
          ctx.moveTo(px, py + t.y0 * s);
          ctx.lineTo(px + t.w * s, py + t.y1 * s);
          ctx.lineTo(px + t.w * 0.35 * s, py + (t.y1 + 1.2) * s);
          ctx.lineTo(px - t.w * 0.35 * s, py + (t.y1 + 1.2) * s);
          ctx.lineTo(px - t.w * s, py + t.y1 * s);
          ctx.closePath();
          ctx.fill();

          // Sunlit NW half
          ctx.fillStyle = t.mid;
          ctx.beginPath();
          ctx.moveTo(px, py + t.y0 * s);
          ctx.lineTo(px + 1.2 * s, py + (t.y1 + 0.5) * s);
          ctx.lineTo(px - t.w * s, py + t.y1 * s);
          ctx.closePath();
          ctx.fill();

          // Highlight needle rim
          ctx.fillStyle = frost ? 'rgba(225, 240, 252, 0.72)' : t.hi;
          ctx.beginPath();
          ctx.moveTo(px, py + t.y0 * s);
          ctx.lineTo(px - t.w * 0.65 * s, py + (t.y1 - 1.5) * s);
          ctx.lineTo(px - 1 * s, py + (t.y0 + 5) * s);
          ctx.closePath();
          ctx.fill();
        }
      }
    }
  });
}

function bakeFieldBunker(weather) {
  const frost = weather === 'winter_frost';
  return createSprite(72, 58, 36, 38, (ctx) => {
    drawSoftShadow(ctx, 2, 6, 18, 8.5, 0.44);

    // Sandbag revetment collar around concrete pillbox
    for (let i = -3; i <= 3; i++) {
      const bx = i * 4.4;
      const by = 5.5 - Math.abs(i) * 0.8;
      ctx.fillStyle = frost ? '#aab3b9' : '#9c8a62';
      ctx.beginPath();
      ctx.ellipse(bx, by, 3.2, 1.85, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#382e1e';
      ctx.lineWidth = 0.6;
      ctx.stroke();
    }

    // Isometric reinforced concrete pillbox body
    drawIsoBox(ctx, 0, 6.5, 13, 13, 10, {
      top: frost ? '#bccad5' : '#797d7f',
      left: '#6d7174',
      right: '#494c50',
      edgeLight: 'rgba(235, 240, 245, 0.38)',
      outline: '#1d2024'
    });

    // Dark recessed firing embrasure slit on both front faces
    ctx.fillStyle = '#0e1114';
    ctx.beginPath();
    ctx.moveTo(-2, -1); ctx.lineTo(-10, -5); ctx.lineTo(-10, -2.4); ctx.lineTo(-2, 1.6);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(2, -1); ctx.lineTo(10, -5); ctx.lineTo(10, -2.4); ctx.lineTo(2, 1.6);
    ctx.closePath();
    ctx.fill();

    // Overhead timber logs & camo mesh drape on roof
    ctx.strokeStyle = '#5d472e';
    ctx.lineWidth = 1.6;
    for (let l = -4; l <= 4; l += 2.2) {
      ctx.beginPath();
      ctx.moveTo(-8 + l, -10.5 + l * 0.5);
      ctx.lineTo(2 + l, -15.5 + l * 0.5);
      ctx.stroke();
    }
    ctx.fillStyle = 'rgba(62, 78, 46, 0.58)';
    ctx.beginPath();
    ctx.ellipse(0, -11, 10, 4.5, 0, 0, Math.PI * 2);
    ctx.fill();
  });
}

function bakeSupplyHub(faction) {
  const pal = getHdFactionPalette(faction);
  return createSprite(72, 62, 36, 42, (ctx) => {
    drawSoftShadow(ctx, 2, 5, 19, 9, 0.4);

    // Timber logistics pallet pad
    ctx.fillStyle = '#4e4232';
    ctx.beginPath();
    ctx.moveTo(-16, 1); ctx.lineTo(0, -7); ctx.lineTo(16, 1); ctx.lineTo(0, 9);
    ctx.closePath();
    ctx.fill();

    // Ribbed olive canvas logistics tent
    drawIsoBox(ctx, -3, 3.5, 10, 9, 8.5, {
      top: pal.canvasTop,
      left: pal.canvasLeft,
      right: pal.canvasRight,
      edgeLight: 'rgba(220, 230, 200, 0.32)',
      outline: '#1f251b'
    });
    // Tent pitched ridge
    ctx.fillStyle = pal.canvasTop;
    ctx.beginPath();
    ctx.moveTo(-13, -10); ctx.lineTo(-4, -15.5); ctx.lineTo(6, -10.5); ctx.lineTo(-3, -5);
    ctx.closePath();
    ctx.fill();

    // Stacked wooden ammo crates
    drawIsoBox(ctx, 10, 4, 4.5, 4, 3.8, {
      top: '#8c7648', left: '#73603a', right: '#4f4126', outline: '#241e12'
    });
    drawIsoBox(ctx, 10, 0.2, 4, 3.5, 3.2, {
      top: '#7a8a52', left: '#606e3f', right: '#424d2a', outline: '#1c2112'
    });

    // Fuel drums
    for (const [dx, dy, col] of [[-14, 1, '#924432'], [-10.5, 2.8, '#4a6845']]) {
      ctx.fillStyle = col;
      ctx.fillRect(dx - 2, dy - 6, 4, 6);
      ctx.fillStyle = 'rgba(255,255,255,0.22)';
      ctx.beginPath();
      ctx.ellipse(dx, dy - 6, 2, 1, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // Faction pennant mast
    ctx.strokeStyle = '#cfd8dc';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(-4, -15); ctx.lineTo(-4, -26);
    ctx.stroke();
    ctx.fillStyle = pal.iff;
    ctx.beginPath();
    ctx.moveTo(-4, -26); ctx.lineTo(6.5, -23.2); ctx.lineTo(-4, -20.5);
    ctx.closePath();
    ctx.fill();
  });
}

// ═══════════════════════════════════════════════════════════════════════
// 2.5D HD ISOMETRIC UNIT SPRITES (All 26 unit types × Blue/Red)
// Anchor at (34, 42) so (0, 0) matches UnitGfx local origin and y=+9 is ground!
// ═══════════════════════════════════════════════════════════════════════

/**
 * Draw a crisp 2.5D isometric soldier figure in helmet & plate carrier.
 */
function drawHdSoldier(ctx, x, y, pal, opts = {}) {
  const {
    scale = 1,
    kneeling = false,
    hasShield = false,
    hasDetector = false,
    hasGoggles = false,
    gogglesColor = '#38bdf8',
    hasController = false,
    rifleAngle = -0.35
  } = opts;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);

  // Soft individual boot shadow
  drawSoftShadow(ctx, 0.8, kneeling ? 4.2 : 6.4, 4.4, 2.0, 0.42);

  // Boots & camo trousers
  if (kneeling) {
    ctx.fillStyle = '#1b1f22';
    ctx.fillRect(-3.5, 2.2, 6.2, 2.4);
    ctx.fillStyle = pal.uniformDark;
    ctx.fillRect(-2.6, 0.2, 4.8, 2.6);
  } else {
    ctx.fillStyle = pal.uniformDark;
    ctx.fillRect(-2.4, 1.2, 2.1, 4.4);
    ctx.fillRect(0.6, 1.2, 2.1, 4.4);
    ctx.fillStyle = '#191c1f';
    ctx.fillRect(-2.6, 4.8, 2.4, 1.6);
    ctx.fillRect(0.6, 4.8, 2.5, 1.6);
  }

  // Torso + tactical backpack
  const ty = kneeling ? -4.2 : -5.8;
  ctx.fillStyle = pal.uniformDark;
  ctx.fillRect(-4.2, ty + 0.5, 2.2, 5.2); // pack
  ctx.fillStyle = pal.uniform;
  ctx.fillRect(-2.8, ty, 5.8, 7.2);

  // Plate carrier body armor ("бронежилет") with NW highlight & MOLLE pouches
  ctx.fillStyle = pal.vest;
  ctx.fillRect(-2.6, ty + 0.8, 5.4, 4.6);
  ctx.fillStyle = 'rgba(215, 222, 210, 0.22)';
  ctx.fillRect(-2.6, ty + 0.8, 2.2, 4.4);
  ctx.fillStyle = '#3b423c';
  ctx.fillRect(-2.1, ty + 3.4, 4.4, 1.4); // mag pouches

  // Subtle faction armband / IFF shoulder patch
  ctx.fillStyle = pal.iff;
  ctx.fillRect(-2.8, ty + 1.2, 1.4, 1.5);

  // Face / neck
  const hy = ty - 2.3;
  ctx.fillStyle = '#cfa98a';
  ctx.beginPath();
  ctx.arc(0.2, hy, 2.4, 0, Math.PI * 2);
  ctx.fill();

  // Kevlar combat helmet ("каска") with directional NW specular glint
  ctx.fillStyle = pal.helmet;
  ctx.beginPath();
  ctx.arc(0.1, hy - 0.6, 2.9, Math.PI * 0.92, Math.PI * 2.08);
  ctx.closePath();
  ctx.fill();
  ctx.fillStyle = 'rgba(230, 238, 225, 0.34)';
  ctx.beginPath();
  ctx.arc(-0.9, hy - 1.6, 1.1, 0, Math.PI * 2);
  ctx.fill();

  // FPV goggles visor
  if (hasGoggles) {
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(-1.8, hy - 1.0, 4.4, 2.0);
    ctx.fillStyle = gogglesColor;
    ctx.fillRect(-1.2, hy - 0.6, 3.2, 1.1);
  }

  // Equipment in hands
  if (hasController) {
    ctx.fillStyle = '#27323f';
    ctx.fillRect(1.8, ty + 2.4, 4.4, 2.6);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(2.6, ty + 1.5, 0.7, 1.1);
    ctx.fillRect(4.6, ty + 1.5, 0.7, 1.1);
  } else if (hasDetector) {
    // Sapper mine-detector wand
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.moveTo(1.5, ty + 3);
    ctx.lineTo(8.5, 5.2);
    ctx.stroke();
    ctx.fillStyle = '#1e293b';
    ctx.beginPath();
    ctx.ellipse(9.2, 5.4, 2.6, 1.2, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#f59e0b';
    ctx.lineWidth = 0.65;
    ctx.stroke();
  } else {
    // Assault rifle / carbine
    ctx.save();
    ctx.translate(1.2, ty + 2.8);
    ctx.rotate(rifleAngle);
    ctx.fillStyle = '#171b20';
    ctx.fillRect(-2.5, -0.8, 9.5, 1.6);
    ctx.fillStyle = '#474f57';
    ctx.fillRect(1, -1.1, 3.2, 0.7);
    ctx.fillRect(0.8, 0.6, 1.2, 2.2); // magazine
    ctx.restore();
  }

  // Heavy ballistic assault shield
  if (hasShield) {
    ctx.fillStyle = '#252e38';
    ctx.fillRect(2.6, ty - 1.8, 5.0, 11.2);
    ctx.strokeStyle = pal.iff;
    ctx.lineWidth = 0.85;
    ctx.strokeRect(2.6, ty - 1.8, 5.0, 11.2);
    ctx.fillStyle = '#7dd3fc';
    ctx.fillRect(3.6, ty - 0.3, 3.0, 1.6);
  }

  ctx.restore();
}

function bakeUnitSprite(spriteType, faction) {
  const pal = getHdFactionPalette(faction);
  return createSprite(68, 68, 34, 42, (ctx) => {
    switch (spriteType) {
      case 'tnk': {
        // ── Main Battle Tank (ОБТ с блоками ДЗ, башней и длинным стволом) ──
        drawSoftShadow(ctx, 2, 10, 21, 9.5, 0.5);

        // Exposed tracks + 6 road wheels on visible SE flank
        ctx.fillStyle = '#1c1f22';
        ctx.beginPath();
        ctx.moveTo(-2, 12); ctx.lineTo(17, 2.5); ctx.lineTo(17, -1); ctx.lineTo(-2, 8.5);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#2b2824'; // mudded road wheels
        for (let i = 0; i < 6; i++) {
          const wx = 0.2 + i * 2.9;
          const wy = 9.4 - i * 1.45;
          ctx.beginPath();
          ctx.arc(wx, wy, 1.55, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#4b4d4a';
          ctx.beginPath();
          ctx.arc(wx, wy, 0.75, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#2b2824';
        }

        // Low-profile sloped MBT hull (aligned along SE axis)
        drawIsoBox(ctx, -2, 8.5, 13, 20, 6.2, {
          top: pal.hullTop,
          left: pal.hullLeft,
          right: pal.hullRight,
          edgeLight: pal.hullEdge,
          outline: '#161a16'
        });

        // Rubber side skirt + mud splatter along SE flank
        ctx.fillStyle = pal.hullRight;
        ctx.beginPath();
        ctx.moveTo(-2, 6.5); ctx.lineTo(17, -3.0); ctx.lineTo(17, -0.2); ctx.lineTo(-2, 9.2);
        ctx.closePath();
        ctx.fill();
        // ERA reactive armor blocks ("блоки ДЗ") along glacis & side skirt!
        for (let i = 0; i < 5; i++) {
          const ex = 0 + i * 3.1;
          const ey = 6.2 - i * 1.55;
          ctx.fillStyle = pal.era;
          ctx.beginPath();
          ctx.moveTo(ex, ey);
          ctx.lineTo(ex + 2.5, ey - 1.25);
          ctx.lineTo(ex + 2.5, ey - 3.3);
          ctx.lineTo(ex, ey - 2.05);
          ctx.closePath();
          ctx.fill();
          ctx.strokeStyle = pal.eraHi;
          ctx.lineWidth = 0.5;
          ctx.stroke();
        }
        // Front glacis ERA tiles
        for (let i = 0; i < 3; i++) {
          const gx = -12 + i * 3.6;
          const gy = -0.5 + i * 1.8;
          ctx.fillStyle = pal.era;
          ctx.fillRect(gx, gy - 2.2, 2.8, 2.1);
          ctx.strokeStyle = pal.eraHi;
          ctx.lineWidth = 0.45;
          ctx.strokeRect(gx, gy - 2.2, 2.8, 2.1);
        }

        // Rear twin external fuel drums
        ctx.fillStyle = pal.hullRight;
        ctx.fillRect(10.5, -10.5, 4.2, 3.0);
        ctx.fillStyle = pal.hullTop;
        ctx.fillRect(10.5, -11.5, 4.2, 1.3);

        // Cast armored turret with Kontakt-5 ERA cheek wedges
        drawIsoBox(ctx, -1, 0.5, 9, 10.5, 5.4, {
          top: pal.turretTop,
          left: pal.turretLeft,
          right: pal.turretRight,
          edgeLight: pal.hullEdge,
          outline: '#141814'
        });

        // Turret ERA cheek blocks + commander cupola + AA MG
        ctx.fillStyle = pal.eraHi;
        ctx.fillRect(-7.5, -5.2, 3.6, 2.2);
        ctx.fillStyle = '#252a27';
        ctx.beginPath();
        ctx.ellipse(2, -7.2, 2.4, 1.3, 0, 0, Math.PI * 2);
        ctx.fill();
        // Smoke discharger tubes
        ctx.fillStyle = '#383f44';
        ctx.fillRect(-5, -3.5, 2.4, 1.4);

        // Long 125mm smoothbore gun barrel pointing SW/SE forward-left (classic iso forward)
        ctx.strokeStyle = '#181c19';
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(-6, -4.5);
        ctx.lineTo(-22, -12.2);
        ctx.stroke();
        ctx.strokeStyle = pal.turretTop;
        ctx.lineWidth = 2.0;
        ctx.beginPath();
        ctx.moveTo(-6, -4.5);
        ctx.lineTo(-22, -12.2);
        ctx.stroke();
        // Bore evacuator (fume extractor) bulge
        ctx.strokeStyle = pal.hullLeft;
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(-12.5, -7.6);
        ctx.lineTo(-16.2, -9.4);
        ctx.stroke();
        // Subtle IFF tactical stripe on turret side
        ctx.fillStyle = pal.iff;
        ctx.fillRect(1.5, -3.5, 3.2, 1.6);
        break;
      }

      case 'apc': {
        // ── BTR-82A 8×8 Armored Personnel Carrier (БТР-82) ──
        drawSoftShadow(ctx, 2, 10, 20, 8.8, 0.46);

        // 4 armored off-road rubber tires along exposed SE flank
        for (let i = 0; i < 4; i++) {
          const wx = -0.5 + i * 5.2;
          const wy = 9.5 - i * 2.6;
          ctx.fillStyle = '#171a1d';
          ctx.beginPath();
          ctx.ellipse(wx, wy, 2.5, 2.9, 0.25, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#53493a'; // mud rim
          ctx.beginPath();
          ctx.ellipse(wx, wy, 1.3, 1.5, 0.25, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = pal.hullLeft;
          ctx.beginPath();
          ctx.arc(wx, wy, 0.65, 0, Math.PI * 2);
          ctx.fill();
        }

        // Boat-shaped 8x8 armored hull
        drawIsoBox(ctx, -3, 7.5, 10.5, 21, 6.4, {
          top: pal.hullTop,
          left: pal.hullLeft,
          right: pal.hullRight,
          edgeLight: pal.hullEdge,
          outline: '#161b18'
        });

        // Sloped pointed BTR nose glacis + armored driver visors
        ctx.fillStyle = pal.hullLeft;
        ctx.beginPath();
        ctx.moveTo(-3, 1.1); ctx.lineTo(-13.5, -4.2); ctx.lineTo(-17, -1.8); ctx.lineTo(-6.5, 4.2);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#181c1a';
        ctx.lineWidth = 0.65;
        ctx.stroke();
        // Driver vision slits
        ctx.fillStyle = '#0f172a';
        ctx.fillRect(-11.5, -2.5, 3.2, 1.2);

        // Compact BTR-82A remote turret + 30mm autocannon barrel
        drawIsoBox(ctx, -2, -1.5, 5.5, 6.5, 4.2, {
          top: pal.turretTop,
          left: pal.turretLeft,
          right: pal.turretRight,
          outline: '#171b18'
        });
        ctx.strokeStyle = '#1d2226';
        ctx.lineWidth = 1.8;
        ctx.beginPath();
        ctx.moveTo(-6, -5.5); ctx.lineTo(-18.5, -11.5);
        ctx.stroke();

        // Whip radio antenna + IFF stripe
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(10, -9); ctx.lineTo(11.5, -21);
        ctx.stroke();
        ctx.fillStyle = pal.iff;
        ctx.fillRect(5, -1.5, 3.4, 1.5);
        break;
      }

      case 'supply_truck': {
        // ── Ural-4320 6×6 Tented Army Supply Truck («Урал» с тентом) ──
        drawSoftShadow(ctx, 2, 10.5, 20.5, 9, 0.46);

        // 3 large off-road mudded wheels on exposed SE side
        const wheelPos = [[-0.5, 9.6], [8.5, 5.1], [13.8, 2.4]];
        for (const [wx, wy] of wheelPos) {
          ctx.fillStyle = '#181a1c';
          ctx.beginPath();
          ctx.ellipse(wx, wy, 2.8, 3.3, 0.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.fillStyle = '#5a4c3a';
          ctx.beginPath();
          ctx.ellipse(wx, wy, 1.4, 1.6, 0.2, 0, Math.PI * 2);
          ctx.fill();
        }

        // Steel frame chassis
        drawIsoBox(ctx, -2, 8.2, 10, 20, 2.6, {
          top: '#2e332d', left: '#232823', right: '#181b18', outline: '#0e110e'
        });

        // Distinctive Ural long bonnet / engine hood (front-left)
        drawIsoBox(ctx, -7, 3.2, 7.5, 6.2, 4.4, {
          top: pal.hullTop,
          left: pal.hullLeft,
          right: pal.hullRight,
          edgeLight: pal.hullEdge,
          outline: '#161b16'
        });
        // Radiator grille + twin warm headlights
        ctx.fillStyle = '#1c201e';
        ctx.fillRect(-13.8, -1.8, 3.6, 2.6);
        ctx.fillStyle = '#fef08a';
        ctx.fillRect(-14.2, -0.5, 1.2, 1.1);
        ctx.fillRect(-9.2, 1.8, 1.2, 1.1);

        // Ural armored cab with dark windshield
        drawIsoBox(ctx, -1.5, 0.5, 8.2, 5.4, 7.4, {
          top: pal.hullTop,
          left: pal.hullLeft,
          right: pal.hullRight,
          edgeLight: pal.hullEdge,
          outline: '#161b16'
        });
        ctx.fillStyle = '#1b2b36';
        ctx.beginPath();
        ctx.moveTo(-2.5, -4.5); ctx.lineTo(-8.8, -7.6); ctx.lineTo(-8.8, -5.0); ctx.lineTo(-2.5, -1.9);
        ctx.closePath();
        ctx.fill();

        // Tall ribbed army canvas cargo canopy ("тентованный кузов")
        drawIsoBox(ctx, 4, 2.2, 9.6, 13.5, 10.6, {
          top: pal.canvasTop,
          left: pal.canvasLeft,
          right: pal.canvasRight,
          edgeLight: 'rgba(235, 232, 205, 0.35)',
          outline: '#1e2219'
        });
        // Canvas hoop ribs + fabric shadow creases
        ctx.strokeStyle = 'rgba(20, 24, 18, 0.36)';
        ctx.lineWidth = 0.8;
        for (let r = 1; r <= 3; r++) {
          const u = r / 4;
          const rx = 4 + 13.5 * u;
          const ry = 2.2 - 13.5 * 0.5 * u;
          ctx.beginPath();
          ctx.moveTo(rx, ry - 1);
          ctx.lineTo(rx, ry - 10.4);
          ctx.lineTo(rx - 9.6, ry - 10.4 - 4.8);
          ctx.stroke();
        }
        // Wooden cargo bed side rail at bottom of canopy
        ctx.strokeStyle = '#6f5c3a';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(4, 1.4); ctx.lineTo(17.5, -5.4);
        ctx.stroke();

        // Crisp logistics cross/supply emblem on canvas side
        ctx.fillStyle = '#4ade80';
        ctx.fillRect(9.2, -6.2, 4.2, 1.4);
        ctx.fillRect(10.6, -7.6, 1.4, 4.2);
        break;
      }

      case 'mrl': {
        // ── MLRS Rocket Artillery (РСЗО БМ-21 Град) ──
        drawSoftShadow(ctx, 2, 10.5, 20.5, 9, 0.48);

        for (const [wx, wy] of [[-1, 9.5], [8, 5.0], [13.5, 2.3]]) {
          ctx.fillStyle = '#17191b';
          ctx.beginPath();
          ctx.ellipse(wx, wy, 2.7, 3.1, 0.2, 0, Math.PI * 2);
          ctx.fill();
        }
        // Truck chassis + armored cab
        drawIsoBox(ctx, -2, 8, 10, 20, 3.2, {
          top: pal.hullTop, left: pal.hullLeft, right: pal.hullRight, outline: '#151815'
        });
        drawIsoBox(ctx, -4, 3.5, 8.5, 6.8, 7.2, {
          top: pal.hullTop, left: pal.hullLeft, right: pal.hullRight, edgeLight: pal.hullEdge, outline: '#151815'
        });
        ctx.fillStyle = '#1b2b36';
        ctx.fillRect(-10.5, -3.5, 5.2, 2.2);

        // Elevated multi-barrel rocket launcher pod angled up-left
        ctx.save();
        ctx.translate(6, -5.5);
        ctx.rotate(0.32);
        drawIsoBox(ctx, -4, 3, 7.5, 13.5, 6.2, {
          top: pal.turretTop,
          left: pal.turretLeft,
          right: pal.turretRight,
          edgeLight: pal.hullEdge,
          outline: '#161a16'
        });
        // Honeycombed rocket tube muzzles on front face
        ctx.fillStyle = '#14171a';
        for (let ry = 0; ry < 3; ry++) {
          for (let rx = 0; rx < 3; rx++) {
            ctx.beginPath();
            ctx.arc(-9.5 + rx * 2.0, -3.5 + ry * 1.8 + rx * 0.9, 0.72, 0, Math.PI * 2);
            ctx.fill();
          }
        }
        ctx.restore();
        // Rocket accent stripe
        ctx.fillStyle = pal.iff;
        ctx.fillRect(6, -10.5, 3.4, 1.6);
        break;
      }

      case 'hq_bunker': {
        // ── Fortified Field Command Post (Укреплённый бункер КП с мешками и антеннами) ──
        drawSoftShadow(ctx, 2, 9.5, 22, 10.5, 0.5);

        // Earth berm apron
        ctx.fillStyle = '#4c3e2c';
        ctx.beginPath();
        ctx.ellipse(0, 7.5, 21, 9.5, 0, 0, Math.PI * 2);
        ctx.fill();

        // Reinforced concrete command bunker block
        drawIsoBox(ctx, 0, 8.5, 15, 15, 11.5, {
          top: '#757a7e',
          left: '#676b6f',
          right: '#45484c',
          edgeLight: 'rgba(235, 240, 245, 0.42)',
          outline: '#191c20'
        });

        // Double-wall stacked sandbag breastwork along front faces ("мешки с песком")
        const frontBags = [
          [-13, 2], [-9.5, 3.8], [-6, 5.6], [-2.5, 7.4],
          [2.5, 7.4], [6, 5.6], [9.5, 3.8], [13, 2],
          [-11, 0.2], [-7.5, 2.0], [-4, 3.8], [4, 3.8], [7.5, 2.0], [11, 0.2]
        ];
        for (const [bx, by] of frontBags) {
          ctx.fillStyle = '#a9966b';
          ctx.beginPath();
          ctx.ellipse(bx, by, 2.7, 1.5, 0, 0, Math.PI * 2);
          ctx.fill();
          ctx.strokeStyle = '#382e1e';
          ctx.lineWidth = 0.5;
          ctx.stroke();
        }

        // Armored steel blast door & dark recessed command slit
        ctx.fillStyle = '#262d35';
        ctx.beginPath();
        ctx.moveTo(4, 5.5); ctx.lineTo(10, 2.5); ctx.lineTo(10, -4); ctx.lineTo(4, -1);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = '#0d1117';
        ctx.beginPath();
        ctx.moveTo(-3, 0); ctx.lineTo(-12, -4.5); ctx.lineTo(-12, -2.0); ctx.lineTo(-3, 2.5);
        ctx.closePath();
        ctx.fill();

        // Camo netting & timber beams on roof
        ctx.fillStyle = pal.hullLeft;
        ctx.beginPath();
        ctx.moveTo(0, -3.5); ctx.lineTo(-13, -10); ctx.lineTo(0, -16.5); ctx.lineTo(13, -10);
        ctx.closePath();
        ctx.fill();

        // Tall command comms mast + SATCOM dish + whip antennas ("антенны")
        ctx.strokeStyle = '#d6e0e8';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(-2, -12); ctx.lineTo(-2, -29);
        ctx.moveTo(-6, -24); ctx.lineTo(2, -24);
        ctx.moveTo(-5, -20); ctx.lineTo(1, -20);
        ctx.stroke();
        // Secondary whip antenna
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(6, -11); ctx.lineTo(8, -25);
        ctx.stroke();
        // Parabolic SATCOM dish
        ctx.fillStyle = '#e2e8f0';
        ctx.beginPath();
        ctx.ellipse(5, -13.5, 3.6, 2.5, -0.45, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#475569';
        ctx.lineWidth = 0.7;
        ctx.stroke();
        // Faction HQ beacon flag
        ctx.fillStyle = pal.iff;
        ctx.beginPath();
        ctx.moveTo(-2, -29); ctx.lineTo(6, -26.5); ctx.lineTo(-2, -24.5);
        ctx.closePath();
        ctx.fill();
        break;
      }

      case 'inf': {
        // ── Infantry Squad (4 distinct soldiers in helmets & plate carriers) ──
        drawHdSoldier(ctx, -9, -1.5, pal, { scale: 0.88, rifleAngle: -0.25 });
        drawHdSoldier(ctx, 7.5, -2.5, pal, { scale: 0.86, rifleAngle: -0.45 });
        drawHdSoldier(ctx, -2, 2.5, pal, { scale: 0.96, rifleAngle: -0.32 });
        drawHdSoldier(ctx, 8.5, 3.2, pal, { scale: 0.92, kneeling: true, rifleAngle: -0.2 });
        break;
      }

      case 'ass': {
        // ── Assault Stormtroopers (3 heavy armored operators + ballistic shield) ──
        drawHdSoldier(ctx, -8.5, -1.5, pal, { scale: 0.94, rifleAngle: -0.3 });
        drawHdSoldier(ctx, 7.5, -1.0, pal, { scale: 0.92, rifleAngle: -0.4 });
        drawHdSoldier(ctx, -1.0, 2.8, pal, { scale: 1.04, hasShield: true, rifleAngle: -0.22 });
        break;
      }

      case 'eng': {
        // ── Combat Engineers / Sappers (3 sappers + mine detector & sandbag/demo crate) ──
        drawIsoBox(ctx, -11, 8.2, 4.5, 4.5, 3.2, {
          top: '#8a764c', left: '#71603c', right: '#4f4228', outline: '#221b0f'
        });
        drawHdSoldier(ctx, -7, -1.5, pal, { scale: 0.9, rifleAngle: -0.3 });
        drawHdSoldier(ctx, 6.5, -2.0, pal, { scale: 0.88, kneeling: true, rifleAngle: -0.2 });
        drawHdSoldier(ctx, -0.5, 2.5, pal, { scale: 0.96, hasDetector: true });
        break;
      }

      case 'par': {
        // ── Airborne Paratroopers (4 agile operators) ──
        drawHdSoldier(ctx, -9, -2.5, pal, { scale: 0.88, rifleAngle: -0.35 });
        drawHdSoldier(ctx, 7, -3.0, pal, { scale: 0.88, rifleAngle: -0.42 });
        drawHdSoldier(ctx, -2.5, 2.2, pal, { scale: 0.95, rifleAngle: -0.28 });
        drawHdSoldier(ctx, 6.5, 2.8, pal, { scale: 0.93, rifleAngle: -0.32 });
        break;
      }

      case 'mor': {
        // ── 82mm Mortar Crew with Steel Baseplate (расчёт миномёта с плитой) ──
        drawSoftShadow(ctx, 0, 9.5, 16, 7.2, 0.42);
        // Heavy ribbed steel baseplate ("плита")
        ctx.fillStyle = '#3c434b';
        ctx.beginPath();
        ctx.ellipse(-2, 7.2, 7.2, 3.5, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#1a1e23';
        ctx.lineWidth = 0.85;
        ctx.stroke();
        ctx.strokeStyle = '#6c7682';
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(-7, 7.2); ctx.lineTo(3, 7.2);
        ctx.moveTo(-2, 4.6); ctx.lineTo(-2, 9.8);
        ctx.stroke();

        // Ammo crate with mortar shells
        drawIsoBox(ctx, 11, 8.8, 4.5, 4, 3, {
          top: '#6b7548', left: '#555e38', right: '#3b4226', outline: '#1b1f12'
        });

        // 2 kneeling crewmen (gunner + loader)
        drawHdSoldier(ctx, -10.5, 2.2, pal, { scale: 0.9, kneeling: true, hasController: true });
        drawHdSoldier(ctx, 6.5, 1.6, pal, { scale: 0.92, kneeling: true, rifleAngle: -0.8 });

        // Angled 82mm mortar barrel + bipod legs
        ctx.save();
        ctx.translate(-2, 6.5);
        ctx.rotate(-0.46);
        ctx.fillStyle = '#4f5862';
        ctx.fillRect(-1.8, -16.5, 3.6, 16.5);
        ctx.fillStyle = '#8b96a2';
        ctx.fillRect(-1.6, -16.5, 1.1, 16.5);
        ctx.fillStyle = '#252a30';
        ctx.fillRect(-2.4, -17.2, 4.8, 2.0);
        ctx.restore();
        ctx.strokeStyle = '#24292e';
        ctx.lineWidth = 1.25;
        ctx.beginPath();
        ctx.moveTo(-6.2, -3.2); ctx.lineTo(-9.5, 7.2);
        ctx.moveTo(-6.2, -3.2); ctx.lineTo(-3.2, 8.2);
        ctx.stroke();
        break;
      }

      case 'atg': {
        // ── ATGM Anti-Tank Crew (расчёт ПТРК) ──
        drawSoftShadow(ctx, 1, 9.5, 16.5, 7.4, 0.42);
        drawHdSoldier(ctx, -8.5, 2.2, pal, { scale: 0.92, kneeling: true, hasController: true });
        drawHdSoldier(ctx, 8.5, 0.8, pal, { scale: 0.88, kneeling: true, rifleAngle: -0.4 });
        // Tripod
        ctx.strokeStyle = '#32383e';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(0, -1.5); ctx.lineTo(-4.5, 8.5);
        ctx.moveTo(0, -1.5); ctx.lineTo(4.5, 8.5);
        ctx.moveTo(0, -1.5); ctx.lineTo(0.5, 9.5);
        ctx.stroke();
        // Olive ATGM launch tube + CLU thermal optic + orange warhead cap
        ctx.save();
        ctx.translate(0, -2.5);
        ctx.rotate(-0.22);
        ctx.fillStyle = '#4e5d45';
        ctx.fillRect(-7, -2.2, 16.5, 3.6);
        ctx.fillStyle = '#758a68';
        ctx.fillRect(-7, -2.2, 16.5, 1.1);
        ctx.fillStyle = '#1f252b';
        ctx.fillRect(-2.5, -5.2, 4.5, 3.1); // CLU sight
        ctx.fillStyle = '#ea580c';
        ctx.fillRect(8.5, -2.2, 2.4, 3.6);
        ctx.restore();
        break;
      }

      case 'ew': {
        // ── EW Jamming Station (расчёт / станция РЭБ) ──
        drawSoftShadow(ctx, 1, 9.5, 19, 8.5, 0.46);
        // Armored EW utility chassis
        for (const [wx, wy] of [[-1, 9.5], [10, 4.0]]) {
          ctx.fillStyle = '#171a1d';
          ctx.beginPath();
          ctx.ellipse(wx, wy, 2.6, 3.0, 0.2, 0, Math.PI * 2);
          ctx.fill();
        }
        drawIsoBox(ctx, -1, 7.5, 10, 15.5, 6.8, {
          top: pal.hullTop, left: pal.hullLeft, right: pal.hullRight, edgeLight: pal.hullEdge, outline: '#161b18'
        });
        // Multi-band EW jamming radome & directional blade array on mast
        ctx.strokeStyle = '#cbd5e1';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(3, -3); ctx.lineTo(3, -17);
        ctx.stroke();
        // Purple-trimmed dome + directional dish
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.ellipse(3, -18, 6.5, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#c084fc';
        ctx.lineWidth = 1.1;
        ctx.stroke();
        // Jammer operator beside station
        drawHdSoldier(ctx, -11.5, 3.2, pal, { scale: 0.85, kneeling: true, hasController: true });
        break;
      }

      case 'rer_station': {
        // ── SIGINT / RER Direction-Finding Station (станция РЭР) ──
        drawSoftShadow(ctx, 1, 9.5, 19, 8.5, 0.46);
        // Camouflaged SIGINT equipment shelter van
        drawIsoBox(ctx, 2, 7.2, 9.5, 13.5, 7.5, {
          top: pal.hullTop, left: pal.hullLeft, right: pal.hullRight, edgeLight: pal.hullEdge, outline: '#161b18'
        });
        // Tall circular DF (Direction-Finding) cross-dipole antenna mast
        ctx.strokeStyle = '#d6e0e8';
        ctx.lineWidth = 1.3;
        ctx.beginPath();
        ctx.moveTo(5, -4); ctx.lineTo(5, -22);
        ctx.stroke();
        ctx.strokeStyle = '#fbbf24';
        ctx.lineWidth = 1.1;
        ctx.beginPath();
        ctx.ellipse(5, -21, 6.8, 2.8, 0, 0, Math.PI * 2);
        ctx.stroke();
        for (const ox of [-6.5, 0, 6.5]) {
          ctx.beginPath();
          ctx.moveTo(5 + ox, -23.5); ctx.lineTo(5 + ox, -18.5);
          ctx.stroke();
        }
        // 2 RER operators at spectrum console
        drawHdSoldier(ctx, -10.5, 2.5, pal, { scale: 0.88, kneeling: true, hasController: true });
        drawHdSoldier(ctx, -3.5, 4.8, pal, { scale: 0.86, kneeling: true, hasGoggles: true, gogglesColor: '#fbbf24' });
        break;
      }

      case 'fpv': {
        // ── Radio FPV Operator Team (ground crew base; live quadcopter rendered above) ──
        drawSoftShadow(ctx, 0, 9.2, 14, 6.2, 0.4);
        drawHdSoldier(ctx, -6.5, 1.5, pal, { scale: 0.9, kneeling: true, rifleAngle: -0.35 });
        drawHdSoldier(ctx, 0.5, 3.2, pal, {
          scale: 0.96, kneeling: true, hasGoggles: true, gogglesColor: '#38bdf8', hasController: true
        });
        // Tripod relay patch-antenna mast
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 1.15;
        ctx.beginPath();
        ctx.moveTo(10, 7.5); ctx.lineTo(12, 2.5); ctx.lineTo(14, 7.5);
        ctx.moveTo(12, 2.5); ctx.lineTo(12, -11.5);
        ctx.stroke();
        ctx.fillStyle = '#e2e8f0';
        ctx.fillRect(9.8, -13.5, 4.4, 2.8);
        break;
      }

      case 'fpv_fiber': {
        // ── Fiber-Optic FPV Operator Team + Silver Spool Drum (live drone & gleaming fiber drawn above) ──
        drawSoftShadow(ctx, 0, 9.2, 15, 6.5, 0.4);
        drawHdSoldier(ctx, -7.5, 1.5, pal, { scale: 0.88, kneeling: true, rifleAngle: -0.35 });
        drawHdSoldier(ctx, -0.8, 3.2, pal, {
          scale: 0.96, kneeling: true, hasGoggles: true, gogglesColor: '#67e8f9', hasController: true
        });
        // Distinctive metallic silver-cyan fiber-optic cable spool drum on ground ("катушка")
        drawSoftShadow(ctx, 10.5, 6.8, 5.2, 2.8, 0.38);
        ctx.fillStyle = '#cbd5e1';
        ctx.beginPath();
        ctx.ellipse(10.2, 5.2, 4.6, 3.2, 0, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#64748b';
        ctx.lineWidth = 0.85;
        ctx.stroke();
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.arc(10.2, 5.2, 1.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#e0f2fe';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.arc(10.2, 5.2, 3.0, 0.2, 4.9);
        ctx.stroke();
        break;
      }

      case 'rec':
      case 'bmb':
      case 'aid': {
        // ── UAV Recon / Heavy Bomber / Autonomous Drone Operators (ground crew base) ──
        drawSoftShadow(ctx, 0, 9.2, 14.5, 6.5, 0.4);
        drawHdSoldier(ctx, -6, 1.8, pal, { scale: 0.9, kneeling: true, hasController: true });
        drawHdSoldier(ctx, 3.5, 3.0, pal, {
          scale: 0.94, kneeling: true, hasGoggles: true,
          gogglesColor: spriteType === 'bmb' ? '#fbbf24' : spriteType === 'aid' ? '#f87171' : '#4ade80',
          hasController: true
        });
        // Rugged field drone case
        drawIsoBox(ctx, 11, 7.8, 4.2, 4.2, 2.5, {
          top: '#475569', left: '#334155', right: '#1e293b', outline: '#0f172a'
        });
        break;
      }

      case 'tec': {
        // ── Gun-Truck Pickup Technical ──
        drawSoftShadow(ctx, 1, 9.5, 18, 8, 0.45);
        for (const [wx, wy] of [[-1, 9.2], [10.5, 3.6]]) {
          ctx.fillStyle = '#17191b';
          ctx.beginPath();
          ctx.ellipse(wx, wy, 2.5, 2.9, 0.2, 0, Math.PI * 2);
          ctx.fill();
        }
        drawIsoBox(ctx, -2, 7.2, 9, 17, 4.2, {
          top: pal.hullTop, left: pal.hullLeft, right: pal.hullRight, outline: '#181c18'
        });
        drawIsoBox(ctx, -2.5, 3.2, 8.5, 6.2, 4.6, {
          top: pal.turretTop, left: pal.turretLeft, right: pal.turretRight, outline: '#181c18'
        });
        // Heavy DShK MG in truck bed
        ctx.strokeStyle = '#1e242a';
        ctx.lineWidth = 1.6;
        ctx.beginPath();
        ctx.moveTo(6, -1); ctx.lineTo(6, -8);
        ctx.moveTo(6, -7.5); ctx.lineTo(-6, -13);
        ctx.stroke();
        break;
      }

      case 'for': {
        // ── Static Field Fortification Pillbox ──
        drawSoftShadow(ctx, 1, 9, 17, 7.8, 0.44);
        drawIsoBox(ctx, 0, 8, 12, 12, 8.5, {
          top: '#787c80', left: '#65696e', right: '#464a4f', outline: '#1a1e22'
        });
        ctx.fillStyle = '#0e1114';
        ctx.fillRect(-7.5, -1.5, 6.5, 2.4);
        ctx.fillStyle = pal.iff;
        ctx.fillRect(-1, -10.5, 2.5, 2.5);
        break;
      }

      case 'hel': {
        // ── Attack Helicopter (hovering shadow + armored fuselage; live rotor drawn in overlay) ──
        drawSoftShadow(ctx, 3, 13.5, 16, 6.5, 0.24);
        ctx.fillStyle = pal.hullLeft;
        ctx.beginPath();
        ctx.ellipse(-2, -7, 13, 5.2, -0.15, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = '#151916';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        // Tail boom + rotor
        ctx.strokeStyle = pal.hullRight;
        ctx.lineWidth = 3.2;
        ctx.beginPath();
        ctx.moveTo(7, -8.5); ctx.lineTo(22, -13.5);
        ctx.stroke();
        ctx.fillStyle = pal.turretTop;
        ctx.fillRect(20, -18, 2.6, 6.5);
        // Tandem cockpit glass
        ctx.fillStyle = '#38bdf8';
        ctx.beginPath();
        ctx.ellipse(-9, -6.8, 4.8, 2.4, -0.2, 0, Math.PI * 2);
        ctx.fill();
        // Stub wings & rocket pods
        ctx.fillStyle = pal.hullRight;
        ctx.fillRect(-4, -5.5, 9, 3.2);
        break;
      }

      case 'usv': {
        // ── Unmanned Surface Vessel (USV) ──
        drawSoftShadow(ctx, 1, 8, 15, 5.5, 0.32);
        ctx.fillStyle = '#334155';
        ctx.beginPath();
        ctx.moveTo(-14, 2); ctx.lineTo(-9, -3); ctx.lineTo(10, -3); ctx.lineTo(16, 1); ctx.lineTo(10, 5); ctx.lineTo(-11, 5);
        ctx.closePath();
        ctx.fill();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 0.8;
        ctx.stroke();
        ctx.fillStyle = '#e2e8f0';
        ctx.beginPath();
        ctx.arc(-2, -3.5, 2.6, 0, Math.PI * 2);
        ctx.fill();
        ctx.fillStyle = pal.iff;
        ctx.fillRect(10, -0.5, 3, 2);
        break;
      }

      default: {
        // ── Strike / Missile / SATCOM / Fallback 2.5D Isometric Carrier ──
        drawSoftShadow(ctx, 1, 9.5, 16, 7.2, 0.42);
        drawIsoBox(ctx, 0, 7.5, 11, 13, 6.5, {
          top: pal.hullTop, left: pal.hullLeft, right: pal.hullRight, edgeLight: pal.hullEdge, outline: '#161b18'
        });
        ctx.fillStyle = '#e2e8f0';
        ctx.beginPath();
        ctx.moveTo(-12, -12); ctx.lineTo(6, -3); ctx.lineTo(4, -0.5); ctx.lineTo(-14, -9.5);
        ctx.closePath();
        ctx.fill();
        ctx.fillStyle = pal.iff;
        ctx.fillRect(-13, -12.5, 3.5, 2.4);
        break;
      }
    }
  });
}

// ═══════════════════════════════════════════════════════════════════════
// PRE-BAKED SOFT VFX SPRITES (Smoke, Embers, Muzzle Ground Glow, Wrecks)
// Zero runtime createRadialGradient / shadowBlur!
// ═══════════════════════════════════════════════════════════════════════

function bakeVfxSprites() {
  const makeRadialBlob = (size, stops) =>
    createSprite(size, size, size * 0.5, size * 0.5, (ctx) => {
      const r = size * 0.5;
      const g = ctx.createRadialGradient(0, 0, r * 0.08, 0, 0, r);
      for (const [off, col] of stops) g.addColorStop(off, col);
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(0, 0, r, 0, Math.PI * 2);
      ctx.fill();
    });

  // Volumetric multi-lobe dark smoke puff
  const smokeDark = createSprite(44, 44, 22, 22, (ctx) => {
    const lobes = [[0, 0, 14], [-6, 3, 10], [6, 2, 11], [1, -6, 10]];
    for (const [lx, ly, r] of lobes) {
      const g = ctx.createRadialGradient(lx, ly, 1, lx, ly, r);
      g.addColorStop(0, 'rgba(18, 19, 21, 0.72)');
      g.addColorStop(0.55, 'rgba(28, 30, 34, 0.42)');
      g.addColorStop(1, 'rgba(28, 30, 34, 0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(lx, ly, r, 0, Math.PI * 2);
      ctx.fill();
    }
  });

  // Light grey rocket exhaust / dust smoke puff
  const smokeLight = createSprite(40, 40, 20, 20, (ctx) => {
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 18);
    g.addColorStop(0, 'rgba(218, 224, 232, 0.75)');
    g.addColorStop(0.5, 'rgba(170, 180, 192, 0.38)');
    g.addColorStop(1, 'rgba(150, 160, 172, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 18, 0, Math.PI * 2);
    ctx.fill();
  });

  // Glowing ember spark
  const emberGlow = makeRadialBlob(16, [
    [0, 'rgba(255, 245, 190, 0.98)'],
    [0.35, 'rgba(255, 130, 35, 0.85)'],
    [1, 'rgba(220, 50, 10, 0)']
  ]);

  // Warm orange-amber muzzle flash ground bounce ellipse
  const muzzleGlow = createSprite(64, 36, 32, 18, (ctx) => {
    ctx.save();
    ctx.scale(1, 0.54);
    const g = ctx.createRadialGradient(0, 0, 2, 0, 0, 30);
    g.addColorStop(0, 'rgba(255, 235, 155, 0.85)');
    g.addColorStop(0.45, 'rgba(255, 145, 42, 0.46)');
    g.addColorStop(1, 'rgba(255, 95, 20, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(0, 0, 30, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  });

  // Explosion fire core
  const fireCore = makeRadialBlob(32, [
    [0, 'rgba(255, 252, 220, 0.96)'],
    [0.4, 'rgba(255, 155, 38, 0.75)'],
    [0.78, 'rgba(225, 62, 18, 0.32)'],
    [1, 'rgba(180, 30, 8, 0)']
  ]);

  // Charred wrecked armor hull decal
  const wreckArmor = createSprite(56, 34, 28, 17, (ctx) => {
    drawSoftShadow(ctx, 1, 4, 17, 7.5, 0.52);
    // Scorched ground stain
    ctx.fillStyle = 'rgba(12, 10, 8, 0.75)';
    ctx.beginPath();
    ctx.ellipse(0, 3, 19, 8.5, 0, 0, Math.PI * 2);
    ctx.fill();
    // Charred broken hull
    drawIsoBox(ctx, -1, 4.5, 10, 15, 4.2, {
      top: '#2a2726', left: '#201e1d', right: '#141312', outline: '#0a0909'
    });
    // Glowing internal fire slit
    ctx.fillStyle = 'rgba(249, 115, 22, 0.75)';
    ctx.fillRect(-3, -1.5, 5, 1.8);
  });

  return { smokeDark, smokeLight, emberGlow, muzzleGlow, fireCore, wreckArmor };
}

// ═══════════════════════════════════════════════════════════════════════
// PUBLIC HD ATLAS MANAGER (Memoized per weather, instant O(1) drawImage blits)
// ═══════════════════════════════════════════════════════════════════════

export class HdAtlasManager {
  constructor() {
    this._weatherCache = new Map();
    this._units = new Map();
    this._supplyHubs = new Map();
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
    const pack = {
      grass: [0, 1, 2, 3].map((v) => bakeGroundGrass(weather, v)),
      road: Array.from({ length: 16 }, (_, mask) => bakeGroundRoad(weather, mask)),
      water: [0, 1].map((v) => bakeGroundWater(weather, v)),
      bridgeX: bakeGroundBridge(weather, true),
      bridgeY: bakeGroundBridge(weather, false),
      crater: [0, 1, 2].map((v) => bakeGroundCrater(weather, v)),
      trench: [0, 1, 2].map((v) => bakeGroundTrench(weather, v)),
      ruins: [0, 1, 2].map((v) => bakeGroundRuins(weather, v)),
      forestBase: [0, 1].map((v) => bakeGroundForestBase(weather, v)),
      urbanBase: [0, 1].map((v) => bakeGroundUrbanBase(weather, v)),
      mineVisible: bakeGroundMinefield(weather, true),
      mineHidden: bakeGroundMinefield(weather, false),
      coverFg: {
        trench: bakeCoverForeground(weather, 'trench'),
        crater: bakeCoverForeground(weather, 'crater'),
        ruins: bakeCoverForeground(weather, 'ruins')
      },
      buildingIntact: [0, 1, 2, 3].map((v) => bakeBuilding(weather, v, false)),
      buildingDamaged: [0, 1, 2, 3].map((v) => bakeBuilding(weather, v, true)),
      hangar: [0, 1, 2].map((v) => bakeWarehouseHangar(weather, v)),
      forest: [0, 1, 2].map((v) => bakeForestCluster(weather, v)),
      bunker: bakeFieldBunker(weather)
    };
    this._weatherCache.set(weather, pack);
  }

  getWeatherPack(weather = 'clear') {
    this.ensureReady(weather);
    return this._weatherCache.get(weather);
  }

  getUnitSprite(spriteType, faction = 'blue') {
    if (typeof document === 'undefined') return null;
    const key = `${spriteType}:${faction}`;
    let sp = this._units.get(key);
    if (!sp) {
      sp = bakeUnitSprite(spriteType, faction);
      this._units.set(key, sp);
    }
    return sp;
  }

  getSupplyHubSprite(faction = 'blue') {
    if (typeof document === 'undefined') return null;
    let sp = this._supplyHubs.get(faction);
    if (!sp) {
      sp = bakeSupplyHub(faction);
      this._supplyHubs.set(faction, sp);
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
   * Animated live aerial drone / helicopter rotor overlay drawn above pre-baked HD operator base.
   * For fpv_fiber, draws a gleaming thin metallic-cyan optical fiber thread from spool to hovering drone.
   */
  drawAnimatedUnitOverlay(ctx, spriteType, faction, timeMs) {
    const tSec = timeMs * 0.001;
    const bob = Math.sin(tSec * 4.4) * 1.6;
    const rot = tSec * 16;

    if (spriteType === 'fpv' || spriteType === 'fpv_fiber') {
      const isFiber = spriteType === 'fpv_fiber';
      const dx = isFiber ? 3.5 : 0;
      const dy = -18 + bob;

      // Gleaming thin optical-fiber thread from ground spool to hovering quadcopter ("тонкая блестящая нить")
      if (isFiber) {
        ctx.strokeStyle = 'rgba(224, 242, 254, 0.92)';
        ctx.lineWidth = 1.05;
        ctx.beginPath();
        ctx.moveTo(10.2, 3.2);
        ctx.quadraticCurveTo(10.5, -8.5, dx, dy + 1.8);
        ctx.stroke();
        ctx.strokeStyle = 'rgba(56, 189, 248, 0.72)';
        ctx.lineWidth = 0.55;
        ctx.beginPath();
        ctx.moveTo(10.2, 3.2);
        ctx.quadraticCurveTo(10.5, -8.5, dx, dy + 1.8);
        ctx.stroke();
      } else {
        // Subtle radio pulse arc above antenna
        const wave = (tSec * 1.4) % 1;
        ctx.strokeStyle = `rgba(250, 204, 21, ${(0.55 * (1 - wave)).toFixed(2)})`;
        ctx.lineWidth = 0.9;
        ctx.beginPath();
        ctx.arc(12, -13, 3 + wave * 5, -2.5, -0.6);
        ctx.stroke();
      }

      // Crisp 2.5D quadcopter X-frame + strapped PG-7 warhead + 4 spinning rotor blurs
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(dx - 6, dy - 2.6); ctx.lineTo(dx + 6, dy + 2.6);
      ctx.moveTo(dx - 6, dy + 2.6); ctx.lineTo(dx + 6, dy - 2.6);
      ctx.stroke();

      ctx.fillStyle = isFiber ? '#38bdf8' : '#334155';
      ctx.fillRect(dx - 3.6, dy - 1.6, 7.2, 3.2);
      ctx.fillStyle = isFiber ? '#f59e0b' : '#ef4444';
      ctx.fillRect(dx - 2.4, dy + 1.6, 4.8, 2.2);

      const rotorCol = isFiber ? 'rgba(125, 211, 252, 0.88)' : 'rgba(226, 232, 240, 0.82)';
      ctx.strokeStyle = rotorCol;
      ctx.lineWidth = 0.95;
      const arms = [[dx - 6, dy - 2.6], [dx + 6, dy - 2.6], [dx - 6, dy + 2.6], [dx + 6, dy + 2.6]];
      for (let i = 0; i < 4; i++) {
        ctx.beginPath();
        ctx.arc(arms[i][0], arms[i][1], 2.7, rot + i, rot + i + 2.5);
        ctx.stroke();
      }
      return;
    }

    if (spriteType === 'rec') {
      // Hovering fixed-wing reconnaissance UAV
      const dy = -19 + bob * 0.8;
      ctx.fillStyle = '#cbd5e1';
      ctx.beginPath();
      ctx.moveTo(-10, dy + 1); ctx.lineTo(0, dy - 3.5); ctx.lineTo(10, dy + 1); ctx.lineTo(0, dy + 2.2);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#334155';
      ctx.lineWidth = 0.7;
      ctx.stroke();
      ctx.fillStyle = '#4ade80';
      ctx.beginPath();
      ctx.arc(0, dy, 1.3, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (spriteType === 'bmb') {
      // Heavy Baba-Yaga hexacopter bomber with slung mortar bombs
      const dy = -19 + bob;
      ctx.strokeStyle = '#1e293b';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(-9, dy); ctx.lineTo(9, dy);
      ctx.moveTo(-6, dy - 4); ctx.lineTo(6, dy + 4);
      ctx.moveTo(-6, dy + 4); ctx.lineTo(6, dy - 4);
      ctx.stroke();
      ctx.fillStyle = '#334155';
      ctx.fillRect(-4.5, dy - 2, 9, 4);
      ctx.fillStyle = '#f59e0b';
      ctx.fillRect(-3, dy + 2, 2.2, 3);
      ctx.fillRect(0.8, dy + 2, 2.2, 3);
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.8)';
      ctx.lineWidth = 0.9;
      for (const [rx, ry] of [[-9, dy], [9, dy], [-6, dy - 4], [6, dy - 4], [-6, dy + 4], [6, dy + 4]]) {
        ctx.beginPath();
        ctx.arc(rx, ry, 2.6, rot, rot + 2.4);
        ctx.stroke();
      }
      return;
    }

    if (spriteType === 'aid') {
      // Autonomous loitering munition with glowing red optical seeker
      const dy = -18 + bob;
      ctx.fillStyle = '#475569';
      ctx.beginPath();
      ctx.moveTo(8, dy); ctx.lineTo(-8, dy - 5); ctx.lineTo(-4, dy); ctx.lineTo(-8, dy + 5);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ef4444';
      ctx.beginPath();
      ctx.arc(6.5, dy, 1.7, 0, Math.PI * 2);
      ctx.fill();
      return;
    }

    if (spriteType === 'hel') {
      // Spinning helicopter main rotor disc
      ctx.strokeStyle = 'rgba(226, 232, 240, 0.55)';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.ellipse(-1, -13.5, 17, 5.2, 0, rot, rot + Math.PI * 1.4);
      ctx.stroke();
      ctx.beginPath();
      ctx.ellipse(-1, -13.5, 17, 5.2, 0, rot + Math.PI, rot + Math.PI * 2.2);
      ctx.stroke();
    }
  }
}

export const hdAtlas = new HdAtlasManager();

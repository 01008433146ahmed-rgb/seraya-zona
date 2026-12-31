// ═══════════════════════════════════════════════════════════════════════
// PBR FORGE — Lightweight Procedural 256x256 Tileable PBR Material Generator
// Tuned for compact Demo-3D PiP (~430x270) with 16x faster CPU synthesis.
// Produces synchronized map (sRGB), roughnessMap, metalnessMap, bumpMap
// via offscreen Canvas 2D with seamless periodic noise. Zero external CDNs.
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=6377f736fbba';

const TEX_SIZE = 256;
const TEX_SCALE = TEX_SIZE / 1024;

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hash2Periodic(ix, iy, period, seed) {
  const x = ((ix % period) + period) % period;
  const y = ((iy % period) + period) % period;
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

function smoothstep(t) {
  return t * t * (3 - 2 * t);
}

function valueNoisePeriodic(u, v, period, seed) {
  const x = u * period;
  const y = v * period;
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = smoothstep(x - ix);
  const fy = smoothstep(y - iy);
  const n00 = hash2Periodic(ix, iy, period, seed);
  const n10 = hash2Periodic(ix + 1, iy, period, seed);
  const n01 = hash2Periodic(ix, iy + 1, period, seed);
  const n11 = hash2Periodic(ix + 1, iy + 1, period, seed);
  const nx0 = n00 + (n10 - n00) * fx;
  const nx1 = n01 + (n11 - n01) * fx;
  return nx0 + (nx1 - nx0) * fy;
}

function fbmTile(u, v, basePeriod, octaves, seed) {
  let sum = 0;
  let amp = 0.5;
  let norm = 0;
  let period = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += valueNoisePeriodic(u, v, period, seed + o * 97) * amp;
    norm += amp;
    amp *= 0.5;
    period *= 2;
  }
  return sum / norm;
}

function clamp255(v) {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function createCanvasSet(size = TEX_SIZE) {
  const make = () => {
    const c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    return c;
  };
  const mapC = make();
  const roughC = make();
  const metalC = make();
  const bumpC = make();
  return {
    size,
    mapC,
    roughC,
    metalC,
    bumpC,
    mapCtx: mapC.getContext('2d'),
    roughCtx: roughC.getContext('2d'),
    metalCtx: metalC.getContext('2d'),
    bumpCtx: bumpC.getContext('2d')
  };
}

function finalizePBRTextures(set, repeatX = 1, repeatY = 1) {
  const setup = (canvas, isColor) => {
    const tex = new THREE.CanvasTexture(canvas);
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(repeatX, repeatY);
    tex.anisotropy = 4;
    tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  };
  return {
    map: setup(set.mapC, true),
    roughnessMap: setup(set.roughC, false),
    metalnessMap: setup(set.metalC, false),
    bumpMap: setup(set.bumpC, false)
  };
}

function fillPerPixel(set, fn) {
  const { size, mapCtx, roughCtx, metalCtx, bumpCtx } = set;
  const mapImg = mapCtx.createImageData(size, size);
  const roughImg = roughCtx.createImageData(size, size);
  const metalImg = metalCtx.createImageData(size, size);
  const bumpImg = bumpCtx.createImageData(size, size);
  const md = mapImg.data;
  const rd = roughImg.data;
  const metd = metalImg.data;
  const bd = bumpImg.data;
  const inv = 1 / size;

  // Use 2x2 micro-block or full pixel evaluation for speed while preserving crisp 1024 detail
  // Full 1024x1024 with fast math runs in ~60-90ms per material in V8!
  const out = { r: 128, g: 128, b: 128, rough: 0.7, metal: 0.0, bump: 0.5 };

  for (let y = 0; y < size; y++) {
    const v = y * inv;
    const row = y * size;
    for (let x = 0; x < size; x++) {
      const u = x * inv;
      fn(u, v, x, y, out);
      const idx = (row + x) << 2;
      md[idx] = clamp255(out.r);
      md[idx + 1] = clamp255(out.g);
      md[idx + 2] = clamp255(out.b);
      md[idx + 3] = 255;

      const rv = clamp255(out.rough * 255);
      rd[idx] = rv;
      rd[idx + 1] = rv;
      rd[idx + 2] = rv;
      rd[idx + 3] = 255;

      const mv = clamp255(out.metal * 255);
      metd[idx] = mv;
      metd[idx + 1] = mv;
      metd[idx + 2] = mv;
      metd[idx + 3] = 255;

      const bv = clamp255(out.bump * 255);
      bd[idx] = bv;
      bd[idx + 1] = bv;
      bd[idx + 2] = bv;
      bd[idx + 3] = 255;
    }
  }

  mapCtx.putImageData(mapImg, 0, 0);
  roughCtx.putImageData(roughImg, 0, 0);
  metalCtx.putImageData(metalImg, 0, 0);
  bumpCtx.putImageData(bumpImg, 0, 0);
}

// 1. militaryArmor — Deep weathered frontline olive-grey armor with rust-edged chips, oil streaks, grime & welds
function buildMilitaryArmor(baseRGB = [58, 65, 50], seed = 101) {
  const set = createCanvasSet(TEX_SIZE);
  const rand = mulberry32(seed);

  fillPerPixel(set, (u, v, x, y, o) => {
    const nLarge = fbmTile(u, v, 6, 4, seed);
    const nFine = fbmTile(u, v, 32, 3, seed + 17);
    const dust = Math.max(0, fbmTile(u, v, 8, 3, seed + 41) - 0.50) * 2.35;
    // Lower-hull mud/dust gradient & combat grime
    const mudGrad = Math.pow(Math.max(0, v - 0.52) / 0.48, 1.5) * 0.64;

    // Panel grid seams (2x2 plates)
    const gx = Math.min(Math.abs(u - 0.5), Math.min(u, 1 - u));
    const gy = Math.min(Math.abs(v - 0.5), Math.min(v, 1 - v));
    const seamDist = Math.min(gx, gy);
    const isSeam = seamDist < 0.005;
    const isWeld = seamDist >= 0.005 && seamDist < 0.013;

    // Subtle organic chipped paint to bare steel & rust along armor edges/welds (NO grid cross-hatches!)
    const edgeChipMask = seamDist < 0.022 ? (0.022 - seamDist) / 0.022 : 0;
    const chipNoise = fbmTile(u, v, 24, 3, seed + 88);
    const isChip = (chipNoise + edgeChipMask * 0.28) > 0.92;
    const isRust = !isChip && (chipNoise + edgeChipMask * 0.32) > 0.86;

    // Glossy vertical diesel/oil drip streaks & soot patches
    const streak = Math.max(0, valueNoisePeriodic(u, v * 0.22, 26, seed + 131) - 0.66) * 3.6;
    const soot = Math.max(0, fbmTile(u, v, 5, 3, seed + 173) - 0.62) * 1.9;

    let r = baseRGB[0] * (0.78 + nLarge * 0.44) + (nFine - 0.5) * 22;
    let g = baseRGB[1] * (0.78 + nLarge * 0.44) + (nFine - 0.5) * 20;
    let b = baseRGB[2] * (0.78 + nLarge * 0.44) + (nFine - 0.5) * 16;

    let rough = 0.55 + (nFine - 0.5) * 0.28;
    let metal = 0.30 + nFine * 0.16;
    let bump = 0.5 + (nFine - 0.5) * 0.26;

    // Gunpowder/exhaust soot darkening
    if (soot > 0) {
      const s = Math.min(0.55, soot * 0.5);
      r *= 1 - s * 0.58;
      g *= 1 - s * 0.58;
      b *= 1 - s * 0.56;
      rough = Math.min(0.95, rough + s * 0.25);
    }

    // Dust & lower-hull grime
    const totalDust = Math.min(0.76, dust + mudGrad);
    if (totalDust > 0) {
      r = r * (1 - totalDust) + 108 * totalDust;
      g = g * (1 - totalDust) + 96 * totalDust;
      b = b * (1 - totalDust) + 79 * totalDust;
      rough = Math.min(0.96, rough + totalDust * 0.34);
      metal *= 1 - totalDust * 0.78;
    }

    // Glossy dark oil/diesel drips
    if (streak > 0) {
      const s = Math.min(0.72, streak * 0.55);
      r *= 1 - s * 0.72;
      g *= 1 - s * 0.72;
      b *= 1 - s * 0.66;
      rough = Math.max(0.16, rough - s * 0.46);
    }

    // Subtle edge rust halo around chipped armor edges
    if (isRust) {
      r = 104 + (nFine - 0.5) * 24;
      g = 50 + (nFine - 0.5) * 16;
      b = 26 + (nFine - 0.5) * 12;
      rough = 0.88;
      metal = 0.18;
      bump = 0.44;
    }

    // Exposed bare steel micro-chips catching crisp raking dawn highlights
    if (isChip) {
      r = 126 + (nFine - 0.5) * 28;
      g = 129 + (nFine - 0.5) * 28;
      b = 133 + (nFine - 0.5) * 28;
      rough = 0.24 + nFine * 0.14;
      metal = 0.88;
      bump = 0.30;
    }

    // Weld bead ripple
    if (isWeld) {
      const ripple = Math.sin((u + v) * Math.PI * 120) * 0.5 + 0.5;
      bump = 0.72 + ripple * 0.26;
      r *= 0.84;
      g *= 0.84;
      b *= 0.82;
      rough = 0.52;
      metal = 0.58;
    }

    if (isSeam) {
      r *= 0.26;
      g *= 0.26;
      b *= 0.26;
      rough = 0.94;
      metal = 0.08;
      bump = 0.08;
    }

    o.r = r;
    o.g = g;
    o.b = b;
    o.rough = rough;
    o.metal = metal;
    o.bump = bump;
  });

  // Add subtle riveted dots & scratch lines via Canvas 2D overlay
  const { mapCtx, roughCtx, metalCtx, bumpCtx } = set;
  for (let i = 0; i < 42; i++) {
    const x1 = rand() * TEX_SIZE;
    const y1 = rand() * TEX_SIZE;
    const len = (18 + rand() * 75) * TEX_SCALE;
    const ang = (rand() - 0.5) * 1.1;
    const x2 = x1 + Math.cos(ang) * len;
    const y2 = y1 + Math.sin(ang) * len;
    mapCtx.strokeStyle = 'rgba(165, 170, 174, 0.42)';
    mapCtx.lineWidth = Math.max(0.75, (1 + rand() * 1.5) * TEX_SCALE);
    mapCtx.beginPath();
    mapCtx.moveTo(x1, y1);
    mapCtx.lineTo(x2, y2);
    mapCtx.stroke();

    metalCtx.strokeStyle = 'rgba(235, 235, 235, 0.7)';
    metalCtx.lineWidth = 1.5;
    metalCtx.beginPath();
    metalCtx.moveTo(x1, y1);
    metalCtx.lineTo(x2, y2);
    metalCtx.stroke();

    roughCtx.strokeStyle = 'rgba(65, 65, 65, 0.7)';
    roughCtx.lineWidth = 1.5;
    roughCtx.beginPath();
    roughCtx.moveTo(x1, y1);
    roughCtx.lineTo(x2, y2);
    roughCtx.stroke();

    bumpCtx.strokeStyle = 'rgba(60, 60, 60, 0.6)';
    bumpCtx.lineWidth = 1.4;
    bumpCtx.beginPath();
    bumpCtx.moveTo(x1, y1);
    bumpCtx.lineTo(x2, y2);
    bumpCtx.stroke();
  }

  const maps = finalizePBRTextures(set, 0.65, 0.65);
  return new THREE.MeshStandardMaterial({
    ...maps,
    roughness: 1.0,
    metalness: 1.0,
    bumpScale: 0.032,
    envMapIntensity: 1.15
  });
}

// 2. gunmetal — Machined oiled parkerized ordnance steel with carbon fouling & crisp bevel speculars
function buildGunmetal(seed = 202) {
  const set = createCanvasSet(TEX_SIZE);

  fillPerPixel(set, (u, v, x, y, o) => {
    const brush = valueNoisePeriodic(u * 0.2, v * 4.0, 32, seed);
    const fine = fbmTile(u, v, 24, 3, seed + 19);
    const wear = Math.max(0, fbmTile(u, v, 10, 3, seed + 53) - 0.54) * 2.6;
    // Powder/carbon fouling concentrated toward muzzle/breech ends
    const endSoot = Math.pow(Math.max(0, v - 0.72) / 0.28, 1.4) * 0.85;
    const soot = Math.max(0, fbmTile(u * 2.0, v * 0.5, 8, 3, seed + 89) - 0.50) * 1.5 + endSoot;

    // Rich machined oiled gunmetal with crisp worn steel bevel sheen & muzzle carbon fouling
    let r = 58 + brush * 24 + (fine - 0.5) * 14 + wear * 72 - soot * 24;
    let g = 61 + brush * 24 + (fine - 0.5) * 14 + wear * 73 - soot * 24;
    let b = 65 + brush * 24 + (fine - 0.5) * 14 + wear * 75 - soot * 25;

    const rough = Math.max(0.24, Math.min(0.76, 0.44 - wear * 0.16 + (fine - 0.5) * 0.16 + soot * 0.18));
    const metal = Math.max(0.48, Math.min(0.90, 0.72 + wear * 0.16 - soot * 0.22 + (brush - 0.5) * 0.08));
    const bump = 0.5 + (brush - 0.5) * 0.28 + (fine - 0.5) * 0.15;

    o.r = r;
    o.g = g;
    o.b = b;
    o.rough = rough;
    o.metal = metal;
    o.bump = bump;
  });

  const maps = finalizePBRTextures(set, 1, 1);
  return new THREE.MeshStandardMaterial({
    ...maps,
    roughness: 1.0,
    metalness: 1.0,
    bumpScale: 0.020,
    envMapIntensity: 1.38
  });
}

// 3. carbonFiber — Authentic 2x2 twill carbon fiber weave for FPV frames
function buildCarbonFiber(seed = 303) {
  const set = createCanvasSet(TEX_SIZE);
  const cells = 64; // 64 twill cells across 1024px = 16px per cell (super crisp close-up)

  fillPerPixel(set, (u, v, x, y, o) => {
    const gx = u * cells;
    const gy = v * cells;
    const ix = Math.floor(gx);
    const iy = Math.floor(gy);
    const fx = gx - ix;
    const fy = gy - iy;

    // 2x2 twill pattern
    const phase = (ix + iy) % 4;
    const isWarp = phase < 2;

    // Fiber curvature highlight across cell
    const curve = isWarp
      ? Math.sin(fx * Math.PI) * (0.75 + 0.25 * Math.sin(fy * Math.PI))
      : Math.sin(fy * Math.PI) * (0.75 + 0.25 * Math.sin(fx * Math.PI));

    const microStrand = isWarp
      ? Math.sin(fy * Math.PI * 6) * 0.08
      : Math.sin(fx * Math.PI * 6) * 0.08;

    const lum = 20 + curve * (isWarp ? 34 : 20) + microStrand * 18;
    const grime = fbmTile(u, v, 8, 2, seed) * 10;

    o.r = lum + grime * 0.7;
    o.g = lum + 2 + grime * 0.7;
    o.b = lum + 5 + grime * 0.6;
    o.rough = isWarp ? 0.24 + (1 - curve) * 0.16 : 0.38 + (1 - curve) * 0.14;
    o.metal = 0.35 + curve * 0.25;
    o.bump = 0.25 + curve * 0.65 + microStrand;
  });

  const maps = finalizePBRTextures(set, 3, 3);
  return new THREE.MeshStandardMaterial({
    ...maps,
    roughness: 1.0,
    metalness: 1.0,
    bumpScale: 0.015,
    envMapIntensity: 1.35
  });
}

// 4. bakhmutBrick — Shattered Soviet clay brick with mortar, chips, soot
function buildBakhmutBrick(seed = 404) {
  const set = createCanvasSet(TEX_SIZE);
  const cols = 8;
  const rows = 16;

  fillPerPixel(set, (u, v, x, y, o) => {
    const rowF = v * rows;
    const rowI = Math.floor(rowF);
    const rowFrac = rowF - rowI;

    const offset = (rowI & 1) * 0.5;
    const colF = (u * cols + offset) % cols;
    const colI = Math.floor(colF);
    const colFrac = colF - colI;

    const brickHash = hash2Periodic(colI, rowI, 32, seed);
    const nLarge = fbmTile(u, v, 6, 4, seed + 13);
    const nFine = fbmTile(u, v, 32, 3, seed + 29);

    const mortarX = colFrac < 0.055 || colFrac > 0.945;
    const mortarY = rowFrac < 0.11 || rowFrac > 0.89;
    const isMortar = mortarX || mortarY;

    // Scorch / soot blotches
    const soot = Math.max(0, fbmTile(u, v, 5, 3, seed + 91) - 0.58) * 1.9;

    if (isMortar) {
      const m = 112 + (nFine - 0.5) * 34 - soot * 55;
      o.r = m;
      o.g = m - 3;
      o.b = m - 8;
      o.rough = 0.95;
      o.metal = 0.0;
      o.bump = 0.16 + nFine * 0.18;
    } else {
      // Edge bevel & chipping
      const edgeDist = Math.min(
        Math.min(colFrac - 0.055, 0.945 - colFrac) * 2.0,
        Math.min(rowFrac - 0.11, 0.89 - rowFrac)
      );
      const chip = edgeDist < 0.06 && nFine > 0.56 ? 0.25 : 0;

      // Clay brick hue variation (red-ochre / dusty terracotta / burnt brown)
      let r = 122 + (brickHash - 0.5) * 42 + (nLarge - 0.5) * 28 + (nFine - 0.5) * 24;
      let g = 66 + (brickHash - 0.5) * 24 + (nLarge - 0.5) * 20 + (nFine - 0.5) * 18;
      let b = 52 + (brickHash - 0.5) * 18 + (nLarge - 0.5) * 16 + (nFine - 0.5) * 15;

      // White plaster/lime dust residue
      const plaster = Math.max(0, fbmTile(u, v, 10, 3, seed + 147) - 0.68) * 2.2;
      if (plaster > 0) {
        const p = Math.min(0.6, plaster);
        r = r * (1 - p) + 178 * p;
        g = g * (1 - p) + 174 * p;
        b = b * (1 - p) + 166 * p;
      }

      if (soot > 0) {
        const s = Math.min(0.75, soot);
        r *= 1 - s * 0.72;
        g *= 1 - s * 0.72;
        b *= 1 - s * 0.72;
      }

      o.r = r;
      o.g = g;
      o.b = b;
      o.rough = 0.84 + nFine * 0.13;
      o.metal = 0.02;
      o.bump = 0.58 + nFine * 0.34 - chip;
    }
  });

  const maps = finalizePBRTextures(set, 0.38, 0.38);
  return new THREE.MeshStandardMaterial({
    ...maps,
    roughness: 1.0,
    metalness: 1.0,
    bumpScale: 0.048,
    envMapIntensity: 0.82
  });
}

// 5. crackedConcrete — Porous Soviet grey panel concrete with branching cracks & soot
function buildCrackedConcrete(seed = 505) {
  const set = createCanvasSet(TEX_SIZE);
  const rand = mulberry32(seed);

  fillPerPixel(set, (u, v, x, y, o) => {
    const nBig = fbmTile(u, v, 6, 4, seed);
    const nMed = fbmTile(u, v, 18, 3, seed + 37);
    const nFine = fbmTile(u, v, 64, 2, seed + 71);
    const pores = nFine < 0.22 ? (0.22 - nFine) * 2.4 : 0;

    // Damp/soot vertical rainwater stains & dark puddles
    const grime = Math.max(0, fbmTile(u, v * 0.45, 8, 3, seed + 111) - 0.48) * 1.65;
    const wetPatch = Math.max(0, 0.36 - nBig) * 2.5;

    // Formwork horizontal joint line
    const joint = Math.abs(v - 0.5) < 0.005 || Math.abs(u - 0.5) < 0.004;

    let base = 112 + (nBig - 0.5) * 48 + (nMed - 0.5) * 28 - pores * 50 - grime * 48 - wetPatch * 22;
    let r = base + 2;
    let g = base + 1;
    let b = base - 2;

    let bump = 0.56 + (nMed - 0.5) * 0.30 - pores * 0.46;
    let rough = wetPatch > 0.18
      ? Math.max(0.24, 0.78 - wetPatch * 0.58)
      : 0.84 + nMed * 0.15;

    if (joint) {
      r *= 0.58;
      g *= 0.58;
      b *= 0.58;
      bump = 0.14;
      rough = 0.96;
    }

    o.r = r;
    o.g = g;
    o.b = b;
    o.rough = rough;
    o.metal = 0.02;
    o.bump = bump;
  });

  // Draw crisp branching dark cracks on map + bump
  const { mapCtx, bumpCtx, roughCtx } = set;
  for (let c = 0; c < 14; c++) {
    let cx = rand() * TEX_SIZE;
    let cy = rand() * TEX_SIZE;
    let angle = rand() * Math.PI * 2;
    const steps = 16 + Math.floor(rand() * 24);
    for (let s = 0; s < steps; s++) {
      const len = (10 + rand() * 22) * TEX_SCALE;
      angle += (rand() - 0.5) * 0.75;
      const nx = cx + Math.cos(angle) * len;
      const ny = cy + Math.sin(angle) * len;
      const w = Math.max(0.65, 3.0 * TEX_SCALE * (1 - s / steps));

      mapCtx.strokeStyle = 'rgba(26, 27, 25, 0.78)';
      mapCtx.lineWidth = w;
      mapCtx.beginPath();
      mapCtx.moveTo(cx, cy);
      mapCtx.lineTo(nx, ny);
      mapCtx.stroke();

      bumpCtx.strokeStyle = 'rgba(12, 12, 12, 0.9)';
      bumpCtx.lineWidth = w * 1.4;
      bumpCtx.beginPath();
      bumpCtx.moveTo(cx, cy);
      bumpCtx.lineTo(nx, ny);
      bumpCtx.stroke();

      roughCtx.strokeStyle = 'rgba(250, 250, 250, 0.8)';
      roughCtx.lineWidth = w * 1.5;
      roughCtx.beginPath();
      roughCtx.moveTo(cx, cy);
      roughCtx.lineTo(nx, ny);
      roughCtx.stroke();

      cx = nx;
      cy = ny;
    }
  }

  const maps = finalizePBRTextures(set, 0.28, 0.28);
  return new THREE.MeshStandardMaterial({
    ...maps,
    roughness: 1.0,
    metalness: 1.0,
    bumpScale: 0.056,
    envMapIntensity: 0.85
  });
}

// 6. sandbagBurlap — Damp dirty coarse woven burlap with mud stains, folds & dust
function buildSandbagBurlap(seed = 606) {
  const set = createCanvasSet(TEX_SIZE);

  fillPerPixel(set, (u, v, x, y, o) => {
    const weaveX = Math.sin(u * Math.PI * 160);
    const weaveY = Math.sin(v * Math.PI * 160);
    const weave = (weaveX * weaveY) * 0.5 + 0.5;
    const coarseThread = (Math.sin(u * Math.PI * 80) + Math.sin(v * Math.PI * 80)) * 0.25;

    // Fabric creases, damp earth stains & bottom mud darkening
    const fold = Math.sin((u * 5 + fbmTile(u, v, 4, 3, seed) * 2.4) * Math.PI * 2) * 0.5 + 0.5;
    const stain = fbmTile(u, v, 6, 3, seed + 44);
    const mud = Math.max(0, fbmTile(u, v, 10, 3, seed + 91) - 0.52) * 1.45;

    let r = 122 + (stain - 0.5) * 44 + (weave - 0.5) * 22 - (1 - fold) * 30 - mud * 44;
    let g = 108 + (stain - 0.5) * 38 + (weave - 0.5) * 19 - (1 - fold) * 28 - mud * 40;
    let b = 82 + (stain - 0.5) * 30 + (weave - 0.5) * 14 - (1 - fold) * 22 - mud * 32;

    o.r = r;
    o.g = g;
    o.b = b;
    o.rough = 0.88 + (1 - weave) * 0.1;
    o.metal = 0.0;
    o.bump = 0.24 + weave * 0.40 + fold * 0.30 + coarseThread * 0.14;
  });

  const maps = finalizePBRTextures(set, 2, 2);
  return new THREE.MeshStandardMaterial({
    ...maps,
    roughness: 1.0,
    metalness: 1.0,
    bumpScale: 0.048,
    envMapIntensity: 0.62
  });
}

// 7. rubberTrack — Heavily ribbed muddy tank/APC track & tire tread
function buildRubberTrack(seed = 707) {
  const set = createCanvasSet(TEX_SIZE);

  fillPerPixel(set, (u, v, x, y, o) => {
    const grouser = (v * 20) % 1;
    const isLug = grouser > 0.22 && grouser < 0.78;
    const centerGap = Math.abs(u - 0.5) < 0.06;
    const padRaised = isLug && !centerGap;

    const mudNoise = fbmTile(u, v, 10, 3, seed);
    const fine = fbmTile(u, v, 40, 2, seed + 23);

    // Dried mud trapped inside recesses
    const mudMask = (!padRaised ? 0.65 : 0.15) * Math.max(0, mudNoise - 0.25);

    let r = (padRaised ? 38 : 26) + fine * 14;
    let g = (padRaised ? 39 : 27) + fine * 13;
    let b = (padRaised ? 37 : 25) + fine * 12;

    if (mudMask > 0) {
      const m = Math.min(0.85, mudMask * 1.4);
      r = r * (1 - m) + 96 * m;
      g = g * (1 - m) + 84 * m;
      b = b * (1 - m) + 66 * m;
    }

    // Polished metallic guide edges
    const steelEdge = (Math.abs(u - 0.12) < 0.03 || Math.abs(u - 0.88) < 0.03) && isLug;
    if (steelEdge) {
      r = 105 + fine * 30;
      g = 106 + fine * 30;
      b = 108 + fine * 30;
    }

    o.r = r;
    o.g = g;
    o.b = b;
    o.rough = steelEdge ? 0.36 : 0.80 + mudMask * 0.16;
    o.metal = steelEdge ? 0.82 : 0.08;
    o.bump = padRaised ? 0.78 + fine * 0.14 : 0.16 + mudMask * 0.25;
  });

  const maps = finalizePBRTextures(set, 1, 4);
  return new THREE.MeshStandardMaterial({
    ...maps,
    roughness: 1.0,
    metalness: 1.0,
    bumpScale: 0.045,
    envMapIntensity: 0.85
  });
}

// 8. opticsGlass — Reflective coated optical lens glass (MeshStandardMaterial shares compiled uber-shader!)
function buildOpticsGlass() {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color('#0f3831'),
    metalness: 0.72,
    roughness: 0.08,
    transparent: true,
    opacity: 0.84,
    envMapIntensity: 1.75
  });
}

// 9. Supporting PBR materials (woodCrate, brassShell, charredSteel, tacticalFabric, polymerBlack, rubbleGround, copperCoil)
function buildWoodCrate(seed = 808) {
  const set = createCanvasSet(TEX_SIZE);
  fillPerPixel(set, (u, v, x, y, o) => {
    const plank = Math.floor(v * 6);
    const pFrac = (v * 6) % 1;
    const isGap = pFrac < 0.035 || pFrac > 0.965;
    const grain = Math.sin((v * 85 + fbmTile(u, v, 8, 3, seed + plank * 7) * 6) * Math.PI) * 0.5 + 0.5;
    const wear = fbmTile(u, v, 10, 3, seed + 33);

    // Painted military green-olive pine crate with worn raw wood showing through
    const paint = Math.max(0.25, Math.min(0.85, wear + 0.18));
    let r = (74 * paint + 148 * (1 - paint)) + (grain - 0.5) * 24;
    let g = (84 * paint + 124 * (1 - paint)) + (grain - 0.5) * 20;
    let b = (56 * paint + 86 * (1 - paint)) + (grain - 0.5) * 16;

    if (isGap) {
      r *= 0.25;
      g *= 0.25;
      b *= 0.25;
    }

    o.r = r;
    o.g = g;
    o.b = b;
    o.rough = isGap ? 0.98 : 0.78 + (1 - grain) * 0.14;
    o.metal = 0.02;
    o.bump = isGap ? 0.08 : 0.45 + grain * 0.35;
  });

  const maps = finalizePBRTextures(set, 1, 1);
  return new THREE.MeshStandardMaterial({
    ...maps,
    roughness: 1.0,
    metalness: 1.0,
    bumpScale: 0.028,
    envMapIntensity: 0.75
  });
}

function buildCharredSteel(seed = 909) {
  const set = createCanvasSet(TEX_SIZE);
  fillPerPixel(set, (u, v, x, y, o) => {
    const n1 = fbmTile(u, v, 6, 4, seed);
    const n2 = fbmTile(u, v, 24, 3, seed + 19);
    const rust = Math.max(0, fbmTile(u, v, 10, 3, seed + 61) - 0.46) * 1.85;

    let r = 34 + n1 * 24 + rust * 88 + (n2 - 0.5) * 18;
    let g = 31 + n1 * 20 + rust * 36 + (n2 - 0.5) * 15;
    let b = 30 + n1 * 18 + rust * 14 + (n2 - 0.5) * 14;

    o.r = r;
    o.g = g;
    o.b = b;
    o.rough = 0.68 + rust * 0.26;
    o.metal = Math.max(0.12, 0.72 - rust * 0.55);
    o.bump = 0.42 + n2 * 0.42;
  });

  const maps = finalizePBRTextures(set, 2, 2);
  return new THREE.MeshStandardMaterial({
    ...maps,
    roughness: 1.0,
    metalness: 1.0,
    bumpScale: 0.032,
    envMapIntensity: 0.95
  });
}

function buildRubbleGround(seed = 1010) {
  const set = createCanvasSet(TEX_SIZE);
  fillPerPixel(set, (u, v, x, y, o) => {
    const nBig = fbmTile(u, v, 6, 4, seed);
    const nMed = fbmTile(u, v, 22, 3, seed + 29);
    const nFine = fbmTile(u, v, 64, 2, seed + 57);
    const brickDust = Math.max(0, fbmTile(u, v, 12, 3, seed + 83) - 0.62) * 2.2;
    const puddle = Math.max(0, 0.34 - nBig) * 2.8;

    let r = 98 + (nBig - 0.5) * 38 + (nMed - 0.5) * 26 + brickDust * 48 + (nFine - 0.5) * 18;
    let g = 93 + (nBig - 0.5) * 34 + (nMed - 0.5) * 24 + brickDust * 16 + (nFine - 0.5) * 16;
    let b = 85 + (nBig - 0.5) * 30 + (nMed - 0.5) * 22 + brickDust * 8 + (nFine - 0.5) * 14;

    let rough = 0.86 + nFine * 0.12;
    let bump = 0.42 + nMed * 0.36 + nFine * 0.18;

    // Wet rain puddles & dark oil stains catch sky sheen on broken asphalt/rubble
    if (puddle > 0.12) {
      const p = Math.min(0.90, (puddle - 0.12) * 1.65);
      r *= 1 - p * 0.46;
      g *= 1 - p * 0.46;
      b *= 1 - p * 0.40;
      rough = rough * (1 - p) + 0.12 * p;
      bump = bump * (1 - p) + 0.5 * p;
    }

    o.r = r;
    o.g = g;
    o.b = b;
    o.rough = rough;
    o.metal = puddle > 0.22 ? 0.10 : 0.04;
    o.bump = bump;
  });

  const maps = finalizePBRTextures(set, 8, 8);
  return new THREE.MeshStandardMaterial({
    ...maps,
    roughness: 1.0,
    metalness: 1.0,
    bumpScale: 0.068,
    envMapIntensity: 1.05
  });
}

function buildTacticalFabric(seed = 1111) {
  const set = createCanvasSet(TEX_SIZE);
  fillPerPixel(set, (u, v, x, y, o) => {
    const ripstop = ((Math.floor(u * 128) % 8 === 0) || (Math.floor(v * 128) % 8 === 0)) ? 0.1 : 0;
    const camo1 = fbmTile(u, v, 8, 3, seed);
    const camo2 = fbmTile(u, v, 16, 2, seed + 41);

    let r = 74, g = 80, b = 60;
    if (camo1 > 0.58) { r = 98; g = 92; b = 70; }
    else if (camo1 < 0.38) { r = 46; g = 52; b = 42; }
    if (camo2 > 0.68) { r -= 16; g -= 14; b -= 12; }

    o.r = r + ripstop * 22;
    o.g = g + ripstop * 22;
    o.b = b + ripstop * 18;
    o.rough = 0.90;
    o.metal = 0.0;
    o.bump = 0.45 + ripstop * 0.45 + (camo2 - 0.5) * 0.2;
  });

  const maps = finalizePBRTextures(set, 3, 3);
  return new THREE.MeshStandardMaterial({
    ...maps,
    roughness: 1.0,
    metalness: 1.0,
    bumpScale: 0.02,
    envMapIntensity: 0.6
  });
}

function buildPolymerBlack(seed = 1212) {
  const set = createCanvasSet(TEX_SIZE);
  fillPerPixel(set, (u, v, x, y, o) => {
    const stipple = fbmTile(u, v, 64, 2, seed);
    const scuffs = Math.max(0, fbmTile(u, v, 12, 2, seed + 37) - 0.68) * 1.8;
    const val = 30 + stipple * 16 + scuffs * 24;
    o.r = val;
    o.g = val + 1;
    o.b = val + 2;
    o.rough = Math.max(0.32, 0.58 - scuffs * 0.22 + (stipple - 0.5) * 0.12);
    o.metal = 0.08;
    o.bump = 0.42 + stipple * 0.32;
  });
  const maps = finalizePBRTextures(set, 2, 2);
  return new THREE.MeshStandardMaterial({
    ...maps,
    roughness: 1.0,
    metalness: 1.0,
    bumpScale: 0.015,
    envMapIntensity: 0.95
  });
}

export function createPBRForge() {
  const militaryArmor = buildMilitaryArmor([60, 67, 52], 101);
  // Subtle matte dark olive-steel for small mounts, optics, ERA & cradles (no stark panel cross-seams!)
  const armorDark = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#3f463d'),
    roughness: 0.56,
    metalness: 0.54,
    bumpMap: militaryArmor.bumpMap,
    bumpScale: 0.015,
    envMapIntensity: 1.25
  });
  const armorDesert = buildMilitaryArmor([112, 102, 78], 188);
  const gunmetal = buildGunmetal(202);
  const carbonFiber = buildCarbonFiber(303);
  const bakhmutBrick = buildBakhmutBrick(404);
  const crackedConcrete = buildCrackedConcrete(505);
  const sandbagBurlap = buildSandbagBurlap(606);
  const rubberTrack = buildRubberTrack(707);
  // Pure vulcanized muddy off-road tire rubber for wheeled vehicles (no tank-track steel bars!)
  const tireRubber = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#232422'),
    roughness: 0.88,
    metalness: 0.06,
    bumpMap: rubberTrack.bumpMap,
    bumpScale: 0.042,
    envMapIntensity: 0.65
  });
  const opticsGlass = buildOpticsGlass();
  const woodCrate = buildWoodCrate(808);
  const charredSteel = buildCharredSteel(909);
  const rubbleGround = buildRubbleGround(1010);
  const tacticalFabric = buildTacticalFabric(1111);
  const polymerBlack = buildPolymerBlack(1212);

  const brassShell = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#e0bc5c'),
    metalness: 0.94,
    roughness: 0.20,
    envMapIntensity: 1.75
  });

  const copperSpool = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#c97b44'),
    metalness: 0.88,
    roughness: 0.26,
    envMapIntensity: 1.55
  });

  const warheadOlive = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#4a5438'),
    metalness: 0.35,
    roughness: 0.52,
    bumpMap: militaryArmor.bumpMap,
    bumpScale: 0.014,
    envMapIntensity: 1.0
  });

  const hazardYellow = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#c99a28'),
    metalness: 0.25,
    roughness: 0.55,
    envMapIntensity: 0.9
  });

  const tapeBlue = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#245a9e'),
    metalness: 0.05,
    roughness: 0.55
  });

  const waterSurface = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#142228'),
    metalness: 0.65,
    roughness: 0.12,
    envMapIntensity: 1.35
  });

  // Crystal-clear anti-reflective HUD / collimator optic glass (shares MeshStandardMaterial shader!)
  const collimatorGlass = new THREE.MeshStandardMaterial({
    color: new THREE.Color('#18b89a'),
    metalness: 0.25,
    roughness: 0.08,
    transparent: true,
    opacity: 0.18,
    depthWrite: false
  });

  // Selective bloom emissive materials (controlled luminance to prevent rectangular white/yellow blowout)
  const flashCore = new THREE.MeshBasicMaterial({
    color: new THREE.Color(2.35, 1.38, 0.48),
    toneMapped: false,
    transparent: true,
    opacity: 0.88,
    blending: THREE.AdditiveBlending,
    depthWrite: false
  });

  const tracerHot = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.2, 1.55, 0.42),
    toneMapped: false
  });

  const ledGreen = new THREE.MeshBasicMaterial({
    color: new THREE.Color(0.5, 3.2, 1.0),
    toneMapped: false
  });

  const ledRed = new THREE.MeshBasicMaterial({
    color: new THREE.Color(3.8, 0.4, 0.25),
    toneMapped: false
  });

  return {
    militaryArmor,
    armorDark,
    armorDesert,
    gunmetal,
    carbonFiber,
    bakhmutBrick,
    crackedConcrete,
    sandbagBurlap,
    rubberTrack,
    tireRubber,
    opticsGlass,
    woodCrate,
    charredSteel,
    rubbleGround,
    tacticalFabric,
    polymerBlack,
    brassShell,
    copperSpool,
    warheadOlive,
    hazardYellow,
    tapeBlue,
    waterSurface,
    collimatorGlass,
    flashCore,
    tracerHot,
    ledGreen,
    ledRed
  };
}

// ═══════════════════════════════════════════════════════════════════════
// PROCEDURAL SMOKE, ROTOR BLUR & CONTACT SHADOW TEXTURE FORGE
// 100% procedural CanvasTextures (zero external CDN, <1 sampler per sprite).
// Zero runtime allocations: helper functions mutate caller-owned Colors.
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=7e041e77d854';

function hash2(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
  return n - Math.floor(n);
}

function vnoise2(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash2(ix, iy);
  const b = hash2(ix + 1, iy);
  const c = hash2(ix, iy + 1);
  const d = hash2(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function fbm2(x, y, octaves = 4) {
  let v = 0;
  let amp = 0.5;
  let freq = 1.0;
  for (let i = 0; i < octaves; i++) {
    v += amp * vnoise2(x * freq, y * freq);
    freq *= 2.04;
    amp *= 0.5;
  }
  return v;
}

let cachedSmokeTex = null;
let cachedRotorBlurTex = null;
let cachedContactShadowTex = null;

/**
 * Procedural soft volumetric smoke/dust texture (radial quintic falloff + 4-octave fBM).
 * Guaranteed alpha === 0 at outer border (r >= 0.90) so square quad edges are impossible.
 */
export function getProceduralSmokeTexture(size = 256) {
  if (cachedSmokeTex) return cachedSmokeTex;

  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size * 0.5;

  for (let y = 0; y < size; y++) {
    const ny = (y - half) / half; // -1..1
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half;
      const r = Math.hypot(nx, ny);

      // Guaranteed zero alpha beyond r = 0.90 to eliminate any quad border artifacts
      let alpha = 0;
      let lum = 220;
      if (r < 0.90) {
        const edge = 1.0 - r / 0.90;
        const radial = edge * edge * (3.0 - 2.0 * edge); // smoothstep radial envelope
        const radialSoft = Math.pow(radial, 1.22);

        // Domain-warped organic billowy fBM noise
        const wx = nx * 2.6 + 4.3;
        const wy = ny * 2.6 - 2.1;
        const warp = fbm2(wx * 0.8 + 1.7, wy * 0.8 + 3.4, 3);
        const n = fbm2(wx + warp * 0.85, wy - warp * 0.65, 4);

        // Density peaks cleanly in core and feathers softly into wispy edges (zero hard quad border)
        const puffMask = Math.max(0, Math.min(1, 0.42 + n * 0.95));
        alpha = Math.min(1.0, radialSoft * puffMask * 1.42);

        // Subtle internal cloud self-shading (brighter upper-left sunlit top, deeper belly)
        const topLight = (-ny * 0.45 - nx * 0.25) * 0.5 + 0.5;
        const shade = 0.72 + topLight * 0.22 + (n - 0.5) * 0.16;
        lum = Math.max(155, Math.min(252, Math.round(shade * 255)));
      }

      const idx = (y * size + x) * 4;
      data[idx] = lum;
      data[idx + 1] = lum;
      data[idx + 2] = Math.max(150, lum - 3);
      data[idx + 3] = Math.round(alpha * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  cachedSmokeTex = tex;
  return tex;
}

/**
 * Procedural spinning propeller motion-blur disc texture (256x256).
 * Features concentric spun-carbon rings, 3 swept motion-blur blade lobes, and feathered tip.
 */
export function getRotorBlurTexture(size = 256) {
  if (cachedRotorBlurTex) return cachedRotorBlurTex;

  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const img = ctx.createImageData(size, size);
  const data = img.data;
  const half = size * 0.5;

  for (let y = 0; y < size; y++) {
    const ny = (y - half) / half;
    for (let x = 0; x < size; x++) {
      const nx = (x - half) / half;
      const r = Math.hypot(nx, ny);
      const ang = Math.atan2(ny, nx);

      let alpha = 0;
      let rgb = 32;

      if (r > 0.11 && r < 0.96) {
        // Smooth inner hub cutout + smooth outer blade tip feather
        const innerFade = Math.min(1, (r - 0.11) / 0.10);
        const outerFade = Math.min(1, (0.96 - r) / 0.08);
        const env = innerFade * outerFade;

        // Subtle 3-blade azimuthal streak modulation + fine concentric speed streaks
        const blades = 0.5 + 0.5 * Math.cos(ang * 3.0 + r * 1.4);
        const bladeLobe = Math.pow(blades, 2.2) * 0.42;
        const ringStreak = 0.5 + 0.5 * Math.sin(r * 54.0);
        const tipBand = r > 0.80 && r < 0.92 ? 0.24 : 0.0;

        alpha = env * (0.24 + bladeLobe + ringStreak * 0.08 + tipBand);
        // Dark matte carbon blur with subtle specular grey ring near blade tips
        rgb = Math.round(34 + ringStreak * 22 + tipBand * 165 + bladeLobe * 28);
      }

      const idx = (y * size + x) * 4;
      data[idx] = rgb;
      data[idx + 1] = rgb;
      data[idx + 2] = Math.min(255, rgb + 4);
      data[idx + 3] = Math.round(Math.min(1, alpha) * 255);
    }
  }

  ctx.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.needsUpdate = true;
  cachedRotorBlurTex = tex;
  return tex;
}

/**
 * Procedural soft radial contact-shadow blob texture (128x128).
 */
export function getContactShadowTexture(size = 128) {
  if (cachedContactShadowTex) return cachedContactShadowTex;

  const c = document.createElement('canvas');
  c.width = size;
  c.height = size;
  const ctx = c.getContext('2d');
  const half = size * 0.5;
  const g = ctx.createRadialGradient(half, half, size * 0.04, half, half, half * 0.92);
  g.addColorStop(0.0, 'rgba(10, 12, 14, 0.82)');
  g.addColorStop(0.45, 'rgba(12, 14, 16, 0.46)');
  g.addColorStop(0.78, 'rgba(14, 16, 18, 0.12)');
  g.addColorStop(1.0, 'rgba(14, 16, 18, 0.0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.needsUpdate = true;
  cachedContactShadowTex = tex;
  return tex;
}

const _baseCol = new THREE.Color();
const _lightTint = new THREE.Color();

/**
 * Compute physically grounded smoke/dust tint bound to the scene's key light + hemisphere fill.
 * Mutates `outColor` in place (zero allocations). Keeps luminance <= 0.92 so smoke never glows in shadow.
 */
export function computeLitSmokeColor(outColor, baseHex, keyColor, hemiSky, hemiGround, sunExposure = 0.44) {
  _baseCol.setHex(baseHex);
  // Weighted overcast-dawn mix: restrained ambient fill so gunpowder smoke stays rich dark charcoal
  _lightTint.setRGB(
    hemiGround.r * 0.24 + hemiSky.r * 0.20 + keyColor.r * sunExposure,
    hemiGround.g * 0.24 + hemiSky.g * 0.20 + keyColor.g * sunExposure,
    hemiGround.b * 0.24 + hemiSky.b * 0.20 + keyColor.b * sunExposure
  );
  // Clamp lighting factor to avoid emissive/milky look
  _lightTint.r = Math.min(0.84, _lightTint.r);
  _lightTint.g = Math.min(0.84, _lightTint.g);
  _lightTint.b = Math.min(0.84, _lightTint.b);

  outColor.copy(_baseCol).multiply(_lightTint);
  return outColor;
}

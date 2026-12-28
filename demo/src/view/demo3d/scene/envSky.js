// ═══════════════════════════════════════════════════════════════════════
// PROCEDURAL DAWN / OVERCAST HDRI ENVIRONMENT (PMREMGenerator)
// Crisp Eastern-European overcast dawn: steel-blue zenith, layered
// stratocumulus clouds, warm golden-amber low sunrise break down-avenue.
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../../vendor/three/three.module.min.js?v=7e041e77d854';

function hash(x, y) {
  const n = Math.sin(x * 127.1 + y * 311.7) * 43758.5453;
  return n - Math.floor(n);
}

function vnoise(x, y) {
  const ix = Math.floor(x);
  const iy = Math.floor(y);
  const fx = x - ix;
  const fy = y - iy;
  const ux = fx * fx * (3 - 2 * fx);
  const uy = fy * fy * (3 - 2 * fy);
  const a = hash(ix, iy);
  const b = hash(ix + 1, iy);
  const c = hash(ix, iy + 1);
  const d = hash(ix + 1, iy + 1);
  return a + (b - a) * ux + (c - a) * uy + (a - b - c + d) * ux * uy;
}

function cloudFbm(x, y) {
  let v = 0;
  let a = 0.5;
  for (let i = 0; i < 4; i++) {
    v += a * vnoise(x, y);
    x *= 2.05;
    y *= 2.05;
    a *= 0.5;
  }
  return v;
}

export function buildProceduralEnvironment(renderer) {
  const width = 256;
  const height = 128;
  const data = new Float32Array(width * height * 4);

  // Low-angle side-raking Eastern-European overcast dawn (~20 deg elevation)
  // Carves crisp hard relief shadows across armor plates, brick ruins, sandbags, and wet asphalt puddles.
  const sunDir = new THREE.Vector3(0.80, 0.34, 0.49).normalize();
  const dir = new THREE.Vector3();

  for (let y = 0; y < height; y++) {
    const v = 1.0 - y / (height - 1);
    const theta = (1.0 - v) * Math.PI;
    const sinTheta = Math.sin(theta);
    const cosTheta = Math.cos(theta);

    for (let x = 0; x < width; x++) {
      const u = x / (width - 1);
      const phi = u * Math.PI * 2.0;

      dir.set(sinTheta * Math.cos(phi), cosTheta, sinTheta * Math.sin(phi));

      let r, g, b;

      if (dir.y >= -0.02) {
        const h = Math.max(0, dir.y);
        const horiz = Math.pow(1.0 - h, 2.6);

        // Two-layer Eastern-European overcast stratocumulus deck for crisp puddle/metal reflections
        const projScale = 1.7 / (h + 0.15);
        const cx = dir.x * projScale * 0.58;
        const cz = dir.z * projScale * 0.58;
        const cVal = cloudFbm(cx + 3.1, cz - 1.7);
        const cDetail = cloudFbm(cx * 2.1 - 4.2, cz * 2.1 + 2.8);
        const cloudMask = Math.max(0, Math.min(1, (cVal * 0.72 + cDetail * 0.28 - 0.32) * 2.35)) * (1.0 - Math.pow(horiz, 3.0) * 0.52);

        // Moody cool steel-blue zenith fading into pale cold-amber winter dawn horizon
        let skyR = 0.30 + horiz * 0.28;
        let skyG = 0.36 + horiz * 0.27;
        let skyB = 0.45 + horiz * 0.24;

        const sunDot = Math.max(0, dir.dot(sunDir));
        const sunHalo = Math.pow(sunDot, 4.5) * 0.72;
        const sunCore = Math.pow(sunDot, 130.0) * 4.4;

        // Storm cloud bellies (deeper slate contrast) with warm golden-lit rims toward sunrise
        const cloudR = 0.34 + cDetail * 0.14 + sunHalo * 0.38;
        const cloudG = 0.37 + cDetail * 0.13 + sunHalo * 0.27;
        const cloudB = 0.43 + cDetail * 0.12 + sunHalo * 0.16;

        r = skyR * (1 - cloudMask * 0.78) + cloudR * (cloudMask * 0.78) + sunHalo * 0.46 + sunCore * 1.05;
        g = skyG * (1 - cloudMask * 0.78) + cloudG * (cloudMask * 0.78) + sunHalo * 0.33 + sunCore * 0.84;
        b = skyB * (1 - cloudMask * 0.78) + cloudB * (cloudMask * 0.78) + sunHalo * 0.18 + sunCore * 0.56;
      } else {
        // Warm-dark wet mud & asphalt ground bounce (keeps deep black points in crevices)
        const gFade = Math.min(1.0, -dir.y * 2.6);
        r = 0.16 * (1 - gFade) + 0.060 * gFade;
        g = 0.14 * (1 - gFade) + 0.054 * gFade;
        b = 0.12 * (1 - gFade) + 0.048 * gFade;
      }

      const idx = (y * width + x) * 4;
      data[idx] = r;
      data[idx + 1] = g;
      data[idx + 2] = b;
      data[idx + 3] = 1.0;
    }
  }

  const equirectTex = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  equirectTex.mapping = THREE.EquirectangularReflectionMapping;
  equirectTex.colorSpace = THREE.LinearSRGBColorSpace;
  equirectTex.magFilter = THREE.LinearFilter;
  equirectTex.minFilter = THREE.LinearFilter;
  equirectTex.needsUpdate = true;

  const pmrem = new THREE.PMREMGenerator(renderer);
  pmrem.compileEquirectangularShader();
  const envRT = pmrem.fromEquirectangular(equirectTex);
  pmrem.dispose();

  return {
    envMap: envRT.texture,
    backgroundTex: equirectTex,
    sunDirection: sunDir
  };
}

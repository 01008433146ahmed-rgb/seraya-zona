#!/usr/bin/env node
// Syncs & bundles self-hosted browser runtime libs from node_modules/ into vendor/
// so index.html, doc-map.html, and hd25d-three.html run 100% offline with ZERO CDN requests.

import { copyFileSync, mkdirSync, existsSync, rmSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import * as esbuild from 'esbuild';

const ROOT = resolve(import.meta.dirname, '..');

const COPY_FILES = [
  ['node_modules/maplibre-gl/dist/maplibre-gl.js', 'vendor/maplibre-gl/maplibre-gl.js'],
  ['node_modules/maplibre-gl/dist/maplibre-gl.css', 'vendor/maplibre-gl/maplibre-gl.css'],
  ['node_modules/maplibre-gl/dist/maplibre-gl-csp-worker.js', 'vendor/maplibre-gl/maplibre-gl-csp-worker.js'],
  ['node_modules/maplibre-contour/dist/index.min.js', 'vendor/maplibre-contour/index.min.js'],
  ['node_modules/mediabunny/dist/bundles/mediabunny.min.mjs', 'vendor/mediabunny/mediabunny.min.mjs']
];

let copied = 0;
for (const [srcRel, dstRel] of COPY_FILES) {
  const src = resolve(ROOT, srcRel);
  const dst = resolve(ROOT, dstRel);
  if (!existsSync(src)) {
    throw new Error(`Missing source file in node_modules: ${srcRel}`);
  }
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  copied++;
}

// 1. Single self-contained minified ESM bundle of Three.js (r187+)
const threeOut = resolve(ROOT, 'vendor/three/three.module.min.js');
mkdirSync(dirname(threeOut), { recursive: true });
const staleCore = resolve(ROOT, 'vendor/three/three.core.min.js');
if (existsSync(staleCore)) rmSync(staleCore, { force: true });
await esbuild.build({
  entryPoints: [resolve(ROOT, 'node_modules/three/build/three.module.js')],
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  outfile: threeOut
});

// 2. Single self-contained minified ESM bundle of @deck.gl/maplibre v9.4 + layers/geo-layers/extensions
const deckOut = resolve(ROOT, 'vendor/deckgl/deckgl-maplibre.bundle.mjs');
mkdirSync(dirname(deckOut), { recursive: true });
await esbuild.build({
  stdin: {
    contents: `
      export { MapLibreOverlay, MapLibreOverlay as MapboxOverlay } from '@deck.gl/maplibre';
      export { Layer, CompositeLayer, COORDINATE_SYSTEM } from '@deck.gl/core';
      export { ArcLayer, PathLayer, PolygonLayer, ScatterplotLayer, LineLayer, BitmapLayer } from '@deck.gl/layers';
      export { TripsLayer } from '@deck.gl/geo-layers';
      export { MaskExtension, PathStyleExtension } from '@deck.gl/extensions';
    `,
    resolveDir: ROOT,
    loader: 'js'
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  outfile: deckOut
});

// 3. Self-hosted three.quarks sharing the EXACT same local vendor/three/three.module.min.js singleton
const quarksOut = resolve(ROOT, 'vendor/three-quarks/three.quarks.bundle.mjs');
mkdirSync(dirname(quarksOut), { recursive: true });
await esbuild.build({
  stdin: {
    contents: `export * from 'three.quarks';`,
    resolveDir: ROOT,
    loader: 'js'
  },
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'es2022',
  minify: true,
  outfile: quarksOut,
  plugins: [
    {
      name: 'remap-three-singleton',
      setup(build) {
        build.onResolve({ filter: /^three$/ }, () => ({
          path: '../three/three.module.min.js',
          external: true
        }));
      }
    }
  ]
});

console.log(`[vendor:sync] Copied ${copied} files + built self-hosted three.module.min.js, deckgl-maplibre.bundle.mjs, and three.quarks.bundle.mjs`);

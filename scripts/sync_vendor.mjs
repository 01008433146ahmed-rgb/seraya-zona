#!/usr/bin/env node
// Syncs self-hosted browser runtime bundles from node_modules/ into vendor/
// so index.html, doc-map.html, and hd25d-three.html run 100% offline with ZERO CDN requests.

import { copyFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');

const FILES = [
  ['node_modules/maplibre-gl/dist/maplibre-gl.js', 'vendor/maplibre-gl/maplibre-gl.js'],
  ['node_modules/maplibre-gl/dist/maplibre-gl.css', 'vendor/maplibre-gl/maplibre-gl.css'],
  ['node_modules/maplibre-gl/dist/maplibre-gl-csp-worker.js', 'vendor/maplibre-gl/maplibre-gl-csp-worker.js'],
  ['node_modules/maplibre-contour/dist/index.min.js', 'vendor/maplibre-contour/index.min.js'],
  ['node_modules/mediabunny/dist/bundles/mediabunny.min.mjs', 'vendor/mediabunny/mediabunny.min.mjs'],
  ['node_modules/three/build/three.module.min.js', 'vendor/three/three.module.min.js'],
  ['node_modules/three/build/three.core.min.js', 'vendor/three/three.core.min.js']
];

let copied = 0;
for (const [srcRel, dstRel] of FILES) {
  const src = resolve(ROOT, srcRel);
  const dst = resolve(ROOT, dstRel);
  if (!existsSync(src)) {
    throw new Error(`Missing source file in node_modules: ${srcRel}`);
  }
  mkdirSync(dirname(dst), { recursive: true });
  copyFileSync(src, dst);
  copied++;
}

console.log(`[vendor:sync] Copied ${copied} self-hosted runtime files into vendor/`);

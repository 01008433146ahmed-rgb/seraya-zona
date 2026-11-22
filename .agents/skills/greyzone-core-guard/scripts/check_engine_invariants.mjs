#!/usr/bin/env node
// greyzone-core-guard executable invariant auditor (Windows path-normalized)

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '../../../..');
const IGNORE_DIRS = new Set(['.git', '.research', '.agents', 'node_modules', 'vendor', 'src-tauri', 'dist', 'assets']);

function normalizeRel(p) {
  return String(p).replace(/\\/g, '/');
}

function stripComments(src) {
  const out = src.split('');
  let i = 0;
  const n = src.length;
  const blank = (a, b) => { for (let k = a; k < b; k++) if (out[k] !== '\n') out[k] = ' '; };
  while (i < n) {
    const c = src[i], d = src[i + 1];
    if (c === '/' && d === '/') {
      let j = i; while (j < n && src[j] !== '\n') j++; blank(i, j); i = j;
    } else if (c === '/' && d === '*') {
      let j = i + 2; while (j < n && !(src[j] === '*' && src[j + 1] === '/')) j++; blank(i, Math.min(j + 2, n)); i = j + 2;
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n) { if (src[j] === '\\') { j += 2; continue; } if (src[j] === c) break; j++; }
      i = j + 1;
    } else i++;
  }
  return out.join('');
}

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    if (IGNORE_DIRS.has(name)) continue;
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

const CORE_RULES = [
  { id: 'core-no-math-random', re: /\bMath\s*\.\s*random\s*\(/g },
  { id: 'core-no-wall-clock', re: /\bDate\s*\.\s*now\s*\(|\bperformance\s*\.\s*now\s*\(/g },
  { id: 'core-no-dom-audio', re: /\b(window|document|navigator|HTMLElement|CanvasRenderingContext2D|AudioContext|webkitAudioContext)\b/g },
  { id: 'core-no-webgl-three', re: /\b(WebGLRenderingContext|WebGL2RenderingContext|THREE)\b|['"]three['"]/g },
  { id: 'core-no-timers', re: /\b(setTimeout|setInterval|requestAnimationFrame)\b/g }
];

const EXTERNAL_URL_RE = /["'`](https?:\/\/(?!127\.0\.0\.1|localhost|www\.w3\.org)[^"'`\s]+)["'`]/gi;

function lineOf(txt, idx) {
  let l = 1; for (let i = 0; i < idx; i++) if (txt[i] === '\n') l++; return l;
}

const violations = [];
const shaderBudgets = [];
let coreFilesChecked = 0;

for (const full of walk(ROOT)) {
  const rel = normalizeRel(relative(ROOT, full));
  if (rel === 'game.backup.html') continue;
  const isJs = /\.(?:m?js|ts)$/.test(rel);
  const isHtml = /\.html$/.test(rel);
  const isCss = /\.css$/.test(rel);
  if (!isJs && !isHtml && !isCss) continue;

  const raw = readFileSync(full, 'utf8');
  const clean = isJs ? stripComments(raw) : raw.replace(/<!--[\s\S]*?-->/g, '');

  if (rel.startsWith('src/core/') && isJs) {
    coreFilesChecked++;
    for (const r of CORE_RULES) {
      r.re.lastIndex = 0;
      let m;
      while ((m = r.re.exec(clean)) !== null) {
        violations.push({ file: rel, line: lineOf(clean, m.index), rule: r.id, match: m[0] });
      }
    }
  }

  if (rel.startsWith('src/') && isJs) {
    // Check per-shader fragment blocks (split by const *_FRAG or fallback full file)
    const fragBlocks = clean.match(/FRAG\s*=\s*`[\s\S]*?`/g) || [];
    const targets = fragBlocks.length ? fragBlocks : [clean];
    let maxInFile = 0;
    for (const blk of targets) {
      const count = (blk.match(/\buniform\s+(?:lowp\s+|mediump\s+|highp\s+)?sampler(?:2D|3D|Cube|2DArray|2DShadow)\s+\w+/g) || []).length;
      if (count > maxInFile) maxInFile = count;
    }
    if (maxInFile > 0) {
      shaderBudgets.push({ file: rel, maxSamplersPerProgram: maxInFile, limit: 15 });
      if (maxInFile >= 16) {
        violations.push({ file: rel, line: 1, rule: 'shader-sampler-limit', match: `${maxInFile} >= 16` });
      }
    }
  }

  if (isHtml || isCss || (isJs && rel.startsWith('src/'))) {
    EXTERNAL_URL_RE.lastIndex = 0;
    let m;
    while ((m = EXTERNAL_URL_RE.exec(clean)) !== null) {
      violations.push({ file: rel, line: lineOf(clean, m.index), rule: 'offline-no-cdn', match: m[1] });
    }
  }
}

console.log(JSON.stringify({
  ok: violations.length === 0,
  coreFilesChecked,
  shaderBudgets,
  violationsCount: violations.length,
  violations
}, null, 2));

if (violations.length > 0) process.exit(1);

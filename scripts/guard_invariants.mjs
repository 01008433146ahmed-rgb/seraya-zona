#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Architectural Invariants & Offline Guard
// Inspired by The-Ninth-Vigil/tools/guard-rules.mjs (with Windows path norm).
// Checks:
//   1. src/core/ purity: zero DOM, WebGL, Three.js, Math.random(), Date.now()
//   2. Three.js shaders: strictly < 16 fragment texture samplers
//   3. Runtime offline bundle: zero external http(s):// URLs in HTML/JS/CSS
// ═══════════════════════════════════════════════════════════════════════

import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');

export function normalizeRel(p) {
  return String(p).replace(/\\/g, '/');
}

export function stripComments(src) {
  const out = src.split('');
  let i = 0;
  const n = src.length;
  const blank = (from, to) => {
    for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  while (i < n) {
    const c = src[i];
    const d = src[i + 1];
    if (c === '/' && d === '/') {
      let j = i;
      while (j < n && src[j] !== '\n') j++;
      blank(i, j);
      i = j;
    } else if (c === '/' && d === '*') {
      let j = i + 2;
      while (j < n && !(src[j] === '*' && src[j + 1] === '/')) j++;
      blank(i, Math.min(j + 2, n));
      i = j + 2;
    } else if (c === '"' || c === "'" || c === '`') {
      let j = i + 1;
      while (j < n) {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === c) break;
        j++;
      }
      i = j + 1;
    } else {
      i++;
    }
  }
  return out.join('');
}

const IGNORE_DIRS = new Set(['.git', '.research', 'node_modules', 'vendor', 'src-tauri', 'dist', 'assets']);

function walk(dir, acc = []) {
  for (const name of readdirSync(dir)) {
    if (IGNORE_DIRS.has(name)) continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, acc);
    else acc.push(full);
  }
  return acc;
}

const CORE_RULES = [
  { id: 'core-no-math-random', re: /\bMath\s*\.\s*random\s*\(/g, why: 'src/core/ must use seeded nextRand(state)' },
  { id: 'core-no-date-now', re: /\bDate\s*\.\s*now\s*\(|\bperformance\s*\.\s*now\s*\(/g, why: 'src/core/ must be deterministic (no wall clock)' },
  { id: 'core-no-dom', re: /\b(window|document|navigator|HTMLElement|CanvasRenderingContext2D|AudioContext)\b/g, why: 'src/core/ must not touch browser DOM/Audio globals' },
  { id: 'core-no-webgl-three', re: /\b(WebGLRenderingContext|WebGL2RenderingContext|THREE)\b|['"]three['"]/g, why: 'src/core/ must not import or reference WebGL/Three.js' },
  { id: 'core-no-timers', re: /\b(setTimeout|setInterval|requestAnimationFrame)\b/g, why: 'src/core/ must not schedule browser timers' }
];

const RUNTIME_OFFLINE_RULES = [
  { id: 'no-cdn-urls', re: /["'`](https?:\/\/(?!127\.0\.0\.1|localhost)[^"'`\s]+)["'`]/gi, why: 'Runtime HTML/JS/CSS must not reference external CDN/HTTP URLs' }
];

function lineNumberAt(text, index) {
  let line = 1;
  for (let i = 0; i < index; i++) if (text[i] === '\n') line++;
  return line;
}

function countShaderSamplers(src) {
  const matches = src.match(/\buniform\s+(?:lowp\s+|mediump\s+|highp\s+)?sampler(?:2D|3D|Cube|2DArray|2DShadow)\s+\w+/g);
  return matches ? matches.length : 0;
}

export function runGuard({ checkOffline = true } = {}) {
  const files = walk(ROOT);
  const violations = [];
  const shaderReport = [];

  for (const full of files) {
    const rel = normalizeRel(relative(ROOT, full));
    if (rel === 'game.backup.html') continue;
    const isJs = /\.(?:m?js)$/.test(rel);
    const isHtml = /\.html$/.test(rel);
    const isCss = /\.css$/.test(rel);
    if (!isJs && !isHtml && !isCss) continue;

    const raw = readFileSync(full, 'utf8');
    const clean = isJs ? stripComments(raw) : raw.replace(/<!--[\s\S]*?-->/g, '');

    if (rel.startsWith('src/core/') && isJs) {
      for (const rule of CORE_RULES) {
        rule.re.lastIndex = 0;
        let m;
        while ((m = rule.re.exec(clean)) !== null) {
          violations.push({
            file: rel,
            line: lineNumberAt(clean, m.index),
            rule: rule.id,
            detail: `${rule.why} (matched: ${m[0]})`
          });
        }
      }
    }

    if (rel.startsWith('src/') && isJs) {
      const samplerCount = countShaderSamplers(clean);
      if (samplerCount > 0) {
        shaderReport.push({ file: rel, samplers: samplerCount });
        if (samplerCount >= 16) {
          violations.push({
            file: rel,
            line: 1,
            rule: 'shader-sampler-limit',
            detail: `Shader declares ${samplerCount} samplers (must be strictly < 16)`
          });
        }
      }
    }

    if (checkOffline && (isHtml || (isJs && rel.startsWith('src/')) || isCss)) {
      for (const rule of RUNTIME_OFFLINE_RULES) {
        rule.re.lastIndex = 0;
        let m;
        while ((m = rule.re.exec(clean)) !== null) {
          // Allow SVG/XML namespace URIs (not network fetches)
          if (/^https?:\/\/www\.w3\.org\//i.test(m[1])) continue;
          violations.push({
            file: rel,
            line: lineNumberAt(clean, m.index),
            rule: rule.id,
            detail: `${rule.why}: ${m[1]}`
          });
        }
      }
    }
  }

  return { ok: violations.length === 0, violations, shaderReport };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const res = runGuard();
  if (res.shaderReport.length) {
    console.log('[guard] Shader fragment samplers:', res.shaderReport.map((s) => `${s.file}=${s.samplers}/15`).join(', '));
  }
  if (!res.ok) {
    console.error(`[guard] FAILED with ${res.violations.length} violation(s):`);
    for (const v of res.violations) {
      console.error(`  - ${v.file}:${v.line} [${v.rule}] ${v.detail}`);
    }
    process.exit(1);
  }
  console.log('[guard] PASS — src/core purity, shader sampler budget (<16), and offline runtime invariants verified.');
}

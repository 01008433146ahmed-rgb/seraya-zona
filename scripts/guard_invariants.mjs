#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Architectural Invariants & Offline Guard
// Inspired by The-Ninth-Vigil/tools/guard-rules.mjs (with Windows path norm).
// Checks:
//   1. src/core/ purity: zero DOM, WebGL, Three.js, Math.random(), Date.now()
//   2. Three.js shaders: strictly < 16 fragment texture samplers
//   3. Runtime offline bundle: zero external http(s):// URLs in HTML/JS/CSS
// ═══════════════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { I18N } from '../src/i18n.js';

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

export function runCoreGuardSubprocess() {
  const scriptPath = join(ROOT, '.agents', 'skills', 'greyzone-core-guard', 'scripts', 'check_engine_invariants.mjs');
  const stdout = execFileSync(process.execPath, [scriptPath], {
    cwd: ROOT,
    encoding: 'utf8',
    windowsHide: true
  });
  const parsed = JSON.parse(stdout);
  return parsed;
}

// v1.2 Bakhmut layout, centered HQ (8, 13), symmetric mortars (5, 13)/(11, 13), deterministic 3-tier AI flanking/armor rules, passability matrix & combined-arms balance. Normalize Windows checkouts before checking the approved snapshot.
const APPROVED_CORE_HASHES = Object.freeze({
  'src/core/ai.js': 'e362c56ff4708208171c946e30d74ef8d6b83ba319dd270fde487e20e094f72c',
  'src/core/combat.js': 'e5ffa021c84bfa16f5b102956e9e27109da23814a6cdfdec43e6c631e963e5f1',
  'src/core/config.js': '12c83f51b88d0335f5c099ba1753b304a6540ce0927b8e727ad758b5fb51082d',
  'src/core/map.js': '10b9ee641d8e23e5416007008931bee1fa6cbc78d454af7c9b4dc09418cf0083',
  'src/core/state.js': '9c8daf53c9dab7e68bcee97f68c22ee2308bbf0dfa835fb138bf506cc43da4a4',
  'src/core/units.js': '76bc600373e34bf397930b1d2fdce0c6372e900bfb2c6577b12b5437fded0d33'
});
export const APPROVED_CORE_DIFF_FILES = Object.freeze(Object.keys(APPROVED_CORE_HASHES));

// Pin source at Git's LF line endings, and hash the original WebP byte for byte.
export const FROZEN_3D_FILES = Object.freeze({
  'src/view/engine3d/terrain3dMeshes.js': '3be098e97aa4efc998a5c7fd8ad8de13a60e3e02784e0846142ab8a6457af6d7',
  'src/view/engine3d/textures3d.js': '80929344d04bea2c58fddc95231194bfd08f2345e7e3fa70b26fd9c602a6bd82',
  'src/view/engine3d/meshBuilder.js': 'f9b55396196f233fad50432ca8f401877f9974039f4008cd9d2fa96e5069f4c9',
  'src/view/engine3d/shaders3d.js': '93ee28f705040094a146c4d1b962e08376e9ec849753b996a86fed81d2074c5b',
  'assets/hud/menu_splash_bakhmut.webp': '96ad42272b4a43a81f383aad2a879c5c399bbb3e8295056af4bd9f09c2be8695'
});

export function checkFrozen3D() {
  const changed = [];
  for (const [file, expected] of Object.entries(FROZEN_3D_FILES)) {
    try {
      const data = readFileSync(join(ROOT, file));
      const source = file.endsWith('.js') ? data.toString('utf8').replace(/\r\n/g, '\n') : data;
      if (createHash('sha256').update(source).digest('hex') !== expected) changed.push(file);
    } catch {
      changed.push(file);
    }
  }
  return changed;
}

export function checkCoreDiffLock(baseRef = '6b75b56') {
  const approvedSet = new Set();
  for (const file of APPROVED_CORE_DIFF_FILES) {
    const source = readFileSync(join(ROOT, file), 'utf8').replace(/\r\n/g, '\n');
    if (createHash('sha256').update(source).digest('hex') === APPROVED_CORE_HASHES[file]) approvedSet.add(file);
  }
  const changed = new Set();
  const collectGitNames = (args) => {
    try {
      const out = execFileSync('git', args, {
        cwd: ROOT,
        encoding: 'utf8',
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'ignore']
      });
      for (const rawLine of out.split(/\r?\n/)) {
        const clean = normalizeRel(rawLine.trim());
        if (clean.startsWith('src/core/')) changed.add(clean);
      }
      return true;
    } catch {
      return false;
    }
  };
  if (!collectGitNames(['diff', '--name-only', baseRef, '--', 'src/core/'])) {
    collectGitNames(['diff', '--name-only', 'HEAD', '--', 'src/core/']);
  }
  collectGitNames(['diff', '--name-only', '--cached', '--', 'src/core/']);
  const allChanged = [...changed].sort();
  const approvedChanged = allChanged.filter((f) => approvedSet.has(f));
  const unapprovedChanged = allChanged.filter((f) => !approvedSet.has(f));
  return {
    ok: unapprovedChanged.length === 0,
    unapprovedCount: unapprovedChanged.length,
    approvedChanged,
    unapprovedChanged
  };
}

export function checkI18nParity() {
  const ruKeys = Object.keys(I18N.ru || {});
  const enKeys = Object.keys(I18N.en || {});
  const missingInEn = ruKeys.filter((k) => !(k in I18N.en));
  const missingInRu = enKeys.filter((k) => !(k in I18N.ru));
  return {
    ok: missingInEn.length === 0 && missingInRu.length === 0,
    ruCount: ruKeys.length,
    enCount: enKeys.length,
    missingInEn,
    missingInRu
  };
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.filename)) {
  const coreAudit = runCoreGuardSubprocess();
  if (!coreAudit?.ok || coreAudit.violationsCount !== 0) {
    console.error(`[guard] FAILED core audit (violationsCount=${coreAudit?.violationsCount ?? 'err'}):`, coreAudit?.violations || []);
    process.exit(1);
  }

  const res = runGuard();
  const i18n = checkI18nParity();
  if (!i18n.ok) {
    res.ok = false;
    res.violations.push({
      file: 'src/i18n.js',
      line: 1,
      rule: 'i18n-parity',
      detail: `RU/EN parity mismatch: missingInEn=${i18n.missingInEn.join(',') || 'none'} | missingInRu=${i18n.missingInRu.join(',') || 'none'}`
    });
  }

  const shaders3dBudget = (coreAudit.shaderBudgets || []).find((b) => b.file === 'src/view/engine3d/shaders3d.js');
  if (shaders3dBudget && shaders3dBudget.maxSamplersPerProgram > 14) {
    res.ok = false;
    res.violations.push({
      file: 'src/view/engine3d/shaders3d.js',
      line: 1,
      rule: 'shader-sampler-step1-cap',
      detail: `shaders3d.js declares ${shaders3dBudget.maxSamplersPerProgram}/15 samplers (must be <= 14/15)`
    });
  }

  const frozenDiff = checkFrozen3D();
  console.log(`[guard] FROZEN_3D_DIFF_COUNT=${frozenDiff.length}`);
  if (frozenDiff.length && !process.argv.includes('--allow-frozen-3d')) {
    res.ok = false;
    for (const file of frozenDiff) {
      res.violations.push({file, line: 1, rule: 'frozen-3d', detail: 'Missing file or SHA-256 mismatch'});
    }
  }

  const coreDiffLock = checkCoreDiffLock();
  if (!coreDiffLock.ok) {
    res.ok = false;
    for (const f of coreDiffLock.unapprovedChanged) {
      res.violations.push({
        file: f,
        line: 1,
        rule: 'core-diff-lock',
        detail: `Unapproved core file or snapshot (approved paths: ${APPROVED_CORE_DIFF_FILES.join(', ')})`
      });
    }
  }

  if (res.shaderReport.length) {
    console.log('[guard] Shader fragment samplers:', res.shaderReport.map((s) => `${s.file}=${s.samplers}/15`).join(', '));
  }
  console.log(`[guard] Core invariant audit: violationsCount=${coreAudit.violationsCount}, coreFilesChecked=${coreAudit.coreFilesChecked}`);
  console.log(`[guard] Core diff lock: UNAPPROVED_CORE_DIFF_COUNT=${coreDiffLock.unapprovedCount} (approvedChanged=${coreDiffLock.approvedChanged.join(',') || 'none'})`);
  console.log(`[guard] RU/EN parity: ${i18n.ok ? '100%' : 'FAIL'} (${i18n.ruCount}/${i18n.enCount} keys)`);

  if (!res.ok) {
    console.error(`[guard] FAILED with ${res.violations.length} violation(s):`);
    for (const v of res.violations) {
      console.error(`  - ${v.file}:${v.line} [${v.rule}] ${v.detail}`);
    }
    process.exit(1);
  }
  console.log('[guard] PASS — src/core purity (violationsCount=0), shaders3d<=14/15, RU/EN 100%, and offline runtime invariants verified.');
}

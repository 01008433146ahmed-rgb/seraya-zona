#!/usr/bin/env -S deno run --allow-read --allow-write
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Offline VK Play Release Packager & Auditor
// Compatible with both Deno (`deno run --allow-read --allow-write tools/build_vkplay.mjs`)
// and Node.js (`node tools/build_vkplay.mjs`).
//
// Produces a clean, 100% offline-capable `dist/` directory containing ONLY
// production game assets (zero CDN/external URLs, zero dev/debug artifacts).
// ═══════════════════════════════════════════════════════════════════════════

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST = path.join(ROOT, 'dist');

const INCLUDE_FILES = [
  'index.html',
  'styles/main.css'
];

const INCLUDE_DIRS = [
  'src',
  'assets'
];

const FORBIDDEN_EXT = new Set(['.png', '.jpg', '.jpeg', '.log', '.bak', '.tmp', '.md']);

function cleanDir(dir) {
  if (fs.existsSync(dir)) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  fs.mkdirSync(dir, { recursive: true });
}

function collectFiles(relDir, out = []) {
  const abs = path.join(ROOT, relDir);
  if (!fs.existsSync(abs)) return out;
  for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
    const childRel = path.join(relDir, entry.name);
    if (entry.isDirectory()) {
      collectFiles(childRel, out);
    } else if (entry.isFile()) {
      const ext = path.extname(entry.name).toLowerCase();
      if (!FORBIDDEN_EXT.has(ext)) {
        out.push(childRel);
      }
    }
  }
  return out;
}

function copyFileRel(relPath) {
  const src = path.join(ROOT, relPath);
  const dst = path.join(DIST, relPath);
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  fs.copyFileSync(src, dst);
  return fs.statSync(dst).size;
}

async function runReleaseAudits(copiedRelFiles) {
  const errors = [];

  // 1. Zero external network URLs audit across ALL dist/ files
  const urlRe = /(https?:\/\/|\/\/cdn\.|fonts\.googleapis\.com|fonts\.gstatic\.com|unpkg\.com|jsdelivr\.net)/gi;
  for (const rel of copiedRelFiles) {
    if (rel.toLowerCase().endsWith('.glb')) continue;
    const abs = path.join(DIST, rel);
    const content = fs.readFileSync(abs, 'utf8');
    const lines = content.split(/\r?\n/);
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
      const m = line.match(urlRe);
      if (m) {
        errors.push(`External URL detected in dist/${rel}:${idx + 1}: ${m[0]}`);
      }
    });
  }

  // 2. Zero banned 2D Canvas APIs in dist/src/view/*.js and dist/src/ui/*.js
  const bannedRe = /(\.filter\s*=|getImageData|putImageData|shadowBlur)/;
  for (const rel of copiedRelFiles) {
    const norm = rel.replace(/\\/g, '/');
    if (!norm.startsWith('src/view/') && !norm.startsWith('src/ui/')) continue;
    const abs = path.join(DIST, rel);
    const lines = fs.readFileSync(abs, 'utf8').split(/\r?\n/);
    lines.forEach((line, idx) => {
      const trimmed = line.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
      const m = line.match(bannedRe);
      if (m) {
        errors.push(`Banned Canvas API (${m[1]}) in dist/${rel}:${idx + 1}`);
      }
    });
  }

  // 3. 100% RU/EN i18n parity audit + 26-unit HD sprite, 3D rig, matchup & 8-puzzle completeness audit
  const i18nMod = await import(`file://${path.join(DIST, 'src/i18n.js').replace(/\\/g, '/')}`);
  const cfgMod = await import(`file://${path.join(DIST, 'src/core/config.js').replace(/\\/g, '/')}`);
  const glossMod = await import(`file://${path.join(DIST, 'src/view/glossary.js').replace(/\\/g, '/')}`);
  const cat3dMod = await import(`file://${path.join(DIST, 'src/view/engine3d/unitCatalog3d.js').replace(/\\/g, '/')}`);
  const pzMod = await import(`file://${path.join(DIST, 'src/ui/tacticalPuzzles.js').replace(/\\/g, '/')}`);

  const ruKeys = Object.keys(i18nMod.I18N.ru);
  const enKeys = Object.keys(i18nMod.I18N.en);
  const missEn = ruKeys.filter((k) => !(k in i18nMod.I18N.en));
  const missRu = enKeys.filter((k) => !(k in i18nMod.I18N.ru));
  if (missEn.length || missRu.length) {
    errors.push(`i18n parity mismatch: missEn=${missEn.length}, missRu=${missRu.length}`);
  }

  const hdSrc = fs.readFileSync(path.join(DIST, 'src/view/hdAssets.js'), 'utf8');
  for (const u of cfgMod.UNIT_LIST) {
    const m = glossMod.UNIT_MATCHUPS[u.id];
    if (!m) {
      errors.push(`Missing Who-Beats-Whom matchup for unit: ${u.id}`);
    } else {
      for (const mk of [...(m.strong || []), ...(m.weak || [])]) {
        if (!(`match.${mk}` in i18nMod.I18N.ru) || !(`match.${mk}` in i18nMod.I18N.en)) {
          errors.push(`Missing i18n key match.${mk} referenced by unit ${u.id}`);
        }
      }
    }
    const sp = u.spriteType || u.id;
    if (!hdSrc.includes(`case '${sp}':`)) {
      errors.push(`Missing HD sprite case '${sp}' in hdAssets.js for unit: ${u.id}`);
    }
  }

  const rigCount = cat3dMod.getRegisteredUnitRigCount();
  if (rigCount !== cfgMod.UNIT_LIST.length) {
    errors.push(`3D rig count mismatch: registered=${rigCount}, expected=${cfgMod.UNIT_LIST.length}`);
  }
  const puzzleCount = Array.isArray(pzMod.PUZZLE_DEFS) ? pzMod.PUZZLE_DEFS.length : 0;
  if (puzzleCount !== 8) {
    errors.push(`Tactical Trainer puzzle count mismatch: ${puzzleCount} (expected 8)`);
  }

  // 4. Verify index.html references only relative local assets
  const html = fs.readFileSync(path.join(DIST, 'index.html'), 'utf8');
  if (!html.includes('./styles/main.css') || !html.includes('./src/main.js')) {
    errors.push('dist/index.html missing expected local relative module/style entrypoints');
  }

  return {
    errors,
    i18nCount: ruKeys.length,
    unitCount: cfgMod.UNIT_LIST.length,
    rigCount,
    puzzleCount
  };
}

async function main() {
  console.log('[VKPLAY BUILD] Cleaning dist/ ...');
  cleanDir(DIST);

  const files = [...INCLUDE_FILES];
  for (const dir of INCLUDE_DIRS) {
    collectFiles(dir, files);
  }

  let totalBytes = 0;
  for (const rel of files) {
    totalBytes += copyFileRel(rel);
  }

  // Write offline VK Play manifest metadata
  const manifest = {
    name: 'СЕРАЯ ЗОНА — GREY ZONE 2026',
    shortName: 'GREY ZONE 2026',
    version: '1.0.0-rc2-3d',
    entry: 'index.html',
    offlineReady: true,
    externalDependencies: 0,
    webgl3dTheater: true,
    languages: ['ru', 'en'],
    recommendedResolutions: ['1920x1080', '1440x900', '1366x768', '1280x720'],
    builtAt: new Date().toISOString()
  };
  const manifestPath = path.join(DIST, 'vkplay.manifest.json');
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
  totalBytes += fs.statSync(manifestPath).size;

  const audit = await runReleaseAudits(files);
  if (audit.errors.length > 0) {
    console.error('[VKPLAY BUILD] AUDIT FAILED:');
    for (const err of audit.errors) console.error('  -', err);
    process.exit(1);
  }

  console.log(
    `[VKPLAY BUILD] SUCCESS! ${files.length + 1} files (${(totalBytes / 1024).toFixed(1)} KB) -> dist/`
  );
  console.log(
    `[VKPLAY AUDIT] 0 external URLs | 0 banned Canvas APIs | i18n ${audit.i18nCount}/${audit.i18nCount} | HD & 3D rigs ${audit.rigCount}/${audit.unitCount} | Puzzles ${audit.puzzleCount}/8`
  );
}

main();

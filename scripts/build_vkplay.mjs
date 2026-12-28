#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — VK Play Production Bundle Builder & Static Auditor (Step 7)
// Builds a clean, 100% self-contained, relative-path production bundle in `dist/`
// and an upload-ready archive in `build/grey-zone-2026-vkplay.zip`, then runs
// strict static audits (0 external CDN URLs, 0 dev files/maps, 0 broken imports,
// 0 root-absolute paths, DEV buttons hidden by default).
// ═══════════════════════════════════════════════════════════════════════════

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync
} from 'node:fs';
import { dirname, extname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = dirname(__filename);
const ROOT = resolve(__dirname, '..');
const DIST = resolve(ROOT, 'dist');
const BUILD_DIR = resolve(ROOT, 'build');
const ZIP_OUT = resolve(BUILD_DIR, 'grey-zone-2026-vkplay.zip');
const RESEARCH_DIR = resolve(ROOT, '.research');

// Strict production whitelist — ZERO .research/, scripts/, docmap/, .git/, *.map, *.ts, backups
const COPY_ENTRIES = [
  { src: 'index.html', dst: 'index.html', isFile: true },
  { src: 'styles/main.css', dst: 'styles/main.css', isFile: true },
  { src: 'src/main.js', dst: 'src/main.js', isFile: true },
  { src: 'src/i18n.js', dst: 'src/i18n.js', isFile: true },
  { src: 'src/core', dst: 'src/core', isFile: false },
  { src: 'src/data', dst: 'src/data', isFile: false },
  { src: 'src/ui', dst: 'src/ui', isFile: false },
  { src: 'src/view', dst: 'src/view', isFile: false },
  { src: 'src/platform/vkplayBridge.js', dst: 'src/platform/vkplayBridge.js', isFile: true },
  { src: 'assets/audio/radio', dst: 'assets/audio/radio', isFile: false },
  { src: 'assets/audio/sfx', dst: 'assets/audio/sfx', isFile: false },
  { src: 'assets/audio/ambience', dst: 'assets/audio/ambience', isFile: false },
  { src: 'assets/audio/music', dst: 'assets/audio/music', isFile: false },
  { src: 'assets/audio/voice', dst: 'assets/audio/voice', isFile: false },
  { src: 'assets/hud', dst: 'assets/hud', isFile: false },
  { src: 'assets/models', dst: 'assets/models', isFile: false },
  { src: 'assets/ui/portraits', dst: 'assets/ui/portraits', isFile: false },
  { src: 'assets/ui/blueprints', dst: 'assets/ui/blueprints', isFile: false },
  { src: 'assets/ui/support', dst: 'assets/ui/support', isFile: false },
  { src: 'vendor/three', dst: 'vendor/three', isFile: false },
  { src: 'vendor/three-quarks', dst: 'vendor/three-quarks', isFile: false }
];

const EXCLUDED_EXT_RE = /\.(map|ts|bak|tmp|md|mp4|webm|mov|avi|psd|log)$/i;
const EXCLUDED_NAME_RE = /^(\.git|\.research|node_modules|scripts|tests?|portraits_raw|support_raw|Thumbs\.db|\.DS_Store|game\.backup\.html)$/i;

function isAllowedProdFile(absPath) {
  const base = absPath.split(/[\\/]/).pop() || '';
  if (EXCLUDED_NAME_RE.test(base)) return false;
  if (EXCLUDED_EXT_RE.test(base)) return false;
  return true;
}

function stageDist() {
  if (existsSync(DIST)) {
    const hasDistGit = existsSync(join(DIST, '.git'));
    if (hasDistGit) {
      for (const name of readdirSync(DIST)) {
        if (name === '.git') continue;
        rmSync(join(DIST, name), { recursive: true, force: true });
      }
    } else {
      try {
        rmSync(DIST, { recursive: true, force: true });
      } catch (err) {
        if (err && (err.code === 'EBUSY' || err.code === 'EPERM')) {
          for (const name of readdirSync(DIST)) {
            if (name === '.git') continue;
            rmSync(join(DIST, name), { recursive: true, force: true });
          }
        } else {
          throw err;
        }
      }
    }
  }
  mkdirSync(DIST, { recursive: true });

  for (const entry of COPY_ENTRIES) {
    const srcAbs = resolve(ROOT, entry.src);
    const dstAbs = resolve(DIST, entry.dst);
    if (!existsSync(srcAbs)) {
      throw new Error(`Missing required production input: ${entry.src}`);
    }
    mkdirSync(dirname(dstAbs), { recursive: true });
    if (entry.isFile) {
      cpSync(srcAbs, dstAbs);
    } else {
      cpSync(srcAbs, dstAbs, {
        recursive: true,
        filter: (srcPath) => isAllowedProdFile(srcPath)
      });
    }
  }
}

function walkFiles(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === '.git') continue;
    const full = join(dir, name);
    const st = statSync(full);
    if (st.isDirectory()) {
      walkFiles(full, out);
    } else {
      out.push({
        abs: full,
        rel: relative(DIST, full).replace(/\\/g, '/'),
        bytes: st.size
      });
    }
  }
  return out;
}

function stripCodeComments(raw, ext) {
  if (ext === '.html') {
    return raw.replace(/<!--[\s\S]*?-->/g, '');
  }
  if (ext === '.css') {
    return raw.replace(/\/\*[\s\S]*?\*\//g, '');
  }
  // JS / MJS: strip block comments and line comments (preserving protocol // inside strings? check below)
  return raw
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\'"`])\/\/[^\n]*/g, '$1');
}

// Match literal relative module specifiers only. Consume comments and strings
// separately so code samples, shader sources and asset URLs stay untouched.
const moduleRe = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\x60(?:\\.|[^\x60\\])*\x60|(\b(?:import\s*(?:\(\s*)?|(?:export|import)\s*(?:(?:[\w$]+\s*,?\s*)?(?:\*\s*(?:as\s+[\w$]+)?|\{[^}]*\})?)\s*from\s*))(['"])(\.\.?\/[^'"\r\n]+)\2/g;
const versioned = (spec, hash) => {
  const [url, fragment] = spec.split(/(?=#)/, 2);
  const [file, query] = url.split('?');
  const params = new URLSearchParams(query);
  params.delete('v');
  return file + '?v=' + hash + (params.size ? '&' + params : '') + (fragment || '');
};

function versionGraph(files) {
  const hash = createHash('sha256');
  for (const f of [...files].sort((a,b) => a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0)) {
    hash.update(f.rel + '\0' + f.bytes + '\0').update(readFileSync(f.abs));
  }
  const buildHash = hash.digest('hex').slice(0, 12);
  for (const f of files) {
    const html = f.rel === 'index.html';
    if (!html && !/^src\/.*\.m?js$/i.test(f.rel)) continue;
    const raw = readFileSync(f.abs, 'utf8');
    const out = html
      ? raw.replace(/(\b(?:src|href)\s*=\s*['"])(\.\/(?:src\/main\.js|styles\/main\.css)(?:[?#][^'"]*)?)/g,
          (_, prefix, spec) => prefix + versioned(spec, buildHash))
      : raw.replace(moduleRe, (all, prefix, quote, spec) =>
          spec && /\.m?js(?:[?#]|$)/.test(spec) ? prefix + quote + versioned(spec, buildHash) + quote : all);
    if (out !== raw) writeFileSync(f.abs, out);
    f.bytes = Buffer.byteLength(out);
  }
  return buildHash;
}

function auditDist(files, buildHash) {
  const errors = [];

  // 1. Forbidden files check
  const forbiddenHits = [];
  for (const f of files) {
    const segs = f.rel.split('/');
    if (
      segs.some((s) => EXCLUDED_NAME_RE.test(s)) ||
      EXCLUDED_EXT_RE.test(f.rel) ||
      /^verify_/i.test(segs[segs.length - 1])
    ) {
      forbiddenHits.push(f.rel);
    }
  }
  if (forbiddenHits.length > 0) {
    errors.push(`Forbidden dev/temp files found in dist/: ${forbiddenHits.join(', ')}`);
  }

  // 2. External CDN / HTTP(S) URL static scan across non-vendor production files
  const externalUrlRe = /(?:https?:\/\/|(?<=["'`(\s])\/\/)(?!(?:127\.0\.0\.1|localhost|www\.w3\.org))[a-z0-9.-]+\.[a-z]{2,}(?:\/[^\s"'`<>)]*)?/gi;
  const cdnHits = [];
  for (const f of files) {
    if (f.rel.startsWith('vendor/')) continue;
    const ext = extname(f.rel).toLowerCase();
    if (!['.html', '.js', '.mjs', '.css', '.json'].includes(ext)) continue;
    const raw = readFileSync(f.abs, 'utf8');
    const clean = ext === '.json' ? raw : stripCodeComments(raw, ext);
    externalUrlRe.lastIndex = 0;
    let m;
    while ((m = externalUrlRe.exec(clean)) !== null) {
      cdnHits.push({ file: f.rel, url: m[0] });
    }
  }
  if (cdnHits.length > 0) {
    errors.push(`External CDN/URL references found in dist/: ${JSON.stringify(cdnHits)}`);
  }

  // 3. Relative path & broken local link audit in index.html
  const indexHtmlPath = resolve(DIST, 'index.html');
  if (!existsSync(indexHtmlPath)) {
    errors.push('dist/index.html is missing');
  } else {
    const html = readFileSync(indexHtmlPath, 'utf8');
    for (const entry of ['./src/main.js', './styles/main.css']) {
      if (!html.includes(entry + '?v=' + buildHash)) errors.push('Missing version on ' + entry);
    }
    const attrRe = /\b(?:src|href)\s*=\s*["']([^"']+)["']/gi;
    let m;
    while ((m = attrRe.exec(html)) !== null) {
      const ref = m[1].trim();
      if (!ref || ref.startsWith('data:') || ref.startsWith('#')) continue;
      if (/^(?:https?:)?\/\//i.test(ref)) {
        errors.push(`External URL in index.html: ${ref}`);
      } else if (ref.startsWith('/')) {
        errors.push(`Root-absolute path in index.html (breaks VK iframe subpaths): ${ref}`);
      } else {
        const cleanRef = ref.split('?')[0].split('#')[0];
        const targetAbs = resolve(DIST, cleanRef);
        if (!existsSync(targetAbs)) {
          errors.push(`Broken local asset link in index.html: ${ref}`);
        }
      }
    }

    // 4. Production DEV buttons hidden by default in index.html
    for (const devId of ['title-dev-unlock-btn', 'menu-dev-autobattle']) {
      const tagRe = new RegExp(`<button[^>]*id="${devId}"[^>]*>`, 'i');
      const tm = html.match(tagRe);
      if (!tm || !/\bhidden\b/.test(tm[0])) {
        errors.push(`DEV button #${devId} is NOT hidden by default in dist/index.html`);
      }
    }
  }

  // 5. Verify all relative ES module imports inside dist/src/**/*.js resolve to existing files in dist/
  const importRe = /\b(?:import|export)\s+(?:[^'"()]*?\s+from\s+)?['"](\.\.?\/[^'"]+)['"]|\bimport\(\s*['"](\.\.?\/[^'"]+)['"]\s*\)/g;
  const brokenImports = [];
  for (const f of files) {
    if (!f.rel.startsWith('src/') || !/\.(js|mjs)$/i.test(f.rel)) continue;
    const raw = readFileSync(f.abs, 'utf8');
    const clean = stripCodeComments(raw, '.js');
    importRe.lastIndex = 0;
    let im;
    while ((im = importRe.exec(clean)) !== null) {
      const spec = im[1] || im[2];
      if (!spec) continue;
      if (/\.m?js(?:[?#]|$)/.test(spec) && !spec.includes('?v=' + buildHash)) {
        errors.push('Unversioned import in ' + f.rel + ' -> ' + spec);
      }
      const targetAbs = resolve(dirname(f.abs), spec.split('?')[0].split('#')[0]);
      if (!existsSync(targetAbs)) {
        brokenImports.push(`${f.rel} -> ${spec}`);
      }
    }
  }
  if (brokenImports.length > 0) {
    errors.push(`Broken ES module imports in dist/: ${brokenImports.join('; ')}`);
  }

  return {
    ok: errors.length === 0,
    errors,
    forbiddenHits,
    cdnHits,
    brokenImports
  };
}

function buildZipArchive() {
  mkdirSync(BUILD_DIR, { recursive: true });
  if (existsSync(ZIP_OUT)) rmSync(ZIP_OUT, { force: true });
  try {
    if (process.platform === 'win32') {
      execFileSync(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-Command',
          `Compress-Archive -Path '${DIST}\\*' -DestinationPath '${ZIP_OUT}' -CompressionLevel Optimal -Force`
        ],
        { stdio: 'pipe', windowsHide: true }
      );
    } else {
      execFileSync('zip', ['-r', '-q', ZIP_OUT, '.'], { cwd: DIST, stdio: 'pipe' });
    }
    if (existsSync(ZIP_OUT)) {
      return { ok: true, path: relative(ROOT, ZIP_OUT).replace(/\\/g, '/'), bytes: statSync(ZIP_OUT).size };
    }
  } catch (err) {
    return { ok: false, error: String(err?.message || err) };
  }
  return { ok: false, error: 'zip_not_created' };
}

function main() {
  const t0 = Date.now();
  stageDist();
  const files = walkFiles(DIST);
  const buildHash = versionGraph(files);
  console.log('[build_vkplay] buildHash=' + buildHash);
  const totalBytes = files.reduce((s, f) => s + f.bytes, 0);
  const largestFiles = [...files]
    .sort((a, b) => b.bytes - a.bytes)
    .slice(0, 12)
    .map((f) => ({
      file: f.rel,
      bytes: f.bytes,
      kb: Number((f.bytes / 1024).toFixed(1))
    }));

  const audit = auditDist(files, buildHash);
  const zipInfo = audit.ok ? buildZipArchive() : { ok: false, skipped: true };

  const report = {
    ok: audit.ok,
    buildHash,
    builtAt: new Date().toISOString(),
    durationMs: Date.now() - t0,
    totalFiles: files.length,
    totalBytes,
    totalMb: Number((totalBytes / (1024 * 1024)).toFixed(2)),
    zip: zipInfo,
    largestFiles,
    audit
  };

  mkdirSync(RESEARCH_DIR, { recursive: true });
  writeFileSync(resolve(RESEARCH_DIR, 'step7_dist_audit.json'), JSON.stringify(report, null, 2));

  console.log(`[build_vkplay] Staged dist/: ${report.totalFiles} files, ${report.totalMb} MB (${totalBytes} bytes)`);
  if (zipInfo.ok) {
    console.log(`[build_vkplay] Archive: ${zipInfo.path} (${(zipInfo.bytes / (1024 * 1024)).toFixed(2)} MB)`);
  }
  console.log('[build_vkplay] Top largest files:');
  for (const lf of largestFiles.slice(0, 10)) {
    console.log(`  - ${lf.file}: ${lf.kb} KB`);
  }
  console.log(`[build_vkplay] Static Audit: ok=${audit.ok}, cdnHits=${audit.cdnHits.length}, forbidden=${audit.forbiddenHits.length}, brokenImports=${audit.brokenImports.length}`);

  if (!audit.ok) {
    console.error('[build_vkplay] AUDIT FAILED:', audit.errors.join('\n'));
    process.exit(1);
  }
  console.log(`[build_vkplay] PASS in ${(report.durationMs / 1000).toFixed(2)}s`);
}

main();

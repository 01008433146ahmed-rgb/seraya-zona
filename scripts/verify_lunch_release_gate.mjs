#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Isolated Release Export, ZIP Packaging & Cold-Start Gate
//   1) Mirrors clean dist/ -> C:\Project\seraya-zona-release\vkplay_v0.2\
//   2) Packages ready-to-upload C:\Project\seraya-zona-release\seraya_zona_vkplay_v0.2.zip
//   3) Serves directly from the isolated external folder on ephemeral 127.0.0.1:0
//   4) Runs a <=18s Playwright cold-start gate across 1366x768, 1536x864, 1920x1080:
//      - 0 HUD getBoundingClientRect() overlaps & 0 clipped buttons/menus/briefing
//      - 0 HTTP 404 / 0 console errors / 0 page errors / 0 external CDN requests
//      - Live building vs urban_block architectural distinction
//      - Live webglcontextlost -> webglcontextrestored (gl.getError() === 0)
//      - Live VK Play <=4000B chunked storage + CRC32 + corrupted primary failover
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const REPO_ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(REPO_ROOT, 'dist');
const RELEASE_ROOT = 'C:\\Project\\seraya-zona-release';
const RELEASE_DIR = path.join(RELEASE_ROOT, 'vkplay_v0.2');
const RELEASE_ZIP = path.join(RELEASE_ROOT, 'seraya_zona_vkplay_v0.2.zip');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.wasm': 'application/wasm',
  '.txt': 'text/plain; charset=utf-8'
};

function startEphemeralServer(rootDir) {
  const server = http.createServer((req, res) => {
    const u = new URL(req.url || '/', 'http://127.0.0.1');
    let p = decodeURIComponent(u.pathname);
    if (p === '/' || p.endsWith('/')) p = path.posix.join(p, 'index.html');
    const full = path.resolve(rootDir, p.replace(/^\/+/, ''));
    if (!full.startsWith(path.resolve(rootDir))) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    if (!fs.existsSync(full) || !fs.statSync(full).isFile()) {
      res.writeHead(404, { 'Cache-Control': 'no-store' });
      res.end('Not Found');
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      'Pragma': 'no-cache'
    });
    fs.createReadStream(full).pipe(res);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

function rectsIntersect(a, b) {
  if (!a || !b || a.width <= 0 || b.width <= 0 || a.height <= 0 || b.height <= 0) return false;
  return !(a.right <= b.left + 1 || b.right <= a.left + 1 || a.bottom <= b.top + 1 || b.bottom <= a.top + 1);
}

async function main() {
  // 1. Copy clean dist/ -> C:\Project\seraya-zona-release\vkplay_v0.2\
  assert.ok(fs.existsSync(path.join(DIST_DIR, 'index.html')), 'dist/index.html missing — run tools/build_vkplay.mjs first');
  fs.mkdirSync(RELEASE_ROOT, { recursive: true });
  fs.rmSync(RELEASE_DIR, { recursive: true, force: true });
  fs.cpSync(DIST_DIR, RELEASE_DIR, { recursive: true });

  // 2. Pack ready-to-upload VK Play zip archive
  fs.rmSync(RELEASE_ZIP, { force: true });
  execSync(
    `powershell -NoProfile -Command "Compress-Archive -Path '${RELEASE_DIR}\\*' -DestinationPath '${RELEASE_ZIP}' -Force"`,
    { stdio: 'pipe', windowsHide: true }
  );
  const zipSizeKb = Math.round(fs.statSync(RELEASE_ZIP).size / 1024);
  console.log(`[1/4] Isolated export -> ${RELEASE_DIR} & ZIP (${zipSizeKb} KB): ${RELEASE_ZIP}`);

  // 3. Spin up ephemeral HTTP server from the isolated external release folder
  const { server, url } = await startEphemeralServer(RELEASE_DIR);
  const tStart = Date.now();
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });

  try {
    const viewports = [[1366, 768], [1536, 864], [1920, 1080]];
    const all404 = [];
    const allExternal = [];
    const allConsoleErrs = [];
    const allPageErrs = [];
    let checkedWebGLRestore = false;
    let checkedBuildings = false;
    let checkedStorageChunks = false;

    for (const [w, h] of viewports) {
      const ctx = await browser.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
      const page = await ctx.newPage();

      page.on('response', (res) => {
        if (res.status() === 404) all404.push(`${w}x${h}:${res.url()}`);
      });
      page.on('request', (req) => {
        const u = req.url();
        if (/^https?:\/\//i.test(u) && !/^https?:\/\/(127\.0\.0\.1|localhost)(:|\/)/i.test(u)) {
          allExternal.push(`${w}x${h}:${u}`);
        }
      });
      page.on('console', (msg) => {
        if (msg.type() === 'error') allConsoleErrs.push(`${w}x${h}:${msg.text()}`);
      });
      page.on('pageerror', (err) => {
        allPageErrs.push(`${w}x${h}:${err.message}`);
      });

      await page.goto(url, { waitUntil: 'domcontentloaded', timeout: 8000 });
      await page.waitForTimeout(280);

      // A. Main menu vertical fit check
      const menuFit = await page.evaluate(() => {
        const nav = document.querySelector('.fp-nav-list');
        const r = nav?.getBoundingClientRect();
        return {
          navBottom: Math.round(r?.bottom || 0),
          vh: window.innerHeight,
          scrollOverflow: Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
        };
      });
      assert.equal(menuFit.scrollOverflow, 0, `${w}x${h} Main Menu has vertical scroll overflow: ${menuFit.scrollOverflow}`);
      assert.ok(menuFit.navBottom <= h, `${w}x${h} Main Menu nav clipped (${menuFit.navBottom} > ${h})`);

      // B. Launch Campaign: Bakhmut -> check 4-SVG Briefing Tablet fit
      await page.evaluate(() => document.getElementById('menu-route-bakhmut')?.click());
      await page.waitForTimeout(950);
      await page.evaluate(() => {
        const m = document.getElementById('battle-guide-modal');
        if (m && m.classList.contains('hidden')) document.getElementById('btn-battle-guide')?.click();
      });
      await page.waitForTimeout(120);

      const guideFit = await page.evaluate(() => {
        const m = document.getElementById('battle-guide-modal');
        const shell = m?.querySelector('.bguide-shell');
        const body = document.getElementById('bguide-body');
        const btn = document.getElementById('bguide-battle-btn');
        const sr = shell?.getBoundingClientRect();
        const br = btn?.getBoundingClientRect();
        return {
          open: Boolean(m && !m.classList.contains('hidden')),
          cards: m?.querySelectorAll('.bg-vcard').length || 0,
          shellBottom: Math.round(sr?.bottom || 0),
          btnBottom: Math.round(br?.bottom || 0),
          bodyOverflow: body ? Math.max(0, body.scrollHeight - body.clientHeight) : -1,
          shellOverflow: shell ? Math.max(0, shell.scrollHeight - shell.clientHeight) : -1
        };
      });
      assert.equal(guideFit.open, true, `${w}x${h} Briefing Tablet failed to open`);
      assert.equal(guideFit.cards, 4, `${w}x${h} Briefing Tablet must show 4 SVG cards`);
      assert.equal(guideFit.bodyOverflow, 0, `${w}x${h} Briefing Tablet body has vertical scroll (${guideFit.bodyOverflow})`);
      assert.equal(guideFit.shellOverflow, 0, `${w}x${h} Briefing Tablet shell overflows (${guideFit.shellOverflow})`);
      assert.ok(guideFit.btnBottom > 0 && guideFit.btnBottom <= h, `${w}x${h} Start Battle button clipped (${guideFit.btnBottom} / ${h})`);

      // C. Start battle, skip flyover, select Sapper & force Vanguard button visible for worst-case HUD overlap check
      await page.evaluate(() => {
        document.getElementById('bguide-battle-btn')?.click();
        window.__gzLoop?.skipPreBattleFlyover?.();
      });
      await page.waitForTimeout(260);
      await page.evaluate(() => {
        const rows = Array.from(document.querySelectorAll('.roster-row'));
        const sap = rows.find((r) => /сап|sap|инж|eng/i.test(r.textContent || ''));
        if (sap) sap.click();
        const vg = document.getElementById('btn-deploy-vanguard');
        if (vg && vg.classList.contains('hidden')) {
          vg.classList.remove('hidden');
          vg.textContent = 'Развернуть авангард по укрытиям';
        }
      });
      await page.waitForTimeout(180);

      const rects = await page.evaluate(() => {
        const ids = [
          'cmd-bar', 'btn-end-turn', 'btn-deploy-vanguard', 'btn-menu',
          'hq-strip', 'sidebar', 'turn-sequence-bar', 'center-ability-bar',
          'cam3d-bar', 'combat-log-wrap', 'mm-wrap', 'hint-bar'
        ];
        const out = {};
        for (const id of ids) {
          const el = document.getElementById(id);
          if (!el || getComputedStyle(el).display === 'none' || el.classList.contains('hidden')) {
            out[id] = null;
            continue;
          }
          const r = el.getBoundingClientRect();
          out[id] = {
            left: Math.round(r.left), top: Math.round(r.top),
            right: Math.round(r.right), bottom: Math.round(r.bottom),
            width: Math.round(r.width), height: Math.round(r.height)
          };
        }
        return out;
      });

      assert.ok(rects['center-ability-bar'], `${w}x${h} #center-ability-bar must be visible when Sapper is selected`);
      assert.ok(rects['btn-end-turn'] && rects['btn-end-turn'].right <= w, `${w}x${h} #btn-end-turn pushed offscreen (${rects['btn-end-turn']?.right} > ${w})`);
      assert.ok(rects['btn-menu'] && rects['btn-menu'].right <= w, `${w}x${h} #btn-menu pushed offscreen`);

      const pairs = [
        ['center-ability-bar', 'cam3d-bar'],
        ['center-ability-bar', 'combat-log-wrap'],
        ['center-ability-bar', 'mm-wrap'],
        ['center-ability-bar', 'hint-bar'],
        ['cam3d-bar', 'mm-wrap'],
        ['cam3d-bar', 'hint-bar'],
        ['combat-log-wrap', 'mm-wrap'],
        ['turn-sequence-bar', 'hq-strip'],
        ['turn-sequence-bar', 'sidebar'],
        ['turn-sequence-bar', 'cmd-bar']
      ];
      for (const [a, b] of pairs) {
        assert.ok(
          !rectsIntersect(rects[a], rects[b]),
          `${w}x${h} HUD overlap between ${a} ${JSON.stringify(rects[a])} and ${b} ${JSON.stringify(rects[b])}`
        );
      }

      // D. On 1536x864 run deep live checks: building vs urban_block, WebGL2 context restore, CRC32 chunked storage!
      if (w === 1536) {
        const bCheck = await page.evaluate(() => {
          const bldgs = window.__gzLoop?.renderer?.renderer3d?._buildings || [];
          const enterable = bldgs.filter((b) => b.isEnterable);
          const blocked = bldgs.filter((b) => !b.isEnterable);
          return {
            total: bldgs.length,
            enterable: enterable.length,
            blocked: blocked.length,
            allEnterableValid: enterable.every((b) => b.hasDoorway && b.hasInteriorPartitions),
            allBlockedValid: blocked.every((b) => !b.hasDoorway && !b.hasInteriorPartitions && b.isBlockedCourtyard)
          };
        });
        assert.ok(bCheck.enterable > 0 && bCheck.allEnterableValid, `Enterable buildings invalid: ${JSON.stringify(bCheck)}`);
        assert.ok(bCheck.blocked > 0 && bCheck.allBlockedValid, `Blocked urban_blocks invalid: ${JSON.stringify(bCheck)}`);
        checkedBuildings = true;

        // Live WebGL2 context lost -> restored
        const glCheck = await page.evaluate(async () => {
          const r3d = window.__gzLoop?.renderer?.renderer3d;
          const ext = r3d?.gl?.getExtension('WEBGL_lose_context');
          if (!r3d || !ext) return { ok: false };
          ext.loseContext();
          await new Promise((r) => setTimeout(r, 90));
          const during = r3d.getContextHealth();
          ext.restoreContext();
          await new Promise((r) => setTimeout(r, 220));
          const after = r3d.getContextHealth();
          return { ok: true, during, after };
        });
        assert.ok(
          glCheck.ok && glCheck.during.contextLost && !glCheck.after.contextLost &&
          glCheck.after.available && glCheck.after.restoreCount >= 1 && glCheck.after.glError === 0,
          `WebGL2 restore check failed: ${JSON.stringify(glCheck)}`
        );
        checkedWebGLRestore = true;

        // Live VK Play <= 4000B chunked storage + CRC32 + automatic failover on corrupted primary JSON
        const stCheck = await page.evaluate(async () => {
          window.__gzLoop?._autosaveActiveMatch?.();
          const metaRaw = localStorage.getItem('sz_active_match_v2_meta');
          const meta = metaRaw ? JSON.parse(metaRaw) : null;
          let maxBytes = 0;
          if (meta) {
            for (let i = 0; i < meta.chunks; i++) {
              const c = localStorage.getItem(`sz_active_match_v2_c${i}`) || '';
              maxBytes = Math.max(maxBytes, new TextEncoder().encode(c).byteLength);
            }
          }
          // Corrupt primary chunk 0 and verify backup slot recovery!
          localStorage.setItem('sz_active_match_v2_c0', '{CORRUPTED_PRIMARY_JSON');
          const mod = await import('./src/view/storage.js');
          const rec = mod.readChunkedLocalSlot(localStorage, 'sz_active_match_v2');
          return {
            chunks: meta?.chunks || 0,
            crc32: meta?.crc32 || '',
            maxBytes,
            recoveredFromBackup: Boolean(rec?.ok && rec?.recoveredFromBackup),
            hasGrid: Boolean(rec?.data?.stateJson && JSON.parse(rec.data.stateJson)?.grid?.length > 0)
          };
        });
        assert.ok(stCheck.chunks >= 2 && stCheck.maxBytes <= 4000 && stCheck.crc32.length === 8, `Chunked storage meta invalid: ${JSON.stringify(stCheck)}`);
        assert.ok(stCheck.recoveredFromBackup && stCheck.hasGrid, `Backup failover failed: ${JSON.stringify(stCheck)}`);
        checkedStorageChunks = true;
      }

      console.log(`[2/4] Cold-start ${w}x${h}: Menu=0px overflow, Briefing(4 SVG)=0px overflow, HUD clashes=0, EndTurn=inside`);
      await ctx.close();
    }

    const elapsedSec = ((Date.now() - tStart) / 1000).toFixed(2);
    assert.equal(all404.length, 0, `HTTP 404 detected: ${all404.join(', ')}`);
    assert.equal(allExternal.length, 0, `External CDN requests detected: ${allExternal.join(', ')}`);
    assert.equal(allConsoleErrs.length, 0, `Console errors detected: ${allConsoleErrs.join(' | ')}`);
    assert.equal(allPageErrs.length, 0, `Page errors detected: ${allPageErrs.join(' | ')}`);
    assert.ok(checkedBuildings && checkedWebGLRestore && checkedStorageChunks, 'Deep checks did not execute');
    assert.ok(Number(elapsedSec) <= 18.0, `Playwright session exceeded 18s budget (${elapsedSec}s)`);

    console.log(`[3/4] Deep checks: building vs urban_block=PASS, WebGL2 restore(glError=0)=PASS, VK 4000B CRC32+backup=PASS`);
    console.log(`[4/4] ISOLATED RELEASE GATE 100% PASSED in ${elapsedSec}s (0 404, 0 CDN, 0 errors)!`);
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('RELEASE GATE FAILED:', err);
  process.exit(1);
});

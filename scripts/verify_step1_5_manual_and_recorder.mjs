#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Step 1.5 Browser Smoke Test (3D Clarity, Fire Fan, Wrecks,
// Held Game Over Modal & Composite 1280x720@15fps HUD Recorder + ffprobe Gate)
// Strictly ONE Playwright Chromium instance on 127.0.0.1:8765:
//   args: ['--use-gl=angle', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--no-proxy-server']
//   windowsHide: true, browser.close() in finally
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const PORT = 8765;
const HOST = '127.0.0.1';
const URL = `http://${HOST}:${PORT}/`;
const FFPROBE_BIN = 'C:\\Project\\radar\\bin\\ffprobe.exe';
const FFMPEG_BIN = 'C:\\Project\\radar\\bin\\ffmpeg.exe';

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.webm': 'video/webm',
  '.ico': 'image/x-icon'
};

function checkServerAlive() {
  return new Promise((resolve) => {
    const req = http.get(URL, { timeout: 800 }, (res) => {
      res.resume();
      resolve(res.statusCode >= 200 && res.statusCode < 500);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => {
      req.destroy();
      resolve(false);
    });
  });
}

function startStaticServer() {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
      const full = path.resolve(ROOT_DIR, rel);
      if (!full.startsWith(ROOT_DIR)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }
      fs.readFile(full, (err, data) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        const ext = path.extname(full).toLowerCase();
        res.writeHead(200, { 'Content-Type': MIME_TYPES[ext] || 'application/octet-stream' });
        res.end(data);
      });
    });
    srv.on('error', reject);
    srv.listen(PORT, HOST, () => resolve(srv));
  });
}

async function main() {
  const t0 = Date.now();
  let ownServer = null;
  let browser = null;
  const tmpWebmPath = path.join(ROOT_DIR, '.research', 'tmp_step1_5_recorder_check.webm');

  try {
    const alreadyUp = await checkServerAlive();
    if (!alreadyUp) {
      ownServer = await startStaticServer();
    }

    browser = await chromium.launch({
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=d3d11',
        '--ignore-gpu-blocklist',
        '--no-proxy-server'
      ],
      windowsHide: true
    });

    const context = await browser.newContext({
      viewport: { width: 1280, height: 720 },
      acceptDownloads: true
    });
    const page = await context.newPage();

    const pageErrors = [];
    const consoleErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 12000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 10000 });

    // Prevent browser download popups during test while keeping Blob intact
    await page.evaluate(() => {
      window.__gzSkipRecordDownload = true;
    });

    // 1. Launch Etalon Seed A (Bakhmut #150) & verify top-right Record button visibility
    const started = await page.evaluate(() => Boolean(window.__gzLoop.startEtalonSeed('A')));
    assert.equal(started, true, 'Etalon Seed A failed to launch');
    await page.waitForTimeout(450);

    const headerInfo = await page.evaluate(() => {
      const recBtn = document.getElementById('btn-record-run');
      const rect = recBtn ? recBtn.getBoundingClientRect() : null;
      const bar = document.getElementById('cmd-bar');
      return {
        scenarioId: window.__gzLoop.state?.scenarioId,
        seed: window.__gzLoop.lastLaunchConfig?.rngSeed,
        recVisible: Boolean(rect && rect.width > 40 && rect.height > 16),
        recInTopBar: Boolean(recBtn && recBtn.closest('.cmd-right-group') && !recBtn.closest('#cmd-more-panel')),
        recText: recBtn?.textContent?.trim() || '',
        barScrollW: bar?.scrollWidth || 0,
        barClientW: bar?.clientWidth || 0
      };
    });
    assert.equal(headerInfo.scenarioId, 'bakhmut', 'Expected bakhmut scenario');
    assert.equal(headerInfo.recVisible, true, 'Record button must be directly visible in top-right header');
    assert.equal(headerInfo.recInTopBar, true, 'Record button must sit in top-right header outside submenu');
    assert.ok(headerInfo.recText.includes('Запись') || headerInfo.recText.includes('Record'), `Unexpected record label: ${headerInfo.recText}`);

    // 2. Verify high-contrast 3D markers above enemies inside buildings!
    const markerCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      // Find an enemy infantry or place one inside a visible building and clear fog around it
      let bldgTile = null;
      for (let gy = 3; gy < s.height - 4 && !bldgTile; gy++) {
        for (let gx = 4; gx < s.width - 4 && !bldgTile; gx++) {
          if (s.grid[gy]?.[gx]?.type === 'building') {
            bldgTile = { x: gx, y: gy };
          }
        }
      }
      const enemyInf = s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass' || u.typeId === 'atg'));
      if (bldgTile && enemyInf) {
        enemyInf.x = bldgTile.x;
        enemyInf.y = bldgTile.y;
        enemyInf.spotted = true;
        enemyInf.overwatchReady = true;
        if (s.fog?.player?.[bldgTile.y]) s.fog.player[bldgTile.y][bldgTile.x] = 0;
        if (enemyInf.concealedFor) enemyInf.concealedFor.player = false;
        loop.renderer?.renderer3d?.camera?.centerOnTile?.(bldgTile.x, bldgTile.y, 0, true);
      }
      loop.renderer.render(s, loop.uiState);
      const stats = loop.renderer._lastUnitMarkerStats || null;

      // Sample 2D HUD canvas around enemy building badge to verify bright red pixels exist
      const cv2d = document.getElementById('game-canvas');
      let redBadgePixels = 0;
      const bldgBadge = stats?.enemyBadges?.find((b) => b.inBuilding) || stats?.enemyBadges?.[0] || null;
      if (cv2d && bldgBadge) {
        const ctx = cv2d.getContext('2d');
        const dpr = cv2d.width / Math.max(1, cv2d.clientWidth || 1280);
        const sx = Math.max(0, Math.floor((bldgBadge.x - 32) * dpr));
        const sy = Math.max(0, Math.floor((bldgBadge.y - 34) * dpr));
        const sw = Math.min(cv2d.width - sx, Math.ceil(64 * dpr));
        const sh = Math.min(cv2d.height - sy, Math.ceil(44 * dpr));
        if (sw > 4 && sh > 4) {
          const data = ctx.getImageData(sx, sy, sw, sh).data;
          for (let i = 0; i < data.length; i += 4) {
            if (data[i + 3] > 180 && data[i] > 165 && data[i] > data[i + 1] + 75 && data[i] > data[i + 2] + 75) {
              redBadgePixels++;
            }
          }
        }
      }
      return { stats, bldgBadge, redBadgePixels };
    });
    assert.ok(markerCheck.stats && markerCheck.stats.visibleEnemies >= 1, 'Expected visible enemy 3D markers');
    assert.ok(markerCheck.stats.visibleEnemiesInBuildings >= 1, 'Expected visible enemy marker inside a building');
    assert.ok(markerCheck.redBadgePixels >= 40, `Expected high-contrast red badge pixels in building, got ${markerCheck.redBadgePixels}`);

    // 3. Verify Pre-Click Full Incoming Fire Fan (Overwatch dashed + Heavy Tank/ATGM beam + Pill) & Armor Shielding contact rule!
    const fanCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      // Clear a clean road/grass intersection for deterministic LOS test
      const cx = 8, cy = 7;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          const tl = s.grid[cy + dy]?.[cx + dx];
          if (tl) tl.type = 'road';
          if (s.fog?.player?.[cy + dy]) s.fog.player[cy + dy][cx + dx] = 0;
        }
      }
      // Put a building for enemy inf Overwatch at (cx-2, cy) and enemy tank at (cx+2, cy)
      s.grid[cy][cx - 2].type = 'building';
      const enInf = s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
      const enTnk = s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'atg'));
      const plInf = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
      const plTnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      // Move other units out of collision tiles
      for (const u of s.units) {
        if (!u.alive || u === enInf || u === enTnk || u === plInf || u === plTnk) continue;
        if (Math.abs(u.x - cx) <= 2 && Math.abs(u.y - cy) <= 2) {
          u.x = u.team === 'player' ? 1 : s.width - 2;
          u.y = u.team === 'player' ? s.height - 2 : 1;
        }
      }
      enInf.x = cx - 2; enInf.y = cy; enInf.spotted = true; enInf.suppressed = false; enInf.status = 'combat_ready'; enInf.overwatchUsedThisTurn = false; enInf.overwatchReady = true;
      enTnk.x = cx + 2; enTnk.y = cy; enTnk.spotted = true; enTnk.suppressed = false; enTnk.status = 'combat_ready'; enTnk.ammo = 5;
      plInf.x = cx; plInf.y = cy + 1; plInf.ap = 4; plInf.acted = false;
      plTnk.x = cx + 1; plTnk.y = cy + 1; plTnk.ap = 5;

      loop.renderer?.renderer3d?.camera?.centerOnTile?.(cx, cy, 0, true);
      loop.selectUnitById(plInf.uid, { noCamera: true });
      loop._recomputeHighlights();
      s.hoverTile = { x: cx, y: cy };
      loop._updateHoverContext();
      loop.renderer.render(s, loop.uiState);
      const dangerSnap = { ...(loop.renderer._lastTelemetrySnapshot || {}) };

      // Also verify green Armor Shield link when hovering (cx + 1, cy) adjacent to plTnk (cx + 1, cy + 1) in contact!
      s.hoverTile = { x: cx + 1, y: cy };
      loop._updateHoverContext();
      loop.renderer.render(s, loop.uiState);
      const shieldSnap = { ...(loop.renderer._lastTelemetrySnapshot || {}) };

      return { dangerSnap, shieldSnap, fanLen: loop.uiState.hoverIncomingFireFan?.length || 0 };
    });
    assert.ok(fanCheck.dangerSnap.incomingFireFanCount >= 2, `Expected >=2 incoming fire fan rays, got ${fanCheck.dangerSnap.incomingFireFanCount}`);
    assert.ok(fanCheck.dangerSnap.overwatchCount >= 1, `Expected >=1 Overwatch dashed ray, got ${fanCheck.dangerSnap.overwatchCount}`);
    assert.ok(
      fanCheck.dangerSnap.incomingFirePill.includes('ПРОСТРЕЛ') || fanCheck.dangerSnap.incomingFirePill.includes('FIRE') || fanCheck.dangerSnap.incomingFirePill.includes('CROSSFIRE'),
      `Expected incoming fire pill text, got: ${fanCheck.dangerSnap.incomingFirePill}`
    );
    assert.ok(fanCheck.shieldSnap.armorShieldLinkRendered, 'Expected green Armor Shield link from adjacent friendly tank');
    assert.ok(fanCheck.shieldSnap.armorShieldTooltip.includes('ЗА БРОНЁЙ') || fanCheck.shieldSnap.armorShieldTooltip.includes('ARMOR SHIELD'), 'Expected Armor Shield tooltip');

    // 4. Verify burnt tank wreck orange flash fades out cleanly within 1.2s (0 orange glow after 2.0s!)
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      if (!Array.isArray(s.wrecks)) s.wrecks = [];
      s.wrecks.push({ id: 'smoke_test_wreck_1', typeId: 'tnk', faction: 'red', x: 8, y: 7, yaw: 0.5, turretOff: true });
      loop.renderer.render(s, loop.uiState);
    });
    const wreckBefore = await page.evaluate(() => window.__gzLoop.renderer?.renderer3d?.getActiveWreckOrangeGlowCount?.() ?? -1);
    assert.ok(wreckBefore >= 1, `Expected initial 1.2s detonation flash on fresh wreck, got ${wreckBefore}`);
    await page.waitForTimeout(2100);
    const wreckAfter = await page.evaluate(() => {
      window.__gzLoop.renderer.render(window.__gzLoop.state, window.__gzLoop.uiState);
      return window.__gzLoop.renderer?.renderer3d?.getActiveWreckOrangeGlowCount?.() ?? -1;
    });
    assert.equal(wreckAfter, 0, `Expected 0 orange glow pancakes on burnt wrecks after 2.1s, got ${wreckAfter}`);

    // 5. Verify Game Over modal holds cleanly without auto-returning to Main Menu, plus Inspect Field button!
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.state.over = true;
      loop.state.winner = 'enemy';
      loop.state.winReasonKey = 'summary.defeat_elim';
      loop._finishMatch();
    });
    await page.waitForTimeout(1500);
    const goCheck = await page.evaluate(() => {
      const modal = document.getElementById('gameover-modal');
      const title = document.getElementById('title-screen');
      return {
        modalVisible: Boolean(modal && !modal.classList.contains('hidden')),
        titleHidden: Boolean(title && title.classList.contains('hidden')),
        hasReplay: Boolean(document.getElementById('go-replay-btn')?.offsetWidth),
        hasInspect: Boolean(document.getElementById('go-inspect-btn')?.offsetWidth),
        hasMenu: Boolean(document.getElementById('go-menu-btn')?.offsetWidth)
      };
    });
    assert.equal(goCheck.modalVisible, true, 'Game Over modal must remain visible until user clicks');
    assert.equal(goCheck.titleHidden, true, 'Game Over must NOT auto-redirect to Main Menu');
    assert.ok(goCheck.hasReplay && goCheck.hasInspect && goCheck.hasMenu, 'Game Over modal must show Replay, Inspect Field, and Menu buttons');

    await page.click('#go-inspect-btn');
    await page.waitForTimeout(150);
    const inspectState = await page.evaluate(() => ({
      modalHidden: document.getElementById('gameover-modal')?.classList.contains('hidden'),
      returnBtnVisible: !document.getElementById('btn-return-aar')?.classList.contains('hidden')
    }));
    assert.equal(inspectState.modalHidden, true, 'Inspect Field should hide modal to view battlefield');
    assert.equal(inspectState.returnBtnVisible, true, 'Return to Summary button must appear during battlefield inspection');
    await page.click('#btn-return-aar');
    await page.waitForTimeout(150);
    const returnedVisible = await page.evaluate(() => !document.getElementById('gameover-modal')?.classList.contains('hidden'));
    assert.equal(returnedVisible, true, 'Clicking Return to Summary must restore Game Over modal');

    // 6. Record a 5-second composite HUD + cursor clip via `#btn-record-run`, save to temp file, verify with ffprobe & ffmpeg frame pixel check!
    await page.evaluate(() => {
      window.__gzLoop.startEtalonSeed('A');
    });
    await page.waitForTimeout(350);

    // Move mouse over center-ish canvas so yellow cursor crosshair is clearly visible
    await page.mouse.move(640, 360);
    await page.click('#btn-record-run');
    await page.waitForTimeout(600);
    await page.mouse.move(540, 320, { steps: 8 });
    await page.waitForTimeout(1500);
    await page.mouse.move(700, 380, { steps: 10 });
    await page.waitForTimeout(1500);
    await page.mouse.move(640, 360, { steps: 8 });
    await page.waitForTimeout(1500);

    // Stop recording via button click
    await page.click('#btn-record-run');
    await page.waitForFunction(() => Boolean(window.__gzLoop._lastRecordedRun?.blob && !window.__gzLoop.uiState.recordingActive), { timeout: 8000 });

    const recMeta = await page.evaluate(async () => {
      const run = window.__gzLoop._lastRecordedRun;
      const buf = new Uint8Array(await run.blob.arrayBuffer());
      let b64 = '';
      const chunk = 0x8000;
      for (let i = 0; i < buf.length; i += chunk) {
        b64 += String.fromCharCode(...buf.subarray(i, i + chunk));
      }
      return {
        size: run.size,
        durationSec: run.durationSec,
        frames: run.frames,
        width: run.width,
        height: run.height,
        fps: run.fps,
        base64: btoa(b64)
      };
    });

    fs.mkdirSync(path.dirname(tmpWebmPath), { recursive: true });
    fs.writeFileSync(tmpWebmPath, Buffer.from(recMeta.base64, 'base64'));

    // Verify with real ffprobe binary!
    const ffprobeRaw = execFileSync(
      FFPROBE_BIN,
      ['-v', 'error', '-show_entries', 'format=duration,size', '-of', 'json', tmpWebmPath],
      { encoding: 'utf8', windowsHide: true }
    );
    const ffprobeJson = JSON.parse(ffprobeRaw);
    const probeDuration = Number(ffprobeJson?.format?.duration);
    const probeSize = Number(ffprobeJson?.format?.size);
    assert.ok(Number.isFinite(probeDuration), `ffprobe format.duration must be finite number, got: ${ffprobeJson?.format?.duration}`);
    assert.ok(probeDuration >= 4.0 && probeDuration <= 6.8, `ffprobe duration out of 4.0..6.8s range: ${probeDuration}`);
    const projected2MinBytes = (probeSize / probeDuration) * 120;
    const projected2MinMb = projected2MinBytes / (1024 * 1024);
    assert.ok(projected2MinMb < 10.0, `Projected 2-minute size must be < 10 MB, got ${projected2MinMb.toFixed(2)} MB`);

    // Decode 1 mid-video frame (at t=2.2s) as raw 1280x720 RGB24 via ffmpeg and verify baked HUD bar + crimson REC badge + yellow cursor!
    const rawRgb = execFileSync(
      FFMPEG_BIN,
      ['-v', 'error', '-ss', '2.2', '-i', tmpWebmPath, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
      { maxBuffer: 1280 * 720 * 4, windowsHide: true }
    );
    assert.equal(rawRgb.length, 1280 * 720 * 3, `Expected 1280x720 RGB24 frame, got ${rawRgb.length} bytes`);

    let topBarDarkPx = 0;
    let recBadgeRedPx = 0;
    let yellowCursorPx = 0;
    let bottomCardPx = 0;
    for (let y = 0; y < 720; y++) {
      for (let x = 0; x < 1280; x++) {
        const idx = (y * 1280 + x) * 3;
        const r = rawRgb[idx], g = rawRgb[idx + 1], b = rawRgb[idx + 2];
        // Top HUD bar region
        if (y >= 4 && y <= 38 && x >= 10 && x <= 380 && r < 45 && g < 55 && b < 70) topBarDarkPx++;
        // Top-right REC pill (x=1158..1266, y=9..35)
        if (y >= 10 && y <= 34 && x >= 1160 && x <= 1264 && r > 115 && r > g + 55 && r > b + 55) recBadgeRedPx++;
        // Yellow crosshair cursor anywhere in battlefield viewport (y=60..660)
        if (y >= 60 && y <= 660 && r > 185 && g > 150 && b < 95 && r - b > 100) yellowCursorPx++;
        // Bottom-right combat log panel dark box (x=840..1260, y=590..700)
        if (y >= 592 && y <= 698 && x >= 842 && x <= 1258 && r < 45 && g < 55 && b < 75) bottomCardPx++;
      }
    }
    assert.ok(topBarDarkPx > 5000, `Expected baked HUD top bar pixels in decoded frame, got ${topBarDarkPx}`);
    assert.ok(recBadgeRedPx > 250, `Expected baked crimson REC badge pixels in decoded frame, got ${recBadgeRedPx}`);
    assert.ok(yellowCursorPx > 40, `Expected baked yellow mouse cursor crosshair pixels in decoded frame, got ${yellowCursorPx}`);
    assert.ok(bottomCardPx > 10000, `Expected baked bottom combat-log HUD panel pixels in decoded frame, got ${bottomCardPx}`);

    assert.equal(pageErrors.length, 0, `Page errors occurred: ${pageErrors.join(' | ')}`);
    assert.equal(consoleErrors.length, 0, `Console errors occurred: ${consoleErrors.join(' | ')}`);

    console.log('═══════════════════════════════════════════════════════════════════════');
    console.log(`VERIFY_STEP1_5_MANUAL_AND_RECORDER PASS (${((Date.now() - t0) / 1000).toFixed(2)}s)`);
    console.log(`  3D Enemy Markers : visibleEnemies=${markerCheck.stats.visibleEnemies}, inBuildings=${markerCheck.stats.visibleEnemiesInBuildings}, redBadgePx=${markerCheck.redBadgePixels}`);
    console.log(`  Incoming Fire Fan: rays=${fanCheck.dangerSnap.incomingFireFanCount}, OW=${fanCheck.dangerSnap.overwatchCount}, pill="${fanCheck.dangerSnap.incomingFirePill}", shieldLink=${fanCheck.shieldSnap.armorShieldLinkRendered}`);
    console.log(`  Wreck Glow Fade  : fresh=${wreckBefore} -> after 2.1s=${wreckAfter} (0 permanent orange pancakes!)`);
    console.log(`  Game Over Hold   : modalVisible=${goCheck.modalVisible}, titleHidden=${goCheck.titleHidden}, inspectField=OK`);
    console.log(`  Composite WebM   : duration=${probeDuration.toFixed(2)}s, size=${(probeSize / 1024).toFixed(1)} KB, proj2Min=${projected2MinMb.toFixed(2)} MB (<10 MB), frames=${recMeta.frames}`);
    console.log(`  Decoded Frame HUD: topBarPx=${topBarDarkPx}, recBadgeRedPx=${recBadgeRedPx}, yellowCursorPx=${yellowCursorPx}, logPanelPx=${bottomCardPx}`);
    console.log('═══════════════════════════════════════════════════════════════════════');
  } finally {
    if (browser) {
      await browser.close();
    }
    if (ownServer) {
      await new Promise((res) => ownServer.close(res));
    }
    try {
      if (fs.existsSync(tmpWebmPath)) fs.unlinkSync(tmpWebmPath);
    } catch {}
  }
}

main().catch((err) => {
  console.error('[verify_step1_5] FAIL:', err);
  process.exit(1);
});

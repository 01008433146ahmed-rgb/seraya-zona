import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { chromium } from 'playwright';

const TARGET_URL = process.argv[2] || 'http://127.0.0.1:8765/?v=257a';
const OUT_DIR = path.resolve(process.argv[3] || 'tmp_257a_local_verify');
const EXPECT_V = process.argv[4] || '257a';
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function paethPredictor(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a);
  const pb = Math.abs(p - b);
  const pc = Math.abs(p - c);
  if (pa <= pb && pa <= pc) return a;
  if (pb <= pc) return b;
  return c;
}

function decodePngRgba(buf) {
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idats = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const data = buf.subarray(pos + 8, pos + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  const bpp = colorType === 6 ? 4 : 3;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const stride = width * bpp;
  const rgba = new Uint8Array(width * height * 4);
  const prevRow = new Uint8Array(stride);
  const curRow = new Uint8Array(stride);
  let rOff = 0;
  for (let y = 0; y < height; y++) {
    const filter = raw[rOff++];
    for (let i = 0; i < stride; i++) {
      const x = raw[rOff++];
      const a = i >= bpp ? curRow[i - bpp] : 0;
      const b = prevRow[i];
      const c = i >= bpp ? prevRow[i - bpp] : 0;
      if (filter === 0) curRow[i] = x;
      else if (filter === 1) curRow[i] = (x + a) & 255;
      else if (filter === 2) curRow[i] = (x + b) & 255;
      else if (filter === 3) curRow[i] = (x + ((a + b) >> 1)) & 255;
      else if (filter === 4) curRow[i] = (x + paethPredictor(a, b, c)) & 255;
    }
    prevRow.set(curRow);
    for (let x = 0; x < width; x++) {
      const si = x * bpp;
      const di = (y * width + x) * 4;
      rgba[di] = curRow[si];
      rgba[di + 1] = curRow[si + 1];
      rgba[di + 2] = curRow[si + 2];
      rgba[di + 3] = bpp === 4 ? curRow[si + 3] : 255;
    }
  }
  return { width, height, rgba };
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function encodePngRgba(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const makeChunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const tBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([tBuf, data])), 0);
    return Buffer.concat([len, tBuf, data, crcBuf]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const raw = Buffer.alloc(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    raw[y * (1 + width * 4)] = 0;
    rgba.copy(raw, y * (1 + width * 4) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([sig, makeChunk('IHDR', ihdr), makeChunk('IDAT', idat), makeChunk('IEND', Buffer.alloc(0))]);
}

function rgbAt(img, x, y) {
  const ix = Math.max(0, Math.min(img.width - 1, Math.round(x)));
  const iy = Math.max(0, Math.min(img.height - 1, Math.round(y)));
  const o = (iy * img.width + ix) * 4;
  return [img.rgba[o], img.rgba[o + 1], img.rgba[o + 2]];
}

async function measureP95FrameMs(page, sampleFrames = 90) {
  return page.evaluate((n) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    let warm = 12;
    function step(now) {
      const dt = now - last;
      last = now;
      if (warm > 0) warm--;
      else dts.push(dt);
      if (dts.length < n) requestAnimationFrame(step);
      else {
        dts.sort((a, b) => a - b);
        const idx = Math.min(dts.length - 1, Math.floor(dts.length * 0.95));
        resolve(+(dts[idx] || 0).toFixed(2));
      }
    }
    requestAnimationFrame(step);
  }), sampleFrames);
}

async function run() {
  const failures = [];
  const consoleErrors = [];
  const pageErrors = [];
  const cdnHits = [];
  const assertCheck = (cond, msg) => {
    if (!cond) failures.push(msg);
  };

  const report = {
    ok: false,
    url: TARGET_URL,
    cacheBustVerified: false,
    badgesOverview: {},
    badgesSquadCam: {},
    tankComparison: {},
    perf: {},
    screenshots: {},
    cdnHitsCount: 0,
    consoleErrorsCount: 0,
    pageErrorsCount: 0,
    failures
  };

  const browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error' && !m.text().includes('favicon.ico')) consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const loadedUrls = [];
    const targetOrigin = new URL(TARGET_URL).origin;
    page.on('request', (req) => {
      const u = req.url();
      if ((u.startsWith('http://') || u.startsWith('https://')) && !u.startsWith(targetOrigin)) {
        cdnHits.push(u);
      }
    });

    if (TARGET_URL.startsWith('http://127.0.0.1:8765')) {
      let activeLocalReqs = 0;
      const waitQueue = [];
      const acquireSlot = () => activeLocalReqs < 2 ? (activeLocalReqs++, Promise.resolve()) : new Promise((r) => waitQueue.push(r));
      const releaseSlot = () => {
        activeLocalReqs = Math.max(0, activeLocalReqs - 1);
        if (waitQueue.length > 0 && activeLocalReqs < 2) { activeLocalReqs++; waitQueue.shift()(); }
      };
      await page.route('http://127.0.0.1:8765/**', async (route) => {
        const reqUrl = route.request().url();
        await acquireSlot();
        try {
          let resp = null;
          for (let i = 0; i < 3; i++) {
            try { resp = await fetch(reqUrl); break; } catch (e) { if (i === 2) throw e; await sleep(40 * (i + 1)); }
          }
          const buf = Buffer.from(await resp.arrayBuffer());
          const headers = {};
          resp.headers.forEach((v, k) => { headers[k] = v; });
          if (reqUrl.includes('/src/') || reqUrl.includes('/styles/')) loadedUrls.push(reqUrl);
          await route.fulfill({ status: resp.status, headers, body: buf });
        } catch (_e) {
          await route.abort();
        } finally {
          releaseSlot();
        }
      });
    }
    page.on('response', (resp) => {
      const u = resp.url();
      if ((u.includes('/src/') || u.includes('/styles/')) && !loadedUrls.includes(u)) loadedUrls.push(u);
    });

    await page.goto(TARGET_URL, { waitUntil: 'networkidle', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 30000 });
    await page.evaluate(() => {
      try { localStorage.removeItem('gz_prestart_bakhmut_v1'); } catch (_e) {}
    });
    await sleep(300);

    const hasV = loadedUrls.some((u) => u.includes(`main.js?v=${EXPECT_V}`)) && loadedUrls.some((u) => u.includes(`main.css?v=${EXPECT_V}`));
    report.cacheBustVerified = hasV;
    assertCheck(hasV, `Expected ?v=${EXPECT_V} in loaded assets`);

    await page.click('#menu-route-bakhmut');
    await sleep(250);
    await page.click('#pst-deploy-btn');
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzBadgeAudit257a?.stage === '257a'
    ), null, { timeout: 40000 });

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop?.renderer?.renderer3d?.flyover?.active) loop.renderer.renderer3d.flyover.cancel();
      const bguide = document.getElementById('battle-guide-modal');
      if (bguide && !bguide.classList.contains('hidden')) document.getElementById('bguide-battle-btn')?.click();
      loop.toggleGlobalBuildingCutaway?.(false);
      // Ensure at least one enemy tank & infantry are spotted so Overview compares ally vs enemy tank/infantry badges 1:1
      for (const u of (loop.state.units || [])) {
        if (u && u.alive && u.team !== 'player' && (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'inf' || u.typeId === 'ass')) {
          u.spotted = true;
          if (loop.state.fog?.player?.[u.y]) loop.state.fog.player[u.y][u.x] = 0;
        }
      }
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
      loop.renderer.render(loop.state, loop.uiState || {});
    });
    await sleep(2000);
    await page.mouse.move(10, 10);
    await sleep(220);

    // Screenshot #1: overview_unified_badges_257a.png
    const shot1Path = path.join(OUT_DIR, `overview_unified_badges_${EXPECT_V}.png`);
    const ovBuf = await page.screenshot({ path: shot1Path, type: 'png' });
    report.screenshots.overviewUnifiedBadges = shot1Path;
    const ovImg = decodePngRgba(ovBuf);

    report.perf.overview1080pP95Ms = await measureP95FrameMs(page, 95);
    assertCheck(report.perf.overview1080pP95Ms <= 17.0, `1080p p95=${report.perf.overview1080pP95Ms} > 17.0`);

    const ovAudit = await page.evaluate(() => {
      const a = window.__gzBadgeAudit257a || { pointedEnemyShieldPaths: -1, allyBadges: [], enemyBadges: [] };
      const domVisibleShields = document.querySelectorAll('.hud6a-tank-badge:not(.hidden)').length;
      return {
        pointedEnemyShieldPaths: a.pointedEnemyShieldPaths,
        domVisibleShields,
        allyBadges: a.allyBadges.slice(),
        enemyBadges: a.enemyBadges.slice()
      };
    });

    const allyTank = ovAudit.allyBadges.find((b) => b.iconClass === 'tank');
    const enemyTank = ovAudit.enemyBadges.find((b) => b.iconClass === 'tank');
    const allAllySameDim = ovAudit.allyBadges.every((b) => b.w === 28 && b.h === 25 && b.radius === 2.4);
    const allEnemySameDim = ovAudit.enemyBadges.every((b) => b.w === 28 && b.h === 25 && b.radius === 2.4 && b.strokeWidth >= 1.0 && b.strokeWidth <= 1.5);

    report.badgesOverview = {
      pointedEnemyShieldPaths: ovAudit.pointedEnemyShieldPaths,
      domVisibleShields: ovAudit.domVisibleShields,
      allyBadgesCount: ovAudit.allyBadges.length,
      enemyBadgesCount: ovAudit.enemyBadges.length,
      allAllySameDim,
      allEnemySameDim,
      allyTankRect: allyTank ? { x: allyTank.x, y: allyTank.y, w: allyTank.w, h: allyTank.h } : null,
      enemyTankRect: enemyTank ? { x: enemyTank.x, y: enemyTank.y, w: enemyTank.w, h: enemyTank.h } : null
    };

    assertCheck(ovAudit.pointedEnemyShieldPaths === 0, `pointedEnemyShieldPaths=${ovAudit.pointedEnemyShieldPaths} !== 0`);
    assertCheck(ovAudit.domVisibleShields === 0, `domVisibleShields=${ovAudit.domVisibleShields} !== 0`);
    assertCheck(ovAudit.allyBadges.length >= 6, `Expected >= 6 allied badges, got ${ovAudit.allyBadges.length}`);
    assertCheck(ovAudit.enemyBadges.length >= 2, `Expected >= 2 enemy badges, got ${ovAudit.enemyBadges.length}`);
    assertCheck(allAllySameDim && allEnemySameDim, `Badge container geometry mismatch between ally and enemy`);
    assertCheck(Boolean(allyTank && enemyTank), `Missing visible allyTank or enemyTank badge for 1:1 comparison`);

    // Build zoomed 6x side-by-side comparison PNG (`crop_ally_vs_enemy_tank_badge_257a.png`) + verify pixel colors & silhouette IoU!
    if (allyTank && enemyTank) {
      const pad = 6;
      const cropW = 28 + pad * 2;
      const cropH = 25 + pad * 2;
      const scale = 6;
      const gap = 24;
      const outW = cropW * scale * 2 + gap;
      const outH = cropH * scale;
      const outRgba = Buffer.alloc(outW * outH * 4, 255);
      for (let i = 0; i < outW * outH; i++) {
        outRgba[i * 4] = 14;
        outRgba[i * 4 + 1] = 18;
        outRgba[i * 4 + 2] = 24;
        outRgba[i * 4 + 3] = 255;
      }
      const blitZoomed = (srcX0, srcY0, dstX0) => {
        for (let py = 0; py < cropH; py++) {
          for (let px = 0; px < cropW; px++) {
            const [r, g, b] = rgbAt(ovImg, srcX0 + px, srcY0 + py);
            for (let sy = 0; sy < scale; sy++) {
              for (let sx = 0; sx < scale; sx++) {
                const di = ((py * scale + sy) * outW + (dstX0 + px * scale + sx)) * 4;
                outRgba[di] = r;
                outRgba[di + 1] = g;
                outRgba[di + 2] = b;
                outRgba[di + 3] = 255;
              }
            }
          }
        }
      };
      blitZoomed(allyTank.x - pad, allyTank.y - pad, 0);
      blitZoomed(enemyTank.x - pad, enemyTank.y - pad, cropW * scale + gap);

      const cropPath = path.join(OUT_DIR, `crop_ally_vs_enemy_tank_badge_${EXPECT_V}.png`);
      fs.writeFileSync(cropPath, encodePngRgba(outW, outH, outRgba));
      report.screenshots.cropAllyVsEnemyTankBadge = cropPath;

      // Verify silhouette 1:1 identity (IoU of bright white interior icon pixels) + crimson enemy border/fill differentiation
      let inter = 0, union = 0;
      let allyBgR = 0, allyBgB = 0, allyBgN = 0;
      let enemyBgR = 0, enemyBgG = 0, enemyBgB = 0, enemyBgN = 0;
      let enemyBorderMaxR = 0, enemyBorderAtMaxG = 0;
      for (let dy = 3; dy < 22; dy++) {
        for (let dx = 3; dx < 25; dx++) {
          const [ar, ag, ab] = rgbAt(ovImg, allyTank.x + dx, allyTank.y + dy);
          const [er, eg, eb] = rgbAt(ovImg, enemyTank.x + dx, enemyTank.y + dy);
          const aWhite = ar > 140 && ag > 140 && ab > 140;
          const eWhite = er > 140 && eg > 140 && eb > 140;
          if (aWhite && eWhite) inter++;
          if (aWhite || eWhite) union++;
          if (!aWhite && dy <= 7) { allyBgR += ar; allyBgB += ab; allyBgN++; }
          if (!eWhite && dy <= 7) { enemyBgR += er; enemyBgG += eg; enemyBgB += eb; enemyBgN++; }
        }
      }
      for (let dx = 2; dx < 26; dx++) {
        for (const dy of [0, 1, 23, 24]) {
          const [er, eg] = rgbAt(ovImg, enemyTank.x + dx, enemyTank.y + dy);
          if (er > enemyBorderMaxR) { enemyBorderMaxR = er; enemyBorderAtMaxG = eg; }
        }
      }
      const silhouetteIoU = union > 0 ? +(inter / union).toFixed(3) : 0;
      const allyMeanBgR = allyBgN ? +(allyBgR / allyBgN).toFixed(1) : 0;
      const allyMeanBgB = allyBgN ? +(allyBgB / allyBgN).toFixed(1) : 0;
      const enemyMeanBgR = enemyBgN ? +(enemyBgR / enemyBgN).toFixed(1) : 0;
      const enemyMeanBgG = enemyBgN ? +(enemyBgG / enemyBgN).toFixed(1) : 0;
      const enemyMeanBgB = enemyBgN ? +(enemyBgB / enemyBgN).toFixed(1) : 0;

      report.tankComparison = {
        silhouetteIoU,
        allyMeanBgR,
        allyMeanBgB,
        enemyMeanBgR,
        enemyMeanBgG,
        enemyMeanBgB,
        enemyBorderMaxR,
        enemyBorderAtMaxG
      };
      assertCheck(silhouetteIoU >= 0.90, `Tank silhouette IoU=${silhouetteIoU} < 0.90 (ally vs enemy icons should match 1:1)`);
      assertCheck(enemyMeanBgR > enemyMeanBgB + 18, `Enemy badge fill not dark crimson: R=${enemyMeanBgR}, B=${enemyMeanBgB}`);
      assertCheck(enemyBorderMaxR >= 135 && enemyBorderAtMaxG <= 95, `Enemy crimson border out of range: R=${enemyBorderMaxR}, G=${enemyBorderAtMaxG}`);
      assertCheck(allyMeanBgB >= allyMeanBgR, `Ally badge fill not cold graphite: R=${allyMeanBgR}, B=${allyMeanBgB}`);
    }

    // Verify SquadCam enemy & ally unified square badges too (`pointedEnemyShieldPaths === 0`)
    await page.evaluate(() => {
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      tiles.find((el) => el.dataset.callsign === 'ШТ-2')?.click();
      document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await page.waitForFunction(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      return Boolean(r3 && r3.isSquadCamActive?.() && !r3._camModeTrans?.active && (r3._squadBlend ?? 0) > 0.99);
    }, null, { timeout: 12000 });
    await sleep(300);

    const sqAudit = await page.evaluate(() => {
      const a = window.__gzBadgeAudit257a || { pointedEnemyShieldPaths: -1, allyBadges: [], enemyBadges: [] };
      const domVisibleShields = document.querySelectorAll('.hud6a-tank-badge:not(.hidden)').length;
      const allEnemySquare = a.enemyBadges.every((b) => b.w === 28 && b.h === 25 && b.radius === 2.4);
      return {
        pointedEnemyShieldPaths: a.pointedEnemyShieldPaths,
        domVisibleShields,
        enemyBadgesCount: a.enemyBadges.length,
        allEnemySquare
      };
    });
    report.badgesSquadCam = sqAudit;
    assertCheck(sqAudit.pointedEnemyShieldPaths === 0, `SquadCam pointedEnemyShieldPaths=${sqAudit.pointedEnemyShieldPaths} !== 0`);
    assertCheck(sqAudit.domVisibleShields === 0, `SquadCam domVisibleShields=${sqAudit.domVisibleShields} !== 0`);
    assertCheck(sqAudit.allEnemySquare, `SquadCam enemy badges not uniform 28x25 square`);

    // Return to Overview and measure 1280x720 p95 <= 17.0 ms
    await page.evaluate(() => {
      const r3 = window.__gzLoop?.renderer?.renderer3d;
      if (r3?.isSquadCamActive?.()) document.getElementById('hud6a-cam-mode-btn')?.click();
    });
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(750);
    report.perf.overview720pP95Ms = await measureP95FrameMs(page, 90);
    assertCheck(report.perf.overview720pP95Ms <= 17.0, `720p p95=${report.perf.overview720pP95Ms} > 17.0`);

    report.cdnHitsCount = cdnHits.length;
    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    assertCheck(cdnHits.length === 0, `External CDN hits: ${cdnHits.join(', ')}`);
    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  const reportPath = path.join(OUT_DIR, 'report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exitCode = 1;
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

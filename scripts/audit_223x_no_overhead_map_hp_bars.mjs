import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
function getArg(name, def) {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : def;
}
function hasFlag(name) {
  return args.includes(name);
}

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_223x_local_verify'));
const EXPECT_CACHE_BUST = getArg('--expect-v', '');
const CAPTURE_LIVE_SHOTS = hasFlag('--capture-live-shots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureFrameStats(page, frames = 65) {
  return page.evaluate((count) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    const step = (now) => {
      dts.push(now - last);
      last = now;
      if (dts.length >= count) {
        const sorted = dts.slice(6).sort((a, b) => a - b);
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0;
        const avg = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
        resolve({ p95FrameMs: +p95.toFixed(2), avgFrameMs: +avg.toFixed(2) });
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }), frames);
}

async function measureHudOverlaps(page) {
  return page.evaluate(() => {
    const sels = [
      '#hud6a-top-bar', '#hud6a-cam-dock', '#hud6a-minimap',
      '#hud6a-bottom-left', '#hud6a-bottom-actions', '#hud6a-squad-strip', '#hud6a-end-turn'
    ];
    const rects = [];
    for (const s of sels) {
      const el = document.querySelector(s);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      rects.push({ s, l: r.left, t: r.top, r: r.right, b: r.bottom });
    }
    let overlaps = 0;
    const pairs = [];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 2 && oy > 2) {
          overlaps++;
          pairs.push(`${a.s} x ${b.s}`);
        }
      }
    }
    return { overlaps, pairs };
  });
}

/**
 * Probes Canvas2D fillRect calls during one full `_render3dProjectedHud` pass
 * to detect ANY horizontal HP bar or dark HP track (14..34 px wide, 1.5..7.5 px tall)
 * drawn over the 3D map, plus verifies DOM overlays have zero map HP bars.
 */
async function probeMapOverheadHpBars(page) {
  return page.evaluate(() => new Promise((resolve) => {
    const loop = window.__gzLoop;
    const rend = loop.renderer;
    const ctx = rend.ctx;
    const origFillRect = ctx.fillRect.bind(ctx);
    const origStrokeRect = ctx.strokeRect.bind(ctx);
    const suspiciousBarRects = [];
    let capturing = false;

    const origHud = rend._render3dProjectedHud.bind(rend);
    rend._render3dProjectedHud = function (...rArgs) {
      capturing = true;
      try {
        return origHud(...rArgs);
      } finally {
        capturing = false;
      }
    };
    ctx.fillRect = function (x, y, w, h) {
      if (capturing) {
        const aw = Math.abs(w);
        const ah = Math.abs(h);
        // Any horizontal bar / dark track under unit badges (typically 18..30px wide x 2..7px tall)
        if (aw >= 14 && aw <= 34 && ah >= 1.5 && ah <= 7.5) {
          suspiciousBarRects.push({ op: 'fillRect', x: +x.toFixed(1), y: +y.toFixed(1), w: +aw.toFixed(1), h: +ah.toFixed(1), fill: String(ctx.fillStyle) });
        }
      }
      return origFillRect(x, y, w, h);
    };
    ctx.strokeRect = function (x, y, w, h) {
      if (capturing) {
        const aw = Math.abs(w);
        const ah = Math.abs(h);
        if (aw >= 14 && aw <= 34 && ah >= 1.5 && ah <= 7.5) {
          suspiciousBarRects.push({ op: 'strokeRect', x: +x.toFixed(1), y: +y.toFixed(1), w: +aw.toFixed(1), h: +ah.toFixed(1), stroke: String(ctx.strokeStyle) });
        }
      }
      return origStrokeRect(x, y, w, h);
    };

    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        rend._render3dProjectedHud = origHud;
        ctx.fillRect = origFillRect;
        ctx.strokeRect = origStrokeRect;
        const stats = rend._lastUnitMarkerStats || {};
        // Also verify no DOM HP bars exist inside floating 3D map badges (#hud6a-tank-badges, #hud6a-fort-badges)
        const domMapHpBars = document.querySelectorAll('#hud6a-tank-badges .hp-bar, #hud6a-fort-badges .hp-bar').length;
        resolve({
          canvasSuspiciousBarsCount: suspiciousBarRects.length,
          suspiciousBarRects: suspiciousBarRects.slice(0, 10),
          markerStatsCount: stats.mapOverheadHpBarsDrawnCount || 0,
          overviewAlliedBadgesCount: stats.overviewAlliedBadgesCount || 0,
          domMapHpBars
        });
      });
    });
  }));
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--renderer-process-limit=1',
      '--js-flags=--max-old-space-size=384',
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist'
    ]
  });

  const consoleErrors = [];
  const pageErrors = [];
  const failures = [];
  const assertCheck = (cond, msg) => {
    if (!cond) failures.push(msg);
  };

  const report = {
    url: TARGET_URL,
    ok: false,
    metrics: {},
    screenshots: {},
    failures
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') {
        const txt = m.text();
        if (!txt.includes('favicon.ico')) consoleErrors.push(txt);
      }
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const loadedUrls = [];
    page.on('response', (resp) => {
      const u = resp.url();
      if (u.includes('/src/') || u.includes('/styles/')) loadedUrls.push(u);
    });

    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 35000 });

    if (EXPECT_CACHE_BUST) {
      const hasV = loadedUrls.some((u) => u.includes(`?v=${EXPECT_CACHE_BUST}`));
      const staleV = loadedUrls.filter((u) => u.includes('?v=') && !u.includes(`?v=${EXPECT_CACHE_BUST}`));
      report.metrics.cacheBustVerified = hasV && staleV.length === 0;
      assertCheck(hasV, `Expected ?v=${EXPECT_CACHE_BUST} in loaded assets`);
      assertCheck(staleV.length === 0, `Stale ?v= refs: ${staleV.join(', ')}`);
    }

    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
    });
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?.available
    ), null, { timeout: 35000 });
    await sleep(600);

    // 1. Overview 100% HP state: verify ZERO overhead map HP bars & intact bottom roster HP bars
    const fullHpProbe = await probeMapOverheadHpBars(page);
    report.metrics.mapOverheadHpBarsDrawnCount = fullHpProbe.canvasSuspiciousBarsCount + fullHpProbe.markerStatsCount + fullHpProbe.domMapHpBars;
    report.metrics.overviewAlliedBadgesCount = fullHpProbe.overviewAlliedBadgesCount;
    assertCheck(fullHpProbe.overviewAlliedBadgesCount >= 10, `Expected >=10 allied map badges, got ${fullHpProbe.overviewAlliedBadgesCount}`);
    assertCheck(report.metrics.mapOverheadHpBarsDrawnCount === 0, `Overhead map HP bars found at 100% HP: ${JSON.stringify(fullHpProbe)}`);

    if (CAPTURE_LIVE_SHOTS) {
      const shot1 = path.join(OUT_DIR, '223x_gh_live_1_overview_clean_unit_badges_no_overhead_hp_bars_1080p.png');
      await page.screenshot({ path: shot1, type: 'png' });
      report.screenshots['shot1'] = shot1;
    }

    // 2. Selected & hovered unit at close zoom (12.5m)
    const tnk2Uid = await page.evaluate(() => {
      const units = (window.__gzLoop.state.units || []).filter((u) => u && u.alive && u.team === 'player');
      const tanks = units.filter((u) => u.typeId === 'tnk');
      return tanks[1]?.uid ?? tanks[0]?.uid ?? null;
    });
    assertCheck(tnk2Uid != null, 'Missing ТНК-2 unit');
    await page.locator(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${tnk2Uid}"]`).first().click();
    await sleep(450);

    // Zoom to 12.5m and hover directly over ТНК-2
    const tnkClientPt = await page.evaluate((uid) => {
      const loop = window.__gzLoop;
      const r3d = loop.renderer.renderer3d;
      const u = loop.state.units.find((x) => x && x.uid === uid);
      if (r3d?.camera) {
        r3d.camera.setUserCameraDistance?.(12.5);
        r3d.camera.distance = 12.5;
        r3d.camera.goalDistance = 12.5;
        r3d._syncOverviewAnchorFromCurrentCamera?.(true);
        r3d.camera.update(0, r3d.viewW || 1920, r3d.viewH || 1080);
      }
      if (!u) return null;
      const scr = r3d.projectTileToScreen(loop.state, u.x, u.y, 0.3);
      const rect = r3d.canvas.getBoundingClientRect();
      return scr ? { x: rect.left + scr.x, y: rect.top + scr.y } : null;
    }, tnk2Uid);
    await sleep(300);
    if (tnkClientPt) {
      await page.mouse.move(tnkClientPt.x, tnkClientPt.y);
      await sleep(150);
    }

    const selHoverProbe = await probeMapOverheadHpBars(page);
    report.metrics.mapOverheadHpBarsOnSelectedOrHoveredCount = selHoverProbe.canvasSuspiciousBarsCount + selHoverProbe.markerStatsCount + selHoverProbe.domMapHpBars;
    assertCheck(report.metrics.mapOverheadHpBarsOnSelectedOrHoveredCount === 0, `Overhead map HP bars found on selected/hovered unit: ${JSON.stringify(selHoverProbe)}`);

    if (CAPTURE_LIVE_SHOTS) {
      const shot2 = path.join(OUT_DIR, '223x_gh_live_2_close_zoom_selected_and_hovered_unit_no_overhead_hp_1080p.png');
      await page.screenshot({ path: shot2, type: 'png' });
      report.screenshots['shot2'] = shot2;
    }

    // 3. Damaged unit (50% HP on allied ТНК-2 + spotted damaged enemy)
    // Zoom back out cleanly to Overview 22.4m so both map badge and roster card are clearly framed
    await page.evaluate((uid) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      if (r3d?.camera) {
        r3d.camera.setUserCameraDistance?.(22.4);
        r3d.camera.distance = 22.4;
        r3d.camera.goalDistance = 22.4;
        r3d._syncOverviewAnchorFromCurrentCamera?.(true);
        r3d.camera.update(0, r3d.viewW || 1920, r3d.viewH || 1080);
      }
      const ally = s.units.find((u) => u && u.alive && u.uid === uid);
      if (ally) {
        const mHp = ally.maxHp || 100;
        ally.hp = Math.floor(mHp * 0.5);
      }
      const enemy = s.units.find((u) => u && u.alive && u.team === 'enemy');
      if (enemy) {
        const eMax = enemy.maxHp || 100;
        enemy.hp = Math.floor(eMax * 0.5);
        enemy.spotted = true;
        if (s.fog?.player?.[enemy.y]) s.fog.player[enemy.y][enemy.x] = 0;
      }
      loop.ui.updateHud(s, loop.uiState);
    }, tnk2Uid);
    await sleep(300);

    const dmgProbe = await probeMapOverheadHpBars(page);
    report.metrics.mapOverheadHpBarsWhenDamagedCount = dmgProbe.canvasSuspiciousBarsCount + dmgProbe.markerStatsCount + dmgProbe.domMapHpBars;
    assertCheck(report.metrics.mapOverheadHpBarsWhenDamagedCount === 0, `Overhead map HP bars appeared when damaged: ${JSON.stringify(dmgProbe)}`);

    // Check bottom roster HUD HP bars (all 13 present, damaged ТНК-2 bar at ~50%)
    const rosterCheck = await page.evaluate((uid) => {
      const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      let validBars = 0;
      let damagedRatio = -1;
      for (const card of cards) {
        const track = card.querySelector('.hud6a-bp-hp');
        const fill = card.querySelector('.hud6a-bp-hp-fill');
        if (!track || !fill) continue;
        const tr = track.getBoundingClientRect();
        const fr = fill.getBoundingClientRect();
        if (tr.width > 10 && fr.height >= 1) {
          validBars++;
          if (String(card.dataset.uid) === String(uid)) {
            damagedRatio = +(fr.width / tr.width).toFixed(3);
          }
        }
      }
      return { totalCards: cards.length, rosterBottomHpBarsCount: validBars, damagedRosterHpBarWidthRatio: damagedRatio };
    }, tnk2Uid);
    report.metrics.rosterBottomHpBarsCount = rosterCheck.rosterBottomHpBarsCount;
    report.metrics.damagedRosterHpBarWidthRatio = rosterCheck.damagedRosterHpBarWidthRatio;
    assertCheck(rosterCheck.rosterBottomHpBarsCount === 13, `Expected 13 roster HP bars, got ${rosterCheck.rosterBottomHpBarsCount}`);
    assertCheck(
      rosterCheck.damagedRosterHpBarWidthRatio >= 0.45 && rosterCheck.damagedRosterHpBarWidthRatio <= 0.55,
      `damagedRosterHpBarWidthRatio=${rosterCheck.damagedRosterHpBarWidthRatio} outside [0.45..0.55]`
    );

    if (CAPTURE_LIVE_SHOTS) {
      const shot3 = path.join(OUT_DIR, '223x_gh_live_3_combat_damaged_unit_roster_hp_intact_map_clean_1080p.png');
      await page.screenshot({ path: shot3, type: 'png' });
      report.screenshots['shot3'] = shot3;
    }

    // 4. Regression checks: smooth 223w Overview <-> SquadCam transition, HQ bunker 223v, ring 223s, p95, HUD 1080p/720p
    const ovP95 = await measureFrameStats(page, 60);
    const ov1080 = await measureHudOverlaps(page);
    const hqDiag = await page.evaluate(() => window.__gzLoop.renderer.renderer3d.getHqBunkerDimensionsDiagnostics?.(window.__gzLoop.state));

    // Measure Overview -> SquadCam transition settle & zero crawling tail on ТНК-2
    const btnBox = await page.locator('#hud6a-cam-mode-btn').boundingBox();
    await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const orig = r3d.render.bind(r3d);
      const rec = { clickTs: 0, frames: [], ringRadii: [], droppedTarp: 0, done: false };
      window.__gz223xCamRec = rec;
      const btn = document.getElementById('hud6a-cam-mode-btn');
      const onC = () => {
        if (rec.clickTs === 0) rec.clickTs = performance.now();
        btn.removeEventListener('click', onC, false);
      };
      btn.addEventListener('click', onC, false);
      r3d.render = function (...rArgs) {
        const res = orig(...rArgs);
        if (rec.clickTs > 0 && !rec.done) {
          const ct = r3d._camModeTrans || {};
          const ep = r3d.camera?.eyePos || [0, 0, 0];
          rec.frames.push({
            elapsedMs: performance.now() - rec.clickTs,
            eye: [
              Number.isFinite(ct.lastEyeX) ? ct.lastEyeX : ep[0],
              Number.isFinite(ct.lastEyeY) ? ct.lastEyeY : ep[1],
              Number.isFinite(ct.lastEyeZ) ? ct.lastEyeZ : ep[2]
            ]
          });
          if (r3d._lastSelRing3DDrawn && r3d._lastSelRing3DMeta?.outerR > 0) {
            rec.ringRadii.push(r3d._lastSelRing3DMeta.outerR);
          }
          const hd = r3d.getHqBunkerDimensionsDiagnostics?.(window.__gzLoop.state);
          if (hd && (hd.hqDrawCallSkippedFramesCount || 0) > 0) rec.droppedTarp++;
          if (rec.frames.length >= 45) {
            rec.done = true;
            r3d.render = orig;
          }
        }
        return res;
      };
    });
    await page.mouse.click(btnBox.x + btnBox.width * 0.5, btnBox.y + btnBox.height * 0.5);
    await page.waitForFunction(() => Boolean(window.__gz223xCamRec?.done), null, { timeout: 8000 });
    const camStats = await page.evaluate(() => {
      const rec = window.__gz223xCamRec;
      delete window.__gz223xCamRec;
      const f = rec.frames;
      const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
      let lastMoveIdx = 0;
      let tail = 0;
      for (let i = 1; i < f.length; i++) {
        const d = dist3(f[i].eye, f[i - 1].eye);
        if (d > 0.0001) lastMoveIdx = i;
        if (f[i].elapsedMs > 390 && d > 0.0001) tail++;
      }
      let maxRingDelta = 0;
      for (let i = 1; i < rec.ringRadii.length; i++) {
        const d = Math.abs(rec.ringRadii[i] - rec.ringRadii[0]);
        if (d > maxRingDelta) maxRingDelta = d;
      }
      return {
        transitionSettleMs: +(f[lastMoveIdx]?.elapsedMs ?? 0).toFixed(1),
        crawlingTailFramesCount: tail,
        droppedBlueTarpFrames: rec.droppedTarp,
        maxOuterRingWorldRadiusDeltaM: +maxRingDelta.toFixed(5)
      };
    });
    const sqP95 = await measureFrameStats(page, 55);

    // 1280x720 HUD overlap check
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(250);
    const ov720 = await measureHudOverlaps(page);

    report.metrics.transitionSettleMs = camStats.transitionSettleMs;
    report.metrics.crawlingTailFramesCount = camStats.crawlingTailFramesCount;
    report.metrics.hqOuterWidthXM = hqDiag?.hqOuterWidthXM ?? 99;
    report.metrics.droppedBlueTarpFrames = camStats.droppedBlueTarpFrames;
    report.metrics.maxOuterRingWorldRadiusDeltaM = camStats.maxOuterRingWorldRadiusDeltaM;
    report.metrics.overviewP95FrameMs = ovP95.p95FrameMs;
    report.metrics.squadCamP95FrameMs = sqP95.p95FrameMs;
    report.metrics.hudOverlaps1080p = ov1080.overlaps;
    report.metrics.hudOverlaps720p = ov720.overlaps;
    report.metrics.consoleErrorsCount = consoleErrors.length;
    report.metrics.pageErrorsCount = pageErrors.length;

    assertCheck(camStats.transitionSettleMs >= 310 && camStats.transitionSettleMs <= 390, `transitionSettleMs=${camStats.transitionSettleMs} outside [310..390]`);
    assertCheck(camStats.crawlingTailFramesCount === 0, `crawlingTailFramesCount=${camStats.crawlingTailFramesCount} !== 0`);
    assertCheck((hqDiag?.hqOuterWidthXM ?? 99) <= 1.82, `hqOuterWidthXM=${hqDiag?.hqOuterWidthXM} > 1.82`);
    assertCheck(camStats.droppedBlueTarpFrames === 0, `droppedBlueTarpFrames=${camStats.droppedBlueTarpFrames} !== 0`);
    assertCheck(camStats.maxOuterRingWorldRadiusDeltaM === 0, `maxOuterRingWorldRadiusDeltaM=${camStats.maxOuterRingWorldRadiusDeltaM} !== 0`);
    assertCheck(ovP95.p95FrameMs <= 17.0, `overviewP95FrameMs=${ovP95.p95FrameMs} > 17.0`);
    assertCheck(sqP95.p95FrameMs <= 17.0, `squadCamP95FrameMs=${sqP95.p95FrameMs} > 17.0`);
    assertCheck(ov1080.overlaps === 0, `hudOverlaps1080p=${ov1080.overlaps} (${ov1080.pairs.join(', ')})`);
    assertCheck(ov720.overlaps === 0, `hudOverlaps720p=${ov720.overlaps} (${ov720.pairs.join(', ')})`);
    assertCheck(consoleErrors.length === 0, `consoleErrors=${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `pageErrors=${pageErrors.join(' | ')}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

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

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=227b');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_227b_local_verify'));
const EXPECT_CACHE_BUST = getArg('--expect-v', '227b');
const CAPTURE_SHOTS = !hasFlag('--no-shots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureFrameStats(page, frames = 75) {
  return page.evaluate((count) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    const step = (now) => {
      dts.push(now - last);
      last = now;
      if (dts.length >= count) {
        const sorted = dts.slice(12).sort((a, b) => a - b);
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

async function setGameLang(page, lang) {
  await page.evaluate((l) => {
    const loop = window.__gzLoop;
    loop.state.lang = l;
    if (loop.ui?.setLanguage) loop.ui.setLanguage(l);
    loop.ui.updateHud(loop.state, loop.uiState || {});
    loop.renderer.render(loop.state, loop.uiState || {});
  }, lang);
  await sleep(200);
}

async function probeOverheadMarkers(page) {
  return page.evaluate(() => new Promise((resolve) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const rend = loop.renderer;
    const r3 = rend.renderer3d;
    const ctx = rend.ctx;
    const hq = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
    const hqAnchor = hq ? r3.projectTileToScreen(s, hq.x, hq.y, 1.55) : null;
    const hqGround = hq ? r3.projectTileToScreen(s, hq.x, hq.y, 0.35) : null;

    const origBeginPath = ctx.beginPath.bind(ctx);
    const origMoveTo = ctx.moveTo.bind(ctx);
    const origLineTo = ctx.lineTo.bind(ctx);
    const origQuad = ctx.quadraticCurveTo.bind(ctx);
    const origStroke = ctx.stroke.bind(ctx);
    const origFillText = ctx.fillText.bind(ctx);
    const origStrokeText = ctx.strokeText.bind(ctx);

    let pathMinX = Infinity, pathMinY = Infinity, pathMaxX = -Infinity, pathMaxY = -Infinity;
    const badgeRects = [];
    const hqCanvasTexts = [];

    const trackPt = (x, y) => {
      if (!Number.isFinite(x) || !Number.isFinite(y)) return;
      if (x < pathMinX) pathMinX = x;
      if (x > pathMaxX) pathMaxX = x;
      if (y < pathMinY) pathMinY = y;
      if (y > pathMaxY) pathMaxY = y;
    };

    ctx.beginPath = function () {
      pathMinX = Infinity; pathMinY = Infinity; pathMaxX = -Infinity; pathMaxY = -Infinity;
      return origBeginPath();
    };
    ctx.moveTo = function (x, y) { trackPt(x, y); return origMoveTo(x, y); };
    ctx.lineTo = function (x, y) { trackPt(x, y); return origLineTo(x, y); };
    ctx.quadraticCurveTo = function (cpx, cpy, x, y) { trackPt(cpx, cpy); trackPt(x, y); return origQuad(cpx, cpy, x, y); };
    ctx.stroke = function (...sArgs) {
      if (Number.isFinite(pathMinX)) {
        const w = pathMaxX - pathMinX;
        const h = pathMaxY - pathMinY;
        if (Math.abs(w - 27) < 2.2 && Math.abs(h - 24) < 2.2) {
          badgeRects.push({
            x: +pathMinX.toFixed(1),
            y: +pathMinY.toFixed(1),
            w: +w.toFixed(1),
            h: +h.toFixed(1)
          });
        }
      }
      return origStroke(...sArgs);
    };
    const checkText = (txt, x, y) => {
      const str = String(txt || '').trim().toUpperCase();
      if (str === 'ШТАБ' || str === 'HQ') {
        hqCanvasTexts.push({ text: str, x: +Number(x).toFixed(1), y: +Number(y).toFixed(1) });
      }
    };
    ctx.fillText = function (txt, x, y, ...rest) {
      checkText(txt, x, y);
      return origFillText(txt, x, y, ...rest);
    };
    ctx.strokeText = function (txt, x, y, ...rest) {
      checkText(txt, x, y);
      return origStrokeText(txt, x, y, ...rest);
    };

    requestAnimationFrame(() => {
      try {
        rend.render(s, loop.uiState || {});
      } finally {
        ctx.beginPath = origBeginPath;
        ctx.moveTo = origMoveTo;
        ctx.lineTo = origLineTo;
        ctx.quadraticCurveTo = origQuad;
        ctx.stroke = origStroke;
        ctx.fillText = origFillText;
        ctx.strokeText = origStrokeText;
      }

      const uniq = [];
      for (const r of badgeRects) {
        const cx = r.x + r.w * 0.5;
        const cy = r.y + r.h * 0.5;
        if (!uniq.some((u) => Math.hypot((u.x + u.w * 0.5) - cx, (u.y + u.h * 0.5) - cy) < 4)) {
          uniq.push(r);
        }
      }

      let hqSquareBadgeFound = false;
      if (hqAnchor) {
        for (const br of uniq) {
          const cx = br.x + br.w * 0.5;
          const cy = br.y + br.h * 0.5;
          if (Math.hypot(cx - hqAnchor.x, cy - hqAnchor.y) < 34) {
            hqSquareBadgeFound = true;
          }
        }
      }

      // Check DOM for any HQ world label or stray overhead text matching ШТАБ / HQ
      const hqLabelById = Boolean(document.getElementById('hud6a-hq-world-label'));
      const hqLabelByClassCount = document.querySelectorAll('.hud6a-hq-world-label').length;
      const strayHqDomOverMap = [];
      for (const el of document.querySelectorAll('*')) {
        if (el.children.length > 0) continue;
        const txt = (el.textContent || '').trim().toUpperCase();
        if (txt !== 'ШТАБ' && txt !== 'HQ') continue;
        const cs = getComputedStyle(el);
        if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) continue;
        // Exclude top/bottom HUD chrome if any; check specifically map area
        if (rect.top > 70 && rect.bottom < window.innerHeight - 90) {
          strayHqDomOverMap.push({ id: el.id || '', className: String(el.className || ''), text: txt, rect: { left: +rect.left.toFixed(1), top: +rect.top.toFixed(1) } });
        }
      }

      const topElemAtHqAnchor = hqAnchor ? document.elementFromPoint(hqAnchor.x, hqAnchor.y) : null;
      const topElemAtHqGround = hqGround ? document.elementFromPoint(hqGround.x, hqGround.y) : null;

      resolve({
        alliedSquareBadgesCount: uniq.length,
        hqSquareBadgeFound,
        hqCanvasTextCount: hqCanvasTexts.length,
        hqCanvasTexts,
        hqLabelById,
        hqLabelByClassCount,
        strayHqDomOverMapCount: strayHqDomOverMap.length,
        strayHqDomOverMap,
        topElemAtHqAnchorTag: topElemAtHqAnchor ? `${topElemAtHqAnchor.tagName}#${topElemAtHqAnchor.id || ''}` : 'none',
        topElemAtHqGroundTag: topElemAtHqGround ? `${topElemAtHqGround.tagName}#${topElemAtHqGround.id || ''}` : 'none',
        hqTile: hq ? { x: hq.x, y: hq.y } : null,
        hqGround: hqGround ? { x: +hqGround.x.toFixed(2), y: +hqGround.y.toFixed(2) } : null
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
  const assertCheck = (cond, msg) => { if (!cond) failures.push(msg); };

  const report = {
    url: TARGET_URL,
    ok: false,
    assert1CleanSkyAndBadges: {},
    assert2Hq3dModelAndAnim: {},
    perfAndInvariants: {},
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
      report.perfAndInvariants.cacheBustVerified = hasV && staleV.length === 0;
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
    await sleep(650);

    // ── Assert #1 (1920x1080 Overview RU): Clean sky over HQ + 13 allied badges + pass-through ──
    const ovRu1080 = await probeOverheadMarkers(page);
    report.assert1CleanSkyAndBadges.overviewRu1080p = ovRu1080;

    assertCheck(!ovRu1080.hqLabelById && ovRu1080.hqLabelByClassCount === 0, `HQ DOM label still present in DOM`);
    assertCheck(ovRu1080.strayHqDomOverMapCount === 0, `Stray HQ DOM text over map: ${JSON.stringify(ovRu1080.strayHqDomOverMap)}`);
    assertCheck(ovRu1080.hqCanvasTextCount === 0, `Canvas HQ text drawn: ${JSON.stringify(ovRu1080.hqCanvasTexts)}`);
    assertCheck(!ovRu1080.hqSquareBadgeFound, `Legacy square badge drawn over HQ`);
    assertCheck(ovRu1080.alliedSquareBadgesCount === 13, `Expected 13 allied combat badges in RU 1080p Overview, got ${ovRu1080.alliedSquareBadgesCount}`);
    assertCheck(ovRu1080.topElemAtHqAnchorTag.startsWith('CANVAS'), `Element at HQ anchor is not canvas: ${ovRu1080.topElemAtHqAnchorTag}`);

    // Verify mouse hover onto HQ tile and clicking neighboring ТНК-2
    if (ovRu1080.hqGround && ovRu1080.hqTile) {
      await page.mouse.move(ovRu1080.hqGround.x, ovRu1080.hqGround.y);
      await sleep(120);
      const hovTile = await page.evaluate(() => window.__gzLoop?.state?.hoverTile || null);
      const hqHoverOk = Boolean(hovTile && hovTile.x === ovRu1080.hqTile.x && hovTile.y === ovRu1080.hqTile.y);
      report.assert1CleanSkyAndBadges.hqCellHoverOk = hqHoverOk;
      assertCheck(hqHoverOk, `HQ tile hover failed: got ${JSON.stringify(hovTile)}, expected ${JSON.stringify(ovRu1080.hqTile)}`);
      await page.mouse.move(20, 20);
      await sleep(80);
    }

    const tnk2Info = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const tileEl = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'))
        .find((el) => el.dataset.callsign === 'ТНК-2');
      const uid = tileEl?.dataset?.unitId || null;
      const tnk2 = (uid ? s.units.find((u) => u && u.id === uid) : null)
        || s.units.find((u) => u && u.alive && u.team === 'player' && u.x === 10 && u.y === 12);
      if (!tnk2) return { ok: false };
      const sp = r3.projectTileToScreen(s, tnk2.x, tnk2.y, 0.45);
      return { ok: true, id: tnk2.id, x: sp.x, y: sp.y, tx: tnk2.x, ty: tnk2.y };
    });
    assertCheck(tnk2Info.ok, 'Could not locate neighboring ТНК-2 unit');
    if (tnk2Info.ok) {
      await page.mouse.click(tnk2Info.x, tnk2Info.y);
      await sleep(180);
      const selId = await page.evaluate(() => window.__gzLoop?.state?.selectedUnitId || null);
      report.assert1CleanSkyAndBadges.tnk2DirectClickSelected = selId === tnk2Info.id;
      assertCheck(selId === tnk2Info.id, `Clicking neighboring ТНК-2 failed: selected=${selId}, expected=${tnk2Info.id}`);
    }

    // Capture full 1920x1080 Overview frame and close-up crop of HQ + neighboring ТНК-2
    if (CAPTURE_SHOTS) {
      const fFull = path.join(OUT_DIR, 'full_1080p_overview_ru.png');
      await page.screenshot({ path: fFull, type: 'png' });
      report.screenshots.full1080pOverviewRu = fFull;

      const hqTnkClip = await page.evaluate((tnkId) => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const r3 = loop.renderer.renderer3d;
        const hq = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
        const tnk2 = tnkId ? s.units.find((u) => u && u.id === tnkId) : null;
        const pts = [];
        if (hq) {
          pts.push(r3.projectTileToScreen(s, hq.x, hq.y, 0.2));
          pts.push(r3.projectTileToScreen(s, hq.x, hq.y, 1.8));
        }
        if (tnk2) {
          pts.push(r3.projectTileToScreen(s, tnk2.x, tnk2.y, 0.2));
          pts.push(r3.projectTileToScreen(s, tnk2.x, tnk2.y, 1.6));
        }
        let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
        for (const p of pts) {
          if (!p) continue;
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        const x = Math.max(0, Math.floor(minX - 110));
        const y = Math.max(0, Math.floor(minY - 85));
        const r = Math.min(window.innerWidth, Math.ceil(maxX + 110));
        const b = Math.min(window.innerHeight, Math.ceil(maxY + 85));
        return { x, y, width: Math.max(80, r - x), height: Math.max(80, b - y) };
      }, tnk2Info.id || null);
      const fCrop = path.join(OUT_DIR, 'crop_hq_and_tnk2.png');
      await page.screenshot({ path: fCrop, clip: hqTnkClip, type: 'png' });
      report.screenshots.cropHqAndTnk2 = fCrop;
    }

    // ── Assert #2: 3D HQ model Box3, stencilRef = 0x02, live antenna & canopy animation (t=0 -> t=1200ms) ──
    const hqDiag = await page.evaluate(() => {
      const loop = window.__gzLoop;
      return loop.renderer.renderer3d.getHqBunkerDimensionsDiagnostics(loop.state);
    });
    const anim0 = await page.evaluate(() => ({ ...window.__gzLoop.renderer.renderer3d.getHqCommsAnimState() }));
    await sleep(1200);
    const anim1200 = await page.evaluate(() => ({ ...window.__gzLoop.renderer.renderer3d.getHqCommsAnimState() }));

    const antennaDeltaRad = +Math.abs(anim1200.antennaYawRad - anim0.antennaYawRad).toFixed(5);
    const canopyDeltaM = +Math.abs(anim1200.canopyEdgeDispM - anim0.canopyEdgeDispM).toFixed(5);
    const terminalDelta = +Math.abs(anim1200.terminalEmissive - anim0.terminalEmissive).toFixed(5);

    report.assert2Hq3dModelAndAnim = {
      worldBox3Size: hqDiag.worldBox3.size,
      stencilRef: hqDiag.stencilRef,
      neighborGridEdgesCoveredByHqCount: hqDiag.neighborGridEdgesCoveredByHqCount,
      hqDrawCallsLastFrame: hqDiag.hqDrawCallsLastFrame,
      triangleCount: hqDiag.triangleCount,
      t0ms: anim0,
      t1200ms: anim1200,
      antennaDeltaRad,
      canopyDeltaM,
      terminalDelta
    };

    const sz = hqDiag.worldBox3.size;
    assertCheck(sz.x <= 1.82 && sz.z <= 1.82, `HQ Box3 exceeds 1.82 m: x=${sz.x}, z=${sz.z}`);
    assertCheck(hqDiag.stencilRef === 0x02, `HQ stencilRef=${hqDiag.stencilRef} != 0x02`);
    assertCheck(hqDiag.neighborGridEdgesCoveredByHqCount === 0, `HQ covers neighbor edges: ${hqDiag.neighborGridEdgesCoveredByHqCount}`);
    assertCheck(hqDiag.hqDrawCallsLastFrame >= 1, `HQ drawCallsLastFrame=${hqDiag.hqDrawCallsLastFrame} < 1`);
    assertCheck(antennaDeltaRad > 0.02, `Antenna yaw delta t=0..1200ms too small: ${antennaDeltaRad}`);
    assertCheck(canopyDeltaM > 0.0005, `Canopy wind delta t=0..1200ms too small: ${canopyDeltaM}`);

    const ovP95 = await measureFrameStats(page, 75);

    // EN 1920x1080 Overview check
    await setGameLang(page, 'en');
    const ovEn1080 = await probeOverheadMarkers(page);
    report.assert1CleanSkyAndBadges.overviewEn1080p = ovEn1080;
    assertCheck(!ovEn1080.hqLabelById && ovEn1080.hqLabelByClassCount === 0 && ovEn1080.strayHqDomOverMapCount === 0 && ovEn1080.hqCanvasTextCount === 0 && !ovEn1080.hqSquareBadgeFound, `EN 1080p HQ marker leaked`);
    assertCheck(ovEn1080.alliedSquareBadgesCount === 13, `EN 1080p alliedSquareBadgesCount=${ovEn1080.alliedSquareBadgesCount} != 13`);
    await setGameLang(page, 'ru');

    // SquadCam 1920x1080 check (RU + EN) + SquadCam p95FrameMs
    await page.click('#hud6a-cam-mode-btn');
    await sleep(650);
    const sqRu1080 = await probeOverheadMarkers(page);
    report.assert1CleanSkyAndBadges.squadCamRu1080p = sqRu1080;
    assertCheck(!sqRu1080.hqLabelById && sqRu1080.hqLabelByClassCount === 0 && sqRu1080.strayHqDomOverMapCount === 0 && sqRu1080.hqCanvasTextCount === 0 && !sqRu1080.hqSquareBadgeFound, `SquadCam RU 1080p HQ marker leaked`);
    await setGameLang(page, 'en');
    const sqEn1080 = await probeOverheadMarkers(page);
    report.assert1CleanSkyAndBadges.squadCamEn1080p = sqEn1080;
    assertCheck(!sqEn1080.hqLabelById && sqEn1080.hqLabelByClassCount === 0 && sqEn1080.strayHqDomOverMapCount === 0 && sqEn1080.hqCanvasTextCount === 0 && !sqEn1080.hqSquareBadgeFound, `SquadCam EN 1080p HQ marker leaked`);
    await setGameLang(page, 'ru');
    const sqP95 = await measureFrameStats(page, 75);

    // Exit SquadCam -> 1280x720 RU & EN Overview check
    await page.click('#hud6a-cam-mode-btn');
    await sleep(550);
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(300);
    const ovRu720 = await probeOverheadMarkers(page);
    report.assert1CleanSkyAndBadges.overviewRu720p = ovRu720;
    assertCheck(!ovRu720.hqLabelById && ovRu720.hqLabelByClassCount === 0 && ovRu720.strayHqDomOverMapCount === 0 && ovRu720.hqCanvasTextCount === 0 && !ovRu720.hqSquareBadgeFound, `RU 720p HQ marker leaked`);
    assertCheck(ovRu720.alliedSquareBadgesCount === 13, `RU 720p alliedSquareBadgesCount=${ovRu720.alliedSquareBadgesCount} != 13`);

    await setGameLang(page, 'en');
    const ovEn720 = await probeOverheadMarkers(page);
    report.assert1CleanSkyAndBadges.overviewEn720p = ovEn720;
    assertCheck(!ovEn720.hqLabelById && ovEn720.hqLabelByClassCount === 0 && ovEn720.strayHqDomOverMapCount === 0 && ovEn720.hqCanvasTextCount === 0 && !ovEn720.hqSquareBadgeFound, `EN 720p HQ marker leaked`);
    assertCheck(ovEn720.alliedSquareBadgesCount === 13, `EN 720p alliedSquareBadgesCount=${ovEn720.alliedSquareBadgesCount} != 13`);

    assertCheck(ovP95.p95FrameMs <= 17.0, `Overview p95FrameMs=${ovP95.p95FrameMs} > 17.0`);
    assertCheck(sqP95.p95FrameMs <= 17.0, `SquadCam p95FrameMs=${sqP95.p95FrameMs} > 17.0`);
    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

    report.perfAndInvariants = {
      ...report.perfAndInvariants,
      overviewP95FrameMs: ovP95.p95FrameMs,
      squadCamP95FrameMs: sqP95.p95FrameMs,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length
    };
    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, 'audit_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

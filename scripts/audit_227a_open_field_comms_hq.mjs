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

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=227a');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_227a_local_verify'));
const EXPECT_CACHE_BUST = getArg('--expect-v', '227a');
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

async function probeAlliedBadgesOnCanvas(page) {
  return page.evaluate(() => new Promise((resolve) => {
    const loop = window.__gzLoop;
    const rend = loop.renderer;
    const ctx = rend.ctx;
    const origBeginPath = ctx.beginPath.bind(ctx);
    const origMoveTo = ctx.moveTo.bind(ctx);
    const origLineTo = ctx.lineTo.bind(ctx);
    const origQuad = ctx.quadraticCurveTo.bind(ctx);
    const origStroke = ctx.stroke.bind(ctx);
    const origFillRect = ctx.fillRect.bind(ctx);

    let pathMinX = Infinity, pathMinY = Infinity, pathMaxX = -Infinity, pathMaxY = -Infinity;
    const badgeRects = [];
    let hpBarCalls = 0;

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
    ctx.fillRect = function (x, y, w, h) {
      const aw = Math.abs(w), ah = Math.abs(h);
      if (aw >= 14.0 && aw <= 56.0 && ah >= 1.5 && ah <= 12.0) {
        hpBarCalls++;
      }
      return origFillRect(x, y, w, h);
    };

    requestAnimationFrame(() => {
      try {
        rend.render(loop.state, loop.uiState || {});
      } finally {
        ctx.beginPath = origBeginPath;
        ctx.moveTo = origMoveTo;
        ctx.lineTo = origLineTo;
        ctx.quadraticCurveTo = origQuad;
        ctx.stroke = origStroke;
        ctx.fillRect = origFillRect;
      }
      // Deduplicate inner+outer strokes of the same 27x24 badge (within 3px center)
      const uniq = [];
      for (const r of badgeRects) {
        const cx = r.x + r.w * 0.5;
        const cy = r.y + r.h * 0.5;
        if (!uniq.some((u) => Math.hypot((u.x + u.w * 0.5) - cx, (u.y + u.h * 0.5) - cy) < 4)) {
          uniq.push(r);
        }
      }
      resolve({ alliedSquareBadgesCount: uniq.length, badgeRects: uniq, hpBarCalls });
    });
  }));
}

async function getHqScreenBox(page, padX = 88, padTop = 76, padBot = 62) {
  return page.evaluate(({ px, pt, pb }) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3 = loop.renderer.renderer3d;
    const hq = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
    if (!hq) return null;
    const gSp = r3.projectTileToScreen(s, hq.x, hq.y, 0.35);
    const tSp = r3.projectTileToScreen(s, hq.x, hq.y, 1.92);
    if (!gSp || !tSp) return null;
    const cx = gSp.x;
    const x = Math.max(0, Math.floor(cx - px));
    const y = Math.max(0, Math.floor(Math.min(gSp.y, tSp.y) - pt));
    const w = Math.min(window.innerWidth - x, Math.ceil(px * 2));
    const h = Math.min(window.innerHeight - y, Math.ceil(Math.abs(gSp.y - tSp.y) + pt + pb));
    return {
      hqTile: { x: hq.x, y: hq.y },
      groundScreen: { x: +gSp.x.toFixed(2), y: +gSp.y.toFixed(2) },
      anchorScreen: { x: +tSp.x.toFixed(2), y: +tSp.y.toFixed(2) },
      clip: { x, y, width: w, height: h }
    };
  }, { px: padX, pt: padTop, pb: padBot });
}

async function analyzeCropPixels(page, clip) {
  const buf = await page.screenshot({ clip, type: 'png' });
  const b64 = buf.toString('base64');
  return page.evaluate(async (dataUrl) => {
    const img = new Image();
    img.src = dataUrl;
    await img.decode();
    const w = img.naturalWidth;
    const h = img.naturalHeight;
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0);
    const d = ctx.getImageData(0, 0, w, h).data;

    let blueRoofPixels = 0;
    let brightRedOrNeonPixels = 0;
    let lumaSum = 0;
    let count = 0;

    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        const r = d[i], g = d[i + 1], b = d[i + 2];
        if (b > 115 && (b - r) > 32) blueRoofPixels++;
        if ((r > 170 && (r - g) > 58 && (r - b) > 58) || (g > 205 && b > 215 && (b - r) > 105)) {
          brightRedOrNeonPixels++;
        }
        lumaSum += 0.2126 * r + 0.7152 * g + 0.0722 * b;
        count++;
      }
    }
    return {
      blueRoofPixels,
      brightRedOrNeonPixels,
      meanLuma: +(lumaSum / Math.max(1, count)).toFixed(2)
    };
  }, `data:image/png;base64,${b64}`);
}

async function inspectHqDomLabel(page, badgeRects = []) {
  return page.evaluate((bRects) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3 = loop.renderer.renderer3d;
    const hq = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
    const anchor = hq ? r3.projectTileToScreen(s, hq.x, hq.y, 1.92) : null;
    const mastTop = hq ? r3.projectTileToScreen(s, hq.x + 0.03, hq.y - 0.07, 1.56) : null;

    const allLabels = Array.from(document.querySelectorAll('.hud6a-hq-world-label')).filter((el) => {
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && !el.classList.contains('hidden');
    });
    const el = document.getElementById('hud6a-hq-world-label');
    if (!el) return { found: false };
    const cs = getComputedStyle(el);
    const r = el.getBoundingClientRect();
    const centerX = r.left + r.width * 0.5;
    const centerY = r.top + r.height * 0.5;

    let badgeOverlaps = 0;
    let hqSquareBadgeFound = false;
    for (const br of bRects) {
      const ox = Math.min(r.right, br.x + br.w) - Math.max(r.left, br.x);
      const oy = Math.min(r.bottom, br.y + br.h) - Math.max(r.top, br.y);
      if (ox > 1 && oy > 1) badgeOverlaps++;
      if (anchor && Math.hypot((br.x + br.w * 0.5) - anchor.x, (br.y + br.h * 0.5) - anchor.y) < 26) {
        hqSquareBadgeFound = true;
      }
    }

    return {
      found: true,
      visibleCount: allLabels.length,
      innerText: (el.innerText || '').trim(),
      hasChildElements: el.children.length > 0,
      hasSvgOrCanvas: Boolean(el.querySelector('svg, canvas')),
      backgroundColor: cs.backgroundColor,
      borderTopWidth: cs.borderTopWidth,
      boxShadow: cs.boxShadow,
      pointerEvents: cs.pointerEvents,
      fontSize: cs.fontSize,
      fontWeight: cs.fontWeight,
      letterSpacing: cs.letterSpacing,
      rect: { left: +r.left.toFixed(2), top: +r.top.toFixed(2), width: +r.width.toFixed(2), height: +r.height.toFixed(2), bottom: +r.bottom.toFixed(2) },
      centerDeltaXFromAnchorPx: anchor ? +Math.abs(centerX - anchor.x).toFixed(2) : 99,
      centerDeltaYFromAnchorPx: anchor ? +Math.abs(centerY - anchor.y).toFixed(2) : 99,
      clearanceAboveCanopyPx: mastTop ? +(mastTop.y - r.bottom).toFixed(2) : 99,
      badgeOverlaps,
      hqSquareBadgeFound
    };
  }, badgeRects);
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
    box3AndMesh: {},
    paletteMetrics: {},
    animTimeline: {},
    labelMetrics: {},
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

    // ── Assert #1: Box3 dimensions, stencil 0x02, 0 neighbor overlap & dark night palette ──
    const hqDiag = await page.evaluate(() => {
      const loop = window.__gzLoop;
      return loop.renderer.renderer3d.getHqBunkerDimensionsDiagnostics(loop.state);
    });
    report.box3AndMesh = hqDiag;
    const sz = hqDiag.worldBox3.size;
    assertCheck(sz.x <= 1.76 && sz.x <= 1.82, `HQ Box3 size.x=${sz.x} exceeds 1.76 m limit`);
    assertCheck(sz.z <= 1.76 && sz.z <= 1.82, `HQ Box3 size.z=${sz.z} exceeds 1.76 m limit`);
    assertCheck(sz.y >= 1.40 && sz.y <= 1.85, `HQ Box3 size.y=${sz.y} outside [1.40..1.85] m`);
    assertCheck(hqDiag.stencilRef === 0x02, `HQ stencilRef=${hqDiag.stencilRef} != 0x02`);
    assertCheck(hqDiag.neighborGridEdgesCoveredByHqCount === 0, `HQ covers neighbor grid edges: ${hqDiag.neighborGridEdgesCoveredByHqCount}`);
    assertCheck(hqDiag.hqDrawCallsLastFrame >= 1, `HQ drawCallsLastFrame=${hqDiag.hqDrawCallsLastFrame} < 1`);
    assertCheck(hqDiag.triangleCount >= 600 && hqDiag.triangleCount <= 1300, `HQ triangleCount=${hqDiag.triangleCount} outside [600..1300]`);

    // Tight crop strictly over the HQ cell footprint (excluding the bright white ШТАБ text above so luma reflects 3D HQ & asphalt!)
    const hqFootprintClip = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const hq = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
      const c0 = r3.projectTileToScreen(s, hq.x - 0.45, hq.y - 0.45, 0.05);
      const c1 = r3.projectTileToScreen(s, hq.x + 0.45, hq.y + 0.45, 0.05);
      const cTop = r3.projectTileToScreen(s, hq.x, hq.y - 0.35, 1.15);
      const x0 = Math.max(0, Math.floor(Math.min(c0.x, c1.x) - 8));
      const x1 = Math.min(window.innerWidth, Math.ceil(Math.max(c0.x, c1.x) + 8));
      const y0 = Math.max(0, Math.floor(Math.min(c0.y, cTop.y)));
      const y1 = Math.min(window.innerHeight, Math.ceil(Math.max(c0.y, c1.y) + 4));
      return { x: x0, y: y0, width: Math.max(20, x1 - x0), height: Math.max(20, y1 - y0) };
    });
    const ovFootprintPx = await analyzeCropPixels(page, hqFootprintClip);
    report.paletteMetrics.overviewHqCell = ovFootprintPx;
    assertCheck(ovFootprintPx.blueRoofPixels === 0, `Overview HQ blueRoofPixels=${ovFootprintPx.blueRoofPixels} > 0`);
    assertCheck(ovFootprintPx.brightRedOrNeonPixels === 0, `Overview HQ brightRedOrNeonPixels=${ovFootprintPx.brightRedOrNeonPixels} > 0`);
    assertCheck(ovFootprintPx.meanLuma >= 20 && ovFootprintPx.meanLuma <= 65, `Overview HQ meanLuma=${ovFootprintPx.meanLuma} outside [20..65]`);

    // ── Assert #2: Live procedural animation at t=0ms, t=900ms, t=1800ms + 15-frame micro-rotation Z-fighting check ──
    const anim0 = await page.evaluate(() => ({ ...window.__gzLoop.renderer.renderer3d.getHqCommsAnimState() }));
    const hqBoxShot = await getHqScreenBox(page, 108, 42, 64);
    if (CAPTURE_SHOTS && hqBoxShot) {
      const p1 = path.join(OUT_DIR, 'crop_overview_hq_phase1.png');
      await page.screenshot({ path: p1, clip: hqBoxShot.clip, type: 'png' });
      report.screenshots.cropOverviewHqPhase1 = p1;
    }

    await sleep(900);
    const anim900 = await page.evaluate(() => ({ ...window.__gzLoop.renderer.renderer3d.getHqCommsAnimState() }));
    await sleep(900);
    const anim1800 = await page.evaluate(() => ({ ...window.__gzLoop.renderer.renderer3d.getHqCommsAnimState() }));

    if (CAPTURE_SHOTS && hqBoxShot) {
      const p2 = path.join(OUT_DIR, 'crop_overview_hq_phase2.png');
      await page.screenshot({ path: p2, clip: hqBoxShot.clip, type: 'png' });
      report.screenshots.cropOverviewHqPhase2 = p2;
    }

    const antDelta1 = +Math.abs(anim900.antennaYawRad - anim0.antennaYawRad).toFixed(5);
    const antDelta2 = +Math.abs(anim1800.antennaYawRad - anim900.antennaYawRad).toFixed(5);
    const antTotalSpan = +Math.max(antDelta1, antDelta2, Math.abs(anim1800.antennaYawRad - anim0.antennaYawRad)).toFixed(5);
    const canopyDeltaMax = +Math.max(
      Math.abs(anim900.canopyEdgeDispM - anim0.canopyEdgeDispM),
      Math.abs(anim1800.canopyEdgeDispM - anim900.canopyEdgeDispM)
    ).toFixed(5);
    const termDeltaMax = +Math.max(
      Math.abs(anim900.terminalEmissive - anim0.terminalEmissive),
      Math.abs(anim1800.terminalEmissive - anim900.terminalEmissive)
    ).toFixed(5);

    report.animTimeline = {
      t0ms: anim0,
      t900ms: anim900,
      t1800ms: anim1800,
      antDelta0To900Rad: antDelta1,
      antDelta900To1800Rad: antDelta2,
      antMaxDeltaRad: antTotalSpan,
      canopyMaxEdgeDeltaM: canopyDeltaMax,
      terminalMaxEmissiveDelta: termDeltaMax
    };
    assertCheck(antDelta1 > 0.02 && antDelta2 > 0.02, `Antenna did not smoothly rotate across 0/900/1800ms: d1=${antDelta1}, d2=${antDelta2}`);
    assertCheck(canopyDeltaMax > 0.0015, `Canopy wind delta too small: ${canopyDeltaMax} m`);
    assertCheck(termDeltaMax > 0.004, `Terminal indicator pulse delta too small: ${termDeltaMax}`);

    // 15-frame micro-camera yaw sweep Z-fighting check over HQ footprint
    const zFightCheck = await page.evaluate(async (clip) => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      const origYaw = r3.camera.yaw;
      const origTargetYaw = r3.camera.targetYaw;
      return { origYaw, origTargetYaw, clip };
    }, hqFootprintClip);

    const frameLumas = [];
    for (let fi = 0; fi < 15; fi++) {
      await page.evaluate(({ baseYaw, idx }) => {
        const loop = window.__gzLoop;
        const r3 = loop.renderer.renderer3d;
        const y = baseYaw + (idx - 7) * 0.0025;
        r3.camera.yaw = y;
        r3.camera.targetYaw = y;
        loop.renderer.render(loop.state, loop.uiState || {});
      }, { baseYaw: zFightCheck.origYaw, idx: fi });
      const pxF = await analyzeCropPixels(page, hqFootprintClip);
      frameLumas.push(pxF.meanLuma);
    }
    // Restore exact camera yaw
    await page.evaluate(({ origYaw, origTargetYaw }) => {
      const loop = window.__gzLoop;
      const r3 = loop.renderer.renderer3d;
      r3.camera.yaw = origYaw;
      r3.camera.targetYaw = origTargetYaw;
      loop.renderer.render(loop.state, loop.uiState || {});
    }, zFightCheck);
    await sleep(120);

    let maxFrameToFrameLumaJump = 0;
    for (let fi = 1; fi < frameLumas.length; fi++) {
      const jmp = Math.abs(frameLumas[fi] - frameLumas[fi - 1]);
      if (jmp > maxFrameToFrameLumaJump) maxFrameToFrameLumaJump = jmp;
    }
    report.animTimeline.microRotate15FrameMaxLumaJump = +maxFrameToFrameLumaJump.toFixed(3);
    report.animTimeline.zFightingDetected = maxFrameToFrameLumaJump > 1.8;
    assertCheck(maxFrameToFrameLumaJump <= 1.8, `Z-fighting luma jump detected during 15-frame micro-rotation: ${maxFrameToFrameLumaJump}`);

    // ── Assert #3: Frameless ШТАБ / HQ label (RU & EN, 1080p & 720p) + 13 allied badges intact + click/hover pass-through ──
    const badgeProbe = await probeAlliedBadgesOnCanvas(page);
    const lblRu1080 = await inspectHqDomLabel(page, badgeProbe.badgeRects);
    report.labelMetrics.alliedSquareBadgesCount = badgeProbe.alliedSquareBadgesCount;
    report.labelMetrics.ru1080p = lblRu1080;

    assertCheck(badgeProbe.alliedSquareBadgesCount === 13, `Expected 13 allied square badges (all squads minus HQ), got ${badgeProbe.alliedSquareBadgesCount}`);
    assertCheck(!lblRu1080.hqSquareBadgeFound, `Legacy square badge still drawn over HQ!`);
    assertCheck(lblRu1080.found && lblRu1080.visibleCount === 1, `Expected 1 visible frameless HQ label, got ${lblRu1080.visibleCount}`);
    assertCheck(lblRu1080.innerText === 'ШТАБ', `RU HQ label text="${lblRu1080.innerText}" != "ШТАБ"`);
    assertCheck(!lblRu1080.hasChildElements && !lblRu1080.hasSvgOrCanvas, `HQ label must have 0 child SVG/canvas/HP nodes`);
    assertCheck(lblRu1080.backgroundColor === 'rgba(0, 0, 0, 0)', `HQ label bg="${lblRu1080.backgroundColor}" != transparent`);
    assertCheck(lblRu1080.borderTopWidth === '0px', `HQ label borderTopWidth="${lblRu1080.borderTopWidth}" != 0px`);
    assertCheck(lblRu1080.pointerEvents === 'none', `HQ label pointerEvents="${lblRu1080.pointerEvents}" != none`);
    assertCheck(lblRu1080.centerDeltaXFromAnchorPx <= 1.0, `RU 1080p HQ label centerDeltaX=${lblRu1080.centerDeltaXFromAnchorPx} > 1.0 px`);
    assertCheck(lblRu1080.badgeOverlaps === 0, `HQ label overlaps ${lblRu1080.badgeOverlaps} neighbor badges`);
    assertCheck(lblRu1080.clearanceAboveCanopyPx >= 4.0, `HQ label overlaps canopy below (clearance=${lblRu1080.clearanceAboveCanopyPx} px)`);

    // Verify mouse hover pass-through onto the HQ cell
    if (hqBoxShot) {
      await page.mouse.move(hqBoxShot.groundScreen.x, hqBoxShot.groundScreen.y);
      await sleep(120);
      const hovTile = await page.evaluate(() => window.__gzLoop?.state?.hoverTile || null);
      report.labelMetrics.hqCellHoverPassThrough = Boolean(hovTile && hovTile.x === hqBoxShot.hqTile.x && hovTile.y === hqBoxShot.hqTile.y);
      assertCheck(report.labelMetrics.hqCellHoverPassThrough, `Hover pass-through failed on HQ cell: got ${JSON.stringify(hovTile)}, expected ${JSON.stringify(hqBoxShot.hqTile)}`);
      await page.mouse.move(20, 20);
      await sleep(80);
    }

    const ovP95 = await measureFrameStats(page, 75);
    if (CAPTURE_SHOTS) {
      const fRu = path.join(OUT_DIR, 'full_1080p_overview_ru.png');
      await page.screenshot({ path: fRu, type: 'png' });
      report.screenshots.full1080pOverviewRu = fRu;
    }

    // EN 1920x1080 check + full screenshot
    await setGameLang(page, 'en');
    const lblEn1080 = await inspectHqDomLabel(page, badgeProbe.badgeRects);
    report.labelMetrics.en1080p = lblEn1080;
    assertCheck(lblEn1080.innerText === 'HQ', `EN HQ label text="${lblEn1080.innerText}" != "HQ"`);
    assertCheck(lblEn1080.backgroundColor === 'rgba(0, 0, 0, 0)' && lblEn1080.borderTopWidth === '0px', `EN HQ label frame detected`);
    assertCheck(lblEn1080.centerDeltaXFromAnchorPx <= 1.0, `EN 1080p HQ label centerDeltaX=${lblEn1080.centerDeltaXFromAnchorPx} > 1.0 px`);
    if (CAPTURE_SHOTS) {
      const fEn = path.join(OUT_DIR, 'full_1080p_overview_en.png');
      await page.screenshot({ path: fEn, type: 'png' });
      report.screenshots.full1080pOverviewEn = fEn;
    }
    await setGameLang(page, 'ru');

    // ── SquadCam Street-Level Inspection & 2 Close-Up Angles of Variant 3 Field Comms HQ ──
    // Select ТНК-2 (right in front of HQ) or МН-1 (immediately left of HQ), enter SquadCam, and aim street camera directly at HQ!
    await page.evaluate(() => {
      const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const tnk2 = tiles.find((el) => el.dataset.callsign === 'ТНК-2') || tiles[0];
      tnk2?.click();
    });
    await sleep(220);
    await page.click('#hud6a-cam-mode-btn');
    await sleep(650);

    // Angle 1: Looking into the semi-open HQ courtyard & under the left asymmetric canopy (radio desk + terminal screen + mast + cabinet)
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const hq = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
      if (hq && r3._squadCam) {
        const hqWx = (hq.x + 0.5) * 2.0;
        const hqWz = (hq.y + 0.5) * 2.0;
        const dx = hqWx - r3.camera.eyePos[0];
        const dz = hqWz - r3.camera.eyePos[2];
        const yawToHq = Math.atan2(dx, -dz);
        r3._squadCam.orbitOffsetYaw = yawToHq - (r3._squadCam.curForwardYaw || 0);
        r3._squadCam.targetOrbitOffsetYaw = r3._squadCam.orbitOffsetYaw;
      }
      // Position street camera cleanly looking from South-East / Front-Right into the half-open left canopy workspace
      if (hq) {
        const hqWx = (hq.x + 0.5) * 2.0;
        const hqWz = (hq.y + 0.5) * 2.0;
        const gy = r3._sampleGroundY ? r3._sampleGroundY(hqWx, hqWz) : 0;
        r3.camera.eyePos[0] = hqWx + 1.95;
        r3.camera.eyePos[1] = gy + 1.48;
        r3.camera.eyePos[2] = hqWz + 2.35;
        r3.camera.targetX = hqWx - 0.10;
        r3.camera.targetY = gy + 0.68;
        r3.camera.targetZ = hqWz - 0.05;
        r3.camera._rebuildMatrices?.();
      }
    });
    // Temporarily lock custom SquadCam inspection pose for clean render & pixel check
    const sqAngle1Clip = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const hq = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
      const hqWx = (hq.x + 0.5) * 2.0;
      const hqWz = (hq.y + 0.5) * 2.0;
      const gy = r3._sampleGroundY ? r3._sampleGroundY(hqWx, hqWz) : 0;
      const origUpdateSq = r3._updateSquadCam.bind(r3);
      r3.__origUpdateSq = origUpdateSq;
      r3._updateSquadCam = () => {
        r3.camera.applyCinematicPose(
          [hqWx + 1.85, gy + 1.38, hqWz + 2.25],
          [hqWx - 0.08, gy + 0.66, hqWz - 0.06],
          [0, 1, 0],
          46,
          r3.viewW || 1920,
          r3.viewH || 1080
        );
        return { active: true, exiting: false, hideTacticalOverlay: false };
      };
      loop.renderer.render(s, loop.uiState || {});
      return { x: 420, y: 170, width: 1080, height: 680 };
    });
    await sleep(160);
    const getProjectedHqCellClip = () => page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const hq = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const dx of [-0.42, 0.42]) {
        for (const dy of [-0.42, 0.42]) {
          for (const h of [0.04, 0.96, 1.54]) {
            const p = r3.projectTileToScreen(s, hq.x + dx, hq.y + dy, h);
            if (p && p.visible) {
              if (p.x < minX) minX = p.x;
              if (p.x > maxX) maxX = p.x;
              if (p.y < minY) minY = p.y;
              if (p.y > maxY) maxY = p.y;
            }
          }
        }
      }
      const x = Math.max(460, Math.floor(minX));
      const y = Math.max(375, Math.floor(minY));
      const r = Math.min(1460, Math.ceil(maxX));
      const b = Math.min(865, Math.ceil(maxY));
      return {
        x,
        y,
        width: Math.max(40, r - x),
        height: Math.max(40, b - y)
      };
    });

    const sqPx1 = await analyzeCropPixels(page, await getProjectedHqCellClip());
    report.paletteMetrics.squadCamAngle1 = sqPx1;
    assertCheck(sqPx1.blueRoofPixels === 0, `SquadCam Angle 1 blueRoofPixels=${sqPx1.blueRoofPixels} > 0`);
    assertCheck(sqPx1.brightRedOrNeonPixels === 0, `SquadCam Angle 1 brightRedOrNeonPixels=${sqPx1.brightRedOrNeonPixels} > 0`);

    if (CAPTURE_SHOTS) {
      const sq1Path = path.join(OUT_DIR, 'squadcam_hq_angle1_semiopen_canopy.png');
      await page.screenshot({ path: sq1Path, clip: sqAngle1Clip, type: 'png' });
      report.screenshots.squadCamAngle1SemiOpenCanopy = sq1Path;
    }

    // Angle 2: Front-West oblique street angle showcasing horseshoe sandbag parapet, rotating mast head, right armored KShM cabinet & generator
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3 = loop.renderer.renderer3d;
      const hq = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
      const hqWx = (hq.x + 0.5) * 2.0;
      const hqWz = (hq.y + 0.5) * 2.0;
      const gy = r3._sampleGroundY ? r3._sampleGroundY(hqWx, hqWz) : 0;
      r3._updateSquadCam = () => {
        r3.camera.applyCinematicPose(
          [hqWx - 2.05, gy + 1.52, hqWz - 2.15],
          [hqWx + 0.06, gy + 0.70, hqWz + 0.04],
          [0, 1, 0],
          46,
          r3.viewW || 1920,
          r3.viewH || 1080
        );
        return { active: true, exiting: false, hideTacticalOverlay: false };
      };
      loop.renderer.render(s, loop.uiState || {});
    });
    await sleep(160);
    const sqPx2 = await analyzeCropPixels(page, await getProjectedHqCellClip());
    report.paletteMetrics.squadCamAngle2 = sqPx2;
    assertCheck(sqPx2.blueRoofPixels === 0, `SquadCam Angle 2 blueRoofPixels=${sqPx2.blueRoofPixels} > 0`);
    assertCheck(sqPx2.brightRedOrNeonPixels === 0, `SquadCam Angle 2 brightRedOrNeonPixels=${sqPx2.brightRedOrNeonPixels} > 0`);

    if (CAPTURE_SHOTS) {
      const sq2Path = path.join(OUT_DIR, 'squadcam_hq_angle2_cabinet_mast.png');
      await page.screenshot({ path: sq2Path, clip: sqAngle1Clip, type: 'png' });
      report.screenshots.squadCamAngle2CabinetMast = sq2Path;
    }

    // Restore standard SquadCam update & measure SquadCam p95FrameMs
    await page.evaluate(() => {
      const r3 = window.__gzLoop.renderer.renderer3d;
      if (r3.__origUpdateSq) {
        r3._updateSquadCam = r3.__origUpdateSq;
        delete r3.__origUpdateSq;
      }
    });
    await sleep(220);
    const sqP95 = await measureFrameStats(page, 75);

    // Exit SquadCam -> check 1280x720 RU & EN
    await page.click('#hud6a-cam-mode-btn');
    await sleep(500);
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(300);
    const badgeProbe720 = await probeAlliedBadgesOnCanvas(page);
    const lblRu720 = await inspectHqDomLabel(page, badgeProbe720.badgeRects);
    await setGameLang(page, 'en');
    const lblEn720 = await inspectHqDomLabel(page, badgeProbe720.badgeRects);
    report.labelMetrics.ru720p = lblRu720;
    report.labelMetrics.en720p = lblEn720;

    assertCheck(lblRu720.innerText === 'ШТАБ' && lblRu720.centerDeltaXFromAnchorPx <= 1.0 && lblRu720.badgeOverlaps === 0, `720p RU HQ label failed: ${JSON.stringify(lblRu720)}`);
    assertCheck(lblEn720.innerText === 'HQ' && lblEn720.centerDeltaXFromAnchorPx <= 1.0 && lblEn720.badgeOverlaps === 0, `720p EN HQ label failed: ${JSON.stringify(lblEn720)}`);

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

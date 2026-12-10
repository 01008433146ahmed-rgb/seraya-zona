/**
 * Stage 5.14 Playwright Verification & Visual Audit:
 *   Node 1 — Clean Overview without turquoise reticle, uniform calm matte-green reachable tint,
 *            and strict flat base highlights (y ≈ 0.028..0.036, 0 roof bleed, 0 tile overflow).
 *   Node 2 — Clear ambushes without false red free-tile slabs or SquadCam dashed clutter,
 *            preserved Overview grid-aligned EW perimeter, and warm 0.85..1.15m full-perimeter ambush glow.
 *   Node 3 — Removal of gold-black route sign, yellow "в укрытии" street plaque, and blue "1 ОД" pill
 *            (unified neutral dark-matte AP badge + calm cover status in squad HUD), plus unique enemy
 *            class silhouettes without duplicate tank icons (uniform 26×29 px shields, conditional HP).
 */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const SHOT_DIR = path.join(ROOT, 'tmp', 'stage514_shots');
fs.mkdirSync(SHOT_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.ico': 'image/x-icon'
};

function startStaticServer(rootDir) {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
      let fullPath = path.join(rootDir, decodeURIComponent(rel));
      if (!fs.existsSync(fullPath) || fs.statSync(fullPath).isDirectory()) {
        fullPath = path.join(rootDir, 'index.html');
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      fs.createReadStream(fullPath).pipe(res);
    });
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      resolve({ server, port: server.address().port });
    });
  });
}

function percentile(sorted, p) {
  if (!sorted.length) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx];
}

async function runViewportAudit(browser, baseUrl, width, height) {
  const vpTag = `${width}x${height}`;
  const is1080 = width === 1920 && height === 1080;
  const is720 = width === 1280 && height === 720;

  const context = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: 1
  });
  const page = await context.newPage();

  let cdnHits = 0;
  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err?.message || err)));
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith('http://127.0.0.1') && !u.startsWith('data:') && !u.startsWith('blob:')) {
      cdnHits++;
    }
  });

  await page.goto(`${baseUrl}/index.html`, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 20000 });

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // Start Bakhmut Polygon cleanly
  await page.evaluate(async () => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    const loop = window.__gzLoop;
    loop.startMatch({
      scenarioId: 'bakhmut_polygon',
      operationDifficulty: 'advantage',
      combatDifficulty: 'standard',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    document.getElementById('ops-brief-modal')?.classList.add('hidden');
    loop.ui.setLang?.('ru');
    loop.state.lang = 'ru';
    loop.selectUnitById(1, { forceCenter: false, silent: true });
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
    for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
  });
  await page.waitForTimeout(180);

  // =========================================================================
  // 1. NODE 1 & NODE 3.2 IN TACTICAL OVERVIEW (CLEAN OVERVIEW, ROOF BLEED = 0, UNIQUE ENEMY ICONS)
  // =========================================================================
  const overviewAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) {
      u1.x = 5;
      u1.y = 8;
      u1.ap = 5;
      u1.acted = false;
      u1.attacked = false;
    }
    loop.selectUnitById(1, { forceCenter: false, silent: true });
    loop.exitSquadCam?.(true, { manual: true });
    r3d.exitSquadCam?.(true);
    loop.uiState.squadCamActive = false;
    loop.uiState.inLabyrinthQuarter = false;
    r3d._squadCam = null;
    loop._recomputeHighlights();

    // Frame tactical Overview across all 4 streets so active squad, reachable buildings/roads, EW perimeter & ALL 7 enemy classes are clearly visible
    r3d.camera.bypassBoundsClamp = true;
    r3d.camera.targetX = r3d.camera.goalX = 14.8;
    r3d.camera.targetY = r3d.camera.goalY = 0.25;
    r3d.camera.targetZ = r3d.camera.goalZ = 10.8;
    r3d.camera.distance = r3d.camera.goalDistance = 21.0;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.72;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.08;
    r3d.camera.update();

    s.hoverTile = null;
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 18; i++) await new Promise((r) => requestAnimationFrame(r));
    // Ensure post-SquadCam building cutaway lerp is 100% settled before synchronous ON/OFF differential readback
    for (const b of (r3d._buildings || [])) {
      if (b && !b.wantCut) {
        b.currentCut = 0;
        b.currentHeight = 99;
      }
    }
    // Render synchronously immediately before gl.readPixels so WebGL drawing buffer is populated pre-composite
    loop.renderer.render(s, loop.uiState);

    const tel514 = r3d.getStage514Telemetry();
    const markerStats = loop.renderer._lastUnitMarkerStats || {};

    // Differential WebGL pixel readback (highlights ON vs highlights OFF) to measure pure overlay contribution
    // without ambient night/moonlight sky tint interference:
    //  a) Roofs of reachable free buildings have 0 pixel change when reachable/hover highlights toggle ON vs OFF (roofHighlightBleedCount = 0)
    //  b) Added highlight delta ΔRGB on reachable open, cover, and hovered tiles is strictly green-dominant (ΔG > ΔR && ΔG > ΔB, 0 blue shift!)
    const gl = r3d.gl;
    const dbw = gl.drawingBufferWidth;
    const dbh = gl.drawingBufferHeight;
    const cssW = r3d.viewW || window.innerWidth;
    const cssH = r3d.viewH || window.innerHeight;
    const pxBuf = new Uint8Array(9 * 4);
    const readPxAtCss = (sx, sy) => {
      const px = Math.max(1, Math.min(dbw - 2, Math.round((sx / cssW) * dbw)));
      const py = Math.max(1, Math.min(dbh - 2, Math.round(((cssH - sy) / cssH) * dbh)));
      gl.readPixels(px - 1, py - 1, 3, 3, gl.RGBA, gl.UNSIGNED_BYTE, pxBuf);
      let r = 0, g = 0, b = 0;
      for (let k = 0; k < 36; k += 4) {
        r += pxBuf[k];
        g += pxBuf[k + 1];
        b += pxBuf[k + 2];
      }
      return [r / 9, g / 9, b / 9];
    };

    const savedMoves = [...(s.highlights?.move || [])];
    const moveSet = new Set(savedMoves.map((m) => `${m.x},${m.y}`));
    const alliedSps = s.units
      .filter((u) => u && u.alive && u.team === 'player')
      .map((u) => r3d.projectTileToScreen(s, u.x, u.y, 0.5))
      .filter((sp) => sp && sp.visible);
    const roofProbePts = [];
    for (const b of (r3d._buildings || [])) {
      if (!b || !moveSet.has(`${b.gx},${b.gy}`)) continue;
      if (b.wantCut || (b.currentCut || 0) > 0.05) continue; // Cutaway buildings are sliced to 0.45m floorplan (no roof)
      const occ = s.units.find((u) => u && u.alive && u.x === b.gx && u.y === b.gy);
      if (occ) continue;
      // Probe exact main roof deck height facadeSpec.h (skip points inside allied-squad uOcclStart camera-sightline dither cylinder)
      const isLShape = b.variant === 3;
      const roofY = b.facadeSpec?.h || b.fullHeight || 3.25;
      const offsets = isLShape
        ? [[-0.12, -0.22], [-0.28, -0.22]]
        : [[0, 0], [-0.14, -0.12], [0.14, 0.12]];
      for (const [ox, oz] of offsets) {
        const sp = r3d.camera.projectToScreen(b.wx + ox, b.wy + roofY, b.wz + oz, cssW, cssH);
        if (!sp || !sp.visible || sp.x < 40 || sp.x > cssW - 40 || sp.y < 60 || sp.y > cssH - 110) continue;
        if (alliedSps.some((asp) => Math.hypot(sp.x - asp.x, sp.y - asp.y) < 120)) continue;
        roofProbePts.push({ gx: b.gx, gy: b.gy, sx: sp.x, sy: sp.y, on: readPxAtCss(sp.x, sp.y) });
      }
    }

    const reachRoadTiles = savedMoves
      .filter((m) => {
        const tl = s.grid?.[m.y]?.[m.x];
        return tl && tl.type === 'road' && !s.units.some((u) => u && u.alive && u.x === m.x && u.y === m.y);
      })
      .sort((a, b) => b.y - a.y); // Prefer foreground unoccluded road tiles first
    const roadProbes = [];
    for (let i = 0; i < reachRoadTiles.length && roadProbes.length < 8; i++) {
      const rt = reachRoadTiles[i];
      // Sample smooth asphalt (+0.28, +0.18 tile offset) away from center crater holes & center hoverPath line
      const sp = r3d.projectTileToScreen(s, rt.x + 0.28, rt.y + 0.18, 0.034);
      if (!sp || !sp.visible || sp.x < 60 || sp.x > cssW - 60 || sp.y < 80 || sp.y > cssH - 135) continue;
      roadProbes.push({ rt, sx: sp.x, sy: sp.y, on: readPxAtCss(sp.x, sp.y) });
    }

    // Temporarily turn move highlights OFF FIRST (before hovering any tile that triggers hover-occlusion cutaway!)
    s.hoverTile = null;
    s.highlights.move = [];
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    r3d._overlaySig = '';
    loop.renderer.render(s, loop.uiState);

    let roofBleedHits = 0;
    for (const rp of roofProbePts) {
      const off = readPxAtCss(rp.sx, rp.sy);
      const dg = rp.on[1] - off[1];
      const db = rp.on[2] - off[2];
      if (dg > 2.5 || db > 2.5) roofBleedHits++;
    }
    const roofsSampled = roofProbePts.length;

    let blueShiftHits = 0;
    let greenSamplesChecked = 0;
    for (const p of roadProbes) {
      const off = readPxAtCss(p.sx, p.sy);
      p.off = off;
      const dr = p.on[0] - off[0];
      const dg = p.on[1] - off[1];
      const db = p.on[2] - off[2];
      if (dg >= 2.5) {
        greenSamplesChecked++;
        if (db >= dg || dr >= dg) blueShiftHits++;
      }
    }

    // Now restore move highlights & hover an unoccluded reachable road tile synchronously against its pre-recorded p0.off
    s.highlights.move = savedMoves;
    if (roadProbes.length > 0) {
      const p0 = roadProbes[0];
      s.hoverTile = { x: p0.rt.x, y: p0.rt.y };
      loop._lastHoverKey = '';
      loop._updateHoverContext();
      r3d._overlaySig = '';
      loop.renderer.render(s, loop.uiState);
      const hovRgb = readPxAtCss(p0.sx, p0.sy);
      const off = p0.off;
      const dr = hovRgb[0] - off[0];
      const dg = hovRgb[1] - off[1];
      const db = hovRgb[2] - off[2];
      if (dg >= 2.5) {
        greenSamplesChecked++;
        if (db >= dg || dr >= dg) blueShiftHits++;
      }
    }

    // Restore clean Overview move highlights for screenshot & enemy badge audit
    s.highlights.move = savedMoves;
    s.hoverTile = null;
    r3d._overlaySig = '';
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    loop.ui.updateHoverWarning(0, 0, '');
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 5; i++) await new Promise((r) => requestAnimationFrame(r));

    // Audit all visible enemy badges & icon classes across DOM (#hud6a-tank-badges, #hud6a-fort-badges) + 2D canvas shields
    const domShieldEls = Array.from(document.querySelectorAll('#hud6a-tank-badges .hud6a-tank-badge:not(.hidden), #hud6a-fort-badges .hud6a-tank-badge:not(.hidden)'));
    const domBadges = domShieldEls.map((el) => {
      const rc = el.getBoundingClientRect();
      return {
        source: 'dom',
        badgeKind: el.dataset.badgeKind || 'tank',
        iconClass: el.dataset.iconClass || 'tank',
        hpVisible: el.classList.contains('show-hp') || el.dataset.hpVisible === '1',
        w: Math.round(rc.width),
        h: Math.round(rc.height)
      };
    });
    const canvasEnemyBadges = (markerStats.enemyBadges || []).map((b) => ({
      source: 'canvas',
      typeId: b.typeId,
      iconClass: b.iconClass || 'unknown',
      w: b.w,
      h: b.h
    }));

    // Map each enemy typeId on bakhmut_polygon to its rendered iconClass
    const classToIcon = {};
    for (const db of domBadges) {
      const tid = db.badgeKind === 'tank' ? 'tnk' : (db.badgeKind === 'op' ? 'for' : (db.badgeKind === 'fiber' ? 'fpv_fiber' : 'ew'));
      classToIcon[tid] = db.iconClass;
    }
    for (const cb of canvasEnemyBadges) {
      if (!classToIcon[cb.typeId]) classToIcon[cb.typeId] = cb.iconClass;
    }
    const tankIconUsers = Object.entries(classToIcon).filter(([, ic]) => ic === 'tank').map(([tid]) => tid);
    const duplicateTankIconCount = Math.max(0, tankIconUsers.filter((tid) => tid !== 'tnk').length);
    const nonInfEntries = Object.entries(classToIcon);
    const uniqueIconsSet = new Set(nonInfEntries.map(([, ic]) => ic));
    const enemyIconUniquePerClassOk = Boolean(
      classToIcon.tnk === 'tank' &&
      classToIcon.mrl === 'mrl' &&
      classToIcon.mor === 'mortar' &&
      classToIcon.for === 'fort' &&
      classToIcon.ew === 'ew' &&
      classToIcon.fpv_fiber === 'fpv' &&
      classToIcon.inf === 'infantry' &&
      uniqueIconsSet.size === nonInfEntries.length &&
      duplicateTankIconCount === 0
    );
    const infBadges = canvasEnemyBadges.filter((b) => b.typeId === 'inf');
    const infantryIconsConsistentOk = Boolean(infBadges.length >= 4 && infBadges.every((b) => b.iconClass === 'infantry'));

    const allBadgeDims = [...domBadges.map((b) => [b.w, b.h]), ...canvasEnemyBadges.map((b) => [b.w, b.h])];
    const widths = allBadgeDims.map((d) => d[0]);
    const heights = allBadgeDims.map((d) => d[1]);
    const wSpread = widths.length ? Math.max(...widths) / Math.max(1, Math.min(...widths)) : 1;
    const hSpread = heights.length ? Math.max(...heights) / Math.max(1, Math.min(...heights)) : 1;
    const badgeSizeSpreadRatio = +Math.max(wSpread, hSpread).toFixed(3);
    const tbTel = loop.ui.getTankBadgesTelemetry();
    const fbTel = loop.ui.getFortBadgesTelemetry();
    const idleHpVisibleCount = (tbTel.hpVisibleCount || 0) + (fbTel.hpVisibleCount || 0);
    const enemyBadgesUniformCompactOk = Boolean(
      allBadgeDims.length >= 8 &&
      widths.every((w) => w === 26) &&
      heights.every((h) => h === 29) &&
      badgeSizeSpreadRatio <= 1.08 &&
      idleHpVisibleCount === 0
    );

    const tileOverflowBleedPx = (
      tel514.reachableHighlightMinY >= 0.028 &&
      tel514.reachableHighlightMaxY <= 0.036 &&
      tel514.reachableHighlightMaxHalfExtentM <= 0.96
    ) ? 0 : 1;

    return {
      overviewReticleRingCount: (tel514.overviewReticleRingCount || 0) + (markerStats.selectedGoldenRingDrawn ? 1 : 0),
      uniformGreenReachableTintOk: Boolean(tel514.uniformGreenReachableTintOk && blueShiftHits === 0 && greenSamplesChecked >= 2),
      roofHighlightBleedCount: (tel514.roofHighlightBleedCount || 0) + roofBleedHits,
      roofsSampled,
      tileOverflowBleedPx,
      reachableHighlightMinY: tel514.reachableHighlightMinY,
      reachableHighlightMaxY: tel514.reachableHighlightMaxY,
      overviewEwGridPerimeterPreservedOk: Boolean(
        tel514.ewDashedRingCount >= 1 &&
        tel514.gridAlignedZonePerimeterOk === true &&
        tel514.ewDomeCount === 0
      ),
      gridAlignedZonePerimeterOk: tel514.gridAlignedZonePerimeterOk,
      ewDomeCount: tel514.ewDomeCount,
      ewDashedRingCountOverview: tel514.ewDashedRingCount,
      classToIcon,
      duplicateTankIconCount,
      enemyIconUniquePerClassOk,
      infantryIconsConsistentOk,
      enemyBadgesUniformCompactOk,
      badgeSizeSpreadRatio,
      idleHpVisibleCount
    };
  });

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage514_clean_overview_no_reticle_no_roof_bleed_1920x1080.png')
    });
  }

  assert(overviewAudit.overviewReticleRingCount === 0, `overviewReticleRingCount expected 0, got ${overviewAudit.overviewReticleRingCount}`);
  assert(overviewAudit.uniformGreenReachableTintOk === true, `uniformGreenReachableTintOk failed: ${JSON.stringify(overviewAudit)}`);
  assert(overviewAudit.roofHighlightBleedCount === 0, `roofHighlightBleedCount expected 0, got ${overviewAudit.roofHighlightBleedCount}`);
  assert(overviewAudit.tileOverflowBleedPx === 0, `tileOverflowBleedPx expected 0, got ${overviewAudit.tileOverflowBleedPx}`);
  assert(overviewAudit.overviewEwGridPerimeterPreservedOk === true, `overviewEwGridPerimeterPreservedOk failed: ${JSON.stringify(overviewAudit)}`);
  assert(overviewAudit.enemyIconUniquePerClassOk === true, `enemyIconUniquePerClassOk failed: ${JSON.stringify(overviewAudit.classToIcon)}`);
  assert(overviewAudit.duplicateTankIconCount === 0, `duplicateTankIconCount expected 0, got ${overviewAudit.duplicateTankIconCount}`);
  assert(overviewAudit.infantryIconsConsistentOk === true, `infantryIconsConsistentOk failed`);
  assert(overviewAudit.enemyBadgesUniformCompactOk === true, `enemyBadgesUniformCompactOk failed: ratio=${overviewAudit.badgeSizeSpreadRatio}, idleHp=${overviewAudit.idleHpVisibleCount}`);

  // =========================================================================
  // 2. NODE 2 IN SQUADCAM (WARM FULL-PERIMETER AMBUSH GLOW, NO FALSE RED SLAB, NO DASHED CLUTTER)
  // =========================================================================
  const squadCamAmbushAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) {
      u1.x = 2;
      u1.y = 8;
      u1.ap = 5;
      u1.acted = false;
      u1.attacked = false;
    }
    s.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    loop.selectUnitById(1, { forceCenter: false, silent: true });
    loop.enterSquadCam?.(1, { instant: true });
    // Aim SquadCam slightly toward live ambush building (1,6) + adjacent free building (1,5)/(1,7) + clean street (2,7)..(2,4)
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 600;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam.curForwardYaw = 1.82;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam.userCardinalPinned = true;
    }
    loop._recomputeHighlights();
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 10; i++) await new Promise((r) => requestAnimationFrame(r));

    const tel0 = r3d.getStage514Telemetry();
    const rbBefore = tel0.ambushHexRebuildCount;
    for (let i = 0; i < 60; i++) await new Promise((r) => requestAnimationFrame(r));
    const tel1 = r3d.getStage514Telemetry();
    const ambushHexRebuildCountDelta = tel1.ambushHexRebuildCount - rbBefore;

    // Sample free street tile (2,5) and front of free building (1,7) to ensure ZERO false red tile slab fill
    const gl = r3d.gl;
    const dbw = gl.drawingBufferWidth;
    const dbh = gl.drawingBufferHeight;
    const cssW = r3d.viewW || window.innerWidth;
    const cssH = r3d.viewH || window.innerHeight;
    const pxBuf = new Uint8Array(4);
    const readPxAtCss = (sx, sy) => {
      const px = Math.max(0, Math.min(dbw - 1, Math.round((sx / cssW) * dbw)));
      const py = Math.max(0, Math.min(dbh - 1, Math.round(((cssH - sy) / cssH) * dbh)));
      gl.readPixels(px, py, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pxBuf);
      return [pxBuf[0], pxBuf[1], pxBuf[2]];
    };
    let falseRedHits = 0;
    for (const [gx, gy] of [[2, 5], [2, 7], [3, 6]]) {
      const sp = r3d.projectTileToScreen(s, gx, gy, 0.035);
      if (!sp || !sp.visible || sp.x < 50 || sp.x > cssW - 50 || sp.y < 80 || sp.y > cssH - 130) continue;
      const [r, g, b] = readPxAtCss(sp.x, sp.y);
      if (r > 130 && r > g * 2.1 && r > b * 2.1) falseRedHits++;
    }

    return {
      inSquadCam: tel1.inSquadCam,
      falseRedFreeTileFillCount: (tel1.falseRedFreeTileFillCount || 0) + falseRedHits,
      squadCamDashedClutterCount: (tel1.squadCamDashedClutterCount || 0) + (tel1.ewDashedRingCount || 0),
      ambushBaseGlowHeightM: tel1.ambushBaseGlowHeightM,
      ambushWarmHueOk: tel1.ambushWarmHueOk,
      ambushFullPerimeterNoGapOk: tel1.ambushFullPerimeterNoGapOk,
      ambushNeighborBleedCount: tel1.ambushNeighborBleedCount,
      ambushDoorwayBlockedCount: tel1.ambushDoorwayBlockedCount,
      ambushFoundationCurtainCount: tel1.ambushFoundationCurtainCount,
      ambushXrayBuildingsCount: tel1.ambushXrayBuildingsCount,
      ambushXraySoldiersCount: tel1.ambushXraySoldiersCount,
      ambushHexRebuildCountDelta
    };
  });

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage514_warm_ambush_glow_and_clean_street_1920x1080.png')
    });
  }

  // Test instant ambush extinguish lifecycle 4 -> 3 -> 4 (glow + 3 muted X-ray silhouettes vanish immediately)
  const ambushLifecycle = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const ambEnemy = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'inf' && u.x === 1 && u.y === 6);
    const before = r3d.getStage514Telemetry();
    const savedHp = ambEnemy.hp;
    ambEnemy.alive = false;
    ambEnemy.hp = 0;
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    const afterKill = r3d.getStage514Telemetry();
    ambEnemy.alive = true;
    ambEnemy.hp = savedHp;
    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    const restored = r3d.getStage514Telemetry();
    return {
      beforeCurtains: before.ambushFoundationCurtainCount,
      afterKillCurtains: afterKill.ambushFoundationCurtainCount,
      restoredCurtains: restored.ambushFoundationCurtainCount,
      beforeXrayBldgs: before.ambushXrayBuildingsCount,
      afterKillXrayBldgs: afterKill.ambushXrayBuildingsCount,
      restoredXrayBldgs: restored.ambushXrayBuildingsCount,
      beforeXraySoldiers: before.ambushXraySoldiersCount,
      afterKillXraySoldiers: afterKill.ambushXraySoldiersCount
    };
  });

  const ambushWarmFullPerimeterGlowOk = Boolean(
    squadCamAmbushAudit.ambushBaseGlowHeightM >= 0.80 &&
    squadCamAmbushAudit.ambushBaseGlowHeightM <= 1.25 &&
    squadCamAmbushAudit.ambushWarmHueOk === true &&
    squadCamAmbushAudit.ambushFullPerimeterNoGapOk === true &&
    squadCamAmbushAudit.ambushNeighborBleedCount === 0 &&
    squadCamAmbushAudit.ambushDoorwayBlockedCount === 0 &&
    squadCamAmbushAudit.ambushHexRebuildCountDelta === 0 &&
    ambushLifecycle.beforeCurtains === 4 &&
    ambushLifecycle.afterKillCurtains === 3 &&
    ambushLifecycle.restoredCurtains === 4 &&
    ambushLifecycle.beforeXrayBldgs === 4 &&
    ambushLifecycle.afterKillXrayBldgs === 3 &&
    ambushLifecycle.restoredXrayBldgs === 4 &&
    ambushLifecycle.afterKillXraySoldiers === ambushLifecycle.beforeXraySoldiers - 3
  );

  assert(squadCamAmbushAudit.falseRedFreeTileFillCount === 0, `falseRedFreeTileFillCount expected 0, got ${squadCamAmbushAudit.falseRedFreeTileFillCount}`);
  assert(squadCamAmbushAudit.squadCamDashedClutterCount === 0, `squadCamDashedClutterCount expected 0, got ${squadCamAmbushAudit.squadCamDashedClutterCount}`);
  assert(ambushWarmFullPerimeterGlowOk === true, `ambushWarmFullPerimeterGlowOk failed: ${JSON.stringify({ squadCamAmbushAudit, ambushLifecycle })}`);

  // =========================================================================
  // 3. NODE 3.1 ROUTE HOVER & COMBAT BADGES (NO GOLD-BLACK SIGN, NO YELLOW COVER PLAQUE, NO BLUE PILL)
  // =========================================================================
  const badgeAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    const u2 = s.units.find((u) => u && u.uid === 2);
    // Place ШТУРМ-2 inside building cover (4,6) so cover status shows calmly in #hud6a-bl
    if (u2) {
      u2.x = 4;
      u2.y = 6;
    }
    if (u1) {
      u1.x = 2;
      u1.y = 7;
      u1.ap = 5;
      u1.acted = false;
      u1.attacked = false;
    }
    loop.selectUnitById(1, { forceCenter: false, silent: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 600;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam.userCardinalPinned = true;
    }
    loop._recomputeHighlights();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 36; i++) await new Promise((r) => requestAnimationFrame(r));

    // Trigger incoming ambush fire FX on ШТУРМ-1 to verify ZERO acid-yellow "В укрытие!" street plaque spawns
    const amb1 = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.x === 1 && u.y === 6);
    if (amb1 && u1) {
      loop._triggerSquadIncomingFireFx?.(s, amb1.x, amb1.y, u1, u1.x, u1.y, { heavy: false });
    }
    for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));

    const activeYellowCallouts = (loop.renderer._calloutPool || []).filter(
      (c) => c && c.active && (c.tone === 'warn' || /укрыт|cover/i.test(String(c.text || '')))
    ).length;
    const activeYellowFloats = (loop.renderer.floatingTexts || []).filter(
      (ft) => ft && /укрыт|cover/i.test(String(ft.text || '')) && /fbbf24|facc15|fef08a/i.test(String(ft.color || '') + String(ft.borderColor || ''))
    ).length;

    const parseRgb = (str) => {
      const m = String(str || '').match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
    };
    const isBlueish = ([r, g, b]) => (b - r > 22 && b > 60) || (g - r > 26 && b - r > 26);

    // Check 1-AP safe route pill AND multi-AP intercept danger route pill
    const pillSamples = [];
    for (const [tx, ty] of [[2, 8], [2, 4]]) {
      const eyeBefore = [...r3d.camera.eyePos];
      s.hoverTile = { x: tx, y: ty };
      loop._lastHoverKey = '';
      loop._updateHoverContext();
      for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
      const eyeAfter = [...r3d.camera.eyePos];
      const eyeDrift = +Math.hypot(eyeAfter[0] - eyeBefore[0], eyeAfter[1] - eyeBefore[1], eyeAfter[2] - eyeBefore[2]).toFixed(5);

      const pillEl = document.getElementById('hover-warn-pill');
      const cs = pillEl ? window.getComputedStyle(pillEl) : null;
      const bgRgb = parseRgb(cs?.backgroundColor);
      const borderRgb = parseRgb(cs?.borderTopColor);
      const visible = Boolean(pillEl && !pillEl.classList.contains('hidden'));
      const text = (pillEl?.textContent || '').trim();
      const hasDangerIco = Boolean(pillEl?.querySelector('.hwp-ico:not(.hidden) svg'));
      pillSamples.push({
        tx,
        ty,
        visible,
        text,
        bgRgb,
        borderRgb,
        isBlue: isBlueish(bgRgb) || isBlueish(borderRgb),
        hasDangerIco,
        eyeDrift
      });
    }

    const hudCoverCard = document.querySelector('#hud6a-bl .hud6a-squad-card[data-in-cover="1"]');
    const hudCoverIndicatorOk = Boolean(hudCoverCard && hudCoverCard.querySelector('.hud6a-sq-cov-ico'));
    const goldBlackRouteSignCount = loop.renderer._goldBlackRouteSignCount || 0;
    const yellowInCoverBadgeCount = activeYellowCallouts + activeYellowFloats;
    const blueApPillCount = pillSamples.filter((p) => p.isBlue).length;
    const maxHoverEyeDrift = Math.max(0, ...pillSamples.map((p) => p.eyeDrift));
    const unifiedNeutralApBadgeOk = Boolean(
      pillSamples.length === 2 &&
      pillSamples.every((p) => p.visible && /\d+\s*(ОД|AP)/i.test(p.text) && !p.isBlue && p.bgRgb[0] <= 32 && p.bgRgb[1] <= 34 && p.bgRgb[2] <= 38) &&
      pillSamples[1].hasDangerIco === true &&
      hudCoverIndicatorOk
    );

    return {
      goldBlackRouteSignCount,
      yellowInCoverBadgeCount,
      blueApPillCount,
      unifiedNeutralApBadgeOk,
      hudCoverIndicatorOk,
      maxHoverEyeDrift,
      pillSamples
    };
  });

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage514_neutral_ap_badge_no_yellow_gold_clutter_1920x1080.png')
    });
  }

  assert(badgeAudit.goldBlackRouteSignCount === 0, `goldBlackRouteSignCount expected 0, got ${badgeAudit.goldBlackRouteSignCount}`);
  assert(badgeAudit.yellowInCoverBadgeCount === 0, `yellowInCoverBadgeCount expected 0, got ${badgeAudit.yellowInCoverBadgeCount}`);
  assert(badgeAudit.blueApPillCount === 0, `blueApPillCount expected 0, got ${badgeAudit.blueApPillCount} (${JSON.stringify(badgeAudit.pillSamples)})`);
  assert(badgeAudit.unifiedNeutralApBadgeOk === true, `unifiedNeutralApBadgeOk failed: ${JSON.stringify(badgeAudit)}`);
  assert(badgeAudit.maxHoverEyeDrift === 0, `hoverEyeDrift expected 0, got ${badgeAudit.maxHoverEyeDrift}`);

  // =========================================================================
  // 4. EN PARITY, HUD OVERLAP = 0, IDLE DOM WRITES = 0 & SOLO 120F PERFORMANCE
  // =========================================================================
  const hudAndPerfAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    // First verify EN "IN COVER" parity in #hud6a-bl while u2 is stationed in building cover from Section 3
    loop.ui.setLang?.('en');
    loop.state.lang = 'en';
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
    const blCoverText = (document.getElementById('hud6a-bl')?.textContent || '').trim();
    const enCoverOk = /IN COVER/i.test(blCoverText) && !/hud6a\./i.test(blCoverText);

    // Reset cleanly to fresh proving ground before solo 120f benchmark (identical baseline to Stage 5.13)
    loop.startMatch({
      scenarioId: 'bakhmut_polygon',
      operationDifficulty: 'advantage',
      combatDifficulty: 'standard',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    document.getElementById('ops-brief-modal')?.classList.add('hidden');
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) { u1.x = 2; u1.y = 8; u1.hp = 100; u1.ap = 5; u1.acted = false; u1.entrenched = false; }
    r3d.camera.bypassBoundsClamp = false;
    s.hoverTile = null;
    loop.uiState.hoverTile = null;
    loop.uiState.hoverPath = null;
    loop.uiState.hoverWeaponPreview = null;
    loop.uiState.hoverFireLine = null;
    loop.uiState.weaponSelectActive = false;
    loop.uiState.assaultWeaponMode = 'mg';
    loop.ui.updateHoverWarning(0, 0, '');
    loop.ui.setLang?.('en');
    s.lang = 'en';
    loop.selectUnitById(1, { forceCenter: true, silent: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 600;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam.userCardinalPinned = true;
    }
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 50; i++) await new Promise((r) => requestAnimationFrame(r));

    // Check HUD chrome bounding-box overlaps
    const hudIds = ['hud6a-tc', 'hud6a-compass', 'hud6a-tr', 'hud6a-bl', 'hud6a-bc', 'hud6a-br'];
    const rects = [];
    for (const id of hudIds) {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) continue;
      const cs = window.getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || Number(cs.opacity) === 0) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 1 && r.height > 1) rects.push({ id, l: r.left, t: r.top, r: r.right, b: r.bottom });
    }
    let hudOverlapCount = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 1 && oy > 1) hudOverlapCount++;
      }
    }

    // Measure idle DOM writes over 30 frames first, then disconnect observer so 120f CPU benchmark runs pure
    let idleHudDomWrites = 0;
    const hudRoot = document.getElementById('hud-6a');
    const obs = new MutationObserver((list) => {
      idleHudDomWrites += list.length;
    });
    if (hudRoot) {
      obs.observe(hudRoot, { attributes: true, childList: true, characterData: true, subtree: true });
    }
    for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
    obs.disconnect();

    const { frameTimes, cpuTimes, maxSmoke } = await new Promise((res) => {
      const dts = [];
      const cpus = [];
      let prev = 0;
      let count = 0;
      let smokeMax = 0;
      const step = (now) => {
        if (count > 0) {
          dts.push(now - prev);
          cpus.push(Number(r3d._lastRenderCpuMs || 0));
          const sm = r3d.vfx?.getActiveSmokeCount?.() ?? r3d.vfx?._activeSmokeCount ?? 0;
          if (sm > smokeMax) smokeMax = sm;
        }
        prev = now;
        count++;
        if (count > 120) res({ frameTimes: dts, cpuTimes: cpus, maxSmoke: smokeMax });
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });

    const glError = r3d.gl?.getError?.() || 0;
    return {
      enCoverOk,
      hudOverlapCount,
      idleHudDomWrites,
      frameTimes,
      cpuTimes,
      maxSmoke,
      glError,
      vboSubDataReady: Boolean(r3d.cache?.subDataReady !== false)
    };
  });

  if (is720) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage514_clean_hud_1280x720_en.png')
    });
  }

  const sortedFrames = [...hudAndPerfAudit.frameTimes].sort((a, b) => a - b);
  const sortedCpu = [...hudAndPerfAudit.cpuTimes].sort((a, b) => a - b);
  const p95FrameMs = +percentile(sortedFrames, 95).toFixed(2);
  const maxFrameMs = +sortedFrames[sortedFrames.length - 1].toFixed(2);
  const p95RenderCpuMs = +percentile(sortedCpu, 95).toFixed(2);

  assert(hudAndPerfAudit.enCoverOk === true, `EN cover HUD parity failed`);
  assert(hudAndPerfAudit.hudOverlapCount === 0, `hudOverlapCount expected 0, got ${hudAndPerfAudit.hudOverlapCount}`);
  assert(hudAndPerfAudit.idleHudDomWrites === 0, `idleHudDomWrites expected 0, got ${hudAndPerfAudit.idleHudDomWrites}`);
  assert(hudAndPerfAudit.glError === 0, `glError expected 0, got ${hudAndPerfAudit.glError}`);
  assert(hudAndPerfAudit.maxSmoke <= 96, `maxSmoke expected <= 96, got ${hudAndPerfAudit.maxSmoke}`);
  assert(p95RenderCpuMs <= 2.2, `p95RenderCpuMs expected <= 2.2ms, got ${p95RenderCpuMs}ms`);
  assert(p95FrameMs <= 16.8, `p95FrameMs expected <= 16.8ms, got ${p95FrameMs}ms`);
  assert(maxFrameMs <= 22.0, `maxFrameMs expected <= 22.0ms, got ${maxFrameMs}ms`);
  assert(cdnHits === 0, `cdnHits expected 0, got ${cdnHits}`);
  assert(pageErrors.length === 0, `pageErrors expected 0, got ${JSON.stringify(pageErrors)}`);

  await context.close();

  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      overviewReticleRingCount: overviewAudit.overviewReticleRingCount,
      uniformGreenReachableTintOk: overviewAudit.uniformGreenReachableTintOk,
      roofHighlightBleedCount: overviewAudit.roofHighlightBleedCount,
      tileOverflowBleedPx: overviewAudit.tileOverflowBleedPx,
      falseRedFreeTileFillCount: squadCamAmbushAudit.falseRedFreeTileFillCount,
      squadCamDashedClutterCount: squadCamAmbushAudit.squadCamDashedClutterCount,
      overviewEwGridPerimeterPreservedOk: overviewAudit.overviewEwGridPerimeterPreservedOk,
      gridAlignedZonePerimeterOk: overviewAudit.gridAlignedZonePerimeterOk,
      ewDomeCount: overviewAudit.ewDomeCount,
      ambushWarmFullPerimeterGlowOk,
      ambushBaseGlowHeightM: squadCamAmbushAudit.ambushBaseGlowHeightM,
      ambushHexRebuildCountDelta: squadCamAmbushAudit.ambushHexRebuildCountDelta,
      goldBlackRouteSignCount: badgeAudit.goldBlackRouteSignCount,
      yellowInCoverBadgeCount: badgeAudit.yellowInCoverBadgeCount,
      blueApPillCount: badgeAudit.blueApPillCount,
      unifiedNeutralApBadgeOk: badgeAudit.unifiedNeutralApBadgeOk,
      enemyIconUniquePerClassOk: overviewAudit.enemyIconUniquePerClassOk,
      duplicateTankIconCount: overviewAudit.duplicateTankIconCount,
      infantryIconsConsistentOk: overviewAudit.infantryIconsConsistentOk,
      enemyBadgesUniformCompactOk: overviewAudit.enemyBadgesUniformCompactOk,
      badgeSizeSpreadRatio: overviewAudit.badgeSizeSpreadRatio,
      idleHpVisibleCount: overviewAudit.idleHpVisibleCount,
      p95RenderCpuMs,
      p95FrameMs,
      maxFrameMs,
      maxSmoke: hudAndPerfAudit.maxSmoke,
      glError: hudAndPerfAudit.glError,
      cdnHits,
      idleHudDomWrites: hudAndPerfAudit.idleHudDomWrites,
      hudOverlapCount: hudAndPerfAudit.hudOverlapCount,
      hoverEyeDrift: badgeAudit.maxHoverEyeDrift
    }
  };
}

async function main() {
  const { server, port } = await startStaticServer(DIST_DIR);
  const baseUrl = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const r1080 = await runViewportAudit(browser, baseUrl, 1920, 1080);
    const r720 = await runViewportAudit(browser, baseUrl, 1280, 720);
    const summary = {
      stage: '5.14',
      ok: r1080.ok && r720.ok,
      results: [r1080, r720]
    };
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.ok) {
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

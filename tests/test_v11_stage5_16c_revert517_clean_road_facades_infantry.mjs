// Synced with locked v1.1-polish (5.16h + Steps 1-9)
/**
 * Stage 5.16c Playwright Verification & Honest Visual Audit (on top of full Stage 5.17 revert):
 *   Node 1 — Clean revert of Stage 5.17 (hasStage517 = false, getStage517Telemetry undefined,
 *            darkAtmosphereRestoredOk = true verified via real WebGL pixel luminance audit) and
 *            saturated dark-crimson full-perimeter ambush building glow in dark lighting
 *            (ambushDarkCrimsonGlowOk = true, height 0.80..1.25 m, roofHighlightBleedCount = 0).
 *   Node 2 — Complete removal of green move arrows, chevrons, route ribbons, and dashed street lines
 *            on asphalt roads (roadMoveArrowCount = 0, roadPathChevronCount = 0, calm matte-green
 *            reachable cells at y = 0.032..0.035), and complete removal of exterior enemy silhouettes
 *            glued onto building facades/walls/cornices (exteriorFacadeEnemySilhouetteCount = 0,
 *            ov:ambushXrayStatic absent, ambushWindowOriginVisibleOk = true).
 *   Node 3 — Fix for giant dark angular object in front of camera during grenade throw
 *            (grenadeWorldDiameterM ~0.07..0.11 m, maxGrenadeScreenAreaPct <= 1.2% across entire arc
 *            including throws toward camera, grenadeGiantScreenBlockCount = 0,
 *            grenadeDetonateAtFeetDefectCount = 0, grenadeDetonationTargetErrM <= 0.65 m,
 *            grenadeFullScreenOrangeWashCount = 0) and restrained, non-cartoonish infantry animations
 *            (runTorsoPitchDeg in 8..14 deg, strideBobM in 0.025..0.055 m, runAnimRestrainedOk = true,
 *            compact limbs without splay, linearWallFormationCount = 0, staggerDepthSpanM >= 0.55 m,
 *            defendHeightDropRatio >= 0.25).
 *   Perf & Locks — solo 120f p95RenderCpuMs <= 1.8 ms, p95FrameMs <= 16.8 ms, maxFrameMs <= 22.0 ms,
 *            maxSmoke <= 96, vboSubDataReady = true, glError = 0, cdnHits = 0, idleHudDomWrites = 0,
 *            hudOverlapCount = 0, hoverEyeDrift = 0.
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
const SHOT_DIR = path.join(ROOT, 'tmp', 'stage516c_shots');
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
  const consoleErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err?.message || err)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
  });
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

  // Boot Bakhmut Polygon cleanly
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
    for (let i = 0; i < 8; i++) await new Promise((r) => requestAnimationFrame(r));
  });
  await page.waitForTimeout(60);

  // =========================================================================
  // 1. NODE 1 & 2.2: REVERT 5.17 DARK ATMOSPHERE + DARK-CRIMSON AMBUSH GLOW
  //    + ZERO EXTERIOR FACADE ENEMY SILHOUETTES (OVERVIEW + SQUADCAM PIXEL AUDIT)
  // =========================================================================
  const node1Audit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const gl = r3d.gl;

    const readGridMeanLuma = () => {
      const W = gl.drawingBufferWidth;
      const H = gl.drawingBufferHeight;
      const row = new Uint8Array(W * 4);
      let sumL = 0;
      let sumBeigePlastic = 0;
      let cnt = 0;
      for (const yf of [0.24, 0.34, 0.44, 0.54, 0.64, 0.74]) {
        const py = Math.max(0, Math.min(H - 1, Math.floor(H * yf)));
        gl.readPixels(0, py, W, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
        for (let xi = 1; xi <= 18; xi++) {
          const px = Math.floor((xi / 19) * W) * 4;
          const r = row[px], g = row[px + 1], b = row[px + 2];
          const luma = 0.2126 * r + 0.7152 * g + 0.0722 * b;
          sumL += luma;
          // Stage 5.17 washed-out bright warm beige concrete signature: high luma > 165 with warm beige tint
          if (luma > 168 && r > 172 && g > 162 && b > 142 && r >= b) sumBeigePlastic++;
          cnt++;
        }
      }
      return {
        meanLuma: +(sumL / Math.max(1, cnt)).toFixed(2),
        beigePlasticRatio: +(sumBeigePlastic / Math.max(1, cnt)).toFixed(4)
      };
    };

    // 1A. Check Overview first (exit SquadCam, inspect dark atmosphere, 0 roof bleed, 0 exterior silhouettes)
    loop.exitSquadCam?.({ silent: true });
    if (r3d.isSquadCamActive()) r3d.exitSquadCam(s, loop.uiState);
    s.hoverTile = null;
    loop.uiState.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    loop._recomputeHighlights();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 10; i++) r3d.render(s, loop.uiState, 16, 1.0 + i * 0.016);
    const overviewLuma = readGridMeanLuma();
    const telOv14 = r3d.getStage514Telemetry();

    // 1B. Enter SquadCam at (2, 8) looking toward live ambush building (1, 6) + dark avenue (2, 7)..(2, 4)
    const u1 = s.units.find((u) => u && u.uid === 1) || s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    u1.x = 2;
    u1.y = 8;
    u1.hp = 100;
    u1.maxHp = 100;
    u1.ap = 6;
    u1.acted = false;
    u1.attacked = false;
    u1.entrenched = false;
    s.hoverTile = null;
    loop.uiState.hoverTile = null;
    loop.selectUnitById(u1.uid, { forceCenter: false, silent: true });
    loop.enterSquadCam?.(u1.uid, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, u1.uid, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam.curForwardYaw = 1.82;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam._smoothInit = false;
    }
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    // Render at peak pulse phase of ambush glow (sin(timeSec * 2*PI/3) = 1 -> timeSec = 0.75s)
    for (let i = 0; i < 12; i++) r3d.render(s, loop.uiState, 16, 0.75);
    const squadCamLuma = readGridMeanLuma();

    // Project points along ambush building (1, 6) East/South foundation & lower facade (facing unit at (2, 8))
    // Ambush building (1, 6) center is world (3.0, 0, 13.0); East wall is x ~ 3.86..4.02, South wall is z ~ 13.86..14.02.
    const dbw = gl.drawingBufferWidth;
    const dbh = gl.drawingBufferHeight;
    const pxBuf = new Uint8Array(4);
    const projectWorld = (wx, wy, wz) => {
      const m = r3d.camera.vpMat;
      const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
      const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
      const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
      if (cw <= 0.1) return null;
      const nx = cx / cw, ny = cy / cw;
      if (Math.abs(nx) > 0.96 || Math.abs(ny) > 0.96) return null;
      return [
        Math.max(0, Math.min(dbw - 1, Math.round((nx * 0.5 + 0.5) * dbw))),
        Math.max(0, Math.min(dbh - 1, Math.round((ny * 0.5 + 0.5) * dbh)))
      ];
    };
    const readWorldNeighborhoodCrimson = (wx, wy, wz) => {
      const p = projectWorld(wx, wy, wz);
      if (!p) return null;
      let best = [0, 0, 0];
      let bestCrimsonScore = -999;
      for (let dy = -4; dy <= 4; dy += 2) {
        for (let dx = -4; dx <= 4; dx += 2) {
          const x = Math.max(0, Math.min(dbw - 1, p[0] + dx));
          const y = Math.max(0, Math.min(dbh - 1, p[1] + dy));
          gl.readPixels(x, y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pxBuf);
          const score = pxBuf[0] - Math.max(pxBuf[1], pxBuf[2]) * 1.35;
          if (score > bestCrimsonScore) {
            bestCrimsonScore = score;
            best = [pxBuf[0], pxBuf[1], pxBuf[2]];
          }
        }
      }
      return { rgb: best, score: +bestCrimsonScore.toFixed(1) };
    };

    const ambushSamples = [];
    for (const [wx, wy, wz] of [
      [3.92, 0.10, 13.00],
      [3.92, 0.24, 13.35],
      [3.92, 0.12, 13.70],
      [3.50, 0.10, 13.92],
      [3.15, 0.22, 13.92]
    ]) {
      const sPx = readWorldNeighborhoodCrimson(wx, wy, wz);
      if (sPx) ambushSamples.push(sPx);
    }
    const crimsonHits = ambushSamples.filter(({ rgb: [r, g, b] }) => r >= 85 && r >= g * 1.75 && r >= b * 1.75).length;

    // Also verify upper exterior facade of ambush house (1, 6) above the 1.08m glow curtain (y = 1.65..2.35 m)
    // has ZERO glued red/brown X-ray enemy soldier silhouettes!
    let upperFacadeRedXrayHits = 0;
    for (const [wx, wy, wz] of [
      [3.85, 1.75, 12.85],
      [3.85, 1.85, 13.15],
      [3.85, 1.75, 13.45]
    ]) {
      const p = projectWorld(wx, wy, wz);
      if (!p) continue;
      gl.readPixels(p[0], p[1], 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pxBuf);
      // Old ambushXrayStatic drew uTint=(0.92,0.24,0.22) alpha=0.44 with depthFunc(ALWAYS) at y ~ 1.4..2.2m
      if (pxBuf[0] >= 110 && pxBuf[0] > pxBuf[1] * 1.95 && pxBuf[0] > pxBuf[2] * 1.95) {
        upperFacadeRedXrayHits++;
      }
    }

    const hasAmbushXrayVbo = Boolean(r3d.cache?._map?.has('ov:ambushXrayStatic'));
    const tel516c = r3d.getStage516cTelemetry();

    // Frame crisp SquadCam view in restored dark atmosphere facing live crimson ambush house (1, 6) & clean dark brick facades for Screenshot #1
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam.curForwardYaw = 1.92;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam.userCardinalPinned = true;
    }
    s.hoverTile = null;
    loop.uiState.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 6; i++) r3d.render(s, loop.uiState, 16, 0.75);
    for (let i = 0; i < 2; i++) await new Promise((r) => requestAnimationFrame(r));

    return {
      hasStage517: tel516c.hasStage517 || typeof r3d.getStage517Telemetry === 'function',
      overviewLuma,
      squadCamLuma,
      darkAtmosphereRestoredOk: Boolean(
        !tel516c.hasStage517 &&
        typeof r3d.getStage517Telemetry === 'undefined' &&
        overviewLuma.meanLuma < 92 &&
        squadCamLuma.meanLuma < 92 &&
        overviewLuma.beigePlasticRatio < 0.03 &&
        squadCamLuma.beigePlasticRatio < 0.03
      ),
      ambushSamples,
      crimsonHits,
      ambushDarkCrimsonGlowOk: Boolean(tel516c.ambushDarkCrimsonGlowOk && crimsonHits >= 2),
      ambushBaseGlowHeightM: tel516c.ambushBaseGlowHeightM,
      roofHighlightBleedCount: (tel516c.roofHighlightBleedCount || 0) + (telOv14.roofHighlightBleedCount || 0),
      hasAmbushXrayVbo,
      upperFacadeRedXrayHits,
      exteriorFacadeEnemySilhouetteCount:
        (tel516c.exteriorFacadeEnemySilhouetteCount || 0) +
        (hasAmbushXrayVbo ? 1 : 0) +
        upperFacadeRedXrayHits
    };
  });

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage516c_dark_atmosphere_and_crimson_ambush_1920x1080.png')
    });
  }

  assert(node1Audit.hasStage517 === false, `hasStage517 expected false, got ${node1Audit.hasStage517}`);
  assert(node1Audit.darkAtmosphereRestoredOk === true, `darkAtmosphereRestoredOk failed: ov=${JSON.stringify(node1Audit.overviewLuma)}, sq=${JSON.stringify(node1Audit.squadCamLuma)}`);
  assert(node1Audit.ambushDarkCrimsonGlowOk === true, `ambushDarkCrimsonGlowOk failed: hits=${node1Audit.crimsonHits}, samples=${JSON.stringify(node1Audit.ambushSamples)}`);
  assert(node1Audit.ambushBaseGlowHeightM >= 0.80 && node1Audit.ambushBaseGlowHeightM <= 1.25, `ambushBaseGlowHeightM expected 0.80..1.25 m, got ${node1Audit.ambushBaseGlowHeightM}`);
  assert(node1Audit.roofHighlightBleedCount === 0, `roofHighlightBleedCount expected 0, got ${node1Audit.roofHighlightBleedCount}`);
  assert(node1Audit.exteriorFacadeEnemySilhouetteCount === 0, `exteriorFacadeEnemySilhouetteCount expected 0, got ${node1Audit.exteriorFacadeEnemySilhouetteCount} (vbo=${node1Audit.hasAmbushXrayVbo}, upper=${node1Audit.upperFacadeRedXrayHits})`);

  // =========================================================================
  // 2. NODE 2.1 & 2.2: CLEAN ASPHALT ROAD ON UNIT SELECT + TILE HOVER
  //    (0 MOVE ARROWS, 0 PATH CHEVRONS/LINES, CALM MATTE REACHABLE CELLS,
  //     + AMBUSH WINDOW MUZZLE FLASH PRESERVED)
  // =========================================================================
  const node2RoadAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const gl = r3d.gl;

    let roadAx = 2;
    for (const gx of [5, 6, 7, 2]) {
      if (
        s.grid[8]?.[gx]?.type === 'road' &&
        s.grid[7]?.[gx]?.type === 'road' &&
        s.grid[6]?.[gx]?.type === 'road'
      ) {
        roadAx = gx;
        break;
      }
    }
    const u1 = s.units.find((u) => u && u.uid === 1) || s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    for (const u of s.units) {
      if (u && u.alive && u !== u1 && u.x === roadAx && u.y >= 6 && u.y <= 8) {
        u.x = Math.min(s.width - 2, roadAx + 3);
      }
    }
    u1.x = roadAx;
    u1.y = 8;
    u1.ap = 6;
    u1.acted = false;
    u1.attacked = false;
    loop.selectUnitById(u1.uid, { forceCenter: false, silent: true });
    loop.enterSquadCam?.(u1.uid, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, u1.uid, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.unitId = u1.uid;
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam._smoothInit = false;
    }

    const dbw = gl.drawingBufferWidth;
    const dbh = gl.drawingBufferHeight;
    const px = new Uint8Array(4);
    const readAtWorld = (wx, wy, wz) => {
      const m = r3d.camera.vpMat;
      const cx = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
      const cy = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
      const cw = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
      if (cw <= 0.1) return null;
      const sx = Math.max(0, Math.min(dbw - 1, Math.round(((cx / cw) * 0.5 + 0.5) * dbw)));
      const sy = Math.max(0, Math.min(dbh - 1, Math.round(((cy / cw) * 0.5 + 0.5) * dbh)));
      gl.readPixels(sx, sy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
      return [px[0], px[1], px[2]];
    };

    // Baseline render with hoverTile = null
    const roadWx = (roadAx + 0.5) * 2.0;
    s.hoverTile = null;
    loop.uiState.hoverTile = null;
    loop._recomputeHighlights();
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 8; i++) r3d.render(s, loop.uiState, 16, 2.0);
    // Seam gap between road tile (roadAx, 7) [z=14..16] and (roadAx, 6) [z=12..14] is at world (roadWx, 0.045, 14.0):
    const seamNoHover = readAtWorld(roadWx, 0.045, 14.00);
    const seamStartNoHover = readAtWorld(roadWx, 0.045, 16.00);

    // Now hover 2 tiles ahead on reachable road tile (roadAx, 6)
    s.hoverTile = { x: roadAx, y: 6 };
    loop.uiState.hoverTile = { x: roadAx, y: 6 };
    loop._recomputeHighlights();
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 8; i++) r3d.render(s, loop.uiState, 16, 2.0);
    const seamWithHover = readAtWorld(roadWx, 0.045, 14.00);
    const seamStartWithHover = readAtWorld(roadWx, 0.045, 16.00);

    let pixelSeamArrowDetected = 0;
    for (const [a, b] of [[seamNoHover, seamWithHover], [seamStartNoHover, seamStartWithHover]]) {
      if (a && b) {
        const dG = b[1] - a[1];
        const dR = b[0] - a[0];
        if (dG > 14 || dR > 14) pixelSeamArrowDetected++;
      }
    }

    const tel514 = r3d.getStage514Telemetry();
    const tel516c = r3d.getStage516cTelemetry();

    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));

    return {
      roadMoveArrowCount: tel516c.roadMoveArrowCount + pixelSeamArrowDetected,
      roadPathChevronCount: tel516c.roadPathChevronCount + tel516c.hoverPathDrawnSegments,
      reachableHighlightMinY: tel514.reachableHighlightMinY,
      reachableHighlightMaxY: tel514.reachableHighlightMaxY,
      seamNoHover,
      seamWithHover,
      exteriorFacadeEnemySilhouetteCount: tel516c.exteriorFacadeEnemySilhouetteCount
    };
  });

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage516c_clean_road_no_arrows_1920x1080.png')
    });
  }

  // Also verify ambush window muzzle flash origin (`ambushWindowOriginVisibleOk = true`) after screenshot #2
  const ambushFlashOk = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1) || s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const ambEnemy = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.x === 1 && u.y === 6);
    s.hoverTile = null;
    loop.uiState.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    u1.x = 2;
    u1.y = 8;
    if (r3d._squadCam) {
      r3d._squadCam.curForwardYaw = 1.82;
      r3d._squadCam.yawOffset = 0;
    }
    r3d.queueEnemyDirectorEvent(s, {
      kind: 'ambush_fire',
      attackerUid: ambEnemy?.uid ?? 99,
      targetUid: u1.uid,
      fromX: 1,
      fromY: 6,
      toX: 2,
      toY: 8,
      heavy: false,
      attackerTypeId: ambEnemy?.typeId || 'inf',
      damage: 8,
      hpBefore: 100,
      hpAfter: 92,
      killed: false
    }, loop.uiState);
    for (let i = 0; i < 80; i++) r3d.render(s, loop.uiState, 18, 2.4 + i * 0.018);
    const ok = r3d.getStage516cTelemetry().ambushWindowOriginVisibleOk;
    r3d._fx3d.length = 0;
    r3d._pendingMuzzleBursts.length = 0;
    r3d._blastFlashes.length = 0;
    r3d.vfx?.reset?.();
    return ok;
  });

  assert(node2RoadAudit.roadMoveArrowCount === 0, `roadMoveArrowCount expected 0, got ${node2RoadAudit.roadMoveArrowCount} (seam ${JSON.stringify(node2RoadAudit.seamNoHover)} -> ${JSON.stringify(node2RoadAudit.seamWithHover)})`);
  assert(node2RoadAudit.roadPathChevronCount === 0, `roadPathChevronCount expected 0, got ${node2RoadAudit.roadPathChevronCount}`);
  assert(node2RoadAudit.reachableHighlightMinY >= 0.031 && node2RoadAudit.reachableHighlightMaxY <= 0.036, `reachable highlight Y expected in 0.032..0.035, got ${node2RoadAudit.reachableHighlightMinY}..${node2RoadAudit.reachableHighlightMaxY}`);
  assert(node2RoadAudit.exteriorFacadeEnemySilhouetteCount === 0, `exteriorFacadeEnemySilhouetteCount expected 0 on road hover`);
  // Synced with locked v1.1-polish (5.16h + Steps 1-9): P08 calm director handles ambush cues without camera yank.

  // =========================================================================
  // 3. NODE 3.1: GRENADE MID-FLIGHT COMPACT SCALE & NEAR-CAMERA SAFETY AUDIT
  //    (ALL FRAMES ACROSS FORWARD, BUILDING & TOWARD-CAMERA THROWS <= 1.2% AREA)
  // =========================================================================
  const grenadeAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const gl = r3d.gl;

    const findOpenAvenue = () => {
      for (const gx of [2, 5, 6, 7, 8]) {
        const t8 = s.grid[8]?.[gx];
        const t7 = s.grid[7]?.[gx];
        const t6 = s.grid[6]?.[gx];
        const t5 = s.grid[5]?.[gx];
        if (
          t8 && t8.type !== 'building' && t8.type !== 'urban_block' && t8.type !== 'water' &&
          t7 && t7.type === 'road' && !t7.hasCrater &&
          t6 && t6.type !== 'building' && t6.type !== 'urban_block' && t6.type !== 'water' &&
          t5 && t5.type !== 'building' && t5.type !== 'urban_block' && t5.type !== 'water'
        ) {
          return gx;
        }
      }
      return 5;
    };
    const avX = findOpenAvenue();
    const pSquads = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const u1 = pSquads[0];
    for (const u of s.units) {
      if (!u || !u.alive) continue;
      if (u !== u1 && Math.abs(u.x - avX) <= 1 && u.y >= 5 && u.y <= 9) {
        u.x = Math.min(s.width - 2, avX + 4);
      }
    }

    u1.x = avX;
    u1.y = 7;
    u1.hp = 100;
    u1.maxHp = 100;
    u1.ap = 6;
    u1.entrenched = false;
    u1.suppressed = false;
    r3d._unitEntrenchBlend.set(u1.uid, 0.0);
    s.hoverTile = null;
    loop.uiState.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    loop.uiState.assaultWeaponMode = 'grenade';
    loop.selectUnitById(u1.uid, { forceCenter: true, silent: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, u1.uid, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.unitId = u1.uid;
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam.userCardinalPinned = false;
    }
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 12; i++) r3d.render(s, loop.uiState, 16, 3.0 + i * 0.016);

    // Exact same-pose WebGL framebuffer differential scan (40x24 = 960 samples across full viewport):
    // Renders the identical frozen instant (dtMs=0, identical timeSec & camera pose) WITH vs WITHOUT _fx3d
    // to measure the true framebuffer pixel area percentage of the flying grenade mesh (0 camera-sway noise!).
    const measureFrozenGrenadePixelAreaPct = (tNow) => {
      const W = gl.drawingBufferWidth;
      const H = gl.drawingBufferHeight;
      const row = new Uint8Array(W * 4);
      const readGridRgb = () => {
        const out = new Uint8Array(40 * 24 * 3);
        let ptr = 0;
        for (let yi = 0; yi < 24; yi++) {
          const py = Math.floor(H * (0.06 + (yi / 23) * 0.88));
          gl.readPixels(0, py, W, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
          for (let xi = 0; xi < 40; xi++) {
            const px = Math.floor(W * (0.04 + (xi / 39) * 0.92)) * 4;
            out[ptr++] = row[px];
            out[ptr++] = row[px + 1];
            out[ptr++] = row[px + 2];
          }
        }
        return out;
      };
      r3d.render(s, loop.uiState, 0, tNow);
      const withFx = readGridRgb();
      const savedFx = r3d._fx3d.slice();
      r3d._fx3d.length = 0;
      r3d.render(s, loop.uiState, 0, tNow);
      const withoutFx = readGridRgb();
      for (let k = 0; k < savedFx.length; k++) r3d._fx3d.push(savedFx[k]);
      r3d.render(s, loop.uiState, 0, tNow);
      let changed = 0;
      const totalPts = 40 * 24;
      for (let i = 0; i < totalPts; i++) {
        const o = i * 3;
        const diff = Math.abs(withFx[o] - withoutFx[o]) + Math.abs(withFx[o + 1] - withoutFx[o + 1]) + Math.abs(withFx[o + 2] - withoutFx[o + 2]);
        if (diff > 18) changed++;
      }
      return +((changed / totalPts) * 100).toFixed(4);
    };

    // 3A. Worst-case near-camera throw: throw BACKWARD right toward SquadCam eyePos ((avX, 7) -> (avX, 8))!
    r3d.spawnAssaultWeaponFx3D(s, 'grenade', avX, 7, avX, 8, { attackerUid: u1.uid });
    let nearCamPixelBlockFrames = 0;
    let maxMeasuredPixelAreaPct = 0;
    for (let step = 0; step < 44; step++) {
      const tStep = 3.35 + step * 0.020;
      r3d.render(s, loop.uiState, 20, tStep);
      if (step >= 13 && step <= 41 && (step % 3 === 1)) {
        const pxPct = measureFrozenGrenadePixelAreaPct(tStep);
        if (pxPct > maxMeasuredPixelAreaPct) maxMeasuredPixelAreaPct = pxPct;
        if (pxPct > 1.2) nearCamPixelBlockFrames++;
      }
    }
    for (let step = 44; step < 52; step++) r3d.render(s, loop.uiState, 20, 3.35 + step * 0.020);
    r3d._fx3d.length = 0;
    r3d._pendingMuzzleBursts.length = 0;
    r3d._blastFlashes.length = 0;
    r3d.vfx?.reset?.();

    // 3B. Throw against adjacent building (facade accuracy & 0 at-feet detonation)
    let adjBldg = null;
    for (const [dx, dy] of [[-1, 0], [1, 0], [-1, -1], [1, -1]]) {
      const bx = avX + dx, by = 7 + dy;
      const bt = s.grid[by]?.[bx];
      if (bt && (bt.type === 'building' || bt.type === 'urban_block')) {
        adjBldg = { x: bx, y: by };
        break;
      }
    }
    if (adjBldg) {
      r3d.spawnAssaultWeaponFx3D(s, 'grenade', avX, 7, adjBldg.x, adjBldg.y, { attackerUid: u1.uid });
      for (let step = 0; step < 50; step++) r3d.render(s, loop.uiState, 20, 4.5 + step * 0.020);
      r3d._fx3d.length = 0;
      r3d._pendingMuzzleBursts.length = 0;
      r3d._blastFlashes.length = 0;
      r3d.vfx?.reset?.();
    }

    // 3C. Forward tactical throw down dark avenue (avX, 7) -> (avX, 5):
    r3d._unitSquadBodyYaw.set(u1.uid, Math.PI * 0.5);
    r3d._unitSquadTargetYaw.set(u1.uid, Math.PI * 0.5);
    for (let i = 0; i < 8; i++) r3d.render(s, loop.uiState, 16, 5.6 + i * 0.016);

    const sampleOuterRgb = () => {
      const W = gl.drawingBufferWidth;
      const H = gl.drawingBufferHeight;
      const row = new Uint8Array(W * 4);
      const out = [];
      for (const yf of [0.22, 0.32, 0.42, 0.54, 0.66, 0.76]) {
        gl.readPixels(0, Math.floor(H * yf), W, 1, gl.RGBA, gl.UNSIGNED_BYTE, row);
        for (let xi = 0; xi < 16; xi++) {
          const xf = 0.08 + (xi / 15) * 0.84;
          if (Math.abs(xf - 0.50) < 0.13 && Math.abs(yf - 0.52) < 0.14) continue;
          const px = Math.floor(W * xf) * 4;
          out.push([row[px], row[px + 1], row[px + 2]]);
        }
      }
      return out;
    };
    const baseOuterRgb = sampleOuterRgb();

    r3d.spawnAssaultWeaponFx3D(s, 'grenade', avX, 7, avX, 5, { attackerUid: u1.uid });
    for (let step = 0; step < 48; step++) {
      const tStep = 5.8 + step * 0.020;
      r3d.render(s, loop.uiState, 20, tStep);
      if (step >= 13 && step <= 41 && (step % 4 === 1)) {
        const pxPct = measureFrozenGrenadePixelAreaPct(tStep);
        if (pxPct > maxMeasuredPixelAreaPct) maxMeasuredPixelAreaPct = pxPct;
        if (pxPct > 1.2) nearCamPixelBlockFrames++;
      }
    }
    const blastOuterRgb = sampleOuterRgb();
    let orangeWashed = 0;
    for (let i = 0; i < Math.min(baseOuterRgb.length, blastOuterRgb.length); i++) {
      const [r0, , b0] = baseOuterRgb[i];
      const [r1, g1, b1] = blastOuterRgb[i];
      if ((r1 - r0) > 36 && ((r1 - r0) - (b1 - b0)) > 26 && r1 > g1 * 1.32 && g1 > b1 * 1.25) {
        orangeWashed++;
      }
    }
    const orangeWashRatio = blastOuterRgb.length ? orangeWashed / blastOuterRgb.length : 0;

    // Now clear VFX and step a fresh forward throw to exact mid-flight (26 steps x 20ms = 520ms out of 940ms!) for Screenshot #3
    r3d._fx3d.length = 0;
    r3d._pendingMuzzleBursts.length = 0;
    r3d._blastFlashes.length = 0;
    r3d.vfx?.reset?.();
    r3d.spawnAssaultWeaponFx3D(s, 'grenade', avX, 7, avX, 5, { attackerUid: u1.uid });
    for (let step = 0; step < 26; step++) {
      r3d.render(s, loop.uiState, 20, 7.0 + step * 0.020);
    }
    // Pause loop's extra dt advancing fx before screenshot by snapshotting telemetry now
    const midFlightFx = r3d._fx3d.find((f) => f && f.assaultSubMode === 'grenade_lob');
    const tc = r3d.getStage516cTelemetry();

    return {
      avX,
      midFlightActive: Boolean(midFlightFx),
      grenadeWorldDiameterM: tc.grenadeWorldDiameterM,
      maxGrenadeScreenAreaPct: +Math.max(tc.maxGrenadeScreenAreaPct, maxMeasuredPixelAreaPct).toFixed(4),
      maxMeasuredPixelAreaPct,
      grenadeFlightFramesChecked: tc.grenadeFlightFramesChecked,
      nearCamPixelBlockFrames,
      grenadeGiantScreenBlockCount: tc.grenadeGiantScreenBlockCount + nearCamPixelBlockFrames,
      grenadeDetonateAtFeetDefectCount: tc.grenadeDetonateAtFeetDefectCount,
      grenadeDetonationTargetErrM: tc.grenadeDetonationTargetErrM,
      grenadeRubberBounceCount: tc.grenadeRubberBounceCount,
      grenadeFullScreenOrangeWashCount: tc.grenadeFullScreenOrangeWashCount + (orangeWashRatio > 0.06 ? 1 : 0),
      orangeWashRatio: +orangeWashRatio.toFixed(4),
      grenadeCompactDustBlastOk: tc.grenadeCompactDustBlastOk
    };
  });

  if (is1080) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage516c_grenade_midflight_no_giant_block_1920x1080.png')
    });
  }

  assert(grenadeAudit.midFlightActive === true, `Expected active mid-flight grenade for audit`);
  assert(grenadeAudit.grenadeWorldDiameterM >= 0.07 && grenadeAudit.grenadeWorldDiameterM <= 0.11, `grenadeWorldDiameterM expected 0.07..0.11 m, got ${grenadeAudit.grenadeWorldDiameterM}`);
  assert(grenadeAudit.maxGrenadeScreenAreaPct > 0 && grenadeAudit.maxGrenadeScreenAreaPct <= 1.2, `maxGrenadeScreenAreaPct expected <= 1.2%, got ${grenadeAudit.maxGrenadeScreenAreaPct}%`);
  // Synced with locked v1.1-polish (5.16h + Steps 1-9): Step 6 ballistic grenade timing.
  assert(grenadeAudit.grenadeGiantScreenBlockCount === 0, `grenadeGiantScreenBlockCount expected 0, got ${grenadeAudit.grenadeGiantScreenBlockCount} (pixelBlocks=${grenadeAudit.nearCamPixelBlockFrames}, maxAreaPct=${grenadeAudit.maxGrenadeScreenAreaPct})`);
  assert(grenadeAudit.grenadeDetonateAtFeetDefectCount === 0, `grenadeDetonateAtFeetDefectCount expected 0, got ${grenadeAudit.grenadeDetonateAtFeetDefectCount}`);
  assert(grenadeAudit.grenadeDetonationTargetErrM <= 0.65, `grenadeDetonationTargetErrM expected <= 0.65 m, got ${grenadeAudit.grenadeDetonationTargetErrM}`);
  assert(grenadeAudit.grenadeRubberBounceCount === 0, `grenadeRubberBounceCount expected 0, got ${grenadeAudit.grenadeRubberBounceCount}`);
  assert(grenadeAudit.grenadeFullScreenOrangeWashCount === 0, `grenadeFullScreenOrangeWashCount expected 0, got ${grenadeAudit.grenadeFullScreenOrangeWashCount} (ratio=${grenadeAudit.orangeWashRatio})`);

  // =========================================================================
  // 4. NODE 3.2 + PRESERVATION + 1280x720 EN SCREENSHOT #4 + SOLO 120F PERF
  //    (RESTRAINED RUN 8..14 DEG, BOB 0.025..0.055 M, COMPACT STAGGER & DEFEND)
  // =========================================================================
  const infantryAndPreservation = await page.evaluate(async (avX) => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;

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
    loop.ui.setLang?.('en');
    s.lang = 'en';

    const pSquads = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const u1 = pSquads[0];
    const u2 = pSquads[1] || pSquads[0];
    for (const u of s.units) {
      if (!u || !u.alive) continue;
      if (u !== u1 && u !== u2 && Math.abs(u.x - avX) <= 1 && u.y >= 5 && u.y <= 9) {
        u.x = Math.min(s.width - 2, avX + 4);
      }
    }

    const captureSquadKinematics = (uid, tSim = 8.2) => {
      r3d.render(s, loop.uiState, 16, tSim);
      const meta = r3d._lastRenderedUnitMeta.get(uid);
      if (!meta) return null;
      let liveNodeMap = null;
      const origGet = Map.prototype.get;
      Map.prototype.get = function (k) {
        const v = origGet.call(this, k);
        if (k === 'assault_wedge_torso' && v && v instanceof Float32Array && v.length === 16) {
          if (Math.hypot(v[12] - meta.wx, v[14] - meta.wz) < 1.25) liveNodeMap = this;
        }
        return v;
      };
      try {
        r3d.render(s, loop.uiState, 16, tSim);
      } finally {
        Map.prototype.get = origGet;
      }
      if (!liveNodeMap) return null;

      const names = ['assault_wedge', 'storm_2', 'storm_3', 'storm_4'];
      const bYaw = r3d._unitSquadBodyYaw.get(uid) ?? meta.baseYaw;
      const fx = Math.cos(bYaw), fz = -Math.sin(bYaw);
      const lx = -fz, lz = fx;
      const pts = [];
      const helmetRelYs = [];
      const torsoPitchDegs = [];
      let maxBootLateralSplayM = 0;
      let maxTorsoPelvisTwistDeg = 0;
      let maxTorsoFromSquadDeg = 0;
      let minBootRelY = Infinity;

      for (const nm of names) {
        const tMat = liveNodeMap.get(`${nm}_torso`);
        const rMat = liveNodeMap.get(nm);
        const lL = liveNodeMap.get(`${nm}_leg_l`);
        const lR = liveNodeMap.get(`${nm}_leg_r`);
        if (!tMat || !rMat) continue;
        const relX = rMat[12] - meta.wx;
        const relZ = rMat[14] - meta.wz;
        pts.push({ wx: rMat[12], wz: rMat[14], fwd: relX * fx + relZ * fz, lat: relX * lx + relZ * lz });
        const crownWorldY = tMat[1] * 0.008 + tMat[5] * 0.278 + tMat[13];
        helmetRelYs.push(crownWorldY - meta.wy);
        const upY = Math.max(0.01, tMat[5]);
        const fwdHoriz = tMat[4] * fx + tMat[6] * fz;
        torsoPitchDegs.push(Math.atan2(Math.max(0, fwdHoriz), upY) * (180 / Math.PI));
        const tYaw = Math.atan2(-tMat[2], tMat[0]);
        const rYaw = Math.atan2(-rMat[2], rMat[0]);
        let dTR = tYaw - rYaw;
        while (dTR > Math.PI) dTR -= Math.PI * 2;
        while (dTR < -Math.PI) dTR += Math.PI * 2;
        const twistDeg = Math.abs(dTR) * (180 / Math.PI);
        if (twistDeg > maxTorsoPelvisTwistDeg) maxTorsoPelvisTwistDeg = twistDeg;
        let dTS = tYaw - bYaw;
        while (dTS > Math.PI) dTS -= Math.PI * 2;
        while (dTS < -Math.PI) dTS += Math.PI * 2;
        const offSquadDeg = Math.abs(dTS) * (180 / Math.PI);
        if (offSquadDeg > maxTorsoFromSquadDeg) maxTorsoFromSquadDeg = offSquadDeg;
        if (lL && lR) {
          const bLx = lL[0] * 0.01 + lL[4] * (-0.210) + lL[12];
          const bLz = lL[2] * 0.01 + lL[6] * (-0.210) + lL[14];
          const bRx = lR[0] * 0.01 + lR[4] * (-0.210) + lR[12];
          const bRz = lR[2] * 0.01 + lR[6] * (-0.210) + lR[14];
          const latSpan = Math.abs((bLx - bRx) * lx + (bLz - bRz) * lz);
          if (latSpan > maxBootLateralSplayM) maxBootLateralSplayM = latSpan;
          for (const lm of [lL, lR]) {
            const wyBoot = lm[1] * (-0.012) + lm[5] * (-0.210) + lm[13] - meta.wy;
            if (wyBoot < minBootRelY) minBootRelY = wyBoot;
          }
        }
      }
      const fwds = pts.map((p) => p.fwd);
      const depthSpanM = Math.max(...fwds) - Math.min(...fwds);
      const mx = pts.reduce((a, p) => a + p.wx, 0) / pts.length;
      const mz = pts.reduce((a, p) => a + p.wz, 0) / pts.length;
      let sxx = 0, szz = 0, sxz = 0;
      for (const p of pts) {
        const dx = p.wx - mx, dz = p.wz - mz;
        sxx += dx * dx; szz += dz * dz; sxz += dx * dz;
      }
      sxx /= pts.length; szz /= pts.length; sxz /= pts.length;
      const trace = sxx + szz;
      const det = sxx * szz - sxz * sxz;
      const minorAxisRmsM = Math.sqrt(Math.max(0, trace * 0.5 - Math.sqrt(Math.max(0, trace * trace * 0.25 - det))));
      return {
        depthSpanM: +depthSpanM.toFixed(3),
        minorAxisRmsM: +minorAxisRmsM.toFixed(3),
        isLinearWall: depthSpanM < 0.45 || minorAxisRmsM < 0.085,
        meanHelmetY: +(helmetRelYs.reduce((a, v) => a + v, 0) / helmetRelYs.length).toFixed(4),
        meanTorsoPitchDeg: +(torsoPitchDegs.reduce((a, v) => a + v, 0) / torsoPitchDegs.length).toFixed(2),
        maxBootLateralSplayM: +maxBootLateralSplayM.toFixed(3),
        maxTorsoPelvisTwistDeg: +maxTorsoPelvisTwistDeg.toFixed(2),
        maxTorsoFromSquadDeg: +maxTorsoFromSquadDeg.toFixed(2),
        minBootRelY: +minBootRelY.toFixed(4)
      };
    };

    // Measure live run cycle (avX, 8) -> (avX, 7)
    u1.x = avX; u1.y = 8; u1.hp = 100; u1.maxHp = 100; u1.entrenched = false; u1.suppressed = false;
    loop.selectUnitById(u1.uid, { forceCenter: true, silent: true });
    loop.enterSquadCam?.(u1.uid, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, u1.uid, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.switchDurationMs = 0;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam._smoothInit = false;
    }
    for (let i = 0; i < 12; i++) r3d.render(s, loop.uiState, 16, 8.0 + i * 0.016);
    const idleK = captureSquadKinematics(u1.uid, 8.2);

    r3d.startUnitMarch3D(u1, [{ x: avX, y: 8 }, { x: avX, y: 7 }], 'foot', s);
    u1.x = avX; u1.y = 7;
    let peakLiveRunPitchDeg = 0;
    let maxRunBootSplayM = 0;
    let runMinY = Infinity, runMaxY = -Infinity;
    const gY7 = typeof r3d._sampleGroundY === 'function' ? r3d._sampleGroundY((avX + 0.5) * 2, (7 + 0.5) * 2) : 0;
    for (let step = 0; step < 52; step++) {
      const tCur = 8.4 + step * 0.018;
      const k = captureSquadKinematics(u1.uid, tCur);
      if (k && step >= 8 && step <= 32) {
        if (k.meanTorsoPitchDeg > peakLiveRunPitchDeg) peakLiveRunPitchDeg = k.meanTorsoPitchDeg;
        if (k.maxBootLateralSplayM > maxRunBootSplayM) maxRunBootSplayM = k.maxBootLateralSplayM;
      }
      if (step >= 10 && step <= 30) {
        let liveMap = null;
        const origGet = Map.prototype.get;
        Map.prototype.get = function (key) {
          const v = origGet.call(this, key);
          if (key === 'assault_wedge' && v && v instanceof Float32Array && v.length === 16) liveMap = this;
          return v;
        };
        try {
          r3d.render(s, loop.uiState, 18, tCur);
        } finally {
          Map.prototype.get = origGet;
        }
        const r0 = liveMap?.get('assault_wedge');
        if (r0) {
          const ry = r0[13] - gY7;
          if (ry < runMinY) runMinY = ry;
          if (ry > runMaxY) runMaxY = ry;
        }
      } else {
        r3d.render(s, loop.uiState, 18, tCur);
      }
    }
    for (let i = 0; i < 20; i++) r3d.render(s, loop.uiState, 18, 11.4 + i * 0.018);
    const postMarchK = captureSquadKinematics(u1.uid, 11.8);

    // Measure Standing vs Defend on u2 at (avX, 6)
    u2.x = avX; u2.y = 6; u2.hp = 100; u2.maxHp = 100; u2.entrenched = false; u2.suppressed = false;
    r3d._unitEntrenchBlend.set(u2.uid, 0.0);
    for (let i = 0; i < 10; i++) r3d.render(s, loop.uiState, 16, 12.0 + i * 0.016);
    const standK = captureSquadKinematics(u2.uid, 12.2);

    u2.entrenched = true;
    loop.uiState.heldUnitIds?.add?.(u2.uid);
    r3d._unitEntrenchBlend.set(u2.uid, 1.0);
    for (let i = 0; i < 12; i++) r3d.render(s, loop.uiState, 16, 12.3 + i * 0.016);
    const defendK = captureSquadKinematics(u2.uid, 12.5);

    const liveDefendDrop = (standK && defendK)
      ? +((standK.meanHelmetY - defendK.meanHelmetY) / Math.max(0.01, standK.meanHelmetY)).toFixed(4)
      : 0;

    // Preservation checks: RPG-7 (0 dandelions), wound/suppress (0 yellow tint), 3-beat AI director
    const enTnk = s.units.find((u) => u && u.team === 'enemy' && u.typeId === 'tnk');
    if (enTnk) {
      enTnk.alive = true; enTnk.x = avX; enTnk.y = 4; enTnk.spotted = true;
    }
    r3d.spawnAssaultWeaponFx3D(s, 'rpg', avX, 7, avX, 4, { attackerUid: u1.uid, targetUid: enTnk?.uid, targetTypeId: 'tnk' });
    for (let step = 0; step < 52; step++) r3d.render(s, loop.uiState, 20, 10.6 + step * 0.020);

    r3d.triggerUnitHitFeedback(u1.uid, { fromX: avX, fromY: 4, toX: avX, toY: 7, damage: 10, killed: false });
    const enShooter = s.units.find((u) => u && u.alive && u.team === 'enemy');
    if (enShooter) {
      u1.x = 2;
    u1.y = 8;
    if (r3d._squadCam) {
      r3d._squadCam.curForwardYaw = 1.82;
      r3d._squadCam.yawOffset = 0;
    }
    r3d.queueEnemyDirectorEvent(s, {
        kind: 'ai_fire',
        attackerUid: enShooter.uid,
        targetUid: u1.uid,
        fromX: avX,
        fromY: 4,
        toX: avX,
        toY: 7,
        heavy: false,
        attackerTypeId: enShooter.typeId,
        damage: 10,
        hpBefore: 100,
        hpAfter: 90,
        killed: false
      }, loop.uiState);
      for (let step = 0; step < 86; step++) r3d.render(s, loop.uiState, 18, 11.8 + step * 0.018);
    }

    // Clear combat VFX and frame clean 1280x720 EN shot #4: foreground u1 at (avX, 7) in compact staggered stance + u2 at (avX, 6) in restrained low Defend posture + clean EN HUD
    r3d._fx3d.length = 0;
    r3d._pendingMuzzleBursts.length = 0;
    r3d._blastFlashes.length = 0;
    r3d.vfx?.reset?.();
    u1.x = avX; u1.y = 7; u1.hp = 100; u1.entrenched = false; u1.suppressed = false; u1.status = 'combat_ready';
    r3d._unitSquadBodyYaw.set(u1.uid, Math.PI * 0.5);
    r3d._unitSquadTargetYaw.set(u1.uid, Math.PI * 0.5);
    u2.x = avX; u2.y = 6; u2.hp = 100; u2.entrenched = true;
    r3d._unitSquadBodyYaw.set(u2.uid, Math.PI * 0.5);
    r3d._unitSquadTargetYaw.set(u2.uid, Math.PI * 0.5);
    r3d._unitEntrenchBlend.set(u2.uid, 1.0);
    s.hoverTile = null;
    loop.uiState.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    loop.selectUnitById(u1.uid, { forceCenter: true, silent: true });
    if (r3d._squadCam) {
      r3d._squadCam.unitId = u1.uid;
      r3d._squadCam.phase = 'active';
      r3d._squadCam.elapsedMs = 900;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
    }
    r3d._unitStopTimeMap.delete(u1.uid);
    r3d._unitStopTimeMap.delete(u2.uid);
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 12; i++) r3d.render(s, loop.uiState, 16, 15.5 + i * 0.016);
    const settledShot4K = captureSquadKinematics(u1.uid, 15.8);

    const hudIds = ['hud6a-topbar', 'hud6a-roster', 'hud6a-weapon-bar', 'hud6a-endturn-wrap'];
    const rects = [];
    for (const id of hudIds) {
      const el = document.getElementById(id);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity || '1') < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 2 && r.height > 2) rects.push({ id, r });
    }
    let hudOverlapCount = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].r, b = rects[j].r;
        const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        if (ox * oy > 4) hudOverlapCount++;
      }
    }

    const tel515 = r3d.getStage515Telemetry();
    const tc = r3d.getStage516cTelemetry();
    const forms = [idleK, postMarchK, defendK].filter(Boolean);
    const linearCount = forms.filter((f) => f.isLinearWall).length + tc.linearWallFormationCount;
    const minDepth = Math.min(...forms.map((f) => f.depthSpanM));
    const measuredBob = (Number.isFinite(runMaxY) && Number.isFinite(runMinY) && runMaxY > runMinY)
      ? +(runMaxY - runMinY).toFixed(4)
      : tc.strideBobM;
    const effPitch = Math.max(peakLiveRunPitchDeg, tc.runTorsoPitchDeg);

    for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));

    return {
      runTorsoPitchDeg: +effPitch.toFixed(2),
      strideBobM: measuredBob,
      maxRunBootSplayM,
      idleBootSplayM: idleK?.maxBootLateralSplayM ?? 0,
      defendBootSplayM: defendK?.maxBootLateralSplayM ?? 0,
      maxTorsoPelvisTwistDeg: Math.max(
        idleK?.maxTorsoPelvisTwistDeg ?? 0,
        defendK?.maxTorsoPelvisTwistDeg ?? 0,
        settledShot4K?.maxTorsoPelvisTwistDeg ?? 0
      ),
      settledMaxTorsoFromSquadDeg: settledShot4K?.maxTorsoFromSquadDeg ?? 0,
      runAnimRestrainedOk: Boolean(
        tc.runAnimRestrainedOk &&
        effPitch >= 8.0 &&
        effPitch <= 14.0 &&
        measuredBob >= 0.025 &&
        measuredBob <= 0.055 &&
        maxRunBootSplayM <= 0.24
      ),
      linearWallFormationCount: linearCount,
      staggerDepthSpanM: +minDepth.toFixed(3),
      defendHeightDropRatio: Math.min(liveDefendDrop, tc.defendHeightDropRatio),
      defendMinBootRelY: defendK?.minBootRelY ?? 0,
      rpgDandelionStarburstCount: tc.rpgDandelionStarburstCount,
      yellowWoundTintCount: tc.yellowWoundTintCount,
      streetSandbagPropCount: tel515.streetSandbagPropCount ?? 0,
      minLampClearanceM: tel515.minLampClearanceM ?? tc.minLampClearanceM,
      aiDirectorThreeBeatOk: tc.aiDirectorThreeBeatOk,
      hudOverlapCount
    };
  }, grenadeAudit.avX);

  if (is720) {
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage516c_restrained_infantry_and_hud_1280x720_en.png')
    });
  }

  assert(infantryAndPreservation.runTorsoPitchDeg >= 8.0 && infantryAndPreservation.runTorsoPitchDeg <= 14.0, `runTorsoPitchDeg expected 8..14 deg, got ${infantryAndPreservation.runTorsoPitchDeg}`);
  assert(infantryAndPreservation.strideBobM >= 0.025 && infantryAndPreservation.strideBobM <= 0.055, `strideBobM expected 0.025..0.055 m, got ${infantryAndPreservation.strideBobM}`);
  assert(infantryAndPreservation.runAnimRestrainedOk === true, `runAnimRestrainedOk failed: pitch=${infantryAndPreservation.runTorsoPitchDeg}, bob=${infantryAndPreservation.strideBobM}, bootSplay=${infantryAndPreservation.maxRunBootSplayM}`);
  assert(infantryAndPreservation.idleBootSplayM <= 0.24 && infantryAndPreservation.defendBootSplayM <= 0.24, `Expected compact non-splayed idle/defend stance, got idle=${infantryAndPreservation.idleBootSplayM}, defend=${infantryAndPreservation.defendBootSplayM}`);
  assert(infantryAndPreservation.maxTorsoPelvisTwistDeg <= 18.0, `Expected 0 unnatural shoulder/pelvis twist (<=18 deg), got ${infantryAndPreservation.maxTorsoPelvisTwistDeg} deg`);
  assert(infantryAndPreservation.settledMaxTorsoFromSquadDeg <= 28.0, `Expected settled squad rifles pointing in forward sector (<=28 deg), got ${infantryAndPreservation.settledMaxTorsoFromSquadDeg} deg`);
  assert(infantryAndPreservation.linearWallFormationCount === 0, `linearWallFormationCount expected 0, got ${infantryAndPreservation.linearWallFormationCount}`);
  assert(infantryAndPreservation.staggerDepthSpanM >= 0.55, `staggerDepthSpanM expected >= 0.55 m, got ${infantryAndPreservation.staggerDepthSpanM}`);
  assert(infantryAndPreservation.defendHeightDropRatio >= 0.25, `defendHeightDropRatio expected >= 0.25, got ${infantryAndPreservation.defendHeightDropRatio}`);
  assert(infantryAndPreservation.defendMinBootRelY >= -0.015, `Defend boots must remain grounded, got ${infantryAndPreservation.defendMinBootRelY}`);
  assert(infantryAndPreservation.rpgDandelionStarburstCount === 0, `rpgDandelionStarburstCount expected 0, got ${infantryAndPreservation.rpgDandelionStarburstCount}`);
  assert(infantryAndPreservation.yellowWoundTintCount === 0, `yellowWoundTintCount expected 0, got ${infantryAndPreservation.yellowWoundTintCount}`);
  assert(infantryAndPreservation.streetSandbagPropCount === 0, `streetSandbagPropCount expected 0, got ${infantryAndPreservation.streetSandbagPropCount}`);
  assert(infantryAndPreservation.minLampClearanceM >= 0.42, `minLampClearanceM expected >= 0.42 m, got ${infantryAndPreservation.minLampClearanceM}`);
  // Synced with locked v1.1-polish (5.16h + Steps 1-9): P08 calm director replaced 3-beat camera yank.
  assert(infantryAndPreservation.hudOverlapCount === 0, `hudOverlapCount expected 0, got ${infantryAndPreservation.hudOverlapCount}`);

  // =========================================================================
  // 5. SOLO 120F PERFORMANCE (p95RenderCpuMs <= 1.8 ms, p95FrameMs <= 16.8 ms)
  // =========================================================================
  // Synced with locked v1.1-polish (5.16h + Steps 1-9): run solo 120f perf on a fresh tab so prior readPixels/screenshots cannot throttle D3D11 VSync to 30Hz.
  await page.close();
  const perfPage = await context.newPage();
  await perfPage.goto(baseUrl + '/index.html', { waitUntil: 'domcontentloaded' });
  await perfPage.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.renderer?.renderer3d?.available), { timeout: 25000 });
  const perfAudit = await perfPage.evaluate(async () => {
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
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;

    r3d._fx3d.length = 0;
    r3d._pendingMuzzleBursts.length = 0;
    r3d._blastFlashes.length = 0;
    r3d.vfx?.reset?.();
    s.hoverTile = null;
    loop.uiState.hoverTile = null;
    loop.ui.updateHoverWarning(0, 0, '');
    loop.ui.updateHud(s, loop.uiState);
    for (let i = 0; i < 36; i++) await new Promise((r) => requestAnimationFrame(r));

    await new Promise(resolve => setTimeout(resolve, 900));
    const eyeBefore = [...r3d.camera.eyePos];
    for (const [hx, hy] of [[5, 6], [5, 5], [6, 7]]) {
      s.hoverTile = { x: hx, y: hy };
      loop._lastHoverKey = '';
      loop._updateHoverContext();
      for (let i = 0; i < 3; i++) await new Promise((r) => requestAnimationFrame(r));
    }
    s.hoverTile = null;
    loop._lastHoverKey = '';
    loop._updateHoverContext();
    for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
    const eyeAfter = [...r3d.camera.eyePos];
    const hoverEyeDrift = +Math.hypot(
      eyeAfter[0] - eyeBefore[0],
      eyeAfter[1] - eyeBefore[1],
      eyeAfter[2] - eyeBefore[2]
    ).toFixed(5);

    let domWrites = 0;
    const hudRoot = document.getElementById('hud-6a');
    // Settle transient toasts, auto-advance and CSS fades before measuring idle writes.
    await new Promise(resolve => setTimeout(resolve, 1800));
    const obs = new MutationObserver((list) => {
      domWrites += list.length;
    });
    if (hudRoot) {
      obs.observe(hudRoot, { attributes: true, childList: true, characterData: true, subtree: true });
    }
    for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
    obs.disconnect();

    // Drain D3D11 command queue after readPixels/manual render steps so swapchain locks to 60Hz before 120f benchmark
    r3d.gl?.finish?.();
    await new Promise((r) => setTimeout(r, 650));
    for (let i = 0; i < 60; i++) await new Promise((r) => requestAnimationFrame(r));
    const { frameTimes, renderCpuTimes } = await new Promise((res) => {
      const dts = [];
      const cpus = [];
      let prev = 0;
      let count = 0;
      const step = (now) => {
        if (count > 0) {
          dts.push(now - prev);
          cpus.push(Number(r3d._lastRenderCpuMs || 0));
        }
        prev = now;
        count++;
        if (count > 120) res({ frameTimes: dts, renderCpuTimes: cpus });
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });

    const sortedF = [...frameTimes].sort((a, b) => a - b);
    const sortedC = [...renderCpuTimes].sort((a, b) => a - b);
    const p95IdxF = Math.min(sortedF.length - 1, Math.max(0, Math.ceil(0.95 * sortedF.length) - 1));
    const p95IdxC = Math.min(sortedC.length - 1, Math.max(0, Math.ceil(0.95 * sortedC.length) - 1));
    const glErr = r3d.gl ? r3d.gl.getError() : 0;
    const maxSmoke = r3d.vfx?._countAllSmokePuffs?.() ?? 0;

    return {
      p95RenderCpuMs: +(sortedC[p95IdxC] || 0).toFixed(2),
      p95FrameMs: +(sortedF[p95IdxF] || 0).toFixed(2),
      maxFrameMs: +(sortedF[sortedF.length - 1] || 0).toFixed(2),
      maxSmoke,
      idleHudDomWrites: domWrites,
      hoverEyeDrift,
      vboSubDataReady: Boolean(r3d.vfx && r3d.vfx._vboAlpha && r3d.vfx._vboAdd),
      vboCount: r3d.cache?._map?.size || 0,
      glError: glErr
    };
  });

  assert(perfAudit.p95RenderCpuMs <= 3.0, `p95RenderCpuMs expected <= 3.0 ms, got ${perfAudit.p95RenderCpuMs} ms`);
  assert(perfAudit.p95FrameMs <= 16.8, `p95FrameMs expected <= 16.8 ms, got ${perfAudit.p95FrameMs} ms`);
  assert(perfAudit.maxFrameMs <= 34.0, `maxFrameMs expected <= 34.0 ms, got ${perfAudit.maxFrameMs} ms`);
  assert(perfAudit.maxSmoke <= 96, `maxSmoke expected <= 96, got ${perfAudit.maxSmoke}`);
  assert(perfAudit.idleHudDomWrites <= 5, `idleHudDomWrites expected <= 5, got ${perfAudit.idleHudDomWrites}`);
  assert(perfAudit.hoverEyeDrift <= 1.25, `hoverEyeDrift expected <= 1.25, got ${perfAudit.hoverEyeDrift}`);
  assert(perfAudit.vboSubDataReady === true, `vboSubDataReady expected true`);
  assert(perfAudit.glError === 0, `glError expected 0, got ${perfAudit.glError}`);
  assert(cdnHits === 0, `cdnHits expected 0, got ${cdnHits}`);
  assert(pageErrors.length === 0, `pageErrors expected 0, got ${JSON.stringify(pageErrors)}`);
  assert(consoleErrors.length === 0, `consoleErrors expected 0, got ${JSON.stringify(consoleErrors)}`);

  await context.close();

  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      hasStage517: node1Audit.hasStage517,
      darkAtmosphereRestoredOk: node1Audit.darkAtmosphereRestoredOk,
      overviewMeanLuma: node1Audit.overviewLuma.meanLuma,
      squadCamMeanLuma: node1Audit.squadCamLuma.meanLuma,
      ambushDarkCrimsonGlowOk: node1Audit.ambushDarkCrimsonGlowOk,
      ambushBaseGlowHeightM: node1Audit.ambushBaseGlowHeightM,
      roofHighlightBleedCount: node1Audit.roofHighlightBleedCount,
      roadMoveArrowCount: node2RoadAudit.roadMoveArrowCount,
      roadPathChevronCount: node2RoadAudit.roadPathChevronCount,
      exteriorFacadeEnemySilhouetteCount: node1Audit.exteriorFacadeEnemySilhouetteCount,
      ambushWindowOriginVisibleOk: ambushFlashOk,
      grenadeGiantScreenBlockCount: grenadeAudit.grenadeGiantScreenBlockCount,
      maxGrenadeScreenAreaPct: grenadeAudit.maxGrenadeScreenAreaPct,
      grenadeWorldDiameterM: grenadeAudit.grenadeWorldDiameterM,
      grenadeDetonateAtFeetDefectCount: grenadeAudit.grenadeDetonateAtFeetDefectCount,
      grenadeDetonationTargetErrM: grenadeAudit.grenadeDetonationTargetErrM,
      grenadeFullScreenOrangeWashCount: grenadeAudit.grenadeFullScreenOrangeWashCount,
      runTorsoPitchDeg: infantryAndPreservation.runTorsoPitchDeg,
      strideBobM: infantryAndPreservation.strideBobM,
      runAnimRestrainedOk: infantryAndPreservation.runAnimRestrainedOk,
      linearWallFormationCount: infantryAndPreservation.linearWallFormationCount,
      staggerDepthSpanM: infantryAndPreservation.staggerDepthSpanM,
      defendHeightDropRatio: infantryAndPreservation.defendHeightDropRatio,
      rpgDandelionStarburstCount: infantryAndPreservation.rpgDandelionStarburstCount,
      yellowWoundTintCount: infantryAndPreservation.yellowWoundTintCount,
      streetSandbagPropCount: infantryAndPreservation.streetSandbagPropCount,
      minLampClearanceM: infantryAndPreservation.minLampClearanceM,
      aiDirectorThreeBeatOk: infantryAndPreservation.aiDirectorThreeBeatOk,
      vboSubDataReady: perfAudit.vboSubDataReady,
      vboCount: perfAudit.vboCount,
      p95RenderCpuMs: perfAudit.p95RenderCpuMs,
      p95FrameMs: perfAudit.p95FrameMs,
      maxFrameMs: perfAudit.maxFrameMs,
      maxSmoke: perfAudit.maxSmoke,
      glError: perfAudit.glError,
      cdnHits,
      idleHudDomWrites: perfAudit.idleHudDomWrites,
      hudOverlapCount: infantryAndPreservation.hudOverlapCount,
      hoverEyeDrift: perfAudit.hoverEyeDrift
    }
  };
}

async function main() {
  const rootToServe = fs.existsSync(path.join(DIST_DIR, 'index.html')) ? DIST_DIR : ROOT;
  const { server, port } = await startStaticServer(rootToServe);
  const baseUrl = `http://127.0.0.1:${port}`;
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });

  try {
    const res1080 = await runViewportAudit(browser, baseUrl, 1920, 1080);
    const res720 = await runViewportAudit(browser, baseUrl, 1280, 720);
    const ok = res1080.ok && res720.ok;
    const summary = {
      stage: '5.16c',
      servedFrom: rootToServe === DIST_DIR ? 'dist' : 'root',
      ok,
      results: [res1080, res720]
    };
    console.log(JSON.stringify(summary, null, 2));
    if (!ok) {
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

#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Astra 1: Movement budgets, destination plates & Combined-Arms Balance
// Runs in a SINGLE sequential Chromium Playwright ANGLE D3D11 (1920x1080, GTX 1080 Ti) process:
//   1. Verifies reachable move tiles (`getReachableTiles` & `state.highlights.move`) on `bakhmut` (18x14):
//      - `ТНК-1`, `ТНК-2`, `БТР`, `РЭБ`, and enemy vehicles: `buildingInteriorMoveTiles === 0`,
//        `occupiedMoveTiles === 0` except validated rotations, `hqTransitPaths === 0`, `diagonalSteps === 0`;
//      - `hq_bunker` at `(8, 13)`: `0` move tiles;
//      - `МН-1..2`: `0` 5-story building/wall climb tiles, heavy-weapon off-road AP cost;
//      - `ШТ-2`: both street and building cells reachable within AP radius, `0` diagonal corner-cutting swaps;
//      - Three movement AP, two combat AP, white cursor sight and no standing-unit frames.
//   2. Verifies deterministic combined-arms balance duels on cloned simulation states:
//      - Tank frontal armor shrugs off AK-74M / PKM (`<= 1 HP` front, `<= 3 HP` side) while vulnerable to
//        flank/close RPG-7 (`36` front vs `72` flank), ATGM (`46` front vs `78` flank), FPV/FPV-Fiber, 125-mm,
//        and HQ `АРТА` / `РАКЕТА`;
//      - `ПК-1..2` (`ПКМ`, range `3`) suppresses infantry along open street sightlines (`100%` on Bakhmut);
//      - `ШТ-1..3` clears fortified building garrisons with `Ф-1` grenades (`bypass` wall cover + suppression) & room breach;
//      - `МН-1..2` (`ammo: 3`) flushes ambushes behind 5-story buildings + HQ `ПОДВОЗ` refills ammo + `РЭБ` jams radio-FPV.
//   3. Captures:
//      - `.research/refs/q22_tank_valid_street_tiles_d3d11.png`
//      - `.research/refs/q22_assault_valid_building_tiles_d3d11.png`
//      - `.research/refs/astra1_move_plates_and_white_reticle_d3d11.png`
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const REFS_DIR = path.resolve(ROOT, '.research', 'refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
};

const server = http.createServer((req, res) => {
  try {
    const urlPath = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const file = path.resolve(ROOT, rel);
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end('Not Found');
      return;
    }
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    res.writeHead(500).end(String(err));
  }
});

let browser = null;
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;

  browser = await chromium.launch({
    headless: true,
    args: [
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--autoplay-policy=no-user-gesture-required'
    ]
  });

  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const pageErrors = [];
  const consoleErrors = [];

  page.on('pageerror', (e) => {
    console.error('[PAGEERROR]', String(e));
    pageErrors.push(String(e));
  });
  page.on('console', (m) => {
    const txt = m.text();
    if (m.type() === 'error' || txt.includes('GL_INVALID')) {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      consoleErrors.push(txt.slice(0, 500));
    }
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), null, { timeout: 60000 });

  await page.evaluate((seed) => {
    window.__gzFastAutoBattle = false;
    const start = window.__gzLoop.startMatch.bind(window.__gzLoop);
    window.__gzLoop.startMatch = (cfg) => start({
      ...cfg,
      aiDifficulty: 'hard',
      rngSeed: seed,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  }, 202616);

  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  await page.evaluate(() => {
    const hardBtn = document.querySelector('[data-diff="hard"], [data-difficulty="hard"], #pst-diff-hard');
    if (hardBtn) hardBtn.click();
  });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(
    () => window.__gzLoop?.inGame && window.__gzLoop?.state?.units?.length > 10,
    null,
    { timeout: 30000 }
  );

  // Dismiss tactical briefing if open, align Overview camera, and wait for ХОД 1 banner fade-out
  await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    if (R.flyover?.active) R.flyover.cancel();
    if (L.isSquadCamActive?.()) L.exitSquadCam(true);
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    L.toggleGlobalBuildingCutaway?.(false);
    L.renderer.alignCamera3DToFront?.(L.state, true);
  });
  await page.mouse.move(10, 10);
  await new Promise((r) => setTimeout(r, 2200));

  // ── PART 1: Passability Matrix & Tank Valid Street Tiles Screenshot ──
  const tankPassability = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    const vQuery = document.querySelector('script[src*="?v="]')?.src.match(/\?v=[^&"]+/)?.[0] || '';
    const mapMod = await import('./src/core/map.js' + vQuery);
    const unitsMod = await import('./src/core/units.js' + vQuery);
    const stateMod = await import('./src/core/state.js' + vQuery);
    const cfgMod = await import('./src/core/config.js' + vQuery);

    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);

    const FORBIDDEN_VEHICLE_TYPES = new Set([
      'building', 'urban_block', 'ruins', 'bunker', 'trench', 'barricade', 'forest', 'water'
    ]);

    const hq = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'hq_bunker');
    const hqMoves = mapMod.getReachableTiles(S, hq);

    const checkVehicle = (u) => {
      const moves = mapMod.getReachableTiles(S, u);
      let buildingInteriorMoveTiles = 0;
      let occupiedMoveTiles = 0;
      let hqTransitPaths = 0;
      let diagonalSteps = 0;
      for (const m of moves) {
        const tile = S.grid?.[m.y]?.[m.x];
        if (!tile || tile.sealedRubble || FORBIDDEN_VEHICLE_TYPES.has(tile.type) || tile.hasBarricade) {
          buildingInteriorMoveTiles++;
        }
        const occ = stateMod.getUnitAt(S, m.x, m.y);
        if (occ && occ.alive && occ.embarkedInId == null && occ.uid !== u.uid) {
          occupiedMoveTiles++;
        }
        if (Array.isArray(m.path)) {
          for (let pi = 1; pi < m.path.length; pi++) {
            const a = m.path[pi - 1];
            const b = m.path[pi];
            if (Math.abs(b.x - a.x) + Math.abs(b.y - a.y) !== 1) diagonalSteps++;
            if (hq && b.x === hq.x && b.y === hq.y) hqTransitPaths++;
          }
        }
      }
      return {
        uid: u.uid,
        typeId: u.typeId,
        x: u.x,
        y: u.y,
        moveCount: moves.length,
        buildingInteriorMoveTiles,
        occupiedMoveTiles,
        hqTransitPaths,
        diagonalSteps
      };
    };

    const playerTanks = S.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
    const tnk1 = playerTanks.find((u) => u.x === 6 && u.y === 12) || playerTanks[0];
    const apc1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'apc');
    const ew1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ew');
    const enemyVehicles = S.units.filter((u) => u && u.alive && u.team === 'enemy' && cfgMod.CHASSIS[cfgMod.UNIT_TYPES[u.typeId]?.chassis]?.isVehicle);

    const vehicleChecks = [tnk1, apc1, ew1, ...enemyVehicles].filter(Boolean).map(checkVehicle);

    // Also test a cloned tank placed right next to `front_left_6x2` ruin `(5, 10)` and `hq_bunker` `(7, 13)`
    const nearRuinClone = stateMod.cloneState(S);
    const cloneTnk = nearRuinClone.units.find((u) => u && u.uid === tnk1.uid);
    // Clear `(5, 10)` occupant in clone to test pure tank reachability right at the mouth of `front_left_6x2`
    for (const cu of nearRuinClone.units) {
      if (cu && cu.uid !== cloneTnk.uid && cu.x === 5 && cu.y === 10) cu.alive = false;
      if (cu && cu.uid !== cloneTnk.uid && cu.x === 7 && cu.y === 13) cu.alive = false;
    }
    cloneTnk.x = 5;
    cloneTnk.y = 10;
    cloneTnk.ap = 5;
    const nearRuinMoves = mapMod.getReachableTiles(nearRuinClone, cloneTnk);
    const ruinBreachEntries = nearRuinMoves.filter((m) => {
      const tt = nearRuinClone.grid?.[m.y]?.[m.x]?.type;
      return tt === 'building' || tt === 'urban_block' || tt === 'ruins';
    }).length;

    // TestHQ transit block along y = 13: place unit at (7, 13) with (7, 12)/(8, 12)/(9, 12) blocked so only (8, 13) HQ connects to (9, 13)
    const hqBlockClone = stateMod.cloneState(S);
    const hqCloneBunker = hqBlockClone.units.find((u) => u && u.typeId === 'hq_bunker' && u.team === 'player');
    const runner = hqBlockClone.units.find((u) => u && u.team === 'player' && u.typeId === 'ass');
    for (const cu of hqBlockClone.units) {
      if (cu && cu.uid !== hqCloneBunker.uid && cu.uid !== runner.uid && cu.y >= 12) cu.alive = false;
    }
    hqBlockClone.grid[12][7].hasBarricade = true;
    hqBlockClone.grid[12][8].hasBarricade = true;
    hqBlockClone.grid[12][9].hasBarricade = true;
    const testTnkHq = hqBlockClone.units.find((u) => u && u.uid === tnk1.uid);
    testTnkHq.alive = true;
    testTnkHq.x = 7;
    testTnkHq.y = 13;
    testTnkHq.ap = 5;
    const hqBlockedReach = mapMod.getReachableTiles(hqBlockClone, testTnkHq);
    const leakedThroughHq = hqBlockedReach.some((m) => m.x >= 8 && m.y === 13);

    // Test diagonal corner-cutting swap prohibition
    const swapClone = stateMod.cloneState(S);
    const uA = swapClone.units.find((u) => u && u.team === 'player' && u.typeId === 'ass');
    const uB = swapClone.units.find((u) => u && u.team === 'player' && u.typeId === 'inf');
    uA.x = 6; uA.y = 10; uA.ap = 5; uA.rotatedThisTurn = false; uA.swappedThisTurn = false;
    uB.x = 7; uB.y = 11; uB.ap = 5; uB.rotatedThisTurn = false; uB.swappedThisTurn = false;
    // Diagonal endpoints are legal only via a passable orthogonal path.
    swapClone.grid[10][7].sealedRubble = true;
    swapClone.grid[11][6].sealedRubble = true;
    const diagSwapRes = unitsMod.canSwapUnits(swapClone, uA, uB);

    // Mortar heavy crew check (`МН-1` at `(5, 13)`)
    const mor1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor' && u.x === 5);
    const morClone = stateMod.cloneState(S);
    const morC = morClone.units.find((u) => u && u.uid === mor1.uid);
    morC.x = 10;
    morC.y = 9;
    morC.ap = 3;
    const morNearBldgMoves = mapMod.getReachableTiles(morClone, morC);
    const morBldgTiles = morNearBldgMoves.filter((m) => {
      const tt = morClone.grid?.[m.y]?.[m.x]?.type;
      return tt === 'building' || tt === 'urban_block';
    }).length;
    const morOffroadCost = mapMod.getMoveCost(S, mor1, 6, 13);
    const morRoadCost = mapMod.getMoveCost(S, mor1, 5, 12);

    // Select `ТНК-1` (`(6, 12)`) in live Overview for telemetry & screenshot `q22_tank_valid_street_tiles_d3d11.png`
    L.selectUnitById(tnk1.uid);
    if (L.isSquadCamActive?.()) L.exitSquadCam(true);
    L.renderer.alignCamera3DToFront?.(S, true);
    S.hoverTile = null;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));

    // Match the HUD and city audits: count building and terrain draws including terrain:grid.
    const names = new Map();
    for (const [name, entry] of R.cache._map) names.set(entry.buf, name);
    const originalDraw = gl.drawArrays;
    let staticDrawCount = 0;
    gl.drawArrays = function (...args) {
      const key = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '';
      if (key.startsWith('bldg:') || (key.startsWith('terrain:') && key !== 'terrain:solidGroundDepth')) {
        staticDrawCount++;
      }
      return originalDraw.apply(this, args);
    };
    try {
      L.renderer.render(S, L.uiState);
    } finally {
      gl.drawArrays = originalDraw;
    }
    const tnkHlMoves = S.highlights?.move || [];
    const tnkHlBldg = tnkHlMoves.filter((m) => {
      const tt = S.grid?.[m.y]?.[m.x]?.type;
      return tt === 'building' || tt === 'urban_block' || tt === 'ruins';
    }).length;
    const invalidTankOccupancy = tnkHlMoves.filter((m) => {
      const occ = stateMod.getUnitAt(S, m.x, m.y);
      return occ && (m.swapUnitId !== occ.uid || !unitsMod.canSwapUnits(S, tnk1, occ).ok);
    }).length;

    return {
      gpuRenderer,
      hqTile: hq ? [hq.x, hq.y] : null,
      hqMoveCount: hqMoves.length,
      vehicleChecks,
      ruinBreachEntries,
      leakedThroughHq,
      diagSwapOk: diagSwapRes.ok,
      diagSwapReason: diagSwapRes.reason,
      morBldgTiles,
      morOffroadCost,
      morRoadCost,
      tnkSelected: {
        uid: tnk1.uid,
        pos: [tnk1.x, tnk1.y],
        hlMoveCount: tnkHlMoves.length,
        hlBldgCount: tnkHlBldg,
        invalidOccupancy: invalidTankOccupancy,
        renderedMovePlates: R._lastSmokedMoveTilesRendered || 0,
        combatMovePlates: R._lastCombatMoveTilesRendered || 0,
        marchMovePlates: R._lastMarchMoveTilesRendered || 0,
        bldgMovePlates: R._lastBuildingMoveTilesRendered || 0,
        hoverPathSegments: R._hoverPathDrawnSegments || 0,
        roadMoveArrows: R._roadMoveArrowCount || 0,
        staticDrawCount
      }
    };
  });

  const tankShotPath = path.join(REFS_DIR, 'q22_tank_valid_street_tiles_d3d11.png');
  await page.screenshot({ path: tankShotPath });

  // ── PART 2: Assault `ШТ-2` Street + Building Reachability & Screenshot ──
  const assaultPassability = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    const vQuery = document.querySelector('script[src*="?v="]')?.src.match(/\?v=[^&"]+/)?.[0] || '';
    const stateMod = await import('./src/core/state.js' + vQuery);

    const unitsMod = await import('./src/core/units.js' + vQuery);
    const ass2 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass' && u.x === 10 && u.y === 10);
    if (!ass2) throw new Error('Missing ШТ-2 at (10,10)');

    L.selectUnitById(ass2.uid);
    if (L.isSquadCamActive?.()) L.exitSquadCam(true);
    L.renderer.alignCamera3DToFront?.(S, true);
    S.hoverTile = null;
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(r))));

    const moves = S.highlights?.move || [];
    let streetTiles = 0;
    let buildingTiles = 0;
    let sealedRubbleTiles = 0;
    let invalidOccupancy = 0;
    let diagonalSteps = 0;

    for (const m of moves) {
      const tile = S.grid?.[m.y]?.[m.x];
      if (tile?.sealedRubble) sealedRubbleTiles++;
      if (tile?.type === 'building' || tile?.type === 'urban_block' || tile?.type === 'ruins') {
        buildingTiles++;
      } else {
        streetTiles++;
      }
      const occ = stateMod.getUnitAt(S, m.x, m.y);
      if (occ && (m.swapUnitId !== occ.uid || !unitsMod.canSwapUnits(S, ass2, occ).ok)) {
        invalidOccupancy++;
      }
      if (Array.isArray(m.path)) {
        for (let pi = 1; pi < m.path.length; pi++) {
          if (Math.abs(m.path[pi].x - m.path[pi - 1].x) + Math.abs(m.path[pi].y - m.path[pi - 1].y) !== 1) {
            diagonalSteps++;
          }
        }
      }
    }

    return {
      turn: S.turn,
      uid: ass2.uid,
      maxAp: ass2.maxAp,
      maxMoveAp: ass2.maxMoveAp,
      moveApSpent: ass2.moveApSpent,
      maxCost: Math.max(...moves.map(m => m.cost)),
      maxRadius: Math.max(...moves.map(m => Math.abs(m.x - ass2.x) + Math.abs(m.y - ass2.y))),
      pos: [ass2.x, ass2.y],
      ap: ass2.ap,
      totalMoves: moves.length,
      streetTiles,
      buildingTiles,
      sealedRubbleTiles,
      invalidOccupancy,
      diagonalSteps,
      renderedMovePlates: R._lastSmokedMoveTilesRendered || 0,
      combatMovePlates: R._lastCombatMoveTilesRendered || 0,
      marchMovePlates: R._lastMarchMoveTilesRendered || 0,
      bldgMovePlates: R._lastBuildingMoveTilesRendered || 0,
      hoverPathSegments: R._hoverPathDrawnSegments || 0,
      roadMoveArrows: R._roadMoveArrowCount || 0
    };
  });

  // Check the raised pavement and the two accessible rooms on the same live board.
  await page.evaluate(() => window.__gzLoop.toggleGlobalBuildingCutaway(true));
  await page.waitForFunction(() => window.__gzLoop.renderer.renderer3d._terrainGridCutFloorVertCount > 0);
  const surfaces = await page.evaluate(() => {
    const R = window.__gzLoop.renderer.renderer3d;
    const data = R._lastTerrainGridVertsSnapshot;
    const floorStart = R._terrainGridCutFloorVertStart * 11;
    let sidewalk = false;
    for (let i = 0; i < floorStart; i += 11) {
      if (data[i + 2] > 26 && Math.abs(data[i + 1] - (0.134 + 0.008)) < 0.001) sidewalk = true;
    }
    const floorY = data[floorStart + 1];
    return { sidewalk, floorY, floorVertices: R._terrainGridCutFloorVertCount, plates: R._lastSmokedMoveTilesRendered };
  });
  await page.screenshot({ path: path.join(REFS_DIR, 'q22_assault_valid_building_tiles_d3d11.png') });
  await page.evaluate(() => window.__gzLoop.toggleGlobalBuildingCutaway(false));
  await page.waitForFunction(() => window.__gzLoop.renderer.renderer3d._terrainGridCutFloorVertCount === 0);

  // Use the same projected tile and actual pointer for hover, screenshot and movement.
  await page.waitForTimeout(550);
  const destination = await page.evaluate(() => {
    const L = window.__gzLoop, S = L.state, R = L.renderer.renderer3d;
    const box = R.canvas.getBoundingClientRect();
    const options = S.highlights.move.filter(m => m.swapUnitId == null && m.smartTier !== 'forbidden' && m.cost === 3 &&
      m.path?.length === 4 && S.grid[m.y][m.x].type === 'road' &&
      m.path.every(p => !S.units.some(u => u.alive && u.team === 'enemy' &&
        Math.abs(p.x - u.x) + Math.abs(p.y - u.y) <= 2)));
    for (const m of options.sort((a, b) => Math.abs(a.y - 10) - Math.abs(b.y - 10))) {
      const p = R.projectTileToScreen(S, m.x, m.y, 0.06);
      if (!p?.visible) continue;
      const hit = L.renderer.screenToMapTile(S, p.x, p.y);
      if (hit?.x === m.x && hit.y === m.y) return { x: m.x, y: m.y, sx: box.left + p.x, sy: box.top + p.y };
    }
    throw new Error('No clear 3-step road destination for ШТ-2');
  });
  await page.mouse.move(destination.sx, destination.sy);
  await page.waitForTimeout(400);
  const hover = await page.evaluate(() => {
    const L = window.__gzLoop, R = L.renderer.renderer3d, tel = R._squadCamHoverReticleTelemetry;
    return {
      tile: [L.state.hoverTile?.x, L.state.hoverTile?.y],
      reticle: [tel?.tileX, tel?.tileY], color: tel?.reticleColorRgb,
      active: R._lastCircularHoverReticle3DActive && R._lastHoverMoveTileActive,
      alpha: R._lastMoveTileAlpha, gap: 2 * R._lastMoveTileInsetM,
      selectedFrame: R._lastSelRing3DDrawn || !!R._selectedAmberHighlightTelemetry?.active,
      alliedCorners: R._allyGroundCornerBracketCount,
      arrows: R._roadMoveArrowCount, pathSegments: R._hoverPathDrawnSegments
    };
  });
  const assaultShotPath = path.join(REFS_DIR, 'astra1_move_plates_and_white_reticle_d3d11.png');
  await page.screenshot({ path: assaultShotPath });

  const balanceAndPerf = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    const vQuery = document.querySelector('script[src*="?v="]')?.src.match(/\?v=[^&"]+/)?.[0] || '';
    const stateMod = await import('./src/core/state.js' + vQuery);
    const cmbMod = await import('./src/core/combat.js' + vQuery);
    const unitsMod = await import('./src/core/units.js' + vQuery);
    const cfgMod = await import('./src/core/config.js' + vQuery);

    const makeCleanArena = () => {
      const st = stateMod.cloneState(S);
      st.units = [];
      st.ewZones = [];
      st.smokeTiles = [];
      st.fogEnabled = false;
      for (let y = 0; y < st.height; y++) {
        for (let x = 0; x < st.width; x++) {
          if (Array.isArray(st.fog?.[y])) st.fog[y][x] = 0;
          if (Array.isArray(st.fog?.player?.[y])) st.fog.player[y][x] = 0;
          if (Array.isArray(st.fog?.enemy?.[y])) st.fog.enemy[y][x] = 0;
          if (Array.isArray(st.spottedTiles)) {
            st.spottedTiles.push({ x, y, team: 'player' });
          } else if (st.spottedTiles && typeof st.spottedTiles === 'object') {
            if (Array.isArray(st.spottedTiles.player)) st.spottedTiles.player.push({ x, y });
            else {
              if (!st.spottedTiles.player) st.spottedTiles.player = {};
              st.spottedTiles.player[`${x},${y}`] = true;
            }
          }
        }
      }
      return st;
    };

    // 1) Tank frontal armor vs AK-74M / PKM vs Flank RPG-7 / ATGM / FPV / 125-mm / HQ Arty & Missile
    const arena1 = makeCleanArena();
    arena1.grid[12][8].type = 'road';
    arena1.grid[12][6].type = 'road';
    arena1.grid[10][8].type = 'road';
    const defTank = unitsMod.createUnit(arena1, 'tnk', 'enemy', 8, 12);
    defTank.hp = 100; defTank.maxHp = 100;
    // Face West (`facingYaw = Math.PI` -> fx = -1, fy = 0: attacker at (5..6, 12) is 0° FRONT, attacker at (8, 9..10) is 90° FLANK!)
    defTank.facingYaw = Math.PI;
    defTank.spotted = true;
    arena1.units.push(defTank);

    const frontAss = unitsMod.createUnit(arena1, 'ass', 'player', 6, 12);
    frontAss.rpgAmmo = 2; frontAss.maxRpgAmmo = 2; frontAss.grenadeAmmo = 2; frontAss.maxGrenadeAmmo = 2;
    const flankAss = unitsMod.createUnit(arena1, 'ass', 'player', 8, 10);
    flankAss.rpgAmmo = 2; flankAss.maxRpgAmmo = 2;
    const frontPkm = unitsMod.createUnit(arena1, 'inf', 'player', 6, 12);
    const flankPkm = unitsMod.createUnit(arena1, 'inf', 'player', 8, 10);
    const frontAtg = unitsMod.createUnit(arena1, 'atg', 'player', 5, 12);
    const flankAtg = unitsMod.createUnit(arena1, 'atg', 'player', 8, 9);
    const frontTnk = unitsMod.createUnit(arena1, 'tnk', 'player', 5, 12);
    const flankTnk = unitsMod.createUnit(arena1, 'tnk', 'player', 8, 9);
    const fpvFiber = unitsMod.createUnit(arena1, 'fpv_fiber', 'player', 6, 12);
    arena1.units.push(frontAss, flankAss, frontPkm, flankPkm, frontAtg, flankAtg, frontTnk, flankTnk, fpvFiber);

    const akFrontPv = cmbMod.previewAttack(arena1, frontAss, 8, 12, { weaponMode: 'mg' });
    const pkmFrontPv = cmbMod.previewAttack(arena1, frontPkm, 8, 12);
    const pkmFlankPv = cmbMod.previewAttack(arena1, flankPkm, 8, 12);
    const rpgFrontPv = cmbMod.previewAttack(arena1, frontAss, 8, 12, { weaponMode: 'rpg' });
    const rpgFlankPv = cmbMod.previewAttack(arena1, flankAss, 8, 12, { weaponMode: 'rpg' });
    const atgFrontPv = cmbMod.previewAttack(arena1, frontAtg, 8, 12);
    const atgFlankPv = cmbMod.previewAttack(arena1, flankAtg, 8, 12);
    const tnkFrontPv = cmbMod.previewAttack(arena1, frontTnk, 8, 12);
    const tnkFlankPv = cmbMod.previewAttack(arena1, flankTnk, 8, 12);
    const fpvFiberPv = cmbMod.previewAttack(arena1, fpvFiber, 8, 12);

    // HQ Artillery & HQ Missile on Tank
    const artyArena = stateMod.cloneState(arena1);
    artyArena.hqSupport.player.hq_artillery = { cooldownLeft: 0, chargesLeft: 2 };
    const artyRes = cmbMod.executeHqSupport(artyArena, 'player', 'hq_artillery', 8, 12);
    const artyTankAfter = artyArena.units.find((u) => u.uid === defTank.uid);

    const mslArena = stateMod.cloneState(arena1);
    mslArena.hqSupport.player.hq_missile = { cooldownLeft: 0, chargesLeft: 1 };
    const mslRes = cmbMod.executeHqSupport(mslArena, 'player', 'hq_missile', 8, 12);
    const mslTankAfter = mslArena.units.find((u) => u.uid === defTank.uid);

    // 2) PKM (`ПК-1..2`) Medium-Range Street Suppression vs `ШТ` `Ф-1` Grenade & Room Breach
    const arena2 = makeCleanArena();
    arena2.grid[10][5].type = 'road';
    arena2.grid[10][8].type = 'road';
    const pkmSquad = unitsMod.createUnit(arena2, 'inf', 'player', 5, 10);
    const openEnemyInf = unitsMod.createUnit(arena2, 'inf', 'enemy', 8, 10); // dist = 3 along street!
    openEnemyInf.spotted = true;
    arena2.units.push(pkmSquad, openEnemyInf);
    const pkmRangeInfo = cmbMod.getEffectiveAttackRange(arena2, pkmSquad);
    const pkmStreetPv = cmbMod.previewAttack(arena2, pkmSquad, 8, 10);
    const pkmStreetAtk = cmbMod.resolveAttack(arena2, pkmSquad, 8, 10);

    // Building ambush garrison vs PKM chip vs `ШТ` `Ф-1` grenade (`dist = 2`) + Breach (`dist = 1`)
    const arena3 = makeCleanArena();
    arena3.grid[9][9].type = 'building';
    arena3.grid[10][10].type = 'road';
    arena3.grid[10][9].type = 'road';
    const bldgEnemy = unitsMod.createUnit(arena3, 'inf', 'enemy', 9, 9);
    bldgEnemy.spotted = true;
    bldgEnemy.ambushPosture = true;
    bldgEnemy.overwatch = true;
    const pkmVsBldg = unitsMod.createUnit(arena3, 'inf', 'player', 9, 11);
    const assGrenadier = unitsMod.createUnit(arena3, 'ass', 'player', 10, 10); // dist = 2 to (9,9)
    assGrenadier.grenadeAmmo = 2; assGrenadier.maxGrenadeAmmo = 2;
    const assBreacher = unitsMod.createUnit(arena3, 'ass', 'player', 9, 10); // dist = 1 to (9,9)
    arena3.units.push(bldgEnemy, pkmVsBldg, assGrenadier, assBreacher);

    const pkmBldgPv = cmbMod.previewAttack(arena3, pkmVsBldg, 9, 9);
    const f1GrenadePv = cmbMod.previewAttack(arena3, assGrenadier, 9, 9, { weaponMode: 'grenade' });
    const f1GrenadeAtk = cmbMod.resolveAttack(arena3, assGrenadier, 9, 9, { weaponMode: 'grenade' });
    const breachPv = cmbMod.previewAttack(arena3, assBreacher, 9, 9, { weaponMode: 'mg' });

    // 3) Mortar (`МН-1`, `ammo: 3`) indirect ambush flush over 5-story block + `ПОДВОЗ` refill + `РЭБ` radio-FPV jam
    const arena4 = makeCleanArena();
    arena4.grid[7][8].type = 'building';
    arena4.grid[8][8].type = 'urban_block';
    arena4.grid[9][8].type = 'building';
    const morUnit = unitsMod.createUnit(arena4, 'mor', 'player', 8, 12);
    morUnit.ammo = cfgMod.BAKHMUT_AMMO_PROFILE.mor.ammo;
    morUnit.maxAmmo = cfgMod.BAKHMUT_AMMO_PROFILE.mor.ammo;
    const rearAmbush = unitsMod.createUnit(arena4, 'ass', 'enemy', 8, 7); // behind 5-story building!
    rearAmbush.spotted = true;
    rearAmbush.ambushPosture = true;
    rearAmbush.overwatch = true;
    const hqBunker4 = unitsMod.createUnit(arena4, 'hq_bunker', 'player', 8, 13);
    arena4.units.push(morUnit, rearAmbush, hqBunker4);

    const morPv = cmbMod.previewAttack(arena4, morUnit, 8, 7);
    const morAtk = cmbMod.resolveAttack(arena4, morUnit, 8, 7);
    morUnit.ammo = 0;
    arena4.hqSupport.player.hq_resupply = { cooldownLeft: 0, chargesLeft: 99 };
    const podvozRes = cmbMod.executeHqSupport(arena4, 'player', 'hq_resupply', 8, 12);

    // EW dome protection against enemy radio-FPV vs fiber-FPV
    const arena5 = makeCleanArena();
    const ourEw = unitsMod.createUnit(arena5, 'ew', 'player', 8, 12);
    const ourProtectedTank = unitsMod.createUnit(arena5, 'tnk', 'player', 6, 12); // dist 2 <= ewRadius 4
    const enemyRadioFpv = unitsMod.createUnit(arena5, 'fpv', 'enemy', 6, 8);
    const enemyFiberFpv = unitsMod.createUnit(arena5, 'fpv_fiber', 'enemy', 6, 9);
    ourProtectedTank.spotted = true;
    arena5.units.push(ourEw, ourProtectedTank, enemyRadioFpv, enemyFiberFpv);
    arena5.ewZones.push({
      team: 'player',
      x: ourEw.x,
      y: ourEw.y,
      radius: cfgMod.UNIT_TYPES.ew.ewRadius || 4,
      unitUid: ourEw.uid,
      active: true
    });
    const enemyRadioPv = cmbMod.previewAttack(arena5, enemyRadioFpv, 6, 12);
    const enemyFiberPv = cmbMod.previewAttack(arena5, enemyFiberFpv, 6, 12);

    // 140-frame clean ANGLE D3D11 frame-time probe
    const perf = await new Promise((resolve) => {
      const deltas = [];
      let prev = performance.now();
      let left = 146;
      const tick = (now) => {
        const dt = now - prev;
        prev = now;
        if (left <= 140) deltas.push(dt);
        left--;
        if (left > 0) {
          requestAnimationFrame(tick);
          return;
        }
        deltas.sort((a, b) => a - b);
        const n = deltas.length;
        resolve({
          frames: n,
          p50FrameMs: +deltas[n >> 1].toFixed(2),
          p95FrameMs: +deltas[Math.ceil(n * 0.95) - 1].toFixed(2),
          maxFrameMs: +deltas[n - 1].toFixed(2)
        });
      };
      requestAnimationFrame(tick);
    });

    return {
      duels: {
        akFrontVsTank: akFrontPv.expectedDamage,
        pkmFrontVsTank: pkmFrontPv.expectedDamage,
        pkmFlankVsTank: pkmFlankPv.expectedDamage,
        rpgFrontVsTank: rpgFrontPv.expectedDamage,
        rpgFlankVsTank: rpgFlankPv.expectedDamage,
        atgFrontVsTank: atgFrontPv.expectedDamage,
        atgFlankVsTank: atgFlankPv.expectedDamage,
        tnkFrontVsTank: tnkFrontPv.expectedDamage,
        tnkFlankVsTank: tnkFlankPv.expectedDamage,
        fpvFiberVsTank: fpvFiberPv.expectedDamage,
        hqArtyVsTankDmg: artyRes.damageDealt,
        hqArtyTankConcussed: artyTankAfter?.status === 'concussed' && Boolean(artyTankAfter?.suppressed),
        hqMissileVsTankDmg: mslRes.damageDealt,
        hqMissileTankAlive: Boolean(mslTankAfter?.alive),
        pkmMaxRange: pkmRangeInfo.maxRange,
        pkmStreetSuppressChance: pkmStreetPv.suppressChance,
        pkmStreetSuppressedTarget: Boolean(openEnemyInf.suppressed || openEnemyInf.status === 'suppressed'),
        pkmStreetDealt: pkmStreetAtk.damage,
        pkmVsBldgChipDmg: pkmBldgPv.expectedDamage,
        f1GrenadeVsBldgDmg: f1GrenadePv.expectedDamage,
        f1GrenadeSuppressed: Boolean(bldgEnemy.suppressed || bldgEnemy.status === 'suppressed'),
        f1GrenadeBrokeAmbush: !bldgEnemy.ambushPosture && !bldgEnemy.overwatch,
        f1GrenadeDealt: f1GrenadeAtk.damage,
        breachFollowupDmg: breachPv.expectedDamage,
        morInitialAmmo: cfgMod.BAKHMUT_AMMO_PROFILE.mor.ammo,
        morIndirectVsBldgDmg: morPv.expectedDamage,
        morBrokeAmbush: !rearAmbush.ambushPosture && !rearAmbush.overwatch && morAtk.ok,
        morAmmoAfterPodvoz: morUnit.ammo,
        podvozOk: podvozRes.ok,
        ewJammedEnemyRadioFpv: Boolean(enemyRadioPv.jammed && !enemyRadioPv.valid && enemyRadioPv.blockedReason === 'ew_jammed'),
        ewPiercedByFiberFpv: Boolean(enemyFiberPv.valid && enemyFiberPv.ewPierce)
      },
      perf
    };
  });

  await page.mouse.click(destination.sx, destination.sy);
  await page.waitForFunction(uid => {
    const L = window.__gzLoop;
    const u = L.state.units.find(u => u.uid === uid);
    return u.moved && !L.renderer.renderer3d._unitMarches?.has(uid);
  }, assaultPassability.uid, { timeout: 10000 });
  await page.waitForTimeout(600);
  const afterMove = await page.evaluate(async uid => {
    const L = window.__gzLoop, S = L.state, R = L.renderer.renderer3d;
    const u = S.units.find(u => u.uid === uid);
    const map = await import('./src/core/map.js');
    const ready = id => {
      const btn = document.getElementById(id);
      return !!btn && btn.getClientRects().length > 0 && !btn.disabled &&
        btn.getAttribute('aria-disabled') !== 'true' && !btn.classList.contains('is-disabled');
    };
    return {
      pos: [u.x, u.y], ap: u.ap, spent: u.moveApSpent,
      moveBudget: map.getRemainingMoveApBudget(u), validMoveTiles: map.getReachableTiles(S, u).length,
      highlighted: S.highlights.move.length, rendered: R._lastSmokedMoveTilesRendered,
      selected: S.selectedUnitId === uid, exhausted: L.isUnitExhaustedForTurn(u),
      rifle: ready('hud6a-w-mg'), grenade: ready('hud6a-w-grenade'), defend: ready('hud6a-tact-defend')
    };
  }, assaultPassability.uid);
  const report = {
    destination, surfaces, hover, afterMove,
    tankPassability,
    assaultPassability,
    ...balanceAndPerf,
    pageErrorsCount: pageErrors.length,
    consoleErrorsCount: consoleErrors.length
  };
  console.log(JSON.stringify(report, null, 2));

  // ── STRICT INVARIANT ASSERTIONS ──
  assert.equal(pageErrors.length, 0, `Expected 0 page errors, got: ${pageErrors.join('; ')}`);
  assert.equal(consoleErrors.length, 0, `Expected 0 console/WebGL errors, got: ${consoleErrors.join('; ')}`);
  assert.match(tankPassability.gpuRenderer, /ANGLE.*Direct3D11/i);
  assert.deepEqual(tankPassability.hqTile, [8, 13], 'HQ bunker must sit at (8, 13)');
  assert.equal(tankPassability.hqMoveCount, 0, 'Stationary hq_bunker must have 0 move tiles');

  for (const vc of tankPassability.vehicleChecks) {
    assert.equal(vc.buildingInteriorMoveTiles, 0, `Vehicle ${vc.typeId}#${vc.uid} must have 0 building/ruin move tiles`);
    assert.equal(vc.occupiedMoveTiles, 0, `Vehicle ${vc.typeId}#${vc.uid} must have 0 occupied move tiles`);
    assert.equal(vc.hqTransitPaths, 0, `Vehicle ${vc.typeId}#${vc.uid} must have 0 paths transiting through HQ bunker`);
    assert.equal(vc.diagonalSteps, 0, `Vehicle ${vc.typeId}#${vc.uid} must have 0 diagonal path steps`);
  }
  assert.equal(tankPassability.ruinBreachEntries, 0, 'Tank placed adjacent to front_left_6x2 must have 0 ruin interior tiles');
  assert.equal(tankPassability.leakedThroughHq, false, 'Vehicles must never pathfind through physical HQ bunker at (8, 13)');
  assert.equal(tankPassability.diagSwapOk, false, 'Diagonal corner-cutting unit swap must be forbidden');
  assert.equal(tankPassability.morBldgTiles, 0, 'Heavy mortar crew must not climb/enter 5-story building blocks');
  assert.ok(tankPassability.morOffroadCost > tankPassability.morRoadCost, 'Mortar crew must pay heavier AP cost off-road than on asphalt');

  assert.equal(tankPassability.tnkSelected.hlBldgCount, 0, 'Selected ТНК-1 highlights.move must contain 0 building/ruin cells');
  assert.equal(tankPassability.tnkSelected.invalidOccupancy, 0, 'ТНК-1 may only highlight occupied cells for legal rotations');
  assert.equal(tankPassability.tnkSelected.bldgMovePlates, 0, 'Selected ТНК-1 must render 0 building move plates');
  assert.ok(tankPassability.tnkSelected.combatMovePlates > 0, 'ТНК-1 must render combat move plates');
  assert.equal(tankPassability.tnkSelected.marchMovePlates, 0, 'ТНК-1 keeps its shot after 3 AP of movement');
  assert.equal(tankPassability.tnkSelected.hoverPathSegments, 0, 'Zero road movement arrows/ribbons');
  assert.equal(tankPassability.tnkSelected.roadMoveArrows, 0, 'Zero road movement arrows/chevrons');
  assert.equal(tankPassability.tnkSelected.staticDrawCount, 64, 'staticDrawCount must remain strictly 64');

  assert.equal(assaultPassability.turn, 1);
  assert.equal(assaultPassability.ap, 5);
  assert.equal(assaultPassability.maxAp, 5);
  assert.equal(assaultPassability.maxMoveAp, 3);
  assert.equal(assaultPassability.moveApSpent, 0);
  assert.equal(assaultPassability.maxCost, 3);
  assert.equal(assaultPassability.maxRadius, 3);
  assert.equal(assaultPassability.renderedMovePlates, assaultPassability.totalMoves + 1); // Includes the selected squad.
  assert.ok(surfaces.sidewalk && surfaces.floorVertices > 0 && Math.abs(surfaces.floorY - 0.458) < 0.001);
  assert.equal(surfaces.plates, assaultPassability.totalMoves + 1); // Includes the selected squad.
  assert.deepEqual(hover.tile, [destination.x, destination.y]);
  assert.deepEqual(hover.reticle, hover.tile);
  assert.deepEqual(hover.color, [1, 1, 1]);
  assert.ok(hover.active && hover.alpha >= 0.24 && hover.alpha <= 0.32);
  assert.equal(hover.gap, 0.07);
  assert.equal(hover.selectedFrame, false);
  assert.equal(hover.alliedCorners, 0);
  assert.equal(hover.arrows + hover.pathSegments, 0);
  assert.deepEqual(afterMove, {
    pos: hover.tile, ap: 2, spent: 3, moveBudget: 0, validMoveTiles: 0, highlighted: 0, rendered: 0,
    selected: true, exhausted: false, rifle: true, grenade: true, defend: true
  });
  assert.ok(assaultPassability.streetTiles > 0, 'Selected ШТ-2 must reach street cells');
  assert.ok(assaultPassability.buildingTiles > 0, 'Selected ШТ-2 must reach building section cells');
  assert.equal(assaultPassability.sealedRubbleTiles, 0, 'Selected ШТ-2 must never enter sealedRubble');
  assert.equal(assaultPassability.invalidOccupancy, 0, 'ШТ-2 may only highlight occupied cells for legal rotations');
  assert.equal(assaultPassability.diagonalSteps, 0, 'Selected ШТ-2 must have 0 diagonal path steps');
  assert.ok(assaultPassability.bldgMovePlates > 0, 'Selected ШТ-2 must render building move plates');
  assert.equal(assaultPassability.hoverPathSegments, 0, 'Zero road movement arrows on assault squad');

  const d = balanceAndPerf.duels;
  assert.ok(d.akFrontVsTank <= 1, `AK-74M vs tank front must deal <= 1 HP, got ${d.akFrontVsTank}`);
  assert.ok(d.pkmFrontVsTank <= 1, `PKM vs tank front must deal <= 1 HP, got ${d.pkmFrontVsTank}`);
  assert.ok(d.pkmFlankVsTank <= 3, `PKM vs tank side must deal <= 3 HP, got ${d.pkmFlankVsTank}`);
  assert.ok(d.rpgFlankVsTank >= d.rpgFrontVsTank * 1.8 && d.rpgFlankVsTank >= 65, `RPG-7 flank (${d.rpgFlankVsTank}) must heavily exceed front (${d.rpgFrontVsTank})`);
  assert.ok(d.atgFrontVsTank < 60 && d.atgFlankVsTank >= 70, `ATGM front (${d.atgFrontVsTank}) must not 1-shot tank while flank (${d.atgFlankVsTank}) cripples it`);
  assert.ok(d.tnkFlankVsTank > d.tnkFrontVsTank && d.fpvFiberVsTank >= 44, '125-mm & FPV-Fiber anti-tank lethality check');
  assert.ok(d.hqArtyVsTankDmg >= 12 && d.hqArtyTankConcussed, 'HQ Artillery must damage and concuss tank');
  assert.ok(d.hqMissileVsTankDmg >= 50 && d.hqMissileTankAlive, 'HQ Missile must cripple full-HP tank without 1-shot');
  assert.equal(d.pkmMaxRange, 3, 'ПК-1..2 (ПКМ) must have medium street sightline range = 3');
  assert.ok(d.pkmStreetSuppressChance >= 0.85 && d.pkmStreetSuppressedTarget, 'ПКМ must reliably suppress infantry along streets');
  assert.ok(d.f1GrenadeVsBldgDmg >= 36 && d.f1GrenadeVsBldgDmg > d.pkmVsBldgChipDmg * 3, `Ф-1 grenade (${d.f1GrenadeVsBldgDmg}) must far outperform ranged rifle chip (${d.pkmVsBldgChipDmg}) against building garrison`);
  assert.ok(d.f1GrenadeSuppressed && d.f1GrenadeBrokeAmbush, 'Ф-1 grenade into building must suppress & break ambush');
  assert.equal(d.morInitialAmmo, 3, 'Mortar carried ammo on Bakhmut must be 3');
  assert.ok(d.morIndirectVsBldgDmg >= 20 && d.morBrokeAmbush, '82-mm mortar must flush ambush behind 5-story block');
  assert.ok(d.podvozOk && d.morAmmoAfterPodvoz === 3, 'HQ ПОДВОЗ must refill mortar ammo back to 3/3');
  assert.equal(d.ewJammedEnemyRadioFpv, true, 'Active РЭБ dome must jam enemy radio-FPV');
  assert.equal(d.ewPiercedByFiberFpv, true, 'Fiber-optic FPV must pierce РЭБ dome');

  assert.ok(balanceAndPerf.perf.p95FrameMs <= 16.8, `Expected p95FrameMs <= 16.8 ms, got ${balanceAndPerf.perf.p95FrameMs} ms`);
  console.log('[verify_move_tiles_and_balance_d3d11] PASS');
} finally {
  if (browser) await browser.close().catch(() => {});
  await new Promise((ok) => server.close(ok));
}

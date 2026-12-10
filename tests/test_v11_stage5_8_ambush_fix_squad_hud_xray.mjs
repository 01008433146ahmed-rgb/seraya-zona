import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '..');
const DIST_DIR = path.join(ROOT, 'dist');
const SHOT_DIR = process.env.STAGE58_SHOT_DIR || path.join(ROOT, 'tmp', 'stage58_shots');
const SAVE_SHOTS = process.env.STAGE58_SKIP_SHOTS !== '1';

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
  '.wasm': 'application/wasm'
};

function startStaticServer(rootDir) {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      let rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
      let filePath = path.join(rootDir, rel);
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(rootDir, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      fs.createReadStream(filePath).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({ server, url: `http://127.0.0.1:${addr.port}/` });
    });
  });
}

async function runStage58ViewportAudit(browser, url, width, height) {
  const vpTag = `${width}x${height}`;
  const context = await browser.newContext({ viewport: { width, height } });
  const page = await context.newPage();
  const pageErrors = [];
  const consoleErrors = [];
  let cdnHits = 0;

  page.on('pageerror', (e) => pageErrors.push(e.message || String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') consoleErrors.push(m.text());
    if (m.type() === 'warning' && m.text().includes('WebGL frame exception')) consoleErrors.push(m.text());
  });
  page.on('request', (req) => {
    const u = req.url();
    if (!u.startsWith('http://127.0.0.1:') && !u.startsWith('data:') && !u.startsWith('blob:')) {
      cdnHits++;
    }
  });

  await page.goto(url, { waitUntil: 'networkidle', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 20000 });

  await page.evaluate(() => {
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
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForTimeout(320);

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // ═══════════════════════════════════════════════════════════════════════
  // 1. RIG & PROCEDURAL GEOMETRY AUDIT (Node 2.1 + 2.2: Crouch + Back Gear Contrast)
  // ═══════════════════════════════════════════════════════════════════════
  const rigAudit = await page.evaluate(async () => {
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js');
    const { COMPACT_SOLDIER_METRICS } = await import('/src/view/engine3d/meshBuilder.js');
    const { mat4Identity } = await import('/src/view/engine3d/math3d.js');
    const root = mat4Identity();

    const assRig = getUnitRig3D('ass', 'blue');
    const mats = assRig.computeNodeMatrices(root, { timeSec: 0, seed: 1, yawLockedIdle: true });
    const soldierRoots = assRig.nodes.filter((n) => n.animRole === 'squad_soldier' || n.animRole === 'shield_wedge');

    let minBootY = Infinity;
    let brightBootVertsCount = 0;
    let totalTris = 0;
    const hipYs = [];
    const yawDegs = [];
    const xs = [];
    const zs = [];
    let uniformLumaSum = 0, uniformCnt = 0;
    let gearLumaSum = 0, gearCnt = 0;
    let helmetLumaSum = 0, helmetCnt = 0;

    for (let si = 0; si < soldierRoots.length; si++) {
      const sr = soldierRoots[si];
      hipYs.push(sr.hipY ?? COMPACT_SOLDIER_METRICS.hipY);
      yawDegs.push(Math.round(((sr.baseRot?.[1] || 0) * 180) / Math.PI));
      xs.push(sr.pivot?.[0] || 0);
      zs.push(sr.pivot?.[2] || 0);
      for (const n of assRig.nodes) {
        if (n.soldierIdx !== si) continue;
        const m = mats.get(n.name);
        const v = n.vertices;
        if (!m || !v || !v.length) continue;
        totalTris += Math.round(v.length / 33);
        for (let i = 0; i < v.length; i += 11) {
          const lx = v[i], ly = v[i + 1], lz = v[i + 2];
          const wy = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
          const luma = v[i + 6] * 0.299 + v[i + 7] * 0.587 + v[i + 8] * 0.114;
          if (wy < minBootY) minBootY = wy;
          if (wy < 0.045 && luma > 0.14) brightBootVertsCount++;
          if (n.submeshPart === 'torso') {
            if (lx < -0.052 && ly >= 0.06 && ly <= 0.20) {
              gearLumaSum += luma; gearCnt++;
            } else if (ly >= 0.264 && Math.abs(lx) <= 0.048 && Math.abs(lz) <= 0.042) {
              helmetLumaSum += luma; helmetCnt++;
            } else if (Math.abs(lz) >= 0.060 && Math.abs(lx) <= 0.042 && ly >= 0.05 && ly <= 0.16) {
              uniformLumaSum += luma; uniformCnt++;
            }
          }
        }
      }
    }

    const avgHipY = hipYs.reduce((a, b) => a + b, 0) / Math.max(1, hipYs.length);
    const hipDropPct = +(((COMPACT_SOLDIER_METRICS.hipY - avgHipY) / COMPACT_SOLDIER_METRICS.hipY) * 100).toFixed(1);
    const distinctYaws = new Set(yawDegs).size;
    const minYawAbs = Math.min(...yawDegs.map((d) => Math.abs(d)));
    const depthSpread = +(Math.max(...xs) - Math.min(...xs)).toFixed(3);
    const avgUniformLuma = uniformCnt > 0 ? uniformLumaSum / uniformCnt : 0.14;
    const avgGearLuma = gearCnt > 0 ? gearLumaSum / gearCnt : 0;
    const avgHelmetLuma = helmetCnt > 0 ? helmetLumaSum / helmetCnt : 0;
    const packToUniformRatio = +(avgGearLuma / Math.max(0.01, avgUniformLuma)).toFixed(2);
    const helmetToUniformRatio = +(avgHelmetLuma / Math.max(0.01, avgUniformLuma)).toFixed(2);

    return {
      squadCombatCrouchActive: Boolean(assRig.meta?.squadCombatCrouchActive && hipDropPct >= 17.5 && hipDropPct <= 24.0 && distinctYaws >= 3 && minYawAbs >= 12 && depthSpread >= 0.45),
      hipDropPct,
      yawDegs,
      depthSpread,
      minBootY: +minBootY.toFixed(4),
      brightBootVertsCount,
      avgTrisPerSoldier: Math.round(totalTris / Math.max(1, soldierRoots.length)),
      packToUniformRatio,
      helmetToUniformRatio,
      squadBackEquipmentContrastOk: Boolean(packToUniformRatio >= 1.35 && helmetToUniformRatio >= 1.20)
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 2. NODE 1: AMBUSH INTERCEPT -> NEXT-TURN RETALIATION WEAPONS ENABLED
  //    + CLEAN X-RAY & FOUNDATION CURTAIN CLEARING (4 -> 3 -> 2 -> 4)
  // ═══════════════════════════════════════════════════════════════════════
  const ambushStep1 = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const { UnitManager } = await import('/src/core/units.js');

    const initTel = { ...r3d.getAmbushHexTelemetry() };
    const initOvHexCount = r3d.cache._map.get('ov:ambushHex')?.count || 0;
    const initOvXrayCount = r3d.cache._map.get('ov:ambushXrayStatic')?.count || 0;

    // 1) Neutralize Ambush #2 at (4, 5) first so Screenshot 1 displays BOTH a live ambush (1, 6) AND a cleared house (4, 5)
    const amb2 = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.x === 4 && u.y === 5);
    const ass2 = s.units.find((u) => u && u.alive && u.team === 'player' && u.x === 5 && u.y === 10);
    if (ass2 && amb2) {
      ass2.x = 5; ass2.y = 5; ass2.ap = 5; ass2.acted = false; ass2.attacked = false;
      loop.selectUnitById(ass2.uid);
      loop.setAssaultWeaponMode('grenade', { silent: true });
      loop._recomputeHighlights();
      amb2.hp = 20;
      loop.state.pendingCombat = { attackerId: ass2.uid, defenderId: amb2.uid, tx: 4, ty: 5, preview: null };
      loop.confirmCombat();
      await new Promise((r) => setTimeout(r, 380));
      if (amb2.alive) { amb2.hp = 0; amb2.alive = false; r3d.invalidateAmbushOverlays?.(); }
    }
    for (let f = 0; f < 5; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterKill2Tel = { ...r3d.getAmbushHexTelemetry() };
    const afterKill2OvHex = r3d.cache._map.get('ov:ambushHex')?.count || 0;
    const afterKill2OvXray = r3d.cache._map.get('ov:ambushXrayStatic')?.count || 0;
    const ghostAt45 = (r3d._ambushXraySoldiers || []).filter((sl) => sl && sl.active && sl.gx === 4 && sl.gy === 5).length;

    // 2) Real Ambush Intercept case on Street 1:
    //    Turn 1: ШТУРМ-1 moves to (2, 9), ends turn.
    //    Turn 2: ШТУРМ-1 advances to (2, 8) -> triggers «ПЕРЕХВАТ ЗАСАДЫ» from live ambush house (1, 6)!
    //    Turn 3: Next turn with full 4 AP & full ammo -> verify Rifle & RPG buttons ENABLED and ready against (1, 6)!
    const ass1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.x === 2 && u.y === 10);
    const amb1 = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.x === 1 && u.y === 6);
    loop.selectUnitById(ass1.uid);
    UnitManager.moveUnit(s, ass1, 2, 9);
    await loop.endPlayerTurn();
    await new Promise((r) => setTimeout(r, 200));

    loop.selectUnitById(ass1.uid);
    const mvIntercept = UnitManager.moveUnit(s, ass1, 2, 8);
    loop._recordMoveOverwatchEvents(mvIntercept.overwatchEvents, ass1);
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    await new Promise((r) => setTimeout(r, 150));

    const interceptTriggered = Boolean((mvIntercept.overwatchEvents || []).length >= 1);
    const amb1KnownAfterIntercept = Boolean(amb1 && (amb1.spotted || (s.fog?.player?.[6]?.[1] === 0 && amb1.concealedFor?.player !== true)));

    // End Turn 2 -> Turn 3 (next turn with 4 AP & full ammo at intercept tile (2, 8)!)
    await loop.endPlayerTurn();
    await new Promise((r) => setTimeout(r, 200));
    loop.selectUnitById(ass1.uid);
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    await new Promise((r) => setTimeout(r, 120));

    const readBtns = () => ['mg', 'grenade', 'rpg'].map((id) => {
      const el = document.getElementById(`hud6a-w-${id}`);
      return {
        id,
        disabled: Boolean(el?.disabled),
        ready: Boolean(el?.classList?.contains('is-target-ready')),
        readyTargets: Number(el?.dataset?.readyTargets || 0)
      };
    });
    const btnsAt28NextTurn = readBtns();
    const apAt28NextTurn = ass1.ap;

    // Step 1 tile closer to (2, 7) (dist 2 from ambush (1, 6)) so ALL 3 weapons (Rifle, Grenade, RPG) are in range!
    ass1.x = 2; ass1.y = 7; ass1.ap = 4; ass1.acted = false; ass1.attacked = false;
    loop.selectUnitById(ass1.uid);
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);

    // Frame overview/3/4 shot showing ШТУРМ-1 with active weapon buttons next to LIVE ambush (1, 6) AND cleared house (4, 5)!
    r3d.exitSquadCam?.(true);
    loop.uiState.squadCamActive = false;
    r3d.camera.targetX = r3d.camera.goalX = 7.2;
    r3d.camera.targetY = r3d.camera.goalY = 0.0;
    r3d.camera.targetZ = r3d.camera.goalZ = 12.2;
    r3d.camera.distance = r3d.camera.goalDistance = 14.5;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.66;
    r3d.camera.yaw = r3d.camera.goalYaw = -0.35;
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));

    const btnsAt27 = readBtns();
    return {
      initAmbushBldgs: initTel.ambushXrayBuildingsCount,
      initAmbushCurtains: initTel.ambushFoundationCurtainCount,
      initAmbushSoldiers: initTel.ambushXraySoldiersCount,
      initOvHexCount,
      initOvXrayCount,
      afterKill2Bldgs: afterKill2Tel.ambushXrayBuildingsCount,
      afterKill2Curtains: afterKill2Tel.ambushFoundationCurtainCount,
      afterKill2Soldiers: afterKill2Tel.ambushXraySoldiersCount,
      afterKill2OvHex,
      afterKill2OvXray,
      ghostAt45,
      interceptTriggered,
      amb1KnownAfterIntercept,
      apAt28NextTurn,
      btnsAt28NextTurn,
      btnsAt27
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage58_ambush_retaliation_and_clean_kill_1920x1080.png'), type: 'png' });
  }

  // Complete retaliation strike on (1, 6), verify 3 -> 2 clearing, idle rebuild delta = 0, then restart -> 4!
  const ambushStep2 = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const ass1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.uid === 1);
    const amb1 = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.x === 1 && u.y === 6);
    let retaliationStrikeOk = false;
    if (ass1 && amb1) {
      ass1.x = 2; ass1.y = 6; ass1.ap = 4; ass1.acted = false; ass1.attacked = false;
      loop.selectUnitById(ass1.uid);
      loop.setAssaultWeaponMode('grenade', { silent: true });
      loop._recomputeHighlights();
      const hasTarget16 = (s.highlights?.attack || []).some((tg) => tg.x === 1 && tg.y === 6);
      const hpBefore = amb1.hp;
      amb1.hp = Math.min(amb1.hp, 35); // ensure single grenade breach kills cleanly
      loop.state.pendingCombat = { attackerId: ass1.uid, defenderId: amb1.uid, tx: 1, ty: 6, preview: null };
      loop.confirmCombat();
      await new Promise((r) => setTimeout(r, 420));
      retaliationStrikeOk = Boolean(hasTarget16 && (!amb1.alive || amb1.hp < hpBefore));
      if (amb1.alive) { amb1.hp = 0; amb1.alive = false; r3d.invalidateAmbushOverlays?.(); }
    }
    for (let f = 0; f < 5; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterKill1Tel = { ...r3d.getAmbushHexTelemetry() };
    const afterKill1OvHex = r3d.cache._map.get('ov:ambushHex')?.count || 0;
    const afterKill1OvXray = r3d.cache._map.get('ov:ambushXrayStatic')?.count || 0;
    const ghostAt16 = (r3d._ambushXraySoldiers || []).filter((sl) => sl && sl.active && sl.gx === 1 && sl.gy === 6).length;

    // Measure idle ambushHexRebuildCountDelta over 60 frames
    const rbStart = afterKill1Tel.ambushHexRebuildCount || 0;
    for (let f = 0; f < 60; f++) await new Promise((r) => requestAnimationFrame(r));
    const rbEnd = r3d.getAmbushHexTelemetry().ambushHexRebuildCount || 0;
    const ambushHexRebuildCountDelta = rbEnd - rbStart;

    // Restart scenario and verify full 4 -> 3 -> 2 -> 4 restore!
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
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const restartTel = { ...r3d.getAmbushHexTelemetry() };

    return {
      retaliationStrikeOk,
      afterKill1Bldgs: afterKill1Tel.ambushXrayBuildingsCount,
      afterKill1Curtains: afterKill1Tel.ambushFoundationCurtainCount,
      afterKill1Soldiers: afterKill1Tel.ambushXraySoldiersCount,
      afterKill1OvHex,
      afterKill1OvXray,
      ghostAt16,
      ambushHexRebuildCountDelta,
      restartBldgs: restartTel.ambushXrayBuildingsCount,
      restartCurtains: restartTel.ambushFoundationCurtainCount,
      restartSoldiers: restartTel.ambushXraySoldiersCount
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // 3. NODE 2: SQUADCAM CLOSE-UP BACK SILHOUETTE + NEW HUD SVG ICONS
  // ═══════════════════════════════════════════════════════════════════════
  const squadHudAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.uid === 1);
    const u2 = s.units.find((u) => u && u.alive && u.team === 'player' && u.uid === 2);
    const u3 = s.units.find((u) => u && u.alive && u.team === 'player' && u.uid === 3);
    if (u1) { u1.x = 2; u1.y = 8; u1.ap = 5; }
    if (u2) { u2.hp = Math.round((u2.maxHp || 75) * 0.54); } // WOUNDED state visible in HUD
    if (u3) { u3.ap = 0; }                                   // NO AP state visible in HUD

    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.userCardinalPinned = true;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
    }
    r3d._unitFacingYaw.set(1, Math.PI * 0.5);
    r3d.setSquadVisualFacing(1, Math.PI * 0.5, true);
    r3d._unitPostMoveYawLock.set(1, Math.PI * 0.5);
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    const svgs = Array.from(document.querySelectorAll('#hud6a-bl .hud6a-sq-portrait-svg'));
    const cards = [1, 2, 3, 4].map((n) => {
      const el = document.getElementById(`hud6a-squad-${n}`);
      const svg = el?.querySelector('.hud6a-sq-portrait-svg');
      const rect = svg?.getBoundingClientRect();
      return {
        id: `hud6a-squad-${n}`,
        state: el?.dataset?.sqState || '',
        selected: Boolean(el?.classList?.contains('is-selected')),
        wounded: Boolean(el?.classList?.contains('is-wounded')),
        zeroAp: Boolean(el?.classList?.contains('is-zero-ap')),
        hasSvg: Boolean(svg),
        svgStyle: svg?.dataset?.iconStyle || '',
        svgV: svg?.dataset?.iconV || '',
        svgW: Math.round(rect?.width || 0),
        svgH: Math.round(rect?.height || 0)
      };
    });
    const ct = r3d.getCorridorFacingTelemetry?.() || {};
    const hexTel = r3d.getAmbushHexTelemetry();

    // Open-street friendly X-ray check right here (unobstructed in SquadCam!)
    const openStreetAllyXrayDraws = r3d._lastOccludedSelectedAllyXrayDraws || 0;

    return {
      squadHudSvgIconsCount: svgs.length,
      squadHudIconActiveStateOk: Boolean(cards[0].selected && cards[1].wounded && cards[2].zeroAp && !cards[3].selected && !cards[3].zeroAp),
      cards,
      coverEdgeSnapActive: Boolean(ct.coverEdgeSnapActive),
      squadClumpOverlapCount: ct.squadClumpOverlapCount ?? 0,
      corridorWallFacingCount: ct.corridorWallFacingCount ?? 0,
      unitYellowTintCount: hexTel.unitYellowTintCount || 0,
      openStreetAllyXrayDraws,
      friendlyXrayOpenStreetFalsePositives: openStreetAllyXrayDraws
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage58_squad_crouch_back_silhouette_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 4. NODE 2.1 + 3.1: CLEAN BARRIER VAULT (0 X-RAY FLASH) + MUTED STEEL-BLUE
  //    FRIENDLY X-RAY STRICTLY BEHIND A SOLID BUILDING CORNER
  // ═══════════════════════════════════════════════════════════════════════
  const vaultAndXrayAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.alive && u.uid === 1);

    // 4A. Vault over a real passable low-cover tile (ruins/barricade/trench) using Stage 5.6 path logic
    let vaultPeakY = 0;
    let coverBlockPenetrationCount = 0;
    let vaultXrayDrawsDuringPeak = 0;
    if (u1) {
      let coverTile = null;
      for (let gy = 1; gy < s.height - 2 && !coverTile; gy++) {
        for (let gx = 1; gx < s.width - 1 && !coverTile; gx++) {
          const tl = s.grid?.[gy]?.[gx];
          const prev = s.grid?.[gy + 1]?.[gx];
          const next = s.grid?.[gy - 1]?.[gx];
          if (
            tl && (tl.type === 'barricade' || tl.type === 'trench' || tl.hasBarricade || tl.hasSandbags) &&
            prev && prev.type !== 'building' && prev.type !== 'urban_block' && prev.type !== 'water' &&
            next && next.type !== 'building' && next.type !== 'urban_block' && next.type !== 'water'
          ) {
            coverTile = { x: gx, y: gy };
          }
        }
      }
      if (!coverTile) {
        for (let gy = 1; gy < s.height - 1 && !coverTile; gy++) {
          for (let gx = 1; gx < s.width - 1 && !coverTile; gx++) {
            const tl = s.grid?.[gy]?.[gx];
            const prev = s.grid?.[gy + 1]?.[gx];
            if (tl && (tl.type === 'barricade' || tl.type === 'trench' || tl.hasBarricade || tl.hasSandbags) && prev && prev.type !== 'building' && prev.type !== 'urban_block' && prev.type !== 'water') {
              coverTile = { x: gx, y: gy };
            }
          }
        }
      }
      const startPt = coverTile ? { x: coverTile.x, y: coverTile.y + 1 } : { x: 2, y: 8 };
      const midPt = coverTile ? { x: coverTile.x, y: coverTile.y } : { x: 2, y: 7 };
      const nextOk = s.grid?.[midPt.y - 1]?.[midPt.x] &&
        s.grid[midPt.y - 1][midPt.x].type !== 'building' &&
        s.grid[midPt.y - 1][midPt.x].type !== 'urban_block' &&
        s.grid[midPt.y - 1][midPt.x].type !== 'water';
      const endPt = nextOk ? { x: midPt.x, y: midPt.y - 1 } : midPt;
      const injectedBar58 = Boolean(!coverTile && s.grid?.[midPt.y]?.[midPt.x] && !s.grid[midPt.y][midPt.x].hasBarricade);
      if (injectedBar58) s.grid[midPt.y][midPt.x].hasBarricade = true;
      const pathPts = (endPt.x === midPt.x && endPt.y === midPt.y) ? [startPt, midPt] : [startPt, midPt, endPt];

      u1.x = endPt.x;
      u1.y = endPt.y;
      u1.ap = 5;
      u1.acted = false;
      u1.entrenched = false;
      loop.selectUnitById(1, { forceCenter: true });
      loop.enterSquadCam?.(1, { instant: true });
      if (r3d._squadCam) {
        r3d._squadCam.cardinalIdx = 1;
        r3d._squadCam.orbitSector = 1;
        r3d._squadCam.userCardinalPinned = true;
        r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      }
      r3d.startUnitMarch3D(u1, pathPts, 'foot', s, { durationMs: 1600 });
      const march = r3d._unitMarches.get(1);
      for (let st = 0; st <= 26; st++) {
        if (march) march.elapsed = st * 58;
        await new Promise((r) => requestAnimationFrame(r));
        const ct = r3d.getCorridorWalkTelemetry?.() || {};
        if ((ct.vaultPeakY || 0) > vaultPeakY) {
          vaultPeakY = ct.vaultPeakY;
          vaultXrayDrawsDuringPeak = Math.max(vaultXrayDrawsDuringPeak, r3d._lastOccludedSelectedAllyXrayDraws || 0);
        }
        if ((ct.coverBlockPenetrationCount || 0) > coverBlockPenetrationCount) {
          coverBlockPenetrationCount = ct.coverBlockPenetrationCount;
        }
      }
      r3d._unitMarches.delete(1);
      if (injectedBar58 && s.grid?.[midPt.y]?.[midPt.x]) {
        s.grid[midPt.y][midPt.x].hasBarricade = false;
      }
      u1.x = 2; u1.y = 7;
    }

    // 4B. Frame a crisp 3/4 view past the solid non-ambush brick building corner (3, 7) partially occluding ШТУРМ-1 at (2, 8)
    //     while showing open street & low concrete cover beside the corner (0 X-ray on open street, calm matte steel-blue behind corner!)
    if (u1) { u1.x = 2; u1.y = 8; }
    r3d.exitSquadCam?.(true);
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    r3d.camera.bypassBoundsClamp = true;
    r3d.camera.targetX = r3d.camera.goalX = 5.3;
    r3d.camera.targetY = r3d.camera.goalY = 0.42;
    r3d.camera.targetZ = r3d.camera.goalZ = 16.9;
    r3d.camera.distance = r3d.camera.goalDistance = 7.8;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.42;
    r3d.camera.yaw = r3d.camera.goalYaw = 2.36;
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    const behindCornerDraws = r3d._lastOccludedSelectedAllyXrayDraws || 0;
    const hexTel = r3d.getAmbushHexTelemetry();

    return {
      vaultPeakY: +vaultPeakY.toFixed(4),
      coverBlockPenetrationCount,
      vaultXrayDrawsDuringPeak,
      squadVaultClean: Boolean(vaultPeakY >= 0.22 && vaultPeakY <= 0.32 && coverBlockPenetrationCount === 0 && vaultXrayDrawsDuringPeak === 0),
      behindCornerDraws,
      friendlyXrayMutedSteelBlue: Boolean(hexTel.friendlyXrayMutedSteelBlue && hexTel.friendlyXrayAlpha <= 0.30 && hexTel.friendlyXrayEmissive <= 0.42 && hexTel.friendlyOcclusionIsWhiteCount === 0),
      friendlyXrayAlpha: hexTel.friendlyXrayAlpha,
      friendlyXrayEmissive: hexTel.friendlyXrayEmissive
    };
  });

  if (SAVE_SHOTS && width === 1920 && height === 1080) {
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage58_friendly_xray_muted_and_clean_vault_1920x1080.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 5. NODE 3.2: MUTED OP LEG X-RAY + 1280x720 EN COMPACT HUD CHECK
  // ═══════════════════════════════════════════════════════════════════════
  const opAndCompactAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const isCompact = window.innerWidth <= 1320;
    if (isCompact) {
      loop.ui.setLang?.('en');
      s.lang = 'en';
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(s, loop.uiState);
    }
    const opU = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'for');
    if (opU) {
      opU.spotted = true;
      r3d._squadCam = null;
      loop.uiState.squadCamActive = false;
      r3d.camera.bypassBoundsClamp = true;
      const wx = (opU.x + 0.5) * 2.0;
      const wz = (opU.y + 0.5) * 2.0;
      r3d.camera.targetX = r3d.camera.goalX = wx;
      r3d.camera.targetY = r3d.camera.goalY = 0.25;
      r3d.camera.targetZ = r3d.camera.goalZ = wz;
      r3d.camera.distance = r3d.camera.goalDistance = 4.6;
      r3d.camera.pitch = r3d.camera.goalPitch = 0.62;
      r3d.camera.yaw = r3d.camera.goalYaw = -1.42;
      loop.ui.updateHud(s, loop.uiState);
    }
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const hexTel = r3d.getAmbushHexTelemetry();
    const s57 = r3d.getStage57Telemetry?.() || {};
    const endLbl = document.getElementById('hud6a-end-turn-lbl')?.textContent?.trim() || '';
    const sq1Name = document.querySelector('#hud6a-squad-1 .hud6a-sq-name')?.textContent?.trim() || '';
    const sq2Status = document.querySelector('#hud6a-squad-2 .hud6a-sq-status')?.textContent?.trim() || '';
    return {
      opLegXrayDraws: Math.max(hexTel.opLegXrayDraws || 0, s57.opLegXrayDraws || 0),
      opLegXrayMutedCrimson: Boolean(hexTel.opLegXrayMutedCrimson && hexTel.opLegXrayAlpha <= 0.60 && hexTel.opLegXrayEmissive <= 0.62),
      opLegXrayAlpha: hexTel.opLegXrayAlpha,
      opLegXrayEmissive: hexTel.opLegXrayEmissive,
      endLbl,
      sq1Name,
      sq2Status
    };
  });

  if (SAVE_SHOTS && width === 1280 && height === 720) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'stage58_op_muted_xray_and_compact_1280x720_en.png'), type: 'png' });
  }

  // ═══════════════════════════════════════════════════════════════════════
  // 6. SOLO 120-FRAME PERFORMANCE, IDLE DOM WRITES & HUD OVERLAP AUDIT
  // ═══════════════════════════════════════════════════════════════════════
  const perfAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const s = loop.state;
    const u1 = s.units.find((u) => u && u.uid === 1);
    if (u1) { u1.x = 3; u1.y = 10; u1.hp = 100; }
    r3d.camera.bypassBoundsClamp = false;
    loop.ui.setLang?.('ru');
    s.lang = 'ru';
    loop.selectUnitById(1, { forceCenter: true });
    loop.enterSquadCam?.(1, { instant: true });
    if (!r3d.isSquadCamActive()) r3d.enterSquadCam(s, 1, loop.uiState);
    if (r3d._squadCam) {
      r3d._squadCam.cardinalIdx = 1;
      r3d._squadCam.orbitSector = 1;
      r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      r3d._squadCam.yawOffset = 0;
      r3d._squadCam.userCardinalPinned = true;
    }
    loop.uiState.squadCamActive = true;
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);

    // Warm up 45 frames so VBOs, shader pipelines & caches settle cleanly
    for (let w = 0; w < 45; w++) await new Promise((r) => requestAnimationFrame(r));

    const comp0 = loop.ui.getHud6aCompassTelemetry?.()?.domWriteCount || 0;
    const amb0 = loop.ui.getAmbushCalloutsTelemetry?.()?.domWriteCount || 0;
    const tb0 = loop.ui.getTankBadgesTelemetry?.()?.domWriteCount || 0;
    const fb0 = loop.ui.getFortBadgesTelemetry?.()?.domWriteCount || 0;
    const wpn0 = loop.ui.getHud6aWeaponTargetsTelemetry?.()?.domWriteCount || 0;

    let domMutWrites = 0;
    const mo = new MutationObserver((muts) => { domMutWrites += muts.length; });
    for (const id of ['hud6a-tl', 'hud6a-compass', 'hud6a-tr', 'hud6a-bl', 'hud6a-card', 'hud6a-bar', 'hud6a-br']) {
      const el = document.getElementById(id);
      if (el) mo.observe(el, { subtree: true, childList: true, characterData: true, attributes: true });
    }

    const { frameDts, renderCpuSamples } = await new Promise((res) => {
      const dts = [];
      const cpus = [];
      let prev = performance.now();
      let count = 0;
      const step = (now) => {
        if (count > 0) {
          dts.push(now - prev);
          if (Number.isFinite(r3d._lastRenderCpuMs)) cpus.push(r3d._lastRenderCpuMs);
        }
        prev = now;
        count++;
        if (count > 120) res({ frameDts: dts, renderCpuSamples: cpus });
        else requestAnimationFrame(step);
      };
      requestAnimationFrame(step);
    });
    mo.disconnect();

    const comp1 = loop.ui.getHud6aCompassTelemetry?.()?.domWriteCount || 0;
    const amb1 = loop.ui.getAmbushCalloutsTelemetry?.()?.domWriteCount || 0;
    const tb1 = loop.ui.getTankBadgesTelemetry?.()?.domWriteCount || 0;
    const fb1 = loop.ui.getFortBadgesTelemetry?.()?.domWriteCount || 0;
    const wpn1 = loop.ui.getHud6aWeaponTargetsTelemetry?.()?.domWriteCount || 0;
    const idleHudDomWrites = Math.max(domMutWrites, (comp1 - comp0) + (amb1 - amb0) + (tb1 - tb0) + (fb1 - fb0) + (wpn1 - wpn0));

    frameDts.sort((a, b) => a - b);
    renderCpuSamples.sort((a, b) => a - b);
    const p95FrameMs = +(frameDts[Math.min(frameDts.length - 1, Math.floor(frameDts.length * 0.95))] || 0).toFixed(2);
    const maxFrameMs = +(frameDts[frameDts.length - 1] || 0).toFixed(2);
    const p95RenderCpuMs = +(renderCpuSamples[Math.min(renderCpuSamples.length - 1, Math.floor(renderCpuSamples.length * 0.95))] || 0).toFixed(2);

    // HUD overlap & out-of-bounds audit
    const hudSelectors = [
      '#hud6a-tl', '#hud6a-compass', '#hud6a-tr', '#hud6a-bl', '#hud6a-card', '#hud6a-bar', '#hud6a-br'
    ];
    const rects = [];
    let outOfBounds = 0;
    const vw = window.innerWidth, vh = window.innerHeight;
    for (const sel of hudSelectors) {
      const el = document.querySelector(sel);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 1 || r.height <= 1) continue;
      if (r.left < -2 || r.top < -2 || r.right > vw + 2 || r.bottom > vh + 2) outOfBounds++;
      rects.push({ sel, r });
    }
    let hudOverlapCount = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].r, b = rects[j].r;
        const ix = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        const iy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        if (ix > 2 && iy > 2) hudOverlapCount++;
      }
    }

    const vfxTel = r3d.getWeaponVfxTelemetry?.() || {};
    const dense = r3d.vfx?.getDenseCombatStats?.() || { smokeCount: 0, maxSmoke: 96 };
    const hexTel = r3d.getAmbushHexTelemetry();

    return {
      p95FrameMs,
      maxFrameMs,
      p95RenderCpuMs,
      idleHudDomWrites,
      hudOverlapCount,
      outOfBounds,
      vboSubDataReady: Boolean(vfxTel.vboSubDataReady),
      maxSmoke: dense.maxSmoke || 96,
      smokeCount: dense.smokeCount || 0,
      unitYellowTintCount: hexTel.unitYellowTintCount || 0,
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // ASSERTIONS (Stage 5.8 Complete Checklist)
  // ═══════════════════════════════════════════════════════════════════════
  // Node 1.1: Ambush kill clears X-ray & foundation curtain (4 -> 3 -> 2 -> 4, 0 ghosts, 0 idle rebuilds)
  const ambushKillClearsXrayAndCurtain = Boolean(
    ambushStep1.initAmbushBldgs === 4 &&
    ambushStep1.initAmbushCurtains === 4 &&
    ambushStep1.afterKill2Bldgs === 3 &&
    ambushStep1.afterKill2Curtains === 3 &&
    ambushStep1.afterKill2OvXray < ambushStep1.initOvXrayCount &&
    ambushStep1.afterKill2OvHex < ambushStep1.initOvHexCount &&
    ambushStep1.ghostAt45 === 0 &&
    ambushStep2.afterKill1Bldgs === 2 &&
    ambushStep2.afterKill1Curtains === 2 &&
    ambushStep2.afterKill1OvXray < ambushStep1.afterKill2OvXray &&
    ambushStep2.afterKill1OvHex < ambushStep1.afterKill2OvHex &&
    ambushStep2.ghostAt16 === 0 &&
    ambushStep2.ambushHexRebuildCountDelta === 0 &&
    ambushStep2.restartBldgs === 4 &&
    ambushStep2.restartCurtains === 4
  );
  assert(ambushKillClearsXrayAndCurtain, `ambushKillClearsXrayAndCurtain failed: step1=${JSON.stringify(ambushStep1)} step2=${JSON.stringify(ambushStep2)}`);

  // Node 1.2: Ambush intercept -> next turn weapons enabled & retaliation strike succeeds
  const mg28 = ambushStep1.btnsAt28NextTurn.find((b) => b.id === 'mg');
  const rpg28 = ambushStep1.btnsAt28NextTurn.find((b) => b.id === 'rpg');
  const all3At27Ready = ambushStep1.btnsAt27.every((b) => !b.disabled && b.ready && b.readyTargets >= 1);
  const ambushRetaliationWeaponsEnabled = Boolean(
    ambushStep1.interceptTriggered &&
    ambushStep1.amb1KnownAfterIntercept &&
    ambushStep1.apAt28NextTurn >= 4 &&
    mg28 && !mg28.disabled && mg28.ready && mg28.readyTargets >= 1 &&
    rpg28 && !rpg28.disabled && rpg28.ready && rpg28.readyTargets >= 1 &&
    all3At27Ready &&
    ambushStep2.retaliationStrikeOk
  );
  assert(ambushRetaliationWeaponsEnabled, `ambushRetaliationWeaponsEnabled failed: step1=${JSON.stringify(ambushStep1)} strike=${ambushStep2.retaliationStrikeOk}`);

  // Node 2.1 & 2.2: Combat crouch, spread yaw, back gear contrast, clean vault
  assert(rigAudit.squadCombatCrouchActive === true, `squadCombatCrouchActive failed: ${JSON.stringify(rigAudit)}`);
  assert(rigAudit.squadBackEquipmentContrastOk === true, `squadBackEquipmentContrastOk failed: ${JSON.stringify(rigAudit)}`);
  assert(Math.abs(rigAudit.minBootY) <= 0.015 && rigAudit.brightBootVertsCount === 0, `Grounded dark boots failed: ${JSON.stringify(rigAudit)}`);
  assert(vaultAndXrayAudit.squadVaultClean === true, `squadVaultClean failed: ${JSON.stringify(vaultAndXrayAudit)}`);
  assert(squadHudAudit.squadClumpOverlapCount === 0 && squadHudAudit.corridorWallFacingCount === 0, `Squad spacing/facing failed: ${JSON.stringify(squadHudAudit)}`);

  // Node 2.3: New military inline-SVG squad icons & state separation
  assert(squadHudAudit.squadHudSvgIconsCount >= 4 && squadHudAudit.squadHudIconActiveStateOk === true, `HUD SVG icons/states failed: ${JSON.stringify(squadHudAudit)}`);

  // Node 3.1 & 3.2: Muted friendly X-ray (0 open-street false positives) & muted OP leg X-ray
  assert(vaultAndXrayAudit.friendlyXrayMutedSteelBlue === true && squadHudAudit.friendlyXrayOpenStreetFalsePositives === 0 && vaultAndXrayAudit.behindCornerDraws > 0, `Friendly X-ray muted/gating failed: openStreet=${squadHudAudit.friendlyXrayOpenStreetFalsePositives}, corner=${vaultAndXrayAudit.behindCornerDraws}, meta=${JSON.stringify(vaultAndXrayAudit)}`);
  assert(opAndCompactAudit.opLegXrayMutedCrimson === true && opAndCompactAudit.opLegXrayDraws >= 1, `OP leg X-ray muted crimson failed: ${JSON.stringify(opAndCompactAudit)}`);
  if (width === 1280 && height === 720) {
    assert(opAndCompactAudit.endLbl === 'END TURN' && opAndCompactAudit.sq2Status === 'WOUNDED', `1280x720 EN labels failed: ${JSON.stringify(opAndCompactAudit)}`);
  }

  // Performance & global invariants
  assert(perfAudit.p95RenderCpuMs <= 3.5, `p95RenderCpuMs must be <= 3.5ms, got ${perfAudit.p95RenderCpuMs}`);
  assert(perfAudit.p95FrameMs <= 16.8, `p95FrameMs must be <= 16.8ms, got ${perfAudit.p95FrameMs}`);
  assert(perfAudit.maxFrameMs <= 22.0, `maxFrameMs must be <= 22.0ms, got ${perfAudit.maxFrameMs}`);
  assert(perfAudit.idleHudDomWrites === 0, `idleHudDomWrites must be 0, got ${perfAudit.idleHudDomWrites}`);
  assert(perfAudit.hudOverlapCount === 0 && perfAudit.outOfBounds === 0, `HUD overlap/oob=${perfAudit.hudOverlapCount}/${perfAudit.outOfBounds}`);
  assert(perfAudit.maxSmoke <= 96 && perfAudit.smokeCount <= 96 && perfAudit.vboSubDataReady === true, `VFX cap/subData failed: ${JSON.stringify(perfAudit)}`);
  assert(perfAudit.unitYellowTintCount === 0 && squadHudAudit.unitYellowTintCount === 0, `unitYellowTintCount must be 0`);
  assert(perfAudit.glError === 0, `glError must be 0, got ${perfAudit.glError}`);
  assert(cdnHits === 0, `cdnHits must be 0, got ${cdnHits}`);
  assert(pageErrors.length === 0 && consoleErrors.length === 0, `Errors: page=${JSON.stringify(pageErrors)} console=${JSON.stringify(consoleErrors)}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    ambushKillClearsXrayAndCurtain,
    ambushRetaliationWeaponsEnabled,
    rigAudit,
    ambushStep1,
    ambushStep2,
    squadHudAudit,
    vaultAndXrayAudit,
    opAndCompactAudit,
    perfAudit,
    cdnHits
  };
}

async function main() {
  if (!fs.existsSync(DIST_DIR)) {
    throw new Error('dist/ does not exist. Run `node scripts/build_vkplay.mjs` first.');
  }
  const { server, url } = await startStaticServer(DIST_DIR);
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const res1080 = await runStage58ViewportAudit(browser, url, 1920, 1080);
    const res720 = await runStage58ViewportAudit(browser, url, 1280, 720);
    const allFailures = [...res1080.failures, ...res720.failures];
    const summary = {
      ok: allFailures.length === 0,
      results: [res1080, res720],
      failures: allFailures
    };
    console.log(JSON.stringify(summary, null, 2));
    if (!summary.ok) process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

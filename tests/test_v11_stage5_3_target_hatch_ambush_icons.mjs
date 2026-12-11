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
const SHOT_DIR = process.env.STAGE53_SHOT_DIR || path.join(ROOT, 'tmp', 'stage53_shots');
const SAVE_SHOTS = process.env.STAGE53_SKIP_SHOTS !== '1';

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

async function runStage53ViewportAudit(browser, url, width, height) {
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

  const startFreshDemo = async (lang = 'ru') => {
    await page.evaluate((targetLang) => {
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
      loop.ui.setLang?.(targetLang);
      loop.state.lang = targetLang;
      const r3d = loop.renderer.renderer3d;
      r3d.exitSquadCam?.();
      r3d._squadCam = null;
      loop.uiState.squadCamActive = false;
      loop._recomputeHighlights();
      loop.ui.invalidateHud6aCache?.();
      loop.ui.updateHud(loop.state, loop.uiState);
    }, lang);
    await page.waitForTimeout(320);
  };

  await startFreshDemo('ru');

  const failures = [];
  const assert = (cond, msg) => {
    if (!cond) failures.push(`[${vpTag}] ${msg}`);
  };

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 1: TARGET GROUND HATCHING (VAR D), READY WEAPON CARDS & GRAPHITE END TURN
  // ═══════════════════════════════════════════════════════════════════════
  const node1Audit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    const tnk = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');

    // Place Squad 1 at (2, 5) — distance 3 from tank at (2, 2), clear LOS along Street 1!
    // Temporarily move aside adjacent ambushers (1, 6) & (4, 5) during Node 1 isolated tank check
    // so ONLY Tank (dist 3) is in range: Rifle (max 3) & RPG (max 3) -> ЦЕЛЬ: 1 / TGT: 1, Grenade (max 2) -> neutral gray!
    const amb16 = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.x === 1 && u.y === 6);
    const amb45 = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.x === 4 && u.y === 5);
    if (amb16) amb16.alive = false;
    if (amb45) amb45.alive = false;

    u1.x = 2; u1.y = 5; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.ammo = 6;
    if (tnk) { tnk.hp = tnk.maxHp; tnk.alive = true; }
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
    loop.setAssaultWeaponMode('rpg');
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 14; f++) await new Promise((r) => requestAnimationFrame(r));

    const hatchInRange = r3d.getTargetHatchTelemetry();
    const wCardsRu = ['mg', 'grenade', 'rpg'].map((id) => {
      const btn = document.getElementById(`hud6a-w-${id}`);
      const tgt = document.getElementById(`hud6a-w-${id}-tgt`);
      const cs = btn ? getComputedStyle(btn) : null;
      return {
        id,
        readyCls: Boolean(btn?.classList.contains('is-target-ready')),
        readyTargets: Number(btn?.dataset.readyTargets || 0),
        badgeVisible: Boolean(tgt && !tgt.classList.contains('hidden')),
        badgeText: (tgt?.textContent || '').trim(),
        borderLeftWidth: cs?.borderLeftWidth || ''
      };
    });

    // Check End Turn button base state (AP > 0 -> calm graphite, NOT red, NO .is-turn-ready)
    const parseRgb = (str) => {
      const m = String(str || '').match(/rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)/i);
      return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : [0, 0, 0];
    };
    const endBtn = document.getElementById('hud6a-end-turn');
    const endCsBase = endBtn ? getComputedStyle(endBtn) : null;
    const baseRgb = parseRgb(endCsBase?.backgroundColor);
    const endTurnBaseIsGraphite = Boolean(
      endBtn &&
      !endBtn.classList.contains('is-turn-ready') &&
      baseRgb[0] < 80 &&
      baseRgb[1] < 85 &&
      baseRgb[2] < 95 &&
      (baseRgb[0] - baseRgb[2]) <= 12
    );

    // Check End Turn accent ONLY when ALL alive mobile player squads have 0 AP
    const savedAp = [];
    for (const u of s.units) {
      if (u && u.alive && u.team === 'player') savedAp.push([u, u.ap]);
    }
    // Leave one squad with AP > 0 -> must still NOT have .is-turn-ready
    for (let i = 0; i < savedAp.length; i++) {
      savedAp[i][0].ap = i === savedAp.length - 1 ? 2 : 0;
    }
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    const accentWithOneApLeft = Boolean(endBtn?.classList.contains('is-turn-ready'));

    // Set ALL alive squads to 0 AP -> .is-turn-ready MUST turn on & background becomes warm accent
    for (let i = 0; i < savedAp.length; i++) savedAp[i][0].ap = 0;
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const accentAtZeroAp = Boolean(endBtn?.classList.contains('is-turn-ready'));
    const zeroApRgb = parseRgb(getComputedStyle(endBtn)?.backgroundColor);
    const hatchAtZeroAp = r3d.getTargetHatchTelemetry();

    // Restore APs and test out-of-range (Grenade at dist 3 -> 0 hatch, and RPG at dist 4 -> 0 hatch)
    for (const [u, ap] of savedAp) u.ap = ap;
    loop.setAssaultWeaponMode('grenade');
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const hatchGrenDist3 = r3d.getTargetHatchTelemetry();

    u1.x = 2; u1.y = 6; // dist 4 from tank at (2, 2)
    loop.setAssaultWeaponMode('rpg');
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const hatchRpgDist4 = r3d.getTargetHatchTelemetry();

    // Move back to (2, 5) with RPG selected for screenshot & EN check
    u1.x = 2; u1.y = 5; u1.ap = 5; u1.acted = false; u1.attacked = false;
    loop.setAssaultWeaponMode('rpg');
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));

    return {
      hatchInRange,
      hatchAtZeroAp,
      hatchGrenDist3,
      hatchRpgDist4,
      wCardsRu,
      baseRgb,
      zeroApRgb,
      endTurnBaseIsGraphite,
      endTurnAccentOnlyAtZeroAp: !accentWithOneApLeft && accentAtZeroAp && zeroApRgb[0] > baseRgb[0] + 40
    };
  });

  if (SAVE_SHOTS && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage53_tank_hatch_rpg_ready_graphite_endturn_1920x1080.png'),
      type: 'png'
    });
  }

  // Verify EN badge parity on weapon cards («TGT: 1») while tank is in range at (2, 5)
  const enWeaponAudit = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    loop.ui.setLang?.('en');
    loop.state.lang = 'en';
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
    for (let f = 0; f < 8; f++) await new Promise((r) => requestAnimationFrame(r));
    const mgTgt = (document.getElementById('hud6a-w-mg-tgt')?.textContent || '').trim();
    const rpgTgt = (document.getElementById('hud6a-w-rpg-tgt')?.textContent || '').trim();
    const grenHidden = Boolean(document.getElementById('hud6a-w-grenade-tgt')?.classList.contains('hidden'));
    const endLblEn = (document.getElementById('hud6a-end-turn-lbl')?.textContent || '').trim();
    const endIsGraphiteEn = !document.getElementById('hud6a-end-turn')?.classList.contains('is-turn-ready');
    return { mgTgt, rpgTgt, grenHidden, endLblEn, endIsGraphiteEn };
  });

  // Check HUD bounds & zero overlaps in 1280x720 EN + capture Shot 4
  const hudEnLayout = await page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const zoneIds = ['hud6a-tc', 'hud6a-compass', 'hud6a-tr', 'hud6a-bl', 'hud6a-bc', 'hud6a-br'];
    const rects = {};
    let outOfBounds = 0;
    let hudOverlapCount = 0;
    for (const id of zoneIds) {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) continue;
      const r = el.getBoundingClientRect();
      if (r.width <= 0 || r.height <= 0) continue;
      rects[id] = r;
      if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) outOfBounds++;
    }
    const keys = Object.keys(rects);
    for (let i = 0; i < keys.length; i++) {
      for (let j = i + 1; j < keys.length; j++) {
        const a = rects[keys[i]];
        const b = rects[keys[j]];
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 0.5 && oy > 0.5) hudOverlapCount++;
      }
    }
    return { outOfBounds, hudOverlapCount };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 2: FORTIFIED AMBUSH FIRING WINDOW (VAR 3) + CALLOUT PLAQUE + ZERO GIANT HEX
  // ═══════════════════════════════════════════════════════════════════════
  const ambushWindowAudit = await page.evaluate(async (langNow) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    // Restore all ambush garrisons so all 4 fortified windows & roofs are active for Node 2!
    for (const eu of s.units) {
      if (eu && eu.team === 'enemy' && eu.typeId === 'inf') {
        eu.alive = true;
        eu.hp = eu.maxHp || 100;
      }
    }
    loop.ui.setLang?.(langNow);
    s.lang = langNow;
    const u1 = s.units.find((u) => u && u.uid === 1);
    // Position Squad 1 at (2, 7) on Street 1 facing North toward fortified 2nd-floor ambush window on (1, 6)!
    u1.x = 2; u1.y = 7; u1.ap = 5; u1.acted = false; u1.attacked = false; u1.ammo = 6;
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
    loop.setAssaultWeaponMode('rpg');
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 16; f++) await new Promise((r) => requestAnimationFrame(r));

    const hexTel = r3d.getAmbushHexTelemetry();
    const calloutTel = loop.ui.getAmbushCalloutsTelemetry();
    const visibleTags = Array.from(document.querySelectorAll('#hud6a-ambush-callouts .hud6a-ambush-tag:not(.hidden)'));
    const tagLabels = visibleTags.map((el) => (el.querySelector('.hud6a-ambush-lbl')?.textContent || '').trim());
    const tagSvgs = visibleTags.filter((el) => Boolean(el.querySelector('svg.hud6a-ambush-ico'))).length;

    // Check ambush callout tags do NOT overlap any HUD zone
    const hudZones = ['hud6a-tc', 'hud6a-compass', 'hud6a-tr', 'hud6a-bl', 'hud6a-bc', 'hud6a-br']
      .map((id) => document.getElementById(id))
      .filter((el) => el && !el.classList.contains('hidden'))
      .map((el) => el.getBoundingClientRect());
    let ambushCalloutOverlap = 0;
    for (const tag of visibleTags) {
      const tr = tag.getBoundingClientRect();
      for (const hr of hudZones) {
        const ox = Math.min(tr.right, hr.right) - Math.max(tr.left, hr.left);
        const oy = Math.min(tr.bottom, hr.bottom) - Math.max(tr.top, hr.top);
        if (ox > 0.5 && oy > 0.5) ambushCalloutOverlap++;
      }
    }

    return {
      facadeGiantHexCount: hexTel.facadeGiantHexCount,
      ambushXrayBuildingsCount: hexTel.ambushXrayBuildingsCount,
      ambushXraySoldiersCount: hexTel.ambushXraySoldiersCount,
      ambushFoundationCurtainCount: hexTel.ambushFoundationCurtainCount,
      yellowAmbushFrameCount: hexTel.yellowAmbushFrameCount,
      ambushFortifiedWindowsCount: hexTel.ambushFortifiedWindowsCount,
      ambushWindowSolidVerts: hexTel.ambushWindowSolidVerts,
      ambushRoofBuildingsCount: hexTel.ambushRoofBuildingsCount,
      roofStyle: hexTel.roofStyle,
      calloutVisibleCount: calloutTel.visibleCount,
      calloutLabelText: calloutTel.labelText,
      tagLabels,
      tagSvgs,
      ambushCalloutOverlap
    };
  }, width === 1280 ? 'en' : 'ru');

  if (SAVE_SHOTS && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage53_ambush_fortified_window_var3_1920x1080.png'),
      type: 'png'
    });
  }
  if (SAVE_SHOTS && width === 1280) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage53_compact_hud_en_1280x720.png'),
      type: 'png'
    });
  }

  // Also test RU <-> EN switch for AMBUSH plaque text
  const ambushPlaqueOtherLang = await page.evaluate(async (otherLang) => {
    const loop = window.__gzLoop;
    loop.ui.setLang?.(otherLang);
    loop.state.lang = otherLang;
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const tel = loop.ui.getAmbushCalloutsTelemetry();
    return { lang: otherLang, labelText: tel.labelText, visibleCount: tel.visibleCount };
  }, width === 1280 ? 'ru' : 'en');

  // ═══════════════════════════════════════════════════════════════════════
  // 120-FRAME IDLE PERF & ZERO IDLE HUD DOM WRITES (WITH ACTIVE HATCH + AMBUSH WINDOW!)
  // ═══════════════════════════════════════════════════════════════════════
  const idlePerfAndDom = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u1 = s.units.find((u) => u && u.uid === 1);
    // Position at (2, 7) with ambush window in frame & valid RPG target in range
    u1.x = 2; u1.y = 7; u1.ap = 5; u1.acted = false; u1.attacked = false;
    loop.setAssaultWeaponMode('rpg');
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 16; f++) await new Promise((r) => requestAnimationFrame(r));

    const rbStart = r3d.getAmbushHexTelemetry().ambushHexRebuildCount || 0;
    const compassDom0 = loop.ui.getCompassTelemetry().domWriteCount || 0;
    const ambushDom0 = loop.ui.getAmbushCalloutsTelemetry().domWriteCount || 0;
    const wpnDom0 = loop.ui.getHud6aWeaponTargetsTelemetry().domWriteCount || 0;

    let idleHudDomWrites = 0;
    const hudRoot = document.getElementById('hud-6a');
    const mo = new MutationObserver((muts) => {
      idleHudDomWrites += muts.length;
    });
    if (hudRoot) {
      mo.observe(hudRoot, { subtree: true, childList: true, attributes: true, characterData: true });
    }

    const dts = [];
    let prev = 0;
    for (let i = 0; i < 126; i++) {
      const ts = await new Promise((r) => requestAnimationFrame(r));
      if (prev > 0 && i >= 6) dts.push(ts - prev);
      prev = ts;
    }
    mo.disconnect();
    dts.sort((a, b) => a - b);

    const rbEnd = r3d.getAmbushHexTelemetry().ambushHexRebuildCount || 0;
    const compassDom1 = loop.ui.getCompassTelemetry().domWriteCount || 0;
    const ambushDom1 = loop.ui.getAmbushCalloutsTelemetry().domWriteCount || 0;
    const wpnDom1 = loop.ui.getHud6aWeaponTargetsTelemetry().domWriteCount || 0;
    const dense = r3d.vfx?.getDenseCombatStats?.() || { smokeCount: 0, maxSmoke: 96 };
    const vfxTel = r3d.getWeaponVfxTelemetry?.() || {};
    const scTel = r3d.getSquadCamTelemetry?.() || {};

    return {
      samples: dts.length,
      p95FrameMs: +dts[Math.min(dts.length - 1, Math.floor(dts.length * 0.95))].toFixed(2),
      maxFrameMs: +dts[dts.length - 1].toFixed(2),
      idleHudDomWrites,
      compassDomDelta: compassDom1 - compassDom0,
      ambushDomDelta: ambushDom1 - ambushDom0,
      wpnDomDelta: wpnDom1 - wpnDom0,
      ambushHexRebuildCountDelta: rbEnd - rbStart,
      vboSubDataReady: Boolean(vfxTel.vboSubDataReady),
      maxSmoke: dense.maxSmoke || 96,
      smokeCount: dense.smokeCount || 0,
      unitYellowTintCount: r3d.getAmbushHexTelemetry().unitYellowTintCount || 0,
      yellowTileEdgeBarCount: scTel.yellowTileEdgeBarCount ?? 0,
      idleArrows: Number(loop.renderer._lastAimArrowDraws || 0),
      glError: r3d.gl ? r3d.gl.getError() : -1
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // NODE 2C + NODE 3: OVERVIEW ROOF CORNERS (4 -> 3 -> 4) & UNIT SILHOUETTES
  // ═══════════════════════════════════════════════════════════════════════
  const overviewAndLifecycle = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    loop.ui.setLang?.('ru');
    s.lang = 'ru';
    r3d.exitSquadCam?.();
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    loop.uiState.spectatorRevealAll = true;
    r3d.camera.bypassBoundsClamp = false;
    r3d.camera.targetX = r3d.camera.goalX = 13.8;
    r3d.camera.targetY = r3d.camera.goalY = 0.0;
    r3d.camera.targetZ = r3d.camera.goalZ = 11.4;
    r3d.camera.yaw = r3d.camera.goalYaw = 0.0;
    r3d.camera.pitch = r3d.camera.goalPitch = 0.86;
    r3d.camera.distance = r3d.camera.goalDistance = 23.0;
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState);
    for (let f = 0; f < 14; f++) await new Promise((r) => requestAnimationFrame(r));

    const hexInit = r3d.getAmbushHexTelemetry();
    const sk = r3d.getInfantrySkeletonTelemetry?.() || {};
    const ms = loop.renderer._lastUnitMarkerStats || {
      unitTypeIconsCount: 0,
      iconTypesCovered: [],
      natoBoxIconCount: 99,
      silhouetteIconTypesCount: 0,
      iconStyle: 'unknown'
    };
    const hudPortraitSilhouettes = document.querySelectorAll('#hud6a-bl .hud6a-sq-portrait-svg[data-icon-style="silhouette"]').length;

    return {
      roofInit: hexInit.ambushRoofBuildingsCount,
      winInit: hexInit.ambushXrayBuildingsCount,
      curtainInit: hexInit.ambushFoundationCurtainCount,
      bldgInit: hexInit.ambushHexBuildingsCount,
      facadeGiantHexCount: hexInit.facadeGiantHexCount,
      roofStyle: hexInit.roofStyle,
      floatingObjectsCount: sk.floatingCount || 0,
      natoBoxIconCount: ms.natoBoxIconCount ?? 99,
      silhouetteIconTypesCount: ms.silhouetteIconTypesCount ?? 0,
      iconTypesCovered: [...(ms.iconTypesCovered || [])],
      iconStyle: ms.iconStyle || 'unknown',
      hudPortraitSilhouettes
    };
  });

  if (SAVE_SHOTS && width === 1920) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({
      path: path.join(SHOT_DIR, 'stage53_overview_roof_corners_and_silhouettes_1920x1080.png'),
      type: 'png'
    });
  }

  // Neutralize 1 ambush house (4 -> 3) & restart (3 -> 4)
  const lifecycle = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const amb1 = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'inf' && u.x === 1 && u.y === 6);
    if (amb1) {
      amb1.hp = 0;
      amb1.alive = false;
    }
    for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterNeutralize = r3d.getAmbushHexTelemetry();
    const roofAfterNeutralize = afterNeutralize.ambushRoofBuildingsCount;
    const winAfterNeutralize = afterNeutralize.ambushXrayBuildingsCount;
    const curtainAfterNeutralize = afterNeutralize.ambushFoundationCurtainCount;

    // Restart match and verify all 4 ambush X-ray houses + curtains + roofs restore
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
    r3d.exitSquadCam?.();
    r3d._squadCam = null;
    loop.uiState.squadCamActive = false;
    loop._recomputeHighlights();
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(loop.state, loop.uiState);
    for (let f = 0; f < 12; f++) await new Promise((r) => requestAnimationFrame(r));
    const afterRestart = r3d.getAmbushHexTelemetry();
    return {
      roofAfterNeutralize,
      winAfterNeutralize,
      curtainAfterNeutralize,
      roofAfterRestart: afterRestart.ambushRoofBuildingsCount,
      winAfterRestart: afterRestart.ambushXrayBuildingsCount,
      curtainAfterRestart: afterRestart.ambushFoundationCurtainCount
    };
  });

  // ═══════════════════════════════════════════════════════════════════════
  // ASSERTIONS
  // ═══════════════════════════════════════════════════════════════════════
  const mgCardRu = node1Audit.wCardsRu.find((c) => c.id === 'mg');
  const grenCardRu = node1Audit.wCardsRu.find((c) => c.id === 'grenade');
  const rpgCardRu = node1Audit.wCardsRu.find((c) => c.id === 'rpg');

  const readyWeaponBadgeRuEnOk = Boolean(
    mgCardRu?.readyCls && mgCardRu?.badgeVisible && /^ЦЕЛЬ:\s*1$/.test(mgCardRu.badgeText) &&
    rpgCardRu?.readyCls && rpgCardRu?.badgeVisible && /^ЦЕЛЬ:\s*1$/.test(rpgCardRu.badgeText) &&
    !grenCardRu?.readyCls && !grenCardRu?.badgeVisible &&
    /^TGT:\s*1$/.test(enWeaponAudit.mgTgt) &&
    /^TGT:\s*1$/.test(enWeaponAudit.rpgTgt) &&
    enWeaponAudit.grenHidden &&
    enWeaponAudit.endLblEn === 'END TURN'
  );

  assert(node1Audit.hatchInRange.targetHatchActiveCount >= 1, `Expected targetHatchActiveCount>=1 for tank in RPG range, got ${JSON.stringify(node1Audit.hatchInRange)}`);
  assert(node1Audit.hatchInRange.outOfRangeTargetHatchCount === 0, `Expected outOfRangeTargetHatchCount===0, got ${node1Audit.hatchInRange.outOfRangeTargetHatchCount}`);
  assert(node1Audit.hatchAtZeroAp.targetHatchActiveCount === 0, `Expected 0 target hatch at 0 AP, got ${node1Audit.hatchAtZeroAp.targetHatchActiveCount}`);
  assert(node1Audit.hatchGrenDist3.targetHatchActiveCount === 0, `Expected 0 target hatch for Grenade at dist 3, got ${node1Audit.hatchGrenDist3.targetHatchActiveCount}`);
  assert(node1Audit.hatchRpgDist4.targetHatchActiveCount === 0, `Expected 0 target hatch for RPG at dist 4, got ${node1Audit.hatchRpgDist4.targetHatchActiveCount}`);
  assert(readyWeaponBadgeRuEnOk, `Ready weapon badge RU/EN check failed: ru=${JSON.stringify(node1Audit.wCardsRu)}, en=${JSON.stringify(enWeaponAudit)}`);
  assert(node1Audit.endTurnBaseIsGraphite === true, `endTurnBaseIsGraphite must be true, baseRgb=${JSON.stringify(node1Audit.baseRgb)}`);
  assert(node1Audit.endTurnAccentOnlyAtZeroAp === true, `endTurnAccentOnlyAtZeroAp must be true, baseRgb=${JSON.stringify(node1Audit.baseRgb)}, zeroApRgb=${JSON.stringify(node1Audit.zeroApRgb)}`);

  assert(ambushWindowAudit.facadeGiantHexCount === 0, `facadeGiantHexCount must be 0, got ${ambushWindowAudit.facadeGiantHexCount}`);
  // Stage 5.6 sync: yellow window frames & DOM text plaques replaced by 2nd-floor red X-ray fighters + fading red foundation curtain
  assert(ambushWindowAudit.yellowAmbushFrameCount === 0 && ambushWindowAudit.calloutVisibleCount === 0, `Stage 5.6 ambush must have 0 yellow frames & 0 text callouts, got ${JSON.stringify(ambushWindowAudit)}`);
  assert(ambushWindowAudit.ambushXrayBuildingsCount === 0 && ambushWindowAudit.ambushXraySoldiersCount === 0 && ambushWindowAudit.ambushFoundationCurtainCount === 4, `Expected 0 exterior ambush X-ray silhouettes (Stage 5.16c) & 4 foundation curtains, got ${JSON.stringify(ambushWindowAudit)}`);
  assert(ambushWindowAudit.ambushCalloutOverlap === 0, `Ambush callout overlapped HUD: ${ambushWindowAudit.ambushCalloutOverlap}`);
  assert(ambushPlaqueOtherLang.visibleCount === 0, `Stage 5.6 ambush text callouts must stay hidden across RU/EN switch, got ${JSON.stringify(ambushPlaqueOtherLang)}`);

  assert(overviewAndLifecycle.roofInit === 4 && overviewAndLifecycle.winInit === 0 && overviewAndLifecycle.curtainInit === 4, `Expected 4 initial ambush roofs & curtains (0 exterior X-ray), got ${overviewAndLifecycle.roofInit}/${overviewAndLifecycle.winInit}/${overviewAndLifecycle.curtainInit}`);
  assert(overviewAndLifecycle.roofStyle === 'corners_perimeter', `Expected roofStyle==='corners_perimeter', got ${overviewAndLifecycle.roofStyle}`);
  assert(lifecycle.roofAfterNeutralize === 3 && lifecycle.winAfterNeutralize === 0 && lifecycle.curtainAfterNeutralize === 3, `Expected 4->3 on ambush neutralize, got roof=${lifecycle.roofAfterNeutralize}, xray=${lifecycle.winAfterNeutralize}, curtain=${lifecycle.curtainAfterNeutralize}`);
  assert(lifecycle.roofAfterRestart === 4 && lifecycle.winAfterRestart === 0 && lifecycle.curtainAfterRestart === 4, `Expected 3->4 on restart, got roof=${lifecycle.roofAfterRestart}, xray=${lifecycle.winAfterRestart}, curtain=${lifecycle.curtainAfterRestart}`);
  assert(overviewAndLifecycle.floatingObjectsCount === 0, `floatingObjectsCount must be 0, got ${overviewAndLifecycle.floatingObjectsCount}`);

  assert(overviewAndLifecycle.natoBoxIconCount === 0, `natoBoxIconCount must be 0, got ${overviewAndLifecycle.natoBoxIconCount}`);
  assert(overviewAndLifecycle.silhouetteIconTypesCount >= 4, `silhouetteIconTypesCount must be >= 4, got ${overviewAndLifecycle.silhouetteIconTypesCount}`);
  for (const reqType of ['infantry', 'tank', 'mortar', 'fpv']) {
    assert(overviewAndLifecycle.iconTypesCovered.includes(reqType), `iconTypesCovered missing '${reqType}': ${JSON.stringify(overviewAndLifecycle.iconTypesCovered)}`);
  }
  assert(overviewAndLifecycle.hudPortraitSilhouettes === 4, `Expected 4 HUD squad silhouette portraits, got ${overviewAndLifecycle.hudPortraitSilhouettes}`);

  assert(hudEnLayout.hudOverlapCount === 0 && hudEnLayout.outOfBounds === 0, `HUD overlap/oob: ${JSON.stringify(hudEnLayout)}`);
  assert(idlePerfAndDom.idleHudDomWrites === 0, `idleHudDomWrites must be 0, got ${idlePerfAndDom.idleHudDomWrites} (compass=${idlePerfAndDom.compassDomDelta}, ambush=${idlePerfAndDom.ambushDomDelta}, wpn=${idlePerfAndDom.wpnDomDelta})`);
  assert(idlePerfAndDom.p95FrameMs <= 17.0, `p95FrameMs must be <= 17.0ms, got ${idlePerfAndDom.p95FrameMs}`);
  assert(idlePerfAndDom.ambushHexRebuildCountDelta === 0, `ambushHexRebuildCountDelta must be 0, got ${idlePerfAndDom.ambushHexRebuildCountDelta}`);
  assert(idlePerfAndDom.vboSubDataReady === true, `vboSubDataReady must be true`);
  assert(idlePerfAndDom.maxSmoke <= 96 && idlePerfAndDom.smokeCount <= 96, `Smoke cap exceeded: ${idlePerfAndDom.smokeCount}/${idlePerfAndDom.maxSmoke}`);
  assert(idlePerfAndDom.unitYellowTintCount === 0, `unitYellowTintCount must be 0`);
  assert(idlePerfAndDom.yellowTileEdgeBarCount === 0, `yellowTileEdgeBarCount must be 0`);
  assert(idlePerfAndDom.idleArrows === 0, `idleArrows must be 0`);
  assert(idlePerfAndDom.glError === 0, `glError must be 0, got ${idlePerfAndDom.glError}`);
  assert(cdnHits === 0, `cdnHits must be 0, got ${cdnHits}`);
  assert(pageErrors.length === 0, `pageErrors=${JSON.stringify(pageErrors)}`);
  assert(consoleErrors.length === 0, `consoleErrors=${JSON.stringify(consoleErrors)}`);

  await context.close();
  return {
    viewport: vpTag,
    ok: failures.length === 0,
    failures,
    metrics: {
      targetHatchActiveCount: node1Audit.hatchInRange.targetHatchActiveCount,
      outOfRangeTargetHatchCount: node1Audit.hatchInRange.outOfRangeTargetHatchCount,
      readyWeaponBadgeRuEnOk,
      endTurnBaseIsGraphite: node1Audit.endTurnBaseIsGraphite,
      endTurnAccentOnlyAtZeroAp: node1Audit.endTurnAccentOnlyAtZeroAp,
      facadeGiantHexCount: ambushWindowAudit.facadeGiantHexCount,
      ambushFortifiedWindowsLifecycle: `${overviewAndLifecycle.winInit}->${lifecycle.winAfterNeutralize}->${lifecycle.winAfterRestart}`,
      ambushRoofLifecycle: `${overviewAndLifecycle.roofInit}->${lifecycle.roofAfterNeutralize}->${lifecycle.roofAfterRestart}`,
      ambushCalloutVisibleCount: ambushWindowAudit.calloutVisibleCount,
      natoBoxIconCount: overviewAndLifecycle.natoBoxIconCount,
      silhouetteIconTypesCount: overviewAndLifecycle.silhouetteIconTypesCount,
      iconTypesCovered: overviewAndLifecycle.iconTypesCovered,
      hudOverlapCount: hudEnLayout.hudOverlapCount + ambushWindowAudit.ambushCalloutOverlap,
      outOfBounds: hudEnLayout.outOfBounds,
      idleHudDomWrites: idlePerfAndDom.idleHudDomWrites,
      p95FrameMs: idlePerfAndDom.p95FrameMs,
      maxFrameMs: idlePerfAndDom.maxFrameMs,
      ambushHexRebuildCountDelta: idlePerfAndDom.ambushHexRebuildCountDelta,
      vboSubDataReady: idlePerfAndDom.vboSubDataReady,
      maxSmoke: idlePerfAndDom.maxSmoke,
      floatingObjectsCount: overviewAndLifecycle.floatingObjectsCount,
      unitYellowTintCount: idlePerfAndDom.unitYellowTintCount,
      yellowTileEdgeBarCount: idlePerfAndDom.yellowTileEdgeBarCount,
      idleArrows: idlePerfAndDom.idleArrows,
      glError: idlePerfAndDom.glError,
      cdnHits,
      errors: pageErrors.length + consoleErrors.length
    }
  };
}

async function main() {
  if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
    console.error('ERROR: dist/index.html missing — run node scripts/build_vkplay.mjs first.');
    process.exit(1);
  }
  if (SAVE_SHOTS) fs.mkdirSync(SHOT_DIR, { recursive: true });

  const { server, url } = await startStaticServer(DIST_DIR);
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });
  try {
    const r1080 = await runStage53ViewportAudit(browser, url, 1920, 1080);
    const r720 = await runStage53ViewportAudit(browser, url, 1280, 720);
    const report = { ok: r1080.ok && r720.ok, results: [r1080, r720] };
    console.log(JSON.stringify(report, null, 2));
    if (!report.ok) process.exitCode = 1;
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

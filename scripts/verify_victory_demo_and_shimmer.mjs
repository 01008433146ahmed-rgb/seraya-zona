#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Comprehensive Victory, Demo & Anti-Shimmer Verification Gate
// Verifies ALL 4 Patch Blocks strictly on 127.0.0.1:8765 (ZERO dist/, ZERO port 8000):
//   1) Fast simulation of ALL 3 Bakhmut auto-battle doctrines (`Партия 1..3`):
//      - 100% VICTORY in <= 14 turns for EVERY doctrine
//      - Friendly Field HQ (`hq_bunker`) alive
//      - 0 artillery/FPV/unit shots at empty stronghold nodes while live enemies are in range
//      - `supply_truck` actually replenishes dry FPV/Mortar crews (`ammo === 0`)
//   2) Acoustics & Radio hygiene:
//      - Zero tonal sine/triangle pitch-glide mortar whistle in `sound.js`
//      - Zero duplicate speaker prefixes in `RADIO_CLIP_META` & `stripDuplicateRadioPrefix`
//      - `enemy_turn` radio gated to Turn 1 & enemy HQ strikes with >= 5-round cooldown
//   3) Live Playwright 1920x1080 Browser Smoke (<= 15s, `browser.close()` in `finally`):
//      - Demo Scene 3: Tank hull & barrel aligned strictly to APC from t=0.0s (angle error < 5°)
//      - Demo Scene 5 BDA: 0 infantry figures with `wy > 0.3` within explosion radius
//      - `camera.near >= 1.2` (1.5) & `camera.far <= 450`
//      - `#cmd-bar` fits cleanly inside `1920x1080` (`scrollWidth <= clientWidth` with >= 150px margin)
//   4) Iron Invariants: `src/core/` diff = 0B, RU/EN 100% parity, shader samplers <= 14/15
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

import { createInitialState, getAliveUnits, getUnitById, getUnitAt } from '../src/core/state.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { CombatSystem } from '../src/core/combat.js';
import { AIController } from '../src/core/ai.js';
import { I18N } from '../src/i18n.js';
import { consumeHommHqOrder } from '../src/ui/hommLoopHud.js';
import {
  AUTO_BATTLE_DOCTRINES,
  evaluateBestAutoMove,
  planSafeAutoSupplyTurn,
  applySafeTruckResupply,
  evaluateSectorCollapseVictory
} from '../src/ui/tacticalDirector.js';
import { RADIO_CLIP_META, stripDuplicateRadioPrefix } from '../src/view/radioQueue.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const HOST = '127.0.0.1';
const PORT = 8765;
const BASE_URL = `http://${HOST}:${PORT}/`;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.mp3': 'audio/mpeg'
};

async function ensurePort8765Server() {
  try {
    const probe = await fetch(BASE_URL);
    if (probe.ok) return { server: null, owned: false };
  } catch (_) {}
  const server = http.createServer((req, res) => {
    const rawUrl = (req.url || '/').split('?')[0];
    const relPath = decodeURIComponent(rawUrl === '/' ? '/index.html' : rawUrl);
    const safePath = path.normalize(path.join(ROOT_DIR, relPath));
    if (!safePath.startsWith(ROOT_DIR)) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.stat(safePath, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404);
        res.end('Not found');
        return;
      }
      const ext = path.extname(safePath).toLowerCase();
      res.writeHead(200, {
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Cache-Control': 'no-store'
      });
      fs.createReadStream(safePath).pipe(res);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, HOST, resolve);
  });
  return { server, owned: true };
}

function runBakhmutDoctrineSim(doctrine, seed = 20260224) {
  const s = createInitialState({
    scenarioId: 'bakhmut',
    aiDifficulty: 'medium',
    weather: 'clear',
    playerFaction: 'blue',
    rngSeed: seed
  });
  MapEngine.generateMap(s);
  UnitManager.spawnScenarioForces(
    s,
    doctrine.customSelection.map((it) => ({ ...it })),
    null
  );
  UnitManager.startTeamTurn(s, 'player');

  let wallShotsWithLiveInRange = 0;
  let resuppliesCount = 0;
  let dryCrewResupplied = false;

  for (let turn = 1; turn <= 14 && !s.over; turn++) {
    // At Turn 4, force a dry FPV/Mortar crew (`ammo === 0`) to prove Tact 5 Supply Truck replenishment works!
    if (turn === 4) {
      const crew = getAliveUnits(s, 'player').find((u) => ['fpv_fiber', 'fpv', 'mor'].includes(u.typeId));
      if (crew) crew.ammo = 0;
    }

    const ambushWaitIds = new Set();
    for (const tact of [1, 2, 3, 4]) {
      if (tact === 4 && ambushWaitIds.size === 0) continue;
      const movedInTact = new Set();
      const blockedHq = new Set();
      const heldIds = new Set();
      for (let step = 0; step < 30 && !s.over; step++) {
        const dec = evaluateBestAutoMove(s, doctrine.id, {
          currentTact: tact,
          ambushWaitIds,
          heldUnitIds: heldIds,
          movedUnitIds: movedInTact,
          blockedSupportIds: blockedHq
        });
        if (!dec) break;
        const tgt = dec.toX != null ? getUnitAt(s, dec.toX, dec.toY) : null;
        let ok = false;

        if (dec.kind === 'hq_support' && dec.supportId) {
          if ((dec.supportId === 'hq_artillery' || dec.supportId === 'hq_missile') && tgt && (tgt.typeId === 'hq_bunker' || tgt.typeId === 'for')) {
            const liveVisible = getAliveUnits(s, 'enemy').filter(
              (e) => e.typeId !== 'hq_bunker' && e.typeId !== 'for' && (e.spotted || (s.fog?.player?.[e.y]?.[e.x] === 0 && e.concealedFor?.player !== true))
            );
            if (liveVisible.length > 0) wallShotsWithLiveInRange++;
          }
          ok = Boolean(CombatSystem.executeHqSupport(s, 'player', dec.supportId, dec.toX, dec.toY)?.ok);
          if (ok) consumeHommHqOrder(s, dec.supportId);
        } else {
          const u = dec.unitId != null ? getUnitById(s, dec.unitId) : null;
          if (u && u.alive) {
            if (dec.kind === 'ambush_wait') {
              ambushWaitIds.add(u.uid);
              ok = true;
            } else if (dec.kind === 'recon_scan') {
              ok = Boolean(CombatSystem.executeRecon(s, u, dec.toX, dec.toY)?.ok);
            } else if (dec.kind === 'attack') {
              if (tgt && (tgt.typeId === 'hq_bunker' || tgt.typeId === 'for')) {
                const tgs = CombatSystem.getValidAttackTargets(s, u) || [];
                const hasLiveInRange = tgs.some((g) => {
                  const e = getUnitAt(s, g.x, g.y);
                  return e && e.alive && e.team === 'enemy' && e.typeId !== 'hq_bunker' && e.typeId !== 'for';
                });
                if (hasLiveInRange) wallShotsWithLiveInRange++;
              }
              ok = Boolean(CombatSystem.resolveAttack(s, u, dec.toX, dec.toY)?.ok);
            } else if (dec.kind.startsWith('engineer_')) {
              ok = Boolean(UnitManager.executeEngineerAction(s, u, dec.toX, dec.toY, dec.mode || dec.kind)?.ok);
            } else if (dec.kind === 'move') {
              ok = Boolean(UnitManager.moveUnit(s, u, dec.toX, dec.toY, dec.path || null)?.ok);
              if (ok) movedInTact.add(u.uid);
            }
          }
        }
        if (!ok) {
          if (dec.unitId != null) heldIds.add(dec.unitId);
          if (dec.supportId != null) blockedHq.add(dec.supportId);
        }
        CombatSystem.checkVictory(s);
        evaluateSectorCollapseVictory(s);
      }
    }

    // Tact 5: Autonomous Safe Supply Truck
    const truck = getAliveUnits(s, 'player').find((u) => u.typeId === 'supply_truck');
    if (truck && !s.over) {
      const plan = planSafeAutoSupplyTurn(s, truck, { rearSupplyAuto: true });
      if (plan.move) {
        UnitManager.moveUnit(s, truck, plan.move.x, plan.move.y, plan.move.path || null);
      }
      for (const tgt of plan.resupplyTargets || []) {
        const wasDry = tgt.maxAmmo != null && (tgt.ammo ?? 0) <= 0;
        const r = applySafeTruckResupply(s, truck, tgt);
        if (r?.ok) {
          resuppliesCount++;
          if (wasDry && ['fpv_fiber', 'fpv', 'mor', 'atg'].includes(tgt.typeId)) {
            dryCrewResupplied = true;
          }
        }
      }
    }

    if (s.over) break;
    UnitManager.startTeamTurn(s, 'enemy');
    for (let g = 0; g < 48 && !s.over; g++) {
      const act = AIController.executeNextAiAction(s);
      CombatSystem.checkVictory(s);
      evaluateSectorCollapseVictory(s);
      if (!act || act.done) break;
    }
    if (!s.over) {
      s.turn++;
      UnitManager.startTeamTurn(s, 'player');
    }
  }

  const playerHq = getAliveUnits(s, 'player').find((u) => u.typeId === 'hq_bunker');
  return {
    doctrineId: doctrine.id,
    winner: s.winner,
    turn: s.turn,
    playerHqAlive: Boolean(playerHq && playerHq.alive && playerHq.hp > 0),
    playerHqHp: playerHq?.hp || 0,
    wallShotsWithLiveInRange,
    resuppliesCount,
    dryCrewResupplied
  };
}

function normAngleDiffDeg(a, b) {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d) * (180 / Math.PI);
}

async function main() {
  const tStart = Date.now();

  // ── 0. Iron Invariants: 0B diff on src/core/ & 100% RU/EN parity ───────────
  const coreDiff = execSync('git diff v0.2_pre_victory_and_demo_fix -- src/core/', { encoding: 'utf8', windowsHide: true });
  const coreStatus = execSync('git status --porcelain -- src/core/', { encoding: 'utf8', windowsHide: true });
  assert.equal(coreDiff.length, 0, 'IRON INVARIANT: src/core/ diff MUST be 0 bytes!');
  assert.equal(coreStatus.trim().length, 0, 'IRON INVARIANT: src/core/ must have no modified/untracked files!');

  const ruKeys = Object.keys(I18N.ru);
  const enKeys = Object.keys(I18N.en);
  assert.equal(ruKeys.filter((k) => !(k in I18N.en)).length, 0, 'All RU keys must exist in EN');
  assert.equal(enKeys.filter((k) => !(k in I18N.ru)).length, 0, 'All EN keys must exist in RU');
  console.log(`[0/4] Invariants: src/core/ diff = 0B, RU/EN parity 100% (${ruKeys.length} keys): PASS`);

  // ── 1. Fast Simulation of ALL 3 Bakhmut Auto-Battle Doctrines ──────────────
  let totalResupplies = 0;
  let anyDryCrewResupplied = false;
  for (const doc of AUTO_BATTLE_DOCTRINES) {
    const res = runBakhmutDoctrineSim(doc, 20260224);
    assert.equal(res.winner, 'player', `Doctrine ${doc.id} MUST WIN on Bakhmut (got winner=${res.winner}, turn=${res.turn})`);
    assert.ok(res.turn <= 14, `Doctrine ${doc.id} MUST win in <= 14 turns (got ${res.turn})`);
    assert.equal(res.playerHqAlive, true, `Doctrine ${doc.id}: Player Field HQ MUST survive!`);
    assert.equal(res.wallShotsWithLiveInRange, 0, `Doctrine ${doc.id}: 0 shots at empty stronghold walls while live enemies in range (got ${res.wallShotsWithLiveInRange})`);
    totalResupplies += res.resuppliesCount;
    if (res.dryCrewResupplied) anyDryCrewResupplied = true;
    console.log(
      `  [Doctrine ${doc.num} ${doc.id}] WIN at Turn ${res.turn}, HQ=${res.playerHqHp}/450, resupplies=${res.resuppliesCount}, dryCrewResupplied=${res.dryCrewResupplied}, wallShots=${res.wallShotsWithLiveInRange}`
    );
  }
  assert.ok(totalResupplies >= 3, `Supply truck must actively resupply across doctrines (got ${totalResupplies})`);
  assert.equal(anyDryCrewResupplied, true, 'Supply truck must replenish dry (ammo===0) FPV/Mortar crews in Tact 5');
  console.log('[1/4] All 3 Bakhmut Auto-Battle Doctrines: 100% VICTORY <= 14 turns, HQ alive, 0 wall errors, Tact 5 resupply: PASS');

  // ── 2. Acoustics & Radio Prefix Hygiene Audit ──────────────────────────────
  const soundSrc = fs.readFileSync(path.join(ROOT_DIR, 'src/view/sound.js'), 'utf8');
  const mortarFnMatch = soundSrc.match(/\r?\n  _playMortarThumpAndWhistle\([^\)]*\)\s*\{[\s\S]*?\r?\n  \}/);
  assert.ok(mortarFnMatch, '_playMortarThumpAndWhistle must exist in src/view/sound.js');
  const mortarBody = mortarFnMatch[0];
  assert.ok(
    !/osc\.frequency\.exponentialRampToValueAtTime|wh\.frequency\.exponentialRampToValueAtTime/.test(mortarBody),
    'Mortar audio MUST NOT contain any sinusoidal/tonal pitch-glide oscillator whistle!'
  );
  assert.ok(mortarBody.includes('950') && mortarBody.includes('420'), 'Mortar approach must use 950->420 Hz filtered noise air-shear');
  assert.ok(mortarBody.includes('105') && mortarBody.includes('580'), 'Mortar exit must use 105 Hz thump + 580 Hz 0.08s tube ring');

  // Verify ZERO duplicate speaker prefixes across RADIO_CLIP_META + stripDuplicateRadioPrefix helper
  for (const [clipId, meta] of Object.entries(RADIO_CLIP_META)) {
    const ruLow = meta.ru.toLowerCase();
    const csRuLow = meta.csRu.toLowerCase();
    assert.ok(!ruLow.startsWith(csRuLow + ':'), `Clip ${clipId} RU starts with duplicate callsign prefix!`);
    const enLow = meta.en.toLowerCase();
    const csEnLow = meta.csEn.toLowerCase();
    assert.ok(!enLow.startsWith(csEnLow + ':'), `Clip ${clipId} EN starts with duplicate callsign prefix!`);
  }
  assert.equal(
    stripDuplicateRadioPrefix('ОПЕРАТОР ФПВ', 'Оператор FPV: дрон пошёл на цель!'),
    'Дрон пошёл на цель!'
  );
  assert.equal(
    stripDuplicateRadioPrefix('МИНОМЁТ', 'Миномёт: к бою, выстрел!'),
    'К бою, выстрел!'
  );
  console.log('[2/4] Military Mortar Acoustics (0 tonal pitch-glide) & Radio Prefix Deduplication: PASS');

  // ── 3. Live 1920x1080 Browser Smoke (<= 15s, browser.close() in finally!) ──
  const srv = await ensurePort8765Server();
  let browser = null;
  const smokeStart = Date.now();
  try {
    browser = await chromium.launch({
      headless: true,
      args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
    });
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 6000 });

    const browserResult = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      loop.pauseForBackground = () => {};
      if (loop._bgPaused) loop.resumeFromBackground();

      // 3a. Enter Bakhmut Commander (Full) UI mode and measure #cmd-bar overflow & camera.near/far at 1920x1080
      loop.startAutoBattleDevMatch('urban_assault', { skipFlyover: true, skipSeamless: true });
      await new Promise((r) => setTimeout(r, 180));
      loop.renderer.resize();
      loop.renderer.render(loop.state, loop.uiState);

      const cmdBar = document.getElementById('cmd-bar');
      const moreBtn = document.getElementById('btn-more-settings');
      const morePanel = document.getElementById('cmd-more-panel');
      const topBarScrollW = cmdBar ? cmdBar.scrollWidth : 9999;
      const topBarClientW = cmdBar ? cmdBar.clientWidth : 0;
      const rightMarginPx = topBarClientW - (cmdBar ? Array.from(cmdBar.children).reduce((mx, el) => {
        const st = window.getComputedStyle(el);
        if (st.display === 'none' || el.classList.contains('cmd-spacer')) return mx;
        const rc = el.getBoundingClientRect();
        return Math.max(mx, rc.right);
      }, 0) : 9999);
      const childrenSumW = cmdBar ? Array.from(cmdBar.children).reduce((sum, el) => {
        const st = window.getComputedStyle(el);
        if (st.display === 'none' || el.classList.contains('cmd-spacer')) return sum;
        return sum + el.getBoundingClientRect().width;
      }, 0) : 9999;
      const freeSpacePx = topBarClientW - childrenSumW;
      const moreBtnVisible = moreBtn ? window.getComputedStyle(moreBtn).display !== 'none' : false;
      const morePanelClosedByDefault = morePanel ? window.getComputedStyle(morePanel).display === 'none' : false;

      const r3d = loop.renderer?.renderer3d;
      const camNear = r3d?.camera?.near ?? 0;
      const camFar = r3d?.camera?.far ?? 9999;

      // 3b. Launch Cinema Demo ("СМОТРЕТЬ БОЙ") and inspect Scene 3 (t = 13.82s) & Scene 5 BDA (t = 31.8s)
      loop.stopAutoBattle?.();
      loop.startCinemaDemo();
      await new Promise((r) => setTimeout(r, 120));
      const demo = loop._cinemaDemo;
      const r3dDemo = loop.renderer?.renderer3d;

      // Seek to exact Scene 3 start (t = 13.82s, i.e. 0.02s into Scene 3!)
      demo.startMs = performance.now() - 13820;
      loop._tickCinemaDemo();
      loop.renderer.render(loop.state, loop.uiState);

      const heroTank = loop.state.units.find((u) => u && u.uid === demo.heroTankId);
      const scene1Apc = loop.state.units.find((u) => u && u.uid === demo.scene1ApcId);
      const tankOrientT0 = r3dDemo?.getUnitOrientation?.(heroTank?.uid) || null;
      const expectedYawT0 = (heroTank && scene1Apc)
        ? Math.atan2(-(scene1Apc.y - heroTank.y), scene1Apc.x - heroTank.x)
        : 0;

      // Seek to Scene 3 pre-fire moment (t = 16.46s)
      demo.startMs = performance.now() - 16460;
      loop._tickCinemaDemo();
      loop.renderer.render(loop.state, loop.uiState);
      const tankOrientPreFire = r3dDemo?.getUnitOrientation?.(heroTank?.uid) || null;

      // Seek to Scene 5 FPV Dive + BDA phase (t = 27.45s to trigger FPV cam, then advance to BDA phase at +4.35s!)
      demo.startMs = performance.now() - 27450;
      loop._tickCinemaDemo();
      loop.renderer.render(loop.state, loop.uiState);
      if (r3dDemo?._fpvCam) {
        r3dDemo._fpvCam.elapsed = (r3dDemo._fpvCam.impactMs || 3650) + (r3dDemo._fpvCam.staticCutMs || 300) + 600;
      }
      demo.startMs = performance.now() - 31800;
      loop._tickCinemaDemo();
      loop.renderer.render(loop.state, loop.uiState);

      const bdaPhase = r3dDemo?._fpvCam?.telemetry?.phase || null;
      const bdaToX = r3dDemo?._fpvCam?.toX ?? demo.fpvCenterTargetPos?.x ?? 9;
      const bdaToY = r3dDemo?._fpvCam?.toY ?? demo.fpvCenterTargetPos?.y ?? 7;
      const renderedInf = r3dDemo?._lastRenderInfantryPositions || [];
      const floatingInfInBdaRadius = renderedInf.filter(
        (p) => p && p.wy > 0.3 && Math.hypot(p.x - bdaToX, p.y - bdaToY) <= 6.5
      );

      loop.stopCinemaDemo();
      return {
        topBarScrollW,
        topBarClientW,
        freeSpacePx: Math.round(freeSpacePx),
        rightMarginPx: Math.round(rightMarginPx),
        moreBtnVisible,
        morePanelClosedByDefault,
        camNear,
        camFar,
        tankOrientT0,
        tankOrientPreFire,
        expectedYawT0,
        bdaPhase,
        floatingInfCount: floatingInfInBdaRadius.length,
        totalRenderedInf: renderedInf.length
      };
    });

    const smokeSec = (Date.now() - smokeStart) / 1000;
    assert.equal(pageErrors.length, 0, `Zero page errors expected, got: ${pageErrors.join(' | ')}`);
    assert.ok(smokeSec <= 15.0, `Browser smoke must finish <= 15s (took ${smokeSec.toFixed(2)}s)`);

    // Header overflow & compact options checks at 1920x1080
    assert.ok(
      browserResult.topBarScrollW <= browserResult.topBarClientW,
      `#cmd-bar must NOT overflow horizontally at 1920px (scrollWidth=${browserResult.topBarScrollW}, clientWidth=${browserResult.topBarClientW})`
    );
    assert.ok(
      browserResult.freeSpacePx >= 150,
      `#cmd-bar must have >= 150px breathing room at 1920px (got ${browserResult.freeSpacePx}px)`
    );
    assert.equal(browserResult.moreBtnVisible, true, 'Compact ⚙ Опции button must be visible');
    assert.equal(browserResult.morePanelClosedByDefault, true, 'Options dropdown panel must be closed by default');

    // Camera Z-buffer near/far checks
    assert.ok(browserResult.camNear >= 1.2, `camera.near must be >= 1.2 (got ${browserResult.camNear})`);
    assert.ok(browserResult.camFar <= 450, `camera.far must be <= 450 (got ${browserResult.camFar})`);

    // Scene 3 Tank hull & barrel angle error < 5° from t = 0.0s!
    assert.ok(browserResult.tankOrientT0, 'Scene 3 Tank orientation must exist at t=0.0s');
    const errHullDeg = normAngleDiffDeg(browserResult.tankOrientT0.hullYaw, browserResult.expectedYawT0);
    const errAimT0Deg = normAngleDiffDeg(browserResult.tankOrientT0.aimYaw, browserResult.expectedYawT0);
    const errAimPreFireDeg = normAngleDiffDeg(browserResult.tankOrientPreFire.aimYaw, browserResult.expectedYawT0);
    assert.ok(errHullDeg < 5.0, `Scene 3 tank hull angle error must be < 5° (got ${errHullDeg.toFixed(2)}°)`);
    assert.ok(errAimT0Deg < 5.0, `Scene 3 tank barrel aim error at t=0.0s must be < 5° (got ${errAimT0Deg.toFixed(2)}°)`);
    assert.ok(errAimPreFireDeg < 1.0, `Scene 3 tank barrel aim error before fire must be < 1° (got ${errAimPreFireDeg.toFixed(2)}°)`);

    // Scene 5 BDA floating soldier check
    assert.equal(browserResult.bdaPhase, 'bda_recon', `Scene 5 must enter bda_recon phase (got ${browserResult.bdaPhase})`);
    assert.equal(
      browserResult.floatingInfCount,
      0,
      `Scene 5 BDA must have 0 infantry figures with y > 0.3 in blast radius (got ${browserResult.floatingInfCount})`
    );

    console.log(
      `[3/4] 1920x1080 Browser Smoke (${smokeSec.toFixed(2)}s): #cmd-bar ${browserResult.topBarScrollW}/${browserResult.topBarClientW}px (free=${browserResult.freeSpacePx}px), near=${browserResult.camNear}, Scene3 err=${errAimT0Deg.toFixed(2)}°->${errAimPreFireDeg.toFixed(2)}°, Scene5 BDA floatingInf=${browserResult.floatingInfCount}: PASS`
    );
  } finally {
    if (browser) {
      await browser.close();
    }
    if (srv?.owned && srv.server) {
      await new Promise((r) => srv.server.close(r));
    }
  }

  // ── 4. Invariant Guard Check ───────────────────────────────────────────────
  const guardOut = execSync('node scripts/guard_invariants.mjs', { encoding: 'utf8', windowsHide: true });
  assert.ok(guardOut.includes('[guard] PASS'), 'guard_invariants.mjs must pass!');
  console.log(`[4/4] ${guardOut.trim()}`);
  console.log(`ALL CHECKS PASSED in ${((Date.now() - tStart) / 1000).toFixed(2)}s!`);
}

main().catch((err) => {
  console.error('[verify_victory_demo_and_shimmer] FAILED:', err);
  process.exit(1);
});

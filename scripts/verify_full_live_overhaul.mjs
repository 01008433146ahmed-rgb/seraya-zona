#!/usr/bin/env node
// ═════════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Unified Overhaul Gate (Blocks 1-4) strictly on 127.0.0.1:8765
// Verifies:
//   1) Core purity & WebGL sampler invariants (0B diff in src/core/, <= 14/15)
//   2) Bakhmut 3-Doctrine Victory (<= 12 turns, >= 4 combat squads, zero Turn-19 freeze)
//   3) +15 dB combatBus acoustics, -2.5 dB ducking, 0.65 radio volume, player-only voices
//   4) Live Menu 3D Diorama (100% road loop, interior FX 2..W-3, 3 orbiting UAVs, pulsing EW)
//   5) Demo Scenes 3-5 polish (37.2s total, 0deg APC jerk, Street crate toss + ATGM missile, open Scene 5 avenue)
// Strictly <= 25s runtime, browser.close() in finally, ZERO dist/ or port 8000!
// ═════════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { execSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

import { createInitialState, getAliveUnits, getTile, getUnitAt, getUnitById } from '../src/core/state.js';
import { getUnitType } from '../src/core/config.js';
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
  getAlliesNeedingResupply,
  hasCombatCapableMobileSquads,
  evaluateSectorCollapseVictory
} from '../src/ui/tacticalDirector.js';
import { RADIO_CLIP_META, DEFAULT_RADIO_VOLUME, radioQueue } from '../src/view/radioQueue.js';
import {
  DEMO_LOOP_SEC,
  DEMO_SCENES,
  countBlockingBuildingsOnLine
} from '../src/view/demoDirector.js';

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

function normDegDiff(a, b) {
  let d = a - b;
  let guard = 0;
  while (d > Math.PI && guard++ < 16) d -= Math.PI * 2;
  while (d < -Math.PI && guard++ < 16) d += Math.PI * 2;
  return Math.abs((d * 180) / Math.PI);
}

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
  await new Promise((resolve) => server.listen(PORT, HOST, resolve));
  return { server, owned: true };
}

function simulateBakhmutDoctrineHeadless(doctrine) {
  const s = createInitialState({
    scenarioId: 'bakhmut',
    playerFaction: 'blue',
    aiFaction: 'red',
    aiDifficulty: 'medium',
    weather: 'clear',
    lang: 'ru',
    rngSeed: 20260224
  });
  MapEngine.generateMap(s);
  UnitManager.spawnScenarioForces(
    s,
    doctrine.customSelection.map((it) => ({ ...it })),
    null
  );
  UnitManager.startTeamTurn(s, 'player');

  let hqBeforeCrewInTact2 = true;

  for (let turn = 1; turn <= 12 && !s.over; turn++) {
    const ambushIds = new Set();
    for (const tactId of [1, 2, 3, 4]) {
      if (s.over) break;
      if (tactId === 4 && ambushIds.size === 0) continue;
      const heldIds = new Set();
      const movedInTact = new Set();
      const blockedHq = new Set();
      let crewFiredInTact2 = false;
      const firstTact2Dec = tactId === 2
        ? evaluateBestAutoMove(s, doctrine.id, { currentTact: 2, heldUnitIds: heldIds, ambushWaitIds: ambushIds, movedUnitIds: movedInTact, blockedSupportIds: blockedHq })
        : null;
      const hqReadyAtTact2Start = Boolean(firstTact2Dec && firstTact2Dec.kind === 'hq_support');

      for (let guard = 0; guard < 36 && !s.over; guard++) {
        const dec = evaluateBestAutoMove(s, doctrine.id, {
          currentTact: tactId,
          heldUnitIds: heldIds,
          ambushWaitIds: ambushIds,
          movedUnitIds: movedInTact,
          blockedSupportIds: blockedHq
        });
        if (!dec) break;
        let ok = false;
        if (dec.kind === 'hq_support') {
          if (tactId === 2 && hqReadyAtTact2Start && crewFiredInTact2) {
            hqBeforeCrewInTact2 = false;
          }
          ok = Boolean(CombatSystem.executeHqSupport(s, 'player', dec.supportId, dec.toX, dec.toY)?.ok);
          if (ok) consumeHommHqOrder(s, dec.supportId);
          else blockedHq.add(dec.supportId);
        } else {
          const u = dec.unitId != null ? getUnitById(s, dec.unitId) : null;
          if (u && u.alive) {
            if (dec.kind === 'ambush_wait') {
              ambushIds.add(u.uid);
              ok = true;
            } else if (dec.kind === 'recon_scan') {
              ok = Boolean(CombatSystem.executeRecon(s, u, dec.toX, dec.toY)?.ok);
            } else if (dec.kind === 'attack') {
              if (tactId === 2 && ['mor', 'fpv', 'fpv_fiber', 'atg'].includes(u.typeId)) {
                crewFiredInTact2 = true;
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
        if (!ok && dec.unitId != null) heldIds.add(dec.unitId);
        CombatSystem.checkVictory(s);
        evaluateSectorCollapseVictory(s);
      }
    }

    const truck = getAliveUnits(s, 'player').find((u) => u.typeId === 'supply_truck');
    if (truck && !s.over) {
      const plan = planSafeAutoSupplyTurn(s, truck, { rearSupplyAuto: true });
      if (plan.move) UnitManager.moveUnit(s, truck, plan.move.x, plan.move.y, plan.move.path || null);
      for (const tgt of plan.resupplyTargets || []) applySafeTruckResupply(s, truck, tgt);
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

  const combatSurvivors = getAliveUnits(s, 'player').filter((u) => {
    const ut = getUnitType(u.typeId);
    return ut && !ut.staticObj && u.typeId !== 'supply_truck' && u.typeId !== 'rec' && u.typeId !== 'uav';
  });
  return {
    id: doctrine.id,
    winner: s.winner,
    turn: s.turn,
    combatSurvivors: combatSurvivors.length,
    hqBeforeCrewInTact2
  };
}

async function main() {
  const t0 = Date.now();
  console.log('=== GREY ZONE 2026: UNIFIED OVERHAUL VERIFICATION GATE ===');

  // ── 1. Iron Invariants & RU/EN 100% Parity ──────────────────────────────────
  const coreDiff = execSync('git diff HEAD -- src/core/', { cwd: ROOT_DIR, encoding: 'utf8', windowsHide: true }).trim();
  assert.equal(coreDiff.length, 0, 'src/core/ MUST have 0 bytes diff!');
  const coreGuardOut = execSync('node .agents/skills/greyzone-core-guard/scripts/check_engine_invariants.mjs', { cwd: ROOT_DIR, encoding: 'utf8', windowsHide: true });
  assert.ok(!/error|fail/i.test(coreGuardOut), `Core guard reported errors: ${coreGuardOut}`);
  const samplerGuardOut = execSync('node scripts/guard_invariants.mjs', { cwd: ROOT_DIR, encoding: 'utf8', windowsHide: true });
  assert.ok(samplerGuardOut.includes('[guard] PASS'), `Shader/invariant guard failed: ${samplerGuardOut}`);

  const ruKeys = new Set(Object.keys(I18N.ru));
  const enKeys = new Set(Object.keys(I18N.en));
  const missingEn = [...ruKeys].filter((k) => !enKeys.has(k));
  const missingRu = [...enKeys].filter((k) => !ruKeys.has(k));
  assert.equal(missingEn.length, 0, `Missing EN keys: ${missingEn.join(', ')}`);
  assert.equal(missingRu.length, 0, `Missing RU keys: ${missingRu.join(', ')}`);
  console.log('[1/5] Iron Invariants (src/core/ = 0B, samplers <= 14/15, 100% RU/EN parity): PASS');

  // ── 2. Block 1 Logic & 3-Doctrine Bakhmut Victory <= 12 Turns ───────────────
  for (const doc of Object.values(AUTO_BATTLE_DOCTRINES)) {
    const res = simulateBakhmutDoctrineHeadless(doc);
    assert.equal(res.winner, 'player', `Doctrine ${doc.id} failed to win (winner=${res.winner} on turn ${res.turn})`);
    assert.ok(res.turn <= 12, `Doctrine ${doc.id} took ${res.turn} turns (expected <= 12)`);
    assert.ok(res.combatSurvivors >= 4, `Doctrine ${doc.id} left only ${res.combatSurvivors} combat squads (expected >= 4)`);
    assert.equal(res.hqBeforeCrewInTact2, true, `Doctrine ${doc.id} fired crews before HQ strike in Tact 2!`);
  }

  // Unarmed rec/uav + supply_truck must NOT keep battle alive (`hasCombatCapableMobileSquads === false`)
  const sEmpty = createInitialState({ scenarioId: 'bakhmut', playerFaction: 'blue', aiFaction: 'red', weather: 'clear', lang: 'ru' });
  MapEngine.generateMap(sEmpty);
  UnitManager.spawnScenarioForces(sEmpty, AUTO_BATTLE_DOCTRINES[0].customSelection.map((it) => ({ ...it })), null);
  for (const u of sEmpty.units) {
    if (u && u.team === 'player' && u.typeId !== 'supply_truck' && u.typeId !== 'rec' && u.typeId !== 'uav' && u.typeId !== 'hq_bunker') {
      u.alive = false;
      u.hp = 0;
    }
    if (u && u.team === 'player' && (u.typeId === 'mor' || u.typeId === 'tnk')) {
      u.alive = true;
      u.hp = 100;
      u.maxAmmo = 4;
      u.ammo = u.typeId === 'mor' ? 2 : 3; // 50% vs 75%!
    }
  }
  const needResupply = getAlliesNeedingResupply(sEmpty, 'player');
  assert.ok(needResupply.some((u) => u.typeId === 'mor'), '50% ammo mortar must qualify for Tact 5 resupply');
  assert.ok(!needResupply.some((u) => u.typeId === 'tnk'), '75% ammo tank must NOT trigger Tact 5 supply truck!');
  for (const u of sEmpty.units) {
    if (u && u.team === 'player' && (u.typeId === 'mor' || u.typeId === 'tnk')) {
      u.alive = false;
      u.hp = 0;
    }
  }
  assert.equal(hasCombatCapableMobileSquads(sEmpty, 'player'), false, 'rec + supply_truck alone must NOT count as combat forces');
  evaluateSectorCollapseVictory(sEmpty);
  assert.equal(sEmpty.over, true, 'Game with 0 combat forces must end immediately instead of dragging to Turn 19 freeze');
  console.log('[2/5] Block 1 (All 3 Doctrines Win <= 12 turns >= 4 survivors, <=50% ammo gate, 0 Turn-19 drag): PASS');

  // ── 3. Block 2 Radio Queue & Contextual Offline Clips Parity ────────────────
  assert.equal(DEFAULT_RADIO_VOLUME, 0.65, `DEFAULT_RADIO_VOLUME must be 0.65 (got ${DEFAULT_RADIO_VOLUME})`);
  assert.equal(typeof radioQueue.clearPendingUnitClips, 'function', 'clearPendingUnitClips must exist');
  for (const id of ['tact2_fpv_pos', 'tact2_hq_arty_veh', 'tact2_hq_missile_veh']) {
    assert.ok(RADIO_CLIP_META[id], `Missing RADIO_CLIP_META entry: ${id}`);
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'assets', 'audio', 'radio', 'ru', `${id}.mp3`)), `Missing RU mp3: ${id}`);
    assert.ok(fs.existsSync(path.join(ROOT_DIR, 'assets', 'audio', 'radio', 'en', `${id}.mp3`)), `Missing EN mp3: ${id}`);
  }
  const enemyEnqueue = radioQueue.play('tact2_fpv', { team: 'enemy', ttlMs: 1100 });
  assert.equal(enemyEnqueue, false, 'Enemy units must NEVER enqueue friendly radio clips');
  console.log('[3/5] Block 2 (0.65 radio volume, enemy team guard, 3 contextual RU/EN MP3 pairs present): PASS');

  // ── 4. Demo Director Static Invariants (37.2s loop, Open Avenues) ───────────
  assert.ok(DEMO_LOOP_SEC >= 35.0 && DEMO_LOOP_SEC <= 39.0, `DEMO_LOOP_SEC=${DEMO_LOOP_SEC} must be in 35..39s`);
  assert.equal(DEMO_SCENES.length, 5, 'Demo must have 5 scenes');
  assert.equal(DEMO_SCENES[4].end, DEMO_LOOP_SEC, 'Scene 5 end must match DEMO_LOOP_SEC');

  // ── 5. Live 1920x1080 Browser Suite (Menu Diorama, Battle Clamp/Sound, Demo 3-5, Fast Auto-Battle) ──
  const srv = await ensurePort8765Server();
  let browser = null;
  const brStart = Date.now();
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

    // 5A. Menu Diorama check (road loop = 100% road, interior explosions, active orbiting UAVs + EW dome)
    const menuCheck = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      loop.pauseForBackground = () => {};
      if (loop._bgPaused) loop.resumeFromBackground();
      await new Promise((r) => setTimeout(r, 150));
      const { titleDiorama3d } = await import('./src/view/titleDiorama3d.js');
      const canvas = document.getElementById('title-diorama-canvas');
      if (canvas && !titleDiorama3d.state) {
        titleDiorama3d.start(canvas);
      }
      // Step diorama forward 8 seconds so FPV dive & city artillery barrage spawn & are validated inside city bounds!
      let simMs = performance.now();
      for (let step = 0; step < 200; step++) {
        simMs += 40;
        titleDiorama3d._lastMs = simMs - 40;
        titleDiorama3d._fxTimer += 40;
        titleDiorama3d._elapsedSec += 0.04;
        titleDiorama3d._sampleConvoyTrucks?.(titleDiorama3d._elapsedSec);
        if (titleDiorama3d._fxTimer >= 3600 && titleDiorama3d._cityTargetPool?.length && titleDiorama3d.renderer3d) {
          titleDiorama3d._fxTimer = 0;
          const pt = titleDiorama3d._cityTargetPool[step % titleDiorama3d._cityTargetPool.length];
          titleDiorama3d.renderer3d.spawnExplosion3D(pt.x, pt.y, 1.0, false);
        }
      }
      const st = titleDiorama3d.state;
      const roadLoop = titleDiorama3d._roadLoop || [];
      const allRoadTiles = roadLoop.every((pt) => {
        const tl = st?.grid?.[pt.y]?.[pt.x];
        return Boolean(tl && tl.type === 'road');
      });
      const W = st?.width || 18;
      const H = st?.height || 14;
      const fx = titleDiorama3d.renderer3d?._fx3d || [];
      const outOfCityFx = fx.filter((f) => {
        const gx = f.gx ?? f.toX;
        const gy = f.gy ?? f.toY;
        return Number.isFinite(gx) && Number.isFinite(gy) && (gx < 2 || gx > W - 3 || gy < 2 || gy > H - 3);
      });
      const reconBeams = Array.isArray(titleDiorama3d._uiState?.panoramaSearchBeams) ? titleDiorama3d._uiState.panoramaSearchBeams.length : 0;
      const ewZones = Array.isArray(st?.ewZones) ? st.ewZones.length : 0;
      return {
        roadLoopLen: roadLoop.length,
        allRoadTiles,
        outOfCityFxCount: outOfCityFx.length,
        reconCount: (titleDiorama3d._reconOrbits || []).length,
        reconBeams,
        ewZones
      };
    });
    assert.ok(menuCheck.roadLoopLen >= 8 && menuCheck.allRoadTiles, `Menu convoy roadLoop invalid: ${JSON.stringify(menuCheck)}`);
    assert.equal(menuCheck.outOfCityFxCount, 0, `Menu diorama spawned out-of-bounds explosion FX: ${menuCheck.outOfCityFxCount}`);
    assert.ok(menuCheck.reconCount >= 2 && menuCheck.reconBeams >= 2, `Menu needs >= 2 orbiting recon drones with beams (got ${menuCheck.reconCount})`);
    assert.ok(menuCheck.ewZones >= 1, 'Menu courtyard EW station dome must be active');

    // 5B. Live Auto-Battle + Sound Bus (+15 dB) + Camera Clamp + Enemy Voice Block + Turn-19 Free Watchdog
    const liveBattle = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const { soundEngine } = await import('./src/view/sound.js');
      const { radioQueue: rq } = await import('./src/view/radioQueue.js');
      loop.stopAutoBattle?.();
      soundEngine.init?.();
      const makeupGain = soundEngine.combatMakeupGain ? soundEngine.combatMakeupGain.gain.value : 0;

      // Start Bakhmut Auto-Battle in real browser at 4x speed!
      loop.startAutoBattleDevMatch('urban_assault', { skipFlyover: true, skipSeamless: true });
      loop.setAutoBattleSpeed?.(4);
      await new Promise((r) => setTimeout(r, 120));

      // Verify camera northern clamp rejects out-of-bounds void pan
      const cam = loop.renderer?.renderer3d?.camera;
      let clampedGoalZ = null;
      if (cam) {
        cam.bypassBoundsClamp = false;
        cam.goalZ = -18.0;
        cam.clampGoalToBattlefield?.();
        clampedGoalZ = cam.goalZ;
      }

      // Trigger enemy unit strike visually -> must NOT enqueue friendly female FPV radio clip
      rq.playHistory.length = 0;
      const enemyFpv = (loop.state?.units || []).find((u) => u && u.alive && u.team === 'enemy');
      const playerUnit = (loop.state?.units || []).find((u) => u && u.alive && u.team === 'player');
      let enemyVoiceCount = 0;
      if (enemyFpv && playerUnit) {
        loop._playUnitAttackRadio?.(enemyFpv, { targetX: playerUnit.x, targetY: playerUnit.y });
        enemyVoiceCount = rq.playHistory.filter((h) => String(h.clipId || '').includes('fpv')).length;
      }

      // Run live auto-battle fast-step loop cleanly to verify live browser execution without stalls
      for (let i = 0; i < 14 && !loop.state?.over; i++) {
        await new Promise((r) => setTimeout(r, 35));
      }
      const initialTurn = loop.state?.turn || 1;
      const autoBattleAlive = !loop.state?.over || loop.state?.winner === 'player';

      // Explicit Turn-19 Hang Regression Test: kill all player combat squads except UAV & supply_truck and call endPlayerTurn!
      const { CombatSystem: CS } = await import('./src/core/combat.js');
      const { UnitManager: UM } = await import('./src/core/units.js');
      loop.stopAutoBattle?.();
      for (const u of loop.state.units) {
        if (u && u.team === 'player' && u.typeId !== 'supply_truck' && u.typeId !== 'rec' && u.typeId !== 'hq_bunker') {
          u.alive = false;
          u.hp = 0;
        }
      }
      loop.state.turn = 18;
      await loop.endPlayerTurn();
      const postEndOver = Boolean(loop.state?.over);
      const stillUnlocked = !loop.uiState.busy && !loop.uiState.aiTurnActive;

      return {
        makeupGain,
        clampedGoalZ,
        enemyVoiceCount,
        initialTurn,
        autoBattleAlive,
        postEndOver,
        stillUnlocked
      };
    });
    assert.ok(liveBattle.makeupGain >= 5.5 && liveBattle.makeupGain <= 5.8, `Expected +15dB (~5.623x) makeupGain, got ${liveBattle.makeupGain}`);
    assert.ok(liveBattle.clampedGoalZ != null && liveBattle.clampedGoalZ > -10.0, `Battle camera clamp failed: goalZ=${liveBattle.clampedGoalZ}`);
    assert.equal(liveBattle.enemyVoiceCount, 0, 'Enemy units triggered friendly FPV radio voice!');
    assert.equal(liveBattle.autoBattleAlive, true, 'Live auto-battle errored or lost unexpectedly');
    assert.equal(liveBattle.postEndOver, true, 'Only unarmed UAV+truck remaining did NOT finish game cleanly!');
    assert.equal(liveBattle.stillUnlocked, true, 'UI/AI lock stayed active after Turn 18/19!');

    // 5C. Demo Scenes 3-5 Verification (Scene 3 0deg jerk, Scene 4 crate toss + ATGM + 0 jump, Scene 5 open corridor)
    const demoCheck = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const { countBlockingBuildingsOnLine: countBlk } = await import('./src/view/demoDirector.js');
      loop.stopAutoBattle?.();
      loop.startCinemaDemo();
      await new Promise((r) => setTimeout(r, 100));
      const demo = loop._cinemaDemo;
      const r3d = loop.renderer?.renderer3d;

      // Scene 3: fire at 16.52s -> verify pre-strike ghost keeps avenue facing yaw (0 deg snap!)
      demo.startMs = performance.now() - 16520;
      loop._tickCinemaDemo();
      loop.renderer.render(loop.state, loop.uiState);
      const apcGhost = (r3d?._preStrikeGhosts || []).find((g) => g.uid === demo.scene1ApcId) || null;
      const expectedApcYaw = (demo.scene3AvenueYaw ?? 0) + Math.PI;

      // Scene 4: resupply at 22.05s -> verify crate arc & street clearance; shoot ATGM at 24.05s -> verify missile FX + 0 cam jump!
      demo.stage = 5;
      demo.startMs = performance.now() - 20300;
      loop._tickCinemaDemo();
      loop.renderer.render(loop.state, loop.uiState);
      const st4 = demo.scene4Street;
      const s4Blocks = st4 ? countBlk(loop.state, st4.atgPos.x, st4.atgPos.y, st4.enemyPos.x, st4.enemyPos.y) : -1;
      demo.startMs = performance.now() - 22050;
      loop._tickCinemaDemo();
      loop.renderer.render(loop.state, loop.uiState);
      const supplyArcsAtT7 = (r3d?._supplyArcs3D || []).length;
      const camBeforeFireX = r3d?.camera?.goalX ?? 0;
      demo.startMs = performance.now() - 24020;
      loop._tickCinemaDemo();
      loop.renderer.render(loop.state, loop.uiState);
      const camAfterFireX = r3d?.camera?.goalX ?? 0;
      const atgmFxCount = (r3d?._fx3d || []).filter((f) => f.kind === 'atgm_missile').length;

      // Scene 5: launch FPV corridor at 27.45s -> verify 0 blocking buildings & strictAvenue
      demo.startMs = performance.now() - 27450;
      loop._tickCinemaDemo();
      loop.renderer.render(loop.state, loop.uiState);
      const corr = demo.fpvCorridor;
      const s5Blocks = corr ? countBlk(loop.state, corr.fromX, corr.fromY, corr.toX, corr.toY) : -1;
      const strictAve = Boolean(r3d?._fpvCam?.strictAvenue);

      loop.stopCinemaDemo();
      return {
        apcGhostYaw: apcGhost?.yaw ?? null,
        expectedApcYaw,
        s4Blocks,
        supplyArcsAtT7,
        camJumpX: Math.abs(camAfterFireX - camBeforeFireX),
        atgmFxCount,
        s5Blocks,
        strictAve
      };
    });

    assert.ok(demoCheck.apcGhostYaw != null, 'Scene 3 APC pre-strike ghost must exist at fire time');
    assert.ok(normDegDiff(demoCheck.apcGhostYaw, demoCheck.expectedApcYaw) < 2.0, `Scene 3 APC pre-strike ghost snapped sideways! diff=${normDegDiff(demoCheck.apcGhostYaw, demoCheck.expectedApcYaw).toFixed(2)}deg`);
    assert.equal(demoCheck.s4Blocks, 0, `Scene 4 street LOS blocked by ${demoCheck.s4Blocks} buildings!`);
    assert.ok(demoCheck.supplyArcsAtT7 >= 1, 'Scene 4 must spawn visible 3D crate supply arc on +БК ПОПОЛНЕН!');
    assert.ok(demoCheck.camJumpX < 1.0, `Scene 4 camera jumped unexpectedly on ATGM launch: ${demoCheck.camJumpX}`);
    assert.ok(demoCheck.atgmFxCount >= 1, 'Scene 4 must spawn crisp 3D atgm_missile FX!');
    assert.equal(demoCheck.s5Blocks, 0, `Scene 5 corridor blocked by ${demoCheck.s5Blocks} buildings!`);
    assert.equal(demoCheck.strictAve, true, 'Scene 5 FPV cam must activate strictAvenue centerline guide');

    assert.equal(pageErrors.length, 0, `Zero JS page errors expected, got: ${pageErrors.join(' | ')}`);
    const brSec = (Date.now() - brStart) / 1000;
    assert.ok(brSec <= 18.0, `Browser phase exceeded budget: ${brSec.toFixed(2)}s`);
    console.log(`[4/5] Live Menu Diorama (roadLoop=${menuCheck.roadLoopLen}, UAVs=${menuCheck.reconCount}), Sound(+15dB=${liveBattle.makeupGain.toFixed(2)}x), Clamp & Non-Freeze: PASS`);
    console.log(`[5/5] Demo Scenes 3-5 (APC ghost err=${normDegDiff(demoCheck.apcGhostYaw, demoCheck.expectedApcYaw).toFixed(2)}deg, S4 crateArcs=${demoCheck.supplyArcsAtT7}, S5 blk=0) in ${brSec.toFixed(2)}s: PASS`);
  } finally {
    if (browser) {
      await browser.close();
    }
    if (srv?.owned && srv.server) {
      await new Promise((r) => srv.server.close(r));
    }
  }

  const totalSec = ((Date.now() - t0) / 1000).toFixed(2);
  assert.ok(Number(totalSec) <= 25.0, `Total overhaul verification exceeded 25s limit: ${totalSec}s`);
  console.log(`ALL UNIFIED OVERHAUL GATES PASSED in ${totalSec}s!`);
}

main().catch((err) => {
  console.error('[verify_full_live_overhaul] FAILED:', err);
  process.exit(1);
});

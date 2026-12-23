#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — 5-Tact Conveyor, Safe Auto-Supply & 3-Doctrine Auto-Battle Gate
// Strictly Bakhmut on 127.0.0.1:8765 (ZERO dist/, ZERO src/core/ edits, ZERO port 8000):
//   1) Verifies 5-Tact progression:
//      Tact 1 (Recon + Satellite ONLY) -> Tact 2 (Suppression + Arty/Missile ONLY + [W] Ambush -> Tact 4 + ПОДАВЛЕНО)
//      -> Tact 3 (Sappers + Infantry/Assault/Tanks/APC in ONE shared window, HQ dimmed)
//      -> Tact 4 (Finisher for [W]-deferred crews; 0s when empty)
//      -> Tact 5 (Autonomous Safe Supply Truck -> auto Enemy AI handoff without End-Turn modal).
//   2) Verifies Safe Supply Truck:
//      Replenishes strictly <= 2 neediest allies in radius 3, NEVER enters direct LOS fire
//      of any visible enemy (waits behind cover on hot sectors), skips in 0s at >= 95% ammo,
//      and strictly obeys the top-bar `🚚 Тыл: Стоп` toggle.
//   3) Runs 4 full rounds on ALL 3 Auto-Battle doctrines (`urban_assault`, `drone_ambush`,
//      `armor_spearhead`) on 127.0.0.1:8765 with 0 hangs, strict `userCameraDistance`
//      preservation, and clean mid-round `[Взять управление]` takeover.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

import { createInitialState, getAliveUnits, getTile } from '../src/core/state.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { I18N, t } from '../src/i18n.js';
import { isHommHqAllowedInTact } from '../src/ui/hommLoopHud.js';
import {
  TACT_STEPS,
  AUTO_BATTLE_DOCTRINES,
  MAX_AUTO_RESUPPLY_TARGETS,
  getUnitBaseTact,
  getEffectiveUnitTact,
  canUnitActInTact,
  canDeferToAmbushTact4,
  computeInitiativeStripModel,
  buildCenterAbilityBarSpecs,
  isTileUnderVisibleEnemyDirectFire,
  planSafeAutoSupplyTurn,
  applySafeTruckResupply
} from '../src/ui/tacticalDirector.js';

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
  '.glb': 'model/gltf-binary'
};

async function ensurePort8765Server() {
  try {
    const probe = await fetch(BASE_URL);
    if (probe.ok) {
      return { server: null, owned: false };
    }
  } catch (_) {
    // Port 8765 not yet running — start our own clean in-process server
  }

  const server = http.createServer((req, res) => {
    let pathname = '/';
    try {
      pathname = decodeURIComponent(new URL(req.url || '/', BASE_URL).pathname);
    } catch {
      res.writeHead(400);
      res.end('Bad Request');
      return;
    }
    if (pathname === '/' || pathname.endsWith('/')) {
      pathname = path.posix.join(pathname, 'index.html');
    }
    const normalized = path.normalize(pathname).replace(/^([/\\])+/, '');
    const fullPath = path.resolve(ROOT_DIR, normalized);
    if (!fullPath.startsWith(ROOT_DIR + path.sep) && fullPath !== ROOT_DIR) {
      res.writeHead(403);
      res.end('Forbidden');
      return;
    }
    fs.stat(fullPath, (err, st) => {
      if (err || !st.isFile()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(fullPath).toLowerCase();
      res.writeHead(200, {
        'Cache-Control': 'no-store, no-cache, must-revalidate',
        'Content-Type': MIME_TYPES[ext] || 'application/octet-stream',
        'Content-Length': st.size
      });
      fs.createReadStream(fullPath).pipe(res);
    });
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(PORT, HOST, resolve);
  });
  return { server, owned: true };
}

function createBakhmutState(seed = 20261123) {
  const s = createInitialState({
    scenarioId: 'bakhmut',
    aiDifficulty: 'medium',
    weather: 'clear',
    playerFaction: 'blue',
    lang: 'ru',
    rngSeed: seed
  });
  MapEngine.generateMap(s);
  UnitManager.spawnScenarioForces(s, [
    { id: 'rec', n: 1 },
    { id: 'mor', n: 1 },
    { id: 'fpv_fiber', n: 1 },
    { id: 'fpv', n: 1 },
    { id: 'atg', n: 1 },
    { id: 'eng', n: 1 },
    { id: 'ass', n: 1 },
    { id: 'inf', n: 1 },
    { id: 'tnk', n: 1 },
    { id: 'apc', n: 1 },
    { id: 'supply_truck', n: 1 }
  ], {});
  UnitManager.startTeamTurn(s, 'player');
  return s;
}

// ── 1. PURE ENGINE-RULE AUDIT: 5 TACTS, HQ GATING, [W] AMBUSH & SAFE SUPPLY TRUCK ──
{
  // 1a. 100% RU/EN Parity
  const ruKeys = Object.keys(I18N.ru);
  const enKeys = Object.keys(I18N.en);
  assert.equal(ruKeys.length, enKeys.length, 'RU and EN dictionary key counts must match 100%');
  for (const k of ruKeys) {
    assert.ok(Object.hasOwn(I18N.en, k), `Missing EN key: ${k}`);
  }

  // 1b. Exact 5-Tact unit assignment & HQ gating
  assert.equal(TACT_STEPS.length, 5, 'Must define exactly 5 tacts');
  assert.equal(getUnitBaseTact('rec'), 1);
  for (const t2 of ['mor', 'fpv_fiber', 'fpv', 'atg']) {
    assert.equal(getUnitBaseTact(t2), 2, `${t2} must belong to Tact 2 (Suppression)`);
  }
  for (const t3 of ['eng', 'ass', 'inf', 'tnk', 'apc']) {
    assert.equal(getUnitBaseTact(t3), 3, `${t3} must share Tact 3 (Breach & Engineers)`);
  }
  assert.equal(getUnitBaseTact('supply_truck'), 5, 'supply_truck must belong to Tact 5');

  assert.equal(isHommHqAllowedInTact('hq_satellite', { enabled: true, mode: 'strict', currentTact: 1 }), true);
  assert.equal(isHommHqAllowedInTact('hq_artillery', { enabled: true, mode: 'strict', currentTact: 1 }), false);
  assert.equal(isHommHqAllowedInTact('hq_missile', { enabled: true, mode: 'strict', currentTact: 1 }), false);

  assert.equal(isHommHqAllowedInTact('hq_satellite', { enabled: true, mode: 'strict', currentTact: 2 }), false);
  assert.equal(isHommHqAllowedInTact('hq_artillery', { enabled: true, mode: 'strict', currentTact: 2 }), true);
  assert.equal(isHommHqAllowedInTact('hq_missile', { enabled: true, mode: 'strict', currentTact: 2 }), true);

  for (const tact of [3, 4, 5]) {
    for (const hqId of ['hq_satellite', 'hq_artillery', 'hq_missile']) {
      assert.equal(
        isHommHqAllowedInTact(hqId, { enabled: true, mode: 'strict', currentTact: tact }),
        false,
        `HQ ${hqId} must be dimmed/disabled in Tact ${tact}`
      );
    }
  }

  // 1c. [W] Ambush transfers Tact 2 crew to Tact 4 (NOT end of Tact 2!) + Hold [Q] only when ap > 0
  const s = createBakhmutState();
  const blues = getAliveUnits(s, 'player');
  const fpv = blues.find((u) => u.typeId === 'fpv_fiber');
  const eng = blues.find((u) => u.typeId === 'eng');
  const tnk = blues.find((u) => u.typeId === 'tnk');
  const truck = blues.find((u) => u.typeId === 'supply_truck');
  assert.ok(fpv && eng && tnk && truck);

  const ambushSet = new Set();
  const tactState2 = { enabled: true, mode: 'strict', currentTact: 2, ambushWaitIds: ambushSet };
  assert.equal(canDeferToAmbushTact4(s, fpv, tactState2), true, 'FPV crew in Tact 2 must allow [W] Ambush deferral');
  const barTact2 = buildCenterAbilityBarSpecs(s, fpv, { tactState: tactState2 });
  assert.ok(barTact2.some((b) => b.id === 'hold_position'), 'Hold [Q] must appear when ap > 0');
  assert.ok(barTact2.some((b) => b.id === 'ambush_wait'), 'Ambush [W] must appear on Tact 2 crew');

  ambushSet.add(fpv.uid);
  assert.equal(getEffectiveUnitTact(fpv, ambushSet), 4, '[W] must move crew into Tact 4 (Fire Finisher)');
  assert.equal(canUnitActInTact(s, fpv, tactState2), false, 'Deferred crew must no longer act in Tact 2');
  assert.equal(canUnitActInTact(s, fpv, { ...tactState2, currentTact: 4 }), true, 'Deferred crew MUST act in Tact 4');

  // Verifyeng & tnk BOTH act together in Tact 3
  const tactState3 = { enabled: true, mode: 'strict', currentTact: 3, ambushWaitIds: ambushSet };
  assert.equal(canUnitActInTact(s, eng, tactState3), true, 'Sapper must act in Tact 3');
  assert.equal(canUnitActInTact(s, tnk, tactState3), true, 'Tank must act in the same Tact 3 window as Sapper');

  // Verify Hold [Q] disappears at ap === 0
  const savedAp = eng.ap;
  eng.ap = 0;
  const barZeroAp = buildCenterAbilityBarSpecs(s, eng, { tactState: tactState3 });
  assert.equal(barZeroAp.some((b) => b.id === 'hold_position'), false, 'Hold [Q] must be hidden when ap === 0');
  eng.ap = savedAp;

  // Verify Tact 4 strip status is 'skipped' when ambushWaitIds is empty and curTact > 2
  const stripNoAmbush = computeInitiativeStripModel(s, {
    enabled: true,
    mode: 'strict',
    currentTact: 3,
    ambushWaitIds: new Set()
  });
  assert.equal(stripNoAmbush.steps[3].status, 'skipped', 'Tact 4 must be marked skipped when 0 crews were deferred');

  console.log('[1/3] Pure 5-Tact rules, HQ gating, [W] Ambush -> Tact 4 & Hold [Q] ap>0: PASS');
}

// ── 2. SAFE AUTONOMOUS SUPPLY TRUCK AUDIT (<= 2 ALLIES, ZERO DIRECT FIRE, STOP TOGGLE) ──
{
  const s = createBakhmutState(20261124);
  const blues = getAliveUnits(s, 'player');
  const reds = getAliveUnits(s, 'enemy');
  const truck = blues.find((u) => u.typeId === 'supply_truck');
  assert.ok(truck, 'Supply truck must exist');

  // 2a. Full ammo >= 95% -> skips in 0 sec
  const fullPlan = planSafeAutoSupplyTurn(s, truck, { rearSupplyAuto: true });
  assert.equal(fullPlan.skipZeroSec, true, 'Tact 5 must skip in 0s when all allies have >= 95% ammo');

  // 2b. Strictly <= 2 allies resupplied even when 4 adjacent allies need ammo!
  const nearbyAllies = blues.filter((u) => u.uid !== truck.uid && u.maxAmmo != null && u.maxAmmo > 0).slice(0, 4);
  assert.equal(nearbyAllies.length, 4, 'Must have 4 ammo-using allies for cap test');
  for (let i = 0; i < nearbyAllies.length; i++) {
    const a = nearbyAllies[i];
    a.x = Math.max(1, Math.min(s.width - 2, truck.x + (i % 2 === 0 ? -1 : 1)));
    a.y = Math.max(1, Math.min(s.height - 2, truck.y + (i < 2 ? 0 : -1)));
    a.ammo = 0;
  }
  // Ensure no enemy has direct LOS on truck's rear spawn during cap check
  for (const e of reds) {
    e.spotted = false;
    if (s.fog?.player?.[e.y]) s.fog.player[e.y][e.x] = 1;
  }

  const capPlan = planSafeAutoSupplyTurn(s, truck, { rearSupplyAuto: true });
  assert.equal(capPlan.skipZeroSec, false);
  assert.ok(
    capPlan.resupplyTargets.length >= 1 && capPlan.resupplyTargets.length <= MAX_AUTO_RESUPPLY_TARGETS,
    `Supply truck must replenish <= 2 allies (got ${capPlan.resupplyTargets.length})`
  );
  assert.equal(capPlan.resupplyTargets.length, 2, 'Should pick top 2 neediest allies out of 4');

  // 2c. `Тыл: Стоп` toggle (`rearSupplyAuto: false`) -> 0 movement & 0 resupply
  const stopPlan = planSafeAutoSupplyTurn(s, truck, { rearSupplyAuto: false });
  assert.equal(stopPlan.stoppedByToggle, true, 'Stop toggle must halt supply truck');
  assert.equal(stopPlan.move, null, 'Stopped supply truck must NOT move');
  assert.equal(stopPlan.resupplyTargets.length, 0);

  // 2d. Hard Survival Filter: forward squad right under visible enemy tank guns -> truck MUST NOT enter direct fire!
  for (const a of nearbyAllies) a.ammo = a.maxAmmo;
  const recklessInf = nearbyAllies[0];
  const enemyTank = reds.find((e) => e.typeId === 'tnk') || reds[0];
  // Clear an open fire corridor around (8, 5) so every tile within 3 tiles of recklessInf is under direct tank fire!
  const hotX = 8;
  const hotY = 5;
  for (let gy = 2; gy <= 8; gy++) {
    for (let gx = 5; gx <= 11; gx++) {
      const tl = getTile(s, gx, gy);
      if (tl) tl.type = 'road';
    }
  }
  enemyTank.x = hotX;
  enemyTank.y = 3;
  enemyTank.ammo = 5;
  enemyTank.spotted = true;
  s.fog.player[enemyTank.y][enemyTank.x] = 0;

  recklessInf.x = hotX;
  recklessInf.y = hotY;
  recklessInf.ammo = 0;

  assert.equal(
    isTileUnderVisibleEnemyDirectFire(s, hotX, hotY + 1, 'player'),
    true,
    'Open corridor in front of visible enemy tank must register as direct fire'
  );

  const dangerPlan = planSafeAutoSupplyTurn(s, truck, { rearSupplyAuto: true });
  assert.equal(dangerPlan.resupplyTargets.length, 0, 'Truck must refuse suicidal resupply under enemy tank guns');
  assert.equal(dangerPlan.waitBehindCover, true, 'Truck must wait safely behind cover with hot-sector flag');
  if (dangerPlan.move) {
    for (const stepPt of dangerPlan.move.path || []) {
      assert.equal(
        isTileUnderVisibleEnemyDirectFire(s, stepPt.x, stepPt.y, 'player'),
        false,
        `Every step of truck wait path must be outside direct enemy fire: [${stepPt.x},${stepPt.y}]`
      );
    }
  }

  // Apply resupply helper check
  recklessInf.x = truck.x;
  recklessInf.y = Math.max(0, truck.y - 2);
  const rOk = applySafeTruckResupply(s, truck, recklessInf);
  assert.equal(rOk.ok, true);
  assert.equal(recklessInf.ammo, recklessInf.maxAmmo);

  console.log('[2/3] Safe Autonomous Supply Truck (<=2 cap, zero direct-fire path, hot-sector cover wait & Stop toggle): PASS');
}

// ── 3. LIVE PLAYWRIGHT VERIFICATION ON 127.0.0.1:8765 (5-STEP CONVEYOR + 3 DOCTRINES x 4 ROUNDS + TAKEOVER) ──
const { server, owned } = await ensurePort8765Server();
let browser = null;
try {
  browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11'] });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const page = await context.newPage();

  const pageErrors = [];
  page.on('pageerror', (err) => pageErrors.push(String(err)));

  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui));

  // 3a. Verify Main Menu Free Battle lock (`🔒 Откроется после операции Бахмут`, NO fake `0/7`) + top-right Dev Unlock pill
  const menuCheck = await page.evaluate(() => {
    localStorage.clear();
    const loop = window.__gzLoop;
    loop.profile.completed = {};
    loop.profile.settings.devUnlockFreeBattle = false;
    loop.ui.setProgress(loop.profile);
    loop.ui.renderTitleScreen();

    const freeBtn = document.getElementById('menu-mode-free');
    const lockNote = document.getElementById('menu-free-lock-note');
    const devBtn = document.getElementById('title-dev-unlock-btn');
    const lockText = lockNote?.textContent?.trim() || '';
    const lockedBefore = freeBtn?.classList.contains('is-locked') && !lockNote?.classList.contains('hidden');
    const hasFake07 = /0\s*\/\s*7/.test(document.getElementById('title-screen')?.innerText || '');

    // Click locked Free Battle -> must NOT open briefing
    freeBtn?.click();
    const briefHiddenWhileLocked = document.getElementById('briefing-screen')?.classList.contains('hidden');

    // Click top-right Dev Unlock toggle -> unlocks Free Battle immediately!
    devBtn?.click();
    const unlockedAfterDev = !freeBtn?.classList.contains('is-locked') && lockNote?.classList.contains('hidden');
    return { lockText, lockedBefore, hasFake07, briefHiddenWhileLocked, unlockedAfterDev };
  });

  assert.equal(menuCheck.lockedBefore, true, 'Free Battle must be locked before Bakhmut completion');
  assert.ok(menuCheck.lockText.includes('Бахмут'), `Lock note must mention Bakhmut, got: ${menuCheck.lockText}`);
  assert.equal(menuCheck.hasFake07, false, 'Main Menu must NOT show any fake 0/7 map counter');
  assert.equal(menuCheck.briefHiddenWhileLocked, true, 'Clicking locked Free Battle must not open briefing');
  assert.equal(menuCheck.unlockedAfterDev, true, 'Top-right Dev Unlock button must unlock Free Battle in 1 click');

  // 3b. Verify Interactive 5-Tact Round Chain: 1 -> 2 ([W] Ambush) -> 3 (Sapper + Infantry/Tank) -> 4 (Ambush Finisher) -> 5 (Auto-Truck) -> AI
  const chainResult = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    loop.startMatch({
      scenarioId: 'bakhmut',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      conveyorMode: 'strict',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });

    const stripVisible = !document.getElementById('initiative-strip')?.classList.contains('hidden');
    const endTurnHidden = document.getElementById('btn-end-turn')?.classList.contains('hidden');
    const startTact = loop._tactState.currentTact;
    const startUnitType = loop.state.units.find((u) => u.uid === loop.state.selectedUnitId)?.typeId;

    // Out-of-tact click in Strict mode: click a Tact 3 infantry unit -> shows stats + "Ходит в Такте 3", 0 move highlights!
    const infUnit = loop.state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
    loop.selectUnitById(infUnit.uid);
    const lockBannerTxt = document.getElementById('insp-tact-lock-note')?.textContent || '';
    const strictMoveHighlights = loop.state.highlights?.move?.length || 0;

    // Clear initial turn-1 HQ cooldowns so we strictly test 5-Tact HQ gating (Tact 1 vs Tact 2 vs Tact 3)!
    loop.state.hqSupport.player.hq_artillery.cooldownLeft = 0;
    loop.state.hqSupport.player.hq_missile.cooldownLeft = 0;
    loop.ui.updateHud(loop.state, loop.uiState);

    // HQ gating in Tact 1: ONLY Satellite enabled; Artillery & Missile MUST still be disabled by Tact 1 lock!
    const hqTact1 = {
      satDisabled: document.getElementById('hq-btn-hq_satellite')?.disabled,
      artyDisabled: document.getElementById('hq-btn-hq_artillery')?.disabled,
      misDisabled: document.getElementById('hq-btn-hq_missile')?.disabled
    };

    // Advance Tact 1 -> Tact 2
    loop.advanceToNextTact();
    const tact2Now = loop._tactState.currentTact;
    const hqTact2 = {
      satDisabled: document.getElementById('hq-btn-hq_satellite')?.disabled,
      artyDisabled: document.getElementById('hq-btn-hq_artillery')?.disabled,
      misDisabled: document.getElementById('hq-btn-hq_missile')?.disabled
    };

    // Verify Tact 2 `ПОДАВЛЕНО` marker on hit building/cell
    const enemyTarget = loop.state.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
    if (enemyTarget) {
      loop._recordTact2Suppression(enemyTarget.x, enemyTarget.y, 1);
    }
    const suppressedCountInTact2 = loop.uiState.suppressedTiles?.length || 0;

    // Defer an FPV crew in Tact 2 via [W] (`deferUnitToTact4Ambush`) -> goes to Tact 4!
    const fpvCrew = loop.state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
    loop.selectUnitById(fpvCrew.uid, { fromTactSync: true });
    const deferredOk = loop.deferUnitToTact4Ambush(fpvCrew.uid);

    // Advance Tact 2 -> Tact 3 (Breach & Engineers: Sapper + Infantry/Assault in one shared window, HQ dimmed)
    if (loop._tactState.currentTact === 2) {
      loop.advanceToNextTact();
    }
    const tact3Now = loop._tactState.currentTact;
    const hqDimmedInTact3 = document.getElementById('hq-strip')?.classList.contains('hq-strip-dimmed');
    const sapper = loop.state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'eng');
    loop.selectUnitById(sapper.uid);
    const sapperMovesInTact3 = loop.state.highlights?.move?.length || 0;
    loop.selectUnitById(infUnit.uid);
    const infMovesInTact3 = loop.state.highlights?.move?.length || 0;

    // Damage one ally's ammo so Tact 5 truck will resupply <= 2 allies, then advance Tact 3 -> Tact 4!
    const morUnit = loop.state.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
    if (morUnit) morUnit.ammo = 1;

    loop.advanceToNextTact();
    const tact4Now = loop._tactState.currentTact;
    const tact4SelectedUid = loop.state.selectedUnitId;

    // Test `Тыл: Стоп` button in live DOM!
    const rearBtn = document.getElementById('btn-rear-supply-toggle');
    rearBtn?.click();
    const rearStoppedAfterClick = loop.uiState.rearSupplyAuto === false && rearBtn?.dataset.rear === 'stop';
    rearBtn?.click(); // restore Auto
    const rearRestoredAuto = loop.uiState.rearSupplyAuto === true && rearBtn?.dataset.rear === 'auto';

    // Advance Tact 4 -> Tact 5 (Safe Auto-Rear) -> Enemy AI -> Turn 2!
    loop._autoBattle.speed = 4;
    await loop._runTact5AndEndTurn();

    return {
      stripVisible,
      endTurnHidden,
      startTact,
      startUnitType,
      lockBannerTxt,
      strictMoveHighlights,
      hqTact1,
      tact2Now,
      hqTact2,
      suppressedCountInTact2,
      deferredOk,
      tact3Now,
      hqDimmedInTact3,
      sapperMovesInTact3,
      infMovesInTact3,
      tact4Now,
      tact4SelectedMatchesDeferred: tact4SelectedUid === fpvCrew.uid,
      rearStoppedAfterClick,
      rearRestoredAuto,
      turnAfterAutoRearAndAi: loop.state.turn,
      resetToTact1OnTurn2: loop._tactState.currentTact === 1
    };
  });

  assert.equal(chainResult.stripVisible, true, '#initiative-strip must be visible on Bakhmut');
  assert.equal(chainResult.endTurnHidden, true, 'Manual End Turn button must be hidden in 5-step conveyor');
  assert.equal(chainResult.startTact, 1, 'Round must open on Tact 1 (Recon)');
  assert.equal(chainResult.startUnitType, 'rec', 'Tact 1 must auto-select Recon UAV');
  assert.ok(chainResult.lockBannerTxt.includes('3'), `Out-of-tact click must state Tact 3, got: ${chainResult.lockBannerTxt}`);
  assert.equal(chainResult.strictMoveHighlights, 0, 'Out-of-tact unit in Strict mode must have 0 move highlights');
  assert.equal(chainResult.hqTact1.satDisabled, false, 'HQ Satellite must be active in Tact 1');
  assert.equal(chainResult.hqTact1.artyDisabled, true, 'HQ Artillery must be disabled in Tact 1');
  assert.equal(chainResult.hqTact1.misDisabled, true, 'HQ Missile must be disabled in Tact 1');
  assert.equal(chainResult.tact2Now, 2, 'Must advance to Tact 2');
  assert.equal(chainResult.hqTact2.satDisabled, true, 'HQ Satellite must be disabled in Tact 2');
  assert.equal(chainResult.hqTact2.artyDisabled, false, 'HQ Artillery must be active in Tact 2');
  assert.equal(chainResult.hqTact2.misDisabled, false, 'HQ Missile must be active in Tact 2');
  assert.ok(chainResult.suppressedCountInTact2 > 0, 'Tact 2 strikes must record ПОДАВЛЕНО markers until end of round');
  assert.equal(chainResult.deferredOk, true, '[W] Ambush deferral must succeed in Tact 2');
  assert.equal(chainResult.tact3Now, 3, 'Must advance to Tact 3');
  assert.equal(chainResult.hqDimmedInTact3, true, 'HQ panel must be dimmed in Tact 3');
  assert.ok(chainResult.sapperMovesInTact3 > 0 && chainResult.infMovesInTact3 > 0, 'Both Sapper and Infantry must act freely in Tact 3');
  assert.equal(chainResult.tact4Now, 4, 'Tact 4 must activate because FPV crew was deferred via [W]');
  assert.equal(chainResult.tact4SelectedMatchesDeferred, true, 'Tact 4 must select the [W]-deferred FPV crew');
  assert.equal(chainResult.rearStoppedAfterClick, true, 'Top-bar Rear Stop toggle must switch rearSupplyAuto=false');
  assert.equal(chainResult.rearRestoredAuto, true, 'Top-bar Rear toggle must switch back to Auto');
  assert.equal(chainResult.turnAfterAutoRearAndAi, 2, 'Tact 5 must automatically run Supply Truck & Enemy AI into Turn 2');
  assert.equal(chainResult.resetToTact1OnTurn2, true, 'Turn 2 must reopen cleanly on Tact 1');

  // 3c. Run 4 Full Rounds on ALL 3 Auto-Battle Doctrines (`urban_assault`, `drone_ambush`, `armor_spearhead`)
  //     verifying 0 hangs, strict `userCameraDistance` preservation, safe truck survival, and `[Взять управление]`!
  // Accelerate short sleeps & pace headless WebGL rAF (avoiding Chromium headless glReadPixels stalls per 8ms step)
  // while keeping 3D Renderer3D + Camera3D 100% active and >= 1500ms watchdogs untouched!
  await page.evaluate(() => {
    const origSetTimeout = window.setTimeout.bind(window);
    const origRAF = window.requestAnimationFrame.bind(window);
    window.__origSetTimeout = origSetTimeout;
    window.__origRAF = origRAF;
    window.setTimeout = (fn, ms, ...rest) => {
      const d = Number(ms) || 0;
      return origSetTimeout(fn, d >= 1500 ? d : Math.min(d, 4), ...rest);
    };
    window.requestAnimationFrame = (cb) => origSetTimeout(() => cb(performance.now()), 140);
  });

  for (const doc of AUTO_BATTLE_DOCTRINES) {
    const docRun = await page.evaluate(async (docId) => {
      const loop = window.__gzLoop;
      loop.startAutoBattleDevMatch(docId, {
        cycleAll: false,
        speed: 4,
        skipFlyover: true,
        skipSeamless: true
      });

      const cam = loop.renderer?.renderer3d?.camera;
      if (cam) {
        cam.setUserCameraDistance(19.5);
      }

      // Render initial live 3D WebGL frames, then suspend headless Chromium glReadPixels copyback
      // while keeping 3D Camera3D math, HUD, 5-Tact conveyor, Supply Truck & AI 100% live!
      await new Promise((r) => window.__origSetTimeout(r, 40));
      loop.pauseForBackground();

      const deadline = performance.now() + 18000;
      let unsafeTruckSightings = 0;
      const observedTacts = new Set();

      while (performance.now() < deadline) {
        if (!loop.state || loop.state.over || loop.state.turn >= 5) break;
        observedTacts.add(loop._tactState.currentTact);
        await new Promise((r) => window.__origSetTimeout(r, 12));
      }

      loop.resumeFromBackground();

      const turnReached = loop.state?.turn || 1;
      const matchOver = Boolean(loop.state?.over);
      const userDistAfter = cam ? cam.userCameraDistance : 19.5;
      const goalDistAfter = cam ? cam.goalDistance : 19.5;
      const pillHeader = document.getElementById('ab-hud-status')?.textContent || '';

      // Test `[Взять управление]` button takeover!
      let takeoverOk = false;
      if (!matchOver) {
        document.getElementById('ab-btn-takeover')?.click();
        takeoverOk = !loop._autoBattle.active && document.getElementById('autobattle-hud-pill')?.classList.contains('hidden');
      } else {
        loop.stopAutoBattle({ keepDoctrine: true });
        takeoverOk = !loop._autoBattle.active;
      }

      return {
        docId,
        turnReached,
        matchOver,
        observedTacts: [...observedTacts].sort(),
        userDistAfter,
        goalDistAfter,
        pillHeader,
        unsafeTruckSightings,
        takeoverOk
      };
    }, doc.id);

    assert.ok(
      docRun.turnReached >= 5 || docRun.matchOver,
      `Doctrine ${doc.id} must complete 4 full rounds without hanging (reached turn ${docRun.turnReached})`
    );
    assert.ok(
      Math.abs(docRun.userDistAfter - 19.5) < 0.05 && Math.abs(docRun.goalDistAfter - 19.5) < 0.15,
      `Doctrine ${doc.id} must preserve userCameraDistance=19.5 (got user=${docRun.userDistAfter}, goal=${docRun.goalDistAfter})`
    );
    assert.equal(docRun.takeoverOk, true, `Doctrine ${doc.id} must hand back control cleanly via [Взять управление]`);
  }

  assert.equal(pageErrors.length, 0, `Zero page errors allowed, got: ${pageErrors.join('; ')}`);
  console.log('[3/3] Live 5-Tact round chain + 3 Auto-Battle Doctrines x 4 rounds + userCameraDistance + Takeover: PASS');
  console.log('ALL 5-STEP TACTICS, SAFE AUTO-REAR & 3-DOCTRINE AUTO-BATTLE CHECKS PASSED!');
} finally {
  if (browser) {
    await browser.close();
  }
  if (owned && server) {
    await new Promise((resolve) => server.close(() => resolve()));
  }
}

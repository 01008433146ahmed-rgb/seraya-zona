#!/usr/bin/env -S deno run --allow-read
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Comprehensive UI Interaction & Coach Audit
// Verifies 100% 1-click executability of Advisor ("Подсказка штаба") steps,
// direct special ability clicks (Recon, RER, Resupply, Sapper Disarm/Repair),
// 2-step approach sync, HQ Satellite aftermath, 0-ammo & EW dome edge cases,
// entrenching, building garrison/exit, Undo Z snapshot, Victory end-state,
// across ALL 3 Tutorials, ALL 8 Tactical Puzzles, ALL 7 Campaign + Free Battle!
// Run: deno run --allow-read scripts/ui_interaction_audit.mjs
// ═══════════════════════════════════════════════════════════════════════════

import {
  SCENARIOS,
  TUTORIAL_SCENARIOS,
  GAME_CONSTANTS,
  getUnitType
} from '../src/core/config.js';
import {
  createInitialState,
  serializeState,
  deserializeState,
  getAliveUnits,
  getUnitById,
  getUnitAt,
  getTile,
  setSelectedUnit,
  setActionMode,
  clearHighlights
} from '../src/core/state.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { CombatSystem } from '../src/core/combat.js';
import { AIController } from '../src/core/ai.js';
import { I18N } from '../src/i18n.js';
import { PUZZLE_DEFS } from '../src/ui/tacticalPuzzles.js';
import {
  getReconCastRange,
  getUnitSpecialAbilityZone,
  resolveDirectAbilityClick,
  sanitizeGuideStepOneClick
} from '../src/ui/interactionRules.js';

let totalChecks = 0;
let failures = [];

function assert(cond, msg) {
  totalChecks++;
  if (!cond) {
    failures.push(msg);
    console.error(`  [FAIL] ${msg}`);
  }
}

function initMatch(scenarioId, seed = 4242) {
  const s = createInitialState({ scenarioId, rngSeed: seed, aiDifficulty: 'medium', lang: 'ru' });
  MapEngine.generateMap(s);
  UnitManager.spawnScenarioForces(s, null, null);
  s.activeTeam = 'player';
  s.phase = 0;
  UnitManager.startTeamTurn(s, 'player');
  return s;
}

function populateUiHighlights(s, su) {
  clearHighlights(s);
  if (!su || !su.alive) return;
  s.highlights.move = MapEngine.getReachableTiles(s, su) || [];
  const targets = CombatSystem.getValidAttackTargets(s, su) || [];
  s.highlights.attack = targets.map((tg) => ({ x: tg.x, y: tg.y, targetId: tg.targetId }));
}

/**
 * Mirrors GameLoop.handleTileClick() 1-click UI execution strictly for a sanitized guide step!
 */
function simulateUiClickForStep(s, step) {
  if (!step || step.kind === 'end_turn' || step.kind === 'toggle_flir') {
    return { done: true, ok: true };
  }

  // HQ support button + target click
  if (step.kind === 'hq_satellite' || step.kind === 'hq_artillery' || step.kind === 'hq_missile') {
    if (step.needsBtnFirst) {
      // Simulate clicking the highlighted HQ Support button on left strip
      assert(Boolean(step.highlightBtnId), `HQ step ${step.kind} missing highlightBtnId`);
      setActionMode(s, step.kind);
      const afterBtn = sanitizeGuideStepOneClick(s, step);
      assert(afterBtn && !afterBtn.needsBtnFirst, `HQ step ${step.kind} still needsBtnFirst after arming`);
    }
    const res = CombatSystem.executeHqSupport(s, 'player', step.kind, step.toX, step.toY);
    setActionMode(s, 'normal');
    return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || 'hq_failed' };
  }

  const su = step.unitId != null ? getUnitById(s, step.unitId) : null;
  if (!su || !su.alive) return { done: false, ok: false, reason: 'unit_missing' };

  // Step 1: select unit & populate highlights (just like real UI click!)
  setSelectedUnit(s, su.uid);
  setActionMode(s, 'normal');
  populateUiHighlights(s, su);

  const tx = step.toX;
  const ty = step.toY;

  // Step 2: execute EXACT same UI click dispatch priority as src/main.js!
  // 2.9 Direct special ability click
  const direct = resolveDirectAbilityClick(s, su, tx, ty, step);
  if (direct) {
    if (direct.action === 'recon') {
      const res = CombatSystem.executeRecon(s, su, tx, ty);
      return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || 'direct_recon_fail' };
    }
    if (direct.action === 'resupply' && direct.targetUnit) {
      const res = UnitManager.resupplyUnit(s, su, direct.targetUnit);
      return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || 'direct_resupply_fail' };
    }
    if (direct.action === 'engineer_disarm' || direct.action === 'repair') {
      const res = UnitManager.executeEngineerAction(s, su, tx, ty, direct.action);
      return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || 'direct_eng_fail' };
    }
    if (direct.action === 'recon_out_of_range') {
      return { done: false, ok: false, reason: `guide_recon_out_of_range(need=${direct.need})` };
    }
  }

  // EW self-tap
  if (su.typeId === 'ew' && step.kind === 'ew' && tx === su.x && ty === su.y) {
    const res = CombatSystem.activateEw(s, su);
    return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || 'ew_fail' };
  }

  // 4. Direct attack
  const validHit = (s.highlights.attack || []).find((a) => a.x === tx && a.y === ty);
  if (validHit && (step.kind === 'attack' || step.kind === 'fpv')) {
    const res = CombatSystem.resolveAttack(s, su, tx, ty);
    return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || 'attack_fail' };
  }

  // 5. Reachable movement
  const reach = (s.highlights.move || []).find((m) => m.x === tx && m.y === ty);
  if (reach && (step.kind === 'move' || step.kind === 'hq_capture')) {
    const rp = reach.path;
    const isParadropJump = Array.isArray(rp) && rp.length === 2 &&
      (Math.abs(rp[1].x - rp[0].x) + Math.abs(rp[1].y - rp[0].y)) > 1;
    const res = UnitManager.moveUnit(s, su, tx, ty, isParadropJump ? null : (rp || null));
    return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || 'move_fail' };
  }

  // Engineer / paradrop fallback actions emitted by coach
  if (step.kind === 'paradrop') {
    const res = UnitManager.deployParatrooper(s, su, tx, ty);
    return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || 'paradrop_fail' };
  }
  if (step.kind && step.kind.startsWith('engineer_')) {
    const res = UnitManager.executeEngineerAction(s, su, tx, ty, step.kind);
    return { done: false, ok: Boolean(res?.ok), reason: res?.reasonKey || 'eng_fail' };
  }

  return { done: false, ok: false, reason: `unhandled_click(kind=${step.kind}, unit=${su.typeId}, to=${tx},${ty})` };
}

function auditScenarioFlow(scenarioId, maxTurns = 6, seed = 4242) {
  const s = initMatch(scenarioId, seed);
  let stepsExecuted = 0;
  let scenarioFails = 0;

  for (let turn = 1; turn <= maxTurns && !s.over; turn++) {
    let guard = 0;
    const seenKeys = new Set();
    while (!s.over && s.activeTeam === 'player' && guard < 28) {
      guard++;
      const raw = AIController.computeBestPlayerMove(s);
      const step = sanitizeGuideStepOneClick(s, raw);
      if (!step || step.kind === 'end_turn') break;

      const sKey = `${step.kind}:${step.unitId ?? 'hq'}:${step.toX},${step.toY}:${step.isApproachStep ? 1 : 0}`;
      if (seenKeys.has(sKey)) {
        scenarioFails++;
        assert(false, `[${scenarioId} T${turn} step ${guard}] Guide infinite loop detected on ${sKey}`);
        break;
      }
      seenKeys.add(sKey);

      const exec = simulateUiClickForStep(s, step);
      stepsExecuted++;
      if (!exec.ok) {
        scenarioFails++;
        assert(false, `[${scenarioId} T${turn} step ${guard}] Guide step failed 1-click UI execution: ${exec.reason} (kind=${step.kind}, unitId=${step.unitId}, to=${step.toX},${step.toY})`);
        break;
      }

      const vic = CombatSystem.checkVictory(s);
      if (vic?.over || s.over) break;
    }

    if (s.over) break;
    // End player turn -> run AI turn -> start next player turn
    s.activeTeam = 'enemy';
    UnitManager.startTeamTurn(s, 'enemy');
    AIController.runAiTurnSync(s);
    const vicAfterAi = CombatSystem.checkVictory(s);
    if (vicAfterAi?.over || s.over) break;
    s.turn += 1;
    s.activeTeam = 'player';
    UnitManager.startTeamTurn(s, 'player');
  }

  console.log(`  ${scenarioId.padEnd(20)} | Steps: ${String(stepsExecuted).padStart(3)} | Over: ${String(Boolean(s.over)).padEnd(5)} | Desyncs: ${scenarioFails}`);
}

console.log('═══════════════════════════════════════════════════════════════════');
console.log('GREY ZONE 2026 — UI INTERACTION & 1-CLICK COACH AUDIT');
console.log('═══════════════════════════════════════════════════════════════════');

// ── 1. ALL 3 TUTORIALS ────────────────────────────────────────────────────
console.log('\n[1] TUTORIALS (Lessons 1, 2, 3):');
for (const tut of TUTORIAL_SCENARIOS) {
  auditScenarioFlow(tut.id, 6, 1001);
}

// ── 2. ALL 7 CAMPAIGN & FREE BATTLE SCENARIOS (2 seeds each!) ──────────────
console.log('\n[2] CAMPAIGN & FREE BATTLE SCENARIOS (2 seeds x 6 turns):');
for (const sc of SCENARIOS) {
  auditScenarioFlow(sc.id, 6, 2026);
  auditScenarioFlow(sc.id, 5, 7777);
}

// ── 3. SPECIFIC CRITICAL EDGE CASES (Satellite -> Recon [6,2], 2-step approach, 0-ammo, EW dome, Eng, Garrison, Undo Z, Victory) ──
console.log('\n[3] CRITICAL INTERACTION EDGE CASES:');

// 3a. Lesson 1: HQ Satellite reveals Tank at [6,2], then Recon UAV 1-clicks visible Tank [6,2]!
{
  const s = initMatch('tut_1_fpv', 101);
  const satRes = CombatSystem.executeHqSupport(s, 'player', 'hq_satellite', 6, 2);
  assert(satRes?.ok, 'L1 HQ Satellite failed on [6,2]');
  const rec = getAliveUnits(s, 'player').find((u) => u.typeId === 'rec');
  const enemy = getAliveUnits(s, 'enemy')[0];
  assert(Boolean(rec && enemy), 'L1 missing rec or enemy');
  if (rec && enemy) {
    setSelectedUnit(s, rec.uid);
    populateUiHighlights(s, rec);
    const zone = getUnitSpecialAbilityZone(s, rec);
    assert(zone && zone.kind === 'recon' && zone.borderTiles.length > 0, 'Recon UAV cyan abilityZone ring missing');
    const direct = resolveDirectAbilityClick(s, rec, enemy.x, enemy.y);
    assert(direct && direct.action === 'recon', `Direct click by Recon UAV on visible enemy [${enemy.x},${enemy.y}] returned ${direct?.action} instead of 'recon'`);
    const recRes = CombatSystem.executeRecon(s, rec, enemy.x, enemy.y);
    assert(recRes?.ok, 'Direct executeRecon on visible enemy failed');
  }
  console.log('  3a. L1 HQ Satellite + Recon UAV 1-click on visible enemy & cyan zone: OK');
}

// 3b. 2-step Approach Sync: Recon UAV far away from target -> STEP 2 MUST point to reachable GREEN tile first!
{
  const s = initMatch('dnipro', 777);
  const rec = getAliveUnits(s, 'player').find((u) => u.typeId === 'rec');
  if (rec) {
    const farX = Math.min(s.width - 1, rec.x + 12);
    const farY = Math.min(s.height - 1, rec.y + 6);
    const fakeFarStep = {
      kind: 'recon',
      unitId: rec.uid,
      fromX: rec.x,
      fromY: rec.y,
      toX: farX,
      toY: farY,
      moveKey: 'coach.move_recon',
      whyKey: 'coach.why_recon',
      params: { unit: 'unit.rec.name', x: farX, y: farY }
    };
    const sanitized = sanitizeGuideStepOneClick(s, fakeFarStep);
    const reach = MapEngine.getReachableTiles(s, rec) || [];
    const isReachable = reach.some((r) => r.x === sanitized?.toX && r.y === sanitized?.toY);
    assert(sanitized && sanitized.kind === 'move' && sanitized.isApproachStep === true && isReachable,
      `Far recon step was not converted into reachable green approach tile! Got kind=${sanitized?.kind}, to=${sanitized?.toX},${sanitized?.toY}`);
    const outDirect = resolveDirectAbilityClick(s, rec, farX, farY);
    assert(outDirect?.action === 'recon_out_of_range', `Expected recon_out_of_range for distant tile, got ${outDirect?.action}`);
  }
  console.log('  3b. 2-step approach sync (out-of-range recon -> green approach tile): OK');
}

// 3c. Direct 1-click Supply Truck Resupply + 0-ammo Advisor check!
{
  const s = initMatch('tut_2_ew_supply', 303);
  const truck = getAliveUnits(s, 'player').find((u) => u.typeId === 'supply_truck');
  const combat = getAliveUnits(s, 'player').find((u) => u.typeId !== 'supply_truck' && u.maxAmmo != null);
  assert(Boolean(truck && combat), 'L2 missing supply_truck or ammo unit');
  if (truck && combat) {
    combat.ammo = 0;
    // Place truck adjacent to combat unit
    truck.x = Math.max(0, combat.x - 1);
    truck.y = combat.y;
    setSelectedUnit(s, truck.uid);
    populateUiHighlights(s, truck);
    const zone = getUnitSpecialAbilityZone(s, truck);
    assert(zone && zone.kind === 'resupply' && zone.targetTiles.some((t) => t.uid === combat.uid),
      'Supply truck abilityZone did not highlight 0-ammo ally');
    const direct = resolveDirectAbilityClick(s, truck, combat.x, combat.y);
    assert(direct && direct.action === 'resupply', `Supply truck 1-click on 0-ammo ally returned ${direct?.action}`);
    const res = UnitManager.resupplyUnit(s, truck, combat);
    assert(res?.ok && combat.ammo > 0, 'Supply truck resupply failed to restore ammo');
    // Verify 0-ammo combat unit does not receive invalid attack step
    combat.ammo = 0;
    const fakeAttack = {
      kind: 'attack', unitId: combat.uid, fromX: combat.x, fromY: combat.y,
      toX: getAliveUnits(s, 'enemy')[0].x, toY: getAliveUnits(s, 'enemy')[0].y,
      moveKey: 'coach.move_attack', whyKey: 'coach.why_attack', params: {}
    };
    const san0 = sanitizeGuideStepOneClick(s, fakeAttack);
    assert(san0 === null, '0-ammo unit still received an invalid attack guide step');
  }
  console.log('  3c. Supply truck 1-click resupply + 0-ammo guard: OK');
}

// 3d. Sapper 1-click Mine Disarm + Entrench (`engineer_trench`) + Building Garrison & Exit!
{
  const s = initMatch('bakhmut', 505);
  const eng = getAliveUnits(s, 'player').find((u) => u.typeId === 'eng');
  if (eng) {
    const mx = Math.min(s.width - 1, eng.x + 1);
    const my = eng.y;
    s.grid[my][mx].type = 'minefield';
    // Clear any unit standing there
    const occ = getUnitAt(s, mx, my);
    if (occ && occ.uid !== eng.uid) occ.alive = false;
    setSelectedUnit(s, eng.uid);
    populateUiHighlights(s, eng);
    const zone = getUnitSpecialAbilityZone(s, eng);
    assert(zone && zone.kind === 'engineer' && zone.targetTiles.some((t) => t.x === mx && t.y === my),
      'Sapper abilityZone did not highlight adjacent minefield');
    const direct = resolveDirectAbilityClick(s, eng, mx, my);
    assert(direct && direct.action === 'engineer_disarm', `Sapper 1-click on adjacent minefield returned ${direct?.action}`);
    const dRes = UnitManager.executeEngineerAction(s, eng, mx, my, 'engineer_disarm');
    assert(dRes?.ok && s.grid[my][mx].type !== 'minefield', 'Sapper failed to disarm minefield');

    // Test entrenching on fresh grass tile
    eng.acted = false;
    eng.ap = 3;
    s.grid[eng.y][eng.x].type = 'grass';
    const tRes = UnitManager.executeEngineerAction(s, eng, eng.x, eng.y, 'engineer_trench');
    assert(tRes?.ok && s.grid[eng.y][eng.x].type === 'trench', 'Engineer entrench failed');

    // Test 1-click Sapper repair of adjacent immobilized armor
    const allyArmor = getAliveUnits(s, 'player').find((u) => u.uid !== eng.uid && (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv'));
    if (allyArmor) {
      eng.acted = false;
      eng.ap = 3;
      const rx = Math.max(0, eng.x - 1);
      const ry = eng.y;
      const occ2 = getUnitAt(s, rx, ry);
      if (occ2 && occ2.uid !== eng.uid && occ2.uid !== allyArmor.uid) occ2.alive = false;
      allyArmor.x = rx;
      allyArmor.y = ry;
      allyArmor.status = 'immobilized';
      const directRep = resolveDirectAbilityClick(s, eng, rx, ry);
      assert(directRep && directRep.action === 'repair', `Sapper 1-click on adjacent immobilized armor returned ${directRep?.action}`);
      const rRes = UnitManager.executeEngineerAction(s, eng, rx, ry, 'repair');
      assert(rRes?.ok && allyArmor.status !== 'immobilized', 'Sapper repair failed to clear immobilized status');
    }
  }

  // Test RER Station 1-click SIGINT scan & cyan zone
  const sRer = initMatch('kyiv_highway_2022', 606);
  const rer = getAliveUnits(sRer, 'player').find((u) => u.typeId === 'rer_station');
  if (rer) {
    setSelectedUnit(sRer, rer.uid);
    populateUiHighlights(sRer, rer);
    const zRer = getUnitSpecialAbilityZone(sRer, rer);
    assert(zRer && zRer.kind === 'rer' && zRer.borderTiles.length > 0, 'RER station abilityZone missing');
    const directRer = resolveDirectAbilityClick(sRer, rer, rer.x, rer.y);
    assert(directRer && directRer.action === 'recon', `RER 1-click self-scan returned ${directRer?.action}`);
  }

  // Test Infantry garrisoning a building AND exiting cleanly!
  const inf = getAliveUnits(s, 'player').find((u) => u.typeId === 'inf' || u.typeId === 'ass');
  if (inf) {
    const bx = Math.min(s.width - 1, inf.x + 1);
    const by = inf.y;
    const ox = inf.x, oy = inf.y;
    const occ = getUnitAt(s, bx, by);
    if (occ && occ.uid !== inf.uid) occ.alive = false;
    s.grid[by][bx].type = 'building';
    s.grid[oy][ox].type = 'road';
    inf.ap = 4;
    const inRes = UnitManager.moveUnit(s, inf, bx, by);
    assert(inRes?.ok && inf.x === bx && inf.y === by, 'Infantry failed to enter building garrison');
    inf.ap = 4;
    const outRes = UnitManager.moveUnit(s, inf, ox, oy);
    assert(outRes?.ok && inf.x === ox && inf.y === oy, 'Infantry failed to exit building garrison');
  }
  console.log('  3d. Sapper 1-click disarm + entrench + building garrison/exit: OK');
}

// 3e. Undo Z Snapshot Fidelity + EW Dome Radio Drone Check + Victory End-State!
{
  const s = initMatch('tut_1_fpv', 808);
  const fpv = getAliveUnits(s, 'player').find((u) => u.typeId === 'fpv');
  assert(Boolean(fpv), 'L1 missing FPV');
  if (fpv) {
    const snap = serializeState(s);
    const origX = fpv.x, origY = fpv.y, origAp = fpv.ap;
    const reach = MapEngine.getReachableTiles(s, fpv) || [];
    if (reach.length > 0) {
      const mRes = UnitManager.moveUnit(s, fpv, reach[0].x, reach[0].y);
      assert(mRes?.ok, 'Undo test move failed');
      const restored = deserializeState(snap);
      const rFpv = getUnitById(restored, fpv.uid);
      assert(rFpv && rFpv.x === origX && rFpv.y === origY && rFpv.ap === origAp, 'Undo Z snapshot failed to restore exact coordinates/AP');
    }
  }
  // EW dome vs radio drone & fiber-optic immunity check (Lesson 2)
  const sEw = initMatch('tut_2_ew_supply', 809);
  const enemyEw = getAliveUnits(sEw, 'enemy').find((u) => u.typeId === 'ew');
  const pFpv = getAliveUnits(sEw, 'player').find((u) => u.typeId === 'fpv');
  const pFiber = getAliveUnits(sEw, 'player').find((u) => u.typeId === 'fpv_fiber');
  if (enemyEw) {
    CombatSystem.activateEw(sEw, enemyEw);
    assert((sEw.ewZones || []).length > 0, 'EW activation did not spawn an active EW dome');
    if (pFiber) {
      // Position fiber FPV adjacent to EW station and reveal tile
      pFiber.x = Math.max(0, enemyEw.x - 1);
      pFiber.y = enemyEw.y;
      if (sEw.fog?.player?.[enemyEw.y]) sEw.fog.player[enemyEw.y][enemyEw.x] = 0;
      const pvFiber = CombatSystem.previewAttack(sEw, pFiber, enemyEw.x, enemyEw.y);
      assert(pvFiber?.valid && !pvFiber?.ewBlocked, 'Fiber-optic FPV was incorrectly blocked by EW dome');
    }
    if (pFpv) {
      pFpv.x = Math.max(0, enemyEw.x - 1);
      pFpv.y = Math.min(sEw.height - 1, enemyEw.y + 1);
      if (sEw.fog?.player?.[enemyEw.y]) sEw.fog.player[enemyEw.y][enemyEw.x] = 0;
      const pvRadio = CombatSystem.previewAttack(sEw, pFpv, enemyEw.x, enemyEw.y);
      assert(pvRadio && (!pvRadio.valid || pvRadio.ewBlocked || pvRadio.jammed), 'Radio FPV inside EW dome was not flagged/jammed by EW');
    }
  }

  // Victory transition check
  for (const e of getAliveUnits(s, 'enemy')) {
    e.hp = 0;
    e.alive = false;
  }
  const vic = CombatSystem.checkVictory(s);
  assert(vic?.over && vic.winner === 'player', 'Victory check did not conclude match when all enemies eliminated');
  console.log('  3e. Undo Z snapshot fidelity + EW dome radio/fiber check + Victory check: OK');
}

// ── 4. ALL 8 TACTICAL PUZZLES STRUCTURAL & i18n AUDIT ─────────────────────
console.log('\n[4] TACTICAL TRAINER (ALL 8 MICRO-PUZZLES):');
assert(PUZZLE_DEFS.length === 8, `Expected 8 puzzles, got ${PUZZLE_DEFS.length}`);
for (const pz of PUZZLE_DEFS) {
  const titleKey = `pz.${pz.id}.title`;
  const goalKey = `pz.${pz.id}.goal`;
  const hintKey = `pz.${pz.id}.hint`;
  const winKey = `pz.${pz.id}.win`;
  assert(titleKey in I18N.ru && titleKey in I18N.en, `Missing i18n title for puzzle ${pz.id}`);
  assert(goalKey in I18N.ru && goalKey in I18N.en, `Missing i18n goal for puzzle ${pz.id}`);
  assert(hintKey in I18N.ru && hintKey in I18N.en, `Missing i18n hint for puzzle ${pz.id}`);
  assert(winKey in I18N.ru && winKey in I18N.en, `Missing i18n win for puzzle ${pz.id}`);
  if (pz.kind === 'board') {
    assert(Array.isArray(pz.units) && pz.units.length >= 2, `Puzzle ${pz.id} missing units`);
    for (const u of pz.units) {
      assert(u.x >= 0 && u.x < pz.cols && u.y >= 0 && u.y < pz.rows, `Puzzle ${pz.id} unit ${u.id} out of bounds`);
      assert(Boolean(getUnitType(u.typeId)), `Puzzle ${pz.id} unknown unit type ${u.typeId}`);
    }
    if (pz.moveTargets) {
      for (const [uid, targets] of Object.entries(pz.moveTargets)) {
        assert(pz.units.some((u) => u.id === uid), `Puzzle ${pz.id} moveTargets references unknown unit ${uid}`);
        for (const tPos of targets) {
          assert(tPos.x >= 0 && tPos.x < pz.cols && tPos.y >= 0 && tPos.y < pz.rows, `Puzzle ${pz.id} moveTarget out of bounds`);
        }
      }
    }
  }
}
console.log(`  Verified ${PUZZLE_DEFS.length}/8 Tactical Puzzles (board bounds, unit defs, RU/EN i18n): OK`);

// ── SUMMARY ───────────────────────────────────────────────────────────────
console.log('\n═══════════════════════════════════════════════════════════════════');
if (failures.length === 0) {
  console.log(`UI INTERACTION AUDIT: 100% PASSED! (${totalChecks}/${totalChecks} checks, 0 desyncs)`);
  console.log('═══════════════════════════════════════════════════════════════════');
  if (typeof Deno !== 'undefined') Deno.exit(0);
  else process.exit(0);
} else {
  console.error(`UI INTERACTION AUDIT: FAILED (${failures.length} failures out of ${totalChecks} checks)`);
  console.log('═══════════════════════════════════════════════════════════════════');
  if (typeof Deno !== 'undefined') Deno.exit(1);
  else process.exit(1);
}

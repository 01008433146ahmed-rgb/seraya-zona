#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Заход 2.8б + 2.8в Headless Unit Audit (Pure src/core/)
// Verifies deterministically on `bakhmut`:
//   1. Calibrated Tank TTK (front 35..48 HP, flank/rear 65..78 HP, rifles <= 1 HP)
//   2. Exact No-Casino Damage Preview (`predictedDmg`, `expectedHpAfter`, `flankHit`/`rearHit`)
//   3. APC vs Tank role split + Tank-rush building RPG ambush (45 HP + 0 AP)
//   4. Instant ambush break (`ambushBroken = true`)
//   5. Blind indirect fire (`needs_spot`) & Sky War (`ew_jammed` vs `ewBypassed`)
//   6. 2-Phase Enemy Mortar Telegraph (evade = 0 dmg, stay = hit, hit mortar = cancelled)
//   7. Spotted Ambush Armor Street Fire-Lane Telegraph (`armorFireLanes`, clears on ambushBroken)
//   8. Role-Based AI + Anti-Turtle Zeroing-In (`stationaryTurns >= 2`) + Turn Limit (`12`)
// ═══════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { getScenarioById } from '../src/core/config.js';
import { createInitialState } from '../src/core/state.js';
import { UnitManager } from '../src/core/units.js';
import { CombatSystem } from '../src/core/combat.js';
import { AIController } from '../src/core/ai.js';

function makeFlatBakhmut(seed = 20260228) {
  const scen = getScenarioById('bakhmut');
  const s = createInitialState({
    scenarioId: 'bakhmut',
    scenario: scen,
    width: 18,
    height: 14,
    rngSeed: seed,
    lang: 'ru'
  });
  for (let y = 0; y < s.height; y++) {
    for (let x = 0; x < s.width; x++) {
      s.grid[y][x].type = 'road';
      s.grid[y][x].hp = 0;
      s.grid[y][x].maxHp = 0;
      s.elevation[y][x] = 0;
      s.fog.player[y][x] = 0;
      s.fog.ai[y][x] = 0;
    }
  }
  s.units = [];
  s.ewZones = [];
  s.spottedTiles = [];
  s.pendingTelegraphs = [];
  s.armorFireLanes = [];
  s.activeTeam = 'player';
  return s;
}

function addUnit(s, typeId, team, x, y, extra = {}) {
  const u = UnitManager.createUnit(s, typeId, team, x, y);
  Object.assign(u, extra);
  s.units.push(u);
  return u;
}

const report = {};

// ── 1. Calibrated Tank TTK & Exact Deterministic Preview (Front 35..48, Flank/Rear 65..78, Rifle <= 1) ──
{
  const s = makeFlatBakhmut(101);
  // Enemy tank at (8,5), maxHp = 100, facing South (-PI/2 -> +y)
  const enemyTnk = addUnit(s, 'tnk', 'enemy', 8, 5, { facingYaw: -Math.PI / 2, spotted: true, hp: 100, maxHp: 100 });
  const playerInf = addUnit(s, 'inf', 'player', 8, 7);
  const playerAss = addUnit(s, 'ass', 'player', 8, 8);
  const playerTnkFront = addUnit(s, 'tnk', 'player', 8, 9);
  const playerFpvFront = addUnit(s, 'fpv', 'player', 8, 10);
  const playerFiberFront = addUnit(s, 'fpv_fiber', 'player', 8, 8);
  const playerTnkFlank = addUnit(s, 'tnk', 'player', 11, 5);
  const playerTnkRear = addUnit(s, 'tnk', 'player', 8, 2);
  const playerFpvFlank = addUnit(s, 'fpv', 'player', 12, 5);
  const playerFiberRear = addUnit(s, 'fpv_fiber', 'player', 8, 3);

  const pInf = CombatSystem.previewAttack(s, playerInf, 8, 5);
  assert.ok(pInf.predictedDmg <= 1, `inf rifle vs tank front must be <= 1, got ${pInf.predictedDmg}`);
  const pAssMg = CombatSystem.previewAttack(s, playerAss, 8, 5, { weaponMode: 'mg' });
  assert.ok(pAssMg.predictedDmg <= 1, `ass rifle vs tank front must be <= 1, got ${pAssMg.predictedDmg}`);

  const pTnkF = CombatSystem.previewAttack(s, playerTnkFront, 8, 5);
  const pFpvF = CombatSystem.previewAttack(s, playerFpvFront, 8, 5);
  const pFibF = CombatSystem.previewAttack(s, playerFiberFront, 8, 5);
  const pRpgF = CombatSystem.previewAttack(s, playerAss, 8, 5, { weaponMode: 'rpg' });

  for (const [lbl, p] of [['tnk->tnk front', pTnkF], ['fpv->tnk front', pFpvF], ['fpv_fiber->tnk front', pFibF]]) {
    assert.equal(p.hitArc, 'front', `${lbl} hitArc`);
    assert.ok(p.predictedDmg >= 35 && p.predictedDmg <= 48, `${lbl} must be 35..48 HP (no one-shot), got ${p.predictedDmg}`);
    assert.equal(p.minDamage, p.predictedDmg, `${lbl} deterministic min===predicted`);
    assert.equal(p.maxDamage, p.predictedDmg, `${lbl} deterministic max===predicted`);
    assert.equal(p.expectedHpAfter, 100 - p.predictedDmg, `${lbl} expectedHpAfter`);
    assert.equal(p.hitChance, 1, `${lbl} hitChance===1.0`);
  }
  assert.ok(pRpgF.predictedDmg >= 45 && pRpgF.predictedDmg <= 55, `RPG-7 front vs tank must be 45..55, got ${pRpgF.predictedDmg}`);

  const pTnkFlank = CombatSystem.previewAttack(s, playerTnkFlank, 8, 5);
  const pTnkRear = CombatSystem.previewAttack(s, playerTnkRear, 8, 5);
  const pFpvFlank = CombatSystem.previewAttack(s, playerFpvFlank, 8, 5);
  const pFibRear = CombatSystem.previewAttack(s, playerFiberRear, 8, 5);

  assert.equal(pTnkFlank.flankHit, true);
  assert.equal(pTnkRear.rearHit, true);
  for (const [lbl, p] of [['tnk flank', pTnkFlank], ['tnk rear', pTnkRear], ['fpv flank', pFpvFlank], ['fiber rear', pFibRear]]) {
    assert.ok(p.predictedDmg >= 65 && p.predictedDmg <= 78, `${lbl} must be 65..78 HP (+50%), got ${p.predictedDmg}`);
  }

  // Verify resolveAttack deals the EXACT predictedDmg (zero casino roll divergence!)
  const rTnkF = CombatSystem.resolveAttack(s, playerTnkFront, 8, 5);
  assert.equal(rTnkF.damageDealt, pTnkF.predictedDmg, 'resolveAttack must deal exact predictedDmg');
  assert.equal(enemyTnk.hp, pTnkF.expectedHpAfter, 'Target HP after must equal expectedHpAfter');

  report.node1_calibratedTankTtkAndPreview = {
    infRifleFront: pInf.predictedDmg,
    assRifleFront: pAssMg.predictedDmg,
    tnkFront: pTnkF.predictedDmg,
    fpvFront: pFpvF.predictedDmg,
    fpvFiberFront: pFibF.predictedDmg,
    rpgFront: pRpgF.predictedDmg,
    tnkFlank: pTnkFlank.predictedDmg,
    tnkRear: pTnkRear.predictedDmg,
    fpvFlank: pFpvFlank.predictedDmg,
    fpvFiberRear: pFibRear.predictedDmg,
    exactResolveMatch: rTnkF.damageDealt === pTnkF.predictedDmg
  };
}

// ── 2. APC vs Tank Role Split & Building RPG Ambush Preservation ──
{
  const s = makeFlatBakhmut(102);
  s.grid[5][10].type = 'building';
  const playerApc = addUnit(s, 'apc', 'player', 8, 7);
  const enemyInfOpen = addUnit(s, 'inf', 'enemy', 8, 5, { spotted: true });
  const enemyInfCover = addUnit(s, 'inf', 'enemy', 10, 5, { spotted: true });
  const enemyTnkFront = addUnit(s, 'tnk', 'enemy', 8, 4, { facingYaw: -Math.PI / 2, spotted: true });

  const pOpen = CombatSystem.previewAttack(s, playerApc, 8, 5);
  const pCover = CombatSystem.previewAttack(s, playerApc, 10, 5);
  const pTnk = CombatSystem.previewAttack(s, playerApc, 8, 4);
  assert.ok(pOpen.predictedDmg > pCover.predictedDmg * 2);
  assert.ok(pTnk.predictedDmg <= 10, `APC vs tank front <= 10, got ${pTnk.predictedDmg}`);
  CombatSystem.resolveAttack(s, playerApc, 8, 5);
  assert.equal(enemyInfOpen.suppressedTurns, 1);
  UnitManager.startTeamTurn(s, 'enemy');
  assert.ok(enemyInfOpen.ap >= 1 && enemyInfOpen.ap <= 2, `Suppressed inf AP must be cut to 1..2 (from 4), got ${enemyInfOpen.ap}`);

  // Tank rush RPG ambush
  const s2 = makeFlatBakhmut(103);
  s2.grid[6][6].type = 'building';
  addUnit(s2, 'ass', 'enemy', 6, 6, { rpgAmmo: 2, maxRpgAmmo: 2, spotted: false, ambushRevealed: false });
  const rushTnk = addUnit(s2, 'tnk', 'player', 8, 8, { ap: 5, maxAp: 5 });
  const mv = UnitManager.moveUnit(s2, rushTnk, 8, 5);
  assert.equal(mv.overwatchTriggered, true);
  assert.equal(mv.overwatchDamage, 45);
  assert.equal(rushTnk.ap, 0);

  report.node1_rolesAndAmbushPreserved = {
    apcOpenDmg: pOpen.predictedDmg,
    apcBuildingDmg: pCover.predictedDmg,
    apcVsTankFrontDmg: pTnk.predictedDmg,
    suppressedInfNextAp: enemyInfOpen.ap,
    rushTankAmbushDmg: mv.overwatchDamage,
    rushTankApAfter: rushTnk.ap
  };
}

// ── 3. Blind Indirect Fire (`needs_spot`) & Sky War (`ew_jammed` / `ewBypassed`) Preservation ──
{
  const s = makeFlatBakhmut(106);
  s.fog.player[3][8] = 1;
  addUnit(s, 'inf', 'enemy', 8, 3, { spotted: false, concealedFor: { player: true, enemy: false } });
  const mor = addUnit(s, 'mor', 'player', 8, 9, { ammo: 3, maxAmmo: 3, ap: 3, maxAp: 3 });
  const pDark = CombatSystem.previewAttack(s, mor, 8, 3);
  assert.equal(pDark.blockedReason, 'needs_spot');

  const enemyEw = addUnit(s, 'ew', 'enemy', 4, 4, { spotted: true, ewActive: true });
  s.ewZones.push({ x: 4, y: 4, radius: 4, team: 'enemy', unitId: enemyEw.uid, unitUid: enemyEw.uid });
  addUnit(s, 'tnk', 'enemy', 5, 5, { spotted: true });
  const fpv = addUnit(s, 'fpv', 'player', 5, 9, { ammo: 3, maxAmmo: 3, ap: 4, maxAp: 4 });
  const fiber = addUnit(s, 'fpv_fiber', 'player', 5, 8, { ammo: 2, maxAmmo: 2, ap: 4, maxAp: 4 });
  assert.equal(CombatSystem.previewAttack(s, fpv, 5, 5).blockedReason, 'ew_jammed');
  assert.equal(CombatSystem.previewAttack(s, fiber, 5, 5).ewBypassed, true);

  report.node1_spottingAndEwPreserved = { needsSpotOk: true, ewJammedOk: true, fiberBypassOk: true };
}

// ── 4. Two-Phase Enemy Mortar Telegraph (Evade = 0 dmg, Stay = hit, Hit Mortar = cancelled) ──
{
  const s = makeFlatBakhmut(201);
  s.turn = 1;
  const enemyMor = addUnit(s, 'mor', 'enemy', 8, 2, { ammo: 3, maxAmmo: 3, ap: 3, maxAp: 3 });
  const evadingSquad = addUnit(s, 'inf', 'player', 8, 7, { hp: 80, maxHp: 80, ap: 4, maxAp: 4 });

  // Enemy Turn 1: schedule mortar telegraph onto (8,7)
  s.activeTeam = 'enemy';
  const tgSet = CombatSystem.scheduleMortarTelegraph(s, enemyMor, 8, 7);
  assert.equal(tgSet.ok, true);
  assert.equal(s.pendingTelegraphs.length, 1);
  assert.equal(enemyMor.ammo, 2, 'Mortar spends 1 ammo on aiming telegraph');
  assert.equal(enemyMor.ap, 0, 'Mortar spends AP on aiming telegraph');

  // Player Turn 2: player sees telegraph and moves squad away to (5,7) (outside radius 1)
  s.turn = 2;
  s.activeTeam = 'player';
  UnitManager.moveUnit(s, evadingSquad, 5, 7);

  // Enemy Turn 2: salvo lands on (8,7) -> evading squad takes 0 damage!
  s.activeTeam = 'enemy';
  const resEvaded = CombatSystem.resolvePendingTelegraphs(s, 'enemy');
  assert.equal(resEvaded.resolvedCount, 1);
  assert.equal(evadingSquad.hp, 80, 'Evaded squad must take 0 damage');
  assert.equal(s.pendingTelegraphs.length, 0);

  // Case B: Squad stays in impact zone -> takes damage on Turn N+1
  enemyMor.ap = 3;
  enemyMor.acted = false;
  const stayingSquad = addUnit(s, 'inf', 'player', 10, 7, { hp: 80, maxHp: 80, spotted: true });
  CombatSystem.scheduleMortarTelegraph(s, enemyMor, 10, 7);
  s.turn = 3;
  const resHit = CombatSystem.resolvePendingTelegraphs(s, 'enemy');
  assert.equal(resHit.resolvedCount, 1);
  assert.ok(stayingSquad.hp < 80, `Staying squad must take mortar damage, hp=${stayingSquad.hp}`);

  // Case C: Hitting/suppressing enemy mortar during player turn immediately cancels its pending telegraph!
  enemyMor.ap = 3;
  enemyMor.acted = false;
  enemyMor.ammo = 2;
  enemyMor.spotted = true;
  CombatSystem.scheduleMortarTelegraph(s, enemyMor, 10, 7);
  assert.equal(s.pendingTelegraphs.length, 1);
  s.activeTeam = 'player';
  const playerFpv = addUnit(s, 'fpv', 'player', 8, 6, { ammo: 3, maxAmmo: 3, ap: 4, maxAp: 4 });
  CombatSystem.resolveAttack(s, playerFpv, 8, 2);
  assert.equal(s.pendingTelegraphs.length, 0, 'Damaging/killing enemy mortar must immediately cancel its telegraph');

  report.node2_mortarTelegraph = {
    evadedSquadHp: evadingSquad.hp,
    stayingSquadHpAfter: stayingSquad.hp,
    cancelledOnMortarHit: s.pendingTelegraphs.length === 0
  };
}

// ── 5. Spotted Ambush Armor Street Fire-Lane Telegraph & Instant Removal on ambushBroken ──
{
  const s = makeFlatBakhmut(202);
  const enemyTnk = addUnit(s, 'tnk', 'enemy', 9, 4, {
    spotted: true,
    entrenched: true,
    ambushPosture: true,
    facingYaw: -Math.PI / 2,
    hp: 100,
    maxHp: 100
  });
  UnitManager.syncUnitTacticalStatuses(s);
  assert.equal(s.armorFireLanes.length, 1, 'Spotted defending enemy tank must project 1 street fire lane');
  const laneTilesCount = s.armorFireLanes[0].tiles.length;
  assert.ok(laneTilesCount >= 4, `Tank street fire lane must cover >= 4 street tiles, got ${laneTilesCount}`);

  // Any incoming damage > 0 breaks ambush and immediately clears the fire lane!
  const playerMor = addUnit(s, 'mor', 'player', 9, 10, { ammo: 3, maxAmmo: 3, ap: 3, maxAp: 3 });
  const rBreak = CombatSystem.resolveAttack(s, playerMor, 9, 4);
  assert.equal(rBreak.ok, true);
  assert.equal(rBreak.ambushBroken, true, 'Damage > 0 must set ambushBroken = true');
  assert.equal(s.armorFireLanes.length, 0, 'Armor fire-lane telegraph must clear immediately on ambushBroken');

  report.node2_armorFireLaneTelegraph = {
    initialLanes: 1,
    laneTilesCount,
    ambushBroken: rBreak.ambushBroken,
    lanesAfterBreak: s.armorFireLanes.length
  };
}

// ── 6. Role-Based AI & Zeroing-In (`stationaryTurns >= 2`) ──
{
  const s = makeFlatBakhmut(301);
  // Build flank houses at (3,5) and (14,5), central avenue road at x=9
  s.grid[5][3].type = 'building';
  s.grid[5][14].type = 'building';
  addUnit(s, 'hq_bunker', 'enemy', 9, 1);
  addUnit(s, 'hq_bunker', 'player', 9, 13);

  const eAss = addUnit(s, 'ass', 'enemy', 3, 4);
  const eTnk = addUnit(s, 'tnk', 'enemy', 9, 4);
  const eMor = addUnit(s, 'mor', 'enemy', 8, 2, { ammo: 3, maxAmmo: 3 });
  const eFpv = addUnit(s, 'fpv', 'enemy', 10, 2, { ammo: 3, maxAmmo: 3 });

  // Two spotted player squads at equal distance from enemy mortar: one moving (stationaryTurns=0), one turtling (stationaryTurns=2)
  const pMoving = addUnit(s, 'inf', 'player', 7, 7, { spotted: true, stationaryTurns: 0 });
  const pCamped = addUnit(s, 'inf', 'player', 9, 7, { spotted: true, stationaryTurns: 2 });

  const bestForMor = AIController.findBestFireTarget(s, 'enemy', eMor, { focusFire: true }, [eAss, eTnk, eMor, eFpv]);
  assert.ok(bestForMor, 'Enemy mortar must find a spotted target');
  assert.equal(bestForMor.targetId, pCamped.uid, 'Enemy mortar must prioritize zeroed-in squad (stationaryTurns >= 2)');

  const bestForFpv = AIController.findBestFireTarget(s, 'enemy', eFpv, { focusFire: true }, [eAss, eTnk, eMor, eFpv]);
  assert.ok(bestForFpv, 'Enemy FPV must find a spotted target');
  assert.equal(bestForFpv.targetId, pCamped.uid, 'Enemy FPV must prioritize zeroed-in squad (stationaryTurns >= 2)');

  // Run a full enemy AI turn synchronously and verify role behavior:
  //   - mortar stays in rear (y <= 3) and places a pendingTelegraph instead of instant damage
  //   - infantry moves into flank building (3,5) and enters ambush posture
  //   - tank holds central street (y <= 7)
  AIController.runAiTurnSync(s, 'enemy');
  assert.ok(eMor.y <= 3, `Enemy mortar must stay in rear (y<=3), got y=${eMor.y}`);
  assert.ok(eFpv.y <= 3, `Enemy FPV must stay in rear (y<=3), got y=${eFpv.y}`);
  assert.equal(s.pendingTelegraphs.length, 1, 'Enemy mortar AI must place 1 pending telegraph');
  assert.equal(s.pendingTelegraphs[0].tx, pCamped.x);
  assert.equal(s.pendingTelegraphs[0].ty, pCamped.y);
  assert.equal(s.grid[eAss.y][eAss.x].type, 'building', `Enemy assault must occupy flank building, got (${eAss.x},${eAss.y})=${s.grid[eAss.y][eAss.x].type}`);
  assert.ok(eTnk.y <= 7, `Enemy tank must hold street depth (y<=7), got y=${eTnk.y}`);

  report.node3_roleAiAndZeroingIn = {
    mortarPickedZeroedIn: bestForMor.targetId === pCamped.uid,
    fpvPickedZeroedIn: bestForFpv.targetId === pCamped.uid,
    mortarRearY: eMor.y,
    fpvRearY: eFpv.y,
    assOccupiedBuilding: s.grid[eAss.y][eAss.x].type === 'building',
    tankHeldDepthY: eTnk.y,
    telegraphPlacedOnCamped: s.pendingTelegraphs[0].tx === pCamped.x && s.pendingTelegraphs[0].ty === pCamped.y
  };
}

// ── 7. Hard Turn Limit on Bakhmut (`maxTurns = 12` -> Defeat on Turn 13, Victory Rules Untouched) ──
{
  const s = makeFlatBakhmut(302);
  assert.equal(s.scenario.victoryCondition.maxTurns, 12, 'Bakhmut maxTurns must be 12');
  addUnit(s, 'hq_bunker', 'enemy', 9, 1);
  addUnit(s, 'hq_bunker', 'player', 9, 13);
  addUnit(s, 'inf', 'enemy', 9, 3);
  addUnit(s, 'inf', 'player', 9, 11);

  s.turn = 12;
  const v12 = CombatSystem.checkVictory(s);
  assert.equal(v12.over, false, 'Turn 12 is still playable (not over yet)');

  s.turn = 13;
  const v13 = CombatSystem.checkVictory(s);
  assert.equal(v13.over, true, 'Turn 13 (> 12) must trigger turn-limit defeat');
  assert.equal(v13.winner, 'enemy');
  assert.equal(v13.winReasonKey, 'summary.defeat_turn_limit');

  report.node3_turnLimit = {
    maxTurns: s.scenario.victoryCondition.maxTurns,
    turn12Over: v12.over,
    turn13Over: v13.over,
    turn13Winner: v13.winner,
    turn13ReasonKey: v13.winReasonKey
  };
}

console.log(JSON.stringify({ ok: true, report }, null, 2));
console.log('[verify_28b_combat_rules] ALL 2.8b + 2.8c DETERMINISTIC RULE & AI SUITES PASSED!');

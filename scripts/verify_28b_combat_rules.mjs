#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Заход 2.8б Headless Unit Audit (Pure src/core/ Rules)
// Verifies all 3 combat rule nodes on `bakhmut` deterministically:
//   Node 1: Hard rock-paper-scissors, APC vs Tank role split, RPG tank-rush ambush
//   Node 2: Vehicle front/flank/rear hit arcs (+50% flank/rear), instant ambush break
//   Node 3: Blind indirect fire (`needs_spot`) & Sky War (`ew_jammed` vs `ewBypassed`)
// ═══════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { createInitialState } from '../src/core/state.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { CombatSystem } from '../src/core/combat.js';

function makeFlatBakhmut(seed = 20260228) {
  const s = createInitialState({
    scenarioId: 'bakhmut',
    width: 18,
    height: 14,
    rngSeed: seed,
    lang: 'ru'
  });
  // Clean open road/grass grid for deterministic geometry tests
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

// ── 1. Rock-Paper-Scissors: Infantry rifle vs Tank front (<= 1 dmg) vs RPG/Tank/FPV ──
{
  const s = makeFlatBakhmut(101);
  // Enemy tank faces South (-PI/2 -> +y); player units are directly South (y > tank.y) -> FRONT arc
  const enemyTnk = addUnit(s, 'tnk', 'enemy', 8, 5, { facingYaw: -Math.PI / 2, spotted: true });
  const playerInf = addUnit(s, 'inf', 'player', 8, 7);
  const playerAss = addUnit(s, 'ass', 'player', 8, 8);
  const playerTnk = addUnit(s, 'tnk', 'player', 8, 9);
  const playerFpv = addUnit(s, 'fpv', 'player', 8, 10);

  const pInf = CombatSystem.previewAttack(s, playerInf, 8, 5);
  assert.equal(pInf.valid, true, 'inf rifle vs tank should be valid attack');
  assert.equal(pInf.hitArc, 'front', 'inf south of south-facing tank must be front arc');
  assert.ok(pInf.maxDamage <= 1, `inf rifle vs tank front maxDamage must be <= 1, got ${pInf.maxDamage}`);
  const rInf = CombatSystem.resolveAttack(s, playerInf, 8, 5);
  assert.ok(rInf.damageDealt <= 1, `inf rifle vs tank front actual dmg must be <= 1, got ${rInf.damageDealt}`);

  const pAssMg = CombatSystem.previewAttack(s, playerAss, 8, 5, { weaponMode: 'mg' });
  assert.ok(pAssMg.maxDamage <= 1, `ass rifle vs tank front maxDamage must be <= 1, got ${pAssMg.maxDamage}`);

  const pAssRpg = CombatSystem.previewAttack(s, playerAss, 8, 5, { weaponMode: 'rpg' });
  assert.ok(pAssRpg.expectedDamage >= 30, `ass RPG-7 vs tank must deal real penetration (>=30), got ${pAssRpg.expectedDamage}`);

  const pTnk = CombatSystem.previewAttack(s, playerTnk, 8, 5);
  assert.ok(pTnk.expectedDamage >= 45, `tank 125mm vs tank front must penetrate (>=45), got ${pTnk.expectedDamage}`);

  const pFpv = CombatSystem.previewAttack(s, playerFpv, 8, 5);
  assert.ok(pFpv.expectedDamage >= 45, `FPV top-attack vs tank must penetrate (>=45), got ${pFpv.expectedDamage}`);

  report.node1_armorPenetration = {
    infRifleVsTankFrontDmg: rInf.damageDealt,
    assRifleVsTankFrontMax: pAssMg.maxDamage,
    assRpgVsTankFrontExp: pAssRpg.expectedDamage,
    tankVsTankFrontExp: pTnk.expectedDamage,
    fpvVsTankExp: pFpv.expectedDamage
  };
}

// ── 2. APC vs Tank role split: APC shreds & suppresses open infantry, minimal vs tank front ──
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

  assert.ok(pOpen.expectedDamage > pCover.expectedDamage * 2, `APC open (${pOpen.expectedDamage}) must vastly exceed building cover (${pCover.expectedDamage})`);
  assert.ok(pTnk.expectedDamage <= 10, `APC vs tank front must be symbolic (<=10), got ${pTnk.expectedDamage}`);

  const rOpen = CombatSystem.resolveAttack(s, playerApc, 8, 5);
  assert.equal(rOpen.ok, true);
  assert.equal(enemyInfOpen.suppressed, true, 'APC hit on open infantry must suppress target');
  assert.equal(enemyInfOpen.suppressedTurns, 1, 'APC hit must set suppressedTurns = 1');

  // Verify next turn AP penalty (-2 AP, min 1)
  const baseMaxAp = enemyInfOpen.maxAp;
  UnitManager.startTeamTurn(s, 'enemy');
  assert.equal(enemyInfOpen.ap, Math.max(1, baseMaxAp - 2), `Suppressed enemy inf next-turn AP must be ${Math.max(1, baseMaxAp - 2)}, got ${enemyInfOpen.ap}`);
  assert.equal(enemyInfOpen.suppressedTurns, 0, 'suppressedTurns must clear after applying penalty');

  report.node1_apcVsTankRoles = {
    apcVsInfOpenExp: pOpen.expectedDamage,
    apcVsInfBuildingExp: pCover.expectedDamage,
    apcVsTankFrontExp: pTnk.expectedDamage,
    infNextTurnApAfterApcSuppress: enemyInfOpen.ap,
    infMaxAp: baseMaxAp
  };
}

// ── 3. Tank rush punishment: un-cleared building RPG ambush intercepts tank, heavy flank dmg + 0 AP ──
{
  const s = makeFlatBakhmut(103);
  s.grid[6][6].type = 'building';
  const enemyAmbushAss = addUnit(s, 'ass', 'enemy', 6, 6, {
    rpgAmmo: 2,
    maxRpgAmmo: 2,
    spotted: false,
    ambushRevealed: false,
    overwatchUsedThisTurn: false
  });
  const playerTnk = addUnit(s, 'tnk', 'player', 8, 8, { ap: 5, maxAp: 5 });
  const hpBefore = playerTnk.hp;

  const moveRes = UnitManager.moveUnit(s, playerTnk, 8, 5);
  assert.equal(moveRes.overwatchTriggered, true, 'Building RPG ambush must intercept rushing tank');
  assert.ok(moveRes.overwatchDamage >= Math.round(hpBefore * 0.40), `RPG ambush must deal >=40% maxHp (${Math.round(hpBefore * 0.40)}), got ${moveRes.overwatchDamage}`);
  assert.equal(playerTnk.ap, 0, `RPG ambush must zero tank remaining AP, got ${playerTnk.ap}`);
  assert.equal(moveRes.haltReason, 'ambush', 'Halt reason must be ambush');
  assert.equal(enemyAmbushAss.rpgAmmo, 1, 'Ambush must consume 1 RPG round');

  report.node1_tankRushAmbush = {
    tankHpBefore: hpBefore,
    tankHpAfter: playerTnk.hp,
    ambushDamage: moveRes.overwatchDamage,
    tankApAfter: playerTnk.ap,
    haltReason: moveRes.haltReason,
    watcherRpgLeft: enemyAmbushAss.rpgAmmo
  };
}

// ── 4. Vehicle hit arcs: front (0.70x) vs flank (1.50x) vs rear (1.50x) ──
{
  const s = makeFlatBakhmut(104);
  // Enemy tank at (8,6) facing South (-PI/2 -> +y)
  const enemyTnk = addUnit(s, 'tnk', 'enemy', 8, 6, { facingYaw: -Math.PI / 2, spotted: true, hp: 300, maxHp: 300 });
  const attFront = addUnit(s, 'tnk', 'player', 8, 9); // South -> front (0 deg)
  const attFlank = addUnit(s, 'tnk', 'player', 11, 6); // East -> flank (90 deg)
  const attRear = addUnit(s, 'tnk', 'player', 8, 3);  // North -> rear (180 deg)

  const pFront = CombatSystem.previewAttack(s, attFront, 8, 6);
  const pFlank = CombatSystem.previewAttack(s, attFlank, 8, 6);
  const pRear = CombatSystem.previewAttack(s, attRear, 8, 6);

  assert.equal(pFront.hitArc, 'front');
  assert.equal(pFront.flankHit, false);
  assert.equal(pFront.rearHit, false);

  assert.equal(pFlank.hitArc, 'flank');
  assert.equal(pFlank.flankHit, true);
  assert.equal(pFlank.rearHit, false);

  assert.equal(pRear.hitArc, 'rear');
  assert.equal(pRear.flankHit, false);
  assert.equal(pRear.rearHit, true);

  assert.ok(pFlank.expectedDamage > pFront.expectedDamage * 1.8, `Flank (${pFlank.expectedDamage}) must greatly exceed Front (${pFront.expectedDamage})`);
  assert.ok(pRear.expectedDamage > pFront.expectedDamage * 1.8, `Rear (${pRear.expectedDamage}) must greatly exceed Front (${pFront.expectedDamage})`);

  const rFlank = CombatSystem.resolveAttack(s, attFlank, 8, 6);
  assert.equal(rFlank.hitArc, 'flank');
  assert.equal(rFlank.flankHit, true);
  assert.equal(rFlank.rearHit, false);

  report.node2_vehicleHitArcs = {
    front: { hitArc: pFront.hitArc, flankHit: pFront.flankHit, rearHit: pFront.rearHit, expDmg: pFront.expectedDamage },
    flank: { hitArc: pFlank.hitArc, flankHit: pFlank.flankHit, rearHit: pFlank.rearHit, expDmg: pFlank.expectedDamage },
    rear: { hitArc: pRear.hitArc, flankHit: pRear.flankHit, rearHit: pRear.rearHit, expDmg: pRear.expectedDamage }
  };
}

// ── 5. Instant ambush break from ANY damage > 0 (grenade / mortar / FPV / APC) ──
{
  const s = makeFlatBakhmut(105);
  s.grid[5][8].type = 'building';
  const enemyAmbush = addUnit(s, 'ass', 'enemy', 8, 5, {
    spotted: true,
    overwatch: true,
    overwatchReady: true,
    entrenched: true,
    overwatchUsedThisTurn: false,
    hp: 200,
    maxHp: 200
  });
  const playerAss = addUnit(s, 'ass', 'player', 8, 7, { grenadeAmmo: 2, maxGrenadeAmmo: 2 });
  const rGren = CombatSystem.resolveAttack(s, playerAss, 8, 5, { weaponMode: 'grenade' });
  assert.equal(rGren.ok, true);
  assert.ok(rGren.damageDealt > 0);
  assert.equal(rGren.ambushBroken, true, 'Grenade damage > 0 must set ambushBroken = true');
  assert.equal(enemyAmbush.overwatch, false, 'Ambush overwatch must be cleared');
  assert.equal(enemyAmbush.overwatchReady, false, 'Ambush overwatchReady must be cleared');
  assert.equal(enemyAmbush.entrenched, false, 'Entrenched defend mode must be cleared');

  // Also test mortar breaking ambush
  enemyAmbush.overwatch = true;
  enemyAmbush.overwatchReady = true;
  enemyAmbush.overwatchUsedThisTurn = false;
  const playerMor = addUnit(s, 'mor', 'player', 8, 10);
  const rMor = CombatSystem.resolveAttack(s, playerMor, 8, 5);
  assert.equal(rMor.ok, true);
  assert.equal(rMor.ambushBroken, true, 'Mortar damage > 0 must set ambushBroken = true');
  assert.equal(enemyAmbush.overwatchReady, false);

  report.node2_ambushBreak = {
    grenadeDmg: rGren.damageDealt,
    grenadeAmbushBroken: rGren.ambushBroken,
    mortarDmg: rMor.damageDealt,
    mortarAmbushBroken: rMor.ambushBroken
  };
}

// ── 6. Blind indirect fire (`needs_spot`) for mortar, FPV, HQ artillery & missile ──
{
  const s = makeFlatBakhmut(106);
  // Put target tile in dark fog
  s.fog.player[3][8] = 1;
  const enemyHidden = addUnit(s, 'inf', 'enemy', 8, 3, { spotted: false, concealedFor: { player: true, enemy: false } });
  const playerMor = addUnit(s, 'mor', 'player', 8, 9, { ammo: 3, maxAmmo: 3, ap: 3, maxAp: 3 });
  const playerFpv = addUnit(s, 'fpv', 'player', 8, 8, { ammo: 3, maxAmmo: 3, ap: 4, maxAp: 4 });
  s.hqSupport.player.hq_artillery.cooldownLeft = 0;
  s.hqSupport.player.hq_missile.cooldownLeft = 0;
  addUnit(s, 'hq_bunker', 'player', 9, 13);

  const pMorDark = CombatSystem.previewAttack(s, playerMor, 8, 3);
  assert.equal(pMorDark.valid, false);
  assert.equal(pMorDark.canAttack, false);
  assert.equal(pMorDark.blockedReason, 'needs_spot');
  const rMorDark = CombatSystem.resolveAttack(s, playerMor, 8, 3);
  assert.equal(rMorDark.ok, false);
  assert.equal(rMorDark.blockedReason, 'needs_spot');
  assert.equal(playerMor.ap, 3, 'Blocked blind mortar must NOT spend AP');
  assert.equal(playerMor.ammo, 3, 'Blocked blind mortar must NOT spend ammo');

  const pFpvDark = CombatSystem.previewAttack(s, playerFpv, 8, 3);
  assert.equal(pFpvDark.valid, false);
  assert.equal(pFpvDark.blockedReason, 'needs_spot');

  const rHqArtyDark = CombatSystem.executeHqSupport(s, 'player', 'hq_artillery', 8, 3);
  assert.equal(rHqArtyDark.ok, false);
  assert.equal(rHqArtyDark.blockedReason, 'needs_spot');
  assert.equal(s.hqSupport.player.hq_artillery.cooldownLeft, 0, 'Blocked HQ artillery must NOT spend CD');

  // Now reveal with «РАССВЕТ» (hq_satellite) and verify all attacks unlock!
  const rSat = CombatSystem.executeHqSupport(s, 'player', 'hq_satellite', 8, 3);
  assert.equal(rSat.ok, true);
  assert.equal(enemyHidden.spotted, true);

  const pMorLit = CombatSystem.previewAttack(s, playerMor, 8, 3);
  assert.equal(pMorLit.valid, true, 'Mortar must unlock after Rassvet spot');
  const pFpvLit = CombatSystem.previewAttack(s, playerFpv, 8, 3);
  assert.equal(pFpvLit.valid, true, 'FPV must unlock after Rassvet spot');

  report.node3_blindIndirectFire = {
    mortarDarkBlocked: pMorDark.blockedReason,
    fpvDarkBlocked: pFpvDark.blockedReason,
    hqArtyDarkBlocked: rHqArtyDark.blockedReason,
    mortarApPreserved: playerMor.ap === 3,
    mortarAmmoPreserved: playerMor.ammo === 3,
    unlockedAfterRassvet: pMorLit.valid && pFpvLit.valid
  };
}

// ── 7. Sky War: Radio FPV blocked by enemy EW dome (`ew_jammed`), Fiber FPV pierces (`ewBypassed`) ──
{
  const s = makeFlatBakhmut(107);
  const enemyEw = addUnit(s, 'ew', 'enemy', 8, 4, { spotted: true, ewActive: true });
  s.ewZones.push({ x: 8, y: 4, radius: 4, team: 'enemy', unitId: enemyEw.uid, unitUid: enemyEw.uid });
  const enemyTnk = addUnit(s, 'tnk', 'enemy', 9, 5, { spotted: true });
  const playerFpv = addUnit(s, 'fpv', 'player', 9, 9, { ammo: 3, maxAmmo: 3, ap: 4, maxAp: 4 });
  const playerFiber = addUnit(s, 'fpv_fiber', 'player', 9, 8, { ammo: 2, maxAmmo: 2, ap: 4, maxAp: 4 });

  const pRadio = CombatSystem.previewAttack(s, playerFpv, 9, 5);
  assert.equal(pRadio.valid, false, 'Radio FPV inside enemy EW dome must be blocked');
  assert.equal(pRadio.canAttack, false);
  assert.equal(pRadio.blockedReason, 'ew_jammed');
  const rRadio = CombatSystem.resolveAttack(s, playerFpv, 9, 5);
  assert.equal(rRadio.ok, false);
  assert.equal(rRadio.blockedReason, 'ew_jammed');
  assert.equal(playerFpv.ap, 4, 'Blocked radio FPV must NOT spend AP');
  assert.equal(playerFpv.ammo, 3, 'Blocked radio FPV must NOT spend ammo');

  const pFiber = CombatSystem.previewAttack(s, playerFiber, 9, 5);
  assert.equal(pFiber.valid, true, 'Fiber FPV must pierce enemy EW dome');
  assert.equal(pFiber.ewBypassed, true, 'Fiber FPV must report ewBypassed = true');
  const rFiber = CombatSystem.resolveAttack(s, playerFiber, 9, 5);
  assert.equal(rFiber.ok, true);
  assert.equal(rFiber.ewBypassed, true);
  assert.ok(rFiber.damageDealt >= 45, `Fiber FPV inside EW dome must deal full damage (>=45), got ${rFiber.damageDealt}`);

  report.node3_skyWar = {
    radioFpvBlockedReason: pRadio.blockedReason,
    radioFpvApPreserved: playerFpv.ap === 4,
    radioFpvAmmoPreserved: playerFpv.ammo === 3,
    fiberFpvAllowed: pFiber.valid,
    fiberFpvEwBypassed: rFiber.ewBypassed,
    fiberFpvDamage: rFiber.damageDealt
  };
}

console.log(JSON.stringify({ ok: true, report }, null, 2));
console.log('[verify_28b_combat_rules] ALL 7 DETERMINISTIC RULE SUITES PASSED!');

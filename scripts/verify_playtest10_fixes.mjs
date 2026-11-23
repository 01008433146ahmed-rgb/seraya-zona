#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Playtest-10 Comprehensive Fix Verification Suite
// Verifies ALL fixes from the 10-video live playtest patch:
//   1. Strict auto-switch guard (no blind timer hijack while steps/attack/ability
//      or pointer over #center-ability-bar / enemy remain), [Q] Hold Position
//      button FIRST in #center-ability-bar, post-salvo calm grid & smart
//      Supply Truck queue skip at >= 95% army ammo.
//   2. Unarmed Recon Drone (`rec`/`uav`) enemy-click designation (zero combat
//      attack-range error), honest contact banners (never "enemy found" on
//      empty fog), 0 RU grammar defects (`Отличный!`, `Новая отряд`), 100% RU/EN.
//   3. Strictly 1 ballistic arc + 3x3 impact zone in `hq_artillery` mode (no
//      100-arc fan), hard block on secondary strike cam after `InWorldFpvStrike`,
//      #tile-info / #tile-telemetry hidden by default (Alt-only), StoryMoveCam
//      height >= 9m + active cutaway, visible 3D mines/parapets & Scene 2 mortar
//      hitting strictly a `building` tile inside dense urban center.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { createInitialState, getAliveUnits, getTile, setSelectedUnit } from '../src/core/state.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { I18N, t } from '../src/i18n.js';
import {
  annotateReachableMoves,
  buildCenterAbilityBarSpecs,
  evaluateUnitAutoSwitchEligibility,
  shouldSkipSupplyTruckInQueue,
  isArmyAmmoFull,
  buildHqArtilleryPreviewSpec,
  shouldBlockSecondaryStrikeCam,
  shouldShowTileInfoCard,
  getUnitCombatRoleBadge,
  isFireSupportCrew
} from '../src/ui/tacticalDirector.js';
import {
  isUnarmedReconScout,
  resolveReconDroneEnemyClick,
  getUnitSpecialAbilityZone
} from '../src/ui/interactionRules.js';
import {
  selectDemoActors,
  evaluateDemoFrame,
  DEMO_LOOP_SEC
} from '../src/view/demoDirector.js';
import { buildEntrenchedParapet3D } from '../src/view/engine3d/terrain3dMeshes.js';
import { StoryMoveCameraController, buildCoverHuggingSpline } from '../src/view/squadStoryMove.js';

function initBakhmut(seed = 202610) {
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
    { id: 'ass', n: 2 },
    { id: 'inf', n: 1 },
    { id: 'eng', n: 1 },
    { id: 'mor', n: 1 },
    { id: 'fpv_fiber', n: 1 },
    { id: 'tnk', n: 1 },
    { id: 'supply_truck', n: 1 }
  ], {});
  UnitManager.startTeamTurn(s, 'player');
  return s;
}

const s = initBakhmut();
const blues = getAliveUnits(s, 'player');
const reds = getAliveUnits(s, 'enemy');

// ── 1. AUTO-SWITCH GUARD, [Q] HOLD POSITION, POST-SALVO CALM GRID & SMART SUPPLY TRUCK ──
{
  const eng = blues.find((u) => u.typeId === 'eng');
  const mor = blues.find((u) => u.typeId === 'mor');
  const truck = blues.find((u) => u.typeId === 'supply_truck');
  assert.ok(eng && mor && truck, 'Bakhmut test forces must include eng, mor, supply_truck');

  // 1a. Hold Position [Q] MUST be first item in #center-ability-bar for every mobile squad
  for (const u of [eng, mor, truck]) {
    const specs = buildCenterAbilityBarSpecs(s, u);
    assert.ok(specs.length >= 1, `Center ability bar must have items for ${u.typeId}`);
    assert.equal(specs[0].id, 'hold_position', `First button on #center-ability-bar for ${u.typeId} must be hold_position`);
    assert.equal(specs[0].hotkeyBadge, 'Q', `Hold button must advertise hotkey [Q]`);
  }

  // 1b. Strict Auto-Switch Guard: NEVER hijack while unit still has 1 AP step, ability, attack, or pointer hover!
  eng.ap = 1;
  eng.acted = false;
  const eligWithStep = evaluateUnitAutoSwitchEligibility(s, eng, { pointerOverAbilityBar: false, pointerOverEnemyTile: false, actionCamBusy: false });
  assert.equal(eligWithStep.canAutoSwitch, false, 'Must NEVER auto-switch while sapper still has 1 AP / Drill ability!');

  // Even at 0 AP, NEVER auto-switch while cursor hovers #center-ability-bar or an enemy tile or action cam is busy!
  eng.ap = 0;
  eng.acted = true;
  assert.equal(
    evaluateUnitAutoSwitchEligibility(s, eng, { pointerOverAbilityBar: true }).canAutoSwitch,
    false,
    'Must NEVER auto-switch while pointer hovers #center-ability-bar'
  );
  assert.equal(
    evaluateUnitAutoSwitchEligibility(s, eng, { pointerOverEnemyTile: true }).canAutoSwitch,
    false,
    'Must NEVER auto-switch while pointer hovers enemy tile'
  );
  assert.equal(
    evaluateUnitAutoSwitchEligibility(s, eng, { actionCamBusy: true }).canAutoSwitch,
    false,
    'Must NEVER auto-switch while action camera is active'
  );
  assert.equal(
    evaluateUnitAutoSwitchEligibility(s, eng, { pointerOverAbilityBar: false, pointerOverEnemyTile: false, actionCamBusy: false }).canAutoSwitch,
    true,
    'Auto-switch allowed ONLY when AP=0, no moves, no attacks, no abilities, camera idle, pointer clear'
  );

  // 1c. Post-salvo calm grid for fire-support crews (mor, fpv_fiber, atg, mrl)
  assert.equal(isFireSupportCrew(mor), true, 'Mortar must be classified as fire support crew');
  mor.acted = true;
  mor.ap = 2;
  const morReach = MapEngine.getReachableTiles(s, mor) || [];
  const morAnn = annotateReachableMoves(s, mor, morReach);
  const nonForbid = morAnn.annotated.filter((m) => m.smartTier !== 'forbidden');
  assert.ok(nonForbid.length > 0 && nonForbid.every((m) => m.smartTier === 'post_salvo_calm'),
    'Post-salvo mortar move tiles must dim to post_salvo_calm');

  // 1d. Smart Supply Truck: skipped in queue when army ammo >= 95%, active + 3-tile aura when ally needs ammo!
  assert.equal(isArmyAmmoFull(s, 'player', 0.95), true, 'Fresh army must report ammo full (>= 95%)');
  assert.equal(shouldSkipSupplyTruckInQueue(s, truck), true, 'Supply truck must be skipped in auto-queue when army ammo >= 95%');
  const truckZoneFull = getUnitSpecialAbilityZone(s, truck);
  assert.ok(truckZoneFull && truckZoneFull.kind === 'resupply' && truckZoneFull.castRange >= 3,
    'Supply truck must draw >= 3-tile cyan dashed supply aura ring');

  mor.ammo = Math.max(0, (mor.maxAmmo || 4) - 2);
  assert.equal(isArmyAmmoFull(s, 'player', 0.95), false, 'Army with low-ammo mortar must NOT report full');
  assert.equal(shouldSkipSupplyTruckInQueue(s, truck), false, 'Supply truck must enter queue when an ally needs ammo');
  const truckZoneNeed = getUnitSpecialAbilityZone(s, truck);
  assert.ok(truckZoneNeed.needyAllies.some((a) => a.uid === mor.uid), 'Supply truck must flag low-ammo mortar as needy');
  mor.ammo = mor.maxAmmo;
  console.log('[1/4] Auto-switch guard, [Q] Hold Position, post-salvo calm grid & smart Supply Truck: PASS');
}

// ── 2. RECON DRONE DESIGNATION, HONEST CONTACT BANNER, 0 BROKEN RU STRINGS & 100% RU/EN ──
{
  const rec = blues.find((u) => u.typeId === 'rec');
  const enemy = reds[0];
  assert.ok(rec && enemy, 'Need recon drone and enemy');
  assert.equal(isUnarmedReconScout(rec), true, 'Recon UAV must be detected as unarmed recon scout');

  // After recon scan (`acted = true`, still 2 AP), turquoise designator zone stays visible
  rec.acted = true;
  rec.ap = 2;
  const desigZone = getUnitSpecialAbilityZone(s, rec);
  assert.ok(desigZone && desigZone.kind === 'recon_designator' && desigZone.borderTiles.length > 0,
    'Recon UAV must show thin turquoise illumination ring even after acting');

  // Enemy inside illumination radius -> clean 'already_illuminated' (ZERO combat range error!)
  enemy.x = Math.min(s.width - 1, rec.x + 2);
  enemy.y = rec.y;
  const resNear = resolveReconDroneEnemyClick(s, rec, enemy);
  assert.equal(resNear?.kind, 'already_illuminated', 'Clicking nearby enemy with Recon UAV must report already_illuminated');

  // Enemy far away with AP left -> 'fly_to_illuminate' toward safe boundary!
  enemy.x = Math.min(s.width - 1, rec.x + 7);
  enemy.y = Math.max(0, rec.y - 2);
  const resFar = resolveReconDroneEnemyClick(s, rec, enemy);
  assert.equal(resFar?.kind, 'fly_to_illuminate', 'Clicking distant enemy with Recon UAV must fly to safe illumination boundary');
  assert.ok(resFar.tile, 'fly_to_illuminate must provide a reachable tile');

  // Verify 0 broken Russian grammar strings in src/i18n.js & 100% RU/EN parity
  const ruEntries = Object.entries(I18N.ru);
  const enKeys = new Set(Object.keys(I18N.en));
  assert.equal(ruEntries.length, enKeys.size, `RU/EN key count mismatch: ${ruEntries.length} vs ${enKeys.size}`);
  for (const [k, val] of ruEntries) {
    assert.ok(enKeys.has(k), `Missing EN key: ${k}`);
    assert.ok(!/Отличный!|Новая отряд|отряд заняла/i.test(String(val)), `Broken RU grammar in ${k}: "${val}"`);
  }

  // Verify main.js does NOT trigger praise.recon_found merely from opening empty fog tiles (`afterFogCount > beforeFogCount`)
  const mainSrc = fs.readFileSync('src/main.js', 'utf8');
  assert.ok(!/afterFogCount\s*>\s*beforeFogCount\s*\+\s*4/.test(mainSrc),
    'main.js must NEVER trigger enemy contact banner from opening empty fog tiles');
  assert.ok(t('ru', 'praise.recon_found').includes('Контакт!'), 'Contact banner must announce real enemy contact');
  console.log(`[2/4] Recon drone clicks, honest contact banner & clean RU/EN (${ruEntries.length}/${enKeys.size}): PASS`);
}

// ── 3. SINGLE HQ ARTILLERY ARC, FPV DOUBLE-CAM LOCK, ALT-ONLY TILE CARD, ROLE BADGES, 3D PARAPET & STORYMOVECAM ──
{
  // 3a. HQ Artillery: strictly ONE ballistic arc + 3x3 (9 tiles) impact zone (NO 100-arc fan!)
  const hqSpec = buildHqArtilleryPreviewSpec(s, { x: 8, y: 5 }, 'hq_artillery');
  assert.equal(hqSpec.arcCount, 1, `HQ Artillery must render strictly 1 arc (got ${hqSpec.arcCount})`);
  assert.equal(hqSpec.impactTiles.length, 9, `HQ Artillery must highlight exact 3x3 = 9 tiles (got ${hqSpec.impactTiles.length})`);

  // 3b. Hard block on secondary action camera after InWorldFpvStrike
  const fpv = blues.find((u) => u.typeId === 'fpv_fiber');
  assert.equal(shouldBlockSecondaryStrikeCam(fpv, { handledByInWorldFpv: true }), true, 'FPV strike must block secondary ReelShot/DuelCam');
  assert.equal(shouldBlockSecondaryStrikeCam(fpv, { handledByInWorldFpv: false }), true, 'FPV unit type must always block DuelCam');
  assert.equal(shouldBlockSecondaryStrikeCam({ typeId: 'tnk' }, { handledByInWorldFpv: true }), true, 'Any InWorldFpv-handled strike must block secondary cam');
  assert.equal(shouldBlockSecondaryStrikeCam({ typeId: 'tnk' }, { handledByInWorldFpv: false, fpvCamActive: false }), false, 'Normal tank shot may still use DuelCam');

  // 3c. #tile-info / #tile-telemetry hidden by default, visible ONLY when Alt is held
  assert.equal(shouldShowTileInfoCard({ altHeld: false, cinemaDemoActive: false }), false, 'Tile card must be hidden by default');
  assert.equal(shouldShowTileInfoCard({ altHeld: true, cinemaDemoActive: false }), true, 'Tile card must show when Alt is held');
  assert.equal(shouldShowTileInfoCard({ altHeld: true, cinemaDemoActive: true }), false, 'Tile card must stay hidden in Cinema Demo even if Alt held');

  // 3d. Combat role badges for all key classes
  for (const tid of ['fpv', 'fpv_fiber', 'atg', 'mor', 'inf', 'ass', 'eng', 'rec']) {
    const rb = getUnitCombatRoleBadge(tid);
    assert.ok(rb && rb.labelKey && t('ru', rb.labelKey).length > 8, `Missing role badge for ${tid}`);
  }

  // 3e. 3D semicircular sandbag parapet geometry builds cleanly
  const parapet = buildEntrenchedParapet3D();
  assert.ok(parapet && parapet.length > 600, 'Entrenched 3D sandbag parapet must build valid vertex buffer');

  // 3f. StoryMoveCam height >= 9.0m & building cutaway NOT disabled during StoryMoveCam
  const inf = blues.find((u) => u.typeId === 'inf') || blues.find((u) => u.typeId === 'ass');
  const camCtrl = new StoryMoveCameraController();
  const plan = buildCoverHuggingSpline(s, [{ x: inf.x, y: inf.y }, { x: inf.x, y: Math.max(0, inf.y - 2) }], inf);
  camCtrl.start({
    unitId: inf.uid,
    unitType: inf.typeId,
    plan,
    reason: 'advance',
    startEye: [10, 14, 18],
    startTarget: [10, 0, 12],
    durationMs: 2000
  });
  const stepMid = camCtrl.update(900, 1.0);
  assert.ok(stepMid.active && stepMid.eye[1] >= 9.0, `StoryMoveCam height must stay >= 9.0m (got ${stepMid.eye?.[1]?.toFixed(2)}m)`);
  const r3dSrc = fs.readFileSync('src/view/engine3d/renderer3d.js', 'utf8');
  assert.ok(!/forceFullBuildings\s*=\s*Boolean\([^)]*storyStep\.active/s.test(r3dSrc),
    'renderer3d.js must NOT force full-height buildings during StoryMoveCam');
  console.log(`[3/4] Single HQ artillery arc (1 arc, 3x3), FPV lock, Alt-only tile card, role badges, 3D parapet & StoryMoveCam (${stepMid.eye[1].toFixed(1)}m): PASS`);
}

// ── 4. CINEMA DEMO SCENE 2 STRICT `building` TARGET, URBAN FOCUS CLAMP & ZERO src/core/ DIFF ──
{
  const demoState = initBakhmut(202607);
  const actors = selectDemoActors(demoState);
  const s2Tile = getTile(demoState, actors.scene2TargetPos.x, actors.scene2TargetPos.y);
  assert.equal(s2Tile?.type, 'building', `Demo Scene 2 mortar target [${actors.scene2TargetPos.x},${actors.scene2TargetPos.y}] must be strictly 'building' (got '${s2Tile?.type}')`);
  assert.deepEqual(actors.scene2TargetPos, actors.targetBldg, 'Demo Scene 2 mortar target must equal targetBldg');

  // Every demo frame across full 44s loop stays clamped strictly inside central dense urban core
  for (let sec = 0; sec < DEMO_LOOP_SEC; sec += 0.5) {
    const f = evaluateDemoFrame(demoState, actors, sec);
    assert.ok(
      f.targetX >= 4.0 && f.targetX <= demoState.width - 5.0 &&
      f.targetY >= 3.0 && f.targetY <= demoState.height - 4.0,
      `Demo frame at t=${sec}s drifted near map edge: [${f.targetX.toFixed(1)}, ${f.targetY.toFixed(1)}]`
    );
  }

  // Verify src/core/ is 100% untouched since v0.2_pre_playtest10_fix
  const coreDiff = execSync('git diff v0.2_pre_playtest10_fix -- src/core/', { encoding: 'utf8', windowsHide: true }).trim();
  assert.equal(coreDiff.length, 0, 'IRON INVARIANT VIOLATION: src/core/ was modified!');
  console.log('[4/4] Demo Scene 2 building roof target, central urban focus clamp & 0B src/core/ diff: PASS');
}

console.log('ALL PLAYTEST-10 VERIFICATION CHECKS: 100% PASSED!');

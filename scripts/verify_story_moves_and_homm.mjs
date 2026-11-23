#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Comprehensive Automated Verification Suite for:
//   Block 1: Cover-Hugging Splines, Bounding Overwatch, Building Breach & StoryMoveCam
//   Block 2: HoMM HQ Castle 1/1 Slot & Budget, Dual Flasks, Step Trail & Anti-Grail
//   Block 3: Contested Crossroads 3D Caches (all 4 types), Artifacts & AI Competition
//   Block 5: 28s Ultra-3D Bakhmut Cinema Demo & ZERO-byte diff in src/core/
// ═══════════════════════════════════════════════════════════════════════════

import { execSync } from 'node:child_process';
import { createInitialState, getUnitAt, getAliveUnits } from '../src/core/state.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import {
  buildCoverHuggingSpline,
  sampleSplinePoint,
  computeSquadSoldierStoryPoses,
  computeVehicleStoryKinematics,
  evaluateStoryMoveTrigger,
  StoryMoveCameraController
} from '../src/view/squadStoryMove.js';
import {
  getHommHqState,
  resetHommHqTurnSlot,
  canIssueHommHqOrder,
  consumeHommHqOrder,
  exportHommHqSnapshot,
  restoreHommHqSnapshot,
  computeUnitFlaskMetrics,
  computeHoMMStepTrail,
  shouldRequireAntiGrailConfirm
} from '../src/ui/hommLoopHud.js';
import {
  initTacticalPickups,
  getActivePickups,
  collectPickupsAlongPath,
  getUnitArtifacts,
  computeArtifactAttackBonus,
  interceptIncomingWithDefenseArtifact,
  runEnemyCacheCompetition
} from '../src/ui/tacticalPickups.js';
import { DEMO_LOOP_SEC, selectDemoActors, evaluateDemoFrame } from '../src/view/demoDirector.js';
import { I18N } from '../src/i18n.js';

let checks = 0;
const failures = [];

function assert(cond, msg) {
  checks++;
  if (!cond) {
    failures.push(msg);
    console.error(`  [FAIL] ${msg}`);
  }
}

function makeMatch(scenarioId = 'bakhmut', seed = 4242) {
  const s = createInitialState({ scenarioId, rngSeed: seed, aiDifficulty: 'medium', lang: 'ru' });
  MapEngine.generateMap(s);
  UnitManager.spawnScenarioForces(s, null, null);
  s.activeTeam = 'player';
  UnitManager.startTeamTurn(s, 'player');
  return s;
}

// ── 0. Zero-Byte src/core/ Purity Check & RU/EN Dictionary Parity ───────────
const coreDiff = execSync('git diff HEAD -- src/core/', { encoding: 'utf8', windowsHide: true });
const coreStatus = execSync('git status --porcelain -- src/core/', { encoding: 'utf8', windowsHide: true });
assert(coreDiff.length === 0 && coreStatus.trim().length === 0, 'src/core/ must have 0 bytes modified');

const ruKeys = Object.keys(I18N.ru);
const enKeys = Object.keys(I18N.en);
const missingEn = ruKeys.filter((k) => !(k in I18N.en));
const missingRu = enKeys.filter((k) => !(k in I18N.ru));
assert(missingEn.length === 0 && missingRu.length === 0, `100% RU/EN i18n parity (${ruKeys.length} keys)`);

// ── 1. Block 1: Cover-Hugging Splines, Bounding Overwatch, Building Breach & StoryMoveCam ──
{
  const s = makeMatch('bakhmut', 4242);
  const inf = getAliveUnits(s, 'player').find((u) => u.typeId === 'ass' || u.typeId === 'inf');
  assert(Boolean(inf), 'Found player infantry/assault squad in Bakhmut');

  // Construct a street route adjacent to 9-story buildings ending inside building [7,9] (or [7,8])
  const bldgY = s.grid[9][7].type === 'building' || s.grid[9][7].type === 'urban_block' ? 9 : 8;
  const streetPath = [
    { x: 6, y: 11 },
    { x: 6, y: 10 },
    { x: 6, y: bldgY },
    { x: 7, y: bldgY }
  ];
  const plan = buildCoverHuggingSpline(s, streetPath, inf, { chassis: 'foot', typeId: inf.typeId, team: 'player' });
  assert(plan.valid, 'Cover-hugging spline plan is valid');
  assert(plan.isAssaultEntry && Boolean(plan.entryFacade), 'Spline detects final building assault facade');

  const shiftedLateral = plan.controlPoints.some((cp) => Math.hypot(cp.ox || 0, cp.oz || 0) > 0.04);
  assert(shiftedLateral, 'Cover-hugging spline offsets waypoints away from exposed street center toward walls');

  // Check bounding overwatch mid-march (u = 0.38): soldiers are NOT cloned onto one point
  const midRes = computeSquadSoldierStoryPoses(plan, 0.38, 1.2, 5);
  assert(midRes && midRes.poses.length === 5, 'Computed 5 individual soldier story poses');
  const dist01 = Math.hypot(midRes.poses[0].wx - midRes.poses[2].wx, midRes.poses[0].wz - midRes.poses[2].wz);
  assert(dist01 > 0.15, 'Bounding overwatch separates Pair A and Trio B spatially');

  // Check 0.55s building breach finale (u = 0.96): grenade flash + window barrels + occupied fortress crest
  const endRes = computeSquadSoldierStoryPoses(plan, 0.96, 2.0, 5);
  assert(endRes.grenadeFlashDue && endRes.showWindowBarrels && endRes.fortressBadgeActive, 'Building breach fires grenade, window barrels & fortress crest');

  // Vehicle corner-pieing & diesel plume on tank
  const tnk = { uid: 99, typeId: 'tnk', team: 'player', x: 6, y: 10 };
  const tankPlan = buildCoverHuggingSpline(s, [{ x: 6, y: 10 }, { x: 6, y: 8 }, { x: 6, y: 7 }], tnk, {
    chassis: 'tracked',
    typeId: 'tnk',
    team: 'player'
  });
  const vkStart = computeVehicleStoryKinematics(tankPlan, 0.08, 0.016, 1.0, 0);
  const vkBrake = computeVehicleStoryKinematics(tankPlan, 0.93, 0.016, 2.0, vkStart.hullYaw);
  assert(vkStart.emitBlackDiesel, 'Tank emits black diesel start plume on sharp acceleration');
  assert(vkBrake.pitch < 0, 'Tank dives nose-down on torsion bars while braking');

  // StoryMoveCam trigger filter & instant non-blocking cancel
  const trigBreach = evaluateStoryMoveTrigger(s, inf, streetPath, plan, { moveCamMode: 'mini_film' });
  assert(trigBreach.triggerCam && trigBreach.reason === 'assault_building', 'StoryMoveCam triggers on building assault');

  const trigPickup = evaluateStoryMoveTrigger(s, inf, [{ x: 6, y: 8 }, { x: 6, y: 7 }], plan, {
    moveCamMode: 'assault_only',
    isPickupMove: true
  });
  assert(trigPickup.triggerCam && trigPickup.reason === 'pickup_cache', 'StoryMoveCam triggers on tactical cache pickup');

  const rearPlan = buildCoverHuggingSpline(s, [{ x: 9, y: 13 }, { x: 10, y: 13 }], inf, { chassis: 'foot', typeId: 'inf', team: 'player' });
  const trigRear = evaluateStoryMoveTrigger(s, inf, [{ x: 9, y: 13 }, { x: 10, y: 13 }], rearPlan, { moveCamMode: 'mini_film' });
  assert(!trigRear.triggerCam, 'StoryMoveCam skips routine 1-tile step deep in safe rear');

  const trigHqMode = evaluateStoryMoveTrigger(s, inf, streetPath, plan, { moveCamMode: 'hq' });
  assert(!trigHqMode.triggerCam, 'StoryMoveCam respects HQ camera setting');

  const camCtrl = new StoryMoveCameraController();
  const started = camCtrl.start({
    unitUid: inf.uid,
    unitType: inf.typeId,
    reason: 'assault_building',
    plan,
    durationMs: 2050,
    startEye: [18, 22, 24],
    startTarget: [14, 0, 16]
  });
  assert(started && camCtrl.isActive(), 'StoryMoveCameraController starts cleanly');
  const camStep = camCtrl.update(520, 1.5);
  assert(camStep.active && camStep.eye[1] > 1.2 && camStep.eye[1] < 14.0, 'StoryMoveCam produces low reportage pose');
  const cancelled = camCtrl.cancelByUser();
  assert(cancelled && !camCtrl.isActive(), 'StoryMoveCam cancels immediately on click/Space without blocking turn');
}

// ── 2. Block 2: HoMM HQ Castle 1/1 Slot, Budget, Dual Flasks, Step Trail & Anti-Grail ──
{
  const s = makeMatch('bakhmut', 5150);
  const hq = getHommHqState(s);
  assert(hq.ordersLeft === 1 && hq.maxOrdersPerTurn === 1, 'HQ Castle starts Turn 1 with 1/1 order slot');
  const startBudget = hq.supplyPoints;
  assert(canIssueHommHqOrder(s, 'hq_satellite'), 'HQ Satellite order is available at 1/1');

  const snapBefore = exportHommHqSnapshot(s);
  const spent = consumeHommHqOrder(s, 'hq_satellite');
  assert(spent && getHommHqState(s).ordersLeft === 0, 'After 1st HQ order, slot drops to 0/1');
  assert(getHommHqState(s).supplyPoints < startBudget, 'HQ Supply Points deducted on order');
  assert(!canIssueHommHqOrder(s, 'hq_artillery'), 'Second HQ order in same turn is blocked at 0/1');

  restoreHommHqSnapshot(s, snapBefore);
  assert(getHommHqState(s).ordersLeft === 1 && getHommHqState(s).supplyPoints === startBudget, 'HQ snapshot restores cleanly on Undo');

  consumeHommHqOrder(s, 'hq_satellite');
  s.turn += 1;
  resetHommHqTurnSlot(s);
  assert(getHommHqState(s).ordersLeft === 1, 'HQ slot resets to 1/1 on next player turn');

  const inf = getAliveUnits(s, 'player').find((u) => u.typeId === 'inf' || u.typeId === 'ass');
  const flasks = computeUnitFlaskMetrics(inf);
  assert(flasks && flasks.maxWalk >= 1 && flasks.hasMana && flasks.maxMana >= 1, 'Dual Walk+Mana flasks computed for squad');

  // Multi-turn HoMM step trail (green thisTurn + grey nextTurn + contextual tip)
  const trail = computeHoMMStepTrail(s, inf, 6, 4, { pickups: initTacticalPickups(s) });
  assert(trail && trail.steps.length >= 3, 'Multi-turn HoMM step trail generated across distant target');
  assert(trail.steps.some((st) => st.thisTurn) && trail.steps.some((st) => !st.thisTurn), 'Step trail splits green thisTurn and grey nextTurn boots');

  // Anti-Grail protection on open spawn stack with full AP
  inf.x = 8;
  inf.y = 12; // road in player spawn stack
  inf.ap = inf.maxAp;
  inf.acted = false;
  inf.entrenched = false;
  assert(shouldRequireAntiGrailConfirm(s, inf), 'Anti-Grail requires double confirmation on open spawn with full AP');
  inf.ap = Math.max(0, inf.maxAp - 1);
  assert(!shouldRequireAntiGrailConfirm(s, inf), 'Anti-Grail does not nag after squad already moved');
}

// ── 3. Block 3: All 4 Tactical Cache Types, Squad Artifacts & Enemy AI Competition ──
{
  for (const scenId of ['bakhmut', 'tut_1_fpv', 'tut_2_ew_supply', 'tut_3_night_hq']) {
    const s = makeMatch(scenId, 4242);
    const pks = initTacticalPickups(s);
    assert(pks.length >= 4 && pks.length <= 6, `${scenId} spawns ${pks.length} contested neutral caches (4..6)`);
  }

  const s = makeMatch('bakhmut', 7777);
  const pks = initTacticalPickups(s);
  const inf = getAliveUnits(s, 'player').find((u) => u.typeId === 'ass' || u.typeId === 'inf');

  // 1) ammo_pallet -> 100% ammo + +1 AP impulse
  const ammoUnit = getAliveUnits(s, 'player').find((u) => u.maxAmmo != null && u.maxAmmo > 1) || inf;
  const ammoPk = pks.find((p) => p.typeId === 'ammo_pallet');
  if (ammoUnit.maxAmmo != null) ammoUnit.ammo = 1;
  const apBefore = ammoUnit.ap;
  const evAmmo = collectPickupsAlongPath(s, ammoUnit, [{ x: ammoPk.x, y: ammoPk.y }]);
  assert(
    evAmmo.length === 1 &&
    (ammoUnit.maxAmmo == null || ammoUnit.ammo === ammoUnit.maxAmmo) &&
    ammoUnit.ap === apBefore + 1,
    'ammo_pallet restores 100% ammo & grants +1 AP step'
  );

  // 2) atgm_cache -> Ruby Attack Artifact + +35% salvo boost + Fire pip (drill >= 35)
  const atgmPk = pks.find((p) => p.typeId === 'atgm_cache' && !p.collected);
  const evAtgm = collectPickupsAlongPath(s, inf, [{ x: atgmPk.x, y: atgmPk.y }]);
  const artsAfterAtgm = getUnitArtifacts(s, inf.uid);
  assert(evAtgm.length === 1 && artsAfterAtgm.attackArtifact && (inf.drill || 0) >= 35, 'atgm_cache equips Ruby Attack Artifact & unlocks Fire pip');
  assert(computeArtifactAttackBonus(s, inf, 40) >= 14, 'Ruby Attack Artifact adds +35% salvo damage');

  // 3) armor_trophy -> Gold Defense Artifact cuts first FPV/artillery hit by 75%
  const shPk = pks.find((p) => p.typeId === 'armor_trophy' && !p.collected);
  collectPickupsAlongPath(s, inf, [{ x: shPk.x, y: shPk.y }]);
  assert(getUnitArtifacts(s, inf.uid).defenseArtifact && (inf.drill || 0) >= 70, 'armor_trophy equips Gold Defense Artifact & Cover pip');
  inf.hp = 40;
  const mockEvents = [{ type: 'damage', targetId: inf.uid, x: inf.x, y: inf.y, amount: 40 }];
  inf.hp = 0;
  inf.alive = false;
  const intercepts = interceptIncomingWithDefenseArtifact(s, 'fpv_fiber', 'top_attack', mockEvents);
  assert(intercepts.length === 1 && inf.alive && inf.hp === 30 && mockEvents[0].amount === 10, 'Gold Defense Artifact cuts incoming FPV strike by 75% and saves squad');

  // 4) recon_terminal -> clears radius-4 fog, +40 HQ Supply Points & reduces HQ cooldown
  const recPk = pks.find((p) => p.typeId === 'recon_terminal' && !p.collected);
  s.fog.player[recPk.y][recPk.x] = 1;
  s.hqSupport.player.hq_artillery.cooldownLeft = 2;
  consumeHommHqOrder(s, 'hq_satellite');
  const spBefore = getHommHqState(s).supplyPoints;
  collectPickupsAlongPath(s, inf, [{ x: recPk.x, y: recPk.y }]);
  assert(
    s.fog.player[recPk.y][recPk.x] === 0 &&
    getHommHqState(s).supplyPoints > spBefore &&
    s.hqSupport.player.hq_artillery.cooldownLeft === 1,
    'recon_terminal clears radius-4 fog, adds HQ Supply Points & accelerates HQ cooldown'
  );

  // Enemy AI competition for nearby contested caches
  const remPk = getActivePickups(s)[0];
  if (remPk) {
    const enemyInf = getAliveUnits(s, 'enemy').find((u) => u.typeId === 'inf' || u.typeId === 'ass');
    if (enemyInf) {
      // Clear any unit at remPk and place enemyInf 1 tile away
      const occ = getUnitAt(s, remPk.x, remPk.y);
      if (occ) occ.x = 0;
      enemyInf.x = remPk.x;
      enemyInf.y = Math.max(0, remPk.y - 1);
      enemyInf.ap = 3;
      const aiSteps = runEnemyCacheCompetition(s);
      assert(aiSteps.length >= 1 && remPk.collected && remPk.collectedByTeam === 'enemy', 'Enemy AI competes for and captures reachable neutral cache');
    }
  }
}

// ── 4. Block 5: 28s Ultra-3D Bakhmut Cinema Demo Director ──
{
  assert(DEMO_LOOP_SEC === 28.0, 'Cinema Demo loop duration is 28.0s');
  const s = makeMatch('bakhmut', 4242);
  const actors = selectDemoActors(s);
  assert(Boolean(actors.assaultBldg && actors.cachePos && actors.targetBldg), 'Demo actors resolve assaultBldg, cachePos & targetBldg');
  for (const tSec of [0.5, 3.2, 6.2, 8.5, 11.0, 14.2, 17.5, 20.0, 23.0, 27.2]) {
    const f = evaluateDemoFrame(s, actors, tSec);
    assert(
      f && Number.isFinite(f.targetX) && Number.isFinite(f.targetY) && Number.isFinite(f.yaw) && Boolean(f.captionKey),
      `Demo frame valid at t=${tSec}s (${f?.captionKey})`
    );
  }
}

if (failures.length > 0) {
  console.error(`\n[verify_story_moves_and_homm] FAILED ${failures.length}/${checks} checks.`);
  process.exit(1);
}
console.log(`[verify_story_moves_and_homm] PASS — ${checks}/${checks} checks passed (src/core diff = 0 bytes, 100% RU/EN parity).`);

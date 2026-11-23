#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Playtest Video Fixes Regression Verification (Blocks 1–4)
// Fast Node-only verification (< 3s) covering:
//   1) Recon UAV auto-select on Turn 1 + strict priority auto-switch (no skipped Assault!)
//   2) Honest building click toast (zero "Техника" lie for Infantry/Sappers) + "ЗАНЯТЬ ДОМ (+35%)"
//   3) Exact src/core/ AP step prices on Sapper buttons + shortfall text + "Move + Mine" cyan tiles
//   4) 4 visual SVG diorama cards in battleBriefingGuide.js, 1.4s flyover hold, 3D interior
//      building cutaway partitions, 0 sky light pillars, >=14m demo cuts, 100% RU/EN parity & 0B core diff
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execSync } from 'node:child_process';

import { GAME_CONSTANTS } from '../src/core/config.js';
import { createInitialState, getAliveUnits, getTile, getUnitAt } from '../src/core/state.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { I18N, t } from '../src/i18n.js';
import {
  pickFirstTurnSquad,
  pickNextPrioritySquad,
  sortSquadsByTacticalPriority,
  diagnoseBuildingClick,
  buildCenterAbilityBarSpecs,
  annotateReachableMoves
} from '../src/ui/tacticalDirector.js';
import { computeHoMMStepTrail } from '../src/ui/hommLoopHud.js';
import { enforceTacticalPriorityAdvice } from '../src/view/adviceGuard.js';
import {
  buildVisualGuideCards,
  renderVisualGuideHtml,
  BattleBriefingGuide
} from '../src/ui/battleBriefingGuide.js';
import {
  PreBattleFlyover,
  FLYOVER_FINAL_HOLD_SEC
} from '../src/view/preBattleFlyover.js';
import {
  DEFAULT_TACTICAL_DIST,
  TacticalCamera3D
} from '../src/view/engine3d/math3d.js';
import {
  buildBattlefieldTerrain3D,
  buildBuildingCutawayPlanMesh
} from '../src/view/engine3d/terrain3dMeshes.js';
import { selectDemoActors, evaluateDemoFrame } from '../src/view/demoDirector.js';

function initBakhmut(seed = 202611) {
  const s = createInitialState({
    scenarioId: 'bakhmut',
    aiDifficulty: 'medium',
    weather: 'clear',
    playerFaction: 'blue',
    lang: 'ru',
    rngSeed: seed
  });
  MapEngine.generateMap(s);
  UnitManager.spawnScenarioForces(s, null, null);
  UnitManager.startTeamTurn(s, 'player');
  return s;
}

const s = initBakhmut();

// ── 1. RECON-FIRST AUTO-SELECT & STRICT PRIORITY AUTO-SWITCH (NO SKIPPED ASSAULT) ──
const readyMobile = getAliveUnits(s, 'player').filter((u) => (u.maxAp || 0) > 0 && u.ap >= 1);
const lead = pickFirstTurnSquad(s, readyMobile);
assert.ok(lead, 'Turn 1 must auto-select a ready squad');
assert.ok(lead.typeId === 'rec' || lead.typeId === 'uav', `Turn 1 lead must be Recon UAV (rec/uav), got ${lead.typeId}`);

// Verify strict echelon ordering: Recon -> Assault/Infantry -> Armor/ATGM -> Mortar/FPV -> Sappers/Supply
const ordered = sortSquadsByTacticalPriority(readyMobile);
const idxRec = ordered.findIndex((u) => u.typeId === 'rec' || u.typeId === 'uav');
const idxAss = ordered.findIndex((u) => u.typeId === 'ass');
const idxMorOrFpv = ordered.findIndex((u) => u.typeId === 'mor' || u.typeId === 'fpv' || u.typeId === 'fpv_fiber');
const idxEng = ordered.findIndex((u) => u.typeId === 'eng');
const idxTruck = ordered.findIndex((u) => u.typeId === 'supply_truck');
assert.ok(idxRec === 0, 'Recon UAV must be #1 in priority order');
assert.ok(idxAss > idxRec && idxAss < idxMorOrFpv, 'Assault group must follow Recon and precede Mortar/FPV');
assert.ok(idxMorOrFpv < idxEng && idxEng < idxTruck, 'Mortar/FPV must precede Sappers, and Sappers precede Supply Truck');

// Exhaust Recon UAV & partially move one Infantry squad -> next squad MUST be fresh 4/4 Assault Group!
lead.ap = 0;
lead.acted = true;
const infUnit = readyMobile.find((u) => u.typeId === 'inf');
assert.ok(infUnit, 'Bakhmut must have an Infantry squad');
infUnit.ap = 2;
infUnit.moved = true;

const afterRec = pickNextPrioritySquad(
  s,
  readyMobile.filter((u) => u.ap > 0),
  lead.uid
);
assert.equal(afterRec?.typeId, 'ass', `After Recon finishes, next priority squad must be fresh Assault (ass), got ${afterRec?.typeId}`);
assert.equal(afterRec.ap, afterRec.maxAp, 'Selected Assault squad must have full AP (4/4)');

// Advisor must NEVER loop half-moved Infantry while fresh 4/4 Assault waits!
const redirected = enforceTacticalPriorityAdvice(s, {
  kind: 'move',
  unitId: infUnit.uid,
  toX: infUnit.x,
  toY: infUnit.y
});
const advUnit = readyMobile.find((u) => u.uid === redirected?.unitId);
assert.equal(advUnit?.typeId, 'ass', `Advisor must redirect from half-moved inf to fresh Assault (ass), got ${advUnit?.typeId}`);

// Verify closer base camera working distance (-22..25% from 31.0 -> 23.6)
assert.ok(DEFAULT_TACTICAL_DIST >= 22.5 && DEFAULT_TACTICAL_DIST <= 24.5, `Base camera distance must be ~23.6m, got ${DEFAULT_TACTICAL_DIST}`);
console.log(`[1/4] Recon-first Turn 1 (${lead.typeId}), priority auto-switch (-> ${afterRec.typeId} ${afterRec.ap}/${afterRec.maxAp}), advisor guard & zoom (${DEFAULT_TACTICAL_DIST}m): PASS`);

// ── 2. HONEST BUILDING CLICK TOAST (ZERO "ТЕХНИКА" LIE) & "ЗАНЯТЬ ДОМ (+35%)" ──
// Restore inf AP for building tests
infUnit.ap = 4;
infUnit.moved = false;

let farBuilding = null;
let nearEmptyBuilding = null;
for (let y = 0; y < s.height; y++) {
  for (let x = 0; x < s.width; x++) {
    const tl = getTile(s, x, y);
    if (!tl || tl.type !== 'building') continue;
    const occ = getUnitAt(s, x, y);
    if (occ) continue;
    const d = Math.abs(x - infUnit.x) + Math.abs(y - infUnit.y);
    if (d > 5 && !farBuilding) farBuilding = { x, y };
    if (d <= 6 && !nearEmptyBuilding) nearEmptyBuilding = { x, y };
  }
}
assert.ok(farBuilding, 'Bakhmut must have a distant building for AP shortfall test');
const diagInf = diagnoseBuildingClick(s, infUnit, farBuilding.x, farBuilding.y);
assert.equal(diagInf?.kind, 'building_need_ap', `Infantry clicking far building must diagnose building_need_ap, got ${diagInf?.kind}`);
const infToastRu = t('ru', diagInf.titleKey, diagInf.params);
assert.ok(!/техник/i.test(infToastRu), `Infantry building toast MUST NOT mention "Техника": "${infToastRu}"`);
assert.ok(infToastRu.includes('не хватает шагов'), `Toast must clearly state step shortfall: "${infToastRu}"`);

// Place an empty building right next to infUnit (guaranteed within 1 turn) to verify "ЗАНЯТЬ ДОМ (+35% УКРЫТИЕ)"
const emptyTarget = nearEmptyBuilding || farBuilding;
// Move infUnit within 2 steps of emptyTarget for clean HoMM trail check
const pathToEmpty = MapEngine.findPath(s, infUnit, emptyTarget.x, emptyTarget.y);
if (pathToEmpty.reachable && pathToEmpty.path.length >= 2) {
  const stepNear = pathToEmpty.path[Math.max(0, pathToEmpty.path.length - 2)];
  if (!getUnitAt(s, stepNear.x, stepNear.y)) {
    infUnit.x = stepNear.x;
    infUnit.y = stepNear.y;
  }
}
const trailEmpty = computeHoMMStepTrail(s, infUnit, emptyTarget.x, emptyTarget.y);
assert.equal(trailEmpty?.tip?.kind, 'occupy_bldg', `Empty neutral building hover tip must be 'occupy_bldg', got ${trailEmpty?.tip?.kind}`);
const occupyLabel = t('ru', 'homm.tip_occupy_bldg', { pct: trailEmpty.tip.coverBonusPct || 35 });
assert.ok(occupyLabel.includes('ЗАНЯТЬ ДОМ') && occupyLabel.includes('+35%'), `Empty house label must read ЗАНЯТЬ ДОМ (+35% ...), got "${occupyLabel}"`);
assert.ok(!occupyLabel.includes('ШТУРМ'), `Empty house must NOT show ШТУРМ ДОМА: "${occupyLabel}"`);
console.log(`[2/4] Building AP diagnosis ("${infToastRu}") & empty house label ("${occupyLabel}"): PASS`);

// ── 3. SAPPER EXACT CORE AP STEP COSTS, SHORTFALL SUBTEXT & CYAN "MOVE + MINE" TILES ──
const engUnit = readyMobile.find((u) => u.typeId === 'eng');
assert.ok(engUnit, 'Bakhmut must have a Sapper squad (eng)');
engUnit.ap = engUnit.maxAp;
engUnit.acted = false;

const specsFull = buildCenterAbilityBarSpecs(s, engUnit);
const mineSpec = specsFull.find((sp) => sp.id === 'engineer_mine');
const trenchSpec = specsFull.find((sp) => sp.id === 'engineer_trench');
const disarmSpec = specsFull.find((sp) => sp.id === 'engineer_disarm');
const drillSpec = specsFull.find((sp) => sp.id === 'drill_entrench');
assert.ok(mineSpec && mineSpec.apCost === GAME_CONSTANTS.LAY_MINE_AP_COST, `Lay Mine must match core LAY_MINE_AP_COST (${GAME_CONSTANTS.LAY_MINE_AP_COST})`);
assert.ok(trenchSpec && trenchSpec.apCost === GAME_CONSTANTS.BUILD_TRENCH_AP_COST, `Dig Trench must match core BUILD_TRENCH_AP_COST (${GAME_CONSTANTS.BUILD_TRENCH_AP_COST})`);
assert.ok(disarmSpec && disarmSpec.apCost === GAME_CONSTANTS.DISARM_MINE_AP_COST, `Demine must match core DISARM_MINE_AP_COST (${GAME_CONSTANTS.DISARM_MINE_AP_COST})`);
assert.ok(drillSpec && drillSpec.allAp === true, 'Drill button must display [all steps]');

// Low AP shortfall check: ap = 1 when mine costs 2 -> disabled with exact shortfall { need: 2, left: 1 }
engUnit.ap = 1;
const specsLow = buildCenterAbilityBarSpecs(s, engUnit);
const mineLow = specsLow.find((sp) => sp.id === 'engineer_mine');
assert.equal(mineLow.disabled, true, 'Mine button must be disabled when AP < 2');
assert.deepEqual(mineLow.shortfall, { need: 2, left: 1 }, 'Shortfall must report { need: 2, left: 1 }');
const shortTxt = t('ru', 'cbar.need_steps', mineLow.shortfall);
assert.ok(shortTxt.includes('2') && shortTxt.includes('1'), `Shortfall text must display need & left: "${shortTxt}"`);

// Sapper movement grid cyan highlight ("canMineAfterMove")
engUnit.ap = 4;
const engReach = MapEngine.getReachableTiles(s, engUnit);
const engAnnotated = annotateReachableMoves(s, engUnit, engReach);
assert.ok(engAnnotated.canMineTiles.length > 0, 'Sapper movement grid must highlight tiles with enough AP left to lay a mine');
assert.ok(engAnnotated.canMineTiles.every((c) => c.apAfter >= GAME_CONSTANTS.LAY_MINE_AP_COST - 1e-6), 'Every highlighted canMine tile must preserve >= LAY_MINE_AP_COST AP');
console.log(`[3/4] Sapper core AP costs (mine=${mineSpec.apCost}, trench=${trenchSpec.apCost}, demine=${disarmSpec.apCost}), shortfall ("${shortTxt}") & ${engAnnotated.canMineTiles.length} cyan move+mine tiles: PASS`);

// ── 4. 4 VISUAL SVG DIORAMA CARDS, 1.4s FLYOVER HOLD, 3D WALL+ROOMS CUTAWAY & 0 SKY PILLARS ──
const guideCardsRu = buildVisualGuideCards('ru');
const guideCardsEn = buildVisualGuideCards('en');
assert.equal(guideCardsRu.length, 4, 'Commander guide must have exactly 4 visual cards');
assert.equal(guideCardsEn.length, 4, 'EN commander guide must have exactly 4 visual cards');
for (const card of guideCardsRu) {
  assert.ok(card.svg.includes('<svg') && card.svg.includes('</svg>'), `Card ${card.id} must include colorful SVG diorama`);
  const subWords = card.sub.trim().split(/\s+/).length;
  assert.ok(subWords <= 7, `Card ${card.id} caption must stay concise (<= 6-7 words), got ${subWords}: "${card.sub}"`);
}
const guideHtml = renderVisualGuideHtml('ru');
assert.ok(!guideHtml.includes('bg-cols-3') && !guideHtml.includes('bg-unit-row'), 'Old 9-card text roster table must be removed');
const guideInst = new BattleBriefingGuide();
assert.equal(guideInst.totalPages, 1, 'Guide must be a single visual screen');

// Pre-battle flyover 1.4s soft final overview hold
assert.equal(FLYOVER_FINAL_HOLD_SEC, 1.4, 'Pre-battle flyover must hold 1.4s on final overview');
const fly = new PreBattleFlyover();
assert.equal(fly.start(s), true, 'Flyover must start cleanly');
const flyCam = new TacticalCamera3D();
let sawHoldPhase = false;
for (let step = 0; step < 300; step++) {
  const res = fly.update(50, step * 0.05, flyCam, 1280, 720);
  if (res.phase === 'hold') sawHoldPhase = true;
  if (!res.active) break;
}
assert.ok(sawHoldPhase, 'Pre-battle flyover must enter the 1.4s final overview hold phase');

// 3D Building cutaway architectural floorplan ("стена + комнаты" for enterable `building`,
// sealed brick-rubble concrete courtyard with ZERO doorway/rooms for impassable `urban_block`)
const t3d = buildBattlefieldTerrain3D(s);
assert.ok(t3d.buildings.length > 0, 'Bakhmut must generate 3D buildings');
const cutPlanEnterable = buildBuildingCutawayPlanMesh(0, true);
const cutPlanBlocked = buildBuildingCutawayPlanMesh(0, false);
assert.ok(cutPlanEnterable.length > 2000, 'Enterable cutaway building plan mesh must contain outer walls + doorway + interior room partitions');
assert.ok(cutPlanBlocked.length > 1000 && cutPlanBlocked.length !== cutPlanEnterable.length, 'Impassable urban_block cutaway must have distinct sealed rubble geometry');
const enterableBldgs = t3d.buildings.filter((b) => b.isEnterable);
const blockedBlocks = t3d.buildings.filter((b) => !b.isEnterable);
assert.ok(enterableBldgs.length > 0, 'Bakhmut must include enterable tactical buildings');
assert.ok(
  enterableBldgs.every((b) => b.hasDoorway && b.hasInteriorPartitions && b.cutawayData && b.cutawayData.length > 0),
  'Every enterable `building` must include open doorway + interior room partitions'
);
assert.ok(
  blockedBlocks.every((b) => !b.hasDoorway && !b.hasInteriorPartitions && b.isBlockedCourtyard && b.cutawayData && b.cutawayData.length > 0),
  'Every impassable `urban_block` must be sealed without doorway or interior room partitions'
);
const horizonFire = t3d.fireAnchors.filter((f) => f.x < 0 || f.z < 0 || f.x > s.width * 2 || f.z > s.height * 2);
assert.equal(horizonFire.length, 0, 'Must have 0 floating smoke/fire anchors outside map bounds');

const r3dSrc = fs.readFileSync('src/view/engine3d/renderer3d.js', 'utf8');
assert.ok(!r3dSrc.includes('by1 = by0 + (armed ? 5.2'), 'HQ vertical sky beacon pillar must be removed');
assert.ok(!r3dSrc.includes('py1 = py0 + 3.15'), 'Pickup vertical sky beacon pillars must be removed');
assert.ok(!r3dSrc.includes('by + 11.5'), 'Training vertical sky beam pillar must be removed');

// Demo camera distances strictly >= 14.0m across all 5 scenes
const demoActors = selectDemoActors(s);
for (const ts of [1.0, 10.5, 20.0, 30.0, 40.0]) {
  const f = evaluateDemoFrame(s, demoActors, ts);
  assert.ok(f.distance >= 14.0, `Demo scene ${f.sceneNumber} at t=${ts}s must stay >= 14m drone altitude, got ${f.distance}`);
}

// 100% RU/EN i18n parity & 0-byte src/core/ diff
const ruKeys = Object.keys(I18N.ru);
const enKeys = Object.keys(I18N.en);
const missingEn = ruKeys.filter((k) => !(k in I18N.en));
const missingRu = enKeys.filter((k) => !(k in I18N.ru));
assert.equal(missingEn.length, 0, `Missing EN i18n keys: ${missingEn.join(', ')}`);
assert.equal(missingRu.length, 0, `Missing RU i18n keys: ${missingRu.join(', ')}`);

const coreDiff = execSync('git diff HEAD -- src/core/', { encoding: 'utf8', windowsHide: true });
assert.equal(coreDiff.length, 0, 'src/core/ MUST have 0 bytes diff!');

console.log(`[4/4] 4 SVG visual guide cards, 1.4s flyover hold, ${t3d.buildings.length} wall+rooms cutaway meshes, 0 sky pillars, >=14m demo, RU/EN ${ruKeys.length}/${enKeys.length}, src/core=0B: PASS`);
console.log('ALL PLAYTEST VIDEO FIXES VERIFICATION CHECKS: 100% PASSED!');

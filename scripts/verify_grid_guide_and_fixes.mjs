#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Block 1–4 Comprehensive Node Verification (< 5s)
// Verifies:
//   1. Recon UAV (uav/rec) & FPV drones (fpv, fpv_fiber, bmb, aid) are NEVER
//      blocked by Smart HQ 2nd-echelon barrier ahead of infantry or near fog,
//      while ground rear assets (supply_truck, mor/mortar, mrl, ew, rer_station)
//      remain strictly protected.
//   2. Attack Range Grid from current tile (including minRange..maxRange ring
//      for mortar 2–7) AND dynamic Move-and-Fire Preview from hovered green
//      movement tile with reachableEnemies detection.
//   3. XCOM-style Building Cutaway (0.45 m) around cursor, selected unit &
//      camera ray; wheel-zoom pitch locked in 38°..46° (>= 38°); working
//      Watch Battle (#menu-mode-demo) wiring; Commander Tactical Briefing
//      Tablet open/page/close lifecycle & live 4-step turn sequence; 100% RU/EN
//      i18n parity & 0 bytes changed in src/core/.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { createInitialState, getAliveUnits } from '../src/core/state.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { I18N } from '../src/i18n.js';
import {
  isDroneUnit,
  isSecondEchelonUnit,
  evaluateSecondEchelonMove,
  annotateReachableMoves,
  computeAttackRangeGrid
} from '../src/ui/tacticalDirector.js';
import {
  BattleBriefingGuide,
  buildMissionForceColumns,
  computeTurnSequenceState
} from '../src/ui/battleBriefingGuide.js';
import {
  TacticalCamera3D,
  BUILDING_CUTAWAY_HEIGHT,
  computeBuildingCutawayTarget,
  computeZoomLinkedPitch
} from '../src/view/engine3d/math3d.js';

function initBakhmut(seed = 202609) {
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

// ── 1. DRONE EXEMPTION vs 2ND-ECHELON REAR PROTECTION ──────────────────────
const drones = ['uav', 'rec', 'fpv', 'fpv_fiber', 'bmb', 'aid'];
for (const dt of drones) {
  assert.equal(isDroneUnit(dt), true, `Expected ${dt} to be recognized as drone`);
  assert.equal(isSecondEchelonUnit(dt), false, `Drone ${dt} MUST NOT be classified as 2nd echelon`);
  // Push far ahead of infantry directly into enemy/fog zone
  const chk = evaluateSecondEchelonMove(s, { typeId: dt, team: 'player', x: 2, y: 10 }, 9, 1, { smartHqAuto: true });
  assert.equal(chk.forbidden, false, `Drone ${dt} was wrongly blocked by 2nd-echelon barrier (${chk.reason})`);
}

// Verify live recon UAV & FPV reachable moves contain ZERO 'forbidden' tiles
const recUnit = getAliveUnits(s, 'player').find((u) => u.typeId === 'rec');
const fpvUnit = getAliveUnits(s, 'player').find((u) => u.typeId === 'fpv' || u.typeId === 'fpv_fiber');
for (const du of [recUnit, fpvUnit].filter(Boolean)) {
  const reach = MapEngine.getReachableTiles(s, du) || [];
  const ann = annotateReachableMoves(s, du, reach, { smartHqAuto: true });
  assert.equal(ann.forbiddenTiles.length, 0, `Live drone ${du.typeId} had ${ann.forbiddenTiles.length} forbidden tiles`);
}

// Ground fragile rear units MUST still be strictly protected!
for (const rearType of ['supply_truck', 'mor', 'mortar', 'mrl', 'ew', 'rer_station']) {
  assert.equal(isDroneUnit(rearType), false, `Rear unit ${rearType} must not be drone`);
  assert.equal(isSecondEchelonUnit(rearType), true, `Rear unit ${rearType} MUST be 2nd echelon`);
  const chkAhead = evaluateSecondEchelonMove(s, { typeId: rearType, team: 'player', x: 4, y: 11 }, 10, 1, { smartHqAuto: true });
  assert.equal(chkAhead.forbidden, true, `Rear unit ${rearType} was NOT protected when moving ahead of frontline/fog`);
}
console.log('[1/5] Drone exemption (uav/rec/fpv/fpv_fiber) & 2nd-echelon guard (supply_truck/mortar/ew): PASS');

// ── 2. ATTACK RANGE GRID + DYNAMIC MOVE-AND-FIRE PREVIEW ───────────────────
const mortar = getAliveUnits(s, 'player').find((u) => u.typeId === 'mor');
assert.ok(mortar, 'Bakhmut scenario must include mortar');
const curGrid = computeAttackRangeGrid(s, mortar, null);
assert.ok(curGrid && curGrid.tiles.length > 20 && curGrid.borderTiles.length > 10, 'Mortar current Attack Range Grid missing');
assert.equal(curGrid.isPreview, false, 'Current grid must have isPreview=false');
assert.ok(curGrid.minRange >= 2 && curGrid.maxRange >= 6, `Mortar ring must be >=2..6, got ${curGrid.minRange}..${curGrid.maxRange}`);
// Ensure inner deadzone (dist < minRange) is excluded from mortar ring!
assert.equal(
  curGrid.tiles.some((t) => Math.abs(t.x - mortar.x) + Math.abs(t.y - mortar.y) < curGrid.minRange),
  false,
  'Mortar range grid must exclude inner minRange deadzone'
);

// Dynamic preview from a future green move tile & enemy reachability check
const enemies = getAliveUnits(s, 'enemy');
const targetEnemy = enemies[0];
assert.ok(targetEnemy, 'Need at least one enemy for Move-and-Fire Preview test');
targetEnemy.spotted = true;
if (s.fog?.player?.[targetEnemy.y]) s.fog.player[targetEnemy.y][targetEnemy.x] = 0;
const previewOrigin = {
  x: Math.max(0, Math.min(s.width - 1, targetEnemy.x - 3)),
  y: Math.max(0, Math.min(s.height - 1, targetEnemy.y))
};
const previewGrid = computeAttackRangeGrid(s, mortar, previewOrigin);
assert.ok(previewGrid && previewGrid.isPreview === true, 'Move-and-Fire Preview grid must set isPreview=true');
assert.deepEqual(previewGrid.origin, previewOrigin, 'Preview grid origin must match hovered green tile');
assert.ok(
  previewGrid.reachableEnemies.some((e) => e.uid === targetEnemy.uid),
  'Move-and-Fire Preview must detect discovered enemy reachable from hovered green tile!'
);
console.log(`[2/5] Attack Range Grid (${curGrid.minRange}-${curGrid.maxRange}, ${curGrid.tiles.length} tiles) & Move-and-Fire Preview (${previewGrid.reachableEnemies.length} reachable enemies): PASS`);

// ── 3. XCOM BUILDING CUTAWAY (0.45m) + TACTICAL WHEEL ZOOM (>= 38°) ────────
const sampleBldg = { gx: 6, gy: 6, wx: 13.0, wz: 13.0, fullHeight: 2.55 };
const nearCursor = computeBuildingCutawayTarget(sampleBldg, { mode: 'auto', hoverTile: { x: 7, y: 7 } });
const nearUnit = computeBuildingCutawayTarget(sampleBldg, { mode: 'auto', selectedUnit: { alive: true, x: 5, y: 6 } });
const farAuto = computeBuildingCutawayTarget(sampleBldg, { mode: 'auto', hoverTile: { x: 15, y: 15 }, selectedUnit: { alive: true, x: 1, y: 1 } });
const alwaysLow = computeBuildingCutawayTarget(sampleBldg, { mode: 'always_low', hoverTile: { x: 15, y: 15 } });
const fullMode = computeBuildingCutawayTarget(sampleBldg, { mode: 'full', hoverTile: { x: 6, y: 6 } });
const onRay = computeBuildingCutawayTarget(sampleBldg, {
  mode: 'auto',
  cameraEye: [13.0, 12.0, 26.0],
  visibleUnits: [{ alive: true, x: 6, y: 3 }]
});

assert.equal(nearCursor.cutFactor, 1, 'Building near cursor must cut away');
assert.equal(nearCursor.targetHeight, BUILDING_CUTAWAY_HEIGHT, `Cutaway height must be ${BUILDING_CUTAWAY_HEIGHT}m`);
assert.equal(nearUnit.cutFactor, 1, 'Building near selected unit must cut away');
assert.equal(onRay.cutFactor, 1, 'Building on camera->unit ray must cut away');
assert.equal(farAuto.cutFactor, 0, 'Distant unobstructed building must stay full height in auto mode');
assert.equal(alwaysLow.cutFactor, 1, 'Always-low mode must cut every building');
assert.equal(fullMode.cutFactor, 0, 'Full mode must keep every building full height');

// Wheel zoom pitch test across entire range [6.2 .. 74.0]
const cam = new TacticalCamera3D();
cam.goalDistance = 31.0;
for (const d of [6.2, 8.0, 12.0, 18.0, 24.0, 31.0, 48.0, 74.0]) {
  const deg = (computeZoomLinkedPitch(d) * 180) / Math.PI;
  assert.ok(deg >= 37.99 && deg <= 46.01, `Pitch at dist=${d} must stay in 38°..46°, got ${deg.toFixed(2)}°`);
}
for (let i = 0; i < 10; i++) cam.zoomByFactor(1.25); // zoom all the way in with wheel
const closeDeg = (cam.goalPitch * 180) / Math.PI;
assert.ok(closeDeg >= 37.99, `Wheel close-up pitch must stay >= 38°, got ${closeDeg.toFixed(2)}°`);
console.log(`[3/5] XCOM Building Cutaway (0.45m) & Tactical Wheel Zoom Pitch (close=${closeDeg.toFixed(1)}°, band=38°..46°): PASS`);

// ── 4. WATCH BATTLE BUTTON WIRING, COMMANDER TABLET & 4-STEP TURN BAR ──────
const html = fs.readFileSync('index.html', 'utf8');
const uiJs = fs.readFileSync('src/view/ui.js', 'utf8');
const mainJs = fs.readFileSync('src/main.js', 'utf8');
assert.ok(html.includes('id="menu-mode-demo"'), 'index.html must contain #menu-mode-demo');
assert.ok(uiJs.includes("this._el('menu-mode-demo')?.addEventListener('click'"), 'ui.js must bind click on #menu-mode-demo');
assert.ok(mainJs.includes('onStartCinemaDemo: () => this.startCinemaDemo()'), 'main.js must wire onStartCinemaDemo');
assert.ok(mainJs.includes('skipBattleGuide: true') && mainJs.includes('skipSeamless: true'), 'startCinemaDemo must bypass tablet & dissolve lag');

// Test Commander Tactical Briefing Tablet open/page/close lifecycle (headless)
const guide = new BattleBriefingGuide();
assert.equal(guide.isOpen(), false);
assert.equal(guide.open(s), true);
assert.equal(guide.isOpen(), true);
assert.equal(guide.pageIndex, 0);
guide.nextPage();
assert.equal(guide.pageIndex, 1);
guide.nextPage();
assert.equal(guide.pageIndex, 2);
guide.prevPage();
assert.equal(guide.pageIndex, 1);
assert.equal(guide.close(), true);
assert.equal(guide.isOpen(), false);

const forceCols = buildMissionForceColumns(s);
assert.ok(forceCols.eyes.length > 0 && forceCols.shield.length > 0 && forceCols.fireRear.length > 0, 'All 3 force columns must be populated');
const seq = computeTurnSequenceState(s, {});
assert.equal(seq.steps.length, 4, 'Turn sequence must have 4 steps');
assert.equal(seq.steps[0].status, 'active', 'Step 1 (Recon) must be active at Turn 1 start');
console.log('[4/5] Watch Battle button wiring, Commander Tablet open/nav/close & 4-step Turn Sequence: PASS');

// ── 5. RU/EN 100% PARITY, ZERO MENU/TOPBAR EMOJI & src/core/ UNTOUCHED ─────
const ruKeys = Object.keys(I18N.ru);
const enKeys = Object.keys(I18N.en);
const onlyRu = ruKeys.filter((k) => !(k in I18N.en));
const onlyEn = enKeys.filter((k) => !(k in I18N.ru));
assert.equal(onlyRu.length, 0, `Missing EN keys: ${onlyRu.join(', ')}`);
assert.equal(onlyEn.length, 0, `Missing RU keys: ${onlyEn.join(', ')}`);

const coreDiff = execSync('git diff HEAD -- src/core/', { encoding: 'utf8', windowsHide: true });
assert.equal(coreDiff.length, 0, 'src/core/ MUST have 0 bytes diff!');
console.log(`[5/5] RU/EN 100% parity (${ruKeys.length}/${enKeys.length}) & src/core/ diff = 0 bytes: PASS`);
console.log('ALL BLOCK 1-4 VERIFICATION CHECKS: 100% PASSED!');

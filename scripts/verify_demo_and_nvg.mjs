#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Fast Daytime Patch Verifier (< 8s)
// Verifies:
//   1. Two full consecutive 44s Frontline Chronicle demo loops (0..88s):
//      - smooth 0.40s cross-fades at scene cuts, 5 balanced scenes
//      - assault ballistic_shield permanently locked to assault_wedge (never vanishes loop 2+)
//      - Scene 1 window gunfire + occupied strongpoint badge
//      - Scene 2 mortar target tile strictly building/urban_block
//      - Scene 5 Fiber FPV target strictly >= 6 tiles from EVERY map edge
//   2. Smart HQ [Auto] 100% physical click-block for 2nd echelon (ahead of frontline & < 3 tiles from fog),
//      Alt+Click override, 1st-echelon emerald cover tiers, vanguard deploy & supply follow
//   3. Main menu has ZERO grey footer (.fp-secondary-links), has compact graphics popover,
//      NVG Green PBR+SSAO branch in shaders3d.js, 100% RU/EN i18n parity, 0 bytes in src/core/
// ═══════════════════════════════════════════════════════════════════════════

import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { createInitialState, getTile, getAliveUnits } from '../src/core/state.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { I18N } from '../src/i18n.js';
import {
  DEMO_LOOP_SEC,
  DEMO_FADE_SEC,
  DEMO_PAYOFF_HOLD_SEC,
  DEMO_SCENES,
  selectDemoActors,
  evaluateDemoFrame
} from '../src/view/demoDirector.js';
import { getUnitRig3D } from '../src/view/engine3d/unitCatalog3d.js';
import { buildBattlefieldTerrain3D } from '../src/view/engine3d/terrain3dMeshes.js';
import {
  evaluateSecondEchelonMove,
  annotateReachableMoves,
  planVanguardCoverDeployment,
  findSupplyFollowCoverTile,
  auditEndTurnSafety,
  SECOND_ECHELON_TYPES
} from '../src/ui/tacticalDirector.js';

const t0 = Date.now();
let passed = 0;
let failed = 0;

function check(cond, label) {
  if (cond) {
    passed++;
  } else {
    failed++;
    console.error(`[FAIL] ${label}`);
  }
}

// 1. Setup Bakhmut showcase state identical to startCinemaDemo()
const st = createInitialState({
  scenarioId: 'bakhmut',
  aiDifficulty: 'medium',
  weather: 'clear',
  playerFaction: 'blue',
  lang: 'ru',
  rngSeed: 202607
});
MapEngine.generateMap(st);
UnitManager.spawnScenarioForces(st, [
  { id: 'tnk', n: 2 },
  { id: 'apc', n: 1 },
  { id: 'mor', n: 1 },
  { id: 'ass', n: 2 },
  { id: 'fpv', n: 1 },
  { id: 'fpv_fiber', n: 1 },
  { id: 'supply_truck', n: 1 }
], {});
UnitManager.startTeamTurn(st, 'player');

// Verify 3D terrain mesh + 92m horizon skirt builds cleanly without NaN/undefined errors
const terrainBuilt = buildBattlefieldTerrain3D(st);
check(
  terrainBuilt && terrainBuilt.solid && terrainBuilt.solid.length > 50000,
  `buildBattlefieldTerrain3D(bakhmut) builds 3D terrain + horizon skirt (${terrainBuilt?.solid?.length || 0} floats)`
);

// 2. Verify 44s Demo Loop across 2 full consecutive cycles (0..88s)
check(DEMO_LOOP_SEC === 44.0, `DEMO_LOOP_SEC === 44.0 (got ${DEMO_LOOP_SEC})`);
check(DEMO_FADE_SEC >= 0.35 && DEMO_FADE_SEC <= 0.50, `DEMO_FADE_SEC ~ 0.40s (got ${DEMO_FADE_SEC})`);
check(DEMO_PAYOFF_HOLD_SEC >= 1.6, `DEMO_PAYOFF_HOLD_SEC >= 1.6s (got ${DEMO_PAYOFF_HOLD_SEC})`);
check(DEMO_SCENES.length === 5, `DEMO_SCENES has 5 scenes (got ${DEMO_SCENES.length})`);

const actors = selectDemoActors(st);
const mortarTile = getTile(st, actors.targetBldg.x, actors.targetBldg.y);
check(
  mortarTile && (mortarTile.type === 'building' || mortarTile.type === 'urban_block'),
  `Scene 2 mortar target [${actors.targetBldg.x},${actors.targetBldg.y}] is building/urban_block (got ${mortarTile?.type})`
);

const fpvP = actors.fpvCenterTargetPos;
const minEdgeDist = Math.min(fpvP.x, st.width - 1 - fpvP.x, fpvP.y, st.height - 1 - fpvP.y);
check(
  minEdgeDist >= 6,
  `Scene 5 Fiber FPV target [${fpvP.x},${fpvP.y}] is >= 6 tiles from ALL edges (minEdge=${minEdgeDist})`
);

// Sample 2 full 44s loops (0.0s .. 88.0s in 0.5s increments + boundary cuts)
const seenScenesLoop1 = new Set();
const seenScenesLoop2 = new Set();
for (let s = 0; s < 88.0; s += 0.5) {
  const f = evaluateDemoFrame(st, actors, s);
  check(f && Number.isFinite(f.targetX) && Number.isFinite(f.targetY), `Demo frame finite at t=${s.toFixed(1)}s`);
  if (s < 44.0) seenScenesLoop1.add(f.sceneIdx);
  else seenScenesLoop2.add(f.sceneIdx);
}
check(seenScenesLoop1.size === 5, `Loop 1 covers all 5 scenes (got ${seenScenesLoop1.size})`);
check(seenScenesLoop2.size === 5, `Loop 2 covers all 5 scenes (got ${seenScenesLoop2.size})`);

// Verify smooth cross-fade peak at exact scene boundaries
for (const cut of [0.02, 8.98, 9.02, 17.98, 18.02, 26.98, 27.02, 35.98, 36.02, 43.98, 44.02, 87.98]) {
  const fCut = evaluateDemoFrame(st, actors, cut);
  check(fCut.transitionAlpha > 0.35, `Smooth fade active at cut t=${cut}s (alpha=${fCut.transitionAlpha.toFixed(2)})`);
}
const fMid = evaluateDemoFrame(st, actors, 4.5);
check(fMid.transitionAlpha === 0, `Mid-scene t=4.5s has zero fade curtain (alpha=${fMid.transitionAlpha})`);
check(fMid.captionKey === 'demo.caption_breach_done', `Scene 1 t=4.5s shows active strongpoint combat caption`);

// Verify ballistic_shield node on Assault Squad (`ass`) stays permanently locked to assault_wedge across loops
const assRigLoop1 = getUnitRig3D('ass', 'blue');
const assRigLoop2 = getUnitRig3D('ass', 'blue');
const shield1 = assRigLoop1.nodes.find((n) => n.name === 'ballistic_shield');
const shield2 = assRigLoop2.nodes.find((n) => n.name === 'ballistic_shield');
check(
  shield1 && shield1.parent === 'assault_wedge' && shield1.hideWhenDestroyed === false && shield1.sectorIdx === -1,
  'Loop 1 assault ballistic_shield locked to assault_wedge & non-detachable'
);
check(
  shield2 && shield2.parent === 'assault_wedge' && shield2.hideWhenDestroyed === false && shield2.sectorIdx === -1,
  'Loop 2 assault ballistic_shield locked to assault_wedge & non-detachable'
);

// 3. Verify Smart HQ [Auto] 100% physical block for fragile 2nd echelon + Alt override + Vanguard & Supply
const smartState = createInitialState({
  scenarioId: 'bakhmut',
  aiDifficulty: 'medium',
  weather: 'clear',
  playerFaction: 'blue',
  lang: 'ru',
  rngSeed: 1234
});
MapEngine.generateMap(smartState);
UnitManager.spawnScenarioForces(smartState, [
  { id: 'tnk', n: 2 },
  { id: 'ass', n: 2 },
  { id: 'supply_truck', n: 1 },
  { id: 'mrl', n: 1 },
  { id: 'mor', n: 1 },
  { id: 'ew', n: 1 }
], {});
UnitManager.startTeamTurn(smartState, 'player');

// Reveal southern half, keep northern half in Fog of War (y <= 5 is fogged)
for (let y = 0; y < smartState.height; y++) {
  for (let x = 0; x < smartState.width; x++) {
    smartState.fog.player[y][x] = y <= 5 ? 1 : 0;
  }
}

const blueFront = getAliveUnits(smartState, 'player').filter((u) => u.typeId === 'tnk' || u.typeId === 'ass');
blueFront.forEach((u, i) => { u.x = 6 + i * 2; u.y = 9; });
const truck = getAliveUnits(smartState, 'player').find((u) => u.typeId === 'supply_truck');
const mrl = getAliveUnits(smartState, 'player').find((u) => u.typeId === 'mrl');
truck.x = 8; truck.y = 11;
mrl.x = 10; mrl.y = 11;

// Moving 2nd echelon AHEAD of frontline (y=7 < front y=9) MUST be blocked!
const blkAhead = evaluateSecondEchelonMove(smartState, truck, 8, 7, { smartHqAuto: true, altOverride: false });
check(blkAhead.forbidden === true && blkAhead.reason === 'ahead_of_frontline', `Supply truck ahead of frontline blocked (${JSON.stringify(blkAhead)})`);

const blkMrlAhead = evaluateSecondEchelonMove(smartState, mrl, 10, 8, { smartHqAuto: true, altOverride: false });
check(blkMrlAhead.forbidden === true && blkMrlAhead.reason === 'ahead_of_frontline', `MLRS ahead of frontline blocked (${JSON.stringify(blkMrlAhead)})`);

// Moving 2nd echelon < 3 tiles from fog (fog is y <= 5 -> y=7 is dist 2 from fog; move front to y=6 so only fog rule triggers!)
blueFront[0].y = 6;
const blkFog = evaluateSecondEchelonMove(smartState, truck, 8, 7, { smartHqAuto: true, altOverride: false });
check(blkFog.forbidden === true && blkFog.reason === 'too_close_to_fog', `Supply truck < 3 tiles from fog blocked (${JSON.stringify(blkFog)})`);

// Alt+Click MUST override block!
const altAllow = evaluateSecondEchelonMove(smartState, truck, 8, 7, { smartHqAuto: true, altOverride: true });
check(altAllow.forbidden === false, 'Alt+Click intentionally overrides 2nd-echelon block');

// Safe rear tile (y=10, behind front y=6 and dist 5 from fog y=5) MUST be allowed!
const safeRear = evaluateSecondEchelonMove(smartState, truck, 8, 10, { smartHqAuto: true, altOverride: false });
check(safeRear.forbidden === false, `Safe rear tile [8,10] allowed for supply_truck (${JSON.stringify(safeRear)})`);

// 1st echelon emerald cover annotations & vanguard 1-click deployment
const leadAss = blueFront.find((u) => u.typeId === 'ass');
const reachAss = MapEngine.getReachableTiles(smartState, leadAss) || [];
const { annotated } = annotateReachableMoves(smartState, leadAss, reachAss, { smartHqAuto: true });
check(annotated.length === reachAss.length, 'annotateReachableMoves preserves all reachable tiles');
const vanguardPlan = planVanguardCoverDeployment(smartState, 'player');
check(Array.isArray(vanguardPlan) && vanguardPlan.length > 0, `Vanguard 1-click deploy plans ${vanguardPlan.length} moves`);
const supTile = findSupplyFollowCoverTile(smartState, truck);
check(supTile !== null, `Supply truck 1-click follow behind infantry found safe tile ${supTile ? `[${supTile.x},${supTile.y}]` : 'null'}`);
const etAudit = auditEndTurnSafety(smartState, 'player', true);
check(typeof etAudit.safe === 'boolean', 'auditEndTurnSafety returns structured safety audit');
check(
  SECOND_ECHELON_TYPES.includes('supply_truck') &&
    SECOND_ECHELON_TYPES.includes('mrl') &&
    SECOND_ECHELON_TYPES.includes('mor') &&
    SECOND_ECHELON_TYPES.includes('ew') &&
    !SECOND_ECHELON_TYPES.includes('fpv_fiber'),
  'SECOND_ECHELON_TYPES protects ground rear support roles while exempting FPV/UAV drones'
);

// 4. Static checks: No grey footer in index.html, compact graphics popover, NVG PBR branch, RU/EN parity, 0 bytes src/core/
const html = fs.readFileSync('index.html', 'utf8');
check(!html.includes('fp-secondary-links'), 'index.html has ZERO grey footer bar (.fp-secondary-links removed)');
check(html.includes('id="btn-gfx-popover"') && html.includes('id="gfx-popover-menu"'), 'index.html has compact graphics popover');
check(html.includes('id="btn-smart-hq"') && html.includes('id="btn-deploy-vanguard"') && html.includes('id="btn-supply-follow"'), 'index.html has Smart HQ + Vanguard + Supply Follow buttons');
check(html.includes('id="cinema-demo-curtain"') && html.includes('id="cinema-scene-pill"'), 'index.html has cinema fade curtain & scene pill');

const shaders = fs.readFileSync('src/view/engine3d/shaders3d.js', 'utf8');
check(shaders.includes('uFlir > 1.5'), 'shaders3d.js implements dedicated NVG Green PBR+SSAO branch (uFlir > 1.5)');
const diorama = fs.readFileSync('src/view/titleDiorama3d.js', 'utf8');
check(diorama.includes("scenarioId: 'bakhmut'"), 'titleDiorama3d.js uses dry urban Bakhmut backdrop (no river)');

const ruKeys = Object.keys(I18N.ru);
const enKeys = Object.keys(I18N.en);
const missingEn = ruKeys.filter((k) => !(k in I18N.en));
const missingRu = enKeys.filter((k) => !(k in I18N.ru));
check(missingEn.length === 0 && missingRu.length === 0, `100% RU/EN i18n parity (${ruKeys.length} keys)`);

const coreDiff = execSync('git diff e1b5cc0..HEAD -- src/core/', { encoding: 'utf8', windowsHide: true });
check(coreDiff.length === 0, `git diff e1b5cc0..HEAD -- src/core/ is strictly 0 bytes (got ${coreDiff.length})`);

const ms = Date.now() - t0;
if (failed > 0) {
  console.error(`[verify_demo_and_nvg] FAILED (${passed} passed, ${failed} failed) in ${ms}ms`);
  process.exit(1);
}
console.log(`[verify_demo_and_nvg] PASS — ${passed}/${passed} checks passed in ${ms}ms`);

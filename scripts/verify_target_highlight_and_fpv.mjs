#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Targeted Patch Verifier (< 8s)
// Verifies:
//   1. Instant attack target highlights & blocked badges (EW / Out of Range) for Mortar & FPV Radio/Fiber
//   2. Contextual FPV target profiles strictly separated for Armor vs Infantry vs Soft Vehicles (+ urban vs field radio)
//   3. Zero blocking "Combat Preview" modal on click in src/main.js
//   4. 100% infantry/combat movement camera trigger on >= 2 tile moves with ZERO cooldowns
//   5. Live anti-phase running legs on infantry rig + matte olive mortar crew + 2.5x smaller mortar shell
//   6. Zero "БЕЗ СНАБЖ." map spam & zero red HQ supply laser lines; AI cache steal blocked on Turns 1–2
//   7. Preserved Main Menu (no .fp-secondary-links), Graphics Popover, Smart HQ, NVG, 100% RU/EN parity & 0 bytes in src/core/
// ═══════════════════════════════════════════════════════════════════════════

import fs from 'node:fs';
import { execSync } from 'node:child_process';
import { createInitialState, getAliveUnits } from '../src/core/state.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { I18N, t } from '../src/i18n.js';
import {
  computeAttackTargetCallouts,
  classifyFpvTargetProfile
} from '../src/ui/tacticalDirector.js';
import {
  buildCoverHuggingSpline,
  evaluateStoryMoveTrigger
} from '../src/view/squadStoryMove.js';
import { getUnitRig3D } from '../src/view/engine3d/unitCatalog3d.js';
import { initTacticalPickups, runEnemyCacheCompetition } from '../src/ui/tacticalPickups.js';

const t0 = Date.now();
let passed = 0;
let failed = 0;

function check(cond, label) {
  if (cond) passed++;
  else {
    failed++;
    console.error(`[FAIL] ${label}`);
  }
}

// 1. Setup Bakhmut state with Mortar, Radio FPV, Fiber FPV, Infantry & visible enemies (inside/outside range & EW!)
const st = createInitialState({
  scenarioId: 'bakhmut',
  aiDifficulty: 'medium',
  weather: 'clear',
  playerFaction: 'blue',
  lang: 'ru',
  rngSeed: 202609
});
MapEngine.generateMap(st);
UnitManager.spawnScenarioForces(st, [
  { id: 'mor', n: 1 },
  { id: 'fpv', n: 1 },
  { id: 'fpv_fiber', n: 1 },
  { id: 'inf', n: 1 },
  { id: 'tnk', n: 1 }
], {});
UnitManager.startTeamTurn(st, 'player');

// Reveal whole map so all enemies are discovered
for (let y = 0; y < st.height; y++) {
  for (let x = 0; x < st.width; x++) {
    st.fog.player[y][x] = 0;
  }
}
const enemies = getAliveUnits(st, 'enemy');
for (const e of enemies) {
  e.spotted = true;
  if (e.concealedFor) e.concealedFor.player = false;
}

const mortar = getAliveUnits(st, 'player').find((u) => u.typeId === 'mor');
const radioFpv = getAliveUnits(st, 'player').find((u) => u.typeId === 'fpv');
const fiberFpv = getAliveUnits(st, 'player').find((u) => u.typeId === 'fpv_fiber');
const inf = getAliveUnits(st, 'player').find((u) => u.typeId === 'inf');

// Place enemy #0 within mortar/FPV range inside an active enemy EW dome, enemy #1 far out of range!
mortar.x = 6; mortar.y = 10;
radioFpv.x = 6; radioFpv.y = 9;
fiberFpv.x = 7; fiberFpv.y = 9;
if (enemies.length >= 2) {
  enemies[0].x = 6; enemies[0].y = 6; // dist 4 (in range!)
  enemies[1].x = 17; enemies[1].y = 0; // far out of range!
  st.ewZones = [{ team: 'enemy', x: 6, y: 6, radius: 2 }];
}

// 1a. Mortar target callouts: enemy #0 available, enemy #1 blocked as out_of_range
const morCalls = computeAttackTargetCallouts(st, mortar);
check(morCalls.available.some((c) => c.uid === enemies[0].uid && c.expectedDamage > 0), `Mortar highlights enemy #0 with expected damage (${JSON.stringify(morCalls.available[0])})`);
check(morCalls.blocked.some((c) => c.uid === enemies[1].uid && c.reason === 'out_of_range'), `Mortar flags distant enemy #1 as out_of_range`);

// 1b. Radio FPV vs Enemy inside EW dome -> blocked as ew_blocked; Fiber FPV -> available!
const radioCalls = computeAttackTargetCallouts(st, radioFpv);
const fiberCalls = computeAttackTargetCallouts(st, fiberFpv);
check(
  radioCalls.blocked.some((c) => c.uid === enemies[0].uid && c.reason === 'ew_blocked'),
  `Radio FPV flags enemy #0 inside EW dome as ew_blocked`
);
check(
  fiberCalls.available.some((c) => c.uid === enemies[0].uid && c.expectedDamage > 0),
  `Fiber FPV penetrates EW dome and highlights enemy #0 as available`
);

// 2. Contextual FPV Target Profiles (Armor vs Infantry vs Soft Vehicle + Urban vs Field radio)
const pArmor = classifyFpvTargetProfile('tnk', st);
const pInfUrban = classifyFpvTargetProfile('inf', st);
const pAssUrban = classifyFpvTargetProfile('ass', st);
const pSoft = classifyFpvTargetProfile('supply_truck', st);
const pEw = classifyFpvTargetProfile('ew', st);

check(pArmor.targetClass === 'armor' && pArmor.autoBtnKey === 'fpv3d.auto_strike_btn', 'Armor FPV profile uses turret/hull auto-strike');
check(pInfUrban.targetClass === 'infantry' && pInfUrban.autoBtnKey === 'fpv3d.auto_strike_infantry', 'Infantry FPV profile uses squad-center auto-strike');
check(pAssUrban.targetClass === 'infantry' && pAssUrban.zones.center === 'fpv3d.inf_zone_center', 'Assault FPV profile uses frag center zone (NO turret/tracks!)');
check(pSoft.targetClass === 'soft_vehicle' && pSoft.autoBtnKey === 'fpv3d.auto_strike_soft', 'Supply truck FPV profile uses cargo/antenna auto-strike');
check(pEw.targetClass === 'soft_vehicle' && pEw.zones.top === 'fpv3d.soft_zone_antenna', 'EW vehicle FPV profile uses antenna targeting zone');

// Verify urban infantry radio line mentions buildings/infantry and NEVER "деревья"/"броня"!
const urbanInfLine = t('ru', pInfUrban.radioKey).toLowerCase();
check(urbanInfLine.includes('пехот') && urbanInfLine.includes('дом'), `Urban infantry FPV radio mentions city & infantry: "${urbanInfLine}"`);
check(!urbanInfLine.includes('дерев') && !urbanInfLine.includes('брон'), `Urban infantry FPV radio has ZERO trees/armor nonsense`);

// 3. Zero blocking Combat Preview modal on click in src/main.js
const mainSrc = fs.readFileSync('src/main.js', 'utf8');
check(!mainSrc.includes('this.ui.showCombatPreview('), 'src/main.js has ZERO blocking showCombatPreview() modal calls on attack click');

// 4. 100% Infantry/Combat movement camera on >= 2 tiles with ZERO cooldowns (run 5 consecutive moves!)
const samplePath = [{ x: 5, y: 10 }, { x: 5, y: 9 }, { x: 5, y: 8 }];
const plan = buildCoverHuggingSpline(st, samplePath, inf, { chassis: 'foot' });
let triggersInRow = 0;
for (let k = 0; k < 5; k++) {
  const trig = evaluateStoryMoveTrigger(st, inf, samplePath, plan, { moveCamMode: 'mini_film' });
  if (trig.triggerCam && trig.durationMs >= 1300 && trig.durationMs <= 2400) triggersInRow++;
}
check(triggersInRow === 5, `Mini-Film combat move cam triggers 5/5 consecutive moves >= 2 tiles with zero cooldown (got ${triggersInRow}/5)`);

// 5. Anti-phase running leg nodes on infantry rig + matte mortar crew + sleek 0.45 mortar shell
const infRig = getUnitRig3D('inf', 'blue');
const legNodes = infRig.nodes.filter((n) => n.animRole === 'soldier_leg_l' || n.animRole === 'soldier_leg_r');
check(legNodes.length === 10, `Infantry 5-man rig has 10 articulated running leg nodes (got ${legNodes.length})`);

const r3dSrc = fs.readFileSync('src/view/engine3d/renderer3d.js', 'utf8');
check(r3dSrc.includes('const sProj = isRocket ? 0.62 : 0.45;'), 'Mortar shell scaled down 2.5x to sleek 0.45 steel teardrop');
check(!r3dSrc.includes('cutUnits.length > 0 && playerHq'), 'Zero crimson cut-supply HQ laser lines in renderer3d.js');
check(!r3dSrc.includes('cutSquads.length > 0 && hqNode'), 'Zero cut-supply roadside burning clutter in renderer3d.js');

// 6. Zero "БЕЗ СНАБЖ." map spam in renderer.js + AI blocked from stealing caches on Turns 1–2
const r2dSrc = fs.readFileSync('src/view/renderer.js', 'utf8');
check(!r2dSrc.includes("hud.badge_no_supply"), 'Zero "БЕЗ СНАБЖ." floating banner spam in renderer.js');
check(r2dSrc.includes("trailTip.kind !== 'next_turn'"), 'Suppressed giant "▶ НА СЛЕД. ХОД" free-hover badge');

initTacticalPickups(st);
st.turn = 1;
check(runEnemyCacheCompetition(st).length === 0, 'AI blocked from stealing caches on Turn 1');
st.turn = 2;
check(runEnemyCacheCompetition(st).length === 0, 'AI blocked from stealing caches on Turn 2');

// 7. Preserved previous patch invariants (No grey footer, Graphics Popover, Smart HQ, NVG, 100% RU/EN parity, 0 bytes src/core)
const html = fs.readFileSync('index.html', 'utf8');
check(!html.includes('fp-secondary-links'), 'Main menu preserved: ZERO grey footer bar');
check(html.includes('id="btn-gfx-popover"') && html.includes('id="btn-smart-hq"'), 'Graphics popover & Smart HQ preserved');

const ruKeys = Object.keys(I18N.ru);
const enKeys = Object.keys(I18N.en);
const mEn = ruKeys.filter((k) => !(k in I18N.en));
const mRu = enKeys.filter((k) => !(k in I18N.ru));
check(mEn.length === 0 && mRu.length === 0, `100% RU/EN i18n parity (${ruKeys.length} keys)`);

const coreDiff = execSync('git diff e1b5cc0..HEAD -- src/core/', { encoding: 'utf8', windowsHide: true });
check(coreDiff.length === 0, `src/core/ untouched (0 bytes diff)`);

const ms = Date.now() - t0;
if (failed > 0) {
  console.error(`[verify_target_highlight_and_fpv] FAILED (${passed} passed, ${failed} failed) in ${ms}ms`);
  process.exit(1);
}
console.log(`[verify_target_highlight_and_fpv] PASS — ${passed}/${passed} checks passed in ${ms}ms`);

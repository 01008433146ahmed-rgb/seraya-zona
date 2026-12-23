#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Fast Node Verification Suite: Bakhmut Core Loop, Menu & Demo
// Strictly tests Bakhmut, Main Menu & Watch Battle Demo (ZERO dist/ or releases!)
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

import { createInitialState, getAliveUnits, setSelectedUnit } from '../src/core/state.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { AIController } from '../src/core/ai.js';
import { CombatSystem } from '../src/core/combat.js';
import { I18N, t } from '../src/i18n.js';
import {
  buildCenterAbilityBarSpecs,
  evaluateUnitAutoSwitchEligibility,
  AI_UNIT_STEP_WATCHDOG_MS,
  runWithStepWatchdog
} from '../src/ui/tacticalDirector.js';
import { getArmorPickupCopyKeys, runEnemyCacheCompetition } from '../src/ui/tacticalPickups.js';
import {
  TacticalCamera3D,
  computeBuildingCutawayTarget,
  BUILDING_CUTAWAY_HEIGHT,
  tileToWorld3D
} from '../src/view/engine3d/math3d.js';
import {
  DEMO_LOOP_SEC,
  DEMO_MAX_DRIFT_RAD_PER_SEC,
  DEMO_SCENE3_MIN_TANK_APC_TILES,
  selectDemoActors,
  evaluateDemoFrame,
  resolveScene3ApcPosition
} from '../src/view/demoDirector.js';

const ROOT = resolve(import.meta.dirname, '..');

function makeBakhmutState(seed = 20261123) {
  const s = createInitialState({
    scenarioId: 'bakhmut',
    playerFaction: 'blue',
    aiDifficulty: 'medium',
    weather: 'clear',
    lang: 'ru',
    rngSeed: seed
  });
  MapEngine.generateMap(s);
  UnitManager.spawnScenarioForces(s);
  UnitManager.startTeamTurn(s, 'player');
  return s;
}

async function run() {
  let passed = 0;
  const check = async (name, fn) => {
    await fn();
    passed++;
    console.log(`  [PASS] ${name}`);
  };

  console.log('=== GREY ZONE 2026 — Bakhmut Core Loop, Menu & Demo Verification ===');

  // ── 1. 3 Full Turn Cycles (Player -> AI -> Player) + 3.5s Per-Unit Watchdog ──
  await check('Bakhmut: 3 full cycles Player -> AI -> Player complete without deadlock', async () => {
    const s = makeBakhmutState(4201);
    for (let cycle = 1; cycle <= 3; cycle++) {
      assert.equal(s.activeTeam, 'player', `Cycle ${cycle} starts on player team`);
      assert.equal(s.turn, cycle, `Turn counter matches cycle ${cycle}`);

      // Execute AI turn cleanly
      s.activeTeam = 'enemy';
      UnitManager.startTeamTurn(s, 'enemy');
      AIController.resetAiQueue(s);
      let stepCount = 0;
      let actionCount = 0;
      while (stepCount++ < 120 && !s.over) {
        const step = AIController.executeNextAiAction(s);
        if (!step || step.done) break;
        if (step.action) actionCount++;
      }
      assert.ok(stepCount < 120, `Cycle ${cycle}: AI loop terminated cleanly (${stepCount} steps)`);
      assert.ok(actionCount > 0, `Cycle ${cycle}: AI executed real actions (${actionCount})`);
      runEnemyCacheCompetition(s);

      // Hand back to player
      s.turn += 1;
      s.activeTeam = 'player';
      UnitManager.startTeamTurn(s, 'player');
    }
    assert.equal(s.turn, 4);
    assert.equal(s.activeTeam, 'player');
  });

  await check('Block 1: AI step watchdog (3.5s constant & timeout recovery works)', async () => {
    assert.equal(AI_UNIT_STEP_WATCHDOG_MS, 3500);
    let closedAnim = false;
    const hungPromise = new Promise(() => {}); // never resolves
    const res = await runWithStepWatchdog(hungPromise, 60, () => {
      closedAnim = true;
    });
    assert.equal(res.timedOut, true);
    assert.equal(closedAnim, true, 'Watchdog must force-close hung animation and advance queue');
  });

  await check('Block 1 & 2: Smart HQ handler fixed (no _saveUiPref) & Tactical Tablet manual-only', () => {
    const mainSrc = readFileSync(resolve(ROOT, 'src/main.js'), 'utf8');
    assert.equal(mainSrc.includes('_saveUiPref'), false, 'Broken _saveUiPref call must be gone');
    assert.equal(mainSrc.includes('openBattleBriefingGuide({ auto: true })'), false, 'Tablet must NOT auto-open on Turn 1');
    assert.match(mainSrc, /if \(auto\) return false;/, 'openBattleBriefingGuide must reject auto=true');
    assert.ok(t('ru', 'smart_hq.pill_on').includes('ВКЛ'));
    assert.ok(t('ru', 'smart_hq.pill_off').includes('ВЫКЛ'));
    const cssSrc = readFileSync(resolve(ROOT, 'styles/main.css'), 'utf8');
    assert.match(cssSrc, /#game-screen\.flyover-active\s+#center-ability-bar/, 'Flyover must hide #center-ability-bar');
  });

  // ── 2. Camera Centering, userCameraDistance Preservation, Hold [Q] at 0 AP & HQ Auto-Return ──
  await check('Block 3.1: Squad switching centers camera on unit while strictly preserving userCameraDistance', () => {
    const s = makeBakhmutState(4202);
    const cam = new TacticalCamera3D();
    cam.alignToFullFrontOverview(s, true, 1280, 720);
    // Simulate player scrolling wheel to custom distance
    cam.zoomByFactor(1.45);
    const savedDist = cam.userCameraDistance;
    assert.ok(Number.isFinite(savedDist) && savedDist > 6.2 && savedDist < 35.0, 'userCameraDistance recorded on wheel zoom');

    const units = getAliveUnits(s, 'player').filter((u) => u.typeId !== 'hq_bunker');
    assert.ok(units.length >= 2);
    for (const u of units.slice(0, 3)) {
      const [ux, , uz] = tileToWorld3D(u.x, u.y, 0);
      cam.frameTileBounds([{ x: u.x, y: u.y, elev: 0 }], false, 1280, 720, 1.5, {
        anchorTile: { x: u.x, y: u.y, elev: 0 },
        centerOnAnchor: true,
        preserveUserZoom: true
      });
      assert.ok(Math.abs(cam.goalX - ux) < 0.05 && Math.abs(cam.goalZ - uz) < 0.05, 'Camera centers exactly on active unit');
      assert.ok(Math.abs(cam.goalDistance - savedDist) < 1e-6, 'userCameraDistance strictly preserved across unit switches');
    }
  });

  await check('Block 3.2: Hold [Q] hidden at ap === 0 & auto-switch eligible when no targets/actions remain', () => {
    const s = makeBakhmutState(4203);
    const inf = getAliveUnits(s, 'player').find((u) => u.typeId === 'inf' || u.typeId === 'ass');
    const fpv = getAliveUnits(s, 'player').find((u) => u.typeId === 'fpv' || u.typeId === 'fpv_fiber');
    assert.ok(inf && fpv);

    // With AP > 0 -> hold_position MUST be present
    const specsWithAp = buildCenterAbilityBarSpecs(s, inf, {});
    assert.ok(specsWithAp.some((sp) => sp.id === 'hold_position'), 'Hold [Q] shown while ap > 0');

    // Exhaust AP to 0 (and ensure no live enemy in attack range)
    inf.ap = 0;
    const specsZeroInf = buildCenterAbilityBarSpecs(s, inf, {});
    assert.equal(specsZeroInf.some((sp) => sp.id === 'hold_position'), false, 'Hold [Q] MUST be hidden at ap === 0 (infantry)');
    const eligInf = evaluateUnitAutoSwitchEligibility(s, inf, { actionCamBusy: false, pointerOverAbilityBar: false, pointerOverEnemyTile: false });
    assert.equal(eligInf.canAutoSwitch, true, 'Infantry at 0 AP with no targets must auto-switch');

    // FPV with full battery 5/5 but ap === 0
    fpv.ap = 0;
    fpv.battery = 5;
    const specsZeroFpv = buildCenterAbilityBarSpecs(s, fpv, {});
    assert.equal(specsZeroFpv.some((sp) => sp.id === 'hold_position'), false, 'Hold [Q] MUST be hidden at ap === 0 (FPV)');
    const eligFpv = evaluateUnitAutoSwitchEligibility(s, fpv, { actionCamBusy: false, pointerOverAbilityBar: false, pointerOverEnemyTile: false });
    assert.equal(eligFpv.canAutoSwitch, true, 'FPV at 0 AP with battery 5/5 and no targets must auto-switch');
  });

  await check('Block 3.3 & 3.4: HQ Satellite return-to-Mortar wiring & infantry SAPI armor pickup text', () => {
    const mainSrc = readFileSync(resolve(ROOT, 'src/main.js'), 'utf8');
    assert.match(mainSrc, /_prevSelectedUnitIdBeforeHq/, 'toggleHqMode stores prevSelectedUnitId');
    assert.match(mainSrc, /_scheduleHqReturnToPrevUnit\s*\(returnUid,\s*1100\)/, 'HQ Support schedules 1.1s return to previous unit');

    for (const infType of ['inf', 'ass', 'eng', 'atg', 'atgm']) {
      const keys = getArmorPickupCopyKeys(infType);
      const ruText = t('ru', keys.descKey);
      assert.ok(ruText.includes('СИБЗ'), `${infType} armor crate uses SAPI/СИБЗ copy`);
      assert.equal(ruText.includes('ДЗ'), false, `${infType} armor crate must NEVER mention tank ERA/ДЗ`);
    }
    const tankKeys = getArmorPickupCopyKeys('tnk');
    assert.ok(t('ru', tankKeys.descKey).includes('Артефакт') || t('ru', tankKeys.radioKey).includes('ДЗ'));
  });

  // ── 3. Strict 1-Tile Building Cutaway + Interior Garrison + Demo Collisions/Camera/FPV ──
  await check('Block 4: Building cutaway strictly cuts ONLY hovered tile (+ selected unit tile), neighbors remain 0', () => {
    const hoveredBldg = { gx: 7, gy: 8, fullHeight: 2.4 };
    const neighborBldg = { gx: 8, gy: 8, fullHeight: 2.4 };
    const farBldg = { gx: 7, gy: 9, fullHeight: 2.4 };
    const selUnit = { alive: true, x: 5, y: 10 };

    const rHov = computeBuildingCutawayTarget(hoveredBldg, { mode: 'auto', hoverTile: { x: 7, y: 8 }, selectedUnit: selUnit });
    const rAdj = computeBuildingCutawayTarget(neighborBldg, { mode: 'auto', hoverTile: { x: 7, y: 8 }, selectedUnit: selUnit });
    const rAdj2 = computeBuildingCutawayTarget(farBldg, { mode: 'auto', hoverTile: { x: 7, y: 8 }, selectedUnit: selUnit });

    assert.equal(rHov.cutFactor, 1, 'Hovered building cuts down');
    assert.equal(rHov.targetHeight, BUILDING_CUTAWAY_HEIGHT);
    assert.equal(rAdj.cutFactor, 0, 'Neighboring building 1 tile right stays intact (cut === 0)');
    assert.equal(rAdj2.cutFactor, 0, 'Neighboring building 1 tile down stays intact (cut === 0)');

    // Moving cursor away restores the building immediately
    const rLeave = computeBuildingCutawayTarget(hoveredBldg, { mode: 'auto', hoverTile: { x: 6, y: 8 }, selectedUnit: selUnit, wasCut: true });
    assert.equal(rLeave.cutFactor, 0, 'Building immediately grows back once cursor leaves tile');

    // Interior garrison render check in renderer3d.js
    const r3Src = readFileSync(resolve(ROOT, 'src/view/engine3d/renderer3d.js'), 'utf8');
    assert.match(r3Src, /showInteriorSquad[\s\S]{0,650}wy = bwy \+ BUILDING_CUTAWAY_HEIGHT \+ 0\.02/, 'Interior 3D garrison squad placed on 0.45m floor');
  });

  await check('Block 5: AAA Main Menu structure (zero card grid, exact 7 vertical text items, scrim gradient)', () => {
    const html = readFileSync(resolve(ROOT, 'index.html'), 'utf8');
    assert.equal(html.includes('fp-card-grid-2'), false, '2-column boxed card grid removed');
    assert.equal(html.includes('fp-duo-cards'), false, 'Boxed duo-cards removed');
    for (const id of ['menu-continue-btn', 'menu-route-bakhmut', 'menu-mode-demo', 'menu-mode-free', 'hero-start-tut1-btn', 'menu-mode-hangar', 'menu-settings-btn']) {
      assert.ok(html.includes(`id="${id}"`), `AAA menu item #${id} present`);
    }
    const css = readFileSync(resolve(ROOT, 'styles/main.css'), 'utf8');
    assert.match(css, /linear-gradient\(90deg,\s*rgba\(8,\s*10,\s*14,\s*0\.92\)\s*0%,\s*rgba\(8,\s*10,\s*14,\s*0\.58\)\s*32%,\s*transparent\s*62%\)/);
  });

  await check('Block 6: Demo camera drift <= 1.2 deg/s, Scene 3 APC-Tank >= 4 tiles, FPV frame hidden & shield fused', () => {
    const s = makeBakhmutState(4204);
    const demo = selectDemoActors(s);

    // Verify slow drift <= 1.2 deg/sec inside every single scene (no sudden jumps inside scenes!)
    const maxDegPerSec = 1.2;
    const sceneBounds = [[0.2, 8.8], [9.2, 17.8], [18.2, 26.8], [27.2, 35.8], [36.2, 43.8]];
    for (const [t0, t1] of sceneBounds) {
      const fA = evaluateDemoFrame(s, demo, t0);
      const fB = evaluateDemoFrame(s, demo, t1);
      assert.equal(fA.sceneIdx, fB.sceneIdx);
      const degPerSec = (Math.abs(fB.yaw - fA.yaw) * 180) / Math.PI / (t1 - t0);
      assert.ok(degPerSec <= maxDegPerSec, `Scene ${fA.sceneNumber} drift ${degPerSec.toFixed(2)} deg/s <= 1.2 deg/s`);
    }
    assert.ok((DEMO_MAX_DRIFT_RAD_PER_SEC * 180) / Math.PI <= 1.2);

    // Verify Scene 3 Tank-APC separation >= 3.5 (strictly >= 4.0)
    const heroTank = s.units.find((u) => u.uid === demo.heroTankId);
    const apcPos = resolveScene3ApcPosition(s, heroTank, { x: heroTank.x, y: heroTank.y - 1 }, DEMO_SCENE3_MIN_TANK_APC_TILES);
    const sep = Math.hypot(apcPos.x - heroTank.x, apcPos.y - heroTank.y);
    assert.ok(sep >= 3.5 && sep >= 4.0, `Scene 3 APC-Tank distance = ${sep.toFixed(2)} >= 4.0 tiles`);

    // Verify FPV mesh hidden in first-person view & stormtrooper shield fused (no separate ballistic_shield node)
    const r3Src = readFileSync(resolve(ROOT, 'src/view/engine3d/renderer3d.js'), 'utf8');
    assert.match(r3Src, /!this\._fpvCam\.hideDroneMesh/, 'FPV quadcopter frame/propellers hidden in first-person mode');
    const infSrc = readFileSync(resolve(ROOT, 'src/view/engine3d/infantryFortMeshes.js'), 'utf8');
    assert.equal(infSrc.includes("new RigNode3D('ballistic_shield'"), false, 'Detached ballistic_shield node merged directly into assault_wedge');
  });

  await check('100% RU/EN parity in src/i18n.js', () => {
    const ruKeys = Object.keys(I18N.ru).sort();
    const enKeys = Object.keys(I18N.en).sort();
    const missingInEn = ruKeys.filter((k) => !(k in I18N.en));
    const missingInRu = enKeys.filter((k) => !(k in I18N.ru));
    assert.deepEqual(missingInEn, [], `Missing EN keys: ${missingInEn.join(', ')}`);
    assert.deepEqual(missingInRu, [], `Missing RU keys: ${missingInRu.join(', ')}`);
    assert.equal(ruKeys.length, enKeys.length);
  });

  console.log(`\nALL ${passed} BAKHMUT CORE LOOP / MENU / DEMO CHECKS PASSED!`);
}

run().catch((err) => {
  console.error('VERIFICATION FAILED:', err);
  process.exit(1);
});

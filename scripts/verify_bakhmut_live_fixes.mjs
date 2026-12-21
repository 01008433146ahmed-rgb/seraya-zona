#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Bakhmut Live Inspection Fix Gate (<= 15s hard budget)
// Verifies Blocks 1–4 on 127.0.0.1:8765:
//   1) Over 6 turns of Bakhmut Party 1 (`urban_assault`), FPV crews move
//      forward & fire (> 0 FPV launches, ammo spent!), leash >= 3 (FPV) / >= 4 (mor/atg),
//      empty Tact 4 finishes in 0s, and `supply_truck` skips when all ammo > 50% (e.g. 2/3).
//   2) `RadioQueue` guarantees 0 interrupted clips mid-sentence (queues after ended + 0.28s).
//   3) Top `#cmd-bar` fits inside 1920px without horizontal overflow (`scrollWidth <= clientWidth`),
//      manual buttons & `.drill-box` hidden in `isSpectatorAutoBattle`, zero raw `(x,y)` alerts,
//      <= 1 floating blast tag per tile, and Demo Scene 2 triggers strictly 1 building collapse
//      with zero damage to the tank behind the building.
//   4) Iron invariants: 0-byte `src/core/` diff, `shaders3d.js=14/15`, 100% RU/EN i18n parity.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

import { createInitialState, getAliveUnits, getTile, getUnitById, getUnitAt } from '../src/core/state.js';
import { getUnitType } from '../src/core/config.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import { CombatSystem } from '../src/core/combat.js';
import { AIController } from '../src/core/ai.js';
import { I18N } from '../src/i18n.js';
import { consumeHommHqOrder, resetHommHqTurnSlot } from '../src/ui/hommLoopHud.js';
import { damageTracker } from '../src/view/damageModel.js';
import {
  AUTO_BATTLE_DOCTRINES,
  FPV_OPERATOR_LEASH_MIN_TILES,
  HEAVY_OPERATOR_LEASH_MIN_TILES,
  evaluateBestAutoMove,
  evaluateSectorCollapseVictory,
  planSafeAutoSupplyTurn,
  applySafeTruckResupply
} from '../src/ui/tacticalDirector.js';
import { DEMO_LOOP_SEC } from '../src/view/demoDirector.js';

const execFileAsync = promisify(execFile);
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const NODE_BIN = fs.existsSync('C:\\Project\\radar\\bin\\node.exe')
  ? 'C:\\Project\\radar\\bin\\node.exe'
  : process.execPath;
const BASE_URL = 'http://127.0.0.1:8765/index.html';

function verifyBlock1BakhmutSixTurns() {
  const doc = AUTO_BATTLE_DOCTRINES[0]; // Party 1: urban_assault
  const s = createInitialState({
    scenarioId: 'bakhmut',
    aiDifficulty: 'medium',
    weather: 'clear',
    playerFaction: 'blue',
    lang: 'ru',
    rngSeed: 42
  });
  MapEngine.generateMap(s);
  UnitManager.spawnScenarioForces(s, doc.customSelection.map((it) => ({ ...it })), {});
  damageTracker.reset();

  // Verify 50% supply threshold: spending 1 mortar shell (2/3 = 66.7% > 50%) MUST skip Tact 5 in 0s!
  const mor0 = getAliveUnits(s, 'player').find((u) => u.typeId === 'mor');
  const trk0 = getAliveUnits(s, 'player').find((u) => u.typeId === 'supply_truck');
  assert.ok(mor0 && trk0, 'Party 1 must include mortar and supply_truck');
  const savedAmmo = mor0.ammo;
  const savedMax = mor0.maxAmmo;
  mor0.maxAmmo = 3;
  mor0.ammo = 2;
  const planAt66Pct = planSafeAutoSupplyTurn(s, trk0, { rearSupplyAuto: true });
  assert.equal(planAt66Pct.skipZeroSec, true, 'Supply truck must skip Tact 5 in 0s when ammo is 2/3 (>50%)');
  mor0.ammo = 1;
  const planAt33Pct = planSafeAutoSupplyTurn(s, trk0, { rearSupplyAuto: true });
  assert.equal(planAt33Pct.skipZeroSec, false, 'Supply truck must activate when ammo drops to 1/3 (<=50%)');
  mor0.ammo = savedAmmo;
  mor0.maxAmmo = savedMax;

  let fpvMoves = 0;
  let fpvLaunches = 0;
  let fpvAmmoSpent = 0;
  let emptyTact4Moves = 0;
  let minFpvDist = Infinity;
  let minHeavyDist = Infinity;

  for (let turn = 1; turn <= 6 && !s.over; turn++) {
    s.turn = turn;
    s.activeTeam = 'player';
    UnitManager.startTeamTurn(s, 'player');
    resetHommHqTurnSlot(s);
    const ambushIds = new Set();

    for (let tact = 1; tact <= 4 && !s.over; tact++) {
      const heldIds = new Set();
      const movedInTact = new Set();
      const blockedHq = new Set();
      for (let step = 0; step < 28 && !s.over; step++) {
        const dec = evaluateBestAutoMove(s, doc.id, {
          currentTact: tact,
          ambushWaitIds: ambushIds,
          heldUnitIds: heldIds,
          movedUnitIds: movedInTact,
          blockedSupportIds: blockedHq
        });
        if (!dec) break;

        if (tact === 4 && dec.kind !== 'attack') {
          emptyTact4Moves++;
        }

        if (dec.kind === 'hq_support') {
          const r = CombatSystem.executeHqSupport(s, 'player', dec.supportId, dec.toX, dec.toY);
          if (r?.ok) consumeHommHqOrder(s, dec.supportId);
          else blockedHq.add(dec.supportId);
        } else {
          const u = getUnitById(s, dec.unitId);
          if (!u || !u.alive) break;
          if (dec.kind === 'ambush_wait') {
            ambushIds.add(u.uid);
          } else if (dec.kind === 'recon_scan') {
            if (!CombatSystem.executeRecon(s, u, dec.toX, dec.toY)?.ok) heldIds.add(u.uid);
          } else if (dec.kind === 'attack') {
            const ammoBefore = u.ammo ?? 0;
            const defB = getUnitAt(s, dec.toX, dec.toY);
            const r = CombatSystem.resolveAttack(s, u, dec.toX, dec.toY);
            if (!r?.ok) heldIds.add(u.uid);
            else {
              if (u.typeId === 'fpv' || u.typeId === 'fpv_fiber') {
                fpvLaunches++;
                fpvAmmoSpent += Math.max(0, ammoBefore - (u.ammo ?? 0));
              }
              if (defB) {
                damageTracker.recordHit(defB, {
                  fromX: u.x,
                  fromY: u.y,
                  warhead: getUnitType(u.typeId)?.warhead || 'kinetic',
                  damage: r.damage || 25,
                  killed: Boolean(r.killed || !defB.alive),
                  hpAfter: defB.hp,
                  maxHp: defB.maxHp
                });
              }
            }
          } else if (dec.kind.startsWith('engineer_')) {
            if (!UnitManager.executeEngineerAction(s, u, dec.toX, dec.toY, dec.mode || dec.kind)?.ok) heldIds.add(u.uid);
          } else if (dec.kind === 'move') {
            if (!UnitManager.moveUnit(s, u, dec.toX, dec.toY, dec.path || null)?.ok) {
              heldIds.add(u.uid);
            } else {
              movedInTact.add(u.uid);
              if (u.typeId === 'fpv' || u.typeId === 'fpv_fiber') fpvMoves++;
              for (const e of getAliveUnits(s, 'enemy')) {
                const md = Math.abs(u.x - e.x) + Math.abs(u.y - e.y);
                if (u.typeId === 'fpv' || u.typeId === 'fpv_fiber') minFpvDist = Math.min(minFpvDist, md);
                if (u.typeId === 'mor' || u.typeId === 'atg') minHeavyDist = Math.min(minHeavyDist, md);
              }
            }
          } else {
            heldIds.add(u.uid);
          }
        }
        evaluateSectorCollapseVictory(s, damageTracker);
        CombatSystem.checkVictory(s);
      }
    }

    if (!s.over) {
      for (const trk of getAliveUnits(s, 'player').filter((u) => u.typeId === 'supply_truck')) {
        const plan = planSafeAutoSupplyTurn(s, trk);
        if (plan.move) UnitManager.moveUnit(s, trk, plan.move.x, plan.move.y, plan.move.path || null);
        for (const ally of (plan.resupplyTargets || []).slice(0, 2)) applySafeTruckResupply(s, trk, ally);
      }
      s.activeTeam = 'enemy';
      UnitManager.startTeamTurn(s, 'enemy');
      AIController.resetAiQueue(s);
      for (let g = 0; g < 48 && !s.over; g++) {
        const step = AIController.executeNextAiAction(s);
        evaluateSectorCollapseVictory(s, damageTracker);
        CombatSystem.checkVictory(s);
        if (!step || step.done) break;
      }
    }
  }

  assert.ok(fpvMoves > 0, `FPV crews must advance behind infantry in Turns 1–6 (fpvMoves=${fpvMoves})`);
  assert.ok(fpvLaunches > 0 && fpvAmmoSpent > 0, `FPV crews must fire & spend ammo in Turns 1–6 (launches=${fpvLaunches}, ammoSpent=${fpvAmmoSpent})`);
  assert.equal(emptyTact4Moves, 0, 'Empty Tact 4 must never emit non-attack moves/delays');
  assert.ok(minFpvDist >= FPV_OPERATOR_LEASH_MIN_TILES, `FPV leash violated: ${minFpvDist} < ${FPV_OPERATOR_LEASH_MIN_TILES}`);
  assert.ok(minHeavyDist >= HEAVY_OPERATOR_LEASH_MIN_TILES, `Mortar/ATGM leash violated: ${minHeavyDist} < ${HEAVY_OPERATOR_LEASH_MIN_TILES}`);

  return { fpvMoves, fpvLaunches, fpvAmmoSpent, minFpvDist, minHeavyDist };
}

async function main() {
  const t0 = Date.now();
  let browser = null;
  const browserPromise = chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });

  try {
    const gitPromise = execFileAsync('git', ['diff', 'v0.2_pre_bakhmut_live_fix', '--', 'src/core/'], {
      cwd: ROOT_DIR,
      windowsHide: true
    });
    const guardPromise = execFileAsync(NODE_BIN, ['scripts/guard_invariants.mjs'], {
      cwd: ROOT_DIR,
      encoding: 'utf8',
      windowsHide: true
    });
    const pageReadyPromise = (async () => {
      browser = await browserPromise;
      const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
      const pageErrors = [];
      page.on('pageerror', (e) => pageErrors.push(String(e)));
      await page.goto(BASE_URL, { waitUntil: 'domcontentloaded' });
      await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), { timeout: 6000 });
      return { page, pageErrors };
    })();

    // Pure i18n parity & zero raw `(x,y)` / `[x,y]` in alert banners
    const ruKeys = Object.keys(I18N.ru);
    const enKeys = Object.keys(I18N.en);
    assert.equal(ruKeys.length, enKeys.length, `RU/EN mismatch: ${ruKeys.length} vs ${enKeys.length}`);
    assert.equal(ruKeys.filter((k) => !(k in I18N.en)).length, 0, 'Missing EN keys');
    for (const key of ['alert.enemy_hq_arty', 'alert.enemy_hq_missile', 'alert.missile_intercepted', 'summary.enemy_hq_arty', 'summary.enemy_hq_missile', 'summary.missile_intercepted']) {
      assert.ok(!/\{x\}|\{y\}/.test(I18N.ru[key]), `Raw {x}/{y} in RU ${key}: ${I18N.ru[key]}`);
      assert.ok(!/\{x\}|\{y\}/.test(I18N.en[key]), `Raw {x}/{y} in EN ${key}: ${I18N.en[key]}`);
    }
    assert.ok(DEMO_LOOP_SEC >= 46.0, `Expected extended DEMO_LOOP_SEC >= 46.0 (got ${DEMO_LOOP_SEC})`);

    const b1 = verifyBlock1BakhmutSixTurns();

    const [{ stdout: coreDiff }, { stdout: guardOut }, { page, pageErrors }] = await Promise.all([
      gitPromise,
      guardPromise,
      pageReadyPromise
    ]);
    assert.equal(coreDiff.length, 0, 'src/core/ MUST have 0 bytes diff');
    assert.ok(guardOut.includes('shaders3d.js=14/15'), `Expected shaders3d.js=14/15: ${guardOut}`);

    console.log(
      `[1/2] Block 1 & Invariants PASS: FPV launches=${b1.fpvLaunches} (ammoSpent=${b1.fpvAmmoSpent}, moves=${b1.fpvMoves}), leash=${b1.minFpvDist}/${b1.minHeavyDist}, i18n=${ruKeys.length}/${enKeys.length}`
    );

    // ── Live Browser Checks at 1920x1080 ──
    const checks = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const { radioQueue } = await import('/src/view/radioQueue.js');
      const { soundEngine } = await import('/src/view/sound.js');

      // 1) RadioQueue non-interrupting queue test (0 interrupted clips mid-sentence, queues with +0.28s air gap!)
      soundEngine.setAudioMode('all');
      radioQueue.reset();
      let resolveFirst;
      const origPlayUrl = soundEngine.playRadioClipUrl.bind(soundEngine);
      let callOrder = [];
      soundEngine.playRadioClipUrl = (url) => {
        callOrder.push(url);
        if (callOrder.length === 1) {
          return new Promise((r) => { resolveFirst = r; });
        }
        return Promise.resolve();
      };
      radioQueue.play('bakhmut_start', { lang: 'ru' });
      radioQueue.play('tact1_satellite', { lang: 'ru' });
      const activeWhileFirstPlays = radioQueue.activeClipId;
      const pendingLenWhileBusy = radioQueue.pendingQueue.length;
      const interruptedMidSpeech = radioQueue.interruptedCount;
      resolveFirst();
      await new Promise((r) => setTimeout(r, 360));
      const afterGapHistory = radioQueue.playHistory.map((h) => h.clipId);
      const airGapOk =
        radioQueue.playHistory.length === 2 &&
        radioQueue.playHistory[1].startedAtMs - radioQueue.playHistory[0].endedAtMs >= 250;
      soundEngine.playRadioClipUrl = origPlayUrl;
      radioQueue.reset();

      // 2) Auto-Battle topbar fit at 1920px (`scrollWidth <= clientWidth`), hidden manual buttons & hidden `.drill-box`
      loop.startAutoBattleDevMatch('urban_assault', { skipFlyover: true, skipSeamless: true });
      await new Promise((r) => setTimeout(r, 120));
      const cmdBar = document.getElementById('cmd-bar');
      const cmdFits1920 = cmdBar.scrollWidth <= cmdBar.clientWidth + 1;
      const hiddenIds = ['hud-active-units', 'btn-easy-next', 'btn-battle-guide', 'btn-cam-mode-top'];
      const manualBtnsHidden = hiddenIds.every((id) => {
        const el = document.getElementById(id);
        return !el || window.getComputedStyle(el).display === 'none';
      });
      const drillHidden = !document.querySelector('.drill-box') || window.getComputedStyle(document.querySelector('.drill-box')).display === 'none';

      // 3) Alert banner raw coordinate stripping & floating text anti-overlap (`<= 1` tag per tile)
      loop.renderer.showTacticalAlert('ПУСК КР ПРОТИВНИКА по квадрату (10,9)!', 'danger', 2000);
      const cleanedAlert = loop.renderer._tacticalAlert?.text || '';
      const alertHasCoords = /[\(\[]\s*\d+\s*,\s*\d+\s*[\)\]]/.test(cleanedAlert);

      loop.renderer.floatingTexts = [];
      loop.renderer.spawnFloatingText(8, 6, 'ЦЕЛЬ ПОРАЖЕНА', '#fbbf24', 0, 1500);
      loop.renderer.spawnBreachTag(8, 6, 'ГРАД: БОЕУКЛАДКА СОРВАНА', 'kill', 0);
      loop.renderer.spawnBreachTag(8, 6, 'ГРАД: БОЕУКЛАДКА СОРВАНА', 'kill', 0);
      const tagsOnSameTile = loop.renderer.floatingTexts.filter((f) => (f.gx ?? f.x) === 8 && (f.gy ?? f.y) === 6).length;

      // 4) Ambient smoke check: <= 2 subtle ruin wisps at start of Bakhmut (zero black smoke fence!)
      const ambientSmokeCount = (loop.renderer.renderer3d?._fireAnchors || []).filter((f) => f && f.smoke).length;

      // 5) Demo Scene 2: single mortar explosion on target high-rise, ZERO damage to tank behind the building!
      loop.stopAutoBattle();
      loop.startCinemaDemo();
      await new Promise((r) => setTimeout(r, 60));
      const demo = loop._cinemaDemo;
      const s2Tank = loop.state.units.find((u) => u && u.uid === demo.scene2TankId);
      const s2Bldg = demo.targetBldg || demo.scene2TargetPos;
      demo.startMs = performance.now() - 9950;
      loop._tickCinemaDemo();
      await new Promise((r) => setTimeout(r, 2300));
      const s2TankAlive = Boolean(s2Tank && s2Tank.alive && s2Tank.hp > 0);
      const s2BldgType = loop.state.grid?.[s2Bldg.y]?.[s2Bldg.x]?.type || '';
      const s2Explosions = demo._scene2Explosions || 0;
      const s2EwInterf = loop.renderer._computeEwInterference(loop.state);

      loop.stopCinemaDemo();

      return {
        activeWhileFirstPlays,
        pendingLenWhileBusy,
        interruptedMidSpeech,
        afterGapHistory,
        airGapOk,
        cmdScrollW: cmdBar.scrollWidth,
        cmdClientW: cmdBar.clientWidth,
        cmdFits1920,
        manualBtnsHidden,
        drillHidden,
        cleanedAlert,
        alertHasCoords,
        tagsOnSameTile,
        ambientSmokeCount,
        s2TankAlive,
        s2BldgType,
        s2Explosions,
        s2EwInterf
      };
    });

    assert.equal(checks.activeWhileFirstPlays, 'bakhmut_start', 'First clip must finish without being cut');
    assert.equal(checks.pendingLenWhileBusy, 1, 'Priority clip must wait in pendingQueue');
    assert.equal(checks.interruptedMidSpeech, 0, 'RadioQueue must have 0 mid-sentence interruptions');
    assert.deepEqual(checks.afterGapHistory, ['bakhmut_start', 'tact1_satellite'], 'Queued clip must play after first ends');
    assert.equal(checks.airGapOk, true, 'Must preserve >= 0.28s air pause between clips');
    assert.equal(checks.cmdFits1920, true, `#cmd-bar overflowed 1920px: ${checks.cmdScrollW} > ${checks.cmdClientW}`);
    assert.equal(checks.manualBtnsHidden, true, 'Manual buttons must be hidden in Auto-Battle');
    assert.equal(checks.drillHidden, true, '.drill-box must be hidden in Auto-Battle');
    assert.equal(checks.alertHasCoords, false, `Raw coordinates leaked into alert: ${checks.cleanedAlert}`);
    assert.equal(checks.tagsOnSameTile, 1, `Expected <= 1 combat tag per tile, got ${checks.tagsOnSameTile}`);
    assert.ok(checks.ambientSmokeCount <= 2, `Too many ambient smoke anchors on start: ${checks.ambientSmokeCount}`);
    assert.equal(checks.s2TankAlive, true, 'Scene 2 mortar must NOT destroy the tank behind the building');
    assert.equal(checks.s2BldgType, 'ruins', `Scene 2 mortar must collapse target building to ruins (got ${checks.s2BldgType})`);
    assert.equal(checks.s2Explosions, 1, `Scene 2 must trigger strictly 1 explosion (got ${checks.s2Explosions})`);
    assert.equal(checks.s2EwInterf, 0, 'Demo Scenes 1–4 must have 0 EW interference bars');
    assert.equal(pageErrors.length, 0, `Page errors: ${pageErrors.join(' | ')}`);
  } finally {
    const b = browser || (await browserPromise.catch(() => null));
    if (b) await b.close().catch(() => {});
  }

  const elapsedSec = ((Date.now() - t0) / 1000).toFixed(2);
  assert.ok(Number(elapsedSec) <= 15.0, `verify_bakhmut_live_fixes exceeded 15s budget: ${elapsedSec}s`);
  console.log(`[2/2] Live Bakhmut & Demo Fix Gate PASS in ${elapsedSec}s (<= 15s)!`);
}

main().catch((err) => {
  console.error('[verify_bakhmut_live_fixes] FAILED:', err);
  process.exit(1);
});

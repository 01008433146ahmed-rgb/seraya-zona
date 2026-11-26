#!/usr/bin/env node
// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — STEP 6.3 FINAL COMBAT UX POLISH VERIFICATION SUITE
// Strictly ONE Playwright Chromium instance (`d3d11`, `--no-proxy-server`,
// `windowsHide: true`, `await browser.close()` in `finally`).
//
// Verifies:
//   1. Turn-start on Recon Drone (Tact 1, `reconSolidGridTilesDrawn === 0`,
//      `reconBuildingXray === 0`), seamless `[1 -> 3 -> 2 -> 4]` ring,
//      fallback to Tact 3 if Recon Drone is dead, `.hq-ready` active on Turn 1.
//   2. Honest `1 AP` focus retention after a ground squad step (does NOT yank
//      focus away onto another squad!), Round 2 skips 1-AP vehicle trapped under
//      visible enemy direct fire, and `0 AP` selected unit triggers soft pulse
//      on End-Turn / Next-Tact button.
//   3. Occluded squad behind a monolithic 3D building draws projected tile
//      contour (`occludedTileOutlinesDrawn >= 1`) while `buildingXrayCount === 0`.
//   4. Selecting 82mm Mortar (`mor`) gently pulls camera back to `>= 62.0` when
//      closer, yet strictly preserves manual user zoom `88.0 -> 88.0 -> 88.0`.
//   5. Strict tooltip priority & clarity:
//      - Blocked ruins tile NEVER shows both `ЗАНЯТЬ РУИНЫ` and `✕ ПРЕГРАДА`;
//      - Hovering friendly unit shows `Занято союзником (...)` (never `✕ НЕПРОХОДИМО`);
//      - Left HQ panel shows SP per-turn rate (`+0/ход`) & clear low-budget message;
//      - Counter-battery `ЗАСЕЧКА ЗАЛПА` / `MUZZLE FLASH` shows hover subtitle;
//      - Zero `БЛОК ШТАБА` / `ALT+КЛИК` / `ALT+CLICK` in i18n or live tooltips;
//      - Russian `#cmd-bar` `ruMaxRight <= 1235px`, `0 pageerror`.
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const RESEARCH_DIR = path.join(ROOT_DIR, '.research');
fs.mkdirSync(RESEARCH_DIR, { recursive: true });

const URL = 'http://127.0.0.1:8765/';

async function waitFrames(page, n = 4) {
  await page.evaluate(
    (count) =>
      new Promise((resolve) => {
        let left = count;
        const step = () => {
          if (--left <= 0) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    n
  );
}

async function main() {
  const t0 = Date.now();
  let browser = null;

  try {
    browser = await chromium.launch({
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=d3d11',
        '--ignore-gpu-blocklist',
        '--no-proxy-server'
      ],
      windowsHide: true
    });

    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    const pageErrors = [];
    page.on('pageerror', (err) => pageErrors.push(String(err)));

    const resp = await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 20000 });
    assert.equal(resp?.status(), 200, 'Expected HTTP 200 on 127.0.0.1:8765');
    const cc = String(resp?.headers()?.['cache-control'] || '').toLowerCase();
    assert.ok(cc.includes('no-store'), `Expected Cache-Control: no-store, got "${cc}"`);
    await page.waitForSelector('#menu-left-rail', { state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 12000 });
    await waitFrames(page, 6);

    // Launch Bakhmut (Parity) directly
    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'parity',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
    });
    await waitFrames(page, 8);

    // 1. Node 1A: Turn 1 opens on Recon Drone (Tact 1), 0 xray, 0 solid grid, [1->3->2->4] ring, .hq-ready active,
    //    Step 7.1: dimmed inactive allied badges (~0.48), hover restores 1.0, bottom-center action prompt, Turn-1 recon waypoint,
    //    legacy #turn-sequence-bar hidden, HQ Satellite zero solid cyan fill, recorder brand СЕРАЯ ЗОНА 2026!
    const node1A = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const sel = s.units.find((u) => u.uid === s.selectedUnitId);
      const dbg = { ...(window.__gzDebugOverlay || {}) };
      const satBtn = document.getElementById('hq-btn-hq_satellite');
      const cmdBar = document.getElementById('cmd-bar');
      const cmdChildren = Array.from(cmdBar.querySelectorAll('button, select, span.tag')).filter((el) => {
        const st = getComputedStyle(el);
        const rc = el.getBoundingClientRect();
        return st.display !== 'none' && st.visibility !== 'hidden' && !el.classList.contains('hidden') && rc.width > 0 && rc.height > 0;
      });
      const ruMaxRight = Math.max(0, ...cmdChildren.map((el) => Math.ceil(el.getBoundingClientRect().right)));
      const scanFrom1 = loop._getConveyorTactScanOrder(1);

      const promptRu = document.getElementById('cbar-action-prompt')?.textContent?.trim() || '';
      const seqBar = document.getElementById('turn-sequence-bar');
      const seqBarHidden = !seqBar || getComputedStyle(seqBar).display === 'none';

      // Hover an inactive allied unit -> restores badge alpha to 1.0
      const otherAlly = s.units.find((u) => u.alive && u.team === 'player' && u.uid !== sel?.uid && u.typeId !== 'hq_bunker');
      let hoveredAllyRestored = false;
      if (otherAlly) {
        s.hoverTile = { x: otherAlly.x, y: otherAlly.y };
        loop._updateHoverContext();
        await wait4();
        hoveredAllyRestored = Boolean(window.__gzDebugOverlay?.hoveredAllyRestored);
        s.hoverTile = null;
        loop._updateHoverContext();
        await wait4();
      }

      // Check HQ Satellite hover: zero solid cyan fill tiles!
      loop.toggleHqMode('hq_satellite');
      s.hoverTile = { x: Math.min(s.width - 2, (sel?.x ?? 4) + 3), y: Math.max(1, (sel?.y ?? 6) - 2) };
      loop._updateHoverContext();
      await wait4();
      const hqSatSolidFillTiles = window.__gzDebugOverlay?.hqSatSolidFillTiles ?? -1;
      loop.toggleHqMode('hq_satellite'); // disarm
      s.hoverTile = null;
      loop._updateHoverContext();
      await wait4();

      // Check Recorder overlay brand (RU & EN) & removal of legacy cyan unit card
      let recMetaRu = null;
      let recMetaEn = null;
      if (loop._compositeRecorder) {
        loop._compositeRecorder.renderCompositeFrame(loop._getRecorderContext?.() || {
          state: s,
          uiState: loop.uiState,
          renderer: loop.renderer,
          canvas3d: document.getElementById('game-canvas-3d'),
          canvas2d: document.getElementById('game-canvas')
        }, true);
        recMetaRu = { ...(loop._compositeRecorder._lastOverlayMeta || {}) };
        loop.toggleLanguage();
        await wait4();
        const promptEn = document.getElementById('cbar-action-prompt')?.textContent?.trim() || '';
        loop._compositeRecorder.renderCompositeFrame(loop._getRecorderContext?.() || {
          state: s,
          uiState: loop.uiState,
          renderer: loop.renderer,
          canvas3d: document.getElementById('game-canvas-3d'),
          canvas2d: document.getElementById('game-canvas')
        }, true);
        recMetaEn = { ...(loop._compositeRecorder._lastOverlayMeta || {}), promptEn };
        loop.toggleLanguage();
        await wait4();
      }

      // Test fallback when Recon Drone is dead -> starts immediately on Tact 3
      const rec = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'rec');
      const savedAlive = rec?.alive;
      if (rec) rec.alive = false;
      const fallbackLead = loop._selectTurnStartSquad(s);
      const fallbackTact = loop._tactState?.currentTact;
      if (rec) rec.alive = savedAlive;
      // Restore Turn 1 start on rec
      loop._selectTurnStartSquad(s);

      return {
        turnStartTypeId: sel?.typeId || null,
        startTact: loop._tactState?.currentTact,
        reconBuildingXray: dbg.buildingXrayCount ?? 0,
        reconSolidGridTilesDrawn: dbg.reconSolidGridTilesDrawn ?? 0,
        dimmedAllyBadges: dbg.dimmedAllyBadges ?? 0,
        dimmedAllyAlpha: dbg.dimmedAllyAlpha ?? 1.0,
        hoveredAllyRestored,
        reconTargetMarker: dbg.reconTargetMarker || null,
        promptRu,
        promptEn: recMetaEn?.promptEn || '',
        seqBarHidden,
        hqSatSolidFillTiles,
        recMetaRu,
        recMetaEn,
        hqReadyOnTurn1: Boolean(satBtn?.classList.contains('hq-ready') && !satBtn.disabled),
        scanFrom1,
        fallbackTact,
        fallbackTypeId: fallbackLead?.typeId || null,
        ruMaxRight
      };
    });
    console.log('[step6.3] 1A. Recon Turn-Start, UX Clarity & Recorder:', JSON.stringify(node1A));
    assert.equal(node1A.turnStartTypeId, 'rec', `Expected turnStartTypeId==="rec", got ${node1A.turnStartTypeId}`);
    assert.equal(node1A.startTact, 1, `Expected startTact===1, got ${node1A.startTact}`);
    assert.equal(node1A.reconBuildingXray, 0, `Expected reconBuildingXray===0, got ${node1A.reconBuildingXray}`);
    assert.equal(node1A.reconSolidGridTilesDrawn, 0, `Expected reconSolidGridTilesDrawn===0, got ${node1A.reconSolidGridTilesDrawn}`);
    assert.ok(node1A.dimmedAllyBadges >= 1, `Expected inactive allied badges dimmed (>=1), got ${node1A.dimmedAllyBadges}`);
    assert.ok(node1A.dimmedAllyAlpha <= 0.50, `Expected dimmedAllyAlpha <= 0.50, got ${node1A.dimmedAllyAlpha}`);
    assert.equal(node1A.hoveredAllyRestored, true, 'Hovering dimmed allied badge must restore full opacity');
    assert.equal(node1A.reconTargetMarker?.visible, true, `Expected Turn-1 recon waypoint marker on fog edge, got ${JSON.stringify(node1A.reconTargetMarker)}`);
    assert.ok(node1A.promptRu.includes('РАЗВЕДКА:'), `Expected RU Turn-1 recon action prompt, got "${node1A.promptRu}"`);
    assert.ok(node1A.promptEn.includes('RECON:'), `Expected EN Turn-1 recon action prompt, got "${node1A.promptEn}"`);
    assert.equal(node1A.seqBarHidden, true, 'Legacy #turn-sequence-bar must be strictly hidden');
    assert.equal(node1A.hqSatSolidFillTiles, 0, `HQ Satellite must have 0 solid cyan fill tiles, got ${node1A.hqSatSolidFillTiles}`);
    assert.equal(node1A.recMetaRu?.brandName, 'СЕРАЯ ЗОНА 2026', `Expected RU recorder brand СЕРАЯ ЗОНА 2026, got ${JSON.stringify(node1A.recMetaRu)}`);
    assert.equal(node1A.recMetaEn?.brandName, 'GREY ZONE 2026', `Expected EN recorder brand GREY ZONE 2026, got ${JSON.stringify(node1A.recMetaEn)}`);
    assert.equal(node1A.recMetaRu?.hasLegacyUnitCard, false, 'Recorder must NOT draw legacy cyan bottom-left unit card');
    assert.deepEqual(node1A.scanFrom1, [3, 2, 4], `Expected scan order [3,2,4] from Tact 1, got ${JSON.stringify(node1A.scanFrom1)}`);
    assert.equal(node1A.fallbackTact, 3, `Expected fallback to Tact 3 when recon dead, got Tact ${node1A.fallbackTact}`);
    assert.equal(node1A.hqReadyOnTurn1, true, 'Expected .hq-ready active on Turn 1');
    assert.ok(node1A.ruMaxRight <= 1235, `Expected RU #cmd-bar maxRight <= 1235, got ${node1A.ruMaxRight}`);

    // 2. Node 1B: Honest 1-AP focus hold after ground move + Round 2 skips trapped 1-AP vehicle + 0-AP end-turn pulse
    const node1B = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const { evaluateUnitAutoSwitchEligibility, isVehicle1ApTrappedUnderFire, isCleanupReady } = await import('/src/ui/tacticalDirector.js');
      const { MapEngine } = await import('/src/core/map.js');

      loop._tactState.mode = 'flexible';
      loop.uiState.conveyorMode = 'flexible';
      const ass = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      if (!ass) throw new Error('Missing assault/infantry unit');
      loop.selectUnitById(ass.uid, { noCamera: true });
      // Simulate step leaving exactly 1 AP with reachable tiles still available
      const savedAp = ass.ap;
      ass.ap = 1;
      ass.moved = true;
      ass.acted = false;
      ass.attacked = false;
      loop._recomputeHighlights();
      const movesAt1Ap = MapEngine.getReachableTiles(s, ass) || [];
      const eligAfterMove = evaluateUnitAutoSwitchEligibility(s, ass, {
        ...loop.uiState,
        heldUnitIds: loop._heldUnitIdsThisTurn,
        tactState: loop._tactState,
        afterMove: true
      });
      loop._scheduleAutoNextSquad(ass.uid, 280, { afterMove: true });
      await new Promise((r) => setTimeout(r, 420));
      const stillSelectedAfterTimer = s.selectedUnitId === ass.uid;

      // Check 0 AP pulse on Next-Tact / End-Turn button
      ass.ap = 0;
      loop.ui.updateHud(s, loop.uiState);
      const nextTactBtn = document.getElementById('initiative-next-tact-btn');
      const pulseInConveyor = Boolean(nextTactBtn?.classList.contains('end-turn-ready-pulse'));

      loop._tactState.mode = 'free';
      loop.uiState.conveyorMode = 'free';
      loop.ui.updateHud(s, loop.uiState);
      const endBtn = document.getElementById('btn-end-turn');
      const pulseInFree = Boolean(endBtn?.classList.contains('end-turn-ready-pulse'));
      ass.ap = savedAp;

      // Check trapped 1-AP vehicle skipped in Round 2 when all its 1-AP steps are under visible enemy direct fire
      const veh = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'tnk' || u.typeId === 'apc'));
      const enemyTank = s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'inf'));
      let vehTrappedCheck = null;
      if (veh && enemyTank) {
        const origV = { x: veh.x, y: veh.y, ap: veh.ap, acted: veh.acted, smokeCharges: veh.smokeCharges };
        const origE = { x: enemyTank.x, y: enemyTank.y, spotted: enemyTank.spotted, ammo: enemyTank.ammo };
        // Place vehicle in open road with visible enemy 2 tiles away having clear LOS to every adjacent tile
        const vx = Math.max(2, Math.min(s.width - 4, veh.x));
        const vy = Math.max(2, Math.min(s.height - 4, veh.y));
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const gx = vx + dx, gy = vy + dy;
            if (gx >= 0 && gy >= 0 && gx < s.width && gy < s.height) {
              if (!s.units.some((u) => u.alive && u.uid !== veh.uid && u.uid !== enemyTank.uid && u.x === gx && u.y === gy)) {
                s.grid[gy][gx].type = 'road';
                s.fog.player[gy][gx] = 0;
              }
            }
          }
        }
        veh.x = vx; veh.y = vy; veh.ap = 1; veh.acted = true; veh.attacked = true; veh.smokeCharges = 0;
        enemyTank.x = vx + 2; enemyTank.y = vy; enemyTank.spotted = true; enemyTank.ammo = 5;
        vehTrappedCheck = {
          trapped: isVehicle1ApTrappedUnderFire(s, veh),
          cleanupReady: isCleanupReady(veh, s, { ...loop.uiState, tactState: loop._tactState })
        };
        Object.assign(veh, origV);
        Object.assign(enemyTank, origE);
      }

      // Step 7.1: Round 2 skips Recon Drone (`rec`) with 1 AP remaining after recon/flight this turn!
      const rec = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'rec');
      let recon1ApCleanupReady = null;
      if (rec) {
        const origR = { ap: rec.ap, moved: rec.moved, acted: rec.acted };
        rec.ap = 1;
        rec.moved = true;
        rec.acted = false;
        recon1ApCleanupReady = isCleanupReady(rec, s, { ...loop.uiState, tactState: loop._tactState });
        Object.assign(rec, origR);
      }

      loop._tactState.mode = 'strict';
      loop.uiState.conveyorMode = 'strict';
      return {
        movesAt1Ap: movesAt1Ap.length,
        canAutoSwitchAt1Ap: eligAfterMove.canAutoSwitch,
        keepHonest1ApFocus: eligAfterMove.keepHonest1ApFocus,
        stillSelectedAfterTimer,
        pulseInConveyor,
        pulseInFree,
        vehTrappedCheck,
        recon1ApCleanupReady
      };
    });
    console.log('[step6.3] 1B. Honest 1-AP Focus, Trapped Vehicle, 1-AP Recon Skip & 0-AP Pulse:', JSON.stringify(node1B));
    assert.ok(node1B.movesAt1Ap >= 1, `Expected >= 1 reachable move at 1 AP, got ${node1B.movesAt1Ap}`);
    assert.equal(node1B.canAutoSwitchAt1Ap, false, 'Must NOT auto-switch away from ground squad with 1 AP left');
    assert.equal(node1B.keepHonest1ApFocus, true, 'Expected keepHonest1ApFocus === true');
    assert.equal(node1B.stillSelectedAfterTimer, true, 'Focus must stay on ground squad after 420ms timer when 1 AP remains');
    assert.equal(node1B.pulseInConveyor, true, 'Next-Tact button must pulse when selected unit has 0 AP');
    assert.equal(node1B.pulseInFree, true, 'End-Turn button must pulse when selected unit has 0 AP');
    assert.ok(node1B.vehTrappedCheck, 'Expected trapped vehicle check');
    assert.equal(node1B.vehTrappedCheck.trapped, true, 'Expected 1-AP vehicle under direct fire to be detected as trapped');
    assert.equal(node1B.vehTrappedCheck.cleanupReady, false, 'Trapped 1-AP vehicle must be skipped in Round 2 Cleanup');
    assert.equal(node1B.recon1ApCleanupReady, false, 'Recon Drone with 1 AP left after flying must be auto-skipped in Round 2');

    // 3. Node 2A: Step 7.1 Local Front-Wall Cut in `roofCutMode === 'auto'` for active ground squad behind building,
    //    plus clean projected tile outline in `roofCutMode === 'full'` when building stays monolithic!
    const node2A = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const cam = r3d.camera;
      const wait6 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))))));

      // Find a tall monolithic building and place an alive infantry unit directly behind it (away from camera eye)
      const bldgs = r3d._buildings || [];
      let bestB = null;
      for (const b of bldgs) {
        if (b && (b.fullHeight || 0) >= 2.2) {
          const behindY = b.gy - 1;
          const behindX = b.gx;
          if (behindY >= 1 && behindY < s.height - 1) {
            const tl = s.grid[behindY]?.[behindX];
            if (tl && tl.type !== 'building' && tl.type !== 'urban_block' && tl.type !== 'water') {
              bestB = { b, ux: behindX, uy: behindY };
              break;
            }
          }
        }
      }
      if (!bestB && bldgs.length > 0) {
        const b = bldgs[0];
        const uy = Math.max(0, b.gy - 1);
        s.grid[uy][b.gx].type = 'road';
        bestB = { b, ux: b.gx, uy };
      }

      const inf = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
      const savedPos = { x: inf.x, y: inf.y };
      const savedCutMode = loop.uiState.buildingCutawayMode || 'auto';

      // Position camera on the south side (+Z) looking north (-Z) through the building toward (ux, uy)
      inf.x = bestB.ux;
      inf.y = bestB.uy;
      cam.setUserCameraDistance(28.0);
      cam.goalYaw = 0;
      cam.goalPitch = 0.52;
      cam.centerOnTile(bestB.b.gx, bestB.b.gy, 0, true);
      cam.snapToGoal(r3d.viewW || 866, r3d.viewH || 676);

      // Part 1: roofCutMode === 'auto' -> local building in front of selected ground squad cuts down cleanly!
      loop.uiState.buildingCutawayMode = 'auto';
      loop.uiState.roofCutMode = 'auto';
      loop._tactState.mode = 'flexible';
      loop.selectUnitById(inf.uid, { noCamera: true });
      await wait6();
      const dbgAuto = { ...(window.__gzDebugOverlay || {}) };
      const totalBuildings = bldgs.length;
      const frontBldgCutInAuto = Boolean(bestB.b.wantCut && bestB.b.currentCut > 0.05);

      // Part 2: roofCutMode === 'full' -> building stays monolithic (buildingXrayCount===0) & projected roof outline draws!
      loop.uiState.buildingCutawayMode = 'full';
      loop.uiState.roofCutMode = 'full';
      for (const b of bldgs) { b.wantCut = false; b.currentCut = 0; b.currentHeight = b.fullHeight; }
      await wait6();
      const dbgFull = { ...(window.__gzDebugOverlay || {}) };
      const occludedByHelper = r3d.isUnitOccludedByBuilding(s, inf.x, inf.y);

      loop.uiState.buildingCutawayMode = savedCutMode;
      loop.uiState.roofCutMode = savedCutMode;
      inf.x = savedPos.x;
      inf.y = savedPos.y;
      return {
        bldg: { gx: bestB.b.gx, gy: bestB.b.gy, fullHeight: bestB.b.fullHeight },
        unitPos: { x: bestB.ux, y: bestB.uy },
        totalBuildings,
        localWallCutCountAuto: dbgAuto.localWallCutCount ?? 0,
        frontBldgCutInAuto,
        occludedByHelper,
        buildingXrayCountFull: dbgFull.buildingXrayCount ?? -1,
        occludedTileOutlinesDrawn: dbgFull.occludedTileOutlinesDrawn ?? 0,
        occludedHasSelected: Array.isArray(dbgFull.occludedUnitIds) && dbgFull.occludedUnitIds.includes(inf.uid)
      };
    });
    console.log('[step6.3] 2A. Local Front-Wall Cut (Auto) & Occluded Outline (Full):', JSON.stringify(node2A));
    assert.ok(node2A.localWallCutCountAuto >= 1 && node2A.localWallCutCountAuto < node2A.totalBuildings, `Expected local wall cut (1..${node2A.totalBuildings - 1}) in auto mode, got ${node2A.localWallCutCountAuto}`);
    assert.equal(node2A.frontBldgCutInAuto, true, 'Foreground building directly in front of selected ground squad must locally cut down in auto mode');
    assert.equal(node2A.buildingXrayCountFull, 0, `Expected buildingXrayCount===0 in full mode, got ${node2A.buildingXrayCountFull}`);
    assert.equal(node2A.occludedByHelper, true, 'Expected ray-AABB occlusion to detect building in front of unit in full mode');
    assert.ok(node2A.occludedTileOutlinesDrawn >= 1, `Expected occludedTileOutlinesDrawn >= 1 in full mode, got ${node2A.occludedTileOutlinesDrawn}`);
    assert.equal(node2A.occludedHasSelected, true, 'Selected occluded unit must draw projected roof outline in full mode');

    // 4. Node 2B: Step 7.1 Mortar overview zoom 46.0 when closer, and strict preservation of 88.0 user zoom!
    const node2B = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const cam = r3d.camera;
      const vw = r3d.viewW || 866;
      const vh = r3d.viewH || 676;
      const mor = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      const ass = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));

      // Case 1: User closer (30.0) -> selecting Mortar pulls goalDistance out to 46.0 (never flying into void!)
      cam.setUserCameraDistance(30.0);
      cam.snapToGoal(vw, vh);
      loop._tactState.mode = 'flexible';
      loop.selectUnitById(mor.uid);
      const distOnMortarFrom30 = Number(cam.goalDistance.toFixed(2));

      // Case 2: User manually zoomed out to 88.0 -> selecting Mortar & cycling keeps 88.0 -> 88.0 -> 88.0!
      cam.setUserCameraDistance(88.0);
      cam.snapToGoal(vw, vh);
      loop.selectUnitById(ass.uid);
      const distOnAssFrom88 = Number(cam.goalDistance.toFixed(2));
      loop.selectUnitById(mor.uid);
      const distOnMortarFrom88 = Number(cam.goalDistance.toFixed(2));
      loop.cycleActiveUnit();
      const distAfterTabFrom88 = Number(cam.goalDistance.toFixed(2));

      return {
        distOnMortarFrom30,
        distOnAssFrom88,
        distOnMortarFrom88,
        distAfterTabFrom88
      };
    });
    console.log('[step6.3] 2B. Mortar Overview Zoom (46.0) & User Zoom Preservation:', JSON.stringify(node2B));
    assert.ok(node2B.distOnMortarFrom30 >= 45.9 && node2B.distOnMortarFrom30 <= 46.5, `Expected mortar zoom ~46.0 when starting at 30.0, got ${node2B.distOnMortarFrom30}`);
    assert.ok(Math.abs(node2B.distOnAssFrom88 - 88.0) <= 0.1, `Expected 88.0 preserved on ass, got ${node2B.distOnAssFrom88}`);
    assert.ok(Math.abs(node2B.distOnMortarFrom88 - 88.0) <= 0.1, `Expected 88.0 preserved on mortar, got ${node2B.distOnMortarFrom88}`);
    assert.ok(Math.abs(node2B.distAfterTabFrom88 - 88.0) <= 0.1, `Expected 88.0 preserved after Tab, got ${node2B.distAfterTabFrom88}`);

    // 5. Node 3: Tooltip priority (blocked ruins vs cover, ally occupied, out-of-range), CB signature hover, HQ SP without (+0/ход) & positive rate, zero Блок штаба/Alt-клик
    const node3 = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const cam = r3d.camera;
      const { I18N } = await import('/src/i18n.js');
      const { getHommHqState } = await import('/src/ui/hommLoopHud.js');
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));

      // Fresh clean view
      cam.setUserCameraDistance(30.0);
      cam.snapToGoal(r3d.viewW || 866, r3d.viewH || 676);
      loop._tactState.mode = 'free';
      loop.uiState.conveyorMode = 'free';

      const ass = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      const truck = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');
      ass.ap = 4;
      loop.selectUnitById(ass.uid, { noCamera: true });

      // 3a. Blocked diagonal ruins tile (corner blocked by two buildings) -> NEVER show both ЗАНЯТЬ РУИНЫ and ✕ ПРЕГРАДА!
      const bx = Math.max(2, Math.min(s.width - 3, ass.x));
      const by = Math.max(2, Math.min(s.height - 3, ass.y));
      ass.x = bx; ass.y = by;
      // Place diagonal ruins at (bx+1, by-1) blocked by building corners at (bx+1, by) and (bx, by-1)
      s.grid[by][bx + 1].type = 'urban_block';
      s.grid[by - 1][bx].type = 'urban_block';
      s.grid[by - 1][bx + 1].type = 'ruins';
      s.fog.player[by - 1][bx + 1] = 0;
      loop._recomputeHighlights();
      cam.centerOnTile(bx, by, 0, true);
      cam.snapToGoal(r3d.viewW || 866, r3d.viewH || 676);
      s.hoverTile = { x: bx + 1, y: by - 1 };
      loop._updateHoverContext();
      await wait4();
      const blockedRuinsSnap = { ...(loop.renderer?._lastTelemetrySnapshot || {}) };

      // 3b. Hovering friendly supply truck -> "Занято союзником (...)", NEVER "✕ НЕПРОХОДИМО"!
      let allyHoverSnap = null;
      if (truck) {
        truck.x = bx - 1;
        truck.y = by;
        s.grid[by][bx - 1].type = 'road';
        s.fog.player[by][bx - 1] = 0;
        loop._recomputeHighlights();
        s.hoverTile = { x: truck.x, y: truck.y };
        loop._updateHoverContext();
        await wait4();
        allyHoverSnap = { ...(loop.renderer?._lastTelemetrySnapshot || {}) };
      }

      // 3c. Counter-battery signature hover subtitle (RU & EN)
      const cbCoord = { x: bx, y: Math.max(1, by - 2) };
      s.cbSignatures = [{ x: cbCoord.x, y: cbCoord.y, team: 'enemy', expiresTurn: s.turn + 1 }];
      s.hoverTile = cbCoord;
      loop._updateHoverContext();
      await wait4();
      const cbRu = loop.renderer?._lastTelemetrySnapshot?.cbHoverTooltip || '';
      loop.toggleLanguage();
      await wait4();
      const cbEn = loop.renderer?._lastTelemetrySnapshot?.cbHoverTooltip || '';
      loop.toggleLanguage();
      await wait4();

      // 3d. Step 7.1 HQ Supply Points: NO (+0/ход) when perTurn===0, shows (+10/ход) when perTurn > 0, + low-budget text
      const hommHq = getHommHqState(s);
      const savedSp = hommHq.supplyPoints;
      const savedPerTurn = s.hqSupplyPerTurn;
      const savedArtCd = s.hqSupport.player.hq_artillery.cooldownLeft;
      hommHq.supplyPoints = 25;
      s.hqSupplyPerTurn = 0;
      s.hqSupport.player.hq_artillery.cooldownLeft = 0;
      loop.ui.updateHud(s, loop.uiState);
      const hqBudgetRuZero = document.getElementById('hq-budget-val')?.textContent?.trim() || '';
      const hqLowArtRu = document.getElementById('hq-btn-hq_artillery')?.querySelector('.hq-btn-sub')?.textContent?.trim() || '';
      s.hqSupplyPerTurn = 10;
      loop.ui.updateHud(s, loop.uiState);
      const hqBudgetRuPos = document.getElementById('hq-budget-val')?.textContent?.trim() || '';

      loop.toggleLanguage();
      s.hqSupplyPerTurn = 0;
      loop.ui.updateHud(s, loop.uiState);
      const hqBudgetEnZero = document.getElementById('hq-budget-val')?.textContent?.trim() || '';
      const hqLowArtEn = document.getElementById('hq-btn-hq_artillery')?.querySelector('.hq-btn-sub')?.textContent?.trim() || '';
      s.hqSupplyPerTurn = 10;
      loop.ui.updateHud(s, loop.uiState);
      const hqBudgetEnPos = document.getElementById('hq-budget-val')?.textContent?.trim() || '';

      loop.toggleLanguage();
      hommHq.supplyPoints = savedSp;
      s.hqSupplyPerTurn = savedPerTurn;
      s.hqSupport.player.hq_artillery.cooldownLeft = savedArtCd;
      loop.ui.updateHud(s, loop.uiState);

      // 3e. Verify ZERO "Блок штаба" or "Alt+Клик"/"Alt+Click" in i18n dictionary
      const badI18nHits = [];
      for (const langKey of ['ru', 'en']) {
        for (const [k, v] of Object.entries(I18N[langKey] || {})) {
          if (/блок штаба|alt[\+\-]клик|alt[\+\-]click/i.test(String(v))) {
            badI18nHits.push(`${langKey}.${k}=${v}`);
          }
        }
      }

      return {
        blockedRuinsCover: blockedRuinsSnap.coverTooltipText || '',
        blockedRuinsBlk: blockedRuinsSnap.blockedTileTooltip || '',
        allyOccupiedTip: allyHoverSnap?.allyOccupiedTooltip || '',
        allyBlockedTip: allyHoverSnap?.blockedTileTooltip || '',
        cbRu,
        cbEn,
        hqBudgetRuZero,
        hqBudgetRuPos,
        hqLowArtRu,
        hqBudgetEnZero,
        hqBudgetEnPos,
        hqLowArtEn,
        badI18nHits
      };
    });
    console.log('[step6.3] 3. Tooltips, CB Hover, HQ Economy & Copy Cleanup:', JSON.stringify(node3));

    assert.equal(node3.blockedRuinsCover, '', `Blocked ruins must NOT show cover tooltip, got "${node3.blockedRuinsCover}"`);
    assert.ok(/ПРЕГРАДА/i.test(node3.blockedRuinsBlk), `Expected blocked reason with ПРЕГРАДА on blocked ruins, got "${node3.blockedRuinsBlk}"`);
    assert.ok(/Занято союзником/i.test(node3.allyOccupiedTip), `Expected "Занято союзником" on ally unit, got "${node3.allyOccupiedTip}"`);
    assert.equal(node3.allyBlockedTip, '', `Friendly unit must NEVER show red blocked tooltip, got "${node3.allyBlockedTip}"`);
    assert.ok(node3.cbRu.includes('ЗАСЕЧКА ЗАЛПА') && node3.cbRu.includes('Отсюда стрелял враг из тумана'), `Unexpected RU CB hover: "${node3.cbRu}"`);
    assert.ok(node3.cbEn.includes('MUZZLE FLASH') && node3.cbEn.includes('Enemy fired from fog'), `Unexpected EN CB hover: "${node3.cbEn}"`);
    assert.ok(!node3.hqBudgetRuZero.includes('+0') && /^\d+\/\d+\s+ОЧ$/.test(node3.hqBudgetRuZero), `Expected clean RU HQ budget without (+0/ход), got "${node3.hqBudgetRuZero}"`);
    assert.ok(/\(\+10\/ход\)/.test(node3.hqBudgetRuPos), `Expected (+10/ход) when perTurn===10, got "${node3.hqBudgetRuPos}"`);
    assert.ok(/Не хватает ОЧ \(нужно 45, есть 25\)/.test(node3.hqLowArtRu), `Expected clear RU low-SP text, got "${node3.hqLowArtRu}"`);
    assert.ok(!node3.hqBudgetEnZero.includes('+0') && /^\d+\/\d+\s+SP$/.test(node3.hqBudgetEnZero), `Expected clean EN HQ budget without (+0/turn), got "${node3.hqBudgetEnZero}"`);
    assert.ok(/\(\+10\/turn\)/.test(node3.hqBudgetEnPos), `Expected (+10/turn) when perTurn===10, got "${node3.hqBudgetEnPos}"`);
    assert.ok(/Not enough SP \(need 45, have 25\)/.test(node3.hqLowArtEn), `Expected clear EN low-SP text, got "${node3.hqLowArtEn}"`);
    assert.equal(node3.badI18nHits.length, 0, `Found leftover Блок штаба / Alt-click strings: ${JSON.stringify(node3.badI18nHits)}`);

    await page.screenshot({ path: path.join(RESEARCH_DIR, 'step6_3_combat_ux_ru.png') });
    assert.equal(pageErrors.length, 0, `Page errors detected: ${JSON.stringify(pageErrors)}`);
    console.log(`ALL STEP 6.3 CHECKS PASSED in ${((Date.now() - t0) / 1000).toFixed(2)}s (0 pageerror)`);
  } finally {
    if (browser) await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

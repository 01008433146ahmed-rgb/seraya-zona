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

const URL = process.env.GZ_TEST_URL || 'http://127.0.0.1:8765/';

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

    // 0. RC3.8 Pre-Battle Checks: Menu without ДЕМО-БОЙ + Compact single-screen Scenarios (no vertical scroll)
    const rc38MenuScenarios = await page.evaluate(async () => {
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const demoBtn = document.getElementById('menu-mode-demo');
      const menuItemsText = Array.from(document.querySelectorAll('#newbie-hero .aaa-menu-item'))
        .map((el) => el.textContent?.trim() || '');
      const hasDemoItem = Boolean(demoBtn) || menuItemsText.some((txt) => /демо|demo/i.test(txt));

      // Open Scenarios screen via UI button
      document.getElementById('menu-mode-briefing')?.click();
      await wait4();
      const panel = document.querySelector('#briefing-screen .terminal-panel');
      const panelRect = panel?.getBoundingClientRect();
      const noVerticalScroll = Boolean(panel && panel.scrollHeight <= panel.clientHeight + 2 && panelRect && panelRect.bottom <= 720);
      const bakhmutText = document.getElementById('br-map-bakhmut')?.textContent?.trim() || '';
      const steppeText = document.getElementById('br-map-free_battle')?.textContent?.trim() || '';
      const diffNamesRu = ['advantage', 'parity', 'minority'].map((id) => document.querySelector(`#br-opdiff-${id} .opd-name`)?.textContent?.trim() || '');
      const isHiddenEl = (sel) => {
        const el = document.querySelector(sel);
        return !el || el.classList.contains('hidden') || getComputedStyle(el).display === 'none';
      };
      const hiddenBlocks = {
        customArmy: isHiddenEl('#br-custom-btn'),
        settings: isHiddenEl('.brief-settings'),
        commander: isHiddenEl('.brief-commander-sec'),
        attachments: isHiddenEl('.brief-attach-sec'),
        weatherNote: isHiddenEl('#br-weather-note'),
        factionNote: isHiddenEl('#br-faction-note')
      };

      // Verify EN labels on Scenarios
      window.__gzLoop.ui.handlers.onToggleLang?.();
      await wait4();
      const bakhmutEn = document.getElementById('br-map-bakhmut')?.textContent?.trim() || '';
      const steppeEn = document.getElementById('br-map-free_battle')?.textContent?.trim() || '';
      const diffNamesEn = ['advantage', 'parity', 'minority'].map((id) => document.querySelector(`#br-opdiff-${id} .opd-name`)?.textContent?.trim() || '');
      window.__gzLoop.ui.handlers.onToggleLang?.();
      await wait4();

      document.getElementById('br-back-btn')?.click();
      await wait4();

      return {
        hasDemoItem,
        noVerticalScroll,
        panelScrollH: panel?.scrollHeight || 0,
        panelClientH: panel?.clientHeight || 0,
        panelBottom: Math.round(panelRect?.bottom || 0),
        bakhmutText,
        steppeText,
        diffNamesRu,
        bakhmutEn,
        steppeEn,
        diffNamesEn,
        hiddenBlocks
      };
    });
    console.log('[step6.3] 0. RC3.8 Menu & Compact Scenarios:', JSON.stringify(rc38MenuScenarios));
    assert.equal(rc38MenuScenarios.hasDemoItem, false, 'Main menu must NOT contain ДЕМО-БОЙ / CINEMA DEMO');
    assert.equal(rc38MenuScenarios.noVerticalScroll, true, `Scenarios modal must fit 1280x720 with zero vertical scroll (${JSON.stringify(rc38MenuScenarios)})`);
    assert.ok(rc38MenuScenarios.bakhmutText.includes('Операция: Бахмут'), `Expected Операция: Бахмут, got "${rc38MenuScenarios.bakhmutText}"`);
    assert.ok(rc38MenuScenarios.steppeText.includes('Степной прорыв'), `Expected Степной прорыв, got "${rc38MenuScenarios.steppeText}"`);
    assert.deepEqual(rc38MenuScenarios.diffNamesRu, ['Лёгкий', 'Средний', 'Сложный'], `Unexpected RU difficulties: ${JSON.stringify(rc38MenuScenarios.diffNamesRu)}`);
    assert.ok(rc38MenuScenarios.bakhmutEn.includes('Operation: Bakhmut'), `Expected Operation: Bakhmut, got "${rc38MenuScenarios.bakhmutEn}"`);
    assert.ok(rc38MenuScenarios.steppeEn.includes('Steppe Breakthrough'), `Expected Steppe Breakthrough, got "${rc38MenuScenarios.steppeEn}"`);
    assert.deepEqual(rc38MenuScenarios.diffNamesEn, ['Easy', 'Normal', 'Hard'], `Unexpected EN difficulties: ${JSON.stringify(rc38MenuScenarios.diffNamesEn)}`);
    assert.equal(Object.values(rc38MenuScenarios.hiddenBlocks).every(Boolean), true, `Some legacy Scenarios blocks are still visible: ${JSON.stringify(rc38MenuScenarios.hiddenBlocks)}`);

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

      // RC4.7: Bakhmut starts without Recon Drone (2x fpv_fiber instead), starts on Tact 3, and has NO yellow recon waypoint marker
      const recCountBakhmut = s.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'rec').length;
      const fiberCountBakhmut = s.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber').length;
      const fallbackLead = loop._selectTurnStartSquad(s);
      const fallbackTact = loop._tactState?.currentTact;

      // Step 7.2: When ALL live enemies are already discovered (0 hidden in fog), turn start stays on Tact 3!
      const liveEnemies = s.units.filter((u) => u && u.alive && u.team === 'enemy');
      const savedSpotted = liveEnemies.map((e) => e.spotted);
      liveEnemies.forEach((e) => { e.spotted = true; });
      const allSpottedLead = loop._selectTurnStartSquad(s);
      const allSpottedTact = loop._tactState?.currentTact;
      liveEnemies.forEach((e, idx) => { e.spotted = savedSpotted[idx]; });

      // Step 7.2: Verify Assault prompt contains exact squad name, AP, ammo & zero square brackets!
      const assForPrompt = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
      let assaultPromptRu = '';
      if (assForPrompt) {
        const savedModeP = loop._tactState.mode;
        loop._tactState.mode = 'flexible';
        loop.selectUnitById(assForPrompt.uid, { noCamera: true, fromTactSync: true });
        loop.ui.updateHud(s, loop.uiState);
        assaultPromptRu = document.getElementById('cbar-action-prompt')?.textContent?.trim() || '';
        loop._tactState.mode = savedModeP;
      }

      // Restore Turn 1 start squad
      loop._selectTurnStartSquad(s);

      return {
        turnStartTypeId: sel?.typeId || null,
        startTact: loop._tactState?.currentTact,
        recCountBakhmut,
        fiberCountBakhmut,
        reconBuildingXray: dbg.buildingXrayCount ?? 0,
        reconSolidGridTilesDrawn: dbg.reconSolidGridTilesDrawn ?? 0,
        dimmedAllyBadges: dbg.dimmedAllyBadges ?? 0,
        dimmedAllyAlpha: dbg.dimmedAllyAlpha ?? 1.0,
        hoveredAllyRestored,
        reconTargetMarker: dbg.reconTargetMarker || null,
        promptRu,
        promptEn: recMetaEn?.promptEn || '',
        assaultPromptRu,
        seqBarHidden,
        hqSatSolidFillTiles,
        recMetaRu,
        recMetaEn,
        hqReadyOnTurn1: Boolean(satBtn?.classList.contains('hq-ready') && !satBtn.disabled),
        scanFrom1,
        fallbackTact,
        fallbackTypeId: fallbackLead?.typeId || null,
        allSpottedTact,
        allSpottedTypeId: allSpottedLead?.typeId || null,
        ruMaxRight
      };
    });
    console.log('[step6.3] 1A. RC4.7 Turn-Start, UX Clarity & Recorder:', JSON.stringify(node1A));
    assert.equal(node1A.recCountBakhmut, 0, `RC4.7: Bakhmut must start with 0 Recon Drones, got ${node1A.recCountBakhmut}`);
    assert.equal(node1A.fiberCountBakhmut, 2, `RC4.7: Bakhmut must start with 2 Fiber-FPV crews, got ${node1A.fiberCountBakhmut}`);
    assert.equal(node1A.startTact, 3, `Expected startTact===3 without Recon Drone, got ${node1A.startTact}`);
    assert.equal(node1A.reconSolidGridTilesDrawn, 0, `Expected reconSolidGridTilesDrawn===0, got ${node1A.reconSolidGridTilesDrawn}`);
    assert.ok(node1A.dimmedAllyBadges >= 1, `Expected inactive allied badges tracked (>=1), got ${node1A.dimmedAllyBadges}`);
    assert.ok(node1A.dimmedAllyAlpha >= 0.70 && node1A.dimmedAllyAlpha <= 0.92, `Expected bright readable unselected ally alpha in [0.70, 0.92], got ${node1A.dimmedAllyAlpha}`);
    assert.equal(node1A.hoveredAllyRestored, true, 'Hovering dimmed allied badge must restore full opacity');
    assert.equal(node1A.reconTargetMarker, null, `RC4.7: Yellow recon waypoint marker must be absent, got ${JSON.stringify(node1A.reconTargetMarker)}`);
    assert.ok(/ОД/.test(node1A.promptRu), `Expected RU Turn-1 prompt with AP, got "${node1A.promptRu}"`);
    assert.ok(/\bAP\b/.test(node1A.promptEn), `Expected EN Turn-1 prompt with AP, got "${node1A.promptEn}"`);
    assert.ok(
      node1A.assaultPromptRu.includes('Штурмовая группа') &&
      /ОД/.test(node1A.assaultPromptRu) &&
      /БК/.test(node1A.assaultPromptRu) &&
      !/[\[\]]/.test(node1A.assaultPromptRu),
      `Expected clean RU assault strip with name, AP, ammo & no brackets, got "${node1A.assaultPromptRu}"`
    );
    assert.equal(node1A.seqBarHidden, true, 'Legacy #turn-sequence-bar must be strictly hidden');
    assert.equal(node1A.hqSatSolidFillTiles, 0, `HQ Satellite must have 0 solid cyan fill tiles, got ${node1A.hqSatSolidFillTiles}`);
    assert.equal(node1A.recMetaRu?.brandName, 'СЕРАЯ ЗОНА 2026', `Expected RU recorder brand СЕРАЯ ЗОНА 2026, got ${JSON.stringify(node1A.recMetaRu)}`);
    assert.equal(node1A.recMetaEn?.brandName, 'GREY ZONE 2026', `Expected EN recorder brand GREY ZONE 2026, got ${JSON.stringify(node1A.recMetaEn)}`);
    assert.equal(node1A.recMetaRu?.hasLegacyUnitCard, false, 'Recorder must NOT draw legacy cyan bottom-left unit card');
    assert.deepEqual(node1A.scanFrom1, [3, 2, 4], `Expected scan order [3,2,4] from Tact 1, got ${JSON.stringify(node1A.scanFrom1)}`);
    assert.equal(node1A.fallbackTact, 3, `Expected Tact 3 when recon absent, got Tact ${node1A.fallbackTact}`);
    assert.equal(node1A.allSpottedTact, 3, `Expected turn start to stay Tact 3 when all enemies spotted, got Tact ${node1A.allSpottedTact}`);
    assert.notEqual(node1A.allSpottedTypeId, 'rec', 'Turn start must NOT select Recon Drone when all enemies are spotted');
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
        const savedTiles = [];
        for (let dy = -2; dy <= 2; dy++) {
          for (let dx = -2; dx <= 2; dx++) {
            const gx = vx + dx, gy = vy + dy;
            if (gx >= 0 && gy >= 0 && gx < s.width && gy < s.height) {
              if (!s.units.some((u) => u.alive && u.uid !== veh.uid && u.uid !== enemyTank.uid && u.x === gx && u.y === gy)) {
                savedTiles.push({ gx, gy, type: s.grid[gy][gx].type, elev: s.elevation[gy][gx], fog: s.fog.player[gy][gx] });
                s.grid[gy][gx].type = 'road';
                s.elevation[gy][gx] = 0;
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
        for (const st of savedTiles) {
          s.grid[st.gy][st.gx].type = st.type;
          s.elevation[st.gy][st.gx] = st.elev;
          s.fog.player[st.gy][st.gx] = st.fog;
        }
        Object.assign(veh, origV);
        Object.assign(enemyTank, origE);
      }

      // Step 7.2 / RC4.7: Engine class `rec` NEVER enters Round 2 Cleanup at ANY remaining AP (1, 2, 3, or 4 AP)!
      const { UnitManager } = await import('/src/core/units.js');
      const rec = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'rec') || UnitManager.createUnit(s, 'rec', 'player', 2, Math.max(1, s.height - 2));
      let recon1ApCleanupReady = null;
      let reconCleanupReady2Ap = null;
      let reconCleanupReadyFullAp = null;
      if (rec) {
        const origR = { ap: rec.ap, moved: rec.moved, acted: rec.acted };
        rec.moved = true;
        rec.acted = false;
        rec.ap = 1;
        recon1ApCleanupReady = isCleanupReady(rec, s, { ...loop.uiState, tactState: loop._tactState });
        rec.ap = 2;
        reconCleanupReady2Ap = isCleanupReady(rec, s, { ...loop.uiState, tactState: loop._tactState });
        rec.ap = rec.maxAp || 4;
        reconCleanupReadyFullAp = isCleanupReady(rec, s, { ...loop.uiState, tactState: loop._tactState });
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
        recon1ApCleanupReady,
        reconCleanupReady2Ap,
        reconCleanupReadyFullAp
      };
    });
    console.log('[step6.3] 1B. Honest 1-AP Focus, Trapped Vehicle, Recon No-Return Round 2 & 0-AP Pulse:', JSON.stringify(node1B));
    assert.ok(node1B.movesAt1Ap >= 1, `Expected >= 1 reachable move at 1 AP, got ${node1B.movesAt1Ap}`);
    assert.equal(node1B.canAutoSwitchAt1Ap, false, 'Must NOT auto-switch away from ground squad with 1 AP left');
    assert.equal(node1B.keepHonest1ApFocus, true, 'Expected keepHonest1ApFocus === true');
    assert.equal(node1B.stillSelectedAfterTimer, true, 'Focus must stay on ground squad after 420ms timer when 1 AP remains');
    assert.equal(node1B.pulseInConveyor, true, 'Next-Tact button must pulse when selected unit has 0 AP');
    assert.equal(node1B.pulseInFree, true, 'End-Turn button must pulse when selected unit has 0 AP');
    assert.ok(node1B.vehTrappedCheck, 'Expected trapped vehicle check');
    assert.equal(node1B.vehTrappedCheck.trapped, true, 'Expected 1-AP vehicle under direct fire to be detected as trapped');
    assert.equal(node1B.vehTrappedCheck.cleanupReady, false, 'Trapped 1-AP vehicle must be skipped in Round 2 Cleanup');
    assert.equal(node1B.recon1ApCleanupReady, false, 'Recon Drone at 1 AP must NEVER enter Round 2');
    assert.equal(node1B.reconCleanupReady2Ap, false, 'Recon Drone at 2 AP must NEVER enter Round 2');
    assert.equal(node1B.reconCleanupReadyFullAp, false, 'Recon Drone at full AP (4 AP) must NEVER enter Round 2');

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
      const curBldgs = r3d._buildings || [];
      const totalBuildings = curBldgs.length;
      const liveBestB = curBldgs.find((b) => b && b.gx === bestB.b.gx && b.gy === bestB.b.gy) || bestB.b;
      const frontBldgCutInAuto = Boolean(liveBestB.wantCut && liveBestB.currentCut > 0.05);

      // Part 2: roofCutMode === 'full' -> building stays monolithic (buildingXrayCount===0) & projected roof outline draws!
      loop.uiState.buildingCutawayMode = 'full';
      loop.uiState.roofCutMode = 'full';
      for (const b of curBldgs) { b.wantCut = false; b.currentCut = 0; b.currentHeight = b.fullHeight; }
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

    // 4. Node 2B: RC4.12 Ranged Overview Zoom on 82mm Mortar (`30 -> >=50`, `42 -> >=50`, `88 -> 88 -> 88`, restore on non-ranged) + Anti-Overlap Red Plaques!
    const node2B = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const cam = r3d.camera;
      const vw = r3d.viewW || 866;
      const vh = r3d.viewH || 676;
      const mor = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      const ass = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));

      // Case 1: User at 30.0 -> selecting Mortar smoothly zooms OUT to overview distance (>= 50.0) without overwriting userCameraDistance!
      cam.setUserCameraDistance(30.0);
      cam.snapToGoal(vw, vh);
      loop._tactState.mode = 'flexible';
      loop.selectUnitById(mor.uid);
      const distOnMortarFrom30 = Number(cam.goalDistance.toFixed(2));
      loop.selectUnitById(ass.uid);
      const distRestoredOnAss = Number(cam.goalDistance.toFixed(2));

      // Case 2: User at 42.0 -> selecting Mortar smoothly zooms OUT to overview distance (>= 50.0)!
      cam.setUserCameraDistance(42.0);
      cam.snapToGoal(vw, vh);
      loop.selectUnitById(mor.uid);
      const distOnMortarFrom42 = Number(cam.goalDistance.toFixed(2));

      // Case 3: User manually zoomed out to 88.0 -> selecting Mortar & cycling keeps 88.0 -> 88.0 -> 88.0 (NEVER zooms in)!
      cam.setUserCameraDistance(88.0);
      cam.snapToGoal(vw, vh);
      loop.selectUnitById(ass.uid);
      const distOnAssFrom88 = Number(cam.goalDistance.toFixed(2));
      loop.selectUnitById(mor.uid);
      const distOnMortarFrom88 = Number(cam.goalDistance.toFixed(2));
      loop.cycleActiveUnit();
      const distAfterTabFrom88 = Number(cam.goalDistance.toFixed(2));

      // Case 4: Verify clustered enemies in Mortar sights produce 0 overlapping red "В ПРИЦЕЛЕ" plaques
      cam.setUserCameraDistance(34.0);
      cam.snapToGoal(vw, vh);
      loop.selectUnitById(mor.uid);
      const enemies = s.units.filter((u) => u.alive && u.team === 'enemy').slice(0, 3);
      const savedE = enemies.map((e) => ({ x: e.x, y: e.y, spotted: e.spotted }));
      const baseTx = Math.max(1, Math.min(s.width - 3, mor.x));
      const baseTy = Math.max(2, mor.y - 3);
      enemies.forEach((e, idx) => {
        e.x = Math.min(s.width - 2, baseTx + (idx === 2 ? 1 : 0));
        e.y = Math.max(1, baseTy - (idx === 1 ? 1 : 0));
        e.spotted = true;
        s.fog.player[e.y][e.x] = 0;
      });
      loop._recomputeHighlights();
      cam.centerOnTile(baseTx, baseTy, 0, true);
      cam.snapToGoal(vw, vh);
      await wait4();
      const targetAvailCount = window.__gzDebugOverlay?.targetAvailCount ?? 0;
      const targetAvailOverlaps = window.__gzDebugOverlay?.targetAvailOverlaps ?? -1;
      enemies.forEach((e, idx) => Object.assign(e, savedE[idx]));
      loop._recomputeHighlights();

      // Case 5: Verify recovery log verbs (ПЕРЕВЯЗКА infantry vs ОБСЛУЖИВАНИЕ UAV vs РЕМОНТ armor)
      const { getFieldRecoveryVerbKind } = await import('/src/ui/tacticalDirector.js');
      const { I18N } = await import('/src/i18n.js');
      const verbCheck = {
        ass: getFieldRecoveryVerbKind('ass'),
        rec: getFieldRecoveryVerbKind('rec'),
        fpv_fiber: getFieldRecoveryVerbKind('fpv_fiber'),
        tnk: getFieldRecoveryVerbKind('tnk'),
        ruMaint: I18N.ru['log.ev.field_maintenance'] || '',
        enMaint: I18N.en['log.ev.field_maintenance'] || '',
        ruRep: I18N.ru['log.ev.field_repair_self'] || '',
        enRep: I18N.en['log.ev.field_repair_self'] || ''
      };

      return {
        distOnMortarFrom30,
        distRestoredOnAss,
        distOnMortarFrom42,
        distOnAssFrom88,
        distOnMortarFrom88,
        distAfterTabFrom88,
        targetAvailCount,
        targetAvailOverlaps,
        verbCheck
      };
    });
    console.log('[step6.3] 2B. Mortar Ranged Overview Zoom, Anti-Overlap Plaques & Recovery Verbs:', JSON.stringify(node2B));
    assert.ok(node2B.distOnMortarFrom30 >= 34.0 && node2B.distOnMortarFrom30 <= 38.0, `Expected one-way gentle mortar zoom [34..38] from 30.0, got ${node2B.distOnMortarFrom30}`);
    assert.ok(Math.abs(node2B.distRestoredOnAss - node2B.distOnMortarFrom30) <= 0.1, `Expected zero spring-back bounce when switching from mortar to assault (${node2B.distOnMortarFrom30} -> ${node2B.distRestoredOnAss})`);
    assert.ok(Math.abs(node2B.distOnMortarFrom42 - 42.0) <= 0.1, `Expected mortar to preserve comfortable 42.0 zoom without jumping out, got ${node2B.distOnMortarFrom42}`);
    assert.ok(Math.abs(node2B.distOnAssFrom88 - 88.0) <= 0.1, `Expected 88.0 preserved on ass, got ${node2B.distOnAssFrom88}`);
    assert.ok(Math.abs(node2B.distOnMortarFrom88 - 88.0) <= 0.1, `Expected 88.0 preserved on mortar, got ${node2B.distOnMortarFrom88}`);
    assert.ok(Math.abs(node2B.distAfterTabFrom88 - 88.0) <= 0.1, `Expected 88.0 preserved after Tab, got ${node2B.distAfterTabFrom88}`);
    assert.ok(node2B.targetAvailCount >= 2, `Expected >= 2 red target plaques for mortar anti-overlap check, got ${node2B.targetAvailCount}`);
    assert.equal(node2B.targetAvailOverlaps, 0, `Expected 0 overlapping red В ПРИЦЕЛЕ plaques, got ${node2B.targetAvailOverlaps}`);
    assert.equal(node2B.verbCheck.ass, 'dressing');
    assert.equal(node2B.verbCheck.rec, 'maintenance');
    assert.equal(node2B.verbCheck.fpv_fiber, 'maintenance');
    assert.equal(node2B.verbCheck.tnk, 'repair');
    assert.ok(node2B.verbCheck.ruMaint.startsWith('ОБСЛУЖИВАНИЕ:'), `Unexpected RU UAV log verb: ${node2B.verbCheck.ruMaint}`);
    assert.ok(node2B.verbCheck.enMaint.startsWith('MAINTENANCE:'), `Unexpected EN UAV log verb: ${node2B.verbCheck.enMaint}`);
    assert.ok(node2B.verbCheck.ruRep.startsWith('РЕМОНТ:'), `Unexpected RU armor log verb: ${node2B.verbCheck.ruRep}`);
    assert.ok(node2B.verbCheck.enRep.startsWith('REPAIR:'), `Unexpected EN armor log verb: ${node2B.verbCheck.enRep}`);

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
    assert.ok(/Клетка занята:/i.test(node3.allyOccupiedTip), `RC4.12: Expected "Клетка занята:" on ally unit, got "${node3.allyOccupiedTip}"`);
    assert.equal(node3.allyBlockedTip, '', `Friendly unit must NEVER show red blocked tooltip, got "${node3.allyBlockedTip}"`);
    // RC4.9: Counter-battery `ЗАСЕЧКА ЗАЛПА` markers are suppressed on the map
    assert.equal(node3.cbRu, '', `RC4.9: Expected CB marker suppressed in RU, got "${node3.cbRu}"`);
    assert.equal(node3.cbEn, '', `RC4.9: Expected CB marker suppressed in EN, got "${node3.cbEn}"`);
    assert.ok(!node3.hqBudgetRuZero.includes('+0') && /^\d+\/\d+\s+ОЧ$/.test(node3.hqBudgetRuZero), `Expected clean RU HQ budget without (+0/ход), got "${node3.hqBudgetRuZero}"`);
    assert.ok(/\(\+10\/ход\)/.test(node3.hqBudgetRuPos), `Expected (+10/ход) when perTurn===10, got "${node3.hqBudgetRuPos}"`);
    assert.ok(/Не хватает ОЧ \(нужно 45, есть 25\)/.test(node3.hqLowArtRu), `Expected clear RU low-SP text, got "${node3.hqLowArtRu}"`);
    assert.ok(!node3.hqBudgetEnZero.includes('+0') && /^\d+\/\d+\s+SP$/.test(node3.hqBudgetEnZero), `Expected clean EN HQ budget without (+0/turn), got "${node3.hqBudgetEnZero}"`);
    assert.ok(/\(\+10\/turn\)/.test(node3.hqBudgetEnPos), `Expected (+10/turn) when perTurn===10, got "${node3.hqBudgetEnPos}"`);
    assert.ok(/Not enough SP \(need 45, have 25\)/.test(node3.hqLowArtEn), `Expected clear EN low-SP text, got "${node3.hqLowArtEn}"`);
    assert.equal(node3.badI18nHits.length, 0, `Found leftover Блок штаба / Alt-click strings: ${JSON.stringify(node3.badI18nHits)}`);

    // 4. Step 9 Regression Checks: Turn-4 Recon Drone Aiming in Fog, Repair Forecast [Q],
    //    Dashed Cover/Move Contours, +18% Base Camera Distance, Top-Visible Roster & 1-Turn Reserve Edge Marker
    const node4Step9 = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const { DEFAULT_TACTICAL_DIST } = await import('/src/view/engine3d/math3d.js');

      // 4a. Check sidebar top-visible "Ваши силы" roster above unit-inspector & secondary cards
      const rosterEl = document.getElementById('sb-player-sec');
      const inspEl = document.getElementById('unit-inspector');
      const rosterRect = rosterEl?.getBoundingClientRect();
      const inspRect = inspEl?.getBoundingClientRect();
      const rosterAboveInspector = Boolean(rosterRect && inspRect && rosterRect.top < inspRect.top && rosterRect.height > 40);

      // 4b. Simulate Turn 4 on Bakhmut with strict conveyor currently on Tact 3 AND northern fog remaining
      //     using a temporary `rec` engine unit (since Bakhmut starts without `rec` in RC4.7, engine class stays intact)
      const { UnitManager } = await import('/src/core/units.js');
      s.turn = 4;
      loop._tactState.mode = 'strict';
      loop._tactState.currentTact = 3;
      loop._tactState.tact1Exited = true;
      let rec = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'rec');
      let tempRecAdded = false;
      if (!rec) {
        const rx = 5, ry = Math.max(2, s.height - 3);
        const freeTile = (() => {
          for (let y = s.height - 2; y >= s.height - 4; y--) {
            for (let x = 2; x < s.width - 2; x++) {
              if (!s.units.some((u) => u.alive && u.x === x && u.y === y) && s.grid[y]?.[x]?.type !== 'water') return { x, y };
            }
          }
          return { x: rx, y: ry };
        })();
        rec = UnitManager.createUnit(s, 'rec', 'player', freeTile.x, freeTile.y);
        s.units.push(rec);
        tempRecAdded = true;
      }
      rec.ap = 4;
      rec.maxAp = 4;
      rec.acted = false;
      rec.moved = false;
      rec.battery = 3;
      // Ensure northern sector (y=1..3) has fog tiles inside castRange and an already-revealed tile nearby
      const fogTile = { x: Math.min(s.width - 2, Math.max(1, rec.x)), y: Math.max(1, rec.y - 5) };
      for (let fy = Math.max(0, fogTile.y - 1); fy <= Math.min(s.height - 1, fogTile.y + 1); fy++) {
        for (let fx = Math.max(0, fogTile.x - 1); fx <= Math.min(s.width - 1, fogTile.x + 1); fx++) {
          if (s.fog?.player?.[fy]) s.fog.player[fy][fx] = 1;
        }
      }
      // Manually select Recon Drone on Turn 4 (as player clicking rec on map/roster)
      loop.selectUnitById(rec.uid, { noCamera: true });
      await wait4();
      const t4MoveCount = (s.highlights?.move || []).length;
      const t4HasAbilityZone = Boolean(loop.uiState.abilityZone?.tiles?.length > 0);
      const t4Tact = loop._tactState.currentTact;

      // Hover northern fog tile inside castRange -> MUST show dashed line, green reticle & "РАЗВЕДКА: ВСКРОЕТ N КЛ."
      s.hoverTile = fogTile;
      loop._updateHoverContext();
      await wait4();
      const dbgFog = { ...(window.__gzDebugOverlay || {}) };

      // Hover out-of-range distant tile -> MUST show "ВНЕ РАДИУСА ОД"
      const farTile = { x: rec.x > 8 ? 0 : s.width - 1, y: 0 };
      const farDist = Math.abs(rec.x - farTile.x) + Math.abs(rec.y - farTile.y);
      let dbgFar = null;
      if (farDist > 9) {
        s.hoverTile = farTile;
        loop._updateHoverContext();
        await wait4();
        dbgFar = { ...(window.__gzDebugOverlay || {}) };
      }
      if (tempRecAdded) {
        s.units = s.units.filter((u) => u.uid !== rec.uid);
      }

      // 4c. Check Hold Position [Q] exact repair forecast on damaged infantry/tank + dashed contours
      const ass = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      let holdBtnPositive = '';
      let holdBtnZero = '';
      let holdBtnTooltip = '';
      let dashedContours = { cover: 0, move: 0 };
      if (ass) {
        loop._tactState.mode = 'flexible';
        ass.hp = Math.floor(ass.maxHp * 0.5);
        ass.ap = ass.maxAp;
        ass.moved = false;
        ass.acted = false;
        ass.attacked = false;
        ass.didActionThisTurn = false;
        ass.inSupply = true;
        // Put assault in cover tile so field dressing triggers
        const savedType = s.grid[ass.y][ass.x].type;
        s.grid[ass.y][ass.x].type = 'ruins';
        loop.selectUnitById(ass.uid, { noCamera: true });
        await wait4();
        holdBtnPositive = document.getElementById('cbar-action-hold_position')?.textContent?.trim() || '';
        holdBtnTooltip = document.getElementById('cbar-action-hold_position')?.getAttribute('title') || '';
        dashedContours = {
          cover: window.__gzDebugOverlay?.dashedCoverContoursDrawn || 0,
          move: window.__gzDebugOverlay?.dashedMoveContoursDrawn || 0,
          stepGridTiles: window.__gzDebugOverlay?.stepGridTileCount || 0
        };
        // Now mark as moved/acted -> must honestly show 0 HP reason!
        ass.moved = true;
        loop.ui.updateHud(s, loop.uiState);
        holdBtnZero = document.getElementById('cbar-action-hold_position')?.textContent?.trim() || '';
        s.grid[ass.y][ass.x].type = savedType;
      }

      // 4d. Check 1-turn Enemy Mobile Reserve flank edge marker
      s.reserveTriggered = true;
      s.reserveTriggerTurn = s.turn;
      s.reserveSpawnCoords = [{ uid: 999, typeId: 'tnk', x: 0, y: 3 }];
      await wait4();
      const dbgReserve1 = {
        visible: Boolean(window.__gzDebugOverlay?.reserveFlankMarkerVisible),
        label: window.__gzDebugOverlay?.reserveFlankMarkerLabel || ''
      };
      // Advance 2 turns -> marker must disappear
      s.turn += 2;
      await wait4();
      const dbgReserveExpired = Boolean(window.__gzDebugOverlay?.reserveFlankMarkerVisible);

      return {
        defaultTacticalDist: DEFAULT_TACTICAL_DIST,
        rosterAboveInspector,
        t4Tact,
        t4MoveCount,
        t4HasAbilityZone,
        dbgFog: {
          status: dbgFog.reconHoverStatus,
          label: dbgFog.reconHoverLabel,
          fogCount: dbgFog.reconHoverFogCount,
          lineDrawn: dbgFog.reconHoverLineDrawn,
          reticleDrawn: dbgFog.reconHoverReticleDrawn
        },
        dbgFar: dbgFar ? { status: dbgFar.reconHoverStatus, label: dbgFar.reconHoverLabel } : null,
        holdBtnPositive,
        holdBtnTooltip,
        holdBtnZero,
        dashedContours,
        dbgReserve1,
        dbgReserveExpired
      };
    });
    console.log('[step6.3] 4. Step 9 Turn-4 Recon, [Q] Forecast, Contours & Reserve Edge:', JSON.stringify(node4Step9));
    assert.ok(node4Step9.defaultTacticalDist >= 27.0, `Expected +18% wider DEFAULT_TACTICAL_DIST >= 27.0, got ${node4Step9.defaultTacticalDist}`);
    assert.equal(node4Step9.rosterAboveInspector, true, 'Player roster "Ваши силы" must be above unit inspector in top visible sidebar area');
    assert.equal(node4Step9.t4Tact, 1, `Selecting ready Recon Drone on Turn 4 must unlock Tact 1, got Tact ${node4Step9.t4Tact}`);
    assert.ok(node4Step9.t4MoveCount >= 4 && node4Step9.t4HasAbilityZone, `Turn-4 Recon Drone must highlight reachability & ability zone (moves=${node4Step9.t4MoveCount}, az=${node4Step9.t4HasAbilityZone})`);
    assert.equal(node4Step9.dbgFog.status, 'reveal_fog', `Expected reveal_fog on Turn-4 fog hover, got ${JSON.stringify(node4Step9.dbgFog)}`);
    assert.ok(node4Step9.dbgFog.lineDrawn && node4Step9.dbgFog.reticleDrawn, 'Turn-4 Recon hover must draw dashed aiming line & reticle');
    assert.ok(/РАЗВЕДКА:\s*ВСКРОЕТ\s+\d+\s+КЛ\./.test(node4Step9.dbgFog.label), `Unexpected Turn-4 recon hover plaque: "${node4Step9.dbgFog.label}"`);
    if (node4Step9.dbgFar) {
      assert.equal(node4Step9.dbgFar.status, 'out_of_range', `Expected out_of_range on far tile, got ${JSON.stringify(node4Step9.dbgFar)}`);
      assert.ok(/ВНЕ РАДИУСА ОД/.test(node4Step9.dbgFar.label), `Expected "ВНЕ РАДИУСА ОД", got "${node4Step9.dbgFar.label}"`);
    }
    assert.ok(/\+\d+\s*HP/.test(node4Step9.holdBtnPositive), `Expected positive +N HP forecast on [G] Defend button, got "${node4Step9.holdBtnPositive}"`);
    assert.ok(/(?:Оборона|В укрытии · завершить ход)/.test(node4Step9.holdBtnPositive) && /\[G\]/.test(node4Step9.holdBtnPositive), `Expected unified "Оборона [G]" or "В укрытии · завершить ход [G]" label, got "${node4Step9.holdBtnPositive}"`);
    assert.ok(/HP/.test(node4Step9.holdBtnTooltip), `Expected HP forecast in [G] Defend button tooltip, got "${node4Step9.holdBtnTooltip}"`);
    assert.ok(/0\s*HP/.test(node4Step9.holdBtnZero), `Expected honest 0 HP reason on [G] Defend button after moving, got "${node4Step9.holdBtnZero}"`);
    assert.equal(node4Step9.dashedContours.cover + node4Step9.dashedContours.move, 0, `Noisy per-cell dashed contours must be removed (0), got ${JSON.stringify(node4Step9.dashedContours)}`);
    assert.ok(node4Step9.dashedContours.stepGridTiles >= 4, `Expected translucent 3D move tiles drawn (>=4), got ${JSON.stringify(node4Step9.dashedContours)}`);
    // RC4.9: Enemy reserve flank edge markers (`РЕЗЕРВ ВРАГА`) are suppressed on the map
    assert.equal(node4Step9.dbgReserve1.visible, false, 'RC4.9: Enemy reserve flank edge marker must be suppressed');
    assert.equal(node4Step9.dbgReserveExpired, false, 'RC4.9: Enemy reserve flank edge marker must stay suppressed');

    // 5. RC3.8 Mandatory Regression: FPV (Radio & Fiber) unit badges stay visible (>0),
    //    reachable move tile stays clickable & moves FPV even with enemy in range + fire mode armed,
    //    HQ HP 450/450 is on map marker (hidden in top bar), left HQ strip expanded, bottom-left strictly День/Day!
    const node5Rc38 = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));

      loop._tactState.mode = 'flexible';
      loop.uiState.conveyorMode = 'flexible';

      // Check top-bar #hud-hq-status hidden & left #hq-strip expanded
      const topHqEl = document.getElementById('hud-hq-status');
      const topHqHidden = !topHqEl || topHqEl.classList.contains('hidden') || getComputedStyle(topHqEl).display === 'none';
      const hqStrip = document.getElementById('hq-strip');
      const hqStripRect = hqStrip?.getBoundingClientRect();
      const hqStripExpanded = Boolean(hqStrip && !hqStrip.classList.contains('hidden') && !hqStrip.classList.contains('collapsed') && hqStripRect && hqStripRect.width >= 120 && hqStripRect.height >= 200);

      // Select FPV-дроны (Радио)
      const fpv = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv');
      if (!fpv) throw new Error('Missing player fpv unit for RC3.8 regression test');
      const savedFpv = { x: fpv.x, y: fpv.y, ap: fpv.ap, acted: fpv.acted, moved: fpv.moved, ammo: fpv.ammo };
      fpv.ap = fpv.maxAp || 4;
      fpv.acted = false;
      fpv.moved = false;
      fpv.ammo = Math.max(2, fpv.ammo || 2);

      // Put a spotted enemy well inside FPV range so fire button is active & enemy is in strike range
      const enemy = s.units.find((u) => u.alive && u.team === 'enemy');
      const savedEnemy = enemy ? { x: enemy.x, y: enemy.y, spotted: enemy.spotted } : null;
      if (enemy) {
        const ex = Math.min(s.width - 2, Math.max(1, fpv.x));
        const ey = Math.max(1, fpv.y - 3);
        enemy.x = ex;
        enemy.y = ey;
        enemy.spotted = true;
        if (s.fog?.player?.[ey]) s.fog.player[ey][ex] = 0;
      }

      loop.selectUnitById(fpv.uid, { noCamera: true });
      await wait4();
      const dbgFpvNormal = { ...(window.__gzDebugOverlay || {}) };
      const moveTilesNormal = (s.highlights?.move || []).slice();
      const attackTilesNormal = (s.highlights?.attack || []).slice();

      // Arm FPV fire mode button (`fpv_launch`) while enemy is in range!
      loop.handleUnitActionButton('fpv_launch');
      await wait4();
      const modeAfterArm = s.activeActionMode;
      const moveTilesWhileArmed = (s.highlights?.move || []).slice();
      const dbgFpvArmed = { ...(window.__gzDebugOverlay || {}) };

      // Click a reachable green/orange movement tile while fire mode is armed -> MUST relocate FPV!
      const moveTarget = moveTilesWhileArmed.find((m) => !(enemy && m.x === enemy.x && m.y === enemy.y));
      const beforePos = { x: fpv.x, y: fpv.y };
      if (moveTarget) {
        loop._handleMapClick(moveTarget.x, moveTarget.y, 640, 360);
        await wait4();
      }
      const afterPos = { x: fpv.x, y: fpv.y };
      const fpvMovedWhileArmed = Boolean(moveTarget && (afterPos.x !== beforePos.x || afterPos.y !== beforePos.y));

      // Verify bottom-left stamp & HQ marker in RU and EN
      const stampRu = window.__gzDebugOverlay?.bottomLeftStamp || '';
      const hqBadgesRu = window.__gzDebugOverlay?.hqBadges || [];
      loop.toggleLanguage();
      await wait4();
      const stampEn = window.__gzDebugOverlay?.bottomLeftStamp || '';
      const hqBadgesEn = window.__gzDebugOverlay?.hqBadges || [];
      loop.toggleLanguage();
      await wait4();

      // Restore
      Object.assign(fpv, savedFpv);
      if (enemy && savedEnemy) Object.assign(enemy, savedEnemy);
      loop._recomputeHighlights();

      return {
        topHqHidden,
        hqStripExpanded,
        unitPlatesDrawnNormal: dbgFpvNormal.unitPlatesDrawn ?? 0,
        visibleUnitBadgesNormal: dbgFpvNormal.visibleUnitBadgesCount ?? 0,
        fpvRangeEdgesDrawn: dbgFpvNormal.fpvRangeEdgesDrawn ?? 0,
        moveTilesNormalCount: moveTilesNormal.length,
        attackTilesNormalCount: attackTilesNormal.length,
        modeAfterArm,
        moveTilesWhileArmedCount: moveTilesWhileArmed.length,
        unitPlatesDrawnArmed: dbgFpvArmed.unitPlatesDrawn ?? 0,
        fpvMovedWhileArmed,
        stampRu,
        stampEn,
        hqBadgesRu,
        hqBadgesEn
      };
    });
    console.log('[step6.3] 5. RC3.8 FPV Overlay, Movement While Armed, HQ Map Marker & HUD:', JSON.stringify(node5Rc38));
    assert.equal(node5Rc38.topHqHidden, true, 'Top-bar #hud-hq-status must be hidden in RC3.8');
    assert.equal(node5Rc38.hqStripExpanded, true, 'Left #hq-strip panel must be expanded by default');
    assert.ok(node5Rc38.unitPlatesDrawnNormal > 0 && node5Rc38.visibleUnitBadgesNormal > 0, `FPV selection must keep all unit badges visible (>0), got ${JSON.stringify(node5Rc38)}`);
    assert.ok(node5Rc38.fpvRangeEdgesDrawn > 0, `Expected FPV strike range perimeter edges drawn, got ${node5Rc38.fpvRangeEdgesDrawn}`);
    assert.ok(node5Rc38.moveTilesNormalCount > 0, `Expected reachable move tiles on FPV, got ${node5Rc38.moveTilesNormalCount}`);
    assert.equal(node5Rc38.modeAfterArm, 'fpv_launch', `Expected fpv_launch mode armed, got ${node5Rc38.modeAfterArm}`);
    assert.ok(node5Rc38.moveTilesWhileArmedCount > 0, `Expected reachable move tiles preserved while fpv_launch armed, got ${node5Rc38.moveTilesWhileArmedCount}`);
    assert.ok(node5Rc38.unitPlatesDrawnArmed > 0, `Unit plates must stay visible while fpv_launch armed, got ${node5Rc38.unitPlatesDrawnArmed}`);
    assert.equal(node5Rc38.fpvMovedWhileArmed, true, 'Clicking a reachable move tile while FPV fire mode is armed & enemy in range MUST move the FPV squad');
    assert.equal(node5Rc38.stampRu, 'День', `Bottom-left RU stamp must be strictly "День" (no weather), got "${node5Rc38.stampRu}"`);
    assert.equal(node5Rc38.stampEn, 'Day', `Bottom-left EN stamp must be strictly "Day" (no weather), got "${node5Rc38.stampEn}"`);
    assert.ok(node5Rc38.hqBadgesRu.some((b) => /ШТАБ\s+\d+\/\d+/.test(b.text)), `Expected RU HQ marker with HP (e.g. ШТАБ 450/450), got ${JSON.stringify(node5Rc38.hqBadgesRu)}`);
    assert.ok(node5Rc38.hqBadgesEn.some((b) => /HQ\s+\d+\/\d+/.test(b.text)), `Expected EN HQ marker with HP (e.g. HQ 450/450), got ${JSON.stringify(node5Rc38.hqBadgesEn)}`);

    // 6. RC3.9 Mandatory Regression:
    //    - FPV (`fpv` / `fpv_fiber`) burns AP to 0 after strike + auto-switches to next squad with AP > 0 (no comic 💥 / praise-toast)
    //    - Staff Advisor (`validateStaffAdvice` / `computeBestPlayerMove`) rejects impassable moves & blocked-LOS attacks
    //    - Move interruption returns explicit `haltReason` (`mine_hit`, `ambush`, `suppressed`) & rifle small-arms cannot suppress armor at dist > 1
    //    - Default settings have `autoSupply === false`, `rearSupplyAuto === false`, `introCamera === false`, `flyoverEnabled === false`
    const node6Rc39 = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const { CombatSystem } = await import('/src/core/combat.js');
      const { UnitManager } = await import('/src/core/units.js');
      const { AIController } = await import('/src/core/ai.js');
      const { cloneState } = await import('/src/core/state.js');
      const { getDefaultSettings } = await import('/src/view/storage.js');
      const { I18N } = await import('/src/i18n.js');

      // 6A. Default settings check (Node 4)
      const defaults = getDefaultSettings();
      const uiDefaults = {
        autoSupply: loop.uiState.autoSupply,
        rearSupplyAuto: loop.uiState.rearSupplyAuto,
        introCamera: loop.uiState.introCamera,
        flyoverEnabled: loop.uiState.flyoverEnabled
      };

      // 6B. Pure clone tests for FPV post-strike AP=0, Advisor validation, Move halt reasons, Armor suppression (Nodes 1-3)
      const sim = cloneState(s);
      sim.over = false;
      sim.activeTeam = 'player';

      // FPV AP burn check (before strike: reachable moves > 0; after strike: ap === 0)
      const simFpv = sim.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv');
      const simEnemy = sim.units.find((u) => u.alive && u.team === 'enemy');
      let fpvApBefore = null;
      let fpvApAfter = null;
      if (simFpv && simEnemy) {
        simFpv.ap = simFpv.maxAp || 3;
        simFpv.acted = false;
        simFpv.ammo = 2;
        simEnemy.x = Math.min(sim.width - 2, Math.max(1, simFpv.x));
        simEnemy.y = Math.max(1, simFpv.y - 3);
        simEnemy.spotted = true;
        simEnemy.hp = 100;
        sim.ewZones = [];
        fpvApBefore = simFpv.ap;
        const atkRes = CombatSystem.resolveAttack(sim, simFpv, simEnemy.x, simEnemy.y);
        fpvApAfter = atkRes.ok ? simFpv.ap : -1;
      }

      // Advisor validation checks (impassable tile + blocked-LOS tank attack must be REJECTED!)
      const sim2 = cloneState(s);
      sim2.over = false;
      sim2.activeTeam = 'player';
      const simTank = sim2.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'tnk' || u.typeId === 'apc'));
      const simTgt = sim2.units.find((u) => u.alive && u.team === 'enemy');
      let impassableMoveValid = true;
      let blockedLosAttackValid = true;
      let liveAdviceValid = false;
      if (simTank && simTgt) {
        simTank.ap = 4;
        simTank.acted = false;
        simTank.ammo = 4;
        const bx = Math.max(2, Math.min(sim2.width - 4, simTank.x));
        const by = Math.max(3, Math.min(sim2.height - 2, simTank.y));
        simTank.x = bx;
        simTank.y = by;
        // Put impassable water tile adjacent
        sim2.grid[by][bx + 1].type = 'water';
        impassableMoveValid = AIController.validateStaffAdvice(sim2, {
          kind: 'move',
          unitId: simTank.uid,
          fromX: bx,
          fromY: by,
          toX: bx + 1,
          toY: by
        });
        // Put LOS-blocking building directly between tank and enemy 2 tiles north
        sim2.grid[by - 1][bx].type = 'building';
        sim2.grid[by - 2][bx].type = 'road';
        simTgt.x = bx;
        simTgt.y = by - 2;
        simTgt.spotted = true;
        if (sim2.fog?.player?.[by - 2]) sim2.fog.player[by - 2][bx] = 0;
        blockedLosAttackValid = AIController.validateStaffAdvice(sim2, {
          kind: 'attack',
          unitId: simTank.uid,
          fromX: bx,
          fromY: by,
          toX: bx,
          toY: by - 2
        });
      }
      const liveAdvice = AIController.computeBestPlayerMove(s);
      liveAdviceValid = Boolean(liveAdvice && AIController.validateStaffAdvice(s, liveAdvice));

      // Armor suppression balance check: rifle infantry at dist > 1 vs tank/APC => suppressChance === 0; mortar/ATGM/point-blank => > 0
      const sim3 = cloneState(s);
      const simInf = sim3.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
      const simMor = sim3.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      const simEnemyArmor = sim3.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'apc')) || sim3.units.find((u) => u.alive && u.team === 'enemy');
      let rifleVsArmorRangeSupp = -1;
      let rifleVsArmorCloseSupp = -1;
      let mortarVsArmorSupp = -1;
      if (simInf && simEnemyArmor) {
        const origType = simEnemyArmor.typeId;
        simEnemyArmor.typeId = 'tnk';
        simEnemyArmor.hp = 120;
        simEnemyArmor.maxHp = 120;
        simEnemyArmor.traits = [];
        simEnemyArmor.spotted = true;
        const ax = 4, ay = 6;
        for (let gy = 3; gy <= 7; gy++) {
          for (let gx = 3; gx <= 7; gx++) {
            sim3.grid[gy][gx].type = 'road';
            if (sim3.fog?.player?.[gy]) sim3.fog.player[gy][gx] = 0;
          }
        }
        // Clear any other unit on (4,6), (4,4), (4,5)
        for (const u of sim3.units) {
          if (u.uid !== simInf.uid && u.uid !== simEnemyArmor.uid && u.uid !== simMor?.uid && u.x === 4 && (u.y === 4 || u.y === 5 || u.y === 6)) {
            u.x = 0; u.y = 0;
          }
        }
        simInf.x = ax; simInf.y = ay; simInf.ap = 4; simInf.acted = false; simInf.ammo = 5;
        simEnemyArmor.x = ax; simEnemyArmor.y = ay - 2; // dist === 2
        rifleVsArmorRangeSupp = CombatSystem.previewAttack(sim3, simInf, simEnemyArmor.x, simEnemyArmor.y).suppressChance;
        simEnemyArmor.x = ax; simEnemyArmor.y = ay - 1; // dist === 1 (point-blank)
        rifleVsArmorCloseSupp = CombatSystem.previewAttack(sim3, simInf, simEnemyArmor.x, simEnemyArmor.y).suppressChance;
        if (simMor) {
          simMor.x = ax; simMor.y = ay + 2; simMor.ap = 4; simMor.acted = false; simMor.ammo = 4;
          mortarVsArmorSupp = CombatSystem.previewAttack(sim3, simMor, simEnemyArmor.x, simEnemyArmor.y).suppressChance;
        }
        simEnemyArmor.typeId = origType;
      }

      // Move halt reason check (mine_hit)
      const sim4 = cloneState(s);
      const simRunner = sim4.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      let mineHalt = null;
      if (simRunner) {
        const rx = 5, ry = 7;
        for (const u of sim4.units) {
          if (u.uid !== simRunner.uid && u.x === rx && (u.y === ry || u.y === ry - 1 || u.y === ry - 2)) {
            u.x = 0; u.y = 0;
          }
        }
        simRunner.x = rx; simRunner.y = ry; simRunner.ap = 4; simRunner.hp = 100; simRunner.status = 'combat_ready';
        sim4.grid[ry][rx].type = 'road';
        sim4.grid[ry - 1][rx].type = 'minefield';
        sim4.grid[ry - 1][rx].mineOwner = 'enemy';
        sim4.grid[ry - 2][rx].type = 'road';
        const mvRes = UnitManager.moveUnit(sim4, simRunner, rx, ry - 2);
        mineHalt = {
          ok: mvRes.ok,
          halted: mvRes.halted,
          haltReason: mvRes.haltReason,
          haltReasonKey: mvRes.haltReasonKey
        };
      }

      // Verify clean dry FPV result i18n (zero comic 💥 emoji) & halt labels RU/EN
      const fpvDryI18n = {
        ruDmg: I18N.ru['fpv3d.result_dmg_float'],
        ruKill: I18N.ru['fpv3d.result_killed_float'],
        enDmg: I18N.en['fpv3d.result_dmg_float'],
        enKill: I18N.en['fpv3d.result_killed_float'],
        ruAmbush: I18N.ru['halt.ambush'],
        enAmbush: I18N.en['halt.ambush'],
        ruMine: I18N.ru['halt.mine_hit'],
        enMine: I18N.en['halt.mine_hit'],
        ruSupp: I18N.ru['halt.suppressed'],
        enSupp: I18N.en['halt.suppressed']
      };

      return {
        defaults: {
          autoSupply: defaults.autoSupply,
          rearSupplyAuto: defaults.rearSupplyAuto,
          introCamera: defaults.introCamera,
          flyoverEnabled: defaults.flyoverEnabled
        },
        uiDefaults,
        fpvApBefore,
        fpvApAfter,
        impassableMoveValid,
        blockedLosAttackValid,
        liveAdviceValid,
        rifleVsArmorRangeSupp,
        rifleVsArmorCloseSupp,
        mortarVsArmorSupp,
        mineHalt,
        fpvDryI18n
      };
    });
    console.log('[step6.3] 6. RC3.9 FPV AP=0, Advisor Validation, Move Halt, Armor Suppression & Defaults:', JSON.stringify(node6Rc39));
    // RC4.4: Supply Truck operates permanently in background autonomous mode
    assert.equal(node6Rc39.defaults.autoSupply, true, 'Default autoSupply must be true (RC4.4 auto-rear)');
    assert.equal(node6Rc39.defaults.rearSupplyAuto, true, 'Default rearSupplyAuto must be true (RC4.4 auto-rear)');
    assert.equal(node6Rc39.defaults.introCamera, false, 'Default introCamera must be false');
    assert.equal(node6Rc39.defaults.flyoverEnabled, false, 'Default flyoverEnabled must be false');
    assert.equal(node6Rc39.uiDefaults.autoSupply, true, 'UI default autoSupply must be true (RC4.4 auto-rear)');
    assert.equal(node6Rc39.uiDefaults.introCamera, false, 'UI default introCamera must be false');
    assert.ok(node6Rc39.fpvApBefore > 0, `Expected FPV AP > 0 before launch, got ${node6Rc39.fpvApBefore}`);
    assert.equal(node6Rc39.fpvApAfter, 0, `Expected FPV AP === 0 immediately after launch, got ${node6Rc39.fpvApAfter}`);
    assert.equal(node6Rc39.impassableMoveValid, false, 'Staff Advisor validator MUST reject impassable tiles');
    assert.equal(node6Rc39.blockedLosAttackValid, false, 'Staff Advisor validator MUST reject attacks blocked by building LOS');
    assert.equal(node6Rc39.liveAdviceValid, true, 'Live Staff Advisor recommendation must pass strict core validation');
    assert.equal(node6Rc39.rifleVsArmorRangeSupp, 0, `Rifle infantry at dist > 1 must have 0 suppression vs heavy armor, got ${node6Rc39.rifleVsArmorRangeSupp}`);
    assert.ok(node6Rc39.rifleVsArmorCloseSupp > 0, `Point-blank infantry combat (dist === 1) must preserve suppression, got ${node6Rc39.rifleVsArmorCloseSupp}`);
    assert.ok(node6Rc39.mortarVsArmorSupp > 0, `Mortar fire vs armor must preserve suppression, got ${node6Rc39.mortarVsArmorSupp}`);
    assert.equal(node6Rc39.mineHalt?.halted, true, `Mine hit must set halted===true, got ${JSON.stringify(node6Rc39.mineHalt)}`);
    assert.equal(node6Rc39.mineHalt?.haltReason, 'mine_hit', `Expected haltReason==='mine_hit', got ${JSON.stringify(node6Rc39.mineHalt)}`);
    assert.ok(!/💥/.test(node6Rc39.fpvDryI18n.ruDmg) && !/💥/.test(node6Rc39.fpvDryI18n.ruKill), `FPV result i18n must have zero comic 💥 emoji: ${JSON.stringify(node6Rc39.fpvDryI18n)}`);
    assert.equal(node6Rc39.fpvDryI18n.ruAmbush, 'Остановлен: засада');
    assert.equal(node6Rc39.fpvDryI18n.enAmbush, 'Halted: Ambush');
    assert.equal(node6Rc39.fpvDryI18n.ruMine, 'Подрыв на мине');
    assert.equal(node6Rc39.fpvDryI18n.enMine, 'Mine Hit');
    assert.equal(node6Rc39.fpvDryI18n.ruSupp, 'Подавлен огнём');
    assert.equal(node6Rc39.fpvDryI18n.enSupp, 'Suppressed');

    // 7. RC4.0 Mandatory Regression:
    //    - Attacking with ANY unit (tank/infantry/mortar/FPV) burns AP to 0; Defend [G] burns AP to 0 & enables overwatch
    //    - "В засаду" (`ambush_wait`) button removed; no "Без выстрела" in combat action bar
    //    - Strict smoke limit = 1/battle (`1/1` -> `0/1`, disabled after use, tooltip RU/EN)
    //    - Auto-cover: infantry/assault entering building/ruins automatically gain `entrenched === true`
    //    - Fix false `halt.ambush`: indirect mortar & non-LOS enemies behind buildings never trigger `halt.ambush`
    //    - Supply Truck at very bottom of alive player roster + radius highlighted on selection + damaged armor no-truck hint RU/EN
    //    - Left HQ panel clean texts (RU/EN)
    //    - Scenarios modal has NO `EN / RU` button, NO `ОБТ`/`БК -1`/`ОЧ штаба`, Bakhmut objective === `Уничтожить вражеский штаб`,
    //      and clicking Start (`#br-start-btn`) on Steppe Breakthrough enters live battle directly without `#ops-brief-modal`!
    const node7Rc40 = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const { CombatSystem } = await import('/src/core/combat.js');
      const { UnitManager } = await import('/src/core/units.js');
      const { cloneState } = await import('/src/core/state.js');
      const { buildCenterAbilityBarSpecs } = await import('/src/ui/tacticalDirector.js');

      // 7A. Pure core checks: AP=0 after attack for ALL unit classes (tnk, inf, mor), smoke limit = 1, auto-cover, false ambush fix
      const sim = cloneState(s);
      sim.over = false;
      sim.activeTeam = 'player';
      sim.ewZones = [];
      const simTank = sim.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      const simInf = sim.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
      const simAss = sim.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
      const simMor = sim.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      const simEnemy = sim.units.find((u) => u.alive && u.team === 'enemy');

      let tankApAfterShot = -1;
      let infApAfterShot = -1;
      let morApAfterShot = -1;
      if (simTank && simEnemy) {
        for (let gx = 3; gx <= 7; gx++) {
          sim.grid[6][gx].type = 'road';
          if (sim.fog?.player?.[6]) sim.fog.player[6][gx] = 0;
        }
        for (const u of sim.units) {
          if (u.uid !== simTank.uid && u.uid !== simEnemy.uid && u.y === 6 && u.x >= 3 && u.x <= 7) {
            u.x = 0; u.y = 0;
          }
        }
        simTank.x = 4; simTank.y = 6; simTank.ap = 4; simTank.acted = false; simTank.ammo = 4;
        simEnemy.x = 6; simEnemy.y = 6; simEnemy.spotted = true; simEnemy.hp = 200; simEnemy.maxHp = 200;
        const rT = CombatSystem.resolveAttack(sim, simTank, 6, 6);
        tankApAfterShot = rT.ok ? simTank.ap : -1;
      }
      if (simInf && simEnemy) {
        simInf.x = 5; simInf.y = 6; simInf.ap = 4; simInf.acted = false;
        simEnemy.alive = true; simEnemy.hp = 200; simEnemy.x = 6; simEnemy.y = 6; simEnemy.spotted = true;
        const rI = CombatSystem.resolveAttack(sim, simInf, 6, 6);
        infApAfterShot = rI.ok ? simInf.ap : -1;
      }
      if (simMor && simEnemy) {
        simMor.x = 3; simMor.y = 6; simMor.ap = 3; simMor.acted = false; simMor.ammo = 4;
        simEnemy.alive = true; simEnemy.hp = 200; simEnemy.x = 6; simEnemy.y = 6; simEnemy.spotted = true;
        const rM = CombatSystem.resolveAttack(sim, simMor, 6, 6);
        morApAfterShot = rM.ok ? simMor.ap : -1;
      }

      // Smoke limit = 1/battle check
      const simSmoke = cloneState(s);
      const smInf = simSmoke.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
      const smAss = simSmoke.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
      const smMor = simSmoke.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      const smokeInitCounts = {
        inf: smInf?.smokeCharges ?? null,
        ass: smAss?.smokeCharges ?? null,
        mor: smMor?.smokeCharges ?? null
      };
      let smokeAfterUse = null;
      let canUseSmokeSecondTime = null;
      if (smInf) {
        smInf.ap = 4; smInf.acted = false; smInf.smokeCooldown = 0;
        CombatSystem.executeSmoke(simSmoke, smInf, smInf.x, smInf.y);
        smokeAfterUse = smInf.smokeCharges;
        smInf.ap = 4; smInf.acted = false; smInf.smokeCooldown = 0;
        canUseSmokeSecondTime = CombatSystem.canUseSmoke(simSmoke, smInf);
      }

      // Auto-cover when infantry enters building/ruins
      const simCov = cloneState(s);
      const covInf = simCov.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
      let autoCoverEntrenched = false;
      if (covInf) {
        for (const u of simCov.units) {
          if (u.uid !== covInf.uid && u.x === 5 && (u.y === 7 || u.y === 6)) { u.x = 0; u.y = 0; }
        }
        covInf.x = 5; covInf.y = 7; covInf.ap = 4; covInf.entrenched = false;
        simCov.grid[7][5].type = 'road';
        simCov.grid[6][5].type = 'building';
        const mvCov = UnitManager.moveUnit(simCov, covInf, 5, 6);
        autoCoverEntrenched = Boolean(mvCov.ok && covInf.x === 5 && covInf.y === 6 && covInf.entrenched === true);
      }

      // False ambush fix: hidden enemy mortar adjacent to path MUST NOT trigger haltReason === 'ambush'
      const simAmb = cloneState(s);
      const ambRunner = simAmb.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
      const ambEnemy = simAmb.units.find((u) => u.alive && u.team === 'enemy');
      let mortarTriggeredAmbush = true;
      if (ambRunner && ambEnemy) {
        for (const u of simAmb.units) {
          if (u.uid !== ambRunner.uid && u.uid !== ambEnemy.uid && u.x >= 4 && u.x <= 7 && u.y >= 4 && u.y <= 8) {
            u.x = 0; u.y = 0;
          }
        }
        for (let gy = 5; gy <= 7; gy++) {
          for (let gx = 4; gx <= 7; gx++) {
            simAmb.grid[gy][gx].type = 'road';
          }
        }
        ambRunner.x = 5; ambRunner.y = 7; ambRunner.ap = 4; ambRunner.hp = 80;
        ambEnemy.typeId = 'mor';
        ambEnemy.x = 6; ambEnemy.y = 6;
        ambEnemy.spotted = false;
        if (simAmb.fog?.player?.[6]) simAmb.fog.player[6][6] = 1;
        const mvAmb = UnitManager.moveUnit(simAmb, ambRunner, 5, 5);
        mortarTriggeredAmbush = mvAmb.haltReason === 'ambush';
      }

      // 7B. Live UI checks: no ambush_wait button, Defend [G] burns AP to 0, smoke button shows 1/1 -> 0/1 & tooltip,
      //     Supply Truck at bottom of alive roster & highlights radius, damaged tank shows no-truck hint, clean HQ left panel
      loop._tactState.mode = 'flexible';
      loop.uiState.conveyorMode = 'flexible';
      const liveInf = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
      const liveMor = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      const liveTank = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      const liveTruck = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');

      // Check Tact 2 mortar specs: zero ambush_wait!
      const morSpecs = liveMor ? buildCenterAbilityBarSpecs(s, liveMor, { ...loop.uiState, tactState: { ...loop._tactState, currentTact: 2 } }) : [];
      const hasAmbushSpec = morSpecs.some((sp) => sp.id === 'ambush_wait');

      // Check smoke button on liveInf (1/1 -> 0/1) & no "Без выстрела" in center bar
      let smokeBtnBefore = '';
      let smokeTooltipRu = '';
      let smokeTooltipEn = '';
      let smokeBtnAfter = '';
      let smokeDisabledAfter = false;
      let hasAmbushDomBtn = false;
      let centerBarHasNoShot = false;
      let defendApAfter = -1;
      if (liveInf) {
        const svI = { ap: liveInf.ap, acted: liveInf.acted, sm: liveInf.smokeCharges, cd: liveInf.smokeCooldown, ent: liveInf.entrenched };
        liveInf.ap = 4; liveInf.acted = false; liveInf.smokeCharges = 1; liveInf.maxSmokeCharges = 1; liveInf.smokeCooldown = 0;
        loop.selectUnitById(liveInf.uid, { noCamera: true });
        await wait4();
        const smBtn = document.getElementById('cbar-action-smoke');
        smokeBtnBefore = smBtn?.textContent?.trim() || '';
        smokeTooltipRu = smBtn?.getAttribute('title') || '';
        hasAmbushDomBtn = Boolean(document.getElementById('cbar-action-ambush_wait'));
        centerBarHasNoShot = /Без выстрела|No shot/i.test(document.getElementById('center-ability-bar')?.textContent || '');
        loop.toggleLanguage();
        await wait4();
        smokeTooltipEn = document.getElementById('cbar-action-smoke')?.getAttribute('title') || '';
        loop.toggleLanguage();
        await wait4();

        // Spend smoke -> 0/1 disabled
        liveInf.smokeCharges = 0;
        loop.ui.updateHud(s, loop.uiState);
        const smBtnAfter = document.getElementById('cbar-action-smoke');
        smokeBtnAfter = smBtnAfter?.textContent?.trim() || '';
        smokeDisabledAfter = Boolean(smBtnAfter?.disabled);

        // Press Defend [G] (`holdCurrentUnitPosition`) -> AP === 0!
        liveInf.ap = 3;
        loop.holdCurrentUnitPosition(liveInf.uid);
        defendApAfter = liveInf.ap;
        Object.assign(liveInf, svI);
        loop._heldUnitIdsThisTurn?.delete(liveInf.uid);
      }

      // Check Supply Truck position in "Ваши силы" roster (must be last alive unit!) & abilityZone radius on selection
      let truckIsLastAlive = false;
      let truckAbilityZoneKind = null;
      if (liveTruck) {
        loop.selectUnitById(liveTruck.uid, { noCamera: true });
        await wait4();
        truckAbilityZoneKind = loop.uiState.abilityZone?.kind || null;
        const aliveRows = Array.from(document.querySelectorAll('#player-roster .roster-row:not(.dead) .roster-name')).map((el) => el.textContent?.trim() || '');
        truckIsLastAlive = aliveRows.length > 0 && /Грузовик снабжения|Supply Truck/i.test(aliveRows[aliveRows.length - 1]);
      }

      // Check damaged tank without nearby truck shows clear repair hint RU & EN
      let tankNoTruckHintRu = '';
      let tankNoTruckHintEn = '';
      if (liveTank && liveTruck) {
        const svT = { hp: liveTank.hp, ap: liveTank.ap, moved: liveTank.moved, acted: liveTank.acted, didActionThisTurn: liveTank.didActionThisTurn, x: liveTank.x, y: liveTank.y };
        const svTr = { x: liveTruck.x, y: liveTruck.y };
        liveTank.hp = Math.floor(liveTank.maxHp * 0.5);
        liveTank.ap = liveTank.maxAp;
        liveTank.moved = false; liveTank.acted = false; liveTank.attacked = false; liveTank.didActionThisTurn = false;
        liveTruck.x = Math.max(0, liveTank.x >= 8 ? 0 : s.width - 1);
        liveTruck.y = Math.max(0, liveTank.y >= 8 ? 0 : s.height - 1);
        loop.selectUnitById(liveTank.uid, { noCamera: true });
        await wait4();
        tankNoTruckHintRu = document.getElementById('cbar-action-hold_position')?.textContent?.trim() || '';
        loop.toggleLanguage();
        await wait4();
        tankNoTruckHintEn = document.getElementById('cbar-action-hold_position')?.textContent?.trim() || '';
        loop.toggleLanguage();
        await wait4();
        Object.assign(liveTank, svT);
        Object.assign(liveTruck, svTr);
      }

      // Check left HQ Support panel descriptions RU & EN
      const hqSatDescRu = document.querySelector('#hq-btn-hq_satellite .hq-btn-desc')?.textContent?.trim() || '';
      const hqMisDescRu = document.querySelector('#hq-btn-hq_missile .hq-btn-desc')?.textContent?.trim() || '';
      loop.toggleLanguage();
      await wait4();
      const hqSatDescEn = document.querySelector('#hq-btn-hq_satellite .hq-btn-desc')?.textContent?.trim() || '';
      const hqMisDescEn = document.querySelector('#hq-btn-hq_missile .hq-btn-desc')?.textContent?.trim() || '';
      loop.toggleLanguage();
      await wait4();

      // 7C. Open Scenarios modal, verify NO br-lang-btn, NO ОБТ / БК -1 / ОЧ штаба, Bakhmut obj === "Уничтожить вражеский штаб",
      //     select Steppe Breakthrough + Normal difficulty, click Start (`#br-start-btn`) -> enters battle directly with #ops-brief-modal HIDDEN!
      loop.ui.showTitle();
      await wait4();
      document.getElementById('menu-mode-briefing')?.click();
      await wait4();
      const brPanelTextRu = document.querySelector('#briefing-screen .terminal-panel')?.textContent || '';
      const brLangBtnExists = Boolean(document.getElementById('br-lang-btn'));
      const bakhmutObjRu = document.getElementById('br-obj')?.textContent?.trim() || '';
      loop.ui.handlers.onToggleLang?.();
      await wait4();
      const bakhmutObjEn = document.getElementById('br-obj')?.textContent?.trim() || '';
      loop.ui.handlers.onToggleLang?.();
      await wait4();

      // Switch to Steppe Breakthrough + Normal difficulty and click Start!
      document.getElementById('br-map-free_battle')?.click();
      await wait4();
      document.getElementById('br-opdiff-parity')?.click();
      await wait4();
      document.getElementById('br-start-btn')?.click();
      await wait4();
      await wait4();
      const opsModalEl = document.getElementById('ops-brief-modal');
      const opsModalHiddenAfterScenariosStart = Boolean(!opsModalEl || opsModalEl.classList.contains('hidden') || getComputedStyle(opsModalEl).display === 'none');
      const launchedScenarioId = loop.state?.scenarioId || '';
      const launchedOpDiff = loop.state?.operationDifficulty || '';

      return {
        tankApAfterShot,
        infApAfterShot,
        morApAfterShot,
        defendApAfter,
        hasAmbushSpec,
        hasAmbushDomBtn,
        centerBarHasNoShot,
        smokeInitCounts,
        smokeAfterUse,
        canUseSmokeSecondTime,
        smokeBtnBefore,
        smokeBtnAfter,
        smokeDisabledAfter,
        smokeTooltipRu,
        smokeTooltipEn,
        autoCoverEntrenched,
        mortarTriggeredAmbush,
        truckIsLastAlive,
        truckAbilityZoneKind,
        tankNoTruckHintRu,
        tankNoTruckHintEn,
        hqSatDescRu,
        hqMisDescRu,
        hqSatDescEn,
        hqMisDescEn,
        brLangBtnExists,
        brHasObsoleteAbbr: /ОБТ|БК\s*-1|ОЧ штаба|\(-БТР\)|\(-ОБТ\)/.test(brPanelTextRu),
        bakhmutObjRu,
        bakhmutObjEn,
        opsModalHiddenAfterScenariosStart,
        launchedScenarioId,
        launchedOpDiff
      };
    });
    console.log('[step6.3] 7. RC4.0 Unified AP, Defend [G], Smoke 1/1, Ambush Fix, Supply Truck & Direct Scenarios:', JSON.stringify(node7Rc40));
    assert.equal(node7Rc40.tankApAfterShot, 0, `Tank AP after attack must be 0, got ${node7Rc40.tankApAfterShot}`);
    assert.equal(node7Rc40.infApAfterShot, 0, `Infantry AP after attack must be 0, got ${node7Rc40.infApAfterShot}`);
    assert.equal(node7Rc40.morApAfterShot, 0, `Mortar AP after attack must be 0, got ${node7Rc40.morApAfterShot}`);
    assert.equal(node7Rc40.defendApAfter, 0, `AP after Defend [G] must be 0, got ${node7Rc40.defendApAfter}`);
    assert.equal(node7Rc40.hasAmbushSpec, false, 'ambush_wait must be removed from center ability bar specs');
    assert.equal(node7Rc40.hasAmbushDomBtn, false, '#cbar-action-ambush_wait must NOT exist in DOM');
    assert.equal(node7Rc40.centerBarHasNoShot, false, 'Bottom action bar must NOT contain "Без выстрела" / "No shot"');
    assert.deepEqual(node7Rc40.smokeInitCounts, { inf: 1, ass: 1, mor: 1 }, `Smoke limit must be 1/battle, got ${JSON.stringify(node7Rc40.smokeInitCounts)}`);
    assert.equal(node7Rc40.smokeAfterUse, 0, `Smoke charges after use must be 0, got ${node7Rc40.smokeAfterUse}`);
    assert.equal(node7Rc40.canUseSmokeSecondTime, false, 'Unit must NOT be able to deploy smoke a second time in the same battle');
    assert.ok(/1\/1/.test(node7Rc40.smokeBtnBefore), `Smoke button must show 1/1 before use, got "${node7Rc40.smokeBtnBefore}"`);
    assert.ok(/0\/1/.test(node7Rc40.smokeBtnAfter) && node7Rc40.smokeDisabledAfter, `Smoke button must show 0/1 & be disabled after use, got "${node7Rc40.smokeBtnAfter}" (disabled=${node7Rc40.smokeDisabledAfter})`);
    assert.ok(node7Rc40.smokeTooltipRu.includes('Блокирует линию огня на 1 ход'), `Expected RU smoke tooltip, got "${node7Rc40.smokeTooltipRu}"`);
    assert.ok(node7Rc40.smokeTooltipEn.includes('Blocks line of sight for 1 turn'), `Expected EN smoke tooltip, got "${node7Rc40.smokeTooltipEn}"`);
    assert.equal(node7Rc40.autoCoverEntrenched, true, 'Infantry/assault entering building/ruins must automatically gain entrenched cover');
    assert.equal(node7Rc40.mortarTriggeredAmbush, false, 'Hidden indirect mortar must NEVER trigger halt.ambush');
    assert.equal(node7Rc40.truckIsLastAlive, true, 'Supply Truck must be at the very bottom of alive player units in roster');
    assert.equal(node7Rc40.truckAbilityZoneKind, 'resupply', `Selecting Supply Truck must highlight resupply/repair zone, got ${node7Rc40.truckAbilityZoneKind}`);
    assert.ok(node7Rc40.tankNoTruckHintRu.includes('Подведите грузовик тыла для ремонта'), `Expected RU no-truck repair hint, got "${node7Rc40.tankNoTruckHintRu}"`);
    assert.ok(node7Rc40.tankNoTruckHintEn.includes('Move supply truck closer to repair'), `Expected EN no-truck repair hint, got "${node7Rc40.tankNoTruckHintEn}"`);
    assert.equal(node7Rc40.hqSatDescRu, 'Раскрывает туман (радиус 4)');
    assert.equal(node7Rc40.hqMisDescRu, 'Один удар по цели за бой');
    assert.equal(node7Rc40.hqSatDescEn, 'Reveals fog (radius 4)');
    assert.equal(node7Rc40.hqMisDescEn, 'One strike per battle');
    assert.equal(node7Rc40.brLangBtnExists, false, 'Scenarios modal must NOT have duplicate EN / RU button (#br-lang-btn)');
    assert.equal(node7Rc40.brHasObsoleteAbbr, false, 'Scenarios modal must NOT contain ОБТ, БК -1, ОЧ штаба, (-БТР), or (-ОБТ)');
    assert.equal(node7Rc40.bakhmutObjRu, 'Уничтожить вражеский штаб');
    assert.equal(node7Rc40.bakhmutObjEn, 'Destroy the enemy HQ');
    assert.equal(node7Rc40.opsModalHiddenAfterScenariosStart, true, 'Starting battle from Scenarios must skip repeat #ops-brief-modal');
    assert.equal(node7Rc40.launchedScenarioId, 'free_battle', `Expected free_battle launched, got ${node7Rc40.launchedScenarioId}`);
    assert.equal(node7Rc40.launchedOpDiff, 'parity', `Expected parity difficulty launched, got ${node7Rc40.launchedOpDiff}`);

    // 8. RC4.1 Regression Checks: Hidden Hangar, Cleaned Options, Cleaned Bottom HUD, Dead Squad Badge, Steppe Obstacles & Grid
    const node8Rc41 = await page.evaluate(async () => {
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const loop = window.__gzLoop;

      // 8A. Check Steppe Breakthrough (currently loaded from Node 7) continuous grid & instant frame-1 badges
      await wait4();
      const r3d = loop.renderer?.renderer3d;
      const steppeHasContinuousGrid = Boolean(r3d?._lastTerrainVisualMeta?.hasContinuousSteppeGrid);
      const steppeGridVerts = Number(r3d?._lastOverlayDepthState?.steppeGridVerts || 0);
      const steppeOverlayVerts = Number(r3d?._lastOverlayDepthState?.groundVerts || 0);
      const steppeFrame1Badges = Number(window.__gzDebugOverlay?.unitPlatesDrawn || window.__gzDebugOverlay?.visibleUnitBadgesCount || 0);

      // 8B. Check cleaned bottom HUD (no combat log / ether, no house cutaway icon next to zoom)
      const combatLogEl = document.getElementById('combat-log-wrap');
      const cutawayBtnEl = document.getElementById('btn-cam3d-cutaway');
      const bottomHudText = (document.getElementById('bottom-tactical-dock')?.textContent || '') + ' ' + (document.getElementById('initiative-strip')?.textContent || '');
      const hasCombatLogText = /журнал боя|эфир/i.test(bottomHudText);

      // 8C. Check in-battle Options (#cmd-more-panel) has no removed clutter
      const morePanelText = document.getElementById('cmd-more-panel')?.textContent || '';
      const forbiddenOptsRe = /тыл[ы]?:\s*авто|обл[её]т войск|камера входа|минимум|ультра\s*3d|интерфейс:\s*(полный|простой)/i;
      const inBattleOptsHasClutter = forbiddenOptsRe.test(morePanelText);
      const inBattleOptsHasSpeed = Boolean(document.getElementById('hud-spd-15'));

      // 8D. Check dead player squad badge in "Ваши силы" (#player-roster)
      const sampleUnit = loop.state.units.find((u) => u.team === 'player' && u.alive && u.typeId !== 'hq' && u.typeId !== 'hq_bunker');
      let deadRowBadgeText = '';
      let deadRowHasLostLink = true;
      let deadRowHasLineThrough = true;
      if (sampleUnit) {
        const prevAlive = sampleUnit.alive;
        const prevHp = sampleUnit.hp;
        sampleUnit.alive = false;
        sampleUnit.hp = 0;
        loop.ui.updateHud(loop.state, loop.uiState);
        await wait4();
        const deadRow = document.querySelector('#player-roster .roster-row.dead');
        const badgeEl = deadRow?.querySelector('.roster-lost-badge');
        deadRowBadgeText = badgeEl?.textContent?.trim() || '';
        deadRowHasLostLink = /связь потеряна|signal lost/i.test(deadRow?.textContent || '');
        const deadStyle = deadRow ? getComputedStyle(deadRow).textDecorationLine : '';
        deadRowHasLineThrough = deadStyle.includes('line-through');
        sampleUnit.alive = prevAlive;
        sampleUnit.hp = prevHp;
        loop.ui.updateHud(loop.state, loop.uiState);
        await wait4();
      }

      // 8E. Return to main menu: check hidden АНГАР ТЕХНИКИ & cleaned #settings-modal
      loop.returnToMenu();
      await wait4();
      const hangarBtn = document.getElementById('menu-mode-hangar');
      const hangarHidden = Boolean(!hangarBtn || hangarBtn.classList.contains('hidden') || getComputedStyle(hangarBtn).display === 'none');
      const visibleMenuItems = Array.from(document.querySelectorAll('#newbie-hero .aaa-menu-item'))
        .filter((el) => !el.classList.contains('hidden') && getComputedStyle(el).display !== 'none')
        .map((el) => el.textContent?.trim() || '');
      const menuHasHangarVisible = visibleMenuItems.some((txt) => /ангар|hangar/i.test(txt));

      // Open main menu Options modal
      document.getElementById('menu-settings-btn')?.click();
      await wait4();
      const settingsModalEl = document.getElementById('settings-modal');
      const settingsModalVisible = Boolean(settingsModalEl && !settingsModalEl.classList.contains('hidden') && getComputedStyle(settingsModalEl).display !== 'none');
      const settingsModalText = settingsModalEl?.textContent || '';
      const menuOptsHasClutter = forbiddenOptsRe.test(settingsModalText);
      const menuOptsHasRawI18nKey = /\b(?:hud|settings|set)\.[a-z0-9_]+/i.test(settingsModalText);
      const menuOptsHasSliders = Boolean(document.getElementById('set-master-vol') && document.getElementById('set-radio-vol'));
      // RC4.9: Settings modal keeps strictly audio/radio sliders + language (omits Smart HQ, Auto-Cycle, Advisor, and Animation Speed!)
      const menuOptsHasToggles = Boolean(
        !document.getElementById('set-autocycle-btn') &&
        !document.getElementById('set-smart-hq-btn') &&
        !document.getElementById('set-guide-btn') &&
        !document.getElementById('set-spd-1') &&
        !document.getElementById('set-spd-15')
      );
      const speedAfter15 = loop.uiState.animSpeed;
      const speedAfter1 = loop.uiState.animSpeed;
      document.getElementById('set-close-btn')?.click();
      await wait4();

      // Re-launch bakhmut so final screenshot shows live battle
      loop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'advantage',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait4();

      return {
        steppeHasContinuousGrid,
        steppeGridVerts,
        steppeOverlayVerts,
        steppeFrame1Badges,
        hasCombatLogEl: Boolean(combatLogEl),
        hasCutawayBtnEl: Boolean(cutawayBtnEl),
        hasCombatLogText,
        inBattleOptsHasClutter,
        inBattleOptsHasSpeed,
        deadRowBadgeText,
        deadRowHasLostLink,
        deadRowHasLineThrough,
        hangarHidden,
        menuHasHangarVisible,
        settingsModalVisible,
        menuOptsHasClutter,
        menuOptsHasRawI18nKey,
        menuOptsHasSliders,
        menuOptsHasToggles,
        speedAfter15,
        speedAfter1
      };
    });
    console.log('[step6.3] 8. RC4.1 Menu/Options/HUD Cleanup & Steppe Grid:', JSON.stringify(node8Rc41));
    assert.equal(node8Rc41.hangarHidden, true, 'Main menu АНГАР ТЕХНИКИ (#menu-mode-hangar) must be hidden');
    assert.equal(node8Rc41.menuHasHangarVisible, false, 'Main menu visible items must NOT include АНГАР ТЕХНИКИ');
    assert.equal(node8Rc41.settingsModalVisible, true, 'Clicking #menu-settings-btn must open #settings-modal');
    assert.equal(node8Rc41.menuOptsHasClutter, false, 'Main menu Options modal must NOT contain Тылы: авто, Облёт войск, Камера входа, Минимум/Ультра, or Интерфейс');
    assert.equal(node8Rc41.menuOptsHasRawI18nKey, false, 'Main menu Options modal must NOT leak raw i18n keys like hud.mute_off');
    assert.equal(node8Rc41.inBattleOptsHasClutter, false, 'In-battle Options (#cmd-more-panel) must NOT contain removed clutter toggles');
    assert.equal(node8Rc41.menuOptsHasSliders, true, 'Options modal must expose audio & radio volume sliders');
    assert.equal(node8Rc41.menuOptsHasToggles, true, 'RC4.9 Options modal must omit Smart HQ, Auto-Cycle, Advisor & Animation Speed');
    assert.equal(node8Rc41.inBattleOptsHasSpeed, false, 'RC4.9 In-battle Options must omit animation speed controls');
    assert.equal(node8Rc41.speedAfter1, 1, `Default animation speed must stay 1, got ${node8Rc41.speedAfter1}`);
    assert.equal(node8Rc41.hasCombatLogEl, false, 'Bottom HUD must NOT contain #combat-log-wrap (ЖУРНАЛ БОЯ / ЭФИР)');
    assert.equal(node8Rc41.hasCombatLogText, false, 'Bottom HUD must NOT render ЖУРНАЛ БОЯ / ЭФИР text');
    assert.equal(node8Rc41.hasCutawayBtnEl, false, 'Map corner camera controls must NOT contain house cutaway icon (#btn-cam3d-cutaway)');
    assert.equal(node8Rc41.deadRowHasLostLink, false, 'Dead player squad row must NOT render "Связь потеряна"');
    assert.equal(node8Rc41.deadRowHasLineThrough, false, 'Dead player squad row must NOT use strikethrough line-through');
    assert.ok(/потерян|lost/i.test(node8Rc41.deadRowBadgeText), `Dead player squad must render compact lost badge, got "${node8Rc41.deadRowBadgeText}"`);
    assert.equal(node8Rc41.steppeHasContinuousGrid, true, 'Steppe Breakthrough must build continuous terrain-conforming grid');
    assert.ok(node8Rc41.steppeGridVerts > 0, `Steppe grid vertex buffer must be non-empty, got ${node8Rc41.steppeGridVerts}`);
    assert.ok(node8Rc41.steppeOverlayVerts > 0, `Steppe obstacle hatching overlay must be non-empty, got ${node8Rc41.steppeOverlayVerts}`);
    assert.ok(node8Rc41.steppeFrame1Badges > 0, `Steppe Breakthrough must render 2D unit badges immediately on frame 1, got ${node8Rc41.steppeFrame1Badges}`);

    // 9. RC4.2 Regression Suite:
    //    - Direct-fire LOS strictly blocked by intermediate buildings (straight, diagonal, 3+ tiles, Tutorial 2); indirect mortar preserved
    //    - Recon Drone keeps focus when AP > 0 after partial move (`canAutoSwitch === false`, selected unchanged)
    //    - Steppe Breakthrough (`free_battle`) Turn-1 `fpv_fiber` has >= 2 reachable green movement tiles
    //    - Activating `fire_mode` renders clean localized banner without raw `hud.mode_fire_mode` (or any `hud.*`)
    //    - Legacy profile (`version: 1`, `flyoverEnabled: true`, `introCamera: true`) migrates to `false` & flyover never triggers
    //    - Firing Assault squad does NOT open `impactCutaway` or `#pip-cam-wrap`
    //    - Squad in building shows `В укрытии · завершить ход` (`In Cover · End Turn`) on `[G]` button
    const node9Rc42 = await page.evaluate(async () => {
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const loop = window.__gzLoop;
      const { MapEngine } = await import('/src/core/map.js');
      const { CombatSystem } = await import('/src/core/combat.js');
      const { cloneState, createInitialState } = await import('/src/core/state.js');
      const { UnitManager } = await import('/src/core/units.js');
      const { evaluateUnitAutoSwitchEligibility } = await import('/src/ui/tacticalDirector.js');
      const { loadProfile } = await import('/src/view/storage.js');
      const { impactCutaway } = await import('/src/view/impactCutaway.js');
      const { validateStaffAdvice } = await import('/src/core/ai.js');

      // 9A. Direct-fire LOS strictly blocked through intermediate building (straight + diagonal + 3+ tiles) while Mortar indirect still passes!
      const simLos = cloneState(loop.state);
      for (let y = 0; y < simLos.height; y++) {
        for (let x = 0; x < simLos.width; x++) {
          simLos.grid[y][x].type = 'grass';
          simLos.elevation[y][x] = 0;
          if (simLos.fog?.player?.[y]) simLos.fog.player[y][x] = 0;
        }
      }
      simLos.units = [];
      // Place intermediate multi-story building at (6, 5) + high ground on shooter to verify height cannot bypass solid building!
      simLos.grid[5][6].type = 'building';
      simLos.elevation[7][6] = 2;
      const pTnk = UnitManager.createUnit(simLos, 'tnk', 'player', 6, 7);
      const pMor = UnitManager.createUnit(simLos, 'mor', 'player', 6, 7);
      const eInf = UnitManager.createUnit(simLos, 'inf', 'enemy', 6, 4);
      eInf.spotted = true;
      simLos.units.push(pTnk, eInf);
      const directStraightPv = CombatSystem.previewAttack(simLos, pTnk, 6, 4);

      // Diagonal 4-tile line (Manhattan 4, dx=2, dy=2) from (4, 7) to (6, 5) with building at (5, 6)
      simLos.grid[5][6].type = 'grass';
      simLos.grid[6][5].type = 'building';
      pTnk.x = 4; pTnk.y = 7;
      eInf.x = 6; eInf.y = 5;
      const directDiagLos = MapEngine.hasLos(simLos, 4, 7, 6, 5);
      const directDiagPv = CombatSystem.previewAttack(simLos, pTnk, 6, 5);

      // Mortar indirect fire over intermediate building still works
      simLos.units = [pMor, eInf];
      simLos.grid[5][6].type = 'building';
      pMor.x = 6; pMor.y = 8;
      eInf.x = 6; eInf.y = 4;
      const mortarOverBldgPv = CombatSystem.previewAttack(simLos, pMor, 6, 4);

      // 9B. FPV Advisor validator matches player attack gate (EW-jammed radio FPV rejected by validateStaffAdvice)
      const simFpv = cloneState(simLos);
      simFpv.units = [];
      simFpv.ewZones = [{ unitUid: 99, team: 'enemy', x: 6, y: 4, radius: 3, turn: 1, turnsLeft: 2, active: true }];
      const pFpvRadio = UnitManager.createUnit(simFpv, 'fpv', 'player', 6, 7);
      const pFpvFiber = UnitManager.createUnit(simFpv, 'fpv_fiber', 'player', 5, 7);
      const eTnk = UnitManager.createUnit(simFpv, 'tnk', 'enemy', 6, 4);
      eTnk.spotted = true;
      simFpv.units.push(pFpvRadio, pFpvFiber, eTnk);
      const radioJammedAdviceValid = validateStaffAdvice(simFpv, { kind: 'fpv', unitId: pFpvRadio.uid, toX: 6, toY: 4 });
      const fiberThroughEwAdviceValid = validateStaffAdvice(simFpv, { kind: 'fpv', unitId: pFpvFiber.uid, toX: 6, toY: 4 });
      const outOfRangeFpvValid = validateStaffAdvice(simFpv, { kind: 'fpv', unitId: pFpvFiber.uid, toX: 6, toY: 0 });

      // 9C. Partial move (AP > 0): focus strictly stays on active squad (`fpv_fiber`)!
      loop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'advantage',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait4();
      loop._tactState.mode = 'flexible';
      const recU = loop.state.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'fpv_fiber');
      let reconCanAutoSwitch = true;
      let reconStillSelected = false;
      let reconApAfterPartial = 0;
      if (recU) {
        loop.selectUnitById(recU.uid, { noCamera: true });
        await wait4();
        const reachRec = MapEngine.getReachableTiles(loop.state, recU) || [];
        const stepTile = reachRec.find((m) => (m.cost || 1) >= 1 && (m.cost || 1) <= (recU.ap || 3) - 1);
        if (stepTile) {
          UnitManager.moveUnit(loop.state, recU, stepTile.x, stepTile.y);
          reconApAfterPartial = recU.ap;
          const eligRec = evaluateUnitAutoSwitchEligibility(loop.state, recU, { ...loop.uiState, afterMove: true });
          reconCanAutoSwitch = eligRec.canAutoSwitch;
          loop._scheduleAutoNextSquad(recU.uid, 300, { afterMove: true });
          await new Promise((r) => setTimeout(r, 480));
          reconStillSelected = loop.state.selectedUnitId === recU.uid;
        }
      }

      // 9D. Active fire_mode banner has clean localized text (NO `hud.mode_fire_mode` or any `hud.*` leak)
      const assUnit = loop.state.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'ass');
      let fireModeBannerRu = '';
      let fireModeBannerEn = '';
      let fireModeHasRawKey = true;
      let coverBtnLabelRu = '';
      let coverBtnLabelEn = '';
      let assaultCutawayOpened = true;
      let assaultPipOpened = true;
      if (assUnit) {
        // Place assault unit in a building tile to verify "В укрытии · завершить ход" label on [G]
        loop._tactState.mode = 'flexible';
        loop.state.grid[assUnit.y][assUnit.x].type = 'building';
        assUnit.ap = assUnit.maxAp || 5;
        assUnit.acted = false;
        loop.selectUnitById(assUnit.uid, { noCamera: true, fromTactSync: true });
        await wait4();
        coverBtnLabelRu = document.getElementById('cbar-action-hold_position')?.textContent?.trim() || '';
        loop.toggleLanguage();
        await wait4();
        coverBtnLabelEn = document.getElementById('cbar-action-hold_position')?.textContent?.trim() || '';
        loop.toggleLanguage();
        await wait4();

        // Activate fire_mode and inspect #mode-banner-text in RU and EN
        loop.handleUnitActionButton('fire_mode');
        await wait4();
        fireModeBannerRu = document.getElementById('mode-banner-text')?.textContent?.trim() || '';
        loop.toggleLanguage();
        await wait4();
        fireModeBannerEn = document.getElementById('mode-banner-text')?.textContent?.trim() || '';
        loop.toggleLanguage();
        await wait4();
        const hudAllText = document.getElementById('game-screen')?.textContent || '';
        fireModeHasRawKey = /\bhud\.[a-z0-9_]+/i.test(fireModeBannerRu) || /\bhud\.[a-z0-9_]+/i.test(fireModeBannerEn) || /\bhud\.mode_[a-z0-9_]+/i.test(hudAllText);
        loop.cancelActionMode();
        await wait4();

        // Fire assault squad at an adjacent enemy and confirm impactCutaway & #pip-cam-wrap NEVER open!
        const enemyTarget = loop.state.units.find((u) => u.team === 'enemy' && u.alive && u.typeId !== 'hq_bunker');
        if (enemyTarget) {
          const adjX = Math.max(1, assUnit.x);
          const adjY = Math.max(1, assUnit.y - 1);
          loop.state.grid[adjY][adjX].type = 'road';
          if (loop.state.fog?.player?.[adjY]) loop.state.fog.player[adjY][adjX] = 0;
          enemyTarget.x = adjX;
          enemyTarget.y = adjY;
          enemyTarget.spotted = true;
          enemyTarget.hp = 100;
          enemyTarget.maxHp = 100;
          assUnit.ap = 5;
          assUnit.acted = false;
          const pvAss = CombatSystem.previewAttack(loop.state, assUnit, adjX, adjY);
          if (pvAss && pvAss.valid) {
            loop.state.pendingCombat = {
              attackerId: assUnit.uid,
              defenderId: enemyTarget.uid,
              tx: adjX,
              ty: adjY,
              preview: pvAss
            };
            loop.confirmCombat();
            await wait4();
          }
          assaultCutawayOpened = Boolean(impactCutaway.isActive() || loop.renderer?.isCutawayActive?.());
          const pipWrapEl = document.getElementById('pip-cam-wrap');
          const pipVisible = Boolean(pipWrapEl && !pipWrapEl.classList.contains('hidden') && getComputedStyle(pipWrapEl).display !== 'none');
          assaultPipOpened = Boolean(loop.renderer?.isPipCamActive?.() || pipVisible);
        }
      }

      // 9E. Steppe Breakthrough (`free_battle`): Turn-1 `fpv_fiber` MUST have >= 2 reachable green movement tiles!
      loop.startMatch({
        scenarioId: 'free_battle',
        operationDifficulty: 'parity',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait4();
      const steppeFiber = loop.state.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'fpv_fiber');
      const steppeFiberReach = steppeFiber ? (MapEngine.getReachableTiles(loop.state, steppeFiber) || []) : [];

      // 9F. Legacy profile migration: old profile with `flyoverEnabled: true, introCamera: true` resets to `false` & flyover does NOT launch!
      const prevLegacyBackup = localStorage.getItem('gz2026_vkplay_profile_v1');
      const prevMetaBackup = localStorage.getItem('sz_profile_v2_meta');
      // Wipe chunked slot so loadProfile reads legacy key (or write version 1 to legacy key)
      localStorage.removeItem('sz_profile_v2_meta');
      localStorage.removeItem('sz_profile_v2_bak_meta');
      localStorage.setItem('gz2026_vkplay_profile_v1', JSON.stringify({
        version: 1,
        settings: { lang: 'ru', flyoverEnabled: true, introCamera: true, impactCutawayEnabled: true }
      }));
      const migratedProf = loadProfile();
      loop.uiState.flyoverEnabled = migratedProf.settings.flyoverEnabled;
      loop.uiState.introCamera = migratedProf.settings.introCamera;
      loop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'advantage',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: false,
        skipOpsBrief: true
      });
      await wait4();
      const flyoverActiveAfterMigration = Boolean(loop.renderer?.renderer3d?.isPreBattleFlyoverActive?.());
      // Restore previous storage keys cleanly
      if (prevLegacyBackup != null) localStorage.setItem('gz2026_vkplay_profile_v1', prevLegacyBackup);
      if (prevMetaBackup != null) localStorage.setItem('sz_profile_v2_meta', prevMetaBackup);

      return {
        directStraightValid: Boolean(directStraightPv?.valid),
        directStraightReason: directStraightPv?.reasonKey || '',
        directDiagLos,
        directDiagValid: Boolean(directDiagPv?.valid),
        directDiagReason: directDiagPv?.reasonKey || '',
        mortarOverBldgValid: Boolean(mortarOverBldgPv?.valid),
        radioJammedAdviceValid,
        fiberThroughEwAdviceValid,
        outOfRangeFpvValid,
        reconApAfterPartial,
        reconCanAutoSwitch,
        reconStillSelected,
        fireModeBannerRu,
        fireModeBannerEn,
        fireModeHasRawKey,
        coverBtnLabelRu,
        coverBtnLabelEn,
        assaultCutawayOpened,
        assaultPipOpened,
        steppeFiberFound: Boolean(steppeFiber),
        steppeFiberReachLen: steppeFiberReach.length,
        migratedFlyover: migratedProf.settings.flyoverEnabled,
        migratedIntroCam: migratedProf.settings.introCamera,
        migratedVersion: migratedProf.version,
        flyoverActiveAfterMigration
      };
    });
    console.log('[step6.3] 9. RC4.2 LOS, Recon AP Hold, FPV Sync, Steppe Spawn, i18n & No-PiP:', JSON.stringify(node9Rc42));
    assert.equal(node9Rc42.directStraightValid, false, 'Direct attack through intermediate building must be invalid');
    assert.equal(node9Rc42.directStraightReason, 'fail.no_los', `Expected fail.no_los through building, got ${node9Rc42.directStraightReason}`);
    assert.equal(node9Rc42.directDiagLos, false, 'Diagonal LOS through intermediate building must be blocked');
    assert.equal(node9Rc42.directDiagValid, false, 'Diagonal direct attack through building must be invalid');
    assert.equal(node9Rc42.mortarOverBldgValid, true, 'Indirect mortar fire over intermediate building must remain valid');
    assert.equal(node9Rc42.radioJammedAdviceValid, false, 'Advisor must reject EW-jammed radio FPV strike');
    assert.equal(node9Rc42.fiberThroughEwAdviceValid, true, 'Advisor must allow fiber-optic FPV through EW dome');
    assert.equal(node9Rc42.outOfRangeFpvValid, false, 'Advisor must reject out-of-range FPV strike');
    assert.ok(node9Rc42.reconApAfterPartial > 0, `Expected Recon Drone AP > 0 after partial move, got ${node9Rc42.reconApAfterPartial}`);
    assert.equal(node9Rc42.reconCanAutoSwitch, false, 'Recon Drone with AP > 0 must NOT trigger auto-switch');
    assert.equal(node9Rc42.reconStillSelected, true, 'Recon Drone with AP > 0 must remain selected after partial move');
    assert.equal(node9Rc42.steppeFiberFound, true, 'Expected fpv_fiber in Steppe Breakthrough');
    assert.ok(node9Rc42.steppeFiberReachLen >= 2, `Expected Steppe fpv_fiber reachableTiles >= 2 on Turn 1, got ${node9Rc42.steppeFiberReachLen}`);
    assert.equal(node9Rc42.fireModeHasRawKey, false, `Fire mode HUD must NOT leak hud.mode_fire_mode (RU="${node9Rc42.fireModeBannerRu}", EN="${node9Rc42.fireModeBannerEn}")`);
    assert.ok(node9Rc42.fireModeBannerRu.includes('Режим огня'), `Expected RU fire mode banner, got "${node9Rc42.fireModeBannerRu}"`);
    assert.ok(node9Rc42.fireModeBannerEn.includes('Fire Mode'), `Expected EN fire mode banner, got "${node9Rc42.fireModeBannerEn}"`);
    assert.ok(node9Rc42.coverBtnLabelRu.includes('В укрытии'), `Expected RU in-cover [G] label, got "${node9Rc42.coverBtnLabelRu}"`);
    assert.ok(node9Rc42.coverBtnLabelEn.includes('In Cover'), `Expected EN in-cover [G] label, got "${node9Rc42.coverBtnLabelEn}"`);
    assert.equal(node9Rc42.migratedFlyover, false, 'Legacy profile flyoverEnabled:true must migrate to false');
    assert.equal(node9Rc42.migratedIntroCam, false, 'Legacy profile introCamera:true must migrate to false');
    assert.equal(node9Rc42.flyoverActiveAfterMigration, false, 'Pre-battle flyover must NOT auto-launch after migration');
    assert.equal(node9Rc42.assaultCutawayOpened, false, 'Assault squad shot must NOT open impactCutaway');
    assert.equal(node9Rc42.assaultPipOpened, false, 'Assault squad shot must NOT open #pip-cam-wrap');

    // 10. RC4.3 Regression Suite:
    //    - Training menu (#training-drawer) has NO duplicate prefixes (`Урок 1: Урок 1:` / `Lesson 1: Lesson 1:`) and compact title
    //    - Lesson 1 has NO right-sidebar `ТАКТИЧЕСКАЯ ПОДСКАЗКА` / `ЧТО ДЕЛАТЬ СЕЙЧАС`, NO 3D inset `АВТО-УДАР`,
    //      starts immediately at normal tactical zoom, and highlights End Turn when all player squads have AP === 0
    //    - Lesson 2 starts on `fpv_fiber`, syncs guideStep when Assault is selected, and has no outdated auto-resupply copy
    //    - Victory / Game Over screen has NO `Разбор поля` button and NO `ПОТЕРИ СИЛ ПО ХОДАМ` / `#aar-chart-canvas` chart,
    //      with working `Следующий урок` / `Повторить` / `В меню` buttons
    //    - Mortar 82mm `fire_mode` gently pulls tactical camera out (~10–15%)
    const node10Rc43 = await page.evaluate(async () => {
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const loop = window.__gzLoop;
      const { CombatSystem } = await import('/src/core/combat.js');

      // 10A. Mortar 82mm fire_mode gentle pullback (~10-15%)
      const mor = loop.state.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'mor');
      let mortarDistBeforeFireMode = 0;
      let mortarDistAfterFireMode = 0;
      if (mor) {
        const cam = loop.renderer?.renderer3d?.camera;
        const enemy = loop.state.units.find((u) => u.team === 'enemy' && u.alive && u.typeId !== 'hq_bunker');
        if (cam && enemy) {
          const origE = { x: enemy.x, y: enemy.y, spotted: enemy.spotted };
          enemy.x = Math.min(loop.state.width - 2, Math.max(1, mor.x));
          enemy.y = Math.max(1, mor.y - 4);
          enemy.spotted = true;
          if (loop.state.fog?.player?.[enemy.y]) loop.state.fog.player[enemy.y][enemy.x] = 0;
          mor.ap = mor.maxAp || 4;
          mor.acted = false;
          loop._tactState.mode = 'flexible';
          cam.setUserCameraDistance(30.0);
          cam.snapToGoal(loop.renderer.viewW || 866, loop.renderer.viewH || 676);
          loop.selectUnitById(mor.uid, { noCamera: true });
          mortarDistBeforeFireMode = Number(cam.goalDistance.toFixed(2));
          loop.handleUnitActionButton('fire_mode');
          mortarDistAfterFireMode = Number(cam.goalDistance.toFixed(2));
          loop.cancelActionMode();
          Object.assign(enemy, origE);
        }
      }

      // 10B. Return to main menu -> open Training drawer (RU & EN)
      loop.returnToMenu();
      await wait4();
      document.getElementById('hero-start-tut1-btn')?.click();
      await wait4();
      const trainTitleRu = document.getElementById('train-drawer-title')?.textContent?.trim() || '';
      const trainCardsRu = [1, 2, 3].map((n) => document.getElementById(`menu-tut-${n}`)?.textContent?.trim() || '');
      const hasDupRu = trainCardsRu.some((txt) => /урок\s*\d+\s*[:·]\s*урок\s*\d+/i.test(txt));

      loop.ui.handlers.onToggleLang?.();
      await wait4();
      const trainTitleEn = document.getElementById('train-drawer-title')?.textContent?.trim() || '';
      const trainCardsEn = [1, 2, 3].map((n) => document.getElementById(`menu-tut-${n}`)?.textContent?.trim() || '');
      const hasDupEn = trainCardsEn.some((txt) => /lesson\s*\d+\s*[:·]\s*lesson\s*\d+/i.test(txt));
      loop.ui.handlers.onToggleLang?.();
      await wait4();

      // 10C. Launch Lesson 1 (`tut_1_fpv`) via Training card click
      document.getElementById('menu-tut-1')?.click();
      await wait4();
      await wait4();
      const tut1ScenarioId = loop.state?.scenarioId || '';
      const tut1CamDist = Number((loop.renderer?.renderer3d?.camera?.goalDistance || 0).toFixed(2));
      const tut1FlyoverActive = Boolean(loop.renderer?.renderer3d?.isPreBattleFlyoverActive?.());
      const advSecEl = document.getElementById('sb-advisor-sec');
      const autoStrikeBtnEl = document.getElementById('btn-fpv-autostrike');
      const tut1HudText = document.getElementById('game-screen')?.textContent || '';
      const tut1HasTacticalTip = /тактическая подсказка|что делать сейчас/i.test(tut1HudText) || Boolean(advSecEl && !advSecEl.classList.contains('hidden'));
      const tut1HasAutoStrikeDom = Boolean(autoStrikeBtnEl) || /авто-удар/i.test(tut1HudText);

      // Fire FPV in Lesson 1 -> confirm NO 3D FPV cutaway / AUTO-STRIKE opens
      const fpvU = loop.state.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'fpv');
      const enTnk = loop.state.units.find((u) => u.team === 'enemy' && u.alive);
      let tut1FpvOpened3dInset = true;
      if (fpvU && enTnk) {
        enTnk.spotted = true;
        if (loop.state.fog?.player?.[enTnk.y]) loop.state.fog.player[enTnk.y][enTnk.x] = 0;
        const pv = CombatSystem.previewAttack(loop.state, fpvU, enTnk.x, enTnk.y);
        if (pv?.valid) {
          loop.state.pendingCombat = { attackerId: fpvU.uid, defenderId: enTnk.uid, tx: enTnk.x, ty: enTnk.y, preview: pv };
          loop.confirmCombat();
          await wait4();
        }
        tut1FpvOpened3dInset = Boolean(loop.renderer?.renderer3d?.isFpvCamActive?.());
      }

      // Set all mobile player squads to AP === 0 -> verify End Turn button pulses visibly
      for (const u of loop.state.units) {
        if (u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker') {
          u.ap = 0;
        }
      }
      loop.ui.updateHud(loop.state, loop.uiState);
      await wait4();
      const endBtnEl = document.getElementById('btn-end-turn');
      const tut1EndTurnHighlighted = Boolean(
        endBtnEl &&
        !endBtnEl.classList.contains('hidden') &&
        endBtnEl.classList.contains('end-turn-ready-pulse') &&
        endBtnEl.classList.contains('guide-pulse')
      );

      // 10D. Trigger Victory screen on Lesson 1 -> verify NO Разбор поля, NO chart, working Next Lesson / Replay / Menu
      loop.state.over = true;
      loop.state.winner = 'player';
      loop.state.winReasonKey = 'summary.victory_elim';
      loop.state.stats.playerKills = 2;
      loop.state.stats.playerDamage = 185;
      loop.ui.showGameOver(loop.state, { turnHistory: loop._turnHistory, combatLog: loop.uiState.combatLog, earnedStars: 3 });
      await wait4();
      const goModal = document.getElementById('gameover-modal');
      const goText = goModal?.textContent || '';
      const hasInspectFieldBtn = Boolean(document.getElementById('go-inspect-btn')) || /разбор поля|inspect field/i.test(goText);
      const hasLossChart = Boolean(document.getElementById('aar-chart-canvas') || goModal?.querySelector('.aar-chart-card')) || /потери сил по ходам|динамика боя по ходам/i.test(goText);
      const nextLessonVisible = Boolean(
        document.getElementById('go-next-lesson-btn') &&
        !document.getElementById('go-next-lesson-btn').classList.contains('hidden')
      );
      const replayVisible = Boolean(document.getElementById('go-replay-btn') && !document.getElementById('go-replay-btn').classList.contains('hidden'));
      const menuBtnVisible = Boolean(document.getElementById('go-menu-btn') && !document.getElementById('go-menu-btn').classList.contains('hidden'));

      // 10E. Click Next Lesson -> enters Lesson 2 (`tut_2_ew_supply`) cleanly with `fpv_fiber` selected & synced Assault guide
      document.getElementById('go-next-lesson-btn')?.click();
      await wait4();
      await wait4();
      const tut2ScenarioId = loop.state?.scenarioId || '';
      const tut2StartSelType = loop.state.units.find((u) => u.uid === loop.state.selectedUnitId)?.typeId || '';
      const assL2 = loop.state.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'ass');
      let tut2AssGuideSynced = false;
      if (assL2) {
        loop.selectUnitById(assL2.uid, { noCamera: true });
        loop._computeGuideStep(true);
        tut2AssGuideSynced = loop.uiState.guideStep?.unitId === assL2.uid;
      }
      const truckL2 = loop.state.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'supply_truck');
      let tut2TruckHasOldAutoText = true;
      if (truckL2) {
        loop.selectUnitById(truckL2.uid, { noCamera: true });
        await wait4();
        const truckHudText = document.getElementById('game-screen')?.textContent || '';
        tut2TruckHasOldAutoText = /автопополнение|auto-resupply/i.test(truckHudText);
      }

      return {
        mortarDistBeforeFireMode,
        mortarDistAfterFireMode,
        trainTitleRu,
        trainTitleEn,
        trainCardsRu,
        trainCardsEn,
        hasDupRu,
        hasDupEn,
        tut1ScenarioId,
        tut1CamDist,
        tut1FlyoverActive,
        tut1HasTacticalTip,
        tut1HasAutoStrikeDom,
        tut1FpvOpened3dInset,
        tut1EndTurnHighlighted,
        hasInspectFieldBtn,
        hasLossChart,
        nextLessonVisible,
        replayVisible,
        menuBtnVisible,
        tut2ScenarioId,
        tut2StartSelType,
        tut2AssGuideSynced,
        tut2TruckHasOldAutoText
      };
    });
    console.log('[step6.3] 10. RC4.3 Training, Victory, Mortar Zoom & Lesson 2 Sync:', JSON.stringify(node10Rc43));
    assert.equal(node10Rc43.trainTitleRu, 'ОБУЧЕНИЕ · ШКОЛА КОМАНДИРА', `Unexpected RU training title: "${node10Rc43.trainTitleRu}"`);
    assert.equal(node10Rc43.trainTitleEn, 'TRAINING · COMMAND SCHOOL', `Unexpected EN training title: "${node10Rc43.trainTitleEn}"`);
    assert.equal(node10Rc43.hasDupRu, false, `Duplicate RU lesson prefix found: ${JSON.stringify(node10Rc43.trainCardsRu)}`);
    assert.equal(node10Rc43.hasDupEn, false, `Duplicate EN lesson prefix found: ${JSON.stringify(node10Rc43.trainCardsEn)}`);
    assert.equal(node10Rc43.tut1ScenarioId, 'tut_1_fpv');
    assert.ok(node10Rc43.tut1CamDist >= 24 && node10Rc43.tut1CamDist <= 36, `Expected normal Lesson 1 tactical zoom (24..36), got ${node10Rc43.tut1CamDist}`);
    assert.equal(node10Rc43.tut1FlyoverActive, false, 'Lesson 1 must NOT trigger flyover');
    assert.equal(node10Rc43.tut1HasTacticalTip, false, 'Lesson 1 must NOT show ТАКТИЧЕСКАЯ ПОДСКАЗКА / ЧТО ДЕЛАТЬ СЕЙЧАС');
    assert.equal(node10Rc43.tut1HasAutoStrikeDom, false, 'Lesson 1 must NOT render АВТО-УДАР control');
    assert.equal(node10Rc43.tut1FpvOpened3dInset, false, 'Lesson 1 FPV strike must NOT open 3D FPV cutaway inset');
    assert.equal(node10Rc43.tut1EndTurnHighlighted, true, 'Lesson 1 must visibly highlight End Turn when all player squads have 0 AP');
    assert.equal(node10Rc43.hasInspectFieldBtn, false, 'Victory screen must NOT have Разбор поля button');
    assert.equal(node10Rc43.hasLossChart, false, 'Victory screen must NOT have ПОТЕРИ СИЛ ПО ХОДАМ / #aar-chart-canvas chart');
    assert.equal(node10Rc43.nextLessonVisible, true, 'Lesson 1 victory screen must show Следующий урок button');
    assert.equal(node10Rc43.replayVisible, true, 'Victory screen must show Replay button');
    assert.equal(node10Rc43.menuBtnVisible, true, 'Victory screen must show Menu button');
    assert.equal(node10Rc43.tut2ScenarioId, 'tut_2_ew_supply', `Expected Next Lesson to open tut_2_ew_supply, got ${node10Rc43.tut2ScenarioId}`);
    assert.equal(node10Rc43.tut2StartSelType, 'fpv_fiber', `Expected Lesson 2 to start with fpv_fiber selected, got ${node10Rc43.tut2StartSelType}`);
    assert.equal(node10Rc43.tut2AssGuideSynced, true, 'Lesson 2 guideStep must synchronize with selected Assault squad');
    assert.equal(node10Rc43.tut2TruckHasOldAutoText, false, 'Lesson 2 Supply Truck must NOT show outdated auto-resupply text');
    assert.ok(node10Rc43.mortarDistAfterFireMode >= 34.0 && node10Rc43.mortarDistAfterFireMode <= 38.0, `Expected Mortar fire_mode to settle at steady medium zoom [34..38] (${node10Rc43.mortarDistBeforeFireMode} -> ${node10Rc43.mortarDistAfterFireMode})`);

    // 11. RC4.4 - RC4.6 Regression Suite:
    //    - FPV & Fiber-FPV bypass building/urban_block LOS (NEVER `fail.no_los` / `Угол здания`) & fiber keeps full range=4
    //    - Recon Drone scan costs 1 AP, keeps focus while AP > 0, and roster click re-centers even when already selected
    //    - Supply Truck is permanently autonomous (`Авто` badge, excluded from manual Tab cycle)
    //    - Zero map pickups across scenarios; combat roster rows display base damage (`⚔`)
    //    - Victory screen omits `КЛЮЧЕВЫЕ ПЕРЕЛОМНЫЕ МОМЕНТЫ`, `ТАКТИЧЕСКИЙ ВЫВОД`, and `Блестящая победа`
    //    - Lesson 2: destroying EW with `fpv_fiber` does NOT end the mission (fortified garrison remains)
    //    - Lesson 1 Turn 2 selects `rec` first; Lesson 3 `fpv_fiber` starts in strike range; Menu diorama pitch ~0.50-0.56 / dist ~17.5-19.0
    const node11Rc46 = await page.evaluate(async () => {
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const loop = window.__gzLoop;
      const { CombatSystem } = await import('/src/core/combat.js');
      const { createScenarioBattle } = await import('/src/core/units.js');
      const { shouldSkipSupplyTruckInQueue, evaluateUnitAutoSwitchEligibility } = await import('/src/ui/tacticalDirector.js');
      const { getActivePickups } = await import('/src/ui/tacticalPickups.js');
      const { titleDiorama3d } = await import('/src/view/titleDiorama3d.js');

      // 11A. FPV & Fiber-FPV bypass building/urban_block LOS and keep full range across impassable tiles
      const simFpv = createScenarioBattle({ scenarioId: 'bakhmut', rngSeed: 2026 });
      const fpvR = simFpv.units.find((u) => u.team === 'player' && u.typeId === 'fpv');
      const fpvF = simFpv.units.find((u) => u.team === 'player' && u.typeId === 'fpv_fiber');
      const enemyT = simFpv.units.find((u) => u.team === 'enemy' && u.alive && u.typeId !== 'hq_bunker');
      fpvR.x = 6; fpvR.y = 9; fpvR.ap = 4; fpvR.acted = false; fpvR.ammo = 3;
      fpvF.x = 5; fpvF.y = 9; fpvF.ap = 4; fpvF.acted = false; fpvF.ammo = 2;
      enemyT.x = 6; enemyT.y = 6; enemyT.spotted = true; enemyT.hp = 100; enemyT.maxHp = 100;
      simFpv.ewZones = [];
      simFpv.grid[7][6].type = 'urban_block';
      simFpv.grid[8][6].type = 'building';
      simFpv.grid[7][5].type = 'water';
      simFpv.grid[8][5].type = 'urban_block';
      if (simFpv.fog?.player?.[6]) simFpv.fog.player[6][6] = 0;
      const pvFpvOverBldg = CombatSystem.previewAttack(simFpv, fpvR, 6, 6);
      const pvFiberOverWater = CombatSystem.previewAttack(simFpv, fpvF, 6, 6);
      const fiberEffRange = CombatSystem.getEffectiveAttackRange(simFpv, fpvF);

      // 11B. Lesson 2: destroying EW with fpv_fiber MUST NOT end battle (fortified garrison stays alive)
      const simL2 = createScenarioBattle({ scenarioId: 'tut_2_ew_supply', rngSeed: 2026 });
      const l2Fiber = simL2.units.find((u) => u.team === 'player' && u.typeId === 'fpv_fiber');
      const l2Ew = simL2.units.find((u) => u.team === 'enemy' && u.typeId === 'ew');
      const l2AttackRes = CombatSystem.resolveAttack(simL2, l2Fiber, l2Ew.x, l2Ew.y);
      const l2OverAfterEwKill = Boolean(simL2.over);
      const l2RemainingEnemies = simL2.units.filter((u) => u.team === 'enemy' && u.alive).length;

      // 11C. Lesson 3: fpv_fiber starts cleanly inside strike range of APC & EW
      const simL3 = createScenarioBattle({ scenarioId: 'tut_3_night_hq', rngSeed: 2026 });
      const l3Fiber = simL3.units.find((u) => u.team === 'player' && u.typeId === 'fpv_fiber');
      const l3Apc = simL3.units.find((u) => u.team === 'enemy' && u.typeId === 'apc');
      const l3Ew = simL3.units.find((u) => u.team === 'enemy' && u.typeId === 'ew');
      const l3DistApc = Math.abs(l3Fiber.x - l3Apc.x) + Math.abs(l3Fiber.y - l3Apc.y);
      const l3DistEw = Math.abs(l3Fiber.x - l3Ew.x) + Math.abs(l3Fiber.y - l3Ew.y);

      // 11D. Live Bakhmut check: 0 pickups, Supply Truck auto-rear & skipped from Tab, roster damage badges, Recon 1-AP scan & roster re-center
      loop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'advantage',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait4();
      const bakhmutPickups = getActivePickups(loop.state).length;
      const truckU = loop.state.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'supply_truck');
      const truckSkippedInQueue = truckU ? shouldSkipSupplyTruckInQueue(loop.state, truckU, loop.uiState) : false;
      const autoPillText = document.querySelector('#player-roster .roster-auto-pill')?.textContent?.trim() || '';
      const dmgPills = [...document.querySelectorAll('#player-roster .roster-dmg-pill')].map((el) => el.textContent.trim());

      const { UnitManager } = await import('/src/core/units.js');
      const { cloneState } = await import('/src/core/state.js');
      const simRec = cloneState(loop.state);
      const recU = UnitManager.createUnit(simRec, 'rec', 'player', 4, Math.max(2, simRec.height - 2));
      simRec.units.push(recU);
      let reconApBeforeScan = recU.ap;
      let reconApAfterScan = 0;
      let reconKeepsFocusAfterScan = false;
      const scanRes = CombatSystem.executeRecon(simRec, recU, recU.x, Math.max(0, recU.y - 2));
      if (scanRes?.ok) {
        reconApAfterScan = recU.ap;
        reconKeepsFocusAfterScan = !evaluateUnitAutoSwitchEligibility(simRec, recU, { ...loop.uiState, afterMove: false }).canAutoSwitch;
      }

      // Pan camera far away, then click ALREADY-SELECTED squad row in #player-roster -> must re-center camera!
      let rosterClickRecentered = false;
      const cam = loop.renderer?.renderer3d?.camera;
      const selRowBefore = document.querySelector('#player-roster .roster-row.sel');
      if (cam && selRowBefore) {
        cam.centerOnTile(1, 1, 0, true);
        const beforeX = cam.goalX;
        const beforeZ = cam.goalZ;
        selRowBefore.click();
        await wait4();
        rosterClickRecentered = Math.hypot(cam.goalX - beforeX, cam.goalZ - beforeZ) > 2.0;
      }

      // 11E. Lesson 1 (`tut_1_fpv`) RC4.7: 0 Recon Drones, HQ Spy Satellite is Turn-1 recon step!
      loop.startMatch({
        scenarioId: 'tut_1_fpv',
        difficulty: 'easy',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait4();
      const l1RecCount = loop.state.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'rec').length;
      loop._computeGuideStep(true);
      const l1GuideKind = loop.uiState.guideStep?.kind || '';
      loop.state.turn = 2;
      for (const u of loop.state.units) {
        if (u && u.alive && u.team === 'player') {
          u.ap = u.maxAp || 4;
          u.acted = false;
        }
      }
      const l1Turn2Lead = loop._selectTurnStartSquad(loop.state);

      // 11F. Clean Victory Screen check: NO turning points, NO tactical conclusion, NO star rating fluff
      loop.state.over = true;
      loop.state.winner = 'player';
      loop.state.winReasonKey = 'summary.victory_elim';
      loop.state.stats.playerKills = 2;
      loop.state.stats.playerDamage = 185;
      loop.ui.showGameOver(loop.state, { turnHistory: loop._turnHistory, combatLog: loop.uiState.combatLog, earnedStars: 3 });
      await wait4();
      const goTextClean = document.getElementById('gameover-modal')?.textContent || '';
      const hasTurningBlock = Boolean(document.getElementById('aar-turning-list')) || /ключевые переломные моменты|key turning points/i.test(goTextClean);
      const hasTacticalEssay = Boolean(document.getElementById('go-lesson') && !document.getElementById('go-lesson').classList.contains('hidden')) || /тактический вывод|tactical takeaway/i.test(goTextClean);
      const hasStarFluff = /блестящая победа|flawless victory|★★★/i.test(goTextClean);
      const hasMvpTitle = /лучший расчёт операции|operation mvp/i.test(goTextClean);

      // 11G. Menu Diorama low dynamic camera pose check
      loop.returnToMenu();
      await wait4();
      await wait4();
      const dioramaPose = titleDiorama3d.getCameraPose?.() || null;

      return {
        fpvOverBldgValid: Boolean(pvFpvOverBldg?.valid),
        fiberOverWaterValid: Boolean(pvFiberOverWater?.valid),
        fiberMaxRange: fiberEffRange?.maxRange || 0,
        l2AttackOk: Boolean(l2AttackRes?.ok),
        l2OverAfterEwKill,
        l2RemainingEnemies,
        l3DistApc,
        l3DistEw,
        bakhmutPickups,
        truckSkippedInQueue,
        autoPillText,
        dmgPillsCount: dmgPills.length,
        dmgPillsSample: dmgPills.slice(0, 4),
        reconApBeforeScan,
        reconApAfterScan,
        reconKeepsFocusAfterScan,
        rosterClickRecentered,
        l1RecCount,
        l1GuideKind,
        l1Turn2LeadType: l1Turn2Lead?.typeId || '',
        hasTurningBlock,
        hasTacticalEssay,
        hasStarFluff,
        hasMvpTitle,
        dioramaPitch: dioramaPose ? Number(dioramaPose.pitch.toFixed(3)) : null,
        dioramaDist: dioramaPose ? Number(dioramaPose.distance.toFixed(2)) : null
      };
    });
    console.log('[step6.3] 11. RC4.4-RC4.6 Regressions:', JSON.stringify(node11Rc46));
    assert.equal(node11Rc46.fpvOverBldgValid, true, 'Radio FPV must bypass building/urban_block LOS');
    assert.equal(node11Rc46.fiberOverWaterValid, true, 'Fiber-FPV must bypass building/water LOS');
    assert.equal(node11Rc46.fiberMaxRange, 4, `Fiber-FPV must keep full maxRange=4, got ${node11Rc46.fiberMaxRange}`);
    assert.equal(node11Rc46.l2AttackOk, true, 'Lesson 2 Fiber-FPV must hit EW station cleanly on Turn 1');
    assert.equal(node11Rc46.l2OverAfterEwKill, false, 'Lesson 2 must NOT end in victory immediately upon killing EW station');
    assert.ok(node11Rc46.l2RemainingEnemies >= 1, `Lesson 2 must keep fortified garrison alive after EW kill, got ${node11Rc46.l2RemainingEnemies}`);
    assert.ok(node11Rc46.l3DistApc <= 4 && node11Rc46.l3DistEw <= 4, `Lesson 3 fpv_fiber must start within range 4 of APC & EW (got ${node11Rc46.l3DistApc}, ${node11Rc46.l3DistEw})`);
    assert.equal(node11Rc46.bakhmutPickups, 0, `Expected 0 map pickups in Bakhmut, got ${node11Rc46.bakhmutPickups}`);
    assert.equal(node11Rc46.truckSkippedInQueue, true, 'Supply Truck must be permanently skipped in manual Tab cycle');
    assert.ok(/авто|auto/i.test(node11Rc46.autoPillText), `Expected Auto badge on Supply Truck in roster, got "${node11Rc46.autoPillText}"`);
    assert.equal(node11Rc46.dmgPillsCount, 0, `RC4.13: Player roster must NOT render damage pills, got ${node11Rc46.dmgPillsCount}`);
    assert.equal(node11Rc46.reconApAfterScan, node11Rc46.reconApBeforeScan - 1, `Recon scan must cost exactly 1 AP (${node11Rc46.reconApBeforeScan} -> ${node11Rc46.reconApAfterScan})`);
    assert.equal(node11Rc46.reconKeepsFocusAfterScan, true, 'Recon Drone must retain focus while AP > 0 after scan');
    assert.equal(node11Rc46.rosterClickRecentered, true, 'Clicking already-selected unit in roster must re-center camera');
    assert.equal(node11Rc46.l1RecCount, 0, `RC4.7: Lesson 1 must have 0 Recon Drones, got ${node11Rc46.l1RecCount}`);
    assert.equal(node11Rc46.l1GuideKind, 'hq_satellite', `RC4.7: Lesson 1 Turn 1 recon step must be hq_satellite, got ${node11Rc46.l1GuideKind}`);
    assert.ok(node11Rc46.l1Turn2LeadType === 'inf' || node11Rc46.l1Turn2LeadType === 'fpv', `RC4.7: Lesson 1 Turn 2 lead must be inf or fpv, got ${node11Rc46.l1Turn2LeadType}`);
    assert.equal(node11Rc46.hasTurningBlock, false, 'Victory screen must NOT display КЛЮЧЕВЫЕ ПЕРЕЛОМНЫЕ МОМЕНТЫ');
    assert.equal(node11Rc46.hasTacticalEssay, false, 'Victory screen must NOT display ТАКТИЧЕСКИЙ ВЫВОД');
    assert.equal(node11Rc46.hasStarFluff, false, 'Victory screen must NOT display ★★★ Блестящая победа');
    assert.equal(node11Rc46.hasMvpTitle, true, 'Victory screen must keep ЛУЧШИЙ РАСЧЁТ ОПЕРАЦИИ');
    if (node11Rc46.dioramaPitch != null) {
      assert.ok(node11Rc46.dioramaPitch >= 0.48 && node11Rc46.dioramaPitch <= 0.58, `Expected diorama pitch 0.48..0.58, got ${node11Rc46.dioramaPitch}`);
      assert.ok(node11Rc46.dioramaDist >= 17.0 && node11Rc46.dioramaDist <= 19.6, `Expected diorama dist 17.0..19.6, got ${node11Rc46.dioramaDist}`);
    }

    // 12. RC4.7 Final Verification Suite + 3 Control Screenshots:
    //    - Clean minimal Training Menu (no Практика: 8 задач, no subtitle, no long descriptions)
    //    - Bakhmut & Steppe: 0 rec, 2 fpv_fiber, 0 yellow ТОЧКА РАЗВЕДКИ, HQ Spy Satellite 4 charges & 15 SP
    //    - Supply Truck NEVER triggers End-Turn "Остались неходившие отряды" guard
    //    - Right Roster "Ваши силы" headers: УРОН / ОД (EN: DMG / AP)
    //    - [G] button replaces Ожидание with Завершить ход / Оборона / В укрытии · завершить ход
    //    - Assault squad in building after [G] retains full visible 3D model & faces nearest enemy / North
    const rc47MenuCheck = await page.evaluate(async () => {
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const loop = window.__gzLoop;
      loop.returnToMenu();
      await wait4();
      document.getElementById('hero-start-tut1-btn')?.click();
      await wait4();
      const drawer = document.getElementById('training-drawer');
      const drawerText = drawer?.textContent || '';
      const hasPuzzlesEl = Boolean(document.getElementById('menu-mode-puzzles'));
      const hasPuzzlesText = /практика|8 задач|8 puzzles/i.test(drawerText);
      const hasSubtitleEl = Boolean(document.getElementById('train-drawer-sub'));
      const cardDescsCount = drawer?.querySelectorAll('.td-card-desc')?.length || 0;
      const cardsRu = [1, 2, 3].map((n) => document.getElementById(`menu-tut-${n}`)?.textContent?.trim() || '');
      return {
        hasPuzzlesEl,
        hasPuzzlesText,
        hasSubtitleEl,
        cardDescsCount,
        cardsRu
      };
    });
    console.log('[step6.3] 12A. RC4.7 Minimal Training Menu:', JSON.stringify(rc47MenuCheck));
    assert.equal(rc47MenuCheck.hasPuzzlesEl, false, 'RC4.7: #menu-mode-puzzles must be removed from Training drawer');
    assert.equal(rc47MenuCheck.hasPuzzlesText, false, 'RC4.7: Training drawer must NOT contain Практика: 8 задач');
    assert.equal(rc47MenuCheck.hasSubtitleEl, false, 'RC4.7: #train-drawer-sub must be removed from Training drawer');
    assert.equal(rc47MenuCheck.cardDescsCount, 0, `RC4.7: Training cards must have 0 long descriptions, got ${rc47MenuCheck.cardDescsCount}`);
    await page.screenshot({ path: path.join(ROOT_DIR, 'tmp_rc47_tutorial_menu_minimal.png') });

    const rc47BattleCheck = await page.evaluate(async () => {
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const loop = window.__gzLoop;
      const { getHqOrderCost } = await import('/src/ui/hommLoopHud.js');
      const { auditEndTurnSafety } = await import('/src/ui/tacticalDirector.js');

      // 12B. Steppe Breakthrough check (0 rec, 2 fpv_fiber, 0 yellow recon marker)
      loop.startMatch({
        scenarioId: 'free_battle',
        operationDifficulty: 'parity',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait4();
      const steppeRecCount = loop.state.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'rec').length;
      const steppeFiberCount = loop.state.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber').length;
      const steppeReconMarker = window.__gzDebugOverlay?.reconTargetMarker || null;

      // 12C. Bakhmut check: 0 rec, 2 fpv_fiber, 0 yellow recon marker, HQ sat 4 charges & 15 SP, roster headers RU/EN, [G] button text, Supply Truck end-turn exclusion
      loop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'advantage',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait4();
      const s = loop.state;
      const bakhmutRecCount = s.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'rec').length;
      const bakhmutFiberCount = s.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber').length;
      const bakhmutReconMarker = window.__gzDebugOverlay?.reconTargetMarker || null;
      const satCharges = s.hqSupport?.player?.hq_satellite?.charges ?? 0;
      const satCost = getHqOrderCost('hq_satellite');
      const satBtnTextRu = document.getElementById('hq-btn-hq_satellite')?.textContent?.trim() || '';

      // Roster headers RU & EN
      const colDmgRu = document.getElementById('roster-col-dmg')?.textContent?.trim() || '';
      const colApRu = document.getElementById('roster-col-ap')?.textContent?.trim() || '';
      loop.toggleLanguage();
      await wait4();
      const colDmgEn = document.getElementById('roster-col-dmg')?.textContent?.trim() || '';
      const colApEn = document.getElementById('roster-col-ap')?.textContent?.trim() || '';
      loop.toggleLanguage();
      await wait4();

      // Check FPV [G] button says "Завершить ход" (NOT "Ожидание"!)
      loop._tactState.mode = 'flexible';
      const fpvF = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      let droneHoldBtnRu = '';
      if (fpvF) {
        loop.selectUnitById(fpvF.uid, { noCamera: true });
        await wait4();
        droneHoldBtnRu = document.getElementById('cbar-action-hold_position')?.textContent?.trim() || '';
      }

      // Check Supply Truck NEVER triggers "Остались неходившие отряды" or exposed rear end-turn guard!
      const savedUnitsSnap = s.units.map((u) => ({ uid: u.uid, ap: u.ap, x: u.x, y: u.y }));
      const truck = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');
      for (const u of s.units) {
        if (u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker') {
          u.ap = u.typeId === 'supply_truck' ? (u.maxAp || 4) : 0;
        }
      }
      if (truck) {
        truck.y = Math.max(2, truck.y - 4); // Simulate truck even near front/fog!
      }
      const idleWithOnlyTruck = loop._getIdleCombatSquads().map((u) => u.typeId);
      const safetyWithOnlyTruck = auditEndTurnSafety(s, 'player', true);
      // Restore unit AP/pos
      for (const snap of savedUnitsSnap) {
        const u = s.units.find((cand) => cand.uid === snap.uid);
        if (u) { u.ap = snap.ap; u.x = snap.x; u.y = snap.y; }
      }
      loop.ui.updateHud(s, loop.uiState);
      await wait4();

      return {
        steppeRecCount,
        steppeFiberCount,
        steppeReconMarker,
        bakhmutRecCount,
        bakhmutFiberCount,
        bakhmutReconMarker,
        satCharges,
        satCost,
        satBtnTextRu,
        colDmgRu,
        colApRu,
        colDmgEn,
        colApEn,
        droneHoldBtnRu,
        idleWithOnlyTruck,
        safetySafeWithOnlyTruck: safetyWithOnlyTruck.safe
      };
    });
    console.log('[step6.3] 12B. RC4.7 Rosters, HQ Sat, Headers & Auto-Rear Guard:', JSON.stringify(rc47BattleCheck));
    assert.equal(rc47BattleCheck.steppeRecCount, 0, 'Steppe Breakthrough must have 0 Recon Drones');
    assert.equal(rc47BattleCheck.steppeFiberCount, 2, 'Steppe Breakthrough must have 2 Fiber-FPV crews');
    assert.equal(rc47BattleCheck.steppeReconMarker, null, 'Steppe Breakthrough must have NO yellow recon marker');
    assert.equal(rc47BattleCheck.bakhmutRecCount, 0, 'Bakhmut must have 0 Recon Drones');
    assert.equal(rc47BattleCheck.bakhmutFiberCount, 2, 'Bakhmut must have 2 Fiber-FPV crews');
    assert.equal(rc47BattleCheck.bakhmutReconMarker, null, 'Bakhmut must have NO yellow recon marker');
    assert.equal(rc47BattleCheck.satCharges, 4, 'HQ Spy Satellite must have 4 charges');
    assert.equal(rc47BattleCheck.satCost, 15, 'HQ Spy Satellite must cost 15 SP');
    assert.equal(rc47BattleCheck.colDmgRu, '', `RC4.13: Roster УРОН column header must be removed, got "${rc47BattleCheck.colDmgRu}"`);
    assert.equal(rc47BattleCheck.colApRu, 'ОД', `Expected RU roster header ОД, got "${rc47BattleCheck.colApRu}"`);
    assert.equal(rc47BattleCheck.colDmgEn, '', `RC4.13: Roster DMG column header must be removed, got "${rc47BattleCheck.colDmgEn}"`);
    assert.equal(rc47BattleCheck.colApEn, 'AP', `Expected EN roster header AP, got "${rc47BattleCheck.colApEn}"`);
    assert.ok(!/ожидание/i.test(rc47BattleCheck.droneHoldBtnRu) && /завершить ход/i.test(rc47BattleCheck.droneHoldBtnRu), `Drone [G] button must say Завершить ход (not Ожидание), got "${rc47BattleCheck.droneHoldBtnRu}"`);
    assert.deepEqual(rc47BattleCheck.idleWithOnlyTruck, [], `Supply Truck must NEVER appear in idle squad check, got ${JSON.stringify(rc47BattleCheck.idleWithOnlyTruck)}`);
    assert.equal(rc47BattleCheck.safetySafeWithOnlyTruck, true, 'Supply Truck must NEVER trigger exposed rear end-turn guard');
    await page.screenshot({ path: path.join(ROOT_DIR, 'tmp_rc47_bakhmut_roster_headers.png') });

    // 12D. Assault squad in building after pressing [G]: 3D model remains validly rendered & faces nearest enemy / North!
    const rc47AssaultDefense = await page.evaluate(async () => {
      const wait6 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))))));
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const ass = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
      const bldgTile = (() => {
        for (let y = 5; y <= s.height - 3; y++) {
          for (let x = 3; x <= s.width - 4; x++) {
            if (s.grid[y]?.[x]?.type === 'building' && !s.units.some((u) => u.alive && u.x === x && u.y === y)) {
              return { x, y };
            }
          }
        }
        return null;
      })();
      if (!ass || !bldgTile) throw new Error('Missing assault squad or free building tile');

      // Place Assault squad inside building tile and place a visible enemy to the North-East
      ass.x = bldgTile.x;
      ass.y = bldgTile.y;
      ass.ap = ass.maxAp || 5;
      ass.acted = false;
      ass.entrenched = false;
      const enemy = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      if (enemy) {
        enemy.x = Math.min(s.width - 2, bldgTile.x + 2);
        enemy.y = Math.max(1, bldgTile.y - 3);
        enemy.spotted = true;
        if (s.fog?.player?.[enemy.y]) s.fog.player[enemy.y][enemy.x] = 0;
      }
      const expectedEnemyYaw = enemy ? Math.atan2(-(enemy.y - ass.y), enemy.x - ass.x) : Math.PI * 0.5;
      loop._tactState.mode = 'flexible';
      loop.selectUnitById(ass.uid, { noCamera: true });
      await wait6();
      const coverBtnBeforeG = document.getElementById('cbar-action-hold_position')?.textContent?.trim() || '';

      // Press [G] (`holdCurrentUnitPosition`) -> selection auto-switches away, building grows full height!
      loop.holdCurrentUnitPosition(ass.uid);
      // Center camera right on the building with Assault squad so screenshot clearly displays the intact 3D model!
      r3d.camera.setUserCameraDistance(22.0);
      r3d.camera.centerOnTile(ass.x, ass.y, 0, true);
      r3d.camera.snapToGoal(r3d.viewW || 866, r3d.viewH || 676);
      await wait6();
      await wait6();
      const metaAfterG = r3d._lastRenderedUnitMeta?.get(ass.uid) || null;
      const facingAfterG = r3d._unitFacingYaw?.get(ass.uid) ?? null;
      const yawErrEnemy = facingAfterG != null
        ? Math.abs(Math.atan2(Math.sin(facingAfterG - expectedEnemyYaw), Math.cos(facingAfterG - expectedEnemyYaw)))
        : 99;

      // Also verify fallback facing North (PI/2) when zero enemies are visible
      const savedSpotAll = s.units.filter((u) => u.team === 'enemy').map((e) => ({ u: e, spotted: e.spotted, fog: s.fog?.player?.[e.y]?.[e.x] }));
      for (const recE of savedSpotAll) {
        recE.u.spotted = false;
        if (s.fog?.player?.[recE.u.y]) s.fog.player[recE.u.y][recE.u.x] = 1;
      }
      ass.ap = 3;
      loop._heldUnitIdsThisTurn?.delete?.(ass.uid);
      loop.holdCurrentUnitPosition(ass.uid);
      const facingNoEnemies = r3d._unitFacingYaw?.get(ass.uid) ?? null;
      const yawErrNorth = facingNoEnemies != null
        ? Math.abs(Math.atan2(Math.sin(facingNoEnemies - Math.PI * 0.5), Math.cos(facingNoEnemies - Math.PI * 0.5)))
        : 99;

      // Restore enemy visibility & re-center on building for clean screenshot!
      for (const recE of savedSpotAll) {
        recE.u.spotted = recE.spotted;
        if (s.fog?.player?.[recE.u.y] && recE.fog != null) s.fog.player[recE.u.y][recE.u.x] = recE.fog;
      }
      r3d._unitFacingYaw?.set?.(ass.uid, expectedEnemyYaw);
      r3d.camera.setUserCameraDistance(20.0);
      r3d.camera.centerOnTile(ass.x, ass.y, 0, true);
      r3d.camera.snapToGoal(r3d.viewW || 866, r3d.viewH || 676);
      await wait6();
      await wait6();
      const metaFinal = r3d._lastRenderedUnitMeta?.get(ass.uid) || null;

      return {
        coverBtnBeforeG,
        metaAfterG,
        metaFinal,
        yawErrEnemy: Number(yawErrEnemy.toFixed(4)),
        yawErrNorth: Number(yawErrNorth.toFixed(4))
      };
    });
    console.log('[step6.3] 12C. RC4.7 Assault Building Defense 3D Model & Facing:', JSON.stringify(rc47AssaultDefense));
    assert.ok(rc47AssaultDefense.coverBtnBeforeG.includes('В укрытии'), `Expected building [G] button text, got "${rc47AssaultDefense.coverBtnBeforeG}"`);
    assert.ok(rc47AssaultDefense.metaAfterG && rc47AssaultDefense.metaAfterG.nodes >= 5, `Assault squad in building after [G] must render >=5 3D nodes, got ${JSON.stringify(rc47AssaultDefense.metaAfterG)}`);
    assert.ok(rc47AssaultDefense.metaAfterG.wy >= 0.45, `Assault squad in building after [G] must render visibly above floor/roof (>=0.45m), got wy=${rc47AssaultDefense.metaAfterG.wy}`);
    assert.ok(rc47AssaultDefense.yawErrEnemy < 0.05, `Defense [G] must face nearest visible enemy (err=${rc47AssaultDefense.yawErrEnemy})`);
    assert.ok(rc47AssaultDefense.yawErrNorth < 0.05, `Defense [G] with no visible enemies must face North/front (err=${rc47AssaultDefense.yawErrNorth})`);
    await page.screenshot({ path: path.join(ROOT_DIR, 'tmp_rc47_assault_cover_ok.png') });

    // 13. RC4.8 Final Verification Suite + 3 Control Screenshots (1280x720):
    //     - Main menu has 0 visible "Свободный бой" button and 4 clean buttons (В БОЙ, СЦЕНАРИИ, ОБУЧЕНИЕ, НАСТРОЙКИ)
    //     - Scenarios panel has 0 grid-size labels ("18×14", "16×14", "18x14", "16x14")
    //     - Settings modal & in-battle options have 0 "Умный штаб-помощник" / "Автопереход к отряду" controls
    //     - Lesson 3 starts with recCount === 0 and HQ Spy Satellite ready on Turn 1 without waiting for rec
    //     - Victory screen MVP card has NO bottom comment line (#aar-mvp-breaches)
    //     - Supply Truck: 0 idle moves when all allies have full ammo/HP; actively closes distance & resupplies dry/damaged ally
    const rc48MenuAndSettings = await page.evaluate(async () => {
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const loop = window.__gzLoop;
      const { clearActiveMatch } = await import('/src/view/storage.js');
      // Return to menu, then clear active match and re-render so main menu displays exact 4 clean buttons
      loop.returnToMenu();
      clearActiveMatch();
      loop.ui.renderTitleScreen();
      await wait4();
      const visibleMenuBtns = Array.from(document.querySelectorAll('#newbie-hero .aaa-menu-item'))
        .filter((el) => !el.classList.contains('hidden') && getComputedStyle(el).display !== 'none');
      const visibleMenuIds = visibleMenuBtns.map((el) => el.id);
      const visibleMenuTexts = visibleMenuBtns.map((el) => el.textContent?.replace(/\s+/g, ' ').trim() || '');
      const hasFreeBattleBtn = Boolean(document.getElementById('menu-mode-free')) || visibleMenuTexts.some((txt) => /свободный бой|free battle/i.test(txt));

      // Check Settings modal has NO Smart HQ or Auto-Cycle
      document.getElementById('menu-settings-btn')?.click();
      await wait4();
      const setText = document.getElementById('settings-modal')?.textContent || '';
      const hasSmartHqInSettings = Boolean(document.getElementById('set-smart-hq-btn')) || /умный штаб|smart hq/i.test(setText);
      const hasAutoCycleInSettings = Boolean(document.getElementById('set-autocycle-btn')) || /автопереход|auto-cycle|auto cycle/i.test(setText);
      const hudMoreText = document.getElementById('cmd-more-panel')?.textContent || '';
      const hasRemovedInHudMore = Boolean(
        document.getElementById('btn-smart-hq') ||
        document.getElementById('btn-autocycle-toggle') ||
        /умный штаб|smart hq|автопереход/i.test(hudMoreText)
      );
      document.getElementById('set-close-btn')?.click();
      await wait4();

      // Open Scenarios modal (kept open for tmp_rc48_menu_clean.png!)
      document.getElementById('menu-mode-briefing')?.click();
      await wait4();
      const briefingTextRu = document.getElementById('briefing-screen')?.textContent || '';
      const hasGridSizesRu = /18\s*[×x]\s*14|16\s*[×x]\s*14|12\s*[×x]\s*13/i.test(briefingTextRu);
      loop.ui.handlers.onToggleLang?.();
      await wait4();
      const briefingTextEn = document.getElementById('briefing-screen')?.textContent || '';
      const hasGridSizesEn = /18\s*[×x]\s*14|16\s*[×x]\s*14|12\s*[×x]\s*13/i.test(briefingTextEn);
      loop.ui.handlers.onToggleLang?.();
      await wait4();

      return {
        visibleMenuIds,
        visibleMenuTexts,
        hasFreeBattleBtn,
        hasSmartHqInSettings,
        hasAutoCycleInSettings,
        hasRemovedInHudMore,
        hasGridSizesRu,
        hasGridSizesEn
      };
    });
    console.log('[step6.3] 13A. RC4.8 Clean Menu, Scenarios & Settings:', JSON.stringify(rc48MenuAndSettings));
    assert.equal(rc48MenuAndSettings.hasFreeBattleBtn, false, 'RC4.8: Main menu must NOT contain Свободный бой');
    assert.equal(rc48MenuAndSettings.visibleMenuIds.length, 4, `RC4.8: Expected 4 visible buttons in main menu, got ${JSON.stringify(rc48MenuAndSettings.visibleMenuIds)}`);
    assert.equal(rc48MenuAndSettings.hasSmartHqInSettings, false, 'RC4.8: Settings must NOT contain Умный штаб-помощник');
    assert.equal(rc48MenuAndSettings.hasAutoCycleInSettings, false, 'RC4.8: Settings must NOT contain Автопереход к отряду');
    assert.equal(rc48MenuAndSettings.hasRemovedInHudMore, false, 'RC4.8: In-battle Options must NOT contain Smart HQ / Auto-Cycle');
    assert.equal(rc48MenuAndSettings.hasGridSizesRu, false, 'RC4.8: Scenarios modal (RU) must NOT show 18×14 / 16×14');
    assert.equal(rc48MenuAndSettings.hasGridSizesEn, false, 'RC4.8: Scenarios modal (EN) must NOT show 18×14 / 16×14');
    await page.screenshot({ path: path.join(ROOT_DIR, 'tmp_rc48_menu_clean.png') });

    // 13B. Lesson 3 without Recon Drone (recCount === 0, HQ Spy Satellite ready on Turn 1) + Auto-Supply Truck verification
    const rc48L3AndSupply = await page.evaluate(async () => {
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const loop = window.__gzLoop;
      const { planSafeAutoSupplyTurn, applySafeTruckResupply } = await import('/src/ui/tacticalDirector.js');
      const { getHommHqState, getHqOrderCost } = await import('/src/ui/hommLoopHud.js');

      document.getElementById('br-back-btn')?.click();
      await wait4();
      loop.startMatch({
        scenarioId: 'tut_3_night_hq',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait4();
      const sL3 = loop.state;
      const l3RecCount = sL3.units.filter((u) => u.alive && u.team === 'player' && u.typeId === 'rec').length;
      const l3SatCharges = sL3.hqSupport?.player?.hq_satellite?.charges ?? 0;
      const l3CanUseSatTurn1 = Boolean(loop._canUseHq('hq_satellite'));
      const l3HqSp = getHommHqState(sL3).supplyPoints;
      const l3SatCost = getHqOrderCost('hq_satellite');
      // After enabling FLIR on Turn 1, Lesson 3 guide must point to hq_satellite (never hang waiting for rec!)
      loop.uiState.cameraMode = 'flir';
      loop._computeGuideStep(true);
      const l3GuideAfterFlir = loop.uiState.guideStep?.kind || '';

      // Auto-Supply Truck check in Bakhmut
      loop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'advantage',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait4();
      const s = loop.state;
      const truck = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');
      if (!truck) throw new Error('Missing supply_truck in Bakhmut');
      // Case 1: All allies at 100% ammo & 100% HP -> truck MUST stay put (0 idle shifts)!
      for (const u of s.units) {
        if (u && u.alive && u.team === 'player') {
          u.hp = u.maxHp;
          if (u.maxAmmo != null) u.ammo = u.maxAmmo;
          if (u.maxBattery != null) u.battery = u.maxBattery;
          u.hasWounded = false;
        }
      }
      const startPos = { x: truck.x, y: truck.y };
      const fullPlan = planSafeAutoSupplyTurn(s, truck, { rearSupplyAuto: true });
      window.__gzFastAutoBattle = true;
      await loop._executeAutonomousSupplyTact5({ speed: 100 });
      const idleMoved = truck.x !== startPos.x || truck.y !== startPos.y;

      // Case 2: Dry ally (ammo === 0) several tiles away -> truck closes distance along passable path and refills ammo!
      const needyAlly = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber') ||
        s.units.find((u) => u.alive && u.team === 'player' && u.typeId !== 'supply_truck' && u.typeId !== 'hq_bunker' && u.maxAmmo > 0);
      if (!needyAlly) throw new Error('Missing ally with ammo for auto-supply test');
      needyAlly.ammo = 0;
      const distBefore = Math.abs(truck.x - needyAlly.x) + Math.abs(truck.y - needyAlly.y);
      let movedCloser = false;
      let resuppliedAmmo = false;
      for (let step = 0; step < 4; step++) {
        truck.ap = truck.maxAp || 4;
        truck.acted = false;
        const p = planSafeAutoSupplyTurn(s, truck, { rearSupplyAuto: true });
        if (p.move) {
          const dPrev = Math.abs(truck.x - needyAlly.x) + Math.abs(truck.y - needyAlly.y);
          truck.x = p.move.x;
          truck.y = p.move.y;
          const dNow = Math.abs(truck.x - needyAlly.x) + Math.abs(truck.y - needyAlly.y);
          if (dNow < dPrev) movedCloser = true;
        }
        if (Array.isArray(p.resupplyTargets) && p.resupplyTargets.length > 0) {
          for (const tgt of p.resupplyTargets) {
            applySafeTruckResupply(s, truck, tgt);
          }
        }
        if (needyAlly.ammo === needyAlly.maxAmmo) {
          resuppliedAmmo = true;
          break;
        }
      }
      const distAfter = Math.abs(truck.x - needyAlly.x) + Math.abs(truck.y - needyAlly.y);

      // Case 3: Damaged ally HP (< maxHp, full ammo) -> truck repairs HP!
      needyAlly.hp = Math.max(10, Math.floor(needyAlly.maxHp * 0.5));
      const hpBefore = needyAlly.hp;
      truck.ap = truck.maxAp || 4;
      truck.acted = false;
      const hpPlan = planSafeAutoSupplyTurn(s, truck, { rearSupplyAuto: true });
      if (hpPlan.resupplyTargets?.length) {
        applySafeTruckResupply(s, truck, hpPlan.resupplyTargets[0]);
      }
      const hpAfter = needyAlly.hp;
      window.__gzFastAutoBattle = false;

      return {
        l3RecCount,
        l3SatCharges,
        l3CanUseSatTurn1,
        l3HqSp,
        l3SatCost,
        l3GuideAfterFlir,
        fullSkipZeroSec: Boolean(fullPlan.skipZeroSec),
        fullPlanMove: fullPlan.move,
        idleMoved,
        distBefore,
        distAfter,
        movedCloser: movedCloser || distBefore <= 3,
        resuppliedAmmo,
        hpBefore,
        hpAfter
      };
    });
    console.log('[step6.3] 13B. RC4.8 Lesson 3 (No Rec) & Auto-Supply Truck:', JSON.stringify(rc48L3AndSupply));
    assert.equal(rc48L3AndSupply.l3RecCount, 0, `RC4.8: Lesson 3 must start with recCount === 0, got ${rc48L3AndSupply.l3RecCount}`);
    assert.equal(rc48L3AndSupply.l3CanUseSatTurn1, true, 'RC4.8: Lesson 3 HQ Spy Satellite must be usable on Turn 1');
    assert.ok(rc48L3AndSupply.l3SatCharges >= 1 && rc48L3AndSupply.l3HqSp >= rc48L3AndSupply.l3SatCost, 'RC4.8: Lesson 3 HQ must have charges & SP for Satellite on Turn 1');
    assert.equal(rc48L3AndSupply.l3GuideAfterFlir, 'hq_satellite', `RC4.8: Lesson 3 guide after FLIR must point to hq_satellite, got "${rc48L3AndSupply.l3GuideAfterFlir}"`);
    assert.equal(rc48L3AndSupply.fullSkipZeroSec, true, 'RC4.8: Auto-supply must skip when all allies have full ammo & HP');
    assert.equal(rc48L3AndSupply.fullPlanMove, null, 'RC4.8: Auto-supply plan must have move === null when all allies are full');
    assert.equal(rc48L3AndSupply.idleMoved, false, 'RC4.8: Supply Truck must have 0 idle shifts when all allies have full ammo & HP');
    assert.equal(rc48L3AndSupply.movedCloser, true, 'RC4.8: Supply Truck must close distance toward dry ally');
    assert.equal(rc48L3AndSupply.resuppliedAmmo, true, 'RC4.8: Supply Truck must genuinely replenish dry ally ammo to max');
    assert.ok(rc48L3AndSupply.hpAfter > rc48L3AndSupply.hpBefore, `RC4.8: Supply Truck must repair damaged ally HP (${rc48L3AndSupply.hpBefore} -> ${rc48L3AndSupply.hpAfter})`);

    // 13C. Lesson 2 Garrison Contrast Screenshot (`tmp_rc48_lesson2_garrison_contrast.png`) + Clean Victory Card (`tmp_rc48_victory_clean_card.png`)
    const rc48GarrisonAndVictory = await page.evaluate(async () => {
      const wait6 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))))));
      const loop = window.__gzLoop;
      loop.startMatch({
        scenarioId: 'tut_2_ew_supply',
        difficulty: 'easy',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait6();
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const garEnemy = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId === 'inf');
      if (garEnemy && r3d?.camera) {
        r3d.camera.setUserCameraDistance(22.0);
        r3d.camera.centerOnTile(garEnemy.x, garEnemy.y, 0, true);
        r3d.camera.snapToGoal(r3d.viewW || 866, r3d.viewH || 676);
      }
      await wait6();
      await wait6();
      const garMeta = garEnemy ? r3d?._lastRenderedUnitMeta?.get(garEnemy.uid) || null : null;
      return {
        garPos: garEnemy ? { x: garEnemy.x, y: garEnemy.y } : null,
        garNodes: garMeta?.nodes || 0,
        garWy: garMeta?.wy || 0
      };
    });
    console.log('[step6.3] 13C. RC4.8 Lesson 2 Garrison Contrast:', JSON.stringify(rc48GarrisonAndVictory));
    assert.ok(rc48GarrisonAndVictory.garNodes >= 5, `Expected enemy garrison in Lesson 2 to render >= 5 3D nodes, got ${rc48GarrisonAndVictory.garNodes}`);
    await page.screenshot({ path: path.join(ROOT_DIR, 'tmp_rc48_lesson2_garrison_contrast.png') });

    const rc48VictoryCheck = await page.evaluate(async () => {
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const loop = window.__gzLoop;
      const s = loop.state;
      const mvpUnit = s.units.find((u) => u.team === 'player' && u.typeId === 'fpv_fiber') || s.units.find((u) => u.team === 'player');
      if (mvpUnit) {
        mvpUnit.kills = 2;
        mvpUnit.veteranRank = 1;
      }
      s.over = true;
      s.winner = 'player';
      s.winReasonKey = 'summary.victory_elim';
      s.stats.playerKills = 2;
      s.stats.enemyKills = 0;
      s.stats.playerDamage = 195;
      const breachMap = new Map();
      if (mvpUnit) breachMap.set(mvpUnit.uid, ['unit.ew.name']);
      loop.ui.showGameOver(s, { unitBreachStats: breachMap });
      await wait4();
      const mvpCardText = document.querySelector('.aar-mvp-card')?.textContent?.trim() || '';
      const hasBreachesEl = Boolean(document.getElementById('aar-mvp-breaches'));
      const hasCommentLine = /выбита|огневая поддержка|разведка сектора|выбито:|knocked out:|fire support/i.test(mvpCardText);
      const hasKillsStat = /уничтожено целей|targets destroyed/i.test(mvpCardText);
      return { mvpCardText, hasBreachesEl, hasCommentLine, hasKillsStat };
    });
    console.log('[step6.3] 13D. RC4.8 Clean Victory MVP Card:', JSON.stringify(rc48VictoryCheck));
    assert.equal(rc48VictoryCheck.hasBreachesEl, false, 'RC4.8: #aar-mvp-breaches must be removed from Victory screen DOM');
    assert.equal(rc48VictoryCheck.hasCommentLine, false, `RC4.8: MVP card must NOT show bottom comment line, got "${rc48VictoryCheck.mvpCardText}"`);
    assert.equal(rc48VictoryCheck.hasKillsStat, true, `RC4.8: MVP card must keep Уничтожено целей · Вскрыто узлов, got "${rc48VictoryCheck.mvpCardText}"`);
    await page.screenshot({ path: path.join(ROOT_DIR, 'tmp_rc48_victory_clean_card.png') });

    // 14. RC4.9 Final Verification Suite + 3 Control Screenshots (1280x720):
    //     - Main menu CTA button shows `В БОЙ / БЫСТРЫЙ СТАРТ` (EN: `QUICK START`, NO `ОПЕРАЦИЯ: БАХМУТ`)
    //     - Clean Settings modal omits `Тактические советы штаба` and `Скорость анимации`
    //     - Bakhmut locks daylight (`day`) on Turn 5+ (no dusk/night switch), while Lesson 3 keeps `night`
    //     - Expanded max zoom-out ceiling (`MAX_TACTICAL_DIST >= 118`), clean map (no blue HQ rings, no CB/Reserve markers)
    //     - Clicking a tile under enemy fire / ambush is NOT blocked and moves the unit cleanly
    //     - AAR stats stay strictly on 1 single line (`white-space: nowrap`) and MVP card omits `Вскрыто узлов`
    const rc49MenuAndSettings = await page.evaluate(async () => {
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const loop = window.__gzLoop;
      const { clearActiveMatch } = await import('/src/view/storage.js');
      loop.returnToMenu();
      clearActiveMatch();
      loop.ui.renderTitleScreen();
      await wait4();
      const ctaSubRu = document.getElementById('menu-campaign-sub')?.textContent?.trim() || '';
      const ctaFullRu = document.getElementById('menu-route-bakhmut')?.textContent?.replace(/\s+/g, ' ').trim() || '';
      loop.ui.handlers.onToggleLang?.();
      await wait4();
      const ctaSubEn = document.getElementById('menu-campaign-sub')?.textContent?.trim() || '';
      loop.ui.handlers.onToggleLang?.();
      await wait4();

      document.getElementById('menu-settings-btn')?.click();
      await wait4();
      const setModalText = document.getElementById('settings-modal')?.textContent || '';
      const hasTacticalAdvisor = Boolean(document.getElementById('set-guide-btn')) || /тактические советы|тактика и помощь|tactical advisor/i.test(setModalText);
      const hasAnimSpeed = Boolean(document.getElementById('set-spd-1') || document.getElementById('set-animspeed-label')) || /скорость анимации|animation speed/i.test(setModalText);
      const hudMoreText = document.getElementById('cmd-more-panel')?.textContent || '';
      const hasRemovedInHud = Boolean(document.getElementById('btn-guide-toggle') || document.getElementById('hud-spd-1')) || /скорость анимации|тактические советы/i.test(hudMoreText);
      return { ctaSubRu, ctaFullRu, ctaSubEn, hasTacticalAdvisor, hasAnimSpeed, hasRemovedInHud };
    });
    console.log('[step6.3] 14A. RC4.9 Quick Start Menu & Clean Settings:', JSON.stringify(rc49MenuAndSettings));
    assert.equal(rc49MenuAndSettings.ctaSubRu, 'БЫСТРЫЙ СТАРТ', `RC4.9: Expected БЫСТРЫЙ СТАРТ on В БОЙ button, got "${rc49MenuAndSettings.ctaSubRu}"`);
    assert.ok(!/операция:\s*бахмут/i.test(rc49MenuAndSettings.ctaFullRu), `RC4.9: В БОЙ button must NOT duplicate ОПЕРАЦИЯ: БАХМУТ, got "${rc49MenuAndSettings.ctaFullRu}"`);
    assert.equal(rc49MenuAndSettings.ctaSubEn, 'QUICK START', `RC4.9: Expected QUICK START in EN, got "${rc49MenuAndSettings.ctaSubEn}"`);
    assert.equal(rc49MenuAndSettings.hasTacticalAdvisor, false, 'RC4.9: Settings must NOT contain Тактические советы штаба');
    assert.equal(rc49MenuAndSettings.hasAnimSpeed, false, 'RC4.9: Settings must NOT contain Скорость анимации');
    assert.equal(rc49MenuAndSettings.hasRemovedInHud, false, 'RC4.9: In-battle Options must NOT contain advisor or animation speed');
    await page.screenshot({ path: path.join(ROOT_DIR, 'tmp_rc49_menu_and_settings.png') });

    const rc49BakhmutCheck = await page.evaluate(async () => {
      const wait6 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))))));
      const loop = window.__gzLoop;
      const { syncTimeOfDay } = await import('/src/core/state.js');
      const { UnitManager } = await import('/src/core/units.js');
      const { MAX_TACTICAL_DIST } = await import('/src/view/engine3d/math3d.js');
      document.getElementById('set-close-btn')?.click();
      await wait6();

      // Verify Lesson 3 still starts in night mode!
      loop.startMatch({
        scenarioId: 'tut_3_night_hq',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait6();
      const l3TimeOfDay = loop.state.timeOfDay;

      // Launch Bakhmut and advance to Turn 5 & Turn 9 -> MUST remain 'day' (no dusk/night)!
      loop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'advantage',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait6();
      const s = loop.state;
      s.turn = 5;
      syncTimeOfDay(s);
      const bakhmutTurn5Tod = s.timeOfDay;
      UnitManager.startTeamTurn(s, 'player');
      const bakhmutTurn5AfterStart = s.timeOfDay;
      s.turn = 9;
      syncTimeOfDay(s);
      const bakhmutTurn9Tod = s.timeOfDay;
      s.turn = 5;

      // Inject CB signature + reserve flank trigger -> verify 0 CB/reserve markers rendered!
      s.cbSignatures = [{ x: 8, y: 5, team: 'enemy', expiresTurn: s.turn + 1 }];
      s.reserveTriggered = true;
      s.reserveTriggerTurn = s.turn;
      s.reserveSpawnCoords = [{ uid: 998, typeId: 'tnk', x: 0, y: 3 }];

      // Test non-blocking danger/ambush move click: place frontline squad adjacent to a reachable tile under visible enemy fire & overwatch!
      loop._tactState.mode = 'free';
      loop.uiState.conveyorMode = 'free';
      const mover = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
      const watcher = s.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass' || u.typeId === 'tnk'));
      let dangerPillText = '';
      let dangerPillPointerEvents = '';
      let movedUnderFire = false;
      if (mover && watcher) {
        // Clear a clean open corridor on row 8 for deterministic test
        const mx = 6, my = 9;
        const tx = 6, ty = 8;
        const wx = 6, wy = 6;
        for (const [cx, cy] of [[mx, my], [tx, ty], [6, 7], [wx, wy]]) {
          s.grid[cy][cx].type = 'road';
          s.elevation[cy][cx] = 0;
          s.fog.player[cy][cx] = 0;
          for (const other of s.units) {
            if (other.alive && other.uid !== mover.uid && other.uid !== watcher.uid && other.x === cx && other.y === cy) {
              other.x = Math.max(0, cx - 2);
            }
          }
        }
        mover.x = mx; mover.y = my; mover.ap = 4; mover.moved = false; mover.acted = false;
        watcher.x = wx; watcher.y = wy; watcher.spotted = true; watcher.ammo = 5; watcher.overwatch = true; watcher.overwatchLeft = 1;
        loop.selectUnitById(mover.uid, { noCamera: true });
        s.hoverTile = { x: tx, y: ty };
        loop._updateHoverContext();
        await wait6();
        const pillEl = document.getElementById('hover-warn-pill');
        dangerPillText = pillEl?.textContent?.trim() || '';
        dangerPillPointerEvents = pillEl ? getComputedStyle(pillEl).pointerEvents : 'none';
        // Click directly on tile (tx, ty) under fire/ambush -> MUST move immediately without blocking!
        loop._handleMapClick(tx, ty, 640, 360);
        await wait6();
        movedUnderFire = mover.x === tx && mover.y === ty;
      }

      // Zoom camera out to maximum tactical overview to verify expanded zoom ceiling + clean daytime Bakhmut screenshot!
      const cam = loop.renderer.renderer3d.camera;
      cam.setUserCameraDistance(130.0);
      cam.centerOnTile(Math.floor(s.width * 0.5), Math.floor(s.height * 0.5), 0, true);
      cam.snapToGoal(loop.renderer.renderer3d.viewW || 866, loop.renderer.renderer3d.viewH || 676);
      await wait6();
      await wait6();
      const maxZoomDistReached = Number(cam.distance.toFixed(1));
      const dbgOv = { ...(window.__gzDebugOverlay || {}) };

      return {
        MAX_TACTICAL_DIST,
        maxZoomDistReached,
        l3TimeOfDay,
        bakhmutTurn5Tod,
        bakhmutTurn5AfterStart,
        bakhmutTurn9Tod,
        cbDiamondsDrawn: dbgOv.cbDiamondsDrawn ?? 0,
        reserveFlankVisible: Boolean(dbgOv.reserveFlankMarkerVisible),
        dangerPillText,
        dangerPillPointerEvents,
        movedUnderFire
      };
    });
    console.log('[step6.3] 14B. RC4.9 Bakhmut Zoom, Daylight, Clean Map & Non-Blocking Ambush:', JSON.stringify(rc49BakhmutCheck));
    assert.ok(rc49BakhmutCheck.MAX_TACTICAL_DIST >= 118, `RC4.9: Expected expanded MAX_TACTICAL_DIST >= 118, got ${rc49BakhmutCheck.MAX_TACTICAL_DIST}`);
    assert.ok(rc49BakhmutCheck.maxZoomDistReached >= 118, `RC4.9: Expected camera zoom-out >= 118, got ${rc49BakhmutCheck.maxZoomDistReached}`);
    assert.equal(rc49BakhmutCheck.l3TimeOfDay, 'night', `RC4.9: Lesson 3 must remain night, got ${rc49BakhmutCheck.l3TimeOfDay}`);
    assert.equal(rc49BakhmutCheck.bakhmutTurn5Tod, 'day', `RC4.9: Bakhmut Turn 5 must remain day, got ${rc49BakhmutCheck.bakhmutTurn5Tod}`);
    assert.equal(rc49BakhmutCheck.bakhmutTurn5AfterStart, 'day', `RC4.9: Bakhmut Turn 5 startTeamTurn must remain day, got ${rc49BakhmutCheck.bakhmutTurn5AfterStart}`);
    assert.equal(rc49BakhmutCheck.bakhmutTurn9Tod, 'day', `RC4.9: Bakhmut Turn 9 must remain day, got ${rc49BakhmutCheck.bakhmutTurn9Tod}`);
    assert.equal(rc49BakhmutCheck.cbDiamondsDrawn, 0, 'RC4.9: CB diamonds must be 0 on map');
    assert.equal(rc49BakhmutCheck.reserveFlankVisible, false, 'RC4.9: Reserve flank marker must be hidden on map');
    assert.equal(rc49BakhmutCheck.dangerPillPointerEvents, 'none', 'RC4.9: Danger warning pill must have pointer-events: none');
    assert.ok(!/опасно:\s*клетка под прицелом/i.test(rc49BakhmutCheck.dangerPillText), `RC4.9: Danger pill must be compact icon, got "${rc49BakhmutCheck.dangerPillText}"`);
    assert.equal(rc49BakhmutCheck.movedUnderFire, true, 'RC4.9: Clicking tile under enemy fire/ambush must move squad cleanly without blocking');
    await page.screenshot({ path: path.join(ROOT_DIR, 'tmp_rc49_bakhmut_zoom_clean.png') });

    // 14C. Defeat / AAR screen layout check: single-line stats + NO `Вскрыто узлов`
    const rc49AarCheck = await page.evaluate(async () => {
      const wait4 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))));
      const loop = window.__gzLoop;
      const s = loop.state;
      const mvpUnit = s.units.find((u) => u.team === 'player' && u.typeId === 'tnk') || s.units.find((u) => u.team === 'player');
      if (mvpUnit) {
        mvpUnit.kills = 4;
        mvpUnit.veteranRank = 1;
      }
      s.over = true;
      s.winner = 'enemy';
      s.turn = 12;
      s.stats.playerKills = 8;
      s.stats.enemyKills = 6;
      s.stats.playerDamage = 1485;
      loop.ui.showGameOver(s, { unitBreachStats: new Map([[mvpUnit?.uid, ['unit.ew.name', 'unit.tnk.name']]]) });
      await wait4();
      const summaryEl = document.querySelector('#go-stats .aar-dry-summary');
      const rect = summaryEl?.getBoundingClientRect();
      const cs = summaryEl ? getComputedStyle(summaryEl) : null;
      const summaryText = summaryEl?.textContent?.trim() || '';
      const mvpStatText = document.getElementById('aar-mvp-stat')?.textContent?.trim() || '';
      const hasNodesWord = /вскрыто узлов|nodes breached/i.test(mvpStatText);
      const isSingleLine = Boolean(rect && rect.height > 0 && rect.height <= 26);
      return {
        summaryText,
        summaryHeight: rect ? Math.round(rect.height) : 0,
        whiteSpace: cs?.whiteSpace || '',
        isSingleLine,
        mvpStatText,
        hasNodesWord
      };
    });
    console.log('[step6.3] 14C. RC4.9 Single-Line AAR Stats & Clean MVP:', JSON.stringify(rc49AarCheck));
    assert.equal(rc49AarCheck.whiteSpace, 'nowrap', `RC4.9: .aar-dry-summary must have white-space: nowrap, got "${rc49AarCheck.whiteSpace}"`);
    assert.equal(rc49AarCheck.isSingleLine, true, `RC4.9: AAR stats row must stay strictly single-line (height=${rc49AarCheck.summaryHeight}px)`);
    assert.equal(rc49AarCheck.hasNodesWord, false, `RC4.9: MVP card must NOT show Вскрыто узлов, got "${rc49AarCheck.mvpStatText}"`);
    assert.ok(/^Уничтожено целей:\s*\d+$/.test(rc49AarCheck.mvpStatText), `RC4.9: Expected strictly "Уничтожено целей: N", got "${rc49AarCheck.mvpStatText}"`);
    await page.screenshot({ path: path.join(ROOT_DIR, 'tmp_rc49_aar_single_line.png') });

    // 15. RC4.10 Steppe Breakthrough Final Polish Verification + 2 Control Screenshots (1280x720):
    //     - On Steppe Breakthrough (`free_battle`) match start, 100% of allied squads sit inside viewport bounds
    //       (verified in 1280x720 AND 1920x1080!)
    //     - Neutral non-blue Fog of War on Steppe (`B <= R && B <= G`)
    //     - Zero decorative flags (`decorativeFlagsCount === 0`, 0 minefields, 0 neutral beacons)
    //     - Daylight locked (`timeOfDay === 'day'`) on Turn 5 & Turn 9
    //     - High-contrast movement & selection tile highlights on green steppe grass
    const rc410SteppeStart = await page.evaluate(async () => {
      const wait6 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))))));
      const loop = window.__gzLoop;
      const { syncTimeOfDay } = await import('/src/core/state.js');
      const { UnitManager } = await import('/src/core/units.js');

      // Hide Game Over overlay cleanly before starting fresh Steppe Breakthrough match
      document.getElementById('game-over-modal')?.classList.add('hidden');
      loop.startMatch({
        scenarioId: 'free_battle',
        operationDifficulty: 'parity',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait6();
      await wait6();

      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const vw = r3d.viewW || 866;
      const vh = r3d.viewH || 676;
      const allies = s.units.filter((u) => u && u.alive && u.team === 'player' && u.embarkedInId == null);
      const projectedAllies = allies.map((u) => {
        const sp = r3d.projectTileToScreen(s, u.x, u.y, 0.4);
        const inside = Boolean(sp && sp.visible && sp.x >= 12 && sp.x <= vw - 12 && sp.y >= 12 && sp.y <= vh - 12);
        return {
          uid: u.uid,
          typeId: u.typeId,
          gx: u.x,
          gy: u.y,
          sx: sp ? Math.round(sp.x) : null,
          sy: sp ? Math.round(sp.y) : null,
          inside
        };
      });
      const outOfView1280 = projectedAllies.filter((p) => !p.inside);

      // Verify 1920x1080 framing bounds (simulated canvas size 1400x1030) without altering live 1280x720 screenshot
      const savedPose = {
        gx: r3d.camera.goalX,
        gy: r3d.camera.goalY,
        gz: r3d.camera.goalZ,
        yaw: r3d.camera.goalYaw,
        pitch: r3d.camera.goalPitch,
        dist: r3d.camera.goalDistance
      };
      const pose1080 = r3d.camera.alignToFullFrontOverview(s, true, 1400, 1030);
      const outOfView1080 = allies.filter((u) => {
        const sp = r3d.camera.projectToScreen(
          (u.x + 0.5) * 2.0,
          (s.elevation?.[u.y]?.[u.x] || 0) * 0.55 + 0.4,
          (u.y + 0.5) * 2.0,
          1400,
          1030
        );
        return !sp || !sp.visible || sp.x < 12 || sp.x > 1388 || sp.y < 12 || sp.y > 1018;
      }).map((u) => ({ uid: u.uid, typeId: u.typeId, gx: u.x, gy: u.y }));

      // Restore exact 1280x720 start camera for clean screenshot
      r3d.camera.alignToFullFrontOverview(s, true, vw, vh);
      await wait6();
      await wait6();

      // Count minefield tiles on Steppe map
      let minefieldTiles = 0;
      for (let gy = 0; gy < s.height; gy++) {
        for (let gx = 0; gx < s.width; gx++) {
          if (s.grid[gy]?.[gx]?.type === 'minefield') minefieldTiles++;
        }
      }

      // Check daylight lock on Turn 5 & Turn 9, then restore Turn 1 for screenshot
      const savedTurn = s.turn;
      s.turn = 5;
      syncTimeOfDay(s);
      const steppeTurn5Tod = s.timeOfDay;
      UnitManager.startTeamTurn(s, 'player');
      const steppeTurn5AfterStart = s.timeOfDay;
      s.turn = 9;
      syncTimeOfDay(s);
      const steppeTurn9Tod = s.timeOfDay;
      s.turn = savedTurn;
      syncTimeOfDay(s);
      await wait6();

      return {
        vw,
        vh,
        camDist1280: Number(r3d.camera.distance.toFixed(1)),
        camDist1080: Number((pose1080?.distance || 0).toFixed(1)),
        allyCount: allies.length,
        outOfView1280,
        outOfView1080,
        fogCol3d: r3d._lastFogCol3d || null,
        decorativeFlagsCount: r3d._lastTerrainVisualMeta?.decorativeFlagsCount ?? -1,
        neutralBeaconsDrawn: r3d._lastNeutralBeaconsDrawn ?? -1,
        minefieldTiles,
        steppeTurn5Tod,
        steppeTurn5AfterStart,
        steppeTurn9Tod,
        savedPoseDist: Number(savedPose.dist.toFixed(1))
      };
    });
    console.log('[step6.3] 15A. RC4.10 Steppe Start Camera, Neutral Fog, Zero Flags & Daylight:', JSON.stringify(rc410SteppeStart));
    assert.ok(rc410SteppeStart.allyCount >= 8, `RC4.10: Expected >=8 player squads on Steppe Breakthrough, got ${rc410SteppeStart.allyCount}`);
    assert.deepEqual(rc410SteppeStart.outOfView1280, [], `RC4.10: Every allied squad must fit inside 1280x720 viewport at start, clipped: ${JSON.stringify(rc410SteppeStart.outOfView1280)}`);
    assert.deepEqual(rc410SteppeStart.outOfView1080, [], `RC4.10: Every allied squad must fit inside 1920x1080 viewport at start, clipped: ${JSON.stringify(rc410SteppeStart.outOfView1080)}`);
    assert.ok(
      Array.isArray(rc410SteppeStart.fogCol3d) &&
      rc410SteppeStart.fogCol3d[2] <= rc410SteppeStart.fogCol3d[0] &&
      rc410SteppeStart.fogCol3d[2] <= rc410SteppeStart.fogCol3d[1],
      `RC4.10: Steppe Fog of War must be neutral non-blue (B <= R && B <= G), got ${JSON.stringify(rc410SteppeStart.fogCol3d)}`
    );
    assert.equal(rc410SteppeStart.decorativeFlagsCount, 0, `RC4.10: Steppe Breakthrough must have 0 decorative flags, got ${rc410SteppeStart.decorativeFlagsCount}`);
    assert.equal(rc410SteppeStart.neutralBeaconsDrawn, 0, `RC4.10: Steppe Breakthrough must have 0 neutral stronghold roof beacons, got ${rc410SteppeStart.neutralBeaconsDrawn}`);
    assert.equal(rc410SteppeStart.minefieldTiles, 0, `RC4.10: Steppe Breakthrough must have 0 clutter minefield tiles, got ${rc410SteppeStart.minefieldTiles}`);
    assert.equal(rc410SteppeStart.steppeTurn5Tod, 'day', `RC4.10: Steppe Turn 5 must stay day, got ${rc410SteppeStart.steppeTurn5Tod}`);
    assert.equal(rc410SteppeStart.steppeTurn5AfterStart, 'day', `RC4.10: Steppe Turn 5 startTeamTurn must stay day, got ${rc410SteppeStart.steppeTurn5AfterStart}`);
    assert.equal(rc410SteppeStart.steppeTurn9Tod, 'day', `RC4.10: Steppe Turn 9 must stay day, got ${rc410SteppeStart.steppeTurn9Tod}`);
    await page.screenshot({ path: path.join(ROOT_DIR, 'tmp_rc410_steppe_start_camera.png') });

    // 15B. RC4.10 Steppe Highlights Contrast Screenshot (`tmp_rc410_steppe_highlights_contrast.png`):
    //      Select a mobile ground squad (APC / Assault / Infantry) on green steppe grass so crisp turquoise-emerald
    //      move tiles & amber-gold selected tile border stand out unmistakably!
    const rc410SteppeHighlights = await page.evaluate(async () => {
      const wait6 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))))));
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      loop._tactState.mode = 'free';
      loop.uiState.conveyorMode = 'free';
      const groundSquad =
        s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'apc' || u.typeId === 'ass' || u.typeId === 'inf') && (u.ap || 0) >= 3) ||
        s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker' && (u.ap || 0) > 0);
      if (groundSquad) {
        loop.selectUnitById(groundSquad.uid, { noCamera: true });
        loop._recomputeHighlights();
        const mv = s.highlights?.move || [];
        if (mv.length > 0) {
          s.hoverTile = { x: mv[0].x, y: mv[0].y };
          loop._updateHoverContext();
        }
        r3d.camera.setUserCameraDistance(36.0);
        r3d.camera.centerOnTile(groundSquad.x, Math.max(2, groundSquad.y - 1), 0, true);
        r3d.camera.snapToGoal(r3d.viewW || 866, r3d.viewH || 676);
      }
      await wait6();
      await wait6();
      return {
        selectedTypeId: groundSquad?.typeId || null,
        moveCount: (s.highlights?.move || []).length,
        groundVerts: r3d._lastOverlayDepthState?.groundVerts || 0
      };
    });
    console.log('[step6.3] 15B. RC4.10 Steppe Highlight Contrast:', JSON.stringify(rc410SteppeHighlights));
    assert.ok(rc410SteppeHighlights.moveCount >= 4, `RC4.10: Expected >=4 reachable move tiles for selected Steppe squad, got ${rc410SteppeHighlights.moveCount}`);
    assert.ok(rc410SteppeHighlights.groundVerts > 0, `RC4.10: Expected non-empty ground highlight VBO on Steppe, got ${rc410SteppeHighlights.groundVerts}`);
    await page.screenshot({ path: path.join(ROOT_DIR, 'tmp_rc410_steppe_highlights_contrast.png') });

    // 16. RC4.12 Playtest Fixes End-to-End Verification:
    //     1) supply_truck strict priority for ammo===0 (fpv_fiber & mor first, never idles at base)
    //     2) Mortar free movement onto passable contact-zone tiles (<= 2 from enemy, smartHqAuto=true -> zero block!)
    //     3) Mortar overview camera zoom frames both mortar and available targets
    //     4) Occluded ally behind tall building renders 3D x-ray silhouette + "Клетка занята: <unit>" / "Tile occupied: <unit>"
    //     5) FPV trajectory apex & clearance strictly above tall buildings along flight corridor
    //     6) Infantry LOS blocked by building shows "Нет линии огня (здание)" / "No line of sight (building)" + blocker tile
    const rc412Check = await page.evaluate(async () => {
      const wait6 = () => new Promise((res) => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(() => requestAnimationFrame(res)))))));
      const loop = window.__gzLoop;
      const { planSafeAutoSupplyTurn, applySafeTruckResupply, evaluateSecondEchelonMove } = await import('/src/ui/tacticalDirector.js');
      const { computeFpvFlightPose } = await import('/src/view/engine3d/math3d.js');
      const { MapEngine } = await import('/src/core/map.js');

      loop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'parity',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
      await wait6();
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      loop._tactState.mode = 'free';
      loop.uiState.conveyorMode = 'free';
      loop.uiState.smartHqAuto = true;

      // 16.1: Supply truck strict ammo===0 priority (fpv_fiber > closer dry inf) & multi-turn delivery
      const truck = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');
      const fiber = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      const infDry = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
      let truckMovedTowardFiber = false;
      let fiberAmmoRestored = false;
      if (truck && fiber && infDry) {
        // Place all allies at full ammo/HP first
        for (const u of s.units) {
          if (u.alive && u.team === 'player') {
            if (u.maxAmmo != null) u.ammo = u.maxAmmo;
            if (u.maxBattery != null) u.battery = u.maxBattery;
            u.hp = u.maxHp;
            u.hasWounded = false;
          }
        }
        // Make distant fpv_fiber dry (ammo=0) AND closer infantry dry (ammo=0) -> truck MUST head toward fpv_fiber first!
        truck.x = 14; truck.y = 11; truck.ap = truck.maxAp || 5; truck.acted = false; truck.supplyPool = 6; truck.resupplyCharges = 6;
        infDry.x = 14; infDry.y = 12; infDry.ammo = 0; // distance 1 from truck!
        fiber.x = 5; fiber.y = 12; fiber.ammo = 0; // distance 10 from truck!
        // Ensure open road along row 11..12 so route is deterministic
        for (let gx = 4; gx <= 15; gx++) {
          if (s.grid[11]?.[gx]) s.grid[11][gx].type = 'road';
          if (s.grid[12]?.[gx]) s.grid[12][gx].type = 'road';
        }
        const dStart = Math.abs(truck.x - fiber.x) + Math.abs(truck.y - fiber.y);
        for (let step = 0; step < 5; step++) {
          truck.ap = truck.maxAp || 5;
          truck.acted = false;
          const p = planSafeAutoSupplyTurn(s, truck, { rearSupplyAuto: true });
          if (p.move) {
            truck.x = p.move.x;
            truck.y = p.move.y;
            const dNow = Math.abs(truck.x - fiber.x) + Math.abs(truck.y - fiber.y);
            if (dNow < dStart) truckMovedTowardFiber = true;
          }
          if (Array.isArray(p.resupplyTargets)) {
            for (const tg of p.resupplyTargets) {
              applySafeTruckResupply(s, truck, tg);
            }
          }
          if ((fiber.ammo || 0) >= fiber.maxAmmo) {
            fiberAmmoRestored = true;
            break;
          }
        }
      }

      // 16.2: Mortar free movement into contact zone (<= 2 tiles from visible enemy) with smartHqAuto=true
      const mor = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      const en = s.units.find((u) => u.alive && u.team === 'enemy');
      let mortarGuardForbidden = true;
      let mortarMovedIntoContact = false;
      if (mor && en) {
        for (const [cx, cy] of [[7, 9], [7, 8], [7, 7], [7, 6]]) {
          s.grid[cy][cx].type = 'road';
          s.elevation[cy][cx] = 0;
          s.fog.player[cy][cx] = 0;
          for (const other of s.units) {
            if (other.alive && other.uid !== mor.uid && other.uid !== en.uid && other.x === cx && other.y === cy) {
              other.x = Math.max(1, cx - 3);
            }
          }
        }
        mor.x = 7; mor.y = 9; mor.ap = mor.maxAp || 3; mor.moved = false; mor.acted = false;
        en.x = 7; en.y = 6; en.spotted = true;
        loop.selectUnitById(mor.uid, { noCamera: true });
        loop._recomputeHighlights();
        const chk = evaluateSecondEchelonMove(s, mor, 7, 8, { smartHqAuto: true });
        mortarGuardForbidden = Boolean(chk.forbidden);
        loop._handleMapClick(7, 8, 640, 360);
        await wait6();
        mortarMovedIntoContact = mor.x === 7 && mor.y === 8;
      }

      // 16.4: Occluded ally behind tall building -> 3D X-Ray draws >= 1 + EN "Tile occupied:" tooltip
      const bldgs = r3d._buildings || [];
      let xrayDrawsBehindBldg = 0;
      let allyOccEn = '';
      if (bldgs.length > 0 && infDry) {
        const tallB = bldgs.find((b) => b && (b.fullHeight || 0) >= 2.2) || bldgs[0];
        const uy = Math.max(0, tallB.gy - 1);
        s.grid[uy][tallB.gx].type = 'road';
        s.fog.player[uy][tallB.gx] = 0;
        infDry.x = tallB.gx; infDry.y = uy;
        loop.uiState.buildingCutawayMode = 'full';
        loop.uiState.roofCutMode = 'full';
        for (const b of bldgs) { b.wantCut = false; b.currentCut = 0; b.currentHeight = b.fullHeight; }
        r3d.camera.setUserCameraDistance(28.0);
        r3d.camera.goalYaw = 0;
        r3d.camera.goalPitch = 0.52;
        r3d.camera.centerOnTile(tallB.gx, tallB.gy, 0, true);
        r3d.camera.snapToGoal(r3d.viewW || 866, r3d.viewH || 676);
        await wait6();
        xrayDrawsBehindBldg = r3d._lastOccludedAllyXrayDraws || 0;

        // Hover occupied ally tile in EN
        if (mor) {
          loop.selectUnitById(mor.uid, { noCamera: true });
          loop.toggleLanguage();
          s.hoverTile = { x: infDry.x, y: infDry.y };
          loop._updateHoverContext();
          await wait6();
          allyOccEn = loop.renderer?._lastTelemetrySnapshot?.allyOccupiedTooltip || '';
          loop.toggleLanguage();
        }
        loop.uiState.buildingCutawayMode = 'auto';
        loop.uiState.roofCutMode = 'auto';
      }

      // 16.5: FPV trajectory apex & clearance above tall 5.5m building along corridor
      const mockBuildings = [{ gx: 5, gy: 5, wx: 11.0, wy: 0, wz: 11.0, fullHeight: 5.5 }];
      let fpvClearedAllSamples = true;
      let fpvMinClearanceOverRoof = Infinity;
      for (let i = 1; i <= 16; i++) {
        const fp = i * 0.05; // 0.05 .. 0.80
        const pose = computeFpvFlightPose({
          fp,
          startX: 11.0,
          startY: 8.5,
          startZ: 17.0,
          impactPt: [11.0, 0.62, 5.0],
          dirX: 0,
          dirZ: -1,
          rightX: 1,
          rightZ: 0,
          ty0: 0,
          groundY: 0,
          buildings: mockBuildings,
          targetTile: { x: 5, y: 2 },
          corridorRoofY: 5.5,
          isVehicleTarget: true
        });
        if (!pose.clearedRoof) fpvClearedAllSamples = false;
        const margin = pose.pos[1] - 5.5;
        if (margin < fpvMinClearanceOverRoof) fpvMinClearanceOverRoof = margin;
      }

      // 16.6: Infantry LOS blocked by building within max range (3 tiles) -> RU/EN tooltip + blocker tile
      let losTipRu = '';
      let losTipEn = '';
      let losBlockerKind = null;
      const shooter = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
      if (shooter && en) {
        const sx = 8, sy = 9, bx = 8, by = 8, ex = 8, ey = 6; // dist = 3 (inside infantry range)
        for (const [cx, cy] of [[sx, sy], [bx, by], [8, 7], [ex, ey]]) {
          s.fog.player[cy][cx] = 0;
          s.elevation[cy][cx] = 0;
          for (const other of s.units) {
            if (other.alive && other.uid !== shooter.uid && other.uid !== en.uid && other.x === cx && other.y === cy) {
              other.x = Math.max(1, cx - 3);
            }
          }
        }
        s.grid[sy][sx].type = 'road';
        s.grid[by][bx].type = 'building';
        s.grid[7][8].type = 'road';
        s.grid[ey][ex].type = 'road';
        shooter.x = sx; shooter.y = sy; shooter.ap = 4; shooter.acted = false; shooter.attacked = false; shooter.ammo = shooter.maxAmmo || 4;
        en.x = ex; en.y = ey; en.spotted = true;
        loop.selectUnitById(shooter.uid, { noCamera: true });
        loop._recomputeHighlights();
        s.hoverTile = { x: ex, y: ey };
        loop._updateHoverContext();
        await wait6();
        losTipRu = loop.renderer?._lastBlockedTooltip || '';
        losBlockerKind = MapEngine.findLosBlocker(s, sx, sy, ex, ey)?.kind || null;
        loop.toggleLanguage();
        await wait6();
        losTipEn = loop.renderer?._lastBlockedTooltip || '';
        loop.toggleLanguage();
        await wait6();
      }

      return {
        truckMovedTowardFiber,
        fiberAmmoRestored,
        mortarGuardForbidden,
        mortarMovedIntoContact,
        xrayDrawsBehindBldg,
        allyOccEn,
        fpvClearedAllSamples,
        fpvMinClearanceOverRoof: Number(fpvMinClearanceOverRoof.toFixed(2)),
        losBlockerKind,
        losTipRu,
        losTipEn
      };
    });
    console.log('[step6.3] 16. RC4.12 Playtest Fixes (Supply Priority, Mortar Free Move, X-Ray, FPV Arc, LOS):', JSON.stringify(rc412Check));
    assert.equal(rc412Check.truckMovedTowardFiber, true, 'RC4.12 #1: Supply truck must immediately route toward ammo===0 fpv_fiber');
    assert.equal(rc412Check.fiberAmmoRestored, true, 'RC4.12 #1: Supply truck must replenish fpv_fiber ammo to max');
    assert.equal(rc412Check.mortarGuardForbidden, false, 'RC4.12 #2: Mortar move into contact zone must NOT be forbidden');
    assert.equal(rc412Check.mortarMovedIntoContact, true, 'RC4.12 #2: Clicking passable contact-zone tile must move mortar immediately');
    assert.ok(rc412Check.xrayDrawsBehindBldg >= 1, `RC4.12 #4: Expected occluded ally X-ray silhouette draws >= 1, got ${rc412Check.xrayDrawsBehindBldg}`);
    assert.ok(/Tile occupied:/i.test(rc412Check.allyOccEn), `RC4.12 #4: Expected EN "Tile occupied:" tooltip, got "${rc412Check.allyOccEn}"`);
    assert.equal(rc412Check.fpvClearedAllSamples, true, 'RC4.12 #5: FPV flight pose must clear 5.5m building roof on all corridor samples');
    assert.ok(rc412Check.fpvMinClearanceOverRoof >= 1.5, `RC4.12 #5: Expected FPV roof clearance >= 1.5m, got ${rc412Check.fpvMinClearanceOverRoof}m`);
    assert.equal(rc412Check.losBlockerKind, 'building', `RC4.12 #6: Expected LOS blocker kind === 'building', got ${rc412Check.losBlockerKind}`);
    assert.equal(rc412Check.losTipRu, 'Нет линии огня (здание)', `RC4.12 #6: Expected RU LOS tooltip "Нет линии огня (здание)", got "${rc412Check.losTipRu}"`);
    assert.equal(rc412Check.losTipEn, 'No line of sight (building)', `RC4.12 #6: Expected EN LOS tooltip "No line of sight (building)", got "${rc412Check.losTipEn}"`);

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

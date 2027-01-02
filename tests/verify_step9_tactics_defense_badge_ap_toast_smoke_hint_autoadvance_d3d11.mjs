import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from '../scripts/verify_arch_fix4d_d3d11.mjs';
import { install } from '../scripts/verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const outDir = path.resolve('tmp_step9_tactics_ux_verify');
fs.mkdirSync(outDir, { recursive: true });

const SHOTS = {
  defenseBadges: 'step9_01_active_defense_roster_badges_and_dock_indicator_1080p.png',
  rebZeroAp: 'step9_02_reb_zero_ap_click_defense_no_ap_toast_1080p.png',
  mn1SmokeHint: 'step9_03_mn1_mortar_behind_smoke_no_spotting_hint_1080p.png',
  autoAdvance: 'step9_04_autoadvance_to_next_ready_squad_after_defense_1080p.png'
};

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(960, 540);

  const snap = async (filename) => {
    const filePath = path.join(outDir, filename);
    const png = await page.screenshot({ path: filePath });
    assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [1920, 1080]);
    return filePath;
  };

  // Save pristine initial units/fog for clean isolated test scenarios
  const initMeta = await page.evaluate(async () => {
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';
    window.__step9InitUnits = JSON.parse(JSON.stringify(S.units));
    window.__step9InitFog = JSON.parse(JSON.stringify(S.fog));
    await frames(10);
    return { gpu, viewport: [window.innerWidth, window.innerHeight], scenario: S.scenarioId };
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // TEST 1 & SHOT 4 -> SHOT 1: ACTIVE DEFENSE BADGE, AUTO-ADVANCE & DOCK STATUS
  // ═══════════════════════════════════════════════════════════════════════════
  const test1Pre = await page.evaluate(async () => {
    const sht1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    select(sht1);
    await frames(8);
    const defBtn = document.getElementById('hud6a-tact-defend');
    defBtn.click();
    await frames(4);
    const card1 = document.querySelector(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${sht1.uid}"]`);
    const badge1 = card1?.querySelector('.hud6a-def-badge');
    const br1 = badge1?.getBoundingClientRect();
    return {
      sht1Uid: sht1.uid,
      defendingImmediately: Boolean(sht1.entrenched),
      rosterDefenseBadgeVisible: Boolean(badge1 && !badge1.classList.contains('hidden') && br1 && br1.width >= 20 && br1.height >= 10),
      rosterDefenseBadgeText: badge1?.textContent?.trim() || ''
    };
  });

  // Wait ~480ms for auto-advance (configured at 370ms)
  await page.waitForTimeout(480);

  const test1Auto = await page.evaluate(async () => {
    await frames(8);
    const curSel = S.units.find((u) => u && u.uid === S.selectedUnitId);
    return {
      newSelectedUid: curSel?.uid ?? null,
      newSelectedTypeId: curSel?.typeId ?? null,
      newSelectedAp: curSel ? Math.floor((curSel.ap || 0) + 1e-6) : 0,
      newSelectedDefending: Boolean(curSel?.entrenched)
    };
  });

  const shot4Path = await snap(SHOTS.autoAdvance);

  // Place a second squad in defense as well, then manually re-select ШТ-1 to capture active dock state & repeat-click toast
  const test1Dock = await page.evaluate(async () => {
    const curSel = S.units.find((u) => u && u.uid === S.selectedUnitId);
    if (curSel && curSel.ap > 0) {
      document.getElementById('hud6a-tact-defend')?.click();
      await frames(4);
    }
    const sht1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    select(sht1);
    await frames(10);

    const defBtn = document.getElementById('hud6a-tact-defend');
    const defCountEl = defBtn?.querySelector('.hud-count');
    const dockDefenseActiveStateVisible = Boolean(
      defBtn && defBtn.classList.contains('is-active-defense') &&
      /В ОБОРОНЕ|DEFENDING/i.test(defCountEl?.textContent || '')
    );

    // Step 7 layout invariants must remain 100% intact with defense badges shown!
    const burgerRect = document.getElementById('hud6a-btn-menu').getBoundingClientRect();
    const stripEl = document.getElementById('hud6a-squad-strip');
    const stripRect = stripEl.getBoundingClientRect();
    const burgerToRosterGapPx = +(stripRect.top - burgerRect.bottom).toFixed(2);
    const rosterScrollOverflowAt1080pPx = Math.max(0, Math.round(stripEl.scrollHeight - stripEl.clientHeight));
    const freedBottomLeftHeightPx = +(window.innerHeight - stripRect.bottom).toFixed(2);

    return {
      dockDefenseActiveStateVisible,
      dockDefStatusText: defCountEl?.textContent?.trim() || '',
      burgerToRosterGapPx,
      rosterScrollOverflowAt1080pPx,
      freedBottomLeftHeightPx
    };
  });

  const shot1Path = await snap(SHOTS.defenseBadges);

  const repeatDefendToast = await page.evaluate(async () => {
    document.getElementById('hud6a-tact-defend')?.click();
    await frames(4);
    const toast = document.getElementById('click-feedback-toast');
    const title = document.getElementById('cft-title')?.textContent?.trim() || '';
    const r = toast?.getBoundingClientRect();
    return {
      visible: Boolean(toast && !toast.classList.contains('hidden') && r && r.width >= 140 && r.height >= 24),
      text: title
    };
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // TEST 2 & SHOT 2: РЭБ AT 0/3 AP CLICK ЗАЩИТА + KeyG + EN PARITY
  // ═══════════════════════════════════════════════════════════════════════════
  const test2Ru = await page.evaluate(async () => {
    const ew = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ew');
    ew.ap = 0;
    ew.moveApSpent = ew.maxMoveAp || 3;
    ew.combatApSpent = ew.maxCombatAp || 2;
    select(ew);
    await frames(8);
    // Click ЗАЩИТА in bottom dock
    document.getElementById('hud6a-tact-defend')?.click();
    await frames(4);
    const toast = document.getElementById('click-feedback-toast');
    const title = document.getElementById('cft-title')?.textContent?.trim() || '';
    const r = toast?.getBoundingClientRect();
    return {
      ewUid: ew.uid,
      rebZeroApToastVisible: Boolean(toast && !toast.classList.contains('hidden') && r && r.width >= 140 && r.height >= 24),
      text: title,
      rect: r ? { width: +r.width.toFixed(1), height: +r.height.toFixed(1), top: +r.top.toFixed(1), bottom: +r.bottom.toFixed(1) } : null
    };
  });

  const shot2Path = await snap(SHOTS.rebZeroAp);

  // Test KeyG hotkey & EN locale parity on РЭБ at 0/3 AP
  await page.evaluate(() => {
    document.getElementById('click-feedback-toast')?.classList.add('hidden');
  });
  await page.keyboard.press('KeyG');
  const test2KeyG = await page.evaluate(async () => {
    await frames(4);
    const toast = document.getElementById('click-feedback-toast');
    const title = document.getElementById('cft-title')?.textContent?.trim() || '';
    return {
      visible: Boolean(toast && !toast.classList.contains('hidden')),
      text: title
    };
  });

  const test2En = await page.evaluate(async () => {
    S.lang = 'en';
    L.ui.invalidateHud6aCache();
    L.ui.updateHud(S, L.uiState);
    document.getElementById('click-feedback-toast')?.classList.add('hidden');
    document.getElementById('hud6a-tact-defend')?.click();
    await frames(4);
    const toast = document.getElementById('click-feedback-toast');
    const title = document.getElementById('cft-title')?.textContent?.trim() || '';
    const wasVisible = Boolean(toast && !toast.classList.contains('hidden'));
    S.lang = 'ru';
    L.ui.invalidateHud6aCache();
    L.ui.updateHud(S, L.uiState);
    document.getElementById('click-feedback-toast')?.classList.add('hidden');
    await frames(4);
    return {
      visible: wasVisible,
      text: title
    };
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // TEST 3 & SHOT 3: МН-1 BEHIND SMOKE SCREEN (NO SPOTTING HINT -> RECON VALID)
  // ═══════════════════════════════════════════════════════════════════════════
  const test3Smoke = await page.evaluate(async () => {
    S.units = JSON.parse(JSON.stringify(window.__step9InitUnits));
    S.fog = JSON.parse(JSON.stringify(window.__step9InitFog));
    L._heldUnitIdsThisTurn?.clear?.();
    L.uiState.heldUnitIds = L._heldUnitIdsThisTurn;
    const mn1 = S.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'mor' || u.typeId === 'mortar'));
    // Hide all enemies in fog & deploy an active smoke screen covering enemy positions in mortar range
    for (let y = 0; y < S.height; y++) {
      for (let x = 0; x < S.width; x++) S.fog.player[y][x] = 1;
    }
    for (const eu of S.units) {
      if (eu && eu.team === 'enemy') {
        eu.spotted = false;
        eu.concealedFor = { player: true };
      }
    }
    const sampleEnemy = S.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'inf');
    sampleEnemy.x = mn1.x;
    sampleEnemy.y = Math.max(2, mn1.y - 4);
    S.smokeTiles = [{ x: sampleEnemy.x, y: sampleEnemy.y, radius: 1, expiresTurn: (S.turn || 1) + 1, team: 'enemy' }];
    S.spottedTiles = [];
    select(mn1);
    await frames(10);

    const banner = document.getElementById('mode-banner');
    const bannerTxt = document.getElementById('mode-banner-text')?.textContent?.trim() || '';
    const br = banner?.getBoundingClientRect();
    const bannerVisible = Boolean(banner && !banner.classList.contains('hidden') && br && br.width >= 200 && br.height >= 20);

    return {
      mn1Uid: mn1.uid,
      enemyPos: [sampleEnemy.x, sampleEnemy.y],
      bannerVisible,
      bannerTxt
    };
  });

  const shot3Path = await snap(SHOTS.mn1SmokeHint);

  const test3ClickAndRecon = await page.evaluate(async () => {
    // Clicking МИНА 82 also emits dock toast explaining smoke/no-spot
    document.getElementById('hud6a-w-mg')?.click();
    await frames(4);
    const toast = document.getElementById('click-feedback-toast');
    const toastTxt = document.getElementById('cft-title')?.textContent?.trim() || '';
    const toastVisible = Boolean(toast && !toast.classList.contains('hidden'));
    toast?.classList.add('hidden');

    // Now clear smoke & spot the enemy via recon -> МИНА 82 aim becomes valid & banner clears!
    const mn1 = S.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'mor' || u.typeId === 'mortar'));
    const sampleEnemy = S.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'inf');
    S.smokeTiles = [];
    S.fog.player[sampleEnemy.y][sampleEnemy.x] = 0;
    sampleEnemy.spotted = true;
    sampleEnemy.concealedFor = {};
    L._recomputeHighlights();
    L.ui.invalidateHud6aCache();
    L.ui.updateHud(S, L.uiState);
    R._activeMapPointerHover = true;
    S.hoverTile = { x: sampleEnemy.x, y: sampleEnemy.y };
    L._lastHoverKey = '';
    L._updateHoverContext();
    await frames(10);

    const bannerAfter = document.getElementById('mode-banner');
    const bannerClearedAfterRecon = Boolean(!bannerAfter || bannerAfter.classList.contains('hidden'));
    const mn1AimValidAfterRecon = Boolean(
      R._wpnPreviewTelemetry?.valid && R._wpnPreviewTelemetry?.weaponMode === 'mortar'
    );
    return { toastVisible, toastTxt, bannerClearedAfterRecon, mn1AimValidAfterRecon };
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // TEST 4: EXHAUSTING ALL SQUADS -> END TURN READY HIGHLIGHT + TOAST, NO LOOP
  // ═══════════════════════════════════════════════════════════════════════════
  const test4AllDone = await page.evaluate(async () => {
    S.units = JSON.parse(JSON.stringify(window.__step9InitUnits));
    S.fog = JSON.parse(JSON.stringify(window.__step9InitFog));
    L._heldUnitIdsThisTurn?.clear?.();
    L.uiState.heldUnitIds = L._heldUnitIdsThisTurn;
    L._turnEndPullbackDone = false;

    const lastReady = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    for (const u of S.units) {
      if (u && u.alive && u.team === 'player' && u.uid !== lastReady.uid) {
        u.ap = 0;
        u.moveApSpent = u.maxMoveAp || 3;
        u.combatApSpent = u.maxCombatAp || 2;
        u.didActionThisTurn = true;
      }
    }
    select(lastReady);
    await frames(6);
    document.getElementById('hud6a-tact-defend')?.click();
    return { lastReadyUid: lastReady.uid };
  });

  await page.waitForTimeout(500);

  const test4Res = await page.evaluate(async () => {
    await frames(10);
    const endBtn = document.getElementById('hud6a-end-turn');
    const toast = document.getElementById('click-feedback-toast');
    const title = document.getElementById('cft-title')?.textContent?.trim() || '';
    const p95FrameMs = await frames(90);
    return {
      endTurnReadyHighlighted: Boolean(endBtn && endBtn.classList.contains('is-turn-ready')),
      allDoneToastVisible: Boolean(toast && !toast.classList.contains('hidden')),
      allDoneToastText: title,
      selectedUidAfterAllDone: S.selectedUnitId,
      p95FrameMs
    };
  });

  const report = {
    ...initMeta,
    test1: {
      ...test1Pre,
      autoAdvance: test1Auto,
      autoAdvancedToNextReadySquad: Boolean(test1Auto.newSelectedUid != null && test1Auto.newSelectedUid !== test1Pre.sht1Uid && test1Auto.newSelectedAp > 0),
      dock: test1Dock,
      repeatDefendToast
    },
    test2: {
      ruClick: test2Ru,
      keyG: test2KeyG,
      enClick: test2En
    },
    test3: {
      ...test3Smoke,
      ...test3ClickAndRecon,
      mn1SmokeNoSpotHintVisible: Boolean(test3Smoke.bannerVisible && /ДЫМ/i.test(test3Smoke.bannerTxt) && test3ClickAndRecon.toastVisible)
    },
    test4: {
      ...test4AllDone,
      ...test4Res
    },
    screenshots: [shot1Path, shot2Path, shot3Path, shot4Path],
    consoleErrors: errors
  };

  const reportPath = path.join(outDir, 'step9_tactics_ux_report.json');
  fs.writeFileSync(reportPath, JSON.stringify(report, null, 2) + '\n');
  console.log('Report written to:', reportPath);
  console.log(JSON.stringify(report, null, 2));

  // ── Strict Assertions ──
  assert.deepEqual(errors, []);
  assert.match(report.gpu, /GTX 1080 Ti.*Direct3D11/i);
  assert.equal(report.scenario, 'bakhmut');
  assert.equal(report.test1.defendingImmediately, true);
  assert.equal(report.test1.rosterDefenseBadgeVisible, true);
  assert.equal(report.test1.autoAdvancedToNextReadySquad, true);
  assert.ok(report.test1.autoAdvance.newSelectedAp > 0);
  assert.equal(report.test1.dock.dockDefenseActiveStateVisible, true);
  assert.equal(report.test1.repeatDefendToast.visible, true);
  assert.match(report.test1.repeatDefendToast.text, /ОТРЯД УЖЕ В ОБОРОНЕ/i);
  assert.ok(report.test1.dock.burgerToRosterGapPx >= 8 && report.test1.dock.burgerToRosterGapPx <= 12);
  assert.equal(report.test1.dock.rosterScrollOverflowAt1080pPx, 0);
  assert.ok(report.test1.dock.freedBottomLeftHeightPx >= 180);
  assert.equal(report.test2.ruClick.rebZeroApToastVisible, true);
  assert.equal(report.test2.ruClick.text, 'НЕТ ОЧКОВ ХОДА (0/3)');
  assert.equal(report.test2.keyG.visible, true);
  assert.equal(report.test2.keyG.text, 'НЕТ ОЧКОВ ХОДА (0/3)');
  assert.equal(report.test2.enClick.visible, true);
  assert.equal(report.test2.enClick.text, 'NO ACTION POINTS (0/3)');
  assert.equal(report.test3.mn1SmokeNoSpotHintVisible, true);
  assert.equal(report.test3.bannerClearedAfterRecon, true);
  assert.equal(report.test3.mn1AimValidAfterRecon, true);
  assert.equal(report.test4.endTurnReadyHighlighted, true);
  assert.equal(report.test4.allDoneToastVisible, true);
  assert.match(report.test4.allDoneToastText, /КОНЕЦ ХОДА/i);
  assert.equal(report.test4.selectedUidAfterAllDone, report.test4.lastReadyUid);
  assert.ok(report.test4.p95FrameMs <= 16.8, `p95FrameMs=${report.test4.p95FrameMs} > 16.8`);

  console.log('[verify_step9_tactics_defense_badge_ap_toast_smoke_hint_autoadvance_d3d11] PASS');
}

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=d3d11', '--enable-webgl']
});
try {
  await withCityServer(path.resolve('dist'), (port) => run(browser, port));
} finally {
  await browser.close();
}

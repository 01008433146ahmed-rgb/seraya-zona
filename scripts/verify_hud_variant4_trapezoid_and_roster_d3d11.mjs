import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';

const outDir = path.join(os.tmpdir(), 'seraya_zona_hud_variant4');
const artifactDir = 'C:/Users/mayde/.gemini/antigravity/brain/db25001d-dd8e-4012-bb48-7e4b08355dd8';

function ensurePng1080p(buf, label) {
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  assert.deepEqual([w, h], [1920, 1080], `${label} must be native 1920x1080`);
}

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);

  // Frame Overview cleanly over the Bakhmut frontline so both allied squads and spotted enemies are crisp & prominent
  const setupInfo = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    const visModUrl = performance.getEntriesByType('resource').find((r) => r.name.includes('/src/view/visibility.js'))?.name;
    const { revealSector, visibleToPlayer } = await import(visModUrl);

    const frames = async (n = 15) => {
      const dts = [];
      let prev = await new Promise(requestAnimationFrame);
      for (let i = 0; i < n; i++) {
        const now = await new Promise(requestAnimationFrame);
        dts.push(now - prev);
        prev = now;
      }
      dts.sort((a, b) => a - b);
      return dts[Math.min(dts.length - 1, Math.ceil(dts.length * 0.95) - 1)] || 0;
    };

    // Reveal sector cleanly (without triggering 2D satellite scanner arcs) so frontline enemies are visible
    revealSector(S);
    for (const eu of S.units) {
      if (eu && eu.alive && eu.team !== 'player') {
        eu.spotted = true;
        if (eu.concealedFor) eu.concealedFor.player = false;
        if (S.fog?.player?.[eu.y]) S.fog.player[eu.y][eu.x] = 0;
      }
    }
    const spottedEnemies = S.units.filter((u) => u && u.alive && u.team !== 'player' && visibleToPlayer(S, u));

    // Canonical Bakhmut Overview framing showing all 13 allied squads + central/northern spotted enemies
    R.clearOverviewFollowUnit?.();
    R.cancelSmoothOverviewGlide?.();
    const c = R.camera;
    c.bypassBoundsClamp = true;
    c.targetX = c.goalX = 18.0;
    c.targetZ = c.goalZ = 16.8;
    c.distance = c.goalDistance = c.userCameraDistance = 40.0;
    c.pitch = c.goalPitch = 0.80;
    c.yaw = c.goalYaw = 0.0;
    c.snapToGoal(R.viewW, R.viewH);

    const firstTank = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
    if (firstTank) L.selectUnitById(firstTank.uid, { forceCenter: false });
    R.clearOverviewFollowUnit?.();
    R.cancelSmoothOverviewGlide?.();
    c.snapToGoal(R.viewW, R.viewH);
    L.ui.invalidateHud6aCache();
    L.ui.updateHud(S, L.uiState);
    L.renderer._last2dHudStaticHashValid = false;
    await frames(20);

    const dbg = R.gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? R.gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : '';
    return { gpu, spottedIds: spottedEnemies.map((u) => u.uid) };
  });

  assert.match(setupInfo.gpu, /GTX 1080 Ti.*Direct3D11/i);

  // Measure 180-frame p95 budget (60 frames active camera pan + 120 frames steady tactical overview)
  const p95FrameMs = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const dts = [];
    let prev = await new Promise(requestAnimationFrame);
    for (let i = 0; i < 180; i++) {
      if (i < 60) {
        R.camera.targetX = R.camera.goalX = 18.0 + Math.sin(i * 0.1) * 0.35;
        R.camera.snapToGoal(R.viewW, R.viewH);
      } else if (i === 60) {
        R.camera.targetX = R.camera.goalX = 18.0;
        R.camera.snapToGoal(R.viewW, R.viewH);
      }
      const now = await new Promise(requestAnimationFrame);
      dts.push(now - prev);
      prev = now;
    }
    dts.sort((a, b) => a - b);
    return Number((dts[Math.ceil(dts.length * 0.95) - 1] || 0).toFixed(2));
  });

  // Audit Node A + Node B in Shot 1 state (full HP / Turn 1 overview)
  const shot1Audit = await page.evaluate(() => {
    const strip = document.getElementById('hud6a-squad-strip');
    const stripRect = strip.getBoundingClientRect();
    const cards = [...strip.querySelectorAll('.hud6a-sq-tile')];
    const callsignBlacklist = [
      'ШТ-1', 'ШТ-2', 'ШТ-3', 'ПК-1', 'ПК-2', 'ТНК-1', 'ТНК-2',
      'БТР', 'МН-1', 'МН-2', 'БПЛА-1', 'БПЛА-2', 'РЭБ'
    ];
    const cardAudits = cards.map((btn) => {
      const r = btn.getBoundingClientRect();
      const visText = btn.innerText.replace(/\s+/g, ' ').trim();
      const hasLeakedCallsign = callsignBlacklist.some((cs) => visText.includes(cs));
      const art = btn.querySelector('.hud6a-bp-art');
      const img = btn.querySelector('.hud6a-bp-img');
      const tele = btn.querySelector('.hud6a-tele-box');
      const spark = btn.querySelector('svg.hud6a-ap-spark path');
      const segs = [...btn.querySelectorAll('.hud6a-ap-seg')];
      const filledSegs = segs.filter((s) => s.classList.contains('is-filled'));
      const hpTrack = btn.querySelector('.hud6a-bp-hp');
      const hpFill = btn.querySelector('.hud6a-bp-hp-fill');
      const beforeCs = btn.dataset.section ? getComputedStyle(btn, '::before') : null;
      return {
        id: btn.id,
        uid: btn.dataset.uid,
        unitId: btn.dataset.unitId,
        callsignAttr: btn.dataset.callsign,
        title: btn.getAttribute('title'),
        ariaLabel: btn.getAttribute('aria-label'),
        section: btn.dataset.section || null,
        sectionBg: beforeCs ? beforeCs.backgroundColor : null,
        sectionColor: beforeCs ? beforeCs.color : null,
        sectionFontWeight: beforeCs ? beforeCs.fontWeight : null,
        visText,
        hasLeakedCallsign,
        cardHeight: Number(r.height.toFixed(1)),
        artWidth: Number(art.getBoundingClientRect().width.toFixed(1)),
        artBg: getComputedStyle(art).backgroundColor,
        teleBgImage: getComputedStyle(tele).backgroundImage,
        teleBorderColor: getComputedStyle(tele).borderTopColor,
        selected: btn.classList.contains('is-selected'),
        imgLoaded: Boolean(img && img.complete && img.naturalWidth > 0),
        sparkFill: spark ? spark.getAttribute('fill') : null,
        totalSegs: segs.length,
        filledSegs: filledSegs.length,
        hpTrackH: Number(hpTrack.getBoundingClientRect().height.toFixed(1)),
        hpFillBg: getComputedStyle(hpFill).backgroundColor
      };
    });

    const markers = [...document.querySelectorAll('#hud6a-unit-markers .gz-unit-marker:not(.hidden)')];
    const markerAudits = markers.map((m) => {
      const trap = m.querySelector('.gz-um-trap');
      const cs = m.querySelector('.gz-um-cs');
      const fillPoly = m.querySelector('.gz-um-fill');
      const seams = m.querySelector('.gz-um-seams');
      const tr = trap.getBoundingClientRect();
      const cr = cs.getBoundingClientRect();
      const mr = m.getBoundingClientRect();
      const csStyle = getComputedStyle(cs);
      const mStyle = getComputedStyle(m);
      return {
        uid: Number(m.dataset.uid),
        team: m.dataset.team,
        callsign: cs.textContent.trim(),
        hpRatio: Number(m.dataset.hpRatio),
        gapPx: Number((cr.left - tr.right).toFixed(2)),
        trapW: Number(tr.width.toFixed(1)),
        trapH: Number(tr.height.toFixed(1)),
        markerBg: mStyle.backgroundColor,
        markerBorderW: mStyle.borderTopWidth,
        csColor: csStyle.color,
        csWeight: csStyle.fontWeight,
        csFontSize: csStyle.fontSize,
        csShadow: csStyle.textShadow,
        fillAttr: fillPoly.getAttribute('fill'),
        fillPts: fillPoly.getAttribute('points'),
        hasSeams: Boolean(seams && seams.getAttribute('d')?.includes('16.05')),
        inViewport: mr.left >= 0 && mr.right <= 1920 && mr.top >= 40 && mr.bottom <= 1080
      };
    });

    const backdropUsed = [...document.querySelectorAll('#hud-6a, #hud-6a *')].some(
      (el) => el.offsetWidth > 0 && getComputedStyle(el).backdropFilter !== 'none'
    );

    return {
      stripScrollOverflow: Math.max(0, strip.scrollHeight - strip.clientHeight),
      lastCardBottom: cards.length ? cards[cards.length - 1].getBoundingClientRect().bottom : 0,
      stripTop: stripRect.top,
      cardsCount: cards.length,
      cardAudits,
      markersCount: markers.length,
      allyMarkersCount: markerAudits.filter((m) => m.team === 'ally').length,
      enemyMarkersCount: markerAudits.filter((m) => m.team === 'enemy').length,
      markerAudits,
      backdropUsed
    };
  });

  // Capture Deliverable Shot 1: General battle plan with new left roster & Variant 4 overhead markers on allies & enemies
  const shot1Name = 'shot1_battle_overview_new_roster_and_slanted_trapezoid_markers_1080p.png';
  const shot1Buf = await page.screenshot({ path: path.join(outDir, shot1Name) });
  ensurePng1080p(shot1Buf, 'Shot 1');
  fs.copyFileSync(path.join(outDir, shot1Name), path.join(artifactDir, shot1Name));

  // Verify clicking a left roster card without visible callsign selects the unit cleanly
  await page.click('#hud6a-squad-strip .hud6a-sq-tile[data-callsign="ШТ-1"]');
  const clickSelectCheck = await page.evaluate(() => {
    const L = window.__gzLoop;
    const btn = document.querySelector('#hud6a-squad-strip .hud6a-sq-tile[data-callsign="ШТ-1"]');
    return {
      selectedUid: L.state.selectedUnitId,
      btnUid: Number(btn?.dataset.uid),
      isSelectedClass: Boolean(btn?.classList.contains('is-selected'))
    };
  });
  assert.equal(clickSelectCheck.selectedUid, clickSelectCheck.btnUid);
  assert.equal(clickSelectCheck.isSelectedClass, true);

  // Now stage Shot 2 + Live Hit Micro-Animation Verification:
  //   - Left roster: ШТ-1 at ХОД 2/3 (selected, 65% HP), ШТ-2 at ХОД 1/3 (30% HP -> 40% mid ochre on card or 30% + 20% crit on ШТ-3),
  //     ПК-1 at ХОД 0/3 (exhausted dim telemetry text 0.68, crisp icon & HP line)
  //   - Battlefield overhead markers: simultaneous 100%, 65%, and 30% fractional HP trapezoids on visible allies and enemies!
  const hitAnimAndShot2Audit = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;

    const findByCallsign = (cs) => {
      const btn = document.querySelector(`#hud6a-squad-strip .hud6a-sq-tile[data-callsign="${cs}"]`);
      return btn ? S.units.find((u) => u && u.uid === Number(btn.dataset.uid)) : null;
    };

    const sht1 = findByCallsign('ШТ-1');
    const sht2 = findByCallsign('ШТ-2');
    const sht3 = findByCallsign('ШТ-3');
    const pk1 = findByCallsign('ПК-1');
    const tnk1 = findByCallsign('ТНК-1');
    const btr = findByCallsign('БТР');

    // Configure partial AP states on left roster (ХОД 2/3, ХОД 1/3, ХОД 0/3)
    if (sht1) {
      sht1.maxMoveAp = 3;
      sht1.ap = 2;
      sht1.moveApSpent = 1;
    }
    if (sht2) {
      sht2.maxMoveAp = 3;
      sht2.ap = 1;
      sht2.moveApSpent = 2;
    }
    if (pk1) {
      pk1.ap = 0;
    }

    // Pick two visible spotted enemies in center viewport for 65% and 30% enemy trapezoid showcase
    const visEnemyMarkers = [...document.querySelectorAll('#hud6a-unit-markers .gz-unit-marker:not(.hidden)')]
      .filter((el) => el.dataset.team === 'enemy');
    const e1 = visEnemyMarkers[0] ? S.units.find((u) => u.uid === Number(visEnemyMarkers[0].dataset.uid)) : null;
    const e2 = visEnemyMarkers[1] ? S.units.find((u) => u.uid === Number(visEnemyMarkers[1].dataset.uid)) : null;

    // Ensure camera is completely stationary and baseline 100% frame is rendered right before applying damage!
    L.selectUnitById(sht1.uid, { forceCenter: false });
    R.clearOverviewFollowUnit?.();
    R.cancelSmoothOverviewGlide?.();
    R.camera.targetX = R.camera.goalX = 18.0;
    R.camera.targetZ = R.camera.goalZ = 17.6;
    R.camera.distance = R.camera.goalDistance = R.camera.userCameraDistance = 35.0;
    R.camera.snapToGoal(R.viewW, R.viewH);
    L.ui.invalidateHud6aCache();
    L.ui.updateHud(S, L.uiState);
    L.renderer._last2dHudStaticHashValid = false;
    await new Promise(requestAnimationFrame);
    L.renderer.render(S, L.uiState);

    const markerBefore = document.querySelector(`#hud6a-unit-markers .gz-unit-marker[data-uid="${sht1.uid}"]`);
    const csBeforeRect = markerBefore.querySelector('.gz-um-cs').getBoundingClientRect();

    // Apply exact fractional HP values:
    //   - tnk1: 100% (5 full tiers)
    //   - sht1: 65%  (3 full tiers + exact 1/4 of 4th tier; left card >50% sage-olive #4C8E68)
    //   - btr:  40%  (2 full tiers; left card 25-50% muted ochre #C28A44)
    //   - sht2: 30%  (1 full tier + exact 1/2 of 2nd tier; left card 25-50% muted ochre #C28A44)
    //   - sht3: 20%  (1 full tier; left card <25% muted brick-red #A64242)
    //   - enemy e1: 65% (3 full tiers + exact 1/4 of 4th tier in crimson)
    //   - enemy e2: 30% (1 full tier + exact 1/2 of 2nd tier in crimson)
    tnk1.maxHp = 100; tnk1.hp = 100;
    sht1.maxHp = 100; sht1.hp = 65;
    if (btr) { btr.maxHp = 100; btr.hp = 40; }
    sht2.maxHp = 100; sht2.hp = 30;
    if (sht3) { sht3.maxHp = 100; sht3.hp = 20; }
    if (e1) { e1.maxHp = 100; e1.hp = 65; }
    if (e2) { e2.maxHp = 100; e2.hp = 30; }

    L.ui.invalidateHud6aCache();
    L.ui.updateHud(S, L.uiState);
    L.renderer._last2dHudStaticHashValid = false;
    L.renderer.render(S, L.uiState);

    // Wait ~45ms (inside 0..130ms amber flash & 0..140ms 1.5px trapezoid recoil window)
    await new Promise((r) => setTimeout(r, 45));
    L.renderer.render(S, L.uiState);

    const markerMid = document.querySelector(`#hud6a-unit-markers .gz-unit-marker[data-uid="${sht1.uid}"]`);
    const trapMid = markerMid.querySelector('.gz-um-trap');
    const deltaMid = markerMid.querySelector('.gz-um-delta');
    const csMidRect = markerMid.querySelector('.gz-um-cs').getBoundingClientRect();
    const midFlashSnapshot = {
      deltaFill: deltaMid.getAttribute('fill'),
      deltaOpacity: Number(deltaMid.getAttribute('opacity')),
      deltaPoints: deltaMid.getAttribute('points'),
      recoilTransform: trapMid.style.transform,
      callsignShiftPx: Number(Math.hypot(csMidRect.left - csBeforeRect.left, csMidRect.top - csBeforeRect.top).toFixed(3))
    };

    // Wait 520ms so the 130ms flash + 300ms cubic-bezier shrink settles completely for clean Shot 2 inspection
    await new Promise((r) => setTimeout(r, 520));
    for (let i = 0; i < 6; i++) await new Promise(requestAnimationFrame);

    const getMarkerPts = (u) => {
      if (!u) return null;
      const el = document.querySelector(`#hud6a-unit-markers .gz-unit-marker[data-uid="${u.uid}"]`);
      if (!el) return null;
      return {
        callsign: el.dataset.callsign,
        team: el.dataset.team,
        hpRatio: Number(el.dataset.hpRatio),
        fillPoints: el.querySelector('.gz-um-fill').getAttribute('points'),
        deltaOpacityAfterSettle: Number(el.querySelector('.gz-um-delta').getAttribute('opacity')),
        recoilAfterSettle: el.querySelector('.gz-um-trap').style.transform
      };
    };

    const getCardInfo = (cs) => {
      const btn = document.querySelector(`#hud6a-squad-strip .hud6a-sq-tile[data-callsign="${cs}"]`);
      if (!btn) return null;
      const segs = [...btn.querySelectorAll('.hud6a-ap-seg')];
      const hpFill = btn.querySelector('.hud6a-bp-hp-fill');
      const apRow = btn.querySelector('.hud6a-ap-row');
      const img = btn.querySelector('.hud6a-bp-img');
      return {
        text: btn.querySelector('.hud6a-ap-txt')?.textContent?.trim(),
        filledSegs: segs.filter((s) => s.classList.contains('is-filled')).length,
        totalSegs: segs.length,
        hpWidth: hpFill.style.width,
        hpColor: getComputedStyle(hpFill).backgroundColor,
        apRowOpacity: Number(getComputedStyle(apRow).opacity),
        imgOpacity: Number(getComputedStyle(img).opacity)
      };
    };

    return {
      midFlashSnapshot,
      trapezoids: {
        ally100: getMarkerPts(tnk1),
        ally65: getMarkerPts(sht1),
        ally30: getMarkerPts(sht2),
        enemy65: getMarkerPts(e1),
        enemy30: getMarkerPts(e2)
      },
      cards: {
        sht1_2of3: getCardInfo('ШТ-1'),
        sht2_1of3: getCardInfo('ШТ-2'),
        pk1_0of3: getCardInfo('ПК-1'),
        btr_midHp: getCardInfo('БТР'),
        sht3_critHp: getCardInfo('ШТ-3')
      }
    };
  });

  // Capture Deliverable Shot 2: Partial AP (ХОД 2/3, 1/3, 0/3) + Fractional HP (100%, 65%, 30%) on Slanted Wing-Plates
  const shot2Name = 'shot2_partial_ap_2of3_and_fractional_hp_100_65_30_trapezoids_1080p.png';
  const shot2Buf = await page.screenshot({ path: path.join(outDir, shot2Name) });
  ensurePng1080p(shot2Buf, 'Shot 2');
  fs.copyFileSync(path.join(outDir, shot2Name), path.join(artifactDir, shot2Name));

  // Verify live EN localization parity + 1280x720 zero-overflow check
  const enCheck = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    S.lang = 'en';
    L.ui.invalidateHud6aCache();
    L.ui.updateHud(S, L.uiState);
    L.renderer._last2dHudStaticHashValid = false;
    L.renderer.render(S, L.uiState);
    await new Promise(requestAnimationFrame);
    const sections = [...document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile[data-section]')]
      .map((b) => b.dataset.section);
    const sampleApTxt = document.querySelector('#hud6a-squad-strip .hud6a-sq-tile[data-callsign="AS-1"] .hud6a-ap-txt')?.textContent?.trim();
    const overheadCallsigns = [...document.querySelectorAll('#hud6a-unit-markers .gz-unit-marker:not(.hidden) .gz-um-cs')]
      .map((el) => el.textContent.trim());
    S.lang = 'ru';
    L.ui.invalidateHud6aCache();
    L.ui.updateHud(S, L.uiState);
    L.renderer._last2dHudStaticHashValid = false;
    L.renderer.render(S, L.uiState);
    return { sections, sampleApTxt, overheadCallsigns };
  });

  await page.setViewportSize({ width: 1280, height: 720 });
  const compact720Check = await page.evaluate(async () => {
    const L = window.__gzLoop;
    L.renderer.resize();
    L.renderer._last2dHudStaticHashValid = false;
    L.renderer.render(L.state, L.uiState);
    await new Promise(requestAnimationFrame);
    const strip = document.getElementById('hud6a-squad-strip');
    const cards = [...strip.querySelectorAll('.hud6a-sq-tile')];
    return {
      overflowPx: Math.max(0, strip.scrollHeight - strip.clientHeight),
      lastBottom: cards.length ? cards[cards.length - 1].getBoundingClientRect().bottom : 0
    };
  });

  const report = {
    gpu: setupInfo.gpu,
    p95FrameMs,
    shot1Audit: {
      cardsCount: shot1Audit.cardsCount,
      stripScrollOverflow: shot1Audit.stripScrollOverflow,
      lastCardBottom: shot1Audit.lastCardBottom,
      allyMarkersCount: shot1Audit.allyMarkersCount,
      enemyMarkersCount: shot1Audit.enemyMarkersCount,
      backdropUsed: shot1Audit.backdropUsed,
      sampleCard: shot1Audit.cardAudits[0],
      sampleAllyMarker: shot1Audit.markerAudits.find((m) => m.team === 'ally'),
      sampleEnemyMarker: shot1Audit.markerAudits.find((m) => m.team === 'enemy')
    },
    hitAnimAndShot2Audit,
    enCheck,
    compact720Check,
    consoleErrorsCount: errors.length
  };
  fs.writeFileSync(path.join(outDir, 'variant4_hud_audit_report.json'), JSON.stringify(report, null, 2) + '\n');
  console.log('[variant4-hud]', JSON.stringify(report, null, 2));

  // Hard Assertions
  assert.deepEqual(errors, []);
  assert.ok(p95FrameMs <= 16.8, `Expected p95FrameMs <= 16.8ms, got ${p95FrameMs}ms`);
  assert.equal(shot1Audit.cardsCount, 13);
  assert.equal(shot1Audit.stripScrollOverflow, 0);
  assert.ok(shot1Audit.lastCardBottom <= 1080);
  assert.equal(shot1Audit.backdropUsed, false);
  for (const c of shot1Audit.cardAudits) {
    assert.equal(c.hasLeakedCallsign, false, `Card ${c.id} leaked callsign into visual text: ${c.visText}`);
    assert.match(c.visText, /^ХОД \d+\/\d+$/);
    assert.ok(c.uid && c.unitId === c.uid && c.callsignAttr && c.title && c.ariaLabel);
    assert.ok(c.cardHeight >= 36 && c.cardHeight <= 42, `Card height ${c.cardHeight} outside 36..42px`);
    assert.equal(c.artWidth, 38);
    assert.equal(c.artBg, 'rgb(20, 25, 31)'); // #14191F
    assert.equal(c.sparkFill, '#DDA155');
    assert.equal(c.imgLoaded, true);
    assert.equal(c.hpTrackH, 2);
    assert.equal(c.hpFillBg, 'rgb(76, 142, 104)'); // #4C8E68
    if (c.section) {
      assert.equal(c.sectionBg, 'rgb(18, 22, 27)'); // #12161B
      assert.equal(c.sectionColor, 'rgb(198, 207, 215)'); // #C6CFD7
    }
  }
  assert.deepEqual(
    shot1Audit.cardAudits.filter((c) => c.section).map((c) => c.section),
    ['ПЕХОТА', 'БРОНЯ', 'МИНОМЁТЫ', 'БПЛА / РЭБ']
  );

  // Node B Assertions (13 mobile allied squads + 1 HQ bunker = 14 allied markers, plus >= 4 spotted enemies)
  assert.ok(shot1Audit.allyMarkersCount >= 13);
  assert.ok(shot1Audit.enemyMarkersCount >= 4);
  for (const m of shot1Audit.markerAudits) {
    assert.equal(m.markerBg, 'rgba(0, 0, 0, 0)');
    assert.equal(m.markerBorderW, '0px');
    assert.ok(!m.callsign.includes('%'));
    assert.ok(Math.abs(m.gapPx - 6) <= 1.0, `Expected 6px gap, got ${m.gapPx}px on ${m.callsign}`);
    assert.equal(m.trapW, 19);
    assert.equal(m.trapH, 14);
    assert.equal(m.csColor, 'rgb(239, 243, 246)'); // #EFF3F6
    assert.equal(m.csWeight, '700');
    assert.equal(m.hasSeams, true);
    assert.equal(m.fillAttr, m.team === 'enemy' ? 'url(#gz-um-grad-enemy)' : 'url(#gz-um-grad-ally)');
  }

  // Hit micro-animation & fractional trapezoid math assertions
  assert.equal(hitAnimAndShot2Audit.midFlashSnapshot.deltaFill, '#F3D59B');
  assert.ok(hitAnimAndShot2Audit.midFlashSnapshot.deltaOpacity > 0.85);
  assert.match(hitAnimAndShot2Audit.midFlashSnapshot.recoilTransform, /translate3d\(-/);
  assert.equal(hitAnimAndShot2Audit.midFlashSnapshot.callsignShiftPx, 0);

  assert.equal(hitAnimAndShot2Audit.trapezoids.ally100.fillPoints, '0.85,13.20 6.05,0.80 18.55,0.80 13.35,13.20');
  assert.equal(hitAnimAndShot2Audit.trapezoids.ally65.fillPoints, '0.85,13.20 6.05,0.80 14.18,0.80 8.98,13.20');
  assert.equal(hitAnimAndShot2Audit.trapezoids.ally30.fillPoints, '0.85,13.20 6.05,0.80 9.80,0.80 4.60,13.20');
  assert.equal(hitAnimAndShot2Audit.trapezoids.enemy65.fillPoints, '0.85,13.20 6.05,0.80 14.18,0.80 8.98,13.20');
  assert.equal(hitAnimAndShot2Audit.trapezoids.enemy30.fillPoints, '0.85,13.20 6.05,0.80 9.80,0.80 4.60,13.20');
  assert.equal(hitAnimAndShot2Audit.trapezoids.ally65.deltaOpacityAfterSettle, 0);
  assert.equal(hitAnimAndShot2Audit.trapezoids.ally65.recoilAfterSettle, '');

  // Partial AP & 2px HP tier assertions
  assert.equal(hitAnimAndShot2Audit.cards.sht1_2of3.text, 'ХОД 2/3');
  assert.equal(hitAnimAndShot2Audit.cards.sht1_2of3.filledSegs, 2);
  assert.equal(hitAnimAndShot2Audit.cards.sht1_2of3.totalSegs, 3);
  assert.equal(hitAnimAndShot2Audit.cards.pk1_0of3.text, 'ХОД 0/3');
  assert.equal(hitAnimAndShot2Audit.cards.pk1_0of3.filledSegs, 0);
  assert.ok(Math.abs(hitAnimAndShot2Audit.cards.pk1_0of3.apRowOpacity - 0.68) <= 0.02);
  assert.equal(hitAnimAndShot2Audit.cards.pk1_0of3.imgOpacity, 1);
  assert.equal(hitAnimAndShot2Audit.cards.btr_midHp.hpColor, 'rgb(194, 138, 68)'); // #C28A44 (25-50%)
  assert.equal(hitAnimAndShot2Audit.cards.sht3_critHp.hpColor, 'rgb(166, 66, 66)'); // #A64242 (<25%)

  // EN Localization & 720p overflow assertions
  assert.deepEqual(enCheck.sections, ['INFANTRY', 'ARMOR', 'MORTARS', 'UAV / EW']);
  assert.equal(enCheck.sampleApTxt, 'AP 2/3');
  assert.ok(enCheck.overheadCallsigns.includes('AS-1') && enCheck.overheadCallsigns.includes('TNK-1'));
  assert.equal(compact720Check.overflowPx, 0);
  assert.ok(compact720Check.lastBottom <= 720);

  console.log('[variant4-hud] PASS');
}

fs.mkdirSync(outDir, { recursive: true });
fs.mkdirSync(artifactDir, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-webgl'] });
try {
  await withCityServer(path.resolve('dist'), (port) => run(browser, port));
} finally {
  await browser.close();
}

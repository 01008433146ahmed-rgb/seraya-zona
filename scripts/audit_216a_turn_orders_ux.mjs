import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE_URL = 'http://127.0.0.1:8765/index.html';
const OUT_DIR = path.resolve('tmp_216a_verify');
fs.mkdirSync(OUT_DIR, { recursive: true });

async function waitFrames(page, n = 8) {
  await page.evaluate((count) => new Promise((resolve) => {
    let left = count;
    const step = () => {
      if (--left <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), n);
}

async function countVisibleTopBanners(page) {
  return page.evaluate(() => {
    const ids = ['click-feedback-toast', 'hover-warn-pill', 'mode-banner', 'hud6a-enemy-turn-banner', 'hq-radio-dispatch', 'radio-comms-banner'];
    const vis = [];
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) continue;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 4 && r.height > 4 && r.top < 260) {
        vis.push({ id, top: Math.round(r.top), bottom: Math.round(r.bottom), text: (el.textContent || '').trim().slice(0, 80) });
      }
    }
    return { count: vis.length, banners: vis };
  });
}

async function checkHudOverlapAndSouthClamp(page, vw, vh) {
  await page.setViewportSize({ width: vw, height: vh });
  await page.evaluate(() => window.__gzLoop?.renderer?.resize?.());
  await waitFrames(page, 10);
  return page.evaluate(({ vwIn, vhIn }) => {
    const loop = window.__gzLoop;
    const st = loop.state;
    const r3d = loop.renderer.renderer3d;
    const cam = r3d.camera;
    const vp = cam.vpMat;
    const worldH = (st.height || 12) * 2.0;
    const zFenceSouth = worldH + 0.14;
    const centerX = cam.targetX || (st.width || 16);
    const wz = zFenceSouth + 2.0;
    const cw = vp[3] * centerX + vp[11] * wz + vp[15];
    const sy = cw > 0.01 ? (0.5 - ((vp[1] * centerX + vp[9] * wz + vp[13]) / cw) * 0.5) * vhIn : vhIn + 50;
    const hudBottomReserve = vhIn >= 1000 ? 104 : 74;
    const southBackdropGreyCubesVisible = cw > 0.01 && sy < (vhIn - hudBottomReserve);

    const els = [
      document.getElementById('hud6a-unit-card'),
      document.getElementById('hud6a-orders-group'),
      document.getElementById('hud6a-hq'),
      document.getElementById('hud6a-squad-strip'),
      document.getElementById('hud6a-end-turn')
    ].filter((el) => el && !el.classList.contains('hidden'));
    const rects = els.map((el) => el.getBoundingClientRect());
    let hudOverlapCount = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
        if (ox > 2 && oy > 2) hudOverlapCount++;
      }
    }
    return { viewport: `${vwIn}x${vhIn}`, hudOverlapCount, southBackdropGreyCubesVisible };
  }, { vwIn: vw, vhIn: vh });
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--renderer-process-limit=1',
      '--js-flags=--max-old-space-size=384',
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist'
    ]
  });
  const report = { ok: false, failed: [], metrics: {} };
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on('pageerror', (err) => consoleErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 25000 });
    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'advantage',
        combatDifficulty: 'standard',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
    });
    await page.waitForFunction(() => {
      return document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile').length >= 13 &&
        Boolean(window.__gzLoop?.renderer?.renderer3d?.camera);
    }, { timeout: 25000 });
    await page.evaluate(() => window.__gzLoop?.renderer?.resize?.());
    await waitFrames(page, 16);

    // ── NODE 1: Ambush suppression + Turn 2 start -> min AP >= 2 (0/4 paralysis fixed!) + suppressed badge ──
    const node1Res = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const st = loop.state;
      // Apply heavy enemy ambush/suppression penalties to ШТ-1 and ПХ-1 at end of Turn 1
      const sht1 = st.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const ph1 = st.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
      for (const u of [sht1, ph1]) {
        if (!u) continue;
        u.status = 'suppressed';
        u.suppressed = true;
        u.suppressedTurns = 1;
        u.suppressedApPenalty = 4; // Extreme penalty that used to drop AP to 0 or 1!
        u.inSupply = false;
        u.outOfSupplyTurns = 2;
        u.ap = 0;
      }
      // Advance to Turn 2 player start via core UnitManager.startTeamTurn
      st.turn = 2;
      st.activeTeam = 'player';
      const mod = await import('./src/core/units.js');
      mod.startTeamTurn(st, 'player');
      let zeroApAtNewTurnStartCount = 0;
      for (const u of st.units) {
        if (!u || !u.alive || u.team !== 'player' || u.embarkedInId != null || u.critWounded) continue;
        if ((u.maxAp || 0) > 0 && (u.ap || 0) <= 0) zeroApAtNewTurnStartCount++;
      }
      if (sht1) {
        loop.selectUnitById(sht1.uid);
      }
      loop._recomputeHighlights();
      loop.ui?.invalidateHud6aCache?.();
      loop.ui.updateHud(st, loop.uiState);
      const badgeEl = document.getElementById('hud6a-uc-status-badge');
      const badgeText = (badgeEl && !badgeEl.classList.contains('hidden')) ? (badgeEl.textContent || '').trim() : '';
      const moveCount = (st.highlights?.move || []).length;
      return {
        zeroApAtNewTurnStartCount,
        sht1Ap: sht1?.ap ?? -1,
        sht1MaxAp: sht1?.maxAp ?? -1,
        ph1Ap: ph1?.ap ?? -1,
        ph1MaxAp: ph1?.maxAp ?? -1,
        postAmbushTurnStartMinAp: Math.min(sht1?.ap ?? 0, ph1?.ap ?? 0),
        suppressedBadgeText: badgeText,
        moveTilesAvailable: moveCount
      };
    });
    await waitFrames(page, 10);
    await page.screenshot({ path: path.join(OUT_DIR, '216a_turn2_after_ambush_infantry_playable_ap_and_suppressed_badge.png') });
    report.metrics.node1 = node1Res;

    // ── NODE 2.1: Mortar (МН-1) with 1/3 AP in normal mode -> hover & click empty street 3 tiles north -> 0 blast cross, no "Отметь ОД" ──
    const mortarBtn = page.locator('#hud6a-squad-strip .hud6a-sq-tile').filter({ hasText: 'МН-1' }).first();
    await mortarBtn.click();
    await page.waitForTimeout(400);
    await waitFrames(page, 8);
    const mortarTargetPt = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const mor = st.units.find((u) => u && u.uid === st.selectedUnitId);
      if (!mor) return null;
      mor.ap = 1;
      st.activeActionMode = 'normal';
      loop.uiState.weaponExplicitUid = null;
      loop.uiState.weaponExplicitSlot = null;
      loop._recomputeHighlights();
      loop.ui?.invalidateHud6aCache?.();
      loop.ui.updateHud(st, loop.uiState);
      // Find an empty road/street tile 3 tiles north of МН-1
      const tx = mor.x;
      const ty = Math.max(0, mor.y - 3);
      const pt = loop.renderer.renderer3d.projectTileToScreen(st, tx, ty, 0.2);
      return { morUid: mor.uid, tx, ty, sx: pt?.x, sy: pt?.y };
    });
    if (mortarTargetPt && mortarTargetPt.sx) {
      await page.mouse.move(mortarTargetPt.sx, mortarTargetPt.sy, { steps: 5 });
      await page.waitForTimeout(250);
      await waitFrames(page, 6);
      await page.mouse.click(mortarTargetPt.sx, mortarTargetPt.sy);
      await page.waitForTimeout(220);
      await waitFrames(page, 6);
    }
    const mortarNormalCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const r3d = loop.renderer.renderer3d;
      const mor = st.units.find((u) => u && u.uid === st.selectedUnitId);
      const allText = (document.getElementById('click-feedback-toast')?.textContent || '') + ' ' + (document.getElementById('hover-warn-pill')?.textContent || '');
      return {
        mortarNormalEmptyTileSplashEdges: r3d._lastMortarNormalEmptySplashEdges || 0,
        hoverFireLineActive: Boolean(loop.uiState.hoverFireLine),
        mortarAmmoStillFull: (mor?.ammo ?? 3) === (mor?.maxAmmo ?? 3),
        brokenOtmetOdStringFound: /Отметь\s+ОД/i.test(allText)
      };
    });
    const mortarBanners = await countVisibleTopBanners(page);
    await page.screenshot({ path: path.join(OUT_DIR, '216a_mortar_normal_mode_empty_road_no_blast_cross.png') });

    // Also test explicit `1 МИНОМЁТ` button at 3/3 AP -> amber aim works
    const mortarExplicitAimOk = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const mor = st.units.find((u) => u && u.uid === st.selectedUnitId);
      if (mor) mor.ap = 3;
      loop._recomputeHighlights();
      loop.ui?.invalidateHud6aCache?.();
      loop.ui.updateHud(st, loop.uiState);
      loop.setAssaultWeaponMode('mg');
      loop.ui?.invalidateHud6aCache?.();
      loop.ui.updateHud(st, loop.uiState);
      const btn = document.getElementById('hud6a-w-mg');
      return Boolean(btn && btn.classList.contains('is-manual-aim'));
    });
    report.metrics.node2_mortar = { ...mortarNormalCheck, mortarTopBannerCount: mortarBanners.count, mortarExplicitAimOk };

    // ── NODE 2.2 + 3.3: EW (РЭБ) passive dome ring 4 tiles, click КУПОЛ РЭБ -> calm info (no error), End Turn dark steel (0 red/amber) ──
    const ewBtn = page.locator('#hud6a-squad-strip .hud6a-sq-tile').filter({ hasText: 'РЭБ' }).first();
    await ewBtn.click();
    await page.waitForTimeout(450);
    await waitFrames(page, 10);
    await page.locator('#hud6a-w-mg').click();
    await page.waitForTimeout(220);
    await waitFrames(page, 8);
    const ewShotBuf = await page.screenshot({ path: path.join(OUT_DIR, '216a_ew_passive_dome_ring_and_dark_steel_end_turn.png') });
    const ewCheck = await page.evaluate(async (pngB64) => {
      const loop = window.__gzLoop;
      const r3d = loop.renderer.renderer3d;
      const toast = document.getElementById('click-feedback-toast');
      const toastTone = toast?.className || '';
      const toastTxt = (toast?.textContent || '').trim();
      const ewClickThrowsErrorToast = /danger|warn|err/i.test(toastTone) || /уже выполнил/i.test(toastTxt);
      const endBtn = document.getElementById('hud6a-end-turn');
      const endRect = endBtn ? endBtn.getBoundingClientRect() : null;
      let endTurnRedPixels = 0;
      let endTurnAmberPixels = 0;
      if (endRect && endRect.width > 10) {
        const resp = await fetch(`data:image/png;base64,${pngB64}`);
        const blob = await resp.blob();
        const bmp = await createImageBitmap(blob);
        const c = document.createElement('canvas');
        c.width = bmp.width; c.height = bmp.height;
        const ctx = c.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(bmp, 0, 0);
        bmp.close();
        const x0 = Math.max(0, Math.floor(endRect.left));
        const y0 = Math.max(0, Math.floor(endRect.top));
        const w = Math.min(c.width - x0, Math.ceil(endRect.width));
        const h = Math.min(c.height - y0, Math.ceil(endRect.height));
        // Scan button background + 4 border strips (top/bottom 18px + left/right 14px) excluding ClearType white-glyph subpixel fringes
        const d = ctx.getImageData(x0, y0, w, h).data;
        for (let py = 0; py < h; py++) {
          for (let px = 0; px < w; px++) {
            const inTextBand = py >= 18 && py <= h - 18 && px >= 14 && px <= w - 14;
            if (inTextBand) continue;
            const idx = (py * w + px) * 4;
            const r = d[idx], g = d[idx + 1], b = d[idx + 2];
            if (r > 110 && r - g > 40 && r - b > 40) endTurnRedPixels++;
            if (r > 170 && g > 115 && b < 85 && (r - b) > 85) endTurnAmberPixels++;
          }
        }
      }
      return {
        ewDomePerimeterEdges: r3d._lastEwDomePerimeterEdges || 0,
        ewTileLabel: (document.getElementById('hud6a-w-mg-lbl')?.textContent || '').trim(),
        ewToastText: toastTxt,
        ewClickThrowsErrorToast,
        endTurnRedPixels,
        endTurnAmberPixels
      };
    }, ewShotBuf.toString('base64'));
    report.metrics.node2_ew = ewCheck;

    // ── NODE 2.3 + 3.2: ПОДВОЗ (hq_resupply) 4-tile HQ ring + click out-of-range -> STRICTLY 1 banner + click roster card exits cleanly ──
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const mor = st.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
      if (mor) mor.ammo = Math.max(0, (mor.maxAmmo || 3) - 1);
      loop.ui?.invalidateHud6aCache?.();
      loop.ui.updateHud(st, loop.uiState);
    });
    await waitFrames(page, 6);
    await page.locator('#hud6a-hq-sup').click();
    await page.waitForTimeout(400);
    await waitFrames(page, 10);
    // Click far north tile (outside 4-tile HQ zone) -> refusal toast MUST be strictly 1 banner!
    await page.mouse.click(960, 260);
    await page.waitForTimeout(180);
    await waitFrames(page, 6);
    const podvozBanners = await countVisibleTopBanners(page);
    const podvozZoneEdges = await page.evaluate(() => window.__gzLoop.renderer.renderer3d._lastPodvozZonePerimeterEdges || 0);
    await page.screenshot({ path: path.join(OUT_DIR, '216a_podvoz_4tile_hq_ring_and_single_refusal_banner.png') });

    // Click ТНК-1 in bottom roster -> cleanly exits hq_resupply to normal and selects ТНК-1
    await page.locator('#hud6a-squad-strip .hud6a-sq-tile').filter({ hasText: 'ТНК-1' }).first().click();
    await page.waitForTimeout(350);
    await waitFrames(page, 6);
    const podvozExitRes = await page.evaluate(() => {
      const st = window.__gzLoop.state;
      const sel = st.units.find((u) => u && u.uid === st.selectedUnitId);
      return { activeActionMode: st.activeActionMode, selectedTypeId: sel?.typeId || null };
    });
    report.metrics.node2_podvoz = {
      podvozZonePerimeterEdges: podvozZoneEdges,
      maxConcurrentTopBanners: podvozBanners.count,
      podvozBanners: podvozBanners.banners,
      exitedToNormalOnRosterClick: podvozExitRes.activeActionMode === 'normal' && podvozExitRes.selectedTypeId === 'tnk'
    };

    // ── NODE 2.4 + 3.2: АРТА strike -> 0 snap-back during strike, 0 hover toast leak, smooth return to ШТ-1 after strike! ──
    await page.locator('#hud6a-squad-strip .hud6a-sq-tile').filter({ hasText: 'ШТ-1' }).first().click();
    await page.waitForTimeout(400);
    await waitFrames(page, 8);
    const artySetup = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const sht1 = st.units.find((u) => u && u.uid === st.selectedUnitId);
      if (sht1) sht1.ap = Math.max(2, sht1.ap || 2);
      const hqArt = st.hqSupport?.player?.hq_artillery || st.hqSupport?.hq_artillery;
      if (hqArt) {
        hqArt.charges = Math.max(1, hqArt.charges || 1);
        hqArt.cooldown = 0;
        hqArt.cooldownLeft = 0;
      }
      if (st.hommHqSlot) {
        st.hommHqSlot.used = false;
      }
      // Reveal a northern target tile
      const tx = 8, ty = 2;
      if (st.fog?.player?.[ty]) st.fog.player[ty][tx] = 0;
      loop.ui?.invalidateHud6aCache?.();
      loop.ui.updateHud(st, loop.uiState);
      return { sht1Uid: sht1?.uid, tx, ty };
    });
    await page.locator('#hud6a-hq-art').click();
    await page.waitForTimeout(250);
    // Execute HQ artillery directly on northern tile (8, 2) while mouse stays in north
    await page.mouse.move(960, 220);
    await page.evaluate(({ tx, ty }) => {
      window.__gzLoop._handleMapClick(tx, ty, 960, 220);
    }, { tx: artySetup.tx, ty: artySetup.ty });

    // Sample during strike lock (after 400ms initial glide to northern epicenter): verify 0 snap-back and 0 hover toast leak ("нужно 14 ОД")
    await page.waitForTimeout(420);
    let artyCameraSnapBackFramesDuringStrike = 0;
    let strikeCinematicHoverToastLeak = 0;
    for (let sIdx = 0; sIdx < 5; sIdx++) {
      await page.waitForTimeout(220);
      const sample = await page.evaluate(({ tx, ty }) => {
        const loop = window.__gzLoop;
        const r3d = loop.renderer.renderer3d;
        const locked = loop._isHqStrikeCamLocked();
        const camZ = r3d.camera.targetZ;
        const targetZ = (ty + 0.5) * 2.0;
        const hovPill = document.getElementById('hover-warn-pill');
        const hovVis = Boolean(hovPill && !hovPill.classList.contains('hidden') && (hovPill.textContent || '').trim().length > 0);
        return { locked, camZ, targetZ, hovVis };
      }, { tx: artySetup.tx, ty: artySetup.ty });
      if (sample.locked && sample.camZ > 15.5) artyCameraSnapBackFramesDuringStrike++;
      if (sample.hovVis) strikeCinematicHoverToastLeak++;
    }

    // Wait for PiP + all 5 blasts + _hqStrikeCamLock to finish, then +950ms for smooth Overview camera return back to ШТ-1!
    await page.waitForFunction(() => {
      const loop = window.__gzLoop;
      return !loop._isHqStrikeCamLocked() && !loop._demo3dCtrl?.isActive?.() && !loop.uiState?.executingHqId;
    }, { timeout: 8000 });
    await page.waitForTimeout(1050);
    await waitFrames(page, 20);
    const artyReturnRes = await page.evaluate(({ sht1Uid }) => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const u = st.units.find((it) => it && it.uid === sht1Uid);
      const pt = u ? loop.renderer.renderer3d.projectTileToScreen(st, u.x, u.y, 0.5) : null;
      const fracX = pt && pt.visible ? +(pt.x / 1920).toFixed(3) : -1;
      const fracY = pt && pt.visible ? +(pt.y / 1080).toFixed(3) : -1;
      return {
        selectedUid: st.selectedUnitId,
        fracX,
        fracY,
        artyPostStrikeReturnToSquad: Boolean(pt && pt.visible && fracX >= 0.35 && fracX <= 0.65 && fracY >= 0.30 && fracY <= 0.88)
      };
    }, { sht1Uid: artySetup.sht1Uid });
    await page.screenshot({ path: path.join(OUT_DIR, '216a_arta_post_strike_camera_returned_to_active_squad.png') });
    report.metrics.node2_arty = {
      artyCameraSnapBackFramesDuringStrike,
      strikeCinematicHoverToastLeak,
      ...artyReturnRes
    };

    // Wait for any toast timer / camera glide to settle, then verify strict 0 idle HUD DOM writes
    await page.waitForTimeout(600);
    await waitFrames(page, 10);
    const idleHudDomWrites = await page.evaluate(async () => {
      let writes = 0;
      const obs = new MutationObserver((m) => { writes += m.length; });
      const hud = document.getElementById('hud-6a');
      if (hud) obs.observe(hud, { attributes: true, childList: true, subtree: true, characterData: true });
      await new Promise((r) => setTimeout(r, 320));
      obs.disconnect();
      return writes;
    });

    const layout1080 = await checkHudOverlapAndSouthClamp(page, 1920, 1080);
    const layout720 = await checkHudOverlapAndSouthClamp(page, 1280, 720);
    report.metrics.idleHudDomWrites = idleHudDomWrites;
    report.metrics.layout1080 = layout1080;
    report.metrics.layout720 = layout720;
    report.metrics.consoleErrors = consoleErrors;

    // Hard assertions
    const fail = (m) => report.failed.push(m);
    if (node1Res.zeroApAtNewTurnStartCount !== 0) fail(`zeroApAtNewTurnStartCount=${node1Res.zeroApAtNewTurnStartCount}`);
    if (node1Res.postAmbushTurnStartMinAp < 2) fail(`postAmbushTurnStartMinAp=${node1Res.postAmbushTurnStartMinAp} < 2`);
    if (!node1Res.suppressedBadgeText) fail('suppressedBadgeText empty');
    if (mortarNormalCheck.mortarNormalEmptyTileSplashEdges !== 0) fail(`mortarNormalEmptyTileSplashEdges=${mortarNormalCheck.mortarNormalEmptyTileSplashEdges}`);
    if (mortarNormalCheck.brokenOtmetOdStringFound) fail('brokenOtmetOdStringFound=true');
    if (!mortarExplicitAimOk) fail('mortarExplicitAimOk=false');
    if (ewCheck.ewDomePerimeterEdges <= 0) fail('ewDomePerimeterEdges=0');
    if (ewCheck.ewClickThrowsErrorToast) fail('ewClickThrowsErrorToast=true');
    if (ewCheck.endTurnRedPixels > 0) fail(`endTurnRedPixels=${ewCheck.endTurnRedPixels}`);
    if (ewCheck.endTurnAmberPixels > 0) fail(`endTurnAmberPixels=${ewCheck.endTurnAmberPixels}`);
    if (podvozZoneEdges <= 0) fail('podvozZonePerimeterEdges=0');
    if (podvozBanners.count > 1) fail(`maxConcurrentTopBanners=${podvozBanners.count} > 1`);
    if (!report.metrics.node2_podvoz.exitedToNormalOnRosterClick) fail('podvoz did not exit on roster click');
    if (artyCameraSnapBackFramesDuringStrike > 0) fail(`artyCameraSnapBackFramesDuringStrike=${artyCameraSnapBackFramesDuringStrike}`);
    if (strikeCinematicHoverToastLeak > 0) fail(`strikeCinematicHoverToastLeak=${strikeCinematicHoverToastLeak}`);
    if (!artyReturnRes.artyPostStrikeReturnToSquad) fail(`artyPostStrikeReturnToSquad=false (${artyReturnRes.fracX}, ${artyReturnRes.fracY})`);
    if (idleHudDomWrites > 0) fail(`idleHudDomWrites=${idleHudDomWrites}`);
    if (layout1080.hudOverlapCount > 0 || layout720.hudOverlapCount > 0) fail('hudOverlapCount > 0');
    if (layout1080.southBackdropGreyCubesVisible || layout720.southBackdropGreyCubesVisible) fail('southBackdropGreyCubesVisible=true');
    if (consoleErrors.length > 0) fail(`consoleErrors=${consoleErrors.length}`);

    report.ok = report.failed.length === 0;
  } finally {
    await browser.close();
  }
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}

run().catch((e) => { console.error(e); process.exit(1); });

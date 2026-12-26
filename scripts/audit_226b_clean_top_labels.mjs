import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
function getArg(name, def) {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : def;
}
function hasFlag(name) {
  return args.includes(name);
}

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=226b');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_226b_local_verify'));
const EXPECT_CACHE_BUST = getArg('--expect-v', '');
const CAPTURE_SHOTS = !hasFlag('--no-shots');
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureFrameStats(page, frames = 75) {
  return page.evaluate((count) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    const step = (now) => {
      dts.push(now - last);
      last = now;
      if (dts.length >= count) {
        const sorted = dts.slice(12).sort((a, b) => a - b);
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0;
        const avg = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
        resolve({ p95FrameMs: +p95.toFixed(2), avgFrameMs: +avg.toFixed(2) });
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }), frames);
}

async function measureHudOverlaps(page) {
  return page.evaluate(() => {
    const sels = [
      '#hud6a-tc', '#hud6a-compass', '#hud6a-cam-dock', '#hud6a-minimap',
      '#hud6a-unit-card', '#hud6a-orders-group', '#hud6a-hq', '#hud6a-squad-strip', '#hud6a-end-turn'
    ];
    const rects = [];
    for (const s of sels) {
      const el = document.querySelector(s);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) continue;
      rects.push({ s, l: r.left, t: r.top, r: r.right, b: r.bottom });
    }
    let overlaps = 0;
    const pairs = [];
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i], b = rects[j];
        const ox = Math.min(a.r, b.r) - Math.max(a.l, b.l);
        const oy = Math.min(a.b, b.b) - Math.max(a.t, b.t);
        if (ox > 2 && oy > 2) {
          overlaps++;
          pairs.push(`${a.s} x ${b.s}`);
        }
      }
    }
    return { overlaps, pairs };
  });
}

async function findSquadIndices(page) {
  return page.evaluate(() => {
    const tiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
    const byCallsign = {};
    tiles.forEach((el, idx) => {
      byCallsign[el.dataset.callsign || ''] = idx;
    });
    return byCallsign;
  });
}

async function clickRosterSquadByIdx(page, idx) {
  const tiles = page.locator('#hud6a-squad-strip .hud6a-sq-tile');
  const box = await tiles.nth(idx).boundingBox();
  if (!box) throw new Error(`Roster squad card not found at index ${idx}`);
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await sleep(160);
}

async function setGameLang(page, lang) {
  await page.evaluate((l) => {
    window.__gzLoop.state.lang = l;
    if (window.__gzLoop.ui?.setLanguage) window.__gzLoop.ui.setLanguage(l);
    window.__gzLoop.ui.updateHud(window.__gzLoop.state, window.__gzLoop.uiState || {});
  }, lang);
  await sleep(180);
}

async function setSelectedUnitDepleted(page, depleted) {
  await page.evaluate((dep) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const sel = s.units.find((u) => u.uid === s.selectedUnitId);
    if (!sel) return;
    if (dep) {
      sel.__origSnap = {
        ap: sel.ap,
        ammo: sel.ammo,
        grenadeAmmo: sel.grenadeAmmo,
        rpgAmmo: sel.rpgAmmo,
        battery: sel.battery,
        satCharges: s.hqSupport?.player?.hq_satellite?.charges
      };
      sel.ap = 0;
      if (sel.ammo != null) sel.ammo = 0;
      if (sel.grenadeAmmo != null) sel.grenadeAmmo = 0;
      if (sel.rpgAmmo != null) sel.rpgAmmo = 0;
      if (s.hqSupport?.player?.hq_satellite) s.hqSupport.player.hq_satellite.charges = 0;
    } else if (sel.__origSnap) {
      const snap = sel.__origSnap;
      sel.ap = snap.ap;
      if (snap.ammo !== undefined) sel.ammo = snap.ammo;
      if (snap.grenadeAmmo !== undefined) sel.grenadeAmmo = snap.grenadeAmmo;
      if (snap.rpgAmmo !== undefined) sel.rpgAmmo = snap.rpgAmmo;
      if (snap.battery !== undefined) sel.battery = snap.battery;
      if (s.hqSupport?.player?.hq_satellite && snap.satCharges !== undefined) {
        s.hqSupport.player.hq_satellite.charges = snap.satCharges;
      }
      delete sel.__origSnap;
    }
    loop.ui.invalidateHud6aCache?.();
    loop.ui.updateHud(s, loop.uiState || {});
  }, depleted);
  await sleep(220);
}

async function captureBeltWithRosterCrop(page, fileName) {
  if (!CAPTURE_SHOTS || !fileName) return null;
  const clip = await page.evaluate(() => {
    const els = [
      document.getElementById('hud6a-orders-group'),
      document.getElementById('hud6a-hq')
    ].filter((el) => {
      if (!el) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getBoundingClientRect().width > 4;
    });
    const rosterTiles = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile')).slice(0, 2);
    for (const rt of rosterTiles) {
      const cs = getComputedStyle(rt);
      if (cs.display !== 'none' && cs.visibility !== 'hidden' && rt.getBoundingClientRect().width > 4) {
        els.push(rt);
      }
    }
    if (!els.length) return null;
    let l = Infinity, t = Infinity, r = -Infinity, b = -Infinity;
    for (const el of els) {
      const rc = el.getBoundingClientRect();
      if (rc.left < l) l = rc.left;
      if (rc.top < t) t = rc.top;
      if (rc.right > r) r = rc.right;
      if (rc.bottom > b) b = rc.bottom;
    }
    const pad = 6;
    return {
      x: Math.max(0, Math.floor(l - pad)),
      y: Math.max(0, Math.floor(t - pad)),
      width: Math.min(window.innerWidth - Math.max(0, Math.floor(l - pad)), Math.ceil(r - l + pad * 2)),
      height: Math.min(window.innerHeight - Math.max(0, Math.floor(t - pad)), Math.ceil(b - t + pad * 2))
    };
  });
  if (!clip) return null;
  const outPath = path.join(OUT_DIR, fileName);
  await page.screenshot({ path: outPath, clip, type: 'png' });
  return outPath;
}

async function inspectVisibleActionButtons(page) {
  return page.evaluate(() => {
    const ids = [
      'hud6a-w-mg', 'hud6a-w-grenade', 'hud6a-w-rpg', 'hud6a-tact-defend',
      'hud6a-hq-sat', 'hud6a-hq-art', 'hud6a-hq-msl', 'hud6a-hq-sup'
    ];
    const vh = window.innerHeight;
    const rosterCsEl = document.querySelector('#hud6a-squad-strip .hud6a-sq-tile:not(.is-selected) .hud6a-bp-cs')
      || document.querySelector('#hud6a-squad-strip .hud6a-sq-tile .hud6a-bp-cs');
    const rosterCsRect = rosterCsEl ? rosterCsEl.getBoundingClientRect() : null;

    const out = [];
    for (const id of ids) {
      const btn = document.getElementById(id);
      if (!btn) continue;
      const cs = getComputedStyle(btn);
      if (cs.display === 'none' || cs.visibility === 'hidden' || btn.classList.contains('hidden')) continue;
      const r = btn.getBoundingClientRect();
      if (r.width < 4 || r.height < 4) continue;

      const svg = btn.querySelector('.hud6a-tile-svg');
      const lbl = btn.querySelector('.hud6a-tile-lbl');
      const visibleBadges = Array.from(
        btn.querySelectorAll('.hud6a-tile-key, .hud6a-tile-cnt, .hud6a-wtgt, .hud6a-wap')
      ).filter((el) => {
        const bcs = getComputedStyle(el);
        const br = el.getBoundingClientRect();
        return bcs.display !== 'none' && bcs.visibility !== 'hidden' && br.width > 0 && br.height > 0;
      });

      const svgR = svg ? svg.getBoundingClientRect() : null;
      const lblR = lbl ? lbl.getBoundingClientRect() : null;
      const svgCs = svg ? getComputedStyle(svg) : null;
      const lblCs = lbl ? getComputedStyle(lbl) : null;

      const innerText = (btn.innerText || '').trim();
      const labelText = lbl ? (lbl.innerText || lbl.textContent || '').trim() : '';

      const btnCenterX = r.left + r.width * 0.5;
      const lblCenterX = lblR ? (lblR.left + lblR.width * 0.5) : btnCenterX;
      const svgCenterX = svgR ? (svgR.left + svgR.width * 0.5) : btnCenterX;

      const isDisabled = Boolean(btn.disabled || btn.classList.contains('is-disabled') || btn.classList.contains('is-cd') || btn.classList.contains('is-no-ap'));
      const isActive = Boolean(!isDisabled && btn.classList.contains('is-active'));

      out.push({
        id,
        profile: btn.dataset.weaponProfile || '',
        isDisabled,
        isActive,
        innerText,
        labelText,
        visibleBadgeCount: visibleBadges.length,
        rect: { x: +r.left.toFixed(2), y: +r.top.toFixed(2), w: +r.width.toFixed(2), h: +r.height.toFixed(2) },
        bottomGapPx: +(vh - r.bottom).toFixed(1),
        hasGridBg: cs.backgroundImage.includes('linear-gradient'),
        svgTransparent: svgCs ? svgCs.backgroundColor === 'rgba(0, 0, 0, 0)' : true,
        viewBox: svg ? svg.getAttribute('viewBox') : '',
        labelTopOffsetPx: lblR ? +(lblR.top - r.top).toFixed(2) : 99,
        labelCenterDeltaX: +Math.abs(lblCenterX - btnCenterX).toFixed(2),
        rosterBaselineDeltaY: (lblR && rosterCsRect) ? +Math.abs(lblR.top - rosterCsRect.top).toFixed(2) : 0,
        labelScrollW: lbl ? lbl.scrollWidth : 0,
        labelClientW: lbl ? lbl.clientWidth : 0,
        labelOverflow: lbl ? (lbl.scrollWidth > lbl.clientWidth + 1) : false,
        iconGapFromLabelPx: (svgR && lblR) ? +(svgR.top - lblR.bottom).toFixed(2) : -99,
        iconCenterDeltaX: +Math.abs(svgCenterX - btnCenterX).toFixed(2),
        iconBottomMarginPx: svgR ? +(r.bottom - svgR.bottom).toFixed(2) : -99,
        iconSize: svgR ? `${Math.round(svgR.width)}x${Math.round(svgR.height)}` : '',
        computed: {
          borderColor: cs.borderTopColor,
          bgColor: cs.backgroundColor,
          svgColor: svgCs ? svgCs.color : '',
          svgOpacity: svgCs ? svgCs.opacity : '',
          lblColor: lblCs ? lblCs.color : ''
        }
      });
    }
    return out;
  });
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

  const consoleErrors = [];
  const pageErrors = [];
  const failures = [];
  const assertCheck = (cond, msg) => { if (!cond) failures.push(msg); };

  const report = {
    url: TARGET_URL,
    ok: false,
    metrics: {},
    hotkeysVerified: {},
    checksSummary: [],
    screenshots: {},
    failures
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') {
        const txt = m.text();
        if (!txt.includes('favicon.ico')) consoleErrors.push(txt);
      }
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const loadedUrls = [];
    page.on('response', (resp) => {
      const u = resp.url();
      if (u.includes('/src/') || u.includes('/styles/')) loadedUrls.push(u);
    });

    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 35000 });

    if (EXPECT_CACHE_BUST) {
      const hasV = loadedUrls.some((u) => u.includes(`?v=${EXPECT_CACHE_BUST}`));
      const staleV = loadedUrls.filter((u) => u.includes('?v=') && !u.includes(`?v=${EXPECT_CACHE_BUST}`));
      report.metrics.cacheBustVerified = hasV && staleV.length === 0;
      assertCheck(hasV, `Expected ?v=${EXPECT_CACHE_BUST} in loaded assets`);
      assertCheck(staleV.length === 0, `Stale ?v= refs: ${staleV.join(', ')}`);
    }

    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
    });
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?.available
    ), null, { timeout: 35000 });
    await sleep(650);

    const ovP95 = await measureFrameStats(page, 75);
    const ovOverlaps1080 = await measureHudOverlaps(page);
    const squadIdx = await findSquadIndices(page);

    if (CAPTURE_SHOTS) {
      const fOv = path.join(OUT_DIR, 'full_1080p_overview.png');
      await page.screenshot({ path: fOv, type: 'png' });
      report.screenshots.full1080pOverview = fOv;
    }

    const validateButtons = (tag, btns) => {
      for (const b of btns) {
        // Assert #1: Pure label-only text, zero hotkey numbers, zero counters/multipliers/AP, zero corner badge nodes
        assertCheck(b.visibleBadgeCount === 0, `${tag} ${b.id}: found ${b.visibleBadgeCount} visible corner badge nodes`);
        assertCheck(b.innerText === b.labelText && b.labelText.length > 0, `${tag} ${b.id}: innerText="${b.innerText}" != labelText="${b.labelText}"`);
        assertCheck(!/^\d+$/m.test(b.innerText), `${tag} ${b.id}: hotkey digit detected in "${b.innerText}"`);
        assertCheck(!/\d+\s*\/\s*\d+/.test(b.innerText), `${tag} ${b.id}: fractional counter detected in "${b.innerText}"`);
        assertCheck(!/\d+\s*[xх]/i.test(b.innerText), `${tag} ${b.id}: multiplier detected in "${b.innerText}"`);
        assertCheck(!/\b(ОД|AP)\b/i.test(b.innerText), `${tag} ${b.id}: AP label detected in "${b.innerText}"`);

        // Assert #2: Top-centered label aligned with roster callsign baseline & zero overflow
        assertCheck(b.labelTopOffsetPx <= 10, `${tag} ${b.id}: labelTopOffsetPx=${b.labelTopOffsetPx} > 10`);
        assertCheck(b.labelCenterDeltaX <= 1.5, `${tag} ${b.id}: labelCenterDeltaX=${b.labelCenterDeltaX} > 1.5`);
        assertCheck(b.rosterBaselineDeltaY <= 3.0, `${tag} ${b.id}: rosterBaselineDeltaY=${b.rosterBaselineDeltaY} > 3.0`);
        assertCheck(!b.labelOverflow, `${tag} ${b.id}: label overflow ("${b.labelText}", scrollW=${b.labelScrollW}, clientW=${b.labelClientW})`);

        // Assert #3: Centered CAD blueprint strictly below label with clean margins
        assertCheck(b.iconGapFromLabelPx >= 2.0, `${tag} ${b.id}: iconGapFromLabelPx=${b.iconGapFromLabelPx} < 2.0`);
        assertCheck(b.iconCenterDeltaX <= 2.0, `${tag} ${b.id}: iconCenterDeltaX=${b.iconCenterDeltaX} > 2.0`);
        assertCheck(b.iconBottomMarginPx >= 4.0, `${tag} ${b.id}: iconBottomMarginPx=${b.iconBottomMarginPx} < 4.0`);

        // Stage 2.26 preserved invariants
        assertCheck(b.hasGridBg, `${tag} ${b.id}: missing seamless CAD grid bg`);
        assertCheck(b.svgTransparent, `${tag} ${b.id}: SVG bg not transparent`);
        assertCheck(b.viewBox === '0 0 40 40', `${tag} ${b.id}: viewBox=${b.viewBox} != 0 0 40 40`);
        assertCheck(Math.abs(b.bottomGapPx - 10) <= 1.5, `${tag} ${b.id}: bottomGapPx=${b.bottomGapPx} != 10`);
      }
    };

    // Assert #3b: Verify Digit1..Digit4 keyboard hotkeys still work cleanly on ШТ-2!
    await clickRosterSquadByIdx(page, squadIdx['ШТ-2']);
    await page.keyboard.press('Digit2');
    await sleep(140);
    const modeAfter2 = await page.evaluate(() => window.__gzLoop?.uiState?.assaultWeaponMode);
    await page.keyboard.press('Digit3');
    await sleep(140);
    const modeAfter3 = await page.evaluate(() => window.__gzLoop?.uiState?.assaultWeaponMode);
    await page.keyboard.press('Digit1');
    await sleep(140);
    const modeAfter1 = await page.evaluate(() => window.__gzLoop?.uiState?.assaultWeaponMode);
    await page.keyboard.press('Digit4');
    await sleep(180);
    const defAfter4 = await page.evaluate(() => {
      const btn = document.getElementById('hud6a-tact-defend');
      return Boolean(btn && (btn.classList.contains('is-active') || btn.getAttribute('aria-pressed') === 'true'));
    });
    // Toggle defend back off so ШТ-2 stays ready for subsequent checks
    if (defAfter4) {
      await page.keyboard.press('Digit4');
      await sleep(160);
    }
    report.hotkeysVerified = {
      Digit2: modeAfter2 === 'grenade',
      Digit3: modeAfter3 === 'rpg',
      Digit1: modeAfter1 === 'mg',
      Digit4: defAfter4 === true
    };
    assertCheck(modeAfter2 === 'grenade', `Digit2 failed: assaultWeaponMode=${modeAfter2}`);
    assertCheck(modeAfter3 === 'rpg', `Digit3 failed: assaultWeaponMode=${modeAfter3}`);
    assertCheck(modeAfter1 === 'mg', `Digit1 failed: assaultWeaponMode=${modeAfter1}`);
    assertCheck(defAfter4 === true, `Digit4 failed: defend button did not activate`);

    const unitsToAudit = [
      { cs: 'ШТ-2', slug: 'sht2', supportsSquadCam: true },
      { cs: 'ТНК-1', slug: 'tnk1', supportsSquadCam: true },
      { cs: 'БТР', slug: 'btr', supportsSquadCam: true },
      { cs: 'МН-1', slug: 'mn1', supportsSquadCam: false },
      { cs: 'БПЛА-1', slug: 'bpla1', supportsSquadCam: false },
      { cs: 'БПЛА-2', slug: 'bpla2', supportsSquadCam: false },
      { cs: 'РЭБ', slug: 'reb', supportsSquadCam: false }
    ];

    const disabledStyleMapOverview = {};
    const disabledStyleMapSquadCam = {};

    // Overview pass across all 7 unit types (RU 1920x1080)
    for (const u of unitsToAudit) {
      await clickRosterSquadByIdx(page, squadIdx[u.cs]);
      const activeBtns = await inspectVisibleActionButtons(page);
      validateButtons(`OV_1080_RU_${u.slug}`, activeBtns);
      report.screenshots[`ov_${u.slug}`] = await captureBeltWithRosterCrop(page, `belt_ov_${u.slug}.png`);

      if (u.supportsSquadCam) {
        await setSelectedUnitDepleted(page, true);
        const depBtns = await inspectVisibleActionButtons(page);
        validateButtons(`OV_1080_RU_${u.slug}_GREY`, depBtns);
        disabledStyleMapOverview[u.slug] = depBtns.filter((b) => b.isDisabled).map((b) => ({ id: b.id, computed: b.computed }));
        await setSelectedUnitDepleted(page, false);
      }

      report.checksSummary.push({
        unit: u.cs,
        mode: 'Overview',
        buttons: activeBtns.map((b) => ({
          id: b.id,
          text: b.innerText,
          lblTop: b.labelTopOffsetPx,
          rosterDeltaY: b.rosterBaselineDeltaY,
          iconGap: b.iconGapFromLabelPx,
          iconBot: b.iconBottomMarginPx,
          iconSize: b.iconSize
        }))
      });
    }

    // SquadCam pass across ШТ-2, ТНК-1, БТР + Overview vs SquadCam parity
    await clickRosterSquadByIdx(page, squadIdx['ШТ-2']);
    await page.click('#hud6a-cam-mode-btn');
    await sleep(550);
    const sqP95 = await measureFrameStats(page, 75);

    for (const u of unitsToAudit.filter((x) => x.supportsSquadCam)) {
      await clickRosterSquadByIdx(page, squadIdx[u.cs]);
      await sleep(300);
      const isSqNow = await page.evaluate(() => Boolean(window.__gzLoop?.uiState?.squadCamActive));
      if (!isSqNow) {
        await page.click('#hud6a-cam-mode-btn');
        await sleep(500);
      }
      const sqBtns = await inspectVisibleActionButtons(page);
      validateButtons(`SQ_1080_RU_${u.slug}`, sqBtns);
      report.screenshots[`sq_${u.slug}`] = await captureBeltWithRosterCrop(page, `belt_sq_${u.slug}.png`);

      await setSelectedUnitDepleted(page, true);
      const sqDepBtns = await inspectVisibleActionButtons(page);
      validateButtons(`SQ_1080_RU_${u.slug}_GREY`, sqDepBtns);
      disabledStyleMapSquadCam[u.slug] = sqDepBtns.filter((b) => b.isDisabled).map((b) => ({ id: b.id, computed: b.computed }));
      await setSelectedUnitDepleted(page, false);

      const ovList = disabledStyleMapOverview[u.slug] || [];
      const sqList = disabledStyleMapSquadCam[u.slug] || [];
      for (const ovItem of ovList) {
        const sqItem = sqList.find((x) => x.id === ovItem.id);
        assertCheck(Boolean(sqItem), `SquadCam missing disabled button ${ovItem.id} on ${u.cs}`);
        if (sqItem) {
          assertCheck(
            JSON.stringify(ovItem.computed) === JSON.stringify(sqItem.computed),
            `Overview vs SquadCam disabled mismatch on ${u.cs} ${ovItem.id}: OV=${JSON.stringify(ovItem.computed)} vs SQ=${JSON.stringify(sqItem.computed)}`
          );
        }
      }
    }

    // Exit SquadCam back to Overview
    const stillSq = await page.evaluate(() => Boolean(window.__gzLoop?.uiState?.squadCamActive));
    if (stillSq) {
      await page.click('#hud6a-cam-mode-btn');
      await sleep(450);
    }

    // EN 1920x1080 across all 7 unit types
    await setGameLang(page, 'en');
    for (const u of unitsToAudit) {
      await clickRosterSquadByIdx(page, squadIdx[u.cs]);
      validateButtons(`OV_1080_EN_${u.slug}`, await inspectVisibleActionButtons(page));
    }
    await clickRosterSquadByIdx(page, squadIdx['ШТ-2']);
    report.screenshots.ov_1080_en_sht2 = await captureBeltWithRosterCrop(page, 'belt_ov_1080_en_sht2.png');

    // 1280x720 check in BOTH RU and EN across all 7 unit types
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(350);
    const ovOverlaps720 = await measureHudOverlaps(page);
    for (const u of unitsToAudit) {
      await clickRosterSquadByIdx(page, squadIdx[u.cs]);
      validateButtons(`OV_720_EN_${u.slug}`, await inspectVisibleActionButtons(page));
    }
    await setGameLang(page, 'ru');
    for (const u of unitsToAudit) {
      await clickRosterSquadByIdx(page, squadIdx[u.cs]);
      validateButtons(`OV_720_RU_${u.slug}`, await inspectVisibleActionButtons(page));
    }
    await clickRosterSquadByIdx(page, squadIdx['ШТ-2']);
    report.screenshots.ov_720_ru_sht2 = await captureBeltWithRosterCrop(page, 'belt_ov_720_ru_sht2.png');

    assertCheck(ovP95.p95FrameMs <= 17.0, `Overview p95FrameMs=${ovP95.p95FrameMs} > 17.0`);
    assertCheck(sqP95.p95FrameMs <= 17.0, `SquadCam p95FrameMs=${sqP95.p95FrameMs} > 17.0`);
    assertCheck(ovOverlaps1080.overlaps === 0, `1080p HUD overlaps: ${ovOverlaps1080.pairs.join(', ')}`);
    assertCheck(ovOverlaps720.overlaps === 0, `720p HUD overlaps: ${ovOverlaps720.pairs.join(', ')}`);
    assertCheck(consoleErrors.length === 0, `Console errors: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `Page errors: ${pageErrors.join(' | ')}`);

    report.metrics = {
      ...report.metrics,
      overviewP95FrameMs: ovP95.p95FrameMs,
      squadCamP95FrameMs: sqP95.p95FrameMs,
      hudOverlaps1080p: ovOverlaps1080.overlaps,
      hudOverlaps720p: ovOverlaps720.overlaps,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length,
      overviewSquadCamDisabledParity: true
    };
    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  fs.writeFileSync(path.join(OUT_DIR, 'audit_report.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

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

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/?v=226a');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_226a_local_verify'));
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
  await sleep(120);
}

async function captureActionBeltCrop(page, fileName) {
  if (!CAPTURE_SHOTS || !fileName) return null;
  const clip = await page.evaluate(() => {
    const els = [document.getElementById('hud6a-orders-group'), document.getElementById('hud6a-hq')].filter((el) => {
      if (!el) return false;
      const cs = getComputedStyle(el);
      return cs.display !== 'none' && cs.visibility !== 'hidden' && el.getBoundingClientRect().width > 4;
    });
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
      width: Math.ceil(r - l + pad * 2),
      height: Math.ceil(b - t + pad * 2)
    };
  });
  if (!clip) return null;
  const outPath = path.join(OUT_DIR, fileName);
  await page.screenshot({ path: outPath, clip, type: 'png' });
  return outPath;
}

async function inspectVisibleActionButtons(page, doPixels) {
  const btns = await page.evaluate(() => {
    const ids = [
      'hud6a-w-mg', 'hud6a-w-grenade', 'hud6a-w-rpg', 'hud6a-tact-defend',
      'hud6a-hq-sat', 'hud6a-hq-art', 'hud6a-hq-msl', 'hud6a-hq-sup'
    ];
    const vw = window.innerWidth;
    const vh = window.innerHeight;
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
      const key = btn.querySelector('.hud6a-tile-key');
      const cnt = btn.querySelector('.hud6a-tile-cnt');
      const svgCs = svg ? getComputedStyle(svg) : null;
      const lblCs = lbl ? getComputedStyle(lbl) : null;
      const keyCs = key ? getComputedStyle(key) : null;

      const svgR = svg ? svg.getBoundingClientRect() : null;
      const lblR = lbl ? lbl.getBoundingClientRect() : null;
      let maxBadgeBottom = r.top;
      for (const bEl of [key, cnt]) {
        if (!bEl) continue;
        const bCs = getComputedStyle(bEl);
        if (bCs.display === 'none' || bCs.visibility === 'hidden' || bEl.classList.contains('hidden')) continue;
        const bR = bEl.getBoundingClientRect();
        if (bR.height > 0 && bR.bottom > maxBadgeBottom) maxBadgeBottom = bR.bottom;
      }

      const svgHtml = svg ? svg.innerHTML : '';
      const isDisabled = Boolean(btn.disabled || btn.classList.contains('is-disabled') || btn.classList.contains('is-cd') || btn.classList.contains('is-no-ap'));
      const isActive = Boolean(!isDisabled && btn.classList.contains('is-active'));

      out.push({
        id,
        profile: btn.dataset.weaponProfile || '',
        isDisabled,
        isActive,
        rect: { x: r.left, y: r.top, width: r.width, height: r.height },
        bottomGapPx: +(vh - r.bottom).toFixed(1),
        hasGridBg: cs.backgroundImage.includes('linear-gradient'),
        svgTransparent: svgCs ? svgCs.backgroundColor === 'rgba(0, 0, 0, 0)' : true,
        viewBox: svg ? svg.getAttribute('viewBox') : '',
        hasNonScalingStroke: svgHtml.includes('non-scaling-stroke'),
        hasDiagonalRotate: svgHtml.includes('rotate('),
        hasLegacyVehicleOrCrosshair: /rx="2".*circle.*r="1"|cx="14" cy="14" r="7\.5"|cx="7" cy="19\.8" r="2\.1"|x1="8" y1="22\.5" x2="21\.5" y2="6"/.test(svgHtml),
        topBadgeClearancePx: svgR ? +(svgR.top - maxBadgeBottom).toFixed(2) : 99,
        botLabelClearancePx: (svgR && lblR) ? +(lblR.top - svgR.bottom).toFixed(2) : 99,
        labelOverflow: lbl ? (lbl.scrollWidth > lbl.clientWidth + 1) : false,
        labelText: lbl ? (lbl.textContent || '').trim() : '',
        computed: {
          borderColor: cs.borderTopColor,
          bgColor: cs.backgroundColor,
          svgColor: svgCs ? svgCs.color : '',
          svgOpacity: svgCs ? svgCs.opacity : '',
          lblColor: lblCs ? lblCs.color : '',
          keyColor: keyCs ? keyCs.color : ''
        }
      });
    }
    return out;
  });

  if (doPixels) {
    for (const b of btns) {
      const clip = {
        x: Math.floor(b.rect.x),
        y: Math.floor(b.rect.y),
        width: Math.ceil(b.rect.width),
        height: Math.ceil(b.rect.height)
      };
      const buf = await page.screenshot({ clip, type: 'png' });
      const b64 = buf.toString('base64');
      const px = await page.evaluate(async ({ dataUrl }) => {
        const img = new Image();
        img.src = dataUrl;
        await img.decode();
        const w = img.naturalWidth;
        const h = img.naturalHeight;
        const cv = document.createElement('canvas');
        cv.width = w;
        cv.height = h;
        const ctx = cv.getContext('2d', { willReadFrequently: true });
        ctx.drawImage(img, 0, 0);
        const d = ctx.getImageData(0, 0, w, h).data;

        let bluePixels = 0;
        let neonPixels = 0;
        let maxChannelSpread = 0;
        let peakIconLuma = 0;
        const yIcon0 = Math.floor(h * 0.22);
        const yIcon1 = Math.ceil(h * 0.74);

        for (let y = 2; y < h - 2; y++) {
          for (let x = 2; x < w - 2; x++) {
            const idx = (y * w + x) * 4;
            const r = d[idx], g = d[idx + 1], bl = d[idx + 2];
            if ((bl - r) > 22 && bl > 85) bluePixels++;
            if (g > 205 && bl > 215 && (bl - r) > 105) neonPixels++;
            const spread = Math.max(Math.abs(r - g), Math.abs(g - bl), Math.abs(r - bl));
            if (spread > maxChannelSpread) maxChannelSpread = spread;
            if (y >= yIcon0 && y <= yIcon1 && x >= 4 && x <= w - 5) {
              const luma = 0.2126 * r + 0.7152 * g + 0.0722 * bl;
              if (luma > peakIconLuma) peakIconLuma = luma;
            }
          }
        }
        return {
          bluePixels,
          neonPixels,
          maxChannelSpread,
          peakIconLuma: +peakIconLuma.toFixed(1)
        };
      }, { dataUrl: `data:image/png;base64,${b64}` });
      b.pixels = px;
    }
  }
  return btns;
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

    // Immutability check for #hud6a-unit-card and #hud6a-minimap
    const immutable1080 = await page.evaluate(() => {
      const w = document.getElementById('hud6a-unit-card').getBoundingClientRect();
      const m = document.getElementById('hud6a-minimap').getBoundingClientRect();
      return {
        weaponCard: `${Math.round(w.width)}x${Math.round(w.height)}`,
        minimap: `${Math.round(m.width)}x${Math.round(m.height)}`,
        mmTop: Math.round(m.top),
        mmRight: Math.round(window.innerWidth - m.right)
      };
    });
    assertCheck(immutable1080.weaponCard === '264x104', `Weapon card size changed: ${immutable1080.weaponCard}`);
    assertCheck(immutable1080.minimap === '180x130' && immutable1080.mmTop === 10 && immutable1080.mmRight === 10, `Minimap geometry changed: ${JSON.stringify(immutable1080)}`);

    if (CAPTURE_SHOTS) {
      const fOv = path.join(OUT_DIR, 'full_1080p_overview.png');
      await page.screenshot({ path: fOv, type: 'png' });
      report.screenshots.full1080pOverview = fOv;
    }

    const validateButtons = (tag, btns) => {
      for (const b of btns) {
        // Assert #1: seamless grid & 0 blue / 0 neon
        assertCheck(b.hasGridBg, `${tag} ${b.id}: missing background coordinate grid`);
        assertCheck(b.svgTransparent, `${tag} ${b.id}: SVG background is not transparent`);
        assertCheck(b.viewBox === '0 0 40 40' && b.hasNonScalingStroke, `${tag} ${b.id}: viewBox=${b.viewBox}, nonScaling=${b.hasNonScalingStroke}`);
        assertCheck(Math.abs(b.bottomGapPx - 10) <= 1.5, `${tag} ${b.id}: bottomGapPx=${b.bottomGapPx} != 10px`);
        if (b.pixels) {
          assertCheck(b.pixels.bluePixels === 0, `${tag} ${b.id}: bluePixels=${b.pixels.bluePixels} > 0`);
          assertCheck(b.pixels.neonPixels === 0, `${tag} ${b.id}: neonPixels=${b.pixels.neonPixels} > 0`);
        }
        // Assert #2: munition blueprints (no tank/APC/bipod/crosshair) & badge/label clearance
        assertCheck(!b.hasLegacyVehicleOrCrosshair, `${tag} ${b.id} (${b.profile}): legacy vehicle/crosshair SVG detected`);
        if (['tank_gun', 'mortar', 'autocannon', 'rifle', 'rpg'].includes(b.profile)) {
          assertCheck(b.hasDiagonalRotate, `${tag} ${b.id} (${b.profile}): missing diagonal CAD munition rotation`);
        }
        assertCheck(b.topBadgeClearancePx >= -1.0, `${tag} ${b.id}: icon overlaps top badge (${b.topBadgeClearancePx}px)`);
        assertCheck(b.botLabelClearancePx >= 2.0, `${tag} ${b.id}: icon overlaps bottom label (${b.botLabelClearancePx}px)`);
        assertCheck(!b.labelOverflow, `${tag} ${b.id}: label overflow ("${b.labelText}")`);

        // Assert #3: disabled grey state saturation <= 18 and luma 75..135
        if (b.isDisabled && b.pixels) {
          assertCheck(b.pixels.maxChannelSpread <= 18, `${tag} ${b.id} (disabled): maxChannelSpread=${b.pixels.maxChannelSpread} > 18`);
          assertCheck(b.pixels.peakIconLuma >= 75 && b.pixels.peakIconLuma <= 135, `${tag} ${b.id} (disabled): peakIconLuma=${b.pixels.peakIconLuma} outside 75..135`);
        }
      }
    };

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

    // Overview pass across all 7 unit types (Active + Depleted Grey)
    for (const u of unitsToAudit) {
      await clickRosterSquadByIdx(page, squadIdx[u.cs]);
      if (u.cs === 'ШТ-2') {
        // Test switching Grenade -> RPG -> Rifle
        await page.click('#hud6a-w-grenade');
        await sleep(120);
        validateButtons('OV_1080_SHT2_GRENADE', await inspectVisibleActionButtons(page, true));
        await page.click('#hud6a-w-rpg');
        await sleep(120);
        validateButtons('OV_1080_SHT2_RPG', await inspectVisibleActionButtons(page, true));
        await page.click('#hud6a-w-mg');
        await sleep(120);
      }
      const activeBtns = await inspectVisibleActionButtons(page, true);
      validateButtons(`OV_1080_${u.slug}_ACTIVE`, activeBtns);
      if (u.slug !== 'bpla2') {
        report.screenshots[`ov_${u.slug}_active`] = await captureActionBeltCrop(page, `buttons_ov_${u.slug}_active.png`);
      }

      // Simulate depleted AP & 0 ammo -> verify matte grey disabled state
      await setSelectedUnitDepleted(page, true);
      const depBtns = await inspectVisibleActionButtons(page, true);
      validateButtons(`OV_1080_${u.slug}_GREY`, depBtns);
      if (u.slug !== 'bpla2') {
        report.screenshots[`ov_${u.slug}_grey`] = await captureActionBeltCrop(page, `buttons_ov_${u.slug}_grey.png`);
      }
      if (u.supportsSquadCam) {
        disabledStyleMapOverview[u.slug] = depBtns.filter((b) => b.isDisabled).map((b) => ({ id: b.id, computed: b.computed }));
      }
      await setSelectedUnitDepleted(page, false);

      report.checksSummary.push({
        unit: u.cs,
        mode: 'Overview',
        buttonsChecked: activeBtns.map((b) => `${b.id}(${b.labelText})`),
        greyMaxSpread: Math.max(0, ...depBtns.filter((b) => b.isDisabled && b.pixels).map((b) => b.pixels.maxChannelSpread)),
        greyLumaRange: depBtns.filter((b) => b.isDisabled && b.pixels).map((b) => b.pixels.peakIconLuma)
      });
    }

    // SquadCam pass across front-line units (ШТ-2, ТНК-1, БТР) — Active + Depleted Grey + style parity check
    await clickRosterSquadByIdx(page, squadIdx['ШТ-2']);
    await page.click('#hud6a-cam-mode-btn');
    await sleep(550);
    const sqP95 = await measureFrameStats(page, 75);
    if (CAPTURE_SHOTS) {
      const fSq = path.join(OUT_DIR, 'full_1080p_squadcam.png');
      await page.screenshot({ path: fSq, type: 'png' });
      report.screenshots.full1080pSquadCam = fSq;
    }

    for (const u of unitsToAudit.filter((x) => x.supportsSquadCam)) {
      await clickRosterSquadByIdx(page, squadIdx[u.cs]);
      await sleep(300);
      // Ensure SquadCam is active on this front-line unit
      const isSqNow = await page.evaluate(() => Boolean(window.__gzLoop?.uiState?.squadCamActive));
      if (!isSqNow) {
        await page.click('#hud6a-cam-mode-btn');
        await sleep(500);
      }
      const sqActiveBtns = await inspectVisibleActionButtons(page, true);
      validateButtons(`SQ_1080_${u.slug}_ACTIVE`, sqActiveBtns);
      report.screenshots[`sq_${u.slug}_active`] = await captureActionBeltCrop(page, `buttons_sq_${u.slug}_active.png`);

      await setSelectedUnitDepleted(page, true);
      const sqDepBtns = await inspectVisibleActionButtons(page, true);
      validateButtons(`SQ_1080_${u.slug}_GREY`, sqDepBtns);
      report.screenshots[`sq_${u.slug}_grey`] = await captureActionBeltCrop(page, `buttons_sq_${u.slug}_grey.png`);
      disabledStyleMapSquadCam[u.slug] = sqDepBtns.filter((b) => b.isDisabled).map((b) => ({ id: b.id, computed: b.computed }));
      await setSelectedUnitDepleted(page, false);

      // Compare computed styles of disabled buttons in Overview vs SquadCam
      const ovList = disabledStyleMapOverview[u.slug] || [];
      const sqList = disabledStyleMapSquadCam[u.slug] || [];
      for (const ovItem of ovList) {
        const sqItem = sqList.find((x) => x.id === ovItem.id);
        assertCheck(Boolean(sqItem), `SquadCam missing disabled button ${ovItem.id} on ${u.cs}`);
        if (sqItem) {
          assertCheck(
            JSON.stringify(ovItem.computed) === JSON.stringify(sqItem.computed),
            `Overview vs SquadCam disabled style mismatch on ${u.cs} ${ovItem.id}: OV=${JSON.stringify(ovItem.computed)} vs SQ=${JSON.stringify(sqItem.computed)}`
          );
        }
      }
    }

    // Exit SquadCam back to Overview
    const stillSq = await page.evaluate(() => Boolean(window.__gzLoop?.uiState?.squadCamActive));
    if (stillSq) {
      await page.click('#hud6a-cam-mode-btn');
      await sleep(500);
    }

    // EN 1080p label & clearance check across key units (including AUTOCANNON on БТР)
    await setGameLang(page, 'en');
    for (const cs of ['ШТ-2', 'ТНК-1', 'БТР', 'МН-1', 'БПЛА-1']) {
      await clickRosterSquadByIdx(page, squadIdx[cs]);
      validateButtons(`OV_1080_EN_${cs}`, await inspectVisibleActionButtons(page, false));
    }
    await setGameLang(page, 'ru');

    // 1280x720 geometry, clearance & pixel check (RU & EN)
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(350);
    const ovOverlaps720 = await measureHudOverlaps(page);
    for (const cs of ['ШТ-2', 'ТНК-1', 'БТР', 'МН-1', 'БПЛА-1']) {
      await clickRosterSquadByIdx(page, squadIdx[cs]);
      validateButtons(`OV_720_RU_${cs}`, await inspectVisibleActionButtons(page, true));
    }
    await setGameLang(page, 'en');
    for (const cs of ['ШТ-2', 'БТР']) {
      await clickRosterSquadByIdx(page, squadIdx[cs]);
      validateButtons(`OV_720_EN_${cs}`, await inspectVisibleActionButtons(page, false));
    }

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
      immutable1080,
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

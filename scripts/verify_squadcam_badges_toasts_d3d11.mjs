import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

const MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg'
};

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.resolve(ROOT, '.' + (url === '/' ? '/index.html' : url));
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

let browser;
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-webgl']
  });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];

  page.on('pageerror', (e) => {
    console.error('[PAGEERROR]', String(e));
    errors.push(String(e));
  });
  page.on('console', (m) => {
    const txt = m.text();
    if (txt.includes('INVALID') || m.type() === 'error') {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      errors.push(txt.slice(0, 500));
    }
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__gzLoop?.ui, null, { timeout: 60000 });
  const wait = (ms) => page.waitForTimeout(ms);

  await page.evaluate((seed) => {
    const start = __gzLoop.startMatch.bind(__gzLoop);
    __gzLoop.startMatch = (cfg) => start({
      ...cfg,
      rngSeed: seed,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  }, 23366);

  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(() => __gzLoop.inGame && __gzLoop.state.units.length > 10, null, { timeout: 30000 });

  await page.evaluate(() => {
    window.L = __gzLoop;
    window.R = L.renderer.renderer3d;
    window.S = L.state;
    if (R.flyover?.active) R.flyover.cancel();
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    L.toggleGlobalBuildingCutaway?.(false);
    window.__measureFrames = (n) => new Promise((resolve) => {
      const d = [];
      let prior;
      function tick(t) {
        if (prior != null) d.push(t - prior);
        prior = t;
        if (d.length < n) return requestAnimationFrame(tick);
        d.sort((a, b) => a - b);
        resolve({
          n,
          medianMs: +d[n >> 1].toFixed(3),
          p95FrameMs: +d[Math.ceil(n * 0.95) - 1].toFixed(3),
          maxMs: +d[d.length - 1].toFixed(3)
        });
      }
      requestAnimationFrame(tick);
    });
  });

  await wait(800);

  const gpuInfo = await page.evaluate(() => ({
    lang: S.lang,
    gpu: R.gl.getParameter(R.gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
  }));
  assert.match(gpuInfo.gpu, /GTX 1080 Ti.*Direct3D11/);
  assert.equal(gpuInfo.lang, 'ru');

  async function selectUnitInSquadCam(unitClass, nth = 0, allowRear = false) {
    await page.locator(`#hud6a-squad-strip [data-unit-class="${unitClass}"]`).nth(nth).click({ timeout: 5000 });
    await wait(260);
    await page.evaluate((rear) => {
      const sel = L.state.units.find((u) => u && u.uid === L.state.selectedUnitId);
      if (!sel) return;
      if (!L.isSquadCamActive()) {
        L.enterSquadCam(sel.uid, rear ? { allowRearSupport: true, transitionMs: 120 } : { transitionMs: 120 });
      }
    }, allowRear);
    await wait(520);
    await page.hover('#hud6a-w-mg');
    await wait(120);
    return page.evaluate(() => {
      L.renderer.render(L.state, L.uiState || {});
      L.ui.syncHud6aSqcamBadge?.(L.state, L.uiState || {}, R);
      const badge = document.getElementById('hud6a-sqcam-badge');
      const badgeVis = Boolean(badge && !badge.classList.contains('hidden') && badge.offsetWidth > 0);
      const badgeText = badgeVis ? badge.innerText.replace(/\s+/g, ' ').trim() : '';
      const slotEls = [...document.querySelectorAll('#hud6a-bc .hud6a-sq-action')].filter((el) => el.offsetWidth > 0);
      const slotLabels = slotEls.map((el) => (el.querySelector('.hud6a-tile-lbl')?.textContent || '').trim());
      const slotCounts = slotEls.map((el) => (el.querySelector('.hud-count')?.textContent || '').trim());
      const slotTips = slotEls.map((el) => el.dataset.tip || '');
      const hoverBeforeTip = getComputedStyle(document.querySelector('#hud6a-w-mg'), '::before').content;
      const rosterCards = [...document.querySelectorAll('#hud6a-squad-strip button')].filter((el) => el.offsetWidth > 0);
      const rosterPlaques = rosterCards.map((el) => (el.querySelector('.hud6a-sq-plaque')?.textContent || '').trim());
      const rosterTitles = rosterCards.map((el) => el.getAttribute('title') || '');
      const rosterCallsigns = rosterCards.map((el) => (el.querySelector('.hud6a-bp-cs')?.textContent || '').trim());
      const backdropUsed = [...document.querySelectorAll('#hud-6a, #hud-6a *, #click-feedback-toast')].some(
        (el) => el.offsetWidth > 0 && getComputedStyle(el).backdropFilter !== 'none'
      );
      return {
        sqActive: Boolean(L.isSquadCamActive()),
        lang: S.lang,
        badgeVis,
        badgeText,
        slotLabels,
        slotCounts,
        slotTips,
        hoverBeforeTip,
        rosterPlaques,
        rosterTitles,
        rosterCallsigns,
        backdropUsed
      };
    });
  }

  // 1. Audit RU SquadCam badges & tooltips across БТР, ТНК-1, ШТ-2, ПК-1, МН-1, and РЭБ
  const ruUnits = {
    btr: await selectUnitInSquadCam('apc', 0, false),
     keepShotBtr: await (async () => {
      await page.screenshot({ path: path.join(REFS_DIR, 'q16_btr_squadcam_clean_ru_badge_d3d11.png') });
      return true;
    })(),
    tnk1: await selectUnitInSquadCam('tnk', 0, false),
    sht2: await selectUnitInSquadCam('ass', 1, false),
    pk1: await selectUnitInSquadCam('inf', 0, false),
    mn1: await selectUnitInSquadCam('mor', 0, true),
    ew: await selectUnitInSquadCam('ew', 0, true)
  };

  const ruForbiddenTokenRe = /\b(AP|mm|MM|HP|CD|tiles)\b|(?<![A-Za-z])(AP|mm|MM|HP|CD|tiles)(?![A-Za-z])/;
  for (const [uKey, snap] of Object.entries(ruUnits)) {
    if (typeof snap !== 'object' || !snap) continue;
    assert.equal(snap.lang, 'ru');
    assert.ok(snap.sqActive && snap.badgeVis, `Expected SquadCam badge visible for RU ${uKey}`);
    assert.equal(snap.backdropUsed, false, `backdrop-filter detected in RU ${uKey}`);
    const allStrings = [
      snap.badgeText,
      snap.hoverBeforeTip,
      ...snap.slotLabels,
      ...snap.slotCounts,
      ...snap.slotTips,
      ...snap.rosterPlaques,
      ...snap.rosterTitles,
      ...snap.rosterCallsigns
    ];
    for (const s of allStrings) {
      assert.ok(!ruForbiddenTokenRe.test(s), `Forbidden Latin token in RU (${uKey}): "${s}"`);
    }
  }

  // Exact caliber checks in RU
  assert.match(ruUnits.btr.badgeText, /30 мм/);
  assert.match(ruUnits.btr.badgeText, /2А72/);
  assert.doesNotMatch(ruUnits.btr.badgeText, /125/);
  assert.ok(ruUnits.btr.slotTips[0].includes('30 мм') && ruUnits.btr.slotTips[0].includes('2А72'));
  assert.ok(ruUnits.btr.slotTips.some((tip) => tip.includes('152 мм')), 'Expected 152 мм on HQ ARTA tooltip in RU');
  assert.match(ruUnits.tnk1.badgeText, /125 мм/);
  assert.match(ruUnits.tnk1.badgeText, /2А46М/);
  assert.match(ruUnits.sht2.badgeText, /5,45 мм/);
  assert.match(ruUnits.sht2.badgeText, /РПГ-7/);
  assert.match(ruUnits.pk1.badgeText, /7,62 мм/);
  assert.match(ruUnits.mn1.badgeText, /82 мм/);

  // 2. Switch to EN and verify zero Cyrillic across APC, TNK-1, ASS-2, MG-1, MOR-1, EW
  await page.mouse.move(10, 10);
  await page.click('#hud6a-lang');
  await wait(320);

  const enUnits = {
    btr: await selectUnitInSquadCam('apc', 0, false),
    tnk1: await selectUnitInSquadCam('tnk', 0, false),
    sht2: await selectUnitInSquadCam('ass', 1, false),
    pk1: await selectUnitInSquadCam('inf', 0, false),
    mn1: await selectUnitInSquadCam('mor', 0, true),
    ew: await selectUnitInSquadCam('ew', 0, true)
  };

  const cyrillicRe = /[А-Яа-яЁё]/;
  for (const [uKey, snap] of Object.entries(enUnits)) {
    assert.equal(snap.lang, 'en');
    assert.ok(snap.sqActive && snap.badgeVis, `Expected SquadCam badge visible for EN ${uKey}`);
    const allStrings = [
      snap.badgeText,
      snap.hoverBeforeTip,
      ...snap.slotLabels,
      ...snap.slotCounts,
      ...snap.slotTips,
      ...snap.rosterPlaques,
      ...snap.rosterTitles,
      ...snap.rosterCallsigns
    ];
    for (const s of allStrings) {
      assert.ok(!cyrillicRe.test(s), `Cyrillic leak in EN (${uKey}): "${s}"`);
    }
  }
  assert.match(enUnits.btr.badgeText, /30 mm/);
  assert.match(enUnits.btr.badgeText, /2A72/);
  assert.ok(enUnits.btr.slotTips[0].includes('30 mm') && enUnits.btr.slotTips.some((tip) => tip.includes('152 mm')));
  assert.match(enUnits.tnk1.badgeText, /125 mm/);
  assert.match(enUnits.sht2.badgeText, /5\.45 mm/);
  assert.match(enUnits.pk1.badgeText, /7\.62 mm/);
  assert.match(enUnits.mn1.badgeText, /82 mm/);

  // Switch back to RU for command-staff toast verification & screenshot
  await page.mouse.move(10, 10);
  await page.click('#hud6a-lang');
  await wait(320);

  // 3. Test passive РЭБ slot toast (`ПОДАВЛЕНИЕ`)
  await page.evaluate(() => {
    if (L.isSquadCamActive()) L.exitSquadCam(true);
    L.uiState.autoCycleUnit = false;
  });
  await page.locator('#hud6a-squad-strip [data-unit-class="ew"]').first().click();
  await wait(250);
  const ewBox = await page.locator('#hud6a-w-mg').boundingBox();
  assert.ok(ewBox && ewBox.width > 0 && ewBox.height > 0, 'Expected #hud6a-w-mg visible on EW');
  await page.mouse.click(ewBox.x + ewBox.width / 2, ewBox.y + ewBox.height / 2);
  await wait(140);
  const ewToastAudit = await page.evaluate(() => {
    const el = document.getElementById('click-feedback-toast');
    const cs = getComputedStyle(el);
    const bef = getComputedStyle(el, '::before');
    const aft = getComputedStyle(el, '::after');
    return {
      visible: Boolean(el && !el.classList.contains('hidden') && el.offsetWidth > 0),
      text: (el?.innerText || '').trim(),
      className: el?.className || '',
      pointerEvents: cs.pointerEvents,
      backdropFilter: cs.backdropFilter,
      railWidth: bef.width,
      bracketsBg: aft.backgroundImage,
      bracketsOpacity: parseFloat(aft.opacity)
    };
  });
  assert.ok(ewToastAudit.visible, 'Expected passive EW toast visible');
  assert.equal(ewToastAudit.text, 'СТАНЦИЯ РЭБ РАБОТАЕТ ПОСТОЯННО • ПОДАВЛЕНИЕ ДРОНОВ В РАДИУСЕ');
  assert.equal(ewToastAudit.pointerEvents, 'none');
  assert.equal(ewToastAudit.backdropFilter, 'none');
  assert.equal(ewToastAudit.railWidth, '3px');
  assert.ok(ewToastAudit.bracketsBg.includes('linear-gradient') && ewToastAudit.bracketsOpacity >= 0.85);

  // 4. Test `ЗАЩИТА` (`902Б «Туча»`) activation toast & repeat-click toast on ТНК-1 in SquadCam + capture screenshot & p95FrameMs
  await selectUnitInSquadCam('tnk', 0, false);
  await page.mouse.move(10, 10);
  await page.click('#hud6a-tact-defend');
  await wait(140);

  const smokeLaunchToastAudit = await page.evaluate(() => {
    const el = document.getElementById('click-feedback-toast');
    const cs = getComputedStyle(el);
    const bef = getComputedStyle(el, '::before');
    const aft = getComputedStyle(el, '::after');
    return {
      visible: Boolean(el && !el.classList.contains('hidden') && el.offsetWidth > 0),
      text: (el?.innerText || '').trim(),
      className: el?.className || '',
      pointerEvents: cs.pointerEvents,
      backdropFilter: cs.backdropFilter,
      borderTopWidth: cs.borderTopWidth,
      railWidth: bef.width,
      railColor: bef.backgroundColor,
      bracketsBg: aft.backgroundImage,
      bracketsOpacity: parseFloat(aft.opacity)
    };
  });
  assert.ok(smokeLaunchToastAudit.visible, 'Expected Tucha smoke launch toast visible');
  assert.equal(smokeLaunchToastAudit.text, '«ТУЧА» ОТСТРЕЛЯНА • ДЫМОВАЯ ЗАВЕСА АКТИВНА');
  assert.doesNotMatch(smokeLaunchToastAudit.text, /не даёт|доп\./i);
  assert.equal(smokeLaunchToastAudit.pointerEvents, 'none');
  assert.equal(smokeLaunchToastAudit.backdropFilter, 'none');
  assert.equal(smokeLaunchToastAudit.borderTopWidth, '0px');
  assert.equal(smokeLaunchToastAudit.railWidth, '3px');
  assert.ok(smokeLaunchToastAudit.bracketsBg.includes('linear-gradient') && smokeLaunchToastAudit.bracketsOpacity >= 0.85);

  await page.screenshot({ path: path.join(REFS_DIR, 'q16_tactical_toast_smoke_d3d11.png') });

  // Measure 120 clean VSync frames while toast & 3D smoke cloud are active in SquadCam
  await page.evaluate(() => window.__measureFrames(30));
  const perfSquadCamToast = await page.evaluate(() => window.__measureFrames(120));
  assert.ok(perfSquadCamToast.p95FrameMs <= 16.8, `p95FrameMs ${perfSquadCamToast.p95FrameMs} > 16.8`);

  // Click `ЗАЩИТА` a second time on the same tank in the same turn -> verify repeat-click report
  await page.click('#hud6a-tact-defend');
  await wait(120);
  const smokeRepeatToastAudit = await page.evaluate(() => {
    const el = document.getElementById('click-feedback-toast');
    return {
      visible: Boolean(el && !el.classList.contains('hidden') && el.offsetWidth > 0),
      text: (el?.innerText || '').trim(),
      className: el?.className || ''
    };
  });
  assert.ok(smokeRepeatToastAudit.visible, 'Expected repeat Tucha smoke toast visible');
  assert.equal(smokeRepeatToastAudit.text, 'ДЫМОВАЯ ЗАЩИТА УЖЕ АКТИВНА В ЭТОМ ХОДУ');

  // Also verify EN smoke repeat & EW passive toasts
  await page.click('#hud6a-lang');
  await wait(240);
  await page.click('#hud6a-tact-defend');
  await wait(120);
  const enRepeatTxt = await page.evaluate(() => (document.getElementById('click-feedback-toast')?.innerText || '').trim());
  assert.equal(enRepeatTxt, 'SMOKE DEFENSE ALREADY ACTIVE THIS TURN');

  // Launch smoke on BTR in EN to verify EN launch toast
  await selectUnitInSquadCam('apc', 0, false);
  await page.click('#hud6a-tact-defend');
  await wait(120);
  const enLaunchTxt = await page.evaluate(() => (document.getElementById('click-feedback-toast')?.innerText || '').trim());
  assert.equal(enLaunchTxt, 'SMOKE LAUNCHED • CONCEALMENT ACTIVE');

  assert.equal(errors.length, 0, `Unexpected runtime errors: ${JSON.stringify(errors)}`);

  const report = {
    gpuInfo,
    perfSquadCamToast,
    ruSummary: {
      btrBadge: ruUnits.btr.badgeText,
      btrWeaponTip: ruUnits.btr.slotTips[0],
      tnk1Badge: ruUnits.tnk1.badgeText,
      sht2Badge: ruUnits.sht2.badgeText,
      pk1Badge: ruUnits.pk1.badgeText,
      mn1Badge: ruUnits.mn1.badgeText,
      ewBadge: ruUnits.ew.badgeText
    },
    enSummary: {
      btrBadge: enUnits.btr.badgeText,
      btrWeaponTip: enUnits.btr.slotTips[0],
      tnk1Badge: enUnits.tnk1.badgeText,
      sht2Badge: enUnits.sht2.badgeText,
      pk1Badge: enUnits.pk1.badgeText,
      mn1Badge: enUnits.mn1.badgeText,
      ewBadge: enUnits.ew.badgeText
    },
    toasts: {
      ewPassiveRu: ewToastAudit,
      smokeLaunchRu: smokeLaunchToastAudit,
      smokeRepeatRu: smokeRepeatToastAudit,
      smokeLaunchEn: enLaunchTxt,
      smokeRepeatEn: enRepeatTxt
    },
    errors
  };
  fs.writeFileSync(path.join(REFS_DIR, 'q16_squadcam_badges_toasts_audit.json'), JSON.stringify(report, null, 2));
  console.log('VERIFY_SQUADCAM_BADGES_TOASTS_D3D11_OK', JSON.stringify({
    p95FrameMs: perfSquadCamToast.p95FrameMs,
    btrBadgeRu: ruUnits.btr.badgeText,
    btrBadgeEn: enUnits.btr.badgeText,
    smokeLaunchRu: smokeLaunchToastAudit.text,
    smokeRepeatRu: smokeRepeatToastAudit.text,
    ewPassiveRu: ewToastAudit.text
  }, null, 2));
} finally {
  await browser?.close();
  server.close();
}

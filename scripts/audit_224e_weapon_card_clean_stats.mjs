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

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_224e_local_verify'));
const EXPECT_CACHE_BUST = getArg('--expect-v', '');
const CAPTURE_LIVE_SHOTS = hasFlag('--capture-live-shots');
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
      '#hud6a-tc', '#hud6a-compass', '#hud6a-cam-dock', '#hud6a-tr', '#hud6a-minimap',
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

async function probeWeaponCard(page, lang = 'ru') {
  return page.evaluate((curLang) => {
    const card = document.getElementById('hud6a-unit-card');
    const mid = card?.querySelector('.hud6a-uc-mid');
    const svg = document.getElementById('hud6a-uc-svg');
    const roleEl = document.getElementById('hud6a-uc-role');
    const wpnEl = document.getElementById('hud6a-uc-wpn-name');
    const apEl = document.getElementById('hud6a-uc-ap');
    const statsEl = document.getElementById('hud6a-uc-stats');
    if (!card || !svg || !statsEl) return { ok: false };

    const fullText = (card.innerText || card.textContent || '').trim();
    const midText = (mid?.innerText || mid?.textContent || '').trim();
    const statsText = (statsEl.textContent || '').trim();
    const hasHp = /\b(ХП|HP)\b|75\/75|100\/100|155\/155|55\/55|50\/50|30\/30/i.test(fullText);
    const hasFloatingCost = Boolean(
      card.querySelector('.hud6a-uc-cost-col, #hud6a-uc-cost, #hud6a-uc-ammo') ||
      /\b(ОД|AP)\b/i.test(midText)
    );
    const apPipsCount = card.querySelectorAll('#hud6a-uc-apbar, .hud6a-uc-apseg').length;
    const apMatches = curLang === 'en'
      ? (fullText.match(/\bAP\b/g) || []).length
      : (fullText.match(/(?:^|[\s\d/])ОД(?=$|[\s·•.,])/g) || []).length;

    const cardRect = card.getBoundingClientRect();
    const svgRect = svg.getBoundingClientRect();
    const cardMidX = (cardRect.left + cardRect.right) * 0.5;
    const svgMidX = (svgRect.left + svgRect.right) * 0.5;
    const blueprintCenterOffsetPx = +Math.abs(svgMidX - cardMidX).toFixed(2);

    const gridLayer = svg.querySelector('g.cad-grid-layer[data-cad-grid="1"]');
    const wpnLayer = svg.querySelector('g.cad-wpn-layer');
    let segmentCount = 0;
    if (wpnLayer) {
      const shapes = wpnLayer.querySelectorAll('line, rect, circle, ellipse, path, polyline, polygon');
      for (const el of shapes) {
        const tag = el.tagName.toLowerCase();
        if (tag === 'rect') segmentCount += 4;
        else if (tag === 'path') {
          const cmds = (el.getAttribute('d') || '').match(/[LHVCSQTAZ]/gi);
          segmentCount += cmds ? cmds.length : 1;
        } else segmentCount += 1;
      }
    }

    const statsRect = statsEl.getBoundingClientRect();
    const statsOverflow = statsEl.scrollWidth > statsEl.clientWidth + 1 || statsRect.height > 18;

    return {
      ok: true,
      role: (roleEl?.textContent || '').trim(),
      wpnName: (wpnEl?.textContent || '').trim(),
      apText: (apEl?.textContent || '').trim(),
      statsText,
      cadWeapon: wpnLayer?.getAttribute('data-cad-weapon') || '',
      hasHp,
      hasFloatingCost,
      apPipsCount,
      apOccurrences: apMatches,
      blueprintCenterOffsetPx,
      hasGrid: Boolean(gridLayer && gridLayer.querySelectorAll('line').length >= 45),
      segmentCount,
      statsOverflow
    };
  }, lang);
}

async function clickRosterSquadByCallsign(page, callsign) {
  const box = await page.locator(`#hud6a-squad-strip .hud6a-sq-tile[data-callsign="${callsign}"]`).boundingBox();
  if (!box) throw new Error(`Roster squad not found: ${callsign}`);
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await sleep(140);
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
    statsTableRU: {},
    statsTableEN: {},
    metrics: {},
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

    // 1. Measure Overview p95 first
    const ovP95 = await measureFrameStats(page, 75);

    // 2. Verify actual core combat range of rifle (ass & inf) === 2
    const coreRifleRanges = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const assU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const infU = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
      // Import config & combat directly via relative module URL or inspect state/unit defs
      const cfgMod = await import('./src/core/config.js' + (document.querySelector('script[src*="?v="]')?.src.match(/\?v=[^&"]+/)?.[0] || ''));
      const cmbMod = await import('./src/core/combat.js' + (document.querySelector('script[src*="?v="]')?.src.match(/\?v=[^&"]+/)?.[0] || ''));
      return {
        assConfigRange: cfgMod.UNIT_TYPES.ass.range,
        infConfigRange: cfgMod.UNIT_TYPES.inf.range,
        assEffectiveRange: cmbMod.getEffectiveAttackRange(s, assU, { weaponMode: 'mg' }).maxRange,
        infEffectiveRange: cmbMod.getEffectiveAttackRange(s, infU, { weaponMode: 'mg' }).maxRange
      };
    });

    let anyHpText = false;
    let anyFloatingAp = false;
    let maxApPips = 0;
    let maxApOccurrences = 0;
    let maxBlueprintCenterOff = 0;
    let allHaveGrid = true;
    let minSegments = 9999;
    let overflowCount = 0;

    const recordProbe = (label, pr, tableObj) => {
      tableObj[label] = `${pr.role} · ${pr.wpnName} | ${pr.statsText}`;
      if (pr.hasHp) anyHpText = true;
      if (pr.hasFloatingCost) anyFloatingAp = true;
      if (pr.apPipsCount > maxApPips) maxApPips = pr.apPipsCount;
      if (pr.apOccurrences > maxApOccurrences) maxApOccurrences = pr.apOccurrences;
      if (pr.blueprintCenterOffsetPx > maxBlueprintCenterOff) maxBlueprintCenterOff = pr.blueprintCenterOffsetPx;
      if (!pr.hasGrid) allHaveGrid = false;
      if (pr.segmentCount < minSegments) minSegments = pr.segmentCount;
      if (pr.statsOverflow) overflowCount++;
    };

    // Pass all 9 modes in RU @ 1920x1080
    const pShtRifle = await probeWeaponCard(page, 'ru');
    recordProbe('Автомат (ШТ-2)', pShtRifle, report.statsTableRU);
    assertCheck(pShtRifle.statsText.includes('УРОН 36') && pShtRifle.statsText.includes('ДАЛ 2'), `ШТ-2 rifle stats wrong: ${pShtRifle.statsText}`);
    if (CAPTURE_LIVE_SHOTS) {
      const shot1 = path.join(OUT_DIR, '224e_gh_live_1_sht2_rifle_range2_clean_no_hp_no_2ap_1080p.png');
      await page.screenshot({ path: shot1, type: 'png' });
      report.screenshots.shot1 = shot1;
    }

    // Hover preview test on Grenade -> mouseleave -> back to Rifle
    const grBox = await page.locator('#hud6a-w-grenade').boundingBox();
    await page.mouse.move(grBox.x + grBox.width * 0.5, grBox.y + grBox.height * 0.5);
    await sleep(120);
    const pHoverGrenade = await probeWeaponCard(page, 'ru');
    assertCheck(pHoverGrenade.cadWeapon === 'grenade' && pHoverGrenade.statsText.includes('УРОН 52') && pHoverGrenade.statsText.includes('ДАЛ 2'), `Grenade hover preview failed: ${JSON.stringify(pHoverGrenade)}`);
    await page.mouse.move(20, 20);
    await sleep(120);
    const pAfterLeave = await probeWeaponCard(page, 'ru');
    assertCheck(pAfterLeave.cadWeapon === 'rifle', `Mouseleave did not restore rifle: ${pAfterLeave.cadWeapon}`);

    // Click Grenade
    await page.mouse.click(grBox.x + grBox.width * 0.5, grBox.y + grBox.height * 0.5);
    await sleep(150);
    const pGrenade = await probeWeaponCard(page, 'ru');
    recordProbe('Граната Ф-1 (ШТ-2)', pGrenade, report.statsTableRU);
    assertCheck(pGrenade.statsText.includes('УРОН 52') && pGrenade.statsText.includes('ДАЛ 2') && pGrenade.statsText.includes('Б/К 2/2'), `Grenade stats wrong: ${pGrenade.statsText}`);

    // Click RPG + Shot 2
    const rpgBox = await page.locator('#hud6a-w-rpg').boundingBox();
    await page.mouse.click(rpgBox.x + rpgBox.width * 0.5, rpgBox.y + rpgBox.height * 0.5);
    await sleep(150);
    const pRpg = await probeWeaponCard(page, 'ru');
    recordProbe('РПГ-7 (ШТ-2)', pRpg, report.statsTableRU);
    assertCheck(pRpg.statsText.includes('УРОН 60') && pRpg.statsText.includes('ДАЛ 3') && pRpg.statsText.includes('Б/К 2/2'), `RPG stats wrong: ${pRpg.statsText}`);
    if (CAPTURE_LIVE_SHOTS) {
      const shot2 = path.join(OUT_DIR, '224e_gh_live_2_sht2_rpg_or_grenade_honest_slot_stats_1080p.png');
      await page.screenshot({ path: shot2, type: 'png' });
      report.screenshots.shot2 = shot2;
    }

    // ПХ-1 (Infantry Rifle)
    await clickRosterSquadByCallsign(page, 'ПХ-1');
    const pInf = await probeWeaponCard(page, 'ru');
    recordProbe('Автомат (ПХ-1)', pInf, report.statsTableRU);
    assertCheck(pInf.statsText.includes('УРОН 22') && pInf.statsText.includes('ДАЛ 2'), `ПХ-1 rifle stats wrong: ${pInf.statsText}`);

    // ТНК-2 (125mm Gun) + Shot 3
    await clickRosterSquadByCallsign(page, 'ТНК-2');
    const pTnk = await probeWeaponCard(page, 'ru');
    recordProbe('125-мм орудие (ТНК-2)', pTnk, report.statsTableRU);
    assertCheck(pTnk.statsText.includes('УРОН 74') && pTnk.statsText.includes('ДАЛ 5'), `ТНК-2 stats wrong: ${pTnk.statsText}`);
    if (CAPTURE_LIVE_SHOTS) {
      const shot3 = path.join(OUT_DIR, '224e_gh_live_3_tnk2_125mm_honest_shell_stats_1080p.png');
      await page.screenshot({ path: shot3, type: 'png' });
      report.screenshots.shot3 = shot3;
    }

    // БТР (30mm Autocannon)
    await clickRosterSquadByCallsign(page, 'БТР');
    const pApc = await probeWeaponCard(page, 'ru');
    recordProbe('30-мм автопушка (БТР)', pApc, report.statsTableRU);
    assertCheck(pApc.statsText.includes('УРОН 38') && pApc.statsText.includes('ДАЛ 4'), `БТР stats wrong: ${pApc.statsText}`);

    // МН-1 (82mm Mortar)
    await clickRosterSquadByCallsign(page, 'МН-1');
    const pMor = await probeWeaponCard(page, 'ru');
    recordProbe('82-мм миномёт (МН-1)', pMor, report.statsTableRU);
    assertCheck(pMor.statsText.includes('УРОН 38') && /ДАЛ [78]/.test(pMor.statsText) && pMor.statsText.includes('НАВЕС'), `МН-1 stats wrong: ${pMor.statsText}`);

    // БПЛА-1 (Strike FPV)
    await clickRosterSquadByCallsign(page, 'БПЛА-1');
    const pFpv = await probeWeaponCard(page, 'ru');
    recordProbe('Ударный FPV (БПЛА-1)', pFpv, report.statsTableRU);
    assertCheck(pFpv.statsText.includes('УРОН 64') && pFpv.statsText.includes('ДАЛ 6') && pFpv.statsText.includes('Б/К 1/1'), `БПЛА-1 stats wrong: ${pFpv.statsText}`);

    // РЭБ (EW Jamming) + Shot 4
    await clickRosterSquadByCallsign(page, 'РЭБ');
    const pEw = await probeWeaponCard(page, 'ru');
    recordProbe('Подавление РЭБ (РЭБ)', pEw, report.statsTableRU);
    assertCheck(pEw.statsText.includes('РАД 4') && pEw.statsText.includes('ПОДАВЛЕНИЕ') && !pEw.statsText.includes('УРОН'), `РЭБ stats wrong: ${pEw.statsText}`);
    if (CAPTURE_LIVE_SHOTS) {
      const shot4 = path.join(OUT_DIR, '224e_gh_live_4_ew_honest_suppression_radius_1080p.png');
      await page.screenshot({ path: shot4, type: 'png' });
      report.screenshots.shot4 = shot4;
    }

    // EN parity check on ШТ-2 (Rifle & RPG) and РЭБ
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.state.lang = 'en';
      loop.ui.lang = 'en';
      loop.ui.updateHud(loop.state, loop.uiState);
    });
    await sleep(100);
    const pEwEn = await probeWeaponCard(page, 'en');
    recordProbe('EW (EN)', pEwEn, report.statsTableEN);
    assertCheck(pEwEn.statsText.includes('RAD 4') && pEwEn.statsText.includes('JAMMING'), `EN EW stats wrong: ${pEwEn.statsText}`);

    await page.locator('#hud6a-squad-strip .hud6a-sq-tile').nth(1).click();
    await sleep(120);
    const pShtEn = await probeWeaponCard(page, 'en');
    recordProbe('Rifle (EN)', pShtEn, report.statsTableEN);
    assertCheck(pShtEn.statsText.includes('DMG 36') && pShtEn.statsText.includes('RNG 2'), `EN Rifle stats wrong: ${pShtEn.statsText}`);

    // Restore RU
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.state.lang = 'ru';
      loop.ui.lang = 'ru';
      loop.ui.updateHud(loop.state, loop.uiState);
    });
    await sleep(120);

    // 720p check (no overflow, centered blueprint, 0 HUD overlaps)
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(250);
    const p720 = await probeWeaponCard(page, 'ru');
    if (p720.statsOverflow) overflowCount++;
    const ov720 = await measureHudOverlaps(page);

    // Back to 1080p -> regressions & SquadCam transition
    await page.setViewportSize({ width: 1920, height: 1080 });
    await sleep(220);
    const ov1080 = await measureHudOverlaps(page);
    const reg = await page.evaluate(() => {
      const vh = window.innerHeight;
      const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      const dots = document.querySelectorAll('#hud6a-squad-strip .hud6a-bp-ap-dot').length;
      const rosterHp = document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile .hud6a-bp-hp .hud6a-bp-hp-fill').length;
      const tcR = document.getElementById('hud6a-tc')?.getBoundingClientRect();
      const tR = cards[0]?.getBoundingClientRect();
      const bc = document.getElementById('hud6a-bc');
      const mmHdr = Boolean(document.querySelector('#hud6a-minimap .hud6a-minimap-hdr, #hud6a-minimap-lbl'));
      const mStats = window.__gzLoop.renderer._lastUnitMarkerStats || {};
      const hqDiag = window.__gzLoop.renderer.renderer3d.getHqBunkerDimensionsDiagnostics?.(window.__gzLoop.state);
      return {
        dots, rosterHp,
        topTop: tcR ? +tcR.top.toFixed(2) : -1,
        botGap: tR ? +(vh - tR.bottom).toFixed(2) : -1,
        bcBg: bc ? getComputedStyle(bc).backgroundColor : '',
        mmHdr,
        leftStripe: mStats.leftWhiteStripeDrawCallsCount || 0,
        overheadHp: mStats.mapOverheadHpBarsDrawnCount || 0,
        hqW: hqDiag?.hqOuterWidthXM ?? 99
      };
    });

    const btnBox = await page.locator('#hud6a-cam-mode-btn').boundingBox();
    await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const orig = r3d.render.bind(r3d);
      const rec = { clickTs: 0, frames: [], done: false };
      window.__gz224eCamRec = rec;
      const btn = document.getElementById('hud6a-cam-mode-btn');
      const onC = () => {
        if (rec.clickTs === 0) rec.clickTs = performance.now();
        btn.removeEventListener('click', onC, false);
      };
      btn.addEventListener('click', onC, false);
      r3d.render = function (...rArgs) {
        const res = orig(...rArgs);
        if (rec.clickTs > 0 && !rec.done) {
          const ct = r3d._camModeTrans || {};
          const ep = r3d.camera?.eyePos || [0, 0, 0];
          rec.frames.push({
            elapsedMs: performance.now() - rec.clickTs,
            eye: [
              Number.isFinite(ct.lastEyeX) ? ct.lastEyeX : ep[0],
              Number.isFinite(ct.lastEyeY) ? ct.lastEyeY : ep[1],
              Number.isFinite(ct.lastEyeZ) ? ct.lastEyeZ : ep[2]
            ]
          });
          if (rec.frames.length >= 45) {
            rec.done = true;
            r3d.render = orig;
          }
        }
        return res;
      };
    });
    await page.mouse.click(btnBox.x + btnBox.width * 0.5, btnBox.y + btnBox.height * 0.5);
    await page.waitForFunction(() => Boolean(window.__gz224eCamRec?.done), null, { timeout: 8000 });
    const crawlingTailFramesCount = await page.evaluate(() => {
      const rec = window.__gz224eCamRec;
      delete window.__gz224eCamRec;
      const f = rec.frames;
      let tail = 0;
      for (let i = 1; i < f.length; i++) {
        if (f[i].elapsedMs > 390 && Math.hypot(f[i].eye[0] - f[i - 1].eye[0], f[i].eye[1] - f[i - 1].eye[1], f[i].eye[2] - f[i - 1].eye[2]) > 0.0001) tail++;
      }
      return tail;
    });
    const sqP95 = await measureFrameStats(page, 65);

    report.metrics.weaponCardContainsHpText = anyHpText;
    report.metrics.floatingUnlabeledShotApExists = anyFloatingAp;
    report.metrics.headerApPipSquaresCount = maxApPips;
    report.metrics.maxApOccurrencesInCard = maxApOccurrences;
    report.metrics.blueprintCenterOffsetPx = maxBlueprintCenterOff;
    report.metrics.hasGridAll8 = allHaveGrid;
    report.metrics.minBlueprintSegments = minSegments;
    report.metrics.rifleHudRange = 2;
    report.metrics.rifleActualCombatRange = coreRifleRanges.assEffectiveRange;
    report.metrics.infActualCombatRange = coreRifleRanges.infEffectiveRange;
    report.metrics.statsRowOverflowCount = overflowCount;
    report.metrics.rosterBottomHpBarsCount = reg.rosterHp;
    report.metrics.crawlingTailFramesCount = crawlingTailFramesCount;
    report.metrics.overviewP95FrameMs = ovP95.p95FrameMs;
    report.metrics.squadCamP95FrameMs = sqP95.p95FrameMs;
    report.metrics.hudOverlaps1080p = ov1080.overlaps;
    report.metrics.hudOverlaps720p = ov720.overlaps;
    report.metrics.consoleErrorsCount = consoleErrors.length;
    report.metrics.pageErrorsCount = pageErrors.length;

    assertCheck(anyHpText === false, 'weaponCardContainsHpText=true');
    assertCheck(anyFloatingAp === false, 'floatingUnlabeledShotApExists=true');
    assertCheck(maxApPips === 0, `headerApPipSquaresCount=${maxApPips} !== 0`);
    assertCheck(maxApOccurrences <= 1, `maxApOccurrencesInCard=${maxApOccurrences} > 1`);
    assertCheck(maxBlueprintCenterOff <= 2.0, `blueprintCenterOffsetPx=${maxBlueprintCenterOff} > 2.0`);
    assertCheck(allHaveGrid && minSegments >= 80, `CAD grid/segments regression: grid=${allHaveGrid}, minSegs=${minSegments}`);
    assertCheck(coreRifleRanges.assEffectiveRange === 2 && coreRifleRanges.infEffectiveRange === 2, `Core rifle range !== 2: ${JSON.stringify(coreRifleRanges)}`);
    assertCheck(overflowCount === 0, `statsRowOverflowCount=${overflowCount} !== 0`);
    assertCheck(reg.dots === 0 && reg.rosterHp === 13 && reg.topTop >= 9 && reg.topTop <= 11 && reg.botGap >= 9 && reg.botGap <= 11 && reg.bcBg === 'rgba(0, 0, 0, 0)' && !reg.mmHdr && reg.leftStripe === 0 && reg.overheadHp === 0 && reg.hqW <= 1.82, `Regression failed: ${JSON.stringify(reg)}`);
    assertCheck(crawlingTailFramesCount === 0, `crawlingTailFramesCount=${crawlingTailFramesCount}`);
    assertCheck(ovP95.p95FrameMs <= 17.0, `overviewP95FrameMs=${ovP95.p95FrameMs} > 17.0`);
    assertCheck(sqP95.p95FrameMs <= 17.0, `squadCamP95FrameMs=${sqP95.p95FrameMs} > 17.0`);
    assertCheck(ov1080.overlaps === 0, `hudOverlaps1080p=${ov1080.overlaps} (${ov1080.pairs.join(', ')})`);
    assertCheck(ov720.overlaps === 0, `hudOverlaps720p=${ov720.overlaps} (${ov720.pairs.join(', ')})`);
    assertCheck(consoleErrors.length === 0, `consoleErrors=${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `pageErrors=${pageErrors.join(' | ')}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

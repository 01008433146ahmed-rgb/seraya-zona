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
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_224d_local_verify'));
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

async function probeWeaponBlueprintCard(page) {
  return page.evaluate(() => {
    const card = document.getElementById('hud6a-unit-card');
    const svg = document.getElementById('hud6a-uc-svg');
    const costCol = card?.querySelector('.hud6a-uc-cost-col');
    if (!card || !svg) return { ok: false };

    const svgCs = getComputedStyle(svg);
    const svgRect = svg.getBoundingClientRect();
    const costRect = costCol?.getBoundingClientRect();
    const gridLayer = svg.querySelector('g.cad-grid-layer[data-cad-grid="1"]');
    const wpnLayer = svg.querySelector('g.cad-wpn-layer');
    const bgRect = gridLayer?.querySelector('rect');
    const gridLines = gridLayer ? gridLayer.querySelectorAll('line').length : 0;

    // Count weapon-only geometric segments & SVG shape elements (strictly EXCLUDING grid layer!)
    let wpnElements = 0;
    let wpnGeomSegments = 0;
    if (wpnLayer) {
      const shapes = wpnLayer.querySelectorAll('line, rect, circle, ellipse, path, polyline, polygon');
      wpnElements = shapes.length;
      for (const el of shapes) {
        const tag = el.tagName.toLowerCase();
        if (tag === 'rect') wpnGeomSegments += 4;
        else if (tag === 'path') {
          const d = el.getAttribute('d') || '';
          const cmds = d.match(/[LHVCSQTAZ]/gi);
          wpnGeomSegments += cmds ? cmds.length : 1;
        } else {
          wpnGeomSegments += 1;
        }
      }
    }

    // Verify 0 visible raster vehicle/soldier blueprint PNGs inside #hud6a-unit-card
    const imgs = Array.from(card.querySelectorAll('img'));
    const visibleVehicleImg = imgs.some((im) => {
      const cs = getComputedStyle(im);
      const vis = cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity) > 0.01 && !im.classList.contains('hidden');
      const src = im.getAttribute('src') || '';
      return vis || /tnk\.png|apc\.png|mor\.png|uav_quad\.png|uav_wing\.png|ew\.png|ass_/.test(src);
    });

    let costOverlap = false;
    if (costRect && svgRect.width > 0 && costRect.width > 0) {
      const ox = Math.min(svgRect.right, costRect.right) - Math.max(svgRect.left, costRect.left);
      const oy = Math.min(svgRect.bottom, costRect.bottom) - Math.max(svgRect.top, costRect.top);
      if (ox > 1.5 && oy > 1.5) costOverlap = true;
    }

    return {
      ok: svgCs.display !== 'none' && svgRect.width >= 95 && svgRect.height >= 20,
      cadWeapon: wpnLayer?.getAttribute('data-cad-weapon') || svg.dataset.cadWeapon || '',
      hasGrid: Boolean(gridLayer && bgRect && (bgRect.getAttribute('fill') || '').toLowerCase() === '#121518' && gridLines >= 45),
      gridLinesCount: gridLines,
      elementCount: wpnElements,
      segmentCount: wpnGeomSegments,
      noVehicleSilhouettes: !visibleVehicleImg,
      costOverlap,
      wpnMarkupHashLen: wpnLayer ? wpnLayer.innerHTML.length : 0
    };
  });
}

async function clickRosterSquadByCallsign(page, callsign) {
  const box = await page.locator(`#hud6a-squad-strip .hud6a-sq-tile[data-callsign="${callsign}"]`).boundingBox();
  if (!box) throw new Error(`Roster squad card not found for callsign: ${callsign}`);
  await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await sleep(160);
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

    const modeProbes = {};
    const hashes = new Set();

    // Mode 1: ШТ-2 Автомат (AK-74M)
    modeProbes.AK = await probeWeaponBlueprintCard(page);
    hashes.add(`${modeProbes.AK.cadWeapon}:${modeProbes.AK.wpnMarkupHashLen}`);
    if (CAPTURE_LIVE_SHOTS) {
      const shot1 = path.join(OUT_DIR, '224d_gh_live_1_weapon_card_ak74m_blueprint_1080p.png');
      await page.screenshot({ path: shot1, type: 'png' });
      report.screenshots.shot1 = shot1;
    }

    // Mode 2: ШТ-2 Граната (F-1)
    const grBox = await page.locator('#hud6a-w-grenade').boundingBox();
    await page.mouse.click(grBox.x + grBox.width * 0.5, grBox.y + grBox.height * 0.5);
    await sleep(160);
    modeProbes.Grenade = await probeWeaponBlueprintCard(page);
    hashes.add(`${modeProbes.Grenade.cadWeapon}:${modeProbes.Grenade.wpnMarkupHashLen}`);

    // Mode 3: ШТ-2 РПГ (RPG-7 + PG-7VL)
    const rpgBox = await page.locator('#hud6a-w-rpg').boundingBox();
    await page.mouse.click(rpgBox.x + rpgBox.width * 0.5, rpgBox.y + rpgBox.height * 0.5);
    await sleep(160);
    modeProbes.RPG = await probeWeaponBlueprintCard(page);
    hashes.add(`${modeProbes.RPG.cadWeapon}:${modeProbes.RPG.wpnMarkupHashLen}`);

    // Mode 4: ТНК-2 Орудие (125mm 3OF26 shell + 4Zh40 charge + muzzle cutaway)
    await clickRosterSquadByCallsign(page, 'ТНК-2');
    modeProbes['125mm'] = await probeWeaponBlueprintCard(page);
    hashes.add(`${modeProbes['125mm'].cadWeapon}:${modeProbes['125mm'].wpnMarkupHashLen}`);
    if (CAPTURE_LIVE_SHOTS) {
      const shot2 = path.join(OUT_DIR, '224d_gh_live_2_weapon_card_125mm_shell_blueprint_1080p.png');
      await page.screenshot({ path: shot2, type: 'png' });
      report.screenshots.shot2 = shot2;
    }

    // Mode 5: БТР Автопушка (30mm 2A72 + linked ammo belt)
    await clickRosterSquadByCallsign(page, 'БТР');
    modeProbes.Autocannon = await probeWeaponBlueprintCard(page);
    hashes.add(`${modeProbes.Autocannon.cadWeapon}:${modeProbes.Autocannon.wpnMarkupHashLen}`);

    // Mode 6: МН-1 Миномёт (82mm mortar bomb + 2B14 tube/bipod)
    await clickRosterSquadByCallsign(page, 'МН-1');
    modeProbes.Mortar = await probeWeaponBlueprintCard(page);
    hashes.add(`${modeProbes.Mortar.cadWeapon}:${modeProbes.Mortar.wpnMarkupHashLen}`);

    // Mode 7: БПЛА-1 FPV (3/4 FPV quadcopter + PG-7V warhead)
    await clickRosterSquadByCallsign(page, 'БПЛА-1');
    modeProbes.FPV = await probeWeaponBlueprintCard(page);
    hashes.add(`${modeProbes.FPV.cadWeapon}:${modeProbes.FPV.wpnMarkupHashLen}`);
    if (CAPTURE_LIVE_SHOTS) {
      const shot3 = path.join(OUT_DIR, '224d_gh_live_3_weapon_card_fpv_drone_blueprint_1080p.png');
      await page.screenshot({ path: shot3, type: 'png' });
      report.screenshots.shot3 = shot3;
    }

    // Also verify БПЛА-2 (fpv_fiber with status chip above SVG: 0 overlap!)
    await clickRosterSquadByCallsign(page, 'БПЛА-2');
    const fpvFiberProbe = await probeWeaponBlueprintCard(page);
    assertCheck(fpvFiberProbe.ok && fpvFiberProbe.hasGrid && fpvFiberProbe.segmentCount >= 80 && !fpvFiberProbe.costOverlap, 'БПЛА-2 fpv_fiber CAD blueprint check failed');

    // Mode 8: РЭБ Излучатель (Directional EW phased-array + Yagi boom + RF waves)
    await clickRosterSquadByCallsign(page, 'РЭБ');
    modeProbes.EW = await probeWeaponBlueprintCard(page);
    hashes.add(`${modeProbes.EW.cadWeapon}:${modeProbes.EW.wpnMarkupHashLen}`);
    if (CAPTURE_LIVE_SHOTS) {
      const shot4 = path.join(OUT_DIR, '224d_gh_live_4_weapon_card_ew_jammer_blueprint_1080p.png');
      await page.screenshot({ path: shot4, type: 'png' });
      report.screenshots.shot4 = shot4;
    }

    const all8 = Object.entries(modeProbes);
    const hasGridAll = all8.every(([, pr]) => pr.ok && pr.hasGrid);
    const noVehicleAll = all8.every(([, pr]) => pr.noVehicleSilhouettes && !pr.costOverlap);

    report.metrics.hasGrid = hasGridAll;
    report.metrics.uniqueBlueprintsCount = hashes.size;
    report.metrics.segmentCount_AK = modeProbes.AK.segmentCount;
    report.metrics.segmentCount_Grenade = modeProbes.Grenade.segmentCount;
    report.metrics.segmentCount_RPG = modeProbes.RPG.segmentCount;
    report.metrics.segmentCount_125mm = modeProbes['125mm'].segmentCount;
    report.metrics.segmentCount_Autocannon = modeProbes.Autocannon.segmentCount;
    report.metrics.segmentCount_Mortar = modeProbes.Mortar.segmentCount;
    report.metrics.segmentCount_FPV = modeProbes.FPV.segmentCount;
    report.metrics.segmentCount_EW = modeProbes.EW.segmentCount;
    report.metrics.elementCounts = Object.fromEntries(all8.map(([k, pr]) => [k, pr.elementCount]));
    report.metrics.noVehicleSilhouettes = noVehicleAll;

    assertCheck(hasGridAll === true, `hasGrid failed: ${JSON.stringify(modeProbes)}`);
    assertCheck(hashes.size === 8, `uniqueBlueprintsCount=${hashes.size} !== 8`);
    assertCheck(noVehicleAll === true, `noVehicleSilhouettes/costOverlap failed: ${JSON.stringify(modeProbes)}`);
    for (const [k, pr] of all8) {
      assertCheck(pr.elementCount >= 80 && pr.segmentCount >= 80, `${k} counts too low: elements=${pr.elementCount}, segments=${pr.segmentCount}`);
    }

    // Reselect ШТ-2 for standard regression & SquadCam transition checks
    await clickRosterSquadByCallsign(page, 'ШТ-2');

    // Regression checks (224c, 224b, 224a, 223z, 223y, 223x, 223v)
    const reg = await page.evaluate(() => {
      const vh = window.innerHeight;
      const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
      let dots = 0;
      let maxCsOff = 0;
      for (const c of cards) {
        dots += c.querySelectorAll('.hud6a-bp-ap-dot').length;
        const cs = c.querySelector('.hud6a-bp-cs');
        if (cs?.firstChild) {
          const r = document.createRange();
          r.selectNodeContents(cs.firstChild);
          const tr = r.getBoundingClientRect();
          const cr = c.getBoundingClientRect();
          const off = Math.abs((tr.left + tr.right) * 0.5 - (cr.left + cr.right) * 0.5);
          if (off > maxCsOff) maxCsOff = off;
        }
      }
      const tcR = document.getElementById('hud6a-tc')?.getBoundingClientRect();
      const tR = cards[0]?.getBoundingClientRect();
      const bc = document.getElementById('hud6a-bc');
      const strip = document.getElementById('hud6a-squad-strip');
      const rosterHp = document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile .hud6a-bp-hp .hud6a-bp-hp-fill').length;
      const mmHdr = Boolean(document.querySelector('#hud6a-minimap .hud6a-minimap-hdr, #hud6a-minimap-lbl'));
      const mStats = window.__gzLoop.renderer._lastUnitMarkerStats || {};
      const hqDiag = window.__gzLoop.renderer.renderer3d.getHqBunkerDimensionsDiagnostics?.(window.__gzLoop.state);
      return {
        rosterDots: dots,
        maxCsOff: +maxCsOff.toFixed(2),
        topForcesBarTopPx: tcR ? +tcR.top.toFixed(2) : -1,
        forcesBarCenterX: tcR ? +((tcR.left + tcR.right) * 0.5).toFixed(2) : -1,
        bottomHudGapPx: tR ? +(vh - tR.bottom).toFixed(2) : -1,
        bottomBarBgColor: bc ? getComputedStyle(bc).backgroundColor : '',
        rosterContainerBgColor: strip ? getComputedStyle(strip).backgroundColor : '',
        rosterHp,
        mmHdr,
        leftStripe: mStats.leftWhiteStripeDrawCallsCount || 0,
        overheadHp: mStats.mapOverheadHpBarsDrawnCount || 0,
        hqW: hqDiag?.hqOuterWidthXM ?? 99
      };
    });
    const ov1080 = await measureHudOverlaps(page);

    // 720p check
    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(250);
    const wpn720 = await probeWeaponBlueprintCard(page);
    const ov720 = await measureHudOverlaps(page);

    // Back to 1080p -> SquadCam transition check
    await page.setViewportSize({ width: 1920, height: 1080 });
    await sleep(220);
    const btnBox = await page.locator('#hud6a-cam-mode-btn').boundingBox();
    await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const orig = r3d.render.bind(r3d);
      const rec = { clickTs: 0, frames: [], done: false };
      window.__gz224dCamRec = rec;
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
    await page.waitForFunction(() => Boolean(window.__gz224dCamRec?.done), null, { timeout: 8000 });
    const crawlingTailFramesCount = await page.evaluate(() => {
      const rec = window.__gz224dCamRec;
      delete window.__gz224dCamRec;
      const f = rec.frames;
      let tail = 0;
      for (let i = 1; i < f.length; i++) {
        if (f[i].elapsedMs > 390 && Math.hypot(f[i].eye[0] - f[i - 1].eye[0], f[i].eye[1] - f[i - 1].eye[1], f[i].eye[2] - f[i - 1].eye[2]) > 0.0001) tail++;
      }
      return tail;
    });
    const sqP95 = await measureFrameStats(page, 65);

    report.metrics.rosterHeaderDotElementsCount = reg.rosterDots;
    report.metrics.maxCallsignCenterOffsetPx = reg.maxCsOff;
    report.metrics.topForcesBarTopPx = reg.topForcesBarTopPx;
    report.metrics.bottomHudGapPx = reg.bottomHudGapPx;
    report.metrics.crawlingTailFramesCount = crawlingTailFramesCount;
    report.metrics.overviewP95FrameMs = ovP95.p95FrameMs;
    report.metrics.squadCamP95FrameMs = sqP95.p95FrameMs;
    report.metrics.hudOverlaps1080p = ov1080.overlaps;
    report.metrics.hudOverlaps720p = ov720.overlaps;
    report.metrics.consoleErrorsCount = consoleErrors.length;
    report.metrics.pageErrorsCount = pageErrors.length;

    assertCheck(wpn720.ok && wpn720.hasGrid && !wpn720.costOverlap, '720p weapon blueprint card layout failed');
    assertCheck(reg.rosterDots === 0 && reg.maxCsOff <= 1.0, `224c regression: dots=${reg.rosterDots}, off=${reg.maxCsOff}`);
    assertCheck(reg.topForcesBarTopPx >= 9 && reg.topForcesBarTopPx <= 11 && Math.abs(reg.forcesBarCenterX - 960) <= 1.0, '224b top stack regression');
    assertCheck(reg.bottomHudGapPx >= 9 && reg.bottomHudGapPx <= 11 && reg.bottomBarBgColor === 'rgba(0, 0, 0, 0)' && reg.rosterContainerBgColor === 'rgba(0, 0, 0, 0)', '224a bottom HUD regression');
    assertCheck(reg.rosterHp === 13 && reg.mmHdr === false && reg.leftStripe === 0 && reg.overheadHp === 0 && reg.hqW <= 1.82, '223v..z regression');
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

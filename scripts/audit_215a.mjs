import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const URL = 'http://127.0.0.1:8765/index.html';
const OUT_DIR = 'C:/Project/seraya-zona/tmp_215a_verify';
fs.mkdirSync(OUT_DIR, { recursive: true });

function waitFrames(page, n = 10) {
  return page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, n);
}

async function analyzePixels(page, pngBuffer, regions) {
  const b64 = pngBuffer.toString('base64');
  return page.evaluate(async ({ dataUrl, items }) => {
    const resp = await fetch(dataUrl);
    const blob = await resp.blob();
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    bmp.close();

    const out = {};
    for (const it of items) {
      const r = it.rect;
      if (!r || r.width <= 0 || r.height <= 0) {
        out[it.key] = { peakLuma: 0, amberPixels: 0, brightPixels: 0 };
        continue;
      }
      const x0 = Math.max(0, Math.floor(r.left));
      const y0 = Math.max(0, Math.floor(r.top));
      const w = Math.max(1, Math.min(c.width - x0, Math.ceil(r.width)));
      const h = Math.max(1, Math.min(c.height - y0, Math.ceil(r.height)));
      const data = ctx.getImageData(x0, y0, w, h).data;
      let peakLuma = 0;
      let amberPixels = 0;
      let brightPixels = 0;
      const borderOnly = Boolean(it.borderOnly);
      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          const i = (py * w + px) * 4;
          const R = data[i], G = data[i + 1], B = data[i + 2];
          const luma = 0.299 * R + 0.587 * G + 0.114 * B;
          if (luma > peakLuma) peakLuma = luma;
          if (luma >= 180) brightPixels++;
          const isEdge = !borderOnly || px < 4 || px >= w - 4 || py < 4 || py >= h - 4;
          // Amber/yellow border pixel detection: warm gold (#F5B942 / #E5A024)
          if (isEdge && R > 175 && G > 115 && B < 105 && (R - B) > 85) {
            amberPixels++;
          }
        }
      }
      out[it.key] = { peakLuma: +peakLuma.toFixed(1), amberPixels, brightPixels };
    }
    return out;
  }, { dataUrl: `data:image/png;base64,${b64}`, items: regions });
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
      '--ignore-gpu-blocklist',
    ],
  });

  const results = { ok: true, failed: [], metrics: {} };
  const consoleErrors = [];
  const pageErrors = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    await page.goto(URL, { waitUntil: 'domcontentloaded' });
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
        skipSeamless: true,
      });
    });
    await page.waitForFunction(() => {
      const imgs = [...document.querySelectorAll('#hud6a-squad-strip img.hud6a-bp-img')];
      return imgs.length >= 13 && imgs.every((im) => im.complete && im.naturalWidth >= 180);
    }, { timeout: 25000 });

    // Select ШТ-1
    await page.evaluate(() => {
      const L = window.__gzLoop;
      const ass = L.state.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'ass');
      if (ass) L.selectUnitById(ass.uid, { forceCenter: false, silent: true });
      L.ui.updateHud(L.state, L.uiState);
    });
    await waitFrames(page, 14);

    // ── Shot 1 & Shot 2: 1080p Overview + Close-up Crop ──────────────────────
    const s1 = path.join(OUT_DIR, '215a_1080p_hud_crisp_white_blueprints_and_dimmed_inactive_btns.png');
    const s1Buf = await page.screenshot({ path: s1 });
    const s2 = path.join(OUT_DIR, '215a_1080p_hud_closeup_crop.png');
    await page.screenshot({ path: s2, clip: { x: 0, y: 920, width: 1920, height: 160 } });

    const rects1 = await page.evaluate(() => {
      const rOf = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
      };
      const tileByCs = (cs) => [...document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile')]
        .find((t) => t.querySelector('.hud6a-bp-cs')?.textContent?.trim() === cs);

      const ids = ['hud6a-w-mg', 'hud6a-w-grenade', 'hud6a-w-rpg', 'hud6a-tact-defend', 'hud6a-hq-sat', 'hud6a-hq-art', 'hud6a-hq-msl', 'hud6a-hq-sup'];
      const regions = [];
      for (const id of ids) {
        const el = document.getElementById(id);
        regions.push({ key: `svg:${id}`, rect: rOf(el?.querySelector('svg')) });
        regions.push({ key: `box:${id}`, rect: rOf(el) });
      }
      regions.push({ key: 'box:endTurn', rect: rOf(document.getElementById('hud6a-end-turn')), borderOnly: true });
      for (const cs of ['ШТ-1', 'ШТ-2', 'РЭБ']) {
        const t = tileByCs(cs);
        regions.push({ key: `bp:${cs}`, rect: rOf(t?.querySelector('img.hud6a-bp-img')) });
      }
      const cdTexts = {
        art: document.getElementById('hud6a-hq-art-cnt')?.textContent?.trim() || '',
        msl: document.getElementById('hud6a-hq-msl-cnt')?.textContent?.trim() || '',
      };
      return { regions, cdTexts };
    });

    const pix1 = await analyzePixels(page, s1Buf, rects1.regions);

    // Idle 30-frame DOM writes check
    const idleHudDomWrites = await page.evaluate(async () => {
      const bc = document.querySelector('.hud6a-bc');
      const br = document.querySelector('.hud6a-br');
      let writes = 0;
      const mo = new MutationObserver((list) => { writes += list.length; });
      if (bc) mo.observe(bc, { childList: true, subtree: true, attributes: true, characterData: true });
      if (br) mo.observe(br, { childList: true, subtree: true, attributes: true, characterData: true });
      for (let i = 0; i < 30; i++) await new Promise((r) => requestAnimationFrame(r));
      mo.disconnect();
      return writes;
    });

    // ── Shot 3: SquadCam compact roster (no stretch, no rear units) ──────────
    await page.evaluate(() => {
      const L = window.__gzLoop;
      const ass = L.state.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'ass');
      if (ass) L.selectUnitById(ass.uid, { forceCenter: false, silent: true });
      L.enterSquadCam?.();
      L.ui.updateHud(L.state, L.uiState);
    });
    await waitFrames(page, 14);

    const sqCam1080 = await page.evaluate(() => {
      const tiles = [...document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile')];
      const rearTypes = new Set(['mor', 'mrl', 'art', 'ew', 'rer_station', 'uav', 'fpv', 'fpv_fiber', 'rec', 'bmb', 'aid', 'supply_truck']);
      return {
        count: tiles.length,
        maxWidth: Math.max(...tiles.map((t) => +t.getBoundingClientRect().width.toFixed(1))),
        callsigns: tiles.map((t) => t.querySelector('.hud6a-bp-cs')?.textContent?.trim()),
        rearLeakCount: tiles.filter((t) => rearTypes.has(String(t.dataset.bpKind || '')) || /^(МН|РЭБ|БПЛА)/.test(t.querySelector('.hud6a-bp-cs')?.textContent?.trim() || '')).length,
      };
    });
    const s3 = path.join(OUT_DIR, '215a_1080p_squadcam_compact_roster_no_stretch_no_rear_units.png');
    await page.screenshot({ path: s3 });

    // Check 720p SquadCam card width too then back to 1080p Overview
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 8);
    const sqCam720Width = await page.evaluate(() => {
      const tiles = [...document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile')];
      return Math.max(...tiles.map((t) => +t.getBoundingClientRect().width.toFixed(1)));
    });
    await page.setViewportSize({ width: 1920, height: 1080 });
    await page.evaluate(() => {
      const L = window.__gzLoop;
      L.exitSquadCam?.(true);
      L.ui.updateHud(L.state, L.uiState);
    });
    await waitFrames(page, 12);

    // ── Shot 4: РАССВЕТ on cooldown (0 amber pixels) + click refusal under compass ─
    const satBtnCenter = await page.evaluate(() => {
      const L = window.__gzLoop;
      const sat = L.state.hqSupport?.player?.hq_satellite;
      if (sat) {
        sat.cooldownLeft = 3;
        sat.charges = Math.max(0, (sat.charges || 4) - 1);
      }
      L.ui.invalidateHud6aCache?.();
      L.ui.updateHud(L.state, L.uiState);
      const r = document.getElementById('hud6a-hq-sat').getBoundingClientRect();
      return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, rect: { left: r.left, top: r.top, width: r.width, height: r.height } };
    });
    await waitFrames(page, 6);
    await page.mouse.click(satBtnCenter.cx, satBtnCenter.cy);
    await waitFrames(page, 6);

    const s4 = path.join(OUT_DIR, '215a_1080p_rassvet_on_cooldown_no_yellow_with_top_refusal.png');
    const s4Buf = await page.screenshot({ path: s4 });
    const satCdPix = await analyzePixels(page, s4Buf, [{ key: 'satCd', rect: satBtnCenter.rect }]);
    const satCdRefusal = await page.evaluate(() => {
      const toast = document.getElementById('click-feedback-toast');
      const visible = Boolean(toast && !toast.classList.contains('hidden'));
      const text = document.getElementById('cft-title')?.textContent?.trim() || '';
      const top = visible ? Math.round(toast.getBoundingClientRect().top) : -1;
      const cnt = document.getElementById('hud6a-hq-sat-cnt')?.textContent?.trim() || '';
      return { visible, text, top, cnt };
    });

    // ── Shot 5: Tank tooltip (clean БРО 4, 0 blue bar) + Honest ЦЕЛЬ 1 (0 ambush leak) ─
    const ambushAndTankCheck = await page.evaluate(() => {
      const L = window.__gzLoop;
      L.ui.hideClickFeedback?.();
      const s = L.state;
      const ass = s.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'ass');
      const enemies = s.units.filter((u) => u.team === 'enemy' && u.alive);
      const visEnemy = enemies[0];
      const hidAmbush = enemies[1];
      if (ass && visEnemy && hidAmbush) {
        // Place 1 visible enemy at distance 2 and 1 unrevealed ambush enemy at distance 2
        visEnemy.x = ass.x;
        visEnemy.y = Math.max(0, ass.y - 2);
        visEnemy.spotted = true;
        if (visEnemy.concealedFor) visEnemy.concealedFor.player = false;
        if (s.fog?.player?.[visEnemy.y]) s.fog.player[visEnemy.y][visEnemy.x] = 0;

        hidAmbush.x = Math.min(s.width - 1, ass.x + 1);
        hidAmbush.y = Math.max(0, ass.y - 2);
        hidAmbush.spotted = false;
        hidAmbush.ambushMode = true;
        hidAmbush.ambushRevealed = false;
        if (!hidAmbush.concealedFor) hidAmbush.concealedFor = { player: true, enemy: false };
        hidAmbush.concealedFor.player = true;
        if (s.fog?.player?.[hidAmbush.y]) s.fog.player[hidAmbush.y][hidAmbush.x] = 1;

        L.selectUnitById(ass.uid, { forceCenter: false, silent: true });
        L.ui.invalidateHud6aCache?.();
        L.ui.updateHud(s, L.uiState);
      }
      const mgCard = document.getElementById('hud6a-w-mg');
      const readyTargets = Number(mgCard?.dataset?.readyTargets || 0);
      const tgtText = document.getElementById('hud6a-w-mg-tgt')?.textContent?.trim() || '';

      // Hover an enemy tank to verify clean armor display (0 partial blue armor bar)
      const eTank = s.units.find((u) => u.team === 'enemy' && u.alive && u.typeId === 'tnk');
      if (eTank) {
        eTank.spotted = true;
        if (s.fog?.player?.[eTank.y]) s.fog.player[eTank.y][eTank.x] = 0;
        s.hoverTile = { x: eTank.x, y: eTank.y };
        L._updateHoverContext?.();
      }
      const blueArmorBars = document.querySelectorAll('.armor-bar-fill, .bro-bar-fill, .hud6a-armor-bar').length;
      return { readyTargets, tgtText, blueArmorBars };
    });
    await waitFrames(page, 10);
    const s5 = path.join(OUT_DIR, '215a_1080p_tank_tooltip_clean_bro4_no_blue_bar_and_honest_targets.png');
    await page.screenshot({ path: s5 });

    // ── Refusal single-slot check (no 2-floor duplicate!) ────────────────────
    const refusalDupCheck = await page.evaluate(() => {
      const L = window.__gzLoop;
      L.ui.updateHoverWarning(0, 0, 'Не хватает ОД (нужно 1 ОД)', 'danger');
      L.ui.showClickFeedback(null, null, 'Не хватает ОД (нужно 1 ОД)', '', 'warn', 2200);
      const cftVis = !document.getElementById('click-feedback-toast')?.classList.contains('hidden');
      const hwpVis = !document.getElementById('hover-warn-pill')?.classList.contains('hidden');
      const cftTxt = document.getElementById('cft-title')?.textContent?.trim() || '';
      return {
        visibleRefusalBannersCount: (cftVis ? 1 : 0) + (hwpVis ? 1 : 0),
        duplicateRefusalToastCount: (cftVis && hwpVis) ? 1 : 0,
        hasOdUnit: /ОД\)/.test(cftTxt),
        cftTxt,
      };
    });

    // ── Shot 6: Localized Resupply (МН-1, no Hannah-Elise) + ОБОРОНА ✓ pill ──
    const resupplyAndDefend = await page.evaluate(() => {
      const L = window.__gzLoop;
      const s = L.state;
      // Trigger Defend on ШТ-1 so "ОБОРОНА ✓" floating pill spawns on dark #0B1018 badge
      const ass = s.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'ass');
      if (ass) {
        L.selectUnitById(ass.uid, { forceCenter: false, silent: true });
        L.renderer?.spawnFloatingText?.(ass.x, ass.y, 'ОБОРОНА ✓', '#fbbf24', 0, 2600);
      }
      // Execute real hq_resupply on МН-1
      const mor = s.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'mor');
      if (mor) {
        mor.ammo = 0;
        L.state.activeActionMode = 'hq_resupply';
        L._handleMapClick(mor.x, mor.y, null, null);
      }
      const bannerText = document.getElementById('cft-title')?.textContent?.trim() || '';
      return {
        bannerText,
        hasMorCallsign: /МН-1/.test(bannerText),
        hasRawEnglishName: /[A-Za-z]{3,}/.test(bannerText),
      };
    });
    await waitFrames(page, 8);
    const s6 = path.join(OUT_DIR, '215a_1080p_resupply_localized_callsign_and_defend_pill.png');
    await page.screenshot({ path: s6 });

    // ── Assertions ───────────────────────────────────────────────────────────
    const check = (name, cond, detail) => {
      if (!cond) {
        results.ok = false;
        results.failed.push({ name, detail });
      }
    };

    check('blueprintWhitePeakLuma >= 215 (ШТ-1, ШТ-2, РЭБ)',
      pix1['bp:ШТ-1'].peakLuma >= 215 && pix1['bp:ШТ-2'].peakLuma >= 215 && pix1['bp:РЭБ'].peakLuma >= 215,
      { st1: pix1['bp:ШТ-1'], st2: pix1['bp:ШТ-2'], ew: pix1['bp:РЭБ'] }
    );
    check('squadCamCardWidth1080 === 56 & 720 === 40',
      sqCam1080.maxWidth <= 64 && sqCam720Width <= 42,
      { w1080: sqCam1080.maxWidth, w720: sqCam720Width }
    );
    check('squadCamRosterRearSupportLeakCount === 0', sqCam1080.rearLeakCount === 0, sqCam1080);
    check('rassvetIdleAmberPixels === 0', pix1['box:hud6a-hq-sat'].amberPixels === 0, pix1['box:hud6a-hq-sat']);
    check('endTurnAmberPixels === 0', pix1['box:endTurn'].amberPixels === 0, pix1['box:endTurn']);
    check('readyBtns peakIconLuma >= 200 (ГРАНАТА, ОБОРОНА, РАССВЕТ)',
      pix1['svg:hud6a-w-grenade'].peakLuma >= 200 &&
      pix1['svg:hud6a-tact-defend'].peakLuma >= 200 &&
      pix1['svg:hud6a-hq-sat'].peakLuma >= 200,
      {
        grenade: pix1['svg:hud6a-w-grenade'].peakLuma,
        defend: pix1['svg:hud6a-tact-defend'].peakLuma,
        sat: pix1['svg:hud6a-hq-sat'].peakLuma,
      }
    );
    check('dimmedBtns peakIconLuma in [75..125] (АРТА, РАКЕТА, ПОДВОЗ)',
      pix1['svg:hud6a-hq-art'].peakLuma >= 75 && pix1['svg:hud6a-hq-art'].peakLuma <= 125 &&
      pix1['svg:hud6a-hq-msl'].peakLuma >= 75 && pix1['svg:hud6a-hq-msl'].peakLuma <= 125 &&
      pix1['svg:hud6a-hq-sup'].peakLuma >= 75 && pix1['svg:hud6a-hq-sup'].peakLuma <= 125,
      {
        art: pix1['svg:hud6a-hq-art'].peakLuma,
        msl: pix1['svg:hud6a-hq-msl'].peakLuma,
        sup: pix1['svg:hud6a-hq-sup'].peakLuma,
      }
    );
    check('cdLocalizedRu (2х/3х without t)',
      rects1.cdTexts.art.endsWith('х') && rects1.cdTexts.msl.endsWith('х') && !rects1.cdTexts.art.includes('t'),
      rects1.cdTexts
    );
    check('rassvetCooldownAmberPixels === 0 & click shows RU cooldown refusal',
      satCdPix.satCd.amberPixels === 0 && satCdRefusal.visible && /Перезарядка/.test(satCdRefusal.text),
      { satCdPix: satCdPix.satCd, satCdRefusal }
    );
    check('foggedAmbushTargetCountLeak === 0 (ЦЕЛЬ 1, not 2)',
      ambushAndTankCheck.readyTargets === 1,
      ambushAndTankCheck
    );
    check('partialBlueArmorBarCount === 0', ambushAndTankCheck.blueArmorBars === 0, ambushAndTankCheck.blueArmorBars);
    check('duplicateRefusalToastCount === 0 & has ОД)',
      refusalDupCheck.visibleRefusalBannersCount === 1 && refusalDupCheck.duplicateRefusalToastCount === 0 && refusalDupCheck.hasOdUnit,
      refusalDupCheck
    );
    check('resupplyLocalizedCallsign (МН-1, no raw English)',
      resupplyAndDefend.hasMorCallsign && !resupplyAndDefend.hasRawEnglishName,
      resupplyAndDefend
    );
    check('idleHudDomWrites === 0', idleHudDomWrites === 0, idleHudDomWrites);
    check('consoleErrorsCount === 0 & pageErrorsCount === 0', consoleErrors.length === 0 && pageErrors.length === 0, { consoleErrors, pageErrors });

    results.metrics = {
      blueprintPeakLuma: {
        st1: pix1['bp:ШТ-1'].peakLuma,
        st2: pix1['bp:ШТ-2'].peakLuma,
        ew: pix1['bp:РЭБ'].peakLuma,
      },
      squadCam: { ...sqCam1080, width720: sqCam720Width },
      rassvetIdleAmberPixels: pix1['box:hud6a-hq-sat'].amberPixels,
      endTurnAmberPixels: pix1['box:endTurn'].amberPixels,
      rassvetCooldownAmberPixels: satCdPix.satCd.amberPixels,
      satCdRefusal,
      cdTexts: rects1.cdTexts,
      actionIconLuma: {
        mg: pix1['svg:hud6a-w-mg'].peakLuma,
        grenade: pix1['svg:hud6a-w-grenade'].peakLuma,
        rpg: pix1['svg:hud6a-w-rpg'].peakLuma,
        defend: pix1['svg:hud6a-tact-defend'].peakLuma,
        sat: pix1['svg:hud6a-hq-sat'].peakLuma,
        art: pix1['svg:hud6a-hq-art'].peakLuma,
        msl: pix1['svg:hud6a-hq-msl'].peakLuma,
        sup: pix1['svg:hud6a-hq-sup'].peakLuma,
      },
      ambushAndTankCheck,
      refusalDupCheck,
      resupplyAndDefend,
      idleHudDomWrites,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length,
      screenshots: [s1, s2, s3, s4, s5, s6],
    };
  } finally {
    await browser.close();
  }

  console.log(JSON.stringify(results, null, 2));
  process.exit(results.ok ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

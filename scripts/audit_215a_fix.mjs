import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const URL = 'http://127.0.0.1:8765/index.html';
const OUT_DIR = 'C:/Project/seraya-zona/tmp_215a_fix_verify';
fs.mkdirSync(OUT_DIR, { recursive: true });

function waitFrames(page, n = 10) {
  return page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, n);
}

async function analyzeBlueprintCards(page, pngBuffer, cards) {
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
        out[it.key] = { peakLuma: 0, brightFillRatio: 0, bboxW: 0, bboxH: 0 };
        continue;
      }
      const x0 = Math.max(0, Math.floor(r.left));
      const y0 = Math.max(0, Math.floor(r.top));
      const w = Math.max(1, Math.min(c.width - x0, Math.ceil(r.width)));
      const h = Math.max(1, Math.min(c.height - y0, Math.ceil(r.height)));
      const data = ctx.getImageData(x0, y0, w, h).data;

      let peakLuma = 0;
      let minX = w, minY = h, maxX = -1, maxY = -1;
      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          const i = (py * w + px) * 4;
          const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
          if (luma > peakLuma) peakLuma = luma;
          if (luma >= 65) {
            if (px < minX) minX = px;
            if (px > maxX) maxX = px;
            if (py < minY) minY = py;
            if (py > maxY) maxY = py;
          }
        }
      }
      let brightCount = 0;
      const bw = maxX >= minX ? (maxX - minX + 1) : 0;
      const bh = maxY >= minY ? (maxY - minY + 1) : 0;
      const area = Math.max(1, bw * bh);
      if (bw > 0 && bh > 0) {
        for (let py = minY; py <= maxY; py++) {
          for (let px = minX; px <= maxX; px++) {
            const i = (py * w + px) * 4;
            const luma = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
            if (luma >= 145) brightCount++;
          }
        }
      }
      out[it.key] = {
        peakLuma: +peakLuma.toFixed(1),
        brightFillRatio: +(brightCount / area).toFixed(3),
        bboxW: bw,
        bboxH: bh,
      };
    }
    return out;
  }, { dataUrl: `data:image/png;base64,${b64}`, items: cards });
}

async function analyzeColorRegions(page, pngBuffer, regions) {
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
        out[it.key] = { amberPixels: 0, orangeFillPixels: 0, blueBarPixels: 0 };
        continue;
      }
      const x0 = Math.max(0, Math.floor(r.left));
      const y0 = Math.max(0, Math.floor(r.top));
      const w = Math.max(1, Math.min(c.width - x0, Math.ceil(r.width)));
      const h = Math.max(1, Math.min(c.height - y0, Math.ceil(r.height)));
      const data = ctx.getImageData(x0, y0, w, h).data;
      let amberPixels = 0;
      let orangeFillPixels = 0;
      let blueBarPixels = 0;
      const borderOnly = Boolean(it.borderOnly);
      for (let py = 0; py < h; py++) {
        for (let px = 0; px < w; px++) {
          const i = (py * w + px) * 4;
          const R = data[i], G = data[i + 1], B = data[i + 2];
          const isEdge = !borderOnly || px < 4 || px >= w - 4 || py < 4 || py >= h - 4;
          if (isEdge && R > 175 && G > 115 && B < 105 && (R - B) > 85) amberPixels++;
          if (R > 210 && G > 95 && G < 175 && B < 65) orangeFillPixels++;
          if (B > 185 && G > 125 && R < 95 && (B - R) > 100) blueBarPixels++;
        }
      }
      out[it.key] = { amberPixels, orangeFillPixels, blueBarPixels };
    }
    return out;
  }, { dataUrl: `data:image/png;base64,${b64}`, items: regions });
}

async function checkWeaponTileInnerOverlaps(page) {
  return page.evaluate(() => {
    const ids = ['hud6a-w-mg', 'hud6a-w-grenade', 'hud6a-w-rpg'];
    const overlaps = [];
    const details = {};
    const hit = (a, b) => a.left < b.right - 0.5 && a.right > b.left + 0.5 && a.top < b.bottom - 0.5 && a.bottom > b.top + 0.5;
    for (const id of ids) {
      const card = document.getElementById(id);
      if (!card || getComputedStyle(card).display === 'none') continue;
      const parts = [
        ['key', card.querySelector('.hud6a-tile-key')],
        ['cnt', card.querySelector('.hud6a-tile-cnt')],
        ['svg', card.querySelector('.hud6a-tile-svg')],
        ['tgt', card.querySelector(`#${id}-tgt`)],
        ['lbl', card.querySelector('.hud6a-tile-lbl')],
      ].filter(([, el]) => el && !el.classList.contains('hidden') && getComputedStyle(el).display !== 'none')
       .map(([name, el]) => {
         const r = el.getBoundingClientRect();
         return { name, text: el.textContent?.trim() || '', rect: { left: +r.left.toFixed(1), top: +r.top.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) } };
       });
      details[id] = parts;
      for (let i = 0; i < parts.length; i++) {
        for (let j = i + 1; j < parts.length; j++) {
          if (hit(parts[i].rect, parts[j].rect)) {
            overlaps.push(`${id}:${parts[i].name}<->${parts[j].name}`);
          }
        }
      }
    }
    return { count: overlaps.length, overlaps, details };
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
      return imgs.length >= 13 && imgs.every((im) => im.complete && im.naturalWidth >= 100);
    }, { timeout: 25000 });

    // Select ШТ-1 & place 1 visible enemy + 1 unrevealed ambush in range so ⌖1 appears cleanly!
    const setupTarget = await page.evaluate(() => {
      const L = window.__gzLoop;
      const s = L.state;
      const ass = s.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'ass');
      const enemies = s.units.filter((u) => u.team === 'enemy' && u.alive);
      const visEnemy = enemies[0];
      const hidAmbush = enemies[1];
      if (ass && visEnemy && hidAmbush) {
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
      return {
        readyTargets: Number(document.getElementById('hud6a-w-mg')?.dataset?.readyTargets || 0),
        tgtText: document.getElementById('hud6a-w-mg-tgt')?.textContent?.trim() || '',
      };
    });
    await waitFrames(page, 14);

    // ── Shot 5 (Overview 1080p full screen) + Shot 2 (1080p HUD closeup crop) ─
    const sFull = path.join(OUT_DIR, '215a_fix_1080p_overview_full_screen.png');
    const sFullBuf = await page.screenshot({ path: sFull });
    const sCrop1080 = path.join(OUT_DIR, '215a_fix_1080p_hud_closeup_crop.png');
    await page.screenshot({ path: sCrop1080, clip: { x: 0, y: 920, width: 1920, height: 160 } });

    // Node 1: Measure peakLuma + brightFillRatio on 6 roster blueprint cards
    const bpRegions = await page.evaluate(() => {
      const rOf = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      };
      const tileByCs = (cs) => [...document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile')]
        .find((t) => t.querySelector('.hud6a-bp-cs')?.textContent?.trim() === cs);
      return ['ШТ-1', 'ШТ-2', 'ТНК-1', 'БТР', 'МН-1', 'РЭБ'].map((cs) => ({
        key: cs,
        rect: rOf(tileByCs(cs)?.querySelector('img.hud6a-bp-img')),
      }));
    });
    const bpMetrics = await analyzeBlueprintCards(page, sFullBuf, bpRegions);

    // Node 3 + 2.15a locks on 1080p
    const innerOverlaps1080 = await checkWeaponTileInnerOverlaps(page);
    const lockRegions = await page.evaluate(() => {
      const rOf = (el) => {
        if (!el) return null;
        const r = el.getBoundingClientRect();
        return { left: r.left, top: r.top, width: r.width, height: r.height };
      };
      return [
        { key: 'rassvet', rect: rOf(document.getElementById('hud6a-hq-sat')) },
        { key: 'endTurn', rect: rOf(document.getElementById('hud6a-end-turn')), borderOnly: true },
        { key: 'wMg', rect: rOf(document.getElementById('hud6a-w-mg')) },
        { key: 'wGren', rect: rOf(document.getElementById('hud6a-w-grenade')) },
        { key: 'wRpg', rect: rOf(document.getElementById('hud6a-w-rpg')) },
      ];
    });
    const lockPix = await analyzeColorRegions(page, sFullBuf, lockRegions);

    // Idle 30 frames check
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

    // ── Shot 3: 720p HUD closeup crop with active ⌖1 ─────────────────────────
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 10);
    const innerOverlaps720 = await checkWeaponTileInnerOverlaps(page);
    const sCrop720 = path.join(OUT_DIR, '215a_fix_720p_hud_closeup_crop.png');
    await page.screenshot({ path: sCrop720, clip: { x: 0, y: 610, width: 1280, height: 110 } });

    // ── Shot 4: 1080p SquadCam facing enemy tank (32/270 HP, 0 blue armor bar!) ─
    await page.setViewportSize({ width: 1920, height: 1080 });
    const tankSetup = await page.evaluate(() => {
      const L = window.__gzLoop;
      const s = L.state;
      const ass = s.units.find((u) => u.team === 'player' && u.alive && u.typeId === 'ass');
      const eTank = s.units.find((u) => u.team === 'enemy' && u.alive && u.typeId === 'tnk');
      if (ass && eTank) {
        // Position enemy tank 3 tiles directly in front of ШТ-1, wounded to 32/270 HP
        eTank.x = ass.x;
        eTank.y = Math.max(0, ass.y - 3);
        eTank.maxHp = 270;
        eTank.hp = 32;
        eTank.spotted = true;
        if (eTank.concealedFor) eTank.concealedFor.player = false;
        if (s.fog?.player?.[eTank.y]) s.fog.player[eTank.y][eTank.x] = 0;
        L.selectUnitById(ass.uid, { forceCenter: false, silent: true });
        L.enterSquadCam?.();
        s.hoverTile = { x: eTank.x, y: eTank.y };
        L._updateHoverContext?.();
        L.ui.invalidateHud6aCache?.();
        L.ui.updateHud(s, L.uiState);
        const sp = L.renderer?.renderer3d?.projectTileToScreen?.(s, eTank.x, eTank.y, 1.8);
        return { ok: true, eTankUid: eTank.uid, hp: eTank.hp, maxHp: eTank.maxHp, sp };
      }
      return { ok: false };
    });
    await waitFrames(page, 14);
    const sqCamTankInfo = await page.evaluate(() => {
      const L = window.__gzLoop;
      const eTank = L.state.units.find((u) => u.team === 'enemy' && u.alive && u.typeId === 'tnk');
      const sp = eTank ? L.renderer?.renderer3d?.projectTileToScreen?.(L.state, eTank.x, eTank.y, 1.9) : null;
      const tiles = [...document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile')];
      const hpAudit = L.renderer?._lastUnitHpBarAudit || null;
      return {
        sp,
        squadCamCardWidth: Math.max(...tiles.map((t) => +t.getBoundingClientRect().width.toFixed(1))),
        hpAudit,
        tankHpPct: eTank ? Math.round((eTank.hp / Math.max(1, eTank.maxHp)) * 100) : -1,
      };
    });
    const sTank = path.join(OUT_DIR, '215a_fix_1080p_squadcam_enemy_tank_bro4_no_blue_bar.png');
    const sTankBuf = await page.screenshot({ path: sTank });

    // Check 0 blue armor bar pixels around the projected enemy tank badge!
    const tankBarRegion = sqCamTankInfo.sp?.visible
      ? [{ key: 'tankBadge', rect: { left: sqCamTankInfo.sp.x - 45, top: sqCamTankInfo.sp.y - 45, width: 90, height: 90 } }]
      : [{ key: 'tankBadge', rect: { left: 760, top: 260, width: 400, height: 320 } }];
    const tankPix = await analyzeColorRegions(page, sTankBuf, tankBarRegion);

    // ── Assertions ───────────────────────────────────────────────────────────
    const check = (name, cond, detail) => {
      if (!cond) {
        results.ok = false;
        results.failed.push({ name, detail });
      }
    };

    for (const [cs, m] of Object.entries(bpMetrics)) {
      check(`blueprint ${cs} peakLuma >= 195 & 0.05 <= brightFillRatio <= 0.38`,
        m.peakLuma >= 195 && m.brightFillRatio >= 0.05 && m.brightFillRatio <= 0.38,
        m
      );
    }
    check('partialBlueArmorBarPixels === 0 around enemy tank', tankPix.tankBadge.blueBarPixels === 0, tankPix.tankBadge);
    check('woundedEnemyTankHpPct ~12%', sqCamTankInfo.tankHpPct >= 10 && sqCamTankInfo.tankHpPct <= 14, sqCamTankInfo);
    check('readyTargets === 1 & compact ⌖1 text', setupTarget.readyTargets === 1 && setupTarget.tgtText === '⌖1', setupTarget);
    check('weaponTileInnerOverlapCount1080 === 0', innerOverlaps1080.count === 0, innerOverlaps1080.overlaps);
    check('weaponTileInnerOverlapCount720 === 0', innerOverlaps720.count === 0, innerOverlaps720.overlaps);
    const orangeSum = lockPix.wMg.orangeFillPixels + lockPix.wGren.orangeFillPixels + lockPix.wRpg.orangeFillPixels;
    check('unselectedSolidOrangeBadgePixels <= 15 (no solid orange pill)', orangeSum <= 15, { wMg: lockPix.wMg, wGren: lockPix.wGren, wRpg: lockPix.wRpg });
    check('rassvetIdleAmberPixels === 0', lockPix.rassvet.amberPixels === 0, lockPix.rassvet);
    check('endTurnAmberPixels === 0', lockPix.endTurn.amberPixels === 0, lockPix.endTurn);
    check('squadCamCardWidth <= 64', sqCamTankInfo.squadCamCardWidth <= 64, sqCamTankInfo.squadCamCardWidth);
    check('idleHudDomWrites === 0', idleHudDomWrites === 0, idleHudDomWrites);
    check('consoleErrorsCount === 0 & pageErrorsCount === 0', consoleErrors.length === 0 && pageErrors.length === 0, { consoleErrors, pageErrors });

    results.metrics = {
      bpMetrics,
      setupTarget,
      innerOverlaps1080: innerOverlaps1080.count,
      innerOverlaps720: innerOverlaps720.count,
      unselectedSolidOrangeBadgePixels: orangeSum,
      rassvetIdleAmberPixels: lockPix.rassvet.amberPixels,
      endTurnAmberPixels: lockPix.endTurn.amberPixels,
      partialBlueArmorBarPixels: tankPix.tankBadge.blueBarPixels,
      sqCamTankInfo,
      idleHudDomWrites,
      consoleErrorsCount: consoleErrors.length,
      pageErrorsCount: pageErrors.length,
      screenshots: [
        path.join(OUT_DIR, '215a_fix_extracted_blueprints_sheet.png'),
        sCrop1080,
        sCrop720,
        sTank,
        sFull,
      ],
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

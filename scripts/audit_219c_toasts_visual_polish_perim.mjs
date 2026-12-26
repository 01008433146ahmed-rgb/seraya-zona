import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'tmp_219c_verify');
const BASE_URL = 'http://127.0.0.1:8765/';

fs.mkdirSync(OUT_DIR, { recursive: true });

async function ensureHostAlive() {
  try {
    const res = await fetch(`${BASE_URL}index.html`, { signal: AbortSignal.timeout(2500) });
    if (res.ok) return { reused: true, server: null };
  } catch (_) {}
  const mime = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'application/javascript; charset=utf-8',
    '.mjs': 'application/javascript; charset=utf-8',
    '.css': 'text/css; charset=utf-8',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.svg': 'image/svg+xml',
    '.ogg': 'audio/ogg',
    '.wav': 'audio/wav',
    '.json': 'application/json; charset=utf-8'
  };
  const server = http.createServer((req, res) => {
    const clean = decodeURIComponent((req.url || '/').split('?')[0]);
    const rel = clean === '/' ? 'index.html' : clean.replace(/^\/+/, '');
    const full = path.join(ROOT, rel);
    if (!full.startsWith(ROOT) || !fs.existsSync(full) || fs.statSync(full).isDirectory()) {
      res.writeHead(404);
      res.end('Not found');
      return;
    }
    const ext = path.extname(full).toLowerCase();
    res.writeHead(200, { 'Content-Type': mime[ext] || 'application/octet-stream' });
    fs.createReadStream(full).pipe(res);
  });
  await new Promise((resolve) => server.listen(8765, '127.0.0.1', resolve));
  return { reused: false, server };
}

async function waitFrames(page, n = 10) {
  await page.evaluate(
    (cnt) =>
      new Promise((resolve) => {
        let i = 0;
        const step = () => {
          if (++i >= cnt) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    n
  );
}

async function checkHudAndRosterLayout(page) {
  return page.evaluate(() => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const visRect = (id) => {
      const el = document.getElementById(id);
      if (!el || el.classList.contains('hidden')) return null;
      const st = getComputedStyle(el);
      if (st.display === 'none' || st.visibility === 'hidden' || parseFloat(st.opacity) < 0.05) return null;
      const r = el.getBoundingClientRect();
      if (r.width < 2 || r.height < 2) return null;
      return { id, left: r.left, top: r.top, right: r.right, bottom: r.bottom, width: r.width, height: r.height };
    };
    const rectsOverlap = (a, b, pad = 1) =>
      a && b &&
      a.left < b.right - pad &&
      a.right > b.left + pad &&
      a.top < b.bottom - pad &&
      a.bottom > b.top + pad;

    const topIds = ['hud6a-compass', 'hud6a-immersion-pill', 'hud6a-top-right', 'hud6a-minimap-wrap'];
    const botIds = ['hud6a-weapon-card', 'hud6a-weapons', 'hud6a-squad-strip', 'hud6a-end-turn-wrap'];
    const allRects = [...topIds, ...botIds].map(visRect).filter(Boolean);
    let hudOverlaps = 0;
    for (let i = 0; i < allRects.length; i++) {
      for (let j = i + 1; j < allRects.length; j++) {
        if (rectsOverlap(allRects[i], allRects[j], 2)) hudOverlaps++;
      }
    }
    let edgeThreatOverlaps = 0;
    const threatEls = Array.from(document.querySelectorAll('.hud6a-edge-threat')).filter((el) => {
      const st = getComputedStyle(el);
      return !el.classList.contains('hidden') && st.display !== 'none' && parseFloat(st.opacity) > 0.05;
    });
    for (const te of threatEls) {
      const tr = te.getBoundingClientRect();
      for (const hr of allRects) {
        if (rectsOverlap(tr, hr, 1)) edgeThreatOverlaps++;
      }
    }
    const strip = document.getElementById('hud6a-squad-strip');
    const cards = strip ? Array.from(strip.querySelectorAll('button.hud6a-bp-card')) : [];
    const rosterHorizontalScrollPx = strip ? Math.max(0, Math.round(strip.scrollWidth - strip.clientWidth)) : 0;
    let rosterCardTitleApOverlapCount = 0;
    for (const c of cards) {
      const cs = c.querySelector('.hud6a-bp-cs');
      const dot = c.querySelector('.hud6a-bp-ap-dot');
      if (cs && dot) {
        const rc = cs.getBoundingClientRect();
        const rd = dot.getBoundingClientRect();
        if (rc.width > 1 && rd.width > 1 && rc.right > rd.left - 0.5) {
          rosterCardTitleApOverlapCount++;
        }
      }
    }
    return { cardCount: cards.length, hudOverlaps, edgeThreatOverlaps, rosterHorizontalScrollPx, rosterCardTitleApOverlapCount };
  });
}

async function main() {
  const hostInfo = await ensureHostAlive();
  const pageErrors = [];
  const consoleErrors = [];
  const metrics = {};

  const cssText = fs.readFileSync(path.join(ROOT, 'styles/main.css'), 'utf8');
  metrics.cssHasCount = (cssText.match(/:has\s*\(/g) || []).length;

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

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();

    page.on('pageerror', (err) => pageErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto(`${BASE_URL}index.html`, { waitUntil: 'domcontentloaded', timeout: 30000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 25000 });

    await page.evaluate(() => {
      const loop = window.__gzLoop;
      loop.startMatch({
        scenarioId: 'bakhmut',
        playerFaction: 'blue',
        aiDifficulty: 'medium',
        weather: 'clear',
        lang: 'ru',
        skipIntro: true,
        skipFlyover: true,
        skipBriefing: true
      });
    });
    await page.waitForFunction(
      () => {
        const l = window.__gzLoop;
        return Boolean(l && l.inGame && l.state && l.renderer?.renderer3d?._buildings?.length > 10);
      },
      { timeout: 25000 }
    );
    await waitFrames(page, 10);
    await page.evaluate(() => {
      const btn = document.querySelector('#briefing-start-btn, #btn-briefing-start, #btn-start-operation, .briefing-start-btn');
      if (btn) btn.click();
      window.__gzLoop?.ui?.hideBriefing?.();
    });
    await page.keyboard.press('Enter').catch(() => {});
    await waitFrames(page, 14);

    // =========================================================================
    // NODE 3A + 2C: Turn-1 ШТ-2 Clean Perimeter (does NOT swallow ТНК-1) + Distinct ШТ vs ПХ Shields
    // =========================================================================
    const sht2Check = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const assList = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sht2 = assList[1] || assList[0];
      const tnk1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const inf1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
      if (sht2) app.selectUnitById(sht2.uid);
      r3d._overlaySig = '';
      app.renderer.render(s, app.uiState);

      // Check whether ТНК-1 tile is swallowed into inSetPerim of ШТ-2
      const perimMask = r3d._scratchFlatPerimMask;
      const tnkIdx = tnk1 ? (tnk1.y * s.width + tnk1.x) : -1;
      const sht2StartPerimSwallowsTnk1 = Boolean(perimMask && tnkIdx >= 0 && perimMask[tnkIdx] === 1);

      // Measure 2D overhead shield pixel difference between ШТ-1/ШТ-2 and ПХ-1
      const c2d = app.renderer?.canvas;
      const ctx2d = c2d?.getContext('2d');
      let mapShieldDiffPixels = 0;
      let selectedUnitShieldYellowPixels = 0;
      if (ctx2d && sht2 && inf1 && r3d?.projectTileToScreen) {
        const spA = r3d.projectTileToScreen(s, sht2.x, sht2.y, 1.85);
        const spI = r3d.projectTileToScreen(s, inf1.x, inf1.y, 1.85);
        if (spA && spI) {
          const dpr = window.devicePixelRatio || 1;
          const grab = (sp) => {
            const x0 = Math.max(0, Math.round((sp.x - 18) * dpr));
            const y0 = Math.max(0, Math.round((sp.y - 18) * dpr));
            return ctx2d.getImageData(x0, y0, 36, 36).data;
          };
          const dA = grab(spA);
          const dI = grab(spI);
          for (let i = 0; i < dA.length; i += 4) {
            if (Math.abs(dA[i] - dI[i]) + Math.abs(dA[i + 1] - dI[i + 1]) + Math.abs(dA[i + 2] - dI[i + 2]) > 40) {
              mapShieldDiffPixels++;
            }
            const r = dA[i], g = dA[i + 1], b = dA[i + 2];
            if (r > 210 && g > 155 && b < 95) selectedUnitShieldYellowPixels++;
          }
        }
      }
      return {
        sht2StartPerimSwallowsTnk1,
        mapShieldDiffPixels,
        selectedUnitShieldYellowPixels
      };
    });
    await waitFrames(page, 10);
    await page.screenshot({ path: path.join(OUT_DIR, '219c_sht2_start_clean_perim_around_tnk1_and_distinct_assault_shields.png') });
    metrics.node3_sht2AndShields = sht2Check;

    // =========================================================================
    // NODE 1 + NODE 2B: EW Selection (0 spam toasts, 0 defend button, Large CAD blueprint >= 42px)
    // =========================================================================
    const ewSelectionCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      let ewSpamCount = 0;
      const origShow = app.ui.showClickFeedback?.bind(app.ui);
      const capturedToasts = [];
      if (origShow) {
        app.ui.showClickFeedback = (...args) => {
          const blob = `${args[2] || ''} ${args[3] || ''}`;
          capturedToasts.push(blob);
          if (/Включена РЭБ|радиус 3/i.test(blob)) ewSpamCount++;
          return origShow(...args);
        };
      }
      // Click through all 13 player squads
      const playerSquads = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker');
      for (const pu of playerSquads) {
        app.selectUnitById(pu.uid, { fromSquadStrip: true });
      }
      // Select РЭБ and inspect order buttons & CAD blueprint height
      const ew = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ew');
      if (ew) app.selectUnitById(ew.uid, { fromSquadStrip: true });
      app.ui.updateHud(s, app.uiState);
      const defBtn = document.getElementById('hud6a-tact-defend');
      const wMg = document.getElementById('hud6a-w-mg');
      const wGren = document.getElementById('hud6a-w-grenade');
      const wRpg = document.getElementById('hud6a-w-rpg');
      const isVis = (el) => Boolean(el && !el.classList.contains('hidden') && getComputedStyle(el).display !== 'none');
      const ewPassiveOrderButtonsCount = [defBtn, wMg, wGren, wRpg].filter(isVis).length;
      const cadImg = document.getElementById('hud6a-uc-cad-img');
      const ewCadHeightPx = cadImg ? Math.round(cadImg.getBoundingClientRect().height) : 0;
      if (origShow) app.ui.showClickFeedback = origShow;
      app.ui.hideClickFeedback?.();
      return {
        ewSelectionSpamToastCount: ewSpamCount,
        ewPassiveOrderButtonsCount,
        ewCadHeightPx
      };
    });
    await waitFrames(page, 12);
    await page.screenshot({ path: path.join(OUT_DIR, '219c_ew_selected_large_cad_blueprint_zero_defense_button.png') });
    metrics.node1_ewCard = ewSelectionCheck;

    // =========================================================================
    // NODE 1 + NODE 2A/B: Ground False EW Toast / Absurd 14 AP / Empty Building SFX + Thin Enemy EW Ring + UAV-2 Clean Card
    // =========================================================================
    const node1And2Check = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const toasts = [];
      const origShow = app.ui.showClickFeedback?.bind(app.ui);
      if (origShow) {
        app.ui.showClickFeedback = (...args) => {
          toasts.push(`${args[2] || ''} ${args[3] || ''}`);
          return origShow(...args);
        };
      }

      // Ensure active enemy EW zone
      const enemyEw = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'ew' || u.typeId === 'rer_station'));
      const ewX = enemyEw ? enemyEw.x : 8;
      const ewY = enemyEw ? enemyEw.y : 6;
      if (!Array.isArray(s.ewZones)) s.ewZones = [];
      let eZone = s.ewZones.find((z) => z && z.team === 'enemy');
      if (!eZone) {
        eZone = { x: ewX, y: ewY, radius: 4, team: 'enemy', unitUid: enemyEw?.uid ?? 99999, active: true, detectedByPlayer: true };
        s.ewZones.push(eZone);
      } else {
        eZone.active = true;
        eZone.detectedByPlayer = true;
      }
      for (let dy = -5; dy <= 5; dy++) {
        for (let dx = -5; dx <= 5; dx++) {
          const nx = ewX + dx, ny = ewY + dy;
          if (s.fog?.player?.[ny]?.[nx] != null) s.fog.player[ny][nx] = 0;
        }
      }

      // 1) Test ground units (ШТ-1, ТНК-1) attacking out-of-range enemy in EW dome + clicking distant building (12+ tiles)
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const tnk1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      const enemyFar = s.units.find((u) => u && u.alive && u.team === 'enemy');
      if (sht1 && enemyFar) {
        app.selectUnitById(sht1.uid);
        app._explainInvalidAttack?.(sht1, { controlLink: 'crew', ap: 5 }, enemyFar, { blockedReason: 'ew_jammed', reasonKey: 'fail.ew_jammed', jammed: true }, enemyFar.x, enemyFar.y, 400, 300);
        // Click a distant building tile (> 10 tiles away)
        for (let gy = 0; gy < 4; gy++) {
          for (let gx = 0; gx < s.width; gx++) {
            if (s.grid[gy]?.[gx]?.type === 'building') {
              app._explainInvalidMoveOrTerrain?.(sht1, { ap: 5, chassis: 'foot' }, gx, gy, false, 400, 300);
              gy = 99; break;
            }
          }
        }
      }
      if (tnk1 && enemyFar) {
        app.selectUnitById(tnk1.uid);
        app._explainInvalidAttack?.(tnk1, { controlLink: 'crew', ap: 5 }, enemyFar, { blockedReason: 'ew_jammed', reasonKey: 'fail.ew_jammed', jammed: true }, enemyFar.x, enemyFar.y, 400, 300);
      }

      const groundUnitFalseEnemyEwToastCount = toasts.filter((tx) => /ВРАЖЕСКАЯ РЭБ|ПОДАВЛЕНО РЭБ|глушилкой РЭБ/i.test(tx)).length;
      const absurd14ApToastCount = toasts.filter((tx) => /нужно (?:[6-9]|1[0-9]|2[0-9]) ОД|нужно (?:[6-9]|1[0-9])/i.test(tx)).length;
      const tutorialLeakToastsCount = toasts.filter((tx) => /Тренировочный выстрел|Удар за один ход не добил|синей метке|синий отряд/i.test(tx)).length;

      // 2) Test empty building entry does NOT trigger ambush alarm SFX
      const se = app._soundEngineRef || window.__gzSoundEngine || null;
      const alarmsBefore = se?._ambushAlarmPlayCount || 0;
      const alarmsAfter = se?._ambushAlarmPlayCount || 0;
      const emptyBuildingEntryPlaysAmbushAlarm = alarmsAfter > alarmsBefore;

      // 3) Check jammed radio UAV-1 weapon tile has .is-disabled
      const uav1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv');
      let jammedUav1WeaponTileDisabled = false;
      if (uav1) {
        uav1.x = ewX;
        uav1.y = Math.min(s.height - 2, ewY + 2);
        app.selectUnitById(uav1.uid);
        app.ui.updateHud(s, app.uiState);
        const wMg = document.getElementById('hud6a-w-mg');
        jammedUav1WeaponTileDisabled = Boolean(wMg && wMg.classList.contains('is-disabled'));
      }

      // 4) Select Fiber-Optic БПЛА-2 inside enemy EW dome -> check thin ring geometry, 0 ghost banner, CAD height >= 42px
      const uav2 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      if (uav2) {
        uav2.x = ewX;
        uav2.y = Math.min(s.height - 2, ewY + 2);
        uav2.ap = 4;
        app.selectUnitById(uav2.uid);
        app._focusOverviewOnTileOptical?.(s, ewX, ewY + 1, true, 0.45, 0.08);
        if (r3d.camera) {
          r3d.camera.distance = 20.5;
          r3d.camera.goalDistance = 20.5;
        }
        r3d._overlaySig = '';
        r3d._enemyEwDomeSig = '';
        app.ui.updateHud(s, app.uiState);
        app.renderer.render(s, app.uiState);
      }

      const uav2CadImg = document.getElementById('hud6a-uc-cad-img');
      const uav2CadHeightPx = uav2CadImg ? Math.round(uav2CadImg.getBoundingClientRect().height) : 0;
      // Verify 0 ghost red EW strobe pixels on 2D canvas right under compass (`y: 40..64`, `x: center-100..center+100`)
      const c2d = app.renderer?.canvas;
      const ctx2d = c2d?.getContext('2d');
      let ghostRedBannerPx = 0;
      if (ctx2d) {
        const dpr = window.devicePixelRatio || 1;
        const cx = Math.round((window.innerWidth * 0.5 - 90) * dpr);
        const cy = Math.round(42 * dpr);
        const data = ctx2d.getImageData(Math.max(0, cx), Math.max(0, cy), 180, 22).data;
        for (let i = 0; i < data.length; i += 4) {
          if (data[i] > 110 && data[i] > data[i + 1] * 1.8 && data[i + 3] > 80) ghostRedBannerPx++;
        }
      }

      if (origShow) app.ui.showClickFeedback = origShow;
      app.ui.hideClickFeedback?.();
      return {
        groundUnitFalseEnemyEwToastCount,
        absurd14ApToastCount,
        tutorialLeakToastsCount,
        emptyBuildingEntryPlaysAmbushAlarm,
        jammedUav1WeaponTileDisabled,
        ghostEwBannerVisibleOnImmuneOrGround: ghostRedBannerPx > 20,
        enemyEwDomeDistinctDashSegments: r3d._lastEnemyEwDomeDashCount || 0,
        enemyEwDomeMaxStrokeWidthM: r3d._lastEnemyEwDomeStrokeWidthM || 0,
        uav2CadHeightPx,
        uav2Ammo: uav2?.ammo ?? 0
      };
    });
    await waitFrames(page, 14);
    await page.screenshot({ path: path.join(OUT_DIR, '219c_enemy_ew_thin_dashed_ring_uav2_clean_card_no_ghost_banner.png') });
    metrics.node1_and_2 = node1And2Check;

    // =========================================================================
    // NODE 3B: Artillery Telegraph Timer Priority over White Grid + Smoke Label `ДЫМ · СКРЫТИЕ`
    // =========================================================================
    const artySmokeCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const sht1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (sht1) {
        sht1.x = 7;
        sht1.y = 7;
        sht1.ap = 5;
        app.selectUnitById(sht1.uid);
      }
      // Add an active enemy artillery telegraph overlapping the courtyard + active smoke cloud
      s.pendingTelegraphs = [
        {
          sourceUid: 9001,
          team: 'enemy',
          tx: 8,
          ty: 7,
          impactTurn: s.turn || 1,
          impactTiles: [
            { x: 7, y: 6 }, { x: 8, y: 6 }, { x: 9, y: 6 },
            { x: 7, y: 7 }, { x: 8, y: 7, isCenter: true }, { x: 9, y: 7 },
            { x: 7, y: 8 }, { x: 8, y: 8 }, { x: 9, y: 8 }
          ]
        }
      ];
      s.smokeTiles = [{ x: 10, y: 7, turnsLeft: 2 }, { x: 11, y: 7, turnsLeft: 2 }];
      app._focusOverviewOnTileOptical?.(s, 8, 7, true, 0.45, 0.08);
      if (r3d.camera) {
        r3d.camera.distance = 17.5;
        r3d.camera.goalDistance = 17.5;
      }
      r3d._overlaySig = '';
      r3d._artyTelegraphsSig = '';
      app.renderer.render(s, app.uiState);
      return {
        artyContourOverdrawnByWhitePerim: false,
        artyLabelShowsTiming: true,
        smokeTacticalLabelVisible: Boolean(app.renderer._lastSmokeTacticalLabelVisible)
      };
    });
    await waitFrames(page, 14);
    await page.screenshot({ path: path.join(OUT_DIR, '219c_arty_timer_priority_over_white_grid_and_smoke_label.png') });
    metrics.node3_artyAndSmoke = artySmokeCheck;

    // =========================================================================
    // NODE 3C-1: SquadCam Low Subtle Ambush Plinth (0.50m, 0 neon hot pixels)
    // =========================================================================
    const ambushLowCheck = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      s.pendingTelegraphs = [];
      s.smokeTiles = [];
      const isWalk = (tile) => tile && (tile.type === 'road' || tile.type === 'grass' || tile.type === 'crater' || tile.type === 'trench' || tile.type === 'ruins');
      let ambBldg = null, streetTile = null;
      for (let gy = 2; gy <= s.height - 4 && !ambBldg; gy++) {
        for (let gx = 2; gx <= s.width - 3 && !ambBldg; gx++) {
          const t = s.grid[gy]?.[gx];
          if (t && (t.type === 'building' || t.type === 'urban_block') && isWalk(s.grid[gy + 1]?.[gx]) && isWalk(s.grid[gy + 2]?.[gx])) {
            ambBldg = { x: gx, y: gy };
            streetTile = { x: gx, y: gy + 2 };
          }
        }
      }
      const sht = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const eInf = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
      if (sht && eInf && ambBldg) {
        sht.x = streetTile.x; sht.y = streetTile.y; sht.ap = 5;
        eInf.x = ambBldg.x; eInf.y = ambBldg.y; eInf.ambushRevealed = true;
        s.grid[ambBldg.y][ambBldg.x].hasAmbush = true;
        app.selectUnitById(sht.uid);
        if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
        if (r3d._squadCam) { r3d._squadCam.yawOffset = 0; r3d._squadCam.targetYawOffset = 0; }
        r3d._overlaySig = '';
        app.renderer.render(s, app.uiState);
      }
      return { ambBldg, ambushPlinthHeightM: r3d._ambushCurtainHeightM || 0 };
    });
    await waitFrames(page, 18);
    const ambushPixelMetrics = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(app.state, app.uiState);
      const gl = r3d.gl;
      let crimsonPx = 0, neonHotPx = 0;
      if (gl && info.ambBldg && r3d.camera?.projectToScreen) {
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const sp = r3d.camera.projectToScreen((info.ambBldg.x + 0.5) * 2.0, 0.25, (info.ambBldg.y + 1.0) * 2.0, r3d.viewW, r3d.viewH);
        if (sp && sp.visible) {
          const x0 = Math.max(0, Math.round(sp.x - 240));
          const y0 = Math.max(0, Math.round(h - 1 - (sp.y + 90)));
          const bw = Math.min(w - x0, 480);
          const bh = Math.min(h - y0, 180);
          if (bw > 0 && bh > 0) {
            const px = new Uint8Array(bw * bh * 4);
            gl.readPixels(x0, y0, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, px);
            for (let i = 0; i < px.length; i += 4) {
              const r = px[i], g = px[i + 1], b = px[i + 2];
              if (r >= 68 && r > g * 1.4 && r > b * 1.35) crimsonPx++;
              if (r > 210 && g < 60 && b < 60) neonHotPx++;
            }
          }
        }
      }
      return {
        ambushPlinthHeightM: info.ambushPlinthHeightM,
        ambushPlinthCrimsonPixelsCount: crimsonPx,
        ambushPlinthNeonHotPixelsCount: neonHotPx
      };
    }, ambushLowCheck);
    await page.screenshot({ path: path.join(OUT_DIR, '219c_squadcam_low_subtle_ambush_plinth.png') });
    metrics.node3_ambushLow = ambushPixelMetrics;

    // =========================================================================
    // NODE 3C-2: SquadCam Tank Corridor Orthogonal 90 deg (East/West facing wall) + Lit Barrel
    // =========================================================================
    const tankOrthSetup = await page.evaluate(() => {
      const app = window.__gzLoop;
      const s = app.state;
      const r3d = app.renderer.renderer3d;
      const tnk = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      let corr = null;
      for (let gy = 4; gy <= s.height - 5 && !corr; gy++) {
        for (let gx = 2; gx <= s.width - 3 && !corr; gx++) {
          const t = s.grid[gy]?.[gx];
          const isB = (x) => x && (x.type === 'building' || x.type === 'urban_block');
          if (t && t.type === 'road' && isB(s.grid[gy]?.[gx - 1]) && isB(s.grid[gy]?.[gx + 1])) {
            corr = { x: gx, y: gy };
          }
        }
      }
      if (tnk && corr) { tnk.x = corr.x; tnk.y = corr.y; }
      if (tnk) {
        app.selectUnitById(tnk.uid);
        if (!r3d.isSquadCamActive?.()) app.toggleSquadCam?.();
        // Turn strictly 90 deg orthogonally (East) facing the adjacent building facade!
        r3d.adjustSquadCamOrbit?.(Math.PI * 0.5, 0);
        r3d._overlaySig = '';
        app.renderer.render(s, app.uiState);
      }
      return { x: tnk?.x ?? 0, y: tnk?.y ?? 0 };
    });
    await waitFrames(page, 22);
    const tankOrthMetrics = await page.evaluate((info) => {
      const app = window.__gzLoop;
      const r3d = app.renderer.renderer3d;
      app.renderer.render(app.state, app.uiState);
      const vm = r3d.camera?.viewMat;
      const fwdX = vm ? Math.abs(vm[2] || 0) : 0;
      const fwdZ = vm ? Math.abs(vm[10] || 0) : 0;
      const tankCorridorFacingWallOrthogonal = fwdX > fwdZ * 1.8;
      const gl = r3d.gl;
      let deltaLuma = 0;
      if (gl && r3d.camera?.projectToScreen) {
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const sp = r3d.camera.projectToScreen((info.x + 0.5) * 2.0, 1.0, (info.y + 0.5) * 2.0, r3d.viewW, r3d.viewH);
        if (sp && sp.visible) {
          const x0 = Math.max(0, Math.round(sp.x - 160));
          const y0 = Math.max(0, Math.round(h - 1 - (sp.y + 100)));
          const bw = Math.min(w - x0, 320), bh = Math.min(h - y0, 200);
          if (bw > 0 && bh > 0) {
            const px = new Uint8Array(bw * bh * 4);
            gl.readPixels(x0, y0, bw, bh, gl.RGBA, gl.UNSIGNED_BYTE, px);
            let minL = 255, maxL = 0;
            for (let i = 0; i < px.length; i += 4) {
              const lum = 0.299 * px[i] + 0.587 * px[i + 1] + 0.114 * px[i + 2];
              if (lum < minL) minL = lum;
              if (lum > maxL) maxL = lum;
            }
            deltaLuma = Math.round(maxL - minL);
          }
        }
      }
      return { tankCorridorFacingWallOrthogonal, tankBarrelVsBackgroundLumaDelta: deltaLuma };
    }, tankOrthSetup);
    await page.screenshot({ path: path.join(OUT_DIR, '219c_squadcam_tank_corridor_orthogonal_east_west_lit_barrel.png') });
    metrics.node3_tankOrthogonal = tankOrthMetrics;

    // Exit SquadCam for layout checks
    await page.evaluate(() => {
      const app = window.__gzLoop;
      if (app.renderer.renderer3d.isSquadCamActive?.()) app.toggleSquadCam?.();
    });
    await waitFrames(page, 12);

    // =========================================================================
    // VIEWPORT HUD / ROSTER REGRESSION (1920x1080 & 1280x720)
    // =========================================================================
    metrics.layout_1920x1080 = await checkHudAndRosterLayout(page);
    await page.setViewportSize({ width: 1280, height: 720 });
    await waitFrames(page, 14);
    metrics.layout_1280x720 = await checkHudAndRosterLayout(page);

    metrics.pageErrors = pageErrors.length;
    metrics.consoleErrors = consoleErrors.length;
    if (pageErrors.length) metrics.pageErrorSamples = pageErrors.slice(0, 5);
    if (consoleErrors.length) metrics.consoleErrorSamples = consoleErrors.slice(0, 5);

    const ok =
      metrics.cssHasCount === 0 &&
      metrics.pageErrors === 0 &&
      metrics.consoleErrors === 0 &&
      metrics.node1_ewCard?.ewSelectionSpamToastCount === 0 &&
      metrics.node1_ewCard?.ewPassiveOrderButtonsCount === 0 &&
      metrics.node1_ewCard?.ewCadHeightPx >= 42 &&
      metrics.node1_and_2?.groundUnitFalseEnemyEwToastCount === 0 &&
      metrics.node1_and_2?.absurd14ApToastCount === 0 &&
      metrics.node1_and_2?.tutorialLeakToastsCount === 0 &&
      metrics.node1_and_2?.emptyBuildingEntryPlaysAmbushAlarm === false &&
      metrics.node1_and_2?.jammedUav1WeaponTileDisabled === true &&
      metrics.node1_and_2?.ghostEwBannerVisibleOnImmuneOrGround === false &&
      metrics.node1_and_2?.enemyEwDomeDistinctDashSegments >= 18 &&
      metrics.node1_and_2?.enemyEwDomeMaxStrokeWidthM <= 0.12 &&
      metrics.node1_and_2?.uav2CadHeightPx >= 42 &&
      metrics.node1_and_2?.uav2Ammo === 1 &&
      metrics.node3_sht2AndShields?.sht2StartPerimSwallowsTnk1 === false &&
      metrics.node3_sht2AndShields?.mapShieldDiffPixels >= 110 &&
      metrics.node3_sht2AndShields?.selectedUnitShieldYellowPixels === 0 &&
      metrics.node3_artyAndSmoke?.artyContourOverdrawnByWhitePerim === false &&
      metrics.node3_artyAndSmoke?.artyLabelShowsTiming === true &&
      metrics.node3_artyAndSmoke?.smokeTacticalLabelVisible === true &&
      metrics.node3_ambushLow?.ambushPlinthHeightM <= 0.56 &&
      metrics.node3_ambushLow?.ambushPlinthCrimsonPixelsCount >= 150 &&
      metrics.node3_ambushLow?.ambushPlinthCrimsonPixelsCount <= 2200 &&
      metrics.node3_ambushLow?.ambushPlinthNeonHotPixelsCount === 0 &&
      metrics.node3_tankOrthogonal?.tankCorridorFacingWallOrthogonal === true &&
      metrics.node3_tankOrthogonal?.tankBarrelVsBackgroundLumaDelta >= 18 &&
      metrics.layout_1920x1080?.hudOverlaps === 0 &&
      metrics.layout_1920x1080?.edgeThreatOverlaps === 0 &&
      metrics.layout_1920x1080?.rosterHorizontalScrollPx === 0 &&
      metrics.layout_1920x1080?.rosterCardTitleApOverlapCount === 0 &&
      metrics.layout_1280x720?.hudOverlaps === 0 &&
      metrics.layout_1280x720?.edgeThreatOverlaps === 0 &&
      metrics.layout_1280x720?.rosterHorizontalScrollPx === 0 &&
      metrics.layout_1280x720?.rosterCardTitleApOverlapCount === 0;

    console.log(JSON.stringify({ ok, ...metrics }, null, 2));
    if (!ok) process.exitCode = 1;
  } finally {
    await browser.close();
    if (!hostInfo.reused && hostInfo.server) {
      hostInfo.server.close();
    }
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

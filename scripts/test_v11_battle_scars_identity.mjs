import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire('C:/Project/seraya-zona/package.json');
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');

const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(distRoot, urlPath === '/' ? 'index.html' : urlPath);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404);
    res.end('404');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await chromium.launch({
  headless: true,
  args: [
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--autoplay-policy=no-user-gesture-required'
  ]
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const pageErrors = [];
const consoleErrors = [];
let cdnHits = 0;

page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('request', (req) => {
  const url = req.url();
  if (!url.startsWith(`http://127.0.0.1:${port}`) && !url.startsWith('data:') && !url.startsWith('blob:')) {
    cdnHits++;
  }
});

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(850);

  // ── CHECK 1: Named Callsigns RU/EN + 0 HUD Overlap on 1280×720, 1440×900, 1920×1080 ──
  await page.evaluate(async () => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    const loop = window.__gzLoop;
    loop.ui.renderTitleScreen();
    loop.setImmersionCamMode(false, { immediate: true });
    document.getElementById('menu-route-bakhmut')?.click();
    await new Promise((r) => setTimeout(r, 320));
    const s = loop.state;
    const ass1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    if (ass1) {
      ass1.x = 6;
      ass1.y = 7;
      s.selectedUnitId = ass1.uid;
      loop.enterSquadCam(ass1.uid, { silent: true });
      loop.ui.updateHud(s, loop.uiState);
    }
    await new Promise((r) => setTimeout(r, 480));
  });

  const callsignCheck = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const assList = s.units
      .filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')
      .sort((a, b) => a.callsignNum - b.callsignNum);
    const ruLabels = [];
    if (loop.ui.lang !== 'ru') loop.toggleLanguage();
    for (const u of assList) {
      s.selectedUnitId = u.uid;
      loop.ui.updateHud(s, loop.uiState);
      ruLabels.push(document.getElementById('insp-squad-callsign')?.textContent?.trim() || '');
    }
    const enLabels = [];
    loop.toggleLanguage(); // -> 'en'
    for (const u of assList) {
      s.selectedUnitId = u.uid;
      loop.ui.updateHud(s, loop.uiState);
      enLabels.push(document.getElementById('insp-squad-callsign')?.textContent?.trim() || '');
    }
    loop.toggleLanguage(); // back to 'ru'
    s.selectedUnitId = assList[0].uid;
    loop.ui.updateHud(s, loop.uiState);
    return { ruLabels, enLabels };
  });

  const resOverlaps = [];
  for (const [w, h] of [[1280, 720], [1440, 900], [1920, 1080]]) {
    await page.setViewportSize({ width: w, height: h });
    await page.waitForTimeout(120);
    const ov = await page.evaluate(({ vw, vh }) => {
      const card = document.getElementById('selected-unit-card') || document.getElementById('unit-inspector');
      const cs = document.getElementById('insp-squad-callsign');
      const dock = document.getElementById('assault-weapon-dock');
      const rCs = cs?.getBoundingClientRect();
      const rCard = card?.getBoundingClientRect();
      const rDock = dock && !dock.classList.contains('hidden') ? dock.getBoundingClientRect() : null;
      const intersects = (a, b) => Boolean(a && b && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top);
      const inBounds = Boolean(rCs && rCs.width > 10 && rCs.height > 8 && rCs.left >= 0 && rCs.right <= vw && rCs.top >= 0 && rCs.bottom <= vh);
      return {
        res: `${vw}x${vh}`,
        inBounds,
        cardDockOverlap: intersects(rCard, rDock),
        csDockOverlap: intersects(rCs, rDock)
      };
    }, { vw: w, vh: h });
    resOverlaps.push(ov);
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(100);

  // ── CHECK 2, 3, 4, 5: Scars ring cap, 4 contextual radio reports, Sector-Clear ritual, resetMatch() ──
  const mainReport = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const raf = () => new Promise((res) => requestAnimationFrame(res));
    const waitMs = (ms) => new Promise((res) => setTimeout(res, ms));

    const countVisibleTopBanners = () => {
      const ids = ['hq-radio-dispatch', 'praise-toast', 'click-feedback-toast'];
      let n = 0;
      for (const id of ids) {
        const el = document.getElementById(id);
        if (!el || el.classList.contains('hidden')) continue;
        const cs = getComputedStyle(el);
        if (cs.display !== 'none' && cs.visibility !== 'hidden' && Number(cs.opacity || 1) > 0.05) n++;
      }
      return n;
    };

    const ass1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass' && u.callsignNum === 1);
    // Clear test street lane (6,7) -> (6,5) with a building tile at (6,5) for garrison clear & facade scar
    ass1.x = 6;
    ass1.y = 7;
    ass1.ap = 20;
    ass1.acted = false;
    ass1.ammo = 20;
    if (s.grid?.[7]?.[6]) s.grid[7][6].type = 'road';
    if (s.grid?.[6]?.[6]) s.grid[6][6].type = 'road';
    if (s.grid?.[5]?.[6]) s.grid[5][6].type = 'building';
    for (let gy = 4; gy <= 8; gy++) {
      for (let gx = 4; gx <= 8; gx++) {
        if (s.fog?.player?.[gy]) s.fog.player[gy][gx] = 0;
      }
    }
    // Remove pre-existing enemies in the local sector, keeping 1 distant fogged enemy at (0,0) so Victory doesn't abort the sector-clear test!
    for (const u of s.units) {
      if (u && u.team === 'enemy') {
        u.alive = false;
        u.hp = 0;
      }
    }
    s.units.push({
      uid: 95099, typeId: 'inf', team: 'enemy', faction: s.aiFaction,
      x: 0, y: 0, hp: 100, maxHp: 100, ap: 4, maxAp: 4, ammo: 8, maxAmmo: 8,
      alive: true, acted: false, spotted: false, concealedFor: { player: true }, embarkedInId: null
    });
    if (s.fog?.player?.[0]) s.fog.player[0][0] = 1;
    s.selectedUnitId = ass1.uid;
    loop.enterSquadCam(ass1.uid, { silent: true });
    await waitMs(480);

    let maxSimultaneousBanners = 0;
    const checkBanners = () => {
      const n = countVisibleTopBanners();
      if (n > maxSimultaneousBanners) maxSimultaneousBanners = n;
    };

    // 2A. Fire MG burst -> brass casings scar at shooter feet
    const eTarget1 = {
      uid: 95001, typeId: 'inf', team: 'enemy', faction: s.aiFaction,
      x: 6, y: 5, hp: 220, maxHp: 220, ap: 4, maxAp: 4, ammo: 8, maxAmmo: 8,
      alive: true, acted: false, spotted: true, embarkedInId: null
    };
    s.units.push(eTarget1);
    loop.setAssaultWeaponMode('mg', { silent: true });
    s.pendingCombat = { attackerId: ass1.uid, targetId: eTarget1.uid, tx: 6, ty: 5 };
    loop.confirmCombat();
    await waitMs(180);
    checkBanners();

    // 2B. Fire RPG at garrisoned enemy (remaining RPG 2 -> 1 => triggers Radio #1: last_rpg + facade scar + crater!)
    ass1.ap = 20; ass1.acted = false;
    eTarget1.hp = 180; eTarget1.alive = true;
    loop.setAssaultWeaponMode('rpg', { silent: true });
    s.pendingCombat = { attackerId: ass1.uid, targetId: eTarget1.uid, tx: 6, ty: 5 };
    loop.confirmCombat();
    await waitMs(280);
    checkBanners();
    const hadLastRpgRadio = (loop._lastRadioEvents || []).some((e) => e.key === 'radio.last_rpg' && e.text.includes('Алмаз-1'));

    // 2C. Fire Grenade to kill enemy in garrison (building tile) => triggers Radio #3: garrison_cleared + Sector Clear!
    // Put a second far enemy first so garrison_cleared fires cleanly on its own before sector_clear test
    const eFar = {
      uid: 95002, typeId: 'inf', team: 'enemy', faction: s.aiFaction,
      x: 6, y: 6, hp: 20, maxHp: 100, ap: 4, maxAp: 4, ammo: 8, maxAmmo: 8,
      alive: true, acted: false, spotted: true, embarkedInId: null
    };
    s.units.push(eFar);
    ass1.ap = 20; ass1.acted = false;
    eTarget1.hp = 12; eTarget1.alive = true;
    loop.setAssaultWeaponMode('grenade', { silent: true });
    s.pendingCombat = { attackerId: ass1.uid, targetId: eTarget1.uid, tx: 6, ty: 5 };
    loop.confirmCombat();
    await waitMs(300);
    checkBanners();
    const hadGarrisonClearedRadio = (loop._lastRadioEvents || []).some((e) => e.key === 'radio.garrison_cleared' && e.text.includes('Алмаз-1'));

    // 2D. Knife vs adjacent fpv_fiber => triggers Radio #2: fiber_cut_cs
    eFar.alive = false; eFar.hp = 0;
    const eFpv = {
      uid: 95003, typeId: 'fpv_fiber', team: 'enemy', faction: s.aiFaction,
      x: 6, y: 6, hp: 35, maxHp: 35, ap: 4, maxAp: 4, ammo: 1, maxAmmo: 1,
      alive: true, acted: false, spotted: true, embarkedInId: null
    };
    // Place one temporary enemy at (6,4) so Knife doesn't consume the turn's sector-clear ritual before our dedicated test
    const eTemp = {
      uid: 95004, typeId: 'inf', team: 'enemy', faction: s.aiFaction,
      x: 6, y: 4, hp: 20, maxHp: 100, ap: 4, maxAp: 4, ammo: 8, maxAmmo: 8,
      alive: true, acted: false, spotted: true, embarkedInId: null
    };
    s.units.push(eFpv, eTemp);
    ass1.ap = 20; ass1.acted = false;
    loop.executeAssaultKnifeCut(ass1.uid);
    await waitMs(120);
    checkBanners();
    const hadKnifeRadio = (loop._lastRadioEvents || []).some((e) => e.key === 'radio.fiber_cut_cs' && e.text.includes('Алмаз-1'));

    // 2E. Overwatch intercept => triggers Radio #4: overwatch_intercept_cs
    ass1.ap = 20; ass1.acted = false;
    loop.activateAssaultOverwatch(ass1.uid);
    const eRunner = {
      uid: 95005, typeId: 'inf', team: 'enemy', faction: s.aiFaction,
      x: 6, y: 6, hp: 140, maxHp: 140, ap: 4, maxAp: 4, ammo: 8, maxAmmo: 8,
      alive: true, acted: false, spotted: true, embarkedInId: null
    };
    s.units.push(eRunner);
    loop._checkStreetOverwatchIntercept(s, eRunner);
    await waitMs(140);
    checkBanners();
    const hadOverwatchRadio = (loop._lastRadioEvents || []).some((e) => e.key === 'radio.overwatch_intercept_cs' && e.text.includes('Алмаз-1'));

    // 2F. Check Battle Scars spawned & test strict <= 48 ring buffer cap + raycast pick purity
    const scarsAfterCombat = r3d.getBattleScarsStats();
    // Stress-overflow all 3 scar pools to verify strict <= 48 ring cap!
    for (let k = 0; k < 30; k++) {
      r3d.vfx.addGroundScorch(10 + (k % 5) * 1.4, 0, 10 + Math.floor(k / 5) * 1.4, 1.25, { crater: true, heavy: true });
      r3d.recordFacadeBlastScar(s, 6, 5, 6, 7, 1.1);
      r3d.recordFiringPositionCasings(s, 6, 7, 6, 5);
    }
    const scarsAfterStress = r3d.getBattleScarsStats();
    const smokeAfterStress = r3d.vfx?.getDenseCombatStats?.()?.smokeCount ?? 0;

    // Pick purity on tile (6,7) where brass casings live
    const pickMisses = [];
    for (const [gx, gy] of [[6, 7], [6, 6], [6, 5]]) {
      const pt = r3d.projectTileToScreen(s, gx, gy, 0.0);
      if (pt && pt.visible && pt.x > 60 && pt.x < (r3d.viewW || 1280) - 60 && pt.y > 60 && pt.y < (r3d.viewH || 720) - 80) {
        const got = r.screenToMapTile(s, pt.x, pt.y);
        if (!got || got.x !== gx || got.y !== gy) {
          pickMisses.push({ expected: [gx, gy], got });
        }
      }
    }

    // 3. Dedicated Micro-Ritual «Сектор чист» test (0 anchor drift + +14% fog boost + radio + dry chirp!)
    eTemp.alive = false; eTemp.hp = 0;
    eRunner.hp = 10; eRunner.alive = true;
    ass1.ap = 20; ass1.acted = false;
    loop._lastSectorClearTurn = -1;
    const baseAnchor = r3d._squadCam?.anchor ? [...r3d._squadCam.anchor] : [0, 0, 0];
    const snd = (await import('./src/view/sound.js')).soundEngine;
    snd.setMuted(false);
    const chirpBefore = snd._sectorClearAudioCount || 0;
    loop.setAssaultWeaponMode('mg', { silent: true });
    s.pendingCombat = { attackerId: ass1.uid, targetId: eRunner.uid, tx: 6, ty: 6 };
    loop.confirmCombat();
    let maxAnchorDriftDuringClear = 0;
    let peakBoostObserved = 0;
    for (let f = 0; f < 36; f++) {
      await waitMs(25);
      await raf();
      const aNow = r3d._squadCam?.anchor;
      if (aNow) {
        const d = Math.hypot(aNow[0] - baseAnchor[0], aNow[1] - baseAnchor[1], aNow[2] - baseAnchor[2]);
        if (d > maxAnchorDriftDuringClear) maxAnchorDriftDuringClear = d;
      }
      const st = r3d.getSectorClearStats();
      if (st.lastPeakBoostPct > peakBoostObserved) peakBoostObserved = st.lastPeakBoostPct;
    }
    checkBanners();
    const chirpAfter = snd._sectorClearAudioCount || 0;
    const hadSectorClearRadio = (loop._lastRadioEvents || []).some((e) => e.key === 'radio.sector_clear' && e.text.includes('Алмаз-1'));
    await waitMs(480);
    await raf();
    const sectorClearSettled = r3d.getSectorClearStats();

    // 4. Clean resetMatch() verification
    loop.resetMatch();
    await waitMs(300);
    for (let f = 0; f < 4; f++) await raf();
    const scarsAfterReset = r3d.getBattleScarsStats();
    const sectorClearAfterReset = r3d.getSectorClearStats();
    const chirpAfterReset = snd._sectorClearAudioCount || 0;
    const resetCallsigns = (loop.state.units || [])
      .filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')
      .sort((a, b) => a.callsignNum - b.callsignNum)
      .map((u) => `${u.callsignKey}:${u.callsignNum}`);
    const idleArrows = r3d._orderRings?.filter?.((x) => x && x.kind === 'arrow')?.length || 0;
    const vboSubDataReady = Boolean(r3d.vfx?.getPerfStats?.()?.vboSubDataReady ?? true);

    return {
      scarsAfterCombat,
      scarsAfterStress,
      smokeAfterStress,
      pickMisses,
      radioChecks: {
        hadLastRpgRadio,
        hadKnifeRadio,
        hadGarrisonClearedRadio,
        hadOverwatchRadio,
        hadSectorClearRadio,
        maxSimultaneousBanners
      },
      sectorClear: {
        triggeredCount: sectorClearSettled.count,
        peakBoostObserved: Number(peakBoostObserved.toFixed(1)),
        settledInactive: !sectorClearSettled.active,
        chirpPlayed: chirpAfter > chirpBefore,
        maxAnchorDrift: Number(maxAnchorDriftDuringClear.toFixed(6))
      },
      afterReset: {
        totalScars: scarsAfterReset.totalScars,
        groundScorches: scarsAfterReset.groundScorches,
        facadeScars: scarsAfterReset.facadeScars,
        casingScars: scarsAfterReset.casingScars,
        sectorClearActive: sectorClearAfterReset.active,
        sectorClearCount: sectorClearAfterReset.count,
        chirpAfterReset,
        resetCallsigns
      },
      idleArrows,
      vboSubDataReady
    };
  });

  const failures = [];
  const check = (cond, msg) => { if (!cond) failures.push(msg); };

  check(JSON.stringify(callsignCheck.ruLabels) === JSON.stringify(['«Алмаз-1»', '«Алмаз-2»', '«Алмаз-3»', '«Алмаз-4»']), `RU callsigns mismatch: ${JSON.stringify(callsignCheck.ruLabels)}`);
  check(JSON.stringify(callsignCheck.enLabels) === JSON.stringify(['"Diamond-1"', '"Diamond-2"', '"Diamond-3"', '"Diamond-4"']), `EN callsigns mismatch: ${JSON.stringify(callsignCheck.enLabels)}`);
  for (const ov of resOverlaps) {
    check(ov.inBounds && !ov.cardDockOverlap && !ov.csDockOverlap, `HUD overlap at ${ov.res}: ${JSON.stringify(ov)}`);
  }
  check(mainReport.scarsAfterCombat.groundScorches >= 1 && mainReport.scarsAfterCombat.facadeScars >= 1 && mainReport.scarsAfterCombat.casingScars >= 1, `missing combat scars: ${JSON.stringify(mainReport.scarsAfterCombat)}`);
  check(mainReport.scarsAfterCombat.freshEmberCraters >= 1, `no fresh ember craters`);
  check(mainReport.scarsAfterStress.totalScars <= 48 && mainReport.scarsAfterStress.groundScorches <= 24 && mainReport.scarsAfterStress.facadeScars <= 12 && mainReport.scarsAfterStress.casingScars <= 12, `scar ring cap exceeded: ${JSON.stringify(mainReport.scarsAfterStress)}`);
  check(mainReport.smokeAfterStress <= 96, `smoke exceeded 96: ${mainReport.smokeAfterStress}`);
  check(mainReport.pickMisses.length === 0, `pickMisses: ${JSON.stringify(mainReport.pickMisses)}`);
  check(mainReport.radioChecks.hadLastRpgRadio, 'missing radio.last_rpg');
  check(mainReport.radioChecks.hadKnifeRadio, 'missing radio.fiber_cut_cs');
  check(mainReport.radioChecks.hadGarrisonClearedRadio, 'missing radio.garrison_cleared');
  check(mainReport.radioChecks.hadOverwatchRadio, 'missing radio.overwatch_intercept_cs');
  check(mainReport.radioChecks.hadSectorClearRadio, 'missing radio.sector_clear');
  check(mainReport.radioChecks.maxSimultaneousBanners <= 1, `maxSimultaneousBanners=${mainReport.radioChecks.maxSimultaneousBanners} > 1`);
  check(mainReport.sectorClear.triggeredCount >= 1 && mainReport.sectorClear.peakBoostObserved >= 10 && mainReport.sectorClear.settledInactive && mainReport.sectorClear.chirpPlayed && mainReport.sectorClear.maxAnchorDrift <= 0.002, `sectorClear check failed: ${JSON.stringify(mainReport.sectorClear)}`);
  check(mainReport.afterReset.totalScars === 0 && !mainReport.afterReset.sectorClearActive && mainReport.afterReset.sectorClearCount === 0 && mainReport.afterReset.chirpAfterReset === 0 && mainReport.afterReset.resetCallsigns.length === 4, `resetMatch cleanup failed: ${JSON.stringify(mainReport.afterReset)}`);
  check(cdnHits === 0, `cdnHits=${cdnHits}`);
  check(mainReport.idleArrows === 0, `idleArrows=${mainReport.idleArrows}`);
  check(mainReport.vboSubDataReady === true, 'vboSubDataReady !== true');
  check(pageErrors.length === 0, `pageErrors: ${pageErrors.join(' | ')}`);
  check(consoleErrors.length === 0, `consoleErrors: ${consoleErrors.join(' | ')}`);

  console.log(JSON.stringify({
    ok: failures.length === 0,
    cdnHits,
    pageErrorsCount: pageErrors.length,
    consoleErrorsCount: consoleErrors.length,
    callsignCheck,
    resOverlaps,
    ...mainReport,
    failures
  }, null, 2));

  if (failures.length > 0) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.close();
}

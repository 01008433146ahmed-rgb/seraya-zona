import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const shotDir = process.env.SHOT_DIR || '';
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
const baseUrl = `http://127.0.0.1:${port}/`;

const browser = await chromium.launch({
  headless: true,
  args: [
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--autoplay-policy=no-user-gesture-required'
  ]
});

const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
const pageErrors = [];
const consoleErrors = [];
let cdnHits = 0;

page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('request', (req) => {
  const u = req.url();
  if (!u.startsWith('http://127.0.0.1') && !u.startsWith('data:') && !u.startsWith('blob:')) {
    cdnHits++;
  }
});

async function saveShot(name) {
  if (!shotDir) return;
  fs.mkdirSync(shotDir, { recursive: true });
  await page.screenshot({ path: path.join(shotDir, `${name}.png`), type: 'png' });
}

async function auditLayoutAndI18n(vpLabel, expectedLang) {
  return page.evaluate(({ vpLabel, expectedLang }) => {
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const legacyIds = [
      'cmd-bar', 'hq-strip', 'sidebar', 'map-corner-cam',
      'squad-corner-tl', 'squad-corner-bl', 'squad-ally-list',
      'assault-weapon-dock', 'center-ability-bar', 'victory-progress-pill',
      'hud-secobj-strip', 'hint-bar'
    ];
    const visibleLegacy = [];
    for (const id of legacyIds) {
      const el = document.getElementById(id);
      if (!el) continue;
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      if (cs.display !== 'none' && cs.visibility !== 'hidden' && r.width > 0 && r.height > 0) {
        visibleLegacy.push(id);
      }
    }

    const zoneIds = ['hud6a-tc', 'hud6a-tr', 'hud6a-bl', 'hud6a-bc', 'hud6a-br'];
    const rects = {};
    const overflows = [];
    const overlaps = [];

    for (const id of zoneIds) {
      const el = document.getElementById(id);
      if (!el) {
        overflows.push(`missing:${id}`);
        continue;
      }
      const r = el.getBoundingClientRect();
      rects[id] = { x: +r.x.toFixed(1), y: +r.y.toFixed(1), w: +r.width.toFixed(1), h: +r.height.toFixed(1), right: +r.right.toFixed(1), bottom: +r.bottom.toFixed(1) };
      if (r.width <= 0 || r.height <= 0) overflows.push(`zero:${id}`);
      if (r.left < -0.5 || r.top < -0.5 || r.right > vw + 0.5 || r.bottom > vh + 0.5) {
        overflows.push(`outOfViewport:${id}(${r.left.toFixed(1)},${r.top.toFixed(1)},${r.right.toFixed(1)},${r.bottom.toFixed(1)} vs ${vw}x${vh})`);
      }
    }

    // Check pairwise overlap between the 5 main zones
    for (let i = 0; i < zoneIds.length; i++) {
      for (let j = i + 1; j < zoneIds.length; j++) {
        const a = rects[zoneIds[i]];
        const b = rects[zoneIds[j]];
        if (!a || !b) continue;
        const ox = Math.min(a.right, b.right) - Math.max(a.x, b.x);
        const oy = Math.min(a.bottom, b.bottom) - Math.max(a.y, b.y);
        if (ox > 0.5 && oy > 0.5) {
          overlaps.push(`${zoneIds[i]}<->${zoneIds[j]}(${ox.toFixed(1)}x${oy.toFixed(1)})`);
        }
      }
    }

    // Check pairwise overlap & text clipping on every interactive HUD button
    const hudBtns = Array.from(document.querySelectorAll('#hud-6a button'));
    const btnRects = hudBtns.map((b) => ({ id: b.id, el: b, r: b.getBoundingClientRect() }));
    const clippedTexts = [];
    const rawI18nKeys = [];
    const rawKeyRe = /\b[a-z][a-z0-9_]*\.[a-z0-9_]+\b/i;

    for (let i = 0; i < btnRects.length; i++) {
      const a = btnRects[i];
      if (a.r.left < -0.5 || a.r.top < -0.5 || a.r.right > vw + 0.5 || a.r.bottom > vh + 0.5) {
        overflows.push(`btnOut:${a.id}`);
      }
      for (let j = i + 1; j < btnRects.length; j++) {
        const b = btnRects[j];
        const ox = Math.min(a.r.right, b.r.right) - Math.max(a.r.x, b.r.x);
        const oy = Math.min(a.r.bottom, b.r.bottom) - Math.max(a.r.y, b.r.y);
        if (ox > 0.5 && oy > 0.5) {
          overlaps.push(`btn:${a.id}<->${b.id}`);
        }
      }
      const txt = (a.el.textContent || '').trim();
      const tip = (a.el.getAttribute('title') || '').trim();
      if (rawKeyRe.test(txt)) rawI18nKeys.push(`${a.id}:text=${txt}`);
      if (rawKeyRe.test(tip)) rawI18nKeys.push(`${a.id}:title=${tip}`);
      const spans = a.el.querySelectorAll('span');
      for (const sp of spans) {
        if (sp.scrollWidth > sp.clientWidth + 2) {
          clippedTexts.push(`${a.id}:${sp.className}("${sp.textContent}" ${sp.scrollWidth}>${sp.clientWidth})`);
        }
      }
    }

    // Check unified top-center format (and no duplicate top-left counter), frameless F/Tab placement left of Rifle on same bottom line, and 4 squad + 3 weapon counts
    const noDuplicateTl = !document.getElementById('hud6a-tl');
    const tcEl = document.getElementById('hud6a-tc');
    const tlText = (tcEl?.textContent || '').replace(/\s+/g, ' ').trim();
    if (rawKeyRe.test(tlText)) rawI18nKeys.push(`hud6a-tc:${tlText}`);
    const tlFormatOk = noDuplicateTl && (expectedLang === 'en'
      ? /^\d+\s*\|\s*\d{2}\s+TURN\s*\|\s*\d+$/.test(tlText)
      : /^\d+\s*\|\s*\d{2}\s+ХОД\s*\|\s*\d+$/.test(tlText));

    const squadCards = Array.from(document.querySelectorAll('#hud6a-bl .hud6a-squad-card'));
    const weaponCards = Array.from(document.querySelectorAll('#hud6a-weapons .hud6a-wcard'));
    const topRightBtns = Array.from(document.querySelectorAll('#hud6a-tr .hud6a-ico-btn'));

    const fBtn = document.getElementById('hud6a-tact-defend');
    const nextBtn = document.getElementById('hud6a-next-squad');
    const sandbagRemoved = !document.getElementById('hud6a-tact-sandbag');
    const w1Btn = document.getElementById('hud6a-w-mg');
    const fCs = fBtn ? getComputedStyle(fBtn) : null;
    const nextCs = nextBtn ? getComputedStyle(nextBtn) : null;
    const fR = fBtn?.getBoundingClientRect();
    const nextR = nextBtn?.getBoundingClientRect();
    const w1R = w1Btn?.getBoundingClientRect();

    const tacticsFrameless = Boolean(
      fCs && nextCs && sandbagRemoved &&
      fCs.borderTopStyle === 'none' && fCs.backgroundColor === 'rgba(0, 0, 0, 0)' &&
      nextCs.borderTopStyle === 'none' && nextCs.backgroundColor === 'rgba(0, 0, 0, 0)'
    );
    const tacticsLeftOfWeapon1SameLine = Boolean(
      fR && nextR && w1R &&
      fR.right < nextR.left &&
      nextR.right < w1R.left &&
      Math.abs(fR.bottom - nextR.bottom) <= 2 &&
      nextR.bottom <= w1R.bottom + 2 &&
      nextR.top >= w1R.top - 4
    );

    const endBtn = document.getElementById('hud6a-end-turn');
    const endCs = endBtn ? getComputedStyle(endBtn) : null;
    const endHas1pxWhiteBorder = Boolean(endCs && endCs.borderTopWidth === '1px');

    return {
      vpLabel,
      expectedLang,
      viewport: [vw, vh],
      visibleLegacy,
      rects,
      overflows,
      overlaps,
      clippedTexts,
      rawI18nKeys,
      tlText,
      tlFormatOk,
      squadCardCount: squadCards.length,
      weaponCardCount: weaponCards.length,
      topRightBtnCount: topRightBtns.length,
      tacticsFrameless,
      tacticsLeftOfWeapon1SameLine,
      endHas1pxWhiteBorder
    };
  }, { vpLabel, expectedLang });
}

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(700);

  // Start Bakhmut urban polygon in RU
  await page.evaluate(() => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    const loop = window.__gzLoop;
    loop.startMatch({
      scenarioId: 'bakhmut_polygon',
      operationDifficulty: 'advantage',
      combatDifficulty: 'standard',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    document.getElementById('ops-brief-modal')?.classList.add('hidden');
    const s = loop.state;
    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    if (ass) {
      s.selectedUnitId = ass.uid;
      loop.renderer.renderer3d.enterSquadCam(s, ass, { instant: true });
      loop._recomputeHighlights();
    }
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForTimeout(450);

  // 1. Audit 1920x1080 RU + capture screenshot
  const audit1920Ru = await auditLayoutAndI18n('1920x1080', 'ru');
  await saveShot('hud6a_1920_ru');

  // 2. Test full interactive clickability + 0 AP squad clickability + Q/B keys + weapon slots 1..3 + End Turn!
  const interactionReport = {};

  // 2a. Set Squad #2 to 0 AP and verify ALL 3 squad cards are still clickable and switch selectedUnitId!
  const squadUids = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const cards = Array.from(document.querySelectorAll('#hud6a-bl .hud6a-squad-card'));
    const uids = cards.map((c) => Number(c.dataset.uid));
    const u2 = loop.state.units.find((u) => u.uid === uids[1]);
    if (u2) u2.ap = 0; // Force 0 AP on Squad #2!
    loop.ui.updateHud(loop.state, loop.uiState);
    return uids;
  });
  await page.waitForTimeout(120);
  await page.click('#hud6a-squad-2');
  await page.waitForTimeout(150);
  const selAfterZeroApClick = await page.evaluate(() => window.__gzLoop.state.selectedUnitId);
  await page.click('#hud6a-squad-3');
  await page.waitForTimeout(150);
  const selAfterSq3Click = await page.evaluate(() => window.__gzLoop.state.selectedUnitId);
  await page.click('#hud6a-squad-1');
  await page.waitForTimeout(150);
  const selAfterSq1Click = await page.evaluate(() => window.__gzLoop.state.selectedUnitId);
  // Restore Squad #2 AP
  await page.evaluate((uid2) => {
    const u2 = window.__gzLoop.state.units.find((u) => u.uid === uid2);
    if (u2) u2.ap = u2.maxAp || 5;
    window.__gzLoop.ui.updateHud(window.__gzLoop.state, window.__gzLoop.uiState);
  }, squadUids[1]);

  interactionReport.squadClicks = {
    uids: squadUids,
    zeroApSquad2Selected: selAfterZeroApClick === squadUids[1],
    squad3Selected: selAfterSq3Click === squadUids[2],
    squad1Selected: selAfterSq1Click === squadUids[0]
  };

  // 2b. Click Weapon Slots 2 (Grenade), 3 (RPG), 1 (Rifle)
  await page.click('#hud6a-w-grenade');
  await page.waitForTimeout(100);
  const wMode2 = await page.evaluate(() => ({
    mode: window.__gzLoop.uiState.assaultWeaponMode,
    activeCls: document.getElementById('hud6a-w-grenade')?.classList.contains('is-active')
  }));
  await page.click('#hud6a-w-rpg');
  await page.waitForTimeout(100);
  const wMode3 = await page.evaluate(() => ({
    mode: window.__gzLoop.uiState.assaultWeaponMode,
    activeCls: document.getElementById('hud6a-w-rpg')?.classList.contains('is-active')
  }));
  await page.click('#hud6a-w-mg');
  await page.waitForTimeout(100);
  const wMode1 = await page.evaluate(() => ({
    mode: window.__gzLoop.uiState.assaultWeaponMode,
    activeCls: document.getElementById('hud6a-w-mg')?.classList.contains('is-active')
  }));
  interactionReport.weapons = {
    slot2Ok: wMode2.mode === 'grenade' && wMode2.activeCls,
    slot3Ok: wMode3.mode === 'rpg' && wMode3.activeCls,
    slot1Ok: wMode1.mode === 'mg' && wMode1.activeCls
  };

  // 2c. Test F Defend by CLICK (ON -> OFF) and by KEYBOARD KeyF (ON -> OFF) on Squad #1 in SquadCam (and verify KeyQ does NOT defend)
  await page.evaluate((uid1) => {
    const loop = window.__gzLoop;
    const u1 = loop.state.units.find((u) => u.uid === uid1);
    if (u1) {
      loop.state.selectedUnitId = uid1;
      loop.renderer.renderer3d.enterSquadCam(loop.state, u1, { instant: true });
      loop.uiState.squadCamActive = true;
      loop.uiState.squadCamUnitId = uid1;
      loop.ui.updateHud(loop.state, loop.uiState);
    }
  }, squadUids[0]);
  await page.waitForTimeout(150);

  await page.keyboard.press('KeyQ');
  await page.waitForTimeout(120);
  const qDoesNotDefend = await page.evaluate((uid1) => {
    const u1 = window.__gzLoop.state.units.find((u) => u.uid === uid1);
    return Boolean(!u1?.entrenched);
  }, squadUids[0]);

  await page.click('#hud6a-tact-defend');
  await page.waitForTimeout(150);
  const defAfterClickOn = await page.evaluate((uid1) => {
    const u1 = window.__gzLoop.state.units.find((u) => u.uid === uid1);
    return Boolean(u1?.entrenched && document.getElementById('hud6a-tact-defend')?.classList.contains('is-active'));
  }, squadUids[0]);
  await page.click('#hud6a-tact-defend');
  await page.waitForTimeout(150);
  const defAfterClickOff = await page.evaluate((uid1) => {
    const u1 = window.__gzLoop.state.units.find((u) => u.uid === uid1);
    return Boolean(!u1?.entrenched && !document.getElementById('hud6a-tact-defend')?.classList.contains('is-active'));
  }, squadUids[0]);
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(150);
  const defAfterKeyOn = await page.evaluate((uid1) => {
    const u1 = window.__gzLoop.state.units.find((u) => u.uid === uid1);
    return Boolean(u1?.entrenched && document.getElementById('hud6a-tact-defend')?.classList.contains('is-active'));
  }, squadUids[0]);
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(150);
  const defAfterKeyOff = await page.evaluate((uid1) => {
    const u1 = window.__gzLoop.state.units.find((u) => u.uid === uid1);
    return Boolean(!u1?.entrenched && !document.getElementById('hud6a-tact-defend')?.classList.contains('is-active'));
  }, squadUids[0]);

  interactionReport.defendF = {
    qDoesNotDefend,
    clickOn: defAfterClickOn === true,
    clickOff: defAfterClickOff === true,
    keyFOn: defAfterKeyOn === true,
    keyFOff: defAfterKeyOff === true
  };

  // 2d. Test Next Squad button & Tab key cycling across all 4 squads (and verify Sandbag/Flare are absent)
  await page.click('#hud6a-squad-1');
  await page.waitForTimeout(120);
  await page.click('#hud6a-next-squad');
  await page.waitForTimeout(150);
  const selAfterNextBtn = await page.evaluate(() => window.__gzLoop.state.selectedUnitId);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(150);
  const selAfterTab = await page.evaluate(() => window.__gzLoop.state.selectedUnitId);
  await page.click('#hud6a-squad-4');
  await page.waitForTimeout(150);
  const selAfterSq4 = await page.evaluate(() => window.__gzLoop.state.selectedUnitId);
  const removedOldControls = await page.evaluate(() => ({
    noSandbagBtn: !document.getElementById('hud6a-tact-sandbag'),
    noFlareBtn: !document.getElementById('btn-dock-flare')
  }));

  interactionReport.nextSquadAndCleanup = {
    nextBtnSelectedSq2: selAfterNextBtn === squadUids[1],
    tabSelectedSq3: selAfterTab === squadUids[2],
    squad4Selected: selAfterSq4 === squadUids[3],
    noSandbagBtn: removedOldControls.noSandbagBtn,
    noFlareBtn: removedOldControls.noFlareBtn
  };

  // 2e. Test Top-Right 3 buttons: Sound mute toggle, Camera toggle, Menu modal + RU->EN switch!
  await page.click('#hud6a-btn-sound');
  await page.waitForTimeout(100);
  const soundMutedOn = await page.evaluate(() => document.getElementById('hud6a-btn-sound')?.classList.contains('is-muted'));
  await page.click('#hud6a-btn-sound');
  await page.waitForTimeout(100);
  const soundMutedOff = await page.evaluate(() => document.getElementById('hud6a-btn-sound')?.classList.contains('is-muted'));

  await page.click('#hud6a-btn-cam');
  await page.waitForTimeout(180);
  const camAfterToggle1 = await page.evaluate(() => Boolean(window.__gzLoop.uiState.squadCamActive));
  await page.click('#hud6a-btn-cam');
  await page.waitForTimeout(180);
  const camAfterToggle2 = await page.evaluate(() => Boolean(window.__gzLoop.uiState.squadCamActive));

  // Open Menu -> switch language RU -> EN via settings modal -> close modal
  await page.click('#hud6a-btn-menu');
  await page.waitForTimeout(120);
  const menuModalOpen = await page.evaluate(() => !document.getElementById('settings-modal')?.classList.contains('hidden'));
  await page.click('#set-lang-btn');
  await page.waitForTimeout(120);
  await page.click('#set-close-btn');
  await page.waitForTimeout(200);

  interactionReport.topRight = {
    soundToggleOk: soundMutedOn === true && soundMutedOff === false,
    cameraToggleOk: camAfterToggle1 !== camAfterToggle2,
    menuModalOpen
  };

  // 3. Audit 1920x1080 EN + capture screenshot
  const audit1920En = await auditLayoutAndI18n('1920x1080', 'en');
  await saveShot('hud6a_1920_en');

  // 4. Resize to 1280x720 -> Audit EN + capture screenshot
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.waitForTimeout(300);
  const audit1280En = await auditLayoutAndI18n('1280x720', 'en');
  await saveShot('hud6a_1280_en');

  // 5. Switch back to RU -> Audit 1280x720 RU + capture screenshot
  await page.click('#hud6a-btn-menu');
  await page.waitForTimeout(100);
  await page.click('#set-lang-btn');
  await page.waitForTimeout(100);
  await page.click('#set-close-btn');
  await page.waitForTimeout(250);
  const audit1280Ru = await auditLayoutAndI18n('1280x720', 'ru');
  await saveShot('hud6a_1280_ru');

  // 6. Test END TURN button click -> verify turn advances from 1 -> 2 cleanly!
  const turnBeforeEnd = await page.evaluate(() => window.__gzLoop.state.turn);
  await page.click('#hud6a-end-turn');
  await page.waitForFunction((prevT) => {
    const loop = window.__gzLoop;
    return loop && loop.state && loop.state.turn > prevT && loop.state.activeTeam === 'player' && !loop.aiRunning;
  }, turnBeforeEnd, { timeout: 20000 });
  await page.waitForTimeout(250);
  const turnAfterEnd = await page.evaluate(() => ({
    turn: window.__gzLoop.state.turn,
    tlText: (document.getElementById('hud6a-turn-txt')?.textContent || '').replace(/\s+/g, ' ').trim()
  }));

  const expectedNextPrefix = `${String(turnBeforeEnd + 1).padStart(2, '0')} ХОД`;
  interactionReport.endTurn = {
    before: turnBeforeEnd,
    after: turnAfterEnd.turn,
    tlTextAfter: turnAfterEnd.tlText,
    advancedOk: turnAfterEnd.turn === turnBeforeEnd + 1 && turnAfterEnd.tlText.startsWith(expectedNextPrefix)
  };

  const allAudits = [audit1920Ru, audit1920En, audit1280En, audit1280Ru];
  const layoutClean = (a) => (
    a.visibleLegacy.length === 0 &&
    a.overflows.length === 0 &&
    a.overlaps.length === 0 &&
    a.clippedTexts.length === 0 &&
    a.rawI18nKeys.length === 0 &&
    a.tlFormatOk === true &&
    a.squadCardCount === 4 &&
    a.weaponCardCount === 3 &&
    a.topRightBtnCount === 4 &&
    a.tacticsFrameless === true &&
    a.tacticsLeftOfWeapon1SameLine === true &&
    a.endHas1pxWhiteBorder === true
  );

  const checks = {
    layout1920RuClean: layoutClean(audit1920Ru),
    layout1920EnClean: layoutClean(audit1920En),
    layout1280RuClean: layoutClean(audit1280Ru),
    layout1280EnClean: layoutClean(audit1280En),
    all4SquadsClickableInclZeroAp:
      interactionReport.squadClicks.zeroApSquad2Selected &&
      interactionReport.squadClicks.squad3Selected &&
      interactionReport.squadClicks.squad1Selected &&
      interactionReport.nextSquadAndCleanup.squad4Selected,
    all3WeaponsClickable:
      interactionReport.weapons.slot1Ok &&
      interactionReport.weapons.slot2Ok &&
      interactionReport.weapons.slot3Ok,
    defendFClickAndKeyOk:
      interactionReport.defendF.qDoesNotDefend &&
      interactionReport.defendF.clickOn &&
      interactionReport.defendF.clickOff &&
      interactionReport.defendF.keyFOn &&
      interactionReport.defendF.keyFOff,
    nextSquadAndCleanupOk:
      interactionReport.nextSquadAndCleanup.nextBtnSelectedSq2 &&
      interactionReport.nextSquadAndCleanup.tabSelectedSq3 &&
      interactionReport.nextSquadAndCleanup.noSandbagBtn &&
      interactionReport.nextSquadAndCleanup.noFlareBtn,
    topRightControlsOk:
      interactionReport.topRight.soundToggleOk &&
      interactionReport.topRight.cameraToggleOk &&
      interactionReport.topRight.menuModalOpen,
    endTurnAdvancesToTurn02: interactionReport.endTurn.advancedOk,
    cdnHitsZero: cdnHits === 0,
    zeroErrors: pageErrors.length === 0 && consoleErrors.length === 0
  };

  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  console.log(JSON.stringify({
    audits: allAudits,
    interactionReport,
    cdnHits,
    checks,
    failed,
    pageErrors,
    consoleErrors
  }, null, 2));

  if (failed.length > 0) {
    console.error(`[FAIL] HUD 6A failed checks: ${failed.join(', ')}`);
    process.exitCode = 1;
  } else {
    console.log('[PASS] 6A-Final Minimalist Combat HUD verified across 1920x1080 & 1280x720 (RU/EN)!');
  }
} finally {
  await browser.close();
  server.close();
}

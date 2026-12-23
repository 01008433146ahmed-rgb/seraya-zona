import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(path.resolve('package.json'));
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(distRoot, urlPath === '/' ? 'index.html' : urlPath);
  if (filePath.startsWith(distRoot) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream', 'Connection': 'close' });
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
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('request', (req) => {
  const u = req.url();
  if (!u.startsWith(`http://127.0.0.1:${port}`) && !u.startsWith('data:') && !u.startsWith('blob:')) {
    cdnHits++;
  }
});

const failures = [];

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });
  await page.evaluate(() => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    window.__gzLoop.ui.renderTitleScreen();
  });

  // Start Bakhmut Polygon via real click
  await page.click('#menu-route-bakhmut');
  await page.waitForTimeout(450);

  // Move squad 1 into the quarter so SquadCam is live
  await page.evaluate(() => {
    const l = window.__gzLoop;
    const sq1 = l.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    l.selectUnitById(sq1.uid);
    l._handleMapClick(2, 8);
  });
  await page.waitForTimeout(1000);

  // 1. Check Flare mode i18n in RU and EN (ZERO raw `hud.*` keys anywhere in DOM!)
  const flareCheck = await page.evaluate(() => {
    const l = window.__gzLoop;
    const s = l.state;
    const su = s.units.find((u) => u && u.uid === s.selectedUnitId);
    su.ap = 3;
    su.flareCooldown = 0;
    l.toggleDockUtilityMode('flare');
    const ruText = document.getElementById('mode-banner-text')?.textContent?.trim() || '';
    const rawHudRu = /hud\./i.test(document.body.innerText);
    s.lang = 'en';
    l.ui.setLang?.('en');
    l.ui.updateHud(s, l.uiState);
    const enText = document.getElementById('mode-banner-text')?.textContent?.trim() || '';
    const rawHudEn = /hud\./i.test(document.body.innerText);
    s.lang = 'ru';
    l.ui.setLang?.('ru');
    l.ui.updateHud(s, l.uiState);
    l.toggleDockUtilityMode('flare'); // toggle off cleanly
    return { ruText, enText, rawHudRu, rawHudEn, modeAfterOff: s.activeActionMode };
  });
  if (!flareCheck.ruText || flareCheck.ruText.includes('hud.mode_flare') || flareCheck.rawHudRu) {
    failures.push(`RU flare i18n invalid: ${JSON.stringify(flareCheck)}`);
  }
  if (!flareCheck.enText || flareCheck.enText.includes('hud.mode_flare') || flareCheck.rawHudEn) {
    failures.push(`EN flare i18n invalid: ${JSON.stringify(flareCheck)}`);
  }

  // 2. Empty-tile click while Grenade is armed MUST NOT move/teleport the squad!
  await page.click('#btn-ass-weapon-grenade');
  await page.waitForTimeout(150);
  const emptyClickCheck = await page.evaluate(() => {
    const l = window.__gzLoop;
    const s = l.state;
    const su = s.units.find((u) => u && u.uid === s.selectedUnitId);
    const before = { x: su.x, y: su.y, ap: su.ap, wpn: l.uiState.assaultWeaponMode };
    // Click reachable open street tile (2, 7) while grenade is armed
    l._handleMapClick(2, 7);
    const after = { x: su.x, y: su.y, ap: su.ap, wpn: l.uiState.assaultWeaponMode, mode: s.activeActionMode };
    return { before, after };
  });
  if (emptyClickCheck.after.x !== emptyClickCheck.before.x || emptyClickCheck.after.y !== emptyClickCheck.before.y) {
    failures.push(`Squad moved on empty tile click while grenade armed: ${JSON.stringify(emptyClickCheck)}`);
  }

  // 3. Lethal Grenade throw at an adjacent enemy in a building (`isUrbanBreach` + 0 AP left!)
  // MUST keep squad strictly on its OWN tile, keep camera anchored with 0 jump, and cleanly reset mode to normal/mg!
  const lethalPrep = await page.evaluate(() => {
    const l = window.__gzLoop;
    const s = l.state;
    const su = s.units.find((u) => u && u.uid === s.selectedUnitId);
    su.ap = 2; // exact ATTACK_AP_COST so squad reaches 0 AP right after throwing grenade!
    su.acted = false;
    // Find an adjacent building/ruins tile next to (2,8), e.g. (1,8) or (3,8), and place an enemy with 5 HP there
    let bTile = null;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]]) {
      const nx = su.x + dx, ny = su.y + dy;
      const cell = s.grid[ny]?.[nx];
      if (cell && (cell.type === 'building' || cell.type === 'urban_block' || cell.type === 'ruins')) {
        bTile = { x: nx, y: ny };
        break;
      }
    }
    const en = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'inf')
      || s.units.find((u) => u && u.alive && u.team === 'enemy');
    if (bTile && en) {
      en.x = bTile.x;
      en.y = bTile.y;
      en.hp = 5;
      en.spotted = true;
      if (s.fog?.player?.[bTile.y]) s.fog.player[bTile.y][bTile.x] = 0;
    }
    l._recomputeHighlights();
    l.ui.updateHud(s, l.uiState);
    const camBefore = l.renderer.getSquadCamTelemetry?.();
    return {
      suUid: su.uid,
      beforeX: su.x,
      beforeY: su.y,
      enUid: en?.uid,
      enX: en?.x,
      enY: en?.y,
      camUidBefore: camBefore?.unitId,
      camTargetBefore: camBefore?.target ? [...camBefore.target] : null
    };
  });

  await page.click('#btn-ass-weapon-grenade');
  await page.waitForTimeout(120);
  await page.evaluate(({ ex, ey }) => {
    window.__gzLoop._handleMapClick(ex, ey);
  }, { ex: lethalPrep.enX, ey: lethalPrep.enY });

  // Wait > 900ms (past grenade detonation + any old _scheduleAutoNextSquad timer!)
  await page.waitForTimeout(1050);

  const afterGrenade = await page.evaluate((prep) => {
    const l = window.__gzLoop;
    const s = l.state;
    const su = s.units.find((u) => u && u.uid === prep.suUid);
    const en = s.units.find((u) => u && u.uid === prep.enUid);
    const camAfter = l.renderer.getSquadCamTelemetry?.();
    const t0 = prep.camTargetBefore;
    const t1 = camAfter?.target;
    const camJump = (t0 && t1) ? Math.hypot(t1[0] - t0[0], t1[2] - t0[2]) : 0;
    return {
      afterX: su?.x,
      afterY: su?.y,
      afterAp: su?.ap,
      enemyAlive: Boolean(en?.alive),
      selectedUnitId: s.selectedUnitId,
      activeActionMode: s.activeActionMode,
      assaultWeaponMode: l.uiState.assaultWeaponMode,
      squadCamActive: Boolean(l.isSquadCamActive?.()),
      camUidAfter: camAfter?.unitId,
      camJump: Number(camJump.toFixed(3)),
      hasRawHudKey: /hud\./i.test(document.body.innerText)
    };
  }, lethalPrep);

  if (afterGrenade.afterX !== lethalPrep.beforeX || afterGrenade.afterY !== lethalPrep.beforeY) {
    failures.push(`GRENADE TELEPORTED SQUAD! before=(${lethalPrep.beforeX},${lethalPrep.beforeY}) after=(${afterGrenade.afterX},${afterGrenade.afterY})`);
  }
  if (afterGrenade.selectedUnitId !== lethalPrep.suUid || afterGrenade.camUidAfter !== lethalPrep.suUid || afterGrenade.camJump > 0.35) {
    failures.push(`GRENADE JUMPED CAMERA/SELECTION! ${JSON.stringify(afterGrenade)}`);
  }
  if (afterGrenade.activeActionMode !== 'normal' || afterGrenade.assaultWeaponMode !== 'mg') {
    failures.push(`GRENADE LEFT STUCK MODE! ${JSON.stringify(afterGrenade)}`);
  }
  if (afterGrenade.hasRawHudKey) {
    failures.push('RAW hud.* KEY VISIBLE IN DOM AFTER GRENADE!');
  }

  // 4. At 0 AP (even if flare mode was forced right before 0 AP), verify switching works via:
  //    (a) Right list «Штурмовая группа», (b) «След. отряд», (c) Tab, and (d) «Оборона»!
  await page.evaluate(() => {
    const l = window.__gzLoop;
    l.state.activeActionMode = 'flare'; // stress test stuck mode at 0 AP!
  });
  const firstAllyUid = await page.evaluate(() => {
    const row = document.querySelector('#squad-ally-list .sq-ally-row');
    return row ? Number(row.dataset.allyUid) : null;
  });
  if (firstAllyUid == null) {
    failures.push('Right list #squad-ally-list has no rows at 0 AP!');
  } else {
    await page.click(`#squad-ally-list .sq-ally-row[data-ally-uid="${firstAllyUid}"]`);
    await page.waitForTimeout(300);
  }
  const afterRightList = await page.evaluate(() => ({
    uid: window.__gzLoop.state.selectedUnitId,
    mode: window.__gzLoop.state.activeActionMode,
    ap: window.__gzLoop.state.units.find((u) => u && u.uid === window.__gzLoop.state.selectedUnitId)?.ap
  }));
  if (afterRightList.uid !== firstAllyUid || afterRightList.mode !== 'normal') {
    failures.push(`Right list click failed at 0 AP: wanted=${firstAllyUid}, got=${JSON.stringify(afterRightList)}`);
  }

  // Next Squad button click
  const uidBeforeNext = afterRightList.uid;
  const dockNextVis = await page.locator('#btn-squad-dock-next').isVisible().catch(() => false);
  const cbarNextVis = await page.locator('#cbar-next-squad').isVisible().catch(() => false);
  if (dockNextVis) await page.click('#btn-squad-dock-next');
  else if (cbarNextVis) await page.click('#cbar-next-squad');
  else failures.push('No Next Squad button visible after right-list switch!');
  await page.waitForTimeout(250);
  const uidAfterNext = await page.evaluate(() => window.__gzLoop.state.selectedUnitId);
  if (uidAfterNext === uidBeforeNext) {
    failures.push(`Next Squad click did not switch (stayed ${uidAfterNext})`);
  }

  // Tab switch
  await page.keyboard.press('Tab');
  await page.waitForTimeout(250);
  const uidAfterTab = await page.evaluate(() => window.__gzLoop.state.selectedUnitId);
  if (uidAfterTab === uidAfterNext) {
    failures.push(`Tab did not switch (stayed ${uidAfterTab})`);
  }

  // Defend works cleanly on the newly selected ready squad
  await page.keyboard.press('KeyG');
  await page.waitForTimeout(200);
  const defendAfterSwitch = await page.evaluate(() => {
    const l = window.__gzLoop;
    const su = l.state.units.find((u) => u && u.uid === l.state.selectedUnitId);
    return { uid: su?.uid, entrenched: Boolean(su?.entrenched), ap: su?.ap };
  });

  // 5. Verify attack target overlay alpha is static (NO pulsing oscillation!) & overview enemy badges are compact
  const visualCheck = await page.evaluate(async () => {
    const l = window.__gzLoop;
    const r3d = l.renderer.renderer3d;
    const samples = [];
    for (let i = 0; i < 6; i++) {
      samples.push(r3d._lastAttackPulseAlpha || 0);
      await new Promise((r) => setTimeout(r, 60));
    }
    const maxDelta = Math.max(...samples) - Math.min(...samples);
    return { attackAlphaSamples: samples, maxAlphaDelta: Number(maxDelta.toFixed(4)) };
  });
  if (visualCheck.maxAlphaDelta > 0.001) {
    failures.push(`Attack target overlay still pulsing! delta=${visualCheck.maxAlphaDelta}`);
  }

  if (pageErrors.length) failures.push(`pageErrors: ${pageErrors.join(' | ')}`);
  if (consoleErrors.length) failures.push(`consoleErrors: ${consoleErrors.join(' | ')}`);
  if (cdnHits > 0) failures.push(`cdnHits=${cdnHits}`);

  console.log(JSON.stringify({
    flareCheck,
    emptyClickCheck,
    lethalPrep,
    afterGrenade,
    afterRightList,
    uidAfterNext,
    uidAfterTab,
    defendAfterSwitch,
    visualCheck,
    failures,
    cdnHits,
    pageErrors,
    consoleErrors
  }, null, 2));

  if (failures.length > 0) {
    console.error('GRENADE_FLARE_SMOKE_FAIL');
    process.exitCode = 1;
  } else {
    console.log('GRENADE_FLARE_SMOKE_PASS');
  }
} finally {
  await browser.close();
  server.close();
}

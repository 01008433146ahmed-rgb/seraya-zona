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

const failures = [];
function assert(cond, msg) {
  if (!cond) {
    failures.push(msg);
    console.error('[FAIL]', msg);
  }
}

async function isCanvasNotBlack(page) {
  const buf = await page.screenshot({ type: 'png' });
  const b64 = buf.toString('base64');
  return page.evaluate(async (pngB64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${pngB64}`;
    await new Promise((resolve, reject) => {
      img.onload = resolve;
      img.onerror = reject;
    });
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const x0 = Math.floor(img.width * 0.25);
    const y0 = Math.floor(img.height * 0.18);
    const w = Math.floor(img.width * 0.5);
    const h = Math.floor(img.height * 0.55);
    const data = ctx.getImageData(x0, y0, w, h).data;
    let nonBlack = 0;
    let total = 0;
    let lumSum = 0;
    for (let i = 0; i < data.length; i += 16) {
      const lum = 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      lumSum += lum;
      if (lum > 18) nonBlack++;
      total++;
    }
    return {
      avgLum: +(lumSum / Math.max(1, total)).toFixed(2),
      nonBlackRatio: +(nonBlack / Math.max(1, total)).toFixed(4)
    };
  }, b64);
}

async function verifyBottomHudVisible(page, tag, expectedAliveSquads = 4) {
  const hud = await page.evaluate(() => {
    const gs = document.getElementById('game-screen');
    const ids = ['hud-6a', 'hud6a-ai-bar', 'hud6a-minimap', 'hud6a-squad-strip', 'hud6a-bc', 'hud6a-br', 'hud6a-end-turn', 'hud6a-tact-defend'];
    const info = {};
    for (const id of ids) {
      const el = document.getElementById(id);
      if (!el) {
        info[id] = { exists: false };
        continue;
      }
      const cs = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      info[id] = {
        exists: true,
        display: cs.display,
        visibility: cs.visibility,
        opacity: parseFloat(cs.opacity || '1'),
        pointerEvents: cs.pointerEvents,
        w: +r.width.toFixed(1),
        h: +r.height.toFixed(1),
        left: +r.left.toFixed(1),
        top: +r.top.toFixed(1),
        right: +r.right.toFixed(1),
        bottom: +r.bottom.toFixed(1)
      };
    }
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const strip = info['hud6a-squad-strip'];
    const bc = info['hud6a-bc'];
    const br = info['hud6a-br'];
    const overlaps = [];
    const pairs = [['hud6a-squad-strip', strip, 'hud6a-bc', bc], ['hud6a-bc', bc, 'hud6a-br', br], ['hud6a-squad-strip', strip, 'hud6a-br', br]];
    for (const [na, a, nb, b] of pairs) {
      if (!a?.exists || !b?.exists) continue;
      const ox = Math.min(a.right, b.right) - Math.max(a.left, b.left);
      const oy = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
      if (ox > 0.5 && oy > 0.5) overlaps.push(`${na}<->${nb}(${ox.toFixed(1)}x${oy.toFixed(1)})`);
    }
    const squads = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-squad-card')).map((el) => {
      const r = el.getBoundingClientRect();
      return {
        id: el.id,
        uid: Number(el.dataset.uid),
        disabled: el.disabled,
        w: +r.width.toFixed(1),
        h: +r.height.toFixed(1),
        inVp: r.left >= -0.5 && r.top >= -0.5 && r.right <= vw + 0.5 && r.bottom <= vh + 0.5
      };
    });
    const weapons = Array.from(document.querySelectorAll('#hud6a-weapons .hud6a-wcard')).map((el) => ({
      id: el.id,
      text: (el.textContent || '').replace(/\s+/g, ' ').trim()
    }));
    const actionSlots = Array.from(document.querySelectorAll('#hud6a-bc .hud6a-sq-action')).filter((el) => el.offsetWidth > 0).length;
    const forbidden = {
      oldUnitCard: Boolean(document.getElementById('hud6a-unit-card')),
      nextSquadBtn: Boolean(document.getElementById('hud6a-next-squad')),
      sandbagBtn: Boolean(document.getElementById('hud6a-tact-sandbag')),
      flareBtn: Boolean(document.getElementById('btn-dock-flare')),
      bodyTextHasModeFlare: (document.body.textContent || '').includes('hud.mode_flare')
    };
    const defendKey = (document.querySelector('#hud6a-tact-defend .hud-count')?.textContent || 'F').trim() || 'F';
    const rawKeyRe = /\b(?:hud|hud6a|cbar|dock|click|rhythm|log)\.[a-z0-9_]+\b/i;
    const rawKeys = [];
    document.querySelectorAll('#hud-6a *').forEach((el) => {
      if (el.children.length === 0) {
        const t = (el.textContent || '').trim();
        if (rawKeyRe.test(t)) rawKeys.push(t);
      }
      const tip = el.getAttribute('title') || '';
      if (rawKeyRe.test(tip)) rawKeys.push(`title:${tip}`);
    });
    return {
      vw,
      vh,
      gameScreenClasses: gs ? Array.from(gs.classList) : [],
      info,
      overlaps,
      squads,
      weapons,
      actionSlots,
      forbidden,
      defendKey,
      rawKeys
    };
  });

  for (const id of ['hud-6a', 'hud6a-ai-bar', 'hud6a-minimap', 'hud6a-squad-strip', 'hud6a-bc', 'hud6a-br', 'hud6a-end-turn', 'hud6a-tact-defend']) {
    const z = hud.info[id];
    assert(
      z && z.exists && z.display !== 'none' && z.visibility !== 'hidden' && z.opacity > 0.5 && z.w > 0 && z.h > 0,
      `[${tag}] HUD element #${id} must be visible (${JSON.stringify(z)})`
    );
  }
  assert(hud.overlaps.length === 0, `[${tag}] HUD zones must not overlap: ${hud.overlaps.join(', ')}`);
  assert(
    hud.squads.length === expectedAliveSquads,
    `[${tag}] Expected all ${expectedAliveSquads} alive squad cards visible in #hud6a-squad-strip, got ${hud.squads.length}`
  );
  assert(
    hud.squads.every((s) => s.w > 0 && s.h > 0 && !s.disabled),
    `[${tag}] All squad cards must be clickable: ${JSON.stringify(hud.squads)}`
  );
  assert(hud.weapons.length === 3, `[${tag}] Expected strictly 3 weapon slots, got ${hud.weapons.length}`);
  assert(hud.actionSlots >= 5 && hud.actionSlots <= 8, `[${tag}] Expected 5..8 dynamic command island slots, got ${hud.actionSlots}`);
  assert(!hud.forbidden.oldUnitCard, `[${tag}] #hud6a-unit-card must be completely removed in HUD v1`);
  assert(!hud.forbidden.nextSquadBtn, `[${tag}] #hud6a-next-squad must be completely removed in HUD v1`);
  assert(!hud.forbidden.sandbagBtn, `[${tag}] #hud6a-tact-sandbag must be completely removed`);
  assert(!hud.forbidden.flareBtn, `[${tag}] #btn-dock-flare must be completely removed`);
  assert(!hud.forbidden.bodyTextHasModeFlare, `[${tag}] hud.mode_flare must not appear in DOM`);
  assert(hud.defendKey === 'F', `[${tag}] Defend key badge must be F, got "${hud.defendKey}"`);
  assert(hud.rawKeys.length === 0, `[${tag}] Raw i18n keys found in HUD: ${hud.rawKeys.join(', ')}`);
  return hud;
}

async function getSnapshot(page) {
  return page.evaluate(() => {
    const app = window.__gzLoop;
    const s = app?.state;
    const r3d = app?.renderer?.renderer3d;
    const cam = r3d?.camera;
    const sc = r3d?._squadCam;
    const su = s?.units?.find((u) => u.uid === s.selectedUnitId);
    const tileW = r3d?.tileWorldSize || 2.0;
    const units = (s?.units || [])
      .filter((u) => u.team === 'player' && u.alive && u.typeId === 'ass')
      .map((u) => ({
        uid: u.uid,
        x: u.x,
        y: u.y,
        ap: u.ap,
        maxAp: u.maxAp,
        entrenched: Boolean(u.entrenched),
        wx: +((u.x + 0.5) * tileW).toFixed(2),
        wz: +((u.y + 0.5) * tileW).toFixed(2)
      }));
    return {
      turn: s?.turn,
      activeTeam: s?.activeTeam,
      aiRunning: Boolean(app?.aiRunning),
      over: Boolean(s?.over),
      lang: s?.lang,
      selectedUnitId: s?.selectedUnitId,
      activeActionMode: s?.activeActionMode,
      assaultWeaponMode: app?.uiState?.assaultWeaponMode,
      su: su
        ? {
            uid: su.uid,
            x: su.x,
            y: su.y,
            ap: su.ap,
            entrenched: Boolean(su.entrenched),
            wx: +((su.x + 0.5) * tileW).toFixed(2),
            wz: +((su.y + 0.5) * tileW).toFixed(2)
          }
        : null,
      units,
      moveCount: s?.highlights?.move?.length || 0,
      attackCount: s?.highlights?.attack?.length || 0,
      squadCamActive: Boolean(r3d?.isSquadCamActive?.()),
      squadCamPhase: sc?.phase || 'off',
      squadCamUnitId: sc?.unitId ?? null,
      uiSquadCamUnitId: app?.uiState?.squadCamUnitId ?? null,
      camYaw: cam ? +cam.yaw.toFixed(4) : null,
      camGoalYaw: cam ? +cam.goalYaw.toFixed(4) : null,
      camTargetX: cam ? +cam.targetX.toFixed(2) : null,
      camTargetZ: cam ? +cam.targetZ.toFixed(2) : null,
      camGoalTargetX: cam ? +cam.goalX.toFixed(2) : null,
      camGoalTargetZ: cam ? +cam.goalZ.toFixed(2) : null,
      canvasDragged: Boolean(app?._canvasDragged),
      pointerOverBar: Boolean(app?._pointerOverAbilityBar),
      isMoveLocked: Boolean(app?._moveAnimActive || app?._moveAnimationLock)
    };
  });
}

async function clickWorldTile(page, tx, ty) {
  const pt = await page.evaluate(({ tx, ty }) => {
    const app = window.__gzLoop;
    const proj = app.renderer.projectTileToScreen(app.state, tx, ty, 0.08);
    if (!proj || !proj.visible) return null;
    const rect = app.renderer.canvas.getBoundingClientRect();
    return { x: rect.left + proj.x, y: rect.top + proj.y };
  }, { tx, ty });
  if (!pt) return false;
  await page.mouse.move(pt.x, pt.y);
  await page.waitForTimeout(80);
  await page.mouse.click(pt.x, pt.y);
  await page.waitForTimeout(750);
  return true;
}

async function pickReachableTile(page, preferNorth = true) {
  return page.evaluate((preferNorth) => {
    const app = window.__gzLoop;
    const s = app.state;
    const su = s.units.find((u) => u.uid === s.selectedUnitId);
    const moves = s.highlights?.move || [];
    if (!su || !moves.length) return null;
    const rect = app.renderer.canvas.getBoundingClientRect();
    const candidates = [];
    for (const m of moves) {
      if (m.x === su.x && m.y === su.y) continue;
      const p = app.renderer.projectTileToScreen(s, m.x, m.y, 0.08);
      if (!p || !p.visible) continue;
      const sx = rect.left + p.x;
      const sy = rect.top + p.y;
      if (sx < 160 || sx > window.innerWidth - 160 || sy < 80 || sy > window.innerHeight - 170) continue;
      const dist = Math.hypot(m.x - su.x, m.y - su.y);
      const score = (preferNorth ? (su.y - m.y) * 10 : 0) - Math.abs(dist - 1.5);
      candidates.push({ x: m.x, y: m.y, score });
    }
    candidates.sort((a, b) => b.score - a.score);
    return candidates[0] || null;
  }, preferNorth);
}

async function waitForPlayerTurn(page, targetTurn, tag) {
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    const snap = await getSnapshot(page);
    if (snap.over) return snap;
    if (snap.turn >= targetTurn && snap.activeTeam === 'player' && !snap.aiRunning) {
      await page.waitForTimeout(450);
      return getSnapshot(page);
    }
    await page.waitForTimeout(200);
  }
  const last = await getSnapshot(page);
  assert(false, `[${tag}] Timed out waiting for player Turn ${targetTurn}: ${JSON.stringify(last)}`);
  return last;
}

async function assertCameraOnUnit(page, uid, tag) {
  await page.waitForTimeout(420);
  const snap = await getSnapshot(page);
  const u = snap.units.find((x) => x.uid === uid);
  assert(snap.selectedUnitId === uid, `[${tag}] Expected selectedUnitId=${uid}, got ${snap.selectedUnitId}`);
  if (!u) return snap;
  if (snap.squadCamActive) {
    assert(
      snap.squadCamUnitId === uid,
      `[${tag}] SquadCam active but stuck on unit ${snap.squadCamUnitId} instead of ${uid}`
    );
  }
  const distGoal = Math.hypot((snap.camGoalTargetX ?? 0) - u.wx, (snap.camGoalTargetZ ?? 0) - u.wz);
  const distNow = Math.hypot((snap.camTargetX ?? 0) - u.wx, (snap.camTargetZ ?? 0) - u.wz);
  assert(
    Math.min(distGoal, distNow) <= 7.0,
    `[${tag}] Camera target did not transfer to unit ${uid} (unit=${u.wx},${u.wz}, goal=${snap.camGoalTargetX},${snap.camGoalTargetZ}, cur=${snap.camTargetX},${snap.camTargetZ}, scPhase=${snap.squadCamPhase}, scUid=${snap.squadCamUnitId})`
  );
  return snap;
}

async function runViewportSuite(width, height) {
  const vpTag = `${width}x${height}`;
  console.log(`\n=== Running 3-Turn Controls & 4-Unit E2E @ ${vpTag} ===`);
  const page = await browser.newPage({ viewport: { width, height } });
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

  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });
  await page.waitForTimeout(450);

  // Start Bakhmut urban polygon match cleanly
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
    loop.ui.updateHud(loop.state, loop.uiState);
  });
  await page.waitForTimeout(700);

  // Verify i18n dictionary hygiene (zero flare/sandbag keys, fixed bottom-right hint in RU & EN)
  const dictCheck = await page.evaluate(async () => {
    const mod = await import('/src/i18n.js');
    const ru = mod.I18N.ru;
    const en = mod.I18N.en;
    return {
      ruHasModeFlare: 'hud.mode_flare' in ru,
      enHasModeFlare: 'hud.mode_flare' in en,
      ruHasSandbag: 'hud6a.sandbags' in ru || 'hud.mode_engineer_sandbag' in ru,
      enHasSandbag: 'hud6a.sandbags' in en || 'hud.mode_engineer_sandbag' in en,
      ruRhythmAllDone: ru['rhythm.all_done'] || '',
      enRhythmAllDone: en['rhythm.all_done'] || '',
      ruNoApA: ru['click.no_ap_a'] || '',
      enNoApA: en['click.no_ap_a'] || ''
    };
  });
  assert(!dictCheck.ruHasModeFlare && !dictCheck.enHasModeFlare, `[${vpTag}] hud.mode_flare must be removed from i18n`);
  assert(!dictCheck.ruHasSandbag && !dictCheck.enHasSandbag, `[${vpTag}] sandbag keys must be removed from i18n`);
  assert(dictCheck.ruRhythmAllDone.includes('снизу справа') && !dictCheck.ruRhythmAllDone.includes('сверху'), `[${vpTag}] RU rhythm.all_done must say снизу справа: ${dictCheck.ruRhythmAllDone}`);
  assert(dictCheck.enRhythmAllDone.includes('bottom right') && !dictCheck.enRhythmAllDone.includes('at the top'), `[${vpTag}] EN rhythm.all_done must say bottom right: ${dictCheck.enRhythmAllDone}`);
  assert(dictCheck.ruNoApA.includes('снизу справа') && !dictCheck.ruNoApA.includes('сверху'), `[${vpTag}] RU click.no_ap_a must say снизу справа: ${dictCheck.ruNoApA}`);
  assert(dictCheck.enNoApA.includes('bottom right') && !dictCheck.enNoApA.includes('at the top'), `[${vpTag}] EN click.no_ap_a must say bottom right: ${dictCheck.enNoApA}`);

  // 1. Initial Turn 1 HUD & Canvas checks
  await verifyBottomHudVisible(page, `${vpTag}/T1-init`, 4);
  const lumT1Init = await isCanvasNotBlack(page);
  assert(lumT1Init.nonBlackRatio > 0.25 && lumT1Init.avgLum > 20, `[${vpTag}/T1-init] 3D canvas looks black: ${JSON.stringify(lumT1Init)}`);

  // 2. Q / E strictly rotate camera, NEVER activate Defend; F toggles Defend ON and OFF without hiding HUD
  const beforeQ = await getSnapshot(page);
  await page.keyboard.down('KeyQ');
  await page.waitForTimeout(260);
  await page.keyboard.up('KeyQ');
  await page.waitForTimeout(180);
  const afterQ = await getSnapshot(page);
  assert(
    Math.abs((afterQ.camGoalYaw ?? 0) - (beforeQ.camGoalYaw ?? 0)) > 0.02 ||
      Math.abs((afterQ.camYaw ?? 0) - (beforeQ.camYaw ?? 0)) > 0.02,
    `[${vpTag}] KeyQ must rotate camera yaw (before=${beforeQ.camYaw}/${beforeQ.camGoalYaw}, after=${afterQ.camYaw}/${afterQ.camGoalYaw})`
  );
  assert(!afterQ.su?.entrenched && afterQ.su?.ap === beforeQ.su?.ap, `[${vpTag}] KeyQ must NEVER activate Defend (before=${JSON.stringify(beforeQ.su)}, after=${JSON.stringify(afterQ.su)})`);

  await page.keyboard.down('KeyE');
  await page.waitForTimeout(260);
  await page.keyboard.up('KeyE');
  await page.waitForTimeout(180);
  const afterE = await getSnapshot(page);
  assert(
    Math.abs((afterE.camGoalYaw ?? 0) - (afterQ.camGoalYaw ?? 0)) > 0.02 ||
      Math.abs((afterE.camYaw ?? 0) - (afterQ.camYaw ?? 0)) > 0.02,
    `[${vpTag}] KeyE must rotate camera yaw`
  );
  assert(!afterE.su?.entrenched, `[${vpTag}] KeyE must NEVER activate Defend`);

  // Press F to enable Defend, then F again to cancel («Оборона снята»)
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(280);
  const afterFOn = await getSnapshot(page);
  // Note: Defend on squad 1 might auto-advance or keep focus; verify squad 1 entrenched=true
  const sq1Uid = beforeQ.su.uid;
  const sq1AfterOn = afterFOn.units.find((u) => u.uid === sq1Uid);
  assert(sq1AfterOn?.entrenched === true, `[${vpTag}] KeyF must activate Defend on active squad ${sq1Uid}`);
  // Select squad 1 explicitly and press F again to cancel Defend («Оборона снята»)
  await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${sq1Uid}"]`);
  await page.waitForTimeout(220);
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(280);
  const afterFOff = await getSnapshot(page);
  const sq1AfterOff = afterFOff.units.find((u) => u.uid === sq1Uid);
  assert(sq1AfterOff?.entrenched === false, `[${vpTag}] Second KeyF must cancel Defend («Оборона снята»)`);
  await verifyBottomHudVisible(page, `${vpTag}/T1-after-F-cancel`, 4);

  // 3. Arrow keys MUST NOT move active squad and MUST NOT lock input
  const beforeArrows = await getSnapshot(page);
  for (const key of ['ArrowUp', 'ArrowRight', 'ArrowDown', 'ArrowLeft']) {
    await page.keyboard.press(key);
    await page.waitForTimeout(80);
  }
  const afterArrows = await getSnapshot(page);
  assert(
    afterArrows.su?.x === beforeArrows.su?.x && afterArrows.su?.y === beforeArrows.su?.y && afterArrows.su?.ap === beforeArrows.su?.ap,
    `[${vpTag}] Arrow keys must NOT move active squad (before=${beforeArrows.su?.x},${beforeArrows.su?.y} ap=${beforeArrows.su?.ap}; after=${afterArrows.su?.x},${afterArrows.su?.y} ap=${afterArrows.su?.ap})`
  );
  assert(!afterArrows.isMoveLocked && !afterArrows.canvasDragged, `[${vpTag}] Arrow keys must not leave input locks`);

  // 4. Deterministic roster column switching 1 -> 2 -> 3 -> 4 -> 1 + Tab minimap collapse/expand (`СЕКТОР С-4 [TAB]`)
  const allUids = beforeArrows.units.map((u) => u.uid);
  assert(allUids.length === 4, `[${vpTag}] Expected 4 player assault squads, got ${allUids.length}`);
  await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${allUids[0]}"]`);
  await page.waitForTimeout(200);
  const tabSeq = [(await getSnapshot(page)).selectedUnitId];
  for (let i = 0; i < 4; i++) {
    const nextUid = allUids[(i + 1) % allUids.length];
    await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${nextUid}"]`);
    await page.waitForTimeout(160);
    tabSeq.push((await getSnapshot(page)).selectedUnitId);
  }
  const expectedCycle = [...allUids, allUids[0]];
  assert(
    JSON.stringify(tabSeq) === JSON.stringify(expectedCycle),
    `[${vpTag}] Roster clicks must cycle 1->2->3->4->1 deterministically (got ${JSON.stringify(tabSeq)}, expected ${JSON.stringify(expectedCycle)})`
  );

  // Tab key collapses/expands `#hud6a-minimap` in HUD v1
  const mmBeforeTab = await page.evaluate(() => document.getElementById('hud6a-minimap')?.classList.contains('is-collapsed'));
  await page.keyboard.press('Tab');
  await page.waitForTimeout(160);
  const mmAfterTab1 = await page.evaluate(() => document.getElementById('hud6a-minimap')?.classList.contains('is-collapsed'));
  assert(mmAfterTab1 !== mmBeforeTab, `[${vpTag}] Tab must toggle #hud6a-minimap collapse`);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(160);
  await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${allUids[1]}"]`);
  await page.waitForTimeout(160);
  const afterNextBtn = await getSnapshot(page);
  assert(afterNextBtn.selectedUnitId === allUids[1], `[${vpTag}] Roster click must advance to unit 2, got ${afterNextBtn.selectedUnitId}`);

  // === TURN 1: Engage all 4 squads, move ШТУРМ-4 into quarter (SquadCam), switch back to 1/2/3, drain to 0 AP & verify 0-AP switching ===
  await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${allUids[0]}"]`);
  await assertCameraOnUnit(page, allUids[0], `${vpTag}/T1-select-1`);
  const tile1 = await pickReachableTile(page, true);
  if (tile1) {
    const prev1 = (await getSnapshot(page)).su;
    await clickWorldTile(page, tile1.x, tile1.y);
    const moved1 = (await getSnapshot(page)).su;
    assert(moved1.x !== prev1.x || moved1.y !== prev1.y, `[${vpTag}/T1] Click-to-move on ШТУРМ-1 must succeed after arrow keys`);
  }

  // Move ШТУРМ-2 north + arm weapon 2 (Grenade) & back to 1 (Rifle)
  await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${allUids[1]}"]`);
  await assertCameraOnUnit(page, allUids[1], `${vpTag}/T1-select-2`);
  await page.keyboard.press('Digit2');
  await page.waitForTimeout(150);
  assert((await getSnapshot(page)).assaultWeaponMode === 'grenade', `[${vpTag}/T1] Digit2 must select Grenade mode`);
  await page.keyboard.press('Digit1');
  await page.waitForTimeout(150);
  assert((await getSnapshot(page)).assaultWeaponMode === 'mg', `[${vpTag}/T1] Digit1 must return to Rifle mode`);
  const tile2 = await pickReachableTile(page, true);
  if (tile2) await clickWorldTile(page, tile2.x, tile2.y);

  // Move ШТУРМ-3 north
  await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${allUids[2]}"]`);
  await assertCameraOnUnit(page, allUids[2], `${vpTag}/T1-select-3`);
  const tile3 = await pickReachableTile(page, true);
  if (tile3) await clickWorldTile(page, tile3.x, tile3.y);

  // Move ШТУРМ-4 north into quarter (triggers SquadCam on ШТУРМ-4!)
  await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${allUids[3]}"]`);
  await assertCameraOnUnit(page, allUids[3], `${vpTag}/T1-select-4`);
  const tile4 = await pickReachableTile(page, true);
  if (tile4) await clickWorldTile(page, tile4.x, tile4.y);

  // Critical test: switch directly from ШТУРМ-4 to ШТУРМ-1, ШТУРМ-2, ШТУРМ-3 and verify camera + focus ALWAYS transfer!
  for (const backUid of [allUids[0], allUids[1], allUids[2]]) {
    await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${backUid}"]`);
    await assertCameraOnUnit(page, backUid, `${vpTag}/T1-from4-to-${backUid}`);
  }

  // Drain all 4 squads to 0 AP via F Defend and verify 0-AP clicking + Tab + Next Squad STILL work!
  for (const uid of allUids) {
    await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${uid}"]`);
    await page.waitForTimeout(180);
    await page.keyboard.press('KeyF');
    await page.waitForTimeout(240);
  }
  const zeroApSnap = await getSnapshot(page);
  assert(zeroApSnap.units.every((u) => u.ap === 0), `[${vpTag}/T1] All 4 squads should be at 0 AP via Defend: ${JSON.stringify(zeroApSnap.units)}`);

  // At 0 AP: click ШТУРМ-1, then click across all 4 -> 1 in `#hud6a-squad-strip`!
  await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${allUids[0]}"]`);
  await assertCameraOnUnit(page, allUids[0], `${vpTag}/T1-0ap-click-1`);
  const tab0Seq = [(await getSnapshot(page)).selectedUnitId];
  for (let i = 0; i < 4; i++) {
    const nextUid = allUids[(i + 1) % allUids.length];
    await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${nextUid}"]`);
    await page.waitForTimeout(160);
    tab0Seq.push((await getSnapshot(page)).selectedUnitId);
  }
  assert(
    JSON.stringify(tab0Seq) === JSON.stringify(expectedCycle),
    `[${vpTag}/T1-0ap] Roster clicks at 0 AP must cycle all 4 squads (got ${JSON.stringify(tab0Seq)})`
  );
  await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${allUids[1]}"]`);
  await page.waitForTimeout(160);
  assert((await getSnapshot(page)).selectedUnitId === allUids[1], `[${vpTag}/T1-0ap] Roster click at 0 AP must switch to unit 2`);

  if (shotDir) {
    fs.mkdirSync(shotDir, { recursive: true });
    await page.screenshot({ path: path.join(shotDir, `turn1_${vpTag}.png`), type: 'png' });
  }

  // End Turn 1 -> Enemy Turn -> Turn 2
  await page.click('#hud6a-end-turn');
  await waitForPlayerTurn(page, 2, `${vpTag}/T2`);

  // === TURN 2: Verify HUD visible, canvas not black, Defend cancel, ambush intercept camera freedom ===
  const t2Snap0 = await getSnapshot(page);
  await verifyBottomHudVisible(page, `${vpTag}/T2-start`, t2Snap0.units.length);
  const lumT2 = await isCanvasNotBlack(page);
  assert(lumT2.nonBlackRatio > 0.25 && lumT2.avgLum > 20, `[${vpTag}/T2] 3D canvas looks black after enemy turn: ${JSON.stringify(lumT2)}`);

  // Move ШТУРМ-4 and trigger Ambush Intercept cue + shotHold on ШТУРМ-4, then immediately click ШТУРМ-1/2/3!
  const t2Uids = t2Snap0.units.map((u) => u.uid);
  const uid4 = t2Uids[t2Uids.length - 1];
  await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${uid4}"]`);
  await assertCameraOnUnit(page, uid4, `${vpTag}/T2-select-4`);
  const t2Move4 = await pickReachableTile(page, true);
  if (t2Move4) await clickWorldTile(page, t2Move4.x, t2Move4.y);

  await page.evaluate((u4Id) => {
    const app = window.__gzLoop;
    const u4 = app.state.units.find((u) => u.uid === u4Id);
    const enemy = app.state.units.find((u) => u.team !== 'player' && u.alive);
    if (u4 && enemy) {
      app.renderer?.renderer3d?.focusSquadCamOnAttack?.(enemy.x, enemy.y, 1200);
      app.renderer?.spawnAmbushInterceptCue?.(enemy.x, enemy.y, u4.x, u4.y);
    }
  }, uid4);
  await page.waitForTimeout(160);

  for (const targetUid of t2Uids.slice(0, 3)) {
    await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${targetUid}"]`);
    await assertCameraOnUnit(page, targetUid, `${vpTag}/T2-post-ambush-to-${targetUid}`);
  }

  // Test F Defend ON -> OFF («Оборона снята») on Turn 2
  const t2DefUid = t2Uids[1];
  await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${t2DefUid}"]`);
  await page.waitForTimeout(180);
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(220);
  await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${t2DefUid}"]`);
  await page.waitForTimeout(180);
  await page.keyboard.press('KeyF');
  await page.waitForTimeout(220);
  const t2AfterDefOff = await getSnapshot(page);
  assert(t2AfterDefOff.units.find((u) => u.uid === t2DefUid)?.entrenched === false, `[${vpTag}/T2] Second KeyF must cancel Defend on Turn 2`);
  await verifyBottomHudVisible(page, `${vpTag}/T2-after-defend-cancel`, t2AfterDefOff.units.length);

  // Move/attack across squads 1..3 on Turn 2
  for (const uid of t2Uids.slice(0, 3)) {
    await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${uid}"]`);
    await page.waitForTimeout(220);
    const atkTarget = await page.evaluate(() => {
      const app = window.__gzLoop;
      const targets = app.state.highlights?.attack || [];
      return targets[0] || null;
    });
    if (atkTarget) {
      await clickWorldTile(page, atkTarget.x, atkTarget.y);
      await page.waitForTimeout(450);
    } else {
      const mv = await pickReachableTile(page, true);
      if (mv) await clickWorldTile(page, mv.x, mv.y);
    }
  }

  if (shotDir) {
    await page.screenshot({ path: path.join(shotDir, `turn2_${vpTag}.png`), type: 'png' });
  }

  // End Turn 2 -> Enemy Turn -> Turn 3
  await page.click('#hud6a-end-turn');
  await waitForPlayerTurn(page, 3, `${vpTag}/T3`);

  // === TURN 3: Verify HUD, non-black canvas, all alive squads switchable, Q/E rotation, F Defend, EN switch ===
  const t3Snap0 = await getSnapshot(page);
  await verifyBottomHudVisible(page, `${vpTag}/T3-start`, t3Snap0.units.length);
  const lumT3 = await isCanvasNotBlack(page);
  assert(lumT3.nonBlackRatio > 0.25 && lumT3.avgLum > 20, `[${vpTag}/T3] 3D canvas looks black on Turn 3: ${JSON.stringify(lumT3)}`);

  // Verify Q rotation on Turn 3 never triggers Defend
  await page.keyboard.down('KeyQ');
  await page.waitForTimeout(220);
  await page.keyboard.up('KeyQ');
  await page.waitForTimeout(160);
  const t3AfterQ = await getSnapshot(page);
  assert(!t3AfterQ.su?.entrenched, `[${vpTag}/T3] KeyQ must never trigger Defend on Turn 3`);

  // Switch across every alive squad on Turn 3 and verify camera + focus transfer
  const aliveNow = t3AfterQ.units.map((u) => u.uid);
  for (const uid of aliveNow) {
    await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${uid}"]`);
    await assertCameraOnUnit(page, uid, `${vpTag}/T3-switch-${uid}`);
  }
  const t3First = aliveNow[0];
  await page.click(`#hud6a-squad-strip .hud6a-squad-card[data-uid="${t3First}"]`);
  await page.waitForTimeout(200);
  // Try grenade mode on Turn 3 if target in range, else Rifle/move
  await page.keyboard.press('Digit2');
  await page.waitForTimeout(150);
  const gTarget = await page.evaluate(() => {
    const app = window.__gzLoop;
    const targets = app.state.highlights?.attack || [];
    return targets[0] || null;
  });
  if (gTarget) {
    await clickWorldTile(page, gTarget.x, gTarget.y);
    await page.waitForTimeout(700);
  } else {
    await page.keyboard.press('Digit1');
    await page.waitForTimeout(120);
    const mv3 = await pickReachableTile(page, true);
    if (mv3) await clickWorldTile(page, mv3.x, mv3.y);
  }
  const t3AfterAct = await getSnapshot(page);
  await verifyBottomHudVisible(page, `${vpTag}/T3-after-action`, t3AfterAct.units.length);

  if (shotDir) {
    await page.screenshot({ path: path.join(shotDir, `turn3_${vpTag}.png`), type: 'png' });
  }

  // Test EN locale parity on Turn 3 via `#hud6a-lang`
  await page.click('#hud6a-lang');
  await page.waitForTimeout(250);
  const enHud = await verifyBottomHudVisible(page, `${vpTag}/T3-EN`, t3AfterAct.units.length);
  const enEndTxt = await page.textContent('#hud6a-end-turn-lbl');
  assert((enEndTxt || '').toUpperCase().includes('END TURN'), `[${vpTag}/T3-EN] Expected EN END TURN label, got "${enEndTxt}"`);
  assert(enHud.defendKey === 'F', `[${vpTag}/T3-EN] Defend key must remain F in EN`);

  assert(pageErrors.length === 0, `[${vpTag}] pageErrors=${pageErrors.join(' | ')}`);
  assert(consoleErrors.length === 0, `[${vpTag}] consoleErrors=${consoleErrors.join(' | ')}`);
  assert(cdnHits === 0, `[${vpTag}] cdnHits=${cdnHits} (must be 0)`);

  console.log(
    `[OK ${vpTag}] T1Lum=${lumT1Init.avgLum} T2Lum=${lumT2.avgLum} T3Lum=${lumT3.avgLum} pageErrors=${pageErrors.length} consoleErrors=${consoleErrors.length} cdnHits=${cdnHits}`
  );
  await page.close();
}

try {
  await runViewportSuite(1920, 1080);
  await runViewportSuite(1280, 720);
} finally {
  await browser.close();
  server.close();
}

if (failures.length > 0) {
  console.error(`\n[E2E FAIL] ${failures.length} failure(s):\n - ${failures.join('\n - ')}`);
  process.exit(1);
}
console.log('\n[E2E PASS] All 3-turn controls, 4-unit switching, Q/E vs F, arrow cleanup, camera transfer, and HUD restoration checks passed at 1920x1080 and 1280x720!');

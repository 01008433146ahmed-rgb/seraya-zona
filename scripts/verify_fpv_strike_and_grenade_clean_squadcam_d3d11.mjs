import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  throw new Error('dist/index.html not found — run `node scripts/build_vkplay.mjs` before this gate');
}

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
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const rel = urlPath === '/' ? '/index.html' : urlPath;
  const file = path.resolve(DIST_DIR, '.' + rel);
  if (!file.startsWith(DIST_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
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

  await page.goto(`http://127.0.0.1:${port}/?skipIntro=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__gzLoop?.ui, null, { timeout: 60000 });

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
  await page.waitForFunction(() => __gzLoop.inGame && __gzLoop.state?.units?.length > 10, null, { timeout: 30000 });

  const wait = (ms) => page.waitForTimeout(ms);

  const gpuAndBudget = await page.evaluate(async () => {
    window.L = __gzLoop;
    window.R = L.renderer.renderer3d;
    window.S = L.state;
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    document.querySelectorAll('.turn-banner, #turn-banner, #hud-turn-banner, #phase-banner').forEach((el) => el.classList.add('hidden'));
    L.toggleGlobalBuildingCutaway?.(false);
    L.renderer.alignCamera3DToFront(L.state, true);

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

    await window.__measureFrames(35);
    const perfOverview = await window.__measureFrames(110);

    const gl = R.gl;
    const calls = {};
    const names = new Map();
    for (const [k, v] of R.cache._map) names.set(v.buf, k);
    const origDraw = gl.drawArrays;
    gl.drawArrays = function (...args) {
      const name = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '?';
      const key = name.startsWith('terrain:') ? name : name.split(':')[0];
      calls[key] = (calls[key] || 0) + 1;
      return origDraw.apply(this, args);
    };
    try {
      L.renderer.render(L.state, L.uiState || {});
    } finally {
      gl.drawArrays = origDraw;
    }
    const staticDrawCount = Object.entries(calls).reduce(
      (a, [k, v]) => a + Number(k === 'bldg' || (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth')) * v,
      0
    );
    const gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
    const backdropFilterUsed = [...document.querySelectorAll('#hud-6a, #hud-6a *, #settings-modal, #settings-modal *')]
      .some((el) => el.offsetWidth && getComputedStyle(el).backdropFilter !== 'none');

    return { gpu, staticDrawCount, perfOverview, backdropFilterUsed };
  });

  console.log('[DIST_BUDGET_GATE]', gpuAndBudget);
  assert.match(gpuAndBudget.gpu, /GTX 1080 Ti.*Direct3D11/);
  assert.equal(gpuAndBudget.staticDrawCount, 64, `Expected staticDrawCount=64, got ${gpuAndBudget.staticDrawCount}`);
  assert.equal(gpuAndBudget.backdropFilterUsed, false, 'backdrop-filter must not be used');
  assert.ok(gpuAndBudget.perfOverview.p95FrameMs <= 16.8, `Overview p95FrameMs=${gpuAndBudget.perfOverview.p95FrameMs} > 16.8`);

  // =========================================================================
  // 1. БПЛА-1 (`fpv`) & БПЛА-2 (`fpv_fiber`) BOTTOM ISLAND, HOTKEYS & STRIKE RANGE
  // =========================================================================
  await page.click('#hud6a-squad-strip [data-callsign="БПЛА-1"]', { timeout: 8000 });
  await wait(350);
  const bpla1Ui = await page.evaluate(() => {
    const defBtn = document.getElementById('hud6a-tact-defend');
    const wMg = document.getElementById('hud6a-w-mg');
    const wMgLbl = document.getElementById('hud6a-w-mg-lbl');
    const wMgImg = wMg?.querySelector('img');
    return {
      selType: L.state.units.find((u) => u.uid === L.state.selectedUnitId)?.typeId,
      defendDisplay: defBtn ? getComputedStyle(defBtn).display : null,
      defendHiddenCls: Boolean(defBtn?.classList.contains('hidden')),
      strikeVisible: Boolean(wMg && getComputedStyle(wMg).display !== 'none' && wMg.offsetWidth > 0),
      strikeActive: Boolean(wMg?.classList.contains('is-active')),
      strikeLabel: wMgLbl?.textContent?.trim() || '',
      strikeClipped: Boolean(wMgLbl && (wMgLbl.scrollWidth > wMgLbl.clientWidth + 1)),
      strikeIcon: wMgImg?.getAttribute('src') || '',
      strikeTip: wMg?.dataset?.tip || '',
      apCost: wMg?.dataset?.apCost || '',
      rangeZone: { ...(R._lastFpvRangeZoneTelemetry || {}) }
    };
  });
  console.log('[BPLA1_ISLAND]', bpla1Ui);
  assert.equal(bpla1Ui.selType, 'fpv');
  assert.equal(bpla1Ui.defendDisplay, 'none', 'ЗАЩИТА slot must be display:none on БПЛА-1 (fpv)');
  assert.equal(bpla1Ui.strikeVisible, true, 'УДАР FPV slot must be visible on БПЛА-1');
  assert.equal(bpla1Ui.strikeActive, true, 'УДАР FPV slot must be active on БПЛА-1');
  assert.equal(bpla1Ui.strikeLabel, 'УДАР FPV');
  assert.equal(bpla1Ui.strikeClipped, false);
  assert.ok(bpla1Ui.strikeIcon.includes('item_uav_optics.webp'), `Unexpected БПЛА-1 icon: ${bpla1Ui.strikeIcon}`);
  assert.ok(bpla1Ui.strikeTip.includes('ОД 2') && bpla1Ui.strikeTip.includes('6'), `Unexpected БПЛА-1 tip: ${bpla1Ui.strikeTip}`);
  assert.equal(bpla1Ui.rangeZone.active, true);
  assert.equal(bpla1Ui.rangeZone.maxRange, 6);
  assert.ok(bpla1Ui.rangeZone.perimeterEdges > 10);

  // Select БПЛА-2 (`fpv_fiber`) at (16, 13) and place a spotted enemy behind 5-story `east_front_ruin` (x=15..17, y=8..9) at (16, 7)
  // AND inside an active enemy EW dome so we simultaneously verify:
  //   - ground building wall bypass (y=8..9 stands directly between (16,13) and (16,7))
  //   - enemy EW dome immunity for `fpv_fiber`
  //   - key `1` arming + `Esc` cancel + slot click / strike launch
  const bpla2Setup = await page.evaluate(() => {
    const S = L.state;
    const fpv2 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
    if (!fpv2) throw new Error('БПЛА-2 (fpv_fiber) not found');
    fpv2.x = 16;
    fpv2.y = 13;
    fpv2.ap = 4;
    fpv2.ammo = 1;
    fpv2.battery = 3;
    fpv2.acted = false;
    fpv2.attacked = false;

    // Ensure target cell (16, 7) directly north behind 5-story `east_front_ruin` (x=15..17, y=8..9) is clear & holds a spotted enemy
    for (const u of S.units) {
      if (u && u.alive && u.uid !== fpv2.uid && u.x === 16 && u.y === 7) {
        u.x = 14;
        u.y = 5;
      }
    }
    const enemyBehindBldg = S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'apc' || u.typeId === 'tnk'))
      || S.units.find((u) => u && u.alive && u.team === 'enemy');
    if (!enemyBehindBldg) throw new Error('Enemy target not found');
    enemyBehindBldg.x = 16;
    enemyBehindBldg.y = 7;
    enemyBehindBldg.hp = 100;
    enemyBehindBldg.maxHp = 100;
    enemyBehindBldg.spotted = true;
    if (enemyBehindBldg.concealedFor) enemyBehindBldg.concealedFor.player = false;
    if (S.fog?.player?.[7]) S.fog.player[7][16] = 0;

    // Place active enemy EW dome covering (16, 7) to prove fiber-optic immunity
    if (!Array.isArray(S.ewZones)) S.ewZones = [];
    S.ewZones.push({ team: 'enemy', x: 16, y: 6, radius: 4, active: true });

    const wallBetween8 = S.grid?.[8]?.[16]?.type;
    const wallBetween9 = S.grid?.[9]?.[16]?.type;
    window.__bpla2TargetUid = enemyBehindBldg.uid;
    return {
      fpv2Pos: [fpv2.x, fpv2.y],
      targetPos: [enemyBehindBldg.x, enemyBehindBldg.y],
      targetHpBefore: enemyBehindBldg.hp,
      wallBetween: [wallBetween8, wallBetween9]
    };
  });
  assert.ok(
    bpla2Setup.wallBetween.some((t) => t === 'building' || t === 'urban_block'),
    `Expected building wall between (16,13) and (16,7), got ${JSON.stringify(bpla2Setup.wallBetween)}`
  );

  await page.click('#hud6a-squad-strip [data-callsign="БПЛА-2"]', { timeout: 8000 });
  await wait(300);

  // Test hotkey `1` arms `fpv_launch` and `Escape` cancels back to `normal`, then click `#hud6a-w-mg` to arm strike slot!
  await page.keyboard.press('Digit1');
  const afterKey1 = await page.evaluate(() => L.state.activeActionMode);
  assert.equal(afterKey1, 'fpv_launch', 'Pressing hotkey 1 on БПЛА-2 must arm fpv_launch');
  await page.keyboard.press('Escape');
  const afterEsc = await page.evaluate(() => L.state.activeActionMode);
  assert.equal(afterEsc, 'normal', 'Pressing Esc must cancel manual fpv_launch back to normal');

  await page.click('#hud6a-w-mg', { timeout: 5000 });
  await page.mouse.move(10, 10);
  await wait(350);

  // Frame Overview clearly on the eastern sector so БПЛА-2 (16,13), its aerial strike range perimeter,
  // 5-story `east_front_ruin` (15..17, 8..9), target lock `[ ]` at (16,7), and bottom island `ОПТОВОЛОКНО` are crystal clear!
  const bpla2Ui = await page.evaluate(() => {
    document.querySelectorAll('.turn-banner, #turn-banner, #hud-turn-banner, #phase-banner').forEach((el) => el.classList.add('hidden'));
    L.renderer.alignCamera3DToFront(L.state, true);
    R.camera.snapToTarget?.();
    L.renderer.render(L.state, L.uiState || {});

    const defBtn = document.getElementById('hud6a-tact-defend');
    const wMg = document.getElementById('hud6a-w-mg');
    const wMgLbl = document.getElementById('hud6a-w-mg-lbl');
    const wMgImg = wMg?.querySelector('img');
    return {
      selType: L.state.units.find((u) => u.uid === L.state.selectedUnitId)?.typeId,
      actionMode: L.state.activeActionMode,
      defendDisplay: defBtn ? getComputedStyle(defBtn).display : null,
      strikeVisible: Boolean(wMg && getComputedStyle(wMg).display !== 'none' && wMg.offsetWidth > 0),
      strikeActive: Boolean(wMg?.classList.contains('is-active') || wMg?.classList.contains('is-manual-aim')),
      strikeBracketsOpacity: wMg ? parseFloat(getComputedStyle(wMg, '::after').opacity) : 0,
      strikeLabel: wMgLbl?.textContent?.trim() || '',
      strikeClipped: Boolean(wMgLbl && (wMgLbl.scrollWidth > wMgLbl.clientWidth + 1)),
      strikeIcon: wMgImg?.getAttribute('src') || '',
      strikeTip: wMg?.dataset?.tip || '',
      readyTargetsAttr: Number(wMg?.dataset?.readyTargets || 0),
      attackHighlightsCount: L.state.highlights?.attack?.length || 0,
      targetInHighlights: Boolean(L.state.highlights?.attack?.some((t) => t.x === 16 && t.y === 7)),
      rangeZone: { ...(R._lastFpvRangeZoneTelemetry || {}) }
    };
  });
  console.log('[BPLA2_ISLAND_AND_RANGE]', bpla2Ui);
  assert.equal(bpla2Ui.selType, 'fpv_fiber');
  assert.equal(bpla2Ui.actionMode, 'fpv_launch');
  assert.equal(bpla2Ui.defendDisplay, 'none', 'ЗАЩИТА slot must be display:none on БПЛА-2 (fpv_fiber)');
  assert.equal(bpla2Ui.strikeVisible, true, 'ОПТОВОЛОКНО slot must be visible on БПЛА-2');
  assert.equal(bpla2Ui.strikeActive, true, 'ОПТОВОЛОКНО slot must be active on БПЛА-2');
  assert.equal(bpla2Ui.strikeBracketsOpacity, 1, 'Active ОПТОВОЛОКНО slot must render [ ] corner brackets with opacity 1');
  assert.equal(bpla2Ui.strikeLabel, 'ОПТОВОЛОКНО');
  assert.equal(bpla2Ui.strikeClipped, false, 'ОПТОВОЛОКНО label must not clip horizontally');
  assert.ok(bpla2Ui.strikeIcon.includes('item_uav_optics.webp'));
  assert.ok(bpla2Ui.strikeTip.includes('ОД 2') && bpla2Ui.strikeTip.includes('6'));
  assert.equal(bpla2Ui.targetInHighlights, true, 'Spotted enemy at (16,7) behind 5-story building must be in БПЛА-2 attack highlights');
  assert.equal(bpla2Ui.rangeZone.active, true);
  assert.ok(bpla2Ui.rangeZone.perimeterEdges > 10 && bpla2Ui.rangeZone.targetBracketsCount >= 1);

  await page.screenshot({ path: path.join(REFS_DIR, 'fin5_bpla2_bottom_bar_and_strike_range_d3d11.png') });

  // =========================================================================
  // 2. БПЛА-2 (`fpv_fiber`) AERIAL STRIKE OVER 5-STORY BUILDING & IMPACT SYNC
  // =========================================================================
  const strikeResult = await page.evaluate(() => {
    const S = L.state;
    const enemy = S.units.find((u) => u && u.uid === window.__bpla2TargetUid);
    const targetHpBefore = enemy.hp;

    // Pause background RAF so we step deterministically through rooftop flight -> terminal dive -> contact blast!
    L._bgPaused = true;
    if (L.rafId) {
      cancelAnimationFrame(L.rafId);
      L.rafId = null;
    }
    window.__stepSim = (dtMs = 16) => {
      const step = Math.max(0.5, dtMs);
      L.renderer._lastFrameMs = performance.now() - step;
      L.renderer.render(L.state, L.uiState || {});
    };

    // Execute strike on (16, 7) behind 5-story `east_front_ruin`!
    L._handleMapClick(16, 7, 1520, 380);
    window.__stepSim(12);

    const hpHeldDuringFlight = Boolean(L.uiState.visualHpOverrides?.get?.(enemy.uid)?.holdPreImpact);

    // Step until terminal dive right above the target (`p ~ 0.86..0.92`) to verify roof clearance,
    // then frame a dramatic aerial 3/4 view over `east_front_ruin` roof onto (16, 7) right at impact!
    for (let i = 0; i < 160; i++) {
      window.__stepSim(16);
      const pNow = R._lastFpvStrikeTelemetry?.p || 0;
      if (pNow >= 0.84) break;
    }
    const telDive = { ...(R._lastFpvStrikeTelemetry || {}) };

    // Frame clean 3/4 elevated view showing `east_front_ruin` 5-story roof, diving fiber-FPV drone + fiber thread / contact blast on (16, 7) -> world (33.0, 0.9, 15.0)
    R._debugCameraPoseOverride = {
      eye: [26.8, 12.6, 22.8],
      look: [33.0, 3.2, 15.2],
      fov: 44
    };
    // Step right to contact detonation + 18ms so cumulative shaped-charge blast, dust ring & `-HP` floater fire on target!
    for (let i = 0; i < 60; i++) {
      window.__stepSim(14);
      if (R._lastFpvStrikeTelemetry?.impactTriggered) break;
    }
    window.__stepSim(16);

    const telImpact = { ...(R._lastFpvStrikeTelemetry || {}) };
    const targetHpAfter = enemy.hp;
    const hpHoldReleased = !Boolean(L.uiState.visualHpOverrides?.has?.(enemy.uid));
    return {
      targetHpBefore,
      targetHpAfter,
      hpHeldDuringFlight,
      hpHoldReleased,
      telDive,
      telImpact
    };
  });

  console.log('[BPLA2_OVER_BUILDING_STRIKE]', strikeResult);
  await page.screenshot({ path: path.join(REFS_DIR, 'fin5_bpla2_flight_and_impact_d3d11.png') });

  assert.equal(strikeResult.hpHeldDuringFlight, true, 'Enemy visual HP must be held until FPV contact frame');
  assert.ok(strikeResult.targetHpAfter < strikeResult.targetHpBefore,
    `Expected targetHpAfter (${strikeResult.targetHpAfter}) < targetHpBefore (${strikeResult.targetHpBefore})`);
  assert.equal(strikeResult.telImpact.overRoofRoute, true, 'БПЛА-2 flight over east_front_ruin must use over-roof trajectory');
  assert.equal(strikeResult.telImpact.buildingClipFrames, 0, `Expected buildingClipFrames=0, got ${strikeResult.telImpact.buildingClipFrames}`);
  assert.equal(strikeResult.telImpact.impactTriggered, true, 'FPV contact detonation must trigger');
  assert.equal(strikeResult.hpHoldReleased, true, 'Visual HP hold must release strictly on contact');

  // =========================================================================
  // 3. SQUADCAM Ф-1 GRENADE THROW & 3.0s POST-BLAST ROTATION CLEAN-LENS AUDIT
  // =========================================================================
  const grenadeSetup = await page.evaluate(() => {
    R._debugCameraPoseOverride = null;
    // Settle residual FPV smoke for 1.5s before SquadCam grenade test
    for (let i = 0; i < 90; i++) window.__stepSim(16);
    R.camera.clearShake?.();

    const S = L.state;
    const ass = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    if (!ass) throw new Error('Player Assault squad not found');

    // Place Assault squad at (4, 10) right next to 5-story `front_left_6x2` (x=1..6, y=8..9)
    // and spotted enemy infantry at (5, 10) (distance 1 <= grenade range 2, directly bordering building (5, 9)!)
    for (const u of S.units) {
      if (u && u.alive && u.uid !== ass.uid && ((u.x === 4 && u.y === 10) || (u.x === 5 && u.y === 10))) {
        u.x = 1;
        u.y = 12;
      }
    }
    ass.x = 4;
    ass.y = 10;
    ass.ap = 5;
    ass.acted = false;
    ass.attacked = false;
    ass.grenadeAmmo = 2;
    ass.maxGrenadeAmmo = 2;

    const enemyInf = S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'))
      || S.units.find((u) => u && u.alive && u.team === 'enemy');
    enemyInf.x = 5;
    enemyInf.y = 10;
    enemyInf.hp = 100;
    enemyInf.maxHp = 100;
    enemyInf.spotted = true;
    if (enemyInf.concealedFor) enemyInf.concealedFor.player = false;
    if (S.fog?.player?.[10]) S.fog.player[10][5] = 0;

    // Clear any prior facade scars so we measure strictly what Ф-1 grenade spawns
    if (Array.isArray(R._facadeScars)) {
      for (const fs of R._facadeScars) {
        fs.active = false;
        fs.bRec = null;
      }
    }

    L.selectUnitById(ass.uid, { noCamera: false, silent: true });
    if (!L.isSquadCamActive()) {
      L.toggleSquadCam();
    }
    // Settle SquadCam entry transition
    for (let i = 0; i < 45; i++) window.__stepSim(16);

    // Arm Slot 2 `Ф-1` Grenade and throw at (5, 10)
    L.setAssaultWeaponMode('grenade');
    window.__stepSim(16);
    const hpBefore = enemyInf.hp;
    R._stage4BTelemetry.grenadeDetonated = false;
    L._handleMapClick(5, 10, 960, 520);

    // Step through 0.94s grenade flight until detonation
    let detFrame = -1;
    for (let f = 0; f < 90; f++) {
      window.__stepSim(16);
      if (R._stage4BTelemetry?.grenadeDetonated) {
        detFrame = f;
        break;
      }
    }
    return {
      inSquadCam: L.isSquadCamActive(),
      detFrame,
      grenadeDetonated: Boolean(R._stage4BTelemetry?.grenadeDetonated),
      hpBefore,
      hpAfterDetonation: enemyInf.hp,
      facadeScarsAfterGrenade: R.getBattleScarsStats?.()?.facadeScars || 0
    };
  });

  console.log('[SQUADCAM_F1_DETONATION]', grenadeSetup);
  assert.equal(grenadeSetup.inSquadCam, true, 'Must be in SquadCam during Ф-1 grenade test');
  assert.equal(grenadeSetup.grenadeDetonated, true, 'Ф-1 grenade must detonate');
  assert.ok(grenadeSetup.hpAfterDetonation < grenadeSetup.hpBefore, 'Ф-1 grenade must deal damage on detonation');
  assert.equal(grenadeSetup.facadeScarsAfterGrenade, 0, 'Ф-1 hand grenade must NOT spawn persistent mid-air 3D facade breach chunks');

  // Advance 2.0s post-detonation while rotating SquadCam across the blast zone & adjacent building facade, auditing every frame!
  const post2sAudit = await page.evaluate(() => {
    let anyNearBlocking = false;
    let peakAreaPct = 0;
    const baseYaw = R._squadCam?.orbitYaw ?? R.camera?.yaw ?? 0;
    // 125 frames * 16ms = 2000ms (2.0s post-detonation)
    for (let f = 0; f < 125; f++) {
      if (R._squadCam) {
        R._squadCam.manualYawActive = true;
        R._squadCam.orbitYaw = baseYaw + Math.sin((f / 125) * Math.PI * 1.4) * 0.48;
      }
      window.__stepSim(16);
      const aud = R.getPostBlastDebrisAudit3D();
      if (aud.nearCameraBlockingArtifact) anyNearBlocking = true;
      if (aud.maxFragmentScreenAreaPct > peakAreaPct) peakAreaPct = aud.maxFragmentScreenAreaPct;
    }
    const at2s = R.getPostBlastDebrisAudit3D();
    return {
      anyNearBlocking0to2s: anyNearBlocking,
      peakAreaPct0to2s: peakAreaPct,
      at2s
    };
  });

  await page.screenshot({ path: path.join(REFS_DIR, 'fin5_squadcam_post_grenade_clean_lens_d3d11.png') });

  // Advance final +1.0s (to 3.0s post-detonation) with continued camera rotation, then restore live RAF to measure SquadCam p95FrameMs!
  const post3sAndPerf = await page.evaluate(async () => {
    let anyNearBlocking2to3s = false;
    let maxFloatingAfter2s = 0;
    const baseYaw = R._squadCam?.orbitYaw ?? 0;
    for (let f = 0; f < 65; f++) {
      if (R._squadCam) {
        R._squadCam.orbitYaw = baseYaw - Math.sin((f / 65) * Math.PI) * 0.42;
      }
      window.__stepSim(16);
      const aud = R.getPostBlastDebrisAudit3D();
      if (aud.nearCameraBlockingArtifact) anyNearBlocking2to3s = true;
      if (aud.activeFloatingDebrisCount > maxFloatingAfter2s) {
        maxFloatingAfter2s = aud.activeFloatingDebrisCount;
      }
    }
    const at3s = R.getPostBlastDebrisAudit3D();

    // Resume live browser RAF loop for honest real-time frame timing in SquadCam
    L._bgPaused = false;
    L._startLoop?.();
    if (!L.rafId && typeof L.loop === 'function') {
      L.rafId = requestAnimationFrame(L.loop.bind(L));
    }
    await window.__measureFrames(25);
    const perfSquadCam = await window.__measureFrames(90);

    return {
      anyNearBlocking2to3s,
      maxFloatingAfter2s,
      at3s,
      perfSquadCam
    };
  });

  console.log('[SQUADCAM_POST_GRENADE_AUDIT]', { post2sAudit, post3sAndPerf });
  const activeFloatingDebrisAfter2s = Math.max(
    post2sAudit.at2s.activeFloatingDebrisCount,
    post3sAndPerf.maxFloatingAfter2s,
    post3sAndPerf.at3s.activeFloatingDebrisCount
  );
  const nearCameraBlockingArtifact = Boolean(
    post2sAudit.anyNearBlocking0to2s ||
    post3sAndPerf.anyNearBlocking2to3s ||
    post2sAudit.at2s.nearCameraBlockingArtifact ||
    post3sAndPerf.at3s.nearCameraBlockingArtifact
  );

  assert.equal(activeFloatingDebrisAfter2s, 0, `Expected activeFloatingDebrisAfter2s === 0, got ${activeFloatingDebrisAfter2s}`);
  assert.equal(nearCameraBlockingArtifact, false, 'nearCameraBlockingArtifact must be false across entire 0..3.0s SquadCam rotation');
  assert.ok(post2sAudit.peakAreaPct0to2s <= 1.2, `Fragment screen area ${post2sAudit.peakAreaPct0to2s}% > 1.2%`);
  assert.ok(post3sAndPerf.perfSquadCam.p95FrameMs <= 16.8, `SquadCam p95FrameMs=${post3sAndPerf.perfSquadCam.p95FrameMs} > 16.8`);
  assert.equal(errors.length, 0, `Console/Page errors encountered: ${JSON.stringify(errors)}`);

  console.log('[PASS] verify_fpv_strike_and_grenade_clean_squadcam_d3d11: ALL GATES GREEN');
} finally {
  await browser?.close();
  server.close();
}

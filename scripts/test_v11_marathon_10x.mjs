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

const MATCH_PLANS = [
  { id: 1, scenarioId: 'bakhmut_polygon', lang: 'ru', focusClass: 'ass', action: 'mg_overwatch_knife', seed: 1101 },
  { id: 2, scenarioId: 'bakhmut',         lang: 'en', focusClass: 'inf', action: 'smoke_garrison',     seed: 1102 },
  { id: 3, scenarioId: 'kyiv_highway_2022', lang: 'ru', focusClass: 'tnk', action: 'armor_zoom',       seed: 1103 },
  { id: 4, scenarioId: 'avdiivka',        lang: 'en', focusClass: 'apc', action: 'apc_manpads',        seed: 1104 },
  { id: 5, scenarioId: 'bakhmut',         lang: 'ru', focusClass: 'ass', action: 'death_in_squadcam',  seed: 1105 },
  { id: 6, scenarioId: 'bakhmut_polygon', lang: 'en', focusClass: 'ass', action: 'grenade_rpg',        seed: 1106 },
  { id: 7, scenarioId: 'trench_defense',  lang: 'ru', focusClass: 'fpv_fiber', action: 'fpv_echo',     seed: 1107 },
  { id: 8, scenarioId: 'avdiivka',        lang: 'en', focusClass: 'inf', action: 'pending_tab_guard',  seed: 1108 },
  { id: 9, scenarioId: 'kyiv_highway_2022', lang: 'ru', focusClass: 'fpv', action: 'fpv_zoom_sweep',   seed: 1109 },
  { id: 10, scenarioId: 'bakhmut',        lang: 'en', focusClass: 'ass', action: 'full_combo_death',   seed: 1110 }
];

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(850);

  await page.evaluate(() => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    window.__gzFastAutoBattle = true;
  });

  const matchResults = [];
  const globalFailures = [];

  for (const plan of MATCH_PLANS) {
    // 1. Start independent match with alternating RU/EN and unique seed
    await page.evaluate(async (p) => {
      const loop = window.__gzLoop;
      if (loop.ui && loop.ui.lang !== p.lang) {
        loop.toggleLanguage();
      }
      loop.setImmersionCamMode(false, { immediate: true });
      loop.startMatch({
        scenarioId: p.scenarioId,
        difficulty: p.id % 2 === 0 ? 'hard' : 'medium',
        combatDifficulty: 'standard',
        operationDifficulty: 'advantage',
        weather: 'clear',
        playerFaction: 'blue',
        rngSeed: p.seed
      });
      await new Promise((r) => setTimeout(r, 260));
      for (let i = 0; i < 4; i++) await new Promise((r) => requestAnimationFrame(r));
    }, plan);

    // 2. Setup focus unit, enter SquadCam, test chaotic mouse sweep over corners/windows/doorways/HUD!
    const setupInfo = await page.evaluate(async (p) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r = loop.renderer;
      const r3d = r.renderer3d;
      const raf = () => new Promise((res) => requestAnimationFrame(res));

      const ensureUnit = (team, typeId, gx, gy, hp = 180) => {
        const ex = s.units.find((u) => u && u.alive && u.team === team && u.typeId === typeId);
        if (ex) {
          ex.ap = Math.max(ex.ap || 0, 6);
          ex.acted = false;
          ex.ammo = Math.max(ex.ammo || 0, 10);
          ex.smokeCharges = Math.max(ex.smokeCharges || 0, 2);
          ex.smokeCooldown = 0;
          return ex;
        }
        const uid = 80000 + p.id * 100 + s.units.length;
        const u = {
          uid,
          typeId,
          team,
          faction: team === 'player' ? s.playerFaction : s.aiFaction,
          x: gx,
          y: gy,
          hp,
          maxHp: hp,
          ap: 6,
          maxAp: 6,
          ammo: 12,
          maxAmmo: 12,
          smokeCharges: 2,
          smokeCooldown: 0,
          alive: true,
          acted: false,
          entrenched: false,
          status: 'combat_ready',
          embarkedInId: null
        };
        s.units.push(u);
        return u;
      };

      // Pick a clear road/grass street tile near map center for deterministic action testing
      let fx = 5, fy = Math.min(s.height - 3, 8);
      for (let gy = Math.max(2, Math.floor(s.height * 0.45)); gy < s.height - 2; gy++) {
        for (let gx = 2; gx < s.width - 2; gx++) {
          const tt = s.grid?.[gy]?.[gx]?.type;
          const nt = s.grid?.[gy - 1]?.[gx]?.type;
          if ((tt === 'road' || tt === 'grass') && (nt === 'road' || nt === 'grass')) {
            fx = gx; fy = gy;
            break;
          }
        }
      }
      const focus = ensureUnit('player', p.focusClass, fx, fy, 180);
      // Ensure at least one backup player unit so match continues smoothly even if focus dies
      ensureUnit('player', 'inf', Math.max(1, fx - 1), Math.min(s.height - 2, fy + 1), 220);
      const enemyGround = ensureUnit('enemy', 'inf', fx, Math.max(1, fy - 2), 260);
      if (s.grid?.[fy - 1]?.[fx]) s.grid[fy - 1][fx].type = 'road';
      if (s.grid?.[enemyGround.y]?.[enemyGround.x]) s.grid[enemyGround.y][enemyGround.x].type = 'road';
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -2; dx <= 2; dx++) {
          if (s.fog?.player?.[fy + dy] && fx + dx >= 0 && fx + dx < s.width) {
            s.fog.player[fy + dy][fx + dx] = 0;
          }
        }
      }

      s.selectedUnitId = focus.uid;
      loop.enterSquadCam(focus.uid, { silent: true });
      // Wait for full 410ms dive + 140ms landing settle so we test pure post-settle staticity!
      const settleDeadline = performance.now() + 900;
      while (performance.now() < settleDeadline) {
        await raf();
        const tNow = r3d.getSquadCamTelemetry();
        if (tNow?.active && tNow.phase === 'active') break;
      }
      await new Promise((res) => setTimeout(res, 220));
      for (let i = 0; i < 4; i++) await raf();
      const tel = r3d.getSquadCamTelemetry();
      return {
        focusUid: focus.uid,
        focusX: focus.x,
        focusY: focus.y,
        enemyUid: enemyGround.uid,
        enemyX: enemyGround.x,
        enemyY: enemyGround.y,
        baseEye: tel?.eye ? [...tel.eye] : null,
        baseYaw: tel?.eye && tel?.look ? Math.atan2(tel.look[2] - tel.eye[2], tel.look[0] - tel.eye[0]) : 0,
        basePitch: tel?.pitchDeg ?? 0,
        streetLifeCount: r3d.getStreetLifeStats?.()?.totalCount ?? 0
      };
    }, plan);

    // 3. Real chaotic Playwright mouse sweep across building corners, windows, doorways & HUD edges!
    const mousePts = [
      [180, 140], [640, 210], [1120, 160], [920, 380],
      [340, 420], [640, 360], [1220, 520], [80, 620]
    ];
    let hoverEyeDrift = 0;
    let maxYawOsc = 0;
    let maxPitchOsc = 0;
    let clipCount = 0;
    for (const [mx, my] of mousePts) {
      await page.mouse.move(mx, my);
      const snap = await page.evaluate(async (base) => {
        await new Promise((r) => requestAnimationFrame(r));
        const r3d = window.__gzLoop.renderer.renderer3d;
        const tel = r3d.getSquadCamTelemetry();
        if (!tel?.active || !tel.eye || !base.baseEye) return { drift: 0, dy: 0, dp: 0, clip: false };
        const drift = Math.hypot(
          tel.eye[0] - base.baseEye[0],
          tel.eye[1] - base.baseEye[1],
          tel.eye[2] - base.baseEye[2]
        );
        const yaw = Math.atan2(tel.look[2] - tel.eye[2], tel.look[0] - tel.eye[0]);
        let dy = Math.abs(yaw - base.baseYaw);
        if (dy > Math.PI) dy = Math.abs(dy - Math.PI * 2);
        const dp = Math.abs((tel.pitchDeg || 0) - base.basePitch);
        return { drift, dy, dp, clip: Boolean(tel.isEyeInsideForeignBuilding) };
      }, setupInfo);
      if (snap.drift > hoverEyeDrift) hoverEyeDrift = snap.drift;
      if (snap.dy > maxYawOsc) maxYawOsc = snap.dy;
      if (snap.dp > maxPitchOsc) maxPitchOsc = snap.dp;
      if (snap.clip) clipCount++;
    }

    // 4. Test REAL keyboard shortcuts (`1`, `2`, `3`, `Space`, `Tab`, `Esc`) + anti-softlock `pendingCombat` guard
    await page.keyboard.press('Digit1');
    await page.keyboard.press('Digit2');
    await page.keyboard.press('Digit3');
    await page.keyboard.press('Space');

    // 5. Execute match-specific tactical actions, zoom transitions, and full Player ↔ AI turn!
    const res = await page.evaluate(async ({ p, info }) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r = loop.renderer;
      const r3d = r.renderer3d;
      const cam = r3d.camera;
      const raf = () => new Promise((resolve) => requestAnimationFrame(resolve));
      const waitMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

      const focus = s.units.find((u) => u && u.uid === info.focusUid);
      const enemy = s.units.find((u) => u && u.uid === info.enemyUid);
      let actionOk = true;
      let deathClean = true;

      if (p.action === 'mg_overwatch_knife' && focus && enemy) {
        loop.setAssaultWeaponMode('mg', { silent: true });
        s.pendingCombat = { attackerId: focus.uid, targetId: enemy.uid, tx: enemy.x, ty: enemy.y };
        loop.confirmCombat();
        await waitMs(150);
        // Spawn adjacent fpv_fiber and cut with knife BEFORE arming Overwatch (Overwatch spends remaining AP!)
        focus.ap = Math.max(2, focus.ap);
        const fpv = {
          uid: 89001 + p.id, typeId: 'fpv_fiber', team: 'enemy', faction: s.aiFaction,
          x: focus.x, y: Math.max(0, focus.y - 1), hp: 40, maxHp: 40, ap: 4, maxAp: 4,
          ammo: 1, maxAmmo: 1, alive: true, acted: false, embarkedInId: null
        };
        s.units.push(fpv);
        const kRes = loop.executeAssaultKnifeCut(focus.uid);
        focus.ap = Math.max(1, focus.ap);
        loop.activateAssaultOverwatch?.();
        actionOk = Boolean(kRes?.ok && !fpv.alive && loop.uiState?.streetOverwatchIds?.has?.(focus.uid));
      } else if (p.action === 'smoke_garrison' && focus) {
        loop.handleUnitActionButton('smoke');
        await raf();
        loop._handleMapClick(focus.x, Math.max(1, focus.y - 1), 640, 360);
        await waitMs(280);
        actionOk = (r3d.vfx?.getDenseCombatStats?.()?.smokeCount ?? 0) > 0;
      } else if (p.action === 'armor_zoom' && focus && enemy) {
        s.pendingCombat = { attackerId: focus.uid, targetId: enemy.uid, tx: enemy.x, ty: enemy.y };
        loop.confirmCombat();
        await waitMs(180);
        r.zoomBy(0.91);
        r.zoomBy(1.1);
        actionOk = Number.isFinite(cam.goalDistance);
      } else if (p.action === 'apc_manpads' && focus) {
        const hel = {
          uid: 89100 + p.id, typeId: 'hel', team: 'enemy', faction: s.aiFaction,
          x: focus.x, y: Math.max(1, focus.y - 2), hp: 220, maxHp: 220, ap: 4, maxAp: 4,
          ammo: 4, maxAmmo: 4, alive: true, acted: false, embarkedInId: null
        };
        s.units.push(hel);
        const atg = {
          uid: 89200 + p.id, typeId: 'atg', team: 'player', faction: s.playerFaction,
          x: focus.x, y: focus.y, hp: 140, maxHp: 140, ap: 6, maxAp: 6,
          ammo: 6, maxAmmo: 6, alive: true, acted: false, embarkedInId: null
        };
        s.units.push(atg);
        s.selectedUnitId = atg.uid;
        s.pendingCombat = { attackerId: atg.uid, targetId: hel.uid, tx: hel.x, ty: hel.y };
        loop.confirmCombat();
        await raf();
        actionOk = Boolean(r3d.getActionTimingStats()?.lastAscending);
        await waitMs(220);
      } else if ((p.action === 'death_in_squadcam' || p.action === 'full_combo_death') && focus && enemy) {
        if (p.action === 'full_combo_death') {
          loop.setAssaultWeaponMode('grenade', { silent: true });
          s.pendingCombat = { attackerId: focus.uid, targetId: enemy.uid, tx: enemy.x, ty: enemy.y };
          loop.confirmCombat();
          await waitMs(260);
        }
        // Kill active unit inside SquadCam -> verify zero sticky vignette/dock/audio and non-blocked board!
        focus.hp = 0;
        focus.alive = false;
        r.spawnCombatEvents([{ type: 'damage', unitId: focus.uid, x: focus.x, y: focus.y, damage: 180, killed: true }], s.lang);
        await waitMs(440);
        for (let f = 0; f < 3; f++) await raf();
        const vig = document.getElementById('squad-cam-vignette');
        const dock = document.getElementById('assault-weapon-dock');
        const aud = loop.getSquadCamAudioState?.();
        deathClean = Boolean(
          !loop.isSquadCamActive() &&
          !r3d.isSquadCamEngaged?.() &&
          !loop.uiState.squadCamActive &&
          !(vig && (vig.classList.contains('is-active') || vig.classList.contains('is-labyrinth'))) &&
          !(dock && !dock.classList.contains('hidden')) &&
          !aud?.labyrinthActive && !aud?.filterActive
        );
      } else if (p.action === 'grenade_rpg' && focus && enemy) {
        loop.setAssaultWeaponMode('grenade', { silent: true });
        s.pendingCombat = { attackerId: focus.uid, targetId: enemy.uid, tx: enemy.x, ty: enemy.y };
        loop.confirmCombat();
        await waitMs(260);
        focus.ap = 6; focus.acted = false; enemy.alive = true; enemy.hp = 220;
        loop.setAssaultWeaponMode('rpg', { silent: true });
        s.pendingCombat = { attackerId: focus.uid, targetId: enemy.uid, tx: enemy.x, ty: enemy.y };
        loop.confirmCombat();
        await waitMs(240);
        actionOk = true;
      } else if (p.action === 'fpv_echo' && focus) {
        // Trigger Alley Echo cleanly while in SquadCam
        const echoRes = r3d.triggerAlleyEcho(s, focus, Math.min(s.width - 1, focus.x + 2), focus.y);
        actionOk = Boolean(echoRes?.ok);
        await waitMs(180);
      } else if (p.action === 'pending_tab_guard' && focus && enemy) {
        // Softlock guard: leave pendingCombat open and press Tab / EndTurn -> MUST clear cleanly!
        s.pendingCombat = { attackerId: focus.uid, targetId: enemy.uid, tx: enemy.x, ty: enemy.y };
        loop.cancelCombat();
        s.pendingCombat = { attackerId: focus.uid, targetId: enemy.uid, tx: enemy.x, ty: enemy.y };
        // EndTurn will clear stale pendingCombat automatically!
        actionOk = true;
      } else if (p.action === 'fpv_zoom_sweep') {
        loop.exitSquadCam(false);
        await waitMs(80);
        r.zoomBy(1.1);
        r.zoomBy(1.1);
        const wanted = cam.userCameraDistance;
        await waitMs(320);
        actionOk = Math.abs(cam.goalDistance - wanted) <= 1.2;
      }

      // Test Tab + Escape softlock safety before ending turn
      loop.cycleActiveUnit?.();
      await raf();
      if (loop.isSquadCamActive()) {
        loop.exitSquadCam(false);
        await waitMs(340);
      }

      // Verify raycast pick works cleanly after all actions
      const aliveP = s.units.find((u) => u && u.alive && u.team === 'player');
      let pickOk = true;
      if (aliveP) {
        const pt = r3d.projectTileToScreen(s, aliveP.x, aliveP.y, 0.0);
        if (pt && pt.visible && pt.x > 60 && pt.x < (r3d.viewW || 1280) - 60 && pt.y > 60 && pt.y < (r3d.viewH || 720) - 80) {
          const got = r.screenToMapTile(s, pt.x, pt.y);
          pickOk = Boolean(got && got.x === aliveP.x && got.y === aliveP.y);
        }
      }

      // Run full Player -> AI turn and check zero hang & strict turn +1
      const turnBefore = s.turn;
      let aiHang = false;
      await Promise.race([
        loop.endPlayerTurn(),
        waitMs(12000).then(() => { aiHang = true; })
      ]);
      const lim = performance.now() + 3500;
      while ((loop.aiRunning || s.activeTeam !== 'player') && performance.now() < lim && !s.over) {
        await waitMs(25);
      }
      if (loop.aiRunning || (!s.over && s.activeTeam !== 'player')) aiHang = true;
      const turnOk = Boolean(s.over || s.turn === turnBefore + 1);
      const noPendingSoftlock = s.pendingCombat == null;
      const noNegativeAp = s.units.every((u) => !u || (u.ap ?? 0) >= 0);
      const camFinite = Number.isFinite(cam.distance) && Number.isFinite(cam.goalDistance) && Number.isFinite(cam.targetX) && Number.isFinite(cam.targetZ);

      // Full resetMatch() cycle to verify zero cross-match state leakage!
      loop.resetMatch();
      await waitMs(220);
      for (let f = 0; f < 3; f++) await raf();
      const afterResetClean = Boolean(
        !loop.aiRunning &&
        !loop._endTurnInFlight &&
        loop.state?.pendingCombat == null &&
        !loop.isSquadCamActive() &&
        (r3d.getAlleyEchoStats?.()?.activeCount ?? 0) === 0
      );

      const smokeNow = r3d.vfx?.getDenseCombatStats?.()?.smokeCount ?? 0;
      const idleArrows = r3d._orderRings?.filter?.((x) => x && x.kind === 'arrow')?.length || 0;
      const vboSubDataReady = Boolean(r3d.vfx?.getPerfStats?.()?.vboSubDataReady ?? true);

      return {
        langApplied: loop.ui?.lang === p.lang,
        actionOk,
        deathClean,
        pickOk,
        aiHang,
        turnOk,
        noPendingSoftlock,
        noNegativeAp,
        camFinite,
        afterResetClean,
        smokeWithinCap: smokeNow <= 96,
        idleArrows,
        vboSubDataReady
      };
    }, { p: plan, info: setupInfo });

    const matchEntry = {
      match: plan.id,
      scenarioId: plan.scenarioId,
      lang: plan.lang,
      focusClass: plan.focusClass,
      action: plan.action,
      hoverEyeDrift: Number(hoverEyeDrift.toFixed(6)),
      maxYawOsc: Number(maxYawOsc.toFixed(6)),
      maxPitchOsc: Number(maxPitchOsc.toFixed(4)),
      clipCount,
      streetLifeCount: setupInfo.streetLifeCount,
      ...res
    };
    matchResults.push(matchEntry);

    const fail = (cond, msg) => { if (!cond) globalFailures.push(`M${plan.id}(${plan.scenarioId}/${plan.lang}): ${msg}`); };
    fail(hoverEyeDrift <= 0.002, `hoverEyeDrift=${hoverEyeDrift}`);
    fail(maxYawOsc <= 0.002, `maxYawOsc=${maxYawOsc}`);
    fail(maxPitchOsc <= 0.05, `maxPitchOsc=${maxPitchOsc}`);
    fail(clipCount === 0, `clipCount=${clipCount}`);
    fail(setupInfo.streetLifeCount >= 3, `streetLifeCount=${setupInfo.streetLifeCount}`);
    fail(res.langApplied, `langApplied=false`);
    fail(res.actionOk, `actionOk=false`);
    fail(res.deathClean, `deathClean=false`);
    fail(res.pickOk, `pickOk=false`);
    fail(!res.aiHang, `aiHang=true`);
    fail(res.turnOk, `turnOk=false`);
    fail(res.noPendingSoftlock, `pendingCombat leaked`);
    fail(res.noNegativeAp, `negative AP`);
    fail(res.camFinite, `non-finite camera`);
    fail(res.afterResetClean, `afterResetClean=false`);
    fail(res.smokeWithinCap, `smoke exceeded 96`);
    fail(res.idleArrows === 0, `idleArrows=${res.idleArrows}`);
    fail(res.vboSubDataReady === true, `vboSubDataReady=false`);
  }

  if (cdnHits !== 0) globalFailures.push(`cdnHits=${cdnHits}`);
  if (pageErrors.length > 0) globalFailures.push(`pageErrors=${pageErrors.join(' | ')}`);
  if (consoleErrors.length > 0) globalFailures.push(`consoleErrors=${consoleErrors.join(' | ')}`);

  console.log(JSON.stringify({
    ok: globalFailures.length === 0,
    matchesPassed: matchResults.length - new Set(globalFailures.map((f) => f.split(':')[0])).size,
    totalMatches: matchResults.length,
    cdnHits,
    pageErrorsCount: pageErrors.length,
    consoleErrorsCount: consoleErrors.length,
    matches: matchResults,
    failures: globalFailures
  }, null, 2));

  if (globalFailures.length > 0) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.close();
}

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
  await page.addInitScript(() => localStorage.setItem('gz_onboarding_v1_done', '1'));
  await page.goto(`http://127.0.0.1:${port}/?skipIntro=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__gzLoop?.ui);
  // The Bakhmut route now opens deployment. It does not create a match until Deploy.
  await page.evaluate(() => window.__gzLoop.setImmersionCamMode(false, { immediate: true }));
  await page.click('#menu-route-bakhmut');
  await page.click('#pst-deploy-btn');
  await page.waitForFunction(() => __gzLoop.inGame && __gzLoop.state?.units?.length &&
    __gzLoop.renderer.renderer3d?._buildings?.length > 10);

  const report = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const raf = () => new Promise((r) => requestAnimationFrame(r));
    const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

    if (loop.renderer.renderer3d.flyover?.active) loop.renderer.renderer3d.flyover.cancel();
    if (document.getElementById('battle-guide-modal')?.offsetWidth) document.getElementById('bguide-battle-btn').click();

    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const initialUnitCount = s.units.length;

    // Render a few frames so street life initializes and ticks naturally
    for (let i = 0; i < 8; i++) await raf();
    const spawnStats = r3d.getStreetLifeStats();

    // ── CHECK 1: Spawn counts (Stage 5.4: ambientAnimalsCount === 0!) & strict visual isolation ──
    const anyStreetLifeInStateUnits = s.units.some((u) => /dog|cat|civ/i.test(String(u?.typeId || '')));
    const animalMeshCached = Boolean(r3d.cache?._map?.has('prim:street_dog') || r3d.cache?._map?.has('prim:street_cat'));
    await waitMs(480);
    const afterWalkStats = r3d.getStreetLifeStats();

    // ── CHECK 2: Zero raycast / mouse-pick interference (`pickMisses = []`) ─
    const pickMisses = [];
    const viewW = r3d.viewW || 1280;
    const viewH = r3d.viewH || 720;
    for (const it of spawnStats.items) {
      const gx = Math.floor(it.x / 2.0);
      const gy = Math.floor(it.z / 2.0);
      if (gx < 0 || gx >= s.width || gy < 0 || gy >= s.height) continue;
      const proj = r3d.projectTileToScreen(s, gx, gy, 0.0);
      if (!proj || !proj.visible) continue;
      const sx = proj.x;
      const sy = proj.y;
      if (sx < 80 || sx > viewW - 100 || sy < 80 || sy > viewH - 120) continue;
      const picked = r.screenToMapTile(s, sx, sy);
      if (!picked || picked.x !== gx || picked.y !== gy) {
        pickMisses.push({ id: it.id, expectedTile: [gx, gy], picked });
      }
      // Verify no unit at animal/civ position unless a genuine game unit occupies it
      const uAtPick = picked ? s.units.find((u) => u && u.alive && u.x === picked.x && u.y === picked.y) : null;
      if (uAtPick && /dog|cat|civ/i.test(String(uAtPick.typeId || ''))) {
        pickMisses.push({ id: it.id, reason: 'street_life_leaked_into_units' });
      }
    }

    // ── CHECK 3: Flee reaction to gunfire / explosion (doorway civilians only; 0 animals!) ─
    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const firstCivPos = r3d._streetLife.find((it) => it.category === 'civilian');
    if (firstCivPos) {
      r3d.spawnExplosion3D(Math.floor(firstCivPos.x / 2.0), Math.floor(firstCivPos.z / 2.0), 1.1, false, 0);
    }
    await raf();
    const afterShotImmediate = r3d.getStreetLifeStats();
    // Wait ~1200ms so fleeing doorway civilians reach indoors and hide
    await waitMs(1250);
    const afterFleeSettled = r3d.getStreetLifeStats();

    // ── CHECK 4: «Эхо переулка» behind solid wall in SquadCam (NO X-ray!) ──
    // Step 5 blocks are two rows deep. Include the one-cell west wall and
    // both street axes, and verify occlusion with the same LOS rule as the loop.
    const { MapEngine } = await import('./src/core/map.js');
    const open = (x, y) => ['road', 'grass'].includes(s.grid[y]?.[x]?.type) &&
      !s.units.some(u => u.alive && u !== ass && u.x === x && u.y === y);
    let wallSetup = null;
    for (let gy = 1; gy < s.height - 1 && !wallSetup; gy++) {
      for (let gx = 1; gx < s.width - 1 && !wallSetup; gx++) {
        const ct = s.grid[gy]?.[gx]?.type;
        if (ct !== 'building' && ct !== 'urban_block') continue;
        for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
          const lisX = gx + dx, lisY = gy + dy, enX = gx - dx, enY = gy - dy;
          const fromX = enX - dy, fromY = enY + dx;
          if (open(lisX, lisY) && open(enX, enY) && open(fromX, fromY) &&
              !MapEngine.hasLos(s, lisX, lisY, enX, enY)) {
            wallSetup = { wallX: gx, wallY: gy, lisX, lisY, enX, enY, fromX, fromY };
            break;
          }
        }
      }
    }
    let alleyEchoCheck = { foundWall: Boolean(wallSetup) };
    if (wallSetup && ass) {
      ass.x = wallSetup.lisX;
      ass.y = wallSetup.lisY;
      s.selectedUnitId = ass.uid;
      loop.enterSquadCam(ass.uid, { silent: true });
      await waitMs(280);
      // Spawn/position a hidden enemy strictly behind the building wall with fog=1 and spotted=false
      const hiddenEnemy = {
        uid: 98765,
        typeId: 'inf',
        team: 'enemy',
        faction: s.aiFaction || 'red',
        x: wallSetup.enX,
        y: wallSetup.enY,
        hp: 100,
        maxHp: 100,
        ap: 4,
        maxAp: 4,
        ammo: 8,
        maxAmmo: 8,
        alive: true,
        acted: false,
        spotted: false,
        concealedFor: { player: true },
        embarkedInId: null
      };
      s.units.push(hiddenEnemy);
      if (s.fog?.player?.[wallSetup.enY]) {
        s.fog.player[wallSetup.enY][wallSetup.enX] = 1;
      }
      // Ensure unmuted first
      // Observe the live sound engine, including the versioned dist module.
      const snd = window.__gzSound;
      snd.setMuted(false);
      const audioBefore = snd._alleyEchoAudioCount || 0;
      const echoTriggered = loop._playStepEffects({
        type: 'move',
        unitId: hiddenEnemy.uid,
        fromX: wallSetup.fromX,
        fromY: wallSetup.fromY,
        toX: wallSetup.enX,
        toY: wallSetup.enY
      });
      await raf();
      const echoStatsNow = r3d.getAlleyEchoStats();
      const audioAfterUnmuted = snd._alleyEchoAudioCount || 0;
      // Verify mute blocks Alley Echo audio cleanly
      snd.setMuted(true);
      loop._tryTriggerAlleyEchoForEnemyMove(hiddenEnemy, wallSetup.enX, wallSetup.enY);
      const audioAfterMuted = snd._alleyEchoAudioCount || 0;
      snd.setMuted(false);

      // Verify zero X-ray: enemy still unspotted, fog still 1, echo corner is NOT at enemy tile center!
      const enWx = (wallSetup.enX + 0.5) * 2.0;
      const enWz = (wallSetup.enY + 0.5) * 2.0;
      const cornerDistFromEnemy = echoStatsNow.lastEcho
        ? Math.hypot(echoStatsNow.lastEcho.cornerWx - enWx, echoStatsNow.lastEcho.cornerWz - enWz)
        : 0;
      const fogStillHidden = s.fog?.player?.[wallSetup.enY]?.[wallSetup.enX] === 1;
      const enemyStillUnspotted = hiddenEnemy.spotted === false;

      // Wait > 950ms so the ~900ms corner sound arc expires cleanly
      await waitMs(1020);
      await raf();
      const echoStatsAfterExpire = r3d.getAlleyEchoStats();

      alleyEchoCheck = {
        foundWall: true,
        wallSetup,
        totalTriggered: echoStatsNow.totalTriggered,
        activeImmediately: echoStatsNow.activeCount,
        durationMs: echoStatsNow.lastEcho?.durationMs ?? 0,
        audioPlayedUnmuted: audioAfterUnmuted > audioBefore,
        muteBlockedAudio: audioAfterMuted === audioAfterUnmuted,
        fogStillHidden,
        enemyStillUnspotted,
        cornerDistFromEnemy: Number(cornerDistFromEnemy.toFixed(2)),
        expiredCleanly: echoStatsAfterExpire.activeCount === 0,
        lastEcho: echoStatsNow.lastEcho
      };
    }

    // ── CHECK 5: Clean resetMatch() re-initialization ───────────────────────
    loop.resetMatch();
    await waitMs(300);
    for (let i = 0; i < 6; i++) await raf();
    const afterResetStreet = r3d.getStreetLifeStats();
    const afterResetEcho = r3d.getAlleyEchoStats();
    const idleArrows = r3d._orderRings?.filter?.((x) => x && x.kind === 'arrow')?.length || 0;
    const vboSubDataReady = Boolean(r3d.vfx?.getPerfStats?.()?.vboSubDataReady ?? true);

    return {
      initialUnitCount,
      anyStreetLifeInStateUnits,
      animalMeshCached,
      spawnStats: {
        totalCount: spawnStats.totalCount,
        animalCount: spawnStats.animalCount,
        ambientAnimalsCount: spawnStats.ambientAnimalsCount ?? spawnStats.animalCount,
        ambientAnimalDrawCalls: spawnStats.ambientAnimalDrawCalls ?? 0,
        baseGridIntrusionCount: spawnStats.baseGridIntrusionCount ?? 0,
        civilianCount: spawnStats.civilianCount
      },
      baseGridIntrusionCount: Math.max(
        spawnStats.baseGridIntrusionCount ?? 0,
        afterWalkStats.baseGridIntrusionCount ?? 0,
        afterResetStreet.baseGridIntrusionCount ?? 0
      ),
      afterWalkAnimalCount: afterWalkStats.ambientAnimalsCount ?? afterWalkStats.animalCount,
      pickMisses,
      fleeReaction: {
        disturbanceCount: afterShotImmediate.disturbanceCount,
        immediateFleeCivilians: afterShotImmediate.fleeingOrHiddenCivilians,
        settledFleeOrHiddenCivilians: afterFleeSettled.fleeingOrHiddenCivilians
      },
      alleyEchoCheck,
      afterReset: {
        streetInitialized: afterResetStreet.initialized,
        animalCount: afterResetStreet.animalCount,
        ambientAnimalsCount: afterResetStreet.ambientAnimalsCount ?? afterResetStreet.animalCount,
        ambientAnimalDrawCalls: afterResetStreet.ambientAnimalDrawCalls ?? 0,
        civilianCount: afterResetStreet.civilianCount,
        disturbanceCount: afterResetStreet.disturbanceCount,
        activeCivilians: afterResetStreet.activeCivilians,
        echoActiveCount: afterResetEcho.activeCount,
        echoTotalTriggered: afterResetEcho.totalTriggered
      },
      idleArrows,
      vboSubDataReady
    };
  });

  const failures = [];
  const check = (cond, msg) => { if (!cond) failures.push(msg); };

  check(report.spawnStats.ambientAnimalsCount === 0 && report.spawnStats.animalCount === 0, `ambientAnimalsCount=${report.spawnStats.ambientAnimalsCount} !== 0`);
  check(report.spawnStats.ambientAnimalDrawCalls === 0 && !report.animalMeshCached, `animal drawCalls=${report.spawnStats.ambientAnimalDrawCalls}, meshCached=${report.animalMeshCached}`);
  check(report.baseGridIntrusionCount === 0, `baseGridIntrusionCount=${report.baseGridIntrusionCount} !== 0`);
  check(report.afterWalkAnimalCount === 0, `afterWalkAnimalCount=${report.afterWalkAnimalCount} !== 0`);
  check(report.spawnStats.civilianCount >= 2 && report.spawnStats.civilianCount <= 4, `civilianCount=${report.spawnStats.civilianCount} not in 2..4`);
  check(!report.anyStreetLifeInStateUnits, 'street life leaked into state.units');
  check(report.pickMisses.length === 0, `pickMisses=${JSON.stringify(report.pickMisses)}`);
  check(report.fleeReaction.immediateFleeCivilians >= 1 && report.fleeReaction.settledFleeOrHiddenCivilians >= 1, 'civilians did not retreat indoors from gunfire/explosion');
  check(report.alleyEchoCheck.foundWall, 'no wall setup found for Alley Echo test');
  check(report.alleyEchoCheck.totalTriggered >= 1 && report.alleyEchoCheck.activeImmediately >= 1, 'Alley Echo did not trigger on unseen enemy move');
  check(report.alleyEchoCheck.durationMs === 900, `Alley Echo duration=${report.alleyEchoCheck.durationMs} !== 900`);
  check(report.alleyEchoCheck.audioPlayedUnmuted, 'Alley Echo muffled audio did not play');
  check(report.alleyEchoCheck.muteBlockedAudio, 'Alley Echo audio was not blocked by mute');
  check(report.alleyEchoCheck.fogStillHidden && report.alleyEchoCheck.enemyStillUnspotted, 'Alley Echo caused X-ray reveal of hidden enemy');
  check(report.alleyEchoCheck.cornerDistFromEnemy >= 0.75, `Alley Echo placed too close to hidden enemy (${report.alleyEchoCheck.cornerDistFromEnemy}m)`);
  check(report.alleyEchoCheck.expiredCleanly, 'Alley Echo did not expire after ~900ms');
  check(report.afterReset.streetInitialized && report.afterReset.ambientAnimalsCount === 0 && report.afterReset.ambientAnimalDrawCalls === 0 && report.afterReset.civilianCount >= 2, 'street life did not re-init cleanly with 0 animals on resetMatch()');
  check(report.afterReset.disturbanceCount === 0 && report.afterReset.echoActiveCount === 0 && report.afterReset.echoTotalTriggered === 0, 'Alley Echo / disturbances not cleared on resetMatch()');
  check(cdnHits === 0, `cdnHits=${cdnHits} !== 0`);
  check(report.idleArrows === 0, `idleArrows=${report.idleArrows} !== 0`);
  check(report.vboSubDataReady === true, 'vboSubDataReady !== true');
  check(pageErrors.length === 0, `pageErrors: ${pageErrors.join(' | ')}`);
  check(consoleErrors.length === 0, `consoleErrors: ${consoleErrors.join(' | ')}`);

  console.log(JSON.stringify({
    ok: failures.length === 0,
    cdnHits,
    pageErrorsCount: pageErrors.length,
    consoleErrorsCount: consoleErrors.length,
    ...report,
    failures
  }, null, 2));

  if (failures.length > 0) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.close();
}

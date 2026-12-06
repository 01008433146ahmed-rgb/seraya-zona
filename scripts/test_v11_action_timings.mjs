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

  // Start bakhmut_polygon and enter SquadCam on an Assault squad inside the quarter
  const boot = await page.evaluate(async () => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    const loop = window.__gzLoop;
    if (!loop) return { ok: false, err: 'no __gzLoop' };
    loop.ui.renderTitleScreen();
    loop.setImmersionCamMode(false, { immediate: true });
    document.getElementById('menu-route-bakhmut')?.click();
    await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
    const s = loop.state;
    const ass = (s.units || []).find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    if (!ass) return { ok: false, err: 'no assault unit' };
    // Place assault squad on open street tile inside the quarter with clear line of sight ahead
    ass.x = 6;
    ass.y = 7;
    ass.ap = 20;
    ass.acted = false;
    ass.ammo = 20;
    ass.smokeCharges = 4;
    ass.smokeCooldown = 0;
    // Ensure street tiles (6,7), (6,6), (6,5) are clear grass/road for deterministic direct-LOS test
    for (let gy = 5; gy <= 7; gy++) {
      if (s.grid?.[gy]?.[6]) {
        s.grid[gy][6].type = 'road';
        s.grid[gy][6].smoke = 0;
      }
      if (s.fog?.[gy]) s.fog[gy][6] = 2;
    }
    // Remove any pre-existing unit sitting on (6,5) or (6,6)
    for (const u of s.units) {
      if (u && u.uid !== ass.uid && u.x === 6 && (u.y === 5 || u.y === 6 || u.y === 7)) {
        u.alive = false;
        u.hp = 0;
      }
    }
    s.selectedUnitId = ass.uid;
    loop.enterSquadCam(ass.uid, { silent: true });
    loop._recomputeHighlights();
    await new Promise((r) => setTimeout(r, 320));
    const tel = loop.renderer?.getSquadCamTelemetry?.();
    return {
      ok: Boolean(tel?.active),
      assUid: ass.uid,
      anchor: tel ? { x: tel.anchorX ?? tel.unitWorldX ?? 0, z: tel.anchorZ ?? tel.unitWorldZ ?? 0, eyeX: tel.eyeX, eyeY: tel.eyeY, eyeZ: tel.eyeZ } : null,
      vboSubDataReady: Boolean(loop.renderer?.renderer3d?.vfx?.getPerfStats?.()?.vboSubDataReady ?? true)
    };
  });

  if (!boot.ok) {
    throw new Error(`Boot failed: ${JSON.stringify(boot)}`);
  }

  const results = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');

    const raf = () => new Promise((r) => requestAnimationFrame(r));
    const waitMs = (ms) => new Promise((r) => setTimeout(r, ms));

    const getAnchor = () => {
      const sc = r3d._squadCam;
      if (!sc || !sc.anchor) return { x: 0, y: 0, z: 0 };
      return { x: sc.anchor[0], y: sc.anchor[1], z: sc.anchor[2] };
    };
    const anchorDist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

    const spawnDummyEnemy = (typeId, gx, gy, hp = 260) => {
      // Reuse or append a clean enemy unit for controlled testing
      const uid = 9000 + Math.floor(Math.random() * 90000);
      const u = {
        uid,
        typeId,
        team: 'enemy',
        faction: s.aiFaction || 'red',
        x: gx,
        y: gy,
        hp,
        maxHp: hp,
        ap: 4,
        maxAp: 4,
        ammo: 10,
        maxAmmo: 10,
        alive: true,
        acted: false,
        entrenched: false,
        status: 'combat_ready',
        embarkedInId: null
      };
      s.units.push(u);
      if (s.fog?.[gy]) s.fog[gy][gx] = 2;
      return u;
    };

    const resetAssForShot = () => {
      ass.x = 6;
      ass.y = 7;
      ass.ap = 20;
      ass.acted = false;
      ass.ammo = 20;
      ass.smokeCharges = 4;
      ass.smokeCooldown = 0;
      for (let gy = 5; gy <= 7; gy++) {
        if (s.grid?.[gy]?.[6]) {
          s.grid[gy][6].type = 'road';
          s.grid[gy][6].smoke = 0;
        }
        if (s.fog?.[gy]) s.fog[gy][6] = 2;
      }
      // Clear previous enemies on the test lane
      for (const u of s.units) {
        if (u && u.team === 'enemy' && u.x === 6 && (u.y === 5 || u.y === 6)) {
          u.alive = false;
          u.hp = 0;
        }
      }
      s.selectedUnitId = ass.uid;
      loop._recomputeHighlights();
    };

    const sampleAnchorDrift = async (baseAnchor, totalMs) => {
      let maxDrift = 0;
      const steps = Math.max(4, Math.ceil(totalMs / 30));
      for (let i = 0; i < steps; i++) {
        await raf();
        const d = anchorDist(baseAnchor, getAnchor());
        if (d > maxDrift) maxDrift = d;
      }
      return maxDrift;
    };

    const report = {};
    let maxSmokeSeen = 0;

    // ── 1. MG (Пулемёт) ─────────────────────────────────────────────────────
    {
      resetAssForShot();
      const target = spawnDummyEnemy('inf', 6, 5, 240);
      loop.setAssaultWeaponMode('mg', { silent: true });
      await raf();
      const baseA = getAnchor();
      const frameBefore = r3d._frameCounter;
      loop.state.pendingCombat = { attackerId: ass.uid, targetId: target.uid, tx: 6, ty: 5 };
      loop.confirmCombat();
      const immediateFxCount = r3d._fx3d.filter((f) => f && (f.assaultSubMode === 'mg_burst' || f.kind === 'tracer')).length;
      const immediateAnimCount = r3d._unitActionAnims.size;
      await raf();
      const after1Raf = r3d.getActionTimingStats();
      const drift = await sampleAnchorDrift(baseA, 220);
      const afterFlight = r3d.getActionTimingStats();
      maxSmokeSeen = Math.max(maxSmokeSeen, afterFlight.smokeCount);
      report.mg = {
        immediateFxCount,
        immediateAnimCount,
        spawnLagFrames: after1Raf.lastSpawnLagFrames,
        firstRenderDelta: after1Raf.lastRenderFrame >= 0 ? (after1Raf.lastRenderFrame - frameBefore) : -1,
        renderedFxFrames: afterFlight.lastRenderedFxFrames,
        preFireDelayMs: r3d._lastFireTiming?.slewMs ?? 0,
        impactDelayMs: afterFlight.lastImpactDelayMs,
        hadActionAnim: afterFlight.lastHadActionAnim,
        anchorDrift: Number(drift.toFixed(6))
      };
    }

    // ── 2. Grenade (Граната) ────────────────────────────────────────────────
    {
      resetAssForShot();
      const target = spawnDummyEnemy('inf', 6, 5, 240);
      loop.setAssaultWeaponMode('grenade', { silent: true });
      await raf();
      const baseA = getAnchor();
      const expBefore = r3d.getExplosionCount();
      loop.state.pendingCombat = { attackerId: ass.uid, targetId: target.uid, tx: 6, ty: 5 };
      loop.confirmCombat();
      const immediateFxCount = r3d._fx3d.filter((f) => f && f.assaultSubMode === 'grenade_lob').length;
      const immediateAnimCount = r3d._unitActionAnims.size;
      await raf();
      const after1Raf = r3d.getActionTimingStats();
      await waitMs(110);
      const midFlightActive = r3d._fx3d.some((f) => f && f.assaultSubMode === 'grenade_lob' && f.elapsed >= 0);
      const drift = await sampleAnchorDrift(baseA, 220);
      const afterFlight = r3d.getActionTimingStats();
      const expAfter = r3d.getExplosionCount();
      maxSmokeSeen = Math.max(maxSmokeSeen, afterFlight.smokeCount);
      report.grenade = {
        immediateFxCount,
        immediateAnimCount,
        spawnLagFrames: after1Raf.lastSpawnLagFrames,
        midFlightActive,
        renderedFxFrames: afterFlight.lastRenderedFxFrames,
        explosionSpawned: expAfter > expBefore,
        impactDelayMs: afterFlight.lastImpactDelayMs,
        hadActionAnim: afterFlight.lastHadActionAnim,
        anchorDrift: Number(drift.toFixed(6))
      };
    }

    // ── 3. Smoke Grenade (Дымовая граната) ──────────────────────────────────
    {
      resetAssForShot();
      await raf();
      const baseA = getAnchor();
      const smokeBefore = r3d.vfx?.getDenseCombatStats?.()?.smokeCount ?? 0;
      const canisterBefore = r3d.vfx?._smokeCanisterSpawns || 0;
      loop.handleUnitActionButton('smoke');
      await raf();
      // Click target tile (6, 5) in smoke mode
      loop._handleMapClick(6, 5, 640, 360);
      const immediateFxCount = r3d._fx3d.filter((f) => f && f.assaultSubMode === 'smoke_lob').length;
      const immediateAnimCount = r3d._unitActionAnims.size;
      await raf();
      const after1Raf = r3d.getActionTimingStats();
      await waitMs(110);
      const midFlightActive = r3d._fx3d.some((f) => f && f.assaultSubMode === 'smoke_lob' && f.elapsed >= 0);
      const drift = await sampleAnchorDrift(baseA, 320);
      const afterLand = r3d.getActionTimingStats();
      const smokeStatsAfter = r3d.vfx?.getDenseCombatStats?.();
      const smokeAfter = smokeStatsAfter?.smokeCount ?? 0;
      const canisterAfter = r3d.vfx?._smokeCanisterSpawns || 0;
      const canisterMeta = smokeStatsAfter?.lastCanisterMeta || null;
      maxSmokeSeen = Math.max(maxSmokeSeen, smokeAfter);
      report.smoke = {
        immediateFxCount,
        immediateAnimCount,
        spawnLagFrames: after1Raf.lastSpawnLagFrames,
        midFlightActive,
        renderedFxFrames: afterLand.lastRenderedFxFrames,
        smokeBefore,
        smokeAfter,
        canisterBloomed: canisterAfter > canisterBefore,
        smokeCloudBloomed: smokeAfter > smokeBefore || (canisterAfter > canisterBefore && smokeAfter >= 16),
        withinSmokeCap: smokeAfter <= 96,
        canisterPuffs: canisterMeta?.puffCount ?? 0,
        canisterPeakHeightM: canisterMeta?.peakHeightM ?? 0,
        canisterMinSizeM: canisterMeta?.minSizeM ?? 0,
        canisterMaxSizeM: canisterMeta?.maxSizeM ?? 0,
        tileLayoutLayers: afterLand.smokeTileLayoutLayers ?? 0,
        activeSmokeTileBillboards: afterLand.activeSmokeTileBillboards ?? 0,
        impactDelayMs: afterLand.lastImpactDelayMs,
        hadActionAnim: afterLand.lastHadActionAnim,
        anchorDrift: Number(drift.toFixed(6))
      };
    }

    // ── 4. RPG (РПГ) ────────────────────────────────────────────────────────
    {
      resetAssForShot();
      const target = spawnDummyEnemy('apc', 6, 5, 280);
      loop.setAssaultWeaponMode('rpg', { silent: true });
      await raf();
      const baseA = getAnchor();
      const expBefore = r3d.getExplosionCount();
      loop.state.pendingCombat = { attackerId: ass.uid, targetId: target.uid, tx: 6, ty: 5 };
      loop.confirmCombat();
      const immediateFxCount = r3d._fx3d.filter((f) => f && f.assaultSubMode === 'rpg_rocket').length;
      const immediateAnimCount = r3d._unitActionAnims.size;
      await raf();
      const after1Raf = r3d.getActionTimingStats();
      await waitMs(90);
      const midFlightActive = r3d._fx3d.some((f) => f && f.assaultSubMode === 'rpg_rocket' && f.elapsed >= 0);
      const drift = await sampleAnchorDrift(baseA, 220);
      const afterFlight = r3d.getActionTimingStats();
      const expAfter = r3d.getExplosionCount();
      maxSmokeSeen = Math.max(maxSmokeSeen, afterFlight.smokeCount);
      report.rpg = {
        immediateFxCount,
        immediateAnimCount,
        spawnLagFrames: after1Raf.lastSpawnLagFrames,
        midFlightActive,
        renderedFxFrames: afterFlight.lastRenderedFxFrames,
        explosionSpawned: expAfter > expBefore,
        impactDelayMs: afterFlight.lastImpactDelayMs,
        hadActionAnim: afterFlight.lastHadActionAnim,
        anchorDrift: Number(drift.toFixed(6))
      };
    }

    // ── 5. MANPADS / ПЗРК (ascending launch vs aerial `hel` target) ─────────
    {
      resetAssForShot();
      const target = spawnDummyEnemy('hel', 6, 5, 260);
      loop.setAssaultWeaponMode('rpg', { silent: true });
      await raf();
      const baseA = getAnchor();
      const expBefore = r3d.getExplosionCount();
      loop.state.pendingCombat = { attackerId: ass.uid, targetId: target.uid, tx: 6, ty: 5 };
      loop.confirmCombat();
      const immediateFxCount = r3d._fx3d.filter((f) => f && f.assaultSubMode === 'manpads_missile' && f.ascending).length;
      const immediateAnimCount = r3d._unitActionAnims.size;
      await raf();
      const after1Raf = r3d.getActionTimingStats();
      await waitMs(110);
      const midFlightActive = r3d._fx3d.some((f) => f && f.assaultSubMode === 'manpads_missile' && f.ascending && f.elapsed >= 0);
      const drift = await sampleAnchorDrift(baseA, 250);
      const afterFlight = r3d.getActionTimingStats();
      const expAfter = r3d.getExplosionCount();
      maxSmokeSeen = Math.max(maxSmokeSeen, afterFlight.smokeCount);
      report.manpads = {
        immediateFxCount,
        immediateAnimCount,
        spawnLagFrames: after1Raf.lastSpawnLagFrames,
        ascending: Boolean(afterFlight.lastAscending),
        midFlightActive,
        renderedFxFrames: afterFlight.lastRenderedFxFrames,
        explosionSpawned: expAfter > expBefore,
        impactDelayMs: afterFlight.lastImpactDelayMs,
        hadActionAnim: afterFlight.lastHadActionAnim,
        anchorDrift: Number(drift.toFixed(6))
      };
    }

    // ── 6. Knife vs `fpv_fiber` (Нож) ───────────────────────────────────────
    {
      resetAssForShot();
      const fpv = spawnDummyEnemy('fpv_fiber', 6, 6, 40);
      await raf();
      const baseA = getAnchor();
      const res = loop.executeAssaultKnifeCut(ass.uid);
      const immediateFxCount = r3d._fx3d.filter((f) => f && f.assaultSubMode === 'knife_slash').length;
      const immediateAnimCount = r3d._unitActionAnims.size;
      await raf();
      const after1Raf = r3d.getActionTimingStats();
      const drift = await sampleAnchorDrift(baseA, 200);
      const afterFlight = r3d.getActionTimingStats();
      maxSmokeSeen = Math.max(maxSmokeSeen, afterFlight.smokeCount);
      report.knife = {
        ok: Boolean(res?.ok),
        droneKilled: !fpv.alive,
        immediateFxCount,
        immediateAnimCount,
        spawnLagFrames: after1Raf.lastSpawnLagFrames,
        renderedFxFrames: afterFlight.lastRenderedFxFrames,
        impactDelayMs: afterFlight.lastImpactDelayMs,
        hadActionAnim: afterFlight.lastHadActionAnim,
        anchorDrift: Number(drift.toFixed(6))
      };
    }

    // ── 7. Full Squad Facing Sync + Grounded «Оборона» (Defend / Entrench) ──
    let defendReport = null;
    {
      resetAssForShot();
      ass.entrenched = false;
      r3d._unitEntrenchBlend?.set?.(ass.uid, 0);
      await raf();
      await raf();
      const uprightTel = r3d.getSquadCamTelemetry();
      const uprightScY = uprightTel.squadSoldiersFacing?.meanScY ?? 1.0;

      // Hover target East (8, 7) -> ALL 5 soldiers turn synchronously without shifting SquadCam anchor!
      const baseHoverA = getAnchor();
      s.hoverTile = { x: 8, y: 7 };
      for (let f = 0; f < 16; f++) await raf();
      const hoverTel = r3d.getSquadCamTelemetry();
      const hoverDrift = anchorDist(baseHoverA, getAnchor());
      let hoverYawErr = (hoverTel.squadSoldiersFacing?.meanYawRad ?? 0) - 0; // East = 0 rad
      while (hoverYawErr > Math.PI) hoverYawErr -= Math.PI * 2;
      while (hoverYawErr < -Math.PI) hoverYawErr += Math.PI * 2;

      // Trigger «Оборона» (Defend) in SquadCam: camera stays strictly locked (anchorDrift=0), all soldiers crouch low & hold sector!
      const baseDefA = getAnchor();
      const defendBefore = r3d._defendAnimCount || 0;
      const holdOk = loop.holdCurrentUnitPosition(ass.uid);
      const immediateDefAnim = r3d._unitActionAnims?.get?.(ass.uid)?.kind === 'defend';
      await raf();
      const midDrift = await sampleAnchorDrift(baseDefA, 220);
      const midTel = r3d.getSquadCamTelemetry();
      const postDrift = await sampleAnchorDrift(baseDefA, 340);
      const postTel = r3d.getSquadCamTelemetry();
      const defendAfter = r3d._defendAnimCount || 0;
      const maxDefDrift = Math.max(midDrift, postDrift);
      const midScY = midTel.squadSoldiersFacing?.meanScY ?? 1.0;
      const postScY = postTel.squadSoldiersFacing?.meanScY ?? 1.0;
      defendReport = {
        holdOk: Boolean(holdOk),
        entrenched: Boolean(ass.entrenched),
        stayedInSquadCam: Boolean(postTel.active && postTel.unitId === ass.uid),
        immediateDefAnim,
        defendAnimTriggered: defendAfter > defendBefore,
        uprightScY: +uprightScY.toFixed(4),
        midDefendScY: +midScY.toFixed(4),
        postDefendScY: +postScY.toFixed(4),
        persistentCrouchDropRatio: +(1 - postScY / Math.max(0.01, uprightScY)).toFixed(4),
        entrenchBlend: postTel.entrenchBlend ?? 0,
        squadStance: postTel.squadStance,
        hoverSoldierCount: hoverTel.squadSoldiersFacing?.count ?? 0,
        hoverMaxYawSpreadRad: hoverTel.squadSoldiersFacing?.maxYawSpreadRad ?? 9,
        hoverYawErrRad: +Math.abs(hoverYawErr).toFixed(4),
        hoverAnchorDrift: Number(hoverDrift.toFixed(6)),
        defendMaxYawSpreadRad: postTel.squadSoldiersFacing?.maxYawSpreadRad ?? 9,
        anchorDrift: Number(maxDefDrift.toFixed(6))
      };
    }

    const idleArrows = r3d._orderRings?.filter?.((r) => r && r.kind === 'arrow')?.length || 0;
    const vboSubDataReady = Boolean(r3d.vfx?.getPerfStats?.()?.vboSubDataReady ?? true);
    return { report, defendReport, maxSmokeSeen, idleArrows, vboSubDataReady };
  });

  const { report, defendReport, maxSmokeSeen, idleArrows, vboSubDataReady } = results;
  const failures = [];
  const check = (cond, msg) => { if (!cond) failures.push(msg); };

  for (const [name, m] of Object.entries(report)) {
    check(m.immediateFxCount >= 1, `${name}: expected immediate 3D FX on frame 0 (got ${m.immediateFxCount})`);
    check(m.immediateAnimCount >= 1 && m.hadActionAnim, `${name}: expected soldier action animation immediately`);
    check(m.spawnLagFrames <= 1, `${name}: spawnLagFrames=${m.spawnLagFrames} > 1`);
    check(m.renderedFxFrames >= 1, `${name}: renderedFxFrames=${m.renderedFxFrames} < 1`);
    check(m.anchorDrift <= 0.002, `${name}: anchorDrift=${m.anchorDrift} > 0.002`);
  }
  check(report.mg.preFireDelayMs === 0, `mg: preFireDelayMs=${report.mg.preFireDelayMs} !== 0`);
  check(report.grenade.midFlightActive && report.grenade.explosionSpawned, `grenade: midFlightActive/explosion check failed`);
  check(report.smoke.midFlightActive && report.smoke.smokeCloudBloomed && report.smoke.withinSmokeCap, `smoke: parabola/smokeCloud/cap check failed`);
  check(
    report.smoke.canisterPuffs >= 18 &&
    report.smoke.canisterPeakHeightM >= 2.4 &&
    report.smoke.canisterMaxSizeM >= 2.2 &&
    report.smoke.tileLayoutLayers >= 15 &&
    report.smoke.activeSmokeTileBillboards >= 15,
    `smoke: volumetric screen check failed (puffs=${report.smoke.canisterPuffs}, peakH=${report.smoke.canisterPeakHeightM}, maxSz=${report.smoke.canisterMaxSizeM}, layers=${report.smoke.tileLayoutLayers}, activeBillboards=${report.smoke.activeSmokeTileBillboards})`
  );
  check(
    defendReport &&
    defendReport.holdOk &&
    defendReport.entrenched &&
    defendReport.stayedInSquadCam &&
    defendReport.immediateDefAnim &&
    defendReport.defendAnimTriggered &&
    defendReport.anchorDrift <= 0.002 &&
    defendReport.persistentCrouchDropRatio >= 0.14 &&
    defendReport.entrenchBlend >= 0.85 &&
    defendReport.squadStance === 'defending' &&
    defendReport.hoverSoldierCount >= 5 &&
    defendReport.hoverMaxYawSpreadRad <= 0.14 &&
    defendReport.hoverYawErrRad <= 0.22 &&
    defendReport.hoverAnchorDrift <= 0.002 &&
    defendReport.defendMaxYawSpreadRad <= 0.14,
    `defend/facing: check failed (${JSON.stringify(defendReport)})`
  );
  check(report.rpg.midFlightActive && report.rpg.explosionSpawned, `rpg: midFlightActive/explosion check failed`);
  check(report.manpads.ascending && report.manpads.midFlightActive && report.manpads.explosionSpawned, `manpads: ascending/midFlightActive/explosion check failed`);
  check(report.knife.ok && report.knife.droneKilled, `knife: cut failed`);
  check(maxSmokeSeen <= 96, `maxSmokeSeen=${maxSmokeSeen} > 96`);
  check(cdnHits === 0, `cdnHits=${cdnHits} !== 0`);
  check(idleArrows === 0, `idleArrows=${idleArrows} !== 0`);
  check(vboSubDataReady === true, `vboSubDataReady !== true`);
  check(pageErrors.length === 0, `pageErrors: ${pageErrors.join(' | ')}`);
  check(consoleErrors.length === 0, `consoleErrors: ${consoleErrors.join(' | ')}`);

  const summary = {
    ok: failures.length === 0,
    cdnHits,
    idleArrows,
    vboSubDataReady,
    maxSmokeSeen,
    pageErrorsCount: pageErrors.length,
    consoleErrorsCount: consoleErrors.length,
    actions: report,
    defend: defendReport,
    failures
  };
  console.log(JSON.stringify(summary, null, 2));
  if (failures.length > 0) {
    process.exitCode = 1;
  }
} finally {
  await browser.close();
  server.close();
}

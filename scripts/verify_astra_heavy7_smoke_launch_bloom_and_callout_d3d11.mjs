import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';

const refs = path.resolve('.research/refs');
const copies = path.join(os.tmpdir(), 'seraya_zona_heavy7_check');
const shots = [
  'heavy7_tank_tucha_salvo_midflight_arcs_and_callout_d3d11.png',
  'heavy7_smoke_canisters_landed_organic_bloom_overview_d3d11.png',
  'heavy7_squadcam_smoke_launch_and_billow_street_d3d11.png',
  'heavy7_enemy_smoke_attribution_and_fow_guard_d3d11.png'
];
const report = { pass: false, shots, frames: [] };
fs.mkdirSync(refs, { recursive: true });
fs.mkdirSync(copies, { recursive: true });
const save = () => {
  const json = JSON.stringify(report, null, 2) + '\n';
  fs.writeFileSync(path.join(refs, 'heavy7_smoke_audit_d3d11.json'), json);
  fs.writeFileSync(path.join(copies, 'heavy7_smoke_audit_d3d11.json'), json);
};

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  report.errors = errors;
  Object.assign(report, await page.evaluate(async () => {
    window.F = R.smokeLaunch;
    window.unit = uid => S.units.find(u => u.uid === uid);

    // Instrument VFX ribbon & SmokeArc hooks to verify 0 continuous ribbon quads/verts & 0 post-landing arcs
    window.__smokeRibbonTelemetry = {
      tetheredRibbonQuadsCount: 0,
      continuousRibbonVertsCount: 0,
      postLandingArcVertsCount: 0,
      maxTuchaApexLiftM: 0,
      maxInfantryApexLiftM: 0,
      minCloseTuchaTurretRadialM: Infinity
    };
    const origEmitSmokeArc = R.vfx.emitSmokeArc.bind(R.vfx);
    const origEmitRibbon = R.vfx.emitFrameRibbon.bind(R.vfx);
    let insideSmokeArc = false;
    let currentLanded = -1;
    R.vfx.emitFrameRibbon = function (...args) {
      if (insideSmokeArc) {
        window.__smokeRibbonTelemetry.tetheredRibbonQuadsCount++;
        window.__smokeRibbonTelemetry.continuousRibbonVertsCount += 6;
        if (currentLanded >= 0) {
          window.__smokeRibbonTelemetry.postLandingArcVertsCount += 6;
        }
      }
      return origEmitRibbon(...args);
    };
    R.vfx.emitSmokeArc = function (p, age, t, landed) {
      insideSmokeArc = true;
      currentLanded = landed;
      try {
        if (!p.hand) {
          if (p.apex > window.__smokeRibbonTelemetry.maxTuchaApexLiftM) {
            window.__smokeRibbonTelemetry.maxTuchaApexLiftM = p.apex;
          }
        } else if (!p.mortar) {
          if (p.apex > window.__smokeRibbonTelemetry.maxInfantryApexLiftM) {
            window.__smokeRibbonTelemetry.maxInfantryApexLiftM = p.apex;
          }
        }
        return origEmitSmokeArc(p, age, t, landed);
      } finally {
        insideSmokeArc = false;
      }
    };

    window.resetUnit = u => {
      if (!u) return null;
      Object.assign(u, {
        ap: u.maxAp || 4,
        moveApSpent: 0,
        combatApSpent: 0,
        acted: false,
        didActionThisTurn: false,
        entrenched: false,
        smokeCooldown: 0,
        smokeCharges: 2
      });
      L._heldUnitIdsThisTurn?.delete?.(u.uid);
      return u;
    };
    window.director = await import('/src/ui/tacticalDirector.js');
    window.ai = await import('/src/core/ai.js');
    window.combat = await import('/src/core/combat.js');
    window.settle = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    window.clearSmoke = () => {
      S.smokeTiles = [];
      F.shots.length = F.calls.length = F.zones.length = 0;
      window.clockSec = 0;
      F.now = () => clockSec;
    };
    window.pose = (x, z, d, p, yaw) => {
      Object.assign(R.camera, {
        bypassBoundsClamp: true, targetX: x, goalX: x, targetZ: z, goalZ: z,
        distance: d, goalDistance: d, userCameraDistance: d, pitch: p, goalPitch: p, yaw, goalYaw: yaw
      });
    };
    R._clampBakhmutOverviewPair = (x, z, ...args) => { const o = args.at(-1); o[0] = x; o[1] = z; };
    const bounds = R.getOverviewZoomBounds.bind(R);
    R.getOverviewZoomBounds = () => ({ ...bounds(), minDist: 5, maxDist: 96 });
    window.quiet = () => {
      S.highlights.move = []; S.highlights.attack = []; S.highlights.smoke = []; R._overlaySig = '';
    };
    window.read = () => {
      const c = F.calls.at(-1), status = document.querySelector('#hud6a-auto-status');
      const deployerTile = c?.fromTile;
      const overlappingFloatingToasts = (L.renderer.floatingTexts || []).filter(ft => {
        const fx = ft?.x ?? ft?.gx, fy = ft?.y ?? ft?.gy;
        return deployerTile && fx === deployerTile.x && fy === deployerTile.y &&
          ft.kind !== 'damage_hp' && ft.kind !== 'ambush_intercept';
      }).length;
      const uidCounts = new Map();
      for (const cl of F.calls) {
        if (cl.deployerUid != null) uidCounts.set(cl.deployerUid, (uidCounts.get(cl.deployerUid) || 0) + 1);
      }
      const singleActiveCalloutPerDeployer = [...uidCounts.values()].every(v => v <= 1);
      return {
        t: clockSec, active: R._lastActiveSmokeZonesCount, drawCalls: R._lastSmoke3dDrawCalls,
        coreSmokeTiles: S.smokeTiles.length,
        label: c?.text, drawn: c?.drawn, status: status?.innerText, statusShown: !!status?.offsetWidth,
        launcher: c?.launcherKind, deployerUid: c?.deployerUid, tiles: c?.targetSmokeTiles,
        callsCount: F.calls.length,
        singleActiveCalloutPerDeployer,
        overlappingFloatingToasts,
        shots: F.shots.map(p => ({ ...p, tile: p.tile ? { x: p.tile.x, y: p.tile.y } : null })),
        zones: F.zones.map(z => ({ x: z.x, y: z.y, scale: z.scale, alpha: z.alpha, hasRealTile: Boolean(z.tile && S.smokeTiles.includes(z.tile)) }))
      };
    };
    L.uiState.autoCycleUnit = false;
    L.selectUnitById(8, { forceCenter: false });
    quiet();
    clearSmoke();
    pose(13, 22.8, 8.8, .66, -.95);
    return {
      scenario: S.scenarioId, viewport: [innerWidth, innerHeight],
      gpu: R.gl.getParameter(R.gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)
    };
  }));

  const at = t => page.evaluate(async t => { window.clockSec = t; await settle(); return read(); }, t);
  const shot = async i => {
    const file = path.join(refs, shots[i]);
    const buf = await page.screenshot({ path: file });
    fs.copyFileSync(file, path.join(copies, shots[i]));
    const data = await page.evaluate(async png => {
      const img = new Image();
      img.src = 'data:image/png;base64,' + png;
      await img.decode();
      const w = img.width, h = img.height;
      const canvas = new OffscreenCanvas(w, h), ctx = canvas.getContext('2d');
      ctx.drawImage(img, 0, 0);
      const px = ctx.getImageData(0, 0, w, h).data;
      const c = F.calls.at(-1);
      let blueCyanPixels = 0, labelInk = 0, frameBlue = 0;
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const j = 4 * (y * w + x), r = px[j], g = px[j + 1], b = px[j + 2];
        const label = c && Math.abs(x - c.hudX) < c.width / 2 && Math.abs(y - c.hudY) < 15;
        if (label && r > 175 && g > 145 && b < 190) labelInk++;
        if (b >= 34 && b - r >= 14 && g - r >= 5 && b - g >= 3) {
          frameBlue++;
          if (label) blueCyanPixels++;
        }
      }
      return { w, h, blueCyanPixels, frameBlue, labelInk };
    }, buf.toString('base64'));
    report.frames.push(data);
    console.log(shots[i], data);
    save();
  };

  await page.waitForTimeout(750);

  // 0. Honest Defend («ЗАЩИТА») check: ordinary defend without smokeTiles MUST NOT draw fake smoke!
  // Note: holdCurrentUnitPosition spawns `[ ОБОРОНА ✓ ]` on ТНК-1, so step 1 ALSO tests that
  // deploying smoke immediately purges/suppresses that stale `[ ОБОРОНА ✓ ]` toast on the same unit!
  report.defendNoFakeSmoke = await page.evaluate(async () => {
    clearSmoke();
    const tnk = resetUnit(unit(8));
    L._autoBattle.active = false;
    const manualDefendOk = L.holdCurrentUnitPosition(tnk.uid);
    clockSec = .55; await settle();
    const manualSnap = {
      ok: manualDefendOk,
      coreSmokeTiles: S.smokeTiles.length,
      shots: F.shots.length,
      zones: F.zones.length,
      calls: F.calls.length,
      activeRendered: R._lastActiveSmokeZonesCount
    };

    resetUnit(tnk);
    S.aiMemory.player.actions = 0; S.aiMemory.player.completed = [];
    L._autoBattle.active = true;
    const autoDefendOk = L._playCommanderOrder(S, { type: 'defend', unitId: tnk.uid }, {});
    clockSec = .55; await settle();
    const autoSnap = {
      ok: autoDefendOk,
      coreSmokeTiles: S.smokeTiles.length,
      shots: F.shots.length,
      zones: F.zones.length,
      calls: F.calls.length,
      activeRendered: R._lastActiveSmokeZonesCount
    };

    resetUnit(tnk);
    S.aiMemory.player.actions = 0; S.aiMemory.player.completed = [];
    L._autoBattle.active = false;
    clearSmoke();
    pose(13, 22.8, 8.8, .66, -.95);
    await settle();
    return { manualSnap, autoSnap };
  });

  // 1. Real «Туча» 5-grenade flat salvo from ТНК-1 (flight = 0.23..0.31s, sampled midflight at t = 0.14s)
  report.tankSocket = await page.evaluate(() => {
    const tnk = resetUnit(unit(8));
    const socket = { ...F.sockets.get(tnk.uid) };
    L._autoBattle.active = true;
    L._autoBattle.speed = 1;
    const ok = L._playCommanderOrder(S, { type: 'ability', ability: 'smoke', unitId: tnk.uid, toX: 6, toY: 10 }, {});
    quiet();
    return { ...socket, orderOk: ok, smokeTilesCount: S.smokeTiles.length };
  });
  report.flight = await at(.14);
  await shot(0);

  // 2. Compact 3D6 burst & organic bloom progression (0.18 -> 1.0 radius, 0 post-landing arc ribbons!)
  report.bloom = [];
  const land = report.flight.shots[0].flight;
  for (const dt of [.001, .08, .34, .74]) {
    const v = await at(land + dt);
    report.bloom.push({
      dt, scale: v.zones[0].scale, alpha: v.zones[0].alpha, active: v.active,
      draws: v.drawCalls, hasRealTile: v.zones.every(z => z.hasRealTile),
      support: v.shots.map(p => p.by)
    });
    if (dt === .34) { await at(.62); await shot(1); }
  }

  // 3. Manual SquadCam street launch & billow on second tank (ТНК-2, uid=9) + isolated volumetric smoke color pass
  await page.evaluate(() => {
    clearSmoke();
    L._autoBattle.active = false;
    L._syncAutoBattleUiState();
    resetUnit(unit(9));
    L.selectUnitById(9, { forceCenter: false });
    L.renderer.alignCamera3DToFront(S, true);
    quiet();
  });
  await page.click('#hud6a-cam-mode-btn');
  await page.mouse.move(10, 10);
  await page.waitForFunction(() => R._squadCam?.phase === 'active', null, { timeout: 8000 });
  await page.waitForTimeout(750);
  report.manual = await page.evaluate(() => {
    const u9 = resetUnit(unit(9));
    const res = combat.executeSmoke(S, u9, 10, 10);
    if (res?.ok) L._presentSmoke(u9, res);
    quiet();
    return { ok: Boolean(res?.ok), coreSmokeTiles: S.smokeTiles.length };
  });
  report.squadFlight = await at(.14);
  report.squad = await at(.60);
  await shot(2);

  // Isolate the volumetric smoke pass so kerbs, road signs and HUD chrome do not skew pixel colour checks.
  report.smokePass = await page.evaluate(() => {
    const gl = R.gl, orig = R._renderVolumetricSmoke3D;
    const old = gl.getParameter(gl.COLOR_CLEAR_VALUE), w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const rgba = new Uint8Array(w * h * 4);
    try {
      R._renderVolumetricSmoke3D = function (...args) {
        gl.clearColor(0, 0, 0, 1); gl.clear(gl.COLOR_BUFFER_BIT);
        orig.apply(this, args);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, rgba);
      };
      L.renderer.render(S, L.uiState);
    } finally {
      R._renderVolumetricSmoke3D = orig;
      gl.clearColor(...old);
      L.renderer.render(S, L.uiState);
    }
    let smokePixels = 0, blueCyanPixels = 0;
    for (let i = 0; i < rgba.length; i += 4) {
      if (rgba[i] > 0) smokePixels++;
      if (rgba[i] < rgba[i + 2]) blueCyanPixels++;
    }
    return { smokePixels, blueCyanPixels };
  });
  console.log('smoke pass', report.smokePass);

  // 4. Close-range spotted enemy tank «Туча» attribution (adjacent cell dist=1 -> flat outer semi-ring, 0 vertical loops!)
  await page.click('#hud6a-cam-mode-btn');
  await page.waitForFunction(() => !R.isSquadCamActive(), null, { timeout: 8000 });
  await page.evaluate(() => {
    clearSmoke();
    L.selectUnitById(3, { forceCenter: false });
    const enemyTnk = S.units.find(u => u.alive && u.team === 'enemy' && u.typeId === 'tnk');
    window.__enemyTnkUid = enemyTnk.uid;
    resetUnit(enemyTnk);
    Object.assign(enemyTnk, { x: 4, y: 10, spotted: true, concealedFor: { player: false } });
    R._invalidateUnitWorldMatsEntry(enemyTnk.uid);
    for (let gy = 9; gy <= 11; gy++) {
      for (let gx = 3; gx <= 6; gx++) {
        if (S.fog.player[gy]) S.fog.player[gy][gx] = 0;
      }
    }
    S.activeTeam = 'enemy';
    S.aiMemory.enemy.actions = 0; S.aiMemory.enemy.completed = [];
    quiet();
    pose(9.6, 20.5, 9.3, .68, .56);
  });
  await page.waitForTimeout(900);
  await page.evaluate(() => pose(9.6, 20.5, 9.3, .68, .56));
  await page.waitForTimeout(240);
  report.enemyObserved = await page.evaluate(() => {
    const enemyTnk = unit(window.__enemyTnkUid);
    const defObs = director.smokeObservation(S);
    const defAct = ai.applyTeamAction(S, 'enemy', { type: 'defend', unitId: enemyTnk.uid });
    L._presentSmoke(enemyTnk, defAct?.result, defObs);
    const fakeAfterDefend = F.shots.length + F.zones.length + F.calls.length + S.smokeTiles.length;

    resetUnit(enemyTnk);
    S.aiMemory.enemy.actions = 0; S.aiMemory.enemy.completed = [];
    const obs = director.smokeObservation(S);
    const act = ai.applyTeamAction(S, 'enemy', { type: 'ability', ability: 'smoke', unitId: enemyTnk.uid, toX: 5, toY: 10 });
    L._presentSmoke(enemyTnk, act?.result, obs);
    const minRadialM = Math.min(...F.shots.map(p => p.turretRadialDistM));
    const maxApexM = Math.max(...F.shots.map(p => p.apex));
    window.__smokeRibbonTelemetry.minCloseTuchaTurretRadialM = minRadialM;
    return {
      seenBeforeSmoke: obs.visible.has(enemyTnk.uid),
      fakeAfterDefend,
      actType: act?.type || null,
      coreSmokeTiles: S.smokeTiles.length,
      minRadialM,
      maxApexM
    };
  });
  report.enemy = await at(.15);
  await shot(3);
  console.log('enemy', report.enemyObserved, report.enemy.label);
  save();

  // 5. Drive real core events through FoW presenter (0 leaks when completely fogged; anonymised incoming when edge tile visible)
  report.fow = await page.evaluate(async () => {
    clearSmoke();
    const fog = S.fog.player;
    const enemySmokeInf = S.units.filter(u => u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
    const u = resetUnit(enemySmokeInf[0]);
    Object.assign(u, { x: 6, y: 10, concealedFor: { player: true }, spotted: false });
    for (const row of fog) row.fill(1);
    S.aiMemory.enemy.actions = 0; S.aiMemory.enemy.completed = [];
    const hidden = director.smokeObservation(S);
    const act = ai.applyTeamAction(S, 'enemy', { type: 'ability', ability: 'smoke', unitId: u.uid, toX: 5, toY: 10 });
    if (!act) throw Error('Enemy smoke order rejected');
    const before = document.querySelector('#hud6a-auto-status').textContent;
    L._presentSmoke(u, act.result, hidden);
    const leaks = F.calls.length + F.shots.length + F.zones.length +
      Number(before !== document.querySelector('#hud6a-auto-status').textContent);

    const u2 = resetUnit(enemySmokeInf[1]);
    Object.assign(u2, { x: 7, y: 10, concealedFor: { player: true }, spotted: false });
    for (const row of S.fog.player) row.fill(1);
    S.fog.player[10][5] = 0;
    S.aiMemory.enemy.actions = 0; S.aiMemory.enemy.completed = [];
    const partial = director.smokeObservation(S);
    const next = ai.applyTeamAction(S, 'enemy', { type: 'ability', ability: 'smoke', unitId: u2.uid, toX: 5, toY: 10 });
    if (!next) throw Error('Enemy refresh rejected');
    L._presentSmoke(u2, next.result, partial);
    clockSec = .16; await settle();
    const p = F.shots[0], c = F.calls[0];
    return {
      leaks, label: c?.text, source: c?.fromTile, uid: c?.deployerUid, tiles: c?.targetSmokeTiles,
      entry: [p?.ax, p?.az], apex: p?.apex, puffs: p?.puffsEmitted, segments: p?.segments, zonesCount: F.zones.length
    };
  });
  report.unspottedFowSmokeCalloutLeakCount = report.fow.leaks;

  // 6. Auto-battle 1x / 2x / 4x tempo independence across infantry, APC, and mortar
  report.orders = await page.evaluate(async () => {
    clearSmoke();
    S.activeTeam = 'player';
    for (const row of S.fog.player) row.fill(0);
    L._autoBattle.active = true;
    const playerAss = S.units.find(u => u.alive && u.team === 'player' && u.typeId === 'ass');
    const playerApc = S.units.find(u => u.alive && u.team === 'player' && u.typeId === 'apc');
    const playerMor = S.units.find(u => u.alive && u.team === 'player' && u.typeId === 'mor');
    const cases = [
      [1, playerAss, playerAss.x + 1, playerAss.y],
      [2, playerApc, playerApc.x + 1, playerApc.y],
      [4, playerMor, playerMor.x, playerMor.y - 3]
    ];
    const samples = [];
    for (const [speed, u, x, y] of cases) {
      clearSmoke();
      resetUnit(u);
      S.aiMemory.player.actions = 0; S.aiMemory.player.completed = [];
      L._autoBattle.speed = speed;
      L.selectUnitById(u.uid, { forceCenter: false });
      pose(u.x * 2 + 1, 22, 12, .77, 0);
      await settle();
      const ok = L._playCommanderOrder(S, { type: 'ability', ability: 'smoke', unitId: u.uid, toX: x, toY: y }, {});
      quiet();
      clockSec = .14;
      await settle();
      const flight = read();
      clockSec = 1.45;
      await settle();
      const full = read();
      samples.push({ ok, speed, uid: u.uid, typeId: u.typeId, flight, full: full.active, coreTiles: S.smokeTiles.length });
    }
    return samples;
  });

  // 7. Window throw origin & ground landing elevation (RDG-2 natural hand arc <= 0.78m, 0 ribbons)
  report.windowThrow = await page.evaluate(async () => {
    clearSmoke();
    const u = resetUnit(S.units.find(p => p.alive && p.team === 'player' && p.typeId === 'ass' && p.uid !== 3));
    Object.assign(u, { x: 9, y: 8 });
    const res = combat.executeSmoke(S, u, 10, 8);
    if (!res.ok) throw Error(res.reasonKey);
    L._presentSmoke(u, res);
    clockSec = .38;
    await settle();
    const p = F.shots[0];
    const launch = R.computeAmbushWindowWorldOrigin(S, 9, 8, 10, 8);
    return { launch, actual: [p.ax, p.ay, p.az], apex: p.apex, flight: p.flight, ground: p.by, coreTiles: S.smokeTiles.length };
  });

  // 8. Overlapping smoke refresh, callout deduplication & 0.64s expiration fade-out
  report.refresh = await page.evaluate(async () => {
    clearSmoke();
    const squadList = S.units.filter(p => p.alive && p.team === 'player' && (p.typeId === 'ass' || p.typeId === 'inf'));
    const a = resetUnit(squadList[0]), b = resetUnit(squadList[1]);
    Object.assign(a, { x: 12, y: 10 });
    Object.assign(b, { x: 14, y: 10 });
    const res = combat.executeSmoke(S, a, 13, 10);
    L._presentSmoke(a, res);
    // Re-presenting on the same deployer must deduplicate active callouts (singleActiveCalloutPerDeployer === true)
    L._presentSmoke(a, res);
    const sameUnitCalls = F.calls.filter(c => c.deployerUid === a.uid).length;
    clockSec = 1.15;
    await settle();
    const old = S.smokeTiles[0], exp = old.expiresTurn;
    S.turn++;
    const repeat = combat.executeSmoke(S, b, 13, 10);
    L._presentSmoke(b, repeat);
    clockSec += .16;
    await settle();
    const observed = {
      sameUnitCalls,
      exp, extended: old.expiresTurn, kept: F.zones[0].scale, calls: F.calls.length,
      newUid: F.calls.at(-1)?.deployerUid, active: R._lastActiveSmokeZonesCount, tiles: S.smokeTiles.length
    };
    S.smokeTiles = [];
    clockSec += 1; await settle();
    clockSec += .32; await settle();
    observed.midFade = F.zones[0]?.alpha;
    clockSec += .36; await settle();
    observed.afterFade = R._lastActiveSmokeZonesCount;
    return observed;
  });

  // 9. Collect ribbon/arc telemetry & run real-time D3D11 frame-time audit
  report.ballisticsAudit = await page.evaluate(() => ({ ...window.__smokeRibbonTelemetry }));

  report.perf = await page.evaluate(async () => {
    clearSmoke();
    pose(13, 22.8, 12, .76, -.8);
    const u = resetUnit(unit(8));
    const res = combat.executeSmoke(S, u, 6, 10);
    const cue = director.describeSmoke(S, u, res, 'ТНК-1', 'ТАНК');
    delete F.now;
    R.launchSmoke(S, cue);
    await __measureFrames(80);
    const d = [];
    for (let i = 0; i < 2; i++) {
      F.zones.length = F.calls.length = 0;
      R.launchSmoke(S, cue);
      let last = await new Promise(requestAnimationFrame);
      for (let j = 0; j < 72; j++) {
        const next = await new Promise(requestAnimationFrame);
        d.push(next - last); last = next;
      }
    }
    d.sort((a, b) => a - b);
    return { n: d.length, p95FrameMs: +d[Math.ceil(.95 * d.length) - 1].toFixed(3), maxMs: +d.at(-1).toFixed(3) };
  });
  report.p95FrameMs = report.perf.p95FrameMs;
  report.continuousRibbonVertsCount = report.ballisticsAudit.continuousRibbonVertsCount;
  report.tetheredRibbonQuadsCount = report.ballisticsAudit.tetheredRibbonQuadsCount;
  report.postLandingArcVertsCount = report.ballisticsAudit.postLandingArcVertsCount;
  report.singleActiveCalloutPerDeployer = Boolean(
    report.flight.singleActiveCalloutPerDeployer &&
    report.flight.overlappingFloatingToasts === 0 &&
    report.refresh.sameUnitCalls === 1
  );
  console.log('ballisticsAudit', report.ballisticsAudit);
  console.log('performance', report.perf);

  // Strict Assertions
  assert.equal(report.errors.length, 0, `Unexpected page/WebGL errors: ${report.errors.join('; ')}`);
  assert.equal(report.continuousRibbonVertsCount, 0, 'Must emit 0 continuous parabolic ribbon vertices');
  assert.equal(report.tetheredRibbonQuadsCount, 0, 'Must emit 0 tethered ribbon quads');
  assert.equal(report.postLandingArcVertsCount, 0, 'Must emit 0 post-landing arc vertices');
  assert.ok(report.ballisticsAudit.maxTuchaApexLiftM <= 0.48, `Tucha apexLiftM ${report.ballisticsAudit.maxTuchaApexLiftM} > 0.48m`);
  assert.ok(report.ballisticsAudit.maxInfantryApexLiftM <= 0.80, `Infantry apexLiftM ${report.ballisticsAudit.maxInfantryApexLiftM} > 0.80m`);
  assert.ok(report.enemyObserved.minRadialM >= 1.35, `Close-range Tucha radial distance ${report.enemyObserved.minRadialM} < 1.35m`);
  assert.ok(report.enemyObserved.maxApexM <= 0.48, `Close-range enemy Tucha apex ${report.enemyObserved.maxApexM} > 0.48m`);

  assert.equal(report.singleActiveCalloutPerDeployer, true);
  assert.equal(report.flight.overlappingFloatingToasts, 0, 'Stale [ ОБОРОНА ✓ ] toast must be purged on smoke launch');

  assert.equal(report.defendNoFakeSmoke.manualSnap.ok, true);
  assert.equal(report.defendNoFakeSmoke.manualSnap.coreSmokeTiles, 0);
  assert.equal(report.defendNoFakeSmoke.manualSnap.shots, 0);
  assert.equal(report.defendNoFakeSmoke.manualSnap.zones, 0);
  assert.equal(report.defendNoFakeSmoke.manualSnap.calls, 0);
  assert.equal(report.defendNoFakeSmoke.manualSnap.activeRendered, 0);
  assert.equal(report.defendNoFakeSmoke.autoSnap.ok, true);
  assert.equal(report.defendNoFakeSmoke.autoSnap.coreSmokeTiles, 0);
  assert.equal(report.defendNoFakeSmoke.autoSnap.zones, 0);
  assert.equal(report.defendNoFakeSmoke.autoSnap.activeRendered, 0);

  assert.equal(report.tankSocket.orderOk, true);
  assert.equal(report.tankSocket.smokeTilesCount, 5);
  assert.equal(report.flight.launcher, 'tucha');
  assert.equal(report.flight.shots.length, 5);
  assert.ok(report.flight.shots.every(s => s.flying && s.drawn && s.segments === 0 && s.flight >= 0.22 && s.flight <= 0.32 && s.apex <= 0.44));
  assert.equal(report.flight.active, 0, 'Smoke cloud must not pop in before canisters touch down');
  assert.equal(report.flight.label, '[ ТНК-1 • ДЫМ «ТУЧА» ]');
  assert.equal(report.flight.drawn, true);

  assert.ok(report.bloom[0].scale >= 0.18 && report.bloom[0].scale <= 0.21, `Initial bloom scale ${report.bloom[0].scale} expected ~0.18`);
  assert.ok(report.bloom[0].scale < report.bloom[1].scale && report.bloom[1].scale < report.bloom[2].scale && report.bloom[2].scale < report.bloom[3].scale);
  assert.equal(report.bloom[3].scale, 1);
  assert.equal(report.bloom[3].active, 5);
  assert.ok(report.bloom.every(b => b.hasRealTile), 'Every rendered smoke zone must map 1:1 to a real state.smokeTiles entry');

  assert.equal(report.manual.ok, true);
  assert.equal(report.manual.coreSmokeTiles, 5);
  assert.equal(report.squadFlight.shots.length, 5);
  assert.ok(report.squadFlight.shots.every(s => s.maxRatio <= 0.008 && s.segments === 0));
  assert.equal(report.squad.active, 5);
  assert.ok(report.smokePass.smokePixels > 5000, `Expected volumetric smoke pixels > 5000, got ${report.smokePass.smokePixels}`);
  assert.equal(report.smokePass.blueCyanPixels, 0, 'Volumetric smoke pass must have 0 blue/cyan pixels');

  assert.equal(report.enemyObserved.seenBeforeSmoke, true);
  assert.equal(report.enemyObserved.fakeAfterDefend, 0, 'Enemy defend without smokeTiles must spawn 0 fake smoke');
  assert.equal(report.enemyObserved.actType, 'smoke');
  assert.ok(report.enemyObserved.coreSmokeTiles >= 3);
  assert.equal(report.enemy.launcher, 'tucha');
  assert.match(report.enemy.label, /^\[ ПРОТИВНИК \(.+\) • ДЫМ \]$/);
  assert.equal(report.enemy.drawn, true);
  assert.ok(report.enemy.shots.every(s => s.flying && s.drawn && s.segments === 0 && s.apex <= 0.44));

  assert.equal(report.unspottedFowSmokeCalloutLeakCount, 0, 'Zero FoW leaks allowed for hidden enemy smoke');
  assert.equal(report.fow.label, '[ ДЫМОВАЯ ЗАВЕСА ПРОТИВНИКА ]');
  assert.equal(report.fow.source, null);
  assert.equal(report.fow.uid, null);
  assert.deepEqual(report.fow.tiles, [{ x: 5, y: 10 }]);
  assert.equal(report.fow.segments, 0);
  assert.equal(report.fow.zonesCount, 1);

  assert.ok(report.orders.every(o => o.ok && o.coreTiles > 0 && o.full === o.coreTiles));
  assert.ok(report.windowThrow.coreTiles > 0 && report.windowThrow.apex <= 0.80 && report.windowThrow.flight >= 0.34 && report.windowThrow.flight <= 0.48 && report.windowThrow.ground >= 0.02 && report.windowThrow.ground <= 0.25);
  assert.ok(report.refresh.extended > report.refresh.exp);
  assert.equal(report.refresh.kept, 1);
  assert.ok(report.refresh.midFade > 0 && report.refresh.midFade < 1);
  assert.equal(report.refresh.afterFade, 0);

  for (const [idx, fr] of report.frames.entries()) {
    assert.deepEqual([fr.w, fr.h], [1920, 1080]);
    assert.equal(fr.blueCyanPixels, 0, `Frame ${shots[idx]} callout badge has ${fr.blueCyanPixels} blue/cyan pixels`);
    assert.ok(fr.labelInk > 40, `Frame ${shots[idx]} callout badge ink ${fr.labelInk} too low`);
  }
  assert.ok(report.p95FrameMs <= 16.8, `p95FrameMs ${report.p95FrameMs} exceeds 16.8 ms budget`);

  report.pass = true;
  save();
}

const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-webgl'] });
try { await withCityServer(path.resolve('dist'), port => run(browser, port)); }
finally { await browser.close(); save(); }

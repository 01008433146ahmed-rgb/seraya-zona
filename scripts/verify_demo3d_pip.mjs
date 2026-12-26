#!/usr/bin/env node
// Playwright end-to-end verification for Selective 3D PiP in Main Battle + Final Release Polish.
// Verifies:
// 1. Main menu has NO "Демо-бой (3D)" / `demo_3d` scenario (4 clean buttons, RU/EN parity)
// 2. Main battle "Бахмут" lazy-loads & warms up 3D PiP with strict VRAM safety profile:
//    pixelRatio = 1, shadowMapSize = 512, MAX_CACHED_UNITS = 3, contextLost = false
// 3. Normal unit fire (Tank `tnk`, Mortar `mor`, Assault `ass`) NEVER triggers 3D PiP (runCount stays 0!)
// 4. All 4 selective mechanics DO trigger 3D PiP in main battle with single reused WebGLRenderer:
//    [1] Fiber FPV (`fpv_fiber`) & Radio FPV (`fpv`)
//    [2] HQ Spy Satellite (`hq_satellite` -> `sat_recon`, fog held until onImpact)
//    [3] HQ Artillery Salvo (`hq_artillery` -> `mrl`)
//    [4] HQ Cruise Missile (`hq_missile` -> `crm`)
// 5. Phase indicator ("Фаза: ПРОРЫВ" / `#init-compact-phase`) removed from combat UI
// 6. Staff Advice ("Совет штаба") on Mortar smoothly focuses without zoom bounce & arms `fire_mode`
// 7. Supply Truck skips full-ammo Turn 1, then drives and restores `ammo === maxAmmo` after Tank shoots
// 8. Infantry entering a `forest` tile gains `inForestStealth === true`, `concealedFor.enemy === true`,
//    and displays `#cbar-stealth-pill` in combat UI
// 9. Bounded GPU memory & LRU eviction (`cachedUnits <= 3`), 0 pageerror, 0 console.error

import assert from 'node:assert/strict';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { chromium } from 'playwright';

const ROOT_DIR = process.cwd();
const PORT = Number(process.env.GZ_DEMO3D_PORT || 8767);
const URL = process.env.GZ_TEST_URL || `http://127.0.0.1:${PORT}/`;

async function startLocalServer() {
  if (process.env.GZ_TEST_URL) return null;
  const child = spawn(process.execPath, ['scripts/dev_server.mjs'], {
    cwd: ROOT_DIR,
    env: { ...process.env, GZ_PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  await new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('dev_server startup timeout')), 10000);
    child.stdout.on('data', (buf) => {
      if (String(buf).includes(String(PORT))) {
        clearTimeout(timer);
        resolve();
      }
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      reject(new Error(`dev_server exited early with code ${code}`));
    });
  });
  return child;
}

async function waitFrames(page, count = 4) {
  await page.evaluate(
    (n) =>
      new Promise((resolve) => {
        let i = 0;
        const step = () => {
          if (++i >= n) resolve();
          else requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    count
  );
}

async function sampleMemory(page, label, samples) {
  const st = await page.evaluate(() => window.__gzDemo3dStatus || {});
  const rec = {
    label,
    geometries: st.memory?.geometries ?? -1,
    textures: st.memory?.textures ?? -1,
    cachedUnits: st.cachedUnits ?? -1,
    evicted: st.evictedUnitsCount ?? 0,
    contextLost: Boolean(st.contextLost)
  };
  samples.push(rec);
  assert.equal(rec.contextLost, false, `WebGL context lost at ${label}`);
  assert.ok(rec.cachedUnits <= 3, `LRU unitCache exceeded limit (3) at ${label}: ${rec.cachedUnits}`);
  return rec;
}

async function fireUnitAtEnemy(page, attackerTypeId, opts = {}) {
  return page.evaluate(
    ({ tid, forceTargetPos }) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const att = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === tid);
      if (!att) return { ok: false, reason: `no_unit_${tid}` };
      att.ap = Math.max(att.ap || 0, 4);
      att.acted = false;
      att.attacked = false;
      if (att.maxAmmo != null) att.ammo = Math.max(1, att.ammo || att.maxAmmo);

      let tgt = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      if (!tgt) return { ok: false, reason: 'no_enemy' };
      const savedTgt = { x: tgt.x, y: tgt.y, hp: tgt.hp, maxHp: tgt.maxHp, spotted: tgt.spotted, alive: tgt.alive };
      if (forceTargetPos) {
        tgt.x = forceTargetPos.x;
        tgt.y = forceTargetPos.y;
      } else {
        // Place target cleanly inside weapon range on open tile so attack always resolves
        const tx = Math.min(s.width - 2, Math.max(1, att.x));
        const ty = Math.max(1, att.y - (tid === 'mor' ? 3 : 2));
        if (!s.units.some((u) => u.alive && u.uid !== tgt.uid && u.x === tx && u.y === ty)) {
          s.grid[ty][tx].type = 'road';
          tgt.x = tx;
          tgt.y = ty;
        }
      }
      tgt.hp = Math.max(tgt.hp || 0, 260);
      tgt.maxHp = Math.max(tgt.maxHp || 0, 260);
      tgt.spotted = true;
      if (tgt.concealedFor) tgt.concealedFor.player = false;
      s.fog.player[tgt.y][tgt.x] = 0;

      // Clear intervening tiles for direct fire so LOS is unobstructed
      if (tid === 'tnk' || tid === 'ass' || tid === 'inf') {
        const minY = Math.min(att.y, tgt.y);
        const maxY = Math.max(att.y, tgt.y);
        for (let gy = minY; gy <= maxY; gy++) {
          if (s.grid[gy]?.[att.x]) s.grid[gy][att.x].type = 'road';
        }
      }

      s.selectedUnitId = att.uid;
      s.pendingCombat = {
        attackerId: att.uid,
        defenderId: tgt.uid,
        tx: tgt.x,
        ty: tgt.y
      };
      const ammoBefore = att.ammo;
      const t0 = performance.now();
      loop.confirmCombat();
      const elapsedMs = Math.round(performance.now() - t0);
      return {
        ok: true,
        attackerUid: att.uid,
        targetUid: tgt.uid,
        ammoBefore,
        ammoAfter: att.ammo,
        elapsedMs,
        savedTgt
      };
    },
    { tid: attackerTypeId, forceTargetPos: opts.forceTargetPos || null }
  );
}

async function main() {
  let serverProc = null;
  let browser = null;
  const pageErrors = [];
  const consoleErrors = [];
  const memorySamples = [];

  try {
    serverProc = await startLocalServer();
    browser = await chromium.launch({
      headless: true,
      args: [
        '--use-gl=angle',
        '--use-angle=d3d11',
        '--ignore-gpu-blocklist',
        '--no-proxy-server'
      ],
      windowsHide: true
    });
    const context = await browser.newContext({
      viewport: { width: 1366, height: 768 }
    });
    const page = await context.newPage();

    page.on('pageerror', (err) => pageErrors.push(String(err?.stack || err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });

    // 1. Main menu: NO "ДЕМО-БОЙ (3D)" button & NO `demo_3d` in SCENARIO_MAP
    const resp = await page.goto(URL, { waitUntil: 'domcontentloaded', timeout: 25000 });
    assert.equal(resp?.status(), 200, `Expected HTTP 200 at ${URL}`);
    await page.waitForSelector('#menu-route-bakhmut', { state: 'visible', timeout: 15000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 15000 });
    await waitFrames(page, 6);

    const menuAudit = await page.evaluate(async () => {
      const { SCENARIO_MAP } = await import('/src/core/config.js');
      const demoBtn = document.getElementById('menu-demo-3d-btn');
      const menuText = document.getElementById('newbie-hero')?.textContent || '';
      return {
        hasDemoBtn: Boolean(demoBtn),
        hasDemoText: /демо-бой\s*\(3d\)|demo battle\s*\(3d\)/i.test(menuText),
        hasDemoScenario: Boolean(SCENARIO_MAP?.demo_3d)
      };
    });
    assert.equal(menuAudit.hasDemoBtn, false, 'Main menu must NOT have #menu-demo-3d-btn');
    assert.equal(menuAudit.hasDemoText, false, 'Main menu must NOT mention ДЕМО-БОЙ (3D)');
    assert.equal(menuAudit.hasDemoScenario, false, 'SCENARIO_MAP must NOT contain demo_3d');
    console.log('[pip-main] 1. Main menu clean (demo_3d fully removed)');

    // 2. Enter Main Battle "Бахмут" & verify lazy 3D PiP warmup + VRAM safety profile + no phase indicator
    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        operationDifficulty: 'parity',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true
      });
    });
    await page.waitForSelector('#game-screen:not(.hidden)', { timeout: 15000 });
    await page.waitForFunction(() => Boolean(window.__gzDemo3dStatus?.warmedUp), { timeout: 15000 });
    await waitFrames(page, 4);

    const startAudit = await page.evaluate(() => ({
      scenarioId: window.__gzLoop?.state?.scenarioId,
      hasCompactPhase: Boolean(document.getElementById('init-compact-phase')),
      status: window.__gzDemo3dStatus
    }));
    assert.equal(startAudit.scenarioId, 'bakhmut', 'Expected Bakhmut main battle');
    assert.equal(startAudit.hasCompactPhase, false, 'Phase indicator (#init-compact-phase) must be removed from combat UI');
    assert.equal(startAudit.status.pixelRatio, 1, `Expected pixelRatio=1, got ${startAudit.status.pixelRatio}`);
    assert.equal(startAudit.status.shadowMapSize, 512, `Expected shadowMapSize=512, got ${startAudit.status.shadowMapSize}`);
    assert.equal(startAudit.status.maxCachedUnits, 3, `Expected maxCachedUnits=3, got ${startAudit.status.maxCachedUnits}`);
    assert.equal(startAudit.status.runCount, 0, 'runCount must start at 0');
    const baseMem = await sampleMemory(page, 'warmup', memorySamples);
    console.log(`[pip-main] 2. Bakhmut warmup OK (warmupMs=${startAudit.status.warmupMs}ms, pxRatio=1, shadow=512, cached=${baseMem.cachedUnits})`);

    // 3. Normal unit fire (Tank, Mortar, Assault) MUST NOT trigger 3D PiP!
    //    Also test Item 10 (Supply Truck: full-ammo skip BEFORE tank shoots, then resupplies tank AFTER tank shoots!)
    const preShotSupply = await page.evaluate(async () => {
      const { planSafeAutoSupplyTurn } = await import('/src/ui/tacticalDirector.js');
      const s = window.__gzLoop.state;
      const truck = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');
      return planSafeAutoSupplyTurn(s, truck, { rearSupplyAuto: true });
    });
    assert.equal(preShotSupply.skipZeroSec, true, 'Supply truck must NOT run on Turn 1 when all units have full ammo');

    for (const normalType of ['tnk', 'mor', 'ass']) {
      const fireRes = await fireUnitAtEnemy(page, normalType);
      assert.equal(fireRes.ok, true, `Normal unit ${normalType} fire failed: ${JSON.stringify(fireRes)}`);
      await waitFrames(page, 6);
      const st = await page.evaluate(() => ({
        hidden: document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden'),
        active: Boolean(window.__gzDemo3dStatus?.active),
        runCount: window.__gzDemo3dStatus?.runCount || 0
      }));
      assert.equal(st.hidden, true, `Normal unit ${normalType} MUST NOT open 3D PiP`);
      assert.equal(st.active, false, `Normal unit ${normalType} MUST NOT activate 3D PiP`);
      assert.equal(st.runCount, 0, `Normal unit ${normalType} MUST NOT increment 3D PiP runCount (got ${st.runCount})`);
    }
    console.log('[pip-main] 3. Normal fire isolation OK (tnk, mor, ass -> 0 3D PiP triggers)');

    // Verify Item 10 reverse: Tank just fired (ammo < maxAmmo) -> Supply Truck routes & refills Tank ammo to maxAmmo!
    const postShotSupply = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const tnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      const truck = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'supply_truck');
      if (!tnk || !truck) return { ok: false };
      // Ensure all other units have full ammo/HP so tank is the sole ammo-depleted unit under test
      for (const u of s.units) {
        if (u.alive && u.team === 'player' && u.uid !== tnk.uid) {
          if (u.maxAmmo != null) u.ammo = u.maxAmmo;
          if (u.maxBattery != null) u.battery = u.maxBattery;
          u.hp = u.maxHp;
        }
      }
      const ammoBeforeTruck = tnk.ammo;
      const maxAmmo = tnk.maxAmmo;
      truck.ap = truck.maxAp || 5;
      truck.acted = false;
      window.__gzFastAutoBattle = true;
      // Run up to 3 truck turns if tank is further than 1 turn away
      for (let step = 0; step < 3 && tnk.ammo < maxAmmo; step++) {
        truck.ap = truck.maxAp || 5;
        truck.acted = false;
        await loop._executeAutonomousSupplyTact5({ speed: 100 });
      }
      window.__gzFastAutoBattle = false;
      return { ok: true, ammoBeforeTruck, ammoAfterTruck: tnk.ammo, maxAmmo };
    });
    assert.equal(postShotSupply.ok, true, 'Post-shot supply check setup failed');
    assert.ok(postShotSupply.ammoBeforeTruck < postShotSupply.maxAmmo, `Tank should have spent ammo before supply (${postShotSupply.ammoBeforeTruck}/${postShotSupply.maxAmmo})`);
    assert.equal(postShotSupply.ammoAfterTruck, postShotSupply.maxAmmo, `Supply truck MUST restore Tank ammo to max (${postShotSupply.ammoAfterTruck}/${postShotSupply.maxAmmo})`);
    console.log(`[pip-main] 3B. Supply truck Turn-1 skip + post-shot Tank refill OK (${postShotSupply.ammoBeforeTruck} -> ${postShotSupply.ammoAfterTruck}/${postShotSupply.maxAmmo})`);

    // 4A. Selective Mechanic [1/4]: Fiber FPV (`fpv_fiber`) & Radio FPV (`fpv`) -> 3D PiP triggers!
    const fpvFiberFire = await fireUnitAtEnemy(page, 'fpv_fiber');
    assert.equal(fpvFiberFire.ok, true, `Fiber FPV fire failed: ${JSON.stringify(fpvFiberFire)}`);
    await page.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 5000 });
    await waitFrames(page, 4);
    const fiberSt = await page.evaluate(() => window.__gzDemo3dStatus);
    assert.equal(fiberSt.active, true, 'Fiber FPV must activate 3D PiP in Bakhmut');
    assert.equal(fiberSt.lastUnitId, 'fpv_fiber', `Expected fpv_fiber 3D PiP, got ${fiberSt.lastUnitId}`);
    const rendererId1 = fiberSt.rendererId;
    await page.keyboard.press('Space');
    await waitFrames(page, 3);
    const mem1 = await sampleMemory(page, '1_fpv_fiber', memorySamples);

    const fpvRadioFire = await fireUnitAtEnemy(page, 'fpv');
    assert.equal(fpvRadioFire.ok, true, `Radio FPV fire failed: ${JSON.stringify(fpvRadioFire)}`);
    await page.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 5000 });
    await waitFrames(page, 4);
    const radioSt = await page.evaluate(() => window.__gzDemo3dStatus);
    assert.equal(radioSt.active, true, 'Radio FPV must activate 3D PiP in Bakhmut');
    assert.equal(radioSt.lastUnitId, 'fpv', `Expected fpv 3D PiP, got ${radioSt.lastUnitId}`);
    assert.equal(radioSt.rendererId, rendererId1, 'Radio FPV must reuse single WebGLRenderer');
    await page.keyboard.press('Escape');
    await waitFrames(page, 3);
    const mem2 = await sampleMemory(page, '2_fpv_radio', memorySamples);
    console.log(`[pip-main] 4A. FPV (fiber + radio) 3D PiP OK (geos=${mem2.geometries}, tex=${mem2.textures})`);

    // 4B. Selective Mechanic [2/4]: HQ Spy Satellite (`hq_satellite` -> `sat_recon`)
    await page.waitForFunction(() => !window.__gzLoop?.renderer?.hasActiveAnimations?.(), { timeout: 5000 });
    const satSetup = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      // Pick a fogged tile
      let tx = 9;
      let ty = 2;
      for (let y = 1; y < s.height - 1; y++) {
        for (let x = 1; x < s.width - 1; x++) {
          if (s.fog?.player?.[y]?.[x] === 1) {
            tx = x;
            ty = y;
            break;
          }
        }
        if (s.fog?.player?.[ty]?.[tx] === 1) break;
      }
      const fogBefore = s.fog?.player?.[ty]?.[tx];
      s.hqSupport.player.hq_satellite.charges = Math.max(1, s.hqSupport.player.hq_satellite.charges || 1);
      s.hqSupport.player.hq_satellite.cooldownLeft = 0;
      loop.toggleHqMode('hq_satellite');
      loop._handleMapClick(tx, ty);
      return { tx, ty, fogBefore };
    });
    await page.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 5000 });
    await waitFrames(page, 4);
    const satMid = await page.evaluate(({ tx, ty }) => ({
      fogDuring: window.__gzLoop.state.fog?.player?.[ty]?.[tx],
      status: window.__gzDemo3dStatus
    }), { tx: satSetup.tx, ty: satSetup.ty });
    assert.equal(satMid.status.active, true, 'HQ Spy Satellite must activate 3D PiP');
    assert.equal(satMid.status.lastUnitId, 'sat_recon', `Expected sat_recon 3D PiP, got ${satMid.status.lastUnitId}`);
    assert.equal(satMid.status.rendererId, rendererId1, 'HQ Satellite must reuse single WebGLRenderer');
    assert.equal(satMid.fogDuring, satSetup.fogBefore, 'Fog should hold until Satellite onImpact');
    await page.keyboard.press('Space');
    await waitFrames(page, 3);
    const satAfter = await page.evaluate(({ tx, ty }) => ({
      fogAfter: window.__gzLoop.state.fog?.player?.[ty]?.[tx],
      hidden: document.getElementById('demo3d-pip-wrap')?.classList.contains('hidden')
    }), { tx: satSetup.tx, ty: satSetup.ty });
    assert.equal(satAfter.hidden, true, 'Space must close Satellite PiP');
    assert.equal(satAfter.fogAfter, 0, 'Satellite onImpact must reveal sector fog');
    const mem3 = await sampleMemory(page, '3_sat_recon', memorySamples);
    console.log(`[pip-main] 4B. HQ Spy Satellite 3D PiP OK (fog ${satSetup.fogBefore}->${satAfter.fogAfter}, geos=${mem3.geometries}, tex=${mem3.textures})`);

    // 4C. Selective Mechanic [3/4]: HQ Artillery Salvo (`hq_artillery` -> `mrl`)
    await page.waitForFunction(() => !window.__gzLoop?.renderer?.hasActiveAnimations?.(), { timeout: 5000 });
    const artySetup = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const { getHommHqState } = await import('/src/ui/hommLoopHud.js');
      const hq = getHommHqState(s);
      hq.ordersLeft = 2;
      hq.supplyPoints = 200;
      s.hqSupport.player.hq_artillery.charges = Math.max(1, s.hqSupport.player.hq_artillery.charges || 1);
      s.hqSupport.player.hq_artillery.cooldownLeft = 0;
      // Ensure a spotted enemy exists for HQ artillery targeting
      const en = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      en.spotted = true;
      en.hp = Math.max(en.hp || 0, 260);
      en.maxHp = Math.max(en.maxHp || 0, 260);
      s.fog.player[en.y][en.x] = 0;
      s.spottedTiles.push({ team: 'player', x: en.x, y: en.y, radius: 2, source: 'recon', expiresTurn: s.turn + 1 });
      loop.toggleHqMode('hq_artillery');
      loop._handleMapClick(en.x, en.y);
      return { ok: true, tx: en.x, ty: en.y };
    });
    assert.equal(artySetup.ok, true);
    await page.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 5000 });
    await waitFrames(page, 4);
    const artySt = await page.evaluate(() => window.__gzDemo3dStatus);
    assert.equal(artySt.active, true, 'HQ Artillery Salvo must activate 3D PiP');
    assert.equal(artySt.lastUnitId, 'mrl', `Expected mrl 3D PiP for HQ Artillery, got ${artySt.lastUnitId}`);
    assert.equal(artySt.rendererId, rendererId1, 'HQ Artillery must reuse single WebGLRenderer');
    await page.keyboard.press('Space');
    await waitFrames(page, 3);
    const mem4 = await sampleMemory(page, '4_hq_artillery', memorySamples);
    console.log(`[pip-main] 4C. HQ Artillery Salvo 3D PiP OK (geos=${mem4.geometries}, tex=${mem4.textures})`);

    // 4D. Selective Mechanic [4/4]: HQ Cruise Missile (`hq_missile` -> `crm`)
    await page.waitForFunction(() => !window.__gzLoop?.renderer?.hasActiveAnimations?.(), { timeout: 5000 });
    const misSetup = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const { getHommHqState } = await import('/src/ui/hommLoopHud.js');
      const hq = getHommHqState(s);
      hq.ordersLeft = 2;
      hq.supplyPoints = 200;
      s.hqSupport.player.hq_missile.charges = Math.max(1, s.hqSupport.player.hq_missile.charges || 1);
      s.hqSupport.player.hq_missile.cooldownLeft = 0;
      // Disable any enemy SAM so cruise missile isn't intercepted during test
      for (const u of s.units) {
        if (u.team === 'enemy' && (u.typeId === 'sam' || u.typeId === 'ew')) u.alive = false;
      }
      const en = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      en.spotted = true;
      en.hp = Math.max(en.hp || 0, 320);
      en.maxHp = Math.max(en.maxHp || 0, 320);
      s.fog.player[en.y][en.x] = 0;
      loop.toggleHqMode('hq_missile');
      loop._handleMapClick(en.x, en.y);
      return { ok: true, tx: en.x, ty: en.y };
    });
    assert.equal(misSetup.ok, true);
    await page.waitForSelector('#demo3d-pip-wrap:not(.hidden)', { timeout: 5000 });
    await waitFrames(page, 4);
    const misSt = await page.evaluate(() => window.__gzDemo3dStatus);
    assert.equal(misSt.active, true, 'HQ Cruise Missile must activate 3D PiP');
    assert.equal(misSt.lastUnitId, 'crm', `Expected crm 3D PiP for HQ Cruise Missile, got ${misSt.lastUnitId}`);
    assert.equal(misSt.rendererId, rendererId1, 'HQ Cruise Missile must reuse single WebGLRenderer');
    await page.click('#demo3d-pip-wrap');
    await waitFrames(page, 3);
    const mem5 = await sampleMemory(page, '5_hq_missile', memorySamples);
    console.log(`[pip-main] 4D. HQ Cruise Missile 3D PiP OK (geos=${mem5.geometries}, tex=${mem5.textures})`);

    // 5. Item 9 (Advisor -> Mortar smooth focus without zoom jump + fire_mode activation)
    const advisorMortarCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const cam = loop.renderer.renderer3d.camera;
      const mor = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
      const en = s.units.find((u) => u.alive && u.team === 'enemy' && u.typeId !== 'hq_bunker');
      if (!mor || !en) return { ok: false };
      mor.ap = mor.maxAp || 3;
      mor.acted = false;
      mor.attacked = false;
      mor.ammo = mor.maxAmmo || 4;
      en.x = Math.min(s.width - 2, Math.max(1, mor.x));
      en.y = Math.max(1, mor.y - 3);
      en.spotted = true;
      s.fog.player[en.y][en.x] = 0;

      // Put conveyor in strict Tact 3 while Advisor points to Mortar (Tact 2)
      loop._tactState.mode = 'strict';
      loop._tactState.currentTact = 3;
      cam.setUserCameraDistance(36.0);
      cam.snapToGoal(loop.renderer.viewW || 1366, loop.renderer.viewH || 768);
      const distBefore = Number(cam.goalDistance.toFixed(2));

      // Inject mortar advice step and invoke focusGuideStep directly via _computeGuideStep override
      const origCompute = loop._computeGuideStep.bind(loop);
      loop._computeGuideStep = () => {
        loop.uiState.guideStep = {
          kind: 'attack',
          unitId: mor.uid,
          fromTile: { x: mor.x, y: mor.y },
          toTile: { x: en.x, y: en.y }
        };
      };
      loop.uiState.guideOnDemand = false;
      loop.focusGuideStep(false);
      loop._computeGuideStep = origCompute;

      const distAfter = Number(cam.goalDistance.toFixed(2));
      return {
        ok: true,
        selectedId: s.selectedUnitId,
        morId: mor.uid,
        actionMode: s.activeActionMode,
        attackCount: (s.highlights?.attack || []).length,
        tactAfter: loop._tactState.currentTact,
        distBefore,
        distAfter
      };
    });
    assert.equal(advisorMortarCheck.ok, true);
    assert.equal(advisorMortarCheck.selectedId, advisorMortarCheck.morId, 'Advisor must select Mortar');
    assert.equal(advisorMortarCheck.actionMode, 'fire_mode', `Advisor must arm fire_mode for Mortar, got ${advisorMortarCheck.actionMode}`);
    assert.ok(advisorMortarCheck.attackCount >= 1, 'Mortar must have highlighted attack targets after Advisor click');
    assert.equal(advisorMortarCheck.tactAfter, 2, 'Advisor must sync conveyor to Tact 2 for Mortar');
    assert.ok(Math.abs(advisorMortarCheck.distAfter - advisorMortarCheck.distBefore) < 0.5, `Camera zoom must NOT jump on Mortar Advisor click (${advisorMortarCheck.distBefore} -> ${advisorMortarCheck.distAfter})`);
    console.log(`[pip-main] 5. Advisor -> Mortar smooth focus & fire_mode OK (dist ${advisorMortarCheck.distBefore}->${advisorMortarCheck.distAfter}, targets=${advisorMortarCheck.attackCount})`);

    // 6. Item 11 (Forest Stealth: infantry entering forest gets inForestStealth + concealedFor.enemy + UI badge)
    const forestStealthCheck = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const { UnitManager } = await import('/src/core/units.js');
      const inf = s.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'inf' || u.typeId === 'ass'));
      if (!inf) return { ok: false };
      const fx = Math.max(1, inf.x - 1);
      const fy = inf.y;
      // Clear enemies far away (> 3 tiles) and turn adjacent tile into forest
      for (const e of s.units) {
        if (e.alive && e.team === 'enemy' && Math.abs(e.x - fx) + Math.abs(e.y - fy) <= 4) {
          e.x = 1;
          e.y = 1;
        }
      }
      s.spottedTiles = [];
      s.grid[fy][fx].type = 'forest';
      s.grid[fy][fx].felledTrees = false;
      loop._tactState.currentTact = 3;
      inf.ap = inf.maxAp || 4;
      inf.spotted = true; // Verify stale spotted flag clears upon entering forest!
      const mv = UnitManager.moveUnit(s, inf, fx, fy);
      loop.selectUnitById(inf.uid, { noCamera: true });
      const pillText = document.getElementById('cbar-stealth-pill')?.textContent?.trim() || '';
      const miniText = document.querySelector('.ttx-unit-mini')?.textContent?.trim() || '';
      return {
        ok: Boolean(mv?.ok),
        inCover: Boolean(inf.inCover),
        inForestStealth: Boolean(inf.inForestStealth),
        concealedEnemy: Boolean(inf.concealedFor?.enemy),
        spottedAfter: Boolean(inf.spotted),
        pillText,
        miniText
      };
    });
    assert.equal(forestStealthCheck.ok, true, 'Infantry move into forest failed');
    assert.equal(forestStealthCheck.inCover, true, 'Infantry in forest must have inCover === true');
    assert.equal(forestStealthCheck.inForestStealth, true, 'Infantry in forest must have inForestStealth === true');
    assert.equal(forestStealthCheck.concealedEnemy, true, 'Infantry in forest must be concealedFor.enemy === true');
    assert.equal(forestStealthCheck.spottedAfter, false, 'Entering forest away from enemies must clear stale spotted flag');
    assert.ok(/маскировк|camouflag|stealth/i.test(forestStealthCheck.pillText), `Expected forest stealth UI pill, got "${forestStealthCheck.pillText}"`);
    console.log(`[pip-main] 6. Forest Stealth mechanics + UI badge OK ("${forestStealthCheck.pillText}")`);

    // 6B. RC3.1 Playtest Fixes Verification (Map edge mist, Spy Sat golden runner + sync + auto-focus, Mortar gentle zoom, Tank->FPV Fiber auto-switch, Bakhmut Easy 0 MLRS)
    const rc31Check = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const hasMapBoundsUniform = Boolean(r3d?.shaders?.pbr?.u?.uMapBounds);

      // Check Spy Satellite golden contour animation CSS
      const satBtn = document.getElementById('hq-btn-hq_satellite');
      const satHadReady = satBtn?.classList.contains('hq-ready');
      const satWasDisabled = Boolean(satBtn?.disabled);
      if (satBtn) {
        satBtn.disabled = false;
        satBtn.classList.add('hq-ready');
      }
      const satBeforeAnim = satBtn ? getComputedStyle(satBtn, '::before').animationName : '';
      if (satBtn) {
        if (!satHadReady) satBtn.classList.remove('hq-ready');
        satBtn.disabled = satWasDisabled;
      }

      // Check Spy Satellite auto-focus after completion: selected unit must be an actionable player squad
      const selBeforeSat = s.selectedUnitId;
      const satAutoFocusOk = loop._focusNextActionableUnitAfterSatellite(null);
      const selAfterSat = s.units.find((u) => u.uid === s.selectedUnitId);

      // Check Tank finishes turn -> auto-switch reaches FPV Fiber (`fpv_fiber`) in conveyor & free modes
      const tnk = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
      const fiber = s.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');
      let autoSwitchToFiberConveyor = false;
      let autoSwitchToFiberFree = false;
      if (tnk && fiber) {
        const savedUnits = s.units.map((u) => ({ uid: u.uid, ap: u.ap, acted: u.acted, attacked: u.attacked }));
        const savedMode = loop._tactState.mode;
        const savedTact = loop._tactState.currentTact;
        const savedHeld = new Set(loop._heldUnitIdsThisTurn || []);
        for (const u of s.units) {
          if (u.team === 'player' && u.alive && u.uid !== tnk.uid && u.uid !== fiber.uid) {
            u.ap = 0;
            u.acted = true;
          }
        }
        tnk.ap = 0;
        tnk.acted = true;
        fiber.ap = 2;
        fiber.acted = false;
        fiber.attacked = false;
        fiber.ammo = Math.max(1, fiber.ammo || 2);
        fiber.battery = Math.max(1, fiber.battery || 3);
        loop._heldUnitIdsThisTurn.clear();

        // Conveyor mode: Tact 3 Tank finishes -> advances to Tact 2 FPV Fiber
        loop._tactState.mode = 'strict';
        loop._tactState.currentTact = 3;
        s.selectedUnitId = tnk.uid;
        s.activeActionMode = 'normal';
        loop._scheduleAutoNextSquad(tnk.uid, 280);
        await new Promise((r) => setTimeout(r, 520));
        autoSwitchToFiberConveyor = s.selectedUnitId === fiber.uid;

        // Free mode: Tank finishes while FPV Fiber has 1 AP -> auto-switches to FPV Fiber
        loop._tactState.mode = 'free';
        fiber.ap = 1;
        fiber.acted = false;
        s.selectedUnitId = tnk.uid;
        s.activeActionMode = 'normal';
        loop._scheduleAutoNextSquad(tnk.uid, 280);
        await new Promise((r) => setTimeout(r, 520));
        autoSwitchToFiberFree = s.selectedUnitId === fiber.uid;

        // Restore unit states
        for (const snap of savedUnits) {
          const u = s.units.find((x) => x.uid === snap.uid);
          if (u) {
            u.ap = snap.ap;
            u.acted = snap.acted;
            u.attacked = snap.attacked;
          }
        }
        loop._tactState.mode = savedMode;
        loop._tactState.currentTact = savedTact;
        loop._heldUnitIdsThisTurn = savedHeld;
        if (selBeforeSat != null) s.selectedUnitId = selBeforeSat;
      }

      // Check Level 1 Bakhmut Easy (`advantage`) spawns 0 enemy MLRS (`mrl`) across ALL defense presets
      const { createInitialState } = await import('/src/core/state.js');
      const { MapEngine } = await import('/src/core/map.js');
      const { UnitManager } = await import('/src/core/units.js');
      const presets = ['etalon', 'crossfire_atgm', 'ew_fortress', 'roaming_arty', 'elastic_defense'];
      const mrlByPreset = {};
      for (const preset of presets) {
        const st = createInitialState({
          scenarioId: 'bakhmut',
          operationDifficulty: 'advantage',
          defensePreset: preset,
          rngSeed: 2026
        });
        MapEngine.generateMap(st);
        UnitManager.spawnScenarioForces(st, { defensePreset: preset });
        mrlByPreset[preset] = st.units.filter((u) => u.alive && u.team === 'enemy' && u.typeId === 'mrl').length;
      }

      return {
        hasMapBoundsUniform,
        satBeforeAnim,
        satAutoFocusOk,
        selAfterSatTeam: selAfterSat?.team || null,
        selAfterSatAp: selAfterSat?.ap ?? 0,
        autoSwitchToFiberConveyor,
        autoSwitchToFiberFree,
        mrlByPreset
      };
    });
    assert.equal(rc31Check.hasMapBoundsUniform, true, 'PBR shader must expose uMapBounds uniform for smooth map-edge mist');
    assert.ok(rc31Check.satBeforeAnim.includes('satGoldOrbit'), `Spy Satellite button must run satGoldOrbit golden contour animation, got "${rc31Check.satBeforeAnim}"`);
    assert.equal(rc31Check.satAutoFocusOk, true, 'Spy Satellite completion must auto-focus an actionable player squad');
    assert.equal(rc31Check.selAfterSatTeam, 'player', 'Spy Satellite auto-focus must select a player unit');
    assert.ok(rc31Check.selAfterSatAp > 0, `Spy Satellite auto-focus unit must have AP > 0, got ${rc31Check.selAfterSatAp}`);
    assert.equal(rc31Check.autoSwitchToFiberConveyor, true, 'After Tank finishes in conveyor mode, auto-switch must reach fpv_fiber');
    assert.equal(rc31Check.autoSwitchToFiberFree, true, 'After Tank finishes in free mode, auto-switch must reach fpv_fiber with remaining AP');
    for (const [preset, mrlCnt] of Object.entries(rc31Check.mrlByPreset)) {
      assert.equal(mrlCnt, 0, `Level 1 Bakhmut Easy must spawn 0 enemy MLRS for preset "${preset}", got ${mrlCnt}`);
    }
    console.log(`[pip-main] 6B. RC3.1 Playtest Fixes OK (uMapBounds=true, satGoldOrbit, satAutoFocus, tank->fpv_fiber conveyor+free, bakhmut easy MLRS=0 across all 5 presets)`);

    // 7. Bounded GPU Memory Audit
    const maxTex = Math.max(...memorySamples.map((s) => s.textures));
    assert.ok(maxTex <= 68, `Texture memory grew beyond shared PBR pool (<=68): max=${maxTex}`);
    assert.ok(mem5.evicted >= 2, `Expected >=2 LRU evictions across 5 unique 3D PiP shots, got ${mem5.evicted}`);
    assert.equal(pageErrors.length, 0, `Unexpected page errors:\n${pageErrors.join('\n')}`);
    assert.equal(consoleErrors.length, 0, `Unexpected console errors:\n${consoleErrors.join('\n')}`);
    console.log(`[pip-main] PASS — All 4 selective 3D PiP mechanics, normal-fire isolation, VRAM safety, Advisor->Mortar, Supply Truck & Forest Stealth green (0 errors)!`);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (serverProc && !serverProc.killed) {
      serverProc.kill();
    }
  }
}

main().catch((err) => {
  console.error('[pip-main] FAIL:', err);
  process.exit(1);
});

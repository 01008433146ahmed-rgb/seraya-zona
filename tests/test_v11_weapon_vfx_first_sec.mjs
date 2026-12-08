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

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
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
  await page.screenshot({ path: path.join(shotDir, name) });
}

await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.renderer?.renderer3d?.available), { timeout: 25000 });

// Enter Bakhmut Polygon & position assault squad cleanly in SquadCam on an open street corridor next to concrete buildings
const setup = await page.evaluate(async () => {
  localStorage.setItem('gz_onboarding_v1_done', '1');
  const loop = window.__gzLoop;
  const r3d = loop.renderer.renderer3d;
  const raf = () => new Promise((r) => requestAnimationFrame(() => r()));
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
  for (let i = 0; i < 6; i++) await raf();
  const state = loop.state;
  const ass = state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
  if (!ass) return { ok: false, reason: 'no_assault_unit' };

  // Find a clean open street tile (non-building) with a clear 3-tile east/north corridor to target
  let sx = ass.x;
  let sy = ass.y;
  let tx = ass.x;
  let ty = ass.y - 3;
  const isOpen = (gx, gy) => {
    const t = state.grid?.[gy]?.[gx];
    return Boolean(t && t.type !== 'building' && t.type !== 'urban_block' && t.type !== 'water');
  };
  const isOccupied = (gx, gy, exclUid) =>
    state.units.some((u) => u && u.alive && u.uid !== exclUid && u.x === gx && u.y === gy);

  const dirs = [[0, -1], [1, 0], [-1, 0], [0, 1]];
  outer: for (let y = 3; y < state.height - 3; y++) {
    for (let x = 2; x < state.width - 2; x++) {
      if (!isOpen(x, y) || isOccupied(x, y, ass.uid)) continue;
      for (const [dx, dy] of dirs) {
        const x1 = x + dx, y1 = y + dy;
        const x2 = x + dx * 2, y2 = y + dy * 2;
        const x3 = x + dx * 3, y3 = y + dy * 3;
        if (isOpen(x1, y1) && isOpen(x2, y2) && isOpen(x3, y3) && !isOccupied(x3, y3, ass.uid)) {
          // Prefer a street tile next to at least one building so asphalt + nearest wall flash & wall standoff are tested!
          const adjWall = [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([bx, by]) => {
            const bt = state.grid?.[y + by]?.[x + bx];
            return bt && (bt.type === 'building' || bt.type === 'urban_block');
          });
          if (adjWall) {
            sx = x; sy = y; tx = x3; ty = y3;
            break outer;
          }
        }
      }
    }
  }

  ass.x = sx;
  ass.y = sy;
  ass.ap = 9;
  ass.acted = false;
  ass.attacked = false;
  ass.entrenched = false;
  ass.grenades = 3;
  ass.rpgRounds = 3;
  ass.ammo = 10;
  for (let fy = 0; fy < state.height; fy++) {
    for (let fx = 0; fx < state.width; fx++) {
      if (state.fog?.[fy]) state.fog[fy][fx] = 0;
    }
  }
  state.selectedUnitId = ass.uid;
  r3d.enterSquadCam(state, ass, { instant: true });
  loop._recomputeHighlights();
  loop.ui.updateHud(state, loop.uiState);
  for (let i = 0; i < 16; i++) await raf();
  const baseYaw = Math.atan2(-(ty - sy), tx - sx);
  if (r3d._squadCam) {
    r3d._squadCam.targetForwardYaw = baseYaw;
    r3d._squadCam.curForwardYaw = baseYaw;
    r3d._squadCam.targetYaw = baseYaw;
    r3d._squadCam.curYaw = baseYaw;
  }
  r3d.setSquadVisualFacing(ass.uid, baseYaw, true);
  for (let i = 0; i < 8; i++) await raf();
  return { ok: true, uid: ass.uid, sx, sy, tx, ty };
});

if (!setup.ok) {
  console.error('SETUP_FAIL', setup);
  await browser.close();
  server.close();
  process.exit(1);
}

// Helper to run one weapon slot test in browser, pausing at peak to take screenshot from Node
async function testSlot(slotKey, mode, targetTypeId, peakMs, shotName, checkAimBefore = false) {
  const prep = await page.evaluate(async ({ uid, sx, sy, tx, ty, mode, targetTypeId, checkAimBefore }) => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const state = loop.state;
    const raf = () => new Promise((r) => requestAnimationFrame(() => r()));

    // Clean leftover transient FX before starting this slot
    r3d.vfx?.reset?.();
    r3d._fx3d.length = 0;
    r3d._pendingMuzzleBursts.length = 0;
    r3d._blastFlashes.length = 0;
    r3d._unitActionAnims.clear();
    r3d._aimLineSuppressMs = 0;

    // Reset shooter
    const ass = state.units.find((u) => u && u.uid === uid);
    ass.alive = true;
    ass.hp = ass.maxHp || 100;
    ass.x = sx; ass.y = sy;
    ass.ap = 9;
    ass.acted = false;
    ass.attacked = false;
    ass.entrenched = false;
    ass.grenades = 3;
    ass.rpgRounds = 3;
    ass.ammo = 10;

    // Remove previous dummy target on (tx, ty) and spawn fresh target
    for (let i = state.units.length - 1; i >= 0; i--) {
      const u = state.units[i];
      if (u && u.team !== 'player' && u.x === tx && u.y === ty) {
        state.units.splice(i, 1);
      }
    }
    const nextUid = Math.max(900, ...state.units.map((u) => Number(u?.uid) || 0)) + 1;
    const dummy = {
      uid: nextUid,
      id: nextUid,
      typeId: targetTypeId,
      team: 'ai',
      faction: state.aiFaction || 'red',
      x: tx,
      y: ty,
      hp: 320,
      maxHp: 320,
      ap: 2,
      maxAp: 2,
      ammo: 6,
      maxAmmo: 6,
      alive: true,
      spotted: true,
      status: 'combat_ready'
    };
    state.units.push(dummy);
    state.selectedUnitId = ass.uid;
    r3d.enterSquadCam(state, ass, { instant: true });
    loop.setAssaultWeaponMode(mode, { silent: true });
    loop._recomputeHighlights();
    loop.ui.updateHud(state, loop.uiState);
    for (let i = 0; i < 6; i++) await raf();

    // Hover target tile so dotted aiming arc renders BEFORE throw (for Slot 2 verification!)
    let aimVisibleBefore = false;
    if (checkAimBefore) {
      loop.state.hoverTile = { x: tx, y: ty };
      loop.uiState.hoverFireLine = {
        fromX: sx, fromY: sy, toX: tx, toY: ty,
        status: 'clear', isIndirect: false, assaultWeaponMode: 'grenade'
      };
      for (let i = 0; i < 6; i++) await raf();
      aimVisibleBefore = Boolean(r3d.getWeaponVfxTelemetry?.().aimLineVisible);
    }

    // Start live per-frame profiler for active VFX window
    window.__vfxPerfSamples = [];
    window.__vfxPeakTelemetry = null;
    window.__vfxPeakSkeleton = null;
    window.__vfxAimVisibleDuringFlight = false;
    window.__vfxMaxSmokeDuringSlot = 0;
    window.__vfxMaxSparksDuringSlot = 0;
    window.__vfxMaxPuffsDuringSlot = 0;
    window.__vfxMaxRibbonsDuringSlot = 0;
    window.__vfxMaxFlashesDuringSlot = 0;
    window.__vfxStopProfiler = false;
    const prevSpawns = r3d.getWeaponVfxTelemetry().lifetimeSpawns;

    // Trigger combat action!
    const t0 = performance.now();
    loop.state.pendingCombat = { attackerId: ass.uid, targetId: dummy.uid, tx, ty };
    loop.confirmCombat();

    // Async RAF sampler running smoothly in page
    (function sampleLoop() {
      let lastT = performance.now();
      const tick = (now) => {
        const dt = now - lastT;
        lastT = now;
        if (dt > 0 && dt < 200) window.__vfxPerfSamples.push(dt);
        const tel = r3d.getWeaponVfxTelemetry();
        const sk = r3d.getInfantrySkeletonTelemetry();
        const el = now - t0;
        if (tel.totalSmokeCount > window.__vfxMaxSmokeDuringSlot) window.__vfxMaxSmokeDuringSlot = tel.totalSmokeCount;
        if (tel.activeSparks > window.__vfxMaxSparksDuringSlot) window.__vfxMaxSparksDuringSlot = tel.activeSparks;
        if (tel.activePuffs > window.__vfxMaxPuffsDuringSlot) window.__vfxMaxPuffsDuringSlot = tel.activePuffs;
        if (tel.activeRibbons > window.__vfxMaxRibbonsDuringSlot) window.__vfxMaxRibbonsDuringSlot = tel.activeRibbons;
        if (tel.activeFlashes > window.__vfxMaxFlashesDuringSlot) window.__vfxMaxFlashesDuringSlot = tel.activeFlashes;
        if (mode === 'grenade' && el >= 20 && el <= 980 && tel.aimLineVisible) {
          window.__vfxAimVisibleDuringFlight = true;
        }
        if (el >= 180 && el <= 440 && (!window.__vfxPeakTelemetry || tel.activeSparks > window.__vfxPeakTelemetry.activeSparks)) {
          window.__vfxPeakTelemetry = tel;
          window.__vfxPeakSkeleton = sk;
        }
        if (!window.__vfxStopProfiler) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    })();

    return { ok: true, aimVisibleBefore, prevSpawns };
  }, { ...setup, mode, targetTypeId, checkAimBefore });

  // Wait to exact peak phase (0.20–0.40s) and capture screenshot!
  await page.waitForTimeout(peakMs);
  await saveShot(shotName);

  // Let full 1.00s weapon animation + impact/explosion transient particles finish & dissipate cleanly
  const settleWaitMs = mode === 'mg' ? 1400 : 2850;
  await page.waitForTimeout(settleWaitMs);

  const res = await page.evaluate(({ prevSpawns }) => {
    window.__vfxStopProfiler = true;
    const r3d = window.__gzLoop.renderer.renderer3d;
    const afterTel = r3d.getWeaponVfxTelemetry();
    const afterSk = r3d.getInfantrySkeletonTelemetry();
    const sorted = [...window.__vfxPerfSamples].sort((a, b) => a - b);
    const p95 = sorted.length > 0 ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
    const avg = sorted.length > 0 ? sorted.reduce((a, b) => a + b, 0) / sorted.length : 0;
    const spawnsDelta = {
      sparks: afterTel.lifetimeSpawns.sparks - prevSpawns.sparks,
      puffs: afterTel.lifetimeSpawns.puffs - prevSpawns.puffs,
      ribbons: afterTel.lifetimeSpawns.ribbons - prevSpawns.ribbons
    };
    return {
      peakTel: window.__vfxPeakTelemetry,
      peakSk: window.__vfxPeakSkeleton,
      afterTel,
      afterSk,
      spawnsDelta,
      aimVisibleDuringFlight: window.__vfxAimVisibleDuringFlight,
      maxSmoke: window.__vfxMaxSmokeDuringSlot,
      maxSparks: window.__vfxMaxSparksDuringSlot,
      maxPuffs: window.__vfxMaxPuffsDuringSlot,
      maxRibbons: window.__vfxMaxRibbonsDuringSlot,
      maxFlashes: window.__vfxMaxFlashesDuringSlot,
      sampleCount: sorted.length,
      p95FrameMs: Number(p95.toFixed(2)),
      avgFrameMs: Number(avg.toFixed(2))
    };
  }, { prevSpawns: prep.prevSpawns });

  return { slotKey, mode, aimVisibleBefore: prep.aimVisibleBefore, ...res };
}

// Run all 3 weapon slots sequentially with peak-phase screenshots in 0.20–0.42s window!
const slot1 = await testSlot('slot1_rifle', 'mg', 'inf', 265, 'slot1_rifle_peak.png', false);
const slot2 = await testSlot('slot2_grenade', 'grenade', 'inf', 415, 'slot2_grenade_peak.png', true);
const slot3 = await testSlot('slot3_rpg', 'rpg', 'apc', 300, 'slot3_rpg_peak.png', false);

// Dedicated un-paused active-particles frame-budget pass (native RAF vsync timestamps, zero screenshot stall!)
const activePerf = await page.evaluate(async ({ uid, sx, sy, tx, ty }) => {
  const loop = window.__gzLoop;
  const r3d = loop.renderer.renderer3d;
  const state = loop.state;
  const ass = state.units.find((u) => u && u.uid === uid);
  const vfx = r3d.vfx;
  // Pre-warm and then sample 120 consecutive RAF intervals while continuously emitting active low-poly sparks, faceted puffs & ragged ribbons!
  return await new Promise((resolve) => {
    const dts = [];
    let frame = 0;
    let prevTs = 0;
    let maxActiveVfx = 0;
    const totalFrames = 140;
    const warmupFrames = 16;
    const step = (ts) => {
      if (prevTs > 0 && frame >= warmupFrames) {
        const dt = ts - prevTs;
        if (dt > 0 && dt < 200) dts.push(dt);
      }
      prevTs = ts;
      // Continuously drive all 3 shared low-poly pools so every sampled frame renders active particles + amber flashes!
      if (frame === warmupFrames) {
        r3d.spawnAssaultWeaponFx3D(state, 'mg', sx, sy, tx, ty, { attackerUid: ass?.uid });
      } else if (frame === warmupFrames + 48) {
        r3d.spawnAssaultWeaponFx3D(state, 'rpg', sx, sy, tx, ty, { attackerUid: ass?.uid });
      } else if (frame > warmupFrames && (frame % 6) === 0 && vfx) {
        vfx.spawnGrenadeFuseSparksLowPoly(sx * 2 + 1, 1.1, sy * 2 + 1, 0, 1, -2, 2, 0);
      }
      const tel = r3d.getWeaponVfxTelemetry();
      const act = tel.activeSparks + tel.activePuffs + tel.activeRibbons;
      if (act > maxActiveVfx) maxActiveVfx = act;
      frame++;
      if (frame < totalFrames) {
        requestAnimationFrame(step);
      } else {
        dts.sort((a, b) => a - b);
        const p95FrameMs = dts.length ? dts[Math.min(dts.length - 1, Math.floor(dts.length * 0.95))] : 0;
        const avgFrameMs = dts.length ? dts.reduce((a, b) => a + b, 0) / dts.length : 0;
        resolve({
          samples: dts.length,
          maxActiveVfx,
          p95FrameMs: Number(p95FrameMs.toFixed(2)),
          avgFrameMs: Number(avgFrameMs.toFixed(2))
        });
      }
    };
    requestAnimationFrame(step);
  });
}, setup);

const globalChecks = await page.evaluate(() => {
  const r3d = window.__gzLoop.renderer.renderer3d;
  const tel = r3d.getWeaponVfxTelemetry();
  const sk = r3d.getInfantrySkeletonTelemetry();
  const idleArrows = r3d._lastOverlayCounts?.totalMapArrows3d ?? 0;
  return {
    vboSubDataReady: tel.vboSubDataReady,
    rpgTubeMeshReady: tel.rpgTubeMeshReady,
    grenadeMeshReady: tel.grenadeMeshReady,
    idleArrows,
    floatingObjectsCount: sk.floatingCount,
    wallClipCount: sk.wallClipCount,
    floorClipCount: sk.floorClipCount,
    minWallStandoffObservedM: sk.minWallStandoffObservedM
  };
});

// Strict assertions (exit 1 on any violation!)
const failures = [];
const check = (cond, msg) => { if (!cond) failures.push(msg); };

check(pageErrors.length === 0, `pageErrors: ${pageErrors.join(' | ')}`);
check(consoleErrors.length === 0, `consoleErrors: ${consoleErrors.join(' | ')}`);
check(cdnHits === 0, `cdnHits=${cdnHits} !== 0`);
check(globalChecks.vboSubDataReady === true, `vboSubDataReady !== true`);
check(globalChecks.rpgTubeMeshReady === true, `rpgTubeMeshReady !== true`);
check(globalChecks.grenadeMeshReady === true, `grenadeMeshReady !== true`);
check(globalChecks.idleArrows === 0, `idleArrows=${globalChecks.idleArrows} !== 0`);
check(globalChecks.floatingObjectsCount === 0, `floatingObjectsCount=${globalChecks.floatingObjectsCount} !== 0`);
check(globalChecks.wallClipCount === 0, `wallClipCount=${globalChecks.wallClipCount} !== 0`);
check(globalChecks.floorClipCount === 0, `floorClipCount=${globalChecks.floorClipCount} !== 0`);
check(globalChecks.minWallStandoffObservedM >= 0.40, `minWallStandoffObservedM=${globalChecks.minWallStandoffObservedM} < 0.40`);

// Slot 1 — Автомат (А3): 3 impulses x (14 sparks + 2 dark-gray faceted low-poly smoke puffs) + warm amber flash + clean decay
check(slot1.spawnsDelta.sparks >= 36, `slot1 sparks=${slot1.spawnsDelta.sparks} < 36 (expected 3 impulses x 14 sparks)`);
check(slot1.spawnsDelta.puffs === 6, `slot1 puffs=${slot1.spawnsDelta.puffs} !== 6 (expected 3 impulses x 2 puffs)`);
check(slot1.maxFlashes >= 1, `slot1 maxFlashes=${slot1.maxFlashes} < 1`);
check(slot1.maxSmoke <= 96, `slot1 maxSmoke=${slot1.maxSmoke} > 96`);
check(slot1.afterTel.activeSparks === 0 && slot1.afterTel.activePuffs === 0 && slot1.afterTel.activeRibbons === 0 && slot1.afterTel.activeFlashes === 0 && slot1.afterTel.activeFx3d === 0,
  `slot1 post-cleanup leak: ${JSON.stringify(slot1.afterTel)}`);

// Slot 2 — Граната (Г3): NO dotted aiming arc during flight + dark low-poly grenade + orange-yellow fuse sparks + clean decay
check(slot2.aimVisibleDuringFlight === false, `slot2 dotted aiming arc remained visible during grenade flight!`);
check(slot2.spawnsDelta.sparks >= 12, `slot2 fuse sparks=${slot2.spawnsDelta.sparks} < 12`);
check(slot2.maxSparks >= 4, `slot2 peak live fuse sparks=${slot2.maxSparks} < 4`);
check(slot2.spawnsDelta.ribbons === 0, `slot2 unexpected ribbon trails (${slot2.spawnsDelta.ribbons})`);
check(slot2.maxSmoke <= 96, `slot2 maxSmoke=${slot2.maxSmoke} > 96`);
check(slot2.afterTel.activeSparks === 0 && slot2.afterTel.activePuffs === 0 && slot2.afterTel.activeRibbons === 0 && slot2.afterTel.activeFlashes === 0 && slot2.afterTel.activeFx3d === 0,
  `slot2 post-cleanup leak: ${JSON.stringify(slot2.afterTel)}`);

// Slot 3 — РПГ: RPG-7 tube + front core + narrow ragged smoke ribbon + rear conical backblast sparks & 4-6 faceted dust puffs + amber flash + clean decay
check(slot3.spawnsDelta.sparks >= 24, `slot3 backblast/motor sparks=${slot3.spawnsDelta.sparks} < 24`);
check(slot3.spawnsDelta.puffs >= 4 && slot3.spawnsDelta.puffs <= 6, `slot3 backblast puffs=${slot3.spawnsDelta.puffs} not in 4..6`);
check(slot3.spawnsDelta.ribbons >= 5, `slot3 ragged smoke ribbon segments=${slot3.spawnsDelta.ribbons} < 5`);
check(slot3.maxFlashes >= 1, `slot3 maxFlashes=${slot3.maxFlashes} < 1`);
check(slot3.maxSmoke <= 96, `slot3 maxSmoke=${slot3.maxSmoke} > 96`);
check(slot3.afterTel.activeSparks === 0 && slot3.afterTel.activePuffs === 0 && slot3.afterTel.activeRibbons === 0 && slot3.afterTel.activeFlashes === 0 && slot3.afterTel.activeFx3d === 0,
  `slot3 post-cleanup leak: ${JSON.stringify(slot3.afterTel)}`);

// Strict frame-time budget under active particles (p95FrameMs <= 17.0 ms!)
check(activePerf.maxActiveVfx >= 8, `activePerf.maxActiveVfx=${activePerf.maxActiveVfx} < 8`);
check(activePerf.p95FrameMs > 0 && activePerf.p95FrameMs <= 17.0, `activePerf.p95FrameMs=${activePerf.p95FrameMs} > 17.0 ms`);
console.log(JSON.stringify({
  setup,
  globalChecks,
  activePerf,
  slot1: {
    spawnsDelta: slot1.spawnsDelta,
    maxSparks: slot1.maxSparks,
    maxPuffs: slot1.maxPuffs,
    maxFlashes: slot1.maxFlashes,
    maxSmoke: slot1.maxSmoke,
    p95FrameMs: slot1.p95FrameMs,
    avgFrameMs: slot1.avgFrameMs,
    afterClean: {
      sparks: slot1.afterTel.activeSparks,
      puffs: slot1.afterTel.activePuffs,
      ribbons: slot1.afterTel.activeRibbons,
      flashes: slot1.afterTel.activeFlashes,
      fx3d: slot1.afterTel.activeFx3d
    }
  },
  slot2: {
    aimVisibleBefore: slot2.aimVisibleBefore,
    aimVisibleDuringFlight: slot2.aimVisibleDuringFlight,
    spawnsDelta: slot2.spawnsDelta,
    maxSparks: slot2.maxSparks,
    maxRibbons: slot2.maxRibbons,
    maxSmoke: slot2.maxSmoke,
    p95FrameMs: slot2.p95FrameMs,
    avgFrameMs: slot2.avgFrameMs,
    afterClean: {
      sparks: slot2.afterTel.activeSparks,
      puffs: slot2.afterTel.activePuffs,
      ribbons: slot2.afterTel.activeRibbons,
      flashes: slot2.afterTel.activeFlashes,
      fx3d: slot2.afterTel.activeFx3d
    }
  },
  slot3: {
    spawnsDelta: slot3.spawnsDelta,
    maxSparks: slot3.maxSparks,
    maxPuffs: slot3.maxPuffs,
    maxRibbons: slot3.maxRibbons,
    maxFlashes: slot3.maxFlashes,
    maxSmoke: slot3.maxSmoke,
    p95FrameMs: slot3.p95FrameMs,
    avgFrameMs: slot3.avgFrameMs,
    afterClean: {
      sparks: slot3.afterTel.activeSparks,
      puffs: slot3.afterTel.activePuffs,
      ribbons: slot3.afterTel.activeRibbons,
      flashes: slot3.afterTel.activeFlashes,
      fx3d: slot3.afterTel.activeFx3d
    }
  },
  cdnHits,
  failures
}, null, 2));

await browser.close();
server.close();

if (failures.length > 0) {
  console.error('WEAPON_VFX_FIRST_SEC_AUDIT_FAIL:', failures.length);
  process.exit(1);
}
console.log('WEAPON_VFX_FIRST_SEC_AUDIT_PASS');

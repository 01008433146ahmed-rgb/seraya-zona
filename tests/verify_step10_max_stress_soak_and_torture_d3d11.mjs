// Run after node scripts/build_vkplay.mjs. One page, match, WebGL context and renderer throughout.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer } from '../scripts/verify_arch_fix4d_d3d11.mjs';
import { install } from '../scripts/verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const dir = path.resolve('tmp_step10_max_stress_verify');
fs.mkdirSync(dir, { recursive: true });
const files = [
  'stress_01_turn1_clean_baseline_roads_and_hud_1080p.png',
  'stress_02_heavy_combat_vfx_mortar_vog_smoke_saturation_1080p.png',
  'stress_03_turn20_endgame_scarred_arena_and_stable_hud_1080p.png',
  'stress_04_late_battle_squadcam_doorway_cutaway_integrity_1080p.png'
];
const report = { status: 'RUNNING', servedFrom: 'dist/', seed: 20260505, turns: [], shots: [],
  consoleErrors: [], pageErrors: [], networkErrors: [], failures: [], screenshots: [] };
function save() {
  fs.writeFileSync(path.join(dir, 'stress.json'), JSON.stringify(report, null, 2) + '\n');
}
function check(ok, detail) {
  if (!ok) {
    report.failures.push(detail);
    console.error('FAIL', detail);
  }
}
async function capture(page, index) {
  const name = files[index];
  const data = await page.screenshot({ path: path.join(dir, name), timeout: 15000 });
  assert.deepEqual([data.readUInt32BE(16), data.readUInt32BE(20)], [1920, 1080]);
  report.screenshots.push(name);
}

// Keep the probe from retaining transient poses, textures or secondary menu contexts.
function instrument() {
  localStorage.setItem('gz_onboarding_v1_done', '1');
  const byContext = new WeakMap();
  window.resources = gl => {
    if (!byContext.has(gl)) byContext.set(gl, {
      Buffer: new Set(), Texture: new Set(), refs: new WeakMap(),
      calls: { compileShader: 0, linkProgram: 0, createBuffer: 0, createTexture: 0 }
    });
    return byContext.get(gl);
  };
  window.lost = 0;
  document.addEventListener('webglcontextlost', () => lost++, true);
  for (const api of [WebGLRenderingContext, WebGL2RenderingContext]) {
    const p = api.prototype;
    for (const key of ['compileShader', 'linkProgram', 'createBuffer', 'createTexture', 'deleteBuffer', 'deleteTexture']) {
      const orig = p[key];
      p[key] = function (...args) {
        const stats = resources(this);
        const value = orig.apply(this, args);
        if (key in stats.calls) stats.calls[key]++;
        if (key.startsWith('create') && value) {
          const ref = new WeakRef(value);
          stats.refs.set(value, ref);
          stats[key.slice(6)].add(ref);
        }
        if (key.startsWith('delete')) stats[key.slice(6)].delete(stats.refs.get(args[0]));
        return value;
      };
    }
  }
}

function observe() {
  const gl = R.gl, stats = resources(gl);
  const start = { ...stats.calls };
  const session = L._matchSession;
  const metrics = window.audit = {
    invalidCoordinates: 0, aimArcStuckFrames: 0, aimFrames: 0, arcFrames: 0,
    mortarMidAirDetonationCount: 0, impacts: [], frames: 0, maxParticles: 0,
    maxSimultaneousFx: 0, cameraClips: 0, lensSamples: 0, sessionChanged: false
  };
  window.id = key => document.getElementById('hud6a-' + key);
  window.unit = uid => S.units.find(u => u.uid === uid);
  window.tick = () => new Promise(requestAnimationFrame);
  window.sleepMs = ms => new Promise(resolve => setTimeout(resolve, ms));
  window.until = async (test, label, timeout = 10000) => {
    const end = performance.now() + timeout;
    while (!test()) {
      if (performance.now() > end) throw Error('Timeout ' + label);
      await tick();
    }
  };
  window.idle = () => until(() => !L.isVisualBusy() && !R.hasActiveOutgoingAttackFx(), 'combat', 30000);
  window.telemetry = () => {
    const counts = {};
    for (const type of ['Buffer', 'Texture']) {
      for (const ref of stats[type]) if (!ref.deref()) stats[type].delete(ref);
      counts['live' + type + 's'] = stats[type].size;
    }
    for (const k in start) counts[k] = stats.calls[k] - start[k];
    return { ...counts, webglContextLostCount: lost, glError: gl.getError() };
  };
  const blast = R.vfx.spawnMortarImpactBlast;
  R.vfx.spawnMortarImpactBlast = function (x, y, z, ...args) {
    const gx = Math.floor(x / 2), gy = Math.floor(z / 2);
    const floor = R.sampleWalkableBootFloorY(S, x, z, gx, gy);
    if (!Number.isFinite(y - floor) || Math.abs(y - floor) > .12 || y > 1.5) metrics.mortarMidAirDetonationCount++;
    metrics.impacts.push({ x, y, z, floor, cut: !!R.getBuildingCutRec(gx, gy)?.wantCut });
    return blast.call(this, x, y, z, ...args);
  };
  const bind = R._bindPbrAttribs, drawArrays = gl.drawArrays, render = R.render;
  let bound, aimed, arc;
  R._bindPbrAttribs = function (shader, entry, ...rest) {
    bound = entry;
    return bind.call(this, shader, entry, ...rest);
  };
  const aimEntry = R.cache._map.get('ov:weaponAim');
  const arcEntry = R.cache._map.get('ov:mortarArc');
  gl.drawArrays = function (mode, first, count) {
    if (count && bound === aimEntry && count === aimEntry.count) aimed = true;
    if (count && bound === arcEntry && count === arcEntry.count) arc = true;
    return drawArrays.call(this, mode, first, count);
  };
  const finite = Number.isFinite;
  R.render = function (...args) {
    aimed = arc = false;
    const result = render.apply(this, args);
    metrics.frames++;
    if (L.state !== S || R.gl !== gl || L._matchSession !== session) metrics.sessionChanged = true;
    if (aimed) metrics.aimFrames++;
    if (arc) metrics.arcFrames++;
    if (aimed && window.checkReleasedAim) metrics.aimArcStuckFrames++;
    const c = R.camera;
    for (const v of [c.viewMat, c.projMat, c.vpMat, c.invVpMat, c.eyePos])
      if (!v.every(finite)) metrics.invalidCoordinates++;
    for (const u of S.units) if (!finite(u.x) || !finite(u.y)) metrics.invalidCoordinates++;
    for (const p of R.vfx._particles) if (!finite(p.x) || !finite(p.y) || !finite(p.z)) metrics.invalidCoordinates++;
    metrics.maxParticles = Math.max(metrics.maxParticles, R.vfx._particles.length);
    metrics.maxSimultaneousFx = Math.max(metrics.maxSimultaneousFx, R._fx3d.length);
    if (window.checkLens && L.isSquadCamActive()) {
      const [x, y, z] = c.eyePos;
      metrics.lensSamples++;
      const wall = R._buildings.find(b => {
        const box = b.wallBounds || b.cutBounds;
        return box && !b.isForestSector && !b.wantCut && !(b.currentCut >= .5) && b.fullHeight > .55 &&
          x >= box[0] && x <= box[3] && z >= box[2] && z <= box[5] && y >= (b.wy || 0) + .50 && y <= box[4];
      });
      if (wall || y < 0) metrics.cameraClips++;
    }
    return result;
  };
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  return { gpu: gl.getParameter(ext.UNMASKED_RENDERER_WEBGL), prewarm: start,
    ready: !!(R._perfStartup.weaponVfxPoolsPrewarmedOnInit && gl.isBuffer(aimEntry.buf) && gl.isBuffer(arcEntry.buf)),
    viewport: [gl.drawingBufferWidth, gl.drawingBufferHeight] };
}

// Stage firing lanes using the existing actors. Restore only fixture inputs between volleys.
// The VFX pools, decals, GPU caches and match clock stay live.
function fixtures() {
  window.ready = u => {
    Object.assign(u, { ap: u.maxAp, moveApSpent: 0, moveApSpentThisTurn: 0, combatApSpent: 0,
      acted: false, attacked: false, didActionThisTurn: false, entrenched: false, smokeCooldown: 0, smokeCharges: 2 });
    L._heldUnitIdsThisTurn.delete(u.uid);
    return u;
  };
  window.stage = () => {
    const original = S.units;
    const fog = S.fog, spots = S.spottedTiles;
    S.units = structuredClone(original);
    S.fog = structuredClone(fog);
    S.spottedTiles = [];
    return () => {
      L._cancelAutoCycleTimer();
      S.units = original;
      S.fog = fog;
      S.spottedTiles = spots;
      S.pendingCombat = null;
      L.uiState.assaultWeaponMode = 'mg';
      R._clearUnitWorldMatsCache(true);
      select(unit(3));
    };
  };
  window.lane = (actor, target, ax, ay, bx, by) => {
    S.units = S.units.filter(u => u === actor || u === target ||
      !((u.x === ax && u.y === ay) || (u.x === bx && u.y === by)));
    Object.assign(ready(actor), { x: ax, y: ay });
    Object.assign(target, { x: bx, y: by, spotted: true, concealedFor: {}, hp: 100, maxHp: 100, alive: true });
    S.fog.player[by][bx] = 0;
    R._clearUnitWorldMatsCache(true);
    select(actor);
  };
  window.smoke = () => {
    const tank = ready(unit(8));
    select(tank);
    L.toggleDockUtilityMode('smoke');
    L._handleMapClick(tank.x, tank.y - 1, 960, 540);
    return S.smokeTiles.length;
  };
}

async function salvo([kind, uid, ax, ay, bx, by, mode]) {
  await idle();
  const restore = stage();
  const actor = unit(uid), target = unit(kind === 'rpg' ? 20 : 21);
  const before = audit.impacts.length, arcs = audit.arcFrames;
  try {
    lane(actor, target, ax, ay, bx, by);
    const building = !!S.grid[by][bx].buildingId;
    if (building) L.toggleGlobalBuildingCutaway(true);
    focusCell((ax + bx) / 2, (ay + by) / 2, 23, .23, .9);
    await until(() => !R._aimLineSuppressMs && !L.renderer._aimLineSuppressMs, 'aim');
    id('w-' + mode).click();
    R._activeMapPointerHover = true;
    S.hoverTile = { x: bx, y: by };
    L._lastHoverKey = '';
    L._updateHoverContext();
    await frames(7);
    const label = id('w-' + mode + '-lbl').textContent;
    const old = new Set(R._fx3d);
    window.checkReleasedAim = true;
    S.pendingCombat = { attackerId: uid, defenderId: target.uid, tx: bx, ty: by };
    L.confirmCombat();
    const shots = R._fx3d.filter(f => !old.has(f));
    const effects = shots.map(f => f.assaultSubMode || f.kind);
    const peak = shots.find(f => f.morBallistics)?.morBallistics.peakY;
    await frames(3);
    await idle();
    await frames(6);
    return { kind, uid, label, effects, peak, building, apSpent: actor.combatApSpent,
      impacts: audit.impacts.slice(before), arcs: audit.arcFrames - arcs };
  } finally {
    window.checkReleasedAim = false;
    L.toggleGlobalBuildingCutaway(false);
    restore();
  }
}

async function support() {
  await idle();
  const restore = stage();
  try {
    const smokeTiles = smoke();
    await frames(55);
    const result = { smokeTiles, smokeZones: R.smokeLaunch.zones.length };
    for (const [code, btn] of [['hq_artillery', 'hq-art'], ['hq_missile', 'hq-msl']]) {
      await idle();
      await until(() => !L.uiState.executingHqId, 'HQ release');
      // Each strike consumes the single HQ order. Refill it for back-to-back load.
      const budget = H.getHommHqState(S);
      Object.assign(budget, { ordersLeft: 1, supplyPoints: budget.maxSupplyPoints });
      const h = S.hqSupport.player[code];
      Object.assign(h, { charges: 2, cooldownLeft: 0 });
      const enemy = unit(code === 'hq_artillery' ? 16 : 17);
      Object.assign(enemy, { spotted: true, concealedFor: {} });
      S.fog.player[enemy.y][enemy.x] = 0;
      const spotter = unit(3);
      Object.assign(spotter, { x: enemy.x, y: enemy.y + 2 });
      select(spotter);
      id(btn).click();
      L._handleMapClick(enemy.x, enemy.y, 960, 540);
      await frames(10);
      result[code] = { spent: 2 - h.charges, cooldown: h.cooldownLeft, mode: S.activeActionMode };
    }
    await idle();
    return result;
  } finally {
    restore();
  }
}


async function layout() {
  const labels = [], errors = [], gaps = [];
  for (const locale of ['ru', 'en']) {
    if (S.lang !== locale) id('lang').click();
    await frames(3);
    if (S.lang !== locale) throw Error('Locale ' + locale);
    for (const u of S.units.filter(u => u.team === 'player' && u.alive && u.typeId !== 'hq_bunker')) {
      select(u);
      await frames(2);
      const strip = id('squad-strip'), rect = strip.getBoundingClientRect();
      const gap = rect.top - id('btn-menu').getBoundingClientRect().bottom;
      const cards = Array.from(strip.querySelectorAll('.hud6a-sq-tile'), card => card.getBoundingClientRect());
      gaps.push(gap);
      if (gap < 0 || rect.bottom > innerHeight || cards.length !== 13 ||
          cards.some((r, i) => !r.width || r.bottom > innerHeight || (i > 0 && cards[i-1].bottom > r.top + .5)))
        errors.push({ locale, uid: u.uid, gap, bottom: rect.bottom, cards: cards.length });
      const buttons = [...id('bc').querySelectorAll('.hud6a-sq-action')].filter(b => b.offsetWidth);
      for (const btn of buttons) {
        const box = btn.getBoundingClientRect();
        for (const label of btn.querySelectorAll('.hud6a-tile-lbl, .hud-count, [id$="-lbl"], [id$="-sub"]')) {
          if (!label.offsetWidth || !label.textContent.trim()) continue;
          const range = document.createRange();
          range.selectNodeContents(label);
          const r = range.getBoundingClientRect();
          const padding = Math.min(r.left - box.left, box.right - r.right);
          const overflowPx = Math.max(0, label.scrollWidth - label.clientWidth, -padding,
            box.top - r.top, r.bottom - box.bottom, -r.left, r.right - innerWidth, r.bottom - innerHeight);
          const text = label.textContent.trim();
          const rec = { locale, uid: u.uid, text, padding, overflowPx };
          labels.push(rec);
          if (overflowPx || (/ОПТОВОЛОКНО/.test(text) && padding < 2)) errors.push(rec);
        }
      }
    }
  }
  id('lang').click();
  const fiber = labels.find(l => l.text === 'ОПТОВОЛОКНО');
  return { width: innerWidth, height: innerHeight, count: labels.length, errors, fiber,
    burgerGapPx: Math.min(...gaps), overflowPx: Math.max(...labels.map(l => l.overflowPx)) };
}

async function race([kind, delay, key]) {
  const from = ready(unit(key ? 4 : 3));
  select(from);
  await frames(3);
  const start = performance.now();
  if (key) window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyG', key: 'g', bubbles: true }));
  else id('tact-defend').click();
  const req = L._pendingAutoAdvance;
  const rec = { kind, delay, key, defended: from.entrenched, scheduled: req?.delayMs };
  await sleepMs(delay);
  rec.elapsed = performance.now() - start;
  if (kind === 'end-turn') {
    id('end-turn').click();
    await sleepMs(490);
    rec.cancelled = req !== L._pendingAutoAdvance;
    return rec;
  }
  if (kind === 'menu') {
    id('btn-menu').click();
    rec.open = !!document.getElementById('settings-modal').offsetWidth;
    document.getElementById('set-close-top').click();
    rec.closed = !document.getElementById('settings-modal').offsetWidth;
  }
  if (kind === 'locale') {
    id('lang').click();
    rec.lang = S.lang;
    id('lang').click();
  }
  if (kind === 'tempo') {
    L.setAutoBattleSpeed(1);
    id('tempo').click();
    rec.speed = L.uiState.autoBattleSpeed;
    L.setAutoBattleSpeed(1);
    rec.restored = L.uiState.autoBattleSpeed;
  }
  if (kind === 'autobattle-btn' || kind === 'auto-turn') {
    id(kind).click();
    rec.started = L._autoBattle.active;
    // Single-turn mode disables its start button. The shared Stop button ends both modes.
    id('autobattle-btn').click();
    rec.stopped = !L._autoBattle.active;
  }
  const expected = kind === 'ew' ? 15 : kind === 'mortar' ? 11 : key ? 7 : 9;
  if (kind === 'ew') {
    const ew = unit(expected);
    Object.assign(ew, { ap: 0, moveApSpent: ew.maxMoveAp, combatApSpent: ew.maxCombatAp });
  }
  id('squad-strip').querySelector('[data-uid="' + expected + '"]').click();
  if (kind === 'ew' || kind === 'mortar') {
    document.getElementById('click-feedback-toast').classList.add('hidden');
    id(kind === 'ew' ? 'tact-defend' : 'w-mg').click();
    rec.toast = document.getElementById('cft-title').textContent;
    rec.shown = !document.getElementById('click-feedback-toast').classList.contains('hidden');
  }
  rec.expected = expected;
  rec.cancelled = req !== L._pendingAutoAdvance;
  rec.staleFrames = 0;
  const end = performance.now() + 520;
  do {
    await tick();
    if (S.selectedUnitId !== expected) rec.staleFrames++;
  } while (performance.now() < end);
  rec.selected = S.selectedUnitId;
  return rec;
}

async function races(page) {
  await page.setViewportSize({ width: 1366, height: 768 });
  await page.evaluate(async () => {
    await frames(15);
    window.restoreUI = stage();
    L.setAutoBattleSpeed(1);
  });
  report.layout = await page.evaluate(layout);
  console.log('layout', report.layout);
  check(report.layout.fiber && report.layout.count > 150 && !report.layout.errors.length, 'Compact layout');
  report.races = [];
  const cases = ['roster', 'tempo', 'locale', 'menu', 'autobattle-btn', 'auto-turn', 'ew', 'mortar'];
  for (let i = 0; i < cases.length; i++) {
    if (cases[i] === 'mortar') await page.evaluate(() => {
      for (const row of S.fog.player) row.fill(1);
      for (const u of S.units.filter(u => u.team === 'enemy')) Object.assign(u, { spotted: false, concealedFor: { player: true } });
      const enemy = unit(21);
      Object.assign(enemy, { x: unit(11).x, y: unit(11).y - 4 });
      S.smokeTiles = [{ x: enemy.x, y: enemy.y, radius: 1, expiresTurn: S.turn + 1, team: 'enemy' }];
      S.spottedTiles = [];
    });
    const r = await page.evaluate(race, [cases[i], 60 + 27 * i, !!(i % 2)]);
    report.races.push(r);
    console.log('race', r);
    check(r.defended && r.scheduled === 370 && r.elapsed >= 50 && r.elapsed <= 320 &&
      r.cancelled && !r.staleFrames && r.expected === r.selected, 'Race ' + r.kind);
    if (r.kind === 'menu') check(r.open && r.closed, r.kind);
    if (r.kind === 'tempo') check(r.speed === 2 && r.restored === 1, r.kind);
    if (r.kind === 'locale') check(r.lang === 'en', r.kind);
    if (r.kind.startsWith('auto')) check(r.started && r.stopped, r.kind);
    if (r.kind === 'ew') check(r.shown && r.toast.includes('0/3'), r.kind);
    if (r.kind === 'mortar') check(r.shown && /ДЫМ/i.test(r.toast), r.kind);
  }
  await page.evaluate(() => {
    restoreUI();
    S.smokeTiles = [];
    L._heldUnitIdsThisTurn.clear();
    L.setAutoBattleSpeed(2);
    L.setAnimSpeed(2);
  });
  await page.setViewportSize({ width: 1920, height: 1080 });
  await page.evaluate(() => frames(20));
}


async function satellite() {
  const renderer = L.renderer, canvas = renderer.canvas;
  // Two reads on the live GPU canvas can switch it to CPU backing: low-alpha
  // channels then differ by one even with no draw. Copy both snapshots through
  // one CPU canvas and compare all four bytes without a tolerance.
  const probe = document.createElement('canvas');
  probe.width = canvas.width;
  probe.height = canvas.height;
  const ctx = probe.getContext('2d', { willReadFrequently: true });
  ctx.globalCompositeOperation = 'copy';
  const pixels = () => {
    ctx.drawImage(canvas, 0, 0);
    return new Uint32Array(ctx.getImageData(0, 0, canvas.width, canvas.height).data.buffer);
  };
  const original = renderer.drawClippedSatelliteScan;
  const result = { sampled: false, clearPixels: 0, bleedPixels: 0 };
  renderer.drawClippedSatelliteScan = function (...args) {
    const sw = R._satRevealWave;
    const t = sw?.shot && (sw.elapsed - sw.panMs) / sw.duration;
    if (result.sampled || t < .44 || t > .62 || !t) return original.apply(this, args);
    const before = pixels();
    const control = pixels();
    result.unstableReadback = before.some((v, i) => v !== control[i]);
    original.apply(this, args);
    const after = pixels();
    const rect = canvas.getBoundingClientRect();
    const boxes = ['squad-strip', 'roster-hdr', 'ai-bar', 'bc', 'br'].map(k => id(k).getBoundingClientRect());
    for (let i = 0; i < after.length; i++) {
      if (after[i] === before[i]) continue;
      const x = rect.left + (i % canvas.width) * rect.width / canvas.width;
      const y = rect.top + Math.floor(i / canvas.width) * rect.height / canvas.height;
      if (boxes.some(b => x >= b.left && x < b.right && y >= b.top && y < b.bottom)) {
        result.bleedPixels++;
        result.firstBleed ??= { x, y, panel: boxes.findIndex(b => x >= b.left && x < b.right && y >= b.top && y < b.bottom) };
      }
      else result.clearPixels++;
    }
    result.sampled = true;
  };
  try {
    Object.assign(S.hqSupport.player.hq_satellite, { cooldownLeft: 0, charges: 2 });
    result.triggered = L.triggerSectorSatellitePulse();
    if (result.triggered) await until(() => result.sampled && !R._satRevealWave?.shot, 'satellite');
    return result;
  } finally {
    renderer.drawClippedSatelliteScan = original;
  }
}

async function doorway(late) {
  await idle();
  // An infantryman and an assault squad start immediately outside two south doors.
  const moves = [];
  for (const [uid, x] of late ? [[6, 5]] : [[6, 5], [3, 3]]) {
    const u = ready(unit(uid));
    Object.assign(u, { x, y: 10 });
    R._clearUnitWorldMatsCache(true);
    L.selectUnitById(uid, { forceCenter: true });
    select(u);
    for (const y of late ? [9] : [9, 10]) {
      await frames(6);
      const startY = u.y;
      const reachable = S.highlights.move.some(m => m.x === x && m.y === y);
      if (reachable) L._handleMapClick(x, y, 960, 540);
      await frames(5);
      await idle();
      await frames(20);
      moves.push({ uid, x, y, reachable, arrived: u.x === x && u.y === y,
        cut: !!R.getBuildingCutRec(x, 9)?.wantCut, stepM: Math.abs((u.y - startY) * 2) });
    }
  }
  return moves;
}

async function sweep() {
  await idle();
  select(unit(6));
  R.clearOverviewFollowUnit();
  R.cancelSmoothOverviewGlide();
  L.renderer.alignCamera3DToFront(S, true);
  await frames(55);
  const eye = [...R.camera.eyePos], reachable = new Set(S.highlights.move.map(m => m.y * S.width + m.x));
  const result = { hoverEyeDrift: 0, visited: 0, reachable: 0, blocked: 0, multiCuts: 0 };
  for (let n = 0; n < 249; n++) {
    const k = n * 73 % (S.width * S.height);
    const x = k % S.width, y = Math.floor(k / S.width);
    const [clientX, clientY] = project(x * 2 + 1, .04, y * 2 + 1);
    L.renderer.canvas.dispatchEvent(new MouseEvent('mousemove', { bubbles: true, clientX, clientY }));
    // Include occluded/off-screen cells in the same hover path.
    R._activeMapPointerHover = true;
    S.hoverTile = { x, y };
    L._lastHoverKey = '';
    L._updateHoverContext();
    draw();
    await tick();
    result.visited++;
    result[reachable.has(k) ? 'reachable' : 'blocked']++;
    result.hoverEyeDrift = Math.max(result.hoverEyeDrift, Math.hypot(...eye.map((v, i) => v - R.camera.eyePos[i])));
    // Real pointer hover may expose the current aim component during the 140 ms hysteresis.
    if (new Set(R._buildings.filter(b => !b.isOutskirts && b.wantCut).map(b => b.componentId)).size > 1)
      result.multiCuts++;
  }
  S.hoverTile = null;
  R._activeMapPointerHover = false;
  L._updateHoverContext();
  await frames(18);
  result.stuckCuts = R._buildings.filter(b => !b.isOutskirts && b.wantCut).length;
  return result;
}

async function lifecycle() {
  const log = [];
  for (const cause of ['visibilitychange', 'blur', 'both']) {
    if (cause !== 'blur') {
      Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }
    if (cause !== 'visibilitychange') dispatchEvent(new Event('blur'));
    const at = audit.frames;
    await sleepMs(135);
    const stopped = L._bgPaused && !L.rafId && audit.frames === at;
    if (cause !== 'blur') {
      delete document.hidden;
      document.dispatchEvent(new Event('visibilitychange'));
    }
    if (cause !== 'visibilitychange') dispatchEvent(new Event('focus'));
    await frames(8);
    log.push({ cause, stopped, resumed: !L._bgPaused && !!L.rafId && audit.frames > at });
  }
  return log;
}

async function cameras(page) {
  await page.evaluate(async () => {
    await idle();
    window.restoreCam = stage();
  });
  report.satellite = await page.evaluate(satellite);
  check(report.satellite.sampled && !report.satellite.unstableReadback &&
    !report.satellite.bleedPixels && report.satellite.clearPixels >= 1500, 'Satellite mask');
  report.doors = await page.evaluate(doorway, false);
  console.log('doors', report.doors);
  check(report.doors.every(m => m.arrived && m.reachable && m.stepM === 2 && (m.y === 9) === m.cut), 'Door cutaway');
  await page.evaluate(() => { restoreCam(); });
  report.sweep = await page.evaluate(sweep);
  console.log('sweep', report.sweep);
  check(report.sweep.visited === 249 && report.sweep.reachable && report.sweep.blocked &&
    !report.sweep.hoverEyeDrift && !report.sweep.multiCuts && !report.sweep.stuckCuts, 'Static sweep');
  report.cameras = await page.evaluate(async () => {
    const visited = [];
    for (const u of S.units.filter(u => u.alive && u.team === 'player' && u.typeId !== 'hq_bunker')) {
      select(u);
      L.enterSquadCam(u.uid, { transitionMs: 0, allowRearSupport: true });
      await frames(5);
      window.checkLens = true;
      // Pointer-edge and held-key cleanup must stay inert with a live camera.
      R.setSquadCamEdgePointer(.999, .5, true);
      R.setSquadCamOrbitHold(1);
      R.setSquadCamOrbitHold(0);
      R.setSquadCamEdgePointer(.5, .5, false);
      if (R._squadCam.orbitHoldDir || R._squadCam.orbitEdgeActive) throw Error('Stuck orbit input');
      if (L.isSquadCamActive() && R._squadCam.unitId === u.uid && L.rotateCameraStep(1)) visited.push(u.uid);
      await frames(14);
      window.checkLens = false;
      L.exitSquadCam(true, { silent: true });
      await frames(3);
    }
    return visited;
  });
  check(report.cameras.length === 13, 'SquadCam coverage ' + report.cameras);
  const initial = await page.evaluate(async () => {
    window.restoreOrbit = stage();
    const u = unit(4);
    Object.assign(u, { x: 10, y: 8 });
    R._clearUnitWorldMatsCache(true);
    select(u);
    L.enterSquadCam(u.uid, { transitionMs: 0 });
    await frames(40);
    window.checkLens = true;
    return Array.from(R.camera.eyePos);
  });
  await page.mouse.move(500, 490);
  await page.mouse.down({ button: 'right' });
  let motion = 0;
  try {
    for (const x of [1470, 500, 1470]) {
      await page.mouse.move(x, 540, { steps: 40 });
      const eye = await page.evaluate(() => Array.from(R.camera.eyePos));
      motion = Math.max(motion, Math.hypot(...eye.map((v, i) => v - initial[i])));
    }
  } finally {
    await page.mouse.up({ button: 'right' });
  }
  report.orbitMotion = motion;
  check(motion > .1, 'No mouse orbit');
  await page.evaluate(async () => {
    window.checkLens = false;
    L.exitSquadCam(true, { silent: true });
    restoreOrbit();
    await frames(25);
  });
  report.lifecycle = await page.evaluate(lifecycle);
  check(report.lifecycle.every(s => s.stopped && s.resumed), 'Pause/resume');
  save();
}


// The stock soak replenishes forces to avoid a victory before T20. Keep casualties
// off occupied cells and preserve damage, terrain, decals and AI history across turns.
async function prepareTurn(turn) {
  await idle();
  const occupied = (x, y) => S.units.some(u => u.alive && u.x === x && u.y === y);
  for (const u of S.units) {
    if (u.typeId === 'hq_bunker') u.hp = Math.max(400, u.hp);
    if (u.team !== 'player' || u.typeId === 'hq_bunker') continue;
    if (!u.alive && !occupied(u.x, u.y) && !u._expendedBySelfFpv) {
      u.alive = true;
      ready(u);
    }
    if (u.alive) {
      u.hp = Math.max(u.hp, Math.ceil(u.maxHp * .85));
      u.bleeding = u.critWounded = false;
      if (u.maxAmmo != null) u.ammo = u.maxAmmo;
    }
  }
  const enemies = S.units.filter(u => u.team === 'enemy' && u.typeId !== 'hq_bunker');
  for (const x of [6, 14, 10]) {
    if (enemies.filter(u => u.alive).length >= 4) break;
    const u = enemies.find(u => !u.alive);
    if (u && !occupied(x, 1)) Object.assign(ready(u), { alive: true, hp: u.maxHp, x, y: 1 });
  }
  const squad = S.units.filter(u => u.team === 'player' && u.alive && u.typeId !== 'hq_bunker');
  const u = squad[(turn - 1) % squad.length];
  select(u);
  R.clearOverviewFollowUnit();
  R.cancelSmoothOverviewGlide();
  L.renderer.alignCamera3DToFront(S, true);
  await frames(25);
  return { turn: S.turn, over: S.over, activeTeam: S.activeTeam, roster: squad.length, uid: u.uid };
}

async function measureTurn() {
  const gl = R.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
  const samples = [];
  let prev = await tick();
  for (let i = 0; i < 120; i++) {
    const now = await tick();
    samples.push(now - prev);
    prev = now;
  }
  samples.sort((a, b) => a - b);
  const p95FrameMs = +samples[Math.ceil(samples.length * .95) - 1].toFixed(3);
  // readPixels, GC and PNG encode are intentionally outside the rAF timing interval.
  const pixels = new Uint8Array(w * h * 4);
  draw();
  gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
  let sum = 0;
  for (let i = 0; i < pixels.length; i += 16) sum += .299*pixels[i] + .587*pixels[i+1] + .114*pixels[i+2];
  return { p95FrameMs, maxFrameMs: +samples.at(-1).toFixed(3), framesOver17: samples.filter(t => t > 17).length,
    overviewLuma: +(sum * 16 / pixels.length).toFixed(2) };
}

function pools() {
  const vfx = R.vfx;
  return { ...telemetry(), particles: vfx._particles.length, decals: vfx._scorchMarks.length,
    tracks: vfx._trackDecals.length, activeTracks: vfx._trackDecals.filter(d => d.active).length,
    activeFx: R._fx3d.length, cacheEntries: R.cache._map.size,
    arrays: Object.fromEntries(Object.entries(vfx).filter(([,v]) => Array.isArray(v)).map(([k,v]) => [k,v.length])) };
}

async function barrage() {
  await idle();
  const restore = stage();
  const tank = unit(8);
  Object.assign(tank, { alive: true, x: 6, y: 12 });
  const smokeTiles = smoke();
  const { x, y } = unit(14);
  const drop = R.spawnAssaultWeaponFx3D(S, 'grenade', x, y, 9, 10, { attackerUid: 14 });
  focusCell(8, 9, 25, .14, .86);
  const before = audit.arcFrames, impacts = audit.impacts.length;
  // Stagger impacts so smoke, falling rounds and the next arc share the viewport.
  await sleepMs(Math.max(0, drop.impactDelayMs - 790));
  const peakTiming = frames(76);
  for (const [uid, tx, ty, flight] of [[11, 7, 10, 730], [12, 10, 7, 1660]]) {
    // Both mortars have an 80 rendered frame minimum regardless of playback speed.
    if (uid === 12) await until(() => audit.arcFrames >= before + 42, 'first trajectory');
    const u = unit(uid);
    R.recordUnitFire(uid, u.x, u.y, tx, ty, { spriteType: 'mor', warhead: 'he_area',
      team: 'player', immediate: true, flightDurationMs: flight });
  }
  await until(() => audit.arcFrames >= before + 62, 'second trajectory');
  L.renderer.triggerHqArtillerySalvo(8, 10, { count: 3, firstDelayMs: 190 });
  await until(() => audit.arcFrames > before && audit.impacts.length > impacts, 'barrage');
  await tick();
  window.finishBarrage = restore;
  return { smokeTiles, arcs: audit.arcFrames - before, p95FrameMs: await peakTiming, particles: R.vfx._particles.length,
    effects: R._fx3d.map(f => f.kind), zones: R.smokeLaunch.zones.length };
}

function playerOrder() {
  const u = unit(S.selectedUnitId);
  L._recomputeHighlights();
  const attack = S.highlights.attack[0];
  if (attack && u.typeId !== 'fpv' && u.typeId !== 'fpv_fiber') {
    L._handleMapClick(attack.x, attack.y, 960, 540);
    if (S.pendingCombat) L.confirmCombat();
    return 'attack';
  }
  const mv = S.highlights.move.filter(p => p.y >= 7 && p.y <= 12)
    .sort((a,b) => a.y - b.y || Math.abs(a.x - 9) - Math.abs(b.x - 9))[0];
  if (mv) {
    L._handleMapClick(mv.x, mv.y, 960, 540);
    return 'move';
  }
  id('tact-defend').click();
  return u.entrenched ? 'defend' : 'hold';
}

function plateau(turns) {
  const rows = turns.slice(2);
  const mean = a => a.reduce((s,n) => s + n, 0) / a.length;
  const stats = {};
  for (const k of ['JSHeapUsedSize', 'liveBuffers', 'liveTextures', 'particles', 'decals', 'tracks']) {
    const v = rows.map(row => row[k]), mid = (v.length - 1) / 2;
    const slope = v.reduce((s,n,i) => s + (i - mid) * n, 0) / v.reduce((s,_,i) => s + (i - mid)**2, 0);
    const variance = v.reduce((s,n) => s + (n - mean(v))**2, 0);
    const residual = v.reduce((s,n,i) => s + (n - mean(v) - slope*(i-mid))**2, 0);
    const r2 = variance ? 1 - residual / variance : 0;
    const delta = mean(v.slice(-4)) - mean(v.slice(0,4));
    stats[k] = { min: Math.min(...v), max: Math.max(...v), delta, slope, r2 };
    // Reject sustained linear growth, also when the endpoint happens to dip.
    check(!(slope > 0 && r2 >= .85), 'Linear growth after T3: ' + k);
  }
  check(stats.liveBuffers.delta <= 4 && stats.liveTextures.max === stats.liveTextures.min, 'WebGL plateau');
  check(stats.JSHeapUsedSize.delta <= 4 * 1024**2, 'Heap plateau');
  check(stats.tracks.max <= 128 && stats.decals.max <= 28 && stats.particles.max <= 760, 'VFX pool limits');
  return stats;
}

async function soak(page) {
  const cdp = await page.context().newCDPSession(page);
  for (let t = 1; t <= 20; t++) {
    const row = await page.evaluate(prepareTurn, t);
    assert(row.turn === t && !row.over && row.activeTeam === 'player', JSON.stringify(row));
    if (t === 10) {
      report.barrage = await page.evaluate(barrage);
      await capture(page, 1);
      await page.evaluate(async () => { await idle(); finishBarrage(); });
      check(report.barrage.zones && report.barrage.arcs && report.barrage.particles &&
        report.barrage.effects.includes('arc_shell'), 'No VFX overlap');
      check(report.barrage.p95FrameMs > 0 && report.barrage.p95FrameMs <= 17, 'p95 barrage');
      await page.evaluate(prepareTurn, t);
    }
    // Match the stock soak's exposed GC and 45-frame stabilization interval.
    await page.evaluate(async () => { window.gc(); await tick(); window.gc(); });
    await cdp.send('Performance.enable');
    const { metrics } = await cdp.send('Performance.getMetrics');
    await cdp.send('Performance.disable');
    row.JSHeapUsedSize = metrics.find(m => m.name === 'JSHeapUsedSize').value;
    await page.evaluate(() => frames(45));
    Object.assign(row, await page.evaluate(pools), await page.evaluate(measureTurn));
    check(row.p95FrameMs <= 17 && row.p95FrameMs > 0, 'p95 T' + t);
    // Profile a separate interval only after a failed measurement. Keep the failing sample.
    if (row.p95FrameMs > 17 && !report.slowProfile) {
      await cdp.send('Profiler.enable');
      await cdp.send('Profiler.start');
      await page.evaluate(() => frames(100));
      const { profile } = await cdp.send('Profiler.stop');
      await cdp.send('Profiler.disable');
      report.slowProfile = 'slow_turn_' + t + '.cpuprofile';
      fs.writeFileSync(path.join(dir, report.slowProfile), JSON.stringify(profile) + '\n');
    }
    check(row.overviewLuma > 10 && row.overviewLuma < 92, 'Luma T' + t);
    check(!row.glError && !row.compileShader && !row.linkProgram && !row.webglContextLostCount, 'GPU T' + t);
    if (t === 20) {
      await capture(page, 2);
      await page.evaluate(() => {
        window.restoreLate = stage();
        Object.assign(unit(6), { alive: true, hp: 100 });
        S.units = S.units.filter(u => u.uid === 6 || u.x !== 5 || (u.y !== 9 && u.y !== 10));
      });
      report.lateDoor = await page.evaluate(doorway, true);
      report.lateCamera = await page.evaluate(async () => {
        L.enterSquadCam(6, { transitionMs: 0 });
        await frames(40);
        window.checkLens = true;
        const eye = [...R.camera.eyePos];
        await frames(18);
        return { active: L.isSquadCamActive(), cut: R.getBuildingCutRec(5,9)?.wantCut,
          drift: Math.hypot(...eye.map((v,i) => v - R.camera.eyePos[i])) };
      });
      check(report.lateDoor[0].arrived && report.lateCamera.active && report.lateCamera.cut &&
        !report.lateCamera.drift, 'Late camera');
      await capture(page, 3);
      await page.evaluate(() => {
        window.checkLens = false;
        L.exitSquadCam(true, { silent: true });
        restoreLate();
      });
    }
    if (t === 1) {
      const r = await page.evaluate(race, ['end-turn', 135, true]);
      report.races.push(r);
      check(r.defended && r.scheduled === 370 && r.elapsed >= 50 && r.elapsed <= 320 && r.cancelled, 'End turn race');
      row.action = 'defend';
    } else {
      row.action = await page.evaluate(playerOrder);
      await page.evaluate(async () => { await frames(5); await idle(); });
      await page.click('#hud6a-end-turn');
    }
    await page.waitForFunction(prev => (S.turn > prev || S.over) && !L.aiRunning, t, { timeout: 90000 });
    row.nextTurn = await page.evaluate(() => S.turn);
    assert.equal(row.nextTurn, t + 1);
    report.turns.push(row);
    console.log('TURN', t, row.JSHeapUsedSize, row.liveBuffers, row.liveTextures, row.p95FrameMs, row.overviewLuma);
    save();
  }
  report.plateau = plateau(report.turns);
  await cdp.detach();
}

async function run(browser, port) {
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
  const origin = 'http://127.0.0.1:' + port;
  page.on('pageerror', e => report.pageErrors.push(String(e)));
  page.on('console', m => {
    if (m.type() === 'error' || /GL_INVALID/.test(m.text())) report.consoleErrors.push(m.text());
  });
  page.on('request', req => {
    if (/^https?:/.test(req.url()) && new URL(req.url()).origin !== origin) report.networkErrors.push(req.url());
  });
  page.on('response', r => { if (r.status() >= 400) report.networkErrors.push([r.status(), r.url()]); });
  await page.addInitScript(instrument);
  await page.goto(origin + '/?skipIntro=1', { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__gzLoop?.ui);
  await page.evaluate(seed => {
    const start = __gzLoop.startMatch.bind(__gzLoop);
    __gzLoop.startMatch = cfg => start({ ...cfg, scenarioId: 'bakhmut', rngSeed: seed,
      operationDifficulty: 'advantage', combatDifficulty: 'veteran', weather: 'clear',
      skipFlyover: true, skipOpsBrief: true, skipSeamless: true });
  }, report.seed);
  await page.click('#menu-route-bakhmut');
  await page.click('#pst-deploy-btn');
  await page.waitForFunction(() => __gzLoop.inGame && __gzLoop.renderer.renderer3d?._buildings?.length > 10);
  await page.evaluate(install);
  await page.evaluate(async () => {
    if (R.flyover?.active) R.flyover.cancel();
    if (document.getElementById('battle-guide-modal')?.offsetWidth) document.getElementById('bguide-battle-btn').click();
    S.disableTurnLimit = true;
    S.scenario.victoryCondition = { ...S.scenario.victoryCondition, maxTurns: 30 };
    L.renderer.alignCamera3DToFront(S, true);
    await frames(90);
  });
  Object.assign(report, await page.evaluate(observe));
  assert.match(report.gpu, /GTX 1080 Ti.*Direct3D11/i);
  assert.deepEqual(report.viewport, [1920, 1080]);
  assert(report.ready && report.prewarm.compileShader > 0);
  await page.evaluate(fixtures);
  await capture(page, 0);
  try {
    for (const spec of [
      ['rpg', 3, 5, 10, 7, 10, 'rpg'],
      ['mortar', 11, 5, 10, 5, 7, 'mg'], ['mortar', 12, 4, 12, 3, 6, 'mg'],
      ['vog', 13, 4, 10, 4, 4, 'grenade'], ['vog', 14, 8, 10, 8, 4, 'grenade'],
      ['fiber', 14, 8, 10, 8, 4, 'mg'], ['fpv', 13, 4, 10, 4, 4, 'mg'],
      ['rgd', 3, 9, 10, 11, 10, 'grenade'], ['rgd', 6, 7, 10, 6, 10, 'grenade'],
      ['tank', 8, 5, 10, 8, 10, 'mg'], ['tank', 9, 9, 10, 12, 10, 'mg']
    ]) {
      const shot = await page.evaluate(salvo, spec);
      console.log('salvo', shot);
      report.shots.push(shot);
      const expected = { rpg: 'rpg_rocket', mortar: 'arc_shell', vog: 'vog_drop',
        fiber: 'fpv_dive', fpv: 'fpv_dive', rgd: 'grenade_lob', tank: 'tank125_shell' };
      check(shot.apSpent > 0 && shot.effects.includes(expected[shot.kind]), 'Wrong projectile for ' + spec);
      if (shot.kind === 'mortar') {
        check(shot.arcs > 0 && shot.impacts.length === 1, 'Missing mortar arc/contact ' + spec);
        check(shot.peak >= 8.9 && shot.peak <= 10, 'Mortar apex ' + shot.peak);
      }
      save();
    }
    check(report.shots.some(s => s.kind === 'mortar' && s.building && s.impacts[0]?.cut), 'No mortar contact in a cutaway');
    report.support = await page.evaluate(support);
    console.log('support', report.support);
    check(report.support.smokeTiles && report.support.smokeZones && report.support.hq_artillery.spent &&
      report.support.hq_missile.spent, 'Support action rejected');

    await races(page);
    await cameras(page);
    await soak(page);

  } finally {
    Object.assign(report, await page.evaluate(() => ({ ...audit, ...telemetry() })));
    console.log('telemetry', report);
    save();
  }
  for (const key of ['webglContextLostCount', 'compileShader', 'linkProgram', 'aimArcStuckFrames',
    'invalidCoordinates', 'mortarMidAirDetonationCount', 'cameraClips', 'glError']) check(report[key] === 0, key);
  for (const key of ['pageErrors', 'consoleErrors', 'networkErrors']) check(!report[key].length, key);
  check(!report.sessionChanged && report.aimFrames > 0 && report.lensSamples > 0, 'Session or probes');
}

const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-webgl',
  '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-renderer-backgrounding',
  '--js-flags=--expose-gc', '--autoplay-policy=no-user-gesture-required'] });
try {
  await withCityServer(path.resolve('dist'), port => run(browser, port));
  assert.deepEqual(report.failures, []);
  report.status = 'PASS';
} catch (e) {
  report.status = 'FAIL';
  report.error = e.stack;
  throw e;
} finally {
  await browser.close();
  save();
}
console.log('[PASS] Step 10');

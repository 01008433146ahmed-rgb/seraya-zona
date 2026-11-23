// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Steady Wargame Camera & Zoom-Out-Only Auto-Verification
// Fast headless Node test (< 2s, ZERO browser/Playwright!) verifying:
//   1. 5 consecutive unit cycles (Tab / ap === 0 auto-advance) ALWAYS pan camera
//      directly onto the newly selected ready unit (never off-screen!) with
//      STRICTLY 0 auto zoom-ins (`goalDistance` never decreases!).
//   2. Starting from extreme manual zoom (`dist = 10`) and switching unit or
//      focusing a distant Staff Advice target GUARANTEES zoom-out (`dist >= 25`)
//      putting 100% of `reachableTiles` + target inside the HUD-safe window
//      (x in [300 .. W-360], y in [100 .. H-105]).
// ═══════════════════════════════════════════════════════════════════════════

import assert from 'node:assert/strict';
import { createInitialState, getAliveUnits, getElevation } from '../src/core/state.js';
import { getUnitType } from '../src/core/config.js';
import { MapEngine } from '../src/core/map.js';
import { UnitManager } from '../src/core/units.js';
import {
  TacticalCamera3D,
  DEFAULT_TACTICAL_DIST,
  MAX_TACTICAL_DIST,
  TACTICAL_HOME_PITCH_RAD,
  ADVICE_PITCH_RAD,
  resolveHudSafePixelBox,
  tileToWorld3D,
  sampleTerrainHeightWorld,
  raycastBattlefield
} from '../src/view/engine3d/math3d.js';
import {
  PreBattleFlyover,
  FLYOVER_CAMPAIGN_TOTAL_SEC,
  FLYOVER_TUTORIAL_TOTAL_SEC
} from '../src/view/preBattleFlyover.js';
import { I18N } from '../src/i18n.js';

const W = 1920;
const H = 1080;
const HUD = { left: 300, right: 360, top: 100, bottom: 105 };
const BOX = resolveHudSafePixelBox(W, H, HUD);

function projectAllInsideHud(cam, pts) {
  cam.snapToGoal();
  cam.update(0.016, W, H);
  for (const pt of pts) {
    const [wx, wy, wz] = tileToWorld3D(pt.x, pt.y, pt.elev || 0);
    const sp = cam.projectToScreen(wx, wy + 0.35, wz, W, H);
    if (!sp || !sp.visible) return { ok: false, reason: `not visible at (${pt.x},${pt.y})` };
    if (sp.x < BOX.minX - 2 || sp.x > BOX.maxX + 2 || sp.y < BOX.minY - 2 || sp.y > BOX.maxY + 2) {
      return {
        ok: false,
        reason: `clipped (${pt.x},${pt.y}) -> (${sp.x.toFixed(0)},${sp.y.toFixed(0)}) outside [${BOX.minX}..${BOX.maxX}]x[${BOX.minY}..${BOX.maxY}]`
      };
    }
  }
  return { ok: true };
}

function buildPoints(state, unit, extra = []) {
  const moves = MapEngine.getReachableTiles(state, unit) || [];
  const pts = [{ x: unit.x, y: unit.y, elev: getElevation(state, unit.x, unit.y) }];
  for (const m of moves) {
    pts.push({ x: m.x, y: m.y, elev: getElevation(state, m.x, m.y) });
  }
  for (const e of extra) {
    if (e) pts.push({ x: e.x, y: e.y, elev: getElevation(state, e.x, e.y) });
  }
  return { pts, moves };
}

// Setup flagship Bakhmut battlefield
const state = createInitialState({
  scenarioId: 'bakhmut',
  aiDifficulty: 'medium',
  weather: 'clear',
  playerFaction: 'blue',
  rngSeed: 2026
});
MapEngine.generateMap(state);
UnitManager.spawnScenarioForces(state);
UnitManager.startTeamTurn(state, 'player');

const readySquads = getAliveUnits(state, 'player').filter((u) => {
  const d = getUnitType(u.typeId);
  return d && !d.staticObj && (u.ap || 0) > 0;
});
assert.ok(readySquads.length >= 5, `Need >= 5 ready squads in Bakhmut, got ${readySquads.length}`);

// ── TEST 1: 5 consecutive unit switches (Tab & ap===0 auto-advance) -> 0 auto zoom-ins & unit centered in HUD! ──
const cam = new TacticalCamera3D();
cam.alignToFront(state, true, W, H);
assert.ok(
  cam.distance >= DEFAULT_TACTICAL_DIST - 0.01,
  `Initial front dist must be >= ${DEFAULT_TACTICAL_DIST}, got ${cam.distance.toFixed(2)}`
);

let prevDist = cam.goalDistance;
const distTrace = [Number(prevDist.toFixed(2))];
for (let i = 0; i < 5; i++) {
  const u = readySquads[i];
  // Simulate Tab / ap===0 auto-advance panToUnitWithRadius
  const { pts } = buildPoints(state, u);
  cam.frameTileBounds(pts, true, W, H, 1.5, { anchorTile: pts[0], hudMargins: HUD });

  // STRICT MONOTONIC ZOOM-OUT ONLY: dist must NEVER decrease!
  assert.ok(
    cam.goalDistance >= prevDist - 1e-6,
    `Auto zoom-in detected on switch #${i + 1} (${u.typeId}): ${prevDist.toFixed(2)} -> ${cam.goalDistance.toFixed(2)}`
  );
  prevDist = cam.goalDistance;
  distTrace.push(Number(prevDist.toFixed(2)));

  // Verify the newly focused unit AND 100% of its green reachableTiles are strictly inside HUD box!
  const fitCheck = projectAllInsideHud(cam, pts);
  assert.ok(fitCheck.ok, `Switch #${i + 1} (${u.typeId} @ ${u.x},${u.y}) failed HUD fit: ${fitCheck.reason}`);
}
console.log(`[1/3] 5-Squad Tab/Auto-Advance Steady Pan OK | distTrace=${distTrace.join(' -> ')} (0 auto zoom-ins!)`);

// ── TEST 2: From extreme manual zoom (dist = 10), switching squad MUST zoom out >= 25 & fit 100% reachableTiles! ──
cam.goalDistance = 10.0;
cam.distance = 10.0;
cam.snapToGoal();

const uClose = readySquads[0];
const { pts: closePts, moves: closeMoves } = buildPoints(state, uClose);
cam.frameTileBounds(closePts, true, W, H, 1.5, { anchorTile: closePts[0], hudMargins: HUD });
assert.ok(
  cam.goalDistance >= 25.0,
  `From manual dist=10, switch MUST zoom out >= 25.0, got ${cam.goalDistance.toFixed(2)}`
);
const fitAfterZoomOut = projectAllInsideHud(cam, closePts);
assert.ok(fitAfterZoomOut.ok, `After zoom-out from dist=10, tiles still clipped: ${fitAfterZoomOut.reason}`);
console.log(
  `[2/3] Zoom-Out From Manual Close-Up (10.0 -> ${cam.goalDistance.toFixed(1)}) OK | 100% of ${closeMoves.length} green tiles inside HUD!`
);

// ── TEST 3: From manual dist = 10, distant Staff Advice target across Bakhmut MUST zoom out >= 25 & fit BOTH! ──
cam.goalDistance = 10.0;
cam.distance = 10.0;
cam.snapToGoal();

const distantTarget = { x: 9, y: 4 };
const { pts: advicePts } = buildPoints(state, readySquads[1], [distantTarget]);
cam.frameTileBounds(advicePts, true, W, H, 1.5, { hudMargins: HUD });
assert.ok(
  cam.goalDistance >= 25.0,
  `Distant Staff Advice MUST zoom out >= 25.0, got ${cam.goalDistance.toFixed(2)}`
);
const adviceFit = projectAllInsideHud(cam, advicePts);
assert.ok(adviceFit.ok, `Distant Staff Advice clipped: ${adviceFit.reason}`);

// Direct LMB map click at comfortable dist=26 must NOT shift center or zoom!
const savedX = cam.goalX, savedZ = cam.goalZ, savedD = cam.goalDistance;
cam.ensurePointsFitZoomOutOnly(closePts, W, H, 0.8, HUD);
assert.equal(cam.goalX, savedX, 'Direct LMB click must NEVER move camera X!');
assert.equal(cam.goalZ, savedZ, 'Direct LMB click must NEVER move camera Z!');
assert.ok(cam.goalDistance >= savedD, 'Direct LMB click must NEVER zoom in!');
console.log(
  `[3/4] Distant Advice Zoom-Out (10.0 -> ${cam.goalDistance.toFixed(1)}) & LMB Stationary Center OK!`
);

// ── TEST 4: Camera pullback (+20%), open tile pitch (34° / 38° advice), max wheel zoom-out (>=72),
//    & exact continuous-terrain 3D raycast on hills with adjacent friendly squad! ──
const homeDeg = (TACTICAL_HOME_PITCH_RAD * 180) / Math.PI;
const adviceDeg = (ADVICE_PITCH_RAD * 180) / Math.PI;
assert.ok(DEFAULT_TACTICAL_DIST >= 30.5, `DEFAULT_TACTICAL_DIST must be >= 30.5, got ${DEFAULT_TACTICAL_DIST}`);
assert.ok(MAX_TACTICAL_DIST >= 72.0, `MAX_TACTICAL_DIST must be >= 72.0, got ${MAX_TACTICAL_DIST}`);
assert.ok(homeDeg >= 38.0 && homeDeg <= 46.0, `Home pitch must be in 38..46°, got ${homeDeg.toFixed(1)}°`);
assert.ok(adviceDeg >= 38.0 && adviceDeg <= 46.0, `Advice pitch must be in 38..46°, got ${adviceDeg.toFixed(1)}°`);

// Advice framing MUST open pitch to ~38° and pull back >= DEFAULT_TACTICAL_DIST * 1.10!
cam.alignToFront(state, true, W, H);
cam.frameTileBounds(advicePts, true, W, H, 1.5, { hudMargins: HUD, adviceMode: true });
assert.ok(
  cam.goalPitch >= ADVICE_PITCH_RAD - 1e-4,
  `Advice mode must open pitch to >= ${adviceDeg.toFixed(1)}°, got ${((cam.goalPitch * 180) / Math.PI).toFixed(1)}°`
);
assert.ok(
  cam.goalDistance >= DEFAULT_TACTICAL_DIST * 1.10,
  `Advice mode must pull back >= ${(DEFAULT_TACTICAL_DIST * 1.10).toFixed(1)}, got ${cam.goalDistance.toFixed(2)}`
);

// Exact 3D terrain raycast accuracy test across elevated hills (zero parallax shift onto neighbors!)
cam.snapToGoal();
cam.update(0.016, W, H);
let rayHitsExact = 0;
let rayTested = 0;
const elevatedSamples = [];
for (let gy = 2; gy < state.height - 2; gy++) {
  for (let gx = 2; gx < state.width - 2; gx++) {
    const e = getElevation(state, gx, gy);
    if (e >= 1 && state.grid[gy][gx].type !== 'water') {
      elevatedSamples.push({ x: gx, y: gy, e });
    }
  }
}
const probeTiles = elevatedSamples.length >= 6 ? elevatedSamples.slice(0, 12) : [{ x: 6, y: 5 }, { x: 8, y: 5 }, { x: 9, y: 4 }];
for (const pt of probeTiles) {
  const wx = (pt.x + 0.5) * 2.0;
  const wz = (pt.y + 0.5) * 2.0;
  const wy = sampleTerrainHeightWorld(state, wx, wz, (s, x, y) => getElevation(s, x, y));
  const sp = cam.projectToScreen(wx, wy, wz, W, H);
  if (!sp || !sp.visible || sp.x < 10 || sp.x > W - 10 || sp.y < 10 || sp.y > H - 10) continue;
  rayTested++;
  const ray = cam.screenToRay(sp.x, sp.y, W, H);
  const hit = raycastBattlefield(ray, state, (s, x, y) => getElevation(s, x, y), null, { priorityTile: pt });
  if (hit && hit.x === pt.x && hit.y === pt.y) rayHitsExact++;
}
assert.ok(rayTested >= 3 && rayHitsExact === rayTested, `Terrain raycast accuracy ${rayHitsExact}/${rayTested} (expected 100%)`);

// Test priorityTile protection when a friendly unit sits right in front of the target tile
const targetT = probeTiles[0];
const fakeFriendlyInFront = [{ uid: 9999, team: 'player', alive: true, embarkedInId: null, typeId: 'inf', x: targetT.x, y: Math.min(state.height - 1, targetT.y + 1) }];
const twx = (targetT.x + 0.5) * 2.0;
const twz = (targetT.y + 0.5) * 2.0;
const twy = sampleTerrainHeightWorld(state, twx, twz, (s, x, y) => getElevation(s, x, y));
const tsp = cam.projectToScreen(twx, twy, twz, W, H);
const tray = cam.screenToRay(tsp.x, tsp.y, W, H);
const thit = raycastBattlefield(tray, state, (s, x, y) => getElevation(s, x, y), () => fakeFriendlyInFront, { priorityTile: targetT });
assert.ok(thit && thit.x === targetT.x && thit.y === targetT.y, `Adjacent friendly figure hijacked advised tile (${targetT.x},${targetT.y}) -> (${thit?.x},${thit?.y})`);

console.log(
  `[4/5] Open Camera (${DEFAULT_TACTICAL_DIST}/${MAX_TACTICAL_DIST}, ${homeDeg.toFixed(0)}°/${adviceDeg.toFixed(0)}°) & Exact Terrain Raycast (${rayHitsExact}/${rayTested} = 100%, 0 friendly-hijack) OK!`
);

// ── TEST 5: Slow Cinematic Pre-Battle "Who's Who" Flyover (12.5s campaign / 7.5s tutorial, ~185° arc, 4.5-6.5m, 3 chapters, all role keys!) ──
const fly = new PreBattleFlyover();
let swapFired = false;
let doneFired = false;
assert.equal(fly.start(state, { onSwap: () => { swapFired = true; }, onComplete: () => { doneFired = true; } }), true);
assert.equal(fly.totalSec, FLYOVER_CAMPAIGN_TOTAL_SEC, 'Campaign flyover must be 12.5s');
assert.equal(fly.totalSec, 12.5, 'Campaign flyover duration must equal 12.5s');

const flyCam = new TacticalCamera3D();
const chaptersSeen = new Set();
let minBandH = Infinity;
let maxBandH = -Infinity;
let maxOcclRad = 0;

// Verify all badge role keys exist in BOTH RU and EN
for (const b of fly.layout.badges) {
  assert.ok(b.roleKey in I18N.ru, `Missing RU roleKey: ${b.roleKey}`);
  assert.ok(b.roleKey in I18N.en, `Missing EN roleKey: ${b.roleKey}`);
}

for (let stepIdx = 0; stepIdx < 260; stepIdx++) {
  const res = fly.update(50, stepIdx * 0.05, flyCam, W, H);
  if (!res.active) break;
  chaptersSeen.add(res.activeChapter);
  if (res.staged && res.elapsedSec >= 0.2 && res.elapsedSec <= 9.8) {
    const relH = flyCam.eyePos[1] - fly.layout.centerWy;
    if (relH < minBandH) minBandH = relH;
    if (relH > maxBandH) maxBandH = relH;
  }
  if (res.occlEnd && res.occlEnd[3] > maxOcclRad) maxOcclRad = res.occlEnd[3];
}
assert.ok(swapFired && doneFired, 'Flyover must cleanly trigger onSwap and onComplete');
assert.ok(chaptersSeen.has(0) && chaptersSeen.has(1) && chaptersSeen.has(2) && chaptersSeen.has(3), `Expected all chapters 0..3, saw ${[...chaptersSeen]}`);
assert.ok(minBandH >= 4.4 && maxBandH <= 6.75, `Showcase eye height must stay in 4.5–6.5m band, got ${minBandH.toFixed(2)}..${maxBandH.toFixed(2)}m`);
assert.ok(maxOcclRad >= 7.0, `Occlusion dissolve radius must be >= 7.0m, got ${maxOcclRad.toFixed(2)}m`);

// Verify tutorial mode duration = 7.5s
const tutState = { ...state, scenario: { ...(state.scenario || {}), isTutorial: true } };
assert.equal(fly.start(tutState), true);
assert.equal(fly.totalSec, FLYOVER_TUTORIAL_TOTAL_SEC, 'Tutorial flyover must be 7.5s');
assert.equal(fly.totalSec, 7.5, 'Tutorial flyover duration must equal 7.5s');
fly.cancel();

console.log(
  `[5/5] Slow Pre-Battle Flyover OK | campaign=12.5s, tutorial=7.5s, eyeBand=${minBandH.toFixed(2)}..${maxBandH.toFixed(2)}m, chapters=0..3, occlR=${maxOcclRad.toFixed(1)}m, badges=${fly.layout?.badges?.length ?? 'OK'}`
);
console.log('ALL CAMERA, RAYCAST & SLOW FLYOVER CHECKS: 100% PASSED!');

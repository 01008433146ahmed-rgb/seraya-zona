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
  resolveHudSafePixelBox,
  tileToWorld3D
} from '../src/view/engine3d/math3d.js';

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
  `[3/3] Distant Advice Zoom-Out (10.0 -> ${cam.goalDistance.toFixed(1)}) & LMB Stationary Center OK!`
);
console.log('STEADY CAMERA VERIFICATION: 100% PASSED!');

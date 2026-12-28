import assert from 'node:assert/strict';
import { createScenarioBattle, startTeamTurn, moveUnit } from '../src/core/units.js';
import { getReachableTiles, findPath, getMoveCost, hasLos, findLosBlocker, applyTerrainDamage } from '../src/core/map.js';
import { previewAttack, resolveRpgWallBreach } from '../src/core/combat.js';
import { runAiTurnSync } from '../src/core/ai.js';

const battle = (rngSeed = 202616) => createScenarioBattle({ scenarioId: 'bakhmut', aiDifficulty: 'hard', rngSeed });

for (const seed of [1, 202616, 0x51a7]) {
  const s = battle(seed);
  for (let y = 1; y <= 12; ++y) {
    const road = s.grid[y][0];
    assert.equal(road.type, 'road');
    assert.equal(s.elevation[y][0], 0);
    assert.ok(!road.sealedRubble && !road.buildingId && !road.urbanBlockId && !road.hasBarricade);
  }
  assert.deepEqual(s.grid[7].slice(0, 3).map(t => t.type), ['road', 'road', 'road']);
  assert.equal(s.grid[6][2].type, 'road');
  assert.ok(hasLos(s, 0, 12, 0, 1) && hasLos(s, 0, 1, 0, 12));
  assert.ok(hasLos(s, 0, 7, 2, 7));
  assert.equal(findLosBlocker(s, 0, 12, 0, 1), null);
  assert.equal(hasLos(s, 0, 11, -1, 11), false);
  assert.equal(hasLos(s, 17, 11, 18, 11), false);
}

// March each starting squad and vehicle separately, respecting the normal per-turn cap.
const start = battle();
const patrol = start.units.filter(u => u.team === 'player' && ['ass', 'inf', 'tnk', 'apc'].includes(u.typeId));
assert.equal(patrol.length, 8);
for (const actor of patrol) {
  const s = structuredClone(start);
  const u = s.units.find(unit => unit.uid === actor.uid);
  s.units = [u];
  u.x = 0;
  u.y = 12;
  assert.equal(findPath(s, u, 0, 1).cost, 11);
  for (let y = 1; y <= 12; y++) assert.equal(getMoveCost(s, u, 0, y), 1);
  while (u.y > 1) {
    startTeamTurn(s, 'player');
    const y = Math.max(u.y > 7 ? 7 : 1, u.y - u.maxMoveAp);
    assert.ok(y < u.y);
    const step = getReachableTiles(s, u).find(p => p.x === 0 && p.y === y);
    assert.ok(step?.path.every(p => p.x === 0));
    assert.ok(moveUnit(s, u, 0, y, step.path).ok);
    assert.deepEqual([u.x, u.y, u.moveApSpent], [0, y, step.cost]);
    if (y === 7) {
      const turn = findPath(s, u, 2, 6);
      assert.deepEqual(turn.path.map(p => [p.x, p.y]), [[0,7],[1,7],[2,7],[2,6]]);
    }
    s.turn++;
  }
}

for (const x of [0, 1, 5, 15, 16, 17]) {
  const s = battle();
  const [tank, target] = ['player', 'enemy'].map(team => s.units.find(u => u.typeId === 'tnk' && u.team === team));
  const squad = s.units.find(u => u.team === 'player' && u.typeId === 'ass');
  s.units = [tank, target, squad];
  s.fogEnabled = false;
  Object.assign(tank, { x, y: 10 });
  Object.assign(target, { x, y: 7, spotted: true });
  const shot = () => previewAttack(s, tank, x, 7);
  if (x !== 0) {
    assert.equal(shot().reasonKey, 'fail.no_los');
    for (const y of [9, 8]) {
      Object.assign(squad, { x, y: 11, ap: squad.maxAp, combatApSpent: 0, acted: false, attacked: false, rpgAmmo: 2 });
      assert.ok(resolveRpgWallBreach(s, squad, x, y).ok);
      assert.ok(!s.grid[y][x].sealedRubble);
      assert.equal(s.elevation[y][x], 0);
      assert.equal(hasLos(s, x, 10, x, 7), y === 8);
    }
  }
  assert.ok(shot().valid);
  assert.equal(findLosBlocker(s, x, 10, x, 7), null);
}

const damaged = battle();
assert.ok(applyTerrainDamage(damaged, 1, 9, 999, true).degraded);
assert.equal(damaged.elevation[9][1], 0);
assert.equal(hasLos(damaged, 0, 9, 2, 9), true);

const replay = () => {
  const state = battle();
  const result = runAiTurnSync(state);
  return JSON.stringify({ state, result });
};
assert.ok(replay() === replay());

const ai = battle();
const west = ai.units.find(u => u.team === 'enemy' && u.typeId === 'tnk');
ai.units = ai.units.filter(u => u.typeId === 'hq_bunker' || u === west || (u.team === 'player' && u.typeId === 'mor'));
Object.assign(west, { x: 0, y: 3 });
assert.ok(runAiTurnSync(ai).ok);
assert.ok(west.x === 0 && west.y >= 4);
console.log('PASS: west street, courtyard, 8 patrols, direct fire, partial/full breaches and AI');

import assert from 'node:assert/strict';
import { runAiTurnSync, validateStaffAdvice } from '../src/core/ai.js';
import { canUseFlare, canUseSmoke, resolveAttack } from '../src/core/combat.js';
import { getReachableTiles, getRemainingMoveApBudget } from '../src/core/map.js';
import { serializeState, deserializeState } from '../src/core/state.js';
import {
  canSwapUnits, createScenarioBattle, createUnit, moveUnit, startTeamTurn, swapUnits
} from '../src/core/units.js';

const battle = () => createScenarioBattle({ scenarioId: 'bakhmut', aiDifficulty: 'hard', rngSeed: 202616 });
function road(team = 'player', type = 'ass') {
  const s = battle();
  s.units = [];
  s.activeTeam = team;
  s.fogEnabled = false;
  s.ewZones = [];
  s.grid[10] = s.grid[10].map(() => ({ type: 'road' }));
  const u = createUnit(s, type, team, 10, 10);
  s.units.push(u);
  return [s, u];
}

for (const team of ['player', 'enemy']) {
  for (const [type, cap] of Object.entries({
    ass: 3, inf: 2, mor: 2, tnk: 3, apc: 3, ew: 2, atg: 3, tec: 3, eng: 3, par: 3,
    supply_truck: 3, rer_station: 3, fpv: 4, fpv_fiber: 4
  })) {
    const [s, u] = road(team, type);
    assert.equal(u.maxMoveAp, cap, type);
    assert.equal(getRemainingMoveApBudget(u), cap, type);
    if (type === 'ass') assert.equal(u.maxAp, 5);
    if (type.startsWith('fpv')) assert.equal(u.maxAp, cap);
    const tiles = getReachableTiles(s, u);
    assert.equal(Math.max(...tiles.map(m => m.cost)), cap, type);
    assert.ok(moveUnit(s, u, 10 - cap, 10).ok, type);
    assert.equal(u.moveApSpent, cap, type);
    assert.equal(getReachableTiles(s, u).length, 0, type);
    if (['inf', 'ass', 'tnk', 'apc', 'ew'].includes(type)) assert.ok(u.ap >= 2, type);
  }

  for (const weaponMode of ['mg', 'grenade', 'rpg']) {
    const [s, u] = road(team);
    const target = createUnit(s, 'tnk', team === 'player' ? 'enemy' : 'player', 12, 10);
    target.spotted = true;
    s.units.push(target);
    assert.ok(resolveAttack(s, u, 12, 10, { weaponMode }).ok, weaponMode);
    const left = weaponMode === 'rpg' ? 2 : 3;
    assert.deepEqual([u.ap, u.moveApSpent, getRemainingMoveApBudget(u)], [left, 0, left]);
    assert.ok(!resolveAttack(s, u, 12, 10, { weaponMode }).ok);
    assert.ok(moveUnit(s, u, 10 - left, 10).ok);
    assert.deepEqual([u.ap, u.moveApSpent], [0, left]);
  }
}

{
  const [s, u] = road();
  const order = { kind: 'move', unitId: u.uid, toX: 7, toY: 10 };
  assert.ok(validateStaffAdvice(s, order));
  assert.ok(!validateStaffAdvice(s, { ...order, toX: 6 }));
  assert.ok(!moveUnit(s, u, 6, 10).ok);
  const stale = getReachableTiles(s, u).find(m => m.x === 7 && m.y === 10);
  assert.ok(moveUnit(s, u, 9, 10).ok);
  const saved = deserializeState(serializeState(s));
  const squad = saved.units[0];
  assert.equal(getRemainingMoveApBudget(squad), 2);
  assert.ok(moveUnit(saved, squad, 7, 10, stale.path.slice(1)).ok);
  assert.ok(!moveUnit(saved, squad, 6, 10, [{ x: 7, y: 10 }, { x: 6, y: 10 }]).ok);
  assert.deepEqual([squad.ap, squad.moveApSpent], [2, 3]);
  assert.ok(!canUseSmoke(saved, squad) && !canUseFlare(saved, squad));
  const ally = createUnit(saved, 'inf', 'player', 6, 10);
  saved.units.push(ally);
  assert.ok(!canSwapUnits(saved, squad, ally).ok && !canSwapUnits(saved, ally, squad).ok);
  const target = createUnit(saved, 'tnk', 'enemy', 9, 10);
  target.spotted = true;
  saved.units.push(target);
  assert.ok(resolveAttack(saved, squad, 9, 10).ok);
  assert.deepEqual([squad.ap, squad.moveApSpent], [0, 3]);
  startTeamTurn(saved, 'enemy');
  assert.equal(squad.moveApSpent, 3);
  saved.turn++;
  startTeamTurn(saved, 'player');
  assert.deepEqual([squad.moveApSpent, getRemainingMoveApBudget(squad)], [0, 3]);
  assert.ok(swapUnits(saved, squad, ally).ok);
  assert.deepEqual([squad.moveApSpent, ally.moveApSpent], [1, 1]);
}

{
  const [s, u] = road();
  s.grid[10][8] = { type: 'urban_block' };
  const climb = getReachableTiles(s, u).find(m => m.x === 8 && m.y === 10);
  assert.equal(climb.cost, 3);
  assert.ok(moveUnit(s, u, 8, 10).ok);
  assert.deepEqual([u.ap, u.moveApSpent], [2, 3]);
}

const s = battle();
const result = runAiTurnSync(s, 'enemy');
assert.ok(result.ok && result.actions.some(a => a.type === 'move'));
for (const u of s.units) assert.ok(u.moveApSpent <= u.maxMoveAp, u.typeId);
console.log('PASS: movement caps, combat order, saved state, swaps, climbing, turn reset and AI');

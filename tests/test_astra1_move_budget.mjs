import assert from 'node:assert/strict';
import { runAiTurnSync, validateStaffAdvice } from '../src/core/ai.js';
import { activateEw, canUseHqSupport, executeHqSupport, executeSmoke, hasAnyAvailableAction, canUseFlare, canUseSmoke, resolveAttack } from '../src/core/combat.js';
import { getMoveCost, getReachableTiles, getRemainingMoveApBudget, getStepCost } from '../src/core/map.js';
import { cloneState, serializeState, deserializeState } from '../src/core/state.js';
import {
  canSwapUnits, createScenarioBattle, createUnit, executeDefend, executeFieldBandage, moveUnit, startTeamTurn, swapUnits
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
    ass: 3, inf: 3, mor: 3, tnk: 3, apc: 3, ew: 3, atg: 3, tec: 3, eng: 3, par: 3,
    supply_truck: 3, rer_station: 3, fpv: 3, fpv_fiber: 3
  })) {
    const [s, u] = road(team, type);
    assert.equal(u.maxMoveAp, cap, type);
    assert.equal(getRemainingMoveApBudget(u), cap, type);
    assert.deepEqual([u.maxCombatAp,u.combatApSpent,u.maxAp,u.ap],[2,0,5,5]);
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
    const left = 3;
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
  assert.ok(canUseSmoke(saved, squad) && canUseFlare(saved, squad));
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

for (const hp of [100, 1]) {
  const [s, u] = road();
  u.hp = hp;
  const watcher = createUnit(s, 'inf', 'enemy', 9, 8);
  s.grid[8][9] = { type:'building' };
  s.grid[9][9] = { type:'road' };
  s.elevation.forEach(row => row.fill(0));
  s.fogEnabled = true;
  s.fog.player[8][9] = 1;
  watcher.entrenched = watcher.ambushPosture = watcher.overwatchReady = true;
  s.units.push(watcher);
  const r = moveUnit(s, u, 7, 10);
  assert.equal(r.haltReason, 'ambush');
  assert.equal(r.path.length, 2);
  assert.deepEqual([u.x, u.y, u.moveApSpent, u.combatApSpent, u.ap], [9, 10, 1, 0, 4]);
  assert.equal(u.alive, hp > 1);
  if (!u.alive) assert.equal(hasAnyAvailableAction(s, u), false);
}
{
  const [s, u] = road('player', 'ew');
  assert.ok(activateEw(s,u).ok);
  assert.deepEqual([u.moveApSpent,u.combatApSpent,u.ap], [0,2,3]);
  assert.ok(!activateEw(s,u).ok);
  assert.ok(moveUnit(s,u,7,10).ok);
  assert.equal(s.ewZones[0].x,7);
  assert.equal(hasAnyAvailableAction(s,u), false);
  startTeamTurn(s, 'enemy');
  s.turn++;
  startTeamTurn(s, 'player');
  assert.equal(u.ewActive, false);
  assert.equal(s.ewZones.filter(z => z.team === 'player').length, 0);
}
{
  // Static HQ (8,13) & fort have 0 move/combat AP, zero +1 HQ aura, hq_satellite works when HQ alive & cd===0,
  // БПЛА-1..2 have hasAnyAvailableAction === false after 3 steps with no real targets, RPG-7 ammo cap = 2,
  // and all 252 Bakhmut cells (including crater (10,7) in central alley) obey 1 step = 1 moveCost across getMoveCost & getReachableTiles.
  const b = battle();
  const hq = b.units.find(u => u.team === 'player' && u.typeId === 'hq_bunker');
  assert.deepEqual([hq.x, hq.y, hq.maxMoveAp, hq.maxCombatAp, hq.ap], [8, 13, 0, 0, 0]);
  const fort = createUnit(b, 'for', 'player', 7, 13);
  assert.deepEqual([fort.maxMoveAp, fort.maxCombatAp, fort.ap], [0, 0, 0]);
  assert.equal(canUseHqSupport(b, 'player', 'hq_satellite'), true);
  assert.equal(executeHqSupport(cloneState(b), 'player', 'hq_satellite', 9, 7).ok, true);
  const mobile13 = b.units.filter(u => u.team === 'player' && u.typeId !== 'hq_bunker');
  assert.equal(mobile13.length, 13);
  for (const u of mobile13) {
    assert.deepEqual([u.maxMoveAp, u.moveApSpent, u.maxCombatAp, u.combatApSpent, u.ap], [3, 0, 2, 0, 5], u.typeId);
  }
  const clean = cloneState(b);
  clean.units = [];
  clean.grid[7][10].type = 'crater';
  let cellCount = 0;
  for (let y = 0; y < clean.height; y++) {
    for (let x = 0; x < clean.width; x++) {
      cellCount++;
      const t = clean.grid[y][x];
      const openStreet = ['grass', 'road', 'crater', 'bridge'].includes(t.type) && !t.hasBarricade && !t.sealedRubble;
      for (const sample of mobile13) {
        const mc = getMoveCost(clean, sample, x, y);
        if (openStreet) assert.equal(mc, 1, `${sample.typeId}@${x},${y}:${t.type}`);
        const probe = { ...sample, x, y, moveApSpent: 0, combatApSpent: 0, status: 'combat_ready' };
        const reach = getReachableTiles(clean, probe);
        for (const [dx, dy] of [[0, 1], [0, -1], [1, 0], [-1, 0]]) {
          const nx = x + dx, ny = y + dy;
          if (nx < 0 || ny < 0 || nx >= clean.width || ny >= clean.height) continue;
          const sc = getStepCost(clean, probe, x, y, nx, ny);
          const rc = reach.find(r => r.x === nx && r.y === ny)?.cost ?? Infinity;
          assert.equal(Number.isFinite(sc) && sc <= 3, Number.isFinite(rc), `reach-fin ${sample.typeId} ${x},${y}->${nx},${ny}`);
          if (Number.isFinite(rc)) assert.ok(Math.abs(sc - rc) < 1e-4, `reach-cost ${sample.typeId} ${x},${y}->${nx},${ny} ${sc}!=${rc}`);
        }
      }
    }
  }
  assert.equal(cellCount, 252);
  for (const droneType of ['fpv', 'fpv_fiber']) {
    const [sd, du] = road('player', droneType);
    assert.ok(moveUnit(sd, du, 7, 10).ok);
    assert.equal(hasAnyAvailableAction(sd, du), false, droneType);
  }
  const [sr, ass] = road('player', 'ass');
  const tnk = createUnit(sr, 'tnk', 'enemy', 12, 10);
  tnk.hp = tnk.maxHp = 500;
  tnk.spotted = true;
  sr.units.push(tnk);
  assert.equal(ass.rpgAmmo, 2);
  assert.ok(resolveAttack(sr, ass, 12, 10, { weaponMode: 'rpg' }).ok);
  assert.equal(ass.rpgAmmo, 1);
  sr.turn++;
  startTeamTurn(sr, 'player');
  tnk.spotted = true;
  assert.ok(resolveAttack(sr, ass, 12, 10, { weaponMode: 'rpg' }).ok);
  assert.equal(ass.rpgAmmo, 0);
  sr.turn++;
  startTeamTurn(sr, 'player');
  tnk.spotted = true;
  assert.equal(resolveAttack(sr, ass, 12, 10, { weaponMode: 'rpg' }).ok, false);
  ass.hp -= 15;
  assert.ok(executeFieldBandage(sr, ass).ok && ass.combatApSpent === 1);
  assert.ok(executeSmoke(sr, ass, 10, 10).ok && ass.combatApSpent === 2 && ass.moveApSpent === 0);
  sr.turn++;
  startTeamTurn(sr, 'player');
  assert.ok(executeDefend(sr, ass).ok && ass.moveApSpent === 3 && ass.combatApSpent === 2 && ass.ap === 0);
}
{
  const [s, u] = road('player', 'tnk');
  delete s.aiMemory;
  for (const key of ['maxMoveAp','maxCombatAp','moveApSpent','combatApSpent']) delete u[key];
  Object.assign(u,{maxAp:7,ap:4,moveApSpentThisTurn:1,attacked:true});
  const kv = new Map();
  const savedWindow = globalThis.window;
  const storage = {
    setItem:(k,v)=>kv.set(k,v), getItem:k=>kv.get(k) ?? null, removeItem:k=>kv.delete(k)
  };
  globalThis.window = { localStorage:storage };
  const slots = await import('../src/view/storage.js');
  storage.setItem('gz2026_active_match_v1', JSON.stringify({v:2,stateJson:serializeState(s)}));
  const migrated = slots.loadActiveMatch();
  assert.equal(migrated.v, 3);
  assert.equal(JSON.parse(migrated.stateJson).units[0].combatApSpent, 2);
  assert.ok(slots.saveActiveMatch(migrated.stateJson));
  const restored = deserializeState(slots.loadActiveMatch().stateJson);
  if (savedWindow) globalThis.window = savedWindow;
  else delete globalThis.window;
  const tank = restored.units[0];
  assert.deepEqual([tank.maxAp,tank.ap,tank.moveApSpent,tank.combatApSpent], [5,2,1,2]);
  assert.deepEqual(restored.aiMemory.enemy.lkpByUnitId, {});
  assert.deepEqual(deserializeState(serializeState(restored)).units[0], tank);
}
const s = battle();
const result = runAiTurnSync(s, 'enemy');
assert.ok(result.ok && result.actions.some(a => a.type === 'move'));
for (const u of s.units) assert.ok(u.moveApSpent <= u.maxMoveAp, u.typeId);
console.log('PASS: movement caps, combat order, saved state, swaps, climbing, turn reset and AI');

import assert from 'node:assert/strict';
import { createScenarioBattle, startTeamTurn, endTeamTurn, UnitManager } from '../src/core/units.js';
import { checkVictory, canUseHqSupport, useMedkit } from '../src/core/combat.js';
import { planNextTeamAction, applyTeamAction, maxAtomicActionsPerTurn } from '../src/core/ai.js';
import { canTraverseCellEdge, getMoveCost, getStepCost, hasLos, findPath, getReachableTiles } from '../src/core/map.js';
import { serializeState, deserializeState } from '../src/core/state.js';

const totals = {matches:0, rounds:0, actions:0, byteIdentical:true, crashesCount:0, stalledTurnsCount:0,
  unreachableBuildingCellsCount:0, illegalSolidWallCrossings:0, overlappingLiveUnitsCount:0,
  vehicleThroughWreckCount:0, fullHpHealActionsCount:0, rebStopTogglesCount:0, mortarShotsFiredTotal:0,
  playerMortarShots:0, armorShootAndScootCount:0, reverseMoves:0, entries:0, losses4:0};
const exits = new Set(['1,9,S','3,9,S','5,9,S','5,9,E','8,9,S','12,9,S','16,9,S',
  '1,5,W','4,6,S','8,6,S','12,6,S','16,6,S']);
const directions = [[0,1,'S'],[1,0,'E'],[0,-1,'N'],[-1,0,'W']];
function graph(s) {
  const foot = s.units.find(u=>u.typeId==='ass');
  const empty = {...s,units:[]};
  const room = (x,y) => s.grid[y]?.[x]?.buildingId;
  const queue = [], cells = new Set(), portals = new Set();
  for(let y=0;y<s.height;y++) for(let x=0;x<s.width;x++) {
    if(!room(x,y) || !Number.isFinite(getMoveCost(empty,foot,x,y))) continue;
    cells.add(y*s.width+x);
    for(const [dx,dy,side] of directions) {
      const a=x+dx,b=y+dy;
      if(!s.grid[b]?.[a] || room(a,b)) continue;
      const id = [x,y,side].join(',');
      const ok = canTraverseCellEdge(s,x,y,a,b);
      assert.equal(ok,exits.has(id),id);
      assert.equal(ok,canTraverseCellEdge(s,a,b,x,y));
      if(ok) { portals.add(id); queue.push([x,y]); }
    }
  }
  assert.deepEqual(portals,exits);
  for(const [x,y] of queue) {
    if(!cells.delete(y*s.width+x)) continue;
    for(const [dx,dy] of directions) {
      const a=x+dx,b=y+dy;
      if(room(x,y)===room(a,b) && Number.isFinite(getStepCost(empty,foot,x,y,a,b))) queue.push([a,b]);
    }
  }
  totals.unreachableBuildingCellsCount += cells.size;
}

function contracts() {
  const s = createScenarioBattle({scenarioId:'bakhmut',rngSeed:23366});
  const foot = s.units.find(u=>u.typeId==='ass');
  const t = s.units.find(u=>u.typeId==='tnk');
  const full = serializeState(s);
  assert.equal(useMedkit(s,foot).ok,false);
  assert.equal(serializeState(s),full);
  foot.hp = 32;
  foot.suppressed = true;
  foot.status = 'suppressed';
  assert.ok(useMedkit(s,foot).healed>=20 && !foot.suppressed);
  s.units = [t];
  Object.assign(t,{x:6,y:10});
  const yaw = t.facingYaw;
  assert.ok(UnitManager.moveUnit(s,t,6,11).reverseGear);
  assert.equal(yaw,t.facingYaw);
  assert.ok(hasLos(s,6,11,6,9));
  s.grid[10][6].hasWreck = true;
  assert.ok(!hasLos(s,6,11,6,9));
  assert.ok(!findPath(s,t,6,10).reachable);
  assert.ok(!getReachableTiles(s,t).some(p=>p.x===6 && p.y===10));
}

function run(seed,attack,record) {
  const s = createScenarioBattle({scenarioId:'bakhmut',rngSeed:seed});
  s.scenario = {...s.scenario,victoryCondition:{...s.scenario.victoryCondition,maxTurns:20}};
  const roster = s.units.filter(u=>u.team==='player' && u.typeId!=='hq_bunker');
  assert.equal(roster.length,13);
  if(record) graph(s);
  const stats = record ? totals : {...totals};
  const log = [];
  let lost;
  for(let round=1;round<=20 && !s.over;round++) {
    s.turn=round;
    stats.rounds++;
    for(const team of ['player','enemy']) {
      if(s.over) break;
      const blue = team==='player';
      s.activeTeam=team;
      if(round!==1 || !blue) startTeamTurn(s,team);
      checkVictory(s);
      const opts = {difficulty:blue?'hard':s.aiDifficulty, allowSatellite:blue,
        doctrine:attack?(blue?'assault':'defense'):'balanced'};
      let ew=0;
      const history=[];
      for(let n=0;!s.over;n++) {
        const a = planNextTeamAction(s,team,opts);
        if(!n && blue && canUseHqSupport(s,team,'hq_satellite')) assert.equal(a?.type,'satellite');
        if(!a) break;
        const u = s.units.find(v=>v.uid===a.unitId);
        if(a.ability==='medkit' && u.hp>=u.maxHp && !UnitManager.heavySuppression(u)) stats.fullHpHealActionsCount++;
        if(u?.typeId==='ew') {
          if(++ew>1 || (u.ewActive && (a.ability==='ew' || a.activateEw))) stats.rebStopTogglesCount++;
        }
        const wrecks = new Set(s.wrecks?.map(w=>w.y*s.width+w.x));
        const facing=u?.facingYaw;
        const o = applyTeamAction(s,team,a);
        if(!o || n>=maxAtomicActionsPerTurn) {
          if(!stats.stalledTurnsCount) console.error('stalled',seed,round,team,a,u?.status,u?.ap);
          stats.stalledTurnsCount++; break;
        }
        stats.actions++;
        log.push([round,team,a,o.type,o.damageDealt,o.path]);
        if(o.type==='fire' && u.typeId==='mor') {
          stats.mortarShotsFiredTotal++; if(blue) stats.playerMortarShots++;
        }
        const path=o.path || o.result.path;
        for(let i=1;i<path?.length;i++) {
          const {x,y}=path[i], p=path[i-1];
          if(!canTraverseCellEdge(s,p.x,p.y,x,y)) stats.illegalSolidWallCrossings++;
          if(!s.grid[p.y][p.x].buildingId && s.grid[y][x].buildingId) stats.entries++;
          if(['ew','tnk','apc'].includes(u.typeId) && wrecks.has(y*s.width+x)) stats.vehicleThroughWreckCount++;
        }
        if(o.reverseGear) {
          stats.reverseMoves++;
          assert.equal(u.facingYaw,facing);
          const first=history.at(-2), shot=history.at(-1);
          if(first?.type==='move' && first.unitId===u.uid && first.path.length===2 &&
             shot?.type==='fire' && shot.unitId===u.uid && ['tnk','apc'].includes(u.typeId) &&
             first.fromX===u.x && first.fromY===u.y && !hasLos(s,u.x,u.y,shot.toX,shot.toY))
            stats.armorShootAndScootCount++;
        }
        history.push(o);
        const live = s.units.filter(v=>v.alive && v.embarkedInId==null);
        stats.overlappingLiveUnitsCount += live.length-new Set(live.map(v=>v.y*s.width+v.x)).size;
      }
      endTeamTurn(s,team);
      checkVictory(s);
    }
    if(round===4 || (round<4 && s.over)) lost=roster.filter(u=>!u.alive).length;
  }
  stats.losses4+=lost;
  stats.matches++;
  const bytes=serializeState(s);
  assert.equal(serializeState(deserializeState(bytes)),bytes);
  return JSON.stringify(log)+'\n'+bytes;
}

contracts();
for(let i=0;i<24;i++) for(const attack of [false,true]) {
  const seed=23366+i*7919;
  try {
    if(run(seed,attack,true)!==run(seed,attack,false)) totals.byteIdentical=false;
  } catch(e) { totals.crashesCount++; console.error({seed,attack},e.message.slice(0,220),e.stack.split('\n').slice(-6)); }
}
totals.averageLossesRound4=totals.losses4/totals.matches;
console.log(JSON.stringify(totals,null,2));
assert.equal(totals.matches,48);
assert.ok(totals.byteIdentical);
for(const [k,v] of Object.entries(totals)) if(k.endsWith('Count') && k!=='armorShootAndScootCount' || k==='illegalSolidWallCrossings') assert.equal(v,0,k);
assert.ok(totals.playerMortarShots>=48 && totals.armorShootAndScootCount>0 && totals.entries>0);
assert.ok(totals.averageLossesRound4<=3.2);

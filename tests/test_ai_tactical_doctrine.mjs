import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { observeSector, serializeState, deserializeState } from '../src/core/state.js';
import * as U from '../src/core/units.js'
import * as A from '../src/core/ai.js'
import * as C from '../src/core/combat.js'
import * as M from '../src/core/map.js'
const battle=()=>U.createScenarioBattle({scenarioId:'bakhmut',aiDifficulty:'hard',rngSeed:23366})
function fixture(roster) {
 const s=battle();
 s.units=[]; s.supplyNodes=[]; s.ewZones=[]; s.fogEnabled=false;
 s.grid=s.grid.map(row=>row.map(()=>({type:'road'})));
 s.elevation.forEach(r=>r.fill(0));
 s.aiMemory.player.unclearedAmbushRooms=[];
 for (const [id,x,y,team='player'] of roster) s.units.push(U.createUnit(s,id,team,x,y));
 return s;
}
function step(s){
 const a=A.planNextTeamAction(s,'player',{difficulty:'hard'});
 if(!a) return null;
 const r=A.applyTeamAction(s,'player',a);
 if(!r) throw Error(JSON.stringify(a));
 return a;
}

// A wall blocks the tank at A. A shot at B and a return to A are separate commands.
{
  const s = fixture([['tnk',4,5],['tnk',7,4,'enemy']]);
  s.grid[5][5].type = 'urban_block';
  assert.equal(M.hasLos(s,4,5,7,4),false);
  const snapshot = serializeState(s);
  const plan = A.planNextTeamAction(s,'player',{difficulty:'hard'});
  assert.equal(snapshot,serializeState(s));
  assert.deepEqual(step(s),plan);
  assert.equal(plan.type,'move');
  assert.equal(step(s).type,'attack');
  assert.equal(s.units[0].combatApSpent,2);
  const exit = step(s);
  assert.deepEqual([exit.type,exit.toX,exit.toY,exit.endDangerInt],['move',4,5,0]);
}
{
  const s = fixture([['fpv',3,4],['fpv_fiber',4,4],['ew',8,4,'enemy'],['tnk',8,5,'enemy']]);
  const [radio,fiber,ew,tank] = s.units;
  ew.hp = 15;
  assert.ok(C.activateEw(s,ew).ok);
  const maps = A.buildInfluenceMaps(s,'player');
  for (const a of Object.values(maps)) assert.ok(a instanceof Int32Array && a.length === 252);
  assert.ok(maps.enemyEwDomeMap[5*18+8]);
  const first = step(s);
  assert.deepEqual([first.type,first.unitId,first.targetId,ew.alive],['attack',fiber.uid,ew.uid,false]);
  const next = step(s);
  const shot = next.type === 'move' ? step(s) : next;
  assert.deepEqual([shot.type,shot.unitId,shot.targetId],['attack',radio.uid,tank.uid]);
}
{
  const s = fixture([['ass',4,5],['inf',6,5,'enemy']]);
  s.grid[5][6].type = 'building';
  s.units[1].entrenched = true;
  assert.equal(step(s).weaponMode,'grenade');
  assert.equal(s.units[1].entrenched,false);
}
{
  const s = fixture([['ass',4,5],['inf',3,5],['tnk',9,5,'enemy']]);
  const [u,v] = s.units;
  u.hp = 22;
  assert.equal(step(s).type,'swap');
  assert.equal(U.canSwapUnits(s,u,v).ok,false);
  assert.equal(step(s).ability,'medkit');
  assert.equal(step(s).type,'defend');
  assert.ok(u.hp > 22 && !u.ap && u.entrenched);
  assert.equal(s.aiMemory.player.swappedPairsTurn.length,1);
}
{
  const s = battle();
  s.units = s.units.filter(u=>u.team==='player'||u.typeId==='hq_bunker');
  s.reserveTriggered = true;
  for (let i=1;i<=4;i++) {
    s.turn=i;
    if (i>1) U.startTeamTurn(s,'player');
    A.runAiTurnSync(s,'player',{difficulty:'hard',doctrine:'assault',allowSatellite:false});
  }
  const advanced = s.units.filter(u=>u.team==='player' && u.y<10);
  for (const [lo,hi] of [[0,2],[5,12],[15,17]]) assert.ok(advanced.some(u=>u.x>=lo && u.x<=hi));
  const guard = fixture([['hq_bunker',8,13],['tnk',8,11],['ass',9,12,'enemy'],['tnk',8,6,'enemy']]);
  assert.equal(step(guard).targetId,guard.units[2].uid);
}
{
  const s = fixture([['tnk',4,5],['ass',7,4,'enemy']]);
  const e = s.units[1];
  s.fogEnabled = true;
  s.fog.player.forEach(row=>row.fill(1));
  const decide = () => A.planNextTeamAction(s,'player',{difficulty:'hard'});
  const blind = decide();
  e.x=5;
  assert.deepEqual(decide(),blind);
  assert.ok(!blind.targetId);
  s.fog.player[4][5]=0;
  observeSector(s,'player');
  const saved=deserializeState(serializeState(s));
  assert.equal(saved.aiMemory.player.lkpByUnitId[e.uid].x,5);
  e.x=13;
  observeSector(s,'player');
  assert.equal(s.aiMemory.player.lkpByUnitId[e.uid],undefined);
  saved.turn+=4;
  saved.fog.player[4][5]=1;
  observeSector(saved,'player');
  assert.equal(saved.aiMemory.player.lkpByUnitId[e.uid],undefined);
}
// Unspotted enemy EW in fog cannot be targeted by fpv_fiber until satellite reveals it; kill purges LKP.
{
  const s = fixture([['hq_bunker',8,13],['fpv_fiber',8,8],['ew',8,5,'enemy']]);
  const [, fiber, enemyEw] = s.units;
  enemyEw.hp = 15;
  assert.ok(C.activateEw(s,enemyEw).ok);
  s.rerBearings = [];
  s.fogEnabled = true;
  s.fog.player.forEach(row => row.fill(1));
  s.fog.player[13][8] = 0;
  s.fog.player[8][8] = 0;
  const noSatPlan = A.planNextTeamAction(s,'player',{difficulty:'hard',allowSatellite:false});
  assert.notEqual(noSatPlan?.targetId,enemyEw.uid);
  const satPlan = A.planNextTeamAction(s,'player',{difficulty:'hard',allowSatellite:true});
  assert.equal(satPlan.type,'satellite');
  assert.ok(A.applyTeamAction(s,'player',satPlan));
  assert.ok(s.aiMemory.player.lkpByUnitId[enemyEw.uid]);
  const strike = step(s);
  assert.deepEqual([strike.type,strike.unitId,strike.targetId,enemyEw.alive],['attack',fiber.uid,enemyEw.uid,false]);
  assert.equal(s.aiMemory.player.lkpByUnitId[enemyEw.uid],undefined);
}
// Phase 1: Fire-swept bridge/street crossing triggers smoke before infantry advances; friendly EW shields armor.
{
  const s = fixture([['inf',6,9],['ass',6,10],['tnk',6,5,'enemy']]);
  s.grid[8][6].type = 'bridge';
  const first = A.planNextTeamAction(s,'player',{difficulty:'hard',doctrine:'assault'});
  assert.equal(first.type,'ability');
  assert.equal(first.ability,'smoke');
  assert.ok(A.applyTeamAction(s,'player',first));
  assert.ok((s.smokeTiles || []).length > 0);

  const ewS = fixture([['hq_bunker',8,11],['ew',8,11],['tnk',8,10],['fpv',8,2,'enemy']]);
  ewS.units[1].x = 8;
  ewS.units[1].y = 9;
  ewS.units[1].moved = true;
  ewS.units[1].moveApSpent = 3;
  const ewAct = step(ewS);
  assert.deepEqual([ewAct.type,ewAct.ability],['ability','ew']);
  assert.ok(A.buildInfluenceMaps(ewS,'player').friendlyEwDomeMap[10*18+8] > 0);
}
// Phase 2 & 3: Mortar shells clustered enemies then displaces behind wall; RPG conserved for armor; solo tank avoids window alley.
{
  const morS = fixture([['mor',6,9],['inf',6,4,'enemy'],['ass',7,4,'enemy']]);
  morS.grid[8][5].type = 'urban_block';
  const salvo = step(morS);
  assert.equal(salvo.type,'attack');
  const displace = step(morS);
  assert.equal(displace.type,'move');
  assert.ok(displace.toX !== 6 || displace.toY !== 9);

  const rpgS = fixture([['ass',5,6],['inf',5,4,'enemy']]);
  const infShot = step(rpgS);
  assert.equal(infShot.type,'attack');
  assert.equal(infShot.weaponMode,'mg');
  assert.equal(rpgS.units[0].rpgAmmo,rpgS.units[0].maxRpgAmmo);

  const armS = fixture([['ass',5,7],['tnk',5,4,'enemy']]);
  const rpgShot = step(armS);
  assert.equal(rpgShot.type,'attack');
  assert.equal(rpgShot.weaponMode,'rpg');

  const alleyS = fixture([['tnk',4,9]]);
  alleyS.grid[8][3].type = 'building';
  alleyS.grid[8][5].type = 'building';
  alleyS.aiMemory.player.unclearedAmbushRooms = [8*18+3, 8*18+5];
  const tankMove = step(alleyS);
  assert.equal(tankMove.type,'move');
  assert.notDeepEqual([tankMove.toX,tankMove.toY],[4,8]);
}
// Phase 4 & 5: Focus-fire kill-confirm on wounded target; honest easy/normal/hard & assault/balanced/defense separation.
{
  const focusS = fixture([['tnk',6,8],['inf',5,5,'enemy'],['inf',7,5,'enemy']]);
  focusS.units[2].hp = 12;
  const killShot = step(focusS);
  assert.equal(killShot.type,'attack');
  assert.equal(killShot.targetId,focusS.units[2].uid);

  const peekEasy = fixture([['tnk',4,5],['tnk',7,4,'enemy']]);
  peekEasy.grid[5][5].type = 'urban_block';
  const easyAct = A.planNextTeamAction(peekEasy,'player',{difficulty:'easy'});
  const normAct = A.planNextTeamAction(peekEasy,'player',{difficulty:'normal'});
  const hardAct = A.planNextTeamAction(peekEasy,'player',{difficulty:'hard'});
  assert.equal(easyAct.targetId,0);
  assert.equal(normAct.targetId,peekEasy.units[1].uid);
  assert.equal(hardAct.targetId,peekEasy.units[1].uid);

  const meanYByDoctrine = {};
  for (const doc of ['assault','balanced','defense']) {
    const ds = battle();
    ds.units = ds.units.filter(u => u.team === 'player' || u.typeId === 'hq_bunker');
    ds.reserveTriggered = true;
    for (let t = 1; t <= 3; t++) {
      ds.turn = t;
      if (t > 1) U.startTeamTurn(ds,'player');
      A.runAiTurnSync(ds,'player',{difficulty:'hard',doctrine:doc,allowSatellite:false});
    }
    const mobile = ds.units.filter(u => u.team === 'player' && u.typeId !== 'hq_bunker');
    meanYByDoctrine[doc] = mobile.reduce((acc, u) => acc + u.y, 0) / mobile.length;
  }
  assert.ok(meanYByDoctrine.assault < meanYByDoctrine.defense - 1.0, JSON.stringify(meanYByDoctrine));
  assert.ok(meanYByDoctrine.balanced < meanYByDoctrine.defense, JSON.stringify(meanYByDoctrine));
}
// Side-swapped pairs, mirrored forces. Disable the operation's asymmetric timer and reinforcements.
function play(seed,hardTeam,doctrine) {
 const state=U.createScenarioBattle({scenarioId:'bakhmut',aiDifficulty:'medium',rngSeed:seed});
 const lineup=state.units.filter(u=>u.team==='player' && !['hq_bunker'].includes(u.typeId));
 state.units=state.units.filter(u=>u.team==='player'||u.typeId==='hq_bunker');
 for(const u of lineup)state.units.push(U.createUnit(state,u.typeId,'enemy',17-u.x,13-u.y));
 state.disableTurnLimit=true;state.reserveTriggered=true;
 state.ewZones=[];
 for(const u of state.units)u.ewActive=false;
 M.updateFog(state);
 const history=[];
 let peak=0,peakTick=0,turns=0,total=0;
 for (let turn=1;turn<=20&&!state.over;turn++) {
   state.turn=turn;
   for (const team of ['player','enemy']) {
     if(state.over)break;
     state.activeTeam=team;
     if(turn!==1 || team!=='player')U.startTeamTurn(state,team);
     const opts={difficulty:hardTeam===team?'hard':'easy',doctrine:hardTeam===team?doctrine:'balanced',allowSatellite:true};
     let ms=0;
     for(let i=0;i<=64;i++){
       const t=performance.now();
       const a=A.planNextTeamAction(state,team,opts);
       const elapsed=performance.now()-t;
       ms+=elapsed;
       peakTick=Math.max(peakTick,elapsed);
       if(!a)break;
       const left=()=>state.units.reduce((v,u)=>v+(u.team===team ? u.ap : 0),0);
       const before=left();
       const r=A.applyTeamAction(state,team,a);
       assert.ok(i < 64 && (a.type==='satellite' ? !C.canUseHqSupport(state,team,'hq_satellite') : left()<before));
       if(!r)throw Error(JSON.stringify({turn,team,a,u:state.units.find(u=>u.uid===a.unitId)?.typeId,seed,doctrine}));
       history.push([turn,team,a.type,a.unitId,a.toX,a.toY,a.targetId,a.weaponMode,r.damageDealt]);
     }
     peak=Math.max(peak,ms);turns++; total+=ms;
   }
 }
 const damage=state.units.reduce((v,u)=>v+(u.team===hardTeam? -1:1)*(u.maxHp-u.hp),0);
 const hash=createHash('sha256').update(JSON.stringify([history,state])).digest('hex');
 return {winner:state.winner,damage,turns,peak,peakTick,mean:total/turns,hash};
}

const warm = [play(1,'player','balanced'),play(2,'enemy','assault')];
// Probe the same exported maps on both sides with every firing arc exposed.
const probe = battle();
probe.fogEnabled = false;
const samples = [];
for (let tick = 0; tick < 252; tick++) {
  const team = tick % 2 ? 'enemy' : 'player';
  const t = performance.now();
  const fields = A.buildInfluenceMaps(probe,team);
  const dt = performance.now() - t;
  samples.push(dt);
  if (dt >= 1.5) console.log({tick,team,dt});
  for (const field of Object.values(fields)) assert.ok(field instanceof Int32Array && field.length === 252);
}
samples.sort((a,b)=>a-b);
console.log({influenceMaxMs:samples.at(-1), influenceP95Ms:samples[Math.floor(0.95*samples.length)]});
const results=[];
let wins=0,losses=0,damage=0;
for (const doctrine of ['balanced','defense','assault']) {
  for(let seed=23366;seed<23372;seed++) for (const hard of ['player','enemy']) {
    const run=play(seed,hard,doctrine), replay=play(seed,hard,doctrine);
    assert.equal(run.hash,replay.hash);
    results.push(run,replay);
    if (run.winner===hard) wins++;
    else if (run.winner) losses++;
    damage+=run.damage;
  }
}
const peak = Math.max(...results.map(r=>r.peak));
console.log({wins,losses,draws:36-wins-losses,damage,byteIdentical:true,
  turns:results.reduce((n,r)=>n+r.turns,0),coldMaxMs:Math.max(...warm.map(r=>r.peak)),
  peakMs:peak,overBudget:results.filter(r=>r.peak>15).length});
assert.ok(wins>losses && damage>0);
assert.ok(samples.at(-1)<1.5, 'Influence map budget exceeded');
assert.ok(peak<=15,'Planning budget exceeded');

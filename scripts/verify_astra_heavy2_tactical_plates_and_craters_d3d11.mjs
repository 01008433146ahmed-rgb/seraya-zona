import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';
import { install, geometry } from './verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const refs = path.resolve('.research/refs');
const shots = ['overview_tactical_plates_and_allied_pads','autobattle_stable_plates_zero_grid_flicker',
  'squadcam_street_full_pad_above_hud','squadcam_garrison_floor_032m_plates']
  .map(s=>'heavy2_'+s+'_d3d11.png');
const report = {shots, geometry:[]};
const save = () => fs.writeFileSync(path.join(refs,'heavy2_tactical_plates_and_craters_d3d11.json'),
  JSON.stringify(report,null,2)+'\n');

// Read the submitted vertices for stills. Use the matching CPU upload snapshot during
// live playback so synchronous GPU readbacks never enter the frame-time sample.
function inspectPads(live=false) {
  const gl=R.gl, buf=R.cache._map.get('ov:ground'), frame=R._lastActiveUnitWhiteFrame;
  const data=live ? R._lastGroundOverlayVertsSnapshot : new Float32Array((buf?.count || 0)*11);
  if (!live && buf?.count) {
    gl.bindBuffer(gl.ARRAY_BUFFER,buf.buf);
    gl.getBufferSubData(gl.ARRAY_BUFFER,0,data);
  }
  const allies=S.units.filter(u=>u.team==='player' && u.alive && u.embarkedInId==null && u.typeId!=='hq_bunker');
  const fills=[];
  let activeCellFillAlpha=0, plateY=null, bottom=-Infinity, whites=0, blue=0, targets=0, inactive=0, activePlates=0;
  if (data && buf && data.length===buf.count*11) for(let i=0;i<data.length;i+=66) {
    const a=data[i+10];
    if (Math.abs(a-.96)<1e-5 && data[i+6]>.95) {
      whites++;
      for(let j=i;j<i+66;j+=11) {
        if(data[j+8]>data[j+7]) blue++;
        if(!live) bottom=Math.max(bottom,innerHeight*(1-project(data[j],data[j+1],data[j+2])[1]/gl.drawingBufferHeight));
      }
    }
    // Steps 1, 4 and 5 clip the active pad in rooms and split it at height
    // changes. Validate each submitted segment against the actor's footprint.
    if (Math.abs(a-.175)<1e-5) {
      const x0=data[i], z0=data[i+2], x1=data[i+22], z1=data[i+24], y=data[i+1];
      if(data[i+8]>data[i+7]) blue++;
      if(!frame || !allies.some(u=>u.uid===frame.uid) ||
          x0<frame.plateX-frame.halfW-.001 || x1>frame.plateX+frame.halfW+.001 ||
          z0<frame.plateZ-frame.halfD-.001 || z1>frame.plateZ+frame.halfD+.001 ||
          x1<=x0 || z1<=z0 || ![frame.segA,frame.segB].some(s=>s && Math.abs(s.plateY-y)<.001)) {
        inactive++;
      } else {
        fills.push({x0,x1,z0,z1,y});
        activeCellFillAlpha=a;
        plateY=y;
      }
      continue;
    }
    if(Math.abs(data[i+22]-data[i]-1.87)>1e-5 || Math.abs(data[i+24]-data[i+2]-1.87)>1e-5) continue;
    if (Math.abs(a-.14)<1e-5) { targets++; continue; }
    if (a>=.05 && a<=.13) { inactive++; continue; }
    if (a>=.15 && a<=.19) inactive++;
  }
  if (fills.length>0 && fills.length===frame.segmentsCount && fills.length<=2) {
    const [a,b]=fills;
    if (b && !(a.x1<=b.x0 || b.x1<=a.x0 || a.z1<=b.z0 || b.z1<=a.z0)) inactive++;
    else activePlates++;
  }
  let coreValidMoveTilesCount=0;
  if (!live && window.UM && !R._suspendOrders && S.activeTeam==='player' && !L.uiState.aiRunning) {
    const sel=S.units.find(u=>u.uid===S.selectedUnitId);
    if (sel && sel.alive && sel.team==='player') {
      const o=window.UM.getMovementOptions(S,sel);
      coreValidMoveTilesCount=(o.moves?.length||0)+(o.swaps?.length||0);
    }
  }
  return {activeCellFillAlpha,plateY,whiteQuads:whites,blue,targets,
    autobattleOrphanTargetPlatesCount:targets,
    inactiveAlliedPlatesCount:inactive,
    activeSelectedPlatesCount:activePlates,
    renderedReachablePlatesCount:R._lastSmokedMoveTilesRendered||0,
    coreValidMoveTilesCount,
    uid:frame?.uid,
    expectedWhiteQuads:frame?.splitOrClipped ? frame.expectedWhiteQuads : 12,
    alliedBasePlatesRenderedCount:activePlates+inactive,aliveAlliedGroundUnitsCount:allies.length,
    hudGapPx:live ? undefined : document.querySelector('#hud6a-weapons').getBoundingClientRect().top-bottom};
}

// Compare the actual fractured silhouette with a 30-degree rotation (12 spokes).
function inspectCraters() {
  const gl=R.gl, results=[];
  draw();
  for(const m of R._terrainField.marks.filter(m=>!m.baked)) {
    const v=m.vertices, profile=new Float64Array(120);
    for(let j=0;j<profile.length;j++) {
      const angle=j*2*Math.PI/profile.length, dx=Math.cos(angle), dz=Math.sin(angle);
      for(let i=0;i<v.length;i+=33) for(let k=0;k<3;k++) {
        const a=i+11*k,b=i+11*((k+1)%3);
        const x=v[a]-m.x,z=v[a+2]-m.z,ex=v[b]-v[a],ez=v[b+2]-v[a+2];
        const t=(x*dz-z*dx)/(dx*ez-dz*ex);
        if(t>=0 && t<=1) profile[j]=Math.max(profile[j],(x+t*ex)*dx+(z+t*ez)*dz);
      }
    }
    const mean=profile.reduce((a,b)=>a+b)/profile.length;
    const variance=profile.reduce((s,r)=>s+(r-mean)**2,0);
    const corr=profile.reduce((s,r,i)=>s+(r-mean)*(profile[(i+10)%120]-mean),0)/variance;
    const [x,y]=project(m.x,m.scar.roadY+.012,m.z).map(Math.round);
    if(x<10 || y<10 || x>=gl.drawingBufferWidth-10 || y>=gl.drawingBufferHeight-10) throw Error('Impact outside view');
    const px=new Uint8Array(20*20*4);
    gl.readPixels(x-10,y-10,20,20,gl.RGBA,gl.UNSIGNED_BYTE,px);
    let orange=0;
    if(!px.some((v,i)=>i%4!==3 && v>0)) throw Error("Empty crater sample");
    for(let i=0;i<px.length;i+=4) if(px[i]>120 && px[i]>px[i+1]*1.4 && px[i+1]>px[i+2]*1.35) orange++;
    results.push({x:m.x,z:m.z,radialSymmetryCorrelation:corr,cooledCraterOrangeCenterPixels:orange,
      emberLifeSec:m.scar.emberLifeSec,minRadius:Math.min(...profile),maxRadius:Math.max(...profile)});
  }
  return results;
}

async function liveBattle() {
  const original=R.render, bind=R._bindPbrAttribs, gl=R.gl, drawArrays=gl.drawArrays;
  const stats={frames:0,playerFrames:0,enemyFrames:0,inactiveAlliedPlatesCount:0,
    autobattleOrphanTargetPlatesCount:0,enemyTurnPlatesCount:0,maxSimultaneousPlates:0,
    reachableCarpetFlickerFramesCount:0,missingActive:0,activeCellFillAlpha:1,
    moving:0,destinationFrames:0,blue:0,actors:[]};
  let binding,ground,grid;
  R._bindPbrAttribs=function(shader,buf) {
    binding=buf;
    return bind.apply(this,arguments);
  };
  gl.drawArrays=function(mode,first,count) {
    if(count && binding) {
      if(binding===R.cache._map.get('ov:ground')) ground=true;
      if(binding===R.cache._map.get('terrain:grid')) grid=true;
    }
    return drawArrays.apply(this,arguments);
  };
  R.render=function() {
    ground=grid=false;
    binding=null;
    const result=original.apply(this,arguments);
    if(!L.uiState.autoBattleActive || stats.frames>=600) return result;
    const p=readPads(true);
    stats.frames++;
    if(grid) stats.reachableCarpetFlickerFramesCount++;
    stats.inactiveAlliedPlatesCount+=p.inactiveAlliedPlatesCount;
    stats.autobattleOrphanTargetPlatesCount+=p.autobattleOrphanTargetPlatesCount;
    const simPlates=p.activeSelectedPlatesCount+p.inactiveAlliedPlatesCount+p.autobattleOrphanTargetPlatesCount;
    if(simPlates>stats.maxSimultaneousPlates) stats.maxSimultaneousPlates=simPlates;
    const isPlayerTurn=S.activeTeam==='player' && !L.uiState.aiRunning && !S.over;
    if(isPlayerTurn) {
      stats.playerFrames++;
      if(!ground || p.activeSelectedPlatesCount!==1 || !p.whiteQuads || p.whiteQuads!==p.expectedWhiteQuads || p.activeCellFillAlpha<.16 || p.activeCellFillAlpha>.19) {
        stats.missingActive++;
        stats.firstMissing ??= {frame:stats.frames,ground,p,actor:R._lastActiveUnitWhiteFrame,
          moving:[...R._unitMarches].map(([id,m])=>[id,m.curWx,m.curWz])};
      } else {
        stats.activeCellFillAlpha=Math.min(stats.activeCellFillAlpha,p.activeCellFillAlpha);
      }
      if(p.uid!=null && !stats.actors.includes(p.uid)) stats.actors.push(p.uid);
      if(R._unitMarches.has(p.uid)) stats.moving++;
    } else {
      stats.enemyFrames++;
      if(p.activeSelectedPlatesCount!==0 || p.whiteQuads!==0) stats.enemyTurnPlatesCount++;
    }
    stats.blue+=p.blue;
    if(p.targets>0) stats.destinationFrames++;
    window.autoSample=stats.frames;
    return result;
  };
  try {
    L.setAutoBattleSpeed(2);
    L.toggleAutoBattleMode('overview');
    stats.p95FrameMs=await frames(600);
    if(stats.frames<600) await frames(10);
    stats.orders=L._autoBattleTelemetry.orders.map(o=>o.type);
  } finally {
    R.render=original;
    R._bindPbrAttribs=bind;
    gl.drawArrays=drawArrays;
    L.stopAutoBattleWithCleanReturn();
  }
  return stats;
}

async function run(browser,port) {
  const {page,errors}=await openCityScene(browser,port);
  report.errors=errors;
  await page.evaluate(install);
  await page.evaluate(async()=>{
    const ver=new URL(document.querySelector('script[type=module]').src).search;
    window.UM=(await import('/src/core/units.js'+ver)).UnitManager;
  });
  await page.evaluate('window.readPads = '+inspectPads.toString());
  const shot=i=>page.screenshot({path:path.join(refs,shots[i])});
  report.info=await page.evaluate(async()=>{
    const gl=R.gl;
    window.pickAt=(uid,x,y)=>{
      const u=S.units.find(a=>a.uid===uid);
      if(x!=null) Object.assign(u,{x,y});
      R._invalidateUnitWorldMatsEntry(uid);
      L.selectUnitById(uid,{forceCenter:false});
      select(u);
    };
    window.initial=S.units.map(u=>[u.x,u.y]);
    window.restoreUnits=()=>S.units.forEach((u,i)=>{[u.x,u.y]=initial[i];R._invalidateUnitWorldMatsEntry(u.uid);});
    for(const [x,z] of [[15.26,22.84],[17.22,23.29],[19.33,22.68]])
      R.vfx.addGroundScorch(x,R._sampleGroundY(x,z),z,1.28,{crater:true,heavy:true,onRoad:true});
    pickAt(9);
    await frames(12);
    focusCell(9,10.5,23,0,1.05);
    await frames(95);
    const positions=[];
    for(let y=9;y>3;y--) for(let x=1;x<S.width-1;x++)
      if(R.getBuildingCutRec(x,y) && !S.units.some(u=>u.alive && u.x===x && u.y===y)) positions.push([x,y]);
    window.room=positions.find(([x])=>x===5) || positions[0];
    return {gpu:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      size:[innerWidth,innerHeight],scenario:S.scenarioId,room,staticCrater:R._staticCraters.some(c=>Math.hypot(c.x-25,c.z-23)<1.3),
      maxRimRise:Math.max(...R._rimVertices.filter((_,i)=>i%11===1))};
  });
  console.log(report.info);
  assert.match(report.info.gpu,/GTX 1080 Ti.*Direct3D11/);
  assert.deepEqual(report.info.size,[1920,1080]);
  assert.equal(report.info.scenario,'bakhmut');
  report.overview=await page.evaluate(inspectPads);
  report.plateColors=await page.evaluate(()=>{
    // Isolate both real overlay draws over black so the blue channel from
    // sky, uniforms and pavement cannot contaminate the palette check.
    const gl=R.gl, original=gl.drawArrays, results={};
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight,px=new Uint8Array(w*h*4);
    gl.drawArrays=function(...args) {
      const buf=gl.getParameter(gl.ARRAY_BUFFER_BINDING);
      const key=['terrain:grid','ov:ground'].find(k=>R.cache._map.get(k)?.buf===buf);
      if(!key) return original.apply(gl,args);
      const clear=gl.getParameter(gl.COLOR_CLEAR_VALUE);
      gl.clearColor(0,0,0,1);
      gl.clear(gl.COLOR_BUFFER_BIT);
      gl.clearColor(...clear);
      original.apply(gl,args);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,px);
      let measured=0,blueCyanPixels=0;
      for(let i=0;i<px.length;i+=4) {
        if(px[i] || px[i+1] || px[i+2]) measured++;
        if(px[i+2]>px[i+1]) blueCyanPixels++;
      }
      results[key]={measured,blueCyanPixels};
    };
    try { draw(); } finally { gl.drawArrays=original; }
    draw();
    return results;
  });
  await shot(0);
  await page.evaluate(()=>{
    window.clampCamera=R._clampBakhmutOverviewPair;
    window.zoom=R.getOverviewZoomBounds;
    R._clampBakhmutOverviewPair=(x,z,...args)=>{const p=args.at(-1);p[0]=x;p[1]=z;};
    R.getOverviewZoomBounds=()=>({minDist:2.2,maxDist:75,startDist:12});
    R.camera.bypassBoundsClamp=true;
    focusCell(8,11,9,0,1.12);
  });
  report.craters=await page.evaluate(inspectCraters);
  console.log(report.craters,report.overview);
  for(const [uid,cx] of [[7,12],[8,8]]) {
    await page.evaluate(()=>restoreUnits());
    for(let k=0;k<4;k++) report.geometry.push(await page.evaluate(geometry,[uid,cx,11,k*Math.PI/2]));
  }
  save();
  await page.evaluate(async()=>{
    restoreUnits();
    R._clampBakhmutOverviewPair=clampCamera;
    R.getOverviewZoomBounds=zoom;
    R.camera.bypassBoundsClamp=false;
    L.renderer.alignCamera3DToFront(S,true);
    pickAt(3,12,11);
    await frames(25);
  });
  await page.click('#hud6a-cam-mode-btn');
  await page.mouse.move(10,10);
  await page.waitForFunction(()=>R._squadCam?.phase==='active');
  await page.evaluate(()=>frames(45));
  report.street=await page.evaluate(inspectPads);
  await shot(2);
  await page.evaluate(async()=>{restoreUnits(); pickAt(6,...room);await frames(90);});
  report.garrison=await page.evaluate(()=>({...readPads(),cut:R.getBuildingCutawayFactor(...room),
    soldiers:R._lastRenderedUnitMeta.get(6)?.visibleSoldiers}));
  await shot(3);
  console.log(report.street,report.garrison);
  save();
  await page.evaluate(async()=>{
    L.exitSquadCam(true,{silent:true});
    restoreUnits();
    pickAt(9);
    L.renderer.alignCamera3DToFront(S,true);
    await frames(60);
  });
  [report.auto]=await Promise.all([
    page.evaluate(liveBattle),
    page.waitForFunction(()=>window.autoSample>=180 && R._unitMarches.size || window.autoSample>=360)
      .then(()=>shot(1))
  ]);
  console.log(report.auto);
  report.manual=await page.evaluate(()=>{
    const ready=S.units.find(u=>u.team==='player' && u.alive && ['ass','inf','tnk'].includes(u.typeId) && u.ap>0);
    if(ready) pickAt(ready.uid);
    draw();
    const coreBefore=ready ? (()=>{const o=window.UM.getMovementOptions(S,ready);return o.moves.length+o.swaps.length;})() : 0;
    const n=R._lastSmokedMoveTilesRendered;
    L.toggleAutoBattleMode('turn');
    draw();
    const turn=R._lastSmokedMoveTilesRendered, pad=readPads();
    L.stopAutoBattleWithCleanReturn();
    draw();
    const selAfter=S.units.find(u=>u.uid===S.selectedUnitId);
    const coreAfter=selAfter ? (()=>{const o=window.UM.getMovementOptions(S,selAfter);return o.moves.length+o.swaps.length;})() : 0;
    return {n,coreBefore,turn,pad,after:R._lastSmokedMoveTilesRendered,coreAfter};
  });
  console.log(report.manual);
  save();
  assert.ok(report.plateColors['terrain:grid'].measured>10000);
  assert.ok(report.plateColors['ov:ground'].measured>1500);
  for(const key of ['terrain:grid','ov:ground']) {
    assert.equal(report.plateColors[key].blueCyanPixels,0);
  }
  assert.ok(report.info.staticCrater && report.info.maxRimRise<=.018);
  assert.equal(report.craters.length,3);
  for(const c of report.craters) {
    assert.ok(c.minRadius>0 && c.radialSymmetryCorrelation<.65);
    assert.ok(c.emberLifeSec<=0);
    assert.equal(c.cooledCraterOrangeCenterPixels,0);
  }
  for(const g of report.geometry) {
    assert.ok(g.edges===16 && g.measured>10000 && g.planeError<1e-5 && g.maxCellEdgeStraightnessDeviationPx<=.8);
    assert.ok(g.gaps.every(d=>d>=.11 && d<=.15));
    assert.equal(g.craterBermClippedCellPixels,0);
    assert.equal(g.unitBootsOccludedByOverlay,false);
  }
  for(const p of [report.overview,report.street,report.garrison,report.manual.pad]) {
    assert.ok(p.activeCellFillAlpha>=.16 && p.activeCellFillAlpha<=.19 && p.whiteQuads===12);
    assert.equal(p.blue,0);
    assert.equal(p.inactiveAlliedPlatesCount,0);
    assert.equal(p.activeSelectedPlatesCount,1);
    assert.equal(p.autobattleOrphanTargetPlatesCount,0);
  }
  for(const p of [report.overview,report.street,report.garrison]) {
    assert.equal(p.renderedReachablePlatesCount,p.coreValidMoveTilesCount);
    assert.ok(p.coreValidMoveTilesCount>0);
  }
  assert.ok(report.garrison.cut>.85 && report.garrison.uid===6 && report.garrison.soldiers>0 &&
    Math.abs(report.garrison.plateY-.342)<=.005);
  assert.ok(report.street.hudGapPx>=14);
  const a=report.auto;
  assert.equal(a.frames,600);
  assert.equal(a.reachableCarpetFlickerFramesCount,0);
  assert.equal(a.inactiveAlliedPlatesCount,0);
  assert.equal(a.autobattleOrphanTargetPlatesCount,0);
  assert.equal(a.enemyTurnPlatesCount,0);
  assert.equal(a.maxSimultaneousPlates,1);
  assert.equal(a.missingActive+a.blue,0);
  assert.ok(a.activeCellFillAlpha>=.16 && a.activeCellFillAlpha<=.19 && a.actors.length>1 && a.moving>0 && a.orders.includes('attack'));
  assert.ok(report.manual.n>0 && report.manual.n===report.manual.coreBefore && !report.manual.turn &&
    report.manual.after>0 && report.manual.after===report.manual.coreAfter);
  assert.ok(a.p95FrameMs<=16.8);
  assert.deepEqual(errors,[]);
  console.log('PASS',shots.length,'screenshots');
}

fs.mkdirSync(refs,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl']});
try { await withCityServer(path.resolve('dist'),port=>run(browser,port)); }
finally { await browser.close(); }

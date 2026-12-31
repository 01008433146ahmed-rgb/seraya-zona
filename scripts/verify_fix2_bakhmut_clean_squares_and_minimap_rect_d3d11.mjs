import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';

const refs=path.resolve('.research/refs');
const shots=["overview_no_bullseye_clean_move_carpet","squadcam_planar_square_on_crater_and_curb","btr_on_curb_clean_square_no_half_circle"];

// Measure the actual draw, including the MVP bound when the white strips are drawn.
function probe(auto) {
  const gl=R.gl, ui=L.ui, map=R.cache._map;
  const priorDraw=gl.drawArrays;
  let ground,grid,mvp,offset,rings=0;
  gl.drawArrays=function(...args) {
    const buf=gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    if (args[2]>0 && buf===map.get('ov:ground')?.buf) {
      const prog=gl.getParameter(gl.CURRENT_PROGRAM);
      mvp=gl.getUniform(prog,R.shaders.overlay.u.uMvp);
      offset=[gl.isEnabled(gl.POLYGON_OFFSET_FILL),gl.getParameter(gl.POLYGON_OFFSET_FACTOR),gl.getParameter(gl.POLYGON_OFFSET_UNITS)];
      ground=new Float32Array(args[2]*11);
      gl.getBufferSubData(gl.ARRAY_BUFFER,args[1]*44,ground);
    }
    if (args[2]>0 && buf===map.get('terrain:grid')?.buf) {
      grid=new Float32Array(args[2]*11);
      gl.getBufferSubData(gl.ARRAY_BUFFER,args[1]*44,grid);
    }
    for(const k of ['ov:selectedDoubleRing3D','ov:pulseRing:select','ov:pulseRing:move','ov:pulseRing:attack'])
      if(buf===map.get(k)?.buf) rings++;
    return priorDraw.apply(this,args);
  };
  // Detect stroked ellipses on the 2D tactical layer too. Filled shadows are fine.
  const hud=L.renderer.ctx, saved={};
  let oval=false;
  for(const k of ['beginPath','ellipse','arc','stroke']) {
    saved[k]=hud[k];
    hud[k]=function(...a) {
      if(k==='beginPath') oval=false;
      if(k==='ellipse' && a[2]>=10 && a[3]>=4 || k==='arc' && a[2]>=10 && Math.abs(a[4]-a[3])>=6.28) oval=true;
      if(k==='stroke' && oval) rings++;
      return saved[k].apply(this,a);
    };
  }
  const ctx=ui._minimapCtx;
  const old={};
  let clipRect,clipped=false,rect;
  for(const k of ['rect','clip','strokeRect','restore']) {
    old[k]=ctx[k];
    ctx[k]=function(...a) {
      if(k==='rect') clipRect=a;
      if(k==='clip') clipped=true;
      if(k==='strokeRect' && clipped) rect={bounds:a,clipRect};
      if(k==='restore') clipped=false;
      return old[k].apply(this,a);
    };
  }
  const settings=auto===null ? L.uiState : {...L.uiState,autoBattleActive:auto};
  try {
    L.renderer.render(S,settings);
    ui._lastMinimapFrameSig='';
    ui.syncHud6aMinimap(S,settings,R);
  } finally {
    gl.drawArrays=priorDraw;
    Object.assign(hud,saved);
    Object.assign(ctx,old);
  }
  const moving=[...R._unitMarches].map(([uid,m])=>[uid,Math.floor(m.curWx/2),Math.floor(m.curWz/2)]);
  const frame=R._lastActiveUnitWhiteFrame;
  if(!ground || !frame?.active || !rect) throw Error('Missing draw '+JSON.stringify({frame,rect,offset,auto,sel:S.selectedUnitId,story:R.isStoryMoveCamActive(),ovError:R._lastOvErr,groundCount:map.get("ov:ground")?.count}));
  const {x,y,uid}=frame;
  const unit=S.units.find(u=>u.uid===uid);
  const X=frame.gx*2+1,Z=frame.gy*2+1;
  const points=[],ys=[],bounds=[X-.935,X+.935,Z-.935,Z+.935];
  const project=(a,b,c)=>{
    const w=a*mvp[3]+b*mvp[7]+c*mvp[11]+mvp[15];
    return [(1+(a*mvp[0]+b*mvp[4]+c*mvp[8]+mvp[12])/w)*gl.drawingBufferWidth/2,
      (1-(a*mvp[1]+b*mvp[5]+c*mvp[9]+mvp[13])/w)*gl.drawingBufferHeight/2];
  };
  // The white frame must consist only of axis-aligned strips at the cell boundary.
  for(let j=0;j<ground.length;j+=66) {
    if(ground[j+6]<.90 || ground[j+7]<.90 || ground[j+8]<.90) continue;
    const vertices=[];
    for(let i=j;i<j+66;i+=11) vertices.push([ground[i],ground[i+1],ground[i+2]]);
    const mx=vertices.reduce((s,v)=>s+v[0],0)/6,mz=vertices.reduce((s,v)=>s+v[2],0)/6;
    if(Math.abs(mx-X)>1.01 || Math.abs(mz-Z)>1.01) continue;
    if(new Set(vertices.map(v=>v[0])).size!==2 || new Set(vertices.map(v=>v[2])).size!==2 ||
       vertices.some(([a,,c])=>Math.max(Math.abs(a-X),Math.abs(c-Z))<.85)) rings++;
    for(const v of vertices) { points.push(v); ys.push(v[1]); }
  }
  if(points.length!==72) throw Error('No white square '+points.length);
  const field=R._terrainField;
  const plane=(gx,gy)=>{
    if (field.blocked[gy*S.width+gx] || S.grid[gy][gx].buildingId!=null || R.getBuildingCutRec(gx,gy)) return .342;
    let top=-Infinity;
    for(let iz=gy*12+2;iz<=gy*12+10;iz++) for(let ix=gx*12+2;ix<=gx*12+10;ix++)
      top=Math.max(top,field.data[iz*field.w+ix]);
    return top+.024;
  };
  const expected=plane(x,y);
  let bottom=Infinity;
  for(let z=y*12;z<=y*12+12;z++) for(let a=x*12;a<=x*12+12;a++)
    bottom=Math.min(bottom,field.data[z*field.w+a]);
  let deviation=0;
  for(const [j,side] of bounds.entries()) {
    const edge=points.filter(v=>Math.abs(v[j<2?0:2]-side)<.00001);
    if(edge.length<3) throw Error('Missing frame edge '+j);
    const start=project(j<2?side:bounds[0],expected,j<2?bounds[2]:side);
    const end=project(j<2?side:bounds[1],expected,j<2?bounds[3]:side);
    const dx=end[0]-start[0],dy=end[1]-start[1];
    for(const v of edge) {
      const p=project(...v);
      deviation=Math.max(deviation,Math.abs(dx*(p[1]-start[1])-dy*(p[0]-start[0]))/Math.hypot(dx,dy));
    }
  }
  const cells=new Map();
  for(let j=0;grid && j<grid.length;j+=66) {
    const gx=Math.floor((grid[j]+grid[j+22])/4),gy=Math.floor((grid[j+2]+grid[j+24])/4);
    const index=gx+gy*S.width;
    if(!S.grid[gy]?.[gx]) throw Error("Out of bounds");
    const tile=cells.get(index) || {area:0,y:plane(gx,gy),err:0,fill:0};
    for(let i=j;i<j+66;i+=11) {
      const tx=grid[i]-2*gx,tz=grid[i+2]-2*gy;
      tile.err=Math.max(tile.err,Math.abs(grid[i+1]-tile.y),.065-tx,.065-tz,tx-1.935,tz-1.935);
    }
    const area=Math.abs((grid[j+22]-grid[j])*(grid[j+24]-grid[j+2]));
    tile.area+=area;
    if(area>2) tile.fill=grid[j+10];
    cells.set(index,tile);
  }
  const invalidTiles=[...cells.values()].filter(c=>c.err>=1e-5 || Math.abs(c.area-(2-2*.065)**2)>1e-4 || c.fill<.13 || c.fill>.16);
  const [l,t,w,h]=rect.bounds;
  const corners=ui._minimapFrustum;
  const mm=ui._mmProj;
  const distance=(a,b)=>Math.hypot(a[0]-b[0],a[1]-b[1]);
  const skew=Math.max(...corners.map((a,i)=>distance(a,[[l,t],[l+w,t],[l+w,t+h],[l,t+h]][i])));
  const angles=corners.map((a,i)=>{
    const b=corners[(i+1)%4],c=corners[(i+3)%4];
    return Math.acos(((b[0]-a[0])*(c[0]-a[0])+(b[1]-a[1])*(c[1]-a[1]))/(distance(a,b)*distance(a,c)))*180/Math.PI;
  });
  const centerError=distance([l+w/2,t+h/2],[mm.offX+R.camera.targetX*mm.cellSize/2,mm.offY+R.camera.targetZ*mm.cellSize/2]);
  const [cx,cy,cw,ch]=rect.clipRect;
  const clipOK=cx>=1 && cy>=1 && cx+cw<=mm.cssW-1 && cy+ch<=mm.cssH-1;
  rings+=Number(R.getSelectionRingDiagnostics().drawn)+Number(L.renderer._markerStatsScratch?.activeTacticalRingCount||0);
  return {uid,type:unit.typeId,x,y,bottom,moving,liveAuto:auto===null && !!L._autoBattle?.active,auto:!!settings.autoBattleActive,squad:R.isSquadCamActive(),offset,
    rings,deviation,vertices:points.length,plane:expected,planeError:Math.max(...ys.map(y=>Math.abs(y-expected))),
    tiles:cells.size,badTiles:invalidTiles.length,angles,clipOK,centerError,skew:skew<1e-8?0:skew,
    viewport:rect.bounds,distance:R.camera.distance,yaw:R.camera.yaw,pitch:R.camera.pitch};
}

async function run(browser,port) {
  const {page,wait,errors}=await openCityScene(browser,port);
  const samples=[];
  const shot=i=>page.screenshot({path:path.join(refs,'fix2_'+shots[i]+'_d3d11.png')});
  const check=async(auto=false)=>{
    const s=await page.evaluate(probe,auto);
    samples.push(s);
    console.log(s.type,s.x,s.y,s.auto,s.squad,s.plane,s.tiles,s.badTiles,s.rings,s.deviation);
    return s;
  };
  const info=await page.evaluate(()=>{
    const gl=R.gl;
    window.pick=(uid,x,y)=>{
      const u=S.units.find(v=>v.uid===uid);
      if(x!=null) Object.assign(u,{x,y});
      L.selectUnitById(uid,{forceCenter:false});
      S.hoverTile=null;
      R._overlaySig='';
    };
    window.pose=(x,z,d,p,yaw=0)=>{
      const c=R.camera;
      c.bypassBoundsClamp=true;
      c.targetX=c.goalX=x;
      c.targetZ=c.goalZ=z;
      c.distance=c.goalDistance=c.userCameraDistance=d;
      c.pitch=c.goalPitch=p;
      c.yaw=c.goalYaw=yaw;
    };
    return {gpu:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      size:[innerWidth,innerHeight],scenario:S.scenarioId,
      units:S.units.filter(u=>u.team==='player').map(({uid,typeId,x,y})=>[uid,typeId,x,y])};
  });
  console.log(info);
  await page.click('#hud6a-squad-strip [data-callsign="ШТ-1"]');
  await page.mouse.move(8,10);
  await wait(450);
  const infantry=await page.evaluate(()=>S.selectedUnitId);
  const apc=info.units.find(u=>u[1]==='apc')[0],tank=info.units.find(u=>u[1]==='tnk')[0];
  await page.evaluate(()=>pose(12,22,21,1.1));
  await wait(350);
  await check();
  await shot(0);
  await check(true);
  for(const uid of [apc,tank]) {
    await page.evaluate(uid=>pick(uid),uid);
    await wait(220);
    await check(); await check(true);
    // Exercise the vehicle renderer with a real march path along the curb.
    const start=await page.evaluate(uid=>{
      const u=S.units.find(v=>v.uid===uid);
      const {x,y}=u;
      R.startUnitMarch3D(u,[{x,y},{x:x+1,y},{x:x+2,y}],u.typeId==='apc'?'wheeled':'tracked',S,{moveCamMode:'off'});
      // A cinematic camera intentionally hides all tactical overlays.
      if (R.isStoryMoveCamActive()) R.skipStoryMoveCam();
      u.x=x+2;
      return x;
    },uid);
    await page.waitForFunction(([uid,start])=>R._unitMarches.get(uid)?.curWx>2*(start+1),[uid,start],{timeout:6000});
    for (const auto of [false,true]) {
      const m=await check(auto);
      assert.equal(m.uid,uid);
      assert.ok(m.x>start && m.moving.some(([id,x,y])=>id===uid && x===m.x && y===m.y));
    }
    await page.waitForFunction(uid=>!R._unitMarches.has(uid),uid,{timeout:6000});
    await page.evaluate(([uid,x])=>pick(uid,x,12),[uid,start]);
  }
  await page.evaluate(uid=>pick(uid,12,11),infantry);
  for(const args of [[24,22,15,1.22,0],[24,22,10,.78,.65],[24,22,20,.92,Math.PI/2]]) {
    await page.evaluate(args=>pose(...args),args);
    await wait(200);
    await check();
  }
  await page.click('#hud6a-cam-mode-btn');
  await page.waitForFunction(()=>R.isSquadCamActive() && R._squadCam?.phase==='active');
  await wait(500);
  const crater=await check();
  assert.ok(crater.squad && crater.x===12 && crater.y===11 && crater.bottom<-.1);
  await shot(1);
  await check(true);
  await page.evaluate(()=>R.adjustSquadCamZoom(.8));
  await wait(350);
  const zoomed=await check();
  assert.ok(zoomed.viewport[2]<crater.viewport[2]);
  await page.evaluate(uid=>pick(uid,7,12),infantry);
  await wait(600);
  const curb=await check();
  assert.ok(curb.squad && curb.x===7 && curb.y===12 && curb.plane<.05 && curb.bottom<.05);
  await check(true);
  await page.click('#hud6a-cam-mode-btn');
  await page.waitForFunction(()=>!R.isSquadCamEngaged());
  await page.evaluate(([inf,apc])=>{
    pick(inf[0],inf[2],inf[3]);
    pick(apc,8,12);
    pose(17,25,10,1.18,-.18);
  },[info.units.find(u=>u[0]===infantry),apc]);
  await wait(300);
  await check();
  await page.click('#hud6a-autobattle-btn');
  await page.waitForFunction(()=>L._autoBattleActive && L._autoBattle?.active);
  await page.mouse.move(10,10);
  await page.evaluate(()=>pose(17,25,10,1.18,-.18));
  await shot(2);
  const live=await check(null);
  assert.ok(live.liveAuto && live.auto && live.uid===apc && live.plane<.05);
  const report={...info,samples,errors,
    unitGroundCircleReticlesCount:samples.reduce((a,s)=>a+s.rings,0),
    maxEdgeDeviationPx:Math.max(...samples.map(s=>s.deviation)),
    minimapTrapezoidSkewPx:Math.max(...samples.map(s=>s.skew)),
    minimapViewportIsRectangle:samples.every(s=>s.angles.every(a=>Math.abs(a-90)<=.5))};
  fs.writeFileSync(path.join(refs,'fix2_bakhmut_clean_squares_and_minimap_rect_d3d11.json'),JSON.stringify(report,null,2)+'\n');
  assert.equal(samples.some(s=>s.squad && s.bottom<-.1),true);
  assert.equal(samples.some(s=>!s.squad && s.bottom<-.1),true);
  assert.match(info.gpu,/GTX 1080 Ti.*Direct3D11/);
  assert.deepEqual(info.size,[1920,1080]);
  assert.equal(info.scenario,'bakhmut');
  assert.equal(report.unitGroundCircleReticlesCount,0);
  assert.ok(report.maxEdgeDeviationPx<=.8);
  assert.ok(report.minimapViewportIsRectangle);
  assert.equal(report.minimapTrapezoidSkewPx,0);
  assert.ok(samples[0].tiles>1 && samples[0].uid===infantry);
  for(const type of ['ass','apc','tnk']) for(const auto of [false,true])
    assert.ok(samples.some(s=>s.type===type && s.auto===auto));
  const overview=samples.filter(s=>!s.squad);
  assert.ok(new Set(overview.map(s=>s.yaw)).size>=3 && new Set(overview.map(s=>s.pitch)).size>=3);
  for (const s of overview) for(const k of [2,3])
    assert.ok(Math.abs(s.viewport[k]/s.distance-overview[0].viewport[k]/overview[0].distance)<1e-5);
  for(const s of samples) {
    if(s.auto) assert.equal(s.tiles,0);
    assert.deepEqual(s.offset,[true,-2.5,-3]);
    assert.ok(s.clipOK && s.centerError<1e-5 && s.planeError<1e-5 && !s.badTiles,JSON.stringify(s));
  }
  assert.deepEqual(errors,[]);
  console.log('PASS',report.maxEdgeDeviationPx);
}

fs.mkdirSync(refs,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl']});
try { await withCityServer(path.resolve('dist'),port=>run(browser,port)); }
finally { await browser.close(); }

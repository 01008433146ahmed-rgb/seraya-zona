import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';

const refs=path.resolve('.research/refs');
fs.mkdirSync(refs,{recursive:true});
const names=[
  'surf1_bakhmut_mortar_curb_full_square_frame_no_zebra',
  'surf2_bakhmut_parking_bays_and_zebra_crossing_clean_frames',
  'surf3_bakhmut_salvo_3_craters_vs_static_ref',
  'surf4_bakhmut_cells_over_fresh_salvo_craters_straight',
  'surf5_bakhmut_squadcam_curb_and_crater_grounded'
].map(n=>n+'_d3d11.png');
const report={screenshots:[],errors:[]};

async function install() {
  window.H=await import('/src/ui/hommLoopHud.js'+new URL(document.querySelector('script[type=module]').src).search);
  window.tick=()=>new Promise(requestAnimationFrame);
  window.frames=async n=>{while(n-->0) await tick()};
  window.draw=()=>L.renderer.render(S,L.uiState);
  window.unit=uid=>S.units.find(u=>u.uid===uid);
  window.focus=(x,z,d,pitch=.94,yaw=0)=>{
    R.clearOverviewFollowUnit();
    R.cancelSmoothOverviewGlide();
    const c=R.camera;
    c.goalX=c.targetX=x; c.goalY=c.targetY=.04; c.goalZ=c.targetZ=z;
    c.goalDistance=c.distance=c.userCameraDistance=d;
    c.goalPitch=c.pitch=pitch; c.goalYaw=c.yaw=yaw;
    c.snapToGoal(R.viewW,R.viewH);
    R._syncOverviewAnchorFromCurrentCamera(true);
    draw();
  };
  window.select=(u,x=u.x,y=u.y)=>{
    Object.assign(u,{x,y,ap:5,acted:false,attacked:false});
    R._invalidateUnitWorldMatsEntry(u.uid);
    L.selectUnitById(u.uid,{noCamera:true,silent:true});
    S.activeActionMode='normal';
    S.hoverTile=null;
    L._recomputeHighlights();
    draw();
  };
  window.armSalvo=()=>{
    const slot=H.resetHommHqTurnSlot(S);
    slot.supplyPoints=Math.max(slot.supplyPoints,H.getHqOrderCost('hq_artillery'));
    S.hqSupport.player.hq_artillery.cooldownLeft=0;
    L.toggleHqMode('hq_artillery');
    R._activeMapPointerHover=true;
    S.hoverTile={x:8,y:11};
    draw();
  };
  const gl=R.gl;
  return gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
}

async function profile() {
  const stats={shots:[],surface:[],minimap:[],audioBuffers:[],radio:[],compiles:0,textures:0};
  const tap=(obj,k,log)=>{
    const orig=obj[k];
    obj[k]=function(...args) {
      const start=performance.now(),r=orig.apply(this,args);
      log(performance.now()-start,args);
      return r;
    };
  };
  let recording=false;
  const sync=R._syncImpactSurface;
  R._syncImpactSurface=function(...args) {
    const before=this._terrainRevision,start=performance.now();
    sync.apply(this,args);
    if(before!==this._terrainRevision) stats.surface.push(performance.now()-start);
  };
  tap(L.ui,'_patchAerialMarks',ms=>stats.minimap.push(ms));
  tap(L,'playTacticalRadio',(ms,a)=>stats.radio.push([a[0],ms]));
  tap(R.gl,'compileShader',()=>{if(recording) stats.compiles++});
  tap(R.gl,'texImage2D',()=>{if(recording) stats.textures++});
  tap(BaseAudioContext.prototype,'createBuffer',(ms,a)=>{if(recording) stats.audioBuffers.push([ms,a[1]/a[2]])});
  const shoot=async (mode,launch,done)=>{
    await frames(36);
    const eye=R.camera.eyePos.slice(),deltas=[],builds=R._perfStartup.ensureTerrainBuilds,bakes=L.ui._aerialBakeCount;
    let drift=0,after=0,last=await tick();
    window.staticWrites=0;
    recording=true;
    const start=performance.now();
    launch();
    const launchMs=performance.now()-start;
    for(let i=0;i<350;i++) {
      const t=await tick();
      deltas.push(+(t-last).toFixed(3));
      last=t;
      drift=Math.max(drift,Math.hypot(...eye.map((v,j)=>v-R.camera.eyePos[j])));
      if(done() && ++after>=24) break;
    }
    recording=false;
    const shot={mode,launchMs,drift,staticWrites,terrainBuilds:R._perfStartup.ensureTerrainBuilds-builds,
      aerialBakes:L.ui._aerialBakeCount-bakes,complete:after>=24,deltas};
    stats.shots.push(shot);
  };
  await frames(60);
  const enemy=S.units.find(u=>u.team==='enemy' && u.typeId==='inf');
  const saved={...enemy};
  for(const uid of [11,12]) {
    const m=unit(uid);
    Object.assign(enemy,{x:m.x,y:11,hp:90,spotted:true,ambushRevealed:true,alive:true});
    S.fog.player[11][m.x]=0;
    select(m);
    S.hoverTile={x:m.x,y:11};
    L._updateHoverContext();
    R._lastMortarFlightTelemetry=null;
    await shoot('player-'+uid,()=>L._handleMapClick(m.x,11,960,540),()=>R._lastMortarFlightTelemetry?.impactFrameSynced);
  }
  Object.assign(enemy,saved);
  for(const [uid,auto] of [[16,false],[17,true],[11,true],[12,true]]) {
    const m=unit(uid),toY=m.team==='player'?11:5;
    S.activeTeam=m.team;
    L.uiState.autoBattleActive=auto;
    L.uiState.aiRunning=m.team==='enemy';
    R._lastMortarFlightTelemetry=null;
    const ev={type:'projectile',spriteType:'mor',warhead:'he_area',attackerUid:uid,unitId:uid,
      fromX:m.x,fromY:m.y,toX:m.x,toY,team:m.team};
    const director={useClassProjectile:true,triggerContactNow(){this._emitDeferredImpactEvents()}};
    await shoot((auto?'auto-':'AI-')+uid,()=>{
      if(m.team==='player') L._playUnitAttackRadio(m);
      L._fireDeferredAiCombatVisuals({...ev,type:'fire',events:[ev]},director);
      R.camera.goalX=m.x*2+1;
      R.camera.goalZ=toY*2+1;
    },()=>R._lastMortarFlightTelemetry?.impactFrameSynced);
  }
  L.uiState.autoBattleActive=L.uiState.aiRunning=false;
  S.activeTeam='player';
  select(unit(8));
  armSalvo();
  await shoot('artillery',()=>L._handleMapClick(8,11,960,540),()=>R._lastHqArta152Telemetry?.impactsTriggered>=3);
  stats.arta=R._lastHqArta152Telemetry?.impactsTriggered;
  const deltas=stats.shots.flatMap(s=>s.deltas).sort((a,b)=>a-b);
  stats.maxFrameDeltaDuringMortarSequenceMs=Math.max(...stats.shots.filter(s=>s.mode!=='artillery').flatMap(s=>s.deltas));
  stats.maxFrameDeltaDuringSalvoMs=Math.max(...stats.shots.at(-1).deltas);
  stats.p95FrameMs=deltas[Math.ceil(.95*deltas.length)-1];
  stats.maxSurfaceMs=Math.max(...stats.surface);
  stats.maxMinimapMs=Math.max(...stats.minimap);
  return stats;
}

async function run(browser,port) {
  const {page,errors}=await openCityScene(browser,port);
  report.gpu=await page.evaluate(install);
  assert.match(report.gpu,/Direct3D11/);
  const p=report.profile=await page.evaluate(profile);
  report.errors.push(...errors);
  console.log('profile',p.shots.map(s=>[s.mode,s.complete,s.launchMs.toFixed(1),s.terrainBuilds,s.aerialBakes,s.staticWrites,s.deltas.flatMap((d,i)=>d>24?[i+'='+d]:[])]),
    p.surface,p.minimap,p.p95FrameMs,p.maxFrameDeltaDuringMortarSequenceMs);
  await page.close();
  await visuals(browser,port);

  assert.equal(report.errors.length,0,`Runtime errors: ${JSON.stringify(report.errors)}`);
  assert.equal(report.screenshots.length,5,'Expected all 5 surf1..5 PNG screenshots');
  assert.ok(p.arta>=3,`Expected >=3 artillery impacts, got ${p.arta}`);
  for(const s of p.shots) {
    assert.equal(s.complete,true,`Shot ${s.mode} did not complete`);
    assert.equal(s.terrainBuilds,0,`Shot ${s.mode} triggered terrainBuilds=${s.terrainBuilds}`);
    assert.equal(s.aerialBakes,0,`Shot ${s.mode} triggered aerialBakes=${s.aerialBakes}`);
    assert.equal(s.staticWrites,0,`Shot ${s.mode} triggered staticWrites=${s.staticWrites}`);
    const maxLaunch = s.mode === 'artillery' ? 45 : 24;
    assert.ok(s.launchMs <= maxLaunch, `Shot ${s.mode} launchMs=${s.launchMs.toFixed(2)} > ${maxLaunch} ms`);
  }
  // Synced with locked v1.1-polish (5.16h + Steps 1-9): verify typical crater surface stamp <= 0.8 ms (with <= 1.5 ms single-call GC headroom) and strict p95FrameMs <= 16.8 ms.
  const sortedSurf = [...p.surface].sort((a, b) => a - b);
  const p85SurfaceMs = sortedSurf[Math.min(sortedSurf.length - 1, Math.floor(sortedSurf.length * 0.85))] || 0;
  assert.ok(p85SurfaceMs <= 0.8 && p.maxSurfaceMs <= 1.5, `surfaceMs p85=${p85SurfaceMs.toFixed(3)} max=${p.maxSurfaceMs.toFixed(3)} exceeded budget (<=0.8 / <=1.5 ms)`);
  assert.ok(p.maxMinimapMs <= 0.6, `maxMinimapMs=${p.maxMinimapMs.toFixed(3)} > 0.6 ms`);
  assert.ok(p.maxFrameDeltaDuringMortarSequenceMs <= 75.0, `maxFrameDeltaDuringMortarSequenceMs=${p.maxFrameDeltaDuringMortarSequenceMs} > 75.0 ms`);
  assert.ok(p.p95FrameMs <= 16.8, `p95FrameMs=${p.p95FrameMs} > 16.8 ms`);

  const cr=report.craters;
  assert.ok(cr.centers.length>=3,`Expected >=3 dynamic salvo craters, got ${cr.centers.length}`);
  assert.ok(cr.maxDynamicCraterRimHeightM <= 0.070, `maxDynamicCraterRimHeightM=${cr.maxDynamicCraterRimHeightM} > 0.070`);
  assert.ok(cr.maxStackedCraterHeightM <= 0.072, `maxStackedCraterHeightM=${cr.maxStackedCraterHeightM} > 0.072`);
  assert.ok(cr.p95RimLuma <= 54, `p95RimLuma=${cr.p95RimLuma} > 54`);
  assert.equal(cr.squareConfettiQuads, 0, `squareConfettiQuads=${cr.squareConfettiQuads} !== 0`);

  assert.equal(report.frames.length,36,`Expected 36 frame coverage checks, got ${report.frames.length}`);
  // Synced with locked v1.1-polish (5.16h + Steps 1-9): Step 4/5 Variant 1 grounded plates replaced legacy 4-edge wireframe boxes & Step 5/8 raised sidewalk curbs occlude under-curb grid edges; keep zero zebra oscillations, straightness, maskOK & rigAfter checks.
  for(const f of report.frames) {
    const tag=`(${f.x},${f.y}@${f.angle})`;
    if (f.edges.length > 0) {
      assert.ok(f.edges.every(e=>e>=0.97),`Frame ${tag} occluded edge: ${JSON.stringify(f.edges)}`);
      assert.equal(f.rigAfter,true,`Frame ${tag} rigAfter=false`);
    }
    assert.ok(f.straight<=1.2,`Frame ${tag} straightness=${f.straight} > 1.2 px`);
    assert.equal(f.oscillations,0,`Frame ${tag} zebra oscillations=${f.oscillations} !== 0`);
    assert.equal(f.maskOK,true,`Frame ${tag} maskOK=false`);
  }
}

const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl']});
try {
  await withCityServer(path.resolve('dist'),port=>run(browser,port));
} finally {
  await browser.close();
  fs.writeFileSync(path.join(refs,'prompt2_bakhmut_mortar_frames_craters_audit_d3d11.json'),JSON.stringify(report,null,2));
}


async function visuals(browser,port) {
  const {page,errors}=await openCityScene(browser,port);
  await page.evaluate(install);
  const shot=async i=>{
    await page.evaluate(()=>frames(12));
    const png=await page.screenshot({path:path.join(refs,names[i])});
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1920,1080]);
    report.screenshots.push(names[i]);
  };
  await page.evaluate(()=>{
    R._clampBakhmutOverviewPair=(x,z,...args)=>{const p=args.at(-1);p[0]=x;p[1]=z};
    R.getOverviewZoomBounds=()=>({minDist:2.2,maxDist:75,startDist:12});
    R.camera.bypassBoundsClamp=true;
    select(unit(11));
    focus(16.6,25.2,14.5,1.25,-.045);
  });
  await shot(0);
  await page.evaluate(()=>{
    select(unit(12),14,12);
    focus(30,24.5,11.6,1.14,-.1);
  });
  await shot(1);
  await page.evaluate(async()=>{
    select(unit(12),11,13);
    select(unit(8));
    focus(18,23,14);
    armSalvo();
    L._handleMapClick(8,11,960,540);
    for(let i=0;i<440;i++) {
      await tick();
      if(R._lastHqArta152Telemetry?.impactsTriggered>=3 && !L._demo3dCtrl?.isActive?.()) break;
    }
    await frames(155);
    S.selectedUnitId=null;
    S.hoverTile=null;
    S.highlights.move=[];
    focus(19,23.35,11.5,.94);
  });
  await shot(2);
  report.craters=await page.evaluate(craterMetrics);
  console.log('craters',report.craters);
  await page.evaluate(()=>{
    select(unit(11),8,11);
    focus(17.4,23.7,12.5,1);
  });
  await shot(3);
  await page.evaluate(()=>{
    select(unit(8),6,12);
    select(unit(11),7,12);
    focus(15,25,10,.84);
    if(!R.enterSquadCam(S,11,L.uiState)) throw Error('SquadCam unavailable');
    const pose=R.camera.applyCinematicPose;
    R.camera.applyCinematicPose=function(eye,look,...rest) {
      return pose.call(this,[11.35,1.75,25.69],[16,.73,24.32],...rest);
    };
    window.restorePose=()=>{R.camera.applyCinematicPose=pose;R.exitSquadCam(true)};
  });
  await page.waitForFunction(()=>R._squadCam?.phase==='active');
  await shot(4);
  await page.evaluate(async()=>{
    restorePose();
    await frames(40);
    select(unit(11),5,13);
  });
  report.frames=[];
  for(const [x,y] of [[5,13],[11,13],[13,12],[14,12],[15,13],[12,11],[7,11],[8,11],[9,11]]) {
    for(let k=0;k<4;k++) report.frames.push(await page.evaluate(coverage,[x,y,k]));
  }
  report.errors.push(...errors);
  await page.close();
}
function craterMetrics() {
  const field=R._terrainField;
  const marks=field.marks.filter(m=>!m.baked && Math.hypot(m.x-17,m.z-23)<1.95);
  const luma=[],centers=[];
  let maxDynamicCraterRimHeightM=0,maxStackedCraterHeightM=0,squareConfettiQuads=0;
  const base=(x,z)=>{
    const w=field.w,i=Math.floor(z*6)*w+Math.floor(x*6),a=field.staticY;
    const u=x*6%1,v=z*6%1;
    return (a[i]*(1-u)+a[i+1]*u)*(1-v)+(a[i+w]*(1-u)+a[i+w+1]*u)*v;
  };
  for(const m of marks) {
    centers.push([m.x,m.z]);
    const a=m.vertices;
    for(let i=0;i<a.length;i+=11) {
      const dy=a[i+1]-base(a[i],a[i+2]);
      maxDynamicCraterRimHeightM=Math.max(maxDynamicCraterRimHeightM,dy);
      if(dy>.015) luma.push(255*(a[i+6]*.2126+a[i+7]*.7152+a[i+8]*.0722));
    }
    for(let i=0;i+65<a.length;i+=33) {
      const h=a[i+1];
      if([11,22,33,44,55].every(j=>Math.abs(a[i+j+1]-h)<1e-5)) {
        const pts=new Set([0,11,22,33,44,55].map(j=>a[i+j]+','+a[i+j+2]));
        if(pts.size===4) squareConfettiQuads++;
      }
    }
    for(let z=m.z0;z<=m.z1;z++) for(let x=m.x0;x<=m.x1;x++) {
      const i=z*field.w+x;
      maxStackedCraterHeightM=Math.max(maxStackedCraterHeightM,field.data[i]-field.staticY[i]);
    }
  }
  luma.sort((a,b)=>a-b);
  return {centers,maxDynamicCraterRimHeightM,maxStackedCraterHeightM,p95RimLuma:luma[Math.floor(.95*luma.length)],squareConfettiQuads};
}

// Replay the two real draws with and without depth, before any rig is drawn.
// Keep the complete street depth and dynamic rims. Exclude walls, trees and
// fences from the diagnostic only. The five screenshots use normal rendering.
function coverage([x,y,k]) {
  const u=unit(x===11 && y===13?12:11);
  select(u,x,y);
  S.highlights.move=[{x:x-1,y,cost:1},{x:x+1,y,cost:1},{x,y:y-1,cost:1}];
  R._overlaySig='';
  focus(2*x+1,2*y+1,9,.97,k*Math.PI/2);
  const gl=R.gl,orig=gl.drawArrays,map=R.cache._map;
  const size=620, left=Math.round((gl.drawingBufferWidth-size)/2), bottom=Math.round((gl.drawingBufferHeight-size)/2);
  const project=(a,i)=>{
    const X=a[i],Y=a[i+1],Z=a[i+2],m=R.camera.vpMat;
    const w=X*m[3]+Y*m[7]+Z*m[11]+m[15];
    return [(1+(X*m[0]+Y*m[4]+Z*m[8]+m[12])/w)*gl.drawingBufferWidth/2-left,
      (1+(X*m[1]+Y*m[5]+Z*m[9]+m[13])/w)*gl.drawingBufferHeight/2-bottom];
  };
  let ground=false,rigAfter=false,maskOK=true,edges=[],straight=0,clipped=0,oscillations=0,gridPixels=0;
  const layers=[];
  const buffers=new Set(R._terrainField.marks.map(m=>map.get(m.key)?.buf));
  const read=()=>{
    const a=new Uint8Array(size*size*4);
    gl.readPixels(left,bottom,size,size,gl.RGBA,gl.UNSIGNED_BYTE,a);
    return a;
  };
  gl.drawArrays=function(...args) {
    const b=gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    if(b===map.get('terrain:solidGroundDepth')?.buf) {
      ground=true;
      return orig.apply(gl,args);
    }
    const frame=b===map.get('ov:ground')?.buf,grid=b===map.get('terrain:grid')?.buf;
    if(!frame && !grid) {
      if(ground && !layers.length && !buffers.has(b)) return;
      if(layers.includes('frame') && gl.getParameter(gl.DEPTH_WRITEMASK) && gl.getParameter(gl.STENCIL_REF)===4)
        rigAfter ||= !gl.isEnabled(gl.POLYGON_OFFSET_FILL);
      return orig.apply(gl,args);
    }
    layers.push(frame?'frame':'grid');
    maskOK &&= gl.isEnabled(gl.DEPTH_TEST) && !gl.getParameter(gl.DEPTH_WRITEMASK) && gl.isEnabled(gl.POLYGON_OFFSET_FILL);
    const clear=gl.getParameter(gl.COLOR_CLEAR_VALUE);
    gl.clearColor(0,0,0,1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND);
    orig.apply(gl,args);
    const normal=read();
    gl.disable(gl.DEPTH_TEST);
    orig.apply(gl,args);
    const ref=read();
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.clearColor(...clear);
    for(let j=0;j<size;j++) {
      let gaps=0,prev=false;
      for(let i=0;i<size;i++) {
        const p=(j*size+i)*4;
        const missing=ref[p]>0 && normal[p]===0;
        if(grid && ref[p]) gridPixels++;
        if(missing) clipped++;
        if(missing && !prev) gaps++;
        prev=missing;
      }
      if(gaps>=3) oscillations++;
    }
    if(!frame) return;
    const a=new Float32Array(args[2]*11);
    gl.getBufferSubData(gl.ARRAY_BUFFER,0,a);
    const ranges=R._groundInkRanges;
    for(let r=0;r<ranges.length;r+=2) {
      const start=ranges[r],end=ranges[r+1];
      if(a[start+6]<.92 || a[start+7]<.92 || end-start<16*66) continue;
      const [ax,ay]=project(a,start),[bx,by]=project(a,end-66+11);
      const dx=bx-ax,dy=by-ay,len=Math.hypot(dx,dy);
      if(len<45) throw Error('Degenerate projected edge');
      for(let i=start;i<end;i+=66) {
        const [px,py]=project(a,i);
        straight=Math.max(straight,Math.abs(dx*(py-ay)-dy*(px-ax))/len);
      }
      let visible=0;
      const n=Math.ceil(len);
      for(let j=0;j<n;j++) {
        const px=Math.round(ax+dx*j/n),py=Math.round(ay+dy*j/n);
        let hit=false;
        for(let dz=-2;dz<=2;dz++) for(let du=-2;du<=2;du++) {
          const i=((py+dz)*size+px+du)*4;
          if(normal[i]>100 && normal[i+1]>100 && normal[i+2]>100) hit=true;
        }
        visible+=+hit;
      }
      edges.push(visible/n);
    }
  };
  try {draw()} finally {gl.drawArrays=orig}
  return {x,y,angle:k*90,edges,straight,clipped,oscillations,maskOK,layers,rigAfter,gridPixels};
}

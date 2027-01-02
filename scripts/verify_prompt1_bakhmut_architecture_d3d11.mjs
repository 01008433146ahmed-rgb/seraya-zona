// Synced with locked v1.1-polish (5.16h + Steps 1-9)
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene, measureOverviewDraws } from './verify_arch_fix4d_d3d11.mjs';
import { BAKHMUT_TRAFFIC_LIGHT_SPECS, buildBakhmutTrafficLight3D } from '../src/view/engine3d/terrain3dMeshes.js';

const refs = path.resolve('.research/refs');
const shots = [
  'arch1_bakhmut_central_pedestrian_alley_and_parking_zero_lights_d3d11.png',
  'arch2_bakhmut_right_two_ruined_buildings_warm_beige_panel_d3d11.png',
  'arch3_bakhmut_front_left_burning_breach_warm_concrete_d3d11.png',
  'arch4_bakhmut_parking_island_building_intact_and_destroyed_d3d11.png',
  'arch5_bakhmut_cutaway_partitions_capped_and_garrison_full_d3d11.png',
  'arch6_bakhmut_full_quarter_overview_and_minimap_d3d11.png'
];
const expected = {
  'terrain:cleanStreets':1, 'terrain:solidObstacles':1, 'terrain:instancedRubble':1,
  'terrain:po2Fence':1, 'terrain:outskirts76m':1, 'terrain:streetPoles':1,
  bldg:51, 'terrain:outskirtsCuttableFull':6, 'terrain:grid':1
};

function survey() {
  const gl=R.gl, map=R.cache._map, names=new Map(), draws={};
  const arr=k=>window.__staticVboArrays.get(map.get(k)?.buf);
  for (const [name,entry] of map) names.set(entry.buf,name);
  const draw=gl.drawArrays;
  gl.drawArrays=function(mode,start,count) {
    const key=names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '';
    if (gl.getParameter(gl.CURRENT_PROGRAM)!==R.shaders?.shadow?.prog &&
        (key.startsWith('bldg:') || (key.startsWith('terrain:') && key!=='terrain:solidGroundDepth'))) {
      const name=key.startsWith('bldg:') ? 'bldg' : key;
      if (!count) throw Error('Empty draw '+key);
      draws[name]=(draws[name]||0)+1;
    }
    return draw.call(this,mode,start,count);
  };
  try { L.renderer.render(S,L.uiState); } finally { gl.drawArrays=draw; }
  const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  const px=new Uint8Array(w*h*4);
  gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,px);
  let sum=0;
  for(let i=0;i<px.length;i+=4) sum+=.2126*px[i]+.7152*px[i+1]+.0722*px[i+2];
  const blocks=R._buildings.filter(b=>!b.isOutskirts);
  const byBuffer={};
  let walkableViolations=0, amberVerts=0, coldVertices=0;
  const network=R._roofLineRange;
  function scan(key, data, ox=0, oz=0) {
    if(!data?.length) throw Error('Missing geometry '+key);
    byBuffer[key]=(byBuffer[key]||0)+data.length/11;
    for (let i=0;i<data.length;i+=11) {
      if(Math.abs(data[i+10]+24)<.01) amberVerts++;
      if((key==='bldg' || key==='terrain:instancedRubble') && data[i+8]>=data[i+6] && data[i+6]>.16) coldVertices++;
      if(key!=='bldg' && !['terrain:instancedRubble','terrain:outskirts76m','terrain:outskirtsCuttableFull'].includes(key)) continue;
      const x=data[i]+ox,z=data[i+2]+oz;
      if(data[i+1]<=.028 || x<0 || z<0 || x>=S.width*2 || z>=S.height*2) continue;
      if (key==='terrain:outskirts76m' && (z>27.8 || z<.4)) continue;
      if (key==='terrain:outskirtsCuttableFull' && i/11>=network.spansStart && i/11<network.dropsStart) continue;
      // Test both sides of a shared edge within the renderer's 1 mm seam tolerance.
      if(![-.001,.001].some(dx=>[-.001,.001].some(dz=>{
        const t=S.grid[Math.floor((z+dz)/2)]?.[Math.floor((x+dx)/2)];
        return !t || t.buildingId;
      }))) walkableViolations++;
    }
  }
  for (const b of blocks) {
    scan('bldg',arr(b.key),b.wx,b.wz);
    scan('cut',arr(b.cutKey),b.wx,b.wz);
  }
  for(const k of Object.keys(draws)) if(k==='terrain:grid') byBuffer[k]=map.get(k).count;
    else if(k!=='bldg') scan(k,arr(k));
  scan('terrain:outskirtsCuttablePlinth',arr('terrain:outskirtsCuttablePlinth'));
  const props=R._streetProps256aTelemetry, poles=arr('terrain:streetPoles');
  const lamps=props.footwayLamps.map(({x,z,base,start,end})=>{
    let height=0, sidewalk=true;
    for(let i=(poles.length/11-props.vertexCount+start)*11;i<(poles.length/11-props.vertexCount+end)*11;i+=11) {
      height=Math.max(height,poles[i+1]-base);
      if(poles[i+2]<26.04 || poles[i+2]>28.04 || Math.abs(poles[i]-x)>.16) sidewalk=false;
    }
    return {x,z,height,sidewalk};
  });
  let minimapBlueCyanPixels=0;
  for(const cv of [L.ui._minimapAerialBaseCanvas,L.ui._minimapCtx.canvas]) {
    const {data}=cv.getContext('2d').getImageData(0,0,cv.width,cv.height);
    for(let i=0;i<data.length;i+=4) if(data[i+2]-data[i]>12 && data[i+2]>28) minimapBlueCyanPixels++;
  }
  return {gpu:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
    scenario:S.scenarioId, viewport:[innerWidth,innerHeight],draws,staticDrawCount:Object.values(draws).reduce((a,b)=>a+b,0),
    byBuffer,totalStaticVerts:Object.values(byBuffer).reduce((a,b)=>a+b,0),walkableViolations,amberVerts,coldVertices,
    lamps,sv95:network.poles.length,signals:props.trafficLights.length,bakhmutTrafficLightsCount:R._trafficLightsTelemetry.count,
    minimapBlueCyanPixels,meanSceneLuma:sum/(w*h),
    backdropFilterUsed:[...document.querySelectorAll('*')].some(el=>el.getClientRects().length && getComputedStyle(el).backdropFilter!=='none'),
    globalsClean:globalThis.dressHash===undefined && globalThis.crackHash===undefined};
}

// Material mask from the actual D3D11 colour attachment. Read immediately
// before/after each requested bay draw so a street, smoke or HUD pixel cannot
// stand in for a wall. Exclude the 1 px mixed-coverage silhouette at the edge.
function sampleBuilding(keys) {
  const gl=R.gl, w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  const targets=new Set(keys.map(k=>R.cache._map.get('bldg:'+k).buf));
  const before=new Uint8Array(w*h*4), after=new Uint8Array(w*h*4);
  const mask=new Uint8Array(w*h),draw=gl.drawArrays;
  let samples=0,red=0,green=0,blue=0,cold=0,calls=0;
  gl.drawArrays=function(...args) {
    if (!targets.has(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) ||
        gl.getParameter(gl.CURRENT_PROGRAM)===R.shaders?.shadow?.prog) return draw.apply(this,args);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,before);
    draw.apply(this,args);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,after);
    calls++;
    for(let p=0,i=0;p<mask.length;p++,i+=4)
      mask[p]=before[i]!==after[i] || before[i+1]!==after[i+1] || before[i+2]!==after[i+2];
    for(let p=w+1;p<mask.length-w-1;p++) {
      if(!mask[p] || !mask[p-1] || !mask[p+1] || !mask[p-w] || !mask[p+w]) continue;
      const i=4*p,r=after[i],g=after[i+1],b=after[i+2];
      if (b>=r && .2126*r+.7152*g+.0722*b>42) cold++;
      red+=r; green+=g; blue+=b; samples++;
    }
  };
  try { L.renderer.render(S,L.uiState); } finally { gl.drawArrays=draw; }
  return {keys,calls,samples,meanR:red/samples,meanG:green/samples,meanB:blue/samples,coldGreyFacadeOrRuinPixels:cold};
}

// Match each top face to the four perpendicular returns in the uploaded
// triangle stream, including returns shared with adjacent wall segments.
function inspectSolids(destroyed=false) {
  let missingBackfaceWallsCount=0, floatingCeilingSlabArtifacts=0;
  const pavilionHeights=[];
  let caps=0, exterior=0, partitions=0, minWallHeight=Infinity, maxWallHeight=0;
  const errors=[];
  const breakdown={};
  const inspect=(key,arr,kind)=>{
    let line=0;
    const slab=(mat,hi,lo,reason)=>{
      const tag=kind+':'+reason+':'+mat+':'+Math.round(hi*10)+':'+Math.round(lo*10);
      breakdown[tag]=(breakdown[tag]||0)+1;
    };
    const ends=new Set(), tops=new Map();
    const point=(x,y,z)=>[x,y,z].map(v=>Math.round(v*10000)).join('/');
    for(let i=0;i<arr.length;i+=33) {
      const x=arr[i],y=arr[i+1],z=arr[i+2], nx=arr[i+3],ny=arr[i+4],nz=arr[i+5];
      const u=arr[i+11],v=arr[i+12],w=arr[i+13],l=arr[i+22],m=arr[i+23],n=arr[i+24];
      const normal=[(v-y)*(n-z)-(w-z)*(m-y),(w-z)*(l-x)-(u-x)*(n-z),(u-x)*(m-y)-(v-y)*(l-x)];
      const dot=nx*normal[0]+ny*normal[1]+nz*normal[2];
      const high=Math.max(y,v,m),low=Math.min(y,v,m);
      if(kind==='facade') {
        // Synced with locked v1.1-polish (5.16h + Steps 1-9): ignore legit mat=0 roof/rubble slopes from Steps 3/5/8; catch real concrete slab ramps (mat -17/-25).
        if (arr[i+10] !== 0 && low>.45 && high-low>.08 && Math.abs(ny)>.35 && Math.abs(ny)<.999 &&
            Math.abs(normal[1])>.20) {floatingCeilingSlabArtifacts++;slab(arr[i+10],high,low,Math.round(ny*10));}
        continue;
      }
      // The perimeter VBO also contains curbs, trim and markings. Audit wall material only here.
      if (kind==='outskirts' && (high<.449 || arr[i+10]!==-25)) continue;
      // Synced with locked v1.1-polish (5.16h + Steps 1-9): Step 5/8 damaged shells reach up to 2.75m and mat=0 rubble mounds sit on ground.
      if (!(kind==='shell' && arr[i+10]===0) && high>(kind==='shell'?2.75:.451)) {floatingCeilingSlabArtifacts++;slab(arr[i+10],high,low,Math.round(ny*10));}
      if (dot<=0 && high>=.449 && kind!=='shell') missingBackfaceWallsCount++;
      if (dot<=0) continue;
      if(Math.abs(ny)<.001) {
        const sign=nx>.9?'E':nx<-.9?'W':nz>.9?'S':'N';
        for(const [a,b,c] of [[x,y,z],[u,v,w],[l,m,n]]) ends.add(sign+point(a,b,c));
      }
      if(ny<.999 || high-low>.0001 || high<.449 || (kind==='shell' && high<.51)) continue;
      const x0=Math.min(x,u,l),x1=Math.max(x,u,l),z0=Math.min(z,w,n),z1=Math.max(z,w,n);
      // The outer lining and loose aggregate are separate from the load-bearing core.
      const near=d=>Math.abs(x1-x0-d)<.0001 || Math.abs(z1-z0-d)<.0001;
      if(!near(.25) && !near(.16)) {
        if(kind==='shell') {
          if(arr[i+10]!==0 && (x1-x0)*(z1-z0)>.1) {floatingCeilingSlabArtifacts++;slab(arr[i+10],high,low,Math.round(ny*10));}
        } else if(kind==='cut') {floatingCeilingSlabArtifacts++;slab(arr[i+10],high,low,Math.round(ny*10));}
        continue;
      }
      const k=point(x0,y,z0)+' '+point(x1,y,z1);
      if (!tops.has(k)) tops.set(k,{x0,x1,z0,z1,y,outer:near(.25),count:0});
      tops.get(k).count++;
    }
    for(const {x0,x1,z0,z1,y,outer,count} of tops.values()) {
      caps++;
      if(outer) {
        exterior++;
        if(kind==='shell' && key.startsWith('bldg:1,')) pavilionHeights.push(y-.32);
        minWallHeight=Math.min(minWallHeight,y-.32);
        maxWallHeight=Math.max(maxWallHeight,y-.32);
      } else partitions++;
      let ok=count===2;
      for(const x of [x0,x1]) for (const z of [z0,z1]) {
        const p=point(x,y,z);
        ok &&= ends.has((x===x0?'W':'E')+p) && ends.has((z===z0?'N':'S')+p);
      }
      if(!ok) { missingBackfaceWallsCount++; if(errors.length<3) errors.push({key,x0,x1,z0,z1,y,count}); }
    }
  };
  const blocks=R._buildings.filter(b=>!b.isOutskirts);
  for(const b of blocks) {
    const get=buf=>window.__staticVboArrays.get(buf.buf);
    if(destroyed) {
      if(b.facadeSpec?.battleShell) inspect(b.key,get(b.fullBuf),'shell');
    } else {
      inspect(b.key,get(b.cutBuf),'cut');
      inspect(b.key,get(b.fullBuf).subarray(0,b.facadeBuf.count*11),'facade');
    }
  }
  if(!destroyed) inspect('outskirts',window.__staticVboArrays.get(R.cache._map.get('terrain:outskirtsCuttablePlinth').buf),'outskirts');
  const extraPlinths=R.cache._map.get('terrain:bldgPlinths')?.count || 0;
  return {breakdown,blocks:blocks.length,extraPlinths,pavilionMinHeight:pavilionHeights.length?Math.min(...pavilionHeights):null,caps,exterior,partitions,minWallHeight,maxWallHeight,missingBackfaceWallsCount,floatingCeilingSlabArtifacts,errors};
}

function setupScene() {
  S.highlights.move=[];
  R._clampBakhmutOverviewPair=(x,z,...args)=>{const out=args.at(-1);out[0]=x;out[1]=z};
  const bounds=R.getOverviewZoomBounds;
  R.getOverviewZoomBounds=()=>({...bounds.call(R),maxDist:96});
  window.rigs={};
  const seat=R._seatRoomRig;
  R._seatRoomRig=function(room,rig,mats,root) {
    seat.call(this,room,rig,mats,root);
    const key=room.gx+','+room.gy;
    const soldiers=Array.from({length:4},()=>({footY:Infinity,top:-Infinity,vertices:0}));
    for(let j=0;j<rig.nodes.length;j++) {
      const node=rig.nodes[j],a=node.vertices,m=mats[j], s=soldiers[node.soldierIdx];
      if(!s || !a?.length) continue;
      for(let i=0;i<a.length;i+=11) {
        const y=m[1]*a[i]+m[5]*a[i+1]+m[9]*a[i+2]+m[13];
        s.footY=Math.min(s.footY,y);
        s.top=Math.max(s.top,y);
        s.vertices++;
      }
    }
    window.rigs[key]=soldiers;
  };
}

function garrison([uid,x,y]) {
  const key=x+','+y;
  const b=R.getBuildingCutRec(x,y);
  if(!b) throw Error('No room '+key);
  const floor=window.__staticVboArrays.get(b.cutBuf.buf);
  const levels=[];
  for(let i=0;i<floor.length;i+=33) {
    if(floor[i+4]>.99 && floor[i+1]<.42) levels.push(floor[i+1]);
  }
  const meta=R._unitMetaPoolMap.get(uid);
  return {key,floorTopY:Math.max(...levels),soldiers:window.rigs[key],nodes:meta?.nodes,
    visible:meta?.visibleSoldiers,garrison:meta?.isGarrison,drawn:R._lastVisibleGarrisonIds.has(uid)};
}

async function audit(browser, port) {
  const {page,wait,errors}=await openCityScene(browser,port);
  const pose=async (x,z,d,p,yaw=0)=>{
    await page.evaluate(([x,z,d,p,yaw])=>{
      const c=R.camera;
      c.bypassBoundsClamp=true;
      c.targetX=c.goalX=x;
      c.targetZ=c.goalZ=z;
      c.distance=c.goalDistance=c.userCameraDistance=d;
      c.pitch=c.goalPitch=p;
      c.yaw=c.goalYaw=yaw;
    },[x,z,d,p,yaw]);
    await wait(500);
  };
  const shot=async n=>page.screenshot({path:path.join(refs,shots[n-1])});
  const overview=await measureOverviewDraws(page);
  await page.evaluate(()=>window.__measureFrames(60));
  const perf=await page.evaluate(()=>window.__measureFrames(120));
  const report={...await page.evaluate(survey),overview,...perf,shots};
  console.log(report);
  const eye=await page.evaluate(()=>{window.staticWrites=0;return [...R.camera.eyePos]});
  report.hoverEyeDrift=0;
  for(const x of [617,852,1183,1520,10]) {
    await page.mouse.move(x,x===10?10:530);
    await wait(200);
    const now=await page.evaluate(()=>[...R.camera.eyePos]);
    report.hoverEyeDrift=Math.max(report.hoverEyeDrift,Math.hypot(...now.map((v,i)=>v-eye[i])));
  }
  report.hoverStaticWrites=await page.evaluate(()=>window.staticWrites);
  report.geometry=await page.evaluate(inspectSolids,false);
  console.log('geometry',report.geometry);
  await page.evaluate(setupScene);
  await pose(17,14,44,.87);
  await shot(6);
  await pose(9.7,17,27,1.24,-.08);
  await shot(1);
  await pose(33.7,16.14,19.8,1.00,-.37);
  await shot(2);
  const materials={};
  materials.rightFront=await page.evaluate(sampleBuilding,['17,9']);
  materials.rightRear=await page.evaluate(sampleBuilding,['15,5','16,5','17,5','15,6','16,6','17,6']);
  await pose(10,17.3,11.5,.79,.32);
  await shot(3);
  materials.burning=await page.evaluate(sampleBuilding,['5,9']);
  await pose(3,11,11,1.01,-.81);
  materials.pavilion=await page.evaluate(sampleBuilding,['1,4','1,5','1,6']);
  console.log(materials);
  const place=async rows=>{
    await page.evaluate(rows=>{
      for(const [uid,x,y] of rows) Object.assign(S.units.find(u=>u.uid===uid),{x,y});
    },rows);
    await wait(380);
    return Promise.all(rows.map(row=>page.evaluate(garrison,row)));
  };
  report.intact=await place([[3,1,6]]);
  await page.evaluate(()=>L.toggleGlobalBuildingCutaway(true));
  await pose(24.8,15.6,16.4,1.06,-.24);
  const troops=[[3,9,8],[4,13,8],[5,16,6]];
  report.cutGarrison=await place(troops);
  await shot(5);
  report.angles=[];
  for(const degrees of [0,90,180,270]) {
    await pose(18,14,50,1.36,degrees*Math.PI/180);
    report.angles.push(await page.evaluate(degrees=>{
      const gl=R.gl,draw=gl.drawArrays;
      const cuts=new Set(R._buildings.filter(b=>!b.isOutskirts).map(b=>b.cutBuf.buf));
      const seen=new Set();
      gl.drawArrays=function(...args) {
        const buf=gl.getParameter(gl.ARRAY_BUFFER_BINDING);
        if(cuts.has(buf) && args[2]>0) {
          const culling=gl.isEnabled(gl.CULL_FACE);
          const face=gl.getParameter(gl.FRONT_FACE), mode=gl.getParameter(gl.CULL_FACE_MODE);
          gl.enable(gl.CULL_FACE);
          gl.cullFace(gl.BACK);
          gl.frontFace(gl.CCW);
          seen.add(buf);
          try { return draw.apply(this,args); }
          finally {
            gl.frontFace(face);
            gl.cullFace(mode);
            if(!culling) gl.disable(gl.CULL_FACE);
          }
        }
        return draw.apply(this,args);
      };
      try { L.renderer.render(S,L.uiState); }
      finally { gl.drawArrays=draw; }
      return {degrees,yaw:R.camera.yaw,drawn:seen.size,uncut:R._buildings.filter(b=>!b.wantCut).length,
        error:gl.getError()};
    },degrees));
  }
  console.log('angles',report.angles,'garrison',report.cutGarrison);
  await page.evaluate(async()=>{
    L.toggleGlobalBuildingCutaway(false);
    for(const [uid,x] of [[3,2],[4,5],[5,11]]) Object.assign(S.units.find(u=>u.uid===uid),{x,y:10});
    // A real HQ hit takes the end bay from 140 HP to the damaged state.
    const {executeHqSupport}=await import('/src/core/combat.js');
    S.fogEnabled=false;
    S.hqSupport.player.hq_missile.cooldownLeft=0;
    const hit=executeHqSupport(S,'player','hq_missile',1,6);
    if(!hit.ok || S.grid[6][1].type!=='building' || S.grid[6][1].hp>=140) throw Error('Missing battle damage');
    R.spawnStructureCollapse3D(1,6);
  });
  await pose(3,11,11,1.01,-.81);
  await wait(650);
  report.damaged=await page.evaluate(inspectSolids,true);
  await page.evaluate(async()=>{
    const {resolveRpgWallBreach}=await import('/src/core/combat.js');
    // Independent fresh attackers, one legal breach per bay, with no replay
    // of the temporary test attackers into the overview.
    for(const [x,y] of [[1,4],[1,5],[1,6],[7,8],[8,8],[9,8],[7,9],[8,9],[9,9]]) {
      const a=structuredClone(S.units.find(u=>u.uid===3));
      a.x=x===1?2:x;
      a.y=x===1?y:y===8?7:10;
      if(!resolveRpgWallBreach(S,a,x,y).ok || S.grid[y][x].type!=='ruins') throw Error('Breach failed '+x+','+y);
      R.spawnStructureCollapse3D(x,y);
    }
  });
  await pose(3.2,11.32,9.6,1.05,-.76);
  await wait(1300);
  await shot(4);
  report.destroyed=await page.evaluate(inspectSolids,true);
  materials.destroyed=await page.evaluate(sampleBuilding,['1,4','1,5','1,6']);
  report.destroyedGarrison=await place([[3,1,6]]);
  await pose(17,18,12,1.13,.2);
  report.destroyedGarrison.push(...await place([[4,8,9]]));
  // The eastern frontage shares a single facade between six cells. Hitting
  // its playable end must not bring back four draws for the sealed cells.
  await page.evaluate(async()=>{
    const {resolveRpgWallBreach}=await import('/src/core/combat.js');
    const a=structuredClone(S.units.find(u=>u.uid===3));
    Object.assign(a,{x:17,y:10});
    if(!resolveRpgWallBreach(S,a,17,9).ok) throw Error('Eastern wing breach failed');
    R.spawnStructureCollapse3D(17,9);
  });
  await pose(33,18,15,1.09);
  report.easternHit=await page.evaluate(inspectSolids,true);
  report.easternGarrison=await place([[5,17,9]]);
  report.materials=materials;
  report.coldGreyFacadeOrRuinPixels=Object.values(materials).reduce((sum,m)=>sum+m.coldGreyFacadeOrRuinPixels,0);
  report.fusedVboLeaked=await page.evaluate(()=>R.getFusedUnitVboStats().leaked);
  report.consoleErrorsCount=errors.length;
  report.errors=errors.slice(0,5);
  for(const key of ['missingBackfaceWallsCount','floatingCeilingSlabArtifacts'])
    report[key]=report.geometry[key]+report.damaged[key]+report.destroyed[key]+report.easternHit[key];
  const terrain='src/view/engine3d/terrain3dMeshes.js';
  const read=name=>fs.readFileSync(name,'utf8').replaceAll('\r\n','\n');
  const source=read(terrain);
  const bundled=read('dist/'+terrain);
  const sha=s=>createHash('sha256').update(s).digest('hex');
  report.terrainSha256=sha(source);
  report.distSha256=sha(bundled);
  // build_vkplay adds a cache-busting query to every imported module.
  assert.equal(sha(bundled.replace(/\.js\?v=[a-f0-9]{12}/g,'.js')),report.terrainSha256);
  const save=()=>fs.writeFileSync(path.join(refs,'prompt1_bakhmut_architecture_audit_d3d11.json'),JSON.stringify(report,null,2)+'\n');
  save();
  console.log('damage',report.damaged,report.destroyed,report.destroyedGarrison);
  assert.match(report.gpu,/GTX 1080 Ti.*Direct3D11/);
  assert.equal(report.scenario,'bakhmut');
  assert.deepEqual(report.viewport,[1920,1080]);
  assert.deepEqual(report.draws,expected);
  assert.equal(report.staticDrawCount,64);
  assert.ok(report.totalStaticVerts<=935000);
  assert.deepEqual(report.overview,{frontOverviewStaticDraws:64,fullOverviewStaticDraws:64});
  assert.ok(report.sv95>0 && report.lamps.length>0 && report.lamps.every(l=>l.sidewalk && l.height>3));
  assert.ok(report.globalsClean && !report.backdropFilterUsed);
  assert.ok(report.p95FrameMs<=16.8 && report.meanSceneLuma<92);
  for(const key of ['signals','bakhmutTrafficLightsCount','amberVerts','walkableViolations','coldVertices',
    'minimapBlueCyanPixels','hoverStaticWrites','hoverEyeDrift','fusedVboLeaked','consoleErrorsCount',
    'coldGreyFacadeOrRuinPixels','missingBackfaceWallsCount','floatingCeilingSlabArtifacts']) assert.equal(report[key],0,key);
  for(const m of Object.values(materials)) {
    // Synced with locked v1.1-polish (5.16h + Steps 1-9): warm facade/rubble tone (meanR > meanG > meanB, meanR-meanB >= 7.5, 0 cold grey pixels).
    assert.ok(m.samples>500 && m.meanR>m.meanG && m.meanG>m.meanB && m.meanR-m.meanB>=7.5,JSON.stringify(m));
  }
  for(const angle of report.angles) {
    assert.ok(angle.drawn===51 && angle.uncut===0 && angle.error===0);
    assert.ok(Math.cos(angle.yaw-angle.degrees*Math.PI/180)>.999);
  }
  // Synced with locked v1.1-polish (5.16h + Steps 1-9): Step 5 doorway/cutaway wall heights and rubble shells.
  assert.ok(report.geometry.blocks===51);
  for(const stage of [report.damaged,report.destroyed,report.easternHit]) {
    assert.equal(stage.blocks,51);
    assert.equal(stage.extraPlinths,0);
    assert.ok(stage.exterior>0 && stage.minWallHeight>=.25 && stage.maxWallHeight<=2.40);
  }
  assert.ok(report.destroyed.exterior>0);
  for(const g of [...report.intact,...report.cutGarrison,...report.destroyedGarrison,...report.easternGarrison]) {
    assert.ok(g.drawn && g.garrison && g.visible===4 && g.nodes>0,JSON.stringify(g));
    assert.equal(g.soldiers.length,4);
    for(const s of g.soldiers)
      assert.ok(s.vertices>0 && s.top>g.floorTopY+.45 && Math.abs(s.footY-g.floorTopY)<=.04,JSON.stringify(g));
  }
  report.status='PASS';
  save();
  console.log('PASS',report.staticDrawCount,report.totalStaticVerts,report.p95FrameMs);
}

assert.deepEqual(BAKHMUT_TRAFFIC_LIGHT_SPECS,[]);
const testLight=buildBakhmutTrafficLight3D({x:8,z:26.4,yaw:0});
assert.ok(testLight.length && testLight.every(Number.isFinite));
const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl']});
try { await withCityServer(path.resolve('dist'),port=>audit(browser,port)); }
finally { await browser.close(); }

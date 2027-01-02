import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { SCENARIO_MAP } from '../src/core/config.js';
import { withBattle } from './core_battle_d3d11.mjs';

const shots = [
  'bakhmut_tnk1_cells_around_crater_unclipped',
  'bakhmut_pk2_on_crater_straight_frame_and_boots',
  'bakhmut_mn2_dossier_docked_and_aerial_minimap',
  'steppe_craters_grid_and_trench_forest_minimap',
  'urban_or_industrial_map_cutaway_and_minimap',
  'highway_or_mixed_map_squadcam_grounded_frame'
].map((name,i) => 'cratgrid'+(i+1)+'_'+name+'_d3d11.png');

export async function install() {
  const ver = new URL(document.querySelector('script[type=module]').src).search;
  window.L = window.__gzLoop;
  window.S = L.state;
  window.R = L.renderer.renderer3d;
  window.vis = (await import('/src/view/visibility.js'+ver)).visibleToPlayer;
  window.H = await import('/src/ui/hommLoopHud.js'+ver);
  window.draw = () => L.renderer.render(S,L.uiState);
  window.frames = async n => {
    const samples = [];
    let last = await new Promise(requestAnimationFrame);
    while (samples.length<n) {
      const t = await new Promise(requestAnimationFrame);
      samples.push(t-last);
      last=t;
    }
    return +samples.sort((a,b)=>a-b)[Math.ceil(.95*n)-1].toFixed(3);
  };
  window.select = u => {
    S.selectedUnitId=u.uid;
    S.activeActionMode='normal';
    S.hoverTile=null;
    L._recomputeHighlights();
    L.ui.invalidateHud6aCache();
    L.ui.updateHud(S,L.uiState);
    draw();
  };
  window.focusCell = (x,y,dist=13,yaw=0,pitch=.84) => {
    R.clearOverviewFollowUnit();
    R.cancelSmoothOverviewGlide();
    const c=R.camera;
    c.goalX=c.targetX=2*x+1;
    c.goalY=c.targetY=.04;
    c.goalZ=c.targetZ=2*y+1;
    c.goalDistance=c.distance=c.userCameraDistance=dist;
    c.goalPitch=c.pitch=pitch;
    c.goalYaw=c.yaw=yaw;
    c.snapToGoal(R.viewW,R.viewH);
    R._syncOverviewAnchorFromCurrentCamera?.(true);
    draw();
  };
  window.project = (x,y,z) => {
    const m=R.camera.vpMat;
    const w=x*m[3]+y*m[7]+z*m[11]+m[15];
    return [(1+(x*m[0]+y*m[4]+z*m[8]+m[12])/w)*R.gl.drawingBufferWidth/2,
      (1+(x*m[1]+y*m[5]+z*m[9]+m[13])/w)*R.gl.drawingBufferHeight/2];
  };
  window.snapshot = () => {
    const ui=L.ui, gl=R.gl;
    draw();
    ui.syncHud6aMinimap(S,L.uiState,R);
    const a=ui._minimapAerialBaseCanvas, b=document.querySelector('#hud6a-minimap-cv');
    const lum=[];
    let blue=0;
    for (const c of [a,b]) {
      const px=c.getContext('2d').getImageData(0,0,c.width,c.height).data;
      for (let i=0;i<px.length;i+=4) {
        if (px[i+2]-px[i]>12 && px[i+2]>28) blue++;
        if (c===a) lum.push(.2126*px[i]+.7152*px[i+1]+.0722*px[i+2]);
      }
    }
    lum.sort((a,b)=>a-b);
    const dots=S.units.filter(u=>u.alive && u.embarkedInId==null && (u.team==='player'||vis(S,u)));
    const p=ui._mmProj;
    const margin=Math.min(...dots.map(u=>{
      const x=p.offX+(u.x+.5)*p.cellSize,y=p.offY+(u.y+.5)*p.cellSize;
      return Math.min(x,y,p.cssW-x,p.cssH-y)-4;
    }));
    const enemies=dots.filter(u=>u.team!=='player');
    const hidden=S.units.filter(u=>u.team==='enemy' && u.alive && !vis(S,u));
    const f=ui._minimapFrustum;
    const width=(i,j)=>Math.hypot(f[i][0]-f[j][0],f[i][1]-f[j][1]);
    const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    const rgba=new Uint8Array(4*w*h);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
    let cold=0,warm=0;
    const anchors=R._fireAnchors.filter(a=>a.intensity>0);
    for (const wreck of S.wrecks||[]) anchors.push({x:wreck.x*2+1,y:.65,z:wreck.y*2+1});
    for (const a of anchors) {
      const [x,y]=project(a.x,a.y,a.z).map(Math.round);
      for (let j=Math.max(0,y-12);j<Math.min(y+34,h);j++) {
        for (let k=Math.max(0,x-15);k<Math.min(x+15,w);k++) {
          const i=(j*w+k)*4,r=rgba[i],g=rgba[i+1],b=rgba[i+2];
          if (Math.max(r,g,b)<165 || Math.max(r,g,b)-Math.min(r,g,b)<75) continue;
          if (r>=g && g>=b) warm++; else cold++;
        }
      }
    }
    return {turn:S.turn,over:S.over,scenario:S.scenarioId,triangles:R._perfStartup.surfaceTriangles,surfaceMs:+R._perfStartup.surfaceMs.toFixed(3),
      margin,upperWidthPx:width(0,1),lowerWidthPx:width(2,3),
      angleError:Math.max(...f.map(([x,y],i)=>{
        const [a,b]=f[(i+1)%4], [c,d]=f[(i+3)%4];
        return Math.abs((a-x)*(c-x)+(b-y)*(d-y))/(width(i,(i+1)%4)*width(i,(i+3)%4));
      })),
      aerialReliefContrast:+(lum[Math.floor(lum.length*.99)]-lum[Math.floor(lum.length*.01)]).toFixed(1),
      minimapBlueCyanPixels:blue,unspottedMinimapEnemyDotsCount:ui._minimapEnemyIds.filter(id=>!enemies.some(u=>u.uid===id)).length,
      unspottedRenderedEnemies3DCount:hidden.filter(u=>R._lastRenderedUnitMeta.get(u.uid)?.nodes>0).length,
      hidden:hidden.length,fireColdPixels:cold,fireWarmPixels:warm,fusedVboLeaked:R.getFusedUnitVboStats().leaked,
      error:gl.getError(),buildError:R._lastOvErrTs||0};
  };
}

function dossier(uid) {
  const u=S.units.find(u=>u.uid===uid);
  select(u);
  L.ui._rosterHoveredUid=uid;
  L.ui.syncHud6aUnitHoverCard(S,L.uiState,R);
  const rect=id=>document.getElementById(id).getBoundingClientRect();
  const check=id=>{
    const a=rect(id);
    const overlap=b=>Math.max(0,Math.min(b.right,a.right)-Math.max(b.left,a.left))*
      Math.max(0,Math.min(b.bottom,a.bottom)-Math.max(b.top,a.top));
    return {uid,id,x:a.x,y:a.y,w:a.width,h:a.height,console:overlap(rect('hud6a-br')),belt:overlap(rect('hud6a-bc'))};
  };
  const hover=check('hud6a-unit-hover-card');
  L.ui.toggleSquadDossier(uid);
  const detail=check('hud6a-dossier');
  L.ui.closeSquadDossier();
  L.ui.syncHud6aUnitHoverCard(S,L.uiState,R);
  return {hover,detail,svg:document.querySelectorAll('#hud6a-cam-dock button svg').length};
}

async function hoverAudit() {
  const gl=R.gl, eye=Array.from(R.camera.eyePos);
  const stat=new Set([...R.cache._map].filter(([k])=>/^(bldg|terrain|prop):/.test(k) && k!=='terrain:grid').map(([,v])=>v.buf));
  let writes=0,drift=0;
  const saved={};
  for (const k of ['bufferData','bufferSubData']) {
    saved[k]=gl[k];
    gl[k]=function(...args) {
      if (stat.has(gl.getParameter(gl.ARRAY_BUFFER_BINDING))) writes++;
      return saved[k].apply(this,args);
    };
  }
  try {
    for (let i=0;i<16;i++) {
      R._activeMapPointerHover=true;
      S.hoverTile={x:3+i%10,y:10+i%3};
      draw();
      await new Promise(requestAnimationFrame);
      drift=Math.max(drift,Math.hypot(...R.camera.eyePos.map((v,j)=>v-eye[j])));
    }
  } finally {Object.assign(gl,saved);S.hoverTile=null;}
  const keys=['cleanStreets','bldgPlinths','instancedRubble','outskirts76m','outskirtsCuttableFull','outskirtsCuttablePlinth',
    'solidObstacles','streetPoles','po2Fence'].map(k=>'terrain:'+k).concat('prop:streetWires','prop:streetProps256a');
  const totalStaticVerts=R._buildings.filter(b=>!b.isOutskirts).reduce((s,b)=>s+(b.fullBuf?.count||0),0)+
    keys.reduce((s,k)=>s+(R.cache._map.get(k)?.count||0),0);
  return {hoverStaticWrites:writes,hoverEyeDrift:drift,totalStaticVerts};
}

// Render the real draw calls against their untouched depth/stencil attachment.
// Read coverage twice, first normally, then without depth, in a window on the
// open road. The diagnostic frame is discarded before taking any screenshots.
export function geometry([uid,x,y,yaw]) {
  const gl=R.gl, drawArrays=gl.drawArrays;
  const W=gl.drawingBufferWidth,H=gl.drawingBufferHeight;
  const unit=S.units.find(u=>u.uid===uid);
  unit.x=x; unit.y=y;
  R._invalidateUnitWorldMatsEntry(uid);
  select(unit);
  S.highlights.move=[{x:x-1,y,cost:1},{x:x+1,y,cost:1}];
  focusCell(x,y,10,yaw,.94);
  const sequence=[];
  let firstClip=null,clipped=0,black=0,measured=0,worst=0,edges=0,modeOK=true;
  const read=(left,bottom,w,h)=>{
    const a=new Uint8Array(w*h*4);
    gl.readPixels(left,bottom,w,h,gl.RGBA,gl.UNSIGNED_BYTE,a);
    return a;
  };
  const lineError=points=>{
    const [a,b]=points[0], [c,d]=points.at(-1);
    if (Math.hypot(a-c,b-d)<40) throw Error('Short projected edge');
    for (const [px,py] of points) {
      worst=Math.max(worst,Math.abs((c-a)*(py-b)-(d-b)*(px-a))/Math.hypot(c-a,d-b));
    }
    edges++;
  };
  // Isolate ground depth from legitimate occlusion by the facades north of
  // the road. The normal screenshots and camera tests keep all scenery.
  let grid,frame,groundComplete=false;
  gl.drawArrays=function(...args) {
    const buf=gl.getParameter(gl.ARRAY_BUFFER_BINDING);
    const isGrid=R.cache._map.get('terrain:grid')?.buf===buf;
    const isFrame=R.cache._map.get('ov:ground')?.buf===buf;
    if (buf===R.cache._map.get('terrain:solidGroundDepth')?.buf) {
      groundComplete=true;
      return drawArrays.apply(gl,args);
    }
    if (groundComplete && !sequence.length && !isGrid && !isFrame &&
        buf!==R.cache._map.get('prim:crater_rim')?.buf &&
        !R._terrainField.marks.some(m=>R.cache._map.get(m.key)?.buf===buf)) return;
    if (!isGrid && !isFrame) {
      if (sequence.length && sequence.at(-1)!=='rig' && gl.getParameter(gl.STENCIL_REF)===4 &&
        gl.getParameter(gl.DEPTH_WRITEMASK)) sequence.push('rig');
      return drawArrays.apply(gl,args);
    }
    sequence.push(isGrid?'grid':'frame');
    modeOK &&= gl.isEnabled(gl.DEPTH_TEST) && !gl.getParameter(gl.DEPTH_WRITEMASK);
    const data=new Float32Array(args[2]*11);
    gl.getBufferSubData(gl.ARRAY_BUFFER,0,data);
    if (isFrame) frame=data; else grid=data;
    const half=Math.min(450,Math.floor(H/2)),left=Math.round(W/2)-half,bottom=Math.round(H/2)-half;
    // Exclude other allied cells outside the test strip from this depth probe.
    if (isFrame) {
      const start=data.findIndex((v,i)=>i%66===0 && Math.abs(data[i+10]-.175)<1e-5 &&
        Math.abs(v-2*x-.065)<1e-5 && Math.abs(data[i+2]-2*y-.065)<1e-5);
      if(start<0) throw Error('Missing active cell fill');
      args=[gl.TRIANGLES,start/11,78];
    }
    const clear=gl.getParameter(gl.COLOR_CLEAR_VALUE);
    gl.clearColor(0,0,0,1);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.disable(gl.BLEND);
    drawArrays.apply(gl,args);
    const normal=read(left,bottom,2*half,2*half);
    gl.disable(gl.DEPTH_TEST);
    drawArrays.apply(gl,args);
    const reference=read(left,bottom,2*half,2*half);
    gl.enable(gl.DEPTH_TEST);
    gl.enable(gl.BLEND);
    gl.clearColor(...clear);
    for (let i=0;i<normal.length;i+=4) {
      if (reference[i]>0) {
        measured++;
        if (!normal[i]) {
          firstClip ??= [isFrame?'frame':'grid',left+i/4%(2*half),bottom+Math.floor(i/(8*half))];
          clipped++;
        }
      }
    }
  };
  try { draw(); } finally { gl.drawArrays=drawArrays; }
  if (!frame || !grid) throw Error('Missing cell geometry '+sequence);
  // Each new tile consists of a fill and four strips. Check actual VBO positions,
  // independent of tessellation. Neighbouring shelves can differ in elevation.
  let planeError=0;
  function checkSquare(data,gx,white,origin=false) {
    const vertices=[];
    let area=0;
    for(let j=0;j<data.length;j+=66){
      if(origin && Math.abs(data[j+10]-.175)>1e-5)continue;
      if(white && (data[j+6]<.9 || data[j+7]<.9 || data[j+8]<.9))continue;
      const quad=[];
      for(let k=j;k<j+66;k+=11)quad.push([data[k],data[k+1],data[k+2]]);
      const mid=a=>quad.reduce((s,v)=>s+v[a],0)/6;
      if(Math.floor(mid(0)/2)!==gx || Math.floor(mid(2)/2)!==y)continue;
      vertices.push(...quad);
      area+=Math.abs((quad[2][0]-quad[0][0])*(quad[2][2]-quad[0][2]));
      if(white && Math.abs(data[j+10]-.96)>1e-5)throw Error('Faded frame');
    }
    if(white ? vertices.length!==72 : Math.abs(area-(2-2*.065)**2)>1e-4)throw Error('Incomplete cell '+[gx,y,white,vertices.length,area]);
    // Step 4 grounds outdoor plates on the central boot contact plane.
    // A crater rim elsewhere in the tile no longer raises the entire plate.
    const floor=R.sampleWalkableBootFloorY(S,2*gx+1,2*y+1,gx,y);
    const expected=floor+(S.grid[y][gx].buildingId!=null || R.getBuildingCutRec(gx,y) ? .022 : .016);
    for(const v of vertices) planeError=Math.max(planeError,Math.abs(v[1]-vertices[0][1]),Math.abs(v[1]-expected));
    if(planeError>=1e-5)throw Error('Non-planar overlay '+planeError);
    for(const axis of [0,2])for(const side of [.065,1.935]){
      const start=2*(axis===0?gx:y)+side, other=2-axis;
      const edge=vertices.filter(p=>Math.abs(p[axis]-start)<1e-5).sort((a,b)=>a[other]-b[other]);
      if(edge.length<3 || Math.abs(edge.at(-1)[other]-edge[0][other]-1.87)>1e-5)throw Error('Short edge');
      lineError(edge.map(v=>project(...v)));
    }
    return vertices;
  }
  const tiles=[checkSquare(grid,x-1,false),checkSquare(frame,x,false,true),checkSquare(grid,x+1,false)];
  const gaps=[];
  const white=checkSquare(frame,x,true);
  if(Math.abs(tiles[1][0][1]-white[0][1])>1e-5)throw Error('Frame height mismatch');
  for(let i=1;i<3;i++){
    const right=Math.max(...tiles[i-1].map(p=>p[0])),left=Math.min(...tiles[i].map(p=>p[0]));
    gaps.push(left-right);
    if(Math.abs(left-right-.13)>1e-5)black++;
  }
  const soldiers=R._lastRenderedUnitMeta.get(uid)?.visibleSoldiers||0;
  const occluded=!modeOK || sequence.join('/')!=='grid/frame/rig' || (unit.typeId==='inf' && soldiers===0);
  draw();
  return {uid,x,y,yaw,edges,planeError,gaps,measured,sequence,soldiers,maxCellEdgeStraightnessDeviationPx:worst,
    craterBermClippedCellPixels:clipped,firstClip,openJoins:black,unitBootsOccludedByOverlay:occluded};
}

async function checkBattlefield(page,shot,report) {
  report.hover=await page.evaluate(hoverAudit);
  await page.evaluate(()=>{
    window.savePositions=S.units.map(u=>[u.x,u.y]);
    window.clampCamera=R._clampBakhmutOverviewPair;
    window.zoom=R.getOverviewZoomBounds;
    R._clampBakhmutOverviewPair=(x,z,...args)=>{const p=args.at(-1);p[0]=x;p[1]=z;};
    R.getOverviewZoomBounds=()=>({minDist:2.2,maxDist:75,startDist:12});
    R.camera.bypassBoundsClamp=true;
    window.place=(uid,x,y)=>{const u=S.units.find(u=>u.uid===uid);u.x=x;u.y=y;select(u);};
    place(8,13,12);
    focusCell(13,11.45,13,-.12,.87);
  });
  await shot(1);
  await page.evaluate(()=>{
    place(8,6,12);
    place(7,12,11);
    focusCell(12,11,7.7,.18,.79);
  });
  await shot(2);
  report.geometry=[];
  for (const [uid,x,y] of [[7,12,11],[8,3,11]]) {
    for (let k=0;k<4;k++) report.geometry.push(await page.evaluate(geometry,[uid,x,y,k*Math.PI/2]));
  }
  await page.evaluate(()=>{
    S.units.forEach((u,i)=>{[u.x,u.y]=savePositions[i];});
    select(S.units.find(u=>u.uid===12));
    focusCell(9,10.6,17,.09,.94);
  });
  report.hud=[];
  for (const [width,height] of [[1920,1080],[1280,720]]) {
    await page.setViewportSize({width,height});
    await page.evaluate(()=>frames(10));
    for (const uid of [4,12]) {
      const cards=await page.evaluate(dossier,uid);
      const state=await page.evaluate(()=>snapshot());
      report.hud.push({width,height,...cards,...state});
      if (width===1920 && uid===12) await shot(3);
    }
  }
  await page.setViewportSize({width:1920,height:1080});
  report.impact=await page.evaluate(async()=>{
    L.ui.clearRosterHoverCard?.();
    select(S.units.find(u=>u.uid===8));
    focusCell(8,11,14);
    const field=R._terrainField, sig=L.ui._minimapBgSig, rev=R._terrainRevision;
    const y0=field.data.slice();
    const slot=H.resetHommHqTurnSlot(S);
    slot.supplyPoints=Math.max(slot.supplyPoints,H.getHqOrderCost('hq_artillery'));
    S.hqSupport.player.hq_artillery.cooldownLeft=0;
    L.toggleHqMode('hq_artillery');
    R._activeMapPointerHover=true;
    S.hoverTile={x:8,y:11};
    draw();
    const gl=R.gl, buf=R.cache._map.get('ov:ground');
    const verts=new Float32Array(buf.count*11);
    gl.bindBuffer(gl.ARRAY_BUFFER,buf.buf);
    gl.getBufferSubData(gl.ARRAY_BUFFER,0,verts);
    let splash=0,clipped=0;
    for (let i=0;i<verts.length;i+=11) {
      if (verts[i+6]<.9 || verts[i+7]>.75 || verts[i+8]>.36) continue;
      splash++;
      if (verts[i+1]<R._sampleGroundY(verts[i],verts[i+2])+.0219) clipped++;
    }
    L._handleMapClick(8,11,960,540);
    let pip=false;
    for(let i=0;i<420;i++) {
      await new Promise(requestAnimationFrame);
      pip ||= !!L._demo3dCtrl?.isActive?.();
      if (R._lastHqArta152Telemetry?.impactsTriggered>=3 && !L._demo3dCtrl?.isActive?.()) break;
    }
    await frames(58);
    L.ui.syncHud6aMinimap(S,L.uiState,R);
    return {pip,impacts:R._lastHqArta152Telemetry?.impactsTriggered,marks:R._terrainField.marks.length,
      revision:R._terrainRevision-rev,miniChanged:sig!==L.ui._minimapBgSig,
      changed:y0.filter((v,i)=>v!==R._terrainField.data[i]).length,splash,clippedSplashOverlayVertsCount:clipped};
  });
  for(let k=0;k<4;k++) report.geometry.push(await page.evaluate(geometry,[8,8,11,k*Math.PI/2]));
  await page.evaluate(()=>{
    S.units.forEach((u,i)=>{[u.x,u.y]=savePositions[i];});
    R._clampBakhmutOverviewPair=clampCamera;
    R.getOverviewZoomBounds=zoom;
    R.camera.bypassBoundsClamp=false;
    L.renderer.alignCamera3DToFront(S,true);
  });
}

if (import.meta.main) await withBattle('dist',async(first,refs,budget)=>{
  const browser=first.context().browser();
  const url=first.url();
  const report={...budget,shots,errors:[],maps:[]};
  const out=path.join(refs,'astra_craters_grid_and_all_maps_audit_d3d11.json');
  const save=()=>fs.writeFileSync(out,JSON.stringify(report,null,2)+'\n');
  let page=first;
  const watch=p=>{
    p.on('pageerror',e=>report.errors.push(String(e)));
    p.on('console',m=>{
      if (m.type()==='error'||/GL_INVALID|Overlay rebuild recovered/.test(m.text())) report.errors.push(m.text().slice(0,250));
    });
  };
  watch(page);
  const shot=async n=>{
    await page.evaluate(()=>frames(6));
    await page.screenshot({path:path.join(refs,shots[n-1])});
  };
  const maps=['bakhmut',...Object.keys(SCENARIO_MAP).filter(id=>id!=='bakhmut')];
  try {
    for (const [i,id] of maps.entries()) {
      if (i && i%3===0) {
        await page.close();
        page=await browser.newPage({viewport:{width:1920,height:1080}});
        watch(page);
        await page.goto(url,{waitUntil:'domcontentloaded'});
        await page.waitForFunction(()=>window.__gzLoop?.ui);
      }
      if (i) {
        await page.evaluate(id=>{
          const loop=window.__gzLoop;
          loop.stopAutoBattleWithCleanReturn?.();
          if (loop.isSquadCamActive()) loop.exitSquadCam(true,{silent:true});
          loop.startMatch({scenarioId:id,directBattle:true,skipFlyover:true,skipOpsBrief:true,skipSeamless:true,
            useFieldBenchDefaults:id==='free_battle',rngSeed:id==='trench_defense'?1:23366,autoTurns:0,maxTurns:20});
        },id);
      }
      await page.waitForFunction(id=>__gzLoop.state?.scenarioId===id && __gzLoop.inGame,id);
      await page.evaluate(install);
      await page.evaluate(async()=>{
        document.querySelector('#battle-guide-modal:not(.hidden) #bguide-battle-btn')?.click();
        L.toggleGlobalBuildingCutaway(false);
        L.renderer.alignCamera3DToFront(S,true);
        await frames(35);
      });
      await page.waitForFunction(()=>!L.uiState.turnBannerVisible);
      const map={id,start:await page.evaluate(()=>snapshot())};
      if (i%3===0) map.surfaceWarmupMs=await page.evaluate(()=>R._perfStartup.surfaceWarmupMs);
      report.maps.push(map);
      if (id==='bakhmut') {
        await checkBattlefield(page,shot,report);
        console.log('geometry',JSON.stringify(report.geometry[0]),'impact',JSON.stringify(report.impact));
      }
      await page.evaluate(()=>{
        const foot=S.units.find(u=>u.alive && u.team==='player' && ['ass','inf','eng'].includes(u.typeId))||
          S.units.find(u=>u.team==='player' && u.alive && u.ap>0);
        if (!foot) throw Error('No mobile unit on '+S.scenarioId);
        select(foot);
        L.renderer.alignCamera3DToFront(S,true);
        L.ui.clearRosterHoverCard?.();
      });
      if (id==='free_battle') {
        await page.evaluate(()=>{
          const u=S.units.find(u=>u.uid===S.selectedUnitId);
          const sites=[];
          S.grid.forEach((row,y)=>row.forEach((tile,x)=>{
            if (!['crater','trench'].includes(tile.type) || S.units.some(v=>v.alive && v.x===x && v.y===y)) return;
            const score=Math.hypot(x-S.width*.5,y-S.height*.62)+(tile.type==='crater'?0:8);
            sites.push({x,y,score});
          }));
          sites.sort((a,b)=>a.score-b.score);
          if (sites.length) {
            u.x=sites[0].x; u.y=sites[0].y;
            R._invalidateUnitWorldMatsEntry(u.uid);
            select(u);
          }
          // Include a fresh impact next to the map's shallow earth crater.
          const spot=[1,-1].map(dx=>u.x+dx).find(x=>S.grid[u.y][x]?.type==='grass');
          if (spot==null) throw Error('Missing open ground beside the steppe crater');
          const x=spot*2+1, z=u.y*2+1;
          R.vfx.addGroundScorch(x,R._sampleGroundY(x,z),z,1.65,{crater:true,heavy:true});
          focusCell((u.x+spot)*.5,u.y-.32,11,-.13,.83);
        });
        await shot(4);
      }
      await page.evaluate(()=>{
        window.panCalls=[];
        const f=L.ui.handlers.onCenterTile;
        L.ui.handlers.onCenterTile=(x,y)=>{panCalls.push([x,y]);return f(x,y);};
      });
      const cv=page.locator('#hud6a-minimap-cv');
      const box=await cv.boundingBox();
      await page.mouse.click(box.x+box.width*.5,box.y+box.height*.4);
      await page.mouse.move(10,10);
      await page.evaluate(()=>frames(12));
      const yaw=()=>page.evaluate(()=>R.camera.yaw);
      const a=await yaw();
      await page.click('#hud6a-dock-rot-left',{timeout:4000});
      await page.evaluate(()=>frames(26));
      const b=await yaw();
      await page.click('#hud6a-dock-rot-right',{timeout:4000});
      await page.evaluate(()=>frames(26));
      map.rotation=[a,b,await yaw()];
      map.pan=await page.evaluate(()=>panCalls.at(-1));
      map.cut=await page.evaluate(async()=>{
        L.toggleGlobalBuildingCutaway(true);
        await frames(30);
        const buildings=R._buildings.filter(b=>!b.isOutskirts);
        const res={active:R._lastGlobalCutawayActive,buildings:buildings.length,cut:buildings.filter(b=>b.wantCut).length};
        L.toggleGlobalBuildingCutaway(false);
        return res;
      });
      await page.click('#hud6a-cam-mode-btn',{timeout:4000});
      await page.waitForFunction(()=>L.isSquadCamActive() && R._squadCam?.phase==='active',null,{timeout:7000});
      await page.evaluate(()=>frames(12));
      map.squad=await page.evaluate(()=>{
        const gl=R.gl,buf=R.cache._map.get('ov:ground'),data=new Float32Array(buf.count*11);
        gl.bindBuffer(gl.ARRAY_BUFFER,buf.buf);
        gl.getBufferSubData(gl.ARRAY_BUFFER,0,data);
        const {x,y}=R._lastActiveUnitWhiteFrame;
        const field=R._terrainField;
        let top=-Infinity;
        for(let iz=y*12+2;iz<=y*12+10;iz++)for(let ix=x*12+2;ix<=x*12+10;ix++)
          top=Math.max(top,field.data[iz*field.w+ix]);
        const expected=field.blocked[y*S.width+x] || S.grid[y][x].buildingId!=null || R.getBuildingCutRec(x,y) ? .342 : top+.024;
        // Convert the actual projection bias back to metres along the eye ray.
        // Curb-edge nodes may stand above the plane but must clear its biased depth.
        const original=R._getOvGroundVpMat;
        let bias;
        R._getOvGroundVpMat=function(squad,amount) {
          const matrix=original.apply(this,arguments);
          if(amount>0) bias=this._ovGroundProjMat[14]/this.camera.projMat[14];
          return matrix;
        };
        try { draw(); } finally { R._getOvGroundVpMat=original; }
        const clearance=(R.camera.eyePos[1]-expected)*(1-1/bias);
        let n=0,max=-Infinity,min=Infinity,planeError=0;
        for(let i=0;i<data.length;i+=11){
          if (Math.abs(data[i+6]-.98)>.001 || Math.abs(data[i+7]-.97)>.001) continue;
          const dy=data[i+1]-R._sampleGroundY(data[i],data[i+2]);
          planeError=Math.max(planeError,Math.abs(data[i+1]-expected));
          max=Math.max(max,dy);min=Math.min(min,dy);n++;
        }
        return {n,max,min,clearance,planeError,near:R.camera.near,...snapshot()};
      });
      if (id==='kyiv_highway_2022') await shot(6);
      await page.evaluate(()=>L.exitSquadCam(true,{silent:true}));
      // Keep the standard outcome too. In three small drills unrestricted AI
      // can eliminate a whole side in <4 rounds. Exercise four complete rounds
      // from the same seed with one real order per side in that case.
      map.auto=await page.evaluate(async id=>{
        const launch={scenarioId:id,directBattle:true,skipFlyover:true,skipOpsBrief:true,skipSeamless:true,
          rngSeed:id==='trench_defense'?1:23366,useFieldBenchDefaults:id==='free_battle',autoTurns:4,maxTurns:20};
        L.startMatch(launch);
        const result={seed:launch.rngSeed,turn:L.state.turn,over:L.state.over,ordersPerTeam:null};
        if (L.state.over && (id.startsWith('tut_') || id==='training_ground')) {
          await frames(12);
          result.ordersPerTeam=1;
          L.startMatch({...launch,ordersPerTeam:1});
        }
        window.S=L.state;
        window.R=L.renderer.renderer3d;
        L.renderer.alignCamera3DToFront(S,true);
        await frames(45);
        return result;
      },id);
      if (id==='avdiivka') {
        await page.evaluate(()=>{
          L.toggleGlobalBuildingCutaway(true);
          focusCell(S.width*.48,S.height*.58,19,.32,.84);
        });
        await page.evaluate(()=>frames(30));
        await shot(5);
      }
      map.battle=await page.evaluate(()=>snapshot());
      map.p95FrameMs=await page.evaluate(()=>frames(100));
      map.consoleErrorsCount=report.errors.length;
      console.log(id,map.battle.turn,map.p95FrameMs,map.start.surfaceMs,map.squad.n,map.battle.aerialReliefContrast,report.errors.length);
      save();
    }
  } finally {
    save();
    if (page!==first) await page.close();
  }
  assert.deepEqual(report.errors,[]);
  assert.equal(report.maps.length,maps.length);
  assert.equal(report.staticDrawCount,64);
  assert.equal(report.backdropFilterUsed,false);
  assert.equal(report.geometry.length,12);
  assert.ok(report.impact.pip);
  assert.equal(report.hover.hoverStaticWrites,0);
  assert.equal(report.hover.hoverEyeDrift,0);
  assert.ok(report.hover.totalStaticVerts<=935000);
  assert.ok(report.impact.impacts>=3 && report.impact.marks && report.impact.changed && report.impact.revision && report.impact.miniChanged);
  assert.ok(report.impact.splash>100);
  assert.equal(report.impact.clippedSplashOverlayVertsCount,0);
  for (const g of report.geometry) {
    assert.ok(g.edges===16 && g.measured>10000);
    assert.ok(g.planeError<1e-5 && g.maxCellEdgeStraightnessDeviationPx<=.8);
    assert.equal(g.craterBermClippedCellPixels,0);
    assert.equal(g.openJoins,0);
    assert.equal(g.unitBootsOccludedByOverlay,false);
  }
  for (const h of report.hud) {
    for (const card of [h.hover,h.detail]) {
      assert.ok(card.w>200 && card.h>100 && card.x>0 && card.y>0);
      assert.equal(card.belt+card.console,0);
      assert.equal(h.width-card.x-card.w,240);
      assert.ok(card.y+card.h<=h.height);
    }
    assert.equal(h.svg,3);
    assert.ok(h.upperWidthPx>0 && Math.abs(h.upperWidthPx-h.lowerWidthPx)<.01 && h.angleError<1e-6);
    assert.ok(h.margin>=3);
    assert.equal(h.minimapBlueCyanPixels,0);
  }
  for (const m of report.maps) {
    assert.equal(m.battle.scenario,m.id);
    assert.equal(m.battle.turn,5,m.id);
    assert.ok(m.p95FrameMs<=16.8,m.id);
    assert.equal(m.consoleErrorsCount,0);
    assert.ok(m.pan && m.cut.active && m.cut.cut===m.cut.buildings,m.id);
    assert.ok(Math.abs(m.rotation[0]-m.rotation[1])>.1 && Math.abs(m.rotation[1]-m.rotation[2])>.1,m.id);
    assert.ok(m.squad.n===72 && m.squad.min+m.squad.clearance>-.001 && m.squad.planeError<1e-5,m.id);
    for (const pass of [m.start,m.squad,m.battle]) {
      for (const k of ['error','buildError','fusedVboLeaked','fireColdPixels','minimapBlueCyanPixels',
        'unspottedRenderedEnemies3DCount','unspottedMinimapEnemyDotsCount']) assert.equal(pass[k],0,m.id+' '+k);
      assert.ok(pass.aerialReliefContrast>=24 && pass.margin>=3,m.id);
    }
  }
  console.log('PASS',maps.length,'maps',shots.length,'frames');
});

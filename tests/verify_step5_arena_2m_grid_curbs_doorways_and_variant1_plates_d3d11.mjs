import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from '../scripts/verify_arch_fix4d_d3d11.mjs';
import { install } from '../scripts/verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const dir=path.resolve('tmp_step5_verify');
fs.mkdirSync(dir,{recursive:true});
const shots=[
  'step5_01_pk1_mid_doorway_variant1_sliding_plate_and_open_door_1080p.png',
  'step5_02_sht3_and_uav2_reachable_fan_100pct_whole_tiles_1080p.png',
  'step5_03_uav2_centered_symmetric_square_aligned_to_alley_1080p.png',
  'step5_04_sht3_entering_ruin_doorway_and_settled_room_grid_1080p.png',
  'step5_05_narrow_2m_alley_tank_full_asphalt_and_flush_curbs_1080p.png'
];

async function auditArena() {
  const ver=new URL(document.querySelector('script[type=module]').src).search;
  const {getMoveCost,getStepCost}=await import('/src/core/map.js'+ver);
  const gl=R.gl, W=gl.drawingBufferWidth, H=gl.drawingBufferHeight;
  const gpu=gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
  L.renderer.alignCamera3DToFront(S,true);
  await frames(30);
  const p95FrameMs=await frames(120);
  const px=new Uint8Array(W*H*4);
  const read=()=>gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,px);
  R.render(S,L.uiState,0,performance.now()*.001);
  read();
  let luma=0;
  for(let i=0;i<px.length;i+=16) luma+=.299*px[i]+.587*px[i+1]+.114*px[i+2];
  const overviewLuma=+(luma*16/px.length).toFixed(2);
  const player=S.units.filter(u=>u.alive&&u.team==='player');
  const ofType=id=>player.filter(u=>u.typeId===id);
  const infantry=ofType('inf')[0], empty=new Int32Array(S.width*S.height);
  const room=(x,y)=>R.getBuildingCutRec(x,y);
  const walk=(x,y)=>Number.isFinite(getMoveCost(S,infantry,x,y,empty));
  const cells=[], doors=[], alleys=[];
  for(let y=0;y<S.height;y++) for(let x=0;x<S.width;x++) {
    if (!walk(x,y)) continue;
    const b=room(x,y);
    cells.push({x,y,b,faces:[]});
    if (b) {
      for(const [dx,dz] of [[0,1],[0,-1],[1,0],[-1,0]]) {
        if(room(x+dx,y+dz)||!Number.isFinite(getStepCost(S,infantry,x,y,x+dx,y+dz,empty))) continue;
        doors.push({x,y,dx,dz,cx:2*x+1+dx,cz:2*y+1+dz});
      }
    } else {
      if(room(x-1,y)&&room(x+1,y)) alleys.push([x,y,1,0]);
      if(room(x,y-1)&&room(x,y+1)) alleys.push([x,y,0,1]);
    }
  }
  const readVbo=buf=>{
    const data=new Float32Array(buf.count*11);
    gl.bindBuffer(gl.ARRAY_BUFFER,buf.buf);
    gl.getBufferSubData(gl.ARRAY_BUFFER,0,data);
    return data;
  };
  const v=readVbo(R.cache._map.get('terrain:cleanStreets'));
  const perCell=new Map(cells.map(c=>[c.y*S.width+c.x,c]));
  let arenaBuildingGrassApronInWalkableCellsCount=0,curbIntrusionIntoWalkableTile187Count=0;
  const curbs=[];
  for(let i=0;i<v.length;i+=33) {
    const x0=Math.min(v[i],v[i+11],v[i+22]), x1=Math.max(v[i],v[i+11],v[i+22]);
    const z0=Math.min(v[i+2],v[i+13],v[i+24]), z1=Math.max(v[i+2],v[i+13],v[i+24]);
    const mat=v[i+10],ny=v[i+4];
    const curb=mat===-14 && Math.abs(ny)<.1;
    if (curb) curbs.push({x0,z0,x1,z1});
    for(let y=Math.max(0,Math.floor(z0/2));y<=Math.min(S.height-1,Math.floor(z1/2));y++)
      for(let x=Math.max(0,Math.floor(x0/2));x<=Math.min(S.width-1,Math.floor(x1/2));x++){
        const c=perCell.get(y*S.width+x);
        if(!c) continue;
        if(x1>x*2+.065 && x0<x*2+1.935 && z1>y*2+.065 && z0<y*2+1.935) {
          if(mat===-18) arenaBuildingGrassApronInWalkableCellsCount++;
          if(curb) curbIntrusionIntoWalkableTile187Count++;
        }
        if(ny>0) c.faces.push(i);
      }
  }
  // Cast vertical rays through the triangles uploaded to the GPU. The
  // probes do not depend on the production height sampler or its masks.
  const surface=(x,z)=>{
    const cell=perCell.get(Math.floor(z/2)*S.width+Math.floor(x/2));
    let top=-Infinity, mat;
    for(const i of cell?.faces||[]) {
      const ux=v[i+11]-v[i], uz=v[i+13]-v[i+2], vx=v[i+22]-v[i], vz=v[i+24]-v[i+2];
      const det=ux*vz-uz*vx;
      if(Math.abs(det)<1e-9) continue;
      const dx=x-v[i], dz=z-v[i+2], u=(dx*vz-dz*vx)/det, w=(dz*ux-dx*uz)/det;
      if(u<-.00001||w<-.00001||u+w>1.00001) continue;
      const h=v[i+1]+u*(v[i+12]-v[i+1])+w*(v[i+23]-v[i+1]);
      if(h>top){top=h; mat=v[i+10];}
    }
    return {top,mat};
  };
  const badSamples=[];
  let missingSurfaceSamples=0, groundSamples=0, wrongSurfaceSamples=0, minSingleCellAlleyAsphaltWidthM=Infinity;
  for (const {x,y,b} of cells) {
    if(b) continue;
    const level=R.sampleWalkableBootFloorY(S,x*2+1,y*2+1);
    for(const u of [.01,.07,.25,.5,1,1.5,1.75,1.93,1.99]) for(const w of [.01,.07,.25,.5,1,1.5,1.75,1.93,1.99]) {
      const {top,mat}=surface(2*x+u,2*y+w);
      groundSamples++;
      if(!Number.isFinite(top)) {
        missingSurfaceSamples++;
        if(badSamples.length<12) badSamples.push([x,y,u,w]);
      }
      if(mat===-18||((level>.03)!==(mat===-14)) && u>.06 && u<1.94 && w>.06 && w<1.94) wrongSurfaceSamples++;
    }
  }
  for(const [x,y,dx,dz] of alleys) {
    const cx=2*x+1, cz=2*y+1;
    for(const shift of [-.7,0,.7]) {
      const t=dx?cz+shift:cx+shift;
      const edges=curbs.filter(c=>dx ? c.z0<=t&&c.z1>=t&&c.x0===c.x1 : c.x0<=t&&c.x1>=t&&c.z0===c.z1)
        .map(c=>(dx?c.x0-cx:c.z0-cz));
      const left=Math.max(...edges.filter(e=>e<0)), right=Math.min(...edges.filter(e=>e>0));
      if(!Number.isFinite(left+right)) throw Error('Missing alley kerbs '+[x,y,dx,dz,t]);
      minSingleCellAlleyAsphaltWidthM=Math.min(minSingleCellAlleyAsphaltWidthM,right-left);
      for(let k=-99;k<=99;k++) {
        const {top,mat}=surface(cx+dx*k/100+dz*shift,cz+dz*k/100+dx*shift);
        if(!Number.isFinite(top)||mat===-14||mat===-18) {
          wrongSurfaceSamples++;
          if(badSamples.length<12) badSamples.push([x,y,shift,k,mat]);
        }
      }
    }
  }
  let cutawayDoorwaysVerifiedCount=0;
  for(const d of doors) {
    const b=room(d.x,d.y), a=readVbo(b.cutBuf);
    let blocked=0, left=0,right=0, sill=false;
    for(let i=0;i<a.length;i+=33) {
      const axis=[],height=[],along=[];
      for(let j=i;j<i+33;j+=11) {
        const x=a[j]+b.wx-d.cx,z=a[j+2]+b.wz-d.cz;
        axis.push(x*d.dx+z*d.dz);
        along.push(d.dx?z:x);
        height.push(a[j+1]+b.wy);
      }
      if(Math.max(...axis)<-.055||Math.min(...axis)>.001) continue;
      const l=Math.min(...along),r=Math.max(...along),top=Math.max(...height);
      if(l<-.49&&r>.49&&Math.abs(top-.32)<.003&&Math.max(...axis)>-.005) sill=true;
      if(top<.34) continue;
      if(l<.499&&r>-.499) blocked++;
      if(r-l<1e-4&&Math.min(...height)<.32&&Math.max(...axis)-Math.min(...axis)>.049) {
        if(l>=-.551&&l<=-.499) left++;
        if(l>=.499&&l<=.551) right++;
      }
    }
    Object.assign(d,{blocked,left,right,sill});
    if(!blocked&&left>=2&&right>=2&&sill) cutawayDoorwaysVerifiedCount++;
  }
  const props=R._streetProps256aTelemetry;
  const fixtures=[...props.footwayLamps,...props.gostSigns];
  const pv=readVbo(R.cache._map.get('terrain:streetPoles'));
  let floatingPropsOrSoldiersCount=0, minLampClearanceM=Infinity,blockedDoors=0;
  for (const f of fixtures) {
    const x=f.x??f.cx, z=f.z??f.cz;
    const offset=pv.length-props.vertexCount*11;
    let base=Infinity;
    for(let j=offset+f.start*11;j<offset+f.end*11;j+=11) base=Math.min(base,pv[j+1]);
    const floor=surface(x,z).top;
    if(!Number.isFinite(floor)||Math.abs(base-floor)>.003) floatingPropsOrSoldiersCount++;
    for(const d of doors) {
      const clearance=Math.hypot(x-d.cx,z-d.cz)-.55;
      if(clearance<.42) blockedDoors++;
      minLampClearanceM=Math.min(minLampClearanceM,clearance);
    }
  }
  const view=L.renderer, draw=view.render.bind(view), render=R.render.bind(R);
  let time=performance.now()/1000;
  view.render=()=>{};
  R.render=(s,ui)=>render(s,ui,1000/60,time+=1/60);
  window.tick=()=>{view._lastFrameMs=performance.now()-1000/60; draw(S,L.uiState);};
  window.cam=(x,z,dist,pitch,yaw)=>{
    const c=R.camera;
    c.bypassBoundsClamp=true;
    c.targetX=c.goalX=x; c.targetZ=c.goalZ=z; c.targetY=c.goalY=.25;
    c.distance=c.goalDistance=c.userCameraDistance=dist;
    c.pitch=c.goalPitch=pitch; c.yaw=c.goalYaw=yaw;
    c.snapToGoal(1920,1080); tick();
  };
  cam(-1.5,19.2,16.5,.72,-.22);
  read();
  let sampledCourtyardPavedPixels=0,greenGrassGapPixelsAtSht1Courtyard=0;
  for(let ix=0;ix<36;ix++) for(let iz=0;iz<22;iz++) {
    const x=-6.2+5.7*ix/35, z=18.88+1.68*iz/21;
    if(Math.abs(x+3.04)<.35 && z>20.1) continue;
    const p=R.camera.projectToScreen(x,.134,z,W,H,{});
    if(!p?.visible) continue;
    const sx=Math.round(p.x), sy=Math.round(H-p.y);
    if(sx<10||sx>=W-10||sy<10||sy>=H-10) continue;
    const j=(sy*W+sx)*4;
    sampledCourtyardPavedPixels++;
    if(px[j+1]>px[j]+9&&px[j+1]>px[j+2]+11) greenGrassGapPixelsAtSht1Courtyard++;
  }
  window.report={gpu,p95FrameMs,overviewLuma,walkableCells:cells.length,groundSamples,missingSurfaceSamples,
    wrongSurfaceSamples,badSamples,arenaBuildingGrassApronInWalkableCellsCount,curbIntrusionIntoWalkableTile187Count,
    alleys:alleys.length,minSingleCellAlleyAsphaltWidthM,greenGrassGapPixelsAtSht1Courtyard,sampledCourtyardPavedPixels,
    fixtures,blockedDoors,minLampClearanceM,floatingPropsOrSoldiersCount,
    doors,testedBuildingEntriesCount:doors.length,cutawayDoorwaysVerifiedCount};
  window.groundAt=(x,z)=>surface(x,z).top;
  window.team={pk1:infantry,sht1:ofType('ass')[0],sht2:ofType('ass')[1],sht3:ofType('ass')[2],
    uav1:ofType('fpv')[0],uav2:ofType('fpv_fiber')[0],tank1:ofType('tnk')[0],tank2:ofType('tnk')[1]};
  return report;
}

function installMarchAudit() {
  const r=report;
  Object.assign(r,{fans:[],marches:[],maxGroundGapM:0,maxHalfErrorM:0,maxCenterErrorM:0,
    plateBackwardJumpCount:0,plateFrozenBehindSoldiersFrames:0,plateOverhangOutsideFloorM:0,
    outdoorFloatingRoomHeightShelfFrames:0,internalCurbSplitReachableTilesCount:0,
    maxReachableTilePlanarDeltaM:0,reachableTilesOnRoofOrUpperWallCount:0,
    soldierSolidCutawayWallClipFrames:0,interiorWhiteBarFrames:0,invalidLevelFrames:0,
    checkedSoles:0,violations:[]});
  const fail=(...data)=>{ if(r.violations.length<15) r.violations.push(data); };
  const initial=structuredClone(S.units);
  window.prepare=(id,x,y,others=[])=>{
    R._unitMarches.clear();
    L.toggleGlobalBuildingCutaway(false);
    R.resetBuildingCutawayImmediate();
    S.pendingCombat=S.hoverTile=null;
    R._activeMapPointerHover=false;
    let j=0;
    for(const u of S.units) {
      Object.assign(u,initial.find(t=>t.uid===u.uid));
      if(u.team!=='player') {
        u.spotted=false;
        if(u.concealedFor) u.concealedFor.player=true;
        if(S.fog?.player?.[u.y]) S.fog.player[u.y][u.x]=1;
      } else if(u!==team[id]&&!others.some(([key])=>u===team[key])&&u.typeId!=='hq_bunker') {
        u.x=j%7; u.y=13-Math.floor(j/7); j++;
      }
      R._invalidateUnitWorldMatsEntry(u.uid);
      R._liveSoldierWorldTrack?.delete(u.uid);
    }
    for(const [key,ox,oy] of others) Object.assign(team[key],{x:ox,y:oy});
    const u=team[id];
    Object.assign(u,{x,y,ap:Math.max(4,u.maxAp),moved:false,acted:false});
    if('moveAp' in u) u.moveAp=Math.max(3,u.maxMoveAp||3);
    L.selectUnitById(u.uid,{forceCenter:false});
    R.clearOverviewFollowUnit?.();
    R.cancelSmoothOverviewGlide?.();
    R._overlaySig=''; R._flatLinesForceRefresh=true;
    for(let k=0;k<10;k++) tick();
    return u;
  };
  window.fan=(id,x,y,others)=>{
    prepare(id,x,y,others);
    const data=R._lastTerrainGridVertsSnapshot;
    const cells=new Map();
    for(let i=0;i<data.length;i+=11) {
      const vx=data[i], vy=data[i+1], vz=data[i+2];
      const gx=Math.floor(vx/2),gy=Math.floor(vz/2),key=gy*S.width+gx;
      // The UAV flight envelope draws a separate 85 mm line even on
      // occupied cells. Compare only the actual movement mask to the VBO.
      if(!R._movePlateSeenBuf[key]) continue;
      if(!cells.has(key)) cells.set(key,{gx,gy,l:Infinity,t:Infinity,h:-Infinity,b:-Infinity,min:Infinity,max:-Infinity});
      const c=cells.get(key);
      c.l=Math.min(c.l,vx); c.h=Math.max(c.h,vx);
      c.t=Math.min(c.t,vz); c.b=Math.max(c.b,vz);
      c.min=Math.min(c.min,vy); c.max=Math.max(c.max,vy);
    }
    for(let key=0;key<S.width*S.height;key++) {
      if(R._movePlateSeenBuf[key]&&!cells.has(key)) throw Error('Missing reachable tile '+id+' '+key);
    }
    for(const c of cells.values()) {
      const cx=c.gx*2+1,cz=c.gy*2+1;
      const sizeError=Math.max(...[cx-c.l,c.h-cx,cz-c.t,c.b-cz].map(v=>Math.abs(v-.935)));
      if(sizeError>.005||c.min!==c.max) {
        r.internalCurbSplitReachableTilesCount++;
        fail('fan',id,c);
      }
      r.maxReachableTilePlanarDeltaM=Math.max(r.maxReachableTilePlanarDeltaM,c.max-c.min);
      if(c.max>.35) r.reachableTilesOnRoofOrUpperWallCount++;
      const base=R.getBuildingCutRec(c.gx,c.gy)?.wy;
      const expected=base==null?R.sampleWalkableBootFloorY(S,cx,cz):base+.32;
      r.maxGroundGapM=Math.max(r.maxGroundGapM,Math.abs(c.min-expected));
    }
    r.fans.push({id,x,y,tiles:cells.size,rooms:[...cells.values()].filter(c=>R.getBuildingCutRec(c.gx,c.gy)).length});
  };

  function sample(m,u) {
    const f=R._lastActiveUnitWhiteFrame, a=R._lastGroundOverlayVertsSnapshot;
    if(!f||f.uid!==u.uid||!a?.length) throw Error('Missing active plate '+m.id);
    const fills=[], lines=[];
    for(let i=0;i<a.length;i+=66) {
      const fill=Math.abs(a[i+10]-.175)<.001;
      if(!fill && !(a[i+6]>.92&&Math.abs(a[i+10]-.96)<.001)) continue;
      const q={l:Infinity,t:Infinity,h:-Infinity,b:-Infinity,y:a[i+1]};
      for(let j=i;j<i+66;j+=11) {
        if(a[j+1]!==q.y) throw Error('Inclined segment');
        q.l=Math.min(q.l,a[j]); q.h=Math.max(q.h,a[j]);
        q.t=Math.min(q.t,a[j+2]); q.b=Math.max(q.b,a[j+2]);
      }
      (fill?fills:lines).push(q);
    }
    if(!fills.length||!lines.length) throw Error('Missing frame geometry '+m.id);
    const {segA:A,segB:B}=f;
    if (A.isRoom!==B.isRoom) m.door=true;
    const dX=B.gx-A.gx,dZ=B.gy-A.gy;
    const boundary=dX?A.gx+B.gx+1:A.gy+B.gy+1;
    const crosses=A.plateY!==B.plateY && Math.abs((dX?f.plateX:f.plateZ)-boundary)<.865;
    const levels=new Set(fills.map(q=>q.y));
    if(fills.length>2||fills.length!==levels.size||crosses&&levels.size!==2||
        A.plateY===B.plateY&&levels.size!==1) {
      r.invalidLevelFrames++; fail('levels',m.id,f.s,fills);
    }
    if(levels.size===2) {
      m.splitFrames++;
      if(lines.some(q=>dX ? q.b-q.t>1 && Math.abs((q.h+q.l)/2-boundary)<.09 && Math.abs((q.h+q.l)/2-f.plateX)<.86
                           : q.h-q.l>1 && Math.abs((q.t+q.b)/2-boundary)<.09 && Math.abs((q.t+q.b)/2-f.plateZ)<.86))
        r.interiorWhiteBarFrames++;
    }
    for(const q of [...fills,...lines]) {
      const gx=Math.floor((q.l+q.h)/4),gy=Math.floor((q.t+q.b)/4);
      const b=R.getBuildingCutRec(gx,gy);
      const floor=b ? b.wy+.32 : R.sampleWalkableBootFloorY(S,gx*2+1,gy*2+1);
      const gap=Math.abs(q.y-floor);
      if(gap>.025) fail('gap',m.id,f.s,q,floor);
      r.maxGroundGapM=Math.max(r.maxGroundGapM,gap);
      if(!b&&q.y>.3) r.outdoorFloatingRoomHeightShelfFrames++;
      if(b) {
        const bounds=b.floorBounds;
        r.plateOverhangOutsideFloorM=Math.max(r.plateOverhangOutsideFloorM,
          Math.max(gx*2+.065,b.wx+bounds.minX)-q.l,q.h-Math.min(gx*2+1.935,b.wx+bounds.maxX),
          Math.max(gy*2+.065,b.wz+bounds.minZ)-q.t,q.b-Math.min(gy*2+1.935,b.wz+bounds.maxZ));
      }
    }
    const l=Math.min(...fills.map(q=>q.l)), h=Math.max(...fills.map(q=>q.h));
    const t=Math.min(...fills.map(q=>q.t)), b=Math.max(...fills.map(q=>q.b));
    const cx=(l+h)/2,cz=(t+b)/2;
    if(A.plateY===B.plateY||levels.size===2) {
      r.maxCenterErrorM=Math.max(r.maxCenterErrorM,Math.abs(cx-f.plateX),Math.abs(cz-f.plateZ));
      r.maxHalfErrorM=Math.max(r.maxHalfErrorM,Math.abs((h-l)/2-.935),Math.abs((b-t)/2-.935));
    }
    const progress=(cx-m.x0)*m.dx+(cz-m.z0)*m.dz;
    if(progress<m.prev-.0001) r.plateBackwardJumpCount++;
    const moving=R._unitMarches.has(u.uid);
    const live=R._liveSoldierWorldTrack?.get(u.uid)?.slots?.filter(s=>s.valid)||[];
    const center=live.reduce((v,s)=>v+s.wx*m.dx+s.wz*m.dz,0)/Math.max(live.length,1);
    if(moving&&m.frames>0&&Math.abs(progress-m.prev)<.00001&&center>m.center+.002) {
      r.plateFrozenBehindSoldiersFrames++;
      fail('frozen',m.id,m.frames,f.s,progress,center-m.center);
    }
    m.center=center;
    m.prev=progress; m.s=f.s;
    if(crosses&&(A.isRoom||B.isRoom)){
      const room=A.isRoom?A:B;
      if(!R.getBuildingCutRec(room.gx,room.gy)?.wantCut) throw Error('Closed wall in a doorway march '+m.id);
    }
    for(const sl of live) {
      const gx=Math.floor(sl.wx/2),gy=Math.floor(sl.wz/2);
      const room=R.getBuildingCutRec(gx,gy);
      const y=room ? room.wy+.32 : groundAt(sl.wx,sl.wz);
      if(!room&&Number.isFinite(y)) {
        r.checkedSoles++;
        if(sl.wy>y+.051) {
          r.floatingPropsOrSoldiersCount++;
          fail('sole',m.id,m.frames,sl.wx,sl.wz,sl.wy,y);
        }
      }
      for (const p of r.fixtures) if(p.kind!=='gost_sign')
        r.minLampClearanceM=Math.min(r.minLampClearanceM,Math.hypot(sl.wx-p.x,sl.wz-p.z));
      for(const d of r.doors) {
        const along=d.dx ? sl.wz-d.cz : sl.wx-d.cx;
        const depth=(sl.wx-d.cx)*d.dx+(sl.wz-d.cz)*d.dz;
        if(Math.abs(along)>1||depth<-.17||depth>.12) continue;
        m.passageSamples++;
        if(Math.abs(along)>.42) {
          r.soldierSolidCutawayWallClipFrames++;
          fail('jamb',m.id,m.frames,sl.wx,sl.wz,along);
        }
      }
    }
    m.frames++;
  }
  window.advance=(until=1)=>{
    const m=r.marches.at(-1), u=team[m.id];
    for(let i=0;i<420;i++) {
      tick(); sample(m,u);
      if(until<1&&m.s>=until) return;
      if(!R._unitMarches.has(u.uid)) {
        for(let n=0;n<14;n++) {tick();sample(m,u);}
        m.settled=R._lastActiveUnitWhiteFrame.segmentsCount===1;
        return;
      }
    }
    throw Error('Timeout '+m.id);
  };
  window.march=(id,points,until=1,others=[])=>{
    const [[x,y]]=points,[tx,ty]=points.at(-1);
    const u=prepare(id,x,y,others);
    const m={id,points,frames:0,prev:0,s:0,passageSamples:0,splitFrames:0,x0:x*2+1,z0:y*2+1,
      dx:Math.sign(tx-x),dz:Math.sign(ty-y)};
    r.marches.push(m);
    sample(m,u);
    S.highlights.move=[]; R._flatLinesForceRefresh=true;
    u.x=tx; u.y=ty;
    L._playStepEffects({unitId:u.uid,type:'move',fromX:x,fromY:y,toX:tx,toY:ty,path:points.map(([x,y])=>({x,y}))});
    if(!R._unitMarches.has(u.uid)) throw Error('March not started '+id);
    advance(until);
  };
}

async function run(browser,port) {
  const {page,errors}=await openCityScene(browser,port);
  await page.evaluate(install);
  await page.mouse.move(18,18);
  const capture=async idx=>{
    const png=await page.screenshot({path:path.join(dir,shots[idx])});
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1920,1080]);
  };
  await page.evaluate(auditArena);
  await page.evaluate(installMarchAudit);
  await page.evaluate(()=>{
    cam(11,19.7,12,.81,.25);
    march('pk1',[[5,9],[5,10]],.53,[['sht1',2,10]]);
  });
  await capture(0);
  await page.evaluate(()=>{
    advance();
    march('sht1',[[3,11],[3,10],[3,9]]);
    march('sht1',[[3,9],[3,10]]);
    fan('sht1',2,10); fan('pk1',5,10); fan('sht2',10,3);
    fan('uav1',4,13); fan('uav2',15,11);
    fan('tank1',6,12); fan('tank2',10,12);
    cam(31.4,21.8,15.2,.84,-.18);
    fan('sht3',15,11,[['uav2',17,13]]);
  });
  await capture(1);
  await page.evaluate(()=>{
    cam(29,21,12.2,.87,-.12);
    march('uav2',[[14,11],[14,10],[14,9]],.25);
  });
  await capture(2);
  await page.evaluate(()=>{
    advance();
    march('uav2',[[16,13],[16,12],[16,11]]);
    march('uav1',[[4,12],[4,13]]);
    march('sht3',[[16,11],[16,10],[16,9]],.74);
    cam(33,20.1,11.4,.77,-.22);
  });
  await capture(3);
  await page.evaluate(()=>{
    advance();
    march('sht3',[[16,9],[16,10]]);
    cam(13,18.5,12,1.14,.08);
    march('tank1',[[6,10],[6,9],[6,8]],.64);
    cam(13,18.5,11.4,1.18,.08);
  });
  await capture(4);
  const result=await page.evaluate(()=>{
    advance();
    cam(17,8,12,.9,0);
    march('sht2',[[8,3],[8,4]]);
    // Include the west-facing utility door and the east-facing corner
    // entrance. Each legal edge must also work as a live crossing.
    for (const {x,y,dx,dz,cx,cz} of report.doors) {
      if (report.marches.some(m=>m.points.some(([a,b])=>a===x&&b===y)
          &&m.points.some(([a,b])=>a===x+dx&&b===y+dz))) continue;
      cam(cx,cz,13,1.1,0);
      march('pk1',[[x+dx,y+dz],[x,y]]);
    }
    return report;
  });
  result.errors=errors;
  result.shots=shots;
  const checks={
    gpu:/Direct3D11/i.test(result.gpu), console:!errors.length,
    coverage:result.walkableCells>200&&result.groundSamples>10000&&result.alleys>0,
    minSingleCellAlleyAsphaltWidthM:result.minSingleCellAlleyAsphaltWidthM>=1.94,
    courtyard:result.sampledCourtyardPavedPixels>=400,
    fixtures:result.fixtures.length>=8 && result.minLampClearanceM>=.42,
    doors:result.testedBuildingEntriesCount>=12&&result.cutawayDoorwaysVerifiedCount===result.testedBuildingEntriesCount,
    fans:result.fans.length===8&&result.fans.every(f=>f.tiles>0)&&result.fans.some(f=>f.rooms>0),
    soldiers:result.checkedSoles>100,
    routes:result.marches.every(m=>m.settled && m.s===1 && m.frames>20),
    thresholds:result.marches.filter(m=>m.door).length>=result.testedBuildingEntriesCount &&
      result.marches.filter(m=>m.door).every(m=>m.splitFrames>2&&m.passageSamples>0),
    steps:result.marches.filter(m=>m.splitFrames>2).length>=8,
    maxGroundGapM:result.maxGroundGapM<=.025,
    symmetry:result.maxCenterErrorM<=.005&&result.maxHalfErrorM<=.005,
    palette:result.overviewLuma>0&&result.overviewLuma<92,
    performance:result.p95FrameMs<=17
  };
  for(const k of ['arenaBuildingGrassApronInWalkableCellsCount','curbIntrusionIntoWalkableTile187Count',
    'missingSurfaceSamples','wrongSurfaceSamples','greenGrassGapPixelsAtSht1Courtyard','floatingPropsOrSoldiersCount',
    'blockedDoors','soldierSolidCutawayWallClipFrames','internalCurbSplitReachableTilesCount',
    'maxReachableTilePlanarDeltaM','reachableTilesOnRoofOrUpperWallCount','outdoorFloatingRoomHeightShelfFrames',
    'plateOverhangOutsideFloorM','plateBackwardJumpCount','plateFrozenBehindSoldiersFrames','interiorWhiteBarFrames',
    'invalidLevelFrames']) checks[k]=result[k]===0;
  result.failed=Object.keys(checks).filter(k=>!checks[k]);
  result.status=result.failed.length?'FAIL':'PASS';
  fs.writeFileSync(path.join(dir,'step5_d3d11_report.json'),JSON.stringify(result,null,2)+'\n');
  console.log(result.status,result.failed,{p95FrameMs:result.p95FrameMs,overviewLuma:result.overviewLuma});
  await page.close();
  assert.deepEqual(result.failed,[]);
}

const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl','--log-file='+path.join(dir,'chromium.log')]});
try {
  await withCityServer(path.resolve('dist'),port=>run(browser,port));
} finally {
  await browser.close();
}

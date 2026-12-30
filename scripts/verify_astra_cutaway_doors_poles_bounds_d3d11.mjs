import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { withBattle } from './core_battle_d3d11.mjs';

// Use the same single-browser D3D11 harness and seeded battle as the smoke gate.
await withBattle('dist', async (page, refs, budget) => {
  const shot = name => page.screenshot({path:path.join(refs, name+'_d3d11.png')});
  await page.waitForFunction(() => !L.uiState.turnBannerVisible);
  const overview = await page.evaluate(async () => {
    const gl = R.gl;
    const version = new URL(document.querySelector('script[type=module]').src).search;
    window.T = await import('/src/view/engine3d/terrain3dMeshes.js'+version);
    window.M = await import('/src/core/map.js'+version);
    window.story = await import('/src/view/squadStoryMove.js'+version);
    L.renderer.alignCamera3DToFullOverview(S,true);
    await __measureFrames(8);
    const fullOverviewStaticDraws = __staticDrawCount();
    L.renderer.alignCamera3DToFront(S,true);
    await __measureFrames(8);
    const eye = [...R.camera.eyePos];
    const buffers = new Set([...R.cache._map].filter(([name]) =>
      /^(terrain:|bldg[:_]|prop:)/.test(name) && name !== 'terrain:grid').map(([,b]) => b.buf));
    let hoverStaticWrites = 0;
    const saved = {};
    for (const key of ['bufferData','bufferSubData']) {
      saved[key] = gl[key];
      gl[key] = function (...args) {
        if (buffers.has(gl.getParameter(gl.ARRAY_BUFFER_BINDING))) hoverStaticWrites++;
        return saved[key].apply(this,args);
      };
    }
    window.finishHover = () => {
      Object.assign(gl,saved);
      return {hoverStaticWrites,hoverEyeDrift:Math.hypot(...eye.map((v,i)=>v-R.camera.eyePos[i]))};
    };
    return {version, fullOverviewStaticDraws, viewport:[gl.drawingBufferWidth,gl.drawingBufferHeight]};
  });
  await page.mouse.move(720,630);
  await page.mouse.move(1190,585,{steps:16});
  await page.mouse.move(935,850,{steps:8});
  const hover = await page.evaluate(() => finishHover());

  const geometry = await page.evaluate(async () => {
    // Capture the actual uploaded buffers, including the batched ruin rows.
    const uploaded = new Map(), upload = R.cache.upload;
    try {
      R.cache.upload = function (key,data,...args) {
        if (/^(bldg_cut:|terrain:outskirtsCuttableFull|terrain:streetPoles|terrain:po2Fence)/.test(key)) uploaded.set(key,data.slice());
        return upload.call(this,key,data,...args);
      };
      R._terrainSig = '';
      R._ensureTerrainBuffers(S);
      await __measureFrames(5);
    } finally { R.cache.upload = upload; }
    const buildings = R._buildings.filter(b=>!b.isOutskirts);
    const keys = ['cleanStreets','bldgPlinths','instancedRubble','outskirts76m','outskirtsCuttableFull',
      'outskirtsCuttablePlinth','solidObstacles','streetPoles','po2Fence'].map(k=>'terrain:'+k);
    const totalStaticVerts = [...keys,'prop:streetWires','prop:streetProps256a'].reduce(
      (n,key)=>n+(R.cache._map.get(key)?.count||0),0) +
      buildings.reduce((n,b)=>n+b.fullBuf.count+b.cutBuf.count,0);
    function box(a, start, end, x=0, z=0) {
      let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity,y0=Infinity,y1=-Infinity;
      for(let i=start*11;i<end*11;i+=11) {
        x0=Math.min(x0,x+a[i]); x1=Math.max(x1,x+a[i]);
        z0=Math.min(z0,z+a[i+2]); z1=Math.max(z1,z+a[i+2]);
        y0=Math.min(y0,a[i+1]); y1=Math.max(y1,a[i+1]);
      }
      return {x0,x1,z0,z1,y0,y1};
    }
    // Whole-tile AABBs fill the empty space beside cantilevered balconies.
    // Use the union of triangle boxes, including every wall face and return.
    const walls=[], caps=[], thresholds=[];
    function collect(a,start,end,x,z,cut=false,owner='') {
      for(let i=start;i<end;i+=3) {
        const b=box(a,i,i+3,x,z);
        if (cut && b.y1 > .35 && b.y0 > .35) caps.push(b);
        if (cut && b.y0 > .321 && b.y1 < .35) thresholds.push(b);
        // Horizontal grass and paving skirts run up to the kerb under the
        // feet. Neither is a vertical facade, plinth panel or balcony.
        if (b.y1 > .10 && !(b.y1 < .16 && b.y1-b.y0 < 1e-5)) walls.push({...b,owner,tag:a[i*11+10]});
      }
    }
    for (const b of buildings) {
      const a=uploaded.get(b.cutKey);
      if (!a || a.length!==b.cutBuf.count*11) throw Error('Missing plan '+b.cutKey);
      collect(a,0,b.cutBuf.count,b.wx,b.wz,true);
      collect(b.rawFullData,0,b.fullBuf.count,b.wx,b.wz);
    }
    const full=uploaded.get('terrain:outskirtsCuttableFull'), street=uploaded.get('terrain:streetPoles'), po2=uploaded.get('terrain:po2Fence');
    if (!full || !street) throw Error('Street VBO capture failed');
    const rail=R._southRailSpan, barriers=[];
    for(let i=rail.record.vboStartVert;i<rail.perimeterEndVert;i+=3) barriers.push(box(full,i,i+3));
    if (po2) for(let i=0;i<po2.length/11;i+=3) barriers.push(box(po2,i,i+3));
    if(!barriers.length) throw Error('Missing perimeter range');
    for(const b of R._outskirtsCuttableRecords) {
      // Sector zero also batches the PO-2 fence and the south rail. The
      // perimeter is independent of the building envelopes.
      const start=b===rail.record ? rail.perimeterEndVert : b.vboStartVert;
      collect(full,start,b.vboStartVert+b.vboVertCount,0,0,false,b.key);
    }
    const rooms=[], exterior=[], missing=[], routes=[];
    let maxRoomDoorSplineErrM=0, maxSoldierDoorErrM=0, minArrivalClearanceM=Infinity;
    window.clearance = (r,x,z) => Math.min(x-r.minX,r.maxX-x,z-r.minZ,r.maxZ-z);
    for(let y=0;y<S.height;y++) for(let x=0;x<S.width;x++) {
      const t=S.grid[y][x];
      if (!t.buildingId || !['building','urban_block'].includes(t.type)) continue;
      const r=T.getRoomInteriorBounds3D(S,x,y);
      if (!r) throw Error('Unregistered room '+[x,y]);
      rooms.push(r);
      for (const [dx,dz] of [[1,0],[-1,0],[0,1],[0,-1]]) {
        const nx=x+dx, ny=y+dz, nb=S.grid[ny]?.[nx];
        const p=M.getCellPortal(S,x,y,nx,ny);
        if(!p && (!(dx>0||dz>0) || t.buildingId!==nb?.buildingId || !M.canTraverseCellEdge(S,x,y,nx,ny))) continue;
        // Intersect a strip through the full wall depth. Measure the open
        // interval from the actual jambs, independently of the route.
        const cx=2*x+1+(p?p.ox:dx), cz=2*y+1+(p?p.oz:dz);
        const plane=(dx?cx:cz)-(p ? .09*(dx+dz):0), center=dx?cz:cx;
        const strip = b => (dx?b.x0:b.z0) < plane+(p ? .089:.069) &&
          (dx?b.x1:b.z1) > plane-(p ? .089:.069);
        const lo = b => dx?b.z0:b.x0, hi = b => dx?b.z1:b.x1;
        const band=caps.filter(strip);
        const a=Math.max(...band.filter(b=>hi(b)<=center).map(hi));
        const b=Math.min(...band.filter(b=>lo(b)>=center).map(lo));
        const half=p ? .522:.478;
        const midpoint = p ? center : (a+b)/2;
        const blocked=band.some(k=>lo(k)<midpoint+half && hi(k)>midpoint-half);
        const sill=thresholds.some(k=>strip(k) && lo(k)<=midpoint && hi(k)>=midpoint);
        if (blocked || !sill || (!p && (!Number.isFinite(b-a) || b-a>1.081))) {
          missing.push({x,y,nx,ny,exterior:!!p,blocked,sill,a,b});
        }
        if (p) {
          exterior.push({cx,cz,dx,dz});
          continue;
        }
        const doorX=dx?cx:(a+b)/2, doorZ=dz?cz:(a+b)/2;
        routes.push({x,y,nx,ny,doorX,doorZ});
        for(const path of [[{x,y},{x:nx,y:ny}],[{x:nx,y:ny},{x,y}]]) {
          const plan=story.buildCoverHuggingSpline(S,path,{typeId:'inf',team:'player'});
          if(!plan.valid || plan.isAssaultEntry) throw Error('Invalid room path '+JSON.stringify(path));
          let err=Infinity;
          const near=[Infinity,Infinity,Infinity,Infinity];
          for(let i=0;i<=100;i++) {
            const s=story.sampleSplinePoint(plan,i/100);
            err=Math.min(err,Math.hypot(s.wx-doorX,s.wz-doorZ));
            for(const q of story.computeSquadSoldierStoryPoses(plan,i/100,0,4,{cutawayEntry:true}).poses) {
              near[q.soldierIdx]=Math.min(near[q.soldierIdx],Math.hypot(q.wx-doorX,q.wz-doorZ));
              if(i===100) minArrivalClearanceM=Math.min(minArrivalClearanceM,
                clearance(T.getRoomInteriorBounds3D(S,path[1].x,path[1].y),q.wx,q.wz));
            }
          }
          maxRoomDoorSplineErrM=Math.max(maxRoomDoorSplineErrM,err);
          maxSoldierDoorErrM=Math.max(maxSoldierDoorErrM,...near);
        }
      }
    }
    window.rooms=rooms;
    window.routes=routes;

    const gap = (a,b) => Math.hypot(Math.max(0,a.x0-b.x1,b.x0-a.x1),Math.max(0,a.z0-b.z1,b.z0-a.z1));
    const extra=R._streetProps256aTelemetry;
    const propsOffset=street.length/11-extra.vertexCount;
    const streetItems=[...extra.trafficLights,...extra.gostSigns];
    const poles=[...R._roofLineRange.poles,...R._trafficLightsTelemetry.posts,...streetItems];
    let minTrafficLightAndPoleBuildingClearanceM=Infinity, minPortalClearanceM=Infinity, fenceIntersectionCount=0;
    const fittings=[];
    for (const p of poles) {
      const local=p.section==='alley' || p.kind;
      const data=local?street:full, off=local?propsOffset:0;
      const body=box(data,off+p.start,off+p.end);
      const wx=p.x??p.cx??p.wx, wz=p.z??p.cz??p.wz;
      const nearBarriers=barriers.filter(b=>gap(body,b)===0);
      let poleHitsFence=false;
      const candidates=walls.filter(w=>gap(body,w)<1.5);
      let clearance=Infinity, nearest, portal=Infinity;
      for(let i=off+p.start;i<off+p.end;i+=3) {
        const part=box(data,i,i+3);
        if(!poleHitsFence && nearBarriers.some(b=>gap(part,b)===0 && part.y0<b.y1 && part.y1>b.y0)) {
          poleHitsFence=true;
          fenceIntersectionCount++;
        }
        for(const wall of candidates) {
          const d=gap(part,wall);
          if(d<clearance) {clearance=d;nearest=wall;}
        }
      }
      for(const d of exterior) {
        const x=d.cx+d.dx*.25,z=d.cz+d.dz*.25;
        const hx=d.dx ? .25:.45,hz=d.dz ? .25:.45;
        portal=Math.min(portal,gap(body,{x0:x-hx,x1:x+hx,z0:z-hz,z1:z+hz}));
        minPortalClearanceM=Math.min(minPortalClearanceM,portal);
      }
      if (p.section==='alley') {
        const lane=T.BAKHMUT_ROADS.alleyCrossings.find(x=>Math.abs(wx-x)<1);
        const roadEdge=1-.34-T.BAKHMUT_ROADS.alleyFlare-(lane===13 && wx<lane ? .08 : 0);
        if(lane==null || Math.abs(wx-lane)-roadEdge<.2 || wz-T.BAKHMUT_ROADS.alleyStripeEnd<.85 ||
          Math.abs(body.y0-T.BAKHMUT_ROADS.sidewalkSurfaceY)>1e-5) throw Error('Bad signal mounting '+wx);
      }
      if(!Number.isFinite(body.y0) || body.y1-body.y0<.6) throw Error('Empty pole '+wx);
      minTrafficLightAndPoleBuildingClearanceM=Math.min(minTrafficLightAndPoleBuildingClearanceM,clearance);
      fittings.push({id:p.tag||p.kind||p.section,wx,wz,clearance,nearest,body,portal});
    }
    return {totalStaticVerts,rooms:rooms.length,exterior:exterior.length,interior:routes.length,
      missingExteriorPortalOpeningsCount:missing.filter(d=>d.exterior).length,
      missingInteriorDoorwaysCount:missing.filter(d=>!d.exterior).length,missing,
      maxRoomDoorSplineErrM,maxSoldierDoorErrM,minArrivalClearanceM,minTrafficLightAndPoleBuildingClearanceM,
      minPortalClearanceM,fenceIntersectionCount,poles:poles.length,nearest:fittings.sort((a,b)=>a.clearance-b.clearance)};
  });
  console.log({...geometry,nearest:geometry.nearest.filter(p=>p.clearance<.42||p.portal<.65).map(p=>[p.id,p.wx,p.wz,p.clearance,p.portal])});
  const light = await page.evaluate(async () => {
    S.selectedUnitId=S.hoverTile=null;
    S.highlights.move=[]; S.smokeTiles=[];
    window.pose=async (x,z,dist,pitch,yaw=0) => {
      R.setOverviewOpticalAnchor(x,.45,z,{immediate:true,dist,pitch,yaw,screenUpBias:0,followUnitId:null});
      await __measureFrames(10);
    };
    for (const x of [8,12]) R.openBuildingCutAtTile(S,x,9,60000);
    await pose(21,18,13.5,1.42);
    L.renderer.render(S,L.uiState);
    const gl=R.gl,w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    const pixels=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
    const m=R.camera.vpMat;
    function luma(x,y,z) {
      const project=i=>m[i]*x+m[i+4]*y+m[i+8]*z+m[i+12];
      const i=Math.floor(w*(.5+.5*project(0)/project(3))), j=Math.floor(h*(.5+.5*project(1)/project(3)));
      const k=4*(i+j*w);
      return pixels[k]*.299+pixels[k+1]*.587+pixels[k+2]*.114;
    }
    const floors=[],caps=[],sills=[];
    for (const r of rooms) {
      if (![7,8,9,11,12,13].includes(r.gx) || r.gy<8) continue;
      for(let x=r.minX+.18;x<r.maxX-.18;x+=.035)
        for(let z=r.minZ+.18;z<r.maxZ-.18;z+=.035) floors.push(luma(x,r.floorY,z));
      for (const wall of r.walls) {
        for(let u=wall.lo+.03;u<wall.hi-.03;u+=.015) {
          if(wall.gaps.some(d=>Math.abs((wall.alongX?d.wx:d.wz)-u)<d.width/2+.025)) continue;
          caps.push(luma(wall.alongX?u:wall.axis,.45,wall.alongX?wall.axis:u));
        }
      }
      const d=r.doors.S;
      if(d?.exterior) for(let x=d.wx-.4;x<d.wx+.4;x+=.01) sills.push(luma(x,r.floorY+.006,d.wz-.09));
    }
    const mean=a=>a.reduce((s,v)=>s+v,0)/a.length;
    return {cutawayFloorMeanLuma:mean(floors),cutawayWallCapP95Luma:caps.sort((a,b)=>a-b)[Math.floor(caps.length*.95)],
      thresholdMeanLuma:mean(sills),whiteCaps:caps.filter(v=>v>200).length};
  });
  const troops=await page.evaluate(async () => {
    const original=S.units;
    const squad=original.filter(u=>u.alive && u.team==='player' && ['inf','ass'].includes(u.typeId));
    window.place=(u,x,y)=>{
      u.x=x; u.y=y;
      R._invalidateUnitWorldMatsEntry(u.uid);
      R._staticSlotCache.delete(u.uid);
    };
    const saved=squad.map(u=>[u,u.x,u.y]);
    window.restoreSquads=()=>saved.forEach(([u,x,y])=>place(u,x,y));
    [[7,9],[9,8],[11,9],[13,8]].forEach(([x,y],i)=>place(squad[i],x,y));
    L.ui.updateHud(S,L.uiState);
    await pose(21,18,13.5,1.02);
    return squad.length;
  });
  assert.ok(troops>=4);
  await shot('cutdoors1_cutaway_interior_doorways_and_clamped_squads');
  await page.evaluate(async()=>{
    restoreSquads();
    R.resetBuildingCutawayImmediate();
    await pose(21,19.6,12.8,.70);
    if ([8,12].some(x=>R.getBuildingCutRec(x,9).wantCut)) throw Error('Roofs still open');
  });
  await shot('cutdoors2_closed_roofs_sidewalk_traffic_lights_visible');

  const soldiers=await page.evaluate(async()=>{
    const units=S.units, inf=units.find(u=>u.team==='player' && u.typeId==='inf');
    const seat=R._seatRoomRig;
    const cases=['inf','ass','mor','fpv_fiber','for','atg','eng'];
    const counts={};
    let minSoldierWallInnerClearanceM=Infinity, minMeshClearanceM=Infinity, measured=0, cachedVerified=0, worst=null;
    const debug=[];
    const measureMats=(r,rig,mats,stance)=>{
      for(let i=0;i<rig.nodes.length;i++) {
        const n=rig.nodes[i], m=mats[i];
        if(n.animRole==='squad_soldier'||n.animRole==='shield_wedge'||/^(operator_pilot|operator_nav|mortar_gunner|mortar_loader|op_crew_upper)$/.test(n.name)) {
          measured++;
          minSoldierWallInnerClearanceM=Math.min(minSoldierWallInnerClearanceM,clearance(r,m[12],m[14]));
        }
        const v=n.vertices;
        if(!v) continue;
        for(let j=0;j<v.length;j+=11) {
          const x=m[0]*v[j]+m[4]*v[j+1]+m[8]*v[j+2]+m[12];
          const z=m[2]*v[j]+m[6]*v[j+1]+m[10]*v[j+2]+m[14];
          const margin=clearance(r,x,z);
          if(margin<minMeshClearanceM) {
            minMeshClearanceM=margin;
            worst={x:r.gx,y:r.gy,node:n.name,stance};
          }
        }
      }
    };
    L.toggleGlobalBuildingCutaway(true);
    L.renderer.alignCamera3DToFullOverview(S,true);
    await __measureFrames(15);
    try {
      for(const typeId of cases) {
        S.units=rooms.map(({gx,gy},i)=>({...inf,typeId,uid:500+i,x:gx,y:gy,alive:true,embarkedInId:null}));
        for(const u of S.units) place(u,u.x,u.y);
        for(const stance of ['idle','defend','defend_settled','burst']) {
          const seen=new Set();
          for(const u of S.units) {
            // Deliberately do NOT manually invalidate _unitWorldMatsCache on stance change!
            u.entrenched=stance==='defend'||stance==='defend_settled';
            R._unitMortarFireAnims?.delete?.(u.uid);
            R._unitRecoil.delete(u.uid);
            if (stance==='defend' || stance==='burst') {
              R.triggerUnitActionAnim(u.uid,stance,u.x,u.y,u.x+1,u.y-1,600,{isMg:true});
              R._unitActionAnims.get(u.uid).elapsed=280;
              if (stance==='burst' && typeId==='mor') {
                R.triggerMortarFireRecoil3D(u.uid,u.x,u.y,u.x+1,u.y-1,320,0);
                R._unitMortarFireAnims.get(u.uid).elapsed=52;
              } else if (stance==='burst' && (typeId==='for' || typeId==='atg')) {
                R._unitRecoil.set(u.uid, { amt: 0.24, age: 60, duration: 240, dirX: Math.SQRT1_2, dirZ: -Math.SQRT1_2 });
              }
            } else {
              R._unitActionAnims.delete(u.uid);
              R._unitHullSlew.delete(u.uid);
              R._unitTurretSlew.delete(u.uid);
            }
          }
          R._seatRoomRig=function(r,rig,mats,root) {
            seat.call(this,r,rig,mats,root);
            seen.add(r.gy*100+r.gx);
            measureMats(r,rig,mats,typeId+'_'+stance);
          };
          L.renderer.render(S,L.uiState);
          counts[typeId+'_'+stance]=seen.size;
          if(seen.size!==rooms.length) debug.push([typeId+'_'+stance,rooms.filter(r=>!seen.has(r.gy*100+r.gx)).map(r=>[r.gx,r.gy])]);
          if ((stance==='idle' || stance==='defend_settled') && typeId!=='fpv_fiber') {
            for (let f=0;f<16;f++) R.render(S,L.uiState,48,10+f*0.048);
            for (let idx=0;idx<S.units.length;idx++) {
              const u=S.units[idx], r=rooms[idx];
              const entry=R._unitWorldMatsCache?.get?.(u.uid);
              if (!entry || entry.roomRef!==r || (entry.stableFrames||0)<1) {
                debug.push(['cache_'+typeId+'_'+stance,[r.gx,r.gy]]);
                continue;
              }
              cachedVerified++;
              measureMats(r,entry.rigRef,entry.mats,typeId+'_'+stance+'_cached');
            }
          }
        }
      }
    } finally {
      R._seatRoomRig=seat;
      for(const u of S.units) {
        R._unitActionAnims.delete(u.uid);
        R._unitMortarFireAnims?.delete?.(u.uid);
        R._unitRecoil.delete(u.uid);
        R._unitHullSlew.delete(u.uid);
        R._unitTurretSlew.delete(u.uid);
      }
      S.units=units;
      L.toggleGlobalBuildingCutaway(false);
      R.resetBuildingCutawayImmediate();
    }
    return {minSoldierWallInnerClearanceM,minMeshClearanceM,measured,cachedVerified,worst,counts,debug};
  });
  console.log({light,soldiers},soldiers.debug[0]);
  const traverse=await page.evaluate(async()=>{
    const u=S.units.find(u=>u.team==='player' && u.typeId==='inf');
    const path=[{x:8,y:9},{x:8,y:8}];
    for(const other of S.units) if(other!==u && path.some(p=>p.x===other.x && p.y===other.y)) other.alive=false;
    place(u,8,9);
    S.selectedUnitId=u.uid;
    S.highlights.move=[];
    R.setSquadVisualFacing(u.uid,Math.PI/4);
    R.openBuildingCutAtTile(S,8,8,30000);
    if(!R.enterSquadCam(S,u.uid,L.uiState)) throw Error('SquadCam unavailable');
    L.ui.updateHud(S,L.uiState);
    await __measureFrames(55);
    const draw=R.render.bind(R);
    let clock=performance.now()/1000;
    R.render=(s,ui)=>draw(s,ui,0,clock);
    place(u,8,8);
    L.renderer.startUnitMarch(u,path,'foot',S,{moveCamMode:'hq'});
    const march=R._unitMarches.get(u.uid);
    const target=routes.find(r=>r.x===8 && r.y===8 && r.ny===9);
    let err=Infinity;
    for(let k=0;k<95;k++) {
      clock+=.012;
      draw(S,L.uiState,12,clock);
      const poses=R._unitMoveSettleMap.get(u.uid)?.poses;
      if(!poses) continue;
      err=Math.hypot(poses[1].wx-target.doorX,poses[1].wz-target.doorZ);
      if(err<.045 || march.elapsed>march.durationMs*.75) break;
    }
    return {err,phase:R._squadCam?.phase,eye:[...R.camera.eyePos],progress:march.elapsed/march.durationMs};
  });
  await shot('cutdoors3_room_to_room_doorway_traverse_closeup');
  const report={...budget,...overview,...hover,...geometry,...light,...soldiers,traverse,p95FrameMs:budget.perfOverview.p95FrameMs};
  fs.writeFileSync(path.join(refs,'astra_cutaway_doors_poles_bounds_audit_d3d11.json'),JSON.stringify(report,null,2));
  console.log(traverse);
  assert.match(report.version,/^\?v=[a-f0-9]{12}$/);
  assert.deepEqual(report.viewport,[1920,1080]);
  assert.equal(report.fullOverviewStaticDraws,64);
  assert.equal(report.staticDrawCount,64);
  assert.ok(report.totalStaticVerts<=960000 && report.p95FrameMs<=16.8);
  assert.equal(report.hoverStaticWrites+report.hoverEyeDrift,0);
  assert.ok(report.rooms>=55 && report.interior>=59 && report.exterior>=12 && report.poles>=47);
  assert.equal(report.missingExteriorPortalOpeningsCount+report.missingInteriorDoorwaysCount,0);
  assert.ok(report.maxRoomDoorSplineErrM<=.18 && report.maxSoldierDoorErrM<=.18);
  assert.ok(traverse.phase==='active' && traverse.err<=.18);
  assert.ok(report.minArrivalClearanceM>=.28);
  assert.deepEqual(report.debug,[]);
  assert.ok(report.measured>=4*report.rooms && report.cachedVerified>=12*report.rooms && report.minSoldierWallInnerClearanceM>=.28 && report.minMeshClearanceM>=0);
  assert.equal(report.fenceIntersectionCount,0);
  assert.ok(report.minTrafficLightAndPoleBuildingClearanceM>=.42 && report.minPortalClearanceM>=.65);
  assert.ok(report.cutawayFloorMeanLuma>=38 && report.cutawayFloorMeanLuma<=72);
  assert.ok(report.cutawayWallCapP95Luma<=92 && report.whiteCaps===0);
  assert.ok(report.thresholdMeanLuma>=40 && report.thresholdMeanLuma<=58);
  console.log('[astra-cutaway-doors-poles-bounds] PASS');
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from '../scripts/verify_arch_fix4d_d3d11.mjs';
import { install } from '../scripts/verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const out = path.resolve('tmp_step1_verify');
fs.mkdirSync(out, {recursive:true});
const shots = [
  'step1_01_open_dossier_uav2_visible_and_tank_barrel_gap_1080p.png',
  'step1_02_pk1_exiting_cutaway_mid_threshold_plate_locked_1080p.png',
  'step1_03_pk2_indoor_cutaway_and_close_overview_zoom_markers_on_1080p.png',
  'step1_04_satellite_scan_with_open_dossier_no_bleed_1080p.png'
];

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(15,15);
  async function shot(i) {
    const png = await page.screenshot({path:path.join(out,shots[i])});
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)], [1920,1080]);
  }
  const report = await page.evaluate(async () => {
    const c = R.camera, view = L.renderer;
    window.view = view;
    window.byId = uid => S.units.find(u=>u.uid===uid);
    window.pick = uid => {
      L.selectUnitById(uid,{forceCenter:false});
      R.clearOverviewFollowUnit();
      R.cancelSmoothOverviewGlide();
    };
    window.cameraAt = (x,z,d,pitch=.8,yaw=0) => {
      c.bypassBoundsClamp = true;
      c.targetX=c.goalX=x;
      c.targetZ=c.goalZ=z;
      c.distance=c.goalDistance=c.userCameraDistance=d;
      c.pitch=c.goalPitch=pitch;
      c.yaw=c.goalYaw=yaw;
      c.snapToGoal(1920,1080);
    };
    window.moveTo = (uid,x,y) => {
      Object.assign(byId(uid),{x,y});
      R._invalidateUnitWorldMatsEntry(uid);
    };
    window.proj = (x,y,z) => c.projectToScreen(x,y,z,1920,1080,{});
    window.box = id => document.getElementById('hud6a-'+id).getBoundingClientRect();
    window.tag = uid => view._unitPlateHitboxes.find(h=>h.uid===uid);
    window.marker = uid => {
      const root = view._unitDomSlotsByUid.get(uid)?.rootEl;
      if (!root || !root.checkVisibility({checkOpacity:true,checkVisibilityCSS:true})) return null;
      const r = root.getBoundingClientRect();
      if (!r.width || !r.height || r.bottom <= 0 || r.right <= 0 || r.x >= 1920 || r.y >= 1080) return null;
      return {left:r.left,right:r.right,top:r.top,bottom:r.bottom,x:r.left+r.width/2,y:r.top+r.height/2};
    };
    pick(3);
    moveTo(14,16,11);
    cameraAt(19.6,21.6,42);
    L.ui.toggleSquadDossier(3);
    await frames(30);
    const p95FrameMs = await frames(120);
    const gpu = R.gl.getParameter(R.gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
    const d = box('dossier'), uav = marker(14);
    // Count actual DOM reads while repeatedly rendering an unchanged HUD.
    const panels = ['minimap','dossier','cam-dock','end-turn'].map(id=>document.getElementById('hud6a-'+id));
    let panelReads = 0;
    for (const el of panels) {
      const read=el.getBoundingClientRect.bind(el);
      el.getBoundingClientRect=()=>{panelReads++;return read();};
    }
    for (let i=0;i<12;i++) {
      view._last2dHudStaticHashValid=false;
      await frames(1);
    }
    for (const el of panels) delete el.getBoundingClientRect;
    return {gpu,p95FrameMs,panelReads,dossier:d.toJSON(),uav,
      uav2VisibleAboveOpenDossier:!!(uav && d.height && uav.bottom < d.top && uav.left>d.left && uav.right<d.right)};
  });
  console.log('Overview',report);
  await shot(0);

  Object.assign(report,await page.evaluate(async()=>{
    const gaps = {}, northOffsets = {};
    const measure = (uid,edge) => {
      const u = byId(uid), m = R._lastRenderedUnitMeta.get(uid);
      const r = marker(uid);
      gaps[tag(uid).callsign] = edge-r.bottom;
      northOffsets[uid] = proj(u.x*2+1,m.visualBaseY,u.y*2).y-tag(uid).centerY;
    };
    // Measure the projected barrel mesh, independent of the marker's muzzle estimate.
    for (const uid of [8,9]) {
      const e = R._unitWorldMatsCache.get(uid);
      const i = e.rigRef.nodes.findIndex(n=>n.name==='barrel');
      const v = e.rigRef.nodes[i].vertices, m = e.mats[i];
      let top = Infinity;
      for (let k=0;k<v.length;k+=11) {
        const axis = j => m[j]*v[k]+m[j+4]*v[k+1]+m[j+8]*v[k+2]+m[j+12];
        top = Math.min(top,proj(axis(0),axis(1),axis(2)).y);
      }
      measure(uid,top);
    }
    for (const uid of [3,6,10]) {
      pick(uid);
      await frames(8);
      const v = R._lastGroundOverlayVertsSnapshot;
      let top = Infinity;
      for (let i=0;i<v.length;i+=11) {
        if (Math.abs(v[i+10]-.96)<1e-5 && v[i+6]>.95) top=Math.min(top,proj(v[i],v[i+1],v[i+2]).y);
      }
      measure(uid,top);
    }
    moveTo(14,16,13);
    const covered = {};
    for (const [panel,x] of [['dossier',20],['minimap',15]]) {
      cameraAt(x,15,42);
      await frames(10);
      const r=box(panel), p=proj(33,1.9,27);
      covered[panel]={point:p,rect:r.toJSON(),hidden:!marker(14) && p.x>r.left && p.x<r.right && p.y>r.top && p.y<r.bottom};
    }
    return {gaps,northOffsets,covered,upperNeighborTileIntrusionCount:Object.values(gaps).filter(g=>g>10.01).length};
  }));
  console.log('Clearances',report.gaps,report.northOffsets,report.covered);

  const scan = await page.evaluate(async()=>{
    pick(3);
    cameraAt(19.6,21.6,42);
    if (!box('dossier').height) L.ui.toggleSquadDossier(3);
    await frames(10);
    const draw = view.drawClippedSatelliteScan.bind(view);
    const render = view.render.bind(view);
    window.resumeRender = () => { view.render = render; };
    const ctx=view.ctx, d=box('dossier');
    let result;
    view.drawClippedSatelliteScan = function(state) {
      const wave=R._satRevealWave;
      if (result || !wave?.shot) return draw(state);
      const p=proj(0,.3,wave.front*2);
      if (!p || p.y < d.top+15 || p.y>d.top+80) return draw(state);
      const read = () => ctx.getImageData(d.left,d.top-100,d.width,d.height+100).data;
      const a=read();
      draw(state);
      const b=read();
      let above=0, inside=0;
      for (let i=0;i<b.length;i+=4) {
        if (a[i]===b[i] && a[i+1]===b[i+1] && a[i+2]===b[i+2] && a[i+3]===b[i+3]) continue;
        if (i<d.width*100*4) above++;
        else inside++;
      }
      if (above) {
        result = {dossierSatelliteBleedPixels:inside,satelliteAbovePixels:above,beamY:p.y};
        view.render=()=>{};
      }
    };
    if (!L.triggerSectorSatellitePulse()) throw Error('Scan did not start');
    for (let i=0;i<360 && !result;i++) await new Promise(requestAnimationFrame);
    view.drawClippedSatelliteScan=draw;
    return result;
  });
  console.log('Scan',scan);
  Object.assign(report,scan);
  await shot(3);

  await page.evaluate(async()=>{
    resumeRender();
    for (let f=0;f<300 && R._satRevealWave;f++) await new Promise(requestAnimationFrame);
    L.ui.closeSquadDossier();
    L.setAnimSpeed(1);
    L.setAutoBattleSpeed(1);
    await frames(15);
    // Drive the existing render loop one 60 Hz frame at a time. Stop it
    // between samples so screenshots capture the actual threshold frame.
    const draw=view.render.bind(view), render3d=R.render.bind(R);
    view.render=()=>{};
    let time=performance.now()/1000;
    R.render=(s,ui)=>render3d(s,ui,1000/60,time+=1/60);
    window.tick=()=>{
      view._lastFrameMs=performance.now()-1000/60;
      draw(S,L.uiState);
    };
    window.samples=[];
    window.begin=(uid,path,name,pan=false)=>{
      const [from,to]=[path[0],path.at(-1)];
      moveTo(uid,from.x,from.y);
      pick(uid);
      L.uiState.autoBattleActive=pan;
      // Let the previous camera glide finish before measuring threshold displacement.
      for (let i=0;i<100;i++) tick();
      if (pan) {
        cameraAt(21,22,45,.49,.72);
        tick();
      }
      window.leg={uid,path,name,pan,i:0};
      sample();
      Object.assign(byId(uid),to);
      L._playStepEffects({unitId:uid,type:'move',path,fromX:from.x,fromY:from.y,toX:to.x,toY:to.y});
      if (!R._unitMarches.has(uid)) throw Error('Missing march '+name);
    };
    window.sample=()=>{
      const {uid,name,i}=leg;
      const f=R._lastActiveUnitWhiteFrame, m=R._unitMarches.get(uid);
      const h=tag(uid), r=marker(uid);
      const slots=R._liveSoldierWorldTrack.get(uid)?.slots.filter(s=>s.valid);
      const avg=key=>slots?.length ? slots.reduce((n,s)=>n+s[key],0)/slots.length : null;
      const p=h && proj(h.wx,h.wy,h.wz);
      const v=R._lastGroundOverlayVertsSnapshot;
      let bounds, segCnt=0, uMinX=Infinity, uMaxX=-Infinity, uMinZ=Infinity, uMaxZ=-Infinity, segY=null;
      for (let k=0;k<v.length;k+=66) {
        if (Math.abs(v[k+10]-.175)>1e-5) continue;
        const qx0=Math.min(v[k],v[k+22]), qx1=Math.max(v[k],v[k+22]);
        const qz0=Math.min(v[k+2],v[k+24]), qz1=Math.max(v[k+2],v[k+24]);
        if (qx1-qx0<.05 || qz1-qz0<.05) continue;
        segCnt++;
        uMinX=Math.min(uMinX,qx0); uMaxX=Math.max(uMaxX,qx1);
        uMinZ=Math.min(uMinZ,qz0); uMaxZ=Math.max(uMaxZ,qz1);
        segY=v[k+1];
      }
      if (segCnt>0 && f?.uid===uid) {
        if (f.splitOrClipped) {
          if (uMinX>=f.plateX-f.halfW-1e-3 && uMaxX<=f.plateX+f.halfW+1e-3 &&
              uMinZ>=f.plateZ-f.halfD-1e-3 && uMaxZ<=f.plateZ+f.halfD+1e-3) {
            bounds={plateX:f.plateX,plateZ:f.plateZ,plateY:f.plateY,halfW:f.halfW,halfD:f.halfD};
          }
        } else {
          const halfW=(uMaxX-uMinX)/2, halfD=(uMaxZ-uMinZ)/2;
          if (halfW>=.9 && halfD>=.9) {
            bounds={plateX:uMinX+halfW,plateZ:uMinZ+halfD,plateY:segY,halfW,halfD};
          }
        }
      }
      if (!bounds || f?.uid!==uid) throw Error('Missing active plate '+name+' '+i);
      const other=marker(14);
      samples.push({name,i,...bounds,s:m?f.s:i===0?0:1,moving:!!m,
        soldierX:avg('wx'),soldierZ:avg('wz'),marker:r,projected:p,dx:r&&r.x-p.x,dy:r&&r.y-h.anchorY,projectionDy:r&&r.y-p.y,
        cameraX:R.camera.targetX,neighbor:other,neighborDistance:r&&other?Math.hypot(r.x-other.x,r.y-other.y):null,
        cut:R.getBuildingCutawayFactor(byId(uid).x,byId(uid).y)});
    };
    window.advance=(stop=.99999)=>{
      let settled=0;
      while (++leg.i<640) {
        if (leg.pan) cameraAt(21+.019*leg.i,22,45,.49,.72);
        // The neighbouring UAV crew clears the intersection as the squad passes.
        if (leg.pan && leg.i===81) {
          byId(14).y=12;
          L._playStepEffects({unitId:14,type:'move',fromX:12,fromY:11,toX:12,toY:12,
            path:[{x:12,y:11},{x:12,y:12}]});
        }
        tick();
        sample();
        if (!R._unitMarches.has(leg.uid)) {
          if (++settled===24) return;
        } else if (stop<.99 && R._lastActiveUnitWhiteFrame.s>=stop) return;
      }
      throw Error('March timed out '+leg.name);
    };
    cameraAt(11,19.7,12,.81,.25);
    begin(6,[{x:5,y:9},{x:5,y:10}],'exit');
    advance(.53);
  });
  await shot(1);
  await page.evaluate(()=>{
    advance();
    cameraAt(23,20,18);
    begin(5,[{x:11,y:11},{x:11,y:10},{x:11,y:9}],'entry');
    advance();
    cameraAt(25,19.25,18,.82,.2);
    begin(7,[{x:12,y:10},{x:12,y:9}],'indoor');
    advance();
    for (let i=0;i<80;i++) {
      cameraAt(25,19.25,18-10*Math.min(i/60,1),.82,.2);
      leg.i++;
      tick();
      sample();
    }
  });
  await shot(2);
  const rows=await page.evaluate(()=>{
    cameraAt(25,19,18);
    begin(7,[{x:12,y:9},{x:13,y:9}],'room');
    advance();
    cameraAt(21,22,45,.49,.72);
    moveTo(14,12,11);
    begin(3,[10,11,12,13].map(x=>({x,y:11})),'pan',true);
    advance();
    return samples;
  });
  fs.writeFileSync(path.join(out,'frames.json'),JSON.stringify(rows,null,2));
  const metrics = {plateBackwardJumpCount:0,plateFrozenBehindSoldiersFrames:0,
    droppedVisibleAlliedMarkerFrames:0,markerBelowUnitFlipCount:0,cameraLagJitterFrames:0,maxThresholdJumpPx:0};
  for (const name of ['exit','entry','indoor','room','pan']) {
    const leg=rows.filter(r=>r.name===name);
    const a=leg[0], b=leg.at(-1), dx=b.plateX-a.plateX,dz=b.plateZ-a.plateZ;
    console.log(name,leg.length,'frames, closest UAV',Math.min(...leg.map(r=>r.neighborDistance??Infinity)));
    if (name==='pan') {
      assert.ok(Math.abs(a.cameraX-b.cameraX)>1);
      assert.ok(leg.some(r=>r.neighborDistance!=null && r.neighborDistance<80 && (Math.abs(r.dx)>.1 || r.dy<-.1)));
    } else {
      assert.ok(leg.some(r=>Number.isFinite(r.soldierZ)),name);
      if (name!=='exit') assert.ok(b.cut>.9 && Math.abs(b.plateY-.342)<.001);
    }
    assert.ok(leg.filter(r=>r.moving).length>10 && Math.hypot(dx,dz)>1.9,name);
    for (let i=0;i<leg.length;i++) {
      const r=leg[i], prev=leg[i-1];
      if (!r.marker) metrics.droppedVisibleAlliedMarkerFrames++;
      if (r.dy>.1) metrics.markerBelowUnitFlipCount++;
      if (!prev) continue;
      const offPath=Math.abs((r.plateX-a.plateX)*dz-(r.plateZ-a.plateZ)*dx);
      assert.ok(offPath<1e-4 && Math.abs(r.halfW-.935)<1e-4 && Math.abs(r.halfD-.935)<1e-4);
      const step=(r.plateX-prev.plateX)*dx+(r.plateZ-prev.plateZ)*dz;
      const soldiers=(r.soldierX-prev.soldierX)*dx+(r.soldierZ-prev.soldierZ)*dz;
      if (step < -1e-5 || r.s<prev.s || (r.plateY-prev.plateY)*(b.plateY-a.plateY)<-1e-6) metrics.plateBackwardJumpCount++;
      if (r.moving && step<1e-5 && soldiers>.002) metrics.plateFrozenBehindSoldiersFrames++;
      if (!r.marker || !prev.marker) continue;
      if (name!=='pan' && (r.moving || prev.moving)) {
        metrics.maxThresholdJumpPx=Math.max(metrics.maxThresholdJumpPx,Math.abs(r.marker.y-prev.marker.y));
      }
      if (name==='pan' && i>=2) {
        for (const key of ['dx','projectionDy']) {
          const d=r[key]-prev[key], old=prev[key]-leg[i-2][key];
          if (d*old<0 && Math.min(Math.abs(d),Math.abs(old))>.12) metrics.cameraLagJitterFrames++;
        }
      }
    }
  }
  Object.assign(report,metrics,{errors,frames:rows.length});
  fs.writeFileSync(path.join(out,'report.json'),JSON.stringify(report,null,2));
  console.log(metrics,rows.length);
  assert.match(report.gpu,/Direct3D11/i);
  assert.deepEqual(errors,[]);
  assert.ok(report.uav2VisibleAboveOpenDossier && Object.values(report.covered).every(r=>r.hidden));
  assert.equal(report.dossierSatelliteBleedPixels,0);
  assert.ok(report.satelliteAbovePixels>0);
  assert.ok(Object.values(report.gaps).every(g=>Number.isFinite(g) && g>=7));
  for (const [k,v] of Object.entries(metrics)) assert.ok(k==='maxThresholdJumpPx'?v<=12:v===0,k+'='+v);
  assert.equal(report.panelReads,0);
  assert.ok(report.p95FrameMs<=17);
  assert.equal(report.upperNeighborTileIntrusionCount,0);
  console.log('Step 1 PASS');
}
const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl']});
try {
  await withCityServer(path.resolve('dist'),port=>run(browser,port));
} finally {
  await browser.close();
}

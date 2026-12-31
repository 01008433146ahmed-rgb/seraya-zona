import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';

const refs=path.resolve('.research/refs');
const shots=["overview_sleek_military_chevrons_separated","moving_tank_badge_locked_to_3d_hull","squadcam_clean_horizon_wall_occluded_badges"];
const p95=values=>values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1];
async function run(browser,port) {
  const {page,wait,errors}=await openCityScene(browser,port);
  page.on('console',m=>{if(m.type()==='warning' && /exception|error|failed/i.test(m.text())) console.log(m.text().slice(0,500))});
  const shot=i=>page.screenshot({path:path.join(refs,'fix3_'+shots[i]+'_d3d11.png')});
  const info=await page.evaluate(()=>{
    window.D=L.renderer;
    const gl=R.gl;
    window.pick=(id,x,y)=>{
      const u=S.units.find(u=>u.uid===id);
      if(x!=null) Object.assign(u,{x,y});
      L.selectUnitById(id,{forceCenter:false});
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
      units:S.units.map(({uid,typeId,x,y,team})=>[uid,typeId,x,y,team])};
  });
  const players=info.units.filter(u=>u[4]==='player'), enemies=info.units.filter(u=>u[4]!=='player');
  const uid=type=>players.find(u=>u[1]===type)[0];
  const tank=uid('tnk'),apc=uid('apc'),inf=uid('ass');
  await page.mouse.move(1000,20);

  const hidden=enemies.find(u=>u[1]==='apc')[0];
  const red=enemies.find(u=>u[1]==='tnk')[0];
  const group=[inf,uid('inf'),tank,uid('mor')];
  console.log(info.gpu,info.size);
  await page.evaluate(({hidden,red})=>{
    window.at=(id,x,y)=>Object.assign(S.units.find(u=>u.uid===id),{x,y});
    window.hiddenId=hidden;
    const p=at(hidden,9,11);
    p.spotted=false;
    p.concealedFor={...p.concealedFor,player:true};
    S.fog.player[11][9]=1;
    // A spotted opponent and an unseen one share the field of view.
    const q=at(red,13,12);
    q.spotted=true;
    q.concealedFor={...q.concealedFor,player:false};
    S.fog.player[12][13]=0;
    window.audit={frames:0,overlap:0,hud:0,unspotted:0,overWall:0,sky:0,minGap:Infinity,
      shifts:0,links:0,wallCulls:0,rangeCulls:0,hudCulls:0,red:0,fade:0,clips:0,tracks:[],errors:[]};
    const ctx=D.ctx,clip=ctx.clip,draw=ctx.drawImage,render=D.render,meta=R._lastRenderedUnitMeta;
    const set=meta.set;
    let root,blits=[],masks=0;
    meta.set=function(id,m){
      if(id===window.tracking && m.nodes) root=Array.from(R._scratchRootMat.subarray(12,15));
      return set.call(this,id,m);
    };
    ctx.clip=function(...args) {
      if(args[0]==='evenodd') masks++;
      return clip.apply(this,args);
    };
    ctx.drawImage=function(img,x,y,w,h,...rest){
      if(img instanceof HTMLCanvasElement && img.width>=40 && img.width<=56 && [40,48].includes(img.height))
        blits.push([x,y,w,h]);
      return draw.call(this,img,x,y,w,h,...rest);
    };
    const panels=['squad-strip','roster-hdr','ai-bar','bc','br','minimap'].map(id=>document.getElementById('hud6a-'+id));
    // Independent segment/box test on the solid extents from the live scene.
    const behind=(m)=>{
      const e=R.camera.eyePos, end=[m.wx,m.wy,m.wz];
      for(const b of R._buildings){
        if(b.currentCut>=.35) continue;
        const f=b.facadeSpec;
        const x=b.wx+(f?.cxOff||0),z=b.wz+(f?.czOff||0),w=(f?.w||1.6)/2,h=(f?.d||1.32)/2;
        const lo=[x-w,b.wy||0,z-h],hi=[x+w,(b.wy||0)+(b.currentHeight||b.fullHeight||4),z+h];
        let t0=.001,t1=.999;
        for(let i=0;i<3;i++){
          const d=end[i]-e[i];
          if(Math.abs(d)<1e-7){if(e[i]<lo[i]||e[i]>hi[i]) t1=-1;continue;}
          const u=(lo[i]-e[i])/d,v=(hi[i]-e[i])/d;
          t0=Math.max(t0,Math.min(u,v)); t1=Math.min(t1,Math.max(u,v));
        }
        if(t0<t1) return true;
      }
      return false;
    };
    D.render=function(...args){
      root=null;blits=[];masks=0;
      const result=render.apply(this,args);
      if(!window.sampling) return result;
      const boxes=D._unitPlateHitboxes||[],st=D._lastUnitMarkerStats;
      audit.frames++;
      if(masks) audit.clips++;
      audit.links=Math.max(audit.links,st.overviewStemCount);
      audit.wallCulls=Math.max(audit.wallCulls,st.wallCulled);
      audit.rangeCulls=Math.max(audit.rangeCulls,st.distantCulled);
      audit.hudCulls=Math.max(audit.hudCulls,st.hudCulled);
      audit.unspotted+=D._lastClassIconsTelemetry.unspottedEnemyIconsCount;
      const hud=panels.map(p=>p.getBoundingClientRect());
      for(let i=0;i<boxes.length;i++){
        const m=boxes[i],a=m.rect;
        for(let j=0;j<i;j++){
          const b=boxes[j].rect;
          const gap=Math.max(a.x-b.x-b.w,b.x-a.x-a.w,a.y-b.y-b.h,b.y-a.y-a.h);
          if(gap<3.999) audit.overlap++;
          audit.minGap=Math.min(gap,audit.minGap);
        }
        if(hud.some(p=>p.width && p.height && p.left<a.x+a.w && p.right>a.x && p.top<a.y+a.h && p.bottom>a.y)) audit.hud++;
        if(m.uid===hiddenId) audit.unspotted++;
        if(m.team==='enemy') audit.red++;
        if(R.isSquadCamActive()){
          if(behind(m)) audit.overWall++;
          if(m.shieldDistance>34 && !m.attacked) audit.sky++;
          if(m.shieldDistance>20 && m.shieldDistance<=34){
            const f=(m.shieldDistance-20)/14;
            if(Math.abs(m.badgeScale-(1-.20*f))>1e-5 || Math.abs(m.alpha-(1-.55*f))>1e-5)
              audit.errors.push('distance fade '+m.uid);
            audit.fade++;
          }
        }
        if(Math.hypot(a.x+a.w/2-m.anchorX,a.y+a.h/2-2*m.badgeScale-m.anchorY)>.1) audit.shifts++;
      }
      if(window.tracking && R._unitMarches.has(tracking)){
        const b=boxes.find(m=>m.uid===tracking);
        if(!b||!root) audit.errors.push('missing moving rig or badge '+tracking);
        else {
          const h=b.typeId==='ass'?1.95:2.45;
          const q=R.camera.projectToScreen(root[0],root[1]+h,root[2],D.viewW,D.viewH,{});
          const ink=blits.find(d=>Math.abs(d[0]-b.rect.x)<.01 && Math.abs(d[1]-b.rect.y)<.01);
          if(!ink) audit.errors.push('missing stamp '+tracking);
          else {
            const lag=Math.hypot(q.x-b.anchorX,q.y-b.anchorY);
            const display=Math.hypot(q.x-ink[0]-ink[2]/2,q.y-ink[1]-ink[3]/2+2);
            audit.tracks.push([b.typeId,root[0],lag,display]);
          }
        }
      }
      return result;
    };
    window.endAudit=()=>{window.sampling=false;D.render=render;ctx.clip=clip;ctx.drawImage=draw;meta.set=set;};
    window.sampling=true;
  },{hidden,red});

  await page.evaluate(group=>{
    group.forEach((id,i)=>at(id,6,10+i));
    at(group[3],5,13);
    S.units.find(u=>u.uid===group[3]).suppressed=true;
    pose(18.5,22,29,.84);
  },group);
  await wait(420);

  await shot(0);
  const styles=await page.evaluate(()=>{
    const data=[];
    for(const [key,cv] of D._tacticalShieldStampCache){
      const pix=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data;
      let blue=0;
      for(let i=0;i<pix.length;i+=4) if(pix[i+3] && pix[i+2]>pix[i+1]) blue++;
      data.push({key,blue,w:cv.width,h:cv.height});
    }
    const backdrop=[...document.querySelectorAll('#hud-6a, #hud-6a *')].some(el=>el.getClientRects().length && getComputedStyle(el).backdropFilter!=='none');
    const bench=document.createElement('canvas');
    bench.width=1024;bench.height=96;
    const c=bench.getContext('2d'),items=D._tacticalBadgeItems.filter(o=>o.plate.unitMeta?.team==='player');
    const t=[];
    for(let j=0;j<100;j++){
      c.clearRect(0,0,1024,96);
      const start=performance.now();
      for(let k=0;k<30;k++) items[k%items.length].plate.draw(c,k*32,20,0,1);
      if(j>=20) t.push(performance.now()-start);
    }
    return {data,t,backdrop};
  });

  await page.evaluate(()=>pose(20,22,29,.85));
  await wait(250);

  await page.evaluate(id=>{at(id,6,13);pose(13,22,37,.2);},group[3]);
  await wait(300);

  await page.evaluate(({group,players})=>{
    for(const id of group){
      const [,,x,y]=players.find(u=>u[0]===id);
      at(id,x,y);
    }
    S.units.find(u=>u.uid===group[3]).suppressed=false;
  },{group,players});
  for(const id of [tank,apc,inf]){
    const [,type,x,y]=players.find(u=>u[0]===id);
    await page.evaluate(([id,x,y])=>{
      pick(id);
      pose(x*2+3,y*2+1,14,1.06,-.1);
    },[id,x,y]);
    await wait(350);
    await page.evaluate(([id,x,y,type])=>{
      const u=S.units.find(v=>v.uid===id);
      window.tracking=id;
      R.startUnitMarch3D(u,[{x,y},{x:x+1,y},{x:x+2,y}],type==='tnk'?'tracked':type==='apc'?'wheeled':'foot',S,
        {moveCamMode:'off',reverseGear:type==='apc'});
      u.x=x+2;
      if(R.isStoryMoveCamActive()) R.skipStoryMoveCam();
    },[id,x,y,type]);
    if(id===tank){
      await page.waitForFunction(([id,x])=>R._unitMarches.get(id)?.curWx>x*2+1.6,[id,x],{timeout:8000});
      await shot(1);
    }
    await page.waitForFunction(id=>!R._unitMarches.has(id),id,{timeout:10000});

    await page.evaluate(([id,x,y])=>{window.tracking=0;at(id,x,y);},[id,x,y]);
  }
  await page.evaluate(([id,ally])=>{
    pick(id,11,10);
    at(ally,9,5);
  },[inf,group[1]]);
  await page.click('#hud6a-cam-mode-btn');
  await page.waitForFunction(()=>R._squadCam?.phase==='active');
  await page.mouse.move(1000,20);
  await wait(450);

  await page.evaluate(([id,ally,red])=>{
    pick(id,16,11);
    at(ally,0,11);
    at(red,10,11);
    S.fog.player[11][10]=0;
    R.directAutoBattleSquadCam(S,id,L.uiState,{desiredYaw:Math.PI});
  },[inf,group[1],red]);
  await wait(1100);

  await page.evaluate(([id,ally,red])=>{
    pick(id,7,12);
    at(ally,9,5);
    at(red,7,7);
    S.fog.player[7][7]=0;
    R.directAutoBattleSquadCam(S,id,L.uiState,{desiredYaw:Math.PI/2});
  },[inf,group[1],red]);
  await wait(700);
  // Keep the wall test separate from the street view, which also has visible targets.
  await page.evaluate(([id,red])=>{
    pick(id,11,11);
    at(red,15,12);
    S.fog.player[12][15]=0;
    R.directAutoBattleSquadCam(S,id,L.uiState,{desiredYaw:0});
  },[inf,red]);
  await wait(1400);
  await shot(2);
  const audit=await page.evaluate(()=>{endAudit();return window.audit});

  // No canvas or matrix hooks during timing. Sample live presentation intervals
  // and the complete renderer separately, excluding camera transitions and captures.
  async function timing(pan) {
    const {raf,cpu}=await page.evaluate(async pan=>{
      const raf=[],cpu=[],render=D.render;
      D.render=function(...args){
        const start=performance.now();
        const result=render.apply(this,args);
        cpu.push(performance.now()-start);
        return result;
      };
      try {
        let last;
        for(let i=-30;i<180;i++){
          const ts=await new Promise(requestAnimationFrame);
          if(i>=0) raf.push(ts-last);
          last=ts;
          if(pan) pose(18+2.5*Math.sin(i*.025),22,29,.85);
        }
        return {raf,cpu:cpu.slice(-180)};
      } finally { D.render=render; }
    },pan);
    assert.ok(cpu.length>=150 && raf.length===180);
    return {frames:raf.length,p95FrameMs:p95(raf),p95RenderMs:p95(cpu)};
  }
  const squadTiming=await timing(false);
  await page.click('#hud6a-cam-mode-btn');
  await page.waitForFunction(()=>!R.isSquadCamEngaged());
  await page.evaluate(()=>pose(18,22,29,.85));
  await wait(600);
  const overviewTiming=await timing(true);
  const tracks=['tnk','apc','ass'].map(type=>{
    const rows=audit.tracks.filter(t=>t[0]===type);
    const xs=rows.map(t=>t[1]);
    return {type,frames:rows.length,travelM:Math.max(...xs)-Math.min(...xs),
      maxAnchorLagPx:Math.max(...rows.map(t=>t[2])),maxStampLagPx:Math.max(...rows.map(t=>t[3]))};
  });
  const report={gpu:info.gpu,scenario:info.scenario,size:info.size,frames:audit.frames,tracks,
    maxBadgeTrackingLagPx:Math.max(...tracks.flatMap(t=>[t.maxAnchorLagPx,t.maxStampLagPx])),
    iconOverlapPairsCount:audit.overlap,minimumGapPx:audit.minGap,leaderLines:audit.links,
    badgesDrawnOverSolidBuildingWallsCount:audit.overWall,distantSkyClusterBadgesCount:audit.sky,
    badgesOverlappingHudPanelsCount:audit.hud,unspottedEnemyIconsCount:audit.unspotted,
    culls:{wall:audit.wallCulls,distant:audit.rangeCulls,hud:audit.hudCulls},
    fadeSamples:audit.fade,visibleEnemySamples:audit.red,clippedFrames:audit.clips,
    backdropFilterUsed:styles.backdrop,bluePixels:styles.data.reduce((a,b)=>a+b.blue,0),
    p95ThirtyStampsMs:p95(styles.t),squadTiming,overviewTiming,
    p95FrameMs:Math.max(squadTiming.p95FrameMs,overviewTiming.p95FrameMs),errors:[...errors,...audit.errors]};
  console.log(report);
  fs.writeFileSync(path.join(refs,'fix3_bakhmut_military_badges_tracking_d3d11.json'),JSON.stringify(report,null,2)+'\n');
  assert.match(info.gpu,/GTX 1080 Ti.*Direct3D11/);
  assert.deepEqual(info.size,[1920,1080]);
  assert.equal(info.scenario,'bakhmut');
  assert.deepEqual(report.errors,[]);
  assert.ok(tracks.every(t=>t.frames>=10 && t.travelM>3));
  assert.ok(report.maxBadgeTrackingLagPx<=1.5);
  assert.ok(audit.minGap>=3.999 && audit.overlap===0 && audit.links>0);
  assert.ok(audit.red && audit.clips && audit.wallCulls && audit.rangeCulls && audit.hudCulls && audit.fade);
  assert.equal(audit.unspotted+audit.hud+audit.overWall+audit.sky,0);
  assert.ok(styles.data.some(s=>s.w===40 && s.h===48) && styles.data.some(s=>s.w===44 && s.h===40));
  assert.equal(report.bluePixels,0);
  assert.equal(report.backdropFilterUsed,false);
  assert.ok(report.p95ThirtyStampsMs<.25);
  assert.ok(report.p95FrameMs<=16.8);
  console.log('PASS');
}
fs.mkdirSync(refs,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl']});
try { await withCityServer(path.resolve('dist'),port=>run(browser,port)); }
finally { await browser.close(); }


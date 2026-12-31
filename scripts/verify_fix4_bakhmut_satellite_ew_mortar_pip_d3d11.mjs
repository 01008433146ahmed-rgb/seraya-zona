import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';

const refs=path.resolve('.research/refs');
const shots=["satellite_camera_pan_and_sector_scan_beam","autobattle_ew_turn_zero_dome_flash","fpv_midflight_beige_pip_no_early_hit"];
const p95=values=>values.slice().sort((a,b)=>a-b)[Math.ceil(values.length*.95)-1];
async function run(browser,port) {
  const {page,wait,errors}=await openCityScene(browser,port);
  page.on('console',m=>{if(m.type()==='warning' && /exception|error|failed/i.test(m.text())) console.log(m.text().slice(0,500))});
  const shot=i=>page.screenshot({path:path.join(refs,'fix4_'+shots[i]+'_d3d11.png')});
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
    return {gpu:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      size:[innerWidth,innerHeight],scenario:S.scenarioId,
      units:S.units.map(({uid,typeId,x,y,team})=>[uid,typeId,x,y,team])};
  });
  const players=info.units.filter(u=>u[4]==='player');
  const uid=type=>players.find(u=>u[1]===type)[0];
  const inf=uid('ass');
  await page.mouse.move(1000,20);

  console.log(info.gpu,info.size,info.scenario);
  assert.match(info.gpu,/Direct3D11|D3D11/i);
  assert.deepEqual(info.size,[1920,1080]);
  assert.equal(info.scenario,'bakhmut');
  const installScanProbe=page=>page.evaluate(()=>{
    window.scans=[];
    const radio=L.playTacticalRadio;
    L.playTacticalRadio=function(key,...args){
      if(key==='tact1_satellite' && R._satRevealWave) scans.at(-1).radio=R._satRevealWave.elapsed;
      return radio.call(this,key,...args);
    };
    const step=R._stepSatelliteShot;
    R._stepSatelliteShot=function(s,w){
      if(!w.elapsed) scans.push({x:w.wx,z:w.wz,contacts:w.shot.contacts.length,pan:w.panMs,maxError:0,early:0,late:0,visible:0});
      step.call(this,s,w);
      const p=scans.at(-1),t=(w.elapsed-w.panMs)/w.duration;
      if(t>=0 && t<1){
        const pt=R.camera.projectToScreen(w.wx,.3,w.front*2,1920,1080,{});
        if(pt.y>=0 && pt.y<=1080){
          p.beamStart??=w.elapsed;
          p.beamEnd=w.elapsed;
        }
        p.start??=w.elapsed;
        p.end=w.elapsed;
        p.maxError=Math.max(p.maxError,Math.hypot(this.camera.targetX-w.wx,this.camera.targetZ-w.wz));
      }
      for(const u of w.shot.contacts){
        const a=this.getSatelliteRevealFactor(u.x,u.y);
        if(w.front<u.y && a>0) p.early++;
        if(w.front>u.y+1 && a<1) p.late++;
      }
      p.visible=w.shot.contacts.length-w.pending.length;
      p.total=w.elapsed;
    };
  });
  function checkScan(p){
    assert.deepEqual([p.x,p.z],[19,7]);
    assert.ok(p.maxError<=2.5 && p.beamEnd-p.beamStart>=900 && p.end-p.start>=1050);
    assert.ok(p.contacts>0 && p.visible===p.contacts && !p.early && !p.late);
    assert.ok(p.radio>=p.start && p.radio<=p.end && p.total-p.end>=650);
  }
  await installScanProbe(page);
  const ew=await page.evaluate(async(id)=>{
    const station=S.units.find(u=>u.team==='enemy'&&u.typeId==='ew');
    const {x,y}=station;
    pick(id);
    const count=async()=>{
      await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
      return R._ewDomeTelemetry.enemyVisibleCount;
    };
    const hidden=await count();
    const drone=S.units.find(u=>u.uid===id);
    const ox=drone.x,oy=drone.y;
    drone.x=x-1;drone.y=y;
    station.spotted=true;
    S.fog.player[y][x]=0;
    const visible=await count();
    drone.x=ox;drone.y=oy;
    station.spotted=false;
    S.fog.player[y][x]=1;
    return {hidden,visible,hiddenAgain:await count()};
  },uid('fpv'));
  console.log({ew});
  assert.deepEqual(ew,{hidden:0,visible:1,hiddenAgain:0});
  await page.evaluate(id=>pick(id),inf);
  await page.click('#hud6a-btn-satellite',{timeout:4000});
  await page.waitForFunction(()=>R._satRevealWave?.elapsed>805,null,{timeout:5000});

  const beam=await page.evaluate(()=>{
    const canvas=document.createElement('canvas');
    canvas.width=1920;canvas.height=1080;
    const ctx=canvas.getContext('2d');
    R.drawSatelliteScan(ctx,S);
    const data=ctx.getImageData(0,0,1920,1080).data;
    let pixels=0,blue=0;
    for(let i=0;i<data.length;i+=4) if(data[i+3]){
      pixels++;
      if(data[i+2]>data[i+1]) blue++;
    }
    return {pixels,blue};
  });
  await shot(0);
  await page.mouse.move(860,20);
  await page.waitForFunction(()=>!R._satRevealWave);
  const manual=await page.evaluate(()=>scans[0]);
  console.log({manual,beam});
  assert.ok(beam.pixels>10000 && !beam.blue);
  checkScan(manual);
  await page.evaluate(async()=>{
    const c=window.C=await L._ensureDemo3dController(true);
    window.pip={pipPrematureHitBadge:false};
    c.playShot({attackerTypeId:'fpv',targetTypeId:'tnk',attackerName:'БПЛА-1',lang:'ru',damageDealt:48,durationSec:4,
      onImpact:()=>{pip.impact=c.badgeEl.textContent;pip.impactTime=c.currentRun.elapsedSec}});
    const check=()=>{
      if(!c.currentRun || c.currentRun.impactFired)return;
      if(/ПОПАДАНИЕ|HIT|48/.test(c.badgeEl.textContent)) pip.pipPrematureHitBadge=true;
      requestAnimationFrame(check);
    };
    check();
  });
  await page.waitForFunction(()=>{
    if(!C.currentRun || C.currentRun.elapsedSec/C.currentRun.durationSec<.5)return false;
    C.pause();
    return true;
  });
  await shot(2);
  await page.evaluate(()=>{
    const c=C, scene=c.scene, hidden=[], bg=scene.background;
    pip.t=c.currentRun.elapsedSec/c.currentRun.durationSec;
    pip.mid=c.badgeEl.textContent;
    scene.traverse(o=>{
      if(o.visible && (o.isMesh || o.isSprite || o.isPoints || o.isLine) && o.material?.name!=='BakhmutPanel'){
        hidden.push(o);o.visible=false;
      }
    });
    scene.background=null;
    const gl=c.renderer.getContext(),w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    c.renderer.render(scene,c.camera);
    const buf=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,buf);
    let blue=0,n=0;
    for(let i=0;i<buf.length;i+=4)if(buf[i]+buf[i+1]+buf[i+2]>20){
      n++;if(buf[i+2]>buf[i+1])blue++;
    }
    pip.panelPixels=n;pip.pipBlueCyanBuildingPixels=blue;
    scene.background=bg;for(const o of hidden)o.visible=true;
    c.renderer.render(scene,c.camera);
    C.resume();
  });
  await page.waitForFunction(()=>!C.currentRun);
  const pipResult=await page.evaluate(()=>pip);
  console.log(pipResult);
  assert.ok(pipResult.t>=.49 && pipResult.t<.53 && !pipResult.pipPrematureHitBadge);
  assert.match(pipResult.mid,/НАВЕДЕНИЕ|ЗАХОД НА ЦЕЛЬ/);
  assert.match(pipResult.impact,/ПОПАДАНИЕ.*48/);
  assert.ok(pipResult.panelPixels>1000 && !pipResult.pipBlueCyanBuildingPixels);
  // Measure presentation intervals in a separate pass, without screenshots or readPixels.
  await page.evaluate(()=>{
    const a=window.profile={deltas:[],cuts:[],launches:[],writes:[],shells:{},builds:R._perfStartup.ensureTerrainBuilds};
    const upload=R.cache.upload;
    R.cache.upload=function(k,...args){
      if(a.live && /^(ov:ground|cut|bldg)/.test(k))a.writes.push([k,R._frameCounter-a.launches.at(-1).frame]);
      return upload.call(this,k,...args);
    };
    const toggle=R._applyComponentAutoCutImmediate;
    R._applyComponentAutoCutImmediate=function(...args){
      const start=performance.now();
      const result=toggle.apply(this,args);
      if(a.live)a.cuts.push(performance.now()-start);
      return result;
    };
    let last;
    const tick=ts=>{
      if(a.live && last){
        a.deltas.push(ts-last);
        for(const f of R._fx3d)if(f.isMortarShell || f.arta152Impact)a.shells[f.kind]=(a.shells[f.kind]||0)+1;
      }
      last=ts;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const stress=await page.evaluate(async()=>{
    const a=profile;
    const wait=ms=>new Promise(r=>setTimeout(r,ms));
    const mortars=S.units.filter(u=>u.team==='player'&&u.typeId==='mor');
    const buildings=R._buildingComponents.filter(c=>c.cells.length && c.maxHeight>1.8);
    L.uiState.autoBattleActive=true;
    await wait(500);
    for(let j=0;j<3;j++){
      const shooter=mortars[j%2];
      const cells=buildings.slice(j,j+4).map(c=>c.cells[0]);
      const {gx,gy}=cells[0];
      await new Promise(resolve=>requestAnimationFrame(()=>{
        a.live=true;
        a.launches.push({frame:R._frameCounter,blocks:cells.length,units:S.units.filter(u=>u.alive).length});
        for(const b of cells)R.openBuildingCutAtTile(S,b.gx,b.gy,950);
        if(j<2)R.recordUnitFire(shooter.uid,shooter.x,shooter.y,gx,gy,{spriteType:'mor',warhead:'he_area'});
        else R.triggerHqArtillerySalvo3D(gx,gy,{count:5,firstDelayMs:60});
        resolve();
      }));
      await wait(1000);
      a.live=false;
      await wait(800);
    }
    L.uiState.autoBattleActive=false;
    return {...a,builds:R._perfStartup.ensureTerrainBuilds-a.builds};
  });
  const reportTimes=deltas=>({maxFrameDeltaMs:Math.max(...deltas),p95FrameMs:p95(deltas),frames:deltas.length});
  const checkTimes=deltas=>{
    const times=reportTimes(deltas);
    console.log(times);
    assert.ok(deltas.length>0 && times.maxFrameDeltaMs<=24 && times.p95FrameMs<=16.8);
  };
  console.log({shells:stress.shells,launches:stress.launches,cutMs:Math.max(...stress.cuts),rebuilds:stress.builds,writes:stress.writes});
  assert.ok(stress.launches.every(x=>x.units>=20 && x.blocks>=2 && x.blocks<=6));
  assert.ok(stress.shells.arc_shell && stress.shells.hq_arta152_shell && !stress.builds);
  assert.ok(stress.cuts.length>0 && Math.max(...stress.cuts)<.15);
  assert.ok(stress.writes.every(([k,f])=>k==='ov:ground' && f>2));
  checkTimes(stress.deltas);
  assert.deepEqual(errors,[]);
  await page.close();
  const squadScene=await openCityScene(browser,port);
  await checkSquad(squadScene);
  async function checkSquad({page,wait,errors}){
    await installScanProbe(page);
    await page.evaluate(()=>{
      window.pick=(id,x,y)=>{
        Object.assign(S.units.find(u=>u.uid===id),{x,y});
        L.selectUnitById(id,{noCamera:true});
      };
    });
    await page.click('#hud6a-cam-mode-btn');
    await page.waitForFunction(()=>R._squadCam?.phase==='active',null,{timeout:5500});
    const sq=await page.evaluate(()=>{
      const eye=R.camera.eyePos.slice();
      const ok=L.triggerSectorSatellitePulse();
      return {y:eye[1],uid:R._squadCam?.unitId,ok};
    });
    await page.waitForFunction(()=>R._satRevealWave?.elapsed>1510,null,{timeout:5000});
    const elevated=await page.evaluate(()=>[R.camera.eyePos[1],R.isSatelliteOverview(),L.renderer._markerStatsScratch?.visibleEnemies]);
    await page.waitForFunction(()=>!R._satRevealWave);
    await wait(200);
    const returned=await page.evaluate(()=>[R.camera.eyePos[1],R._squadCam?.unitId,R._squadCam?.phase]);
    console.log({sq,elevated,returned});
    await page.click('#hud6a-cam-mode-btn');
    await page.waitForFunction(()=>!R._squadCam,null,{timeout:5500});
    assert.ok(sq.ok && elevated[0]>sq.y+10 && elevated[1] && elevated[2]>0);
    assert.ok(returned[1]===sq.uid && returned[2]==='active' && Math.abs(returned[0]-sq.y)<.5);
    checkScan(await page.evaluate(()=>scans[0]));
    const sync=await page.evaluate(async()=>{
      const c=await L._ensureDemo3dController(true);
      const u=S.units.find(u=>u.team==='player'&&u.typeId==='fpv');
      const target=S.units.find(u=>u.team==='enemy'&&u.x===5&&u.y===3);
      const data={};
      const impact=c.syncFlightImpact;
      c.syncFlightImpact=function(f){
        data.world=R._frameCounter;
        impact.call(this,f);
        data.label=this.badgeEl.textContent;
      };
      const fire=c._fireImpactOnce;
      c._fireImpactOnce=function(run,meta){
        if(!run.impactFired)data.pip=R._frameCounter;
        return fire.call(this,run,meta);
      };
      pick(u.uid,5,4);
      S.pendingCombat={attackerId:u.uid,defenderId:target.uid,tx:target.x,ty:target.y};
      L.confirmCombat();
      for(let i=0;i<300 && !data.world;i++){
        await new Promise(requestAnimationFrame);
        if(c.currentRun?.flight)data.peak=Math.max(data.peak||0,c.currentRun.flight.progress());
      }
      return {...data,active:c.active,uid:S.selectedUnitId,pending:S.pendingCombat?.tx};
    });
    console.log({sync});
    assert.ok(sync.peak>0 && sync.world>0 && sync.world===sync.pip);
    assert.match(sync.label,/ПОПАДАНИЕ|УНИЧТОЖЕН/);
    assert.deepEqual(errors,[]);
    await page.close();

  }
  const next=await openCityScene(browser,port);
  await auto(next.page);
  async function auto(page){
    await installScanProbe(page);
    await page.evaluate(()=>{
      window.autoAudit={frames:0,domes:0,types:{},last:0,deltas:[],fpvFrames:0};
      const audit=window.autoAudit;
      const tick=ts=>{
        if(L.uiState.autoBattleActive){
          audit.frames++;
          audit.domes=Math.max(audit.domes,R._visibleEwDomesCount||0,R._ewDomeCount||0);
          const u=S.units.find(u=>u.uid===S.selectedUnitId);
          if(u)audit.types[u.typeId]=(audit.types[u.typeId]||0)+1;
          if(R._fx3d.some(f=>f.kind==='fpv_dive' && !f.isFiber))audit.fpvFrames++;
          if(R._fx3d.some(f=>f.isMortarShell || f.arta152Impact)){
            if(audit.last)audit.deltas.push(ts-audit.last);
          }
        }
        audit.last=ts;
        requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    await page.click('#hud6a-autobattle-btn',{timeout:5000});
    await page.evaluate(()=>{L._autoBattle.speed=4;L._syncAutoBattleUiState()});
    await page.waitForFunction(()=>S.units.find(u=>u.uid===S.selectedUnitId)?.typeId==='ew',null,{timeout:15000});
    // Exercise simultaneous EW selection + FPV launch in the live commander loop.
    // This additional visual event does not consume an order or change the simulation.
    await page.evaluate(()=>{
      const drone=S.units.find(u=>u.typeId==='fpv'&&u.team==='player');
      R.recordUnitFire(drone.uid,drone.x,drone.y,7,5,{spriteType:'fpv',warhead:'top_attack',flightMs:1600});
    });
    await page.waitForFunction(()=>autoAudit.fpvFrames>0);
    await page.screenshot({path:path.join(refs,'fix4_'+shots[1]+'_d3d11.png')});
    // Bring the radio drone into range of a revealed squad for the actual AI order.
    await page.evaluate(()=>{
      const drone=S.units.find(u=>u.typeId==='fpv'&&u.team==='player');
      if(!S.units.some(u=>u.x===5&&u.y===4&&u.alive))Object.assign(drone,{x:5,y:4});
    });
    for(let i=0;i<60;i++){
      await page.waitForTimeout(4000);
      const st=await page.evaluate(()=>[S.turn,S.activeTeam,L.uiState.autoBattleActive,S.over,L._autoBattleTelemetry?.orders?.at(-1),autoAudit.deltas.length,autoAudit.domes]);
      if(i%4===0) console.log(JSON.stringify(st));
      if(st[0]>2 || st[3] || !st[2])break;
    }
    const stats=await page.evaluate(()=>({audit:autoAudit,scan:scans[0],turn:S.turn,
      droneAttacks:L._autoBattleTelemetry.orders.filter(o=>o.type==='attack' && o.unitId===S.units.find(u=>u.typeId==='fpv'&&u.team==='player')?.uid).length,
      orders:L._autoBattleTelemetry.orders.slice(0,2)}));
    const {audit,scan,orders,turn}=stats;
    console.log({turn,droneAttacks:stats.droneAttacks,scan,types:audit.types,frames:audit.frames,visibleEwDomesDuringAutoBattle:audit.domes,fpvFrames:audit.fpvFrames});
    assert.ok(turn>=3 && audit.types.ew && audit.types.fpv && audit.fpvFrames && audit.domes===0);
    assert.ok(stats.droneAttacks>0);
    checkScan(scan);
    assert.ok(orders[0].type==='satellite' && !orders[0].camSkipped && orders[1].started-orders[0].started>=scan.end+650);
    checkTimes(audit.deltas);
    assert.deepEqual(next.errors,[]);
    console.log('PASS');
  }
}
fs.mkdirSync(refs,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl']});
try { await withCityServer(path.resolve('dist'),port=>run(browser,port)); }
finally { await browser.close(); }

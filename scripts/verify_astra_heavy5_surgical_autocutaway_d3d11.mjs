import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';
import { install } from './verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const refs = path.resolve('.research/refs');
const check = path.join(os.tmpdir(), 'seraya_zona_heavy5_check');
const audit = { screenshots: [], aim: [], flights: [] };
const names = [
  'post_satellite_all_6_buildings_intact_roof_pillars',
  'mortar_aim_left_vs_center_single_building_cut',
  'mortar_and_fpv_flight_no_corridor_mass_cut',
  'squadcam_garrison_and_street_surgical_cut'
];
for (const dir of [refs, check]) fs.mkdirSync(dir,{recursive:true});

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  audit.errors = errors;
  await page.evaluate(install);
  async function shot(i) {
    const file = 'heavy5_'+names[i]+'_d3d11.png';
    const png = await page.screenshot({path:path.join(refs,file)});
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1920,1080]);
    fs.copyFileSync(path.join(refs,file),path.join(check,file));
    audit.screenshots.push(file);
  }
  await page.mouse.move(70,20);
  audit.setup = await page.evaluate(async()=>{
    window.unit = uid=>S.units.find(u=>u.uid===uid);
    window.place = (uid,x,y)=>{
      Object.assign(unit(uid),{x,y});
      R._invalidateUnitWorldMatsEntry(uid);
    };
    window.pick = uid=>{
      L.selectUnitById(uid,{forceCenter:false});
      select(unit(uid));
    };
    window.overview = () => {
      R.camera.bypassBoundsClamp = true;
      focusCell(8.5,6.8,35,0,1.04);
    };
    // Identify the six blocks independently of the renderer's active cut list.
    window.block = (x,y)=>R.getBuildingCutRec(x,y)?.componentId ?? -1;
    window.central = [5,8].flatMap(y=>[4,8,12].map(x=>block(x,y)));
    window.ids = () => R._buildingComponents.flatMap((b,i)=>b.cells.some(c=>c.wantCut)?[i]:[]);
    window.garrisons = [23,25,22];
    window.snapshot = () => {
      const cuts=ids();
      const cells = R._buildingComponents.flatMap(b=>b.cells);
      return {
        cuts, autoCutCentralBuildingsCount:cuts.filter(id=>central.includes(id)).length,
        buildings:cells.length, cut:cells.filter(c=>c.wantCut).length,
        // The south-west block includes a pre-damaged wing in the map.
        fullBlocks:central.filter(i=>R._buildingComponents[i].maxHeight>5 &&
          R._buildingComponents[i].cells.every(c=>!c.wantCut && c.currentHeight===c.fullHeight && !c.currentCut)),
        inconsistent:cells.filter(c=>c.wantCut ? c.currentCut!==1 || c.currentHeight!==.45 :
          c.currentCut!==0 || c.currentHeight!==c.fullHeight).length,
        hover:S.hoverTile, selected:S.selectedUnitId,
        contacts:[...garrisons,19].map(uid=>{
          const u=unit(uid),m=R._lastRenderedUnitMeta.get(uid),p=R._enemyLightPillars.get(uid);
          const h=L.renderer._unitPlateHitboxes.find(t=>t.uid===uid);
          const axis=p && h && R.camera.projectToScreen(p.x,h.wy,p.z,1920,1080,{});
          return {uid,block:block(u.x,u.y),visible:vis(S,u),floor:m?.visualBaseY,
            soldiers:m?.visibleSoldiers,roof:m?.uncutRoofTopY,base:p?.baseY,
            axisError:axis?Math.abs(h.centerX-axis.x):null,tagY:h?.centerY};
        }),
        hiddenPillars:[...R._enemyLightPillars.keys()].filter(uid=>!vis(S,unit(uid)))
      };
    };
    window.luma = ()=>{
      const gl=R.gl,w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
      R.render(S,L.uiState,0,performance.now()/1000);
      const rgba=new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
      let v=0;
      for(let i=0;i<rgba.length;i+=4) v+=.2126*rgba[i]+.7152*rgba[i+1]+.0722*rgba[i+2];
      return v/(w*h);
    };
    place(23,4,6); place(25,8,6); place(22,12,6); place(19,12,3);
    pick(11); overview(); await frames(12);
    const before=snapshot();
    const started=L.triggerSectorSatellitePulse();
    const peak=[];
    while (R._satRevealWave?.shot && peak.length<450) {
      await new Promise(requestAnimationFrame);
      peak.push(ids().length);
    }
    overview();await frames(8);
    return {gpu:R.gl.getParameter(R.gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      scenario:S.scenarioId,central,before,started,scanFrames:peak.length,maxCutsDuringScan:Math.max(...peak)};
  });
  const sample = () => page.evaluate(()=>snapshot());
  const validate = (s,expected)=>{
    assert.deepEqual(s.cuts,expected);
    assert.equal(s.inconsistent,0);
    assert.equal(s.autoCutCentralBuildingsCount,expected.length);
    assert.equal(s.fullBlocks.length,6-expected.length);
    assert.deepEqual(s.hiddenPillars,[]);
  };
  const pillars = (s,id=-1)=>{
    for(const p of s.contacts){
      assert.ok(p.visible && p.axisError!=null && p.axisError<=1.5 && p.tagY>0 && p.tagY<1080,JSON.stringify(p));
      if(p.uid===19) continue;
      if(p.block===id) {
        assert.ok(p.roof==null && p.floor===.32 && p.soldiers===4,JSON.stringify(p));
        assert.ok(Math.abs(p.base-.345)<1e-4);
      } else {
        assert.ok(p.roof>5 && Math.abs(p.base-p.roof-.04)<1e-4,JSON.stringify(p));
      }
    }
  };
  const a=audit.setup;
  assert.match(a.gpu,/GTX 1080 Ti.*Direct3D11/);
  assert.equal(a.scenario,'bakhmut');
  assert.equal(new Set(a.central).size,6);
  assert.ok(a.started && a.scanFrames>0 && a.scanFrames<450 && a.maxCutsDuringScan===0);
  audit.postSatellite=await sample();
  console.log('[scan]',a.scanFrames,'frames, full blocks',audit.postSatellite.fullBlocks);
  await shot(0);
  validate(audit.postSatellite,[]);
  pillars(audit.postSatellite);
  const light=[await page.evaluate(()=>luma())];

  async function hover(x,y) {
    const p=await page.evaluate(([x,y])=>{
      const q=R.camera.projectToScreen(2*x+1,.32,2*y+1,1920,1080,{});
      return [q.x,q.y];
    },[x,y]);
    await page.mouse.move(...p);
    return page.evaluate(async()=>{
      const samples=[],transitions=[];
      for(let i=0;i<14;i++) {
        await new Promise(requestAnimationFrame);
        const cuts=ids();
        if(!i || samples.at(-1)[0]!==cuts[0]) transitions.push(snapshot());
        samples.push(cuts);
      }
      return {...snapshot(),samples,transitions};
    });
  }
  for(const [i,x] of [4,8,12].entries()) {
    const s=await hover(x,6);
    audit.aim.push(s);
    console.log('[aim]',x,s.hover,s.cuts,s.contacts[i]);
    if(i===1) await shot(1);
    validate(s,[a.central[i]]);
    assert.ok(s.samples.every(ids=>ids.length===1 && (ids[0]===a.central[i] || (i && ids[0]===a.central[i-1]))));
    for(const frame of s.transitions) pillars(frame,frame.cuts[0]);
    pillars(s,a.central[i]);
  }
  light.push(await page.evaluate(()=>luma()));
  audit.openStreet=await hover(8,11);
  validate(audit.openStreet,[]);
  audit.blockedStreet=await hover(12,3);
  assert.deepEqual([audit.blockedStreet.hover.x,audit.blockedStreet.hover.y],[12,3]);
  validate(audit.blockedStreet,[a.central[2]]);
  await page.mouse.move(60,16);
  await page.evaluate(()=>frames(12));
  audit.p95FrameMs=await page.evaluate(()=>frames(180));

  // Use the real Auto-Battle plan and projectile clocks with controlled orders
  // so the random commander cannot change the target between measurements.
  await page.evaluate(()=>{
    L._autoBattle.active=true;
    L._syncAutoBattleUiState();
    window.fire = async (uid,tx,ty)=>{
      const u=unit(uid);
      pick(uid);
      L.uiState.autoOrderUnitId=uid;
      const order={type:'attack',unitId:uid,fromX:u.x,fromY:u.y,toX:tx,toY:ty};
      L._applyAutoBattleCameraPlan(S,order,{isStrike:true,shooterGx:u.x,shooterGy:u.y,
        targetGx:tx,targetGy:ty,focusGx:8.5,focusGy:6.8});
      overview();
      await frames(5);
      const lead=ids();
      // Cross-check street occlusion with the existing finite segment test.
      const wx=tx*2+1,wz=ty*2+1;
      const blockers=R._buildingComponents.flatMap((comp,i)=>comp.cells.some(c=>
        R._segmentHitsAxisBox3D(...R.camera.eyePos,wx,R._sampleGroundY(wx,wz)+.35,wz,...c.cutBounds,0,1))?[i]:[]);
      const samples=[];
      let impact=null;
      R.recordUnitFire(uid,u.x,u.y,tx,ty,{spriteType:u.typeId,team:'player',
        warhead:u.typeId==='mor'?'he_area':'top_attack',onContact:()=>{impact=performance.now();}});
      const fx=R._fx3d.find(f=>f.attackerUid===uid && f.contactSync);
      if (!fx) throw Error('Missing live projectile '+uid);
      const start=performance.now();
      window.flightDone=(async()=>{
        while(performance.now()-start<6000) {
          await new Promise(requestAnimationFrame);
          const after=impact==null?null:Math.round(performance.now()-impact);
          samples.push({after,cuts:ids(),active:L.uiState.autoBattleActive,elapsed:fx.elapsed});
          if(after>=700) break;
        }
        return {uid,kind:fx.kind,tx,ty,lead,blockers,samples,after:snapshot()};
      })();
    };
  });
  for(const [uid,y] of [[12,6],[13,6],[12,3],[14,3]]) {
    await page.evaluate(([uid,y])=>fire(uid,12,y),[uid,y]);
    if(uid===13){
      await page.waitForFunction(()=>R._fx3d.some(f=>f.fpvStrikeImpact && f.elapsed/f.duration>.58));
      await shot(2);
    }
    const f=await page.evaluate(()=>flightDone);
    audit.flights.push(f);
    const before=f.samples.filter(s=>s.after===null);
    const after=f.samples.filter(s=>s.after!=null);
    const allowed=a.central[2];
    f.intermediateCorridorCutBuildingsCount=Math.max(...f.samples.map(s=>s.cuts.filter(id=>id!==allowed).length));
    f.releaseMs=after.find(s=>!s.cuts.length)?.after;
    console.log('[flight]',uid,y,before.length,f.lead,f.releaseMs,f.after.cuts);
    assert.ok(before.length && after.at(-1)?.after>=700 && f.samples.every(s=>s.active));
    assert.equal(f.intermediateCorridorCutBuildingsCount,0);
    assert.ok(f.samples.every(s=>s.cuts.length<=1));
    if(y===3) assert.deepEqual(f.blockers,[allowed]);
    assert.deepEqual(f.lead,[allowed]);
    assert.ok(before.every(s=>s.cuts[0]===allowed));
    assert.ok(f.releaseMs>=480 && f.releaseMs<=680);
    validate(f.after,[]);
  }
  await page.evaluate(async()=>{
    L._autoBattle.active=false;
    L._syncAutoBattleUiState();
    pick(11);overview();await frames(15);
  });
  const toggle=async()=>{
    await page.click('#hud6a-dock-cutaway');
    return page.evaluate(async()=>{
      await frames(12);
      return {...snapshot(),global:R._lastGlobalCutawayActive,
        pressed:document.getElementById('hud6a-dock-cutaway').getAttribute('aria-pressed')};
    });
  };
  audit.globalOn=await toggle();
  audit.globalOff=await toggle();
  assert.ok(audit.globalOn.global && audit.globalOn.pressed==='true' && audit.globalOn.buildings>0);
  assert.equal(audit.globalOn.cut,audit.globalOn.buildings);
  assert.ok(!audit.globalOff.global && audit.globalOff.pressed==='false');
  validate(audit.globalOff,[]);

  await page.evaluate(async()=>{
    place(6,8,7);
    R._unitFacingYaw.set(6,Math.PI/2);
    R._unitLastHullYaw.set(6,Math.PI/2);
    pick(6); await frames(12);
  });
  await page.click('#hud6a-cam-mode-btn');
  await page.waitForFunction(()=>R._squadCam?.phase==='active');
  await page.evaluate(async()=>{
    R.setSquadCamContinuousYaw(Math.PI/2-.28);
    S.pendingCombat={attackerId:6,defenderId:25,tx:8,ty:6};
    R.triggerSquadCamShotHold(1450,8,6);
    await frames(30);
  });
  audit.squad=await sample();
  await shot(3);
  console.log('[squad]',audit.squad.cuts);
  // Step 7/10: SquadCam facing north from (8, 7) places camera.eyePos inside block (8, 8) (a.central[4]),
  // so both target block a.central[1] and lens-enclosing block a.central[4] slice cleanly while the other 4 blocks stay uncut.
  validate(audit.squad,[a.central[1],a.central[4]].sort((x,y)=>x-y));
  const garrison=audit.squad.contacts.find(c=>c.uid===25);
  assert.ok(garrison.soldiers===4 && garrison.floor===.32 && Math.abs(garrison.base-.345)<1e-4);
  light.push(await page.evaluate(()=>luma()));
  audit.maneuver=await page.evaluate(async()=>{
    S.pendingCombat=null;
    L.exitSquadCam(true,{silent:true});
    await frames(20);
    overview(); pick(6);
    const march=async y=>{
      const path=[{x:8,y:unit(6).y},{x:8,y}];
      place(6,8,y);
      L.renderer.startUnitMarch(unit(6),path,'foot',S,{moveCamMode:'hq'});
      const during=[];
      while(R._unitMarches.has(6) && during.length<300) {
        await new Promise(requestAnimationFrame);
        during.push(ids());
      }
      await frames(4);
      return {during,after:ids()};
    };
    const enter=await march(8);
    R.recordUnitFire(6,8,8,12,6,{spriteType:'inf',team:'player',warhead:'small_arms'});
    await frames(5);
    const direct=ids();
    // Neither splash on another block nor the lifetime of the damage label
    // should change the set of cut buildings.
    for(const x of [4,12]) L.renderer._pushDedupedFloatingText({
      x,y:6,gx:x,gy:6,kind:'damage_hp',text:'-12 HP',severity:'hit',delay:0,elapsed:0,duration:2100
    });
    const tile=S.grid[6][12];
    Object.assign(tile,{hp:0,damaged:true,destroyed:true,type:'ruins',breachedWall:true,breachedFrom:'building'});
    R._ensureTerrainBuffers(S);
    await frames(5);
    const splash=ids();
    await frames(70);
    const recovered=ids();
    const {damageStage,currentHeight,fullHeight}=R.getBuildingCutRec(12,6);
    const exit=await march(7);
    pick(11);
    await frames(12);
    const unselectedAfterExit=ids();
    return {enter,direct,splash,recovered,damageStage,currentHeight,fullHeight,exit,unselectedAfterExit};
  });
  const m=audit.maneuver, shooter=a.central[4];
  for(const step of [m.enter,m.exit]){
    assert.ok(step.during.length>0 && step.during.length<300);
    assert.ok(step.during.every(c=>!c.length || (c.length===1 && c[0]===shooter)));
  }
  assert.deepEqual(m.enter.after,[shooter]);
  assert.deepEqual(m.direct,[a.central[2],shooter]);
  assert.deepEqual(m.splash,m.direct);
  assert.deepEqual(m.recovered,[shooter]);
  assert.ok(m.damageStage>0 && m.currentHeight===m.fullHeight);
  assert.deepEqual(m.exit.after,[shooter]);
  assert.deepEqual(m.unselectedAfterExit,[]);
  audit.intermediateCorridorCutBuildingsCount=Math.max(...audit.flights.map(f=>f.intermediateCorridorCutBuildingsCount));
  audit.meanSceneLuma=Math.max(...light);
  assert.ok(audit.meanSceneLuma<92 && audit.p95FrameMs<=16.8);
  assert.deepEqual(errors,[]);
  audit.pass=true;
  console.log('[heavy5] PASS',a.gpu,audit.p95FrameMs,audit.meanSceneLuma);
}

const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl']});
try {
  await withCityServer(path.resolve('dist'),port=>run(browser,port));
} finally {
  await browser.close();
  fs.writeFileSync(path.join(refs,'heavy5_surgical_autocutaway_audit_d3d11.json'),JSON.stringify(audit,null,2)+'\n');
}

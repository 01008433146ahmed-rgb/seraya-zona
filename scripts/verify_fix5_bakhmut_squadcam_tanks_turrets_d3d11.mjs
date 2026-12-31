import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';

const refs=path.resolve('.research/refs');
const shots=["squadcam_garrison_cutaway_no_concrete_shaft","squadcam_tank_shot_target_visible_full_street","tank_hull_and_turret_aimed_east_at_enemy","bakhmut_final_clean_battle_overview"];
async function run(browser,port) {
  const {page,wait,errors}=await openCityScene(browser,port);
  const shot=i=>page.screenshot({path:path.join(refs,'fix5_'+shots[i]+'_d3d11.png')});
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
  await page.mouse.move(1000,20);

  console.log(info.gpu,info.size,info.scenario);
  assert.match(info.gpu,/D3D11|Direct3D11/i);
  assert.deepEqual(info.size,[1920,1080]);
  assert.equal(info.scenario,'bakhmut');
  const tank=uid('tnk'),foot=uid('inf');
  await page.evaluate(()=>{
    window.U=id=>S.units.find(u=>u.uid===id);
    window.put=(id,x,y)=>Object.assign(U(id),{x,y});
    window.expose=id=>{
      const u=U(id);
      u.spotted=true;
      u.concealedFor.player=false;
      S.fog.player[u.y][u.x]=0;
    };
    window.sample=()=>{
      const c=R.camera,frame=R._squadCam?.cityFrame;
      const proj=p=>c.projectToScreen(...p,1920,1080,{});
      const visible=frame?proj(frame.target):null;
      return {eye:Array.from(c.eyePos),look:[c.targetX,c.targetZ],uid:R._squadCam?.unitId,
        active:frame?.uid,garrison:frame?.garrison,visible,cuts:R._buildingComponents.flatMap((b,i)=>b.cells.some(o=>o.wantCut)?[i]:[])};
    };
  });
  const degrees=a=>Math.abs(Math.atan2(Math.sin(a),Math.cos(a)))*180/Math.PI;
  const inside=p=>p?.visible && p.x>0 && p.x<1920 && p.y>0 && p.y<1080;
  const squad=async on=>{
    await page.click('#hud6a-cam-mode-btn');
    await page.mouse.move(910,15);
    await page.waitForFunction(on=>on?R._squadCam?.phase==='active':!R._squadCam,on,{timeout:6500});
    await wait(420);
  };
  await wait(400);
  await shot(3);
  await page.evaluate(id=>{
    put(25,7,2);
    pick(id,7,5);
    expose(25);
  },foot);
  await squad(true);
  const garrison=await page.evaluate(()=>{
    const {eye}=sample(), m=R.camera.invVpMat;
    // Trace viewport samples only as far as the squad. Distant facades are scenery.
    const walls=R._buildings.filter(b=>b?.cutBounds && !b.wantCut && !b.isOutskirts);
    if (!walls.length) throw new Error('Missing facade bounds');
    let blocked=0;
    for(let j=0;j<15;j++) for(let i=0;i<27;i++){
      const nx=2*(i+.5)/27-1, ny=2*(j+.5)/15-1;
      const q=[0,1,2,3].map(k=>m[k]*nx+m[k+4]*ny+m[k+12]);
      const ray=eye.map((e,k)=>q[k]/q[3]-e);
      const length=Math.hypot(...ray);
      if(!(length>0)) throw new Error('Invalid camera ray');
      if(walls.some(({cutBounds:b})=>{
        let near=0,far=6.1;
        for(let k=0;k<3;k++){
          const d=ray[k]/length;
          if(Math.abs(d)<1e-7){
            if(eye[k]<b[k] || eye[k]>b[k+3])return false;
            continue;
          }
          const a=(b[k]-eye[k])/d, z=(b[k+3]-eye[k])/d;
          near=Math.max(near,Math.min(a,z));
          far=Math.min(far,Math.max(a,z));
          if(near>far)return false;
        }
        return true;
      }))blocked++;
    }
    const screenWallOcclusionRatio=blocked/(27*15);
    return {cameraEyeY:eye[1],screenWallOcclusionRatio,
      cameraTrappedInConcreteShaft:screenWallOcclusionRatio>.35,
      garrisonBuildingCutawayActive:sample().garrison && R.getBuildingCutRec(7,5)?.wantCut &&
        R.getBuildingCutawayFactor(7,5)>=.85};
  });
  console.log(garrison);
  assert.equal(garrison.garrisonBuildingCutawayActive,true);
  assert.ok(garrison.cameraEyeY>=3.6 && garrison.cameraEyeY<=4.4);
  assert.equal(garrison.cameraTrappedInConcreteShaft,false);
  await shot(0);
  await squad(false);
  await page.evaluate(id=>{
    put(6,6,12);
    put(19,13,7);
    put(7,13,6);
    pick(id,8,7);
    expose(19);
  },tank);
  await squad(true);
  await page.evaluate(id=>{
    S.pendingCombat={attackerId:id,defenderId:19,tx:13,ty:7};
    R.triggerSquadCamShotHold(1450,13,7);
  },tank);
  await wait(400);
  const pre=await page.evaluate(()=>({hp:U(19).hp,marked:D._markerStatsScratch.enemyBadges.some(b=>b.uid===19)}));
  assert.ok(pre.marked,'Enemy invisible before engagement');
  await page.evaluate(id=>{
    window.shotFrames=[];
    const tick=()=>{
      const f=R._fx3d.find(o=>o.kind==='tank125_shell');
      if(f)shotFrames.push([f.elapsed,R._unitWorldOrientation.get(id).muzzleYaw,sample()]);
      if(shotFrames.length<32 && R._squadCam)requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
    L.confirmCombat();
  },tank);
  await page.waitForFunction(()=>D.floatingTexts.some(t=>/ОЗ/.test(t.text)),null,{timeout:3000});
  await wait(55);
  await shot(1);
  const fire=await page.evaluate(()=>({samples:shotFrames,hp:U(19).hp,toast:D.floatingTexts.some(t=>/ОЗ/.test(t.text))}));
  const flash=fire.samples.find(f=>f[0]>=0);
  assert.ok(flash && fire.samples.some(f=>f[0]<0),'Missing launch transition');
  const street={
    unnecessaryStreetSideCutawayCount:Math.max(...fire.samples.map(f=>f[2].cuts.length)),
    targetInViewportAtShot:flash[2].active===tank && inside(flash[2].visible),
    muzzleErrorDeg:degrees(flash[1]),damage:pre.hp-fire.hp,toast:fire.toast
  };
  console.log(street);
  assert.equal(street.unnecessaryStreetSideCutawayCount,0);
  assert.equal(street.targetInViewportAtShot,true);
  assert.ok(street.muzzleErrorDeg<=3 && street.damage>0 && street.toast);
  await page.evaluate(()=>S.pendingCombat=null);
  await wait(1000);
  await squad(false);
  const motion=await page.evaluate(async id=>{
    put(19,13,2);put(7,13,1);
    put(2,16,1);
    for(const u of S.units)if(u.team==='enemy'&&u.uid!==19){
      u.spotted=false;u.concealedFor.player=true;S.fog.player[u.y][u.x]=1;
    }
    pick(id,10,5);expose(19);
    R.camera.bypassBoundsClamp=true;
    R.camera.userCameraDistance=R.camera.goalDistance=R.camera.distance=21.6;
    L._focusOverviewOnTileOptical(S,1,13,true,.45,.025);
    await new Promise(r=>setTimeout(r,400));
    const path=[5,4,3,2].map(y=>({x:10,y}));
    put(id,10,2);
    L.uiState.autoBattleActive=true;
    L._playStepEffects({unitId:id,type:'move',fromX:10,fromY:5,toX:10,toY:2,path});
    const samples=[];
    for(let i=0;i<400;i++){
      await new Promise(requestAnimationFrame);
      const m=R._unitMarches.get(id),o=R._unitWorldOrientation.get(id);
      if(!m)break;
      const sp=R.camera.projectToScreen(o.wx,o.wy+.45,o.wz,1920,1080,{});
      samples.push([m.elapsed,m.panRemaining,o.wx,o.wz,o.hullYaw,o.muzzleYaw,sp.x,sp.y,sp.visible]);
    }
    L.uiState.autoBattleActive=false;
    return samples;
  },tank);
  const pan=motion.filter(s=>s[1]>0);
  const moving=motion.filter(s=>s[3]<10.97 && s[3]>5.05);
  assert.ok(pan.length && moving.length);
  assert.ok(pan.every(s=>!s[0] && Math.abs(s[3]-11)<.01),'Moved during pan');
  const centered=s=>Math.hypot(s[6]/1920-.5,s[7]/1080-.5)<=.32;
  assert.ok(!centered(pan[0]) && centered(moving[0]) && moving[0][3]>10.1);
  await wait(1550);
  const idle=await page.evaluate(id=>{
    const o=R._unitWorldOrientation.get(id);
    return {hull:o.hullYaw,muzzle:o.muzzleYaw,z:o.wz};
  },tank);
  const stats={
    panMsRemainingAtFirstFrame:pan[0][1],
    tankMovedOffscreenRatio:moving.filter(s=>!inside({x:s[6],y:s[7],visible:s[8]})).length/moving.length,
    northHullErrorDeg:Math.max(...moving.map(s=>degrees(s[4]-Math.PI/2))),
    eastHullErrorDeg:degrees(idle.hull),eastTurretErrorDeg:degrees(idle.muzzle)
  };
  console.log(stats);
  assert.ok(Math.abs(idle.z-5)<.01);
  assert.equal(stats.tankMovedOffscreenRatio,0);
  assert.ok(stats.northHullErrorDeg<=4 && stats.eastHullErrorDeg<=4 && stats.eastTurretErrorDeg<=4);
  await page.evaluate(()=>L._focusOverviewOnTileOptical(S,11,2,true,.45,.025));
  await wait(400);
  await shot(2);
  await page.evaluate(id=>R.recordUnitFire(id,10,2,13,2,{spriteType:'tnk',isTankCannon:true,warhead:'kinetic'}),tank);
  await page.waitForFunction(()=>R._fx3d.some(f=>f.kind==='tank125_shell' && f.elapsed>=0),null,{timeout:2500});
  const eastShot=await page.evaluate(id=>R._unitWorldOrientation.get(id).muzzleYaw,tank);
  assert.ok(degrees(eastShot)<=3);
  assert.deepEqual(errors,[]);
  console.log('PASS fix5', {eastShotErrorDeg:degrees(eastShot)});
}
fs.mkdirSync(refs,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl']});
try { await withCityServer(path.resolve('dist'),port=>run(browser,port)); }
finally { await browser.close(); }

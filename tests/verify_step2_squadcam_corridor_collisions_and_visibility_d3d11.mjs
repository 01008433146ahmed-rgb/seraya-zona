import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from '../scripts/verify_arch_fix4d_d3d11.mjs';
import { install } from '../scripts/verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const out = path.resolve('tmp_step2_verify');
fs.mkdirSync(out,{recursive:true});
const shots = [
  "step2_01_squadcam_tnk2_alley_btr_mesh_fully_visible_with_dust_1080p.png",
  "step2_02_squadcam_btr_and_pt_separated_no_hull_fusion_1080p.png",
  "step2_03_tnk2_flank_hit_reaction_barrel_wall_clamped_1080p.png",
  "step2_04_tnk1_narrow_alley_straight_hull_and_clean_shot_1080p.png",
  "step2_05_tactics_planar_reachable_fan_over_curbs_1080p.png"
];

async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.mouse.move(15,15);
  async function shot(i) {
    const png = await page.screenshot({path:path.join(out,shots[i])});
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1920,1080]);
  }

  const perf = await page.evaluate(async () => {
    const gl = R.gl;
    const gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
    window.unit = uid => S.units.find(u=>u.uid===uid);
    window.move = (id,x,y,yaw) => {
      const u = unit(id);
      Object.assign(u,{x,y});
      R._invalidateUnitWorldMatsEntry(id);
      R._unitFacingYaw.set(id,yaw);
      R._unitLastHullYaw.set(id,yaw);
      if (u.team === 'enemy') {
        u.spotted = true;
        if (u.concealedFor) u.concealedFor.player = false;
        S.fog.player[y][x] = 0;
      }
    };
    window.pick = uid => {
      L.selectUnitById(uid,{forceCenter:false});
      R.clearOverviewFollowUnit();
      R.cancelSmoothOverviewGlide();
    };
    window.overview = (x,z,d,pitch,yaw) => {
      const c=R.camera;
      c.bypassBoundsClamp=true;
      c.targetX=c.goalX=x;
      c.targetZ=c.goalZ=z;
      c.targetY=c.goalY=.52;
      c.distance=c.goalDistance=c.userCameraDistance=d;
      c.pitch=c.goalPitch=pitch;
      c.yaw=c.goalYaw=yaw;
      c.snapToGoal(1920,1080);
    };
    window.north=Math.PI/2;
    move(9,10,8,north);
    move(20,10,5,-north);
    move(7,11,8,0);
    pick(9);
    await frames(12);
    L.enterSquadCam(9,{transitionMs:0});
    await frames(40);
    R.setSquadCamContinuousYaw(north);
    await frames(30);
    return {gpu,p95FrameMs:await frames(120)};
  });
  console.log('SquadCam',perf);
  await page.evaluate(async () => {
    // Use the same registry instance as the renderer in a versioned build.
    const version=new URL(document.querySelector('script[type=module]').src).search;
    const {getUnitRig3D}=await import('/src/view/engine3d/unitCatalog3d.js'+version);
    const view=L.renderer, gl=R.gl;
    const draw=view.render.bind(view), render3d=R.render.bind(R);
    view.render=()=>{};
    let time=performance.now()/1000;
    R.render=(s,ui)=>render3d(s,ui,1000/60,time+=1/60);
    window.drawFrozen=(s,ui)=>render3d(s,ui,0,time);
    window.tick=()=>{
      view._lastFrameMs=performance.now()-1000/60;
      draw(S,L.uiState);
    };
    // Measure each rig independently of the renderer's cached hull bounds.
    window.hulls={};
    for (const id of [8,9,10,18,19,20,21,1]) {
      const u=unit(id), rig=getUnitRig3D(u.typeId,u.faction || (u.team==='enemy'?'red':'blue'));
      const scale=['atg','hq_bunker'].includes(u.typeId)?1:1.12;
      let x0=Infinity,z0=Infinity,x1=-Infinity,z1=-Infinity;
      for (const n of rig.nodes) {
        if (['turret','barrel','whip_antenna'].includes(n.animRole) || ['turret','barrel'].includes(n.parent)) continue;
        for (let k=0;k<n.vertices?.length;k+=11) {
          const x=scale*(n.vertices[k]+(n.pivot?.[0]||0)),z=scale*(n.vertices[k+2]+(n.pivot?.[2]||0));
          x0=Math.min(x0,x); x1=Math.max(x1,x);
          z0=Math.min(z0,z); z1=Math.max(z1,z);
        }
      }
      hulls[id]={type:u.typeId,x0,x1,z0,z1};
      if (id===20) {
        const axles=rig.nodes.filter(n=>n.name.startsWith('wheel_axle_'));
        if (axles.length!==4 || axles.some(n=>!n.vertices?.length)) throw Error('Incomplete APC wheel geometry');
        window.apcBodyVertexCount=rig.nodes.filter(n=>n.name==='hull' || axles.includes(n))
          .reduce((sum,n)=>sum+n.vertices.length/11,0);
      }
    }
    window.m={
      spottedEnemyVisibleTagWithHidden3dMeshFrames:0, clearFrames:0, hiddenFrames:0, tagFrames:0,
      interVehicleObbOverlapM:0, minVehicleGapM:Infinity, duplicateOrGhostOverlapCount:0,
      flankingAlleyWallCutawayFrames:0, wallFacadeBleedPixels:0, garrisonDraws:0,
      maxBarrelWallPenetrationM:0, maxHullWallPenetrationM:0, maxHullYawErrorDeg:0,
      minBarrelWallGapM:Infinity, minHullWallGapM:Infinity, shotSegmentBuildingIntersectionCount:0,
      barrelFrames:0, shotFrames:0, maxPerTileVertexYDeltaM:0, fans:[], hulls
    };
    window.meta=id=>R._lastRenderedUnitMeta.get(id);
    window.tag=id=>view._unitPlateHitboxes.some(h=>h.uid===id);
    const walls=R._buildings.filter(b=>!b.isOutskirts && !b.isForestSector && b.wallBounds).map(b=>b.wallBounds);
    // Project the four transformed corners onto the two hull and two world axes.
    window.corners=id=>{
      const p=meta(id), h=hulls[id], c=Math.cos(p.baseYaw), s=Math.sin(p.baseYaw);
      return [h.x0,h.x1].flatMap(x=>[h.z0,h.z1].map(z=>[p.anchorWX+c*x+s*z,p.anchorWZ-s*x+c*z]));
    };
    const project=(pts,c,s)=>pts.map(([x,z])=>x*c+z*s);
    window.gap=(a,b,ang1,ang2)=>{
      let d=-Infinity;
      for (const ang of [ang1,ang1+north,ang2,ang2+north]) {
        const c=Math.cos(ang),s=-Math.sin(ang),p=project(a,c,s),q=project(b,c,s);
        d=Math.max(d,Math.min(...p)-Math.max(...q),Math.min(...q)-Math.max(...p));
      }
      return d;
    };
    // The two alleys have vertical facades. Check the complete horizontal
    // segment, including the end cap, at intervals below 4 mm.
    window.lineGap=(x,z,tx,tz)=>{
      let d=Infinity;
      for (const b of walls) {
        if (b[0]>Math.max(x,tx)+2 || b[3]<Math.min(x,tx)-2 ||
            b[2]>Math.max(z,tz)+2 || b[5]<Math.min(z,tz)-2) continue;
        const n=Math.max(1,Math.ceil(Math.hypot(tx-x,tz-z)*300));
        for (let i=0;i<=n;i++) {
          const px=x+(tx-x)*i/n,pz=z+(tz-z)*i/n;
          const dx=Math.max(b[0]-px,px-b[3]),dz=Math.max(b[2]-pz,pz-b[5]);
          d=Math.min(d,dx>0 && dz>0 ? Math.hypot(dx,dz) : Math.max(dx,dz));
        }
      }
      return d;
    };
    window.audit=id=>{
      const p=R._unitWorldOrientation.get(id);
      if (!meta(id)?.nodes || p.muzzleFrame!==R._frameCounter) throw Error('Missing live muzzle '+id);
      m.barrelFrames++;
      const d=lineGap(p.pivotX,p.pivotZ,p.muzzleX,p.muzzleZ);
      m.minBarrelWallGapM=Math.min(m.minBarrelWallGapM,d);
      m.maxBarrelWallPenetrationM=Math.max(m.maxBarrelWallPenetrationM,-d);
      const yawError=Math.asin(Math.abs(Math.cos(meta(id).baseYaw)))*180/Math.PI;
      const gx=Math.floor(meta(id).anchorWX/2), gy=Math.floor(meta(id).anchorWZ/2);
      if (R.getBuildingCutRec(gx-1,gy) && R.getBuildingCutRec(gx+1,gy)) {
        m.maxHullYawErrorDeg=Math.max(m.maxHullYawErrorDeg,yawError);
        if (id===8) m.tnk1CorridorFrames=(m.tnk1CorridorFrames||0)+1;
      }
      const body=corners(id);
      for (const b of walls) {
        const g=gap(body,[[b[0],b[2]],[b[3],b[2]],[b[0],b[5]],[b[3],b[5]]],meta(id).baseYaw,0);
        m.minHullWallGapM=Math.min(m.minHullWallGapM,g);
        m.maxHullWallPenetrationM=Math.max(m.maxHullWallPenetrationM,-g);
      }
    };
    // Compare the depth-tested color buffer around the APC before and after
    // each of its own opaque submissions. Neither dust nor HUD counts here.
    const matrix=gl.uniformMatrix4fv.bind(gl), arrays=gl.drawArrays.bind(gl);
    let model=null;
    const before=new Uint8Array(300*380*4), after=new Uint8Array(before.length);
    const read=dst=>gl.readPixels(810,320,300,380,gl.RGBA,gl.UNSIGNED_BYTE,dst);
    m.minApcPixels=Infinity;
    m.apcBodyVertexCount=apcBodyVertexCount;
    m.minApcVertices=Infinity;
    m.visibleMeshFrames=0;
    gl.uniformMatrix4fv=(loc,transpose,value)=>{
      if (loc===R.shaders.pbr.u.uModel) model=value;
      return matrix(loc,transpose,value);
    };
    gl.drawArrays=(mode,start,count)=>{
      if (window.samples && model && mode===gl.TRIANGLES && Math.abs(model[12]-21)<1.2 &&
          Math.abs(model[14]-11)<1.5 && R._scratchUnitDrawCalls.some(dc=>dc.enemyArmor && dc.model===model && dc.buf.count===count)) {
        read(before);
        arrays(mode,start,count);
        read(after);
        let pixels=0;
        for (let i=0;i<before.length;i+=4) {
          if (before[i]!==after[i] || before[i+1]!==after[i+1] || before[i+2]!==after[i+2]) pixels++;
        }
        samples.push(pixels);
        samples.vertices+=count;
      } else arrays(mode,start,count);
      model=null;
    };
    window.visibleFrame=()=>{
      window.samples=[];
      samples.vertices=0;
      tick();
      audit(9);
      const hasTag=tag(20), lit=R._enemyLightPillars.has(20);
      if (hasTag) m.tagFrames++;
      if (!hasTag || !lit || !meta(20)?.nodes) m.missingContactFrames=(m.missingContactFrames||0)+1;
      const pixels=Math.max(0,...samples);
      m.minApcVertices=Math.min(m.minApcVertices,samples.vertices);
      m.minApcPixels=Math.min(m.minApcPixels,pixels);
      if (pixels>1000) m.visibleMeshFrames++;
      else if (hasTag || lit) m.spottedEnemyVisibleTagWithHidden3dMeshFrames++;
      window.samples=null;
      m.clearFrames++;
    };
    visibleFrame();
    Object.assign(R._squadCam,{autoStrikeLiftGoal:1.25,autoStrikeLiftMs:350});
    for (let i=0;i<66;i++) visibleFrame();
    R.triggerUnitHitFeedback(20,{fromX:10,fromY:8,toX:10,toY:5,damage:6});
    R.vfx.spawnStreetRicochetDust(20.75,.10,12.18);
    for (let i=0;i<15;i++) visibleFrame();
    gl.uniformMatrix4fv=matrix;
    gl.drawArrays=arrays;
  });
  await shot(0);
  console.log('APC',await page.evaluate(()=>[m.minApcPixels,m.visibleMeshFrames,m.tagFrames]));
  await page.evaluate(()=>{
    window.alley=()=>{tick();audit(9);};
    // Seed an actual owner-specific movement trail at the last visible pose.
    for (let i=0;i<6;i++) R.vfx.spawnDieselExhaust(21,.25,11,0,1,20);
    const trail=()=>R.vfx._particles.filter(p=>p.isMoveDust && p.ownerUid===20 && p.age<p.life).length;
    m.trailParticles=trail();
    move(20,13,4,-north);
    m.hiddenLeaks=0;
    for (let i=0;i<8;i++) {
      alley();
      if (meta(20)?.nodes || tag(20) || R._enemyLightPillars.has(20) || trail()) m.hiddenLeaks++;
      m.hiddenFrames++;
    }
    move(20,10,5,-north);
    for (let i=0;i<8;i++) alley();
    m.reacquired=Boolean(meta(20)?.nodes && tag(20));
    move(21,10,6,-north);
    for (let i=0;i<18;i++) {
      alley();
      const d=gap(corners(20),corners(21),meta(20).baseYaw,meta(21).baseYaw);
      m.interVehicleObbOverlapM=Math.max(m.interVehicleObbOverlapM,-d);
      m.minVehicleGapM=Math.min(m.minVehicleGapM,d);
    }
    m.laneSeparationM=Math.abs(meta(20).anchorWX-meta(21).anchorWX);
    m.pairTags=[tag(20),tag(21)];
    const count=()=>R._scratchUnitDrawCalls.filter(d=>Math.abs(d.model[12]-21)<1.4 && Math.abs(d.model[14]-11)<2).length;
    const before=count();
    const oldWrecks=S.wrecks;
    S.wrecks=[{id:'step2',typeId:'apc',faction:'red',x:10,y:5,yaw:-north}];
    alley();
    if (R._lastRenderedWrecks.has('step2') || count()>before) m.duplicateOrGhostOverlapCount++;
    S.wrecks=oldWrecks;
    const ghost={uid:9900,typeId:'apc',faction:'red',team:'enemy',x:10,y:5,yaw:-north,elapsed:0,impactMs:1000};
    R._preStrikeGhosts.push(ghost);
    alley();
    if (count()>before) m.duplicateOrGhostOverlapCount++;
    R._preStrikeGhosts.splice(R._preStrikeGhosts.indexOf(ghost),1);
  });
  await shot(1);
  await page.evaluate(()=>{
    move(21,9,5,-north);
    // Closing approach. The logical destination is already set while both
    // world poses must still remain clear along the interpolated path.
    move(19,10,6,north);
    L._playStepEffects({unitId:19,type:'move',fromX:10,fromY:7,toX:10,toY:6,path:[{x:10,y:7},{x:10,y:6}]});
    m.approachFrames=0;
    do {
      alley();
      audit(19);
      const d=gap(corners(20),corners(19),meta(20).baseYaw,meta(19).baseYaw);
      m.interVehicleObbOverlapM=Math.max(m.interVehicleObbOverlapM,-d);
      m.minVehicleGapM=Math.min(m.minVehicleGapM,d);
      m.approachFrames++;
    } while (R._unitMarches.has(19) && m.approachFrames<180);
    move(19,14,2,-north);
    const b=R.getBuildingCutRec(11,8);
    if (!b?.wallBounds) throw Error('Missing flanking building');
    for (let i=0;i<45;i++) alley();
    // Compare identical-time wall crops before/after a hit. Read the actual
    // WebGL framebuffer, without HUD animations or screenshot compression.
    const gl=R.gl, read=()=>{
      const pixels=new Uint8Array(400*350*4);
      gl.readPixels(1250,260,400,350,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      return pixels;
    };
    const frozen=R.render;
    R.render=(s,ui)=>window.drawFrozen(s,ui);
    alley();
    const ref=read();
    R.openCombatCutaways(S,unit(20),11,8,{flightMs:150,postImpactHoldMs:200});
    R.triggerUnitHitFeedback(7,{fromX:10,fromY:5,toX:11,toY:8,damage:12});
    R._pendingMuzzleBursts.push({kind:'enemy_muzzle',x:23,y:.65,z:17,nx:-1,ny:0,nz:0,flashRadius:3,delayMs:0});
    for (let i=0;i<12;i++) {
      alley();
      if (b.wantCut || b.currentCut>.01 || b.fullCullNearCamera) m.flankingAlleyWallCutawayFrames++;
      if (meta(7)?.nodes) m.garrisonDraws++;
      const px=read();
      for (let j=0;j<px.length;j+=4) {
        if (Math.max(...[0,1,2].map(k=>Math.abs(px[j+k]-ref[j+k])))>3) m.wallFacadeBleedPixels++;
      }
    }
    R.render=frozen;
    R.triggerUnitHitFeedback(9,{fromX:11,fromY:8,toX:10,toY:8,damage:6});
    R.slewTurretToward(9,0,280);
    R._unitAimLock.set(9,0);
    for (let i=0;i<35;i++) alley();
    m.reactionYawDeg=R._unitWorldOrientation.get(9).muzzleYaw*180/Math.PI;
    // Use a steep inspection angle so the wall cannot hide the tip in projection.
    L.exitSquadCam(true,{silent:true});
    overview(21,16.6,8.4,1.0,Math.PI);
    for (let i=0;i<20;i++) alley();
  });
  await shot(2);
  await page.evaluate(()=>{
    R._unitAimLock.delete(9);
    move(8,6,5,north);
    move(21,7,4,-north);
    Object.assign(unit(8),{ap:8,ammo:6,acted:false,attacked:false});
    Object.assign(unit(21),{hp:120,maxHp:120});
    pick(8);
    overview(13.6,10,9.4,1.05,Math.PI);
    for (let i=0;i<25;i++) tick();
    L._playStepEffects({unitId:8,type:'move',fromX:6,fromY:6,toX:6,toY:5,path:[{x:6,y:6},{x:6,y:5}]});
    let n=0;
    do {
      tick();
      audit(8);
      n++;
    } while (R._unitMarches.has(8) && n<100);
    m.marchFrames=n;
    S.pendingCombat={attackerId:8,defenderId:21,tx:7,ty:4};
    L.confirmCombat();
    window.fireFrame=()=>{
      tick();
      audit(8);
      const shell=R._fx3d.find(f=>f.kind==='tank125_shell' && f.directMuzzleFired && f.attackerUid===8);
      if (!shell) return false;
      m.shotFrames++;
      const p=shell.origin,t=shell.directFacadeSpec;
      if (lineGap(p.muzX,p.muzZ,t.wx,t.wz)<0) m.shotSegmentBuildingIntersectionCount++;
      m.aimErrorDeg=p.aimErrorDeg;
      return true;
    };
    for (let i=0;i<45 && !fireFrame();i++) {}
  });
  await shot(3);
  const m=await page.evaluate(()=>{
    for (let i=0;i<24;i++) fireFrame();
    for (let i=0;i<50;i++) tick();
    for (const id of [10,6]) {
      pick(id);
      overview((unit(id).x+.5)*2,(unit(id).y+.5)*2,13,1.1,.16);
      for (let i=0;i<28;i++) tick();
      const v=R._lastTerrainGridVertsSnapshot;
      const tiles=new Map();
      for (let k=0;k<v.length;k+=11) {
        const gx=Math.floor(v[k]/2),gy=Math.floor(v[k+2]/2),key=gy*S.width+gx;
        if (!tiles.has(key)) tiles.set(key,[]);
        tiles.get(key).push(v[k+1]);
      }
      for (const values of tiles.values()) m.maxPerTileVertexYDeltaM=Math.max(m.maxPerTileVertexYDeltaM,Math.max(...values)-Math.min(...values));
      m.fans.push({id,tiles:tiles.size,rendered:R._lastSmokedMoveTilesRendered,vertices:v.length/11});
    }
    return window.m;
  });
  await shot(4);
  const report={...perf,...m,errors,shots};
  fs.writeFileSync(path.join(out,'step2_audit.json'),JSON.stringify(report,null,2)+'\n');
  console.log(report);
  assert.match(perf.gpu,/GTX 1080 Ti.*Direct3D11/i);
  assert.deepEqual(errors,[]);
  for (const key of ['spottedEnemyVisibleTagWithHidden3dMeshFrames','hiddenLeaks','interVehicleObbOverlapM',
    'duplicateOrGhostOverlapCount','flankingAlleyWallCutawayFrames','garrisonDraws','wallFacadeBleedPixels',
    'maxBarrelWallPenetrationM','maxHullWallPenetrationM','shotSegmentBuildingIntersectionCount','maxPerTileVertexYDeltaM']) {
    assert.equal(m[key],0,key);
  }
  assert.ok(m.minApcVertices>=m.apcBodyVertexCount);
  assert.equal(m.visibleMeshFrames,m.clearFrames);
  assert.equal(m.tagFrames,m.clearFrames);
  assert.ok(!m.missingContactFrames && m.reacquired && m.hiddenFrames>0 && m.trailParticles>0);
  assert.ok(m.minVehicleGapM>=.45 && m.laneSeparationM>.25 && m.pairTags.every(Boolean));
  assert.ok(m.minBarrelWallGapM>=.12 && m.minHullWallGapM>=.15 && m.maxHullYawErrorDeg<=3);
  assert.ok(Math.abs(m.reactionYawDeg)<87 && Math.abs(m.reactionYawDeg)>5);
  assert.ok(m.approachFrames>1 && m.approachFrames<180);
  assert.ok(m.tnk1CorridorFrames>=m.marchFrames);
  assert.ok(m.marchFrames>1 && m.marchFrames<100 && m.shotFrames>0 && m.aimErrorDeg<6);
  assert.ok(m.fans.every(f=>f.tiles>=3 && f.rendered===f.tiles));
  assert.ok(perf.p95FrameMs<=17);
  console.log('Step 2 PASS');
}

const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl']});
try {
  await withCityServer(path.resolve('dist'),port=>run(browser,port));
} finally {
  await browser.close();
}

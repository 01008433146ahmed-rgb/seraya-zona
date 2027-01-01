import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';
import { install } from './verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const refs = path.resolve('.research/refs');
const check = path.join(os.tmpdir(), 'seraya_zona_heavy4_check');
const names = ['overview_enemy_light_pillars_and_tile_tags', 'squadcam_street_grounded_tags_no_sky_float',
  'squadcam_cutaway_room_pillar_and_soldiers', 'fow_zero_unspotted_pillars_clean_start'];
async function run(browser, port) {
  const { page, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  const shot = async i => {
    const file = 'heavy4_'+names[i]+'_d3d11.png';
    const png = await page.screenshot({path:path.join(refs,file)});
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1920,1080]);
    fs.copyFileSync(path.join(refs,file),path.join(check,file));
  };
  const info = await page.evaluate(async () => {
    const {visibleToPlayer,revealSector} = await import(performance.getEntriesByType('resource')
      .find(r=>r.name.includes('/src/view/visibility.js')).name);
    window.scan = ()=>revealSector(S);
    window.spots = () => S.units.filter(u=>u.team==='enemy' && u.alive && u.hp>0 && visibleToPlayer(S,u)).map(u=>u.uid);
    window.unit = id => S.units.find(u=>u.uid===id);
    window.move = (id,x,y) => {
      const u = unit(id);
      Object.assign(u,{x,y});
      R._invalidateUnitWorldMatsEntry(id);
      if (u.team==='enemy') {
        u.spotted=true;
        if (u.concealedFor) u.concealedFor.player=false;
        S.fog.player[y][x]=0;
      }
    };
    window.focus = (id,yaw) => {
      const u = unit(id);
      R._unitFacingYaw.set(id,yaw);
      R._unitLastHullYaw.set(id,yaw);
      L.selectUnitById(id,{forceCenter:false});
      select(u);
    };
    const project=(x,y,z)=>R.camera.projectToScreen(x,y,z,1920,1080,{});
    window.report = () => {
      const spotted=spots();
      const pillars=Array.from(R._enemyLightPillars,([uid,p])=>({uid,...p}));
      const tags=L.renderer._unitPlateHitboxes.map(h=>{
        const m=R._lastRenderedUnitMeta.get(h.uid);
        const top=project(m.anchorWX,m.visualTopWorldY,m.anchorWZ);
        const p=R._enemyLightPillars.get(h.uid);
        const north=project(h.x*2+1,m.visualBaseY,h.y*2);
        // An active frame or a raised gun needs room for the lower half of
        // the badge plus 7..10 px of air. Measure the reference independently.
        let edgeY=Infinity;
        const frame=R._lastActiveUnitWhiteFrame;
        if(frame?.uid===h.uid) edgeY=project(h.x*2+1,frame.plateY,h.y*2+.065).y;
        if(h.typeId==='tnk' && h.team==='player') {
          const gun=R._unitWorldOrientation.get(h.uid);
          if(Number.isFinite(gun?.muzzleY)) {
            edgeY=Math.min(edgeY,project(gun.muzzleX,gun.muzzleY+.04,gun.muzzleZ).y);
          }
        }
        const limitNorthPx=Math.max(6,north.y-edgeY+h.rect.h/2+10);
        const gap=top.y-h.rect.y-h.rect.h;
        return {uid:h.uid,type:h.typeId,team:h.team,x:h.centerX,y:h.centerY,top:m.visualTopWorldY,
          base:m.visualBaseY,roof:m.uncutRoofTopY,soldiers:m.visibleSoldiers,behind:h.behindWall,
          alpha:h.alpha,gap,deltaNorthPx:north.y-h.centerY,limitNorthPx,
          axisError:p?Math.abs(h.centerX-project(p.x,h.wy,p.z).x):null};
      });
      return {spotted,pillars,tags,fov:R.camera.fovDeg};
    };
    // Inspect the uploaded buffer and the framebuffer delta of the actual
    // overlay pass. The rest of the scene may contain blue HUD or terrain.
    window.geometry=()=>{
      const gl=R.gl, original=R._drawEnemyLightPillars;
      const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
      const read=()=>{
        const v=new Uint8Array(w*h*4);
        gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,v);
        return v;
      };
      let before,after,depthTest,depthWrite;
      R._drawEnemyLightPillars=function(...args){
        before=read();
        original.apply(this,args);
        depthTest=gl.isEnabled(gl.DEPTH_TEST);
        depthWrite=gl.getParameter(gl.DEPTH_WRITEMASK);
        after=read();
      };
      try { R.render(S,L.uiState,0,10); }
      finally { R._drawEnemyLightPillars=original; }
      const scene=read();
      let blueCyanPixels=0,lightPixels=0,luma=0;
      for(let i=0;i<scene.length;i+=4){
        luma+=.2126*scene[i]+.7152*scene[i+1]+.0722*scene[i+2];
        const r=after[i]-before[i],g=after[i+1]-before[i+1],b=after[i+2]-before[i+2];
        if(Math.max(r,g,b)<3) continue;
        lightPixels++;
        if(b>r && (b>=g || g>r)) blueCyanPixels++;
      }
      const buf=R.cache._map.get('ov:enemyLightPillars');
      const vertices=buf?.count??0;
      const data=new Float32Array(vertices*11);
      if(vertices){
        gl.bindBuffer(gl.ARRAY_BUFFER,buf.buf);
        gl.getBufferSubData(gl.ARRAY_BUFFER,0,data);
      }
      const pillars=[];
      for(const [uid,p] of R._enemyLightPillars){
        const begin=pillars.length*240*11, end=begin+240*11;
        let maxRadius=0,peak=0,topAlpha=0,badColor=0;
        const levels=new Set();
        for(let i=begin;i<end;i+=11) levels.add(data[i+1]);
        const top=Math.max(...levels);
        for(let i=begin;i<end;i+=11){
          maxRadius=Math.max(maxRadius,Math.hypot(data[i]-p.x,data[i+2]-p.z));
          if(!(data[i+6]>data[i+7] && data[i+7]>data[i+8])) badColor++;
          peak=Math.max(peak,data[i+10]);
          if(data[i+1]===top) topAlpha=Math.max(topAlpha,data[i+10]);
        }
        pillars.push({uid,levels:levels.size,base:Math.min(...levels),height:top-p.baseY,maxRadius,peak,topAlpha,badColor});
      }
      return {vertices,pillars,lightPixels,blueCyanPixels,depthTest,depthWrite,meanSceneLuma:luma/(w*h)};
    };
    const c=R.camera;
    c.bypassBoundsClamp=true;
    c.targetX=c.goalX=18; c.targetZ=c.goalZ=16.8;
    c.distance=c.goalDistance=c.userCameraDistance=42;
    c.pitch=c.goalPitch=.8; c.yaw=c.goalYaw=0;
    c.snapToGoal(R.viewW,R.viewH);
    await frames(15);
    return {fieldIds:S.units.filter(u=>u.team==='player' && u.typeId!=='hq_bunker' && u.alive).map(u=>u.uid),geometry:geometry(),gpu:R.gl.getParameter(R.gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),start:report()};
  });
  console.log(info.gpu,info.start.fov,info.geometry);
  await shot(3);
  const roof=await page.evaluate(async()=>{
    scan(); move(22,12,6); move(25,7,6); move(19,9,7); move(23,5,7);
    await frames(10);
    return {geometry:geometry(),...report()};
  });
  const damaged=await page.evaluate(async()=>{
    const tile=S.grid[6][12];
    Object.assign(tile,{hp:Math.max(1,Math.floor((tile.maxHp||100)*.4)),damaged:true});
    R._ensureTerrainBuffers(S);
    await frames(10);
    return report();
  });
  const overview=await page.evaluate(async()=>{
    L.toggleGlobalBuildingCutaway(true);
    Object.assign(S.grid[6][12],{destroyed:true,damaged:true,hp:0,type:'ruins',breachedWall:true,breachedFrom:'building'});
    R._ensureTerrainBuffers(S);
    await frames(22);
    return {geometry:geometry(),...report()};
  });

  const p95FrameMs=await page.evaluate(()=>frames(180));
  await shot(0);
  const loss=await page.evaluate(async()=>{
    const {x,z}=R._enemyLightPillars.get(23);
    unit(23).spotted=false;
    Object.assign(unit(23),{x:16,y:1});
    S.fog.player[1][16]=1;
    Object.assign(unit(19),{alive:false,hp:0});
    const samples=[];
    for(let i=0;i<35;i++) {
      await new Promise(requestAnimationFrame);
      samples.push([23,19].map(id=>{
        const q=R._enemyLightPillars.get(id);
        return q?{x:q.x,z:q.z,fadeMs:q.fadeMs}:null;
      }));
    }
    return {lastKnown:[x,z],samples,after:report()};
  });

  await page.evaluate(async()=>{
    L.toggleGlobalBuildingCutaway(false);
    Object.assign(unit(19),{alive:true,hp:unit(19).maxHp});
    move(6,4,11); move(8,6,10); move(11,7,12); move(7,6,11);
    move(5,9,7);
    move(19,8,12); move(23,8,11);
    focus(6,0);
    await frames(15);
  });
  const enter = async yaw => {
    await page.click('#hud6a-cam-mode-btn');
    await page.mouse.move(960,12);
    await page.waitForFunction(()=>R._squadCam?.phase==='active',null,{timeout:6500});
    await page.evaluate(yaw=>{R.setSquadCamContinuousYaw(yaw);return frames(30);},yaw);
    return page.evaluate(()=>({geometry:geometry(),...report()}));
  };
  const street=await enter(-.045);
  await shot(1);
  await page.evaluate(async()=>{
    L.exitSquadCam(true,{silent:true});
    await frames(20);
    move(6,7,7);
    focus(6,Math.PI/2);
    R.openCombatCutaways(S,unit(6),7,6,{postImpactHoldMs:9000});
    await frames(20);
  });
  const room=await enter(Math.PI/2-.28);
  await shot(2);

  const contrast = await page.evaluate(()=>{
    const gl=R.gl, m=R._lastRenderedUnitMeta.get(25);
    const at=y=>R.camera.projectToScreen(m.anchorWX,y,m.anchorWZ,1920,1080,{});
    const a=at(m.visualTopWorldY), b=at(m.visualBaseY);
    const w=Math.round((b.y-a.y)*2.5),h=Math.round((b.y-a.y)*1.6);
    const x=Math.round(a.x-w/2), y=Math.round(1080-b.y-h*.3);
    const los=R._hasDirectSquadLos;
    const beams=R._drawEnemyLightPillars;
    const hook=R._bindPbrAttribs, drawArrays=gl.drawArrays;
    const P=R.shaders.pbr;
    let mode, target=false, hits=0;
    R._bindPbrAttribs=function(shader,buf) {
      hook.call(this,shader,buf);
      target=shader===P && this._scratchUnitDrawCalls.some(d=>d.buf===buf &&
        Math.hypot(d.model[12]-m.anchorWX,d.model[14]-m.anchorWZ)<.85 && d.emissive>=.16 && d.emissive<=.26);
    };
    gl.drawArrays=function(...args) {
      if (target) {
        target=false;
        hits++;
        if (mode.startsWith('floor')) return;

      }
      drawArrays.apply(gl,args);
    };
    function sample(pass) {
      mode=pass;
      R._drawEnemyLightPillars=pass==='after'||pass==='floor'?beams:()=>{};
      R._hasDirectSquadLos=pass==='after'||pass==='floor'?los:()=>false;
      R._invalidateUnitWorldMatsEntry(25);
      R.render(S,L.uiState,0,10);
      const pixels=new Uint8Array(w*h*4);
      gl.readPixels(x,y,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      return pixels;
    }
    try {
      const floorOld=sample('floorOld'), before=sample('before'), floor=sample('floor'), after=sample('after');
      const luma=(p,i)=>p[i]*.2126+p[i+1]*.7152+p[i+2]*.0722;
      let n=0, old=0, now=0, bg=0, contrastBefore=0, contrastAfter=0;
      for (let i=0;i<after.length;i+=4) {
        const f=luma(floor,i), prev=luma(floorOld,i), v=luma(before,i), l=luma(after,i);
        if (Math.abs(v-prev)<3 && Math.abs(l-f)<3) continue;
        n++; old+=v; now+=l; bg+=f;
        contrastBefore+=Math.abs(v-prev);
        contrastAfter+=Math.abs(l-f);
      }
      return {hits,n,old:old/n,now:now/n,bg:bg/n,contrastBefore:contrastBefore/n,contrastAfter:contrastAfter/n};
    } finally {
      R._hasDirectSquadLos=los;
      R._drawEnemyLightPillars=beams;
      R._bindPbrAttribs=hook;
      gl.drawArrays=drawArrays;
    }
  });

  const allies = overview.tags.filter(t=>t.team==='player' && t.type!=='hq_bunker');
  const exposed = [...street.tags,...room.tags].filter(t=>!t.behind);
  const scenes=[roof,overview,street,room];
  const diamonds=scenes.flatMap(s=>s.tags.filter(t=>t.team==='enemy'));
  const meshes=scenes.flatMap(s=>s.geometry.pillars);
  const metrics={
    unspottedEnemyPillarsCount:info.start.pillars.length+
      scenes.reduce((n,s)=>n+s.pillars.filter(p=>!s.spotted.includes(p.uid)).length,0),
    activeEnemyPillarsCount:overview.pillars.length,
    spottedAliveEnemiesCount:overview.spotted.length,
    maxRadiusM:Math.max(...meshes.map(p=>p.maxRadius)),
    maxTopAlpha:Math.max(...meshes.map(p=>p.topAlpha)),
    blueCyanPixels:scenes.reduce((n,s)=>n+s.geometry.blueCyanPixels,0),
    alliedFieldTags:allies.length,
    upperNeighborTileIntrusionCount:allies.filter(t=>t.deltaNorthPx>t.limitNorthPx+.001).length,
    maxAxisErrorPx:Math.max(...diamonds.map(t=>t.axisError)),
    floatingSkyMarkersOver60PxCount:exposed.filter(t=>t.gap>60).length,
    minGapPx:Math.min(...exposed.map(t=>t.gap)),maxGapPx:Math.max(...exposed.map(t=>t.gap)),
    meanSceneLuma:Math.max(info.geometry.meanSceneLuma,...scenes.map(s=>s.geometry.meanSceneLuma)),
    p95FrameMs,
  };
  fs.writeFileSync(path.join(refs,'heavy4_pillars_markers_audit_d3d11.json'),
    JSON.stringify({metrics,info,roof,damaged,overview,street,room,loss,contrast,errors},null,2)+'\n');
  console.log('[heavy4]',metrics,contrast);
  assert.match(info.gpu,/GTX 1080 Ti.*Direct3D11/);
  assert.deepEqual(errors,[]);
  assert.deepEqual(info.start.spotted,[]);
  assert.equal(info.geometry.vertices,0);
  assert.equal(metrics.unspottedEnemyPillarsCount,0);
  assert.equal(metrics.activeEnemyPillarsCount,metrics.spottedAliveEnemiesCount);
  assert.deepEqual(overview.spotted,[19,22,23,25]);
  for(const s of scenes){
    const g=s.geometry;
    assert.ok(g.depthTest && !g.depthWrite && g.lightPixels>100);
    assert.equal(g.vertices,s.pillars.length*240);
    assert.equal(s.tags.filter(t=>t.team==='enemy').length,s.pillars.length);
    for(const p of g.pillars){
      const t=s.tags.find(v=>v.uid===p.uid);
      assert.ok(t && t.axisError!=null && t.axisError<=1.5);
      assert.equal(p.levels,5);
      assert.equal(p.badColor,0);
      assert.ok(Math.abs(p.base-(t.roof==null?t.base+.025:t.roof+.04))<1e-4);
      assert.ok(Math.abs(p.height-(t.roof!=null?3.2:s===street||s===room?3.6:5))<1e-4);
      assert.ok(Math.abs(p.peak-((s===street||s===room) ? .17 : .23))<1e-4);
    }
  }
  assert.ok(metrics.maxRadiusM<=.6 && metrics.maxRadiusM>=.45);
  assert.equal(metrics.maxTopAlpha+metrics.blueCyanPixels,0);
  for(const id of [22,25]){
    assert.ok(roof.tags.find(t=>t.uid===id).roof>3);
    const tag=overview.tags.find(t=>t.uid===id);
    assert.ok(tag.roof==null && tag.base===.32);
  }
  assert.ok(damaged.pillars.some(p=>p.uid===22 && !p.roof && Math.abs(p.baseY-.345)<.001));
  assert.equal(room.tags.find(t=>t.uid===25)?.soldiers,4);
  assert.ok(contrast.n>1000 && contrast.now>contrast.old && contrast.contrastAfter>contrast.contrastBefore);
  for(const k of [0,1]){
    const fade=loss.samples.map(pair=>pair[k]).filter(p=>p?.fadeMs>0);
    assert.ok(fade.length && fade.at(-1).fadeMs<250);
    assert.equal(loss.samples.at(-1)[k],null);
    if(!k) assert.ok(fade.every(p=>p.x===loss.lastKnown[0] && p.z===loss.lastKnown[1]));
  }
  for (const t of street.tags.filter(t=>t.behind)) assert.ok(t.alpha>=.45 && t.alpha<=.55);
  assert.ok(street.tags.some(t=>t.type==='tnk' && t.team==='enemy'));
  assert.equal(overview.fov,42);
  assert.equal(metrics.alliedFieldTags,13);
  assert.deepEqual(allies.map(t=>t.uid).sort((a,b)=>a-b),info.fieldIds);
  assert.equal(metrics.upperNeighborTileIntrusionCount,0);
  assert.ok(exposed.every(t=>Number.isFinite(t.gap) && t.gap>=3.999 && t.gap<=32));
  for(const type of ['ass','inf','tnk','mor']) assert.ok(exposed.some(t=>t.type===type));
  assert.equal(metrics.floatingSkyMarkersOver60PxCount,0);
  assert.ok(metrics.meanSceneLuma<92 && p95FrameMs<=16.8);
  console.log('[heavy4] PASS');
}
fs.mkdirSync(refs, {recursive:true});
fs.mkdirSync(check, {recursive:true});
const browser = await chromium.launch({headless:true, args:['--use-angle=d3d11','--enable-webgl']});
try {
  await withCityServer(path.resolve('dist'), port => run(browser, port));
} finally {
  await browser.close();
}

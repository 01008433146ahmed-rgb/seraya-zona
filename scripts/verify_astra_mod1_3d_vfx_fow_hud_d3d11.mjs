import assert from 'node:assert/strict';
import { withBattle } from './core_battle_d3d11.mjs';

await withBattle('dist', async (page, refs, budget) => {
  const shot = name => page.screenshot({path: refs+'/mod1_'+name+'_d3d11.png'});
  const waitBanner = () => page.waitForFunction(() => !L.uiState.turnBannerVisible &&
    document.querySelector('#hud6a-turn-banner').classList.contains('hidden'));
  await waitBanner();
  const initial = await page.evaluate(async () => {
    L.renderer.alignCamera3DToFullOverview(S,true);
    await __measureFrames(12);
    const gl = R.gl;
    const stats = window.metrics = {fullStaticDrawCount:__staticDrawCount(),hoverStaticWrites:0};
    const eye = [...R.camera.eyePos];
    const staticBuffers = new Set([...R.cache._map].filter(([k]) =>
      /^(bldg:|terrain:|prop:)/.test(k) && k !== 'terrain:grid').map(([,v]) => v.buf));
    const originals = {};
    for (const k of ['bufferData','bufferSubData']) {
      originals[k] = gl[k];
      gl[k] = function(...args) {
        if (staticBuffers.has(gl.getParameter(gl.ARRAY_BUFFER_BINDING))) stats.hoverStaticWrites++;
        return originals[k].apply(this,args);
      };
    }
    window.finishHover = () => {
      Object.assign(gl, originals);
      stats.hoverEyeDrift = Math.hypot(...R.camera.eyePos.map((v,i)=>v-eye[i]));
    };
    const cs = R._cleanRoadsTelemetry.cratersWorld;
    const fb = gl.createFramebuffer(), prev = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,R._roadMegatexture,0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw Error('road atlas');
      const {width,height,worldBounds:[x0,z0,x1,z1]}=R._roadMegatexMeta;
      const sx=width/(x1-x0), sz=height/(z1-z0);
      stats.craters = cs.map(({cx,cz,rad})=>{
        const x=(cx-x0)*sx,z=(cz-z0)*sz;
        const ox=Math.floor(x-rad*sx*1.24), oz=Math.floor(z-rad*sz*1.24);
        const w=Math.ceil(2.48*rad*sx), h=Math.ceil(2.48*rad*sz);
        const data=new Uint8Array(4*w*h);
        gl.readPixels(ox,oz,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
        let white=0, samples=0, peak=0;
        for(let j=0;j<h;j++) for(let i=0;i<w;i++){
          if(Math.hypot((ox+i+.5-x)/sx,(oz+j+.5-z)/sz)>rad*1.24-1/Math.min(sx,sz)) continue;
          const p=(j*w+i)*4, value=Math.min(data[p],data[p+1],data[p+2]);
          samples++; peak=Math.max(peak,value);
          if(value>=145) white++;
        }
        return {cx,cz,samples,white,peak};
      });
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER,prev);
      gl.deleteFramebuffer(fb);
    }
    return {cards:document.querySelector('#hud6a-squad-strip').innerText,
      expectedLimit:S.scenario.victoryCondition.maxTurns, limit:document.querySelector('#hud6a-tb-sub').textContent,stats};
  });
  console.log(initial.limit);
  await page.mouse.move(880,590);
  await page.mouse.move(1190,520,{steps:15});
  await page.evaluate(async () => {
    finishHover();
    const eye = [...R.camera.eyePos];
    if(!L.triggerSectorSatellitePulse()) throw Error('satellite unavailable');
    await __measureFrames(42);
    metrics.satelliteDrift=Math.hypot(...R.camera.eyePos.map((v,i)=>v-eye[i]));
    // Fixed steps for precise sampling between slew, launch and contact.
    const draw = R.render.bind(R);
    let clock = performance.now()/1000;
    R.render = (s,ui) => draw(s,ui,0,clock);
    window.stepScene = (n=1,dt=16) => {
      for(let k=0;k<n;k++) draw(S,L.uiState,dt,clock+=dt/1000);
    };
    window.restoreClock = () => { R.render = draw; };
    const select = (team,type) => S.units.find(u=>u.alive && u.team===team && u.typeId===type);
    const place = (u,x,y) => {
      const occ=S.units.find(v=>v!==u && v.alive && v.x===x && v.y===y);
      if(occ) Object.assign(occ,{x:u.x,y:u.y});
      return Object.assign(u,{x,y,spotted:true,embarkedInId:null});
    };
    const clone = (u,team,id) => {
      const c = {...structuredClone(u),uid:id,team,faction:team==='player'?S.playerFaction:S.aiFaction,x:0,y:0};
      S.units.push(c);
      return c;
    };
    const apc = select('player','apc') || clone(select('enemy','apc'),'player',99001);
    const enemy = select('enemy','apc') || clone(apc,'enemy',99002);
    const tnk = select('player','tnk') || clone(select('enemy','tnk'),'player',99003);
    const wreck = clone(apc,'player',99004);
    window.units={apc,enemy,tnk,wreck,fpv:select('player','fpv'),mor:select('player','mor')};
    place(apc,6,11); place(enemy,6,7); place(tnk,10,11); place(wreck,8,10);
    for(const u of [apc,enemy,tnk,wreck]) S.fog.player[u.y][u.x]=0;
    S.selectedUnitId=apc.uid;
    S.highlights.move=R._cleanRoadsTelemetry.cratersWorld.map(c=>({x:c.gx,y:c.gy,cost:1}));
    S.smokeTiles=[{x:12,y:10,turnsLeft:2,expiresTurn:3}];
    L.ui.updateHud(S,L.uiState);
    stepScene(4);
    Object.assign(metrics,{maxSmokeY:R._maxSmokeY, smokeTriangles:R._lastSmoke3dTriangles,
      craterFrames:R._craterFrameCount, craterSubgrids:R._craterDrapedSubgridCount,
      vertices:R._lastTerrainGridVertsSnapshot?.length/11});
  });
  await shot('craters_smoke3d_and_hod3_cards');
  const damaged = await page.evaluate(() => {
    const {apc,enemy,wreck}=units;
    S.smokeTiles=[];
    S.highlights.move=[];
    S.selectedUnitId=null;
    Object.assign(apc,{hp:apc.maxHp*.15,suppressed:true,suppression:100,status:'suppressed'});
    for(let i=0;i<3;i++){
      R.triggerUnitHitFeedback(apc.uid,{fromX:6,fromY:7,toX:6,toY:11,damage:27});
      stepScene(3);
      if(!R._lastRenderedUnitMeta.has(apc.uid)) throw Error('APC missing after hit '+i);
    }
    Object.assign(wreck,{alive:false,hp:0});
    stepScene();
    const wreckDraws = () => R._scratchUnitDrawCalls.filter(dc=>dc.tint===R._tintWreck &&
      Math.hypot(dc.model[12]-17,dc.model[14]-21)<1.8).length;
    metrics.firstFrameWreckNodes=wreckDraws();
    stepScene(28,40);
    L.ui.updateHud(S,L.uiState);
    // Difference the same frozen frame with and without this vehicle's PBR draws.
    // Background, other units and the 2D HUD must not contribute to hull luma.
    const gl=R.gl, P=R.shaders.pbr, w=gl.drawingBufferWidth, h=gl.drawingBufferHeight;
    const read = () => {
      const data=new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,data);
      return data;
    };
    const sample = (u,hint) => {
      const x=u.x*2+1,z=u.y*2+1, m=R.camera.vpMat;
      const proj = k=>x*m[k]+m[4+k]*.55+z*m[8+k]+m[12+k];
      const cx=Math.round((proj(0)/proj(3)+1)*w/2), cy=Math.round((proj(1)/proj(3)+1)*h/2);
      const draw=gl.drawArrays, matrix=gl.uniformMatrix4fv, scalar=gl.uniform1f;
      let model,material,skipped=0,finite=true,back;
      stepScene(1,0);
      const pixels=read();
      gl.uniform1f=function(loc,v){
        if(loc===P.u.uMatHint) material=v;
        return scalar.apply(this,arguments);
      };
      gl.uniformMatrix4fv=function(loc,t,v){
        if(loc===P.u.uModel) model=v;
        return matrix.apply(this,arguments);
      };
      gl.drawArrays=function(){
        if(model && material===hint && Math.hypot(model[12]-x,model[14]-z)<1.65 &&
          gl.getParameter(gl.CURRENT_PROGRAM)===P.prog) {
          skipped++;
          finite &&= model.every(Number.isFinite) && [0,4,8].every(i=>Math.hypot(...model.slice(i,i+3))>1e-5);
          return;
        }
        return draw.apply(this,arguments);
      };
      try { stepScene(1,0); back=read(); }
      finally { gl.drawArrays=draw; gl.uniformMatrix4fv=matrix; gl.uniform1f=scalar; }
      const values=[];
      for(let j=cy-44;j<cy+45;j++) for(let i=cx-48;i<cx+49;i++){
        const p=(j*w+i)*4;
        if(Math.abs(pixels[p]-back[p])+Math.abs(pixels[p+1]-back[p+1])+Math.abs(pixels[p+2]-back[p+2])>9)
          values.push(.2126*pixels[p]+.7152*pixels[p+1]+.0722*pixels[p+2]);
      }
      values.sort((a,b)=>a-b);
      return {skipped,finite,pixels:values.length,median:values[values.length>>1],p95:values[Math.floor(.95*values.length)]};
    };
    metrics.apc=sample(apc,1);
    metrics.enemy=sample(enemy,3);
    metrics.wreck=sample(wreck,4);
    metrics.wreckNodes=wreckDraws();
    S.selectedUnitId=apc.uid;
    L.ui.updateHud(S,L.uiState);
    stepScene();
    return metrics;
  });
  console.log({apc:damaged.apc,enemy:damaged.enemy,wreck:damaged.wreck});
  await shot('damaged_live_btr_and_3d_wrecks');
  const firing=await page.evaluate(async () => {
    const {previewAttack}=await import('/src/core/combat.js');
    const {apc,tnk,mor,enemy}=units;
    const fpv=S.units.find(u=>u.typeId==='fpv_fiber' && u.team==='player');
    const ui=L.uiState, banner=document.querySelector('#hud6a-turn-banner');
    metrics.shotsWhileTurnBannerVisible=0;
    metrics.flashes=[];
    for(const [u,method,idx] of [[apc,'spawnAutocannon30mmMuzzleAndCasing',6],[tnk,'spawnTank125MuzzleBlast',3]]) {
      const original=R.vfx[method];
      R.vfx[method]=function(...args) {
        if(ui.turnBannerVisible || !banner.classList.contains('hidden')) metrics.shotsWhileTurnBannerVisible++;
        const pose=R._unitWorldOrientation.get(u.uid);
        const fx=R._fx3d.find(f=>f.attackerUid===u.uid && f.origin);
        metrics.flashes.push({type:u.typeId,live:fx?.origin.live,error:fx?.origin.aimErrorDeg,
          tipDelta:Math.hypot(args[0]-pose.muzzleX,args[1]-pose.muzzleY,args[2]-pose.muzzleZ),
          axisDelta:Math.hypot(args[idx]-pose.axisX,args[idx+1]-pose.axisY,args[idx+2]-pose.axisZ)});
        return original.apply(this,args);
      };
    }
    metrics.contacts=[];
    const fire=(u,x,y) => {
      const ev={type:'projectile',spriteType:u.typeId,attackerId:u.uid,team:'player',
        fromX:u.x,fromY:u.y,toX:x,toY:y,warhead:'kinetic'};
      L.renderer.spawnCombatEvents([ev],S.lang,{deferDamageToContact:true});
    };
    // The stock match and a separate twenty-turn match must each use their actual cap.
    const twenty={...S,scenario:{...S.scenario,victoryCondition:{...S.scenario.victoryCondition,maxTurns:20}}};
    L.ui._clearTurnPhaseBanner(true);
    L.ui.updateHud(twenty,ui);
    metrics.twenty=document.querySelector('#hud6a-tb-sub').textContent;
    metrics.twentyCounter=document.querySelector('#hud6a-end-turn-meta').textContent;
    fire(apc,enemy.x,enemy.y);
    fire(tnk,8,6);
    stepScene(15,40);
    metrics.blocked=R._fx3d.filter(f=>f.contactSync && f.elapsed<0).length;
    L.ui._clearTurnPhaseBanner(false);
    const targets=[];
    window.pendingTargets=targets;
    // Exercise the actual combat pipeline and observe the game's own HP holds.
    for(const [u,x,y,tx,ty] of [[fpv,14,11,14,6],[mor,9,12,10,7]]) {
      const target=S.units.find(v=>v.team==='enemy' && v.alive && v!==enemy &&
        v.typeId==='ass' && !targets.some(t=>t.u===v)) ||
        S.units.find(v=>v.team==='enemy' && v.alive && v!==enemy && v.typeId==='inf' && !targets.some(t=>t.u===v));
      for(const [unit,a,b] of [[u,x,y],[target,tx,ty]]){
        const occ=S.units.find(v=>v!==unit && v.alive && v.x===a && v.y===b);
        if(occ) Object.assign(occ,{x:unit.x,y:unit.y});
        Object.assign(unit,{x:a,y:b,spotted:true});
        S.fog.player[b][a]=0;
      }
      const hp=target.hp;
      const preview=previewAttack(S,u,tx,ty);
      if(!preview.valid) throw Error(u.typeId+': '+JSON.stringify(preview));
      S.pendingCombat={attackerId:u.uid,defenderId:target.uid,tx,ty,preview};
      L.confirmCombat();
      const fx=R._fx3d.find(f=>f.attackerUid===u.uid && f.onContact);
      if(!fx) throw Error('missing contact for '+u.typeId);
      const contact=fx.onContact;
      fx.onContact=()=>{
        const before=ui.visualHpOverrides?.get(target.uid)?.hp;
        contact();
        metrics.contacts.push({type:u===mor?'mor':'fpv',time:fx.elapsed,duration:fx.duration,
          held:before===hp,released:!ui.visualHpOverrides.has(target.uid)});
      };
      targets.push({u:target,hp});
    }
    // A prior contact at another cell should still produce only one label.
    const ev={type:'damage',unitId:apc.uid,x:apc.x,y:apc.y,amount:54,isCrit:true};
    L.renderer.spawnCombatEvents([ev,{type:'suppress',x:ev.x,y:ev.y}],S.lang,{fixedImpactMs:0,skipGenericProjectile:true});
    stepScene(18,16);
    const cells=new Map();
    for(const f of L.renderer.floatingTexts) {
      const k=(f.gx??f.x)+','+(f.gy??f.y);
      cells.set(k,(cells.get(k)||0)+1);
    }
    metrics.maxSimultaneousToastsPerCell=Math.max(0,...cells.values());
    metrics.toast=L.renderer.floatingTexts.find(f=>f.kind==='damage_hp')?.text;
    metrics.fpvFrames=R._lastFpvStrikeTelemetry?.inFlightFramesSeen;
    metrics.mortar=R._lastMortarFlightTelemetry?.tracerVisible && R._lastMortarFlightTelemetry.p;
    metrics.heldInFlight=targets.filter(({u,hp})=>ui.visualHpOverrides?.get(u.uid)?.hp===hp && u.hp<hp).length;
    // Flight telemetry alone can be true while the apex is above the viewport.
    // Verify raster coverage by subtracting the frame without the projectile VBO.
    const coverage = (key,point) => {
      const gl=R.gl, m=R.camera.vpMat, draw=gl.drawArrays;
      const {px,py,pz}=point;
      const clip=k=>px*m[k]+py*m[4+k]+pz*m[8+k]+m[12+k];
      const x=Math.round((1+clip(0)/clip(3))*gl.drawingBufferWidth*.5);
      const y=Math.round((1+clip(1)/clip(3))*gl.drawingBufferHeight*.5);
      if(x<32 || x>gl.drawingBufferWidth-32 || y<32 || y>gl.drawingBufferHeight-32) return {x,y,pixels:0,px,py,pz,
        plan:R._fx3d.find(f=>f.fpvStrikeSpec)?.fpvStrikeSpec,eye:[...R.camera.eyePos]};
      const buf=R.cache._map.get(key)?.buf;
      const read=()=>{
        const rgba=new Uint8Array(64*64*4);
        gl.readPixels(x-32,y-32,64,64,gl.RGBA,gl.UNSIGNED_BYTE,rgba);
        return rgba;
      };
      stepScene(1,0);
      const front=read();
      let skipped=0, pixels=0;
      gl.drawArrays=function(...args){
        if(gl.getParameter(gl.ARRAY_BUFFER_BINDING)===buf){ skipped++; return; }
        return draw.apply(this,args);
      };
      try {
        stepScene(1,0);
        const back=read();
        for(let i=0;i<front.length;i+=4) {
          if(Math.abs(front[i]-back[i])+Math.abs(front[i+1]-back[i+1])+Math.abs(front[i+2]-back[i+2])>16) pixels++;
        }
      } finally {gl.drawArrays=draw;}
      stepScene(1,0);
      return {x,y,skipped,pixels};
    };
    metrics.droneCoverage=coverage('prim:fpv_fiber_flight',R._lastFpvStrikeTelemetry);
    metrics.bombCoverage=coverage('prim:mortar82_bomb',R._lastMortarFlightTelemetry);
    return {flashes:metrics.flashes,toast:metrics.toast,fpv:metrics.fpvFrames,mortar:metrics.mortar};
  });
  console.log(firing);
  await shot('turret_aligned_fire_fpv_mortar_toast');
  await page.evaluate(async () => {
    const {hasLos}=await import('/src/core/map.js');
    const {UNIT_TYPES}=await import('/src/core/config.js');
    stepScene(45,30);
    metrics.released=pendingTargets.every(({u})=>!L.uiState.visualHpOverrides.has(u.uid));
    metrics.fpvContact=R._lastFpvStrikeTelemetry?.impactTriggered;
    metrics.mortarContact=R._lastMortarFlightTelemetry?.impactFrameSynced;
    S.activeTeam='enemy';
    S.selectedUnitId=units.enemy.uid;
    S.highlights.move=[{x:6,y:8,cost:1},{x:6,y:9,cost:1}];
    stepScene(2);
    const count=k=>R.cache._map.get(k)?.count||0;
    metrics.enemyTurnMoveQuadsCount=(count('terrain:grid')+count('ov:ground'))/6;
    metrics.enemyTurnSelectionFramesCount=Number(Boolean(R._lastActiveUnitWhiteFrame?.active));
    restoreClock();
    S.turn=2;
    S.activeTeam='player';
    S.selectedUnitId=null;
    S.highlights.move=[];
    const enemies=S.units.filter(u=>u.alive && u.team==='enemy' && u.embarkedInId==null);
    metrics.hiddenTargets=enemies.length;
    metrics.cooldown=S.hqSupport.player.hq_satellite.cooldownLeft;
    // Stale satellite memory must not be sufficient for either display.
    // Some northern cells still have a clear fog bit left by the scan. Require
    // actual observation as well, independently of the renderer's FoW helper.
    const allies=S.units.filter(v=>v.team==='player' && v.alive && v.hp>0 && v.embarkedInId==null);
    metrics.staleClearCells=0;
    for(const u of enemies){
      u.spotted=true;
      const observed=allies.some(v=>
        Math.max(Math.abs(v.x-u.x),Math.abs(v.y-u.y))<=(v.vision??UNIT_TYPES[v.typeId].vision) &&
        hasLos(S,v.x,v.y,u.x,u.y));
      if(!observed) metrics.staleClearCells++;
      S.fog.player[u.y][u.x]=observed?1:0;
    }
    L.ui.updateHud(S,L.uiState);
  });
  await waitBanner();
  await page.waitForTimeout(550);
  const result=await page.evaluate(async ()=>{
    const enemies=S.units.filter(u=>u.alive && u.team==='enemy' && u.embarkedInId==null);
    L.ui.syncHud6aMinimap(S,L.uiState,R);
    metrics.unspottedRenderedEnemies3DCount=enemies.filter(u=>R._lastRenderedUnitMeta.has(u.uid)).length;
    metrics.unspottedMinimapEnemyDotsCount=L.ui._lastMinimapStats.visibleEnemyDotsDrawn;
    metrics.skipped=L.ui._lastMinimapStats.hiddenEnemyDotsSkipped;
    metrics.fusedVboStats=R.getFusedUnitVboStats();
    metrics.perf=await __measureFrames(110);
    return metrics;
  });
  await shot('strict_fow_3d_and_minimap_turn2');
  console.log(JSON.stringify(result,null,2));
  assert.match(initial.cards,/ХОД\s*3\s*\/\s*3/);
  assert.doesNotMatch(initial.cards,/БОЙ/);
  assert.ok(initial.limit.endsWith(String(initial.expectedLimit)));
  assert.match(result.twenty,/ЛИМИТ 20/);
  assert.match(result.twentyCounter,/1\s*\/\s*20/);
  assert.equal(result.fullStaticDrawCount,64);
  assert.equal(budget.staticDrawCount,64);
  assert.equal(result.hoverStaticWrites,0);
  assert.equal(result.hoverEyeDrift,0);
  assert.equal(result.satelliteDrift,0);
  assert.equal(result.fusedVboStats.leaked,0);
  assert.equal(result.craters.length,7);
  for(const c of result.craters) assert.ok(c.samples>20 && c.white===0);
  assert.equal(result.craterFrames,0);
  // Four borders × five segments, plus the non-transparent interior quads.
  assert.ok(result.craterSubgrids>=3 && result.vertices>result.craterSubgrids*4*5*6);
  assert.ok(result.maxSmokeY>=2 && result.smokeTriangles>0);
  for(const veh of [result.apc,result.enemy,result.wreck])
    assert.ok(veh.finite && veh.skipped>0 && veh.pixels>=25,JSON.stringify(veh));
  assert.ok(result.enemy.median>=24 && result.enemy.p95<=135);
  assert.ok(result.wreck.median>=18 && result.wreck.median<=34);
  assert.ok(result.firstFrameWreckNodes>0 && result.wreckNodes>0);
  assert.equal(result.enemyTurnMoveQuadsCount,0);
  assert.equal(result.enemyTurnSelectionFramesCount,0);
  assert.ok(result.blocked>=2 && result.shotsWhileTurnBannerVisible===0);
  assert.equal(new Set(result.flashes.map(f=>f.type)).size,2);
  for(const f of result.flashes) assert.ok(f.live && Math.abs(f.error)<=2.5 && f.axisDelta<.0001 && f.tipDelta<.0001,JSON.stringify(f));
  assert.ok(result.fpvFrames>=2 && result.mortar>0 && result.mortar<1);
  for(const c of [result.droneCoverage,result.bombCoverage])
    assert.ok(c.skipped>0 && c.pixels>10,JSON.stringify(c));
  assert.equal(result.heldInFlight,2);
  assert.ok(result.released && result.mortarContact && result.fpvContact);
  for(const [id,min,max] of [['mor',260,350],['fpv',380,460]]) {
    const c=result.contacts.filter(v=>v.type===id);
    assert.ok(c.length===1 && c[0].held && c[0].released && c[0].time>=c[0].duration && c[0].duration>=min && c[0].duration<=max);
  }
  assert.equal(result.maxSimultaneousToastsPerCell,1);
  assert.match(result.toast,/54 ОЗ.*КРИТ.*ПОДАВЛЕН/i);
  assert.ok(result.cooldown>0 && result.staleClearCells>0 && result.hiddenTargets>0 && result.skipped===result.hiddenTargets);
  assert.equal(result.unspottedRenderedEnemies3DCount,0);
  assert.equal(result.unspottedMinimapEnemyDotsCount,0);
  assert.ok(result.perf.p95FrameMs<=16.8);
});
console.log('[astra-mod1] PASS');

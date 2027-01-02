import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from '../scripts/verify_arch_fix4d_d3d11.mjs';
import { install } from '../scripts/verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const dir = path.resolve('tmp_step6_ballistics_verify');
fs.mkdirSync(dir, {recursive:true});
const shots = [
  'step6_01_mortar_high_arc_and_ground_level_detonation_no_white_pole_1080p.png',
  'step6_02_uav2_vog_tactics_overhead_drop_preview_no_foot_arc_1080p.png',
  'step6_03_uav2_vog_live_quadcopter_hover_drop_and_ground_blast_1080p.png',
  'step6_04_infantry_rgd_smooth_3d_parabola_and_clean_2m_contour_1080p.png',
  'step6_05_rpg7_prewarmed_first_shot_clean_trail_and_impact_1080p.png'
];
const report = {cases:[], screenshots:[], errors:[]};
const save = () => fs.writeFileSync(path.join(dir,'step6_ballistics_report.json'),JSON.stringify(report,null,2)+'\n');

async function initAudit() {
  const gl=R.gl, W=gl.drawingBufferWidth, H=gl.drawingBufferHeight;
  const gpu=gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
  L.renderer.alignCamera3DToFront(S,true);
  await frames(30);
  const stdOverviewVpMat = new Float32Array(R.camera.vpMat);
  const projectWithVp = (vp, x, y, z) => {
    const w = x*vp[3] + y*vp[7] + z*vp[11] + vp[15];
    if (!(w > 0.05)) return { visible: false, x: -1, y: -1 };
    const nx = (x*vp[0] + y*vp[4] + z*vp[8] + vp[12]) / w;
    const ny = (x*vp[1] + y*vp[5] + z*vp[9] + vp[13]) / w;
    return {
      visible: nx >= -1 && nx <= 1 && ny >= -1 && ny <= 1,
      x: (1 + nx) * 0.5 * W,
      y: (1 - ny) * 0.5 * H
    };
  };
  const p95FrameMs=await frames(120);
  const px=new Uint8Array(W*H*4);
  R.render(S,L.uiState,0,performance.now()*.001);
  gl.readPixels(0,0,W,H,gl.RGBA,gl.UNSIGNED_BYTE,px);
  let luma=0;
  for(let i=0;i<px.length;i+=16) luma+=.299*px[i]+.587*px[i+1]+.114*px[i+2];
  const overviewLuma=+(luma*16/px.length).toFixed(2);
  const modelKeys=['pg7v_rocket','mortar82_bomb','vog_carrier','vog','lowpoly_grenade'];
  const keys=[...modelKeys.map(k=>'prim:'+k),'ov:mortarArc','ov:weaponAim','prim:rpg7_tube'];
  const entries=keys.map(k=>R.cache._map.get(k));
  const resident=entries.every(b=>b && gl.isBuffer(b.buf) && b.dynamicCap!==0);
  const weaponVfxPoolsPrewarmedOnInit=!!(R._perfStartup?.weaponVfxPoolsPrewarmedOnInit &&
    resident && R.vfx._vboAlphaRing.length===4 && R.vfx._vboAddRing.every(b=>gl.isBuffer(b)));
  const meshSize = name => {
    const b=R.cache._map.get('prim:'+name);
    const data=new Float32Array(b.count*11);
    gl.bindBuffer(gl.ARRAY_BUFFER,b.buf);
    gl.getBufferSubData(gl.ARRAY_BUFFER,0,data);
    let lo=Infinity, hi=-Infinity;
    for(let i=1;i<data.length;i+=11){lo=Math.min(lo,data[i]);hi=Math.max(hi,data[i]);}
    return hi-lo;
  };
  const initial=JSON.stringify(S);
  const hud=L.uiState;
  const next=()=>new Promise(requestAnimationFrame);
  const drawArrays=gl.drawArrays, bind=R._bindPbrAttribs;
  let bound=null, data=null, target=null, shooter=null, flags={}, cold=false;
  const modelByBuffer=new Map(entries.map((b,i)=>[b,keys[i]]));
  R._bindPbrAttribs=function(shader,b) {
    bound=modelByBuffer.get(b);
    return bind.apply(this,arguments);
  };
  gl.drawArrays=function(mode,first,count) {
    if(data && count && bound) {
      if(bound.startsWith('prim:')) {
        const m=R._fxModelMat;
        flags[bound]=[m[12],m[13],m[14]];
      } else if(count===R.cache._map.get(bound)?.count) flags[bound]=count;
    }
    return drawArrays.apply(gl,arguments);
  };
  const coldStats={compileShader:0,linkProgram:0,createTexture:0,createBuffer:0,maxRenderMs:0};
  for(const k of ['compileShader','linkProgram','createTexture','createBuffer']) {
    const fn=gl[k];
    gl[k]=function(){
      if(cold) {
        coldStats[k]++;
        if(k==='createBuffer') coldStats.lastBuffer=new Error().stack;
      }
      return fn.apply(gl,arguments);
    };
  }
  for(const [method,kind] of [['spawnMortarImpactBlast','mortar'],['spawnGrenadeFragFan','frag'],['spawnRpgImpactFan','rpg']]) {
    const fn=R.vfx[method];
    R.vfx[method]=function(x,y,z) {
      if(data) data.impacts.push({kind,x,y,z,frame:R._frameCounter,elapsed:data.fx?.elapsed,duration:data.fx?.duration});
      return fn.apply(this,arguments);
    };
  }
  const measureBlastDustCloud = (tx, floorY, tz) => {
    const pts = (R.vfx?._particles || []).filter(
      p => p && p.isHeDustCloud && !p.additive && p.quad === 0 && Math.hypot(p.x - tx, p.z - tz) <= 1.85
    );
    if (pts.length < 6) {
      return { count: pts.length, radiusStdDevM: 0, scaleRatio: 1, corePuffs: 0, maxLiftM: 0 };
    }
    const radii = pts.map(p => Math.hypot(p.x - tx, p.z - tz));
    const sizes = pts.map(p => p.size1 || p.size0 || 0.2);
    const meanR = radii.reduce((a, b) => a + b, 0) / radii.length;
    const varR = radii.reduce((a, r) => a + (r - meanR) * (r - meanR), 0) / radii.length;
    const minSz = Math.max(0.01, Math.min(...sizes));
    const maxSz = Math.max(...sizes);
    const corePuffs = radii.filter(r => r <= 0.20).length;
    const maxLiftM = Math.max(...pts.map(p => (p.y || 0) - floorY));
    return {
      count: pts.length,
      meanRadiusM: +meanR.toFixed(4),
      radiusStdDevM: +Math.sqrt(varR).toFixed(4),
      scaleRatio: +(maxSz / minSz).toFixed(3),
      corePuffs,
      maxLiftM: +maxLiftM.toFixed(3)
    };
  };
  const origRender=R.render;
  let costs={};
  for(const k of ['_drawShadowPass','_renderFx3D','_runPostProcess','_ensureOverlayBuffer','_updateFlatTacticalLinesDynamic3D','_ensureSceneBuffers']) {
    const fn=R[k];
    if(!fn) continue;
    R[k]=function(){
      const t=performance.now();
      const value=fn.apply(this,arguments);
      costs[k]=performance.now()-t;
      return value;
    };
  }
  R.render=function() {
    flags={};
    costs={};
    const start=performance.now();
    const res=origRender.apply(this,arguments);
    if(cold && performance.now()-start>coldStats.maxRenderMs) {
      coldStats.maxRenderMs=performance.now()-start;
      coldStats.peak={at:data.frames,phase:data.fx?.elapsed,costs};
    }
    if(!data) return res;
    const f=R._frameCounter;
    const {tx,tz,sx,sz}=data;
    const aim=flags['ov:weaponAim'];
    if(data.fired && aim) data.aimAfter++;
    if(aim || flags['ov:mortarArc']) {
      const v=aim ? R._weaponPools.aim : R._weaponPools.trail;
      const end=(aim||flags['ov:mortarArc'])*11;
      let pole=false, foot=false;
      for(let i=0;i<end;i+=11) {
        const h=v[i+1], ds=Math.hypot(v[i]-sx,v[i+2]-sz);
        if(h>1.6 && (ds<.22 || Math.hypot(v[i]-tx,v[i+2]-tz)<.22) &&
           Math.min(v[i+6],v[i+7],v[i+8])>.78 && v[i+10]>.32) pole=true;
        if(h>.3 && Math.hypot(v[i]-tx,v[i+2]-tz)>.65) foot=true;
      }
      if(pole) data.poleFrames++;
      if(foot && data.kind==='vog') data.footArcFrames++;
    }
    if(!data.fired) return res;
    data.frames++;
    const hp=hud.visualHpOverrides?.get(target.uid);
    const popup=L.renderer.floatingTexts.find(t=>t.kind==='damage_hp' && t.gx===target.x && t.gy===target.y);
    if(!data.impacts.length) {
      if(!hp || hp.hp!==data.before || popup || hud.spentAmbushUnitIds?.has(target.uid)) data.early++;
    } else if(data.impacts[0].frame===f) {
      data.onContact={hp:target.hp,held:!!hp,spent:!!hud.spentAmbushUnitIds?.has(target.uid),
        popup:popup?.text,popupWorldY:popup?.worldY,delay:popup?.delay,
        cut:R.getBuildingCutRec(target.x,target.y)?.wantCut,
        scorch:R.vfx._scorchMarks.some(s=>Math.hypot(s.x-tx,s.z-tz)<.15)};
      if(data.kind !== 'rpg') {
        data.dustAudit = measureBlastDustCloud(tx, data.impacts[0].y, tz);
      }
    }
    if(flags['prim:pg7v_rocket']) data.rockets++;
    if(flags['prim:mortar82_bomb'] && flags['ov:mortarArc']) {
      data.bombFrames++;
      const [x,y,z]=flags['prim:mortar82_bomb'];
      if(y > data.peak) {
        data.peak = y;
        data.peakPos = [x, y, z];
        const pCam = R.camera.projectToScreen(x, y, z, W, H, {});
        const pStd = projectWithVp(stdOverviewVpMat, x, y, z);
        data.apexInActiveCam = Boolean(pCam?.visible && pCam.x >= 40 && pCam.x <= 1880 && pCam.y >= 20 && pCam.y <= 1060);
        data.apexInStdOverview = Boolean(pStd.visible && pStd.x >= 40 && pStd.x <= 1880 && pStd.y >= 20 && pStd.y <= 1060);
      }
      const p=R.camera.projectToScreen(x,y,z,W,H,{});
      if(p?.visible && p.x>=40 && p.x<=1880 && p.y>=20 && p.y <= 1060) data.inViewport++;
    }
    if(flags['prim:lowpoly_grenade']) {
      const [x,y,z]=flags['prim:lowpoly_grenade'], v=R.camera.vpMat;
      const depth=v[3]*x+v[7]*y+v[11]*z+v[15];
      const h=2*(depth-.055)*Math.tan(R.camera.fovDeg*Math.PI/360);
      data.maxArea=Math.max(data.maxArea,.082**2/(h*h*W/H));
      data.grenades++;
    }
    const drone=flags['prim:vog_carrier'], vog=flags['prim:vog'];
    if(drone && vog && data.fx?.pose?.released) {
      data.drops.push({drone,vog,ms:data.fx.elapsed});
    }
    if(drone && !vog && data.impacts.length) data.returnPos=drone;
    return res;
  };

  window.prepare=async spec=>{
    data=null;
    Object.assign(S,JSON.parse(initial));
    L.renderer.floatingTexts.length=0;
    hud.spentAmbushUnitIds?.clear();
    hud.visualHpOverrides?.clear();
    hud.assaultWeaponMode='mg';
    shooter=S.units.find(u=>u.uid===spec.uid);
    target=S.units.find(u=>u.team==='enemy' && u.typeId===(spec.kind==='rpg'?'apc':'inf'));
    const [ax,ay,bx,by]=spec.cells;
    S.units=S.units.filter(u=>u===shooter || u===target ||
      (u.typeId==='hq_bunker' || (u.team==='player' && Math.abs(u.x-ax)+Math.abs(u.y-ay)>3)));
    Object.assign(shooter,{x:ax,y:ay});
    Object.assign(target,{x:bx,y:by,spotted:true,concealedFor:{},hp:100,maxHp:100,alive:true});
    S.fog.player[by][bx]=0;
    R._clearUnitWorldMatsCache(true);
    select(shooter);
    focusCell(...spec.camera);
    await frames(14);
    const deadline=performance.now()+5000;
    while(L.renderer._aimLineSuppressMs>0 || R.hasActiveOutgoingAttackFx()) {
      if(performance.now()>deadline) throw Error('Previous attack did not finish');
      await next();
    }
    const tx=2*bx+1,tz=2*by+1,sx=2*ax+1,sz=2*ay+1;
    const floor=R.sampleWalkableBootFloorY(S,tx,tz,bx,by);
    data={...spec,tx,tz,sx,sz,floor,before:target.hp,terrain:S.grid[by][bx].type,
      frames:0,early:0,impacts:[],aimAfter:0,poleFrames:0,footArcFrames:0,bombFrames:0,
      peak:0,inViewport:0,maxArea:0,grenades:0,rockets:0,drops:[]};
    const mode=spec.kind==='rpg'?'rpg':spec.kind==='mortar'?'mg':'grenade';
    if(!spec.auto) {
      if(spec.kind==='vog') {
        const measureDockBtn = () => {
          const card = document.getElementById('hud6a-w-mg');
          const lbl = document.getElementById('hud6a-w-mg-lbl');
          const cr = card.getBoundingClientRect();
          const range = document.createRange();
          range.selectNodeContents(lbl);
          const tr = range.getBoundingClientRect();
          const overflowPx = Math.max(0, lbl.scrollWidth - lbl.clientWidth, Math.ceil(tr.width) - card.clientWidth);
          const leftGapPx = +(tr.left - cr.left).toFixed(2);
          const rightGapPx = +(cr.right - tr.right).toFixed(2);
          return {
            text: lbl.textContent,
            overflowPx,
            leftGapPx,
            rightGapPx,
            minGapPx: +Math.min(leftGapPx, rightGapPx).toFixed(2)
          };
        };
        const ruDock = measureDockBtn();
        S.lang = 'en';
        L.ui.invalidateHud6aCache();
        L.ui.updateHud(S, L.uiState);
        const enDock = measureDockBtn();
        S.lang = 'ru';
        L.ui.invalidateHud6aCache();
        L.ui.updateHud(S, L.uiState);
        data.uavDockAudit = {
          ru: ruDock,
          en: enDock,
          overflowPx: Math.max(ruDock.overflowPx, enDock.overflowPx),
          minInlineGapPx: Math.min(ruDock.minGapPx, enDock.minGapPx)
        };
      }
      const btn=document.getElementById('hud6a-w-'+mode);
      data.slot=btn.innerText;
      btn.click();
      R._activeMapPointerHover=true;
      S.hoverTile={x:bx,y:by};
      L._lastHoverKey='';
      L._updateHoverContext();
      await frames(16);
      const tel=R._wpnPreviewTelemetry;
      data.preview={valid:tel.valid,mode:tel.weaponMode,arc:tel.arc,drop:tel.drop,
        line:hud.hoverFireLine?.status,hover:S.hoverTile,explicit:hud.weaponExplicitSlot,
        count:flags['ov:weaponAim']||0,groundArtifacts:0};
      if(data.preview.count && mode==='grenade') {
        const buf=R.cache._map.get('ov:weaponAim');
        const v=new Float32Array(buf.count*11);
        gl.bindBuffer(gl.ARRAY_BUFFER,buf.buf);
        gl.getBufferSubData(gl.ARRAY_BUFFER,0,v);
        const end=v.length-24*11;
        let x0=Infinity,x1=-Infinity,z0=Infinity,z1=-Infinity;
        for(let i=end;i<v.length;i+=11){
          if(Math.abs(v[i+1]-floor-.02)>.001) data.preview.groundArtifacts++;
          x0=Math.min(x0,v[i]);x1=Math.max(x1,v[i]);z0=Math.min(z0,v[i+2]);z1=Math.max(z1,v[i+2]);
        }
        data.preview.size=[x1-x0,z1-z0];
        if(spec.kind==='rgd') {
          let gaps=0;
          for(let i=12*11;i<end;i+=12*11) for(let j=0;j<3;j++)
            if(v[i+j]!==v[i-11*11+j]) gaps++;
          data.preview.gaps=gaps;
        }
      }
    }
    return {slot:data.slot,preview:data.preview,uavDockAudit:data.uavDockAudit};
  };
  window.fire=async()=>{
    const times=[];
    let prev=await next();
    const isCold=data.kind==='rpg';
    cold=isCold;
    data.fired=true;
    const start=performance.now();
    if(data.auto) {
      L._playCommanderOrder(S,{type:'attack',unitId:shooter.uid,targetId:target.uid,
        fromX:shooter.x,fromY:shooter.y,toX:target.x,toY:target.y,weaponMode:'mg'});
    } else {
      S.pendingCombat={attackerId:shooter.uid,defenderId:target.uid,tx:target.x,ty:target.y};
      L.confirmCombat();
    }
    data.issueMs=performance.now()-start;
    data.fx=R._fx3d.find(f=>f.contactSync);
    if(!data.fx) throw Error('No contact projectile '+JSON.stringify({case:data.kind,slot:data.slot,fx:R._fx3d.map(f=>f.kind),target:target.uid,mode:hud.assaultWeaponMode}));
    data.fxKind=data.fx.kind;
    data.roof=data.fx.morBallistics?.maxCorridorRoofY;
    data.plan=data.fx.plan;
    while(!data.impacts.length && times.length<240) {
      const now=await next();
      times.push(now-prev);
      prev=now;
    }
    cold=false;
    // Let the initial flash expand for two frames while keeping the release
    // timestamp, HP and popup samples above tied to the very first contact.
    await next();
    await next();
    data.maxFrameMs=+Math.max(...times).toFixed(3);
    if(isCold) data.gpuAudit={...coldStats,reused:entries.every((b,i)=>b===R.cache._map.get(keys[i]))};
    // Freeze only after timing stops, keeping the actual contact frame for the PNG.
    const pending=[], native=window.requestAnimationFrame;
    window.requestAnimationFrame=fn=>pending.push(fn);
    window.resumeShot=async()=>{
      window.requestAnimationFrame=native;
      for(const fn of pending) native(fn);
      if(data.kind==='vog') await frames(65);
      else await frames(8);
      data.returned=!R._fx3d.some(f=>f.kind==='vog_return');
      delete data.fx;
      const result=data;
      data=null;
      return result;
    };
  };
  return {gpu,viewport:[W,H],scenario:S.scenarioId,p95FrameMs,overviewLuma,weaponVfxPoolsPrewarmedOnInit,
    grenadeMeshSizeM:meshSize('lowpoly_grenade'),vogMeshSizeM:meshSize('vog'),prewarmMs:R._perfStartup?.heavyOrdnancePrewarmMs};
}

async function run(browser,port) {
  const {page,errors}=await openCityScene(browser,port);
  report.errors=errors;
  await page.evaluate(install);
  await page.mouse.move(18,20);
  Object.assign(report,await page.evaluate(initAudit));
  console.log(report);
  const shot=async i=>{
    const png=await page.screenshot({path:path.join(dir,shots[i])});
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],[1920,1080]);
    report.screenshots.push(shots[i]);
  };
  for(const spec of [
    {kind:'rpg',uid:3,cells:[5,10,7,10],camera:[6,10,12,.06,.82],impact:4},
    {kind:'mortar',uid:11,cells:[5,10,5,7],camera:[5.5,8.6,25,.38,.78],impact:0},
    {kind:'mortar',uid:12,cells:[12,10,12,4],camera:[12,7,23,.45,.90]},
    {kind:'mortar',uid:11,cells:[4,12,3,6],camera:[4,9,20,0,.84]},
    {kind:'mortar',uid:12,cells:[4,10,4,3],camera:[4,7,24,.2,1.04]},
    {kind:'vog',uid:14,cells:[8,10,8,4],camera:[8,5.55,19,3.1,1.10],previewShot:1,impact:2},
    {kind:'vog',uid:13,cells:[4,10,4,4],camera:[4,5,22,.3,.94],auto:true},
    {kind:'rgd',uid:3,cells:[9,10,11,10],camera:[10,10,12,.15,.78],previewShot:3},
    {kind:'rgd',uid:6,cells:[7,10,6,10],camera:[6,10,12,.12,.82]}
  ]) {
    console.log(spec.kind,spec.uid,await page.evaluate(s=>prepare(s),spec));
    if(spec.previewShot!=null) await shot(spec.previewShot);
    await page.evaluate(()=>fire());
    if(spec.impact!=null) await shot(spec.impact);
    const rec=await page.evaluate(()=>resumeShot());
    console.log({...rec,drops:rec.drops.length,preview:undefined});
    report.cases.push(rec);
    save();
  }
  await page.close();
}

function verify() {
  const cases=k=>report.cases.filter(c=>c.kind===k);
  const m=cases('mortar'), v=cases('vog'), g=cases('rgd'), r=cases('rpg')[0];
  const sum=(a,key)=>a.reduce((n,x)=>n+x[key],0);
  const dockAudit = v[0].uavDockAudit;
  const dustCases = [...m, ...v, ...g];
  Object.assign(report,{
    firstRpgShotMaxFrameMs:r.maxFrameMs,
    shaderProgramsLinkedDuringFirstRpgShot:r.gpuAudit.linkProgram,
    mortarVerticalWhitePoleFrames:sum(m,'poleFrames'),
    minMortarApexClearanceAboveRoofsM:+Math.min(...m.map(c=>c.peak-c.roof)).toFixed(3),
    apexInStandardViewport:Boolean(m[0]?.apexInActiveCam && m.every(c=>c.apexInStdOverview)),
    dustRingRadiusStdDevM:+Math.min(...dustCases.map(c=>c.dustAudit?.radiusStdDevM ?? 0)).toFixed(4),
    uavDockLabelOverflowPx:dockAudit?.overflowPx ?? 999,
    uavDockLabelMinInlineGapPx:dockAudit?.minInlineGapPx ?? 0,
    mortarMidAirDetonationCount:m.filter(c=>c.impacts[0]?.y>1.5 || Math.abs(c.impacts[0]?.y-c.floor)>.12).length,
    vogOperatorFootParabolaFrames:sum(v,'footArcFrames'),
    vogOperatorVerticalWhitePoleFrames:sum(v,'poleFrames'),
    jaggedGroundDotArtifactsCount:sum([...g,v[0]].map(c=>c.preview),'groundArtifacts'),
    maxGrenadeScreenAreaRatio:Math.max(...g.map(c=>c.maxArea)),
    aimArcVisibleAfterThrowClickFrames:sum([...g,...v],'aimAfter')
  });
  save();
  assert.deepEqual(report.errors,[]);
  assert.match(report.gpu,/GTX 1080 Ti.*Direct3D11/i);
  assert.equal(report.scenario,'bakhmut');
  assert.deepEqual(report.viewport,[1920,1080]);
  assert.equal(report.screenshots.length,5);
  assert.ok(report.weaponVfxPoolsPrewarmedOnInit && r.gpuAudit.reused);
  assert.equal(r.gpuAudit.compileShader+r.gpuAudit.linkProgram+r.gpuAudit.createTexture+r.gpuAudit.createBuffer,0);
  assert.ok(r.rockets>0);
  assert.ok(report.grenadeMeshSizeM>=.07 && report.grenadeMeshSizeM<=.11);
  assert.ok(report.vogMeshSizeM>=.08 && report.vogMeshSizeM<=.10);
  for(const c of [...m,...g,...v,r]) {
    assert.equal(c.impacts.length,1,c.kind);
    assert.equal(c.early,0,c.kind);
    const hit=c.impacts[0], hud=c.onContact;
    assert.ok(hud && !hud.held && hud.hp<c.before && hud.spent && hud.popup && !hud.delay,c.kind);
    if(c===r) continue;
    assert.equal(hit.elapsed,hit.duration);
    assert.ok(Math.hypot(hit.x-c.tx,hit.z-c.tz)<.001 && Math.abs(hit.y-c.floor)<=.10);
    assert.ok(Math.abs(hud.popupWorldY-hit.y-1.15)<.001 && hud.scorch);
    assert.ok(c.dustAudit && c.dustAudit.radiusStdDevM > 0.12 && c.dustAudit.corePuffs >= 2 && c.dustAudit.scaleRatio >= 1.5,
      `Blast dust cloud must be asymmetric & multi-scaled: ${JSON.stringify(c.dustAudit)}`);
  }
  for(const c of m) {
    assert.ok(c.bombFrames>=18 && c.roof>0 && c.peak>=c.roof+2.6 && c.peak<=11.5 && c.inViewport>=40,
      `Mortar arc metrics out of range: peak=${c.peak}, roof=${c.roof}, inViewport=${c.inViewport}`);
    assert.ok(c.preview.arc && c.preview.count && c.preview.valid);
  }
  assert.ok(m.some(c=>c.onContact.cut));
  assert.ok(report.minMortarApexClearanceAboveRoofsM>=2.6);
  assert.equal(report.apexInStandardViewport,true,'Mortar arc apex must remain visible inside standard combat overview viewport');
  assert.ok(report.dustRingRadiusStdDevM>0.12,`dustRingRadiusStdDevM=${report.dustRingRadiusStdDevM} <= 0.12`);
  assert.equal(report.uavDockLabelOverflowPx,0,`uavDockLabelOverflowPx=${report.uavDockLabelOverflowPx}`);
  assert.ok(report.uavDockLabelMinInlineGapPx>=3,`uavDockLabelMinInlineGapPx=${report.uavDockLabelMinInlineGapPx} < 3`);
  assert.ok(v[0].preview.drop && !v[0].preview.arc && v[0].preview.count>0);
  for(const c of v) {
    assert.ok(c.drops.length>=12 && c.returned);
    let last=Infinity;
    for(const {drone:[x,y,z],vog:[a,b,d],ms} of c.drops) {
      assert.ok(Math.hypot(x-c.tx,z-c.tz)<=.35 && y>=6.5);
      assert.ok(Math.hypot(a-c.tx,d-c.tz)<=.06 && b<y && b<=last);
      assert.ok(Math.abs(y-.13-4.905*((ms-c.plan.release)/1000)**2-b)<.001);
      last=b;
    }
    assert.ok(last<c.floor+1 && Math.hypot(c.returnPos[0]-c.sx,c.returnPos[2]-c.sz)<.35);
  }
  for(const c of [...g,v[0]]) assert.deepEqual(c.preview.size,[2,2]);
  for(const c of g) {
    assert.ok(c.grenades>0 && c.preview.gaps===0 && c.preview.valid && c.preview.arc && c.preview.count>0);
  }
  for(const k of ['mortarVerticalWhitePoleFrames','mortarMidAirDetonationCount','vogOperatorFootParabolaFrames',
    'vogOperatorVerticalWhitePoleFrames','jaggedGroundDotArtifactsCount','aimArcVisibleAfterThrowClickFrames'])
    assert.equal(report[k],0,k);
  assert.ok(report.maxGrenadeScreenAreaRatio<=.012);
  assert.ok(report.overviewLuma<92 && report.p95FrameMs<=17);
  assert.ok(report.firstRpgShotMaxFrameMs<=22 && r.gpuAudit.maxRenderMs<=22);
}
const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl','--log-file='+path.join(dir,'chromium.log')]});
try {
  await withCityServer(path.resolve('dist'), port=>run(browser,port));
  verify();
  report.pass=true;
  console.log('Step 6 PASS');
} finally {
  await browser.close();
  save();
}

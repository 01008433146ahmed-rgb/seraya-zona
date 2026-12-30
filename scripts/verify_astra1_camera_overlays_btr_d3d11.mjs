import assert from 'node:assert/strict';
import { createReadStream, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, resolve, sep } from 'node:path';
import { chromium } from 'playwright';
import { verifyDeterminism } from './verify_25d_determinism.mjs';

const root = resolve(import.meta.dirname, '..');
const refs = join(root, '.research/refs');
const viewport = { width: 1920, height: 1080 };
const mime = {
  '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css',
  '.json': 'application/json', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.mp3': 'audio/mpeg', '.ogg': 'audio/ogg', '.wav': 'audio/wav'
};

function serve(req, res) {
  const url = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
  const file = resolve(root, '.' + (url === '/' ? '/index.html' : url));
  if (!file.startsWith(root + sep) || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.writeHead(200, {
    'Content-Type': mime[extname(file)] || 'application/octet-stream',
    'Cross-Origin-Opener-Policy': 'same-origin', 'Cross-Origin-Embedder-Policy': 'require-corp',
    'Cache-Control': 'no-store'
  });
  createReadStream(file).pipe(res);
}

async function setup(page, port) {
  await page.goto(`http://127.0.0.1:${port}/?skipIntro=1`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => window.__gzLoop?.ui);
  await page.evaluate(() => {
    const start = __gzLoop.startMatch.bind(__gzLoop);
    __gzLoop.startMatch = cfg => start({
      ...cfg, rngSeed: 23366, skipFlyover: true, skipOpsBrief: true, skipSeamless: true
    });
  });
  await page.click('#menu-route-bakhmut');
  await page.click('#pst-deploy-btn');
  await page.waitForFunction(() => __gzLoop.inGame && __gzLoop.state?.units?.length > 10);
  const info = await page.evaluate(async () => {
    const L = __gzLoop, S = L.state, R = L.renderer.renderer3d;
    const gl = R.gl;
    const { getUnitRig3D } = await import('./src/view/engine3d/unitCatalog3d.js');
    const { TILE_WORLD_SIZE: size } = await import('./src/view/engine3d/math3d.js');
    const squad = (id, index = 0) => S.units.filter(u => u.team === 'player' && u.typeId === id)[index];
    const units = { 'ШТ-2': squad('ass',1), 'БПЛА-2': squad('fpv_fiber') || squad('fpv',1),
      'БТР-1': squad('apc'), 'МН-1': squad('mor') };
    const frames = async n => {
      for (let i = 0; i < n; i++) await new Promise(requestAnimationFrame);
    };
    const render = () => L.renderer.render(S, L.uiState);
    const select = name => {
      if (L.isSquadCamActive()) L.exitSquadCam(true);
      L.selectUnitById(units[name].uid, { noCamera: true, silent: true });
      if (L.isSquadCamActive()) L.exitSquadCam(true);
      L.renderer.alignCamera3DToFront(S,true);
    };
    const hover = (x,y) => {
      S.hoverTile = {x,y};
      L._updateHoverContext();
      render();
    };
    const eye = () => [...R.camera.eyePos];
    const drift = p => Math.hypot(...eye().map((v,i) => v-p[i]));
    const camera = (x,z,distance,pitch) => {
      R.camera.adoptPose({targetX:x,targetY:0.3,targetZ:z,yaw:0,distance,pitch});
      R.camera.snapToGoal(1920,1080);
    };
    if (R.flyover?.active) R.flyover.cancel();
    if (document.getElementById('battle-guide-modal')?.offsetWidth) document.getElementById('bguide-battle-btn').click();
    L.toggleGlobalBuildingCutaway(false);
    Object.assign(window, {L,S,R,gl,units,frames,render,select,hover,eye,drift,camera,size});
    const models = ['blue','red'].map(team => {
      const apc = getUnitRig3D('apc',team), hq = getUnitRig3D('hq_bunker',team);
      return {team, triangles:apc.totalTriangles, axles:apc.nodes.filter(n=>n.animRole==='wheel_axle').length,
        barrel:apc.nodes.find(n=>n.name==='barrel')?.parent, hqTris:hq.totalTriangles,
        finite:[...apc.nodes,...hq.nodes].every(n=>n.vertices.every(Number.isFinite))};
    });
    return { gpu:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      models, units:Object.fromEntries(Object.entries(units).map(([k,u])=>[k,[u.uid,u.typeId,u.x,u.y]])) };
  });
  await page.mouse.move(950,540);
  await page.evaluate(async () => { select('ШТ-2'); await frames(105); });
  return info;
}

async function overview() {
  const names = new Map([...R.cache._map].map(([k,v])=>[v.buf,k]));
  const draw = gl.drawArrays, calls = {};
  gl.drawArrays = function (...args) {
    const k = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '';
    if (gl.getParameter(gl.CURRENT_PROGRAM) !== R.shaders.shadow?.prog &&
        (k.startsWith('bldg:') || (k.startsWith('terrain:') && k!=='terrain:solidGroundDepth'))) {
      const key = k.split(':')[0] === 'bldg' ? 'bldg' : k;
      calls[key] = (calls[key] || 0) + 1;
    }
    return draw.apply(this,args);
  };
  try { render(); } finally { gl.drawArrays = draw; }
  const backdropFilterUsed = [...document.querySelectorAll('#hud-6a,#hud-6a *')]
    .some(el=>el.offsetWidth && getComputedStyle(el).backdropFilter !== 'none');
  const samples = [];
  await frames(40);
  let last = await new Promise(requestAnimationFrame);
  for (let i=0;i<120;i++) {
    const now = await new Promise(requestAnimationFrame);
    samples.push(now-last);
    last=now;
  }
  samples.sort((a,b)=>a-b);
  return {staticDrawCount:Object.values(calls).reduce((a,b)=>a+b,0), calls, backdropFilterUsed,
    frames:samples.length, p95FrameMs:+samples[Math.ceil(samples.length*0.95)-1].toFixed(3)};
}

async function orbit(name) {
  const u = units[name];
  select(name);
  if (!L.enterSquadCam(u.uid,{allowRearSupport:true, silent:true, noDiveSfx:true})) throw Error('SquadCam '+name);
  await frames(55);
  if (R._squadCam?.phase !== 'active') throw Error('Inactive SquadCam '+name);
  const x=(u.x+0.5)*size, z=(u.y+0.5)*size;
  const buildings = R._buildings.filter(b=>b.key.startsWith('bldg:'));
  let maxFrameRadialJumpM=0, buildingClipFrames=0, fenceObstructedFrames=0, railCrossings=0, plaques=0;
  let minWallDistance=Infinity, maxRadialStepPerDeg=0, last, lastFine;
  const e = new Float32Array(3), t = new Float32Array(3);
  const radius = p => Math.hypot(p[0]-x,p[2]-z);
  // Check the submitted triangles on the southern sightline, even if a
  // whole outskirts sector was already culled by the camera.
  const railInView = p => {
    const rail=R._southRailSpan, buf=R.cache._map.get('terrain:outskirtsCuttableFull').buf;
    const crossX=p[0]+(x-p[0])*(p[2]-rail.railZ)/(p[2]-z);
    const near=rail.panels.filter(s=>s.left<=crossX+0.4 && s.right>=crossX-0.4);
    const base=rail.record.vboStartVert;
    const bind=gl.bindBuffer, draw=gl.drawArrays;
    let bound=false, obstructed=false;
    gl.bindBuffer=function(target,b) {
      if(target===gl.ARRAY_BUFFER) bound=b===buf;
      return bind.call(this,target,b);
    };
    gl.drawArrays=function(mode,start,count) {
      if(bound && near.some(s=>start<base+s.end && start+count>base+s.start) &&
          gl.getParameter(gl.CURRENT_PROGRAM)!==R.shaders.shadow?.prog) obstructed=true;
      return draw.call(this,mode,start,count);
    };
    try { render(); } finally { gl.bindBuffer=bind; gl.drawArrays=draw; }
    return obstructed;
  };
  for (let deg=0;deg<=360;deg++) {
    R._computeSquadCamTargetPose(S,u,deg*Math.PI/180,L.uiState,e,t);
    const r = radius(e);
    if (deg) maxRadialStepPerDeg=Math.max(maxRadialStepPerDeg,Math.abs(r-lastFine));
    lastFine=r;
  }
  const radii=[];
  for (let deg=0;deg<=360;deg+=3) {
    if (!deg) R.setSquadCamContinuousYaw(0);
    else R.adjustSquadCamOrbit(Math.PI/60);
    await frames(1);
    const p = eye(), r = radius(p);
    radii.push(r);
    if (deg) maxFrameRadialJumpM=Math.max(maxFrameRadialJumpM,Math.abs(r-last));
    last=r;
    const d = Math.min(...buildings.map(b=>R._pointDistToBuildingXZ(b,p[0],p[2])));
    minWallDistance=Math.min(minWallDistance,d);
    if (d<0.0001 || R._isPointInAnyBuildingAABB(S,...p,0)) buildingClipFrames++;
    if (p[2]>S.height*size+0.39 && p[2]>R._squadCam.curLookZ) {
      railCrossings++;
      if (railInView(p)) fenceObstructedFrames++;
    }
    if (document.querySelector('#hud6a-sqcam-badge')?.offsetWidth) plaques++;
  }
  const start=eye();
  let hoverEyeDrift=0;
  for(let i=0;i<12;i++) {
    hover((u.x+i)%S.width,10+i%4);
    await frames(1);
    hoverEyeDrift=Math.max(hoverEyeDrift,drift(start));
  }
  return {name, steps:radii.length-1, minRadius:Math.min(...radii), maxRadius:Math.max(...radii),
    maxFrameRadialJumpM,maxRadialStepPerDeg,minWallDistance,buildingClipFrames,railCrossings,
    fenceObstructedFrames,plaques,hoverEyeDrift};
}

async function tiles() {
  select('ШТ-2');
  L.toggleGlobalBuildingCutaway(true);
  await frames(38);
  camera(21,22.8,14,0.97);
  // Exercise an entrance even when the current three-step move list ends
  // outside the door. Only the visual fixture gets the extra plate.
  const moves=S.highlights.move;
  S.highlights.move=[...moves,{x:11,y:9,cost:1}];
  R._flatLinesForceRefresh=true;
  await frames(8);
  const start = eye(), ys = new Set(), staticWrites = [];
  let maxQuadCornerDeltaY=0, verticalStepSkirtVerts=0, floatingEntranceTilesCount=0, plates=0, framesChecked=0;
  let drapedQuads=0, maxDrapeError=0, streetPlates=0;
  const surfaceY=(x,z)=>Math.max(R._sampleGroundY(x,z)>.077 ? .134 : -Infinity, R.sampleStreetSurfaceY(x,z));
  const buffers = new Map([...R.cache._map].map(([k,v])=>[v.buf,k]));
  const data=gl.bufferData, sub=gl.bufferSubData;
  const inspectWrite = (target, usage) => {
    if (target!==gl.ARRAY_BUFFER) return;
    const name=buffers.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING));
    if (usage===gl.STATIC_DRAW || (name && /^(terrain:|bldg:|prop:)/.test(name) && name!=='terrain:grid')) {
      staticWrites.push(name||'new buffer');
    }
  };
  gl.bufferData=function(...args){inspectWrite(args[0],args[2]);return data.apply(this,args);};
  gl.bufferSubData=function(...args){inspectWrite(args[0]);return sub.apply(this,args);};
  let hoverEyeDrift=0;
  try {
    for (const [gx,gy] of [[9,12],[10,13],[10,11],[11,9],[9,9],[9,12]]) {
      hover(gx,gy);
      await frames(2);
      hoverEyeDrift=Math.max(hoverEyeDrift,drift(start));
      for(const [key,a] of [['terrain:grid',R._lastTerrainGridVertsSnapshot],['ov:ground',R._lastGroundOverlayVertsSnapshot]]) {
        if (!a?.length || a.length%66 || R.cache._map.get(key)?.count!==a.length/11) throw Error('Unexpected quad count '+key);
        for(let i=0;i<a.length;i+=66) {
          const y=a[i+1];
          let delta=0;
          for(let j=i;j<i+66;j+=11) delta=Math.max(delta,Math.abs(a[j+1]-y));
          const dx=Math.abs(a[i+22]-a[i]), dz=Math.abs(a[i+24]-a[i+2]);
          // A sloped 5x5 patch still has area in XZ. A vertical skirt does not.
          if(delta>1e-5 && (dx<1e-5 || dz<1e-5)) verticalStepSkirtVerts+=6;
          if(key==='terrain:grid' && dx<=size/5 && dz<=size/5) {
            drapedQuads++;
            for(let j=i;j<i+66;j+=11) {
              const x=a[j], z=a[j+2];
              maxDrapeError=Math.max(maxDrapeError,Math.abs(a[j+1]-surfaceY(x,z)-.018));
            }
          } else maxQuadCornerDeltaY=Math.max(maxQuadCornerDeltaY,delta);
          if(key==='terrain:grid') {
            plates++;
            if (dx>size/5 || dz>size/5) ys.add(+y.toFixed(4));
            const x=Math.floor((a[i]+a[i+22])/2/size), z=Math.floor((a[i+2]+a[i+24])/2/size);
            const entry=R.getBuildingCutRec(x,z);
            if(entry?.floorBounds && Math.abs(y-0.466)>1e-5) floatingEntranceTilesCount++;
            if(!entry && dx>size/5 && dz>size/5) {
              const surface=surfaceY((a[i]+a[i+22])/2,(a[i+2]+a[i+24])/2);
              if(surface<.077) streetPlates++;
              maxDrapeError=Math.max(maxDrapeError,Math.abs(y-surface-.018));
            }
          }
        }
      }
      if(R._lastActiveUnitWhiteFrame.active && R._lastCircularHoverReticle3DActive) framesChecked++;
    }
  } finally { gl.bufferData=data;gl.bufferSubData=sub;S.highlights.move=moves;R._flatLinesForceRefresh=true; }
  return {maxQuadCornerDeltaY,verticalStepSkirtVerts,floatingEntranceTilesCount,plates,framesChecked,
    heights:[...ys],streetPlates,drapedQuads,maxDrapeError,hoverEyeDrift,hoverStaticWrites:staticWrites.length,staticWrites:[...new Set(staticWrites)]};
}

async function aim(page, name) {
  await page.mouse.move(955,540);
  await page.evaluate(async name=>{
    const mortar=name==='МН-1', grenade=name==='ШТ-2';
    // Original deployment has no valid targets within these weapons' ranges.
    // Move one enemy infantryman on the test board, retaining real combat validation.
    const enemy=S.units.find(u=>u.team==='enemy' && u.typeId==='inf' && u.alive && u.embarkedInId==null);
    enemy.x=grenade?11:mortar?3:15;
    enemy.y=grenade||mortar?10:11;
    S.fog.player[enemy.y][enemy.x]=0;
    // A stale spotted flag alone no longer grants visibility. Use the real
    // turn-local satellite scan when the sentry is concealed.
    const {visibleToPlayer}=await import('./src/view/visibility.js');
    if (!visibleToPlayer(S,enemy)) L.triggerSectorSatellitePulse();
    if (!visibleToPlayer(S,enemy)) throw Error('Test sentry still hidden by FoW');
    window.aimSentry=enemy;
    select(name);
    await frames(36);
    camera(grenade?21:mortar?9:31,22.8,14.8,0.90);
    await frames(5);
  },name);
  const button=page.locator(name==='ШТ-2'?'#hud6a-w-grenade':'#hud6a-w-mg');
  await button.hover();
  const tip=await button.evaluate(b=>getComputedStyle(b,'::before').content);
  await button.click();
  await page.mouse.move(965,546);
  const pill=await button.evaluate(b=>({tip:getComputedStyle(b,'::before').content,slot:L.uiState.hoveredWeaponSlot,
    backdrop:getComputedStyle(b,'::before').backdropFilter}));
  const facts=await page.evaluate(async name=>{
    await frames(24);
    const enemy=window.aimSentry;
    hover(enemy.x,enemy.y);
    await frames(3);
    const ground=R._lastGroundOverlayVertsSnapshot, range=R._lastFpvRangeZoneTelemetry;
    let filledCells=0, redTargetQuads=0;
    for(let i=0;i<ground.length;i+=66) {
      let minX=Infinity,maxX=-Infinity,minZ=Infinity,maxZ=-Infinity;
      for(let j=i;j<i+66;j+=11){
        minX=Math.min(minX,ground[j]);maxX=Math.max(maxX,ground[j]);
        minZ=Math.min(minZ,ground[j+2]);maxZ=Math.max(maxZ,ground[j+2]);
      }
      if(maxX-minX>size*0.75 && maxZ-minZ>size*0.75 && ground[i+6]>ground[i+8]+0.2) filledCells++;
      if(Math.floor((minX+maxX)/(2*size))===enemy.x && Math.floor((minZ+maxZ)/(2*size))===enemy.y &&
         ground[i+6]>0.88 && ground[i+7]<0.35 && ground[i+8]<0.35) redTargetQuads++;
    }
    return {name,range,filledCells,redTargetQuads,brackets:R._lastSpottedEnemyBracketsCount,
      splash:R._lastOverlayCounts.indirectSplashTilesCount,
      arcWidth:name==='ШТ-2'?R._wpnPreviewTelemetry.grenadeArcWidth:R._lastOverlayCounts.mortarArcWidth,
      fireVerts:R.cache._map.get('ov:fireLines')?.count || 0,
      card:L.renderer._lastHoverFireCard?.text,mode:S.activeActionMode,hover:S.hoverTile,
      target:[enemy.x,enemy.y], selected:S.selectedUnitId};
  },name);
  return {...facts,tip,pill};
}

async function turret() {
  const u=units['БТР-1'];
  select('БТР-1');
  await frames(34);
  const pose=()=>R._unitWorldOrientation.get(u.uid);
  const a=pose().muzzleYaw;
  R.slewTurretToward(u.uid,a+1.0,260);
  const yaw=[];
  for(let i=0;i<38;i++) {await frames(1);yaw.push(pose().muzzleYaw);}
  const b=pose().muzzleYaw, cache=R._unitWorldMatsCache.get(u.uid);
  const muzzle=cache?.nodeMap.get('barrel');
  return {turn:Math.abs(Math.atan2(Math.sin(b-a),Math.cos(b-a))), samples:new Set(yaw).size,
    cached:!!muzzle && muzzle.every(Number.isFinite), fusedVboStats:R.getFusedUnitVboStats()};
}

export async function verifyAstra(browser) {
  const { byteIdentical } = await verifyDeterminism(browser);
  assert.equal(byteIdentical,true);
  mkdirSync(refs,{recursive:true});
  const server=createServer(serve);
  await new Promise(ok=>server.listen(0,'127.0.0.1',ok));
  const errors=[];
  const report={byteIdentical,errors,orbits:[]};
  const context=await browser.newContext({viewport,deviceScaleFactor:1,locale:'ru-RU'});
  try {
    const page=await context.newPage();
    const shot=async name=>page.screenshot({path:join(refs,'astra1_'+name+'_d3d11.png')});
    page.on('pageerror',e=>{if(errors.length<5){errors.push(String(e));console.error(e.stack);}});
    page.on('console',m=>{if(/INVALID_(OPERATION|VALUE)|GL_INVALID|CONTEXT_LOST/.test(m.text())&&errors.length<5) errors.push(m.text());});
    report.setup=await setup(page,server.address().port);
    console.log('Scene', report.setup);
    report.overview=await page.evaluate(overview);
    console.log('Overview',report.overview);
    for(const name of ['ШТ-2','БПЛА-2','БТР-1']) {
      const result=await page.evaluate(orbit,name);
      report.orbits.push(result);
      console.log('Orbit',result);
    }
    await page.mouse.move(14,14);
    await page.evaluate(async()=>{
      R.setSquadCamContinuousYaw(1.65);
      await frames(36);
    });
    await shot('btr82a_and_clean_squadcam');
    report.turret=await page.evaluate(turret);
    console.log('Turret',report.turret);
    await page.mouse.move(960,540);
    report.tiles=await page.evaluate(tiles);
    console.log('Grid',report.tiles);
    await shot('flat_curb_and_entrance_tiles');
    report.uav=await aim(page,'БПЛА-2');
    console.log('FPV',report.uav);
    report.mortar=await aim(page,'МН-1');
    console.log('Mortar',report.mortar);
    await shot('clean_mortar_arc_and_enemy_brackets');
    report.grenade=await aim(page,'ШТ-2');
    console.log('F-1',report.grenade);
    report.enCard=await page.evaluate(()=>{
      const previous=S.lang;
      try {
        S.lang='en';
        render();
        return L.renderer._lastHoverFireCard?.text;
      } finally { S.lang=previous; }
    });
    report.glError=await page.evaluate(()=>gl.getError());
    assert.deepEqual(errors,[]);
    assert.equal(report.glError,0);
    assert.match(report.setup.gpu,/ANGLE.*GTX 1080 Ti.*Direct3D11/i);
    for(const m of report.setup.models) assert.ok(m.finite && m.axles===4 && m.barrel==='turret');
    assert.equal(report.setup.models[0].hqTris,report.setup.models[1].hqTris);
    for(const o of report.orbits) {
      assert.equal(o.steps,120);
      assert.ok(o.maxFrameRadialJumpM<=0.24 && o.maxRadialStepPerDeg<=0.08);
      assert.equal(o.buildingClipFrames,0);
      assert.ok(o.minWallDistance>=0.379);
      assert.equal(o.fenceObstructedFrames,0);
      assert.equal(o.plaques,0);
      assert.equal(o.hoverEyeDrift,0);
    }
    assert.ok(report.orbits[0].maxRadius-report.orbits[0].minRadius>0.1);
    assert.ok(report.orbits[1].railCrossings>0);
    assert.ok(report.turret.cached && report.turret.samples>2 && report.turret.turn>0.9);
    assert.equal(report.turret.fusedVboStats.leaked,0);
    const g=report.tiles;
    // Street height varies with the surface map. Kerbs and floors stay level.
    assert.ok(g.plates>0 && g.framesChecked>0 && g.streetPlates>0 && [0.152,0.466].every(y=>g.heights.includes(y)), JSON.stringify(g));
    assert.ok(g.drapedQuads>0 && g.maxDrapeError<1e-4);
    assert.ok(g.maxQuadCornerDeltaY<1e-4);
    for (const k of ['verticalStepSkirtVerts','floatingEntranceTilesCount','hoverStaticWrites','hoverEyeDrift']) assert.equal(g[k],0,k);
    for(const a of [report.mortar,report.uav,report.grenade]) {
      assert.ok(a.range.active && a.range.perimeterEdges>0 && a.range.targetBracketsCount>0 && a.brackets>0);
      assert.equal(a.filledCells,0);
      assert.equal(a.redTargetQuads,8,a.name);
      assert.ok(a.tip && a.tip!=='none' && a.tip!=='normal');
      assert.equal(a.pill.slot,null);
      assert.ok(['none','normal'].includes(a.pill.tip));
      assert.equal(a.pill.backdrop,'none');
    }
    for(const a of [report.mortar,report.grenade]) assert.ok(a.splash>0 && a.arcWidth>0 && a.arcWidth<=0.018);
    assert.ok(report.mortar.fireVerts>0);
    for (const a of [report.mortar,report.grenade]) {
      assert.match(a.card,/\[ УРОН ~\d+ • ШАНС \d+% • ПОДАВЛЕНИЕ \]/);
    }
    assert.match(report.uav.card,/\[ УРОН ~\d+ • ШАНС \d+% \]/);
    assert.match(report.enCard,/\[ DMG ~\d+ • HIT \d+% • SUPPRESSION \]/);
    assert.equal(report.overview.staticDrawCount,64);
    assert.equal(report.overview.backdropFilterUsed,false);
    assert.ok(report.overview.p95FrameMs<=16.8);
    return report;
  } finally {
    writeFileSync(join(root,'.research/astra1_metrics.json'),JSON.stringify(report,null,2));
    await context.close();
    server.close();
  }
}

export async function main() {
  const browser=await chromium.launch({headless:true,args:[
    '--use-gl=angle','--use-angle=d3d11','--enable-webgl','--ignore-gpu-blocklist','--disable-accelerated-2d-canvas'
  ]});
  try {
    await verifyAstra(browser);
    console.log('ASTRA 1 PASS');
  } finally {
    await browser.close();
  }
}

if (process.argv[1] && resolve(process.argv[1])===import.meta.filename) await main();

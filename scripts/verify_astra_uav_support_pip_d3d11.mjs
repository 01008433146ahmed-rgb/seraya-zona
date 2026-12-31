import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const DIST_DIR = path.resolve(ROOT, 'dist');
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

if (!fs.existsSync(path.join(DIST_DIR, 'index.html'))) {
  throw new Error('dist/index.html not found — run `node scripts/build_vkplay.mjs` before this gate');
}

const MIME = {
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.wav': 'audio/wav'
};

const server = http.createServer((req, res) => {
  const urlPath = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const rel = urlPath === '/' ? '/index.html' : urlPath;
  const file = path.resolve(DIST_DIR, '.' + rel);
  if (!file.startsWith(DIST_DIR + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});
const report = { pass: false, seed: 58, viewport: [1920,1080] };
const output = path.join(REFS_DIR, 'astra_uav_support_pip_audit_d3d11.json');
let browser;
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;
  browser = await chromium.launch({
    headless: true,
    args: ['--use-angle=d3d11', '--enable-webgl']
  });
  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const errors = [];

  page.on('pageerror', (e) => {
    console.error('[PAGEERROR]', String(e));
    errors.push(String(e));
  });
  page.on('console', (m) => {
    const txt = m.text();
    if (txt.includes('INVALID') || txt.includes('exception recovered') || m.type() === 'error') {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      errors.push(txt.slice(0, 500));
    }
  });
  const take = async name => {
    const png = await page.screenshot({ path: path.join(REFS_DIR, name + '_d3d11.png') });
    assert.deepEqual([png.readUInt32BE(16),png.readUInt32BE(20)],report.viewport);
  };
  const log = (name, data) => {
    report[name] = data;
    console.log(name, JSON.stringify(data).slice(0,210));
  };
  await page.goto('http://127.0.0.1:' + port + '/?skipIntro=1&scenario=bakhmut&seed=58&autoTurns=0&maxTurns=20');
  await page.waitForFunction(() => window.__gzLoop?.renderer?.renderer3d?.available);
  log('setup', await page.evaluate(async () => {
    const ver = new URL(document.querySelector('script[type=module]').src).search;
    const get = f => import('/src/' + f + '.js' + ver);
    const L = window.__gzLoop, S = L.state, R = L.renderer.renderer3d, U = L.uiState, gl = R.gl;
    Object.assign(window,{L,S,R,U,gl,C:await get('core/combat'),M:await get('core/map'),
      V:await get('view/visibility'),H:await get('ui/hommLoopHud'),T:await get('view/engine3d/math3d')});
    window.at = id => S.units.find(u=>u.uid===id);
    window.place = (id,x,y) => Object.assign(at(id),{x,y});
    window.draw = () => L.renderer.render(S,U);
    window.refresh = () => {
      L._recomputeHighlights();
      L.ui.invalidateHud6aCache();
      L.ui.updateHud(S,U);
      draw();
    };
    window.select = id => {
      L.selectUnitById(id,{silent:true,noCamera:true});
      refresh();
    };
    window.full = () => L.renderer.alignCamera3DToFullOverview(S,true);
    window.meta = id => R._lastRenderedUnitMeta.get(id);
    window.eye = () => Array.from(R.camera.eyePos);
    window.card = id => document.querySelector('.hud6a-sq-tile[data-uid="'+id+'"]')?.innerText;
    window.ids = () => S.units.filter(u=>u.team==='enemy' && u.alive && V.visibleToPlayer(S,u)).map(u=>u.uid);
    window.pip = () => Boolean(L._demo3dCtrl?.isActive?.());
    window.glState = () => ({
      viewport: [...gl.getParameter(gl.VIEWPORT)], scissor: [...gl.getParameter(gl.SCISSOR_BOX)],
      scissorTest: gl.isEnabled(gl.SCISSOR_TEST), depth:gl.getParameter(gl.DEPTH_WRITEMASK),
      blend: [gl.BLEND_SRC_RGB,gl.BLEND_DST_RGB,gl.BLEND_SRC_ALPHA,gl.BLEND_DST_ALPHA].map(k=>gl.getParameter(k)),
      mainFbo: gl.getParameter(gl.FRAMEBUFFER_BINDING) === null, error: gl.getError()
    });
    window.hover = (x,y) => {
      R._activeMapPointerHover = true;
      S.hoverTile = {x,y};
      draw();
    };
      window.__measureFrames = (n) => new Promise((resolve) => {
        const d = [];
        let prior;
        function tick(t) {
          if (prior != null) d.push(t - prior);
          prior = t;
          if (d.length < n) return requestAnimationFrame(tick);
          d.sort((a, b) => a - b);
          resolve({
            n,
            medianMs: +d[n >> 1].toFixed(3),
            p95FrameMs: +d[Math.ceil(n * 0.95) - 1].toFixed(3),
            maxMs: +d[d.length - 1].toFixed(3)
          });
        }
        requestAnimationFrame(tick);
      });
      window.__maxToastsPerCellNow = () => {
        const counts = new Map();
        let maxC = 0;
        const arr = L.renderer?.floatingTexts || [];
        for (let i = 0; i < arr.length; i++) {
          const ft = arr[i];
          if (!ft || (ft.delay || 0) > 0 || (ft.elapsed || 0) >= (ft.duration || 1400)) continue;
          const k = `${Math.round(ft.gx ?? ft.x)},${Math.round(ft.gy ?? ft.y)}`;
          const c = (counts.get(k) || 0) + 1;
          counts.set(k, c);
          if (c > maxC) maxC = c;
        }
        return maxC;
      };
      window.__staticDrawCount = () => {
        L.renderer.render(L.state, L.uiState || {});
        const names = new Map();
        for (const [k, v] of R.cache._map) names.set(v.buf, k);
        const shadowProg = R.shaders?.shadow?.prog;
        const drawFn = gl.drawArrays;
        let count = 0;
        window.__pass = {};
        gl.drawArrays = function (...args) {
          if (!shadowProg || gl.getParameter(gl.CURRENT_PROGRAM) !== shadowProg) {
            const name = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '';
            if (name.startsWith('bldg:') || name.startsWith('bldg_cut:') ||
                (name.startsWith('terrain:') && name !== 'terrain:solidGroundDepth')) {
              count++;
              const k = (name.startsWith('bldg:') || name.startsWith('bldg_cut:')) ? 'bldg' : name;
              __pass[k] = (__pass[k] || 0) + 1;
            }
          }
          return drawFn.apply(this, args);
        };
        try {
          L.renderer.render(L.state, L.uiState || {});
        } finally {
          gl.drawArrays = drawFn;
        }
        return count;
      };
    window.moveCamera = () => R.camera.alignToFront(S,true,1920,1080);
    window.project = (x,y,z) => {
      const m=R.camera.vpMat, p=i=>x*m[i]+y*m[i+4]+z*m[i+8]+m[i+12];
      return [960*(1+p(0)/p(3)),540*(1-p(1)/p(3))];
    };
    window.frame = () => {
      draw();
      const a=new Uint8Array(1920*1080*4);
      gl.readPixels(0,0,1920,1080,gl.RGBA,gl.UNSIGNED_BYTE,a);
      return a;
    };
    window.pixel = (a,x,y) => {
      const i=4*((1079-Math.round(y))*1920+Math.round(x));
      return [a[i],a[i+1],a[i+2]];
    };
    window.near = (a,x,y,rad,test) => {
      for(let dy=-rad;dy<=rad;dy++) for(let dx=-rad;dx<=rad;dx++) {
        if(test(...pixel(a,x+dx,y+dy))) return true;
      }
      return false;
    };
    window.minimap = () => {
      const cv=document.querySelector('#hud6a-minimap-cv');
      const {offX,offY,cellSize,cssW,cssH}=L.ui._mmProj;
      const dots=[];
      for (const u of S.units.filter(u=>u.alive && u.team==='enemy')) {
        const x=(offX+(u.x+0.5)*cellSize)*cv.width/cssW, y=(offY+(u.y+0.5)*cellSize)*cv.height/cssH;
        const data=cv.getContext('2d').getImageData(Math.floor(x)-1,Math.floor(y)-1,3,3).data;
        for(let i=0;i<data.length;i+=4) if(data[i]>150 && data[i]-data[i+1]>65 && data[i]-data[i+2]>65) {
          dots.push(u.uid); break;
        }
      }
      return {...L.ui._lastMinimapStats,dots};
    };
    window.optic = () => {
      const cv=document.querySelector('#demo3d-pip-canvas');
      const optic=document.querySelector('#demo3d-pip-optic');
      return {active:pip(),width:cv.offsetWidth,optics:optic.offsetWidth,state:glState()};
    };
    window.scene = () => {
      const px=frame();
      let alleyBlueCyanPixels=0,alleySamples=0,cold=0,warm=0,first=null;
      // Sample 3D-projected alley asphalt strips outside the central translucent EW dome overlay
      for (const [wx0, wx1] of [[4.35, 5.65], [28.35, 29.65]]) {
        for (let wz = 8.6; wz <= 19.4; wz += 0.25) {
          for (let wx = wx0; wx <= wx1; wx += 0.20) {
            const [sx, sy] = project(wx, 0.045, wz);
            if (sx < 360 || sx > 1880 || sy < 80 || sy > 960) continue;
            const [r, g, b] = pixel(px, sx, sy);
            alleySamples++;
            if (b >= 34 && b - r >= 14 && g - r >= 5 && b - g >= 3) {
              alleyBlueCyanPixels++;
              first ||= [Math.round(sx), Math.round(sy), r, g, b];
            }
          }
        }
      }
      for(const [x0,y0,x1,y1] of [[1270,10,1590,220],[450,20,610,165],[500,430,850,640]]) {
        for(let y=y0;y<y1;y++)for(let x=x0;x<x1;x++) {
          const [r,g,b]=pixel(px,x,y);
          if(Math.max(r,g,b)<165 || Math.max(r,g,b)-Math.min(r,g,b)<75) continue;
          if(r>=g && g>=b) warm++; else cold++;
        }
      }
      return {alleyBlueCyanPixels,alleySamples,fire:{warm,cold},first};
    };
    window.preview = (x,y) => {
      hover(x,y);
      const px=frame(), buf=R.cache._map.get('ov:ground');
      const a=new Float32Array(buf.count*11);
      gl.bindBuffer(gl.ARRAY_BUFFER,buf.buf);
      gl.getBufferSubData(gl.ARRAY_BUFFER,0,a);
      let checked=0,clipped=0,pixelSamples=0,pixelHits=0,longestGap=0,gap=0;
      let minLift=Infinity,maxLift=-Infinity;
      for(let i=0;i<a.length;i+=11) {
        if (a[i+6]<0.90 || a[i+7]>0.66 || a[i+8]>0.23) continue;
        const lift=a[i+1]-R.evalBakhmutCraterOverlayTopY(a[i],a[i+2]);
        minLift=Math.min(minLift,lift);
        maxLift=Math.max(maxLift,lift);
        if (!Number.isFinite(lift) || Math.abs(lift-0.022)>0.00001) clipped++;
        checked++;
      }
      // Follow the four central edges in screen space, including the rim.
      for(const [x0,z0,dx,dz] of [[2*x,2*y,2,0],[2*x,2*y+2,2,0],[2*x,2*y,0,2],[2*x+2,2*y,0,2]]) {
        gap=0;
        for(let j=0;j<48;j++){
          const wx=x0+dx*j/48,wz=z0+dz*j/48;
          const [sx,sy]=project(wx,R.evalBakhmutCraterOverlayTopY(wx,wz)+0.022,wz);
          const hit=near(px,sx,sy,2,(r,g,b)=>r>125 && r-g>20 && r-b>70);
          pixelSamples++; if(hit)pixelHits++;
          gap=hit?0:gap+1;
          longestGap=Math.max(gap,longestGap);
        }
      }
      return {x,y,checked,clipped,minLift,maxLift,pixelSamples,pixelHits,longestGap,segments:R._splashAaRibbonSegmentsCount};
    };
    window.startAudit = (kind,targets) => {
      window.audit={kind,frames:0,pipFrames:0,linked:0,inside:0,flight:0,smoke:0,missingDome:0,
        ghostEnemyEwDomeCount:0,closedRoofInteriorHitsCount:0,uiCoreHpMismatchCount:0,contact:null,
        maxToasts:0,maxStall:0,observed:[],minFiberGap:Infinity,roofSamples:0};
      window.monitor = () => {
        const a=audit, fl=R._activeFpvFlights[0];
        a.frames++; if (pip()) a.pipFrames++;
        a.maxToasts=Math.max(a.maxToasts,__maxToastsPerCellNow());
        const held=U.visualHpOverrides?.has(targets[0]);
        if (fl) {
          a.flight++;
          if (fl.isFiber) {
            a.smoke=Math.max(a.smoke,R._lastSmoke3dTriangles);
            // Prompt 5/5: EW dome is contextual (shown only when EW or radio UAV-1 is selected; hidden for EW-immune fiber UAV-2!)
            if(R._ewDomeCount || !meta(25)?.nodes || R._lastRenderedWrecks.size) a.missingDome++;
            const t=R._flightThreads[0], spec=R._fx3d.find(f=>f.kind==='fpv_dive')?.fpvStrikeSpec;
            if(t && spec) {
              a.linked++;
              const p=t.points;
              let inside=false;
              for(let i=3;i<t.n*3;i+=3) {
                const x=p[i],y=p[i+1],z=p[i+2];
                if(Math.hypot(x-21,z-15)<8 && y<5) inside=true;
                const h=R._fiberHeight(spec,x,z);
                if(h>=3.5)a.roofSamples++;
                a.minFiberGap=Math.min(a.minFiberGap,y-h);
              }
              if(inside && pip()) a.inside++;
            }
          }
        }
        if (kind===14 && !held && (R._ewDomeCount || R.cache._map.has('ov:enemyEwDome'))) a.ghostEnemyEwDomeCount++;
        if (a.contact===null && !held) {
          a.contact={frame:R._frameCounter,dome:R._ewDomeCount,card:card(13),wrecks:[...R._lastRenderedWrecks],
            visual:R._lastFpvStrikeTelemetry?.impactFrame,meta:targets.map(meta).map(m=>m?{...m}:null)};
        }
        if (typeof kind==='string') {
          for(const id of targets) {
            const u=at(id),h=U.visualHpOverrides?.get(id)?.hp ?? u.hp;
            const count=meta(id)?.visibleSoldiers||0;
            if(held && R.getBuildingCutawayFactor(u.x,u.y)<0.98) a.closedRoofInteriorHitsCount++;
            if(held || (a.contact && R._frameCounter<=a.contact.frame+5)) {
              const expected=h>0?R.getVisibleSquadSoldierCount(h,u.maxHp):0;
              if(expected!==count) {
                if (a.observed.length<4) a.observed.push({id,held,h,count,expected,frame:R._frameCounter});
                a.uiCoreHpMismatchCount++;
              }
            }
          }
        }
      };
    };
    const render=R.render;
    R.render=function(...args){
      const result=render.apply(this,args);
      window.monitor?.();
      return result;
    };
    window.finishAudit = () => {
      window.monitor=null;
      return {...audit,gl:glState(),fused:R.getFusedUnitVboStats(),eye:eye(),selected:S.selectedUnitId};
    };
    full();
    refresh();
    const gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
    const keys=['cleanStreets','bldgPlinths','instancedRubble','outskirts76m','outskirtsCuttableFull',
      'outskirtsCuttablePlinth','solidObstacles','streetPoles','po2Fence'].map(k=>'terrain:'+k);
    const totalStaticVerts=[...keys,'prop:streetWires','prop:streetProps256a'].reduce(
      (n,key)=>n+(R.cache._map.get(key)?.count||0),0)+R._buildings.reduce(
      (n,b)=>n+(b.isOutskirts?0:b.fullBuf.count),0);
    const staticFull=__staticDrawCount();
    moveCamera();
    const staticFront=__staticDrawCount();
    full();
    return {gpu,ver,world:T.TILE_WORLD_SIZE,unitCount:S.units.length,staticFull,staticFront,totalStaticVerts,
      initial:scene(),state:glState(),rig:R.getUavCrewVisualDiagnostics(S)};
  }));
  assert.match(report.setup.gpu,/D3D11|Direct3D11/i);
  const until = fn => page.waitForFunction(fn,null,{timeout:15000});
  // The isolated PiP uses preserveDrawingBuffer=false. Read the composited
  // browser image, not a cleared WebGL drawing buffer between two RAFs.
  const checkOptic = async (name) => {
    const clip=await page.locator('#demo3d-pip-canvas').boundingBox();
    assert.ok(clip?.width>200 && clip.height>120,name);
    const png=await page.screenshot({clip});
    log(name+'Pixels',await page.evaluate(async base64=>{
      const blob = new Blob([Uint8Array.from(atob(base64),c=>c.charCodeAt(0))],{type:'image/png'});
      const bm=await createImageBitmap(blob);
      const cv=document.createElement('canvas');
      cv.width=bm.width; cv.height=bm.height;
      const ctx=cv.getContext('2d');
      ctx.drawImage(bm,0,0); bm.close();
      const a=ctx.getImageData(0,0,cv.width,cv.height).data;
      let lit=0,snow=0,edge=0;
      for (let i=0;i<a.length;i+=4) {
        if (a[i]+a[i+1]+a[i+2]>28) lit++;
        if (Math.min(a[i],a[i+1],a[i+2])>215) snow++;
        if (Math.abs(a[i]-a[i+4])>90) edge++;
      }
      return {n:a.length/4,lit,snow,edge};
    },png.toString('base64')));
  };
  await page.waitForTimeout(500);
  // Bring both crews to adjacent free cells for a shared street-level view.
  await page.evaluate(()=>{place(14,3,13);M.updateFog(S);refresh();});
  for (const uid of [13,14]) {
    assert.ok(await page.evaluate(id=>{
      select(id);
      return L.enterSquadCam(id);
    },uid));
    await until(()=>R._squadCam?.phase==='active');
    await page.evaluate(()=>{
      R._squadCam.zoomOffset=-0.5;
      R.stepSquadCamCardinal(1);
      R.stepSquadCamCardinal(1);
    });
    await page.waitForTimeout(1250);
    log('crew'+uid,await page.evaluate(id=>{
      const m=meta(id), cam=eye(), [x,y]=project(m.wx,m.wy+0.45,m.wz), px=frame();
      let dark=0,skySamples=0;
      for(let v=60;v<240;v+=2)for(let u=320;u<1600;u+=2){
        const rgb=pixel(px,u,v);
        if(rgb[0]+rgb[1]+rgb[2]<12)dark++;
        skySamples++;
      }
      const z0=cam[2], dz=m.wz-z0, dx=m.wx-cam[0];
      let minHq=Infinity;
      for(let i=0;i<=40;i++) minHq=Math.min(minHq,Math.hypot(cam[0]+dx*i/40-17,z0+dz*i/40-27));
      return {cam,phase:R._squadCam.phase,meta:m,other:meta(id===13?14:13),x,y,minHq,blackRatio:dark/skySamples};
    },uid));
    if(uid===14) await take('uavsup4_uav_operator_crew_closeup_and_south_horizon');
    await page.evaluate(()=>L.exitSquadCam(true,{manual:true}));
  }
  log('fixture',await page.evaluate(()=>{
    full();
    // Two building types on opposite sides of the first impact; damaged armor in the middle.
    for (const [id,x,y] of [[13,9,10],[14,8,11],[25,10,7],[16,1,5],[17,4,6],[18,15,8],[19,5,7],[21,7,8],[23,16,8]]) place(id,x,y);
    Object.assign(S.ewZones.find(z=>z.unitUid===25),{x:10,y:7});
    at(19).hp=10;
    for(const v of Object.values(S.hqSupport.player)) v.cooldownLeft=0;
    M.updateFog(S);
    select(13);
    return {ids:ids(),ew:R._activeEwFields,card:card(13),dock:document.querySelector('#hud6a-w-mg-lbl')?.textContent,
      jam:C.isUnitJammedByEnemyEw(S,at(13)),selected:S.selectedUnitId,mode:S.activeActionMode,mini:minimap()};
  }));
  log('jam',await page.evaluate(()=>{
    L._handleMapClick(10,7,930,480);
    L.setHoveredWeaponSlot('mg');
    draw();
    const range=R._lastFpvRangeZoneTelemetry.active;
    L.setHoveredWeaponSlot(null);
    return {ammo:at(13).ammo,feedback:document.getElementById('click-feedback-toast')?.innerText,
      moves:S.highlights.move.length,attacks:S.highlights.attack.length,range,grid:U.attackRangeGrid?.tiles?.length||0};
  }));
  await page.locator('#hud6a-btn-satellite').click({timeout:3000});
  await until(()=>pip());
  await page.waitForTimeout(480);
  log('sat',await page.evaluate(()=>({ids:ids(),mini:minimap(),pip:optic(),label:document.querySelector('#hud6a-btn-satellite')?.innerText,
    meta:[16,17,18].map(meta),scene:scene()})));
  await take('uavsup3_satellite_recon_reveal_and_minimap_sync');
  await checkOptic('sat');
  await until(()=>!pip());
  log('cooldown',await page.evaluate(()=>{
    document.querySelector('#hud6a-btn-satellite').click();
    return {text:document.querySelector('#click-feedback-toast')?.innerText, gl:glState(),sat:S.hqSupport.player.hq_satellite};
  }));
  for(const [id,x,y] of [[14,10,7],[13,7,8]]) {
    if(id===13) {
      await page.evaluate(()=>{select(13);L.enterSquadCam(13);});
      await until(()=>R._squadCam?.phase==='active');
    }
    log('order'+id,await page.evaluate(([id,x,y])=>{
      if(id===14){full();select(id);}
      const u=at(id);
      const info={selected:S.selectedUnitId,mode:S.activeActionMode,targets:S.highlights.attack,ammo:u.ammo,
        ew:R._activeEwFields,yaw:R.getUnitOrientation(25)?.hullYaw};
      startAudit(id,[id===14?25:21]);
      L._handleMapClick(x,y,960,540);
      if(id===14) S.smokeTiles.push({x:9,y:9,turnsLeft:2,expiresTurn:S.turn+2,team:'player'});
      return {...info,after:u.ammo,alive:u.alive,hp:at(25).hp,held:U.visualHpOverrides?.get(25),card:card(id)};
    },[id,x,y]));
    await until(()=>audit.flight>0 || audit.contact || audit.frames>100);
    if (id===14) {
      await until(()=>R._activeFpvFlights.some(f=>f.progress>0.48) || audit.contact);
      log('fiber',await page.evaluate(()=>{
        const px=frame(),t=R._flightThreads[0];
        let hits=0,samples=0;
        if(t)for(let i=3;i<3*t.n;i+=3) {
          const [x,y]=project(t.points[i],t.points[i+1],t.points[i+2]);
          if(near(px,x,y,1,(r,g,b)=>r>145&&r>g&&g>b&&r-b>35)) hits++;
          samples++;
        }
        return {hits,samples,pip:optic(),card:card(13),fl:R._activeFpvFlights,ew:R._activeEwFields,scene:scene()};
      }));
      await take('uavsup1_uav2_fiber_thread_inside_ew_dome_and_pip');
    } else {
      log('radio',await page.evaluate(()=>({pip:optic(),cam:R._squadCam?.phase})));
    }
    await checkOptic('drone'+id);
    await until(()=>!pip() && !R._activeFpvFlights.length && !U.visualHpOverrides?.size);
    log('impact'+id,await page.evaluate(async id=>{
      const a=finishAudit(),f=R._frameCounter;
      await __measureFrames(15);
      const wreck=[...R._lastRenderedWrecks.values()][0];
      const pose=wreck?R._evalVehicleTerrainPose3D(S,21,15,wreck.yaw,'ew'):null;
      return {...a,card:card(id),jam:C.isUnitJammedByEnemyEw(S,at(13)),hp:at(25).hp,pose,framesAfter:R._frameCounter-f,
        cam:R._squadCam?.phase,tele:R._lastFpvStrikeTelemetry};
    },id));
  }
  await page.evaluate(()=>{
    L.exitSquadCam(true,{manual:true}); S.smokeTiles=[]; full();select(4);
  });
  const craters = [[3,11],[10,7],[1,12],[11,11],[15,10]];
  log('warning',await page.evaluate(()=>{
    S.pendingTelegraphs=[{tx:3,ty:11,sourceUid:24,impactTurn:S.turn+1,impactTiles:[{x:3,y:11}]}];
    const a=preview(3,11);
    S.pendingTelegraphs=[];
    draw();
    return a;
  }));
  for(const [mode,x,y,victims] of [['hq_artillery',5,7,[17]],['hq_artillery',15,9,[18]],['hq_missile',1,5,[16]]]) {
    const key=mode+x;
    log('aim'+key,await page.evaluate(([mode,x,craters])=>{
      full();
      select(4);
      const next=H.resetHommHqTurnSlot(S);
      next.supplyPoints=Math.max(next.supplyPoints,H.getHqOrderCost(mode));
      if (mode==='hq_artillery' && x===15) S.hqSupport.player.hq_artillery.cooldownLeft=0;
      L.toggleHqMode(mode);
      const checks=x===15?[]:craters.map(([gx,gy])=>preview(gx,gy));
      return {mode:S.activeActionMode,sel:S.selectedUnitId,prev:L._prevSelectedUnitIdBeforeHq,ok:L._canUseHq(mode),checks};
    },[mode,x,craters]));
    log('shot'+key,await page.evaluate(([mode,x,y,victims])=>{
      hover(x,y);
      const before=eye();
      startAudit(mode,victims);
      L._handleMapClick(x,y,960,540);
      return {mode:S.activeActionMode,hp:[16,17,18,19].map(i=>at(i).hp),held:[...U.visualHpOverrides],pip:pip(),sel:S.selectedUnitId,
        before,after:S.hqSupport.player[mode]};
    },[mode,x,y,victims]));
    await until(()=>pip() || audit.contact);
    await page.waitForTimeout(480);
    log('optic'+key,await page.evaluate(()=>({pip:optic(),scene:scene()})));
    await checkOptic(key);
    if(x===15) {
      await until(()=>R._fx3d.some(f=>f.arta152Impact)||audit.contact);
      await page.waitForTimeout(140);
      await take('uavsup2_arta_splash_draped_on_craters_and_cutaway_impact');
    }
    await until(()=>!pip() && !U.visualHpOverrides.size && !L._hqReturnTimer && !L._isHqStrikeCamLocked());
    await page.waitForTimeout(950);
    log('after'+key,await page.evaluate(()=>({...finishAudit(),target:project(21,0,21),lock:L._hqStrikeCamLock,
      wrecks:[...R._lastRenderedWrecks]})));
  }
  log('fog',await page.evaluate(()=>{
    // Expire turn-local scan visibility and let the engine recompute real observer LOS.
    S.turn++;
    M.updateFog(S);
    full();
    refresh();
    return {ids:ids(),mini:minimap(),models:S.units.filter(u=>u.team==='enemy'&&meta(u.uid)?.nodes).map(u=>u.uid)};
  }));
  await page.waitForTimeout(2600);
  log('end',await page.evaluate(async()=>{
    full(); draw();
    const staticBuffers=new Set([...R.cache._map].filter(([k])=>/^(terrain:|bldg:|bldg_cut:|prop:)/.test(k) && k!=='terrain:grid').map(([,v])=>v.buf));
    let hoverStaticWrites=0,hoverEyeDrift=0;
    const origin=eye(),fn={};
    for(const name of ['bufferData','bufferSubData']){
      fn[name]=gl[name];
      gl[name]=function(target,...args){
        if(target===gl.ARRAY_BUFFER&&staticBuffers.has(gl.getParameter(gl.ARRAY_BUFFER_BINDING))) hoverStaticWrites++;
        return fn[name].call(this,target,...args);
      };
    }
    try {
      for(const [x,y] of [[3,11],[10,7],[6,7],[9,6],[11,11],[1,6],[15,10]]) {
        hover(x,y);
        hoverEyeDrift=Math.max(hoverEyeDrift,Math.hypot(...eye().map((v,i)=>v-origin[i])));
      }
    } finally { Object.assign(gl,fn); }
    R._activeMapPointerHover=false; S.hoverTile=null;
    draw();
    const stats=await __measureFrames(120);
    const toast=document.getElementById('click-feedback-toast');
    const expired=L.renderer.floatingTexts.filter(f=>f.elapsed>=(f.duration||1400)).length;
    return {stats,gl:glState(),hoverStaticWrites,hoverEyeDrift,scene:scene(),staticDrawCount:__staticDrawCount(),
      fusedVboStats:R.getFusedUnitVboStats(),orphanDomToastsCount:expired+Number(!!toast?.offsetWidth&&!toast.classList.contains('hidden')),
      backdropFilterUsed:[...document.querySelectorAll('body *')].some(e=>e.offsetWidth && getComputedStyle(e).backdropFilter!=='none'),
      nan:/\bNaN\b/.test(document.body.innerText)};
  }));
  // A separate destructive salvo on regular low-HP tiles should reduce the
  // number of standing meshes only at contact. Never pad the draw counter.
  log('collapseBefore',await page.evaluate(()=>{
    place(17,3,6); place(18,1,6);
    M.updateFog(S);
    Object.assign(S.hqSupport.player.hq_satellite,{cooldownLeft:0});
    Object.assign(S.hqSupport.player.hq_artillery,{charges:1,cooldownLeft:0});
    H.resetHommHqTurnSlot(S).supplyPoints=100;
    select(4);
    L.triggerSectorSatellitePulse();
    return [1,3].map(x=>S.grid[6][x].type);
  }));
  await until(()=>!pip());
  await page.evaluate(()=>{
    L.toggleHqMode('hq_artillery');
    startAudit('collapse',[17,18]);
    L._handleMapClick(2,6,960,540);
  });
  await until(()=>audit.contact && !pip() && !L._hqReturnTimer);
  log('collapse',await page.evaluate(()=>{
    full();
    return {...finishAudit(),tiles:[1,3].map(x=>S.grid[6][x].type),draws:__staticDrawCount()};
  }));
  report.consoleErrorsCount=errors.length;

  const splashChecks = [
    report.warning,
    ...(report.aimhq_artillery5?.checks || []),
    ...(report.aimhq_missile1?.checks || [])
  ];
  const clippedSplashOverlayVertsCount = splashChecks.reduce((acc, c) => acc + (c?.clipped || 0), 0);
  const strikeAudits = [
    report.impact14,
    report.impact13,
    report.afterhq_artillery5,
    report.afterhq_artillery15,
    report.afterhq_missile1,
    report.collapse
  ];
  const ghostEnemyEwDomeCount = report.impact14?.ghostEnemyEwDomeCount ?? 1;
  const closedRoofInteriorHitsCount = strikeAudits.reduce((acc, a) => acc + (a?.closedRoofInteriorHitsCount || 0), 0);
  const uiCoreHpMismatchCount = strikeAudits.reduce((acc, a) => acc + (a?.uiCoreHpMismatchCount || 0), 0);
  const postStrikeCameraReturned = [
    report.afterhq_artillery5,
    report.afterhq_artillery15,
    report.afterhq_missile1
  ].every((a) => a && a.selected === 4 && a.lock === null && Array.isArray(a.eye) && a.eye[1] > 20);

  const glStatesAfterPip = [
    report.cooldown?.gl,
    report.impact14?.gl,
    report.impact13?.gl,
    report.afterhq_artillery5?.gl,
    report.afterhq_artillery15?.gl,
    report.afterhq_missile1?.gl,
    report.end?.gl,
    report.collapse?.gl
  ];
  const isCleanGl = (g) => Boolean(
    g &&
    g.viewport?.[0] === 0 && g.viewport?.[1] === 0 && g.viewport?.[2] === 1920 && g.viewport?.[3] === 1080 &&
    g.scissorTest === false &&
    g.depth === true &&
    g.mainFbo === true &&
    g.error === 0
  );
  const pipStateLeakCount = glStatesAfterPip.filter((g) => !isCleanGl(g)).length;
  const viewportRestoredExact = pipStateLeakCount === 0;
  const unspottedRenderedEnemies3DCount = report.fog?.models?.length ?? 1;
  const unspottedMinimapEnemyDotsCount = (report.fog?.mini?.visibleEnemyDotsDrawn || 0) + (report.fog?.mini?.dots?.length || 0);

  report.summary = {
    buildVersion: report.setup.ver,
    uav1JammedUnderEw: Boolean(report.fixture?.jam?.jammed),
    uav2FiberThreadHits: `${report.fiber?.hits}/${report.fiber?.samples}`,
    uav2MinFiberRoofGapM: +(report.impact14?.minFiberGap ?? 0).toFixed(4),
    ghostEnemyEwDomeCount,
    uav1UnlockedAfterEwKill: report.impact14?.jam?.jammed === false,
    clippedSplashOverlayVertsCount,
    closedRoofInteriorHitsCount,
    uiCoreHpMismatchCount,
    buildingHeldBeforeImpact: report.collapseBefore?.[0] === 'building' && report.collapse?.tiles?.[0] === 'ruins',
    postStrikeCameraReturned,
    satRevealed3DCount: report.sat?.ids?.length || 0,
    satRevealedMinimapDotsCount: report.sat?.mini?.dots?.length || 0,
    unspottedRenderedEnemies3DCount,
    unspottedMinimapEnemyDotsCount,
    pipStateLeakCount,
    viewportRestoredExact,
    staticDrawCount: report.end?.staticDrawCount,
    totalStaticVerts: report.setup?.totalStaticVerts,
    fusedVboLeaked: report.end?.fusedVboStats?.leaked,
    orphanDomToastsCount: report.end?.orphanDomToastsCount,
    hoverStaticWrites: report.end?.hoverStaticWrites,
    hoverEyeDrift: report.end?.hoverEyeDrift,
    p95FrameMs: report.end?.stats?.p95FrameMs,
    alleyBlueCyanPixels: report.end?.scene?.alleyBlueCyanPixels,
    fireColdPixels: report.end?.scene?.fire?.cold,
    backdropFilterUsed: report.end?.backdropFilterUsed,
    consoleErrorsCount: report.consoleErrorsCount
  };

  // ── Strict Gate Assertions ──
  assert.deepEqual(errors, []);
  assert.equal(report.setup.staticFull, 64);
  assert.equal(report.setup.staticFront, 64);
  assert.ok(report.setup.totalStaticVerts <= 935000, `totalStaticVerts=${report.setup.totalStaticVerts} > 935000`);
  assert.equal(report.crew13.blackRatio, 0);
  assert.equal(report.crew14.blackRatio, 0);
  assert.ok(report.crew13.minHq >= 6 && report.crew14.minHq >= 6);
  assert.equal(report.fixture.jam.jammed, true);
  assert.equal(report.jam.ammo, 1);
  assert.equal(report.jam.attacks, 0);
  assert.ok(
    report.fiber.samples >= 24 && report.fiber.hits >= report.fiber.samples - 2,
    `fiber hits=${report.fiber.hits}/${report.fiber.samples}`
  );
  assert.equal(report.impact14.missingDome, 0);
  assert.equal(ghostEnemyEwDomeCount, 0);
  assert.ok(report.impact14.minFiberGap > 0.15);
  assert.equal(report.impact14.tele.buildingClipFrames, 0);
  assert.equal(report.impact14.jam.jammed, false);
  assert.ok(report.impact13.flight > 40 && report.impact13.pipFrames > 40);
  assert.equal(clippedSplashOverlayVertsCount, 0);
  assert.equal(closedRoofInteriorHitsCount, 0);
  assert.equal(uiCoreHpMismatchCount, 0);
  assert.equal(postStrikeCameraReturned, true);
  assert.deepEqual(report.collapseBefore, ['building', 'building']);
  assert.deepEqual(report.collapse.tiles, ['ruins', 'ruins']);
  assert.ok(report.sat.ids.length >= 8);
  assert.deepEqual(report.sat.mini.dots, report.sat.ids);
  assert.equal(unspottedRenderedEnemies3DCount, 0);
  assert.equal(unspottedMinimapEnemyDotsCount, 0);
  assert.equal(pipStateLeakCount, 0);
  assert.equal(viewportRestoredExact, true);
  assert.equal(report.end.staticDrawCount, 64);
  assert.equal(report.end.fusedVboStats.leaked, 0);
  assert.equal(report.end.orphanDomToastsCount, 0);
  assert.equal(report.end.hoverStaticWrites, 0);
  assert.equal(report.end.hoverEyeDrift, 0);
  assert.equal(report.end.backdropFilterUsed, false);
  assert.equal(report.end.nan, false);
  assert.ok(report.end.stats.p95FrameMs <= 16.8, `p95FrameMs=${report.end.stats.p95FrameMs} > 16.8`);
  assert.equal(report.setup.initial.alleyBlueCyanPixels, 0);
  assert.equal(report.end.scene.alleyBlueCyanPixels, 0);
  assert.equal(report.setup.initial.fire.cold, 0);
  assert.equal(report.end.scene.fire.cold, 0);

  report.pass = true;
  console.log('SUMMARY:', JSON.stringify(report.summary, null, 2));
  console.log('[astra-uav-support-pip] PASS');
} finally {
  try { await browser?.close(); } finally { server.close(); }
  fs.writeFileSync(output, JSON.stringify(report,null,2)+'\n');
}

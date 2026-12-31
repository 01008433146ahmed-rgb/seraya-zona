import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';

const refs = path.resolve('.research/refs');
const expected = {
  'terrain:cleanStreets':1, 'terrain:solidObstacles':1, 'terrain:instancedRubble':1,
  'terrain:po2Fence':1, 'terrain:outskirts76m':1, 'terrain:streetPoles':1,
  bldg:51, 'terrain:outskirtsCuttableFull':6, 'terrain:grid':1
};

function overview() {
  const gl=R.gl, map=R.cache._map, names=new Map(), draws={};
  const arr=k=>window.__staticVboArrays.get(map.get(k)?.buf);
  for (const [name,entry] of map) names.set(entry.buf,name);
  const draw=gl.drawArrays;
  gl.drawArrays=function(mode,start,count) {
    const key=names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '';
    if (gl.getParameter(gl.CURRENT_PROGRAM)!==R.shaders?.shadow?.prog &&
        (key.startsWith('bldg:') || (key.startsWith('terrain:') && key!=='terrain:solidGroundDepth'))) {
      const name=key.startsWith('bldg:') ? 'bldg' : key;
      if (!count) throw Error('Empty draw '+key);
      draws[name]=(draws[name]||0)+1;
    }
    return draw.call(this,mode,start,count);
  };
  try { L.renderer.render(S,L.uiState); } finally { gl.drawArrays=draw; }
  const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  const px=new Uint8Array(w*h*4);
  gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,px);
  let sum=0;
  for(let i=0;i<px.length;i+=4) sum+=.2126*px[i]+.7152*px[i+1]+.0722*px[i+2];
  const byBuffer={};
  let walkableViolations=0;
  const network=R._roofLineRange;
  function scan(key,data,ox=0,oz=0) {
    if(!data?.length) throw Error('Missing geometry '+key);
    byBuffer[key]=(byBuffer[key]||0)+data.length/11;
    if(!['bldg','terrain:instancedRubble','terrain:outskirts76m','terrain:outskirtsCuttableFull'].includes(key)) return;
    for(let i=0;i<data.length;i+=11) {
      const x=data[i]+ox,z=data[i+2]+oz;
      if(data[i+1]<=.028 || x<0 || z<0 || x>=S.width*2 || z>=S.height*2) continue;
      if(key==='terrain:outskirts76m' && (z>27.8 || z<.4)) continue;
      if(key==='terrain:outskirtsCuttableFull' && i/11>=network.spansStart && i/11<network.dropsStart) continue;
      if(![-.001,.001].some(dx=>[-.001,.001].some(dz=>{
        const t=S.grid[Math.floor((z+dz)/2)]?.[Math.floor((x+dx)/2)];
        return !t || t.buildingId;
      }))) walkableViolations++;
    }
  }
  for(const b of R._buildings.filter(b=>!b.isOutskirts)) {
    scan('bldg',arr(b.key),b.wx,b.wz);
    scan('cut',arr(b.cutKey),b.wx,b.wz);
  }
  for(const k of Object.keys(draws)) if(k==='terrain:grid') byBuffer[k]=map.get(k).count;
    else if(k!=='bldg') scan(k,arr(k));
  scan('terrain:outskirtsCuttablePlinth',arr('terrain:outskirtsCuttablePlinth'));
  const v=arr('terrain:outskirtsCuttableFull');
  const buildings=[];
  for(const b of R._outskirtsCuttableRecords) {
    if(![40.8,38.9,43.2,57.4,29.1].includes(b.wx)) continue;
    let r=0,g=0,blue=0,samples=0,roofArea=0,blackArea=0,parapet=0,vents=0;
    for(let i=b.vboStartVert*11;i<(b.vboStartVert+b.vboVertCount)*11;i+=33) {
      const y=v[i+1]-b.wy;
      if(y<.5) continue;
      if(Math.abs(v[i+4])<.25 && y<4.85) {
        r+=v[i+6];g+=v[i+7];blue+=v[i+8];samples++;
      }
      if(v[i+4]<.94) continue;
      const area=Math.abs((v[i+11]-v[i])*(v[i+24]-v[i+2])-(v[i+22]-v[i])*(v[i+13]-v[i+2]))/2;
      if(y>=4.85 && y<5) {
        roofArea+=area;
        if(255*(v[i+6]*.2126+v[i+7]*.7152+v[i+8]*.0722)<10) blackArea+=area;
      } else if(y>=5 && y<5.2) parapet+=area;
      else if(y>=5.2) vents+=area;
    }
    buildings.push({x:b.wx,z:b.wz,samples,meanR:255*r/samples,meanG:255*g/samples,meanB:255*blue/samples,roofArea,blackArea,parapet,vents});
  }
  return {gpu:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
    scenario:S.scenarioId, viewport:[innerWidth,innerHeight],draws,staticDrawCount:Object.values(draws).reduce((a,b)=>a+b,0),
    byBuffer,totalStaticVerts:Object.values(byBuffer).reduce((a,b)=>a+b,0),walkableViolations,buildings,
    bakhmutTrafficLightsCount:R._trafficLightsTelemetry.count,meanSceneLuma:sum/(w*h)};
}

// Probe the uploaded albedo independently of the generator. Each tuple gives
// the first kerb, the opposite kerb, and the required number of paint bars.
function crossings() {
  const gl=R.gl,{width,height,worldBounds:[x0,z0,x1,z1]}=R._roadMegatexMeta;
  const fb=gl.createFramebuffer(),old=gl.getParameter(gl.FRAMEBUFFER_BINDING);
  const sx=width/(x1-x0),sz=height/(z1-z0);
  const buffer=k=>window.__staticVboArrays.get(R.cache._map.get('terrain:'+k).buf);
  const cut=buffer('outskirtsCuttableFull');
  const rail=R._southRailSpan;
  const fences=[buffer('po2Fence'),cut.subarray(11*rail.record.vboStartVert,11*rail.perimeterEndVert)];
  // The east and west avenue walls are the two fixtures after the wires.
  for(const f of R._streetFixtures.slice(2,4))
    fences.push(cut.subarray(f.vboStartVert*11,(f.vboStartVert+f.vboVertCount)*11));
  if(fences.length!==4 || fences.some(v=>!v.length)) throw Error('Missing PO-2 geometry');
  const rows=[];
  let incompleteZebraCrossingsCount=0,zebraFenceOverlapCount=0;
  const se=42.25+.42*(30.85-28.02),d=3.37/(1+.42**2);
  try {
    gl.bindFramebuffer(gl.FRAMEBUFFER,fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER,gl.COLOR_ATTACHMENT0,gl.TEXTURE_2D,R._roadMegatexture,0);
    if(gl.checkFramebufferStatus(gl.FRAMEBUFFER)!==gl.FRAMEBUFFER_COMPLETE) throw Error('Road albedo unavailable');
    for(const [ax,az,bx,bz,n] of [
      [-.92,20.65,-.92,28.02,11],[34.54,20.65,34.54,25.87,8],
      [3,.52,3,7.66,11],[33,.52,33,7.66,11],
      ...[13,21,29].map(x=>[x-.66,18.12,x+.66,18.12,3]),
      [-13.25,19.05,-7.05,19.05,10],[se-d,30.85+.42*d,se+d,30.85-.42*d,10]
    ]) {
      const span=Math.hypot(bx-ax,bz-az),u=(bx-ax)/span,v=(bz-az)/span;
      const left=Math.floor((Math.min(ax,bx)-1-x0)*sx),bottom=Math.floor((Math.min(az,bz)-1-z0)*sz);
      const w=Math.ceil((2+Math.abs(bx-ax))*sx)+2,h=Math.ceil((2+Math.abs(bz-az))*sz)+2;
      const pixels=new Uint8Array(w*h*4);
      gl.readPixels(left,bottom,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      const halfLength=ax===-.92 ? .73 : n===3 ? .68 : .86;
      const bars=[];
      let painted=false,overlap=false;
      for(let k=0;k<=span*200;k++) {
        const t=k/200;
        let hits=0;
        for(let j=-7;j<=7;j++) {
          const x=ax+t*u-.08*j*v,z=az+t*v+.08*j*u;
          const i=((Math.floor((z-z0)*sz)-bottom)*w+Math.floor((x-x0)*sx)-left)*4;
          if(pixels[i]>118 && pixels[i+1]>112 && pixels[i+2]>98 && pixels[i]>pixels[i+2]) hits++;
        }
        if(hits>=9 && !painted) bars.push([t,t]);
        painted=hits>=9;
        if(painted) bars.at(-1)[1]=t;
      }
      for(const fence of fences) for(let i=0;i<fence.length;i+=33) {
        let lo=Infinity,hi=-Infinity,l=Infinity,r=-Infinity;
        for(const j of [i,i+11,i+22]) {
          const x=fence[j]-ax,z=fence[j+2]-az,a=x*u+z*v,b=z*u-x*v;
          lo=Math.min(lo,a);hi=Math.max(hi,a);l=Math.min(l,b);r=Math.max(r,b);
        }
        if(l<halfLength && r>-halfLength && bars.some(([s,e])=>lo<e && hi>s)) overlap=true;
      }
      const margins=[bars[0]?.[0],span-bars.at(-1)?.[1]];
      const pitch=(span-.8-(n===3 ? .11 : .30))/(n-1);
      const complete=bars.length===n && margins.every(m=>m>=.35 && m<=.50) &&
        bars.every(([s,e],i)=>Math.abs(s-.40-pitch*i)<.045 && e-s>(n===3 ? .06 : .24));
      if(!complete) incompleteZebraCrossingsCount++;
      if(overlap) zebraFenceOverlapCount++;
      rows.push({ax,az,n,bars,margins,complete,overlap});
    }
  } finally { gl.bindFramebuffer(gl.FRAMEBUFFER,old); gl.deleteFramebuffer(fb); }
  return {rows,incompleteZebraCrossingsCount,zebraFenceOverlapCount};
}

function impacts() {
  const field=R._terrainField;
  const marks=field.marks.filter(m=>!m.baked && m.surfaceKind==='asphalt');
  const luma=[],interior=[],rendered=[];
  const gl=R.gl,w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
  const pixels=new Uint8Array(w*h*4);
  L.renderer.render(S,L.uiState);
  gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
  const vp=R.camera.vpMat;
  const deviation=values=>{
    const mean=values.reduce((a,b)=>a+b,0)/values.length;
    return Math.sqrt(values.reduce((s,y)=>s+(y-mean)**2,0)/values.length);
  };
  let maxDynamicCraterRimHeightM=0;
  const base=(x,z)=>{
    const w=field.w,i=Math.floor(z*6)*w+Math.floor(x*6),a=field.staticY;
    const u=x*6%1,v=z*6%1;
    return (a[i]*(1-u)+a[i+1]*u)*(1-v)+(a[i+w]*(1-u)+a[i+w+1]*u)*v;
  };
  for(const m of marks) {
    // Compare the final pixels inside each bowl to its vertex colours.
    for(let iz=-35;iz<=35;iz++) for(let ix=-35;ix<=35;ix++) {
      if(ix*ix+iz*iz>35*35) continue;
      const x=m.x+ix*m.rad/100,z=m.z+iz*m.rad/100,y=base(x,z)+.02;
      const q=x*vp[3]+y*vp[7]+z*vp[11]+vp[15];
      const px=Math.floor((1+(x*vp[0]+y*vp[4]+z*vp[8]+vp[12])/q)*w/2);
      const py=Math.floor((1+(x*vp[1]+y*vp[5]+z*vp[9]+vp[13])/q)*h/2);
      if(px<0 || px>=w || py<0 || py>=h) throw Error('Crater off screen');
      const j=4*(py*w+px);
      rendered.push(.2126*pixels[j]+.7152*pixels[j+1]+.0722*pixels[j+2]);
    }
    const a=m.vertices;
    for(let i=0;i<a.length;i+=11) {
      const dy=a[i+1]-base(a[i],a[i+2]);
      maxDynamicCraterRimHeightM=Math.max(maxDynamicCraterRimHeightM,dy);
      const lum=255*(a[i+6]*.2126+a[i+7]*.7152+a[i+8]*.0722);
      if(dy>.015) luma.push(lum);
      if(Math.hypot(a[i]-m.x,a[i+2]-m.z)<m.rad*.35) interior.push(lum);
    }
  }
  luma.sort((a,b)=>a-b);
  const craterInteriorLumaStdDev=deviation(rendered);
  const vertexLumaStdDev=deviation(interior);
  return {dynamic:marks.map(m=>[m.x,m.z]),maxDynamicCraterRimHeightM,craterInteriorLumaStdDev,vertexLumaStdDev,
    p95RimLuma:luma[Math.floor(.95*luma.length)]};
}

async function audit(browser,port) {
  const {page,wait,errors}=await openCityScene(browser,port);
  await page.evaluate(()=>__measureFrames(60));
  const report={...await page.evaluate(()=>__measureFrames(180)),...await page.evaluate(overview),...await page.evaluate(crossings)};
  await page.evaluate(()=>{
    S.selectedUnitId=null;
    S.hoverTile=null;
    S.highlights.move=[];
    R._clampBakhmutOverviewPair=(x,z,...args)=>{const out=args.at(-1);out[0]=x;out[1]=z};
    R.getOverviewZoomBounds=()=>({minDist:2.2,maxDist:75,startDist:12});
    R.camera.bypassBoundsClamp=true;
  });
  const shot=async (name,x,z,d,p,yaw=0)=>{
    await page.evaluate(([x,z,d,p,yaw])=>{
      const c=R.camera;
      c.targetX=c.goalX=x;
      c.targetZ=c.goalZ=z;
      c.distance=c.goalDistance=c.userCameraDistance=d;
      c.pitch=c.goalPitch=p;
      c.yaw=c.goalYaw=yaw;
    },[x,z,d,p,yaw]);
    await wait(650);
    await page.screenshot({path:path.join(refs,'fix1_'+name+'_d3d11.png')});
  };
  await shot('east_fence_buildings_and_full_zebra',38,16.6,39,1.22,-.22);
  await shot('west_vs_center_crossings_symmetry',7,16.3,45,1.36,-.045);
  const hero=await page.evaluate(()=>{
    const {x,z}=R._staticCraters.find(c=>c.rad>=1);
    for(const [dx,dz] of [[-1.96,-.12],[-2.74,.28],[-2.08,.85]])
      R.vfx.addGroundScorch(x+dx,0,z+dz,1.22,{crater:true,onRoad:true});
    R._syncImpactSurface(S);
    return {x,z};
  });
  await shot('textured_dynamic_craters_vs_static_ref',hero.x-1.3,hero.z+.6,6.6,1.16,-.48);
  Object.assign(report,{hero,errors},await page.evaluate(impacts));
  fs.writeFileSync(path.join(refs,'fix1_bakhmut_crossings_outskirts_craters_d3d11.json'),JSON.stringify(report,null,2)+'\n');
  console.log({...report,rows:report.rows.map(r=>[r.ax,r.bars.length,r.complete,r.overlap])});
  assert.match(report.gpu,/GTX 1080 Ti.*Direct3D11/);
  assert.equal(report.scenario,'bakhmut');
  assert.deepEqual(report.viewport,[1920,1080]);
  assert.deepEqual(report.draws,expected);
  assert.equal(report.staticDrawCount,64);
  assert.ok(report.totalStaticVerts<=935000);
  assert.equal(report.bakhmutTrafficLightsCount,0);
  assert.equal(report.walkableViolations,0);
  assert.equal(report.buildings.length,5);
  for(const b of report.buildings) {
    assert.ok(b.samples>100 && b.meanR>b.meanG && b.meanG>b.meanB && b.meanR-b.meanB>=10,JSON.stringify(b));
    assert.ok(b.roofArea>1 && !b.blackArea && b.parapet>.1 && b.vents>.05,JSON.stringify(b));
  }
  assert.equal(report.incompleteZebraCrossingsCount,0);
  assert.equal(report.zebraFenceOverlapCount,0);
  assert.equal(report.dynamic.length,3);
  assert.ok(report.vertexLumaStdDev>=5.5 && report.craterInteriorLumaStdDev>=5.5 && report.p95RimLuma<=56);
  assert.ok(report.maxDynamicCraterRimHeightM<=.065);
  assert.ok(report.p95FrameMs<=16.8 && report.meanSceneLuma<92);
  assert.deepEqual(errors,[]);
  console.log('PASS');
}
fs.mkdirSync(refs,{recursive:true});
const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl']});
try { await withCityServer(path.resolve('dist'),port=>audit(browser,port)); }
finally { await browser.close(); }

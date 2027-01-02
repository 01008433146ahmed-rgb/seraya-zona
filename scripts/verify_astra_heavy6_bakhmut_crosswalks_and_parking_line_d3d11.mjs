import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene, measureOverviewDraws } from './verify_arch_fix4d_d3d11.mjs';

const refs = path.resolve('.research/refs');
const shots = [
  'heavy6_south_avenue_parallel_dividers_d3d11.png',
  'heavy6_small_crosswalks_and_lane_junctions_closeup_d3d11.png',
  'heavy6_squadcam_street_level_avenue_markings_d3d11.png',
];
const report = { shots };
const save = () => fs.writeFileSync(path.join(refs,'heavy6_road_markings_audit_d3d11.json'),
  JSON.stringify(report,null,2)+'\n');

// Observe the road canvas before upload. Undo the atlas transform, retaining
// the rotation of each crosswalk and the actual breaks in the lane markings.
function tracePaint() {
  const proto = CanvasRenderingContext2D.prototype;
  const set = proto.setTransform;
  proto.setTransform = function(...args) {
    set.apply(this,args);
    if (this.canvas.width!==4096 || this.canvas.height!==4096 || !(args[0]>1 && args[3]>1)) return;
    const inverse = this.getTransform().inverse();
    const trace = {rects:[], lines:[]};
    const point = (x,z) => {
      const p = inverse.multiply(this.getTransform()).transformPoint({x,y:z});
      return [+p.x.toFixed(5),+p.y.toFixed(5)];
    };
    let segments=[], last;
    for (const name of ['beginPath','moveTo','lineTo','stroke','fillRect']) {
      this[name] = function(...a) {
        if (name==='beginPath') { segments=[]; last=null; }
        if (name==='moveTo') last=a;
        if (name==='lineTo') {
          if (last) segments.push([last,a]);
          last=a;
        }
        if (name==='stroke' && [.088,.092].some(w=>Math.abs(this.lineWidth-w)<1e-6)) {
          for (const [p,q] of segments) trace.lines.push([...point(...p),...point(...q),this.lineWidth]);
        }
        if (name==='fillRect') {
          const [x,z,w,h]=a;
          // Step 8b uses the same thermoplastic palette for dashes and crossings.
          // Keep tracing legacy stripes too, so their return fails the audit.
          const paint=['#96928a','#8e8a83','#9a968e','#918d86',
            '#979186','#8d887e','#9e988d','#928d82'].includes(this.fillStyle);
          const lane=(Math.abs(h-.098)<1e-6 || Math.abs(h-.105)<1e-6) &&
            typeof this.fillStyle==='string' && this.fillStyle.endsWith('0.89)');
          if (paint || lane) {
            window.roadPaint=trace;
            const [left,top]=point(x,z), [right,bottom]=point(x+w,z+h);
            trace.rects.push({left,top,right,bottom});
          }
        }
        return proto[name].apply(this,a);
      };
    }
  };
}

// Step 8b replaced four large avenue crossings and three parking bays with
// two five-bar sidewalk crossings and continuous lane markings. Use the actual
// rectangles submitted to the road atlas, independent of renderer telemetry.
function inspectPaint({rects,lines},craters) {
  const near=(a,b)=>Math.abs(a-b)<.0001;
  const interior=rects.filter(b=>b.left>=-2.18 && b.right<=36 && b.top>=0 && b.bottom<=28);
  const bars=interior.filter(b=>b.top>=26);
  const crossings=[[-1.96,-.36,.208],[28.22,29.78,.204]].map(([x0,x1,w])=>{
    const group=bars.filter(b=>b.left>=x0-.001 && b.right<=x1+.001).sort((a,b)=>a.left-b.left);
    assert.equal(group.length,5,'Expected five bars per sidewalk crossing');
    const pitch=(x1-x0-w)/4;
    for(const [i,b] of group.entries()){
      assert.ok(near(b.left,x0+pitch*i) && near(b.right-b.left,w));
      assert.ok(near(b.top,26.22) && near(b.bottom,27.78));
    }
    return {x0,x1,pitch,width:w,count:group.length};
  });
  assert.equal(bars.length,10);
  const lanes=[4,22,24].map(z=>{
    const dashes=interior.filter(b=>near((b.top+b.bottom)/2,z)).sort((a,b)=>a.left-b.left);
    assert.ok(dashes.length>=(z===4?12:9),'Missing lane dashes at z='+z);
    for(const [i,b] of dashes.entries()){
      assert.ok(near(b.bottom-b.top,.14) && b.right-b.left>=.459 && b.right-b.left<=1.241);
      if(i) assert.ok(b.left>dashes[i-1].right);
      if(z>20) assert.ok(b.left>=3.45 && b.right<=32.55);
    }
    return {z,dashes};
  });
  const alleys=[1,13,21,29].map(x=>{
    const dashes=interior.filter(b=>b.top>8 && b.bottom<20 && near((b.left+b.right)/2,x));
    assert.ok(dashes.length>=4 && dashes.every(b=>near(b.right-b.left,.14)));
    assert.ok(dashes.some(b=>b.top<10.2) && dashes.some(b=>b.bottom>17.8));
    return {x,dashes};
  });
  const other=interior.filter(b=>!bars.includes(b) && ![...lanes,...alleys].some(r=>r.dashes.includes(b)));
  assert.ok(other.every(b=>near((b.left+b.right)/2,18) && near(b.right-b.left,.14) && b.bottom<4),
    'Unexpected stripe or bay '+JSON.stringify(other));
  const distances=bars.flatMap(b=>craters.map(c=>Math.hypot(
    Math.max(0,b.left-c.x,c.x-b.right),Math.max(0,b.top-c.z,c.z-b.bottom))-c.r));
  return {lanes,alleys,crossings,parkingLines:lines.filter(([x,z])=>z>24 && x>=0 && x<=36),
    minimumCraterGapM:Math.min(...distances)};
}

async function inspectScene() {
  const {evalBakhmutSidewalkSurfaceY3D:height}=await import('/src/view/engine3d/terrain3dMeshes.js');
  const gl=R.gl, names=new Map(), counts={}, calls={};
  const render=()=>L.renderer.render(S,L.uiState||{});
  render();
  for(const [key,v] of R.cache._map) {
    const k=key.startsWith('terrain:')?key:key.split(':')[0];
    if (!/^(terrain:|bldg|prop)/.test(k)) continue;
    names.set(v.buf,k);
    counts[k]=(counts[k]||0)+v.count;
  }
  const draw=gl.drawArrays;
  gl.drawArrays=function(...args) {
    if (gl.getParameter(gl.CURRENT_PROGRAM)!==R.shaders?.shadow?.prog) {
      const k=names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING));
      if (k) calls[k]=(calls[k]||0)+1;
    }
    return draw.apply(this,args);
  };
  try { render(); } finally { gl.drawArrays=draw; }
  const staticDrawCount=Object.entries(calls).reduce((s,[k,n])=>s+
    ((k==='bldg'||k.startsWith('terrain:')) && k!=='terrain:solidGroundDepth'?n:0),0);
  const allStaticVerts=Object.values(counts).reduce((s,n)=>s+n,0);
  const totalStaticVerts=allStaticVerts-['terrain:solidGroundDepth','terrain:grid','bldg_cut']
    .reduce((s,k)=>s+(counts[k]||0),0);
  const {poles,spans}=R._roofLineRange;
  const neighbors=poles.map(()=>[]);
  for(const [a,b] of spans) { neighbors[a].push(b); neighbors[b].push(a); }
  const connected=new Set([0]);
  for(const i of connected) for(const j of neighbors[i]) connected.add(j);
  const orphanPolesCount=neighbors.filter((n,i)=>n.length<2 || !connected.has(i)).length;
  const {footwayLamps}=R._streetProps256aTelemetry;
  const arrays=['cleanStreets','outskirts76m','outskirtsCuttableFull'].map(k=>
    __staticVboArrays.get(R.cache._map.get('terrain:'+k).buf));
  // Find the actual paving under the foot, excluding the pole geometry itself.
  function supported({x,z,base}) {
    return arrays.some((a,k)=>{
      for(let i=0;i<a.length;i+=33) {
        if(k===2 && i/11>=R._roofLineRange.start && i/11<R._roofLineRange.end) continue;
        if(a[i+1]<.03 || Math.abs(a[i+1]-base)>.024 ||
          Math.abs(a[i+12]-a[i+1])>.002 || Math.abs(a[i+23]-a[i+1])>.002) continue;
        const ax=a[i],az=a[i+2],bx=a[i+11],bz=a[i+13],cx=a[i+22],cz=a[i+24];
        const det=(bx-ax)*(cz-az)-(bz-az)*(cx-ax);
        if(Math.abs(det)<1e-8) continue;
        const u=((x-ax)*(cz-az)-(z-az)*(cx-ax))/det;
        const v=((bx-ax)*(z-az)-(bz-az)*(x-ax))/det;
        if(u>=-1e-6 && v>=-1e-6 && u+v<=1.000001) return true;
      }
      return false;
    });
  }
  const unsupported=[...poles,...footwayLamps].filter(p=>!supported(p)).map(p=>[p.tag,p.x,p.z,p.base]);
  const prevSel=S.selectedUnitId;
  const pads=S.units.filter(u=>u.alive && u.team==='player' && u.y===13 && u.typeId!=='hq_bunker').map(u=>{
    S.selectedUnitId=u.uid;
    R._overlaySig='';
    render();
    const buf=R.cache._map.get('ov:ground'), data=new Float32Array((buf?.count||0)*11);
    if(buf?.count) {
      gl.bindBuffer(gl.ARRAY_BUFFER,buf.buf);
      gl.getBufferSubData(gl.ARRAY_BUFFER,0,data);
    }
    const x=2*u.x+1,z=2*u.y+1, samples=[];
    for(let i=0;i<data.length;i+=66) {
      if(Math.abs(data[i]+.935-x)>.0001 || Math.abs(data[i+2]+.935-z)>.0001 ||
        Math.abs(data[i+22]-data[i]-1.87)>.0001 || Math.abs(data[i+24]-data[i+2]-1.87)>.0001) continue;
      for(let j=i;j<i+66;j+=11) samples.push(data[j+1]);
    }
    return {x,type:u.typeId,sidewalkY:height(x,z),plateY:samples[0],rise:Math.max(...samples)-Math.min(...samples)};
  });
  S.selectedUnitId=prevSel;
  R._overlaySig='';
  render();
  return {gpu:gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
    scenario:S.scenarioId,viewport:[innerWidth,innerHeight],counts,calls,staticDrawCount,totalStaticVerts,allStaticVerts,
    craters:R._staticCraters.map(c=>({x:c.x,z:c.z,r:Math.max(...c.polyRadii)*1.08})),
    bakhmutTrafficLightsCount:R._trafficLightsTelemetry.posts.length,sidewalkY:height(17,27),pads,
    poles:poles.length,spans:spans.length,footwayLamps:footwayLamps.length,orphanPolesCount,
    unsupported,polesOnBareAsphaltCount:unsupported.length};
}

async function run(browser,port) {
  const {page,errors}=await openCityScene({
    async newPage(options) {
      const page=await browser.newPage(options);
      await page.addInitScript(tracePaint);
      return page;
    }
  },port);
  report.draws=await measureOverviewDraws(page);
  await page.evaluate(()=>__measureFrames(60));
  Object.assign(report,await page.evaluate(()=>__measureFrames(120)),await page.evaluate(inspectScene));
  console.log(report.gpu,report.staticDrawCount,report.totalStaticVerts,report.allStaticVerts,report.p95FrameMs);
  const trace=await page.evaluate(()=>roadPaint);
  Object.assign(report,inspectPaint(trace,report.craters));
  console.log(report.crossings,report.lanes.map(l=>l.dashes.length),report.minimumCraterGapM);
  save();

  // Only the photographs omit units covering the paint. All budgets, pads
  // and supports above use the unmodified deployment.
  await page.evaluate(()=>{
    // Keep the roster intact. Removing vehicles creates wrecks at their last positions.
    for(const u of S.units) if(u.team==='player' && u.typeId!=='hq_bunker' && u.uid!==3)
      u.embarkedInId=1;
    L.selectUnitById(3,{forceCenter:false});
    S.highlights.move=[];
    R._overlaySig='';
    R._clampBakhmutOverviewPair=(x,z,...args)=>{const o=args.at(-1);o[0]=x;o[1]=z;};
    const bounds=R.getOverviewZoomBounds.bind(R);
    R.getOverviewZoomBounds=()=>({...bounds(),maxDist:96});
  });
  const pose=async (x,z,d,p,yaw)=>{
    await page.evaluate(([x,z,d,p,yaw])=>{
      Object.assign(R.camera,{bypassBoundsClamp:true,targetX:x,goalX:x,targetZ:z,goalZ:z,
        distance:d,goalDistance:d,userCameraDistance:d,pitch:p,goalPitch:p,yaw,goalYaw:yaw});
    },[x,z,d,p,yaw]);
    await page.waitForTimeout(850);
  };
  const shot=i=>page.screenshot({path:path.join(refs,shots[i])});
  await pose(16.8,19.8,35,1.10,0);
  report.projection=await page.evaluate(lanes=>{
    const m=R.camera.vpMat;
    return lanes.map(({z,dashes})=>{
      const ys=dashes.flatMap(({left,right})=>[left,right].map(x=>{
        const y=R._sampleGroundY(x,z);
        const a=k=>m[k]*x+m[k+4]*y+m[k+8]*z+m[k+12];
        return innerHeight*(1-a(1)/a(3))/2;
      }));
      return {z,stepPx:Math.max(...ys)-Math.min(...ys)};
    });
  },report.lanes.filter(l=>l.z>20));
  await shot(0);
  await pose(17,23.65,16,.98,-.34);
  await shot(1);
  await page.evaluate(()=>{
    const u=S.units.find(u=>u.uid===3);
    Object.assign(u,{x:4,y:11});
    R._invalidateUnitWorldMatsEntry(u.uid);
    L.selectUnitById(u.uid,{forceCenter:false});
    L.renderer.alignCamera3DToFront(S,true);
  });
  await page.click('#hud6a-cam-mode-btn');
  await page.mouse.move(10,10);
  await page.waitForFunction(()=>R._squadCam?.phase==='active');
  await page.evaluate(()=>{
    R.adjustSquadCamOrbit(-.10-R._squadCam.freeYaw);
    S.highlights.move=[];
    R._overlaySig='';
  });
  await page.waitForTimeout(950);
  report.squadCam=await page.evaluate(()=>({phase:R._squadCam.phase,yaw:R._squadCam.freeYaw}));
  await shot(2);
  report.errors=errors;
  save();
  assert.deepEqual(errors,[]);
  assert.match(report.gpu,/GTX 1080 Ti.*Direct3D11/);
  assert.equal(report.scenario,'bakhmut');
  assert.deepEqual(report.viewport,[1920,1080]);
  assert.equal(report.crossings.length,2);
  assert.equal(report.parkingLines.length,0);
  assert.ok(report.projection.length===2 && report.projection.every(l=>l.stepPx<.2));
  assert.ok(report.craters.length>=3 && report.minimumCraterGapM>=.45);
  assert.ok(report.poles>0 && report.footwayLamps===4 && report.spans>0);
  assert.equal(report.polesOnBareAsphaltCount+report.orphanPolesCount+report.bakhmutTrafficLightsCount,0);
  assert.equal(report.sidewalkY,.134);
  assert.ok(report.pads.length && report.pads.every(p=>p.sidewalkY===.134 && p.plateY>.134 && p.rise<=.00001));
  assert.equal(report.staticDrawCount,64);
  assert.equal(report.draws.frontOverviewStaticDraws,64);
  assert.equal(report.draws.fullOverviewStaticDraws,64);
  assert.equal(report.calls.bldg,51);
  assert.ok(report.totalStaticVerts<=912000 && report.allStaticVerts<=935000 && report.p95FrameMs<=16.8);
  assert.equal(report.squadCam.phase,'active');
  report.pass=true;
  save();
  console.log('Heavy 6 PASS');
}

const browser=await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl']});
try { await withCityServer(path.resolve('dist'),port=>run(browser,port)); }
finally { await browser.close(); }

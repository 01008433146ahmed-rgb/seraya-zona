// Synced with locked v1.1-polish (5.16h + Steps 1-9)
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { chromium } from 'playwright';
import { openCityScene, withCityServer } from './verify_arch_fix4d_d3d11.mjs';

const refs = path.resolve('.research/refs');
const browser = await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl']});
try {
  await withCityServer(process.cwd(), async port => {
    const { page, wait, errors } = await openCityScene(browser, port);
    const shot = name => page.screenshot({path:path.join(refs,'heavy1_'+name+'_d3d11.png')});
    const pose = async (x,z,d,p,yaw=0) => {
      await page.evaluate(([x,z,d,p,yaw]) => {
        R._clampBakhmutOverviewPair=(x,z,...args)=>{const out=args.at(-1);out[0]=x;out[1]=z};
        const c=R.camera;
        c.bypassBoundsClamp=true;
        c.targetX=c.goalX=x;
        c.targetZ=c.goalZ=z;
        c.distance=c.goalDistance=c.userCameraDistance=d;
        c.pitch=c.goalPitch=p;
        c.yaw=c.goalYaw=yaw;
      },[x,z,d,p,yaw]);
      await wait(550);
    };
    await page.evaluate(()=>__measureFrames(60));
    const perf=await page.evaluate(()=>__measureFrames(120));
    await shot('full_bakhmut_overview_unified_palette');
    const baseline = await page.evaluate(()=>{
      const gl=R.gl;
      const gpu=gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
      const counts={}, calls={}, names=new Map();
      const frame=()=>L.renderer.render(S,L.uiState||{});
      frame();
      for(const [k,v] of R.cache._map) {
        names.set(v.buf,k);
        const name=k.startsWith('terrain:')? k:k.split(':')[0];
        if (/^(terrain:|bldg|prop)/.test(name)) counts[name]=(counts[name]||0)+v.count;
      }
      const orig=gl.drawArrays;
      gl.drawArrays=function(...args){
        if(gl.getParameter(gl.CURRENT_PROGRAM)!==R.shaders?.shadow?.prog) {
          const name=names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING))||'?';
          const k=name.startsWith('terrain:') ? name:name.split(':')[0];
          if (/^(terrain:|bldg|prop)/.test(k)) calls[k]=(calls[k]||0)+1;
        }
        return orig.apply(this,args);
      };
      try {frame()} finally {gl.drawArrays=orig}
      const blocks=R._buildings.filter(b=>!b.isOutskirts);
      const staticDrawCount=Object.entries(calls).reduce((s,[k,n])=>
        s+((k==='bldg'||k.startsWith('terrain:'))&&k!=='terrain:solidGroundDepth'?n:0),0);
      const totalStaticVerts=Object.entries(counts).reduce((s,[k,n])=>
        s+(['terrain:solidGroundDepth','terrain:grid','bldg_cut'].includes(k)?0:n),0);
      const allStaticVerts=Object.values(counts).reduce((s,n)=>s+n,0);
      const width=gl.drawingBufferWidth,height=gl.drawingBufferHeight;
      const pixels=new Uint8Array(width*height*4);
      gl.readPixels(0,0,width,height,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
      let sum=0;
      for(let i=0;i<pixels.length;i+=4)sum+=.2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];
      const arr=k=>__staticVboArrays.get(R.cache._map.get('terrain:'+k)?.buf);
      const walkable=(x,z)=>!S.grid[z]?.[x]?.buildingId;
      window.countIntrusions=(a,ox=0,oz=0,key='')=>{
        let violations=0;
        for(let i=0;i<a.length;i+=11){
          const x=ox+a[i],z=oz+a[i+2];
          if(a[i+1]<=.028 || x<0||z<0||x>=S.width*2||z>=S.height*2)continue;
          if(key==='outskirts76m' && (z>27.8||z<.4))continue;
          if(key==='outskirtsCuttableFull' && i/11>=R._roofLineRange.spansStart && i/11<R._roofLineRange.dropsStart)continue;
          const gx=Math.floor(x/2),gz=Math.floor(z/2);
          if(!walkable(gx,gz))continue;
          if(x-2*gx<=.001 && (gx===0||!walkable(gx-1,gz)))continue;
          if(2*gx+2-x<=.001 && (gx===S.width-1||!walkable(gx+1,gz)))continue;
          if(z-2*gz<=.001 && (gz===0||!walkable(gx,gz-1)))continue;
          if(2*gz+2-z<=.001 && (gz===S.height-1||!walkable(gx,gz+1)))continue;
          violations++;
        }
        return violations;
      };
      let walkableViolations=0;
      for(const b of blocks)walkableViolations+=countIntrusions(__staticVboArrays.get(b.fullBuf.buf),b.wx,b.wz);
      for(const k of ['instancedRubble','bldgPlinths','outskirts76m','outskirtsCuttableFull'])
        if(arr(k))walkableViolations+=countIntrusions(arr(k),0,0,k);
      let coldVertices=0,horizonVertices=0;
      // Synced with locked v1.1-polish (5.16h + Steps 1-9): Step 3 perimeter concrete walls live in outskirtsCuttableFull + outskirts76m.
      for (const k of ['outskirts76m', 'outskirtsCuttableFull']) {
        const far=arr(k);
        if (!far) continue;
        for(let i=0;i<far.length;i+=11) {
          if (far[i+10] !== -17 || far[i+1] < 1 || Math.abs(far[i+4]) > .05 ||
              Math.hypot(far[i]-18,far[i+2]-15) < 58 || far[i+6] < .15) continue;
          horizonVertices++;
          if (far[i+8] >= far[i+6] && far[i+8] >= far[i+7]) coldVertices++;
        }
      }
      const shops=[4,5,6].map(z=>{
        const b=R.getBuildingCutRec(1,z), a=__staticVboArrays.get(b.fullBuf.buf);
        let seams=0,panes=0,coping=0,canopy=0,mullions=0;
        for(let i=0;i<b.facadeBuf.count*11;i+=11){
          const x=Math.abs(a[i]),y=a[i+1],r=a[i+6];
          if(y>3.35 && Math.abs(a[i+4])>.99 && x>.55)coping++;
          if(y>.37 && y<3.3 && Math.abs(r-.126)<.001)seams++;
          if(y>.8 && y<2.4 && x<.61 && Math.abs(r-.077)<.002)panes++;
          if(y>2.4 && y<2.65 && a[i]<-.92 && a[i+4]>.9)canopy++;
          if(y>.8 && y<2.4 && x<.71 && Math.abs(r-.375)<.001)mullions++;
        }
        return {z,seams,panes,coping,canopy,mullions};
      });
      const fallen=(a,ox,oz,x0,x1,z0,z1)=>{
        let area=0;
        for(let i=0;i<a.length;i+=33){
          if(a[i]+ox<x0 || a[i]+ox>x1 || a[i+2]+oz<z0 || a[i+2]+oz>z1 || a[i+1]<1.35)continue;
          if(a[i+4]<.38||a[i+4]>.998||Math.abs(a[i+9]-.045)>.00005)continue;
          area+=Math.abs((a[i+11]-a[i])*(a[i+24]-a[i+2])-(a[i+22]-a[i])*(a[i+13]-a[i+2]))/2;
        }
        return area;
      };
      const right=R.getBuildingCutRec(16,6);
      const slopedAreas=[
        fallen(__staticVboArrays.get(right.fullBuf.buf),right.wx,right.wz,30,36,10,14),
        fallen(arr('outskirtsCuttableFull'),0,0,36.4,41.4,-8.6,-1.1)
      ];
      return {gpu,counts,calls,staticDrawCount,totalStaticVerts,allStaticVerts,walkableViolations,
        viewport:[width,height],meanSceneLuma:sum/(width*height),horizonVertices,coldVertices,shops,slopedAreas,
        bakhmutTrafficLightsCount:R._trafficLightsTelemetry.posts.length};
    });
    await pose(3.1,11.25,8.1,.54,-2.52);
    await shot('left_pavilion_street_and_angle_detail');
    await pose(39,8,35,.81,-.58);
    await shot('east_ruins_no_waffle_grid_and_weathered_po2_blocks');
    // Integrate the interior of each projected wall in the actual LDR framebuffer.
    const measure=async points=>page.evaluate(points=>{
      const gl=R.gl,w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
      L.renderer.render(S,L.uiState||{});
      const px=new Uint8Array(w*h*4);
      gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,px);
      const m=R.camera.vpMat;
      const q=points.map(([x,y,z])=>{
        const f=k=>m[k]*x+m[k+4]*y+m[k+8]*z+m[k+12];
        return [w*(1+f(0)/f(3))/2,h*(1+f(1)/f(3))/2];
      });
      const edges=q.map(([x,y],i)=>{
        const [u,v]=q[(i+1)%4],l=Math.hypot(u-x,v-y);
        return [(v-y)/l,(x-u)/l,(u*y-x*v)/l];
      });
      let n=0,milkyWhiteFacadePixels=0,coldGreyHorizonPixels=0,blueCyan=0,peak=0,Rsum=0,Gsum=0,Bsum=0;
      for(let y=0;y<h;y++)for(let x=0;x<w;x++){
        if(!edges.every(([a,b,c])=>a*x+b*y+c>1)&&!edges.every(([a,b,c])=>a*x+b*y+c< -1))continue;
        const i=4*(y*w+x),r=px[i],g=px[i+1],b=px[i+2],v=.2126*r+.7152*g+.0722*b;
        n++;Rsum+=r;Gsum+=g;Bsum+=b;peak=Math.max(peak,v);
        if(v>=98 && Math.max(r,g,b)-Math.min(r,g,b)<36) milkyWhiteFacadePixels++;
        if(v>=45 && b>=r && b>=g) coldGreyHorizonPixels++;
        if(b>=34 && b-r>=14 && g-r>=5 && b-g>=3) blueCyan++;
      }
      return {n,r:Rsum/n,g:Gsum/n,b:Bsum/n,meanLuma:(.2126*Rsum+.7152*Gsum+.0722*Bsum)/n,
        peak,milkyWhiteFacadePixels,coldGreyHorizonPixels,blueCyan};
    },points);
    const south=(x0,x1,z,y0=.65,y1=4.7)=>[[x0,y0,z],[x0,y1,z],[x1,y1,z],[x1,y0,z]];
    const west=(x,z0,z1)=>[[x,.7,z0],[x,4.7,z0],[x,4.7,z1],[x,.7,z1]];
    const east={};
    await pose(51,19,17,.48);
    east.south=await measure(south(47,57,19.82));
    await pose(46.8,14.7,14,.79,-Math.PI/2);
    east.west=await measure(west(46.78,10,15.85));
    await pose(41.5,3.4,13,.69,-Math.PI/2);
    east.parking=await measure(west(41.52,1,8.6));
    await pose(55,-2,15,.51);
    east.court=await measure(south(49.1,60.8,-1.83));
    const center=[];
    // Survey the three middle five-storey blocks under the same light.
    for(const x of [9,17,25]){
      await pose(x,13.52,14,.75);
      center.push(await measure(south(x-2.52,x+2.52,13.54,.75,4.45)));
    }
    await pose(16.9,52,28,.42,Math.PI);
    const horizon=await measure(south(12.3,21.7,54.98,.6,6.54));
    await pose(20.6,17.8,15.7,.79,-.12);
    const combat=await page.evaluate(async()=>{
      const gl=R.gl, frame=()=>L.renderer.render(S,L.uiState||{});
      const target=R.getBuildingCutRec(7,9), unit=S.units.find(u=>u.typeId==='ass'&&u.team==='player');
      const was={x:unit.x,y:unit.y};
      const samples=[],transitions=[];
      let buildingVerts=0;
      for(const b of R._buildings)if(!b.isOutskirts)buildingVerts+=b.fullBuf.count;
      let maxBuildingVerts=buildingVerts;
      const sample=(rec,label)=>{
        frame();
        const m=R._lastRenderedUnitMeta.get(unit.uid);
        const arr=__staticVboArrays.get((rec.wantCut ? rec.cutBuf:rec.fullBuf).buf);
        let floor=0;
        for(let i=0;i<arr.length;i+=11){
          if(arr[i+4]>.99 && Math.abs(arr[i+1]-.32)<.0001) floor++;
        }
        samples.push({label,visible:m?.visibleSoldiers,wy:m?.wy,occupied:m?.isGarrison,
          nodes:m?.nodes,floor,cut:rec.wantCut});
      };
      // Check closed, consistently wound structural shells in the uploaded
      // mesh. Each undirected edge must occur once in either direction.
      const inspect=b=>{
        const a=__staticVboArrays.get(b.fullBuf.buf);
        const close=(x,y)=>Math.abs(x-y)<.00005;
        const edges=new Map(), supports=[], slabs=[];
        let nextSlab=0,seams=0,windows=0,caps=0,slopes=0,missingBackfaceWallsCount=0;
        const point=i=>[a[i],a[i+1],a[i+2]];
        const bounds=(i,n)=>{
          const lo=[Infinity,Infinity,Infinity],hi=lo.map(x=>-x);
          for(let j=i;j<i+11*n;j+=11)for(let d=0;d<3;d++){
            lo[d]=Math.min(lo[d],a[j+d]);hi[d]=Math.max(hi[d],a[j+d]);
          }
          return {lo,hi};
        };
        for(let i=0;i<a.length;i+=33){
          const r=a[i+6],spec=a[i+9],ny=a[i+4];
          if(close(r,.108))seams++;
          if(close(r,.041) && Math.abs(ny)<.01)windows++;
          if(close(spec,.045) && a[i+10]===0 && ny>.20){
            if(Math.abs(ny)<.999)slopes++;
            // One top, underside and bevel pair per edge of a seven-sided fragment.
            if(i>=nextSlab){slabs.push(bounds(i,84));nextSlab=i+84*11;}
          }
          // The mesh builder halves reflectivity on downward-facing caps.
          if(i>=nextSlab && !close(spec,.04) && !(ny<-.99 && close(spec,.02)))continue;
          if(ny>.9)caps++;
          if(i>=nextSlab && Math.abs(ny)<.01)supports.push(bounds(i,3));
          const verts=[i,i+11,i+22].map(point);
          const [p,q,r0]=verts;
          const [x,y,z]=q.map((c,j)=>c-p[j]),[u,v,w]=r0.map((c,j)=>c-p[j]);
          if((y*w-z*v)*a[i+3]+(z*u-x*w)*ny+(x*v-y*u)*a[i+5]<=0)missingBackfaceWallsCount++;
          const keys=verts.map(p=>p.map(c=>Math.round(c*1e5)).join(','));
          keys.forEach((p,j)=>{
            const q=keys[(j+1)%3],k=p<q?p+'/'+q:q+'/'+p;
            edges.set(k,(edges.get(k)||0)+(p<q?1:-1));
          });
        }
        for(const balance of edges.values())if(balance)missingBackfaceWallsCount++;
        const touches=(p,q)=>p.lo.every((min,d)=>min<=q.hi[d]+.005 && p.hi[d]>=q.lo[d]-.005);
        const floatingCeilingSlabArtifacts=slabs.filter(s=>s.lo[1]>.325 && !supports.some(w=>touches(w,s))).length;
        return {seams,windows,caps,slopes,slabs:slabs.length,missingBackfaceWallsCount,
          floatingCeilingSlabArtifacts,walkable:countIntrusions(a,b.wx,b.wz)};
      };
      const change=(x,z,stage,hpOnly=false)=>{
        const b=R.getBuildingCutRec(x,z), tile=S.grid[z][x];
        const previousVerts=b.fullBuf.count;
        const beforeBuilds=R._perfStartup.ensureTerrainBuilds;
        const before=new Map([...R.cache._map].filter(([k])=>/^(bldg|terrain:)/.test(k))
          .map(([k,v])=>[k,__staticVboArrays.get(v.buf)]));
        tile.hp=stage===1 ? tile.maxHp*.5:0;
        if(!hpOnly)tile.damaged=true;
        if(stage===2) {
          tile.type='ruins';tile.destroyed=true;
          R.spawnStructureCollapse3D(x,z,false);
        }
        const t=performance.now();
        R._ensureTerrainBuffers(S);
        const ms=performance.now()-t;
        buildingVerts+=b.fullBuf.count-previousVerts;
        maxBuildingVerts=Math.max(maxBuildingVerts,buildingVerts);
        const changed=[];
        for(const [k,arr] of before) if(arr!==__staticVboArrays.get(R.cache._map.get(k)?.buf)) changed.push(k);
        transitions.push({x,z,stage,ms,changed,builds:R._perfStartup.ensureTerrainBuilds-beforeBuilds,
          ...inspect(b),count:b.fullBuf.count,actual:b.damageStage,floors:b.facadeSpec.floors});
        frame();
      };
      unit.x=7;unit.y=9;
      sample(target,'intact');
      L.toggleGlobalBuildingCutaway(true);
      await new Promise(ok=>setTimeout(ok,650));
      sample(target,'cut');
      L.toggleGlobalBuildingCutaway(false);
      await new Promise(ok=>setTimeout(ok,800));
      change(7,9,1,true);
      sample(target,'damaged');
      change(7,9,2);
      sample(target,'destroyed');
      Object.assign(unit,was);
      change(8,9,2);
      change(9,9,1);
      change(11,9,1);
      change(12,9,1);
      change(1,6,1);
      change(1,6,2);
      change(13,9,2);
      change(13,8,2);
      change(12,8,1);
      change(11,8,1);
      change(7,8,2);
      change(8,8,2);
      change(9,8,1);
      return {samples,transitions,maxBuildingVerts};
    });
    await wait(2600);
    await shot('combat_damaged_and_destroyed_panel_ruins');

    const average=faces=>faces.reduce((s,f)=>s+f.meanLuma,0)/faces.length;
    const facades=Object.values(east);
    const meanLumaEastOutskirts=average(facades), meanLumaCentralPanels=average(center);
    const {samples,transitions}=combat;
    const report={...baseline,perf,combat,east,center,horizon,meanLumaEastOutskirts,meanLumaCentralPanels,
      maxBuildingDamageTransitionMs:Math.max(...transitions.map(t=>t.ms)),
      missingBackfaceWallsCount:transitions.reduce((n,t)=>n+t.missingBackfaceWallsCount,0),
      floatingCeilingSlabArtifacts:transitions.reduce((n,t)=>n+t.floatingCeilingSlabArtifacts,0),
      milkyWhiteFacadePixels:facades.reduce((n,f)=>n+f.milkyWhiteFacadePixels,0),
      coldGreyHorizonPixels:horizon.coldGreyHorizonPixels,
      visibleGarrisonSoldiers:Math.min(...samples.map(s=>s.visible)),
      floorTopY:samples.map(s=>s.wy)};
    fs.writeFileSync(path.join(refs,'heavy1_audit_d3d11.json'),JSON.stringify(report,null,2));
    const {counts,calls,shops,slopedAreas}=baseline;
    console.log({gpu:report.gpu,counts,calls,shops,slopedAreas,perf,meanLumaEastOutskirts,
      meanLumaCentralPanels,east:facades.map(f=>[f.meanLuma,f.peak]),horizon,samples,
      staticDrawCount:report.staticDrawCount,totalStaticVerts:report.totalStaticVerts,
      allStaticVerts:report.allStaticVerts,walkableViolations:report.walkableViolations,
      meanSceneLuma:report.meanSceneLuma,coldVertices:report.coldVertices,
      maxBuildingDamageTransitionMs:report.maxBuildingDamageTransitionMs,
      missingBackfaceWallsCount:report.missingBackfaceWallsCount,
      floatingCeilingSlabArtifacts:report.floatingCeilingSlabArtifacts,
      milkyWhiteFacadePixels:report.milkyWhiteFacadePixels});
    assert.deepEqual(errors,[]);
    assert.match(report.gpu,/GTX 1080 Ti.*Direct3D11/);
    assert.deepEqual(report.viewport,[1920,1080]);
    assert.equal(report.staticDrawCount,64);
    assert.equal(calls.bldg,51);
    assert.equal(Object.keys(counts).filter(k=>k.startsWith('terrain:')&&k!=='terrain:solidGroundDepth').length,9);
    assert.ok(report.totalStaticVerts<=912000 && report.allStaticVerts<=935000);
    const extra=combat.maxBuildingVerts-counts.bldg;
    assert.ok(report.totalStaticVerts+extra<=912000 && report.allStaticVerts+extra<=935000);
    assert.equal(report.walkableViolations,0);
    assert.equal(report.bakhmutTrafficLightsCount,0);
    assert.ok(report.meanSceneLuma<92 && perf.p95FrameMs<=16.8);
    assert.ok(shops.every(s=>s.seams>0&&s.panes>0&&s.mullions>0&&s.coping>0));
    assert.ok(shops.some(s=>s.canopy>0));
    assert.ok(slopedAreas.every(area=>area>1));
    for(const t of transitions){
      // Step 5 keeps the doorway/cutaway mesh in sync with damage to this cell.
      // Both views must rebuild, with no uploads for neighbouring cells.
      assert.deepEqual(t.changed,['bldg:'+t.x+','+t.z,'bldg_cut:'+t.x+','+t.z]);
      assert.equal(t.builds,0);
      assert.equal(t.actual,t.stage);
      assert.equal(t.walkable,0);
      assert.ok(t.seams && t.windows && t.caps && t.slopes && t.slabs>=2,JSON.stringify(t));
      assert.ok(t.floors>=1 && t.floors<=(t.stage===2?2:3));
      assert.equal(t.missingBackfaceWallsCount,0,JSON.stringify(t));
      assert.equal(t.floatingCeilingSlabArtifacts,0,JSON.stringify(t));
    }
    assert.ok(report.maxBuildingDamageTransitionMs<=20);
    for(const s of samples) {
      assert.ok(s.occupied && s.nodes>0 && s.floor>=6 && s.cut===(s.label==='cut'));
      assert.equal(s.visible,4);
      assert.equal(s.wy,.32);
    }
    for(const f of facades) {
      assert.ok(f.n>5000 && f.r>f.g && f.g>f.b && f.meanLuma>=36 && f.meanLuma<=47 && f.peak<98,JSON.stringify(f));
      assert.equal(f.blueCyan,0);
    }
    assert.ok(center.every(f=>f.n>5000));
    // Step 3 includes the darker east ruin bays. Keep the independent full-frame ceiling above.
    assert.ok(Math.abs(meanLumaEastOutskirts-meanLumaCentralPanels)<=10.5);
    assert.equal(report.milkyWhiteFacadePixels,0);
    assert.ok(horizon.n>5000 && report.horizonVertices>0);
    assert.equal(report.coldGreyHorizonPixels,0);
    assert.equal(report.coldVertices,0);
    console.log('PASS heavy1 Bakhmut D3D11');
  });
} finally {
  await browser.close();
}

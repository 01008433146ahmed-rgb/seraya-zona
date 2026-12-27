import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const REFS_DIR = path.resolve(ROOT, '.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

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
  '.mp3': 'audio/mpeg'
};

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.resolve(ROOT, '.' + (url === '/' ? '/index.html' : url));
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  // Cross-origin isolation permits precise sub-millisecond frame timestamps.
  res.setHeader('Cross-Origin-Opener-Policy','same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy','require-corp');
  res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
  fs.createReadStream(file).pipe(res);
});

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

  await page.addInitScript(() => {
    window.__staticVboArrays = new WeakMap();
    for (const api of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const orig = api.prototype.bufferData;
      api.prototype.bufferData = function (target, data, usage, ...rest) {
        if (target === this.ARRAY_BUFFER && data instanceof Float32Array && usage === this.STATIC_DRAW) {
          if (window.staticWrites != null) window.staticWrites++;
          const b = this.getParameter(this.ARRAY_BUFFER_BINDING);
          if (b) window.__staticVboArrays.set(b, data.slice());
        }
        return orig.call(this, target, data, usage, ...rest);
      };
    }
  });

  page.on('pageerror', (e) => { console.error('[PAGEERROR]', String(e)); errors.push(String(e)); });
  page.on('console', (m) => {
    const txt = m.text();
    if (txt.includes('INVALID') || m.type() === 'error') {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      errors.push(txt.slice(0, 500));
    }
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__gzLoop?.ui, null, { timeout: 60000 });
  const wait = (ms) => page.waitForTimeout(ms);

  await page.evaluate((seed) => {
    const start = __gzLoop.startMatch.bind(__gzLoop);
    __gzLoop.startMatch = (cfg) => start(window.launchCfg = {
      ...cfg,
      rngSeed: seed,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  }, 23366);

  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(() => __gzLoop.inGame && __gzLoop.state.units.length > 10, null, { timeout: 30000 });

  await page.evaluate(() => {
    window.L = __gzLoop;
    window.R = L.renderer.renderer3d;
    window.S = L.state;
    if (R.flyover?.active) R.flyover.cancel();
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    L.toggleGlobalBuildingCutaway?.(false);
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

  });

  await wait(1100);
  await page.click('#hud6a-squad-strip [data-callsign="ШТ-2"]', { timeout: 8000 });
  await page.evaluate(() => {
    L.renderer.alignCamera3DToFront(L.state, true);
  });
  await page.mouse.move(10, 10);
  await wait(1500);

  const shot=async name=>page.screenshot({path:path.join(REFS_DIR,'arch_fix4d_'+name+'_d3d11.png')});
  const camera=await page.evaluate(()=>({fov:R.camera.fovDeg,gpu:R.gl.getParameter(R.gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)}));
  console.log(camera);
  assert.match(camera.gpu,/GTX 1080 Ti.*Direct3D11/);assert.equal(camera.fov,42);
  await page.evaluate(() => window.__measureFrames(60));
  const perfOverview = await page.evaluate(() => window.__measureFrames(120));

  await shot('master_overview');
  await page.screenshot({path:path.join(REFS_DIR,'arch_fix4e_horizon_and_nw_roof_d3d11.png')});
  const geomAudit = await page.evaluate(() => {
    const gl = R.gl;
    let source, coldHot=0;
    const calls={}, bySource={}, names=new Map();
    for(const [k,v] of R.cache._map) names.set(v.buf,k);
    const draw=gl.drawArrays;
    gl.drawArrays=function(...args){
      const name=names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING))||'?';
      const key=name.startsWith('terrain:')?name:name.split(':')[0];
      calls[key]=(calls[key]||0)+1;
      return draw.apply(this,args);
    };
    try { L.renderer.render(L.state, L.uiState || {}); }
    finally { gl.drawArrays=draw; }
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const playableBlocks = R._buildings.filter((b) => !b.isOutskirts);
    let bldgVerts = 0;
    for (const b of playableBlocks) bldgVerts += (b.fullBuf?.count || 0);
    const staticKeys = [
      'terrain:cleanStreets',
      'terrain:bldgPlinths',
      'terrain:instancedRubble',
      'terrain:outskirts76m',
      'terrain:outskirtsCuttableFull',
      'terrain:outskirtsCuttablePlinth',
      'terrain:solidObstacles','terrain:streetPoles','terrain:po2Fence',
      'prop:streetWires',
      'prop:streetProps256a'
    ];
    const vboBreakdown = { playableBuildings: bldgVerts };
    let totalStaticVerts = bldgVerts;
    for (const k of staticKeys) {
      const cnt = R.cache?._map?.get(k)?.count || 0;
      vboBreakdown[k] = cnt;
      totalStaticVerts += cnt;
    }

    const W = S.width, H = S.height;
    const isBldgCell = (gx, gy) => {
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
      const t = S.grid[gy]?.[gx]?.type;
      return t === 'building' || t === 'urban_block';
    };
    const network = R._roofLineRange;

    const getArr = (key) => window.__staticVboArrays.get(R.cache._map.get('terrain:' + key).buf);
    let walkableViolations = 0;
    let maxOverhangIntoWalkableM = 0;
    const checkWorldVertex = (wx, wy, wz) => {
      if (wy <= 0.028) return;
      if (wx < 0.0 || wx >= W * 2.0 || wz < 0.0 || wz >= H * 2.0) return;
      const gx = Math.floor(wx / 2.0);
      const gy = Math.floor(wz / 2.0);
      if (isBldgCell(gx, gy)) return;
      const cellMinX = gx * 2.0, cellMaxX = (gx + 1) * 2.0;
      const cellMinZ = gy * 2.0, cellMaxZ = (gy + 1) * 2.0;
      let pen = 999;
      if (gx === 0 || isBldgCell(gx - 1, gy)) pen = Math.min(pen, wx - cellMinX);
      if (gx === W - 1 || isBldgCell(gx + 1, gy)) pen = Math.min(pen, cellMaxX - wx);
      if (gy === 0 || isBldgCell(gx, gy - 1)) pen = Math.min(pen, wz - cellMinZ);
      if (gy === H - 1 || isBldgCell(gx, gy + 1)) pen = Math.min(pen, cellMaxZ - wz);
      if (pen > 1e-3) {
        walkableViolations++;
        const desc=source+':'+Math.floor(wy)+':'+Math.floor(wx/6)+':'+Math.floor(wz/6);
        bySource[desc]=(bySource[desc]||0)+1;
        if (pen < 50 && pen > maxOverhangIntoWalkableM) maxOverhangIntoWalkableM = pen;
      }
    };

    for (const b of playableBlocks) {
      const arr = window.__staticVboArrays.get(b.fullBuf?.buf);
      if (!arr) continue;
      for (let i = 0; i + 2 < arr.length; i += 11) {
        if (b.gx>=15 && b.gx<=17 && b.gy>=8 && b.gy<=9 && arr[i+10]>0) coldHot++;
        source="b"+b.gx+","+b.gy;
        checkWorldVertex(b.wx + arr[i], b.wy + arr[i + 1], b.wz + arr[i + 2]);
      }
    }
    for (const worldKey of ['terrain:instancedRubble', 'terrain:bldgPlinths', 'terrain:outskirts76m', 'terrain:outskirtsCuttableFull']) {
      const entry = R.cache?._map?.get(worldKey);
      const arr = entry ? window.__staticVboArrays.get(entry.buf) : null;
      if (!arr) continue;
      for (let i = 0; i + 2 < arr.length; i += 11) {
        if (worldKey === 'terrain:outskirts76m' && (arr[i + 2] > 27.8 || arr[i + 2] < 0.4)) continue;
        const v = i / 11;

        if (worldKey==='terrain:outskirtsCuttableFull' && v>=network.spansStart && v<network.dropsStart) continue;
        source=worldKey;
        checkWorldVertex(arr[i], arr[i + 1], arr[i + 2]);
      }
    }

    const plans = playableBlocks.reduce((n,b) => n + (b.cutBuf?.count || 0), 0);
    const full = getArr('outskirtsCuttableFull');
    // Each roof span contains seven 18-vertex triangular tube segments.
    let detached=0;
    for(let v=network.spansStart; v<network.dropsStart; v+=7*18) {
      for(const end of [v,v+7*18-1]) {
        const j=end*11;
        let nearest=Infinity;
        for(let i=network.start*11;i<network.spansStart*11;i+=11) {
          nearest=Math.min(nearest,Math.hypot(full[i]-full[j],full[i+1]-full[j+1],full[i+2]-full[j+2]));
        }
        if(nearest>.08) detached++;
      }
    }
    let maxCutY=0;
    for(const data of [getArr('outskirtsCuttablePlinth'),...playableBlocks.map(b=>window.__staticVboArrays.get(b.cutBuf?.buf))]){
      if(data) for(let i=1;i<data.length;i+=11) maxCutY=Math.max(maxCutY,data[i]);
    }
    const bus = {minZ:Infinity,maxZ:-Infinity,wallZ:0,rearZ:Infinity,back:0,seat:0,south:0,unregistered:0};
    let portal = 0;
    for (let i=0; i<full.length; i+=11) {
      const x=full[i], y=full[i+1], z=full[i+2];
      if (y>.45 && z>21.9 && z<24.7 && (Math.abs(x+2.35)<.08 || Math.abs(x-36.64)<.08)) portal++;
      if(x>=-6 && x<=-3 && y>.45 && y<1.22 && z>18 && z<19.34) bus.wallZ=Math.max(bus.wallZ,z);
      if(x>=-6 && x<=-3 && y>.45 && y<2.2 && z>19.34 && full[i+10]===-14) bus.rearZ=Math.min(bus.rearZ,z);
      if (x< -6.7 || x> -2.65 || z<19.34 || y<.45 || y>2.5) continue;
      if (z>25.8 && z<28 && x<-3.65) bus.south++;
      if (z>=25.8 || full[i+10]!==-14) continue;
      if (x > -3.65 && z > 20.6) continue;
      bus.minZ=Math.min(bus.minZ,z);
      bus.maxZ=Math.max(bus.maxZ,z);
      if (z<19.54 && full[i+8]>.31) bus.back++;
      if (z>19.55 && y<.64 && full[i+6]>.22 && full[i+8]<.15) bus.seat++;
      const regRanges = [...R._outskirtsCuttableRecords, ...(R._streetFixtures || [])];
      if (!regRanges.some(b=>i/11>=b.vboStartVert && i/11<b.vboStartVert+b.vboVertCount)) bus.unregistered++;
    }
    bus.clearance=bus.rearZ-bus.wallZ;
    let total=0,band=0,blue=0,samples=0;
    for(let y=0;y<h;y++) for(let x=0;x<w;x++){
      const j=((h-1-y)*w+x)*4;
      const l=.2126*px[j]+.7152*px[j+1]+.0722*px[j+2];
      total+=l;
      if(x>=1140 && x<1380 && y>=2 && y<35){
        band+=l; blue+=px[j+2]-px[j]; samples++;
      }
    }
    const horizon={meanLuma:band/samples,blueDelta:blue/samples,globalMeanLuma:total/(w*h)};
    const fire={};
    for (const [key,rects] of Object.entries({
      nw:[[278,44,361,93],[359,77,426,173]],front:[[541,460,713,610]],
      ne1:[[1310,69,1389,201]],ne2:[[1440,94,1552,205]],cold:[[1418,464,1770,645]]
    })) {
      let count=0,maxR=0;
      for (const [x0,y0,x1,y1] of rects) for(let y=y0;y<y1;y++) for(let x=x0;x<x1;x++){
        const j=((h-1-y)*w+x)*4;
        if(px[j]>=165 && px[j]-px[j+2]>=75) count++;
        maxR=Math.max(maxR,px[j]);
      }
      fire[key]={count,maxR};
    }
    const staticDrawCalls=Object.entries(calls).reduce((a,[k,v])=>
      a+Number(k==='bldg'||k.startsWith('terrain:')&&k!=='terrain:solidGroundDepth')*v,0);
    return {horizon,detached,maxCutY,bus,portal,fire,coldHot,staticDrawCalls,viewport:[w,h],totalStaticVerts,
      withPlans:totalStaticVerts+plans,walkableViolations,maxOverhangIntoWalkableM,bySource,
      outerLitWindowsCount:R._outerLitWindowsTelemetry.outerLitWindowsCount};
  });
  console.log({geomAudit,perfOverview},geomAudit.fire);
  await page.evaluate(()=>{window.staticWrites=0});
  for (const x of [617,852,1183,1520,10]) {
    await page.mouse.move(x,x===10?10:530);
    await wait(220);
  }
  const hoverStaticWrites=await page.evaluate(()=>window.staticWrites);
  const pose=async (x,z,d,p,yaw=0)=>{
    await page.evaluate(([x,z,d,p,yaw])=>{
      const c=R.camera;
      c.bypassBoundsClamp=true;
      c.targetX=c.goalX=x;
      c.targetZ=c.goalZ=z;
      c.distance=c.goalDistance=c.userCameraDistance=d;
      c.pitch=c.goalPitch=p;
      c.yaw=c.goalYaw=yaw;
    },[x,z,d,p,yaw]);
    await wait(650);
  };
  // Sample only projected interior pixels, including areas beyond Overview.
  const measure=async (regions)=>page.evaluate(regions=>{
    const gl=R.gl,w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
    L.renderer.render(S,L.uiState||{});
    const px=new Uint8Array(w*h*4);
    gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,px);
    const m=R.camera.vpMat;
    const project=([x,y,z])=>{
      const a=k=>m[k]*x+m[4+k]*y+m[8+k]*z+m[12+k];
      return [w*(1+a(0)/a(3))/2,h*(1+a(1)/a(3))/2];
    };
    const out={};
    for (const [name,points] of Object.entries(regions)) {
      const q=points.map(project);
      const visible=q.every(([x,y])=>x>0 && x<w && y>0 && y<h);
      const es=q.map(([x,y],i)=>{
        const [u,v]=q[(i+1)%4],l=Math.hypot(u-x,v-y);
        return [(v-y)/l,(x-u)/l,(u*y-x*v)/l];
      });
      let n=0,brightConcretePixels=0,sum=0;
      for(let j=0;j<h;j++) for(let i=0;i<w;i++){
        if(!es.every(([a,b,c])=>a*i+b*j+c>1) && !es.every(([a,b,c])=>a*i+b*j+c< -1)) continue;
        const k=4*(j*w+i),r=px[k],g=px[k+1],b=px[k+2],l=.2126*r+.7152*g+.0722*b;
        n++;sum+=l;
        if(l>95)brightConcretePixels++;
      }
      out[name]={visible,n,brightConcretePixels,meanLuma:sum/n};
    }
    return out;
  },regions);
  const rect=(a,b,c,d,y)=>[[a,y,c],[a,y,d],[b,y,d],[b,y,c]];
  // Unlock the diagnostic camera only for off-board close-ups and masks.
  await page.evaluate(()=>{
    window.savedClamp=R._clampBakhmutOverviewPair;
    R._clampBakhmutOverviewPair=(x,z,...args)=>{const out=args.at(-1);out[0]=x;out[1]=z};
  });
  await pose(-5,10,32,.66);
  await shot('nw_road_horizon_busstop');
  await pose(39,10,33,.67,.25);
  await shot('ne_horizon_right_house');
  await page.screenshot({path:path.join(REFS_DIR,'arch_fix4e_ne_skyline_closeup_d3d11.png')});
  const skylineContrast = await page.evaluate(() => {
    const gl = R.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    L.renderer.render(S, L.uiState || {});
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const sampleLuma = (x0, y0, x1, y1) => {
      const vals = [];
      for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
        const j = ((h - 1 - y) * w + x) * 4;
        vals.push(0.2126 * px[j] + 0.7152 * px[j + 1] + 0.0722 * px[j + 2]);
      }
      vals.sort((a, b) => a - b);
      const mean = vals.reduce((s, v) => s + v, 0) / vals.length;
      return { mean: +mean.toFixed(2), p15: +vals[Math.floor(vals.length * 0.15)].toFixed(2), p85: +vals[Math.floor(vals.length * 0.85)].toFixed(2) };
    };
    // Right horizon band behind NE-1..2: clear mist sky band vs distant city silhouette band
    const mistSky = sampleLuma(1280, 4, 1460, 26);
    const cityBand = sampleLuma(1200, 32, 1680, 128);
    return {
      mistSky,
      cityBand,
      horizonSilhouetteContrastLuma: +(mistSky.mean - cityBand.p15).toFixed(2)
    };
  });
  console.log({ skylineContrast });
  // Look down into the grove, clear of the frontage and the curving pavement.
  await pose(-16,10,14,1.31);
  const {crowns}=await measure({crowns:rect(-16.18,-15.42,8.66,9.34,2.9)});
  await pose(-4.5,20,11,.8);
  const {canopy}=await measure({canopy:rect(-6,-3,19.54,20.35,2.361)});
  await pose(51,19,17,.48);
  const {south}=await measure({south:[[47,.65,19.82],[47,4.7,19.82],[57,4.7,19.82],[57,.65,19.82]]});
  await pose(46.8,14.7,14,.79,-Math.PI/2);
  const {west}=await measure({west:[[46.78,.7,10],[46.78,4.7,10],[46.78,4.7,15.85],[46.78,.7,15.85]]});
  console.log({crowns,canopy,south,west,hoverStaticWrites});
  await page.evaluate(()=>{R._clampBakhmutOverviewPair=savedClamp});
  await pose(18,15.7,38.5,.72);
  await page.evaluate(()=>L.toggleGlobalBuildingCutaway(true));
  await wait(1200);
  await shot('global_srez');
  const cut=await page.evaluate(()=>({
    uncutPlayable:R._buildings.filter(b=>!b.isOutskirts&&(!b.wantCut||b.currentCut<.99)).length,
    uncutOutskirts:R._outskirtsCuttableRecords.filter(b=>!b.wantCut||!b._frameSliced||b.currentCut<.99).length,
    plumes:R._step24FxTelemetry?.breachSmokeCount ?? -1
  }));
  console.log(cut);
  const a=geomAudit;
  assert.deepEqual(a.viewport,[1920,1080]);
  assert.ok(a.bus.maxZ<20.7 && a.bus.minZ>19.3 && a.bus.back && a.bus.seat);
  assert.ok(a.bus.clearance>=.45 && a.bus.clearance<=.60);
  assert.equal(a.bus.south+a.bus.unregistered+a.portal,0);
  assert.ok(a.horizon.meanLuma>=64 && a.horizon.meanLuma<=98 && a.horizon.blueDelta<=15 && a.horizon.globalMeanLuma<58);
  assert.ok(skylineContrast.horizonSilhouetteContrastLuma>=14, `Expected skyline contrast >= 14, got ${JSON.stringify(skylineContrast)}`);
  assert.equal(cut.plumes, 0, `Expected cut.plumes === 0 in global SREZ, got ${cut.plumes}`);
  assert.ok(crowns.visible && crowns.n>500 && crowns.meanLuma>=13 && crowns.meanLuma<=20);
  assert.ok(canopy.visible && canopy.n>500 && canopy.meanLuma>=24 && canopy.meanLuma<=38);
  for(const face of [south,west]) assert.ok(face.visible && face.n>500 && face.meanLuma<=42 && face.brightConcretePixels<=32);
  for(const k of ['nw','front','ne1','ne2']) assert.ok(a.fire[k].count>=50 && a.fire[k].maxR>=180);
  assert.equal(a.fire.cold.count+a.coldHot+a.outerLitWindowsCount,0);
  assert.equal(a.staticDrawCalls,64);
  assert.equal(a.detached,0);
  assert.ok(a.maxCutY<=.45001);
  assert.ok(a.totalStaticVerts<=427000 && a.withPlans<=429500 && perfOverview.p95FrameMs<=16.8);
  assert.equal(a.walkableViolations+a.maxOverhangIntoWalkableM+cut.uncutPlayable+cut.uncutOutskirts+hoverStaticWrites+errors.length,0);
  fs.writeFileSync(path.join(REFS_DIR,'arch_fix4d_audit_d3d11.json'),JSON.stringify({camera,perfOverview,geomAudit,skylineContrast,cut,crowns,canopy,south,west,hoverStaticWrites},null,2));
} finally {
  await browser?.close();
  server.close();
}

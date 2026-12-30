import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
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

export async function withCityServer(root, run) {
  const server = http.createServer((req, res) => {
    const url = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
    const file = path.resolve(root, '.' + (url === '/' ? '/index.html' : url));
    if (!file.startsWith(root + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    // Cross-origin isolation permits precise sub-millisecond frame timestamps.
    res.setHeader('Cross-Origin-Opener-Policy','same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy','require-corp');
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  });

  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  try {
    return await run(server.address().port);
  } finally {
    server.close();
  }
}

export async function verifyArchitecture(browser) {
  return withCityServer(ROOT, port => verifyScene(browser, port));
}

export async function openCityScene(browser, port) {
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

  await page.goto(`http://127.0.0.1:${port}/?skipIntro=1`, { waitUntil: 'domcontentloaded', timeout: 60000 });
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

  return { page, wait, errors };
}

export async function measureOverviewDraws(page) {
  return page.evaluate(async () => {
    const countStaticDraws = () => {
      const gl = R.gl;
      // Warm up shadow cache frame first, then count main PBR pass static draws
      L.renderer.render(L.state, L.uiState || {});
      const calls = {}, names = new Map();
      for (const [k, v] of R.cache._map) names.set(v.buf, k);
      const shadowProg = R.shaders?.shadow?.prog;
      const draw = gl.drawArrays;
      gl.drawArrays = function (...args) {
        if (!shadowProg || gl.getParameter(gl.CURRENT_PROGRAM) !== shadowProg) {
          const name = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '?';
          const key = name.startsWith('terrain:') ? name : name.split(':')[0];
          calls[key] = (calls[key] || 0) + 1;
        }
        return draw.apply(this, args);
      };
      try { L.renderer.render(L.state, L.uiState || {}); }
      finally { gl.drawArrays = draw; }
      return Object.entries(calls).reduce((acc, [k, v]) =>
        acc + Number(k === 'bldg' || (k.startsWith('terrain:') && k !== 'terrain:solidGroundDepth')) * v, 0);
    };
    L.renderer.alignCamera3DToFront(L.state, true);
    const frontOverviewStaticDraws = countStaticDraws();
    L.renderer.alignCamera3DToFullOverview(L.state, true);
    const fullOverviewStaticDraws = countStaticDraws();
    L.renderer.alignCamera3DToFront(L.state, true);
    return { frontOverviewStaticDraws, fullOverviewStaticDraws };
  });
}

async function verifyScene(browser, port) {
  const { page, wait, errors } = await openCityScene(browser, port);
  const shot=async name=>page.screenshot({path:path.join(REFS_DIR,'arch_fix4d_'+name+'_d3d11.png')});
  const camera=await page.evaluate(()=>({fov:R.camera.fovDeg,gpu:R.gl.getParameter(R.gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)}));
  console.log(camera);
  assert.match(camera.gpu,/GTX 1080 Ti.*Direct3D11/);assert.equal(camera.fov,42);
  await page.evaluate(() => window.__measureFrames(60));
  const perfOverview = await page.evaluate(() => window.__measureFrames(120));

  const fin2 = name => page.screenshot({path:path.join(REFS_DIR,'fin2_'+name+'_d3d11.png')});
  await shot('master_overview');
  await fin2('master_overview_360_harmony');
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
    // Intersect actual horizontal lawn faces with NW paving in plan view.
    // A foundation underneath a sidewalk is harmless. A level or higher
    // coplanar patch may flicker through even when all corners are outside.
    const grass=[], walks=[];
    let northFrameVertices=0, northDebrisVertices=0, alleyShrubTriangles=0;
    for(const key of staticKeys.filter(k=>k.startsWith('terrain:'))){
      const arr=window.__staticVboArrays.get(R.cache._map.get(key)?.buf);
      if (!arr) continue;
      for(let i=0;i<arr.length;i+=33){
        const x=arr[i],y=arr[i+1],z=arr[i+2], r=arr[i+6],g=arr[i+7],b=arr[i+8];
        for(let j=i;j<i+33;j+=11) {
          if(arr[j]>0 && arr[j]<36 && arr[j+2]>.56 && arr[j+2]<7.64) {
            if (arr[j+1]>.45) northFrameVertices++;
            else if (arr[j+1]>.08) northDebrisVertices++;
          }
        }
        const green=g>r*1.22 && g>b*1.22;
        if (green && x>0 && x<36 && z>0 && z<26 && y>.06 && y<.42 &&
          !isBldgCell(Math.floor(x/2),Math.floor(z/2))) alleyShrubTriangles++;
        if (x < -20 || x>1 || z< -14 || z>10 || y<.12 || y>.16 ||
            Math.abs(arr[i+12]-y)>.0001 || Math.abs(arr[i+23]-y)>.0001) continue;
        const tri=[[x,z],[arr[i+11],arr[i+13]],[arr[i+22],arr[i+24]]];
        if(green) grass.push({tri,y});
        else if(r>.16 && Math.abs(b-r)<.04) walks.push({tri,y});
      }
    }
    const intersects=(a,b)=>[a,b].every(q=>q.every(([x,z],i)=>{
      const [u,v]=q[(i+1)%3], dx=u-x,dz=v-z;
      const proj=([px,pz])=>px*dz-pz*dx;
      const p=a.map(proj),t=b.map(proj);
      return Math.min(Math.max(...p),Math.max(...t))-Math.max(Math.min(...p),Math.min(...t))>1e-5*Math.hypot(dx,dz);
    }));
    let lawnOverSidewalkOverlap=0;
    for(const lawn of grass) for(const walk of walks)
      if(lawn.y>=walk.y-.0001 && intersects(lawn.tri,walk.tri)) lawnOverSidewalkOverlap++;
    const nwPaving={lawnOverSidewalkOverlap,grass:grass.length,walks:walks.length};
    // Test the actual uploaded road surfaces along each outgoing axis.
    // Use material tags for the atlas and the district asphalt colour for
    // the far mesh. A lawn or a full-width sidewalk cannot fill a gap.
    const roadFaces=[];
    for(const key of ['cleanStreets','outskirtsCuttableFull']){
      const arr=getArr(key);
      for(let i=0;i<arr.length;i+=33){
        if(key==='cleanStreets' ? arr[i+10]<0 || arr[i+1]>.03 :
          arr[i+10]!==-18 || Math.abs(arr[i+6]-.099)>.00001 || Math.abs(arr[i+7]-.104)>.00001) continue;
        const points=[i,i+11,i+22].map(k=>[arr[k],arr[k+2]]);
        const edges=points.map(([x,z],j)=>{
          const [u,v]=points[(j+1)%3];
          return [z-v,u-x,x*v-z*u];
        });
        if(Math.abs(edges.reduce((s,e)=>s+e[2],0))>.00001) roadFaces.push(edges);
      }
    }
    const missingRoad=[];
    for(const [name,x,z,dx,dz] of [
      ['east',36,23.2,1,0], ['west',0,23.2,-1,0], ['north',18,-.2,0,-1],
      ['northeast',97,0,0,-1], ['southeast',40.97,28.02,.42,1],
      ['northwest',-10.15-24.6*(1-Math.cos(Math.atan(1.84))),18.5-24.6*Math.sin(Math.atan(1.84)),-1.84,-1]
    ]){
      for(let d=.25;d<=115;d+=.5){
        const u=x+d*dx/Math.hypot(dx,dz),v=z+d*dz/Math.hypot(dx,dz);
        if(!roadFaces.some(e=>e.every(([a,b,c])=>a*u+b*v+c>=-.0001) ||
                              e.every(([a,b,c])=>a*u+b*v+c<=.0001))){
          missingRoad.push([name,d]);
          break;
        }
      }
    }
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
    // Count actual recessed panes and door leaves in the four walls of NE-3.
    // A balcony has three panes but still occupies one bay.
    const sv3 = {};
    for (const [face,axis,plane,sign,start,span,cols] of [
      ['S',2,9.35,1,41.55,3.30,3], ['N',2,-3.45,-1,41.55,3.30,3],
      ['W',0,41.55,-1,-3.45,12.80,11], ['E',0,44.85,1,-3.45,12.80,11]
    ]) {
      const bays = new Set(), doors = new Set();
      for (let i=0; i<full.length; i+=33) {
        const y=full[i+1], u=full[i+2-axis]-start;
        if (full[i+10]!==-17 || u<0 || u>=span || y<.2 || y>4.54) continue;
        const d=sign*(plane-full[i+axis]);
        if (Math.abs(full[i+axis+11]-full[i+axis])>.001 || Math.abs(full[i+axis+22]-full[i+axis])>.001) continue;
        const col=Math.floor(cols*u/span);
        if (Math.abs(d-.095)<.001 && y<.5) doors.add(col);
        if ((Math.abs(d-.10)<.001 || Math.abs(d-.088)<.001) && y>.51 && full[i+7]<.15)
          bays.add(Math.floor((y-.5)/.808)*cols+col);
      }
      sv3[face]={glazedBays:bays.size,doorBays:[...doors]};
    }
    // Look for the projecting 45 cm slab edges in the actual GPU upload.
    // NE-1 has an open east gable, with its entire end wall blown away.
    const balconyFloors = {};
    for (const [name,x0,x1,z0,z1] of [
      ['ne1',24.9,33.3,-6.45,-2.65], ['ne2',36.42,41.38,-8.55,-1.15],
      ['ne3',41.55,44.85,-3.45,9.35], ['east',46.8,68,9.6,19.8],
      ['nw',-7,-3.2,-9,4.6], ['bus',-6,-2.2,11.2,18.86],
      ['nwStreet1',-27.6,-19.4,-19.4,-15.6], ['nwStreet2',-34.95,-31.05,-23.8,-15.2]
    ]) {
      const faces = {N:new Set(),S:new Set(),W:new Set(),E:new Set()};
      for (let i=0;i<full.length;i+=11) {
        const x=full[i], y=full[i+1], z=full[i+2];
        if (y<1.2 || y>4.4 || full[i+4]<.99 || Math.abs(full[i+9]-.13)>.001) continue;
        if (x>x0 && x<x1 && Math.abs(z-z0+.45)<.002) faces.N.add(y);
        if (x>x0 && x<x1 && Math.abs(z-z1-.45)<.002) faces.S.add(y);
        if (z>z0 && z<z1 && Math.abs(x-x0+.45)<.002) faces.W.add(y);
        if (z>z0 && z<z1 && Math.abs(x-x1-.45)<.002) faces.E.add(y);
      }
      balconyFloors[name]=Object.fromEntries(Object.entries(faces).map(([k,levels])=>[k,levels.size]));
    }
    // Validate the uploaded triangle tubes, including both pin contacts,
    // closed continuous graph connectivity (`orphanPolesCount === 0`),
    // 2D perpendicular sag alignment relative to `(p.pin -> q.pin)`, and clearance above pavement/roofs.
    const {poles,spans,metre}=network;
    let detached=0, wiresTouchingGroundOrRoofCount=0, minWireY=Infinity;
    let minPoleHeight=Infinity,maxPoleHeight=0,maxRadiusError=0;
    const poleDeg = new Int32Array(poles.length);
    const poleAdj = Array.from({ length: poles.length }, () => []);
    for (const [a, b] of spans) {
      poleDeg[a]++;
      poleDeg[b]++;
      poleAdj[a].push(b);
      poleAdj[b].push(a);
    }
    const visitedPoles = new Uint8Array(poles.length);
    if (poles.length > 0) {
      const qBfs = [0];
      visitedPoles[0] = 1;
      while (qBfs.length > 0) {
        const cur = qBfs.pop();
        for (const nxt of poleAdj[cur]) {
          if (!visitedPoles[nxt]) {
            visitedPoles[nxt] = 1;
            qBfs.push(nxt);
          }
        }
      }
    }
    let orphanPolesCount = 0;
    for (let pi = 0; pi < poles.length; pi++) {
      if (poleDeg[pi] < 2 || !visitedPoles[pi]) orphanPolesCount++;
    }
    const outBldgBoxes = (R._outskirtsCuttableRecords || [])
      .filter((b) => b && !b.isForestSector && b.facadeSpec)
      .map((b) => ({ x: b.wx, z: b.wz, hw: b.facadeSpec.w * 0.5 + 0.04, hd: b.facadeSpec.d * 0.5 + 0.04 }));
    for (const pole of poles) {
      let top=-Infinity;
      for (let v=pole.start;v<pole.end;v++) top=Math.max(top,full[v*11+1]);
      const height=(top-pole.base)/metre;
      minPoleHeight=Math.min(minPoleHeight,height);
      maxPoleHeight=Math.max(maxPoleHeight,height);
    }
    const wireVertices=7*18;
    if (network.end-network.spansStart!==spans.length*wireVertices)
      throw Error('Unexpected wire geometry');
    spans.forEach(([a,b],idx)=>{
      const v=network.spansStart+idx*wireVertices;
      const [p,q]=[poles[a],poles[b]];
      const px0 = p.pin[0], pz0 = p.pin[2];
      const sdx = q.pin[0] - px0, sdz = q.pin[2] - pz0;
      const sLen = Math.hypot(sdx, sdz);
      if (sLen < 0.1) throw Error('Degenerate power line span');
      for(const [end,pole] of [[v,p],[v+wireVertices-1,q]]) {
        const j=end*11;
        const d=Math.hypot(...pole.pin.map((c,k)=>c-full[j+k]));
        maxRadiusError=Math.max(maxRadiusError,Math.abs(d/metre-.010));
        let nearest=Infinity;
        for (let i=pole.start*11;i<pole.end*11;i+=11)
          nearest=Math.min(nearest,Math.hypot(full[i]-full[j],full[i+1]-full[j+1],full[i+2]-full[j+2]));
        if(nearest>.035 || d>.005) detached++;
      }
      let contact=false;
      for(let i=v*11;i<(v+wireVertices)*11;i+=11) {
        const x=full[i],y=full[i+1],z=full[i+2];
        const tSpan = Math.max(0, Math.min(1, ((x - px0) * sdx + (z - pz0) * sdz) / (sLen * sLen)));
        const baseAtT = p.base + (q.base - p.base) * tSpan;
        const clearance=(y-baseAtT)/metre;
        minWireY=Math.min(minWireY,clearance);
        const lateralOffset = Math.abs((x - px0) * sdz - (z - pz0) * sdx) / sLen;
        const overPlayableRoof = (x>=0 && x<36 && z>=0 && z<28 && isBldgCell(Math.floor(x/2),Math.floor(z/2)));
        const overOutskirtsRoof = outBldgBoxes.some((ob) => Math.abs(x - ob.x) <= ob.hw && Math.abs(z - ob.z) <= ob.hd);
        if (lateralOffset>.004 || clearance<=0 || overPlayableRoof || overOutskirtsRoof) contact=true;
      }
      if(contact) wiresTouchingGroundOrRoofCount++;
    });
    const wires={poles:poles.length,spans:spans.length,orphanPolesCount,minWireY,minPoleHeight,maxPoleHeight,
      maxRadiusError,wiresTouchingGroundOrRoofCount,metre,
      otherWires:(R.cache._map.get('prop:buildingOverheadWires')?.count||0)+(R.cache._map.get('prop:streetWires')?.count||0)};
    let maxCutY=0;
    for(const data of [getArr('outskirtsCuttablePlinth'),...playableBlocks.map(b=>window.__staticVboArrays.get(b.cutBuf?.buf))]){
      if(data) for(let i=1;i<data.length;i+=11) maxCutY=Math.max(maxCutY,data[i]);
    }
    const bus = {
      minX:Infinity,maxX:-Infinity,minZ:Infinity,maxZ:-Infinity,
      northRemoved:0,back:0,seat:0,rearZSum:0,seatZSum:0,trashBin:0,sign:0,unregistered:0
    };
    const po2Audit = {
      westEmbedVerts:0,eastAveEmbedVerts:0,eastWingEmbedVerts:0,northEmbedVerts:0,
      westInnerHedgehogs:0,eastInnerHedgehogs:0,outerHedgehogs:0,minEastHedgehogX:Infinity,
      amberTrafficLightVerts:0
    };
    let portal = 0;
    const regRanges = [...R._outskirtsCuttableRecords, ...(R._streetFixtures || [])];
    for (let i=0; i<full.length; i+=11) {
      const x=full[i], y=full[i+1], z=full[i+2];
      // Ensure zero overhead U-frame gantry portals across the avenue (`y > 1.25 m`)
      if (y>1.25 && z>21.9 && z<24.7 && (Math.abs(x+2.35)<.08 || Math.abs(x-36.64)<.08)) portal++;
      if (Math.abs(full[i+10]+24)<0.05) po2Audit.amberTrafficLightVerts++;
      // Embedded FO-2 footing cups & posts (`y <= -0.08 m`) across all PO-2 sections
      if (y <= -0.08) {
        if (x < -2.4 && x > -3.5) po2Audit.westEmbedVerts++;
        if (x > 37.3 && x < 38.2 && z > 19.5 && z < 28.8) po2Audit.eastAveEmbedVerts++;
        if (x > 36.05 && x < 36.65 && z < 17.0) po2Audit.eastWingEmbedVerts++;
        if (z < -0.30 && z > -8.65 && x >= -3.6 && x <= 36.8) po2Audit.northEmbedVerts++;
      }
      // Combat-side Czech anti-tank hedgehogs (`heat === 0.04`, `y in [0.45..0.92]`, `z in [21.0..25.6]`)
      if (Math.abs(full[i+10]-0.04)<0.005 && y>0.45 && y<0.92 && z>21.0 && z<25.6) {
        if (x > -2.80 && x < -1.15) po2Audit.westInnerHedgehogs++;
        else if (x < -3.10 || x > 37.95) po2Audit.outerHedgehogs++;
        else if (x > 36.0 && x < 37.45) {
          po2Audit.eastInnerHedgehogs++;
          po2Audit.minEastHedgehogX = Math.min(po2Audit.minEastHedgehogX, x);
        }
      }
      // Old north sidewalk location (`x in [-6.5..-2.7], z in [19.35..20.55]`): must have 0 bus shelter vertices!
      if (x >= -6.5 && x <= -2.7 && z >= 19.35 && z <= 20.55 && y > 0.45 && y < 2.5 && full[i+10] === -14) {
        bus.northRemoved++;
      }
      // Relocated south sidewalk bus shelter (`x in [-10.5..-5.2], z in [27.2..29.2]`)
      if (x < -10.5 || x > -5.2 || z < 27.2 || z > 29.2 || y < 0.45 || y > 2.65 || full[i+10] !== -14) continue;
      bus.minX = Math.min(bus.minX, x);
      bus.maxX = Math.max(bus.maxX, x);
      bus.minZ = Math.min(bus.minZ, z);
      bus.maxZ = Math.max(bus.maxZ, z);
      if (full[i+8] > 0.31 && z > 28.55) { bus.back++; bus.rearZSum += z; }
      if (y < 0.68 && full[i+6] > 0.22 && full[i+8] < 0.15) { bus.seat++; bus.seatZSum += z; }
      if (x < -9.65 && y < 0.85) bus.trashBin++;
      if (x > -5.90 && y > 2.0) bus.sign++;
      if (!regRanges.some(b=>i/11>=b.vboStartVert && i/11<b.vboStartVert+b.vboVertCount)) bus.unregistered++;
    }
    bus.rearMeanZ = bus.back ? +(bus.rearZSum / bus.back).toFixed(3) : 0;
    bus.seatMeanZ = bus.seat ? +(bus.seatZSum / bus.seat).toFixed(3) : 0;
    // Check every PO-2 fixture & northern PO-2 perimeter post bay for grounded FO-2 socket embedment `<= -0.08 m`
    let floatingPo2PanelsCount = 0;
    const checkPo2SpanGrounded = (xLo, xHi, zLo, zHi) => {
      let hasPanel = false, minY = Infinity;
      for (let i = 0; i < full.length; i += 11) {
        const x = full[i], y = full[i+1], z = full[i+2];
        if (x >= xLo && x <= xHi && z >= zLo && z <= zHi) {
          if (y > 0.7 && y < 1.55) hasPanel = true;
          if (y < minY) minY = y;
        }
      }
      if (!hasPanel || minY > -0.08) floatingPo2PanelsCount++;
    };
    checkPo2SpanGrounded(-3.35, -2.72, 20.60, 28.45); // West Avenue PO-2
    checkPo2SpanGrounded(-3.10, -2.46, -0.65,  4.70); // West North Wing PO-2
    checkPo2SpanGrounded(37.42, 38.10, 19.90, 28.45); // East Avenue PO-2
    checkPo2SpanGrounded(36.08, 36.62, -2.02,  0.38); // East North Wing PO-2
    checkPo2SpanGrounded(36.08, 36.62,  7.80, 10.10); // East Alley #1 PO-2
    checkPo2SpanGrounded(36.08, 36.62, 13.90, 16.14); // East Alley #2 PO-2
    for (let bay = 0; bay < 18; bay++) {
      if (bay === 8 || bay === 9) continue;
      checkPo2SpanGrounded(bay * 2 + 0.05, (bay + 1) * 2 - 0.05, -0.95, -0.32); // Every Northern Perimeter PO-2 bay
    }
    checkPo2SpanGrounded(-3.25, 0.05, -0.95, -0.32);  // NW return
    checkPo2SpanGrounded(33.25, 36.48, -2.28, -1.66); // NE-1..2 front return
    checkPo2SpanGrounded(33.25, 36.48, -8.62, -7.98); // NE-1..2 rear return
    po2Audit.floatingPo2PanelsCount = floatingPo2PanelsCount;
    let total=0;
    for(let j=0;j<px.length;j+=4) total+=.2126*px[j]+.7152*px[j+1]+.0722*px[j+2];
    const globalMeanLuma=total/(w*h);
    const fire={};
    for (const [key,rects] of Object.entries({
      nw:[[278,44,361,93],[359,77,426,173]],front:[[541,460,713,610]],
      ne1:[[1310,69,1389,201]],ne2:[[1440,94,1552,205]],
      cold:[[1448,464,1720,645],[1418,464,1448,568],[1418,592,1448,645],[1720,464,1770,550],[1720,580,1770,645]]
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
    return {missingRoad,nwPaving,alleyShrubTriangles,northFrameVertices,northDebrisVertices,globalMeanLuma,wires,balconyFloors,sv3,forest:R._northernForestTelemetry,detached,maxCutY,bus,po2Audit,portal,fire,coldHot,staticDrawCalls,viewport:[w,h],totalStaticVerts,vboBreakdown,
      withPlans:totalStaticVerts+plans,walkableViolations,maxOverhangIntoWalkableM,bySource,
      outerLitWindowsCount:R._outerLitWindowsTelemetry.outerLitWindowsCount};
  });
  console.log({geomAudit,perfOverview},geomAudit.fire,geomAudit.balconyFloors);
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
      let n=0,brightConcretePixels=0,blueCyan=0,sum=0,peak=0;
      for(let j=0;j<h;j++) for(let i=0;i<w;i++){
        if(!es.every(([a,b,c])=>a*i+b*j+c>1) && !es.every(([a,b,c])=>a*i+b*j+c< -1)) continue;
        const k=4*(j*w+i),r=px[k],g=px[k+1],b=px[k+2],l=.2126*r+.7152*g+.0722*b;
        // Test the blue uplift relative to both red and green in the LDR buffer.
        if (b>=34 && b-r>=14 && g-r>=5 && b-g>=3) blueCyan++;
        n++;sum+=l;
        peak=Math.max(peak,l); if(l>95)brightConcretePixels++;
      }
      out[name]={visible,n,brightConcretePixels,blueCyan,meanLuma:sum/n,peak};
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
  // The downward Overview sees ground at the top edge. Measure the sky
  // and the distant silhouette together from a pitch below half the FOV.
  await pose(43,5,48,.38,-.46);
  await fin2('ne_and_east_houses_balconies_and_city');
  await page.screenshot({path:path.join(REFS_DIR,'arch_fix4e_ne_skyline_closeup_d3d11.png')});
  const skylineContrast = await page.evaluate(() => {
    const gl = R.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    L.renderer.render(S, L.uiState || {});
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    let band=0,blue=0,samples=0;
    for(let y=2;y<35;y++) for(let x=1140;x<1380;x++){
      const j=((h-1-y)*w+x)*4;
      band+=.2126*px[j]+.7152*px[j+1]+.0722*px[j+2];
      blue+=px[j+2]-px[j];
      samples++;
    }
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
    const cityBand = sampleLuma(1200, 132, 1680, 228);
    return {
      pitch:R.camera.pitch, meanLuma:band/samples, blueDelta:blue/samples,
      mistSky,
      cityBand,
      horizonSilhouetteContrastLuma: +(mistSky.mean - cityBand.p15).toFixed(2)
    };
  });
  console.log({ skylineContrast });
  await pose(53,12,33,.65,Math.PI-.46);
  await fin2('east_house_180_back_view');
  await pose(-14,-4,39,.425,.55);
  await fin2('nw_house_and_curved_road_blocks');
  // Look down into the grove, clear of the frontage and the curving pavement.
  await pose(-18.6,10.2,14,1.31);
  const {crowns}=await measure({crowns:rect(-18.98,-18.22,9.86,10.54,2.9)});
  await pose(-7.8,28.1,11,.8);
  const {canopy}=await measure({canopy:rect(-9.3,-6.3,27.55,28.55,2.361)});
  await pose(51,19,17,.48);
  const {south}=await measure({south:[[47,.65,19.82],[47,4.7,19.82],[57,4.7,19.82],[57,.65,19.82]]});
  await pose(46.8,14.7,14,.79,-Math.PI/2);
  const {west}=await measure({west:[[46.78,.7,10],[46.78,4.7,10],[46.78,4.7,15.85],[46.78,.7,15.85]]});
  console.log({crowns,canopy,south,west,hoverStaticWrites});
  const fin3 = name => page.screenshot({path:path.join(REFS_DIR,'fin3_'+name+'_d3d11.png')});
  await pose(38.5,25.75,23.8,.93,0);
  await fin3('se_junction_matched_asphalt_crosswalks_lines');
  await pose(-6.3,14.2,29.5,.86,0);
  await fin3('left_crosswalk_and_straight_nw_road_no_ground_wires');
  await pose(-5.8,17.8,25.5,.93,Math.PI);
  await fin3('left_crosswalk_and_straight_nw_road_no_ground_wires_180');
  await pose(-24,-3,44,.93,1.06);
  await fin3('nw_road_tangent');
  await pose(12.6,-.27,10,.30,-.93);
  await fin3('neat_street_poles_scale');
  // Sample bare asphalt between paint, wheels and kerbs. Keep the viewing
  // distance, screen location and slope identical for each projected patch.
  const asphalt={};
  for (const [key,x,z,grade=0] of [
    ['avenue',6.5,22.25], ['east',52,22.25], ['west',-20.5,22.25],
    ['junction',-9,22.25], ['seRoad',41.6,33,.42], ['nwRoad',-12.1,15.8,.11],
    ['left',.46,13.5], ['north',8,1.23]
  ]) {
    await pose(x,z,11,1.20);
    const surface = grade || key==='left'
      ? [[x-.3-grade, .02,z-1],[x-.3+grade,.02,z+1],[x+.3+grade,.02,z+1],[x+.3-grade,.02,z-1]]
      : rect(x-1.6,x+1.6,z-.25,z+.25,.02);
    const {area}=await measure({area:surface});
    assert.ok(area.visible && area.n>500,key);
    asphalt[key]=+area.meanLuma.toFixed(3);
    if (z===22.25) {
      const {strip}=await measure({strip:rect(x-1.6,x+1.6,22.32,22.68,.02)});
      console.log(key, 'bare',strip.meanLuma);
    }
  }
  console.log({asphalt});
  const vis2 = name => page.screenshot({path:path.join(REFS_DIR,'vis2_'+name+'_d3d11.png')});
  await page.evaluate(()=>{
    window.vis2Move=S.highlights.move;
    S.highlights.move=[];
    window.savedBounds=R.getOverviewZoomBounds;
    R.getOverviewZoomBounds=()=>({...savedBounds.call(R),maxDist:96});
  });
  await pose(18,4,35,1.15,Math.PI);
  await vis2('north_street_avenue_grade_no_uframe');
  await pose(18,14,33,1.48);
  await vis2('clean_alleys_no_blue_no_bushes');
  // Centre each strip under the camera to keep upper floors out of the sample.
  const alleys={};
  for(const [key,x0,x1,z0,z1] of [
    ['across',.1,35.9,14.06,15.94], ['west',.12,1.92,6,20], ['spur',4.06,5.94,7.7,14],
    ...[13,21,29].map(x=>[x,x-.96,x+.96,7.7,19.96])
  ]){
    await pose((x0+x1)/2,(z0+z1)/2,key==='across'?32:23,Math.PI/2-.001);
    const {area}=await measure({area:rect(x0,x1,z0,z1,.045)});
    assert.ok(area.visible && area.n>10000,key);
    if (area.blueCyan) console.log('Alley colour sample',key,area);
    alleys[key]=area;
  }
  const alleyBlueCyanPixels=Object.values(alleys).reduce((s,p)=>s+p.blueCyan,0);
  console.log({alleyBlueCyanPixels,alleySamples:Object.values(alleys).reduce((n,p)=>n+p.n,0)});
  await pose(51,18.6,56,1.41,-.23);
  await vis2('se_paired_crosswalks_east_yard_horizon_road');
  await pose(13,-6,67,1.27,-.08);
  await vis2('nw_clean_sidewalk_and_ne_connected_roads');
  await page.evaluate(()=>{S.highlights.move=window.vis2Move;R.getOverviewZoomBounds=savedBounds;});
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
  // Inspect the courtyard from ground level in SquadCam, with a fixed diagnostic
  // pose for reproducible framing irrespective of the selected infantryman's yaw.
  const vis1 = name => page.screenshot({path:path.join(REFS_DIR,'vis1_'+name+'_d3d11.png')});
  await page.evaluate(()=>L.toggleGlobalBuildingCutaway(false));
  await wait(950);
  await page.evaluate(()=>{
    R._clampBakhmutOverviewPair=(x,z,...args)=>{const out=args.at(-1);out[0]=x;out[1]=z};
  });
  await pose(40,5.2,32,.56,-.77);
  await vis1('sv3_gable_fixed_and_warm_east_outskirts');
  await pose(-8,5,29,.55,1.49);
  await vis1('nw_and_west_warm_palette');
  await page.evaluate(()=>{ R._clampBakhmutOverviewPair=savedClamp; });
  await pose(18,15.7,38.5,.72);
  await page.evaluate(()=>{
    if (!R.enterSquadCam(S,S.selectedUnitId,L.uiState)) throw Error('Cannot enter SquadCam');
    // Hide movement highlights only for the photograph of the lawn.
    window.savedMoves=S.highlights.move;
    S.highlights.move=[];
    window.savedPose=R.camera.applyCinematicPose;
    R.camera.applyCinematicPose=function(eye,look,...rest) {
      return savedPose.call(this,[16.32,2.22,24.55],[17.05,1.88,19.52],...rest);
    };
  });
  await page.waitForFunction(()=>R._squadCam?.phase==='active');
  await wait(550);
  await vis1('balcony_blocks_entrance_doors_green_strip_squadcam');
  await page.evaluate(()=>{
    R.camera.applyCinematicPose=savedPose;
    S.highlights.move=savedMoves;
    R.exitSquadCam(true);
  });

  // Verify `staticDrawCount === 64` in BOTH `FrontOverview` AND `FullOverview`!
  const overviewDrawAudit = await measureOverviewDraws(page);
  console.log({ overviewDrawAudit });

  // Capture VIS 3/4 reference screenshots in peak ON phase of the 1 Hz emergency amber traffic-light signal
  // (`cos(2*PI*t) === +1.0` at integer seconds `t = 1.0`) + verify live 1 Hz ON vs OFF pixel blink!
  await page.evaluate(() => {
    window.savedClampVis3 = R._clampBakhmutOverviewPair;
    R._clampBakhmutOverviewPair = (x, z, ...args) => { const out = args.at(-1); out[0] = x; out[1] = z; };
    window.savedMoveVis3 = S.highlights.move;
    S.highlights.move = [];
    const gl = R.gl;
    window.__origUniform1fVis3 = gl.uniform1f;
    window.__amberFixedTime = 1.0;
    gl.uniform1f = function (loc, val) {
      if (window.__amberFixedTime != null && loc === R.shaders?.pbr?.u?.uTime && val > 0) {
        return window.__origUniform1fVis3.call(this, loc, window.__amberFixedTime);
      }
      return window.__origUniform1fVis3.call(this, loc, val);
    };
  });

  // 1) West intersection: South bus stop facing north (-Z) toward roadway, lit amber traffic light, FO-2 footing cups & hedgehogs in front of PO-2
  await pose(-4.4, 25.4, 15.8, 0.36, 1.88);
  const amberBlinkAudit = await page.evaluate(() => {
    const gl = R.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const m = R.camera.vpMat;
    const proj = ([x, y, z]) => {
      const c = (k) => m[k] * x + m[4 + k] * y + m[8 + k] * z + m[12 + k];
      return [Math.round(w * (1 + c(0) / c(3)) / 2), Math.round(h * (1 + c(1) / c(3)) / 2)];
    };
    // West signal faces east. Project its amber lens from the real post.
    const {wx,wz}=R._trafficLightsTelemetry.posts[0];
    const [sx, sy] = proj([wx+.17,3.253,wz]);
    const samplePeakAmber = (tVal) => {
      window.__amberFixedTime = tVal;
      L.renderer.render(S, L.uiState || {});
      const px = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
      let bestWarm = -255, maxR = 0, maxG = 0, minBAtPeak = 255;
      for (let dy = -16; dy <= 16; dy++) {
        for (let dx = -16; dx <= 16; dx++) {
          const ix = Math.max(0, Math.min(w - 1, sx + dx));
          const iy = Math.max(0, Math.min(h - 1, sy + dy));
          const k = (iy * w + ix) * 4;
          const warm = px[k] - px[k + 2];
          if (warm > bestWarm) {
            bestWarm = warm;
            maxR = px[k];
            maxG = px[k + 1];
            minBAtPeak = px[k + 2];
          }
        }
      }
      return { maxR, maxG, b: minBAtPeak, warm: bestWarm };
    };
    const offPhase = samplePeakAmber(1.5);
    const onPhase = samplePeakAmber(1.0);
    return { sx, sy, onPhase, offPhase };
  });
  console.log({ amberBlinkAudit });
  await wait(120);
  await page.screenshot({ path: path.join(REFS_DIR, 'vis3_south_bus_stop_amber_light_west_po2_feet_hedgehogs_d3d11.png') });

  // 2) East PO-2 perimeter: FO-2 concrete footing cups, Czech hedgehogs in front of PO-2 outside `x = 17`, and lit amber traffic light
  await pose(36.2, 24.2, 14.2, 0.38, -1.78);
  await wait(120);
  await page.screenshot({ path: path.join(REFS_DIR, 'vis3_east_po2_feet_hedgehogs_amber_light_d3d11.png') });

  // 3) Continuous connected SV-95 street power-line network along North Street and West/East side streets with zero gaps
  await pose(10.2, 1.8, 16.4, 0.27, -1.27);
  await wait(120);
  await page.screenshot({ path: path.join(REFS_DIR, 'vis3_continuous_north_street_power_lines_d3d11.png') });

  await page.evaluate(() => {
    R.gl.uniform1f = window.__origUniform1fVis3;
    window.__amberFixedTime = null;
    S.highlights.move = window.savedMoveVis3;
    R._clampBakhmutOverviewPair = window.savedClampVis3;
    L.renderer.alignCamera3DToFront(L.state, true);
  });

  const a=geomAudit;
  console.log({sv3:a.sv3, bus:a.bus, po2Audit:a.po2Audit, wires:a.wires});
  assert.deepEqual(a.sv3, {
    S:{glazedBays:15,doorBays:[]}, N:{glazedBays:15,doorBays:[]},
    W:{glazedBays:53,doorBays:[4,8]}, E:{glazedBays:55,doorBays:[]}
  });
  const sidewalkY = await page.evaluate(async()=>{
    const {evalBakhmutSidewalkSurfaceY3D}=await import('/src/view/engine3d/terrain3dMeshes.js');
    return evalBakhmutSidewalkSurfaceY3D(17,27);
  });
  assert.ok(Math.abs(sidewalkY-.134)<1e-6);
  assert.deepEqual(a.viewport,[1920,1080]);
  assert.equal(a.bus.northRemoved, 0, 'Old north-sidewalk bus shelter must be completely removed');
  assert.ok(a.bus.minX >= -10.5 && a.bus.maxX <= -5.2 && a.bus.minZ >= 27.2 && a.bus.maxZ <= 29.2, `Bus bounds out of south sidewalk target: ${JSON.stringify(a.bus)}`);
  assert.ok(a.bus.back > 0 && a.bus.seat > 0 && a.bus.trashBin > 0 && a.bus.sign > 0, `Missing bus stop details: ${JSON.stringify(a.bus)}`);
  assert.ok(a.bus.rearMeanZ > a.bus.seatMeanZ + 0.15, `Bus shelter must face north (-Z) toward roadway: rearMeanZ=${a.bus.rearMeanZ} vs seatMeanZ=${a.bus.seatMeanZ}`);
  assert.equal(a.bus.unregistered + a.portal, 0);
  assert.equal(a.po2Audit.floatingPo2PanelsCount, 0, 'floatingPo2PanelsCount must be 0');
  assert.ok(a.po2Audit.westEmbedVerts > 0 && a.po2Audit.eastAveEmbedVerts > 0 && a.po2Audit.eastWingEmbedVerts > 0 && a.po2Audit.northEmbedVerts > 0, `Missing -0.08m FO-2 embeds: ${JSON.stringify(a.po2Audit)}`);
  assert.ok(a.po2Audit.westInnerHedgehogs > 0 && a.po2Audit.eastInnerHedgehogs > 0 && a.po2Audit.minEastHedgehogX > 36.0, `Hedgehogs placement invalid: ${JSON.stringify(a.po2Audit)}`);
  assert.equal(a.po2Audit.outerHedgehogs, 0, 'Zero anti-tank hedgehogs allowed behind outer face of PO-2');
  assert.ok(a.po2Audit.amberTrafficLightVerts > 0 && amberBlinkAudit.onPhase.maxR >= 190 && amberBlinkAudit.offPhase.maxR <= 45 && amberBlinkAudit.onPhase.warm - amberBlinkAudit.offPhase.warm >= 85, `Amber blink failed: ${JSON.stringify(amberBlinkAudit)}`);
  assert.equal(overviewDrawAudit.frontOverviewStaticDraws, 64, 'FrontOverview staticDrawCount must equal 64');
  assert.equal(overviewDrawAudit.fullOverviewStaticDraws, 64, 'FullOverview staticDrawCount must equal 64');
  for(const [name,faces] of Object.entries(a.balconyFloors)) {
    for (const [face,n] of Object.entries(faces)) {
      if (name==='ne1' && face==='E') continue;
      assert.equal(n,4,`${name} ${face} has projecting slabs at ${n} levels`);
    }
  }
  assert.ok(a.forest.cityBlocks>0);
  assert.equal(a.forest.floatingTreesCount,0);
  assert.ok(a.forest.totalOutskirtsTreesCount>0);
  assert.ok(skylineContrast.meanLuma>=64 && skylineContrast.meanLuma<=98 && skylineContrast.blueDelta<=15 && a.globalMeanLuma<58);
  assert.ok(skylineContrast.horizonSilhouetteContrastLuma>=14, `Expected skyline contrast >= 14, got ${JSON.stringify(skylineContrast)}`);
  assert.equal(cut.plumes, 0, `Expected cut.plumes === 0 in global SREZ, got ${cut.plumes}`);
  assert.ok(crowns.visible && crowns.n>500 && crowns.meanLuma>=13 && crowns.meanLuma<=20);
  assert.ok(canopy.visible && canopy.n>500 && canopy.meanLuma>=24 && canopy.meanLuma<=38);
  for(const face of [south,west]) assert.ok(face.visible && face.n>500 && face.meanLuma<=42 && face.brightConcretePixels<=32);
  for(const k of ['nw','front','ne1','ne2']) assert.ok(a.fire[k].count>=50 && a.fire[k].maxR>=180);
  assert.equal(a.fire.cold.count+a.coldHot+a.outerLitWindowsCount,0);
  const lights=await page.evaluate(()=>R._trafficLightsTelemetry.posts);
  assert.equal(lights.length,10);
  const {BAKHMUT_ROADS:roads}=await import('../src/view/engine3d/terrain3dMeshes.js');
  const trafficLightsOnZebraCount=lights.filter(({wx,wz})=>{
    const gap=wz<20 ? wz-roads.alleyStripeEnd :
      Math.min(...roads.crossings.map(x=>Math.abs(wx-x)-roads.halfCrossing));
    return gap<.85 || gap>1.20;
  }).length;
  const streets = {
    trafficLightsOnZebraCount,
    bushesOnSidewalksCount:a.forest.bushesOnSidewalksCount,
    alleyBlueCyanPixels,
    bushesOnAsphaltCount:a.forest.bushesOnAsphaltCount+a.alleyShrubTriangles,
    treesOnOutskirtsRoadsCount:a.forest.treesOnOutskirtsRoadsCount,
    lawnOverSidewalkOverlap:a.nwPaving.lawnOverSidewalkOverlap,
    northDebrisVertices:a.northDebrisVertices,
    northFrameVertices:a.northFrameVertices
  };
  console.log({streets,staticDrawCount:a.staticDrawCalls});
  for (const [name,count] of Object.entries(streets)) assert.equal(count,0,name);
  assert.ok(a.nwPaving.walks && a.nwPaving.grass && a.forest.minTreeClearance>=1.5);
  assert.deepEqual(a.missingRoad,[]);
  assert.equal(a.staticDrawCalls,64);
  assert.equal(a.detached,0);
  assert.equal(a.wires.orphanPolesCount,0);
  assert.ok(a.wires.spans>0 && a.wires.minWireY>=6.8 && a.wires.maxRadiusError<.0001);
  assert.ok(a.wires.minPoleHeight>=7.6 && a.wires.maxPoleHeight<=8.2);
  assert.equal(a.wires.wiresTouchingGroundOrRoofCount+a.wires.otherWires,0);
  for (const [key,luma] of Object.entries(asphalt))
    assert.ok(Math.abs(luma-asphalt.avenue)<=1.5, `${key} ${luma} vs avenue ${asphalt.avenue}`);
  assert.ok(a.maxCutY<=.45001);
  assert.ok(a.totalStaticVerts<=960000 && a.withPlans<=960000 && perfOverview.p95FrameMs<=16.8);
  assert.equal(a.walkableViolations+a.maxOverhangIntoWalkableM+cut.uncutPlayable+cut.uncutOutskirts+hoverStaticWrites+errors.length,0);
  fs.writeFileSync(path.join(REFS_DIR,'arch_fix4d_audit_d3d11.json'),JSON.stringify({camera,perfOverview,geomAudit,staticDrawCount:a.staticDrawCalls,overviewDrawAudit,amberBlinkAudit,streets,alleys,asphalt,skylineContrast,cut,crowns,canopy,south,west,sidewalkY,hoverStaticWrites},null,2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const browser = await chromium.launch({headless:true,args:['--use-angle=d3d11','--enable-webgl']});
  try {
    await verifyArchitecture(browser);
  } finally {
    await browser.close();
  }
}

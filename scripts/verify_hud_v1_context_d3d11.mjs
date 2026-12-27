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

  const shot=async name=>page.screenshot({path:path.join(REFS_DIR,'hud_v1_'+name+'_d3d11.png')});
  const camera=await page.evaluate(()=>({fov:R.camera.fovDeg,gpu:R.gl.getParameter(R.gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL)}));
  console.log(camera);
  assert.match(camera.gpu,/GTX 1080 Ti.*Direct3D11/);assert.equal(camera.fov,42);
  await page.evaluate(() => window.__measureFrames(60));
  const perfOverview = await page.evaluate(() => window.__measureFrames(120));

  await shot('assault_overview');
  await shot('clean_roster_overview');
  const geomAudit = await page.evaluate(() => {
    const gl = R.gl;
    const calls={}, names=new Map();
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

    const staticDrawCount=Object.entries(calls).reduce((a,[k,v])=>
      a+Number(k==='bldg'||k.startsWith('terrain:')&&k!=='terrain:solidGroundDepth')*v,0);
    const m=R.camera.vpMat;
    const project=(x,y,z)=>{
      const v=k=>m[k]*x+m[4+k]*y+m[8+k]*z+m[12+k];
      return w*(1+v(0)/v(3))/2;
    };
    let frontLeftPlayableMinScreenX=Infinity;
    for(const b of playableBlocks){
      if(b.gx!==0 || b.gy<8 || b.gy>9) continue;
      const data=window.__staticVboArrays.get(b.fullBuf.buf);
      for(let i=0;i<data.length;i+=11){
        const x=data[i]+b.wx,y=data[i+1]+b.wy,z=data[i+2]+b.wz;
        if(x>=-0.05 && x<=0.35 && z>=16 && z<=20 && y>.45)
          frontLeftPlayableMinScreenX=Math.min(frontLeftPlayableMinScreenX,project(x,y,z));
      }
    }
    const endTurnEl=document.querySelector('#hud6a-end-turn');
    const endTurnGlyph=getComputedStyle(endTurnEl,'::before').content;
    const endTurnBrackets=getComputedStyle(endTurnEl,'::after').display;
    const endTurnOpacity=parseFloat(getComputedStyle(endTurnEl,'::after').opacity);
    const minimapOpacity=parseFloat(getComputedStyle(document.querySelector('#hud6a-minimap'),'::after').opacity);
    const roster=document.querySelector('#hud6a-squad-strip');
    const rect=roster.getBoundingClientRect();
    const tiles=[...roster.querySelectorAll('button')].filter(el=>el.offsetWidth>0);
    const rosterBracketStates=tiles.map(el=>({
      cs:el.dataset.callsign,
      selected:el.classList.contains('is-selected'),
      afterOpacity:parseFloat(getComputedStyle(el,'::after').opacity)
    }));
    const slotEls=[...document.querySelectorAll('#hud6a-bc .hud6a-sq-action')].filter(el=>el.offsetWidth>0);
    const slotBracketStates=slotEls.map(el=>({
      id:el.id,
      active:el.classList.contains('is-active')||el.classList.contains('is-manual-aim'),
      afterOpacity:parseFloat(getComputedStyle(el,'::after').opacity)
    }));
    const verticalOverflow=Math.max(0,roster.scrollHeight-roster.clientHeight,Math.ceil(tiles.at(-1).getBoundingClientRect().bottom-h));
    const backdropFilterUsed=[...document.querySelectorAll('#hud-6a, #hud-6a *')].some(el=>el.offsetWidth&&getComputedStyle(el).backdropFilter!=='none');
    return {staticDrawCount,totalStaticVerts,viewport:[w,h],backdropFilterUsed,frontLeftPlayableMinScreenX:+frontLeftPlayableMinScreenX.toFixed(1),
      endTurnGlyph,endTurnBrackets,endTurnOpacity,minimapOpacity,rosterBracketStates,slotBracketStates,
      roster:rect.toJSON(),verticalOverflow,topClear:rect.top>=document.querySelector('#hud6a-ai-bar').getBoundingClientRect().bottom,
      rosterOverlapPlayablePx:Math.max(0,+(rect.right+12-frontLeftPlayableMinScreenX).toFixed(1)),
      squads:tiles.map(el=>el.dataset.callsign),oldCard:!!document.querySelector('#hud6a-unit-card')};
  });
  console.log({geomAudit,perfOverview});
  const inspect=async()=>page.evaluate(async()=>{
    const island=document.querySelector('#hud6a-bc');
    const slots=[...island.querySelectorAll('.hud6a-sq-action')].filter(el=>el.offsetWidth>0);
    await Promise.all(slots.map(el=>el.querySelector('img').decode()));
    const labels=document.querySelectorAll('#hud6a-squad-strip .hud6a-bp-cs,#hud6a-bc .hud6a-tile-lbl,#hud6a-br .hud6a-end-lbl,#hud6a-ai-bar button');
    const clipped=[...labels].filter(l=>l.offsetWidth && (l.scrollWidth>l.clientWidth+1 || l.scrollHeight>l.clientHeight+1)).map(l=>l.textContent.trim());
    const r=island.getBoundingClientRect();
    return {width:r.width,x:r.x,lang:S.lang,clipped,selected:document.querySelector('#hud6a-squad-strip .is-selected')?.dataset.callsign,
      gear:slots.map(el=>el.querySelector('img').src.split('item_').at(-1).split('.')[0]),
      sizes:slots.every(el=>el.offsetWidth>=60 && el.offsetWidth<=66 && el.offsetHeight>=80 && el.offsetHeight<=86),
      clearSides:[300,1570].every(x=>!document.elementFromPoint(x,1030)?.closest('#hud-6a'))};
  });
  const select=async (unit,index=0)=>{
    await page.locator('#hud6a-squad-strip [data-unit-class="'+unit+'"]').nth(index).click({timeout:4500});
    await page.mouse.move(10,10);
    await page.evaluate(()=>L.renderer.alignCamera3DToFront(L.state,true));
    await wait(1050);
    return inspect();
  };
  const assault=await inspect();
  console.log({assault});
  await page.hover('#hud6a-w-mg');
  const tooltip=await page.evaluate(()=>getComputedStyle(document.querySelector('#hud6a-w-mg'),'::before').content);
  const hqTipsRu=await page.evaluate(()=>['#hud6a-hq-art','#hud6a-hq-msl','#hud6a-hq-sup'].map(s=>document.querySelector(s)?.dataset.tip||''));
  const tank=await select('tnk');
  await shot('tank_overview');
  console.log({tank,tooltip,hqTipsRu});
  const mg=await select('inf');
  const mortar=await select('mor');
  const ew=await select('ew');
  const drone=await select('fpv');
  await page.click('#hud6a-lang');
  await wait(350);
  const apc=await select('apc');
  const hqTipsEn=await page.evaluate(()=>['#hud6a-hq-art','#hud6a-hq-msl','#hud6a-hq-sup','#hud6a-w-mg'].map(s=>document.querySelector(s)?.dataset.tip||''));
  await shot('btr_mortar_en');
  console.log({mg,mortar,ew,drone,apc,hqTipsEn});
  await page.click('#hud6a-lang');
  await wait(400);
  assert.equal(await page.evaluate(()=>S.lang),'ru');
  const files=fs.readdirSync('assets/hud').filter(f=>/^(?:item|portrait)_.*\.webp$/.test(f));
  assert.equal(files.length,28);
  const brokenImages=await page.evaluate(async names=>{
    const images=names.map(n=>{const img=new Image();img.src='/assets/hud/'+n;return img});
    images.push(...document.querySelectorAll('#hud6a-squad-strip img,#hud6a-bc img'));
    await Promise.allSettled(images.map(i=>i.decode()));
    return images.filter(i=>i.naturalWidth!==160 || i.naturalHeight!==160).length;
  },files);
  const report={camera,geomAudit,perfOverview,assault,tank,mg,mortar,ew,drone,apc,brokenImages,errors};
  const a=geomAudit;
  assert.deepEqual(a.viewport,[1920,1080]);
  assert.equal(a.staticDrawCount,64);
  assert.ok(a.totalStaticVerts<=427000, `totalStaticVerts ${a.totalStaticVerts} > 427000`);
  assert.ok(!a.oldCard && !a.backdropFilterUsed && a.topClear);
  assert.ok(a.endTurnGlyph.includes('⟫') && a.endTurnBrackets==='block' && a.endTurnOpacity===1 && a.minimapOpacity===1,
    `Permanent brackets invalid: ${a.endTurnGlyph} / ${a.endTurnBrackets} / ${a.endTurnOpacity} / ${a.minimapOpacity}`);
  const activeRosterBrackets=a.rosterBracketStates.filter(s=>s.afterOpacity>0);
  assert.equal(activeRosterBrackets.length,1,`Expected exactly 1 active roster bracket, got ${JSON.stringify(activeRosterBrackets)}`);
  assert.ok(activeRosterBrackets[0].selected && activeRosterBrackets[0].afterOpacity===1);
  assert.ok(a.rosterBracketStates.filter(s=>!s.selected).every(s=>s.afterOpacity===0),'Inactive roster cards must have opacity 0 brackets at rest');
  assert.ok(a.slotBracketStates.filter(s=>!s.active).every(s=>s.afterOpacity===0),'Inactive gear slots must have opacity 0 brackets at rest');
  assert.ok(a.slotBracketStates.filter(s=>s.active).every(s=>s.afterOpacity===1),'Active gear slots must have opacity 1 brackets');
  assert.ok(a.roster.right<=150 && Number.isFinite(a.frontLeftPlayableMinScreenX));
  assert.equal(a.rosterOverlapPlayablePx+a.verticalOverflow+brokenImages+errors.length,0);
  assert.ok(a.squads.length===13 && a.squads.includes('БТР'));
  assert.ok(tooltip.includes('УРОН') && tooltip.includes('ДИСТ'));
  for(const tip of [...hqTipsRu,...hqTipsEn]) assert.ok(tip.length>4 && !/undefined|NaN|hud6a\.|hud\./i.test(tip), `Bad tip: ${tip}`);
  assert.ok(assault.width<620 && tank.width<420 && apc.width<420 && apc.lang==='en');
  for(const [view,gear] of [[assault,['ak74m','f1','rpg7','ifak','sandbags']],[tank,['shell125','tucha_era']],
    [apc,['auto30','tucha_era']],[mg,['pkm','ifak','sandbags']],[mortar,['mortar82','ifak','sandbags']],
    [ew,['ew_antenna','tucha_era']],[drone,['uav_optics','uav_optics']]]){
    assert.deepEqual(view.gear,[...gear,'hq_arta152','hq_missile','hq_supply']);
    assert.ok(view.sizes && view.clearSides && Math.abs(view.x+view.width/2-960)<1);
    assert.deepEqual(view.clipped,[]);
  }
  assert.ok(perfOverview.p95FrameMs<=16.8);
  fs.writeFileSync(path.join(REFS_DIR,'hud_v1_audit.json'),JSON.stringify(report,null,2));
} finally {
  await browser?.close();
  server.close();
}

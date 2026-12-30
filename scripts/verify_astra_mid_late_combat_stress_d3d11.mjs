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

// Exercise surviving rows and columns even when the live battle happens
// to leave the 3x2 block intact. Each mesh is generated from a fresh copy.
async function checkUtilityFootprints() {
  const {createScenarioBattle}=await import('../dist/src/core/units.js');
  const {buildBattlefieldTerrain3D,getRoomInteriorBounds3D}=await import('../dist/src/view/engine3d/terrain3dMeshes.js');
  const battle=createScenarioBattle({scenarioId:'bakhmut',rngSeed:58});
  return [[1,1],[1,2],[2,1],[1,3],[3,1]].map(([cols,rows])=>{
    const state=structuredClone(battle);
    // The west utility row supplies 1x3. Other fragments come from the
    // adjacent intact residential block, preserving its original profile.
    const gx=rows===3?1:3, gy=rows===3?4:5;
    if(rows!==3) for(let y=5;y<=6;y++) for(let x=3;x<=5;x++) {
      if(x>=gx+cols || y>=gy+rows) state.grid[y][x]={type:'ruins'};
    }
    const bays=buildBattlefieldTerrain3D(state).buildings.filter(b=>
      b.gx>=gx && b.gx<gx+cols && b.gy>=gy && b.gy<gy+rows);
    assert.equal(bays.length,cols*rows);
    let maxY=0;
    for(const bay of bays) {
      assert.equal(bay.facadeSpec.floors,1);
      assert.equal(bay.facadeSpec.balconies1464Count,0);
      assert.ok(getRoomInteriorBounds3D(state,bay.gx,bay.gy));
      let top=0;
      for(let i=1;i<bay.data.length;i+=11) top=Math.max(top,bay.wy+bay.data[i]);
      assert.ok(top>=3.15 && top<=3.65,`${cols}x${rows} bay height ${top}`);
      maxY=Math.max(maxY,top);
    }
    return {cols,rows,maxY};
  });
}
const utilityFootprints=await checkUtilityFootprints();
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

  const report = {utilityFootprints};
  const shot = (name) => page.screenshot({ path: path.join(REFS_DIR, name + '_d3d11.png') });

  async function launch(seed, rounds, extra = '') {
    const url = 'http://127.0.0.1:' + port + '/?skipIntro=1&scenario=bakhmut&seed=' + seed + '&autoTurns=' + rounds + '&maxTurns=20' + extra;
    await page.goto(url, { waitUntil: 'load', timeout: 30000 });
    if (errors.length) throw Error(errors.join('\n'));
    const info = await page.evaluate(async () => {
      window.L = window.__gzLoop;
      window.S = L.state;
      window.R = L.renderer.renderer3d;
      window.U = L.uiState;
      const nav = performance.getEntriesByType('navigation')[0];
      const end = performance.getEntriesByName('battle-hydrated').at(-1).startTime;
      const coldMs = +(end - nav.domContentLoadedEventStart).toFixed(1);
      const entryMs = +(end - performance.getEntriesByName('battle-engine-ready').at(-1).startTime).toFixed(1);
      const version = new URL(document.querySelector('script[type=module]').src).search;
      window.T = await import('/src/view/engine3d/terrain3dMeshes.js' + version);
      window.A = await import('/src/core/ai.js' + version);
      window.C = await import('/src/core/combat.js' + version);
      window.B = await import('/src/core/units.js' + version);
      window.ST = await import('/src/core/state.js' + version);
      window.CFG = await import('/src/core/config.js' + version);
      window.V = await import('/src/view/visibility.js' + version);

      window.restart = (seedVal, roundsVal, limit = 20) => {
        L.stopAutoBattleWithCleanReturn?.();
        if (L.isSquadCamActive?.() || R.isSquadCamEngaged?.()) {
          L.exitSquadCam(true, { silent: true });
        }
        L.startMatch({ ...L._readBattleUrl(), rngSeed: seedVal, autoTurns: roundsVal, maxTurns: limit, autoBattleDoctrine: null });
        window.S = L.state;
      };
      window.closeUp = (x, y, d = 12, pitch = 0.65) => {
        R.clearOverviewFollowUnit();
        R.cancelSmoothOverviewGlide();
        const c = R.camera;
        c.setUserCameraDistance(d);
        c.centerOnTile(x, y, pitch, true);
        c.snapToGoal(R.viewW, R.viewH);
      };
      window.untilOrder = (type, uid, mode) => {
        for (let i = 0; i < 64; i++) {
          const o = A.planNextTeamAction(S, 'player', { difficulty: 'hard', allowSatellite: true, doctrine: 'balanced' });
          if (!o || S.over) break;
          if ((uid == null || o.unitId === uid) && o.type === type && (!mode || o.weaponMode === mode || o.ability === mode || o.supportId === mode)) {
            return o;
          }
          if (!A.applyTeamAction(S, 'player', o)) throw Error('replay ' + JSON.stringify(o));
        }
        throw Error('No ' + type + ' ' + uid + ' ' + mode + ' t' + S.turn);
      };
      window.at = (uid) => S.units.find((u) => u.uid === uid);
      window.draw = () => L.renderer.render(S, U);
      window.select = (uid) => {
        S.selectedUnitId = uid;
        L._recomputeHighlights();
        L.ui.invalidateHud6aCache?.();
        L.ui.updateHud(S, U);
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

      const gl = R.gl;
      const {MeshBuilder3D} = await import('/src/view/engine3d/meshBuilder.js' + version);
      const south = new MeshBuilder3D();
      T.emitSouthernDistrict3D(south);
      const southData = south.build(), southCount = southData.length/11;
      window.overviewAudit = () => {
        const m=R.camera.vpMat, eye=[...R.camera.eyePos];
        // Homogeneous bottom plane y+w=0, positive on the inside.
        const norm=Math.hypot(m[1]+m[3],m[5]+m[7],m[9]+m[11]);
        let minClearance=Infinity, minTowerSetback=Infinity, cold=0;
        for(let i=0;i<southData.length;i+=11) {
          const x=southData[i], y=southData[i+1], z=southData[i+2];
          const plane=x*(m[1]+m[3])+y*(m[5]+m[7])+z*(m[9]+m[11])+m[13]+m[15];
          minClearance=Math.min(minClearance,-plane/norm);
          if(y>3) minTowerSetback=Math.min(minTowerSetback,z-eye[2]);
          if(southData[i+6]<southData[i+7] || southData[i+7]<southData[i+8]) cold++;
        }
        const keys=['cleanStreets','bldgPlinths','instancedRubble','outskirts76m','outskirtsCuttableFull',
          'outskirtsCuttablePlinth','solidObstacles','streetPoles','po2Fence'].map(k=>'terrain:'+k);
        const totalStaticVerts=[...keys,'prop:streetWires','prop:streetProps256a'].reduce(
          (n,key)=>n+(R.cache._map.get(key)?.count||0),0)+R._buildings.reduce(
          (n,b)=>n+(b.isOutskirts?0:b.fullBuf.count),0);
        return {eye,minClearance,minTowerSetback,cold,southCount,totalStaticVerts,staticDrawCount:__staticDrawCount()};
      };
      const w=gl.drawingBufferWidth,h=gl.drawingBufferHeight;
      window.screenPoint=(x,y,z)=>{
        const m=R.camera.vpMat;
        const at=i=>x*m[i]+y*m[i+4]+z*m[i+8]+m[i+12];
        return [Math.round(w*(.5+.5*at(0)/at(3))),Math.round(h*(.5-.5*at(1)/at(3)))];
      };
      window.lumaAt=(pixels,x,y)=>{
        const i=4*((h-1-y)*w+x);
        return .2126*pixels[i]+.7152*pixels[i+1]+.0722*pixels[i+2];
      };
      // Compare actual framebuffer samples with just one range omitted. Keep
      // camera, gameplay, stencil, depth and the remainder of the pass intact.
      window.capturePass=(omit='')=>{
        const orig=gl.drawArrays, passes=[], rooms=[];
        const outer=R.cache._map.get('terrain:outskirts76m'), ew=R.cache._map.get('ov:enemyEwDome');
        const byBuffer=new Map(R._buildings.filter(b=>b.fullBuf && !b.isOutskirts).map(b=>[b.fullBuf.buf,b]));
        gl.drawArrays=function(mode,first,count) {
          const buffer=gl.getParameter(gl.ARRAY_BUFFER_BINDING);
          const name=buffer===R._smoke3dVbo?.buf?'smoke':buffer===ew?.buf?'ew':null;
          if(name) {
            passes.push({name,depthWrite:gl.getParameter(gl.DEPTH_WRITEMASK),blend:gl.isEnabled(gl.BLEND),count});
            if(omit===name) return;
          }
          const b=byBuffer.get(buffer);
          if(b && first>0 && first===b.facadeBuf.count) {
            rooms.push({gx:b.gx,gy:b.gy,first,count});
            if(omit==='walls') return;
          }
          if(omit==='south' && buffer===outer.buf && first===0 && count===outer.count) count-=southCount;
          return orig.call(this,mode,first,count);
        };
        try {
          draw();
          const pixels=new Uint8Array(w*h*4);
          gl.readPixels(0,0,w,h,gl.RGBA,gl.UNSIGNED_BYTE,pixels);
          return {pixels,passes,rooms,w,h};
        } finally { gl.drawArrays=orig; }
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

      // Verify exact state & rngSeed convergence with pure core Node-identical simulation
      const simS = B.createScenarioBattle({ scenarioId: 'bakhmut', rngSeed: 245 });
      simS.scenario = { ...simS.scenario, victoryCondition: { ...simS.scenario.victoryCondition, maxTurns: 20 } };
      for (let r = 0; r < 7 && !simS.over; r++) {
        for (const team of ['player', 'enemy']) {
          const pl = team === 'player';
          const plan = { difficulty: pl ? 'hard' : simS.aiDifficulty, doctrine: 'balanced', allowSatellite: pl };
          while (!simS.over) {
            const o = A.planNextTeamAction(simS, team, plan);
            if (!o || !A.applyTeamAction(simS, team, o)) break;
          }
          if (simS.over) break;
          B.endTeamTurn(simS, team);
          C.checkVictory(simS);
          if (simS.over) break;
          if (!pl) simS.turn++;
          simS.activeTeam = pl ? 'enemy' : 'player';
          ST.setPhase(simS, 0);
          B.startTeamTurn(simS, simS.activeTeam);
          C.checkVictory(simS);
          if (simS.over) break;
        }
      }
      const coreConvergenceExact =
        S.turn === simS.turn &&
        S.rngSeed === simS.rngSeed &&
        JSON.stringify(S.units.map((u) => [u.uid, u.x, u.y, u.hp, u.alive])) ===
          JSON.stringify(simS.units.map((u) => [u.uid, u.x, u.y, u.hp, u.alive]));

      const gpu = gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL);
      return {
        turn: S.turn,
        coldMs,
        entryMs,
        limit: S.scenario.victoryCondition.maxTurns,
        seed: S.rngSeed,
        coreConvergenceExact,
        gpu,
        team: S.activeTeam,
        over: S.over,
        uid: S.selectedUnitId,
        version
      };
    });
    assert.match(info.gpu, /Direct3D11/i);
    assert.equal(info.limit, 20);
    if (!info.over && !extra) {
      assert.equal(info.turn, rounds + 1);
      assert.equal(info.team, 'player');
    }
    return info;
  }

  // Warm up headless Chromium ANGLE D3D11 shader compiler once so direct URL Turn-8 entry measures true page boot + 7-round hydration
  await page.goto('http://127.0.0.1:' + port + '/?skipIntro=1&scenario=bakhmut&seed=1&autoTurns=0&maxTurns=20', { waitUntil: 'load', timeout: 30000 });
  if (errors.length) throw Error(errors.join('\n'));

  // ── 1) Direct URL Fast-Forward to Turn 8 (`seed=245&autoTurns=7&maxTurns=20`) + Capture #1 ──
  report.url = await launch(245, 7);
  console.log('1) Direct URL Turn 8 entry:', report.url);
  await page.evaluate(() => __measureFrames(10));
  report.hydration = await page.evaluate(() => {
    L.renderer.alignCamera3DToFullOverview(S, true);
    L.ui.updateHud(S, U);
    draw();
    const visible = (u) => u.alive && u.team === 'enemy' && V.visibleToPlayer(S, u);
    const hidden = S.units.filter((u) => u.alive && u.team === 'enemy' && !visible(u));
    const activeSmokeSet = new Set(S.smokeTiles.filter((t) => t.expiresTurn > S.turn && (t.turnsLeft ?? 1) > 0).map((t) => `${t.x},${t.y}`));
    const wreck67 = S.wrecks.find((w) => w.x === 6 && w.y === 7) || null;
    const wreck67Key = wreck67 ? (wreck67.id || `${wreck67.x},${wreck67.y}`) : null;
    const wreck67Render = wreck67Key ? R._lastRenderedWrecks?.get?.(wreck67Key) || null : null;
    const woundedAllies = S.units.filter((u) => u.alive && u.team === 'player' && u.typeId !== 'hq_bunker' && u.hp < u.maxHp);
    const entrenchedUnits = S.units.filter((u) => u.alive && u.entrenched);
    const visibleEwUnits = S.units.filter((u) => u.alive && u.ewActive && (u.team === 'player' || V.visibleToPlayer(S, u)));
    const hudTurnText = (document.querySelector('#hud6a-turn-status')?.innerText || '').trim();
    const hudTextAll = document.getElementById('hud-6a')?.innerText || '';
    return {
      hudTurnText,
      hudHasNaN: /\bNaN\b/i.test(hudTextAll),
      wrecksCount: S.wrecks.length,
      wreck67: wreck67 ? {
        id: wreck67.id,
        typeId: wreck67.typeId,
        x: wreck67.x,
        y: wreck67.y,
        turretOff: Boolean(wreck67.turretOff),
        renderedTurretOff: Boolean(wreck67Render?.turretOff),
        renderedNodes: wreck67Render?.nodes || 0
      } : null,
      activeWreckOrangeFlashCount: R._activeWreckOrangeGlowCount || 0,
      ewDomeCount: R._ewDomeCount || 0,
      visibleEwUnits: visibleEwUnits.map((u) => ({ uid: u.uid, team: u.team, x: u.x, y: u.y })),
      activeSmokeZonesState: activeSmokeSet.size,
      renderedSmokeZones3D: R._lastActiveSmokeZonesCount || 0,
      smokeTriangles3D: R._lastSmoke3dTriangles || 0,
      entrenchedCount: entrenchedUnits.length,
      entrenchedHydratedCount: entrenchedUnits.filter((u) => (R._unitEntrenchBlend.get(u.uid) ?? 0) >= 0.99).length,
      woundedPlayerSquadsCount: woundedAllies.length,
      visibleEnemiesCount: S.units.filter(visible).length,
      hiddenEnemiesCount: hidden.length,
      unspottedRenderedEnemies3DCount: hidden.filter((u) => (R._lastRenderedUnitMeta.get(u.uid)?.nodes || 0) > 0).length,
      unspottedMinimapEnemyDotsCount: Math.max(0, (L.ui._lastMinimapStats?.visibleEnemyDotsDrawn || 0) - S.units.filter(visible).length),
      staticDrawCount: __staticDrawCount()
    };
  });
  await page.evaluate(() => __measureFrames(4));
  await shot('midlate1_turn8_fastforward_hydrated_battlefield');
  const {controlPng, ...spatial} = await page.evaluate(() => {
    const full=overviewAudit();
    L.renderer.alignCamera3DToFront(S,true);
    draw();
    const front=overviewAudit();
    L.renderer.alignCamera3DToFullOverview(S,true);
    draw();
    const field=R._activeEwFields[0];
    const inside=t=>Math.hypot(t.x-field.x,t.y-field.y)<field.r;
    const tiles=S.smokeTiles.filter(t=>t.expiresTurn>S.turn);
    const originalOverlap=tiles.filter(inside).length;
    // At seed 245 smoke is in the west alley (x=0..1), the live EW
    // station is at x=10. Translate only the smoke input for the overlap
    // control, retaining the four-cell pattern and the same asphalt view.
    const overlap=tiles.map(t=>({...t,x:t.x+field.x,y:t.y+field.y-6}));
    const renderSmoke=R._renderVolumetricSmoke3D;
    const measure=points=>{
      const clear=capturePass('smoke'), lit=capturePass();
      let n=0,changed=0,sum=0,sq=0,delta=0;
      const seen=new Set();
      for(const tile of points) {
        const x=tile.x*2+1,z=tile.y*2+1;
        const [left,top]=screenPoint(x-.91,2.9,z-.7);
        const [right,bottom]=screenPoint(x+.91,.18,z+.7);
        for(let row=top;row<bottom;row++) for(let col=left;col<right;col++) {
          const k=row*lit.w+col;
          if(seen.has(k)) continue;
          seen.add(k); n++;
          const a=lumaAt(lit.pixels,col,row), b=lumaAt(clear.pixels,col,row);
          if(Math.abs(a-b)<5) continue;
          changed++; sum+=a; sq+=a*a; delta+=Math.abs(a-b);
        }
      }
      return {passes:lit.passes,n,changed,meanChange:delta/n,
        stdDev:changed ? Math.sqrt(Math.max(0,sq/changed-(sum/changed)**2)) : 0};
    };
    const original=measure(tiles);
    try {
      R._renderVolumetricSmoke3D=function(state,...args) {
        return renderSmoke.call(this,{...state,smokeTiles:overlap},...args);
      };
      const underDome=measure(overlap);
      return {full,front,field,originalOverlap,original,controlOverlap:overlap.filter(inside).length,
        controlRoadTiles:overlap.filter(t=>S.grid[t.y][t.x].type==='road').length,
        controlPng:R.gl.canvas.toDataURL('image/png').split(',')[1],
        underDome,smokeUnderEwLumaStdDev:underDome.stdDev};
    } finally { R._renderVolumetricSmoke3D=renderSmoke; }
  });
  report.spatial=spatial;
  fs.writeFileSync(path.join(REFS_DIR,'astra_midlate_ew_smoke_overlap_control_d3d11.png'),Buffer.from(controlPng,'base64'));
  console.log('Spatial audit',JSON.stringify(report.spatial));

  // ── 2a) Stationary Indoor Casualty Shrinkage (4->3->2->1 => 12->9->6->3 parts), Room Wall Clearance, Dual Cutaway & F-1 Grenade ──
  report.cqbAndGrenade = await page.evaluate(async () => {
    // (i) Seed 26 Turn 10: live overwatch intercept + Seed 26 Turn 9: room-to-room MG dual cutaway check
    restart(26, 9);
    const mvOrder = untilOrder('move', 10);
    const mvRes = A.applyTeamAction(S, 'player', mvOrder);
    L._playStepEffects(mvRes);
    draw();
    const overwatchTriggeredCount = mvRes?.overwatchEvents?.length || 0;
    const overwatchSpentFlags = (mvRes?.overwatchEvents || []).map((e) => Boolean(at(e.watcherId)?.overwatchUsedThisTurn));
    await __measureFrames(16);

    restart(26, 8);
    const cqbMgOrder = untilOrder('attack', 6, 'mg');
    const cqbShooter = at(cqbMgOrder.unitId);
    const cqbTarget = at(cqbMgOrder.targetId);
    let closedRoofInteriorHitsCount = 0;
    L._playCommanderOrder(S, cqbMgOrder);
    draw();
    await __measureFrames(12);
    if (S.grid[cqbShooter.y]?.[cqbShooter.x]?.buildingId && !R.getBuildingCutRec(cqbShooter.x, cqbShooter.y)?.wantCut) {
      closedRoofInteriorHitsCount++;
    }
    if (S.grid[cqbTarget.y]?.[cqbTarget.x]?.buildingId && !R.getBuildingCutRec(cqbTarget.x, cqbTarget.y)?.wantCut) {
      closedRoofInteriorHitsCount++;
    }

    // (ii) Seed 58 Turn 7: Stationary indoor squad casualty shrinkage (4 -> 3 -> 2 -> 1 => 12 -> 9 -> 6 -> 3 soldier sub-meshes)
    //      testing BOTH _unitWorldMatsCache and fused-VBO uFast frames + strict >= 0.26 m inner room wall clearance!
    restart(58, 6);
    draw();
    // An eastern 3x2 ruin is drawn as two row meshes. Use all grid picks
    // belonging to those meshes, including the sealed western bays.
    const clusters=new Map();
    for(const b of R._buildings) {
      if(b.isOutskirts) continue;
      if(!clusters.has(b.componentId)) clusters.set(b.componentId,{bays:[],xs:new Set(),ys:new Set()});
      clusters.get(b.componentId).bays.push(b);
    }
    for(let y=0;y<S.height;y++) for(let x=0;x<S.width;x++) {
      const b=R.getBuildingCutRec(x,y);
      if(!b || b.isOutskirts) continue;
      const group=clusters.get(b.componentId);
      group.xs.add(x); group.ys.add(y);
    }
    const narrow=[];
    for(const {bays,xs,ys} of clusters.values()) {
      const cols=xs.size, rows=ys.size;
      if(Math.min(cols,rows)!==1) continue;
      let maxY=0,cold=0,balconies=0,floors=0;
      for(const b of bays) {
        const a=b.rawFullData;
        floors=Math.max(floors,b.facadeSpec.floors);
        balconies+=b.facadeSpec.balconies1464Count||0;
        for(let i=0;i<a.length;i+=11) {
          maxY=Math.max(maxY,a[i+1]+b.wy);
          if(a[i+6]<a[i+7] || a[i+7]<a[i+8]) cold++;
        }
      }
      narrow.push({cols,rows,maxY,cold,balconies,floors});
    }
    const grenMove = untilOrder('move', 3, 'grenade');
    A.applyTeamAction(S, 'player', grenMove);
    const grenShot = untilOrder('attack', 3, 'grenade');
    const uIndoor = at(3); // ass inside (1, 8)
    const origIndoorHp = uIndoor.hp;
    const vTarget = at(grenShot.targetId); // enemy ass inside (1, 6)
    R.openBuildingCutAtTile(S, uIndoor.x, uIndoor.y, 20000);
    R.openBuildingCutAtTile(S, vTarget.x, vTarget.y, 20000);
    // Keep uIndoor unselected in Overview first and wait > 0.75s post-stop settle so _unitWorldMatsCache & uFast fused VBO engage!
    S.selectedUnitId = null;
    L.renderer.alignCamera3DToFullOverview(S, true);
    await __measureFrames(56);
    for (let wPass = 0; wPass < 4; wPass++) draw();

    const roomBounds = T.getRoomInteriorBounds3D(S, uIndoor.x, uIndoor.y);
    const hpSteps = [75, 56, 37, 18]; // 100%, 74.7%, 49.3%, 24.0% of maxHp=75 -> 4, 3, 2, 1 soldiers => 12, 9, 6, 3 submeshes
    const casualtySteps = [];
    let staleDeadSoldierMeshesCount = 0;
    let minSoldierWallInnerClearanceM = Infinity;
    const fusedBeforeLoop = Boolean(R._unitWorldMatsCache?.get?.(uIndoor.uid)?.fusedReady);

    for (let si = 0; si < hpSteps.length; si++) {
      const wantSoldiers = 4 - si;
      uIndoor.hp = hpSteps[si];
      // Do NOT move uIndoor and do NOT manually clear cache — renderer's own HP-keyed cache/uFast path MUST react immediately!
      for (let pass = 0; pass < 4; pass++) draw();
      const meta = R._lastRenderedUnitMeta.get(uIndoor.uid);
      const cacheEntry = R._unitWorldMatsCache?.get?.(uIndoor.uid);
      const rig = cacheEntry?.rigRef;
      const mats = cacheEntry?.mats;
      let rigSubmeshParts = 0;
      if (rig && mats) {
        const visCnt = R.getVisibleSquadSoldierCount(uIndoor.hp, uIndoor.maxHp);
        for (let ni = 0; ni < rig.nodes.length; ni++) {
          const nd = rig.nodes[ni];
          if (!nd || nd.soldierIdx < 0 || nd.soldierIdx >= visCnt) continue;
          if (nd.submeshPart && nd.vertices?.length > 0) {
            rigSubmeshParts++;
          }
          if (roomBounds && (nd.submeshPart === 'torso' || nd.animRole === 'squad_soldier')) {
            const m = mats[ni];
            const wx = m[12], wz = m[14];
            const clr = Math.min(
              wx - roomBounds.minX,
              roomBounds.maxX - wx,
              wz - roomBounds.minZ,
              roomBounds.maxZ - wz
            );
            if (clr < minSoldierWallInnerClearanceM) minSoldierWallInnerClearanceM = clr;
          }
        }
      }
      const visSoldiersNow = meta?.visibleSoldiers ?? -1;
      const renderedSubmeshesNow = meta?.nodes ?? -1;
      const soldierBodyMeshes = renderedSubmeshesNow === rigSubmeshParts ? renderedSubmeshesNow : -1;
      if (visSoldiersNow !== wantSoldiers || soldierBodyMeshes !== wantSoldiers * 3) {
        staleDeadSoldierMeshesCount++;
      }
      casualtySteps.push({
        hp: hpSteps[si],
        expectedSoldiers: wantSoldiers,
        visibleSoldiers: visSoldiersNow,
        soldierBodyMeshes,
        fusedReady: Boolean(cacheEntry?.fusedReady)
      });
    }
    uIndoor.hp = origIndoorHp;
    select(uIndoor.uid);
    closeUp(1.5, 7.2, 9.8, 0.76);
    draw();

    // (iii) Ambush glow extinguish check + live F-1 grenade throw across doorways (`(1,8) -> (1,6)`):
    //       verify ghostAmbushGlowCount === 0, closedRoofInteriorHitsCount === 0, uiCoreHpMismatchCount === 0,
    //       grenadeMaxScreenAreaRatio <= 0.012, maxSimultaneousToastsPerCell === 1!
    Object.assign(vTarget, {
      hp: vTarget.maxHp,
      alive: true,
      entrenched: true,
      overwatchUsedThisTurn: false,
      spotted: false,
      ambushRevealed: false,
      suppressed: false,
      status: 'combat_ready',
      ammo: 3
    });
    S.fog.player[vTarget.y][vTarget.x] = 0;
    U.squadCamActive = true;
    R.enterSquadCam(S, uIndoor.uid, U);
    await __measureFrames(40);
    R.setSquadCamContinuousYaw(Math.PI / 2);
    await __measureFrames(6);
    const hasAmbushNow = () => R.hasActiveAmbushFacadeAt(vTarget.x, vTarget.y);
    const ambushSignsNow = () => R.getActiveAmbushFacadeAnchors(S)?.filter((a) => a.active && a.uid === vTarget.uid).length || 0;
    let ghostAmbushGlowCount = 0;
    vTarget.overwatchUsedThisTurn = true; draw();
    if (hasAmbushNow() || ambushSignsNow() > 0) ghostAmbushGlowCount++;
    vTarget.overwatchUsedThisTurn = false; draw();
    vTarget.alive = false; vTarget.hp = 0; draw();
    if (hasAmbushNow() || ambushSignsNow() > 0 || (L.renderer._ambushSignsDrawn || 0) > 0) ghostAmbushGlowCount++;
    vTarget.alive = true; vTarget.hp = vTarget.maxHp;
    L.exitSquadCam(true, { silent: true });
    closeUp(1.5, 7.2, 10.2, 0.74);
    R.openBuildingCutAtTile(S, uIndoor.x, uIndoor.y, 20000);
    R.openBuildingCutAtTile(S, vTarget.x, vTarget.y, 20000);
    await __measureFrames(10);

    const hpBeforeGrenade = vTarget.hp;
    const startGrenFrames = R._stage516cTelemetry?.grenadeFlightFramesChecked || 0;
    if (R._stage516cTelemetry) R._stage516cTelemetry.maxGrenadeScreenAreaPct = 0;
    L.renderer.floatingTexts.length = 0;

    // Execute via commander order pipeline (_playCommanderOrder -> confirmCombat(grenShot)) to verify 0 double F-1 bonus!
    L._playCommanderOrder(S, grenShot);
    const hpAfterCore = vTarget.hp;
    const expectedDmgCore = hpBeforeGrenade - hpAfterCore;

    let maxSimultaneousToastsPerCell = 0;
    let observedDamageToastText = null;
    let toastCapturedFrame = false;
    for (let f = 0; f < 130; f++) {
      await new Promise(requestAnimationFrame);
      const maxCellNow = __maxToastsPerCellNow();
      if (maxCellNow > maxSimultaneousToastsPerCell) maxSimultaneousToastsPerCell = maxCellNow;
      for (const ft of (L.renderer.floatingTexts || [])) {
        if (!ft || (ft.delay || 0) > 0 || (ft.elapsed || 0) >= (ft.duration || 1400)) continue;
        if (Math.round(ft.gx ?? ft.x) === vTarget.x && Math.round(ft.gy ?? ft.y) === vTarget.y && /-\d+\s*(ОЗ|HP)/i.test(ft.text || '')) {
          observedDamageToastText = ft.text;
          if (!toastCapturedFrame && !U.visualHpOverrides?.has(vTarget.uid) && (ft.elapsed || 0) >= 80) {
            toastCapturedFrame = true;
            break;
          }
        }
      }
      if (toastCapturedFrame) break;
    }

    if (!R.getBuildingCutRec(uIndoor.x, uIndoor.y)?.wantCut || (R.getBuildingCutawayFactor(uIndoor.x, uIndoor.y) || 0) < 0.85) {
      closedRoofInteriorHitsCount++;
    }
    if (!R.getBuildingCutRec(vTarget.x, vTarget.y)?.wantCut || (R.getBuildingCutawayFactor(vTarget.x, vTarget.y) || 0) < 0.85) {
      closedRoofInteriorHitsCount++;
    }
    if (hasAmbushNow() || ambushSignsNow() > 0) ghostAmbushGlowCount++;

    let uiCoreHpMismatchCount = 0;
    const mDmg = String(observedDamageToastText || '').match(/-(\d+)\s*(?:ОЗ|HP)/i);
    const uiReportedDmg = mDmg ? Number(mDmg[1]) : NaN;
    if (!Number.isFinite(uiReportedDmg) || uiReportedDmg !== expectedDmgCore) {
      uiCoreHpMismatchCount++;
    }
    // Also check enemy target inspector / badge HP if selected/hovered matches vTarget.hp
    const vMetaAfter = R._lastRenderedUnitMeta.get(vTarget.uid);
    const expectedEnemyVisSoldiers = R.getVisibleSquadSoldierCount(vTarget.hp, vTarget.maxHp);
    if (vTarget.alive && vMetaAfter && vMetaAfter.visibleSoldiers !== expectedEnemyVisSoldiers) {
      staleDeadSoldierMeshesCount++;
    }

    const grenadeSamples = (R._stage516cTelemetry?.grenadeFlightFramesChecked || 0) - startGrenFrames;
    const grenadeMaxScreenAreaRatio = +((R._stage516cTelemetry?.maxGrenadeScreenAreaPct || 0) / 100).toFixed(5);

    return {
      narrow,
      overwatchTriggeredCount,
      overwatchSpentFlags,
      fusedBeforeLoop,
      casualtySteps,
      staleDeadSoldierMeshesCount,
      minSoldierWallInnerClearanceM: Number.isFinite(minSoldierWallInnerClearanceM) ? +minSoldierWallInnerClearanceM.toFixed(4) : 0,
      closedRoofInteriorHitsCount,
      ghostAmbushGlowCount,
      hpBeforeGrenade,
      hpAfterCore,
      expectedDmgCore,
      observedDamageToastText,
      uiReportedDmg,
      uiCoreHpMismatchCount,
      grenadeSamples,
      grenadeMaxScreenAreaRatio,
      maxSimultaneousToastsPerCell
    };
  });
  await shot('midlate2_cqb_room_to_room_casualties_and_grenade');

  // ── 2b) ПОДВОЗ (seed=26 Turn 6 natural mor ammo=0/3), Indoor АПТЕЧКА (seed=58 Turn 10), and Urban Alley РПГ-7 vs Armor (seed=58 Turn 5) + Capture #3 ──
  report.supportAndRpg = await page.evaluate(async () => {
    // (i) Seed 26 Turn 6 (`autoTurns=5`): Mortar u11 naturally has spent ammo (`0 / 3`); deliver ПОДВОЗ via real HUD toggleHqMode('hq_resupply') + roster click
    restart(26, 5);
    const mor = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'mor');
    const morMaxAmmo = mor.maxAmmo ?? CFG.UNIT_TYPES.mor.ammo;
    if ((mor.ammo ?? 0) >= morMaxAmmo) {
      mor.ammo = Math.max(0, morMaxAmmo - 2);
    }
    if (S.hqSupport?.player?.hq_resupply) {
      S.hqSupport.player.hq_resupply.cooldownLeft = 0;
      S.hqSupport.player.hq_resupply.usedThisTurn = false;
    }
    select(mor.uid);
    const morAmmoBefore = mor.ammo;
    const bcBeforeResupply = document.getElementById('hud6a-bc')?.innerText || '';
    L.toggleHqMode('hq_resupply');
    L.selectUnitById(mor.uid, { fromSquadStrip: true });
    select(mor.uid);
    draw();
    const morAmmoAfter = mor.ammo;
    const bcAfterResupply = document.getElementById('hud6a-bc')?.innerText || '';
    const resupplyHasNaN = /\bNaN\b/i.test(bcBeforeResupply + ' ' + bcAfterResupply);

    // (ii) Seed 58 Turn 10: Wounded indoor ШТ-1 (u3@1,8, hp=34/75) uses АПТЕЧКА inside room
    restart(58, 9);
    const medOrder = untilOrder('ability', 3, 'medkit');
    const uMed = at(3);
    select(uMed.uid);
    draw();
    const hpBeforeMed = uMed.hp;
    const medkitsBefore = uMed.bandageCharges;
    const medBtnTextBefore = (document.getElementById('hud6a-medkit')?.innerText || '').replace(/\s+/g, ' ').trim();
    const soldiersBeforeMed = R._lastRenderedUnitMeta.get(uMed.uid)?.visibleSoldiers ?? 0;
    L._playCommanderOrder(S, medOrder);
    select(uMed.uid);
    draw();
    const hpAfterMed = uMed.hp;
    const medkitsAfter = uMed.bandageCharges;
    const medBtnTextAfter = (document.getElementById('hud6a-medkit')?.innerText || '').replace(/\s+/g, ' ').trim();
    const soldiersAfterMed = R._lastRenderedUnitMeta.get(uMed.uid)?.visibleSoldiers ?? 0;
    const bcAfterMed = document.getElementById('hud6a-bc')?.innerText || '';
    const medkitHasNaN = /\bNaN\b/i.test(bcAfterMed);

    // (iii) Seed 58 Turn 5: ШТ-1 (u3@1,9) fires РПГ-7 into enemy tank u26(tnk@0,8) in the west alley clinch!
    restart(58, 4);
    const rpgOrder = untilOrder('attack', 3, 'rpg');
    const uRpg = at(3);
    const tnkEnemy = at(rpgOrder.targetId);
    const rpgAmmoBefore = uRpg.rpgAmmo;
    const tnkHpBefore = tnkEnemy.hp;
    // Verify per-weapon empty ammo disable BEFORE spending turn attack: RPG=0/2 disables ONLY #hud6a-w-rpg while MG/Grenade stay enabled!
    uRpg.rpgAmmo = 0;
    if (U.assaultSpecialAmmo) U.assaultSpecialAmmo.set(uRpg.uid, { grenade: uRpg.grenadeAmmo ?? 2, rpg: 0 });
    select(uRpg.uid);
    const rpgBtnPre = document.getElementById('hud6a-w-rpg');
    const grenBtnPre = document.getElementById('hud6a-w-grenade');
    const mgBtnPre = document.getElementById('hud6a-w-mg');
    const preFireDepletedRpgDisabled = Boolean(
      rpgBtnPre && (rpgBtnPre.disabled || rpgBtnPre.classList.contains('is-disabled') || rpgBtnPre.getAttribute('aria-disabled') === 'true')
    );
    const nonEmptyWeaponsStayEnabled = Boolean(
      mgBtnPre && !mgBtnPre.disabled && !mgBtnPre.classList.contains('is-disabled') && mgBtnPre.getAttribute('aria-disabled') !== 'true' &&
      grenBtnPre && !grenBtnPre.disabled && !grenBtnPre.classList.contains('is-disabled') && grenBtnPre.getAttribute('aria-disabled') !== 'true'
    );
    uRpg.rpgAmmo = rpgAmmoBefore;
    if (U.assaultSpecialAmmo) U.assaultSpecialAmmo.set(uRpg.uid, { grenade: uRpg.grenadeAmmo ?? 2, rpg: rpgAmmoBefore });
    select(uRpg.uid);
    R.openBuildingCutAtTile(S, uRpg.x, uRpg.y, 20000);
    closeUp(1.2, 8.4, 10.4, 0.72);
    await __measureFrames(10);
    L.renderer.floatingTexts.length = 0;
    L._playCommanderOrder(S, rpgOrder);

    let maxToastCellRpg = 0;
    for (let f = 0; f < 90; f++) {
      await new Promise(requestAnimationFrame);
      const mc = __maxToastsPerCellNow();
      if (mc > maxToastCellRpg) maxToastCellRpg = mc;
      const hasToast = (L.renderer.floatingTexts || []).some(
        (ft) => ft && (ft.delay || 0) <= 0 && (ft.elapsed || 0) >= 60 && (ft.elapsed || 0) < (ft.duration || 1400)
      );
      if (hasToast && !U.visualHpOverrides?.has(tnkEnemy.uid)) break;
    }
    select(uRpg.uid);
    draw();
    const bcRpgText = document.getElementById('hud6a-bc')?.innerText || '';
    const rpgBtn = document.getElementById('hud6a-w-rpg');
    const rpgCardVal = rpgBtn?.innerText || '';
    const medCardVal = document.getElementById('hud6a-medkit')?.innerText || '';
    const podvozCardVal = document.getElementById('hud6a-hq-sup')?.innerText || '';
    const rpgDepletedDisabled = Boolean(
      preFireDepletedRpgDisabled &&
      rpgBtn && (rpgBtn.disabled || rpgBtn.classList.contains('is-disabled') || rpgBtn.getAttribute('aria-disabled') === 'true')
    );

    return {
      resupply: {
        unitId: mor.uid,
        ammoBefore: morAmmoBefore,
        ammoAfter: morAmmoAfter,
        maxAmmo: morMaxAmmo,
        hasNaN: resupplyHasNaN
      },
      medkit: {
        unitId: uMed.uid,
        inBuilding: Boolean(S.grid[uMed.y]?.[uMed.x]?.buildingId),
        hpBefore: hpBeforeMed,
        hpAfter: hpAfterMed,
        medkitsBefore,
        medkitsAfter,
        medBtnTextBefore,
        medBtnTextAfter,
        soldiersBefore: soldiersBeforeMed,
        soldiersAfter: soldiersAfterMed,
        hasNaN: medkitHasNaN
      },
      rpg: {
        attackerId: uRpg.uid,
        targetId: tnkEnemy.uid,
        rpgAmmoBefore,
        rpgAmmoAfter: uRpg.rpgAmmo,
        tnkHpBefore,
        tnkHpAfter: tnkEnemy.hp,
        tnkKilled: !tnkEnemy.alive,
        maxToastCellRpg,
        rpgCardVal: rpgCardVal.replace(/\s+/g, ' ').trim(),
        medCardVal: medCardVal.replace(/\s+/g, ' ').trim(),
        podvozCardVal: podvozCardVal.replace(/\s+/g, ' ').trim(),
        rpgDepletedDisabled,
        nonEmptyWeaponsStayEnabled,
        bcHasNaN: /\bNaN\b/i.test(bcRpgText)
      }
    };
  });
  await shot('midlate3_alley_rpg_vs_armor_and_resupply_hud');

  // ── 3) SquadCam Indoor Doorway Sweep on Turns 10..14 (seed=113) + Capture #4 ──
  report.squadCamSweep = await page.evaluate(async () => {
    let squadCamDeadWallCount = 0;
    let squadCamWallClipCount = 0;
    let unitsVisitedTotal = 0;
    let indoorUnitsVisited = 0;
    const indoorSamples = [];

    const settleSquadCam = async (u, inBldg) => {
      if (inBldg) R.openBuildingCutAtTile(S, u.x, u.y, 12000);
      for (let f = 0; f < 64; f++) {
        await new Promise(requestAnimationFrame);
        const scNow = R._squadCam;
        const glideDone = scNow && scNow.phase === 'active' &&
          !((scNow.switchDurationMs || 0) > 0 && (scNow.switchElapsedMs || 0) < scNow.switchDurationMs);
        const cutDone = !inBldg || (R.getBuildingCutawayFactor(u.x, u.y) || 0) >= 0.90;
        if (glideDone && cutDone && f >= 6) break;
      }
      await __measureFrames(4);
      draw();
    };

    for (const rounds of [9, 11, 13]) { // Turns 10, 12, 14
      restart(113, rounds);
      await __measureFrames(6);
      const liveAllies = S.units.filter((u) => u.alive && u.team === 'player' && u.typeId !== 'hq_bunker' && u.embarkedInId == null);
      for (const u of liveAllies) {
        unitsVisitedTotal++;
        select(u.uid);
        U.squadCamActive = true;
        R._squadCamWallClipFrames = 0;
        const inBldg = Boolean(S.grid[u.y]?.[u.x]?.buildingId);
        R.enterSquadCam(S, u.uid, U, { transitionMs: 0 });
        await settleSquadCam(u, inBldg);

        const sc = R._squadCam;
        const yaw = sc?.curForwardYaw ?? 0;
        const deadWall = R._isSquadCamYawFacingDeadWall(S, u, yaw);
        if (deadWall) squadCamDeadWallCount++;

        // Verify camera eye is never buried inside uncut solid masonry
        const [ex, ey, ez] = R.camera.eyePos;
        const egx = Math.floor(ex / 2.0), egy = Math.floor(ez / 2.0);
        const eyeInSolidUncutBldg = Boolean(
          S.grid[egy]?.[egx]?.buildingId &&
          (R.getBuildingCutawayFactor(egx, egy) || 0) < 0.5 &&
          ey < 2.2
        );
        if ((R._squadCamWallClipFrames || 0) > 0 || eyeInSolidUncutBldg) {
          squadCamWallClipCount++;
        }

        if (inBldg) {
          indoorUnitsVisited++;
          const room = T.getRoomInteriorBounds3D(S, u.x, u.y);
          if(!sc.interiorRoom || Math.min(ex-room.minX,room.maxX-ex,ez-room.minZ,room.maxZ-ez)<.12) {
            squadCamWallClipCount++;
          }
          const side = ['E', 'N', 'W', 'S'][(Math.round((yaw * 2) / Math.PI) % 4 + 4) % 4];
          const hasDoorwayOnSide = Boolean(room?.doors?.[side]);
          if (!hasDoorwayOnSide) squadCamDeadWallCount++;
          indoorSamples.push({
            turn: S.turn,
            uid: u.uid,
            typeId: u.typeId,
            cell: [u.x, u.y],
            facingSide: side,
            hasDoorwayOnSide,
            deadWall,
            eye: [+ex.toFixed(3), +ey.toFixed(3), +ez.toFixed(3)]
          });
        }
      }
    }

    // Frame Turn 14 indoor 1st-floor squad ШТ-1 (u3@1,9) in SquadCam settled at 1.15m room height looking out through doorway 1,9,S!
    const heroIndoor = S.units.find((u) => u.alive && u.team === 'player' && S.grid[u.y]?.[u.x]?.buildingId && u.typeId === 'ass')
      || S.units.find((u) => u.alive && u.team === 'player' && S.grid[u.y]?.[u.x]?.buildingId);
    select(heroIndoor.uid);
    U.squadCamActive = true;
    R.enterSquadCam(S, heroIndoor.uid, U, { transitionMs: 0 });
    await settleSquadCam(heroIndoor, true);

    const eyeBeforeHover = [...R.camera.eyePos];
    window.__sqCamEyeRef = eyeBeforeHover;
    return {
      unitsVisitedTotal,
      indoorUnitsVisited,
      squadCamDeadWallCount,
      squadCamWallClipCount,
      heroIndoorUid: heroIndoor.uid,
      heroIndoorCell: [heroIndoor.x, heroIndoor.y],
      indoorSamples
    };
  });
  await page.mouse.move(680, 540);
  await page.mouse.move(1180, 560, { steps: 10 });
  const squadCamHoverDrift = await page.evaluate(() => {
    const e0 = window.__sqCamEyeRef;
    return +Math.hypot(...R.camera.eyePos.map((v, i) => v - e0[i])).toFixed(6);
  });
  report.squadCamSweep.squadCamHoverEyeDrift = squadCamHoverDrift;
  await shot('midlate4_turn14_squadcam_indoor_doorway_framing');
  report.doorway=await page.evaluate(()=>{
    const room=T.getRoomInteriorBounds3D(S,1,9), door=room.doors.S;
    const bare=capturePass('walls'), empty=capturePass('south'), frame=capturePass();
    const bay=frame.rooms.find(r=>r.gx===1 && r.gy===9);
    if(!bay) throw Error('No first-floor range rendered for (1,9)');
    const b=R.getBuildingCutRec(1,9), data=b.rawFullData;
    const edgeL=door.wx-door.width/2, edgeR=door.wx+door.width/2;
    const wall=room.walls.find(s=>s.gaps.includes(door));
    const near=wall.axis-wall.depth/2;
    let height=0,lintel=Infinity,blocked=0,left=0,right=0;
    for(let i=bay.first*11;i<(bay.first+bay.count)*11;i+=33) {
      const xyz=k=>[0,11,22].map(j=>data[i+j+k]+[b.wx,-room.floorY,b.wz][k]);
      const xs=xyz(0),ys=xyz(1),zs=xyz(2);
      const top=Math.max(...ys),bottom=Math.min(...ys);
      height=Math.max(height,top);
      if(Math.max(...zs)<near+.001 || Math.min(...zs)>door.wz-.001) continue;
      if(top>2 && bottom<.02) {
        if(xs.every(x=>Math.abs(x-edgeL)<.001)) left++;
        if(xs.every(x=>Math.abs(x-edgeR)<.001)) right++;
      }
      if(Math.min(...xs)>=edgeR-.001 || Math.max(...xs)<=edgeL+.001 || top<.02) continue;
      if(bottom<2.02) blocked++;
      else lintel=Math.min(lintel,bottom);
    }
    const [ex,ey,ez]=R.camera.eyePos;
    const [cx,cy]=screenPoint(ex,ey,door.wz);
    const [x0]=screenPoint(edgeR,ey,near),[x1]=screenPoint(edgeL,ey,near);
    const [,header]=screenPoint(ex,room.floorY+2.06,door.wz);
    const [,sky]=screenPoint(ex,11,63),[,rail]=screenPoint(ex,1.5,45);
    const diff=(against,x,y)=>Math.abs(lumaAt(frame.pixels,x,y)-lumaAt(against.pixels,x,y));
    const wallRatio=(a,b,c,d)=>{
      let n=0,hit=0;
      for(let x=a;x<b;x++) for(let y=c;y<d;y++) {
        if(x<0 || y<0 || x>=frame.w || y>=frame.h) continue;
        n++;
        const k=4*((frame.h-1-y)*frame.w+x);
        const colourDelta=Math.max(...[0,1,2].map(c=>Math.abs(frame.pixels[k+c]-bare.pixels[k+c])));
        if(colourDelta>5) hit++;
      }
      return hit/Math.max(1,n);
    };
    const jambLeft=wallRatio(x0-65,x0-4,header+30,cy-80);
    const jambRight=wallRatio(x1+4,x1+65,header+30,cy-80);
    const headRatio=wallRatio(cx-110,cx+110,5,header-5);
    const openingOcclusion=wallRatio(cx-85,cx+85,sky,rail+25);
    let n=0,black=0,alleyBlueCyanPixels=0,silhouette=0,haze=0,whiteRun=0;
    for(let y=sky;y<rail;y++) {
      for(let x=cx-146;x<cx+146;x++) {
        const i=4*((frame.h-1-y)*frame.w+x);
        const r=frame.pixels[i],g=frame.pixels[i+1],b=frame.pixels[i+2];
        const luma=lumaAt(frame.pixels,x,y);
        n++;
        if(luma<6) black++;
        if(b>=34 && b-r>=14 && g-r>=5 && b-g>=3) alleyBlueCyanPixels++;
        if(diff(empty,x,y)>6) silhouette++;
        else if(luma>42) haze++;
      }
    }
    for(let y=cy+30;y<frame.h-115;y++) {
      let run=0;
      for(let x=cx-440;x<cx+280;x++) {
        run=lumaAt(frame.pixels,x,y)>172?run+1:0;
        whiteRun=Math.max(whiteRun,run);
      }
    }
    return {height,lintel,left,right,blocked,eye:[ex,ey,ez],viewport:[frame.w,frame.h],
      x0,x1,header,sky,rail,jambLeft,jambRight,headRatio,openingOcclusion,
      n,blackRatio:black/n,alleyBlueCyanPixels,silhouette,haze,whiteRun,activeFrame:R._lastActiveUnitWhiteFrame.active};
  });
  console.log('Doorway audit',JSON.stringify(report.doorway));

  // ── 4) Continuous Live АВТОБОЙ Soak through Turn 16 + Leak, Hover & Performance Gate ──
  report.enduranceTurn16 = await page.evaluate(async () => {
    L.exitSquadCam(true, { silent: true });
    restart(113, 12); // Start at Turn 13 player turn and run continuous АВТОБОЙ across Turns 13 -> 14 -> 15 -> 16!
    await __measureFrames(10);

    L.setAutoBattleSpeed(4);
    L.toggleAutoBattle();

    let maxToastPerCellDuringAuto = 0;
    const t0 = performance.now();
    while (performance.now() - t0 < 75000) {
      await new Promise(requestAnimationFrame);
      const mc = __maxToastsPerCellNow();
      if (mc > maxToastPerCellDuringAuto) maxToastPerCellDuringAuto = mc;
      if (S.over || (S.turn >= 16 && S.activeTeam === 'player' && !L.aiRunning && !L._endTurnInFlight)) {
        break;
      }
    }
    L.stopAutoBattleWithCleanReturn();

    // Let all active projectiles, marches, and transient toasts expire naturally
    const settleDeadline = performance.now() + 3600;
    while (performance.now() < settleDeadline) {
      await new Promise(requestAnimationFrame);
      const activeFloats = (L.renderer?.floatingTexts || []).length;
      const toastVisible = Boolean(
        document.getElementById('click-feedback-toast') &&
        !document.getElementById('click-feedback-toast').classList.contains('hidden')
      );
      if (!L.isVisualBusy?.() && activeFloats === 0 && !toastVisible) break;
    }

    L.renderer.alignCamera3DToFullOverview(S, true);
    L.ui.hideClickFeedback?.();
    await __measureFrames(14);

    // Instrument static VBO writes & camera eye drift during pointer hover on Turn 16 battlefield
    const gl = R.gl;
    const eye0 = [...R.camera.eyePos];
    const staticBuffers = new Set(
      [...R.cache._map]
        .filter(([k]) => /^(bldg:|terrain:|prop:)/.test(k) && k !== 'terrain:grid')
        .map(([, v]) => v.buf)
    );
    let hoverStaticWrites = 0;
    const savedGl = {};
    for (const k of ['bufferData', 'bufferSubData']) {
      savedGl[k] = gl[k];
      gl[k] = function (...args) {
        if (staticBuffers.has(gl.getParameter(gl.ARRAY_BUFFER_BINDING))) hoverStaticWrites++;
        return savedGl[k].apply(this, args);
      };
    }
    window.__finishTurn16Hover = () => {
      Object.assign(gl, savedGl);
      return {
        hoverStaticWrites,
        hoverEyeDrift: +Math.hypot(...R.camera.eyePos.map((v, i) => v - eye0[i])).toFixed(6)
      };
    };

    return {
      turnReached: S.turn,
      matchOver: Boolean(S.over),
      autoOrdersExecuted: L._autoBattleTelemetry?.orders?.length || 0,
      maxToastPerCellDuringAuto
    };
  });

  await page.mouse.move(720, 620);
  await page.mouse.move(1190, 590, { steps: 14 });
  await page.mouse.move(940, 820, { steps: 8 });

  const turn16Final = await page.evaluate(async () => {
    const hover = window.__finishTurn16Hover();
    const perfTurn16 = await __measureFrames(90);
    const staticDrawCount = __staticDrawCount();
    const fusedVboStats = R.getFusedUnitVboStats();
    const expiredFloats = (L.renderer?.floatingTexts || []).filter((ft) => !ft || (ft.elapsed || 0) >= (ft.duration || 1400)).length;
    const toastEl = document.getElementById('click-feedback-toast');
    const stuckClickToast = Boolean(toastEl && !toastEl.classList.contains('hidden') && toastEl.offsetWidth > 0) ? 1 : 0;
    const orphanDomToastsCount = expiredFloats + stuckClickToast;
    const hudHasNaN = /\bNaN\b/i.test(document.getElementById('hud-6a')?.innerText || '');

    return {
      ...hover,
      perfTurn16,
      staticDrawCount,
      fusedVboStats,
      orphanDomToastsCount,
      hudHasNaN
    };
  });
  Object.assign(report.enduranceTurn16, turn16Final);

  report.summary = {
    buildVersion: report.url.version,
    coldStartMs: report.url.coldMs,
    turn8ExactSeed: report.url.seed,
    turn8Hud: report.hydration.hudTurnText,
    wreck67TurretOff: Boolean(report.hydration.wreck67?.renderedTurretOff),
    smokeZonesTurn8: report.hydration.renderedSmokeZones3D,
    originalSmokeTilesUnderEw: report.spatial.originalOverlap,
    controlSmokeTilesUnderEw: report.spatial.controlOverlap,
    smokeUnderEwLumaStdDev: report.spatial.smokeUnderEwLumaStdDev,
    southernHorizonBlackRatio: report.doorway.blackRatio,
    southernDistrictVerts: report.spatial.full.southCount,
    roomWallHeight: report.doorway.height,
    doorwayClearHeight: report.doorway.lintel,
    ewDomesTurn8: report.hydration.ewDomeCount,
    unspottedRenderedEnemies3DCount: report.hydration.unspottedRenderedEnemies3DCount,
    unspottedMinimapEnemyDotsCount: report.hydration.unspottedMinimapEnemyDotsCount,
    staleDeadSoldierMeshesCount: report.cqbAndGrenade.staleDeadSoldierMeshesCount,
    minSoldierWallInnerClearanceM: report.cqbAndGrenade.minSoldierWallInnerClearanceM,
    closedRoofInteriorHitsCount: report.cqbAndGrenade.closedRoofInteriorHitsCount,
    ghostAmbushGlowCount: report.cqbAndGrenade.ghostAmbushGlowCount,
    uiCoreHpMismatchCount: report.cqbAndGrenade.uiCoreHpMismatchCount,
    grenadeMaxScreenAreaRatio: report.cqbAndGrenade.grenadeMaxScreenAreaRatio,
    maxSimultaneousToastsPerCell: Math.max(
      report.cqbAndGrenade.maxSimultaneousToastsPerCell,
      report.supportAndRpg.rpg.maxToastCellRpg,
      report.enduranceTurn16.maxToastPerCellDuringAuto
    ),
    squadCamDeadWallCount: report.squadCamSweep.squadCamDeadWallCount,
    squadCamWallClipCount: report.squadCamSweep.squadCamWallClipCount,
    hoverEyeDrift: Math.max(report.squadCamSweep.squadCamHoverEyeDrift, report.enduranceTurn16.hoverEyeDrift),
    hoverStaticWrites: report.enduranceTurn16.hoverStaticWrites,
    turnReached: report.enduranceTurn16.turnReached,
    staticDrawCount: report.enduranceTurn16.staticDrawCount,
    fusedVboLeaked: report.enduranceTurn16.fusedVboStats.leaked,
    orphanDomToastsCount: report.enduranceTurn16.orphanDomToastsCount,
    p95FrameMs: report.enduranceTurn16.perfTurn16.p95FrameMs,
    consoleErrorsCount: errors.length
  };

  const outJson = JSON.stringify(report, null, 2);
  fs.writeFileSync(path.join(REFS_DIR, 'astra_mid_late_combat_stress_audit_d3d11.json'), outJson);
  console.log(outJson);

  // ── Strict Gate Assertions ──
  assert.deepEqual(errors, []);
  // 2.1 Direct URL Fast-Forward (seed=245, autoTurns=7 -> Turn 8)
  assert.ok(report.url.coldMs <= 3500, `coldMs=${report.url.coldMs} > 3500 ms`);
  assert.ok(report.url.entryMs <= 3500, `entryMs=${report.url.entryMs} > 3500 ms`);
  assert.equal(report.url.turn, 8);
  assert.equal(report.url.seed, 104239033);
  assert.equal(report.url.coreConvergenceExact, true);
  assert.match(report.hydration.hudTurnText, /РАУНД\s+8\s*\/\s*20/);
  assert.equal(report.hydration.hudHasNaN, false);
  assert.equal(report.hydration.wreck67?.turretOff, true);
  assert.equal(report.hydration.wreck67?.renderedTurretOff, true);
  assert.ok((report.hydration.wreck67?.renderedNodes || 0) > 0);
  assert.equal(report.hydration.renderedSmokeZones3D, 4);
  assert.ok(report.hydration.smokeTriangles3D > 2000);
  assert.ok(report.hydration.ewDomeCount >= 1);
  assert.equal(report.hydration.entrenchedCount, 4);
  assert.equal(report.hydration.entrenchedHydratedCount, 4);
  assert.equal(report.hydration.woundedPlayerSquadsCount, 5);
  assert.equal(report.hydration.unspottedRenderedEnemies3DCount, 0);
  assert.equal(report.hydration.unspottedMinimapEnemyDotsCount, 0);
  assert.equal(report.hydration.staticDrawCount, 64);
  for(const view of [report.spatial.front,report.spatial.full]) {
    assert.equal(view.staticDrawCount,64);
    assert.ok(view.totalStaticVerts<=935000 && view.southCount>0 && view.southCount<=3800);
    assert.ok(view.minClearance>=2.5 && view.minTowerSetback>3,JSON.stringify(view));
    assert.equal(view.cold,0);
  }
  assert.equal(report.spatial.controlOverlap,4);
  assert.equal(report.spatial.controlRoadTiles,4);
  for(const smoke of [report.spatial.original,report.spatial.underDome]) {
    assert.deepEqual(smoke.passes.map(p=>p.name),['smoke','smoke','smoke','smoke','ew']);
    assert.ok(smoke.passes.every(p=>!p.depthWrite && p.blend && p.count>0));
    assert.ok(smoke.changed>1500,JSON.stringify(smoke));
  }
  const control=report.spatial.underDome;
  assert.ok(control.changed>control.n*.12 && control.meanChange>3,JSON.stringify(control));
  assert.ok(report.spatial.smokeUnderEwLumaStdDev>=8.5);
  assert.ok(report.cqbAndGrenade.narrow.some(b=>b.cols===1 && b.rows===3));
  for(const block of report.cqbAndGrenade.narrow) {
    assert.ok(block.maxY>=3.15 && block.maxY<=4.2,JSON.stringify(block));
    assert.equal(block.floors,1);
    assert.equal(block.balconies+block.cold,0);
  }
  assert.deepEqual(report.squadCamSweep.heroIndoorCell,[1,9]);
  const door=report.doorway;
  assert.deepEqual(door.viewport,[1920,1080]);
  assert.ok(door.height>=2.35 && door.height<=2.55 && door.lintel>=2.02 && door.lintel<=2.10);
  assert.ok(door.left>=2 && door.right>=2 && !door.blocked);
  assert.ok(Math.min(door.jambLeft,door.jambRight,door.headRatio)>.6 && door.openingOcclusion<.05);
  assert.ok(!door.activeFrame && door.whiteRun<35);
  assert.ok(door.n>10000 && door.blackRatio<=.05 && door.silhouette>door.n*.1 && door.haze>door.n*.05);
  assert.equal(door.alleyBlueCyanPixels,0);

  // 2.2 CQB, F-1, RPG-7, Medkit & Resupply
  assert.ok(report.cqbAndGrenade.overwatchTriggeredCount >= 1);
  assert.ok(report.cqbAndGrenade.overwatchSpentFlags.every(Boolean));
  assert.deepEqual(
    report.cqbAndGrenade.casualtySteps.map((s) => [s.visibleSoldiers, s.soldierBodyMeshes]),
    [[4, 12], [3, 9], [2, 6], [1, 3]]
  );
  assert.equal(report.cqbAndGrenade.staleDeadSoldierMeshesCount, 0);
  assert.ok(report.cqbAndGrenade.minSoldierWallInnerClearanceM >= 0.26, `minWallClr=${report.cqbAndGrenade.minSoldierWallInnerClearanceM} < 0.26`);
  assert.equal(report.cqbAndGrenade.closedRoofInteriorHitsCount, 0);
  assert.equal(report.cqbAndGrenade.ghostAmbushGlowCount, 0);
  assert.equal(report.cqbAndGrenade.uiCoreHpMismatchCount, 0);
  assert.ok(report.cqbAndGrenade.grenadeSamples > 0);
  assert.ok(report.cqbAndGrenade.grenadeMaxScreenAreaRatio <= 0.012, `grenadeArea=${report.cqbAndGrenade.grenadeMaxScreenAreaRatio} > 0.012`);
  assert.equal(report.summary.maxSimultaneousToastsPerCell, 1);

  assert.equal(report.supportAndRpg.resupply.ammoAfter, report.supportAndRpg.resupply.maxAmmo);
  assert.ok(report.supportAndRpg.resupply.ammoAfter > report.supportAndRpg.resupply.ammoBefore);
  assert.equal(report.supportAndRpg.resupply.hasNaN, false);
  assert.equal(report.supportAndRpg.medkit.inBuilding, true);
  assert.ok(report.supportAndRpg.medkit.hpAfter > report.supportAndRpg.medkit.hpBefore);
  assert.equal(report.supportAndRpg.medkit.medkitsAfter, report.supportAndRpg.medkit.medkitsBefore - 1);
  assert.ok(report.supportAndRpg.medkit.soldiersAfter > report.supportAndRpg.medkit.soldiersBefore);
  assert.equal(report.supportAndRpg.medkit.hasNaN, false);
  assert.equal(report.supportAndRpg.rpg.rpgAmmoAfter, report.supportAndRpg.rpg.rpgAmmoBefore - 1);
  assert.ok(report.supportAndRpg.rpg.tnkHpAfter < report.supportAndRpg.rpg.tnkHpBefore);
  assert.equal(report.supportAndRpg.rpg.rpgDepletedDisabled, true);
  assert.equal(report.supportAndRpg.rpg.nonEmptyWeaponsStayEnabled, true);
  assert.equal(report.supportAndRpg.rpg.bcHasNaN, false);

  // 2.3 SquadCam Indoor Sweep & Turn 16 Endurance
  assert.ok(report.squadCamSweep.indoorUnitsVisited >= 10);
  assert.equal(report.squadCamSweep.squadCamDeadWallCount, 0);
  assert.equal(report.squadCamSweep.squadCamWallClipCount, 0);
  assert.equal(report.squadCamSweep.squadCamHoverEyeDrift, 0);
  assert.ok(report.enduranceTurn16.turnReached >= 16 || report.enduranceTurn16.matchOver);
  assert.equal(report.enduranceTurn16.staticDrawCount, 64);
  assert.equal(report.enduranceTurn16.fusedVboStats.leaked, 0);
  assert.equal(report.enduranceTurn16.orphanDomToastsCount, 0);
  assert.equal(report.enduranceTurn16.hoverStaticWrites, 0);
  assert.equal(report.enduranceTurn16.hoverEyeDrift, 0);
  assert.equal(report.enduranceTurn16.hudHasNaN, false);
  assert.ok(report.enduranceTurn16.perfTurn16.p95FrameMs <= 16.8, `p95FrameMs=${report.enduranceTurn16.perfTurn16.p95FrameMs} > 16.8`);

  console.log('[astra-mid-late-combat-stress] PASS');
} finally {
  await browser?.close();
  server.close();
}

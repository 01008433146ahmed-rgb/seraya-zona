import assert from 'node:assert/strict';
import { withBattle } from './core_battle_d3d11.mjs';

await withBattle('dist', async (page, refs) => {
  const bar = async () => {
    const audit = await page.evaluate(() => {
      const el = document.querySelector('#hud6a-ai-bar');
      const r = el.getBoundingClientRect();
      const nodes = [el,...el.querySelectorAll('button,span')].filter(n=>n.clientWidth);
      const mmRect = document.getElementById('hud6a-minimap').getBoundingClientRect();
      const sqRect = document.getElementById('hud6a-cam-mode-btn').getBoundingClientRect();
      return {
        labels:el.innerText.replace(/\s+/g,' '),
        height:r.height,
        gap:document.getElementById('hud6a-squad-strip').getBoundingClientRect().top-r.bottom,
        free:window.innerWidth-r.right,
        mmInBottomRight: mmRect.left > window.innerWidth * 0.70 && mmRect.top > window.innerHeight * 0.45 && mmRect.bottom <= sqRect.top + 2,
        clippedTexts:nodes.filter(n=>n.scrollWidth>n.clientWidth+1).map(n=>n.id),
        backdropFilterUsed:nodes.some(n=>getComputedStyle(n).backdropFilter!=='none')
      };
    });
    console.log(audit);
    assert.ok(audit.height<=36 && audit.gap>=6 && audit.free>=120 && audit.mmInBottomRight);
    assert.deepEqual(audit.clippedTexts,[]);
    assert.equal(audit.backdropFilterUsed,false);
    return audit.labels;
  };
  assert.match(await bar(),/АВТО-ХОД/);
  await page.click('#hud6a-lang');
  assert.match(await bar(),/AUTO-TURN/);
  await page.click('#hud6a-lang');
  const drive = await page.evaluate(async () => {
    const {cloneState}=await import('/src/core/state.js');
    const {moveUnit}=await import('/src/core/units.js');
    const trials=[];
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    try {
      for (const dy of [-1,1]) {
        const copy = cloneState(S);
        const tank = copy.units.find(u=>u.team==='player' && u.typeId==='tnk');
        // Both quarter turns start facing east. The gearbox reads the simulation
        // heading, and the march inherits the last rendered hull from the prior trial.
        tank.facingYaw=0;
        const result=moveUnit(copy,tank,tank.x,tank.y+dy);
        if (!result.ok) throw Error('Tank route '+JSON.stringify(result));
        if (result.reverseGear) throw Error('Expected a forward quarter turn');
        L.state=copy;
        await frame(); await frame();
        R.setUnitOrientation(tank.uid,0,0);
        R._unitLastHullYaw.set(tank.uid,0);
        R.startUnitMarch3D(tank,result.path,'tracked',copy);
        const rec=R._unitMarches.get(tank.uid);
        const duration=rec.durationMs;
        const base=rec.storyPlan?.vehicleSchedule?.totalDurationMs;
        const t0=performance.now();
        let maxStep=0, previous=rec.curYaw, total=0;
        while (R._unitMarches.has(tank.uid) && performance.now()-t0<5000) {
          await frame();
          const delta=R._yawDelta(rec.curYaw,previous);
          maxStep=Math.max(maxStep,Math.abs(delta));
          total+=delta;
          previous=rec.curYaw;
        }
        trials.push({dy,angle:total*180/Math.PI,duration,base,speed:base/duration,maxStep});
      }
    } finally {
      L.state=S;
      L._recomputeHighlights();
      L.ui.updateHud(S,L.uiState);
    }
    return trials;
  });
  console.log('tank',drive);
  for(const r of drive) {
    assert.ok(Math.abs(r.angle+90*r.dy)<5 && r.maxStep<0.6);
    assert.ok(r.speed>=1.38 && r.speed<=1.45);
  }
  const doc = page.locator('#hud6a-doctrine');
  for(const label of ['БАЛАНС','ШТУРМ','ОБОРОНА']) {
    if (label!=='БАЛАНС') await doc.click();
    assert.equal(await doc.innerText(),label);
  }
  await page.click('#hud6a-tempo');
  assert.equal(await page.innerText('#hud6a-tempo'),'2×');
  // Optional contact drill. The standard deployment has no target inside
  // 6 tiles plus 3 steps. Advance one sentry into a reachable window.
  const contact = process.argv.includes('--contact');
  if (contact) {
    const position = await page.evaluate(async () => {
      const U = await import('/src/core/units.js');
      const M = await import('/src/core/map.js');
      const sentry = S.units.find(u=>u.team==='enemy' && u.typeId==='inf' && u.x===5 && u.y===3);
      if (!sentry) return false;
      const advance = U.moveUnit(S,sentry,5,5);
      M.updateFog(S);
      return [advance.ok,sentry.x,sentry.y,sentry.moveApSpent];
    });
    console.log('contact',position);
    assert.deepEqual(position,[true,5,5,3]);
  }
  await page.click('#hud6a-auto-turn');
  await page.waitForFunction(()=>S.hqSupport.player.hq_satellite.cooldownLeft>0);
  assert.match(await bar(),/СТОП/);
  await page.waitForFunction(()=>getComputedStyle(document.querySelector('#hud6a-autobattle-btn')).backgroundColor==='rgba(113, 102, 47, 0.8)');
  await page.waitForFunction(()=>L.getAutoBattleTelemetry().orders?.some(a=>a.type==='move'));
  await page.mouse.move(1060,700);
  await page.waitForTimeout(260);
  if (!contact) await page.screenshot({path:refs+'/core3_autobattle_topbar_active_doctrine_d3d11.png'});
  const waitTurn = async () => {
    for(let i=0;i<36;i++) {
      const progress=await page.evaluate(()=>[S.turn,S.activeTeam,L._autoBattleActive,L.aiRunning,L._endTurnInFlight,
        L.getAutoBattleTelemetry().orders?.length,S.aiMemory.enemy.actions,L.isVisualBusy(),S.over]);
      if(i%3===0) console.log('progress',progress);
      if(progress[0]===2 && progress[1]==='player' && !progress[2] && !progress[3] && !progress[4]) return;
      if(progress[8] || !progress[2] && !progress[4]) break;
      await page.waitForTimeout(4000);
    }
    throw Error('Auto-turn failed '+JSON.stringify(await page.evaluate(()=>L.getAutoBattleTelemetry().orders)));
  };
  await waitTurn();
  const turn = await page.evaluate(()=>L.getAutoBattleTelemetry().orders.map(a=>[a.type,S.units.find(u=>u.uid===a.unitId)?.typeId,a.finished>=a.started]));
  console.log('turn',turn);
  assert.equal(turn[0][0],'satellite');
  assert.ok(turn.some(([type,id])=>type==='attack' && id==='mor'));
  if (contact) assert.ok(turn.some(([type,id])=>type==='attack' && id?.startsWith('fpv')));
  for (const group of ['ass','inf','tnk','apc','mor','fpv','fpv_fiber','ew']) {
    assert.ok(turn.some(([type,id])=>type==='move' && id===group),group);
  }
  assert.ok(turn.every(a=>a[2]));
  if (contact) return;
  await page.waitForTimeout(1050);
  const uid = await page.evaluate(()=>S.units.filter(u=>u.alive && u.team==='player' && u.typeId==='ass' && u.ap===5).sort((a,b)=>Math.abs(a.x-9)-Math.abs(b.x-9))[0].uid);
  const card = '#hud6a-squad-strip [data-uid="'+uid+'"]';
  await page.click(card);
  await page.click('#hud6a-cam-mode-btn');
  await page.waitForFunction(()=>L.isSquadCamActive());
  await page.waitForTimeout(730);
  await page.click('#hud6a-autobattle-btn');
  await page.waitForFunction(()=>!L.isSquadCamActive() && !R.isSquadCamEngaged?.() && L._autoBattleActive &&
    L.getAutoBattleTelemetry().orders.length>=1,null,{timeout:15000});
  await page.click(card);
  await page.mouse.move(935,560);
  await page.waitForFunction(()=>!L.isVisualBusy() && !L._autoBattleActive);
  await page.waitForTimeout(1750);
  const before = await page.evaluate(()=>({eye:[...R.camera.eyePos],orders:L.getAutoBattleTelemetry().orders.length}));
  await page.mouse.move(1330,460,{steps:20});
  const result = await page.evaluate(async (before)=>{
    const perf=await __measureFrames(110);
    return {
      ...perf,
      staticDrawCount:__staticDrawCount(),
      pass:__pass,
      totalRegisteredStaticBatches:R.getRegisteredStaticBatchCount(),
      fusedVboStats:R.getFusedUnitVboStats(),
      hoverEyeDrift:Math.hypot(...R.camera.eyePos.map((v,i)=>v-before.eye[i])),
      inputLockedAfterStop:Boolean(L.aiRunning||L._autoBattle.active||L.uiState.autoBattleActive||L._endTurnInFlight||L._autoBattle.singleTurn),
      selection:S.selectedUnitId,
      tiles:S.highlights.move.length,
      ordersAfterStop:L.getAutoBattleTelemetry().orders.length-before.orders
    };
  },before);
  console.log(result);
  await page.screenshot({path:refs+'/core3_autobattle_manual_interrupt_clean_d3d11.png'});

  assert.equal(result.selection,uid);
  assert.ok(result.tiles>0);
  assert.equal(result.ordersAfterStop,0);
  assert.equal(result.inputLockedAfterStop,false);
  assert.equal(result.hoverEyeDrift,0);
  assert.ok(result.p95FrameMs<=16.8);
  assert.equal(result.totalRegisteredStaticBatches,64);
  assert.equal(result.fusedVboStats.leaked,0);
  assert.ok(result.staticDrawCount>=63 && result.staticDrawCount<=64);
  assert.match(await page.textContent(card),/ХОД 3\/3/);
  assert.doesNotMatch(await page.textContent(card),/БОЙ/);
  const ew = await page.evaluate(()=>S.units.find(u=>u.typeId==='ew' && u.team==='player'));
  if (ew.alive && !ew.ewActive && ew.combatApSpent===0) {
    await page.click('#hud6a-squad-strip [data-uid="'+ew.uid+'"]');
    await page.click('#hud6a-w-mg');
    assert.deepEqual(await page.evaluate(uid=>{
      const unit=S.units.find(u=>u.uid===uid);
      return [unit.ewActive,unit.combatApSpent,unit.moveApSpent];
    },ew.uid),[true,2,ew.moveApSpent]);
    await page.click(card);
  }
  for (const cancel of ['Escape','Space','#hud6a-end-turn','#hud6a-autobattle-btn']) {
    await page.click('#hud6a-autobattle-btn');
    await page.waitForFunction(()=>L._autoBattleActive);
    if (cancel.startsWith('#')) await page.click(cancel);
    else await page.keyboard.press(cancel);
    await page.waitForFunction(()=>!L._autoBattleActive && !L.isVisualBusy());
    assert.deepEqual(await page.evaluate(()=>[S.turn,S.activeTeam,L._autoBattle.singleTurn,L.aiRunning]),[2,'player',false,false]);
  }
  const overviewAudit = await page.evaluate(async () => {
    L.renderer.alignCamera3DToFullOverview(S,true);
    await __measureFrames(6);
    const fullOverviewDrawCount = __staticDrawCount();
    const fullOverviewPass = { ...__pass };
    L.renderer.alignCamera3DToFront(S,true);
    await __measureFrames(6);
    const frontOverviewDrawCount = __staticDrawCount();
    return {
      fullOverviewDrawCount,
      fullOverviewPass,
      frontOverviewDrawCount,
      totalRegisteredStaticBatches: R.getRegisteredStaticBatchCount(),
      fusedVboStats: R.getFusedUnitVboStats()
    };
  });
  console.log('overviewAudit',overviewAudit);
  assert.equal(overviewAudit.totalRegisteredStaticBatches,64);
  assert.equal(overviewAudit.fullOverviewDrawCount,64);
  assert.equal(overviewAudit.frontOverviewDrawCount,64);
  assert.equal(overviewAudit.fusedVboStats.leaked,0);
});

import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(path.resolve('package.json'));
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(distRoot, urlPath === '/' ? 'index.html' : urlPath);
  if (filePath.startsWith(distRoot) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream', 'Connection': 'close' });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404);
    res.end('404');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const browser = await chromium.launch({
  headless: true,
  args: [
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--autoplay-policy=no-user-gesture-required'
  ]
});

async function measureCanvasLuminance(page) {
  // Capture real rendered pixels of central 3D viewport (excluding HUD bars/edges)
  const buf = await page.screenshot({
    clip: { x: 260, y: 110, width: 760, height: 360 },
    type: 'png'
  });
  const b64 = buf.toString('base64');
  return page.evaluate(async (pngB64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${pngB64}`;
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const data = ctx.getImageData(0, 0, c.width, c.height).data;
    let sumLuma = 0;
    let nonBlack12 = 0;
    let nonBlack22 = 0;
    let readable32 = 0;
    const total = c.width * c.height;
    const hist = new Uint32Array(256);
    for (let i = 0; i < data.length; i += 4) {
      const l = Math.round(0.2126 * data[i] + 0.7152 * data[i + 1] + 0.0722 * data[i + 2]);
      sumLuma += l;
      if (l >= 12) nonBlack12++;
      if (l >= 22) nonBlack22++;
      if (l >= 32) readable32++;
      hist[l]++;
    }
    let acc = 0;
    let p50 = 0, p90 = 0;
    for (let v = 0; v < 256; v++) {
      acc += hist[v];
      if (!p50 && acc >= total * 0.5) p50 = v;
      if (!p90 && acc >= total * 0.9) p90 = v;
    }
    return {
      avgLuma: Number((sumLuma / total).toFixed(2)),
      p50Luma: p50,
      p90Luma: p90,
      nonBlack12Pct: Number(((nonBlack12 / total) * 100).toFixed(2)),
      nonBlack22Pct: Number(((nonBlack22 / total) * 100).toFixed(2)),
      readable32Pct: Number(((readable32 / total) * 100).toFixed(2))
    };
  }, b64);
}

async function dumpStateAndLighting(page, label) {
  const luma = await measureCanvasLuminance(page);
  const meta = await page.evaluate((lbl) => {
    const l = window.__gzLoop;
    const s = l?.state;
    const r = l?.renderer;
    const r3d = r?.renderer3d;
    const cam = r3d?.camera;
    const gl = r3d?.gl;
    const sc = r3d?.getSquadCamTelemetry?.() || null;
    const sl = r3d?._smoothedLight || null;
    const fl = r3d?._scratchFrameLight || null;
    const eye = cam?.eyePos ? Array.from(cam.eyePos).map((v) => Number(v.toFixed(3))) : null;
    const tgt = cam ? [Number((cam.targetX || 0).toFixed(3)), Number((cam.targetY || 0).toFixed(3)), Number((cam.targetZ || 0).toFixed(3))] : null;
    const eyeFinite = Boolean(eye && eye.every(Number.isFinite));
    const vigEl = document.getElementById('squad-cam-vignette');
    const vigStyle = vigEl ? {
      active: vigEl.classList.contains('is-active'),
      divePulse: vigEl.style.getPropertyValue('--dive-pulse'),
      opacity: getComputedStyle(vigEl).opacity
    } : null;
    return {
      label: lbl,
      scenarioId: s?.scenarioId,
      turn: s?.turn,
      phase: s?.phase,
      activeTeam: s?.activeTeam,
      timeOfDay: s?.timeOfDay,
      weather: s?.weather,
      ashStorm: s?.ashStorm || null,
      ashStormVisual: Number((r3d?._ashStormVisual || 0).toFixed(3)),
      squadCamActive: Boolean(l?.isSquadCamActive?.()),
      squadCamDimFactor: Number((r3d?._squadCamDimFactor || 0).toFixed(3)),
      canyonFactor: Number((r3d?._canyonFactor || 0).toFixed(3)),
      rearZoneDim: r3d?._rearZoneDimInfo || null,
      smoothedLight: sl ? {
        skyClear: sl.skyClear?.map((v) => Number(v.toFixed(3))),
        lightCol: sl.lightCol?.map((v) => Number(v.toFixed(3))),
        skyCol: sl.skyCol?.map((v) => Number(v.toFixed(3))),
        groundCol: sl.groundCol?.map((v) => Number(v.toFixed(3))),
        fogCol: sl.fogCol?.map((v) => Number(v.toFixed(3))),
        fogStart: Number((sl.fogStart || 0).toFixed(2)),
        fogEnd: Number((sl.fogEnd || 0).toFixed(2))
      } : null,
      frameLight: fl ? {
        lightCol: fl.lightCol?.map((v) => Number(v.toFixed(3))),
        skyCol: fl.skyCol?.map((v) => Number(v.toFixed(3))),
        groundCol: fl.groundCol?.map((v) => Number(v.toFixed(3))),
        fogCol: fl.fogCol?.map((v) => Number(v.toFixed(3))),
        fogStart: Number((fl.fogStart || 0).toFixed(2)),
        fogEnd: Number((fl.fogEnd || 0).toFixed(2))
      } : null,
      eye,
      target: tgt,
      eyeFinite,
      isEyeInsideForeignBuilding: Boolean(sc?.isEyeInsideForeignBuilding),
      facingDeadWall: Boolean(sc?.facingDeadWall),
      glError: gl ? gl.getError() : -1,
      vigStyle,
      isAnimating: Boolean(r?.hasActiveAnimations?.()),
      aiBusy: Boolean(l?.aiRunning),
      uiAiBusy: Boolean(l?.uiState?.aiRunning),
      endTurnInFlight: Boolean(l?._endTurnInFlight),
      pendingCombat: Boolean(s?.pendingCombat),
      activeActionMode: s?.activeActionMode,
      assaultWeaponMode: l?.uiState?.assaultWeaponMode,
      selectedUnitId: s?.selectedUnitId,
      tactState: l?._tactState ? { enabled: l._tactState.enabled, currentTact: l._tactState.currentTact } : null,
      allies: (s?.units || []).filter((u) => u && u.alive && u.team === 'player').map((u) => ({
        uid: u.uid, typeId: u.typeId, x: u.x, y: u.y, hp: u.hp, ap: u.ap, maxAp: u.maxAp,
        entrenched: Boolean(u.entrenched), ow: Boolean(u.overwatchReady), crit: Boolean(u.critWounded),
        held: Boolean(l?._heldUnitIdsThisTurn?.has?.(u.uid))
      }))
    };
  }, label);
  return { ...meta, luma };
}

async function clickEndTurnAndWait(page, fromTurn) {
  const dockEndVis = await page.locator('#btn-squad-dock-endturn').isVisible().catch(() => false);
  const topEndVis = await page.locator('#btn-end-turn').isVisible().catch(() => false);
  if (dockEndVis) {
    await page.click('#btn-squad-dock-endturn');
  } else if (topEndVis) {
    await page.click('#btn-end-turn');
  } else {
    await page.evaluate(() => window.__gzLoop.endPlayerTurn());
  }
  await page.waitForTimeout(200);
  const guardOpen = await page.evaluate(() => Boolean(window.__gzLoop?.ui?.isEndTurnGuardOpen?.()));
  if (guardOpen) {
    const confirmBtn = page.locator('#guard-end-btn');
    if (await confirmBtn.isVisible().catch(() => false)) await confirmBtn.click();
  }
  const advanced = await page.waitForFunction(
    (wantTurn) => {
      const l = window.__gzLoop;
      return Boolean(l?.state && l.state.turn >= wantTurn && l.state.activeTeam === 'player' && !l.aiRunning && !l._endTurnInFlight);
    },
    fromTurn + 1,
    { timeout: 18000 }
  ).then(() => true).catch(() => false);
  await page.waitForTimeout(600);
  return advanced;
}

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const pageErrors = [];
const consoleErrors = [];
let cdnHits = 0;

page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('request', (req) => {
  const u = req.url();
  if (!u.startsWith(`http://127.0.0.1:${port}`) && !u.startsWith('data:') && !u.startsWith('blob:')) {
    cdnHits++;
  }
});

const snapshots = [];
const failures = [];

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });
  await page.evaluate(() => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    window.__gzLoop.ui.renderTitleScreen();
  });

  // Start Bakhmut Polygon via real click
  await page.click('#menu-route-bakhmut');
  await page.waitForTimeout(500);

  // Move Squad 1 into the quarter so SquadCam is live (typical Turn 1 action!)
  await page.evaluate(() => {
    const l = window.__gzLoop;
    const sq1 = l.state.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    l.selectUnitById(sq1.uid);
    l._handleMapClick(2, 8);
  });
  await page.waitForTimeout(1050);

  // TURN 1: Defend via real click -> End Turn -> wait for AI
  const t1Snap = await dumpStateAndLighting(page, 'T1_before_defend');
  snapshots.push(t1Snap);
  await page.click('#btn-squad-dock-defend');
  await page.waitForTimeout(250);
  const adv2 = await clickEndTurnAndWait(page, 1);
  if (!adv2) failures.push('T1->T2 did not advance');

  // TURN 2: Throw grenade with active squad!
  const t2Start = await dumpStateAndLighting(page, 'T2_start');
  snapshots.push(t2Start);

  // Move active squad close to an enemy (or position an enemy 1 tile away) & throw grenade via real UI click!
  const grTarget = await page.evaluate(() => {
    const l = window.__gzLoop;
    const s = l.state;
    const su = s.units.find((u) => u && u.uid === s.selectedUnitId);
    let en = s.units.find((u) => u && u.alive && u.team === 'enemy' && Math.max(Math.abs(u.x - su.x), Math.abs(u.y - su.y)) <= 2);
    if (!en) {
      en = s.units.find((u) => u && u.alive && u.team === 'enemy');
      if (en && su) {
        en.x = su.x;
        en.y = Math.max(0, su.y - 2);
        en.spotted = true;
        if (s.fog?.player?.[en.y]) s.fog.player[en.y][en.x] = 0;
      }
    }
    l._recomputeHighlights();
    l.ui.updateHud(s, l.uiState);
    return en ? { x: en.x, y: en.y, uid: en.uid } : null;
  });

  if (grTarget) {
    await page.click('#btn-ass-weapon-grenade');
    await page.waitForTimeout(150);
    await page.evaluate(({ x, y }) => window.__gzLoop._handleMapClick(x, y), grTarget);
    await page.waitForTimeout(900);
  }
  const t2AfterGrenade = await dumpStateAndLighting(page, 'T2_after_grenade');
  snapshots.push(t2AfterGrenade);

  // End Turn 2 -> wait for AI -> TURN 3!
  const adv3 = await clickEndTurnAndWait(page, 2);
  if (!adv3) failures.push('T2->T3 did not advance');

  // Allow lighting/ashStorm/vignette to fully settle on Turn 3
  await page.waitForTimeout(800);
  const t3Start = await dumpStateAndLighting(page, 'T3_start');
  snapshots.push(t3Start);

  // Also test Turn 3 with active squad drained to 0/5 AP (after moving/grenade on Turn 3!)
  await page.evaluate(() => {
    const l = window.__gzLoop;
    const s = l.state;
    const su = s.units.find((u) => u && u.uid === s.selectedUnitId);
    if (su) {
      su.ap = 0;
      l._recomputeHighlights();
      l.ui.updateHud(s, l.uiState);
    }
  });
  await page.waitForTimeout(300);
  const t3ZeroAp = await dumpStateAndLighting(page, 'T3_zero_ap');
  snapshots.push(t3ZeroAp);

  // Switch 1: Right list «Штурмовая группа» from 0 AP active squad to an ally with AP > 0
  const readyAllyRowUid = await page.evaluate(() => {
    const l = window.__gzLoop;
    const s = l.state;
    const rows = Array.from(document.querySelectorAll('#squad-ally-list .sq-ally-row'));
    for (const r of rows) {
      const uid = Number(r.dataset.allyUid);
      const u = s.units.find((x) => x && x.uid === uid);
      if (u && u.alive && (u.ap || 0) > 0) return uid;
    }
    return rows[0] ? Number(rows[0].dataset.allyUid) : null;
  });
  let rightListOk = false;
  if (readyAllyRowUid != null) {
    await page.click(`#squad-ally-list .sq-ally-row[data-ally-uid="${readyAllyRowUid}"]`);
    await page.waitForTimeout(350);
    const uidNow = await page.evaluate(() => window.__gzLoop.state.selectedUnitId);
    rightListOk = uidNow === readyAllyRowUid;
  }
  if (!rightListOk) failures.push(`T3 0-AP right list switch failed (wanted=${readyAllyRowUid})`);

  // Switch 2: «След. отряд» button
  const uidBeforeNext = await page.evaluate(() => window.__gzLoop.state.selectedUnitId);
  const dockNextVis = await page.locator('#btn-squad-dock-next').isVisible().catch(() => false);
  const cbarNextVis = await page.locator('#cbar-next-squad').isVisible().catch(() => false);
  let nextBtnOk = false;
  if (dockNextVis) {
    await page.click('#btn-squad-dock-next');
    await page.waitForTimeout(300);
    nextBtnOk = (await page.evaluate(() => window.__gzLoop.state.selectedUnitId)) !== uidBeforeNext;
  } else if (cbarNextVis) {
    await page.click('#cbar-next-squad');
    await page.waitForTimeout(300);
    nextBtnOk = (await page.evaluate(() => window.__gzLoop.state.selectedUnitId)) !== uidBeforeNext;
  } else {
    failures.push('T3 Next Squad button not visible');
  }
  if (!nextBtnOk) failures.push('T3 Next Squad click failed');

  // Switch 3: Tab
  const uidBeforeTab = await page.evaluate(() => window.__gzLoop.state.selectedUnitId);
  await page.keyboard.press('Tab');
  await page.waitForTimeout(300);
  const uidAfterTab = await page.evaluate(() => window.__gzLoop.state.selectedUnitId);
  const tabOk = uidAfterTab !== uidBeforeTab;
  if (!tabOk) failures.push(`T3 Tab switch failed (stayed ${uidAfterTab})`);

  // Verify newly switched Turn 3 squad can step forward!
  const beforeStepPos = await page.evaluate(() => {
    const s = window.__gzLoop.state;
    const u = s.units.find((x) => x && x.uid === s.selectedUnitId);
    return u ? `${u.x},${u.y}` : null;
  });
  await page.keyboard.press('ArrowUp');
  await page.waitForTimeout(750);
  const afterStepSnap = await dumpStateAndLighting(page, 'T3_after_switch_and_step');
  snapshots.push(afterStepSnap);
  const afterStepPos = await page.evaluate(() => {
    const s = window.__gzLoop.state;
    const u = s.units.find((x) => x && x.uid === s.selectedUnitId);
    return u ? `${u.x},${u.y}` : null;
  });
  const t3StepOk = Boolean(afterStepPos && afterStepPos !== beforeStepPos);
  if (!t3StepOk) failures.push(`T3 switched squad step failed (pos=${beforeStepPos})`);

  // Also test Turn 4 (AshStorm active!) AND Night phase (`timeOfDay = 'night'`) pixel luminance!
  const adv4 = await clickEndTurnAndWait(page, 3);
  await page.waitForTimeout(900);
  const t4AshStorm = await dumpStateAndLighting(page, 'T4_ash_storm_active');
  snapshots.push(t4AshStorm);

  await page.evaluate(() => {
    window.__gzLoop.state.timeOfDay = 'night';
  });
  await page.waitForTimeout(1200);
  const t4Night = await dumpStateAndLighting(page, 'T4_night_in_squadcam');
  snapshots.push(t4Night);

  // Strict pixel brightness & validity assertions on EVERY snapshot!
  for (const sn of snapshots) {
    if (!sn.eyeFinite) failures.push(`${sn.label}: camera eye is NaN/Inf!`);
    if (sn.isEyeInsideForeignBuilding) failures.push(`${sn.label}: camera eye inside foreign building!`);
    if (sn.glError !== 0) failures.push(`${sn.label}: WebGL error ${sn.glError}`);
    // Hard blackout detector: 3D canvas MUST NOT fall into pitch darkness!
    if (sn.luma.avgLuma < 26 || sn.luma.nonBlack12Pct < 70) {
      failures.push(`${sn.label}: 3D CANVAS BLACKOUT/TOO DARK! avgLuma=${sn.luma.avgLuma} nonBlack12Pct=${sn.luma.nonBlack12Pct}% p50=${sn.luma.p50Luma} p90=${sn.luma.p90Luma}`);
    }
  }

  if (pageErrors.length) failures.push(`pageErrors: ${pageErrors.join(' | ')}`);
  if (consoleErrors.length) failures.push(`consoleErrors: ${consoleErrors.join(' | ')}`);
  if (cdnHits > 0) failures.push(`cdnHits=${cdnHits}`);

  console.log(JSON.stringify({
    snapshots: snapshots.map((sn) => ({
      label: sn.label,
      turn: sn.turn,
      timeOfDay: sn.timeOfDay,
      ashStorm: sn.ashStorm?.phase,
      ashStormVisual: sn.ashStormVisual,
      squadCamActive: sn.squadCamActive,
      squadCamDimFactor: sn.squadCamDimFactor,
      canyonFactor: sn.canyonFactor,
      rearZoneDim: sn.rearZoneDim,
      frameLight: sn.frameLight,
      eye: sn.eye,
      eyeFinite: sn.eyeFinite,
      insideBldg: sn.isEyeInsideForeignBuilding,
      glError: sn.glError,
      luma: sn.luma,
      selectedUnitId: sn.selectedUnitId,
      mode: sn.activeActionMode
    })),
    switches: { rightListOk, nextBtnOk, tabOk, t3StepOk, adv2, adv3, adv4 },
    failures,
    cdnHits,
    pageErrors,
    consoleErrors
  }, null, 2));

  if (failures.length > 0) {
    console.error('TURN3_BLACKOUT_REPRO_FAIL');
    process.exitCode = 1;
  } else {
    console.log('TURN3_BLACKOUT_REPRO_PASS');
  }
} finally {
  await browser.close();
  server.close();
}

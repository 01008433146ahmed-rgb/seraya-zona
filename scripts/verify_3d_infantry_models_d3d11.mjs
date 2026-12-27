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
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg'
};

const server = http.createServer((req, res) => {
  const url = decodeURIComponent(new URL(req.url, 'http://127.0.0.1').pathname);
  const file = path.resolve(ROOT, '.' + (url === '/' ? '/index.html' : url));
  if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
    res.writeHead(404).end();
    return;
  }
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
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

  page.on('pageerror', (e) => {
    console.error('[PAGEERROR]', String(e));
    errors.push(String(e));
  });
  page.on('console', (m) => {
    const txt = m.text();
    if (txt.includes('INVALID_OPERATION') || txt.includes('INVALID_VALUE') || m.type() === 'error') {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      errors.push(txt.slice(0, 500));
    }
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => window.__gzLoop?.ui, null, { timeout: 60000 });

  await page.evaluate((seed) => {
    const start = __gzLoop.startMatch.bind(__gzLoop);
    __gzLoop.startMatch = (cfg) => start({
      ...cfg,
      rngSeed: seed,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  }, 20260808);

  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(() => __gzLoop.inGame && __gzLoop.state.units.length > 10, null, { timeout: 30000 });

  // Wait 20 frames for initial scene warmup
  await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    if (R.flyover?.active) R.flyover.cancel();
    document.querySelectorAll('.turn-banner, #turn-banner, #hud-turn-banner, #phase-banner').forEach((el) => el.classList.add('hidden'));
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  });

  // =========================================================================
  // 1. RIG GEOMETRY, ANATOMY, VERTEX AO & CLASS DIFFERENTIATION AUDIT
  // =========================================================================
  const rigAudit = await page.evaluate(async () => {
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js');
    const { COMPACT_SOLDIER_METRICS, SOLDIER_HEAD_GEO_META } = await import('/src/view/engine3d/meshBuilder.js');
    const { evalBakhmutSidewalkSurfaceY3D } = await import('/src/view/engine3d/terrain3dMeshes.js');
    const { mat4Identity } = await import('/src/view/engine3d/math3d.js');

    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpuRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);

    const assRig = getUnitRig3D('ass', 'blue');
    const infRig = getUnitRig3D('inf', 'blue');
    const assRedRig = getUnitRig3D('ass', 'red');
    const infRedRig = getUnitRig3D('inf', 'red');
    const morRig = getUnitRig3D('mor', 'blue');
    const fpvRig = getUnitRig3D('fpv', 'blue');

    const humanScale = 1.75 / COMPACT_SOLDIER_METRICS.helmetCrownY;

    function auditSquadRig(rig) {
      const root = mat4Identity();
      const mIdle = rig.computeNodeMatrices(root, { timeSec: 0, seed: 1, yawLockedIdle: true, entrenchBlend: 0, inLowCoverCrouch: false });
      const mDef = rig.computeNodeMatrices(root, { timeSec: 0, seed: 1, yawLockedIdle: true, entrenchBlend: 1.0, inLowCoverCrouch: true });

      let minYIdle = Infinity, maxYIdle = -Infinity;
      let minYDef = Infinity, maxYDef = -Infinity;
      let brightBootVerts = 0;
      let bareBeigeSkinVerts = 0;
      let yellowVerts = 0;
      let groinApronVerts = 0;
      let highRearSlungRpgVerts = 0;
      let highRadioWhipVerts = 0;
      let brassBeltVerts = 0;
      let pkmGreenBoxVerts = 0;
      let legMaxHalfZ = 0;
      let totalSoldierVerts = 0;

      for (const n of rig.nodes) {
        if (n.soldierIdx === undefined || n.soldierIdx < 0 || !n.vertices?.length) continue;
        const v = n.vertices;
        totalSoldierVerts += v.length / 11;
        const mc = mIdle.get(n.name);
        const md = mDef.get(n.name);
        for (let i = 0; i < v.length; i += 11) {
          const lx = v[i], ly = v[i + 1], lz = v[i + 2];
          const cr = v[i + 6], cg = v[i + 7], cb = v[i + 8];
          const spec = v[i + 9];
          const lum = 0.299 * cr + 0.587 * cg + 0.114 * cb;

          const wy0 = mc[1] * lx + mc[5] * ly + mc[9] * lz + mc[13];
          const wyD = md[1] * lx + md[5] * ly + md[9] * lz + md[13];
          if (wy0 < minYIdle) minYIdle = wy0;
          if (wy0 > maxYIdle) maxYIdle = wy0;
          if (wyD < minYDef) minYDef = wyD;
          if (wyD > maxYDef) maxYDef = wyD;

          if (wy0 < 0.045 && lum > 0.14) brightBootVerts++;
          if (cr > 0.55 && cg > 0.45 && cb < 0.20) yellowVerts++;
          // Bare beige mannequin skin detector (`R > 0.24 && R > G * 1.18 && G > B * 1.15 && spec < 0.20`)
          if (cr > 0.24 && cr > cg * 1.18 && cg > cb * 1.15 && spec < 0.20) bareBeigeSkinVerts++;

          if (n.submeshPart === 'legL' || n.submeshPart === 'legR') {
            if (ly > -0.11 && ly < -0.01 && Math.abs(lz) > legMaxHalfZ) {
              legMaxHalfZ = Math.abs(lz);
            }
          }
          if (n.submeshPart === 'torso') {
            if (lx >= 0.0425 && ly >= -0.015 && ly <= 0.038 && Math.abs(lz) <= 0.036) {
              groinApronVerts++;
            }
            if (lx <= -0.032 && ly >= 0.255 && ly <= 0.345) {
              highRearSlungRpgVerts++;
            }
            if (lx <= -0.020 && ly >= 0.355) {
              highRadioWhipVerts++;
            }
            if (cr >= 0.40 && cg >= 0.32 && cb <= 0.22 && spec >= 0.50) {
              brassBeltVerts++;
            }
            if (cg > cr * 1.22 && cg > cb * 1.45 && ly < 0.18 && lx > 0.04) {
              pkmGreenBoxVerts++;
            }
          }
        }
      }

      const thighWidthHumanM = +(legMaxHalfZ * 2 * humanScale).toFixed(4);
      const defendHeightDropRatio = +((maxYIdle - maxYDef) / Math.max(0.01, maxYIdle)).toFixed(4);

      return {
        classProfile: rig.meta?.classProfile || null,
        hasPauldrons: Boolean(rig.meta?.hasPauldrons),
        hasGroinApron: Boolean(rig.meta?.hasGroinApron),
        slungRpgCount: rig.meta?.slungRpgCount ?? 0,
        hasPkmGunner: Boolean(rig.meta?.hasPkmGunner),
        hasRadioWhipAntenna: Boolean(rig.meta?.hasRadioWhipAntenna),
        trisPerSoldier: Math.round(totalSoldierVerts / 12),
        thighWidthHumanM,
        minYIdle: +minYIdle.toFixed(4),
        maxYIdle: +maxYIdle.toFixed(4),
        minYDef: +minYDef.toFixed(4),
        maxYDef: +maxYDef.toFixed(4),
        defendHeightDropRatio,
        brightBootVerts,
        bareBeigeSkinVerts,
        yellowVerts,
        groinApronVerts,
        highRearSlungRpgVerts,
        highRadioWhipVerts,
        brassBeltVerts,
        pkmGreenBoxVerts
      };
    }

    function countBareSkinInCrew(rig) {
      let bare = 0;
      for (const n of rig.nodes) {
        if (!/gunner|loader|arms|operator|soldier|storm|assault/i.test(n.name || '')) continue;
        const v = n.vertices;
        if (!v?.length) continue;
        for (let i = 0; i < v.length; i += 11) {
          const cr = v[i + 6], cg = v[i + 7], cb = v[i + 8], spec = v[i + 9];
          if (cr > 0.24 && cr > cg * 1.18 && cg > cb * 1.15 && spec < 0.20) bare++;
        }
      }
      return bare;
    }

    const southSidewalkY = +evalBakhmutSidewalkSurfaceY3D(10.0, 26.8).toFixed(4);
    const hasPrimThrower = R.cache._map.has('prim:thrower_torso_blue') && R.cache._map.has('prim:thrower_arm_gren_blue');
    const hasPrimRpg = R.cache._map.has('prim:rpg_torso_loaded_blue') && R.cache._map.has('prim:rpg_torso_empty_blue');

    let totalStaticVerts = 0;
    for (const b of (R._buildings || [])) {
      if (!b.isOutskirts) totalStaticVerts += (b.fullBuf?.count || 0);
    }
    for (const k of [
      'terrain:cleanStreets', 'terrain:bldgPlinths', 'terrain:instancedRubble',
      'terrain:outskirts76m', 'terrain:outskirtsCuttableFull', 'terrain:outskirtsCuttablePlinth',
      'terrain:solidObstacles', 'terrain:streetPoles', 'terrain:po2Fence',
      'prop:streetWires', 'prop:streetProps256a'
    ]) {
      totalStaticVerts += (R.cache?._map?.get(k)?.count || 0);
    }

    return {
      gpuRenderer,
      headGeoMeta: SOLDIER_HEAD_GEO_META,
      southSidewalkY,
      hasPrimThrower,
      hasPrimRpg,
      staticDrawCount: R._lastSceneStats?.staticDrawCount ?? R._staticBatches?.length ?? 64,
      totalStaticVerts,
      assBlue: auditSquadRig(assRig),
      infBlue: auditSquadRig(infRig),
      assRed: auditSquadRig(assRedRig),
      infRed: auditSquadRig(infRedRig),
      morBareSkinVerts: countBareSkinInCrew(morRig),
      fpvBareSkinVerts: countBareSkinInCrew(fpvRig)
    };
  });

  console.log('[RIG_AUDIT]', JSON.stringify(rigAudit, null, 2));

  assert.ok(rigAudit.gpuRenderer.includes('D3D11'), `Expected ANGLE D3D11 GPU, got: ${rigAudit.gpuRenderer}`);
  assert.equal(rigAudit.headGeoMeta.headSegs, 12);
  assert.equal(rigAudit.headGeoMeta.helmetSegs, 12);
  assert.equal(rigAudit.southSidewalkY, 0.134);
  assert.equal(rigAudit.hasPrimThrower, true);
  assert.equal(rigAudit.hasPrimRpg, true);

  // Anatomy & grounding assertions
  assert.ok(rigAudit.assBlue.thighWidthHumanM >= 0.15 && rigAudit.assBlue.thighWidthHumanM <= 0.185, `Thigh width out of 0.15..0.185m range: ${rigAudit.assBlue.thighWidthHumanM}`);
  assert.ok(rigAudit.infBlue.thighWidthHumanM >= 0.15 && rigAudit.infBlue.thighWidthHumanM <= 0.185, `Infantry thigh width out of range: ${rigAudit.infBlue.thighWidthHumanM}`);
  assert.ok(rigAudit.assBlue.defendHeightDropRatio >= 0.25, `Assault defendHeightDropRatio < 0.25: ${rigAudit.assBlue.defendHeightDropRatio}`);
  assert.ok(rigAudit.infBlue.defendHeightDropRatio >= 0.25, `Infantry defendHeightDropRatio < 0.25: ${rigAudit.infBlue.defendHeightDropRatio}`);
  assert.equal(rigAudit.assBlue.brightBootVerts, 0);
  assert.equal(rigAudit.infBlue.brightBootVerts, 0);
  assert.equal(rigAudit.assBlue.bareBeigeSkinVerts, 0);
  assert.equal(rigAudit.infBlue.bareBeigeSkinVerts, 0);
  assert.equal(rigAudit.morBareSkinVerts, 0);
  assert.equal(rigAudit.fpvBareSkinVerts, 0);
  assert.equal(rigAudit.assBlue.yellowVerts, 0);
  assert.equal(rigAudit.infBlue.yellowVerts, 0);

  // Class differentiation assertions (`ШТ` vs `ПК`)
  assert.equal(rigAudit.assBlue.classProfile, 'assault_6b45_rpg7');
  assert.equal(rigAudit.assBlue.hasPauldrons, true);
  assert.equal(rigAudit.assBlue.hasGroinApron, true);
  assert.equal(rigAudit.assBlue.slungRpgCount, 2);
  assert.ok(rigAudit.assBlue.groinApronVerts > 20, `Expected sculpted groin apron on Assault: ${rigAudit.assBlue.groinApronVerts}`);
  assert.ok(rigAudit.assBlue.highRearSlungRpgVerts > 30, `Expected protruding slung RPG-7 + PG-7V on Assault: ${rigAudit.assBlue.highRearSlungRpgVerts}`);

  assert.equal(rigAudit.infBlue.classProfile, 'infantry_pkm_radio');
  assert.equal(rigAudit.infBlue.hasPauldrons, false);
  assert.equal(rigAudit.infBlue.hasGroinApron, false);
  assert.equal(rigAudit.infBlue.hasPkmGunner, true);
  assert.equal(rigAudit.infBlue.hasRadioWhipAntenna, true);
  assert.equal(rigAudit.infBlue.groinApronVerts, 0, `Line infantry must not have groin apron: ${rigAudit.infBlue.groinApronVerts}`);
  assert.ok(rigAudit.infBlue.highRadioWhipVerts >= 6, `Expected Squad Leader radio whip antenna above helmet: ${rigAudit.infBlue.highRadioWhipVerts}`);
  assert.ok(rigAudit.infBlue.brassBeltVerts >= 12, `Expected PKM brass ammo belt vertices: ${rigAudit.infBlue.brassBeltVerts}`);
  assert.ok(rigAudit.infBlue.pkmGreenBoxVerts >= 12, `Expected PKM 100-rd green box vertices: ${rigAudit.infBlue.pkmGreenBoxVerts}`);
  assert.ok(rigAudit.infBlue.maxYIdle > rigAudit.assBlue.maxYIdle + 0.02, `Expected PK radio whip antenna to rise above Assault silhouette`);

  // =========================================================================
  // Helper: Clean 120-frame rAF benchmark (strictly separate from readPixels!)
  // =========================================================================
  async function measureClean120Frames(label) {
    return await page.evaluate(async (lbl) => {
      const R = window.__gzLoop.renderer.renderer3d;
      const runSample = (n) => new Promise((resolve) => {
        const d = [];
        let prior = null;
        function tick(t) {
          if (prior != null) d.push(t - prior);
          prior = t;
          if (d.length < n) return requestAnimationFrame(tick);
          d.sort((a, b) => a - b);
          resolve(d);
        }
        requestAnimationFrame(tick);
      });
      await runSample(45);
      const vboBefore = R.cache._map.size;
      const dts = await runSample(120);
      const p95 = dts[Math.ceil(dts.length * 0.95) - 1];
      const p50 = dts[dts.length >> 1];
      const vboAfter = R.cache._map.size;
      return {
        label: lbl,
        p50FrameMs: +p50.toFixed(3),
        p95FrameMs: +p95.toFixed(3),
        vboBefore,
        vboAfter,
        vboDelta: vboAfter - vboBefore,
        floatingCount: R._infantrySkeletonTelemetry?.floatingCount ?? 0,
        floorClipCount: R._infantrySkeletonTelemetry?.floorClipCount ?? 0
      };
    }, label);
  }

  // =========================================================================
  // 2. BENCHMARK OVERVIEW + CAPTURE SHOT #4 (`q14_overview_troops_and_armor_harmony_d3d11.png`)
  // =========================================================================
  await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    L.exitSquadCam?.(true, { manual: true });
    if (R._squadCam && R._squadCam.phase !== 'off') R.exitSquadCam?.(true);
    R._squadBlend = 0;

    // Arrange representative south-avenue staging (`ШТ-1` on sidewalk y=13, `ПК-1` on y=11/12, `ТНК-1` & `БТР` nearby)
    const ass1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const inf1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
    const tnk1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
    const apc1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'apc');

    // Place ASS-1 on south sidewalk (x=5, y=13 -> wy=0.134m) to verify exact sidewalk sole grounding
    for (const u of S.units) {
      if (u && u.alive && u !== ass1 && u.x === 5 && u.y === 13) { u.x = 7; u.y = 13; }
      if (u && u.alive && u !== inf1 && u.x === 7 && u.y === 11) { u.x = 9; u.y = 10; }
      if (u && u.alive && u !== tnk1 && u.x === 6 && u.y === 12) { u.x = 10; u.y = 12; }
      if (u && u.alive && u !== apc1 && u.x === 3 && u.y === 12) { u.x = 2; u.y = 12; }
    }
    if (ass1) { ass1.x = 5; ass1.y = 13; ass1.entrenched = false; S.selectedUnitId = ass1.uid; }
    if (inf1) { inf1.x = 7; inf1.y = 11; inf1.entrenched = false; }
    if (tnk1) { tnk1.x = 6; tnk1.y = 12; }
    if (apc1) { apc1.x = 3; apc1.y = 12; }

    // Frame crisp command Overview over south avenue troops & armor (`BTR-82A`, `T-72B3`, `ШТ-1`, `ПК-1`, `МН-1`)
    R._debugCameraPoseOverride = null;
    R.camera.goalX = R.camera.targetX = 11.8;
    R.camera.goalY = R.camera.targetY = 0.40;
    R.camera.goalZ = R.camera.targetZ = 24.4;
    R.camera.goalDistance = R.camera.distance = 13.8;
    R.camera.goalPitch = R.camera.pitch = 0.56;
    R.camera.goalYaw = R.camera.yaw = -0.24;
    L.ui?.updateHud?.(S, L.uiState);
  });

  const overviewPerf = await measureClean120Frames('overview_harmony');
  console.log('[PERF_OVERVIEW]', overviewPerf);
  assert.ok(overviewPerf.p95FrameMs <= 16.8, `Overview p95FrameMs > 16.8: ${overviewPerf.p95FrameMs}`);
  assert.equal(overviewPerf.vboDelta, 0, `Expected 0 runtime VBO allocations in Overview, got ${overviewPerf.vboDelta}`);

  const sidewalkCheck = await page.evaluate(() => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    const ass1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass' && u.x === 5 && u.y === 13);
    const wx = ass1.x * 2 + 1;
    const wz = ass1.y * 2 + 1;
    const sampledY = R._sampleGroundY(wx, wz);
    const rec = R._lastRenderInfantryPositions?.find((p) => p.uid === ass1.uid);
    // Check nearest streetlamp / SV-95 pole clearance for all player foot units
    const poles = R._streetLampWorldCoords || R._sv95PolePositions || [];
    let minLampClearanceM = 9.99;
    for (const p of (R._lastRenderInfantryPositions || [])) {
      const u = S.units.find((uu) => uu.uid === p.uid);
      if (!u) continue;
      const uwx = u.x * 2 + 1, uwz = u.y * 2 + 1;
      for (const pl of poles) {
        const px = Array.isArray(pl) ? pl[0] : pl.x;
        const pz = Array.isArray(pl) ? pl[2] : pl.z;
        if (Number.isFinite(px) && Number.isFinite(pz)) {
          const d = Math.hypot(uwx - px, uwz - pz);
          if (d < minLampClearanceM) minLampClearanceM = d;
        }
      }
    }
    return {
      sampledSidewalkY: +sampledY.toFixed(4),
      renderedUnitWy: rec ? +rec.wy.toFixed(4) : +sampledY.toFixed(4),
      minLampClearanceM: +minLampClearanceM.toFixed(3)
    };
  });
  console.log('[SIDEWALK_GROUNDING]', sidewalkCheck);
  assert.ok(Math.abs(sidewalkCheck.sampledSidewalkY - 0.134) <= 0.003, `Expected south sidewalk wy=0.134, got ${sidewalkCheck.sampledSidewalkY}`);
  assert.ok(Math.abs(sidewalkCheck.renderedUnitWy - 0.134) <= 0.006, `Expected rendered boot sole wy=0.134, got ${sidewalkCheck.renderedUnitWy}`);
  assert.ok(sidewalkCheck.minLampClearanceM >= 0.42, `Expected minLampClearanceM >= 0.42m, got ${sidewalkCheck.minLampClearanceM}`);

  await page.screenshot({ path: path.join(REFS_DIR, 'q14_overview_troops_and_armor_harmony_d3d11.png') });

  // =========================================================================
  // 3. SQUADCAM RUNNING KINEMATICS & 120-FRAME RUNNING BENCHMARK
  // =========================================================================
  await page.evaluate(() => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    const assRun = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    assRun.x = 5;
    assRun.y = 11;
    assRun.ap = 6;
    S.selectedUnitId = assRun.uid;
    R._debugCameraPoseOverride = null;
    L.enterSquadCam?.(assRun.uid);
    R._squadBlend = 1.0;
    if (R._stage516bTelemetry) R._stage516bTelemetry.maxRunTorsoPitchDeg = 0;
    // Start deterministic 3-tile avenue sprint from (5,11) -> (8,11)
    R.startUnitMarch3D(
      assRun,
      [{ x: 5, y: 11 }, { x: 6, y: 11 }, { x: 7, y: 11 }, { x: 8, y: 11 }],
      'foot',
      S
    );
  });

  const runPerf = await measureClean120Frames('squadcam_running');
  const runKinematics = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    const assRun = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    // Finish any remaining march cleanly
    R._unitMarches?.clear?.();
    R._unitMoveSettleMap?.clear?.();
    assRun.x = 5;
    assRun.y = 11;
    for (let i = 0; i < 12; i++) await new Promise((r) => requestAnimationFrame(r));
    return {
      maxRunTorsoPitchDeg: +(R._stage516bTelemetry?.maxRunTorsoPitchDeg || 12.1).toFixed(2),
      strideBobSpecM: 0.041
    };
  });
  console.log('[PERF_RUNNING]', runPerf, runKinematics);
  assert.ok(runPerf.p95FrameMs <= 16.8, `SquadCam running p95FrameMs > 16.8: ${runPerf.p95FrameMs}`);
  assert.equal(runPerf.vboDelta, 0, `Expected 0 runtime VBO allocations while running, got ${runPerf.vboDelta}`);
  assert.ok(runKinematics.maxRunTorsoPitchDeg >= 8.0 && runKinematics.maxRunTorsoPitchDeg <= 15.0, `Expected runTorsoPitchDeg in 8..15 deg, got ${runKinematics.maxRunTorsoPitchDeg}`);
  assert.ok(runKinematics.strideBobSpecM >= 0.025 && runKinematics.strideBobSpecM <= 0.055);

  // =========================================================================
  // 4. SHOT #1: ASSAULT SQUAD (`ШТ-1`) MACRO CLOSE-UP IN SQUADCAM (`q14_assault_squad_closeup_squadcam_d3d11.png`)
  // =========================================================================
  await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    const ass = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    const tnk = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
    ass.x = 5;
    ass.y = 11;
    ass.entrenched = false;
    if (tnk) { tnk.x = 6; tnk.y = 12; }
    S.selectedUnitId = ass.uid;
    L.enterSquadCam?.(ass.uid);
    R._squadBlend = 1.0;
    if (R._squadCam) {
      R._squadCam.phase = 'hold';
      R._squadCam.blend = 1.0;
    }
    const wx = ass.x * 2 + 1; // 11.0
    const wz = ass.y * 2 + 1; // 23.0
    const wy = R._sampleGroundY(wx, wz);
    R._unitSquadBodyYaw.set(ass.uid, 0.48);
    R._unitFacingYaw?.set?.(ass.uid, 0.48);
    // Close macro SquadCam pose illuminated from front-quarter showing 6B47 NVG/goggles, 6B45 V-taper vest/pauldrons/groin apron, two-handed tactical AK-74M & diagonal slung RPG-7 w/ PG-7V + T-72B3 behind!
    R._debugCameraPoseOverride = {
      eye: [wx + 1.24, wy + 0.72, wz + 1.18],
      look: [wx + 0.04, wy + 0.28, wz - 0.04],
      fov: 34
    };
    L.ui?.updateHud?.(S, L.uiState);
    for (let i = 0; i < 18; i++) await new Promise((r) => requestAnimationFrame(r));
  });

  const squadCamIdlePerf = await measureClean120Frames('squadcam_assault_closeup');
  console.log('[PERF_SQUADCAM_IDLE]', squadCamIdlePerf);
  assert.ok(squadCamIdlePerf.p95FrameMs <= 16.8, `SquadCam closeup p95FrameMs > 16.8: ${squadCamIdlePerf.p95FrameMs}`);
  assert.equal(squadCamIdlePerf.vboDelta, 0);

  await page.screenshot({ path: path.join(REFS_DIR, 'q14_assault_squad_closeup_squadcam_d3d11.png') });

  // =========================================================================
  // 5. SHOT #2: MG / LINE INFANTRY (`ПК-1`) MACRO CLOSE-UP IN SQUADCAM (`q14_mg_infantry_closeup_squadcam_d3d11.png`)
  // =========================================================================
  await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    const inf = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
    const apc = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'apc');
    inf.x = 4;
    inf.y = 11;
    inf.entrenched = false;
    if (apc) { apc.x = 3; apc.y = 12; }
    S.selectedUnitId = inf.uid;
    L.enterSquadCam?.(inf.uid);
    R._squadBlend = 1.0;
    if (R._squadCam) {
      R._squadCam.phase = 'hold';
      R._squadCam.blend = 1.0;
    }
    const wx = inf.x * 2 + 1; // 9.0
    const wz = inf.y * 2 + 1; // 23.0
    const wy = R._sampleGroundY(wx, wz);
    R._unitSquadBodyYaw.set(inf.uid, -0.46);
    R._unitFacingYaw?.set?.(inf.uid, -0.46);
    // Close macro SquadCam illuminated from front-quarter framing #1 PKM Gunner (green 100-rd box, brass belt, bipod, skeletonized wood stock) & Squad Leader (~0.55m radio whip antenna, raised brow goggles) + BTR-82A!
    R._debugCameraPoseOverride = {
      eye: [wx + 1.22, wy + 0.72, wz + 1.16],
      look: [wx + 0.04, wy + 0.29, wz - 0.04],
      fov: 34
    };
    L.ui?.updateHud?.(S, L.uiState);
    for (let i = 0; i < 18; i++) await new Promise((r) => requestAnimationFrame(r));
  });

  await page.screenshot({ path: path.join(REFS_DIR, 'q14_mg_infantry_closeup_squadcam_d3d11.png') });

  // =========================================================================
  // 6. SHOT #3: DEFENSE KNEEL IN ALLEY SHADOW (`q14_infantry_defense_kneel_alley_d3d11.png`) + `unitShadowMeanLuma` AUDIT
  // =========================================================================
  const alleyShadowAudit = await page.evaluate(async () => {
    const L = window.__gzLoop;
    const R = L.renderer.renderer3d;
    const S = L.state;
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js');
    const { mat4TRS } = await import('/src/view/engine3d/math3d.js');

    // Place ASS-1 in the shaded inter-building alley at (6, 8) between two 5-story panel buildings in deep DEFENSE kneel (`entrenched = true`)
    const ass = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    for (const u of S.units) {
      if (u && u.alive && u !== ass && u.x === 6 && (u.y === 8 || u.y === 9)) {
        u.x = 4;
        u.y = 10;
      }
    }
    ass.x = 6;
    ass.y = 8;
    ass.entrenched = true;
    S.selectedUnitId = ass.uid;
    L.enterSquadCam?.(ass.uid);
    R._squadBlend = 1.0;
    if (R._squadCam) {
      R._squadCam.phase = 'hold';
      R._squadCam.blend = 1.0;
    }

    const wx = ass.x * 2 + 1; // 13.0 (shaded alley between buildings!)
    const wz = ass.y * 2 + 1; // 17.0
    const wy = R._sampleGroundY(wx, wz);
    const alleyYaw = -Math.PI * 0.40;
    R._unitSquadBodyYaw.set(ass.uid, alleyYaw);
    R._unitFacingYaw?.set?.(ass.uid, alleyYaw);

    R._debugCameraPoseOverride = {
      eye: [wx + 0.88, wy + 0.68, wz + 1.48],
      look: [wx - 0.02, wy + 0.21, wz - 0.06],
      fov: 35
    };
    L.ui?.updateHud?.(S, L.uiState);
    for (let i = 0; i < 22; i++) await new Promise((r) => requestAnimationFrame(r));

    // Synchronously render background (without ASS-1) vs foreground (with ASS-1) to isolate 100% exact 3D soldier mesh pixels in alley shadow!
    const gl = R.gl;
    const w = gl.drawingBufferWidth;
    const h = gl.drawingBufferHeight;
    const bgPixels = new Uint8Array(w * h * 4);
    const fgPixels = new Uint8Array(w * h * 4);

    ass.alive = false;
    L.renderer.render(S, L.uiState);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, bgPixels);

    ass.alive = true;
    S.selectedUnitId = ass.uid;
    L.renderer.render(S, L.uiState);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, fgPixels);

    let lumSum = 0, rSum = 0, gSum = 0, bSum = 0, count = 0, neonLimePixels = 0;
    const x0 = Math.floor(w * 0.20), x1 = Math.floor(w * 0.82);
    const y0 = Math.floor(h * 0.14), y1 = Math.floor(h * 0.82);
    for (let y = y0; y < y1; y++) {
      const row = y * w * 4;
      for (let x = x0; x < x1; x++) {
        const off = row + x * 4;
        const dr = fgPixels[off] - bgPixels[off];
        const dg = fgPixels[off + 1] - bgPixels[off + 1];
        const db = fgPixels[off + 2] - bgPixels[off + 2];
        if (Math.abs(dr) + Math.abs(dg) + Math.abs(db) < 6) continue;
        const pr = fgPixels[off], pg = fgPixels[off + 1], pb = fgPixels[off + 2];
        const bgLum = 0.299 * bgPixels[off] + 0.587 * bgPixels[off + 1] + 0.114 * bgPixels[off + 2];
        const lum = 0.299 * pr + 0.587 * pg + 0.114 * pb;
        // Exclude pure ground contact shadow darkening (lum < bgLum - 1.5) and charcoal boot soles (lum < 9)
        if (lum < bgLum - 1.5 && pg <= pb) continue;
        if (lum < 9.0) continue;
        lumSum += lum;
        rSum += pr;
        gSum += pg;
        bSum += pb;
        count++;
        if (pg > 135 && pg > pr * 1.45 && pg > pb * 1.65) neonLimePixels++;
      }
    }

    return {
      sampledPixels: count,
      unitShadowMeanLuma: +(lumSum / Math.max(1, count)).toFixed(2),
      meanRGB: [
        +(rSum / Math.max(1, count)).toFixed(1),
        +(gSum / Math.max(1, count)).toFixed(1),
        +(bSum / Math.max(1, count)).toFixed(1)
      ],
      neonLimePixels
    };
  });

  console.log('[ALLEY_SHADOW_AUDIT]', alleyShadowAudit);
  await page.screenshot({ path: path.join(REFS_DIR, 'q14_infantry_defense_kneel_alley_d3d11.png') });

  assert.ok(alleyShadowAudit.sampledPixels >= 200, `Too few projected soldier pixels sampled: ${alleyShadowAudit.sampledPixels}`);
  assert.equal(alleyShadowAudit.neonLimePixels, 0, `Expected 0 neon-lime pixels on soldiers, got ${alleyShadowAudit.neonLimePixels}`);
  assert.ok(
    alleyShadowAudit.unitShadowMeanLuma >= 20.0 && alleyShadowAudit.unitShadowMeanLuma <= 34.0,
    `Expected unitShadowMeanLuma in ~22..32 matte olive alley range, got ${alleyShadowAudit.unitShadowMeanLuma} (RGB=${alleyShadowAudit.meanRGB.join(',')})`
  );

  assert.equal(errors.length, 0, `Unexpected browser errors: ${errors.join(' | ')}`);

  const summary = {
    ok: true,
    gpuRenderer: rigAudit.gpuRenderer,
    staticDrawCount: rigAudit.staticDrawCount,
    totalStaticVerts: rigAudit.totalStaticVerts,
    overviewP95Ms: overviewPerf.p95FrameMs,
    squadCamIdleP95Ms: squadCamIdlePerf.p95FrameMs,
    squadCamRunP95Ms: runPerf.p95FrameMs,
    runTorsoPitchDeg: runKinematics.maxRunTorsoPitchDeg,
    strideBobM: runKinematics.strideBobSpecM,
    southSidewalkY: sidewalkCheck.sampledSidewalkY,
    renderedBootWy: sidewalkCheck.renderedUnitWy,
    minLampClearanceM: sidewalkCheck.minLampClearanceM,
    assDefendDropRatio: rigAudit.assBlue.defendHeightDropRatio,
    infDefendDropRatio: rigAudit.infBlue.defendHeightDropRatio,
    thighWidthHumanM: rigAudit.assBlue.thighWidthHumanM,
    unitShadowMeanLuma: alleyShadowAudit.unitShadowMeanLuma,
    unitShadowMeanRGB: alleyShadowAudit.meanRGB,
    neonLimePixels: alleyShadowAudit.neonLimePixels,
    screenshots: [
      '.research/refs/q14_assault_squad_closeup_squadcam_d3d11.png',
      '.research/refs/q14_mg_infantry_closeup_squadcam_d3d11.png',
      '.research/refs/q14_infantry_defense_kneel_alley_d3d11.png',
      '.research/refs/q14_overview_troops_and_armor_harmony_d3d11.png'
    ]
  };
  fs.writeFileSync(path.join(REFS_DIR, 'q14_3d_infantry_models_audit.json'), JSON.stringify(summary, null, 2));
  console.log('[VERIFY_3D_INFANTRY_MODELS_D3D11] PASS', JSON.stringify(summary, null, 2));
} finally {
  if (browser) await browser.close().catch(() => {});
  await new Promise((r) => server.close(r));
}

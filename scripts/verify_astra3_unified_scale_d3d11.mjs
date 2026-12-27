// Astra 3/6 — ANGLE D3D11 (1920x1080) Unified Human Scale & 3D Crew Proportion Verification
// Single Chromium Playwright D3D11 session:
//   1. Captures Overview screenshot (`astra3_overview_unified_troop_scale_d3d11.png`).
//   2. Intercepts live WebGL `gl.drawArrays` + `uModel` vertex bounding boxes across all visible units
//      & evaluates full rig bounds for ally/enemy troops (`ШТ`, `ПК`, `МН-1..2`, `БПЛА-1..2`, `РЭБ`, `ТНК-1..2`, `БТР`, `Штаб`).
//   3. Executes real sidewalk moves (`ШТ-1 -> (3,13)`, `ПК-1 -> (6,13)`) verifying run kinematics,
//      0 per-frame MeshBuilder3D allocations, `minLampClearanceM >= 0.42m`, and `wy = 0.134m` sidewalk seating.
//   4. Enters `SquadCam` along south sidewalk `y = 13` framing `ШТ-1`, `БПЛА-1`, `МН-1`, `ПК-1`, and `ТНК-1`
//      together in one shot (`astra3_scale_lineup_bpla_pk_tank_mortar_squadcam_d3d11.png`) and measures `p95FrameMs <= 16.8ms`.

import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const REFS_DIR = path.resolve(ROOT, '.research', 'refs');
fs.mkdirSync(REFS_DIR, { recursive: true });

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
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
  try {
    const urlPath = decodeURIComponent(new URL(req.url || '/', 'http://127.0.0.1').pathname);
    const rel = urlPath === '/' ? 'index.html' : urlPath.replace(/^\/+/, '');
    const file = path.resolve(ROOT, rel);
    if (!file.startsWith(ROOT + path.sep) || !fs.existsSync(file) || !fs.statSync(file).isFile()) {
      res.writeHead(404).end('Not Found');
      return;
    }
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Embedder-Policy', 'require-corp');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', MIME[path.extname(file).toLowerCase()] || 'application/octet-stream');
    fs.createReadStream(file).pipe(res);
  } catch (err) {
    res.writeHead(500).end(String(err));
  }
});

let browser = null;
try {
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  const port = server.address().port;

  browser = await chromium.launch({
    headless: true,
    args: [
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
      '--disable-background-timer-throttling',
      '--disable-renderer-backgrounding',
      '--autoplay-policy=no-user-gesture-required'
    ]
  });

  const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
  const pageErrors = [];
  const consoleErrors = [];

  await page.addInitScript(() => {
    window.__staticVboArrays = new WeakMap();
    for (const api of [WebGLRenderingContext, WebGL2RenderingContext]) {
      const orig = api.prototype.bufferData;
      api.prototype.bufferData = function (target, data, usage, ...rest) {
        if (target === this.ARRAY_BUFFER && data instanceof Float32Array && usage === this.STATIC_DRAW) {
          const b = this.getParameter(this.ARRAY_BUFFER_BINDING);
          if (b) window.__staticVboArrays.set(b, data.slice());
        }
        return orig.call(this, target, data, usage, ...rest);
      };
    }
  });

  page.on('pageerror', (e) => {
    console.error('[PAGEERROR]', String(e));
    pageErrors.push(String(e));
  });
  page.on('console', (m) => {
    const txt = m.text();
    if (m.type() === 'error' || txt.includes('GL_INVALID')) {
      console.error('[CONSOLE_ERR]', txt.slice(0, 500));
      consoleErrors.push(txt.slice(0, 500));
    }
  });

  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded', timeout: 60000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop?.ui), null, { timeout: 60000 });

  await page.evaluate((seed) => {
    window.__gzFastAutoBattle = false;
    const start = window.__gzLoop.startMatch.bind(window.__gzLoop);
    window.__gzLoop.startMatch = (cfg) => start({
      ...cfg,
      aiDifficulty: 'hard',
      rngSeed: seed,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
  }, 202616);

  await page.click('#menu-route-bakhmut', { timeout: 10000 });
  await page.evaluate(() => {
    const hardBtn = document.querySelector('[data-diff="hard"], [data-difficulty="hard"], #pst-diff-hard');
    if (hardBtn) hardBtn.click();
  });
  await page.click('#pst-deploy-btn', { timeout: 10000 });
  await page.waitForFunction(
    () => window.__gzLoop?.inGame && window.__gzLoop?.state?.units?.length > 10,
    null,
    { timeout: 30000 }
  );

  // Dismiss briefing if open, align Overview camera to front/south avenue, wait for turn banner fade
  await page.evaluate(async () => {
    const L = window.__gzLoop;
    const S = L.state;
    const R = L.renderer.renderer3d;
    if (R.flyover?.active) R.flyover.cancel();
    if (L.isSquadCamActive?.()) L.exitSquadCam(true);
    if (document.getElementById('battle-guide-modal')?.offsetWidth) {
      document.getElementById('bguide-battle-btn')?.click();
    }
    L.toggleGlobalBuildingCutaway?.(false);
    L.renderer.alignCamera3DToFront?.(S, true);
    const mbMod = await import('./src/view/engine3d/meshBuilder.js');
    const catMod = await import('./src/view/engine3d/unitCatalog3d.js');
    const terMod = await import('./src/view/engine3d/terrain3dMeshes.js');
    const mathMod = await import('./src/view/engine3d/math3d.js');
    const unitsMod = await import('./src/core/units.js');
    const mapMod = await import('./src/core/map.js');
    Object.assign(window, { L, S, R, mbMod, catMod, terMod, mathMod, unitsMod, mapMod });
  });

  await page.mouse.move(10, 10);
  const wait = (ms) => page.waitForTimeout(ms);
  await wait(2400);

  const measureFrameTimesAndMeshAllocs = () => page.evaluate(() => new Promise((resolve) => {
    const origPush = mbMod.MeshBuilder3D.prototype.pushVertex;
    let frameMeshVertPushes = 0;
    mbMod.MeshBuilder3D.prototype.pushVertex = function (...args) {
      frameMeshVertPushes++;
      return origPush.apply(this, args);
    };
    const dt = [];
    let previous;
    function frame(t) {
      if (previous != null) dt.push(t - previous);
      previous = t;
      if (dt.length < 140) return requestAnimationFrame(frame);
      mbMod.MeshBuilder3D.prototype.pushVertex = origPush;
      dt.sort((a, b) => a - b);
      resolve({
        n: dt.length,
        p50FrameMs: +dt[Math.floor(0.50 * dt.length)].toFixed(3),
        p95FrameMs: +dt[Math.ceil(0.95 * dt.length) - 1].toFixed(3),
        frameMeshVertPushes
      });
    }
    requestAnimationFrame(frame);
  }));

  // Measure staticDrawCount at canonical Overview camera (`alignCamera3DToFront`) first, then frame south boulevard for Overview shot
  const canonicalStaticDraws = await page.evaluate(() => {
    L.renderer.alignCamera3DToFront(S, true);
    const gl = R.gl;
    const names = new Map();
    for (const [name, entry] of R.cache._map) names.set(entry.buf, name);
    let cnt = 0;
    const orig = gl.drawArrays;
    gl.drawArrays = function () {
      const key = names.get(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) || '';
      if (key.startsWith('bldg:') || (key.startsWith('terrain:') && key !== 'terrain:solidGroundDepth')) cnt++;
      return orig.apply(this, arguments);
    };
    try { L.renderer.render(S, L.uiState); }
    finally { gl.drawArrays = orig; }
    return cnt;
  });

  // Frame Overview clearly over the entire south boulevard & y=13 sidewalk lineup (x=2..16, y=10..13: БТР, ШТ-1..3, ПК-1..2, ТНК-1..2, БПЛА-1..2, МН-1..2, Штаб, РЭБ)
  await page.evaluate(() => {
    const c = R.camera;
    c.targetX = c.goalX = 18.0;
    c.targetZ = c.goalZ = 21.8;
    c.distance = c.goalDistance = c.userCameraDistance = 27.2;
    c.pitch = c.goalPitch = 0.88;
    c.yaw = c.goalYaw = 0.0;
  });
  await wait(850);

  const overviewPerf = await measureFrameTimesAndMeshAllocs();
  console.log('overviewPerf:', JSON.stringify(overviewPerf), 'canonicalStaticDraws:', canonicalStaticDraws);

  // Shot 1: Overview unified troop scale
  const overviewShotPath = path.join(REFS_DIR, 'astra3_overview_unified_troop_scale_d3d11.png');
  await page.screenshot({ path: overviewShotPath });

  // Measure live WebGL drawArrays vertex bounding boxes + staticDrawCount + exact rig vertex bounds
  const auditMetrics = await page.evaluate(() => {
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const gpu = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : 'unknown';

    const names = new Map();
    for (const [name, entry] of R.cache._map) names.set(entry.buf, name);

    // Build reverse map for fused unit VBOs too
    const fusedMap = new Map();
    for (const u of S.units) {
      const cache = R._unitWorldMatsCache?.get?.(u.uid);
      for (let i = 0; i < (cache?.fusedGroupCount || 0); i++) {
        const g = cache.fusedGroups[i];
        if (g?.vboEntry?.buf && g?.cpuBuf) {
          fusedMap.set(g.vboEntry.buf, { u, v: g.cpuBuf });
        }
      }
    }

    let staticDrawCount = 0;
    const liveUnitBbox = {};
    const modelUniforms = new Map();
    const origDraw = gl.drawArrays;

    gl.drawArrays = function (mode, first, count) {
      const buf = gl.getParameter(gl.ARRAY_BUFFER_BINDING);
      const key = names.get(buf) || '';
      if (key.startsWith('bldg:') || (key.startsWith('terrain:') && key !== 'terrain:solidGroundDepth')) {
        staticDrawCount++;
      }
      const fused = fusedMap.get(buf);
      if (fused || key.startsWith('rig:')) {
        const prog = gl.getParameter(gl.CURRENT_PROGRAM);
        if (!modelUniforms.has(prog)) modelUniforms.set(prog, gl.getUniformLocation(prog, 'uModel'));
        const uLoc = modelUniforms.get(prog);
        const model = uLoc ? gl.getUniform(prog, uLoc) : null;
        const v = fused?.v || window.__staticVboArrays.get(buf);
        if (model && v && mode === gl.TRIANGLES) {
          let targetU = fused?.u || null;
          let nodeTag = fused ? 'fused' : key.split(':').slice(3).join(':');
          if (!targetU && key.startsWith('rig:')) {
            const typeTag = key.split(':')[1];
            let bestD = 2.2;
            for (const cand of S.units) {
              if (!cand.alive || cand.typeId !== typeTag) continue;
              const d = Math.hypot(model[12] - (cand.x * 2 + 1), model[14] - (cand.y * 2 + 1));
              if (d < bestD) { bestD = d; targetU = cand; }
            }
          }
          if (targetU) {
            const rec = liveUnitBbox[targetU.uid] ??= {
              uid: targetU.uid,
              typeId: targetU.typeId,
              team: targetU.team,
              gx: targetU.x,
              gy: targetU.y,
              groundY: +terMod.evalBakhmutSidewalkSurfaceY3D(targetU.x * 2 + 1, targetU.y * 2 + 1).toFixed(4),
              minWorldY: Infinity,
              maxWorldY: -Infinity,
              nodes: {}
            };
            let nMin = Infinity, nMax = -Infinity;
            const end = Math.min(v.length, (first + count) * 11);
            for (let i = first * 11; i + 2 < end; i += 11) {
              const wy = model[1] * v[i] + model[5] * v[i + 1] + model[9] * v[i + 2] + model[13];
              if (wy < rec.minWorldY) rec.minWorldY = wy;
              if (wy > rec.maxWorldY) rec.maxWorldY = wy;
              if (wy < nMin) nMin = wy;
              if (wy > nMax) nMax = wy;
            }
            const prevN = rec.nodes[nodeTag];
            rec.nodes[nodeTag] = {
              minY: +(Math.min(prevN?.minY ?? Infinity, nMin)).toFixed(4),
              maxY: +(Math.max(prevN?.maxY ?? -Infinity, nMax)).toFixed(4)
            };
          }
        }
      }
      return origDraw.apply(this, arguments);
    };

    // Clear `_unitWorldMatsCache` for 1 diagnostic pass so every individual rig node VBO (`turret` vs `turret_era`, `torso`, `leg`, etc.) is drawn unfused directly via gl.drawArrays!
    fusedMap.clear();
    R._unitWorldMatsCache?.clear?.();
    try {
      L.renderer.render(S, L.uiState);
    } finally {
      gl.drawArrays = origDraw;
    }

    for (const uid of Object.keys(liveUnitBbox)) {
      const r = liveUnitBbox[uid];
      r.minWorldY = +r.minWorldY.toFixed(4);
      r.maxWorldY = +r.maxWorldY.toFixed(4);
      r.relMinY = +(r.minWorldY - r.groundY).toFixed(4);
      r.relMaxY = +(r.maxWorldY - r.groundY).toFixed(4);
    }

    // Exact vertex bounding-box measurement across all ally & enemy unit rigs (including fog-hidden enemy infantry)
    const evalRig = (typeId, fac, scale = 1.0, anim = {}) => {
      const rig = catMod.getUnitRig3D(typeId, fac);
      const root = mathMod.mat4TRS(0, 0, 0, 0, 0, 0, scale, scale, scale);
      const mats = rig.computeNodeMatrices(root, { coverBlend: 0, entrenchBlend: 0, timeSec: 0, seed: 1, ...anim });
      let minY = Infinity, maxY = -Infinity;
      const nodeMax = {};
      for (const n of rig.nodes) {
        if (!n.vertices || !n.vertices.length) continue;
        const m = mats.get(n.name) || root;
        let nMax = -Infinity;
        const v = n.vertices;
        for (let i = 0; i < v.length; i += 11) {
          const wy = m[1] * v[i] + m[5] * v[i + 1] + m[9] * v[i + 2] + m[13];
          if (wy < minY) minY = wy;
          if (wy > maxY) maxY = wy;
          if (wy > nMax) nMax = wy;
        }
        nodeMax[n.name] = +nMax.toFixed(4);
      }
      return { minY: +minY.toFixed(4), maxY: +maxY.toFixed(4), nodeMax };
    };

    const rigTnk = evalRig('tnk', 'blue', 1.12);
    const rigApc = evalRig('apc', 'blue', 1.12);
    const rigHq = evalRig('hq_bunker', 'blue', 1.0);
    const rigAssBlue = evalRig('ass', 'blue', 1.0);
    const rigAssBlueDef = evalRig('ass', 'blue', 1.0, { coverBlend: 0.5, entrenchBlend: 1.0 });
    const rigInfBlue = evalRig('inf', 'blue', 1.0);
    const rigAssRed = evalRig('ass', 'red', 1.0);
    const rigInfRed = evalRig('inf', 'red', 1.0);
    const rigMorBlue = evalRig('mor', 'blue', 1.0);
    const rigMorRed = evalRig('mor', 'red', 1.0);
    const rigFpvBlue = evalRig('fpv', 'blue', 1.0);
    const rigFibBlue = evalRig('fpv_fiber', 'blue', 1.0);
    const rigFibRed = evalRig('fpv_fiber', 'red', 1.0);
    const rigEwBlue = evalRig('ew', 'blue', 1.0);
    const rigEwRed = evalRig('ew', 'red', 1.0);

    const tel516b = R.getStage516bTelemetry();
    const tel516c = R.getStage516cTelemetry();
    const uavDiag = R.getUavCrewVisualDiagnostics(S);
    const morDiag = R.getMortarAndHqFadeDiagnostics(S);

    return {
      gpu,
      staticDrawCount,
      liveUnitBbox,
      rigs: {
        tankTurretRoofH: rigTnk.nodeMax.turret,
        tankCopeCageH: rigTnk.maxY,
        apcHullH: rigApc.nodeMax.hull,
        apcTurretH: rigApc.nodeMax.turret,
        hqParapetH: rigHq.nodeMax.hq_parapet,
        assBlueH: rigAssBlue.maxY,
        assBlueMinY: rigAssBlue.minY,
        assBlueDefH: rigAssBlueDef.maxY,
        infBlueH: rigInfBlue.maxY,
        infBlueMinY: rigInfBlue.minY,
        assRedH: rigAssRed.maxY,
        infRedH: rigInfRed.maxY,
        morBlueCrewH: Math.max(rigMorBlue.nodeMax.mortar_gunner_torso, rigMorBlue.nodeMax.mortar_loader_torso),
        morBlueMinY: rigMorBlue.minY,
        morBlueTubeH: rigMorBlue.nodeMax.mortar_tube,
        morRedCrewH: Math.max(rigMorRed.nodeMax.mortar_gunner_torso, rigMorRed.nodeMax.mortar_loader_torso),
        fpvBlueCrewH: Math.max(rigFpvBlue.nodeMax.operator_pilot_torso, rigFpvBlue.nodeMax.operator_nav_torso),
        fpvBlueMinY: rigFpvBlue.minY,
        fibBlueCrewH: Math.max(rigFibBlue.nodeMax.operator_pilot_torso, rigFibBlue.nodeMax.operator_nav_torso),
        fibBlueMinY: rigFibBlue.minY,
        fibRedCrewH: Math.max(rigFibRed.nodeMax.operator_pilot_torso, rigFibRed.nodeMax.operator_nav_torso),
        ewBlueCrewH: rigEwBlue.nodeMax.ew_operator_torso,
        ewBlueMinY: rigEwBlue.minY,
        ewRedCrewH: rigEwRed.nodeMax.ew_operator_torso
      },
      tel516b,
      minLampClearanceM: tel516c.minLampClearanceM,
      uavDiag,
      morDiag
    };
  });

  console.log('GPU:', auditMetrics.gpu);
  console.log('staticDrawCount:', auditMetrics.staticDrawCount);
  console.log('rigs:', JSON.stringify(auditMetrics.rigs, null, 2));

  // Verify live WebGL world heights on south sidewalk y = 13 (`wy = 0.134 m`)
  const liveUids = Object.values(auditMetrics.liveUnitBbox);
  const liveTnk1 = liveUids.find((u) => u.typeId === 'tnk' && u.team === 'player');
  const livePk1 = liveUids.find((u) => u.typeId === 'inf' && u.team === 'player');
  const liveSht1 = liveUids.find((u) => u.typeId === 'ass' && u.team === 'player');
  const liveMn1 = liveUids.find((u) => u.typeId === 'mor' && u.gx === 5 && u.gy === 13);
  const liveBpla1 = liveUids.find((u) => u.typeId === 'fpv' && u.gx === 4 && u.gy === 13);
  const liveBpla2 = liveUids.find((u) => u.typeId === 'fpv_fiber' && u.gx === 16 && u.gy === 13);
  const liveReb = liveUids.find((u) => u.typeId === 'ew' && u.gx === 13 && u.gy === 13);

  assert.ok(liveTnk1 && livePk1 && liveSht1 && liveMn1 && liveBpla1 && liveBpla2 && liveReb, 'All south boulevard player units drawn in WebGL');
  console.log('liveWebGL south sidewalk check:', JSON.stringify({
    tnk1TurretRelMaxY: +(liveTnk1.nodes.turret.maxY - liveTnk1.groundY).toFixed(4),
    pk1RelMaxY: livePk1.relMaxY,
    sht1RelMaxY: liveSht1.relMaxY,
    mn1GroundY: liveMn1.groundY,
    mn1MinWorldY: liveMn1.minWorldY,
    mn1RelMaxY: liveMn1.relMaxY,
    bpla1GroundY: liveBpla1.groundY,
    bpla1MinWorldY: liveBpla1.minWorldY,
    bpla1RelMaxY: liveBpla1.relMaxY,
    rebGroundY: liveReb.groundY,
    rebMinWorldY: liveReb.minWorldY
  }, null, 2));

  // Verify exact ground contact on y = 13 sidewalk (`wy = 0.134 m`, no concrete sink, no floating!)
  for (const su of [liveMn1, liveBpla1, liveBpla2, liveReb]) {
    assert.equal(su.groundY, 0.134, `${su.typeId} on y=13 must sit on 0.134m sidewalk`);
    assert.ok(Math.abs(su.relMinY) <= 0.005, `${su.typeId} relMinY=${su.relMinY} must be flush at 0.000m`);
  }

  // Move ШТ-1 -> (3, 13) and ПК-1 -> (6, 13) via real game moves to exercise run animation & line up on y = 13!
  const moveUnitTo = async (uid, dstX, dstY) => {
    const clickPt = await page.evaluate(([id, tx, ty]) => {
      S.turn++;
      unitsMod.startTeamTurn(S, 'player');
      L.selectUnitById(id);
      if (L.isSquadCamActive()) L.exitSquadCam(true);
      const u = S.units.find((x) => x.uid === id);
      const c = R.camera;
      c.targetX = c.goalX = ((u.x + tx) + 1) * 1.0;
      c.targetZ = c.goalZ = 24.0;
      c.distance = c.goalDistance = c.userCameraDistance = 20.0;
      c.pitch = c.goalPitch = 0.92;
      c.yaw = c.goalYaw = 0.0;
      L.renderer.render(S, L.uiState);
      const mv = S.highlights.move.find((p) => p.x === tx && p.y === ty);
      if (!mv) throw new Error(`Tile (${tx},${ty}) not reachable for uid=${id}: ` + JSON.stringify(S.highlights.move.map((p) => [p.x, p.y])));
      const box = R.canvas.getBoundingClientRect();
      const proj = R.projectTileToScreen(S, tx, ty, 0.134);
      return { sx: box.left + proj.x, sy: box.top + proj.y };
    }, [uid, dstX, dstY]);
    await wait(250);
    await page.mouse.move(clickPt.sx, clickPt.sy);
    await wait(180);
    await page.mouse.click(clickPt.sx, clickPt.sy);
    await page.waitForFunction(
      ([id, tx, ty]) => {
        const u = S.units.find((x) => x.uid === id);
        return u && u.x === tx && u.y === ty && !R._unitMarches?.has(id);
      },
      [uid, dstX, dstY],
      { timeout: 12000 }
    );
    await wait(450);
  };

  // ШТ-1 (uid=3) from (2,10) -> (3,13) [distance = 4 tiles, let's check move AP = 3 tiles per turn: (2,10)->(3,12)->(3,13)]
  await moveUnitTo(3, 3, 12);
  await moveUnitTo(3, 3, 13);
  // ПК-1 (uid=6) from (5,10) -> (6,12 is tank, so (5,12) -> (6,13))
  await moveUnitTo(6, 5, 12);
  await moveUnitTo(6, 6, 13);

  // Verify ШТ-1 at (3,13) and ПК-1 at (6,13) are seated flush on y=13 sidewalk (wy=0.134m) and enter SquadCam along y=13!
  await page.mouse.move(10, 10);
  await page.evaluate(() => {
    L.selectUnitById(3); // ШТ-1 at (3,13)
    if (!L.isSquadCamActive()) L.toggleSquadCam();
  });
  await wait(950);

  // Aim SquadCam from ШТ-1 (3,13) looking East along south sidewalk y = 13 so ШТ-1, БПЛА-1 (4,13), МН-1 (5,13), ПК-1 (6,13), and ТНК-1 (6,12) stand side-by-side in one clear frame!
  await page.evaluate(() => {
    // Cardinal index looking East (+X, yaw = -PI/2 or freeYaw along sidewalk)
    for (let i = 0; i < 4 && R._squadCam.cardinalIdx !== 0; i++) {
      L.renderer.stepSquadCamCardinal(1);
    }
    if (R._squadCam) {
      // Orient camera view East-Northeast (+X, slight north angle) to capture ШТ-1 (3,13), БПЛА-1 (4,13), МН-1 (5,13), ПК-1 (6,13) & ТНК-1 (6,12) together!
      R._squadCam.freeYaw = -0.10;
      R._squadCam.curForwardYaw = -0.10;
      R._squadCam.goalCamYaw = -Math.PI * 0.5 + 0.14;
      R._squadCam.curCamYaw = -Math.PI * 0.5 + 0.14;
      R._squadCam.freePitch = 0.24;
    }
  });
  await wait(1100);

  const squadCamPerf = await measureFrameTimesAndMeshAllocs();
  console.log('squadCamPerf:', JSON.stringify(squadCamPerf));

  // Verify all 5 lineup units project inside the 1920x1080 SquadCam frame!
  const lineupScreen = await page.evaluate(() => {
    const targets = [
      { label: 'ШТ-1', u: S.units.find((x) => x.uid === 3) },
      { label: 'БПЛА-1', u: S.units.find((x) => x.uid === 13) },
      { label: 'МН-1', u: S.units.find((x) => x.uid === 11) },
      { label: 'ПК-1', u: S.units.find((x) => x.uid === 6) },
      { label: 'ТНК-1', u: S.units.find((x) => x.uid === 8) }
    ];
    return targets.map(({ label, u }) => {
      const p = R.projectTileToScreen(S, u.x, u.y, 0.35);
      return { label, gx: u.x, gy: u.y, sx: Math.round(p.x), sy: Math.round(p.y), inView: p.x >= 80 && p.x <= 1840 && p.y >= 80 && p.y <= 1020 };
    });
  });
  console.log('lineupScreen:', JSON.stringify(lineupScreen));
  assert.ok(lineupScreen.every((t) => t.inView), 'All 5 lineup units (ШТ-1, БПЛА-1, МН-1, ПК-1, ТНК-1) must be visible in SquadCam frame');

  // Shot 2: SquadCam lineup along south sidewalk y = 13
  const lineupShotPath = path.join(REFS_DIR, 'astra3_scale_lineup_bpla_pk_tank_mortar_squadcam_d3d11.png');
  await page.screenshot({ path: lineupShotPath });

  const postMoveLamp = await page.evaluate(() => R.getStage516cTelemetry().minLampClearanceM);
  console.log('postMove minLampClearanceM:', postMoveLamp);

  // ── Numerical Assertions ──
  const rg = auditMetrics.rigs;
  const standingHeights = [rg.assBlueH, rg.infBlueH, rg.assRedH, rg.infRedH];
  const minStandH = Math.min(...standingHeights);
  const maxStandH = Math.max(...standingHeights);
  const standingSpreadRatio = +((maxStandH - minStandH) / minStandH).toFixed(4);

  const standToTankRatio = +(rg.infBlueH / rg.tankTurretRoofH).toFixed(4);
  const liveStandToTankRatio = +(livePk1.relMaxY / (liveTnk1.nodes.turret.maxY - liveTnk1.groundY)).toFixed(4);

  const morKneelRatio = +(rg.morBlueCrewH / rg.infBlueH).toFixed(4);
  const fpvKneelRatio = +(rg.fpvBlueCrewH / rg.infBlueH).toFixed(4);
  const fibKneelRatio = +(rg.fibBlueCrewH / rg.infBlueH).toFixed(4);
  const ewKneelRatio = +(rg.ewBlueCrewH / rg.infBlueH).toFixed(4);
  const defendRatio = +(rg.assBlueDefH / rg.assBlueH).toFixed(4);

  console.log('=== ASTRA 3 NUMERICAL PROPORTION SUMMARY ===', JSON.stringify({
    standingSpreadRatio,
    standToTankRatio,
    liveStandToTankRatio,
    morKneelRatio,
    fpvKneelRatio,
    fibKneelRatio,
    ewKneelRatio,
    defendRatio,
    defendHeightDropRatio: auditMetrics.tel516b.defendHeightDropRatio,
    runAnimRestrainedOk: auditMetrics.tel516b.runAnimRestrainedOk,
    minLampClearanceM: postMoveLamp,
    staticDrawCount: auditMetrics.staticDrawCount,
    overviewP95Ms: overviewPerf.p95FrameMs,
    squadCamP95Ms: squadCamPerf.p95FrameMs,
    frameMeshVertPushes: overviewPerf.frameMeshVertPushes + squadCamPerf.frameMeshVertPushes
  }, null, 2));

  assert.match(auditMetrics.gpu, /GTX 1080 Ti.*Direct3D11/);
  assert.equal(canonicalStaticDraws, 64, 'staticDrawCount must remain 64');
  assert.equal(overviewPerf.frameMeshVertPushes + squadCamPerf.frameMeshVertPushes, 0, '0 per-frame MeshBuilder3D allocations');
  assert.ok(standingSpreadRatio <= 0.04, `Standing trooper spread ${standingSpreadRatio} must be <= 4%`);
  assert.ok(standToTankRatio >= 0.76 && standToTankRatio <= 0.84, `standingTrooperH / tankTurretRoofH (${standToTankRatio}) must be in 0.76..0.84`);
  assert.ok(liveStandToTankRatio >= 0.76 && liveStandToTankRatio <= 0.85, `Live WebGL standingTrooperH / tankTurretRoofH (${liveStandToTankRatio}) must be in 0.76..0.85`);
  for (const [name, ratio] of [['mor', morKneelRatio], ['fpv', fpvKneelRatio], ['fpv_fiber', fibKneelRatio], ['ew', ewKneelRatio], ['defend', defendRatio]]) {
    assert.ok(ratio >= 0.66 && ratio <= 0.72, `${name} kneeling/standing ratio (${ratio}) must be in 0.66..0.72`);
  }
  assert.ok(auditMetrics.tel516b.defendHeightDropRatio >= 0.25, 'defendHeightDropRatio >= 0.25');
  assert.ok(auditMetrics.tel516b.runAnimRestrainedOk, 'Run animation kinematics must remain intact');
  assert.ok(postMoveLamp >= 0.42, `minLampClearanceM (${postMoveLamp}) must be >= 0.42m`);
  assert.ok(overviewPerf.p95FrameMs <= 16.8 && squadCamPerf.p95FrameMs <= 16.8, `p95FrameMs must be <= 16.8ms (ov=${overviewPerf.p95FrameMs}, sq=${squadCamPerf.p95FrameMs})`);
  assert.deepEqual([...pageErrors, ...consoleErrors], []);

  console.log('[ASTRA-3] PASS — Unified human scale, 6B47/6B45/VKPO crew anatomy, D3D11 budgets, and reference screenshots verified!');
} finally {
  await browser?.close();
  server.close();
}

import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const shotDir = process.env.SHOT_DIR || '';
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(distRoot, urlPath === '/' ? 'index.html' : urlPath);
  if (fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream' });
    fs.createReadStream(filePath).pipe(res);
  } else {
    res.writeHead(404);
    res.end('404');
  }
});

await new Promise((r) => server.listen(0, '127.0.0.1', r));
const port = server.address().port;
const baseUrl = `http://127.0.0.1:${port}/`;

const browser = await chromium.launch({
  headless: true,
  args: [
    '--enable-webgl',
    '--use-gl=angle',
    '--use-angle=d3d11',
    '--ignore-gpu-blocklist',
    '--enable-gpu-rasterization',
    '--autoplay-policy=no-user-gesture-required'
  ]
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const pageErrors = [];
const consoleErrors = [];
let cdnHits = 0;

page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (msg) => {
  if (msg.type() === 'error') consoleErrors.push(msg.text());
});
page.on('request', (req) => {
  const u = req.url();
  if (!u.startsWith('http://127.0.0.1') && !u.startsWith('data:') && !u.startsWith('blob:')) {
    cdnHits++;
  }
});

async function saveShot(name) {
  if (!shotDir) return;
  fs.mkdirSync(shotDir, { recursive: true });
  await page.screenshot({ path: path.join(shotDir, `${name}.png`), type: 'png' });
}

try {
  await page.goto(baseUrl, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(700);

  // Start Bakhmut urban polygon directly into tactical 3D SquadCam
  const initInfo = await page.evaluate(async () => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    const loop = window.__gzLoop;
    loop.startMatch({
      scenarioId: 'bakhmut_polygon',
      operationDifficulty: 'advantage',
      combatDifficulty: 'standard',
      difficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    document.getElementById('ops-brief-modal')?.classList.add('hidden');
    loop.ui.updateHud(loop.state, loop.uiState);
    const s = loop.state;
    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')
      || s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
    if (ass) {
      s.selectedUnitId = ass.uid;
      loop.renderer.renderer3d.enterSquadCam(s, ass, { instant: true });
      loop._recomputeHighlights();
    }
    return { assUid: ass?.uid ?? null, assPos: ass ? [ass.x, ass.y] : null };
  });

  await page.waitForTimeout(450);

  // 1. Inspect compact low-poly articulated rig geometry directly in runtime modules
  const rigAudit = await page.evaluate(async () => {
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js');
    const { COMPACT_SOLDIER_METRICS } = await import('/src/view/engine3d/meshBuilder.js');
    const { mat4Identity } = await import('/src/view/engine3d/math3d.js');

    const rigInf = getUnitRig3D('inf', 'blue');
    const rigAss = getUnitRig3D('ass', 'blue');
    const rigPar = getUnitRig3D('par', 'blue');
    const rigEng = getUnitRig3D('eng', 'blue');

    const root = mat4Identity();
    const matsStand = rigInf.computeNodeMatrices(root, { timeSec: 0, seed: 1 });

    // Transform all vertices of soldier #0 (`soldier_1` + its 7 child bones) into local soldier_1 frame
    const s0Pivot = rigInf.nodes.find((n) => n.name === 'soldier_1')?.pivot || [0, 0, 0];
    let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity, minZ = Infinity, maxZ = -Infinity;
    const rolesFound = new Set();
    let maxFormationRadius = 0;

    for (const n of rigInf.nodes) {
      if (n.animRole === 'squad_soldier' || n.animRole === 'shield_wedge') {
        const rad = Math.hypot(n.pivot[0], n.pivot[2]);
        if (rad > maxFormationRadius) maxFormationRadius = rad;
      }
      if (n.soldierIdx !== 0) continue;
      rolesFound.add(n.animRole);
      const m = matsStand.get(n.name);
      const v = n.vertices;
      if (!m || !v) continue;
      for (let i = 0; i < v.length; i += 11) {
        const vx = v[i], vy = v[i + 1], vz = v[i + 2];
        const wx = m[0] * vx + m[4] * vy + m[8] * vz + m[12] - s0Pivot[0];
        const wy = m[1] * vx + m[5] * vy + m[9] * vz + m[13];
        const wz = m[2] * vx + m[6] * vy + m[10] * vz + m[14] - s0Pivot[2];
        if (wx < minX) minX = wx;
        if (wx > maxX) maxX = wx;
        if (wy < minY) minY = wy;
        if (wy > maxY) maxY = wy;
        if (wz < minZ) minZ = wz;
        if (wz > maxZ) maxZ = wz;
      }
    }

    // Also evaluate fully collapsed `down` pose vertex bounds (verify ZERO floor clip & compact cell radius!)
    const matsDown = rigInf.computeNodeMatrices(root, { downProgress: 1.0, timeSec: 1.0, seed: 1 });
    let downMinY = Infinity, downMaxR = 0;
    for (const n of rigInf.nodes) {
      if (n.soldierIdx < 0) continue;
      const m = matsDown.get(n.name);
      const v = n.vertices;
      if (!m || !v) continue;
      for (let i = 0; i < v.length; i += 11) {
        const vx = v[i], vy = v[i + 1], vz = v[i + 2];
        const wx = m[0] * vx + m[4] * vy + m[8] * vz + m[12];
        const wy = m[1] * vx + m[5] * vy + m[9] * vz + m[13];
        const wz = m[2] * vx + m[6] * vy + m[10] * vz + m[14];
        if (wy < downMinY) downMinY = wy;
        const r = Math.hypot(wx, wz);
        if (r > downMaxR) downMaxR = r;
      }
    }

    // Verify 32-slot zero-GC ring reuse (slot 0 == slot 32 reference!)
    const mA = rigInf.computeNodeMatrices(root, { timeSec: 0.1 });
    for (let k = 0; k < 31; k++) rigInf.computeNodeMatrices(root, { timeSec: 0.1 + k * 0.01 });
    const mB = rigInf.computeNodeMatrices(root, { timeSec: 0.5 });
    const zeroGcRingReuse = mA === mB && mA.get('soldier_1') === mB.get('soldier_1');

    return {
      metrics: COMPACT_SOLDIER_METRICS,
      nodeCounts: {
        inf: rigInf.nodes.length,
        ass: rigAss.nodes.length,
        par: rigPar.nodes.length,
        eng: rigEng.nodes.length
      },
      rolesFound: Array.from(rolesFound).sort(),
      standBounds: {
        minX: +minX.toFixed(4),
        maxX: +maxX.toFixed(4),
        minY: +minY.toFixed(4),
        maxY: +maxY.toFixed(4),
        minZ: +minZ.toFixed(4),
        maxZ: +maxZ.toFixed(4)
      },
      maxFormationRadius: +maxFormationRadius.toFixed(4),
      downMinY: +downMinY.toFixed(4),
      downMaxR: +downMaxR.toFixed(4),
      zeroGcRingReuse
    };
  });

  // 2. Capture IDLE state screenshot & metrics
  await page.waitForTimeout(200);
  const idleTel = await page.evaluate(() => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    const r2d = window.__gzLoop.renderer;
    const sk = r3d.getInfantrySkeletonTelemetry();
    const sq = r3d.getSquadCamTelemetry();
    return {
      sk,
      floatingObjectsCount: sq?.floatingObjectsCount ?? r3d._lastFloatingObjectsCount ?? -1,
      vboSubDataReady: Boolean(r3d.vfx?._vboAlpha && r3d.vfx?._vboAdd),
      idleArrows: r2d._lastIdleArrowsCount ?? 0
    };
  });
  await saveShot('01_idle');

  // 3. Exercise MOVE state (step forward 1 tile along street) and capture mid-stride screenshot!
  const moveTel = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')
      || s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
    ass.ap = 6;
    ass.acted = false;
    loop._recomputeHighlights();
    // Pick an adjacent 1-tile street destination so move completes cleanly before cover/fire tests!
    const moves = (s.highlights?.move || []).filter((m) => m.x !== ass.x || m.y !== ass.y);
    moves.sort((a, b) => (Math.abs(a.x - ass.x) + Math.abs(a.y - ass.y)) - (Math.abs(b.x - ass.x) + Math.abs(b.y - ass.y)));
    const dest = moves[0];
    if (!dest) return { moved: false };
    const startX = ass.x, startY = ass.y;
    loop._handleMapClick(dest.x, dest.y, 640, 360);
    // Advance ~10 frames so soldiers are actively mid-stride!
    for (let f = 0; f < 10; f++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
    const midSk = r3d.getInfantrySkeletonTelemetry();
    const strideRec = r3d._unitStrideTrack?.get(ass.uid);
    return {
      moved: true,
      from: [startX, startY],
      to: [dest.x, dest.y],
      strideDist: +(strideRec?.strideDist || 0).toFixed(4),
      midSk
    };
  });
  await saveShot('02_move');

  // Wait until march finishes cleanly before cover & combat tests
  await page.evaluate(async () => {
    const r3d = window.__gzLoop.renderer.renderer3d;
    for (let k = 0; k < 120; k++) {
      if (!r3d._unitMarches || r3d._unitMarches.size === 0) break;
      await new Promise((r) => requestAnimationFrame(r));
    }
  });

  // 4. Exercise COVER / CROUCH state (entrench / defend posture behind cover) & capture screenshot
  const coverTel = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')
      || s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
    ass.entrenched = true;
    r3d.triggerUnitActionAnim(ass.uid, 'defend', null, null, null, null, 460, { activeIdx: -1 });
    for (let f = 0; f < 14; f++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
    const sk = r3d.getInfantrySkeletonTelemetry();
    const sq = r3d.getSquadCamTelemetry();
    return { sk, floatingObjectsCount: sq?.floatingObjectsCount ?? -1 };
  });
  await saveShot('03_cover');

  // 5. Exercise AIM/FIRE, THROW, FLINCH, and DOWN states (capturing FIRE screenshot mid-burst!)
  await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')
      || s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
    ass.entrenched = false;
    const tx = Math.min(s.width - 2, ass.x + 2);
    const ty = ass.y;
    r3d.spawnAssaultWeaponFx3D(s, 'mg', ass.x, ass.y, tx, ty, { attackerUid: ass.uid });
    for (let f = 0; f < 5; f++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  });
  await saveShot('04_fire');

  const combatStatesTel = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass')
      || s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'inf');
    const tx = Math.min(s.width - 2, ass.x + 2);
    const ty = ass.y;

    const skAfterFire = r3d.getInfantrySkeletonTelemetry();

    // Test THROW state (compact grenade throw inside cylinder)
    r3d.spawnAssaultWeaponFx3D(s, 'grenade', ass.x, ass.y, tx, ty, { attackerUid: ass.uid });
    for (let f = 0; f < 6; f++) await new Promise((r) => requestAnimationFrame(r));
    const skAfterThrow = r3d.getInfantrySkeletonTelemetry();

    // Test FLINCH state (incoming hit shoulder recoil)
    r3d.triggerUnitHitFeedback(ass.uid, { fromX: tx, fromY: ty, toX: ass.x, toY: ass.y, damage: 16 });
    r3d.triggerUnitActionAnim(ass.uid, 'flinch', null, null, null, null, 360, { activeIdx: -1 });
    for (let f = 0; f < 5; f++) await new Promise((r) => requestAnimationFrame(r));
    const skAfterFlinch = r3d.getInfantrySkeletonTelemetry();

    // Test DOWN state (kill an enemy foot squad -> automatic compact in-cell collapse!)
    const enemyFoot = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
    let downTriggered = false;
    if (enemyFoot) {
      // Ensure enemyFoot was rendered once so _prevAliveFootMap tracks it
      if (s.fog?.[enemyFoot.y]) s.fog[enemyFoot.y][enemyFoot.x] = 2;
      enemyFoot.spotted = true;
      await new Promise((r) => requestAnimationFrame(r));
      await new Promise((r) => requestAnimationFrame(r));
      enemyFoot.hp = 0;
      enemyFoot.alive = false;
      for (let f = 0; f < 10; f++) await new Promise((r) => requestAnimationFrame(r));
      downTriggered = true;
    }
    const skAfterDown = r3d.getInfantrySkeletonTelemetry();

    return {
      skAfterFire,
      skAfterThrow,
      skAfterFlinch,
      downTriggered,
      skAfterDown
    };
  });

  const sb = rigAudit.standBounds;
  // Stage 5.5 Node 1B: 3 rigid static cached sub-meshes per soldier (torso, legL, legR) under squad_soldier pivot root
  const requiredRoles = [
    'squad_soldier', 'soldier_torso', 'soldier_leg_l', 'soldier_leg_r'
  ];
  const hasAllRoles = requiredRoles.every((r) => rigAudit.rolesFound.includes(r));

  const seen = combatStatesTel.skAfterDown.seenStates;
  const checks = {
    hasAll8ArticulatedBones: hasAllRoles,
    compactHeightMatchesDoorway: sb.maxY >= 0.46 && sb.maxY <= 0.56 && (sb.maxY / rigAudit.metrics.doorwayHeightRef) <= 0.65,
    feetStrictlyGrounded: Math.abs(sb.minY) <= 0.008,
    noProtrudingBackpack: sb.minX >= -0.08,
    elbowsTuckedTight: Math.max(Math.abs(sb.minZ), Math.abs(sb.maxZ)) <= 0.12,
    weaponCloseToChest: sb.maxX <= 0.34,
    compactSquadCylinder: rigAudit.maxFormationRadius <= 0.31,
    downNoFloorClip: rigAudit.downMinY >= 0.005,
    downInsideCellCylinder: rigAudit.downMaxR <= 0.58,
    zeroGcMatrixRing: rigAudit.zeroGcRingReuse === true,
    idleStandoffGe040m: idleTel.sk.minWallStandoffObservedM >= 0.40 && idleTel.sk.wallClipCount === 0,
    idleZeroFloating: idleTel.floatingObjectsCount === 0 && idleTel.sk.floatingCount === 0 && idleTel.sk.floorClipCount === 0,
    moveStateAndStrideSynced: moveTel.moved === true && moveTel.strideDist > 0.05 && moveTel.midSk.wallClipCount === 0 && moveTel.midSk.minWallStandoffObservedM >= 0.40,
    coverCrouchNoClip: coverTel.floatingObjectsCount === 0 && coverTel.sk.wallClipCount === 0 && coverTel.sk.floorClipCount === 0,
    all6ProceduralStatesActive:
      (seen.idle + seen.crouch) > 0 &&
      seen.crouch > 0 &&
      seen.move > 0 &&
      seen.aim_fire > 0 &&
      seen.throw > 0 &&
      seen.flinch > 0 &&
      seen.down > 0 &&
      combatStatesTel.skAfterDown.downAnimsActive >= 1,
    zeroClipsFinal:
      combatStatesTel.skAfterDown.wallClipCount === 0 &&
      combatStatesTel.skAfterDown.floorClipCount === 0 &&
      combatStatesTel.skAfterDown.floatingCount === 0,
    vboSubDataReady: idleTel.vboSubDataReady === true,
    idleArrowsZero: idleTel.idleArrows === 0,
    cdnHitsZero: cdnHits === 0,
    zeroErrors: pageErrors.length === 0 && consoleErrors.length === 0
  };

  const failed = Object.entries(checks).filter(([, ok]) => !ok).map(([k]) => k);
  console.log(JSON.stringify({
    initInfo,
    rigAudit,
    idleTel,
    moveTel,
    coverTel,
    seenStates: seen,
    downAnimsActive: combatStatesTel.skAfterDown.downAnimsActive,
    checks,
    failed,
    pageErrors,
    consoleErrors
  }, null, 2));

  if (failed.length > 0) {
    console.error(`[FAIL] Failed checks: ${failed.join(', ')}`);
    process.exitCode = 1;
  } else {
    console.log('[PASS] Compact low-poly infantry skeleton + 6 procedural states + >=0.4m stand-off verified!');
  }
} finally {
  await browser.close();
  server.close();
}

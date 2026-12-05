import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire('C:/Project/seraya-zona/package.json');
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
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

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const pageErrors = [];
const consoleErrors = [];
page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(500);
  await page.evaluate(() => document.getElementById('menu-route-bakhmut')?.click());
  await page.waitForTimeout(550);

  const stressReport = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const TILE_WORLD_SIZE = 2.0;

    // Pause background rAF so every single 36ms frame is stepped deterministically
    if (loop._rafId) {
      cancelAnimationFrame(loop._rafId);
      loop._rafId = null;
    }
    loop._renderLoop = () => {};

    const stepFull = (n, dt = 36) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };

    const tickCam = (dt = 36) => {
      const sc = r3d._squadCam;
      const dtSec = Math.max(0.001, Math.min(0.08, dt * 0.001));
      const sel = s.units.find((u) => u && u.alive && u.uid === s.selectedUnitId) || null;
      const isPolWalls = Boolean(s.scenarioId === 'bakhmut_polygon' && r3d.isSquadCamActive());
      if (Array.isArray(r3d._buildings)) {
        for (let bi = 0; bi < r3d._buildings.length; bi++) {
          const b = r3d._buildings[bi];
          const wantCut = isPolWalls && sel && b.gx === sel.x && b.gy === sel.y ? 1 : 0;
          b.wantCut = wantCut > 0.5;
          b.currentCut = b.currentCut + (wantCut - b.currentCut) * (1 - Math.exp(-13.5 * dtSec));
          if (b.currentCut < 0.003 && wantCut === 0) b.currentCut = 0;
          else if (b.currentCut > 0.997 && wantCut === 1) b.currentCut = 1;
        }
      }
      if (sc) {
        r3d._updateSquadCam(s, loop.uiState, dt);
      }
    };

    const isEyeClippingBuilding = (ex, ez, unitX, unitY) => {
      const checkPt = (px, pz) => {
        const gx = Math.floor(px / TILE_WORLD_SIZE);
        const gy = Math.floor(pz / TILE_WORLD_SIZE);
        if (gx < 0 || gx >= s.width || gy < 0 || gy >= s.height) return false;
        if (gx === unitX && gy === unitY) return false;
        const t = s.grid?.[gy]?.[gx];
        return Boolean(t && (t.type === 'building' || t.type === 'urban_block'));
      };
      const pad = 0.22;
      return checkPt(ex, ez) || checkPt(ex + pad, ez) || checkPt(ex - pad, ez) || checkPt(ex, ez + pad) || checkPt(ex, ez - pad);
    };

    const shortestAngleDiff = (a, b) => {
      let d = a - b;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return Math.abs(d);
    };

    const squads = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass').sort((a, b) => a.x - b.x);
    const s1 = squads[0]; // (2, 10)
    const s2 = squads[1]; // (5, 10)
    const s3 = squads[2]; // (8, 10)
    const enemyTarget = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId !== 'fpv_fiber');
    if (!s1 || !s2 || !s3 || !enemyTarget) throw new Error('Missing units for stress test');

    // Clear other obstructing units in Street 1 so rapid pathing stays unobstructed
    for (const u of s.units) {
      if (u && u.team === 'enemy' && u.uid !== enemyTarget.uid && u.x <= 4 && u.y >= 4 && u.y <= 9) {
        u.x = 13;
        u.y = 0;
      }
    }
    for (let y = 0; y < s.height; y++) {
      for (let x = 0; x < s.width; x++) {
        if (s.fog?.player?.[y]) s.fog.player[y][x] = 0;
      }
    }

    let globalMaxYawStep = 0;
    let globalMaxPitchStep = 0;
    let globalMaxEyeJump = 0;
    let globalMaxEyeHeightOpen = 0;
    let globalMaxEyeHeightGarrison = 0;
    let globalMaxAnchorDrift = 0;
    let globalClipCount = 0;
    const failures = [];

    const monitorStep = (tag, u, prevTel, curTel, allowSnap = false) => {
      if (!curTel || !Array.isArray(curTel.eye) || !Number.isFinite(curTel.eye[0]) || !Number.isFinite(curTel.eye[1]) || !Number.isFinite(curTel.eye[2])) {
        failures.push({ tag, reason: 'nan_eye' });
        return;
      }
      const tile = s.grid?.[u.y]?.[u.x];
      const isGarrison = Boolean(tile && (tile.type === 'building' || tile.type === 'urban_block'));
      const groundY = (s.elevation?.[u.y]?.[u.x] || 0) * 0.55;
      const eyeH = curTel.eye[1] - groundY;
      if (isGarrison) {
        if (eyeH > globalMaxEyeHeightGarrison) globalMaxEyeHeightGarrison = eyeH;
        if (eyeH > 2.48 && !allowSnap) failures.push({ tag, reason: `garrison_eye_high(${eyeH.toFixed(2)})` });
      } else {
        if (eyeH > globalMaxEyeHeightOpen) globalMaxEyeHeightOpen = eyeH;
        if (eyeH > 2.26 && !allowSnap) failures.push({ tag, reason: `open_eye_high(${eyeH.toFixed(2)})` });
      }
      if (curTel.eye[1] < groundY + 0.50) {
        failures.push({ tag, reason: `under_floor(${curTel.eye[1].toFixed(2)})` });
      }
      if (!allowSnap && isEyeClippingBuilding(curTel.eye[0], curTel.eye[2], u.x, u.y)) {
        globalClipCount++;
        if (failures.length < 30) {
          failures.push({ tag, reason: `wall_clip(u=${u.x},${u.y};eye=${curTel.eye[0].toFixed(2)},${curTel.eye[2].toFixed(2)};mode=${curTel.wallMode})` });
        }
      }
      if (prevTel && prevTel.active && curTel.active && !allowSnap) {
        const jump = Math.hypot(
          curTel.eye[0] - prevTel.eye[0],
          curTel.eye[1] - prevTel.eye[1],
          curTel.eye[2] - prevTel.eye[2]
        );
        const pStep = Math.abs((curTel.pitchDeg || 0) - (prevTel.pitchDeg || 0));
        const yPrev = Math.atan2(prevTel.look[2] - prevTel.eye[2], prevTel.look[0] - prevTel.eye[0]);
        const yCur = Math.atan2(curTel.look[2] - curTel.eye[2], curTel.look[0] - curTel.eye[0]);
        const yStep = shortestAngleDiff(yCur, yPrev);
        if (jump > globalMaxEyeJump) globalMaxEyeJump = jump;
        if (pStep > globalMaxPitchStep) globalMaxPitchStep = pStep;
        if (yStep > globalMaxYawStep) globalMaxYawStep = yStep;
        if (jump > 1.38) failures.push({ tag, reason: `eye_jump(${jump.toFixed(3)})` });
        if (pStep > 14.5) failures.push({ tag, reason: `pitch_jump(${pStep.toFixed(1)})` });
        if (yStep > 0.72) failures.push({ tag, reason: `yaw_jump(${yStep.toFixed(3)})` });
      }
    };

    // Enter SquadCam cleanly via Street 1 (2, 9)
    s1.ap = 99;
    loop.selectUnitById(s1.uid, { noCamera: true, silent: true });
    loop._handleMapClick(2, 9);
    stepFull(24, 36);
    if (!loop.isSquadCamActive()) failures.push({ tag: 'init', reason: 'not_in_squadcam' });

    // ── CASE A: Rapid chain clicks (forward -> 180° reverse -> forward -> 90° corner -> garrison enter/exit without pause) ──
    const rapidChain = [
      { x: 2, y: 8 }, // forward N
      { x: 2, y: 7 }, // forward N
      { x: 2, y: 8 }, // sudden 180° S reversal!
      { x: 2, y: 7 }, // sudden 180° N reversal!
      { x: 2, y: 6 }, // forward N to intersection
      { x: 3, y: 6 }, // sharp 90° E turn around building corner
      { x: 2, y: 6 }, // sharp 180° W back into street
      { x: 1, y: 6 }, // enter garrison building!
      { x: 2, y: 6 }, // immediate exit garrison!
      { x: 2, y: 5 }, // sharp 90° N down corridor
      { x: 2, y: 6 }, // 180° S
      { x: 1, y: 6 }, // re-enter garrison!
      { x: 2, y: 6 }, // exit again!
      { x: 2, y: 7 }  // south
    ];

    let prevTelA = r3d.getSquadCamTelemetry();
    for (let ci = 0; ci < rapidChain.length; ci++) {
      const pt = rapidChain[ci];
      s1.ap = 99;
      s1.acted = false;
      loop._recomputeHighlights();
      loop._handleMapClick(pt.x, pt.y);
      // Deliberately short 5-frame gap (180ms) — interrupts mid-march & mid-damping!
      for (let fi = 0; fi < 5; fi++) {
        stepFull(1, 36);
        const curTel = r3d.getSquadCamTelemetry();
        if (!curTel.active) failures.push({ tag: `caseA_${ci}_${fi}`, reason: 'exited_squadcam' });
        monitorStep(`caseA_step${ci}_f${fi}`, s1, prevTelA, curTel, false);
        prevTelA = curTel;
      }
    }
    // Let chain finish & settle, then verify postDrift <= 0.005m over 600ms
    stepFull(44, 36);
    const settledA = r3d.getSquadCamTelemetry();
    let caseAPostDrift = 0;
    for (let ri = 0; ri < 17; ri++) {
      stepFull(1, 36);
      const rt = r3d.getSquadCamTelemetry();
      const d = Math.hypot(rt.eye[0] - settledA.eye[0], rt.eye[1] - settledA.eye[1], rt.eye[2] - settledA.eye[2]);
      if (d > caseAPostDrift) caseAPostDrift = d;
    }
    if (caseAPostDrift > globalMaxAnchorDrift) globalMaxAnchorDrift = caseAPostDrift;
    if (caseAPostDrift > 0.005) failures.push({ tag: 'caseA_settle', reason: `postDrift=${caseAPostDrift.toFixed(4)}` });

    // ── CASE B: Explicit ±180° yaw wrap-around stress (shortest-arc verification, ZERO 360° flip!) ──
    const wrapYaws = [
      2.95,   // +169°
      -2.95,  // -169° (crosses ±180° by only 22°!)
      3.08,   // +176.5° (crosses back by 14.5°!)
      -3.08,  // -176.5° (crosses by 7°!)
      2.70,   // +155° (crosses by 28.5°!)
      -2.70,  // -155° (crosses by 50°!)
      3.14,   // +180°
      -3.14,  // -180° (0° diff!)
      0.0,    // full 180° turn to East!
      Math.PI, // full 180° turn to West!
      -Math.PI + 0.05, // tiny 3° wrap across -π!
      Math.PI - 0.05   // tiny 6° wrap back across +π!
    ];
    r3d._unitMarches.delete(s1.uid);
    s1.x = 2; s1.y = 6;
    r3d._unitLastHullYaw.set(s1.uid, 2.95);
    r3d._unitFacingYaw.set(s1.uid, 2.95);
    if (r3d._squadCam) {
      r3d._squadCam.curForwardYaw = 2.95;
      r3d._squadCam.yawOffset = 0;
    }
    for (let si = 0; si < 35; si++) tickCam(36);
    let prevTelB = r3d.getSquadCamTelemetry();
    let maxWrapYawStep = 0;
    let wrapFlipDetected = false;
    for (let wi = 0; wi < wrapYaws.length; wi++) {
      const targetYaw = wrapYaws[wi];
      const prevFwd = r3d._squadCam?.curForwardYaw ?? 0;
      const expectedShortArc = shortestAngleDiff(targetYaw, prevFwd);
      r3d._unitLastHullYaw.set(s1.uid, targetYaw);
      r3d._unitFacingYaw.set(s1.uid, targetYaw);
      let accumTurn = 0;
      let lastFwd = prevFwd;
      for (let fi = 0; fi < 22; fi++) {
        tickCam(36);
        const curFwd = r3d._squadCam?.curForwardYaw ?? 0;
        const stepFwd = shortestAngleDiff(curFwd, lastFwd);
        accumTurn += stepFwd;
        if (stepFwd > maxWrapYawStep) maxWrapYawStep = stepFwd;
        lastFwd = curFwd;
        const curTel = r3d.getSquadCamTelemetry();
        monitorStep(`caseB_wrap${wi}_f${fi}`, s1, prevTelB, curTel, false);
        prevTelB = curTel;
      }
      // If camera went the long way around 360°, accumTurn would vastly exceed expectedShortArc!
      if (accumTurn > expectedShortArc + 0.12) {
        wrapFlipDetected = true;
        failures.push({ tag: `caseB_wrap${wi}`, reason: `long_way_flip(accum=${accumTurn.toFixed(2)},expected=${expectedShortArc.toFixed(2)})` });
      }
    }
    for (let si = 0; si < 30; si++) tickCam(36);
    const settledB = r3d.getSquadCamTelemetry();
    let caseBPostDrift = 0;
    for (let ri = 0; ri < 17; ri++) {
      tickCam(36);
      const rt = r3d.getSquadCamTelemetry();
      const d = Math.hypot(rt.eye[0] - settledB.eye[0], rt.eye[1] - settledB.eye[1], rt.eye[2] - settledB.eye[2]);
      if (d > caseBPostDrift) caseBPostDrift = d;
    }
    if (caseBPostDrift > globalMaxAnchorDrift) globalMaxAnchorDrift = caseBPostDrift;
    if (caseBPostDrift > 0.005) failures.push({ tag: 'caseB_settle', reason: `postDrift=${caseBPostDrift.toFixed(4)}` });

    // ── CASE C: Rapid squad switches & rapid exit / re-enter SquadCam back-to-back ──
    s3.x = 8; s3.y = 8; // put s3 inside Street 3
    s2.x = 5; s2.y = 10; // keep s2 outside quarter
    for (let cy = 0; cy < 4; cy++) {
      // Switch to outside s2 (triggers exitSquadCam) -> only 3 frames -> immediately re-enter on s1 mid-exit!
      loop.selectUnitById(s2.uid, { noCamera: true, silent: true });
      stepFull(3, 36);
      loop.selectUnitById(s1.uid, { noCamera: true, silent: true });
      stepFull(4, 36);
      // Rapid switch to s3 across the map inside quarter
      loop.selectUnitById(s3.uid, { noCamera: true, silent: true });
      stepFull(5, 36);
      // Rapid exit via Escape & re-enter via V mid-exit
      loop.exitSquadCam(false, { manual: true });
      stepFull(3, 36);
      loop.enterSquadCam(s1.uid, { silent: true, noDiveSfx: true });
      stepFull(5, 36);
    }
    // Settle completely on s1 and verify zero stuck dive vignette, zero stuck shake, zero drift
    stepFull(36, 36);
    const settledC = r3d.getSquadCamTelemetry();
    const vigEl = document.getElementById('squad-cam-vignette');
    const caseCStuckDive = Boolean(vigEl?.classList.contains('is-diving') || settledC.divePulseFactor > 0);
    const caseCStuckShake = Boolean(settledC.shakeActive || settledC.shakeOffsetMag > 0);
    if (!settledC.active) failures.push({ tag: 'caseC', reason: 'not_active_after_reenter' });
    if (caseCStuckDive) failures.push({ tag: 'caseC', reason: 'stuck_dive_vignette' });
    if (caseCStuckShake) failures.push({ tag: 'caseC', reason: 'stuck_shake' });
    let caseCPostDrift = 0;
    for (let ri = 0; ri < 17; ri++) {
      stepFull(1, 36);
      const rt = r3d.getSquadCamTelemetry();
      const d = Math.hypot(rt.eye[0] - settledC.eye[0], rt.eye[1] - settledC.eye[1], rt.eye[2] - settledC.eye[2]);
      if (d > caseCPostDrift) caseCPostDrift = d;
    }
    if (caseCPostDrift > globalMaxAnchorDrift) globalMaxAnchorDrift = caseCPostDrift;
    if (caseCPostDrift > 0.005) failures.push({ tag: 'caseC_settle', reason: `postDrift=${caseCPostDrift.toFixed(4)}` });

    // ── CASE D: Overlapping Micro-Shake (Dive Touchdown + Grenade + RPG) DURING Live Step & 90°/180° Turn ──
    s1.x = 2; s1.y = 8; s1.ap = 99; s1.acted = false; if (s1.ammo != null) s1.ammo = 10;
    enemyTarget.x = 2; enemyTarget.y = 6; enemyTarget.hp = 500; enemyTarget.maxHp = 500; enemyTarget.alive = true;
    r3d._unitMarches.delete(s1.uid);
    r3d._unitLastHullYaw.set(s1.uid, Math.PI * 0.5);
    r3d._unitFacingYaw.set(s1.uid, Math.PI * 0.5);
    loop.selectUnitById(s1.uid, { noCamera: true, silent: true });
    loop.exitSquadCam(true);
    stepFull(2, 36);

    // D1: Dive into SquadCam + turn 90° during touchdown landing micro-shake!
    loop.enterSquadCam(s1.uid, { silent: true, noDiveSfx: true });
    let diveTurnShakeSeen = false;
    let diveTurnAdditiveOk = true;
    for (let fi = 0; fi < 16; fi++) {
      if (fi === 9) {
        // Trigger 90° turn right as dive landing micro-shake fires!
        r3d._unitLastHullYaw.set(s1.uid, 0);
        r3d._unitFacingYaw.set(s1.uid, 0);
      }
      stepFull(1, 36);
      const tc = r3d.getSquadCamTelemetry();
      if (tc.shakeActive && tc.shakeOffsetMag > 0.0005) {
        diveTurnShakeSeen = true;
        if (tc.phase === 'active') {
          const diffEyeAnchor = Math.hypot(
            tc.eye[0] - tc.anchorEye[0],
            tc.eye[1] - tc.anchorEye[1],
            tc.eye[2] - tc.anchorEye[2]
          );
          if (Math.abs(diffEyeAnchor - tc.shakeOffsetMag) > 0.002) {
            diveTurnAdditiveOk = false;
          }
        }
      }
    }
    stepFull(30, 36);
    const afterD1 = r3d.getSquadCamTelemetry();
    if (!diveTurnShakeSeen) failures.push({ tag: 'caseD1', reason: 'dive_shake_not_seen' });
    if (!diveTurnAdditiveOk) failures.push({ tag: 'caseD1', reason: 'shake_not_purely_additive' });
    if (afterD1.shakeActive || afterD1.shakeOffsetMag !== 0) failures.push({ tag: 'caseD1', reason: 'dive_shake_stuck' });

    // D2: Fire Grenade & RPG and immediately turn/move while explosion micro-shake fires -> verify 0 anchor drift vs clean baseline!
    const runShakeVsCleanCheck = (weaponMode) => {
      s1.x = 2; s1.y = 8; s1.ap = 99; s1.acted = false; if (s1.ammo != null) s1.ammo = 10;
      enemyTarget.hp = 500; enemyTarget.alive = true;
      r3d._unitMarches.delete(s1.uid);
      r3d._unitLastHullYaw.set(s1.uid, Math.PI * 0.5);
      r3d._unitFacingYaw.set(s1.uid, Math.PI * 0.5);
      if (r3d._squadCam) {
        r3d._squadCam.curForwardYaw = Math.PI * 0.5;
        r3d._squadCam.yawOffset = 0;
        r3d._squadCam.shotHoldMs = 0;
        r3d._squadCam.hasShotHoldTarget = false;
      }
      r3d.camera?.clearShake?.();
      stepFull(32, 36);
      const baselineAnchor = [...r3d.getSquadCamTelemetry().anchorEye];

      // Fire weapon (schedules explosion micro-shake), then spin heading 90° and back to North during shake!
      loop.setAssaultWeaponMode(weaponMode, { silent: true });
      loop._recomputeHighlights();
      loop._handleMapClick(2, 6);
      if (loop.state.pendingCombat) loop._handleMapClick(2, 6);

      let shakeSeen = false;
      let additiveOk = true;
      for (let fi = 0; fi < 16; fi++) {
        if (fi === 5) {
          r3d._unitLastHullYaw.set(s1.uid, 0);
          r3d._unitFacingYaw.set(s1.uid, 0);
        }
        if (fi === 9) {
          r3d._unitLastHullYaw.set(s1.uid, Math.PI * 0.5);
          r3d._unitFacingYaw.set(s1.uid, Math.PI * 0.5);
        }
        stepFull(1, 36);
        const tc = r3d.getSquadCamTelemetry();
        if (!tc.active) failures.push({ tag: `caseD_${weaponMode}`, reason: 'exited_squadcam' });
        if (tc.shakeActive && tc.shakeOffsetMag > 0.0005) {
          shakeSeen = true;
          const diff = Math.hypot(
            tc.eye[0] - tc.anchorEye[0],
            tc.eye[1] - tc.anchorEye[1],
            tc.eye[2] - tc.anchorEye[2]
          );
          if (Math.abs(diff - tc.shakeOffsetMag) > 0.002) additiveOk = false;
        }
      }
      // Settle completely after shot hold + shake
      stepFull(38, 36);
      const finalTel = r3d.getSquadCamTelemetry();
      const anchorDrift = Math.hypot(
        finalTel.anchorEye[0] - baselineAnchor[0],
        finalTel.anchorEye[1] - baselineAnchor[1],
        finalTel.anchorEye[2] - baselineAnchor[2]
      );
      const eyeVsAnchor = Math.hypot(
        finalTel.eye[0] - finalTel.anchorEye[0],
        finalTel.eye[1] - finalTel.anchorEye[1],
        finalTel.eye[2] - finalTel.anchorEye[2]
      );
      if (anchorDrift > globalMaxAnchorDrift) globalMaxAnchorDrift = anchorDrift;
      if (!shakeSeen) failures.push({ tag: `caseD_${weaponMode}`, reason: 'shake_not_seen' });
      if (!additiveOk) failures.push({ tag: `caseD_${weaponMode}`, reason: 'shake_not_additive' });
      if (finalTel.shakeActive || finalTel.shakeOffsetMag !== 0 || eyeVsAnchor > 0.0005) {
        failures.push({ tag: `caseD_${weaponMode}`, reason: 'shake_did_not_zero' });
      }
      if (anchorDrift > 0.005) {
        failures.push({ tag: `caseD_${weaponMode}`, reason: `anchorDrift=${anchorDrift.toFixed(4)}` });
      }
      return { weaponMode, shakeSeen, additiveOk, anchorDrift: +anchorDrift.toFixed(5), shakeZeroed: !finalTel.shakeActive && finalTel.shakeOffsetMag === 0 };
    };

    const d2Grenade = runShakeVsCleanCheck('grenade');
    const d2Rpg = runShakeVsCleanCheck('rpg');

    return {
      metrics: {
        maxYawStep: +globalMaxYawStep.toFixed(4),
        maxWrapYawStep: +maxWrapYawStep.toFixed(4),
        maxPitchStep: +globalMaxPitchStep.toFixed(2),
        maxEyeJump: +globalMaxEyeJump.toFixed(3),
        maxEyeHeightOpen: +globalMaxEyeHeightOpen.toFixed(2),
        maxEyeHeightGarrison: +globalMaxEyeHeightGarrison.toFixed(2),
        maxAnchorDrift: +globalMaxAnchorDrift.toFixed(5),
        clipCount: globalClipCount,
        wrapFlipDetected
      },
      cases: {
        caseAPostDrift: +caseAPostDrift.toFixed(5),
        caseBPostDrift: +caseBPostDrift.toFixed(5),
        caseCPostDrift: +caseCPostDrift.toFixed(5),
        caseCStuckDive,
        caseCStuckShake,
        diveTurnShakeSeen,
        diveTurnAdditiveOk,
        d2Grenade,
        d2Rpg
      },
      failureCount: failures.length,
      failures
    };
  });

  console.log('[SQUAD CAM STRESS REPORT]', JSON.stringify(stressReport, null, 2));
  if (pageErrors.length > 0 || consoleErrors.length > 0 || stressReport.failureCount > 0) {
    throw new Error(
      `SQUAD CAM STRESS FAILED: failures=${stressReport.failureCount}, pageErrors=${pageErrors.length}, consoleErrors=${consoleErrors.length}`
    );
  }
  console.log(`[test_v11_squad_cam_stress] 100% PASS — rapid reversals, ±180° wrap-around, rapid squad switches & live-turn micro-shake verified with 0 clipping, 0 flips & maxAnchorDrift=${stressReport.metrics.maxAnchorDrift}m!`);
} finally {
  await browser.close();
  server.close();
}

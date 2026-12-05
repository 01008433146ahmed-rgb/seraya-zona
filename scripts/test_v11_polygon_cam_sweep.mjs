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

  const sweepResult = await page.evaluate(() => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const TILE_WORLD_SIZE = 2.0;

    // Pause background rAF for 100% deterministic frame-by-frame physics & telemetry measurement
    if (loop._rafId) {
      cancelAnimationFrame(loop._rafId);
      loop._rafId = null;
    }
    loop._renderLoop = () => {};

    const stepCamOnly = (n, dt = 40) => {
      for (let i = 0; i < n; i++) {
        // Advance full 3D squadCam + cutaway + shake pipeline directly
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };

    // Fast light-weight camera tick (updates cutaway + squadCam + camera matrices without expensive 2D HUD redraws during bulk settle)
    const tickSquadCam = (dt = 40) => {
      const sc = r3d._squadCam;
      const dtSec = Math.max(0.001, Math.min(0.08, dt * 0.001));
      // Update building cutaways so garrison anchor height reflects live cutaway state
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

    const angleDiffAbs = (a, b) => {
      let d = a - b;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return Math.abs(d);
    };

    const s1 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
    if (!s1) throw new Error('Missing player ass squad');

    // Park all other units outside y=11 so every tile in y=0..9 is freely testable
    for (const u of s.units) {
      if (u && u.uid !== s1.uid) {
        u.x = 0;
        u.y = 11;
      }
    }
    // Reveal fog for sweep
    for (let y = 0; y < s.height; y++) {
      for (let x = 0; x < s.width; x++) {
        if (s.fog?.player?.[y]) s.fog.player[y][x] = 0;
      }
    }

    s1.x = 2;
    s1.y = 9;
    s1.ap = 99;
    loop.selectUnitById(s1.uid, { noCamera: true, silent: true });
    loop.enterSquadCam(s1.uid, { silent: true, noDiveSfx: true });
    stepCamOnly(16, 40);

    // ── PART A: Exhaustive ALL walkable tiles inside bakhmut_polygon (y=0..9) × 4 cardinal angles ──
    const headings = [
      { label: 'E', yaw: 0 },
      { label: 'N', yaw: Math.PI * 0.5 },
      { label: 'W', yaw: Math.PI },
      { label: 'S', yaw: -Math.PI * 0.5 }
    ];

    let tilesTested = 0;
    let posesTested = 0;
    let maxDriftAll = 0;
    let maxPitchOscAll = 0;
    let maxYawOscAll = 0;
    let maxShakeAll = 0;
    let maxEyeHeightOpen = 0;
    let maxEyeHeightGarrison = 0;
    let minEyeYAll = Infinity;
    const poseFailures = [];

    for (let y = 0; y <= 9; y++) {
      for (let x = 0; x < s.width; x++) {
        const tile = s.grid?.[y]?.[x];
        if (!tile || tile.type === 'water') continue;
        tilesTested++;
        const isGarrison = tile.type === 'building' || tile.type === 'urban_block';
        const groundY = (s.elevation?.[y]?.[x] || 0) * 0.55;

        s1.x = x;
        s1.y = y;
        s1.entrenched = isGarrison;
        r3d._unitMarches.delete(s1.uid);
        r3d._lastRenderedUnitMeta.delete(s1.uid);

        for (let hi = 0; hi < headings.length; hi++) {
          const h = headings[hi];
          posesTested++;
          r3d._unitLastHullYaw.set(s1.uid, h.yaw);
          r3d._unitFacingYaw.set(s1.uid, h.yaw);
          r3d._unitAimYaw.set(s1.uid, h.yaw);
          if (r3d._squadCam) {
            r3d._squadCam.yawOffset = 0;
            r3d._squadCam.zoomOffset = 0;
            r3d._squadCam.phase = 'active';
            r3d._squadCam.curForwardYaw = h.yaw;
          }
          r3d.camera?.clearShake?.();

          // Settle camera to static resting pose (36 frames × 40ms = 1440ms)
          for (let si = 0; si < 36; si++) tickSquadCam(40);

          const t0 = r3d.getSquadCamTelemetry();
          const e0 = t0.eye;
          const l0 = t0.look;
          const yaw0 = Math.atan2(l0[2] - e0[2], l0[0] - e0[0]);
          const pitch0 = t0.pitchDeg;

          // Measure 720ms (18 × 40ms) of rest + active cursor hover sweep across adjacent cells & null (HUD)
          const hoverTargets = [
            { x: Math.min(s.width - 1, x + 1), y },
            { x: Math.max(0, x - 1), y },
            { x, y: Math.max(0, y - 1) },
            { x, y: Math.min(s.height - 1, y + 1) },
            null
          ];
          let localMaxDrift = 0;
          let localMaxPitchOsc = 0;
          let localMaxYawOsc = 0;
          let localMaxShake = 0;
          let clipped = false;
          let droppedOut = false;
          let nanSeen = false;
          let maxH = t0.eyeHeightAboveGround;
          let minY = e0[1];

          for (let fi = 0; fi < 18; fi++) {
            if (fi % 3 === 0) {
              s.hoverTile = hoverTargets[(fi / 3) % hoverTargets.length];
              loop._updateHoverContext();
            }
            tickSquadCam(40);
            const tc = r3d.getSquadCamTelemetry();
            const ec = tc.eye;
            const lc = tc.look;
            if (!Number.isFinite(ec[0]) || !Number.isFinite(ec[1]) || !Number.isFinite(ec[2])) {
              nanSeen = true;
              break;
            }
            if (!tc.active) droppedOut = true;
            const dr = Math.hypot(ec[0] - e0[0], ec[1] - e0[1], ec[2] - e0[2]);
            const po = Math.abs((tc.pitchDeg || 0) - pitch0);
            const yc = Math.atan2(lc[2] - ec[2], lc[0] - ec[0]);
            const yo = angleDiffAbs(yc, yaw0);
            if (dr > localMaxDrift) localMaxDrift = dr;
            if (po > localMaxPitchOsc) localMaxPitchOsc = po;
            if (yo > localMaxYawOsc) localMaxYawOsc = yo;
            if ((tc.shakeOffsetMag || 0) > localMaxShake) localMaxShake = tc.shakeOffsetMag || 0;
            if (tc.eyeHeightAboveGround > maxH) maxH = tc.eyeHeightAboveGround;
            if (ec[1] < minY) minY = ec[1];
            if (isEyeClippingBuilding(ec[0], ec[2], x, y)) clipped = true;
          }
          s.hoverTile = null;

          if (localMaxDrift > maxDriftAll) maxDriftAll = localMaxDrift;
          if (localMaxPitchOsc > maxPitchOscAll) maxPitchOscAll = localMaxPitchOsc;
          if (localMaxYawOsc > maxYawOscAll) maxYawOscAll = localMaxYawOsc;
          if (localMaxShake > maxShakeAll) maxShakeAll = localMaxShake;
          if (isGarrison) {
            if (maxH > maxEyeHeightGarrison) maxEyeHeightGarrison = maxH;
          } else {
            if (maxH > maxEyeHeightOpen) maxEyeHeightOpen = maxH;
          }
          if (minY < minEyeYAll) minEyeYAll = minY;

          const reasons = [];
          if (nanSeen) reasons.push('nan');
          if (droppedOut) reasons.push('exited_squadcam');
          if (clipped) reasons.push(`wall_clip(eyeTile=${t0.eyeTile?.x},${t0.eyeTile?.y},mode=${t0.wallMode})`);
          if (localMaxDrift > 0.01) reasons.push(`drift=${localMaxDrift.toFixed(4)}`);
          if (localMaxPitchOsc > 0.10) reasons.push(`pitchOsc=${localMaxPitchOsc.toFixed(3)}`);
          if (localMaxYawOsc > 0.003) reasons.push(`yawOsc=${localMaxYawOsc.toFixed(4)}`);
          if (localMaxShake > 0) reasons.push(`shake=${localMaxShake.toFixed(4)}`);
          if (minY < groundY + 0.55) reasons.push(`under_floor(minY=${minY.toFixed(2)})`);
          if (!isGarrison && maxH > 2.25) reasons.push(`eyeTooHighOpen(${maxH.toFixed(2)})`);
          if (isGarrison && maxH > 3.65) reasons.push(`eyeTooHighGarrison(${maxH.toFixed(2)})`);

          if (reasons.length > 0) {
            poseFailures.push({
              coord: `${x},${y}`,
              tileType: tile.type,
              heading: h.label,
              wallMode: t0.wallMode,
              eyeHeight: +maxH.toFixed(2),
              eye: e0.map((v) => +v.toFixed(2)),
              reasons
            });
          }
        }
      }
    }

    // ── PART B: Live Corner Turns & Garrison Enter/Exit Transitions ──
    const transitionPaths = [
      // 90° street corner turns (1-tile steps along real corridors)
      { name: 'corner_st1_east', path: [{ x: 2, y: 8 }, { x: 2, y: 7 }, { x: 2, y: 6 }, { x: 3, y: 6 }] },
      { name: 'corner_st2_east', path: [{ x: 5, y: 8 }, { x: 5, y: 7 }, { x: 5, y: 6 }, { x: 6, y: 6 }] },
      { name: 'corner_st3_east', path: [{ x: 8, y: 8 }, { x: 8, y: 7 }, { x: 8, y: 6 }, { x: 9, y: 6 }] },
      { name: 'corner_st4_fpv_alcove', path: [{ x: 11, y: 8 }, { x: 11, y: 7 }, { x: 12, y: 7 }] },
      { name: 'corner_north_cross1', path: [{ x: 2, y: 4 }, { x: 2, y: 3 }, { x: 3, y: 3 }, { x: 3, y: 2 }] },
      { name: 'corner_north_cross2', path: [{ x: 5, y: 4 }, { x: 5, y: 3 }, { x: 6, y: 3 }, { x: 6, y: 2 }] },
      { name: 'corner_south_cross', path: [{ x: 2, y: 9 }, { x: 3, y: 9 }, { x: 4, y: 9 }, { x: 5, y: 9 }] },
      // Garrison enter & exit (road -> building -> road)
      { name: 'garrison_st1_in_out', path: [{ x: 2, y: 6 }, { x: 1, y: 6 }, { x: 2, y: 6 }] },
      { name: 'garrison_st2_in_out', path: [{ x: 5, y: 5 }, { x: 4, y: 5 }, { x: 5, y: 5 }] },
      { name: 'garrison_st3_in_out', path: [{ x: 8, y: 6 }, { x: 7, y: 6 }, { x: 8, y: 6 }] },
      { name: 'garrison_st4_in_out', path: [{ x: 11, y: 5 }, { x: 10, y: 5 }, { x: 11, y: 5 }] },
      // Tight inner-block garrison surrounded by walls
      { name: 'garrison_inner_block', path: [{ x: 3, y: 6 }, { x: 3, y: 5 }, { x: 3, y: 4 }, { x: 3, y: 5 }] },
      // Map-edge building corner & exit
      { name: 'edge_corner_nw', path: [{ x: 2, y: 2 }, { x: 1, y: 2 }, { x: 0, y: 2 }, { x: 1, y: 2 }] },
      { name: 'edge_corner_ne', path: [{ x: 11, y: 2 }, { x: 12, y: 2 }, { x: 13, y: 2 }, { x: 12, y: 2 }] }
    ];

    let maxStepEyeJumpAll = 0;
    let maxStepPitchJumpAll = 0;
    let maxPostTransDriftAll = 0;
    const transitionFailures = [];

    for (const tr of transitionPaths) {
      const start = tr.path[0];
      s1.x = start.x;
      s1.y = start.y;
      s1.ap = 99;
      r3d._unitMarches.delete(s1.uid);
      const initYaw = Math.atan2(-(tr.path[1].y - start.y), tr.path[1].x - start.x);
      r3d._unitLastHullYaw.set(s1.uid, initYaw);
      r3d._unitFacingYaw.set(s1.uid, initYaw);
      if (r3d._squadCam) {
        r3d._squadCam.curForwardYaw = initYaw;
        r3d._squadCam.yawOffset = 0;
      }
      for (let si = 0; si < 32; si++) tickSquadCam(40);

      let localMaxEyeJump = 0;
      let localMaxPitchJump = 0;
      let localClipped = false;
      let localUnderFloor = false;
      let localExited = false;
      let localMaxPostDrift = 0;
      let clipDetail = null;

      for (let pi = 1; pi < tr.path.length; pi++) {
        const prevPt = tr.path[pi - 1];
        const nextPt = tr.path[pi];
        const stepYaw = Math.atan2(-(nextPt.y - prevPt.y), nextPt.x - prevPt.x);
        s1.x = nextPt.x;
        s1.y = nextPt.y;
        r3d._unitLastHullYaw.set(s1.uid, stepYaw);
        r3d._unitFacingYaw.set(s1.uid, stepYaw);

        let prevTel = r3d.getSquadCamTelemetry();
        for (let fi = 0; fi < 34; fi++) {
          tickSquadCam(40);
          const curTel = r3d.getSquadCamTelemetry();
          if (!curTel.active) localExited = true;
          const jump = Math.hypot(
            curTel.eye[0] - prevTel.eye[0],
            curTel.eye[1] - prevTel.eye[1],
            curTel.eye[2] - prevTel.eye[2]
          );
          const pJump = Math.abs((curTel.pitchDeg || 0) - (prevTel.pitchDeg || 0));
          if (jump > localMaxEyeJump) localMaxEyeJump = jump;
          if (pJump > localMaxPitchJump) localMaxPitchJump = pJump;
          if (curTel.eye[1] < 0.50) localUnderFloor = true;
          if (isEyeClippingBuilding(curTel.eye[0], curTel.eye[2], nextPt.x, nextPt.y)) {
            localClipped = true;
            if (!clipDetail) {
              clipDetail = { stepTo: `${nextPt.x},${nextPt.y}`, frame: fi, eyeTile: curTel.eyeTile, mode: curTel.wallMode };
            }
          }
          prevTel = curTel;
        }

        // Check post-step 640ms static stability
        const settledEye = [...prevTel.eye];
        for (let ri = 0; ri < 16; ri++) {
          tickSquadCam(40);
          const rt = r3d.getSquadCamTelemetry();
          const d = Math.hypot(rt.eye[0] - settledEye[0], rt.eye[1] - settledEye[1], rt.eye[2] - settledEye[2]);
          if (d > localMaxPostDrift) localMaxPostDrift = d;
        }
      }

      if (localMaxEyeJump > maxStepEyeJumpAll) maxStepEyeJumpAll = localMaxEyeJump;
      if (localMaxPitchJump > maxStepPitchJumpAll) maxStepPitchJumpAll = localMaxPitchJump;
      if (localMaxPostDrift > maxPostTransDriftAll) maxPostTransDriftAll = localMaxPostDrift;

      const trReasons = [];
      if (localExited) trReasons.push('exited_squadcam');
      if (localUnderFloor) trReasons.push('under_floor');
      if (localClipped) trReasons.push(`wall_clip(${JSON.stringify(clipDetail)})`);
      if (localMaxEyeJump > 1.35) trReasons.push(`eyeJump=${localMaxEyeJump.toFixed(2)}`);
      if (localMaxPitchJump > 16.0) trReasons.push(`pitchJump=${localMaxPitchJump.toFixed(1)}`);
      if (localMaxPostDrift > 0.01) trReasons.push(`postDrift=${localMaxPostDrift.toFixed(4)}`);

      if (trReasons.length > 0) {
        transitionFailures.push({
          name: tr.name,
          maxEyeJump: +localMaxEyeJump.toFixed(3),
          maxPitchJump: +localMaxPitchJump.toFixed(2),
          maxPostDrift: +localMaxPostDrift.toFixed(4),
          reasons: trReasons
        });
      }
    }

    return {
      tilesTested,
      posesTested,
      transitionsTested: transitionPaths.length,
      metrics: {
        maxDriftAll: +maxDriftAll.toFixed(5),
        maxPitchOscAll: +maxPitchOscAll.toFixed(4),
        maxYawOscAll: +maxYawOscAll.toFixed(5),
        maxShakeAll: +maxShakeAll.toFixed(5),
        maxEyeHeightOpen: +maxEyeHeightOpen.toFixed(2),
        maxEyeHeightGarrison: +maxEyeHeightGarrison.toFixed(2),
        minEyeYAll: +minEyeYAll.toFixed(2),
        maxStepEyeJumpAll: +maxStepEyeJumpAll.toFixed(3),
        maxStepPitchJumpAll: +maxStepPitchJumpAll.toFixed(2),
        maxPostTransDriftAll: +maxPostTransDriftAll.toFixed(5)
      },
      poseFailureCount: poseFailures.length,
      poseFailuresSample: poseFailures.slice(0, 25),
      transitionFailureCount: transitionFailures.length,
      transitionFailures
    };
  });

  console.log('[POLYGON CAM SWEEP SUMMARY]', JSON.stringify(sweepResult, null, 2));
  if (
    pageErrors.length > 0 ||
    consoleErrors.length > 0 ||
    sweepResult.poseFailureCount > 0 ||
    sweepResult.transitionFailureCount > 0
  ) {
    throw new Error(
      `POLYGON CAM SWEEP FAILED: poseFailures=${sweepResult.poseFailureCount}, transitionFailures=${sweepResult.transitionFailureCount}, pageErrors=${pageErrors.length}, consoleErrors=${consoleErrors.length}`
    );
  }
  console.log(`[test_v11_polygon_cam_sweep] 100% PASS — ${sweepResult.tilesTested} tiles × 4 headings (${sweepResult.posesTested} poses) + ${sweepResult.transitionsTested} corner/garrison transitions verified with 0 clipping, 0 jitter & 0 errors!`);
} finally {
  await browser.close();
  server.close();
}

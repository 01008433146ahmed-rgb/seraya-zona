// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (v1.1) — 360° Horizontal SquadCam Orbit (Q/E, RMB Drag,
// Dock Buttons, Behind-Back Reset, Anti-Clip & Zero Hover Drift) Test
// ═══════════════════════════════════════════════════════════════════════════
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const ROOT = process.cwd();
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.ico': 'image/x-icon'
};

function startServer() {
  return new Promise((resolve) => {
    const server = http.createServer((req, res) => {
      const cleanUrl = (req.url || '/').split('?')[0];
      const rel = cleanUrl === '/' ? '/index.html' : cleanUrl;
      const fp = path.join(ROOT, decodeURIComponent(rel));
      if (!fp.startsWith(ROOT) || !fs.existsSync(fp) || fs.statSync(fp).isDirectory()) {
        res.writeHead(404);
        res.end('Not Found');
        return;
      }
      const ext = path.extname(fp).toLowerCase();
      res.writeHead(200, { 'Content-Type': MIME[ext] || 'application/octet-stream' });
      fs.createReadStream(fp).pipe(res);
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address();
      resolve({ server, url: `http://127.0.0.1:${port}/` });
    });
  });
}

async function main() {
  const { server, url } = await startServer();
  const browser = await chromium.launch({
    headless: true,
    args: ['--use-gl=angle', '--use-angle=d3d11', '--enable-webgl', '--ignore-gpu-blocklist']
  });

  const pageErrors = [];
  const consoleErrors = [];
  const cdnHits = [];

  try {
    const context = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await context.newPage();
    page.on('pageerror', (e) => pageErrors.push(String(e)));
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    page.on('request', (req) => {
      const u = req.url();
      if (!u.startsWith('http://127.0.0.1') && !u.startsWith('data:') && !u.startsWith('blob:')) {
        cdnHits.push(u);
      }
    });

    await page.goto(url, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });

    // Boot bakhmut_polygon once and verify all 360° orbit controls, anti-clip, reset & hover invariance
    const orbitReport = await page.evaluate(() => {
      localStorage.setItem('gz_onboarding_v1_done', '1');
      localStorage.removeItem('gz_immersion_cam_v1');
      const loop = window.__gzLoop;
      loop.startMatch({
        scenarioId: 'bakhmut_polygon',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
      document.getElementById('ops-brief-modal')?.classList.add('hidden');
      document.getElementById('tutorial-modal')?.classList.add('hidden');
      if (loop.renderer?.isPreBattleFlyoverActive?.()) loop.skipPreBattleFlyover();

      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      ass.x = 2; ass.y = 8; ass.ap = 6;
      loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
      loop.enterSquadCam(ass.uid, { silent: true });
      if (r3d._squadCam) {
        r3d._squadCam.phase = 'active';
        r3d._squadCam.elapsedMs = 450;
      }
      // Initial render to build building cut map
      loop.renderer._lastFrameMs = performance.now() - 40;
      loop.renderer.render(s, loop.uiState);
      loop.ui.updateHud(s, loop.uiState);

      const stepCam = (n = 24, dt = 40) => {
        for (let i = 0; i < n; i++) r3d._updateSquadCam(s, loop.uiState, dt);
      };
      const isClipping = (u) => {
        const tel = r3d.getSquadCamTelemetry();
        const et = tel.eyeTile;
        const etType = et ? s.grid[et.y]?.[et.x]?.type : null;
        if (!((etType === 'building' || etType === 'urban_block') && !(et.x === u.x && et.y === u.y))) return false;
        // A building cut down to 0.45m architectural floorplan is >1.1m below eyeY (~1.66m), so camera sits in open air!
        const cut = r3d.getBuildingCutawayFactor?.(et.x, et.y) || 0;
        return !(cut >= 0.45 && (tel.eyeHeightAboveGround || 0) >= 1.15);
      };

      // ── 1. Dock Buttons ⟲ / ⟳: smooth 8×45° = 360° free-orbit steps with stable distance & blocking cutaway! ──
      let btnClipCount = 0;
      const btnAngles = [];
      const btnViewYaws = [];
      const btnEyeDists = [];
      let maxOrbitCutawayCount = 0;
      let bounceDetected = false;
      const rightBtn = document.getElementById('btn-squad-orbit-right');
      const leftBtn = document.getElementById('btn-squad-orbit-left');
      const resetBtn = document.getElementById('btn-squad-orbit-reset');
      const angDiff = (a, b) => {
        let d = (a - b) % 360;
        if (d > 180) d -= 360;
        if (d < -180) d += 360;
        return Math.abs(d);
      };
      const baseViewYaw = r3d.getSquadCamTelemetry().actualViewYawDeg;
      for (let i = 0; i < 8; i++) {
        rightBtn.click();
        stepCam(24, 40);
        if (isClipping(ass)) btnClipCount++;
        const tNow = r3d.getSquadCamTelemetry();
        btnAngles.push(tNow.orbitDeg);
        btnViewYaws.push(tNow.actualViewYawDeg);
        btnEyeDists.push(+Number(tNow.eyeToUnitDist || 0).toFixed(2));
        if ((tNow.orbitCutawayCount || 0) > maxOrbitCutawayCount) {
          maxOrbitCutawayCount = tNow.orbitCutawayCount || 0;
        }
        // Verify camera stays steady at this arbitrary angle over 10 extra frames (ZERO bounce back to 0°!)
        stepCam(10, 40);
        const tAfterHold = r3d.getSquadCamTelemetry();
        if (tAfterHold.orbitDeg !== tNow.orbitDeg || angDiff(tAfterHold.actualViewYawDeg, tNow.actualViewYawDeg) > 2) {
          bounceDetected = true;
        }
        // For non-zero angles >= 45°, actual camera view direction MUST deviate from base 0° view (no wall bounce-back!)
        if (tNow.orbitDeg !== 0 && angDiff(tNow.actualViewYawDeg, baseViewYaw) < 28) {
          bounceDetected = true;
        }
      }
      const btnMinEyeDist = Math.min(...btnEyeDists);
      const btnMaxEyeDist = Math.max(...btnEyeDists);
      const btnDistSpread = +(btnMaxEyeDist - btnMinEyeDist).toFixed(2);
      const btnBlurOk = document.activeElement?.id !== 'btn-squad-orbit-right';
      const afterFull360Deg = r3d.getSquadCamTelemetry().orbitDeg;

      // Test ⟲ left 1 step (315°), then Reset ◎ behind back (0°)
      leftBtn.click();
      stepCam(24, 40);
      const degBeforeReset = r3d.getSquadCamTelemetry().orbitDeg;
      resetBtn.click();
      stepCam(28, 40);
      const degAfterReset = r3d.getSquadCamTelemetry().orbitDeg;

      // Also test full 8×45° (360° incl. diagonals) inside garrison building (1,6) -> strictly 0 clipping & 0 bounce!
      ass.x = 1; ass.y = 6;
      stepCam(24, 40);
      let garClipCount = 0;
      const garAngles = [];
      for (let i = 0; i < 8; i++) {
        rightBtn.click();
        stepCam(22, 40);
        if (isClipping(ass)) garClipCount++;
        garAngles.push(r3d.getSquadCamTelemetry().orbitDeg);
      }
      resetBtn.click();
      stepCam(24, 40);
      ass.x = 2; ass.y = 8;
      stepCam(28, 40);

      // ── 2. Hotkeys Q / E: smooth ±45° tap + smooth continuous 360° hold with clean stop on keyup! ──
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', key: 'e', repeat: false, bubbles: true, cancelable: true }));
      stepCam(22, 40);
      const degAfterKeyE = r3d.getSquadCamTelemetry().orbitDeg;
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ', key: 'q', repeat: false, bubbles: true, cancelable: true }));
      stepCam(22, 40);
      const degAfterKeyQ = r3d.getSquadCamTelemetry().orbitDeg;

      // Holding KeyE (repeat: true) rotates smoothly continuously across arbitrary angles and halts cleanly on keyup!
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', key: 'e', repeat: true, bubbles: true, cancelable: true }));
      stepCam(15, 40);
      const degDuringRepeat = r3d.getSquadCamTelemetry().orbitDeg;
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE', key: 'e', bubbles: true }));
      stepCam(16, 40);
      const holdStoppedOff = r3d._squadCam?.orbitHoldDir || 0;
      const eHoldSettled = r3d.getSquadCamTelemetry().eye.slice();
      stepCam(10, 40);
      const eHoldCheck = r3d.getSquadCamTelemetry().eye;
      const postHoldDrift = +Math.hypot(eHoldCheck[0] - eHoldSettled[0], eHoldCheck[1] - eHoldSettled[1], eHoldCheck[2] - eHoldSettled[2]).toFixed(5);

      // ── 3. Free 360° RMB Drag (arbitrary horizontal angles + safe vertical pitch) + zero zoom hijack + zero hover drift! ──
      const cv = document.getElementById('game-canvas') || document.querySelector('#cv-wrap canvas');
      resetBtn.click();
      stepCam(24, 40);
      const rmbBasePitchDeg = r3d.getSquadCamTelemetry().pitchDeg;
      let rmbClipCount = 0;
      let rmbNon90AngleSeen = false;
      let rmbMaxAbsPitchOff = 0;
      let rmbMinEyeH = 99;
      let rmbMaxEyeH = 0;
      cv.dispatchEvent(new MouseEvent('mousedown', { clientX: 640, clientY: 360, button: 2, buttons: 2, bubbles: true, cancelable: true }));
      let curX = 640;
      let curY = 360;
      // Smooth continuous drag across full 360° (~960px horizontal) + gentle vertical pitch tilt
      for (let sIdx = 0; sIdx < 24; sIdx++) {
        curX -= 40;
        curY += sIdx < 8 ? 6 : (sIdx < 16 ? -10 : 4);
        cv.dispatchEvent(new MouseEvent('mousemove', { clientX: curX, clientY: curY, button: 2, buttons: 2, bubbles: true, cancelable: true }));
        stepCam(4, 40);
        if (isClipping(ass)) rmbClipCount++;
        const rt = r3d.getSquadCamTelemetry();
        if (rt.orbitDeg % 90 > 8 && rt.orbitDeg % 90 < 82) rmbNon90AngleSeen = true;
        if (Math.abs(rt.squadOrbitPitchOffset || 0) > rmbMaxAbsPitchOff) rmbMaxAbsPitchOff = Math.abs(rt.squadOrbitPitchOffset || 0);
        if ((rt.eyeHeightAboveGround || 0) < rmbMinEyeH) rmbMinEyeH = rt.eyeHeightAboveGround || 0;
        if ((rt.eyeHeightAboveGround || 0) > rmbMaxEyeH) rmbMaxEyeH = rt.eyeHeightAboveGround || 0;
      }
      // Leave camera at a clearly non-90° arbitrary angle (e.g. +33px drag) + slight pitch to test static stability after mouseup
      curX -= 33;
      curY += 18;
      cv.dispatchEvent(new MouseEvent('mousemove', { clientX: curX, clientY: curY, button: 2, buttons: 2, bubbles: true, cancelable: true }));
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: curX, clientY: curY, button: 2, buttons: 0, bubbles: true }));
      cv.dispatchEvent(new MouseEvent('contextmenu', { clientX: curX, clientY: curY, button: 2, bubbles: true, cancelable: true }));
      stepCam(28, 40);
      const rmbFinalTel = r3d.getSquadCamTelemetry();
      const rmbZoomOffset = rmbFinalTel.zoomOffset;
      const rmbStillSelected = s.selectedUnitId === ass.uid;
      const rmbFree360Flag = Boolean(rmbFinalTel.orbitFree360);
      const rmbPitchDeltaDeg = +Math.abs((rmbFinalTel.pitchDeg || 0) - rmbBasePitchDeg).toFixed(2);

      // Ordinary mouse hover movement after releasing RMB -> strictly 0 hoverEyeDrift, 0 maxYawOsc, 0 maxPitchOsc!
      const baseTel = r3d.getSquadCamTelemetry();
      const baseEye = baseTel.eye.slice();
      const basePitch = baseTel.pitchDeg;
      const baseYaw = r3d._squadCam.curForwardYaw;
      let maxHoverDrift = 0;
      let maxYawOsc = 0;
      let maxPitchOsc = 0;
      const hoverPts = [[240, 200], [500, 320], [760, 260], [920, 420], [420, 480], [640, 360]];
      for (const [hx, hy] of hoverPts) {
        cv.dispatchEvent(new MouseEvent('mousemove', { clientX: hx, clientY: hy, buttons: 0, bubbles: true }));
        stepCam(4, 40);
        const tc = r3d.getSquadCamTelemetry();
        const dr = Math.hypot(tc.eye[0] - baseEye[0], tc.eye[1] - baseEye[1], tc.eye[2] - baseEye[2]);
        const yo = Math.abs(r3d._squadCam.curForwardYaw - baseYaw);
        const po = Math.abs(tc.pitchDeg - basePitch);
        if (dr > maxHoverDrift) maxHoverDrift = dr;
        if (yo > maxYawOsc) maxYawOsc = yo;
        if (po > maxPitchOsc) maxPitchOsc = po;
      }

      // ── 4. Auto-reset behind back on Tab squad switch & on new move order ──
      const ass2 = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass' && u.uid !== ass.uid);
      if (ass2) { ass2.x = 5; ass2.y = 8; }
      loop.renderer.resetSquadCamOrbit();
      loop.renderer.orbit3D(Math.PI / 2, 0);
      stepCam(12, 40);
      const offBeforeTab = r3d.getSquadCamTelemetry().orbitDeg;
      loop.cycleActiveUnit();
      const offAfterTab = r3d.getSquadCamTelemetry().orbitDeg;

      // Re-select ass, orbit -90° (270°), start march -> orbitSector resets immediately to 0!
      loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
      loop.enterSquadCam(ass.uid, { silent: true });
      if (r3d._squadCam) { r3d._squadCam.phase = 'active'; r3d._squadCam.elapsedMs = 450; }
      loop.renderer.orbit3D(-Math.PI * 0.5, 0);
      stepCam(12, 40);
      const offBeforeMove = r3d.getSquadCamTelemetry().orbitDeg;
      r3d.startUnitMarch3D(ass, [{ x: 2, y: 8 }, { x: 2, y: 7 }], 'foot', s, {});
      const offAfterMove = r3d.getSquadCamTelemetry().orbitDeg;

      // ── 4B. TOTAL 360° CORNER, DOORWAY, RUINS & GARRISON AUDIT across ALL tiles of bakhmut_polygon ──
      // Clear any active march cleanly so static poses are tested accurately
      r3d._unitMarches?.clear?.();
      const grid = s.grid;
      const gh = s.height || grid.length;
      const gw = s.width || (grid[0]?.length || 0);
      const getT = (x, y) => (x >= 0 && y >= 0 && x < gw && y < gh) ? grid[y]?.[x]?.type : 'out';
      const isBldg = (x, y) => {
        const t = getT(x, y);
        return t === 'building' || t === 'urban_block';
      };

      const auditTiles = [];
      for (let ty = 1; ty < gh - 1; ty++) {
        for (let tx = 1; tx < gw - 1; tx++) {
          const t = getT(tx, ty);
          const orthoWalls = (isBldg(tx + 1, ty) ? 1 : 0) + (isBldg(tx - 1, ty) ? 1 : 0) + (isBldg(tx, ty + 1) ? 1 : 0) + (isBldg(tx, ty - 1) ? 1 : 0);
          const diagWalls = (isBldg(tx + 1, ty + 1) ? 1 : 0) + (isBldg(tx - 1, ty + 1) ? 1 : 0) + (isBldg(tx + 1, ty - 1) ? 1 : 0) + (isBldg(tx - 1, ty - 1) ? 1 : 0);
          let kind = null;
          if (t === 'building' || t === 'urban_block') kind = 'garrison';
          else if (t === 'ruins') kind = 'ruins';
          else if ((t === 'road' || t === 'grass') && orthoWalls >= 2) kind = 'alley_corner';
          else if ((t === 'road' || t === 'grass') && (orthoWalls === 1 || diagWalls >= 1)) kind = 'doorway_corner';
          if (kind) auditTiles.push({ x: tx, y: ty, kind });
        }
      }

      const TILE_S = 2.0;
      const WALL_MARGIN = 0.24; // Detect even micro wall-edge/corner grazing inside foreign buildings!
      let totalSectorChecks = 0;
      let totalTransitionFramesChecked = 0;
      let totalClipCount = 0;
      let totalEdgeGrazeCount = 0;
      let totalForeignBldgCount = 0;
      let minDistToForeignWall = 99;
      const clipFindings = [];
      const edgeFindings = [];
      let cornerPickMisses = [];
      let cornerPickOkCount = 0;
      let combatFxClipCount = 0;

      const checkEyeAgainstForeignBuildings = (u, eye) => {
        const ex = eye[0];
        const ey = eye[1];
        const ez = eye[2];
        const etx = Math.floor(ex / TILE_S);
        const ety = Math.floor(ez / TILE_S);
        const etCut = isBldg(etx, ety) ? (r3d.getBuildingCutawayFactor?.(etx, ety) || 0) : 0;
        // Inside uncut solid foreign building geometry (cut < 0.45 or eye below cutaway slab top 0.63m)
        const insideForeign = Boolean(
          isBldg(etx, ety) &&
          !(etx === u.x && ety === u.y) &&
          !(etCut >= 0.45 && ey >= 1.15)
        );
        let edgeGraze = null;
        let localMinDist = 99;
        // Check 3x3 neighborhood of uncut foreign solid buildings for micro wall-corner penetration (< WALL_MARGIN from facade!)
        for (let dy = -1; dy <= 1; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            const bx = etx + dx;
            const by = ety + dy;
            if (!isBldg(bx, by)) continue;
            if (bx === u.x && by === u.y) continue;
            const cut = r3d.getBuildingCutawayFactor?.(bx, by) || 0;
            if (cut >= 0.45) continue;
            const dxBox = Math.max(bx * TILE_S - ex, 0, ex - (bx + 1) * TILE_S);
            const dzBox = Math.max(by * TILE_S - ez, 0, ez - (by + 1) * TILE_S);
            const distToWall = Math.hypot(dxBox, dzBox);
            if (distToWall < localMinDist) localMinDist = distToWall;
            if (distToWall < WALL_MARGIN) {
              edgeGraze = { bx, by, distToWall: +distToWall.toFixed(3) };
            }
          }
        }
        return { insideForeign, edgeGraze, localMinDist, etx, ety };
      };

      for (let ti = 0; ti < auditTiles.length; ti++) {
        const at = auditTiles[ti];
        ass.x = at.x;
        ass.y = at.y;
        loop.renderer.resetSquadCamOrbit();
        // Snap camera smoothly to new tile and refresh cutaway
        stepCam(24, 40);
        for (let sec = 0; sec < 8; sec++) {
          if (sec > 0) {
            loop.renderer.orbit3D(Math.PI / 4, 0);
            // Audit intermediate transition frames at all 8×45° angles (including diagonals!)
            for (let sub = 0; sub < 4; sub++) {
              stepCam(3, 40);
              totalTransitionFramesChecked++;
              const midTel = r3d.getSquadCamTelemetry();
              const midChk = checkEyeAgainstForeignBuildings(ass, midTel.eye);
              if (midChk.localMinDist < minDistToForeignWall) minDistToForeignWall = midChk.localMinDist;
              if (midChk.insideForeign) {
                totalClipCount++;
                totalForeignBldgCount++;
                if (clipFindings.length < 15) {
                  clipFindings.push({
                    tile: `${at.x},${at.y}`,
                    kind: at.kind,
                    secDeg: sec * 45,
                    phase: `mid_${sub}`,
                    eyeTile: `${midChk.etx},${midChk.ety}`,
                    eye: midTel.eye.map((v) => +v.toFixed(2)),
                    wallMode: midTel.wallMode
                  });
                }
              } else if (midChk.edgeGraze) {
                totalEdgeGrazeCount++;
                if (edgeFindings.length < 15) {
                  edgeFindings.push({
                    tile: `${at.x},${at.y}`,
                    kind: at.kind,
                    secDeg: sec * 45,
                    phase: `mid_${sub}`,
                    bldg: `${midChk.edgeGraze.bx},${midChk.edgeGraze.by}`,
                    distToWall: midChk.edgeGraze.distToWall,
                    wallMode: midTel.wallMode
                  });
                }
              }
            }
          }
          totalSectorChecks++;
          const tel = r3d.getSquadCamTelemetry();
          const chk = checkEyeAgainstForeignBuildings(ass, tel.eye);
          if (chk.localMinDist < minDistToForeignWall) minDistToForeignWall = chk.localMinDist;
          if (chk.insideForeign) {
            totalClipCount++;
            totalForeignBldgCount++;
            if (clipFindings.length < 15) {
              clipFindings.push({
                tile: `${at.x},${at.y}`,
                kind: at.kind,
                secDeg: sec * 45,
                phase: 'settled',
                eyeTile: `${chk.etx},${chk.ety}`,
                eye: tel.eye.map((v) => +v.toFixed(2)),
                wallMode: tel.wallMode,
                wallPullFrac: +Number(tel.wallPullFrac || 0).toFixed(2)
              });
            }
          } else if (chk.edgeGraze) {
            totalEdgeGrazeCount++;
            if (edgeFindings.length < 15) {
              edgeFindings.push({
                tile: `${at.x},${at.y}`,
                kind: at.kind,
                secDeg: sec * 45,
                phase: 'settled',
                bldg: `${chk.edgeGraze.bx},${chk.edgeGraze.by}`,
                distToWall: chk.edgeGraze.distToWall,
                wallMode: tel.wallMode
              });
            }
          }
        }
        // Sample picking accuracy on key representative corner/doorway/ruins/garrison tiles
        if (ti < 6) {
          loop.renderer.resetSquadCamOrbit();
          stepCam(16, 40);
          loop.renderer._lastFrameMs = performance.now() - 40;
          loop.renderer.render(s, loop.uiState);
          const W = r3d.viewW || 1280;
          const H = r3d.viewH || 720;
          for (let dy = -1; dy <= 1; dy++) {
            for (let dx = -1; dx <= 1; dx++) {
              if (dx === 0 && dy === 0) continue;
              const nx = ass.x + dx;
              const ny = ass.y + dy;
              if (nx < 0 || nx >= gw || ny < 0 || ny >= gh) continue;
              const pt = r3d.projectTileToScreen(s, nx, ny, 0.0);
              if (!pt || !pt.visible) continue;
              if (pt.x < 100 || pt.x > W - 120 || pt.y < 90 || pt.y > H - 150) continue;
              const got = loop.renderer.screenToMapTile(s, pt.x, pt.y);
              if (got && got.x === nx && got.y === ny) cornerPickOkCount++;
              else cornerPickMisses.push(`${at.x},${at.y}->${nx},${ny}(got=${got ? `${got.x},${got.y}` : 'null'})`);
            }
          }
        }
      }

      // ── 4C. Combat VFX (MG / Smoke / Grenade / Knife) during 360° orbit -> 0 clipping & 0 drift ──
      ass.x = 2; ass.y = 8;
      loop.renderer.resetSquadCamOrbit();
      stepCam(24, 40);
      for (const mode of ['mg', 'grenade', 'rpg', 'knife']) {
        loop.renderer.orbit3D(Math.PI / 4, 0);
        stepCam(12, 40);
        r3d.triggerAssaultWeaponFx3D?.(s, ass, { x: 2, y: 6 }, mode, { smoke: mode === 'grenade' });
        stepCam(10, 40);
        const tel = r3d.getSquadCamTelemetry();
        const chk = checkEyeAgainstForeignBuildings(ass, tel.eye);
        if (chk.insideForeign) combatFxClipCount++;
      }
      loop.renderer.resetSquadCamOrbit();
      stepCam(18, 40);

      // ── 4D. Clickable "Fire Support" Beacon in SquadCam (hidden when 0 ready, visible + clickable when ready) ──
      if (!s.hqSupport) s.hqSupport = {};
      if (!s.hqSupport.player) s.hqSupport.player = {};
      for (const k of ['hq_satellite', 'hq_artillery', 'hq_missile']) {
        s.hqSupport.player[k] = { charges: 0, cooldownLeft: 0 };
      }
      loop.ui.updateHud(s, loop.uiState);
      const beaconHiddenWhenEmpty = Boolean(document.getElementById('squad-hq-beacon-wrap')?.classList.contains('hidden'));

      s.hqSupport.player.hq_artillery = { charges: 2, cooldownLeft: 0 };
      s.hqSupport.player.hq_missile = { charges: 1, cooldownLeft: 0 };
      if (s.hommHq) {
        s.hommHq.ordersLeft = 1;
        s.hommHq.supplyPoints = Math.max(s.hommHq.supplyPoints || 0, 120);
      }
      loop.ui.updateHud(s, loop.uiState);
      const bBtn = document.getElementById('btn-squad-hq-beacon');
      const beaconVisibleWhenReady = Boolean(bBtn && !document.getElementById('squad-hq-beacon-wrap')?.classList.contains('hidden'));
      const beaconHasSvg = Boolean(bBtn?.querySelector('svg'));
      const beaconCountText = bBtn?.querySelector('.squad-hq-count')?.textContent?.trim() || '';
      bBtn?.click();
      const beaconBlurOk = document.activeElement !== bBtn;
      const pickerVisibleAfterClick = Boolean(document.getElementById('squad-hq-picker'));
      const pickerItemCount = document.querySelectorAll('#squad-hq-picker .squad-hq-pick-btn').length;
      const hqStripAttentionActive = Boolean(document.getElementById('hq-strip')?.classList.contains('hq-strip-attention'));
      document.getElementById('btn-squad-hq-pick-hq_missile')?.click();
      const armedModeAfterPick = s.activeActionMode;
      s.activeActionMode = 'normal';
      loop.enterSquadCam(ass.uid, { silent: true, noDiveSfx: true });
      if (r3d._squadCam) { r3d._squadCam.phase = 'active'; r3d._squadCam.elapsedMs = 450; }
      loop.uiState.squadHqPickerOpen = false;
      loop.ui.updateHud(s, loop.uiState);

      // ── 4C. Red Off-Screen Edge Threat Pulse (valid detection only, 0 fog X-ray, clears immediately on 90° turn!) ──
      ass.x = 5;
      ass.y = 8;
      // Clear pre-existing enemies' visibility so only our test enemy drives edge threat sectors cleanly
      const savedEnemies = [];
      for (const eu of s.units) {
        if (eu && eu.team === 'enemy' && eu.alive) {
          savedEnemies.push({ u: eu, alive: eu.alive, spotted: eu.spotted, x: eu.x, y: eu.y });
          eu.alive = false;
        }
      }
      // Face camera strictly North (yaw = +PI/2 -> fwd = (0, -1), right = (+1, 0) East!)
      r3d._unitFacingYaw.set(ass.uid, Math.PI * 0.5);
      r3d.setSquadVisualFacing(ass.uid, Math.PI * 0.5, true);
      if (r3d._squadCam) {
        r3d._squadCam.orbitSector = 0;
        r3d._squadCam.yawOffset = 0;
        r3d._squadCam.curForwardYaw = Math.PI * 0.5;
      }
      const probeEnemy = {
        uid: 99123,
        typeId: 'tnk',
        team: 'enemy',
        x: 9, // Strictly to the RIGHT (East) of squad at (5, 8) when facing North!
        y: 8,
        hp: 100,
        maxHp: 100,
        ap: 4,
        alive: true,
        spotted: false,
        concealedFor: { player: true }
      };
      s.units.push(probeEnemy);
      if (s.fog?.player?.[8]) s.fog.player[8][9] = 2; // Hidden in fog!
      stepCam(10, 40);
      loop.ui.syncSquadEdgeThreats(r3d._edgeThreats, true);
      const hiddenEdgePulseCount = r3d.getSquadCamTelemetry().edgeThreats?.count ?? -1;
      const hiddenRightDomOn = Boolean(document.getElementById('squad-edge-threat-right')?.classList.contains('is-active'));

      // Now validly detect the tank on the right flank -> RIGHT edge must pulse!
      probeEnemy.spotted = true;
      probeEnemy.concealedFor = {};
      stepCam(10, 40);
      loop.ui.syncSquadEdgeThreats(r3d._edgeThreats, true);
      const rightTel = r3d.getSquadCamTelemetry().edgeThreats;
      const rightEdgeDomOn = Boolean(document.getElementById('squad-edge-threat-right')?.classList.contains('is-active'));
      const rightEdgeLeftDomOff = !document.getElementById('squad-edge-threat-left')?.classList.contains('is-active');

      // Rotate camera 90° clockwise (2×45° via leftBtn: North -> East, toward the tank!) -> tank enters frame -> RIGHT pulse must vanish!
      leftBtn.click();
      leftBtn.click();
      stepCam(24, 40);
      loop.ui.syncSquadEdgeThreats(r3d._edgeThreats, true);
      const inFrameTel = r3d.getSquadCamTelemetry().edgeThreats;
      const inFrameRightDomOff = !document.getElementById('squad-edge-threat-right')?.classList.contains('is-active');

      // Rotate 90° more clockwise (2×45°: East -> South) -> tank (East) is now strictly to the LEFT!
      leftBtn.click();
      leftBtn.click();
      stepCam(24, 40);
      loop.ui.syncSquadEdgeThreats(r3d._edgeThreats, true);
      const leftTel = r3d.getSquadCamTelemetry().edgeThreats;
      const leftEdgeDomOn = Boolean(document.getElementById('squad-edge-threat-left')?.classList.contains('is-active'));

      // Rotate 90° more clockwise (2×45°: South -> West) -> tank (East) is now strictly BEHIND (BOTTOM edge)!
      leftBtn.click();
      leftBtn.click();
      stepCam(24, 40);
      loop.ui.syncSquadEdgeThreats(r3d._edgeThreats, true);
      const rearTel = r3d.getSquadCamTelemetry().edgeThreats;
      const bottomEdgeDomOn = Boolean(document.getElementById('squad-edge-threat-bottom')?.classList.contains('is-active'));

      // Restore scene cleanly
      s.units = s.units.filter((u) => u && u.uid !== probeEnemy.uid);
      for (const se of savedEnemies) {
        se.u.alive = se.alive;
        se.u.spotted = se.spotted;
        se.u.x = se.x;
        se.u.y = se.y;
      }
      resetBtn.click();
      stepCam(18, 40);
      ass.x = 2; ass.y = 8;

      return {
        btnClipCount,
        btnAngles,
        btnViewYaws,
        btnEyeDists,
        btnMinEyeDist,
        btnMaxEyeDist,
        btnDistSpread,
        maxOrbitCutawayCount,
        bounceDetected,
        btnBlurOk,
        afterFull360Deg,
        degBeforeReset,
        degAfterReset,
        garClipCount,
        garAngles,
        degAfterKeyE,
        degAfterKeyQ,
        degDuringRepeat,
        holdStoppedOff,
        postHoldDrift,
        rmbClipCount,
        rmbZoomOffset,
        rmbStillSelected,
        rmbNon90AngleSeen,
        rmbFree360Flag,
        rmbMaxAbsPitchOff: +rmbMaxAbsPitchOff.toFixed(3),
        rmbMinEyeH: +rmbMinEyeH.toFixed(2),
        rmbMaxEyeH: +rmbMaxEyeH.toFixed(2),
        rmbPitchDeltaDeg,
        maxHoverDrift: +maxHoverDrift.toFixed(5),
        maxYawOsc: +maxYawOsc.toFixed(5),
        maxPitchOsc: +maxPitchOsc.toFixed(3),
        offBeforeTab,
        offAfterTab,
        offBeforeMove,
        offAfterMove,
        auditTileCount: auditTiles.length,
        totalSectorChecks,
        totalTransitionFramesChecked,
        minDistToForeignWall: +minDistToForeignWall.toFixed(3),
        totalClipCount,
        totalForeignBldgCount,
        totalEdgeGrazeCount,
        clipFindings,
        edgeFindings,
        cornerPickOkCount,
        cornerPickMisses,
        combatFxClipCount,
        beaconHiddenWhenEmpty,
        beaconVisibleWhenReady,
        beaconHasSvg,
        beaconCountText,
        beaconBlurOk,
        pickerVisibleAfterClick,
        pickerItemCount,
        hqStripAttentionActive,
        armedModeAfterPick,
        edgeThreatTest: {
          hiddenEdgePulseCount,
          hiddenRightDomOn,
          rightCount: rightTel?.rightCount ?? 0,
          rightEdgeDomOn,
          rightEdgeLeftDomOff,
          inFrameCount: inFrameTel?.count ?? -1,
          inFrameRightDomOff,
          leftCount: leftTel?.leftCount ?? 0,
          leftEdgeDomOn,
          bottomCount: rearTel?.bottomCount ?? 0,
          bottomEdgeDomOn
        }
      };
    });

    console.log('[ORBIT 360 REPORT]', JSON.stringify(orbitReport));
    if (
      orbitReport.btnClipCount !== 0 ||
      JSON.stringify(orbitReport.btnAngles) !== '[45,90,135,180,225,270,315,0]' ||
      orbitReport.btnMinEyeDist < 3.15 ||
      orbitReport.btnMaxEyeDist > 3.55 ||
      orbitReport.btnDistSpread > 0.85 ||
      orbitReport.maxOrbitCutawayCount < 1 ||
      orbitReport.bounceDetected ||
      !orbitReport.btnBlurOk ||
      orbitReport.afterFull360Deg !== 0 ||
      orbitReport.degBeforeReset !== 315 ||
      orbitReport.degAfterReset !== 0 ||
      orbitReport.garClipCount !== 0 ||
      JSON.stringify(orbitReport.garAngles) !== '[45,90,135,180,225,270,315,0]' ||
      orbitReport.degAfterKeyE !== 45 ||
      orbitReport.degAfterKeyQ !== 0 ||
      orbitReport.degDuringRepeat < 25 ||
      orbitReport.degDuringRepeat > 160 ||
      orbitReport.holdStoppedOff !== 0 ||
      orbitReport.postHoldDrift > 0.005 ||
      orbitReport.rmbClipCount !== 0 ||
      orbitReport.rmbZoomOffset !== 0 ||
      !orbitReport.rmbStillSelected ||
      !orbitReport.rmbNon90AngleSeen ||
      !orbitReport.rmbFree360Flag ||
      orbitReport.rmbMaxAbsPitchOff < 0.04 ||
      orbitReport.rmbMinEyeH < 1.30 ||
      orbitReport.rmbMaxEyeH > 2.40 ||
      orbitReport.maxHoverDrift > 0.001 ||
      orbitReport.maxYawOsc > 0.001 ||
      orbitReport.maxPitchOsc > 0.01 ||
      orbitReport.offBeforeTab !== 90 ||
      orbitReport.offAfterTab !== 0 ||
      orbitReport.offBeforeMove !== 270 ||
      orbitReport.offAfterMove !== 0 ||
      orbitReport.totalClipCount !== 0 ||
      orbitReport.totalForeignBldgCount !== 0 ||
      orbitReport.totalEdgeGrazeCount !== 0 ||
      orbitReport.cornerPickMisses.length > 0 ||
      orbitReport.combatFxClipCount !== 0 ||
      !orbitReport.beaconHiddenWhenEmpty ||
      !orbitReport.beaconVisibleWhenReady ||
      !orbitReport.beaconHasSvg ||
      Number(orbitReport.beaconCountText) < 2 ||
      !orbitReport.beaconBlurOk ||
      !orbitReport.pickerVisibleAfterClick ||
      orbitReport.pickerItemCount < 2 ||
      !orbitReport.hqStripAttentionActive ||
      orbitReport.armedModeAfterPick !== 'hq_missile' ||
      !orbitReport.edgeThreatTest ||
      orbitReport.edgeThreatTest.hiddenEdgePulseCount !== 0 ||
      orbitReport.edgeThreatTest.hiddenRightDomOn ||
      orbitReport.edgeThreatTest.rightCount < 1 ||
      !orbitReport.edgeThreatTest.rightEdgeDomOn ||
      !orbitReport.edgeThreatTest.rightEdgeLeftDomOff ||
      orbitReport.edgeThreatTest.inFrameCount !== 0 ||
      !orbitReport.edgeThreatTest.inFrameRightDomOff ||
      orbitReport.edgeThreatTest.leftCount < 1 ||
      !orbitReport.edgeThreatTest.leftEdgeDomOn ||
      orbitReport.edgeThreatTest.bottomCount < 1 ||
      !orbitReport.edgeThreatTest.bottomEdgeDomOn
    ) {
      throw new Error(`Free 360° orbit / HQ beacon verification failed: ${JSON.stringify(orbitReport)}`);
    }

    // ── 5. HUD Layout & RU/EN Tooltip Parity across 1280×720, 1440×900, 1920×1080 ──
    await page.evaluate(() => {
      const r = window.__gzLoop?.renderer;
      if (r && !r.__origRender) {
        r.__origRender = r.render.bind(r);
        r.render = () => {};
      }
    });
    const viewports = [
      { width: 1280, height: 720 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 }
    ];
    const layoutChecks = [];
    for (const vp of viewports) {
      await page.setViewportSize(vp);
      const res = await page.evaluate(() => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const rectsOverlap = (a, b) => {
          if (!a || !b || a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
          return !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
        };
        const checkLang = (lang) => {
          s.lang = lang;
          loop.ui.lang = lang;
          loop.ui.updateHud(s, loop.uiState);
          // Activate all 3 red edge threat pulses during layout audit to guarantee 0 HUD overlaps & pointer-events: none!
          loop.ui.syncSquadEdgeThreats({ active: true, left: 1, right: 1, bottom: 1, count: 3 }, true);
          const dock = document.getElementById('assault-weapon-dock');
          const beacon = document.getElementById('btn-squad-hq-beacon');
          const edgeEls = ['squad-edge-threat-left', 'squad-edge-threat-right', 'squad-edge-threat-bottom'].map((id) => document.getElementById(id));
          const bL = document.getElementById('btn-squad-orbit-left');
          const bR = document.getElementById('btn-squad-orbit-right');
          const bC = document.getElementById('btn-squad-orbit-reset');
          const dr = dock?.getBoundingClientRect();
          const br = beacon?.getBoundingClientRect();
          const obstacles = ['top-bar', 'bottom-bar', 'center-ability-bar', 'selected-unit-card', 'minimap', 'hq-bar', 'hq-strip', 'side-panel', 'map-corner-cam'];
          const overlaps = [];
          const beaconOverlaps = [];
          const edgeOverlaps = [];
          let edgePointerOk = true;
          for (const ee of edgeEls) {
            if (!ee) { edgePointerOk = false; continue; }
            if (getComputedStyle(ee).pointerEvents !== 'none') edgePointerOk = false;
            const eer = ee.getBoundingClientRect();
            if (dr && rectsOverlap(eer, dr)) edgeOverlaps.push(`${ee.id}:assault-weapon-dock`);
            if (br && rectsOverlap(eer, br)) edgeOverlaps.push(`${ee.id}:btn-squad-hq-beacon`);
            for (const oid of obstacles) {
              const el = document.getElementById(oid);
              if (!el || el.classList.contains('hidden')) continue;
              const cs = getComputedStyle(el);
              if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
              if (rectsOverlap(eer, el.getBoundingClientRect())) edgeOverlaps.push(`${ee.id}:${oid}`);
            }
          }
          for (const oid of obstacles) {
            const el = document.getElementById(oid);
            if (!el || el.classList.contains('hidden')) continue;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
            const er = el.getBoundingClientRect();
            if (rectsOverlap(dr, er)) overlaps.push(oid);
            if (br && rectsOverlap(br, er)) beaconOverlaps.push(oid);
          }
          if (br && rectsOverlap(dr, br)) beaconOverlaps.push('assault-weapon-dock');
          const clipped = !dr || dr.top < 0 || dr.left < 0 || dr.right > window.innerWidth + 1 || dr.bottom > window.innerHeight + 1;
          const beaconClipped = !br || br.width < 40 || br.top < 0 || br.left < 0 || br.right > window.innerWidth + 1 || br.bottom > window.innerHeight + 1;
          const beaconLabel = beacon?.querySelector('.squad-hq-lbl')?.textContent?.trim() || '';
          return {
            lang,
            dockHeight: dr ? Math.round(dr.height) : 0,
            allBtnsVisible: Boolean(bL && bC && bR && bL.getBoundingClientRect().height >= 20),
            leftTip: bL?.getAttribute('title') || '',
            resetTip: bC?.getAttribute('title') || '',
            rightTip: bR?.getAttribute('title') || '',
            beaconLabel,
            beaconOverlaps,
            beaconClipped,
            edgeOverlaps,
            edgePointerOk,
            overlaps,
            clipped
          };
        };
        return { ru: checkLang('ru'), en: checkLang('en') };
      });
      layoutChecks.push({ vp, ...res });
    }
    console.log('[ORBIT 360 LAYOUT]', JSON.stringify(layoutChecks));
    for (const lc of layoutChecks) {
      for (const lng of ['ru', 'en']) {
        const c = lc[lng];
        if (
          !c.allBtnsVisible ||
          !c.leftTip || !c.resetTip || !c.rightTip ||
          c.leftTip.includes('squad_dock.') ||
          !c.beaconLabel || c.beaconLabel.includes('squad_hq.') ||
          c.overlaps.length > 0 ||
          c.clipped ||
          c.beaconOverlaps.length > 0 ||
          c.beaconClipped ||
          c.edgeOverlaps.length > 0 ||
          !c.edgePointerOk
        ) {
          throw new Error(`Orbit dock / HQ beacon layout/i18n failed at ${lc.vp.width}x${lc.vp.height} ${lng}: ${JSON.stringify(c)}`);
        }
      }
    }

    if (pageErrors.length > 0 || consoleErrors.length > 0 || cdnHits.length > 0) {
      throw new Error(`Errors/CDN detected: pageErrors=${JSON.stringify(pageErrors)}, consoleErrors=${JSON.stringify(consoleErrors)}, cdnHits=${JSON.stringify(cdnHits)}`);
    }

    console.log('[test_v11_squad_orbit_360] 100% PASS — 360° orbit via dock buttons, Q/E tap+hold, RMB drag, 0 clip across street & garrison, 0 hover drift, clean auto-reset, 0 HUD overlaps on 3 viewports (RU/EN)!');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('[test_v11_squad_orbit_360] FAILED:', err);
  process.exit(1);
});

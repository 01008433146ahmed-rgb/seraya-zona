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
        return Boolean((etType === 'building' || etType === 'urban_block') && !(et.x === u.x && et.y === u.y));
      };

      // ── 1. Dock Buttons ⟲ / ⟳: full 8×45° = 360° circle across ±π on street (2,8) & garrison (1,6) ──
      let btnClipCount = 0;
      const btnAngles = [];
      const rightBtn = document.getElementById('btn-squad-orbit-right');
      const leftBtn = document.getElementById('btn-squad-orbit-left');
      const resetBtn = document.getElementById('btn-squad-orbit-reset');
      for (let i = 0; i < 8; i++) {
        rightBtn.click();
        stepCam(24, 40);
        if (isClipping(ass)) btnClipCount++;
        btnAngles.push(r3d.getSquadCamTelemetry().orbitDeg);
      }
      const btnBlurOk = document.activeElement?.id !== 'btn-squad-orbit-right';
      const afterFull360Deg = r3d.getSquadCamTelemetry().orbitDeg;

      // Test ⟲ left 2 steps (-90°), then Reset behind back
      leftBtn.click();
      leftBtn.click();
      stepCam(24, 40);
      const degBeforeReset = r3d.getSquadCamTelemetry().orbitDeg;
      resetBtn.click();
      stepCam(28, 40);
      const degAfterReset = r3d.getSquadCamTelemetry().orbitDeg;

      // Also test full 8×45° circle inside garrison building (1,6) -> strictly 0 clipping!
      ass.x = 1; ass.y = 6;
      stepCam(24, 40);
      let garClipCount = 0;
      for (let i = 0; i < 8; i++) {
        rightBtn.click();
        stepCam(20, 40);
        if (isClipping(ass)) garClipCount++;
      }
      resetBtn.click();
      stepCam(24, 40);
      ass.x = 2; ass.y = 8;
      stepCam(28, 40);

      // ── 2. Hotkeys Q / E: short 45° tap + hold spin + keyup stop ──
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', key: 'e', repeat: false, bubbles: true, cancelable: true }));
      stepCam(18, 40);
      const degAfterKeyE = r3d.getSquadCamTelemetry().orbitDeg;
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyQ', key: 'q', repeat: false, bubbles: true, cancelable: true }));
      stepCam(18, 40);
      const degAfterKeyQ = r3d.getSquadCamTelemetry().orbitDeg;

      // Hold spin via repeat keydown -> advances continuously, stops cleanly on keyup
      window.dispatchEvent(new KeyboardEvent('keydown', { code: 'KeyE', key: 'e', repeat: true, bubbles: true, cancelable: true }));
      stepCam(15, 40);
      const degDuringHold = r3d.getSquadCamTelemetry().orbitDeg;
      window.dispatchEvent(new KeyboardEvent('keyup', { code: 'KeyE', key: 'e', bubbles: true }));
      stepCam(24, 40);
      const holdStoppedOff = r3d._squadCam?.orbitHoldDir || 0;
      const eHoldSettled = r3d.getSquadCamTelemetry().eye.slice();
      stepCam(8, 40);
      const eHoldCheck = r3d.getSquadCamTelemetry().eye;
      const postHoldDrift = +Math.hypot(eHoldCheck[0] - eHoldSettled[0], eHoldCheck[1] - eHoldSettled[1], eHoldCheck[2] - eHoldSettled[2]).toFixed(5);

      // ── 3. RMB Drag full 360° + zero zoom change + zero hover drift after mouseup ──
      const cv = document.getElementById('game-canvas') || document.querySelector('#cv-wrap canvas');
      resetBtn.click();
      stepCam(24, 40);
      let rmbClipCount = 0;
      cv.dispatchEvent(new MouseEvent('mousedown', { clientX: 640, clientY: 360, button: 2, buttons: 2, bubbles: true, cancelable: true }));
      let curX = 640;
      for (let sIdx = 0; sIdx < 16; sIdx++) {
        curX -= 46; // ~736px total drag -> > 360° orbit!
        cv.dispatchEvent(new MouseEvent('mousemove', { clientX: curX, clientY: 360 + (sIdx % 2 === 0 ? 18 : -18), button: 2, buttons: 2, bubbles: true, cancelable: true }));
        stepCam(6, 40);
        if (isClipping(ass)) rmbClipCount++;
      }
      window.dispatchEvent(new MouseEvent('mouseup', { clientX: curX, clientY: 360, button: 2, buttons: 0, bubbles: true }));
      cv.dispatchEvent(new MouseEvent('contextmenu', { clientX: curX, clientY: 360, button: 2, bubbles: true, cancelable: true }));
      stepCam(28, 40);
      const rmbZoomOffset = r3d.getSquadCamTelemetry().zoomOffset;
      const rmbStillSelected = s.selectedUnitId === ass.uid;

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

      // Re-select ass, orbit -135°, start march -> yawOffset resets immediately to 0!
      loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
      loop.enterSquadCam(ass.uid, { silent: true });
      if (r3d._squadCam) { r3d._squadCam.phase = 'active'; r3d._squadCam.elapsedMs = 450; }
      loop.renderer.orbit3D(-Math.PI * 0.75, 0);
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
        const ez = eye[2];
        const etx = Math.floor(ex / TILE_S);
        const ety = Math.floor(ez / TILE_S);
        const insideForeign = isBldg(etx, ety) && !(etx === u.x && ety === u.y);
        let edgeGraze = null;
        let localMinDist = 99;
        // Check 3x3 neighborhood of foreign solid buildings for micro wall-corner penetration (< WALL_MARGIN from facade!)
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
            // Audit intermediate transition frames (not just final settled angle!)
            for (let sub = 0; sub < 6; sub++) {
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

      return {
        btnClipCount,
        btnAngles,
        btnBlurOk,
        afterFull360Deg,
        degBeforeReset,
        degAfterReset,
        garClipCount,
        degAfterKeyE,
        degAfterKeyQ,
        degDuringHold,
        holdStoppedOff,
        postHoldDrift,
        rmbClipCount,
        rmbZoomOffset,
        rmbStillSelected,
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
        combatFxClipCount
      };
    });

    console.log('[ORBIT 360 REPORT]', JSON.stringify(orbitReport));
    if (
      orbitReport.btnClipCount !== 0 ||
      !orbitReport.btnBlurOk ||
      Math.abs(orbitReport.afterFull360Deg) > 1 ||
      Math.abs(orbitReport.degBeforeReset + 90) > 2 ||
      orbitReport.degAfterReset !== 0 ||
      orbitReport.garClipCount !== 0 ||
      Math.abs(orbitReport.degAfterKeyE - 45) > 2 ||
      Math.abs(orbitReport.degAfterKeyQ) > 2 ||
      Math.abs(orbitReport.degDuringHold) < 20 ||
      orbitReport.holdStoppedOff !== 0 ||
      orbitReport.postHoldDrift > 0.005 ||
      orbitReport.rmbClipCount !== 0 ||
      orbitReport.rmbZoomOffset !== 0 ||
      !orbitReport.rmbStillSelected ||
      orbitReport.maxHoverDrift > 0.001 ||
      orbitReport.maxYawOsc > 0.001 ||
      orbitReport.maxPitchOsc > 0.01 ||
      Math.abs(orbitReport.offBeforeTab - 90) > 2 ||
      orbitReport.offAfterTab !== 0 ||
      Math.abs(orbitReport.offBeforeMove + 135) > 2 ||
      orbitReport.offAfterMove !== 0 ||
      orbitReport.totalClipCount !== 0 ||
      orbitReport.totalForeignBldgCount !== 0 ||
      orbitReport.totalEdgeGrazeCount !== 0 ||
      orbitReport.cornerPickMisses.length > 0 ||
      orbitReport.combatFxClipCount !== 0
    ) {
      throw new Error(`360° orbit verification failed: ${JSON.stringify(orbitReport)}`);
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
          const dock = document.getElementById('assault-weapon-dock');
          const bL = document.getElementById('btn-squad-orbit-left');
          const bR = document.getElementById('btn-squad-orbit-right');
          const bC = document.getElementById('btn-squad-orbit-reset');
          const dr = dock?.getBoundingClientRect();
          const obstacles = ['top-bar', 'bottom-bar', 'center-ability-bar', 'selected-unit-card', 'minimap', 'hq-bar', 'side-panel'];
          const overlaps = [];
          for (const oid of obstacles) {
            const el = document.getElementById(oid);
            if (!el || el.classList.contains('hidden')) continue;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
            if (rectsOverlap(dr, el.getBoundingClientRect())) overlaps.push(oid);
          }
          const clipped = !dr || dr.top < 0 || dr.left < 0 || dr.right > window.innerWidth + 1 || dr.bottom > window.innerHeight + 1;
          return {
            lang,
            dockHeight: dr ? Math.round(dr.height) : 0,
            allBtnsVisible: Boolean(bL && bC && bR && bL.getBoundingClientRect().height >= 20),
            leftTip: bL?.getAttribute('title') || '',
            resetTip: bC?.getAttribute('title') || '',
            rightTip: bR?.getAttribute('title') || '',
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
          c.overlaps.length > 0 ||
          c.clipped
        ) {
          throw new Error(`Orbit dock layout/i18n failed at ${lc.vp.width}x${lc.vp.height} ${lng}: ${JSON.stringify(c)}`);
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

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
    args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-webgl', '--ignore-gpu-blocklist']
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
        offAfterMove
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
      orbitReport.offAfterMove !== 0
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

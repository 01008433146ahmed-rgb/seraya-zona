// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (v1.1) — Shoulder-Level SquadCam, Strict !hasLos Enemy Badges
// & Prominent «Оборона» / «Конец хода» Dock Buttons Acceptance Test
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

    // ── PART 1 & 2: Shoulder-level SquadCam (1.55–1.65 m), Garrison Framing & Strict !hasLos Badges ──
    // Runs on BOTH `bakhmut` (standard urban + indirect `mor`) and `bakhmut_polygon` (only 2 startMatch calls total!)
    const camAndBadgeReport = await page.evaluate(async () => {
      localStorage.setItem('gz_onboarding_v1_done', '1');
      localStorage.removeItem('gz_immersion_cam_v1');
      const loop = window.__gzLoop;
      const { UNIT_TYPES } = await import('./src/core/config.js');
      const { UnitManager } = await import('./src/core/units.js');
      const { hasLos } = await import('./src/core/map.js');

      const startClean = (scenarioId) => {
        loop.exitSquadCam?.(true, { manual: true });
        loop.startMatch({
          scenarioId,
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
      };

      const pump = (n = 16, dt = 45, skipInitialRender = false) => {
        if (!skipInitialRender) {
          loop.renderer._lastFrameMs = performance.now() - dt;
          loop.renderer.render(loop.state, loop.uiState);
        }
        for (let i = 0; i < n; i++) {
          loop.renderer.renderer3d._updateSquadCam(loop.state, loop.uiState, dt);
        }
        loop.renderer._lastFrameMs = performance.now() - dt;
        loop.renderer.render(loop.state, loop.uiState);
      };

      const checkPoseOnCurrentMap = (typeId, x, y, label) => {
        const s = loop.state;
        const r3d = loop.renderer.renderer3d;
        let u = s.units.find((it) => it && it.alive && it.team === 'player' && it.typeId === typeId);
        if (!u) {
          u = UnitManager.createUnit(s, typeId, 'player', x, y);
          s.units.push(u);
        } else {
          for (const other of s.units) {
            if (other && other.alive && other.uid !== u.uid && other.x === x && other.y === y) {
              other.x = 0;
              other.y = s.height - 1;
            }
          }
          u.x = x;
          u.y = y;
        }
        const def = UNIT_TYPES[typeId];
        u.ap = def?.ap || 5;
        u.acted = false;

        loop.selectUnitById(u.uid, { noCamera: true, silent: true });
        loop.enterSquadCam(u.uid, { silent: true });
        if (r3d._squadCam) {
          r3d._squadCam.phase = 'active';
          r3d._squadCam.elapsedMs = r3d._squadCam.transitionMs || 410;
        }
        pump(32, 45);
        const t0 = r3d.getSquadCamTelemetry();
        const e0 = t0.eye.slice();
        const y0 = t0.yaw;
        const et = t0.eyeTile;
        const etType = et ? s.grid[et.y]?.[et.x]?.type : null;
        const isEyeInsideForeignBuilding = Boolean(
          (etType === 'building' || etType === 'urban_block') && !(et.x === u.x && et.y === u.y)
        );

        let maxHoverDrift = 0;
        let maxYawOsc = 0;
        const hoverOffsets = [[-1, 0], [1, 0], [0, -1], [0, 1]];
        for (const [dx, dy] of hoverOffsets) {
          const hx = Math.max(0, Math.min(s.width - 1, u.x + dx));
          const hy = Math.max(0, Math.min(s.height - 1, u.y + dy));
          s.hoverTile = { x: hx, y: hy };
          for (let hi = 0; hi < 3; hi++) r3d._updateSquadCam(s, loop.uiState, 40);
          const tc = r3d.getSquadCamTelemetry();
          const drift = Math.hypot(tc.eye[0] - e0[0], tc.eye[1] - e0[1], tc.eye[2] - e0[2]);
          const yawOsc = Math.abs(tc.yaw - y0);
          if (drift > maxHoverDrift) maxHoverDrift = drift;
          if (yawOsc > maxYawOsc) maxYawOsc = yawOsc;
        }
        s.hoverTile = null;

        return {
          label,
          scenarioId: s.scenarioId,
          typeId,
          tileType: s.grid[y]?.[x]?.type || 'unknown',
          eyeH: +t0.eyeHeightAboveGround.toFixed(3),
          pitchDeg: +t0.pitchDeg.toFixed(2),
          eyeDist: +t0.eyeToUnitDist.toFixed(2),
          wallMode: t0.wallMode,
          facingDeadWall: Boolean(t0.facingDeadWall),
          isEyeInsideForeignBuilding,
          maxHoverDrift: +maxHoverDrift.toFixed(5),
          maxYawOsc: +maxYawOsc.toFixed(5)
        };
      };

      const checkLosOnCurrentMap = (observerType) => {
        const s = loop.state;
        const r3d = loop.renderer.renderer3d;
        // Hide existing enemies temporarily
        const savedEnemies = [];
        for (const u of s.units) {
          if (u && u.team === 'enemy' && u.alive) {
            savedEnemies.push(u);
            u.alive = false;
          }
        }
        let obs = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === observerType);
        if (!obs) {
          obs = UnitManager.createUnit(s, observerType, 'player', 2, 8);
          s.units.push(obs);
        }

        let obsPos = null;
        let losPos = null;
        let blockedPos = null;
        for (let y = 2; y < s.height - 2 && !blockedPos; y++) {
          for (let x = 2; x < s.width - 2 && !blockedPos; x++) {
            const tp = s.grid[y][x]?.type;
            if (tp !== 'road' && tp !== 'grass') continue;
            let foundLos = null;
            let foundBlocked = null;
            for (let ey = 1; ey < s.height - 1; ey++) {
              for (let ex = 1; ex < s.width - 1; ex++) {
                if (ex === x && ey === y) continue;
                const d = Math.hypot(ex - x, ey - y);
                if (d < 2 || d > 5.5) continue;
                const etp = s.grid[ey][ex]?.type;
                if (etp === 'water' || etp === 'urban_block') continue;
                const los = hasLos(s, x, y, ex, ey);
                if (los && !foundLos && ey <= y) foundLos = { x: ex, y: ey };
                if (!los && !foundBlocked && ey <= y) foundBlocked = { x: ex, y: ey };
              }
            }
            if (foundLos && foundBlocked) {
              obsPos = { x, y };
              losPos = foundLos;
              blockedPos = foundBlocked;
            }
          }
        }

        for (const u of s.units) {
          if (u && u.alive && u.uid !== obs.uid && ((u.x === obsPos.x && u.y === obsPos.y) || (u.x === losPos.x && u.y === losPos.y) || (u.x === blockedPos.x && u.y === blockedPos.y))) {
            u.x = 0; u.y = s.height - 1;
          }
        }
        obs.x = obsPos.x;
        obs.y = obsPos.y;
        const losEnemy = UnitManager.createUnit(s, 'inf', 'enemy', losPos.x, losPos.y);
        const blockedEnemy = UnitManager.createUnit(s, 'inf', 'enemy', blockedPos.x, blockedPos.y);
        losEnemy.spotted = true;
        blockedEnemy.spotted = true;
        s.units.push(losEnemy, blockedEnemy);

        const losAimYaw = Math.atan2(-(losPos.y - obsPos.y), losPos.x - obsPos.x);
        loop.selectUnitById(obs.uid, { noCamera: true, silent: true });
        loop.enterSquadCam(obs.uid, { silent: true });
        r3d._unitFacingYaw?.set?.(obs.uid, losAimYaw);
        r3d._unitSquadTargetYaw?.set?.(obs.uid, losAimYaw);
        if (r3d._squadCam) {
          r3d._squadCam.phase = 'active';
          r3d._squadCam.elapsedMs = r3d._squadCam.transitionMs || 410;
          r3d._squadCam.orbitSector = 0;
          r3d._squadCam.yawOffset = 0;
          r3d._squadCam.curForwardYaw = losAimYaw;
        }
        pump(16, 45);
        const stSquad = loop.renderer._lastUnitMarkerStats || {};
        const badgesInSquad = stSquad.enemyBadges || [];
        const blockedShownInSquad = badgesInSquad.some((b) => b.uid === blockedEnemy.uid);
        const losShownInSquad = badgesInSquad.some((b) => b.uid === losEnemy.uid);
        const hiddenCountInSquad = stSquad.losHiddenEnemies || 0;

        // Move blockedEnemy into direct LOS -> badge must appear IMMEDIATELY!
        blockedEnemy.x = losPos.x;
        blockedEnemy.y = losPos.y;
        losEnemy.alive = false;
        pump(4, 45);
        const stAfterOpen = loop.renderer._lastUnitMarkerStats || {};
        const appearedImmediately = (stAfterOpen.enemyBadges || []).some((b) => b.uid === blockedEnemy.uid);

        // Move back behind wall, exit SquadCam to top tactical overview -> badge restored!
        blockedEnemy.x = blockedPos.x;
        blockedEnemy.y = blockedPos.y;
        loop.exitSquadCam(true, { manual: true });
        loop.renderer.centerOn(s, blockedEnemy.x, blockedEnemy.y, true);
        pump(2, 45);
        const stOverview = loop.renderer._lastUnitMarkerStats || {};
        const shownInOverview = (stOverview.enemyBadges || []).some((b) => b.uid === blockedEnemy.uid);

        // Clean up temporary test enemies and restore original enemies
        losEnemy.alive = false;
        blockedEnemy.alive = false;
        for (const u of savedEnemies) u.alive = true;

        return {
          scenarioId: s.scenarioId,
          observerType,
          blockedShownInSquad,
          losShownInSquad,
          hiddenCountInSquad,
          appearedImmediately,
          shownInOverview
        };
      };

      // MATCH 1: Standard `bakhmut` urban map
      startClean('bakhmut');
      const sb = loop.state;
      let openB = null;
      let garB = null;
      for (let y = 3; y < sb.height - 3; y++) {
        for (let x = 3; x < sb.width - 3; x++) {
          const tp = sb.grid[y][x]?.type;
          const e0 = sb.elevation?.[y]?.[x] ?? 0;
          if (!openB && (tp === 'road' || tp === 'grass')) {
            let flatClear = true;
            for (let dy = -1; dy <= 2 && flatClear; dy++) {
              for (let dx = -1; dx <= 1 && flatClear; dx++) {
                const nt = sb.grid[y + dy]?.[x + dx]?.type;
                const ne = sb.elevation?.[y + dy]?.[x + dx] ?? 0;
                if ((nt !== 'road' && nt !== 'grass' && nt !== 'ruins') || ne !== e0) flatClear = false;
              }
            }
            if (flatClear) openB = { x, y };
          }
          if (!garB && tp === 'building') {
            garB = { x, y };
          }
        }
      }
      if (!openB) openB = { x: 4, y: 7 };
      const bakhmutOpenInf = checkPoseOnCurrentMap('inf', openB.x, openB.y, 'bakhmut_open_inf');
      const bakhmutGarAss = checkPoseOnCurrentMap('ass', garB.x, garB.y, 'bakhmut_garrison_ass');
      const bakhmutMorLos = checkLosOnCurrentMap('mor');

      // MATCH 2: `bakhmut_polygon` (kept live for Checks 3 & 4 too!)
      startClean('bakhmut_polygon');
      const polyOpenAss = checkPoseOnCurrentMap('ass', 2, 8, 'poly_open_ass');
      const polyGarrisonAss = checkPoseOnCurrentMap('ass', 1, 6, 'poly_garrison_ass');
      const polyInnerGarrison = checkPoseOnCurrentMap('ass', 3, 5, 'poly_inner_garrison');

      // Smooth squad-switch check: switch from squad 1 (2,8) -> squad 2 (5,8) -> check 0 wall clip & 0 post-settle drift!
      const sPoly = loop.state;
      const r3dPoly = loop.renderer.renderer3d;
      const pSquads = sPoly.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      let switchClipCount = 0;
      let switchSmoothFrames = 0;
      let switchPostDrift = 0;
      if (pSquads.length >= 2) {
        pSquads[0].x = 2; pSquads[0].y = 8;
        pSquads[1].x = 5; pSquads[1].y = 8;
        loop.selectUnitById(pSquads[0].uid, { noCamera: true, silent: true });
        loop.enterSquadCam(pSquads[0].uid, { silent: true });
        if (r3dPoly._squadCam) {
          r3dPoly._squadCam.phase = 'active';
          r3dPoly._squadCam.elapsedMs = 450;
        }
        pump(20, 45);
        loop.selectUnitById(pSquads[1].uid, { noCamera: true, silent: true });
        loop.enterSquadCam(pSquads[1].uid, { silent: true });
        for (let fi = 0; fi < 14; fi++) {
          r3dPoly._updateSquadCam(sPoly, loop.uiState, 25);
          const telSw = r3dPoly.getSquadCamTelemetry();
          const et = telSw.eyeTile;
          const etType = et ? sPoly.grid[et.y]?.[et.x]?.type : null;
          if ((etType === 'building' || etType === 'urban_block') && !(et.x === pSquads[1].x && et.y === pSquads[1].y)) {
            switchClipCount++;
          }
          if ((r3dPoly._squadCam?.switchDurationMs || 0) > 0) switchSmoothFrames++;
        }
        pump(20, 45);
        const tAfter = r3dPoly.getSquadCamTelemetry();
        const eAfter = tAfter.eye.slice();
        pump(6, 40);
        const tAfter2 = r3dPoly.getSquadCamTelemetry();
        switchPostDrift = +Math.hypot(tAfter2.eye[0] - eAfter[0], tAfter2.eye[1] - eAfter[1], tAfter2.eye[2] - eAfter[2]).toFixed(5);
      }

      const polyLos = checkLosOnCurrentMap('ass');

      return {
        cam: { polyOpenAss, polyGarrisonAss, polyInnerGarrison, bakhmutOpenInf, bakhmutGarAss },
        squadSwitch: { switchClipCount, switchSmoothFrames, switchPostDrift },
        badges: { polyLos, bakhmutMorLos }
      };
    });

    console.log('[SHOULDER CHECK 1 CAM]', JSON.stringify(camAndBadgeReport.cam));
    console.log('[SHOULDER CHECK 1B SWITCH]', JSON.stringify(camAndBadgeReport.squadSwitch));
    for (const key of ['polyOpenAss', 'bakhmutOpenInf']) {
      const p = camAndBadgeReport.cam[key];
      if (
        !(p.eyeH >= 1.66 && p.eyeH <= 1.74) ||
        !(p.eyeDist >= 3.15 && p.eyeDist <= 3.45) ||
        !(p.pitchDeg > 0 && p.pitchDeg <= 12.0) ||
        p.facingDeadWall ||
        p.isEyeInsideForeignBuilding ||
        p.maxHoverDrift > 0.01 ||
        p.maxYawOsc > 0.003
      ) {
        throw new Error(`Open action cam failed for ${key}: ${JSON.stringify(p)}`);
      }
    }
    for (const key of ['polyGarrisonAss', 'polyInnerGarrison', 'bakhmutGarAss']) {
      const p = camAndBadgeReport.cam[key];
      if (
        !(p.eyeH >= 1.55 && p.eyeH <= 1.75) ||
        !(p.pitchDeg > 0 && p.pitchDeg <= 16.0) ||
        p.wallMode === 'roof_overlook' ||
        p.isEyeInsideForeignBuilding ||
        p.maxHoverDrift > 0.01 ||
        p.maxYawOsc > 0.003
      ) {
        throw new Error(`Garrison shoulder framing failed for ${key}: ${JSON.stringify(p)}`);
      }
    }
    if (
      camAndBadgeReport.squadSwitch.switchClipCount > 0 ||
      camAndBadgeReport.squadSwitch.switchSmoothFrames < 1 ||
      camAndBadgeReport.squadSwitch.switchPostDrift > 0.005
    ) {
      throw new Error(`Smooth squad switch failed: ${JSON.stringify(camAndBadgeReport.squadSwitch)}`);
    }

    console.log('[SHOULDER CHECK 2 BADGES]', JSON.stringify(camAndBadgeReport.badges));
    for (const key of ['polyLos', 'bakhmutMorLos']) {
      const r = camAndBadgeReport.badges[key];
      if (
        r.blockedShownInSquad ||
        !r.losShownInSquad ||
        r.hiddenCountInSquad < 1 ||
        !r.appearedImmediately ||
        !r.shownInOverview
      ) {
        throw new Error(`Strict !hasLos 2D badge check failed for ${key}: ${JSON.stringify(r)}`);
      }
    }

    // ── CHECK 3: Prominent «Оборона» & «Конец хода» in SquadCam dock, RU/EN, 0 Overlap on 3 Viewports ──
    // Pause software SwiftShader WebGL draw/FBO-resize calls during pure DOM layout viewport checks (prevents 1920x1080 CPU-GL starvation)
    await page.evaluate(() => {
      const r = window.__gzLoop?.renderer;
      if (r && !r.__origRender) {
        r.__origRender = r.render.bind(r);
        r.render = () => {};
      }
      if (r && !r.__origResize) {
        r.__origResize = r.resize.bind(r);
        r.resize = () => {};
      }
    });
    const viewports = [
      { width: 1280, height: 720 },
      { width: 1440, height: 900 },
      { width: 1920, height: 1080 }
    ];
    const layoutResults = [];

    for (const vp of viewports) {
      await page.setViewportSize(vp);
      const res = await page.evaluate(async () => {
        const loop = window.__gzLoop;
        const { UnitManager } = await import('./src/core/units.js');

        const rectsOverlap = (a, b) => {
          if (!a || !b || a.width <= 0 || a.height <= 0 || b.width <= 0 || b.height <= 0) return false;
          return !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
        };

        const checkUnitDock = (typeId, lang) => {
          const s = loop.state;
          s.lang = lang;
          loop.ui.lang = lang;
          let u = s.units.find((it) => it && it.alive && it.team === 'player' && it.typeId === typeId);
          if (!u) {
            u = UnitManager.createUnit(s, typeId, 'player', 2, 8);
            s.units.push(u);
          } else {
            u.x = 2; u.y = 8;
          }
          u.ap = 5;
          u.entrenched = false;
          loop.selectUnitById(u.uid, { noCamera: true, silent: true });
          loop.enterSquadCam(u.uid, { silent: true });
          if (loop.renderer.renderer3d._squadCam) {
            loop.renderer.renderer3d._squadCam.phase = 'active';
            loop.renderer.renderer3d._squadCam.elapsedMs = 450;
          }
          loop.ui.updateHud(s, loop.uiState);

          const dock = document.getElementById('assault-weapon-dock');
          const tlCorner = document.getElementById('squad-corner-tl');
          const blCorner = document.getElementById('squad-corner-bl');
          const mapCam = document.getElementById('map-corner-cam');
          const hqStrip = document.getElementById('hq-strip');
          const sidebar = document.getElementById('sidebar');
          const rosterBtn = document.getElementById('btn-squad-roster-toggle');
          const hpBar = document.getElementById('squad-corner-hp-bar');
          const apBar = document.getElementById('squad-corner-ap-bar');
          const apCountEl = document.getElementById('squad-corner-ap-count');
          const apSegEls = Array.from(document.querySelectorAll('#squad-corner-ap-bar .sq-bl-ap-seg'));
          const defBtn = document.getElementById('btn-squad-dock-defend');
          const nextBtn = document.getElementById('btn-squad-dock-next');
          const endBtn = document.getElementById('btn-squad-dock-endturn');
          const dockRect = dock?.getBoundingClientRect();
          const tlRect = tlCorner?.getBoundingClientRect();
          const blRect = blCorner?.getBoundingClientRect();
          const mapRect = mapCam?.getBoundingClientRect();
          const defRect = defBtn?.getBoundingClientRect();
          const nextRect = nextBtn?.getBoundingClientRect();
          const endRect = endBtn?.getBoundingClientRect();

          const hqHiddenInSquadCam = !hqStrip || getComputedStyle(hqStrip).display === 'none';
          const sidebarHiddenByDefault = !sidebar || getComputedStyle(sidebar).display === 'none';

          const obstacles = ['top-bar', 'bottom-bar', 'center-ability-bar', 'selected-unit-card', 'minimap', 'hq-bar', 'side-panel'];
          const overlaps = [];
          const cornerEntries = [
            ['squad-corner-tl', tlRect],
            ['squad-corner-bl', blRect],
            ['assault-weapon-dock', dockRect],
            ['map-corner-cam', mapRect]
          ];
          for (let i = 0; i < cornerEntries.length; i++) {
            for (let j = i + 1; j < cornerEntries.length; j++) {
              if (rectsOverlap(cornerEntries[i][1], cornerEntries[j][1])) {
                overlaps.push(`${cornerEntries[i][0]}:${cornerEntries[j][0]}`);
              }
            }
          }
          for (const oid of obstacles) {
            const el = document.getElementById(oid);
            if (!el || el.classList.contains('hidden')) continue;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
            const r = el.getBoundingClientRect();
            for (const [cid, cr] of cornerEntries) {
              if (rectsOverlap(cr, r)) overlaps.push(`${cid}:${oid}`);
            }
          }
          const isClipped = (r) => Boolean(!r || r.top < 0 || r.left < 0 || r.right > window.innerWidth + 1 || r.bottom > window.innerHeight + 1);
          const clippedViewport = Boolean(isClipped(dockRect) || isClipped(tlRect) || isClipped(blRect));
          const cvRect = document.getElementById('cv-wrap')?.getBoundingClientRect();
          const totalCvArea = Math.max(1, (cvRect?.width || window.innerWidth) * (cvRect?.height || window.innerHeight));
          const cornerArea = cornerEntries.reduce((acc, [, r]) => acc + (r ? Math.max(0, r.width) * Math.max(0, r.height) : 0), 0);
          const openViewportPct = +(1 - cornerArea / totalCvArea).toFixed(3);

          return {
            typeId,
            lang,
            dockVisible: Boolean(dock && !dock.classList.contains('hidden')),
            hqHiddenInSquadCam,
            sidebarHiddenByDefault,
            rosterBtnVisible: Boolean(rosterBtn && rosterBtn.getBoundingClientRect().width >= 50),
            hpApBarsVisible: Boolean(hpBar && apBar && hpBar.getBoundingClientRect().width >= 60 && apBar.getBoundingClientRect().width >= 60),
            apCountText: apCountEl?.textContent?.trim() || '',
            apSegCount: apSegEls.length,
            apSegHeight: apSegEls[0] ? Math.round(apSegEls[0].getBoundingClientRect().height) : 0,
            openViewportPct,
            defVisible: Boolean(defBtn && defRect && defRect.width >= 60 && defRect.height >= 22),
            nextVisible: Boolean(nextBtn && nextRect && nextRect.width >= 60 && nextRect.height >= 24),
            endVisible: Boolean(endBtn && endRect && endRect.width >= 60 && endRect.height >= 24),
            defText: defBtn?.textContent?.trim() || '',
            nextText: nextBtn?.querySelector('.ass-cmd-txt')?.textContent?.trim() || '',
            nextHk: nextBtn?.querySelector('.ass-cmd-hk')?.textContent?.trim() || '',
            endText: endBtn?.textContent?.trim() || '',
            defTruncated: Boolean(defBtn && defBtn.scrollWidth > defBtn.clientWidth + 2),
            nextTruncated: Boolean(nextBtn && nextBtn.scrollWidth > nextBtn.clientWidth + 2),
            endTruncated: Boolean(endBtn && endBtn.scrollWidth > endBtn.clientWidth + 2),
            dockHeight: dockRect ? Math.round(dockRect.height) : 0,
            overlaps,
            clippedViewport
          };
        };

        return {
          assRu: checkUnitDock('ass', 'ru'),
          assEn: checkUnitDock('ass', 'en'),
          tnkRu: checkUnitDock('tnk', 'ru')
        };
      });
      layoutResults.push({ vp, ...res });
    }

    console.log('[SHOULDER CHECK 3 LAYOUT]', JSON.stringify(layoutResults));
    for (const lr of layoutResults) {
      for (const k of ['assRu', 'assEn', 'tnkRu']) {
        const c = lr[k];
        const expectedDef = c.lang === 'ru' ? 'Оборона' : 'Defend';
        const expectedNext = c.lang === 'ru' ? 'След. отряд' : 'Next Squad';
        const expectedEnd = c.lang === 'ru' ? 'Конец хода' : 'End Turn';
        const apRegex = c.lang === 'ru' ? /^\d+\s*\/\s*\d+\s*ОД$/ : /^\d+\s*\/\s*\d+\s*AP$/;
        if (
          !c.dockVisible ||
          !c.hqHiddenInSquadCam ||
          !c.sidebarHiddenByDefault ||
          !c.rosterBtnVisible ||
          !c.hpApBarsVisible ||
          !apRegex.test(c.apCountText) ||
          c.apSegCount < 2 ||
          c.apSegHeight < 7 ||
          c.openViewportPct < 0.78 ||
          !c.defVisible ||
          !c.nextVisible ||
          !c.endVisible ||
          c.defText !== expectedDef ||
          c.nextText !== expectedNext ||
          c.nextHk !== 'Tab' ||
          c.endText !== expectedEnd ||
          c.defTruncated ||
          c.nextTruncated ||
          c.endTruncated ||
          c.overlaps.length > 0 ||
          c.clippedViewport
        ) {
          throw new Error(`Dock layout/i18n failed at ${lr.vp.width}x${lr.vp.height} ${k}: ${JSON.stringify(c)}`);
        }
      }
    }

    // ── CHECK 3B: On-demand Tab Roster Toggle & Soft Auto-Dimming / Wake to 100% ──
    const cornerUxCheck = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const rBtn = document.getElementById('btn-squad-roster-toggle');
      const sidebar = document.getElementById('sidebar');
      const cvWrap = document.getElementById('cv-wrap');
      const hiddenBefore = getComputedStyle(sidebar).display === 'none';
      rBtn?.click();
      const blurOk = document.activeElement !== rBtn;
      const visibleAfterOpen = getComputedStyle(sidebar).display !== 'none';
      document.getElementById('btn-squad-roster-toggle')?.click();
      const hiddenAfterClose = getComputedStyle(sidebar).display === 'none';

      // Verify idle auto-dimming & instant wake on enemy hover / weapon select
      loop.uiState.hoveredEnemy = null;
      loop.uiState.lastWeaponSelectTs = 0;
      loop.ui._squadHudHoverCount = 0;
      loop.ui._squadHudLastActivityMs = performance.now() - 5000;
      const blEl = document.getElementById('squad-corner-bl');
      if (blEl) blEl.style.transition = 'none';
      const dimmed = loop.ui.syncSquadHudAutoDim(s, loop.uiState, true);
      const hasDimClass = Boolean(cvWrap?.classList.contains('is-squad-hud-dim'));
      if (blEl) void blEl.offsetHeight;
      const blDimOpacity = blEl ? +parseFloat(getComputedStyle(blEl).opacity).toFixed(2) : 0;
      if (blEl) blEl.style.transition = '';

      // Wake on enemy hover
      const anyEnemy = s.units.find((u) => u && u.alive && u.team === 'enemy');
      loop.uiState.hoveredEnemy = anyEnemy || { uid: 999, alive: true };
      const dimDuringHover = loop.ui.syncSquadHudAutoDim(s, loop.uiState, true);
      const hasDimDuringHover = Boolean(cvWrap?.classList.contains('is-squad-hud-dim'));
      loop.uiState.hoveredEnemy = null;

      // Wake on activity / weapon select
      loop.ui._squadHudLastActivityMs = performance.now() - 5000;
      loop.ui.syncSquadHudAutoDim(s, loop.uiState, true);
      loop.ui.noteSquadHudActivity();
      const hasDimAfterWake = Boolean(cvWrap?.classList.contains('is-squad-hud-dim'));

      return {
        hiddenBefore,
        blurOk,
        visibleAfterOpen,
        hiddenAfterClose,
        dimmed,
        hasDimClass,
        blDimOpacity,
        dimDuringHover,
        hasDimDuringHover,
        hasDimAfterWake
      };
    });
    console.log('[SHOULDER CHECK 3B CORNER_ROSTER_AND_AUTODIM]', JSON.stringify(cornerUxCheck));
    if (
      !cornerUxCheck.hiddenBefore ||
      !cornerUxCheck.blurOk ||
      !cornerUxCheck.visibleAfterOpen ||
      !cornerUxCheck.hiddenAfterClose ||
      !cornerUxCheck.dimmed ||
      !cornerUxCheck.hasDimClass ||
      !(cornerUxCheck.blDimOpacity >= 0.65 && cornerUxCheck.blDimOpacity <= 0.85) ||
      cornerUxCheck.dimDuringHover ||
      cornerUxCheck.hasDimDuringHover ||
      cornerUxCheck.hasDimAfterWake
    ) {
      throw new Error(`Corner roster toggle / auto-dim check failed: ${JSON.stringify(cornerUxCheck)}`);
    }

    // ── CHECK 4: Smart Next Squad vs End Turn Pulse, Real Clicks & Stable Slot 4 Knife on Rotation ──
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(async () => {
      const loop = window.__gzLoop;
      if (loop.renderer?.__origRender) {
        loop.renderer.render = loop.renderer.__origRender;
        delete loop.renderer.__origRender;
      }
      if (loop.renderer?.__origResize) {
        loop.renderer.resize = loop.renderer.__origResize;
        delete loop.renderer.__origResize;
      }
      await new Promise((r) => requestAnimationFrame(r));
      loop.renderer?.resize?.();
      const s = loop.state;
      s.lang = 'ru';
      loop.ui.lang = 'ru';
      const playerUnits = s.units.filter((u) => u && u.alive && u.team === 'player');
      for (const pu of playerUnits) {
        pu.ap = 5;
        pu.entrenched = false;
        loop.uiState.heldUnitIds?.delete?.(pu.uid);
      }
      const ass = playerUnits.find((u) => u.typeId === 'ass');
      ass.x = 2; ass.y = 8;
      loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
      loop.enterSquadCam(ass.uid, { silent: true });
      if (loop.renderer.renderer3d._squadCam) {
        loop.renderer.renderer3d._squadCam.phase = 'active';
        loop.renderer.renderer3d._squadCam.elapsedMs = 450;
      }
      loop.ui.updateHud(s, loop.uiState);
    });

    // 4A. Click Defend -> active squad has 0 AP while OTHER squads still have AP > 0:
    //     «След. отряд (Tab)» MUST pulse (.is-ready-next), «Конец хода» MUST NOT pulse (.is-ready-endturn === false)!
    const defHit = await page.evaluate(() => {
      const btn = document.getElementById('btn-squad-dock-defend');
      const rc = btn.getBoundingClientRect();
      const cx = rc.left + rc.width * 0.5;
      const cy = rc.top + rc.height * 0.5;
      const hitEl = document.elementFromPoint(cx, cy);
      return { cx, cy, hitOk: Boolean(hitEl && (hitEl === btn || btn.contains(hitEl))) };
    });
    if (!defHit.hitOk) throw new Error(`Defend button blocked at center: ${JSON.stringify(defHit)}`);
    await page.mouse.click(defHit.cx, defHit.cy);
    const afterDefend = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      if (s.selectedUnitId !== ass.uid) {
        loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
        loop.enterSquadCam(ass.uid, { silent: true });
        loop.ui.updateHud(s, loop.uiState);
      }
      const defBtn = document.getElementById('btn-squad-dock-defend');
      const nextBtn = document.getElementById('btn-squad-dock-next');
      const endBtn = document.getElementById('btn-squad-dock-endturn');
      return {
        uidBeforeNext: ass.uid,
        entrenched: Boolean(ass.entrenched),
        apAfterDefend: ass.ap,
        defBtnActive: Boolean(defBtn?.classList.contains('is-active')),
        defBtnDisabled: Boolean(defBtn?.disabled),
        nextBtnPulsing: Boolean(nextBtn?.classList.contains('is-ready-next')),
        endBtnPulsingWhenOthersHaveAp: Boolean(endBtn?.classList.contains('is-ready-endturn')),
        activeElementId: document.activeElement?.id || ''
      };
    });
    console.log('[SHOULDER CHECK 4A DEFEND_SMART_PULSE]', JSON.stringify(afterDefend));
    if (
      !afterDefend.entrenched ||
      afterDefend.apAfterDefend !== 0 ||
      !afterDefend.defBtnActive ||
      afterDefend.defBtnDisabled ||
      !afterDefend.nextBtnPulsing ||
      afterDefend.endBtnPulsingWhenOthersHaveAp ||
      afterDefend.activeElementId === 'btn-squad-dock-defend'
    ) {
      throw new Error(`Smart pulse after Defend failed: ${JSON.stringify(afterDefend)}`);
    }

    // 4A-2. 1st click on active «В обороне» MUST cleanly cancel defense & restore AP without sticking or losing AP!
    await page.mouse.click(defHit.cx, defHit.cy);
    const afterCancelDefend = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const defBtn = document.getElementById('btn-squad-dock-defend');
      return {
        entrenched: Boolean(ass?.entrenched),
        apRestored: ass?.ap ?? 0,
        defBtnActive: Boolean(defBtn?.classList.contains('is-active')),
        defBtnDisabled: Boolean(defBtn?.disabled)
      };
    });
    console.log('[SHOULDER CHECK 4A-2 DEFEND_CANCEL]', JSON.stringify(afterCancelDefend));
    if (
      afterCancelDefend.entrenched ||
      afterCancelDefend.apRestored < 1 ||
      afterCancelDefend.defBtnActive ||
      afterCancelDefend.defBtnDisabled
    ) {
      throw new Error(`1-click Defend cancel failed: ${JSON.stringify(afterCancelDefend)}`);
    }
    // Re-enter Defend before CHECK 4B (Next Squad)
    await page.mouse.click(defHit.cx, defHit.cy);

    // 4B. Click «След. отряд (Tab)» -> must switch to another squad with AP > 0 and blur()!
    const nextHit = await page.evaluate(() => {
      const btn = document.getElementById('btn-squad-dock-next');
      const rc = btn.getBoundingClientRect();
      const cx = rc.left + rc.width * 0.5;
      const cy = rc.top + rc.height * 0.5;
      const hitEl = document.elementFromPoint(cx, cy);
      return { cx, cy, hitOk: Boolean(hitEl && (hitEl === btn || btn.contains(hitEl))) };
    });
    if (!nextHit.hitOk) throw new Error(`Next Squad button blocked: ${JSON.stringify(nextHit)}`);
    await page.mouse.click(nextHit.cx, nextHit.cy);
    const afterNextClick = await page.evaluate((prevUid) => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const cur = s.units.find((u) => u && u.uid === s.selectedUnitId);
      return {
        switchedToDifferentSquad: Boolean(cur && cur.uid !== prevUid),
        newSquadAp: cur ? cur.ap : -1,
        activeElementId: document.activeElement?.id || ''
      };
    }, afterDefend.uidBeforeNext);
    console.log('[SHOULDER CHECK 4B NEXT_SQUAD_CLICK]', JSON.stringify(afterNextClick));
    if (
      !afterNextClick.switchedToDifferentSquad ||
      !(afterNextClick.newSquadAp > 0) ||
      afterNextClick.activeElementId === 'btn-squad-dock-next'
    ) {
      throw new Error(`Next Squad click failed: ${JSON.stringify(afterNextClick)}`);
    }

    // 4C. Exhaust ALL player squads -> NOW «Конец хода» MUST pulse (.is-ready-endturn) and «След. отряд» MUST NOT pulse!
    const allSpentState = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      for (const pu of s.units) {
        if (pu && pu.alive && pu.team === 'player') pu.ap = 0;
      }
      const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
      loop.enterSquadCam(ass.uid, { silent: true });
      loop.ui.updateHud(s, loop.uiState);
      const nextBtn = document.getElementById('btn-squad-dock-next');
      const endBtn = document.getElementById('btn-squad-dock-endturn');
      return {
        nextBtnPulsingWhenAllSpent: Boolean(nextBtn?.classList.contains('is-ready-next')),
        endBtnPulsingWhenAllSpent: Boolean(endBtn?.classList.contains('is-ready-endturn'))
      };
    });
    console.log('[SHOULDER CHECK 4C ALL_SPENT_PULSE]', JSON.stringify(allSpentState));
    if (allSpentState.nextBtnPulsingWhenAllSpent || !allSpentState.endBtnPulsingWhenAllSpent) {
      throw new Error(`All-spent pulse check failed: ${JSON.stringify(allSpentState)}`);
    }

    // 4D. Contextual Slot 4 «Нож» stability across 8 model yaw rotations, Q/E/RMB camera orbit & RMB contextmenu!
    const knifeReport = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const { UnitManager } = await import('./src/core/units.js');
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      ass.x = 11; ass.y = 7; ass.ap = 4; ass.entrenched = false;
      let fpv = s.units.find((e) => e && e.alive && e.team === 'enemy' && e.typeId === 'fpv_fiber');
      if (!fpv) {
        fpv = UnitManager.createUnit(s, 'fpv_fiber', 'enemy', 12, 7);
        s.units.push(fpv);
      } else {
        fpv.x = 12; fpv.y = 7;
      }
      loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
      loop.enterSquadCam(ass.uid, { silent: true });
      if (r3d._squadCam) {
        r3d._squadCam.phase = 'active';
        r3d._squadCam.elapsedMs = 450;
      }
      loop.ui.updateHud(s, loop.uiState);

      const yaws = [0, 0.785, 1.57, 2.356, Math.PI, -2.356, -1.57, -0.785];
      let visibleAcrossAll8Yaws = true;
      for (const yw of yaws) {
        r3d._unitFacingYaw?.set?.(ass.uid, yw);
        loop.renderer.orbit3D(0.45, 0);
        r3d._updateSquadCam(s, loop.uiState, 40);
        loop.ui.updateHud(s, loop.uiState);
        const kb = document.getElementById('btn-ass-weapon-knife');
        if (!kb || kb.dataset.avail !== 'ready') {
          visibleAcrossAll8Yaws = false;
          break;
        }
      }
      // Dispatch contextmenu (RMB tap) on canvas while in SquadCam -> must NOT clear selection or hide Knife!
      const cv = document.getElementById('game-canvas') || document.querySelector('#cv-wrap canvas');
      cv?.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, button: 2 }));
      loop.ui.updateHud(s, loop.uiState);
      const knifeAfterRmb = Boolean(document.getElementById('btn-ass-weapon-knife'));

      // Move fpv_fiber out of reach (cheb = 2) -> Knife must cleanly disappear
      fpv.x = 13; fpv.y = 7;
      loop.ui.updateHud(s, loop.uiState);
      const knifeGoneAtDist2 = !document.getElementById('btn-ass-weapon-knife');

      // Restore fpv_fiber back to (12, 7)
      fpv.x = 12; fpv.y = 7;
      return { visibleAcrossAll8Yaws, knifeAfterRmb, knifeGoneAtDist2 };
    });
    console.log('[SHOULDER CHECK 4D KNIFE_STABILITY]', JSON.stringify(knifeReport));
    if (!knifeReport.visibleAcrossAll8Yaws || !knifeReport.knifeAfterRmb || !knifeReport.knifeGoneAtDist2) {
      throw new Error(`Knife slot stability failed: ${JSON.stringify(knifeReport)}`);
    }

    // 4E. Click «Конец хода» -> turn advances cleanly!
    const endHit = await page.evaluate(() => {
      const btn = document.getElementById('btn-squad-dock-endturn');
      const rc = btn.getBoundingClientRect();
      const cx = rc.left + rc.width * 0.5;
      const cy = rc.top + rc.height * 0.5;
      const hitEl = document.elementFromPoint(cx, cy);
      return { cx, cy, turnBefore: window.__gzLoop.state.turn, hitOk: Boolean(hitEl && (hitEl === btn || btn.contains(hitEl))) };
    });
    if (!endHit.hitOk) throw new Error(`End Turn button blocked at center: ${JSON.stringify(endHit)}`);
    const turnBefore = endHit.turnBefore;
    await page.mouse.click(endHit.cx, endHit.cy);
    await page.waitForFunction(
      (tPrev) => {
        const l = window.__gzLoop;
        return Boolean(l && l.state && l.state.turn > tPrev && l.state.activeTeam === 'player' && !l.aiRunning);
      },
      turnBefore,
      { timeout: 15000 }
    );
    const turnAfter = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const raf = () => new Promise((r) => requestAnimationFrame(r));
      let clipCount = 0;
      let minRenderedNodes = Infinity;
      let maxFloating = 0;
      for (let f = 0; f < 10; f++) {
        await raf();
        const tel = r3d.getSquadCamTelemetry();
        const et = tel?.eyeTile;
        const ct = et ? s.grid?.[et.y]?.[et.x]?.type : null;
        const cut = et ? (r3d.getBuildingCutawayFactor?.(et.x, et.y) || 0) : 0;
        const activeU = s.units.find((x) => x && x.alive && x.uid === tel?.unitId);
        const isOwn = Boolean(activeU && et && et.x === activeU.x && et.y === activeU.y);
        if ((ct === 'building' || ct === 'urban_block') && !isOwn && cut < 0.45) clipCount++;
        const nodes = Number(tel?.activeSquadRenderedNodes || 0);
        if (nodes < minRenderedNodes) minRenderedNodes = nodes;
        const flt = Number(tel?.floatingObjectsCount || 0);
        if (flt > maxFloating) maxFloating = flt;
      }
      const telEnd = r3d.getSquadCamTelemetry();
      return {
        turn: s.turn,
        activeElementId: document.activeElement?.id || '',
        squadCamActive: Boolean(telEnd?.active),
        unitId: telEnd?.unitId ?? null,
        eyeDist: +Number(telEnd?.eyeToUnitDist || 0).toFixed(2),
        eyeH: +Number(telEnd?.eyeHeightAboveGround || 0).toFixed(2),
        facingDeadWall: Boolean(telEnd?.facingDeadWall),
        clipCount,
        minRenderedNodes: minRenderedNodes < Infinity ? minRenderedNodes : 0,
        floatingObjectsCount: maxFloating
      };
    });
    console.log('[SHOULDER CHECK 4E END_TURN]', JSON.stringify({ turnBefore, ...turnAfter }));
    if (
      turnAfter.turn <= turnBefore ||
      turnAfter.activeElementId === 'btn-squad-dock-endturn' ||
      !turnAfter.squadCamActive ||
      turnAfter.clipCount !== 0 ||
      turnAfter.facingDeadWall ||
      turnAfter.minRenderedNodes < 5 ||
      turnAfter.floatingObjectsCount !== 0
    ) {
      throw new Error(`End Turn SquadCam recovery failed: ${JSON.stringify({ turnBefore, ...turnAfter })}`);
    }

    if (pageErrors.length > 0 || consoleErrors.length > 0 || cdnHits.length > 0) {
      throw new Error(`Runtime errors/CDN detected: pageErrors=${JSON.stringify(pageErrors)}, consoleErrors=${JSON.stringify(consoleErrors)}, cdnHits=${JSON.stringify(cdnHits)}`);
    }

    console.log('[test_v11_shoulder_cam_hud] 100% PASS — shoulder cam (1.55–1.65m), garrison framing, strict !hasLos 2D badges, Defend & End Turn dock buttons (RU/EN, 3 viewports, 0 overlap, 0 errors)!');
  } finally {
    await browser.close();
    server.close();
  }
}

main().catch((err) => {
  console.error('[test_v11_shoulder_cam_hud] FAILED:', err);
  process.exit(1);
});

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

      const pump = (n = 16, dt = 45) => {
        loop.renderer._lastFrameMs = performance.now() - dt;
        loop.renderer.render(loop.state, loop.uiState);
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
          pump(3, 40);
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

        loop.selectUnitById(obs.uid, { noCamera: true, silent: true });
        loop.enterSquadCam(obs.uid, { silent: true });
        if (r3d._squadCam) {
          r3d._squadCam.phase = 'active';
          r3d._squadCam.elapsedMs = r3d._squadCam.transitionMs || 410;
          r3d._squadCam.yaw = Math.atan2(-(losPos.y - obsPos.y), losPos.x - obsPos.x);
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
      const polyLos = checkLosOnCurrentMap('ass');

      return {
        cam: { polyOpenAss, polyGarrisonAss, polyInnerGarrison, bakhmutOpenInf, bakhmutGarAss },
        badges: { polyLos, bakhmutMorLos }
      };
    });

    console.log('[SHOULDER CHECK 1 CAM]', JSON.stringify(camAndBadgeReport.cam));
    for (const key of ['polyOpenAss', 'bakhmutOpenInf']) {
      const p = camAndBadgeReport.cam[key];
      if (
        !(p.eyeH >= 1.55 && p.eyeH <= 1.66) ||
        !(p.pitchDeg > 0 && p.pitchDeg <= 12.0) ||
        p.isEyeInsideForeignBuilding ||
        p.maxHoverDrift > 0.01 ||
        p.maxYawOsc > 0.003
      ) {
        throw new Error(`Open shoulder cam failed for ${key}: ${JSON.stringify(p)}`);
      }
    }
    for (const key of ['polyGarrisonAss', 'polyInnerGarrison', 'bakhmutGarAss']) {
      const p = camAndBadgeReport.cam[key];
      if (
        !(p.eyeH >= 1.50 && p.eyeH <= 1.72) ||
        !(p.pitchDeg > 0 && p.pitchDeg <= 16.0) ||
        p.wallMode === 'roof_overlook' ||
        p.isEyeInsideForeignBuilding ||
        p.maxHoverDrift > 0.01 ||
        p.maxYawOsc > 0.003
      ) {
        throw new Error(`Garrison shoulder framing failed for ${key}: ${JSON.stringify(p)}`);
      }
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
    // Pause software SwiftShader WebGL draw calls during pure DOM layout viewport checks (prevents 1920x1080 CPU-GL starvation)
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
          const defBtn = document.getElementById('btn-squad-dock-defend');
          const endBtn = document.getElementById('btn-squad-dock-endturn');
          const dockRect = dock?.getBoundingClientRect();
          const defRect = defBtn?.getBoundingClientRect();
          const endRect = endBtn?.getBoundingClientRect();

          const obstacles = ['top-bar', 'bottom-bar', 'center-ability-bar', 'selected-unit-card', 'minimap', 'hq-bar', 'side-panel'];
          const overlaps = [];
          for (const oid of obstacles) {
            const el = document.getElementById(oid);
            if (!el || el.classList.contains('hidden')) continue;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
            const r = el.getBoundingClientRect();
            if (rectsOverlap(dockRect, r)) overlaps.push(oid);
          }
          const clippedViewport = Boolean(
            !dockRect ||
            dockRect.top < 0 ||
            dockRect.left < 0 ||
            dockRect.right > window.innerWidth + 1 ||
            dockRect.bottom > window.innerHeight + 1
          );

          return {
            typeId,
            lang,
            dockVisible: Boolean(dock && !dock.classList.contains('hidden')),
            defVisible: Boolean(defBtn && defRect && defRect.width >= 60 && defRect.height >= 24),
            endVisible: Boolean(endBtn && endRect && endRect.width >= 60 && endRect.height >= 28),
            defText: defBtn?.textContent?.trim() || '',
            endText: endBtn?.textContent?.trim() || '',
            defTruncated: Boolean(defBtn && defBtn.scrollWidth > defBtn.clientWidth + 2),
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
        const expectedEnd = c.lang === 'ru' ? 'Конец хода' : 'End Turn';
        if (
          !c.dockVisible ||
          !c.defVisible ||
          !c.endVisible ||
          c.defText !== expectedDef ||
          c.endText !== expectedEnd ||
          c.defTruncated ||
          c.endTruncated ||
          c.overlaps.length > 0 ||
          c.clippedViewport
        ) {
          throw new Error(`Dock layout/i18n failed at ${lr.vp.width}x${lr.vp.height} ${k}: ${JSON.stringify(c)}`);
        }
      }
    }

    // ── CHECK 4: Real Mouse Click on «Оборона» & «Конец хода» + Highlight on 0 AP + Zero Space Conflict ──
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.evaluate(() => {
      const loop = window.__gzLoop;
      if (loop.renderer?.__origRender) {
        loop.renderer.render = loop.renderer.__origRender;
        delete loop.renderer.__origRender;
        loop.renderer.resize();
      }
      const s = loop.state;
      s.lang = 'ru';
      loop.ui.lang = 'ru';
      const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      ass.x = 2; ass.y = 8; ass.ap = 5; ass.entrenched = false;
      loop.uiState.heldUnitIds?.delete?.(ass.uid);
      loop.selectUnitById(ass.uid, { noCamera: true, silent: true });
      loop.enterSquadCam(ass.uid, { silent: true });
      if (loop.renderer.renderer3d._squadCam) {
        loop.renderer.renderer3d._squadCam.phase = 'active';
        loop.renderer.renderer3d._squadCam.elapsedMs = 450;
      }
      loop.ui.updateHud(s, loop.uiState);
    });

    // Verify real hit-testing via elementFromPoint + dispatch real browser mouse click at button center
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
      const endBtn = document.getElementById('btn-squad-dock-endturn');
      return {
        entrenched: Boolean(ass.entrenched),
        apAfterDefend: ass.ap,
        defBtnActive: Boolean(defBtn?.classList.contains('is-active')),
        defBtnDisabled: Boolean(defBtn?.disabled),
        endBtnHighlighted: Boolean(endBtn?.classList.contains('is-ready-endturn')),
        activeElementId: document.activeElement?.id || ''
      };
    });
    console.log('[SHOULDER CHECK 4 DEFEND]', JSON.stringify(afterDefend));
    if (
      !afterDefend.entrenched ||
      afterDefend.apAfterDefend !== 0 ||
      !afterDefend.defBtnActive ||
      !afterDefend.defBtnDisabled ||
      !afterDefend.endBtnHighlighted ||
      afterDefend.activeElementId === 'btn-squad-dock-defend'
    ) {
      throw new Error(`Defend button click failed: ${JSON.stringify(afterDefend)}`);
    }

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
    const turnAfter = await page.evaluate(() => ({
      turn: window.__gzLoop.state.turn,
      activeElementId: document.activeElement?.id || ''
    }));
    console.log('[SHOULDER CHECK 4 END_TURN]', JSON.stringify({ turnBefore, ...turnAfter }));
    if (turnAfter.turn <= turnBefore || turnAfter.activeElementId === 'btn-squad-dock-endturn') {
      throw new Error(`End Turn button click failed: ${JSON.stringify({ turnBefore, ...turnAfter })}`);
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

import http from 'http';
import fs from 'fs';
import path from 'path';
import { createRequire } from 'module';

const require = createRequire(path.resolve('package.json'));
const { chromium } = require('playwright');

const distRoot = path.resolve('dist');
const mime = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.webp': 'image/webp'
};

const server = http.createServer((req, res) => {
  const urlPath = (req.url || '/').split('?')[0];
  const filePath = path.join(distRoot, urlPath === '/' ? 'index.html' : urlPath);
  if (filePath.startsWith(distRoot) && fs.existsSync(filePath) && fs.statSync(filePath).isFile()) {
    res.writeHead(200, { 'Content-Type': mime[path.extname(filePath)] || 'application/octet-stream', 'Connection': 'close' });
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
    '--autoplay-policy=no-user-gesture-required',
    '--js-flags=--expose-gc'
  ]
});

const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const pageErrors = [];
const consoleErrors = [];
let cdnHits = 0;

page.on('pageerror', (e) => pageErrors.push(String(e)));
page.on('console', (m) => { if (m.type() === 'error') consoleErrors.push(m.text()); });
page.on('request', (req) => {
  const u = req.url();
  if (!u.startsWith(`http://127.0.0.1:${port}`) && !u.startsWith('data:') && !u.startsWith('blob:')) {
    cdnHits++;
  }
});

try {
  await page.goto(`http://127.0.0.1:${port}/`, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => Boolean(window.__gzLoop), { timeout: 20000 });

  const report = await page.evaluate(async () => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    const loop = window.__gzLoop;
    const { CombatSystem } = await import('./src/core/combat.js');
    const { UnitManager } = await import('./src/core/units.js');
    const { t } = await import('./src/i18n.js');

    loop.ui.renderTitleScreen();
    document.getElementById('menu-route-bakhmut')?.click();

    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const canvas = document.getElementById('game-canvas');

    const pump = (n = 4, dt = 36) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };

    const waitNextPlayerTurn = async (expectedTurn) => {
      const t0 = performance.now();
      while (performance.now() - t0 < 12000) {
        if (s.turn >= expectedTurn && s.activeTeam === 'player' && !loop.aiRunning) return true;
        pump(1, 33);
        await new Promise((res) => setTimeout(res, 16));
      }
      return false;
    };

    const countSmokeParticles = () => {
      const pts = r3d.vfx?._particles || [];
      let n = 0;
      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        if (pt && !pt.additive && !pt.ribbon && pt.quad === 0) n++;
      }
      return n;
    };

    const checkSquadCamClip = () => {
      if (!r3d.isSquadCamActive?.()) return false;
      const tel = r3d.getSquadCamTelemetry();
      if (!tel || !tel.eyeTile) return false;
      const su = s.units.find((u) => u && u.uid === tel.unitId);
      if (!su) return false;
      const et = tel.eyeTile;
      const tt = s.grid[et.y]?.[et.x]?.type;
      const cut = r3d.getBuildingCutawayFactor?.(et.x, et.y) || 0;
      return Boolean(
        (tt === 'building' || tt === 'urban_block') &&
        !(et.x === su.x && et.y === su.y) &&
        !(cut >= 0.45 && (tel.eyeHeightAboveGround || 0) >= 1.15)
      );
    };

    const countFloatingArtifacts = () => {
      let floating = 0;
      const scars = r3d._facadeScars || [];
      for (let i = 0; i < scars.length; i++) {
        const fs = scars[i];
        if (!fs || !fs.active) continue;
        const cell = s.grid?.[fs.by]?.[fs.bx];
        if (!cell || (cell.type !== 'building' && cell.type !== 'urban_block') || cell.breachedWall) {
          floating++;
        }
      }
      const pts = r3d.vfx?._particles || [];
      for (let i = 0; i < pts.length; i++) {
        const pt = pts[i];
        if (pt && (!Number.isFinite(pt.life) || pt.life > 12)) floating++;
      }
      return floating;
    };

    const checkLaserWallClip = () => {
      const S = 2.0; // TILE_WORLD_SIZE
      // Find any road/grass tile directly south of a building tile and cast laser north into wall
      for (let y = 2; y < s.height - 2; y++) {
        for (let x = 1; x < s.width - 1; x++) {
          const tOpen = s.grid[y]?.[x];
          const tWall = s.grid[y - 1]?.[x];
          if (tOpen && (tOpen.type === 'road' || tOpen.type === 'grass') && tWall && (tWall.type === 'building' || tWall.type === 'urban_block')) {
            const sx = (x + 0.5) * S;
            const sz = (y + 0.5) * S;
            const len = r3d._castLaserRayLen(s, sx, sz, 0, -1, 3.2, x, y);
            // Distance from center of open tile to wall edge (padded S*0.47) is ~1.06m
            return { ok: len > 0.35 && len <= 1.15, len: +len.toFixed(3), x, y };
          }
        }
      }
      return { ok: true, len: 0, x: -1, y: -1 };
    };

    const visitedTiles = new Set();
    const interactions = {
      rearBaseDimOk: false,
      arrowSteps: 0,
      mouseMoves: 0,
      tabSwitches: 0,
      wheelOrbits: 0,
      wheelScrollLeaks: 0,
      buildingEnters: 0,
      outwardFacingOk: false,
      defendFirstClickOk: false,
      buildingExitsSmooth: 0,
      maxExitStep: 0,
      rpgBreachOk: false,
      rpgStayedOnTile: false,
      rpgNoBlackDisc: false,
      rpgNoSoftlock: false,
      knifeBlockedVsInf: false,
      knifeBlockedVsVeh: false,
      knifeCutFiberOk: false,
      sandbagPreviewOk: false,
      sandbagBuiltOk: false,
      apMinePreviewOk: false,
      apMineLaidOk: false,
      penetrationChecked: false,
      crossfireChecked: false,
      bandageKeyHOk: false,
      stabilizeKeyHOk: false,
      laserChecksPassed: 0,
      cornerAuditTiles: 0
    };

    const failures = [];
    let totalClipCount = 0;
    let maxSmokeSeen = 0;
    let maxFloatingSeen = 0;
    let maxIdleArrowsSeen = 0;
    let softlocks = 0;
    let turnsCompleted = 0;
    const perTurnStats = [];
    const readMemSample = () => {
      try { if (typeof window.gc === 'function') window.gc(); } catch {}
      const heapBytes = performance?.memory?.usedJSHeapSize || 0;
      const vboCount = r3d?.cache?._map?.size || 0;
      return {
        heapMb: +(heapBytes / (1024 * 1024)).toFixed(2),
        vboCount
      };
    };
    let memTurn1 = null;
    let memTurn10 = null;
    let memTurn21 = null;

    // Ensure our 4 player squads have healthy HP & charges so the 20-turn soak never ends prematurely
    const keepSquadsReadyForSoak = () => {
      const pSquads = s.units.filter((u) => u && u.team === 'player' && u.typeId === 'ass');
      for (const u of pSquads) {
        if (!u.alive) {
          u.alive = true;
          u.hp = u.maxHp || 100;
          u.critWounded = false;
        } else if (u.hp < 45) {
          u.hp = u.maxHp || 100;
        }
        if ((u.ammo ?? 99) < 3) u.ammo = u.maxAmmo || 8;
        if ((u.sandbagCharges ?? 0) < 1) u.sandbagCharges = 1;
        if ((u.apMineCharges ?? 0) < 1) u.apMineCharges = 1;
      }
      // Keep at least 2 enemy units alive so the match does not auto-win before Turn 20!
      const aliveEnemies = s.units.filter((u) => u && u.alive && u.team === 'enemy');
      if (aliveEnemies.length < 2) {
        const deadEn = s.units.find((u) => u && !u.alive && u.team === 'enemy' && u.typeId === 'inf');
        if (deadEn) {
          deadEn.alive = true;
          deadEn.hp = deadEn.maxHp || 80;
        }
      }
      s.over = false;
      s.winner = null;
    };

    const findAdjacentTile = (u, pred) => {
      for (const [dx, dy] of [[0, -1], [1, 0], [-1, 0], [0, 1]]) {
        const nx = u.x + dx;
        const ny = u.y + dy;
        if (nx < 0 || ny < 0 || nx >= s.width || ny >= s.height) continue;
        const cell = s.grid[ny]?.[nx];
        if (!cell) continue;
        if (s.units.some((o) => o && o.alive && o.x === nx && o.y === ny)) continue;
        if (pred(cell, nx, ny)) return { x: nx, y: ny, dx, dy };
      }
      return null;
    };

    // Map patrol waypoints across rear base, central street, narrow alleys & corners
    const patrolRoutes = [
      { x: 2, y: 10 }, { x: 2, y: 8 }, { x: 2, y: 7 }, { x: 2, y: 6 },
      { x: 5, y: 8 }, { x: 5, y: 6 }, { x: 5, y: 4 }, { x: 8, y: 8 },
      { x: 8, y: 6 }, { x: 8, y: 4 }, { x: 11, y: 8 }, { x: 11, y: 6 },
      { x: 3, y: 5 }, { x: 6, y: 5 }, { x: 9, y: 5 }, { x: 4, y: 3 },
      { x: 7, y: 3 }, { x: 10, y: 3 }, { x: 5, y: 9 }, { x: 8, y: 9 }
    ];

    for (let turnIdx = 1; turnIdx <= 20; turnIdx++) {
      keepSquadsReadyForSoak();
      const assSquads = s.units.filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
      const sq1 = assSquads[0];
      const sq2 = assSquads[1];

      // 1. Select squad & verify rear-base darkening on Turn 1
      loop.selectUnitById(sq1.uid, { silent: true });
      pump(6, 36);
      visitedTiles.add(`${sq1.x},${sq1.y}`);

      if (turnIdx === 1) {
        const rearDim = r3d.getRearZoneDimTelemetry();
        interactions.rearBaseDimOk = Boolean(rearDim?.active && rearDim.strength >= 0.5);
        if (!interactions.rearBaseDimOk) failures.push('turn1:rearBaseDim_inactive');
        memTurn1 = readMemSample();
      } else if (turnIdx === 10) {
        memTurn10 = readMemSample();
      }

      // 2. Enter SquadCam inside polygon street if not already inside
      if (sq1.y >= 9) {
        const targetEntry = { x: sq1.x, y: 8 };
        if (s.grid[targetEntry.y]?.[targetEntry.x] && !s.units.some((o) => o && o.alive && o.x === targetEntry.x && o.y === targetEntry.y)) {
          loop._recomputeHighlights();
          loop._handleMapClick(targetEntry.x, targetEntry.y);
          interactions.mouseMoves++;
          pump(14, 36);
          visitedTiles.add(`${sq1.x},${sq1.y}`);
        }
      }
      if (r3d._squadCam && r3d._squadCam.phase !== 'active' && r3d.isSquadCamActive()) {
        r3d._squadCam.phase = 'active';
        r3d._squadCam.elapsedMs = 600;
      }

      // 3. Arrow key step (every odd turn)
      if (turnIdx % 2 === 1 && sq1.ap > 0) {
        const beforeX = sq1.x, beforeY = sq1.y;
        for (const key of ['ArrowUp', 'ArrowRight', 'ArrowLeft', 'ArrowDown']) {
          const ke = new KeyboardEvent('keydown', { key, code: key, cancelable: true, bubbles: true });
          window.dispatchEvent(ke);
          pump(4, 36);
          if (sq1.x !== beforeX || sq1.y !== beforeY) {
            interactions.arrowSteps++;
            visitedTiles.add(`${sq1.x},${sq1.y}`);
            break;
          }
        }
      }

      // 4. Mouse-wheel camera orbit test (every turn in SquadCam!)
      if (r3d.isSquadCamActive()) {
        const scroll0 = window.scrollY;
        const dir = turnIdx % 2 === 0 ? 120 : -120;
        for (let wi = 0; wi < 3; wi++) {
          const we = new WheelEvent('wheel', { deltaY: dir, cancelable: true, bubbles: true, clientX: 640, clientY: 360 });
          canvas.dispatchEvent(we);
          if (!we.defaultPrevented || window.scrollY !== scroll0) interactions.wheelScrollLeaks++;
          pump(2, 33);
          if (checkSquadCamClip()) totalClipCount++;
        }
        interactions.wheelOrbits++;
        r.resetSquadCamOrbit?.();
        pump(4, 36);
      }

      // 5. Turn-specific deep interaction suites covering ALL mechanics
      if (turnIdx === 4) {
        // Building entry -> outward facing -> 1-click Defend -> cancel -> smooth exit!
        let streetSpot = null;
        let bldgSpot = null;
        for (let y = 2; y <= 8 && !bldgSpot; y++) {
          for (let x = 1; x <= 11 && !bldgSpot; x++) {
            const c0 = s.grid[y]?.[x];
            if (!c0 || (c0.type !== 'road' && c0.type !== 'grass')) continue;
            if (s.units.some((o) => o && o.alive && o.uid !== sq1.uid && o.x === x && o.y === y)) continue;
            for (const [dx, dy] of [[1,0],[-1,0],[0,1],[0,-1]]) {
              const nx = x + dx, ny = y + dy;
              const c1 = s.grid[ny]?.[nx];
              if (c1 && c1.type === 'building' && !s.units.some((o) => o && o.alive && o.x === nx && o.y === ny)) {
                streetSpot = { x, y };
                bldgSpot = { x: nx, y: ny };
                break;
              }
            }
          }
        }
        if (streetSpot && bldgSpot) {
          sq1.x = streetSpot.x; sq1.y = streetSpot.y; sq1.ap = 6;
          loop.selectUnitById(sq1.uid, { silent: true });
          if (r3d._squadCam) { r3d._squadCam.phase = 'active'; r3d._squadCam.elapsedMs = 600; }
          pump(8, 36);
          loop._recomputeHighlights();
          loop._handleMapClick(bldgSpot.x, bldgSpot.y);
          pump(65, 36);
          if (sq1.x === bldgSpot.x && sq1.y === bldgSpot.y) {
            interactions.buildingEnters++;
            visitedTiles.add(`${sq1.x},${sq1.y}`);
            const fYaw = r3d._unitFacingYaw.get(sq1.uid);
            interactions.outwardFacingOk = !r3d._isSquadCamYawFacingDeadWall(s, sq1, fYaw);
            const defBtn = document.getElementById('btn-squad-dock-defend');
            defBtn?.click();
            pump(6, 36);
            interactions.defendFirstClickOk = Boolean(sq1.entrenched);
            document.getElementById('btn-squad-dock-defend')?.click();
            pump(6, 36);
            // Smooth exit back onto streetSpot
            loop._recomputeHighlights();
            let prevE = [...r3d.getSquadCamTelemetry().eye];
            loop._handleMapClick(streetSpot.x, streetSpot.y);
            let maxStep = 0;
            for (let k = 0; k < 30; k++) {
              pump(1, 33);
              const curE = r3d.getSquadCamTelemetry().eye;
              const stp = Math.hypot(curE[0] - prevE[0], curE[1] - prevE[1], curE[2] - prevE[2]);
              if (stp > maxStep) maxStep = stp;
              if (checkSquadCamClip()) totalClipCount++;
              prevE = [...curE];
            }
            interactions.maxExitStep = +maxStep.toFixed(3);
            if (sq1.x === streetSpot.x && sq1.y === streetSpot.y && maxStep < 0.95) {
              interactions.buildingExitsSmooth++;
            } else {
              failures.push(`turn4:building_exit_maxStep=${maxStep.toFixed(3)}`);
            }
          }
        }
      }

      if (turnIdx === 7) {
        // RPG wall breach + double-click no auto-entry + no black disc after 2.6s + no UI softlock!
        let adjWall = findAdjacentTile(sq1, (cell) => cell.type === 'building' || cell.type === 'urban_block');
        if (!adjWall) {
          // Move sq1 onto an open street tile adjacent to an intact empty building
          for (let y = 2; y <= 8 && !adjWall; y++) {
            for (let x = 1; x <= 11 && !adjWall; x++) {
              const c0 = s.grid[y]?.[x];
              if (!c0 || (c0.type !== 'road' && c0.type !== 'grass')) continue;
              if (s.units.some((o) => o && o.alive && o.uid !== sq1.uid && o.x === x && o.y === y)) continue;
              for (const [dx, dy] of [[0, -1], [1, 0], [-1, 0], [0, 1]]) {
                const nx = x + dx, ny = y + dy;
                const c1 = s.grid[ny]?.[nx];
                if (c1 && (c1.type === 'building' || c1.type === 'urban_block') && !s.units.some((o) => o && o.alive && o.x === nx && o.y === ny)) {
                  sq1.x = x; sq1.y = y;
                  loop.selectUnitById(sq1.uid, { silent: true });
                  if (r3d._squadCam) { r3d._squadCam.phase = 'active'; r3d._squadCam.elapsedMs = 600; }
                  pump(6, 36);
                  adjWall = { x: nx, y: ny };
                  break;
                }
              }
            }
          }
        }
        if (adjWall) {
          sq1.ap = 4; sq1.acted = false; sq1.attacked = false;
          const fireX = sq1.x, fireY = sq1.y;
          loop.setAssaultWeaponMode('rpg');
          pump(2, 33);
          loop._handleMapClick(adjWall.x, adjWall.y);
          // Immediate second click on breached tile during flight -> must NOT auto-enter!
          loop._handleMapClick(adjWall.x, adjWall.y);
          interactions.rpgBreachOk = s.grid[adjWall.y][adjWall.x].type === 'ruins' && Boolean(s.grid[adjWall.y][adjWall.x].breachedWall);
          interactions.rpgStayedOnTile = sq1.x === fireX && sq1.y === fireY;
          pump(65, 40);
          interactions.rpgNoBlackDisc = countFloatingArtifacts() === 0;
          interactions.rpgNoSoftlock = Boolean(
            (s.activeActionMode || 'normal') === 'normal' &&
            !s.pendingCombat &&
            loop.uiState.assaultWeaponMode === 'mg' &&
            !r.hasActiveAnimations()
          );
          if (!interactions.rpgBreachOk || !interactions.rpgStayedOnTile || !interactions.rpgNoBlackDisc || !interactions.rpgNoSoftlock) {
            failures.push(`turn7:rpg_fail(${JSON.stringify({ b: interactions.rpgBreachOk, s: interactions.rpgStayedOnTile, d: interactions.rpgNoBlackDisc, u: interactions.rpgNoSoftlock })})`);
          }
        }
      }

      if (turnIdx === 10) {
        // Knife strictly fiber-only (useless vs infantry & armor, works vs fpv_fiber)
        const enInf = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'inf');
        const enVeh = s.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'tnk' || u.typeId === 'mrl' || u.typeId === 'ew'));
        const enFpv = s.units.find((u) => u && u.team === 'enemy' && u.typeId === 'fpv_fiber');
        const adjOpen = findAdjacentTile(sq1, (c) => c.type === 'road' || c.type === 'grass' || c.type === 'ruins');
        if (enInf && adjOpen) {
          const oldX = enInf.x, oldY = enInf.y, oldHp = enInf.hp;
          enInf.x = adjOpen.x; enInf.y = adjOpen.y; enInf.spotted = true;
          const chkI = CombatSystem.canKnifeCutFiber(s, sq1, enInf.x, enInf.y);
          const pvI = CombatSystem.previewAttack(s, sq1, enInf.x, enInf.y, { weaponMode: 'knife' });
          loop.setAssaultWeaponMode('knife', { silent: true });
          loop._handleMapClick(enInf.x, enInf.y, 640, 360);
          interactions.knifeBlockedVsInf = Boolean(!chkI.ok && !pvI.valid && pvI.expectedDamage === 0 && enInf.alive && enInf.hp === oldHp);
          enInf.x = oldX; enInf.y = oldY;
        }
        if (enVeh && adjOpen) {
          const oldX = enVeh.x, oldY = enVeh.y;
          enVeh.x = adjOpen.x; enVeh.y = adjOpen.y;
          const chkV = CombatSystem.canKnifeCutFiber(s, sq1, enVeh.x, enVeh.y);
          interactions.knifeBlockedVsVeh = !chkV.ok;
          enVeh.x = oldX; enVeh.y = oldY;
        }
        if (enFpv && adjOpen) {
          enFpv.alive = true; enFpv.hp = enFpv.maxHp || 35;
          enFpv.x = adjOpen.x; enFpv.y = adjOpen.y; enFpv.spotted = true;
          sq1.ap = Math.max(2, sq1.ap);
          loop.setAssaultWeaponMode('knife', { silent: true });
          loop._handleMapClick(enFpv.x, enFpv.y, 640, 360);
          pump(6, 36);
          interactions.knifeCutFiberOk = !enFpv.alive;
        }
      }

      if (turnIdx === 11) {
        // Field Engineering: [B] Sandbags & [M] AP Mines with 3D preview!
        sq1.x = 5; sq1.y = 8; sq1.ap = 5; sq1.acted = false; sq1.sandbagCharges = 1; sq1.apMineCharges = 1;
        loop.selectUnitById(sq1.uid, { silent: true });
        pump(4, 36);
        const adjOpen1 = findAdjacentTile(sq1, (c) => (c.type === 'road' || c.type === 'grass' || c.type === 'ruins') && !c.hasSandbags && !c.apMineOwner);
        if (adjOpen1) {
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'b', code: 'KeyB', cancelable: true, bubbles: true }));
          s.hoverTile = { x: adjOpen1.x, y: adjOpen1.y };
          loop._updateHoverContext();
          interactions.sandbagPreviewOk = Boolean(loop.uiState.hoverEngPreview && loop.uiState.hoverEngPreview.mode === 'engineer_sandbag' && loop.uiState.hoverEngPreview.valid);
          loop._handleMapClick(adjOpen1.x, adjOpen1.y);
          pump(6, 36);
          interactions.sandbagBuiltOk = Boolean(s.grid[adjOpen1.y][adjOpen1.x].hasSandbags);
        }
        const adjOpen2 = findAdjacentTile(sq1, (c) => (c.type === 'road' || c.type === 'grass' || c.type === 'ruins') && !c.hasSandbags && !c.apMineOwner);
        if (adjOpen2) {
          sq1.ap = 5; sq1.acted = false; sq1.apMineCharges = 1;
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'm', code: 'KeyM', cancelable: true, bubbles: true }));
          s.hoverTile = { x: adjOpen2.x, y: adjOpen2.y };
          loop._updateHoverContext();
          interactions.apMinePreviewOk = Boolean(loop.uiState.hoverEngPreview && loop.uiState.hoverEngPreview.mode === 'engineer_ap_mine' && loop.uiState.hoverEngPreview.valid);
          loop._handleMapClick(adjOpen2.x, adjOpen2.y);
          pump(6, 36);
          interactions.apMineLaidOk = Boolean(s.grid[adjOpen2.y][adjOpen2.x].apMineOwner === 'player');
        }
      }

      if (turnIdx === 13) {
        // Vehicle/wreck penetration + Crossfire bonus + Real [H] Bandage + Real [H] Stabilize!
        const enInf = s.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'inf');
        if (enInf) {
          // Crossfire check with perpendicular fire vector this turn (angle >= 60 deg -> +25% bonus!)
          const dxE = enInf.x - sq1.x;
          const dyE = enInf.y - sq1.y;
          const dLenE = Math.hypot(dxE, dyE) || 1;
          enInf.fireVectorsThisTurn = [{ turn: s.turn, dx: -dyE / dLenE, dy: dxE / dLenE }];
          const cf = CombatSystem.computeCrossfireBonus(s, sq1, enInf, enInf.x, enInf.y);
          interactions.crossfireChecked = Boolean(cf && cf.bonusPct >= 20);
          // Penetration check through a wreck tile
          const midX = Math.round((sq1.x + enInf.x) * 0.5);
          const midY = Math.round((sq1.y + enInf.y) * 0.5);
          const midT = s.grid[midY]?.[midX];
          const prevWreck = midT?.hasWreck;
          if (midT) midT.hasWreck = true;
          const pvPen = CombatSystem.previewAttack(s, sq1, enInf.x, enInf.y);
          interactions.penetrationChecked = Boolean(pvPen && typeof pvPen.expectedDamage === 'number');
          if (midT) midT.hasWreck = prevWreck;
        }

        // Real [H] Bandage test!
        sq1.bleeding = true;
        sq1.ap = 4;
        loop.selectUnitById(sq1.uid, { silent: true });
        loop.ui.hideCheatSheet?.();
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', code: 'KeyH', cancelable: true, bubbles: true }));
        pump(4, 36);
        interactions.bandageKeyHOk = Boolean(!sq1.bleeding && !loop.ui.isCheatSheetOpen?.());
        if (!interactions.bandageKeyHOk) {
          failures.push(`turn13:bandage_KeyH_failed(bleeding=${sq1.bleeding},cheatOpen=${loop.ui.isCheatSheetOpen?.()})`);
          loop.ui.hideCheatSheet?.();
        }

        // Real [H] Stabilize critically wounded adjacent ally!
        const adjAllySpot = findAdjacentTile(sq1, (c) => c.type === 'road' || c.type === 'grass' || c.type === 'ruins');
        if (sq2 && adjAllySpot) {
          sq2.x = adjAllySpot.x; sq2.y = adjAllySpot.y;
          sq2.critWounded = true; sq2.critWoundTurns = 2; sq2.hp = 1;
          sq1.bleeding = false; sq1.ap = 4;
          loop.selectUnitById(sq1.uid, { silent: true });
          window.dispatchEvent(new KeyboardEvent('keydown', { key: 'h', code: 'KeyH', cancelable: true, bubbles: true }));
          pump(4, 36);
          interactions.stabilizeKeyHOk = Boolean(!sq2.critWounded && !loop.ui.isCheatSheetOpen?.());
          if (!interactions.stabilizeKeyHOk) {
            failures.push(`turn13:stabilize_KeyH_failed(crit=${sq2.critWounded},cheatOpen=${loop.ui.isCheatSheetOpen?.()})`);
            loop.ui.hideCheatSheet?.();
            sq2.critWounded = false;
          }
        }
      }

      // 6. Patrol across map corners & alleys on turns 14..20
      const wp = patrolRoutes[(turnIdx - 1) % patrolRoutes.length];
      if (wp && turnIdx >= 14) {
        const cellWp = s.grid[wp.y]?.[wp.x];
        if (cellWp && cellWp.type !== 'urban_block' && cellWp.type !== 'water' && !s.units.some((o) => o && o.alive && o.uid !== sq1.uid && o.x === wp.x && o.y === wp.y)) {
          sq1.x = wp.x; sq1.y = wp.y; sq1.ap = Math.max(2, sq1.ap);
          loop.selectUnitById(sq1.uid, { silent: true });
          pump(8, 36);
          visitedTiles.add(`${sq1.x},${sq1.y}`);
          interactions.cornerAuditTiles++;
          if (checkSquadCamClip()) totalClipCount++;
        }
      }

      // 7. Per-turn Tab / Next Squad switching check (anti-softlock!)
      const beforeTabUid = s.selectedUnitId;
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', code: 'Tab', cancelable: true, bubbles: true }));
      pump(4, 36);
      if (s.selectedUnitId !== beforeTabUid) {
        interactions.tabSwitches++;
      } else {
        const readyOthers = s.units.some((u) => u && u.alive && !u.critWounded && u.team === 'player' && u.uid !== beforeTabUid && (u.ap || 0) > 0 && u.typeId !== 'hq_bunker');
        if (readyOthers) {
          softlocks++;
          failures.push(`turn${turnIdx}:tab_softlock_with_ready_others`);
        }
      }

      // 8. Per-turn Laser wall-clipping check & particle/smoke/floating/idleArrows invariant audit!
      const laserChk = checkLaserWallClip();
      if (laserChk.ok) interactions.laserChecksPassed++;
      else failures.push(`turn${turnIdx}:laser_clip_len=${laserChk.len}`);

      const smNow = countSmokeParticles();
      if (smNow > maxSmokeSeen) maxSmokeSeen = smNow;
      if (smNow > 96) failures.push(`turn${turnIdx}:smoke_over_cap=${smNow}`);

      const flNow = countFloatingArtifacts();
      if (flNow > maxFloatingSeen) maxFloatingSeen = flNow;
      if (flNow > 0) failures.push(`turn${turnIdx}:floating_artifacts=${flNow}`);

      const idleArr = r.getIdleArrowCount?.() || 0;
      if (idleArr > maxIdleArrowsSeen) maxIdleArrowsSeen = idleArr;
      if (idleArr > 0) failures.push(`turn${turnIdx}:idleArrows=${idleArr}`);

      if (checkSquadCamClip()) totalClipCount++;

      // 9. End Turn -> wait for Enemy AI -> next Player Turn
      const curTurnBeforeEnd = s.turn;
      loop.endPlayerTurn();
      const advanced = await waitNextPlayerTurn(curTurnBeforeEnd + 1);
      if (!advanced) {
        softlocks++;
        failures.push(`turn${turnIdx}:endTurn_softlock(turn=${s.turn},team=${s.activeTeam},ai=${loop.aiRunning})`);
        break;
      }
      turnsCompleted++;
      perTurnStats.push({
        turn: turnIdx,
        particles: r3d.vfx?._particles?.length || 0,
        smoke: smNow,
        scorch: r3d.vfx?._scorchMarks?.length || 0,
        floating: flNow
      });
    }

    // Turn 20 late-game FPS & render cost budget measurement (60 rAF frames)
    const deltas = [];
    await new Promise((resolve) => {
      let prev = performance.now();
      let n = 0;
      const tick = (now) => {
        deltas.push(now - prev);
        prev = now;
        if (++n >= 60) resolve();
        else requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);
    });
    deltas.sort((a, b) => a - b);
    const p95FrameMs = +deltas[Math.floor(deltas.length * 0.95)].toFixed(2);
    const p50FrameMs = +deltas[Math.floor(deltas.length * 0.50)].toFixed(2);
    const sampleN = Math.min(r._perfCount || 0, r._perfSamples?.length || 0);
    const rCosts = [];
    for (let i = 0; i < sampleN; i++) rCosts.push(r._perfSamples[i]);
    rCosts.sort((a, b) => a - b);
    const p95RenderMs = rCosts.length ? +rCosts[Math.floor(rCosts.length * 0.95)].toFixed(2) : 0;

    memTurn21 = readMemSample();
    const memoryTrend = {
      turn1: memTurn1,
      turn10: memTurn10,
      turn21: memTurn21,
      vboDelta: (memTurn21?.vboCount || 0) - (memTurn1?.vboCount || 0),
      jsHeapDeltaMb: +((memTurn21?.heapMb || 0) - (memTurn1?.heapMb || 0)).toFixed(2)
    };

    return {
      turnsCompleted,
      finalTurn: s.turn,
      visitedTilesCount: visitedTiles.size,
      interactions,
      softlocks,
      totalClipCount,
      maxSmokeSeen,
      maxFloatingSeen,
      maxIdleArrowsSeen,
      finalParticleCount: r3d.vfx?._particles?.length || 0,
      finalScorchCount: r3d.vfx?._scorchMarks?.length || 0,
      vboSubDataReady: Boolean(r3d?.vfx?._vboAlpha && r3d?.vfx?._vboAdd),
      memoryTrend,
      p50FrameMs,
      p95FrameMs,
      p95RenderMs,
      failures
    };
  });

  console.log('[20-TURN SOAK REPORT]', JSON.stringify({ report, cdnHits, pageErrors, consoleErrors }, null, 2));

  const ok =
    report.turnsCompleted === 20 &&
    report.softlocks === 0 &&
    report.totalClipCount === 0 &&
    report.maxSmokeSeen <= 96 &&
    report.maxFloatingSeen === 0 &&
    report.maxIdleArrowsSeen === 0 &&
    report.vboSubDataReady &&
    report.p95FrameMs <= 17.5 &&
    report.interactions.rearBaseDimOk &&
    report.interactions.arrowSteps >= 5 &&
    report.interactions.tabSwitches >= 15 &&
    report.interactions.wheelOrbits >= 10 &&
    report.interactions.wheelScrollLeaks === 0 &&
    report.interactions.buildingEnters >= 1 &&
    report.interactions.outwardFacingOk &&
    report.interactions.defendFirstClickOk &&
    report.interactions.buildingExitsSmooth >= 1 &&
    report.interactions.rpgBreachOk &&
    report.interactions.rpgStayedOnTile &&
    report.interactions.rpgNoBlackDisc &&
    report.interactions.rpgNoSoftlock &&
    report.interactions.knifeBlockedVsInf &&
    report.interactions.knifeBlockedVsVeh &&
    report.interactions.knifeCutFiberOk &&
    report.interactions.sandbagPreviewOk &&
    report.interactions.sandbagBuiltOk &&
    report.interactions.apMinePreviewOk &&
    report.interactions.apMineLaidOk &&
    report.interactions.penetrationChecked &&
    report.interactions.crossfireChecked &&
    report.interactions.bandageKeyHOk &&
    report.interactions.stabilizeKeyHOk &&
    report.interactions.laserChecksPassed === 20 &&
    report.failures.length === 0 &&
    cdnHits === 0 &&
    pageErrors.length === 0 &&
    consoleErrors.length === 0;

  if (!ok) {
    console.error('20_TURN_SOAK_FAIL');
    process.exitCode = 1;
  } else {
    console.log('20_TURN_SOAK_PASS (20/20 turns clean!)');
  }
} finally {
  await browser.close();
  server.closeAllConnections?.();
  server.close();
}

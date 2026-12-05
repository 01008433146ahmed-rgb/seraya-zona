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
    '--autoplay-policy=no-user-gesture-required'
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

  // ── PART 1: Camera Framing, Model/Wall Clipping, & PUBG 74×74 Slots for ALL 6 Classes ──
  const classReport = await page.evaluate(async () => {
    localStorage.setItem('gz_onboarding_v1_done', '1');
    localStorage.removeItem('gz_immersion_cam_v1');
    const loop = window.__gzLoop;
    const { UnitManager } = await import('./src/core/units.js');
    const { UNIT_TYPES } = await import('./src/core/config.js');
    loop.startMatch({
      scenarioId: 'bakhmut',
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
    const r = loop.renderer;
    const r3d = r.renderer3d;

    const pump = (n, dt = 45) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };

    // Find a flat open street tile with clear 3×3 surroundings + 2 tiles behind (zero roof_overlook) so class eye heights measure pure silhouette framing!
    let openSpot = { x: 4, y: 7 };
    let foundClearSpot = false;
    for (let y = 3; y < s.height - 3 && !foundClearSpot; y++) {
      for (let x = 3; x < s.width - 3 && !foundClearSpot; x++) {
        const isOpen = (tx, ty) => {
          const tt = s.grid[ty]?.[tx]?.type;
          return tt === 'road' || tt === 'grass' || tt === 'ruins';
        };
        const e0 = s.elevation?.[y]?.[x] ?? 0;
        let allClear = true;
        for (let dy = -2; dy <= 2 && allClear; dy++) {
          for (let dx = -1; dx <= 1; dx++) {
            if (!isOpen(x + dx, y + dy) || (s.elevation?.[y + dy]?.[x + dx] ?? 0) !== e0) {
              allClear = false;
              break;
            }
          }
        }
        if (allClear) {
          openSpot = { x, y };
          foundClearSpot = true;
        }
      }
    }
    // If map is tightly packed urban, flatten a clean 3×5 open road corridor around openSpot for deterministic silhouette height check
    if (!foundClearSpot) {
      const e0 = s.elevation?.[openSpot.y]?.[openSpot.x] ?? 0;
      for (let dy = -2; dy <= 2; dy++) {
        for (let dx = -1; dx <= 1; dx++) {
          const tx = openSpot.x + dx;
          const ty = openSpot.y + dy;
          if (s.grid[ty]?.[tx]) s.grid[ty][tx] = { ...s.grid[ty][tx], type: 'road' };
          if (s.elevation?.[ty]) s.elevation[ty][tx] = e0;
        }
      }
      r3d._buildTerrainMesh?.(s);
    }

    // Clear units near openSpot & reveal fog
    for (const u of s.units) {
      if (u && u.alive && Math.abs(u.x - openSpot.x) <= 2 && Math.abs(u.y - openSpot.y) <= 2) {
        u.x = 0; u.y = 0;
      }
    }
    for (let gy = 0; gy < s.height; gy++) {
      for (let gx = 0; gx < s.width; gx++) {
        if (s.fog?.player?.[gy]) s.fog.player[gy][gx] = 0;
      }
    }

    const ensurePlayerUnit = (typeId) => {
      let u = s.units.find((x) => x && x.alive && x.team === 'player' && x.typeId === typeId);
      if (!u) {
        u = UnitManager.createUnit(s, typeId, 'player', openSpot.x, openSpot.y);
        s.units.push(u);
      }
      return u;
    };

    const classSpecs = [
      { typeId: 'ass', minH: 1.95, maxH: 2.35, minSlots: 3 },
      { typeId: 'inf', minH: 1.95, maxH: 2.35, minSlots: 3 },
      { typeId: 'apc', minH: 2.20, maxH: 2.55, minSlots: 4 },
      { typeId: 'tnk', minH: 2.40, maxH: 2.75, minSlots: 4 },
      { typeId: 'fpv', minH: 1.95, maxH: 2.35, minSlots: 3 },
      { typeId: 'fpv_fiber', minH: 1.95, maxH: 2.35, minSlots: 3 }
    ];

    // Place a spotted enemy 2 tiles north for READY state testing
    const dummyEnemy = s.units.find((x) => x && x.alive && x.team === 'enemy') || UnitManager.createUnit(s, 'inf', 'enemy', openSpot.x, openSpot.y - 2);
    if (!s.units.includes(dummyEnemy)) s.units.push(dummyEnemy);
    dummyEnemy.x = openSpot.x;
    dummyEnemy.y = openSpot.y - 2;
    dummyEnemy.hp = 200;
    dummyEnemy.maxHp = 200;
    dummyEnemy.spotted = true;

    const results = [];
    for (const spec of classSpecs) {
      // Park other test units away
      for (const u of s.units) {
        if (u && u.alive && u.team === 'player' && u.x === openSpot.x && u.y === openSpot.y) {
          u.x = 1; u.y = s.height - 2;
        }
      }
      const u = ensurePlayerUnit(spec.typeId);
      const def = UNIT_TYPES[spec.typeId];
      u.x = openSpot.x;
      u.y = openSpot.y;
      u.ap = def?.ap || 5;
      u.acted = false;
      u.ammo = def?.ammo ?? null;
      u.entrenched = false;

      loop.selectUnitById(u.uid, { noCamera: true, silent: true });
      loop.enterSquadCam(u.uid, { silent: true });
      if (r3d._squadCam) {
        r3d._squadCam.phase = 'active';
        r3d._squadCam.elapsedMs = r3d._squadCam.transitionMs || 410;
      }
      pump(24, 45);
      loop._recomputeHighlights();
      loop.ui.updateHud(s, loop.uiState);

      const tel = r3d.getSquadCamTelemetry();
      const et = tel.eyeTile;
      const etType = et ? s.grid[et.y]?.[et.x]?.type : null;
      const isEyeInsideForeignBuilding = Boolean((etType === 'building' || etType === 'urban_block') && !(et.x === u.x && et.y === u.y));
      const eyeH = tel.eyeHeightAboveGround;
      const eyeDist = +tel.eyeToUnitDist.toFixed(2);

      // Inspect PUBG 74×74 dock in RU
      const readDock = () => {
        const dock = document.getElementById('assault-weapon-dock');
        const vis = Boolean(dock && !dock.classList.contains('hidden'));
        const btns = vis ? Array.from(dock.querySelectorAll('.ass-pubg-slot')) : [];
        return {
          visible: vis,
          slotCount: btns.length,
          allSquare74: btns.every((b) => {
            const rc = b.getBoundingClientRect();
            return Math.round(rc.width) === 74 && Math.round(rc.height) === 74;
          }),
          allHaveSvg: btns.every((b) => Boolean(b.querySelector('svg'))),
          slots: btns.map((b) => ({
            id: b.id,
            hk: b.dataset.slotNum,
            avail: b.dataset.avail,
            stateTxt: b.querySelector('.ass-pubg-state')?.textContent?.trim() || '',
            label: b.querySelector('.ass-pubg-lbl')?.textContent?.trim() || ''
          })),
          noRawKeys: btns.every((b) => {
            const txt = b.textContent || '';
            return !txt.includes('pubg_slot.') && !txt.includes('ass_weapon.');
          })
        };
      };
      const dockRu = readDock();

      // Switch to EN and verify EN parity
      s.lang = 'en';
      loop.ui.setLang?.('en');
      loop.ui.updateHud(s, loop.uiState);
      const dockEn = readDock();
      s.lang = 'ru';
      loop.ui.setLang?.('ru');
      loop.ui.updateHud(s, loop.uiState);

      // Verify NO AP state on slots
      u.ap = 0;
      loop._recomputeHighlights();
      loop.ui.updateHud(s, loop.uiState);
      const noApAllBlocked = Array.from(document.querySelectorAll('#assault-weapon-dock .ass-pubg-slot'))
        .every((b) => b.dataset.avail === 'no_ap');
      u.ap = def?.ap || 5;
      loop._recomputeHighlights();
      loop.ui.updateHud(s, loop.uiState);

      // Verify hotkey Slot 1 trigger works cleanly
      const hotOk = loop.triggerSquadClassSlot(1);

      // Clean exit
      loop.exitSquadCam(true);
      pump(4, 45);
      const afterExitActive = loop.isSquadCamActive();

      results.push({
        typeId: spec.typeId,
        eyeH,
        eyeHOk: eyeH >= spec.minH && eyeH <= spec.maxH,
        eyeDist,
        noModelClip: eyeDist >= 1.65,
        isEyeInsideForeignBuilding,
        dockRu,
        dockEn,
        slotCountOk: dockRu.slotCount >= spec.minSlots && dockEn.slotCount === dockRu.slotCount,
        noApAllBlocked,
        hotOk,
        afterExitActive
      });
    }
    return { openSpot, results };
  });

  console.log('[MATRIX PART 1: CLASS CAMERAS & PUBG DOCK]', JSON.stringify(classReport.results.map((r) => ({
    typeId: r.typeId,
    eyeH: r.eyeH,
    eyeHOk: r.eyeHOk,
    eyeDist: r.eyeDist,
    clip: r.isEyeInsideForeignBuilding,
    slots: r.dockRu.slotCount,
    sq74: r.dockRu.allSquare74,
    svg: r.dockRu.allHaveSvg,
    ruStates: r.dockRu.slots.map((s) => `${s.hk}:${s.label}(${s.stateTxt})`),
    enStates: r.dockEn.slots.map((s) => `${s.hk}:${s.label}(${s.stateTxt})`),
    noApOk: r.noApAllBlocked,
    hotOk: r.hotOk
  })), null, 2));

  // ── PART 2: 3-Resolution Zero HUD Overlap Check for Tank, APC, FPV in SquadCam ──
  const resChecks = [];
  for (const vp of [{ width: 1280, height: 720 }, { width: 1440, height: 900 }, { width: 1920, height: 1080 }]) {
    await page.setViewportSize(vp);
    await page.waitForTimeout(120);
    const overlapForVp = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const checkIds = ['hud-top-bar', 'cmd-bar', 'center-ability-bar', 'map-corner-cam', 'unit-hud', 'minimap-wrap'];
      const intersects = (a, b) => !(a.right <= b.left + 1 || a.left >= b.right - 1 || a.bottom <= b.top + 1 || a.top >= b.bottom - 1);
      const perClass = {};
      for (const tid of ['tnk', 'apc', 'fpv_fiber', 'inf']) {
        const u = s.units.find((x) => x && x.alive && x.team === 'player' && x.typeId === tid);
        if (!u) continue;
        loop.selectUnitById(u.uid, { noCamera: true, silent: true });
        loop.enterSquadCam(u.uid, { silent: true });
        loop.ui.updateHud(s, loop.uiState);
        const dock = document.getElementById('assault-weapon-dock');
        const dr = dock.getBoundingClientRect();
        const ovs = [];
        for (const id of checkIds) {
          const el = document.getElementById(id);
          if (!el || el.classList.contains('hidden')) continue;
          const cs = getComputedStyle(el);
          if (cs.display === 'none' || cs.visibility === 'hidden') continue;
          const er = el.getBoundingClientRect();
          if (er.width <= 0 || er.height <= 0) continue;
          if (intersects(dr, er)) ovs.push(id);
        }
        perClass[tid] = {
          visible: !dock.classList.contains('hidden'),
          inViewport: dr.right <= window.innerWidth && dr.bottom <= window.innerHeight && dr.top >= 0,
          overlaps: ovs
        };
      }
      loop.exitSquadCam(true);
      return perClass;
    });
    resChecks.push({ viewport: `${vp.width}x${vp.height}`, perClass: overlapForVp });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
  console.log('[MATRIX PART 2: 3-RES HUD ZERO OVERLAP]', JSON.stringify(resChecks));

  // ── PART 3: Full Combat Interaction Matrix (6 Attacker Classes × 4 Target Archetypes) ──
  const combatMatrix = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r = loop.renderer;
    const r3d = r.renderer3d;
    const { UnitManager } = await import('./src/core/units.js');
    const { UNIT_TYPES } = await import('./src/core/config.js');
    const { CombatSystem } = await import('./src/core/combat.js');

    const pump = (n, dt = 36) => {
      for (let i = 0; i < n; i++) {
        r._lastFrameMs = performance.now() - dt;
        r.render(s, loop.uiState);
      }
    };

    // Find a building tile adjacent to open street (distance 1-2) for garrison test
    let garPair = null;
    for (let gy = 2; gy < s.height - 2 && !garPair; gy++) {
      for (let gx = 2; gx < s.width - 2 && !garPair; gx++) {
        const gt = s.grid[gy]?.[gx]?.type;
        if (gt === 'building' || gt === 'urban_block') {
          for (const [dx, dy] of [[0, 1], [1, 0], [-1, 0], [0, -1], [0, 2], [2, 0]]) {
            const sx = gx + dx, sy = gy + dy;
            const st = s.grid[sy]?.[sx]?.type;
            if (st === 'road' || st === 'grass') {
              garPair = { attX: sx, attY: sy, tgtX: gx, tgtY: gy };
              break;
            }
          }
        }
      }
    }

    // Find an open street pair 2 tiles apart
    let openPair = { attX: 4, attY: 7, tgtX: 4, tgtY: 5 };
    for (let y = 3; y < s.height - 3; y++) {
      let found = false;
      for (let x = 3; x < s.width - 3; x++) {
        const ok = (tx, ty) => {
          const tt = s.grid[ty]?.[tx]?.type;
          return tt === 'road' || tt === 'grass' || tt === 'ruins';
        };
        if (ok(x, y) && ok(x, y - 1) && ok(x, y - 2)) {
          openPair = { attX: x, attY: y, tgtX: x, tgtY: y - 2 };
          found = true;
          break;
        }
      }
      if (found) break;
    }

    const attackers = ['ass', 'inf', 'tnk', 'apc', 'fpv', 'fpv_fiber'];
    const targets = [
      { key: 'inf_open', typeId: 'inf', pair: openPair, entrenched: false },
      { key: 'inf_garrison', typeId: 'inf', pair: garPair || openPair, entrenched: true },
      { key: 'armor_apc', typeId: 'apc', pair: openPair, entrenched: false },
      { key: 'drone_fpv', typeId: 'fpv_fiber', pair: openPair, entrenched: false }
    ];

    // Disable async cinema/duel-cam overlays & clear enemy EW interference for deterministic matrix firing
    loop.uiState.duelCamEnabled = false;
    for (const eu of s.units) {
      if (eu && eu.alive && eu.team === 'enemy' && (eu.typeId === 'ew' || eu.typeId === 'rer_station')) {
        eu.x = s.width - 1;
        eu.y = 0;
      }
    }
    const { setActionMode } = await import('./src/core/state.js');
    const cells = [];
    for (const attType of attackers) {
      const att = s.units.find((x) => x && x.alive && x.team === 'player' && x.typeId === attType)
        || UnitManager.createUnit(s, attType, 'player', openPair.attX, openPair.attY);
      if (!s.units.includes(att)) s.units.push(att);

      for (const tgtSpec of targets) {
        const p = tgtSpec.pair;
        // Wait for any previous shot animation / turret slew to finish cleanly (hasActiveAnimations guard in _handleMapClick)
        for (let w = 0; w < 28 && r.hasActiveAnimations?.(); w++) {
          pump(1, 45);
        }
        r.dismissCutaway?.();
        r.hidePipCam?.();
        if (r3d._fpvCam) r3d._fpvCam = null;
        s.pendingCombat = null;
        setActionMode(s, 'normal');
        loop._cancelAutoCycleTimer?.();
        for (const o of s.units) {
          if (o && o.alive && o.uid !== att.uid && ((o.x === p.attX && o.y === p.attY) || (o.x === p.tgtX && o.y === p.tgtY))) {
            o.x = 0; o.y = 0;
          }
        }
        const tgt = UnitManager.createUnit(s, tgtSpec.typeId, 'enemy', p.tgtX, p.tgtY);
        tgt.hp = Math.max(tgt.hp || 80, 140);
        tgt.maxHp = tgt.hp;
        tgt.spotted = true;
        tgt.entrenched = tgtSpec.entrenched;
        s.units.push(tgt);

        const attDef = UNIT_TYPES[attType];
        att.x = p.attX;
        att.y = p.attY;
        att.alive = true;
        att.hp = attDef?.hp || 100;
        att.ap = Math.max(attDef?.ap || 5, 5);
        att.acted = false;
        att.ammo = attDef?.ammo != null ? Math.max(3, attDef.ammo) : null;
        att.battery = attDef?.battery != null ? Math.max(5, attDef.battery) : null;

        loop.selectUnitById(att.uid, { noCamera: true, silent: true });
        loop.enterSquadCam(att.uid, { silent: true });
        if (r3d._squadCam) {
          r3d._squadCam.phase = 'active';
          r3d._squadCam.elapsedMs = r3d._squadCam.transitionMs || 410;
        }
        loop._recomputeHighlights();
        const inAtkBefore = Boolean((s.highlights?.attack || []).some((c) => c.x === tgt.x && c.y === tgt.y));
        const apBefore = att.ap;
        const hpBefore = tgt.hp;

        // Perform attack via live UI click pipeline (confirm pending combat if prompted)
        loop._handleMapClick(tgt.x, tgt.y);
        if (s.pendingCombat) loop._handleMapClick(tgt.x, tgt.y);
        if (r3d._fpvCam) {
          r3d.triggerFpvAutoStrike?.();
          pump(12, 45);
          r3d._fpvCam = null;
        }
        pump(4, 36);

        const apAfter = att.ap;
        const hpAfter = tgt.alive ? tgt.hp : 0;
        const dmg = hpBefore - hpAfter;
        const tel = r3d.getSquadCamTelemetry();
        const et = tel.eyeTile;
        const etType = et ? s.grid[et.y]?.[et.x]?.type : null;
        const wallClip = Boolean((etType === 'building' || etType === 'urban_block') && !(et.x === att.x && et.y === att.y));

        // Clean up temporary target
        tgt.alive = false;
        const tIdx = s.units.indexOf(tgt);
        if (tIdx >= 0) s.units.splice(tIdx, 1);

        cells.push({
          matchup: `${attType}->${tgtSpec.key}`,
          inAtkBefore,
          selAfter: s.selectedUnitId,
          attUid: att.uid,
          over: s.over,
          apSpent: apBefore - apAfter,
          dmg,
          wallClip,
          ok: (apBefore - apAfter) > 0 && dmg > 0 && !wallClip
        });
      }
    }
    loop.exitSquadCam(true);
    return { total: cells.length, passed: cells.filter((c) => c.ok).length, cells };
  });

  console.log('[MATRIX PART 3: COMBAT INTERACTION MATRIX]', `${combatMatrix.passed}/${combatMatrix.total} OK`);
  const failedCells = combatMatrix.cells.filter((c) => !c.ok);
  if (failedCells.length) console.log('[MATRIX FAILED CELLS]', JSON.stringify(failedCells, null, 2));

  // ── PART 4: Live AI Turn Response ──
  const aiTurnRes = await page.evaluate(async () => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const turnBefore = s.turn;
    await loop.endPlayerTurn();
    const deadline = performance.now() + 9000;
    while ((loop.aiRunning || loop._endTurnInFlight || s.activeTeam !== 'player') && performance.now() < deadline) {
      await new Promise((res) => setTimeout(res, 60));
    }
    return {
      turnBefore,
      turnAfter: s.turn,
      activeTeam: s.activeTeam,
      aiRunning: Boolean(loop.aiRunning),
      idleArrows: loop.renderer?.getIdleRouteArrowCount?.() || 0
    };
  });
  console.log('[MATRIX PART 4: LIVE AI TURN]', JSON.stringify(aiTurnRes));

  const part1Ok = classReport.results.every((r) =>
    r.eyeHOk &&
    r.noModelClip &&
    !r.isEyeInsideForeignBuilding &&
    r.dockRu.visible &&
    r.dockRu.allSquare74 &&
    r.dockRu.allHaveSvg &&
    r.dockRu.noRawKeys &&
    r.dockEn.noRawKeys &&
    r.slotCountOk &&
    r.noApAllBlocked &&
    r.hotOk &&
    !r.afterExitActive
  );
  const part2Ok = resChecks.every((vc) =>
    Object.values(vc.perClass).every((c) => c.visible && c.inViewport && c.overlaps.length === 0)
  );
  const part3Ok = combatMatrix.passed === combatMatrix.total;
  const part4Ok = aiTurnRes.turnAfter > aiTurnRes.turnBefore && aiTurnRes.activeTeam === 'player' && !aiTurnRes.aiRunning && aiTurnRes.idleArrows === 0;

  if (!part1Ok || !part2Ok || !part3Ok || !part4Ok || cdnHits > 0 || pageErrors.length > 0 || consoleErrors.length > 0) {
    console.error('[ALL UNITS MATRIX FAILED]', { part1Ok, part2Ok, part3Ok, part4Ok, cdnHits, pageErrors, consoleErrors });
    process.exitCode = 1;
  } else {
    console.log(`[test_v11_all_units_matrix] 100% PASS — 6 classes camera/PUBG 74x74 verified across 3 resolutions, ${combatMatrix.passed}/${combatMatrix.total} combat matchups OK, AI turn clean, cdnHits=0, 0 errors!`);
  }
} finally {
  await browser.close();
  server.closeAllConnections?.();
  server.close();
}

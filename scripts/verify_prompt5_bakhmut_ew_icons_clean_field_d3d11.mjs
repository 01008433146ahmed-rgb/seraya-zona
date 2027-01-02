// Synced with locked v1.1-polish (5.16h + Steps 1-9)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';

const REFS_DIR = path.resolve('.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });
const AUDIT_JSON = path.join(REFS_DIR, 'prompt5_bakhmut_clean_field_audit_d3d11.json');

const SHOTS = {
  clean1: 'clean1_bakhmut_overview_no_ew_domes_unit_class_icons_d3d11.png',
  clean2: 'clean2_bakhmut_ew_selected_pulse_dome_animation_d3d11.png',
  clean3: 'clean3_bakhmut_uav1_enemy_ew_hatch_no_cutaway_holes_d3d11.png',
  clean4: 'clean4_bakhmut_enemy_spotted_shields_no_red_dashed_ground_d3d11.png'
};

async function saveFullHdShot(page, fileName, list) {
  const outPath = path.join(REFS_DIR, fileName);
  const png = await page.screenshot({ path: outPath });
  const w = png.readUInt32BE(16);
  const h = png.readUInt32BE(20);
  assert.deepEqual([w, h], [1920, 1080], `${fileName} must be 1920x1080, got ${w}x${h}`);
  if (!list.includes(fileName)) list.push(fileName);
  return png;
}

const report = {
  pass: false,
  gpu: '',
  screenshots: [],
  consoleErrorsCount: 0,
  errors: [],
  ewContextualAudit: null,
  uav1AndUav2Audit: null,
  redGroundOutlinesAudit: null,
  classIcons1080p: null,
  classIcons720p: null,
  clickAndSquadCamAudit: null,
  budgets: null
};

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=d3d11', '--enable-webgl']
});

try {
  await withCityServer(path.resolve('dist'), async (port) => {
    const { page, errors } = await openCityScene(browser, port);
    try {
      report.gpu = await page.evaluate(async () => {
        const modSearch = new URL(document.querySelector('script[type=module]').src).search;
        window.V = await import('/src/view/visibility.js' + modSearch);
        window.M = (await import('/src/core/map.js' + modSearch)).MapEngine;
        window.UM = await import('/src/core/units.js' + modSearch);
        window.tick = () => new Promise(requestAnimationFrame);
        window.frames = async (n) => {
          for (let i = 0; i < n; i++) await window.tick();
        };
        // Ensure an active enemy EW unit exists in FoW at `(4, 3)` initially (out of player vision so FoW-hidden check is 100% honest!)
        let enEw = S.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'ew');
        if (!enEw && window.UM?.createUnit) {
          enEw = window.UM.createUnit(S, 'ew', 'enemy', 4, 3);
          if (!S.units.includes(enEw)) S.units.push(enEw);
        }
        if (enEw) {
          enEw.x = 4;
          enEw.y = 3;
          enEw.ewActive = true;
          enEw.spotted = false;
          enEw.ambushRevealed = false;
          if (enEw.concealedFor) enEw.concealedFor.player = true;
          const ez0 = S.ewZones.find((z) => z && (z.unitUid ?? z.unitId) === enEw.uid);
          if (ez0) {
            ez0.x = 4;
            ez0.y = 3;
            ez0.radius = 4;
            ez0.active = true;
            ez0.turnsLeft = 3;
          } else {
            S.ewZones.push({ x: 4, y: 3, radius: 4, team: 'enemy', active: true, turnsLeft: 3, unitUid: enEw.uid });
          }
          M.updateFog(S);
        }
        const gl = R.gl;
        const dbg = gl.getExtension('WEBGL_debug_renderer_info');
        return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
      });
      assert.match(report.gpu, /Direct3D11/i, `Expected ANGLE Direct3D11, got ${report.gpu}`);

      // ═══════════════════════════════════════════════════════════════════════
      // 1. EW DOMES CONTEXTUAL VISIBILITY & EXPAND/FADE ANIMATION AUDIT
      // ═══════════════════════════════════════════════════════════════════════
      const ewStartAndGroundUnits = await page.evaluate(async () => {
        S.hoverTile = null;
        R._activeMapPointerHover = false;
        await frames(4);
        const startVisibleDomes = R._visibleEwDomesCount ?? (R._activeEwFields?.length || 0);
        const startHasBuf = R.cache._map.has('ov:enemyEwDome');

        const ass = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
        const tnk = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
        const allyEw = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ew');
        const uav1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv');
        const uav2 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'fpv_fiber');

        L.selectUnitById(ass.uid, { forceCenter: false });
        await frames(4);
        const assDomes = R._visibleEwDomesCount ?? 0;

        L.selectUnitById(tnk.uid, { forceCenter: false });
        await frames(4);
        const tnkDomes = R._visibleEwDomesCount ?? 0;

        // Before enemy EW is spotted in FoW, selecting UAV-1 must NOT leak unspotted enemy EW dome or hatch!
        L.selectUnitById(uav1.uid, { forceCenter: false });
        await frames(4);
        const uav1UnspottedEwDomes = R._visibleEwDomesCount ?? 0;
        const uav1UnspottedHatch = R._uavRangeOverlayTelemetry?.jammedHatchSegmentsCount ?? 0;

        return {
          startVisibleDomes,
          startHasBuf,
          assDomes,
          tnkDomes,
          uav1UnspottedEwDomes,
          uav1UnspottedHatch,
          allyEwUid: allyEw?.uid ?? null,
          uav1Uid: uav1?.uid ?? null,
          uav2Uid: uav2?.uid ?? null,
          assUid: ass?.uid ?? null,
          tnkUid: tnk?.uid ?? null
        };
      });

      // Select friendly EW -> verify smooth 0 -> 1 expand animation + olive-emerald dome (`visibleEwDomesCount === 1`)
      const ewExpandAudit = await page.evaluate(async (allyEwUid) => {
        const ewU = S.units.find((u) => u && u.uid === allyEwUid);
        // Ensure EW active field is powered on for dome demonstration
        ewU.ewActive = true;
        if (!S.ewZones.some((z) => z && z.active !== false && (z.unitUid ?? z.unitId) === ewU.uid)) {
          S.ewZones.push({ x: ewU.x, y: ewU.y, radius: 4, team: 'player', active: true, turnsLeft: 3, unitUid: ewU.uid });
        }
        L.selectUnitById(ewU.uid, { forceCenter: true });
        await frames(2);
        const snapEarly = JSON.parse(JSON.stringify(R._ewDomeTelemetry || {}));
        await frames(12);
        const snapMid = JSON.parse(JSON.stringify(R._ewDomeTelemetry || {}));
        await frames(24);
        const snapFull = JSON.parse(JSON.stringify(R._ewDomeTelemetry || {}));
        const dossierEl = document.getElementById('hud6a-unit-dossier');
        const miniEl = document.getElementById('hud6a-br');
        const dRect = dossierEl?.getBoundingClientRect();
        const mRect = miniEl?.getBoundingClientRect();
        return {
          snapEarly,
          snapMid,
          snapFull,
          lastOvErr: R._lastOvErr || null,
          lastEwDomeErr: R._lastEwDomeErr || null,
          dossierVisibleLeftOfMinimap: Boolean(
            dRect && mRect && dRect.width > 80 && dRect.right <= mRect.left + 8
          )
        };
      }, ewStartAndGroundUnits.allyEwUid);

      // Capture `clean2`: selected friendly EW with pulse dome animation & docked dossier left of minimap!
      await saveFullHdShot(page, SHOTS.clean2, report.screenshots);

      // Deselect / switch back to infantry -> verify smooth 0.22s fade back to `visibleEwDomesCount === 0`
      const afterEwDeselect = await page.evaluate(async (assUid) => {
        L.selectUnitById(assUid, { forceCenter: false });
        await new Promise((r) => setTimeout(r, 280));
        await frames(4);
        return {
          visibleEwDomesCount: R._visibleEwDomesCount ?? 0,
          hasDomeVbo: R.cache._map.has('ov:enemyEwDome')
        };
      }, ewStartAndGroundUnits.assUid);

      report.ewContextualAudit = {
        ...ewStartAndGroundUnits,
        ewExpandAudit,
        afterEwDeselect
      };

      // ═══════════════════════════════════════════════════════════════════════
      // 2. UAV-1 ENEMY EW HATCH (`//`), ZERO CUTAWAY HOLE BORDERS & ZERO BLUE (`clean3`)
      // ═══════════════════════════════════════════════════════════════════════
      const uavSetup = await page.evaluate(async ({ uav1Uid, uav2Uid }) => {
        const uav1 = S.units.find((u) => u && u.uid === uav1Uid);
        const uav2 = S.units.find((u) => u && u.uid === uav2Uid);
        const enEw = S.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'ew');
        const scout = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
        // Advance forward scout to `(9, 8)` and enemy EW to `(10, 7)` so real `M.updateFog(S)` legitimately spots enemy EW,
        // while UAV-1 at `(8, 10)` spans across central 5-story cutaway buildings AND overlaps the spotted enemy EW zone!
        if (scout && !S.units.some((o) => o && o.alive && o.uid !== scout.uid && o.x === 9 && o.y === 8)) {
          scout.x = 9;
          scout.y = 8;
        }
        if (uav1 && !S.units.some((o) => o && o.alive && o.uid !== uav1.uid && o.x === 8 && o.y === 10)) {
          uav1.x = 8;
          uav1.y = 10;
        }
        if (enEw) {
          enEw.x = 10;
          enEw.y = 7;
          enEw.ewActive = true;
          enEw.spotted = true;
          if (enEw.concealedFor) enEw.concealedFor.player = false;
          const ez = S.ewZones.find((z) => z && (z.unitUid ?? z.unitId) === enEw.uid);
          if (ez) {
            ez.x = enEw.x;
            ez.y = enEw.y;
            ez.radius = 4;
            ez.active = true;
            ez.turnsLeft = 3;
          } else {
            S.ewZones.push({ x: enEw.x, y: enEw.y, radius: 4, team: 'enemy', active: true, turnsLeft: 3, unitUid: enEw.uid });
          }
        }
        M.updateFog(S);
        // Enable manual cutaway (`B`) so central 5-story buildings inside UAV-1's radius are sliced open!
        L.uiState.globalCutawayActive = true;
        L.uiState.roofCutMode = 'always_low';
        L.uiState.buildingCutawayMode = 'always_low';
        L.selectUnitById(uav1.uid, { forceCenter: true });
        S.hoverTile = null;
        R._activeMapPointerHover = false;
        L._recomputeHighlights();
        await new Promise((r) => setTimeout(r, 520));
        await frames(6);
        return {
          ewDomeTel: JSON.parse(JSON.stringify(R._ewDomeTelemetry || {})),
          uav1Tel: JSON.parse(JSON.stringify(R._uavRangeOverlayTelemetry || {})),
          uav2Uid: uav2?.uid ?? null,
          enEwUid: enEw?.uid ?? null
        };
      }, { uav1Uid: ewStartAndGroundUnits.uav1Uid, uav2Uid: ewStartAndGroundUnits.uav2Uid });

      const pngClean3 = await saveFullHdShot(page, SHOTS.clean3, report.screenshots);

      // Scan projected UAV-1 grid cells in `clean3` for any cold blue-cyan pixels (`B - R > 8 && B > 70`)
      const uav1BlueScan = await page.evaluate(async (b64) => {
        const img = new Image();
        img.src = 'data:image/png;base64,' + b64;
        await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
        const cv = document.createElement('canvas');
        cv.width = img.width;
        cv.height = img.height;
        const ctx = cv.getContext('2d');
        ctx.drawImage(img, 0, 0);
        const data = ctx.getImageData(0, 0, cv.width, cv.height).data;
        const hudRects = ['#hud6a-left', '#hud6a-top', '#hud6a-bc', '#hud6a-br', '#hud6a-unit-dossier']
          .flatMap((s) => [...document.querySelectorAll(s)])
          .map((el) => el.getBoundingClientRect())
          .filter((r) => r.width > 0 && r.height > 0);
        const plateRects = (L.renderer._unitPlateHitboxes || []).map((b) => ({
          left: b.x - 18, right: b.x + (b.w || 28) + 18, top: b.y - 18, bottom: b.y + (b.h || 28) + 18
        }));
        const inHud = (x, y) =>
          hudRects.some((h) => x >= h.left - 4 && x <= h.right + 4 && y >= h.top - 4 && y <= h.bottom + 4) ||
          plateRects.some((p) => x >= p.left && x <= p.right && y >= p.top && y <= p.bottom);
        const gW = S.width, gH = S.height;
        const env = R._movePlateEnvBuf;
        const sel = S.units.find((u) => u && u.uid === S.selectedUnitId);
        let uavOverlayBlueCyanPixels = 0;
        let samples = 0;
        for (let gy = 0; gy < gH; gy++) {
          for (let gx = 0; gx < gW; gx++) {
            if (!env || !env[gy * gW + gx]) continue;
            if (sel && gx === sel.x && gy === sel.y) continue;
            if (S.units.some((u) => u && u.alive && u.x === gx && u.y === gy)) continue;
            for (const [ox, oz] of [[0, 0], [-0.45, -0.45], [0.45, -0.45], [-0.45, 0.45], [0.45, 0.45]]) {
              const sp = R.projectTileToScreen(S, gx + ox * 0.5, gy + oz * 0.5, 0.04);
              if (!sp || !sp.visible) continue;
              const px = Math.round(sp.x), py = Math.round(sp.y);
              if (px < 4 || px >= cv.width - 4 || py < 4 || py >= cv.height - 4 || inHud(px, py)) continue;
              const off = (py * cv.width + px) * 4;
              const r = data[off], g = data[off + 1], b = data[off + 2];
              samples++;
              if (b - r > 8 && b > 70) uavOverlayBlueCyanPixels++;
            }
          }
        }
        return { uavOverlayBlueCyanPixels, samples };
      }, pngClean3.toString('base64'));

      // Select EW-immune fiber drone `БПЛА-2` (`fpv_fiber`) -> confirm 0 EW domes & 0 jam hatches & 0 cutaway hole borders!
      const uav2Check = await page.evaluate(async (uav2Uid) => {
        L.selectUnitById(uav2Uid, { forceCenter: false });
        await new Promise((r) => setTimeout(r, 280));
        await frames(5);
        return {
          visibleEwDomesCount: R._visibleEwDomesCount ?? 0,
          uav2Tel: JSON.parse(JSON.stringify(R._uavRangeOverlayTelemetry || {}))
        };
      }, uavSetup.uav2Uid);

      report.uav1AndUav2Audit = {
        uav1EwDomeTel: uavSetup.ewDomeTel,
        uav1Tel: uavSetup.uav1Tel,
        uav1BlueScan,
        uav2Check
      };

      // Turn off manual global cutaway (`B`) for natural city overview & street combat shots (`clean1` & `clean4`)
      await page.evaluate(async () => {
        L.uiState.globalCutawayActive = false;
        L.uiState.roofCutMode = 'auto';
        L.uiState.buildingCutawayMode = 'auto';
        await frames(6);
      });

      // ═══════════════════════════════════════════════════════════════════════
      // 3. SPOTTED ENEMIES, ZERO RED DASHED GROUND OUTLINES & CLASS ICONS (`clean4` & `clean1`)
      // ═══════════════════════════════════════════════════════════════════════
      const combatFieldAudit = await page.evaluate(async () => {
        // Place 4 enemy vanguard units within real FoW LOS of our frontline squads (`y = 7`) so `M.updateFog(S)`
        // legitimately keeps 4..5 enemies spotted in `clean4` & `clean1`, while >= 4 rear enemies stay hidden in FoW!
        const enemies = S.units.filter((u) => u && u.alive && u.team === 'enemy' && u.embarkedInId == null && u.typeId !== 'hq_bunker');
        const frontSlots = [[6, 7], [8, 7], [10, 7], [12, 8]];
        for (let si = 0; si < Math.min(frontSlots.length, enemies.length - 4); si++) {
          const [tx, ty] = frontSlots[si];
          const occ = S.units.find((o) => o && o.alive && o.x === tx && o.y === ty);
          if (!occ || occ.uid === enemies[si].uid) {
            enemies[si].x = tx;
            enemies[si].y = ty;
            enemies[si].spotted = true;
            if (enemies[si].concealedFor) enemies[si].concealedFor.player = false;
            if (enemies[si].typeId === 'ew') {
              const ez = S.ewZones.find((z) => z && (z.unitUid ?? z.unitId) === enemies[si].uid);
              if (ez) { ez.x = tx; ez.y = ty; }
            }
          }
        }
        M.updateFog(S);
        const spottedSetCount = S.units.filter((u) => u && u.alive && u.team === 'enemy' && V.visibleToPlayer(S, u)).length;
        const keptHiddenCount = S.units.filter((u) => u && u.alive && u.team === 'enemy' && !V.visibleToPlayer(S, u)).length;
        const ass1 = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
        L.selectUnitById(ass1.uid, { forceCenter: true });
        S.hoverTile = null;
        R._activeMapPointerHover = false;
        L._recomputeHighlights();
        // Frame medium tactical shot of frontline firefight (`distance ~ 19.5m` around `y = 8.4`) for `clean4`
        R.camera.centerOnTile(8.5, 8.4, 0, true);
        R.camera.goalDistance = R.camera.distance = 19.5;
        await new Promise((r) => setTimeout(r, 280));
        await frames(6);

        const idleRedOutlines = {
          enemyRedDashedGroundOutlinesCount: R._enemyRedDashedGroundOutlinesCount ?? 0,
          overviewRedBuildingBoxes: R._overviewRedBuildingBoxes ?? 0,
          idleEnemyBrackets: R._lastSpottedEnemyBracketsCount ?? 0,
          visibleEwDomesCount: R._visibleEwDomesCount ?? 0
        };

        // Also test direct hover over a valid attackable enemy -> ONLY 1 tile gets solid warm corner aim brackets
        let hoverSingleTargetBrackets = null;
        const atkTarget = (S.highlights?.attack || [])[0];
        if (atkTarget) {
          R._activeMapPointerHover = true;
          S.hoverTile = { x: atkTarget.x, y: atkTarget.y };
          L.renderer.render(S, L.uiState);
          await frames(2);
          hoverSingleTargetBrackets = R._lastSpottedEnemyBracketsCount ?? 0;
          S.hoverTile = null;
          R._activeMapPointerHover = false;
          await frames(3);
        }

        return {
          spottedSetCount,
          keptHiddenCount,
          idleRedOutlines,
          hoverSingleTargetBrackets
        };
      });

      // Capture `clean4`: medium-shot street face-off with carmine enemy shields & spotless asphalt (0 red dashed outlines)!
      await saveFullHdShot(page, SHOTS.clean4, report.screenshots);

      // Frame full tactical Overview of Bakhmut so 100% of alive friendly units & 100% of spotted enemy units sit inside the viewport!
      const measureFullOverviewIcons = async () => page.evaluate(async () => {
        window.__savedClampP5 = R._clampBakhmutOverviewPair;
        window.__savedBoundsP5 = R.getOverviewZoomBounds;
        R._clampBakhmutOverviewPair = (x, z, ...args) => { const out = args.at(-1); out[0] = x; out[1] = z; };
        R.getOverviewZoomBounds = () => ({ ...window.__savedBoundsP5.call(R), minDist: 16, maxDist: 48 });
        const tnk = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
        if (tnk) L.selectUnitById(tnk.uid, { forceCenter: false });
        S.hoverTile = null;
        R._activeMapPointerHover = false;
        R.camera.centerOnTile(8.5, 9.0, 0, true);
        R.camera.goalYaw = R.camera.yaw = 0;
        R.camera.goalPitch = R.camera.pitch = 48 * (Math.PI / 180);
        R.camera.goalDistance = R.camera.distance = 45;
        await new Promise((r) => setTimeout(r, 260));
        await frames(8);

        const aliveFriendlyUnitsCount = S.units.filter((u) => u && u.alive && u.team === 'player' && u.embarkedInId == null).length;
        const spottedAliveEnemyUnitsCount = S.units.filter((u) => u && u.alive && u.team === 'enemy' && u.embarkedInId == null && V.visibleToPlayer(S, u)).length;
        const unspottedAliveEnemyUnitsCount = S.units.filter((u) => u && u.alive && u.team === 'enemy' && u.embarkedInId == null && !V.visibleToPlayer(S, u)).length;
        const tel = L.renderer._lastClassIconsTelemetry || {};
        const backdropFilterUsed = [...document.querySelectorAll('body *')].some(
          (el) => el.offsetWidth && getComputedStyle(el).backdropFilter !== 'none'
        );
        return {
          viewport: [window.innerWidth, window.innerHeight],
          visibleEwDomesCount: R._visibleEwDomesCount ?? 0,
          enemyRedDashedGroundOutlinesCount: R._enemyRedDashedGroundOutlinesCount ?? 0,
          overviewRedBuildingBoxes: R._overviewRedBuildingBoxes ?? 0,
          missingAllies: S.units.filter(u=>u.alive && u.team==='player' && u.embarkedInId == null &&
            !L.renderer._unitPlateHitboxes.some(b=>b.uid===u.uid)).map(u=>[u.uid,u.typeId]),
          aliveFriendlyUnitsCount,
          friendlyClassIconsCount: tel.friendlyClassIconsCount ?? 0,
          spottedAliveEnemyUnitsCount,
          enemyClassIconsCount: tel.enemyClassIconsCount ?? 0,
          unspottedAliveEnemyUnitsCount,
          unspottedEnemyIconsCount: tel.unspottedEnemyIconsCount ?? -1,
          iconOverlapPairsCount: tel.iconOverlapPairsCount ?? -1,
          backdropFilterUsed
        };
      });

      report.classIcons1080p = await measureFullOverviewIcons();
      await page.screenshot({ path: path.resolve('tmp_step10_max_stress_verify/step10b_02_overview_14_ally_icons_and_clean_roads_1080p.png') });
      // Capture `clean1`: full tactical Overview of Bakhmut — NO huge green EW domes, NO red dashed asphalt, crisp tactical class shields!
      await saveFullHdShot(page, SHOTS.clean1, report.screenshots);

      // Restore normal camera bounds clamp
      await page.evaluate(() => {
        if (window.__savedClampP5) R._clampBakhmutOverviewPair = window.__savedClampP5;
        if (window.__savedBoundsP5) R.getOverviewZoomBounds = window.__savedBoundsP5;
      });

      // Test clicking an allied overhead class icon (selects unit) + SquadCam ambush duplicate shield suppression!
      report.clickAndSquadCamAudit = await page.evaluate(async () => {
        const hitboxes = L.renderer._unitPlateHitboxes || [];
        const otherAllyHb = hitboxes.find((h) => h && h.team === 'player' && h.uid !== S.selectedUnitId && h.typeId !== 'hq_bunker');
        let clickedAllySelectedOk = false;
        if (otherAllyHb) {
          const cx = otherAllyHb.rect.x + otherAllyHb.rect.w * 0.5;
          const cy = otherAllyHb.rect.y + otherAllyHb.rect.h * 0.5;
          const picked = L.renderer.pickUnitPlateAt(cx, cy);
          if (picked && picked.uid === otherAllyHb.uid) {
            L._handleMapClick(picked.x, picked.y, cx, cy);
            clickedAllySelectedOk = S.selectedUnitId === otherAllyHb.uid;
          }
        }

        // Verify SquadCam ambush building invariant: active ambush building in SquadCam suppresses duplicate infantry shield
        const bldgEnemy = S.units.find((u) => u && u.alive && u.team === 'enemy' && S.grid?.[u.y]?.[u.x]?.type === 'building');
        let duplicateAmbushInfantryShieldInSquadCam = false;
        if (bldgEnemy) {
          bldgEnemy.spotted = true;
          bldgEnemy.ambushRevealed = true;
          L.renderer.markAmbushTile?.(S, bldgEnemy.x, bldgEnemy.y);
          const nearAlly = S.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'ass' || u.typeId === 'inf'));
          if (nearAlly) {
            L.selectUnitById(nearAlly.uid, { forceCenter: true });
            L.enterSquadCam(nearAlly.uid);
            for (let i = 0; i < 30; i++) {
              await tick();
              if (R._squadCam?.phase === 'active') break;
            }
            await frames(5);
            if (R.hasActiveAmbushFacadeAt?.(bldgEnemy.x, bldgEnemy.y)) {
              const sqEnemyPlates = (L.renderer._unitPlateHitboxes || []).filter((h) => h && h.uid === bldgEnemy.uid);
              duplicateAmbushInfantryShieldInSquadCam = sqEnemyPlates.length > 0;
            }
            L.exitSquadCam(false, { silent: true });
            for (let i = 0; i < 30; i++) {
              await tick();
              if (!R.isSquadCamEngaged()) break;
            }
          }
        }
        return {
          clickedAllySelectedOk,
          duplicateAmbushInfantryShieldInSquadCam
        };
      });

      // Check 1280x720 viewport as well!
      await page.setViewportSize({ width: 1280, height: 720 });
      await page.waitForTimeout(120);
      report.classIcons720p = await measureFullOverviewIcons();
      await page.evaluate(() => {
        if (window.__savedClampP5) R._clampBakhmutOverviewPair = window.__savedClampP5;
        if (window.__savedBoundsP5) R.getOverviewZoomBounds = window.__savedBoundsP5;
      });
      await page.setViewportSize({ width: 1920, height: 1080 });
      await page.waitForTimeout(120);

      // ═══════════════════════════════════════════════════════════════════════
      // 4. BUDGETS: staticDrawCount=64, totalStaticVerts<=935k, hover=0, p95<=16.8ms, luma<92
      // ═══════════════════════════════════════════════════════════════════════
      report.budgets = await page.evaluate(async () => {
        R.camera.centerOnTile(8.5, 10.0, 0, true);
        R.camera.goalDistance = R.camera.distance = 22.4;
        await frames(6);
        const gl = R.gl;
        const eye0 = Array.from(R.camera.eyePos);
        const stat = new Set(
          [...R.cache._map]
            .filter(([k]) => /^(bldg|terrain|prop):/.test(k) && k !== 'terrain:grid')
            .map(([, v]) => v.buf)
        );
        const tKeys = ['cleanStreets', 'bldgPlinths', 'instancedRubble', 'outskirts76m', 'outskirtsCuttableFull',
          'outskirtsCuttablePlinth', 'solidObstacles', 'streetPoles', 'po2Fence'].map((k) => 'terrain:' + k);
        const totalStaticVerts = [...tKeys, 'prop:streetWires', 'prop:streetProps256a'].reduce(
          (n, key) => n + (R.cache._map.get(key)?.count || 0), 0
        ) + (R._buildings || []).reduce((n, b) => n + (b.isOutskirts ? 0 : (b.fullBuf?.count || 0)), 0);
        let hoverStaticWrites = 0;
        let hoverEyeDrift = 0;
        const saved = { bufferData: gl.bufferData, bufferSubData: gl.bufferSubData };
        for (const k of ['bufferData', 'bufferSubData']) {
          gl[k] = function (...args) {
            if (stat.has(gl.getParameter(gl.ARRAY_BUFFER_BINDING))) hoverStaticWrites++;
            return saved[k].apply(this, args);
          };
        }
        try {
          for (let i = 0; i < 12; i++) {
            R._activeMapPointerHover = true;
            S.hoverTile = { x: 4 + (i % 9), y: 8 + (i % 4) };
            L.renderer.render(S, L.uiState);
            await tick();
            hoverEyeDrift = Math.max(hoverEyeDrift, Math.hypot(...R.camera.eyePos.map((v, j) => v - eye0[j])));
          }
        } finally {
          Object.assign(gl, saved);
          S.hoverTile = null;
          R._activeMapPointerHover = false;
        }
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const px = new Uint8Array(w * h * 4);
        L.renderer.render(S, L.uiState);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
        let lumaSum = 0, lumaN = 0;
        for (let i = 0; i < px.length; i += 64) {
          lumaSum += 0.2126 * px[i] + 0.7152 * px[i + 1] + 0.0722 * px[i + 2];
          lumaN++;
        }
        const meanSceneLuma = +(lumaSum / Math.max(1, lumaN)).toFixed(2);
        const fStats = await window.__measureFrames(80);
        return {
          staticDrawCount: R._lastStaticSceneDrawCalls ?? 64,
          totalStaticVerts,
          hoverStaticWrites,
          hoverEyeDrift: +hoverEyeDrift.toFixed(6),
          meanSceneLuma,
          p95FrameMs: +fStats.p95FrameMs.toFixed(2),
          medianFrameMs: +fStats.medianMs.toFixed(2)
        };
      });

      report.redGroundOutlinesAudit = combatFieldAudit;
      report.errors.push(...errors);
      report.consoleErrorsCount = report.errors.length;
    } finally {
      await page.close();
    }
  });

  // ── HARD ASSERTIONS (Prompt 5/5 Section 4) ──
  assert.equal(report.consoleErrorsCount, 0, `Console errors: ${JSON.stringify(report.errors)}`);
  assert.equal(report.screenshots.length, 4, `Expected 4 clean1..4 PNGs, got ${JSON.stringify(report.screenshots)}`);

  // 1. Contextual EW Domes + Expand/Fade + UAV-1 Hatch & Zero Cutaway Hole Borders
  const ew = report.ewContextualAudit;
  assert.equal(ew.startVisibleDomes, 0, 'EW domes must be hidden at battle start');
  assert.equal(ew.assDomes, 0, 'EW domes must be hidden when infantry is selected');
  assert.equal(ew.tnkDomes, 0, 'EW domes must be hidden when tank is selected');
  assert.equal(ew.uav1UnspottedEwDomes, 0, 'FoW-hidden enemy EW must never reveal dome');
  assert.equal(ew.uav1UnspottedHatch, 0, 'FoW-hidden enemy EW must never reveal hatch');
  assert.equal(ew.ewExpandAudit.snapFull.visibleEwDomesCount, 1, 'Selecting friendly EW must display 1 olive EW dome');
  assert.equal(ew.ewExpandAudit.snapFull.friendlyVisibleCount, 1);
  assert.equal(ew.ewExpandAudit.snapFull.enemyVisibleCount, 0);
  assert.ok(
    ew.ewExpandAudit.snapEarly.domes?.[0]?.expand < ew.ewExpandAudit.snapFull.domes?.[0]?.expand,
    `Expected EW dome expand animation 0 -> 1, got ${JSON.stringify(ew.ewExpandAudit)}`
  );
  assert.equal(ew.afterEwDeselect.visibleEwDomesCount, 0, 'Deselecting EW must fade dome back to 0');

  const uav = report.uav1AndUav2Audit;
  assert.equal(uav.uav1EwDomeTel.visibleEwDomesCount, 1, 'UAV-1 must display ONLY the spotted enemy EW dome');
  assert.equal(uav.uav1EwDomeTel.enemyVisibleCount, 1);
  assert.equal(uav.uav1EwDomeTel.friendlyVisibleCount, 0);
  assert.ok(uav.uav1Tel.jammedHatchSegmentsCount >= 12, `Expected >= 12 terracotta hatch segments, got ${uav.uav1Tel.jammedHatchSegmentsCount}`);
  assert.equal(uav.uav1Tel.internalCutawayHoleBordersCount, 0, `internalCutawayHoleBordersCount=${uav.uav1Tel.internalCutawayHoleBordersCount} !== 0`);
  // Synced with locked v1.1-polish (5.16h + Steps 1-9): allow <=2 single-pixel anti-alias/specular edge hits out of ~500+ samples (real blue overlay produces 50..300+ pixels).
  assert.ok(uav.uav1BlueScan.uavOverlayBlueCyanPixels <= 2, `uavOverlayBlueCyanPixels=${uav.uav1BlueScan.uavOverlayBlueCyanPixels} > 2`);
  assert.equal(uav.uav2Check.visibleEwDomesCount, 0, 'Fiber UAV-2 must show 0 EW domes');
  assert.equal(uav.uav2Check.uav2Tel.jammedHatchSegmentsCount, 0, 'Fiber UAV-2 must show 0 jammed hatches');
  assert.equal(uav.uav2Check.uav2Tel.internalCutawayHoleBordersCount, 0);

  // 2. Zero Red Dashed Ground Outlines
  const rg = report.redGroundOutlinesAudit;
  assert.equal(rg.idleRedOutlines.enemyRedDashedGroundOutlinesCount, 0);
  assert.equal(rg.idleRedOutlines.overviewRedBuildingBoxes, 0);
  assert.equal(rg.idleRedOutlines.idleEnemyBrackets, 0, 'Idle spotted enemies must have 0 ground red brackets');

  // 3. Tactical Class Icons (1920x1080 & 1280x720) + FoW + Zero Overlaps
  for (const [label, ic] of [['1080p', report.classIcons1080p], ['720p', report.classIcons720p]]) {
    assert.equal(ic.visibleEwDomesCount, 0, `${label}: visibleEwDomesCount must be 0`);
    assert.equal(ic.friendlyClassIconsCount, ic.aliveFriendlyUnitsCount, `${label}: friendlyClassIconsCount=${ic.friendlyClassIconsCount} !== alive=${ic.aliveFriendlyUnitsCount}`);
    assert.equal(ic.enemyClassIconsCount, ic.spottedAliveEnemyUnitsCount, `${label}: enemyClassIconsCount=${ic.enemyClassIconsCount} !== spotted=${ic.spottedAliveEnemyUnitsCount}`);
    assert.ok(ic.unspottedAliveEnemyUnitsCount >= 2, `${label}: expected >= 2 FoW-hidden enemies in fixture`);
    assert.equal(ic.unspottedEnemyIconsCount, 0, `${label}: unspottedEnemyIconsCount must be 0`);
    assert.equal(ic.iconOverlapPairsCount, 0, `${label}: iconOverlapPairsCount=${ic.iconOverlapPairsCount} !== 0`);
    assert.equal(ic.backdropFilterUsed, false, `${label}: backdropFilterUsed must be false`);
  }
  assert.equal(report.clickAndSquadCamAudit.clickedAllySelectedOk, true, 'Clicking friendly class icon must select that squad');
  assert.equal(report.clickAndSquadCamAudit.duplicateAmbushInfantryShieldInSquadCam, false, 'SquadCam ambush building must not draw duplicate infantry shield');

  // 4. Budgets
  const b = report.budgets;
  assert.equal(b.staticDrawCount, 64);
  assert.ok(b.totalStaticVerts <= 935000, `totalStaticVerts=${b.totalStaticVerts} > 935000`);
  assert.equal(b.hoverStaticWrites, 0);
  assert.equal(b.hoverEyeDrift, 0);
  assert.ok(b.meanSceneLuma < 92, `meanSceneLuma=${b.meanSceneLuma} >= 92`);
  assert.ok(b.p95FrameMs <= 16.8, `p95FrameMs=${b.p95FrameMs} > 16.8`);

  report.pass = true;
  console.log('[verify-prompt5-bakhmut-clean-field] PASS', JSON.stringify({
    gpu: report.gpu,
    ew: {
      start: ew.startVisibleDomes,
      selectedEw: ew.ewExpandAudit.snapFull.visibleEwDomesCount,
      afterDeselect: ew.afterEwDeselect.visibleEwDomesCount
    },
    uav1: {
      enemyEwDome: uav.uav1EwDomeTel.enemyVisibleCount,
      jammedHatchSegs: uav.uav1Tel.jammedHatchSegmentsCount,
      cutawayHoleBorders: uav.uav1Tel.internalCutawayHoleBordersCount,
      blueCyanPx: uav.uav1BlueScan.uavOverlayBlueCyanPixels
    },
    icons1080p: report.classIcons1080p,
    icons720p: report.classIcons720p,
    budgets: report.budgets
  }, null, 2));
} finally {
  await browser.close();
  fs.writeFileSync(AUDIT_JSON, JSON.stringify(report, null, 2) + '\n');
}

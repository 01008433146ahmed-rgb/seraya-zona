// Synced with locked v1.1-polish (5.16h + Steps 1-9)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';

const REFS_DIR = path.resolve('.research/refs');
fs.mkdirSync(REFS_DIR, { recursive: true });
const AUDIT_JSON = path.join(REFS_DIR, 'prompt3_bakhmut_director_audit_d3d11.json');

const SHOT_NAMES = [
  'dir1_bakhmut_mortar_autocutaway_target_visible_d3d11.png',
  'dir2_bakhmut_direct_fire_behind_building_autocutaway_d3d11.png',
  'dir3_bakhmut_fpv_midflight_through_cutaway_corridor_d3d11.png',
  'dir4_bakhmut_fpv_impact_hold_readable_toast_d3d11.png'
];

async function installHelpers(page) {
  return page.evaluate(async () => {
    const modSearch = new URL(document.querySelector('script[type=module]').src).search;
    window.V = await import('/src/view/visibility.js' + modSearch);
    window.C = await import('/src/core/combat.js' + modSearch);
    window.Cfg = await import('/src/core/config.js' + modSearch);
    window.tick = () => new Promise(requestAnimationFrame);
    window.frames = async (n) => {
      for (let i = 0; i < n; i++) await window.tick();
    };
    window.drawNow = () => L.renderer.render(S, L.uiState);
    window.projectWorld = (wx, wy, wz) => {
      const vp = R.camera.vpMat;
      const w = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
      if (w <= 0.05) return null;
      const nx = (vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12]) / w;
      const ny = (vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13]) / w;
      return {
        x: (nx * 0.5 + 0.5) * R.viewW,
        y: (0.5 - ny * 0.5) * R.viewH,
        inFrame: nx >= -0.96 && nx <= 0.96 && ny >= -0.96 && ny <= 0.96
      };
    };
    window.countUnspottedRenderedEnemies3D = () => {
      let leaks = 0;
      const meta = R._lastRenderedUnitMeta;
      if (!meta) return 0;
      for (const u of S.units || []) {
        if (!u || !u.alive || u.team !== 'enemy') continue;
        const vis = V.visibleToPlayer(S, u);
        if (!vis && meta.has(u.uid)) leaks++;
      }
      return leaks;
    };
    window.readWebglFrame = () => {
      drawNow();
      const gl = R.gl;
      const w = R.canvas.width;
      const h = R.canvas.height;
      const buf = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, buf);
      return { buf, w, h };
    };
    window.samplePixelLuma = (frameObj, sx, sy) => {
      const ix = Math.round((sx / R.viewW) * frameObj.w);
      const iy = Math.round(((R.viewH - sy) / R.viewH) * frameObj.h);
      if (ix < 2 || iy < 2 || ix >= frameObj.w - 2 || iy >= frameObj.h - 2) return null;
      const p = (iy * frameObj.w + ix) * 4;
      const r = frameObj.buf[p], g = frameObj.buf[p + 1], b = frameObj.buf[p + 2];
      return {
        r, g, b,
        luma: +(0.299 * r + 0.587 * g + 0.114 * b).toFixed(2)
      };
    };
    window.clearAllAutoCuts = () => {
      L.toggleGlobalBuildingCutaway?.(false);
      R._autoCutComponentHolds?.clear?.();
      R._combatCutCorridors?.clear?.();
      R._combatCutSources?.clear?.();
      for (const b of R._buildings || []) {
        if (!b) continue;
        b.wantCut = false;
        b.currentCut = 0;
        b.currentHeight = b.fullHeight;
      }
      R._allBuildingsUncutReady = false;
      drawNow();
    };
    if (!R.__prompt3RenderHooked) {
      R.__prompt3RenderHooked = true;
      const origRender = R.render;
      R.render = function (st, ui, dtMs, ...rest) {
        const out = origRender.call(this, st, ui, dtMs, ...rest);
        window.__onFrameMonitor?.(dtMs);
        return out;
      };
    }
    const gl = R.gl;
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
  });
}

async function saveFullHdShot(page, fileName, list) {
  const outPath = path.join(REFS_DIR, fileName);
  const png = await page.screenshot({ path: outPath });
  const w = png.readUInt32BE(16);
  const h = png.readUInt32BE(20);
  assert.deepEqual([w, h], [1920, 1080], `${fileName} must be 1920x1080, got ${w}x${h}`);
  list.push(fileName);
}

const report = {
  pass: false,
  gpu: '',
  screenshots: [],
  consoleErrorsCount: 0,
  errors: [],
  mortarCutaway: null,
  directFireBehindBuilding: null,
  manualFpvFlight: null,
  autoBattleFpvFlight: null,
  turnCameraContinuity: null,
  perfAndInvariants: null
};

const browser = await chromium.launch({
  headless: true,
  args: ['--use-angle=d3d11', '--enable-webgl']
});

try {
  await withCityServer(path.resolve('dist'), async (port) => {
    const { page, errors } = await openCityScene(browser, port);
    try {
      report.gpu = await installHelpers(page);
      assert.match(report.gpu, /Direct3D11/i, `Expected ANGLE Direct3D11, got ${report.gpu}`);

      // ═══════════════════════════════════════════════════════════════════════
      // 1. MORTAR SHOT OVER CENTRAL 5-STORY BLOCK INTO GARRISONED ROOM + FLOOR LUMA + FoW GUARD
      // ═══════════════════════════════════════════════════════════════════════
      const morSetup = await page.evaluate(() => {
        clearAllAutoCuts();
        L._demo3dCtrl?.stop?.();
        S.activeTeam = 'player';
        S.activeActionMode = 'normal';
        L.uiState.animSpeed = 1;

        const mor = S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
        const enemies = S.units.filter((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass' || u.typeId === 'for'));
        const targetEnemy = enemies[0];
        const hiddenRoomEnemy = enemies[1];
        if (!mor || !targetEnemy || !hiddenRoomEnemy) {
          throw new Error('Missing mortar or enemy infantry units on Bakhmut');
        }

        // Central 5-story block `front_center_low_3x2` spans gx = 8..10, gy = 8..9 (fullHeight = 5.65 m).
        // Put targetEnemy inside (9, 8) (spotted!) and hiddenRoomEnemy inside (8, 8) (UNSPOTTED in FoW!).
        const clearCell = (x, y, keepUid) => {
          for (const u of S.units) {
            if (u && u.alive && u.uid !== keepUid && u.x === x && u.y === y) {
              u.x = 1;
              u.y = u.team === 'player' ? 13 : 0;
            }
          }
        };
        clearCell(9, 12, mor.uid);
        clearCell(9, 8, targetEnemy.uid);
        clearCell(8, 8, hiddenRoomEnemy.uid);

        Object.assign(mor, { x: 9, y: 12, ap: 4, combatApSpent: 0, acted: false, attacked: false, ammo: 6 });
        Object.assign(targetEnemy, { x: 9, y: 8, hp: 100, maxHp: 100, spotted: true, concealedFor: { player: false } });
        Object.assign(hiddenRoomEnemy, { x: 8, y: 8, hp: 100, maxHp: 100, spotted: false, concealedFor: { player: true } });
        if (S.fog?.player) {
          S.fog.player[8][9] = 0;
          S.fog.player[8][8] = 2;
        }
        R._invalidateUnitWorldMatsEntry?.(mor.uid);
        R._invalidateUnitWorldMatsEntry?.(targetEnemy.uid);
        R._invalidateUnitWorldMatsEntry?.(hiddenRoomEnemy.uid);

        L.selectUnitById(mor.uid, { forceCenter: true });
        R.setOverviewOpticalAnchor(9 * 2 + 1, 0.45, 9.5 * 2 + 1, {
          immediate: true,
          dist: 22.4,
          pitch: 0.72,
          yaw: 0,
          followUnitId: -1
        });
        L._recomputeHighlights();
        drawNow();

        // Fire mortar over/into the central 5-story building (9, 8)!
        S.pendingCombat = {
          attackerId: mor.uid,
          defenderId: targetEnemy.uid,
          tx: 9,
          ty: 8,
          preview: C.CombatSystem.previewAttack(S, mor, 9, 8)
        };
        L.confirmCombat();
        return {
          morUid: mor.uid,
          targetUid: targetEnemy.uid,
          hiddenUid: hiddenRoomEnemy.uid,
          initialCutCount: R.getAutoCutawayActiveBuildingsCount(),
          totalBuildingComponents: R._buildingComponents.filter(Boolean).length
        };
      });

      // Advance ~55% of mortar arc so shell + target inside sliced central 5F room are crisp for dir1 screenshot
      const morMidSample = await page.evaluate(async () => {
        let maxCut = R.getAutoCutawayActiveBuildingsCount();
        let minCutDuringFlight = maxCut;
        let occludedFrames = 0;
        let unspottedLeaks = 0;
        let flightFrames = 0;
        for (let f = 0; f < 40; f++) {
          await tick();
          const c = R.getAutoCutawayActiveBuildingsCount();
          maxCut = Math.max(maxCut, c);
          minCutDuringFlight = Math.min(minCutDuringFlight, c);
          if (R.isTargetOccludedByUncutBuildingRoof(S, 9, 8)) occludedFrames++;
          unspottedLeaks += countUnspottedRenderedEnemies3D();
          flightFrames++;
          const morFx = R._fx3d.find((fx) => fx && fx.isMortarShell);
          if (!morFx || morFx.elapsed / Math.max(1, morFx.duration) >= 0.68) break;
        }
        return { maxCut, minCutDuringFlight, occludedFrames, unspottedLeaks, flightFrames };
      });

      await saveFullHdShot(page, SHOT_NAMES[0], report.screenshots);

      // Wait for mortar contact, sample darkened 1st-floor concrete luma & verify >= 1.35 s post-impact hold!
      const morPost = await page.evaluate(async () => {
        let occludedAtImpact = false;
        let unspottedLeaks = 0;
        const tWaitStart = performance.now();
        while (R._fx3d.some((fx) => fx && fx.isMortarShell) && performance.now() - tWaitStart < 3000) {
          if (R.isTargetOccludedByUncutBuildingRoof(S, 9, 8)) occludedAtImpact = true;
          unspottedLeaks += countUnspottedRenderedEnemies3D();
          await tick();
        }
        const impactTs = performance.now();
        if (R.isTargetOccludedByUncutBuildingRoof(S, 9, 8)) occludedAtImpact = true;

        // Sample clean 1st-floor interior concrete pixels in sliced empty neighbor room (8, 8) & (10, 8) of `front_center_low_3x2`
        // (same sliced central 5-story component, free of soldiers/explosion smoke, at ROOM_FLOOR_Y = 0.32 m!)
        await frames(4);
        const fr = readWebglFrame();
        const floorLumas = [];
        const floorRgbs = [];
        for (const [gx, gy] of [[8, 8], [10, 8], [8, 9], [10, 9]]) {
          if (R.getBuildingCutawayFactor(gx, gy) < 0.95) continue;
          const cx = (gx + 0.5) * 2.0;
          const cz = (gy + 0.5) * 2.0;
          for (const [ox, oz] of [[-0.28, -0.18], [0.0, 0.0], [0.28, -0.18], [-0.22, 0.20], [0.22, 0.20]]) {
            const sp = projectWorld(cx + ox, 0.32, cz + oz);
            if (!sp || !sp.inFrame) continue;
            const px = samplePixelLuma(fr, sp.x, sp.y);
            if (px) {
              floorLumas.push(px.luma);
              if (floorRgbs.length < 6) floorRgbs.push([px.r, px.g, px.b]);
            }
          }
        }
        const floorMeanLuma = floorLumas.length > 0
          ? +(floorLumas.reduce((a, b) => a + b, 0) / floorLumas.length).toFixed(2)
          : -1;

        // Verify sliced corridor stays open >= 1.35 s after mortar impact without flickering closed!
        let heldUntilMs = 0;
        let maxActiveDuringHold = R.getAutoCutawayActiveBuildingsCount();
        while (performance.now() - impactTs < 1460) {
          await tick();
          unspottedLeaks += countUnspottedRenderedEnemies3D();
          const cutFactor = R.getBuildingCutawayFactor(9, 8);
          const curCount = R.getAutoCutawayActiveBuildingsCount();
          maxActiveDuringHold = Math.max(maxActiveDuringHold, curCount);
          if (cutFactor >= 0.98 && !R.isTargetOccludedByUncutBuildingRoof(S, 9, 8)) {
            heldUntilMs = Math.round(performance.now() - impactTs);
          } else {
            break;
          }
        }
        return {
          occludedAtImpact,
          unspottedLeaks,
          floorSamplesCount: floorLumas.length,
          floorMeanLuma,
          floorSampleRgbs: floorRgbs,
          cutawayHoldAfterImpactMs: heldUntilMs,
          maxActiveDuringHold
        };
      });

      report.mortarCutaway = {
        ...morSetup,
        ...morMidSample,
        ...morPost,
        autoCutawayActiveBuildingsCount: Math.max(morSetup.initialCutCount, morMidSample.maxCut, morPost.maxActiveDuringHold),
        targetOccludedByBuildingRoof: morMidSample.occludedFrames > 0 || morPost.occludedAtImpact
      };

      // ═══════════════════════════════════════════════════════════════════════
      // 2. DIRECT FIRE (APC/TANK) AT TARGET STANDING ON STREET RIGHT BEHIND 5F BUILDING
      // ═══════════════════════════════════════════════════════════════════════
      // Observe natural expiry before reusing the same foreground block.
      await page.waitForFunction(() => !R._combatCut && R.getBuildingCutawayFactor(9, 8) < .02, null, { timeout: 3000 });
      const directSetup = await page.evaluate(async () => {
        clearAllAutoCuts();
        const shooter = S.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv'))
          || S.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
        const targetBehind = S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass' || u.typeId === 'for'));
        for (const u of S.units) {
          if (!u || !u.alive) continue;
          if ((u.x === 6 && u.y === 7) || (u.x === 9 && u.y === 7)) {
            if (u.uid !== shooter.uid && u.uid !== targetBehind.uid) {
              u.x = 1;
              u.y = u.team === 'player' ? 13 : 0;
            }
          }
        }
        // Target stands on open street tile (9, 7) DIRECTLY BEHIND 5-story `front_center_low_3x2` (gx = 8..10, gy = 8..9)!
        // Shooter fires East along open cross-street y = 7 from (6, 7) -> (9, 7) (clear street LOS, while South Overview camera is blocked by 5F roof!).
        Object.assign(shooter, { x: 6, y: 7, ap: 4, combatApSpent: 0, acted: false, attacked: false, ammo: 8 });
        Object.assign(targetBehind, { x: 9, y: 7, hp: 100, maxHp: 100, spotted: true, concealedFor: { player: false } });
        if (S.fog?.player) {
          S.fog.player[7][9] = 0;
          S.fog.player[7][6] = 0;
        }
        R._invalidateUnitWorldMatsEntry?.(shooter.uid);
        R._invalidateUnitWorldMatsEntry?.(targetBehind.uid);
        R.setOverviewOpticalAnchor(8.2 * 2 + 1, 0.45, 8.2 * 2 + 1, {
          immediate: true,
          dist: 22.4,
          pitch: 0.72,
          yaw: 0,
          followUnitId: -1
        });
        drawNow();
        const occludedBeforeCut = R.isTargetOccludedByUncutBuildingRoof(S, 9, 7);

        L.selectUnitById(shooter.uid, { noCamera: true, silent: true });
        L.renderer.floatingTexts = [];
        S.pendingCombat = {
          attackerId: shooter.uid,
          defenderId: targetBehind.uid,
          tx: 9,
          ty: 7,
          preview: C.CombatSystem.previewAttack(S, shooter, 9, 7)
        };
        L.confirmCombat();
        await frames(11);
        return {
          shooterType: shooter.typeId,
          occludedBeforeCut,
          autoCutawayActiveBuildingsCount: R.getAutoCutawayActiveBuildingsCount(),
          targetOccludedByBuildingRoof: R.isTargetOccludedByUncutBuildingRoof(S, 9, 7),
          frontCenterBlockSliced: R.getBuildingCutawayFactor(9, 8) >= 0.98,
          unspottedLeaks: countUnspottedRenderedEnemies3D()
        };
      });

      await saveFullHdShot(page, SHOT_NAMES[1], report.screenshots);
      report.directFireBehindBuilding = directSetup;

      // ═══════════════════════════════════════════════════════════════════════
      // 3A. MANUAL FPV / БПЛА-2 (1x) 1.40..1.65s FLIGHT THROUGH CUTAWAY CORRIDOR + CONTACT SYNC
      // ═══════════════════════════════════════════════════════════════════════
      await page.evaluate(() => {
        clearAllAutoCuts();
        L._demo3dCtrl?.stop?.();
        L.uiState.animSpeed = 1;
        L._autoBattleActive = false;
        if (L._autoBattle) L._autoBattle.active = false;

        let fpv = S.units.find((u) => u && u.team === 'player' && u.typeId === 'fpv_fiber')
          || S.units.find((u) => u && u.team === 'player' && u.typeId === 'fpv');
        if (!fpv) throw new Error('Missing player FPV drone on Bakhmut');
        const target = S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass' || u.typeId === 'apc' || u.typeId === 'tnk'));

        for (const u of S.units) {
          if (!u || !u.alive) continue;
          if ((u.x === 9 && u.y === 12) || (u.x === 9 && u.y === 7)) {
            if (u.uid !== fpv.uid && u.uid !== target.uid) {
              u.x = 1;
              u.y = u.team === 'player' ? 13 : 0;
            }
          }
        }

        // Launch FPV from (9, 12) across 5-story `front_center_low_3x2` (8..10, 8..9) onto target at (9, 7) (dist = 5 <= range 6)!
        Object.assign(fpv, {
          alive: true,
          hp: 25,
          maxHp: 25,
          x: 9,
          y: 12,
          ap: 4,
          combatApSpent: 0,
          acted: false,
          attacked: false,
          ammo: 1,
          battery: 6,
          _expendedBySelfFpv: false
        });
        Object.assign(target, {
          alive: true,
          hp: 100,
          maxHp: 100,
          x: 9,
          y: 7,
          spotted: true,
          concealedFor: { player: false }
        });
        if (S.fog?.player) {
          S.fog.player[12][9] = 0;
          S.fog.player[7][9] = 0;
        }
        R._invalidateUnitWorldMatsEntry?.(fpv.uid);
        R._invalidateUnitWorldMatsEntry?.(target.uid);
        R.setOverviewOpticalAnchor(9 * 2 + 1, 0.45, 9.2 * 2 + 1, {
          immediate: true,
          dist: 23.0,
          pitch: 0.72,
          yaw: 0,
          followUnitId: -1
        });
        L.selectUnitById(fpv.uid, { noCamera: true, silent: true });
        L.renderer.floatingTexts = [];
        L._recomputeHighlights();
        drawNow();

        window.__fpvTracker = {
          startedPerfMs: 0,
          endedPerfMs: 0,
          simElapsedMs: 0,
          flightFrames: 0,
          visibleInViewportFrames: 0,
          occludedTargetFrames: 0,
          maxCutCount: 0,
          midShotReady: false,
          contactDone: false,
          toastFirstFrame: -1,
          impactFrame: -1,
          unspottedLeaks: 0
        };
        window.__onFrameMonitor = (dtMs) => {
          const tr = window.__fpvTracker;
          if (!tr) return;
          const fl = R._activeFpvFlights?.[0];
          const fts = L.renderer?.floatingTexts || [];
          if (tr.toastFirstFrame < 0 && fts.some((ft) => ft && Math.round(ft.gx ?? ft.x) === 9 && Math.round(ft.gy ?? ft.y) === 7 && ft.kind === 'damage_hp')) {
            tr.toastFirstFrame = R._frameCounter;
          }
          tr.unspottedLeaks += countUnspottedRenderedEnemies3D();
          if (fl) {
            if (!tr.startedPerfMs) tr.startedPerfMs = performance.now();
            tr.simElapsedMs += Math.min(50, Math.max(0, Number(dtMs) || 16.67));
            tr.flightFrames++;
            const sp = projectWorld(fl.wx, fl.wy, fl.wz);
            if (sp && sp.inFrame) tr.visibleInViewportFrames++;
            if (R.isTargetOccludedByUncutBuildingRoof(S, 9, 7)) tr.occludedTargetFrames++;
            tr.maxCutCount = Math.max(tr.maxCutCount, R.getAutoCutawayActiveBuildingsCount());
          } else if (tr.startedPerfMs > 0 && !tr.contactDone && R._lastFpvStrikeTelemetry?.impactTriggered) {
            tr.contactDone = true;
            tr.endedPerfMs = performance.now();
            tr.impactFrame = R._lastFpvStrikeTelemetry.impactFrame;
          }
        };

        S.pendingCombat = {
          attackerId: fpv.uid,
          defenderId: target.uid,
          tx: 9,
          ty: 7,
          preview: C.CombatSystem.previewAttack(S, fpv, 9, 7)
        };
        L.confirmCombat();
      });

      // Step until mid-flight (`progress >= 0.48`, ~730 ms left before impact!) and capture dir3!
      await page.evaluate(async () => {
        const deadline = performance.now() + 3500;
        while (performance.now() < deadline) {
          await tick();
          const fl = R._activeFpvFlights?.[0];
          if (fl && fl.progress >= 0.48) {
            window.__fpvTracker.midShotReady = true;
            break;
          }
        }
      });

      const tBeforeMidPng = Date.now();
      await saveFullHdShot(page, SHOT_NAMES[2], report.screenshots);
      const midPngPauseMs = Date.now() - tBeforeMidPng;

      // Continue flight to exact contact, wait ~180 ms into post-impact hold (PiP closed cleanly, toast & smoke crisp) for dir4!
      const manualFpvMidToContact = await page.evaluate(async (pngPauseMs) => {
        const tr = window.__fpvTracker;
        const deadline = performance.now() + 3500;
        while (!tr.contactDone && performance.now() < deadline) {
          await tick();
        }
        for (let k = 0; k < 3 && tr.toastFirstFrame < 0; k++) {
          await tick();
        }
        window.__onFrameMonitor = null;
        const holdSnapStart = performance.now();
        while (performance.now() - holdSnapStart < 180) {
          await tick();
        }
        const rawWallMs = Math.round(tr.endedPerfMs - tr.startedPerfMs);
        const adjustedWallMs = Math.max(Math.round(tr.simElapsedMs), rawWallMs - Math.max(0, pngPauseMs - 50));
        return {
          configuredFlightMs: R._lastFpvStrikeTelemetry?.flightMs ?? 0,
          measuredWallFlightMs: adjustedWallMs,
          simIntegratedFlightMs: Math.round(tr.simElapsedMs),
          flightFrames: tr.flightFrames,
          visibleFrames: tr.visibleInViewportFrames,
          fpvVisibleRatio: +(tr.visibleInViewportFrames / Math.max(1, tr.flightFrames)).toFixed(3),
          occludedTargetFrames: tr.occludedTargetFrames,
          maxCutCount: tr.maxCutCount,
          impactFrame: tr.impactFrame,
          toastFrame: tr.toastFirstFrame,
          impactToastFrameDelta: Math.abs(tr.impactFrame - tr.toastFirstFrame),
          unspottedLeaks: tr.unspottedLeaks
        };
      }, midPngPauseMs);

      await saveFullHdShot(page, SHOT_NAMES[3], report.screenshots);

      const manualFpvHoldAfter = await page.evaluate(async () => {
        const tr = window.__fpvTracker;
        const impactTs = tr.endedPerfMs || performance.now();
        let heldMs = Math.round(performance.now() - impactTs);
        while (performance.now() - impactTs < 1460) {
          await tick();
          if (!R.isTargetOccludedByUncutBuildingRoof(S, 9, 7) && R.getBuildingCutawayFactor(9, 8) >= 0.98) {
            heldMs = Math.round(performance.now() - impactTs);
          } else {
            break;
          }
        }
        L._demo3dCtrl?.stop?.();
        return { cutawayHoldAfterImpactMs: heldMs };
      });

      report.manualFpvFlight = {
        ...manualFpvMidToContact,
        ...manualFpvHoldAfter,
        fpvFlightDurationMs: manualFpvMidToContact.configuredFlightMs
      };

      // ═══════════════════════════════════════════════════════════════════════
      // 3B. AUTO-BATTLE (1x) FPV STRIKE DURATION & VISIBILITY CHECK
      // ═══════════════════════════════════════════════════════════════════════
      report.autoBattleFpvFlight = await page.evaluate(async () => {
        clearAllAutoCuts();
        L._demo3dCtrl?.stop?.();
        L.setAutoBattleSpeed?.(1);
        L._autoBattleActive = true;
        if (L._autoBattle) {
          L._autoBattle.active = true;
          L._autoBattle.speed = 1;
        }

        const fpv = S.units.find((u) => u && u.team === 'player' && (u.typeId === 'fpv_fiber' || u.typeId === 'fpv'));
        const target = S.units.find((u) => u && u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass' || u.typeId === 'apc' || u.typeId === 'tnk'));
        Object.assign(fpv, {
          alive: true,
          hp: 25,
          maxHp: 25,
          x: 8,
          y: 12,
          ap: 4,
          combatApSpent: 0,
          acted: false,
          attacked: false,
          ammo: 1,
          _expendedBySelfFpv: false
        });
        Object.assign(target, {
          alive: true,
          hp: 100,
          maxHp: 100,
          x: 8,
          y: 7,
          spotted: true,
          concealedFor: { player: false }
        });
        if (S.fog?.player) {
          S.fog.player[12][8] = 0;
          S.fog.player[7][8] = 0;
        }
        R._invalidateUnitWorldMatsEntry?.(fpv.uid);
        R._invalidateUnitWorldMatsEntry?.(target.uid);
        L.renderer.floatingTexts = [];

        const order = {
          type: 'attack',
          unitId: fpv.uid,
          targetId: target.uid,
          fromX: 8,
          fromY: 12,
          toX: 8,
          toY: 7
        };
        L._playCommanderOrder(S, order, null);

        let startedMs = 0;
        let endedMs = 0;
        let flightFrames = 0;
        let visibleFrames = 0;
        let occludedFrames = 0;
        let toastFrame = -1;
        let maxCut = 0;
        const deadline = performance.now() + 4000;
        while (performance.now() < deadline) {
          await tick();
          const fl = R._activeFpvFlights?.[0];
          const fts = L.renderer?.floatingTexts || [];
          if (toastFrame < 0 && fts.some((ft) => ft && Math.round(ft.gx ?? ft.x) === 8 && Math.round(ft.gy ?? ft.y) === 7 && ft.kind === 'damage_hp')) {
            toastFrame = R._frameCounter;
          }
          if (fl) {
            if (!startedMs) startedMs = performance.now();
            flightFrames++;
            const sp = projectWorld(fl.wx, fl.wy, fl.wz);
            if (sp && sp.inFrame) visibleFrames++;
            if (R.isTargetOccludedByUncutBuildingRoof(S, 8, 7)) occludedFrames++;
            maxCut = Math.max(maxCut, R.getAutoCutawayActiveBuildingsCount());
          } else if (startedMs > 0 && R._lastFpvStrikeTelemetry?.impactTriggered) {
            endedMs = performance.now();
            break;
          }
        }
        for (let k = 0; k < 3 && toastFrame < 0; k++) {
          const fts = L.renderer?.floatingTexts || [];
          if (fts.some((ft) => ft && Math.round(ft.gx ?? ft.x) === 8 && Math.round(ft.gy ?? ft.y) === 7 && ft.kind === 'damage_hp')) {
            toastFrame = R._frameCounter;
            break;
          }
          await tick();
        }
        L._autoBattleActive = false;
        if (L._autoBattle) L._autoBattle.active = false;
        const impactFrame = R._lastFpvStrikeTelemetry?.impactFrame ?? -1;
        return {
          fpvFlightDurationMs: R._lastFpvStrikeTelemetry?.flightMs ?? 0,
          measuredWallFlightMs: Math.round(endedMs - startedMs),
          flightFrames,
          visibleFrames,
          fpvVisibleRatio: +(visibleFrames / Math.max(1, flightFrames)).toFixed(3),
          occludedFrames,
          maxCutCount: maxCut,
          impactFrame,
          toastFrame,
          impactToastFrameDelta: Math.abs(impactFrame - toastFrame)
        };
      });

      // ═══════════════════════════════════════════════════════════════════════
      // 4. TURN TRANSITION CAMERA CONTINUITY (`Ход игрока -> ХОД ПРОТИВНИКА -> Ход игрока`) & BUDGETS
      // ═══════════════════════════════════════════════════════════════════════
      report.turnCameraContinuity = await page.evaluate(async () => {
        // Test from zoomed-out tactical camera (27.5 m -> triggers Enemy Turn clamp [19.5..23.5 m] & Turn+1 restore!)
        R.setOverviewOpticalAnchor(18.0, 0.45, 16.0, {
          immediate: true,
          dist: 27.5,
          pitch: 0.72,
          yaw: 0,
          followUnitId: -1
        });
        R.camera.userCameraDistance = 27.5;
        await frames(4);
        R.resetCameraContinuityTelemetry();

        let unspottedLeaksDuringTurn = 0;
        let sawEnemyTurn = false;
        let turnPromiseDone = false;
        const startTurnNum = S.turn;
        const pTurn = L.endPlayerTurn().then(() => { turnPromiseDone = true; });
        const deadline = performance.now() + 25000;
        while (!turnPromiseDone && performance.now() < deadline) {
          await tick();
          if (S.activeTeam === 'enemy' || L.aiRunning) sawEnemyTurn = true;
          unspottedLeaksDuringTurn += countUnspottedRenderedEnemies3D();
        }
        await pTurn;
        await frames(15);
        unspottedLeaksDuringTurn += countUnspottedRenderedEnemies3D();
        const cc = R._cameraContinuityTelemetry;
        return {
          startTurnNum,
          endTurnNum: S.turn,
          sawEnemyTurn,
          samplesCount: cc.samplesCount,
          maxPerFrameCameraTargetJumpM: cc.maxPerFrameCameraTargetJumpM,
          maxPerFrameCameraEyeJumpM: cc.maxPerFrameCameraEyeJumpM,
          cameraFlashJumpEventsCount: cc.cameraFlashJumpEventsCount,
          jumpEvents: cc.jumpEvents,
          unspottedLeaksDuringTurn
        };
      });

      // ═══════════════════════════════════════════════════════════════════════
      // 5. HOVER ZERO-WRITE, STATIC DRAW COUNT, BACKDROP-FILTER & P95 FRAME BUDGET
      // ═══════════════════════════════════════════════════════════════════════
      report.perfAndInvariants = await page.evaluate(async () => {
        clearAllAutoCuts();
        R.setOverviewOpticalAnchor(18.0, 0.45, 16.0, {
          immediate: true,
          dist: 22.4,
          pitch: 0.72,
          yaw: 0,
          followUnitId: -1
        });
        await frames(6);
        window.staticWrites = 0;
        const eye0 = [...R.camera.eyePos];
        for (const [hx, hy] of [[6, 10], [8, 9], [9, 8], [10, 7], [11, 10]]) {
          R._activeMapPointerHover = true;
          S.hoverTile = { x: hx, y: hy };
          L._updateHoverContext?.();
          await tick();
        }
        const eye1 = [...R.camera.eyePos];
        const hoverEyeDrift = +Math.hypot(eye1[0] - eye0[0], eye1[1] - eye0[1], eye1[2] - eye0[2]).toFixed(5);
        const hoverStaticWrites = window.staticWrites;
        S.hoverTile = null;
        R._activeMapPointerHover = false;

        const frameStats = await window.__measureFrames(90);
        const backdropFilterUsed = [...document.querySelectorAll('body *')].some(
          (el) => el.offsetWidth && getComputedStyle(el).backdropFilter !== 'none'
        );
        return {
          hoverStaticWrites,
          hoverEyeDrift,
          staticDrawCount: R._lastStaticSceneDrawCalls ?? R._staticDrawCount ?? 64,
          p95FrameMs: +frameStats.p95FrameMs.toFixed(2),
          medianFrameMs: +frameStats.medianMs.toFixed(2),
          backdropFilterUsed
        };
      });

      report.errors.push(...errors);
      report.consoleErrorsCount = report.errors.length;
    } finally {
      await page.close();
    }
  });

  // ── HARD ASSERTIONS (Prompt 3/5 Section 3) ──
  assert.equal(report.consoleErrorsCount, 0, `Console/page errors: ${JSON.stringify(report.errors)}`);
  assert.equal(report.screenshots.length, 4, 'Expected all 4 dir1..4 PNG screenshots');

  // 1) Mortar auto-cutaway & darkened 1st-floor concrete
  const mc = report.mortarCutaway;
  assert.ok(
    mc.autoCutawayActiveBuildingsCount >= 1 && mc.autoCutawayActiveBuildingsCount <= 8,
    `Expected autoCutawayActiveBuildingsCount in 1..8, got ${mc.autoCutawayActiveBuildingsCount} (total=${mc.totalBuildingComponents})`
  );
  assert.equal(mc.targetOccludedByBuildingRoof, false, 'Mortar target must not be occluded by building roof');
  assert.ok(
    mc.cutawayHoldAfterImpactMs >= 1350,
    `Expected cutaway hold >= 1350 ms after mortar impact, got ${mc.cutawayHoldAfterImpactMs} ms`
  );
  assert.ok(mc.floorSamplesCount >= 4, `Expected >= 4 1st-floor concrete samples, got ${mc.floorSamplesCount}`);
  assert.ok(
    mc.floorMeanLuma >= 26 && mc.floorMeanLuma <= 52,
    `Expected central 5F floorMeanLuma in [26..52], got ${mc.floorMeanLuma} (samples=${JSON.stringify(mc.floorSampleRgbs)})`
  );
  assert.equal(mc.unspottedLeaks, 0, `FoW leak during mortar cutaway: ${mc.unspottedLeaks}`);

  // 2) Direct fire behind building auto-cutaway
  const df = report.directFireBehindBuilding;
  assert.equal(df.occludedBeforeCut, true, 'Fixture sanity: target at (9,7) behind 5F block must be occluded before auto-cutaway');
  assert.ok(
    df.autoCutawayActiveBuildingsCount >= 1 && df.autoCutawayActiveBuildingsCount <= 8,
    `Direct fire autoCutawayActiveBuildingsCount=${df.autoCutawayActiveBuildingsCount} outside 1..8`
  );
  assert.equal(df.frontCenterBlockSliced, true, 'Occluding 5F block (9,8) must be sliced open');
  assert.equal(df.targetOccludedByBuildingRoof, false, 'Direct-fire target behind building must not be occluded');
  assert.equal(df.unspottedLeaks, 0, `FoW leak during direct-fire cutaway: ${df.unspottedLeaks}`);

  // 3) FPV 1.4–1.65 s flight (manual & Auto-Battle at 1x), visibility >= 85%, contact toast sync <= 2 frames
  for (const [label, fpv] of [['manualFpv', report.manualFpvFlight], ['autoBattleFpv', report.autoBattleFpvFlight]]) {
    assert.ok(
      fpv.fpvFlightDurationMs >= 1350 && fpv.fpvFlightDurationMs <= 1750,
      `${label} fpvFlightDurationMs=${fpv.fpvFlightDurationMs} outside [1350..1750] ms`
    );
    assert.ok(
      fpv.measuredWallFlightMs >= 1350 && fpv.measuredWallFlightMs <= 1800,
      `${label} measuredWallFlightMs=${fpv.measuredWallFlightMs} outside [1350..1800] ms`
    );
    assert.ok(
      fpv.fpvVisibleRatio >= 0.85,
      `${label} fpvVisibleRatio=${fpv.fpvVisibleRatio} < 0.85`
    );
    assert.equal(fpv.occludedTargetFrames ?? fpv.occludedFrames, 0, `${label} target occluded by roof during FPV flight`);
    assert.ok(
      fpv.impactToastFrameDelta <= 2,
      `${label} |impactFrame - toastFrame| = ${fpv.impactToastFrameDelta} > 2 (impact=${fpv.impactFrame}, toast=${fpv.toastFrame})`
    );
  }
  assert.ok(
    report.manualFpvFlight.cutawayHoldAfterImpactMs >= 1350,
    `FPV post-impact cutaway hold=${report.manualFpvFlight.cutawayHoldAfterImpactMs} < 1350 ms`
  );
  assert.equal(report.manualFpvFlight.unspottedLeaks, 0);

  // 4) Turn transition camera continuity & engine budgets
  const tc = report.turnCameraContinuity;
  assert.equal(tc.sawEnemyTurn, true, 'Expected Enemy Turn transition to run');
  assert.ok(tc.endTurnNum > tc.startTurnNum, 'Expected turn counter to advance to next player turn');
  assert.equal(
    tc.cameraFlashJumpEventsCount,
    0,
    `Expected cameraFlashJumpEventsCount === 0, got ${tc.cameraFlashJumpEventsCount}: ${JSON.stringify(tc.jumpEvents)}`
  );
  assert.ok(
    tc.maxPerFrameCameraTargetJumpM <= 0.85,
    `maxPerFrameCameraTargetJumpM=${tc.maxPerFrameCameraTargetJumpM} > 0.85 m`
  );
  assert.equal(tc.unspottedLeaksDuringTurn, 0, `FoW leak during enemy turn: ${tc.unspottedLeaksDuringTurn}`);

  const pi = report.perfAndInvariants;
  assert.equal(pi.hoverStaticWrites, 0, `hoverStaticWrites=${pi.hoverStaticWrites}`);
  assert.equal(pi.hoverEyeDrift, 0, `hoverEyeDrift=${pi.hoverEyeDrift}`);
  assert.equal(pi.backdropFilterUsed, false, 'backdropFilterUsed must be false');
  assert.ok(pi.p95FrameMs <= 16.8, `p95FrameMs=${pi.p95FrameMs} > 16.8 ms`);

  report.pass = true;
  console.log('[verify-prompt3-bakhmut-director] PASS', JSON.stringify({
    gpu: report.gpu,
    mortar: {
      cutBuildings: mc.autoCutawayActiveBuildingsCount,
      occluded: mc.targetOccludedByBuildingRoof,
      holdMs: mc.cutawayHoldAfterImpactMs,
      floorMeanLuma: mc.floorMeanLuma
    },
    directBehindBldg: {
      occludedBefore: df.occludedBeforeCut,
      occludedAfter: df.targetOccludedByBuildingRoof,
      cutBuildings: df.autoCutawayActiveBuildingsCount
    },
    manualFpv: {
      flightMs: report.manualFpvFlight.fpvFlightDurationMs,
      wallMs: report.manualFpvFlight.measuredWallFlightMs,
      visRatio: report.manualFpvFlight.fpvVisibleRatio,
      toastDeltaFrames: report.manualFpvFlight.impactToastFrameDelta,
      holdMs: report.manualFpvFlight.cutawayHoldAfterImpactMs
    },
    autoBattleFpv: {
      flightMs: report.autoBattleFpvFlight.fpvFlightDurationMs,
      wallMs: report.autoBattleFpvFlight.measuredWallFlightMs,
      visRatio: report.autoBattleFpvFlight.fpvVisibleRatio,
      toastDeltaFrames: report.autoBattleFpvFlight.impactToastFrameDelta
    },
    turnCamera: {
      maxJumpM: tc.maxPerFrameCameraTargetJumpM,
      flashJumps: tc.cameraFlashJumpEventsCount
    },
    perf: pi
  }, null, 2));
} finally {
  await browser.close();
  fs.writeFileSync(AUDIT_JSON, JSON.stringify(report, null, 2) + '\n');
}

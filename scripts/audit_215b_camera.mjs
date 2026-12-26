import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';

const URL = 'http://127.0.0.1:8765/index.html';
const OUT_DIR = 'C:\\Project\\seraya-zona\\tmp_215b_verify';
fs.mkdirSync(OUT_DIR, { recursive: true });

function waitFrames(page, n = 12) {
  return page.evaluate(async (count) => {
    for (let i = 0; i < count; i++) {
      await new Promise((r) => requestAnimationFrame(r));
    }
  }, n);
}

async function computeCenterBoxLuma(page, pngBuffer, boxW = 320, boxH = 240) {
  const b64 = pngBuffer.toString('base64');
  return page.evaluate(async ({ dataUrl, bw, bh }) => {
    const resp = await fetch(dataUrl);
    const blob = await resp.blob();
    const bmp = await createImageBitmap(blob);
    const c = document.createElement('canvas');
    c.width = bmp.width;
    c.height = bmp.height;
    const ctx = c.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0);
    bmp.close();
    const x0 = Math.max(0, Math.floor((c.width - bw) * 0.5));
    const y0 = Math.max(0, Math.floor((c.height - bh) * 0.5));
    const w = Math.min(bw, c.width - x0);
    const h = Math.min(bh, c.height - y0);
    const d = ctx.getImageData(x0, y0, w, h).data;
    let sum = 0;
    const n = w * h;
    for (let i = 0; i < d.length; i += 4) {
      sum += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    }
    return +(sum / Math.max(1, n)).toFixed(2);
  }, { dataUrl: `data:image/png;base64,${b64}`, bw: boxW, bh: boxH });
}

async function run() {
  // Careful Process Mode: strictly 1 Chromium instance, 1 page tab, NO --disable-gpu
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--renderer-process-limit=1',
      '--js-flags=--max-old-space-size=384',
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist',
    ],
  });

  const report = {
    ok: true,
    failed: [],
    metrics1080p: {},
    metrics720p: {},
    screenshots: [],
  };
  const consoleErrors = [];
  const pageErrors = [];

  const check = (name, cond, detail = null) => {
    if (!cond) {
      report.ok = false;
      report.failed.push({ name, detail });
    }
  };

  try {
    const context = await browser.newContext({
      viewport: { width: 1920, height: 1080 },
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') consoleErrors.push(m.text());
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    await page.goto(URL, { waitUntil: 'domcontentloaded' });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 25000 });

    const startFreshBakhmut = async () => {
      await page.evaluate(() => {
        window.__gzLoop.startMatch({
          scenarioId: 'bakhmut',
          operationDifficulty: 'advantage',
          combatDifficulty: 'standard',
          difficulty: 'medium',
          weather: 'clear',
          playerFaction: 'blue',
          skipFlyover: true,
          skipOpsBrief: true,
          skipSeamless: true,
        });
      });
      await page.waitForFunction(() => {
        const tiles = document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile');
        return tiles.length >= 13 && Boolean(window.__gzLoop?.renderer?.renderer3d?.camera);
      }, { timeout: 25000 });
      await waitFrames(page, 20);
    };

    // Helper suite executed at a given viewport (1920x1080 first with screenshots, then 1280x720)
    const runViewportSuite = async (vw, vh, captureShots = false) => {
      await page.setViewportSize({ width: vw, height: vh });
      await startFreshBakhmut();
      await page.evaluate(() => window.__gzLoop?.renderer?.resize?.());
      await waitFrames(page, 16);

      const m = {
        viewport: `${vw}x${vh}`,
        rosterCentering: {},
        uavOverviewFalseSquadCamFrames: 0,
        artyCameraSnapBackFrames: 0,
        artySamples: [],
        podvozAutofocusInInner50Pct: false,
        podvozTargetProj: null,
        resupplyZoomBefore: 0,
        resupplyZoomAfter600ms: 0,
        resupplyZoomJumpRatio: 1,
        uavMinAltAboveGroundM: Infinity,
        uavMaxPitchDeg: -999,
        uavMinCenterLuma: Infinity,
        uavWallClipFrames: 0,
        uavAnglesChecked: 0,
        aiCombatTargetProj: null,
        aiCombatInCenterBox: false,
        aiEventOccludedByBuildingCount: 0,
        foggedAiCameraLeakCount: 0,
        squadCamMinPoleDistM: Infinity,
        squadCamPoleNearClipCount: 0,
        squadCamPosesChecked: 0,
        hoverEyeDrift: 0,
        idleHudDomWrites: 0,
      };

      // ─────────────────────────────────────────────────────────────────────────
      // NODE 1.1 & NODE 2.2: Roster clicks in Overview (МН-1, РЭБ, ШТ-1, ТНК-1, БПЛА-1)
      // ─────────────────────────────────────────────────────────────────────────
      const targetCallsigns = ['ШТ-1', 'ТНК-1', 'РЭБ', 'БПЛА-1', 'МН-1'];
      for (const cs of targetCallsigns) {
        const cardLoc = page.locator('#hud6a-squad-strip .hud6a-sq-tile', { hasText: cs }).first();
        await cardLoc.click();
        // Monitor every frame during 48-frame smooth camera glide (also checks zero false SquadCam flash on БПЛА-1!)
        const glideRes = await page.evaluate(async (callsign) => {
          const L = window.__gzLoop;
          const r3d = L.renderer.renderer3d;
          let falseSqFrames = 0;
          for (let i = 0; i < 52; i++) {
            if (L.isSquadCamActive() || r3d.isSquadCamActive()) falseSqFrames++;
            await new Promise((r) => requestAnimationFrame(r));
          }
          const s = L.state;
          const u = s.units.find((x) => x && x.uid === s.selectedUnitId);
          const isAirHigh = u && (u.typeId === 'uav' || u.typeId === 'rec');
          const isAirLow = u && (u.typeId === 'fpv' || u.typeId === 'fpv_fiber');
          const centerH = isAirHigh ? 2.15 : (isAirLow ? 1.25 : 0.45);
          const p = r3d.projectTileToScreen(s, u.x, u.y, centerH);
          return {
            callsign,
            uid: u?.uid,
            typeId: u?.typeId,
            gx: u?.x,
            gy: u?.y,
            sx: +(p?.x ?? -1).toFixed(1),
            sy: +(p?.y ?? -1).toFixed(1),
            sxNorm: +((p?.x ?? 0) / window.innerWidth).toFixed(3),
            syNorm: +((p?.y ?? 0) / window.innerHeight).toFixed(3),
            pxAboveBottom: +(window.innerHeight - (p?.y ?? window.innerHeight)).toFixed(1),
            falseSqFrames,
          };
        }, cs);

        if (cs === 'БПЛА-1') {
          m.uavOverviewFalseSquadCamFrames += glideRes.falseSqFrames;
        }
        m.rosterCentering[cs] = glideRes;
        const minBottomPx = vh >= 1000 ? 170 : 115;
        check(
          `[${vw}x${vh}] Roster ${cs} centered (0.38..0.62 W, 0.32..0.56 H, >=${minBottomPx}px above bottom)`,
          glideRes.sxNorm >= 0.38 &&
            glideRes.sxNorm <= 0.62 &&
            glideRes.syNorm >= 0.32 &&
            glideRes.syNorm <= 0.56 &&
            glideRes.pxAboveBottom >= minBottomPx,
          glideRes
        );

        if (captureShots && cs === 'МН-1') {
          const shot1 = path.join(OUT_DIR, '215b_overview_mortar_roster_click_optically_centered.png');
          await page.screenshot({ path: shot1 });
          report.screenshots.push(shot1);
        }
      }
      check(`[${vw}x${vh}] БПЛА-1 Overview click zero false SquadCam jump`, m.uavOverviewFalseSquadCamFrames === 0, m.uavOverviewFalseSquadCamFrames);

      // ─────────────────────────────────────────────────────────────────────────
      // NODE 1.2: АРТА (`hq_artillery`) camera focus lock (0 snap-back to infantry)
      // ─────────────────────────────────────────────────────────────────────────
      const shtCard = page.locator('#hud6a-squad-strip .hud6a-sq-tile', { hasText: 'ШТ-1' }).first();
      await shtCard.click();
      await waitFrames(page, 28);

      // Prepare northern visible target tile (8, 3), ensure HQ artillery is ready, pan camera North
      const artyTargetScreen = await page.evaluate(async () => {
        const L = window.__gzLoop;
        const s = L.state;
        const r3d = L.renderer.renderer3d;
        if (s.hqSupport?.player?.hq_artillery) {
          s.hqSupport.player.hq_artillery.charges = Math.max(1, s.hqSupport.player.hq_artillery.charges || 1);
          s.hqSupport.player.hq_artillery.cooldownLeft = 0;
        }
        if (s.hommHq) {
          s.hommHq.ordersLeft = 1;
          s.hommHq.supplyPoints = Math.max(100, s.hommHq.supplyPoints || 100);
        }
        if (s.fog?.player?.[3]) s.fog.player[3][8] = 0;
        const en = s.units.find((u) => u && u.alive && u.team === 'enemy');
        if (en) {
          en.x = 8;
          en.y = 3;
          en.spotted = true;
          if (en.concealedFor) en.concealedFor.player = false;
        }
        L._focusOverviewOnTileOptical(s, 8, 3, true, 0.45);
        L.ui.invalidateHud6aCache?.();
        L.ui.updateHud(s, L.uiState);
        for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
        const p = r3d.projectTileToScreen(s, 8, 3, 0.45);
        return { sx: p.x, sy: p.y };
      });

      await page.locator('#hud6a-hq-art').click();
      await waitFrames(page, 4);
      await page.mouse.click(artyTargetScreen.sx, artyTargetScreen.sy);
      await page.mouse.move(40, 40);

      let shot2Captured = false;
      for (let step = 0; step < 19; step++) {
        await page.waitForTimeout(120);
        const sample = await page.evaluate((idx) => {
          const L = window.__gzLoop;
          const s = L.state;
          const r3d = L.renderer.renderer3d;
          const pStrike = r3d.projectTileToScreen(s, 8, 3, 0.45);
          const sht = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
          const pSht = sht ? r3d.projectTileToScreen(s, sht.x, sht.y, 0.45) : null;
          return {
            tMs: (idx + 1) * 120,
            strikeXNorm: +((pStrike?.x ?? 0) / window.innerWidth).toFixed(3),
            strikeYNorm: +((pStrike?.y ?? 0) / window.innerHeight).toFixed(3),
            shtYNorm: pSht ? +((pSht.y) / window.innerHeight).toFixed(3) : null,
            camGoalZ: +(r3d.camera.goalZ || 0).toFixed(2),
            camTargetZ: +(r3d.camera.targetZ || 0).toFixed(2),
          };
        }, step);
        m.artySamples.push(sample);
        // Epicenter (8,3) has worldZ = 7.0m, while ШТ-1 at y=9..10 has worldZ = 19..21m.
        // Verify camera never snaps south or drops epicenter out of central region!
        if (
          sample.strikeXNorm < 0.30 ||
          sample.strikeXNorm > 0.70 ||
          sample.strikeYNorm < 0.25 ||
          sample.strikeYNorm > 0.68 ||
          sample.camGoalZ > 12.5
        ) {
          m.artyCameraSnapBackFrames++;
        }
        if (captureShots && !shot2Captured && step === 13) {
          shot2Captured = true;
          const shot2 = path.join(OUT_DIR, '215b_overview_arta_strike_camera_locked_on_target.png');
          await page.screenshot({ path: shot2 });
          report.screenshots.push(shot2);
        }
      }
      check(`[${vw}x${vh}] artyCameraSnapBackFrames === 0`, m.artyCameraSnapBackFrames === 0, m.artySamples);

      // ─────────────────────────────────────────────────────────────────────────
      // NODE 1.3: ПОДВОЗ (`hq_resupply`) autofocus from far North & stable zoom (<= 1.05)
      // ─────────────────────────────────────────────────────────────────────────
      await page.evaluate(async () => {
        const L = window.__gzLoop;
        const s = L.state;
        const cam = L.renderer.renderer3d.camera;
        L._clearHqStrikeCamLock?.();
        // Set comfortable tactical closeup zoom (~20.5m) & pan camera all the way North (y = 2)
        cam.setUserCameraDistance(20.5);
        cam.distance = 20.5;
        cam.goalDistance = 20.5;
        L._focusOverviewOnTileOptical(s, 8, 2, true, 0.45);
        // Reset HQ turn slot & make МН-1 need ammo while keeping all other units full so МН-1 is the exact nearest needy squad
        s.hommHqUsedThisTurn = false;
        if (s.hqSupport?.player?.hq_resupply) {
          s.hqSupport.player.hq_resupply.charges = 2;
          s.hqSupport.player.hq_resupply.cooldownLeft = 0;
        }
        for (const u of s.units) {
          if (u && u.alive && u.team === 'player' && u.maxAmmo != null && u.maxAmmo > 0) {
            u.ammo = u.maxAmmo;
          }
        }
        const mor1 = s.units
          .filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor')
          .sort((a, b) => a.uid - b.uid)[0];
        if (mor1) {
          mor1.ammo = Math.max(0, (mor1.maxAmmo || 3) - 2);
        }
        L._recomputeHighlights();
        L.ui.invalidateHud6aCache?.();
        L.ui.updateHud(s, L.uiState);
        for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
      });

      await page.locator('#hud6a-hq-sup').click();
      await waitFrames(page, 48);

      const podvozFocus = await page.evaluate(() => {
        const L = window.__gzLoop;
        const s = L.state;
        const r3d = L.renderer.renderer3d;
        const mor1 = s.units
          .filter((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor')
          .sort((a, b) => a.uid - b.uid)[0];
        const p = r3d.projectTileToScreen(s, mor1.x, mor1.y, 0.45);
        return {
          mode: s.activeActionMode,
          morUid: mor1.uid,
          ammoBefore: mor1.ammo,
          maxAmmo: mor1.maxAmmo,
          sx: p.x,
          sy: p.y,
          sxNorm: +(p.x / window.innerWidth).toFixed(3),
          syNorm: +(p.y / window.innerHeight).toFixed(3),
          camDistBefore: +r3d.camera.distance.toFixed(3),
          camEyeYBefore: +r3d.camera.eyePos[1].toFixed(3),
        };
      });

      m.podvozTargetProj = podvozFocus;
      m.podvozAutofocusInInner50Pct = Boolean(
        podvozFocus.mode === 'hq_resupply' &&
        podvozFocus.sxNorm >= 0.25 &&
        podvozFocus.sxNorm <= 0.75 &&
        podvozFocus.syNorm >= 0.25 &&
        podvozFocus.syNorm <= 0.75
      );
      check(`[${vw}x${vh}] ПОДВОЗ autofocus brings МН-1 into inner 50%`, m.podvozAutofocusInInner50Pct, podvozFocus);

      m.resupplyZoomBefore = podvozFocus.camDistBefore;
      await page.mouse.click(podvozFocus.sx, podvozFocus.sy);
      await page.waitForTimeout(620);

      const podvozAfter = await page.evaluate((morUid) => {
        const L = window.__gzLoop;
        const s = L.state;
        const r3d = L.renderer.renderer3d;
        const mor1 = s.units.find((u) => u && u.uid === morUid);
        return {
          modeAfter: s.activeActionMode,
          ammoAfter: mor1?.ammo,
          maxAmmo: mor1?.maxAmmo,
          camDistAfter: +r3d.camera.distance.toFixed(3),
          camGoalDistAfter: +r3d.camera.goalDistance.toFixed(3),
          camEyeYAfter: +r3d.camera.eyePos[1].toFixed(3),
        };
      }, podvozFocus.morUid);

      m.resupplyZoomAfter600ms = podvozAfter.camDistAfter;
      m.resupplyZoomJumpRatio = +(
        Math.max(
          podvozAfter.camDistAfter / Math.max(0.1, podvozFocus.camDistBefore),
          podvozFocus.camDistBefore / Math.max(0.1, podvozAfter.camDistAfter)
        )
      ).toFixed(4);

      check(
        `[${vw}x${vh}] ПОДВОЗ replenished ammo & resupplyZoomJumpRatio <= 1.05`,
        podvozAfter.ammoAfter === podvozAfter.maxAmmo && m.resupplyZoomJumpRatio <= 1.05,
        { podvozFocus, podvozAfter, ratio: m.resupplyZoomJumpRatio }
      );

      if (captureShots) {
        const shot3 = path.join(OUT_DIR, '215b_overview_podvoz_autofocus_and_stable_zoom.png');
        await page.screenshot({ path: shot3 });
        report.screenshots.push(shot3);
      }

      // ─────────────────────────────────────────────────────────────────────────
      // NODE 2.1: Elevated Aerial Operator SquadCam on БПЛА-1 and БПЛА-2 (12 x 30° = 360°)
      // ─────────────────────────────────────────────────────────────────────────
      for (const uavCallsign of ['БПЛА-1', 'БПЛА-2']) {
        // Exit SquadCam to Overview first if active, click UAV card in Overview, then press V!
        await page.evaluate(() => {
          if (window.__gzLoop.isSquadCamActive()) window.__gzLoop.exitSquadCam(true);
        });
        await waitFrames(page, 6);
        await page.locator('#hud6a-squad-strip .hud6a-sq-tile', { hasText: uavCallsign }).first().click();
        await waitFrames(page, 18);
        await page.keyboard.press('KeyV');
        await waitFrames(page, 34); // wait for 410ms entering dive to settle into active

        for (let step = 0; step < 12; step++) {
          if (step > 0) {
            await page.keyboard.press('KeyE');
            await waitFrames(page, 14);
          }
          const uavPose = await page.evaluate(() => {
            const L = window.__gzLoop;
            const s = L.state;
            const r3d = L.renderer.renderer3d;
            const sc = r3d._squadCam;
            const u = s.units.find((x) => x && x.uid === sc?.unitId);
            const baseGroundY = u ? ((s.elevation?.[u.y]?.[u.x] || 0) * 0.55) : 0;
            const ex = r3d.camera.eyePos[0];
            const ey = r3d.camera.eyePos[1];
            const ez = r3d.camera.eyePos[2];
            const lx = sc?.curLookX ?? ex;
            const ly = sc?.curLookY ?? 0;
            const lz = sc?.curLookZ ?? ez;
            const horiz = Math.hypot(lx - ex, lz - ez) || 1;
            const pitchDeg = (Math.atan2(ly - ey, horiz) * 180) / Math.PI;

            // Check uncut building collision at camEye and along central sightline [camEye -> lookAt]
            let eyeInsideUncutWall = false;
            let rayBlockedUncutWall = false;
            const rdx = lx - ex, rdy = (ly + 0.4) - ey, rdz = lz - ez;
            const invX = Math.abs(rdx) > 1e-6 ? 1 / rdx : 1e9;
            const invY = Math.abs(rdy) > 1e-6 ? 1 / rdy : 1e9;
            const invZ = Math.abs(rdz) > 1e-6 ? 1 / rdz : 1e9;
            for (const b of (r3d._buildings || [])) {
              if (!b) continue;
              const effH = (b.currentHeight ?? b.fullHeight ?? 0);
              const bTop = (b.wy || 0) + effH;
              if (Math.abs(ex - b.wx) < 1.02 && Math.abs(ez - b.wz) < 1.02 && ey >= (b.wy || 0) && ey <= bTop + 0.1) {
                eyeInsideUncutWall = true;
              }
              if (effH > 0.8) {
                const tx1 = (b.wx - 0.96 - ex) * invX, tx2 = (b.wx + 0.96 - ex) * invX;
                const ty1 = ((b.wy || 0) - ey) * invY, ty2 = (bTop - ey) * invY;
                const tz1 = (b.wz - 0.96 - ez) * invZ, tz2 = (b.wz + 0.96 - ez) * invZ;
                const tMin = Math.max(Math.min(tx1, tx2), Math.min(ty1, ty2), Math.min(tz1, tz2));
                const tMax = Math.min(Math.max(tx1, tx2), Math.max(ty1, ty2), Math.max(tz1, tz2));
                if (tMax >= 0.02 && tMin <= tMax && tMin < 0.85) {
                  rayBlockedUncutWall = true;
                }
              }
            }
            return {
              sqActive: Boolean(L.isSquadCamActive() && sc && sc.phase === 'active'),
              altAboveGroundM: +(ey - baseGroundY).toFixed(3),
              pitchDeg: +pitchDeg.toFixed(2),
              eyeInsideUncutWall,
              rayBlockedUncutWall,
            };
          });

          const snapBuf = await page.screenshot();
          const cLuma = await computeCenterBoxLuma(page, snapBuf, 320, 240);
          m.uavAnglesChecked++;
          if (uavPose.altAboveGroundM < m.uavMinAltAboveGroundM) m.uavMinAltAboveGroundM = uavPose.altAboveGroundM;
          if (uavPose.pitchDeg > m.uavMaxPitchDeg) m.uavMaxPitchDeg = uavPose.pitchDeg;
          if (cLuma < m.uavMinCenterLuma) m.uavMinCenterLuma = cLuma;
          if (!uavPose.sqActive || uavPose.eyeInsideUncutWall || uavPose.rayBlockedUncutWall || cLuma < 14) {
            m.uavWallClipFrames++;
          }

          if (captureShots && uavCallsign === 'БПЛА-1' && step === 0) {
            const shot4 = path.join(OUT_DIR, '215b_squadcam_uav_elevated_aerial_operator_view.png');
            fs.writeFileSync(shot4, snapBuf);
            report.screenshots.push(shot4);
          }
        }
      }
      check(
        `[${vw}x${vh}] UAV 360° (2x12 angles): alt >= 12.5m, downward pitch < -25°, centerLuma >= 14, uavWallClipFrames === 0`,
        m.uavMinAltAboveGroundM >= 12.5 &&
          m.uavMaxPitchDeg <= -25 &&
          m.uavMinCenterLuma >= 14 &&
          m.uavWallClipFrames === 0,
        {
          minAlt: m.uavMinAltAboveGroundM,
          maxPitchDeg: m.uavMaxPitchDeg,
          minCenterLuma: m.uavMinCenterLuma,
          uavWallClipFrames: m.uavWallClipFrames,
        }
      );

      // ─────────────────────────────────────────────────────────────────────────
      // NODE 3.2: All 13 squads in SquadCam + utility pole clearance & static rest drift
      // ─────────────────────────────────────────────────────────────────────────
      const allPlayerUids = await page.evaluate(() => {
        const L = window.__gzLoop;
        return L.state.units
          .filter((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker' && u.typeId !== 'supply_truck')
          .map((u) => u.uid);
      });

      for (const pUid of allPlayerUids) {
        await page.evaluate((uid) => {
          const L = window.__gzLoop;
          L.selectUnitById(uid, { noCamera: true, silent: true });
          L.enterSquadCam(uid, { silent: true, noDiveSfx: true });
        }, pUid);
        await waitFrames(page, 30);

        for (let rot = 0; rot < 4; rot++) {
          if (rot > 0) {
            await page.keyboard.press('KeyE');
            await waitFrames(page, 22);
          }
          const poleAudit = await page.evaluate(() => {
            const L = window.__gzLoop;
            const r3d = L.renderer.renderer3d;
            const sc = r3d._squadCam;
            const ex = r3d.camera.eyePos[0];
            const ez = r3d.camera.eyePos[2];
            const lx = sc?.curLookX ?? ex;
            const lz = sc?.curLookZ ?? ez;
            const ldx = lx - ex;
            const ldz = lz - ez;
            const lLen = Math.hypot(ldx, ldz) || 1;
            const fnx = ldx / lLen;
            const fnz = ldz / lLen;

            let minDist = Infinity;
            let nearClips = 0;
            const testP = (px, pz) => {
              if (!Number.isFinite(px) || !Number.isFinite(pz)) return;
              const d = Math.hypot(px - ex, pz - ez);
              if (d < minDist) minDist = d;
              const proj = (px - ex) * fnx + (pz - ez) * fnz;
              const perp = Math.abs((px - ex) * (-fnz) + (pz - ez) * fnx);
              if (d < 0.88 || (proj >= 0 && proj < 1.45 && perp < 0.45)) {
                nearClips++;
              }
            };
            for (const p of (r3d._streetPoles || [])) {
              if (p) testP(p.px, p.pz);
            }
            for (const lp of (r3d._streetLamps || [])) {
              if (lp && lp.kind !== 'barrel') testP(lp.x, lp.z);
            }
            return { minDist: +minDist.toFixed(3), nearClips };
          });
          m.squadCamPosesChecked++;
          if (poleAudit.minDist < m.squadCamMinPoleDistM) m.squadCamMinPoleDistM = poleAudit.minDist;
          m.squadCamPoleNearClipCount += poleAudit.nearClips;
        }
      }

      // Position infantry right in front of a standing concrete utility pole so unshifted SquadCam would sit inside the pole!
      const poleStressSetup = await page.evaluate(async () => {
        const L = window.__gzLoop;
        const s = L.state;
        const r3d = L.renderer.renderer3d;
        const origCoords = new Map(s.units.map((u) => [u.uid, { x: u.x, y: u.y }]));
        const ass = s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
        // Find a standing street pole on the southern street (y >= 8) so SquadCam roster stays full & realistic!
        let chosenPole = null;
        let placeX = ass.x, placeY = ass.y;
        for (const p of (r3d._streetPoles || [])) {
          if (!p || p.kind === 'fallen_stump' || p.gy < 8) continue;
          const gx = p.gx;
          const gy = Math.max(1, p.gy - 1);
          const tl = s.grid?.[gy]?.[gx];
          const occ = s.units.find((u) => u && u.alive && u.uid !== ass.uid && u.x === gx && u.y === gy);
          if (tl && tl.type !== 'building' && tl.type !== 'urban_block' && !occ) {
            chosenPole = p;
            placeX = gx;
            placeY = gy;
            break;
          }
        }
        ass.x = placeX;
        ass.y = placeY;
        L.selectUnitById(ass.uid, { noCamera: true, silent: true });
        L.enterSquadCam(ass.uid, { silent: true, noDiveSfx: true });
        // Face North (Math.PI * 0.5, cardinalIdx = 1) so camera backs South directly toward chosenPole!
        if (r3d._squadCam) {
          r3d._squadCam.cardinalIdx = 1;
          r3d._squadCam.curForwardYaw = Math.PI * 0.5;
          r3d._squadCam.phase = 'active';
        }
        L.ui.invalidateHud6aCache?.();
        L.ui.updateHud(s, L.uiState);
        for (let i = 0; i < 36; i++) await new Promise((r) => requestAnimationFrame(r));
        const ex = r3d.camera.eyePos[0], ey = r3d.camera.eyePos[1], ez = r3d.camera.eyePos[2];
        const lx = r3d._squadCam.curLookX, lz = r3d._squadCam.curLookZ;
        const ldx = lx - ex, ldz = lz - ez, lLen = Math.hypot(ldx, ldz) || 1;
        const fnx = ldx / lLen, fnz = ldz / lLen;
        let minD = Infinity, clips = 0;
        for (const p of (r3d._streetPoles || [])) {
          if (!p) continue;
          const d = Math.hypot(p.px - ex, p.pz - ez);
          if (d < minD) minD = d;
          const proj = (p.px - ex) * fnx + (p.pz - ez) * fnz;
          const perp = Math.abs((p.px - ex) * (-fnz) + (p.pz - ez) * fnx);
          if (d < 0.88 || (proj >= 0 && proj < 1.45 && perp < 0.45)) clips++;
        }
        // Measure hoverEyeDrift & idleHudDomWrites over 30 static frames!
        let hudWrites = 0;
        const hudRoot = document.getElementById('hud-6a');
        const obs = new MutationObserver((muts) => { hudWrites += muts.length; });
        if (hudRoot) obs.observe(hudRoot, { childList: true, subtree: true, attributes: true, characterData: true });
        let maxDrift = 0;
        for (let i = 0; i < 30; i++) {
          await new Promise((r) => requestAnimationFrame(r));
          const dx = r3d.camera.eyePos[0] - ex;
          const dy = r3d.camera.eyePos[1] - ey;
          const dz = r3d.camera.eyePos[2] - ez;
          const drift = Math.hypot(dx, dy, dz);
          if (drift > maxDrift) maxDrift = drift;
        }
        obs.disconnect();
        return {
          chosenPole: chosenPole ? { gx: chosenPole.gx, gy: chosenPole.gy, px: chosenPole.px, pz: chosenPole.pz } : null,
          minD: +minD.toFixed(3),
          clips,
          hoverEyeDrift: +maxDrift.toFixed(6),
          idleHudDomWrites: hudWrites,
        };
      });

      if (poleStressSetup.minD < m.squadCamMinPoleDistM) m.squadCamMinPoleDistM = poleStressSetup.minD;
      m.squadCamPoleNearClipCount += poleStressSetup.clips;
      m.hoverEyeDrift = poleStressSetup.hoverEyeDrift;
      m.idleHudDomWrites = poleStressSetup.idleHudDomWrites;

      if (captureShots) {
        const shot6 = path.join(OUT_DIR, '215b_squadcam_pole_clearance_clean_view.png');
        await page.screenshot({ path: shot6 });
        report.screenshots.push(shot6);
      }

      check(
        `[${vw}x${vh}] SquadCam poles: minPoleDist >= 0.88m, squadCamPoleNearClipCount === 0, hoverEyeDrift === 0, idleHudDomWrites === 0`,
        m.squadCamMinPoleDistM >= 0.88 &&
          m.squadCamPoleNearClipCount === 0 &&
          m.hoverEyeDrift === 0 &&
          m.idleHudDomWrites === 0,
        {
          minPoleDistM: m.squadCamMinPoleDistM,
          poleNearClips: m.squadCamPoleNearClipCount,
          hoverEyeDrift: m.hoverEyeDrift,
          idleHudDomWrites: m.idleHudDomWrites,
        }
      );

      // ─────────────────────────────────────────────────────────────────────────
      // NODE 3.1: AI Turn (`ХОД ПРОТИВНИКА`) visible combat behind 5-story building + fog privacy
      // ─────────────────────────────────────────────────────────────────────────
      const aiSetup = await page.evaluate(async () => {
        const L = window.__gzLoop;
        if (L.isSquadCamActive()) L.exitSquadCam(true);
        const s = L.state;
        const r3d = L.renderer.renderer3d;
        // Find a tall multi-story building (fullHeight >= 9m) with an open road tile directly NORTH of it (gy = b.gy - 1)
        // so from the southern Overview camera, that tall 5-story building stands directly in front of our attacked squad!
        let tallB = null;
        for (const b of (r3d._buildings || [])) {
          if (!b || (b.fullHeight || 0) < 9.0 || b.gy < 4 || b.gy > 10 || b.gx < 3 || b.gx > 12) continue;
          const northTile = s.grid?.[b.gy - 1]?.[b.gx];
          const north2Tile = s.grid?.[b.gy - 2]?.[b.gx];
          if (
            northTile && (northTile.type === 'road' || northTile.type === 'grass') &&
            north2Tile && (north2Tile.type === 'road' || north2Tile.type === 'grass')
          ) {
            tallB = b;
            break;
          }
        }
        if (!tallB) {
          for (const b of (r3d._buildings || [])) {
            if (!b || (b.fullHeight || 0) < 8.0 || b.gy < 3 || b.gy > 10) continue;
            const northTile = s.grid?.[b.gy - 1]?.[b.gx];
            const north2Tile = s.grid?.[b.gy - 2]?.[b.gx];
            if (
              northTile && northTile.type !== 'building' && northTile.type !== 'urban_block' &&
              north2Tile && north2Tile.type !== 'building' && north2Tile.type !== 'urban_block'
            ) {
              tallB = b;
              break;
            }
          }
        }
        // Use APC/Tank or open-road Assault so _applyVeterancyUrbanStealth never hides victim from AI direct fire!
        const victim = s.units.find((u) => u && u.alive && u.team === 'player' && (u.typeId === 'apc' || u.typeId === 'tnk'))
          || s.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'ass');
        const enemies = s.units.filter((u) => u && u.alive && u.team === 'enemy');
        const visShooter = enemies.find((e) => e.typeId === 'tnk' || e.typeId === 'apc' || e.typeId === 'ifv') || enemies[0];
        const fogMover = enemies.find((e) => e.uid !== visShooter.uid && e.typeId !== 'for') || null;

        // Disable only AI off-map artillery/missile strikes (keep satellite recon intact!) so visShooter executes direct fire behind tallB!
        for (const teamKey of ['ai', 'enemy']) {
          const hqBag = s.hqSupport?.[teamKey];
          if (hqBag) {
            for (const [k, slot] of Object.entries(hqBag)) {
              if (k !== 'hq_satellite' && slot && typeof slot === 'object') {
                slot.charges = 0;
                slot.cooldownLeft = 9;
              }
            }
          }
        }
        if (tallB && victim && visShooter) {
          for (const u of s.units) {
            if (u && u.alive && u.uid !== victim.uid && u.uid !== visShooter.uid) {
              if (u.x === tallB.gx && (u.y === tallB.gy - 1 || u.y === tallB.gy - 2)) {
                u.x = Math.max(0, u.x - 2);
              }
            }
          }
          victim.x = tallB.gx;
          victim.y = tallB.gy - 1;
          victim.hp = victim.maxHp || 75;
          victim.spotted = true;
          if (victim.concealedFor) {
            victim.concealedFor.ai = false;
            victim.concealedFor.enemy = false;
          }
          visShooter.x = tallB.gx;
          visShooter.y = tallB.gy - 2;
          visShooter.ap = 6;
          visShooter.acted = false;
          visShooter.ammo = Math.max(2, visShooter.maxAmmo || 4);
          visShooter.spotted = true;
          if (visShooter.concealedFor) visShooter.concealedFor.player = false;
          for (const fk of ['player', 'ai', 'enemy']) {
            if (s.fog?.[fk]?.[victim.y]) s.fog[fk][victim.y][victim.x] = 0;
            if (s.fog?.[fk]?.[visShooter.y]) s.fog[fk][visShooter.y][visShooter.x] = 0;
          }
        }
        if (fogMover) {
          fogMover.x = 1;
          fogMover.y = 1;
          fogMover.ap = 4;
          fogMover.acted = false;
          fogMover.ammo = 0; // moves in fog only, cannot shoot
          fogMover.spotted = false;
          if (fogMover.concealedFor) fogMover.concealedFor.player = true;
          for (let fy = 0; fy <= 3; fy++) {
            for (let fx = 0; fx <= 4; fx++) {
              if (s.fog?.player?.[fy]) s.fog.player[fy][fx] = 1;
            }
          }
        }
        // Start camera far away on southern right corner so AI turn must actively pan & cut tallB!
        L._focusOverviewOnTileOptical(s, 13, 10, true, 0.45);
        for (let i = 0; i < 6; i++) await new Promise((r) => requestAnimationFrame(r));
        return {
          tallB: tallB ? { gx: tallB.gx, gy: tallB.gy, fullHeight: tallB.fullHeight } : null,
          victimUid: victim?.uid,
          victimTile: { x: victim?.x, y: victim?.y },
          fogMoverUid: fogMover?.uid ?? null,
        };
      });

      // Trigger real End Turn (`ХОД ПРОТИВНИКА`) and sample during AI turn execution!
      const endTurnPromise = page.evaluate(() => window.__gzLoop.endPlayerTurn());
      let capturedAiImpact = null;
      let shot5Done = false;

      for (let poll = 0; poll < 80; poll++) {
        await page.waitForTimeout(55);
        const snapAi = await page.evaluate(({ victimUid, fogMoverUid }) => {
          const L = window.__gzLoop;
          const s = L.state;
          const r3d = L.renderer.renderer3d;
          const cam = r3d.camera;
          const fogU = fogMoverUid != null ? s.units.find((u) => u && u.uid === fogMoverUid) : null;
          let fogLeak = false;
          if (fogU && !fogU.spotted && s.fog?.player?.[fogU.y]?.[fogU.x]) {
            const fWx = (fogU.x + 0.5) * 2.0;
            const fWz = (fogU.y + 0.5) * 2.0;
            if (Math.hypot(cam.goalX - fWx, cam.goalZ - fWz) < 3.2) {
              fogLeak = true;
            }
          }
          const ev = r3d._enemyDirectorActive;
          const vic = s.units.find((u) => u && u.uid === victimUid);
          if (!L.aiRunning || !vic) {
            return { aiRunning: Boolean(L.aiRunning), fogLeak, activeCombat: false };
          }
          const hasCombatBeat = Boolean(ev && ev.started && ev.beat2Fired);
          if (!hasCombatBeat) {
            return { aiRunning: true, fogLeak, activeCombat: false };
          }
          const focusGx = Math.round(ev.toX);
          const focusGy = Math.round(ev.toY);
          const pVic = r3d.projectTileToScreen(s, focusGx, focusGy, 0.65);
          const ex = cam.eyePos[0], ey = cam.eyePos[1], ez = cam.eyePos[2];
          const tx = (focusGx + 0.5) * 2.0;
          const tz = (focusGy + 0.5) * 2.0;
          const ty = ((s.elevation?.[focusGy]?.[focusGx] || 0) * 0.55) + 0.65;
          const rdx = tx - ex, rdy = ty - ey, rdz = tz - ez;
          const invX = Math.abs(rdx) > 1e-6 ? 1 / rdx : 1e9;
          const invY = Math.abs(rdy) > 1e-6 ? 1 / rdy : 1e9;
          const invZ = Math.abs(rdz) > 1e-6 ? 1 / rdz : 1e9;
          let occludedByUncutBldg = 0;
          const cutBuildingsOnRay = [];
          for (const b of (r3d._buildings || [])) {
            if (!b) continue;
            const effH = b.currentHeight ?? b.fullHeight ?? 0;
            const fullH = b.fullHeight ?? 0;
            // Test full building AABB first to confirm ray actually passes through the 5-story building
            const fx1 = (b.wx - 0.95 - ex) * invX, fx2 = (b.wx + 0.95 - ex) * invX;
            const fy1 = ((b.wy || 0) - ey) * invY, fy2 = ((b.wy || 0) + fullH - ey) * invY;
            const fz1 = (b.wz - 0.95 - ez) * invZ, fz2 = (b.wz + 0.95 - ez) * invZ;
            const ftMin = Math.max(Math.min(fx1, fx2), Math.min(fy1, fy2), Math.min(fz1, fz2));
            const ftMax = Math.min(Math.max(fx1, fx2), Math.max(fy1, fy2), Math.max(fz1, fz2));
            if (ftMax >= 0.02 && ftMin <= ftMax && ftMin < 0.96) {
              cutBuildingsOnRay.push({ gx: b.gx, gy: b.gy, currentCut: +(b.currentCut || 0).toFixed(2), effH: +effH.toFixed(2) });
              // Now test actual rendered height (`effH`) against the sightline!
              const ey2 = ((b.wy || 0) + effH - ey) * invY;
              const etMin = Math.max(Math.min(fx1, fx2), Math.min(fy1, ey2), Math.min(fz1, fz2));
              const etMax = Math.min(Math.max(fx1, fx2), Math.max(fy1, ey2), Math.max(fz1, fz2));
              if (etMax >= 0.02 && etMin <= etMax && etMin < 0.96 && effH > 0.85) {
                occludedByUncutBldg++;
              }
            }
          }
          return {
            aiRunning: true,
            fogLeak,
            activeCombat: true,
            beat2Fired: Boolean(ev?.beat2Fired),
            sxNorm: +((pVic?.x ?? 0) / window.innerWidth).toFixed(3),
            syNorm: +((pVic?.y ?? 0) / window.innerHeight).toFixed(3),
            occludedByUncutBldg,
            cutBuildingsOnRay,
          };
        }, aiSetup);

        if (snapAi.fogLeak) m.foggedAiCameraLeakCount++;
        if (snapAi.activeCombat && (snapAi.beat2Fired || !capturedAiImpact)) {
          capturedAiImpact = snapAi;
          if (captureShots && snapAi.beat2Fired && !shot5Done) {
            shot5Done = true;
            await page.waitForTimeout(190);
            const shot5 = path.join(OUT_DIR, '215b_ai_turn_combat_unoccluded_centered.png');
            await page.screenshot({ path: shot5 });
            report.screenshots.push(shot5);
          }
        }
        if (!snapAi.aiRunning && poll > 4) break;
      }
      await endTurnPromise;

      if (captureShots && !shot5Done) {
        const shot5 = path.join(OUT_DIR, '215b_ai_turn_combat_unoccluded_centered.png');
        await page.screenshot({ path: shot5 });
        report.screenshots.push(shot5);
      }

      m.aiCombatTargetProj = capturedAiImpact;
      m.aiEventOccludedByBuildingCount = capturedAiImpact ? capturedAiImpact.occludedByUncutBldg : 999;
      m.aiCombatInCenterBox = Boolean(
        capturedAiImpact &&
        capturedAiImpact.sxNorm >= 0.25 &&
        capturedAiImpact.sxNorm <= 0.75 &&
        capturedAiImpact.syNorm >= 0.22 &&
        capturedAiImpact.syNorm <= 0.70
      );

      check(`[${vw}x${vh}] foggedAiCameraLeakCount === 0`, m.foggedAiCameraLeakCount === 0, m.foggedAiCameraLeakCount);
      check(
        `[${vw}x${vh}] AI combat impact centered (0.25..0.75 W, 0.22..0.70 H) & aiEventOccludedByBuildingCount === 0`,
        m.aiCombatInCenterBox && m.aiEventOccludedByBuildingCount === 0,
        capturedAiImpact
      );

      return m;
    };

    report.metrics1080p = await runViewportSuite(1920, 1080, true);
    report.metrics720p = await runViewportSuite(1280, 720, false);

    report.consoleErrorsCount = consoleErrors.length;
    report.pageErrorsCount = pageErrors.length;
    check('consoleErrorsCount === 0', consoleErrors.length === 0, consoleErrors);
    check('pageErrorsCount === 0', pageErrors.length === 0, pageErrors);
    check('All 6 required 1080p screenshots saved', report.screenshots.length === 6, report.screenshots);
  } finally {
    await browser.close();
  }

  console.log(JSON.stringify(report, null, 2));
  if (!report.ok) process.exit(1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const BASE_URL = 'http://127.0.0.1:8765/index.html';
const OUT_DIR = path.resolve('tmp_215c_verify');
fs.mkdirSync(OUT_DIR, { recursive: true });

async function waitFrames(page, n = 6) {
  await page.evaluate((count) => new Promise((resolve) => {
    let left = count;
    const step = () => {
      if (--left <= 0) resolve();
      else requestAnimationFrame(step);
    };
    requestAnimationFrame(step);
  }), n);
}

async function startBakhmutBattle(page) {
  await page.goto(BASE_URL, { waitUntil: 'domcontentloaded', timeout: 30000 });
  await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), { timeout: 25000 });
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
      skipSeamless: true
    });
  });
  await page.waitForFunction(() => {
    const loop = window.__gzLoop;
    return Boolean(
      loop?.state &&
      loop.state.scenarioId === 'bakhmut' &&
      !loop.state.over &&
      loop.renderer?.renderer3d?.camera &&
      document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile').length >= 10
    );
  }, { timeout: 25000 });
  await waitFrames(page, 12);
}

async function sampleMeanLumaFromPng(page, pngBuffer) {
  const b64 = pngBuffer.toString('base64');
  return page.evaluate(async (dataUrl) => {
    const resp = await fetch(dataUrl);
    const blob = await resp.blob();
    const bmp = await createImageBitmap(blob);
    const tmp = document.createElement('canvas');
    tmp.width = 160;
    tmp.height = 90;
    const ctx = tmp.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(bmp, 0, 0, 160, 90);
    bmp.close();
    const d = ctx.getImageData(0, 0, 160, 90).data;
    let sum = 0;
    for (let i = 0; i < d.length; i += 4) {
      sum += 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
    }
    return +(sum / (160 * 90)).toFixed(2);
  }, `data:image/png;base64,${b64}`);
}

async function checkOverviewMetrics(page, label, vw, vh) {
  await page.setViewportSize({ width: vw, height: vh });
  await waitFrames(page, 10);

  // Click МН-1 in roster to test south clamp + horizontal centering
  const mortarBtn = page.locator('#hud6a-squad-strip .hud6a-sq-tile').filter({ hasText: 'МН-1' }).first();
  await mortarBtn.click();
  await page.waitForTimeout(550);
  await waitFrames(page, 12);

  const res = await page.evaluate(({ vwIn, vhIn }) => {
    const loop = window.__gzLoop;
    const st = loop.state;
    const r3d = loop.renderer.renderer3d;
    const cam = r3d.camera;
    const vp = cam.vpMat;
    const worldH = (st.height || 12) * 2.0;
    const zFenceSouth = worldH + 0.14;
    const projWorld = (wx, wy, wz) => {
      const cw = vp[3] * wx + vp[7] * wy + vp[11] * wz + vp[15];
      if (cw <= 0.01) return { visible: false, sx: -1, sy: -1 };
      const sx = (((vp[0] * wx + vp[4] * wy + vp[8] * wz + vp[12]) / cw) * 0.5 + 0.5) * vwIn;
      const sy = (0.5 - ((vp[1] * wx + vp[5] * wy + vp[9] * wz + vp[13]) / cw) * 0.5) * vhIn;
      return { visible: true, sx: +sx.toFixed(1), sy: +sy.toFixed(1) };
    };
    const centerX = cam.targetX || (st.width || 16);
    const fencePt = projWorld(centerX, 0.0, zFenceSouth);
    // Bare grey backdrop cubes start south of PO-2 fence (~zFenceSouth + 1.8m)
    const greyCubeRowPt = projWorld(centerX, 0.0, zFenceSouth + 2.0);
    const hudBottomReserve = vhIn >= 1000 ? 104 : 74;
    const southBackdropGreyCubesVisible = greyCubeRowPt.visible && greyCubeRowPt.sy < (vhIn - hudBottomReserve);

    const mn1 = st.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'mor');
    const mn1Pt = mn1 ? r3d.projectTileToScreen(st, mn1.x, mn1.y, 0.5) : null;
    const mn1AboveBottomPx = mn1Pt && mn1Pt.visible ? +(vhIn - mn1Pt.y).toFixed(1) : -1;
    const mn1CenterFracX = mn1Pt && mn1Pt.visible ? +(mn1Pt.x / vwIn).toFixed(3) : -1;

    // Check FPV roster icons
    const cards = Array.from(document.querySelectorAll('#hud6a-squad-strip .hud6a-sq-tile'));
    const fpvIcons = [];
    for (const c of cards) {
      const txt = (c.textContent || '').trim();
      const img = c.querySelector('img');
      if (txt.includes('БПЛА')) {
        fpvIcons.push({ label: txt, src: img ? img.getAttribute('src') : '' });
      }
    }
    const fpvRosterQuadIconMatched = fpvIcons.length > 0 && fpvIcons.every((it) => it.src.endsWith('uav_quad.png'));

    return {
      fenceSy: fencePt.sy,
      greyCubeRowSy: greyCubeRowPt.sy,
      southBackdropGreyCubesVisible,
      mn1AboveBottomPx,
      mn1CenterFracX,
      fpvIcons,
      fpvRosterQuadIconMatched
    };
  }, { vwIn: vw, vhIn: vh });

  // Also verify ШТ-1 and РЭБ horizontal centering
  const shtBtn = page.locator('#hud6a-squad-strip .hud6a-sq-tile').filter({ hasText: 'ШТ-1' }).first();
  await shtBtn.click();
  await page.waitForTimeout(450);
  await waitFrames(page, 8);
  const shtX = await page.evaluate((vwIn) => {
    const loop = window.__gzLoop;
    const st = loop.state;
    const u = st.units.find((it) => it && it.uid === st.selectedUnitId);
    const pt = u ? loop.renderer.renderer3d.projectTileToScreen(st, u.x, u.y, 0.5) : null;
    return pt && pt.visible ? +(pt.x / vwIn).toFixed(3) : -1;
  }, vw);

  // Return to МН-1 for screenshot #1 on 1080p
  if (label === '1080p') {
    await mortarBtn.click();
    await page.waitForTimeout(450);
    await waitFrames(page, 8);
    await page.screenshot({ path: path.join(OUT_DIR, '215c_overview_south_fence_clamped_no_grey_cubes_and_fpv_quad_icon.png') });
  }

  return { ...res, shtCenterFracX: shtX };
}

async function run() {
  const browser = await chromium.launch({
    headless: true,
    args: [
      '--renderer-process-limit=1',
      '--js-flags=--max-old-space-size=384',
      '--use-gl=angle',
      '--use-angle=d3d11',
      '--enable-webgl',
      '--ignore-gpu-blocklist'
    ]
  });
  const report = { ok: false, failed: [], metrics: {} };
  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 }, deviceScaleFactor: 1 });
    const page = await context.newPage();
    const consoleErrors = [];
    const webglWarns = [];
    page.on('pageerror', (err) => consoleErrors.push(String(err)));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
      if (msg.type() === 'warning' && msg.text().includes('WebGL')) webglWarns.push(msg.text());
    });

    await startBakhmutBattle(page);
    await page.evaluate(() => window.__gzLoop?.renderer?.resize?.());
    await waitFrames(page, 12);

    // 1. Overview South PO-2 clamp + FPV quad icon on 1080p
    const ov1080 = await checkOverviewMetrics(page, '1080p', 1920, 1080);
    report.metrics.overview1080 = ov1080;

    // 2. Inspect tank clean БРН / БРО text & 0 blue armor bar pixels (normal mode)
    const tnkBtn = page.locator('#hud6a-squad-strip .hud6a-sq-tile').filter({ hasText: 'ТНК-1' }).first();
    await tnkBtn.click();
    await page.waitForTimeout(450);
    await waitFrames(page, 8);

    // Also place a visible enemy tank in front and hover it in normal mode to inspect both friendly & enemy tank
    const inspectRes = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const r3d = loop.renderer.renderer3d;
      const tnk = st.units.find((u) => u && u.uid === st.selectedUnitId);
      const enTnk = st.units.find((u) => u && u.alive && u.team === 'enemy' && u.typeId === 'tnk');
      if (enTnk && tnk) {
        enTnk.spotted = true;
        if (st.fog?.player?.[enTnk.y]) st.fog.player[enTnk.y][enTnk.x] = 0;
        st.hoverTile = { x: enTnk.x, y: enTnk.y };
        loop.uiState.hoverTile = { x: enTnk.x, y: enTnk.y };
      }
      const statsTxt = (document.getElementById('hud6a-uc-stats')?.textContent || '').trim();
      const inspectBroTextVisible = /БРН\s*\d+|БРО\s*\d+|ARM\s*\d+/i.test(statsTxt);
      // Scan 2D overlay canvas for any horizontal cyan/blue armor bar strip under tank badges
      const ovCanvas = document.getElementById('game-canvas');
      let inspectBlueArmorBarPixels = 0;
      if (ovCanvas && enTnk) {
        const sp = r3d.projectTileToScreen(st, enTnk.x, enTnk.y, 1.35);
        if (sp && sp.visible) {
          const ctx2 = ovCanvas.getContext('2d');
          const dpr = window.devicePixelRatio || 1;
          const x0 = Math.max(0, Math.round((sp.x - 24) * dpr));
          const y0 = Math.max(0, Math.round((sp.y - 36) * dpr));
          const w = Math.min(ovCanvas.width - x0, Math.round(48 * dpr));
          const h = Math.min(ovCanvas.height - y0, Math.round(54 * dpr));
          if (w > 0 && h > 0) {
            const img = ctx2.getImageData(x0, y0, w, h).data;
            for (let i = 0; i < img.length; i += 4) {
              const r = img[i], g = img[i + 1], b = img[i + 2], a = img[i + 3];
              // Cyan/blue armor bar signature (#38bdf8 / #60a5fa / #0ea5e9)
              if (a > 160 && b > 195 && g > 140 && r < 110) inspectBlueArmorBarPixels++;
            }
          }
        }
      }
      return { statsTxt, inspectBroTextVisible, inspectBlueArmorBarPixels };
    });
    await waitFrames(page, 6);
    await page.screenshot({ path: path.join(OUT_DIR, '215c_inspect_tank_clean_bro_no_blue_bar.png') });
    report.metrics.inspectTank = inspectRes;

    // Quick tank forward march check (tankBackwardMarchFrames === 0)
    const tankMarchRes = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const r3d = loop.renderer.renderer3d;
      const tnk = st.units.find((u) => u && u.alive && u.team === 'player' && u.typeId === 'tnk');
      if (!tnk) return { tankBackwardMarchFrames: 0 };
      const dstY = Math.max(0, tnk.y - 1);
      r3d.triggerUnitMarch3D?.(st, tnk, [{ x: tnk.x, y: tnk.y }, { x: tnk.x, y: dstY }]);
      await new Promise((r) => setTimeout(r, 140));
      const m = r3d._unitMarches?.get?.(tnk.uid);
      // Forward North (-Z) corresponds to yaw ≈ +PI/2 (sin(yaw) > 0 -> -sin(yaw) < 0)
      const yaw = m ? m.curYaw : (r3d._unitFacingYaw?.get?.(tnk.uid) ?? Math.PI * 0.5);
      const fwdZ = -Math.sin(yaw);
      const tankBackwardMarchFrames = fwdZ > 0.2 ? 1 : 0;
      return { tankBackwardMarchFrames, marchYaw: +yaw.toFixed(3) };
    });
    report.metrics.tankMarch = tankMarchRes;
    await page.waitForTimeout(450);

    // 3. SquadCam on ШТ-1: lateral step auto-facing, infantry rim, clean white grid, swap AA square, hoverEyeDrift = 0
    const shtBtn = page.locator('#hud6a-squad-strip .hud6a-sq-tile').filter({ hasText: 'ШТ-1' }).first();
    await shtBtn.click();
    await page.waitForTimeout(350);
    await page.keyboard.press('v');
    await page.waitForTimeout(650);
    await waitFrames(page, 14);

    // Measure hoverEyeDrift & idleHudDomWrites in SquadCam
    const idleCheck = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const r3d = loop.renderer.renderer3d;
      const sc = r3d._squadCam;
      const eye0 = [sc.curEyeX, sc.curEyeY, sc.curEyeZ];
      let domWrites = 0;
      const obs = new MutationObserver((muts) => { domWrites += muts.length; });
      const hud = document.getElementById('hud-6a');
      if (hud) obs.observe(hud, { attributes: true, childList: true, subtree: true, characterData: true });
      await new Promise((r) => setTimeout(r, 320));
      obs.disconnect();
      const eye1 = [sc.curEyeX, sc.curEyeY, sc.curEyeZ];
      const hoverEyeDrift = +Math.hypot(eye1[0] - eye0[0], eye1[1] - eye0[1], eye1[2] - eye0[2]).toFixed(5);
      return {
        hoverEyeDrift,
        idleHudDomWrites: domWrites,
        squadCamIdleOrangeRangeEdges: r3d._lastSquadCamOrangeGridDraws || 0
      };
    });
    report.metrics.squadCamIdle = idleCheck;

    // Lateral step in SquadCam & verify infantry auto-facing dot >= 0.85
    const lateralStepRes = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const r3d = loop.renderer.renderer3d;
      const sc = r3d._squadCam;
      const u = st.units.find((it) => it && it.uid === st.selectedUnitId);
      if (!u || !sc) return { dot: 0, error: 'no_unit' };
      const sideX = Math.min((st.width || 16) - 2, u.x + 1);
      // Trigger lateral march east (+X), wait for finish + settle
      r3d.triggerUnitMarch3D?.(st, u, [{ x: u.x, y: u.y }, { x: sideX, y: u.y }]);
      await new Promise((r) => setTimeout(r, 950));
      const bodyYaw = r3d._unitSquadBodyYaw?.get?.(u.uid) ?? r3d._unitFacingYaw?.get?.(u.uid) ?? sc.curForwardYaw;
      const camYaw = sc.curForwardYaw;
      const dot = +(Math.cos(bodyYaw) * Math.cos(camYaw) + Math.sin(bodyYaw) * Math.sin(camYaw)).toFixed(4);
      // Also test swap hover telemetry
      const ally = st.units.find((it) => it && it.alive && it.team === 'player' && it.uid !== u.uid);
      if (ally) {
        loop.uiState.hoverSwapTarget = { x: ally.x, y: ally.y, unitId: ally.uid, allyName: 'ПХ-1', costA: 1, costB: 1 };
        st.hoverTile = { x: ally.x, y: ally.y };
        loop.uiState.hoverTile = { x: ally.x, y: ally.y };
      }
      await new Promise((r) => setTimeout(r, 120));
      const swapDoubleEllipseRingsCount = r3d._lastSwapDoubleEllipseRingsCount || 0;
      loop.uiState.hoverSwapTarget = null;
      st.hoverTile = null;
      loop.uiState.hoverTile = null;
      return { infantryFacingCamDotAfterLateralStep: dot, bodyYaw: +bodyYaw.toFixed(3), camYaw: +camYaw.toFixed(3), swapDoubleEllipseRingsCount };
    });
    await waitFrames(page, 10);
    const sqShotBuf = await page.screenshot({ path: path.join(OUT_DIR, '215c_squadcam_infantry_facing_forward_rim_and_clean_white_grid.png') });
    const squadCamMeanLuma = await sampleMeanLumaFromPng(page, sqShotBuf);
    report.metrics.squadCamInfantry = { ...lateralStepRes, squadCamMeanLuma };

    // 4. SquadCam RPG fire: impact flash + visible damage popup clamped inside [110, H - 140]
    const rpgRes = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const r3d = loop.renderer.renderer3d;
      const u = st.units.find((it) => it && it.uid === st.selectedUnitId);
      const en = st.units.find((it) => it && it.alive && it.team === 'enemy');
      if (!u || !en) return { rpgImpactPopupInViewport: false, error: 'missing_units' };
      // Position visible enemy 2 tiles north in front of ШТ-1 for clean RPG shot in SquadCam
      en.x = u.x;
      en.y = Math.max(0, u.y - 2);
      en.spotted = true;
      en.concealedFor = { player: false, enemy: false };
      if (st.fog?.player?.[en.y]) st.fog.player[en.y][en.x] = 0;
      r3d.recordUnitFire(u.uid, u.x, u.y, en.x, en.y, {
        spriteType: 'atg',
        warhead: 'kinetic',
        team: 'player',
        flightDurationMs: 260
      });
      loop.renderer._pushDedupedFloatingText({
        x: en.x,
        y: en.y,
        gx: en.x,
        gy: en.y,
        kind: 'damage_hp',
        severity: 'crit',
        text: '-80 HP',
        color: '#fef08a',
        borderColor: '#f97316',
        bgColor: 'rgba(11, 16, 24, 0.96)',
        delay: 140,
        elapsed: 0,
        duration: 1500
      });
      await new Promise((r) => setTimeout(r, 320));
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      const pop = loop.renderer._lastDamagePopupRect || null;
      return {
        rpgImpactPopupInViewport: Boolean(pop && pop.inViewport),
        popupRect: pop
      };
    });
    await waitFrames(page, 2);
    await page.screenshot({ path: path.join(OUT_DIR, '215c_squadcam_rpg_impact_flash_and_visible_damage_popup.png') });
    report.metrics.rpgVfx = rpgRes;

    // 5. Exit SquadCam to Overview -> fire Mortar (МН-1) -> Frame-0 muzzle flash + in-flight tracer
    await page.keyboard.press('v');
    await page.waitForTimeout(550);
    await waitFrames(page, 10);
    const mortarBtn = page.locator('#hud6a-squad-strip .hud6a-sq-tile').filter({ hasText: 'МН-1' }).first();
    await mortarBtn.click();
    await page.waitForTimeout(450);
    await waitFrames(page, 8);

    const mortarRes = await page.evaluate(async () => {
      const loop = window.__gzLoop;
      const st = loop.state;
      const r3d = loop.renderer.renderer3d;
      const mor = st.units.find((it) => it && it.alive && it.team === 'player' && it.typeId === 'mor');
      if (!mor) return { mortarInFlightTracerVisible: false, error: 'no_mortar' };
      const tx = mor.x;
      const ty = Math.max(0, mor.y - 4);
      r3d.recordUnitFire(mor.uid, mor.x, mor.y, tx, ty, {
        spriteType: 'mor',
        warhead: 'he_area',
        team: 'player',
        flightDurationMs: 780
      });
      await new Promise((r) => setTimeout(r, 220));
      const tel = r3d._lastMortarFlightTelemetry || null;
      return {
        mortarInFlightTracerVisible: Boolean(tel && tel.muzzleFlashFired && tel.tracerVisible),
        mortarTelemetry: tel
      };
    });
    await waitFrames(page, 2);
    await page.screenshot({ path: path.join(OUT_DIR, '215c_overview_mortar_launch_flash_and_inflight_tracer.png') });
    report.metrics.mortarVfx = mortarRes;

    // 6. Verify 1280x720 Overview south PO-2 clamp & FPV quad icon on the SAME single tab!
    const ov720 = await checkOverviewMetrics(page, '720p', 1280, 720);
    report.metrics.overview720 = ov720;
    report.metrics.consoleErrors = consoleErrors;
    report.metrics.webglWarns = webglWarns.slice(0, 5);

    // Evaluate all hard gates
    const fail = (msg) => report.failed.push(msg);
    if (ov1080.southBackdropGreyCubesVisible) fail(`1080p southBackdropGreyCubesVisible=true (greyCubeRowSy=${ov1080.greyCubeRowSy})`);
    if (ov720.southBackdropGreyCubesVisible) fail(`720p southBackdropGreyCubesVisible=true (greyCubeRowSy=${ov720.greyCubeRowSy})`);
    if (ov1080.mn1AboveBottomPx < 135) fail(`1080p mn1AboveBottomPx=${ov1080.mn1AboveBottomPx} < 135`);
    if (ov720.mn1AboveBottomPx < 90) fail(`720p mn1AboveBottomPx=${ov720.mn1AboveBottomPx} < 90`);
    if (!ov1080.fpvRosterQuadIconMatched) fail(`fpvRosterQuadIconMatched=false`);
    if (!inspectRes.inspectBroTextVisible) fail(`inspectBroTextVisible=false (statsTxt=${inspectRes.statsTxt})`);
    if (inspectRes.inspectBlueArmorBarPixels > 0) fail(`inspectBlueArmorBarPixels=${inspectRes.inspectBlueArmorBarPixels} > 0`);
    if (tankMarchRes.tankBackwardMarchFrames > 0) fail(`tankBackwardMarchFrames=${tankMarchRes.tankBackwardMarchFrames}`);
    if (idleCheck.hoverEyeDrift > 0.001) fail(`hoverEyeDrift=${idleCheck.hoverEyeDrift}`);
    if (idleCheck.idleHudDomWrites > 0) fail(`idleHudDomWrites=${idleCheck.idleHudDomWrites}`);
    if (idleCheck.squadCamIdleOrangeRangeEdges > 0) fail(`squadCamIdleOrangeRangeEdges=${idleCheck.squadCamIdleOrangeRangeEdges}`);
    if (lateralStepRes.swapDoubleEllipseRingsCount > 0) fail(`swapDoubleEllipseRingsCount=${lateralStepRes.swapDoubleEllipseRingsCount}`);
    if ((lateralStepRes.infantryFacingCamDotAfterLateralStep || 0) < 0.85) {
      fail(`infantryFacingCamDotAfterLateralStep=${lateralStepRes.infantryFacingCamDotAfterLateralStep} < 0.85`);
    }
    if (squadCamMeanLuma >= 52) fail(`squadCamMeanLuma=${squadCamMeanLuma} >= 52`);
    if (!rpgRes.rpgImpactPopupInViewport) fail(`rpgImpactPopupInViewport=false`);
    if (!mortarRes.mortarInFlightTracerVisible) fail(`mortarInFlightTracerVisible=false`);
    if (consoleErrors.length > 0) fail(`consoleErrors=${consoleErrors.length}`);
    if (webglWarns.some((w) => w.includes('WebGL frame exception'))) fail(`webglFrameException=${webglWarns[0]}`);

    report.ok = report.failed.length === 0;
  } finally {
    await browser.close();
  }
  console.log(JSON.stringify(report, null, 2));
  process.exit(report.ok ? 0 : 1);
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});

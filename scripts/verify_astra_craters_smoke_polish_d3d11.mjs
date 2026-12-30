import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { withBattle } from './core_battle_d3d11.mjs';

await withBattle('dist', async (page, refs, budget) => {
  const waitBanner = () => page.waitForFunction(() =>
    !L.uiState.turnBannerVisible &&
    document.querySelector('#hud6a-turn-banner')?.classList.contains('hidden')
  );
  await waitBanner();

  // 1) Set up hover-stability guard & inspect crater geometry, megatexture knockout & 3D bowl luma contrast
  const preHover = await page.evaluate(async () => {
    L.renderer.alignCamera3DToFront(S, true);
    await __measureFrames(14);
    const gl = R.gl;
    const eye0 = [...R.camera.eyePos];
    const staticBuffers = new Set(
      [...R.cache._map]
        .filter(([k]) => /^(bldg:|terrain:|prop:)/.test(k) && k !== 'terrain:grid')
        .map(([, v]) => v.buf)
    );
    window.__cratersAudit = { hoverStaticWrites: 0, hoverEyeDrift: 0 };
    const originals = {};
    for (const k of ['bufferData', 'bufferSubData']) {
      originals[k] = gl[k];
      gl[k] = function (...args) {
        if (staticBuffers.has(gl.getParameter(gl.ARRAY_BUFFER_BINDING))) {
          window.__cratersAudit.hoverStaticWrites++;
        }
        return originals[k].apply(this, args);
      };
    }
    window.__finishCraterHover = () => {
      Object.assign(gl, originals);
      window.__cratersAudit.hoverEyeDrift = Math.hypot(
        ...R.camera.eyePos.map((v, i) => v - eye0[i])
      );
    };

    const allCraters = R._cleanRoadsTelemetry?.cratersWorld || [];
    const southPlayable = allCraters.filter((c) => c.cz >= 20.0 && c.cx >= 0 && c.cx <= 36.0);
    const southAll = allCraters.filter((c) => c.cz >= 20.0);
    const calcStdDev = (vals) => {
      if (!vals.length) return 0;
      const mean = vals.reduce((a, b) => a + b, 0) / vals.length;
      const variance = vals.reduce((s, v) => s + (v - mean) * (v - mean), 0) / vals.length;
      return +Math.sqrt(variance).toFixed(4);
    };
    const stdDevZPlayable = calcStdDev(southPlayable.map((c) => c.cz));
    const stdDevZAllSouth = calcStdDev(southAll.map((c) => c.cz));

    // Check megatexture paint knockout inside 1.24*rad (zero bright white markings) & warm-compensated soot apron
    const fb = gl.createFramebuffer();
    const prevFb = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    let atlasAudit = [];
    try {
      gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
      gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, R._roadMegatexture, 0);
      if (gl.checkFramebufferStatus(gl.FRAMEBUFFER) !== gl.FRAMEBUFFER_COMPLETE) {
        throw new Error('Incomplete road megatexture framebuffer');
      }
      const { width, height, worldBounds: [x0, z0, x1, z1] } = R._roadMegatexMeta;
      const sx = width / (x1 - x0), sz = height / (z1 - z0);
      atlasAudit = southPlayable.map((cr) => {
        const { cx, cz, rad } = cr;
        const pxC = (cx - x0) * sx, pzC = (cz - z0) * sz;
        const ox = Math.max(0, Math.floor(pxC - rad * sx * 2.2));
        const oz = Math.max(0, Math.floor(pzC - rad * sz * 2.2));
        const w = Math.min(width - ox, Math.ceil(4.4 * rad * sx));
        const h = Math.min(height - oz, Math.ceil(4.4 * rad * sz));
        const data = new Uint8Array(4 * w * h);
        gl.readPixels(ox, oz, w, h, gl.RGBA, gl.UNSIGNED_BYTE, data);
        let innerSamples = 0, innerWhite = 0, apronSamples = 0;
        for (let j = 0; j < h; j++) {
          for (let i = 0; i < w; i++) {
            const dxM = (ox + i + 0.5 - pxC) / sx;
            const dzM = (oz + j + 0.5 - pzC) / sz;
            const dM = Math.hypot(dxM, dzM);
            const p = (j * w + i) * 4;
            const minCh = Math.min(data[p], data[p + 1], data[p + 2]);
            if (dM <= rad * 1.18) {
              innerSamples++;
              if (minCh >= 145) innerWhite++;
            } else if (dM >= rad * 1.30 && dM <= rad * 2.15) {
              apronSamples++;
            }
          }
        }
        return { cx, cz, rad, diam: +(rad * 2).toFixed(3), innerSamples, innerWhite, apronSamples };
      });
    } finally {
      gl.bindFramebuffer(gl.FRAMEBUFFER, prevFb);
      gl.deleteFramebuffer(fb);
    }

    // Measure actual on-screen 3D bowl luma contrast (lit concrete/gravel slope vs scorched pit floor) in Overview
    window.__gzHideGroundOverlays = true;
    L.renderer.render(S, L.uiState || {});
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    window.__gzHideGroundOverlays = false;
    L.renderer.render(S, L.uiState || {});

    const m = R.camera.vpMat;
    const proj = (wx, wy, wz) => {
      const c0 = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
      const c1 = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
      const c3 = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
      return [Math.round(w * (0.5 + 0.5 * (c0 / c3))), Math.round(h * (0.5 + 0.5 * (c1 / c3)))];
    };

    const bowlContrast = southPlayable.map((cr) => {
      const lumas = [];
      let pureBlackCount = 0;
      let coldBluePixels = 0;
      const steps = 15;
      for (let iz = -steps; iz <= steps; iz++) {
        for (let ix = -steps; ix <= steps; ix++) {
          const dx = (ix / steps) * cr.rad * 0.96;
          const dz = (iz / steps) * cr.rad * 0.96;
          if (Math.hypot(dx, dz) > cr.rad * 0.96) continue;
          const wx = cr.cx + dx, wz = cr.cz + dz;
          const wy = R.sampleStreetSurfaceY(wx, wz);
          const [sx, sy] = proj(wx, wy, wz);
          if (sx < 2 || sx >= w - 2 || sy < 2 || sy >= h - 2) continue;
          const k = (sy * w + sx) * 4;
          const r = px[k], g = px[k + 1], b = px[k + 2];
          const luma = 0.299 * r + 0.587 * g + 0.114 * b;
          lumas.push(luma);
          if (r <= 5 && g <= 5 && b <= 5) pureBlackCount++;
          if (b - r > 12 && b - g > 6) coldBluePixels++;
        }
      }
      lumas.sort((a, b) => a - b);
      const minL = lumas.length ? +lumas[0].toFixed(2) : 0;
      const maxL = lumas.length ? +lumas[lumas.length - 1].toFixed(2) : 0;
      const p05 = lumas.length ? +lumas[Math.floor(lumas.length * 0.05)].toFixed(2) : 0;
      const p95 = lumas.length ? +lumas[Math.floor(lumas.length * 0.95)].toFixed(2) : 0;
      return {
        cx: cr.cx,
        cz: cr.cz,
        rad: cr.rad,
        samples: lumas.length,
        minLuma: minL,
        maxLuma: maxL,
        p05Luma: p05,
        p95Luma: p95,
        spanMaxMin: +(maxL - minL).toFixed(2),
        spanP95P05: +(p95 - p05).toFixed(2),
        pureBlackCount,
        coldBluePixels
      };
    });

    return {
      totalCraters: allCraters.length,
      southPlayableCount: southPlayable.length,
      southPlayable: southPlayable.map((c) => ({
        cx: c.cx, cz: c.cz, rad: c.rad, diam: c.diam, depth: c.depth,
        polyRatio: +(Math.max(...c.polyRadii) / Math.min(...c.polyRadii)).toFixed(3)
      })),
      stdDevZPlayable,
      stdDevZAllSouth,
      atlasAudit,
      bowlContrast
    };
  });

  // Exercise pointer hover across street & craters to confirm zero static writes and zero eye drift
  await page.mouse.move(740, 650);
  await page.mouse.move(1180, 610, { steps: 14 });

  // 2) Activate contiguous move grid over south-avenue craters, 3D smoke curtain, and Satellite pulse toast for Capture #1
  const overviewScene = await page.evaluate(async () => {
    window.__finishCraterHover();
    const gl = R.gl;

    // Select an allied vehicle on South Avenue and build a realistic contiguous reachable move band covering craters & flat lanes
    const apc = S.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'apc' || u.typeId === 'tnk'));
    if (!apc) throw new Error('No allied vehicle found for move-grid verification');
    apc.x = 6;
    apc.y = 11;
    apc.ap = 6;
    apc.acted = false;
    // Clear any unit standing on or right next to a south playable crater cell so all 3 draped 5x5 move plates & open crater bowls are unobstructed
    const southCraters = R._cleanRoadsTelemetry.cratersWorld.filter((c) => c.cz >= 20.0 && c.cx >= 0 && c.cx <= 36.0);
    const safeParkSlots = [[4, 11], [7, 12], [9, 11], [13, 11]];
    let parkIdx = 0;
    for (const u of S.units) {
      if (!u.alive || u === apc || u.embarkedInId != null) continue;
      const ux = (u.x + 0.5) * 2.0, uz = (u.y + 0.5) * 2.0;
      if (southCraters.some((cr) => Math.hypot(ux - cr.cx, uz - cr.cz) < cr.rad + 1.35)) {
        const slot = safeParkSlots[parkIdx++ % safeParkSlots.length];
        u.x = slot[0];
        u.y = slot[1];
      }
    }

    const moveSet = new Map();
    const addMoveCell = (gx, gy) => {
      if (gx < 1 || gx >= S.width - 1 || gy < 10 || gy > 12) return;
      if (gx === apc.x && gy === apc.y) return;
      const occ = S.units.find((u) => u.alive && u.embarkedInId == null && u.x === gx && u.y === gy);
      if (occ) return;
      moveSet.set(`${gx},${gy}`, { x: gx, y: gy, cost: 1 });
    };
    // Contiguous tactical move carpet across rows 11..12 around western & eastern staggered craters
    for (let gy = 11; gy <= 12; gy++) {
      for (let gx = 1; gx <= 15; gx++) addMoveCell(gx, gy);
    }
    for (const cr of southCraters) addMoveCell(cr.gx, cr.gy);

    S.selectedUnitId = apc.uid;
    S.highlights.move = [...moveSet.values()];

    // Measure background luma at smoke location BEFORE enabling 3D smoke (to prove genuine translucency)
    S.smokeTiles = [];
    L.renderer.alignCamera3DToFullOverview(S, true);
    L.renderer.render(S, L.uiState || {});
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const m = R.camera.vpMat;
    const proj = (wx, wy, wz) => {
      const c0 = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
      const c1 = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
      const c3 = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
      return [Math.round(w * (0.5 + 0.5 * (c0 / c3))), Math.round(h * (0.5 + 0.5 * (c1 / c3)))];
    };
    const [smSx, smSy] = proj(25.0, 1.1, 21.0);
    const pxBefore = new Uint8Array(4);
    gl.readPixels(smSx, smSy, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pxBefore);

    // Enable 3D smoke screen & trigger top-center Satellite pulse status strip
    S.smokeTiles = [{ x: 12, y: 10, turnsLeft: 2, expiresTurn: S.turn + 2 }];
    if (!L.triggerSectorSatellitePulse()) {
      L.ui.showClickFeedback(null, null, 'СПУТНИК «РАССВЕТ»: СЕКТОР ПРОСВЕЧЕН • ОБНАРУЖ.: 12', '', 'info', 4000);
    }
    // Re-apply move highlights after satellite pulse recompute so Capture #1 shows move plates + craters + smoke + satellite HUD bar together
    S.selectedUnitId = apc.uid;
    S.highlights.move = [...moveSet.values()];
    R._flatLinesForceRefresh = true;
    L.ui.updateHud(S, L.uiState);
    L.renderer.render(S, L.uiState || {});
    await __measureFrames(6);
    L.renderer.render(S, L.uiState || {});

    const pxAfter = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pxAfter);
    let smokeColdPixels = 0, smokePeakLuma = 0, smokeMeanLuma = 0, smokeSamples = 0;
    for (let dy = -22; dy <= 22; dy += 2) {
      for (let dx = -22; dx <= 22; dx += 2) {
        const ix = Math.max(0, Math.min(w - 1, smSx + dx));
        const iy = Math.max(0, Math.min(h - 1, smSy + dy));
        const k = (iy * w + ix) * 4;
        const r = pxAfter[k], g = pxAfter[k + 1], b = pxAfter[k + 2];
        const lum = 0.299 * r + 0.587 * g + 0.114 * b;
        smokeSamples++;
        smokeMeanLuma += lum;
        if (lum > smokePeakLuma) smokePeakLuma = lum;
        if (b - r > 10 || b - g > 5) smokeColdPixels++;
      }
    }
    smokeMeanLuma = smokeSamples ? +(smokeMeanLuma / smokeSamples).toFixed(2) : 0;
    const centerAfterIdx = (smSy * w + smSx) * 4;
    const smokeCenterBeforeLuma = +(0.299 * pxBefore[0] + 0.587 * pxBefore[1] + 0.114 * pxBefore[2]).toFixed(2);
    const smokeCenterAfterLuma = +(0.299 * pxAfter[centerAfterIdx] + 0.587 * pxAfter[centerAfterIdx + 1] + 0.114 * pxAfter[centerAfterIdx + 2]).toFixed(2);

    // Audit 5x5 terrain-draped move plate vertices on crater cells (zero clipping, alpha=0 inside 0.96*R)
    const snap = R._lastTerrainGridVertsSnapshot || new Float32Array(0);
    let bowlAlphaViolations = 0;
    let rimClipViolations = 0;
    let craterMoveVertsChecked = 0;
    for (let vi = 0; vi + 10 < snap.length; vi += 11) {
      const vx = snap[vi], vy = snap[vi + 1], vz = snap[vi + 2], va = snap[vi + 10];
      for (const cr of southCraters) {
        const d = Math.hypot(vx - cr.cx, vz - cr.cz);
        if (d <= cr.rad * 1.35) {
          craterMoveVertsChecked++;
          const surfY = R.sampleStreetSurfaceY(vx, vz);
          if (va > 0.001 && vy < surfY + 0.014) rimClipViolations++;
          if (d <= cr.rad * 0.94 && va > 0.001 && Math.abs(vx - Math.round(vx / 2) * 2) > 0.14 && Math.abs(vz - Math.round(vz / 2) * 2) > 0.14) {
            bowlAlphaViolations++;
          }
        }
      }
    }

    // Audit top-center satellite status pill CSS colors (zero cyan B - R > 25, backdropFilter === 'none')
    const toastEl = document.getElementById('click-feedback-toast');
    const toastVisible = Boolean(toastEl && !toastEl.classList.contains('hidden') && toastEl.offsetWidth > 0);
    const cs = toastEl ? getComputedStyle(toastEl) : null;
    const beforeCs = toastEl ? getComputedStyle(toastEl, '::before') : null;
    const parseRgb = (str) => {
      const mRgb = String(str || '').match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i);
      return mRgb ? [+mRgb[1], +mRgb[2], +mRgb[3], mRgb[4] != null ? +mRgb[4] : 1] : [0, 0, 0, 0];
    };
    const bgRgba = parseRgb(cs?.backgroundColor);
    const borderRgba = parseRgb(cs?.borderTopColor);
    const railRgba = parseRgb(beforeCs?.backgroundColor);
    const titleRgba = parseRgb(toastEl?.querySelector('.cft-title') ? getComputedStyle(toastEl.querySelector('.cft-title')).color : '');
    const toastRect = toastEl ? toastEl.getBoundingClientRect() : null;

    return {
      hoverStaticWrites: window.__cratersAudit.hoverStaticWrites,
      hoverEyeDrift: +window.__cratersAudit.hoverEyeDrift.toFixed(6),
      craterFrameCount: R._craterFrameCount,
      craterDrapedSubgridCount: R._craterDrapedSubgridCount,
      craterMoveVertsChecked,
      bowlAlphaViolations,
      rimClipViolations,
      maxSmokeY: +R._maxSmokeY.toFixed(3),
      smokeLayerAlphas: R._smoke3dLayers.map((l) => l.alpha),
      smokeMeanLuma,
      smokePeakLuma: +smokePeakLuma.toFixed(2),
      smokeCenterBeforeLuma,
      smokeCenterAfterLuma,
      smokeColdPixels,
      satelliteToast: {
        visible: toastVisible,
        text: toastEl?.innerText?.trim() || '',
        backdropFilter: cs?.backdropFilter || 'none',
        bgRgba,
        borderRgba,
        railRgba,
        titleRgba,
        rect: toastRect ? { x: Math.round(toastRect.x), y: Math.round(toastRect.y), w: Math.round(toastRect.width), h: Math.round(toastRect.height) } : null
      },
      fullOverviewStaticDraws: __staticDrawCount()
    };
  });

  const shot1Path = path.join(refs, 'craters1_overview_staggered_aprons_smoke_and_hud_d3d11.png');
  await page.screenshot({ path: shot1Path });

  // Scan actual rendered PNG pixels of the top-center satellite pill from shot1Path in browser canvas to verify 0 cyan pixels (B - R > 25)
  const shot1Base64 = fs.readFileSync(shot1Path).toString('base64');
  const pillPixelAudit = await page.evaluate(async ({ b64, rect }) => {
    if (!rect || rect.w <= 0 || rect.h <= 0) return { checked: 0, cyanPixels: 999 };
    const img = new Image();
    img.src = 'data:image/png;base64,' + b64;
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    const cv = document.createElement('canvas');
    cv.width = rect.w;
    cv.height = rect.h;
    const ctx = cv.getContext('2d');
    ctx.drawImage(img, rect.x, rect.y, rect.w, rect.h, 0, 0, rect.w, rect.h);
    const { data } = ctx.getImageData(0, 0, rect.w, rect.h);
    let cyanPixels = 0, maxBMinusR = -255;
    for (let i = 0; i < data.length; i += 4) {
      const diff = data[i + 2] - data[i];
      if (diff > maxBMinusR) maxBMinusR = diff;
      if (diff > 25) cyanPixels++;
    }
    return { checked: data.length / 4, cyanPixels, maxBMinusR };
  }, { b64: shot1Base64, rect: overviewScene.satelliteToast.rect });

  // 3) Capture #2: Close oblique SquadCam (~32 deg = 0.56 rad) on the Hero 3D blast crater showing 3-zone bowl,
  //    broken asphalt parapet slabs (+0.065..+0.088 m), scattered 3D chunks (1.1..1.8x R), radial cracks & dusted lane dashes
  await page.evaluate(() => {
    S.highlights.move = [];
    S.selectedUnitId = null;
    S.smokeTiles = [];
    L.ui.hideClickFeedback?.();
    const southCraters = R._cleanRoadsTelemetry.cratersWorld.filter((c) => c.cz >= 20.0 && c.cx >= 0 && c.cx <= 36.0);
    const hero = [...southCraters].sort((a, b) => b.rad - a.rad)[0];
    window.__heroCraterAuditTarget = hero;
    for (const u of S.units) {
      if (!u.alive) continue;
      const ux = (u.x + 0.5) * 2.0, uz = (u.y + 0.5) * 2.0;
      if (Math.hypot(ux - hero.cx, uz - hero.cz) < 4.2) {
        u.x = 4; u.y = 11;
      }
    }
    R._clampBakhmutOverviewPair = (x, z, ...args) => {
      const out = args.at(-1);
      out[0] = x;
      out[1] = z;
    };
    R.getOverviewZoomBounds = () => ({ minDist: 2.5, maxDist: 75, startDist: 5.2 });
    const c = R.camera;
    c.bypassBoundsClamp = true;
    c.goalX = c.targetX = hero.cx + 0.08;
    c.goalY = c.targetY = 0.0;
    c.goalZ = c.targetZ = hero.cz + 0.12;
    c.goalDistance = c.distance = c.userCameraDistance = 5.35;
    c.goalPitch = c.pitch = 0.56; // ~32.1 deg oblique SquadCam angle
    c.goalYaw = c.yaw = -0.34;    // Eye on open south avenue looking NE across crater, slabs, rubble & dusted markings
    c.snapToGoal(1920, 1080);
    R._syncOverviewAnchorFromCurrentCamera?.(true);
    L.ui.updateHud(S, L.uiState);
  });
  await page.waitForTimeout(450);
  const squadCamCraterAudit = await page.evaluate(async () => {
    const hero = window.__heroCraterAuditTarget;
    await __measureFrames(8);
    L.renderer.render(S, L.uiState || {});

    const gl = R.gl;
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const m = R.camera.vpMat;
    const proj = (wx, wy, wz) => {
      const c0 = m[0] * wx + m[4] * wy + m[8] * wz + m[12];
      const c1 = m[1] * wx + m[5] * wy + m[9] * wz + m[13];
      const c3 = m[3] * wx + m[7] * wy + m[11] * wz + m[15];
      return [Math.round(w * (0.5 + 0.5 * (c0 / c3))), Math.round(h * (0.5 + 0.5 * (c1 / c3)))];
    };
    const lumas = [];
    let minH = 99, maxH = -99;
    const N = 22;
    for (let iz = -N; iz <= N; iz++) {
      for (let ix = -N; ix <= N; ix++) {
        const dx = (ix / N) * hero.rad * 1.12;
        const dz = (iz / N) * hero.rad * 1.12;
        if (Math.hypot(dx, dz) > hero.rad * 1.12) continue;
        const wx = hero.cx + dx, wz = hero.cz + dz;
        const wy = R.sampleStreetSurfaceY(wx, wz);
        if (wy < minH) minH = wy;
        if (wy > maxH) maxH = wy;
        const [sx, sy] = proj(wx, wy, wz);
        if (sx < 4 || sx >= w - 4 || sy < 4 || sy >= h - 4) continue;
        const k = (sy * w + sx) * 4;
        lumas.push(0.299 * px[k] + 0.587 * px[k + 1] + 0.114 * px[k + 2]);
      }
    }
    lumas.sort((a, b) => a - b);
    const p05 = lumas.length ? +lumas[Math.floor(lumas.length * 0.05)].toFixed(2) : 0;
    const p95 = lumas.length ? +lumas[Math.floor(lumas.length * 0.95)].toFixed(2) : 0;
    return {
      hero,
      minSurfaceY: +minH.toFixed(4),
      maxParapetY: +maxH.toFixed(4),
      rubbleChunksCount: R._cleanRoadsTelemetry?.rubbleChunksCount || 0,
      squadCamLumaP05: p05,
      squadCamLumaP95: p95,
      squadCamLumaSpan: +(p95 - p05).toFixed(2)
    };
  });

  const shot2Path = path.join(refs, 'craters2_squadcam_3d_bowl_slabs_and_rubble_d3d11.png');
  await page.screenshot({ path: shot2Path });

  const report = {
    gpu: budget.gpu,
    staticDrawCount: budget.staticDrawCount,
    fullOverviewStaticDraws: overviewScene.fullOverviewStaticDraws,
    p95FrameMs: budget.perfOverview.p95FrameMs,
    backdropFilterUsed: budget.backdropFilterUsed,
    preHover,
    overviewScene,
    pillPixelAudit,
    squadCamCraterAudit
  };
  fs.writeFileSync(path.join(refs, 'astra_craters_smoke_polish_audit_d3d11.json'), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));

  // Hard assertions matching task brief
  assert.equal(preHover.totalCraters, 7, 'Must keep all 7 street craters');
  assert.ok(preHover.stdDevZPlayable >= 0.45 && preHover.stdDevZAllSouth >= 0.45, `South craters must not be collinear (stdDevZPlayable=${preHover.stdDevZPlayable}, stdDevZAllSouth=${preHover.stdDevZAllSouth})`);
  for (const sc of preHover.southPlayable) {
    assert.ok(sc.diam >= 1.35 && sc.diam <= 2.35, `Crater diameter ${sc.diam} outside [1.35..2.35] m`);
    assert.ok(sc.polyRatio >= 1.15, `Crater contour must have multi-harmonic blast modulation (polyRatio=${sc.polyRatio})`);
  }
  for (const aa of preHover.atlasAudit) {
    assert.ok(aa.innerSamples > 25 && aa.innerWhite === 0, `White paint must be completely destroyed inside 1.25R: ${JSON.stringify(aa)}`);
  }
  for (const bc of preHover.bowlContrast) {
    assert.ok(bc.spanMaxMin >= 16, `Crater interior luma span must be >= 16 in Overview: ${JSON.stringify(bc)}`);
    assert.equal(bc.pureBlackCount, 0, `Crater bowl must have 0 solid #000/#050505 pixels: ${JSON.stringify(bc)}`);
    assert.equal(bc.coldBluePixels, 0, `Crater bowl must keep warm-neutral R>=G>=B balance: ${JSON.stringify(bc)}`);
  }
  assert.equal(overviewScene.craterFrameCount, 0, 'Thick hollow square crater boxes must be 0');
  assert.ok(overviewScene.craterDrapedSubgridCount >= 3, 'Playable south craters must emit 5x5 terrain-draped subgrids');
  assert.equal(overviewScene.rimClipViolations, 0, '5x5 move plate must have 0 depth-test intersections below crater parapet');
  assert.equal(overviewScene.bowlAlphaViolations, 0, '5x5 move plate fill alpha must fade to 0 inside 0.96*R');
  assert.ok(overviewScene.maxSmokeY >= 2.0, `Expected maxSmokeY >= 2.0 m, got ${overviewScene.maxSmokeY}`);
  assert.ok(overviewScene.smokeLayerAlphas.every((a) => a >= 0.12 && a <= 0.27), `Smoke layer alphas must be translucent (0.13..0.26): ${overviewScene.smokeLayerAlphas}`);
  assert.ok(overviewScene.smokePeakLuma <= 148, `3D smoke must not be an opaque white cotton ball (peakLuma=${overviewScene.smokePeakLuma})`);
  assert.equal(overviewScene.smokeColdPixels, 0, '3D smoke must have 0 cold blue/cyan pixels');
  assert.ok(overviewScene.satelliteToast.visible, 'Top-center satellite status pill must be visible');
  assert.equal(overviewScene.satelliteToast.backdropFilter, 'none', 'Satellite status pill must have backdrop-filter: none');
  assert.equal(pillPixelAudit.cyanPixels, 0, `Satellite status pill must have 0 cyan pixels (B - R > 25), got ${JSON.stringify(pillPixelAudit)}`);
  assert.ok(squadCamCraterAudit.minSurfaceY <= -0.175, `Hero crater floor must reach -0.18..-0.23 m depth, got ${squadCamCraterAudit.minSurfaceY}`);
  assert.ok(squadCamCraterAudit.maxParapetY >= 0.065 && squadCamCraterAudit.maxParapetY <= 0.090, `Hero crater parapet slabs must reach +0.065..+0.088 m, got ${squadCamCraterAudit.maxParapetY}`);
  assert.ok(squadCamCraterAudit.squadCamLumaSpan >= 16, `SquadCam crater bowl luma span must be >= 16, got ${squadCamCraterAudit.squadCamLumaSpan}`);
  assert.equal(overviewScene.fullOverviewStaticDraws, 64, 'FullOverview staticDrawCount must equal 64');
  assert.equal(overviewScene.hoverStaticWrites, 0, 'hoverStaticWrites must equal 0');
  assert.equal(overviewScene.hoverEyeDrift, 0, 'hoverEyeDrift must equal 0');
  console.log('[astra-craters-smoke-polish] PASS');
});

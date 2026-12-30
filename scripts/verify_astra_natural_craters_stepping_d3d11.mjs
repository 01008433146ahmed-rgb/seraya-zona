import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { withBattle } from './core_battle_d3d11.mjs';

await withBattle('dist', async (page, refs, budget) => {
  const shot = (name) => page.screenshot({ path: path.join(refs, name) });
  await page.waitForFunction(() =>
    !L.uiState.turnBannerVisible &&
    document.querySelector('#hud6a-turn-banner')?.classList.contains('hidden')
  );

  // ── 1) Hover stability guard (0 static VBO writes, 0 eye drift) & crater telemetry audit ──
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
    let hoverStaticWrites = 0;
    const saved = {};
    for (const k of ['bufferData', 'bufferSubData']) {
      saved[k] = gl[k];
      gl[k] = function (...args) {
        if (staticBuffers.has(gl.getParameter(gl.ARRAY_BUFFER_BINDING))) hoverStaticWrites++;
        return saved[k].apply(this, args);
      };
    }
    window.__finishNatCraterHover = () => {
      Object.assign(gl, saved);
      return {
        hoverStaticWrites,
        hoverEyeDrift: +Math.hypot(...R.camera.eyePos.map((v, i) => v - eye0[i])).toFixed(6)
      };
    };

    const craters = R._cleanRoadsTelemetry?.cratersWorld || [];
    const playableBlocks = R._buildings.filter((b) => !b.isOutskirts);
    let totalStaticVerts = 0;
    for (const b of playableBlocks) totalStaticVerts += (b.fullBuf?.count || 0);
    for (const k of [
      'terrain:cleanStreets',
      'terrain:bldgPlinths',
      'terrain:instancedRubble',
      'terrain:outskirts76m',
      'terrain:outskirtsCuttableFull',
      'terrain:outskirtsCuttablePlinth',
      'terrain:solidObstacles',
      'terrain:streetPoles',
      'terrain:po2Fence',
      'prop:streetWires',
      'prop:streetProps256a'
    ]) {
      totalStaticVerts += (R.cache?._map?.get(k)?.count || 0);
    }
    return {
      totalStaticVerts,
      totalCraters: craters.length,
      craters: craters.map((c) => ({
        gx: c.gx,
        gy: c.gy,
        cx: c.cx,
        cz: c.cz,
        epiX: c.epiX,
        epiZ: c.epiZ,
        epiShiftRatio: c.epiShiftRatio,
        rad: c.rad,
        depth: c.depth,
        rimRadiusCoeffOfVar: c.rimRadiusCoeffOfVar,
        radialRings: c.radialRings,
        angularSegments: c.angularSegments
      }))
    };
  });

  await page.mouse.move(740, 645);
  await page.mouse.move(1185, 600, { steps: 16 });
  await page.mouse.move(930, 845, { steps: 8 });
  const hoverAudit = await page.evaluate(() => window.__finishNatCraterHover());

  // ── 2) Overview crater luma vs clean neighbor asphalt (NO light-grey washbasins!) ──
  const overviewCraterLuma = await page.evaluate(async () => {
    const gl = R.gl;
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    window.__origUnits = S.units.map((u) => ({ uid: u.uid, x: u.x, y: u.y, entrenched: Boolean(u.entrenched) }));
    const savedClamp = R._clampBakhmutOverviewPair;
    const savedZoom = R.getOverviewZoomBounds;
    window.__restoreOverviewCamHooks = () => {
      R._clampBakhmutOverviewPair = savedClamp;
      R.getOverviewZoomBounds = savedZoom;
      R.camera.bypassBoundsClamp = false;
    };

    // Temporarily park units away from south craters & bare-asphalt reference strip to measure pure terrain luma
    S.selectedUnitId = null;
    S.hoverTile = null;
    S.highlights.move = [];
    S.smokeTiles = [];
    L.ui.hideClickFeedback?.();
    const craters = R._cleanRoadsTelemetry.cratersWorld.filter((c) => c.cx >= 1.0 && c.cx <= 35.0 && c.cz >= 20.0);
    for (const u of S.units) {
      if (!u.alive || u.embarkedInId != null) continue;
      const ux = (u.x + 0.5) * 2.0, uz = (u.y + 0.5) * 2.0;
      if (craters.some((c) => Math.hypot(ux - c.cx, uz - c.cz) < c.rad + 1.8) || (ux >= 5.0 && ux <= 9.0 && uz >= 21.0 && uz <= 24.0)) {
        u.x = 8; u.y = 10;
        R._invalidateUnitWorldMatsEntry(u.uid);
        R._staticSlotCache?.delete(u.uid);
      }
    }

    L.renderer.alignCamera3DToFullOverview(S, true);
    window.__gzHideGroundOverlays = true;
    await __measureFrames(8);
    L.renderer.render(S, L.uiState || {});
    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    window.__gzHideGroundOverlays = false;

    const m = R.camera.vpMat;
    const readLuma = (wx, wy, wz) => {
      const p = i => m[i] * wx + m[4+i] * wy + m[8+i] * wz + m[12+i];
      const sx = Math.floor(w * (0.5 + 0.5 * p(0) / p(3)));
      const sy = Math.floor(h * (0.5 + 0.5 * p(1) / p(3)));
      if (sx < 3 || sx >= w - 3 || sy < 3 || sy >= h - 3) return null;
      const k = (sy * w + sx) * 4;
      const r = px[k], g = px[k + 1], b = px[k + 2];
      return { luma: 0.299 * r + 0.587 * g + 0.114 * b, r, g, b };
    };

    // Clean bare-asphalt neighbor reference on South Avenue
    const bareSamples = [];
    for (let x = 9.5; x <= 11.9; x += 0.15) {
      for (let z = 22.05; z <= 22.65; z += 0.15) {
        const s = readLuma(x, R.evalBakhmutCraterRoadY(x, z), z);
        if (s) bareSamples.push(s.luma);
      }
    }
    const bareAsphaltMeanLuma = bareSamples.reduce((a, b) => a + b, 0) / Math.max(1, bareSamples.length);

    const craterAudits = craters.map((cr) => {
      const bowlLumas = [];
      let coldPixels = 0;
      const N = 16;
      for (let iz = -N; iz <= N; iz++) {
        for (let ix = -N; ix <= N; ix++) {
          const dx = (ix / N) * cr.rad * 1.06;
          const dz = (iz / N) * cr.rad * 1.06;
          const d = Math.hypot(dx, dz);
          const rPoly = R.evalCraterContourR(cr, Math.atan2(dz, dx));
          if (d > rPoly * 1.06) continue;
          const wx = cr.cx + dx, wz = cr.cz + dz;
          const s = readLuma(wx, R.evalBakhmutCraterRoadY(wx, wz), wz);
          if (!s) continue;
          bowlLumas.push(s.luma);
          if (s.b - s.r > 8 || s.b - s.g > 5) coldPixels++;
        }
      }
      const meanLuma = bowlLumas.reduce((a, b) => a + b, 0) / Math.max(1, bowlLumas.length);
      return {
        cx: cr.cx,
        cz: cr.cz,
        rad: cr.rad,
        samples: bowlLumas.length,
        meanLuma: +meanLuma.toFixed(2),
        ratioToBareAsphalt: +(meanLuma / bareAsphaltMeanLuma).toFixed(3),
        coldPixels
      };
    });

    return {
      bareAsphaltMeanLuma: +bareAsphaltMeanLuma.toFixed(2),
      craterAudits
    };
  });

  // ── 3) Capture #1: SquadCam closeup on clean fractured crater (exact craters2 angle!) ──
  const closeupAudit = await page.evaluate(async () => {
    const gl = R.gl;
    const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const southCraters = R._cleanRoadsTelemetry.cratersWorld.filter((c) => c.cz >= 20.0 && c.cx >= 0 && c.cx <= 36.0);
    const hero = [...southCraters].sort((a, b) => b.rad - a.rad)[0];

    R._clampBakhmutOverviewPair = (x, z, ...args) => {
      const out = args.at(-1);
      out[0] = x; out[1] = z;
    };
    R.getOverviewZoomBounds = () => ({ minDist: 2.2, maxDist: 75, startDist: 5.2 });
    const c = R.camera;
    c.bypassBoundsClamp = true;
    c.goalX = c.targetX = hero.cx + 0.08;
    c.goalY = c.targetY = 0.0;
    c.goalZ = c.targetZ = hero.cz + 0.12;
    c.goalDistance = c.distance = c.userCameraDistance = 5.35;
    c.goalPitch = c.pitch = 0.56;
    c.goalYaw = c.yaw = -0.34;
    c.snapToGoal(1920, 1080);
    R._syncOverviewAnchorFromCurrentCamera?.(true);
    L.ui.updateHud(S, L.uiState);
    await __measureFrames(10);
    L.renderer.render(S, L.uiState || {});

    const px = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, px);
    const m = R.camera.vpMat;
    // Classify visible pixel centres by perspective-correct interpolation of
    // the actual street triangles. No brightness-based outlier rejection.
    const verts = R._rawCleanStreetsArr;
    const depth = new Float32Array(w * h).fill(Infinity);
    const worldX = new Float32Array(w * h), worldZ = new Float32Array(w * h);
    const project = i => {
      const x = verts[i], y = verts[i + 1], z = verts[i + 2];
      const p = j => m[j] * x + m[j + 4] * y + m[j + 8] * z + m[j + 12];
      const inv = 1 / p(3);
      return { u: w * (0.5 + 0.5 * p(0) * inv), v: h * (0.5 + 0.5 * p(1) * inv), inv, x, z };
    };
    for (let i = 0; i < verts.length; i += 33) {
      if (Math.abs(verts[i] - hero.cx) > 6 || Math.abs(verts[i + 2] - hero.cz) > 5) continue;
      const a = project(i), b = project(i + 11), c = project(i + 22);
      if (Math.min(a.inv, b.inv, c.inv) <= 0) continue;
      const bu = b.u - a.u, bv = b.v - a.v, cu = c.u - a.u, cv = c.v - a.v;
      const det = bu * cv - bv * cu;
      if (Math.abs(det) < 1e-7) continue;
      const u0 = Math.max(0, Math.floor(Math.min(a.u, b.u, c.u)));
      const u1 = Math.min(w, Math.ceil(Math.max(a.u, b.u, c.u)));
      const v0 = Math.max(0, Math.floor(Math.min(a.v, b.v, c.v)));
      const v1 = Math.min(h, Math.ceil(Math.max(a.v, b.v, c.v)));
      for (let v = v0; v < v1; v++) for (let u = u0; u < u1; u++) {
        const du = u + 0.5 - a.u, dv = v + 0.5 - a.v;
        const wb = (du * cv - dv * cu) / det, wc = (bu * dv - bv * du) / det, wa = 1 - wb - wc;
        if (Math.min(wa, wb, wc) < 0) continue;
        const k = v * w + u;
        const d = 1 / (wa * a.inv + wb * b.inv + wc * c.inv);
        if (d >= depth[k]) continue;
        depth[k] = d;
        worldX[k] = d * (wa * a.x * a.inv + wb * b.x * b.inv + wc * c.x * c.inv);
        worldZ[k] = d * (wa * a.z * a.inv + wb * b.z * b.inv + wc * c.z * c.inv);
      }
    }

    const clean = [], outer = [], lit = [], shadow = [], bowl = [], floor = [], litRim = [], darkRim = [];
    const sectors = Array.from({length: 16}, () => []);
    const median = 20 + Math.min(2.95, (2 * S.height - 20.65) * 0.44);
    // Boulevard paint geometry including the filtered edge texels.
    const isPaint = (x, z) => {
      const phase = (x - (R._roadMegaBounds[0] + 0.35 + 0.62) + 0.04) % 3.10;
      return Math.abs(z - median) <= 0.25 ||
        (phase <= 1.53 && (Math.abs(z - median + 1.48) <= 0.085 || Math.abs(z - median - 1.50) <= 0.085));
    };
    for (let k = 0; k < depth.length; k++) {
      if (!Number.isFinite(depth[k])) continue;
      const x = worldX[k], z = worldZ[k];
      const dx = x - hero.cx, dz = z - hero.cz;
      const a = Math.atan2(dz, dx), r = Math.hypot(dx, dz) / R.evalCraterContourR(hero, a);
      const y = 0.299 * px[4*k] + 0.587 * px[4*k+1] + 0.114 * px[4*k+2];
      if (dx > -4.0 && dx < -3.0 && z > 21.6 && z < 22.65 && r > 2.35) clean.push(y);
      if (r >= 1.12 && r <= 2.20 && z >= 20.82 && z <= 25.68 && !isPaint(x, z)) {
        outer.push(y);
        sectors[Math.floor((a + Math.PI) * sectors.length / (2 * Math.PI)) % sectors.length].push(y);
      }
      if (r < 0.95) bowl.push(y);
      if (Math.hypot(x - hero.epiX, z - hero.epiZ) < 0.30 * hero.rad) floor.push(y);
      // Bakhmut's NW key illuminates the inward-facing SE wall.
      if (r >= 0.30 && r <= 0.92) (dx + dz > 0 ? lit : shadow).push(y);
      if (r >= 0.956 && r <= 1.00) (dx + dz > 0 ? litRim : darkRim).push(y);
    }
    const mean = a => a.reduce((sum, x) => sum + x, 0) / a.length;
    const p90 = a => a.sort((x,y) => x-y)[Math.ceil(0.90 * a.length) - 1];
    return {
      heroCx: hero.cx, heroCz: hero.cz, heroRad: hero.rad,
      samples: { clean: clean.length, outer: outer.length, lit: lit.length, shadow: shadow.length, bowl: bowl.length },
      cleanAsphaltMeanLuma: mean(clean), outerApronMeanLuma: mean(outer), outerApronP90Luma: p90(outer),
      apronSectors: sectors.map(s => ({ samples: s.length, p90: p90(s), mean: mean(s) })),
      litInnerSlopeMeanLuma: mean(lit), shadowInnerSlopeMeanLuma: mean(shadow),
      litRimMeanLuma: mean(litRim), shadowRimMeanLuma: mean(darkRim),
      floorMeanLuma: mean(floor), floorDepthM: -R.evalBakhmutCraterRoadY(hero.epiX, hero.epiZ),
      charcoalFraction: bowl.filter(l => l < 11).length / bowl.length
    };
  });
  await shot('natcrater1_squadcam_closeup_asphalt_fracture_and_earth_d3d11.png');

  // ── 4) Capture #2: SquadCam closeup of ШТ (`ass`) in ОБОРОНА kneeling behind raised crater rim ──
  const infantryAudit = await page.evaluate(async () => {
    // Restore units first
    for (const st of window.__origUnits) {
      const u = S.units.find((x) => x.uid === st.uid);
      if (u) {
        u.x = st.x; u.y = st.y; u.entrenched = st.entrenched;
        R._invalidateUnitWorldMatsEntry(u.uid);
        R._staticSlotCache?.delete(u.uid);
      }
    }
    const ass = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    if (!ass) throw new Error('Missing player ass squad');

    // Test on hero crater cell (12, 11) so the crater parapet & 4 kneeling stormtroopers fill the SquadCam frame cleanly
    const southCraters = R._cleanRoadsTelemetry.cratersWorld.filter((c) => c.cz >= 20.0 && c.cx >= 0 && c.cx <= 36.0);
    const hero = [...southCraters].sort((a, b) => b.rad - a.rad)[0];
    // Clear neighbors around hero cell
    for (const u of S.units) {
      if (!u.alive || u === ass) continue;
      if (Math.abs(u.x - hero.gx) <= 1 && Math.abs(u.y - hero.gy) <= 1) {
        u.x = 4; u.y = 11;
        R._invalidateUnitWorldMatsEntry(u.uid);
        R._staticSlotCache?.delete(u.uid);
      }
    }

    const measureSquad = async (entrenched) => {
      ass.x = hero.gx;
      ass.y = hero.gy;
      ass.entrenched = entrenched;
      R._unitEntrenchBlend.set(ass.uid, entrenched ? 1.0 : 0.0);
      R._unitFacingYaw.set(ass.uid, Math.PI * 0.5); // Facing North toward enemy threat sector
      R._unitSquadBodyYaw.set(ass.uid, Math.PI * 0.5);
      R._unitSquadTargetYaw.set(ass.uid, Math.PI * 0.5);
      R._unitPostMoveYawLock.set(ass.uid, Math.PI * 0.5);
      R._invalidateUnitWorldMatsEntry(ass.uid);
      R._staticSlotCache?.delete(ass.uid);

      const c = R.camera;
      c.bypassBoundsClamp = true;
      c.goalX = c.targetX = hero.cx + 0.14;
      c.goalY = c.targetY = 0.18;
      c.goalZ = c.targetZ = hero.cz + 0.56;
      c.goalDistance = c.distance = c.userCameraDistance = 4.15;
      c.goalPitch = c.pitch = 0.41;
      c.goalYaw = c.yaw = 2.28; // 3/4 front-flank view across crater rim showing kneeling ШТ behind raised parapet!
      c.snapToGoal(1920, 1080);
      R._syncOverviewAnchorFromCurrentCamera?.(true);

      S.selectedUnitId = ass.uid;
      S.highlights.move = [];
      R._flatLinesForceRefresh = true;
      L.ui.updateHud(S, L.uiState);
      await __measureFrames(6);
      // Force fresh uncached matrix evaluation to inspect per-soldier world vertices
      R._invalidateUnitWorldMatsEntry(ass.uid);
      L.renderer.render(S, L.uiState || {});

      const cacheEntry = R._unitWorldMatsCache?.get?.(ass.uid);
      if (!cacheEntry) throw new Error('Missing cached world mats for ass squad');
      const rig = cacheEntry.rigRef;
      const mats = cacheEntry.mats;
      const visCnt = cacheEntry.visCnt || 4;
      const soldiers = [];
      for (let s = 0; s < visCnt; s++) {
        let minY = Infinity, maxY = -Infinity;
        let fxSum = 0, fzSum = 0, fCnt = 0;
        for (let ni = 0; ni < rig.nodes.length; ni++) {
          const nd = rig.nodes[ni];
          if (!nd || nd.soldierIdx !== s || !nd.vertices?.length) continue;
          const m = mats[ni];
          const a = nd.vertices;
          for (let j = 0; j < a.length; j += 11) {
            const wy = m[1] * a[j] + m[5] * a[j + 1] + m[9] * a[j + 2] + m[13];
            if (wy < minY) minY = wy;
            if (wy > maxY) maxY = wy;
          }
        }
        for (let ni = 0; ni < rig.nodes.length; ni++) {
          const nd = rig.nodes[ni];
          if (!nd || nd.soldierIdx !== s || !nd.vertices?.length) continue;
          const m = mats[ni];
          const a = nd.vertices;
          for (let j = 0; j < a.length; j += 11) {
            const wy = m[1] * a[j] + m[5] * a[j + 1] + m[9] * a[j + 2] + m[13];
            if (wy <= minY + 0.035) {
              fxSum += m[0] * a[j] + m[4] * a[j + 1] + m[8] * a[j + 2] + m[12];
              fzSum += m[2] * a[j] + m[6] * a[j + 1] + m[10] * a[j + 2] + m[14];
              fCnt++;
            }
          }
        }
        const footX = fxSum / Math.max(1, fCnt);
        const footZ = fzSum / Math.max(1, fCnt);
        const surfY = R.evalBakhmutCraterRoadY(footX, footZ);
        const dxC = footX - hero.cx, dzC = footZ - hero.cz;
        const rPoly = R.evalCraterContourR(hero, Math.atan2(dzC, dxC));
        soldiers.push({
          soldierIdx: s,
          footX: +footX.toFixed(3),
          footZ: +footZ.toFixed(3),
          surfY: +surfY.toFixed(4),
          minBootY: +minY.toFixed(4),
          maxHeadY: +maxY.toFixed(4),
          heightM: +(maxY - minY).toFixed(4),
          footErrM: +Math.abs(minY - surfY).toFixed(4),
          radialNormR: +(Math.hypot(dxC, dzC) / Math.max(0.2, rPoly)).toFixed(3)
        });
      }
      return soldiers;
    };

    const standing = await measureSquad(false);
    const defending = await measureSquad(true);
    await __measureFrames(4);
    const meanStandH = standing.reduce((s, x) => s + x.heightM, 0) / standing.length;
    const meanDefH = defending.reduce((s, x) => s + x.heightM, 0) / defending.length;
    const defendHeightDropRatio = +((meanStandH - meanDefH) / Math.max(0.1, meanStandH)).toFixed(3);
    const maxFootSurfaceErrM = +Math.max(...defending.map((x) => x.footErrM), ...standing.map((x) => x.footErrM)).toFixed(4);
    let minInterSoldierDistM = Infinity, maxSoldierOffsetM = 0;
    for (const pose of [standing, defending]) {
      for (const [i, s] of pose.entries()) {
        maxSoldierOffsetM = Math.max(maxSoldierOffsetM, Math.abs(s.footX - (2*hero.gx + 1)), Math.abs(s.footZ - (2*hero.gy + 1)));
        for (const other of pose.slice(i + 1)) {
          minInterSoldierDistM = Math.min(minInterSoldierDistM, Math.hypot(s.footX - other.footX, s.footZ - other.footZ));
        }
      }
    }
    return {
      minInterSoldierDistM, maxSoldierOffsetM,
      craterCell: [hero.gx, hero.gy],
      standing,
      defending,
      defendHeightDropRatio,
      maxFootSurfaceErrM
    };
  });
  await shot('natcrater2_infantry_defend_cover_behind_crater_rim_d3d11.png');

  // ── 5) Capture #3: БТР-82А on western crater + ТНК on (10, 7) + 3D wreck tilt & unbroken [ ] white frame ──
  const vehicleAudit = await page.evaluate(async () => {
    for (const st of window.__origUnits) {
      const u = S.units.find((x) => x.uid === st.uid);
      if (u) {
        u.x = st.x; u.y = st.y; u.entrenched = st.entrenched;
        R._unitEntrenchBlend.set(u.uid, st.entrenched ? 1.0 : 0.0);
        R._invalidateUnitWorldMatsEntry(u.uid);
        R._staticSlotCache?.delete(u.uid);
      }
    }

    const apc = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'apc');
    const tnk = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'tnk');
    if (!apc || !tnk) throw new Error('Missing apc or tnk');

    const measureVehicleAt = async (unit, gx, gy, yawRad = Math.PI * 0.5) => {
      unit.x = gx;
      unit.y = gy;
      // Ensure tile is revealed and inside camera frustum so unit matrix & orientation update
      if (S.fog?.player?.[gy]) S.fog.player[gy][gx] = 0;
      const c = R.camera;
      c.bypassBoundsClamp = true;
      c.goalX = c.targetX = (gx + 0.5) * 2.0;
      c.goalY = c.targetY = 0.2;
      c.goalZ = c.targetZ = (gy + 0.5) * 2.0;
      c.goalDistance = c.distance = c.userCameraDistance = 6.5;
      c.goalPitch = c.pitch = 0.65;
      c.goalYaw = c.yaw = 0.25;
      c.snapToGoal(1920, 1080);
      R._syncOverviewAnchorFromCurrentCamera?.(true);
      R._unitFacingYaw.set(unit.uid, yawRad);
      R._unitLastHullYaw.set(unit.uid, yawRad);
      R._invalidateUnitWorldMatsEntry(unit.uid);
      S.selectedUnitId = unit.uid;
      S.highlights.move = [];
      R._overlaySig = '';
      R._flatLinesForceRefresh = true;
      L.ui.updateHud(S, L.uiState);
      await __measureFrames(4);
      R._invalidateUnitWorldMatsEntry(unit.uid);
      L.renderer.render(S, L.uiState || {});

      const ori = R._unitWorldOrientation?.get?.(unit.uid);
      const cacheEntry = R._unitWorldMatsCache?.get?.(unit.uid);
      // Test each of the eight APC tires independently and each track quadrant.
      const wheeled = unit.typeId === 'apc';
      let gaps;
      let actualMaxWheelGapM = ori?.maxWheelGroundGapM ?? 99;
      if (cacheEntry && cacheEntry.rigRef && cacheEntry.mats) {
        const rig = cacheEntry.rigRef;
        const mats = cacheEntry.mats;
        const wx0 = ori.wx, wz0 = ori.wz;
        const cy = Math.cos(ori.hullYaw), sy = Math.sin(ori.hullYaw);
        const qMinGap = Array(wheeled ? 8 : 4).fill(Infinity);
        let axleIndex = 0;
        const evalContactPt = (m, lx, ly, lz) => {
          const wx = m[0] * lx + m[4] * ly + m[8] * lz + m[12];
          const wy = m[1] * lx + m[5] * ly + m[9] * lz + m[13];
          const wz = m[2] * lx + m[6] * ly + m[10] * lz + m[14];
          const dx = wx - wx0, dz = wz - wz0;
          const fwd = dx * cy - dz * sy;
          const right = dx * sy + dz * cy;
          if (wheeled ? Math.abs(lz) < 0.18 : (Math.abs(fwd) < 0.14 || Math.abs(right) < 0.18)) return;
          const qi = wheeled ? 2 * axleIndex + Number(lz > 0) : (fwd >= 0 ? 0 : 2) + Number(right >= 0);
          const surfY = R.evalBakhmutCraterRoadY(wx, wz);
          const gap = Math.max(0, wy - surfY);
          if (gap < qMinGap[qi]) qMinGap[qi] = gap;
        };
        for (let ni = 0; ni < rig.nodes.length; ni++) {
          const nd = rig.nodes[ni];
          if (!nd?.vertices?.length) continue;
          if (unit.typeId === 'apc' ? !/^wheel_axle_\d+$/.test(nd.name || '') : !/^(wheel_axle_\d+|hull|track)/.test(nd.name || '')) continue;
          const m = mats[ni];
          const a = nd.vertices;
          if (wheeled) axleIndex = Number(nd.name.split('_').at(-1));
          for (let j = 0; j + 32 < a.length; j += 33) {
            for (let v = 0; v < 3; v++) {
              const o = j + v * 11;
              if (a[o + 1] <= 0.030) evalContactPt(m, a[o], a[o + 1], a[o + 2]);
            }
            // Also sample along continuous track bottom edges so rigid steel track spans test true ground contact per quadrant
            for (const [u, w] of [[0, 11], [11, 22], [22, 0]]) {
              if (a[j + u + 1] <= 0.030 && a[j + w + 1] <= 0.030) {
                for (const t of [0.25, 0.50, 0.75]) {
                  evalContactPt(
                    m,
                    a[j + u] + (a[j + w] - a[j + u]) * t,
                    a[j + u + 1] + (a[j + w + 1] - a[j + u + 1]) * t,
                    a[j + u + 2] + (a[j + w + 2] - a[j + u + 2]) * t
                  );
                }
              }
            }
          }
        }
        if (qMinGap.some(g => !Number.isFinite(g))) throw new Error('Missing wheel or track contacts ' + qMinGap);
        gaps = qMinGap;
        actualMaxWheelGapM = +Math.max(...gaps).toFixed(4);
      }

      // Check the actual uploaded edges against the baked upper envelope.
      const ovVerts = R._lastGroundOverlayVertsSnapshot || null;
      let frameVertsChecked = 0;
      let frameClippedVerts = 0;
      if (ovVerts && ovVerts.length > 0) {
        const cx = (gx + 0.5) * 2.0, cz = (gy + 0.5) * 2.0;
        for (let vi = 0; vi + 10 < ovVerts.length; vi += 11) {
          const vx = ovVerts[vi], vy = ovVerts[vi + 1], vz = ovVerts[vi + 2];
          const vr = ovVerts[vi + 6], vg = ovVerts[vi + 7], vb = ovVerts[vi + 8];
          if (vr > 0.90 && vg > 0.90 && vb > 0.90 && Math.abs(vx - cx) <= 1.05 && Math.abs(vz - cz) <= 1.05) {
            frameVertsChecked++;
            const surfY = R.evalBakhmutCraterOverlayTopY(vx, vz);
            if (vy < surfY + 0.0219) frameClippedVerts++;
          }
        }
      }

      return {
        typeId: unit.typeId,
        cell: [gx, gy],
        wy: +(ori?.wy ?? 0).toFixed(4),
        pitchDeg: ori?.pitchDeg ?? 0,
        rollDeg: ori?.rollDeg ?? 0,
        tiltDeg: ori?.tiltDeg ?? 0,
        maxWheelGroundGapM: actualMaxWheelGapM, gaps,
        whiteFrameActive: Boolean(R._lastActiveUnitWhiteFrame?.active && R._lastActiveUnitWhiteFrame.x === gx && R._lastActiveUnitWhiteFrame.y === gy),
        frameVertsChecked,
        frameClippedVerts
      };
    };

    const tnkOn10_7 = await measureVehicleAt(tnk, 10, 7, Math.PI * 0.5);
    // Test wreck terrain tilt on (10, 7)
    const wreckPose10_7 = { ...R._evalVehicleTerrainPose3D(S, 21.0, 15.0, 0.42, 'tnk') };

    // Return tank to spawn, then measure BTR-82A both at default spawn (2, 12) (cutsmoke3 location) and directly over western crater cell (1, 12)
    const origTnk = window.__origUnits.find((x) => x.uid === tnk.uid);
    tnk.x = origTnk.x; tnk.y = origTnk.y;
    R._invalidateUnitWorldMatsEntry(tnk.uid);

    const btrSpawn = await measureVehicleAt(apc, 2, 12, Math.PI * 0.5);
    const btrOnCrater = await measureVehicleAt(apc, 1, 12, Math.PI * 0.5);

    const traceFrame = async () => {
      // Frame SquadCam closeup on BTR-82A sitting directly over the western South-Avenue crater with its unbroken draped [ ] white frame!
      const westCrater = R._cleanRoadsTelemetry.cratersWorld.find(c => c.gx === apc.x && c.gy === apc.y);
      if (!westCrater) throw new Error('No impact under APC');
      const c = R.camera;
      c.bypassBoundsClamp = true;
      c.goalX = c.targetX = (apc.x + 0.5) * 2.0 + 0.25;
      c.goalY = c.targetY = 0.24;
      c.goalZ = c.targetZ = (apc.y + 0.5) * 2.0 - 0.16;
      c.goalDistance = c.distance = c.userCameraDistance = 4.65;
      c.goalPitch = c.pitch = 0.46;
      c.goalYaw = c.yaw = 0.52;
      c.snapToGoal(1920, 1080);
      R._syncOverviewAnchorFromCurrentCamera?.(true);
      await __measureFrames(8);
      L.renderer.render(S, L.uiState || {});

      // Compare the complete post-processed frame with a reference draw using
      // the same four ribbons and the opaque vehicle stencil (0x04) alone. This catches
      // occlusion between vertices, including a spoke running along an edge.
      const gl = R.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
      const frame = R._lastGroundOverlayVertsSnapshot;
      const edges = Array.from({length: 4}, () => []);
      const cx = apc.x * 2 + 1, cz = apc.y * 2 + 1;
      for (let i = 0; i + 65 < frame.length; i += 66) {
        if (Math.min(frame[i+6], frame[i+7], frame[i+8]) < 0.91) continue;
        const dx = frame[i] - cx, dz = frame[i+2] - cz;
        if (Math.abs(dx) > 1 || Math.abs(dz) > 1) continue;
        let xmin = Infinity, xmax = -Infinity, zmin = Infinity, zmax = -Infinity;
        for (let j = i; j < i + 66; j += 11) {
          xmin = Math.min(xmin, frame[j]); xmax = Math.max(xmax, frame[j]);
          zmin = Math.min(zmin, frame[j+2]); zmax = Math.max(zmax, frame[j+2]);
        }
        const horizontal = Math.abs((zmax - zmin) - 0.06) < 1e-4;
        const edge = horizontal ? (dz < 0 ? 0 : 2) : (dx > 0 ? 1 : 3);
        edges[edge].push({ lo: horizontal ? xmin : zmin, hi: horizontal ? xmax : zmax });
      }
      const snapshot = () => {
        const out = new Uint8Array(w * h * 4);
        gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, out);
        return out;
      };
      const normal = snapshot();
      const draw = gl.drawArrays;
      let intercepted = 0;
      gl.drawArrays = function(mode, first, count) {
        if (mode !== gl.TRIANGLES || count !== frame.length / 11 ||
            gl.getParameter(gl.ARRAY_BUFFER_BINDING) !== R.cache._map.get('ov:ground')?.buf) {
          return draw.call(this, mode, first, count);
        }
        if (!gl.isEnabled(gl.STENCIL_TEST) || !gl.isEnabled(gl.DEPTH_TEST)) throw new Error('Missing depth or vehicle stencil');
        intercepted++;
        const mask = gl.getParameter(gl.STENCIL_VALUE_MASK);
        gl.stencilFunc(gl.EQUAL, 0, 0x04);
        gl.disable(gl.DEPTH_TEST);
        draw.call(this, mode, first, count);
        gl.enable(gl.DEPTH_TEST);
        gl.stencilFunc(gl.EQUAL, 0, mask);
      };
      let reference;
      try {
        L.renderer.render(S, L.uiState || {});
        reference = snapshot();
      } finally {
        gl.drawArrays = draw;
        L.renderer.render(S, L.uiState || {});
      }
      if (intercepted !== 1) throw new Error('Expected one ov:ground pass, got ' + intercepted);
      const isWhite = (p,i) => Math.min(p[i], p[i+1], p[i+2]) >= 160;
      let expectedPixels = 0, blockedPixels = 0;
      for (let i = 0; i < normal.length; i += 4) {
        if (!isWhite(reference, i)) continue;
        expectedPixels++;
        if (!isWhite(normal, i)) blockedPixels++;
      }
      const edgeAudit = edges.map((edge, index) => {
        edge.sort((a,b) => a.lo - b.lo);
        const center = index % 2 === 0 ? cx : cz;
        let end = center - 0.89, gap = 0, maxStep = 0;
        for (const s of edge) {
          maxStep = Math.max(maxStep, s.hi - s.lo);
          gap = Math.max(gap, s.lo - end);
          end = s.hi;
        }
        return { segments: edge.length, gap: Math.max(gap, center + 0.89 - end), maxStep };
      });
      return {
        edgeAudit, expectedPixels, blockedPixels,
        visibleFrameEdgeContinuity: 1 - blockedPixels / expectedPixels,
        westCrater: { cx: westCrater.cx, cz: westCrater.cz, rad: westCrater.rad }
      };
    };
    const curbFrame = await traceFrame();
    const btrOnInnerLane = await measureVehicleAt(apc, 3, 11, Math.PI * 0.5);
    return {
      ...await traceFrame(),
      curbFrame,
      btrCrater_3_11: btrOnInnerLane,
      btrSpawn_2_12: btrSpawn,
      btrCrater_1_12: btrOnCrater,
      tnkCrater_10_7: tnkOn10_7,
      wreckTiltDeg_10_7: wreckPose10_7.tiltDeg
    };
  });
  await shot('natcrater3_btr_on_3_11_terrain_tilt_and_clean_frame_d3d11.png');

  // ── 6) Volumetric 4-cell smoke corridor relief at x = 10 + Capture #4 full Overview ──
  const smokeAndOverview = await page.evaluate(async () => {
    window.__restoreOverviewCamHooks?.();
    for (const st of window.__origUnits) {
      const u = S.units.find((x) => x.uid === st.uid);
      if (u) {
        u.x = st.x; u.y = st.y; u.entrenched = st.entrenched;
        R._unitEntrenchBlend.set(u.uid, st.entrenched ? 1.0 : 0.0);
        R._invalidateUnitWorldMatsEntry(u.uid);
        R._staticSlotCache?.delete(u.uid);
      }
    }

    const gl = R.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    const mkSmoke = (x, y) => ({ x, y, expiresTurn: S.turn + 2, turnsLeft: 2 });
    S.selectedUnitId = null;
    S.hoverTile = null;
    S.highlights.move = [];
    R.resetBuildingCutawayImmediate();

    // Measure 4-cell central alley smoke corridor at x = 10 (y = 6..9) from the standard corridor inspection pose
    const cx = 10 * 2 + 1;
    R.setOverviewOpticalAnchor(cx, 0.45, 16, { immediate: true, dist: 14, pitch: 1.15, yaw: 0, screenUpBias: 0, followUnitId: null });
    S.smokeTiles = [6, 7, 8, 9].map((y) => mkSmoke(10, y));
    await __measureFrames(10);
    L.renderer.render(S, L.uiState || {});
    const pxSmoke = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pxSmoke);

    const m = R.camera.vpMat;
    const corners = [];
    const yPlane = 1.3, x0 = cx - 0.8, x1 = cx + 0.8, z0 = 12, z1 = 20;
    for (const x of [x0, x1]) for (const z of [z0, z1]) {
      const p = (i) => m[i] * x + m[i + 4] * yPlane + m[i + 8] * z + m[i + 12];
      corners.push([w * (0.5 + 0.5 * p(0) / p(3)), h * (0.5 + 0.5 * p(1) / p(3))]);
    }
    const xs = corners.map((c) => c[0]), ys = corners.map((c) => c[1]);
    const left = Math.max(0, Math.floor(Math.min(...xs))), right = Math.min(w, Math.ceil(Math.max(...xs)));
    const bot = Math.max(0, Math.floor(Math.min(...ys))), top = Math.min(h, Math.ceil(Math.max(...ys)));
    const samples = [];
    for (let j = bot; j < top; j++) {
      const v = 2 * (j + 0.5) / h - 1;
      const d = m[1] - v * m[3], e = m[9] - v * m[11], f = v * (m[7] * yPlane + m[15]) - m[5] * yPlane - m[13];
      for (let i = left; i < right; i++) {
        const u = 2 * (i + 0.5) / w - 1;
        const a = m[0] - u * m[3], b = m[8] - u * m[11], c = u * (m[7] * yPlane + m[15]) - m[4] * yPlane - m[12];
        const det = a * e - b * d;
        const x = (c * e - b * f) / det, z = (a * f - c * d) / det;
        if (x < x0 || x > x1 || z < z0 || z > z1) continue;
        const k = (j * w + i) * 4;
        samples.push(0.299 * pxSmoke[k] + 0.587 * pxSmoke[k + 1] + 0.114 * pxSmoke[k + 2]);
      }
    }
    samples.sort((a, b) => a - b);
    const smMean = samples.reduce((a, b) => a + b, 0) / Math.max(1, samples.length);
    const smStdDev = Math.sqrt(samples.reduce((acc, v) => acc + (v - smMean) ** 2, 0) / Math.max(1, samples.length));
    const smP05 = samples[Math.floor(samples.length * 0.05)] || 0;
    const smP95 = samples[Math.ceil(samples.length * 0.95) - 1] || 0;
    const smMax = samples.at(-1) || 0;

    // Switch to full Overview with active walkable move grid + selected BTR-82A + 4-cell billowing alley smoke corridor
    L.renderer.alignCamera3DToFullOverview(S, true);
    const apc = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'apc');
    S.selectedUnitId = apc.uid;
    S.highlights.move = [];
    for (let y = 10; y <= 12; y++) {
      for (let x = 1; x <= 15; x++) {
        if (!S.units.some((u) => u.alive && u.embarkedInId == null && u.x === x && u.y === y)) {
          S.highlights.move.push({ x, y, cost: 1 });
        }
      }
    }
    R._overlaySig = '';
    R._flatLinesForceRefresh = true;
    L.ui.updateHud(S, L.uiState);
    await __measureFrames(14);
    const perfOverview = await __measureFrames(90);

    // Measure full-overview mean scene luma
    const pxOv = new Uint8Array(w * h * 4);
    gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pxOv);
    let ovSum = 0;
    for (let k = 0; k < pxOv.length; k += 16) {
      ovSum += 0.299 * pxOv[k] + 0.587 * pxOv[k + 1] + 0.114 * pxOv[k + 2];
    }
    const meanOverviewLuma = +(ovSum / (pxOv.length / 16)).toFixed(2);

    return {
      smokeCorridorSamples: samples.length,
      smokeCorridorMeanLuma: +smMean.toFixed(2),
      smokeCorridorP05Luma: +smP05.toFixed(2),
      smokeCorridorLumaStdDev: +smStdDev.toFixed(2),
      corridorSmokeP95Luma: +smP95.toFixed(2),
      maxCorridorSmokeLuma: +smMax.toFixed(2),
      staticDrawCount: __staticDrawCount(),
      craterDrapedSubgridCount: R._craterDrapedSubgridCount,
      meanOverviewLuma,
      perfOverview
    };
  });
  await shot('natcrater4_overview_dark_craters_walkable_grid_and_billow_smoke_d3d11.png');

  const p95FrameMs = Math.max(budget.perfOverview.p95FrameMs, smokeAndOverview.perfOverview.p95FrameMs);
  const report = {
    gpu: budget.gpu,
    totalStaticVerts: preHover.totalStaticVerts,
    staticDrawCount: smokeAndOverview.staticDrawCount,
    p95FrameMs,
    hoverAudit,
    preHover,
    overviewCraterLuma,
    closeupAudit,
    infantryAudit,
    vehicleAudit,
    smokeAndOverview
  };

  const outJson = JSON.stringify(report, null, 2);
  fs.writeFileSync(path.join(refs, 'astra_natural_craters_stepping_audit_d3d11.json'), outJson);
  console.log(outJson);

  // ── Hard Invariant Assertions ──
  assert.equal(smokeAndOverview.staticDrawCount, 64);
  assert.ok(preHover.totalStaticVerts <= 935000, `totalStaticVerts=${preHover.totalStaticVerts} exceeds 935000`);
  assert.equal(hoverAudit.hoverStaticWrites, 0);
  assert.equal(hoverAudit.hoverEyeDrift, 0);
  assert.ok(p95FrameMs <= 16.8, `p95FrameMs=${p95FrameMs} exceeds 16.8 ms`);
  assert.ok(smokeAndOverview.meanOverviewLuma < 58, `meanOverviewLuma=${smokeAndOverview.meanOverviewLuma} >= 58`);

  // 1) Dark natural craters: no light-grey washbasins, non-circular chordal fracture, non-360 cleavage
  assert.equal(preHover.totalCraters, 8);
  for (const cr of preHover.craters) {
    assert.ok(cr.rimRadiusCoeffOfVar >= 0.08, `Crater (${cr.cx},${cr.cz}) rimRadiusCoeffOfVar=${cr.rimRadiusCoeffOfVar} < 0.08`);
    assert.ok(cr.epiShiftRatio >= 0.095, `Crater (${cr.cx},${cr.cz}) epiShiftRatio=${cr.epiShiftRatio} < 0.095`);
    assert.ok(cr.radialRings >= 14 && cr.angularSegments >= 44);
  }
  for (const ca of overviewCraterLuma.craterAudits) {
    assert.ok(ca.ratioToBareAsphalt <= 1.12, `Overview crater (${ca.cx},${ca.cz}) luma ratio ${ca.ratioToBareAsphalt} > 1.12`);
    assert.equal(ca.coldPixels, 0);
  }
  const a = closeupAudit;
  for (const n of Object.values(a.samples)) assert.ok(n > 1000, 'insufficient coverage');
  assert.ok(a.outerApronP90Luma <= a.cleanAsphaltMeanLuma + 1.5);
  assert.ok(a.outerApronMeanLuma <= a.cleanAsphaltMeanLuma - 1);
  for (const [index, s] of a.apronSectors.entries()) {
    assert.ok(s.samples > 100 && s.p90 <= a.cleanAsphaltMeanLuma + 1.5, 'Apron sector ' + index + ' ' + JSON.stringify(s));
  }
  assert.ok(a.litInnerSlopeMeanLuma >= 24 && a.litInnerSlopeMeanLuma <= 36);
  assert.ok(a.shadowInnerSlopeMeanLuma >= 12 && a.shadowInnerSlopeMeanLuma <= 19);
  assert.ok(a.litInnerSlopeMeanLuma - a.shadowInnerSlopeMeanLuma >= 9);
  assert.ok(a.charcoalFraction <= 0.28);
  assert.ok(a.litRimMeanLuma >= 31 && a.litRimMeanLuma <= 43);
  assert.ok(a.shadowRimMeanLuma >= 15 && a.shadowRimMeanLuma <= 21);
  assert.ok(a.floorMeanLuma >= 9 && a.floorMeanLuma <= 14);
  assert.ok(a.floorDepthM >= 0.21 && a.floorDepthM <= 0.24);

  // 2) Infantry ОБОРОНА seating behind crater rim
  assert.equal(infantryAudit.defending.length, 4);
  assert.equal(infantryAudit.standing.length, 4);
  assert.ok(infantryAudit.maxSoldierOffsetM <= 0.66);
  assert.ok(infantryAudit.minInterSoldierDistM >= 0.50);
  assert.ok(infantryAudit.maxFootSurfaceErrM <= 0.015);
  assert.ok(infantryAudit.defendHeightDropRatio >= 0.25, `defendHeightDropRatio=${infantryAudit.defendHeightDropRatio} < 0.25`);
  for (const s of infantryAudit.defending) {
    assert.ok(s.radialNormR >= 0.66 && s.radialNormR <= 1.14, `Defending soldier ${s.soldierIdx} radialNormR=${s.radialNormR} out of rim band`);
  }

  // 3) Armored vehicles & 3D wrecks 4-corner terrain tilt + unbroken draped white [ ] frame
  assert.deepEqual(vehicleAudit.btrCrater_3_11.cell, [3, 11]);
  assert.ok(vehicleAudit.expectedPixels > 1000);
  assert.equal(vehicleAudit.visibleFrameEdgeContinuity, 1);
  assert.ok(vehicleAudit.curbFrame.expectedPixels > 1000);
  assert.equal(vehicleAudit.curbFrame.visibleFrameEdgeContinuity, 1);
  for (const e of vehicleAudit.edgeAudit) {
    assert.ok(e.segments >= 23 && e.maxStep <= 0.08001 && e.gap <= 0.00001);
  }
  for (const v of [vehicleAudit.btrCrater_3_11, vehicleAudit.btrCrater_1_12, vehicleAudit.tnkCrater_10_7]) {
    assert.ok(v.tiltDeg >= 1.2 && v.tiltDeg <= 6.5, `${v.typeId} at (${v.cell}) tiltDeg=${v.tiltDeg} outside [1.2, 6.5]`);
  }
  for (const v of [vehicleAudit.btrCrater_3_11, vehicleAudit.btrSpawn_2_12, vehicleAudit.btrCrater_1_12, vehicleAudit.tnkCrater_10_7]) {
    assert.ok(v.maxWheelGroundGapM <= 0.035, `${v.typeId} at (${v.cell}) maxWheelGroundGapM=${v.maxWheelGroundGapM} > 0.035 m`);
    assert.equal(v.whiteFrameActive, true);
    assert.ok(v.frameVertsChecked >= 40, `Expected draped frame vertices, got ${v.frameVertsChecked}`);
    assert.equal(v.frameClippedVerts, 0, `${v.typeId} at (${v.cell}) has ${v.frameClippedVerts} clipped [ ] frame vertices`);
  }
  assert.ok(vehicleAudit.wreckTiltDeg_10_7 >= 1.2 && vehicleAudit.wreckTiltDeg_10_7 <= 6.5);

  // 4) Volumetric billowing 4-cell smoke corridor at x = 10
  assert.ok(smokeAndOverview.smokeCorridorLumaStdDev >= 13.0, `smokeCorridorLumaStdDev=${smokeAndOverview.smokeCorridorLumaStdDev} < 13.0`);
  assert.ok(smokeAndOverview.corridorSmokeP95Luma <= 124, `corridorSmokeP95Luma=${smokeAndOverview.corridorSmokeP95Luma} > 124`);
  assert.ok(smokeAndOverview.maxCorridorSmokeLuma <= 122, `maxCorridorSmokeLuma=${smokeAndOverview.maxCorridorSmokeLuma} > 122`);

  console.log('[astra-natural-craters-stepping] PASS');
});

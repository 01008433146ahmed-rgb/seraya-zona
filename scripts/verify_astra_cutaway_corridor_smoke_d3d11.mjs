import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { withBattle } from './core_battle_d3d11.mjs';

await withBattle('dist', async (page, refs, budget) => {
  const shot = name => page.screenshot({ path: path.join(refs, name + '_d3d11.png') });
  await page.waitForFunction(() => !L.uiState.turnBannerVisible &&
    document.querySelector('#hud6a-turn-banner')?.classList.contains('hidden'));

  const initial = await page.evaluate(async () => {
    L.renderer.alignCamera3DToFront(S, true);
    await __measureFrames(12);
    const gl = R.gl;
    const eye = [...R.camera.eyePos];
    const buffers = new Set([...R.cache._map].filter(([name]) =>
      /^(terrain:|bldg:|prop:)/.test(name) && name !== 'terrain:grid').map(([, b]) => b.buf));
    let hoverStaticWrites = 0;
    const saved = {};
    for (const key of ['bufferData', 'bufferSubData']) {
      saved[key] = gl[key];
      gl[key] = function (...args) {
        if (buffers.has(gl.getParameter(gl.ARRAY_BUFFER_BINDING))) hoverStaticWrites++;
        return saved[key].apply(this, args);
      };
    }
    window.finishHover = () => {
      Object.assign(gl, saved);
      return { hoverStaticWrites, hoverEyeDrift: Math.hypot(...eye.map((v, i) => v - R.camera.eyePos[i])) };
    };
    const craters = R._cleanRoadsTelemetry.cratersWorld.filter(c => c.cz >= 20 && c.cx >= 0 && c.cx <= 36);
    const meanZ = craters.reduce((s, c) => s + c.cz, 0) / craters.length;
    const stdDevZ = Math.sqrt(craters.reduce((s, c) => s + (c.cz - meanZ) ** 2, 0) / craters.length);
    return { stdDevZ, craters: craters.length, version: new URL(document.querySelector('script[type=module]').src).search };
  });
  await page.mouse.move(720, 630);
  await page.mouse.move(1190, 585, { steps: 16 });
  await page.mouse.move(935, 850, { steps: 8 });
  const hover = await page.evaluate(() => finishHover());

  const buildings = await page.evaluate(async () => {
    const gl = R.gl, w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
    window.capture = () => {
      L.renderer.render(S, L.uiState);
      const pixels = new Uint8Array(w * h * 4);
      gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      return pixels;
    };
    // Invert the projected horizontal plane at pixel centres. Walk the complete
    // rectangle once, independently of colour, with the WebGL bottom-left origin.
    window.scan = (pixels, y, x0, x1, z0, z1, visit) => {
      const m = R.camera.vpMat;
      const corners = [];
      for (const x of [x0, x1]) for (const z of [z0, z1]) {
        const project = i => m[i]*x + m[i+4]*y + m[i+8]*z + m[i+12];
        corners.push([w * (.5 + .5 * project(0)/project(3)), h * (.5 + .5 * project(1)/project(3))]);
      }
      const xs = corners.map(c => c[0]), ys = corners.map(c => c[1]);
      if (Math.min(...xs) < 0 || Math.max(...xs) >= w || Math.min(...ys) < 0 || Math.max(...ys) >= h)
        throw Error('Projected test region is clipped');
      const right = Math.ceil(Math.max(...xs)), top = Math.ceil(Math.max(...ys));
      for (let j = Math.floor(Math.min(...ys)); j < top; j++) {
        const v = 2 * (j + .5) / h - 1;
        const d = m[1] - v*m[3], e = m[9] - v*m[11], f = v*(m[7]*y + m[15]) - m[5]*y - m[13];
        for (let i = Math.floor(Math.min(...xs)); i < right; i++) {
          const u = 2 * (i + .5) / w - 1;
          const a = m[0] - u*m[3], b = m[8] - u*m[11], c = u*(m[7]*y + m[15]) - m[4]*y - m[12];
          const det = a*e - b*d;
          const x = (c*e - b*f)/det, z = (a*f - c*d)/det;
          if (x < x0 || x > x1 || z < z0 || z > z1) continue;
          const k = (j*w + i)*4;
          const r = pixels[k], g = pixels[k+1], blue = pixels[k+2];
          visit(x, z, .299*r + .587*g + .114*blue, r < g || g < blue, k);
        }
      }
    };
    window.stats = samples => {
      if (!samples.length) throw Error('Empty pixel sample');
      samples.sort((a, b) => a-b);
      return { n: samples.length, mean: samples.reduce((a,b) => a+b, 0) / samples.length,
        p95: samples[Math.ceil(.95*samples.length)-1], max: samples.at(-1) };
    };
    window.pose = async (x, z, dist, pitch) => {
      R.setOverviewOpticalAnchor(x, .45, z, { immediate: true, dist, pitch, yaw: 0, screenUpBias: 0, followUnitId: null });
      await __measureFrames(8);
    };
    S.selectedUnitId = S.hoverTile = null;
    S.highlights.move = [];
    S.smokeTiles = [];
    // Resolve the full component from an interior cell. The zero-based map
    // puts a street at x=10 and x=14, adjacent to the requested footprints.
    const anchors = [8, 12];
    for (const gx of anchors) R.openBuildingCutAtTile(S, gx, 9, 30000);
    // Steep inspection angle keeps the roadside lights off the measured plane.
    await pose(21, 18, 13.5, 1.42);
    const blocks = anchors.map(gx => R._buildingComponents[R.getBuildingCutRec(gx, 9).componentId].cells);
    // Capture material RGB immediately after the plans, before drifting debris
    // or effects. All brightness/white-pixel checks use the final composite.
    const pending = new Set(blocks.flat().map(b => b.cutBuf.buf));
    const material = new Uint8Array(w * h * 4);
    const draw = gl.drawArrays;
    let pixels;
    try {
      gl.drawArrays = function (...args) {
        draw.apply(this, args);
        if (pending.size && pending.delete(gl.getParameter(gl.ARRAY_BUFFER_BINDING)) && !pending.size)
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, material);
      };
      pixels = capture();
    } finally {
      gl.drawArrays = draw;
    }
    if (pending.size) throw Error('Missing cutaway draws');
    const result = blocks.map(cells => {
      const rec = cells[0];
      if (!cells.every(b => b.wantCut && b.currentCut === 1)) throw Error('Incomplete cutaway');
      const x0 = Math.min(...cells.map(b => b.wx + b.floorBounds.minX));
      const x1 = Math.max(...cells.map(b => b.wx + b.floorBounds.maxX));
      const z0 = Math.min(...cells.map(b => b.wz + b.floorBounds.minZ));
      const z1 = Math.max(...cells.map(b => b.wz + b.floorBounds.maxZ));
      const floors = [], caps = [], partitions = [];
      let whitePixels = 0, coldPixels = 0, materialPixels = 0;
      // Measure the empty rooms before placing squads, so helmets and insignia
      // cannot contaminate the floor or hide a bright partition.
      scan(pixels, rec.maxCutY, x0+.03, x1-.03, z0+.03, z1-.03, (x,z,luma,cold,k) => {
        if (luma > 200) whitePixels++;
        if (material[k] > 0) materialPixels++;
        if (material[k] < material[k+1] || material[k+1] < material[k+2]) coldPixels++;
        const edge = Math.min(x-x0,x1-x,z-z0,z1-z);
        const seam = Math.abs(x - 2*Math.round(x/2));
        const mid = Math.abs(z-(z0+z1)/2);
        if (edge < .17) caps.push(luma);
        else if (edge > .32 && mid > .22 && seam < .04) partitions.push(luma);
        else if (edge > .36 && mid > .26 && seam > .2) floors.push(luma);
      });
      return { gx: [...new Set(cells.map(b => b.gx))], gy: [...new Set(cells.map(b => b.gy))],
        floor: stats(floors), cap: stats(caps), partition: stats(partitions), whitePixels, coldPixels, materialPixels };
    });
    const soldiers = S.units.filter(u => u.alive && u.team === 'player' && ['inf','ass'].includes(u.typeId));
    window.restoreTroops = soldiers.map(u => ({ u, x: u.x, y: u.y }));
    window.place = (u, x, y) => {
      u.x = x; u.y = y;
      R._invalidateUnitWorldMatsEntry(u.uid);
      R._staticSlotCache?.delete(u.uid);
    };
    [[7,9],[9,8],[11,9],[13,8]].forEach(([x,y], i) => place(soldiers[i], x, y));
    L.ui.updateHud(S, L.uiState);
    await pose(21, 18, 13.5, 1.02);
    return result;
  });
  await shot('cutsmoke1_cutaway_muted_floor_and_wall_caps');

  const smoke = await page.evaluate(async () => {
    for (const { u, x, y } of restoreTroops) place(u, x, y);
    R.resetBuildingCutawayImmediate();
    const tile = (x, y) => ({ x, y, expiresTurn: S.turn + 2, turnsLeft: 2 });
    S.smokeTiles = [tile(10, 7), { ...tile(10, 8), expiresTurn: S.turn }, { ...tile(10, 6), turnsLeft: 0 }];
    capture();
    const single = { maxSmokeY: R._maxSmokeY, layers: R._smoke3dLayerRanges.map(r => r.count),
      triangles: R._lastSmoke3dTriangles, zones: R._lastActiveSmokeZonesCount };
    const corridors = [];
    // Test the literal coordinates in cutaway, then the unobstructed alley
    // between the same two components with the buildings at full height.
    for (const gx of [11, 10]) {
      R.resetBuildingCutawayImmediate();
      S.smokeTiles = [];
      if (gx === 11) for (let y = 6; y <= 9; y++) R.openBuildingCutAtTile(S, gx, y, 30000);
      const cx = gx * 2 + 1;
      await pose(cx, 16, 14, 1.15);
      const clear = capture();
      S.smokeTiles = [6,7,8,9].map(y => tile(gx, y));
      const perf = await __measureFrames(80);
      const samples = [];
      let changed = 0;
      for (let frame = 0; frame < 3; frame++) {
        await __measureFrames(8);
        const pixels = capture();
        scan(pixels, 1.3, cx-.8, cx+.8, 12, 20, (x,z,luma,cold,k) => {
          samples.push(luma);
          const before = .299*clear[k] + .587*clear[k+1] + .114*clear[k+2];
          if (Math.abs(before - luma) > 5) changed++;
        });
      }
      // The real composite above includes tinted kerbs behind translucent
      // edges. Check the actual smoke pass over black separately for RGB order.
      const gl = R.gl, draw = R._renderVolumetricSmoke3D;
      const clearColor = gl.getParameter(gl.COLOR_CLEAR_VALUE);
      const isolated = new Uint8Array(clear.length);
      try {
        R._renderVolumetricSmoke3D = function (...args) {
          gl.clearColor(0, 0, 0, 1);
          gl.clear(gl.COLOR_BUFFER_BIT);
          draw.apply(this, args);
          gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, isolated);
        };
        L.renderer.render(S, L.uiState);
      } finally {
        R._renderVolumetricSmoke3D = draw;
        gl.clearColor(...clearColor);
        L.renderer.render(S, L.uiState);
      }
      let smokePixels = 0, coldPixels = 0;
      for (let k = 0; k < isolated.length; k += 4) {
        if (isolated[k] > 0) smokePixels++;
        if (isolated[k] < isolated[k+1] || isolated[k+1] < isolated[k+2]) coldPixels++;
      }
      const opacity = [];
      for (let i = 0; i < R._smoke3dVbo.count; i += R._smoke3dVertsPerPuff)
        opacity.push(R._smoke3dCpuBuf[i*11+9]);
      corridors.push({ gx, ...stats(samples), smokePixels, coldPixels, changed, perf,
        tiles: R._lastActiveSmokeZonesCount, triangles: R._lastSmoke3dTriangles,
        draws: R._lastSmoke3dDrawCalls, opacity: [...new Set(opacity)] });
    }
    return { single, corridors };
  });
  await shot('cutsmoke2_4cell_alley_smoke_corridor_translucent');

  const overview = await page.evaluate(async () => {
    S.smokeTiles = [];
    L.renderer.alignCamera3DToFullOverview(S, true);
    const apc = S.units.find(u => u.alive && u.team === 'player' && u.typeId === 'apc');
    S.selectedUnitId = apc.uid;
    S.highlights.move = [];
    for (let y = 10; y <= 12; y++) for (let x = 1; x <= 15; x++) {
      if (!S.units.some(u => u.alive && u.x === x && u.y === y)) S.highlights.move.push({ x, y, cost: 1 });
    }
    L.ui.updateHud(S, L.uiState);
    R._flatLinesForceRefresh = true;
    await __measureFrames(14);
    return { staticDrawCount: __staticDrawCount(), subgrids: R._craterDrapedSubgridCount,
      craterFrames: R._craterFrameCount, perf: await __measureFrames(100) };
  });
  await shot('cutsmoke3_full_overview_craters_and_hud_final');

  const report = { ...budget, ...initial, ...hover, buildings, ...smoke, overview,
    cutawayFloorMeanLuma: buildings.map(b => b.floor.mean),
    cutawayWallCapP95Luma: Math.max(...buildings.flatMap(b => [b.cap.p95, b.partition.p95])),
    corridorSmokeP95Luma: Math.max(...smoke.corridors.map(c => c.p95)),
    maxCorridorSmokeLuma: Math.max(...smoke.corridors.map(c => c.max)),
    maxSmokeY: smoke.single.maxSmokeY,
    p95FrameMs: Math.max(...[budget.perfOverview, overview.perf, ...smoke.corridors.map(c => c.perf)].map(p => p.p95FrameMs)) };
  const json = JSON.stringify(report, null, 2);
  fs.writeFileSync(path.join(refs, 'astra_cutaway_corridor_smoke_audit_d3d11.json'), json);
  console.log(json);
  assert.match(report.version, /^\?v=[\da-f]+$/);
  assert.equal(hover.hoverEyeDrift, 0);
  assert.equal(hover.hoverStaticWrites, 0);
  assert.ok(initial.craters >= 3 && initial.stdDevZ >= .45);
  assert.equal(overview.staticDrawCount, 64);
  assert.equal(overview.craterFrames, 0);
  assert.ok(overview.subgrids >= 3);
  for (const b of buildings) {
    assert.equal(b.gx.length, 3);
    assert.deepEqual(b.gy, [8, 9]);
    assert.ok(b.floor.n > 1000 && b.cap.n > 500 && b.partition.n > 100);
    assert.ok(b.floor.mean >= 38 && b.floor.mean <= 72);
    assert.ok(b.cap.mean > b.floor.mean && b.partition.mean > b.floor.mean);
    assert.ok(b.materialPixels > b.floor.n + b.cap.n);
    assert.equal(b.whitePixels, 0);
    assert.equal(b.coldPixels, 0);
  }
  assert.ok(report.cutawayWallCapP95Luma <= 92);
  assert.ok(report.maxSmokeY >= 2 && smoke.single.zones === 1);
  assert.deepEqual(smoke.single.layers.map(n => n / 240), [6, 5, 4, 3]);
  for (const c of smoke.corridors) {
    assert.equal(c.tiles, 4);
    assert.equal(c.draws, 4);
    assert.ok(c.triangles < 4 * smoke.single.triangles && c.triangles > 2 * smoke.single.triangles);
    assert.deepEqual(c.opacity.sort(), [1, 2].map(n => Math.fround(1/Math.sqrt(1+.55*n))).sort());
    assert.ok(c.n > 10000 && c.changed > .6*c.n && c.smokePixels > 10000);
    assert.ok(c.mean >= 62 && c.mean <= 96);
    assert.equal(c.coldPixels, 0);
  }
  assert.ok(report.corridorSmokeP95Luma <= 124 && report.maxCorridorSmokeLuma <= 122);
  assert.ok(report.p95FrameMs <= 16.8);
  console.log('[astra-cutaway-corridor-smoke] PASS');
});

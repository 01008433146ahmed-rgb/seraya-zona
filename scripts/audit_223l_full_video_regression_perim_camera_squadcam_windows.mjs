import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';

const args = process.argv.slice(2);
function getArg(name, def) {
  const idx = args.indexOf(name);
  return idx >= 0 && idx + 1 < args.length ? args[idx + 1] : def;
}

const TARGET_URL = getArg('--url', 'http://127.0.0.1:8765/');
const OUT_DIR = getArg('--out-dir', path.resolve('tmp_223l_local_verify'));
const SHOT_PREFIX = getArg('--prefix', '223l_local');
const EXPECT_CACHE_BUST = getArg('--expect-v', '');
fs.mkdirSync(OUT_DIR, { recursive: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function measureFrameStats(page, frames = 75) {
  return page.evaluate((count) => new Promise((resolve) => {
    const dts = [];
    let last = performance.now();
    const step = (now) => {
      dts.push(now - last);
      last = now;
      if (dts.length >= count) {
        const sorted = dts.slice(6).sort((a, b) => a - b);
        const p95 = sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] || 0;
        const avg = sorted.reduce((a, b) => a + b, 0) / Math.max(1, sorted.length);
        resolve({ p95FrameMs: +p95.toFixed(2), avgFrameMs: +avg.toFixed(2) });
      } else {
        requestAnimationFrame(step);
      }
    };
    requestAnimationFrame(step);
  }), frames);
}

async function sampleSceneLuma(page) {
  const buf = await page.screenshot({ type: 'png' });
  const b64 = buf.toString('base64');
  return page.evaluate(async (b64Str) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64Str}`;
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
    const off = document.createElement('canvas');
    off.width = img.width;
    off.height = img.height;
    const ctx = off.getContext('2d');
    ctx.drawImage(img, 0, 0);
    const full = ctx.getImageData(0, 0, off.width, off.height).data;
    let fsum = 0, fn = 0;
    for (let i = 0; i < full.length; i += 64) {
      fsum += 0.2126 * full[i] + 0.7152 * full[i + 1] + 0.0722 * full[i + 2];
      fn++;
    }
    return +(fsum / Math.max(1, fn)).toFixed(2);
  }, b64);
}

async function clickRosterUnit(page, uid) {
  await page.locator(`#hud6a-squad-strip .hud6a-sq-tile[data-uid="${uid}"]`).first().click();
  await sleep(360);
}

async function projectUnitScreenNorm(page, uid) {
  return page.evaluate((targetUid) => {
    const loop = window.__gzLoop;
    const s = loop.state;
    const r3d = loop.renderer.renderer3d;
    const u = s.units.find((x) => x && x.uid === targetUid);
    if (!u || !r3d?.camera) return null;
    const pos = r3d.getUnitVisualWorldPos?.(s, u) || [(u.x + 0.5) * 2.0, 0, (u.y + 0.5) * 2.0];
    const wy = r3d._sampleGroundY ? r3d._sampleGroundY(pos[0], pos[2]) : (pos[1] || 0);
    const vw = r3d.viewW || r3d.canvas?.clientWidth || 1920;
    const vh = r3d.viewH || r3d.canvas?.clientHeight || 1080;
    const scr = r3d.camera.projectToScreen(pos[0], wy, pos[2], vw, vh);
    if (!scr) return null;
    return {
      px: scr.x,
      py: scr.y,
      xNorm: +(scr.x / Math.max(1, vw)).toFixed(4),
      yNorm: +(scr.y / Math.max(1, vh)).toFixed(4)
    };
  }, uid);
}

async function projectTileClient(page, gx, gy) {
  return page.evaluate(({ gx, gy }) => {
    const loop = window.__gzLoop;
    const r3d = loop.renderer.renderer3d;
    const scr = r3d.projectTileToScreen(loop.state, gx, gy, 0.08);
    const rect = r3d.canvas.getBoundingClientRect();
    if (!scr) return null;
    return { x: rect.left + scr.x, y: rect.top + scr.y };
  }, { gx, gy });
}

async function measureHudOverlaps(page) {
  return page.evaluate(() => {
    const sels = [
      '#hud6a-top-bar', '#hud6a-cam-dock', '#hud6a-minimap-box',
      '#hud6a-bottom-left', '#hud6a-bottom-actions', '#hud6a-squad-strip', '#hud6a-end-turn'
    ];
    const rects = [];
    for (const s of sels) {
      const el = document.querySelector(s);
      if (!el) continue;
      const cs = getComputedStyle(el);
      if (cs.display === 'none' || cs.visibility === 'hidden' || parseFloat(cs.opacity) < 0.05) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 2 && r.height > 2) rects.push({ s, r });
    }
    let overlaps = 0;
    for (let i = 0; i < rects.length; i++) {
      for (let j = i + 1; j < rects.length; j++) {
        const a = rects[i].r, b = rects[j].r;
        const ox = Math.max(0, Math.min(a.right, b.right) - Math.max(a.left, b.left));
        const oy = Math.max(0, Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top));
        if (ox > 3 && oy > 3) overlaps++;
      }
    }
    return overlaps;
  });
}

async function main() {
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

  const consoleErrors = [];
  const pageErrors = [];
  const failures = [];
  const assertCheck = (cond, msg) => {
    if (!cond) failures.push(msg);
  };

  const report = {
    url: TARGET_URL,
    ok: false,
    screenshots: {},
    metrics: {},
    failures
  };

  try {
    const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
    const page = await context.newPage();
    page.on('console', (m) => {
      if (m.type() === 'error') {
        const txt = m.text();
        if (!txt.includes('favicon.ico')) consoleErrors.push(txt);
      }
    });
    page.on('pageerror', (e) => pageErrors.push(String(e)));

    const loadedScriptUrls = [];
    page.on('response', (resp) => {
      const u = resp.url();
      if (u.includes('/src/') || u.includes('/styles/')) loadedScriptUrls.push(u);
    });

    await page.goto(TARGET_URL, { waitUntil: 'domcontentloaded', timeout: 45000 });
    await page.waitForFunction(() => Boolean(window.__gzLoop && window.__gzLoop.ui), null, { timeout: 35000 });

    if (EXPECT_CACHE_BUST) {
      const hasExpectedV = loadedScriptUrls.some((u) => u.includes(`?v=${EXPECT_CACHE_BUST}`));
      const staleRefs = loadedScriptUrls.filter((u) => u.includes('?v=') && !u.includes(`?v=${EXPECT_CACHE_BUST}`));
      report.metrics.cacheBustVerified = hasExpectedV && staleRefs.length === 0;
      report.metrics.staleVersionRefsCount = staleRefs.length;
      assertCheck(hasExpectedV, `Expected ?v=${EXPECT_CACHE_BUST} in loaded assets`);
      assertCheck(staleRefs.length === 0, `Found stale ?v= asset URLs: ${staleRefs.join(', ')}`);
    }

    await page.evaluate(() => {
      window.__gzLoop.startMatch({
        scenarioId: 'bakhmut',
        difficulty: 'medium',
        weather: 'clear',
        playerFaction: 'blue',
        skipFlyover: true,
        skipOpsBrief: true,
        skipSeamless: true
      });
    });
    await page.waitForFunction(() => Boolean(
      window.__gzLoop?.inGame &&
      window.__gzLoop?.state?.units?.length > 10 &&
      window.__gzLoop?.renderer?.renderer3d?.available
    ), null, { timeout: 35000 });
    await sleep(500);

    // ═══════════════════════════════════════════════════════════════════════════
    // 1. TURN 1 START FRAME (BEFORE ANY CLICKS!) + LIT WINDOWS & OUTSKIRTS CHECK
    // ═══════════════════════════════════════════════════════════════════════════
    const startSnap = await page.evaluate(() => {
      const loop = window.__gzLoop;
      const s = loop.state;
      const r3d = loop.renderer.renderer3d;
      const selId = s.selectedUnitId;
      const sel = s.units.find((u) => u && u.uid === selId);
      const pos = sel ? (r3d.getUnitVisualWorldPos?.(s, sel) || [(sel.x + 0.5) * 2, 0, (sel.y + 0.5) * 2]) : [0, 0, 0];
      const wy = r3d._sampleGroundY ? r3d._sampleGroundY(pos[0], pos[2]) : 0;
      const vw = r3d.viewW || r3d.canvas?.clientWidth || 1920;
      const vh = r3d.viewH || r3d.canvas?.clientHeight || 1080;
      const scr = r3d.camera.projectToScreen(pos[0], wy, pos[2], vw, vh);
      const xNorm = scr ? +(scr.x / Math.max(1, vw)).toFixed(4) : -1;
      const yNorm = scr ? +(scr.y / Math.max(1, vh)).toFixed(4) : -1;
      const outCut = r3d._outskirtsCuttableRecords || [];
      let peakedCount = r3d._peakedGableOutskirtsCutBuildingsCount || 0;
      for (const ob of outCut) {
        if (ob.isPeakedGable || (ob.roofKind && ob.roofKind !== 'flat_ruberoid_parapet')) peakedCount++;
      }
      return {
        startSelUid: selId,
        startSelType: sel?.typeId || '',
        startSelCallsign: sel?.callsign || '',
        startUnitXNorm: xNorm,
        startUnitYNorm: yNorm,
        outerLitWindowsDrawActive: Boolean(r3d._outerLitWindowsDrawActive),
        outerLitWindowsTrisCount: r3d._outerLitWindowsTrisCount || 0,
        outerLitRatioPct: r3d._outerLitWindowsTelemetry?.litRatioPct ?? 0,
        playableZoneLitWindowsCount: r3d._outerLitWindowsTelemetry?.playableZoneLitWindowsCount ?? 0,
        peakedGableOutskirtsCutBuildingsCount: peakedCount,
        cuttableOutskirtsBuildingsCount: outCut.length
      };
    });

    const overviewMeanLuma = await sampleSceneLuma(page);
    const shot1 = path.join(OUT_DIR, `${SHOT_PREFIX}_start_st2_centered_crisp_90deg_perim_lit_windows_1080p.png`);
    await page.screenshot({ path: shot1 });
    report.screenshots.shot1_start_st2 = shot1;

    report.metrics.startUnitXNorm = startSnap.startUnitXNorm;
    report.metrics.startUnitYNorm = startSnap.startUnitYNorm;
    report.metrics.startUnitXCenterDelta = +Math.abs(startSnap.startUnitXNorm - 0.500).toFixed(4);
    report.metrics.outerLitWindowsDrawActive = startSnap.outerLitWindowsDrawActive;
    report.metrics.outerLitWindowsTrisCount = startSnap.outerLitWindowsTrisCount;
    report.metrics.outerLitRatioPct = startSnap.outerLitRatioPct;
    report.metrics.peakedGableOutskirtsCutBuildingsCount = startSnap.peakedGableOutskirtsCutBuildingsCount;
    report.metrics.overviewMeanLuma = overviewMeanLuma;

    assertCheck(Math.abs(startSnap.startUnitXNorm - 0.500) <= 0.012, `Start unit xNorm ${startSnap.startUnitXNorm} outside 0.500 ± 0.012`);
    assertCheck(startSnap.outerLitWindowsDrawActive === true, `outerLitWindowsDrawActive is false`);
    assertCheck(startSnap.outerLitWindowsTrisCount > 100, `outerLitWindowsTrisCount=${startSnap.outerLitWindowsTrisCount} <= 100`);
    assertCheck(startSnap.peakedGableOutskirtsCutBuildingsCount === 0, `peakedGableOutskirtsCutBuildingsCount=${startSnap.peakedGableOutskirtsCutBuildingsCount} !== 0`);
    assertCheck(overviewMeanLuma > 18 && overviewMeanLuma < 92, `overviewMeanLuma=${overviewMeanLuma} outside (18, 92)`);

    // Gather all 13 mobile player squads
    const rosterInfo = await page.evaluate(() => {
      const s = window.__gzLoop.state;
      const allies = s.units
        .filter((u) => u && u.alive && u.team === 'player' && !u.embarkedInId && u.typeId !== 'hq_bunker')
        .map((u) => ({ uid: u.uid, typeId: u.typeId, x: u.x, y: u.y, ap: u.ap, maxAp: u.maxAp, callsign: u.callsign || '' }));
      const asses = allies.filter((u) => u.typeId === 'ass').sort((a, b) => a.x - b.x);
      const uavs = allies.filter((u) => u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || u.typeId === 'rec' || u.typeId === 'uav').sort((a, b) => a.x - b.x);
      const mors = allies.filter((u) => u.typeId === 'mor' || u.typeId === 'mortar').sort((a, b) => a.x - b.x);
      const tnks = allies.filter((u) => u.typeId === 'tnk').sort((a, b) => a.x - b.x);
      const btr = allies.find((u) => u.typeId === 'ifv' || u.typeId === 'apc' || u.typeId === 'btr') || allies.find((u) => u.x <= 4 && u.typeId !== 'ass');
      const reb = allies.find((u) => u.typeId === 'ew' || u.typeId === 'reb' || u.typeId === 'rer_station');
      // Find tank <-> mortar adjacent rotation pair (prefer leftmost ТНК-1 <-> МН-1)
      let rotTank = null;
      let rotMortar = null;
      for (const t of tnks) {
        for (const m of mors) {
          if (Math.max(Math.abs(t.x - m.x), Math.abs(t.y - m.y)) === 1) {
            rotTank = t;
            rotMortar = m;
            break;
          }
        }
        if (rotTank && rotMortar) break;
      }
      // Find ШТ-1 adjacent to БТР
      let stNearBtr = asses[0] || null;
      if (btr) {
        const adjAss = asses.find((a) => Math.hypot(a.x - btr.x, a.y - btr.y) <= 2.5);
        if (adjAss) stNearBtr = adjAss;
      }
      return {
        allies,
        st1: stNearBtr,
        st2: allies.find((u) => u.uid === s.selectedUnitId) || asses[1] || asses[0],
        uav1: uavs[0] || null,
        uav2: uavs[uavs.length - 1] || null,
        mn1: rotMortar,
        tnk1: rotTank,
        btr,
        reb
      };
    });
    assertCheck(rosterInfo.allies.length === 13, `Expected 13 player squads, got ${rosterInfo.allies.length}`);

    // ═══════════════════════════════════════════════════════════════════════════
    // 2. ALL 13 SQUADS `ov:movePerim` AUDIT (90.0°, 0 THRESHOLDS, 1 LOOP, 0 OCCLUSION, PO-2 SOUTH VISIBILITY)
    // ═══════════════════════════════════════════════════════════════════════════
    let totalThresholdsAcross13 = 0;
    let totalDiagSegsAcross13 = 0;
    let maxComponentsAcross13 = 1;
    let minComponentsAcross13 = 1;
    let totalOpenEndpointsAcross13 = 0;
    let totalOccludedSegsByUncutBldgsOrFence = 0;
    const southBorderCheckedSquads = {};

    const southSquadUids = new Set([
      rosterInfo.mn1?.uid,
      rosterInfo.uav1?.uid,
      rosterInfo.uav2?.uid,
      rosterInfo.reb?.uid,
      rosterInfo.st2?.uid
    ].filter((x) => x != null));

    for (const sq of rosterInfo.allies) {
      await clickRosterUnit(page, sq.uid);
      const perimAudit = await page.evaluate(({ uid, checkSouth }) => {
        const loop = window.__gzLoop;
        const s = loop.state;
        const r3d = loop.renderer.renderer3d;
        const g = r3d._lastMovePerimJordanGraph || {};
        const segs = g.segments || [];
        const worldW = s.width * 2.0;
        const worldH = s.height * 2.0;
        const bldgs = (r3d._buildings || []).filter((b) => b && !b.isOutskirts);

        let diagCount = 0;
        let non90Corners = 0;
        let occludedByUncutOrFence = 0;
        let southFenceRunLenM = 0;
        const southScreenPts = [];

        for (let i = 0; i < segs.length; i++) {
          const sg = segs[i];
          const dx = sg.x1 - sg.x0;
          const dz = sg.z1 - sg.z0;
          if (Math.abs(dx) > 1e-4 && Math.abs(dz) > 1e-4) diagCount++;

          // Check midpoint & quarter-points against uncut 4-story building meshes and outer PO-2 concrete wall
          for (const t of [0.25, 0.5, 0.75]) {
            const px = sg.x0 + dx * t;
            const pz = sg.z0 + dz * t;
            // Outer PO-2 concrete wall/pillars occupy <= 0.14m inside 0 / worldW / worldH
            if (px < 0.16 || px > worldW - 0.16 || pz < 0.16 || pz > worldH - 0.16) {
              occludedByUncutOrFence++;
              break;
            }
            if (!r3d._globalBuildingCutaway) {
              let insideUncutMesh = false;
              for (let bi = 0; bi < bldgs.length; bi++) {
                const b = bldgs[bi];
                if ((b.currentCut || 0) >= 0.5) continue;
                const fs = b.facadeSpec || { w: 1.6, d: 1.6, cxOff: 0, czOff: 0 };
                const bx = b.wx + (fs.cxOff || 0);
                const bz = b.wz + (fs.czOff || 0);
                // Strictly inside solid 3D wall/plinth footprint (excluding street sidewalk outside plinth!)
                if (Math.abs(px - bx) < fs.w * 0.5 - 0.03 && Math.abs(pz - bz) < fs.d * 0.5 - 0.03) {
                  // Only allow if selected unit itself is inside this building cell
                  const selU = s.units.find((u) => u && u.uid === uid);
                  if (!(selU && selU.x === b.gx && selU.y === b.gy)) {
                    insideUncutMesh = true;
                    break;
                  }
                }
              }
              if (insideUncutMesh) {
                occludedByUncutOrFence++;
                break;
              }
            }
          }

          // Track southern border run along south PO-2 fence (`z ≈ worldH - 0.36`)
          if (Math.abs(dz) < 1e-4 && Math.abs(sg.z0 - (worldH - 0.36)) < 0.08) {
            southFenceRunLenM += Math.abs(dx);
            const mx = (sg.x0 + sg.x1) * 0.5;
            const vw = r3d.viewW || 1920;
            const vh = r3d.viewH || 1080;
            const scr = r3d.camera.projectToScreen(mx, sg.y0, sg.z0, vw, vh);
            if (scr && scr.visible) southScreenPts.push({ x: Math.round(scr.x), y: Math.round(scr.y) });
          }
        }

        // Verify exact 90.0° turns at all corner junctions of each loop
        for (const lp of (g.loops || [])) {
          const vs = lp.vertices || [];
          const n = vs.length;
          for (let i = 0; i < n; i++) {
            const p0 = vs[(i + n - 1) % n];
            const p1 = vs[i];
            const p2 = vs[(i + 1) % n];
            const ux = p1[0] - p0[0], uz = p1[2] - p0[2];
            const vx = p2[0] - p1[0], vz = p2[2] - p1[2];
            const lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
            if (lu < 1e-4 || lv < 1e-4) continue;
            const dot = (ux * vx + uz * vz) / (lu * lv);
            // Either collinear subdivision (dot ≈ 1.0) or exact 90.0° corner (|dot| <= 1e-3)
            if (Math.abs(dot) > 1e-3 && Math.abs(dot - 1.0) > 1e-3) non90Corners++;
          }
        }

        return {
          thresholds: (r3d._lastBuildingEntryThresholds || []).length,
          diagCount: diagCount + (g.diagonalPerimSegmentsCount || 0) + non90Corners,
          components: g.connectedPerimComponentsCount ?? g.loopsCount ?? 0,
          openEndpoints: g.openEndpointVerticesCount ?? 0,
          occludedByUncutOrFence,
          southFenceRunLenM: +southFenceRunLenM.toFixed(2),
          southScreenPts: checkSouth ? southScreenPts : []
        };
      }, { uid: sq.uid, checkSouth: southSquadUids.has(sq.uid) });

      totalThresholdsAcross13 += perimAudit.thresholds;
      totalDiagSegsAcross13 += perimAudit.diagCount;
      if (perimAudit.components > maxComponentsAcross13) maxComponentsAcross13 = perimAudit.components;
      if (perimAudit.components < minComponentsAcross13) minComponentsAcross13 = perimAudit.components;
      totalOpenEndpointsAcross13 += perimAudit.openEndpoints;
      totalOccludedSegsByUncutBldgsOrFence += perimAudit.occludedByUncutOrFence;

      if (southSquadUids.has(sq.uid)) {
        // Sample actual rendered canvas pixels around the southern white edge points to prove 100% visibility over road!
        const buf = await page.screenshot({ type: 'png' });
        const b64 = buf.toString('base64');
        const visRatio = await page.evaluate(async ({ b64Str, pts }) => {
          if (!pts || pts.length === 0) return 0;
          const img = new Image();
          img.src = `data:image/png;base64,${b64Str}`;
          await new Promise((res, rej) => { img.onload = res; img.onerror = rej; });
          const off = document.createElement('canvas');
          off.width = img.width;
          off.height = img.height;
          const ctx = off.getContext('2d');
          ctx.drawImage(img, 0, 0);
          let brightHits = 0;
          let validPts = 0;
          for (const pt of pts) {
            if (pt.x < 10 || pt.x >= off.width - 10 || pt.y < 10 || pt.y >= off.height - 90) continue;
            validPts++;
            const d = ctx.getImageData(pt.x - 3, pt.y - 4, 7, 9).data;
            let maxL = 0;
            for (let i = 0; i < d.length; i += 4) {
              const l = 0.2126 * d[i] + 0.7152 * d[i + 1] + 0.0722 * d[i + 2];
              if (l > maxL) maxL = l;
            }
            if (maxL >= 95) brightHits++;
          }
          return validPts > 0 ? +(brightHits / validPts).toFixed(2) : 1;
        }, { b64Str: b64, pts: perimAudit.southScreenPts });
        southBorderCheckedSquads[sq.typeId + '_' + sq.uid] = {
          southFenceRunLenM: perimAudit.southFenceRunLenM,
          southWhiteEdgeVisibleRatio: visRatio
        };
        assertCheck(perimAudit.southFenceRunLenM >= 1.5, `Squad uid=${sq.uid} (${sq.typeId}) missing south PO-2 run`);
        assertCheck(visRatio >= 0.75, `Squad uid=${sq.uid} (${sq.typeId}) south PO-2 white line occluded (visRatio=${visRatio})`);
      }
    }

    report.metrics.buildingEntryThresholdsCount = totalThresholdsAcross13;
    report.metrics.diagonalPerimSegmentsCount = totalDiagSegsAcross13;
    report.metrics.connectedPerimComponentsMin = minComponentsAcross13;
    report.metrics.connectedPerimComponentsMax = maxComponentsAcross13;
    report.metrics.openEndpointVerticesCount = totalOpenEndpointsAcross13;
    report.metrics.occludedPerimSegmentsByUncutBuildingsCount = totalOccludedSegsByUncutBldgsOrFence;
    report.metrics.southBorderCheckedSquads = southBorderCheckedSquads;

    assertCheck(totalThresholdsAcross13 === 0, `buildingEntryThresholdsCount=${totalThresholdsAcross13} !== 0`);
    assertCheck(totalDiagSegsAcross13 === 0, `diagonalPerimSegmentsCount=${totalDiagSegsAcross13} !== 0`);
    assertCheck(minComponentsAcross13 === 1 && maxComponentsAcross13 === 1, `connectedPerimComponents=${minComponentsAcross13}..${maxComponentsAcross13} !== 1`);
    assertCheck(totalOpenEndpointsAcross13 === 0, `openEndpointVerticesCount=${totalOpenEndpointsAcross13} !== 0`);
    assertCheck(totalOccludedSegsByUncutBldgsOrFence === 0, `occludedPerimSegmentsByUncutBuildingsCount=${totalOccludedSegsByUncutBldgsOrFence} !== 0`);

    // Check [B] Global Cutaway slices 46 playable houses and 0 outskirts houses
    await page.keyboard.press('KeyB');
    await sleep(320);
    const globalCutCheck = await page.evaluate(() => {
      const r3d = window.__gzLoop.renderer.renderer3d;
      const playable = (r3d._buildings || []).filter((b) => b && !b.isOutskirts);
      const outskirts = (r3d._buildings || []).filter((b) => b && b.isOutskirts);
      return {
        playableTotal: playable.length,
        playableSlicedCount: playable.filter((b) => b.wantCut || (b.currentCut || 0) > 0.5).length,
        outskirtsSlicedByBCount: outskirts.filter((b) => b.wantCut || (b.currentCut || 0) > 0.1).length,
        cutawayInteriorPerimVerticesCount: r3d._lastMovePerimJordanGraph?.cutawayInteriorPerimVerticesCount ?? 0
      };
    });
    await page.keyboard.press('KeyB');
    await sleep(320);
    report.metrics.playableBuildingsSlicedByB = globalCutCheck.playableSlicedCount;
    report.metrics.outskirtsBuildingsSlicedByB = globalCutCheck.outskirtsSlicedByBCount;
    assertCheck(globalCutCheck.playableSlicedCount === 46, `[B] sliced ${globalCutCheck.playableSlicedCount} playable buildings, expected 46`);
    assertCheck(globalCutCheck.outskirtsSlicedByBCount === 0, `[B] sliced ${globalCutCheck.outskirtsSlicedByBCount} outskirts buildings, expected 0`);

    // ═══════════════════════════════════════════════════════════════════════════
    // 3. OVERVIEW CAMERA: WHEEL ZOOM, [E] 4-ANGLE ROTATION, HUD SHIELD, SMOOTH STEP
    // ═══════════════════════════════════════════════════════════════════════════
    // 3A. HUD `#hud6a-cam-dock` hover & click shield (`0` hover-warn-pill triggers!)
    await clickRosterUnit(page, rosterInfo.uav2.uid);
    await sleep(420);
    let hoverWarnPillTriggeredOverHudCount = 0;
    const dockSelectors = ['#hud6a-cam-zoom-out', '#hud6a-cam-zoom-in', '#hud6a-dock-rot-right', '#hud6a-dock-rot-left', '#hud6a-cam-mode-btn'];
    for (const sel of dockSelectors) {
      const loc = page.locator(sel).first();
      const box = await loc.boundingBox({ timeout: 4000 });
      if (!box) continue;
      await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
      await sleep(90);
      if (sel === '#hud6a-cam-zoom-out' || sel === '#hud6a-cam-zoom-in' || sel === '#hud6a-dock-rot-right' || sel === '#hud6a-dock-rot-left') {
        await page.mouse.click(box.x + box.width * 0.5, box.y + box.height * 0.5);
        await sleep(140);
      }
      const pillVisible = await page.evaluate(() => {
        const p = document.getElementById('hover-warn-pill');
        if (!p) return false;
        const cs = getComputedStyle(p);
        return !p.classList.contains('hidden') && cs.display !== 'none' && cs.visibility !== 'hidden' && parseFloat(cs.opacity || '1') > 0.05 && (p.textContent || '').trim().length > 0;
      });
      if (pillVisible) hoverWarnPillTriggeredOverHudCount++;
    }
    report.metrics.hoverWarnPillTriggeredOverHudCount = hoverWarnPillTriggeredOverHudCount;
    assertCheck(hoverWarnPillTriggeredOverHudCount === 0, `hoverWarnPillTriggeredOverHudCount=${hoverWarnPillTriggeredOverHudCount} !== 0`);

    // 3B. Axial wheel zoom with cursor in corner (300, 250) on ШТ-2 and БПЛА-2 (`22.4 -> 31.0 -> 11.5 -> 31.0 m`)
    let maxWheelLateralUnitShiftNorm = 0;
    for (const testUnit of [rosterInfo.st2, rosterInfo.uav2]) {
      await clickRosterUnit(page, testUnit.uid);
      // Settle selection pan spring & set starting zoom = 22.4m before measuring pure wheel zoom drift
      await page.evaluate((uid) => {
        const loop = window.__gzLoop;
        const r3d = loop.renderer.renderer3d;
        const u = loop.state.units.find((x) => x && x.uid === uid);
        if (u && r3d.setOverviewOpticalAnchor) {
          r3d.setOverviewOpticalAnchor((u.x + 0.5) * 2.0, 0.45, (u.y + 0.5) * 2.0, {
            dist: 22.4,
            pitch: 0.72,
            followUnitId: u.uid,
            immediate: true
          });
        }
      }, testUnit.uid);
      await sleep(160);
      const baseProj = await projectUnitScreenNorm(page, testUnit.uid);
      await page.mouse.move(300, 250);
      await sleep(60);
      // Zoom out to 31.0m
      for (let k = 0; k < 8; k++) {
        await page.mouse.wheel(0, 240);
        await sleep(45);
        const p = await projectUnitScreenNorm(page, testUnit.uid);
        maxWheelLateralUnitShiftNorm = Math.max(maxWheelLateralUnitShiftNorm, Math.abs(p.xNorm - baseProj.xNorm));
      }
      await sleep(220);
      // Zoom in to 11.5m
      for (let k = 0; k < 15; k++) {
        await page.mouse.wheel(0, -240);
        await sleep(45);
        const p = await projectUnitScreenNorm(page, testUnit.uid);
        maxWheelLateralUnitShiftNorm = Math.max(maxWheelLateralUnitShiftNorm, Math.abs(p.xNorm - baseProj.xNorm));
      }
      await sleep(220);
      // Zoom back out to 31.0m
      for (let k = 0; k < 15; k++) {
        await page.mouse.wheel(0, 240);
        await sleep(45);
        const p = await projectUnitScreenNorm(page, testUnit.uid);
        maxWheelLateralUnitShiftNorm = Math.max(maxWheelLateralUnitShiftNorm, Math.abs(p.xNorm - baseProj.xNorm));
      }
      await sleep(260);
    }
    maxWheelLateralUnitShiftNorm = +maxWheelLateralUnitShiftNorm.toFixed(4);
    report.metrics.maxWheelLateralUnitShiftNorm = maxWheelLateralUnitShiftNorm;
    assertCheck(maxWheelLateralUnitShiftNorm <= 0.010, `maxWheelLateralUnitShiftNorm=${maxWheelLateralUnitShiftNorm} > 0.010`);

    // Capture Screenshot #2 (`БПЛА-2` at `31.0 m` East Flank — Soviet panel blocks + lit windows + closed south perimeter, 0 warning pills)
    await page.mouse.move(10, 10);
    await sleep(160);
    const fpsOverview31m = await measureFrameStats(page, 75);
    report.metrics.p95FrameMsOverview31m = fpsOverview31m.p95FrameMs;
    assertCheck(fpsOverview31m.p95FrameMs <= 17.0, `p95FrameMsOverview31m=${fpsOverview31m.p95FrameMs} > 17.0`);

    const shot2 = path.join(OUT_DIR, `${SHOT_PREFIX}_uav2_east_flank_soviet_blocks_and_lit_windows_1080p.png`);
    await page.screenshot({ path: shot2 });
    report.screenshots.shot2_uav2_east_flank = shot2;

    // Capture Screenshot #6 (West flank `БТР`/`ШТ-1` at `31.0 m` — direct comparison with `02:00` of video)
    if (rosterInfo.btr) {
      await clickRosterUnit(page, rosterInfo.btr.uid);
      await page.evaluate((uid) => {
        const loop = window.__gzLoop;
        const r3d = loop.renderer.renderer3d;
        const u = loop.state.units.find((x) => x && x.uid === uid);
        if (u && r3d.setOverviewOpticalAnchor) {
          r3d.setOverviewOpticalAnchor((u.x + 0.5) * 2.0, 0.45, (u.y + 0.5) * 2.0, {
            dist: 31.0,
            pitch: 0.80,
            yaw: 0,
            followUnitId: u.uid,
            immediate: true
          });
        }
      }, rosterInfo.btr.uid);
      await page.mouse.move(10, 10);
      await sleep(260);
      const shot6 = path.join(OUT_DIR, `${SHOT_PREFIX}_west_flank_btr_soviet_outskirts_1080p.png`);
      await page.screenshot({ path: shot6 });
      report.screenshots.shot6_west_flank_btr = shot6;
    }

    // 3C. [E] Rotation across 0°, 90°, 180°, 270°, 0° on БПЛА-2 (`maxOverviewRotationUnitScreenDriftNorm <= 0.025`)
    await clickRosterUnit(page, rosterInfo.uav2.uid);
    await page.evaluate((uid) => {
      const loop = window.__gzLoop;
      const r3d = loop.renderer.renderer3d;
      const u = loop.state.units.find((x) => x && x.uid === uid);
      if (u && r3d.setOverviewOpticalAnchor) {
        r3d.setOverviewOpticalAnchor((u.x + 0.5) * 2.0, 0.45, (u.y + 0.5) * 2.0, {
          dist: 22.4,
          pitch: 0.72,
          yaw: 0,
          followUnitId: u.uid,
          immediate: true
        });
      }
    }, rosterInfo.uav2.uid);
    await sleep(220);
    const rotBase = await projectUnitScreenNorm(page, rosterInfo.uav2.uid);
    let maxOverviewRotationUnitScreenDriftNorm = 0;
    for (let step = 0; step < 4; step++) {
      await page.keyboard.press('KeyE');
      for (let sample = 0; sample < 8; sample++) {
        await sleep(65);
        const cur = await projectUnitScreenNorm(page, rosterInfo.uav2.uid);
        const drift = Math.hypot(cur.xNorm - rotBase.xNorm, cur.yNorm - rotBase.yNorm);
        if (drift > maxOverviewRotationUnitScreenDriftNorm) maxOverviewRotationUnitScreenDriftNorm = drift;
      }
    }
    maxOverviewRotationUnitScreenDriftNorm = +maxOverviewRotationUnitScreenDriftNorm.toFixed(4);
    report.metrics.maxOverviewRotationUnitScreenDriftNorm = maxOverviewRotationUnitScreenDriftNorm;
    assertCheck(maxOverviewRotationUnitScreenDriftNorm <= 0.025, `maxOverviewRotationUnitScreenDriftNorm=${maxOverviewRotationUnitScreenDriftNorm} > 0.025`);

    // 3D. Move БПЛА-2 2 tiles left (`2/4 AP` remaining), measuring `camera.target` every frame during & after flight
    const uavMoveTarget = await page.evaluate((uid) => {
      const s = window.__gzLoop.state;
      const u = s.units.find((x) => x && x.uid === uid);
      const mvs = s.highlights?.move || [];
      const cand = mvs.find((m) => m.x === u.x - 2 && m.y === u.y) || mvs.find((m) => Math.abs(m.x - u.x) === 2 && m.y === u.y) || mvs[0];
      return cand ? { gx: cand.x, gy: cand.y } : null;
    }, rosterInfo.uav2.uid);
    assertCheck(Boolean(uavMoveTarget), 'Could not find 2-tile left move target for БПЛА-2');

    if (uavMoveTarget) {
      const clickPt = await projectTileClient(page, uavMoveTarget.gx, uavMoveTarget.gy);
      await page.evaluate((uid) => {
        window.__uavCamTrace = [];
        window.__uavCamTracing = true;
        const r3d = window.__gzLoop.renderer.renderer3d;
        const rec = () => {
          if (!window.__uavCamTracing) return;
          window.__uavCamTrace.push({
            tx: r3d.camera.targetX,
            tz: r3d.camera.targetZ,
            marching: Boolean(r3d._unitMarches?.has?.(uid))
          });
          requestAnimationFrame(rec);
        };
        requestAnimationFrame(rec);
      }, rosterInfo.uav2.uid);

      await page.mouse.click(clickPt.x, clickPt.y);
      await sleep(1100);
      const moveTraceStats = await page.evaluate(() => {
        window.__uavCamTracing = false;
        const tr = window.__uavCamTrace || [];
        let lastMarchIdx = -1;
        let firstMarchIdx = -1;
        for (let i = 0; i < tr.length; i++) {
          if (tr[i].marching) {
            if (firstMarchIdx < 0) firstMarchIdx = i;
            lastMarchIdx = i;
          }
        }
        let maxStepAfterStop = 0;
        let duringMarchTravel = 0;
        if (firstMarchIdx >= 0 && lastMarchIdx >= firstMarchIdx) {
          duringMarchTravel = Math.hypot(
            tr[lastMarchIdx].tx - tr[firstMarchIdx].tx,
            tr[lastMarchIdx].tz - tr[firstMarchIdx].tz
          );
          for (let i = lastMarchIdx + 1; i < tr.length; i++) {
            const step = Math.hypot(tr[i].tx - tr[i - 1].tx, tr[i].tz - tr[i - 1].tz);
            if (step > maxStepAfterStop) maxStepAfterStop = step;
          }
        }
        return {
          samples: tr.length,
          duringMarchTravelM: +duringMarchTravel.toFixed(3),
          maxSingleFrameTargetStepAfterMoveStopM: +maxStepAfterStop.toFixed(4)
        };
      });
      report.metrics.duringMarchCameraTravelM = moveTraceStats.duringMarchTravelM;
      report.metrics.maxSingleFrameTargetStepAfterMoveStopM = moveTraceStats.maxSingleFrameTargetStepAfterMoveStopM;
      assertCheck(
        moveTraceStats.maxSingleFrameTargetStepAfterMoveStopM <= 0.04,
        `maxSingleFrameTargetStepAfterMoveStopM=${moveTraceStats.maxSingleFrameTargetStepAfterMoveStopM} > 0.04`
      );
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // 4. ROTATION `ТНК-1 <-> МН-1`: CONNECTED PERIMETER + 1ST-CLICK MAP SELECTION OF `МН-1`
    // ═══════════════════════════════════════════════════════════════════════════
    await clickRosterUnit(page, rosterInfo.tnk1.uid);
    await sleep(420);
    const mortarTileBeforeSwap = await page.evaluate((mUid) => {
      const m = window.__gzLoop.state.units.find((u) => u && u.uid === mUid);
      return { x: m.x, y: m.y };
    }, rosterInfo.mn1.uid);
    const swapClickPt = await projectTileClient(page, mortarTileBeforeSwap.x, mortarTileBeforeSwap.y);
    await page.mouse.click(swapClickPt.x, swapClickPt.y);
    await sleep(950);

    const postRotTankPerim = await page.evaluate(({ tUid, mUid }) => {
      const s = window.__gzLoop.state;
      const r3d = window.__gzLoop.renderer.renderer3d;
      const g = r3d._lastMovePerimJordanGraph || {};
      const tnk = s.units.find((u) => u && u.uid === tUid);
      const mor = s.units.find((u) => u && u.uid === mUid);
      return {
        selectedUid: s.selectedUnitId,
        tankRotated: Boolean(tnk?.rotatedThisTurn || tnk?.swappedThisTurn),
        mortarNewX: mor?.x ?? -1,
        mortarNewY: mor?.y ?? -1,
        swapHighlightsCount: (s.highlights?.swap || []).length,
        connectedComponents: g.connectedPerimComponentsCount ?? g.loopsCount ?? 0,
        diagSegments: g.diagonalPerimSegmentsCount ?? 0
      };
    }, { tUid: rosterInfo.tnk1.uid, mUid: rosterInfo.mn1.uid });

    report.metrics.postRotationConnectedComponents = postRotTankPerim.connectedComponents;
    assertCheck(postRotTankPerim.tankRotated === true, 'ТНК-1 <-> МН-1 rotation did not execute');
    assertCheck(postRotTankPerim.connectedComponents === 1, `postRotationConnectedComponents=${postRotTankPerim.connectedComponents} !== 1`);
    assertCheck(postRotTankPerim.swapHighlightsCount === 0, `swapHighlightsCount=${postRotTankPerim.swapHighlightsCount} !== 0 after rotation`);

    // Now click МН-1 directly on the 3D map with a SINGLE click!
    const mortarNewScreenPt = await projectTileClient(page, postRotTankPerim.mortarNewX, postRotTankPerim.mortarNewY);
    await page.mouse.click(mortarNewScreenPt.x, mortarNewScreenPt.y);
    await sleep(360);

    const afterFirstClickOnMortar = await page.evaluate((mUid) => {
      const s = window.__gzLoop.state;
      const r3d = window.__gzLoop.renderer.renderer3d;
      const g = r3d._lastMovePerimJordanGraph || {};
      const toasts = Array.from(document.querySelectorAll('.toast, .hud-toast, #toast-container *'))
        .map((el) => (el.textContent || '').trim())
        .filter(Boolean);
      const hasErrToast = toasts.some((t) => /невозможн|уже ротирован|нельзя|ошибк/i.test(t));
      return {
        selectedUid: s.selectedUnitId,
        firstMapClickSelectedMortarAfterRotation: s.selectedUnitId === mUid,
        errorToastOnAllySelectClick: hasErrToast,
        mortarConnectedComponents: g.connectedPerimComponentsCount ?? g.loopsCount ?? 0
      };
    }, rosterInfo.mn1.uid);

    report.metrics.firstMapClickSelectedMortarAfterRotation = afterFirstClickOnMortar.firstMapClickSelectedMortarAfterRotation;
    report.metrics.errorToastOnAllySelectClick = afterFirstClickOnMortar.errorToastOnAllySelectClick;
    assertCheck(afterFirstClickOnMortar.firstMapClickSelectedMortarAfterRotation === true, '1st map click did not select rotated МН-1');
    assertCheck(afterFirstClickOnMortar.errorToastOnAllySelectClick === false, 'Error toast triggered when clicking rotated ally on map');

    const shot3 = path.join(OUT_DIR, `${SHOT_PREFIX}_post_rotation_connected_perim_and_mortar_selected_1080p.png`);
    await page.screenshot({ path: shot3 });
    report.screenshots.shot3_post_rotation_mortar = shot3;

    // ═══════════════════════════════════════════════════════════════════════════
    // 5. SQUADCAM 360° AUDIT — HOTSPOT 1 (`ШТ-1` ADJACENT TO `БТР`: 2-PASS FADE & LEVEL EYE)
    // ═══════════════════════════════════════════════════════════════════════════
    await clickRosterUnit(page, rosterInfo.st1.uid);
    await sleep(320);
    // Step ШТ-1 directly adjacent to БТР (1 tile North or East of БТР, as at 02:06-02:19 of video) so БТР sweeps right through SquadCam foreground!
    const adjBtrTile = await page.evaluate(({ stUid, btrUid }) => {
      const s = window.__gzLoop.state;
      const st = s.units.find((u) => u && u.uid === stUid);
      const btr = s.units.find((u) => u && u.uid === btrUid);
      if (!st || !btr) return null;
      if (Math.hypot(st.x - btr.x, st.y - btr.y) <= 1.45) return null;
      const mvs = s.highlights?.move || [];
      const cands = [
        { x: btr.x + 1, y: btr.y },
        { x: btr.x, y: btr.y - 1 },
        { x: btr.x - 1, y: btr.y }
      ];
      for (const c of cands) {
        if (mvs.some((m) => m.x === c.x && m.y === c.y)) return c;
      }
      return null;
    }, { stUid: rosterInfo.st1.uid, btrUid: rosterInfo.btr.uid });
    if (adjBtrTile) {
      const adjPt = await projectTileClient(page, adjBtrTile.x, adjBtrTile.y);
      await page.mouse.click(adjPt.x, adjPt.y);
      await page.waitForFunction(() => (window.__gzLoop?.renderer?.renderer3d?._unitMarches?.size || 0) === 0, null, { timeout: 10000 });
      await sleep(250);
      await clickRosterUnit(page, rosterInfo.st1.uid);
      await sleep(220);
    }
    await page.mouse.move(10, 10);
    await page.keyboard.press('KeyV');
    await sleep(750);

    await page.evaluate((btrUid) => {
      window.__btrOrbitTrace = [];
      window.__btrOrbitTracing = true;
      const r3d = window.__gzLoop.renderer.renderer3d;
      const rec = () => {
        if (!window.__btrOrbitTracing) return;
        const alpha = r3d._squadVehAlphaMap?.get?.(btrUid);
        window.__btrOrbitTrace.push({
          eyeY: r3d.camera.eyePos[1],
          vehAlpha: alpha != null ? alpha : 1.0,
          twoPass: Boolean(r3d._lastTwoPassVehFadeActive),
          twoPassDraws: r3d._lastTwoPassVehDrawCalls || 0,
          yaw: r3d._squadCam?.yaw ?? 0
        });
        requestAnimationFrame(rec);
      };
      requestAnimationFrame(rec);
    }, rosterInfo.btr.uid);

    let capturedMidFadeShot = false;
    const shot4 = path.join(OUT_DIR, `${SHOT_PREFIX}_squadcam_btr_depth_prepass_smooth_fade_1080p.png`);
    for (let step = 0; step < 4; step++) {
      await page.keyboard.press('KeyE');
      for (let tick = 0; tick < 12; tick++) {
        await sleep(45);
        if (!capturedMidFadeShot) {
          const midState = await page.evaluate((btrUid) => {
            const loop = window.__gzLoop;
            const r3d = loop.renderer.renderer3d;
            const btr = loop.state.units.find((u) => u && u.uid === btrUid);
            const a = r3d._squadVehAlphaMap?.get?.(btrUid) ?? 1.0;
            const vw = r3d.viewW || 1920;
            const vh = r3d.viewH || 1080;
            const sp = btr ? r3d.camera.projectToScreen((btr.x + 0.5) * 2.0, 0.75, (btr.y + 0.5) * 2.0, vw, vh) : null;
            const inFrame = Boolean(sp && sp.visible && sp.x > vw * 0.18 && sp.x < vw * 0.84 && sp.y > vh * 0.25 && sp.y < vh * 0.84);
            return { a, twoPass: Boolean(r3d._lastTwoPassVehFadeActive), inFrame };
          }, rosterInfo.btr.uid);
          if (midState.twoPass && midState.inFrame && midState.a >= 0.36 && midState.a <= 0.74) {
            await page.screenshot({ path: shot4 });
            capturedMidFadeShot = true;
          }
        }
      }
    }

    const btrOrbitStats = await page.evaluate(() => {
      window.__btrOrbitTracing = false;
      const tr = window.__btrOrbitTrace || [];
      let minEyeY = Infinity, maxEyeY = -Infinity;
      let maxAlphaJump = 0;
      let minAlpha = 1.0, maxAlpha = 0.0;
      let twoPassFrames = 0;
      for (let i = 0; i < tr.length; i++) {
        const eY = tr[i].eyeY;
        if (eY < minEyeY) minEyeY = eY;
        if (eY > maxEyeY) maxEyeY = eY;
        const a = tr[i].vehAlpha;
        if (a < minAlpha) minAlpha = a;
        if (a > maxAlpha) maxAlpha = a;
        if (tr[i].twoPass) twoPassFrames++;
        if (i > 0) {
          const jump = Math.abs(a - tr[i - 1].vehAlpha);
          if (jump > maxAlphaJump) maxAlphaJump = jump;
        }
      }
      return {
        frames: tr.length,
        maxEyeYDeltaDuring360OrbitM: Number.isFinite(maxEyeY - minEyeY) ? +(maxEyeY - minEyeY).toFixed(4) : 0,
        maxSingleFrameVehicleAlphaJump: +maxAlphaJump.toFixed(4),
        minBtrAlpha: +minAlpha.toFixed(3),
        maxBtrAlpha: +maxAlpha.toFixed(3),
        twoPassFrames
      };
    });

    if (!capturedMidFadeShot) {
      // Position SquadCam at the exact mid-turn grazing angle where БТР sits in the lower-right/left foreground at ~0.48 alpha (2-pass depth-prepass active!)
      await page.evaluate(({ stUid, btrUid }) => {
        const s = window.__gzLoop.state;
        const r3d = window.__gzLoop.renderer.renderer3d;
        const st = s.units.find((u) => u && u.uid === stUid);
        const btr = s.units.find((u) => u && u.uid === btrUid);
        if (st && btr && r3d._squadCam) {
          // SquadCam eye sits behind ШТ-1 along (-cos(yaw), sin(yaw)) or similar; sweep 16 angles to pick the one where BTR projects into [0.22..0.78, 0.45..0.82] with twoPass fade!
          const dx = (btr.x - st.x) * 2.0;
          const dz = (btr.y - st.y) * 2.0;
          // Camera forward from eye->squad is ( -dx, -dz ) when eye is on BTR side -> freeYaw = atan2(dz, -dx) + 0.42
          const targetYaw = Math.atan2(dz, -dx) + 0.44;
          r3d._squadCam.freeYaw = targetYaw;
          r3d._squadCam.curForwardYaw = targetYaw;
          r3d._squadCam.orbitDurationMs = 0;
        }
      }, { stUid: rosterInfo.st1.uid, btrUid: rosterInfo.btr.uid });
      await sleep(260);
      await page.screenshot({ path: shot4 });
    }
    report.screenshots.shot4_squadcam_btr_fade = shot4;

    report.metrics.maxEyeYDeltaDuring360OrbitM = btrOrbitStats.maxEyeYDeltaDuring360OrbitM;
    report.metrics.maxSingleFrameVehicleAlphaJump = btrOrbitStats.maxSingleFrameVehicleAlphaJump;
    report.metrics.btrTwoPassFadeFrames = btrOrbitStats.twoPassFrames;

    assertCheck(btrOrbitStats.maxEyeYDeltaDuring360OrbitM <= 0.02, `maxEyeYDeltaDuring360OrbitM=${btrOrbitStats.maxEyeYDeltaDuring360OrbitM} > 0.02`);
    assertCheck(btrOrbitStats.maxSingleFrameVehicleAlphaJump <= 0.16, `maxSingleFrameVehicleAlphaJump=${btrOrbitStats.maxSingleFrameVehicleAlphaJump} > 0.16`);
    assertCheck(btrOrbitStats.twoPassFrames > 0, `Expected 2-pass vehicle depth-prepass fade frames > 0`);

    // Exit SquadCam back to Overview
    await page.keyboard.press('KeyV');
    await sleep(550);

    // ═══════════════════════════════════════════════════════════════════════════
    // 6. SQUADCAM 360° AUDIT — HOTSPOT 2 (`ШТ-2` IN NARROW NORTHERN ALLEY BETWEEN TWO 4-STORY BUILDINGS)
    // ═══════════════════════════════════════════════════════════════════════════
    await clickRosterUnit(page, rosterInfo.st2.uid);
    await sleep(360);

    const narrowAlleyTarget = await page.evaluate((st2Uid) => {
      const s = window.__gzLoop.state;
      const u = s.units.find((x) => x && x.uid === st2Uid);
      const mvs = s.highlights?.move || [];
      const isBldg = (gx, gy) => {
        const t = s.grid?.[gy]?.[gx]?.type;
        return t === 'building' || t === 'urban_block';
      };
      const isWalkableOpen = (gx, gy) => {
        const t = s.grid?.[gy]?.[gx]?.type;
        return Boolean(t && t !== 'building' && t !== 'urban_block' && t !== 'water');
      };
      // Prefer reachable open street tile north of ШТ-2 that still leaves >= 1 AP (dist <= 3) and is flanked by buildings on W&E or N&S!
      const scored = [];
      for (const m of mvs) {
        if (!isWalkableOpen(m.x, m.y)) continue;
        const occ = s.units.find((o) => o && o.alive && o.x === m.x && o.y === m.y && o.uid !== st2Uid);
        if (occ) continue;
        const wePinch = isBldg(m.x - 1, m.y) && isBldg(m.x + 1, m.y);
        const nsPinch = isBldg(m.x, m.y - 1) && isBldg(m.x, m.y + 1);
        const adjBldgs =
          (isBldg(m.x - 1, m.y) ? 1 : 0) +
          (isBldg(m.x + 1, m.y) ? 1 : 0) +
          (isBldg(m.x, m.y - 1) ? 1 : 0) +
          (isBldg(m.x, m.y + 1) ? 1 : 0);
        if (!wePinch && !nsPinch && adjBldgs < 2) continue;
        const stepDist = Math.abs(m.x - u.x) + Math.abs(m.y - u.y);
        const leavesAp = (m.cost != null ? m.cost < u.ap : stepDist < u.ap) ? 1 : 0;
        const score = (wePinch || nsPinch ? 100 : 40) + leavesAp * 30 + adjBldgs * 10 - Math.abs(stepDist - 2) * 3;
        scored.push({ x: m.x, y: m.y, wePinch, nsPinch, score });
      }
      scored.sort((a, b) => b.score - a.score);
      return scored[0] || null;
    }, rosterInfo.st2.uid);

    assertCheck(Boolean(narrowAlleyTarget), 'Could not find narrow alley tile between 4-story buildings for ШТ-2');
    if (narrowAlleyTarget) {
      const alleyClick = await projectTileClient(page, narrowAlleyTarget.x, narrowAlleyTarget.y);
      await page.mouse.click(alleyClick.x, alleyClick.y);
      await page.waitForFunction(() => (window.__gzLoop?.renderer?.renderer3d?._unitMarches?.size || 0) === 0, null, { timeout: 10000 });
      await sleep(260);
      // Refresh Turn-2 fresh AP on ШТ-2 inside the narrow northern alley (matching 02:56-03:04 of player video) so `ov:movePerim` is LIVE during the 360° SquadCam orbit!
      await page.evaluate((st2Uid) => {
        const loop = window.__gzLoop;
        const u = loop.state.units.find((x) => x && x.uid === st2Uid);
        if (u) {
          u.ap = u.maxAp || 5;
          u.moveApSpentThisTurn = 0;
          u.infantryMoveLockedThisTurn = false;
        }
      }, rosterInfo.st2.uid);
      await clickRosterUnit(page, rosterInfo.st1.uid);
      await clickRosterUnit(page, rosterInfo.st2.uid);
      await page.evaluate(() => window.__gzLoop.clearHoverOnCameraRotate?.());
      await sleep(240);

      // Enter SquadCam in the narrow alley!
      await page.keyboard.press('KeyV');
      await sleep(750);

      const alleyGroundVerts = await page.evaluate(() => {
        const r3d = window.__gzLoop.renderer.renderer3d;
        return r3d.cache?._map?.get?.('ov:ground')?.count || 0;
      });
      report.metrics.squadCamAlleyPerimGroundVerts = alleyGroundVerts;
      assertCheck(alleyGroundVerts > 100, `Expected SquadCam narrow-alley ov:ground perimeter verts > 100, got ${alleyGroundVerts}`);

      const fpsSquadCam = await measureFrameStats(page, 75);
      report.metrics.p95FrameMsSquadCam = fpsSquadCam.p95FrameMs;
      assertCheck(fpsSquadCam.p95FrameMs <= 17.0, `p95FrameMsSquadCam=${fpsSquadCam.p95FrameMs} > 17.0`);

      await page.evaluate((st2Uid) => {
        const s = window.__gzLoop.state;
        const r3d = window.__gzLoop.renderer.renderer3d;
        window.__alleyStartRebuilds = r3d._lastMoveGridRebuildCount || 0;
        const snap0 = r3d._lastMoveGridVertsSnapshot || new Float32Array(0);
        window.__alleyBasePerimY = [];
        for (let i = 1; i < snap0.length; i += 11) window.__alleyBasePerimY.push(snap0[i]);
        window.__alleyOrbitTrace = [];
        window.__alleyOrbitTracing = true;

        const rec = () => {
          if (!window.__alleyOrbitTracing) return;
          const u = s.units.find((x) => x && x.uid === st2Uid);
          const pos = r3d.getUnitVisualWorldPos?.(s, u) || [(u.x + 0.5) * 2, 0, (u.y + 0.5) * 2];
          const wy = r3d._sampleGroundY ? r3d._sampleGroundY(pos[0], pos[2]) : 0;
          const vw = r3d.viewW || 1920;
          const vh = r3d.viewH || 1080;
          const scr = r3d.camera.projectToScreen(pos[0], wy + 0.85, pos[2], vw, vh);
          const xNorm = scr ? scr.x / Math.max(1, vw) : 0.5;
          const eye = r3d.camera.eyePos;

          // Check if eye is inside ANY uncut building wall (`currentCut < 0.90 && !fullCullNearCamera`)
          let wallClip = false;
          for (const b of (r3d._buildings || [])) {
            if (!b) continue;
            if (b.fullCullNearCamera || b._frameSliced || (b.currentCut || 0) >= 0.90) continue;
            const d = r3d._pointDistToBuildingXZ(b, eye[0], eye[2]);
            if (d < 0.12 && eye[1] < (b.wy || 0) + (b.fullHeight || 4.5)) {
              wallClip = true;
              break;
            }
          }

          let maxYJump = 0;
          const curSnap = r3d._lastMoveGridVertsSnapshot || new Float32Array(0);
          const baseY = window.__alleyBasePerimY;
          for (let i = 1, k = 0; i < curSnap.length && k < baseY.length; i += 11, k++) {
            const dy = Math.abs(curSnap[i] - baseY[k]);
            if (dy > maxYJump) maxYJump = dy;
          }

          window.__alleyOrbitTrace.push({
            xNorm,
            eyeY: eye[1],
            wallClip,
            rebuildsDelta: (r3d._lastMoveGridRebuildCount || 0) - window.__alleyStartRebuilds,
            maxYJump
          });
          requestAnimationFrame(rec);
        };
        requestAnimationFrame(rec);
      }, rosterInfo.st2.uid);

      // Full 360° via [E] (4 steps) + Full 360° via [Q] (4 steps), capturing Screenshot #5 at transverse 90° cross-alley turn!
      const shot5 = path.join(OUT_DIR, `${SHOT_PREFIX}_squadcam_narrow_alley_centered_90deg_turn_1080p.png`);
      let capturedAlley90Shot = false;
      for (let step = 0; step < 4; step++) {
        await page.keyboard.press('KeyE');
        await sleep(520);
        if (step === 0 && !capturedAlley90Shot) {
          // Verify cross-street look through sliced wall (if alley runs N-S, 90° looks E/W across the narrow alley!)
          await page.screenshot({ path: shot5 });
          capturedAlley90Shot = true;
        }
      }
      for (let step = 0; step < 4; step++) {
        await page.keyboard.press('KeyQ');
        await sleep(520);
      }

      const alleyStats = await page.evaluate(() => {
        window.__alleyOrbitTracing = false;
        const tr = window.__alleyOrbitTrace || [];
        let maxXDrift = 0;
        let minEyeY = Infinity, maxEyeY = -Infinity;
        let wallClips = 0;
        let maxRebuilds = 0;
        let maxPerimYJump = 0;
        for (const f of tr) {
          const xd = Math.abs(f.xNorm - 0.500);
          if (xd > maxXDrift) maxXDrift = xd;
          if (f.eyeY < minEyeY) minEyeY = f.eyeY;
          if (f.eyeY > maxEyeY) maxEyeY = f.eyeY;
          if (f.wallClip) wallClips++;
          if (f.rebuildsDelta > maxRebuilds) maxRebuilds = f.rebuildsDelta;
          if (f.maxYJump > maxPerimYJump) maxPerimYJump = f.maxYJump;
        }
        return {
          frames: tr.length,
          maxSquadScreenXDriftFromCenterNorm: +maxXDrift.toFixed(4),
          maxAlleyEyeYDeltaM: Number.isFinite(maxEyeY - minEyeY) ? +(maxEyeY - minEyeY).toFixed(4) : 0,
          wallClipDarkFlashFramesCount: wallClips,
          perimVboRebuildsDuring360SquadCamOrbit: maxRebuilds,
          perimVertexYJumpDuringOrbitM: +maxPerimYJump.toFixed(5)
        };
      });

      report.screenshots.shot5_squadcam_narrow_alley = shot5;
      report.metrics.maxSquadScreenXDriftFromCenterNorm = alleyStats.maxSquadScreenXDriftFromCenterNorm;
      report.metrics.wallClipDarkFlashFramesCount = alleyStats.wallClipDarkFlashFramesCount;
      report.metrics.perimVboRebuildsDuring360SquadCamOrbit = alleyStats.perimVboRebuildsDuring360SquadCamOrbit;
      report.metrics.perimVertexYJumpDuringOrbitM = alleyStats.perimVertexYJumpDuringOrbitM;

      assertCheck(alleyStats.maxSquadScreenXDriftFromCenterNorm <= 0.035, `maxSquadScreenXDriftFromCenterNorm=${alleyStats.maxSquadScreenXDriftFromCenterNorm} > 0.035`);
      assertCheck(alleyStats.wallClipDarkFlashFramesCount === 0, `wallClipDarkFlashFramesCount=${alleyStats.wallClipDarkFlashFramesCount} !== 0`);
      assertCheck(alleyStats.perimVboRebuildsDuring360SquadCamOrbit === 0, `perimVboRebuildsDuring360SquadCamOrbit=${alleyStats.perimVboRebuildsDuring360SquadCamOrbit} !== 0`);
      assertCheck(alleyStats.perimVertexYJumpDuringOrbitM === 0, `perimVertexYJumpDuringOrbitM=${alleyStats.perimVertexYJumpDuringOrbitM} !== 0`);

      await page.keyboard.press('KeyV');
      await sleep(500);
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // 7. 1280x720 VIEWPORT REGRESSION PASS
    // ═══════════════════════════════════════════════════════════════════════════
    const hudOverlaps1080p = await measureHudOverlaps(page);
    report.metrics.hudOverlaps1080p = hudOverlaps1080p;
    assertCheck(hudOverlaps1080p === 0, `hudOverlaps1080p=${hudOverlaps1080p} !== 0`);

    await page.setViewportSize({ width: 1280, height: 720 });
    await sleep(360);
    await clickRosterUnit(page, rosterInfo.uav1.uid);
    await sleep(420);
    const proj720 = await projectUnitScreenNorm(page, rosterInfo.uav1.uid);
    const hudOverlaps720p = await measureHudOverlaps(page);
    const fps720p = await measureFrameStats(page, 65);
    report.metrics.unitCenterXNorm720p = proj720.xNorm;
    report.metrics.hudOverlaps720p = hudOverlaps720p;
    report.metrics.p95FrameMs720p = fps720p.p95FrameMs;

    assertCheck(Math.abs(proj720.xNorm - 0.500) <= 0.012, `720p unit xNorm=${proj720.xNorm} outside 0.500 ± 0.012`);
    assertCheck(hudOverlaps720p === 0, `hudOverlaps720p=${hudOverlaps720p} !== 0`);
    assertCheck(fps720p.p95FrameMs <= 17.0, `p95FrameMs720p=${fps720p.p95FrameMs} > 17.0`);

    report.metrics.consoleErrorsCount = consoleErrors.length;
    report.metrics.pageErrorsCount = pageErrors.length;
    assertCheck(consoleErrors.length === 0, `consoleErrorsCount=${consoleErrors.length}: ${consoleErrors.join(' | ')}`);
    assertCheck(pageErrors.length === 0, `pageErrorsCount=${pageErrors.length}: ${pageErrors.join(' | ')}`);

    report.ok = failures.length === 0;
  } finally {
    await browser.close();
  }

  const outJson = path.join(OUT_DIR, `${SHOT_PREFIX}_audit_report.json`);
  fs.writeFileSync(outJson, JSON.stringify(report, null, 2), 'utf8');
  console.log(JSON.stringify(report, null, 2));

  if (!report.ok) {
    console.error(`[audit_223l] FAILED (${failures.length} failures):`, failures);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[audit_223l] FATAL:', err);
  process.exit(1);
});

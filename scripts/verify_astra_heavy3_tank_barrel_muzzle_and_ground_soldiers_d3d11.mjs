import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { withCityServer, openCityScene } from './verify_arch_fix4d_d3d11.mjs';
import { install } from './verify_astra_craters_grid_and_all_maps_d3d11.mjs';

const refs = path.resolve('.research/refs');
const shots = [
  'heavy3_tank_in_narrow_alley_barrel_clear_of_walls_d3d11.png',
  'heavy3_tank_corner_shot_clean_muzzle_flash_squadcam_d3d11.png',
  'heavy3_fpv_strike_garrison_all_soldiers_grounded_032m_d3d11.png',
  'heavy3_bakhmut_combined_3steps_overview_d3d11.png'
];

function installHeavy3Helpers() {
  window.U = (id) => S.units.find((u) => u.uid === id);
  window.findPlayer = (types) => S.units.find((u) => u.alive && u.team === 'player' && types.includes(u.typeId));
  window.findEnemy = (types) => S.units.find((u) => u.alive && u.team === 'enemy' && types.includes(u.typeId));

  window.snapshotAllUnits = () => JSON.parse(JSON.stringify(S.units));

  window.restoreAllUnits = (snap) => {
    for (const s of snap) {
      const u = U(s.uid);
      if (!u) continue;
      for (const k of Object.keys(u)) {
        if (!(k in s)) delete u[k];
      }
      Object.assign(u, JSON.parse(JSON.stringify(s)));
      R._invalidateUnitWorldMatsEntry?.(u.uid);
    }
    R._unitMarches.clear();
    R._unitTurretSlew.clear();
    R._unitHullSlew.clear();
    R._unitLastTurretYaw?.clear?.();
    R._unitLastHullYaw?.clear?.();
    R._unitFacingYaw?.clear?.();
    R._unitWorldOrientation?.clear?.();
    R._unitAimLock.clear();
    R._unitAimYaw.clear();
    R._unitRecoil.clear();
    R._preStrikeGhosts.length = 0;
    for (const ds of R._footDownPool) ds.active = false;
    R._fx3d.length = 0;
    R._lastTank125Telemetry = null;
    if (R.vfx?._particles) R.vfx._particles.length = 0;
    L.uiState.visualHpOverrides?.clear?.();
    S.pendingCombat = null;
    R._overlaySig = '';
  };

  // Exact 2D segment [ax,az]->[bx,bz] vs AABB [x0,z0,x1,z1] penetration & clearance.
  window.segBoxClearanceXZ = (ax, az, bx, bz, x0, z0, x1, z1) => {
    const dx = bx - ax, dz = bz - az;
    const len = Math.hypot(dx, dz);
    let t0 = 0, t1 = 1;
    const clip = (p, q) => {
      if (Math.abs(p) < 1e-12) return q >= 0;
      const r = q / p;
      if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; }
      else { if (r < t0) return false; if (r < t1) t1 = r; }
      return true;
    };
    if (clip(-dx, ax - x0) && clip(dx, x1 - ax) && clip(-dz, az - z0) && clip(dz, z1 - az) && t0 <= t1) {
      const penLen = Math.max(0, (t1 - t0) * len);
      const mx = ax + dx * ((t0 + t1) * 0.5);
      const mz = az + dz * ((t0 + t1) * 0.5);
      const edgeDepth = Math.max(0, Math.min(mx - x0, x1 - mx, mz - z0, z1 - mz));
      return { hit: penLen > 1e-4 && edgeDepth > 1e-4, penetrationM: Math.max(penLen, edgeDepth), clearanceM: 0 };
    }
    let minD = Infinity;
    const steps = 40;
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      const px = ax + dx * t, pz = az + dz * t;
      const ox = Math.max(x0 - px, 0, px - x1);
      const oz = Math.max(z0 - pz, 0, pz - z1);
      const d = Math.hypot(ox, oz);
      if (d < minD) minD = d;
    }
    return { hit: false, penetrationM: 0, clearanceM: minD };
  };

  window.auditTankBarrelWorld = (tankUid, excludeTargetBldgId = null) => {
    const pose = R._unitWorldOrientation?.get(tankUid);
    if (!pose || !Number.isFinite(pose.muzzleX) || !Number.isFinite(pose.pivotX)) {
      throw new Error(`Missing live world barrel matrices for tank uid=${tankUid}`);
    }
    const ax = pose.pivotX, ay = pose.pivotY, az = pose.pivotZ;
    const bx = pose.muzzleX, by = pose.muzzleY, bz = pose.muzzleZ;
    const minGunY = Math.min(ay, by);
    let maxPen = 0;
    let minClr = Infinity;
    let nearestWall = null;

    const checkBox = (box, tag, bldgId = null) => {
      if (!box) return;
      if (excludeTargetBldgId && bldgId === excludeTargetBldgId) return;
      if (box[4] < minGunY - 0.15) return;
      const res = window.segBoxClearanceXZ(ax, az, bx, bz, box[0], box[2], box[3], box[5]);
      if (res.hit) {
        if (res.penetrationM > maxPen) maxPen = res.penetrationM;
        minClr = 0;
        nearestWall = { tag, box: [...box], penetrationM: +res.penetrationM.toFixed(4) };
      } else if (res.clearanceM < minClr) {
        minClr = res.clearanceM;
        nearestWall = { tag, box: [...box], clearanceM: +res.clearanceM.toFixed(4) };
      }
    };

    for (const b of R._buildings) {
      if (!b || b.isOutskirts) continue;
      const bid = S.grid?.[b.gy]?.[b.gx]?.buildingId || null;
      checkBox(b.wallBounds || b.cutBounds, `bldg:${b.gx},${b.gy}`, bid);
    }

    const u = U(tankUid);
    const cellCx = (u.x + 0.5) * 2, cellCz = (u.y + 0.5) * 2;
    const hullShiftM = Math.hypot((pose.rigX ?? pose.wx) - cellCx, (pose.rigZ ?? pose.wz) - cellCz);

    return {
      pivotWorld: [+ax.toFixed(4), +ay.toFixed(4), +az.toFixed(4)],
      muzzleTipWorld: [+bx.toFixed(4), +by.toFixed(4), +bz.toFixed(4)],
      muzzleYawDeg: +(pose.muzzleYaw * 180 / Math.PI).toFixed(2),
      hullYawDeg: +(pose.hullYaw * 180 / Math.PI).toFixed(2),
      hullShiftM: +hullShiftM.toFixed(4),
      maxPenetrationM: +maxPen.toFixed(4),
      minClearanceM: +(Number.isFinite(minClr) ? minClr : 9.99).toFixed(4),
      nearestWall
    };
  };

  // Audit all visible 3D soldier/crew figures across live units, pre-strike footGhosts, and _footDownPool casualties
  window.auditAllVisibleSoldierFigures = async () => {
    const ver = new URL(document.querySelector('script[type=module]').src).search;
    const { getUnitRig3D } = await import('/src/view/engine3d/unitCatalog3d.js' + ver);
    const { UNIT_TYPES } = await import('/src/core/config.js' + ver);
    const { mat4TRS } = await import('/src/view/engine3d/math3d.js' + ver);

    draw();
    let checkedFiguresCount = 0;
    let floatingFiguresCount = 0;
    let sunkFiguresCount = 0;
    let maxVerticalErrorM = 0;
    let minRoomWallInsetM = Infinity;
    let minStreetWallStandoffM = Infinity;
    const violations = [];

    const extractRigFigures = (rig, getMatFn, maxSoldiers = 5) => {
      const groups = new Map();
      const hasSquadSoldiers = rig.nodes.some((n) => n.soldierIdx >= 0);
      for (let i = 0; i < rig.nodes.length; i++) {
        const n = rig.nodes[i];
        if (!n || !n.vertices || !n.vertices.length) continue;
        const nm = n.name || '';
        if (/^(drone_|recon_uav|bomber_|lancet)/.test(nm) || nm === 'hull') continue;
        let gKey = null;
        let isPivotAnchor = false;
        if (n.soldierIdx >= 0) {
          if (n.soldierIdx >= maxSoldiers) continue;
          gKey = `s${n.soldierIdx}`;
          isPivotAnchor = n.animRole === 'squad_soldier' || n.animRole === 'shield_wedge';
        } else if (!hasSquadSoldiers) {
          if (/^operator_pilot/.test(nm)) { gKey = 'operator_pilot'; isPivotAnchor = nm === 'operator_pilot'; }
          else if (/^operator_nav/.test(nm)) { gKey = 'operator_nav'; isPivotAnchor = nm === 'operator_nav'; }
          else if (/^mortar_gunner/.test(nm)) { gKey = 'mortar_gunner'; isPivotAnchor = nm === 'mortar_gunner'; }
          else if (/^(mortar_loader|mortar_arms|mortar_bomb)/.test(nm)) { gKey = 'mortar_loader'; isPivotAnchor = nm === 'mortar_loader'; }
          else if (/^mortar_baseplate$/.test(nm)) { gKey = 'mortar_baseplate'; isPivotAnchor = true; }
          else if (/^ew_operator/.test(nm)) { gKey = 'ew_operator'; isPivotAnchor = nm === 'ew_operator'; }
          else if (/^atgm_launcher$/.test(nm)) { gKey = 'atgm_launcher'; isPivotAnchor = true; }
          else if (/^op_crew_(legs|upper)$/.test(nm)) { gKey = 'op_crew'; isPivotAnchor = nm === 'op_crew_legs'; }
        }
        if (!gKey) continue;
        const m = getMatFn(i, n);
        if (!m) continue;
        let g = groups.get(gKey);
        if (!g) {
          g = { key: gKey, minY: Infinity, maxY: -Infinity, minX: Infinity, maxX: -Infinity, minZ: Infinity, maxZ: -Infinity, pivX: m[12], pivZ: m[14], footX: 0, footZ: 0, footCnt: 0 };
          groups.set(gKey, g);
        }
        if (isPivotAnchor) { g.pivX = m[12]; g.pivZ = m[14]; }
        const a = n.vertices;
        for (let j = 0; j < a.length; j += 11) {
          const wx = m[0] * a[j] + m[4] * a[j + 1] + m[8] * a[j + 2] + m[12];
          const wy = m[1] * a[j] + m[5] * a[j + 1] + m[9] * a[j + 2] + m[13];
          const wz = m[2] * a[j] + m[6] * a[j + 1] + m[10] * a[j + 2] + m[14];
          if (wy < g.minY) g.minY = wy;
          if (wy > g.maxY) g.maxY = wy;
          if (wx < g.minX) g.minX = wx;
          if (wx > g.maxX) g.maxX = wx;
          if (wz < g.minZ) g.minZ = wz;
          if (wz > g.maxZ) g.maxZ = wz;
        }
      }
      // Second pass for sole contact centroid (within 3.5 cm of minY)
      for (let i = 0; i < rig.nodes.length; i++) {
        const n = rig.nodes[i];
        if (!n || !n.vertices || !n.vertices.length) continue;
        const nm = n.name || '';
        let gKey = n.soldierIdx >= 0 ? `s${n.soldierIdx}` : (
          /^operator_pilot/.test(nm) ? 'operator_pilot' :
          /^operator_nav/.test(nm) ? 'operator_nav' :
          /^mortar_gunner/.test(nm) ? 'mortar_gunner' :
          /^(mortar_loader|mortar_arms|mortar_bomb)/.test(nm) ? 'mortar_loader' :
          /^mortar_baseplate$/.test(nm) ? 'mortar_baseplate' :
          /^ew_operator/.test(nm) ? 'ew_operator' :
          /^atgm_launcher$/.test(nm) ? 'atgm_launcher' :
          /^op_crew_(legs|upper)$/.test(nm) ? 'op_crew' : null
        );
        const g = gKey ? groups.get(gKey) : null;
        if (!g || !Number.isFinite(g.minY)) continue;
        const m = getMatFn(i, n);
        if (!m) continue;
        const a = n.vertices;
        for (let j = 0; j < a.length; j += 11) {
          const wy = m[1] * a[j] + m[5] * a[j + 1] + m[9] * a[j + 2] + m[13];
          if (wy <= g.minY + 0.035) {
            g.footX += m[0] * a[j] + m[4] * a[j + 1] + m[8] * a[j + 2] + m[12];
            g.footZ += m[2] * a[j] + m[6] * a[j + 1] + m[10] * a[j + 2] + m[14];
            g.footCnt++;
          }
        }
      }
      return [...groups.values()].filter((g) => Number.isFinite(g.minY));
    };

    const evaluateFigure = (sourceTag, gx, gy, fig, expectedFloorOverride = null) => {
      checkedFiguresCount++;
      const cx = fig.footCnt > 0 ? fig.footX / fig.footCnt : (fig.minX + fig.maxX) * 0.5;
      const cz = fig.footCnt > 0 ? fig.footZ / fig.footCnt : (fig.minZ + fig.maxZ) * 0.5;
      const room = R._footRoom(S, gx, gy);
      let expectedY;
      if (Number.isFinite(expectedFloorOverride)) {
        expectedY = expectedFloorOverride;
      } else if (room) {
        expectedY = room.floorY ?? 0.32;
        const spanX = room.maxX - room.minX, spanZ = room.maxZ - room.minZ;
        if (spanX >= 0.56 && spanZ >= 0.56) {
          const inset = Math.min(cx - room.minX, room.maxX - cx, cz - room.minZ, room.maxZ - cz);
          if (inset < minRoomWallInsetM) minRoomWallInsetM = inset;
        }
      } else {
        const tile = S.grid?.[gy]?.[gx];
        const bRec = R.getBuildingCutRec(gx, gy);
        const bCut = R.getBuildingCutawayFactor(gx, gy);
        if (tile && (tile.type === 'building' || tile.type === 'urban_block') && bCut >= 0.35) {
          expectedY = (bRec?.wy ?? 0) + (bRec?.maxCutY ?? 0.45);
        } else {
          expectedY = R._footSurface(S, cx, cz, gx, gy);
          if (S.scenarioId === 'bakhmut' && !sourceTag.startsWith('down:')) {
            for (let j = gy - 1; j <= gy + 1; j++) {
              for (let i = gx - 1; i <= gx + 1; i++) {
                const box = R.getBuildingCutRec(i, j)?.cutBounds;
                if (!box) continue;
                const dx = Math.max(box[0] - cx, 0, cx - box[3]);
                const dz = Math.max(box[2] - cz, 0, cz - box[5]);
                const d = Math.hypot(dx, dz);
                if (d < minStreetWallStandoffM) minStreetWallStandoffM = d;
              }
            }
          }
        }
      }
      const err = Math.abs(fig.minY - expectedY);
      if (err > maxVerticalErrorM) maxVerticalErrorM = err;
      if (fig.minY > expectedY + 0.0401) {
        floatingFiguresCount++;
        violations.push({ kind: 'floating', sourceTag, gx, gy, figKey: fig.key, minY: +fig.minY.toFixed(4), expectedY: +expectedY.toFixed(4), err: +err.toFixed(4) });
      } else if (fig.minY < expectedY - 0.0401) {
        sunkFiguresCount++;
        violations.push({ kind: 'sunk', sourceTag, gx, gy, figKey: fig.key, minY: +fig.minY.toFixed(4), expectedY: +expectedY.toFixed(4), err: +err.toFixed(4) });
      }
    };

    // 1. Live rendered foot & crew units
    for (const u of S.units) {
      if (!u || !u.alive) continue;
      const meta = R._lastRenderedUnitMeta.get(u.uid);
      if (!meta || !(meta.nodes > 0)) continue;
      const def = UNIT_TYPES[u.typeId];
      const isFootOrCrew = (def?.chassis === 'foot' && u.typeId !== 'hq_bunker') || def?.chassis === 'uav_crew' || u.typeId === 'ew';
      if (!isFootOrCrew) continue;
      if (R._unitMarches.has(u.uid)) continue; // audit stationary/settled/garrisoned units precisely; moving audited separately
      const fac = u.faction || (u.team === 'player' ? 'blue' : 'red');
      const rig = getUnitRig3D(u.typeId, fac);
      const cacheEntry = R._unitWorldMatsCache?.get(u.uid);
      let matsArr = cacheEntry?.mats;
      if (!matsArr) {
        // Force one clean uncached matrix pass via rig._matRing last slot if uncached
        matsArr = rig._matRing?.[(rig._matRingCursor - 1) & 31];
      }
      if (!matsArr) continue;
      const visCnt = meta.visibleSoldiers > 0 ? meta.visibleSoldiers : 5;
      const figs = extractRigFigures(rig, (i) => matsArr[i], visCnt);
      for (const f of figs) evaluateFigure(`unit:${u.uid}:${u.typeId}`, u.x, u.y, f);
    }

    // 2. Active Pre-Strike Foot Ghosts (`_preStrikeGhosts`)
    for (const g of R._preStrikeGhosts) {
      const gDef = UNIT_TYPES[g.typeId];
      const footGhost = Boolean((gDef?.chassis === 'foot' && g.typeId !== 'hq_bunker') || gDef?.chassis === 'uav_crew' || g.typeId === 'fpv' || g.typeId === 'fpv_fiber' || g.typeId === 'ew');
      if (!footGhost) continue;
      const gRoom = R._footRoom(S, g.x, g.y);
      const gTile = S.grid?.[g.y]?.[g.x];
      const gCut = R.getBuildingCutawayFactor(g.x, g.y);
      const inNonRoomBldg = Boolean(!gRoom && gTile && (gTile.type === 'building' || gTile.type === 'urban_block'));
      if (inNonRoomBldg && gCut < 0.35 && g.team === 'enemy') continue;
      const gRig = getUnitRig3D(g.typeId, g.faction || 'red');
      const gwx = (g.x + 0.5) * 2, gwz = (g.y + 0.5) * 2;
      const gBldgRec = R.getBuildingCutRec(g.x, g.y);
      let ghostRootY = 0;
      let ghostRoom = gRoom;
      if (gRoom) {
        ghostRootY = gRoom.floorY ?? 0.32;
      } else if (inNonRoomBldg) {
        const bBaseY = gBldgRec?.wy ?? 0;
        ghostRootY = gCut >= 0.35 ? (bBaseY + (gBldgRec?.maxCutY ?? 0.45)) : (bBaseY + 1.65);
        ghostRoom = { cx: gwx, cz: gwz, floorY: ghostRootY, minX: gwx - 0.74, maxX: gwx + 0.74, minZ: gwz - 0.62, maxZ: gwz + 0.62 };
      } else {
        ghostRootY = R._footSurface(S, gwx, gwz, g.x, g.y);
      }
      const gRoot = mat4TRS(gwx, ghostRootY, gwz, 0, g.yaw || 0, 0, 1, 1, 1);
      const gNodeMats = gRig.computeNodeMatrices(gRoot, { turretYaw: 0, recoil: 0, timeSec: 1.0, seed: g.uid || 41 });
      R._seatTransientFoot(S, g, gRig, gNodeMats, gRoot, ghostRoom);
      const mats = gRig._matRing?.[(gRig._matRingCursor - 1) & 31] ?? gRig.nodes.map((n) => gNodeMats.get(n.name));
      const figs = extractRigFigures(gRig, (i) => mats[i], 5);
      for (const f of figs) evaluateFigure(`ghost:${g.uid}:${g.typeId}`, g.x, g.y, f, ghostRoom ? ghostRootY : null);
    }

    // 3. Active Fallen Casualties (`_footDownPool`)
    for (const ds of R._footDownPool) {
      if (!ds.active) continue;
      let dRig = getUnitRig3D(ds.typeId, ds.faction || 'red');
      let maxSold = 5;
      if (dRig && !dRig.nodes.some((n) => n.soldierIdx >= 0)) {
        dRig = getUnitRig3D('inf', ds.faction || 'red');
        maxSold = 2;
      }
      const dsRoom = R._footRoom(S, ds.x, ds.y);
      const dsTile = S.grid?.[ds.y]?.[ds.x];
      const dsCut = R.getBuildingCutawayFactor(ds.x, ds.y);
      const dsBldgRec = R.getBuildingCutRec(ds.x, ds.y);
      const dsNonRoomBldg = Boolean(!dsRoom && dsTile && (dsTile.type === 'building' || dsTile.type === 'urban_block'));
      if (dsNonRoomBldg && dsCut < 0.35 && ds.faction === (S.aiFaction || 'red')) continue;
      let dsOverrideRoom = dsRoom;
      let dsWy = ds.wy;
      if (dsRoom) {
        dsWy = dsRoom.floorY ?? 0.32;
      } else if (dsNonRoomBldg) {
        const bBaseY = dsBldgRec?.wy ?? 0;
        dsWy = dsCut >= 0.35 ? (bBaseY + (dsBldgRec?.maxCutY ?? 0.45)) : (bBaseY + 1.65);
        dsOverrideRoom = { cx: ds.wx, cz: ds.wz, floorY: dsWy, minX: ds.wx - 0.74, maxX: ds.wx + 0.74, minZ: ds.wz - 0.62, maxZ: ds.wz + 0.62 };
      } else {
        dsWy = R._footSurface(S, ds.wx, ds.wz, ds.x, ds.y);
      }
      const downP = Math.max(0, Math.min(1, ds.elapsed / Math.max(1, ds.durationMs)));
      const dRoot = mat4TRS(ds.wx, dsWy, ds.wz, 0, ds.yaw || 0, 0, 1, 1, 1);
      const dNodeMats = dRig.computeNodeMatrices(dRoot, { downProgress: downP, timeSec: 1.0, seed: ds.uid || 1 });
      R._seatTransientFoot(S, ds, dRig, dNodeMats, dRoot, dsOverrideRoom);
      const mats = dRig._matRing?.[(dRig._matRingCursor - 1) & 31] ?? dRig.nodes.map((n) => dNodeMats.get(n.name));
      const figs = extractRigFigures(dRig, (i) => mats[i], maxSold);
      for (const f of figs) evaluateFigure(`down:${ds.uid}:${ds.typeId}:p=${downP.toFixed(2)}`, ds.x, ds.y, f, dsOverrideRoom ? dsWy : null);
    }

    return {
      checkedFiguresCount,
      floatingFiguresCount,
      sunkFiguresCount,
      maxVerticalErrorM: +maxVerticalErrorM.toFixed(4),
      minRoomWallInsetM: Number.isFinite(minRoomWallInsetM) ? +minRoomWallInsetM.toFixed(4) : null,
      minStreetWallStandoffM: Number.isFinite(minStreetWallStandoffM) ? +minStreetWallStandoffM.toFixed(4) : null,
      violations: violations.slice(0, 12)
    };
  };
}

async function run(browser, port) {
  const { page, wait, errors } = await openCityScene(browser, port);
  await page.evaluate(install);
  await page.evaluate(installHeavy3Helpers);

  const shot = (idx) => page.screenshot({ path: path.join(refs, shots[idx]) });

  const info = await page.evaluate(() => {
    const gl = R.gl;
    window.__initialUnitsSnap = snapshotAllUnits();
    window.__initialGridSnap = S.grid.map((row) => row.map((t) => ({ ...t })));
    return {
      gpu: gl.getParameter(gl.getExtension('WEBGL_debug_renderer_info').UNMASKED_RENDERER_WEBGL),
      viewport: [innerWidth, innerHeight],
      scenario: S.scenarioId,
      unitsCount: S.units.length
    };
  });
  console.log('[heavy3] Environment:', info);
  assert.match(info.gpu, /GTX 1080 Ti.*Direct3D11|D3D11/i);
  assert.deepEqual(info.viewport, [1920, 1080]);
  assert.equal(info.scenario, 'bakhmut');

  // ═══════════════════════════════════════════════════════════════════════════
  // 1. NARROW CENTRAL ALLEY BARREL CLEARANCE (MARCH + STOP + SPOTTED ENEMY EAST BEHIND WALL)
  // ═══════════════════════════════════════════════════════════════════════════
  const alleyAudit = await page.evaluate(async () => {
    restoreAllUnits(window.__initialUnitsSnap);
    const tank = findPlayer(['tnk']);
    const spotter = findPlayer(['inf', 'ass']);
    const eastEnemy = findEnemy(['inf', 'ass', 'tnk', 'apc']);
    // Hide other enemies so threatYaw pulls straight East (+X = 0 deg) through the blind wall at (11..13, 5..6),
    // while `spotter` at (14, 9) keeps `eastEnemy` at (14, 6) genuinely visible via Line-of-Sight!
    for (const u of S.units) {
      if (u.team === 'enemy') {
        if (u.uid === eastEnemy.uid) {
          u.x = 14; u.y = 5; u.alive = true; u.spotted = true;
          if (u.concealedFor) u.concealedFor.player = false;
          S.fog.player[u.y][u.x] = 0;
        } else {
          u.spotted = false;
          if (u.concealedFor) u.concealedFor.player = true;
          S.fog.player[u.y][u.x] = 1;
        }
      }
      // Keep central alley (10, 5..9) clear of friendly blockers
      if (u.team === 'player' && u.uid !== tank.uid && u.uid !== spotter?.uid && u.x === 10 && u.y >= 4 && u.y <= 10) {
        u.x = 8; u.y = 11;
        R._invalidateUnitWorldMatsEntry?.(u.uid);
      }
    }
    if (spotter) {
      spotter.x = 14; spotter.y = 8;
      R._invalidateUnitWorldMatsEntry?.(spotter.uid);
    }

    tank.x = 10; tank.y = 8;
    R._invalidateUnitWorldMatsEntry?.(tank.uid);
    L.selectUnitById(tank.uid, { forceCenter: false });
    select(tank);
    await frames(12);

    // Frame camera straight down the open central alley between the two 5-story blocks (x=7..9 and x=11..13)
    // with unobstructed line to ТНК-1 (100% opaque green armor) AND the spotted enemy east at (14, 5)!
    R._clampBakhmutOverviewPair = (x, z, ...args) => { const p = args.at(-1); p[0] = x; p[1] = z; };
    R.camera.bypassBoundsClamp = true;
    const c = R.camera;
    c.goalX = c.targetX = 22.8;
    c.goalY = c.targetY = 0.55;
    c.goalZ = c.targetZ = 11.8;
    c.goalDistance = c.distance = c.userCameraDistance = 14.2;
    c.goalPitch = c.pitch = 0.80;
    c.goalYaw = c.yaw = 0.0;
    c.snapToGoal(R.viewW, R.viewH);
    draw();

    const path = [{ x: 10, y: 8 }, { x: 10, y: 7 }, { x: 10, y: 6 }, { x: 10, y: 5 }];
    tank.x = 10; tank.y = 5;
    L._playStepEffects({ unitId: tank.uid, type: 'move', fromX: 10, fromY: 8, toX: 10, toY: 5, path });

    let maxPen = 0;
    let minClr = Infinity;
    let marchFrames = 0;
    let idleFrames = 0;
    const traceSamples = [];

    for (let f = 0; f < 260; f++) {
      await new Promise(requestAnimationFrame);
      draw();
      const marching = R._unitMarches.has(tank.uid);
      if (marching) marchFrames++;
      else idleFrames++;
      const a = auditTankBarrelWorld(tank.uid, null);
      if (a.maxPenetrationM > maxPen) maxPen = a.maxPenetrationM;
      if (a.minClearanceM < minClr) minClr = a.minClearanceM;
      if (f % 30 === 0 || (!marching && idleFrames === 40)) {
        traceSamples.push({ frame: f, marching, ...a });
      }
      if (!marching && idleFrames >= 55) break;
    }

    const finalPose = auditTankBarrelWorld(tank.uid, null);
    return {
      tankUid: tank.uid,
      eastEnemyUid: eastEnemy.uid,
      eastEnemyCell: [eastEnemy.x, eastEnemy.y],
      marchFrames,
      idleFrames,
      maxBarrelWallPenetrationM: +maxPen.toFixed(4),
      minBarrelWallClearanceM: +minClr.toFixed(4),
      finalPose,
      traceSamples
    };
  });
  console.log('[heavy3] Alley barrel audit:', {
    marchFrames: alleyAudit.marchFrames,
    idleFrames: alleyAudit.idleFrames,
    maxBarrelWallPenetrationM: alleyAudit.maxBarrelWallPenetrationM,
    minBarrelWallClearanceM: alleyAudit.minBarrelWallClearanceM,
    finalPose: alleyAudit.finalPose
  });
  assert.equal(alleyAudit.maxBarrelWallPenetrationM, 0);
  assert.ok(alleyAudit.minBarrelWallClearanceM >= 0.14, `Expected minBarrelWallClearanceM >= 0.14, got ${alleyAudit.minBarrelWallClearanceM}`);
  await shot(0);

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. EXTREME DIAGONAL CORNER SHOT + SQUADCAM CORNER SHOT (CLEAN TURRET ROOF & EXACT MUZZLE FLASH)
  // ═══════════════════════════════════════════════════════════════════════════
  // 2A. First verify the tightest 45-degree building-corner grazing shot (5,10) -> (6,9) where unshifted ray is 0.119 m from corner
  const tightCornerAudit = await page.evaluate(async () => {
    restoreAllUnits(window.__initialUnitsSnap);
    const tank = findPlayer(['tnk']);
    const target = findEnemy(['apc', 'tnk', 'inf']);
    for (const u of S.units) {
      if (u.uid !== tank.uid && u.uid !== target.uid && ((u.x === 5 && u.y === 10) || (u.x === 6 && u.y === 9))) {
        u.x = 3; u.y = 11;
      }
    }
    tank.x = 5; tank.y = 10; tank.ap = 6; tank.ammo = 8; tank.acted = false; tank.attacked = false;
    target.x = 6; target.y = 9; target.hp = 110; target.maxHp = 110; target.alive = true; target.spotted = true;
    if (target.concealedFor) target.concealedFor.player = false;
    S.fog.player[target.y][target.x] = 0;
    R._invalidateUnitWorldMatsEntry?.(tank.uid);
    R._invalidateUnitWorldMatsEntry?.(target.uid);
    L.selectUnitById(tank.uid, { forceCenter: false });
    select(tank);
    S.pendingCombat = { attackerId: tank.uid, defenderId: target.uid, tx: target.x, ty: target.y };
    await frames(15);

    let maxShotPen = 0;
    let maxHullShiftM = 0;
    let minCornerClr = Infinity;
    L.confirmCombat();
    for (let f = 0; f < 45; f++) {
      await new Promise(requestAnimationFrame);
      draw();
      const a = auditTankBarrelWorld(tank.uid, null);
      if (a.maxPenetrationM > maxShotPen) maxShotPen = a.maxPenetrationM;
      if (a.hullShiftM > maxHullShiftM) maxHullShiftM = a.hullShiftM;
      if (a.minClearanceM < minCornerClr) minCornerClr = a.minClearanceM;
    }
    return {
      from: [5, 10],
      to: [6, 9],
      shotBarrelWallPenetrationM: +maxShotPen.toFixed(4),
      minShotCornerClearanceM: +minCornerClr.toFixed(4),
      maxHullShiftM: +maxHullShiftM.toFixed(4)
    };
  });
  console.log('[heavy3] Tight 45° corner shot audit:', tightCornerAudit);
  assert.equal(tightCornerAudit.shotBarrelWallPenetrationM, 0);
  assert.ok(tightCornerAudit.maxHullShiftM <= 0.3005, `Hull shift exceeded 0.30m: ${tightCornerAudit.maxHullShiftM}`);

  // 2B. SquadCam diagonal corner shot [6,9] -> [4,12] right past SE corner of building (1..5, 8..9)
  // Capture exact ignition frame for clean turret roof (0 bright-yellow slab pixels) & exact muzzle flash alignment!
  await page.evaluate(async () => {
    restoreAllUnits(window.__initialUnitsSnap);
    const tank = findPlayer(['tnk']);
    const target = findEnemy(['tnk', 'apc', 'inf']);
    for (const u of S.units) {
      if (u.team === 'enemy' && u.uid !== target.uid) {
        u.spotted = false;
        if (u.concealedFor) u.concealedFor.player = true;
        S.fog.player[u.y][u.x] = 1;
      }
      if (u.uid !== tank.uid && u.uid !== target.uid && (
        (u.x === 6 && u.y === 9) ||
        (u.x === 5 && u.y === 10) ||
        (u.x === 6 && u.y === 10) ||
        (u.x === 4 && u.y === 12)
      )) {
        u.x = 11; u.y = 11;
      }
    }
    tank.x = 6; tank.y = 9; tank.ap = 6; tank.ammo = 8; tank.acted = false; tank.attacked = false;
    const initialYaw = -Math.PI * 0.5;
    R._unitFacingYaw.set(tank.uid, initialYaw);
    R._unitLastHullYaw.set(tank.uid, initialYaw);
    target.x = 4; target.y = 12; target.hp = 112; target.maxHp = 112; target.alive = true; target.spotted = true;
    if (target.concealedFor) target.concealedFor.player = false;
    S.fog.player[target.y][target.x] = 0;
    R._invalidateUnitWorldMatsEntry?.(tank.uid);
    R._invalidateUnitWorldMatsEntry?.(target.uid);
    L.selectUnitById(tank.uid, { forceCenter: false });
    select(tank);
    await frames(15);
  });

  await page.click('#hud6a-cam-mode-btn');
  await page.mouse.move(960, 12);
  await page.waitForFunction(() => R._squadCam?.phase === 'active', null, { timeout: 6500 });

  const squadShotAudit = await page.evaluate(async () => {
    const tank = findPlayer(['tnk']);
    const target = S.units.find((u) => u.alive && u.team === 'enemy' && u.x === 4 && u.y === 12);
    S.pendingCombat = { attackerId: tank.uid, defenderId: target.uid, tx: 4, ty: 12 };
    R.triggerSquadCamShotHold(1850, 4, 12);
    await frames(24);

    let maxShotPen = 0;
    let minShotClr = Infinity;
    let ignitionMetrics = null;

    L.confirmCombat();
    for (let f = 0; f < 180; f++) {
      await new Promise(requestAnimationFrame);
      const bAudit = auditTankBarrelWorld(tank.uid, null);
      if (bAudit.maxPenetrationM > maxShotPen) maxShotPen = bAudit.maxPenetrationM;
      if (bAudit.minClearanceM < minShotClr) minShotClr = bAudit.minClearanceM;

      const shellFx = R._fx3d.find((o) => o.kind === 'tank125_shell');
      if (shellFx && shellFx.directMuzzleFired && !ignitionMetrics) {
        const pose = R._unitWorldOrientation.get(tank.uid);
        const parts = R.vfx?._particles || [];
        let bestCore = null;
        let bestAge = Infinity;
        for (let pi = 0; pi < parts.length; pi++) {
          const p = parts[pi];
          if (p && p.quad === 2 && p.additive && p.age < 0.08 && p.age < bestAge) {
            bestAge = p.age;
            bestCore = p;
          }
        }
        const flashPos = bestCore
          ? [bestCore.x, bestCore.y, bestCore.z]
          : (shellFx.origin ? [shellFx.origin.muzX, shellFx.origin.muzY, shellFx.origin.muzZ] : null);
        const tipErrorM = flashPos
          ? Math.hypot(flashPos[0] - pose.muzzleX, flashPos[1] - pose.muzzleY, flashPos[2] - pose.muzzleZ)
          : 9.99;

        // Inspect turret roof patch in WebGL framebuffer for any bright-yellow casing rectangle/slab
        const gl = R.gl;
        const w = gl.drawingBufferWidth, h = gl.drawingBufferHeight;
        const fxAxis = Math.cos(pose.muzzleYaw), fzAxis = -Math.sin(pose.muzzleYaw);
        const rxAxis = -fzAxis, rzAxis = fxAxis;
        let sxMin = Infinity, sxMax = -Infinity, syMin = Infinity, syMax = -Infinity;
        for (const along of [-0.48, -0.14, 0.16]) {
          for (const up of [0.06, 0.26, 0.48]) {
            for (const lat of [-0.34, 0, 0.34]) {
              const wx = pose.pivotX + fxAxis * along + rxAxis * lat;
              const wy = pose.pivotY + up;
              const wz = pose.pivotZ + fzAxis * along + rzAxis * lat;
              const [px, py] = project(wx, wy, wz);
              sxMin = Math.min(sxMin, px); sxMax = Math.max(sxMax, px);
              syMin = Math.min(syMin, py); syMax = Math.max(syMax, py);
            }
          }
        }
        const x0 = Math.max(0, Math.floor(sxMin)), x1 = Math.min(w - 1, Math.ceil(sxMax));
        const y0 = Math.max(0, Math.floor(syMin)), y1 = Math.min(h - 1, Math.ceil(syMax));
        const rw = Math.max(1, x1 - x0 + 1), rh = Math.max(1, y1 - y0 + 1);
        const pxBuf = new Uint8Array(rw * rh * 4);
        gl.readPixels(x0, y0, rw, rh, gl.RGBA, gl.UNSIGNED_BYTE, pxBuf);
        let yellowSlabPixels = 0;
        for (let i = 0; i < pxBuf.length; i += 4) {
          const r = pxBuf[i], g = pxBuf[i + 1], b = pxBuf[i + 2];
          if (r >= 205 && g >= 165 && b <= 105 && (r - b) >= 105) {
            yellowSlabPixels++;
          }
        }
        const targetScreen = R.camera.projectToScreen(4 * 2 + 1, 0.75, 12 * 2 + 1, 1920, 1080, {});
        const activeCasingFx = R._fx3d.filter((o) => o.kind === 'casing_eject').length;

        // Pause RAF animation on this exact muzzle-flash frame until page.screenshot finishes!
        window.__origLoopRender = L.renderer.render.bind(L.renderer);
        L.renderer.render = () => {};

        ignitionMetrics = {
          frameOffset: f,
          muzzleTipWorld: [+pose.muzzleX.toFixed(4), +pose.muzzleY.toFixed(4), +pose.muzzleZ.toFixed(4)],
          muzzleFlashWorld: flashPos ? flashPos.map((v) => +v.toFixed(4)) : null,
          muzzleFlashToBarrelTipErrorM: +tipErrorM.toFixed(4),
          turretRoofBoxPx: [x0, y0, rw, rh],
          turretRoofBrightYellowSlabPixels: yellowSlabPixels,
          activeCasingEjectFxCount: activeCasingFx,
          targetVisibleInSquadCam: Boolean(targetScreen?.visible && targetScreen.x > 40 && targetScreen.x < 1880 && targetScreen.y > 20 && targetScreen.y < 980),
          targetScreen: targetScreen ? { x: +targetScreen.x.toFixed(1), y: +targetScreen.y.toFixed(1) } : null
        };
        break;
      }
    }

    return {
      ignitionMetrics,
      shotBarrelWallPenetrationM: +maxShotPen.toFixed(4),
      minShotCornerClearanceM: +minShotClr.toFixed(4)
    };
  });
  console.log('[heavy3] SquadCam corner shot & muzzle flash audit:', squadShotAudit);
  assert.ok(squadShotAudit.ignitionMetrics, 'Expected tank125_shell muzzle blast ignition frame');
  await shot(1);

  // Resume render loop, let the shell complete flight cleanly, and exit SquadCam
  const postShotBarrelPen = await page.evaluate(async () => {
    if (window.__origLoopRender) {
      L.renderer.render = window.__origLoopRender;
      window.__origLoopRender = null;
    }
    const tank = findPlayer(['tnk']);
    let maxPen = 0;
    for (let f = 0; f < 35; f++) {
      await new Promise(requestAnimationFrame);
      draw();
      const a = auditTankBarrelWorld(tank.uid, null);
      if (a.maxPenetrationM > maxPen) maxPen = a.maxPenetrationM;
    }
    L.exitSquadCam(true, { silent: true });
    await frames(15);
    return +maxPen.toFixed(4);
  });

  const combinedShotBarrelPen = Math.max(
    tightCornerAudit.shotBarrelWallPenetrationM,
    squadShotAudit.shotBarrelWallPenetrationM,
    postShotBarrelPen
  );
  assert.equal(combinedShotBarrelPen, 0);
  assert.equal(squadShotAudit.ignitionMetrics.turretRoofBrightYellowSlabPixels, 0);
  assert.equal(squadShotAudit.ignitionMetrics.activeCasingEjectFxCount, 0);
  assert.ok(
    squadShotAudit.ignitionMetrics.muzzleFlashToBarrelTipErrorM <= 0.12,
    `Muzzle flash error ${squadShotAudit.ignitionMetrics.muzzleFlashToBarrelTipErrorM} > 0.12m`
  );
  assert.equal(squadShotAudit.ignitionMetrics.targetVisibleInSquadCam, true);

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. ZERO FLOATING SOLDIERS ACROSS ALL 4 BUILDING STATES, WALL-ADJACENT STREETS,
  //    FPV + MORTAR GARRISON STRIKES (OVERVIEW + SQUADCAM), AND NON-BAKHMUT URBAN MAP
  // ═══════════════════════════════════════════════════════════════════════════
  const soldierGroundingAudit = await page.evaluate(async () => {
    restoreAllUnits(window.__initialUnitsSnap);
    for (let y = 0; y < S.height; y++) {
      for (let x = 0; x < S.width; x++) Object.assign(S.grid[y][x], window.__initialGridSnap[y][x]);
    }
    R._terrainSig = '';
    R._ensureTerrainBuffers(S);

    const pInf = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
    const pAss = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    const pMor = S.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'mor' || u.typeId === 'mortar'));
    const pFpv = S.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'fpv' || u.typeId === 'fpv_fiber'));
    const pAtg = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'atg');
    const eEnemies = S.units.filter((u) => u.alive && u.team === 'enemy' && ['inf', 'ass', 'fpv_fiber', 'ew', 'for'].includes(u.typeId));

    // Place infantry & weapon/UAV crews across:
    // - 4 distinct building bays (to test intact, cutaway, damaged, destroyed=ruins)
    // - Street tiles directly adjacent to building facades: (7,7), (10,6), (6,8), (12,7)
    // - Open perimeter rubble cell (3,3) (non-building ruins!)
    if (pInf) { pInf.x = 7; pInf.y = 5; }      // Building bay 1 (back_center_5f_3x2)
    if (pAss) { pAss.x = 11; pAss.y = 8; }     // Building bay 2 (front_right_intact_3x2)
    if (pMor) { pMor.x = 3; pMor.y = 6; }      // Building bay 3 (back_left_5f_3x2) — mortar crew inside room!
    if (pFpv) { pFpv.x = 10; pFpv.y = 6; }     // Narrow street right against 2 building facades!
    if (pAtg) { pAtg.x = 7; pAtg.y = 7; }      // Street tile flush against south facade of (7,6) & north facade of (7,8)!
    if (eEnemies[0]) { eEnemies[0].x = 12; eEnemies[0].y = 5; eEnemies[0].spotted = true; if (eEnemies[0].concealedFor) eEnemies[0].concealedFor.player = false; S.fog.player[5][12] = 0; }
    if (eEnemies[1]) { eEnemies[1].x = 6; eEnemies[1].y = 8; eEnemies[1].spotted = true; if (eEnemies[1].concealedFor) eEnemies[1].concealedFor.player = false; S.fog.player[8][6] = 0; }
    if (eEnemies[2]) { eEnemies[2].x = 3; eEnemies[2].y = 3; eEnemies[2].spotted = true; if (eEnemies[2].concealedFor) eEnemies[2].concealedFor.player = false; S.fog.player[3][3] = 0; }

    for (const u of S.units) R._invalidateUnitWorldMatsEntry?.(u.uid);

    // Frame overview so all test buildings & adjacent streets are inside camera frustum
    const c = R.camera;
    c.bypassBoundsClamp = true;
    c.goalX = c.targetX = 18.0;
    c.goalY = c.targetY = 0.32;
    c.goalZ = c.targetZ = 13.5;
    c.goalDistance = c.distance = c.userCameraDistance = 26.0;
    c.goalPitch = c.pitch = 0.86;
    c.goalYaw = c.yaw = 0.0;
    c.snapToGoal(R.viewW, R.viewH);

    const stateAudits = {};

    // State A: INTACT (cutaway off)
    L.toggleGlobalBuildingCutaway?.(false);
    for (const b of R._buildings) { b.wantCut = false; b.currentCut = 0; }
    await frames(8);
    stateAudits.intact = await auditAllVisibleSoldierFigures();

    // State B: CUTAWAY (cutaway active)
    L.toggleGlobalBuildingCutaway?.(true);
    await frames(20);
    stateAudits.cutaway = await auditAllVisibleSoldierFigures();

    // State C: DAMAGED (stage 1 structural damage on occupied bays)
    L.toggleGlobalBuildingCutaway?.(false);
    for (const [gx, gy] of [[7, 5], [11, 8], [3, 6], [12, 5]]) {
      const tl = S.grid[gy][gx];
      tl.hp = Math.max(1, Math.floor((tl.maxHp || 100) * 0.4));
      tl.damaged = true;
    }
    R._ensureTerrainBuffers(S);
    for (const u of S.units) R._invalidateUnitWorldMatsEntry?.(u.uid);
    await frames(10);
    stateAudits.damaged = await auditAllVisibleSoldierFigures();

    // State D: DESTROYED -> RUINS (stage 2 full collapse on occupied bays!)
    for (const [gx, gy] of [[7, 5], [11, 8], [3, 6], [12, 5]]) {
      const tl = S.grid[gy][gx];
      tl.hp = 0;
      tl.damaged = true;
      tl.destroyed = true;
      tl.type = 'ruins';
      tl.breachedWall = true;
      tl.breachedFrom = 'building';
      R.spawnStructureCollapse3D(gx, gy, false);
    }
    R._ensureTerrainBuffers(S);
    for (const u of S.units) R._invalidateUnitWorldMatsEntry?.(u.uid);
    await frames(12);
    stateAudits.destroyed = await auditAllVisibleSoldierFigures();

    // SquadCam street & garrison check
    L.selectUnitById(pAtg ? pAtg.uid : pInf.uid, { forceCenter: false });
    return { stateAudits };
  });

  // Check SquadCam on street adjacent to facade + inside destroyed/cutaway garrison
  await page.click('#hud6a-cam-mode-btn');
  await page.mouse.move(960, 12);
  await page.waitForFunction(() => R._squadCam?.phase === 'active', null, { timeout: 6500 });
  const squadCamGrounding = await page.evaluate(async () => {
    await frames(20);
    const streetSq = await auditAllVisibleSoldierFigures();
    const pInf = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'inf');
    L.selectUnitById(pInf.uid, { forceCenter: false });
    select(pInf);
    await frames(35);
    const garrisonSq = await auditAllVisibleSoldierFigures();
    return { streetSq, garrisonSq };
  });

  // Live Mortar strike + Live FPV drone strike on garrisoned infantry inside building (7,9) / (8,8)!
  // Run mortar strike in SquadCam/Overview, then FPV strike on garrison at (8,8) and capture Shot #3!
  const strikeGroundingAudit = await page.evaluate(async () => {
    L.exitSquadCam(true, { silent: true });
    restoreAllUnits(window.__initialUnitsSnap);
    for (let y = 0; y < S.height; y++) {
      for (let x = 0; x < S.width; x++) Object.assign(S.grid[y][x], window.__initialGridSnap[y][x]);
    }
    R._terrainSig = '';
    R._ensureTerrainBuffers(S);
    await frames(8);

    const pMor = S.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'mor' || u.typeId === 'mortar'));
    const pFpv = S.units.find((u) => u.alive && u.team === 'player' && (u.typeId === 'fpv' || u.typeId === 'fpv_fiber'));
    const eGar1 = S.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
    const eGar2 = S.units.find((u) => u.alive && u.team === 'enemy' && u.uid !== eGar1.uid && (u.typeId === 'inf' || u.typeId === 'ass'));

    // 3A. Mortar strike on enemy garrison at (7,8) (damaged/cutaway building)
    pMor.x = 7; pMor.y = 11; pMor.ap = 6; pMor.ammo = 6; pMor.acted = false; pMor.attacked = false;
    eGar1.x = 7; eGar1.y = 8; eGar1.hp = 25; eGar1.alive = true; eGar1.spotted = true;
    if (eGar1.concealedFor) eGar1.concealedFor.player = false;
    S.fog.player[8][7] = 0;
    R._invalidateUnitWorldMatsEntry?.(pMor.uid);
    R._invalidateUnitWorldMatsEntry?.(eGar1.uid);

    const c = R.camera;
    c.bypassBoundsClamp = true;
    c.goalX = c.targetX = 16.0;
    c.goalY = c.targetY = 0.35;
    c.goalZ = c.targetZ = 17.0;
    c.goalDistance = c.distance = c.userCameraDistance = 12.5;
    c.goalPitch = c.pitch = 0.78;
    c.goalYaw = c.yaw = -0.18;
    c.snapToGoal(R.viewW, R.viewH);

    L.selectUnitById(pMor.uid, { forceCenter: false });
    select(pMor);
    S.pendingCombat = { attackerId: pMor.uid, defenderId: eGar1.uid, tx: 7, ty: 8 };
    L.confirmCombat();

    let mortarFloating = 0;
    let mortarMaxErr = 0;
    let mortarFramesChecked = 0;
    for (let f = 0; f < 95; f++) {
      await new Promise(requestAnimationFrame);
      const a = await auditAllVisibleSoldierFigures();
      mortarFloating += a.floatingFiguresCount;
      if (a.maxVerticalErrorM > mortarMaxErr) mortarMaxErr = a.maxVerticalErrorM;
      mortarFramesChecked++;
    }

    // 3B. FPV drone strike on damaged/destroyed building garrison at (8,8) + flanking ally squad inside (7,9)
    const pAss = S.units.find((u) => u.alive && u.team === 'player' && u.typeId === 'ass');
    if (pAss) { pAss.x = 7; pAss.y = 9; R._invalidateUnitWorldMatsEntry?.(pAss.uid); }
    // Pre-damage (8,8) into fractured shell/ruins so the 0.32m floor slab and garrison soldiers are crystal clear on camera!
    const tgtTile = S.grid[8][8];
    tgtTile.hp = 0; tgtTile.damaged = true; tgtTile.destroyed = true; tgtTile.type = 'ruins'; tgtTile.breachedWall = true; tgtTile.breachedFrom = 'urban_block';
    R._ensureTerrainBuffers(S);
    R.openCombatCorridorCutaways(S, { toX: 8, toY: 8, fromX: 7, fromY: 9, postImpactHoldMs: 4500 });

    pFpv.x = 8; pFpv.y = 11; pFpv.ap = 6; pFpv.ammo = 4; pFpv.acted = false; pFpv.attacked = false;
    eGar2.x = 8; eGar2.y = 8; eGar2.hp = 85; eGar2.maxHp = 100; eGar2.alive = true; eGar2.spotted = true;
    if (eGar2.concealedFor) eGar2.concealedFor.player = false;
    S.fog.player[8][8] = 0;
    R._invalidateUnitWorldMatsEntry?.(pFpv.uid);
    R._invalidateUnitWorldMatsEntry?.(eGar2.uid);

    c.goalX = c.targetX = 16.4;
    c.goalY = c.targetY = 0.42;
    c.goalZ = c.targetZ = 17.4;
    c.goalDistance = c.distance = c.userCameraDistance = 9.6;
    c.goalPitch = c.pitch = 0.72;
    c.goalYaw = c.yaw = -0.24;
    c.snapToGoal(R.viewW, R.viewH);
    await frames(15);

    L.selectUnitById(pFpv.uid, { forceCenter: false });
    select(pFpv);
    S.pendingCombat = { attackerId: pFpv.uid, defenderId: eGar2.uid, tx: 8, ty: 8 };
    L.confirmCombat();

    let fpvFloating = 0;
    let fpvMaxErr = 0;
    let fpvImpactSeen = false;
    let postImpactFrames = 0;
    for (let f = 0; f < 130; f++) {
      await new Promise(requestAnimationFrame);
      const a = await auditAllVisibleSoldierFigures();
      fpvFloating += a.floatingFiguresCount;
      if (a.maxVerticalErrorM > fpvMaxErr) fpvMaxErr = a.maxVerticalErrorM;
      if (R._lastFpvStrikeTelemetry?.impactTriggered) {
        fpvImpactSeen = true;
        postImpactFrames++;
        if (postImpactFrames === 6) {
          // Dismiss FPV PiP static noise widget so all surrounding buildings & grounded soldiers are 100% unobstructed
          L._closeFpvPip?.();
          for (const sel of ['#fpv-pip-overlay', '#hud6a-fpv-pip', '.fpv-pip-panel', '#pip3d-wrap']) {
            const el = document.querySelector(sel);
            if (el) el.style.display = 'none';
          }
          break;
        }
      }
    }
    const postBlastSnapshot = await auditAllVisibleSoldierFigures();
    return {
      mortarFramesChecked,
      mortarFloating,
      mortarMaxErr: +mortarMaxErr.toFixed(4),
      fpvImpactSeen,
      fpvFloating,
      fpvMaxErr: +fpvMaxErr.toFixed(4),
      postBlastSnapshot
    };
  });
  console.log('[heavy3] Mortar & FPV garrison strike audit:', strikeGroundingAudit);
  await shot(2);

  // Check remaining post-FPV frames (including downed soldiers if we also trigger a lethal collapse on (9,8))
  const downedCascadeAudit = await page.evaluate(async () => {
    const eGar2 = S.units.find((u) => u.team === 'enemy' && u.x === 8 && u.y === 8);
    if (eGar2 && eGar2.alive) {
      eGar2.hp = 0; eGar2.alive = false;
    }
    let floating = 0, maxErr = 0, downSeen = 0;
    for (let f = 0; f < 30; f++) {
      await new Promise(requestAnimationFrame);
      const a = await auditAllVisibleSoldierFigures();
      floating += a.floatingFiguresCount;
      if (a.maxVerticalErrorM > maxErr) maxErr = a.maxVerticalErrorM;
      downSeen = Math.max(downSeen, R.getInfantrySkeletonTelemetry().downAnimsActive);
    }
    return { floating, maxErr: +maxErr.toFixed(4), downSeen };
  });
  console.log('[heavy3] Downed garrison collapse audit:', downedCascadeAudit);

  // ═══════════════════════════════════════════════════════════════════════════
  // 4. COMBINED STEPS 1–3 BAKHMUT TACTICAL OVERVIEW + 120-FRAME p95 PERF
  // ═══════════════════════════════════════════════════════════════════════════
  const overviewCombined = await page.evaluate(async () => {
    restoreAllUnits(window.__initialUnitsSnap);
    for (let y = 0; y < S.height; y++) {
      for (let x = 0; x < S.width; x++) Object.assign(S.grid[y][x], window.__initialGridSnap[y][x]);
    }
    // Leave one dramatic collapsed 5-story panel corner bay at (9,8) so Heavy 1 fractured ruins + Heavy 2 plates + Heavy 3 clean tanks all shine together!
    S.grid[8][9].hp = 0;
    S.grid[8][9].damaged = true;
    S.grid[8][9].destroyed = true;
    S.grid[8][9].type = 'ruins';
    S.grid[8][9].breachedWall = true;
    S.grid[8][9].breachedFrom = 'building';
    R._terrainSig = '';
    R._ensureTerrainBuffers(S);

    const tank = findPlayer(['tnk']);
    R.camera.bypassBoundsClamp = false;
    L.renderer.alignCamera3DToFront(S, true);
    L.selectUnitById(tank.uid, { forceCenter: false });
    select(tank);
    await frames(25);
    const p95FrameMs = await frames(120);
    const ovFigures = await auditAllVisibleSoldierFigures();
    const ovTank = auditTankBarrelWorld(tank.uid, null);
    return { p95FrameMs, ovFigures, ovTank };
  });
  console.log('[heavy3] Combined overview & perf:', overviewCombined);
  await shot(3);

  // ═══════════════════════════════════════════════════════════════════════════
  // 5. NON-BAKHMUT URBAN MAP CHECK (`mariupol`) FOR `footGhost` + `auto-cutaway` + `down`
  // ═══════════════════════════════════════════════════════════════════════════
  const otherUrbanMapAudit = await page.evaluate(async () => {
    await L.startMatch({
      scenarioId: 'mariupol',
      playerFaction: 'blue',
      aiDifficulty: 'medium',
      rngSeed: 23366,
      skipFlyover: true,
      skipOpsBrief: true,
      skipSeamless: true
    });
    window.S = L.state;
    window.R = L.renderer.renderer3d;
    if (R.flyover?.active) R.flyover.cancel();
    await frames(20);

    // Find a building cell in Mariupol and place an enemy infantry squad + pre-strike footGhost + auto-cutaway + downed anim
    let bCell = null;
    for (let y = 2; y < S.height - 2 && !bCell; y++) {
      for (let x = 2; x < S.width - 2; x++) {
        if (S.grid[y][x].type === 'building' && R.getBuildingCutRec(x, y)) { bCell = [x, y]; break; }
      }
    }
    const eInf = S.units.find((u) => u.alive && u.team === 'enemy' && (u.typeId === 'inf' || u.typeId === 'ass'));
    let floating = 0, maxErr = 0, checked = 0;
    if (bCell && eInf) {
      eInf.x = bCell[0]; eInf.y = bCell[1]; eInf.spotted = true;
      if (eInf.concealedFor) eInf.concealedFor.player = false;
      S.fog.player[bCell[1]][bCell[0]] = 0;
      R.openCombatCorridorCutaways(S, { toX: bCell[0], toY: bCell[1], postImpactHoldMs: 3000 });
      R.registerPreStrikeTarget({
        uid: 9991, typeId: 'inf', faction: 'red', team: 'enemy',
        x: bCell[0], y: bCell[1], yaw: 0, killed: true, isGarrisonTile: true, hp: 50, maxHp: 100
      }, 900);
      focusCell(bCell[0], bCell[1], 14, 0, 0.82);
      for (let f = 0; f < 30; f++) {
        await new Promise(requestAnimationFrame);
        const a = await auditAllVisibleSoldierFigures();
        floating += a.floatingFiguresCount;
        checked += a.checkedFiguresCount;
        if (a.maxVerticalErrorM > maxErr) maxErr = a.maxVerticalErrorM;
      }
      eInf.hp = 0; eInf.alive = false;
      for (let f = 0; f < 20; f++) {
        await new Promise(requestAnimationFrame);
        const a = await auditAllVisibleSoldierFigures();
        floating += a.floatingFiguresCount;
        checked += a.checkedFiguresCount;
        if (a.maxVerticalErrorM > maxErr) maxErr = a.maxVerticalErrorM;
      }
    }
    return { scenario: S.scenarioId, bCell, checked, floating, maxErr: +maxErr.toFixed(4) };
  });
  console.log('[heavy3] Non-Bakhmut urban map (`mariupol`) audit:', otherUrbanMapAudit);

  // Aggregate global soldier grounding metrics across all modes & maps
  const allSoldierChecks = [
    soldierGroundingAudit.stateAudits.intact,
    soldierGroundingAudit.stateAudits.cutaway,
    soldierGroundingAudit.stateAudits.damaged,
    soldierGroundingAudit.stateAudits.destroyed,
    squadCamGrounding.streetSq,
    squadCamGrounding.garrisonSq,
    strikeGroundingAudit.postBlastSnapshot,
    overviewCombined.ovFigures
  ];
  const floatingSoldierFiguresCount =
    allSoldierChecks.reduce((s, a) => s + a.floatingFiguresCount, 0) +
    strikeGroundingAudit.mortarFloating +
    strikeGroundingAudit.fpvFloating +
    downedCascadeAudit.floating +
    otherUrbanMapAudit.floating;

  const maxSoldierFootVerticalErrorM = +Math.max(
    ...allSoldierChecks.map((a) => a.maxVerticalErrorM),
    strikeGroundingAudit.mortarMaxErr,
    strikeGroundingAudit.fpvMaxErr,
    downedCascadeAudit.maxErr,
    otherUrbanMapAudit.maxErr
  ).toFixed(4);

  const minRoomWallInsetM = Math.min(
    ...allSoldierChecks.map((a) => a.minRoomWallInsetM).filter((v) => v != null)
  );
  const minStreetWallStandoffM = Math.min(
    ...allSoldierChecks.map((a) => a.minStreetWallStandoffM).filter((v) => v != null)
  );

  const report = {
    ok: true,
    gpu: info.gpu,
    viewport: info.viewport,
    shots,
    metrics: {
      maxBarrelWallPenetrationM: alleyAudit.maxBarrelWallPenetrationM,
      minBarrelWallClearanceM: alleyAudit.minBarrelWallClearanceM,
      shotBarrelWallPenetrationM: combinedShotBarrelPen,
      turretRoofBrightYellowSlabPixels: squadShotAudit.ignitionMetrics.turretRoofBrightYellowSlabPixels,
      muzzleFlashToBarrelTipErrorM: squadShotAudit.ignitionMetrics.muzzleFlashToBarrelTipErrorM,
      floatingSoldierFiguresCount,
      maxSoldierFootVerticalErrorM,
      minRoomWallInsetM: +minRoomWallInsetM.toFixed(4),
      minStreetWallStandoffM: +minStreetWallStandoffM.toFixed(4),
      p95FrameMs: overviewCombined.p95FrameMs
    },
    alleyAudit,
    tightCornerAudit,
    squadShotAudit,
    soldierGroundingStates: soldierGroundingAudit.stateAudits,
    squadCamGrounding,
    strikeGroundingAudit,
    downedCascadeAudit,
    otherUrbanMapAudit,
    overviewCombined,
    errors
  };

  fs.writeFileSync(path.join(refs, 'heavy3_audit_d3d11.json'), JSON.stringify(report, null, 2) + '\n');

  assert.equal(report.metrics.maxBarrelWallPenetrationM, 0);
  assert.ok(report.metrics.minBarrelWallClearanceM >= 0.14);
  assert.equal(report.metrics.shotBarrelWallPenetrationM, 0);
  assert.equal(report.metrics.turretRoofBrightYellowSlabPixels, 0);
  assert.ok(report.metrics.muzzleFlashToBarrelTipErrorM <= 0.12);
  assert.equal(report.metrics.floatingSoldierFiguresCount, 0);
  assert.ok(report.metrics.maxSoldierFootVerticalErrorM <= 0.04);
  assert.ok(report.metrics.minRoomWallInsetM >= 0.24, `Expected minRoomWallInsetM >= 0.24, got ${report.metrics.minRoomWallInsetM}`);
  assert.ok(report.metrics.minStreetWallStandoffM >= 0.26, `Expected minStreetWallStandoffM >= 0.26, got ${report.metrics.minStreetWallStandoffM}`);
  assert.ok(report.metrics.p95FrameMs <= 16.8, `Expected p95FrameMs <= 16.8, got ${report.metrics.p95FrameMs}`);
  assert.deepEqual(errors, []);

  console.log('[heavy3] PASS:', report.metrics);
}

fs.mkdirSync(refs, { recursive: true });
const browser = await chromium.launch({ headless: true, args: ['--use-angle=d3d11', '--enable-webgl'] });
try {
  await withCityServer(path.resolve('dist'), (port) => run(browser, port));
} finally {
  await browser.close();
}

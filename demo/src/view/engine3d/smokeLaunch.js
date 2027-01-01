import { getTile } from '../../core/state.js?v=6fe11027e5cb';
import { clamp, mat4Mul, mat4TRS, TILE_WORLD_SIZE as CELL } from './math3d.js?v=6fe11027e5cb';

const center = n => (n + .5) * CELL;
const isBlockedWorld = (state, wx, wz) => {
  const t = getTile(state, Math.floor(wx / CELL), Math.floor(wz / CELL))?.type;
  return !t || t === 'building' || t === 'urban_block' || t === 'water';
};
const floorAt = (r, state, x, z) => {
  const gx = Math.floor(x / CELL), gy = Math.floor(z / CELL);
  if (r._footRoom?.(state, gx, gy)) return .32;
  const t = getTile(state, gx, gy)?.type;
  if (t === 'building' || t === 'urban_block') return .32;
  const groundY = typeof r._sampleFootY === 'function' ? r._sampleFootY(x, z) : r._sampleGroundY(x, z);
  return Math.max(.02, groundY);
};

// Presentation clock is independent of commander tempo. All paths, screen
// anchors and support samples are fixed at release, even if the unit moves.
export class SmokeLaunch {
  constructor() {
    this.sockets = new Map();
    this.shots = [];
    this.zones = [];
    this.calls = [];
    this.pool = [];
    this.tetheredRibbonQuadsCount = 0;
    this.continuousRibbonVertsCount = 0;
    this.postLandingArcVertsCount = 0;
    this.reset(null);
  }

  now() { return performance.now() * .001; }

  reset(state) {
    this.state = state;
    this.sockets.clear();
    this.shots.length = this.zones.length = this.calls.length = 0;
    this.tetheredRibbonQuadsCount = 0;
    this.continuousRibbonVertsCount = 0;
    this.postLandingArcVertsCount = 0;
  }

  capture(u, root, nodeMats, rig, gun) {
    let socket = this.sockets.get(u.uid);
    if (!socket) {
      const soldier = rig.nodes.find(n => n.soldierIdx === 0);
      socket = { soldier: soldier?.name };
      this.sockets.set(u.uid, socket);
    }
    const pivot = gun?.turret && nodeMats.get(gun.turret.name);
    const pos = pivot || (socket.soldier && nodeMats.get(socket.soldier)) || root;
    const axis = pivot || (gun && nodeMats.get(gun.barrel.name)) || root;
    const length = Math.hypot(axis[0], axis[2]) || 1;
    socket.x = pos[12]; socket.y = pos[13]; socket.z = pos[14];
    socket.dx = axis[0] / length; socket.dz = axis[2] / length;
    socket.gx = u.x; socket.gy = u.y;
  }

  launch(r, state, cue) {
    if (!cue) return;
    if (this.state !== state) this.reset(state);
    const { fromTile: from, target, launcherKind: kind, visibleTiles = [] } = cue;
    const curTurn = state.turn || 1;
    const realVisible = visibleTiles.filter(vt =>
      state.smokeTiles?.some(st => st && st.team === cue.deployerTeam && st.x === vt.x && st.y === vt.y &&
        (st.expiresTurn > curTurn || st.turnsLeft > 0))
    );
    if (!realVisible.length && !from) return;

    const now = this.now();
    const armor = kind === 'tucha', mortar = kind === 'mortar';
    const socket = this.sockets.get(cue.deployerUid);
    const rig = socket && socket.gx === from?.x && socket.gy === from.y ? socket : null;
    const yaw = r._unitAimYaw.get(cue.deployerUid) ?? r._unitFacingYaw.get(cue.deployerUid) ?? Math.PI / 2;
    let dx = rig?.dx ?? Math.cos(yaw), dz = rig?.dz ?? -Math.sin(yaw);
    const ox = rig?.x ?? center(from?.x ?? target.x), oz = rig?.z ?? center(from?.y ?? target.y);
    if (armor && from && (target.x !== from.x || target.y !== from.y)) {
      const txW = center(target.x) - ox, tzW = center(target.y) - oz;
      const tLen = Math.hypot(txW, tzW);
      if (tLen > 1e-3) {
        dx = txW / tLen;
        dz = tzW / tLen;
        if (cue.deployerUid != null) {
          r._unitAimYaw?.set?.(cue.deployerUid, Math.atan2(-dz, dx));
          r._invalidateUnitWorldMatsEntry?.(cue.deployerUid);
        }
      }
    }

    const latOf = t => (center(t.x) - ox) * (-dz) + (center(t.y) - oz) * dx;
    const fwdOf = t => (center(t.x) - ox) * dx + (center(t.y) - oz) * dz;
    let ordered = realVisible.slice();
    if (armor && ordered.length > 1) {
      ordered.sort((a, b) => (latOf(a) - latOf(b)) || (fwdOf(a) - fwdOf(b)));
      if (ordered.length === 5 &&
          Math.abs(latOf(ordered[1])) < .25 &&
          Math.abs(latOf(ordered[2])) < .25 &&
          Math.abs(latOf(ordered[3])) < .25) {
        ordered = [ordered[0], ordered[2], ordered[3], ordered[1], ordered[4]];
      }
    }

    const closeArmorSalvo = Boolean(
      armor && (!from || Math.abs(target.x - from.x) + Math.abs(target.y - from.y) <= 1)
    );
    let angMin = -.78, angMax = .78;
    if (closeArmorSalvo) {
      const leftBlocked = isBlockedWorld(state, ox + dx * 1.15 + dz * 1.15, oz + dz * 1.15 - dx * 1.15);
      const rightBlocked = isBlockedWorld(state, ox + dx * 1.15 - dz * 1.15, oz + dz * 1.15 + dx * 1.15);
      if (leftBlocked && !rightBlocked) { angMin = -.14; angMax = .96; }
      else if (rightBlocked && !leftBlocked) { angMin = -.96; angMax = .14; }
      else if (leftBlocked && rightBlocked) { angMin = -.22; angMax = .22; }
    }

    const base = floorAt(r, state, ox, oz);
    const opening = from && !armor && r.computeAmbushWindowWorldOrigin(state, from.x, from.y, target.x, target.y);
    if (kind === 'hand' && from) {
      r.triggerUnitActionAnim(cue.deployerUid, 'throw', from.x, from.y, target.x, target.y, 440, { activeIdx: 0 });
    }
    const count = armor ? 5 : 1;

    // Guarantee strictly ONE active smoke callout per deployer / origin tile (no duplicate stacked pills)
    let keepCalls = 0;
    for (let i = 0; i < this.calls.length; i++) {
      const prev = this.calls[i];
      const sameDeployer = cue.deployerUid != null && prev.deployerUid === cue.deployerUid;
      const sameOrigin = from && prev.fromTile && prev.fromTile.x === from.x && prev.fromTile.y === from.y;
      if (!sameDeployer && !sameOrigin) this.calls[keepCalls++] = prev;
    }
    this.calls.length = keepCalls;

    const call = {
      ...cue, fog: null, start: now, text: '[ ' + cue.label + ' ]',
      x: ox, z: oz, y: base + 1.9, screen: {}, drawn: false
    };
    this.calls.push(call);
    const paths = [];
    for (let i = 0; i < count; i++) {
      const side = armor ? (i - 2) / 2 : 0;
      const p = this.pool.pop() || {};
      p.start = now;
      p.size = armor ? .056 : .064;
      p.hand = !armor;
      p.mortar = mortar;
      p.rig = !!rig;
      p.segments = 0;
      p.puffsEmitted = 0;
      p.drawn = false;
      p.maxRatio = 0;
      const tileIdx = armor && ordered.length
        ? (ordered.length >= count ? i : Math.min(ordered.length - 1, Math.floor(i * ordered.length / count)))
        : 0;
      const tile = (armor && ordered.length ? ordered[tileIdx] : (ordered.find(t => t.x === target.x && t.y === target.y) || ordered[0])) || target;
      p.tile = tile;
      let x = center(tile.x), z = center(tile.y);
      if (armor) {
        const lateral = (side < 0 ? -1 : 1) * (.21 + .11 * Math.abs(side));
        p.ax = ox + dx * .22 - dz * lateral;
        p.az = oz + dz * .22 + dx * lateral;
        p.ay = base + clamp((rig?.y ?? base + .54) - base + .12, .55, .82);
        if (closeArmorSalvo || Math.hypot(x - ox, z - oz) < 1.38) {
          // Outer forward semi-ring (radius 1.46..1.80 m from turret axis) so close-range grenades never loop overhead
          const u = count > 1 ? i / (count - 1) : .5;
          const ang = angMin + (angMax - angMin) * u;
          const ca = Math.cos(ang), sa = Math.sin(ang);
          const fvx = dx * ca - dz * sa;
          const fvz = dz * ca + dx * sa;
          const ringR = (angMax - angMin) < .5
            ? (1.42 + .10 * i)
            : (1.48 + .28 * (1 - Math.abs(side)));
          x = ox + fvx * ringR;
          z = oz + fvz * ringR;
          if (isBlockedWorld(state, x, z)) {
            x = ox + dx * ringR - dz * side * .32;
            z = oz + dz * ringR + dx * side * .32;
          }
        } else {
          x -= dz * side * .52;
          z += dx * side * .52;
          x = clamp(x, tile.x * CELL + .28, (tile.x + 1) * CELL - .28);
          z = clamp(z, tile.y * CELL + .28, (tile.y + 1) * CELL - .28);
        }
      } else if (!from) {
        // Use a visible sector edge, independent of the hidden unit's position.
        const fog = cue.fog;
        let distance = Infinity;
        p.ax = x; p.az = z;
        for (const [vx, vz] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) {
          let gx = target.x, gy = target.y, steps = 0;
          while (fog?.[gy + vz]?.[gx + vx] === 0 && steps < distance) {
            gx += vx; gy += vz; steps++;
          }
          if (steps >= distance) continue;
          distance = steps;
          p.ax = center(gx) + vx * (CELL * .5 - .02);
          p.az = center(gy) + vz * (CELL * .5 - .02);
        }
        p.ay = base + 1.05;
      } else if (opening?.fromWindow) {
        p.ax = opening.wx; p.az = opening.wz; p.ay = opening.wy;
      } else {
        const dist = Math.hypot(x - ox, z - oz) || 1;
        p.ax = ox + (x - ox) / dist * .13;
        p.az = oz + (z - oz) / dist * .13;
        p.ay = base + .64;
      }
      p.bx = x; p.bz = z; p.by = floorAt(r, state, x, z);
      const horizDistM = Math.hypot(p.bx - p.ax, p.bz - p.az);
      p.horizDistM = horizDistM;
      p.turretRadialDistM = Math.hypot(p.bx - ox, p.bz - oz);
      const dSafe = horizDistM || 1;
      p.dirX = (p.bx - p.ax) / dSafe;
      p.dirZ = (p.bz - p.az) / dSafe;
      if (armor) {
        p.flight = .23 + .02 * i;
        p.apex = clamp(horizDistM * .15, .14, .44);
        p.rollX = 0; p.rollZ = 0;
        p.endY = p.by;
      } else if (mortar) {
        p.flight = .58;
        p.apex = clamp(horizDistM * .20, .90, 2.20);
        p.rollX = 0; p.rollZ = 0;
        p.endY = p.by;
      } else if (!from) {
        p.flight = .34;
        p.apex = clamp(horizDistM * .18, .26, .52);
        p.rollX = p.dirX * .12; p.rollZ = p.dirZ * .12;
        p.endY = floorAt(r, state, x + p.rollX, z + p.rollZ);
      } else {
        p.flight = clamp(.34 + horizDistM * .022, .34, .48);
        p.apex = clamp(horizDistM * .20, .26, .78);
        p.rollX = p.dirX * .14; p.rollZ = p.dirZ * .14;
        p.endY = floorAt(r, state, x + p.rollX, z + p.rollZ);
      }
      paths.push(p);
      this.shots.push(p);
    }
    cue.impactMs = paths[0].flight * 1000;
    for (let i = 0; i < ordered.length; i++) {
      const tile = ordered[i];
      const st = state.smokeTiles?.find(t => t && t.team === cue.deployerTeam && t.x === tile.x && t.y === tile.y &&
        (t.expiresTurn > curTurn || t.turnsLeft > 0));
      if (!st) continue;
      let bestPath = paths.find(pt => pt.tile && pt.tile.x === tile.x && pt.tile.y === tile.y);
      if (!bestPath) {
        const tcx = center(tile.x), tcz = center(tile.y);
        let bestD = Infinity;
        for (let k = 0; k < paths.length; k++) {
          const d = Math.hypot(paths[k].bx - tcx, paths[k].bz - tcz);
          if (d < bestD) { bestD = d; bestPath = paths[k]; }
        }
      }
      const anchorX = clamp(bestPath.bx, tile.x * CELL + .24, (tile.x + 1) * CELL - .24);
      const anchorZ = clamp(bestPath.bz, tile.y * CELL + .24, (tile.y + 1) * CELL - .24);
      this.addZone(st, tile.x, tile.y, anchorX, floorAt(r, state, anchorX, anchorZ), anchorZ, bestPath.flight, now);
    }
  }

  addZone(tile, x, y, wx, wy, wz, flight, now) {
    if (!tile) return;
    // A refreshed tile keeps its existing density during the second flight.
    if (this.zones.some(z => z.tile === tile)) return;
    this.zones.push({
      tile, x, y, wx, wy, wz, land: now + flight,
      scale: 0, alpha: 0, fadeAt: Infinity, radius: 1
    });
  }

  update(r, state, P, mvp) {
    const now = this.now();
    let n = 0;
    for (let i = 0; i < this.calls.length; i++) {
      const c = this.calls[i];
      c.age = now - c.start;
      if (c.age < 1.65) this.calls[n++] = c;
    }
    this.calls.length = n;
    n = 0;
    for (let i = 0; i < this.zones.length; i++) {
      const z = this.zones[i], tile = z.tile;
      if (!tile) continue;
      if (z.fadeAt === Infinity && (!state.smokeTiles?.includes(tile) ||
          (tile.expiresTurn <= state.turn && !(tile.turnsLeft > 0)))) z.fadeAt = now;
      const fade = clamp(1 - (now - z.fadeAt) / .64, 0, 1);
      if (!fade) continue;
      const t = clamp((now - z.land) / .72, 0, 1);
      const k = t * t * (3 - 2 * t);
      z.scale = now < z.land ? 0 : .18 + .82 * k;
      z.alpha = now < z.land ? 0 : (.28 + .72 * Math.sqrt(k)) * fade;
      this.zones[n++] = z;
    }
    this.zones.length = n;
    if (!this.shots.length) return;
    const gl = r.gl, mesh = r.cache._map.get('prim:shell_casing');
    r._bindPbrAttribs(P, mesh);
    n = 0;
    const vp = r.camera.vpMat;
    const f = 2 * Math.tan((r.camera.fovDeg || 42) * Math.PI / 360);
    for (let i = 0; i < this.shots.length; i++) {
      const p = this.shots[i], age = now - p.start, landed = age - p.flight;
      const maxPostLand = p.hand ? .52 : .20;
      if (landed > maxPostLand) { this.pool.push(p); continue; }
      this.shots[n++] = p;
      const t = clamp(age / p.flight, 0, 1), bounce = p.hand ? clamp(landed / .22, 0, 1) : 0;
      p.x = p.ax + (p.bx - p.ax) * t + p.rollX * bounce;
      p.z = p.az + (p.bz - p.az) * t + p.rollZ * bounce;
      p.y = p.ay + (p.by - p.ay) * t + 4 * p.apex * t * (1 - t) +
        (p.hand ? (.018 + (p.endY - p.by) * bounce + .075 * Math.sin(Math.PI * bounce)) : .09);
      p.flying = landed < 0;
      const depth = vp[3] * p.x + vp[7] * p.y + vp[11] * p.z + vp[15];
      const aperture = Math.max(.001, depth - .05) * f;
      const area = .09 * .09 * r.viewH / (aperture * aperture * r.viewW);
      // 3D6 grenades burst into pyrotechnic smoke at t === t_land; RDG-2 canisters roll briefly on ground
      p.drawn = (p.flying || p.hand) && area <= .008;
      if (p.drawn) {
        p.maxRatio = Math.max(p.maxRatio, area);
        if (p.hand) {
          gl.uniform3f(P.u.uTint, .38, .41, .34);
          gl.uniform1f(P.u.uEmissive, .05);
        } else {
          gl.uniform3f(P.u.uTint, .31, .35, .26);
          gl.uniform1f(P.u.uEmissive, .04);
        }
        const scale = p.size / .231;
        const yawRot = Math.atan2(-p.dirZ, p.dirX);
        const pitchRot = p.hand ? age * 14 : (.35 - .7 * t);
        const rollRot = p.hand ? (p.flying ? (1 - t) * 11 : 0) : 0;
        mat4TRS(p.x, p.y, p.z, pitchRot, yawRot, rollRot, scale, scale, scale, r._fxModelMat);
        mat4Mul(vp, r._fxModelMat, mvp);
        gl.uniformMatrix4fv(P.u.uModel, false, r._fxModelMat);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        gl.drawArrays(gl.TRIANGLES, 0, mesh.count);
      }
      r.vfx.emitSmokeArc(p, age, t, landed);
    }
    this.shots.length = n;
    gl.uniform3f(P.u.uTint, 1, 1, 1);
    gl.uniform1f(P.u.uEmissive, 0);
  }
}

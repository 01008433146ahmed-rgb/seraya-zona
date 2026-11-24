// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Frostpunk-Style Live 3D Dawn Panorama
// Renders the entire unified open campaign theater ("bridgehead_2026") on
// #title-bg-canvas from second 0: oblique dawn sun shafts, valley river mist,
// charred smoking wrecks, live supply trucks with headlights on the dirt road,
// distant horizon flashes, and smooth Catmull-Rom spline camera flight gliding
// softly through low-altitude cloud wisps between viewpoints.
// Exposes getCameraPose() for a seamless 0.7s zero-cut handoff into battle!
// ═══════════════════════════════════════════════════════════════════════════

import { createInitialState, getElevation } from '../core/state.js';
import { MapEngine } from '../core/map.js';
import { UnitManager } from '../core/units.js';
import { Renderer3D } from './engine3d/renderer3d.js';
import { tileToWorld3D, clamp } from './engine3d/math3d.js';

function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return 0.5 * (
    (2 * p1) +
    (-p0 + p2) * t +
    (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
    (-p0 + 3 * p1 - 3 * p2 + p3) * t3
  );
}

// 5 scenic spline keyframes kept strictly inside central built-up Bakhmut blocks (NO grey void horizon!)
const SPLINE_WAYPOINTS = [
  { gx: 8.8,  gy: 8.2,  elev: 0.6, yaw: 0.38,  pitch: 0.45, dist: 12.8 },
  { gx: 10.8, gy: 9.2,  elev: 0.7, yaw: 0.14,  pitch: 0.46, dist: 13.2 },
  { gx: 11.2, gy: 7.0,  elev: 0.6, yaw: -0.42, pitch: 0.45, dist: 13.4 },
  { gx: 8.2,  gy: 6.4,  elev: 0.7, yaw: -0.68, pitch: 0.48, dist: 13.8 },
  { gx: 7.2,  gy: 8.8,  elev: 0.6, yaw: 0.64,  pitch: 0.46, dist: 13.0 }
];

function isDrivableRoadTile(st, gx, gy) {
  if (!st || !st.grid || gx < 2 || gy < 2 || gx > (st.width || 18) - 3 || gy > (st.height || 14) - 3) {
    return false;
  }
  const tl = st.grid[gy]?.[gx];
  return Boolean(tl && tl.type === 'road');
}

function findShortestRoadPath(st, sx, sy, ex, ey) {
  const W = st.width || 18;
  const H = st.height || 14;
  const start = sy * W + sx;
  const goal = ey * W + ex;
  const prev = new Int32Array(W * H).fill(-1);
  const visited = new Uint8Array(W * H);
  visited[start] = 1;
  const queue = [start];
  let head = 0;
  while (head < queue.length && head < W * H) {
    const cur = queue[head++];
    if (cur === goal) break;
    const cx = cur % W;
    const cy = (cur - cx) / W;
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) {
      const nx = cx + dx;
      const ny = cy + dy;
      if (!isDrivableRoadTile(st, nx, ny)) continue;
      const nIdx = ny * W + nx;
      if (visited[nIdx]) continue;
      visited[nIdx] = 1;
      prev[nIdx] = cur;
      queue.push(nIdx);
    }
  }
  if (!visited[goal]) return [];
  const pts = [];
  let cur = goal;
  let g = 0;
  while (cur !== -1 && g++ < W * H) {
    pts.push({ x: cur % W, y: Math.floor(cur / W) });
    cur = prev[cur];
  }
  return pts.reverse();
}

function buildValidatedRoadLoop(st) {
  const anchors = [];
  for (const cand of [
    { x: 6, y: 7 },
    { x: 10, y: 7 },
    { x: 10, y: 10 },
    { x: 6, y: 10 }
  ]) {
    if (isDrivableRoadTile(st, cand.x, cand.y)) anchors.push(cand);
  }
  if (anchors.length >= 3) {
    const loop = [];
    for (let i = 0; i < anchors.length; i++) {
      const a = anchors[i];
      const b = anchors[(i + 1) % anchors.length];
      const seg = findShortestRoadPath(st, a.x, a.y, b.x, b.y);
      if (!seg.length) break;
      for (let k = 0; k < seg.length - 1; k++) loop.push(seg[k]);
    }
    if (loop.length >= 8 && loop.every((p) => isDrivableRoadTile(st, p.x, p.y))) {
      return loop;
    }
  }
  // Fallback: largest orthogonal contiguous road loop strictly inside city bounds
  const roadTiles = [];
  const W = st.width || 18;
  const H = st.height || 14;
  for (let y = 2; y <= H - 3; y++) {
    for (let x = 2; x <= W - 3; x++) {
      if (isDrivableRoadTile(st, x, y)) roadTiles.push({ x, y });
    }
  }
  if (roadTiles.length >= 2) {
    const pA = roadTiles[0];
    const pB = roadTiles[Math.min(roadTiles.length - 1, Math.floor(roadTiles.length * 0.65))];
    const fwd = findShortestRoadPath(st, pA.x, pA.y, pB.x, pB.y);
    if (fwd.length >= 2) {
      const back = fwd.slice(1, -1).reverse();
      return [...fwd, ...back];
    }
  }
  return [{ x: 6, y: 7 }, { x: 7, y: 7 }, { x: 8, y: 7 }, { x: 9, y: 7 }, { x: 8, y: 7 }, { x: 7, y: 7 }];
}

export class TitleDiorama3D {
  constructor() {
    this.canvas = null;
    this.renderer3d = null;
    this.state = null;
    this.rafId = null;
    this.running = false;
    this._lastMs = 0;
    this._elapsedSec = 0;
    this._fxTimer = 0;
    this._barragesScheduled = [];
    this._roadLoop = [];
    this._convoyUids = [];
    this._reconOrbits = [];
    this._cityTargetPool = [];
    this._uiState = {
      graphicsMode: '3d',
      cameraMode: 'optic',
      isPanorama: true,
      panoramaCloudWisp: 0,
      panoramaConvoys: [],
      panoramaUnitOverrides: {},
      panoramaSearchBeams: [],
      showThreatMap: false,
      showSupplyLines: false,
      showEwOverlay: true,
      guideEnabled: false,
      guideStep: null,
      guideArc3D: null
    };
  }

  _ensureInit(canvas) {
    if (!canvas) return false;
    if (this.renderer3d && this.canvas === canvas) {
      return this.renderer3d.available;
    }
    this.canvas = canvas;
    try {
      this.renderer3d = new Renderer3D(canvas);
      if (!this.renderer3d.available) return false;
      this._buildShowcaseState();
      return true;
    } catch (_) {
      this.renderer3d = null;
      return false;
    }
  }

  _buildShowcaseState() {
    // Pure dry urban frontline city panorama ("bakhmut" — ZERO river/water, ZERO naval boats!)
    const st = createInitialState({
      scenarioId: 'bakhmut',
      aiDifficulty: 'medium',
      weather: 'clear',
      timeOfDay: 'dawn',
      playerFaction: 'blue',
      lang: 'ru',
      rngSeed: 202607
    });
    MapEngine.generateMap(st);
    // Guarantee zero water/river tiles on the title urban backdrop
    for (let y = 0; y < st.height; y++) {
      for (let x = 0; x < st.width; x++) {
        const tl = st.grid?.[y]?.[x];
        if (tl && (tl.type === 'water' || tl.type === 'bridge' || tl.type === 'pontoon')) {
          tl.type = 'road';
        }
      }
    }
    const panoramaSelection = [
      { id: 'rec', n: 3 },
      { id: 'ew', n: 1 },
      { id: 'tnk', n: 2 },
      { id: 'apc', n: 2 },
      { id: 'ass', n: 2 },
      { id: 'inf', n: 2 },
      { id: 'mor', n: 1 },
      { id: 'mrl', n: 1 },
      { id: 'fpv_fiber', n: 1 },
      { id: 'fpv', n: 1 },
      { id: 'supply_truck', n: 2 }
    ];
    UnitManager.spawnScenarioForces(st, panoramaSelection, {});
    st.units = (st.units || []).filter((u) => u && u.typeId !== 'usv');
    UnitManager.startTeamTurn(st, 'player');

    const W = st.width || 18;
    const H = st.height || 14;
    this._roadLoop = buildValidatedRoadLoop(st);

    // Seat EW station in a visible courtyard quarter and emit pulsing EM wave zone!
    const ewUnit = (st.units || []).find((u) => u && u.typeId === 'ew');
    if (ewUnit) {
      let court = { x: Math.min(W - 4, 8), y: Math.min(H - 4, 7) };
      outer: for (let gy = 4; gy <= H - 4; gy++) {
        for (let gx = 4; gx <= W - 5; gx++) {
          const tl = st.grid?.[gy]?.[gx];
          if (tl && (tl.type === 'grass' || tl.type === 'crater' || tl.type === 'road') &&
            !(st.units || []).some((o) => o !== ewUnit && o.x === gx && o.y === gy)) {
            court = { x: gx, y: gy };
            break outer;
          }
        }
      }
      ewUnit.x = court.x;
      ewUnit.y = court.y;
      ewUnit.ewActive = true;
      st.ewZones = [{ x: ewUnit.x, y: ewUnit.y, radius: 3, active: true, team: ewUnit.team, unitId: ewUnit.uid }];
    }

    // Collect road convoy vehicle UIDs, orbiting recon drone configs & interior urban targets (strict 2..W-3, 2..H-3!)
    this._convoyUids = (st.units || [])
      .filter((u) => u && u.alive && u.team === 'player' && (u.typeId === 'supply_truck' || u.typeId === 'apc'))
      .slice(0, 3)
      .map((u) => u.uid);

    const recUnits = (st.units || []).filter((u) => u && u.alive && u.typeId === 'rec');
    const orbitCenters = [
      { cx: Math.max(4, Math.floor(W * 0.38)), cy: Math.max(4, Math.floor(H * 0.42)), r: 2.3, speed: 0.42, alt: 3.1, phase: 0.0 },
      { cx: Math.min(W - 5, Math.floor(W * 0.62)), cy: Math.max(4, Math.floor(H * 0.46)), r: 2.6, speed: -0.36, alt: 3.4, phase: 2.1 },
      { cx: Math.floor(W * 0.50), cy: Math.min(H - 5, Math.floor(H * 0.60)), r: 2.1, speed: 0.48, alt: 2.85, phase: 4.2 }
    ];
    this._reconOrbits = recUnits.slice(0, 3).map((u, idx) => ({
      uid: u.uid,
      ...orbitCenters[idx % orbitCenters.length]
    }));

    this._cityTargetPool = [];
    for (let gy = 2; gy <= H - 3; gy++) {
      for (let gx = 2; gx <= W - 3; gx++) {
        const tl = st.grid?.[gy]?.[gx];
        if (tl && (tl.type === 'building' || tl.type === 'ruins' || tl.type === 'trench' || tl.type === 'crater')) {
          this._cityTargetPool.push({ x: gx, y: gy });
        }
      }
    }
    if (!this._cityTargetPool.length) {
      this._cityTargetPool.push({ x: Math.floor(W * 0.5), y: Math.floor(H * 0.5) });
    }

    // Clear Fog of War for the sweeping Frostpunk fullscreen vista so the entire front shines!
    if (st.fog?.player) {
      for (let y = 0; y < st.height; y++) {
        for (let x = 0; x < st.width; x++) {
          st.fog.player[y][x] = 0;
        }
      }
    }
    for (const u of st.units || []) {
      if (u && u.alive) u.spotted = true;
    }

    this.state = st;
    this._applySplineAt(0, true);
  }

  _sampleConvoyTrucks(timeSec) {
    if (!this.state || !this._roadLoop.length) return [];
    const pts = this._roadLoop;
    const n = pts.length;
    const out = [];
    const overrides = {};
    const count = Math.max(2, this._convoyUids.length);
    for (let k = 0; k < count; k++) {
      const prog = ((timeSec * 0.14 + k / count) % 1.0) * n;
      const i0 = Math.floor(prog) % n;
      const i1 = (i0 + 1) % n;
      const f = prog - Math.floor(prog);
      const a = pts[i0];
      const b = pts[i1];
      const gx = a.x + (b.x - a.x) * f;
      const gy = a.y + (b.y - a.y) * f;
      const e0 = getElevation(this.state, a.x, a.y);
      const e1 = getElevation(this.state, b.x, b.y);
      const [wx, wy, wz] = tileToWorld3D(gx, gy, e0 + (e1 - e0) * f);
      const [bx, , bz] = tileToWorld3D(b.x, b.y, e1);
      const [ax, , az] = tileToWorld3D(a.x, a.y, e0);
      const yaw = Math.atan2(-(bz - az), bx - ax);
      out.push({ x: wx, y: wy, z: wz, yaw, gx: a.x, gy: a.y });
      const uid = this._convoyUids[k];
      if (uid != null) {
        overrides[uid] = { wx, wy, wz, yaw };
      }
    }
    // Smooth circular drone orbits inside city perimeter + downward cyan search beams
    const searchBeams = [];
    for (let i = 0; i < this._reconOrbits.length; i++) {
      const o = this._reconOrbits[i];
      const ang = timeSec * o.speed + o.phase;
      const gx = clamp(o.cx + Math.cos(ang) * o.r, 2.2, (this.state.width || 18) - 3.2);
      const gy = clamp(o.cy + Math.sin(ang) * o.r, 2.2, (this.state.height || 14) - 3.2);
      const [wx, wy, wz] = tileToWorld3D(gx, gy, getElevation(this.state, Math.round(gx), Math.round(gy)));
      const yaw = -ang + (o.speed >= 0 ? -Math.PI * 0.5 : Math.PI * 0.5);
      overrides[o.uid] = { wx, wy: wy + o.alt - 1.25, wz, yaw };
      const sw = Math.sin(timeSec * 1.1 + i * 1.7) * 0.9;
      searchBeams.push({
        x: wx,
        y: wy + o.alt,
        z: wz,
        tx: wx + sw,
        ty: wy + 0.05,
        tz: wz + Math.cos(timeSec * 0.9 + i) * 0.9
      });
    }
    this._uiState.panoramaUnitOverrides = overrides;
    this._uiState.panoramaSearchBeams = searchBeams;
    return out;
  }

  _applySplineAt(elapsedSec, snap = false) {
    if (!this.renderer3d?.camera) return;
    const cam = this.renderer3d.camera;
    const n = SPLINE_WAYPOINTS.length;
    const segDur = 11.5; // Slow majestic 11.5s per spline leg
    const total = (elapsedSec / segDur) % n;
    const idx = Math.floor(total);
    const localT = total - idx;

    const p0 = SPLINE_WAYPOINTS[(idx - 1 + n) % n];
    const p1 = SPLINE_WAYPOINTS[idx % n];
    const p2 = SPLINE_WAYPOINTS[(idx + 1) % n];
    const p3 = SPLINE_WAYPOINTS[(idx + 2) % n];

    const gx = catmullRom(p0.gx, p1.gx, p2.gx, p3.gx, localT);
    const gy = catmullRom(p0.gy, p1.gy, p2.gy, p3.gy, localT);
    const elev = catmullRom(p0.elev, p1.elev, p2.elev, p3.elev, localT);
    const yaw = catmullRom(p0.yaw, p1.yaw, p2.yaw, p3.yaw, localT);
    const pitch = clamp(catmullRom(p0.pitch, p1.pitch, p2.pitch, p3.pitch, localT), 0.28, 0.56);
    const dist = clamp(catmullRom(p0.dist, p1.dist, p2.dist, p3.dist, localT), 12.8, 21.0);

    // Crisp high-contrast live 3D Bakhmut quarters backdrop with ZERO whitish cloud haze!
    this._uiState.panoramaCloudWisp = 0;

    cam.centerOnTile(gx, gy, elev, false);
    cam.goalYaw = yaw;
    cam.goalPitch = pitch;
    cam.goalDistance = dist;
    if (snap) cam.snapToGoal();
  }

  /**
   * Snapshot exact live panorama camera pose so battle Renderer3D can seamlessly
   * glide upward from the EXACT menu frame without any hard cut or black flash!
   */
  getCameraPose() {
    const cam = this.renderer3d?.camera;
    if (!cam) return null;
    return {
      targetX: cam.targetX,
      targetY: cam.targetY,
      targetZ: cam.targetZ,
      yaw: cam.yaw,
      pitch: cam.pitch,
      distance: cam.distance
    };
  }

  start(canvas) {
    if (this.running) return true;
    if (!this._ensureInit(canvas)) return false;
    this.running = true;
    this._lastMs = performance.now();
    this._fxTimer = 0;

    const tick = (nowMs) => {
      if (!this.running) return;
      const titleEl = document.getElementById('title-screen');
      if (!titleEl || titleEl.classList.contains('hidden')) {
        this.stop();
        return;
      }

      const dtMs = Math.min(50, Math.max(8, nowMs - (this._lastMs || nowMs)));
      this._lastMs = nowMs;
      this._elapsedSec += dtMs * 0.001;
      const timeSec = nowMs * 0.001;

      const w = window.innerWidth || 1920;
      const h = window.innerHeight || 1080;
      this.renderer3d.resize(w, h);

      this._applySplineAt(this._elapsedSec, false);
      this._uiState.panoramaConvoys = this._sampleConvoyTrucks(this._elapsedSec);

      // Process queued cascading city artillery blasts strictly inside (2..W-3, 2..H-3)
      for (let bi = this._barragesScheduled.length - 1; bi >= 0; bi--) {
        const bItem = this._barragesScheduled[bi];
        bItem.delayMs -= dtMs;
        if (bItem.delayMs <= 0) {
          this.renderer3d.spawnExplosion3D(bItem.x, bItem.y, 1.05, false);
          this._barragesScheduled.splice(bi, 1);
        }
      }

      // Periodic urban Drone / FPV Dive / Cascading 3-4-Shell Artillery Barrage strictly inside city quarters!
      this._fxTimer += dtMs;
      if (this._fxTimer >= 3600 && this.state?.units?.length >= 2) {
        this._fxTimer = 0;
        const W = this.state.width || 18;
        const H = this.state.height || 14;
        const clampCity = (v, lim) => clamp(Math.round(v), 2, Math.max(2, lim - 3));
        const shooters = this.state.units.filter(
          (u) => u && u.alive && !this._convoyUids.includes(u.uid) && !this._reconOrbits.some((o) => o.uid === u.uid)
        );
        const cityTargets = this._cityTargetPool;
        if (shooters.length && cityTargets.length) {
          const tickIdx = Math.floor(this._elapsedSec / 3.6);
          const shooter = shooters[tickIdx % shooters.length];
          const baseT = cityTargets[(tickIdx * 3) % cityTargets.length];
          const sx = clampCity(shooter.x, W);
          const sy = clampCity(shooter.y, H);
          const tx = clampCity(baseT.x, W);
          const ty = clampCity(baseT.y, H);
          if (tickIdx % 2 === 0) {
            // Fast strike FPV dive with tracer into an interior city target
            this.renderer3d.recordUnitFire(shooter.uid, sx, sy, tx, ty, {
              warhead: 'top_attack',
              spriteType: 'fpv_fiber',
              flightDurationMs: 740
            });
            this._barragesScheduled.push({ x: tx, y: ty, delayMs: 740 });
          } else {
            // Cascading 3-4-shell city artillery bombardment with concrete rubble & sparks inside blocks
            for (let sh = 0; sh < 4; sh++) {
              const rx = clampCity(tx + (sh % 2 === 0 ? 0 : 1), W);
              const ry = clampCity(ty + (sh < 2 ? 0 : 1), H);
              this.renderer3d.recordUnitFire(shooter.uid, sx, sy, rx, ry, {
                warhead: 'he_area',
                spriteType: 'mor',
                flightDurationMs: 760 + sh * 220
              });
              this._barragesScheduled.push({ x: rx, y: ry, delayMs: 760 + sh * 220 });
            }
          }
        }
      }

      try {
        this.renderer3d.render(this.state, this._uiState, dtMs, timeSec);
      } catch (e) {
        console.warn('[TitleDiorama3D] Recovered frame:', e);
      }
      this.rafId = requestAnimationFrame(tick);
    };

    this.rafId = requestAnimationFrame(tick);
    return true;
  }

  stop() {
    this.running = false;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this._fxTimer = 0;
    this.renderer3d?.releaseTransientGpu?.();
  }
}

export const titleDiorama3d = new TitleDiorama3D();

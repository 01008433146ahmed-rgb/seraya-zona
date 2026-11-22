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

// 5 scenic spline keyframes sweeping across the unified open Bridgehead theater
// (river crossing -> dirt highway convoy -> trenches & wrecks -> windbreak flank -> commanding Kurgan)
const SPLINE_WAYPOINTS = [
  { gx: 10.6, gy: 7.4,  elev: 0.4, yaw: 0.48,  pitch: 0.34, dist: 14.8 }, // Low dawn pass over misty river & capital bridge
  { gx: 10.2, gy: 10.8, elev: 0.7, yaw: 0.14,  pitch: 0.38, dist: 15.6 }, // Supply road, anti-drone nets & truck headlights
  { gx: 14.4, gy: 6.8,  elev: 0.5, yaw: -0.52, pitch: 0.36, dist: 16.4 }, // Eastern pontoon crossing, trenches & smoking wrecks
  { gx: 11.0, gy: 3.4,  elev: 1.5, yaw: -0.82, pitch: 0.42, dist: 17.6 }, // Commanding Kurgan hill & distant horizon flashes
  { gx: 7.2,  gy: 7.6,  elev: 0.7, yaw: 0.88,  pitch: 0.39, dist: 16.2 }  // Western ravine & forest windbreaks sweeping back to bridge
];

const CONVOY_ROAD_PATH = [
  { x: 10, y: 14 }, { x: 10, y: 12 }, { x: 10, y: 11 },
  { x: 13, y: 11 }, { x: 16, y: 11 }, { x: 16, y: 8 },
  { x: 16, y: 6 },  { x: 16, y: 4 },  { x: 12, y: 4 },
  { x: 10, y: 4 },  { x: 10, y: 7 },  { x: 10, y: 10 }
];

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
    this._uiState = {
      graphicsMode: '3d',
      cameraMode: 'optic',
      isPanorama: true,
      panoramaCloudWisp: 0,
      panoramaConvoys: [],
      showThreatMap: false,
      showSupplyLines: false,
      showEwOverlay: false,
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
    // Full unified open "Битва за Плацдарм" dawn theater (ZERO isolated small arenas, ZERO naval boats!)
    const st = createInitialState({
      scenarioId: 'bridgehead_2026',
      aiDifficulty: 'medium',
      weather: 'clear',
      timeOfDay: 'dawn',
      playerFaction: 'blue',
      lang: 'ru',
      rngSeed: 202607
    });
    MapEngine.generateMap(st);
    const panoramaSelection = [
      { id: 'tnk', n: 2 },
      { id: 'apc', n: 1 },
      { id: 'ass', n: 2 },
      { id: 'inf', n: 2 },
      { id: 'mor', n: 1 },
      { id: 'fpv_fiber', n: 1 },
      { id: 'supply_truck', n: 2 }
    ];
    UnitManager.spawnScenarioForces(st, panoramaSelection, {});
    st.units = (st.units || []).filter((u) => u && u.typeId !== 'usv');
    UnitManager.startTeamTurn(st, 'player');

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
    if (!this.state) return [];
    const out = [];
    const pts = CONVOY_ROAD_PATH;
    const n = pts.length;
    for (let k = 0; k < 2; k++) {
      const prog = ((timeSec * 0.24 + k * 0.52) % 1.0) * n;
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
      out.push({ x: wx, y: wy, z: wz, yaw });
    }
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

    // Soft low-altitude cloud band sweeps past smoothly near waypoint transitions (localT ~ 0 / 1)
    const edgeProx = Math.max(0, 1.0 - Math.min(localT, 1.0 - localT) / 0.22);
    this._uiState.panoramaCloudWisp = edgeProx * edgeProx * 0.92;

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

      // Periodic distant frontline tracer arcs & artillery flashes on the northern horizon
      this._fxTimer += dtMs;
      if (this._fxTimer >= 3400 && this.state?.units?.length >= 2) {
        this._fxTimer = 0;
        const blues = this.state.units.filter((u) => u && u.alive && u.team === 'player');
        const reds = this.state.units.filter((u) => u && u.alive && u.team === 'enemy');
        if (blues.length && reds.length) {
          const b = blues[Math.floor(timeSec) % blues.length];
          const r = reds[Math.floor(timeSec * 1.3) % reds.length];
          const phase = Math.floor(timeSec / 3.4) % 3;
          if (phase === 0) {
            this.renderer3d.recordUnitFire(b.uid, b.x, b.y, r.x, r.y, { warhead: 'he_area', spriteType: 'mrl' });
          } else if (phase === 1) {
            this.renderer3d.recordUnitFire(b.uid, b.x, b.y, r.x, r.y, { warhead: 'top_attack', spriteType: 'fpv_fiber' });
          } else {
            this.renderer3d.spawnExplosion3D(r.x, r.y, 1.05, false);
          }
        }
      }

      this.renderer3d.render(this.state, this._uiState, dtMs, timeSec);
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

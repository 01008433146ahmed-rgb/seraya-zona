// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Tactical 3D Dawn Panorama (RC3.4)
// Elevated tactical map vantage over Bakhmut blocks & crossroads:
//   - Slow, stately cinematic camera drift (zero dizziness, zero map void)
//   - Existing 3D armored vehicles (tanks & APCs) patrolling closed interior
//     paved road loops with clean intersection turns (ZERO white vans, ZERO
//     map-edge exits!)
//   - Staggered orbiting fixed-wing recon radio drones above rooftops
//   - Rare silent distant tank / MLRS salvos into far ruins (muzzle flash,
//     tracer/arc, impact smoke — zero audio spam in menu)
// ═══════════════════════════════════════════════════════════════════════════

import { createInitialState, getElevation } from '../core/state.js?v=6fe11027e5cb';
import { MapEngine } from '../core/map.js?v=6fe11027e5cb';
import { UnitManager } from '../core/units.js?v=6fe11027e5cb';
import { Renderer3D } from './engine3d/renderer3d.js?v=6fe11027e5cb';
import { tileToWorld3D, clamp } from './engine3d/math3d.js?v=6fe11027e5cb';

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

// RC4.6: Low, dynamic cinematic street-level tactical camera anchored deep inside the Bakhmut urban core
// (pitch ~0.51–0.55, dist ~17.8–18.8) with tight drift bounds so cut-off map-edge buildings NEVER appear at 1280x720.
const SPLINE_WAYPOINTS = [
  { gx: 8.85, gy: 6.95, elev: 0.65, yaw: 0.10,  pitch: 0.53, dist: 18.2 },
  { gx: 9.05, gy: 6.75, elev: 0.65, yaw: 0.04,  pitch: 0.51, dist: 17.9 },
  { gx: 8.90, gy: 6.65, elev: 0.65, yaw: -0.06, pitch: 0.54, dist: 18.5 },
  { gx: 8.70, gy: 6.80, elev: 0.65, yaw: -0.11, pitch: 0.52, dist: 18.0 },
  { gx: 8.80, gy: 7.00, elev: 0.65, yaw: 0.02,  pitch: 0.55, dist: 18.6 }
];

function isExactRoadTile(st, gx, gy) {
  if (!st || !st.grid || gx < 2 || gy < 2 || gx > (st.width || 18) - 3 || gy > (st.height || 14) - 2) {
    return false;
  }
  const tl = st.grid[gy]?.[gx];
  return Boolean(tl && tl.type === 'road');
}

function validateClosedRoadLoop(st, corners) {
  if (!Array.isArray(corners) || corners.length < 3) return false;
  for (let i = 0; i < corners.length; i++) {
    const a = corners[i];
    const b = corners[(i + 1) % corners.length];
    if (a.x !== b.x && a.y !== b.y) return false;
    const dx = Math.sign(b.x - a.x);
    const dy = Math.sign(b.y - a.y);
    let x = a.x;
    let y = a.y;
    for (let guard = 0; guard < 32; guard++) {
      if (!isExactRoadTile(st, x, y)) return false;
      if (x === b.x && y === b.y) break;
      x += dx;
      y += dy;
    }
  }
  return true;
}

/**
 * Build strictly one-way clockwise armored patrol ring around the central Bakhmut avenues
 * (x=6..14, y=7..12) with equal speed and 120° phase spacing — completely eliminates head-on collisions!
 */
function buildArmoredPatrolLoops(st) {
  const outerRing = [
    { x: 6, y: 7 },
    { x: 14, y: 7 },
    { x: 14, y: 12 },
    { x: 6, y: 12 }
  ];
  const innerRing = [
    { x: 6, y: 7 },
    { x: 14, y: 7 },
    { x: 14, y: 10 },
    { x: 6, y: 10 }
  ];
  const activeRing = validateClosedRoadLoop(st, outerRing) ? outerRing : innerRing;
  const candidates = [
    {
      typeId: 'tnk',
      faction: 'blue',
      speedTilesPerSec: 0.74,
      phase: 0.06,
      corners: activeRing
    },
    {
      typeId: 'apc',
      faction: 'blue',
      speedTilesPerSec: 0.74,
      phase: 0.39,
      corners: activeRing
    },
    {
      typeId: 'apc',
      faction: 'blue',
      speedTilesPerSec: 0.74,
      phase: 0.72,
      corners: activeRing
    }
  ];

  const valid = [];
  for (const cand of candidates) {
    if (!validateClosedRoadLoop(st, cand.corners)) continue;
    const segs = [];
    let totalLen = 0;
    for (let i = 0; i < cand.corners.length; i++) {
      const a = cand.corners[i];
      const b = cand.corners[(i + 1) % cand.corners.length];
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      segs.push({ ax: a.x, ay: a.y, bx: b.x, by: b.y, len, start: totalLen });
      totalLen += len;
    }
    valid.push({ ...cand, segs, totalLen });
  }
  return valid;
}

function shortestAngleDiff(a, b) {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
}

function sampleLoopPose(st, loop, timeSec) {
  const distAlong = ((timeSec * loop.speedTilesPerSec + loop.phase * loop.totalLen) % loop.totalLen + loop.totalLen) % loop.totalLen;
  let segIdx = 0;
  for (let i = 0; i < loop.segs.length; i++) {
    const s = loop.segs[i];
    if (distAlong >= s.start && distAlong <= s.start + s.len) {
      segIdx = i;
      break;
    }
  }
  const seg = loop.segs[segIdx];
  const nextSeg = loop.segs[(segIdx + 1) % loop.segs.length];
  const prevSeg = loop.segs[(segIdx - 1 + loop.segs.length) % loop.segs.length];
  const localDist = clamp(distAlong - seg.start, 0, seg.len);
  const t = seg.len > 1e-4 ? localDist / seg.len : 0;

  const gx = seg.ax + (seg.bx - seg.ax) * t;
  const gy = seg.ay + (seg.by - seg.ay) * t;
  const gxi = Math.round(gx);
  const gyi = Math.round(gy);
  const elev = getElevation(st, gxi, gyi);
  const [wx, wy, wz] = tileToWorld3D(gx, gy, elev);

  const yawOf = (s) => Math.atan2(-(s.by - s.ay), s.bx - s.ax);
  let yaw = yawOf(seg);
  const cornerBlend = 0.55;
  if (localDist > seg.len - cornerBlend && seg.len > cornerBlend * 2) {
    const u = clamp((localDist - (seg.len - cornerBlend)) / cornerBlend, 0, 1) * 0.5;
    yaw = yaw + shortestAngleDiff(yaw, yawOf(nextSeg)) * u;
  } else if (localDist < cornerBlend && seg.len > cornerBlend * 2) {
    const u = (1 - clamp(localDist / cornerBlend, 0, 1)) * 0.5;
    yaw = yaw + shortestAngleDiff(yaw, yawOf(prevSeg)) * u;
  }

  return {
    typeId: loop.typeId,
    faction: loop.faction,
    x: wx,
    y: wy,
    z: wz,
    yaw,
    turretYaw: Math.sin(timeSec * 0.35 + loop.phase * 6.0) * 0.22,
    gx: gxi,
    gy: gyi
  };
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
    this._horizonTimerMs = 4500;
    this._salvoTimerMs = 3600;
    this._salvoCount = 0;
    this._pendingImpacts = [];
    this._smokeTimerMs = 0;
    this._frontBlastCount = 0;
    this._horizonFlashCount = 0;
    this._horizonFlashState = null;
    this._distantSmokeAnchors = [];
    this._horizonAnchors = [];
    this._patrolLoops = [];
    this._reconOrbits = [];
    this._bgSalvoPairs = [];
    this._uiState = {
      graphicsMode: '3d',
      cameraMode: 'optic',
      isPanorama: true,
      panoramaCloudWisp: 0,
      panoramaConvoys: [],
      panoramaUnitOverrides: {},
      panoramaSearchBeams: [],
      panoramaHorizonFlash: null,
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
    // Pure dry urban frontline city panorama ("bakhmut" — ZERO river/water, ZERO white supply vans!)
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
    for (let y = 0; y < st.height; y++) {
      for (let x = 0; x < st.width; x++) {
        const tl = st.grid?.[y]?.[x];
        if (!tl) continue;
        if (tl.type === 'water' || tl.type === 'bridge' || tl.type === 'pontoon') {
          tl.type = 'road';
        }
        // RC4.6: Clear tall structures along the outer 2-tile border so NO cut-off edge buildings show at low pitch
        const isOuterRim = x <= 1 || x >= st.width - 2 || y <= 1 || y >= st.height - 2;
        if (isOuterRim && (tl.type === 'building' || tl.type === 'urban_block')) {
          tl.type = 'grass';
        }
      }
    }
    // Existing combat models only (tanks, APCs, recon drones, distant artillery — ZERO supply_truck!)
    const panoramaSelection = [
      { id: 'rec', n: 2 },
      { id: 'tnk', n: 2 },
      { id: 'apc', n: 2 },
      { id: 'mrl', n: 1 }
    ];
    UnitManager.spawnScenarioForces(st, panoramaSelection, {});
    st.units = (st.units || []).filter(
      (u) =>
        u &&
        u.typeId !== 'supply_truck' &&
        u.typeId !== 'usv' &&
        u.typeId !== 'fpv' &&
        u.typeId !== 'fpv_fiber' &&
        u.typeId !== 'inf' &&
        u.typeId !== 'ass'
    );
    UnitManager.startTeamTurn(st, 'player');
    st.ewZones = [];

    const W = st.width || 18;
    const H = st.height || 14;
    this._patrolLoops = buildArmoredPatrolLoops(st);

    // Keep patrol roads 100% clear of static parked units
    const patrolTiles = new Set();
    for (const loop of this._patrolLoops) {
      for (const s of loop.segs) {
        const dx = Math.sign(s.bx - s.ax);
        const dy = Math.sign(s.by - s.ay);
        let x = s.ax;
        let y = s.ay;
        for (let g = 0; g < 32; g++) {
          patrolTiles.add(`${x},${y}`);
          if (x === s.bx && y === s.by) break;
          x += dx;
          y += dy;
        }
      }
    }
    st.units = (st.units || []).filter((u) => u && (u.typeId === 'rec' || !patrolTiles.has(`${u.x},${u.y}`)));

    // Keep 2 clean orbiting fixed-wing recon radio drones with antennas over the rooftops
    const recUnits = (st.units || []).filter((u) => u && u.alive && u.typeId === 'rec');
    const keepRecIds = new Set(recUnits.slice(0, 2).map((u) => u.uid));
    st.units = (st.units || []).filter((u) => u && (u.typeId !== 'rec' || keepRecIds.has(u.uid)));

    const orbitCenters = [
      { cx: Math.max(4, Math.floor(W * 0.44)), cy: Math.max(4, Math.floor(H * 0.46)), r: 3.1, speed: 0.20, alt: 3.8, phase: 0.3 },
      { cx: Math.min(W - 5, Math.floor(W * 0.62)), cy: Math.max(4, Math.floor(H * 0.52)), r: 3.4, speed: -0.16, alt: 4.5, phase: 2.7 }
    ];
    this._reconOrbits = recUnits.slice(0, 2).map((u, idx) => ({
      uid: u.uid,
      ...orbitCenters[idx % orbitCenters.length]
    }));

    // Distant ruins targets for rare silent background tank cannon & MLRS salvos
    const distantRuins = [];
    for (let y = 2; y <= 5; y++) {
      for (let x = 2; x <= W - 3; x++) {
        const tt = st.grid?.[y]?.[x]?.type;
        if (tt === 'ruins' || tt === 'trench' || tt === 'crater') {
          distantRuins.push({ x, y });
        }
      }
    }
    const targetA = distantRuins[0] || { x: 4, y: 3 };
    const targetB = distantRuins[Math.floor(distantRuins.length * 0.6)] || { x: 13, y: 3 };
    this._bgSalvoPairs = [
      { kind: 'tnk', from: { x: 6, y: 10 }, to: targetA, flightMs: 360, scale: 0.95 },
      { kind: 'mrl', from: { x: 13, y: 12 }, to: targetB, flightMs: 840, scale: 1.15 }
    ];

    // Distant far-perimeter horizon anchors for slow smoke columns & subtle artillery glows
    this._distantSmokeAnchors = [
      { x: targetA.x, y: targetA.y, hOff: 1.2 },
      { x: targetB.x, y: targetB.y, hOff: 1.4 },
      { x: W - 2.4, y: 2.2, hOff: 1.6 }
    ];
    this._horizonAnchors = [
      { x: 1.4, y: 1.4, hOff: 3.0 },
      { x: W - 1.8, y: 1.4, hOff: 3.2 },
      { x: W - 1.8, y: H - 2.0, hOff: 2.8 },
      { x: 1.4, y: H - 1.8, hOff: 2.9 }
    ];

    // Clear Fog of War for the sweeping fullscreen vista
    if (st.fog?.player) {
      for (let y = 0; y < st.height; y++) {
        for (let x = 0; x < st.width; x++) {
          st.fog.player[y][x] = 0;
        }
      }
    }
    for (const u of st.units || []) {
      if (u && u.alive) {
        u.spotted = true;
        u.entrenched = false;
      }
    }

    this.state = st;
    this._applySplineAt(0, true);
  }

  _samplePatrolsAndDrones(timeSec) {
    if (!this.state) return [];
    const out = [];
    const overrides = {};
    for (let k = 0; k < this._patrolLoops.length; k++) {
      out.push(sampleLoopPose(this.state, this._patrolLoops[k], timeSec));
    }
    // Smooth circular fixed-wing UAV orbits over rooftops
    for (let i = 0; i < this._reconOrbits.length; i++) {
      const o = this._reconOrbits[i];
      const ang = timeSec * o.speed + o.phase;
      const gx = clamp(o.cx + Math.cos(ang) * o.r, 2.4, (this.state.width || 18) - 3.4);
      const gy = clamp(o.cy + Math.sin(ang) * o.r, 2.4, (this.state.height || 14) - 3.4);
      const [wx, wy, wz] = tileToWorld3D(gx, gy, getElevation(this.state, Math.round(gx), Math.round(gy)));
      const yaw = -ang + (o.speed >= 0 ? -Math.PI * 0.5 : Math.PI * 0.5);
      overrides[o.uid] = { wx, wy: wy + o.alt - 1.18, wz, yaw };
    }
    this._uiState.panoramaUnitOverrides = overrides;
    this._uiState.panoramaSearchBeams = [];
    return out;
  }

  _applySplineAt(elapsedSec, snap = false) {
    if (!this.renderer3d?.camera) return;
    const cam = this.renderer3d.camera;
    const n = SPLINE_WAYPOINTS.length;
    const segDur = 42.0; // Very slow, calm cinematic drift (42s per leg — zero dizziness!)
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
    const pitch = clamp(catmullRom(p0.pitch, p1.pitch, p2.pitch, p3.pitch, localT), 0.48, 0.58);
    const dist = clamp(catmullRom(p0.dist, p1.dist, p2.dist, p3.dist, localT), 17.2, 19.4);

    this._uiState.panoramaCloudWisp = 0;

    cam.centerOnTile(gx, gy, elev, false);
    cam.goalYaw = yaw;
    cam.goalPitch = pitch;
    cam.goalDistance = dist;
    if (snap) cam.snapToGoal();
  }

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
    this._bgPaused = false;
    this._lastMs = performance.now();
    this._horizonTimerMs = 6500;
    this._salvoTimerMs = 4500;
    this._salvoCount = 0;
    this._pendingImpacts = [];
    this._smokeTimerMs = 0;
    this._frontBlastCount = 0;
    this._horizonFlashCount = 0;
    this._horizonFlashState = null;

    const tick = (nowMs) => {
      if (!this.running || this._bgPaused) {
        this.rafId = null;
        return;
      }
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
      this._uiState.panoramaConvoys = this._samplePatrolsAndDrones(this._elapsedSec);

      // Slow distant smoke plumes over far ruins
      this._smokeTimerMs += dtMs;
      if (this._smokeTimerMs >= 580 && this.renderer3d?.vfx && this._distantSmokeAnchors.length) {
        this._smokeTimerMs = 0;
        const anc = this._distantSmokeAnchors[Math.floor(this._elapsedSec * 1.5) % this._distantSmokeAnchors.length];
        const [sx, sy, sz] = tileToWorld3D(anc.x, anc.y, getElevation(this.state, Math.round(anc.x), Math.round(anc.y)));
        if (typeof this.renderer3d.vfx.spawnBlackDieselPlume === 'function') {
          this.renderer3d.vfx.spawnBlackDieselPlume(sx, sy + anc.hOff, sz, 0.14, 0.08);
        } else if (typeof this.renderer3d.vfx.spawnDieselExhaust === 'function') {
          this.renderer3d.vfx.spawnDieselExhaust(sx, sy + anc.hOff, sz, 0.14, 0.08);
        }
      }

      // Rare silent background combat dynamics every ~9.5s: distant tank shot or MLRS salvo into far ruins!
      this._salvoTimerMs += dtMs;
      if (this._salvoTimerMs >= 9500 && this._bgSalvoPairs.length && this.renderer3d?.recordUnitFire) {
        this._salvoTimerMs = 0;
        const pair = this._bgSalvoPairs[this._salvoCount % this._bgSalvoPairs.length];
        this._salvoCount++;
        const isMrl = pair.kind === 'mrl';
        this.renderer3d.recordUnitFire(null, pair.from.x, pair.from.y, pair.to.x, pair.to.y, {
          spriteType: isMrl ? 'mrl' : 'tnk',
          warhead: isMrl ? 'he_area' : 'kinetic',
          isTankCannon: !isMrl,
          flightDurationMs: pair.flightMs
        });
        this._pendingImpacts.push({
          remMs: pair.flightMs,
          gx: pair.to.x,
          gy: pair.to.y,
          scale: pair.scale
        });
        if (isMrl) {
          this._pendingImpacts.push({
            remMs: pair.flightMs + 220,
            gx: clamp(pair.to.x + 1, 1, (this.state.width || 18) - 2),
            gy: pair.to.y,
            scale: 0.85
          });
        }
      }
      if (this._pendingImpacts.length > 0) {
        const keep = [];
        for (let i = 0; i < this._pendingImpacts.length; i++) {
          const imp = this._pendingImpacts[i];
          imp.remMs -= dtMs;
          if (imp.remMs <= 0) {
            this.renderer3d?.spawnExplosion3D?.(imp.gx, imp.gy, imp.scale, false);
          } else {
            keep.push(imp);
          }
        }
        this._pendingImpacts = keep;
      }

      // Rare subtle horizon artillery glow on far perimeter
      this._horizonTimerMs += dtMs;
      if (this._horizonTimerMs >= 13500 && this._horizonAnchors.length) {
        this._horizonTimerMs = 0;
        const hAnc = this._horizonAnchors[this._horizonFlashCount % this._horizonAnchors.length];
        const [hx, hy, hz] = tileToWorld3D(hAnc.x, hAnc.y, getElevation(this.state, Math.round(hAnc.x), Math.round(hAnc.y)));
        this._horizonFlashState = { x: hx, y: hy + hAnc.hOff, z: hz, ageMs: 0, durMs: 1450, size: 7.2 };
        this._horizonFlashCount++;
      }
      if (this._horizonFlashState) {
        this._horizonFlashState.ageMs += dtMs;
        const u = this._horizonFlashState.ageMs / this._horizonFlashState.durMs;
        if (u >= 1) {
          this._horizonFlashState = null;
          this._uiState.panoramaHorizonFlash = null;
        } else {
          const env = u < 0.18 ? (u / 0.18) : Math.pow(1 - (u - 0.18) / 0.82, 1.8);
          this._uiState.panoramaHorizonFlash = {
            x: this._horizonFlashState.x,
            y: this._horizonFlashState.y,
            z: this._horizonFlashState.z,
            size: this._horizonFlashState.size,
            alpha: 0.20 * env
          };
        }
      } else {
        this._uiState.panoramaHorizonFlash = null;
      }

      if (typeof window !== 'undefined') {
        const prev = window.__gzDebugShowcase && typeof window.__gzDebugShowcase === 'object'
          ? window.__gzDebugShowcase
          : {};
        window.__gzDebugShowcase = {
          ...prev,
          menuFrontBlastCount: this._frontBlastCount,
          menuDistantHorizonFlashCount: this._horizonFlashCount,
          menuPanoramaActive: true
        };
      }

      try {
        this.renderer3d.render(this.state, this._uiState, dtMs, timeSec);
      } catch (e) {
        console.warn('[TitleDiorama3D] Recovered frame:', e);
      }
      this.rafId = requestAnimationFrame(tick);
    };
    this._tickFn = tick;
    this.rafId = requestAnimationFrame(tick);
    return true;
  }

  pauseForBackground() {
    if (!this.running || this._bgPaused) return;
    this._bgPaused = true;
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
  }

  resumeFromBackground() {
    if (!this.running || !this._bgPaused) return;
    this._bgPaused = false;
    this._lastMs = performance.now();
    if (!this.rafId && typeof this._tickFn === 'function') {
      this.rafId = requestAnimationFrame(this._tickFn);
    }
  }

  stop() {
    this.running = false;
    this._bgPaused = false;
    this._tickFn = null;
    this._pendingImpacts = [];
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this._horizonTimerMs = 0;
    this._horizonFlashState = null;
    this._uiState.panoramaHorizonFlash = null;
    if (typeof window !== 'undefined' && window.__gzDebugShowcase) {
      window.__gzDebugShowcase.menuPanoramaActive = false;
    }
    this.renderer3d?.releaseTransientGpu?.();
  }
}

export const titleDiorama3d = new TitleDiorama3D();

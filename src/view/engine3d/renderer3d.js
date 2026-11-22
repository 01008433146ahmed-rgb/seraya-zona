// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Full 3D Tactical Battlefield Renderer
// Mode: "ВИД: 3D ТВД" — Shadow Mapping, Batched 3D Terrain/Cities/Bridges,
// Live River Water, 26 Articulated 3D Unit Rigs, Turret Tracking & Recoil,
// 3D FLIR Thermal, Volumetric 3D EW Domes, 3D Projectiles/Debris & Raycast.
// Target: < 6-8 ms @ 1920x1080, 0 WebGL leaks, seamless live toggle with G.
// ═══════════════════════════════════════════════════════════════════════════

import { getAliveUnits, getSelectedUnit, getTile, getElevation, isInBounds } from '../../core/state.js';
import { UNIT_TYPES } from '../../core/config.js';
import { damageTracker, NODE_DAMAGED, NODE_DESTROYED } from '../damageModel.js';
import {
  TILE_WORLD_SIZE,
  ELEV_WORLD_STEP,
  clamp,
  mat4Identity,
  mat4Mul,
  mat4Ortho,
  mat4LookAt,
  mat4TRS,
  tileToWorld3D,
  frustumIntersectsSphere,
  TacticalCamera3D,
  raycastBattlefield
} from './math3d.js';
import { ShaderSuite3D } from './shaders3d.js';
import { TextureSuite3D } from './textures3d.js';
import { MeshBuilder3D, MeshGpuCache, VERTEX_STRIDE } from './meshBuilder.js';
import {
  buildBattlefieldTerrain3D,
  buildGarrison3DMesh,
  getBuildingGarrisonAnchor3D,
  buildTileOverlayQuad,
  buildEwDome3DMesh
} from './terrain3dMeshes.js';
import { getUnitRig3D } from './unitCatalog3d.js';

function getLightingPreset(timeOfDay = 'day', weather = 'clear') {
  if (timeOfDay === 'night') {
    return {
      skyClear: [0.03, 0.05, 0.09],
      lightDir: [-0.42, 0.85, -0.35],
      lightCol: [0.36, 0.44, 0.62],
      skyCol: [0.14, 0.20, 0.34],
      groundCol: [0.06, 0.08, 0.11],
      fogCol: [0.04, 0.06, 0.10],
      fogStart: 18,
      fogEnd: 56
    };
  }
  if (timeOfDay === 'dusk') {
    return {
      skyClear: [0.14, 0.12, 0.14],
      lightDir: [0.76, 0.46, 0.35],
      lightCol: [0.95, 0.66, 0.42],
      skyCol: [0.34, 0.32, 0.40],
      groundCol: [0.16, 0.13, 0.12],
      fogCol: [0.16, 0.14, 0.16],
      fogStart: 22,
      fogEnd: 64
    };
  }
  if (weather === 'fog_wind') {
    return {
      skyClear: [0.17, 0.19, 0.21],
      lightDir: [0.62, 0.52, 0.44],
      lightCol: [0.80, 0.80, 0.78],
      skyCol: [0.38, 0.43, 0.48],
      groundCol: [0.14, 0.14, 0.13],
      fogCol: [0.20, 0.22, 0.24],
      fogStart: 15,
      fogEnd: 46
    };
  }
  if (weather === 'winter_frost') {
    return {
      skyClear: [0.19, 0.22, 0.26],
      lightDir: [0.66, 0.50, 0.46],
      lightCol: [0.98, 0.99, 1.02],
      skyCol: [0.42, 0.48, 0.56],
      groundCol: [0.19, 0.21, 0.24],
      fogCol: [0.21, 0.24, 0.28],
      fogStart: 22,
      fogEnd: 68
    };
  }
  if (weather === 'mud_thaw') {
    return {
      skyClear: [0.15, 0.17, 0.19],
      lightDir: [0.68, 0.48, 0.44],
      lightCol: [0.94, 0.90, 0.84],
      skyCol: [0.35, 0.40, 0.46],
      groundCol: [0.13, 0.12, 0.10],
      fogCol: [0.17, 0.19, 0.21],
      fogStart: 20,
      fogEnd: 62
    };
  }
  // Cold Overcast Eastern-Front Daylight (WARNO / Broken Arrow grim leaden sky + low cold sunlight!)
  return {
    skyClear: [0.16, 0.185, 0.215],
    lightDir: [0.72, 0.46, 0.42],
    lightCol: [1.04, 0.98, 0.90],
    skyCol: [0.36, 0.42, 0.49],
    groundCol: [0.14, 0.135, 0.12],
    fogCol: [0.18, 0.205, 0.23],
    fogStart: 22,
    fogEnd: 68
  };
}

export class Renderer3D {
  constructor(canvasEl) {
    this.canvas = canvasEl;
    this.gl = null;
    this.shaders = null;
    this.cache = null;
    this.available = false;
    this.lastError = '';
    this.camera = new TacticalCamera3D();
    this.viewW = 1;
    this.viewH = 1;

    this._terrainSig = '';
    this._overlaySig = '';
    this._destroyedBridges = new Set();
    this._unitAimYaw = new Map(); // uid -> smoothed turret world yaw
    this._unitFacingYaw = new Map(); // uid -> current hull/squad heading yaw
    this._unitMarches = new Map(); // uid -> active multi-tile march animation
    this._unitRecoil = new Map(); // uid -> { amt, age }
    this._trackRuts3D = []; // Persistent 3D mud track ruts behind vehicles
    this._supplyBursts = []; // Animated 3D resupply ammo crate drops
    this._fx3d = []; // 3D projectiles, explosions, diesel exhaust, mud spray, turret pop-offs
    this._fireAnchors = []; // Static burning buildings, ruins, smokestacks & craters
    this._waterSplash = null; // { x, z, elapsed, duration }
    this._analogGlitch = 0; // 0..1 brief static glitch for FPV impact/jam
    this._fpvCam = null; // Stage 3: Active In-World 3D FPV Strike Camera state
    this._fpvSteer = { x: 0, y: 0, tx: 0, ty: 0 }; // Optional gentle mouse weak-spot steering
    this._lightVp = mat4Identity();
    this._weatherBuf = null;
    this._weatherSeed = 1;

    this._initWebGL();
  }

  _initWebGL() {
    if (!this.canvas || typeof document === 'undefined') return;
    try {
      if (!this.canvas.width || !this.canvas.height) {
        this.canvas.width = 1280;
        this.canvas.height = 720;
      }
      const attrs = { antialias: true, alpha: false, depth: true, powerPreference: 'high-performance' };
      const gl =
        this.canvas.getContext('webgl2', attrs) ||
        this.canvas.getContext('webgl', attrs) ||
        this.canvas.getContext('experimental-webgl', attrs);
      if (!gl) {
        this.lastError = 'no_webgl_ctx';
        return;
      }
      this.gl = gl;
      this.shaders = new ShaderSuite3D(gl);
      this.textures = new TextureSuite3D(gl);
      this.cache = new MeshGpuCache(gl);
      this.available = true;
      this._initPrimitiveMeshes();
    } catch (err) {
      this.available = false;
      this.lastError = String(err?.message || err);
    }
  }

  _initPrimitiveMeshes() {
    if (!this.cache) return;
    const cube = new MeshBuilder3D();
    cube.addBox(0, 0, 0, 1, 1, 1, [1, 1, 1], { spec: 0.3, heat: 0.8 });
    this.cache.upload('prim:cube', cube.build());

    // Organic billowing volumetric 3D smoke puff sphere cluster (eliminates blocky cube smoke!)
    const smokePuff = new MeshBuilder3D();
    smokePuff.addHemisphere(0, 0, 0, 0.52, 5, 9, [1, 1, 1], 0.06, 0.45, true);
    smokePuff.addHemisphere(0.24, 0.14, 0.16, 0.36, 4, 7, [0.92, 0.92, 0.92], 0.05, 0.35, true);
    smokePuff.addHemisphere(-0.22, -0.08, -0.18, 0.34, 4, 7, [0.85, 0.85, 0.85], 0.05, 0.30, true);
    this.cache.upload('prim:smoke_puff', smokePuff.build());

    // Sculpted airborne tank turret debris for dramatic "танковый башнемёт" ammo cook-off!
    const tDebris = new MeshBuilder3D();
    tDebris.addBeveledBox(0, 0, 0, 0.72, 0.28, 0.64, [0.32, 0.33, 0.28], 0.05, { spec: 0.35, heat: 0.94 });
    tDebris.addCylinder(0.68, 0.02, 0, 0.038, 0.052, 0.96, 'x', 8, [0.22, 0.23, 0.24], { spec: 0.55, heat: 0.95 });
    this.cache.upload('prim:turret_debris', tDebris.build());

    // Pointed 3D mortar shell / MLRS rocket mesh
    const shell = new MeshBuilder3D();
    shell.addCylinder(0, 0, 0, 0.055, 0.068, 0.52, 'x', 7, [0.88, 0.72, 0.28], { spec: 0.6, heat: 0.95 });
    shell.addCylinder(0.32, 0, 0, 0.012, 0.055, 0.16, 'x', 7, [1.0, 0.88, 0.45], { spec: 0.7, heat: 1.0 });
    this.cache.upload('prim:shell', shell.build());

    // Miniature 3D quadcopter mesh for diving battlefield FPV animations
    const fpv = new MeshBuilder3D();
    fpv.addBox(0, 0, 0, 0.48, 0.03, 0.05, [0.14, 0.16, 0.18], { rotY: 0.785 });
    fpv.addBox(0, 0, 0, 0.48, 0.03, 0.05, [0.14, 0.16, 0.18], { rotY: -0.785 });
    fpv.addBox(0, 0.03, 0, 0.22, 0.08, 0.14, [0.95, 0.95, 0.98], { heat: 0.92 });
    this.cache.upload('prim:fpv_mini', fpv.build());

    // Miniature 3D Cargo Supply Quadcopter carrying a wooden ammo crate underneath ("Живой тыл")!
    const cargo = new MeshBuilder3D();
    cargo.addBox(0, 0.14, 0, 0.56, 0.03, 0.05, [0.18, 0.24, 0.20], { rotY: 0.785 });
    cargo.addBox(0, 0.14, 0, 0.56, 0.03, 0.05, [0.18, 0.24, 0.20], { rotY: -0.785 });
    cargo.addBox(0, 0.18, 0, 0.22, 0.07, 0.16, [0.22, 0.76, 0.42], { heat: 0.75 });
    // Slung wooden 3D ammo crate underneath!
    cargo.addBeveledBox(0, -0.02, 0, 0.26, 0.15, 0.18, [0.44, 0.32, 0.18], 0.015, { spec: 0.18 });
    cargo.addBox(0, -0.02, 0, 0.28, 0.03, 0.19, [0.85, 0.68, 0.20]);
    this.cache.upload('prim:cargo_drone', cargo.build());

    // Sculpted 3D Ammo Crate drop + Persistent Twin Parallel Mud Track Ruts
    const crate = new MeshBuilder3D();
    crate.addBeveledBox(0, 0.10, 0, 0.34, 0.20, 0.24, [0.28, 0.38, 0.22], 0.02);
    crate.addBox(0, 0.11, 0, 0.36, 0.04, 0.25, [0.88, 0.70, 0.18]);
    this.cache.upload('prim:ammo_crate', crate.build());

    const rut = new MeshBuilder3D();
    rut.addBox(0, 0.018, -0.34, 1.82, 0.022, 0.22, [0.15, 0.12, 0.09], { spec: 0.38 });
    rut.addBox(0, 0.018,  0.34, 1.82, 0.022, 0.22, [0.15, 0.12, 0.09], { spec: 0.38 });
    this.cache.upload('prim:track_rut', rut.build());

    // Stage 3: Flying 3D Kontakt-5 ERA armor brick & expanding ground dust shockwave ring
    const eraBrick = new MeshBuilder3D();
    eraBrick.addBeveledBox(0, 0, 0, 0.26, 0.08, 0.18, [0.28, 0.34, 0.24], 0.015, { spec: 0.44, heat: 0.85 });
    this.cache.upload('prim:era_brick', eraBrick.build());

    const shockRing = new MeshBuilder3D();
    const segs = 20;
    const rIn = 0.72, rOut = 1.0;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const p0 = [Math.cos(a0) * rIn, 0.06, Math.sin(a0) * rIn];
      const p1 = [Math.cos(a0) * rOut, 0.18, Math.sin(a0) * rOut];
      const p2 = [Math.cos(a1) * rOut, 0.18, Math.sin(a1) * rOut];
      const p3 = [Math.cos(a1) * rIn, 0.06, Math.sin(a1) * rIn];
      shockRing.addQuad(p0, p1, p2, p3, [0.78, 0.72, 0.62], 0.08, 0.55);
    }
    this.cache.upload('prim:shock_ring', shockRing.build());

    const garBlueBldg = buildGarrison3DMesh(true, false);
    const garRedBldg = buildGarrison3DMesh(false, false);
    const garBlueRuin = buildGarrison3DMesh(true, true);
    const garRedRuin = buildGarrison3DMesh(false, true);
    this.cache.upload('gar:blue:bldg', garBlueBldg);
    this.cache.upload('gar:red:bldg', garRedBldg);
    this.cache.upload('gar:blue:ruin', garBlueRuin);
    this.cache.upload('gar:red:ruin', garRedRuin);
  }

  getBufferCount() {
    return this.cache ? this.cache.bufferCount : 0;
  }

  resize(cssW, cssH) {
    if (!this.canvas || !this.available) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    const w = Math.max(1, Math.floor(cssW));
    const h = Math.max(1, Math.floor(cssH));
    this.viewW = w;
    this.viewH = h;
    const bw = Math.max(1, Math.floor(w * dpr));
    const bh = Math.max(1, Math.floor(h * dpr));
    if (this.canvas.width !== bw || this.canvas.height !== bh) {
      this.canvas.width = bw;
      this.canvas.height = bh;
    }
  }

  resetMatch() {
    this._terrainSig = '';
    this._overlaySig = '';
    this._destroyedBridges.clear();
    this._unitAimYaw.clear();
    this._unitFacingYaw.clear();
    this._unitMarches.clear();
    this._unitRecoil.clear();
    this._trackRuts3D = [];
    this._supplyBursts = [];
    this._fx3d = [];
    this._fpvCam = null;
    this._analogGlitch = 0;
    if (this.cache) {
      this.cache.deletePrefix('terrain:');
      this.cache.deletePrefix('ov:');
    }
  }

  dispose() {
    if (this.cache) this.cache.disposeAll();
    if (this.textures) this.textures.dispose();
    if (this.shaders) this.shaders.dispose();
    this.available = false;
  }

  // ── External Gameplay Sync Hooks (Turret Tracking, Recoil, 3D VFX) ──────

  recordUnitFire(attackerUid, fromX, fromY, toX, toY, meta = {}) {
    if (attackerUid != null && fromX != null && toX != null) {
      const yaw = Math.atan2(-(toY - fromY), toX - fromX);
      this._unitAimYaw.set(attackerUid, yaw);
      this._unitRecoil.set(attackerUid, { amt: 0.24, age: 0 });
    }
    if (fromX != null && toX != null) {
      const isMrl = meta.spriteType === 'mrl';
      const kind = meta.warhead === 'he_area' || meta.spriteType === 'mor' || isMrl
        ? 'arc_shell'
        : meta.spriteType === 'fpv' || meta.spriteType === 'fpv_fiber' || meta.spriteType === 'bmb'
          ? 'fpv_dive'
          : 'tracer';
      if (kind !== 'fpv_dive') {
        this._fx3d.push({
          kind: 'muzzle_flash',
          fromX,
          fromY,
          toX,
          toY,
          elapsed: 0,
          duration: 185
        });
      }
      const salvoCount = isMrl ? 3 : 1;
      for (let s = 0; s < salvoCount; s++) {
        this._fx3d.push({
          kind,
          fromX,
          fromY,
          toX,
          toY,
          isFiber: meta.spriteType === 'fpv_fiber',
          salvoIdx: s,
          elapsed: -s * 120,
          duration: kind === 'arc_shell' ? 820 : kind === 'fpv_dive' ? 760 : 340
        });
      }
    }
  }

  spawnExplosion3D(gx, gy, scale = 1.0, turretCookoff = false) {
    this._fx3d.push({
      kind: 'explosion',
      gx,
      gy,
      scale,
      turretCookoff,
      elapsed: 0,
      duration: turretCookoff ? 1650 : 940
    });
    const [wx, , wz] = tileToWorld3D(gx, gy, 0);
    this._waterSplash = { x: wx, z: wz, elapsed: 0, duration: 1450 };
  }

  spawnStructureCollapse3D(gx, gy, isBridge = false) {
    if (isBridge) this._destroyedBridges.add(`${gx},${gy}`);
    this._terrainSig = ''; // Force terrain mesh rebuild on next frame!
    this._fx3d.push({
      kind: 'collapse',
      gx,
      gy,
      isBridge,
      elapsed: 0,
      duration: 1300
    });
  }

  /**
   * Stage 2: Start physical 3D unit march along tile path with hull rotation,
   * suspension pitch/roll bounce, diesel exhaust, mud spray & persistent 3D track ruts!
   */
  startUnitMarch3D(unit, path, chassis = 'foot') {
    if (!unit || !Array.isArray(path) || path.length < 2) return;
    const pts = path
      .map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }))
      .filter((p, idx, arr) => idx === 0 || p.x !== arr[idx - 1].x || p.y !== arr[idx - 1].y);
    if (pts.length < 2) return;

    const isAir = chassis === 'air_low' || chassis === 'air_high';
    const isVeh = chassis === 'tracked' || chassis === 'wheeled';
    const speed = isAir ? 6.4 : isVeh ? 3.85 : 4.35; // tiles per second
    this._unitMarches.set(unit.uid, {
      path: pts,
      segIdx: 0,
      segT: 0,
      elapsed: 0,
      speed,
      isVeh,
      chassis,
      exhaustAccum: 0
    });

    // Stamp persistent 3D muddy track/tire ruts along every segment traversed by armored/wheeled vehicles
    if (isVeh) {
      for (let i = 0; i < pts.length - 1; i++) {
        const a = pts[i];
        const b = pts[i + 1];
        const [x0, , z0] = tileToWorld3D(a.x, a.y, 0);
        const [x1, , z1] = tileToWorld3D(b.x, b.y, 0);
        const yaw = Math.atan2(-(z1 - z0), x1 - x0);
        this._trackRuts3D.push({
          gx: b.x,
          gy: b.y,
          ax: a.x,
          ay: a.y,
          yaw,
          wide: chassis === 'tracked' ? 1.05 : 0.84
        });
      }
      if (this._trackRuts3D.length > 110) {
        this._trackRuts3D.splice(0, this._trackRuts3D.length - 110);
      }
    }
  }

  /**
   * Stage 2: Visual 3D ammo crate drop burst when supply_truck resupplies an allied squad!
   */
  spawnSupplyDrop3D(gx, gy) {
    this._supplyBursts.push({ gx, gy, elapsed: 0, duration: 1550 });
  }

  // ── Stage 3: Real-Time In-World 3D FPV Strike Camera & Slow-Mo Payoff ───

  startInWorldFpvStrike(spec) {
    if (!spec || !this.available) return false;
    const isFiber = spec.mode === 'fpv_fiber' || spec.attackerType === 'fpv_fiber';
    const isFlirDrop = spec.mode === 'bomber_flir' || spec.attackerType === 'bmb';
    const fromX = spec.fromX ?? Math.max(0, (spec.toX ?? 6) - 4);
    const fromY = spec.fromY ?? Math.max(0, (spec.toY ?? 6) - 2);
    const toX = spec.toX ?? 6;
    const toY = spec.toY ?? 6;
    const jammed = Boolean(spec.jammed);
    const impactMs = jammed ? 1920 : 2580;
    const payoffEndMs = jammed ? 2750 : 3820;
    const totalMs = jammed ? 3100 : 4220;

    this._fpvSteer = { x: 0, y: 0, tx: 0, ty: 0 };
    this._fpvCam = {
      spec,
      fromX,
      fromY,
      fromElev: spec.fromElev ?? 0,
      toX,
      toY,
      toElev: spec.toElev ?? 0,
      isFiber,
      isFlirDrop,
      jammed,
      inEwZone: Boolean(spec.inEwZone || jammed),
      killed: Boolean(spec.killed),
      isVehicleTarget: Boolean(spec.isVehicleTarget),
      targetUid: spec.targetUid ?? null,
      targetType: spec.targetType || 'tnk',
      targetFaction: spec.targetFaction || 'red',
      sectorsBefore: Array.isArray(spec.sectorsBefore) ? [...spec.sectorsBefore] : [0, 0, 0, 0],
      lang: spec.lang || 'ru',
      elapsed: 0,
      impactMs,
      payoffEndMs,
      totalMs,
      impactFired: false,
      flakCd: 0,
      startEye: [...this.camera.eyePos],
      startTarget: [this.camera.targetX, this.camera.targetY, this.camera.targetZ],
      telemetry: {
        active: true,
        phase: 'launch',
        isFiber,
        isFlir: isFlirDrop,
        jammed,
        inEwZone: Boolean(spec.inEwZone || jammed),
        altM: 28,
        speedKmh: 92,
        distM: 240,
        countdownSec: '2.5',
        slowMo: false,
        weakSpotKey: 'fpv3d.weak_roof',
        reticleX: 0.5,
        reticleY: 0.5,
        flashAlpha: 0,
        lang: spec.lang || 'ru'
      }
    };
    return true;
  }

  setFpvSteer(nx, ny) {
    if (!this._fpvCam) return;
    this._fpvSteer.tx = clamp(nx, -1, 1);
    this._fpvSteer.ty = clamp(ny, -1, 1);
  }

  stopInWorldFpvStrike() {
    this._fpvCam = null;
    this._analogGlitch = 0;
  }

  isFpvCamActive() {
    return Boolean(this._fpvCam);
  }

  getFpvCamState() {
    return this._fpvCam ? this._fpvCam.telemetry : null;
  }

  _updateInWorldFpvCam(state, dtMs, timeSec) {
    const cam = this._fpvCam;
    if (!cam) {
      this._analogGlitch = Math.max(0, (this._analogGlitch || 0) - dtMs * 0.004);
      return { active: false, timeScale: 1.0, forceFlir: false, drawGhostTarget: false };
    }

    cam.elapsed += dtMs;
    if (cam.elapsed >= cam.totalMs) {
      this._fpvCam = null;
      this._analogGlitch = 0;
      return { active: false, timeScale: 1.0, forceFlir: false, drawGhostTarget: false };
    }

    // Smooth optional mouse weak-spot steering (zero hands = 100% Smart Autopilot dead-center hit!)
    const steerLerp = clamp(dtMs * 0.008, 0.05, 0.35);
    this._fpvSteer.x += (this._fpvSteer.tx - this._fpvSteer.x) * steerLerp;
    this._fpvSteer.y += (this._fpvSteer.ty - this._fpvSteer.y) * steerLerp;

    const [sx0, sy0, sz0] = tileToWorld3D(cam.fromX, cam.fromY, getElevation(state, cam.fromX, cam.fromY));
    const [tx0, ty0, tz0] = tileToWorld3D(cam.toX, cam.toY, getElevation(state, cam.toX, cam.toY));
    let dx = tx0 - sx0;
    let dz = tz0 - sz0;
    let horizDist = Math.hypot(dx, dz);
    if (horizDist < 2.2) {
      dx = 6.2;
      dz = -4.2;
      horizDist = Math.hypot(dx, dz);
    }
    const dirX = dx / horizDist;
    const dirZ = dz / horizDist;
    const rightX = -dirZ;
    const rightZ = dirX;
    const startX = tx0 - dirX * Math.max(horizDist, 7.6);
    const startZ = tz0 - dirZ * Math.max(horizDist, 7.6);
    const startY = sy0 + 0.95;

    // Smart autopilot + gentle mouse weak-spot offset on enemy armor hull!
    const stX = this._fpvSteer.x;
    const stY = this._fpvSteer.y;
    let weakSpotKey = 'fpv3d.weak_roof';
    if (stY < -0.22) weakSpotKey = 'fpv3d.weak_roof';
    else if (stX > 0.24) weakSpotKey = 'fpv3d.weak_engine';
    else if (stX < -0.24) weakSpotKey = 'fpv3d.weak_era';
    else weakSpotKey = 'fpv3d.weak_turret';

    const aimOffX = rightX * stX * 0.42;
    const aimOffZ = rightZ * stX * 0.42;
    const aimOffY = clamp(0.68 - stY * 0.34, 0.28, 1.05);
    const impactPt = [tx0 + aimOffX, ty0 + aimOffY, tz0 + aimOffZ];

    const t = cam.elapsed;
    const launchEnd = 220;
    const slowStart = cam.jammed ? 1380 : 1850;
    let phase = 'cruise';
    let timeScale = 1.0;
    let fov = cam.isFlirDrop ? 50 : 76;
    let eye = [startX, startY, startZ];
    let look = [...impactPt];
    let up = [0, 1, 0];
    let flashAlpha = 0;

    // Flight progress curve (fast cinematic snap + dramatic Slow-Mo stretch in final 0.7s!)
    const flightSpan = cam.impactMs - launchEnd;
    let flightP = clamp((t - launchEnd) / Math.max(1, flightSpan), 0, 1);
    if (!cam.jammed && t > slowStart && t < cam.impactMs) {
      const preP = (slowStart - launchEnd) / flightSpan;
      const remP = (t - slowStart) / (cam.impactMs - slowStart);
      flightP = preP + (1 - preP) * (0.30 * remP + 0.70 * remP * remP);
    }

    // Compute dramatic low-altitude rooftop/highway FPV nose pose over real 3D terrain!
    const computeDronePose = (fp) => {
      if (cam.isFlirDrop) {
        const dropH = 8.8 * (1 - fp * 0.76) + 1.25;
        return {
          pos: [tx0 - dirX * (1 - fp) * 2.0 + Math.sin(timeSec * 2.1) * 0.14, ty0 + dropH, tz0 - dirZ * (1 - fp) * 2.0],
          target: [tx0 + aimOffX * 0.5, ty0 + 0.4, tz0 + aimOffZ * 0.5],
          bank: 0
        };
      }
      const sBank = Math.sin(fp * Math.PI * 1.35) * 0.72 * (1 - fp);
      const cruiseArch = Math.sin(fp * Math.PI) * 1.48;
      const jamVeer = cam.jammed && fp > 0.68 ? Math.pow((fp - 0.68) / 0.32, 2) * 3.4 : 0;
      const px = startX + (impactPt[0] - startX) * fp + rightX * (sBank + jamVeer);
      const pz = startZ + (impactPt[2] - startZ) * fp + rightZ * (sBank + jamVeer);
      const py = startY + (impactPt[1] - startY) * fp + cruiseArch + (1 - fp) * 0.65 - jamVeer * 0.45;
      const vib = (1 - fp * 0.5) * 0.026;
      const pos = [
        px + Math.sin(timeSec * 42) * vib,
        Math.max(ty0 + 0.46, py + Math.cos(timeSec * 37) * vib),
        pz
      ];
      const lookAhead = [
        impactPt[0] + rightX * (sBank * 0.14 + jamVeer * 1.4),
        impactPt[1] - jamVeer * 0.55,
        impactPt[2] + rightZ * (sBank * 0.14 + jamVeer * 1.4)
      ];
      const bank = Math.cos(fp * Math.PI * 1.35) * 0.22 * (1 - fp) + (cam.jammed && fp > 0.68 ? 0.65 : 0) - stX * 0.16;
      return { pos, target: lookAhead, bank };
    };

    if (t < launchEnd) {
      // Phase 1: Camera dives from tactical view onto drone nose lifting off operator dugout!
      phase = 'launch';
      const u = clamp(t / launchEnd, 0, 1);
      const sm = u * u * (3 - 2 * u);
      const d0 = computeDronePose(0.02);
      eye = [
        cam.startEye[0] + (d0.pos[0] - cam.startEye[0]) * sm,
        cam.startEye[1] + (d0.pos[1] - cam.startEye[1]) * sm,
        cam.startEye[2] + (d0.pos[2] - cam.startEye[2]) * sm
      ];
      look = [
        cam.startTarget[0] + (d0.target[0] - cam.startTarget[0]) * sm,
        cam.startTarget[1] + (d0.target[1] - cam.startTarget[1]) * sm,
        cam.startTarget[2] + (d0.target[2] - cam.startTarget[2]) * sm
      ];
      fov = 42 + (72 - 42) * sm;
      this._analogGlitch = 0;
    } else if (t < cam.impactMs) {
      // Phase 2 & 3: Real-time In-World 3D FPV Dive + Enemy Defensive MG Tracers + Final Slow-Mo!
      phase = t >= slowStart ? 'slowmo' : 'cruise';
      timeScale = phase === 'slowmo' ? 0.34 : 1.0;
      const pose = computeDronePose(flightP);
      eye = pose.pos;
      look = pose.target;
      up = [Math.sin(pose.bank) * rightX, Math.cos(pose.bank), Math.sin(pose.bank) * rightZ];
      fov = cam.isFlirDrop ? 48 : 74 - flightP * 14;

      // Live enemy reaction: rotate target turret toward incoming drone & fire upward MG tracers!
      if (flightP > 0.25 && flightP < 0.92 && !cam.jammed) {
        if (cam.targetUid != null) {
          const defendYaw = Math.atan2(-(eye[2] - tz0), eye[0] - tx0);
          this._unitAimYaw.set(cam.targetUid, defendYaw);
        }
        cam.flakCd -= dtMs;
        if (cam.flakCd <= 0) {
          cam.flakCd = phase === 'slowmo' ? 240 : 170;
          this._fx3d.push({
            kind: 'mg_flak',
            sx: tx0,
            sy: ty0 + 0.92,
            sz: tz0,
            tx: eye[0] + rightX * (Math.sin(timeSec * 19) * 1.1),
            ty: eye[1] + 0.35,
            tz: eye[2] + rightZ * (Math.cos(timeSec * 17) * 1.1),
            elapsed: 0,
            duration: 380
          });
        }
      }

      // Analog signal noise near EW dome (ZERO static for optical fiber!)
      if (cam.isFiber) {
        this._analogGlitch = 0.0;
      } else if (cam.jammed && flightP > 0.62) {
        this._analogGlitch = clamp(0.35 + (flightP - 0.62) * 1.85, 0.35, 0.96);
        if (!cam.ewSparkFired && flightP > 0.72) {
          cam.ewSparkFired = true;
          this._fx3d.push({ kind: 'ew_spark', wx: eye[0] + dirX * 1.2, wy: eye[1] - 0.2, wz: eye[2] + dirZ * 1.2, elapsed: 0, duration: 750 });
        }
      } else if (cam.inEwZone) {
        this._analogGlitch = clamp(0.14 + flightP * 0.26, 0.14, 0.42);
      } else {
        this._analogGlitch = clamp(flightP * flightP * 0.12, 0, 0.14);
      }
    } else if (t < cam.payoffEndMs) {
      // Phase 4: Impact Glitch -> External 6m-Side Slow-Motion Payoff Cutaway!
      if (!cam.impactFired) {
        cam.impactFired = true;
        if (cam.jammed) {
          this._fx3d.push({ kind: 'ew_spark', wx: tx0 + rightX * 2.1, wy: ty0 + 0.8, wz: tz0 + rightZ * 2.1, elapsed: 0, duration: 900 });
        } else {
          this.spawnExplosion3D(cam.toX, cam.toY, 1.45, cam.killed && cam.isVehicleTarget);
          this._fx3d.push({ kind: 'era_bricks', gx: cam.toX, gy: cam.toY, elapsed: 0, duration: 1550 });
          this._fx3d.push({ kind: 'shock_ring', gx: cam.toX, gy: cam.toY, elapsed: 0, duration: 1100 });
        }
      }
      const payElapsed = t - cam.impactMs;
      const payP = clamp(payElapsed / Math.max(1, cam.payoffEndMs - cam.impactMs), 0, 1);
      phase = payElapsed < 130 ? 'impact' : 'payoff';
      timeScale = 0.36; // Dramatic Slow-Motion explosion, flying ERA bricks & turret cook-off!

      // Brief 120ms analog static glitch on radio impact; crisp bright flash for optical fiber!
      if (payElapsed < 140) {
        this._analogGlitch = cam.isFiber ? 0.0 : 0.88;
        flashAlpha = (1 - payElapsed / 140) * (cam.isFiber ? 0.88 : 0.65);
      } else {
        this._analogGlitch = cam.jammed ? Math.max(0, 0.65 - payP * 0.8) : 0.0;
        flashAlpha = 0;
      }

      // External cinematic camera positioned ~5.8m sideways at turret height, slowly orbiting!
      const orbitAng = Math.atan2(dirZ, dirX) + Math.PI * 0.56 + payP * 0.42;
      const rad = 5.65 + payP * 0.9;
      const shake = payElapsed < 360 ? (1 - payElapsed / 360) * 0.22 : 0;
      eye = [
        tx0 + Math.cos(orbitAng) * rad + Math.sin(timeSec * 65) * shake,
        ty0 + 2.25 + payP * 0.55 + Math.cos(timeSec * 58) * shake,
        tz0 + Math.sin(orbitAng) * rad
      ];
      look = [tx0, ty0 + 0.72 + (cam.killed && cam.isVehicleTarget ? payP * 0.65 : 0), tz0];
      fov = 48;
    } else {
      // Phase 5: Smooth return glide back to tactical commander view!
      phase = 'return';
      const u = clamp((t - cam.payoffEndMs) / Math.max(1, cam.totalMs - cam.payoffEndMs), 0, 1);
      const sm = u * u * (3 - 2 * u);
      const orbitAng = Math.atan2(dirZ, dirX) + Math.PI * 0.56 + 0.42;
      const fromEye = [tx0 + Math.cos(orbitAng) * 6.55, ty0 + 2.80, tz0 + Math.sin(orbitAng) * 6.55];
      const fromLook = [tx0, ty0 + 0.72, tz0];
      // Compute tactical destination eye
      this.camera.update(dtMs * 0.001, this.viewW, this.viewH);
      const tacEye = [...this.camera.eyePos];
      const tacLook = [this.camera.targetX, this.camera.targetY, this.camera.targetZ];
      eye = [
        fromEye[0] + (tacEye[0] - fromEye[0]) * sm,
        fromEye[1] + (tacEye[1] - fromEye[1]) * sm,
        fromEye[2] + (tacEye[2] - fromEye[2]) * sm
      ];
      look = [
        fromLook[0] + (tacLook[0] - fromLook[0]) * sm,
        fromLook[1] + (tacLook[1] - fromLook[1]) * sm,
        fromLook[2] + (tacLook[2] - fromLook[2]) * sm
      ];
      fov = 48 + (42 - 48) * sm;
      this._analogGlitch = 0;
    }

    this.camera.applyCinematicPose(eye, look, up, fov, this.viewW, this.viewH);

    // Project 3D target & update live transparent OSD telemetry
    const tgtProj = this.camera.projectToScreen(impactPt[0], impactPt[1], impactPt[2], this.viewW, this.viewH);
    const remDist = Math.hypot(impactPt[0] - eye[0], impactPt[1] - eye[1], impactPt[2] - eye[2]);
    cam.telemetry = {
      active: true,
      phase,
      isFiber: cam.isFiber,
      isFlir: cam.isFlirDrop,
      jammed: cam.jammed,
      inEwZone: cam.inEwZone,
      killed: cam.killed,
      altM: Math.max(1, Math.round((eye[1] - ty0) * 4.5)),
      speedKmh: phase === 'slowmo' ? 42 : cam.isFlirDrop ? 26 : Math.round(104 + flightP * 54),
      distM: Math.max(1, Math.round(remDist * 11)),
      countdownSec: Math.max(0, (cam.impactMs - t) / 1000).toFixed(1),
      slowMo: phase === 'slowmo' || phase === 'payoff',
      weakSpotKey,
      reticleX: clamp(0.5 + stX * 0.16, 0.25, 0.75),
      reticleY: clamp(0.5 + stY * 0.14, 0.28, 0.72),
      targetScreen: tgtProj && tgtProj.visible ? tgtProj : null,
      flashAlpha,
      lang: cam.lang
    };

    const existingAlive = cam.targetUid != null
      ? (state.units || []).some((u) => u && u.uid === cam.targetUid && u.alive)
      : false;
    return {
      active: true,
      phase,
      timeScale,
      forceFlir: cam.isFlirDrop && t < cam.impactMs,
      drawGhostTarget: !cam.impactFired && !existingAlive && !cam.jammed,
      hideTacticalOverlay: phase !== 'return',
      droneEye: eye
    };
  }

  /**
   * Helper: Build a smooth 3D airborne glowing ribbon arc (and optional arrowhead) into an overlay MeshBuilder3D.
   */
  _appendRibbonArc3D(batch, x0, y0, z0, x1, y1, z1, archH, col, halfW = 0.08, alpha = 0.85, withArrow = false) {
    const segs = 18;
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz) || 1;
    const px = -dz / len;
    const pz = dx / len;

    const ptAt = (t) => [
      x0 + dx * t,
      y0 + (y1 - y0) * t + Math.sin(t * Math.PI) * archH,
      z0 + dz * t
    ];

    const endT = withArrow ? 0.86 : 1.0;
    for (let i = 0; i < segs; i++) {
      const t0 = (i / segs) * endT;
      const t1 = ((i + 1) / segs) * endT;
      const a = ptAt(t0);
      const b = ptAt(t1);
      const w0 = halfW * (0.75 + 0.35 * Math.sin(t0 * Math.PI));
      const w1 = halfW * (0.75 + 0.35 * Math.sin(t1 * Math.PI));
      const v0 = [a[0] - px * w0, a[1], a[2] - pz * w0];
      const v1 = [a[0] + px * w0, a[1], a[2] + pz * w0];
      const v2 = [b[0] + px * w1, b[1], b[2] + pz * w1];
      const v3 = [b[0] - px * w1, b[1], b[2] - pz * w1];
      const n = [0, 1, 0];
      batch.addTri(v0, v1, v2, col, 4.0, alpha, n);
      batch.addTri(v0, v2, v3, col, 4.0, alpha, n);
      // Slight vertical fin for clear visibility from low isometric angles
      const f0 = [a[0], a[1] - w0 * 0.55, a[2]];
      const f1 = [a[0], a[1] + w0 * 0.55, a[2]];
      const f2 = [b[0], b[1] + w1 * 0.55, b[2]];
      const f3 = [b[0], b[1] - w1 * 0.55, b[2]];
      batch.addTri(f0, f1, f2, col, 4.0, alpha * 0.85, [px, 0, pz]);
      batch.addTri(f0, f2, f3, col, 4.0, alpha * 0.85, [px, 0, pz]);
    }

    if (withArrow) {
      const base = ptAt(endT);
      const tip = ptAt(1.0);
      const aw = halfW * 3.1;
      const left = [base[0] - px * aw, base[1], base[2] - pz * aw];
      const right = [base[0] + px * aw, base[1], base[2] + pz * aw];
      batch.addTri(left, right, tip, col, 4.0, Math.min(1.0, alpha * 1.15), [0, 1, 0]);
      batch.addTri(right, left, tip, col, 4.0, Math.min(1.0, alpha * 1.15), [0, -1, 0]);
    }
  }

  // ── Raycasting & Screen Projection ──────────────────────────────────────

  screenToMapTile(state, sx, sy) {
    if (!this.available || !state || !state.grid) return null;
    const ray = this.camera.screenToRay(sx, sy, this.viewW, this.viewH);
    const fog = state.fog?.player;
    const hit = raycastBattlefield(
      ray,
      state,
      (s, x, y) => getElevation(s, x, y),
      (s) =>
        (s.units || []).filter(
          (u) =>
            u &&
            u.alive &&
            u.embarkedInId == null &&
            (u.team === 'player' || u.spotted || (fog?.[u.y]?.[u.x] === 0 && u.concealedFor?.player !== true))
        )
    );
    if (!hit || !isInBounds(state, hit.x, hit.y)) return null;
    return { x: hit.x, y: hit.y };
  }

  projectTileToScreen(state, gx, gy, yOffset = 0) {
    const elev = getElevation(state, gx, gy);
    const [wx, wy, wz] = tileToWorld3D(gx, gy, elev);
    return this.camera.projectToScreen(wx, wy + yOffset, wz, this.viewW, this.viewH);
  }

  // ── Terrain & Tactical Overlay Static Batch Sync ────────────────────────

  _computeTerrainSig(state) {
    if (!state || !state.grid) return '';
    let h = `${state.scenarioId || ''}:${state.width}x${state.height}:${state.weather}:${this._destroyedBridges.size}:`;
    // Fast checksum over tile types + damaged/scorched bits
    let acc = 2166136261;
    for (let y = 0; y < state.height; y++) {
      const row = state.grid[y];
      if (!row) continue;
      for (let x = 0; x < state.width; x++) {
        const tl = row[x];
        if (!tl) continue;
        const code = (tl.type?.charCodeAt(0) || 0) + (tl.type?.charCodeAt(1) || 0) * 7 + (tl.damaged ? 31 : 0) + (tl.scorched ? 67 : 0);
        acc = Math.imul(acc ^ code, 16777619);
      }
    }
    return h + (acc >>> 0).toString(36);
  }

  _ensureTerrainBuffers(state) {
    const sig = this._computeTerrainSig(state);
    if (sig === this._terrainSig && this.cache._map.has('terrain:solid')) return;
    this._terrainSig = sig;
    const { solid, water, foliage, fireAnchors } = buildBattlefieldTerrain3D(state, this._destroyedBridges);
    this._fireAnchors = fireAnchors || [];
    this.cache.upload('terrain:solid', solid);
    if (water.length > 0) this.cache.upload('terrain:water', water);
    else this.cache.deleteKey('terrain:water');
    if (foliage && foliage.length > 0) this.cache.upload('terrain:foliage', foliage);
    else this.cache.deleteKey('terrain:foliage');
  }

  _ensureOverlayBuffer(state, uiState) {
    const hl = state.highlights || {};
    const mv = hl.move || [];
    const at = hl.attack || [];
    const sel = getSelectedUnit(state);
    const hov = state.hoverTile;
    const fog = state.fog?.player;
    const actMode = state.activeActionMode || 'normal';
    const isHqMode = actMode === 'hq_satellite' || actMode === 'hq_artillery' || actMode === 'hq_missile';
    const guide = (uiState.guideEnabled !== false || Boolean(uiState.guideOnDemand)) && !isHqMode
      ? (uiState.guideArc3D || null)
      : null;
    const guideSig = guide ? `${guide.fromX},${guide.fromY}->${guide.toX},${guide.toY}:${guide.kind || 'move'}` : '';
    const unitPosSig = (state.units || []).filter((u) => u && u.alive && u.team === 'player').map((u) => `${u.uid}:${u.x},${u.y}`).join('|');
    const sig = `${state.turn}:${sel?.uid || -1}:${mv.length}:${at.length}:${hov ? `${hov.x},${hov.y}` : ''}:${uiState.showThreatMap ? 1 : 0}:${uiState.showSupplyLines ? 1 : 0}:${guideSig}:${unitPosSig}`;
    if (sig === this._overlaySig && this.cache._map.has('ov:batch')) return;
    this._overlaySig = sig;

    const batch = new MeshBuilder3D();
    const S = TILE_WORLD_SIZE;

    // 1. Reachable movement tiles (Emerald Green #22c55e)
    for (let i = 0; i < mv.length; i++) {
      const m = mv[i];
      const elev = getElevation(state, m.x, m.y);
      const [wx, wy, wz] = tileToWorld3D(m.x, m.y, elev);
      batch.appendBuilder(buildTileOverlayQuad(wx, wy, wz, S, [0.16, 0.84, 0.42], 0, 0.20, 0.82));
    }

    // 2. Direct attack targets in range (Amber Gold #f59e0b)
    for (let i = 0; i < at.length; i++) {
      const a = at[i];
      const elev = getElevation(state, a.x, a.y);
      const [wx, wy, wz] = tileToWorld3D(a.x, a.y, elev);
      batch.appendBuilder(buildTileOverlayQuad(wx, wy, wz, S, [0.96, 0.62, 0.08], 0, 0.28, 0.95));
    }

    // 3. Max weapon depth envelope (Dashed Cyan contour) when a combat unit is selected
    if (sel && sel.alive) {
      const def = UNIT_TYPES[sel.typeId];
      const maxR = def?.range || 0;
      if (maxR >= 2 && maxR <= 9) {
        const minR = def?.minRange || 0;
        for (let gy = Math.max(0, sel.y - maxR); gy <= Math.min(state.height - 1, sel.y + maxR); gy++) {
          for (let gx = Math.max(0, sel.x - maxR); gx <= Math.min(state.width - 1, sel.x + maxR); gx++) {
            const d = Math.abs(gx - sel.x) + Math.abs(gy - sel.y);
            if (d === maxR && d >= minR) {
              const elev = getElevation(state, gx, gy);
              const [wx, wy, wz] = tileToWorld3D(gx, gy, elev);
              batch.appendBuilder(buildTileOverlayQuad(wx, wy, wz, S, [0.22, 0.74, 0.97], 1, 0.0, 0.62));
            }
          }
        }
      }
      // Selected unit base glow ring
      const [sx, sy, sz] = tileToWorld3D(sel.x, sel.y, getElevation(state, sel.x, sel.y));
      batch.appendBuilder(buildTileOverlayQuad(sx, sy + 0.015, sz, S * 0.94, [0.98, 0.80, 0.16], 0, 0.26, 0.98));
    }

    // 4. Enemy threat overlay (Hatched Crimson) when Threat Map toggle is ON
    if (uiState.showThreatMap && uiState.threatMap) {
      for (let gy = 0; gy < state.height; gy++) {
        for (let gx = 0; gx < state.width; gx++) {
          if (uiState.threatMap[gy]?.[gx] > 0) {
            const [wx, wy, wz] = tileToWorld3D(gx, gy, getElevation(state, gx, gy));
            batch.appendBuilder(buildTileOverlayQuad(wx, wy + 0.008, wz, S, [0.94, 0.24, 0.24], 2, 0.34, 0.45));
          }
        }
      }
    }

    // 5. Fog of War dark tactical shroud over unexplored tiles
    if (fog) {
      for (let gy = 0; gy < state.height; gy++) {
        for (let gx = 0; gx < state.width; gx++) {
          if (fog[gy]?.[gx] === 1) {
            const tile = state.grid[gy]?.[gx];
            const elev = getElevation(state, gx, gy);
            const [wx, wy, wz] = tileToWorld3D(gx, gy, elev);
            const hBoost = tile?.type === 'building' || tile?.type === 'urban_block'
              ? 2.45
              : tile?.type === 'forest'
                ? 1.25
                : tile?.type === 'water'
                  ? -0.14
                  : 0.18;
            batch.appendBuilder(buildTileOverlayQuad(wx, wy + hBoost, wz, S * 1.001, [0.03, 0.05, 0.08], 0, 0.54, 0.0));
          }
        }
      }
    }

    // 6. Hovered tile crisp reticle
    if (hov && isInBounds(state, hov.x, hov.y)) {
      const [wx, wy, wz] = tileToWorld3D(hov.x, hov.y, getElevation(state, hov.x, hov.y));
      batch.appendBuilder(buildTileOverlayQuad(wx, wy + 0.02, wz, S * 0.96, [0.95, 0.97, 1.0], 0, 0.12, 0.85));
    }

    // 7. Stage 2: Living Logistics 3D Supply Thread Arcs (HQ / Supply Truck -> Frontline Squads)
    const supplyLinks = this._computeSupplyLinks(state);
    if (supplyLinks.length > 0) {
      const strong = !!uiState.showSupplyLines || (sel && (sel.typeId === 'supply_truck' || sel.typeId === 'hq_bunker'));
      const arcW = strong ? 0.068 : 0.036;
      const arcA = strong ? 0.72 : 0.34;
      for (let i = 0; i < supplyLinks.length; i++) {
        const lnk = supplyLinks[i];
        const [x0, y0, z0] = tileToWorld3D(lnk.src.x, lnk.src.y, getElevation(state, lnk.src.x, lnk.src.y));
        const [x1, y1, z1] = tileToWorld3D(lnk.dst.x, lnk.dst.y, getElevation(state, lnk.dst.x, lnk.dst.y));
        const dist = Math.hypot(x1 - x0, z1 - z0);
        this._appendRibbonArc3D(batch, x0, y0 + 0.42, z0, x1, y1 + 0.42, z1, Math.min(2.1, 0.65 + dist * 0.16), [0.16, 0.92, 0.56], arcW, arcA, false);
      }
    }

    // 8. Stage 4: Glowing 3D Airborne Step-2 Guide Arrow (from Ready Squad directly to Target Tile!)
    if (guide && isInBounds(state, guide.fromX, guide.fromY) && isInBounds(state, guide.toX, guide.toY)) {
      const [gx0, gy0, gz0] = tileToWorld3D(guide.fromX, guide.fromY, getElevation(state, guide.fromX, guide.fromY));
      const [gx1, gy1, gz1] = tileToWorld3D(guide.toX, guide.toY, getElevation(state, guide.toX, guide.toY));
      const gDist = Math.hypot(gx1 - gx0, gz1 - gz0);
      const isAtk = guide.kind === 'attack';
      const gCol = isAtk ? [1.0, 0.72, 0.12] : [0.22, 0.96, 0.52];
      this._appendRibbonArc3D(batch, gx0, gy0 + 0.85, gz0, gx1, gy1 + 0.62, gz1, Math.min(3.1, 1.15 + gDist * 0.22), gCol, 0.145, 0.92, true);
      // Pulsing target ground ring under the arrow tip
      batch.appendBuilder(buildTileOverlayQuad(gx1, gy1 + 0.03, gz1, S * 0.98, gCol, 0, 0.34, 0.98));
    }

    if (batch.vertexCount > 0) this.cache.upload('ov:batch', batch.build());
    else this.cache.deleteKey('ov:batch');
  }

  // ── WebGL Draw Binding Helpers ──────────────────────────────────────────

  _bindPbrAttribs(loc, bufEntry) {
    if (!bufEntry || !bufEntry.buf) return false;
    const gl = this.gl;
    gl.bindBuffer(gl.ARRAY_BUFFER, bufEntry.buf);
    if (loc.a.aPos >= 0) {
      gl.enableVertexAttribArray(loc.a.aPos);
      gl.vertexAttribPointer(loc.a.aPos, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
    }
    if (loc.a.aNorm >= 0) {
      gl.enableVertexAttribArray(loc.a.aNorm);
      gl.vertexAttribPointer(loc.a.aNorm, 3, gl.FLOAT, false, VERTEX_STRIDE, 12);
    }
    if (loc.a.aCol >= 0) {
      gl.enableVertexAttribArray(loc.a.aCol);
      gl.vertexAttribPointer(loc.a.aCol, 3, gl.FLOAT, false, VERTEX_STRIDE, 24);
    }
    if (loc.a.aMat >= 0) {
      gl.enableVertexAttribArray(loc.a.aMat);
      gl.vertexAttribPointer(loc.a.aMat, 2, gl.FLOAT, false, VERTEX_STRIDE, 36);
    }
    return true;
  }

  _drawShadowPass(state, lightDir, drawList) {
    const gl = this.gl;
    const sh = this.shaders;
    if (!sh.shadowFbo) return false;

    const mapCx = (state.width || 14) * TILE_WORLD_SIZE * 0.5;
    const mapCz = (state.height || 12) * TILE_WORLD_SIZE * 0.5;
    const span = Math.max(state.width || 14, state.height || 12) * TILE_WORLD_SIZE * 0.72;
    const lEye = [mapCx + lightDir[0] * 32, lightDir[1] * 32, mapCz + lightDir[2] * 32];
    const lView = mat4LookAt(lEye, [mapCx, 0, mapCz], [0, 1, 0]);
    const lProj = mat4Ortho(-span, span, -span, span, 4, 85);
    mat4Mul(lProj, lView, this._lightVp);

    gl.bindFramebuffer(gl.FRAMEBUFFER, sh.shadowFbo);
    gl.viewport(0, 0, sh.shadowSize, sh.shadowSize);
    gl.clearColor(1, 1, 1, 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);
    gl.useProgram(sh.shadow.prog);

    const mvp = new Float32Array(16);
    for (let i = 0; i < drawList.length; i++) {
      const item = drawList[i];
      if (!item.buf || !item.buf.count) continue;
      mat4Mul(this._lightVp, item.model, mvp);
      gl.uniformMatrix4fv(sh.shadow.u.uLightMvp, false, mvp);
      gl.bindBuffer(gl.ARRAY_BUFFER, item.buf.buf);
      gl.enableVertexAttribArray(sh.shadow.a.aPos);
      gl.vertexAttribPointer(sh.shadow.a.aPos, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
      gl.drawArrays(gl.TRIANGLES, 0, item.buf.count);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return true;
  }

  // ── Main Per-Frame Render Loop (< 6-8 ms @ 1920x1080) ───────────────────

  render(state, uiState = {}, dtMs = 16, timeSec = 0) {
    if (!this.available || !this.gl || !state || !state.grid) return;

    const gl = this.gl;
    const sh = this.shaders;
    const light = getLightingPreset(state.timeOfDay || 'day', state.weather || 'clear');

    // 1. Update Damped-Spring 3D Camera OR Stage 3 Real-Time In-World 3D FPV Strike Cam!
    const fpvStep = this._updateInWorldFpvCam(state, dtMs, timeSec);
    if (!fpvStep.active) {
      this.camera.update(dtMs * 0.001, this.viewW, this.viewH);
    }
    const isFlir = uiState.cameraMode === 'flir' || fpvStep.forceFlir;
    const effDtMs = dtMs * (fpvStep.timeScale || 1.0);

    // 2. Sync Static Batched Terrain & Tactical Overlays
    this._ensureTerrainBuffers(state);
    this._ensureOverlayBuffer(state, uiState);

    // 3. Collect Visible Units + Articulated Node Draw List (Frustum Culled)
    const fog = state.fog?.player;
    const solidTerrain = this.cache._map.get('terrain:solid');
    const waterTerrain = this.cache._map.get('terrain:water');
    const foliageTerrain = this.cache._map.get('terrain:foliage');
    const ident = mat4Identity();
    const shadowDrawList = [];
    const unitDrawCalls = [];
    const garrisonDrawCalls = [];

    if (solidTerrain) shadowDrawList.push({ buf: solidTerrain, model: ident });

    const sel = getSelectedUnit(state);
    const units = state.units || [];
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || !u.alive || u.embarkedInId != null) continue;
      const isVisible =
        u.team === 'player' ||
        u.spotted ||
        (fog?.[u.y]?.[u.x] === 0 && u.concealedFor?.player !== true);
      if (!isVisible) continue;

      const tile = getTile(state, u.x, u.y);
      const elev = getElevation(state, u.x, u.y);
      let [wx, wy, wz] = tileToWorld3D(u.x, u.y, elev);

      // Stage 2: Smooth Physical 3D Unit March (hull heading, suspension pitch/roll, infantry sprint, exhaust!)
      let marchYaw = null;
      let marchPitch = 0;
      let marchRoll = 0;
      const march = this._unitMarches.get(u.uid);
      if (march) {
        march.elapsed += dtMs;
        march.segT += (dtMs * 0.001) * march.speed;
        while (march.segT >= 1.0 && march.segIdx < march.path.length - 2) {
          march.segT -= 1.0;
          march.segIdx++;
        }
        if (march.segIdx >= march.path.length - 2 && march.segT >= 1.0) {
          this._unitMarches.delete(u.uid);
        } else {
          const pA = march.path[march.segIdx];
          const pB = march.path[march.segIdx + 1];
          const tSeg = clamp(march.segT, 0, 1);
          const [ax, ay, az] = tileToWorld3D(pA.x, pA.y, getElevation(state, pA.x, pA.y));
          const [bx, by, bz] = tileToWorld3D(pB.x, pB.y, getElevation(state, pB.x, pB.y));
          wx = ax + (bx - ax) * tSeg;
          wy = ay + (by - ay) * tSeg;
          wz = az + (bz - az) * tSeg;
          marchYaw = Math.atan2(-(bz - az), bx - ax);
          this._unitFacingYaw.set(u.uid, marchYaw);

          const mt = march.elapsed * 0.001;
          if (march.isVeh) {
            // Vehicle suspension bounce on uneven ground & bridge approaches!
            marchPitch = Math.sin(mt * 14.0) * 0.048;
            marchRoll = Math.cos(mt * 11.0) * 0.036;
            wy += Math.abs(Math.sin(mt * 14.0)) * 0.035;
            march.exhaustAccum += dtMs;
            if (march.exhaustAccum >= 95) {
              march.exhaustAccum = 0;
              // Emit blue-grey diesel exhaust plume & mud spray behind rear tracks!
              this._fx3d.push({
                kind: 'diesel_mud',
                wx: wx - Math.cos(marchYaw) * 0.85,
                wy: wy + 0.38,
                wz: wz + Math.sin(marchYaw) * 0.85,
                yaw: marchYaw,
                elapsed: 0,
                duration: 680
              });
            }
          } else if (march.chassis === 'foot') {
            // Energetic running stride bob & forward sprint lean for infantry!
            wy += Math.abs(Math.sin(mt * 16.0)) * 0.14;
            marchPitch = -0.10;
            marchRoll = Math.sin(mt * 16.0) * 0.06;
          }
        }
      }

      // Frustum sphere culling!
      if (!frustumIntersectsSphere(this.camera.frustum, wx, wy + 0.8, wz, 2.2)) continue;

      // Garrisoned infantry/crew inside building/ruins — anchored strictly onto the exact roof slab!
      const isGarrison = !march && tile && (tile.type === 'building' || tile.type === 'urban_block' || tile.type === 'ruins');
      if (isGarrison) {
        const gKey = `gar:${u.team === 'player' ? 'blue' : 'red'}:${tile.type === 'ruins' ? 'ruin' : 'bldg'}`;
        const gBuf = this.cache._map.get(gKey);
        if (gBuf) {
          const anchor = getBuildingGarrisonAnchor3D(tile, u.x, u.y);
          const gMat = mat4TRS(wx + anchor.ox, wy + anchor.y, wz + anchor.oz, 0, 0, 0, anchor.scale, anchor.scale, anchor.scale);
          garrisonDrawCalls.push({ buf: gBuf, model: gMat });
          shadowDrawList.push({ buf: gBuf, model: gMat });
        }
        continue;
      }

      // Compute Battleships 4-sector damage states & local 3D scar uniforms
      const dmgRec = damageTracker.getRecord(u);
      const sectors = dmgRec?.sectors || [0, 0, 0, 0];
      const rig = getUnitRig3D(u.typeId, u.faction || (u.team === 'player' ? 'blue' : 'red'));

      const def = UNIT_TYPES[u.typeId];
      // Hull heading + subtle trench idle scan life when standing watch!
      let baseYaw = this._unitFacingYaw.has(u.uid)
        ? this._unitFacingYaw.get(u.uid)
        : u.team === 'player' ? -Math.PI * 0.25 : Math.PI * 0.75;
      if (marchYaw !== null) {
        baseYaw = marchYaw;
      } else if (def?.chassis === 'foot' && !def?.staticObj) {
        baseYaw += Math.sin(timeSec * 0.85 + (u.uid || 1) * 2.1) * 0.11;
      }

      // Turret tracking (aims at hovered target, OR gently scans frontline watch arc when idle!)
      let turretYaw = Math.sin(timeSec * 0.55 + (u.uid || 1) * 1.7) * 0.14;
      if (sel && sel.uid === u.uid && state.hoverTile) {
        const aimWorld = Math.atan2(-(state.hoverTile.y - u.y), state.hoverTile.x - u.x);
        this._unitAimYaw.set(u.uid, aimWorld);
      }
      if (this._unitAimYaw.has(u.uid)) {
        turretYaw = this._unitAimYaw.get(u.uid) - baseYaw;
      }
      let recoil = 0;
      const recState = this._unitRecoil.get(u.uid);
      if (recState) {
        recState.age += dtMs;
        if (recState.age > 340) this._unitRecoil.delete(u.uid);
        else recoil = recState.amt * (1 - recState.age / 340);
      }

      const airLift =
        def?.chassis === 'air_high' ? 2.15 :
        def?.chassis === 'air_low' ? 1.25 :
        def?.chassis === 'naval' ? -0.14 : 0.02;

      const rootMat = mat4TRS(wx, wy + airLift, wz, marchRoll, baseYaw, marchPitch, 1, 1, 1);
      const nodeMats = rig.computeNodeMatrices(rootMat, {
        turretYaw,
        recoil,
        timeSec,
        seed: u.uid || 1
      });

      // Local scar uniforms for damaged/destroyed sectors
      const scars = [
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0],
        [0, 0, 0, 0]
      ];
      for (let sIdx = 0; sIdx < 4; sIdx++) {
        if (sectors[sIdx] >= NODE_DAMAGED) {
          const sc = rig.sectorCenters[sIdx] || [0, 0.4, 0];
          scars[sIdx] = [sc[0], sc[1], sc[2], sectors[sIdx] >= NODE_DESTROYED ? 0.44 : 0.26];
        }
      }

      for (let ni = 0; ni < rig.nodes.length; ni++) {
        const node = rig.nodes[ni];
        if (!node.vertices || !node.vertices.length) continue;
        // Physically remove destroyed ERA bricks / skirts / masts!
        if (node.hideWhenDestroyed && node.sectorIdx >= 0 && sectors[node.sectorIdx] >= NODE_DESTROYED) {
          continue;
        }
        const bufKey = `rig:${u.typeId}:${u.faction || 'blue'}:${node.name}`;
        const buf = this.cache.getOrUpload(bufKey, node.vertices);
        const model = nodeMats.get(node.name) || rootMat;
        const charred = node.sectorIdx >= 0 && sectors[node.sectorIdx] >= NODE_DESTROYED;
        unitDrawCalls.push({
          buf,
          model,
          scars,
          tint: charred ? [0.46, 0.40, 0.36] : [1, 1, 1]
        });
        shadowDrawList.push({ buf, model });
      }
    }

    // Stage 3: If target unit was already killed in state.units, keep its real 3D articulated rig
    // alive & tracking our incoming FPV drone until the exact millisecond of impact!
    if (fpvStep.drawGhostTarget && this._fpvCam) {
      const cam = this._fpvCam;
      const gElev = getElevation(state, cam.toX, cam.toY);
      const [gwx, gwy, gwz] = tileToWorld3D(cam.toX, cam.toY, gElev);
      const gRig = getUnitRig3D(cam.targetType || 'tnk', cam.targetFaction || 'red');
      const gDef = UNIT_TYPES[cam.targetType];
      const baseYaw = Math.PI * 0.75;
      const aimYaw = fpvStep.droneEye
        ? Math.atan2(-(fpvStep.droneEye[2] - gwz), fpvStep.droneEye[0] - gwx)
        : baseYaw;
      const airLift = gDef?.chassis === 'air_high' ? 2.15 : gDef?.chassis === 'air_low' ? 1.25 : 0.02;
      const gRoot = mat4TRS(gwx, gwy + airLift, gwz, 0, baseYaw, 0, 1, 1, 1);
      const gNodeMats = gRig.computeNodeMatrices(gRoot, {
        turretYaw: aimYaw - baseYaw,
        recoil: 0,
        timeSec,
        seed: 77
      });
      const zeroScars = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
      for (let ni = 0; ni < gRig.nodes.length; ni++) {
        const node = gRig.nodes[ni];
        if (!node.vertices || !node.vertices.length) continue;
        const bufKey = `rig:${cam.targetType}:${cam.targetFaction || 'red'}:${node.name}`;
        const buf = this.cache.getOrUpload(bufKey, node.vertices);
        const model = gNodeMats.get(node.name) || gRoot;
        unitDrawCalls.push({ buf, model, scars: zeroScars, tint: [1, 1, 1] });
        shadowDrawList.push({ buf, model });
      }
    }

    // 4. Shadow Map Pass (2048x2048 PCF soft shadows; skip in FLIR)
    const useShadow = !isFlir && this._drawShadowPass(state, light.lightDir, shadowDrawList);

    // 4b. Collect up to 4 Live Dynamic Frontline Point Lights (Explosions, Muzzle Flashes, Burning Ruins & Damaged Rooms!)
    const dynLights = this._collectDynamicLights(state, timeSec);

    // 4c. Bind Multi-Pass Scene FBO for Ultra 3D HDR Bloom + Depth SSAO + ACES Filmic Post-Processing!
    const usePost = sh.ensurePostTargets(this.canvas.width, this.canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, usePost ? sh.sceneFbo : null);

    // 5. Main Camera Pass
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    if (isFlir) gl.clearColor(0.04, 0.06, 0.09, 1);
    else gl.clearColor(light.skyClear[0], light.skyClear[1], light.skyClear[2], 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
    gl.enable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    // Bind PBR Main Program + Global Frame Uniforms
    const P = sh.pbr;
    gl.useProgram(P.prog);
    gl.uniformMatrix4fv(P.u.uLightVp, false, this._lightVp);
    gl.uniform3fv(P.u.uEyePos, this.camera.eyePos);
    gl.uniform3fv(P.u.uLightDir, light.lightDir);
    gl.uniform3fv(P.u.uLightCol, light.lightCol);
    gl.uniform3fv(P.u.uSkyCol, light.skyCol);
    gl.uniform3fv(P.u.uGroundCol, light.groundCol);
    gl.uniform3fv(P.u.uFogCol, light.fogCol);
    gl.uniform1f(P.u.uFogStart, light.fogStart);
    gl.uniform1f(P.u.uFogEnd, light.fogEnd);
    gl.uniform1f(P.u.uFlir, isFlir ? 1.0 : 0.0);
    gl.uniform1f(P.u.uUseShadow, useShadow ? 1.0 : 0.0);
    gl.uniform1f(P.u.uShadowTexel, 1.0 / sh.shadowSize);
    gl.uniform1f(P.u.uAlpha, 1.0);
    gl.uniform1f(P.u.uTime, timeSec);
    gl.uniform1f(P.u.uEmissive, 0.0);
    gl.uniform3f(P.u.uTint, 1, 1, 1);
    gl.uniform4f(P.u.uScar0, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar1, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar2, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar3, 0, 0, 0, 0);

    // Bind 4 Live Dynamic Point Lights (glowing fires/explosions cast warm light onto adjacent apartment walls!)
    for (let li = 0; li < 4; li++) {
      const dl = dynLights[li];
      gl.uniform4f(P.u[`uDynPos${li}`], dl.x, dl.y, dl.z, dl.r);
      gl.uniform3f(P.u[`uDynCol${li}`], dl.cr, dl.cg, dl.cb);
    }

    if (useShadow && sh.shadowTex) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sh.shadowTex);
      gl.uniform1i(P.u.uShadowMap, 0);
    }

    // Bind seamless 512x512 REPEAT+MIPMAP+Aniso PBR Textures (7 total samplers < 16!)
    const hasTex = Boolean(this.textures?.concreteTex && this.textures?.asphaltTex && this.textures?.soilTex);
    if (hasTex) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.concreteTex);
      gl.uniform1i(P.u.uTex0, 1);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.concreteNorm);
      gl.uniform1i(P.u.uNorm0, 2);
      gl.activeTexture(gl.TEXTURE3);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.asphaltTex);
      gl.uniform1i(P.u.uTex1, 3);
      gl.activeTexture(gl.TEXTURE4);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.asphaltNorm);
      gl.uniform1i(P.u.uNorm1, 4);
      gl.activeTexture(gl.TEXTURE5);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.soilTex);
      gl.uniform1i(P.u.uTex2, 5);
      gl.activeTexture(gl.TEXTURE6);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.soilNorm);
      gl.uniform1i(P.u.uNorm2, 6);
      gl.uniform1f(P.u.uHasTextures, 1.0);
      gl.activeTexture(gl.TEXTURE0);
    } else {
      gl.uniform1f(P.u.uHasTextures, 0.0);
    }

    const mvp = new Float32Array(16);

    // 5a. Draw Batched Solid Terrain, Cities, Bridges & Roads (uMatHint = 0.0 -> Concrete/Asphalt/Soil triplanar)
    gl.uniform1f(P.u.uMatHint, 0.0);
    if (solidTerrain && solidTerrain.count > 0) {
      gl.uniformMatrix4fv(P.u.uModel, false, ident);
      gl.uniformMatrix4fv(P.u.uMvp, false, this.camera.vpMat);
      this._bindPbrAttribs(P, solidTerrain);
      gl.drawArrays(gl.TRIANGLES, 0, solidTerrain.count);
    }

    // 5b. Draw 3D Garrison Fortifications
    for (let i = 0; i < garrisonDrawCalls.length; i++) {
      const g = garrisonDrawCalls[i];
      mat4Mul(this.camera.vpMat, g.model, mvp);
      gl.uniformMatrix4fv(P.u.uModel, false, g.model);
      gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
      this._bindPbrAttribs(P, g.buf);
      gl.drawArrays(gl.TRIANGLES, 0, g.buf.count);
    }

    // 5c. Draw All Articulated 3D Units (swap UNIT 1/2 -> Rolled Armor Steel + Weld Seams + Lower Hull Mud!)
    if (hasTex && this.textures.armorTex && this.textures.armorNorm) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.armorTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.armorNorm);
      gl.activeTexture(gl.TEXTURE0);
    }
    gl.uniform1f(P.u.uMatHint, 1.0);
    for (let i = 0; i < unitDrawCalls.length; i++) {
      const dc = unitDrawCalls[i];
      mat4Mul(this.camera.vpMat, dc.model, mvp);
      gl.uniformMatrix4fv(P.u.uModel, false, dc.model);
      gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
      gl.uniform3fv(P.u.uTint, dc.tint);
      gl.uniform4fv(P.u.uScar0, dc.scars[0]);
      gl.uniform4fv(P.u.uScar1, dc.scars[1]);
      gl.uniform4fv(P.u.uScar2, dc.scars[2]);
      gl.uniform4fv(P.u.uScar3, dc.scars[3]);
      this._bindPbrAttribs(P, dc.buf);
      gl.drawArrays(gl.TRIANGLES, 0, dc.buf.count);
    }
    if (hasTex) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.concreteTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.concreteNorm);
      gl.activeTexture(gl.TEXTURE0);
    }
    gl.uniform1f(P.u.uMatHint, 0.0);

    // 5d. Draw Live 3D Battlefield VFX (Arcing Shells, Diving FPVs, Turret Cook-Off, Collapse Dust, Diesel/Mud, ERA Bricks, Shockwaves)
    this._renderFx3D(state, effDtMs, timeSec, P, mvp);
    // 5d+. Stage 2: Draw Persistent 3D Track Ruts, Flying 3D Cargo Supply Drones & Ammo Crate Drops
    this._renderLivingLogistics3D(state, effDtMs, timeSec, P, mvp, isFlir);
    // 5e. Draw 3D Atmospheric Weather, Tall Volumetric Smoke Columns & Floating Fire Embers/Ash
    this._renderWeatherAndFires3D(state, effDtMs, timeSec, P, mvp, isFlir);

    // 5f. Draw Alpha-Cutout Crossed Branch-Card Frontline Trees & Riverbank Reeds (ZERO green cones!)
    if (foliageTerrain && foliageTerrain.count > 0 && this.textures?.foliageAtlas && sh.foliage) {
      const Fp = sh.foliage;
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
      gl.depthMask(true);
      gl.useProgram(Fp.prog);
      gl.uniformMatrix4fv(Fp.u.uModel, false, ident);
      gl.uniformMatrix4fv(Fp.u.uMvp, false, this.camera.vpMat);
      gl.uniform1f(Fp.u.uTime, timeSec);
      gl.uniform3fv(Fp.u.uEyePos, this.camera.eyePos);
      gl.uniform3fv(Fp.u.uLightDir, light.lightDir);
      gl.uniform3fv(Fp.u.uLightCol, light.lightCol);
      gl.uniform3fv(Fp.u.uSkyCol, light.skyCol);
      gl.uniform3fv(Fp.u.uGroundCol, light.groundCol);
      gl.uniform3fv(Fp.u.uFogCol, light.fogCol);
      gl.uniform1f(Fp.u.uFogStart, light.fogStart);
      gl.uniform1f(Fp.u.uFogEnd, light.fogEnd);
      gl.uniform1f(Fp.u.uFlir, isFlir ? 1.0 : 0.0);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.foliageAtlas);
      gl.uniform1i(Fp.u.uFoliageTex, 0);
      this._bindPbrAttribs(Fp, foliageTerrain);
      gl.drawArrays(gl.TRIANGLES, 0, foliageTerrain.count);
    }

    // 6. Animated River Water Pass (Reflections of Sky + Sun + Firelight + Splash Ripples + Shore Foam!)
    if (waterTerrain && waterTerrain.count > 0) {
      const Wp = sh.water;
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.useProgram(Wp.prog);
      gl.uniformMatrix4fv(Wp.u.uModel, false, ident);
      gl.uniformMatrix4fv(Wp.u.uMvp, false, this.camera.vpMat);
      gl.uniform3fv(Wp.u.uEyePos, this.camera.eyePos);
      gl.uniform3fv(Wp.u.uLightDir, light.lightDir);
      gl.uniform3fv(Wp.u.uLightCol, light.lightCol);
      gl.uniform3fv(Wp.u.uSkyCol, light.skyCol);
      gl.uniform3fv(Wp.u.uFogCol, light.fogCol);
      gl.uniform1f(Wp.u.uFogStart, light.fogStart);
      gl.uniform1f(Wp.u.uFogEnd, light.fogEnd);
      gl.uniform1f(Wp.u.uTime, timeSec);
      gl.uniform1f(Wp.u.uFlir, isFlir ? 1.0 : 0.0);
      gl.uniform1f(Wp.u.uFrozen, state.weather === 'winter_frost' ? 1.0 : 0.0);
      const l0 = dynLights[0];
      gl.uniform4f(Wp.u.uDynPos0, l0.x, l0.y, l0.z, l0.r);
      gl.uniform3f(Wp.u.uDynCol0, l0.cr, l0.cg, l0.cb);
      if (this._waterSplash) {
        this._waterSplash.elapsed += dtMs;
        const sp = this._waterSplash.elapsed / this._waterSplash.duration;
        if (sp >= 1) {
          this._waterSplash = null;
          gl.uniform4f(Wp.u.uSplash0, 0, 0, 0, 0);
        } else {
          gl.uniform4f(Wp.u.uSplash0, this._waterSplash.x, this._waterSplash.z, sp, 1.0);
        }
      } else {
        gl.uniform4f(Wp.u.uSplash0, 0, 0, 0, 0);
      }
      this._bindPbrAttribs(Wp, waterTerrain);
      gl.drawArrays(gl.TRIANGLES, 0, waterTerrain.count);
    }

    // 7. 3D Tactical Markup + Volumetric Violet 3D EW Jammer Domes Pass
    const Ov = sh.overlay;
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.useProgram(Ov.prog);
    gl.uniform3fv(Ov.u.uEyePos, this.camera.eyePos);
    gl.uniform1f(Ov.u.uTime, timeSec);
    gl.uniform1f(Ov.u.uAlpha, 1.0);

    const ovBatch = this.cache._map.get('ov:batch');
    if (ovBatch && ovBatch.count > 0 && !fpvStep.hideTacticalOverlay) {
      gl.uniformMatrix4fv(Ov.u.uModel, false, ident);
      gl.uniformMatrix4fv(Ov.u.uMvp, false, this.camera.vpMat);
      this._bindPbrAttribs(Ov, ovBatch);
      gl.drawArrays(gl.TRIANGLES, 0, ovBatch.count);
    }

    // Volumetric 3D Violet EW Jammer Domes
    if (uiState.showEwOverlay !== false && Array.isArray(state.ewZones)) {
      for (let i = 0; i < state.ewZones.length; i++) {
        const z = state.ewZones[i];
        if (!z || !z.active) continue;
        if (z.team !== 'player' && fog?.[z.y]?.[z.x] === 1) continue;
        const rad = Math.max(1, z.radius || 3);
        const domeKey = `dome:${rad}`;
        let domeBuf = this.cache._map.get(domeKey);
        if (!domeBuf) {
          const verts = buildEwDome3DMesh(rad);
          if (verts && verts.length) domeBuf = this.cache.upload(domeKey, verts);
        }
        if (!domeBuf || !domeBuf.buf || !domeBuf.count) continue;
        const [wx, wy, wz] = tileToWorld3D(z.x, z.y, getElevation(state, z.x, z.y));
        const dMat = mat4TRS(wx, wy, wz, 0, 0, 0, 1, 0.55, 1);
        mat4Mul(this.camera.vpMat, dMat, mvp);
        gl.uniformMatrix4fv(Ov.u.uModel, false, dMat);
        gl.uniformMatrix4fv(Ov.u.uMvp, false, mvp);
        gl.uniform1f(Ov.u.uAlpha, z.team === 'player' ? 0.55 : 0.85);
        if (this._bindPbrAttribs(Ov, domeBuf)) {
          gl.drawArrays(gl.TRIANGLES, 0, domeBuf.count);
        }
      }
    }

    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // 8. ULTRA 3D Multi-Pass Post-Processing (HDR Bloom + WebGL2 Depth SSAO + ACES Filmic!)
    if (usePost) {
      this._runPostProcess(isFlir, timeSec);
    }
  }

  _collectDynamicLights(state, timeSec) {
    const out = [];
    // Priority 1: Live battlefield explosions & cannon muzzle flashes (blazing dynamic light!)
    for (let i = 0; i < this._fx3d.length && out.length < 4; i++) {
      const fx = this._fx3d[i];
      if (fx.elapsed < 0) continue;
      const p = clamp(fx.elapsed / Math.max(1, fx.duration), 0, 1);
      if (fx.kind === 'explosion' && p < 0.72) {
        const [wx, wy, wz] = tileToWorld3D(fx.gx, fx.gy, getElevation(state, fx.gx, fx.gy));
        const fade = (1 - p / 0.72) * 2.2;
        out.push({ x: wx, y: wy + 1.15, z: wz, r: 9.5, cr: 1.45 * fade, cg: 0.68 * fade, cb: 0.18 * fade });
      } else if (fx.kind === 'muzzle_flash') {
        const [wx, wy, wz] = tileToWorld3D(fx.fromX, fx.fromY, getElevation(state, fx.fromX, fx.fromY));
        const fade = (1 - p) * 1.9;
        out.push({ x: wx, y: wy + 0.9, z: wz, r: 6.8, cr: 1.4 * fade, cg: 0.85 * fade, cb: 0.25 * fade });
      }
    }
    // Priority 2: Flickering burning apartment interiors, ruins & craters near camera!
    for (let i = 0; i < this._fireAnchors.length && out.length < 4; i++) {
      const fa = this._fireAnchors[i];
      if (fa.intensity < 0.4) continue;
      if (!frustumIntersectsSphere(this.camera.frustum, fa.x, fa.y, fa.z, 6.0)) continue;
      const flick = 0.78 + 0.22 * Math.sin(timeSec * 9.5 + i * 2.7) * Math.cos(timeSec * 6.1 + i);
      const inten = fa.intensity * flick;
      out.push({ x: fa.x, y: fa.y, z: fa.z, r: 6.2, cr: 1.15 * inten, cg: 0.48 * inten, cb: 0.12 * inten });
    }
    while (out.length < 4) {
      out.push({ x: 0, y: 0, z: 0, r: 0, cr: 0, cg: 0, cb: 0 });
    }
    return out;
  }

  _runPostProcess(isFlir, timeSec) {
    const gl = this.gl;
    const sh = this.shaders;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    const drawQuad = (progLoc) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, sh.quadBuf);
      if (progLoc.a.aQuadPos >= 0) {
        gl.enableVertexAttribArray(progLoc.a.aQuadPos);
        gl.vertexAttribPointer(progLoc.a.aQuadPos, 2, gl.FLOAT, false, 0, 0);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    // Pass 1: HDR Bright Extract -> bloomFboA (half-res)
    gl.bindFramebuffer(gl.FRAMEBUFFER, sh.bloomFboA);
    gl.viewport(0, 0, sh.bloomW, sh.bloomH);
    gl.useProgram(sh.postExtract.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sh.sceneTex);
    gl.uniform1i(sh.postExtract.u.uSceneTex, 0);
    gl.uniform1f(sh.postExtract.u.uThreshold, isFlir ? 0.82 : 0.86);
    drawQuad(sh.postExtract);

    // Pass 2: Horizontal Gaussian Blur -> bloomFboB
    gl.bindFramebuffer(gl.FRAMEBUFFER, sh.bloomFboB);
    gl.useProgram(sh.postBlur.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sh.bloomTexA);
    gl.uniform1i(sh.postBlur.u.uTex, 0);
    gl.uniform2f(sh.postBlur.u.uDir, 1.35 / sh.bloomW, 0);
    drawQuad(sh.postBlur);

    // Pass 3: Vertical Gaussian Blur -> bloomFboA
    gl.bindFramebuffer(gl.FRAMEBUFFER, sh.bloomFboA);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sh.bloomTexB);
    gl.uniform1i(sh.postBlur.u.uTex, 0);
    gl.uniform2f(sh.postBlur.u.uDir, 0, 1.35 / sh.bloomH);
    drawQuad(sh.postBlur);

    // Pass 4: Final Composite to Screen (SSAO + HDR Bloom + ACES Filmic + Vignette!)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    const Pc = sh.postComposite;
    gl.useProgram(Pc.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sh.sceneTex);
    gl.uniform1i(Pc.u.uSceneTex, 0);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, sh.bloomTexA);
    gl.uniform1i(Pc.u.uBloomTex, 1);
    if (sh.sceneDepthTex) {
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, sh.sceneDepthTex);
      gl.uniform1i(Pc.u.uDepthTex, 2);
      gl.uniform1f(Pc.u.uHasDepth, 1.0);
    } else {
      gl.uniform1f(Pc.u.uHasDepth, 0.0);
    }
    gl.uniform2f(Pc.u.uTexelSize, 1.0 / sh.postW, 1.0 / sh.postH);
    gl.uniform1f(Pc.u.uBloomStrength, isFlir ? 0.25 : 0.56);
    gl.uniform1f(Pc.u.uFlir, isFlir ? 1.0 : 0.0);
    gl.uniform1f(Pc.u.uAnalogGlitch, this._analogGlitch || 0.0);
    gl.uniform1f(Pc.u.uTime, timeSec);
    drawQuad(Pc);
    gl.activeTexture(gl.TEXTURE0);
  }

  _renderFx3D(state, dtMs, timeSec, P, mvp) {
    if (!this._fx3d.length) return;
    const gl = this.gl;
    const cube = this.cache._map.get('prim:cube');
    const shell = this.cache._map.get('prim:shell') || cube;
    const fpvMesh = this.cache._map.get('prim:fpv_mini') || cube;
    const turretDebris = this.cache._map.get('prim:turret_debris') || cube;
    if (!cube) return;

    gl.uniform4f(P.u.uScar0, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar1, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar2, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar3, 0, 0, 0, 0);

    const alive = [];
    for (let i = 0; i < this._fx3d.length; i++) {
      const fx = this._fx3d[i];
      fx.elapsed += dtMs;
      if (fx.elapsed >= fx.duration) continue;
      alive.push(fx);
      if (fx.elapsed < 0) continue; // Staggered MLRS salvo wait
      const p = clamp(fx.elapsed / fx.duration, 0, 1);

      if (fx.kind === 'muzzle_flash') {
        const [x0, y0, z0] = tileToWorld3D(fx.fromX, fx.fromY, getElevation(state, fx.fromX, fx.fromY));
        const [x1, , z1] = tileToWorld3D(fx.toX, fx.toY, 0);
        const yaw = Math.atan2(-(z1 - z0), x1 - x0);
        const fScale = (1 - p) * 0.52;
        const mod = mat4TRS(x0 + Math.cos(yaw) * 0.85, y0 + 0.62, z0 - Math.sin(yaw) * 0.85, 0, yaw, 0, fScale * 1.4, fScale, fScale);
        this._bindPbrAttribs(P, cube);
        mat4Mul(this.camera.vpMat, mod, mvp);
        gl.uniformMatrix4fv(P.u.uModel, false, mod);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        gl.uniform1f(P.u.uEmissive, 1.0);
        gl.uniform3f(P.u.uTint, 1.0, 0.78 - p * 0.3, 0.22);
        gl.drawArrays(gl.TRIANGLES, 0, cube.count);
      } else if (fx.kind === 'arc_shell' || fx.kind === 'fpv_dive' || fx.kind === 'tracer') {
        const [x0, y0, z0] = tileToWorld3D(fx.fromX, fx.fromY, getElevation(state, fx.fromX, fx.fromY));
        const [x1, y1, z1] = tileToWorld3D(fx.toX, fx.toY, getElevation(state, fx.toX, fx.toY));
        const salvoSpread = ((fx.salvoIdx || 0) - 1) * 0.25;
        const arcH = fx.kind === 'arc_shell' ? 4.8 : fx.kind === 'fpv_dive' ? 2.75 : 0.42;
        const sCurve = fx.kind === 'fpv_dive' ? Math.sin(p * Math.PI * 2) * 0.42 * (1 - p) : 0;
        const px = x0 + (x1 - x0) * p + salvoSpread;
        const pz = z0 + (z1 - z0) * p + sCurve;
        const py = y0 + (y1 - y0) * p + 0.68 + Math.sin(p * Math.PI) * arcH;
        const yaw = Math.atan2(-(z1 - z0), x1 - x0);
        const pitch = Math.cos(p * Math.PI) * (fx.kind === 'arc_shell' ? 0.75 : fx.kind === 'fpv_dive' ? 0.55 : 0.08);

        const bodyMesh = fx.kind === 'fpv_dive' ? fpvMesh : fx.kind === 'arc_shell' ? shell : cube;
        this._bindPbrAttribs(P, bodyMesh);
        const sc = fx.kind === 'fpv_dive' ? 0.92 : fx.kind === 'arc_shell' ? 1.15 : 0.16;
        const mod = mat4TRS(px, py, pz, 0, yaw, pitch, sc, sc, sc);
        mat4Mul(this.camera.vpMat, mod, mvp);
        gl.uniformMatrix4fv(P.u.uModel, false, mod);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        gl.uniform1f(P.u.uEmissive, fx.kind === 'fpv_dive' ? 0.45 : 0.95);
        gl.uniform3fv(P.u.uTint, fx.isFiber ? [0.30, 0.86, 1.0] : [1.0, 0.76, 0.24]);
        gl.drawArrays(gl.TRIANGLES, 0, bodyMesh.count);

        // Trailing smoke billows OR continuous gleaming cyan optical-fiber wire back to operator dugout!
        this._bindPbrAttribs(P, cube);
        const trailSteps = fx.isFiber ? 12 : fx.kind === 'arc_shell' ? 7 : 4;
        for (let k = 1; k <= trailSteps; k++) {
          const tp = fx.isFiber
            ? p * (1 - k / (trailSteps + 1))
            : Math.max(0, p - k * 0.048);
          const tsCurve = fx.kind === 'fpv_dive' ? Math.sin(tp * Math.PI * 2) * 0.42 * (1 - tp) : 0;
          const tx = x0 + (x1 - x0) * tp + salvoSpread;
          const tz = z0 + (z1 - z0) * tp + tsCurve;
          const ty = y0 + (y1 - y0) * tp + 0.68 + Math.sin(tp * Math.PI) * arcH;
          const ts = fx.isFiber ? 0.042 : (0.12 + k * 0.025) * (1 - k / (trailSteps + 2));
          const tm = mat4TRS(tx, ty, tz, 0, yaw, 0, fx.isFiber ? 0.18 : ts, ts, ts);
          mat4Mul(this.camera.vpMat, tm, mvp);
          gl.uniformMatrix4fv(P.u.uModel, false, tm);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          gl.uniform1f(P.u.uEmissive, fx.isFiber ? 0.88 : k <= 2 ? 0.55 : 0.08);
          gl.uniform3fv(P.u.uTint, fx.isFiber ? [0.58, 0.94, 1.0] : k <= 2 ? [0.95, 0.68, 0.28] : [0.46, 0.48, 0.52]);
          gl.drawArrays(gl.TRIANGLES, 0, cube.count);
        }
      } else if (fx.kind === 'diesel_mud') {
        // Stage 2: Rising blue-grey diesel exhaust plume + flying mud clods kicked up by tracks!
        const puff = this.cache._map.get('prim:smoke_puff') || cube;
        this._bindPbrAttribs(P, puff);
        const sPuff = (0.14 + p * 0.28) * (1 - p * 0.35);
        const exMod = mat4TRS(fx.wx - Math.cos(fx.yaw) * p * 0.45, fx.wy + p * 0.65, fx.wz + Math.sin(fx.yaw) * p * 0.45, p * 2.2, fx.yaw + p, 0, sPuff, sPuff * 0.85, sPuff);
        mat4Mul(this.camera.vpMat, exMod, mvp);
        gl.uniformMatrix4fv(P.u.uModel, false, exMod);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        gl.uniform1f(P.u.uEmissive, 0.06);
        gl.uniform3f(P.u.uTint, 0.36, 0.40, 0.46);
        gl.drawArrays(gl.TRIANGLES, 0, puff.count);

        // Mud splatter clods kicking backward from treads
        this._bindPbrAttribs(P, cube);
        for (let m = 0; m < 3; m++) {
          const side = (m - 1) * 0.32;
          const mRad = 0.25 + p * 0.65;
          const mx = fx.wx - Math.cos(fx.yaw) * mRad - Math.sin(fx.yaw) * side;
          const mz = fx.wz + Math.sin(fx.yaw) * mRad - Math.cos(fx.yaw) * side;
          const my = Math.max(fx.wy - 0.32, fx.wy - 0.16 + 1.15 * p - 2.6 * p * p);
          const msz = (0.065 + (m % 2) * 0.025) * (1 - p * 0.5);
          const mMod = mat4TRS(mx, my, mz, p * 6 + m, p * 5, m, msz, msz, msz);
          mat4Mul(this.camera.vpMat, mMod, mvp);
          gl.uniformMatrix4fv(P.u.uModel, false, mMod);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          gl.uniform1f(P.u.uEmissive, 0.02);
          gl.uniform3f(P.u.uTint, 0.24, 0.19, 0.13);
          gl.drawArrays(gl.TRIANGLES, 0, cube.count);
        }
      } else if (fx.kind === 'mg_flak') {
        // Stage 3: Enemy tank firing glowing anti-drone MG tracers upward toward incoming FPV cam!
        this._bindPbrAttribs(P, cube);
        const mx = fx.sx + (fx.tx - fx.sx) * p;
        const my = fx.sy + (fx.ty - fx.sy) * p;
        const mz = fx.sz + (fx.tz - fx.sz) * p;
        const yaw = Math.atan2(-(fx.tz - fx.sz), fx.tx - fx.sx);
        const mod = mat4TRS(mx, my, mz, 0, yaw, 0.35, 0.52, 0.045, 0.045);
        mat4Mul(this.camera.vpMat, mod, mvp);
        gl.uniformMatrix4fv(P.u.uModel, false, mod);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        gl.uniform1f(P.u.uEmissive, 1.0);
        gl.uniform3f(P.u.uTint, 1.0, 0.84, 0.28);
        gl.drawArrays(gl.TRIANGLES, 0, cube.count);
      } else if (fx.kind === 'ew_spark') {
        // Stage 3: Violet electromagnetic sparks arcing when EW dome jams a radio FPV drone!
        this._bindPbrAttribs(P, cube);
        for (let k = 0; k < 10; k++) {
          const a = (k / 10) * Math.PI * 2 + p * 4.5;
          const r = 0.25 + p * 1.45;
          const sx = fx.wx + Math.cos(a) * r;
          const sy = fx.wy + Math.sin(k * 2.1 + p * 8) * 0.55;
          const sz = fx.wz + Math.sin(a) * r;
          const szB = (0.14 + (k % 2) * 0.08) * (1 - p);
          const mod = mat4TRS(sx, sy, sz, p * 9 + k, a, k, szB * 2.4, szB * 0.45, szB * 0.45);
          mat4Mul(this.camera.vpMat, mod, mvp);
          gl.uniformMatrix4fv(P.u.uModel, false, mod);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          gl.uniform1f(P.u.uEmissive, 1.0);
          gl.uniform3f(P.u.uTint, 0.85, 0.35, 1.0);
          gl.drawArrays(gl.TRIANGLES, 0, cube.count);
        }
      } else if (fx.kind === 'era_bricks') {
        // Stage 3: Kontakt-5 3D ERA armor bricks violently blowing outward in Slow-Motion!
        const brick = this.cache._map.get('prim:era_brick') || cube;
        this._bindPbrAttribs(P, brick);
        for (let k = 0; k < 12; k++) {
          const [cx, cy, cz] = tileToWorld3D(fx.gx, fx.gy, getElevation(state, fx.gx, fx.gy));
          const a = (k / 12) * Math.PI * 2 + 0.35;
          const rad = (0.42 + (k % 3) * 0.52) * p * 2.4;
          const vy = 3.2 + (k % 4) * 0.85;
          const py = Math.max(cy + 0.08, cy + 0.55 + vy * p - 4.8 * p * p);
          const sc = 1.15 * (1 - p * 0.25);
          const mod = mat4TRS(cx + Math.cos(a) * rad, py, cz + Math.sin(a) * rad, p * 8 + k, p * 11, p * 6 + k, sc, sc, sc);
          mat4Mul(this.camera.vpMat, mod, mvp);
          gl.uniformMatrix4fv(P.u.uModel, false, mod);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          gl.uniform1f(P.u.uEmissive, p < 0.28 ? 0.65 : 0.06);
          gl.uniform3f(P.u.uTint, p < 0.28 ? 1.0 : 0.78, p < 0.28 ? 0.62 : 0.72, p < 0.28 ? 0.24 : 0.65);
          gl.drawArrays(gl.TRIANGLES, 0, brick.count);
        }
      } else if (fx.kind === 'shock_ring') {
        // Stage 3: Expanding ground dust shockwave ring racing outward across terrain!
        const ring = this.cache._map.get('prim:shock_ring');
        if (ring) {
          const [cx, cy, cz] = tileToWorld3D(fx.gx, fx.gy, getElevation(state, fx.gx, fx.gy));
          this._bindPbrAttribs(P, ring);
          const sR = 0.55 + p * 3.85;
          const sY = (1 - p * 0.65) * 1.4;
          const mod = mat4TRS(cx, cy + 0.05, cz, 0, p * 0.8, 0, sR, sY, sR);
          mat4Mul(this.camera.vpMat, mod, mvp);
          gl.uniformMatrix4fv(P.u.uModel, false, mod);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          gl.depthMask(false);
          gl.uniform1f(P.u.uAlpha, clamp((1 - p) * 0.78, 0, 0.8));
          gl.uniform1f(P.u.uEmissive, p < 0.2 ? 0.75 : 0.14);
          gl.uniform3f(P.u.uTint, p < 0.2 ? 1.0 : 0.82, p < 0.2 ? 0.78 : 0.74, p < 0.2 ? 0.45 : 0.64);
          gl.drawArrays(gl.TRIANGLES, 0, ring.count);
          gl.depthMask(true);
          gl.disable(gl.BLEND);
          gl.uniform1f(P.u.uAlpha, 1.0);
        }
      } else if (fx.kind === 'explosion' || fx.kind === 'collapse') {
        const [cx, cy, cz] = tileToWorld3D(fx.gx, fx.gy, getElevation(state, fx.gx, fx.gy));

        // Real spinning 3D Tank Turret Pop-Off ("Танковый башнемёт") soaring 4.8m skyward!
        if (fx.turretCookoff) {
          this._bindPbrAttribs(P, turretDebris);
          const ty = Math.max(cy + 0.16, cy + 0.65 + 6.4 * p - 5.6 * p * p);
          const tx = cx + p * 1.15;
          const tz = cz + p * 0.72;
          const tMod = mat4TRS(tx, ty, tz, p * 6.5, p * 4.2, p * 8.1, 0.95, 0.95, 0.95);
          mat4Mul(this.camera.vpMat, tMod, mvp);
          gl.uniformMatrix4fv(P.u.uModel, false, tMod);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          gl.uniform1f(P.u.uEmissive, p < 0.35 ? 0.55 : 0.12);
          gl.uniform3f(P.u.uTint, 0.72, 0.58, 0.48);
          gl.drawArrays(gl.TRIANGLES, 0, turretDebris.count);
        }

        this._bindPbrAttribs(P, cube);
        const pieces = fx.turretCookoff ? 14 : fx.kind === 'collapse' ? 12 : 9;
        for (let k = 0; k < pieces; k++) {
          const a = (k / pieces) * Math.PI * 2 + 0.4;
          const rad = (0.35 + (k % 3) * 0.44) * (fx.scale || 1) * p;
          const vy = 2.6 + (k % 4) * 0.9;
          const py = Math.max(cy + 0.12, cy + 0.4 + vy * p - 4.4 * p * p);
          const sz = (0.18 + (k % 3) * 0.12) * (1 - p * 0.45);
          const mod = mat4TRS(cx + Math.cos(a) * rad, py, cz + Math.sin(a) * rad, p * 5 + k, p * 7, k, sz, sz, sz);
          mat4Mul(this.camera.vpMat, mod, mvp);
          gl.uniformMatrix4fv(P.u.uModel, false, mod);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          const isFire = fx.kind === 'explosion' && k < 5 && p < 0.65;
          gl.uniform1f(P.u.uEmissive, isFire ? 0.95 : 0.08);
          gl.uniform3fv(P.u.uTint, isFire ? [1.0, 0.56 - p * 0.4, 0.12] : fx.kind === 'collapse' ? [0.48, 0.46, 0.44] : [0.20, 0.19, 0.18]);
          gl.drawArrays(gl.TRIANGLES, 0, cube.count);
        }
      }
    }
    this._fx3d = alive;
    gl.uniform1f(P.u.uEmissive, 0.0);
    gl.uniform3f(P.u.uTint, 1, 1, 1);
  }

  _renderWeatherAndFires3D(state, dtMs, timeSec, P, mvp, isFlir) {
    const gl = this.gl;
    const cube = this.cache._map.get('prim:cube');
    if (!cube) return;

    this._bindPbrAttribs(P, cube);
    gl.uniform4f(P.u.uScar0, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar1, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar2, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar3, 0, 0, 0, 0);

    const cx = this.camera.targetX ?? 14;
    const cz = this.camera.targetZ ?? 14;

    // 1. 3D Falling Rain Streaks (fog_wind / mud_thaw) OR Swirling 3D Snowflakes (winter_frost)
    const w = state.weather || 'clear';
    if (!isFlir && (w === 'fog_wind' || w === 'mud_thaw' || w === 'winter_frost')) {
      const isSnow = w === 'winter_frost';
      const count = isSnow ? 48 : 52;
      gl.uniform1f(P.u.uEmissive, isSnow ? 0.72 : 0.45);
      gl.uniform3fv(P.u.uTint, isSnow ? [0.92, 0.96, 1.0] : [0.64, 0.74, 0.84]);
      for (let i = 0; i < count; i++) {
        const hx = ((i * 73.13) % 24) - 12;
        const hz = ((i * 41.77) % 24) - 12;
        const speed = isSnow ? 1.55 : 10.2;
        const hCycle = 11.0;
        const yPos = hCycle - ((timeSec * speed + i * 1.37) % hCycle);
        const driftX = isSnow ? Math.sin(timeSec * 1.4 + i) * 0.7 : -yPos * 0.14;
        const px = cx + hx + driftX;
        const pz = cz + hz + (isSnow ? Math.cos(timeSec * 1.1 + i) * 0.5 : 0);
        // Never draw thick rain streaks right in front of the low rooftop camera lens!
        const dCam = Math.hypot(px - this.camera.eyePos[0], yPos - this.camera.eyePos[1], pz - this.camera.eyePos[2]);
        if (dCam < 4.2) continue;
        const mod = isSnow
          ? mat4TRS(px, yPos, pz, timeSec + i, timeSec * 0.8, 0, 0.065, 0.065, 0.065)
          : mat4TRS(px, yPos, pz, 0, 0, 0.16, 0.013, 0.42, 0.013);
        mat4Mul(this.camera.vpMat, mod, mvp);
        gl.uniformMatrix4fv(P.u.uModel, false, mod);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        gl.drawArrays(gl.TRIANGLES, 0, cube.count);
      }
    }

    // 2. Drifting Frontline Ash Flakes & Glowing Orange Fire Embers Floating Through the Air!
    if (!isFlir) {
      for (let i = 0; i < 42; i++) {
        const isEmber = i % 3 === 0;
        const hx = ((i * 59.3) % 26) - 13;
        const hz = ((i * 37.9) % 26) - 13;
        const speed = isEmber ? 0.72 : 0.35;
        const py = 0.25 + ((timeSec * speed + i * 0.83) % 5.4);
        const px = cx + hx + Math.sin(timeSec * 0.85 + i * 1.7) * 0.9 + timeSec * 0.12 % 4.0 - 2.0;
        const pz = cz + hz + Math.cos(timeSec * 0.65 + i * 1.3) * 0.7;
        const sz = isEmber ? 0.042 : 0.055;
        const mod = mat4TRS(px, py, pz, timeSec * 2 + i, timeSec * 1.5, i, sz, sz * 0.5, sz);
        mat4Mul(this.camera.vpMat, mod, mvp);
        gl.uniformMatrix4fv(P.u.uModel, false, mod);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        gl.uniform1f(P.u.uEmissive, isEmber ? 1.0 : 0.15);
        gl.uniform3fv(P.u.uTint, isEmber ? [1.0, 0.54, 0.12] : [0.36, 0.34, 0.32]);
        gl.drawArrays(gl.TRIANGLES, 0, cube.count);
      }
    }

    // 3. Tall Billowing Volumetric 3D Smoke Columns Rising Above Burning Ruins, Damaged Rooms & Smokestacks!
    const puff = this.cache._map.get('prim:smoke_puff') || cube;
    this._bindPbrAttribs(P, puff);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    const maxCols = Math.min(this._fireAnchors.length, 10);
    for (let i = 0; i < maxCols; i++) {
      const fa = this._fireAnchors[i];
      if (!fa.smoke) continue;
      if (!frustumIntersectsSphere(this.camera.frustum, fa.x, fa.y + 1.8, fa.z, 3.2)) continue;
      for (let k = 0; k < 6; k++) {
        const phase = (timeSec * 0.32 + k * 0.166 + i * 0.17) % 1.0;
        const sy = fa.y + phase * 4.2;
        const windX = phase * 1.45 + Math.sin(timeSec * 1.1 + k + i) * 0.22;
        const windZ = phase * 0.62 + Math.cos(timeSec * 0.9 + k) * 0.18;
        const sz = 0.28 + phase * 0.82;
        const alpha = phase < 0.16 ? (phase / 0.16) * 0.82 : (1.0 - phase) * 0.82;
        const isFlameBase = phase < 0.14 && fa.intensity >= 0.4;
        const smMod = mat4TRS(fa.x + windX, sy, fa.z + windZ, phase * 1.4 + k, phase * 1.9 + i, k, sz, sz * 0.85, sz);
        mat4Mul(this.camera.vpMat, smMod, mvp);
        gl.uniformMatrix4fv(P.u.uModel, false, smMod);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        gl.uniform1f(P.u.uAlpha, alpha);
        gl.uniform1f(P.u.uEmissive, isFlameBase ? 1.0 : 0.04);
        gl.uniform3fv(P.u.uTint, isFlameBase ? [1.0, 0.50, 0.10] : [0.14, 0.15, 0.17]);
        gl.drawArrays(gl.TRIANGLES, 0, puff.count);
      }
    }
    gl.depthMask(true);
    gl.disable(gl.BLEND);
    gl.uniform1f(P.u.uAlpha, 1.0);
    gl.uniform1f(P.u.uEmissive, 0.0);
    gl.uniform3f(P.u.uTint, 1, 1, 1);
  }

  /**
   * Stage 2: Find active player supply arcs (HQ Bunker / Supply Truck -> nearest supplied frontline units).
   */
  _computeSupplyLinks(state) {
    const units = state.units || [];
    const hubs = [];
    const consumers = [];
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || !u.alive || u.team !== 'player' || u.embarkedInId != null) continue;
      if (u.typeId === 'hq_bunker' || u.typeId === 'supply_truck') {
        hubs.push(u);
      } else if (u.inSupply !== false) {
        consumers.push(u);
      }
    }
    if (!hubs.length || !consumers.length) return [];

    const links = [];
    for (let i = 0; i < consumers.length; i++) {
      const c = consumers[i];
      let bestHub = null;
      let bestD = Infinity;
      for (let h = 0; h < hubs.length; h++) {
        const d = Math.abs(c.x - hubs[h].x) + Math.abs(c.y - hubs[h].y);
        const maxR = hubs[h].typeId === 'hq_bunker' ? 7 : 5;
        if (d >= 2 && d <= maxR && d < bestD) {
          bestD = d;
          bestHub = hubs[h];
        }
      }
      if (bestHub) links.push({ src: bestHub, dst: c, dist: bestD });
    }
    // Prioritize low-ammo units first, then closest frontline squads (up to 5 active drone lines)
    links.sort((a, b) => {
      const aLow = a.dst.ammo != null && a.dst.maxAmmo ? a.dst.ammo / a.dst.maxAmmo : 1;
      const bLow = b.dst.ammo != null && b.dst.maxAmmo ? b.dst.ammo / b.dst.maxAmmo : 1;
      if (Math.abs(aLow - bLow) > 0.15) return aLow - bLow;
      return a.dist - b.dist;
    });
    return links.slice(0, 5);
  }

  /**
   * Stage 2 ("Живой тыл"): Persistent 3D mud track ruts, pulsing logistics beacons,
   * animated 3D cargo quadcopters ferrying wooden ammo crates along active supply arcs,
   * and dramatic ammo-crate drop bursts upon resupply!
   */
  _renderLivingLogistics3D(state, dtMs, timeSec, P, mvp, isFlir) {
    const gl = this.gl;
    const rutMesh = this.cache._map.get('prim:track_rut');
    const cargoDrone = this.cache._map.get('prim:cargo_drone');
    const crateMesh = this.cache._map.get('prim:ammo_crate');
    const cube = this.cache._map.get('prim:cube');

    gl.uniform4f(P.u.uScar0, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar1, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar2, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar3, 0, 0, 0, 0);

    // 1. Persistent 3D Muddy Tank/APC Track Ruts stamped into roads & soil
    if (rutMesh && this._trackRuts3D.length > 0) {
      this._bindPbrAttribs(P, rutMesh);
      gl.uniform1f(P.u.uEmissive, 0.0);
      gl.uniform3f(P.u.uTint, 0.85, 0.80, 0.76);
      for (let i = 0; i < this._trackRuts3D.length; i++) {
        const r = this._trackRuts3D[i];
        const eA = getElevation(state, r.ax, r.ay);
        const eB = getElevation(state, r.gx, r.gy);
        const [x0, y0, z0] = tileToWorld3D(r.ax, r.ay, eA);
        const [x1, y1, z1] = tileToWorld3D(r.gx, r.gy, eB);
        const mx = (x0 + x1) * 0.5;
        const my = (y0 + y1) * 0.5 + 0.018;
        const mz = (z0 + z1) * 0.5;
        if (!frustumIntersectsSphere(this.camera.frustum, mx, my, mz, 1.8)) continue;
        const rMod = mat4TRS(mx, my, mz, 0, r.yaw, 0, 1.0, 1.0, r.wide || 1.0);
        mat4Mul(this.camera.vpMat, rMod, mvp);
        gl.uniformMatrix4fv(P.u.uModel, false, rMod);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        gl.drawArrays(gl.TRIANGLES, 0, rutMesh.count);
      }
    }

    // 2. Animated 3D Logistics Cargo Quadcopters ferrying wooden ammo crates along active supply arcs!
    const links = this._computeSupplyLinks(state);
    if (cargoDrone && links.length > 0) {
      this._bindPbrAttribs(P, cargoDrone);
      for (let i = 0; i < links.length; i++) {
        const lnk = links[i];
        const [x0, y0, z0] = tileToWorld3D(lnk.src.x, lnk.src.y, getElevation(state, lnk.src.x, lnk.src.y));
        const [x1, y1, z1] = tileToWorld3D(lnk.dst.x, lnk.dst.y, getElevation(state, lnk.dst.x, lnk.dst.y));
        // Ping-pong shuttle flight (outbound loaded with ammo -> brief hover drop -> return trip)
        const cyc = (timeSec * 0.16 + i * 0.23) % 1.0;
        const goingOut = cyc < 0.55;
        const t = goingOut ? cyc / 0.55 : 1.0 - (cyc - 0.55) / 0.45;
        const dist = Math.hypot(x1 - x0, z1 - z0);
        const archH = Math.min(2.1, 0.65 + dist * 0.16);
        const px = x0 + (x1 - x0) * t;
        const pz = z0 + (z1 - z0) * t;
        const py = y0 + (y1 - y0) * t + 0.58 + Math.sin(t * Math.PI) * archH + Math.sin(timeSec * 7.5 + i) * 0.05;
        if (!frustumIntersectsSphere(this.camera.frustum, px, py, pz, 1.4)) continue;

        const dirX = goingOut ? x1 - x0 : x0 - x1;
        const dirZ = goingOut ? z1 - z0 : z0 - z1;
        const yaw = Math.atan2(-dirZ, dirX);
        const dMod = mat4TRS(px, py, pz, 0, yaw, -0.14, 0.92, 0.92, 0.92);
        mat4Mul(this.camera.vpMat, dMod, mvp);
        gl.uniformMatrix4fv(P.u.uModel, false, dMod);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        gl.uniform1f(P.u.uEmissive, isFlir ? 0.55 : 0.18);
        gl.uniform3fv(P.u.uTint, isFlir ? [0.92, 0.96, 1.0] : [0.94, 1.0, 0.95]);
        gl.drawArrays(gl.TRIANGLES, 0, cargoDrone.count);
      }
    }

    // 3. Pulsing Emerald Beacon Lights over friendly HQ Bunkers & Supply Trucks
    if (cube && !isFlir) {
      this._bindPbrAttribs(P, cube);
      const units = state.units || [];
      const pulse = 0.55 + 0.45 * Math.sin(timeSec * 4.5);
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (!u || !u.alive || u.team !== 'player') continue;
        if (u.typeId !== 'hq_bunker' && u.typeId !== 'supply_truck') continue;
        const [wx, wy, wz] = tileToWorld3D(u.x, u.y, getElevation(state, u.x, u.y));
        const bMod = mat4TRS(wx, wy + (u.typeId === 'hq_bunker' ? 1.52 : 1.05), wz, 0, timeSec * 1.8, 0, 0.10, 0.10, 0.10);
        mat4Mul(this.camera.vpMat, bMod, mvp);
        gl.uniformMatrix4fv(P.u.uModel, false, bMod);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        gl.uniform1f(P.u.uEmissive, 0.95);
        gl.uniform3f(P.u.uTint, 0.22 * pulse, 1.0 * pulse, 0.58 * pulse);
        gl.drawArrays(gl.TRIANGLES, 0, cube.count);
      }
    }

    // 4. Resupply 3D Ammo Crate Drop Bursts (when supply_truck replenishes a squad!)
    if (crateMesh && this._supplyBursts.length > 0) {
      this._bindPbrAttribs(P, crateMesh);
      const aliveBursts = [];
      for (let i = 0; i < this._supplyBursts.length; i++) {
        const sb = this._supplyBursts[i];
        sb.elapsed += dtMs;
        if (sb.elapsed >= sb.duration) continue;
        aliveBursts.push(sb);
        const p = clamp(sb.elapsed / sb.duration, 0, 1);
        const [cx, cy, cz] = tileToWorld3D(sb.gx, sb.gy, getElevation(state, sb.gx, sb.gy));
        // Drop smoothly from sky to ground in first 45%, then bounce & glow!
        const dropH = p < 0.45 ? (1.0 - p / 0.45) * 2.4 : Math.abs(Math.sin((p - 0.45) * Math.PI * 3.0)) * 0.22 * (1 - p);
        const sc = 1.1 * (p > 0.85 ? (1 - (p - 0.85) / 0.15) : 1.0);
        const cMod = mat4TRS(cx + 0.35, cy + 0.18 + dropH, cz + 0.28, 0, p * 2.4, 0, sc, sc, sc);
        mat4Mul(this.camera.vpMat, cMod, mvp);
        gl.uniformMatrix4fv(P.u.uModel, false, cMod);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        gl.uniform1f(P.u.uEmissive, 0.35 + (1 - p) * 0.45);
        gl.uniform3f(P.u.uTint, 0.72, 1.0, 0.78);
        gl.drawArrays(gl.TRIANGLES, 0, crateMesh.count);
      }
      this._supplyBursts = aliveBursts;
    }

    gl.uniform1f(P.u.uEmissive, 0.0);
    gl.uniform3f(P.u.uTint, 1, 1, 1);
  }
}

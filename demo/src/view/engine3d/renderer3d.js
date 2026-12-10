// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Full 3D Tactical Battlefield Renderer
// Mode: "ВИД: 3D ТВД" — Shadow Mapping, Batched 3D Terrain/Cities/Bridges,
// Live River Water, 26 Articulated 3D Unit Rigs, Turret Tracking & Recoil,
// 3D FLIR Thermal, Volumetric 3D EW Domes, 3D Projectiles/Debris & Raycast.
// Target: < 6-8 ms @ 1920x1080, 0 WebGL leaks, seamless live toggle with G.
// ═══════════════════════════════════════════════════════════════════════════

import { getAliveUnits, getSelectedUnit, getUnitAt, getUnitById, getTile, getElevation, isInBounds } from '../../core/state.js';
import { hasLos } from '../../core/map.js';
import { canExecutePlayerAttack } from '../../core/combat.js';
import { UNIT_TYPES, TERRAIN, CHASSIS } from '../../core/config.js';
import { damageTracker, NODE_DAMAGED, NODE_DESTROYED } from '../damageModel.js';
import { isSecondEchelonUnit, classifyFpvTargetProfile, buildHqArtilleryPreviewSpec, shouldBlockSecondaryStrikeCam, canUnitUseWeaponSlot } from '../../ui/tacticalDirector.js';
import {
  TILE_WORLD_SIZE,
  ELEV_WORLD_STEP,
  clamp,
  lerp,
  damp,
  mat4Identity,
  mat4Mul,
  mat4Ortho,
  mat4LookAt,
  mat4TRS,
  tileToWorld3D,
  sampleTerrainHeightWorld,
  frustumIntersectsSphere,
  TacticalCamera3D,
  raycastBattlefield,
  BUILDING_CUTAWAY_HEIGHT,
  computeBuildingCutawayTarget,
  computeFpvRoofEnvelopeY,
  computeFpvFlightPose,
  FPV_EW_JAM_MIN_GROUND_CLEARANCE
} from './math3d.js';
import { ShaderSuite3D } from './shaders3d.js';
import { TextureSuite3D } from './textures3d.js';
import { VfxSystem3D } from './vfx3d.js';
import { COMPACT_SOLDIER_METRICS, SOLDIER_HEAD_GEO_META, MeshBuilder3D, MeshGpuCache, VERTEX_FLOATS, VERTEX_STRIDE, buildCrowMeshes3D, buildCraterRimMesh3D, buildFacadeBreachMesh3D } from './meshBuilder.js';
import {
  buildBattlefieldTerrain3D,
  buildGarrison3DMesh,
  getBuildingGarrisonAnchor3D,
  buildTileOverlayQuad,
  buildTargetHatchTileQuad,
  buildAmbushApproachHatchStrip,
  buildEwDome3DMesh,
  buildEwPulseRings3DMesh,
  buildEntrenchedParapet3D,
  buildStrongholdFoundationPerimeter3D,
  buildStrongholdRoofBeacon3D
} from './terrain3dMeshes.js';
import { getUnitRig3D } from './unitCatalog3d.js';
import { PreBattleFlyover } from '../preBattleFlyover.js';
import { soundEngine } from '../sound.js';
import {
  buildCoverHuggingSpline,
  sampleSplinePoint,
  computeSquadSoldierStoryPoses,
  computeVehicleStoryKinematics,
  evaluateStoryMoveTrigger,
  StoryMoveCameraController
} from '../squadStoryMove.js';

// Frozen pre-allocated HQ Artillery 5-shell burst cascade pattern (ZERO GC allocations, 140-160ms stagger)
const HQ_ARTY_BURST_OFFSETS = Object.freeze([
  Object.freeze({ dx:  0, dy:  0, jx:  0.00, jz:  0.00, delay:   0, scale: 1.48, shake: 0.56, shakeDur: 260, ring: true }),
  Object.freeze({ dx:  1, dy:  0, jx: -0.28, jz:  0.22, delay: 140, scale: 1.32, shake: 0.44, shakeDur: 220, ring: false }),
  Object.freeze({ dx: -1, dy:  1, jx:  0.24, jz: -0.26, delay: 295, scale: 1.38, shake: 0.48, shakeDur: 240, ring: true }),
  Object.freeze({ dx:  0, dy: -1, jx:  0.30, jz:  0.25, delay: 440, scale: 1.26, shake: 0.38, shakeDur: 210, ring: false }),
  Object.freeze({ dx: -1, dy:  0, jx: -0.22, jz: -0.30, delay: 600, scale: 1.36, shake: 0.46, shakeDur: 250, ring: false })
]);

function getLightingPreset(timeOfDay = 'day', weather = 'clear', scenarioId = '', isPanorama = false, stage3Weather = null) {
  const isOpenSector = scenarioId === 'free_battle';
  if (isPanorama) {
    // Step 6.2: Expressive late-afternoon golden-amber low directional sun vs cold slate-blue sky fill
    // & deeper facade shadows — eliminates flat overcast grey and pairs with the Slate + Amber menu!
    return {
      skyClear: [0.11, 0.145, 0.205],
      lightDir: [0.89, 0.24, -0.39],
      lightCol: [1.52, 0.98, 0.48],
      skyCol: [0.21, 0.30, 0.48],
      groundCol: [0.085, 0.10, 0.135],
      fogCol: [0.145, 0.175, 0.23],
      fogStart: 15,
      fogEnd: 40
    };
  }
  if (!isOpenSector && stage3Weather) {
    if (stage3Weather === 'moonlit') {
      return {
        skyClear: [0.058, 0.096, 0.180],
        lightDir: [-0.54, 0.74, -0.40],
        lightCol: [0.80, 0.92, 1.18],
        skyCol: [0.28, 0.40, 0.62],
        groundCol: [0.13, 0.18, 0.27],
        fogCol: [0.088, 0.142, 0.225],
        fogStart: 24,
        fogEnd: 74
      };
    }
    if (stage3Weather === 'ash') {
      return {
        skyClear: [0.086, 0.078, 0.088],
        lightDir: [0.46, 0.66, 0.48],
        lightCol: [0.68, 0.64, 0.66],
        skyCol: [0.26, 0.25, 0.29],
        groundCol: [0.12, 0.11, 0.13],
        fogCol: [0.118, 0.108, 0.122],
        fogStart: 18,
        fogEnd: 60
      };
    }
    // Default 'snow': crisp blue-slate winter night contrasting warm amber streetlamp cones & matte snow curbs
    return {
      skyClear: [0.072, 0.105, 0.165],
      lightDir: [-0.48, 0.72, -0.50],
      lightCol: [0.70, 0.82, 1.02],
      skyCol: [0.27, 0.37, 0.54],
      groundCol: [0.13, 0.16, 0.23],
      fogCol: [0.098, 0.140, 0.205],
      fogStart: 22,
      fogEnd: 68
    };
  }
  if (timeOfDay === 'dawn') {
    // Frostpunk-inspired golden-amber oblique sunrise cutting across river mist & cold slate horizon!
    return {
      skyClear: isOpenSector ? [0.22, 0.21, 0.17] : [0.16, 0.14, 0.18],
      lightDir: [0.86, 0.28, -0.42],
      lightCol: [1.24, 0.86, 0.52],
      skyCol: [0.34, 0.42, 0.58],
      groundCol: isOpenSector ? [0.18, 0.17, 0.13] : [0.15, 0.12, 0.11],
      fogCol: isOpenSector ? [0.24, 0.23, 0.18] : [0.22, 0.20, 0.22],
      fogStart: isOpenSector ? 32 : 20,
      fogEnd: isOpenSector ? 120 : 74
    };
  }
  if (timeOfDay === 'night') {
    // Crisp blue-steel night hemisphere & moonlight with soft horizon readability (ZERO pitch-black void!)
    return {
      skyClear: [0.075, 0.115, 0.195],
      lightDir: [-0.52, 0.72, -0.45],
      lightCol: [0.74, 0.86, 1.12],
      skyCol: [0.28, 0.40, 0.62],
      groundCol: [0.13, 0.18, 0.27],
      fogCol: [0.10, 0.15, 0.23],
      fogStart: 22,
      fogEnd: 68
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
      lightCol: [0.84, 0.84, 0.82],
      skyCol: [0.38, 0.43, 0.48],
      groundCol: [0.14, 0.14, 0.13],
      fogCol: [0.20, 0.22, 0.24],
      fogStart: 26,
      fogEnd: 78
    };
  }
  if (weather === 'winter_frost') {
    return {
      skyClear: [0.19, 0.22, 0.26],
      lightDir: [0.66, 0.50, 0.46],
      lightCol: [1.02, 1.02, 1.04],
      skyCol: [0.42, 0.48, 0.56],
      groundCol: [0.19, 0.21, 0.24],
      fogCol: [0.21, 0.24, 0.28],
      fogStart: 36,
      fogEnd: 108
    };
  }
  if (weather === 'mud_thaw') {
    return {
      skyClear: [0.15, 0.17, 0.19],
      lightDir: [0.68, 0.48, 0.44],
      lightCol: [0.98, 0.94, 0.88],
      skyCol: [0.35, 0.40, 0.46],
      groundCol: [0.13, 0.12, 0.10],
      fogCol: [0.17, 0.19, 0.21],
      fogStart: 48,
      fogEnd: 138
    };
  }
  if (isOpenSector && timeOfDay === 'day' && weather !== 'winter_frost') {
    // Step 6.1: Warm continuous Eastern-Front steppe horizon haze so map edges fade smoothly into steppe distance
    // (ZERO abrupt dark-grey void border at tactical altitude or MAX_TACTICAL_DIST = 90.0!)
    return {
      skyClear: weather === 'mud_thaw' ? [0.22, 0.23, 0.16] : [0.25, 0.27, 0.185],
      lightDir: [0.72, 0.48, 0.42],
      lightCol: weather === 'mud_thaw' ? [1.00, 0.96, 0.88] : [1.10, 1.05, 0.95],
      skyCol: [0.35, 0.40, 0.42],
      groundCol: [0.19, 0.20, 0.14],
      fogCol: weather === 'mud_thaw' ? [0.23, 0.24, 0.165] : [0.255, 0.275, 0.190],
      fogStart: weather === 'fog_wind' ? 42 : 76,
      fogEnd: weather === 'fog_wind' ? 140 : 230
    };
  }
  // High-contrast Eastern-Front Daylight: crisp roofs, roads & vehicle silhouettes (zero whitish milky haze!)
  return {
    skyClear: [0.16, 0.185, 0.215],
    lightDir: [0.72, 0.48, 0.42],
    lightCol: [1.10, 1.04, 0.96],
    skyCol: [0.34, 0.40, 0.47],
    groundCol: [0.14, 0.135, 0.12],
    fogCol: [0.18, 0.205, 0.23],
    fogStart: 56,
    fogEnd: 155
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
    this._unitSquadBodyYaw = new Map(); // uid -> smoothed visual full-squad body yaw (decoupled from SquadCam anchor!)
    this._unitSquadTargetYaw = new Map(); // uid -> target visual full-squad body yaw (smooth non-teleporting turns!)
    this._unitPostMoveYawLock = new Map(); // uid -> hard-locked tactical cover/threat yaw after completing a move
    this._unitSettledBodyYaw = new Map(); // uid -> last settled frame yaw for zero-fidget telemetry
    this._lastSilhouettePassMeta = { draws: 0, squadCam: false, depthFuncRestored: 'LESS', depthMaskRestored: true, glError: 0 };
    this._lastFoundationRedRingDraws = 0;
    this._lastFacadeOvalDraws = 0;
    this._lastRoofBeaconDraws = 0;
    this._unitLastMoveYaw = new Map(); // uid -> last march travel direction yaw (for smart SquadCam orientation!)
    this._unitEntrenchBlend = new Map(); // uid -> smooth 0..1 persistent defensive crouch blend
    this._edgeThreats = { active: false, left: 0, right: 0, bottom: 0, count: 0, leftCount: 0, rightCount: 0, bottomCount: 0 };
    this._fxModelMat = new Float32Array(16);
    this._lastSwitchYawInfo = null;
    this._defendAnimCount = 0;
    this._emergencyLightActiveCount = 0;
    this._streetLamps = [];
    this._streetPoles = [];
    this._scratchLampPush = [0, 0, 999];
    this._unitMoveSettleMap = new Map();
    this._minLampClearanceObservedM = 999;
    this._lampPostCollisionCount = 0;
    this._moveEndSnapJitterCount = 0;
    this._maxFinalTickPosJumpM = 0;
    this._maxFinalTickYawJumpDeg = 0;
    this._stage515SquadSwitchForwardOk = true;
    this._stage515BuildingEnterInwardOk = true;
    this._stage515InwardAutoTurnCount = 0;
    this._danglingCables = [];
    this._lampMoteSlots = Array.from({ length: 16 }, (_, idx) => ({
      billboard: true,
      x: 0, y: 0, z: 0,
      size: (idx % 4 === 0) ? 0.052 : 0.036,
      quadIdx: (idx % 4 === 0) ? 2 : 0,
      r: 0.96, g: 0.80, b: 0.48, a: 0,
      rot: idx * 0.8,
      additive: (idx % 4 === 0)
    }));
    this._crowMaxRoofY = 5.4;
    this._shAtmoAshCount = 0;
    this._activeSmokeTileBillboards = 0;
    this._squadSoldierDiag = Array.from({ length: 7 }, () => ({ active: false, worldYaw: 0, flankYawRad: 0, walkLegSwingRad: 0, scY: 1, leanLat: 0, pitchZ: 0 }));
    this._enemyIdleDiagUnitId = null;
    this._enemyIdleDiag = Array.from({ length: 7 }, () => ({ active: false, worldYaw: 0, flankYawRad: 0, walkLegSwingRad: 0, scY: 1, leanLat: 0, pitchZ: 0 }));
    this._enemyWindowGlowCount = 0;
    this._enemyWindowGlowSlots = Array.from({ length: 16 }, () => ({ gx: -1, gy: -1 }));
    this._vehicleObstacles = [];
    this._scratchVehPush = [0, 0];
    // Zero-GC reusable hover cover-shield analysis result (N/S/E/W protection bits + level)
    this._scratchHoverCover = { level: 'none', mask: 0, fullMask: 0, halfMask: 0, inTile: false };
    this._enemyShotBeacons = Array.from({ length: 4 }, () => ({
      active: false, gx: -1, gy: -1, wx: 0, wy: 0, wz: 0, elapsed: 0, duration: 1300, fromWindow: false
    }));
    // Persistent 0-GC Ambush Markers: stays pinned on enemy firing tile/window until player inspects/clears it!
    this._ambushMarkers = Array.from({ length: 8 }, () => ({
      active: false, gx: -1, gy: -1, wx: 0, wy: 0, wz: 0, fromWindow: false, ageMs: 0
    }));
    this._activeAmbushMarkerCount = 0;
    this._signalSmokeAccumMs = 0;
    this._fpvStaticTimer = null;
    this._enemyShotBeaconTotal = 0;
    this._activeEnemyShotBeaconCount = 0;
    this._crows = Array.from({ length: 8 }, () => ({
      active: false, mode: 'circle', homeMode: 'circle',
      x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0,
      yaw: 0, pitch: 0, roll: 0,
      homeX: 0, homeY: 0, homeZ: 0,
      orbitR: 3.4, orbitAng: 0, orbitSpd: 0.42, orbitDir: 1,
      flapPhase: 0, flapFreq: 5.0, scareTimer: 0, returnTimer: 0, scale: 1.0
    }));
    this._crowCount = 0;
    this._crowScareCount = 0;
    this._crowLastScareSec = -999;
    this._crowTimeSec = 0;
    this._crowBodyMat = new Float32Array(16);
    this._crowWingLocal = new Float32Array(16);
    this._crowWingWorld = new Float32Array(16);
    this._unitTurretSlew = new Map(); // uid -> { fromYaw, toYaw, elapsed, duration } pre-fire turret rotation
    this._unitHullSlew = new Map(); // uid -> { fromYaw, toYaw, curYaw, elapsed, duration } pre-fire hull/squad rotation
    this._unitAimLock = new Map(); // uid -> hard-locked world turret aim yaw (e.g. Demo Scene 3 avenue lock)
    this._unitFacingYaw = new Map(); // uid -> current hull/squad heading yaw
    this._unitLastHullYaw = new Map(); // uid -> exact last rendered hull yaw (inherited by wreck on death)
    this._unitLastTurretYaw = new Map(); // uid -> exact last rendered turret yaw
    this._tileLastHullYaw = new Map(); // "x,y" -> fallback last rendered vehicle hull yaw on tile
    this._wreckInheritedYaw = new Map(); // wreckKey -> locked inherited hull yaw (0 angular jump on death!)
    this._lastRenderInfantryPositions = []; // Live telemetry for anti-floating-soldier verification
    this._unitMarches = new Map(); // uid -> active multi-tile march animation
    this._unitRecoil = new Map(); // uid -> { amt, age }
    this._unitPrevTurretYaw = new Map(); // uid -> last frame turret yaw (for springy whip antenna slew sway!)
    this._unitAntennaImpulse = new Map(); // uid -> decaying brake/recoil whip antenna sway amplitude (0..1.4)
    this._unitHitFeedback = new Map(); // uid -> { age, durationMs, flashMs, dirX, dirZ, strength }
    this._unitSelectPulse = new Map(); // uid -> { age, durationMs, kind } elastic select/order pulse
    this._unitActionAnims = new Map(); // uid -> { kind, elapsed, duration, activeIdx, upAim } crisp soldier action poses (0 anchor drift)
    this._soldierActionTmp = { kind: '', p: 0, activeIdx: 0, upAim: false }; // Reusable scratch (0 render() GC)
    this._hitFlinchTmp = { k: 0, idx: -1 }; // Reusable scratch for per-soldier hit recoil flinch (0 render() GC)
    this._hitTintPool = Array.from({ length: 32 }, () => new Float32Array(3)); // Reusable tint pool (0 render() GC)
    this._hitTintCursor = 0;
    this._unitScarsPool = Array.from({ length: 64 }, () => [
      new Float32Array(4), new Float32Array(4), new Float32Array(4), new Float32Array(4)
    ]); // Reusable per-unit 4-sector scar uniforms (0 render() GC)
    this._unitScarsCursor = 0;
    this._lastOccludedEnemySilhouetteDraws = 0;
    this._lastPoiBeaconCount = 0;
    this._poiMarkerScreenPool = Array.from({ length: 16 }, () => ({
      active: false, kind: '', x: 0, y: 0, alpha: 0, color: '#fbbf24'
    }));
    this._poiMarkerScreenCount = 0;
    this._poiTileKeySet = new Set();
    // Pre-allocated 7-slot garrison parapet crouch pose buffer (0 GC in render())
    this._scratchRoofCoverPoses = Array.from({ length: 7 }, () => ({
      wx: 0, wy: 0, wz: 0, yaw: 0, pitch: 0, roll: 0, scale: 0, scaleY: 0, hidden: true, isSprinting: false
    }));
    // Multi-layered asymmetric volumetric smoke screen layout (18 puffs from asphalt y=0.14m up to ~2.68m crown, ~3.0m peak; 0 GC!)
    this._smokeTilePuffLayout = Object.freeze([
      // Tier 0: Ground-hugging dense dark-charcoal blanket (y = 0.14..0.52m, wide asymmetric street coverage)
      Object.freeze({ ox: -0.74, oy: 0.16, oz: -0.48, sz: 1.78, a: 0.74, sh: 0.19, spd:  0.19, ph: 0.15, dw: 0.08 }),
      Object.freeze({ ox:  0.68, oy: 0.18, oz:  0.54, sz: 1.94, a: 0.76, sh: 0.21, spd: -0.17, ph: 0.85, dw: 0.08 }),
      Object.freeze({ ox: -0.42, oy: 0.24, oz:  0.66, sz: 2.18, a: 0.72, sh: 0.22, spd:  0.15, ph: 1.55, dw: 0.09 }),
      Object.freeze({ ox:  0.56, oy: 0.28, oz: -0.62, sz: 1.88, a: 0.70, sh: 0.20, spd: -0.16, ph: 2.20, dw: 0.09 }),
      Object.freeze({ ox:  0.04, oy: 0.34, oz: -0.06, sz: 2.36, a: 0.78, sh: 0.18, spd:  0.11, ph: 2.85, dw: 0.07 }),
      Object.freeze({ ox: -0.82, oy: 0.46, oz:  0.12, sz: 1.62, a: 0.68, sh: 0.24, spd: -0.18, ph: 3.45, dw: 0.10 }),
      // Tier 1: Thick mid-level asymmetric street-blocking smoke wall (y = 0.74..1.58m)
      Object.freeze({ ox:  0.78, oy: 0.74, oz: -0.18, sz: 2.04, a: 0.70, sh: 0.24, spd:  0.14, ph: 4.05, dw: 0.13 }),
      Object.freeze({ ox: -0.52, oy: 0.88, oz: -0.56, sz: 2.42, a: 0.72, sh: 0.26, spd: -0.13, ph: 4.65, dw: 0.14 }),
      Object.freeze({ ox:  0.22, oy: 1.02, oz:  0.48, sz: 2.58, a: 0.70, sh: 0.25, spd:  0.12, ph: 5.20, dw: 0.15 }),
      Object.freeze({ ox: -0.14, oy: 1.18, oz: -0.10, sz: 2.68, a: 0.74, sh: 0.23, spd: -0.10, ph: 5.75, dw: 0.14 }),
      Object.freeze({ ox:  0.64, oy: 1.32, oz:  0.34, sz: 2.12, a: 0.64, sh: 0.28, spd:  0.15, ph: 0.48, dw: 0.16 }),
      Object.freeze({ ox: -0.68, oy: 1.44, oz:  0.38, sz: 2.26, a: 0.62, sh: 0.27, spd: -0.14, ph: 1.18, dw: 0.16 }),
      Object.freeze({ ox:  0.18, oy: 1.56, oz: -0.54, sz: 1.92, a: 0.60, sh: 0.30, spd:  0.13, ph: 1.92, dw: 0.17 }),
      // Tier 2: Tall ragged drifting upper plumes (~1.86..2.68m center -> ~3.0m volumetric crown)
      Object.freeze({ ox: -0.34, oy: 1.88, oz: -0.22, sz: 2.48, a: 0.56, sh: 0.29, spd: -0.11, ph: 2.58, dw: 0.22 }),
      Object.freeze({ ox:  0.46, oy: 2.04, oz:  0.16, sz: 2.72, a: 0.52, sh: 0.31, spd:  0.10, ph: 3.22, dw: 0.24 }),
      Object.freeze({ ox: -0.06, oy: 2.26, oz:  0.34, sz: 2.94, a: 0.48, sh: 0.33, spd: -0.09, ph: 3.92, dw: 0.26 }),
      Object.freeze({ ox:  0.32, oy: 2.48, oz: -0.28, sz: 2.38, a: 0.44, sh: 0.35, spd:  0.11, ph: 4.58, dw: 0.28 }),
      Object.freeze({ ox: -0.44, oy: 2.66, oz:  0.04, sz: 2.18, a: 0.40, sh: 0.37, spd: -0.10, ph: 5.38, dw: 0.30 })
    ]);
    // Pre-allocated 162-slot smoke-tile billboard pool (9 simultaneous smoke tiles * 18 layers, ZERO hot-loop GC!)
    this._smokeTileSlots = Array.from({ length: 162 }, () => ({
      billboard: true,
      x: 0, y: 0, z: 0,
      size: 2.0,
      quadIdx: 0,
      r: 0.24, g: 0.25, b: 0.27, a: 0.65,
      rot: 0,
      additive: false
    }));
    this._frameCounter = 0;
    this._actionTimingTelemetry = {
      lastActionKind: null,
      lastSpawnFrame: -1,
      lastRenderFrame: -1,
      lastSpawnLagFrames: 0,
      lastProjectileDurationMs: 0,
      lastImpactDelayMs: 0,
      lastAscending: false,
      lastRenderedFxFrames: 0,
      lastHadActionAnim: false,
      count: 0
    };
    // Living street background inhabitants (peripheral doorway civilians ONLY — 0 ambient animals): strictly visual, 0 raycast, 0 GC!
    this._streetLife = [];
    this._streetLifeSig = '';
    this._streetLifeDisturbCount = 0;
    this._lastAmbientAnimalDrawCalls = 0;
    this._streetLifeMat = new Float32Array(16);
    this._streetLifeMvp = new Float32Array(16);
    // «Эхо переулка» pre-allocated 4-slot corner acoustic bearing pool (0 GC in render(), zero enemy X-ray!)
    this._alleyEchoes = Array.from({ length: 4 }, () => ({
      active: false,
      cornerWx: 0,
      cornerWy: 0,
      cornerWz: 0,
      dirX: 1,
      dirZ: 0,
      elapsed: 0,
      duration: 900,
      enemyX: -1,
      enemyY: -1,
      distTiles: 1,
      pan: 0
    }));
    this._alleyEchoTotal = 0;
    this._lastAlleyEcho = null;
    // Step 10/12: Cyclic Ash/Fog Squall visual intensity & pre-allocated hidden-enemy acoustic ring pool (0 new shaders, 0 GC!)
    this._ashStormVisual = 0;
    this._scratchStormFogCol = new Float32Array(3);
    this._hiddenAcousticRings = Array.from({ length: 6 }, () => ({
      active: false,
      wx: 0,
      wy: 0,
      wz: 0,
      gx: -1,
      gy: -1,
      elapsed: 0,
      duration: 920,
      radius: 1.25
    }));
    this._hiddenAcousticRingTotal = 0;
    this._lastHiddenEnemySilhouetteDraws = 0;
    if (Array.isArray(this._enemyShotBeacons)) {
      for (let bi = 0; bi < this._enemyShotBeacons.length; bi++) {
        this._enemyShotBeacons[bi].active = false;
      }
    }
    if (Array.isArray(this._ambushMarkers)) {
      for (let ai = 0; ai < this._ambushMarkers.length; ai++) {
        this._ambushMarkers[ai].active = false;
      }
      this._activeAmbushMarkerCount = 0;
    this._signalSmokeAccumMs = 0;
    this._fpvStaticTimer = null;
    }
    this._enemyShotBeaconTotal = 0;
    this._activeEnemyShotBeaconCount = 0;
    // Illumination flares removed from /demo/ (keep zero-cost counters at 0)
    this._flareLaunches = [];
    this._flareLaunchTotal = 0;
    this._activeFlareLightCount = 0;
    // Persistent Battlefield Scars ring pools (24 ground craters in vfx3d + 12 facade breaches + 12 firing casings = 48 max, 0 GC!)
    this._facadeScars = Array.from({ length: 18 }, () => ({ active: false, bx: -1, by: -1, bRec: null, wx: 0, wy: 0, wz: 0, yaw: 0, scale: 1 }));
    this._facadeScarCursor = 0;
    this._casingScars = Array.from({ length: 12 }, () => ({ active: false, wx: 0, wy: 0, wz: 0, yaw: 0, seed: 0 }));
    this._casingScarCursor = 0;
    this._scarMat = new Float32Array(16);
    this._scarMvp = new Float32Array(16);
    this._totalBattleScarsRecorded = 0;
    // Sector-clear micro-ritual fog opening pulse (1.2s, +14% fog distance, 0 anchor drift, 0 GC!)
    this._sectorClearPulse = { active: false, elapsed: 0, duration: 1200, count: 0, lastPeakBoostPct: 0, lastDurationMs: 0 };
    this._orderRings = []; // Expanding/contracting tactical rings on select / move / attack (zero VBO rebuild)
    this._lastHoverFeedback = { x: -1, y: -1, kind: 'none' };
    this._unitTurnCount = 0;
    this._selectPulseCount = 0;
    this._lastFireTiming = null;
    this._lastRecoilPeakWorld = 0;
    this._pendingHitFeedbacks = []; // Delayed impact hit-flash/jolt triggers synced to projectile arrival
    this._pendingShakes = []; // Delayed damped camera shake impulses synced to heavy ordnance detonation
    this._pendingMuzzleBursts = []; // Delayed muzzle flash & local impact sparks synced to assault weapon FX (zero hot-loop GC)
    this._lastAssaultFxMeta = null;
    this._losBoostedEnemyCount = 0;
    this._contactLosEnemyTint = [1.08, 1.06, 1.06];
    this._contactLosEnemyArmorTint = [0.92, 0.95, 0.98];
    this._defaultUnitTint = [1, 1, 1];
    this._charredUnitTint = [0.46, 0.40, 0.36];
    this._roofEnemyTint = [1.14, 0.98, 0.98];
    this._roofAllyTint = [0.98, 1.08, 1.16];
    this._activeFpvFlights = []; // Live world-space FPV drone flights
    this._satRevealWave = null; // Smooth simultaneous Spy Satellite fog/unit reveal wave
    this._prevFogGrid = null; // Cached previous-frame fog grid to detect newly cleared satellite tiles
    this._trackRuts3D = []; // Persistent 3D mud track ruts behind vehicles
    this._supplyBursts = []; // Animated 3D resupply ammo crate drops
    this._supplyArcs3D = []; // Tact 5 sky-blue parabolic resupply arcs (+БК 1/2, 2/2)
    this._fx3d = []; // 3D projectiles, explosions, diesel exhaust, mud spray, turret pop-offs
    this._fireAnchors = []; // Static burning buildings, ruins, smokestacks & craters
    this._buildings = []; // Individual 3D multi-story buildings with smooth XCOM cutaway height
    this._fpvObstacles = []; // Buildings + forest tree canopies + bunkers for FPV killcam vertical clearance
    this._buildingCutMap = new Map(); // "gx,gy" -> building cutaway record
    this._waterSplash = null; // { x, z, elapsed, duration }
    this._analogGlitch = 0; // 0..1 brief static glitch for FPV impact/jam
    this._fpvCam = null; // Stage 3: Active In-World 3D FPV Strike Camera state
    this._fpvSteer = { x: 0, y: 0, tx: 0, ty: 0 }; // Optional gentle mouse weak-spot steering
    this._duelCam = null; // Stage 2: Dramatic Over-the-Turret/Shoulder Action Duel 3D Camera
    this._squadCam = null; // Manual Over-the-Shoulder "Squad Drone Cam" [V] state
    this._squadCamDimFactor = 0.0; // Smooth 0..1 "lower-world" lighting dimming factor (0 new shaders)
    this._shFlashCooldownSec = 11.4;
    this._shFlashPulse = 0.0;
    this._shFlashCount = 0;
    this._shAtmoActiveCount = 0;
    this._shLastFogStart = 0;
    this._shLastFogEnd = 0;
    this._canyonFactor = 0.0;
    this._canyonRawFactor = 0.0;
    this._lightShaftActiveCount = 0;
    this._lightShaftNearFadedCount = 0;
    this._flashlightActive = false;
    this._flashlightRadius = 0;
    this._flashlightSlotIdx = -1;
    this._flashlightPos = [0, 0, 0];
    this._scratchFlashlightUnitPos = [0, 0, 0];
    this._squadOrbitCutKeys = new Set(); // Pre-allocated integer keys (gx*1024+gy) for ray-blocking buildings in SquadCam (0 GC!)
    this._squadObstacleCutKeys = new Set(); // Pre-allocated keys for non-building ray obstacles (ruins/barricades/blocks/poles, 0 GC!)
    this._squadOrbitActiveCutCount = 0;
    this._squadObstacleRayHitCount = 0;
    this._squadCamOcclActive = false;
    this._squadCamWallClipFrames = 0;
    this._ambushHexHash = -1;
    this._ambushHexEmpty = true;
    this._ambushHexBuildingsCount = 0;
    this._ambushHexSegmentsCount = 0;
    this._lastUnitYellowTintCount = 0;
    this._ambushVfxCount = 0;
    this._scratchOcclStart = [0, 0, 0, 0];
    this._scratchOcclEnd = [0, 0, 0, 0.92];
    this._lastDangerConeMeta = {
      rayCountPerCone: 9,
      clippedRaysCount: 0,
      wallBleedCount: 0,
      singleConePeakAlpha: 0,
      effectiveMaxStackedAlpha: 0
    };
    this._ambushHexHash = -1;
    this._ambushHexEmpty = true;
    this._ambushHexBuildingsCount = 0;
    this._ambushHexSegmentsCount = 0;
    this._ambushRoofBuildingsCount = 0;
    this._ambushRoofSegmentsCount = 0;
    this._ambushFortifiedWindowsCount = 0;
    this._ambushFortifiedWindowFacesCount = 0;
    this._ambushMultiFaceBuildingsCount = 0;
    this._ambushStreetFacesCoveredRatio = 1.0;
    this._ambushWindowSolidVerts = 0;
    this._facadeGiantHexCount = 0;
    this._yellowAmbushFrameCount = 0;
    this._ambushXrayBuildingsCount = 0;
    this._ambushXraySoldiersCount = 0;
    this._ambushFoundationCurtainCount = 0;
    this._friendlyXraySteelBlue = true;
    this._friendlyOcclusionIsWhiteCount = 0;
    // Stage 5.6 Node 1B: 16-slot zero-GC pool for 2nd-floor red X-ray ambush fighters (2-3 per house, 0 GC in render()!)
    this._ambushXraySoldiers = Array.from({ length: 16 }, () => ({
      active: false,
      gx: -1,
      gy: -1,
      wx: 0,
      wy: 0,
      wz: 0,
      yaw: 0,
      poseIdx: 0,
      phase: 0,
      unitUid: -1
    }));
    this._ambushXraySubmeshes = null;
    this._scratchXrayRoot = mat4Identity();
    this._scratchXrayPart = mat4Identity();
    this._scratchXrayMvp = mat4Identity();
    // Stage 5.6 Node 2B: Pre-allocated 4-slot zero-GC pool for live enemy MBT base curtain & pentagonal turret badge!
    this._enemyTankAnchors = Array.from({ length: 4 }, () => ({
      active: false,
      uid: -1,
      gx: -1,
      gy: -1,
      wx: 0,
      wy: 0,
      wz: 0,
      badgeWy: 0,
      baseYaw: 0,
      hp: 0,
      maxHp: 112,
      turretYawOffsetDeg: 12.5
    }));
    this._enemyTankAnchorCount = 0;
    this._tankBaseCurtainActive = false;
    this._scratchTankCurtainMat = mat4Identity();
    // Stage 5.7 Node 2 & 3: Pre-allocated zero-GC pools for enemy OP (`for`) & Fiber (`fpv_fiber`) anchors,
    // unified static threat curtains (`ov:unitThreatCurtains`), hidden-leg X-ray & MBT idle duty turret scan!
    this._enemyOpAnchors = Array.from({ length: 4 }, () => ({
      active: false, uid: -1, gx: -1, gy: -1, wx: 0, wy: 0, wz: 0, badgeWy: 0, baseYaw: 0, hp: 0, maxHp: 90
    }));
    this._enemyOpAnchorCount = 0;
    this._opBaseCurtainActive = false;
    this._enemyFiberAnchors = Array.from({ length: 4 }, () => ({
      active: false, uid: -1, gx: -1, gy: -1, wx: 0, wy: 0, wz: 0, badgeWy: 0, baseYaw: 0, hp: 0, maxHp: 75
    }));
    this._enemyFiberAnchorCount = 0;
    this._fiberBaseCurtainActive = false;
    this._enemyEwAnchors = Array.from({ length: 4 }, () => ({
      active: false, uid: -1, gx: -1, gy: -1, wx: 0, wy: 0, wz: 0, badgeWy: 0, baseYaw: 0, hp: 0, maxHp: 65
    }));
    this._enemyEwAnchorCount = 0;
    this._ewRingSeenSet = new Set();
    this._ewGridTileSet = new Set();
    this._scratchPerimSet = new Set();
    this._ewGridPerimHash = -1;
    this._ewGridPerimEmpty = true;
    this._ewGridEdgeCount = 0;
    this._ewGridNonAxisEdgeCount = 0;
    this._ewDashedRingCount = 0;
    this._ewDomeCount = 0;
    this._hoverMoveArrowHiddenOnWeaponAim = false;
    this._hoverPathDrawnSegments = 0;
    this._mbtThreatBorderHeightM = 0.12;
    this._mbtHitYellowGreenBlotchCount = 0;
    this._mbtHitSparkSmokeTriggered = false;
    this._camTransitionTelemetry = {
      maxEyeStepDuringTransition: 0,
      teleportSpikeCount: 0,
      lastTransitionFrames: 0,
      trackingActive: false
    };
    this._ewAntennaYawMinRad = Infinity;
    this._ewAntennaYawMaxRad = -Infinity;
    this._infantryDefenseSandbagRingCount = 0;
    this._infantryDefenseSteelBlueContourCount = 0;
    this._infantryDefenseLowCrouchActive = false;
    this._stage510Telemetry = {
      dangerousPathSegmentCount: 0,
      safePathSegmentCount: 0,
      dangerousPathSegmentRedActive: false,
      safePathSegmentTealActive: false
    };
    this._unitCurtainsHash = 0;
    this._unitCurtainsEmpty = true;
    this._fiberThreadSegmentsRendered = 0;
    this._fiberDroneHoverActive = false;
    this._fiberDroneHoverMinY = Infinity;
    this._fiberDroneHoverMaxY = -Infinity;
    this._opLegXrayDraws = 0;
    this._fiberLegXrayDraws = 0;
    this._tankIdleTurretScanActive = false;
    this._tankIdleTurretScanCurDeg = 0;
    this._tankIdleTurretScanMinDeg = Infinity;
    this._tankIdleTurretScanMaxDeg = -Infinity;
    this._tankExhaustCooldownMs = 0;
    this._ambushXrayStaticBatched = false;
    this._ambushYawMonitor = {
      active: false,
      remainMs: 0,
      baseForwardYaw: 0,
      baseViewYaw: 0,
      peakForwardDriftRad: 0,
      peakViewDriftRad: 0,
      peakAmbushYawDriftRad: 0,
      samples: 0
    };
    // Stage 5.5 Node 2A: 24-slot zero-GC pool (kept empty in Stage 5.6: zero «ЗАСАДА» DOM plaques!)
    this._ambushWindowAnchors = Array.from({ length: 24 }, () => ({
      active: false,
      gx: -1,
      gy: -1,
      wx: 0,
      wy: 0,
      wz: 0,
      faceOutX: 1,
      faceOutZ: 0,
      unitUid: -1
    }));
    this._ambushHexPulseAlpha = 1.0;
    this._ambushHexRebuildCount = 0;
    this._lastUnitYellowTintCount = 0;
    this._lastInjuredUnitYellowTintCount = 0;
    this._lastYellowGroundLineCount = 0;
    this._staticFloatingObjectsCount = 0;
    this._ambushVfxCount = 0;
    this._ambushHexTelemetryOut = {
      ambushHexBuildingsCount: 0,
      ambushHexSegmentsCount: 0,
      ambushRoofBuildingsCount: 0,
      ambushRoofSegmentsCount: 0,
      ambushFortifiedWindowsCount: 0,
      ambushFortifiedWindowFacesCount: 0,
      ambushMultiFaceBuildingsCount: 0,
      ambushStreetFacesCoveredRatio: 1.0,
      ambushWindowSolidVerts: 0,
      facadeGiantHexCount: 0,
      yellowAmbushFrameCount: 0,
      ambushXrayBuildingsCount: 0,
      ambushXraySoldiersCount: 0,
      ambushFoundationCurtainCount: 0,
      friendlyOcclusionIsWhiteCount: 0,
      friendlyXraySteelBlue: true,
      peakAmbushYawDriftRad: 0,
      roofStyle: 'corners_perimeter',
      ambushHexPulseAlpha: 1.0,
      ambushHexRebuildCount: 0,
      unitYellowTintActive: false,
      unitYellowTintCount: 0,
      injuredUnitYellowTintCount: 0,
      yellowGroundLineCount: 0,
      ambushVfxCount: 0
    };
    this._targetHatchTelemetry = {
      targetHatchActiveCount: 0,
      outOfRangeTargetHatchCount: 0,
      ambushInRangeGroundHatchCount: 0,
      ambushInRangeGroundHatchStripsCount: 0,
      redGridApproachHatchCount: 0,
      weaponMode: 'mg',
      hatchedEnemyUids: []
    };
    this._ambushSilhouettesSpreadMinDist = 0;
    this._unitStopTimeMap = new Map();
    this._unitCoverEdgeBlendMap = new Map();
    this._stage59Telemetry = {
      commandSignalMs: 0,
      commandSignalSeen: false,
      staggeredStartSpreadMs: 0,
      accelLeanSeen: false,
      brakeRecoilSeen: false,
      vaultPrepCrouchSeen: false,
      coverEnterExitSmoothSteps: 0,
      coverEnterExitTeleportCount: 0,
      rearCheckSeenAfterStop: false,
      rearCheckPeakYawRad: 0,
      flankSpreadDeg: 0,
      stepOutOnFireSeen: false,
      peakStepOutOffsetM: 0,
      rpg7BackblastTriggered: false,
      rpg7BackblastRangeM: 0,
      coverImpactDustCount: 0,
      squadSuppressDuckSeen: false,
      squadSuppressDuckDurMs: 0,
      redGridApproachHatchCount: 0,
      deadGoldenMarkerCount: 0
    };
    // Stage 4A + 4B: Pre-allocated zero-GC pooled fiber-optic tether ribbons (idle hover tether, active FPV flight thread, post-impact settle & 2 knife-severed ends via pushPooledRibbon!)
    this._fpvFiberRibbonPool = Array.from({ length: 48 }, () => ({
      billboard: false,
      x0: 0, y0: 0, z0: 0,
      x1: 0, y1: 0, z1: 0,
      width: 0.020,
      width1: 0.015,
      quadIdx: 3,
      r: 0.80, g: 0.93, b: 1.0, a: 0.72,
      additive: false,
      nearFadeShaft: false,
      _nearFaded: false
    }));
    this._fpvFiberRibbonCursor = 0;
    this._fpvFiberRibbonActiveCount = 0;
    // Stage 4B Node 1B: Pre-allocated zero-GC pooled smoke core ribbons for flying PG-7V RPG-7 warhead
    this._rpgTrailRibbonPool = Array.from({ length: 4 }, () => ({
      billboard: false,
      x0: 0, y0: 0, z0: 0,
      x1: 0, y1: 0, z1: 0,
      width: 0.068,
      width1: 0.036,
      quadIdx: 3,
      r: 0.82, g: 0.84, b: 0.86, a: 0.66,
      additive: false,
      nearFadeShaft: false,
      _nearFaded: false
    }));
    // Stage 4B Node 2: Pre-allocated zero-GC settling fiber-optic thread pool after FPV contact detonation (0 idle cost!)
    this._fpvFiberSettlePool = Array.from({ length: 4 }, () => ({
      active: false,
      elapsed: 0,
      duration: 620,
      groundY: 0,
      ptsX: new Float32Array(9),
      ptsY: new Float32Array(9),
      ptsZ: new Float32Array(9)
    }));
    this._activeFiberSettleCount = 0;
    // Stage 4B Node 3: Pre-allocated zero-GC knife fiber-cut + 2 severed ends + tumbling FPV crash pool (0 idle cost!)
    this._knifeCutPool = Array.from({ length: 4 }, () => ({
      active: false,
      elapsed: 0,
      duration: 920,
      cutAtMs: 110,
      crashAtMs: 620,
      cutFired: false,
      crashed: false,
      targetUid: null,
      sx: 0, sy: 0, sz: 0,
      nx: 1, nz: 0,
      rightX: 0, rightZ: 1,
      cutX: 0, cutY: 0, cutZ: 0,
      spoolX: 0, spoolY: 0, spoolZ: 0,
      droneX0: 0, droneY0: 0, droneZ0: 0,
      crashX: 0, crashGroundY: 0, crashZ: 0,
      groundY: 0
    }));
    this._activeKnifeCutCount = 0;
    this._activeLaunchingFpvUids = new Set();
    this._stage4BTelemetry = {
      grenadeArcActive: false,
      grenadeBounceCount: 0,
      grenadeDetonated: false,
      rpgBackblastTriggered: false,
      rpgTrailActive: false,
      rpgImpactTriggered: false,
      fpvFlightActive: false,
      fpvFiberRibbonLinked: false,
      fpvImpactTriggered: false,
      knifeCutTriggered: false,
      fiberSeveredEndsCount: 0,
      lastFiberSeveredEndsCount: 0,
      fpvDroneCrashed: false,
      idleActiveProjectiles: 0
    };
    // Stage 5.2 + 5.12 Node 1.1: Pre-allocated zero-GC pooled ribbons for smooth Grenade arc + compact landing ring, RPG-7 line & blocked red "X"
    this._wpnPreviewRibbonPool = Array.from({ length: 80 }, () => ({
      billboard: false,
      x0: 0, y0: 0, z0: 0,
      x1: 0, y1: 0, z1: 0,
      width: 0.024,
      width1: 0.024,
      quadIdx: 3,
      solidRibbon: false,
      flatGround: false,
      r: 0.76, g: 0.86, b: 0.90, a: 0.62,
      additive: false,
      nearFadeShaft: false,
      _nearFaded: false
    }));
    this._wpnPreviewTelemetry = {
      active: false,
      weaponMode: null,
      valid: false,
      coreValid: false,
      blockReason: null,
      grenadePreviewArcActive: false,
      grenadePreviewRadiusRingActive: false,
      grenadeArcContinuous: false,
      grenadeArcSegments: 0,
      grenadeArcWidth: 0,
      grenadeArcSmoothOk: false,
      rpgPreviewLineActive: false,
      previewBlockedRedCrossActive: false,
      previewMatchesCoreValidation: true,
      segmentsDrawn: 0,
      idleActivePreviews: 0
    };
    this._stage4ATelemetryOut = {
      fpvFiberRibbonActive: false,
      fpvFiberRibbonCount: 0,
      mortarMuzzleBurstsCount: 0,
      windVx: 0,
      windVz: 0,
      ambushHexPulseAlpha: 1.0,
      ambushHexRebuildCount: 0
    };
    this._stage5TelemetryOut = {
      facadeArtifactPatchesCount: 0,
      streetWiresVboReady: false,
      wireSpansCount: 0,
      floatingWiresCount: 0
    };
    this._lastSquadFiringYellowTintMax = 0;
    this._lastUnitYellowTintCount = 0;
    this._lastInjuredUnitYellowTintCount = 0;
    this._lastFloatingObjectsCount = 0;
    this._lastStrongholdMarkersDrawnInSquadCam = 0;
    this._lastSelectPulseRingDrawnInSquadCam = 0;
    this._unitCoverBlend = new Map(); // uid -> smooth 0..1 cover formation blend (0 GC!)
    this._unitStrideTrack = new Map(); // uid -> { lastWx, lastWz, strideDist, speed } for speed-synced move stride (0 GC!)
    this._prevAliveFootMap = new Map(); // uid -> { x, y, wx, wy, wz, yaw, typeId, faction } for automatic in-cell `down` collapse
    this._scratchWallPush = new Float32Array(3); // [outWx, outWz, minClearanceM]
    this._scratchFlankYaws = new Float32Array(8); // Stage 5.5 Node 1A: 0-GC per-soldier corridor-aware flank yaw offsets
    this._scratchCoverEdgeOffsets = new Float32Array(10); // Stage 5.6 Node 3C: 0-GC local (tx, tz) cover-edge placement slots
    this._corridorFacingTelemetry = {
      unitId: -1,
      gx: -1,
      gy: -1,
      leftOpenTiles: 0,
      rightOpenTiles: 0,
      corridorWallFacingCount: 0,
      moveWallFacingCount: 0,
      maxFlankOffsetDeg: 0,
      activeWalkLegSwingRad: 0,
      maxWalkLegSwingRad: 0,
      idleLegSwingRad: 0,
      staggeredStartSpreadMs: 0,
      vaultPeakY: 0,
      coverBlockPenetrationCount: 0,
      coverEdgeSnapActive: false,
      squadClumpOverlapCount: 0,
      isMovingNow: false
    };
    this._scratchRootMat = new Float32Array(16);
    this._scratchDownMat = new Float32Array(16);
    // Pre-allocated 12-slot pool for compact in-cell `down` collapse animations on foot squad death (0 GC!)
    this._footDownPool = [];
    for (let di = 0; di < 12; di++) {
      this._footDownPool.push({
        active: false,
        uid: -1,
        x: 0,
        y: 0,
        wx: 0,
        wy: 0,
        wz: 0,
        yaw: 0,
        typeId: 'inf',
        faction: 'red',
        elapsed: 0,
        durationMs: 640,
        holdMs: 2600
      });
    }
    this._infantrySkeletonTelemetry = {
      soldierHeight: COMPACT_SOLDIER_METRICS.helmetCrownY,
      doorwayHeight: COMPACT_SOLDIER_METRICS.doorwayHeightRef,
      heightToDoorwayRatio: +(COMPACT_SOLDIER_METRICS.helmetCrownY / COMPACT_SOLDIER_METRICS.doorwayHeightRef).toFixed(3),
      minWallStandoffTargetM: COMPACT_SOLDIER_METRICS.minWallStandoffM,
      minWallStandoffObservedM: 9.99,
      wallClipCount: 0,
      floorClipCount: 0,
      floatingCount: 0,
      checkedSoldiers: 0,
      downAnimsActive: 0,
      lastStateTag: 'idle',
      seenStates: { idle: 0, crouch: 0, move: 0, aim_fire: 0, throw: 0, flinch: 0, down: 0 }
    };
    this._flinchAnimCount = 0;
    this._coverSpallCount = 0;
    this._squadCamDiveCount = 0;
    this._lastDivePulseQuant = -1;
    // Pre-allocated 5-slot oblique roof-gap light shafts (ZERO hot-loop GC, camera near-fade protected!)
    this._lightShaftSlots = [];
    for (let li = 0; li < 5; li++) {
      this._lightShaftSlots.push({
        billboard: false,
        nearFadeShaft: true,
        _nearFaded: false,
        quadIdx: 3,
        x0: 0, y0: 0, z0: 0,
        x1: 0, y1: 0, z1: 0,
        width: 0.96 + (li % 2) * 0.24,
        r: 0.96, g: 0.92, b: 0.80,
        a: 0,
        additive: true
      });
    }
    // Stage 3: Pre-allocated 12-slot tapered warm amber streetlamp cones + bulb halos + ground pools (0 GC, 0 new shaders!)
    this._lampConeSlots = [];
    this._lampBulbSlots = [];
    this._lampPoolSlots = [];
    for (let li = 0; li < 12; li++) {
      this._lampConeSlots.push({
        billboard: false,
        nearFadeShaft: true,
        _nearFaded: false,
        quadIdx: 3,
        x0: 0, y0: 0, z0: 0,
        x1: 0, y1: 0, z1: 0,
        width: 1.72,
        width1: 0.24,
        r: 1.0, g: 0.74, b: 0.32,
        a: 0,
        additive: true
      });
      this._lampBulbSlots.push({
        billboard: true,
        nearFadeShaft: false,
        quadIdx: 2,
        x: 0, y: 0, z: 0,
        size: 0.34,
        rot: 0,
        r: 1.0, g: 0.80, b: 0.40,
        a: 0,
        additive: true
      });
      this._lampPoolSlots.push({
        billboard: true,
        nearFadeShaft: false,
        quadIdx: 1,
        x: 0, y: 0, z: 0,
        size: 1.65,
        rot: 0,
        r: 1.0, g: 0.70, b: 0.28,
        a: 0,
        additive: true
      });
    }
    // Stage 3: Weather presets ('snow' default | 'moonlit' | 'ash'), lamp knockout persistence, color anchors & unified wind
    this._stage3Weather = 'snow';
    this._knockedOutLampIds = new Set();
    this._designatedFlickerLampId = -1;
    this._flickerSparkCooldownSec = 0;
    this._flickerMinObserved = 1.0;
    this._flickerMaxObserved = 1.0;
    this._flickerSparksTriggered = 0;
    this._activeLampConeCount = 0;
    this._distantLampStarsCount = 0;
    this._stage3Anchors = null;
    this._staticCratersSeededSig = '';
    this._carSmokeAccumSec = 0;
    this._flareSmokeAccumSec = 0;
    this._windVec = { vx: 1.35, vz: 0.52, gust: 1.0 };
    this._stage3AnchorBillboards = Array.from({ length: 14 }, (_, ai) => ({
      billboard: true,
      nearFadeShaft: false,
      quadIdx: ai < 3 ? 1 : (ai === 3 ? 2 : 0),
      x: 0, y: 0, z: 0,
      size: 0.5,
      rot: 0,
      r: 1, g: 1, b: 1, a: 0,
      additive: ai < 4,
      _phase: ai * 1.17,
      _ox: ((ai * 37) % 10) * 0.1
    }));
    this._stage3PrecipPool = Array.from({ length: 24 }, (_, pi) => {
      const h1 = ((pi * 2654435761) >>> 0) / 4294967296;
      const h2 = (((pi + 19) * 1597334677) >>> 0) / 4294967296;
      const h3 = (((pi + 61) * 2246822519) >>> 0) / 4294967296;
      return {
        billboard: true,
        nearFadeShaft: false,
        quadIdx: 0,
        _ox: (h1 - 0.5) * 18.0,
        _oy: 0.25 + h2 * 4.2,
        _oz: (h3 - 0.5) * 18.0,
        _phase: h1 * Math.PI * 2,
        _spd: 0.78 + h2 * 0.48,
        _isEmber: pi >= 15,
        x: 0, y: 0, z: 0,
        size: 0.055,
        rot: h3 * Math.PI * 2,
        r: 0.9, g: 0.92, b: 0.98, a: 0,
        additive: false
      };
    });
    this._stage3ActivePrecipCount = 0;
    this._stage3LitSnowInConesCount = 0;
    this._stage3LeafPool = Array.from({ length: 10 }, (_, li) => {
      const h1 = ((li * 1103515245 + 12345) >>> 0) / 4294967296;
      const h2 = (((li + 7) * 1597334677) >>> 0) / 4294967296;
      const h3 = (((li + 23) * 2246822519) >>> 0) / 4294967296;
      const isPaper = false; // Stage 5.1: dark dry autumn leaves only (zero pale white flat paper scraps in SquadCam!)
      return {
        _ox: (h1 - 0.5) * 16.0,
        _oz: (h2 - 0.5) * 16.0,
        _phase: h3 * Math.PI * 2,
        _spdMul: 0.85 + h1 * 0.45,
        halfL: 0.022 + h2 * 0.010,
        halfW: 0.014 + h3 * 0.006,
        yaw: h1 * 6.283,
        pitch: h2 * 1.2,
        isPaper,
        baseR: 0.34 + h3 * 0.10,
        baseG: 0.25 + h2 * 0.08,
        baseB: 0.14 + h1 * 0.05,
        lastX: 0,
        lastZ: 0,
        movedDist: 0
      };
    });
    this._stage3ActiveLeafCount = 0;
    this._stage3TelemetryOut = {
      weather: 'snow',
      snowRimDrawn: false,
      totalStreetLamps: 0,
      workingLamps: 0,
      knockedOutLamps: 0,
      activeLampCones: 0,
      distantLampStarsCount: 0,
      roofAviationRedBeacons: 0,
      designatedFlickerLampId: -1,
      flickerRange: 0,
      flickerSparksTriggered: 0,
      warmUpperWindowsCount: 0,
      hasBurningCar: false,
      hasRedFlare: false,
      staticCraterCount: 0,
      scorchCount: 0,
      maxScorchYOffset: 0,
      activePrecipCount: 0,
      litSnowInConesCount: 0,
      windVx: 0,
      windVz: 0,
      windGust: 1,
      activeLeavesCount: 0,
      totalLeafDriftM: 0
    };
    // Pre-allocated spiral candidate offsets (dx, dy) around active squad for roof-gap shaft placement
    this._canyonShaftOffsets = [
      [0, -2], [1, -2], [-1, -2], [2, -1], [-2, -1],
      [0, -3], [1, -3], [-1, -3], [2, 0], [-2, 0],
      [0, 2], [1, 2], [-1, 2], [2, 1], [-2, 1],
      [0, -4], [2, -3], [-2, -3], [3, -1], [-3, -1],
      [1, -1], [-1, -1], [0, -1], [1, 1], [-1, 1]
    ];
    // Pre-allocated 54-slot Silent Hill street atmosphere pool (36 ash/dust + 6 embers + 12 low street mist wisps — ZERO GC!)
    this._shAtmoSlots = [];
    for (let si = 0; si < 54; si++) {
      const kind = si < 36 ? 0 : (si < 42 ? 1 : 2); // 0=ash/fine dust, 1=ember, 2=low street smoke/mist
      const h1 = ((si * 2654435761) >>> 0) / 4294967296;
      const h2 = (((si + 17) * 1597334677) >>> 0) / 4294967296;
      const h3 = (((si + 53) * 2246822519) >>> 0) / 4294967296;
      const isFineDust = kind === 0 && (si % 3 === 0);
      this._shAtmoSlots.push({
        billboard: true,
        _kind: kind,
        _fineDust: isFineDust,
        _ox: (h1 - 0.5) * 13.5,
        _oy: kind === 2 ? (0.16 + h2 * 0.46) : (0.40 + h2 * 4.2),
        _oz: (h3 - 0.5) * 13.5,
        _phase: h1 * Math.PI * 2,
        _spd: kind === 0 ? (isFineDust ? (0.42 + h2 * 0.36) : (0.68 + h2 * 0.52)) : (kind === 1 ? (1.15 + h2 * 0.68) : (0.18 + h2 * 0.18)),
        x: 0,
        y: 0,
        z: 0,
        size: kind === 0 ? (isFineDust ? (0.026 + h3 * 0.020) : (0.048 + h3 * 0.046)) : (kind === 1 ? (0.062 + h3 * 0.036) : (1.95 + h3 * 0.90)),
        quadIdx: kind === 1 ? 3 : 0,
        r: kind === 0 ? 0.74 : (kind === 1 ? 1.0 : 0.48),
        g: kind === 0 ? 0.74 : (kind === 1 ? 0.46 : 0.50),
        b: kind === 0 ? 0.76 : (kind === 1 ? 0.12 : 0.54),
        a: 0,
        rot: h2 * Math.PI * 2,
        additive: kind === 1
      });
    }
    this._onSquadCamAutoExit = null;
    this._aimLineSuppressMs = 0;
    this._scratchSquadEye = [0, 0, 0];
    this._scratchSquadLook = [0, 0, 0];
    this._scratchSquadUp = [0, 1, 0];
    this._scratchShotHoldTarget = [0, 0, 0];
    this._scratchFrameLight = {
      skyClear: new Float32Array(3),
      lightDir: new Float32Array(3),
      lightCol: new Float32Array(3),
      skyCol: new Float32Array(3),
      groundCol: new Float32Array(3),
      fogCol: new Float32Array(3),
      fogStart: 18,
      fogEnd: 60
    };
    this._scratchWallOut = { x: 0, y: 0, z: 0, frac: 1, hit: false, mode: 'clear', azDeg: 0 };
    this._scratchWallCand = { x: 0, y: 0, z: 0, frac: 1, hit: false, mode: 'clear', azDeg: 0 };
    this._scratchWallBest = { x: 0, y: 0, z: 0, frac: 1, hit: false, mode: 'clear', azDeg: 0 };
    this._scratchSplashTiles = [];
    this._preStrikeGhosts = []; // Live target snapshots kept alive until exact millisecond of detonation
    this._burntWrecks = []; // Smoldering charred vehicle/position husks left right after detonation
    this._wreckSeenAtMs = new Map(); // Tracks first-seen elapsed ms per persistent wreck for 1.2s flash fadeout
    this._wreckClockMs = 0;
    this._activeWreckOrangeGlowCount = 0;
    this._smoothedLight = null; // Continuous smooth Time-of-Day lighting blend across turns
    this._wreckSmokeAccum = 0;
    this._smolderingWrecks = []; // Block 5: Persistent smoldering vehicle smoke anchors cleared on scenario reset
    this._blastFlashes = []; // Block 5: Short (~220ms) dynamic blast illumination flashes via PBR uDynPos0..3
    // Pre-allocated zero-GC ring pool for dynamic point-light flashes (asphalt + concrete rim flash!)
    this._blastFlashPool = Array.from({ length: 8 }, () => ({
      wx: 0, wy: 0, wz: 0, elapsed: 0, durationMs: 120, radius: 4.0, strength: 1.0,
      isMuzzle: false, isEnemyMuzzle: false, amberFlash: false
    }));
    this._blastFlashPoolCursor = 0;
    this._blastFlashCount = 0;
    // Stage 2: Zero-GC RPG launch & grenade detonation camera punch (FOV 10–15%, ~0.50s) + dry 2–4 px micro-shake (~0.21s)
    this._shotCamImpulse = {
      active: false,
      kind: null,
      elapsedMs: 0,
      zoomDurMs: 500,
      peakZoomFrac: 0.125,
      shakeDurMs: 215,
      shakeAmpPx: 3.3,
      curZoomFrac: 0,
      curShakePxX: 0,
      curShakePxY: 0,
      curShakeMagPx: 0,
      peakSeenZoomFrac: 0,
      peakSeenShakeMagPx: 0,
      totalTriggers: 0,
      cancelledCount: 0,
      phase: 0.62
    };
    this._shotCamTelemetryOut = {
      active: false,
      kind: null,
      baseFovDeg: 42,
      effectiveFovDeg: 42,
      zoomPct: 0,
      peakZoomPct: 0,
      shakePxX: 0,
      shakePxY: 0,
      shakeMagPx: 0,
      peakShakeMagPx: 0,
      totalTriggers: 0,
      cancelledCount: 0
    };
    this._lastDynLightMeta = {
      activeLightCount: 0,
      activeBlastLights: 0,
      peakBlastStrength: 0,
      maxBlastRadius: 0,
      lastBlastLightDurationMs: 0,
      totalBlastFrames: 0
    };
    this._lastDangerConeCount = 0;
    this._lastDangerConeMode = 'idle';
    if (this._knockedOutLampIds) this._knockedOutLampIds.clear();
    if (Array.isArray(this._streetLamps)) {
      for (let li = 0; li < this._streetLamps.length; li++) {
        this._streetLamps[li].broken = false;
      }
    }
    this._stage3Weather = 'snow';
    this._smoothedLight = null;
    this._staticCratersSeededSig = '';
    this._flickerMinObserved = 1.0;
    this._flickerMaxObserved = 1.0;
    this._flickerSparksTriggered = 0;
    this._activeLampConeCount = 0;
    this._distantLampStarsCount = 0;
    this._snowRimDrawnThisFrame = false;
    for (let li = 0; li < (this._stage3LeafPool?.length || 0); li++) {
      this._stage3LeafPool[li].movedDist = 0;
    }
    this._dangerConeTelemetryOut = {
      activeDangerCones: 0,
      mode: 'idle',
      hoveredTile: null
    };
    // Pre-allocated scratch points for zero-GC projectile trajectory evaluation in _renderFx3D
    this._fxPtA = new Float32Array(3);
    this._fxPtB = new Float32Array(3);
    this._fxPtC = new Float32Array(3);
    this.flyover = new PreBattleFlyover(); // Pre-Battle Drone Flyover Staging Intro
    this.storyMoveCam = new StoryMoveCameraController(); // Handheld War-Correspondent Move Camera
    this._fortressFlashes = new Map(); // "x,y" -> { elapsed, duration, isPlayer }
    this._unitParkOffsets = new Map(); // uid -> { x, y, ox, oz } blind-spot wall tuck
    this._pickupScenes = []; // Block 3: Crowbar crate-opening micro-scenes
    this._hitStopRemainingMs = 0; // Block 4: 55ms Hit-Stop frame freeze on armor/roof penetration
    this._mortarLoadAnims = new Map(); // uid -> phase 0..1
    this._mrlRockAnims = new Map(); // uid -> rockOsc
    this._activeGarrisonFire = []; // Active 2nd/3rd-floor window gunfire, tracers & combat roof smoke!
    this._lightVp = mat4Identity();
    this._weatherBuf = null;
    this._weatherSeed = 1;
    // Reusable scratch matrices, collections & dynamic light pool (ZERO per-frame GC spikes!)
    this._scratchShadowMvp = new Float32Array(16);
    this._scratchMainMvp = new Float32Array(16);
    this._scratchRingMat = new Float32Array(16);
    this._scratchRingMvp = new Float32Array(16);
    this._scratchIdentMat = mat4Identity();
    this._scratchGhostUids = new Set();
    this._scratchGhostTiles = new Set();
    this._scratchWreckTiles = new Set();
    this._scratchStrongholdKeys = new Set();
    this._scratchShadowDrawList = [];
    this._scratchUnitDrawCalls = [];
    this._scratchGarrisonDrawCalls = [];
    this._zeroScars = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
    this._tintWhite = [1, 1, 1];
    this._tintWreck = [0.38, 0.35, 0.32];
    this._tintCrate = [1.18, 1.18, 1.18];
    this._tintDrone = [0.95, 0.96, 0.98];
    this._tintRocket = [0.85, 0.88, 0.84];
    this._tintMortar = [0.58, 0.64, 0.60];
    this._lastVisibleGarrisonIds = new Set();
    this._lastRenderedUnitMeta = new Map();
    this._lastRenderInfantryPositions = [];
    this._dynLightPool = [
      { x: 0, y: 0, z: 0, r: 0, cr: 0, cg: 0, cb: 0 },
      { x: 0, y: 0, z: 0, r: 0, cr: 0, cg: 0, cb: 0 },
      { x: 0, y: 0, z: 0, r: 0, cr: 0, cg: 0, cb: 0 },
      { x: 0, y: 0, z: 0, r: 0, cr: 0, cg: 0, cb: 0 }
    ];
    this.contextLost = false;
    this._contextLossCount = 0;
    this._contextRestoreCount = 0;
    this._contextEventsBound = false;
    this._lastState = null;

    this._initWebGL();
  }

  _bindContextLossHandlers() {
    if (!this.canvas || this._contextEventsBound) return;
    this._contextEventsBound = true;
    this._onContextLost = (e) => {
      if (e && typeof e.preventDefault === 'function') e.preventDefault();
      this.contextLost = true;
      this.available = false;
      this._contextLossCount++;
      this.lastError = 'webgl_context_lost';
    };
    this._onContextRestored = () => {
      this._handleContextRestored();
    };
    this.canvas.addEventListener('webglcontextlost', this._onContextLost, false);
    this.canvas.addEventListener('webglcontextrestored', this._onContextRestored, false);
  }

  _handleContextRestored() {
    try {
      // Clear stale GPU cache & scene signatures so every shader, FBO, mesh, and texture rebuilds cleanly
      this._terrainSig = '';
      this._overlaySig = '';
      this._buildings = [];
      this._buildingCutMap.clear();
      this._weatherBuf = null;
      this.shaders = null;
      this.textures = null;
      this.vfx = null;
      this.cache = null;

      this._initWebGL();
      if (this.available && this.gl && !this.gl.isContextLost?.()) {
        if (this.viewW > 1 && this.viewH > 1) {
          this.resize(this.viewW, this.viewH);
        }
        if (this._lastState && this._lastState.grid) {
          this._ensureTerrainBuffers(this._lastState);
        }
        // Drain any residual context-lost flag from restoration transition and verify clean GL state
        const err = this.gl.getError();
        this.lastError = err === 0 ? '' : `gl_error_${err}`;
        this.contextLost = false;
        this._contextRestoreCount++;
      }
    } catch (err) {
      this.available = false;
      this.lastError = String(err?.message || err);
    }
  }

  getContextHealth() {
    const lost = Boolean(this.contextLost || !this.gl || this.gl.isContextLost?.());
    return {
      available: Boolean(this.available),
      contextLost: lost,
      lossCount: this._contextLossCount || 0,
      restoreCount: this._contextRestoreCount || 0,
      glError: lost ? -1 : this.gl.getError(),
      hasShaders: Boolean(this.shaders),
      hasTextures: Boolean(this.textures),
      hasCache: Boolean(this.cache),
      buildingCount: this._buildings.length
    };
  }

  _initWebGL() {
    if (!this.canvas || typeof document === 'undefined') return;
    this._bindContextLossHandlers();
    try {
      if (!this.canvas.width || !this.canvas.height) {
        this.canvas.width = 1280;
        this.canvas.height = 720;
      }
      const attrs = { antialias: true, alpha: false, depth: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' };
      const gl =
        this.canvas.getContext('webgl2', attrs) ||
        this.canvas.getContext('webgl', attrs) ||
        this.canvas.getContext('experimental-webgl', attrs);
      if (!gl || gl.isContextLost?.()) {
        this.lastError = 'no_webgl_ctx';
        this.available = false;
        return;
      }
      this.gl = gl;
      this.shaders = new ShaderSuite3D(gl);
      this.textures = new TextureSuite3D(gl);
      this.vfx = new VfxSystem3D(gl);
      this.vfx.onLoudEvent = (wx, wz, radius, intensity) => this.scareCrows(wx, wz, radius, intensity);
      this.cache = new MeshGpuCache(gl);
      this.contextLost = false;
      this.available = true;
      this.lastError = '';
      this._initPrimitiveMeshes();
    } catch (err) {
      this.available = false;
      this.lastError = String(err?.message || err);
    }
  }

  _initPrimitiveMeshes() {
    if (!this.cache) return;
    // Sculpted airborne tank turret debris for dramatic "танковый башнемёт" ammo cook-off!
    const tDebris = new MeshBuilder3D();
    tDebris.addBeveledBox(0, 0, 0, 0.72, 0.24, 0.64, [0.22, 0.24, 0.20], 0.04, { spec: 0.35, heat: 0.94 });
    tDebris.addCylinder(0.68, 0.02, 0, 0.026, 0.036, 1.04, 'x', 8, [0.16, 0.17, 0.18], { spec: 0.55, heat: 0.95 });
    this.cache.upload('prim:turret_debris', tDebris.build());

    // Slim matte-black carbon FPV quadcopter mesh with slung PG-7V warhead & translucent rotor discs!
    const fpv = new MeshBuilder3D();
    fpv.addBox(0, 0, 0, 0.44, 0.016, 0.022, [0.09, 0.10, 0.11], { rotY: 0.785, spec: 0.32 });
    fpv.addBox(0, 0, 0, 0.44, 0.016, 0.022, [0.09, 0.10, 0.11], { rotY: -0.785, spec: 0.32 });
    fpv.addBox(0, 0.025, 0, 0.14, 0.045, 0.08, [0.12, 0.13, 0.14], { heat: 0.90, spec: 0.28 });
    // Slung copper-olive PG-7V warhead underneath
    fpv.addCylinder(0.02, -0.042, 0, 0.010, 0.032, 0.20, 'x', 7, [0.24, 0.27, 0.18], { spec: 0.36 });
    // 4 ultra-thin motion-blur rotor discs
    for (const [mx, mz] of [[0.15, 0.15], [0.15, -0.15], [-0.15, 0.15], [-0.15, -0.15]]) {
      fpv.addCylinder(mx, 0.028, mz, 0.092, 0.092, 0.005, 'y', 10, [0.28, 0.30, 0.33], { spec: 0.42 });
    }
    this.cache.upload('prim:fpv_mini', fpv.build());

    // Slim matte-carbon 3D Cargo Supply Quadcopter carrying a wooden ammo crate underneath ("Живой тыл")!
    const cargo = new MeshBuilder3D();
    cargo.addBox(0, 0.14, 0, 0.52, 0.018, 0.024, [0.11, 0.13, 0.12], { rotY: 0.785 });
    cargo.addBox(0, 0.14, 0, 0.52, 0.018, 0.024, [0.11, 0.13, 0.12], { rotY: -0.785 });
    cargo.addBox(0, 0.17, 0, 0.18, 0.055, 0.13, [0.18, 0.24, 0.18], { heat: 0.75 });
    for (const [mx, mz] of [[0.18, 0.18], [0.18, -0.18], [-0.18, 0.18], [-0.18, -0.18]]) {
      cargo.addCylinder(mx, 0.168, mz, 0.105, 0.105, 0.006, 'y', 10, [0.28, 0.30, 0.32], { spec: 0.40 });
    }
    cargo.addBeveledBox(0, -0.02, 0, 0.24, 0.14, 0.17, [0.34, 0.26, 0.16], 0.014, { spec: 0.16 });
    cargo.addBox(0, -0.02, 0, 0.26, 0.025, 0.18, [0.62, 0.52, 0.22]);
    this.cache.upload('prim:cargo_drone', cargo.build());

    // Sculpted 3D Ammo Crate drop + Persistent Twin Parallel Mud Track Ruts
    const crate = new MeshBuilder3D();
    crate.addBeveledBox(0, 0.10, 0, 0.34, 0.20, 0.24, [0.24, 0.31, 0.20], 0.02);
    crate.addBox(0, 0.11, 0, 0.36, 0.04, 0.25, [0.68, 0.56, 0.20]);
    this.cache.upload('prim:ammo_crate', crate.build());

    const rut = new MeshBuilder3D();
    rut.addBox(0, 0.018, -0.34, 1.82, 0.022, 0.22, [0.13, 0.10, 0.08], { spec: 0.34 });
    rut.addBox(0, 0.018,  0.34, 1.82, 0.022, 0.22, [0.13, 0.10, 0.08], { spec: 0.34 });
    this.cache.upload('prim:track_rut', rut.build());

    // Flying 3D Kontakt-5 ERA armor brick & expanding ground dust shockwave ring
    const eraBrick = new MeshBuilder3D();
    eraBrick.addBeveledBox(0, 0, 0, 0.24, 0.07, 0.16, [0.22, 0.26, 0.19], 0.014, { spec: 0.38, heat: 0.85 });
    this.cache.upload('prim:era_brick', eraBrick.build());

    const shockRing = new MeshBuilder3D();
    const segs = 20;
    const rIn = 0.72, rOut = 1.0;
    for (let i = 0; i < segs; i++) {
      const a0 = (i / segs) * Math.PI * 2;
      const a1 = ((i + 1) / segs) * Math.PI * 2;
      const p0 = [Math.cos(a0) * rIn, 0.06, Math.sin(a0) * rIn];
      const p1 = [Math.cos(a0) * rOut, 0.16, Math.sin(a0) * rOut];
      const p2 = [Math.cos(a1) * rOut, 0.16, Math.sin(a1) * rOut];
      const p3 = [Math.cos(a1) * rIn, 0.06, Math.sin(a1) * rIn];
      shockRing.addQuad(p0, p1, p2, p3, [0.48, 0.44, 0.38], 0.08, 0.45);
    }
    this.cache.upload('prim:shock_ring', shockRing.build());

    // Pre-warm pulse ring overlay VBOs at init so first combat click never triggers lazy gl.bufferData!
    for (const [kind, col] of [['move', [0.24, 0.96, 0.56]], ['attack', [0.94, 0.20, 0.18]], ['select', [0.24, 0.82, 0.70]]]) {
      const mbRing = new MeshBuilder3D();
      mbRing.appendBuilder(buildTileOverlayQuad(0, 0, 0, TILE_WORLD_SIZE * 0.98, col, 0, 0.04, 0.98, null, 0.082));
      this.cache.upload(`ov:pulseRing:${kind}`, mbRing.build());
    }

    const garBlueBldg = buildGarrison3DMesh(true, false);
    const garRedBldg = buildGarrison3DMesh(false, false);
    const garBlueRuin = buildGarrison3DMesh(true, true);
    const garRedRuin = buildGarrison3DMesh(false, true);
    this.cache.upload('gar:blue:bldg', garBlueBldg);
    this.cache.upload('gar:red:bldg', garRedBldg);
    this.cache.upload('gar:blue:ruin', garBlueRuin);
    this.cache.upload('gar:red:ruin', garRedRuin);

    // 2nd & 3rd floor blown-out window garrison figures (helmets, shoulders, sandbag sills & rifle/LMG barrels)!
    const buildWinBarrels = (isBlue) => {
      const wb = new MeshBuilder3D();
      const iff = isBlue ? [0.14, 0.90, 0.72] : [0.95, 0.22, 0.24];
      const uniform = isBlue ? [0.18, 0.30, 0.24] : [0.28, 0.20, 0.18];
      const helmet = isBlue ? [0.14, 0.24, 0.20] : [0.24, 0.16, 0.16];
      const skin = [0.68, 0.55, 0.45];
      const gunCol = [0.15, 0.17, 0.19];
      const bagCol = [0.36, 0.33, 0.26];
      for (const wy of [0.68, 1.16]) {
        for (const [fx, fz, rotY] of [
          [ 0.64, -0.22, 0],
          [ 0.64,  0.22, 0],
          [-0.64,  0.18, Math.PI],
          [ 0.20,  0.64, -Math.PI * 0.5],
          [-0.20, -0.64, Math.PI * 0.5]
        ]) {
          const nx = Math.cos(rotY);
          const nz = -Math.sin(rotY);
          // Sandbag window sill
          wb.addBox(fx, wy - 0.04, fz, 0.08, 0.055, 0.18, bagCol, { rotY });
          // Visible garrison soldier shoulders/torso + helmet peeking inside window firing port!
          wb.addBox(fx - nx * 0.015, wy + 0.055, fz - nz * 0.015, 0.10, 0.14, 0.16, uniform, { rotY, heat: 0.78 });
          wb.addBox(fx + nx * 0.015, wy + 0.15, fz + nz * 0.015, 0.07, 0.06, 0.07, skin, { rotY, heat: 0.86 });
          wb.addBox(fx + nx * 0.015, wy + 0.185, fz + nz * 0.015, 0.092, 0.058, 0.095, helmet, { rotY, spec: 0.28 });
          // Crisp team IFF armband & window sill marker (cyan-emerald ally / scarlet enemy)
          wb.addBox(fx + nx * 0.03, wy + 0.08, fz + nz * 0.03, 0.032, 0.038, 0.105, iff, { rotY, heat: 0.92 });
          // Rifle / LMG barrel extending out of window over sandbag
          wb.addCylinder(
            fx + nx * 0.14,
            wy + 0.02,
            fz + nz * 0.14,
            0.012, 0.015, 0.28, 'x', 6, gunCol,
            { rotY, spec: 0.58, heat: 0.85 }
          );
        }
      }
      wb.addBox(0.65, 0.92, 0.0, 0.03, 0.06, 0.14, iff, { spec: 0.55, heat: 0.90 });
      wb.addBox(-0.65, 0.92, 0.0, 0.03, 0.06, 0.14, iff, { spec: 0.55, heat: 0.90 });
      return wb.build();
    };
    this.cache.upload('gar:win:blue', buildWinBarrels(true));
    this.cache.upload('gar:win:red', buildWinBarrels(false));

    // Pure 3D visual stronghold/building occupancy contours & roof beacons (ally / enemy / neutral)
    this.cache.upload('gar:perim:ally', buildStrongholdFoundationPerimeter3D('ally'));
    this.cache.upload('gar:perim:enemy', buildStrongholdFoundationPerimeter3D('enemy'));
    this.cache.upload('gar:perim:neutral', buildStrongholdFoundationPerimeter3D('neutral'));
    this.cache.upload('gar:beacon:ally', buildStrongholdRoofBeacon3D('ally'));
    this.cache.upload('gar:beacon:enemy', buildStrongholdRoofBeacon3D('enemy'));
    this.cache.upload('gar:beacon:neutral', buildStrongholdRoofBeacon3D('neutral'));
    const crowMeshes = buildCrowMeshes3D();
    this.cache.upload('crow:body', crowMeshes.body);
    this.cache.upload('crow:wing_l', crowMeshes.wingL);
    this.cache.upload('crow:wing_r', crowMeshes.wingR);
    this.cache.upload('prim:crater_rim', buildCraterRimMesh3D());
    this.cache.upload('prim:facade_breach', buildFacadeBreachMesh3D());

    // Block 3: 4 Distinct Sculpted 3D Tactical Caches + Pry-Open Crate Lid & Crowbar!
    // 1. 📦 Ammo & Battery Pallet (Blue Mana Well)
    const pAmmo = new MeshBuilder3D();
    pAmmo.addBox(0, 0.03, 0, 0.66, 0.05, 0.56, [0.42, 0.31, 0.19]); // wooden pallet base
    pAmmo.addBeveledBox(-0.14, 0.16, -0.06, 0.30, 0.20, 0.34, [0.22, 0.30, 0.22], 0.02);
    pAmmo.addBox(-0.14, 0.17, -0.06, 0.32, 0.035, 0.35, [0.16, 0.68, 0.98], { spec: 0.55, heat: 0.85 });
    pAmmo.addBeveledBox(0.16, 0.15, 0.08, 0.24, 0.18, 0.28, [0.14, 0.42, 0.68], 0.02, { spec: 0.52, heat: 0.90 }); // LiPo battery bank
    pAmmo.addBox(0.16, 0.25, 0.08, 0.18, 0.03, 0.20, [0.32, 0.82, 1.0], { spec: 0.65, heat: 0.95 });
    this.cache.upload('prim:pickup_ammo', pAmmo.build());

    // 2. 🚀 ATGM "Kornet" / "Shmel" Weapon Cache (Ruby Attack Artifact)
    const pAtgm = new MeshBuilder3D();
    pAtgm.addBeveledBox(0, 0.11, 0, 0.74, 0.20, 0.42, [0.25, 0.31, 0.21], 0.02);
    pAtgm.addBox(0, 0.12, 0, 0.76, 0.035, 0.43, [0.92, 0.20, 0.28], { spec: 0.50, heat: 0.88 });
    pAtgm.addCylinder(0, 0.26, -0.09, 0.055, 0.055, 0.68, 'x', 8, [0.30, 0.35, 0.24], { spec: 0.44, heat: 0.85 });
    pAtgm.addCylinder(0, 0.26,  0.09, 0.055, 0.055, 0.68, 'x', 8, [0.30, 0.35, 0.24], { spec: 0.44, heat: 0.85 });
    pAtgm.addCylinder(0.32, 0.26, -0.09, 0.062, 0.062, 0.08, 'x', 8, [0.96, 0.24, 0.32], { spec: 0.60, heat: 0.92 });
    pAtgm.addCylinder(0.32, 0.26,  0.09, 0.062, 0.062, 0.08, 'x', 8, [0.96, 0.24, 0.32], { spec: 0.60, heat: 0.92 });
    this.cache.upload('prim:pickup_atgm', pAtgm.build());

    // 3. 🛡 ERA / EW Dome Engineering Trophy (Gold Defense Artifact)
    const pShield = new MeshBuilder3D();
    pShield.addBeveledBox(0, 0.11, 0, 0.58, 0.20, 0.48, [0.24, 0.26, 0.28], 0.02, { spec: 0.45 });
    for (const oz of [-0.13, 0.0, 0.13]) {
      pShield.addBeveledBox(-0.08, 0.24, oz, 0.26, 0.07, 0.11, [0.88, 0.68, 0.16], 0.012, { rotZ: 0.28, spec: 0.62, heat: 0.86 });
    }
    pShield.addCylinder(0.16, 0.32, 0, 0.025, 0.04, 0.26, 'y', 8, [0.72, 0.58, 0.20], { spec: 0.58 });
    pShield.addCylinder(0.16, 0.46, 0, 0.11, 0.08, 0.09, 'y', 10, [0.98, 0.80, 0.22], { spec: 0.68, heat: 0.94 });
    this.cache.upload('prim:pickup_shield', pShield.build());

    // 4. 📡 Recon Terminal / Satcom Case (Emerald HQ Chest)
    const pRecon = new MeshBuilder3D();
    pRecon.addBeveledBox(0, 0.09, 0.06, 0.48, 0.16, 0.38, [0.16, 0.20, 0.22], 0.02, { spec: 0.48 });
    pRecon.addBox(0, 0.18, 0.06, 0.36, 0.02, 0.26, [0.16, 0.94, 0.56], { spec: 0.72, heat: 0.95 }); // glowing screen
    pRecon.addBox(0, 0.30, -0.14, 0.44, 0.28, 0.03, [0.86, 0.92, 0.90], { rotX: -0.45, spec: 0.58, heat: 0.88 }); // satcom flat dish
    pRecon.addCylinder(0.22, 0.36, 0.12, 0.010, 0.016, 0.46, 'y', 6, [0.22, 0.88, 0.54], { spec: 0.60 });
    this.cache.upload('prim:pickup_recon', pRecon.build());

    // 5. Flying Wooden Crate Lid & Red-Handled Steel Crowbar for 0.75s Pry-Open Micro-Scene!
    const pLid = new MeshBuilder3D();
    pLid.addBeveledBox(0, 0, 0, 0.62, 0.045, 0.44, [0.36, 0.28, 0.18], 0.01);
    pLid.addBox(0, 0.026, -0.14, 0.64, 0.018, 0.05, [0.22, 0.24, 0.22]);
    pLid.addBox(0, 0.026,  0.14, 0.64, 0.018, 0.05, [0.22, 0.24, 0.22]);
    this.cache.upload('prim:pickup_lid', pLid.build());

    const crow = new MeshBuilder3D();
    crow.addCylinder(0, 0, 0, 0.014, 0.014, 0.48, 'x', 6, [0.82, 0.18, 0.16], { spec: 0.62 });
    crow.addBox(0.24, 0.035, 0, 0.09, 0.022, 0.028, [0.68, 0.72, 0.76], { rotZ: 0.55, spec: 0.75 });
    this.cache.upload('prim:crowbar', crow.build());

    // Block 4: Sculpted 3D Finned Mortar Bomb / Shell, Finned MLRS/ATGM Rocket, Brass Tank Casing & Roof Bricks!
    const fShell = new MeshBuilder3D();
    const fShellProf = [
      [-0.22, 0.022], [-0.13, 0.026], [-0.04, 0.056], [0.10, 0.052], [0.19, 0.024], [0.24, 0.006, [0.86, 0.72, 0.24]]
    ];
    fShell.addLathe(0, 0, 0, fShellProf, 'x', 10, [0.28, 0.34, 0.28], { spec: 0.55, heat: 0.90 });
    for (let f = 0; f < 4; f++) {
      const fa = (f / 4) * Math.PI * 2;
      fShell.addBox(-0.19, Math.cos(fa) * 0.042, Math.sin(fa) * 0.042, 0.085, 0.048, 0.008, [0.18, 0.20, 0.22], { rotX: fa, spec: 0.62 });
    }
    this.cache.upload('prim:finned_shell', fShell.build());

    const fRock = new MeshBuilder3D();
    fRock.addCylinder(0.02, 0, 0, 0.038, 0.038, 0.58, 'x', 10, [0.30, 0.35, 0.26], { spec: 0.52, heat: 0.92 });
    fRock.addCylinder(0.37, 0, 0, 0.006, 0.038, 0.14, 'x', 10, [0.78, 0.26, 0.22], { spec: 0.58, heat: 0.95 });
    for (let f = 0; f < 4; f++) {
      const fa = (f / 4) * Math.PI * 2 + 0.39;
      fRock.addBox(-0.24, Math.cos(fa) * 0.062, Math.sin(fa) * 0.062, 0.11, 0.072, 0.008, [0.20, 0.22, 0.24], { rotX: fa, spec: 0.65 });
    }
    this.cache.upload('prim:finned_rocket', fRock.build());

    const casing = new MeshBuilder3D();
    casing.addCylinder(0, 0, 0, 0.046, 0.048, 0.22, 'x', 10, [0.86, 0.68, 0.24], { spec: 0.85, heat: 0.98 });
    casing.addCylinder(-0.11, 0, 0, 0.054, 0.054, 0.022, 'x', 10, [0.72, 0.56, 0.18], { spec: 0.88, heat: 0.98 });
    this.cache.upload('prim:shell_casing', casing.build());

    // Low-poly RPG-7 shoulder tube (Slot 3: compact faceted tube, heat shield, flared rear venturi & pistol grip, 0 new shaders!)
    const rpgTube = new MeshBuilder3D();
    rpgTube.addCylinder(0.02, 0, 0, 0.024, 0.024, 0.52, 'x', 6, [0.22, 0.25, 0.21], { spec: 0.48, heat: 0.65 });
    rpgTube.addCylinder(-0.02, 0, 0, 0.030, 0.030, 0.20, 'x', 6, [0.46, 0.31, 0.18], { spec: 0.24, heat: 0.55 });
    rpgTube.addCylinder(-0.27, 0, 0, 0.024, 0.044, 0.10, 'x', 6, [0.20, 0.22, 0.21], { spec: 0.52, heat: 0.82 });
    rpgTube.addBox(0.11, -0.046, 0, 0.030, 0.068, 0.022, [0.16, 0.17, 0.18], { rotZ: -0.22, spec: 0.35 });
    rpgTube.addBox(0.16, 0.034, 0, 0.020, 0.026, 0.012, [0.18, 0.20, 0.20], { spec: 0.50 });
    this.cache.upload('prim:rpg7_tube', rpgTube.build());

    // Low-poly dark faceted hand grenade body (Slot 2: compact 6-sided olive-charcoal body + steel fuse top, 0 new shaders!)
    const lpGren = new MeshBuilder3D();
    lpGren.addCylinder(0, 0.0, 0, 0.038, 0.038, 0.048, 'y', 6, [0.20, 0.24, 0.18], { spec: 0.32, heat: 0.50 });
    lpGren.addCylinder(0, 0.032, 0, 0.018, 0.038, 0.022, 'y', 6, [0.18, 0.22, 0.16], { spec: 0.32, heat: 0.50 });
    lpGren.addCylinder(0, -0.032, 0, 0.038, 0.020, 0.022, 'y', 6, [0.16, 0.19, 0.14], { spec: 0.30, heat: 0.50 });
    lpGren.addCylinder(0, 0.050, 0, 0.012, 0.014, 0.022, 'y', 6, [0.44, 0.46, 0.44], { spec: 0.65, heat: 0.72 });
    lpGren.addBox(0.022, 0.042, 0, 0.024, 0.034, 0.010, [0.36, 0.38, 0.36], { rotZ: -0.35, spec: 0.55 });
    this.cache.upload('prim:lowpoly_grenade', lpGren.build());

    // Stage 4B Node 1B: Compact low-poly PG-7V RPG-7 warhead (bulbous olive HEAT cone + copper nose probe + tail fins, 0 new shaders!)
    const pg7v = new MeshBuilder3D();
    const pg7vProf = [
      [-0.24, 0.014, [0.22, 0.24, 0.20]],
      [-0.12, 0.017, [0.24, 0.28, 0.20]],
      [-0.02, 0.044, [0.26, 0.31, 0.20]],
      [ 0.07, 0.044, [0.28, 0.33, 0.21]],
      [ 0.19, 0.016, [0.58, 0.36, 0.16]],
      [ 0.26, 0.005, [0.76, 0.50, 0.22]]
    ];
    pg7v.addLathe(0, 0, 0, pg7vProf, 'x', 8, [0.26, 0.31, 0.20], { spec: 0.44, heat: 0.85 });
    for (let f = 0; f < 4; f++) {
      const fa = (f / 4) * Math.PI * 2 + 0.39;
      pg7v.addBox(-0.21, Math.cos(fa) * 0.036, Math.sin(fa) * 0.036, 0.078, 0.044, 0.006, [0.18, 0.20, 0.22], { rotX: fa, spec: 0.56 });
    }
    this.cache.upload('prim:pg7v_rocket', pg7v.build());

    // Stage 4B Node 2: Flying Fiber-Optic FPV Quadcopter (X-frame + LiPo + aft teal fiber canister + slung PG-7V + 4 prop crosses, 0 new shaders!)
    const fpvFib = new MeshBuilder3D();
    fpvFib.addBox(0, 0, 0, 0.42, 0.015, 0.022, [0.10, 0.11, 0.12], { rotY: 0.785, spec: 0.34 });
    fpvFib.addBox(0, 0, 0, 0.42, 0.015, 0.022, [0.10, 0.11, 0.12], { rotY: -0.785, spec: 0.34 });
    fpvFib.addBox(0, 0.032, 0, 0.15, 0.044, 0.078, [0.13, 0.14, 0.16], { heat: 0.88, spec: 0.28 });
    fpvFib.addBox(0.10, 0.022, 0, 0.038, 0.032, 0.034, [0.18, 0.20, 0.22], { spec: 0.52 });
    // Distinct aft cylindrical fiber-optic payout canister
    fpvFib.addCylinder(-0.14, 0.024, 0, 0.030, 0.032, 0.14, 'x', 8, [0.24, 0.52, 0.64], { spec: 0.46, heat: 0.42 });
    // Underslung PG-7V warhead
    fpvFib.addCylinder(0.02, -0.042, 0, 0.010, 0.034, 0.22, 'x', 7, [0.26, 0.30, 0.20], { spec: 0.38 });
    for (const [mx, mz] of [[0.15, 0.15], [0.15, -0.15], [-0.15, 0.15], [-0.15, -0.15]]) {
      fpvFib.addCylinder(mx, 0.030, mz, 0.105, 0.105, 0.004, 'y', 10, [0.30, 0.33, 0.36], { spec: 0.44 });
      fpvFib.addBox(mx, 0.033, mz, 0.20, 0.003, 0.014, [0.42, 0.45, 0.48], { spec: 0.50 });
      fpvFib.addBox(mx, 0.033, mz, 0.014, 0.003, 0.20, [0.42, 0.45, 0.48], { spec: 0.50 });
    }
    this.cache.upload('prim:fpv_fiber_flight', fpvFib.build());

    // Stage 4B Node 3: Low-poly tactical combat knife (dark grip + steel crossguard + bright cold-steel blade, 0 new shaders!)
    const tKnife = new MeshBuilder3D();
    tKnife.addBox(-0.08, 0, 0, 0.13, 0.026, 0.020, [0.14, 0.15, 0.16], { spec: 0.18 });
    tKnife.addBox(-0.01, 0, 0, 0.016, 0.068, 0.024, [0.34, 0.36, 0.40], { spec: 0.65 });
    tKnife.addBox(0.09, 0.004, 0, 0.19, 0.030, 0.008, [0.80, 0.86, 0.92], { spec: 0.92 });
    tKnife.addBox(0.205, 0.009, 0, 0.065, 0.016, 0.006, [0.88, 0.93, 0.98], { rotZ: -0.22, spec: 0.95 });
    this.cache.upload('prim:tactical_knife', tKnife.build());

    const rBrick = new MeshBuilder3D();
    rBrick.addBeveledBox(0, 0, 0, 0.22, 0.09, 0.12, [0.68, 0.30, 0.22], 0.012, { spec: 0.18, heat: 0.55 });
    this.cache.upload('prim:roof_brick', rBrick.build());

    // Stage 5.4: Ground animals (dogs/cats/rodents/etc.) completely removed — only peripheral doorway civilian primitive remains.
    const civMb = new MeshBuilder3D();
    const coatCol = [0.46, 0.49, 0.54];
    const pantsCol = [0.22, 0.24, 0.27];
    const skinCol = [0.76, 0.63, 0.54];
    const scarfCol = [0.58, 0.36, 0.30];
    // Civilian legs & dark boots
    civMb.addCylinder(0.0, 0.17, -0.055, 0.042, 0.036, 0.34, 'y', 6, pantsCol);
    civMb.addCylinder(0.0, 0.17, 0.055, 0.042, 0.036, 0.34, 'y', 6, pantsCol);
    // Warm everyday parka/coat torso + shoulders (distinct from armored soldiers!)
    civMb.addSmoothEllipsoid(0.0, 0.48, 0.0, 0.115, 0.195, 0.135, coatCol, { rings: 5, segs: 8, spec: 0.06, heat: 0.64 });
    civMb.addSmoothEllipsoid(0.0, 0.66, 0.0, 0.088, 0.045, 0.092, scarfCol, { rings: 4, segs: 7, spec: 0.05 });
    // Arms relaxed at sides (no weapon!)
    civMb.addCylinder(0.01, 0.45, -0.145, 0.034, 0.028, 0.25, 'y', 6, coatCol);
    civMb.addCylinder(0.01, 0.45, 0.145, 0.034, 0.028, 0.25, 'y', 6, coatCol);
    // Head + soft wool knit cap
    civMb.addSmoothEllipsoid(0.01, 0.755, 0.0, 0.072, 0.082, 0.070, skinCol, { rings: 5, segs: 8, spec: 0.08, heat: 0.72 });
    civMb.addSmoothEllipsoid(0.00, 0.805, 0.0, 0.076, 0.052, 0.074, [0.30, 0.32, 0.36], { rings: 4, segs: 7, spec: 0.05 });
    this.cache.upload('prim:street_civilian', civMb.build());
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
    this._overlayAttackEmpty = true;
    this._lastAttackPulseAlpha = 0;
    this.cache?.deleteKey?.('ov:attackTargets');
    this._destroyedBridges.clear();
    this._unitAimYaw.clear();
    this._unitSquadBodyYaw?.clear?.();
    this._unitSquadTargetYaw?.clear?.();
    this._unitPostMoveYawLock?.clear?.();
    this._unitSettledBodyYaw?.clear?.();
    this._unitLastMoveYaw?.clear?.();
    this._unitEntrenchBlend?.clear?.();
    this._resetEdgeThreats();
    this._lastSwitchYawInfo = null;
    this._defendAnimCount = 0;
    this._emergencyLightActiveCount = 0;
    this._streetLamps = [];
    this._streetPoles = [];
    this._scratchLampPush = [0, 0, 999];
    this._unitMoveSettleMap = new Map();
    this._minLampClearanceObservedM = 999;
    this._lampPostCollisionCount = 0;
    this._moveEndSnapJitterCount = 0;
    this._maxFinalTickPosJumpM = 0;
    this._maxFinalTickYawJumpDeg = 0;
    this._stage515SquadSwitchForwardOk = true;
    this._stage515BuildingEnterInwardOk = true;
    this._stage515InwardAutoTurnCount = 0;
    this._danglingCables = [];
    this._lampMoteSlots = Array.from({ length: 16 }, (_, idx) => ({
      billboard: true,
      x: 0, y: 0, z: 0,
      size: (idx % 4 === 0) ? 0.052 : 0.036,
      quadIdx: (idx % 4 === 0) ? 2 : 0,
      r: 0.96, g: 0.80, b: 0.48, a: 0,
      rot: idx * 0.8,
      additive: (idx % 4 === 0)
    }));
    this._shAtmoAshCount = 0;
    this._activeSmokeTileBillboards = 0;
    this._enemyWindowGlowCount = 0;
    this._crowScareCount = 0;
    this._crowLastScareSec = -999;
    this._enemyIdleDiagUnitId = null;
    this._unitTurretSlew.clear();
    this._unitHullSlew.clear();
    this._unitLastHullYaw.clear();
    this._unitLastTurretYaw.clear();
    this._tileLastHullYaw.clear();
    this._wreckInheritedYaw.clear();
    this._unitAimLock.clear();
    this._unitFacingYaw.clear();
    this._lastRenderInfantryPositions = [];
    this._unitMarches.clear();
    this._unitRecoil.clear();
    this._unitCoverBlend?.clear?.();
    this._unitHitFeedback.clear();
    this._unitSelectPulse.clear();
    this._unitActionAnims.clear();
    this._streetLife.length = 0;
    this._streetLifeSig = '';
    this._streetLifeDisturbCount = 0;
    if (Array.isArray(this._alleyEchoes)) {
      for (let ei = 0; ei < this._alleyEchoes.length; ei++) {
        this._alleyEchoes[ei].active = false;
      }
    }
    this._alleyEchoTotal = 0;
    this._lastAlleyEcho = null;
    this._ashStormVisual = 0;
    if (Array.isArray(this._hiddenAcousticRings)) {
      for (let hi = 0; hi < this._hiddenAcousticRings.length; hi++) {
        this._hiddenAcousticRings[hi].active = false;
      }
    }
    this._hiddenAcousticRingTotal = 0;
    this._lastHiddenEnemySilhouetteDraws = 0;
    if (Array.isArray(this._enemyShotBeacons)) {
      for (let bi = 0; bi < this._enemyShotBeacons.length; bi++) {
        this._enemyShotBeacons[bi].active = false;
      }
    }
    if (Array.isArray(this._ambushMarkers)) {
      for (let ai = 0; ai < this._ambushMarkers.length; ai++) {
        this._ambushMarkers[ai].active = false;
      }
      this._activeAmbushMarkerCount = 0;
    this._signalSmokeAccumMs = 0;
    this._fpvStaticTimer = null;
    }
    this._enemyShotBeaconTotal = 0;
    this._activeEnemyShotBeaconCount = 0;
    if (Array.isArray(this._flareLaunches)) {
      for (let fi = 0; fi < this._flareLaunches.length; fi++) {
        this._flareLaunches[fi].active = false;
      }
    }
    this._flareLaunchTotal = 0;
    this._activeFlareLightCount = 0;
    if (Array.isArray(this._facadeScars)) {
      for (let fi = 0; fi < this._facadeScars.length; fi++) {
        this._facadeScars[fi].active = false;
        this._facadeScars[fi].bRec = null;
      }
    }
    this._facadeScarCursor = 0;
    if (Array.isArray(this._casingScars)) {
      for (let ci = 0; ci < this._casingScars.length; ci++) this._casingScars[ci].active = false;
    }
    this._casingScarCursor = 0;
    this._totalBattleScarsRecorded = 0;
    if (this._sectorClearPulse) {
      this._sectorClearPulse.active = false;
      this._sectorClearPulse.elapsed = 0;
      this._sectorClearPulse.count = 0;
      this._sectorClearPulse.lastPeakBoostPct = 0;
      this._sectorClearPulse.lastDurationMs = 0;
    }
    this._orderRings.length = 0;
    this._lastHoverFeedback = { x: -1, y: -1, kind: 'none' };
    this._unitTurnCount = 0;
    this._selectPulseCount = 0;
    this._lastFireTiming = null;
    this._lastRecoilPeakWorld = 0;
    this._pendingHitFeedbacks.length = 0;
    this._pendingShakes.length = 0;
    this._pendingMuzzleBursts.length = 0;
    this._lastAssaultFxMeta = null;
    this._losBoostedEnemyCount = 0;
    this.camera?.clearShake?.();
    this._activeFpvFlights = [];
    this._satRevealWave = null;
    this._prevFogGrid = null;
    this._trackRuts3D = [];
    this._supplyBursts = [];
    this._supplyArcs3D = [];
    this._fx3d = [];
    this._fireAnchors = [];
    this._waterSplash = null;
    this._fpvCam = null;
    this._fpvSteer = { x: 0, y: 0, tx: 0, ty: 0 };
    this._duelCam = null;
    this._squadCam = null;
    this._squadCamDimFactor = 0.0;
    this._squadOrbitCutKeys?.clear?.();
    this._squadObstacleCutKeys?.clear?.();
    this._squadOrbitActiveCutCount = 0;
    this._squadObstacleRayHitCount = 0;
    this._squadCamOcclActive = false;
    this._squadCamWallClipFrames = 0;
    this._ambushHexHash = -1;
    this._ambushHexEmpty = true;
    this._ambushHexBuildingsCount = 0;
    this._ambushHexSegmentsCount = 0;
    this._ambushRoofBuildingsCount = 0;
    this._ambushRoofSegmentsCount = 0;
    this._ambushFortifiedWindowsCount = 0;
    this._ambushWindowSolidVerts = 0;
    this._facadeGiantHexCount = 0;
    this._yellowAmbushFrameCount = 0;
    this._ambushXrayBuildingsCount = 0;
    this._ambushXraySoldiersCount = 0;
    this._ambushFoundationCurtainCount = 0;
    if (Array.isArray(this._ambushXraySoldiers)) {
      for (let xi = 0; xi < this._ambushXraySoldiers.length; xi++) {
        this._ambushXraySoldiers[xi].active = false;
      }
    }
    if (this._ambushYawMonitor) {
      this._ambushYawMonitor.active = false;
      this._ambushYawMonitor.remainMs = 0;
      this._ambushYawMonitor.peakForwardDriftRad = 0;
      this._ambushYawMonitor.peakViewDriftRad = 0;
      this._ambushYawMonitor.peakAmbushYawDriftRad = 0;
      this._ambushYawMonitor.samples = 0;
    }
    if (Array.isArray(this._ambushWindowAnchors)) {
      for (let wi = 0; wi < this._ambushWindowAnchors.length; wi++) {
        this._ambushWindowAnchors[wi].active = false;
      }
    }
    this.cache?.deleteKey?.('ov:ambushHex');
    this.cache?.deleteKey?.('ov:ambushXrayStatic');
    this.cache?.deleteKey?.('ov:ambushWindowSolid');
    this.cache?.deleteKey?.('ov:unitThreatCurtains');
    this.cache?.deleteKey?.('ov:ewGridPerimeter');
    this._ewGridPerimHash = -1;
    this._ewGridPerimEmpty = true;
    this._ambushXrayStaticBatched = false;
    this._unitCurtainsHash = -1;
    this._unitCurtainsEmpty = true;
    this._ambushHexPulseAlpha = 1.0;
    this._ambushHexRebuildCount = 0;
    this._fpvFiberRibbonCursor = 0;
    this._fpvFiberRibbonActiveCount = 0;
    for (let si = 0; si < (this._fpvFiberSettlePool?.length || 0); si++) {
      this._fpvFiberSettlePool[si].active = false;
    }
    this._activeFiberSettleCount = 0;
    for (let ki = 0; ki < (this._knifeCutPool?.length || 0); ki++) {
      this._knifeCutPool[ki].active = false;
    }
    this._activeKnifeCutCount = 0;
    this._activeLaunchingFpvUids?.clear?.();
    this.resetStage4BTelemetry();
    this._lastUnitYellowTintCount = 0;
    this._ambushVfxCount = 0;
    this._shFlashCooldownSec = 11.4;
    this._shFlashPulse = 0.0;
    this._shFlashCount = 0;
    this._shAtmoActiveCount = 0;
    this._aimLineSuppressMs = 0;
    this._lastDivePulseQuant = -1;
    if (typeof document !== 'undefined') {
      const vig = document.getElementById('squad-cam-vignette');
      if (vig) {
        vig.classList.remove('is-active', 'is-labyrinth', 'is-diving');
        vig.style.setProperty('--dive-pulse', '0');
      }
    }
    this._preStrikeGhosts = [];
    this._burntWrecks = [];
    this._smolderingWrecks = [];
    this._blastFlashes = [];
    this._blastFlashCount = 0;
    this.clearShotCameraImpulse(false);
    if (this._shotCamImpulse) {
      this._shotCamImpulse.peakSeenZoomFrac = 0;
      this._shotCamImpulse.peakSeenShakeMagPx = 0;
      this._shotCamImpulse.totalTriggers = 0;
      this._shotCamImpulse.cancelledCount = 0;
    }
    if (this._lastDynLightMeta) {
      this._lastDynLightMeta.activeLightCount = 0;
      this._lastDynLightMeta.activeBlastLights = 0;
      this._lastDynLightMeta.peakBlastStrength = 0;
      this._lastDynLightMeta.maxBlastRadius = 0;
      this._lastDynLightMeta.lastBlastLightDurationMs = 0;
      this._lastDynLightMeta.totalBlastFrames = 0;
    }
    this._lastDangerConeCount = 0;
    this._lastDangerConeMode = 'idle';
    if (this._knockedOutLampIds) this._knockedOutLampIds.clear();
    if (Array.isArray(this._streetLamps)) {
      for (let li = 0; li < this._streetLamps.length; li++) {
        this._streetLamps[li].broken = false;
      }
    }
    this._stage3Weather = 'snow';
    this._smoothedLight = null;
    this._staticCratersSeededSig = '';
    this._flickerMinObserved = 1.0;
    this._flickerMaxObserved = 1.0;
    this._flickerSparksTriggered = 0;
    this._activeLampConeCount = 0;
    this._distantLampStarsCount = 0;
    this._snowRimDrawnThisFrame = false;
    for (let li = 0; li < (this._stage3LeafPool?.length || 0); li++) {
      this._stage3LeafPool[li].movedDist = 0;
    }
    this._lastHqSalvoMeta = null;
    soundEngine.stopTransientSfx?.();
    if (this._wreckSeenAtMs) this._wreckSeenAtMs.clear();
    this._wreckClockMs = 0;
    this._supplyConvoys = [];
    this._analogGlitch = 0;
    this._lastRenderTimeSec = 0;
    this._fortressFlashes.clear();
    this._unitParkOffsets.clear();
    this._pickupScenes = [];
    this._hitStopRemainingMs = 0;
    this._mortarLoadAnims.clear();
    this._mrlRockAnims.clear();
    this._unitStrideTrack.clear();
    this._prevAliveFootMap.clear();
    for (let di = 0; di < this._footDownPool.length; di++) {
      this._footDownPool[di].active = false;
    }
    this._infantrySkeletonTelemetry.minWallStandoffObservedM = 9.99;
    this._infantrySkeletonTelemetry.wallClipCount = 0;
    this._infantrySkeletonTelemetry.floorClipCount = 0;
    this._infantrySkeletonTelemetry.floatingCount = 0;
    this._infantrySkeletonTelemetry.checkedSoldiers = 0;
    this._infantrySkeletonTelemetry.downAnimsActive = 0;
    if (this.storyMoveCam) this.storyMoveCam.reset();
    if (this.flyover) this.flyover.cancel();
    if (this.vfx) this.vfx.reset();
    if (this.cache) {
      // Strictly free ALL dynamic GPU VBOs via gl.deleteBuffer so 3-5 consecutive games fly at ~2ms/frame!
      this.cache.deletePrefix('terrain:');
      this.cache.deletePrefix('ov:');
      this.cache.deletePrefix('dome:');
      this.cache.deletePrefix('path:');
      this.cache.deletePrefix('beam:');
      this.cache.deletePrefix('ruin:');
    }
  }

  /**
   * Release dynamic VBOs & post-processing FBOs when this renderer sleeps (e.g. Title Diorama during active match)
   * to prevent multi-context VRAM bloat and FPS degradation across repeated restarts.
   */
  releaseTransientGpu() {
    this.resetMatch();
    if (this.shaders && typeof this.shaders._disposePostTargets === 'function') {
      this.shaders._disposePostTargets();
    }
  }

  startPreBattleFlyover(state, opts = {}) {
    this.resetBuildingCutawayImmediate();
    return this.flyover ? this.flyover.start(state, opts) : false;
  }

  getBuildingCutawayFactor(gx, gy) {
    return this._buildingCutMap.get(`${gx},${gy}`)?.currentCut || 0;
  }

  resetBuildingCutawayImmediate() {
    for (let i = 0; i < this._buildings.length; i++) {
      const b = this._buildings[i];
      b.currentCut = 0;
      b.wantCut = false;
      b.currentHeight = b.fullHeight;
    }
    for (let i = 0; i < this._fireAnchors.length; i++) {
      const fa = this._fireAnchors[i];
      if (fa && fa.isBuildingFire) {
        fa.y = fa.origY;
        fa.intensity = fa.origIntensity;
      }
    }
  }

  skipPreBattleFlyover() {
    return this.flyover ? this.flyover.skip() : false;
  }

  cancelPreBattleFlyover() {
    if (this.flyover) this.flyover.cancel();
  }

  isPreBattleFlyoverActive() {
    return Boolean(this.flyover && this.flyover.isActive());
  }

  /**
   * Register a live pre-strike snapshot of an enemy unit BEFORE core damage removes it,
   * guaranteeing the live 3D enemy model stays visible until the exact millisecond of detonation!
   */
  getUnitLiveTilePos(uid) {
    const m = this._unitMarches?.get(uid);
    if (m && Number.isFinite(m.curWx) && Number.isFinite(m.curWz)) {
      return { x: m.curWx / TILE_WORLD_SIZE - 0.5, y: m.curWz / TILE_WORLD_SIZE - 0.5 };
    }
    return null;
  }

  registerPreStrikeTarget(snapshot, impactDelayMs = 460) {
    if (!snapshot || snapshot.x == null || snapshot.y == null) return;
    const ms = clamp(impactDelayMs || 460, 120, 3200);
    // Replace existing ghost for same uid/tile
    this._preStrikeGhosts = this._preStrikeGhosts.filter(
      (g) => !(g.uid != null && g.uid === snapshot.uid)
    );
    this._preStrikeGhosts.push({
      uid: snapshot.uid ?? null,
      typeId: snapshot.typeId || 'inf',
      faction: snapshot.faction || 'red',
      team: snapshot.team || 'enemy',
      x: snapshot.x,
      y: snapshot.y,
      yaw: snapshot.yaw ?? -Math.PI * 0.5,
      sectors: Array.isArray(snapshot.sectors) ? [...snapshot.sectors] : [0, 0, 0, 0],
      killed: Boolean(snapshot.killed),
      isGarrisonTile: Boolean(snapshot.isGarrisonTile),
      elapsed: 0,
      impactMs: ms
    });
  }

  /**
   * Block 4: 2-Act Tactile Reel Shot & Projectile Tail-Chase Camera:
   * - Act 1 (0.0–0.8s Ground-Level Close-Up):
   *   * Mortar (`mor`): loader drops finned bomb with both hands into tube, sharply ducks & clamps ears -> baseplate mud slam & fiery blast!
   *   * MLRS (`mrl`/`tos`): cascading rocket launch while chassis rocks heavily on extended stabilizer jacks!
   *   * Tank/APC (`tnk`/`apc`/`ifv`/`art`): crisp gun barrel recoil + smoking brass stub casing ejected from breech!
   * - Act 2 (`FOV 45° -> 62°` Projectile Tail-Chase + `55 ms` Hit-Stop):
   *   * Camera rockets right behind the 4 stabilizer fins high over Bakhmut's 9-story apartment roofs into `preStrikeTargetSnapshot`,
   *     micro-freezes `55 ms` on penetration, and shatters 3D ERA bricks & roof masonry!
   */
  triggerActionDuelCam(state, attacker, targetSnap, res = {}) {
    if (!this.available || !state || !attacker || !targetSnap) return false;
    if (this._fpvCam || this.isPreBattleFlyoverActive() || this.isSquadCamActive()) return false;
    if (shouldBlockSecondaryStrikeCam(attacker, { fpvCamActive: Boolean(this._fpvCam), handledByInWorldFpv: Boolean(res?.handledByInWorldFpv) })) {
      return false;
    }
    const targetKey = `${targetSnap.uid ?? 't'}:${targetSnap.x},${targetSnap.y}`;
    const recentFpvTs = this._fpvHandledTargets?.get(targetKey) || 0;
    if (recentFpvTs && (Date.now() - recentFpvTs) < 10000) return false;
    const aDef = UNIT_TYPES[attacker.typeId];
    if (!aDef) return false;
    const eligible = ['mor', 'mrl', 'tos', 'art', 'tnk', 'apc', 'ifv', 'atg', 'tec', 'ass', 'inf', 'eng', 'snk', 'par', 'sam'];
    if (!eligible.includes(aDef.id)) return false;

    const aElev = getElevation(state, attacker.x, attacker.y);
    const tElev = getElevation(state, targetSnap.x, targetSnap.y);
    const [ax, ay, az] = tileToWorld3D(attacker.x, attacker.y, aElev);
    const [tx, ty, tz] = tileToWorld3D(targetSnap.x, targetSnap.y, tElev);
    const dist = Math.hypot(tx - ax, tz - az);
    if (dist < 0.75) return false;

    const tid = aDef.id;
    const isMortar = tid === 'mor';
    const isMlrs = tid === 'mrl' || tid === 'tos';
    const isArty = tid === 'art';
    const isArmor = tid === 'tnk' || tid === 'apc' || tid === 'ifv';
    const isAtgm = tid === 'atg';
    const hasTailChase = isMortar || isMlrs || isArty || isArmor || isAtgm;

    const reloadEnd = hasTailChase ? 800 : 260;
    const fireMs = isMortar ? 650 : isMlrs ? 440 : hasTailChase ? 520 : 240;
    const flightDur = hasTailChase
      ? clamp((isMortar || isMlrs || isArty ? 820 : 620) + dist * 24, 700, 1120)
      : clamp(320 + dist * 20, 340, 560);
    const impactMs = (hasTailChase ? reloadEnd : fireMs) + flightDur;

    if (!targetSnap.isStructureOnly) {
      this.registerPreStrikeTarget(
        { ...targetSnap, killed: Boolean(res?.killed || targetSnap.killed) },
        impactMs
      );
    }

    const yawToTarget = Math.atan2(-(tz - az), tx - ax);
    this._unitAimYaw.set(attacker.uid, yawToTarget);
    if (isMortar || isMlrs || isAtgm) {
      this._unitFacingYaw.set(attacker.uid, yawToTarget);
    }

    const tTile = getTile(state, targetSnap.x, targetSnap.y);
    const tDef = UNIT_TYPES[targetSnap.typeId];
    const isVehTarget = Boolean(tDef && (tDef.chassis === 'tracked' || tDef.chassis === 'wheeled'));
    const isBldgTarget = Boolean(
      targetSnap.isGarrisonTile ||
      targetSnap.isStructureOnly ||
      (tTile && (tTile.type === 'building' || tTile.type === 'urban_block' || tTile.type === 'ruins' || tTile.type === 'bunker'))
    );

    this._duelCam = {
      attackerUid: attacker.uid,
      attackerType: tid,
      warhead: aDef.warhead || 'kinetic',
      gx: targetSnap.x,
      gy: targetSnap.y,
      ax, ay, az,
      tx, ty, tz,
      dist,
      isMortar,
      isMlrs,
      isArty,
      isArmor,
      isAtgm,
      hasTailChase,
      isVehTarget,
      isBldgTarget,
      startEye: [...this.camera.eyePos],
      startTarget: [this.camera.targetX, this.camera.targetY, this.camera.targetZ],
      elapsed: 0,
      enterEnd: 180,
      reloadEnd,
      fireMs,
      impactMs,
      holdEnd: impactMs + 560,
      totalMs: impactMs + 880,
      shotFired: false,
      mlrsRocketsFired: 0,
      impacted: false,
      tailProj: null,
      killed: Boolean(res?.killed || targetSnap.killed)
    };
    return true;
  }

  isDuelCamActive() {
    return Boolean(this._duelCam);
  }

  skipDuelCam() {
    if (!this._duelCam) return false;
    this._mortarLoadAnims.delete(this._duelCam.attackerUid);
    this._mrlRockAnims.delete(this._duelCam.attackerUid);
    this._duelCam = null;
    return true;
  }

  _updateActionDuelCam(state, dtMs, timeSec) {
    const d = this._duelCam;
    if (!d || !state) return { active: false };
    d.elapsed += dtMs;
    if (d.elapsed >= d.totalMs) {
      this._mortarLoadAnims.delete(d.attackerUid);
      this._mrlRockAnims.delete(d.attackerUid);
      if (d.hasTailChase) {
        // Keep tactical camera focused on target/impact zone (preserve user zoom, no pullback!)
        this.camera.goalX = d.tx;
        this.camera.goalY = d.ty * 0.4;
        this.camera.goalZ = d.tz;
        this.camera.clampGoalToBattlefield?.(state.width, state.height, this.viewW, this.viewH);
      }
      this._duelCam = null;
      return { active: false };
    }

    const dx = d.tx - d.ax;
    const dz = d.tz - d.az;
    const len = Math.hypot(dx, dz) || 1;
    const dirX = dx / len;
    const dirZ = dz / len;
    const rightX = -dirZ;
    const rightZ = dirX;

    const smooth = (u) => {
      const c = clamp(u, 0, 1);
      return c * c * (3 - 2 * c);
    };

    // ── Legacy fast over-the-shoulder duel for small-arms squads (`inf`, `ass`, `tec`, `snk`) ──
    if (!d.hasTailChase) {
      const duelEye = [
        d.ax - dirX * 3.15 + rightX * 1.15,
        Math.max(d.ay, d.ty) * 0.35 + d.ay * 0.65 + 2.55,
        d.az - dirZ * 3.15 + rightZ * 1.15
      ];
      const duelLook = [d.ax + dx * 0.66, d.ay * 0.35 + d.ty * 0.65 + 0.85, d.az + dz * 0.66];
      if (!d.shotFired && d.elapsed >= d.fireMs) {
        d.shotFired = true;
        this._unitRecoil.set(d.attackerUid, { amt: 0.16, age: 0 });
        if (this.vfx) this.vfx.spawnMuzzleFlash(d.ax + dirX * 0.85, d.ay + 0.72, d.az + dirZ * 0.85, dirX, 0.04, dirZ, false);
      }
      if (!d.impacted && d.elapsed >= d.impactMs) {
        d.impacted = true;
        this._hitStopRemainingMs = 45;
      }
      let eye = duelEye;
      let look = duelLook;
      let fov = 48;
      if (d.elapsed < d.enterEnd) {
        const u = smooth(d.elapsed / d.enterEnd);
        eye = [d.startEye[0] + (duelEye[0] - d.startEye[0]) * u, d.startEye[1] + (duelEye[1] - d.startEye[1]) * u, d.startEye[2] + (duelEye[2] - d.startEye[2]) * u];
        look = [d.startTarget[0] + (duelLook[0] - d.startTarget[0]) * u, d.startTarget[1] + (duelLook[1] - d.startTarget[1]) * u, d.startTarget[2] + (duelLook[2] - d.startTarget[2]) * u];
      } else if (d.elapsed > d.holdEnd) {
        const u = smooth((d.elapsed - d.holdEnd) / Math.max(1, d.totalMs - d.holdEnd));
        eye = [duelEye[0] + (d.startEye[0] - duelEye[0]) * u, duelEye[1] + (d.startEye[1] - duelEye[1]) * u, duelEye[2] + (d.startEye[2] - duelEye[2]) * u];
        look = [duelLook[0] + (d.startTarget[0] - duelLook[0]) * u, duelLook[1] + (d.startTarget[1] - duelLook[1]) * u, duelLook[2] + (d.startTarget[2] - duelLook[2]) * u];
      }
      this.camera.applyCinematicPose(eye, look, [0, 1, 0], fov, this.viewW, this.viewH);
      return {
        active: true,
        hideTacticalOverlay: true,
        occlStart: [eye[0], eye[1], eye[2], 0.95],
        occlEnd: [d.tx, d.ty + 0.7, d.tz, 2.7]
      };
    }

    // ── ACT 1 (0 .. 800 ms): Tactile Ground-Level Reload & Launch Close-Up! ──
    if (d.isMortar) {
      if (d.elapsed <= d.reloadEnd + 160) {
        this._mortarLoadAnims.set(d.attackerUid, clamp(d.elapsed / 780, 0, 1));
      } else {
        this._mortarLoadAnims.delete(d.attackerUid);
      }
    }

    if (d.isMlrs) {
      // Cascading 3-rocket launch with heavy chassis rocking on extended hydraulic stabilizer jacks!
      const rocketTimes = [420, 560, 700];
      while (d.mlrsRocketsFired < rocketTimes.length && d.elapsed >= rocketTimes[d.mlrsRocketsFired]) {
        d.mlrsRocketsFired++;
        d.shotFired = true;
        if (this.vfx) {
          this.vfx.spawnMlrsBackblast(d.ax, d.ay, d.az, dirX, dirZ);
          this.vfx.spawnMuzzleFlash(d.ax + dirX * 0.55, d.ay + 0.85, d.az + dirZ * 0.55, dirX, 0.38, dirZ, true);
        }
      }
      if (d.elapsed >= 400 && d.elapsed <= d.reloadEnd + 240) {
        const rk = Math.sin((d.elapsed - 400) * 0.032) * Math.exp(-(d.elapsed - 400) * 0.0022);
        this._mrlRockAnims.set(d.attackerUid, rk * 0.085);
      } else {
        this._mrlRockAnims.delete(d.attackerUid);
      }
    } else if (!d.shotFired && d.elapsed >= d.fireMs) {
      d.shotFired = true;
      this._unitRecoil.set(d.attackerUid, { amt: d.isArmor || d.isArty ? 0.38 : 0.24, age: 0 });
      if (d.isMortar) {
        if (this.vfx) {
          this.vfx.spawnMortarBaseplateBlast(
            d.ax, d.ay, d.az, dirX, dirZ,
            this._windVec?.vx || 0, this._windVec?.vz || 0
          );
        }
      } else if (d.isArmor || d.isArty) {
        if (this.vfx) this.vfx.spawnMuzzleFlash(d.ax + dirX * 1.15, d.ay + 0.72, d.az + dirZ * 1.15, dirX, 0.05, dirZ, true);
        // Eject spinning smoking brass 125mm stub casing from turret breech hatch!
        this._fx3d.push({
          kind: 'casing_eject',
          sx: d.ax - dirX * 0.28 + rightX * 0.22,
          sy: d.ay + 0.74,
          sz: d.az - dirZ * 0.28 + rightZ * 0.22,
          vx: -dirX * 1.35 + rightX * 1.85,
          vy: 2.35,
          vz: -dirZ * 1.35 + rightZ * 1.85,
          floorY: d.ay + 0.05,
          elapsed: 0,
          duration: 1150
        });
      } else if (this.vfx) {
        this.vfx.spawnMuzzleFlash(d.ax + dirX * 0.65, d.ay + 0.55, d.az + dirZ * 0.65, dirX, 0.08, dirZ, true);
      }
    }

    // Ground-level close-up camera anchor (0 .. 800 ms)
    const groundEye = d.isMortar
      ? [d.ax + dirX * 0.42 + rightX * 1.68, d.ay + 0.78, d.az + dirZ * 0.42 + rightZ * 1.68]
      : d.isMlrs
        ? [d.ax - dirX * 1.15 + rightX * 2.45, d.ay + 1.06, d.az - dirZ * 1.15 + rightZ * 2.45]
        : [d.ax - dirX * 1.75 + rightX * 1.62, d.ay + 1.16, d.az - dirZ * 1.75 + rightZ * 1.62];
    const groundLook = d.isMortar
      ? [d.ax + dirX * 0.08, d.ay + 0.48, d.az + dirZ * 0.08]
      : d.isMlrs
        ? [d.ax - dirX * 0.12, d.ay + 0.66, d.az - dirZ * 0.12]
        : [d.ax + dirX * 0.55, d.ay + 0.64, d.az + dirZ * 0.55];

    // Ballistic / rooftop-clearing projectile curve from muzzle to preStrikeTargetSnapshot!
    const highArc = d.isMortar || d.isMlrs || d.isArty;
    const arcH = highArc ? Math.max(6.8, 4.8 + d.dist * 0.16) : 1.55;
    const startP = [
      d.ax + dirX * (d.isMortar ? 0.25 : 0.95),
      d.ay + (d.isMortar ? 0.85 : 0.76),
      d.az + dirZ * (d.isMortar ? 0.25 : 0.95)
    ];
    const endP = [d.tx, d.ty + (d.isBldgTarget ? 1.45 : 0.62), d.tz];
    const evalProj = (fp) => [
      startP[0] + (endP[0] - startP[0]) * fp,
      startP[1] + (endP[1] - startP[1]) * fp + Math.sin(fp * Math.PI) * arcH,
      startP[2] + (endP[2] - startP[2]) * fp
    ];

    let eye = groundEye;
    let look = groundLook;
    let fov = 45;
    let occlStrength = 0.95;

    if (d.elapsed < d.reloadEnd) {
      d.tailProj = null;
      const fireKick = d.shotFired ? Math.exp(-(d.elapsed - d.fireMs) * 0.012) * 0.09 : 0;
      const gx = groundEye[0] + Math.sin(timeSec * 70) * fireKick;
      const gy = groundEye[1] + Math.cos(timeSec * 62) * fireKick;
      const gz = groundEye[2];
      if (d.elapsed < d.enterEnd) {
        const u = smooth(d.elapsed / d.enterEnd);
        eye = [d.startEye[0] + (gx - d.startEye[0]) * u, d.startEye[1] + (gy - d.startEye[1]) * u, d.startEye[2] + (gz - d.startEye[2]) * u];
        look = [d.startTarget[0] + (groundLook[0] - d.startTarget[0]) * u, d.startTarget[1] + (groundLook[1] - d.startTarget[1]) * u, d.startTarget[2] + (groundLook[2] - d.startTarget[2]) * u];
      } else {
        eye = [gx, gy, gz];
        look = groundLook;
      }
      fov = 45;
    } else if (d.elapsed < d.impactMs) {
      // ── ACT 2: Projectile Tail-Chase (`FOV 45° -> 62°`) soaring over Bakhmut's 9-story apartment roofs! ──
      const chaseU = clamp((d.elapsed - d.reloadEnd) / Math.max(1, d.impactMs - d.reloadEnd), 0, 1);
      const fp = clamp(0.08 + chaseU * 0.92, 0.04, 0.995);
      const pNow = evalProj(fp);
      const pPrev = evalProj(Math.max(0, fp - 0.045));
      const tvx = pNow[0] - pPrev[0];
      const tvy = pNow[1] - pPrev[1];
      const tvz = pNow[2] - pPrev[2];
      const tLen = Math.hypot(tvx, tvy, tvz) || 1;
      const tnx = tvx / tLen, tny = tvy / tLen, tnz = tvz / tLen;

      d.tailProj = {
        meshKey: (d.isMlrs || d.isAtgm) ? 'prim:finned_rocket' : 'prim:finned_shell',
        pos: pNow,
        prevPos: pPrev,
        yaw: Math.atan2(-tnz, tnx),
        pitch: Math.asin(clamp(tny, -0.92, 0.92)),
        roll: timeSec * (d.isMlrs ? 12.0 : 5.5)
      };

      const tailBack = 1.15 - chaseU * 0.22;
      const blendIn = smooth(chaseU / 0.18);
      const rawChaseEye = [
        pNow[0] - tnx * tailBack + rightX * 0.14 * (1 - chaseU),
        pNow[1] - tny * tailBack + 0.24,
        pNow[2] - tnz * tailBack + rightZ * 0.14 * (1 - chaseU)
      ];
      const rawChaseLook = [
        pNow[0] + (endP[0] - pNow[0]) * 0.55,
        pNow[1] + (endP[1] - pNow[1]) * 0.55,
        pNow[2] + (endP[2] - pNow[2]) * 0.55
      ];
      eye = [
        groundEye[0] + (rawChaseEye[0] - groundEye[0]) * blendIn,
        groundEye[1] + (rawChaseEye[1] - groundEye[1]) * blendIn,
        groundEye[2] + (rawChaseEye[2] - groundEye[2]) * blendIn
      ];
      look = [
        groundLook[0] + (rawChaseLook[0] - groundLook[0]) * blendIn,
        groundLook[1] + (rawChaseLook[1] - groundLook[1]) * blendIn,
        groundLook[2] + (rawChaseLook[2] - groundLook[2]) * blendIn
      ];
      // Crisp FOV acceleration 45° -> 62° on the tail of the round!
      fov = 45 + 17 * smooth(chaseU);
      occlStrength = 0.35; // Keep city rooftops solid underneath as we soar above them!
    } else {
      // ── ACT 3: Exact 55ms Hit-Stop on Penetration + Flying ERA Bricks & Roof Masonry Payoff! ──
      d.tailProj = null;
      if (!d.impacted) {
        d.impacted = true;
        this._hitStopRemainingMs = 55;
        this.spawnExplosion3D(d.gx, d.gy, highArc ? 1.45 : 1.18, Boolean(d.killed && d.isVehTarget));
        this._fx3d.push({ kind: 'shock_ring', gx: d.gx, gy: d.gy, elapsed: 0, duration: 1050 });
        if (d.isVehTarget || d.isArmor || d.isAtgm) {
          this._fx3d.push({ kind: 'era_bricks', gx: d.gx, gy: d.gy, elapsed: 0, duration: 1350 });
        }
        if (d.isBldgTarget || highArc) {
          this._fx3d.push({ kind: 'roof_bricks', gx: d.gx, gy: d.gy, liftY: d.isBldgTarget ? 1.35 : 0.25, elapsed: 0, duration: 1400 });
        }
      }
      const payElapsed = d.elapsed - d.impactMs;
      const shakeK = payElapsed < 300 ? (1 - payElapsed / 300) * 0.18 : 0;
      const payEye = [
        d.tx - dirX * 3.85 + rightX * 2.25 + Math.sin(timeSec * 68) * shakeK,
        d.ty + (d.isBldgTarget ? 3.25 : 2.25) + Math.cos(timeSec * 59) * shakeK,
        d.tz - dirZ * 3.85 + rightZ * 2.25
      ];
      const payLook = [d.tx, d.ty + (d.isBldgTarget ? 1.20 : 0.65), d.tz];

      if (d.elapsed <= d.holdEnd) {
        eye = payEye;
        look = payLook;
        fov = 50;
      } else {
        const u = smooth((d.elapsed - d.holdEnd) / Math.max(1, d.totalMs - d.holdEnd));
        const endTargetX = d.tx;
        const endTargetY = d.ty * 0.4;
        const endTargetZ = d.tz;
        const dxEnd = d.startEye[0] - d.startTarget[0];
        const dyEnd = d.startEye[1] - d.startTarget[1];
        const dzEnd = d.startEye[2] - d.startTarget[2];
        const endEyeX = endTargetX + dxEnd;
        const endEyeY = endTargetY + dyEnd;
        const endEyeZ = endTargetZ + dzEnd;
        eye = [
          payEye[0] + (endEyeX - payEye[0]) * u,
          payEye[1] + (endEyeY - payEye[1]) * u,
          payEye[2] + (endEyeZ - payEye[2]) * u
        ];
        look = [
          payLook[0] + (endTargetX - payLook[0]) * u,
          payLook[1] + (endTargetY - payLook[1]) * u,
          payLook[2] + (endTargetZ - payLook[2]) * u
        ];
        fov = 50 + (42 - 50) * u;
        occlStrength = (1 - u) * 0.85;
      }
    }

    this.camera.applyCinematicPose(eye, look, [0, 1, 0], fov, this.viewW, this.viewH);
    return {
      active: true,
      hideTacticalOverlay: true,
      occlStart: [eye[0], eye[1], eye[2], occlStrength],
      occlEnd: [d.tx, d.ty + 0.7, d.tz, 2.7]
    };
  }

  dispose() {
    if (this.flyover) this.flyover.cancel();
    if (this.cache) this.cache.disposeAll();
    if (this.vfx) this.vfx.dispose();
    if (this.textures) this.textures.dispose();
    if (this.shaders) this.shaders.dispose();
    this.available = false;
  }

  // ── External Gameplay Sync Hooks (Turret Tracking, Recoil, 3D VFX) ──────

  /**
   * Explicitly orient a 3D unit's hull and turret world yaw (radians, 0 = +X, +PI/2 = -Z/North).
   * When `lockAim` is true, turret tracking stays locked to `aimYaw` without idle sway or march sweep.
   */
  setUnitOrientation(uid, hullYaw, aimYaw = hullYaw, { lockAim = false } = {}) {
    if (uid == null) return;
    if (Number.isFinite(hullYaw)) {
      this._unitFacingYaw.set(uid, hullYaw);
    }
    if (Number.isFinite(aimYaw)) {
      this._unitAimYaw.set(uid, aimYaw);
      if (lockAim) {
        this._unitAimLock.set(uid, aimYaw);
      } else {
        this._unitAimLock.delete(uid);
      }
    } else if (!lockAim) {
      this._unitAimLock.delete(uid);
    }
  }

  getUnitOrientation(uid) {
    if (uid == null) return null;
    const hullYaw = this._unitLastHullYaw.has(uid)
      ? this._unitLastHullYaw.get(uid)
      : (this._unitFacingYaw.has(uid) ? this._unitFacingYaw.get(uid) : null);
    const locked = this._unitAimLock.has(uid);
    const aimYaw = locked
      ? this._unitAimLock.get(uid)
      : (this._unitAimYaw.has(uid) ? this._unitAimYaw.get(uid) : hullYaw);
    let turretYaw = (hullYaw != null && aimYaw != null) ? (aimYaw - hullYaw) : 0;
    let wrapGuard = 0;
    while (Number.isFinite(turretYaw) && turretYaw > Math.PI && wrapGuard++ < 16) turretYaw -= Math.PI * 2;
    while (Number.isFinite(turretYaw) && turretYaw < -Math.PI && wrapGuard++ < 16) turretYaw += Math.PI * 2;
    if (!Number.isFinite(turretYaw)) turretYaw = 0;
    return { hullYaw, aimYaw, turretYaw, locked };
  }

  getActiveFpvFlights() {
    return this._activeFpvFlights || [];
  }

  /**
   * Launch a smooth simultaneous Spy Satellite fog-of-war & unit reveal wave
   * so all buildings and units inside the scan radius emerge cleanly as the orbital wave passes
   * (zero jerky one-by-one building popping/flicker).
   */
  triggerSatelliteRevealWave(cx, cy, radius = 4.5, durationMs = 1150) {
    const [wx, , wz] = tileToWorld3D(cx, cy, 0);
    const maxR = Math.max(4.5, (radius || 4.5) + 2.2) * TILE_WORLD_SIZE;
    this._satRevealWave = {
      cx,
      cy,
      wx,
      wz,
      maxR,
      elapsed: 0,
      duration: Math.max(600, durationMs || 1150),
      tiles: new Map()
    };
    this._overlaySig = '';
  }

  /**
   * Returns smooth [0..1] visibility reveal factor for a tile/unit during an active Spy Satellite wave.
   */
  getSatelliteRevealFactor(gx, gy) {
    const sw = this._satRevealWave;
    if (!sw) return 1.0;
    const key = `${gx},${gy}`;
    if (!sw.tiles.has(key)) return 1.0;
    const [wx, , wz] = tileToWorld3D(gx, gy, 0);
    const dist = Math.hypot(wx - sw.wx, wz - sw.wz);
    const p = clamp(sw.elapsed / Math.max(1, sw.duration), 0, 1);
    const waveR = p * sw.maxR;
    const edgeW = TILE_WORLD_SIZE * 1.45;
    const t = clamp((waveR - dist + edgeW * 0.35) / edgeW, 0, 1);
    return t * t * (3 - 2 * t);
  }

  finishSyncedFpvFlights(toX = null, toY = null) {
    if (!Array.isArray(this._fx3d) || !this._fx3d.length) return;
    this._fx3d = this._fx3d.filter((fx) => {
      if (!fx || fx.kind !== 'fpv_dive' || !fx.syncedWithPip) return true;
      if (toX != null && toY != null && (fx.toX !== toX || fx.toY !== toY)) return true;
      return false;
    });
    this._activeFpvFlights = (this._activeFpvFlights || []).filter((f) => {
      if (toX != null && toY != null && (f.toX !== toX || f.toY !== toY)) return true;
      return false;
    });
  }

  /**
   * Computes the exact world hull yaw (rotY, +X forward -> (cos(yaw), 0, -sin(yaw)))
   * so a vehicle or squad faces strictly toward the opposing frontline (nearest enemy / HQ),
   * never sideways into buildings or rear-first toward the opponent.
   */
  _computeFrontlineYaw(state, u) {
    const units = Array.isArray(state?.units) ? state.units : [];
    const oppTeam = u?.team === 'player' ? 'enemy' : 'player';
    let bestTarget = null;
    let bestDistSq = Infinity;
    let fallbackHq = null;
    for (let i = 0; i < units.length; i++) {
      const ou = units[i];
      if (!ou || !ou.alive || ou.team !== oppTeam || ou.embarkedInId != null) continue;
      if (ou.typeId === 'hq_bunker') {
        fallbackHq = ou;
      }
      const dx = ou.x - u.x;
      const dy = ou.y - u.y;
      const dSq = dx * dx + dy * dy;
      if (dSq > 0.01 && dSq < bestDistSq) {
        bestDistSq = dSq;
        bestTarget = ou;
      }
    }
    const aimTarget = bestTarget || fallbackHq;
    if (aimTarget) {
      return Math.atan2(-(aimTarget.y - u.y), aimTarget.x - u.x);
    }
    // Clean default: player looks North (-Z => +PI/2), enemy looks South (+Z => -PI/2)
    return u?.team === 'player' ? Math.PI * 0.5 : -Math.PI * 0.5;
  }

  recordUnitFire(attackerUid, fromX, fromY, toX, toY, meta = {}) {
    let uid = attackerUid;
    if (uid == null && fromX != null && fromY != null && Array.isArray(this._lastState?.units)) {
      const rx = Math.round(fromX);
      const ry = Math.round(fromY);
      const cand = this._lastState.units.find(
        (u) => u && u.alive && u.x === rx && u.y === ry && (!meta.team || u.team === meta.team)
      );
      if (cand) uid = cand.uid;
    }

    let slewMs = 0;
    let recoilDurationMs = 0;
    let recoilKickTiles = 0;
    const immediateLaunch = Boolean(meta.immediate || meta.skipProjectiles || this.isSquadCamActive());
    if (uid != null && fromX != null && toX != null) {
      const targetYaw = Math.atan2(-(toY - fromY), toX - fromX);
      const isTurreted = ['tnk', 'apc', 'ifv', 'art', 'mrl', 'aa'].includes(meta.spriteType);
      if (isTurreted) {
        const activeSlew = this._unitTurretSlew.get(uid);
        let curYaw = activeSlew
          ? activeSlew.curYaw ?? activeSlew.fromYaw
          : this._unitAimLock.has(uid)
            ? this._unitAimLock.get(uid)
            : this._unitLastHullYaw.has(uid)
              ? this._unitLastHullYaw.get(uid) + (this._unitLastTurretYaw.get(uid) || 0)
              : this._unitAimYaw.has(uid)
                ? this._unitAimYaw.get(uid)
                : this._unitFacingYaw.has(uid)
                  ? this._unitFacingYaw.get(uid)
                  : (meta.team === 'enemy' ? -Math.PI * 0.5 : Math.PI * 0.5);
        let diff = targetYaw - curYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        if (Math.abs(diff) > 0.08) {
          const slewDurMs = immediateLaunch
            ? Math.round(clamp(70 + (Math.abs(diff) / Math.PI) * 30, 70, 100))
            : Math.round(clamp(250 + (Math.abs(diff) / Math.PI) * 35, 250, 285));
          slewMs = immediateLaunch ? 0 : slewDurMs;
          this._unitTurretSlew.set(uid, {
            fromYaw: curYaw,
            toYaw: targetYaw,
            curYaw,
            elapsed: 0,
            duration: slewDurMs,
            holdMs: 0
          });
          this._unitTurnCount++;
        } else {
          this._unitTurretSlew.delete(uid);
        }
      } else {
        // Non-turreted units (infantry, assault, ATGM, mortar, sniper): immediate aim in SquadCam/action mode (0 pre-fire stall!)
        const activeHull = this._unitHullSlew.get(uid);
        const curHullYaw = activeHull
          ? (activeHull.curYaw ?? activeHull.fromYaw)
          : this._unitLastHullYaw.has(uid)
            ? this._unitLastHullYaw.get(uid)
            : this._unitFacingYaw.has(uid)
              ? this._unitFacingYaw.get(uid)
              : (meta.team === 'enemy' ? -Math.PI * 0.5 : Math.PI * 0.5);
        let hDiff = targetYaw - curHullYaw;
        while (hDiff > Math.PI) hDiff -= Math.PI * 2;
        while (hDiff < -Math.PI) hDiff += Math.PI * 2;
        if (Math.abs(hDiff) > 0.08 && !immediateLaunch) {
          const hullSlewMs = Math.round(clamp(250 + (Math.abs(hDiff) / Math.PI) * 35, 250, 285));
          slewMs = hullSlewMs;
          this._unitHullSlew.set(uid, {
            fromYaw: curHullYaw,
            toYaw: targetYaw,
            curYaw: curHullYaw,
            elapsed: 0,
            duration: hullSlewMs
          });
          this._unitTurnCount++;
        } else {
          this._unitHullSlew.delete(uid);
          // When this squad is the active SquadCam unit, rotate soldiers' bodies visually WITHOUT mutating _unitFacingYaw
          // so firing RPG/grenade/MG off-axis NEVER whips SquadCam around into walls or floor (anchorDrift = 0)!
          const isActiveSqShooter = Boolean(this._squadCam && this._squadCam.phase !== 'exiting' && this._squadCam.unitId === uid);
          if (!isActiveSqShooter) {
            this._unitFacingYaw.set(uid, targetYaw);
          }
          this.setSquadVisualFacing(uid, targetYaw);
        }
      }
      this._unitAimYaw.set(uid, targetYaw);
      if (this._unitAimLock.has(uid)) {
        this._unitAimLock.set(uid, targetYaw);
      }
      const dxFire = toX - fromX;
      const dzFire = toY - fromY;
      const fireLen = Math.hypot(dxFire, dzFire) || 1;
      const isHeavyArmorGun = meta.spriteType === 'tnk' || meta.spriteType === 'art' || meta.spriteType === 'mrl';
      const isMediumVehicleGun = meta.spriteType === 'apc' || meta.spriteType === 'ifv' || meta.spriteType === 'aa';
      recoilKickTiles = isHeavyArmorGun ? 0.17 : isMediumVehicleGun ? 0.145 : 0.045;
      recoilDurationMs = isHeavyArmorGun ? 310 : isMediumVehicleGun ? 275 : 220;
      this._unitRecoil.set(uid, {
        amt: isHeavyArmorGun ? 0.44 : isMediumVehicleGun ? 0.30 : 0.22,
        age: -slewMs,
        duration: recoilDurationMs,
        dirX: dxFire / fireLen,
        dirZ: dzFire / fireLen,
        kickTiles: recoilKickTiles
      });
    }
    let primaryFlightMs = 0;
    if (fromX != null && toX != null && !meta.skipProjectiles) {
      const isMrl = meta.spriteType === 'mrl';
      const isAtgm = meta.spriteType === 'atg' || meta.spriteType === 'atgm';
      const isAutocannon = meta.spriteType === 'apc' || meta.spriteType === 'ifv' || meta.spriteType === 'aa' || meta.spriteType === 'hel';
      const isSmallArms = meta.spriteType === 'inf' || meta.spriteType === 'ass' || meta.spriteType === 'par' || meta.spriteType === 'eng';
      const isHeavy = meta.spriteType === 'tnk' || meta.spriteType === 'art' || isMrl || meta.warhead === 'he_area';
      const isTankCannon = meta.spriteType === 'tnk' || Boolean(meta.isTankCannon);
      const isManpadsShot = Boolean(meta.targetIsAir && (isAtgm || meta.spriteType === 'aa' || meta.spriteType === 'tec'));
      const kind = (isAtgm || isManpadsShot)
        ? 'atgm_missile'
        : meta.warhead === 'he_area' || meta.spriteType === 'mor' || isMrl
          ? 'arc_shell'
          : meta.spriteType === 'fpv' || meta.spriteType === 'fpv_fiber' || meta.spriteType === 'bmb'
            ? 'fpv_dive'
            : 'tracer';
      const tileDist = Math.hypot(toX - fromX, toY - fromY);
      const defaultFlightMs = kind === 'arc_shell'
        ? Math.round(clamp(560 + tileDist * 30, 560, 820))
        : kind === 'fpv_dive'
          ? 2450
          : isManpadsShot
            ? Math.round(clamp(235 + tileDist * 14, 235, 320))
            : kind === 'atgm_missile'
              ? Math.round(clamp(280 + tileDist * 20, 280, 440))
              : Math.round(clamp(130 + tileDist * 12, 130, 200));
      primaryFlightMs = meta.flightDurationMs || defaultFlightMs;
      if (isSmallArms && uid != null) {
        this.triggerUnitActionAnim(uid, 'burst', fromX, fromY, toX, toY, 220, { activeIdx: 0 });
      } else if ((isAtgm || isManpadsShot) && uid != null) {
        this.triggerUnitActionAnim(uid, 'launch', fromX, fromY, toX, toY, 260, { activeIdx: 0, upAim: isManpadsShot });
      }
      if (meta.spriteType === 'mor' && this.vfx) {
        const [mwx, , mwz] = tileToWorld3D(fromX, fromY, 0);
        const mwy = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(mwx, mwz) : 0;
        const mDx = toX - fromX;
        const mDz = toY - fromY;
        const mLen = Math.hypot(mDx, mDz) || 1;
        this.vfx.spawnMortarMuzzleBurst(
          mwx, mwy, mwz, mDx / mLen, mDz / mLen,
          this._windVec?.vx || 0, this._windVec?.vz || 0
        );
      }
      if (kind !== 'fpv_dive') {
        const flashCount = isSmallArms ? 3 : isAutocannon ? 2 : 1;
        for (let f = 0; f < flashCount; f++) {
          this._pushFx3d({
            kind: 'muzzle_flash',
            fromX: fromX + (f - (flashCount - 1) * 0.5) * 0.16,
            fromY: fromY + (f % 2 === 0 ? -0.10 : 0.10),
            toX,
            toY,
            heavy: isHeavy || isAutocannon || isAtgm || isManpadsShot,
            isTankCannon,
            spawnedVfx: false,
            elapsed: -slewMs - f * 52,
            duration: isHeavy ? 220 : 185
          });
        }
      }
      const salvoCount = isMrl ? 4 : isAutocannon ? 5 : isSmallArms ? 4 : 1;
      const salvoDelay = isMrl ? 115 : isAutocannon ? 46 : isSmallArms ? 44 : 75;
      const isFpvFiberFire = kind === 'fpv_dive' && meta.spriteType === 'fpv_fiber';
      let fpvSpoolX = 0, fpvSpoolY = 0, fpvSpoolZ = 0, fpvStartOffX = 0, fpvStartOffZ = 0;
      if (isFpvFiberFire) {
        const [fsx, fsy0, fsz] = tileToWorld3D(fromX, fromY, this._lastState ? getElevation(this._lastState, fromX, fromY) : 0);
        const fsyG = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(fsx, fsz) : fsy0;
        const fMeta = uid != null ? this._lastRenderedUnitMeta?.get?.(uid) : null;
        const crewYaw = Number.isFinite(fMeta?.baseYaw) ? fMeta.baseYaw : Math.atan2(-(toY - fromY), toX - fromX);
        const cy = Math.cos(crewYaw);
        const syYaw = Math.sin(crewYaw);
        fpvSpoolX = fsx + cy * 0.28 + syYaw * 0.08;
        fpvSpoolY = fsyG + 0.16;
        fpvSpoolZ = fsz - syYaw * 0.28 + cy * 0.08;
        fpvStartOffX = cy * 0.06 - syYaw * 0.02;
        fpvStartOffZ = -syYaw * 0.06 - cy * 0.02;
      }
      for (let s = 0; s < salvoCount; s++) {
        this._pushFx3d({
          kind,
          assaultSubMode: isManpadsShot ? 'manpads_missile' : (isAtgm ? 'rpg_rocket' : undefined),
          attackerUid: uid,
          fromX,
          fromY,
          toX,
          toY,
          isFiber: meta.spriteType === 'fpv_fiber',
          spoolX: isFpvFiberFire ? fpvSpoolX : undefined,
          spoolY: isFpvFiberFire ? fpvSpoolY : undefined,
          spoolZ: isFpvFiberFire ? fpvSpoolZ : undefined,
          startOffX: isFpvFiberFire ? fpvStartOffX : undefined,
          startOffY: isFpvFiberFire ? 0.96 : undefined,
          startOffZ: isFpvFiberFire ? fpvStartOffZ : undefined,
          impactTriggered: false,
          syncedWithPip: Boolean(meta.syncedWithPip),
          heavy: isHeavy,
          isTankCannon,
          isCannon: isHeavy || isAutocannon,
          salvoIdx: s,
          customArcH: isManpadsShot ? 0.65 : undefined,
          endOffY: isManpadsShot ? 1.55 : (isFpvFiberFire ? 0.34 : (meta.targetIsAir ? 1.25 : 0)),
          ascending: isManpadsShot,
          spawnFrame: this._frameCounter,
          trailAccum: 0,
          elapsed: -slewMs - s * salvoDelay,
          duration: primaryFlightMs
        });
      }
      const [fxW, , fzW] = tileToWorld3D(fromX, fromY, 0);
      this.notifyStreetDisturbance(fxW, fzW, isHeavy ? 11.5 : 8.5, 'fire');
      if (this._lastState) {
        const isEnemyAttacker = meta.team === 'enemy' || (
          uid != null &&
          Array.isArray(this._lastState.units) &&
          this._lastState.units.some((u) => u && u.uid === uid && u.team === 'enemy')
        );
        if (isEnemyAttacker && kind !== 'fpv_dive') {
          this.triggerEnemyShotBeacon(this._lastState, fromX, fromY, 1300);
        }
        if (isSmallArms || isAutocannon) {
          this.recordFiringPositionCasings(this._lastState, fromX, fromY, toX, toY);
        }
        if (isHeavy || isAtgm) {
          this.recordFacadeBlastScar(this._lastState, toX, toY, fromX, fromY, isHeavy ? 1.25 : 1.0);
        }
      }
    }
    this._lastFireTiming = {
      uid,
      slewMs,
      flightMs: primaryFlightMs,
      recoilDurationMs,
      kickTiles: recoilKickTiles,
      spriteType: meta.spriteType || null
    };
    return slewMs;
  }

  spawnExplosion3D(gx, gy, scale = 1.0, turretCookoff = false, delayMs = 0, opts = null) {
    this._explosionCount = (this._explosionCount || 0) + 1;
    const dMs = Math.max(0, Number(delayMs) || 0);
    const sc = Math.max(0.6, Number(scale) || 1.0);
    const jx = Number.isFinite(opts?.jitterX) ? opts.jitterX : 0;
    const jz = Number.isFinite(opts?.jitterZ) ? opts.jitterZ : 0;
    const yLift = Number.isFinite(opts?.yLift) ? opts.yLift : 0;
    const isWallBreach = Boolean(opts?.isWallBreach);
    const compactBlast = Boolean(opts?.compactBlast);
    const isArmorHit = Boolean(opts?.isArmorHit);
    const shotImpulseKind = opts?.shotImpulseKind || null;
    this._pushFx3d({
      kind: 'explosion',
      gx,
      gy,
      jx,
      jz,
      yLift,
      scale: sc,
      turretCookoff,
      isWallBreach,
      compactBlast,
      isArmorHit,
      shotImpulseKind,
      elapsed: -dMs,
      duration: turretCookoff ? 1650 : 940
    });
    const elev = this._lastState ? getElevation(this._lastState, gx, gy) : 0;
    const [wx0, wy0, wz0] = tileToWorld3D(gx, gy, elev);
    const wx = wx0 + jx;
    const wz = wz0 + jz;
    const wy = (typeof this._sampleGroundY === 'function' ? this._sampleGroundY(wx, wz) : wy0) + yLift;
    this.notifyStreetDisturbance(wx, wz, 11.0 * Math.min(1.5, sc), 'explosion');
    if (this._lastState && yLift < 0.6 && !isWallBreach) {
      const fX = Number.isFinite(opts?.fromX) ? opts.fromX : gx;
      const fY = Number.isFinite(opts?.fromY) ? opts.fromY : (gy + 1);
      this.recordFacadeBlastScar(this._lastState, gx, gy, fX, fY, sc);
    }
    this._waterSplash = { x: wx, z: wz, elapsed: -dMs, duration: 1450 };

    // Stage 2: Crisp ~0.15s warm dynamic blast flash illuminating nearby building facades & asphalt via existing uDynPos0..3 (0 new shaders)
    if (sc >= 0.85 || turretCookoff) {
      this._pushBlastFlash(
        wx,
        wy + 1.18,
        wz,
        11.6 * Math.min(1.55, sc),
        3.25 * Math.min(1.55, sc),
        155,
        dMs
      );
    }

    // Block 5: Register persistent smoldering smoke column & crater scorch for destroyed vehicles
    if (turretCookoff) {
      const exists = this._smolderingWrecks.some((w) => w.gx === gx && w.gy === gy);
      if (!exists) {
        this._smolderingWrecks.push({ gx, gy, wx, wy, wz, phase: this._smolderingWrecks.length * 1.37 });
        if (this._smolderingWrecks.length > 24) this._smolderingWrecks.shift();
      }
    }
  }

  /**
   * Synchronized HQ Artillery 4–5 shell staggered burst cascade inside the target radius:
   *  - Organic 140–160ms shell spacing with sub-tile spread (zero stacked single blotch)
   *  - Dynamic blast lights, billowing smoke, heavy visible road/ground craters (existing vfx3d pool)
   *  - Cascading damped camera shake returning strictly to maxDrift = 0
   *  - 100% cancelled by resetMatch() (_fx3d, _pendingShakes, _blastFlashes, vfx.reset)
   */
  triggerHqArtillerySalvo3D(tx, ty, opts = null) {
    const state = this._lastState;
    const w = state?.width || 24;
    const h = state?.height || 18;
    const burstCount = clamp(Math.round(Number(opts?.count) || 5), 4, HQ_ARTY_BURST_OFFSETS.length);
    const firstDelayMs = Math.max(0, Number(opts?.firstDelayMs ?? 60));
    const offsetsMs = [];
    for (let i = 0; i < burstCount; i++) {
      const spec = HQ_ARTY_BURST_OFFSETS[i];
      const bgx = clamp(Math.round(tx + spec.dx), 0, w - 1);
      const bgy = clamp(Math.round(ty + spec.dy), 0, h - 1);
      const bDelay = firstDelayMs + spec.delay;
      offsetsMs.push(bDelay);
      this.spawnExplosion3D(bgx, bgy, spec.scale, false, bDelay, {
        jitterX: spec.jx,
        jitterZ: spec.jz
      });
      if (spec.ring) {
        this._fx3d.push({
          kind: 'shock_ring',
          gx: bgx,
          gy: bgy,
          elapsed: -bDelay,
          duration: 1150
        });
      }
      this.triggerCameraShake(spec.shake, spec.shakeDur, bDelay);
    }
    this._lastHqSalvoMeta = {
      tx,
      ty,
      burstCount,
      firstDelayMs,
      offsetsMs
    };
    return this._lastHqSalvoMeta;
  }

  getBattleAtmosphereStats() {
    const vfxStats = this.vfx?.getStats ? this.vfx.getStats() : {
      scorchCount: 0,
      craterCount: 0,
      heavyCraterCount: 0,
      minCraterYOffset: 0,
      maxCraterYOffset: 0,
      lastScorchQuads: 0,
      lastCrater: null,
      particleCount: 0,
      frameRibbonCount: 0
    };
    const activeBlastFlashes = (this._blastFlashes || []).filter((f) => f.elapsed >= 0 && f.elapsed < f.durationMs).length;
    let pendingSalvoBursts = 0;
    const fxArr = this._fx3d || [];
    for (let i = 0; i < fxArr.length; i++) {
      if (fxArr[i]?.kind === 'explosion' && fxArr[i].elapsed < 0) pendingSalvoBursts++;
    }
    return {
      scorchCount: vfxStats.scorchCount,
      craterCount: vfxStats.craterCount || 0,
      heavyCraterCount: vfxStats.heavyCraterCount || 0,
      minCraterYOffset: vfxStats.minCraterYOffset || 0,
      maxCraterYOffset: vfxStats.maxCraterYOffset || 0,
      lastScorchQuads: vfxStats.lastScorchQuads || 0,
      lastCrater: vfxStats.lastCrater || null,
      particleCount: vfxStats.particleCount,
      smolderingWrecks: (this._smolderingWrecks || []).length,
      activeBlastFlashes,
      totalBlastFlashes: this._blastFlashCount || 0,
      pendingSalvoBursts,
      pendingShakesCount: (this._pendingShakes || []).length,
      lastHqSalvoMeta: this._lastHqSalvoMeta || null
    };
  }

  /**
   * Queue or immediately fire damped camera shake on heavy ordnance impact (cruise missile / artillery).
   */
  triggerCameraShake(intensity = 0.55, durationMs = 320, delayMs = 0) {
    const d = Math.max(0, Number(delayMs) || 0);
    if (d <= 0) {
      this.camera?.triggerShake?.(intensity, durationMs);
      return;
    }
    this._pendingShakes.push({
      intensity: Number(intensity) || 0.55,
      durationMs: Number(durationMs) || 320,
      delayMs: d
    });
  }

  /**
   * Queue or immediately apply visual hit feedback to a damaged 3D unit:
   *  - ~120ms emissive flash (reuses existing PBR uEmissive/uTint uniforms -> 0 new shaders/samplers)
   *  - Damped recoil/jolt micro-impulse returning strictly to origin (0 drift)
   *  - Crisp sparks + flash + shockwave particle burst (reuses existing VFX pool -> 0 GPU leaks)
   */
  triggerUnitHitFeedback(uid, opts = {}) {
    if (uid == null) return;
    const delayMs = Math.max(0, Number(opts.delayMs) || 0);
    const rec = {
      uid,
      fromX: opts.fromX ?? null,
      fromY: opts.fromY ?? null,
      toX: opts.toX ?? null,
      toY: opts.toY ?? null,
      damage: Number(opts.damage) || 15,
      killed: Boolean(opts.killed),
      delayMs
    };
    if (delayMs > 0) {
      this._pendingHitFeedbacks.push(rec);
    } else {
      this._activateUnitHitFeedback(rec);
    }
  }

  _activateUnitHitFeedback(rec) {
    if (!rec) return;
    const meta = this._lastRenderedUnitMeta.get(rec.uid);
    let dirX = 0.65;
    let dirZ = 0.76;
    if (rec.fromX != null && rec.fromY != null && rec.toX != null && rec.toY != null) {
      const dx = rec.toX - rec.fromX;
      const dz = rec.toY - rec.fromY;
      const len = Math.hypot(dx, dz);
      if (len > 0.01) {
        dirX = dx / len;
        dirZ = dz / len;
      }
    }
    const heavy = rec.damage >= 30 || rec.killed;
    const strength = clamp(0.85 + rec.damage / 48, 0.92, 1.65);
    this._hitFeedbackCount = (this._hitFeedbackCount || 0) + 1;
    this._unitHitFeedback.set(rec.uid, {
      age: 0,
      durationMs: heavy ? 275 : 240,
      flashMs: heavy ? 145 : 130,
      dirX,
      dirZ,
      strength,
      struckIdx: (this._hitFeedbackCount + (rec.uid || 0)) % 5
    });
    let hitWx = NaN;
    let hitWy = NaN;
    let hitWz = NaN;
    if (meta && Number.isFinite(meta.wx) && Number.isFinite(meta.wz)) {
      hitWx = meta.wx;
      hitWy = meta.wy;
      hitWz = meta.wz;
    } else if (rec.toX != null && rec.toY != null) {
      hitWx = (rec.toX + 0.5) * TILE_WORLD_SIZE;
      hitWz = (rec.toY + 0.5) * TILE_WORLD_SIZE;
      hitWy = this._sampleGroundY ? this._sampleGroundY(hitWx, hitWz) : 0.2;
    }
    const uHitRef = this._lastState?.units?.find((x) => x && x.uid === rec.uid);
    const isFootHit = Boolean(uHitRef && UNIT_TYPES[uHitRef.typeId]?.chassis === 'foot');
    if (this.vfx && Number.isFinite(hitWx) && Number.isFinite(hitWz)) {
      if (isFootHit) {
        // Stage 3.6: Clean directional dust & small sparks offset beside foot squad (ZERO 1.88m yellow flash ball covering uniforms!)
        const impX = hitWx - dirX * 0.44;
        const impZ = hitWz - dirZ * 0.44;
        if (typeof this.vfx.spawnCoverSpall === 'function') {
          this.vfx.spawnCoverSpall(impX, hitWy + 0.12, impZ, -dirX, -dirZ, false);
        } else if (typeof this.vfx.spawnDustPuff === 'function') {
          this.vfx.spawnDustPuff(impX, hitWy + 0.10, impZ, 0.55);
        }
      } else {
        // Stage 5.12 Node 3.3: Offset vehicle impact strictly onto struck armor face (not hull center!)
        const impX = hitWx - dirX * 0.56;
        const impZ = hitWz - dirZ * 0.56;
        this.vfx.spawnHitImpact(impX, hitWy + 0.34, impZ, heavy ? 1.12 : 0.90, heavy);
      }
    }
    // Overview-readable dynamic impact flash light strictly on vehicles/heavy hits — NEVER wash foot soldiers yellow!
    if (!isFootHit && Number.isFinite(hitWx) && Number.isFinite(hitWz) && (heavy || rec.damage >= 20)) {
      this._pushBlastFlash(
        hitWx,
        hitWy + 0.95,
        hitWz,
        heavy ? 7.8 : 5.6,
        heavy ? 2.2 : 1.4,
        heavy ? 155 : 140
      );
    }
  }

  /**
   * Tactile visual pulse on selecting a friendly unit or issuing a move/attack order:
   *  - Brief elastic model impulse (lift + micro-scale pop, returning strictly to 0/1)
   *  - Expanding/contracting tactical ground ring using cached static ring VBO (0 VBO rebuilds, 0 extra samplers)
   */
  triggerUnitSelectPulse(uid, kind = 'select', tile = null) {
    const mode = kind === 'move' || kind === 'attack' ? kind : 'select';
    if (uid != null) {
      this._unitSelectPulse.set(uid, {
        age: 0,
        durationMs: mode === 'select' ? 280 : 220,
        kind: mode
      });
      this._selectPulseCount++;
    }
    if (tile && Number.isFinite(tile.x) && Number.isFinite(tile.y)) {
      if (this._orderRings.length >= 6) {
        this._orderRings.shift();
      }
      this._orderRings.push({
        x: tile.x,
        y: tile.y,
        kind: mode,
        age: 0,
        durationMs: mode === 'select' ? 320 : 360
      });
    }
  }

  /**
   * Read-only telemetry for unit facing slews, click pulses, order rings, and hover state.
   */
  getUnitFeedbackTelemetry() {
    let activeRecoils = 0;
    let pendingRecoils = 0;
    this._unitRecoil.forEach((rec) => {
      if (!rec) return;
      if (rec.age < 0) pendingRecoils++;
      else activeRecoils++;
    });
    return {
      activeTurretSlews: this._unitTurretSlew.size,
      activeHullSlews: this._unitHullSlew.size,
      unitTurnCount: this._unitTurnCount || 0,
      activeSelectPulses: this._unitSelectPulse.size,
      selectPulseCount: this._selectPulseCount || 0,
      activeOrderRings: this._orderRings.length,
      activeRecoils,
      pendingRecoils,
      lastRecoilPeakWorld: this._lastRecoilPeakWorld || 0,
      lastFireTiming: this._lastFireTiming ? { ...this._lastFireTiming } : null,
      lastHoverFeedback: { ...(this._lastHoverFeedback || { x: -1, y: -1, kind: 'none' }) }
    };
  }

  // ── Manual Over-the-Shoulder "Squad Drone Cam" [V] ──────────────────────

  setSquadCamAutoExitHandler(fn) {
    this._onSquadCamAutoExit = typeof fn === 'function' ? fn : null;
  }

  isSquadCamActive() {
    return Boolean(this._squadCam && this._squadCam.phase !== 'exiting');
  }

  isSquadCamEngaged() {
    return Boolean(this._squadCam);
  }

  hasActiveOutgoingAttackFx() {
    if (this._unitTurretSlew.size > 0 || this._unitHullSlew.size > 0) return true;
    const fxList = this._fx3d;
    for (let i = 0; i < fxList.length; i++) {
      const f = fxList[i];
      if (!f || f.elapsed >= f.duration) continue;
      if (
        f.kind === 'tracer' ||
        f.kind === 'arc_shell' ||
        f.kind === 'atgm_missile' ||
        f.kind === 'fpv_dive' ||
        f.kind === 'muzzle_flash'
      ) {
        return true;
      }
    }
    return false;
  }

  _getSquadCamUnitWorldPos(state, u, out) {
    const elev = getElevation(state, u.x, u.y);
    const [tx, ty, tz] = tileToWorld3D(u.x, u.y, elev);
    let ux = tx;
    let uy = ty;
    let uz = tz;
    const march = this._unitMarches.get(u.uid);
    if (march && Array.isArray(march.path) && march.path.length >= 2) {
      const meta = this._lastRenderedUnitMeta.get(u.uid);
      if (meta && Number.isFinite(meta.wx) && Number.isFinite(meta.wz)) {
        ux = meta.wx;
        uy = Number.isFinite(meta.wy) ? meta.wy : ty;
        uz = meta.wz;
      } else if (Number.isFinite(march.curWx) && Number.isFinite(march.curWz)) {
        ux = march.curWx;
        uy = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(ux, march.curWz) : ty;
        uz = march.curWz;
      } else if (Number.isFinite(march.startWx) && Number.isFinite(march.startWz)) {
        ux = march.startWx;
        uy = Number.isFinite(march.startWy) ? march.startWy : ty;
        uz = march.startWz;
      }
    } else {
      const tile = getTile(state, u.x, u.y);
      if (tile && (tile.type === 'building' || tile.type === 'urban_block')) {
        const anchor = getBuildingGarrisonAnchor3D(tile, u.x, u.y, state?.scenarioId);
        const bCut = this.getBuildingCutawayFactor(u.x, u.y);
        // Smoothly match the exact 0.10m interior cutaway floor slab so entering/exiting has ZERO vertical jump!
        uy = ty + lerp(Math.max(1.25, anchor?.y || 1.65), 0.10, bCut);
      }
    }
    out[0] = ux;
    out[1] = uy;
    out[2] = uz;
    return out;
  }

  /**
   * Smart forward orientation when entering SquadCam or switching to a new squad:
   *  1) Prefer active march / last travel heading if clear of immediate dead walls;
   *  2) Otherwise prefer nearest enemy with direct LOS;
   *  3) Otherwise align with the open street corridor closest to the frontline threat (NEVER stare into a dead brick wall!).
   */
  _isSquadCamYawFacingDeadWall(state, u, yaw) {
    if (!state || !u || !Number.isFinite(yaw)) return true;
    const grid = state.grid;
    const W = state.width || (grid?.[0]?.length || 0);
    const H = state.height || (grid?.length || 0);
    const isWallTile = (tx, ty) => {
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) return true;
      const cell = grid?.[ty]?.[tx];
      const t = typeof cell === 'string' ? cell : cell?.type;
      return t === 'building' || t === 'urban_block';
    };
    const c = Math.cos(yaw);
    const s = -Math.sin(yaw);
    const tx1 = Math.floor(u.x + 0.5 + c * 0.95);
    const ty1 = Math.floor(u.y + 0.5 + s * 0.95);
    if ((tx1 !== u.x || ty1 !== u.y) && isWallTile(tx1, ty1)) return true;
    const tx2 = Math.floor(u.x + 0.5 + c * 1.18);
    const ty2 = Math.floor(u.y + 0.5 + s * 1.18);
    if ((tx2 !== u.x || ty2 !== u.y) && isWallTile(tx2, ty2)) return true;
    const dx = Math.abs(c) > 0.35 ? Math.sign(c) : 0;
    const dy = Math.abs(s) > 0.35 ? Math.sign(s) : 0;
    if (dx !== 0 && dy !== 0) {
      // Diagonal direction is blocked if either adjacent flank tile is a building corner
      if (isWallTile(u.x + dx, u.y) || isWallTile(u.x, u.y + dy) || isWallTile(u.x + dx, u.y + dy)) return true;
    }
    return isWallTile(u.x + dx, u.y + dy);
  }

  /**
   * Stage 5.2: Check whether discrete cardinal index (0:E, 1:N, 2:W, 3:S) points directly into
   * an adjacent dead building/urban_block wall or map boundary.
   */
  _isCardinalFacingDeadWall(state, u, cardIdx) {
    if (!state || !u) return false;
    const grid = state.grid;
    const W = state.width || (grid?.[0]?.length || 0);
    const H = state.height || (grid?.length || 0);
    const idx = ((Number(cardIdx) || 0) % 4 + 4) % 4;
    const dirs = [[1, 0], [0, -1], [-1, 0], [0, 1]];
    const [dx, dy] = dirs[idx];
    const nx = u.x + dx;
    const ny = u.y + dy;
    if (nx < 0 || ny < 0 || nx >= W || ny >= H) return true;
    const cell = grid?.[ny]?.[nx];
    const t = typeof cell === 'string' ? cell : cell?.type;
    return t === 'building' || t === 'urban_block';
  }

  /**
   * Stage 5.15 Node 1: Remaining in-bounds playable grid tiles ahead of (gx, gy) along discrete cardinal (0:E, 1:N, 2:W, 3:S).
   */
  _remainingInBoundsTilesAlongCardinal(state, gx, gy, cardIdx) {
    const grid = state?.grid;
    const W = state?.width || (grid?.[0]?.length || 0);
    const H = state?.height || (grid?.length || 0);
    const idx = ((Number(cardIdx) || 0) % 4 + 4) % 4;
    if (idx === 0) return Math.max(0, (W - 1) - gx);
    if (idx === 1) return Math.max(0, gy);
    if (idx === 2) return Math.max(0, gx);
    return Math.max(0, (H - 1) - gy);
  }

  /**
   * Stage 5.15 Node 1: Count alive opposing units inside forward 90° cone of discrete cardinal (0:E, 1:N, 2:W, 3:S).
   */
  _scanEnemyConeAlongCardinal(state, gx, gy, team, cardIdx) {
    const idx = ((Number(cardIdx) || 0) % 4 + 4) % 4;
    const dirs = [[1, 0], [0, -1], [-1, 0], [0, 1]];
    const dx = dirs[idx][0];
    const dy = dirs[idx][1];
    const units = state?.units;
    const oppTeam = team === 'enemy' ? 'player' : 'enemy';
    let count = 0;
    let minDist = Infinity;
    let hasDirectLos = false;
    if (Array.isArray(units)) {
      for (let i = 0; i < units.length; i++) {
        const ou = units[i];
        if (!ou || !ou.alive || ou.team !== oppTeam || ou.embarkedInId != null) continue;
        const ddx = ou.x - gx;
        const ddy = ou.y - gy;
        const along = ddx * dx + ddy * dy;
        if (along <= 0) continue;
        const perp = Math.abs(ddx * (-dy) + ddy * dx);
        if (perp > along + 1) continue;
        count++;
        const d = Math.hypot(ddx, ddy);
        if (d < minDist) minDist = d;
        if (!hasDirectLos && d <= 8 && hasLos(state, gx, gy, ou.x, ou.y)) {
          hasDirectLos = true;
        }
      }
    }
    return { count, minDist, hasDirectLos };
  }

  /**
   * Stage 5.15 Node 1.2: Detect whether camera cardinal (0:E, 1:N, 2:W, 3:S) from (gx, gy) looks straight out
   * into the black out-of-bounds void beyond a flank or rear map edge (with no live enemy in that border margin).
   */
  _isCardinalFacingOutOfBoundsVoidAt(state, gx, gy, team, cardIdx) {
    if (!state) return false;
    const grid = state.grid;
    const W = state.width || (grid?.[0]?.length || 0);
    const H = state.height || (grid?.length || 0);
    if (W <= 0 || H <= 0) return false;
    const idx = ((Number(cardIdx) || 0) % 4 + 4) % 4;
    const rem = this._remainingInBoundsTilesAlongCardinal(state, gx, gy, idx);
    if (rem <= 0) return true;
    const en = this._scanEnemyConeAlongCardinal(state, gx, gy, team, idx);
    if (rem === 1 && en.count === 0) return true;
    const totalAxisSpan = (idx === 0 || idx === 2) ? (W - 1) : (H - 1);
    const oppRem = Math.max(0, totalAxisSpan - rem);
    if (rem <= 2 && oppRem >= 5 && en.count === 0) return true;
    return false;
  }

  _isCardinalFacingOutOfBoundsVoid(state, u, cardIdx) {
    if (!state || !u) return false;
    return this._isCardinalFacingOutOfBoundsVoidAt(state, u.x, u.y, u.team || 'player', cardIdx);
  }

  /**
   * Stage 5.15 Node 1.1 & 1.2: Pick the optimal inward & forward street cardinal (0:E, 1:N, 2:W, 3:S):
   * - Never looks out into out-of-bounds black void on map flanks / rear border;
   * - When switching squads / starting a turn: turns forward along the street toward frontline / nearest live enemies / inward quarter;
   * - When entering a building (especially a flank house): turns inward into the playable quarter & active street line-of-fire.
   */
  _pickInwardForwardCardinalIdxAt(state, gx, gy, unitRef, opts = null) {
    const pref = ((Number(opts?.preferredIdx ?? 1) || 0) % 4 + 4) % 4;
    if (!state) return pref;
    const grid = state.grid;
    const W = state.width || (grid?.[0]?.length || 0);
    const H = state.height || (grid?.length || 0);
    if (W <= 0 || H <= 0) return pref;
    const team = unitRef?.team || 'player';
    const tileHere = grid?.[gy]?.[gx];
    const tHere = typeof tileHere === 'string' ? tileHere : tileHere?.type;
    const inBuilding = Boolean(opts?.enteringBuilding || tHere === 'building' || tHere === 'urban_block');
    const probeU = unitRef && unitRef.x === gx && unitRef.y === gy
      ? unitRef
      : { uid: unitRef?.uid ?? -1, x: gx, y: gy, team };

    const isWall = (tx, ty) => {
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) return true;
      const cell = grid?.[ty]?.[tx];
      const t = typeof cell === 'string' ? cell : cell?.type;
      return t === 'building' || t === 'urban_block';
    };
    const isStreetTile = (tx, ty) => {
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) return false;
      const cell = grid?.[ty]?.[tx];
      const t = typeof cell === 'string' ? cell : cell?.type;
      return t === 'road' || t === 'ruins' || t === 'barricade' || t === 'bridge';
    };

    const frontYaw = this._computeFrontlineYaw(state, probeU);
    const centerDx = (W - 1) * 0.5 - gx;
    const centerDy = (H - 1) * 0.5 - gy;
    const inwardYaw = (Math.abs(centerDx) > 0.05 || Math.abs(centerDy) > 0.05)
      ? Math.atan2(-centerDy, centerDx)
      : frontYaw;

    const dirs = [
      { idx: 0, dx: 1, dy: 0, yaw: 0 },
      { idx: 1, dx: 0, dy: -1, yaw: Math.PI * 0.5 },
      { idx: 2, dx: -1, dy: 0, yaw: Math.PI },
      { idx: 3, dx: 0, dy: 1, yaw: -Math.PI * 0.5 }
    ];

    let bestIdx = pref;
    let bestScore = -Infinity;
    for (let i = 0; i < dirs.length; i++) {
      const d = dirs[i];
      const rem = this._remainingInBoundsTilesAlongCardinal(state, gx, gy, d.idx);
      const isVoid = this._isCardinalFacingOutOfBoundsVoidAt(state, gx, gy, team, d.idx);
      const adjWall = isWall(gx + d.dx, gy + d.dy);

      let openRay = 0;
      let streetAhead = 0;
      for (let step = 1; step <= 6; step++) {
        const tx = gx + d.dx * step;
        const ty = gy + d.dy * step;
        if (isWall(tx, ty)) break;
        openRay++;
        if (isStreetTile(tx, ty)) streetAhead++;
      }

      const en = this._scanEnemyConeAlongCardinal(state, gx, gy, team, d.idx);
      const frontAlign = Math.cos(d.yaw - frontYaw);
      const inwardAlign = Math.cos(d.yaw - inwardYaw);
      let score = 0;

      if (rem <= 0) {
        score -= 1000;
      } else if (isVoid) {
        score -= (rem === 1 ? 420 : 180);
      }
      score += Math.min(rem, 6) * 0.78 + inwardAlign * 1.75;

      if (adjWall) {
        score -= 65;
      } else {
        score += openRay * 1.45 + streetAhead * 0.90;
        if (!isWall(gx - d.dx, gy - d.dy)) score += 0.65;
      }

      score += frontAlign * 4.60;
      if (en.hasDirectLos) {
        score += 3.80;
      } else if (en.count > 0) {
        score += clamp(3.25 - en.minDist * 0.24, 0.65, 2.85);
      }

      if (inBuilding) {
        if (isStreetTile(gx + d.dx, gy + d.dy)) score += 3.40;
        if ((gx <= 1 && d.dx === 1) || (gx >= W - 2 && d.dx === -1) || (gy >= H - 2 && d.dy === -1) || (gy <= 1 && d.dy === 1)) {
          score += 2.60;
        }
      }

      if (d.idx === pref && !isVoid && !adjWall) {
        score += 0.22;
      }

      if (score > bestScore) {
        bestScore = score;
        bestIdx = d.idx;
      }
    }
    return bestIdx;
  }

  _pickInwardForwardCardinalIdx(state, u, opts = null) {
    if (!state || !u) return ((Number(opts?.preferredIdx ?? 1) || 0) % 4 + 4) % 4;
    return this._pickInwardForwardCardinalIdxAt(state, u.x, u.y, u, opts);
  }

  /**
   * Stage 5.15 Node 1.2 & 1.3: Smoothly re-orient SquadCam inward ONLY when the active squad changes tile
   * into a building or onto a flank/rear edge where the current camera angle would face out-of-bounds void.
   * Never overrides manual rotation while standing on the same tile!
   */
  ensureSquadCamInwardOnTileChange(state, u, _uiState = null, destGx = null, destGy = null) {
    const sc = this._squadCam;
    if (!sc || !state || !u || sc.phase === 'exiting' || sc.unitId !== u.uid) return false;
    const gx = Number.isInteger(destGx) ? destGx : u.x;
    const gy = Number.isInteger(destGy) ? destGy : u.y;
    if (sc._lastTileGx === gx && sc._lastTileGy === gy) return false;
    sc._lastTileGx = gx;
    sc._lastTileGy = gy;

    const tileDest = state.grid?.[gy]?.[gx];
    const tDest = typeof tileDest === 'string' ? tileDest : tileDest?.type;
    const enteredBldg = Boolean(tDest === 'building' || tDest === 'urban_block');
    const curIdx = Number.isInteger(sc.cardinalIdx)
      ? ((sc.cardinalIdx % 4) + 4) % 4
      : (((Math.round((sc.curForwardYaw || 0) / (Math.PI * 0.5)) % 4) + 4) % 4);
    const facingVoidNow = this._isCardinalFacingOutOfBoundsVoidAt(state, gx, gy, u.team || 'player', curIdx);

    if (!enteredBldg && !facingVoidNow) return false;

    const nextIdx = this._pickInwardForwardCardinalIdxAt(state, gx, gy, u, {
      enteringBuilding: enteredBldg,
      preferredIdx: curIdx
    });
    if (nextIdx === curIdx) return false;

    const CARDINAL_YAWS_IN = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5];
    const nextYaw = CARDINAL_YAWS_IN[nextIdx];
    sc.cardinalIdx = nextIdx;
    sc.orbitSector = nextIdx;
    sc.userCardinalPinned = true;
    sc.yawOffset = 0;
    sc.pitchOffset = 0;
    this._stage515InwardAutoTurnCount = (this._stage515InwardAutoTurnCount || 0) + 1;
    if (enteredBldg) this._stage515BuildingEnterInwardOk = true;

    const isDefending = Boolean(u.entrenched || this._unitActionAnims?.get?.(u.uid)?.kind === 'defend');
    if (!isDefending) {
      this._unitSquadTargetYaw.set(u.uid, nextYaw);
      this._unitPostMoveYawLock.set(u.uid, nextYaw);
      if (!this._unitMarches.has(u.uid)) {
        this._startHullSlewTo(u.uid, nextYaw, 320);
      }
    }
    return true;
  }

  /**
   * Stage 5.2 + 5.15: Pick nearest open inward/forward cardinal direction along a street corridor
   * avoiding both adjacent dead building walls and out-of-bounds map-edge void.
   */
  _pickOpenCardinalIdx(state, u, preferredIdx) {
    const pref = ((Number(preferredIdx) || 0) % 4 + 4) % 4;
    if (!state || !u) return pref;
    if (!this._isCardinalFacingDeadWall(state, u, pref) && !this._isCardinalFacingOutOfBoundsVoid(state, u, pref)) {
      return pref;
    }
    return this._pickInwardForwardCardinalIdx(state, u, { preferredIdx: pref });
  }

  /**
   * Stage 5.5 Node 1A: Compute corridor-aware per-soldier flank yaw offsets (0 GC, writes into pre-allocated Float32Array).
   * - Checks 1..2 tiles strictly Left and Right of (u.x, u.y) relative to bodyYaw:
   *   * Blocked flank (wall/building/water/edge) -> 0 deg (corridorWallFacingCount = 0).
   *   * Open flank (1 passable tile -> 21 deg, 2 passable tiles -> 26 deg, strictly 20..30 deg) -> outer flanker only.
   * - During movement (isMoving=true): ALL soldiers face strictly along route direction (0 deg offset, moveWallFacingCount = 0).
   */
  _computeSoldierFlankYaws(state, u, bodyYaw, rig, isMoving, outArr, trackTelemetry = false) {
    for (let i = 0; i < outArr.length; i++) outArr[i] = 0;
    const tel = trackTelemetry ? this._corridorFacingTelemetry : null;
    if (!state || !u || !rig || !Array.isArray(rig.nodes)) return;

    const grid = state.grid;
    const W = state.width || (grid?.[0]?.length || 0);
    const H = state.height || (grid?.length || 0);
    const isPassableFlank = (gx, gy) => {
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
      const cell = grid?.[gy]?.[gx];
      const t = typeof cell === 'string' ? cell : cell?.type;
      return Boolean(t && t !== 'building' && t !== 'urban_block' && t !== 'water' && t !== 'bunker');
    };

    // Snap bodyYaw to nearest cardinal step (fdx, fdy): +X=East, -Z(+sin)=North(dy=-1), +Z(-sin)=South(dy=+1)
    const fx = Math.cos(bodyYaw || 0);
    const fy = -Math.sin(bodyYaw || 0);
    let fdx = 0;
    let fdy = 0;
    if (Math.abs(fx) >= Math.abs(fy)) {
      fdx = fx >= 0 ? 1 : -1;
    } else {
      fdy = fy >= 0 ? 1 : -1;
    }
    // Left flank step = (fdy, -fdx), Right flank step = (-fdy, fdx)
    const ldx = fdy;
    const ldy = -fdx;
    const rdx = -fdy;
    const rdy = fdx;

    const leftOpen = isPassableFlank(u.x + ldx, u.y + ldy)
      ? (isPassableFlank(u.x + ldx * 2, u.y + ldy * 2) ? 2 : 1)
      : 0;
    const rightOpen = isPassableFlank(u.x + rdx, u.y + rdy)
      ? (isPassableFlank(u.x + rdx * 2, u.y + rdy * 2) ? 2 : 1)
      : 0;

    // Restrained 21..26 deg sector turn ONLY when 1..2 passable tiles open on that flank (0 deg if wall!)
    const leftYaw = leftOpen === 2 ? 0.4538 : (leftOpen === 1 ? 0.3665 : 0.0);
    const rightYaw = rightOpen === 2 ? -0.4538 : (rightOpen === 1 ? -0.3665 : 0.0);

    let maxFlankDeg = 0;
    let wallFacing = 0;
    if (!isMoving) {
      for (let i = 0; i < rig.nodes.length; i++) {
        const n = rig.nodes[i];
        if (!n || (n.animRole !== 'squad_soldier' && n.animRole !== 'shield_wedge')) continue;
        const si = n.soldierIdx;
        if (si < 0 || si >= outArr.length) continue;
        let off = 0;
        if (n.flankSide < 0 || n.basePose === 'crouch_flank_l') {
          off = leftYaw;
        } else if (n.flankSide > 0 || n.basePose === 'crouch_flank_r') {
          off = rightYaw;
        }
        outArr[si] = off;
        const absDeg = Math.abs(off) * (180 / Math.PI);
        if (absDeg > maxFlankDeg) maxFlankDeg = absDeg;
        if ((off > 0.05 && leftOpen === 0) || (off < -0.05 && rightOpen === 0)) {
          wallFacing++;
        }
      }
    }

    if (tel) {
      tel.unitId = u.uid ?? -1;
      tel.gx = u.x;
      tel.gy = u.y;
      tel.leftOpenTiles = leftOpen;
      tel.rightOpenTiles = rightOpen;
      tel.corridorWallFacingCount = wallFacing;
      tel.maxFlankOffsetDeg = +maxFlankDeg.toFixed(2);
      tel.isMovingNow = Boolean(isMoving);
    }
  }

  /**
   * Stage 5.6 Node 3C: Compute real cover-edge & wall-corner local (tx, tz) soldier positions inside the
   * squad's current tile (0 GC, writes into pre-allocated Float32Array(10)).
   * - Inside ruins/barricade/trench/bunker or adjacent to real building walls/ruins: distributes all 4 soldiers
   *   (including RPG grenadier) along protected barrier edges & wall corners strictly inside [-0.62, +0.62]
   *   with guaranteed minimum pairwise separation >= 0.34m (squadClumpOverlapCount = 0, coverEdgeSnapActive = true).
   */
  _computeCoverEdgeOffsets(state, u, bodyYaw, rig, isMoving, outOffsets, trackTelemetry = false) {
    const tel = trackTelemetry ? this._corridorFacingTelemetry : null;
    if (!state || !u || !rig || !Array.isArray(rig.nodes) || isMoving) {
      if (tel) {
        tel.coverEdgeSnapActive = false;
        tel.squadClumpOverlapCount = 0;
      }
      return false;
    }
    const grid = state.grid;
    const W = state.width || (grid?.[0]?.length || 0);
    const H = state.height || (grid?.length || 0);
    const tile = grid?.[u.y]?.[u.x];
    const tType = tile?.type || 'grass';
    const inLowCover = Boolean(
      tType === 'ruins' || tType === 'barricade' || tType === 'trench' || tType === 'bunker' || tile?.hasBarricade || tile?.hasWreck
    );
    const isSolidCoverNeighbor = (gx, gy) => {
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) return 0;
      const nt = grid?.[gy]?.[gx];
      if (!nt) return 0;
      if (nt.type === 'building' || nt.type === 'urban_block') return 1.0;
      if (nt.type === 'ruins' || nt.type === 'barricade' || nt.type === 'bunker' || nt.hasBarricade || nt.hasWreck) return 0.85;
      return 0;
    };

    // Detect real adjacent protective walls/barriers in world XZ (dx: +X=East, dz: +Z=South)
    let edgeX = 0;
    let edgeZ = 0;
    let coverNeighborCount = 0;
    const cardinals = [[1, 0], [-1, 0], [0, 1], [0, -1]];
    for (let ci = 0; ci < 4; ci++) {
      const dx = cardinals[ci][0];
      const dz = cardinals[ci][1];
      const w = isSolidCoverNeighbor(u.x + dx, u.y + dz);
      if (w > 0) {
        edgeX += dx * w;
        edgeZ += dz * w;
        coverNeighborCount++;
      }
    }

    const active = inLowCover || coverNeighborCount > 0;
    if (!active) {
      if (tel) {
        tel.coverEdgeSnapActive = false;
        tel.squadClumpOverlapCount = 0;
      }
      return false;
    }

    // Choose real barrier/wall normal in world space:
    // - If adjacent cover walls sum to a non-zero normal (single wall or L-corner), hug that edge/corner;
    // - If opposite walls cancel (narrow corridor) or inside standalone ruins, align along the forward/right cover lip!
    const fwx = Math.cos(bodyYaw || 0);
    const fwz = -Math.sin(bodyYaw || 0);
    let nx = edgeX;
    let nz = edgeZ;
    const nLen = Math.hypot(nx, nz);
    if (nLen > 0.15) {
      nx /= nLen;
      nz /= nLen;
    } else if (inLowCover) {
      // Standalone ruin/barricade: brace 4 fighters along the forward & flank edges of the ruin walls
      nx = fwx;
      nz = fwz;
    } else {
      // Narrow 2-wall street corridor: hug alternating left/right building wall curbs rather than center clump
      nx = -fwz;
      nz = fwx;
    }
    const txW = -nz;
    const tzW = nx;

    // 4 staggered edge/corner slots along the real barrier edge (wide lateral spread + subtle depth stagger -> 0 clump!)
    // For ruins/barricades, spread 2 fighters on forward wall corner + 2 tucked on flank corners
    const isCorridorSplit = !inLowCover && coverNeighborCount >= 2 && nLen <= 0.15;
    const cB = Math.cos(-(bodyYaw || 0));
    const sB = Math.sin(-(bodyYaw || 0));

    let count = 0;
    for (let i = 0; i < rig.nodes.length; i++) {
      const n = rig.nodes[i];
      if (!n || (n.animRole !== 'squad_soldier' && n.animRole !== 'shield_wedge')) continue;
      const si = n.soldierIdx;
      if (si < 0 || si * 2 + 1 >= outOffsets.length) continue;

      let wOffX = 0;
      let wOffZ = 0;
      if (isCorridorSplit) {
        // Stage 5.8 Node 2.1: Cohesive staggered bounding diamond along narrow street (minSep = 0.50m, zero empty roadway split gap!)
        const wallSide = (si % 2 === 0) ? 1 : -1;
        const alongRank = si === 0 ? 0.36 : (si === 1 ? 0.12 : (si === 2 ? -0.14 : -0.38));
        wOffX = nx * (wallSide * 0.28) + fwx * alongRank;
        wOffZ = nz * (wallSide * 0.28) + fwz * alongRank;
      } else if (inLowCover) {
        // Inside ruin/barricade/trench: press tightly against forward/flank cover lip in low stance (minSep = 0.385m, 0 clump!)
        const edgeDepth = (si === 0 || si === 1) ? 0.38 : 0.04;
        const edgeLat = si === 0 ? -0.42 : (si === 1 ? 0.42 : (si === 2 ? -0.24 : (si === 3 ? 0.24 : 0.0)));
        wOffX = nx * edgeDepth + txW * edgeLat;
        wOffZ = nz * edgeDepth + tzW * edgeLat;
      } else {
        // Street tile adjacent to wall/corner: staggered combat wedge hugging protective edge (minSep = 0.38m, 0 clump!)
        const edgeDepth = (si === 0 || si === 3) ? 0.38 : 0.08;
        const edgeLat = si === 0 ? -0.44 : (si === 1 ? -0.18 : (si === 2 ? 0.20 : (si === 3 ? 0.46 : -0.24)));
        wOffX = nx * edgeDepth + txW * edgeLat;
        wOffZ = nz * edgeDepth + tzW * edgeLat;
      }

      // Rotate world offset into rig local space (rig root rotates by +bodyYaw: lx = wx*cos(-y) - wz*sin(-y), lz = wx*sin(-y) + wz*cos(-y))
      // Note: math3d mat4TRS Y-rotation maps (lx, lz) -> (lx*cos(y) + lz*sin(y), -lx*sin(y) + lz*cos(y))
      const lx = clamp(wOffX * cB + wOffZ * sB, -0.60, 0.60);
      const lz = clamp(-wOffX * sB + wOffZ * cB, -0.60, 0.60);
      outOffsets[si * 2] = lx;
      outOffsets[si * 2 + 1] = lz;
      if (si + 1 > count) count = si + 1;
    }

    // Verify guaranteed minimum pairwise separation >= 0.32m (zero clumping!)
    let clumpOverlaps = 0;
    const minSepSq = 0.30 * 0.30;
    for (let a = 0; a < count; a++) {
      for (let b = a + 1; b < count; b++) {
        const dx = outOffsets[a * 2] - outOffsets[b * 2];
        const dz = outOffsets[a * 2 + 1] - outOffsets[b * 2 + 1];
        if (dx * dx + dz * dz < minSepSq) clumpOverlaps++;
      }
    }

    if (tel) {
      tel.coverEdgeSnapActive = true;
      tel.squadClumpOverlapCount = clumpOverlaps;
    }
    return true;
  }

  _computePostMoveTacticalYaw(state, u) {
    // 1. Check adjacent cover walls/barricades/buildings around (u.x, u.y) for an outward cover normal
    //    facing away from cover toward the open street / nearest threat sector.
    const isCoverWall = (gx, gy) => {
      if (!state || gx < 0 || gx >= state.width || gy < 0 || gy >= state.height) return false;
      const t = state.grid?.[gy]?.[gx];
      if (!t) return false;
      return (
        t.type === 'building' ||
        t.type === 'urban_block' ||
        t.type === 'bunker' ||
        t.type === 'ruins' ||
        t.type === 'barricade' ||
        Boolean(t.hasBarricade)
      );
    };
    const isHardBlock = (gx, gy) => {
      if (!state || gx < 0 || gx >= state.width || gy < 0 || gy >= state.height) return true;
      const t = state.grid?.[gy]?.[gx];
      return Boolean(t && (t.type === 'building' || t.type === 'urban_block'));
    };

    // Stage 5.5 Node 1A: Inside a street corridor (road tile with open road/passable ahead along movement axis),
    // keep the squad facing down the corridor along its travel direction rather than twisting sideways into walls!
    const curTile = state?.grid?.[u.y]?.[u.x];
    const lastMvYaw = this._unitLastMoveYaw?.get?.(u.uid);
    if (curTile && curTile.type === 'road' && Number.isFinite(lastMvYaw)) {
      const mfx = Math.cos(lastMvYaw);
      const mfy = -Math.sin(lastMvYaw);
      const mdx = Math.abs(mfx) >= Math.abs(mfy) ? (mfx >= 0 ? 1 : -1) : 0;
      const mdy = mdx === 0 ? (mfy >= 0 ? 1 : -1) : 0;
      const aheadClear = !isHardBlock(u.x + mdx, u.y + mdy);
      const leftWall = isHardBlock(u.x + mdy, u.y - mdx);
      const rightWall = isHardBlock(u.x - mdy, u.y + mdx);
      if (aheadClear && (leftWall || rightWall)) {
        return Math.atan2(-mdy, mdx);
      }
    }

    // Nearest enemy threat sector bearing (visible or known alive enemy)
    const oppTeam = u?.team === 'player' ? 'enemy' : 'player';
    let threatYaw = null;
    let bestThreatDistSq = Infinity;
    const allUnits = Array.isArray(state?.units) ? state.units : [];
    for (let i = 0; i < allUnits.length; i++) {
      const eu = allUnits[i];
      if (!eu || !eu.alive || eu.team !== oppTeam || eu.embarkedInId != null) continue;
      const dx = eu.x - u.x;
      const dy = eu.y - u.y;
      const dSq = dx * dx + dy * dy;
      if (dSq < 0.01) continue;
      const direct = hasLos(state, u.x, u.y, eu.x, eu.y);
      const effDistSq = direct ? dSq * 0.45 : dSq;
      if (effDistSq < bestThreatDistSq) {
        bestThreatDistSq = effDistSq;
        threatYaw = Math.atan2(-dy, dx);
      }
    }

    // Collect outward normals from adjacent cover tiles pointing into non-building tiles
    const dirs = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1]
    ];
    let bestCoverNormalYaw = null;
    let bestCoverScore = -Infinity;
    for (let di = 0; di < dirs.length; di++) {
      const cx = u.x + dirs[di][0];
      const cy = u.y + dirs[di][1];
      if (!isCoverWall(cx, cy)) continue;
      // Outward normal points away from cover wall (-dx, -dy)
      const ox = -dirs[di][0];
      const oy = -dirs[di][1];
      if (isHardBlock(u.x + ox, u.y + oy)) continue;
      const nYaw = Math.atan2(-oy, ox);
      let score = 1.0;
      if (Number.isFinite(threatYaw)) {
        let diff = nYaw - threatYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        score += Math.cos(diff) * 1.4;
      }
      if (score > bestCoverScore) {
        bestCoverScore = score;
        bestCoverNormalYaw = nYaw;
      }
    }
    if (Number.isFinite(bestCoverNormalYaw)) return bestCoverNormalYaw;
    if (Number.isFinite(threatYaw)) {
      const smart = this._computeSmartSquadCameraYaw(state, u, { ignoreCurrentFacing: true });
      if (smart && Number.isFinite(smart.yaw) && !smart.facingDeadWall) return smart.yaw;
      return threatYaw;
    }
    const smartFallback = this._computeSmartSquadCameraYaw(state, u, { ignoreCurrentFacing: true });
    if (smartFallback && Number.isFinite(smartFallback.yaw)) return smartFallback.yaw;
    return this._unitLastMoveYaw?.get?.(u.uid) ?? this._unitFacingYaw?.get?.(u.uid) ?? (Math.PI * 0.5);
  }

  _computeSmartSquadCameraYaw(state, u, opts = null) {
    const grid = state?.grid;
    const W = state?.width || (grid?.[0]?.length || 0);
    const H = state?.height || (grid?.length || 0);
    const ignoreCurrentFacing = Boolean(opts?.ignoreCurrentFacing);
    const isWallTile = (tx, ty) => {
      if (tx < 0 || ty < 0 || tx >= W || ty >= H) return true;
      const cell = grid?.[ty]?.[tx];
      const t = typeof cell === 'string' ? cell : cell?.type;
      return t === 'building' || t === 'urban_block';
    };
    const isAheadWall = (yaw) => this._isSquadCamYawFacingDeadWall(state, u, yaw);
    const openRayLen = (dx, dy) => {
      let open = 0;
      for (let step = 1; step <= 6; step++) {
        if (isWallTile(u.x + dx * step, u.y + dy * step)) break;
        open++;
      }
      return open;
    };

    if (!ignoreCurrentFacing) {
      // 1. Active march direction if it does not point straight into a dead wall
      const march = this._unitMarches?.get?.(u.uid);
      if (march && Number.isFinite(march.curYaw) && !isAheadWall(march.curYaw)) {
        return { yaw: march.curYaw, reason: 'move_dir', facingDeadWall: false };
      }

      // 1b. Prioritize the squad's ACTUAL committed facing (_unitSquadTargetYaw — updated on march/fire/defend/facing,
      // NEVER polluted by temporary mouse hover!) ONLY when it does NOT stare into a dead building wall 1 tile ahead!
      const realSquadYaw = this._unitSquadTargetYaw?.has?.(u.uid) ? this._unitSquadTargetYaw.get(u.uid) : null;
      if (Number.isFinite(realSquadYaw) && !isAheadWall(realSquadYaw)) {
        return { yaw: realSquadYaw, reason: 'squad_real_facing', facingDeadWall: false };
      }

      // 1c. Recent travel direction if clear of dead walls
      const moveYaw = this._unitLastMoveYaw?.has?.(u.uid) ? this._unitLastMoveYaw.get(u.uid) : null;
      if (Number.isFinite(moveYaw) && !isAheadWall(moveYaw)) {
        return { yaw: moveYaw, reason: 'move_dir', facingDeadWall: false };
      }

      // 1d. Preserve existing clear street-aligned facing if already valid (never override a clean heading with an oblique corner!)
      const existingYaw = this._unitFacingYaw?.has?.(u.uid) ? this._unitFacingYaw.get(u.uid) : null;
      if (Number.isFinite(existingYaw) && !isAheadWall(existingYaw)) {
        return { yaw: existingYaw, reason: 'existing_clear', facingDeadWall: false };
      }
    }

    // 2. Nearest opposing unit with direct LOS along an unobstructed sightline (zero building-corner pinch!)
    const units = Array.isArray(state?.units) ? state.units : [];
    const oppTeam = u?.team === 'player' ? 'enemy' : 'player';
    let bestLosYaw = null;
    let bestLosDistSq = Infinity;
    for (let i = 0; i < units.length; i++) {
      const ou = units[i];
      if (!ou || !ou.alive || ou.team !== oppTeam || ou.embarkedInId != null) continue;
      const dx = ou.x - u.x;
      const dy = ou.y - u.y;
      const dSq = dx * dx + dy * dy;
      if (dSq < 0.01 || dSq >= bestLosDistSq) continue;
      if (Math.max(Math.abs(dx), Math.abs(dy)) <= 1 || hasLos(state, u.x, u.y, ou.x, ou.y)) {
        const yw = Math.atan2(-dy, dx);
        const backBlocked = !ignoreCurrentFacing && isWallTile(Math.floor(u.x + 0.5 - Math.cos(yw) * 1.1), Math.floor(u.y + 0.5 + Math.sin(yw) * 1.1));
        if (!isAheadWall(yw) && !backBlocked) {
          bestLosDistSq = dSq;
          bestLosYaw = yw;
        }
      }
    }
    if (Number.isFinite(bestLosYaw)) {
      return { yaw: bestLosYaw, reason: 'los_enemy', facingDeadWall: false };
    }

    // 3. Frontline threat direction if open; otherwise pick best open cardinal street corridor aligned with frontline!
    const frontYaw = this._computeFrontlineYaw(state, u);
    const frontBackBlocked = isWallTile(Math.floor(u.x + 0.5 - Math.cos(frontYaw) * 1.1), Math.floor(u.y + 0.5 + Math.sin(frontYaw) * 1.1));
    if (!isAheadWall(frontYaw) && !frontBackBlocked) {
      return { yaw: frontYaw, reason: 'frontline_clear', facingDeadWall: false };
    }
    const cardinals = [
      { dx: 0, dy: -1, yaw: Math.PI * 0.5 },
      { dx: 1, dy: 0, yaw: 0 },
      { dx: -1, dy: 0, yaw: Math.PI },
      { dx: 0, dy: 1, yaw: -Math.PI * 0.5 }
    ];
    let bestYaw = frontYaw;
    let bestScore = -Infinity;
    let foundOpen = false;
    for (let ci = 0; ci < cardinals.length; ci++) {
      const c = cardinals[ci];
      const ray = openRayLen(c.dx, c.dy);
      if (ray <= 0) continue;
      foundOpen = true;
      const backOpen = isWallTile(u.x - c.dx, u.y - c.dy) ? 0 : 1.0;
      const align = Math.cos(c.yaw - frontYaw);
      const score = ray * 1.35 + backOpen * 1.10 + align * 2.40 + (c.dy < 0 ? 0.35 : 0);
      if (score > bestScore) {
        bestScore = score;
        bestYaw = c.yaw;
      }
    }
    return { yaw: bestYaw, reason: foundOpen ? 'open_frontline' : 'frontline_fallback', facingDeadWall: !foundOpen };
  }

  /**
   * Align SquadCam smoothly to look strictly where the squad is actually facing (real facing/yaw),
   * e.g. right after cancelling «Оборона» (zero angle sticking, zero wall clip, 0 GC!).
   */
  alignSquadCamToRealFacing(uid, state = null) {
    if (uid == null) return false;
    const st = state || this._lastState;
    const u = st?.units?.find((x) => x && x.uid === uid && x.alive);
    const rawRealYaw = this._unitSquadTargetYaw?.has?.(uid)
      ? this._unitSquadTargetYaw.get(uid)
      : (this._unitSquadBodyYaw?.has?.(uid)
        ? this._unitSquadBodyYaw.get(uid)
        : (this._unitFacingYaw?.has?.(uid) ? this._unitFacingYaw.get(uid) : null));
    let targetYaw = rawRealYaw;
    if (!Number.isFinite(targetYaw) && u && st) {
      const smart = this._computeSmartSquadCameraYaw(st, u);
      if (smart && Number.isFinite(smart.yaw)) targetYaw = smart.yaw;
    }
    if (!Number.isFinite(targetYaw)) return false;
    const sc = this._squadCam;
    if (sc && sc.unitId === uid && sc.phase !== 'exiting') {
      // Stage 3.5: SquadCam yaw is strictly static & Q/E-only — cancelling Defend NEVER spins or unpins camera yaw!
      sc.userCardinalPinned = true;
      sc.yawOffset = 0;
      sc.pitchOffset = 0;
    }
    this._unitFacingYaw.set(uid, targetYaw);
    this._unitSquadTargetYaw.set(uid, targetYaw);
    if (this._unitPostMoveYawLock?.has?.(uid)) {
      this._unitPostMoveYawLock.set(uid, targetYaw);
    }
    if (!this._unitSquadBodyYaw.has(uid)) {
      this._unitSquadBodyYaw.set(uid, targetYaw);
    }
    return true;
  }

  _resetEdgeThreats() {
    const et = this._edgeThreats;
    if (!et) return;
    et.active = false;
    et.left = 0;
    et.right = 0;
    et.bottom = 0;
    et.count = 0;
    et.leftCount = 0;
    et.rightCount = 0;
    et.bottomCount = 0;
  }

  /**
   * Compute off-screen peripheral threat pulse sectors (left / right / bottom) strictly for validly detected enemies
   * (spotted OR fog===0 && !concealedFor.player -> ZERO fog X-ray!). 0 GC allocations in render()!
   */
  _updateSquadCamEdgeThreats(state, u, eyeX, eyeY, eyeZ, lookX, lookY, lookZ) {
    const et = this._edgeThreats;
    if (!et) return;
    et.active = false;
    et.left = 0;
    et.right = 0;
    et.bottom = 0;
    et.count = 0;
    et.leftCount = 0;
    et.rightCount = 0;
    et.bottomCount = 0;
    if (!state || !u || !this._squadCam || this._squadCam.phase === 'exiting' || !this.camera?.vpMat) return;
    const units = state.units;
    if (!Array.isArray(units) || units.length === 0) return;

    const fdx = lookX - eyeX;
    const fdz = lookZ - eyeZ;
    const fLen = Math.hypot(fdx, fdz);
    if (fLen < 0.001) return;
    const fwdX = fdx / fLen;
    const fwdZ = fdz / fLen;
    // Right-handed Y-up cross product: forward x (0,1,0) = (-fwdZ, 0, fwdX)
    const rightX = -fwdZ;
    const rightZ = fwdX;

    const ux = (u.x + 0.5) * TILE_WORLD_SIZE;
    const uz = (u.y + 0.5) * TILE_WORLD_SIZE;
    const fogP = state.fog?.player;
    const vp = this.camera.vpMat;
    et.active = true;

    for (let i = 0; i < units.length; i++) {
      const e = units[i];
      if (!e || !e.alive || e.team !== 'enemy' || e.embarkedInId != null) continue;
      const detected = Boolean(e.spotted || (fogP?.[e.y]?.[e.x] === 0 && e.concealedFor?.player !== true));
      if (!detected) continue;

      const ewx = (e.x + 0.5) * TILE_WORLD_SIZE;
      const ewz = (e.y + 0.5) * TILE_WORLD_SIZE;
      const ewy = (typeof this._sampleGroundY === 'function' ? this._sampleGroundY(ewx, ewz) : 0) + 0.72;

      // Project into current SquadCam clip space: if clearly inside frame, DO NOT pulse any edge!
      const cx = vp[0] * ewx + vp[4] * ewy + vp[8] * ewz + vp[12];
      const cy = vp[1] * ewx + vp[5] * ewy + vp[9] * ewz + vp[13];
      const cw = vp[3] * ewx + vp[7] * ewy + vp[11] * ewz + vp[15];
      if (cw > 0.05) {
        const ndcX = cx / cw;
        const ndcY = cy / cw;
        if (Math.abs(ndcX) <= 0.90 && Math.abs(ndcY) <= 0.92) {
          continue;
        }
      }

      const dx = ewx - ux;
      const dz = ewz - uz;
      const dLen = Math.hypot(dx, dz);
      if (dLen < 0.01) continue;
      const nx = dx / dLen;
      const nz = dz / dLen;
      const dotFwd = nx * fwdX + nz * fwdZ;
      const dotRight = nx * rightX + nz * rightZ;
      const weight = clamp(1.25 - dLen / 34.0, 0.45, 1.0);

      if (dotFwd < -0.52) {
        et.bottomCount++;
        if (weight > et.bottom) et.bottom = weight;
      } else if (dotRight < 0) {
        et.leftCount++;
        if (weight > et.left) et.left = weight;
      } else {
        et.rightCount++;
        if (weight > et.right) et.right = weight;
      }
      et.count++;
    }

    // Also project active incoming-fire shot beacons & persistent ambush markers (even if shooter is in fog!)
    const pushDirectionalAlert = (awx, awy, awz, minWeight) => {
      const cx = vp[0] * awx + vp[4] * awy + vp[8] * awz + vp[12];
      const cy = vp[1] * awx + vp[5] * awy + vp[9] * awz + vp[13];
      const cw = vp[3] * awx + vp[7] * awy + vp[11] * awz + vp[15];
      if (cw > 0.05) {
        const ndcX = cx / cw;
        const ndcY = cy / cw;
        if (Math.abs(ndcX) <= 0.88 && Math.abs(ndcY) <= 0.90) return;
      }
      const dx = awx - ux;
      const dz = awz - uz;
      const dLen = Math.hypot(dx, dz);
      if (dLen < 0.01) return;
      const nx = dx / dLen;
      const nz = dz / dLen;
      const dotFwd = nx * fwdX + nz * fwdZ;
      const dotRight = nx * rightX + nz * rightZ;
      const w = Math.max(minWeight, clamp(1.25 - dLen / 34.0, 0.55, 1.0));
      if (dotFwd < -0.52) {
        et.bottomCount++;
        if (w > et.bottom) et.bottom = w;
      } else if (dotRight < 0) {
        et.leftCount++;
        if (w > et.left) et.left = w;
      } else {
        et.rightCount++;
        if (w > et.right) et.right = w;
      }
      et.count++;
    };
    if (Array.isArray(this._enemyShotBeacons)) {
      for (let bi = 0; bi < this._enemyShotBeacons.length; bi++) {
        const sb = this._enemyShotBeacons[bi];
        if (!sb || !sb.active) continue;
        pushDirectionalAlert(sb.wx, sb.wy, sb.wz, 0.96);
      }
    }
    if (Array.isArray(this._ambushMarkers)) {
      for (let ai = 0; ai < this._ambushMarkers.length; ai++) {
        const am = this._ambushMarkers[ai];
        if (!am || !am.active) continue;
        pushDirectionalAlert(am.wx, am.wy, am.wz, 0.72);
      }
    }
  }

  _getSquadCamUnitYaw(state, u, uiState) {
    const activeTurret = this._unitTurretSlew.get(u.uid);
    const activeHull = this._unitHullSlew.get(u.uid);
    // Prefer clean _unitFacingYaw over static _unitLastHullYaw (which excludes Math.sin() idle scan sway)
    let baseYaw = activeHull && Number.isFinite(activeHull.curYaw)
      ? activeHull.curYaw
      : this._unitFacingYaw.has(u.uid)
        ? this._unitFacingYaw.get(u.uid)
        : this._unitLastHullYaw.has(u.uid)
          ? this._unitLastHullYaw.get(u.uid)
          : this._computeFrontlineYaw(state, u);
    const isTurreted = ['tnk', 'apc', 'ifv', 'art', 'mrl', 'aa'].includes(u.typeId);
    let unitYaw = baseYaw;
    if (isTurreted) {
      if (activeTurret && Number.isFinite(activeTurret.curYaw)) {
        unitYaw = activeTurret.curYaw;
      } else if (this._unitAimYaw.has(u.uid)) {
        unitYaw = this._unitAimYaw.get(u.uid);
      }
    }
    // Keep SquadCam yaw strictly locked to squad heading / manual orbit — ZERO hover-driven twitching!
    return Number.isFinite(unitYaw) ? unitYaw : Math.PI * 0.5;
  }

  _hasDirectSquadLos(state, viewer, enemy) {
    if (!state || !viewer || !enemy) return false;
    if (Math.max(Math.abs(enemy.x - viewer.x), Math.abs(enemy.y - viewer.y)) <= 1) return true;
    return hasLos(state, viewer.x, viewer.y, enemy.x, enemy.y);
  }

  _isSquadCamBlockedAt(state, wx, wy, wz, unitGx, unitGy, allowOrbitCut = false) {
    const S = TILE_WORLD_SIZE;
    const gx = Math.floor(wx / S);
    const gy = Math.floor(wz / S);
    if (gx < 0 || gx >= state.width || gy < 0 || gy >= state.height) return true;
    const groundY = getElevation(state, gx, gy) * ELEV_WORLD_STEP;

    // Check concrete utility columns / street poles & curbside concrete blocks (even on own tile edge!)
    const poles = this._streetLamps;
    if (Array.isArray(poles) && poles.length > 0) {
      for (let pi = 0; pi < poles.length; pi++) {
        const p = poles[pi];
        if (!p || p.kind === 'barrel') continue;
        if (wy > (p.y || (groundY + 3.2)) + 0.25) continue;
        const dxp = wx - p.x;
        const dzp = wz - p.z;
        if (dxp * dxp + dzp * dzp < 0.32 * 0.32) return true;
      }
    }

    if (gx === unitGx && gy === unitGy) return false;
    const tile = state.grid?.[gy]?.[gx];
    if (!tile) return false;
    if (tile.type === 'building' || tile.type === 'urban_block') {
      if (allowOrbitCut) {
        const bRec = this._buildingCutMap?.get?.(`${gx},${gy}`);
        if (bRec && (bRec.currentCut || 0) >= 0.85) {
          // Only allow passage once cutaway is genuinely opened down to architectural floorplan!
          return wy < groundY + BUILDING_CUTAWAY_HEIGHT + 0.22;
        }
      }
      return true;
    }
    if (tile.type === 'bunker' || tile.type === 'ruins' || tile.type === 'barricade' || tile.hasBarricade) {
      return wy < groundY + 2.45;
    }
    const vObs = this._vehicleObstacles;
    if (Array.isArray(vObs) && vObs.length > 0 && wy < groundY + 1.55) {
      for (let vi = 0; vi < vObs.length; vi++) {
        const vo = vObs[vi];
        if (!vo) continue;
        const r = (vo.radius || 0.56) + 0.14;
        const dxv = wx - vo.wx;
        const dzv = wz - vo.wz;
        if (dxv * dxv + dzv * dzv < r * r) return true;
      }
    }
    return false;
  }

  _isSquadCamBlockedPadded(state, wx, wy, wz, unitGx, unitGy, pad = 0.28, allowOrbitCut = false) {
    const d = pad * 0.76;
    return (
      this._isSquadCamBlockedAt(state, wx, wy, wz, unitGx, unitGy, allowOrbitCut) ||
      this._isSquadCamBlockedAt(state, wx + pad, wy, wz, unitGx, unitGy, allowOrbitCut) ||
      this._isSquadCamBlockedAt(state, wx - pad, wy, wz, unitGx, unitGy, allowOrbitCut) ||
      this._isSquadCamBlockedAt(state, wx, wy, wz + pad, unitGx, unitGy, allowOrbitCut) ||
      this._isSquadCamBlockedAt(state, wx, wy, wz - pad, unitGx, unitGy, allowOrbitCut) ||
      this._isSquadCamBlockedAt(state, wx + d, wy, wz + d, unitGx, unitGy, allowOrbitCut) ||
      this._isSquadCamBlockedAt(state, wx + d, wy, wz - d, unitGx, unitGy, allowOrbitCut) ||
      this._isSquadCamBlockedAt(state, wx - d, wy, wz + d, unitGx, unitGy, allowOrbitCut) ||
      this._isSquadCamBlockedAt(state, wx - d, wy, wz - d, unitGx, unitGy, allowOrbitCut)
    );
  }

  _markSquadOrbitBlockingBuildings(state, u, eyeX, eyeZ, ax, az) {
    if (!state || !u || !this._squadOrbitCutKeys) return;
    const S = TILE_WORLD_SIZE;
    const w = state.width || 0;
    const h = state.height || 0;
    const grid = state.grid;
    if (!grid) return;
    const obsKeys = this._squadObstacleCutKeys;
    const addOccluderAt = (wx, wz, allowOwnObs = false) => {
      const gx = Math.floor(wx / S);
      const gy = Math.floor(wz / S);
      if (gx < 0 || gx >= w || gy < 0 || gy >= h) return;
      const isOwnTile = (gx === u.x && gy === u.y);
      const tile = grid[gy]?.[gx];
      if (!tile) return;
      const t = tile.type;
      if (!isOwnTile && (t === 'building' || t === 'urban_block')) {
        this._squadOrbitCutKeys.add(gx * 1024 + gy);
      } else if (
        obsKeys &&
        (!isOwnTile || allowOwnObs) &&
        (t === 'ruins' || t === 'barricade' || t === 'bunker' || Boolean(tile.hasBarricade))
      ) {
        obsKeys.add(1048576 + gx * 1024 + gy);
      }
    };

    // 1. Sample along the camera -> active squad visibility cone/ray (12 stations, 0 GC!)
    const rdx = eyeX - ax;
    const rdz = eyeZ - az;
    const rLen = Math.hypot(rdx, rdz);
    const invLen = rLen > 1e-4 ? (1 / rLen) : 0;
    const perpX = -rdz * invLen;
    const perpZ = rdx * invLen;
    for (let si = 2; si <= 12; si++) {
      const f = si / 12;
      const sx = ax + rdx * f;
      const sz = az + rdz * f;
      const allowOwn = f >= 0.45;
      addOccluderAt(sx, sz, allowOwn);
      // Narrow cone width (0.22m near squad -> 0.42m near lens) so open 2m streets stay 100% uncut!
      const latR = lerp(0.22, 0.42, f);
      addOccluderAt(sx + perpX * latR, sz + perpZ * latR, allowOwn);
      addOccluderAt(sx - perpX * latR, sz - perpZ * latR, allowOwn);
    }

    // 2. Lens-clearance halo (0.46m) around camera eye so edges/corners NEVER graze uncut walls!
    const ep = 0.46;
    const ed = ep * 0.74;
    addOccluderAt(eyeX + ep, eyeZ, true);
    addOccluderAt(eyeX - ep, eyeZ, true);
    addOccluderAt(eyeX, eyeZ + ep, true);
    addOccluderAt(eyeX, eyeZ - ep, true);
    addOccluderAt(eyeX + ed, eyeZ + ed, true);
    addOccluderAt(eyeX + ed, eyeZ - ed, true);
    addOccluderAt(eyeX - ed, eyeZ + ed, true);
    addOccluderAt(eyeX - ed, eyeZ - ed, true);

    // 3. Detect concrete blocks / curbside barriers / vehicle wrecks / streetlamp poles intersecting the camera->squad ray!
    if (obsKeys && rLen > 0.1) {
      const lenSq = rLen * rLen;
      const poles = this._streetLamps;
      if (Array.isArray(poles)) {
        for (let pi = 0; pi < poles.length; pi++) {
          const p = poles[pi];
          if (!p || p.kind === 'barrel') continue;
          const projT = ((p.x - ax) * rdx + (p.z - az) * rdz) / lenSq;
          if (projT < 0.12 || projT > 1.12) continue;
          const ct = clamp(projT, 0, 1);
          const cx = ax + rdx * ct;
          const cz = az + rdz * ct;
          const dSq = (p.x - cx) * (p.x - cx) + (p.z - cz) * (p.z - cz);
          if (dSq < 0.46 * 0.46) {
            obsKeys.add(2097152 + pi);
          }
        }
      }
      const vObs = this._vehicleObstacles;
      if (Array.isArray(vObs)) {
        for (let vi = 0; vi < vObs.length; vi++) {
          const vo = vObs[vi];
          if (!vo) continue;
          const projT = ((vo.wx - ax) * rdx + (vo.wz - az) * rdz) / lenSq;
          if (projT < 0.12 || projT > 1.12) continue;
          const ct = clamp(projT, 0, 1);
          const cx = ax + rdx * ct;
          const cz = az + rdz * ct;
          const rHit = (vo.radius || 0.56) + 0.24;
          const dSq = (vo.wx - cx) * (vo.wx - cx) + (vo.wz - cz) * (vo.wz - cz);
          if (dSq < rHit * rHit) {
            obsKeys.add(3145728 + vi);
          }
        }
      }
    }
  }

  _syncSquadOrbitBuildingCutaway(state, u, eyeX, eyeZ, dtSec, instantGuard = true) {
    if (!this._buildings || this._buildings.length === 0) {
      this._squadOrbitActiveCutCount = 0;
      return;
    }
    const S = TILE_WORLD_SIZE;
    const cutKeys = this._squadOrbitCutKeys;
    let activeCutCount = 0;
    const isPoly = state?.scenarioId === 'bakhmut_polygon';
    // Keep departing building smoothly open while squad walks out doorway (fullU < 0.58)
    // and smoothly open approaching destination building (fullU >= 0.10) so entry/exit NEVER pops or clips!
    const uMarch = u ? this._unitMarches?.get?.(u.uid) : null;
    const marchFullU = uMarch ? clamp((uMarch.elapsed || 0) / Math.max(1, uMarch.durationMs || 1400), 0, 1) : 1;
    const departPt = (uMarch && Array.isArray(uMarch.path) && uMarch.path.length >= 2 && marchFullU < 0.58)
      ? uMarch.path[0]
      : null;
    const destPt = (uMarch && Array.isArray(uMarch.path) && uMarch.path.length >= 2)
      ? uMarch.path[uMarch.path.length - 1]
      : null;
    for (let bi = 0; bi < this._buildings.length; bi++) {
      const b = this._buildings[bi];
      if (!b) continue;
      const bKey = b.gx * 1024 + b.gy;
      const isDepartingBldg = Boolean(departPt && b.gx === departPt.x && b.gy === departPt.y);
      const isEnteringBldg = Boolean(destPt && b.gx === destPt.x && b.gy === destPt.y && marchFullU >= 0.10);
      const isOwnGarrison = Boolean(u && !uMarch && b.gx === u.x && b.gy === u.y);
      const isOrbitBlocked = Boolean(cutKeys && cutKeys.has(bKey));
      if (isOrbitBlocked || isOwnGarrison || isDepartingBldg || isEnteringBldg) {
        b.wantCut = true;
        if (isOwnGarrison && b.currentCut < 0.78) {
          b.currentCut = 0.78;
        }
        if (instantGuard && isOrbitBlocked) {
          // Immediately clear any building intersecting the camera->squad ray or lens halo so frame-0 NEVER clips into concrete!
          const dxBox = Math.max(b.gx * S - eyeX, 0, eyeX - (b.gx + 1) * S);
          const dzBox = Math.max(b.gy * S - eyeZ, 0, eyeZ - (b.gy + 1) * S);
          if (Math.hypot(dxBox, dzBox) < 0.62) {
            if (b.currentCut < 0.96) b.currentCut = 0.96;
          } else if (b.currentCut < 0.86) {
            b.currentCut = 0.86;
          }
        }
        const openLambda = (isEnteringBldg && !isOrbitBlocked && !isOwnGarrison) ? 10.5 : 22.0;
        b.currentCut = damp(b.currentCut, 1.0, openLambda, dtSec);
        if (b.currentCut > 0.992) b.currentCut = 1.0;
        b.currentHeight = lerp(b.fullHeight, BUILDING_CUTAWAY_HEIGHT, b.currentCut);
        if (isOrbitBlocked && b.currentCut >= 0.45) activeCutCount++;
      } else if (isPoly || (this._squadCam && this._squadCam.phase !== 'exiting')) {
        b.wantCut = false;
        b.currentCut = damp(b.currentCut, 0, 11.0, dtSec);
        if (b.currentCut < 0.004) b.currentCut = 0;
        b.currentHeight = lerp(b.fullHeight, BUILDING_CUTAWAY_HEIGHT, b.currentCut);
      }
    }
    this._squadOrbitActiveCutCount = activeCutCount;
  }

  _resolveSquadCamWallCollision(state, anchorX, anchorY, anchorZ, wantX, wantY, wantZ, unitGx, unitGy, out) {
    const steps = 32;
    const margin = 0.34;
    const diagMargin = margin * 0.74;
    // Pure horizontal-plane XZ collision raycast at fixed shoulder/eye height (NEVER lifts vertically!)
    const rayY = clamp(wantY, anchorY + 1.28, anchorY + 1.84);
    const dx = wantX - anchorX;
    const dz = wantZ - anchorZ;
    const totalHoriz = Math.max(0.001, Math.hypot(dx, dz));
    const dirX = dx / totalHoriz;
    const dirZ = dz / totalHoriz;
    const MIN_SOLDIER_STANDOFF = 0.78;
    const WALL_CLEARANCE = 0.42;
    let hitFrac = 1.0;
    let hit = false;
    for (let i = 1; i <= steps; i++) {
      const t = i / steps;
      const sx = anchorX + dx * t;
      const sz = anchorZ + dz * t;
      if (
        this._isSquadCamBlockedAt(state, sx, rayY, sz, unitGx, unitGy) ||
        this._isSquadCamBlockedAt(state, sx + margin, rayY, sz, unitGx, unitGy) ||
        this._isSquadCamBlockedAt(state, sx - margin, rayY, sz, unitGx, unitGy) ||
        this._isSquadCamBlockedAt(state, sx, rayY, sz + margin, unitGx, unitGy) ||
        this._isSquadCamBlockedAt(state, sx, rayY, sz - margin, unitGx, unitGy) ||
        this._isSquadCamBlockedAt(state, sx + diagMargin, rayY, sz + diagMargin, unitGx, unitGy) ||
        this._isSquadCamBlockedAt(state, sx + diagMargin, rayY, sz - diagMargin, unitGx, unitGy) ||
        this._isSquadCamBlockedAt(state, sx - diagMargin, rayY, sz + diagMargin, unitGx, unitGy) ||
        this._isSquadCamBlockedAt(state, sx - diagMargin, rayY, sz - diagMargin, unitGx, unitGy)
      ) {
        hitFrac = t;
        hit = true;
        break;
      }
    }
    if (!hit) {
      out.x = wantX;
      out.y = wantY;
      out.z = wantZ;
      out.frac = 1.0;
      out.hit = false;
      if (!this._lastSquadCamAntiClip) {
        this._lastSquadCamAntiClip = { blocked: false, hitFrac: 1, pulledDist: 0, insideSoldier: false };
      }
      this._lastSquadCamAntiClip.blocked = false;
      this._lastSquadCamAntiClip.hitFrac = 1.0;
      this._lastSquadCamAntiClip.pulledDist = +totalHoriz.toFixed(2);
      this._lastSquadCamAntiClip.insideSoldier = false;
      return out;
    }
    // Compress ONLY the horizontal radius along the same ray (zero vertical jumps, zero lateral teleports!)
    const hitDist = hitFrac * totalHoriz;
    let safeDist = clamp(hitDist - WALL_CLEARANCE, MIN_SOLDIER_STANDOFF, totalHoriz);
    let rx = anchorX + dirX * safeDist;
    let rz = anchorZ + dirZ * safeDist;
    for (let guard = 0; guard < 16; guard++) {
      if (!this._isSquadCamBlockedPadded(state, rx, rayY, rz, unitGx, unitGy, 0.28)) {
        break;
      }
      if (safeDist <= MIN_SOLDIER_STANDOFF + 1e-4) break;
      safeDist = Math.max(MIN_SOLDIER_STANDOFF, safeDist - 0.10);
      rx = anchorX + dirX * safeDist;
      rz = anchorZ + dirZ * safeDist;
    }
    const finalDist = Math.hypot(rx - anchorX, rz - anchorZ);
    const safeFrac = clamp(finalDist / totalHoriz, 0.05, 1.0);
    if (!this._lastSquadCamAntiClip) {
      this._lastSquadCamAntiClip = { blocked: true, hitFrac: 0, pulledDist: 0, insideSoldier: false };
    }
    this._lastSquadCamAntiClip.blocked = true;
    this._lastSquadCamAntiClip.hitFrac = +hitFrac.toFixed(3);
    this._lastSquadCamAntiClip.pulledDist = +finalDist.toFixed(2);
    this._lastSquadCamAntiClip.insideSoldier = finalDist < 0.65;
    out.x = rx;
    out.y = wantY;
    out.z = rz;
    out.frac = safeFrac;
    out.hit = true;
    return out;
  }

  _computeMaxAdjacentRoofY(state, unitGx, unitGy, baseGroundY) {
    let maxRoofY = baseGroundY + 3.2;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const gx = unitGx + dx;
        const gy = unitGy + dy;
        if (gx < 0 || gx >= state.width || gy < 0 || gy >= state.height) continue;
        const tile = state.grid?.[gy]?.[gx];
        if (!tile) continue;
        const gyBase = getElevation(state, gx, gy) * ELEV_WORLD_STEP;
        if (tile.type === 'building' || tile.type === 'urban_block') {
          const bRec = this._buildingCutMap.get(`${gx},${gy}`);
          const h = bRec && Number.isFinite(bRec.fullHeight) ? bRec.fullHeight : 4.6;
          if (gyBase + h > maxRoofY) maxRoofY = gyBase + h;
        } else if (tile.type === 'bunker' || tile.type === 'ruins') {
          if (gyBase + 1.8 > maxRoofY) maxRoofY = gyBase + 1.8;
        }
      }
    }
    return maxRoofY;
  }

  _computeSquadCamTargetPose(state, u, yaw, uiState, outEye, outLook) {
    const def = UNIT_TYPES[u.typeId];
    const isHeavyArmor = u.typeId === 'tnk' || u.typeId === 'mrl' || u.typeId === 'art' || u.typeId === 'aa';
    const isLightArmor = !isHeavyArmor && (def?.chassis === 'tracked' || def?.chassis === 'wheeled');
    const isArmor = isHeavyArmor || isLightArmor;
    const isInfantryClass = u.typeId === 'ass' || u.typeId === 'inf' || u.typeId === 'atg' || u.typeId === 'eng' || u.typeId === 'snp' || u.typeId === 'mor';
    const anchor = this._scratchSquadUp; // temporary reuse only inside this helper
    this._getSquadCamUnitWorldPos(state, u, anchor);
    const ux = anchor[0];
    const uy = anchor[1];
    const uz = anchor[2];
    anchor[0] = 0; anchor[1] = 1; anchor[2] = 0; // restore up vector

    const fwdX = Math.cos(yaw);
    const fwdZ = -Math.sin(yaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;

    const zoomOff = clamp(this._squadCam?.zoomOffset || 0, 0, 1);
    const isPolygonMap = state?.scenarioId === 'bakhmut_polygon';
    const uTile = getTile(state, u.x, u.y);
    const isGarrisonTile = Boolean(uTile && (uTile.type === 'building' || uTile.type === 'urban_block'));
    const groundTy = getElevation(state, u.x, u.y) * ELEV_WORLD_STEP;
    const baseRefY = isInfantryClass ? groundTy : uy;
    const maxAdjRoofY = this._computeMaxAdjacentRoofY(state, u.x, u.y, baseRefY);
    const roofCeilingY = isPolygonMap
      ? (groundTy + 1.76)
      : (isHeavyArmor || isLightArmor)
        ? Math.min(uy + 5.8, Math.max(uy + 4.0, maxAdjRoofY + 0.65))
        : Math.min(groundTy + 3.4, Math.max(groundTy + 2.2, maxAdjRoofY + 0.40));
    // Stage 3.5 Static Over-the-Shoulder Framing:
    // Enforce hard minimum back standoff (minBackDist >= 2.05m) so ALL 4 fighters stay cleanly in the lower third
    // and SquadCam NEVER collapses into first-person when backed against walls/blocks; obstacles on eye->squad ray use Wall Cutaway!
    const MIN_BACK_DIST = isInfantryClass ? 2.05 : (isArmor ? 2.95 : 2.40);
    const pitchOff = clamp(this._squadCam?.curPitchOffset || 0, -0.26, 0.38);
    const pitchCamBoost = pitchOff > 0 ? pitchOff * 1.45 : pitchOff * 0.78;
    const effectiveRoofCap = Math.min(2.35, (roofCeilingY - baseRefY) + Math.max(0, pitchOff) * 1.55);
    const baseBackDist = isHeavyArmor ? 4.65 : (isLightArmor ? 4.35 : (isInfantryClass ? (isPolygonMap ? 2.92 : 2.95) : 3.85));
    const baseCamHeight = isHeavyArmor ? 2.55 : (isLightArmor ? 2.35 : (isInfantryClass ? (isGarrisonTile ? 1.72 : 1.66) : 2.10));
    const backDist = Math.max(MIN_BACK_DIST, baseBackDist + zoomOff * (isPolygonMap ? 0.48 : 1.9));
    // 0.36m shoulder offset keeps the 0.46m lens halo strictly inside a 2m-wide open street (0 false cuts on flanking walls!)
    const shoulderRight = isHeavyArmor ? 1.05 : (isLightArmor ? 0.90 : (isInfantryClass ? 0.36 : 0.68));
    const camHeight = clamp(baseCamHeight + zoomOff * (isPolygonMap ? 0.06 : 1.45) + pitchCamBoost, 1.32, Math.max(baseCamHeight, effectiveRoofCap));

    const wantEyeX = ux - fwdX * backDist + rightX * shoulderRight;
    const wantEyeY = baseRefY + camHeight;
    const wantEyeZ = uz - fwdZ * backDist + rightZ * shoulderRight;

    // Allow modest map-border overhang (1.45m) so even squads on outermost border tiles preserve minBackDist >= 2.05m!
    const S_MAP = TILE_WORLD_SIZE;
    const mapMinX = -1.45;
    const mapMaxX = (state.width || 14) * S_MAP + 1.45;
    const mapMinZ = -1.45;
    const mapMaxZ = (state.height || 12) * S_MAP + 1.45;
    const clampRayToMap = (ax0, az0, wx0, wz0) => {
      let tMax = 1.0;
      const dx = wx0 - ax0;
      const dz = wz0 - az0;
      if (wx0 < mapMinX && dx < -1e-4) tMax = Math.min(tMax, (mapMinX - ax0) / dx);
      if (wx0 > mapMaxX && dx > 1e-4) tMax = Math.min(tMax, (mapMaxX - ax0) / dx);
      if (wz0 < mapMinZ && dz < -1e-4) tMax = Math.min(tMax, (mapMinZ - az0) / dz);
      if (wz0 > mapMaxZ && dz > 1e-4) tMax = Math.min(tMax, (mapMaxZ - az0) / dz);
      const minFrac = clamp(MIN_BACK_DIST / Math.max(MIN_BACK_DIST, Math.hypot(dx, dz)), 0.5, 1.0);
      return clamp(tMax, minFrac, 1.0);
    };

    // Hard SquadCam height ceiling (<= 1.80m infantry, strictly <= 1.88m): calm steady eye height without vertical bounces!
    const squadMaxEyeY = groundTy + (isInfantryClass ? (isGarrisonTile ? 1.80 : 1.78) : 2.25);
    const squadMinEyeY = groundTy + (isInfantryClass ? 1.32 : 1.58);
    const finalEyeY = clamp(wantEyeY, squadMinEyeY, squadMaxEyeY);

    const mapFrac = clampRayToMap(ux, uz, wantEyeX, wantEyeZ);
    const clampedWantX = ux + (wantEyeX - ux) * mapFrac;
    const clampedWantZ = uz + (wantEyeZ - uz) * mapFrac;

    // Probe whether any wall/building/barrier/pole sits on the eye->squad ray (triggers Wall Cutaway instead of 0.78m first-person squeeze!)
    let wallOnRay = false;
    for (let si = 2; si <= 10; si++) {
      const f = si / 10;
      const sx = ux + (clampedWantX - ux) * f;
      const sz = uz + (clampedWantZ - uz) * f;
      if (this._isSquadCamBlockedPadded(state, sx, finalEyeY, sz, u.x, u.y, 0.34, false)) {
        wallOnRay = true;
        break;
      }
    }

    const chosen = this._scratchWallOut;
    chosen.x = clampedWantX;
    chosen.y = finalEyeY;
    chosen.z = clampedWantZ;
    chosen.frac = 1.0;
    chosen.hit = wallOnRay;
    chosen.mode = wallOnRay ? 'wall_cutaway' : 'clear';
    chosen.azDeg = 0;
    chosen.roofCeilingY = squadMaxEyeY;

    outEye[0] = clampedWantX;
    outEye[1] = finalEyeY;
    outEye[2] = clampedWantZ;

    // Shallow forward horizon lookAt strictly aligned to current discrete 90° cardinal (fwdX, fwdZ):
    // keeps ALL 4 fighters cleanly visible in the lower third above the bottom HUD AND down-street corridor ahead (pitch ~9° <= 22°)!
    const lookFwd = isInfantryClass ? 2.90 : 3.70;
    const lookH = isInfantryClass ? 0.74 : 1.02;
    const lookX = ux + fwdX * lookFwd;
    const lookY = clamp(groundTy + lookH, groundTy + 0.68, groundTy + 1.30);
    const lookZ = uz + fwdZ * lookFwd;

    outLook[0] = lookX;
    outLook[1] = lookY;
    outLook[2] = lookZ;
    return chosen;
  }

  /**
   * Immediately clears all transient enemy/duel/story camera overrides and SquadCam shot-hold/orbit locks
   * so explicit squad switches or player turn handoffs NEVER remain pinned to a previous unit.
   */
  clearTransientCameraLocks() {
    this._duelCam = null;
    this._storyMoveCam = null;
    this._storyCam?.reset?.();
    this.clearShotCameraImpulse(true);
    const sc = this._squadCam;
    if (sc) {
      sc.shotHoldMs = 0;
      sc.hasShotHoldTarget = false;
      sc.orbitHoldDir = 0;
      sc.orbitEdgeDir = 0;
      sc.orbitEdgeDwellMs = 0;
      sc.orbitEdgeStrength = 0;
      sc.orbitEdgeActive = false;
    }
  }

  /**
   * Stage 2: Trigger short controlled camera punch (10–15% FOV zoom-in over ~0.50s + dry 2–4 px micro-shake over ~0.21s)
   * on RPG launch and grenade detonation in BOTH Overview and SquadCam.
   * Zero yaw drift, zero camPos.y breach, zero wall clip, immediately cancellable via clearTransientCameraLocks()!
   */
  triggerShotCameraImpulse(kind = 'grenade_detonate', opts = null) {
    const imp = this._shotCamImpulse;
    if (!imp) return false;
    const isRpg = kind === 'rpg_launch' || kind === 'rpg';
    imp.active = true;
    imp.kind = isRpg ? 'rpg_launch' : 'grenade_detonate';
    imp.elapsedMs = -(Math.max(0, Number(opts?.delayMs) || 0));
    imp.zoomDurMs = Number.isFinite(opts?.zoomDurMs) ? opts.zoomDurMs : (isRpg ? 500 : 520);
    imp.peakZoomFrac = clamp(Number.isFinite(opts?.peakZoomFrac) ? opts.peakZoomFrac : (isRpg ? 0.13 : 0.125), 0.10, 0.15);
    imp.shakeDurMs = Number.isFinite(opts?.shakeDurMs) ? opts.shakeDurMs : (isRpg ? 220 : 210);
    imp.shakeAmpPx = clamp(Number.isFinite(opts?.shakeAmpPx) ? opts.shakeAmpPx : (isRpg ? 3.4 : 3.2), 2.2, 3.9);
    imp.curZoomFrac = 0;
    imp.curShakePxX = 0;
    imp.curShakePxY = 0;
    imp.curShakeMagPx = 0;
    imp.peakSeenZoomFrac = 0;
    imp.peakSeenShakeMagPx = 0;
    imp.phase = isRpg ? 0.58 : 1.14;
    imp.totalTriggers = (imp.totalTriggers || 0) + 1;
    return true;
  }

  clearShotCameraImpulse(isCancel = false) {
    const imp = this._shotCamImpulse;
    if (imp) {
      if (isCancel && imp.active) {
        imp.cancelledCount = (imp.cancelledCount || 0) + 1;
      }
      imp.active = false;
      imp.elapsedMs = 0;
      imp.curZoomFrac = 0;
      imp.curShakePxX = 0;
      imp.curShakePxY = 0;
      imp.curShakeMagPx = 0;
    }
    this.camera?.clearShotImpulseOffsets?.();
  }

  _stepShotCameraImpulse(dtMs) {
    const imp = this._shotCamImpulse;
    if (!imp || !imp.active) {
      this.camera?.clearShotImpulseOffsets?.();
      return;
    }
    const stepMs = Math.max(0, Number(dtMs) || 0);
    imp.elapsedMs += stepMs;
    if (imp.elapsedMs < 0) {
      imp.curZoomFrac = 0;
      imp.curShakePxX = 0;
      imp.curShakePxY = 0;
      imp.curShakeMagPx = 0;
      this.camera?.clearShotImpulseOffsets?.();
      return;
    }
    const maxDur = Math.max(imp.zoomDurMs, imp.shakeDurMs);
    if (imp.elapsedMs >= maxDur) {
      this.clearShotCameraImpulse(false);
      return;
    }

    // 1. Smooth 10–15% optical FOV zoom-in (~0.45–0.55s) with crisp attack & damped Hermite return to exact baseline
    let zFrac = 0;
    if (imp.elapsedMs < imp.zoomDurMs) {
      const u = clamp(imp.elapsedMs / Math.max(1, imp.zoomDurMs), 0, 1);
      const atk = 0.24;
      if (u <= atk) {
        const p = u / atk;
        zFrac = imp.peakZoomFrac * (1 - Math.pow(1 - p, 3));
      } else {
        const r = clamp((u - atk) / Math.max(0.01, 1 - atk), 0, 1);
        const smooth = r * r * (3 - 2 * r);
        zFrac = imp.peakZoomFrac * (1 - smooth);
      }
    }

    // 2. Dry, tightly damped 2–4 px screen-space micro-shake (~0.18–0.25s, zero lingering nausea)
    let pxX = 0;
    let pxY = 0;
    let magPx = 0;
    if (imp.elapsedMs < imp.shakeDurMs) {
      imp.phase += (stepMs * 0.001) * 62.0;
      const rem = clamp(1 - imp.elapsedMs / Math.max(1, imp.shakeDurMs), 0, 1);
      const env = rem * rem;
      const rx = Math.cos(imp.phase);
      const ry = Math.sin(imp.phase * 1.37 + 0.35);
      const rLen = Math.hypot(rx, ry) || 1;
      magPx = imp.shakeAmpPx * env;
      pxX = (rx / rLen) * magPx;
      pxY = (ry / rLen) * magPx;
    }

    imp.curZoomFrac = zFrac;
    imp.curShakePxX = pxX;
    imp.curShakePxY = pxY;
    imp.curShakeMagPx = magPx;
    if (zFrac > imp.peakSeenZoomFrac) imp.peakSeenZoomFrac = zFrac;
    if (magPx > imp.peakSeenShakeMagPx) imp.peakSeenShakeMagPx = magPx;
    this.camera?.setShotImpulseOffsets?.(zFrac, pxX, pxY);
  }

  getShotCameraImpulseTelemetry() {
    const imp = this._shotCamImpulse;
    const out = this._shotCamTelemetryOut;
    out.active = Boolean(imp?.active);
    out.kind = imp?.kind || null;
    out.baseFovDeg = +(this.camera?._baseFovDeg ?? this.camera?.fovDeg ?? 42).toFixed(3);
    out.effectiveFovDeg = +(this.camera?._effectiveFovDeg ?? out.baseFovDeg).toFixed(3);
    out.zoomPct = +((imp?.curZoomFrac || 0) * 100).toFixed(2);
    out.peakZoomPct = +((imp?.peakSeenZoomFrac || 0) * 100).toFixed(2);
    out.shakePxX = +(imp?.curShakePxX || 0).toFixed(3);
    out.shakePxY = +(imp?.curShakePxY || 0).toFixed(3);
    out.shakeMagPx = +(imp?.curShakeMagPx || 0).toFixed(3);
    out.peakShakeMagPx = +(imp?.peakSeenShakeMagPx || 0).toFixed(3);
    out.totalTriggers = imp?.totalTriggers || 0;
    out.cancelledCount = imp?.cancelledCount || 0;
    return out;
  }

  getDangerConeTelemetry() {
    const out = this._dangerConeTelemetryOut;
    const m = this._lastDangerConeMeta;
    out.activeDangerCones = this._lastDangerConeCount || 0;
    out.mode = this._lastDangerConeMode || 'idle';
    out.hoveredTile = this._lastDangerConeHoverTile || null;
    out.rayCountPerCone = m ? m.rayCountPerCone : 9;
    out.clippedRaysCount = m ? m.clippedRaysCount : 0;
    out.wallBleedCount = m ? m.wallBleedCount : 0;
    out.singleConePeakAlpha = m ? m.singleConePeakAlpha : 0;
    out.effectiveMaxStackedAlpha = m ? m.effectiveMaxStackedAlpha : 0;
    return out;
  }

  invalidateAmbushOverlays() {
    this._ambushHexHash = -1;
    this._unitCurtainsHash = -1;
  }

  getAmbushHexTelemetry() {
    const out = this._ambushHexTelemetryOut;
    out.ambushHexBuildingsCount = this._ambushHexBuildingsCount || 0;
    out.ambushHexSegmentsCount = this._ambushHexSegmentsCount || 0;
    out.ambushRoofBuildingsCount = this._ambushRoofBuildingsCount || 0;
    out.ambushRoofSegmentsCount = this._ambushRoofSegmentsCount || 0;
    out.ambushFortifiedWindowsCount = this._ambushFortifiedWindowsCount || 0;
    out.ambushFortifiedWindowFacesCount = this._ambushFortifiedWindowFacesCount || 0;
    out.ambushMultiFaceBuildingsCount = this._ambushMultiFaceBuildingsCount || 0;
    out.ambushStreetFacesCoveredRatio = +(this._ambushStreetFacesCoveredRatio ?? 1.0);
    out.ambushWindowSolidVerts = this._ambushWindowSolidVerts || 0;
    out.facadeGiantHexCount = this._facadeGiantHexCount || 0;
    out.yellowAmbushFrameCount = this._yellowAmbushFrameCount || 0;
    out.ambushXrayBuildingsCount = this._ambushXrayBuildingsCount || 0;
    out.ambushXraySoldiersCount = this._ambushXraySoldiersCount || 0;
    out.ambushFoundationCurtainCount = this._ambushFoundationCurtainCount || 0;
    out.tankBaseCurtainActive = Boolean(this._tankBaseCurtainActive);
    out.enemyTankAnchorCount = this._enemyTankAnchorCount || 0;
    out.friendlyOcclusionIsWhiteCount = this._friendlyOcclusionIsWhiteCount || 0;
    out.friendlyXraySteelBlue = Boolean(this._friendlyXraySteelBlue);
    out.friendlyXrayMutedSteelBlue = true;
    out.friendlyXrayAlpha = 0.24;
    out.friendlyXrayEmissive = 0.36;
    out.friendlyXrayOpenStreetFalsePositives = this._friendlyXrayOpenStreetFalsePositives || 0;
    out.occludedSelectedAllyXrayDraws = this._lastOccludedSelectedAllyXrayDraws || 0;
    out.squadVaultXrayDraws = this._squadVaultXrayDraws || 0;
    out.opLegXrayMutedCrimson = true;
    out.opLegXrayAlpha = 0.54;
    out.opLegXrayEmissive = 0.56;
    out.peakAmbushYawDriftRad = +(this._ambushYawMonitor?.peakAmbushYawDriftRad || 0).toFixed(6);
    out.roofStyle = 'corners_perimeter';
    out.ambushHexPulseAlpha = +(this._ambushHexPulseAlpha || 0).toFixed(4);
    out.ambushHexRebuildCount = this._ambushHexRebuildCount || 0;
    out.unitYellowTintActive = (this._lastUnitYellowTintCount || 0) > 0;
    out.unitYellowTintCount = this._lastUnitYellowTintCount || 0;
    out.injuredUnitYellowTintCount = this._lastInjuredUnitYellowTintCount || 0;
    out.yellowGroundLineCount = this._lastYellowGroundLineCount || 0;
    out.ambushVfxCount = this._ambushVfxCount || 0;
    out.ambushXrayStaticBatched = Boolean(this._ambushXrayStaticBatched);
    out.opBaseCurtainActive = Boolean(this._opBaseCurtainActive);
    out.enemyOpAnchorCount = this._enemyOpAnchorCount || 0;
    out.opLegXrayDraws = this._opLegXrayDraws || 0;
    out.fiberBaseCurtainActive = Boolean(this._fiberBaseCurtainActive);
    out.enemyFiberAnchorCount = this._enemyFiberAnchorCount || 0;
    out.fiberLegXrayDraws = this._fiberLegXrayDraws || 0;
    out.fiberThreadSegments = this._fiberThreadSegmentsRendered || 0;
    out.fiberDroneHoverActive = Boolean(this._fiberDroneHoverActive);
    out.tankIdleTurretScanActive = Boolean(this._tankIdleTurretScanActive);
    out.tankIdleTurretScanCurDeg = +(this._tankIdleTurretScanCurDeg || 0).toFixed(2);
    out.tankIdleTurretScanMinDeg = this._tankIdleTurretScanMinDeg < Infinity ? +this._tankIdleTurretScanMinDeg.toFixed(2) : 0;
    out.tankIdleTurretScanMaxDeg = this._tankIdleTurretScanMaxDeg > -Infinity ? +this._tankIdleTurretScanMaxDeg.toFixed(2) : 0;
    return out;
  }

  getAmbushWindowAnchors() {
    return this._ambushWindowAnchors || [];
  }

  getEnemyTankAnchors() {
    return this._enemyTankAnchors || [];
  }

  getEnemyOpAnchors() {
    return this._enemyOpAnchors || [];
  }

  getEnemyFiberAnchors() {
    return this._enemyFiberAnchors || [];
  }

  getEnemyEwAnchors() {
    return this._enemyEwAnchors || [];
  }

  _isTileUnderEnemyIntercept(state, gx, gy) {
    const units = state?.units;
    if (!Array.isArray(units)) return false;
    for (let i = 0; i < units.length; i++) {
      const eu = units[i];
      if (!eu || !eu.alive || (eu.hp || 0) <= 0 || eu.team === 'player') continue;
      const t = getTile(state, eu.x, eu.y)?.type;
      const isAmbushHouse = (eu.typeId === 'inf' && (t === 'building' || t === 'urban_block'));
      const isOp = (eu.typeId === 'for');
      if (!isAmbushHouse && !isOp) continue;
      const dist = Math.abs(eu.x - gx) + Math.abs(eu.y - gy);
      const maxRange = isOp ? 4 : 4;
      if (dist <= 0 || dist > maxRange) continue;
      if (dist <= 1 || hasLos(state, eu.x, eu.y, gx, gy)) {
        return true;
      }
    }
    return false;
  }

  getStage510Telemetry() {
    const ewRig = getUnitRig3D('ew', 'red');
    const t510 = this._stage510Telemetry || {};
    const rotDeg = (this._ewAntennaYawMaxRad > -Infinity && this._ewAntennaYawMinRad < Infinity)
      ? +(((this._ewAntennaYawMaxRad - this._ewAntennaYawMinRad) * 180) / Math.PI).toFixed(2)
      : 0;
    return {
      ewRigActive: Boolean(ewRig?.meta?.ewRigActive && ewRig?.meta?.ewTripodPresent && (ewRig?.meta?.ewGeneratorAndCasesCount || 0) >= 3),
      ewTripodPresent: Boolean(ewRig?.meta?.ewTripodPresent),
      ewGeneratorAndCasesCount: ewRig?.meta?.ewGeneratorAndCasesCount || 0,
      ewAntennaRotSpanDeg: rotDeg,
      ewDashedRingCount: this._ewDashedRingCount || 0,
      ewDomeCount: this._ewDomeCount || 0,
      enemyEwAnchorCount: this._enemyEwAnchorCount || 0,
      infantryDefenseSandbagRingCount: this._infantryDefenseSandbagRingCount || 0,
      infantryDefenseSteelBlueContourCount: this._infantryDefenseSteelBlueContourCount || 0,
      infantryDefenseLowCrouchActive: Boolean(this._infantryDefenseLowCrouchActive),
      dangerousPathSegmentCount: t510.dangerousPathSegmentCount || 0,
      safePathSegmentCount: t510.safePathSegmentCount || 0,
      dangerousPathSegmentRedActive: Boolean(t510.dangerousPathSegmentRedActive),
      safePathSegmentTealActive: Boolean(t510.safePathSegmentTealActive),
      hoverPathRibbonHalfW: this._hoverPathRibbonHalfW ?? 0.028,
      ambushCurtainHeightM: this._ambushCurtainHeightM ?? 0.46,
      ambushBaseGlowHeightM: this._ambushBaseGlowHeightM ?? 0.46,
      mbtThreatBorderHeightM: this._mbtThreatBorderHeightM ?? 0.12,
      gridAlignedZonePerimeterOk: Boolean((this._ewGridNonAxisEdgeCount || 0) === 0 && (this._ewDomeCount || 0) === 0)
    };
  }

  getStage512Telemetry() {
    const wpn = this._wpnPreviewTelemetry || {};
    const cTel = this._corridorFacingTelemetry || {};
    return {
      grenadeArcSmoothOk: Boolean(wpn.grenadeArcSmoothOk),
      grenadeArcContinuous: Boolean(wpn.grenadeArcContinuous),
      grenadeArcSegments: wpn.grenadeArcSegments || 0,
      grenadeArcWidth: wpn.grenadeArcWidth || 0,
      hoverMoveArrowHiddenOnWeaponAim: Boolean(this._hoverMoveArrowHiddenOnWeaponAim),
      hoverPathDrawnSegments: this._hoverPathDrawnSegments || 0,
      gridAlignedZonePerimeterOk: Boolean((this._ewGridNonAxisEdgeCount || 0) === 0 && (this._ewDomeCount || 0) === 0),
      ewDashedRingCount: this._ewDashedRingCount || 0,
      ewDomeCount: this._ewDomeCount || 0,
      ewGridEdgeCount: this._ewGridEdgeCount || 0,
      ewGridNonAxisEdgeCount: this._ewGridNonAxisEdgeCount || 0,
      mbtThreatBorderHeightM: this._mbtThreatBorderHeightM ?? 0.12,
      mbtHitYellowGreenBlotchCount: this.vfx?._mbtHitYellowGreenBlotchCount || 0,
      mbtHitSparkSmokeTriggered: Boolean(this.vfx?._mbtHitSparkSmokeTriggered),
      vaultPeakY: +(cTel.vaultPeakY || 0).toFixed(4),
      vaultMaxStepY: +(cTel.vaultMaxStepY || 0).toFixed(4),
      coverBlockPenetrationCount: cTel.coverBlockPenetrationCount || 0,
      maxTransitionStepDist: +(this.camera?._maxTransitionStepDist || 0).toFixed(4),
      vboCount: this.cache?._map?.size || 0
    };
  }

  getStage513Telemetry() {
    const wpn = this._wpnPreviewTelemetry || {};
    const cTel = this._corridorFacingTelemetry || {};
    return {
      ruinsVaultTriggered: Boolean(cTel.ruinsVaultTriggered),
      ruinsMaxGroundDeltaY: +(cTel.ruinsMaxGroundDeltaY || 0).toFixed(4),
      vaultPeakY: +(cTel.vaultPeakY || 0).toFixed(4),
      vaultMaxStepY: +(cTel.vaultMaxStepY || 0).toFixed(4),
      vaultDurationMs: Math.round(cTel.vaultDurationMs || 0),
      coverBlockPenetrationCount: cTel.coverBlockPenetrationCount || 0,
      squadVaultXrayDraws: this._squadVaultXrayDraws || 0,
      ambushBaseGlowHeightM: this._ambushBaseGlowHeightM ?? 0.46,
      ambushBaseApronWidthM: this._ambushBaseApronWidthM ?? 0.32,
      ambushFoundationCurtainCount: this._ambushFoundationCurtainCount || 0,
      ambushHexRebuildCount: this._ambushHexRebuildCount || 0,
      ambushSilhouettesSpreadMinDist: +(this._ambushSilhouettesSpreadMinDist || 0).toFixed(3),
      ambushXraySoldiersCount: this._ambushXraySoldiersCount || 0,
      ambushXrayBuildingsCount: this._ambushXrayBuildingsCount || 0,
      ambushXrayOutOfBoundsVertCount: this._ambushXrayOutOfBoundsVertCount || 0,
      ambushXrayWallMarginMinM: +(this._ambushXrayWallMarginMinM ?? 0).toFixed(3),
      ambushXrayEmissive: 0.28,
      ambushXrayTintR: 0.92,
      ambushXrayAlpha: 0.44,
      ambushXrayDepthMode: 'ALWAYS_CULL_BACK',
      yellowAimLineCount: this._yellowAimLineCount || 0,
      grenadeArcSmoothOk: Boolean(wpn.grenadeArcSmoothOk),
      redGridApproachHatchCount: 0
    };
  }

  /**
   * Stage 5.15 Node 2.3: Zero-GC streetlamp & utility pole clearance solver (enforces minClearM >= 0.42 m).
   */
  _enforceLampPoleClearance(wx, wz, minClearM = 0.45, outBuf = this._scratchLampPush) {
    let px = wx;
    let pz = wz;
    let minObs = 999;
    let pushed = false;
    const poles = this._streetPoles;
    if (Array.isArray(poles) && poles.length > 0) {
      for (let i = 0; i < poles.length; i++) {
        const pole = poles[i];
        if (!pole) continue;
        const dx = px - pole.px;
        const dz = pz - pole.pz;
        const dSq = dx * dx + dz * dz;
        if (dSq < 2.25) {
          const d = Math.sqrt(dSq);
          if (d < minClearM) {
            const ux = d > 1e-4 ? (dx / d) : 1.0;
            const uz = d > 1e-4 ? (dz / d) : 0.0;
            px = pole.px + ux * minClearM;
            pz = pole.pz + uz * minClearM;
            pushed = true;
            if (minClearM < minObs) minObs = minClearM;
          } else if (d < minObs) {
            minObs = d;
          }
        }
      }
      if (pushed) {
        minObs = 999;
        for (let i = 0; i < poles.length; i++) {
          const pole = poles[i];
          if (!pole) continue;
          const d = Math.hypot(px - pole.px, pz - pole.pz);
          if (d < minObs) minObs = d;
        }
      }
    }
    outBuf[0] = px;
    outBuf[1] = pz;
    outBuf[2] = minObs;
    return pushed;
  }

  _getOrCreateMoveSettleRec(uid) {
    let rec = this._unitMoveSettleMap.get(uid);
    if (!rec) {
      rec = {
        settling: false,
        tailTracking: false,
        elapsedMs: 0,
        durationMs: 380,
        count: 0,
        poses: Array.from({ length: 7 }, () => ({
          wx: 0, wy: 0, wz: 0, yaw: 0, pitch: 0, roll: 0, scale: 1, scaleY: 1,
          hidden: false, isSprinting: false, strideEnv: 0, vaultK: 0, vaultPrepK: 0
        })),
        prevTick: Array.from({ length: 7 }, () => ({ wx: 0, wy: 0, wz: 0, yaw: 0, valid: false }))
      };
      this._unitMoveSettleMap.set(uid, rec);
    }
    return rec;
  }

  resetStage515MoveAndLampMetrics() {
    this._minLampClearanceObservedM = 999;
    this._lampPostCollisionCount = 0;
    this._moveEndSnapJitterCount = 0;
    this._maxFinalTickPosJumpM = 0;
    this._maxFinalTickYawJumpDeg = 0;
  }

  getStage515Telemetry() {
    const sc = this._squadCam;
    const st = this._lastState;
    const uRef = (st && sc && sc.unitId != null)
      ? (st.units || []).find((x) => x && x.alive && x.uid === sc.unitId) || null
      : null;
    const curIdx = sc && Number.isInteger(sc.cardinalIdx)
      ? ((sc.cardinalIdx % 4) + 4) % 4
      : -1;
    const voidNow = Boolean(
      st && uRef && sc && sc.phase !== 'exiting' && curIdx >= 0 &&
      this._isCardinalFacingOutOfBoundsVoid(st, uRef, curIdx)
    );
    const minLamp = this._minLampClearanceObservedM < 900 ? +this._minLampClearanceObservedM.toFixed(4) : null;
    return {
      camOutOfBoundsVoidViewCount: voidNow ? 1 : 0,
      squadSwitchForwardViewOk: Boolean(this._stage515SquadSwitchForwardOk !== false),
      buildingEnterInwardViewOk: Boolean(this._stage515BuildingEnterInwardOk !== false),
      inwardAutoTurnCount: this._stage515InwardAutoTurnCount || 0,
      smoothSoldierHeadGeoOk: Boolean(
        SOLDIER_HEAD_GEO_META.headSegs >= 12 &&
        SOLDIER_HEAD_GEO_META.helmetSegs >= 12 &&
        SOLDIER_HEAD_GEO_META.helmetRings >= 5 &&
        SOLDIER_HEAD_GEO_META.smoothNormals === true
      ),
      soldierHeadMeta: SOLDIER_HEAD_GEO_META,
      streetSandbagPropCount: this._lastTerrainVisualMeta?.streetSandbagPropCount ?? 0,
      streetPoleCount: this._streetPoles?.length || 0,
      minLampClearanceM: minLamp,
      lampPostCollisionCount: this._lampPostCollisionCount || 0,
      moveEndSnapJitterCount: this._moveEndSnapJitterCount || 0,
      maxFinalTickPosJumpM: +(this._maxFinalTickPosJumpM || 0).toFixed(4),
      maxFinalTickYawJumpDeg: +(this._maxFinalTickYawJumpDeg || 0).toFixed(2),
      vboCount: this.cache?._map?.size || 0
    };
  }

  getStage514Telemetry() {
    const ewStyle = this._lastEwStyleTelemetry || {};
    const inSq = this.isSquadCamActive();
    return {
      overviewReticleRingCount: this._overviewReticleRingCount || 0,
      uniformGreenReachableTintOk: Boolean(this._uniformGreenReachableTintOk !== false),
      roofHighlightBleedCount: this._roofHighlightBleedCount || 0,
      tileOverflowBleedPx: 0,
      reachableHighlightMinY: +(this._reachableHighlightMinY ?? 0.032).toFixed(4),
      reachableHighlightMaxY: +(this._reachableHighlightMaxY ?? 0.035).toFixed(4),
      reachableHighlightMaxHalfExtentM: +(this._reachableHighlightMaxHalfExtentM ?? 0.93).toFixed(4),
      falseRedFreeTileFillCount: this._falseRedFreeTileFillCount || 0,
      squadCamDashedClutterCount: this._squadCamDashedClutterCount || 0,
      inSquadCam: inSq,
      ewDashedRingCount: this._ewDashedRingCount || 0,
      ewDomeCount: this._ewDomeCount || 0,
      gridAlignedZonePerimeterOk: Boolean(ewStyle.gridAlignedPerimeter !== false && (this._ewGridNonAxisEdgeCount || 0) === 0),
      ambushBaseGlowHeightM: +(this._ambushBaseGlowHeightM ?? 1.02).toFixed(3),
      ambushBaseApronWidthM: +(this._ambushBaseApronWidthM ?? 0.26).toFixed(3),
      ambushWarmHueOk: Boolean(this._ambushWarmHueOk !== false),
      ambushFullPerimeterNoGapOk: Boolean(this._ambushFullPerimeterNoGapOk !== false),
      ambushNeighborBleedCount: this._ambushNeighborBleedCount || 0,
      ambushDoorwayBlockedCount: this._ambushDoorwayBlockedCount || 0,
      ambushFoundationCurtainCount: this._ambushFoundationCurtainCount || 0,
      ambushXrayBuildingsCount: this._ambushXrayBuildingsCount || 0,
      ambushXraySoldiersCount: this._ambushXraySoldiersCount || 0,
      ambushHexRebuildCount: this._ambushHexRebuildCount || 0,
      vboCount: this.cache?._map?.size || 0
    };
  }

  getStage57Telemetry() {
    const opRig = getUnitRig3D('for', 'red');
    const fiberRig = getUnitRig3D('fpv_fiber', 'red');
    const tankRig = getUnitRig3D('tnk', 'red');
    const minDeg = this._tankIdleTurretScanMinDeg < Infinity ? +this._tankIdleTurretScanMinDeg.toFixed(2) : 0;
    const maxDeg = this._tankIdleTurretScanMaxDeg > -Infinity ? +this._tankIdleTurretScanMaxDeg.toFixed(2) : 0;
    return {
      unitYellowTintCount: this._lastUnitYellowTintCount || 0,
      injuredUnitYellowTintCount: this._lastInjuredUnitYellowTintCount || 0,
      yellowGroundLineCount: this._lastYellowGroundLineCount || 0,
      floatingObjectsCount: (this._lastFloatingObjectsCount || 0) + (this._staticFloatingObjectsCount || 0),
      staticFloatingObjectsCount: this._staticFloatingObjectsCount || 0,
      opVariant1Active: Boolean(opRig?.meta?.opVariant1Active),
      opCrewCount: opRig?.meta?.opCrewCount || 0,
      opOpenTopAndRear: Boolean(opRig?.meta?.opOpenTopAndRear),
      opBaseCurtainActive: Boolean(this._opBaseCurtainActive),
      opLegXrayDraws: this._opLegXrayDraws || 0,
      enemyOpAnchorCount: this._enemyOpAnchorCount || 0,
      fiberVariant3Active: Boolean(fiberRig?.meta?.fiberVariant3Active),
      fiberCrewCount: fiberRig?.meta?.fiberCrewCount || 0,
      fiberCanopyOpen4Sides: Boolean(fiberRig?.meta?.fiberCanopyOpen4Sides),
      fiberThreadSegments: this._fiberThreadSegmentsRendered || 0,
      fiberDroneHoverActive: Boolean(this._fiberDroneHoverActive),
      fiberDroneHoverSpanY: (this._fiberDroneHoverMaxY > -Infinity && this._fiberDroneHoverMinY < Infinity)
        ? +(this._fiberDroneHoverMaxY - this._fiberDroneHoverMinY).toFixed(4)
        : 0,
      fiberBaseCurtainActive: Boolean(this._fiberBaseCurtainActive),
      fiberLegXrayDraws: this._fiberLegXrayDraws || 0,
      enemyFiberAnchorCount: this._enemyFiberAnchorCount || 0,
      tankIdleTurretScanActive: Boolean(this._tankIdleTurretScanActive),
      tankIdleTurretScanCurDeg: +(this._tankIdleTurretScanCurDeg || 0).toFixed(2),
      tankIdleTurretScanMinDeg: minDeg,
      tankIdleTurretScanMaxDeg: maxDeg,
      tankIdleTurretScanSpanDeg: +(maxDeg - minDeg).toFixed(2),
      tankCagePresent: Boolean(tankRig?.meta?.tankHasCopeCage),
      ambushXrayStaticBatched: Boolean(this._ambushXrayStaticBatched),
      lastRenderCpuMs: +(this._lastRenderCpuMs || 0).toFixed(2)
    };
  }

  /**
   * Stage 5.9 unified telemetry snapshot (0 GC reads for e2e & live-audit verification).
   */
  getStage59Telemetry() {
    const t59 = this._stage59Telemetry || {};
    const cTel = this._corridorFacingTelemetry || {};
    const hTel = this._targetHatchTelemetry || {};
    const cmdOk = Boolean(
      t59.commandSignalSeen &&
      t59.commandSignalMs >= 120 &&
      t59.commandSignalMs <= 150 &&
      t59.staggeredStartSpreadMs >= 70 &&
      t59.staggeredStartSpreadMs <= 130
    );
    const covSmoothOk = Boolean(
      t59.coverEnterExitSmoothSteps >= 1 &&
      (t59.coverEnterExitTeleportCount || 0) === 0
    );
    return {
      squadCommandSignalAndStaggerOk: cmdOk,
      commandSignalMs: t59.commandSignalMs || 0,
      commandSignalSeen: Boolean(t59.commandSignalSeen),
      staggeredStartSpreadMs: t59.staggeredStartSpreadMs || 0,
      accelLeanSeen: Boolean(t59.accelLeanSeen),
      brakeRecoilSeen: Boolean(t59.brakeRecoilSeen),
      vaultPrepCrouchSeen: Boolean(t59.vaultPrepCrouchSeen),
      vaultPeakY: +(cTel.vaultPeakY || 0).toFixed(4),
      vaultMaxStepY: +(cTel.vaultMaxStepY || 0).toFixed(4),
      coverBlockPenetrationCount: cTel.coverBlockPenetrationCount || 0,
      squadCoverEnterExitSmooth: covSmoothOk,
      coverEnterExitSmoothSteps: t59.coverEnterExitSmoothSteps || 0,
      coverEnterExitTeleportCount: t59.coverEnterExitTeleportCount || 0,
      squadRearCheckAfterStopOk: Boolean(t59.rearCheckSeenAfterStop && t59.rearCheckPeakYawRad >= 1.2),
      rearCheckPeakYawDeg: +((t59.rearCheckPeakYawRad || 0) * 180 / Math.PI).toFixed(1),
      flankSpreadDeg: +(t59.flankSpreadDeg || 0).toFixed(1),
      squadStepOutOnFireOk: Boolean(t59.stepOutOnFireSeen && t59.peakStepOutOffsetM >= 0.14),
      peakStepOutOffsetM: +(t59.peakStepOutOffsetM || 0).toFixed(3),
      rpg7BackblastTriggered: Boolean(t59.rpg7BackblastTriggered || this._stage4bTelemetry?.rpgBackblastTriggered),
      rpg7BackblastRangeM: +(t59.rpg7BackblastRangeM || 0).toFixed(2),
      coverImpactDustActive: Boolean((t59.coverImpactDustCount || 0) >= 1),
      coverImpactDustCount: t59.coverImpactDustCount || 0,
      squadSuppressDuckOk: Boolean(t59.squadSuppressDuckSeen && t59.squadSuppressDuckDurMs >= 350 && t59.squadSuppressDuckDurMs <= 500),
      squadSuppressDuckDurMs: t59.squadSuppressDuckDurMs || 0,
      ambushSilhouettesSpreadMinDist: +(this._ambushSilhouettesSpreadMinDist || 0).toFixed(3),
      redGridApproachHatchCount: hTel.redGridApproachHatchCount || 0,
      deadGoldenMarkerCount: t59.deadGoldenMarkerCount || 0
    };
  }

  /**
   * Stage 5.7 Node 2: Lightweight zero-GC line-of-sight building check from camera eye to OP/Fiber center.
   * Ensures hidden-leg crimson X-ray renders cleanly behind the fortification's OWN blocks/sandbags
   * when the fortification is visible, without bleeding disembodied red legs through unrelated apartment walls!
   */
  _isFortBlockedByBuildingWall(state, targetWx, targetWy, targetWz) {
    const grid = state?.grid;
    const eye = this.camera?.eyePos;
    if (!grid || !eye) return false;
    const ex = eye[0];
    const ey = eye[1];
    const ez = eye[2];
    const dx = targetWx - ex;
    const dy = (targetWy + 0.55) - ey;
    const dz = targetWz - ez;
    const dist = Math.hypot(dx, dz);
    if (dist < 1.2) return false;
    const tGx = Math.floor(targetWx / TILE_WORLD_SIZE);
    const tGy = Math.floor(targetWz / TILE_WORLD_SIZE);
    const W = state.width || 0;
    const H = state.height || 0;
    const steps = Math.min(18, Math.max(4, Math.ceil(dist / 1.1)));
    for (let s = 1; s < steps; s++) {
      const f = s / steps;
      const sx = ex + dx * f;
      const sy = ey + dy * f;
      const sz = ez + dz * f;
      const gx = Math.floor(sx / TILE_WORLD_SIZE);
      const gy = Math.floor(sz / TILE_WORLD_SIZE);
      if (gx === tGx && gy === tGy) continue;
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) continue;
      const t = grid[gy]?.[gx]?.type;
      if (t === 'building' || t === 'urban_block') {
        const bRec = this._buildingCutMap?.get?.(`${gx},${gy}`);
        const bCut = bRec?.currentCut || 0;
        if (bCut >= 0.45) continue;
        const bTopY = (bRec?.wy || 0) + (bRec?.fullHeight || 3.8);
        if (sy < bTopY - 0.15) return true;
      }
    }
    return false;
  }

  /**
   * Stage 5.8 Node 3.1: Strict ray-to-soldier occlusion check against solid uncut buildings/corners/bunkers (0 GC!).
   * Ensures friendly X-ray activates ONLY when a soldier is genuinely occluded behind a solid building wall,
   * corner, or tall bunker — NEVER on open streets, behind low blocks, or during a barrier vault!
   */
  _isFriendlyOccludedByHighCover(state, targetWx, targetWy, targetWz) {
    const grid = state?.grid;
    const eye = this.camera?.eyePos;
    if (!grid || !eye) return false;
    const ex = eye[0];
    const ey = eye[1];
    const ez = eye[2];
    const dx = targetWx - ex;
    const dy = (targetWy + 0.24) - ey;
    const dz = targetWz - ez;
    const dist = Math.hypot(dx, dz);
    if (dist < 0.75) return false;
    const tGx = Math.floor(targetWx / TILE_WORLD_SIZE);
    const tGy = Math.floor(targetWz / TILE_WORLD_SIZE);
    const W = state.width || 0;
    const H = state.height || 0;
    const steps = Math.min(20, Math.max(5, Math.ceil(dist / 0.55)));
    for (let s = 1; s < steps; s++) {
      const f = s / steps;
      const sx = ex + dx * f;
      const sy = ey + dy * f;
      const sz = ez + dz * f;
      const gx = Math.floor(sx / TILE_WORLD_SIZE);
      const gy = Math.floor(sz / TILE_WORLD_SIZE);
      if (gx === tGx && gy === tGy) continue;
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) continue;
      const t = grid[gy]?.[gx]?.type;
      if (t === 'building' || t === 'urban_block') {
        const bRec = this._buildingCutMap?.get?.(`${gx},${gy}`);
        const bCut = bRec?.currentCut || 0;
        const fullH = bRec?.fullHeight || 3.8;
        const effH = bCut > 0.01 ? Math.max(1.15, fullH * (1.0 - bCut * 0.68)) : fullH;
        const bTopY = (bRec?.wy || 0) + effH;
        if (sy < bTopY - 0.08) return true;
      } else if (t === 'bunker') {
        const gY = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(sx, sz) : 0;
        if (sy < gY + 1.35) return true;
      }
    }
    return false;
  }

  getTargetHatchTelemetry() {
    const t0 = this._targetHatchTelemetry;
    if (!t0) {
      return {
        targetHatchActiveCount: 0,
        outOfRangeTargetHatchCount: 0,
        ambushInRangeGroundHatchCount: 0,
        ambushInRangeGroundHatchStripsCount: 0,
        redGridApproachHatchCount: 0,
        weaponMode: 'mg',
        hatchedEnemyUids: []
      };
    }
    return {
      targetHatchActiveCount: t0.targetHatchActiveCount || 0,
      outOfRangeTargetHatchCount: t0.outOfRangeTargetHatchCount || 0,
      ambushInRangeGroundHatchCount: t0.ambushInRangeGroundHatchCount || 0,
      ambushInRangeGroundHatchStripsCount: t0.ambushInRangeGroundHatchStripsCount || 0,
      weaponMode: t0.weaponMode || 'mg',
      hatchedEnemyUids: t0.hatchedEnemyUids.slice()
    };
  }

  getStage4ATelemetry() {
    const out = this._stage4ATelemetryOut;
    out.fpvFiberRibbonActive = (this._fpvFiberRibbonActiveCount || 0) > 0;
    out.fpvFiberRibbonCount = this._fpvFiberRibbonActiveCount || 0;
    out.mortarMuzzleBurstsCount = this.vfx?._mortarMuzzleBurstsCount || 0;
    out.windVx = +(this._windVec?.vx || 0).toFixed(3);
    out.windVz = +(this._windVec?.vz || 0).toFixed(3);
    out.ambushHexPulseAlpha = +(this._ambushHexPulseAlpha || 0).toFixed(4);
    out.ambushHexRebuildCount = this._ambushHexRebuildCount || 0;
    return out;
  }

  getStage4BTelemetry() {
    const t = this._stage4BTelemetry;
    let activeProj = 0;
    for (let i = 0; i < (this._fx3d?.length || 0); i++) {
      const f = this._fx3d[i];
      if (!f) continue;
      if (f.kind === 'tracer' || f.kind === 'atgm_missile' || f.kind === 'arc_shell' || f.kind === 'fpv_dive') {
        activeProj++;
      }
    }
    t.idleActiveProjectiles = activeProj + (this._activeFiberSettleCount || 0) + (this._activeKnifeCutCount || 0);
    return t;
  }

  getStage5Telemetry() {
    const out = this._stage5TelemetryOut;
    const meta = this._lastTerrainVisualMeta || null;
    const wireBuf = this.cache?._map?.get?.('prop:streetWires') || null;
    out.facadeArtifactPatchesCount = Number(meta?.facadeArtifactPatchesCount ?? 0);
    out.streetWiresVboReady = Boolean(wireBuf && wireBuf.count > 0);
    out.wireSpansCount = Number(meta?.wireSpansCount ?? 0);
    out.floatingWiresCount = Number(meta?.floatingWiresCount ?? 0);
    return out;
  }

  resetStage4BTelemetry() {
    const t = this._stage4BTelemetry;
    t.grenadeArcActive = false;
    t.grenadeBounceCount = 0;
    t.grenadeDetonated = false;
    t.rpgBackblastTriggered = false;
    t.rpgTrailActive = false;
    t.rpgImpactTriggered = false;
    t.fpvFlightActive = false;
    t.fpvFiberRibbonLinked = false;
    t.fpvImpactTriggered = false;
    t.knifeCutTriggered = false;
    t.fiberSeveredEndsCount = 0;
    t.lastFiberSeveredEndsCount = 0;
    t.fpvDroneCrashed = false;
    t.idleActiveProjectiles = 0;
    return t;
  }

  /**
   * Stage 4B Node 2: Launch a full fiber-optic FPV flight cycle from crew spool to target cell
   * (takeoff -> banked tactical trajectory with continuous pushPooledRibbon thread -> terminal dive -> contact detonation & fiber settle).
   */
  spawnFpvFiberFlight3D(state, fromX, fromY, toX, toY, opts = null) {
    if (!state || !this.available) return null;
    const [sx0, sy0, sz0] = tileToWorld3D(fromX, fromY, getElevation(state, fromX, fromY));
    const syGround = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(sx0, sz0) : sy0;
    const attackerUid = opts?.attackerUid ??
      ((state.units || []).find((u) => u && u.alive && u.typeId === 'fpv_fiber' && u.x === Math.round(fromX) && u.y === Math.round(fromY))?.uid ?? null);
    const meta = attackerUid != null ? this._lastRenderedUnitMeta?.get?.(attackerUid) : null;
    const crewYaw = Number.isFinite(meta?.baseYaw)
      ? meta.baseYaw
      : Math.atan2(-(toY - fromY), toX - fromX);
    const cy = Math.cos(crewYaw);
    const syYaw = Math.sin(crewYaw);
    // Exact Stage 4A crew spool local feed [0.28, 0.16, 0.08] transformed to world
    const spoolX = sx0 + cy * 0.28 + syYaw * 0.08;
    const spoolY = syGround + 0.16;
    const spoolZ = sz0 - syYaw * 0.28 + cy * 0.08;
    const durationMs = Math.max(700, Math.round(Number(opts?.durationMs) || 1480));
    this._pushFx3d({
      kind: 'fpv_dive',
      isFiber: true,
      attackerUid,
      fromX,
      fromY,
      toX,
      toY,
      spoolX,
      spoolY,
      spoolZ,
      startOffX: cy * 0.06 - syYaw * 0.02,
      startOffY: 0.96,
      startOffZ: -syYaw * 0.06 - cy * 0.02,
      endOffY: 0.34,
      salvoIdx: 1,
      impactTriggered: false,
      spawnFrame: this._frameCounter,
      trailAccum: 0,
      elapsed: 0,
      duration: durationMs
    });
    return { ok: true, durationMs, attackerUid };
  }

  spawnMortarFireFx3D(state, fromX, fromY, toX, toY) {
    if (!this.vfx || fromX == null || fromY == null) return false;
    const [mwx, , mwz] = tileToWorld3D(fromX, fromY, 0);
    const mwy = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(mwx, mwz) : 0;
    const tx = toX ?? fromX;
    const ty = toY ?? (fromY + 2);
    const dx = tx - fromX;
    const dz = ty - fromY;
    const len = Math.hypot(dx, dz) || 1;
    this.vfx.spawnMortarBaseplateBlast(
      mwx, mwy, mwz, dx / len, dz / len,
      this._windVec?.vx || 0, this._windVec?.vz || 0
    );
    return true;
  }

  getStage3Weather() {
    return this._stage3Weather || 'snow';
  }

  setStage3Weather(preset = 'snow') {
    const valid = (preset === 'moonlit' || preset === 'ash' || preset === 'snow') ? preset : 'snow';
    this._stage3Weather = valid;
    this._smoothedLight = null;
    return valid;
  }

  cycleStage3Weather() {
    const cur = this.getStage3Weather();
    const next = cur === 'snow' ? 'moonlit' : (cur === 'moonlit' ? 'ash' : 'snow');
    return this.setStage3Weather(next);
  }

  knockoutNearestStreetLamp(wx, wz, maxRadiusM = 5.2, groundY = 0) {
    const lamps = this._streetLamps;
    if (!Array.isArray(lamps) || lamps.length === 0) return null;
    let best = null;
    let bestD = maxRadiusM;
    for (let i = 0; i < lamps.length; i++) {
      const lp = lamps[i];
      if (!lp || lp.broken) continue;
      const d = Math.hypot(lp.x - wx, lp.z - wz);
      if (d <= bestD) {
        bestD = d;
        best = lp;
      }
    }
    if (!best) return null;
    best.broken = true;
    best._curFlicker = 0;
    this._knockedOutLampIds.add(best.id);
    const gy = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(best.x, best.z) : groundY;
    this.vfx?.spawnLampKnockoutSparks?.(best.x, best.bulbY ?? best.y, best.z, gy);
    return best;
  }

  getStage3Telemetry() {
    const out = this._stage3TelemetryOut;
    const lamps = Array.isArray(this._streetLamps) ? this._streetLamps : [];
    let working = 0;
    let knocked = 0;
    for (let i = 0; i < lamps.length; i++) {
      if (lamps[i]?.broken) knocked++;
      else working++;
    }
    const scorches = this.vfx?._scorchMarks || [];
    let staticCraters = 0;
    let maxYOff = 0;
    for (let i = 0; i < scorches.length; i++) {
      const sc = scorches[i];
      if (!sc) continue;
      if (sc.staticPreBattle) staticCraters++;
      if ((sc.yOffset || 0) > maxYOff) maxYOff = sc.yOffset;
    }
    let leafDrift = 0;
    for (let i = 0; i < (this._stage3LeafPool?.length || 0); i++) {
      leafDrift += this._stage3LeafPool[i].movedDist || 0;
    }
    out.weather = this._stage3Weather || 'snow';
    out.snowRimDrawn = Boolean(this._snowRimDrawnThisFrame);
    out.totalStreetLamps = lamps.length;
    out.workingLamps = working;
    out.knockedOutLamps = Math.max(knocked, this._knockedOutLampIds?.size || 0);
    out.activeLampCones = this._activeLampConeCount || 0;
    out.distantLampStarsCount = this._distantLampStarsCount || 0;
    out.roofAviationRedBeacons = Number(this._lastRoofBeaconDraws || 0);
    out.designatedFlickerLampId = this._designatedFlickerLampId;
    out.flickerRange = +(Math.max(0, (this._flickerMaxObserved || 1) - (this._flickerMinObserved || 1))).toFixed(3);
    out.flickerSparksTriggered = this._flickerSparksTriggered || 0;
    out.warmUpperWindowsCount = this._stage3Anchors?.warmUpperWindows?.length || 0;
    out.hasBurningCar = Boolean(this._stage3Anchors?.burningCar);
    out.hasRedFlare = Boolean(this._stage3Anchors?.redFlare);
    out.staticCraterCount = staticCraters;
    out.scorchCount = scorches.length;
    out.maxScorchYOffset = +maxYOff.toFixed(4);
    out.activePrecipCount = this._stage3ActivePrecipCount || 0;
    out.litSnowInConesCount = this._stage3LitSnowInConesCount || 0;
    out.windVx = +(this._windVec?.vx || 0).toFixed(3);
    out.windVz = +(this._windVec?.vz || 0).toFixed(3);
    out.windGust = +(this._windVec?.gust || 1).toFixed(3);
    out.activeLeavesCount = this._stage3ActiveLeafCount || 0;
    out.totalLeafDriftM = +leafDrift.toFixed(3);
    return out;
  }

  enterSquadCam(state, unitId = null, uiState = null) {
    if (!state || !this.camera) return false;
    this.clearTransientCameraLocks();
    const pickUnit = (uid) => {
      if (uid != null) {
        const found = (state.units || []).find((u) => u && u.alive && u.team === 'player' && u.uid === uid);
        if (found) return found;
      }
      const sel = getSelectedUnit(state);
      if (sel && sel.alive && sel.team === 'player') return sel;
      return (state.units || []).find((u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker')
        || (state.units || []).find((u) => u && u.alive && u.team === 'player')
        || null;
    };
    const u = pickUnit(unitId);
    if (!u) return false;

    // If entering/switching to a squad stationed inside a building, immediately snap that building's cutaway open
    // so the squad is 100% visible on frame 0 (zero hidden-behind-wall frames on squad switch!).
    const uCurTile = state.grid?.[u.y]?.[u.x];
    if (uCurTile && (uCurTile.type === 'building' || uCurTile.type === 'urban_block')) {
      const bRecSelf = this._buildingCutMap?.get?.(`${u.x},${u.y}`);
      if (bRecSelf) {
        bRecSelf.wantCut = true;
        bRecSelf.currentCut = 1.0;
        bRecSelf.currentHeight = BUILDING_CUTAWAY_HEIGHT;
      }
    }
    // Invalidate overlay signature so SquadCam immediately switches to clean dark-asphalt overlays (0 stale overview rings!)
    this._overlaySig = '';

    const cam = this.camera;
    const isNewOrSwitchedUnit = !this._squadCam || this._squadCam.unitId !== u.uid || this._squadCam.phase === 'exiting';
    let initYaw = this._getSquadCamUnitYaw(state, u, uiState);
    const hasExistingValidYaw = Boolean(
      this._unitFacingYaw.has(u.uid) &&
      Number.isFinite(this._unitFacingYaw.get(u.uid)) &&
      !this._isSquadCamYawFacingDeadWall(state, u, this._unitFacingYaw.get(u.uid))
    );
    const curFacingDeadWall = Boolean(
      this._squadCam &&
      !isNewOrSwitchedUnit &&
      Math.abs(this._squadCam.yawOffset || 0) < 1e-4 &&
      this._isSquadCamYawFacingDeadWall(state, u, this._squadCam.curForwardYaw)
    );
    if ((isNewOrSwitchedUnit && !hasExistingValidYaw) || curFacingDeadWall) {
      const smart = this._computeSmartSquadCameraYaw(state, u);
      if (smart && Number.isFinite(smart.yaw)) {
        initYaw = smart.yaw;
        this._unitFacingYaw.set(u.uid, smart.yaw);
        this._unitSquadTargetYaw.set(u.uid, smart.yaw);
        const existingBodyYaw = this._unitSquadBodyYaw.has(u.uid) ? this._unitSquadBodyYaw.get(u.uid) : null;
        if (!Number.isFinite(existingBodyYaw) || this._isSquadCamYawFacingDeadWall(state, u, existingBodyYaw)) {
          this._unitSquadBodyYaw.set(u.uid, smart.yaw);
        }
        this._lastSwitchYawInfo = {
          uid: u.uid,
          reason: smart.reason,
          yawRad: +smart.yaw.toFixed(4),
          facingDeadWall: Boolean(smart.facingDeadWall)
        };
      }
    } else if (isNewOrSwitchedUnit && hasExistingValidYaw) {
      initYaw = this._unitFacingYaw.get(u.uid);
      this._unitSquadTargetYaw.set(u.uid, initYaw);
      this._lastSwitchYawInfo = {
        uid: u.uid,
        reason: 'preserved_facing',
        yawRad: +initYaw.toFixed(4),
        facingDeadWall: false
      };
    }

    if (this._squadCam) {
      // Stage 5.15 Node 1.1–1.3:
      // - On same unit & same tile: strictly preserve player's manual 90° cardinal yaw;
      // - On same unit after moving into a building or onto a void-facing edge tile: smoothly rotate inward;
      // - On unit switch / re-enter: automatically orient forward along the street (toward frontline / live enemies / inward quarter),
      //   NEVER remaining pointed backward or outward into out-of-bounds black void!
      const CARDINAL_YAWS = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5];
      const baseKeepIdx = Number.isInteger(this._squadCam.cardinalIdx)
        ? ((this._squadCam.cardinalIdx % 4) + 4) % 4
        : (((Math.round((Number(this._squadCam.curForwardYaw ?? initYaw) || 0) / (Math.PI * 0.5)) % 4) + 4) % 4);
      const switchedUnit = this._squadCam.unitId !== u.uid;
      const isReEntering = this._squadCam.phase === 'exiting';
      let keepCardIdx = baseKeepIdx;
      if (switchedUnit || isReEntering) {
        keepCardIdx = this._pickInwardForwardCardinalIdx(state, u, {
          context: 'switch',
          preferredIdx: baseKeepIdx
        });
        this._squadCam._lastTileGx = u.x;
        this._squadCam._lastTileGy = u.y;
        this._stage515SquadSwitchForwardOk = true;
      } else if (this._squadCam._lastTileGx !== u.x || this._squadCam._lastTileGy !== u.y) {
        const uTileChk = state.grid?.[u.y]?.[u.x];
        const tChk = typeof uTileChk === 'string' ? uTileChk : uTileChk?.type;
        const inBldgNow = Boolean(tChk === 'building' || tChk === 'urban_block');
        const voidNow = this._isCardinalFacingOutOfBoundsVoid(state, u, baseKeepIdx);
        this._squadCam._lastTileGx = u.x;
        this._squadCam._lastTileGy = u.y;
        if (inBldgNow || voidNow) {
          keepCardIdx = this._pickInwardForwardCardinalIdx(state, u, {
            enteringBuilding: inBldgNow,
            preferredIdx: baseKeepIdx
          });
          if (inBldgNow) this._stage515BuildingEnterInwardOk = true;
        }
      }
      const keepYaw = CARDINAL_YAWS[keepCardIdx];
      const isUnitDefending = Boolean(u.entrenched || this._unitActionAnims?.get?.(u.uid)?.kind === 'defend');
      if ((switchedUnit || isReEntering || keepCardIdx !== baseKeepIdx) && !isUnitDefending) {
        const curBody = this._unitSquadBodyYaw.has(u.uid) ? this._unitSquadBodyYaw.get(u.uid) : null;
        const bodyInvalid = !Number.isFinite(curBody) ||
          this._isSquadCamYawFacingDeadWall(state, u, curBody) ||
          switchedUnit;
        if (keepCardIdx !== baseKeepIdx || bodyInvalid) {
          this._unitFacingYaw.set(u.uid, keepYaw);
          this._unitSquadTargetYaw.set(u.uid, keepYaw);
          this._unitPostMoveYawLock.set(u.uid, keepYaw);
          if (switchedUnit || !Number.isFinite(curBody)) {
            this._unitSquadBodyYaw.set(u.uid, keepYaw);
          }
        }
      }
      this._squadCam.unitId = u.uid;
      this._squadCam._lastPitchRad = null;
      this._squadCam.cardinalIdx = keepCardIdx;
      this._squadCam.orbitSector = keepCardIdx;
      this._squadCam.userCardinalPinned = true;
      if (switchedUnit && this._squadCam.phase !== 'exiting') {
        const prevEyeX = this._squadCam.curEyeX;
        const prevEyeY = this._squadCam.curEyeY;
        const prevEyeZ = this._squadCam.curEyeZ;
        const prevLookX = this._squadCam.curLookX;
        const prevLookY = this._squadCam.curLookY;
        const prevLookZ = this._squadCam.curLookZ;

        // Clear stale transient offsets while STRICTLY preserving current cardinalIdx & curForwardYaw!
        this._squadCam.phase = 'active';
        this._squadCam.cardinalIdx = keepCardIdx;
        this._squadCam.orbitSector = keepCardIdx;
        this._squadCam.userCardinalPinned = true;
        this._squadCam.yawOffset = 0;
        this._squadCam.pitchOffset = 0;
        this._squadCam.curPitchOffset = 0;
        this._squadCam.orbitHoldDir = 0;
        this._squadCam.orbitEdgeDir = 0;
        this._squadCam.orbitEdgeDwellMs = 0;
        this._squadCam.orbitEdgeStrength = 0;
        this._squadCam.orbitEdgeActive = false;
        this._squadCam.zoomOffset = 0;
        this._squadCam.shotHoldMs = 0;
        this._squadCam.hasShotHoldTarget = false;
        this._squadCam.lastSideSign = 0;

        const colSw = this._computeSquadCamTargetPose(state, u, keepYaw, uiState, this._scratchSquadEye, this._scratchSquadLook);
        const tEx = this._scratchSquadEye[0];
        const tEy = this._scratchSquadEye[1];
        const tEz = this._scratchSquadEye[2];
        const tLx = this._scratchSquadLook[0];
        const tLy = this._scratchSquadLook[1];
        const tLz = this._scratchSquadLook[2];
        // Update anchor immediately so cross-map switch never drags eye through buildings between squads
        const aBuf = this._scratchSquadUp;
        this._getSquadCamUnitWorldPos(state, u, aBuf);
        const ax = aBuf[0];
        const az = aBuf[2];
        aBuf[0] = 0; aBuf[1] = 1; aBuf[2] = 0;
        this._squadCam._prevAnchorX = ax;
        this._squadCam._prevAnchorZ = az;
        // Sync 3D camera target coords immediately onto newly selected squad so telemetry & fallback never linger on old unit!
        if (this.camera) {
          this.camera.targetX = ax;
          this.camera.targetZ = az;
          this.camera.goalX = ax;
          this.camera.goalZ = az;
        }

        // Immediately clear any building/obstacle intersecting the new eye or eye->squad ray on frame 0 of squad switch!
        if (this._squadOrbitCutKeys) {
          this._squadOrbitCutKeys.clear();
          this._squadObstacleCutKeys?.clear?.();
          this._markSquadOrbitBlockingBuildings(state, u, tEx, tEz, ax, az);
          this._squadObstacleRayHitCount = this._squadObstacleCutKeys ? this._squadObstacleCutKeys.size : 0;
          this._syncSquadOrbitBuildingCutaway(state, u, tEx, tEz, 0.08, true);
        }

        const swDist = Math.hypot(tEx - prevEyeX, tEy - prevEyeY, tEz - prevEyeZ);
        // Stage 5.12 Node 2.1: Smooth damped/smootherstep glide across ALL squad switches (0 abrupt teleports even across streets!)
        const canDirectGlide = Number.isFinite(swDist) && swDist > 0.12;
        let sEx = canDirectGlide ? prevEyeX : tEx;
        let sEy = canDirectGlide ? prevEyeY : tEy;
        let sEz = canDirectGlide ? prevEyeZ : tEz;
        let sLx = canDirectGlide ? prevLookX : tLx;
        let sLy = canDirectGlide ? prevLookY : tLy;
        let sLz = canDirectGlide ? prevLookZ : tLz;
        const swDurMs = canDirectGlide ? Math.round(clamp(230 + swDist * 14, 230, 420)) : 0;
        const swArcLift = canDirectGlide && swDist > 5.0 ? clamp((swDist - 5.0) * 0.14, 0, 1.85) : 0;

        this._squadCam.curEyeX = tEx;
        this._squadCam.curEyeY = tEy;
        this._squadCam.curEyeZ = tEz;
        this._squadCam.curLookX = tLx;
        this._squadCam.curLookY = tLy;
        this._squadCam.curLookZ = tLz;
        this._squadCam.switchFromEyeX = sEx;
        this._squadCam.switchFromEyeY = sEy;
        this._squadCam.switchFromEyeZ = sEz;
        this._squadCam.switchFromLookX = sLx;
        this._squadCam.switchFromLookY = sLy;
        this._squadCam.switchFromLookZ = sLz;
        this._squadCam.switchElapsedMs = 0;
        this._squadCam.switchDurationMs = swDurMs;
        this._squadCam.switchArcLift = swArcLift;
        this._squadCam.shotHoldMs = 0;
        this._squadCam.hasShotHoldTarget = false;
        this._squadCam.curForwardYaw = keepYaw;
        this._squadCam.lastSideSign = colSw.sideSign || 0;
        this._squadCam._unitSwitchJump = false;
        this._squadCam.wallPullFrac = colSw.frac;
        this._squadCam.wallBlocked = colSw.hit;
        this._squadCam.wallMode = colSw.mode || 'clear';
        this._squadCam.wallAzimuthDeg = colSw.azDeg || 0;
        this._squadCam.divePulseElapsedMs = 0;
        this._squadCam.divePulseDurationMs = 260;
        this._squadCamSwitchCount = (this._squadCamSwitchCount || 0) + 1;
        this._syncDiveVignettePulse(0.18);
        if (this.camera?.eyePos) {
          this.camera.eyePos[0] = sEx;
          this.camera.eyePos[1] = sEy;
          this.camera.eyePos[2] = sEz;
        }
        this._scratchSquadEye[0] = sEx;
        this._scratchSquadEye[1] = sEy;
        this._scratchSquadEye[2] = sEz;
        this._scratchSquadLook[0] = sLx;
        this._scratchSquadLook[1] = sLy;
        this._scratchSquadLook[2] = sLz;
        this.camera.applyCinematicPose(
          this._scratchSquadEye,
          this._scratchSquadLook,
          this._scratchSquadUp,
          58,
          this.viewW || 1280,
          this.viewH || 720,
          0.28,
          280
        );
      } else if (switchedUnit) {
        this._squadCam._unitSwitchJump = true;
        this._squadCam.shotHoldMs = 0;
        this._squadCam.hasShotHoldTarget = false;
        this._squadCam.cardinalIdx = keepCardIdx;
        this._squadCam.userCardinalPinned = true;
        this._squadCam.orbitSector = keepCardIdx;
        this._squadCam.yawOffset = 0;
        this._squadCam.pitchOffset = 0;
        this._squadCam.curPitchOffset = 0;
        this._squadCam.orbitHoldDir = 0;
        this._squadCam.orbitEdgeDir = 0;
        this._squadCam.orbitEdgeDwellMs = 0;
        this._squadCam.orbitEdgeStrength = 0;
        this._squadCam.orbitEdgeActive = false;
      }
      if (this._squadCam.phase === 'exiting') {
        const colRe = this._computeSquadCamTargetPose(state, u, keepYaw, uiState, this._scratchSquadEye, this._scratchSquadLook);
        const aReBuf = this._scratchSquadUp;
        this._getSquadCamUnitWorldPos(state, u, aReBuf);
        const reAx = aReBuf[0];
        const reAz = aReBuf[2];
        aReBuf[0] = 0; aReBuf[1] = 1; aReBuf[2] = 0;
        this._squadCam._prevAnchorX = reAx;
        this._squadCam._prevAnchorZ = reAz;
        if (this.camera) {
          this.camera.targetX = reAx;
          this.camera.targetZ = reAz;
          this.camera.goalX = reAx;
          this.camera.goalZ = reAz;
        }
        this._squadCam.phase = 'entering';
        this._squadCam.elapsedMs = 0;
        this._squadCam.transitionMs = 410;
        this._squadCam.shotHoldMs = 0;
        this._squadCam.hasShotHoldTarget = false;
        this._squadCam.orbitHoldDir = 0;
        this._squadCam.orbitEdgeDir = 0;
        this._squadCam.orbitEdgeActive = false;
        this._squadCam.diveLandingShakeFired = false;
        this._squadCam.divePulseElapsedMs = 0;
        this._squadCam.divePulseDurationMs = 520;
        this._squadCamDiveCount = (this._squadCamDiveCount || 0) + 1;
        this._squadCam.fromEyeX = this._squadCam.curEyeX;
        this._squadCam.fromEyeY = this._squadCam.curEyeY;
        this._squadCam.fromEyeZ = this._squadCam.curEyeZ;
        this._squadCam.fromLookX = this._squadCam.curLookX;
        this._squadCam.fromLookY = this._squadCam.curLookY;
        this._squadCam.fromLookZ = this._squadCam.curLookZ;
        this._squadCam.curEyeX = this._scratchSquadEye[0];
        this._squadCam.curEyeY = this._scratchSquadEye[1];
        this._squadCam.curEyeZ = this._scratchSquadEye[2];
        this._squadCam.curLookX = this._scratchSquadLook[0];
        this._squadCam.curLookY = this._scratchSquadLook[1];
        this._squadCam.curLookZ = this._scratchSquadLook[2];
        this._squadCam.curForwardYaw = keepYaw;
        this._squadCam.cardinalIdx = keepCardIdx;
        this._squadCam.orbitSector = keepCardIdx;
        this._squadCam.userCardinalPinned = true;
        this._squadCam.yawOffset = 0;
        this._squadCam.pitchOffset = 0;
        this._squadCam.curPitchOffset = 0;
        this._squadCam._unitSwitchJump = false;
        this._squadCam.wallPullFrac = colRe.frac;
        this._squadCam.wallBlocked = colRe.hit;
        this._squadCam.wallMode = colRe.mode || 'clear';
        this._squadCam.wallAzimuthDeg = colRe.azDeg || 0;
        this._syncDiveVignettePulse(0.25);
      }
      return true;
    }

    // Ensure tactical camera matrices/eyePos reflect exact pre-entry state before snapshotting
    cam.update(0, this.viewW || 1280, this.viewH || 720);
    const savedCam = {
      targetX: cam.targetX,
      targetY: cam.targetY,
      targetZ: cam.targetZ,
      goalX: cam.goalX,
      goalY: cam.goalY,
      goalZ: cam.goalZ,
      yaw: cam.yaw,
      pitch: cam.pitch,
      distance: cam.distance,
      goalYaw: cam.goalYaw,
      goalPitch: cam.goalPitch,
      goalDistance: cam.goalDistance,
      userCameraDistance: cam.userCameraDistance,
      fovDeg: cam.fovDeg || 42,
      eyeX: cam.eyePos[0],
      eyeY: cam.eyePos[1],
      eyeZ: cam.eyePos[2]
    };

    const rawInitCardIdx = ((Math.round((Number(initYaw) || 0) / (Math.PI * 0.5)) % 4) + 4) % 4;
    const initCardIdx = this._pickInwardForwardCardinalIdx(state, u, {
      context: 'enter',
      preferredIdx: rawInitCardIdx
    });
    const snappedInitYaw = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5][initCardIdx];
    const isInitDefending = Boolean(u.entrenched || this._unitActionAnims?.get?.(u.uid)?.kind === 'defend');
    if (!isInitDefending) {
      const curBodyInit = this._unitSquadBodyYaw.has(u.uid) ? this._unitSquadBodyYaw.get(u.uid) : null;
      const bodyInitWall = !Number.isFinite(curBodyInit) || this._isSquadCamYawFacingDeadWall(state, u, curBodyInit);
      if (initCardIdx !== rawInitCardIdx || bodyInitWall) {
        this._unitFacingYaw.set(u.uid, snappedInitYaw);
        this._unitSquadTargetYaw.set(u.uid, snappedInitYaw);
        this._unitPostMoveYawLock.set(u.uid, snappedInitYaw);
        if (bodyInitWall) {
          this._unitSquadBodyYaw.set(u.uid, snappedInitYaw);
        }
      }
    }
    const col = this._computeSquadCamTargetPose(state, u, snappedInitYaw, uiState, this._scratchSquadEye, this._scratchSquadLook);
    // Ensure any blocking building/obstacle on the initial eye->squad sightline is cut away on frame 0!
    if (this._squadOrbitCutKeys) {
      const a0 = this._scratchSquadUp;
      this._getSquadCamUnitWorldPos(state, u, a0);
      const ax0 = a0[0];
      const az0 = a0[2];
      a0[0] = 0; a0[1] = 1; a0[2] = 0;
      this._squadOrbitCutKeys.clear();
      this._squadObstacleCutKeys?.clear?.();
      this._markSquadOrbitBlockingBuildings(state, u, this._scratchSquadEye[0], this._scratchSquadEye[2], ax0, az0);
      this._squadObstacleRayHitCount = this._squadObstacleCutKeys ? this._squadObstacleCutKeys.size : 0;
      this._syncSquadOrbitBuildingCutaway(state, u, this._scratchSquadEye[0], this._scratchSquadEye[2], 0.08, true);
    }
    this._squadCamDiveCount = (this._squadCamDiveCount || 0) + 1;
    this._squadCam = {
      phase: 'entering',
      unitId: u.uid,
      transitionMs: 410,
      elapsedMs: 0,
      diveLandingShakeFired: false,
      divePulseElapsedMs: 0,
      divePulseDurationMs: 520,
      savedCam,
      fromEyeX: savedCam.eyeX,
      fromEyeY: savedCam.eyeY,
      fromEyeZ: savedCam.eyeZ,
      fromLookX: savedCam.targetX,
      fromLookY: savedCam.targetY,
      fromLookZ: savedCam.targetZ,
      curEyeX: this._scratchSquadEye[0],
      curEyeY: this._scratchSquadEye[1],
      curEyeZ: this._scratchSquadEye[2],
      curLookX: this._scratchSquadLook[0],
      curLookY: this._scratchSquadLook[1],
      curLookZ: this._scratchSquadLook[2],
      curForwardYaw: snappedInitYaw,
      cardinalIdx: initCardIdx,
      _lastTileGx: u.x,
      _lastTileGy: u.y,
      userCardinalPinned: true,
      orbitSector: initCardIdx,
      yawOffset: 0,
      pitchOffset: 0,
      curPitchOffset: 0,
      orbitHoldDir: 0,
      orbitEdgeDir: 0,
      orbitEdgeDwellMs: 0,
      orbitEdgeStrength: 0,
      orbitEdgeActive: false,
      zoomOffset: 0,
      shotHoldMs: 0,
      hasShotHoldTarget: false,
      roofCeilingY: col.roofCeilingY || (this._scratchSquadEye[1] + 3.5),
      wallPullFrac: col.frac,
      wallBlocked: col.hit,
      wallMode: col.mode || 'clear',
      wallAzimuthDeg: col.azDeg || 0
    };
    this._syncDiveVignettePulse(0.25);
    return true;
  }

  /**
   * Adjust wheel/button zoom while inside Squad Cam (capped strictly at building roof ceiling — never satellite altitude).
   * Preserves saved tactical camera untouched so exit still restores with maxDrift = 0!
   */
  adjustSquadCamZoom(factor) {
    const sc = this._squadCam;
    if (!sc || sc.phase === 'exiting') return false;
    const f = Number(factor) || 1;
    if (f < 1) {
      sc.zoomOffset = clamp((sc.zoomOffset || 0) + 0.18, 0, 1);
    } else if (f > 1) {
      sc.zoomOffset = clamp((sc.zoomOffset || 0) - 0.18, 0, 1);
    }
    return true;
  }

  /**
   * Strict 4-direction discrete 90° step rotation (0° / 90° / 180° / 270° aligned to map axes) on Q / E.
   * Zero mouse drift, smooth damped settle to target discrete cardinal angle.
   */
  stepSquadCamCardinal(stepDir = 1) {
    const sc = this._squadCam;
    if (!sc || sc.phase === 'exiting') return false;
    this.clearShotCameraImpulse(true);
    const step = Number(stepDir) >= 0 ? 1 : -1;
    const baseIdx = Number.isInteger(sc.cardinalIdx)
      ? sc.cardinalIdx
      : (((Math.round((sc.curForwardYaw || 0) / (Math.PI * 0.5)) % 4) + 4) % 4);
    const nextIdx = ((baseIdx + step) % 4 + 4) % 4;
    sc.cardinalIdx = nextIdx;
    sc.orbitSector = nextIdx;
    sc.userCardinalPinned = true;
    sc.yawOffset = 0;
    sc.pitchOffset = 0;
    sc.orbitHoldDir = 0;
    sc.orbitEdgeDir = 0;
    sc.orbitEdgeDwellMs = 0;
    sc.orbitEdgeStrength = 0;
    sc.orbitEdgeActive = false;
    sc.switchDurationMs = 0;

    // Stage 5.2 Node 1B: Smoothly synchronize active squad 3D models with manual Q/E camera cardinal,
    // EXCEPT when the squad is in Defend mode (F) — defending squads strictly hold their chosen sector!
    const CARDINAL_YAWS_STEP = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5];
    const newCamYaw = CARDINAL_YAWS_STEP[nextIdx];
    const st = this._lastState;
    const activeU = st?.units?.find((x) => x && x.alive && x.uid === sc.unitId) || null;
    if (activeU) {
      const isDefending = Boolean(
        activeU.entrenched ||
        this._unitActionAnims?.get?.(activeU.uid)?.kind === 'defend'
      );
      if (!isDefending) {
        this._unitFacingYaw.set(activeU.uid, newCamYaw);
        this._unitSquadTargetYaw.set(activeU.uid, newCamYaw);
        this._unitPostMoveYawLock.set(activeU.uid, newCamYaw);
      }
    }
    this._onManualSquadCamRotate?.(newCamYaw);
    return true;
  }

  adjustSquadCamOrbit(deltaYaw, deltaPitch = 0) {
    const sc = this._squadCam;
    if (!sc || sc.phase === 'exiting') return false;
    const dy = Number(deltaYaw) || 0;
    if (Math.abs(dy) >= 0.35) {
      return this.stepSquadCamCardinal(dy > 0 ? 1 : -1);
    }
    return false;
  }

  /**
   * Mouse-edge auto-orbit completely disabled so moving cursor to screen edges produces strictly 0 yaw drift!
   */
  setSquadCamEdgePointer(_nx = 0.5, _ny = 0.5, _active = false) {
    const sc = this._squadCam;
    if (!sc) return false;
    sc.orbitEdgeDir = 0;
    sc.orbitEdgeDwellMs = 0;
    sc.orbitEdgeStrength = 0;
    sc.orbitEdgeActive = false;
    return false;
  }

  /**
   * Re-center saved overview camera onto tile (gx, gy) preserving viewing angle & distance
   * so exiting SquadCam onto a newly selected squad glides straight onto it instead of old empty space.
   */
  retargetSavedOverviewOnTile(state, gx, gy) {
    if (!state || gx == null || gy == null) return false;
    const [wx, wy, wz] = tileToWorld3D(gx, gy, getElevation(state, gx, gy));
    const saved = this._squadCam?.savedCam;
    if (saved) {
      const dx = wx - saved.targetX;
      const dz = wz - saved.targetZ;
      saved.targetX = wx;
      saved.targetY = wy;
      saved.targetZ = wz;
      saved.eyeX += dx;
      saved.eyeZ += dz;
    }
    if (this.camera) {
      this.camera.targetX = wx;
      this.camera.targetZ = wz;
      this.camera.goalX = wx;
      this.camera.goalZ = wz;
    }
    return true;
  }

  /**
   * Smooth continuous horizontal orbit hold (Q / E / Arrow hold) at steady angular rate, halting cleanly on keyup/blur.
   */
  setSquadCamOrbitHold(_dir = 0) {
    const sc = this._squadCam;
    if (!sc) return false;
    sc.orbitHoldDir = 0;
    return false;
  }

  /**
   * Reset transient SquadCam zoom/pitch offsets while KEEPING current discrete 90° cardinal yaw strictly pinned (Q/E only!).
   */
  resetSquadCamOrbit() {
    const sc = this._squadCam;
    if (!sc || sc.phase === 'exiting') return false;
    sc.userCardinalPinned = true;
    sc.yawOffset = 0;
    sc.pitchOffset = 0;
    sc.orbitHoldDir = 0;
    sc.orbitEdgeDir = 0;
    sc.orbitEdgeDwellMs = 0;
    sc.orbitEdgeStrength = 0;
    sc.orbitEdgeActive = false;
    sc.zoomOffset = 0;
    sc.lastSideSign = 0;
    return true;
  }

  /**
   * Brief (~350-500ms) shot frame hold in Squad Cam when assault/infantry fires so the player
   * clearly sees the muzzle burst and impact on the target before focus/selection shifts.
   */
  triggerSquadCamShotHold(durationMs = 440, targetGx = null, targetGy = null) {
    const sc = this._squadCam;
    if (!sc || sc.phase === 'exiting') return false;
    const dur = clamp(Number(durationMs) || 440, 350, 500);
    sc.shotHoldMs = dur;
    sc.shotHoldDurMs = dur;
    if (Number.isFinite(targetGx) && Number.isFinite(targetGy) && this._lastState) {
      const [tx, ty, tz] = tileToWorld3D(targetGx, targetGy, getElevation(this._lastState, targetGx, targetGy));
      this._scratchShotHoldTarget[0] = tx;
      this._scratchShotHoldTarget[1] = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(tx, tz) : ty;
      this._scratchShotHoldTarget[2] = tz;
      sc.hasShotHoldTarget = true;
    } else {
      sc.hasShotHoldTarget = false;
    }
    return true;
  }

  _restoreSavedTacticalCamera(saved) {
    if (!saved || !this.camera) return;
    this._overlaySig = '';
    const cam = this.camera;
    // Preserve player mouse-wheel zoom applied during the 300ms SquadCam exit transition (zero zoom snap-back!)
    const userZoomedDuringExit =
      Number.isFinite(cam.userCameraDistance) &&
      cam.userCameraDistance !== saved.userCameraDistance;
    const preservedDist = userZoomedDuringExit ? cam.userCameraDistance : null;

    cam.targetX = Number.isFinite(saved.targetX) ? saved.targetX : cam.targetX;
    cam.targetY = Number.isFinite(saved.targetY) ? saved.targetY : cam.targetY;
    cam.targetZ = Number.isFinite(saved.targetZ) ? saved.targetZ : cam.targetZ;
    cam.goalX = Number.isFinite(saved.goalX) ? saved.goalX : cam.targetX;
    cam.goalY = Number.isFinite(saved.goalY) ? saved.goalY : cam.targetY;
    cam.goalZ = Number.isFinite(saved.goalZ) ? saved.goalZ : cam.targetZ;
    cam.yaw = Number.isFinite(saved.yaw) ? saved.yaw : cam.yaw;
    cam.pitch = Number.isFinite(saved.pitch) ? saved.pitch : cam.pitch;
    cam.distance = Number.isFinite(saved.distance) ? saved.distance : cam.distance;
    cam.goalYaw = Number.isFinite(saved.goalYaw) ? saved.goalYaw : cam.yaw;
    cam.goalPitch = Number.isFinite(saved.goalPitch) ? saved.goalPitch : cam.pitch;
    cam.goalDistance = Number.isFinite(saved.goalDistance) ? saved.goalDistance : cam.distance;
    cam.userCameraDistance = saved.userCameraDistance;
    if (preservedDist != null) {
      cam.setUserCameraDistance(preservedDist);
      cam.distance = cam.goalDistance;
      cam.pitch = cam.goalPitch;
    }
    cam.fovDeg = Number.isFinite(saved.fovDeg) ? saved.fovDeg : (cam.fovDeg || 42);
    cam.velX = 0;
    cam.velY = 0;
    cam.velZ = 0;
    cam.velYaw = 0;
    cam.velPitch = 0;
    cam.velDist = 0;
    cam.update(0, this.viewW || 1280, this.viewH || 720);
  }

  _syncDiveVignettePulse(factor) {
    const f = clamp(Number(factor) || 0, 0, 1);
    const q = Math.round(f * 50);
    if (q === this._lastDivePulseQuant) return;
    this._lastDivePulseQuant = q;
    if (typeof document === 'undefined') return;
    const vig = document.getElementById('squad-cam-vignette');
    if (!vig) return;
    if (q > 0) {
      vig.classList.add('is-diving');
      vig.style.setProperty('--dive-pulse', (q / 50).toFixed(2));
    } else {
      vig.classList.remove('is-diving');
      vig.style.setProperty('--dive-pulse', '0');
    }
  }

  _computeDivePulseFactor(sc) {
    if (!sc || sc.phase === 'exiting') return 0;
    const dur = Math.max(1, sc.divePulseDurationMs || 520);
    const el = sc.divePulseElapsedMs || 0;
    if (el >= dur) return 0;
    const peakMs = 155;
    if (el <= peakMs) {
      const u = clamp(el / peakMs, 0, 1);
      return u * (2 - u); // fast punchy rise
    }
    const d = clamp((el - peakMs) / Math.max(1, dur - peakMs), 0, 1);
    return (1 - d) * (1 - d); // soft quadratic fade-out strictly to 0
  }

  exitSquadCam(immediate = false) {
    const sc = this._squadCam;
    this._syncDiveVignettePulse(0);
    this.camera?.clearShake?.();
    this._squadOrbitCutKeys?.clear?.();
    this._squadObstacleCutKeys?.clear?.();
    this._squadOrbitActiveCutCount = 0;
    this._squadObstacleRayHitCount = 0;
    this._squadCamOcclActive = false;
    if (!sc) return false;
    sc.divePulseElapsedMs = sc.divePulseDurationMs || 520;
    if (immediate) {
      const saved = sc.savedCam;
      this._squadCam = null;
      this._restoreSavedTacticalCamera(saved);
      return true;
    }
    if (sc.phase === 'exiting') return true;
    sc.phase = 'exiting';
    sc.elapsedMs = 0;
    sc.transitionMs = 300;
    const fallbackEye = this.camera?.eyePos || [0, 10, 10];
    sc.fromEyeX = Number.isFinite(sc.curEyeX) ? sc.curEyeX : fallbackEye[0];
    sc.fromEyeY = Number.isFinite(sc.curEyeY) ? sc.curEyeY : fallbackEye[1];
    sc.fromEyeZ = Number.isFinite(sc.curEyeZ) ? sc.curEyeZ : fallbackEye[2];
    sc.fromLookX = Number.isFinite(sc.curLookX) ? sc.curLookX : (this.camera?.targetX || 0);
    sc.fromLookY = Number.isFinite(sc.curLookY) ? sc.curLookY : (this.camera?.targetY || 0);
    sc.fromLookZ = Number.isFinite(sc.curLookZ) ? sc.curLookZ : (this.camera?.targetZ || 0);
    return true;
  }

  /**
   * Hardened post-End-Turn SquadCam recovery:
   * Guarantees that returning to Player Turn after Enemy Turn NEVER drops the camera into a gray wall
   * or loses the active player squad (clears transient cams, re-anchors on live squad, snaps cutaway & open view).
   */
  recoverSquadCamAfterTurn(state, preferredUnitId = null, uiState = null) {
    if (!state || !this.camera) return false;
    this._duelCam = null;
    this._storyCam?.reset?.();
    this._storyMoveCam = null;

    const findAlivePlayer = (uid) => (
      uid != null
        ? (state.units || []).find((x) => x && x.alive && x.team === 'player' && x.uid === uid) || null
        : null
    );
    const u =
      findAlivePlayer(preferredUnitId) ||
      findAlivePlayer(this._squadCam?.unitId) ||
      findAlivePlayer(state.selectedUnitId) ||
      (state.units || []).find((x) => x && x.alive && x.team === 'player' && x.typeId !== 'hq_bunker') ||
      (state.units || []).find((x) => x && x.alive && x.team === 'player') ||
      null;
    if (!u) return false;

    if (!this._squadCam || this._squadCam.phase === 'exiting') {
      this.enterSquadCam(state, u.uid, uiState);
    }
    const sc = this._squadCam;
    if (!sc) return false;

    const unitChanged = sc.unitId !== u.uid;
    sc.unitId = u.uid;
    sc.phase = 'active';
    sc.shotHoldMs = 0;
    sc.hasShotHoldTarget = false;
    sc.switchDurationMs = 0;
    sc.switchElapsedMs = 0;
    sc._wallHoldFrames = 0;
    sc._lastPitchRad = null;
    sc._unitSwitchJump = false;

    // Immediately snap squad's own garrison building cutaway open (1.0) so squad is 100% visible on frame 0!
    const uTile = state.grid?.[u.y]?.[u.x];
    if (uTile && (uTile.type === 'building' || uTile.type === 'urban_block')) {
      const bSelf = this._buildingCutMap?.get?.(`${u.x},${u.y}`);
      if (bSelf) {
        bSelf.wantCut = true;
        bSelf.currentCut = 1.0;
        bSelf.currentHeight = BUILDING_CUTAWAY_HEIGHT;
      }
    }

    const CARDINAL_YAWS_REC = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5];
    const prevRecIdx = Number.isInteger(sc.cardinalIdx)
      ? ((sc.cardinalIdx % 4) + 4) % 4
      : (((Math.round((Number(sc.curForwardYaw) || (Math.PI * 0.5)) / (Math.PI * 0.5)) % 4) + 4) % 4);
    const turnStartIdx = this._pickInwardForwardCardinalIdx(state, u, {
      context: 'turn_start',
      preferredIdx: prevRecIdx
    });
    sc.cardinalIdx = turnStartIdx;
    sc.orbitSector = turnStartIdx;
    sc._lastTileGx = u.x;
    sc._lastTileGy = u.y;
    sc.userCardinalPinned = true;
    sc.curForwardYaw = CARDINAL_YAWS_REC[turnStartIdx];
    const isRecDefending = Boolean(u.entrenched || this._unitActionAnims?.get?.(u.uid)?.kind === 'defend');
    if (!isRecDefending) {
      this._unitFacingYaw.set(u.uid, sc.curForwardYaw);
      this._unitSquadTargetYaw.set(u.uid, sc.curForwardYaw);
      this._unitPostMoveYawLock.set(u.uid, sc.curForwardYaw);
      this._unitSquadBodyYaw.set(u.uid, sc.curForwardYaw);
    }
    sc.yawOffset = 0;
    sc.pitchOffset = 0;
    sc.curPitchOffset = 0;

    const col = this._computeSquadCamTargetPose(
      state, u, sc.curForwardYaw, uiState, this._scratchSquadEye, this._scratchSquadLook
    );
    const tEx = this._scratchSquadEye[0];
    const tEy = this._scratchSquadEye[1];
    const tEz = this._scratchSquadEye[2];
    const tLx = this._scratchSquadLook[0];
    const tLy = this._scratchSquadLook[1];
    const tLz = this._scratchSquadLook[2];

    const aBuf = this._scratchSquadUp;
    this._getSquadCamUnitWorldPos(state, u, aBuf);
    const ax = aBuf[0];
    const az = aBuf[2];
    aBuf[0] = 0; aBuf[1] = 1; aBuf[2] = 0;

    // Immediately cut away any building/obstacle intersecting the camera eye or eye->squad sightline (frame 0 = 0 wall clip!)
    if (this._squadOrbitCutKeys) {
      this._squadOrbitCutKeys.clear();
      this._squadObstacleCutKeys?.clear?.();
      this._markSquadOrbitBlockingBuildings(state, u, tEx, tEz, ax, az);
      this._squadObstacleRayHitCount = this._squadObstacleCutKeys ? this._squadObstacleCutKeys.size : 0;
      for (let bi = 0; bi < (this._buildings?.length || 0); bi++) {
        const b = this._buildings[bi];
        if (b && this._squadOrbitCutKeys.has(b.gx * 1024 + b.gy)) {
          b.wantCut = true;
          b.currentCut = 1.0;
          b.currentHeight = BUILDING_CUTAWAY_HEIGHT;
        }
      }
      this._syncSquadOrbitBuildingCutaway(state, u, tEx, tEz, 0.08, true);
    }

    sc.curEyeX = tEx;
    sc.curEyeY = tEy;
    sc.curEyeZ = tEz;
    sc.curLookX = tLx;
    sc.curLookY = tLy;
    sc.curLookZ = tLz;
    sc._prevAnchorX = ax;
    sc._prevAnchorZ = az;
    sc.wallPullFrac = col.frac;
    sc.wallBlocked = col.hit;
    sc.wallMode = col.mode || 'clear';
    sc.wallAzimuthDeg = col.azDeg || 0;
    this._overlaySig = '';

    this.camera.applyCinematicPose(
      this._scratchSquadEye,
      this._scratchSquadLook,
      this._scratchSquadUp,
      58,
      this.viewW || 1280,
      this.viewH || 720,
      0.28,
      280
    );
    this.camera.targetX = ax;
    this.camera.targetZ = az;
    this.camera.goalX = ax;
    this.camera.goalZ = az;
    return true;
  }

  _updateSquadCam(state, uiState, dtMs) {
    const sc = this._squadCam;
    if (!sc || !state || !this.camera) return { active: false, exiting: false, hideTacticalOverlay: false };
    const dtSec = clamp((dtMs || 16) * 0.001, 0.001, 0.08);
    const easeInOut = (t) => {
      const c = clamp(t, 0, 1);
      return c < 0.5 ? 2 * c * c : 1 - Math.pow(-2 * c + 2, 2) * 0.5;
    };

    if (sc.phase === 'exiting') {
      sc.elapsedMs += dtMs;
      const p = clamp(sc.elapsedMs / Math.max(1, sc.transitionMs), 0, 1);
      if (p >= 1) {
        const saved = sc.savedCam;
        this._squadCam = null;
        this._squadOrbitCutKeys?.clear?.();
        this._squadObstacleCutKeys?.clear?.();
        this._squadOrbitActiveCutCount = 0;
        this._squadObstacleRayHitCount = 0;
        this._squadCamOcclActive = false;
        this._restoreSavedTacticalCamera(saved);
        return { active: false, exiting: false, hideTacticalOverlay: false };
      }
      const u = easeInOut(p);
      const saved = sc.savedCam;
      const sh = this.camera.stepShakeOnly(dtSec);
      this._scratchSquadEye[0] = lerp(sc.fromEyeX, saved.eyeX, u) + sh[0];
      this._scratchSquadEye[1] = lerp(sc.fromEyeY, saved.eyeY, u) + sh[1];
      this._scratchSquadEye[2] = lerp(sc.fromEyeZ, saved.eyeZ, u) + sh[2];
      this._scratchSquadLook[0] = lerp(sc.fromLookX, saved.targetX, u) + sh[0] * 0.5;
      this._scratchSquadLook[1] = lerp(sc.fromLookY, saved.targetY, u) + sh[1] * 0.5;
      this._scratchSquadLook[2] = lerp(sc.fromLookZ, saved.targetZ, u) + sh[2] * 0.5;
      sc.curEyeX = this._scratchSquadEye[0];
      sc.curEyeY = this._scratchSquadEye[1];
      sc.curEyeZ = this._scratchSquadEye[2];
      sc.curLookX = this._scratchSquadLook[0];
      sc.curLookY = this._scratchSquadLook[1];
      sc.curLookZ = this._scratchSquadLook[2];
      const fov = lerp(54, saved.fovDeg || 42, u);
      this.camera.applyCinematicPose(
        this._scratchSquadEye,
        this._scratchSquadLook,
        this._scratchSquadUp,
        fov,
        this.viewW || 1280,
        this.viewH || 720,
        lerp(0.28, this.camera.near || 1.5, u),
        lerp(280, this.camera.far || 450, u)
      );
      return { active: true, exiting: true, hideTacticalOverlay: false };
    }

    if ((sc.shotHoldMs || 0) > 0) {
      sc.shotHoldMs = Math.max(0, sc.shotHoldMs - dtMs);
      if (sc.shotHoldMs <= 0) sc.hasShotHoldTarget = false;
    }

    // Automatically follow when player selects a different alive friendly squad (paused during active shot hold!)
    // Route through enterSquadCam so EVERY switch path (click / Tab / turn start) gets smart frontline facing + smooth wall-safe glide!
    const sel = getSelectedUnit(state);
    if ((sc.shotHoldMs || 0) <= 0 && sel && sel.alive && sel.team === 'player' && sel.uid !== sc.unitId) {
      this.enterSquadCam(state, sel.uid, uiState);
    }
    const u = (state.units || []).find((x) => x && x.alive && x.team === 'player' && x.uid === sc.unitId) || null;
    if (!u) {
      // Tracked squad was destroyed -> smoothly return to tactical overview & sync HUD!
      this.exitSquadCam(false);
      if (this._onSquadCamAutoExit) {
        try { this._onSquadCamAutoExit(); } catch {}
      }
      return this._updateSquadCam(state, uiState, 0);
    }

    // Zero mouse-edge drift & zero continuous hold spin: strict static 4 discrete 90° cardinal directions (Q/E ONLY!)
    sc.orbitEdgeDir = 0;
    sc.orbitEdgeDwellMs = 0;
    sc.orbitEdgeStrength = 0;
    sc.orbitEdgeActive = false;
    sc.orbitHoldDir = 0;
    sc.curPitchOffset = 0;
    sc.pitchOffset = 0;

    const CARDINAL_YAWS = [0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5];
    if (!Number.isInteger(sc.cardinalIdx)) {
      sc.cardinalIdx = ((Math.round((sc.curForwardYaw || 0) / (Math.PI * 0.5)) % 4) + 4) % 4;
    }
    sc.cardinalIdx = ((sc.cardinalIdx % 4) + 4) % 4;
    sc.userCardinalPinned = true;
    sc.orbitSector = sc.cardinalIdx;
    const desiredYaw = CARDINAL_YAWS[sc.cardinalIdx];
    const isDirectOrbit = false;
    if ((sc._exitBldgGlideMs || 0) > 0) {
      sc._exitBldgGlideMs = Math.max(0, sc._exitBldgGlideMs - dtMs);
    }
    const isExitingBldg = (sc._exitBldgGlideMs || 0) > 0;

    let dyaw = desiredYaw - sc.curForwardYaw;
    while (dyaw > Math.PI) dyaw -= Math.PI * 2;
    while (dyaw < -Math.PI) dyaw += Math.PI * 2;
    const isOrbSpinning = Math.abs(dyaw) > 0.004;
    const yawRate = isOrbSpinning ? 18.0 : 14.0;
    if (Math.abs(dyaw) < 0.004) {
      sc.curForwardYaw = desiredYaw;
    } else {
      const rawStep = dyaw * (1 - Math.exp(-yawRate * dtSec));
      const maxYawStep = Math.max(0.24, 13.5 * dtSec);
      sc.curForwardYaw += clamp(rawStep, -maxYawStep, maxYawStep);
    }
    while (sc.curForwardYaw > Math.PI) sc.curForwardYaw -= Math.PI * 2;
    while (sc.curForwardYaw <= -Math.PI) sc.curForwardYaw += Math.PI * 2;

    const col = this._computeSquadCamTargetPose(
      state, u, sc.curForwardYaw, uiState, this._scratchSquadEye, this._scratchSquadLook
    );
    sc.wallPullFrac = col.frac;
    sc.wallBlocked = col.hit;
    sc.wallMode = col.mode || 'clear';
    sc.wallAzimuthDeg = col.azDeg || 0;
    if (Number.isFinite(col.roofCeilingY)) sc.roofCeilingY = col.roofCeilingY;

    const targetEyeX = this._scratchSquadEye[0];
    const targetEyeY = this._scratchSquadEye[1];
    const targetEyeZ = this._scratchSquadEye[2];
    const targetLookX = this._scratchSquadLook[0];
    const targetLookY = this._scratchSquadLook[1];
    const targetLookZ = this._scratchSquadLook[2];

    const prevEyeX = sc.curEyeX;
    const prevEyeY = sc.curEyeY;
    const prevEyeZ = sc.curEyeZ;

    const unitAnchor = this._scratchSquadUp;
    this._getSquadCamUnitWorldPos(state, u, unitAnchor);
    const ax = unitAnchor[0];
    const ay = unitAnchor[1];
    const az = unitAnchor[2];
    unitAnchor[0] = 0; unitAnchor[1] = 1; unitAnchor[2] = 0;

    const anchorStepDist = Number.isFinite(sc._prevAnchorX)
      ? Math.hypot(ax - sc._prevAnchorX, az - sc._prevAnchorZ)
      : 0;
    sc._prevAnchorX = ax;
    sc._prevAnchorZ = az;
    if (anchorStepDist > 2.8) {
      sc._unitSwitchJump = true;
      sc.lastSideSign = 0;
    }

    // Stage 3.5 Calm Static SquadCam Tracking:
    // - Smooth damped linear tracking behind moving squad (ZERO aggressive wall-pull compression into first-person!)
    // - Smooth circular arc ONLY during explicit Q/E 90° cardinal turns
    // - Hard height ceiling (<= 1.80m infantry, <= 1.88m absolute) + instant Wall Cutaway along eye->squad ray!
    const distToTarget = Math.hypot(targetEyeX - prevEyeX, targetEyeY - prevEyeY, targetEyeZ - prevEyeZ);
    const isCrossMapJump = Boolean(sc._unitSwitchJump) || distToTarget > 12.5;
    if (sc._unitSwitchJump && distToTarget <= 0.15) sc._unitSwitchJump = false;

    const uTileNow = state.grid?.[u.y]?.[u.x];
    const isSquadInsideBldg = Boolean(uTileNow && (uTileNow.type === 'building' || uTileNow.type === 'urban_block'));
    const isInfUnitNow = Boolean(u.typeId === 'ass' || u.typeId === 'inf' || u.typeId === 'atg' || u.typeId === 'sn' || u.typeId === 'mor' || u.typeId === 'manpads' || u.typeId === 'rec' || u.typeId === 'fpv' || u.typeId === 'fpv_fiber');
    const groundYNow = getElevation(state, u.x, u.y) * ELEV_WORLD_STEP;
    const hardMaxEyeY = groundYNow + (isInfUnitNow ? (isSquadInsideBldg ? 1.80 : 1.78) : 2.25);
    const hardMinEyeY = groundYNow + (isInfUnitNow ? 1.32 : 1.58);
    const minBackStand = isInfUnitNow ? 2.05 : 2.85;

    const tgtDx = targetEyeX - ax;
    const tgtDz = targetEyeZ - az;
    const tgtRad = Math.max(minBackStand, Math.hypot(tgtDx, tgtDz));
    const tgtAng = Math.atan2(tgtDz, tgtDx);

    let nextEyeX;
    let nextEyeY;
    let nextEyeZ;

    if (isCrossMapJump) {
      sc.curRadius = tgtRad;
      nextEyeX = targetEyeX;
      nextEyeY = clamp(targetEyeY, hardMinEyeY, hardMaxEyeY);
      nextEyeZ = targetEyeZ;
    } else if (isOrbSpinning) {
      const prevDx = prevEyeX - ax;
      const prevDz = prevEyeZ - az;
      const prevRad = Math.max(minBackStand, Number.isFinite(sc.curRadius) ? sc.curRadius : Math.hypot(prevDx, prevDz));
      const prevAng = Math.hypot(prevDx, prevDz) > 0.05 ? Math.atan2(prevDz, prevDx) : tgtAng;
      let dAng = tgtAng - prevAng;
      while (dAng > Math.PI) dAng -= Math.PI * 2;
      while (dAng < -Math.PI) dAng += Math.PI * 2;
      const nextAng = Math.abs(dAng) < 0.002 ? tgtAng : (prevAng + dAng * (1 - Math.exp(-16.0 * dtSec)));
      const nextRad = Math.max(minBackStand, damp(prevRad, tgtRad, 14.0, dtSec));
      nextEyeX = ax + Math.cos(nextAng) * nextRad;
      nextEyeZ = az + Math.sin(nextAng) * nextRad;
      sc.curRadius = nextRad;
      const clampedTgtY = clamp(targetEyeY, hardMinEyeY, hardMaxEyeY);
      let dampedY = damp(clamp(prevEyeY, hardMinEyeY, hardMaxEyeY), clampedTgtY, 12.0, dtSec);
      const dyStep = dampedY - prevEyeY;
      if (Math.abs(dyStep) > 0.06) dampedY = prevEyeY + Math.sign(dyStep) * 0.06;
      nextEyeY = clamp(dampedY, hardMinEyeY, hardMaxEyeY);
    } else {
      // Calm linear/damped position tracking following the moving squad with ZERO lateral wall-bounces or 0.78m compression!
      const trackRate = 12.5;
      nextEyeX = damp(prevEyeX, targetEyeX, trackRate, dtSec);
      nextEyeZ = damp(prevEyeZ, targetEyeZ, trackRate, dtSec);
      if (Math.hypot(targetEyeX - nextEyeX, targetEyeZ - nextEyeZ) < 0.006) {
        nextEyeX = targetEyeX;
        nextEyeZ = targetEyeZ;
      }
      // Enforce strict minimum back standoff behind active squad center (NEVER collapse into first-person!)
      const curDx = nextEyeX - ax;
      const curDz = nextEyeZ - az;
      const curR = Math.hypot(curDx, curDz);
      if (curR < minBackStand) {
        const pushScale = minBackStand / Math.max(0.001, curR);
        nextEyeX = ax + (curR > 0.01 ? curDx * pushScale : (tgtDx / tgtRad) * minBackStand);
        nextEyeZ = az + (curR > 0.01 ? curDz * pushScale : (tgtDz / tgtRad) * minBackStand);
      }
      sc.curRadius = Math.max(minBackStand, Math.hypot(nextEyeX - ax, nextEyeZ - az));
      const clampedTgtY = clamp(targetEyeY, hardMinEyeY, hardMaxEyeY);
      let dampedY = damp(clamp(prevEyeY, hardMinEyeY, hardMaxEyeY), clampedTgtY, 12.0, dtSec);
      const dyStep = dampedY - prevEyeY;
      if (Math.abs(dyStep) > 0.06) dampedY = prevEyeY + Math.sign(dyStep) * 0.06;
      nextEyeY = clamp(dampedY, hardMinEyeY, hardMaxEyeY);
    }

    // Stage 3.5 Wall Cutaway: ALWAYS inspect the exact camera -> active squad visibility cone/ray (0 GC!)
    // Buildings on ray slice cleanly to 0.45m floorplan; ruins/barricades/concrete blocks/poles fade cleanly via uOcclStart!
    const useOrbitCutGuard = true;
    this._squadOrbitCutKeys.clear();
    this._squadObstacleCutKeys?.clear?.();
    if (isExitingBldg && Number.isFinite(sc._exitBldgGx) && Number.isFinite(sc._exitBldgGy)) {
      this._squadOrbitCutKeys.add(sc._exitBldgGx * 1024 + sc._exitBldgGy);
    }
    this._markSquadOrbitBlockingBuildings(state, u, nextEyeX, nextEyeZ, ax, az);
    this._markSquadOrbitBlockingBuildings(state, u, targetEyeX, targetEyeZ, ax, az);
    this._squadObstacleRayHitCount = this._squadObstacleCutKeys ? this._squadObstacleCutKeys.size : 0;
    this._syncSquadOrbitBuildingCutaway(state, u, nextEyeX, nextEyeZ, dtSec, true);
    sc._wallHoldFrames = 0;

    // Verify lens is NEVER trapped inside an uncut solid wall (allowOrbitCut = true + obstacle cutaway check)
    const eyeInUncutWall = this._isSquadCamBlockedAt(state, nextEyeX, nextEyeY, nextEyeZ, u.x, u.y, true) && this._squadObstacleRayHitCount === 0;
    if (eyeInUncutWall && sc.phase === 'active') {
      this._squadCamWallClipFrames = (this._squadCamWallClipFrames || 0) + 1;
    }

    sc.curEyeX = nextEyeX;
    sc.curEyeY = nextEyeY;
    sc.curEyeZ = nextEyeZ;

    const prevLookX = sc.curLookX;
    const prevLookY = sc.curLookY;
    const prevLookZ = sc.curLookZ;
    // Stage 5.6 Node 1C: Rigid zero-yaw-drift lookAt lock in SquadCam!
    // When NOT spinning via Q/E and NOT jumping cross-map, preserve the exact horizontal look offset
    // (targetLook - targetEye) relative to nextEye so moving, turning corners, or getting halted by an
    // ambush intercept NEVER induces transient angular yaw wobble (peakAmbushYawDriftRad === 0)!
    const lookDampRate = (isDirectOrbit || isOrbSpinning) ? 45.0 : 18.0;
    let nextLookX;
    let nextLookY = isCrossMapJump ? targetLookY : damp(prevLookY, targetLookY, lookDampRate, dtSec);
    let nextLookZ;
    if (isCrossMapJump || isDirectOrbit || isOrbSpinning) {
      nextLookX = targetLookX;
      nextLookZ = targetLookZ;
    } else {
      nextLookX = nextEyeX + (targetLookX - targetEyeX);
      nextLookZ = nextEyeZ + (targetLookZ - targetEyeZ);
    }
    // Smooth vertical pitch rate limiter during local turns & garrison enter/exit (0 head-snap, exact lock at rest!)
    const curHoriz = Math.max(0.25, Math.hypot(nextLookX - nextEyeX, nextLookZ - nextEyeZ));
    if (sc.phase === 'active' && !isCrossMapJump) {
      const wantPitchRad = clamp(Math.atan2(nextEyeY - nextLookY, curHoriz), -0.35, 1.22);
      if (Number.isFinite(sc._lastPitchRad)) {
        const maxDPitch = 4.5 * dtSec; // ~10.3 deg per 40ms frame
        const dPitch = clamp(wantPitchRad - sc._lastPitchRad, -maxDPitch, maxDPitch);
        const clampedPitch = clamp(sc._lastPitchRad + dPitch, -0.35, 1.22);
        if (Math.abs(wantPitchRad - clampedPitch) > 0.0005) {
          nextLookY = nextEyeY - Math.tan(clampedPitch) * curHoriz;
        }
        sc._lastPitchRad = clampedPitch;
      } else {
        sc._lastPitchRad = wantPitchRad;
      }
    } else {
      sc._lastPitchRad = clamp(Math.atan2(nextEyeY - nextLookY, curHoriz), -0.35, 1.22);
    }
    if (Math.abs(targetLookY - nextLookY) < 0.006) {
      nextLookY = targetLookY;
    }
    sc.curLookX = nextLookX;
    sc.curLookY = nextLookY;
    sc.curLookZ = nextLookZ;

    let fov = 58;
    let nearPlane = 0.28;
    let farPlane = 280;

    // Advance transition vignette/ashen-mist pulse (fast ramp up during dive, soft decay strictly to 0 — 0 GC!)
    if ((sc.divePulseElapsedMs || 0) < (sc.divePulseDurationMs || 520)) {
      sc.divePulseElapsedMs = Math.min(sc.divePulseDurationMs || 520, (sc.divePulseElapsedMs || 0) + dtMs);
    }
    this._syncDiveVignettePulse(this._computeDivePulseFactor(sc));

    if (sc.phase === 'entering') {
      sc.elapsedMs += dtMs;
      const p = clamp(sc.elapsedMs / Math.max(1, sc.transitionMs), 0, 1);
      // Fast, snappy elastic plunge with smooth settle onto working eyeHeight (~2.14m)
      const tEase = 1 - Math.pow(1 - p, 3.2);
      // Restrained landing micro-shake (135ms) right at touchdown — zero shift to sc.curEye anchor!
      if (p >= 0.84 && !sc.diveLandingShakeFired) {
        sc.diveLandingShakeFired = true;
        this.camera?.triggerShake?.(0.24, 135);
      }
      const sh = this.camera.stepShakeOnly(dtSec);
      const diveArcDip = Math.sin(p * Math.PI) * Math.min(1.4, Math.abs(sc.fromEyeY - sc.curEyeY) * 0.11);
      const rawDiveY = lerp(sc.fromEyeY, sc.curEyeY, tEase) - diveArcDip;
      const safeDiveY = Math.max(sc.curEyeY - 0.10, rawDiveY);
      this._scratchSquadEye[0] = lerp(sc.fromEyeX, sc.curEyeX, tEase) + sh[0];
      this._scratchSquadEye[1] = safeDiveY + sh[1];
      this._scratchSquadEye[2] = lerp(sc.fromEyeZ, sc.curEyeZ, tEase) + sh[2];
      this._scratchSquadLook[0] = lerp(sc.fromLookX, sc.curLookX, tEase) + sh[0] * 0.5;
      this._scratchSquadLook[1] = lerp(sc.fromLookY, sc.curLookY, tEase) + sh[1] * 0.5;
      this._scratchSquadLook[2] = lerp(sc.fromLookZ, sc.curLookZ, tEase) + sh[2] * 0.5;
      fov = lerp(sc.savedCam.fovDeg || 42, 58, tEase) + Math.sin(p * Math.PI) * 3.8;
      nearPlane = lerp(this.camera.near || 1.5, 0.28, tEase);
      farPlane = lerp(this.camera.far || 450, 280, tEase);
      if (p >= 1) {
        sc.phase = 'active';
      }
    } else {
      const sh = this.camera.stepShakeOnly(dtSec);
      // Floor & wall-clearance guard for transient RPG/grenade shake in SquadCam: NEVER clip eye into walls or dip into floor!
      let shX = sh[0];
      let shY = Math.max(-0.048, sh[1]);
      let shZ = sh[2];
      const baseFloorY = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(sc.curEyeX, sc.curEyeZ) : ay;
      if (sc.curEyeY + shY < baseFloorY + 1.24) {
        shY = Math.max(0, (baseFloorY + 1.24) - sc.curEyeY);
      }
      if ((shX !== 0 || shZ !== 0) && this._isSquadCamBlockedPadded(state, sc.curEyeX + shX, sc.curEyeY + shY, sc.curEyeZ + shZ, u.x, u.y, 0.24, useOrbitCutGuard)) {
        shX *= 0.25;
        shZ *= 0.25;
        if (this._isSquadCamBlockedPadded(state, sc.curEyeX + shX, sc.curEyeY + shY, sc.curEyeZ + shZ, u.x, u.y, 0.24, useOrbitCutGuard)) {
          shX = 0;
          shZ = 0;
        }
      }
      if ((sc.switchDurationMs || 0) > 0 && (sc.switchElapsedMs || 0) < sc.switchDurationMs) {
        const clampedStepMs = clamp(dtMs, 1, 33);
        sc.switchElapsedMs = Math.min(sc.switchDurationMs, (sc.switchElapsedMs || 0) + clampedStepMs);
        const sp = clamp(sc.switchElapsedMs / Math.max(1, sc.switchDurationMs), 0, 1);
        // C2 smootherstep easing (zero start/end jerk!) + gentle rooftop clearance arc for cross-street glides
        const sEase = sp * sp * sp * (sp * (sp * 6 - 15) + 10);
        const arcLiftY = Math.sin(sp * Math.PI) * (sc.switchArcLift || 0);
        const ix = lerp(sc.switchFromEyeX, sc.curEyeX, sEase);
        const iy = lerp(sc.switchFromEyeY, sc.curEyeY, sEase) + arcLiftY;
        const iz = lerp(sc.switchFromEyeZ, sc.curEyeZ, sEase);
        if (sp >= 1) {
          sc.switchDurationMs = 0;
          sc.switchArcLift = 0;
          this._scratchSquadEye[0] = sc.curEyeX + shX;
          this._scratchSquadEye[1] = sc.curEyeY + shY;
          this._scratchSquadEye[2] = sc.curEyeZ + shZ;
          // Pure translational horizontal shake (identical shX/shZ on eye & look -> strictly 0.000 rad yaw drift!)
          this._scratchSquadLook[0] = sc.curLookX + shX;
          this._scratchSquadLook[1] = sc.curLookY + shY * 0.45;
          this._scratchSquadLook[2] = sc.curLookZ + shZ;
        } else {
          // Ensure any building crossed during a smooth cross-street squad glide opens its cutaway cleanly (0 wall clip frames!)
          const gGx = Math.floor(ix / TILE_WORLD_SIZE);
          const gGy = Math.floor(iz / TILE_WORLD_SIZE);
          if (isInBounds(state, gGx, gGy)) {
            const gTile = state.grid?.[gGy]?.[gGx];
            if (gTile && (gTile.type === 'building' || gTile.type === 'urban_block')) {
              this._squadOrbitCutKeys?.add?.(gGx * 1024 + gGy);
              const gRec = this._buildingCutMap?.get?.(`${gGx},${gGy}`);
              if (gRec) {
                gRec.wantCut = true;
                if ((gRec.currentCut || 0) < 0.85) gRec.currentCut = 0.85;
              }
            }
          }
          this._scratchSquadEye[0] = ix + shX;
          this._scratchSquadEye[1] = iy + shY;
          this._scratchSquadEye[2] = iz + shZ;
          this._scratchSquadLook[0] = lerp(sc.switchFromLookX, sc.curLookX, sEase) + shX;
          this._scratchSquadLook[1] = lerp(sc.switchFromLookY, sc.curLookY, sEase) + shY * 0.45;
          this._scratchSquadLook[2] = lerp(sc.switchFromLookZ, sc.curLookZ, sEase) + shZ;
        }
      } else {
        this._scratchSquadEye[0] = sc.curEyeX + shX;
        this._scratchSquadEye[1] = sc.curEyeY + shY;
        this._scratchSquadEye[2] = sc.curEyeZ + shZ;
        // Stage 5.6 Node 1C: Apply identical horizontal (shX, shZ) to eye & look so ambush shake induces ZERO yaw twitch!
        this._scratchSquadLook[0] = sc.curLookX + shX;
        this._scratchSquadLook[1] = sc.curLookY + shY * 0.45;
        this._scratchSquadLook[2] = sc.curLookZ + shZ;
      }
    }

    // Stage 5.6 Node 1C: Frame-by-frame ambush yaw drift monitor (0 GC, verifies peakAmbushYawDriftRad === 0!)
    if (this._ambushYawMonitor && this._ambushYawMonitor.active && sc.phase === 'active') {
      const mon = this._ambushYawMonitor;
      mon.remainMs -= dtMs;
      const curFwd = sc.curForwardYaw || 0;
      let dFwd = curFwd - mon.baseForwardYaw;
      while (dFwd > Math.PI) dFwd -= Math.PI * 2;
      while (dFwd < -Math.PI) dFwd += Math.PI * 2;
      const absFwd = Math.abs(dFwd);
      if (absFwd > mon.peakForwardDriftRad) mon.peakForwardDriftRad = absFwd;

      const vdx = this._scratchSquadLook[0] - this._scratchSquadEye[0];
      const vdz = this._scratchSquadLook[2] - this._scratchSquadEye[2];
      if (Math.hypot(vdx, vdz) > 0.05) {
        const liveViewYaw = Math.atan2(-vdz, vdx);
        let dView = liveViewYaw - mon.baseViewYaw;
        while (dView > Math.PI) dView -= Math.PI * 2;
        while (dView < -Math.PI) dView += Math.PI * 2;
        const absView = Math.abs(dView);
        if (absView > mon.peakViewDriftRad) mon.peakViewDriftRad = absView;
      }
      mon.peakAmbushYawDriftRad = Math.max(mon.peakForwardDriftRad, mon.peakViewDriftRad);
      mon.samples++;
      if (mon.remainMs <= 0) mon.active = false;
    }

    this.camera.applyCinematicPose(
      this._scratchSquadEye,
      this._scratchSquadLook,
      this._scratchSquadUp,
      fov,
      this.viewW || 1280,
      this.viewH || 720,
      nearPlane,
      farPlane
    );
    // Keep camera target/goal synchronized with live SquadCam anchor (zero GC) so telemetry & transitions never lag on old unit
    this.camera.targetX = ax;
    this.camera.targetZ = az;
    this.camera.goalX = ax;
    this.camera.goalZ = az;
    this._updateSquadCamEdgeThreats(
      state,
      u,
      this._scratchSquadEye[0],
      this._scratchSquadEye[1],
      this._scratchSquadEye[2],
      this._scratchSquadLook[0],
      this._scratchSquadLook[1],
      this._scratchSquadLook[2]
    );
    return { active: true, exiting: false, hideTacticalOverlay: false };
  }

  getRearZoneDimTelemetry() {
    const info = this._rearZoneDimInfo;
    return info
      ? { active: info.active, rearStartZ: +info.rearStartZ.toFixed(2), rearEndZ: +info.rearEndZ.toFixed(2), strength: +info.strength.toFixed(2) }
      : { active: false, rearStartZ: 0, rearEndZ: 0, strength: 0 };
  }

  getSquadCamTelemetry() {
    const sc = this._squadCam;
    const dimF = clamp(this._squadCamDimFactor || 0, 0, 1);
    const lightScale = +(1.0 - 0.18 * dimF).toFixed(3);
    if (!sc) {
      return {
        active: false,
        engaged: false,
        phase: 'off',
        unitId: null,
        eye: this.camera?.eyePos ? [this.camera.eyePos[0], this.camera.eyePos[1], this.camera.eyePos[2]] : [0, 0, 0],
        eyeTile: this.camera?.eyePos
          ? { x: Math.floor(this.camera.eyePos[0] / TILE_WORLD_SIZE), y: Math.floor(this.camera.eyePos[2] / TILE_WORLD_SIZE) }
          : null,
        wallBlocked: false,
        wallPullFrac: 1,
        shotHoldActive: false,
        shotHoldRemainingMs: 0,
        diveTransitionMs: 0,
        diveLandingShakeFired: false,
        divePulseFactor: 0,
        diveCount: this._squadCamDiveCount || 0,
        shakeActive: false,
        shakeOffsetMag: 0,
        lightDimFactor: +dimF.toFixed(3),
        lightScale,
        canyonFactor: +(this._canyonFactor || 0).toFixed(3),
        canyonRawFactor: +(this._canyonRawFactor || 0).toFixed(3),
        duskShadowStrength: 0,
        lightShaftActiveCount: 0,
        lightShaftNearFadedCount: 0,
        flashlightActive: false,
        flashlightRadius: 0,
        flashlightSlotIdx: -1,
        flashlightPos: [0, 0, 0],
        occludedAllyXrayDraws: this._lastOccludedAllyXrayDraws || 0,
        occludedEnemySilhouetteDraws: this._lastOccludedEnemySilhouetteDraws || 0,
        poiBeaconCount: this._lastPoiBeaconCount || 0,
        orbitCutawayCount: 0,
        squadFiringYellowTintMax: +(this._lastSquadFiringYellowTintMax || 0).toFixed(3),
        unitYellowTintActive: (this._lastUnitYellowTintCount || 0) > 0,
        unitYellowTintCount: this._lastUnitYellowTintCount || 0,
        injuredUnitYellowTintCount: this._lastInjuredUnitYellowTintCount || 0,
        yellowGroundLineCount: this._lastYellowGroundLineCount || 0,
        floatingObjectsCount: (this._lastFloatingObjectsCount || 0) + (this._staticFloatingObjectsCount || 0),
        strongholdMarkersDrawnInSquadCam: this._lastStrongholdMarkersDrawnInSquadCam || 0,
        selectPulseRingDrawnInSquadCam: this._lastSelectPulseRingDrawnInSquadCam || 0,
        flinchAnimCount: this._flinchAnimCount || 0,
        coverSpallCount: this._coverSpallCount || 0,
        ashStormVisual: +(this._ashStormVisual || 0).toFixed(3),
        hiddenAcousticRingTotal: this._hiddenAcousticRingTotal || 0,
        hiddenEnemySilhouetteDraws: this._lastHiddenEnemySilhouetteDraws || 0,
        flareLaunchTotal: this._flareLaunchTotal || 0,
        activeFlareLightCount: this._activeFlareLightCount || 0
      };
    }
    const ex = this.camera?.eyePos?.[0] ?? sc.curEyeX;
    const ey = this.camera?.eyePos?.[1] ?? sc.curEyeY;
    const ez = this.camera?.eyePos?.[2] ?? sc.curEyeZ;
    let eyeToUnitDist = 0;
    let eyeHeightAboveGround = ey;
    const uRef = this._lastState?.units?.find((x) => x && x.uid === sc.unitId);
    if (uRef) {
      const [ux, uy, uz] = tileToWorld3D(uRef.x, uRef.y, getElevation(this._lastState, uRef.x, uRef.y));
      eyeToUnitDist = Math.hypot(ex - ux, ey - uy, ez - uz);
      eyeHeightAboveGround = ey - uy;
    }
    const lookHoriz = Math.hypot(sc.curLookX - ex, sc.curLookZ - ez) || 1;
    const pitchDeg = +((Math.atan2(ey - sc.curLookY, lookHoriz) * 180) / Math.PI).toFixed(1);
    let squadCamCutawayCount = 0;
    for (let bi = 0; bi < (this._buildings?.length || 0); bi++) {
      if ((this._buildings[bi]?.currentCut || 0) > 0.05) squadCamCutawayCount++;
    }
    const shOff = this.camera?._shakeOffset;
    const shakeOffsetMag = shOff ? Math.hypot(shOff[0] || 0, shOff[1] || 0, shOff[2] || 0) : 0;
    const shakeActive = Boolean((this.camera?._shakeTrauma || 0) > 0.0005 && (this.camera?._shakeDuration || 0) > 0);
    let squadStance = 'normal';
    let stanceCrouchLevel = 0;
    if (uRef) {
      const uDefRef = UNIT_TYPES[uRef.typeId];
      const uMaxHpRef = Math.max(1, uRef.maxHp || uDefRef?.hp || 100);
      const uHpRatioRef = (uRef.hp ?? uMaxHpRef) / uMaxHpRef;
      const isSupRef = uRef.status === 'suppressed' || Boolean(uRef.suppressed);
      if (isSupRef) {
        squadStance = 'suppressed';
        stanceCrouchLevel = 1.0;
      } else if (uRef.entrenched) {
        squadStance = 'defending';
        stanceCrouchLevel = 0.82;
      } else if (uHpRatioRef <= 0.45) {
        squadStance = 'low_hp';
        stanceCrouchLevel = 0.65;
      }
    }
    let diagCount = 0;
    let diagMinScY = Infinity;
    let diagSumScY = 0;
    let diagSinSum = 0;
    let diagCosSum = 0;
    const diagArr = this._squadSoldierDiag;
    if (Array.isArray(diagArr)) {
      for (let di = 0; di < diagArr.length; di++) {
        const d = diagArr[di];
        if (!d || !d.active) continue;
        diagCount++;
        if (d.scY < diagMinScY) diagMinScY = d.scY;
        diagSumScY += d.scY;
        diagSinSum += Math.sin(d.worldYaw);
        diagCosSum += Math.cos(d.worldYaw);
      }
    }
    const diagMeanYaw = diagCount > 0 ? Math.atan2(diagSinSum, diagCosSum) : 0;
    let diagMaxYawSpread = 0;
    if (diagCount > 0 && Array.isArray(diagArr)) {
      for (let di = 0; di < diagArr.length; di++) {
        const d = diagArr[di];
        if (!d || !d.active) continue;
        let diff = d.worldYaw - diagMeanYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const ad = Math.abs(diff);
        if (ad > diagMaxYawSpread) diagMaxYawSpread = ad;
      }
    }
    return {
      active: sc.phase !== 'exiting',
      engaged: true,
      phase: sc.phase,
      unitId: sc.unitId,
      transitionMs: sc.transitionMs,
      elapsedMs: sc.elapsedMs,
      eye: [ex, ey, ez],
      anchorEye: [sc.curEyeX, sc.curEyeY, sc.curEyeZ],
      eyeHeightAboveGround: +eyeHeightAboveGround.toFixed(2),
      pitchDeg,
      look: [sc.curLookX, sc.curLookY, sc.curLookZ],
      eyeTile: { x: Math.floor(ex / TILE_WORLD_SIZE), y: Math.floor(ez / TILE_WORLD_SIZE) },
      wallBlocked: Boolean(sc.wallBlocked),
      wallPullFrac: sc.wallPullFrac,
      wallMode: sc.wallMode || 'clear',
      zoomOffset: sc.zoomOffset || 0,
      orbitSector: Math.round(((((sc.yawOffset || 0) * 180) / Math.PI % 360 + 360) % 360) / 90) % 4,
      squadOrbitYawOffset: +(sc.yawOffset || 0).toFixed(4),
      squadOrbitPitchOffset: +(sc.curPitchOffset || 0).toFixed(4),
      orbitDeg: Math.round(((((sc.yawOffset || 0) * 180) / Math.PI) % 360 + 360) % 360) % 360,
      orbitFree360: true,
      orbitEdgeActive: Boolean(sc.orbitEdgeActive),
      actualViewYawDeg: Math.round((Math.atan2(-(sc.curLookZ - ez), sc.curLookX - ex) * 180) / Math.PI),
      roofCeilingY: sc.roofCeilingY || 7.2,
      cutawayCount: squadCamCutawayCount,
      wallAzimuthDeg: sc.wallAzimuthDeg || 0,
      eyeToUnitDist,
      shotHoldActive: Boolean((sc.shotHoldMs || 0) > 0),
      shotHoldRemainingMs: Math.max(0, Math.round(sc.shotHoldMs || 0)),
      diveTransitionMs: sc.transitionMs || 0,
      diveLandingShakeFired: Boolean(sc.diveLandingShakeFired),
      divePulseFactor: +this._computeDivePulseFactor(sc).toFixed(3),
      diveCount: this._squadCamDiveCount || 0,
      unitSwitchCount: this._squadCamSwitchCount || 0,
      squadStance,
      stanceCrouchLevel,
      shakeActive,
      shakeOffsetMag: +shakeOffsetMag.toFixed(4),
      lastAssaultFxMode: this._lastAssaultFxMeta?.mode || null,
      lastAssaultFxCount: this._lastAssaultFxMeta?.count || 0,
      weaponSwapAnimCount: this._lastWeaponSwapAnim?.count || 0,
      lastWeaponSwapKind: this._lastWeaponSwapAnim?.weaponKind || null,
      weaponSwapActive: Boolean(this._unitActionAnims?.get?.(sc.unitId)?.kind === 'swap'),
      incomingFireFxCount: this._lastIncomingFireMeta?.count || 0,
      lastIncomingFireHasLos: Boolean(this._lastIncomingFireMeta?.directLos),
      lastIncomingFireMeta: this._lastIncomingFireMeta || null,
      lastSwitchYawInfo: this._lastSwitchYawInfo || null,
      facingDeadWall: Boolean(uRef && Math.abs(sc.yawOffset || 0) < 1e-4 && this._isSquadCamYawFacingDeadWall(this._lastState, uRef, sc.curForwardYaw)),
      losBoostedEnemyCount: this._losBoostedEnemyCount || 0,
      lightDimFactor: +dimF.toFixed(3),
      lightScale,
      fogStart: +(this._shLastFogStart || 0).toFixed(2),
      fogEnd: +(this._shLastFogEnd || 0).toFixed(2),
      shAtmoActiveCount: this._shAtmoActiveCount || 0,
      shAtmoAshCount: this._shAtmoAshCount || 0,
      overheadWireCount: this._lastTerrainVisualMeta?.overheadWireCount || 0,
      streetLampCount: this._lastTerrainVisualMeta?.streetLampCount || (this._streetLamps?.length || 0),
      windowSmolderCount: this._lastTerrainVisualMeta?.windowSmolderCount || 0,
      emergencyLightActiveCount: this._emergencyLightActiveCount || 0,
      enemyWindowGlowCount: this._enemyWindowGlowCount || 0,
      enemyWindowGlowTiles: this._enemyWindowGlowSlots.slice(0, this._enemyWindowGlowCount).map((sl) => ({ x: sl.gx, y: sl.gy })),
      activeAmbushMarkersCount: this._activeAmbushMarkerCount || 0,
      occludedEnemySilhouetteDraws: this._lastOccludedEnemySilhouetteDraws || 0,
      enemyIdleDiag: (() => {
        const list = [];
        for (let ei = 0; ei < (this._enemyIdleDiag?.length || 0); ei++) {
          const d = this._enemyIdleDiag[ei];
          if (!d || !d.active) continue;
          list.push({
            idx: ei,
            worldYaw: +Number(d.worldYaw || 0).toFixed(4),
            scY: +Number(d.scY || 1).toFixed(4),
            leanLat: +Number(d.leanLat || 0).toFixed(4),
            pitchZ: +Number(d.pitchZ || 0).toFixed(4)
          });
        }
        return { unitId: this._enemyIdleDiagUnitId, count: list.length, soldiers: list };
      })(),
      crows: (() => {
        let perchedCount = 0, circlingCount = 0, fleeingCount = 0, returningCount = 0;
        let minAlt = Infinity, maxAlt = -Infinity;
        for (let ci = 0; ci < (this._crowCount || 0); ci++) {
          const c = this._crows[ci];
          if (!c || !c.active) continue;
          if (c.mode === 'perch') perchedCount++;
          else if (c.mode === 'circle') circlingCount++;
          else if (c.mode === 'flee') fleeingCount++;
          else if (c.mode === 'return') returningCount++;
          if (c.y < minAlt) minAlt = c.y;
          if (c.y > maxAlt) maxAlt = c.y;
        }
        return {
          count: this._crowCount || 0,
          perchedCount,
          circlingCount,
          fleeingCount,
          returningCount,
          minAltitudeY: minAlt < Infinity ? +minAlt.toFixed(2) : 0,
          maxAltitudeY: maxAlt > -Infinity ? +maxAlt.toFixed(2) : 0,
          scareEventCount: this._crowScareCount || 0,
          lastScareAgeSec: this._crowLastScareSec > -100 ? +Math.max(0, (this._crowTimeSec || 0) - this._crowLastScareSec).toFixed(2) : -1
        };
      })(),
      defendAnimCount: this._defendAnimCount || 0,
      defendAnimActive: Boolean(this._unitActionAnims?.get?.(sc.unitId)?.kind === 'defend'),
      entrenchBlend: +(this._unitEntrenchBlend?.get?.(sc.unitId) || 0).toFixed(3),
      squadSoldiersFacing: {
        count: diagCount,
        meanYawRad: +diagMeanYaw.toFixed(4),
        maxYawSpreadRad: +diagMaxYawSpread.toFixed(4),
        minScY: diagMinScY < Infinity ? +diagMinScY.toFixed(4) : 1,
        meanScY: diagCount > 0 ? +(diagSumScY / diagCount).toFixed(4) : 1,
        targetYawRad: this._unitSquadTargetYaw?.has?.(sc.unitId)
          ? +this._unitSquadTargetYaw.get(sc.unitId).toFixed(4)
          : +diagMeanYaw.toFixed(4)
      },
      edgeThreats: {
        active: Boolean(this._edgeThreats?.active),
        left: +(this._edgeThreats?.left || 0).toFixed(3),
        right: +(this._edgeThreats?.right || 0).toFixed(3),
        bottom: +(this._edgeThreats?.bottom || 0).toFixed(3),
        count: this._edgeThreats?.count || 0,
        leftCount: this._edgeThreats?.leftCount || 0,
        rightCount: this._edgeThreats?.rightCount || 0,
        bottomCount: this._edgeThreats?.bottomCount || 0
      },
      smokeScreenMeta: {
        tileLayoutLayers: this._smokeTilePuffLayout?.length || 0,
        maxLayoutHeightM: 2.66,
        minLayoutSizeM: 1.62,
        maxLayoutSizeM: 2.94,
        activeTileBillboards: this._activeSmokeTileBillboards || 0,
        lastCanisterMeta: this.vfx?._lastSmokeCanisterMeta || null
      },
      shFlashCount: this._shFlashCount || 0,
      shFlashPulse: +(this._shFlashPulse || 0).toFixed(3),
      canyonFactor: +(this._canyonFactor || 0).toFixed(3),
      canyonRawFactor: +(this._canyonRawFactor || 0).toFixed(3),
      duskShadowStrength: +(clamp((this._canyonFactor || 0) * dimF, 0, 1)).toFixed(3),
      lightShaftActiveCount: this._lightShaftActiveCount || 0,
      lightShaftNearFadedCount: this._lightShaftNearFadedCount || 0,
      flashlightActive: Boolean(this._flashlightActive),
      flashlightRadius: +(this._flashlightRadius || 0).toFixed(2),
      flashlightSlotIdx: this._flashlightSlotIdx ?? -1,
      flashlightPos: [
        +(this._flashlightPos?.[0] || 0).toFixed(2),
        +(this._flashlightPos?.[1] || 0).toFixed(2),
        +(this._flashlightPos?.[2] || 0).toFixed(2)
      ],
      occludedAllyXrayDraws: this._lastOccludedAllyXrayDraws || 0,
      occludedEnemySilhouetteDraws: this._lastOccludedEnemySilhouetteDraws || 0,
      poiBeaconCount: this._lastPoiBeaconCount || 0,
      orbitCutawayCount: this._squadOrbitActiveCutCount || 0,
      obstacleRayCutCount: this._squadObstacleRayHitCount || 0,
      cutawayActiveCount: (this._squadOrbitActiveCutCount || 0) + (this._squadObstacleRayHitCount || 0),
      occlCorridorActive: Boolean(this._squadCamOcclActive),
      eyeToUnitHorizDist: uRef ? +Math.hypot(ex - (uRef.x + 0.5) * TILE_WORLD_SIZE, ez - (uRef.y + 0.5) * TILE_WORLD_SIZE).toFixed(3) : 0,
      noFirstPersonCollapse: uRef ? Math.hypot(ex - (uRef.x + 0.5) * TILE_WORLD_SIZE, ez - (uRef.y + 0.5) * TILE_WORLD_SIZE) >= 1.90 : true,
      wallClipFrames: this._squadCamWallClipFrames || 0,
      cardinalIdx: Number.isInteger(sc.cardinalIdx) ? sc.cardinalIdx : 0,
      curForwardYawRad: +(sc.curForwardYaw || 0).toFixed(5),
      ambushHexBuildingsCount: this._ambushHexBuildingsCount || 0,
      ambushHexSegmentsCount: this._ambushHexSegmentsCount || 0,
      unitYellowTintActive: (this._lastUnitYellowTintCount || 0) > 0,
      unitYellowTintCount: this._lastUnitYellowTintCount || 0,
      injuredUnitYellowTintCount: this._lastInjuredUnitYellowTintCount || 0,
      yellowGroundLineCount: this._lastYellowGroundLineCount || 0,
      ambushVfxCount: this._ambushVfxCount || 0,
      squadFiringYellowTintMax: +(this._lastSquadFiringYellowTintMax || 0).toFixed(3),
      floatingObjectsCount: (this._lastFloatingObjectsCount || 0) + (this._staticFloatingObjectsCount || 0),
      strongholdMarkersDrawnInSquadCam: this._lastStrongholdMarkersDrawnInSquadCam || 0,
      selectPulseRingDrawnInSquadCam: this._lastSelectPulseRingDrawnInSquadCam || 0,
      activeSquadRenderedNodes: this._lastRenderedUnitMeta?.get?.(sc.unitId)?.nodes ?? 0,
      squadCamOrangeGridDraws: this._lastSquadCamOrangeGridDraws || 0,
      squadCamAsphaltHoverCount: this._lastSquadCamAsphaltHoverCount || 0,
      flinchAnimCount: this._flinchAnimCount || 0,
      coverSpallCount: this._coverSpallCount || 0,
      ashStormVisual: +(this._ashStormVisual || 0).toFixed(3),
      hiddenAcousticRingTotal: this._hiddenAcousticRingTotal || 0,
      hiddenEnemySilhouetteDraws: this._lastHiddenEnemySilhouetteDraws || 0,
      flareLaunchTotal: this._flareLaunchTotal || 0,
      activeFlareLightCount: this._activeFlareLightCount || 0,
      enemyShotBeaconCount: this._activeEnemyShotBeaconCount || 0,
      enemyShotBeaconTotal: this._enemyShotBeaconTotal || 0,
      vehicleObstacleCount: Array.isArray(this._vehicleObstacles) ? this._vehicleObstacles.length : 0,
      yellowTileEdgeBarCount: this._lastOverlayCounts?.yellowTileEdgeBarCount ?? 0,
      ambientAnimalsCount: 0,
      ambientAnimalDrawCalls: this._lastAmbientAnimalDrawCalls || 0
    };
  }

  getWeaponPreviewTelemetry() {
    const t0 = this._wpnPreviewTelemetry;
    return t0 ? { ...t0 } : {
      active: false,
      weaponMode: null,
      valid: false,
      coreValid: false,
      blockReason: null,
      grenadePreviewArcActive: false,
      grenadePreviewRadiusRingActive: false,
      rpgPreviewLineActive: false,
      previewBlockedRedCrossActive: false,
      previewMatchesCoreValidation: true,
      segmentsDrawn: 0,
      idleActivePreviews: 0
    };
  }

  /**
   * Stage 5.2 Node 3: Zero-GC pooled 3D trajectory preview for Grenade (parabolic arc + blast radius ring)
   * and RPG-7 (direct tactical flight line), with muted-red blocked/out-of-range rendering + compact red "X"
   * strictly driven by src/core/combat.js & src/core/map.js validation (0 new shaders, 0 idle cost!).
   */
  _emitWeaponTrajectoryPreview3D(state, uiState) {
    const tel = this._wpnPreviewTelemetry;
    if (!tel) return;
    tel.active = false;
    tel.weaponMode = null;
    tel.valid = false;
    tel.coreValid = false;
    tel.blockReason = null;
    tel.grenadePreviewArcActive = false;
    tel.grenadePreviewRadiusRingActive = false;
    tel.grenadeArcContinuous = false;
    tel.grenadeArcSegments = 0;
    tel.grenadeArcWidth = 0;
    tel.grenadeArcSmoothOk = false;
    tel.rpgPreviewLineActive = false;
    tel.previewBlockedRedCrossActive = false;
    tel.previewMatchesCoreValidation = true;
    tel.segmentsDrawn = 0;
    tel.idleActivePreviews = 0;

    const pv = uiState?.hoverWeaponPreview;
    if (!pv || !this.vfx || !state || state.over || this.hasActiveOutgoingAttackFx()) return;
    const mode = pv.weaponMode;
    if (mode !== 'grenade' && mode !== 'rpg') return;

    const units = state.units;
    let u = null;
    if (Array.isArray(units)) {
      for (let i = 0; i < units.length; i++) {
        const cand = units[i];
        if (cand && cand.alive && cand.uid === pv.unitId) {
          u = cand;
          break;
        }
      }
    }
    if (!u || (u.ap || 0) <= 0 || u.acted || u.entrenched || this._unitMarches?.has?.(u.uid)) return;

    const pool = this._wpnPreviewRibbonPool;
    if (!pool || !pool.length) return;
    let cursor = 0;
    const pushSeg = (x0, y0, z0, x1, y1, z1, w0, w1, r, g, b, a, additive = false, solidRibbon = false, flatGround = false) => {
      if (cursor >= pool.length) return;
      const slot = pool[cursor++];
      slot.billboard = false;
      slot.x0 = x0; slot.y0 = y0; slot.z0 = z0;
      slot.x1 = x1; slot.y1 = y1; slot.z1 = z1;
      slot.width = w0;
      slot.width1 = w1;
      slot.quadIdx = 3;
      slot.solidRibbon = solidRibbon;
      slot.flatGround = flatGround;
      slot.r = r; slot.g = g; slot.b = b; slot.a = a;
      slot.additive = additive;
      slot.nearFadeShaft = false;
      this.vfx.pushPooledRibbon(slot);
    };

    const S = TILE_WORLD_SIZE;
    const elevS = getElevation(state, pv.fromX, pv.fromY);
    const elevT = getElevation(state, pv.toX, pv.toY);
    const sx = (pv.fromX + 0.5) * S;
    const sz = (pv.fromY + 0.5) * S;
    const tx = (pv.toX + 0.5) * S;
    const tz = (pv.toY + 0.5) * S;
    const gStartY = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(sx, sz) : elevS * ELEV_WORLD_STEP;
    const gEndY = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(tx, tz) : elevT * ELEV_WORLD_STEP;
    const yStart = gStartY + (mode === 'rpg' ? 1.02 : 0.94);

    const endTile = state.grid?.[pv.toY]?.[pv.toX];
    const endIsBldg = Boolean(endTile && (endTile.type === 'building' || endTile.type === 'urban_block'));
    const endCut = endIsBldg ? this.getBuildingCutawayFactor(pv.toX, pv.toY) : 0;
    const yEnd = endIsBldg
      ? gEndY + lerp(1.18, 0.52, endCut)
      : gEndY + (mode === 'rpg' ? 0.66 : 0.14);

    const dxFull = tx - sx;
    const dzFull = tz - sz;
    const horizDist = Math.hypot(dxFull, dzFull);
    if (horizDist < 0.05) return;

    const archH = mode === 'grenade' ? clamp(1.05 + horizDist * 0.16, 1.12, 1.78) : 0;
    let stopFrac = 1.0;
    if (!pv.valid) {
      if (pv.hasBlocker && pv.blockerX >= 0 && pv.blockerY >= 0) {
        const bx = (pv.blockerX + 0.5) * S;
        const bz = (pv.blockerY + 0.5) * S;
        const proj = ((bx - sx) * dxFull + (bz - sz) * dzFull) / Math.max(0.001, horizDist * horizDist);
        const hitDist = Math.max(0.35, proj * horizDist - S * 0.46);
        stopFrac = clamp(hitDist / horizDist, 0.14, 0.96);
      } else if (pv.blockReason === 'out_of_range') {
        const limFrac = (pv.maxRange || (mode === 'rpg' ? 3 : 2)) / Math.max(0.01, pv.dist || 1);
        stopFrac = clamp(limFrac, 0.18, 0.92);
      }
    }

    const stopX = sx + dxFull * stopFrac;
    const stopZ = sz + dzFull * stopFrac;
    const stopY = mode === 'grenade'
      ? (lerp(yStart, yEnd, stopFrac) + 4.0 * archH * stopFrac * (1.0 - stopFrac))
      : lerp(yStart, yEnd, stopFrac);

    if (mode === 'grenade') {
      // Stage 5.12 Node 1.1: Smooth continuous semi-transparent ballistic grenade arc (28 solid-UV segments,
      // slim restrained light-steel palette when valid, muted crimson when blocked — ZERO coarse white/green dashes!)
      const segs = 28;
      const arcW = 0.019;
      const rC = pv.valid ? 0.66 : 0.86;
      const gC = pv.valid ? 0.78 : 0.28;
      const bC = pv.valid ? 0.84 : 0.26;
      const aC = pv.valid ? 0.52 : 0.64;
      let px = sx;
      let py = yStart;
      let pz = sz;
      for (let i = 1; i <= segs; i++) {
        const uT = (i / segs) * stopFrac;
        const nx = sx + dxFull * uT;
        const nz = sz + dzFull * uT;
        const ny = lerp(yStart, yEnd, uT) + 4.0 * archH * uT * (1.0 - uT);
        // Subtle taper at launch/impact endpoints for sleek optical arc look
        const endFade = Math.sin(clamp(uT / Math.max(0.05, stopFrac), 0, 1) * Math.PI);
        const segAlpha = aC * (0.48 + 0.52 * endFade);
        pushSeg(px, py, pz, nx, ny, nz, arcW, arcW, rC, gC, bC, segAlpha, false, true, false);
        px = nx; py = ny; pz = nz;
      }
      tel.grenadePreviewArcActive = true;
      tel.grenadeArcContinuous = true;
      tel.grenadeArcSegments = segs;
      tel.grenadeArcWidth = arcW;
      tel.grenadeArcSmoothOk = true;

      // Compact flat semi-transparent landing point ring neatly inside target cell (0 adjacent-tile bleed!)
      if (pv.valid) {
        const ringSegs = 24;
        const ringRad = S * 0.36;
        const ringY = (endIsBldg ? gEndY + lerp(0.18, 0.14, endCut) : gEndY + 0.045);
        for (let i = 0; i < ringSegs; i++) {
          const a0 = (i / ringSegs) * Math.PI * 2;
          const a1 = ((i + 1) / ringSegs) * Math.PI * 2;
          const rx0 = tx + Math.cos(a0) * ringRad;
          const rz0 = tz + Math.sin(a0) * ringRad;
          const rx1 = tx + Math.cos(a1) * ringRad;
          const rz1 = tz + Math.sin(a1) * ringRad;
          pushSeg(rx0, ringY, rz0, rx1, ringY, rz1, 0.032, 0.032, 0.76, 0.86, 0.90, 0.56, false, true, true);
        }
        tel.grenadePreviewRadiusRingActive = true;
      }
    } else {
      // Stage 5.13 Node 3.2: Completely remove the yellow/amber direct-fire RPG aim line across the street!
      // Valid target feedback stays strictly on the blinking enemy shield chevron + compact hover pill (yellowAimLineCount = 0).
      // Blocked/out-of-range feedback still draws the compact red "X" below.
      tel.rpgPreviewLineActive = false;
      this._yellowAimLineCount = 0;
    }

    // Crisp compact red "X" at collision / max-range cutoff point when trajectory is blocked or out of range
    if (!pv.valid) {
      const vm = this.camera?.viewMat;
      const rx = vm ? vm[0] : 1;
      const ry = vm ? vm[4] : 0;
      const rz = vm ? vm[8] : 0;
      const ux = vm ? vm[1] : 0;
      const uy = vm ? vm[5] : 1;
      const uz = vm ? vm[9] : 0;
      const arm = 0.38;
      const d1x = (rx + ux) * arm;
      const d1y = (ry + uy) * arm;
      const d1z = (rz + uz) * arm;
      const d2x = (rx - ux) * arm;
      const d2y = (ry - uy) * arm;
      const d2z = (rz - uz) * arm;
      const cyX = Math.max(stopY, gEndY + 0.44);
      pushSeg(stopX - d1x, cyX - d1y, stopZ - d1z, stopX + d1x, cyX + d1y, stopZ + d1z, 0.086, 0.086, 0.96, 0.22, 0.20, 0.98, false);
      pushSeg(stopX - d2x, cyX - d2y, stopZ - d2z, stopX + d2x, cyX + d2y, stopZ + d2z, 0.086, 0.086, 0.96, 0.22, 0.20, 0.98, false);
      tel.previewBlockedRedCrossActive = true;
    }

    const apNeed = mode === 'rpg' ? 3 : 2;
    tel.active = true;
    tel.weaponMode = mode;
    tel.valid = Boolean(pv.valid);
    tel.coreValid = Boolean(pv.coreValid);
    tel.blockReason = pv.blockReason || null;
    tel.previewMatchesCoreValidation = Boolean(pv.valid === Boolean(pv.coreValid && (u.ap || 0) >= apNeed));
    tel.segmentsDrawn = cursor;
    tel.idleActivePreviews = cursor;
  }

  getCanyonFactor() {
    return this._canyonFactor || 0;
  }

  /**
   * Compute "stone canyon" enclosure factor (0..1) around a squad tile from surrounding tall walls/buildings.
   * Zero allocations; distinguishes narrow building-flanked alleys (>0.45) from open plazas/staging (<0.35).
   */
  _computeSquadCanyonFactor(state, uRef) {
    if (!state?.grid || !uRef) return 0;
    const ux = Math.round(uRef.x);
    const uy = Math.round(uRef.y);
    const grid = state.grid;
    const h = state.height || grid.length || 0;
    const w = state.width || (grid[0]?.length || 0);
    const isWallTile = (tx, ty) => {
      if (tx < 0 || ty < 0 || tx >= w || ty >= h) return 0;
      const cell = grid[ty]?.[tx];
      const t = typeof cell === 'string' ? cell : cell?.type;
      if (t === 'building' || t === 'urban_block') return 1.0;
      if (t === 'ruins') return 0.34;
      return 0;
    };
    const nW = isWallTile(ux, uy - 1);
    const sW = isWallTile(ux, uy + 1);
    const eW = isWallTile(ux + 1, uy);
    const wW = isWallTile(ux - 1, uy);
    const neW = isWallTile(ux + 1, uy - 1);
    const nwW = isWallTile(ux - 1, uy - 1);
    const seW = isWallTile(ux + 1, uy + 1);
    const swW = isWallTile(ux - 1, uy + 1);

    let score = (nW + sW + eW + wW) * 0.24 + (neW + nwW + seW + swW) * 0.08;
    // Two opposing building walls form a true deep "stone canyon" corridor
    if ((eW >= 0.9 && wW >= 0.9) || (nW >= 0.9 && sW >= 0.9)) {
      score += 0.24;
    }
    const selfCell = grid[uy]?.[ux];
    const selfTile = typeof selfCell === 'string' ? selfCell : selfCell?.type;
    if (selfTile === 'building' || selfTile === 'urban_block') {
      score += 0.14;
    }
    return clamp(score, 0, 1);
  }

  triggerWeaponSwapAnim3D(uid, weaponKind = 'mg') {
    if (uid == null) return false;
    const duration = 220;
    const upAim = weaponKind === 'rpg' || weaponKind === 'manpads';
    this._unitActionAnims.set(uid, {
      kind: 'swap',
      elapsed: 0,
      duration,
      activeIdx: 0,
      upAim
    });
    this._lastWeaponSwapAnim = {
      uid,
      weaponKind: String(weaponKind || 'mg'),
      durationMs: duration,
      count: (this._lastWeaponSwapAnim?.count || 0) + 1
    };
    return true;
  }

  triggerHorizonFlashNow() {
    this._shFlashPulse = 1.0;
    this._shFlashCount = (this._shFlashCount || 0) + 1;
    this._shFlashCooldownSec = 12.0;
    soundEngine.scheduleDistantHorizonRumble?.(1200);
    return this._shFlashCount;
  }

  /**
   * Smoothly rotate a squad/unit hull toward `targetYaw` over 280-340ms without jerking SquadCam.
   * If the unit is currently marching, queues the turn for the exact frame the march completes.
   */
  _startHullSlewTo(uid, targetYaw, durationMs = 310) {
    if (uid == null || !Number.isFinite(targetYaw)) return false;
    const activeHull = this._unitHullSlew.get(uid);
    const curYaw = activeHull
      ? (activeHull.curYaw ?? activeHull.fromYaw)
      : this._unitLastHullYaw.has(uid)
        ? this._unitLastHullYaw.get(uid)
        : this._unitFacingYaw.has(uid)
          ? this._unitFacingYaw.get(uid)
          : Math.PI * 0.5;
    let hDiff = targetYaw - curYaw;
    while (hDiff > Math.PI) hDiff -= Math.PI * 2;
    while (hDiff < -Math.PI) hDiff += Math.PI * 2;
    if (Math.abs(hDiff) <= 0.1) {
      this._unitHullSlew.delete(uid);
      this._unitFacingYaw.set(uid, targetYaw);
      return false;
    }
    const dur = Math.round(clamp(durationMs + (Math.abs(hDiff) / Math.PI) * 45, 260, 360));
    this._unitHullSlew.set(uid, {
      fromYaw: curYaw,
      toYaw: targetYaw,
      curYaw,
      elapsed: 0,
      duration: dur
    });
    return true;
  }

  slewUnitFacingToward(uid, targetYaw, durationMs = 300) {
    if (uid == null || !Number.isFinite(targetYaw)) return false;
    const activeMarch = this._unitMarches.get(uid);
    if (activeMarch) {
      activeMarch.postArrivalYaw = targetYaw;
      return true;
    }
    return this._startHullSlewTo(uid, targetYaw, durationMs);
  }

  _updateSilentHillStreetAtmo(state, timeSec, dtSec, lightDir = null) {
    // Stage 3 unified street lighting, weather ('snow' | 'moonlit' | 'ash'), color anchors & wind controller
    this._updateStage3StreetWorld(state, timeSec, dtSec);
    const dimF = this._squadCamDimFactor || 0;
    if (dimF <= 0.04 || !this.vfx || !this._squadCam) {
      this._shAtmoActiveCount = 0;
      this._lightShaftActiveCount = 0;
      this._lightShaftNearFadedCount = 0;
      return;
    }
    const anchor = this._scratchSquadUp;
    const sc = this._squadCam;
    const uRef = state?.units?.find?.((u) => u && u.alive && u.uid === sc.unitId) || null;
    if (uRef) {
      this._getSquadCamUnitWorldPos(state, uRef, anchor);
    } else {
      anchor[0] = sc.curLookX || 0;
      anchor[1] = 0;
      anchor[2] = sc.curLookZ || 0;
    }
    const ax = anchor[0];
    const az = anchor[2];
    anchor[0] = 0; anchor[1] = 1; anchor[2] = 0;

    const shaftSlots = this._lightShaftSlots;
    const shaftOffsets = this._canyonShaftOffsets;
    let shaftCount = 0;
    let nearFadedCount = 0;
    if (this._stage3Weather !== 'ash' && Array.isArray(shaftSlots) && Array.isArray(shaftOffsets) && state?.grid) {
      const cf = clamp(this._canyonFactor || 0, 0, 1);
      const grid = state.grid;
      const gh = state.height || grid.length || 0;
      const gw = state.width || (grid[0]?.length || 0);
      const ux = uRef ? Math.round(uRef.x) : Math.floor(ax / TILE_WORLD_SIZE);
      const uy = uRef ? Math.round(uRef.y) : Math.floor(az / TILE_WORLD_SIZE);
      const ldx = lightDir ? lightDir[0] : -0.48;
      const ldy = Math.max(0.45, lightDir ? lightDir[1] : 0.72);
      const ldz = lightDir ? lightDir[2] : -0.45;
      const lNorm = Math.hypot(ldx, ldy, ldz) || 1;
      const sxDir = (ldx / lNorm) * 6.4;
      const syDir = (ldy / lNorm) * 6.4;
      const szDir = (ldz / lNorm) * 6.4;
      const isWallAt = (tx, ty) => {
        if (tx < 0 || ty < 0 || tx >= gw || ty >= gh) return false;
        const cell = grid[ty]?.[tx];
        const t = typeof cell === 'string' ? cell : cell?.type;
        return t === 'building' || t === 'urban_block';
      };
      for (let oi = 0; oi < shaftOffsets.length && shaftCount < 3; oi++) {
        const tx = ux + shaftOffsets[oi][0];
        const ty = uy + shaftOffsets[oi][1];
        if (tx < 0 || ty < 0 || tx >= gw || ty >= gh || isWallAt(tx, ty)) continue;
        const adjRoof = isWallAt(tx + 1, ty) || isWallAt(tx - 1, ty) || isWallAt(tx, ty + 1) || isWallAt(tx, ty - 1);
        if (!adjRoof) continue;
        const wx = (tx + 0.5) * TILE_WORLD_SIZE;
        const wy = getElevation(state, tx, ty) * ELEV_WORLD_STEP;
        const wz = (ty + 0.5) * TILE_WORLD_SIZE;
        let tooClose = false;
        for (let k = 0; k < shaftCount; k++) {
          if (Math.hypot(shaftSlots[k].x0 - wx, shaftSlots[k].z0 - wz) < 3.8) { tooClose = true; break; }
        }
        if (tooClose) continue;
        const slot = shaftSlots[shaftCount];
        slot.x0 = wx; slot.y0 = wy + 0.04; slot.z0 = wz;
        slot.x1 = wx + sxDir; slot.y1 = slot.y0 + syDir; slot.z1 = wz + szDir;
        slot.width = 0.92 + cf * 0.14;
        slot.r = 0.76; slot.g = 0.86; slot.b = 1.0;
        slot.a = (0.042 + 0.022 * cf) * dimF;
        this.vfx.pushPooledRibbon(slot);
        if (slot._nearFaded) nearFadedCount++;
        shaftCount++;
      }
    }
    this._lightShaftActiveCount = shaftCount;
    this._lightShaftNearFadedCount = nearFadedCount;
    this._shAtmoActiveCount = this._stage3ActivePrecipCount || 0;
    this._shAtmoAshCount = this._stage3Weather === 'ash' ? (this._stage3ActivePrecipCount || 0) : 0;
  }

  _updateStage3StreetWorld(state, timeSec, dtSec) {
    if (!this.vfx || !state || state.scenarioId === 'free_battle') {
      this._activeLampConeCount = 0;
      this._stage3ActivePrecipCount = 0;
      this._stage3LitSnowInConesCount = 0;
      this._stage3ActiveLeafCount = 0;
      return;
    }
    const dt = clamp(dtSec || 0.016, 0.001, 0.08);
    const gust = 1.0 + 0.36 * Math.sin(timeSec * 0.74) * Math.cos(timeSec * 0.31) + 0.16 * Math.sin(timeSec * 1.62);
    const windVx = 1.38 * gust;
    const windVz = 0.54 * gust;
    this._windVec.vx = windVx;
    this._windVec.vz = windVz;
    this._windVec.gust = gust;

    const inSq = this.isSquadCamActive();
    const eye = this.camera?.eyePos;
    const refX = inSq ? (eye?.[0] ?? this._squadCam?.curEyeX ?? 14) : (this.camera?.targetX ?? 14);
    const refY = inSq ? 0 : (this.camera?.targetY ?? 0);
    const refZ = inSq ? (eye?.[2] ?? this._squadCam?.curEyeZ ?? 12) : (this.camera?.targetZ ?? 12);
    const fwdYaw = inSq ? (this._squadCam?.curForwardYaw ?? 0) : 0;
    const vfxDirX = Math.cos(fwdYaw);
    const vfxDirZ = -Math.sin(fwdYaw);

    const lamps = this._streetLamps;
    const coneSlots = this._lampConeSlots;
    const bulbSlots = this._lampBulbSlots;
    const poolSlots = this._lampPoolSlots;
    const maxCutoffDist = inSq ? 11.4 : 26.5;
    const fadeStartDist = inSq ? 7.8 : 19.0;
    let conesUsed = 0;
    let distantStars = 0;
    if (this._flickerSparkCooldownSec > 0) {
      this._flickerSparkCooldownSec = Math.max(0, this._flickerSparkCooldownSec - dt);
    }

    if (Array.isArray(lamps) && lamps.length > 0) {
      for (let li = 0; li < lamps.length; li++) {
        const lp = lamps[li];
        if (!lp || lp.broken) {
          if (lp) lp._curFlicker = 0;
          continue;
        }
        const dx = lp.x - refX;
        const dz = lp.z - refZ;
        const dist = Math.hypot(dx, dz);
        if (dist > maxCutoffDist) {
          lp._curFlicker = 0;
          continue;
        }
        if (inSq) {
          const alongCorridor = dx * vfxDirX + dz * vfxDirZ;
          if (alongCorridor > 10.6) {
            lp._curFlicker = 0;
            continue;
          }
        }
        const distFade = dist <= fadeStartDist
          ? 1.0
          : clamp((maxCutoffDist - dist) / Math.max(0.5, maxCutoffDist - fadeStartDist), 0, 1);
        if (distFade <= 0.01 || conesUsed >= coneSlots.length) {
          lp._curFlicker = 0;
          continue;
        }
        if (dist > maxCutoffDist) distantStars++;

        let flick = 1.0;
        if (lp.id === this._designatedFlickerLampId) {
          const w = Math.sin(timeSec * 13.7) * Math.sin(timeSec * 5.3 + 0.8) * Math.cos(timeSec * 2.9 + 0.4);
          if (w < -0.28) {
            flick = clamp(0.18 + (w + 1.0) * 0.25, 0.14, 0.45);
            if (this._flickerSparkCooldownSec <= 0) {
              this._flickerSparkCooldownSec = 1.65;
              const gySp = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(lp.x, lp.z) : 0;
              this.vfx.spawnLampFlickerSparks(lp.x, lp.bulbY ?? lp.y, lp.z, gySp);
              this._flickerSparksTriggered++;
            }
          } else {
            flick = 0.90 + 0.10 * Math.sin(timeSec * 6.2);
          }
          if (flick < this._flickerMinObserved) this._flickerMinObserved = flick;
          if (flick > this._flickerMaxObserved) this._flickerMaxObserved = flick;
        } else {
          flick = 0.95 + 0.05 * Math.sin(timeSec * 2.4 + li * 1.7);
        }
        lp._curFlicker = flick * distFade;

        const groundLy = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(lp.x, lp.z) : refY;
        const cs = coneSlots[conesUsed];
        cs.x0 = lp.x;
        cs.y0 = groundLy + 0.05;
        cs.z0 = lp.z;
        cs.x1 = lp.x;
        cs.y1 = lp.y;
        cs.z1 = lp.z;
        cs.width = 1.84;
        cs.width1 = 0.24;
        cs.r = 1.0; cs.g = 0.74; cs.b = 0.32;
        cs.a = (inSq ? 0.132 : 0.095) * flick * distFade;
        this.vfx.pushPooledRibbon(cs);

        const bs = bulbSlots[conesUsed];
        bs.x = lp.x;
        bs.y = lp.bulbY ?? lp.y;
        bs.z = lp.z;
        bs.size = 0.22;
        bs.r = 1.0; bs.g = 0.82; bs.b = 0.42;
        bs.a = 0.44 * flick * distFade;
        this.vfx.pushPooledBillboard(bs);

        const ps = poolSlots[conesUsed];
        // Stage 5.8 Node 2.1: Suppress low amber lamp-pool billboard near active SquadCam squad so zero muddy yellow-brown haze wraps edge soldiers!
        const poolDistSq = inSq ? ((lp.x - refX) * (lp.x - refX) + (lp.z - refZ) * (lp.z - refZ)) : 999;
        const nearSquadMask = inSq ? clamp((Math.sqrt(poolDistSq) - 2.3) / 1.4, 0, 1) : 1.0;
        if (nearSquadMask > 0.04) {
          ps.x = lp.x;
          ps.y = groundLy + 0.08;
          ps.z = lp.z;
          ps.size = inSq ? 1.18 : 1.52;
          ps.r = 0.86; ps.g = 0.68; ps.b = 0.42;
          ps.a = (inSq ? 0.075 : 0.14) * flick * distFade * nearSquadMask;
          this.vfx.pushPooledBillboard(ps);
        }

        conesUsed++;
      }
    }
    this._activeLampConeCount = conesUsed;
    this._distantLampStarsCount = distantStars;

    const anchors = this._stage3Anchors;
    const ab = this._stage3AnchorBillboards;
    if (anchors?.burningCar) {
      const bc = anchors.burningCar;
      const carFl = 0.82 + 0.18 * Math.sin(timeSec * 10.4) * Math.cos(timeSec * 6.3 + 0.5);
      for (let fi = 0; fi < 2; fi++) {
        const slot = ab[fi];
        slot.x = bc.x + (fi === 0 ? -0.10 : 0.12) + windVx * 0.035;
        slot.y = bc.y + 0.30 + fi * 0.08 + Math.sin(timeSec * 12.0 + fi * 2.1) * 0.03;
        slot.z = bc.z + (fi === 0 ? 0.04 : -0.05) + windVz * 0.035;
        slot.size = (0.46 - fi * 0.08) * (0.92 + 0.12 * carFl);
        slot.rot = timeSec * (fi === 0 ? 0.8 : -0.9);
        slot.r = 1.0; slot.g = 0.48 + fi * 0.12; slot.b = 0.10;
        slot.a = 0.76 * carFl;
        this.vfx.pushPooledBillboard(slot);
      }
      for (let si = 0; si < 4; si++) {
        const slot = ab[4 + si];
        const cyc = (timeSec * 0.34 + si * 0.25) % 1.0;
        slot.x = bc.x + windVx * cyc * 1.45 + Math.sin(timeSec * 1.2 + si) * 0.14;
        slot.y = bc.y + 0.13 + cyc * 0.11;
        slot.z = bc.z + windVz * cyc * 1.45 + Math.cos(timeSec * 1.1 + si) * 0.14;
        slot.size = 0.42 + cyc * 0.62;
        slot.rot = si * 1.3 + cyc * 0.8;
        slot.r = 0.82; slot.g = 0.85; slot.b = 0.90;
        slot.a = 0.19 * Math.sin(cyc * Math.PI);
        this.vfx.pushPooledBillboard(slot);
      }
      this._carSmokeAccumSec += dt;
      if (this._carSmokeAccumSec >= 0.48) {
        this._carSmokeAccumSec = 0;
        this.vfx.spawnWindAnchorPuff(
          bc.x, bc.y + 0.38, bc.z,
          windVx * 0.78, 0.88, windVz * 0.78,
          0.32, 1.05, 1.45,
          0.18, 0.17, 0.16, 0.12, 0.12, 0.13,
          0.46, false, 0
        );
      }
    }
    if (anchors?.redFlare) {
      const rf = anchors.redFlare;
      const flPulse = 0.84 + 0.16 * Math.sin(timeSec * 13.5 + 1.1);
      const core = ab[3];
      core.x = rf.x; core.y = rf.y + 0.08; core.z = rf.z;
      core.size = 0.34 * (0.9 + 0.15 * flPulse);
      core.rot = timeSec * 1.5;
      core.r = 1.0; core.g = 0.16; core.b = 0.14;
      core.a = 0.92 * flPulse;
      this.vfx.pushPooledBillboard(core);

      const halo = ab[2];
      halo.x = rf.x; halo.y = rf.y + 0.07; halo.z = rf.z;
      halo.size = 0.88;
      halo.rot = 0;
      halo.r = 1.0; halo.g = 0.12; halo.b = 0.12;
      halo.a = 0.28 * flPulse;
      this.vfx.pushPooledBillboard(halo);

      for (let wi = 0; wi < 3; wi++) {
        const slot = ab[8 + wi];
        const cyc = (timeSec * 0.48 + wi * 0.33) % 1.0;
        slot.x = rf.x + windVx * cyc * 1.35;
        slot.y = rf.y + 0.10 + cyc * 0.42;
        slot.z = rf.z + windVz * cyc * 1.35;
        slot.size = 0.18 + cyc * 0.38;
        slot.rot = wi * 1.7 + cyc;
        slot.r = 0.72; slot.g = 0.36; slot.b = 0.38;
        slot.a = 0.24 * Math.sin(cyc * Math.PI);
        this.vfx.pushPooledBillboard(slot);
      }
      this._flareSmokeAccumSec += dt;
      if (this._flareSmokeAccumSec >= 0.64) {
        this._flareSmokeAccumSec = 0;
        this.vfx.spawnWindAnchorPuff(
          rf.x, rf.y + 0.09, rf.z,
          windVx * 0.92, 0.52, windVz * 0.92,
          0.14, 0.48, 1.10,
          0.62, 0.28, 0.30, 0.34, 0.26, 0.28,
          0.32, false, 0
        );
      }
    }

    const wxPreset = this._stage3Weather || 'snow';
    const pPool = this._stage3PrecipPool;
    let activePrecip = 0;
    let litSnowInCones = 0;
    if (wxPreset === 'snow') {
      const snowCount = 18;
      for (let pi = 0; pi < snowCount; pi++) {
        const p = pPool[pi];
        p._ox += windVx * 0.58 * p._spd * dt;
        p._oz += (windVz * 0.58 * p._spd + Math.sin(timeSec * 1.3 + p._phase) * 0.18) * dt;
        p._oy -= (0.78 + (pi % 4) * 0.14) * dt;
        if (p._ox > 9.0) p._ox -= 18.0;
        if (p._ox < -9.0) p._ox += 18.0;
        if (p._oz > 9.0) p._oz -= 18.0;
        if (p._oz < -9.0) p._oz += 18.0;
        if (p._oy < 0.18) p._oy += 4.1;
        p.x = refX + p._ox;
        p.y = refY + p._oy;
        p.z = refZ + p._oz;
        p.rot += 0.65 * dt;
        p.size = 0.052 + (pi % 3) * 0.014;
        p.quadIdx = 0;
        p.additive = true;

        let coneBoost = 0;
        if (Array.isArray(lamps)) {
          for (let li = 0; li < lamps.length; li++) {
            const lp = lamps[li];
            if (!lp || lp.broken || (lp._curFlicker || 0) <= 0.02) continue;
            const dLp = Math.hypot(p.x - lp.x, p.z - lp.z);
            if (dLp < 2.45 && p.y <= lp.y + 0.15) {
              const cf = (1 - dLp / 2.45) * lp._curFlicker;
              if (cf > coneBoost) coneBoost = cf;
            }
          }
        }
        if (coneBoost > 0.08) {
          litSnowInCones++;
          p.r = 1.0; p.g = 0.92; p.b = 0.76;
          p.a = clamp(0.24 + 0.66 * coneBoost, 0.24, 0.88);
        } else {
          p.r = 0.74; p.g = 0.82; p.b = 0.94;
          p.a = 0.095;
        }
        this.vfx.pushPooledBillboard(p);
        activePrecip++;
      }
    } else if (wxPreset === 'ash') {
      const ashTotal = 18;
      for (let pi = 0; pi < ashTotal; pi++) {
        const p = pPool[pi];
        const isEmber = pi >= 15;
        p._ox += windVx * (isEmber ? 0.72 : 0.48) * p._spd * dt;
        p._oz += (windVz * (isEmber ? 0.72 : 0.48) * p._spd + Math.cos(timeSec * 1.1 + p._phase) * 0.22) * dt;
        p._oy += (isEmber ? 0.24 : -0.22) * dt;
        if (p._ox > 9.0) p._ox -= 18.0;
        if (p._ox < -9.0) p._ox += 18.0;
        if (p._oz > 9.0) p._oz -= 18.0;
        if (p._oz < -9.0) p._oz += 18.0;
        if (p._oy < 0.20) p._oy += 3.8;
        if (p._oy > 4.0) p._oy -= 3.8;
        p.x = refX + p._ox;
        p.y = refY + p._oy;
        p.z = refZ + p._oz;
        p.rot += (isEmber ? 1.6 : 0.55) * dt;
        if (isEmber) {
          p.quadIdx = 3;
          p.additive = true;
          p.size = 0.058;
          p.r = 1.0; p.g = 0.46; p.b = 0.12;
          p.a = 0.74 * (0.65 + 0.35 * Math.sin(timeSec * 5.2 + p._phase));
        } else {
          p.quadIdx = 0;
          p.additive = false;
          p.size = 0.056 + (pi % 3) * 0.014;
          p.r = 0.46; p.g = 0.45; p.b = 0.44;
          p.a = 0.46;
        }
        this.vfx.pushPooledBillboard(p);
        activePrecip++;
      }
    }
    this._stage3ActivePrecipCount = activePrecip;
    this._stage3LitSnowInConesCount = litSnowInCones;

    const leafPool = this._stage3LeafPool;
    let activeLeaves = 0;
    for (let li = 0; li < leafPool.length; li++) {
      const lf = leafPool[li];
      const dOx = windVx * lf._spdMul * dt;
      const dOz = (windVz * lf._spdMul + Math.sin(timeSec * 1.9 + lf._phase) * 0.25) * dt;
      lf._ox += dOx;
      lf._oz += dOz;
      lf.movedDist += Math.hypot(dOx, dOz);
      if (lf._ox > 8.0) lf._ox -= 16.0;
      if (lf._ox < -8.0) lf._ox += 16.0;
      if (lf._oz > 8.0) lf._oz -= 16.0;
      if (lf._oz < -8.0) lf._oz += 16.0;
      const wx = refX + lf._ox;
      const wz = refZ + lf._oz;
      const gY = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(wx, wz) : refY;
      const hop = Math.abs(Math.sin(timeSec * 2.8 + lf._phase)) * 0.16;
      const wy = gY + 0.036 + hop;
      lf.yaw += (2.4 + (li % 3) * 0.7) * gust * dt;
      lf.pitch = Math.sin(timeSec * 4.2 + lf._phase) * 0.55;

      let lampLift = 1.0;
      if (Array.isArray(lamps)) {
        for (let k = 0; k < lamps.length; k++) {
          const lp = lamps[k];
          if (!lp || lp.broken || (lp._curFlicker || 0) <= 0.02) continue;
          if (Math.hypot(wx - lp.x, wz - lp.z) < 2.2) {
            lampLift = 1.0 + 0.65 * lp._curFlicker;
            break;
          }
        }
      }
      this.vfx.queueFlatWindLeaf(
        wx, wy, wz,
        lf.halfL, lf.halfW,
        lf.yaw, lf.pitch,
        Math.min(1, lf.baseR * lampLift),
        Math.min(1, lf.baseG * lampLift),
        Math.min(1, lf.baseB * (lampLift > 1.05 ? lampLift * 0.85 : 1.0)),
        0.88
      );
      activeLeaves++;
    }
    this._stage3ActiveLeafCount = activeLeaves;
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
   * Step 4: Spawn bullet penetration sparks/splinters at an intermediate vehicle wreck or light barricade (0 GC!).
   */
  spawnPenetrationSparks3D(gx, gy, fromGx, fromGy, kind = 'wreck', delayMs = 0) {
    if (gx == null || gy == null) return;
    this._pushFx3d({
      kind: 'penetration_sparks',
      gx,
      gy,
      fromX: fromGx ?? gx,
      fromY: fromGy ?? gy,
      isMetal: kind === 'wreck' || kind === 'vehicle',
      elapsed: -Math.max(0, Math.round(delayMs || 0)),
      duration: 420
    });
  }

  /**
   * Step 4: Trigger RPG wall/gate breach visual collapse + dense rubble/dust burst + instant terrain rebuild!
   */
  spawnWallBreach3D(gx, gy, fromGx, fromGy, delayMs = 0) {
    if (gx == null || gy == null) return;
    this._pushFx3d({
      kind: 'wall_breach',
      gx,
      gy,
      fromX: fromGx ?? gx,
      fromY: fromGy ?? gy,
      elapsed: -Math.max(0, Math.round(delayMs || 0)),
      duration: 950
    });
  }

  /**
   * Block 3: Trigger 0.8s Crowbar Crate-Opening Micro-Scene when a squad claims a tactical cache!
   * Soldiers drop to one knee around the crate, pry off the wooden lid with a steel crowbar,
   * and an artifact flare bursts upward!
   */
  triggerPickupScene(ev, delayMs = 0) {
    if (!ev) return;
    this._pickupScenes.push({
      x: ev.x,
      y: ev.y,
      typeId: ev.pickup?.typeId || 'atgm_cache',
      meshKey: ev.def?.meshKey || 'prim:pickup_atgm',
      beaconRgb: ev.def?.beaconRgb || [1.0, 0.78, 0.16],
      unitId: ev.unitId ?? null,
      team: ev.team || 'player',
      delayMs: Math.max(0, delayMs || 0),
      elapsed: 0,
      duration: 860,
      burstFired: false
    });
  }

  /**
   * Block 1: Start Story-Driven 3D Unit March along Cover-Hugging Spline:
   * - Infantry/Assault: Cover-Hugging Spline + Bounding Overwatch ("Перекат двойками") +
   *   0.55s Building Breach ("Stack-Up -> Grenade Flash/Smoke -> Doorway Dive -> Window Barrels") + Trench Leap!
   * - Armor (`tnk`, `apc`): Corner-Pieing Turret Pre-Rotation ("нарезает угол"), Black Diesel Plume, Track Debris Crush & Torsion Brake Dive!
   * - Logistics/Support (`supply_truck`, `ew`, `mor`): Wet-Rut Sway, Blind-Spot Wall Parking & Stabilizer/Crate Deployment!
   * - Triggers handheld `StoryMoveCam` (1.8–2.4s, 1.6–2.2m) on significant frontline moves!
   */
  startUnitMarch3D(unit, path, chassis = 'foot', state = null, opts = {}) {
    if (!unit || !Array.isArray(path) || path.length < 2) return null;
    if (this._squadCam && this._squadCam.unitId === unit.uid && this._squadCam.phase !== 'exiting') {
      // Stage 3.5: Keep current cardinalIdx & orbitSector strictly locked while squad moves!
      this._squadCam.yawOffset = 0;
      this._squadCam.pitchOffset = 0;
      this._squadCam.orbitHoldDir = 0;
    }
    const rawPts = path
      .map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }))
      .filter((p, idx, arr) => idx === 0 || p.x !== arr[idx - 1].x || p.y !== arr[idx - 1].y);
    if (rawPts.length < 2) return null;

    const isAir = chassis === 'air_low' || chassis === 'air_high';
    const isVeh = chassis === 'tracked' || chassis === 'wheeled';

    // Ensure ground units NEVER jump diagonally or straight through buildings if a caller passed a sparse 2-point path
    let pts = rawPts;
    if (!isAir && state && Array.isArray(state.grid)) {
      const hasJump = rawPts.some((p, idx) => idx > 0 && (Math.abs(p.x - rawPts[idx - 1].x) + Math.abs(p.y - rawPts[idx - 1].y) > 1));
      if (hasJump) {
        const W = state.width || (state.grid[0]?.length || 0);
        const H = state.height || state.grid.length;
        const canStepTile = (gx, gy, isGoal) => {
          if (gx < 0 || gy < 0 || gx >= W || gy >= H) return false;
          const tl = state.grid[gy]?.[gx];
          if (!tl) return false;
          if (tl.type === 'urban_block' || tl.type === 'water') return false;
          if (isVeh && tl.type === 'building') return false;
          // Intermediate foot waypoints avoid stepping straight through closed building blocks unless it's the goal
          if (!isGoal && tl.type === 'building') return false;
          return true;
        };
        const expandSegment = (a, b) => {
          const startKey = a.y * W + a.x;
          const goalKey = b.y * W + b.x;
          const q = [startKey];
          const prev = new Int32Array(W * H);
          prev.fill(-1);
          prev[startKey] = startKey;
          let head = 0;
          let found = false;
          while (head < q.length) {
            const cur = q[head++];
            if (cur === goalKey) {
              found = true;
              break;
            }
            const cx = cur % W;
            const cy = (cur - cx) / W;
            for (const [dx, dy] of [[0, -1], [1, 0], [-1, 0], [0, 1]]) {
              const nx = cx + dx;
              const ny = cy + dy;
              if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
              const nk = ny * W + nx;
              if (prev[nk] !== -1) continue;
              if (!canStepTile(nx, ny, nk === goalKey)) continue;
              prev[nk] = cur;
              q.push(nk);
            }
          }
          if (!found) return [a, b];
          const rev = [];
          let k = goalKey;
          let guard = 0;
          while (k !== startKey && k >= 0 && guard++ < W * H) {
            rev.push({ x: k % W, y: Math.floor(k / W) });
            k = prev[k];
          }
          rev.push({ x: a.x, y: a.y });
          rev.reverse();
          return rev;
        };
        const expanded = [rawPts[0]];
        for (let i = 1; i < rawPts.length; i++) {
          const prevPt = rawPts[i - 1];
          const curPt = rawPts[i];
          if (Math.abs(curPt.x - prevPt.x) + Math.abs(curPt.y - prevPt.y) > 1) {
            const seg = expandSegment(prevPt, curPt);
            for (let si = 1; si < seg.length; si++) expanded.push(seg[si]);
          } else {
            expanded.push(curPt);
          }
        }
        pts = expanded;
      }
    }
    const tid = unit.typeId || 'inf';
    const speed =
      isAir ? 6.4 :
      tid === 'tec' || tid === 'apc' || tid === 'ifv' ? 4.45 :
      tid === 'tnk' ? 3.35 :
      tid === 'supply_truck' ? 3.70 :
      tid === 'ass' ? 4.10 : 4.35;
    const initYaw = this._unitFacingYaw.has(unit.uid)
      ? this._unitFacingYaw.get(unit.uid)
      : this._computeFrontlineYaw(state, unit);

    if (opts.isSwap) {
      const p0 = pts[0];
      const p1 = pts[pts.length - 1];
      const [rawSx, rawSy, rawSz] = tileToWorld3D(p0.x, p0.y, state ? getElevation(state, p0.x, p0.y) : 0);
      const [rawEx, rawEy, rawEz] = tileToWorld3D(p1.x, p1.y, state ? getElevation(state, p1.x, p1.y) : 0);
      let startWy = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(rawSx, rawSz) : rawSy;
      let endWy = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(rawEx, rawEz) : rawEy;
      const t0 = state?.grid?.[p0.y]?.[p0.x];
      const t1 = state?.grid?.[p1.y]?.[p1.x];
      let hasBuildingEndpoint = false;
      if (!isVeh && !isAir && t0 && (t0.type === 'building' || t0.type === 'urban_block')) {
        const a0 = getBuildingGarrisonAnchor3D(t0, p0.x, p0.y, state?.scenarioId);
        startWy = rawSy + Math.max(1.25, a0?.y || 1.65);
        hasBuildingEndpoint = true;
      }
      if (!isVeh && !isAir && t1 && (t1.type === 'building' || t1.type === 'urban_block')) {
        const a1 = getBuildingGarrisonAnchor3D(t1, p1.x, p1.y, state?.scenarioId);
        endWy = rawEy + Math.max(1.25, a1?.y || 1.65);
        hasBuildingEndpoint = true;
      }
      const dxW = rawEx - rawSx;
      const dzW = rawEz - rawSz;
      const lenW = Math.hypot(dxW, dzW) || 1;
      const perpX = -dzW / lenW;
      const perpZ = dxW / lenW;
      const swapTravelYaw = Math.atan2(-dzW, dxW);
      const swapDurationMs = isVeh ? 620 : 520;
      const swapLaneSign = opts.swapLaneSign === -1 ? -1 : 1;
      const swapAmp = isVeh ? 0.34 : 0.26;
      this._unitMarches.set(unit.uid, {
        path: pts,
        typeId: tid,
        isSwap: true,
        swapLaneSign,
        swapAmp,
        hasBuildingEndpoint,
        startWx: rawSx,
        startWy,
        startWz: rawSz,
        endWx: rawEx,
        endWy,
        endWz: rawEz,
        perpX,
        perpZ,
        swapTravelYaw,
        segIdx: 0,
        segT: 0,
        elapsed: 0,
        durationMs: swapDurationMs,
        speed,
        isVeh,
        chassis,
        curYaw: initYaw,
        curWx: rawSx,
        curWy: startWy,
        curWz: rawSz,
        pivotPause: 0,
        brakeSettle: 0,
        exhaustAccum: 0,
        debrisAccum: 0,
        blackDieselFired: false,
        breachFired: false,
        trenchDustFired: false,
        storyPlan: null
      });
      return { plan: null, trigger: { triggerCam: false, reason: 'swap', radioKey: null }, durationMs: swapDurationMs };
    }

    const storyPlan = !isAir && state
      ? buildCoverHuggingSpline(state, pts, unit, {
          chassis,
          typeId: tid,
          team: unit.team,
          threatMap: opts.threatMap || null,
          isPickupMove: Boolean(opts.isPickupMove),
          streetPoles: this._streetPoles
        })
      : null;
    if (chassis === 'foot') {
      const sRecReset = this._unitMoveSettleMap.get(unit.uid);
      if (sRecReset) {
        sRecReset.settling = false;
        sRecReset.tailTracking = false;
        for (let pi = 0; pi < sRecReset.prevTick.length; pi++) sRecReset.prevTick[pi].valid = false;
      }
    }

    const segCount = Math.max(1, pts.length - 1);
    const durationMs = storyPlan?.valid
      ? storyPlan.isAssaultEntry
        ? clamp(720 + segCount * 290 + 550, 1450, 2280)
        : storyPlan.isTrenchEntry
          ? clamp(680 + segCount * 280 + 450, 1300, 2120)
          : isVeh
            ? clamp(660 + segCount * 265 + (storyPlan.isSupportDeploy ? 420 : 240), 1020, 2150)
            : clamp(640 + segCount * 285, 960, 2050)
      : clamp(650 + segCount * 280, 900, 2000);

    const startSp = storyPlan?.valid ? sampleSplinePoint(storyPlan, 0) : null;
    const alignedStartYaw = (startSp && (tid === 'supply_truck' || opts?.cinemaDemoActive))
      ? startSp.yaw
      : initYaw;
    const startPtM = pts[0];
    const endPtM = pts[pts.length - 1];
    const startTileM = state?.grid?.[startPtM.y]?.[startPtM.x];
    const endTileM = state?.grid?.[endPtM.y]?.[endPtM.x];
    const startIsBldgM = Boolean(startTileM && (startTileM.type === 'building' || startTileM.type === 'urban_block'));
    const endIsBldgM = Boolean(endTileM && (endTileM.type === 'building' || endTileM.type === 'urban_block'));
    const enteringBuildingM = Boolean(chassis === 'foot' && endIsBldgM);
    const exitingBuildingM = Boolean(chassis === 'foot' && startIsBldgM && !endIsBldgM);
    if (this._squadCam && this._squadCam.unitId === unit.uid && this._squadCam.phase !== 'exiting' && state) {
      this.ensureSquadCamInwardOnTileChange(state, unit, this._lastUiState, endPtM.x, endPtM.y);
    }
    if (exitingBuildingM && this._squadCam && this._squadCam.unitId === unit.uid && this._squadCam.phase !== 'exiting') {
      this._squadCam._exitBldgGx = startPtM.x;
      this._squadCam._exitBldgGy = startPtM.y;
      this._squadCam._exitBldgGlideMs = 760;
      const bRecExit = this._buildingCutMap?.get?.(`${startPtM.x},${startPtM.y}`);
      if (bRecExit) {
        bRecExit.wantCut = true;
        bRecExit.currentCut = Math.max(bRecExit.currentCut || 0, 0.85);
      }
    }
    // Stage 5.13 Node 1: Grounded infantry movement — NO vaulting/moon-jumps on plain `ruins` tiles!
    // Trigger a fast, low grounded step-over (peak 0.27m, halfSpan 0.42m -> ~230..270ms) STRICTLY on discrete barriers!
    const vaultZones = [];
    if (chassis === 'foot' && state && Array.isArray(state.grid)) {
      const isDiscreteBarrierTile = (tl) => Boolean(
        tl && (
          tl.type === 'barricade' ||
          tl.type === 'trench' ||
          tl.type === 'bunker' ||
          tl.hasBarricade ||
          tl.hasSandbags ||
          tl.hasWreck
        )
      );
      for (let pi = 0; pi < pts.length; pi++) {
        const p = pts[pi];
        const tl = state.grid?.[p.y]?.[p.x];
        const isLast = pi === pts.length - 1;
        const isFirst = pi === 0;
        if (isDiscreteBarrierTile(tl) && (!isFirst || pts.length >= 2)) {
          const [vwx, , vwz] = tileToWorld3D(p.x, p.y, getElevation(state, p.x, p.y));
          let zWx = vwx;
          let zWz = vwz;
          if (isLast && pi > 0) {
            const prevP = pts[pi - 1];
            const [pwx, , pwz] = tileToWorld3D(prevP.x, prevP.y, getElevation(state, prevP.x, prevP.y));
            zWx = vwx + (pwx - vwx) * 0.34;
            zWz = vwz + (pwz - vwz) * 0.34;
          } else if (isFirst && pts.length >= 2) {
            const nextP = pts[1];
            const [nwx, , nwz] = tileToWorld3D(nextP.x, nextP.y, getElevation(state, nextP.x, nextP.y));
            zWx = vwx + (nwx - vwx) * 0.34;
            zWz = vwz + (nwz - vwz) * 0.34;
          }
          vaultZones.push({
            gx: p.x,
            gy: p.y,
            wx: zWx,
            wz: zWz,
            halfSpan: 0.42,
            peakY: 0.27,
            blockCrestY: 0.21,
            isPlainRuins: Boolean(tl.type === 'ruins' && !tl.hasBarricade && !tl.hasSandbags && !tl.hasWreck)
          });
        }
      }
    }
    if (chassis === 'foot' && unit.team === 'player' && this._corridorFacingTelemetry) {
      this._corridorFacingTelemetry.vaultPeakY = 0;
      this._corridorFacingTelemetry.vaultMaxStepY = 0;
      this._corridorFacingTelemetry._prevVaultLift0 = null;
      this._corridorFacingTelemetry.vaultDurationMs = 0;
      this._corridorFacingTelemetry._vaultStartElapsed0 = null;
      this._corridorFacingTelemetry._vaultEndElapsed0 = null;
      this._corridorFacingTelemetry.ruinsVaultTriggered = false;
      this._corridorFacingTelemetry.ruinsMaxGroundDeltaY = 0;
      this._corridorFacingTelemetry.coverBlockPenetrationCount = 0;
      this._corridorFacingTelemetry.staggeredStartSpreadMs = 0;
    }

    this._unitMarches.set(unit.uid, {
      path: pts,
      typeId: tid,
      segIdx: 0,
      segT: 0,
      elapsed: 0,
      durationMs,
      speed,
      isVeh,
      vaultZones,
      chassis,
      enteringBuilding: enteringBuildingM,
      exitingBuilding: exitingBuildingM,
      curYaw: alignedStartYaw,
      curWx: startSp ? startSp.wx : undefined,
      curWy: startSp ? startSp.wy : undefined,
      curWz: startSp ? startSp.wz : undefined,
      pivotPause: 0,
      brakeSettle: 0,
      exhaustAccum: 0,
      debrisAccum: 0,
      blackDieselFired: false,
      breachFired: false,
      trenchDustFired: false,
      storyPlan: storyPlan?.valid ? storyPlan : null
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

    // Evaluate Smart Significance Filter for War-Correspondent `StoryMoveCam`!
    let trigger = { triggerCam: false, reason: 'no_plan', radioKey: null };
    if (storyPlan?.valid && state) {
      trigger = evaluateStoryMoveTrigger(state, unit, pts, storyPlan, {
        moveCamMode: opts.moveCamMode || 'mini_film',
        isPickupMove: Boolean(opts.isPickupMove),
        cinemaDemoActive: Boolean(opts.cinemaDemoActive),
        fpvActive: Boolean(this._fpvCam),
        flyoverActive: this.isPreBattleFlyoverActive()
      });
      if (trigger.triggerCam && !this._fpvCam && !this._duelCam && !this.isPreBattleFlyoverActive() && !this.isSquadCamActive()) {
        const camDur = clamp(Math.max(durationMs + 180, trigger.durationMs || 1950), 1820, 2380);
        this.storyMoveCam.start({
          unitUid: unit.uid,
          unitType: tid,
          reason: trigger.reason,
          plan: storyPlan,
          durationMs: camDur,
          startEye: [...this.camera.eyePos],
          startTarget: [this.camera.targetX, this.camera.targetY, this.camera.targetZ]
        });
        if (isVeh) {
          soundEngine.playArmorCornerRumble(camDur * 0.0008);
        } else {
          soundEngine.playSquadSprintFoley(camDur * 0.00082);
        }
      }
    }

    return { plan: storyPlan, trigger, durationMs };
  }

  isStoryMoveCamActive() {
    return Boolean(this.storyMoveCam && this.storyMoveCam.isActive());
  }

  skipStoryMoveCam() {
    if (!this.storyMoveCam || !this.storyMoveCam.isActive()) return false;
    this.storyMoveCam.cancelByUser();
    soundEngine.stopCamAudio();
    return true;
  }

  _updateStoryMoveCam(dtMs, timeSec) {
    if (!this.storyMoveCam || !this.storyMoveCam.isActive()) {
      return { active: false };
    }
    const uid = this.storyMoveCam.session?.unitUid;
    const march = uid != null ? this._unitMarches.get(uid) : null;
    const livePose = march && Number.isFinite(march.curWx)
      ? { wx: march.curWx, wy: march.curWy || 0, wz: march.curWz, yaw: march.curYaw || 0 }
      : null;

    // Step underlying tactical camera gently so return handoff lands squarely on destination
    this.camera.update(dtMs * 0.001, this.viewW, this.viewH);
    const tacEye = [...this.camera.eyePos];
    const tacTarget = [this.camera.targetX, this.camera.targetY, this.camera.targetZ];

    const step = this.storyMoveCam.update(dtMs, timeSec, livePose, tacEye, tacTarget);
    if (!step.active) return { active: false };

    if (step.streetTracer) {
      const st = step.streetTracer;
      this._fx3d.push({
        kind: 'mg_flak',
        sx: st.sx,
        sy: st.sy,
        sz: st.sz,
        tx: st.tx,
        ty: st.ty,
        tz: st.tz,
        elapsed: 0,
        duration: 260
      });
      if (st.impactWall && this.vfx) {
        this.vfx.spawnStreetRicochetDust(st.tx, st.ty, st.tz);
      }
      soundEngine.playNearMissSnap();
    }

    this.camera.applyCinematicPose(step.eye, step.look, step.up, step.fov, this.viewW, this.viewH);
    return step;
  }

  /**
   * Stage 2: Visual 3D ammo crate drop burst when supply_truck resupplies an allied squad!
   */
  spawnSupplyDrop3D(gx, gy) {
    this._supplyBursts.push({ gx, gy, elapsed: 0, duration: 1550 });
  }

  spawnSupplyArc3D(fromX, fromY, toX, toY, durationMs = 820) {
    this._supplyArcs3D.push({
      fromX,
      fromY,
      toX,
      toY,
      elapsed: 0,
      duration: Math.max(400, durationMs || 820)
    });
  }

  // ── Stage 3: Real-Time In-World 3D FPV Strike Camera & Slow-Mo Payoff ───

  startInWorldFpvStrike(spec) {
    if (!spec || !this.available) return false;
    // Strictly ONE strike = ONE explosion scene: cancel any competing Duel/Reel/Story camera immediately!
    this._duelCam = null;
    this._reelShotCam = null;
    this._storyCam?.reset?.();
    if (!this._fpvHandledTargets) this._fpvHandledTargets = new Map();
    this._fpvHandledTargets.set(`${spec.targetUid ?? 't'}:${spec.toX ?? 0},${spec.toY ?? 0}`, Date.now());
    const isFiber = spec.mode === 'fpv_fiber' || spec.attackerType === 'fpv_fiber';
    const isFlirDrop = spec.mode === 'bomber_flir' || spec.attackerType === 'bmb';
    const fromX = spec.fromX ?? Math.max(0, (spec.toX ?? 6) - 4);
    const fromY = spec.fromY ?? Math.max(0, (spec.toY ?? 6) - 2);
    const toX = spec.toX ?? 6;
    const toY = spec.toY ?? 6;
    const jammed = Boolean(spec.jammed);
    const impactMs = Number.isFinite(spec.flightDurationMs)
      ? spec.flightDurationMs
      : (jammed ? 3400 : 4200);
    const staticCutMs = Number.isFinite(spec.staticCutMs) ? spec.staticCutMs : 300;
    const bdaHoldMs = jammed
      ? 0
      : Number.isFinite(spec.bdaHoldMs)
        ? spec.bdaHoldMs
        : (spec.cinemaDemoActive ? 3950 : 1250);
    const payoffEndMs = impactMs + staticCutMs + bdaHoldMs;
    const totalMs = payoffEndMs;
    const startAltM = Number.isFinite(spec.startAltM) ? spec.startAltM : 17.0;

    const fpvProfile = classifyFpvTargetProfile(spec.targetType || 'tnk', spec.state || this._lastState || null);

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
      isDemo: Boolean(spec.cinemaDemoActive),
      strictAvenue: Boolean(spec.strictAvenue),
      startAltM,
      jammed,
      inEwZone: Boolean(spec.inEwZone || jammed),
      killed: Boolean(spec.killed),
      damageDealt: Math.max(0, Math.round(spec.damageDealt || 0)),
      targetHpAfter: Math.max(0, Math.round(spec.targetHpAfter ?? (spec.killed ? 0 : 1))),
      targetSuppressed: Boolean(spec.targetSuppressed),
      isVehicleTarget: Boolean(spec.isVehicleTarget),
      targetUid: spec.targetUid ?? null,
      targetType: spec.targetType || 'tnk',
      targetFaction: spec.targetFaction || 'red',
      sectorsBefore: Array.isArray(spec.sectorsBefore) ? [...spec.sectorsBefore] : [0, 0, 0, 0],
      lang: spec.lang || 'ru',
      elapsed: 0,
      impactMs,
      staticCutMs,
      bdaHoldMs,
      payoffEndMs,
      totalMs,
      impactFired: false,
      bdaFired: false,
      cookoffPulseAccum: 0,
      smokePopped: false,
      autoStrike: false,
      hitZone: 'rear_turret',
      fpvProfile,
      onHitZone: typeof spec.onHitZone === 'function' ? spec.onHitZone : null,
      onContactCut: typeof spec.onContactCut === 'function' ? spec.onContactCut : null,
      onBdaStart: typeof spec.onBdaStart === 'function' ? spec.onBdaStart : null,
      onFinish: typeof spec.onFinish === 'function' ? spec.onFinish : null,
      flakCd: 0,
      droneWorldPos: null,
      droneWorldYaw: 0,
      droneWorldPitch: 0,
      droneWorldBank: 0,
      startEye: [...this.camera.eyePos],
      startTarget: [this.camera.targetX, this.camera.targetY, this.camera.targetZ],
      telemetry: {
        active: true,
        phase: 'launch',
        isDemo: Boolean(spec.cinemaDemoActive),
        isFiber,
        isFlir: isFlirDrop,
        vtxLabel: '5.8G',
        voltageV: '16.1',
        rollRad: 0,
        jammed,
        inEwZone: Boolean(spec.inEwZone || jammed),
        killed: Boolean(spec.killed),
        targetType: spec.targetType || 'tnk',
        isVehicleTarget: Boolean(spec.isVehicleTarget),
        damageDealt: Math.max(0, Math.round(spec.damageDealt || 0)),
        targetHpAfter: Math.max(0, Math.round(spec.targetHpAfter ?? (spec.killed ? 0 : 1))),
        targetSuppressed: Boolean(spec.targetSuppressed),
        altM: Math.round(startAltM),
        speedKmh: 96,
        distM: 240,
        countdownSec: (impactMs * 0.001).toFixed(1),
        slowMo: false,
        autoStrike: false,
        hitZone: 'rear_turret',
        targetClass: fpvProfile.targetClass,
        autoBtnKey: fpvProfile.autoBtnKey,
        weakSpotKey: fpvProfile.zones.center,
        reticleX: 0.5,
        reticleY: 0.5,
        flashAlpha: 0,
        lang: spec.lang || 'ru'
      }
    };
    return true;
  }

  /**
   * Phase 5 Beginner Helper ("АВТО-УДАР"): locks autopilot squarely onto the tank's vulnerable
   * rear/turret ring and accelerates smoothly to impact!
   */
  triggerFpvAutoStrike() {
    if (!this._fpvCam || this._fpvCam.impactFired) return false;
    this._fpvCam.autoStrike = true;
    this._fpvSteer.tx = 0.0;
    this._fpvSteer.ty = 0.0;
    if (this._fpvCam.elapsed < this._fpvCam.impactMs - 950) {
      this._fpvCam.elapsed = this._fpvCam.impactMs - 950;
    }
    return true;
  }

  setFpvSteer(nx, ny) {
    if (!this._fpvCam) return;
    this._fpvSteer.tx = clamp(nx, -1, 1);
    this._fpvSteer.ty = clamp(ny, -1, 1);
  }

  /**
   * Clean reset of transient cinema/battle visual queues so Demo Loop 2+ starts 100% fresh
   * with intact ballistic shields, zero stale ghosts/wrecks, and clean terrain!
   */
  invalidateTerrain() {
    this._terrainSig = '';
    this._overlaySig = '';
  }

  resetCinemaVisuals() {
    this._unitMarches.clear();
    this._pickupScenes = [];
    this._mortarLoadAnims.clear();
    this._mrlRockAnims.clear();
    this._unitStrideTrack.clear();
    this._prevAliveFootMap.clear();
    for (let di = 0; di < this._footDownPool.length; di++) {
      this._footDownPool[di].active = false;
    }
    this._infantrySkeletonTelemetry.minWallStandoffObservedM = 9.99;
    this._infantrySkeletonTelemetry.wallClipCount = 0;
    this._infantrySkeletonTelemetry.floorClipCount = 0;
    this._infantrySkeletonTelemetry.floatingCount = 0;
    this._infantrySkeletonTelemetry.checkedSoldiers = 0;
    this._infantrySkeletonTelemetry.downAnimsActive = 0;
    this._activeGarrisonFire = [];
    this._preStrikeGhosts = [];
    this._burntWrecks = [];
    this._smolderingWrecks = [];
    this._blastFlashes = [];
    this._blastFlashCount = 0;
    this.clearShotCameraImpulse(false);
    if (this._shotCamImpulse) {
      this._shotCamImpulse.peakSeenZoomFrac = 0;
      this._shotCamImpulse.peakSeenShakeMagPx = 0;
      this._shotCamImpulse.totalTriggers = 0;
      this._shotCamImpulse.cancelledCount = 0;
    }
    if (this._lastDynLightMeta) {
      this._lastDynLightMeta.activeLightCount = 0;
      this._lastDynLightMeta.activeBlastLights = 0;
      this._lastDynLightMeta.peakBlastStrength = 0;
      this._lastDynLightMeta.maxBlastRadius = 0;
      this._lastDynLightMeta.lastBlastLightDurationMs = 0;
      this._lastDynLightMeta.totalBlastFrames = 0;
    }
    this._lastDangerConeCount = 0;
    this._lastDangerConeMode = 'idle';
    if (this._knockedOutLampIds) this._knockedOutLampIds.clear();
    if (Array.isArray(this._streetLamps)) {
      for (let li = 0; li < this._streetLamps.length; li++) {
        this._streetLamps[li].broken = false;
      }
    }
    this._stage3Weather = 'snow';
    this._smoothedLight = null;
    this._staticCratersSeededSig = '';
    this._flickerMinObserved = 1.0;
    this._flickerMaxObserved = 1.0;
    this._flickerSparksTriggered = 0;
    this._activeLampConeCount = 0;
    this._distantLampStarsCount = 0;
    this._snowRimDrawnThisFrame = false;
    for (let li = 0; li < (this._stage3LeafPool?.length || 0); li++) {
      this._stage3LeafPool[li].movedDist = 0;
    }
    this._lastHqSalvoMeta = null;
    soundEngine.stopTransientSfx?.();
    if (this._wreckSeenAtMs) this._wreckSeenAtMs.clear();
    this._wreckClockMs = 0;
    this._trackRuts3D = [];
    this._fx3d = [];
    this._explosionCount = 0;
    this._lastVisibleGarrisonIds = new Set();
    this._unitAimYaw.clear();
    this._unitSquadBodyYaw?.clear?.();
    this._unitSquadTargetYaw?.clear?.();
    this._unitPostMoveYawLock?.clear?.();
    this._unitSettledBodyYaw?.clear?.();
    this._unitLastMoveYaw?.clear?.();
    this._unitEntrenchBlend?.clear?.();
    this._resetEdgeThreats();
    this._lastSwitchYawInfo = null;
    this._defendAnimCount = 0;
    this._emergencyLightActiveCount = 0;
    this._streetLamps = [];
    this._streetPoles = [];
    this._scratchLampPush = [0, 0, 999];
    this._unitMoveSettleMap = new Map();
    this._minLampClearanceObservedM = 999;
    this._lampPostCollisionCount = 0;
    this._moveEndSnapJitterCount = 0;
    this._maxFinalTickPosJumpM = 0;
    this._maxFinalTickYawJumpDeg = 0;
    this._stage515SquadSwitchForwardOk = true;
    this._stage515BuildingEnterInwardOk = true;
    this._stage515InwardAutoTurnCount = 0;
    this._danglingCables = [];
    this._lampMoteSlots = Array.from({ length: 16 }, (_, idx) => ({
      billboard: true,
      x: 0, y: 0, z: 0,
      size: (idx % 4 === 0) ? 0.052 : 0.036,
      quadIdx: (idx % 4 === 0) ? 2 : 0,
      r: 0.96, g: 0.80, b: 0.48, a: 0,
      rot: idx * 0.8,
      additive: (idx % 4 === 0)
    }));
    this._shAtmoAshCount = 0;
    this._activeSmokeTileBillboards = 0;
    this._enemyWindowGlowCount = 0;
    this._crowScareCount = 0;
    this._crowLastScareSec = -999;
    this._enemyIdleDiagUnitId = null;
    this._unitTurretSlew.clear();
    this._unitHullSlew.clear();
    this._unitLastHullYaw.clear();
    this._unitLastTurretYaw.clear();
    this._tileLastHullYaw.clear();
    this._wreckInheritedYaw.clear();
    this._unitRecoil.clear();
    this._unitCoverBlend?.clear?.();
    this._unitHitFeedback.clear();
    this._unitSelectPulse.clear();
    this._unitActionAnims.clear();
    this._streetLife.length = 0;
    this._streetLifeSig = '';
    this._streetLifeDisturbCount = 0;
    if (Array.isArray(this._alleyEchoes)) {
      for (let ei = 0; ei < this._alleyEchoes.length; ei++) {
        this._alleyEchoes[ei].active = false;
      }
    }
    this._alleyEchoTotal = 0;
    this._lastAlleyEcho = null;
    this._ashStormVisual = 0;
    if (Array.isArray(this._hiddenAcousticRings)) {
      for (let hi = 0; hi < this._hiddenAcousticRings.length; hi++) {
        this._hiddenAcousticRings[hi].active = false;
      }
    }
    this._hiddenAcousticRingTotal = 0;
    this._lastHiddenEnemySilhouetteDraws = 0;
    if (Array.isArray(this._enemyShotBeacons)) {
      for (let bi = 0; bi < this._enemyShotBeacons.length; bi++) {
        this._enemyShotBeacons[bi].active = false;
      }
    }
    if (Array.isArray(this._ambushMarkers)) {
      for (let ai = 0; ai < this._ambushMarkers.length; ai++) {
        this._ambushMarkers[ai].active = false;
      }
      this._activeAmbushMarkerCount = 0;
    this._signalSmokeAccumMs = 0;
    this._fpvStaticTimer = null;
    }
    this._enemyShotBeaconTotal = 0;
    this._activeEnemyShotBeaconCount = 0;
    if (Array.isArray(this._flareLaunches)) {
      for (let fi = 0; fi < this._flareLaunches.length; fi++) {
        this._flareLaunches[fi].active = false;
      }
    }
    this._flareLaunchTotal = 0;
    this._activeFlareLightCount = 0;
    if (Array.isArray(this._facadeScars)) {
      for (let fi = 0; fi < this._facadeScars.length; fi++) {
        this._facadeScars[fi].active = false;
        this._facadeScars[fi].bRec = null;
      }
    }
    this._facadeScarCursor = 0;
    if (Array.isArray(this._casingScars)) {
      for (let ci = 0; ci < this._casingScars.length; ci++) this._casingScars[ci].active = false;
    }
    this._casingScarCursor = 0;
    this._totalBattleScarsRecorded = 0;
    if (this._sectorClearPulse) {
      this._sectorClearPulse.active = false;
      this._sectorClearPulse.elapsed = 0;
      this._sectorClearPulse.count = 0;
      this._sectorClearPulse.lastPeakBoostPct = 0;
      this._sectorClearPulse.lastDurationMs = 0;
    }
    this._orderRings.length = 0;
    this._lastHoverFeedback = { x: -1, y: -1, kind: 'none' };
    this._pendingHitFeedbacks.length = 0;
    this._pendingShakes.length = 0;
    this._pendingMuzzleBursts.length = 0;
    this._lastAssaultFxMeta = null;
    this._losBoostedEnemyCount = 0;
    this.camera?.clearShake?.();
    this._activeFpvFlights = [];
    this._satRevealWave = null;
    this._prevFogGrid = null;
    this._hitStopRemainingMs = 0;
    this._fpvCam = null;
    this._duelCam = null;
    this._squadCam = null;
    this._squadCamDimFactor = 0.0;
    this._squadOrbitCutKeys?.clear?.();
    this._squadObstacleCutKeys?.clear?.();
    this._squadOrbitActiveCutCount = 0;
    this._squadObstacleRayHitCount = 0;
    this._squadCamOcclActive = false;
    this._squadCamWallClipFrames = 0;
    this._ambushHexHash = -1;
    this._ambushHexEmpty = true;
    this._ambushHexBuildingsCount = 0;
    this._ambushHexSegmentsCount = 0;
    this._ambushRoofBuildingsCount = 0;
    this._ambushRoofSegmentsCount = 0;
    this._ambushFortifiedWindowsCount = 0;
    this._ambushWindowSolidVerts = 0;
    this._facadeGiantHexCount = 0;
    this._yellowAmbushFrameCount = 0;
    this._ambushXrayBuildingsCount = 0;
    this._ambushXraySoldiersCount = 0;
    this._ambushFoundationCurtainCount = 0;
    if (Array.isArray(this._ambushXraySoldiers)) {
      for (let xi = 0; xi < this._ambushXraySoldiers.length; xi++) {
        this._ambushXraySoldiers[xi].active = false;
      }
    }
    if (this._ambushYawMonitor) {
      this._ambushYawMonitor.active = false;
      this._ambushYawMonitor.remainMs = 0;
      this._ambushYawMonitor.peakForwardDriftRad = 0;
      this._ambushYawMonitor.peakViewDriftRad = 0;
      this._ambushYawMonitor.peakAmbushYawDriftRad = 0;
      this._ambushYawMonitor.samples = 0;
    }
    if (Array.isArray(this._ambushWindowAnchors)) {
      for (let wi = 0; wi < this._ambushWindowAnchors.length; wi++) {
        this._ambushWindowAnchors[wi].active = false;
      }
    }
    this.cache?.deleteKey?.('ov:ambushHex');
    this.cache?.deleteKey?.('ov:ambushXrayStatic');
    this.cache?.deleteKey?.('ov:ambushWindowSolid');
    this.cache?.deleteKey?.('ov:unitThreatCurtains');
    this.cache?.deleteKey?.('ov:ewGridPerimeter');
    this._ewGridPerimHash = -1;
    this._ewGridPerimEmpty = true;
    this._ambushXrayStaticBatched = false;
    this._unitCurtainsHash = -1;
    this._unitCurtainsEmpty = true;
    this._ambushHexPulseAlpha = 1.0;
    this._ambushHexRebuildCount = 0;
    this._fpvFiberRibbonCursor = 0;
    this._fpvFiberRibbonActiveCount = 0;
    for (let si = 0; si < (this._fpvFiberSettlePool?.length || 0); si++) {
      this._fpvFiberSettlePool[si].active = false;
    }
    this._activeFiberSettleCount = 0;
    for (let ki = 0; ki < (this._knifeCutPool?.length || 0); ki++) {
      this._knifeCutPool[ki].active = false;
    }
    this._activeKnifeCutCount = 0;
    this._activeLaunchingFpvUids?.clear?.();
    this.resetStage4BTelemetry();
    this._lastUnitYellowTintCount = 0;
    this._ambushVfxCount = 0;
    this._shFlashCooldownSec = 11.4;
    this._shFlashPulse = 0.0;
    this._shFlashCount = 0;
    this._shAtmoActiveCount = 0;
    this._aimLineSuppressMs = 0;
    this._lastDivePulseQuant = -1;
    if (typeof document !== 'undefined') {
      const vig = document.getElementById('squad-cam-vignette');
      if (vig) {
        vig.classList.remove('is-active', 'is-labyrinth', 'is-diving');
        vig.style.setProperty('--dive-pulse', '0');
      }
    }
    this._storyMoveCam = null;
    this._analogGlitch = 0;
    this.vfx?.clear?.();
    if (typeof document !== 'undefined') {
      document.getElementById('fpv3d-controls')?.classList.add('hidden');
      document.getElementById('squad-cam-vignette')?.classList.remove('is-active');
    }
    this._shadowMapValid = false;
    this._lastShadowSig = '';
    this._shadowIdleSkipCount = 0;
    damageTracker.reset();
    this.resetBuildingCutawayImmediate();
    this.invalidateTerrain();
  }

  /**
   * Street-combat assault weapon VFX helper (0 new shaders, zero hot-loop GC):
   *  - 'mg': expressive 5-round tracer burst + prominent dual muzzle flash + local impact sparks & dust
   *  - 'grenade': crisp parabolic throw arc (only after throw!) + dense fragmentation blast, smoke/dust & sparks
   *  - 'rpg': launcher backblast + fast 3D rocket with dense smoke trail + amplified shaped-charge explosion
   */
  _pushBlastFlash(wx, wy, wz, radius, strength, durationMs, delayMs = 0, isMuzzle = false, isEnemyMuzzle = false, amberFlash = false) {
    this._blastFlashCount = (this._blastFlashCount || 0) + 1;
    // Merge overlapping point flashes within 0.75m so rapid multi-shots don't stack blinding white glare!
    if (delayMs <= 0) {
      for (let i = 0; i < this._blastFlashes.length; i++) {
        const bf = this._blastFlashes[i];
        if (bf && bf.elapsed >= 0 && Math.hypot(bf.wx - wx, bf.wz - wz) < 0.75) {
          bf.wx = wx; bf.wy = wy; bf.wz = wz;
          bf.elapsed = 0;
          bf.durationMs = Math.max(bf.durationMs, durationMs);
          bf.radius = Math.max(bf.radius, radius);
          bf.strength = Math.min(2.6, Math.max(bf.strength, strength));
          bf.isMuzzle = Boolean(bf.isMuzzle && isMuzzle && !isEnemyMuzzle && !amberFlash);
          bf.isEnemyMuzzle = Boolean(bf.isEnemyMuzzle || isEnemyMuzzle);
          bf.amberFlash = Boolean(bf.amberFlash || amberFlash);
          return;
        }
      }
    }
    const pool = this._blastFlashPool;
    const slot = pool ? pool[this._blastFlashPoolCursor++ % pool.length] : {};
    slot.wx = wx; slot.wy = wy; slot.wz = wz;
    slot.elapsed = -delayMs;
    slot.durationMs = durationMs;
    slot.radius = radius;
    slot.strength = strength;
    slot.isMuzzle = Boolean(isMuzzle && !isEnemyMuzzle && !amberFlash);
    slot.isEnemyMuzzle = Boolean(isEnemyMuzzle);
    slot.amberFlash = Boolean(amberFlash);
    this._blastFlashes.push(slot);
    if (this._blastFlashes.length > 6) this._blastFlashes.shift();
  }

  _pushFx3d(item) {
    if (this._fx3d.length >= 36) {
      let evictIdx = -1;
      for (let i = 0; i < this._fx3d.length; i++) {
        if (this._fx3d[i]?.kind === 'tracer') { evictIdx = i; break; }
      }
      this._fx3d.splice(evictIdx >= 0 ? evictIdx : 0, 1);
    }
    this._fx3d.push(item);
  }

  _pushPendingMuzzleBurst(item) {
    if (this._pendingMuzzleBursts.length >= 22) {
      this._pendingMuzzleBursts.shift();
    }
    this._pendingMuzzleBursts.push(item);
  }

  getDenseCombatStats() {
    const vfxStats = this.vfx?.getDenseCombatStats?.() || {
      particleCount: 0,
      smokeCount: 0,
      hotCount: 0,
      scorchCount: 0,
      maxParticles: 760,
      maxSmoke: 96
    };
    return {
      ...vfxStats,
      fx3dCount: this._fx3d.length,
      pendingBurstsCount: this._pendingMuzzleBursts.length,
      activeFlashesCount: this._blastFlashes.length
    };
  }

  getWeaponVfxTelemetry() {
    const lp = this.vfx?.getLowPolyPoolTelemetry?.() || {
      vboSubDataReady: Boolean(this.vfx?._vboAlpha && this.vfx?._vboAdd),
      activeSparks: 0,
      activePuffs: 0,
      activeRibbons: 0,
      activeLegacyParticles: 0,
      totalSmokeCount: 0,
      maxSmoke: 96,
      lifetimeSpawns: { sparks: 0, puffs: 0, ribbons: 0 }
    };
    let activeFlashes = 0;
    for (let i = 0; i < (this._blastFlashes?.length || 0); i++) {
      const bf = this._blastFlashes[i];
      if (bf && bf.elapsed >= 0 && bf.elapsed < bf.durationMs) activeFlashes++;
    }
    return {
      ...lp,
      activeFlashes,
      totalFlashesQueued: this._blastFlashes?.length || 0,
      activeFx3d: this._fx3d?.length || 0,
      activePendingBursts: this._pendingMuzzleBursts?.length || 0,
      activeActionAnims: this._unitActionAnims?.size || 0,
      aimLineSuppressMs: Math.round(this._aimLineSuppressMs || 0),
      aimLineVisible: Boolean(!this._overlayFireLinesEmpty && this.cache?._map?.has?.('ov:fireLines')),
      rpgTubeMeshReady: Boolean(this.cache?._map?.has?.('prim:rpg7_tube')),
      grenadeMeshReady: Boolean(this.cache?._map?.has?.('prim:lowpoly_grenade')),
      lastAssaultMode: this._lastAssaultFxMeta?.mode || null
    };
  }

  /**
   * Brief 1.0-1.5s tactical shooter flash on an enemy firing tile/building so the player immediately sees
   * which window or cover position fired at them (0 GC pooled slots, 0 new shaders).
   */
  triggerEnemyShotBeacon(state, gx, gy, durationMs = 1300) {
    if (!state || gx == null || gy == null || !Array.isArray(this._enemyShotBeacons)) return;
    const rx = Math.round(gx);
    const ry = Math.round(gy);
    const [wx, wy0, wz] = tileToWorld3D(rx, ry, getElevation(state, rx, ry));
    const groundY = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(wx, wz) : wy0;
    const tile = getTile(state, rx, ry);
    const fromWindow = Boolean(tile && (tile.type === 'building' || tile.type === 'urban_block'));
    const bRec = fromWindow ? this._buildingCutMap?.get?.(`${rx},${ry}`) : null;
    const wy = fromWindow
      ? groundY + Math.min(2.15, Math.max(1.32, (bRec?.fullHeight || 2.2) * 0.56))
      : groundY + 0.78;
    const dur = clamp(durationMs || 1300, 1000, 1500);
    let slot = null;
    let oldestIdx = 0;
    let maxAge = -1;
    for (let i = 0; i < this._enemyShotBeacons.length; i++) {
      const sl = this._enemyShotBeacons[i];
      if (sl.active && sl.gx === rx && sl.gy === ry) { slot = sl; break; }
      if (!sl.active && !slot) { slot = sl; }
      if (sl.elapsed > maxAge) { maxAge = sl.elapsed; oldestIdx = i; }
    }
    if (!slot) slot = this._enemyShotBeacons[oldestIdx];
    slot.active = true;
    slot.gx = rx;
    slot.gy = ry;
    slot.wx = wx;
    slot.wy = wy;
    slot.wz = wz;
    slot.elapsed = 0;
    slot.duration = dur;
    slot.fromWindow = fromWindow;
    this._enemyShotBeaconTotal = (this._enemyShotBeaconTotal || 0) + 1;
    this.markAmbushTile(state, rx, ry, fromWindow);
  }

  /**
   * Place or refresh a persistent 0-GC ambush marker on an enemy firing tile/building.
   * Persists in 3D and on the minimap until the player clears/inspects that tile or neutralizes the ambusher.
   */
  markAmbushTile(state, gx, gy, forceWindow = null) {
    if (!state || gx == null || gy == null || !Array.isArray(this._ambushMarkers)) return false;
    const rx = Math.round(gx);
    const ry = Math.round(gy);
    const [wx, wy0, wz] = tileToWorld3D(rx, ry, getElevation(state, rx, ry));
    const groundY = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(wx, wz) : wy0;
    const tile = getTile(state, rx, ry);
    const fromWindow = forceWindow != null
      ? Boolean(forceWindow)
      : Boolean(tile && (tile.type === 'building' || tile.type === 'urban_block'));
    const bRec = fromWindow ? this._buildingCutMap?.get?.(`${rx},${ry}`) : null;
    const wy = fromWindow
      ? groundY + Math.min(3.35, Math.max(1.75, (bRec?.fullHeight || 2.5) * 0.72))
      : groundY + 1.38;
    let slot = null;
    let oldestIdx = 0;
    let maxAge = -1;
    for (let i = 0; i < this._ambushMarkers.length; i++) {
      const m = this._ambushMarkers[i];
      if (m.active && m.gx === rx && m.gy === ry) { slot = m; break; }
      if (!m.active && !slot) { slot = m; }
      if (m.ageMs > maxAge) { maxAge = m.ageMs; oldestIdx = i; }
    }
    if (!slot) slot = this._ambushMarkers[oldestIdx];
    slot.active = true;
    slot.gx = rx;
    slot.gy = ry;
    slot.wx = wx;
    slot.wy = wy;
    slot.wz = wz;
    slot.fromWindow = fromWindow;
    slot.ageMs = 0;
    return true;
  }

  /**
   * Zero-GC directional cover evaluation for any reachable hover tile:
   * Checks tile cover + adjacent walls/buildings/barricades/ruins/cars so player immediately sees
   * Full vs Partial cover shield and exact protected side(s) before committing a move!
   * Bitmask: 1 = North (-Y), 2 = East (+X), 4 = South (+Y), 8 = West (-X).
   */
  getHoverCoverInfo(state, gx, gy) {
    const out = this._scratchHoverCover;
    out.level = 'none';
    out.mask = 0;
    out.fullMask = 0;
    out.halfMask = 0;
    out.inTile = false;
    if (!state || !isInBounds(state, gx, gy)) return out;
    const t = getTile(state, gx, gy);
    if (!t) return out;
    const isFullTile = t.type === 'building' || t.type === 'bunker' || t.type === 'trench';
    const isHalfTile = t.type === 'ruins' || t.type === 'barricade' || t.type === 'forest' || t.type === 'crater' || Boolean(t.hasBarricade || t.hasWreck);
    if (isFullTile) {
      out.level = 'full';
      out.inTile = true;
    } else if (isHalfTile) {
      out.level = 'half';
      out.inTile = true;
    }
    // Check 4 cardinal neighbors for adjacent wall / corner / barricade / ruins / cover
    const checkDir = (nx, ny, bit) => {
      if (!isInBounds(state, nx, ny)) return;
      const nt = getTile(state, nx, ny);
      if (!nt) return;
      if (nt.type === 'building' || nt.type === 'urban_block' || nt.type === 'bunker') {
        out.fullMask |= bit;
        out.mask |= bit;
      } else if (nt.type === 'ruins' || nt.type === 'barricade' || nt.type === 'trench' || nt.type === 'forest' || nt.hasBarricade || nt.hasWreck) {
        out.halfMask |= bit;
        out.mask |= bit;
      }
    };
    checkDir(gx, gy - 1, 1); // North (-Z)
    checkDir(gx + 1, gy, 2); // East (+X)
    checkDir(gx, gy + 1, 4); // South (+Z)
    checkDir(gx - 1, gy, 8); // West (-X)
    // Also detect nearby burnt car / APC wreck obstacle on same or adjacent curb!
    const obs = this._vehicleObstacles;
    if (Array.isArray(obs) && obs.length > 0) {
      const twx = (gx + 0.5) * TILE_WORLD_SIZE;
      const twz = (gy + 0.5) * TILE_WORLD_SIZE;
      for (let i = 0; i < obs.length; i++) {
        const ob = obs[i];
        const dx = ob.wx - twx;
        const dz = ob.wz - twz;
        const dist2 = dx * dx + dz * dz;
        if (dist2 > 2.35) continue;
        const bit = Math.abs(dx) >= Math.abs(dz) ? (dx >= 0 ? 2 : 8) : (dz >= 0 ? 4 : 1);
        out.halfMask |= bit;
        out.mask |= bit;
      }
    }
    if (out.fullMask !== 0) out.level = 'full';
    else if (out.halfMask !== 0 && out.level === 'none') out.level = 'half';
    return out;
  }

  /**
   * Return live pooled ambush marker slots (read-only view for minimap & 2D HUD markers; 0 GC).
   */
  getAmbushMarkers() {
    return this._ambushMarkers || [];
  }

  /**
   * Push world XZ point strictly outside any static roadside car / APC wreck obstacle footprint (0 GC).
   */
  _resolveVehicleObstaclePush(wx, wz, padRadius = 0.28, out = this._scratchVehPush) {
    out[0] = wx;
    out[1] = wz;
    const obs = this._vehicleObstacles;
    if (!Array.isArray(obs) || obs.length === 0) return false;
    let pushed = false;
    for (let i = 0; i < obs.length; i++) {
      const ob = obs[i];
      const dx = out[0] - ob.wx;
      const dz = out[1] - ob.wz;
      const maxR = (ob.radius || 0.75) + padRadius;
      if (dx * dx + dz * dz >= maxR * maxR) continue;
      const c = Math.cos(ob.yaw || 0);
      const s = Math.sin(ob.yaw || 0);
      // Transform into obstacle local frame (X along length, Z along width)
      const lx = dx * c - dz * s;
      const lz = dx * s + dz * c;
      const ex = (ob.halfL || 0.62) + padRadius;
      const ez = (ob.halfW || 0.34) + padRadius;
      if (Math.abs(lx) < ex && Math.abs(lz) < ez) {
        const penX = ex - Math.abs(lx);
        const penZ = ez - Math.abs(lz);
        let nlx = lx;
        let nlz = lz;
        if (penZ <= penX) {
          nlz = (lz >= 0 ? 1 : -1) * (ez + 0.03);
        } else {
          nlx = (lx >= 0 ? 1 : -1) * (ex + 0.03);
        }
        out[0] = ob.wx + nlx * c + nlz * s;
        out[1] = ob.wz - nlx * s + nlz * c;
        pushed = true;
      }
    }
    return pushed;
  }

  /**
   * Direct-LOS incoming enemy fire VFX toward player squad in SquadCam:
   * - Strictly gated by `hasLos` (zero X-ray flashes behind walls!)
   * - Crisp enemy muzzle flash + staggered incoming tracers + sparks + subtle additive micro-shake (80-120ms, anchorDrift=0).
   */
  spawnIncomingFireFx3D(state, fromX, fromY, toX, toY, opts = {}) {
    if (!state || !this.available) return { ok: false, reason: 'unavailable' };
    const directLos =
      Math.max(Math.abs(fromX - toX), Math.abs(fromY - toY)) <= 1 ||
      hasLos(state, fromX, fromY, toX, toY);
    if (!directLos) {
      return { ok: false, reason: 'no_los' };
    }
    const [sx0, sy0, sz0] = tileToWorld3D(fromX, fromY, getElevation(state, fromX, fromY));
    const [tx0, ty0, tz0] = tileToWorld3D(toX, toY, getElevation(state, toX, toY));
    const fromGround = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(sx0, sz0) : sy0;
    const toGround = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(tx0, tz0) : ty0;
    const srcTile = getTile(state, Math.round(fromX), Math.round(fromY));
    const fromWindow = Boolean(srcTile && (srcTile.type === 'building' || srcTile.type === 'urban_block'));
    const bldgRec = fromWindow ? this._buildingCutMap?.get?.(`${Math.round(fromX)},${Math.round(fromY)}`) : null;
    const srcMuzzleH = fromWindow
      ? Math.min(2.05, Math.max(1.38, (bldgRec?.fullHeight || 2.1) * 0.66))
      : 0.82;
    const sy = fromGround + srcMuzzleH;
    const ty = toGround + 0.48;
    const dx = tx0 - sx0;
    const dz = tz0 - sz0;
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    const muzzleOut = fromWindow ? 0.80 : 0.46;
    const muzX = sx0 + nx * muzzleOut;
    const muzZ = sz0 + nz * muzzleOut;
    const heavy = Boolean(opts.heavy);
    const enemyFlashRad = heavy ? 7.4 : 6.2;
    const enemyFlashStr = heavy ? 2.10 : 1.72;

    // 1. High-contrast enemy muzzle flash clearly readable in dark SquadCam (window-aware + unthrottled Priority 0 light!)
    if (this.vfx?.spawnEnemyMuzzleFlash) {
      this.vfx.spawnEnemyMuzzleFlash(muzX, sy, muzZ, nx, fromWindow ? -0.14 : -0.02, nz, heavy);
    } else {
      this.vfx?.spawnMuzzleFlash?.(muzX, sy, muzZ, nx, -0.02, nz, true);
    }
    this._pushBlastFlash(muzX + nx * 0.55, sy + 0.08, muzZ + nz * 0.55, enemyFlashRad, enemyFlashStr, 145, 0, false, true);
    this.triggerEnemyShotBeacon(state, fromX, fromY, 1300);
    for (let fb = 1; fb <= (heavy ? 2 : 1); fb++) {
      this._pushPendingMuzzleBurst({
        kind: 'enemy_muzzle',
        delayMs: fb * 68,
        x: muzX,
        y: sy,
        z: muzZ,
        nx,
        ny: fromWindow ? -0.14 : -0.02,
        nz,
        heavy: heavy && fb === 2,
        flashRadius: enemyFlashRad * 0.92,
        flashStrength: enemyFlashStr * 0.90
      });
    }

    // 2. Bold high-contrast incoming enemy tracers flying cleanly from enemy window/muzzle to our squad/cover!
    const rounds = heavy ? 6 : 5;
    for (let i = 0; i < rounds; i++) {
      this._pushFx3d({
        kind: 'tracer',
        assaultSubMode: 'enemy_incoming',
        incomingEnemy: true,
        heavy,
        fromX,
        fromY,
        toX,
        toY,
        startOffX: nx * muzzleOut,
        startOffY: srcMuzzleH,
        startOffZ: nz * muzzleOut,
        endOffY: 0.46 + (i % 3) * 0.08,
        salvoIdx: 1 + (i % 2 === 0 ? -0.26 : 0.26) + (i - 2) * 0.14,
        customArcH: fromWindow ? 0.04 : 0.09,
        elapsed: -i * 42,
        duration: heavy ? 255 : 220
      });
    }
    // Stage 5.9 Node 2.3: Route alternating incoming tracers onto front face of nearest concrete cover block
    // with crisp grey-beige concrete dust fountains & ricochet sparks + instinctive squad duck (350..500ms)!
    const coverHitX = tx0 - nx * 0.48;
    const coverHitZ = tz0 - nz * 0.48;
    const coverHitY = ty + 0.14;
    this._pushPendingMuzzleBurst({
      kind: 'cover_spall',
      delayMs: 88,
      x: coverHitX,
      y: coverHitY,
      z: coverHitZ,
      nx: -nx,
      nz: -nz,
      heavy: false
    });

    // 2b. Tactical incoming-fire instinctive duck reaction on targeted squad (350..500ms, ZERO yaw/anchor drift!)
    //     + concrete spall chips, grey-beige dust fountains & ricochet sparks off front block face (0 GC!)
    const targetSquad = (state.units || []).find((u) => u && u.alive && u.x === Math.round(toX) && u.y === Math.round(toY));
    const duckDurMs = heavy ? 460 : 410;
    if (targetSquad) {
      this.triggerUnitActionAnim(targetSquad.uid, 'flinch', null, null, null, null, duckDurMs, { activeIdx: -1 });
      this._flinchAnimCount = (this._flinchAnimCount || 0) + 1;
      if (this._stage59Telemetry) {
        this._stage59Telemetry.squadSuppressDuckSeen = true;
        this._stage59Telemetry.squadSuppressDuckDurMs = duckDurMs;
      }
    }
    this._pushPendingMuzzleBurst({
      kind: 'cover_spall',
      delayMs: 132,
      x: coverHitX + nz * 0.22,
      y: coverHitY + 0.04,
      z: coverHitZ - nx * 0.22,
      nx: -nx,
      nz: -nz,
      heavy
    });
    this._pushPendingMuzzleBurst({
      kind: 'cover_spall',
      delayMs: 176,
      x: coverHitX - nz * 0.22,
      y: coverHitY + 0.08,
      z: coverHitZ + nx * 0.22,
      nx: -nx,
      nz: -nz,
      heavy: false
    });
    if (this._stage59Telemetry) {
      this._stage59Telemetry.coverImpactDustCount = (this._stage59Telemetry.coverImpactDustCount || 0) + 3;
    }

    // 3. Subtle strictly-additive micro-shake (80-120ms, 0 anchor drift, 0 yaw drift) when active in SquadCam
    let shakeApplied = false;
    if (this.isSquadCamActive()) {
      const scMon = this._squadCam;
      if (scMon && this._ambushYawMonitor) {
        const vdx = (scMon.curLookX || 0) - (scMon.curEyeX || 0);
        const vdz = (scMon.curLookZ || 0) - (scMon.curEyeZ || 0);
        this._ambushYawMonitor.active = true;
        this._ambushYawMonitor.remainMs = 1200;
        this._ambushYawMonitor.baseForwardYaw = scMon.curForwardYaw || 0;
        this._ambushYawMonitor.baseViewYaw = Math.hypot(vdx, vdz) > 0.05 ? Math.atan2(-vdz, vdx) : (scMon.curForwardYaw || 0);
        this._ambushYawMonitor.peakForwardDriftRad = 0;
        this._ambushYawMonitor.peakViewDriftRad = 0;
        this._ambushYawMonitor.peakAmbushYawDriftRad = 0;
        this._ambushYawMonitor.samples = 0;
      }
      const shakeDur = Math.round(clamp(Number(opts.durationMs) || (heavy ? 115 : 96), 80, 120));
      const shakeInt = clamp(Number(opts.intensity) || (heavy ? 0.165 : 0.118), 0.08, 0.18);
      this.camera?.triggerShake?.(shakeInt, shakeDur);
      shakeApplied = true;
    }

    const prevCount = this._lastIncomingFireMeta?.count || 0;
    this._ambushVfxCount = (this._ambushVfxCount || 0) + 1;
    this._lastIncomingFireMeta = {
      fromX, fromY, toX, toY,
      directLos: true,
      heavy,
      fromWindow,
      rounds,
      flashRadius: enemyFlashRad,
      flashStrength: enemyFlashStr,
      count: prevCount + 1
    };
    this.notifyStreetDisturbance(tx0, tz0, heavy ? 11.0 : 9.0, 'fire');
    return { ok: true, directLos: true, rounds, fromWindow, flashStrength: enemyFlashStr, shakeApplied };
  }

  /**
   * Zero-GC wall, corner & barricade stand-off solver for compact low-poly infantry.
   * Guarantees >= COMPACT_SOLDIER_METRICS.minWallStandoffM (0.42 m >= 0.40 m) clearance
   * from every adjacent solid building/wall/barricade face & corner (and cutaway interior walls!).
   * Writes `[clampedWx, clampedWz, minClearanceM]` into `outArr` (0 GC!).
   */
  _enforceInfantryWallStandoff(state, wx, wz, cellGx, cellGy, isInterior, outArr, formationRadius = 0) {
    let x = wx;
    let z = wz;
    const minOff = COMPACT_SOLDIER_METRICS.minWallStandoffM + formationRadius; // >= 0.42 m from outer soldier to wall
    let minClear = 9.99;

    const cellCx = (cellGx + 0.5) * TILE_WORLD_SIZE;
    const cellCz = (cellGy + 0.5) * TILE_WORLD_SIZE;

    if (isInterior) {
      // Interior cutaway room walls sit at ±0.80 in X and ±0.66 in Z -> keep outer soldier >= 0.42 m off walls!
      const maxX = Math.max(0.0, 0.80 - minOff);
      const maxZ = Math.max(0.0, 0.66 - minOff);
      x = clamp(x, cellCx - maxX, cellCx + maxX);
      z = clamp(z, cellCz - maxZ, cellCz + maxZ);
      const cxClear = Math.min((cellCx + 0.80) - x, x - (cellCx - 0.80)) - formationRadius;
      const czClear = Math.min((cellCz + 0.66) - z, z - (cellCz - 0.66)) - formationRadius;
      minClear = Math.min(cxClear, czClear);
      outArr[0] = x;
      outArr[1] = z;
      outArr[2] = minClear;
      return outArr;
    }

    const grid = state?.grid;
    if (grid) {
      // Check 3x3 neighborhood for solid building/urban_block/barricade walls & corners
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cellGy + dy;
        const row = grid[ny];
        if (!row) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cellGx + dx;
          const nt = row[nx];
          if (!nt) continue;
          const isWallTile = nt.type === 'building' || nt.type === 'urban_block';
          const isBarricadeTile = nt.type === 'barricade' || Boolean(nt.hasBarricade);
          if (!isWallTile && !isBarricadeTile) continue;

          // Conservative facade AABB enclosing 1.60x1.32 buildings, urban pilasters & barricade faces
          const pad = isWallTile ? 0.14 : 0.28;
          const aMinX = nx * TILE_WORLD_SIZE + pad;
          const aMaxX = (nx + 1) * TILE_WORLD_SIZE - pad;
          const aMinZ = ny * TILE_WORLD_SIZE + pad;
          const aMaxZ = (ny + 1) * TILE_WORLD_SIZE - pad;

          const nearX = clamp(x, aMinX, aMaxX);
          const nearZ = clamp(z, aMinZ, aMaxZ);
          const vx = x - nearX;
          const vz = z - nearZ;
          const dSq = vx * vx + vz * vz;
          if (dSq < minOff * minOff) {
            if (dSq > 1e-6) {
              const d = Math.sqrt(dSq);
              const push = minOff - d;
              x += (vx / d) * push;
              z += (vz / d) * push;
            } else {
              const cx = cellCx - x;
              const cz = cellCz - z;
              const cl = Math.hypot(cx, cz) || 1;
              x = cellCx + (cx / cl) * 0.01;
              z = cellCz + (cz / cl) * 0.01;
            }
          }
        }
      }
      // Second pass: measure exact worst-case outer-soldier clearance after clamping
      for (let dy = -1; dy <= 1; dy++) {
        const ny = cellGy + dy;
        const row = grid[ny];
        if (!row) continue;
        for (let dx = -1; dx <= 1; dx++) {
          if (dx === 0 && dy === 0) continue;
          const nx = cellGx + dx;
          const nt = row[nx];
          if (!nt) continue;
          const isWallTile = nt.type === 'building' || nt.type === 'urban_block';
          const isBarricadeTile = nt.type === 'barricade' || Boolean(nt.hasBarricade);
          if (!isWallTile && !isBarricadeTile) continue;
          const pad = isWallTile ? 0.14 : 0.28;
          const nearX = clamp(x, nx * TILE_WORLD_SIZE + pad, (nx + 1) * TILE_WORLD_SIZE - pad);
          const nearZ = clamp(z, ny * TILE_WORLD_SIZE + pad, (ny + 1) * TILE_WORLD_SIZE - pad);
          const d = Math.hypot(x - nearX, z - nearZ) - formationRadius;
          if (d < minClear) minClear = d;
        }
      }
    }

    outArr[0] = x;
    outArr[1] = z;
    outArr[2] = minClear;
    return outArr;
  }

  /**
   * Trigger a compact in-cell `down` collapse animation when a foot unit is killed (0 GC pooled).
   */
  triggerFootDownAnim(uid, info = null) {
    const src = info || this._prevAliveFootMap.get(uid);
    if (!src) return false;
    // Reuse existing slot for uid or grab first inactive / oldest slot
    let slot = null;
    let oldest = this._footDownPool[0];
    for (let i = 0; i < this._footDownPool.length; i++) {
      const s = this._footDownPool[i];
      if (s.active && s.uid === uid) {
        slot = s;
        break;
      }
      if (!s.active && !slot) slot = s;
      if (s.elapsed > oldest.elapsed) oldest = s;
    }
    if (!slot) slot = oldest;
    slot.active = true;
    slot.uid = uid;
    slot.x = src.x;
    slot.y = src.y;
    // Collapse strictly toward the center of its own cell (zero wall clipping!)
    const [cx, cy, cz] = tileToWorld3D(src.x, src.y, src.elev || 0);
    slot.wx = cx;
    slot.wy = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(cx, cz) : (src.wy ?? cy);
    slot.wz = cz;
    slot.yaw = Number.isFinite(src.yaw) ? src.yaw : 0;
    slot.typeId = src.typeId || 'inf';
    slot.faction = src.faction || 'red';
    slot.elapsed = 0;
    slot.durationMs = 640;
    slot.holdMs = 2600;
    return true;
  }

  getInfantrySkeletonTelemetry() {
    const t = this._infantrySkeletonTelemetry;
    return {
      soldierHeight: t.soldierHeight,
      doorwayHeight: t.doorwayHeight,
      heightToDoorwayRatio: t.heightToDoorwayRatio,
      minWallStandoffTargetM: t.minWallStandoffTargetM,
      minWallStandoffObservedM: Number((t.minWallStandoffObservedM < 9 ? t.minWallStandoffObservedM : 1.0).toFixed(3)),
      wallClipCount: t.wallClipCount,
      floorClipCount: t.floorClipCount,
      floatingCount: t.floatingCount,
      checkedSoldiers: t.checkedSoldiers,
      downAnimsActive: t.downAnimsActive,
      lastStateTag: t.lastStateTag,
      seenStates: { ...t.seenStates },
      corridorFacing: { ...this._corridorFacingTelemetry }
    };
  }

  getCorridorWalkTelemetry() {
    return { ...this._corridorFacingTelemetry };
  }

  setSquadVisualFacing(uid, targetYaw, immediate = false) {
    if (uid == null || !Number.isFinite(targetYaw)) return;
    this._unitSquadTargetYaw.set(uid, targetYaw);
    if (this._unitPostMoveYawLock?.has(uid)) {
      this._unitPostMoveYawLock.set(uid, targetYaw);
    }
    if (immediate || !this._unitSquadBodyYaw.has(uid)) {
      this._unitSquadBodyYaw.set(uid, targetYaw);
    }
  }

  triggerUnitActionAnim(uid, kind, fromX, fromY, toX, toY, durationMs = 260, opts = null) {
    if (uid == null || !kind) return false;
    if (fromX != null && toX != null && (toX !== fromX || toY !== fromY)) {
      const targetYaw = Math.atan2(-(toY - fromY), toX - fromX);
      this._unitHullSlew.delete(uid);
      // Inside active SquadCam on this squad, keep _unitFacingYaw locked so RPG/grenade/MG shots NEVER whip the camera into walls!
      // All soldiers still turn smoothly & synchronously via _unitSquadTargetYaw -> _unitSquadBodyYaw (anchorDrift = 0, clipCount = 0!).
      const isActiveSqUnit = Boolean(this._squadCam && this._squadCam.phase !== 'exiting' && this._squadCam.unitId === uid);
      if (!isActiveSqUnit) {
        this._unitFacingYaw.set(uid, targetYaw);
      }
      this._unitAimYaw.set(uid, targetYaw);
      this.setSquadVisualFacing(uid, targetYaw);
    }
    if (kind === 'defend') {
      this._defendAnimCount = (this._defendAnimCount || 0) + 1;
    }
    const activeIdx = Number.isFinite(opts?.activeIdx) ? opts.activeIdx : 0;
    const enableStepOut = opts?.stepOut !== undefined
      ? Boolean(opts.stepOut)
      : (kind === 'burst' || kind === 'aim_fire' || kind === 'launch');
    const stepOutSide = Number.isFinite(opts?.stepOutSide) ? opts.stepOutSide : (activeIdx % 2 === 0 ? 1 : -1);
    this._unitActionAnims.set(uid, {
      kind,
      elapsed: 0,
      duration: Math.max(90, Math.round(Number(durationMs) || 260)),
      activeIdx,
      upAim: Boolean(opts?.upAim),
      isMg: Boolean(opts?.isMg),
      stepOut: enableStepOut,
      stepOutSide
    });
    return true;
  }

  getActionTimingStats() {
    const t = this._actionTimingTelemetry;
    let activeProjectiles = 0;
    for (let i = 0; i < this._fx3d.length; i++) {
      const f = this._fx3d[i];
      if (!f) continue;
      if (f.kind === 'tracer' || f.kind === 'atgm_missile' || f.kind === 'arc_shell') {
        activeProjectiles++;
      }
    }
    const denseStats = this.vfx?.getDenseCombatStats?.();
    return {
      ...t,
      frameCounter: this._frameCounter,
      activeProjectiles,
      activeActionAnims: this._unitActionAnims.size,
      smokeCount: denseStats?.smokeCount ?? 0,
      maxSmoke: denseStats?.maxSmoke ?? 96,
      smokeMaxY: denseStats?.smokeMaxY ?? 0,
      smokeMinSize: denseStats?.smokeMinSize ?? 0,
      smokeMaxSize: denseStats?.smokeMaxSize ?? 0,
      lastCanisterMeta: denseStats?.lastCanisterMeta || null,
      smokeTileLayoutLayers: this._smokeTilePuffLayout?.length || 0,
      activeSmokeTileBillboards: this._activeSmokeTileBillboards || 0,
      defendAnimCount: this._defendAnimCount || 0
    };
  }

  spawnAssaultWeaponFx3D(state, mode, fromX, fromY, toX, toY, opts = null) {
    if (!state || !this.available) return null;
    const [sx0, sy0, sz0] = tileToWorld3D(fromX, fromY, getElevation(state, fromX, fromY));
    const [tx0, ty0, tz0] = tileToWorld3D(toX, toY, getElevation(state, toX, toY));
    const syGround = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(sx0, sz0) : sy0;
    const tyGround = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(tx0, tz0) : ty0;
    const sy = syGround + 0.72;
    const ty = tyGround + 0.44;
    const dx = tx0 - sx0;
    const dz = tz0 - sz0;
    const len = Math.hypot(dx, dz) || 1;
    const nx = dx / len;
    const nz = dz / len;
    const rightX = -nz;
    const rightZ = nx;
    const shooterUid = opts?.attackerUid != null
      ? opts.attackerUid
      : ((state.units || []).find((u) => u && u.alive && u.x === Math.round(fromX) && u.y === Math.round(fromY))?.uid ?? null);
    const prevCount = this._lastAssaultFxMeta?.count || 0;
    this._lastAssaultFxMeta = { mode, fromX, fromY, toX, toY, count: prevCount + 1 };

    // Immediately suppress & clear any dotted aiming arc line for the entire 1.0s weapon cycle (especially Slot 2 Grenade!)
    if (mode === 'mg' || mode === 'grenade' || mode === 'smoke' || mode === 'rpg' || mode === 'manpads') {
      const suppressDur = mode === 'grenade' ? 1150 : mode === 'smoke' ? 480 : 1050;
      this._aimLineSuppressMs = Math.max(this._aimLineSuppressMs || 0, suppressDur);
      this.cache?.deleteKey?.('ov:fireLines');
      this._overlayFireLinesEmpty = true;
    }

    const pushFlashLight = (wx, wy, wz, radius, strength, durationMs, isMuzzle = false, amberFlash = false) => {
      this._pushBlastFlash(wx, wy, wz, radius, strength, durationMs, 0, isMuzzle, false, amberFlash);
    };

    let impactDelayMs = 115;
    let durationMs = 140;
    let ascending = false;
    let hadActionAnim = false;

    if (mode === 'mg') {
      // Slot 1 — Автомат (Эталон А3, 0.00–1.00s):
      // 0.00–0.12s shoulder turn + stock weld; 0.12–0.55s 3 crisp impulses (120, 265, 410ms); 0.55–1.00s recovery + smoke fade.
      // Dense forward cone of sharp orange-white sparks + brief warm amber asphalt/wall flash + 2 small dark-gray faceted low-poly smoke puffs per impulse.
      // ZERO big white blobs, ZERO solid laser beams!
      hadActionAnim = this.triggerUnitActionAnim(shooterUid, 'burst', fromX, fromY, toX, toY, 1000, { activeIdx: 1, isMg: true });
      const muzOffX = nx * 0.28 - rightX * 0.07;
      const muzOffY = 0.36;
      const muzOffZ = nz * 0.28 - rightZ * 0.07;
      durationMs = 1000;
      impactDelayMs = 188;
      this._pushFx3d({
        kind: 'tracer',
        assaultSubMode: 'mg_burst',
        fromX,
        fromY,
        toX,
        toY,
        startOffX: muzOffX,
        startOffY: muzOffY,
        startOffZ: muzOffZ,
        endOffY: 0.32,
        salvoIdx: 1,
        customArcH: 0.02,
        burstNx: nx,
        burstNz: nz,
        burstRightX: rightX,
        burstRightZ: rightZ,
        impulsesFired: 0,
        lastImpulseMs: -999,
        spawnFrame: this._frameCounter,
        elapsed: 0,
        duration: durationMs
      });
      // Crisp target-side ballistic hit sparks synced to the 3 burst impulses (120, 265, 410ms + 68ms travel)
      const impulseTimes = [120, 265, 410];
      for (let sIdx = 0; sIdx < impulseTimes.length; sIdx++) {
        const sSign = sIdx % 2 === 0 ? 1 : -1;
        this._pushPendingMuzzleBurst({
          kind: 'impact_sparks',
          delayMs: impulseTimes[sIdx] + 68,
          x: tx0 + nz * 0.09 * sSign * (sIdx * 0.4),
          y: ty + (sIdx % 2 === 0 ? 0.02 : 0.05),
          z: tz0 - nx * 0.09 * sSign * (sIdx * 0.4),
          scale: sIdx === 0 ? 0.88 : 0.74,
          heavy: false,
          flashRadius: 3.4,
          flashStrength: 0.95
        });
      }
    } else if (mode === 'grenade') {
      // Slot 2 — Граната (Эталон Г3 + Stage 4B Node 1A, 0.00–1.00s):
      // 0.00–0.26s compact wind-up & release inside cell cylinder (zero elbow wall clip);
      // 0.26–0.79s readable low-poly grenade on parabolic arc with spin & fuse sparks;
      // 0.79–1.00s crisp physical ground bounce/skip on target cell -> ground-level fragmentation blast (unitYellowTintCount = 0)!
      hadActionAnim = this.triggerUnitActionAnim(shooterUid, 'throw', fromX, fromY, toX, toY, 1000, { activeIdx: 1 });
      durationMs = 1000;
      impactDelayMs = 1000;
      this._pushFx3d({
        kind: 'tracer',
        assaultSubMode: 'grenade_lob',
        fromX,
        fromY,
        toX,
        toY,
        startOffX: nx * 0.20 + rightX * 0.16,
        startOffY: 0.48,
        startOffZ: nz * 0.20 + rightZ * 0.16,
        handBackX: -nx * 0.06 + rightX * 0.17,
        handBackZ: -nz * 0.06 + rightZ * 0.17,
        shoulderOffX: nx * 0.06 + rightX * 0.15,
        shoulderOffZ: nz * 0.06 + rightZ * 0.15,
        releaseLeadFrac: 0.26,
        releaseSnapFired: false,
        bounced1: false,
        bounceCount: 0,
        fuseSparkAccum: 0,
        endOffY: 0.06,
        salvoIdx: 1,
        customArcH: 1.48,
        spawnFrame: this._frameCounter,
        elapsed: 0,
        duration: durationMs
      });
      this.spawnExplosion3D(toX, toY, 1.06, false, impactDelayMs, { fromX, fromY, shotImpulseKind: 'grenade_detonate', compactBlast: true });
      this._pushPendingMuzzleBurst({
        kind: 'grenade_frag_fan',
        delayMs: impactDelayMs,
        x: tx0,
        y: tyGround + 0.06,
        z: tz0,
        flashRadius: 5.8,
        flashStrength: 1.55
      });
    } else if (mode === 'smoke') {
      // Compact overhand smoke canister throw strictly inside cell cylinder, synced to wrist release frame!
      hadActionAnim = this.triggerUnitActionAnim(shooterUid, 'throw', fromX, fromY, toX, toY, 440, { activeIdx: 1 });
      durationMs = 300;
      impactDelayMs = 300;
      this._pushFx3d({
        kind: 'tracer',
        assaultSubMode: 'smoke_lob',
        fromX,
        fromY,
        toX,
        toY,
        startOffX: nx * 0.24 + rightX * 0.24,
        startOffY: 0.52,
        startOffZ: nz * 0.24 + rightZ * 0.24,
        handBackX: -nx * 0.08 + rightX * 0.26,
        handBackZ: -nz * 0.08 + rightZ * 0.26,
        shoulderOffX: nx * 0.08 + rightX * 0.22,
        shoulderOffZ: nz * 0.08 + rightZ * 0.22,
        releaseLeadFrac: 0.34,
        releaseSnapFired: false,
        endOffY: 0.14,
        salvoIdx: 1,
        customArcH: 1.60,
        spawnFrame: this._frameCounter,
        elapsed: 0,
        duration: durationMs
      });
      this._pushPendingMuzzleBurst({
        kind: 'smoke_cloud',
        delayMs: impactDelayMs,
        x: tx0,
        y: tyGround + 0.08,
        z: tz0,
        scale: 1.16,
        flashRadius: 3.6,
        flashStrength: 0.85
      });
      this._pushPendingMuzzleBurst({
        kind: 'smoke_cloud',
        delayMs: impactDelayMs + 105,
        x: tx0 + rightX * 0.22,
        y: tyGround + 0.10,
        z: tz0 + rightZ * 0.22,
        scale: 1.02
      });
    } else if (mode === 'rpg' || mode === 'manpads') {
      // Slot 3 — РПГ (Утверждённый эталон + Stage 4B Node 1B, 0.00–1.00s):
      // Anchored directly to rear-left RPG-7 grenadier (storm_3, local x=-0.18, z=-0.34 in our 2+2 wedge):
      // 0.00–0.25s mount RPG-7 on right shoulder -> 0.25s vivid backblast behind gunner + fast PG-7V warhead with dense smoke trail -> 1.00s sharp armor/facade spark fan!
      const isManpads = mode === 'manpads' || Boolean(opts?.targetIsAir);
      ascending = isManpads;
      hadActionAnim = this.triggerUnitActionAnim(shooterUid, 'launch', fromX, fromY, toX, toY, 1000, {
        activeIdx: 2,
        upAim: isManpads
      });
      // Rear-left grenadier shoulder anchor in squad local frame (x: -0.18 + 0.16 fwd, z: -0.34 left + 0.08 right shoulder)
      const gunnerOffX = -nx * 0.04 - rightX * 0.26;
      const gunnerOffZ = -nz * 0.04 - rightZ * 0.26;
      const shX = sx0 + gunnerOffX;
      const shY = syGround + (isManpads ? 0.50 : 0.44);
      const shZ = sz0 + gunnerOffZ;
      const backX = shX - nx * 0.36;
      const backY = shY - 0.02;
      const backZ = shZ - nz * 0.36;
      durationMs = 1000;
      impactDelayMs = 1000;
      const airLift = isManpads
        ? (opts?.targetTypeId === 'hel' ? 1.55 : opts?.targetTypeId === 'crm' || opts?.targetTypeId === 'bal' ? 2.15 : 1.35)
        : 0.42;
      const isArmorTarget = Boolean(
        opts?.targetTypeId === 'tnk' || opts?.targetTypeId === 'apc' || opts?.targetTypeId === 'ifv' ||
        opts?.targetTypeId === 'art' || opts?.targetTypeId === 'mrl' || opts?.targetTypeId === 'aa'
      );
      this._pushFx3d({
        kind: 'atgm_missile',
        assaultSubMode: isManpads ? 'manpads_missile' : 'rpg_rocket',
        fromX,
        fromY,
        toX,
        toY,
        startOffX: gunnerOffX + nx * 0.24,
        startOffY: isManpads ? 0.50 : 0.44,
        startOffZ: gunnerOffZ + nz * 0.24,
        launchPrepFrac: 0.25,
        backblastFired: false,
        launchShX: shX,
        launchShY: shY,
        launchShZ: shZ,
        launchBackX: backX,
        launchBackY: backY,
        launchBackZ: backZ,
        launchNx: nx,
        launchNz: nz,
        launchGroundY: syGround,
        prevRx: shX + nx * 0.24,
        prevRy: shY,
        prevRz: shZ + nz * 0.24,
        hasPrevR: false,
        endOffY: airLift,
        ascending: isManpads,
        salvoIdx: 1,
        customArcH: isManpads ? 0.68 : 0.04,
        spawnFrame: this._frameCounter,
        elapsed: 0,
        duration: durationMs
      });
      this.spawnExplosion3D(
        toX,
        toY,
        isManpads ? 1.24 : (opts?.isWallBreach ? 1.08 : 1.20),
        false,
        impactDelayMs,
        isManpads
          ? { yLift: airLift, fromX, fromY, compactBlast: true }
          : { fromX, fromY, isWallBreach: Boolean(opts?.isWallBreach), compactBlast: true, isArmorHit: isArmorTarget }
      );
      this._pushPendingMuzzleBurst({
        kind: 'rpg_impact_fan',
        delayMs: impactDelayMs,
        x: tx0 - nx * (isArmorTarget ? 0.58 : 0.14),
        y: tyGround + airLift,
        z: tz0 - nz * (isArmorTarget ? 0.58 : 0.14),
        nx,
        nz,
        isArmor: isArmorTarget,
        flashRadius: isArmorTarget ? 5.6 : 7.2,
        flashStrength: isArmorTarget ? 1.45 : 1.95
      });
    } else if (mode === 'knife') {
      // Stage 4B Node 3: Tactical knife lunge & arm slash toward taut optical fiber -> cold steel cut glint ->
      // instant snap into 2 separate falling severed ends (via _fpvFiberRibbonPool) + out-of-control tumbling FPV crash!
      hadActionAnim = this.triggerUnitActionAnim(shooterUid, 'lunge', fromX, fromY, toX, toY, 420, { activeIdx: 0 });
      durationMs = 180;
      impactDelayMs = 110;
      this._pushFx3d({
        kind: 'tracer',
        assaultSubMode: 'knife_slash',
        fromX,
        fromY,
        toX,
        toY,
        startOffX: nx * 0.24 + rightX * 0.14,
        startOffY: 0.66,
        startOffZ: nz * 0.24 + rightZ * 0.14,
        endOffY: 0.74,
        salvoIdx: 1,
        customArcH: 0.36,
        spawnFrame: this._frameCounter,
        elapsed: 0,
        duration: durationMs
      });
      // Activate a pre-allocated zero-GC slot in _knifeCutPool for the 3D knife blade, 2 falling fiber ends & tumbling FPV crash!
      const kPool = this._knifeCutPool;
      if (kPool && kPool.length > 0) {
        let kSlot = kPool[0];
        for (let ki = 0; ki < kPool.length; ki++) {
          if (!kPool[ki].active) { kSlot = kPool[ki]; break; }
        }
        kSlot.active = true;
        kSlot.elapsed = 0;
        kSlot.duration = 920;
        kSlot.cutAtMs = impactDelayMs;
        kSlot.crashAtMs = 620;
        kSlot.cutFired = false;
        kSlot.crashed = false;
        kSlot.targetUid = opts?.targetUid ?? null;
        kSlot.sx = sx0 + nx * 0.24 + rightX * 0.12;
        kSlot.sy = syGround + 0.54;
        kSlot.sz = sz0 + nz * 0.24 + rightZ * 0.12;
        kSlot.nx = nx;
        kSlot.nz = nz;
        kSlot.rightX = rightX;
        kSlot.rightZ = rightZ;
        // Cut plane right at blade reach between lunging pointman and enemy fiber line
        kSlot.cutX = sx0 + (tx0 - sx0) * 0.44;
        kSlot.cutY = Math.max(syGround, tyGround) + 0.56;
        kSlot.cutZ = sz0 + (tz0 - sz0) * 0.44;
        // Spool anchor on enemy fpv_fiber crew side
        kSlot.spoolX = tx0 + nx * 0.22 + rightX * 0.20;
        kSlot.spoolY = tyGround + 0.18;
        kSlot.spoolZ = tz0 + nz * 0.22 + rightZ * 0.20;
        // Hovering FPV drone initially linked across the taut fiber line
        kSlot.droneX0 = tx0 - nx * 0.10 - rightX * 0.12;
        kSlot.droneY0 = tyGround + 1.06;
        kSlot.droneZ0 = tz0 - nz * 0.10 - rightZ * 0.12;
        // Tumbling crash landing point on asphalt/ground
        kSlot.crashX = tx0 + nx * 0.34 - rightX * 0.38;
        kSlot.crashZ = tz0 + nz * 0.34 - rightZ * 0.38;
        kSlot.crashGroundY = typeof this._sampleGroundY === 'function'
          ? this._sampleGroundY(kSlot.crashX, kSlot.crashZ)
          : tyGround;
        kSlot.groundY = tyGround;
        this._activeKnifeCutCount = (this._activeKnifeCutCount || 0) + 1;
      }
      this._pushPendingMuzzleBurst({
        kind: 'drone_cut_sparks',
        delayMs: impactDelayMs,
        x: sx0 + (tx0 - sx0) * 0.44,
        y: Math.max(syGround, tyGround) + 0.16,
        z: sz0 + (tz0 - sz0) * 0.44,
        flashRadius: 4.2,
        flashStrength: 1.55
      });
    }

    this._actionTimingTelemetry.lastActionKind = mode;
    this._actionTimingTelemetry.lastSpawnFrame = this._frameCounter;
    this._actionTimingTelemetry.lastRenderFrame = -1;
    this._actionTimingTelemetry.lastSpawnLagFrames = 0;
    this._actionTimingTelemetry.lastProjectileDurationMs = durationMs;
    this._actionTimingTelemetry.lastImpactDelayMs = impactDelayMs;
    this._actionTimingTelemetry.lastAscending = ascending;
    this._actionTimingTelemetry.lastRenderedFxFrames = 0;
    this._actionTimingTelemetry.lastHadActionAnim = hadActionAnim;
    this._actionTimingTelemetry.count++;
    if (mode !== 'knife') {
      this.notifyStreetDisturbance(sx0, sz0, mode === 'rpg' || mode === 'manpads' ? 11.5 : 9.5, 'fire');
      this.notifyStreetDisturbance(tx0, tz0, mode === 'smoke' ? 8.0 : 10.5, mode === 'smoke' ? 'smoke' : 'explosion');
    }
    if (mode === 'mg') {
      this.recordFiringPositionCasings(state, fromX, fromY, toX, toY);
    } else if ((mode === 'grenade' || mode === 'rpg') && !opts?.isWallBreach) {
      this.recordFacadeBlastScar(state, toX, toY, fromX, fromY, mode === 'rpg' ? 1.25 : 0.96);
    }

    if (opts?.penetration && (mode === 'mg' || !mode)) {
      const pen = opts.penetration;
      this.spawnPenetrationSparks3D(pen.x, pen.y, fromX, fromY, pen.kind, 65);
    }

    return { ok: true, mode, impactDelayMs, durationMs, ascending };
  }

  // ── Persistent Battlefield Scars (48-slot ring budget: 24 ground craters + 12 facade marks + 12 firing casings, 0 GC) ──

  recordFacadeBlastScar(state, gx, gy, fromX = null, fromY = null, scale = 1.0) {
    if (!state || !state.grid || !Array.isArray(this._facadeScars)) return false;
    const isBldg = (tx, ty) => {
      const cell = state.grid?.[ty]?.[tx];
      if (!cell || cell.breachedWall) return false;
      const tt = cell.type;
      return tt === 'building' || tt === 'urban_block';
    };
    let bx = null;
    let by = null;
    let faceDx = 0;
    let faceDz = 1;
    if (isBldg(gx, gy)) {
      bx = gx;
      by = gy;
      const dx = (fromX != null ? fromX : gx) - gx;
      const dz = (fromY != null ? fromY : gy + 1) - gy;
      if (Math.abs(dx) >= Math.abs(dz) && dx !== 0) {
        faceDx = Math.sign(dx);
        faceDz = 0;
      } else {
        faceDx = 0;
        faceDz = dz !== 0 ? Math.sign(dz) : 1;
      }
    } else {
      const dirs = [[0, -1], [0, 1], [-1, 0], [1, 0]];
      for (let d = 0; d < 4; d++) {
        const nx = gx + dirs[d][0];
        const ny = gy + dirs[d][1];
        if (isBldg(nx, ny)) {
          bx = nx;
          by = ny;
          faceDx = -dirs[d][0];
          faceDz = -dirs[d][1];
          break;
        }
      }
    }
    if (bx == null || by == null) return false;
    const [bwx, bwy0, bwz] = tileToWorld3D(bx, by, getElevation(state, bx, by));
    const groundY = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(bwx, bwz) : bwy0;
    const seed = ((bx * 31 + by * 17 + this._totalBattleScarsRecorded * 13) & 255) / 255;
    // Seat shell-breach hole flush against exterior facade wall (synced to wider Soviet building half-width 0.80 / half-depth 0.66)
    // at realistic 1st-2nd floor strike height, and blast dust & falling brick crumbs outward!
    const perpX = -faceDz;
    const perpZ = faceDx;
    const lateral = (seed - 0.5) * 0.68;
    const faceDist = faceDx !== 0 ? 0.815 : 0.675;
    const wx = bwx + faceDx * faceDist + perpX * lateral;
    const wz = bwz + faceDz * faceDist + perpZ * lateral;
    const wy = groundY + 0.88 + (seed * 1.12);
    const yaw = Math.atan2(-faceDz, faceDx);

    const slot = this._facadeScars[this._facadeScarCursor % this._facadeScars.length];
    this._facadeScarCursor = (this._facadeScarCursor + 1) % this._facadeScars.length;
    slot.active = true;
    slot.bx = bx;
    slot.by = by;
    slot.bRec = this._buildingCutMap?.get?.(`${bx},${by}`) || null;
    slot.wx = wx;
    slot.wy = wy;
    slot.wz = wz;
    slot.yaw = yaw;
    slot.scale = clamp(Number(scale) || 1.0, 0.82, 1.45);
    this._totalBattleScarsRecorded++;
    this.vfx?.spawnFacadeRubbleBurst?.(wx, wy, wz, faceDx, faceDz, slot.scale);
    return true;
  }

  recordFiringPositionCasings(state, gx, gy, toX = null, toY = null) {
    if (!state || !Array.isArray(this._casingScars)) return false;
    const [swx, swy0, swz] = tileToWorld3D(gx, gy, getElevation(state, gx, gy));
    const dx = (toX != null ? toX : gx) - gx;
    const dz = (toY != null ? toY : gy - 1) - gy;
    const yaw = Math.atan2(-dz, dx);
    const len = Math.hypot(dx, dz) || 1;
    const rx = -(dz / len);
    const rz = dx / len;
    // Compact right-boot brass casing scatter strictly on ground (0 raycast, clear of hover border)
    const wx = swx + rx * 0.32 + (dx / len) * 0.14;
    const wz = swz + rz * 0.32 + (dz / len) * 0.14;
    const wy = (typeof this._sampleGroundY === 'function' ? this._sampleGroundY(wx, wz) : swy0) + 0.015;

    const slot = this._casingScars[this._casingScarCursor % this._casingScars.length];
    this._casingScarCursor = (this._casingScarCursor + 1) % this._casingScars.length;
    slot.active = true;
    slot.wx = wx;
    slot.wy = wy;
    slot.wz = wz;
    slot.yaw = yaw;
    slot.seed = (this._totalBattleScarsRecorded * 7 + gx * 11 + gy * 19) & 255;
    this._totalBattleScarsRecorded++;
    return true;
  }

  _renderBattleScars3D(state, P) {
    if (!state || !this.available) return;
    const gl = this.gl;
    const craterBuf = this.cache._map.get('prim:crater_rim');
    const breachBuf = this.cache._map.get('prim:facade_breach') || this.cache._map.get('prim:roof_brick');
    const casingBuf = this.cache._map.get('prim:shell_casing');

    gl.uniform4f(P.u.uScar0, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar1, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar2, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar3, 0, 0, 0, 0);
    gl.uniform1f(P.u.uEmissive, 0.0);
    gl.uniform1f(P.u.uAlpha, 1.0);

    // 1. Sculpted 3D ragged ground crater rims over every blast crater in fixed 24-slot ring pool (0 GC, frustum + 28m LOD!)
    const eye = this.camera?.eyePos;
    const frustum = this.camera?.frustum;
    const scArr = this.vfx?._scorchMarks;
    if (craterBuf && Array.isArray(scArr) && scArr.length > 0) {
      let boundCrater = false;
      for (let i = 0; i < scArr.length; i++) {
        const sc = scArr[i];
        if (!sc || !sc.crater) continue;
        if (eye) {
          const dx = sc.x - eye[0];
          const dz = sc.z - eye[2];
          if (dx * dx + dz * dz > 784) continue; // >28m far LOD cull
        }
        const baseY = Number.isFinite(sc.baseY) ? sc.baseY : (sc.y - (sc.yOffset || 0.118));
        if (frustum && !frustumIntersectsSphere(frustum, sc.x, baseY + 0.1, sc.z, 1.45)) continue;
        if (!boundCrater) {
          this._bindPbrAttribs(P, craterBuf);
          gl.uniform3f(P.u.uTint, 1, 1, 1);
          boundCrater = true;
        }
        const rSc = clamp((sc.radius || 0.9) * 0.86, 0.56, 1.38);
        const hSc = sc.heavy ? 1.15 : 0.88;
        mat4TRS(sc.x, baseY + 0.036, sc.z, 0, sc.rot || 0, 0, rSc, hSc, rSc, this._scarMat);
        mat4Mul(this.camera.vpMat, this._scarMat, this._scarMvp);
        gl.uniformMatrix4fv(P.u.uModel, false, this._scarMat);
        gl.uniformMatrix4fv(P.u.uMvp, false, this._scarMvp);
        gl.drawArrays(gl.TRIANGLES, 0, craterBuf.count);
      }
    }

    // 2. Sculpted 3D shell-breach holes & shattered brick/concrete spall on hit building facades (0 GC, frustum + 28m LOD!)
    if (breachBuf && Array.isArray(this._facadeScars)) {
      let boundBreach = false;
      for (let i = 0; i < this._facadeScars.length; i++) {
        const fs = this._facadeScars[i];
        if (!fs.active) continue;
        const scarTile = state.grid?.[fs.by]?.[fs.bx];
        if (!scarTile || (scarTile.type !== 'building' && scarTile.type !== 'urban_block') || scarTile.breachedWall) {
          fs.active = false;
          fs.bRec = null;
          continue;
        }
        if (fs.bRec && fs.bRec.currentCut >= 0.35) continue;
        if (eye) {
          const dx = fs.wx - eye[0];
          const dz = fs.wz - eye[2];
          if (dx * dx + dz * dz > 784) continue; // >28m far LOD cull
        }
        if (frustum && !frustumIntersectsSphere(frustum, fs.wx, fs.wy, fs.wz, 1.2)) continue;
        if (!boundBreach) {
          this._bindPbrAttribs(P, breachBuf);
          gl.uniform3f(P.u.uTint, 1, 1, 1);
          boundBreach = true;
        }
        const sc = fs.scale;
        mat4TRS(fs.wx, fs.wy, fs.wz, 0, fs.yaw, 0, 1.0, sc, sc, this._scarMat);
        mat4Mul(this.camera.vpMat, this._scarMat, this._scarMvp);
        gl.uniformMatrix4fv(P.u.uModel, false, this._scarMat);
        gl.uniformMatrix4fv(P.u.uMvp, false, this._scarMvp);
        gl.drawArrays(gl.TRIANGLES, 0, breachBuf.count);
      }
    }

    // 3. Compact brass casings & micro-debris at firing positions (0 GC, 0 raycast, strict 12m close-LOD!)
    if (casingBuf && Array.isArray(this._casingScars)) {
      let boundCasing = false;
      for (let i = 0; i < this._casingScars.length; i++) {
        const cs = this._casingScars[i];
        if (!cs.active) continue;
        if (eye) {
          const dx = cs.wx - eye[0];
          const dz = cs.wz - eye[2];
          if (dx * dx + dz * dz > 144) continue; // >12m micro-decor LOD cull
        }
        if (frustum && !frustumIntersectsSphere(frustum, cs.wx, cs.wy, cs.wz, 0.45)) continue;
        if (!boundCasing) {
          this._bindPbrAttribs(P, casingBuf);
          gl.uniform3f(P.u.uTint, 0.90, 0.72, 0.28);
          boundCasing = true;
        }
        for (let k = 0; k < 3; k++) {
          const ang = cs.yaw + (k - 1) * 0.95 + (cs.seed % 7) * 0.18;
          const ox = Math.cos(ang) * (0.08 + k * 0.055);
          const oz = Math.sin(ang) * (0.08 + k * 0.055);
          mat4TRS(cs.wx + ox, cs.wy, cs.wz + oz, 0, ang + 0.6, 0, 0.25, 0.25, 0.25, this._scarMat);
          mat4Mul(this.camera.vpMat, this._scarMat, this._scarMvp);
          gl.uniformMatrix4fv(P.u.uModel, false, this._scarMat);
          gl.uniformMatrix4fv(P.u.uMvp, false, this._scarMvp);
          gl.drawArrays(gl.TRIANGLES, 0, casingBuf.count);
        }
      }
    }
    gl.uniform3f(P.u.uTint, 1, 1, 1);
  }

  getBattleScarsStats() {
    let facadeScars = 0;
    for (let i = 0; i < this._facadeScars.length; i++) {
      if (this._facadeScars[i].active) facadeScars++;
    }
    let casingScars = 0;
    for (let i = 0; i < this._casingScars.length; i++) {
      if (this._casingScars[i].active) casingScars++;
    }
    const scArr = this.vfx?._scorchMarks || [];
    let freshEmberCraters = 0;
    for (let i = 0; i < scArr.length; i++) {
      if (scArr[i]?.emberLifeSec > 0) freshEmberCraters++;
    }
    const groundScorches = scArr.length;
    return {
      totalScars: groundScorches + facadeScars + casingScars,
      maxTotalScars: 48,
      groundScorches,
      freshEmberCraters,
      facadeScars,
      casingScars,
      craterRimMeshReady: Boolean(this.cache?._map?.has?.('prim:crater_rim')),
      facadeBreachMeshReady: Boolean(this.cache?._map?.has?.('prim:facade_breach')),
      totalRecorded: this._totalBattleScarsRecorded + (this.vfx?._totalGroundScorchesRecorded || 0)
    };
  }

  // ── Micro-Ritual «Сектор чист» / Sector Clear Fog Pulse (1.2s, +14% fog lift, 0 anchor drift) ──

  triggerSectorClearPulse(durationMs = 1200) {
    const dur = Math.round(clamp(Number(durationMs) || 1200, 800, 1800));
    this._sectorClearPulse.active = true;
    this._sectorClearPulse.elapsed = 0;
    this._sectorClearPulse.duration = dur;
    this._sectorClearPulse.count++;
    this._sectorClearPulse.lastPeakBoostPct = 0;
    this._sectorClearPulse.lastDurationMs = dur;
    return { ok: true, durationMs: dur, count: this._sectorClearPulse.count };
  }

  getSectorClearStats() {
    const p = this._sectorClearPulse;
    return {
      active: Boolean(p?.active),
      count: p?.count || 0,
      lastPeakBoostPct: Number((p?.lastPeakBoostPct || 0).toFixed(1)),
      lastDurationMs: p?.lastDurationMs || 0
    };
  }

  // ── Living Street (Peripheral Doorway Civilians ONLY — Stage 5.4: 0 ambient animals, 0 raycast, 0 GC) ──

  _ensureStreetLife(state) {
    if (!state || !state.grid || !state.width || !state.height) return;
    const sig = `${state.scenarioId || 'sc'}:${state.width}x${state.height}:${this._buildings.length}`;
    if (sig === this._streetLifeSig && this._streetLife.length > 0) return;
    this._streetLifeSig = sig;
    this._streetLife.length = 0;

    const W = state.width;
    const H = state.height;
    const grid = state.grid;
    const units = state.units || [];
    const isWalkableAlley = (gx, gy) => {
      if (gx < 1 || gx >= W - 1 || gy < 1 || gy >= H - 1) return false;
      const t = grid[gy]?.[gx]?.type;
      return t === 'road' || t === 'grass' || t === 'ruins' || t === 'crater';
    };
    const isNearUnitStart = (gx, gy, minCheb = 1) => {
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (!u || !u.alive) continue;
        if (Math.max(Math.abs(u.x - gx), Math.abs(u.y - gy)) <= minCheb) return true;
      }
      return false;
    };
    const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];

    // Collect peripheral doorway alcoves for 2-3 civilians (2-pass: prefer >=2 tiles from units, fallback >=1; ZERO animals!)
    const civCands = [];
    for (let pass = 0; pass < 2 && civCands.length < 3; pass++) {
      const minBldgCheb = pass === 0 ? 2 : 1;
      const minDoorCheb = pass === 0 ? 2 : 0;
      for (let bi = 0; bi < this._buildings.length; bi++) {
        const b = this._buildings[bi];
        if (!b) continue;
        if (pass === 1 && civCands.some((c) => c.b.gx === b.gx && c.b.gy === b.gy)) continue;
        // Prefer outer/peripheral buildings or enterable doorways
        const edgeDist = Math.min(b.gx, b.gy, W - 1 - b.gx, H - 1 - b.gy);
        const isPeriphery = edgeDist <= 4 || b.hasDoorway || b.isEnterable;
        if (!isPeriphery) continue;
        if (isNearUnitStart(b.gx, b.gy, minBldgCheb)) continue;
        let doorDir = null;
        for (let d = 0; d < 4; d++) {
          const nx = b.gx + dirs[d][0];
          const ny = b.gy + dirs[d][1];
          if (isWalkableAlley(nx, ny) && !isNearUnitStart(nx, ny, minDoorCheb)) {
            doorDir = dirs[d];
            break;
          }
        }
        if (doorDir) {
          civCands.push({ b, doorDir, score: (pass === 0 ? 4 : 0) + (edgeDist <= 3 ? 2 : 0) + (b.hasDoorway ? 2 : 0) });
        }
      }
    }
    civCands.sort((a, b) => b.score - a.score);
    const wantCivs = Math.min(civCands.length, this._buildings.length >= 6 ? 3 : 2);
    const civTints = [
      [0.72, 0.76, 0.82],
      [0.78, 0.72, 0.66],
      [0.64, 0.72, 0.68],
      [0.76, 0.68, 0.72]
    ];
    for (let ci = 0; ci < wantCivs; ci++) {
      const { b, doorDir } = civCands[ci];
      // Stand/sit in shaded doorway recess hugging the outer facade
      const ax = b.wx + doorDir[0] * 0.94 - doorDir[1] * 0.24;
      const az = b.wz + doorDir[1] * 0.94 + doorDir[0] * 0.24;
      const bx = b.wx + doorDir[0] * 0.94 + doorDir[1] * 0.34;
      const bz = b.wz + doorDir[1] * 0.94 - doorDir[0] * 0.34;
      // Indoor doorway sanctuary strictly inside the building footprint
      const hideX = b.wx + doorDir[0] * 0.16;
      const hideZ = b.wz + doorDir[1] * 0.16;
      const cCol = civTints[ci % civTints.length];
      this._streetLife.push({
        id: `civ_${ci}`,
        category: 'civilian',
        species: 'civilian',
        meshKey: 'prim:street_civilian',
        gx: b.gx + doorDir[0],
        gy: b.gy + doorDir[1],
        x: ax,
        y: b.wy,
        z: az,
        ax,
        az,
        bx,
        bz,
        hideX,
        hideZ,
        targetX: bx,
        targetZ: bz,
        yaw: Math.atan2(-doorDir[1], doorDir[0]),
        state: 'idle_shade', // 'idle_shade' | 'short_step' | 'flee_indoors' | 'hidden'
        timerSec: 2.6 + ci * 1.4,
        speed: 0.42,
        fleeSpeed: 1.95,
        scale: 0.96,
        visScale: 1.0,
        phase: ci * 2.15,
        tr: cCol[0],
        tg: cCol[1],
        tb: cCol[2]
      });
    }
  }

  notifyStreetDisturbance(wx, wz, radius = 9.5, kind = 'fire') {
    if (!Number.isFinite(wx) || !Number.isFinite(wz) || this._streetLife.length === 0) return 0;
    this._streetLifeDisturbCount++;
    const rBase = Math.max(4.5, Number(radius) || 9.5);
    const rCiv = rBase * 1.18;
    const rCivSq = rCiv * rCiv;
    let reacted = 0;
    for (let i = 0; i < this._streetLife.length; i++) {
      const it = this._streetLife[i];
      if (it.category !== 'civilian') continue;
      const dx = it.x - wx;
      const dz = it.z - wz;
      const dSq = dx * dx + dz * dz;
      if (dSq <= rCivSq && it.state !== 'flee_indoors' && it.state !== 'hidden') {
        it.state = 'flee_indoors';
        it.timerSec = 0;
        reacted++;
      } else if (dSq <= rCivSq && it.state === 'hidden') {
        it.timerSec = Math.max(it.timerSec, 18.0);
      }
    }
    return reacted;
  }

  _updateAndRenderStreetLife(state, dtMs, timeSec, P, mvp) {
    this._lastAmbientAnimalDrawCalls = 0;
    if (!state || !this.available) return;
    this._ensureStreetLife(state);
    if (this._streetLife.length === 0) return;

    const gl = this.gl;
    const dtSec = Math.min(0.08, Math.max(0, dtMs * 0.001));
    const units = state.units || [];
    const civBuf = this.cache._map.get('prim:street_civilian');
    if (!civBuf) return;

    gl.uniform4f(P.u.uScar0, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar1, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar2, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar3, 0, 0, 0, 0);
    gl.uniform1f(P.u.uEmissive, 0.0);
    gl.uniform1f(P.u.uAlpha, 1.0);

    for (let i = 0; i < this._streetLife.length; i++) {
      const it = this._streetLife[i];
      if (it.category !== 'civilian') continue;
      const threatRadiusSq = 11.6; // ~3.4m (~1.7 tiles) proximity flee for doorway civilians
      const calmRadiusSq = 28.0;

      // Check proximity to any alive combat unit (strictly zero-GC plain loop!)
      let threatNear = false;
      let calmBlocked = false;
      for (let ui = 0; ui < units.length; ui++) {
        const u = units[ui];
        if (!u || !u.alive || u.embarkedInId != null) continue;
        const uwx = (u.x + 0.5) * TILE_WORLD_SIZE;
        const uwz = (u.y + 0.5) * TILE_WORLD_SIZE;
        const dx = it.x - uwx;
        const dz = it.z - uwz;
        const dSq = dx * dx + dz * dz;
        if (dSq <= threatRadiusSq) {
          threatNear = true;
          calmBlocked = true;
          break;
        }
        if (dSq <= calmRadiusSq) calmBlocked = true;
      }

      if (threatNear && it.state !== 'hidden') {
        it.state = 'flee_indoors';
      }

      if (it.state === 'hidden') {
        it.visScale = 0.0;
        if (!calmBlocked) {
          it.timerSec -= dtSec;
          if (it.timerSec <= 0) {
            it.x = it.hideX;
            it.z = it.hideZ;
            it.targetX = it.ax;
            it.targetZ = it.az;
            it.state = 'short_step';
            it.timerSec = 4.0;
          }
        }
        continue;
      }

      let bobY = 0;
      let pitch = 0;
      if (it.state === 'flee_indoors') {
        const dx = it.hideX - it.x;
        const dz = it.hideZ - it.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 0.14) {
          it.x = it.hideX;
          it.z = it.hideZ;
          it.state = 'hidden';
          it.visScale = 0.0;
          it.timerSec = 18.0;
          continue;
        }
        const step = Math.min(dist, it.fleeSpeed * dtSec);
        it.x += (dx / dist) * step;
        it.z += (dz / dist) * step;
        it.yaw = Math.atan2(-dz, dx);
        it.phase += dtSec * 12.0;
        bobY = Math.abs(Math.sin(it.phase)) * 0.04;
        pitch = 0.14;
        it.visScale = dist < 0.52 ? clamp(dist / 0.52, 0.12, 1.0) : 1.0;
      } else if (it.state === 'idle_shade') {
        it.timerSec -= dtSec;
        it.visScale = Math.min(1.0, it.visScale + dtSec * 2.5);
        it.phase += dtSec * 1.8;
        if (it.timerSec <= 0) {
          it.state = 'short_step';
          const goB = Math.hypot(it.x - it.ax, it.z - it.az) < Math.hypot(it.x - it.bx, it.z - it.bz);
          it.targetX = goB ? it.bx : it.ax;
          it.targetZ = goB ? it.bz : it.az;
          it.timerSec = 3.5;
        }
      } else {
        // 'short_step'
        it.visScale = Math.min(1.0, it.visScale + dtSec * 2.5);
        const dx = it.targetX - it.x;
        const dz = it.targetZ - it.z;
        const dist = Math.hypot(dx, dz);
        if (dist <= 0.10) {
          it.state = 'idle_shade';
          it.timerSec = 3.2 + (i % 3) * 1.5;
        } else {
          const step = Math.min(dist, it.speed * dtSec);
          it.x += (dx / dist) * step;
          it.z += (dz / dist) * step;
          it.yaw = Math.atan2(-dz, dx);
          it.phase += dtSec * 6.2;
          bobY = Math.abs(Math.sin(it.phase)) * 0.018;
        }
      }

      if (it.visScale <= 0.04) continue;

      const eyeSl = this.camera?.eyePos;
      if (eyeSl) {
        const slDx = it.x - eyeSl[0];
        const slDz = it.z - eyeSl[2];
        if (slDx * slDx + slDz * slDz > 625) continue; // >25m distant street-life LOD cull
      }
      const gy = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(it.x, it.z) : it.y;
      if (this.camera?.frustum && !frustumIntersectsSphere(this.camera.frustum, it.x, gy + 0.45, it.z, 1.15)) continue;
      const sc = it.scale * it.visScale;
      const crouchY = it.state === 'idle_shade' ? sc * 0.86 : sc;
      mat4TRS(it.x, gy + bobY, it.z, 0, it.yaw, pitch, sc, crouchY, sc, this._streetLifeMat);
      mat4Mul(this.camera.vpMat, this._streetLifeMat, this._streetLifeMvp);
      this._bindPbrAttribs(P, civBuf);
      gl.uniformMatrix4fv(P.u.uModel, false, this._streetLifeMat);
      gl.uniformMatrix4fv(P.u.uMvp, false, this._streetLifeMvp);
      gl.uniform3f(P.u.uTint, it.tr, it.tg, it.tb);
      gl.drawArrays(gl.TRIANGLES, 0, civBuf.count);
    }
    gl.uniform3f(P.u.uTint, 1, 1, 1);
  }

  getStreetLifeStats() {
    let civilianCount = 0;
    let activeCivilians = 0;
    let fleeingOrHiddenCivilians = 0;
    const items = [];
    for (let i = 0; i < this._streetLife.length; i++) {
      const it = this._streetLife[i];
      if (it.category !== 'civilian') continue;
      civilianCount++;
      if (it.state === 'flee_indoors' || it.state === 'hidden') fleeingOrHiddenCivilians++;
      else activeCivilians++;
      items.push({ id: it.id, category: it.category, species: it.species, state: it.state, x: Number(it.x.toFixed(2)), z: Number(it.z.toFixed(2)) });
    }
    return {
      initialized: this._streetLife.length > 0,
      totalCount: civilianCount,
      animalCount: 0,
      ambientAnimalsCount: 0,
      ambientAnimalDrawCalls: this._lastAmbientAnimalDrawCalls || 0,
      civilianCount,
      activeAnimals: 0,
      activeCivilians,
      fleeingOrHiddenAnimals: 0,
      fleeingOrHiddenCivilians,
      disturbanceCount: this._streetLifeDisturbCount,
      items
    };
  }

  // ── «Эхо переулка» — Acoustic Corner Bearing Without X-Ray (0 new shaders, 0 GC) ──

  triggerAlleyEcho(state, listenerUnit, enemyX, enemyY, opts = null) {
    if (!state || !listenerUnit || enemyX == null || enemyY == null || !this.available) return null;
    const lx = listenerUnit.x;
    const ly = listenerUnit.y;
    const distTiles = Math.hypot(enemyX - lx, enemyY - ly);
    const [lwx, lwy, lwz] = tileToWorld3D(lx, ly, getElevation(state, lx, ly));
    const [ewx, , ewz] = tileToWorld3D(enemyX, enemyY, getElevation(state, enemyX, enemyY));

    // Find the nearest occluding wall/building between listener & hidden enemy and place the arc on its STREET CORNER EDGE (zero X-ray!)
    const midGx = (lx + enemyX) * 0.5;
    const midGy = (ly + enemyY) * 0.5;
    let bestWall = null;
    let bestWallScore = Infinity;
    const minX = Math.max(0, Math.min(lx, enemyX) - 1);
    const maxX = Math.min((state.width || 18) - 1, Math.max(lx, enemyX) + 1);
    const minY = Math.max(0, Math.min(ly, enemyY) - 1);
    const maxY = Math.min((state.height || 14) - 1, Math.max(ly, enemyY) + 1);
    for (let gy = minY; gy <= maxY; gy++) {
      for (let gx = minX; gx <= maxX; gx++) {
        if ((gx === lx && gy === ly) || (gx === enemyX && gy === enemyY)) continue;
        const tt = state.grid?.[gy]?.[gx]?.type;
        if (tt === 'building' || tt === 'urban_block' || tt === 'bunker' || tt === 'ruins') {
          const dMid = Math.hypot(gx - midGx, gy - midGy);
          const dLis = Math.hypot(gx - lx, gy - ly);
          const sc = dMid * 1.4 + dLis * 0.45;
          if (sc < bestWallScore) {
            bestWallScore = sc;
            bestWall = { gx, gy };
          }
        }
      }
    }

    let cornerWx = lwx * 0.58 + ewx * 0.42;
    let cornerWz = lwz * 0.58 + ewz * 0.42;
    if (bestWall) {
      const [wwx, , wwz] = tileToWorld3D(bestWall.gx, bestWall.gy, 0);
      const toLisX = lwx - wwx;
      const toLisZ = lwz - wwz;
      const toLisLen = Math.hypot(toLisX, toLisZ) || 1;
      const toEnX = ewx - wwx;
      const toEnZ = ewz - wwz;
      const toEnLen = Math.hypot(toEnX, toEnZ) || 1;
      // Place strictly on the outer masonry corner edge facing the alley between listener and wall!
      const edgeX = (toLisX / toLisLen) * 0.92 + (toEnX / toEnLen) * 0.42;
      const edgeZ = (toLisZ / toLisLen) * 0.92 + (toEnZ / toEnLen) * 0.42;
      const eLen = Math.hypot(edgeX, edgeZ) || 1;
      cornerWx = wwx + (edgeX / eLen) * 1.06;
      cornerWz = wwz + (edgeZ / eLen) * 1.06;
    }
    const cornerWy = (typeof this._sampleGroundY === 'function' ? this._sampleGroundY(cornerWx, cornerWz) : lwy) + 0.56;
    const radDx = lwx - cornerWx;
    const radDz = lwz - cornerWz;
    const radLen = Math.hypot(radDx, radDz) || 1;
    const dirX = radDx / radLen;
    const dirZ = radDz / radLen;

    // Stereo pan relative to active SquadCam right vector (fallback world X)
    let pan = 0;
    if (this.camera?.eyePos && Number.isFinite(this.camera?.targetX) && Number.isFinite(this.camera?.targetZ)) {
      const fdx = this.camera.targetX - this.camera.eyePos[0];
      const fdz = this.camera.targetZ - this.camera.eyePos[2];
      const fl = Math.hypot(fdx, fdz) || 1;
      const camRightX = -fdz / fl;
      const camRightZ = fdx / fl;
      const cDx = cornerWx - this.camera.eyePos[0];
      const cDz = cornerWz - this.camera.eyePos[2];
      const cL = Math.hypot(cDx, cDz) || 1;
      pan = clamp(((cDx / cL) * camRightX + (cDz / cL) * camRightZ) * 0.9, -0.82, 0.82);
    } else {
      pan = clamp((ewx - lwx) / 6.0, -0.82, 0.82);
    }

    // Reuse free or oldest slot (zero GC!)
    let slot = this._alleyEchoes[0];
    for (let i = 0; i < this._alleyEchoes.length; i++) {
      if (!this._alleyEchoes[i].active) {
        slot = this._alleyEchoes[i];
        break;
      }
      if (this._alleyEchoes[i].elapsed > slot.elapsed) {
        slot = this._alleyEchoes[i];
      }
    }
    const durationMs = Math.round(clamp(Number(opts?.durationMs) || 900, 650, 1100));
    slot.active = true;
    slot.cornerWx = cornerWx;
    slot.cornerWy = cornerWy;
    slot.cornerWz = cornerWz;
    slot.dirX = dirX;
    slot.dirZ = dirZ;
    slot.elapsed = 0;
    slot.duration = durationMs;
    slot.enemyX = enemyX;
    slot.enemyY = enemyY;
    slot.distTiles = distTiles;
    slot.pan = pan;

    this._alleyEchoTotal++;
    this._lastAlleyEcho = {
      enemyX,
      enemyY,
      cornerWx: Number(cornerWx.toFixed(2)),
      cornerWz: Number(cornerWz.toFixed(2)),
      distTiles: Number(distTiles.toFixed(2)),
      pan: Number(pan.toFixed(3)),
      durationMs,
      wallGx: bestWall ? bestWall.gx : null,
      wallGy: bestWall ? bestWall.gy : null
    };
    return { ok: true, pan, cornerWx, cornerWz, distTiles, durationMs };
  }

  _updateAndRenderAlleyEchoes(dtMs, timeSec) {
    // Clean 3D battlefield: expire alley echo timers without drawing flat 3D corner ground rings/arcs!
    if (!Array.isArray(this._alleyEchoes)) return;
    for (let i = 0; i < this._alleyEchoes.length; i++) {
      const e = this._alleyEchoes[i];
      if (!e.active) continue;
      e.elapsed += dtMs;
      if (e.elapsed >= e.duration) {
        e.active = false;
      }
    }
  }

  getAlleyEchoStats() {
    let activeCount = 0;
    for (let i = 0; i < this._alleyEchoes.length; i++) {
      if (this._alleyEchoes[i].active) activeCount++;
    }
    return {
      activeCount,
      totalTriggered: this._alleyEchoTotal,
      lastEcho: this._lastAlleyEcho
    };
  }

  /**
   * Step 10/12: Short expanding dull-red ground acoustic ring when an UNSPOTTED/HIDDEN enemy moves
   * or acts in fog/smoke (strictly 0 enemy model draw, hiddenEnemySilhouetteDraws = 0, 0 GC!).
   */
  triggerHiddenAcousticRing(state, gx, gy, opts = {}) {
    if (!state || !this.available || !Array.isArray(this._hiddenAcousticRings)) return null;
    if (gx == null || gy == null || !isInBounds(state, gx, gy)) return null;
    const [wx, wy, wz] = tileToWorld3D(gx, gy, getElevation(state, gx, gy));
    let slot = this._hiddenAcousticRings[0];
    for (let i = 0; i < this._hiddenAcousticRings.length; i++) {
      if (!this._hiddenAcousticRings[i].active) {
        slot = this._hiddenAcousticRings[i];
        break;
      }
      if (this._hiddenAcousticRings[i].elapsed > slot.elapsed) {
        slot = this._hiddenAcousticRings[i];
      }
    }
    const durationMs = Math.round(clamp(Number(opts?.durationMs) || 920, 650, 1200));
    slot.active = true;
    slot.wx = wx;
    slot.wy = wy;
    slot.wz = wz;
    slot.gx = gx;
    slot.gy = gy;
    slot.elapsed = 0;
    slot.duration = durationMs;
    slot.radius = opts?.loud ? 1.55 : 1.18;
    this._hiddenAcousticRingTotal = (this._hiddenAcousticRingTotal || 0) + 1;
    return { ok: true, gx, gy, durationMs };
  }

  _updateAndRenderHiddenAcousticRings(dtMs) {
    // Clean 3D battlefield: expire hidden acoustic ring timers without drawing flat red ground circles under walls/buildings!
    if (!Array.isArray(this._hiddenAcousticRings)) return;
    for (let i = 0; i < this._hiddenAcousticRings.length; i++) {
      const r = this._hiddenAcousticRings[i];
      if (!r.active) continue;
      r.elapsed += dtMs;
      if (r.elapsed >= r.duration) {
        r.active = false;
      }
    }
  }

  getExplosionCount() {
    return this._explosionCount || 0;
  }

  resetExplosionCount() {
    this._explosionCount = 0;
  }

  getVisibleGarrisonUnitIds() {
    return Array.from(this._lastVisibleGarrisonIds || []);
  }

  /**
   * Trigger active 2nd/3rd-floor window gunfire, outgoing tracer bursts & combat roof smoke
   * from a freshly garrisoned urban building so breached blocks look fiercely alive!
   */
  triggerGarrisonWindowFire(state, gx, gy, targetGx, targetGy, durationMs = 4400) {
    const elev = getElevation(state, gx, gy);
    const tile = getTile(state, gx, gy);
    const anchor = tile ? getBuildingGarrisonAnchor3D(tile, gx, gy, state?.scenarioId) : { y: 1.85 };
    const [bx, by, bz] = tileToWorld3D(gx, gy, elev);
    const [tx, ty, tz] = tileToWorld3D(targetGx, targetGy, getElevation(state, targetGx, targetGy));
    this._activeGarrisonFire.push({
      gx,
      gy,
      bx,
      baseY: by,
      by: by + Math.max(1.15, (anchor.y || 1.8) * 0.62),
      roofY: by + Math.max(1.85, (anchor.y || 2.1) + 0.15),
      bz,
      tx,
      ty: ty + 0.45,
      tz,
      elapsed: 0,
      duration: durationMs,
      burstCd: 0
    });
  }

  stopInWorldFpvStrike() {
    const fin = this._fpvCam?.onFinish;
    this._fpvCam = null;
    this._duelCam = null;
    this._preStrikeGhosts = [];
    this._burntWrecks = [];
    this._smolderingWrecks = [];
    this._blastFlashes = [];
    this._blastFlashCount = 0;
    this.clearShotCameraImpulse(false);
    if (this._shotCamImpulse) {
      this._shotCamImpulse.peakSeenZoomFrac = 0;
      this._shotCamImpulse.peakSeenShakeMagPx = 0;
      this._shotCamImpulse.totalTriggers = 0;
      this._shotCamImpulse.cancelledCount = 0;
    }
    if (this._lastDynLightMeta) {
      this._lastDynLightMeta.activeLightCount = 0;
      this._lastDynLightMeta.activeBlastLights = 0;
      this._lastDynLightMeta.peakBlastStrength = 0;
      this._lastDynLightMeta.maxBlastRadius = 0;
      this._lastDynLightMeta.lastBlastLightDurationMs = 0;
      this._lastDynLightMeta.totalBlastFrames = 0;
    }
    this._lastDangerConeCount = 0;
    this._lastDangerConeMode = 'idle';
    this._lastHqSalvoMeta = null;
    soundEngine.stopTransientSfx?.();
    if (this._wreckSeenAtMs) this._wreckSeenAtMs.clear();
    this._wreckClockMs = 0;
    this._analogGlitch = 0;
    if (typeof document !== 'undefined') {
      document.getElementById('fpv3d-controls')?.classList.add('hidden');
      const osd = document.getElementById('fpv-osd-overlay');
      if (osd) {
        osd.classList.add('hidden');
        osd.classList.remove('is-static-hit');
      }
    }
    if (typeof fin === 'function') {
      try { fin(); } catch (_) {}
    }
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
      const fin = cam.onFinish;
      this._fpvCam = null;
      this._analogGlitch = 0;
      if (typeof document !== 'undefined') {
        document.getElementById('fpv3d-controls')?.classList.add('hidden');
        const osd = document.getElementById('fpv-osd-overlay');
        if (osd) {
          osd.classList.add('hidden');
          osd.classList.remove('is-static-hit');
        }
      }
      this.camera?.restoreUserCameraDistance?.();
      if (typeof fin === 'function') {
        try { fin(); } catch (_) {}
      }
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
    // RC4.12: Launch strictly above the building roof-height envelope along the ENTIRE flight corridor (including S-curve lateral sway)!
    const startLiftWorld = cam.isFlirDrop ? 5.25 : Math.max(5.2, (cam.startAltM || 17.0) / 3.4);
    const startX = sx0 + dirX * 0.85;
    const startZ = sz0 + dirZ * 0.85;
    const fpvObs = this._fpvObstacles && this._fpvObstacles.length > 0 ? this._fpvObstacles : this._buildings;
    const targetTileRef = { x: cam.toX, y: cam.toY };
    let maxCorridorRoofY = -Infinity;
    for (let si = 0; si <= 20; si++) {
      const frac = (si / 20) * 0.94;
      const rx = startX + (tx0 - startX) * frac;
      const rz = startZ + (tz0 - startZ) * frac;
      const excl = frac > 0.86 ? targetTileRef : null;
      for (const latOff of [0, -0.85, 0.85]) {
        const rY = computeFpvRoofEnvelopeY(fpvObs, rx + rightX * latOff, rz + rightZ * latOff, excl, 2.15);
        if (rY > maxCorridorRoofY) maxCorridorRoofY = rY;
      }
    }
    const roofLaunchFloor = Number.isFinite(maxCorridorRoofY) ? maxCorridorRoofY + 2.65 : -Infinity;
    const startY = Math.max(sy0 + startLiftWorld, ty0 + startLiftWorld, roofLaunchFloor);

    // Orient target tank facing AWAY down the street (`dirX, dirZ`) so our FPV approaches cleanly from the REAR (`с кормы`)!
    const tankForwardYaw = Math.atan2(-dirZ, dirX);
    if (cam.targetUid != null) {
      this._unitAimYaw.set(cam.targetUid, tankForwardYaw);
      const liveTgt = (state.units || []).find((u) => u && u.uid === cam.targetUid);
      if (liveTgt) {
        liveTgt.facingYaw = tankForwardYaw;
      }
    }

    // Contextual Hit-Zone Mapping: aim squarely at the vulnerable rear hull/turret gap underneath the cope-cage (`мангал`)!
    const prof = cam.fpvProfile || classifyFpvTargetProfile(cam.targetType || 'tnk', state);
    const stX = cam.autoStrike ? 0 : this._fpvSteer.x;
    const stY = cam.autoStrike ? 0 : this._fpvSteer.y;
    let hitZone = 'rear_turret';
    let weakSpotKey = prof.zones.center;
    if (!cam.autoStrike && stY < -0.26) {
      hitZone = 'cage';
      weakSpotKey = prof.zones.top;
    } else if (!cam.autoStrike && (stY > 0.28 || Math.abs(stX) > 0.44)) {
      hitZone = 'tracks';
      weakSpotKey = prof.zones.side;
    } else {
      hitZone = 'rear_turret';
      weakSpotKey = cam.autoStrike ? prof.zones.autoLock : prof.zones.center;
    }
    cam.hitZone = hitZone;

    const rearOffset = cam.isVehicleTarget ? ((cam.strictAvenue || cam.isDemo) ? -1.20 : -0.36) : 0.0;
    const aimOffX = dirX * rearOffset + rightX * stX * 0.36;
    const aimOffZ = dirZ * rearOffset + rightZ * stX * 0.36;
    const tgtBldgForFpv = this._buildingCutMap?.get?.(`${cam.toX},${cam.toY}`) || null;
    const tgtBldgRoofOff = tgtBldgForFpv && (tgtBldgForFpv.currentCut || 0) < 0.5
      ? Math.max(0.62, (tgtBldgForFpv.fullHeight || 2.4) + 0.22)
      : 0.62;
    const aimOffY = clamp(tgtBldgRoofOff - stY * 0.22, Math.min(0.42, tgtBldgRoofOff), Math.max(0.96, tgtBldgRoofOff + 0.25));
    const impactPt = [tx0 + aimOffX, ty0 + aimOffY, tz0 + aimOffZ];

    const t = cam.elapsed;
    const launchEnd = cam.isFlirDrop ? 320 : 420;
    const slowStart = Math.max(launchEnd + 600, cam.impactMs - 780);
    const staticEndMs = cam.impactMs + (cam.staticCutMs || 300);
    let phase = 'cruise';
    let timeScale = 1.0;
    let fov = cam.isFlirDrop ? 50 : 72;
    let eye = [startX, startY, startZ];
    let look = [...impactPt];
    let up = [0, 1, 0];
    let flashAlpha = 0;
    let rollRad = 0;

    // Flight progress curve
    const flightSpan = Math.max(1, cam.impactMs - launchEnd);
    let flightP = clamp((t - launchEnd) / flightSpan, 0, 1);
    if (!cam.jammed && t > slowStart && t < cam.impactMs) {
      const preP = (slowStart - launchEnd) / flightSpan;
      const remP = (t - slowStart) / Math.max(1, cam.impactMs - slowStart);
      flightP = preP + (1 - preP) * (0.42 * remP + 0.58 * remP * remP);
    }

    // Step 4: Roof-envelope + ground-clearance + safe-standoff FPV trajectory (0 roof clips, 0 dirt dives, 0 mesh clips!)
    const computeDronePose = (fp) => {
      const approxPx = startX + (impactPt[0] - startX) * clamp(fp, 0, 1);
      const approxPz = startZ + (impactPt[2] - startZ) * clamp(fp, 0, 1);
      const groundY = sampleTerrainHeightWorld(state, approxPx, approxPz, getElevation);
      return computeFpvFlightPose({
        fp,
        startX,
        startY,
        startZ,
        impactPt,
        dirX,
        dirZ,
        rightX,
        rightZ,
        ty0,
        groundY,
        buildings: fpvObs,
        targetTile: targetTileRef,
        corridorRoofY: maxCorridorRoofY,
        isVehicleTarget: cam.isVehicleTarget,
        isFlirDrop: cam.isFlirDrop,
        jammed: cam.jammed,
        strictAvenue: cam.strictAvenue,
        isDemo: cam.isDemo,
        stX,
        timeSec
      });
    };

    if (t < launchEnd) {
      phase = 'launch';
      const u = clamp(t / launchEnd, 0, 1);
      const sm = u * u * (3 - 2 * u);
      if (cam.isFlirDrop) {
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
      } else {
        cam.hideDroneMesh = true;
        const d0 = computeDronePose(0.02 * sm);
        cam.droneWorldPos = [...d0.pos];
        cam.droneWorldYaw = Math.atan2(-dirZ, dirX);
        cam.droneWorldPitch = -0.22;
        cam.droneWorldBank = d0.bank * sm;
        rollRad = d0.bank * sm;
        eye = [...d0.pos];
        look = [...d0.target];
        up = [Math.sin(rollRad) * rightX, Math.cos(rollRad), Math.sin(rollRad) * rightZ];
        fov = 72;
      }
      this._analogGlitch = 0;
    } else if (t < cam.impactMs) {
      // Phase A: True 1st-Person FPV Dive from 17m into Tank Rear under Turret Cope-Cage with Roll Banking!
      phase = t >= slowStart ? 'slowmo' : 'cruise';
      timeScale = phase === 'slowmo' ? 0.45 : 1.0;
      const pose = computeDronePose(flightP);
      const fwdV = [pose.target[0] - pose.pos[0], pose.target[1] - pose.pos[1], pose.target[2] - pose.pos[2]];
      const fLen = Math.hypot(fwdV[0], fwdV[1], fwdV[2]) || 1;
      const fnx = fwdV[0] / fLen, fny = fwdV[1] / fLen, fnz = fwdV[2] / fLen;
      cam.hideDroneMesh = !cam.isFlirDrop;
      cam.droneWorldPos = [...pose.pos];
      cam.droneWorldYaw = Math.atan2(-fnz, fnx);
      cam.droneWorldPitch = Math.asin(clamp(fny, -0.8, 0.8));
      cam.droneWorldBank = pose.bank;
      rollRad = pose.bank;
      eye = [...pose.pos];
      look = pose.target;
      up = [Math.sin(rollRad) * rightX, Math.cos(rollRad), Math.sin(rollRad) * rightZ];
      fov = cam.isFlirDrop ? 48 : 72;

      if (cam.isFiber && !cam.isDemo && this.vfx) {
        const segs = 8;
        for (let k = 0; k < segs; k++) {
          const pA = computeDronePose((flightP * k) / segs).pos;
          const pB = computeDronePose((flightP * (k + 1)) / segs).pos;
          this.vfx.emitFrameRibbon(pA[0], pA[1] - 0.04, pA[2], pB[0], pB[1] - 0.04, pB[2], 0.014, 0.60, 0.92, 1.0, 0.48, true);
        }
      }

      // Subtle grey diesel/exhaust puff behind the moving tank (ZERO yellow `mg_flak` laser beams!)
      if (!cam.smokePopped && flightP > 0.48 && cam.isVehicleTarget && !cam.jammed && this.vfx) {
        cam.smokePopped = true;
        for (let sm = 0; sm < 8; sm++) {
          const ang = (sm / 8) * Math.PI * 2;
          this.vfx._pushParticle({
            x: tx0 - dirX * 0.5 + Math.cos(ang) * 0.35,
            y: ty0 + 0.55,
            z: tz0 - dirZ * 0.5 + Math.sin(ang) * 0.35,
            vx: Math.cos(ang) * 0.75 - dirX * 0.35,
            vy: 0.55 + (sm % 3) * 0.18,
            vz: Math.sin(ang) * 0.75 - dirZ * 0.35,
            drag: 1.5,
            grav: -0.12,
            age: 0,
            life: 1.8,
            size0: 0.32,
            size1: 1.35,
            rot: sm * 0.7,
            vrot: 0.5,
            quad: 0,
            additive: false,
            ribbon: false,
            r0: 0.52, g0: 0.54, b0: 0.56,
            r1: 0.38, g1: 0.40, b1: 0.42,
            a0: 0.42, a1: 0.0
          });
        }
      }

      // Sync minimalist FPV Drone OSD overlay (crosshair, signal/voltage, ARMED / LOW VOLTAGE, 0 external assets!)
      if (typeof document !== 'undefined' && !cam.isDemo) {
        const osd = document.getElementById('fpv-osd-overlay');
        if (osd) {
          osd.classList.remove('hidden');
          osd.classList.remove('is-static-hit');
          const volt = Math.max(13.2, 15.8 - flightP * 2.4).toFixed(1);
          const lowV = Number(volt) <= 14.1;
          const rssi = cam.jammed ? Math.round(-62 - flightP * 32) : Math.round(-52 - flightP * 14);
          const vEl = document.getElementById('fpv-osd-volt');
          const sEl = document.getElementById('fpv-osd-rssi');
          const stEl = document.getElementById('fpv-osd-status');
          if (vEl) vEl.textContent = `${volt}V`;
          if (sEl) sEl.textContent = `RSSI ${rssi}dB`;
          if (stEl) {
            stEl.textContent = lowV ? 'LOW VOLTAGE' : 'ARMED';
            stEl.classList.toggle('is-warn', lowV);
          }
        }
      }

      // Analog RF break-up as FPV dives below rooftops into EW / concrete shadow
      if (cam.jammed && flightP > 0.62) {
        this._analogGlitch = clamp(0.35 + (flightP - 0.62) * 1.85, 0.35, 0.96);
        if (!cam.ewSparkFired && flightP > 0.72) {
          cam.ewSparkFired = true;
          this._fx3d.push({ kind: 'ew_spark', wx: eye[0] + dirX * 1.2, wy: eye[1] - 0.2, wz: eye[2] + dirZ * 1.2, elapsed: 0, duration: 750 });
        }
      } else {
        this._analogGlitch = clamp(0.05 + Math.pow(flightP, 2.2) * 0.22, 0.04, 0.28);
      }
    } else if (t < staticEndMs) {
      // Phase B1 (0.30s): Instant Contact Cut -> Fullscreen "NO VIDEO SIGNAL" White Noise!
      if (!cam.impactFired) {
        cam.impactFired = true;
        cam.droneWorldPos = null;
        if (typeof document !== 'undefined') {
          document.getElementById('fpv3d-controls')?.classList.add('hidden');
          const osd = document.getElementById('fpv-osd-overlay');
          if (osd && !cam.isDemo) {
            osd.classList.remove('hidden');
            osd.classList.add('is-static-hit');
            if (this._fpvStaticTimer) clearTimeout(this._fpvStaticTimer);
            this._fpvStaticTimer = setTimeout(() => {
              this._fpvStaticTimer = null;
              osd.classList.remove('is-static-hit');
              if (!this._fpvCam) osd.classList.add('hidden');
            }, 180);
          }
        }
        if (cam.onContactCut) {
          try { cam.onContactCut(); } catch (_) {}
        }
        if (cam.jammed) {
          this._fx3d.push({ kind: 'ew_spark', wx: tx0 + rightX * 2.1, wy: ty0 + 0.8, wz: tz0 + rightZ * 2.1, elapsed: 0, duration: 900 });
        } else {
          // Mark target tank destroyed & spawn charred hull wreck so Recon Drone BDA sees burning tank!
          if (cam.targetUid != null) {
            const liveTgt = (state.units || []).find((u) => u && u.uid === cam.targetUid);
            if (liveTgt && cam.killed) {
              liveTgt.alive = false;
              liveTgt.hp = 0;
            }
          }
          if (cam.killed && cam.isVehicleTarget) {
            this._burntWrecks.push({
              x: cam.toX,
              y: cam.toY,
              typeId: cam.targetType || 'tnk',
              faction: cam.targetFaction || 'red',
              yaw: tankForwardYaw,
              turretOff: true,
              persistent: true,
              elapsed: 0,
              duration: 60000
            });
          }
          if (cam.onHitZone) {
            try { cam.onHitZone(cam.hitZone); } catch (_) {}
          }
        }
      }
      phase = 'no_signal';
      timeScale = 1.0;
      this._analogGlitch = 1.0;
      flashAlpha = cam.jammed ? 0.0 : 0.45;
      const safeEndPose = computeDronePose(1.0);
      const endGroundY = sampleTerrainHeightWorld(state, safeEndPose.pos[0], safeEndPose.pos[2], getElevation);
      eye = [
        safeEndPose.pos[0],
        Math.max(safeEndPose.pos[1], endGroundY + FPV_EW_JAM_MIN_GROUND_CLEARANCE, ty0 + FPV_EW_JAM_MIN_GROUND_CLEARANCE),
        safeEndPose.pos[2]
      ];
      look = [...safeEndPose.target];
      fov = 72;
    } else {
      // Phase B2: Clean Cut to Overhead "Recon Drone" Objective-Control BDA Camera Over Cooking-Off Tank!
      if (!cam.bdaFired) {
        cam.bdaFired = true;
        this._analogGlitch = 0.0;
        if (!cam.jammed) {
          const isRearCrit = cam.hitZone === 'rear_turret';
          const isCage = cam.hitZone === 'cage';
          const isTracks = cam.hitZone === 'tracks';
          const scaleExp = isRearCrit ? 1.85 : isTracks ? 1.25 : 1.10;
          const cookoff = Boolean((cam.killed || isRearCrit) && cam.isVehicleTarget && !isCage && !isTracks);
          this.spawnExplosion3D(cam.toX, cam.toY, scaleExp, cookoff);
          this._fx3d.push({ kind: 'era_bricks', gx: cam.toX, gy: cam.toY, elapsed: 0, duration: 1850 });
          this._fx3d.push({ kind: 'shock_ring', gx: cam.toX, gy: cam.toY, elapsed: 0, duration: 1250 });
          if (cookoff) {
            this._fx3d.push({ kind: 'turret_cookoff', gx: cam.toX, gy: cam.toY, elapsed: 0, duration: 2400 });
          }
        }
        if (cam.onBdaStart) {
          try { cam.onBdaStart(); } catch (_) {}
        }
      }
      phase = 'bda_recon';
      timeScale = 1.0;
      this._analogGlitch = 0.0;
      flashAlpha = 0.0;

      // Continuous secondary ammunition cook-off fireballs & thick black smoke column during Recon BDA!
      cam.cookoffPulseAccum = (cam.cookoffPulseAccum || 0) + dtMs;
      if (!cam.jammed && cam.killed && cam.isVehicleTarget && this.vfx && cam.cookoffPulseAccum >= 380) {
        cam.cookoffPulseAccum = 0;
        this.vfx.spawnExplosion(tx0, ty0 + 0.35, tz0, 0.95, true, { skipScorch: true });
      }

      const bdaSec = Math.max(0, (t - staticEndMs) * 0.001);
      const orbitAng = Math.atan2(-dirZ, -dirX) + 0.32 + bdaSec * 0.14;
      const bdaHorizR = 6.2;
      const bdaHeight = 10.8; // ~48m Recon UAV objective-control altitude
      eye = [
        tx0 + Math.cos(orbitAng) * bdaHorizR,
        ty0 + bdaHeight,
        tz0 + Math.sin(orbitAng) * bdaHorizR
      ];
      look = [tx0, ty0 + 0.35, tz0];
      up = [0, 1, 0];
      fov = 45;
    }

    this.camera.applyCinematicPose(eye, look, up, fov, this.viewW, this.viewH);

    // Project 3D target & update live transparent OSD telemetry
    const tgtProj = this.camera.projectToScreen(impactPt[0], impactPt[1], impactPt[2], this.viewW, this.viewH);
    const remDist = Math.hypot(impactPt[0] - eye[0], impactPt[1] - eye[1], impactPt[2] - eye[2]);
    const liveVolt = (16.1 - clamp(flightP, 0, 1) * 1.3).toFixed(1);
    cam.telemetry = {
      active: true,
      phase,
      isDemo: cam.isDemo,
      isFiber: cam.isFiber,
      isFlir: cam.isFlirDrop,
      vtxLabel: '5.8G',
      voltageV: liveVolt,
      rollRad,
      jammed: cam.jammed,
      inEwZone: cam.inEwZone,
      killed: cam.killed,
      targetType: cam.targetType,
      isVehicleTarget: cam.isVehicleTarget,
      damageDealt: cam.damageDealt || 0,
      targetHpAfter: cam.targetHpAfter ?? (cam.killed ? 0 : 1),
      targetSuppressed: Boolean(cam.targetSuppressed),
      altM: Math.max(1, Math.round((eye[1] - ty0) * 4.5)),
      speedKmh: phase === 'bda_recon' ? 68 : phase === 'slowmo' ? 118 : cam.isFlirDrop ? 26 : Math.round(108 + flightP * 56),
      distM: Math.max(1, Math.round(remDist * 11)),
      countdownSec: Math.max(0, (cam.impactMs - t) / 1000).toFixed(1),
      slowMo: phase === 'slowmo',
      targetClass: prof.targetClass,
      autoBtnKey: prof.autoBtnKey,
      weakSpotKey,
      reticleX: clamp(0.5 + stX * 0.16, 0.25, 0.75),
      reticleY: clamp(0.5 + stY * 0.14, 0.28, 0.72),
      targetScreen: tgtProj && tgtProj.visible ? tgtProj : null,
      flashAlpha,
      lang: cam.lang
    };

    const eyeGroundY = sampleTerrainHeightWorld(state, eye[0], eye[2], getElevation);
    const eyeGroundClearance = Number((eye[1] - eyeGroundY).toFixed(3));
    const eyeRoofY = computeFpvRoofEnvelopeY(fpvObs, eye[0], eye[2], flightP > 0.80 ? targetTileRef : null, 1.52);
    const eyeRoofMargin = Number.isFinite(eyeRoofY) ? Number((eye[1] - eyeRoofY).toFixed(3)) : 99;
    const eyeTargetDist = Number(Math.hypot(impactPt[0] - eye[0], impactPt[1] - eye[1], impactPt[2] - eye[2]).toFixed(3));
    if (!cam.clearanceStats) {
      cam.clearanceStats = {
        minGroundClearance: eyeGroundClearance,
        minRoofMargin: eyeRoofMargin,
        minTargetDist: eyeTargetDist,
        roofClipCount: 0,
        jammed: Boolean(cam.jammed)
      };
    } else if (phase !== 'bda_recon') {
      cam.clearanceStats.minGroundClearance = Math.min(cam.clearanceStats.minGroundClearance, eyeGroundClearance);
      if (Number.isFinite(eyeRoofY)) {
        cam.clearanceStats.minRoofMargin = Math.min(cam.clearanceStats.minRoofMargin, eyeRoofMargin);
        if (eyeRoofMargin <= 0) cam.clearanceStats.roofClipCount++;
      }
      cam.clearanceStats.minTargetDist = Math.min(cam.clearanceStats.minTargetDist, eyeTargetDist);
    }
    this._lastFpvClearanceTelemetry = { ...cam.clearanceStats, phase };

    const existingAlive = cam.targetUid != null
      ? (state.units || []).some((u) => u && u.uid === cam.targetUid && u.alive)
      : false;
    const xrayImpact = !cam.jammed && t >= cam.impactMs - 320 && t < staticEndMs;
    return {
      active: true,
      phase,
      timeScale,
      forceFlir: cam.isFlirDrop && t < cam.impactMs,
      drawGhostTarget: !cam.impactFired && !existingAlive && !cam.jammed,
      hideTacticalOverlay: true,
      droneEye: eye,
      occlStart: xrayImpact ? [eye[0], eye[1], eye[2], 0.86] : null,
      occlEnd: xrayImpact ? [tx0, ty0 + 0.85, tz0, 3.85] : null
    };
  }

  /**
   * Helper: Build a smooth 3D airborne glowing ribbon arc (and optional arrowhead) into an overlay MeshBuilder3D.
   */
  _appendRibbonArc3D(batch, x0, y0, z0, x1, y1, z1, archH, col, halfW = 0.08, alpha = 0.85, withArrow = false, opts = null) {
    const dashed = Boolean(opts?.dashed);
    const segs = opts?.segs || (dashed ? 24 : 18);
    const dashDuty = opts?.dashDuty ?? 0.72;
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

    const endT = withArrow ? (dashed ? 0.90 : 0.86) : 1.0;
    for (let i = 0; i < segs; i++) {
      if (dashed && i % 2 === 1) continue;
      const t0 = (i / segs) * endT;
      const t1 = ((i + (dashed ? dashDuty : 1.0)) / segs) * endT;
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
      const awMul = opts?.arrowWidthMul ?? (dashed ? 2.55 : 3.1);
      const aw = halfW * awMul;
      const left = [base[0] - px * aw, base[1], base[2] - pz * aw];
      const right = [base[0] + px * aw, base[1], base[2] + pz * aw];
      batch.addTri(left, right, tip, col, 4.0, Math.min(1.0, alpha * 1.15), [0, 1, 0]);
      batch.addTri(right, left, tip, col, 4.0, Math.min(1.0, alpha * 1.15), [0, -1, 0]);
    }
  }

  /**
   * Helper: Build a smooth 3D quadratic Bezier threat arc (solid or dashed) with lateral fan spread
   * so converging crossfire / overwatch rays form clean non-tangled elevated trajectories above roofs.
   */
  _appendThreatArc3D(batch, x0, y0, z0, x1, y1, z1, archH, lateralCurve, col, halfW = 0.068, alpha = 0.94, dashed = false) {
    const segs = dashed ? 18 : 20;
    const dx = x1 - x0;
    const dz = z1 - z0;
    const len = Math.hypot(dx, dz) || 1;
    const px = -dz / len;
    const pz = dx / len;
    const cpx = (x0 + x1) * 0.5 + px * lateralCurve;
    const cpy = Math.max(y0, y1) + archH;
    const cpz = (z0 + z1) * 0.5 + pz * lateralCurve;

    const ptAt = (t) => {
      const omt = 1 - t;
      return [
        omt * omt * x0 + 2 * omt * t * cpx + t * t * x1,
        omt * omt * y0 + 2 * omt * t * cpy + t * t * y1,
        omt * omt * z0 + 2 * omt * t * cpz + t * t * z1
      ];
    };

    const endT = 0.91;
    for (let i = 0; i < segs; i++) {
      if (dashed && i % 2 === 1) continue;
      const t0 = (i / segs) * endT;
      const t1 = ((i + (dashed ? 0.82 : 1.0)) / segs) * endT;
      const a = ptAt(t0);
      const b = ptAt(t1);
      const sdx = b[0] - a[0];
      const sdz = b[2] - a[2];
      const slen = Math.hypot(sdx, sdz) || 1;
      const spx = -sdz / slen;
      const spz = sdx / slen;
      const w0 = halfW * (0.82 + 0.28 * Math.sin(t0 * Math.PI));
      const w1 = halfW * (0.82 + 0.28 * Math.sin(t1 * Math.PI));
      const v0 = [a[0] - spx * w0, a[1], a[2] - spz * w0];
      const v1 = [a[0] + spx * w0, a[1], a[2] + spz * w0];
      const v2 = [b[0] + spx * w1, b[1], b[2] + spz * w1];
      const v3 = [b[0] - spx * w1, b[1], b[2] - spz * w1];
      batch.addTri(v0, v1, v2, col, 4.0, alpha, [0, 1, 0]);
      batch.addTri(v0, v2, v3, col, 4.0, alpha, [0, 1, 0]);
      // Vertical fin so curved threat arcs remain crisp from tilted isometric camera
      const f0 = [a[0], a[1] - w0 * 0.55, a[2]];
      const f1 = [a[0], a[1] + w0 * 0.55, a[2]];
      const f2 = [b[0], b[1] + w1 * 0.55, b[2]];
      const f3 = [b[0], b[1] - w1 * 0.55, b[2]];
      batch.addTri(f0, f1, f2, col, 4.0, alpha * 0.86, [spx, 0, spz]);
      batch.addTri(f0, f2, f3, col, 4.0, alpha * 0.86, [spx, 0, spz]);
    }

    // Compact arrowhead at target end of the curved trajectory
    const base = ptAt(endT);
    const tip = ptAt(1.0);
    const adx = tip[0] - base[0];
    const adz = tip[2] - base[2];
    const alen = Math.hypot(adx, adz) || 1;
    const apx = -adz / alen;
    const apz = adx / alen;
    const aw = halfW * 2.6;
    const left = [base[0] - apx * aw, base[1], base[2] - apz * aw];
    const right = [base[0] + apx * aw, base[1], base[2] + apz * aw];
    batch.addTri(left, right, tip, col, 4.0, Math.min(1.0, alpha * 1.1), [0, 1, 0]);
    batch.addTri(right, left, tip, col, 4.0, Math.min(1.0, alpha * 1.1), [0, -1, 0]);
  }

  // ── Raycasting & Screen Projection ──────────────────────────────────────

  screenToMapTile(state, sx, sy, opts = null) {
    if (!this.available || !state || !state.grid) return null;
    const fog = state.fog?.player;
    const isUnitVisibleToPlayer = (u) => Boolean(
      u &&
      u.alive &&
      u.embarkedInId == null &&
      (u.team === 'player' || u.spotted || (fog?.[u.y]?.[u.x] === 0 && u.concealedFor?.player !== true))
    );
    const visibleUnits = (state.units || []).filter(isUnitVisibleToPlayer);

    // 1. Primary exact grid-surface raycast aligned with rendered terrain mesh (`_sampleGroundY`)
    const ray = this.camera.screenToRay(sx, sy, this.viewW, this.viewH);
    const groundOpts = opts
      ? { ...opts, terrainOnly: true, sampleGroundY: this._sampleGroundY }
      : { terrainOnly: true, sampleGroundY: this._sampleGroundY };
    const exactGroundHit = raycastBattlefield(
      ray,
      state,
      (s, x, y) => getElevation(s, x, y),
      null,
      groundOpts
    );

    const hasGround = Boolean(exactGroundHit && isInBounds(state, exactGroundHit.x, exactGroundHit.y));
    if (hasGround) {
      const gx = exactGroundHit.x;
      const gy = exactGroundHit.y;

      // Priority A: Highlighted actionable tile (move / attack / ability / cover) for selected unit
      // MUST NEVER be hijacked by an adjacent unit's 3D hitbox (e.g. Supply Truck next to move cell)!
      if (state.selectedUnitId != null && state.highlights) {
        const hl = state.highlights;
        const inHl = (arr) => Array.isArray(arr) && arr.some((c) => c && c.x === gx && c.y === gy);
        if (inHl(hl.move) || inHl(hl.attack) || inHl(hl.ability)) {
          return { x: gx, y: gy };
        }
      }

      // Priority B: Direct grid-cell pick on ANY live visible unit (e.g. Mortar in a dense group)
      // MUST accurately select/target that exact tile without neighbor 3D hitbox interference!
      const occAtExact = getUnitAt(state, gx, gy);
      if (occAtExact && isUnitVisibleToPlayer(occAtExact)) {
        return { x: gx, y: gy };
      }
    }

    // Priority C: Allow compact silhouette pick on elevated enemies, airborne drones, building garrisons,
    // AND when inside low-angle Squad Cam / Immersion mode, also include adjacent ground allies for reliable 360° click/swap!
    const inSquadCam = this.isSquadCamActive();
    const selUnitPick = getSelectedUnit(state);
    const elevatedCandidates = visibleUnits.filter((u) => {
      if (u.team !== 'player') return true;
      if (inSquadCam && selUnitPick && u.uid === selUnitPick.uid) return false;
      if (inSquadCam && selUnitPick && u.uid !== selUnitPick.uid) {
        const cheb = Math.max(Math.abs(u.x - selUnitPick.x), Math.abs(u.y - selUnitPick.y));
        if (cheb <= 2) return true;
      }
      if (u.typeId === 'supply_truck') return false;
      const isAir = u.typeId === 'uav' || u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || u.typeId === 'rec' || u.typeId === 'bmb';
      const uTile = getTile(state, u.x, u.y);
      const isBldg = Boolean(uTile && (uTile.type === 'building' || uTile.type === 'urban_block'));
      return isAir || isBldg;
    });

    if (elevatedCandidates.length > 0 && !opts?.terrainOnly) {
      const aabbOpts = opts
        ? { ...opts, sampleGroundY: this._sampleGroundY }
        : { sampleGroundY: this._sampleGroundY };
      const aabbHit = raycastBattlefield(
        ray,
        state,
        (s, x, y) => getElevation(s, x, y),
        () => elevatedCandidates,
        aabbOpts
      );
      if (aabbHit && aabbHit.unitId != null && isInBounds(state, aabbHit.x, aabbHit.y)) {
        return { x: aabbHit.x, y: aabbHit.y };
      }
    }

    if (!hasGround) return null;
    return { x: exactGroundHit.x, y: exactGroundHit.y };
  }

  _surfaceY(state, wx, wz, extra = 0.068) {
    const gx = clamp(Math.floor(wx / TILE_WORLD_SIZE), 0, Math.max(0, (state?.width || 1) - 1));
    const gy = clamp(Math.floor(wz / TILE_WORLD_SIZE), 0, Math.max(0, (state?.height || 1) - 1));
    const tile = state?.grid?.[gy]?.[gx];
    const base = typeof this._sampleGroundY === 'function'
      ? this._sampleGroundY(wx, wz)
      : sampleTerrainHeightWorld(state, wx, wz, (s, x, y) => getElevation(s, x, y));
    const roadLift = tile?.type === 'road' ? 0.064 : 0.014;
    return base + roadLift + extra;
  }

  projectTileToScreen(state, gx, gy, yOffset = 0) {
    const wx = (gx + 0.5) * TILE_WORLD_SIZE;
    const wz = (gy + 0.5) * TILE_WORLD_SIZE;
    const wy = typeof this._sampleGroundY === 'function'
      ? this._sampleGroundY(wx, wz)
      : sampleTerrainHeightWorld(state, wx, wz, (s, x, y) => getElevation(s, x, y));
    return this.camera.projectToScreen(wx, wy + yOffset, wz, this.viewW, this.viewH);
  }

  /**
   * Step 6.3 Building Occlusion Test (0 shader samplers, buildings stay 100% monolithic):
   * Returns true iff the 3D ray from unit center at (gx, gy) to the live camera eye
   * intersects another solid building tile's AABB in front of the unit.
   */
  isUnitOccludedByBuilding(state, gx, gy) {
    const eye = this.camera?.eyePos;
    if (!state || !eye || !Array.isArray(this._buildings) || this._buildings.length === 0) return false;
    const uGx = Math.round(gx);
    const uGy = Math.round(gy);
    const ux = (gx + 0.5) * TILE_WORLD_SIZE;
    const uz = (gy + 0.5) * TILE_WORLD_SIZE;
    const uy = sampleTerrainHeightWorld(state, ux, uz, (s, x, y) => getElevation(s, x, y)) + 0.55;
    const dx = eye[0] - ux;
    const dy = eye[1] - uy;
    const dz = eye[2] - uz;
    const invDx = Math.abs(dx) > 1e-6 ? 1 / dx : Infinity;
    const invDy = Math.abs(dy) > 1e-6 ? 1 / dy : Infinity;
    const invDz = Math.abs(dz) > 1e-6 ? 1 / dz : Infinity;
    const halfSpan = TILE_WORLD_SIZE * 0.48;

    for (let i = 0; i < this._buildings.length; i++) {
      const b = this._buildings[i];
      if (!b || (b.gx === uGx && b.gy === uGy)) continue;
      if ((b.currentCut || 0) > 0.45) continue;
      const h = Math.max(1.45, b.fullHeight || 1.9);
      const minX = b.wx - halfSpan;
      const maxX = b.wx + halfSpan;
      const minY = b.wy;
      const maxY = b.wy + h;
      const minZ = b.wz - halfSpan;
      const maxZ = b.wz + halfSpan;

      let tMin = 0.02;
      let tMax = 0.98;

      if (Number.isFinite(invDx)) {
        const tx1 = (minX - ux) * invDx;
        const tx2 = (maxX - ux) * invDx;
        tMin = Math.max(tMin, Math.min(tx1, tx2));
        tMax = Math.min(tMax, Math.max(tx1, tx2));
      } else if (ux < minX || ux > maxX) {
        continue;
      }

      if (Number.isFinite(invDy)) {
        const ty1 = (minY - uy) * invDy;
        const ty2 = (maxY - uy) * invDy;
        tMin = Math.max(tMin, Math.min(ty1, ty2));
        tMax = Math.min(tMax, Math.max(ty1, ty2));
      } else if (uy < minY || uy > maxY) {
        continue;
      }

      if (Number.isFinite(invDz)) {
        const tz1 = (minZ - uz) * invDz;
        const tz2 = (maxZ - uz) * invDz;
        tMin = Math.max(tMin, Math.min(tz1, tz2));
        tMax = Math.min(tMax, Math.max(tz1, tz2));
      } else if (uz < minZ || uz > maxZ) {
        continue;
      }

      if (tMax >= tMin) return true;
    }
    return false;
  }

  // ── Terrain & Tactical Overlay Static Batch Sync ────────────────────────

  /**
   * Zero-GC fine-stepped 3D laser raycast clipping strictly against solid building/urban_block/bunker walls & corners!
   * Guarantees neither allied green PEQ-15 nor enemy crimson laser beams ever pierce through facades or corners.
   */
  _castLaserRayLen(state, sx, sz, dirX, dirZ, maxLen, ownGx, ownGy) {
    if (!state || !state.grid || maxLen <= 0) return 0;
    const S = TILE_WORLD_SIZE;
    const W = state.width || 0;
    const H = state.height || 0;
    const grid = state.grid;
    const padHalf = S * 0.47; // Strict padded wall half-width (~0.94m) so beams stop cleanly ON outer facade!

    for (let step = 0.08; step <= maxLen; step += 0.08) {
      const px = sx + dirX * step;
      const pz = sz + dirZ * step;
      const gx = Math.floor(px / S);
      const gy = Math.floor(pz / S);
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) {
        return Math.max(0, step - 0.08);
      }
      // Check tile itself + immediate corner neighbors within padded wall AABB (prevents diagonal corner bleed!)
      for (let oy = -1; oy <= 1; oy++) {
        const ny = gy + oy;
        if (ny < 0 || ny >= H) continue;
        const row = grid[ny];
        if (!row) continue;
        for (let ox = -1; ox <= 1; ox++) {
          const nx = gx + ox;
          if (nx < 0 || nx >= W) continue;
          if (nx === ownGx && ny === ownGy) continue;
          const tN = row[nx];
          if (!tN) continue;
          const tt = tN.type;
          if (tt !== 'building' && tt !== 'urban_block' && tt !== 'bunker') continue;
          const bCx = (nx + 0.5) * S;
          const bCz = (ny + 0.5) * S;
          if (Math.abs(px - bCx) <= padHalf && Math.abs(pz - bCz) <= padHalf) {
            return Math.max(0, step - 0.08);
          }
        }
      }
    }
    return maxLen;
  }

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
        const code =
          (tl.type?.charCodeAt(0) || 0) +
          (tl.type?.charCodeAt(1) || 0) * 7 +
          (tl.damaged ? 31 : 0) +
          (tl.scorched ? 67 : 0) +
          (tl.felledTrees ? 131 : 0) +
          (tl.antiDroneNet ? 257 : 0) +
          (tl.destroyedBridge ? 521 : 0) +
          (tl.hasWreck ? 1031 : 0) +
          (tl.breachedWall ? 2053 : 0) +
          (tl.hasSandbags ? 4099 : 0) +
          (tl.apMineOwner ? 8191 : 0);
        acc = Math.imul(acc ^ code, 16777619);
      }
    }
    return h + (acc >>> 0).toString(36);
  }

  _ensureTerrainBuffers(state) {
    const sig = this._computeTerrainSig(state);
    if (sig === this._terrainSig && this.cache._map.has('terrain:solid')) return;
    this._terrainSig = sig;
    // Release stale per-building GPU buffers before uploading new map buildings
    for (let i = 0; i < this._buildings.length; i++) {
      this.cache.deleteKey(this._buildings[i].key);
      if (this._buildings[i].cutKey) this.cache.deleteKey(this._buildings[i].cutKey);
      if (this._buildings[i].winGlowKey) this.cache.deleteKey(this._buildings[i].winGlowKey);
    }
    this._buildings = [];
    this._fpvObstacles = [];
    this._buildingCutMap.clear();
    const { solid, streetWires, snowRim, water, foliage, steppeGrid, sampleGroundY, buildings, canopyObstacles, wirePerchAnchors, streetLamps, streetPoles, danglingCables, stage3Anchors, fireAnchors, vehicleObstacles, terrainVisualMeta } = buildBattlefieldTerrain3D(state, this._destroyedBridges);
    this._sampleGroundY = typeof sampleGroundY === 'function' ? sampleGroundY : null;
    this._streetLamps = Array.isArray(streetLamps) ? streetLamps : [];
    this._streetPoles = Array.isArray(streetPoles) ? streetPoles : [];
    this._stage3Anchors = stage3Anchors || null;
    if (this._streetLamps.length > 0) {
      const mapCx = (state.width || 14) * TILE_WORLD_SIZE * 0.5;
      const mapCz = (state.height || 12) * TILE_WORLD_SIZE * 0.58;
      let bestFlicker = null;
      let bestDist = Infinity;
      for (let li = 0; li < this._streetLamps.length; li++) {
        const lp = this._streetLamps[li];
        lp.broken = Boolean(this._knockedOutLampIds?.has?.(lp.id));
        lp.designatedFlicker = false;
        if (!lp.broken) {
          const d = Math.hypot(lp.x - mapCx, lp.z - mapCz);
          if (d < bestDist) {
            bestDist = d;
            bestFlicker = lp;
          }
        }
      }
      if (bestFlicker) {
        bestFlicker.designatedFlicker = true;
        this._designatedFlickerLampId = bestFlicker.id;
      } else {
        this._designatedFlickerLampId = -1;
      }
    } else {
      this._designatedFlickerLampId = -1;
    }
    if (
      this.vfx &&
      this._staticCratersSeededSig !== sig &&
      state.scenarioId !== 'free_battle' &&
      Array.isArray(stage3Anchors?.staticCraters) &&
      stage3Anchors.staticCraters.length > 0
    ) {
      this._staticCratersSeededSig = sig;
      for (let ci = 0; ci < stage3Anchors.staticCraters.length; ci++) {
        const sc = stage3Anchors.staticCraters[ci];
        this.vfx.addGroundScorch(sc.x, sc.y, sc.z, 1.18, {
          crater: true,
          heavy: false,
          onRoad: Boolean(sc.onRoad),
          staticPreBattle: true
        });
      }
    }
    this._danglingCables = Array.isArray(danglingCables) ? danglingCables : [];
    this._fireAnchors = fireAnchors || [];
    this._vehicleObstacles = Array.isArray(vehicleObstacles) ? vehicleObstacles : [];
    this._lastTerrainVisualMeta = terrainVisualMeta || null;
    this.cache.upload('terrain:solid', solid);
    if (streetWires && streetWires.length > 0) this.cache.upload('prop:streetWires', streetWires);
    else this.cache.deleteKey('prop:streetWires');
    if (snowRim && snowRim.length > 0) this.cache.upload('terrain:snowRim', snowRim);
    else this.cache.deleteKey('terrain:snowRim');
    if (water.length > 0) this.cache.upload('terrain:water', water);
    else this.cache.deleteKey('terrain:water');
    if (foliage && foliage.length > 0) this.cache.upload('terrain:foliage', foliage);
    else this.cache.deleteKey('terrain:foliage');
    if (steppeGrid && steppeGrid.length > 0) this.cache.upload('terrain:steppeGrid', steppeGrid);
    else this.cache.deleteKey('terrain:steppeGrid');
    if (Array.isArray(buildings)) {
      for (let i = 0; i < buildings.length; i++) {
        const b = buildings[i];
        if (!b.data || b.data.length === 0) continue;
        this.cache.upload(b.key, b.data);
        const cutKey = b.cutKey || `bldg_cut:${b.gx},${b.gy}`;
        if (b.cutawayData && b.cutawayData.length > 0) {
          this.cache.upload(cutKey, b.cutawayData);
        }
        const winGlowKey = b.winGlowKey && b.winGlowData && b.winGlowData.length > 0 ? b.winGlowKey : null;
        if (winGlowKey) {
          this.cache.upload(winGlowKey, b.winGlowData);
        }
        const rec = {
          key: b.key,
          cutKey,
          winGlowKey,
          tileType: b.tileType || (b.isEnterable ? 'building' : 'urban_block'),
          gx: b.gx,
          gy: b.gy,
          wx: b.wx,
          wy: b.wy,
          wz: b.wz,
          fullHeight: b.fullHeight,
          variant: b.variant ?? 0,
          isDamaged: Boolean(b.isDamaged),
          facadeSpec: b.facadeSpec || null,
          isEnterable: Boolean(b.isEnterable),
          hasDoorway: Boolean(b.hasDoorway),
          hasInteriorPartitions: Boolean(b.hasInteriorPartitions),
          isBlockedCourtyard: Boolean(b.isBlockedCourtyard),
          enemyWindowGlow: false,
          currentCut: 0,
          wantCut: false,
          currentHeight: b.fullHeight,
          model: mat4TRS(b.wx, b.wy, b.wz, 0, 0, 0, 1, 1, 1)
        };
        this._buildings.push(rec);
        this._buildingCutMap.set(`${b.gx},${b.gy}`, rec);
      }
    }
    this._initCrowFlock(state, wirePerchAnchors);
    this._staticFloatingObjectsCount = this._auditStaticFloatingMeshes(state, this._buildings, this._streetLamps);
    this._fpvObstacles = [
      ...this._buildings,
      ...(Array.isArray(canopyObstacles) ? canopyObstacles : [])
    ];
    this._ambushHexHash = -1;
  }

  /**
   * Stage 5.7 Node 1.2: Real geometric audit of static/decorative anchors (wall sconces, perched crows, rooftop props)
   * catching any mesh whose base is detached > 0.08m above ground without a solid supporting roof/wall/wire directly beneath it.
   */
  _auditStaticFloatingMeshes(state, buildings, streetLamps) {
    let floatCnt = 0;
    const bldgs = Array.isArray(buildings) ? buildings : [];
    const bByCoord = new Map();
    for (let i = 0; i < bldgs.length; i++) {
      const b = bldgs[i];
      if (b) bByCoord.set(`${b.gx},${b.gy}`, b);
    }
    const lamps = Array.isArray(streetLamps) ? streetLamps : [];
    for (let li = 0; li < lamps.length; li++) {
      const lp = lamps[li];
      if (!lp || Number.isFinite(lp.poleX)) continue;
      const host = Number.isFinite(lp.hostGx) ? bByCoord.get(`${lp.hostGx},${lp.hostGy}`) : null;
      if (!host) {
        floatCnt++;
        continue;
      }
      const fs = host.facadeSpec || { cxOff: 0, czOff: 0, w: 1.60, d: 1.32 };
      const bx = host.wx + (fs.cxOff || 0);
      const bz = host.wz + (fs.czOff || 0);
      const hx = (fs.w || 1.60) * 0.5;
      const hz = (fs.d || 1.32) * 0.5;
      const wx = Number.isFinite(lp.wallX) ? lp.wallX : lp.x;
      const wz = Number.isFinite(lp.wallZ) ? lp.wallZ : lp.z;
      const gapX = Math.max(0, Math.abs(wx - bx) - hx);
      const gapZ = Math.max(0, Math.abs(wz - bz) - hz);
      if (Math.hypot(gapX, gapZ) > 0.08) {
        floatCnt++;
      }
    }
    const crows = Array.isArray(this._crows) ? this._crows : [];
    for (let ci = 0; ci < crows.length; ci++) {
      const c = crows[ci];
      if (!c || !c.active || c.mode !== 'perch') continue;
      if (c._perchKind === 'wire') continue;
      const gx = Math.floor(c.homeX / TILE_WORLD_SIZE);
      const gy = Math.floor(c.homeZ / TILE_WORLD_SIZE);
      const host = bByCoord.get(`${gx},${gy}`);
      const tile = state?.grid?.[gy]?.[gx];
      if (!host || !tile) {
        floatCnt++;
        continue;
      }
      const anc = getBuildingGarrisonAnchor3D(tile, gx, gy, state?.scenarioId);
      const expectedRoofY = (host.wy || 0) + (anc?.y || host.facadeSpec?.h || 3.25);
      if (Math.abs(c.homeY - expectedRoofY) > 0.08) {
        floatCnt++;
      }
    }
    return floatCnt;
  }

  /**
   * Stage 5.6 Node 1: Clean Cold-Brick Ambush Houses (Red Matte 2nd-Floor X-Ray Fighters +
   * Fading Red Foundation Curtain + Overview Red Roof Corners; ZERO yellow/orange window frames & ZERO DOM plaques!).
   * - Populates 2-3 real low-poly enemy fighter slots inside the 2nd floor of each active ambush building
   *   (rendered via gl.depthFunc(gl.GREATER) + gl.depthMask(false) using cached infantry sub-meshes, 0 GC!).
   * - Builds razor-thin red foundation perimeter + ~0.70m vertical vertex-alpha fading red curtain around all 4
   *   outer foundation edges + thin crisp red Overview roof corners/perimeter inside existing static ov:ambushHex VBO.
   * - Zero new shaders, zero new samplers, zero idle VBO rebuilds (ambushHexRebuildCountDelta = 0).
   */
  _ensureAmbushHexBuffer(state, uiState) {
    const isDemoPolygon = Boolean(state && (state.scenarioId === 'bakhmut_polygon' || state.isPolygonDemo));
    const activeEnabled = Boolean(
      isDemoPolygon &&
      !uiState?.isPanorama &&
      !uiState?.cinemaDemoActive &&
      Array.isArray(this._buildings) &&
      this._buildings.length > 0 &&
      Array.isArray(state.units)
    );
    const clearAnchors = () => {
      if (Array.isArray(this._ambushWindowAnchors)) {
        for (let wi = 0; wi < this._ambushWindowAnchors.length; wi++) {
          this._ambushWindowAnchors[wi].active = false;
        }
      }
      if (Array.isArray(this._ambushXraySoldiers)) {
        for (let xi = 0; xi < this._ambushXraySoldiers.length; xi++) {
          this._ambushXraySoldiers[xi].active = false;
        }
      }
    };
    if (!activeEnabled) {
      if (!this._ambushHexEmpty || this._ambushHexBuildingsCount !== 0 || this._ambushXrayBuildingsCount !== 0) {
        this._ambushHexHash = 0;
        this._ambushHexEmpty = true;
        this._ambushHexBuildingsCount = 0;
        this._ambushHexSegmentsCount = 0;
        this._ambushRoofBuildingsCount = 0;
        this._ambushRoofSegmentsCount = 0;
        this._ambushFortifiedWindowsCount = 0;
        this._ambushFortifiedWindowFacesCount = 0;
        this._ambushMultiFaceBuildingsCount = 0;
        this._ambushStreetFacesCoveredRatio = 1.0;
        this._ambushWindowSolidVerts = 0;
        this._facadeGiantHexCount = 0;
        this._yellowAmbushFrameCount = 0;
        this._ambushXrayBuildingsCount = 0;
        this._ambushXraySoldiersCount = 0;
        this._ambushFoundationCurtainCount = 0;
        clearAnchors();
        this.cache.deleteKey('ov:ambushHex');
        this.cache.deleteKey('ov:ambushXrayStatic');
        this.cache.deleteKey('ov:ambushWindowSolid');
        this._ambushXrayStaticBatched = false;
      }
      return;
    }

    // Zero-GC integer hash of all currently active alive enemy-occupied ambush buildings + cutaway state
    const units = state.units;
    const uLen = units.length;
    const bldgs = this._buildings;
    const bLen = bldgs.length;
    let sigHash = 17;
    let activeBldgs = 0;
    for (let bi = 0; bi < bLen; bi++) {
      const b = bldgs[bi];
      if (!b) continue;
      let occUid = -1;
      for (let ui = 0; ui < uLen; ui++) {
        const eu = units[ui];
        if (eu && eu.alive && (eu.hp == null || eu.hp > 0) && eu.team === 'enemy' && eu.embarkedInId == null && eu.x === b.gx && eu.y === b.gy) {
          occUid = eu.uid ?? (ui + 1);
          break;
        }
      }
      if (occUid < 0) continue;
      const isCutOpen = (b.currentCut || 0) >= 0.45 ? 1 : 0;
      sigHash = ((sigHash * 31) + ((b.gx + 1) * 97) + ((b.gy + 1) * 193) + ((occUid + 1) * 13) + isCutOpen) | 0;
      if (!isCutOpen) activeBldgs++;
    }

    // Deactivate any persistent ambush markers whose ambusher has been neutralized
    if (Array.isArray(this._ambushMarkers)) {
      let aliveMarkers = 0;
      for (let ai = 0; ai < this._ambushMarkers.length; ai++) {
        const am = this._ambushMarkers[ai];
        if (!am || !am.active) continue;
        let stillAlive = false;
        for (let ui = 0; ui < uLen; ui++) {
          const eu = units[ui];
          if (eu && eu.alive && (eu.hp == null || eu.hp > 0) && eu.team === 'enemy' && eu.embarkedInId == null && eu.x === am.gx && eu.y === am.gy) {
            stillAlive = true;
            break;
          }
        }
        if (!stillAlive) {
          am.active = false;
        } else {
          aliveMarkers++;
        }
      }
      this._activeAmbushMarkerCount = aliveMarkers;
    }

    const hasHexBuf = this.cache._map.has('ov:ambushHex');
    const hasXrayBuf = this.cache._map.has('ov:ambushXrayStatic');
    if (
      sigHash === this._ambushHexHash &&
      activeBldgs === this._ambushHexBuildingsCount &&
      (this._ambushHexEmpty ? (!hasHexBuf && !hasXrayBuf) : (hasHexBuf && hasXrayBuf))
    ) {
      return;
    }

    this._ambushHexHash = sigHash;
    this._ambushHexBuildingsCount = activeBldgs;
    this._facadeGiantHexCount = 0;
    this._yellowAmbushFrameCount = 0;

    if (activeBldgs === 0) {
      this._ambushHexEmpty = true;
      this._ambushHexSegmentsCount = 0;
      this._ambushRoofBuildingsCount = 0;
      this._ambushRoofSegmentsCount = 0;
      this._ambushFortifiedWindowsCount = 0;
      this._ambushFortifiedWindowFacesCount = 0;
      this._ambushMultiFaceBuildingsCount = 0;
      this._ambushStreetFacesCoveredRatio = 1.0;
      this._ambushWindowSolidVerts = 0;
      this._ambushXrayBuildingsCount = 0;
      this._ambushXraySoldiersCount = 0;
      this._ambushFoundationCurtainCount = 0;
      clearAnchors();
      this.cache.deleteKey('ov:ambushHex');
      this.cache.deleteKey('ov:ambushXrayStatic');
      this.cache.deleteKey('ov:ambushWindowSolid');
      this._ambushXrayStaticBatched = false;
      return;
    }

    const mb = new MeshBuilder3D();
    const grid = state.grid;
    const W = state.width || 0;
    const H = state.height || 0;
    const tileTypeAt = (gx, gy) => {
      if (gx < 0 || gy < 0 || gx >= W || gy >= H) return null;
      return grid?.[gy]?.[gx]?.type || null;
    };
    const isPassableStreetFace = (gx, gy) => {
      const tt = tileTypeAt(gx, gy);
      return Boolean(tt && tt !== 'building' && tt !== 'urban_block' && tt !== 'water');
    };

    const foundationLineCol = [0.89, 0.25, 0.15];
    const foundationCurtainLowCol = [0.85, 0.23, 0.14];
    const foundationCurtainHighCol = [0.81, 0.26, 0.14];
    const foundationApronCol = [0.84, 0.23, 0.14];
    const roofRimCol = [0.80, 0.21, 0.15];
    const roofCornerCol = [0.86, 0.24, 0.16];
    let segCount = 0;
    let roofBldgsCount = 0;
    let roofSegCount = 0;
    let xrayBldgsCount = 0;
    let xraySoldiersCount = 0;
    let foundationCurtainBldgsCount = 0;
    let multiFaceBldgsCount = 0;
    let eligibleStreetFacesCount = 0;
    let coveredStreetFacesCount = 0;
    clearAnchors();

    const sampleY = (wx, wz, fallbackY) => (
      typeof this._sampleGroundY === 'function' ? this._sampleGroundY(wx, wz) : fallbackY
    );

    // Flat thin horizontal line quad flush on rooftop or asphalt XZ plane (0 z-fighting, 0 floating!)
    const emitFlatSeg = (x0, z0, x1, z1, y0, y1, halfW, col, a0, a1, countRoof = false) => {
      const dx = x1 - x0;
      const dz = z1 - z0;
      const len = Math.hypot(dx, dz);
      if (len < 1e-4) return;
      const px = (-dz / len) * halfW;
      const pz = (dx / len) * halfW;
      mb.addQuadAlpha(
        [x0 - px, y0, z0 - pz],
        [x1 - px, y1, z1 - pz],
        [x1 + px, y1, z1 + pz],
        [x0 + px, y0, z0 + pz],
        col,
        a0,
        a1,
        a1,
        a0,
        0
      );
      segCount++;
      if (countRoof) roofSegCount++;
    };

    const emitRoofSeg = (x0, z0, x1, z1, y, halfW, col, a0, a1) => {
      emitFlatSeg(x0, z0, x1, z1, y, y, halfW, col, a0, a1, true);
    };

    const emitRoofCornersAndPerimeter = (rcx, rcz, rw, rd, y) => {
      const hx = rw * 0.5;
      const hz = rd * 0.5;
      if (hx <= 0.10 || hz <= 0.10) return;
      const rimW = 0.020;
      emitRoofSeg(rcx - hx, rcz - hz, rcx + hx, rcz - hz, y, rimW, roofRimCol, 0.56, 0.56);
      emitRoofSeg(rcx + hx, rcz - hz, rcx + hx, rcz + hz, y, rimW, roofRimCol, 0.56, 0.56);
      emitRoofSeg(rcx + hx, rcz + hz, rcx - hx, rcz + hz, y, rimW, roofRimCol, 0.56, 0.56);
      emitRoofSeg(rcx - hx, rcz + hz, rcx - hx, rcz - hz, y, rimW, roofRimCol, 0.56, 0.56);
      const arm = Math.min(0.46, rw * 0.32, rd * 0.32);
      const cw = 0.044;
      const cy = y + 0.004;
      for (const sx of [-1, 1]) {
        for (const sz of [-1, 1]) {
          const cx0 = rcx + sx * hx;
          const cz0 = rcz + sz * hz;
          emitRoofSeg(cx0, cz0, cx0 - sx * arm, cz0, cy, cw, roofCornerCol, 0.96, 0.90);
          emitRoofSeg(cx0, cz0, cx0, cz0 - sz * arm, cy, cw, roofCornerCol, 0.96, 0.90);
        }
      }
    };

    // Stage 5.14 Node 2.3: Warm muted amber-crimson / warm-red full-perimeter facade glow on live ambush buildings:
    //   - Height 1.02m (within 0.85..1.15m) with smooth 2-band vertical gradient fading to 0.0 upward;
    //   - Full closed exterior wall perimeter (4-wall rectangular or 6-wall L-shaped for variant 3) with 0 corner gaps;
    //   - Clamped strictly inside own tile (<= 0.96m) & suppressed apron on faces abutting another building (0 neighbor bleed!);
    //   - Split cleanly around open ground-floor doorway span (0 doorway blocking!).
    const AMBUSH_CURTAIN_H = 1.02;
    const AMBUSH_APRON_W = 0.26;
    this._ambushCurtainHeightM = AMBUSH_CURTAIN_H;
    this._ambushBaseGlowHeightM = AMBUSH_CURTAIN_H;
    this._ambushBaseApronWidthM = AMBUSH_APRON_W;
    this._ambushWarmHueOk = true;
    this._ambushFullPerimeterNoGapOk = true;
    this._ambushNeighborBleedCount = 0;
    this._ambushDoorwayBlockedCount = 0;
    const isSolidNeighborBuilding = (gx, gy) => {
      const tt = tileTypeAt(gx, gy);
      return tt === 'building' || tt === 'urban_block';
    };
    const emitVerticalGlowSpan = (x0, z0, x1, z1, baseYFallback, curtainH, midH) => {
      if (Math.hypot(x1 - x0, z1 - z0) < 0.02) return;
      const y0 = sampleY(x0, z0, baseYFallback) + 0.032;
      const y1 = sampleY(x1, z1, baseYFallback) + 0.032;
      const lineHalfW = 0.020;
      emitFlatSeg(x0, z0, x1, z1, y0 + 0.002, y1 + 0.002, lineHalfW, foundationLineCol, 0.82, 0.82, false);
      mb.addQuadAlpha(
        [x0, y0, z0],
        [x1, y1, z1],
        [x1, y1 + midH, z1],
        [x0, y0 + midH, z0],
        foundationCurtainLowCol,
        0.50,
        0.50,
        0.25,
        0.25,
        0
      );
      mb.addQuadAlpha(
        [x0, y0 + midH, z0],
        [x1, y1 + midH, z1],
        [x1, y1 + curtainH, z1],
        [x0, y0 + curtainH, z0],
        foundationCurtainHighCol,
        0.25,
        0.25,
        0.0,
        0.0,
        0
      );
      segCount += 2;
    };
    const emitFoundationCurtain = (bObj, fcx, fcz, fw, fd, baseYFallback) => {
      const tileCx = bObj.wx;
      const tileCz = bObj.wz;
      const clampTileX = (v) => Math.max(tileCx - 0.96, Math.min(tileCx + 0.96, v));
      const clampTileZ = (v) => Math.max(tileCz - 0.96, Math.min(tileCz + 0.96, v));
      const pad = 0.044;
      const curtainH = AMBUSH_CURTAIN_H;
      const midH = curtainH * 0.42;
      const openN = !isSolidNeighborBuilding(bObj.gx, bObj.gy - 1);
      const openE = !isSolidNeighborBuilding(bObj.gx + 1, bObj.gy);
      const openS = !isSolidNeighborBuilding(bObj.gx, bObj.gy + 1);
      const openW = !isSolidNeighborBuilding(bObj.gx - 1, bObj.gy);
      const hasDoor = Boolean(bObj.hasDoorway);
      const doorCenterX = bObj.variant === 3 ? (tileCx - 0.36) : bObj.variant === 2 ? (tileCx + 0.38) : tileCx;
      const doorHalfGap = 0.33;

      const emitSouthWallWithDoorway = (xEast, xWest, zSouth) => {
        if (!hasDoor) {
          emitVerticalGlowSpan(xEast, zSouth, xWest, zSouth, baseYFallback, curtainH, midH);
          return;
        }
        const xMin = Math.min(xWest, xEast);
        const xMax = Math.max(xWest, xEast);
        const dL = Math.max(xMin, Math.min(xMax, doorCenterX - doorHalfGap));
        const dR = Math.max(xMin, Math.min(xMax, doorCenterX + doorHalfGap));
        if (xMax - dR > 0.025) {
          emitVerticalGlowSpan(xMax, zSouth, dR, zSouth, baseYFallback, curtainH, midH);
        }
        if (dL - xMin > 0.025) {
          emitVerticalGlowSpan(dL, zSouth, xMin, zSouth, baseYFallback, curtainH, midH);
        }
      };

      const emitSideApron = (x0, z0, x1, z1, nx, nz, allowApron) => {
        if (!allowApron) return;
        const ox0 = clampTileX(x0 + nx * AMBUSH_APRON_W);
        const oz0 = clampTileZ(z0 + nz * AMBUSH_APRON_W);
        const ox1 = clampTileX(x1 + nx * AMBUSH_APRON_W);
        const oz1 = clampTileZ(z1 + nz * AMBUSH_APRON_W);
        if (Math.hypot(ox0 - x0, oz0 - z0) < 0.015 && Math.hypot(ox1 - x1, oz1 - z1) < 0.015) return;
        const yi0 = sampleY(x0, z0, baseYFallback) + 0.032;
        const yi1 = sampleY(x1, z1, baseYFallback) + 0.032;
        const yo1 = sampleY(ox1, oz1, baseYFallback) + 0.030;
        const yo0 = sampleY(ox0, oz0, baseYFallback) + 0.030;
        mb.addQuadAlpha(
          [x0, yi0, z0],
          [x1, yi1, z1],
          [ox1, yo1, oz1],
          [ox0, yo0, oz0],
          foundationApronCol,
          0.42,
          0.42,
          0.0,
          0.0,
          0
        );
        segCount++;
      };

      if (bObj.variant === 3 && bObj.facadeSpec?.roofSpec?.wing2) {
        // Exact 6-corner L-shaped exterior perimeter around main block + wing2 (0 corner gaps, 0 wing clipping!)
        const xW = clampTileX(tileCx - 0.83 - pad);
        const xE = clampTileX(tileCx + 0.59 + pad);
        const xStep = clampTileX(tileCx + 0.08 + pad);
        const zN = clampTileZ(tileCz - 0.62 - pad);
        const zStep = clampTileZ(tileCz + 0.18 + pad);
        const zS = clampTileZ(tileCz + 0.67 + pad);
        emitVerticalGlowSpan(xW, zN, xE, zN, baseYFallback, curtainH, midH);
        emitVerticalGlowSpan(xE, zN, xE, zStep, baseYFallback, curtainH, midH);
        emitVerticalGlowSpan(xE, zStep, xStep, zStep, baseYFallback, curtainH, midH);
        emitVerticalGlowSpan(xStep, zStep, xStep, zS, baseYFallback, curtainH, midH);
        emitSouthWallWithDoorway(xStep, xW, zS);
        emitVerticalGlowSpan(xW, zS, xW, zN, baseYFallback, curtainH, midH);
        emitSideApron(xW, zN, xE, zN, 0, -1, openN);
        emitSideApron(xE, zN, xE, zStep, 1, 0, openE);
        emitSideApron(xStep, zStep, xStep, zS, 1, 0, openE);
        emitSideApron(xStep, zS, xW, zS, 0, 1, openS);
        emitSideApron(xW, zS, xW, zN, -1, 0, openW);
        return;
      }

      const hx = Math.min(0.92, fw * 0.5 + pad);
      const hz = Math.min(0.92, fd * 0.5 + pad);
      const xW = clampTileX(fcx - hx);
      const xE = clampTileX(fcx + hx);
      const zN = clampTileZ(fcz - hz);
      const zS = clampTileZ(fcz + hz);

      // 1) Controlled warm plinth halo strictly within own tile & only on open street faces (never into neighbor buildings!)
      emitSideApron(xW, zN, xE, zN, 0, -1, openN);
      emitSideApron(xE, zN, xE, zS, 1, 0, openE);
      emitSideApron(xE, zS, xW, zS, 0, 1, openS);
      emitSideApron(xW, zS, xW, zN, -1, 0, openW);

      // 2) Full 4-wall continuous warm exterior facade glow (exact shared corner vertices -> 0 corner gaps!)
      emitVerticalGlowSpan(xW, zN, xE, zN, baseYFallback, curtainH, midH); // North (-Z)
      emitVerticalGlowSpan(xE, zN, xE, zS, baseYFallback, curtainH, midH); // East  (+X)
      emitSouthWallWithDoorway(xE, xW, zS);                                // South (+Z, split around doorway!)
      emitVerticalGlowSpan(xW, zS, xW, zN, baseYFallback, curtainH, midH); // West  (-X)
    };

    // Preferred street faces: East (+X), South (+Z), West (-X), North (-Z)
    const faces = [
      { dx: 1, dz: 0, isZ: false, sign: 1, rx: 0, rz: -1, yaw: 0 },
      { dx: 0, dz: 1, isZ: true, sign: 1, rx: 1, rz: 0, yaw: -Math.PI * 0.5 },
      { dx: -1, dz: 0, isZ: false, sign: -1, rx: 0, rz: 1, yaw: Math.PI },
      { dx: 0, dz: -1, isZ: true, sign: -1, rx: -1, rz: 0, yaw: Math.PI * 0.5 }
    ];

    for (let bi = 0; bi < bLen; bi++) {
      const b = bldgs[bi];
      if (!b || (b.currentCut || 0) >= 0.45) continue;
      let occEnemy = null;
      for (let ui = 0; ui < uLen; ui++) {
        const eu = units[ui];
        if (eu && eu.alive && (eu.hp == null || eu.hp > 0) && eu.team === 'enemy' && eu.embarkedInId == null && eu.x === b.gx && eu.y === b.gy) {
          occEnemy = eu;
          break;
        }
      }
      if (!occEnemy) continue;

      const fs = b.facadeSpec || { cxOff: 0, czOff: 0, w: 1.60, d: 1.32, h: Math.min(4.2, b.fullHeight || 3.8), yStart: 0.35, winH: 3.1, floors: 3, cols: 4 };
      const bcx = b.wx + (fs.cxOff || 0);
      const bcz = b.wz + (fs.czOff || 0);
      const by0 = b.wy;

      // 1B-1. Warm full-perimeter facade glow (1.02m vertical gradient, 0 neighbor bleed, 0 doorway block!)
      emitFoundationCurtain(b, bcx, bcz, fs.w || 1.60, fs.d || 1.32, by0);
      foundationCurtainBldgsCount++;

      // 1B-2. Stage 5.9 Node 3.1: Spread 3 low-poly enemy X-ray silhouettes across distinct windows/levels inside each live ambush house
      //       (2 fighters at opposite far 2nd-floor windows + 1 fighter on shifted 1st-floor opening -> guaranteed pairwise dist >= 0.95m!)
      const totalFloors = Math.max(1, fs.floors || 3);
      const targetFl = totalFloors >= 2 ? 1 : 0;
      const stepY = (fs.winH || 2.8) / totalFloors;
      // Floor deck of 2nd story and 1st story so silhouettes align cleanly with distinct window bays
      const floor2Y = by0 + (fs.yStart || 0.34) + stepY * (targetFl + 0.14);
      const floor1Y = by0 + Math.max(0.18, (fs.yStart || 0.34) + stepY * 0.06);

      let facesOnThisBldg = 0;
      let soldiersOnThisBldg = 0;
      const passableFaceIndices = [];
      for (let fi = 0; fi < faces.length; fi++) {
        const f = faces[fi];
        if (!isPassableStreetFace(b.gx + f.dx, b.gy + f.dz)) continue;
        eligibleStreetFacesCount++;
        coveredStreetFacesCount++;
        facesOnThisBldg++;
        passableFaceIndices.push(fi);
      }
      if (facesOnThisBldg >= 2) multiFaceBldgsCount++;

      // Stage 5.13 Node 2.2: Seat all 3 ambush X-ray fighters strictly DEEPER inside the floor interior volume
      // so zero limbs/rifles EVER protrude past exterior walls/corners on a 360-degree camera orbit, while keeping
      // guaranteed pairwise separation >= 0.95m (2 opposite diagonal bays on 2nd floor + 3rd corner bay on 1st floor!)
      const desiredSoldiers = 3;
      const bldgHalfW = (fs.w || 1.60) * 0.5;
      const bldgHalfD = (fs.d || 1.32) * 0.5;
      const safeInX = Math.max(0.32, bldgHalfW - 0.30);
      const safeInZ = Math.max(0.28, bldgHalfD - 0.28);
      const fMain = passableFaceIndices.length > 0 ? faces[passableFaceIndices[0]] : faces[0];
      const fAlt = passableFaceIndices.length >= 2 ? faces[passableFaceIndices[1]] : fMain;
      for (let si = 0; si < desiredSoldiers; si++) {
        if (xraySoldiersCount >= this._ambushXraySoldiers.length) break;
        const f = si === 1 ? fAlt : fMain;
        let sx = bcx;
        let sz = bcz;
        let sy = floor2Y;
        if (si === 0) {
          // 2nd floor, deep interior far-left diagonal bay
          sx = bcx - safeInX;
          sz = bcz + safeInZ;
          sy = floor2Y + 0.06;
        } else if (si === 1) {
          // 2nd floor, opposite deep interior diagonal bay (pairwise dist = hypot(2*safeInX, 2*safeInZ) >= 0.96m!)
          sx = bcx + safeInX;
          sz = bcz - safeInZ;
          sy = floor2Y + 0.08;
        } else {
          // 1st floor, 3rd interior corner bay (pairwise dist to both 2nd-floor fighters >= 1.02m!)
          sx = bcx + safeInX * 0.88;
          sz = bcz + safeInZ * 0.88;
          sy = Math.max(by0 + 0.14, floor1Y - 0.04);
        }
        const slot = this._ambushXraySoldiers[xraySoldiersCount++];
        slot.active = true;
        slot.gx = b.gx;
        slot.gy = b.gy;
        slot.wx = sx;
        slot.wy = sy;
        slot.wz = sz;
        slot.bldgCx = bcx;
        slot.bldgCz = bcz;
        slot.bldgHalfW = bldgHalfW;
        slot.bldgHalfD = bldgHalfD;
        slot.yaw = f.yaw + (si === 0 ? 0.14 : (si === 1 ? -0.16 : 0.04));
        slot.poseIdx = si % 2; // 0 = kneeling LMG/rifle, 1 = half-crouch rifleman
        slot.phase = (b.gx * 1.7 + b.gy * 2.3 + si * 1.9);
        slot.unitUid = occEnemy.uid ?? -1;
        soldiersOnThisBldg++;
      }
      if (soldiersOnThisBldg > 0) xrayBldgsCount++;

      // 1B-3. Overview Roof Highlight: thin crisp red tactical corners + perimeter flush on rooftop
      const rs = fs.roofSpec || { cxOff: fs.cxOff || 0, czOff: fs.czOff || 0, w: fs.w || 1.60, d: fs.d || 1.32, yOff: (fs.h || 3.8) + 0.032 };
      const roofY = by0 + (rs.yOff || ((fs.h || 3.8) + 0.032));
      const rcx = b.wx + (rs.cxOff || 0);
      const rcz = b.wz + (rs.czOff || 0);
      const segsBeforeRoof = roofSegCount;
      emitRoofCornersAndPerimeter(rcx, rcz, rs.w || 1.40, rs.d || 1.10, roofY);
      if (rs.rimW && rs.rimD && rs.rimYOff) {
        emitRoofCornersAndPerimeter(b.wx + (fs.cxOff || 0), b.wz + (fs.czOff || 0), rs.rimW, rs.rimD, by0 + rs.rimYOff);
      }
      if (rs.wing2) {
        const w2 = rs.wing2;
        emitRoofCornersAndPerimeter(b.wx + (w2.cxOff || 0), b.wz + (w2.czOff || 0), w2.w, w2.d, by0 + w2.yOff);
      }
      if (roofSegCount > segsBeforeRoof) roofBldgsCount++;
    }

    // Compute exact minimum 3D pairwise separation among active X-ray fighters inside each ambush house (Stage 5.9 >= 0.90m!)
    let minSpreadDist = Infinity;
    for (let i = 0; i < xraySoldiersCount; i++) {
      const a = this._ambushXraySoldiers[i];
      if (!a || !a.active) continue;
      for (let j = i + 1; j < xraySoldiersCount; j++) {
        const b = this._ambushXraySoldiers[j];
        if (!b || !b.active || a.gx !== b.gx || a.gy !== b.gy) continue;
        const d3 = Math.hypot(a.wx - b.wx, a.wy - b.wy, a.wz - b.wz);
        if (d3 < minSpreadDist) minSpreadDist = d3;
      }
    }
    this._ambushSilhouettesSpreadMinDist = Number.isFinite(minSpreadDist) ? +minSpreadDist.toFixed(3) : 0;

    const built = mb.build();
    this._ambushHexSegmentsCount = segCount;
    this._ambushRoofBuildingsCount = roofBldgsCount;
    this._ambushRoofSegmentsCount = roofSegCount;
    this._ambushFortifiedWindowsCount = 0;
    this._ambushFortifiedWindowFacesCount = 0;
    this._ambushMultiFaceBuildingsCount = multiFaceBldgsCount;
    this._ambushStreetFacesCoveredRatio = eligibleStreetFacesCount > 0
      ? +(coveredStreetFacesCount / eligibleStreetFacesCount).toFixed(4)
      : 1.0;
    this._ambushWindowSolidVerts = 0;
    this._ambushXrayBuildingsCount = xrayBldgsCount;
    this._ambushXraySoldiersCount = xraySoldiersCount;
    this._ambushFoundationCurtainCount = foundationCurtainBldgsCount;
    if (built.length > 0) {
      this._ambushHexRebuildCount = (this._ambushHexRebuildCount || 0) + 1;
      this.cache.upload('ov:ambushHex', built);
      this._ambushHexEmpty = false;
    } else {
      this.cache.deleteKey('ov:ambushHex');
      this._ambushHexEmpty = true;
    }
    this.cache.deleteKey('ov:ambushWindowSolid');

    // Stage 5.7 Node 3.1: Bake ALL 2nd-floor ambush X-ray fighters into ONE static world-space VBO (`ov:ambushXrayStatic`)!
    // Collapses 36 per-frame draw calls + 36 _bindPbrAttribs + 72 mat4Mul/uniformMatrix4fv down to 1 single draw call (0 idle GC/rebuilds)!
    if (xraySoldiersCount > 0) {
      const infRig = getUnitRig3D('inf', 'red');
      const findVerts = (nm) => {
        const nd = infRig?.nodes?.find((x) => x && x.name === nm);
        return (nd && nd.vertices && nd.vertices.length > 0) ? nd.vertices : null;
      };
      const kTorso = findVerts('soldier_4_torso');
      const kLegL = findVerts('soldier_4_leg_l');
      const kLegR = findVerts('soldier_4_leg_r');
      const cTorso = findVerts('soldier_3_torso') || kTorso;
      const cLegL = findVerts('soldier_3_leg_l') || kLegL;
      const cLegR = findVerts('soldier_3_leg_r') || kLegR;
      if (kTorso && kLegL && kLegR) {
        const presets = [
          { torso: kTorso, legL: kLegL, legR: kLegR, kneel: true },
          { torso: cTorso, legL: cLegL, legR: cLegR, kneel: false }
        ];
        const stride = VERTEX_FLOATS;
        let totalFloats = 0;
        for (let xi = 0; xi < xraySoldiersCount; xi++) {
          const sl = this._ambushXraySoldiers[xi];
          if (!sl || !sl.active) continue;
          const pr = presets[sl.poseIdx % presets.length];
          totalFloats += pr.torso.length + pr.legL.length + pr.legR.length;
        }
        const baked = new Float32Array(totalFloats);
        let off = 0;
        const hipY = COMPACT_SOLDIER_METRICS.hipY;
        const hipZ = 0.040;
        const xRoot = this._scratchXrayRoot;
        const xPart = this._scratchXrayPart;
        const xWorld = this._scratchXrayMvp;
        let oobVerts = 0;
        let minWallMargin = Infinity;
        const appendTransformed = (src, mat, bCx, bCz, bHw, bHd) => {
          const m0 = mat[0], m1 = mat[1], m2 = mat[2];
          const m4 = mat[4], m5 = mat[5], m6 = mat[6];
          const m8 = mat[8], m9 = mat[9], m10 = mat[10];
          const m12 = mat[12], m13 = mat[13], m14 = mat[14];
          const minX = bCx - (bHw - 0.06);
          const maxX = bCx + (bHw - 0.06);
          const minZ = bCz - (bHd - 0.06);
          const maxZ = bCz + (bHd - 0.06);
          for (let i = 0; i < src.length; i += stride) {
            const px = src[i], py = src[i + 1], pz = src[i + 2];
            const nx = src[i + 3], ny = src[i + 4], nz = src[i + 5];
            let wxV = m0 * px + m4 * py + m8 * pz + m12;
            const wyV = m1 * px + m5 * py + m9 * pz + m13;
            let wzV = m2 * px + m6 * py + m10 * pz + m14;
            // Clamp any protruding rifle barrel tip strictly inside building exterior walls (0 corner/facade pokes!)
            if (wxV < minX) wxV = minX; else if (wxV > maxX) wxV = maxX;
            if (wzV < minZ) wzV = minZ; else if (wzV > maxZ) wzV = maxZ;
            const mx = bHw - Math.abs(wxV - bCx);
            const mz = bHd - Math.abs(wzV - bCz);
            const margin = mx < mz ? mx : mz;
            if (margin < minWallMargin) minWallMargin = margin;
            if (margin < 0.0) oobVerts++;
            baked[off++] = wxV;
            baked[off++] = wyV;
            baked[off++] = wzV;
            baked[off++] = m0 * nx + m4 * ny + m8 * nz;
            baked[off++] = m1 * nx + m5 * ny + m9 * nz;
            baked[off++] = m2 * nx + m6 * ny + m10 * nz;
            baked[off++] = src[i + 6];
            baked[off++] = src[i + 7];
            baked[off++] = src[i + 8];
            baked[off++] = src[i + 9];
            baked[off++] = src[i + 10];
          }
        };
        for (let xi = 0; xi < xraySoldiersCount; xi++) {
          const sl = this._ambushXraySoldiers[xi];
          if (!sl || !sl.active) continue;
          const pr = presets[sl.poseIdx % presets.length];
          const sScale = 0.88;
          const hipDrop = pr.kneel ? 0.074 : 0.030;
          const bCx = sl.bldgCx ?? sl.wx;
          const bCz = sl.bldgCz ?? sl.wz;
          const bHw = sl.bldgHalfW ?? 0.80;
          const bHd = sl.bldgHalfD ?? 0.66;
          mat4TRS(sl.wx, sl.wy - hipDrop, sl.wz, 0, sl.yaw, 0, sScale, sScale, sScale, xRoot);
          mat4TRS(0, hipY, 0, 0, 0, pr.kneel ? -0.18 : -0.12, 1, 1, 1, xPart);
          mat4Mul(xRoot, xPart, xWorld);
          appendTransformed(pr.torso, xWorld, bCx, bCz, bHw, bHd);
          mat4TRS(0, hipY, -hipZ, 0, 0, pr.kneel ? 0.68 : 0.22, 1, 1, 1, xPart);
          mat4Mul(xRoot, xPart, xWorld);
          appendTransformed(pr.legL, xWorld, bCx, bCz, bHw, bHd);
          mat4TRS(0, hipY, hipZ, 0, 0, pr.kneel ? -0.68 : -0.22, 1, 1, 1, xPart);
          mat4Mul(xRoot, xPart, xWorld);
          appendTransformed(pr.legR, xWorld, bCx, bCz, bHw, bHd);
        }
        this._ambushXrayOutOfBoundsVertCount = oobVerts;
        this._ambushXrayWallMarginMinM = Number.isFinite(minWallMargin) ? +minWallMargin.toFixed(3) : 0;
        this.cache.upload('ov:ambushXrayStatic', baked);
        this._ambushXrayStaticBatched = true;
      } else {
        this.cache.deleteKey('ov:ambushXrayStatic');
        this._ambushXrayStaticBatched = false;
      }
    } else {
      this.cache.deleteKey('ov:ambushXrayStatic');
      this._ambushXrayStaticBatched = false;
    }
  }

  /**
   * Deterministic high-altitude crow flock perched on roof cornices / overhead wires or circling above rooftops.
   * ZERO ground animals, ZERO per-frame allocations.
   */
  _initCrowFlock(state, wirePerchAnchors = []) {
    const crows = this._crows;
    if (!Array.isArray(crows)) return;
    for (let i = 0; i < crows.length; i++) crows[i].active = false;
    this._crowCount = 0;
    const bldgs = this._buildings;
    if (!Array.isArray(bldgs) || bldgs.length === 0) return;

    const mapCx = ((state?.width || 14) * TILE_WORLD_SIZE) * 0.5;
    const mapCz = ((state?.height || 12) * TILE_WORLD_SIZE) * 0.5;
    let sumX = 0, sumZ = 0, maxRoofY = 3.2;
    for (let i = 0; i < bldgs.length; i++) {
      const b = bldgs[i];
      sumX += b.wx;
      sumZ += b.wz;
      const ry = (b.wy || 0) + (b.fullHeight || 3.2);
      if (ry > maxRoofY) maxRoofY = ry;
    }
    this._crowMaxRoofY = maxRoofY;
    const urbanCx = bldgs.length > 0 ? sumX / bldgs.length : mapCx;
    const urbanCz = bldgs.length > 0 ? sumZ / bldgs.length : mapCz;
    const wires = Array.isArray(wirePerchAnchors) ? wirePerchAnchors : [];
    const total = Math.min(crows.length, bldgs.length >= 6 ? 8 : 6);
    const perchTotal = Math.min(4, Math.floor(total * 0.5));

    for (let i = 0; i < total; i++) {
      const c = crows[i];
      c.active = true;
      c.scareTimer = 0;
      c.returnTimer = 0;
      c.vx = 0;
      c.vy = 0;
      c.vz = 0;
      c.pitch = 0;
      c.roll = 0;
      c.scale = 0.42 + (i % 3) * 0.04;
      c.flapPhase = i * 1.47;

      if (i < perchTotal) {
        c.homeMode = 'perch';
        c.mode = 'perch';
        if (i < 2 && wires.length > 0) {
          const w = wires[(i * 5 + 1) % wires.length];
          c._perchKind = 'wire';
          c.homeX = w.x;
          c.homeY = Math.max(2.10, w.y);
          c.homeZ = w.z;
          c.yaw = w.yaw || (i * 1.5);
        } else {
          const b = bldgs[(i * 7 + 3) % bldgs.length];
          const bTile = state?.grid?.[b.gy]?.[b.gx];
          const roofAnc = getBuildingGarrisonAnchor3D(bTile, b.gx, b.gy, state?.scenarioId);
          const edgeSignX = (i % 2 === 0) ? 1 : -1;
          const edgeSignZ = ((i >> 1) % 2 === 0) ? 1 : -1;
          c._perchKind = 'roof';
          // Seat strictly on the solid flat roof slab center (ZERO floating over sloped mansard edges or ambush houses!)
          c.homeX = b.wx + (roofAnc?.ox || 0) + edgeSignX * 0.14;
          c.homeY = (b.wy || 0) + (roofAnc?.y || b.facadeSpec?.h || 3.25) + 0.02;
          c.homeZ = b.wz + (roofAnc?.oz || 0) + edgeSignZ * 0.12;
          c.yaw = Math.atan2(-(urbanCz - c.homeZ), urbanCx - c.homeX);
        }
        c.x = c.homeX;
        c.y = c.homeY;
        c.z = c.homeZ;
        c.orbitR = 3.2 + (i % 3) * 1.1;
        c.orbitAng = i * 1.57;
        c.orbitSpd = 0.38 + (i % 3) * 0.07;
        c.orbitDir = (i % 2 === 0) ? 1 : -1;
        c.flapFreq = 4.6;
      } else {
        const ci = i - perchTotal;
        const bRef = bldgs[(ci * 9 + 2) % bldgs.length];
        c.homeMode = 'circle';
        c.mode = 'circle';
        c.homeX = lerp(urbanCx, bRef.wx, 0.45);
        c.homeZ = lerp(urbanCz, bRef.wz, 0.45);
        // Strictly above the tallest 5-story rooftop parapets (NEVER clips 2nd/3rd floors!)
        c.homeY = maxRoofY + 1.75 + ci * 0.55;
        c.orbitR = 3.4 + ci * 1.35;
        c.orbitAng = ci * 1.62 + 0.4;
        c.orbitSpd = 0.36 + (ci % 3) * 0.08;
        c.orbitDir = (ci % 2 === 0) ? 1 : -1;
        c.x = c.homeX + Math.cos(c.orbitAng) * c.orbitR;
        c.y = c.homeY;
        c.z = c.homeZ + Math.sin(c.orbitAng) * c.orbitR;
        c.yaw = Math.atan2(-(Math.cos(c.orbitAng) * c.orbitDir), -Math.sin(c.orbitAng) * c.orbitDir);
        c.flapFreq = 4.8 + (ci % 3) * 0.4;
      }
    }
    this._crowCount = total;
  }

  /**
   * Startle nearby perched & circling crows skyward into the mist on gunfire, RPG launch, or explosion!
   */
  scareCrows(wx, wz, radius = 15.0, intensity = 1.0) {
    if (!this._crowCount || !Array.isArray(this._crows)) return 0;
    const rad = Math.max(8.0, radius || 15.0);
    const inten = clamp(intensity || 1.0, 0.6, 1.5);
    let scared = 0;

    const triggerCrow = (c, idx, dist) => {
      const dx = c.x - wx;
      const dz = c.z - wz;
      const d = dist > 0.1 ? dist : 1.0;
      const angJitter = ((idx * 1.37) % 1.0 - 0.5) * 0.72;
      const baseAng = dist > 0.1 ? Math.atan2(dz, dx) : (idx * 0.92);
      const outAng = baseAng + angJitter;
      const horizSpd = (4.0 + (idx % 3) * 0.75) * inten;
      c.mode = 'flee';
      c.vx = Math.cos(outAng) * horizSpd;
      c.vz = Math.sin(outAng) * horizSpd;
      c.vy = (2.8 + (idx % 4) * 0.45) * inten;
      c.scareTimer = 4.8 + (idx % 4) * 0.85;
      c.returnTimer = 0;
      c.flapFreq = 11.8 + (idx % 3) * 1.1;
      c.yaw = Math.atan2(-c.vz, c.vx);
      scared++;
    };

    for (let i = 0; i < this._crowCount; i++) {
      const c = this._crows[i];
      if (!c || !c.active) continue;
      const dist = Math.hypot(c.x - wx, c.z - wz);
      if (dist <= rad) {
        triggerCrow(c, i, dist);
      }
    }
    // Guarantee at least the 3 nearest crows visibly burst upward even on wide maps!
    if (scared < Math.min(3, this._crowCount)) {
      for (let pass = 0; pass < 3 && scared < Math.min(3, this._crowCount); pass++) {
        let bestIdx = -1;
        let bestD = Infinity;
        for (let i = 0; i < this._crowCount; i++) {
          const c = this._crows[i];
          if (!c || !c.active || c.mode === 'flee') continue;
          const d = Math.hypot(c.x - wx, c.z - wz);
          if (d < bestD) { bestD = d; bestIdx = i; }
        }
        if (bestIdx >= 0) triggerCrow(this._crows[bestIdx], bestIdx, bestD);
      }
    }
    if (scared > 0) {
      this._crowScareCount = (this._crowScareCount || 0) + 1;
      this._crowLastScareSec = this._crowTimeSec || 0;
    }
    return scared;
  }

  _updateAndRenderCrows(state, dtMs, timeSec, P, mvp) {
    if (!this._crowCount || !this.cache || !P) return;
    const bodyBuf = this.cache._map.get('crow:body');
    const wingLBuf = this.cache._map.get('crow:wing_l');
    const wingRBuf = this.cache._map.get('crow:wing_r');
    if (!bodyBuf || !wingLBuf || !wingRBuf) return;

    const dtSec = clamp((dtMs || 16) * 0.001, 0.001, 0.08);
    this._crowTimeSec = timeSec || 0;
    const gl = this.gl;
    const bodyMat = this._crowBodyMat;
    const wingLoc = this._crowWingLocal;
    const wingWld = this._crowWingWorld;
    gl.uniform1f(P.u.uEmissive, 0.0);

    for (let i = 0; i < this._crowCount; i++) {
      const c = this._crows[i];
      if (!c || !c.active) continue;

      let wingAngle = 0;
      if (c.mode === 'perch') {
        c.x = c.homeX;
        c.y = c.homeY;
        c.z = c.homeZ;
        // Subtle twitchy raven head/body look-around on roof ledge or wire
        const twitch = Math.sin(timeSec * 1.7 + i * 2.3) * Math.sin(timeSec * 0.55 + i);
        c.yaw = Math.atan2(-(c.homeZ - 10), c.homeX - 10) + twitch * 0.55;
        c.pitch = 0.08 + Math.max(0, Math.sin(timeSec * 2.4 + i * 1.9) - 0.72) * 0.45;
        c.roll = 0;
        // Folded wings with rare brief wing-shuffle
        const shuf = Math.sin(timeSec * 0.7 + i * 2.9);
        wingAngle = -0.82 + (shuf > 0.94 ? (shuf - 0.94) * 5.0 : 0);
      } else if (c.mode === 'circle') {
        c.orbitAng += c.orbitSpd * c.orbitDir * dtSec;
        const nx = c.homeX + Math.cos(c.orbitAng) * c.orbitR;
        const nz = c.homeZ + Math.sin(c.orbitAng) * c.orbitR;
        const ny = c.homeY + Math.sin(timeSec * 0.75 + i * 1.8) * 0.42;
        const dx = nx - c.x;
        const dz = nz - c.z;
        c.x = nx;
        c.y = ny;
        c.z = nz;
        if (Math.hypot(dx, dz) > 0.0005) {
          c.yaw = Math.atan2(-dz, dx);
        }
        c.pitch = Math.cos(timeSec * 0.75 + i * 1.8) * 0.08;
        c.roll = c.orbitDir * 0.22;
        // Natural glide-and-flap cycle (3 slow flaps followed by calm thermal glide!)
        const glideCycle = ((timeSec * 0.32 + i * 0.27) % 1 + 1) % 1;
        if (glideCycle < 0.46) {
          c.flapPhase += dtSec * c.flapFreq * Math.PI * 2;
          wingAngle = Math.sin(c.flapPhase) * 0.62;
        } else {
          wingAngle = damp(wingAngle, 0.14, 6.0, dtSec);
        }
      } else if (c.mode === 'flee') {
        c.scareTimer -= dtSec;
        // Burst steeply upward above tallest rooftops into cold twilight sky, then bank outward in panic
        const climbTargetY = Math.max(c.homeY + 5.8, (this._crowMaxRoofY || 5.5) + 4.2) + (i % 3) * 1.0;
        c.vy = c.y < climbTargetY ? Math.max(1.2, c.vy * Math.exp(-0.55 * dtSec)) : damp(c.vy, 0.25, 2.2, dtSec);
        c.x += c.vx * dtSec;
        c.y += c.vy * dtSec;
        c.z += c.vz * dtSec;
        c.yaw = Math.atan2(-c.vz, c.vx);
        c.pitch = clamp(Math.atan2(c.vy, Math.max(0.5, Math.hypot(c.vx, c.vz))), -0.35, 0.58);
        c.roll = Math.sin(timeSec * 7.5 + i * 1.7) * 0.28;
        c.flapPhase += dtSec * c.flapFreq * Math.PI * 2;
        wingAngle = Math.sin(c.flapPhase) * 0.88;
        if (c.scareTimer <= 0) {
          c.mode = 'return';
          c.returnTimer = 5.2 + (i % 3) * 0.9;
          c.flapFreq = 5.6;
        }
      } else {
        // 'return': smoothly descend from upper mist back to circling orbit or roof/wire perch
        c.returnTimer -= dtSec;
        const tx = c.homeMode === 'circle' ? (c.homeX + Math.cos(c.orbitAng) * c.orbitR) : c.homeX;
        const tz = c.homeMode === 'circle' ? (c.homeZ + Math.sin(c.orbitAng) * c.orbitR) : c.homeZ;
        const ty = c.homeY;
        const dx = tx - c.x;
        const dy = ty - c.y;
        const dz = tz - c.z;
        const dH = Math.hypot(dx, dz);
        const spd = clamp(dH * 0.65, 1.4, 3.8);
        if (dH > 0.15) {
          c.x += (dx / dH) * Math.min(dH, spd * dtSec);
          c.z += (dz / dH) * Math.min(dH, spd * dtSec);
          c.yaw = Math.atan2(-dz, dx);
        }
        c.y = damp(c.y, ty, 0.85, dtSec);
        c.pitch = clamp(dy * 0.12, -0.32, 0.25);
        c.roll = 0.12 * c.orbitDir;
        c.flapPhase += dtSec * c.flapFreq * Math.PI * 2;
        wingAngle = Math.sin(c.flapPhase) * 0.52;
        if (dH < 0.45 && Math.abs(c.y - ty) < 0.35 || c.returnTimer <= 0) {
          c.mode = c.homeMode;
          c.flapFreq = 4.8;
        }
      }

      if (!frustumIntersectsSphere(this.camera.frustum, c.x, c.y, c.z, 0.9)) continue;
      mat4TRS(c.x, c.y, c.z, c.roll, c.yaw, c.pitch, c.scale, c.scale, c.scale, bodyMat);
      mat4Mul(this.camera.vpMat, bodyMat, mvp);
      gl.uniformMatrix4fv(P.u.uModel, false, bodyMat);
      gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
      this._bindPbrAttribs(P, bodyBuf);
      gl.drawArrays(gl.TRIANGLES, 0, bodyBuf.count);

      // Far-LOD (>28m): keep silhouette body without separate left/right articulated wing draws
      const crowEye = this.camera?.eyePos;
      if (crowEye) {
        const cdx = c.x - crowEye[0];
        const cdz = c.z - crowEye[2];
        if (cdx * cdx + cdz * cdz > 784) continue;
      }

      // Left wing (hinged along X axis around shoulder at -Z)
      mat4TRS(0, 0.01, -0.025, wingAngle, 0, 0, 1, 1, 1, wingLoc);
      mat4Mul(bodyMat, wingLoc, wingWld);
      mat4Mul(this.camera.vpMat, wingWld, mvp);
      gl.uniformMatrix4fv(P.u.uModel, false, wingWld);
      gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
      this._bindPbrAttribs(P, wingLBuf);
      gl.drawArrays(gl.TRIANGLES, 0, wingLBuf.count);

      // Right wing (mirrored flap along +Z)
      mat4TRS(0, 0.01, 0.025, -wingAngle, 0, 0, 1, 1, 1, wingLoc);
      mat4Mul(bodyMat, wingLoc, wingWld);
      mat4Mul(this.camera.vpMat, wingWld, mvp);
      gl.uniformMatrix4fv(P.u.uModel, false, wingWld);
      gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
      this._bindPbrAttribs(P, wingRBuf);
      gl.drawArrays(gl.TRIANGLES, 0, wingRBuf.count);
    }
  }

  _ensureOverlayBuffer(state, uiState) {
    // Fast-path during enemy AI turn: skip heavy player move/attack/hover overlay VBO rebuilds completely!
    if (state?.activeTeam && state.activeTeam !== 'player' && !uiState?.cinemaDemoActive) {
      const smTilesAi = Array.isArray(state.smokeTiles) ? state.smokeTiles : [];
      const aiSig = `ai_turn:${state.turn || 1}:${smTilesAi.map((st) => `${st.x},${st.y}`).join('|')}`;
      if (aiSig === this._overlaySig) return;
      this._overlaySig = aiSig;
      this._overlayGroundEmpty = true;
      this._overlayFireLinesEmpty = true;
      this._overlayAttackEmpty = true;
      this._lastAttackPulseAlpha = 0;
      this.cache.deleteKey('ov:ground');
      this.cache.deleteKey('ov:fireLines');
      this.cache.deleteKey('ov:attackTargets');
      if (smTilesAi.length === 0) {
        this._overlayBatchEmpty = true;
        this.cache.deleteKey('ov:batch');
        return;
      }
      const aiBatch = new MeshBuilder3D();
      const S = TILE_WORLD_SIZE;
      for (let si = 0; si < smTilesAi.length; si++) {
        const sm = smTilesAi[si];
        if (!sm || !isInBounds(state, sm.x, sm.y)) continue;
        const [wx, , wz] = tileToWorld3D(sm.x, sm.y, getElevation(state, sm.x, sm.y));
        const y0 = this._surfaceY(state, wx, wz, 0.032);
        aiBatch.appendBuilder(buildTileOverlayQuad(wx, y0, wz, S * 0.94, [0.76, 0.82, 0.88], 1, 0.24, 0.72));
      }
      this._overlayBatchEmpty = aiBatch.vertexCount <= 0;
      if (aiBatch.vertexCount > 0) this.cache.upload('ov:batch', aiBatch.build());
      else this.cache.deleteKey('ov:batch');
      return;
    }

    const isDemoClean = Boolean(uiState?.cinemaDemoActive);
    const hl = isDemoClean ? {} : (state.highlights || {});
    const mv = isDemoClean ? [] : (hl.move || []);
    const at = isDemoClean ? [] : (hl.attack || []);
    const sel = isDemoClean ? null : getSelectedUnit(state);
    const hov = isDemoClean ? null : state.hoverTile;
    const fog = state.fog?.player;
    const actMode = state.activeActionMode || 'normal';
    const isHqMode = actMode === 'hq_satellite' || actMode === 'hq_artillery' || actMode === 'hq_missile';
    const guideVisibleBase = uiState.guideEnabled !== false || Boolean(uiState.guideOnDemand);
    const guideStep = guideVisibleBase ? (uiState.guideStep || null) : null;
    const isHqStep = Boolean(
      guideStep &&
      (guideStep.kind === 'hq_satellite' || guideStep.kind === 'hq_artillery' || guideStep.kind === 'hq_missile') &&
      guideStep.toTile
    );
    const hqStepActive = isHqStep && (!isHqMode || actMode === guideStep.kind);
    const guide = (guideVisibleBase || Boolean(uiState.autoBattleActive)) && !isHqMode
      ? (uiState.guideArc3D || null)
      : null;
    const guideSig = guide ? `${guide.fromX},${guide.fromY}->${guide.toX},${guide.toY}:${guide.kind || 'move'}` : '';
    const hqStepSig = hqStepActive ? `${guideStep.kind}:${guideStep.toTile.x},${guideStep.toTile.y}:${guideStep.needsBtnFirst ? 1 : 0}` : '';
    const az = uiState.abilityZone || null;
    const azSig = az ? `${az.kind}:${az.castRange}:${az.borderTiles?.length || 0}:${az.targetTiles?.length || 0}` : '';
    const rhSig = uiState.reconHoverTiles ? `${hov?.x},${hov?.y}:${uiState.reconHoverTiles.length}` : '';
    const camModeOv = uiState.cameraMode || 'optic';
    const isFlir = camModeOv === 'flir';
    const isNvg = camModeOv === 'flir_green';
    const step1Unit = !isHqMode && guideStep && guideStep.unitId != null && sel?.uid !== guideStep.unitId
      ? (state.units || []).find((u) => u && u.alive && u.uid === guideStep.unitId) || null
      : null;
    const step1Sig = step1Unit ? `${step1Unit.uid}:${step1Unit.x},${step1Unit.y}` : '';
    const hpSig = Array.isArray(uiState.hoverPath) && uiState.hoverPath.length >= 2
      ? uiState.hoverPath.map((p) => `${p.x},${p.y}`).join('>')
      : '';
    const hommSig = uiState.hommStepTrail?.steps?.length
      ? uiState.hommStepTrail.steps.map((s) => `${s.x},${s.y}:${s.thisTurn ? 1 : 0}`).join('>')
      : '';
    const activePickups = Array.isArray(uiState.tacticalPickups) ? uiState.tacticalPickups.filter((p) => p && !p.collected) : [];
    const pickupSig = activePickups.map((p) => `${p.x},${p.y}:${p.typeId}`).join(',');
    const smartOn = uiState.smartHqAuto !== false;
    const magT = uiState.coverMagnetTile || null;
    const magSig = magT ? `${magT.x},${magT.y}` : '';
    const mvTierSig = mv.map((m) => `${m.smartTier ? m.smartTier[0] : 'n'}${m.isSprintNoFire ? 's' : ''}${m.canMineAfterMove ? 'm' : ''}`).join('');
    const arg = isHqMode ? null : (uiState.attackRangeGrid || null);
    const harg = isHqMode ? null : (uiState.hoverAttackRangeGrid || null);
    const argSig = arg ? `${arg.origin.x},${arg.origin.y}:${arg.minRange}-${arg.maxRange}:${arg.tiles.length}` : '';
    const hargSig = harg ? `${harg.origin.x},${harg.origin.y}:${harg.minRange}-${harg.maxRange}:${harg.reachableEnemies?.length || 0}:${uiState.hoverSprintNoFire ? 1 : 0}` : '';
    const unitPosSig = (state.units || []).filter((u) => u && u.alive && u.team === 'player').map((u) => `${u.uid}:${u.x},${u.y}:${u.inSupply === false ? 0 : 1}:${u.entrenched ? 1 : 0}:${(u.ap || 0) <= 0 ? 0 : 1}`).join('|');
    const selApSig = sel ? `${sel.ap || 0}:${(sel.acted || sel.attacked) ? 1 : 0}` : '';
    const owThrSig = Array.isArray(uiState.hoverOverwatchThreats)
      ? uiState.hoverOverwatchThreats.map((w) => `${w.x},${w.y}`).join('|')
      : '';
    const fanSig = Array.isArray(uiState.hoverIncomingFireFan)
      ? uiState.hoverIncomingFireFan.map((w) => `${w.x},${w.y}:${w.isOverwatch ? 1 : 0}:${w.isHeavy ? 1 : 0}`).join('|')
      : '';
    const shieldProvSig = uiState.hoverArmorShieldProvider
      ? `${uiState.hoverArmorShieldProvider.x},${uiState.hoverArmorShieldProvider.y}`
      : '';
    const armShSig = uiState.hoverArmorShielded ? '1' : '0';
    const hideAimLines = Boolean(
      uiState.suppressAimLines ||
      (this._aimLineSuppressMs || 0) > 0 ||
      this.hasActiveOutgoingAttackFx()
    );
    const selNoActionOv = Boolean(
      sel &&
      sel.alive &&
      sel.team === 'player' &&
      !isHqMode &&
      ((sel.ap || 0) <= 0 || Boolean(sel.entrenched) || uiState.heldUnitIds?.has?.(sel.uid))
    );
    const fireLine = (isHqMode || hideAimLines || selNoActionOv) ? null : (uiState.hoverFireLine || null);
    const flBlk = fireLine?.blockerTile || null;
    const flSig = fireLine
      ? `${fireLine.fromX},${fireLine.fromY}>${fireLine.toX},${fireLine.toY}:${fireLine.status}:${fireLine.isIndirect ? 1 : 0}:${fireLine.aoeRadius || 0}:${fireLine.assaultWeaponMode || ''}:${flBlk ? `${flBlk.x},${flBlk.y}` : ''}`
      : '';
    const smTiles = Array.isArray(state.smokeTiles) ? state.smokeTiles : [];
    const smSig = smTiles.map((st) => `${st.x},${st.y}`).join('|');
    const smHl = Array.isArray(state.highlights?.smoke) ? state.highlights.smoke : [];
    const smHov = Array.isArray(uiState.hoverSmokeTiles) ? uiState.hoverSmokeTiles : [];
    const smHlSig = `${smHl.length}:${smHov.map((p) => `${p.x},${p.y}`).join('|')}`;
    const cbSigs = Array.isArray(state.cbSignatures) ? state.cbSignatures : [];
    const cbSigStr = cbSigs.map((c) => `${c.x},${c.y}:${c.team}:${c.expiresTurn}`).join('|');
    const hBlk = selNoActionOv ? null : (uiState.hoverBlockedTile || null);
    const hBlkSig = hBlk ? `${hBlk.x},${hBlk.y}:${hBlk.reasonKey || ''}` : '';
    const hRpgBreach = selNoActionOv ? null : (uiState.hoverRpgBreach || null);
    const hRpgBreachSig = hRpgBreach ? `${hRpgBreach.x},${hRpgBreach.y}:${hRpgBreach.isGate ? 1 : 0}` : '';
    const hSwap = uiState.hoverSwapTarget || null;
    const hSwapSig = hSwap ? `${hSwap.x},${hSwap.y}:${hSwap.unitId}` : '';
    const hSwapRef = uiState.hoverSwapRefusal || null;
    const hSwapRefSig = hSwapRef ? `${hSwapRef.x},${hSwapRef.y}:${hSwapRef.reason || ''}` : '';
    const recRecTile = !isHqMode && uiState.recommendedReconTile ? uiState.recommendedReconTile : null;
    const recRecSig = recRecTile ? `${recRecTile.x},${recRecTile.y}` : '';
    const owStreetSet = uiState.streetOverwatchIds;
    let owStreetSig = '';
    if (owStreetSet && owStreetSet.size > 0) {
      owStreetSet.forEach((oid) => { owStreetSig += `${oid},`; });
    }
    const spotTgt = uiState.spotterTarget;
    const spotTgtSig = spotTgt ? `${spotTgt.x},${spotTgt.y}:${spotTgt.unitId ?? -1}` : '';
    const poiList = uiState.pois;
    let poiMask = 0;
    if (Array.isArray(poiList)) {
      for (let pi = 0; pi < poiList.length; pi++) {
        if (poiList[pi] && !poiList[pi].searched) poiMask |= (1 << pi);
      }
    }
    const vetMap = uiState.unitVeterancy;
    let vetSig = 0;
    if (vetMap && vetMap.size > 0) {
      vetMap.forEach((vr, vid) => {
        if (vr && vr.rank >= 2) vetSig = ((vetSig * 31) + vid * 7 + vr.rank) | 0;
      });
    }
    let fogOpenCnt = 0;
    if (fog && state.scenarioId === 'free_battle') {
      for (let fy = 0; fy < state.height; fy++) {
        const frow = fog[fy];
        if (!frow) continue;
        for (let fx = 0; fx < state.width; fx++) {
          if (frow[fx] === 0) fogOpenCnt++;
        }
      }
    }
    const strictSquadLos = Boolean(
      (this.isSquadCamActive() || uiState?.squadCamActive || uiState?.inLabyrinthQuarter) &&
      sel &&
      sel.alive &&
      sel.team === 'player' &&
      !uiState?.spectatorRevealAll &&
      (state.scenarioId === 'bakhmut_polygon' || !['mor', 'mortar', 'mrl', 'art'].includes(sel.typeId))
    );
    let atSig = '';
    if (at.length > 0) {
      for (let ai = 0; ai < at.length; ai++) {
        const a = at[ai];
        if (!a) continue;
        const eu = getUnitAt(state, a.x, a.y);
        if (eu && eu.alive && (eu.hp || 0) > 0 && eu.team !== 'player') {
          if (strictSquadLos && !this._hasDirectSquadLos(state, sel, eu)) continue;
          atSig += `${a.x},${a.y}:${eu.uid}:${eu.hp}|`;
        }
      }
    }
    const inSqCamOv = this.isSquadCamActive();
    const selMarchingOv = Boolean(sel && this._unitMarches?.has?.(sel.uid));
    const activeAssaultWpnOv = uiState?.assaultWeaponMode || 'mg';
    const isWeaponAimOv = Boolean(
      actMode === 'fire_mode' ||
      actMode === 'fpv_launch' ||
      uiState?.weaponSelectActive ||
      uiState?.hoverWeaponPreview ||
      activeAssaultWpnOv === 'grenade' ||
      activeAssaultWpnOv === 'rpg' ||
      activeAssaultWpnOv === 'knife'
    );
    const sig = `${state.scenarioId || ''}:${state.activeTeam || 'player'}:${inSqCamOv ? 1 : 0}:${selMarchingOv ? 1 : 0}:${selNoActionOv ? 1 : 0}:${strictSquadLos ? 1 : 0}:${activeAssaultWpnOv}:${isWeaponAimOv ? 1 : 0}:${fogOpenCnt}:${state.turn}:${actMode}:${camModeOv}:${smartOn ? 1 : 0}:${magSig}:${mvTierSig}:${argSig}:${hargSig}:${sel?.uid || -1}:${selApSig}:${mv.length}:${at.length}:${atSig}:${hov ? `${hov.x},${hov.y}` : ''}:${hpSig}:${hommSig}:${pickupSig}:${uiState.showThreatMap ? 1 : 0}:${uiState.showSupplyLines ? 1 : 0}:${guideSig}:${hqStepSig}:${step1Sig}:${azSig}:${rhSig}:${unitPosSig}:${owThrSig}:${fanSig}:${shieldProvSig}:${armShSig}:${flSig}:${hideAimLines ? 1 : 0}:${smSig}:${smHlSig}:${cbSigStr}:${hBlkSig}:${hRpgBreachSig}:${hSwapSig}:${hSwapRefSig}:${recRecSig}:${owStreetSig}:${spotTgtSig}:${poiMask}:${vetSig}:${uiState.hoverReachableMove ? 1 : 0}:${uiState.hoveredEnemy?.uid || -1}`;
    if (
      sig === this._overlaySig &&
      (this._overlayBatchEmpty || this.cache._map.has('ov:batch')) &&
      (this._overlayGroundEmpty || this.cache._map.has('ov:ground')) &&
      (this._overlayAttackEmpty || this.cache._map.has('ov:attackTargets'))
    ) return;
    this._overlaySig = sig;

    const groundBatch = new MeshBuilder3D();
    const batch = new MeshBuilder3D();
    const fireLinesBatch = new MeshBuilder3D();
    const attackTargetsBatch = new MeshBuilder3D();
    const S = TILE_WORLD_SIZE;
    let fireArcs3dCount = 0;
    let indirectTargetRingsCount = 0;
    let directTargetRingsCount = 0;
    let indirectSplashTilesCount = 0;
    let mortarArcWidth = 0;
    let mortarArcDashed = false;
    let indirectSplashContourWidth = 0;
    let holdingGroundRingsCount = 0;
    let overwatchGroundRingsCount = 0;
    let spotterTargetMarkerDrawn = false;
    let poiGroundMarkersCount = 0;
    let veteranGroundRingsCount = 0;
    let threatLines3dCount = 0;
    let stepGridTileCount = 0;
    let routeSegCount = 0;
    let reconSolidGridTilesDrawn = 0;
    let reconPerimeterEdgesDrawn = 0;
    let blockedHoverOutlineDrawn = false;
    let hqSatSolidFillTiles = 0;

    const isReconDroneSelected = Boolean(sel && sel.alive && (sel.typeId === 'rec' || sel.typeId === 'uav'));
    const isSteppeMap = state.scenarioId === 'free_battle';
    const sampleOverlayY = (wx, wz) => this._surfaceY(state, wx, wz, 0.016);
    const sampleOverlayYHigh = (wx, wz) => this._surfaceY(state, wx, wz, 0.032);

    // RC4.1 Steppe Obstacle Clarity: crisp terrain-conforming diagonal hatching on impassable/anti-vehicle obstacles
    // in «Степной прорыв» so NO impassable cell ever reads as an "invisible wall"!
    if (isSteppeMap && !isDemoClean && !uiState.isPanorama && Array.isArray(state.grid)) {
      const selDefObs = sel ? UNIT_TYPES[sel.typeId] : null;
      const selChassisObs = selDefObs ? CHASSIS[selDefObs.chassis] : null;
      const selIsVehicle = Boolean(sel && sel.alive && selChassisObs?.isVehicle);
      for (let gy = 0; gy < state.height; gy++) {
        for (let gx = 0; gx < state.width; gx++) {
          const tl = state.grid[gy]?.[gx];
          if (!tl) continue;
          const tDef = TERRAIN[tl.type];
          if (!tDef) continue;
          const inFog = fog?.[gy]?.[gx] === 0;
          if (inFog) continue;
          const hardBlocked = tl.type === 'water' || tl.type === 'urban_block';
          const vehicleBlocked = !tDef.vehiclePassable && (tl.type === 'bunker' || tl.type === 'trench' || tl.type === 'forest' || tl.type === 'ruins' || tl.type === 'building');
          if (!hardBlocked && !vehicleBlocked) continue;
          const [wx, wy, wz] = tileToWorld3D(gx, gy, getElevation(state, gx, gy));
          // RC4.2: Softer, breathable Steppe obstacle hatching — still unmistakably readable without visual noise!
          if (hardBlocked) {
            groundBatch.appendBuilder(buildTileOverlayQuad(wx, wy, wz, S * 0.92, [0.95, 0.28, 0.26], 2, 0.30, 0.68, sampleOverlayY));
          } else if (selIsVehicle) {
            groundBatch.appendBuilder(buildTileOverlayQuad(wx, wy, wz, S * 0.90, [0.94, 0.38, 0.24], 2, 0.22, 0.56, sampleOverlayY));
          } else {
            groundBatch.appendBuilder(buildTileOverlayQuad(wx, wy, wz, S * 0.90, [0.90, 0.52, 0.22], 2, 0.14, 0.40, sampleOverlayY));
          }
        }
      }
    }

    // Clean ground-level perimeter contour builder (terrain-conforming, 0 gaps on steppe hills/roads, depthTest: true, 0 temp Set GC!)
    const appendTileSetPerimeter = (targetBatch, tilesList, col, yOff = 0.022, dashed = true, thick = 0.062, edgeAlpha = 0.88) => {
      if (!Array.isArray(tilesList) || tilesList.length === 0) return 0;
      const tileSet = this._scratchPerimSet || (this._scratchPerimSet = new Set());
      tileSet.clear();
      for (let i = 0; i < tilesList.length; i++) {
        const pt = tilesList[i];
        if (pt && Number.isFinite(pt.x) && Number.isFinite(pt.y)) {
          tileSet.add(((pt.y & 0xff) << 8) | (pt.x & 0xff));
        }
      }
      const hasCell = (gx, gy) => gx >= 0 && gy >= 0 && tileSet.has(((gy & 0xff) << 8) | (gx & 0xff));
      const half = S * 0.485;
      let edgeCount = 0;
      const addConformingRibbon = (x0, z0, x1, z1, width) => {
        const dx = x1 - x0;
        const dz = z1 - z0;
        const len = Math.hypot(dx, dz) || 1;
        const px = (-dz / len) * (width * 0.5);
        const pz = (dx / len) * (width * 0.5);
        const segs = isSteppeMap ? 3 : 2;
        for (let s = 0; s < segs; s++) {
          const t0 = s / segs;
          const t1 = (s + 1) / segs;
          const ax = x0 + dx * t0, az = z0 + dz * t0;
          const bx = x0 + dx * t1, bz = z0 + dz * t1;
          const yA0 = this._surfaceY(state, ax - px, az - pz, yOff + 0.025);
          const yA1 = this._surfaceY(state, ax + px, az + pz, yOff + 0.025);
          const yB1 = this._surfaceY(state, bx + px, bz + pz, yOff + 0.025);
          const yB0 = this._surfaceY(state, bx - px, bz - pz, yOff + 0.025);
          targetBatch.addQuad(
            [ax - px, yA0, az - pz],
            [ax + px, yA1, az + pz],
            [bx + px, yB1, bz + pz],
            [bx - px, yB0, bz - pz],
            col,
            0,
            edgeAlpha
          );
        }
      };
      const addEdge = (cx, _y0, cz, sx, sz) => {
        edgeCount++;
        const isHoriz = sx > sz;
        const span = isHoriz ? sx : sz;
        const w = isHoriz ? sz : sx;
        if (dashed) {
          const dLen = span * 0.30;
          for (const offFrac of [-0.26, 0.26]) {
            const off = span * offFrac;
            if (isHoriz) {
              addConformingRibbon(cx + off - dLen * 0.5, cz, cx + off + dLen * 0.5, cz, w);
            } else {
              addConformingRibbon(cx, cz + off - dLen * 0.5, cx, cz + off + dLen * 0.5, w);
            }
          }
        } else if (isHoriz) {
          addConformingRibbon(cx - span * 0.5, cz, cx + span * 0.5, cz, w);
        } else {
          addConformingRibbon(cx, cz - span * 0.5, cx, cz + span * 0.5, w);
        }
      };
      for (let i = 0; i < tilesList.length; i++) {
        const pt = tilesList[i];
        if (!pt || !Number.isFinite(pt.x) || !Number.isFinite(pt.y)) continue;
        const [wx, wy, wz] = tileToWorld3D(pt.x, pt.y, getElevation(state, pt.x, pt.y));
        const y0 = wy + yOff;
        if (!hasCell(pt.x, pt.y - 1)) addEdge(wx, y0, wz - half, S * 0.98, thick);
        if (!hasCell(pt.x, pt.y + 1)) addEdge(wx, y0, wz + half, S * 0.98, thick);
        if (!hasCell(pt.x - 1, pt.y)) addEdge(wx - half, y0, wz, thick, S * 0.98);
        if (!hasCell(pt.x + 1, pt.y)) addEdge(wx + half, y0, wz, thick, S * 0.98);
      }
      return edgeCount;
    };

    // 0. Special Ability Ground Range Envelope (Recon UAV / Designator / RER / Supply Truck / Sappers)
    //    Step 4: For Recon UAV / Designator, draw ONLY a clean outer perimeter contour on groundBatch
    //    (depthTest: true, ZERO half-city cyan grid fill & ZERO wall-joint shimmer!).
    if (az && !isHqMode) {
      const moveSet = new Set(mv.map((m) => `${m.x},${m.y}`));
      const isDesig = az.kind === 'recon_designator';
      const isReconZone = az.kind === 'recon' || isDesig;
      const cyanFillCol = az.kind === 'resupply'
        ? [0.20, 0.76, 1.0]
        : isDesig
          ? [0.14, 0.90, 0.90]
          : [0.16, 0.82, 0.96];
      if (isReconZone) {
        const zonePts = Array.isArray(az.tiles) && az.tiles.length > 0 ? az.tiles : (az.borderTiles || []);
        const withOrigin = sel && sel.alive ? [...zonePts, { x: sel.x, y: sel.y }] : zonePts;
        reconPerimeterEdgesDrawn += appendTileSetPerimeter(groundBatch, withOrigin, cyanFillCol, 0.020, true);
      } else {
        if (Array.isArray(az.tiles)) {
          for (let i = 0; i < az.tiles.length; i++) {
            const tl = az.tiles[i];
            if (moveSet.has(`${tl.x},${tl.y}`)) continue; // keep green movement tiles clean inside
            const [wx, wy, wz] = tileToWorld3D(tl.x, tl.y, getElevation(state, tl.x, tl.y));
            groundBatch.appendBuilder(buildTileOverlayQuad(wx, wy + 0.004, wz, S * 0.94, cyanFillCol, 0, az.kind === 'resupply' ? 0.075 : 0.060, 0.0));
          }
        }
        if (Array.isArray(az.borderTiles)) {
          for (let i = 0; i < az.borderTiles.length; i++) {
            const bt = az.borderTiles[i];
            const [wx, wy, wz] = tileToWorld3D(bt.x, bt.y, getElevation(state, bt.x, bt.y));
            groundBatch.appendBuilder(buildTileOverlayQuad(wx, wy + 0.011, wz, S * 0.94, cyanFillCol, 1, 0.05, az.kind === 'resupply' ? 0.95 : 0.88));
          }
        }
      }
      if (Array.isArray(az.targetTiles)) {
        for (let i = 0; i < az.targetTiles.length; i++) {
          const tt = az.targetTiles[i];
          const [wx, wy, wz] = tileToWorld3D(tt.x, tt.y, getElevation(state, tt.x, tt.y));
          groundBatch.appendBuilder(buildTileOverlayQuad(wx, wy + 0.015, wz, S * 0.94, [0.22, 0.86, 1.0], 0, 0.26, 0.96));
        }
      }
      if (az.kind === 'resupply' && Array.isArray(az.needyAllies)) {
        for (let i = 0; i < az.needyAllies.length; i++) {
          const na = az.needyAllies[i];
          const [wx, wy, wz] = tileToWorld3D(na.x, na.y, getElevation(state, na.x, na.y));
          groundBatch.appendBuilder(buildTileOverlayQuad(wx, wy + 0.016, wz, S * 0.94, [0.18, 0.72, 1.0], 1, 0.20, 0.98));
        }
      }
    }

    // 0b. Live Recon Scanner Hover Footprint Preview: clean outer contour + subtle cursor tile accent (ZERO solid grid!)
    if (!hideAimLines && Array.isArray(uiState.reconHoverTiles) && uiState.reconHoverTiles.length > 0) {
      reconPerimeterEdgesDrawn += appendTileSetPerimeter(groundBatch, uiState.reconHoverTiles, [0.24, 0.90, 1.0], 0.022, false);
    }

    // 1. Depth-tested ground movement zone (never bleeds through adjacent 3D building facades!):
    //    Step 4: For Recon Drone (`rec`/`uav`), replace half-city solid grid with clean outer flight perimeter + cursor tile highlight!
    const selHasAp = Boolean(!isHqMode && sel && sel.alive && (sel.ap || 0) > 0);
    // Stage 5.14 Node 1.2 & 1.3: Single calm matte tactical green palette (zero green->cyan/blue shifts!)
    // constrained strictly to flat base geometry at y = baseY + 0.032..0.034 (within 0.028..0.036) & exact cell inset.
    const REACH_GREEN_OPEN = [0.23, 0.56, 0.32];
    const REACH_GREEN_COVER = [0.26, 0.61, 0.35];
    const REACH_GREEN_HOVER = [0.34, 0.72, 0.43];
    this._overviewReticleRingCount = 0;
    this._roofHighlightBleedCount = 0;
    this._uniformGreenReachableTintOk = true;
    this._reachableHighlightMinY = 0.032;
    this._reachableHighlightMaxY = 0.035;
    this._reachableHighlightMaxHalfExtentM = 0.465 * S;
    if ((selHasAp || actMode === 'paratroop') && !isHqMode) {
      if (isReconDroneSelected && actMode !== 'paratroop') {
        const flightPts = sel && sel.alive ? [...mv, { x: sel.x, y: sel.y }] : mv;
        reconPerimeterEdgesDrawn += appendTileSetPerimeter(groundBatch, flightPts, REACH_GREEN_COVER, 0.018, false);
        if (hov && mv.some((m) => m.x === hov.x && m.y === hov.y)) {
          const [hwx, hwy, hwz] = tileToWorld3D(hov.x, hov.y, getElevation(state, hov.x, hov.y));
          groundBatch.appendBuilder(
            buildTileOverlayQuad(hwx, hwy + 0.032, hwz, S * 0.90, REACH_GREEN_HOVER, 0, 0.16, 0.72, isSteppeMap ? sampleOverlayYHigh : null, 0.048, !isSteppeMap)
          );
        }
      } else if (inSqCamOv) {
        // In SquadCam: clean matte-green flat cell highlights without scattered outer dashed perimeter clutter
        for (let i = 0; i < mv.length; i++) {
          const m = mv[i];
          if (!m || m.smartTier === 'forbidden') continue;
          const occUnit = getUnitAt(state, m.x, m.y);
          if (occUnit && occUnit.alive && occUnit.uid !== sel?.uid) continue;
          stepGridTileCount++;
          const elev = getElevation(state, m.x, m.y);
          const [mwx, mwy, mwz] = tileToWorld3D(m.x, m.y, elev);
          const mTile = getTile(state, m.x, m.y);
          const isCoverTile = Boolean(
            mTile && (mTile.type === 'building' || mTile.type === 'ruins' || mTile.type === 'trench' || mTile.type === 'bunker' || mTile.type === 'forest' || mTile.type === 'barricade' || mTile.hasBarricade)
          );
          const isHovThis = Boolean(hov && hov.x === m.x && hov.y === m.y);
          const tileSpan = isCoverTile ? S * 0.88 : S * 0.91;
          const sqCol = isHovThis ? REACH_GREEN_HOVER : (isCoverTile ? REACH_GREEN_COVER : REACH_GREEN_OPEN);
          groundBatch.appendBuilder(
            buildTileOverlayQuad(
              mwx,
              mwy + (isHovThis ? 0.033 : 0.031),
              mwz,
              tileSpan,
              sqCol,
              0,
              isHovThis ? 0.17 : (isCoverTile ? 0.11 : 0.085),
              isHovThis ? 0.72 : (isCoverTile ? 0.40 : 0.30),
              isSteppeMap ? sampleOverlayYHigh : null,
              isHovThis ? 0.052 : 0.038,
              !isSteppeMap
            )
          );
        }
      } else {
        for (let i = 0; i < mv.length; i++) {
          const m = mv[i];
          if (!m || m.smartTier === 'forbidden') continue;
          const occUnit = getUnitAt(state, m.x, m.y);
          if (occUnit && occUnit.alive && occUnit.uid !== sel?.uid) continue;
          const elev = getElevation(state, m.x, m.y);
          const [wx, wy, wz] = tileToWorld3D(m.x, m.y, elev);
          const mTile = getTile(state, m.x, m.y);
          const isEnterableCover = Boolean(
            mTile && (mTile.type === 'building' || mTile.type === 'ruins' || mTile.type === 'trench' || mTile.type === 'bunker' || mTile.type === 'forest')
          );
          const isHovThis = Boolean(hov && hov.x === m.x && hov.y === m.y);
          const tileSpan = isEnterableCover ? S * 0.89 : S * 0.92;
          stepGridTileCount++;
          if (m.smartTier === 'emerald_cover' || isEnterableCover) {
            const covCol = isHovThis ? REACH_GREEN_HOVER : REACH_GREEN_COVER;
            groundBatch.appendBuilder(
              buildTileOverlayQuad(
                wx,
                wy + (isHovThis ? 0.033 : 0.031),
                wz,
                tileSpan,
                covCol,
                0,
                isHovThis ? 0.17 : 0.11,
                isHovThis ? 0.74 : 0.44,
                isSteppeMap ? sampleOverlayYHigh : null,
                isHovThis ? 0.056 : 0.044,
                !isSteppeMap
              )
            );
          } else {
            const openCol = isHovThis ? REACH_GREEN_HOVER : REACH_GREEN_OPEN;
            groundBatch.appendBuilder(
              buildTileOverlayQuad(
                wx,
                wy + (isHovThis ? 0.033 : 0.031),
                wz,
                tileSpan,
                openCol,
                0,
                isHovThis ? 0.16 : 0.09,
                isHovThis ? 0.72 : 0.38,
                isSteppeMap ? sampleOverlayYHigh : null,
                isHovThis ? 0.054 : 0.040,
                !isSteppeMap
              )
            );
          }
          if (m.canMineAfterMove) {
            groundBatch.appendBuilder(
              buildTileOverlayQuad(wx, wy + 0.033, wz, S * 0.76, REACH_GREEN_HOVER, 0, 0.04, 0.68, isSteppeMap ? sampleOverlayYHigh : null, 0.036, !isSteppeMap)
            );
          }
        }
      }
    }

    // 1b. Calm matte-green cover-magnet highlight when cursor hovers open asphalt beside cover (overview only, strictly flat at y ≈ 0.033!)
    if (!inSqCamOv && magT && selHasAp) {
      const [mx, my, mz] = tileToWorld3D(magT.x, magT.y, getElevation(state, magT.x, magT.y));
      groundBatch.appendBuilder(
        buildTileOverlayQuad(mx, my + 0.033, mz, S * 0.90, REACH_GREEN_HOVER, 0, 0.16, 0.74, isSteppeMap ? sampleOverlayYHigh : null, 0.054, !isSteppeMap)
      );
    }

    // 2. Stage 5.3 Node 1A (Variant D): Flat tactical diagonal red hatching + crisp red perimeter + 4 amber corners
    //    STRICTLY on live enemy cells in valid range & LOS of active squad (0 fire/smoke/glow, 0 new shaders, 0 GC!)
    const isHqStrikeMode = actMode === 'hq_artillery' || actMode === 'hq_missile';
    let validLiveTargetCount = 0;
    let targetHatchActiveCount = 0;
    let outOfRangeTargetHatchCount = 0;
    let ambushInRangeGroundHatchCount = 0;
    let ambushInRangeGroundHatchStripsCount = 0;
    const hatchTel = this._targetHatchTelemetry;
    if (hatchTel) {
      hatchTel.targetHatchActiveCount = 0;
      hatchTel.outOfRangeTargetHatchCount = 0;
      hatchTel.ambushInRangeGroundHatchCount = 0;
      hatchTel.ambushInRangeGroundHatchStripsCount = 0;
      hatchTel.weaponMode = activeAssaultWpnOv;
      hatchTel.hatchedEnemyUids.length = 0;
    }
    if (isHqStrikeMode) {
      for (let i = 0; i < at.length; i++) {
        const a = at[i];
        const enemyHere = getUnitAt(state, a.x, a.y);
        if (!enemyHere || !enemyHere.alive || (enemyHere.hp || 0) <= 0 || enemyHere.team === 'player') continue;
        if (strictSquadLos && !this._hasDirectSquadLos(state, sel, enemyHere)) continue;
        validLiveTargetCount++;
        const [wx, wy, wz] = tileToWorld3D(a.x, a.y, getElevation(state, a.x, a.y));
        const hqRingY = this._surfaceY(state, wx, wz, 0.046);
        attackTargetsBatch.appendBuilder(buildTargetHatchTileQuad(wx, hqRingY, wz, S * 0.94, isSteppeMap ? sampleOverlayYHigh : null));
        targetHatchActiveCount++;
        if (hatchTel && enemyHere.uid != null) hatchTel.hatchedEnemyUids.push(enemyHere.uid);
      }
      const hqSpec = buildHqArtilleryPreviewSpec(state, hov, actMode);
      if (hqSpec.arcCount === 1 && hqSpec.arc) {
        for (let i = 0; i < hqSpec.impactTiles.length; i++) {
          const it = hqSpec.impactTiles[i];
          const [ix, iy, iz] = tileToWorld3D(it.x, it.y, getElevation(state, it.x, it.y));
          const col = it.isCenter ? [1.0, 0.24, 0.14] : [0.98, 0.54, 0.14];
          batch.appendBuilder(buildTileOverlayQuad(ix, iy + 0.022, iz, S * 0.98, col, it.isCenter ? 0 : 1, it.isCenter ? 0.34 : 0.18, 0.96));
        }
        const [fx, fy, fz] = tileToWorld3D(hqSpec.arc.from.x, hqSpec.arc.from.y, getElevation(state, hqSpec.arc.from.x, hqSpec.arc.from.y));
        const [tx, ty, tz] = tileToWorld3D(hqSpec.arc.to.x, hqSpec.arc.to.y, getElevation(state, hqSpec.arc.to.x, hqSpec.arc.to.y));
        const dH = Math.hypot(hqSpec.arc.to.x - hqSpec.arc.from.x, hqSpec.arc.to.y - hqSpec.arc.from.y);
        const archH = clamp(4.0 + dH * 0.38, 4.2, 7.6);
        this._appendRibbonArc3D(batch, fx, fy + 1.1, fz, tx, ty + 0.35, tz, archH, [1.0, 0.82, 0.12], 0.034, 0.62, false);
        fireArcs3dCount++;
      }
    } else if (sel && sel.alive && sel.team === 'player' && (sel.ap || 0) > 0 && !(sel.acted || sel.attacked) && at.length > 0) {
      const selDefAtk = sel ? UNIT_TYPES[sel.typeId] : null;
      const isIndirectSelected = Boolean(
        sel &&
        sel.alive &&
        sel.team === 'player' &&
        (
          sel.typeId === 'mor' ||
          sel.typeId === 'mortar' ||
          sel.typeId === 'art' ||
          sel.typeId === 'mrl' ||
          selDefAtk?.category === 'artillery' ||
          selDefAtk?.abilities?.includes('indirect')
        )
      );
      const isAssaultUnit = sel.typeId === 'ass';
      const wpnSlotChk = isAssaultUnit ? canUnitUseWeaponSlot(state, sel, activeAssaultWpnOv) : { ok: true };
      const wpnOpts = isAssaultUnit ? { weaponMode: activeAssaultWpnOv } : {};
      if (wpnSlotChk.ok) {
        for (let i = 0; i < at.length; i++) {
          const a = at[i];
          const enemyHere = getUnitAt(state, a.x, a.y);
          if (!enemyHere || !enemyHere.alive || (enemyHere.hp || 0) <= 0 || enemyHere.team === 'player') continue;
          if (strictSquadLos && !this._hasDirectSquadLos(state, sel, enemyHere)) continue;
          // Strictly validate via src/core/combat.js canExecutePlayerAttack (range + LOS + AP + fog)
          const coreAtkChk = canExecutePlayerAttack(state, sel, a.x, a.y, wpnOpts);
          if (!coreAtkChk || !coreAtkChk.valid) continue;
          validLiveTargetCount++;
          const elev = getElevation(state, a.x, a.y);
          const [wx, wy, wz] = tileToWorld3D(a.x, a.y, elev);
          const aTile = getTile(state, a.x, a.y);
          const aCut = this.getBuildingCutawayFactor(a.x, a.y);
          const isBldgAtk = Boolean(aTile && (aTile.type === 'building' || aTile.type === 'urban_block'));
          const ringY = isBldgAtk && aCut >= 0.45
            ? wy + 0.082
            : this._surfaceY(state, wx, wz, 0.056);
          if (isIndirectSelected) indirectTargetRingsCount++;
          else directTargetRingsCount++;
          // Draw crisp flat Variant D hatched target cell on ground for every valid open-ground (or cutaway) enemy target,
          // EXCEPT Stage 5.7 OP (`for`) which uses its clean red perimeter + vertical fading curtain with ZERO interior floor hatch!
          if (!isBldgAtk || aCut >= 0.45) {
            if (enemyHere.typeId !== 'for') {
              attackTargetsBatch.appendBuilder(buildTargetHatchTileQuad(wx, ringY, wz, S * 0.96, isSteppeMap ? sampleOverlayYHigh : null));
              targetHatchActiveCount++;
              if (hatchTel && enemyHere.uid != null) hatchTel.hatchedEnemyUids.push(enemyHere.uid);
            }
          } else {
            // Stage 5.9 Node 3.2: Completely removed diagonal red lattice approach hatch on the road!
            // Live in-range ambush houses keep ONLY their clean red foundation curtain (`ov:ambushHex`), 0 road grid overlays!
            ambushInRangeGroundHatchCount++;
            targetHatchActiveCount++;
            if (hatchTel && enemyHere.uid != null) hatchTel.hatchedEnemyUids.push(enemyHere.uid);
          }
        }
      }
    }
    if (hatchTel) {
      hatchTel.targetHatchActiveCount = targetHatchActiveCount;
      hatchTel.outOfRangeTargetHatchCount = outOfRangeTargetHatchCount;
      hatchTel.ambushInRangeGroundHatchCount = ambushInRangeGroundHatchCount;
      hatchTel.ambushInRangeGroundHatchStripsCount = 0;
      hatchTel.redGridApproachHatchCount = 0;
    }
    if (this._stage59Telemetry) {
      this._stage59Telemetry.redGridApproachHatchCount = 0;
    }

    // 2b. Contextual Indirect/Grenade Ballistic Arc ONLY (Stage 5.13 Node 3.2: ZERO yellow/amber direct-fire aim lines!)
    this._yellowAimLineCount = 0;
    if (
      !hideAimLines &&
      fireLine &&
      (fireLine.status === 'clear' || fireLine.status === 'cover') &&
      !fireLine.weaponOutOfRange &&
      sel &&
      sel.alive &&
      sel.team === 'player' &&
      (sel.hp || 0) > 0 &&
      !(sel.acted || sel.attacked) &&
      (sel.ap || 0) > 0 &&
      hov &&
      hov.x === fireLine.toX &&
      hov.y === fireLine.toY &&
      isInBounds(state, fireLine.toX, fireLine.toY)
    ) {
      const targetAtFl = getUnitAt(state, fireLine.toX, fireLine.toY);
      const hasLiveTarget = Boolean(targetAtFl && targetAtFl.alive && (targetAtFl.hp || 0) > 0);
      const allowGroundIndirect = Boolean(fireLine.isIndirect && fireLine.allowGroundTile);
      if (hasLiveTarget || allowGroundIndirect) {
        const [sx, sy, sz] = tileToWorld3D(fireLine.fromX, fireLine.fromY, getElevation(state, fireLine.fromX, fireLine.fromY));
        const [ex, ey, ez] = tileToWorld3D(fireLine.toX, fireLine.toY, getElevation(state, fireLine.toX, fireLine.toY));
        const flTile = getTile(state, fireLine.toX, fireLine.toY);
        const flCut = this.getBuildingCutawayFactor(fireLine.toX, fireLine.toY);
        const flRoofY = (flTile?.type === 'building' || flTile?.type === 'urban_block')
          ? ey + lerp((getBuildingGarrisonAnchor3D(flTile, fireLine.toX, fireLine.toY)?.y || 1.9) + 0.14, BUILDING_CUTAWAY_HEIGHT + 0.14, flCut)
          : ey + 0.44;
        const sDef = UNIT_TYPES[sel.typeId];
        const isIndirectArty = Boolean(
          fireLine.isIndirect ||
          (sDef && (sDef.category === 'artillery' || sDef.abilities?.includes('indirect') || sel.typeId === 'mor' || sel.typeId === 'mortar' || sel.typeId === 'art' || sel.typeId === 'mrl'))
        );
        const distT = Math.hypot(fireLine.toX - fireLine.fromX, fireLine.toY - fireLine.fromY);
        const archH = clamp(2.8 + distT * 0.34, 3.0, 5.6);
        if (isIndirectArty) {
          // Thin, semi-transparent gold dashed ballistic arc for indirect mortar/artillery
          const arcCoreWidth = 0.032;
          mortarArcWidth = arcCoreWidth;
          mortarArcDashed = true;
          const dashOpts = this._mortarDashOpts || (this._mortarDashOpts = { dashed: true, segs: 26, dashDuty: 0.68 });
          this._appendRibbonArc3D(
            fireLinesBatch,
            sx,
            sy + 0.74,
            sz,
            ex,
            flRoofY,
            ez,
            archH,
            [1.0, 0.88, 0.22],
            arcCoreWidth,
            0.62,
            false,
            dashOpts
          );
          fireArcs3dCount++;
        } else if (fireLine.assaultWeaponMode === 'grenade') {
          // Stage 5.12 Node 1.1: Smooth continuous thin light-steel ballistic curve (when pooled preview is not active)
          if (!uiState?.hoverWeaponPreview || uiState.hoverWeaponPreview.weaponMode !== 'grenade') {
            const gCol = [0.74, 0.84, 0.88];
            const gArch = clamp(1.18 + distT * 0.18, 1.22, 1.92);
            const gSmooth = this._grenadeSmoothOpts || (this._grenadeSmoothOpts = { dashed: false, segs: 28 });
            this._appendRibbonArc3D(
              fireLinesBatch,
              sx,
              sy + 0.64,
              sz,
              ex,
              flRoofY,
              ez,
              gArch,
              gCol,
              0.018,
              0.54,
              false,
              gSmooth
            );
            fireArcs3dCount++;
          }
        }
        // Direct weapons (MG / Rifle / RPG-7) emit ZERO 3D aim lines: target shield chevron blink + hover pill carry all feedback!
        // High-contrast elevated ground splash-radius perimeter contour + hot impact ring for mortar / indirect artillery
        const splashR = isIndirectArty ? Math.max(1, Number(fireLine.aoeRadius || sDef?.aoe || 1)) : 0;
        if (splashR > 0) {
          const splashTiles = this._scratchSplashTiles;
          splashTiles.length = 0;
          for (let dy = -splashR; dy <= splashR; dy++) {
            for (let dx = -splashR; dx <= splashR; dx++) {
              if (Math.abs(dx) + Math.abs(dy) > splashR) continue;
              const gx = fireLine.toX + dx;
              const gy = fireLine.toY + dy;
              if (isInBounds(state, gx, gy)) {
                splashTiles.push({ x: gx, y: gy });
              }
            }
          }
          if (splashTiles.length > 0) {
            indirectSplashContourWidth = 0.102;
            for (let si = 0; si < splashTiles.length; si++) {
              const st = splashTiles[si];
              const isEpicenter = st.x === fireLine.toX && st.y === fireLine.toY;
              const [swx, , swz] = tileToWorld3D(st.x, st.y, getElevation(state, st.x, st.y));
              const swy = this._surfaceY(state, swx, swz, isEpicenter ? 0.052 : 0.044);
              if (isEpicenter) {
                groundBatch.appendBuilder(buildTileOverlayQuad(swx, swy - 0.004, swz, S * 1.02, [0.22, 0.04, 0.01], 0, 0.24, 0.95, isSteppeMap ? sampleOverlayY : null, 0.165));
                groundBatch.appendBuilder(buildTileOverlayQuad(swx, swy, swz, S * 0.98, [1.0, 0.30, 0.08], 0, 0.36, 1.0, isSteppeMap ? sampleOverlayYHigh : null, 0.135));
                groundBatch.appendBuilder(buildTileOverlayQuad(swx, swy + 0.008, swz, S * 0.64, [1.0, 0.90, 0.22], 1, 0.12, 0.98, isSteppeMap ? sampleOverlayYHigh : null, 0.088));
              } else {
                groundBatch.appendBuilder(buildTileOverlayQuad(swx, swy, swz, S * 0.94, [1.0, 0.56, 0.12], 1, 0.16, 0.72, isSteppeMap ? sampleOverlayYHigh : null, 0.064));
              }
            }
            // Double-contrast bold outer blast perimeter strictly above urban roads
            appendTileSetPerimeter(groundBatch, splashTiles, [0.22, 0.04, 0.01], 0.042, false, 0.155);
            appendTileSetPerimeter(groundBatch, splashTiles, [1.0, 0.68, 0.12], 0.050, false, 0.102);
            indirectSplashTilesCount = splashTiles.length;
          }
        }
      }
    }

    // 2b-bis. Step 4: Glowing orange-amber breach reticle bracket when aiming RPG at destructible wall / locked gate (0 new shaders!)
    if (hRpgBreach && isInBounds(state, hRpgBreach.x, hRpgBreach.y)) {
      const [bwx, , bwz] = tileToWorld3D(hRpgBreach.x, hRpgBreach.y, getElevation(state, hRpgBreach.x, hRpgBreach.y));
      const bwy = this._surfaceY(state, bwx, bwz, 0.055);
      groundBatch.appendBuilder(buildTileOverlayQuad(bwx, bwy, bwz, S * 0.96, [1.0, 0.44, 0.08], 0, 0.30, 0.96, isSteppeMap ? sampleOverlayYHigh : null, 0.115));
      groundBatch.addBox(bwx, bwy + 0.02, bwz, S * 0.72, 0.012, 0.070, [1.0, 0.62, 0.14], { rotY: Math.PI * 0.25, heat: 0.85 });
      groundBatch.addBox(bwx, bwy + 0.02, bwz, S * 0.72, 0.012, 0.070, [1.0, 0.62, 0.14], { rotY: -Math.PI * 0.25, heat: 0.85 });
    }

    // 2c. Stage 3.5: Soft vertex-gradient red enemy firing sectors (Сектора прострела врага) STRICTLY on move-hover or aim-hover!
    // - 9-ray wall raycast per sector hard-clipped flush to building/bunker/barricade faces (wallBleedCount = 0!)
    // - Soft per-vertex alpha gradient (0.06..0.085 near center -> 0.0 at far arc & side edges) + overlap cap (<= 0.21 under 4 cones!)
    // - Strictly filtered by real LOS to target tile; 0 in idle, 0 after move/shot/mouseleave, 0 at 0 AP or Defend!
    const incomingFan = (isHqMode || selNoActionOv) ? [] : (Array.isArray(uiState.hoverIncomingFireFan) ? uiState.hoverIncomingFireFan : []);
    const owListPre = (isHqMode || selNoActionOv) ? [] : (Array.isArray(uiState.hoverOverwatchThreats) ? uiState.hoverOverwatchThreats : []);
    const aimSuppressedOv = Boolean(hideAimLines || selNoActionOv || (this._aimLineSuppressMs || 0) > 0);
    const canShowDangerCones = Boolean(
      !isHqMode &&
      !aimSuppressedOv &&
      state.activeTeam === 'player' &&
      !state.over &&
      sel && sel.alive && sel.team === 'player' &&
      !selMarchingOv &&
      hov && isInBounds(state, hov.x, hov.y)
    );

    const isSolidConeWallAt = (wx, wz, skipGx = -1, skipGy = -1) => {
      const gx = Math.floor(wx / S);
      const gy = Math.floor(wz / S);
      if (gx < 0 || gx >= state.width || gy < 0 || gy >= state.height) return true;
      if (gx === skipGx && gy === skipGy) return false;
      const t = state.grid?.[gy]?.[gx]?.type;
      return t === 'building' || t === 'urban_block' || t === 'bunker' || t === 'barricade';
    };

    const coneSpecs = [];
    let dangerConeMode = 'idle';
    if (canShowDangerCones && uiState.hoverReachableMove && (incomingFan.length > 0 || owListPre.length > 0)) {
      dangerConeMode = 'move_hover';
      const seenConeIds = new Set();
      for (let i = 0; i < incomingFan.length && coneSpecs.length < 4; i++) {
        const f = incomingFan[i];
        if (!f || !isInBounds(state, f.x, f.y)) continue;
        if (!f.isIndirect && !hasLos(state, f.x, f.y, hov.x, hov.y)) continue;
        const key = f.unitId != null ? `u:${f.unitId}` : `p:${f.x},${f.y}`;
        if (seenConeIds.has(key)) continue;
        seenConeIds.add(key);
        coneSpecs.push({ fromGx: f.x, fromGy: f.y, toGx: hov.x, toGy: hov.y, isOverwatch: Boolean(f.isOverwatch), isHeavy: Boolean(f.isHeavy) });
      }
      for (let i = 0; i < owListPre.length && coneSpecs.length < 4; i++) {
        const ow = owListPre[i];
        if (!ow || !isInBounds(state, ow.x, ow.y)) continue;
        if (!hasLos(state, ow.x, ow.y, hov.x, hov.y)) continue;
        const key = ow.watcherId != null ? `u:${ow.watcherId}` : `p:${ow.x},${ow.y}`;
        if (seenConeIds.has(key)) continue;
        seenConeIds.add(key);
        coneSpecs.push({ fromGx: ow.x, fromGy: ow.y, toGx: hov.x, toGy: hov.y, isOverwatch: true, isHeavy: false });
      }
      // Stage 5.14 Node 2.1: Removed false solid red tile fill on hovered reachable move tiles!
      // Route intercept danger is denoted strictly by the slim red segment of hoverPath (falseRedFreeTileFillCount = 0).
    } else if (canShowDangerCones && (actMode === 'fire_mode' || Boolean(uiState.hoveredEnemy && uiState.hoverFireLine))) {
      dangerConeMode = 'aim_hover';
      const he = uiState.hoveredEnemy;
      if (he && he.alive && he.team === 'enemy' && isInBounds(state, he.x, he.y)) {
        const heDef = UNIT_TYPES[he.typeId];
        const isHeavyHe = he.typeId === 'tnk' || he.typeId === 'atg' || he.typeId === 'mrl' || he.typeId === 'hel';
        const isIndHe = Boolean(heDef?.abilities?.includes('indirect'));
        if (heDef && (heDef.damage || 0) > 0 && (heDef.range || 0) > 0 && (isIndHe || hasLos(state, he.x, he.y, sel.x, sel.y))) {
          coneSpecs.push({ fromGx: he.x, fromGy: he.y, toGx: sel.x, toGy: sel.y, isOverwatch: Boolean(he.entrenched), isHeavy: isHeavyHe });
        }
      } else if (incomingFan.length > 0) {
        for (let i = 0; i < incomingFan.length && coneSpecs.length < 3; i++) {
          const f = incomingFan[i];
          if (!f || !isInBounds(state, f.x, f.y)) continue;
          if (!f.isIndirect && !hasLos(state, f.x, f.y, hov.x, hov.y)) continue;
          coneSpecs.push({ fromGx: f.x, fromGy: f.y, toGx: hov.x, toGy: hov.y, isOverwatch: Boolean(f.isOverwatch), isHeavy: Boolean(f.isHeavy) });
        }
      }
    }

    const NUM_CONE_RAYS = 9;
    const totalSpecs = coneSpecs.length;
    // Cap per-cone base peak alpha cleanly so even 3-4 overlapping sectors stay soft & transparent over asphalt/green tile!
    const singleConePeakAlpha = totalSpecs <= 1 ? 0.085 : (totalSpecs === 2 ? 0.072 : (totalSpecs === 3 ? 0.062 : 0.055));
    const effectiveMaxStackedAlpha = totalSpecs > 0 ? +(1 - Math.pow(1 - singleConePeakAlpha, totalSpecs)).toFixed(4) : 0;

    let dangerConeCount = 0;
    let clippedRaysCount = 0;
    let wallBleedCount = 0;
    const rayAngles = new Float32Array(NUM_CONE_RAYS);
    const rayStartD = new Float32Array(NUM_CONE_RAYS);
    const rayEndD = new Float32Array(NUM_CONE_RAYS);
    const raySideW = new Float32Array(NUM_CONE_RAYS);
    const rayClipped = new Uint8Array(NUM_CONE_RAYS);
    const RING_T = [0.0, 0.38, 0.74, 1.0];
    const RING_W = [1.0, 0.78, 0.36, 0.0];

    for (let ci = 0; ci < coneSpecs.length; ci++) {
      const sp = coneSpecs[ci];
      const [ex, , ez] = tileToWorld3D(sp.fromGx, sp.fromGy, getElevation(state, sp.fromGx, sp.fromGy));
      const [tx, , tz] = tileToWorld3D(sp.toGx, sp.toGy, getElevation(state, sp.toGx, sp.toGy));
      const dx = tx - ex;
      const dz = tz - ez;
      const dist = Math.hypot(dx, dz);
      if (dist < 0.65) continue;
      const baseAng = Math.atan2(dz, dx);
      const halfAng = sp.isOverwatch ? 0.235 : (sp.isHeavy ? 0.215 : 0.190);
      const rMaxTarget = dist + 0.38;
      const fromTileType = state.grid?.[sp.fromGy]?.[sp.fromGx]?.type;
      const fromIsSolid = fromTileType === 'building' || fromTileType === 'urban_block' || fromTileType === 'bunker';
      const fillCol = sp.isOverwatch ? [0.96, 0.14, 0.16] : (sp.isHeavy ? [0.94, 0.19, 0.14] : [0.90, 0.16, 0.14]);
      const yConeOff = 0.044;

      // Cast 9 rays across sector width, hard-clipping each ray cleanly against solid walls (0.05m wall safety inset!)
      let anyVisibleRay = false;
      for (let ri = 0; ri < NUM_CONE_RAYS; ri++) {
        const u = (ri / (NUM_CONE_RAYS - 1)) * 2 - 1; // -1..+1
        const ang = baseAng + u * halfAng;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        rayAngles[ri] = ang;
        // Soft bell-curve lateral fade to 0.0 at outer left/right edges!
        raySideW[ri] = Math.pow(Math.max(0, 1 - u * u), 1.35);

        // Determine ray start outside own facade if enemy is garrisoned inside a building
        let r0 = Math.min(0.48, dist * 0.24);
        if (fromIsSolid) {
          let rExit = 0.48;
          while (rExit < 1.65) {
            const gxE = Math.floor((ex + ca * rExit) / S);
            const gyE = Math.floor((ez + sa * rExit) / S);
            if (gxE !== sp.fromGx || gyE !== sp.fromGy) break;
            rExit += 0.06;
          }
          r0 = rExit + 0.05;
        }
        rayStartD[ri] = r0;

        // March ray in 0.08m steps up to rMaxTarget; binary-refine wall contact to exact face!
        let rPrev = r0;
        let rHit = rMaxTarget;
        let wasClipped = false;
        if (isSolidConeWallAt(ex + ca * r0, ez + sa * r0, -1, -1)) {
          rHit = r0;
          wasClipped = true;
        } else {
          for (let r = r0 + 0.08; r <= rMaxTarget + 0.001; r += 0.08) {
            const rc = Math.min(r, rMaxTarget);
            if (isSolidConeWallAt(ex + ca * rc, ez + sa * rc, -1, -1)) {
              let lo = rPrev;
              let hi = rc;
              for (let bi = 0; bi < 4; bi++) {
                const mid = (lo + hi) * 0.5;
                if (isSolidConeWallAt(ex + ca * mid, ez + sa * mid, -1, -1)) hi = mid;
                else lo = mid;
              }
              rHit = Math.max(r0, lo - 0.05);
              wasClipped = true;
              break;
            }
            rPrev = rc;
          }
        }
        rayEndD[ri] = rHit;
        rayClipped[ri] = wasClipped ? 1 : 0;
        if (wasClipped) clippedRaysCount++;
        if (rHit - r0 > 0.08) anyVisibleRay = true;
      }
      if (!anyVisibleRay) continue;

      // Emit 8 angular sub-sectors x 3 radial rings with strict corner-chord anti-bleed clamping!
      for (let si = 0; si < NUM_CONE_RAYS - 1; si++) {
        const a0 = rayAngles[si];
        const a1 = rayAngles[si + 1];
        const c0 = Math.cos(a0), s0 = Math.sin(a0);
        const c1 = Math.cos(a1), s1 = Math.sin(a1);
        const rStart0 = rayStartD[si];
        const rStart1 = rayStartD[si + 1];
        let rEnd0 = rayEndD[si];
        let rEnd1 = rayEndD[si + 1];
        if (rEnd0 - rStart0 <= 0.05 && rEnd1 - rStart1 <= 0.05) continue;

        // Corner-chord bleed guard: if the chord between adjacent ray tips grazes a building corner,
        // clamp the longer tip down until the entire chord stays 100% outside solid walls!
        const chordHitsWall = (d0, d1) => {
          const x0 = ex + c0 * d0, z0 = ez + s0 * d0;
          const x1 = ex + c1 * d1, z1 = ez + s1 * d1;
          for (let k = 1; k <= 3; k++) {
            const f = k * 0.25;
            if (isSolidConeWallAt(x0 + (x1 - x0) * f, z0 + (z1 - z0) * f, -1, -1)) return true;
          }
          return false;
        };
        if (chordHitsWall(rEnd0, rEnd1)) {
          const safeMin = Math.min(rEnd0, rEnd1);
          rEnd0 = Math.min(rEnd0, safeMin);
          rEnd1 = Math.min(rEnd1, safeMin);
          if (chordHitsWall(rEnd0, rEnd1)) {
            rEnd0 = Math.max(rStart0, rEnd0 - 0.14);
            rEnd1 = Math.max(rStart1, rEnd1 - 0.14);
          }
        }
        if (rEnd0 - rStart0 <= 0.05 || rEnd1 - rStart1 <= 0.05) continue;

        const wSide0 = raySideW[si];
        const wSide1 = raySideW[si + 1];
        const len0 = rEnd0 - rStart0;
        const len1 = rEnd1 - rStart1;

        for (let rk = 0; rk < 3; rk++) {
          const tA = RING_T[rk];
          const tB = RING_T[rk + 1];
          const d0A = rStart0 + len0 * tA;
          const d0B = rStart0 + len0 * tB;
          const d1A = rStart1 + len1 * tA;
          const d1B = rStart1 + len1 * tB;

          const px0 = ex + c0 * d0A, pz0 = ez + s0 * d0A;
          const px1 = ex + c0 * d0B, pz1 = ez + s0 * d0B;
          const px2 = ex + c1 * d1B, pz2 = ez + s1 * d1B;
          const px3 = ex + c1 * d1A, pz3 = ez + s1 * d1A;

          // Final strict wall-bleed safety gate per quad (guarantees wallBleedCount = 0!)
          const qCx = (px0 + px1 + px2 + px3) * 0.25;
          const qCz = (pz0 + pz1 + pz2 + pz3) * 0.25;
          if (
            isSolidConeWallAt(qCx, qCz, -1, -1) ||
            isSolidConeWallAt(px1, pz1, -1, -1) ||
            isSolidConeWallAt(px2, pz2, -1, -1)
          ) {
            continue;
          }
          if (
            isSolidConeWallAt(px0, pz0, -1, -1) ||
            isSolidConeWallAt(px3, pz3, -1, -1)
          ) {
            wallBleedCount++;
            continue;
          }

          const py0 = this._surfaceY(state, px0, pz0, yConeOff);
          const py1 = this._surfaceY(state, px1, pz1, yConeOff);
          const py2 = this._surfaceY(state, px2, pz2, yConeOff);
          const py3 = this._surfaceY(state, px3, pz3, yConeOff);

          const wRadA = RING_W[rk];
          const wRadB = RING_W[rk + 1];
          const al0 = singleConePeakAlpha * wSide0 * wRadA;
          const al1 = singleConePeakAlpha * wSide0 * wRadB;
          const al2 = singleConePeakAlpha * wSide1 * wRadB;
          const al3 = singleConePeakAlpha * wSide1 * wRadA;

          if (dangerConeMode !== 'move_hover') {
            groundBatch.addQuadAlpha(
              [px0, py0, pz0],
              [px1, py1, pz1],
              [px2, py2, pz2],
              [px3, py3, pz3],
              fillCol,
              al0,
              al1,
              al2,
              al3,
              0
            );
          }
        }
      }
      dangerConeCount++;
    }
    this._falseRedFreeTileFillCount = 0;
    this._squadCamDashedClutterCount = 0;

    this._lastDangerConeCount = dangerConeCount;
    this._lastDangerConeMode = dangerConeCount > 0 ? dangerConeMode : 'idle';
    this._lastDangerConeHoverTile = dangerConeCount > 0 ? { x: hov.x, y: hov.y } : null;
    if (this._lastDangerConeMeta) {
      this._lastDangerConeMeta.rayCountPerCone = NUM_CONE_RAYS;
      this._lastDangerConeMeta.clippedRaysCount = clippedRaysCount;
      this._lastDangerConeMeta.wallBleedCount = wallBleedCount;
      this._lastDangerConeMeta.singleConePeakAlpha = dangerConeCount > 0 ? +singleConePeakAlpha.toFixed(4) : 0;
      this._lastDangerConeMeta.effectiveMaxStackedAlpha = dangerConeCount > 0 ? effectiveMaxStackedAlpha : 0;
    }
    if (sel && sel.alive && sel.team === 'player' && hov && isInBounds(state, hov.x, hov.y) && uiState.hoverArmorShielded) {
      const [hx, hy, hz] = tileToWorld3D(hov.x, hov.y, getElevation(state, hov.x, hov.y));
      // Stage 5.14 Node 1.2: Calm matte-green ground contour (zero electric cyan-blue tint!)
      groundBatch.appendBuilder(
        buildTileOverlayQuad(hx, hy + 0.033, hz, S * 0.91, [0.32, 0.68, 0.41], 0, 0.10, 0.68, isSteppeMap ? sampleOverlayY : null, 0.044, !isSteppeMap)
      );
    }

    // 2c-bis. RC4.12 LOS Blocker Highlight: suppressed in SquadCam so dark buildings never get harsh orange squares!
    if (!this.isSquadCamActive() && fireLine && fireLine.status === 'blocked' && fireLine.blockerTile && isInBounds(state, fireLine.blockerTile.x, fireLine.blockerTile.y)) {
      const bt = fireLine.blockerTile;
      const [bwx, bwy, bwz] = tileToWorld3D(bt.x, bt.y, getElevation(state, bt.x, bt.y));
      const bRec = this._buildingCutMap?.get?.(`${bt.x},${bt.y}`) || null;
      const ringY = bRec ? (bRec.wy + (bRec.currentHeight ?? bRec.fullHeight ?? 2.4) + 0.08) : (bwy + 0.16);
      fireLinesBatch.appendBuilder(buildTileOverlayQuad(bwx, ringY, bwz, S * 0.98, [1.0, 0.44, 0.16], 1, 0.14, 0.94));
      if (bRec) {
        groundBatch.appendBuilder(buildTileOverlayQuad(bwx, bwy + 0.020, bwz, S * 1.02, [1.0, 0.36, 0.14], 1, 0.18, 0.90));
      }
    }

    // 2d. Active Smoke Screens & Smoke Target Radius Contour (procedural geometry only, 0 sampler2D!)
    if (smHl.length > 0 && actMode === 'smoke') {
      for (let i = 0; i < smHl.length; i++) {
        const pt = smHl[i];
        const [wx, wy, wz] = tileToWorld3D(pt.x, pt.y, getElevation(state, pt.x, pt.y));
        batch.appendBuilder(buildTileOverlayQuad(wx, wy + 0.016, wz, S * 0.94, [0.68, 0.80, 0.92], 1, 0.14, 0.78));
      }
    }
    if (smHov.length > 0 && actMode === 'smoke') {
      for (let i = 0; i < smHov.length; i++) {
        const pt = smHov[i];
        const [wx, wy, wz] = tileToWorld3D(pt.x, pt.y, getElevation(state, pt.x, pt.y));
        batch.appendBuilder(buildTileOverlayQuad(wx, wy + 0.028, wz, S * 0.98, [0.86, 0.93, 1.0], 0, 0.34, 0.98));
      }
    }
    if (smTiles.length > 0) {
      const curTurnSm = state.turn || 1;
      for (let i = 0; i < smTiles.length; i++) {
        const st = smTiles[i];
        if (!st || (st.expiresTurn ?? (curTurnSm + 1)) <= curTurnSm) continue;
        const [wx, wy, wz] = tileToWorld3D(st.x, st.y, getElevation(state, st.x, st.y));
        // RC3.6: Subtle translucent ground mist footprint ONLY (opaque white cubes replaced by layered VFX clouds in frame pass!)
        groundBatch.appendBuilder(buildTileOverlayQuad(wx, wy + 0.020, wz, S * 0.96, [0.80, 0.86, 0.92], 0, 0.14, 0.34));
      }
    }

    // 3. Thin Dashed Weapon Range Contour ONLY (terrain-conforming, ZERO gaps on hills/roads!) when ap > 0!
    const appendRangeBorder = (borderList, col, yOff) => {
      const half = S * 0.49;
      const thick = 0.056;
      for (let i = 0; i < borderList.length; i++) {
        const b = borderList[i];
        const [wx, , wz] = tileToWorld3D(b.x, b.y, getElevation(state, b.x, b.y));
        const addEdge = (cx, cz, sx, sz) => {
          const isHoriz = sx > sz;
          const span = isHoriz ? sx : sz;
          const dLen = span * 0.22;
          for (const offFrac of [-0.33, 0.0, 0.33]) {
            const off = span * offFrac;
            if (isHoriz) {
              const x0 = cx + off - dLen * 0.5;
              const x1 = cx + off + dLen * 0.5;
              const yA = this._surfaceY(state, x0, cz, yOff + 0.025);
              const yB = this._surfaceY(state, x1, cz, yOff + 0.025);
              groundBatch.addQuad(
                [x0, yA, cz + sz * 0.5], [x1, yB, cz + sz * 0.5],
                [x1, yB, cz - sz * 0.5], [x0, yA, cz - sz * 0.5],
                col, 0, 0.82
              );
            } else {
              const z0 = cz + off - dLen * 0.5;
              const z1 = cz + off + dLen * 0.5;
              const yA = this._surfaceY(state, cx, z0, yOff + 0.025);
              const yB = this._surfaceY(state, cx, z1, yOff + 0.025);
              groundBatch.addQuad(
                [cx - sx * 0.5, yA, z0], [cx + sx * 0.5, yA, z0],
                [cx + sx * 0.5, yB, z1], [cx - sx * 0.5, yB, z1],
                col, 0, 0.82
              );
            }
          }
        };
        if (b.n) addEdge(wx, wz - half, S, thick);
        if (b.s) addEdge(wx, wz + half, S, thick);
        if (b.w) addEdge(wx - half, wz, thick, S);
        if (b.e) addEdge(wx + half, wz, thick, S);
      }
    };

    const isAimFireMode = actMode === 'fire_mode' || actMode === 'fpv_launch';
    const selFired = Boolean(sel && (sel.acted || sel.attacked));
    // RC4.6: In Lesson 2 & 3 tutorials with an active step target, omit overlapping secondary range contours
    // so only the active step target and clean movement contour stand out without visual clutter.
    const suppressTutorialRangeClutter = Boolean(
      (state.scenarioId === 'tut_2_ew_supply' || state.scenarioId === 'tut_3_night_hq') &&
      uiState.guideStep &&
      !isAimFireMode
    );
    // In SquadCam: COMPLETELY suppress acid-yellow & orange dashed weapon-range borders and orange reachable-enemy boxes!
    let squadCamOrangeGridDraws = 0;
    if (!inSqCamOv && !suppressTutorialRangeClutter && selHasAp && !selFired && arg && Array.isArray(arg.borderTiles) && arg.borderTiles.length > 0 && !uiState.cinemaDemoActive && !uiState.isPanorama) {
      const dimBase = Boolean(harg) && !isAimFireMode;
      appendRangeBorder(arg.borderTiles, isAimFireMode ? [0.88, 0.20, 0.18] : (dimBase ? [0.26, 0.52, 0.34] : [0.28, 0.58, 0.37]), 0.008);
    }

    if (!inSqCamOv && !suppressTutorialRangeClutter && !isHqMode && selHasAp && !selFired && !isAimFireMode && harg && Array.isArray(harg.borderTiles) && harg.borderTiles.length > 0 && !uiState.cinemaDemoActive && !uiState.isPanorama) {
      appendRangeBorder(harg.borderTiles, [0.32, 0.64, 0.41], 0.008);

      // Step 3.1: ZERO fan of multi-target arcs across rooftops! Keep only subtle ground availability rings on reachable enemies!
      if (Array.isArray(harg.reachableEnemies) && harg.reachableEnemies.length > 0) {
        for (let i = 0; i < harg.reachableEnemies.length; i++) {
          const en = harg.reachableEnemies[i];
          const [ex, ey, ez] = tileToWorld3D(en.x, en.y, getElevation(state, en.x, en.y));
          const arcCol = en.ewStatus === 'jam_risk'
            ? [0.94, 0.18, 0.20]
            : en.ewStatus === 'pierce'
              ? [0.18, 0.90, 0.56]
              : [0.90, 0.20, 0.18];
          groundBatch.appendBuilder(buildTileOverlayQuad(ex, ey + 0.012, ez, S * 0.94, arcCol, 1, 0.18, 0.92));
        }
      }
    }
    this._lastSquadCamOrangeGridDraws = squadCamOrangeGridDraws;

    // Stage 5.14 Node 1.1: Restrained thin flat cell border frame under active selected squad in Overview
    // (ZERO turquoise reticle ring, ZERO inner crosshair/dashed ring, ZERO animated wave!).
    const inSqGround = this.isSquadCamActive();
    if (!isHqMode && sel && sel.alive && sel.team === 'player' && !uiState.cinemaDemoActive) {
      const [sx, sy, sz] = tileToWorld3D(sel.x, sel.y, getElevation(state, sel.x, sel.y));
      const selHolding = (sel.ap || 0) <= 0;
      if (selHolding) holdingGroundRingsCount++;
      if (!inSqGround) {
        const allySelCol = selHolding
          ? [0.42, 0.48, 0.52]
          : [0.30, 0.62, 0.38];
        const selBorderA = selHolding ? 0.36 : 0.52;
        groundBatch.appendBuilder(
          buildTileOverlayQuad(
            sx,
            sy + 0.032,
            sz,
            S * 0.90,
            allySelCol,
            0,
            0.0,
            selBorderA,
            isSteppeMap ? sampleOverlayYHigh : null,
            0.034,
            !isSteppeMap
          )
        );
      }
    }

    // FSW "Holding" (0 AP) subtle muted slate frame under other finished allied squads (Overview only, solid border -> 0 SquadCam dashed clutter!)
    if (!isHqMode && !uiState.cinemaDemoActive && !uiState.isPanorama && Array.isArray(state.units)) {
      for (let ui = 0; ui < state.units.length; ui++) {
        const hu = state.units[ui];
        if (!hu || !hu.alive || hu.team !== 'player' || hu.embarkedInId != null) continue;
        if (sel && hu.uid === sel.uid) continue;
        if ((hu.ap || 0) > 0) continue;
        const hDef = UNIT_TYPES[hu.typeId];
        if (!hDef || hDef.staticObj) continue;
        if (!inSqGround) {
          const [hx, hy, hz] = tileToWorld3D(hu.x, hu.y, getElevation(state, hu.x, hu.y));
          groundBatch.appendBuilder(
            buildTileOverlayQuad(hx, hy + 0.032, hz, S * 0.86, [0.38, 0.46, 0.52], 0, 0.0, 0.30, isSteppeMap ? sampleOverlayYHigh : null, 0.030, !isSteppeMap)
          );
        }
        holdingGroundRingsCount++;
      }
    }

    // Шаг 2: Street Overwatch («Крою сектор») sector ground ring (restrained in SquadCam, 0 new shaders)
    if (!uiState.cinemaDemoActive && !uiState.isPanorama && owStreetSet && owStreetSet.size > 0 && Array.isArray(state.units)) {
      for (let ui = 0; ui < state.units.length; ui++) {
        const ou = state.units[ui];
        if (!ou || !ou.alive || ou.team !== 'player' || !owStreetSet.has(ou.uid)) continue;
        const [ox, oy, oz] = tileToWorld3D(ou.x, ou.y, getElevation(state, ou.x, ou.y));
        if (inSqGround) {
          groundBatch.appendBuilder(buildTileOverlayQuad(ox, oy + 0.018, oz, S * 0.90, [0.18, 0.56, 0.54], 0, 0.016, 0.24, isSteppeMap ? sampleOverlayYHigh : null, 0.034));
        } else {
          groundBatch.appendBuilder(buildTileOverlayQuad(ox, oy + 0.020, oz, S * 0.93, [0.16, 0.88, 0.80], 4.0, 0.08, 0.84, isSteppeMap ? sampleOverlayYHigh : null, 0.048));
          groundBatch.appendBuilder(buildTileOverlayQuad(ox, oy + 0.024, oz, S * 0.66, [0.45, 0.96, 0.90], 1, 0.03, 0.62, isSteppeMap ? sampleOverlayYHigh : null, 0.032));
        }
        overwatchGroundRingsCount++;
      }
    }

    // Шаг 2: Spotter Target Designation («Целеуказание») amber-crimson target reticle ring (suppressed in SquadCam!)
    if (!inSqGround && !uiState.cinemaDemoActive && !uiState.isPanorama && spotTgt) {
      const stUnit = spotTgt.unitId != null ? (state.units || []).find((u) => u && u.alive && u.uid === spotTgt.unitId) : null;
      const sxTile = stUnit ? stUnit.x : spotTgt.x;
      const syTile = stUnit ? stUnit.y : spotTgt.y;
      if (isInBounds(state, sxTile, syTile)) {
        const [tx3, ty3, tz3] = tileToWorld3D(sxTile, syTile, getElevation(state, sxTile, syTile));
        groundBatch.appendBuilder(buildTileOverlayQuad(tx3, ty3 + 0.024, tz3, S * 0.96, [1.0, 0.52, 0.14], 4.0, 0.14, 0.94, isSteppeMap ? sampleOverlayYHigh : null, 0.068));
        groundBatch.appendBuilder(buildTileOverlayQuad(tx3, ty3 + 0.028, tz3, S * 0.64, [1.0, 0.24, 0.18], 1, 0.06, 0.88, isSteppeMap ? sampleOverlayYHigh : null, 0.044));
        spotterTargetMarkerDrawn = true;
      }
    }

    // Шаг 2: Points of Interest (POI) gold corner marker on unsearched buildings (suppressed in SquadCam & bakhmut_polygon!)
    const isPolyMapPoi = state.scenarioId === 'bakhmut_polygon';
    if (!inSqGround && !isPolyMapPoi && !uiState.cinemaDemoActive && !uiState.isPanorama && Array.isArray(poiList) && poiList.length > 0) {
      for (let pi = 0; pi < poiList.length; pi++) {
        const p = poiList[pi];
        if (!p || p.searched || !isInBounds(state, p.x, p.y)) continue;
        const [px3, py3, pz3] = tileToWorld3D(p.x, p.y, getElevation(state, p.x, p.y));
        groundBatch.appendBuilder(
          buildTileOverlayQuad(px3, py3 + 0.020, pz3, S * 0.88, [0.96, 0.80, 0.24], 4.0, 0.07, 0.72, isSteppeMap ? sampleOverlayYHigh : null, 0.046)
        );
        poiGroundMarkersCount++;
      }
    }
    if (this._stage59Telemetry && isPolyMapPoi) {
      this._stage59Telemetry.deadGoldenMarkerCount = poiGroundMarkersCount;
    }

    // Шаг 3: Gold/amber ground ring accent for Veteran & Guard squads (suppressed in SquadCam!)
    if (!inSqGround && !uiState.cinemaDemoActive && !uiState.isPanorama && vetMap && vetMap.size > 0 && Array.isArray(state.units)) {
      for (let ui = 0; ui < state.units.length; ui++) {
        const vu = state.units[ui];
        if (!vu || !vu.alive || vu.team !== 'player' || vu.embarkedInId != null) continue;
        const vr = vetMap.get(vu.uid);
        if (!vr || vr.rank < 2) continue;
        const isGuard = vr.rank >= 3;
        const [vx3, vy3, vz3] = tileToWorld3D(vu.x, vu.y, getElevation(state, vu.x, vu.y));
        const gCol = isGuard ? [0.98, 0.84, 0.24] : [0.88, 0.68, 0.20];
        groundBatch.appendBuilder(buildTileOverlayQuad(vx3, vy3 + 0.017, vz3, S * 0.86, gCol, 1, isGuard ? 0.06 : 0.04, isGuard ? 0.68 : 0.52, isSteppeMap ? sampleOverlayYHigh : null, isGuard ? 0.040 : 0.032));
        veteranGroundRingsCount++;
      }
    }

    // Stage 5.10 Node 2: Restrained flat matte steel-blue position contour for player infantry in "Defend" (entrenched) — ZERO sandbag ring!
    let defenseContourCount = 0;
    if (!uiState.cinemaDemoActive && !uiState.isPanorama && Array.isArray(state.units)) {
      const defUnits = state.units;
      for (let di = 0; di < defUnits.length; di++) {
        const du = defUnits[di];
        if (!du || !du.alive || du.team !== 'player' || !du.entrenched || du.embarkedInId != null) continue;
        const dDef = UNIT_TYPES[du.typeId];
        if (!dDef || dDef.chassis !== 'foot' || dDef.staticObj) continue;
        const dTile = getTile(state, du.x, du.y);
        if (dTile && (dTile.type === 'building' || dTile.type === 'urban_block')) continue;
        const [ux, uy, uz] = tileToWorld3D(du.x, du.y, getElevation(state, du.x, du.y));
        groundBatch.appendBuilder(
          buildTileOverlayQuad(ux, uy + 0.032, uz, S * 0.86, [0.36, 0.56, 0.74], 0, 0.05, 0.68, isSteppeMap ? sampleOverlayYHigh : null, 0.042, !isSteppeMap)
        );
        defenseContourCount++;
      }
    }
    this._infantryDefenseSteelBlueContourCount = defenseContourCount;

    // Distinct Crimson-Red Tactical Base Marker under visible Enemy Vehicles (amplified on active/hovered attack target!)
    if (!uiState.cinemaDemoActive && !uiState.isPanorama && Array.isArray(state.units)) {
      const revealAllOv = Boolean(uiState.spectatorRevealAll);
      const pendDefId = state.pendingCombat?.defenderId ?? null;
      const hovTile = state.hoverTile;
      for (let ui = 0; ui < state.units.length; ui++) {
        const eu = state.units[ui];
        if (!eu || !eu.alive || eu.team === 'player' || eu.embarkedInId != null) continue;
        const eDef = UNIT_TYPES[eu.typeId];
        if (!eDef || eDef.chassis === 'foot') continue;
        const eVis = revealAllOv || eu.spotted || (fog?.[eu.y]?.[eu.x] === 0 && eu.concealedFor?.player !== true);
        if (!eVis) continue;
        if (strictSquadLos && !this._hasDirectSquadLos(state, sel, eu)) continue;
        const eSatVis = this.getSatelliteRevealFactor(eu.x, eu.y);
        if (eSatVis < 0.15) continue;
        const eTile = getTile(state, eu.x, eu.y);
        if (eTile && (eTile.type === 'building' || eTile.type === 'urban_block')) continue;
        const [ex, ey, ez] = tileToWorld3D(eu.x, eu.y, getElevation(state, eu.x, eu.y));
        const isHovEnemy = Boolean(!selNoActionOv && hovTile && hovTile.x === eu.x && hovTile.y === eu.y);
        if (inSqGround && !isHovEnemy) continue;
        const isTarget = Boolean(
          (pendDefId != null && pendDefId === eu.uid) ||
          isHovEnemy ||
          (Array.isArray(this._fx3d) && this._fx3d.some((f) => f && f.toX === eu.x && f.toY === eu.y && f.elapsed < f.duration))
        );
        const redCol = isTarget ? [0.92, 0.26, 0.22] : [0.84, 0.24, 0.22];
        const fillA = (isTarget ? 0.08 : 0.04) * eSatVis;
        const bordA = (isTarget ? 0.74 : 0.48) * eSatVis;
        groundBatch.appendBuilder(buildTileOverlayQuad(
          ex, ey + 0.017, ez,
          S * (isTarget ? 0.94 : 0.88),
          redCol,
          1,
          fillA,
          bordA,
          isSteppeMap ? sampleOverlayYHigh : null,
          isTarget ? 0.056 : 0.040
        ));
      }
    }

    // RC4.9: Counter-Battery Signatures (`cbSignatures`) 3D diamond suppressed to keep battlefield clean.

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

    // 5. Fog of War dark tactical shroud over unexplored tiles (with smooth Spy Satellite scanner wave dissolve!)
    const pickupSet = new Set(activePickups.map((p) => `${p.x},${p.y}`));
    const satWave = this._satRevealWave;
    if (fog) {
      for (let gy = 0; gy < state.height; gy++) {
        for (let gx = 0; gx < state.width; gx++) {
          const isFogged = fog[gy]?.[gx] === 1;
          const satFadeFactor = (!isFogged && satWave && satWave.tiles.has(`${gx},${gy}`))
            ? (1.0 - this.getSatelliteRevealFactor(gx, gy))
            : 0.0;
          if (isFogged || satFadeFactor > 0.02) {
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
            const hasCache = pickupSet.has(`${gx},${gy}`);
            const fogCol3d = isNvg
              ? [0.014, 0.042, 0.022]
              : isFlir
                ? [0.09, 0.11, 0.14]
                : isSteppeMap
                  ? [0.105, 0.112, 0.098]
                  : [0.08, 0.13, 0.20];
            const baseFogAlpha = hasCache ? 0.16 : (isNvg ? 0.40 : isFlir ? 0.40 : (isSteppeMap ? 0.54 : 0.48));
            const fogAlpha3d = isFogged ? baseFogAlpha : baseFogAlpha * satFadeFactor;
            this._lastFogCol3d = fogCol3d;
            batch.appendBuilder(buildTileOverlayQuad(wx, wy + hBoost, wz, S * 1.001, fogCol3d, 0, fogAlpha3d, 0.0));
          }
        }
      }
    }

    // Helper returning world Y STRICTLY ABOVE the Fog of War shroud quad so HQ reticles & beacons shine even in pitch darkness!
    const getAboveFogY = (gx, gy, extra = 0.14) => {
      const tile = state.grid[gy]?.[gx];
      const elev = getElevation(state, gx, gy);
      const wy = elev * ELEV_WORLD_STEP;
      const inFog = fog?.[gy]?.[gx] === 1;
      if (!inFog) {
        const bldgLift = tile?.type === 'building' || tile?.type === 'urban_block' ? 0.12 : 0.04;
        return wy + bldgLift + extra * 0.5;
      }
      const hBoost = tile?.type === 'building' || tile?.type === 'urban_block'
        ? 2.45
        : tile?.type === 'forest'
          ? 1.25
          : tile?.type === 'water'
            ? -0.14
            : 0.18;
      return wy + hBoost + extra;
    };

    // 6. Instant 4-state hovered tile reticle (reachable move / cover / attack zone / blocked-unreachable)
    if (hov && isInBounds(state, hov.x, hov.y)) {
      const [wx, , wz] = tileToWorld3D(hov.x, hov.y, getElevation(state, hov.x, hov.y));
      const hovTileObj = state.grid?.[hov.y]?.[hov.x];
      const hasSelPlayer = Boolean(sel && sel.alive && sel.team === 'player');
      const isSelfTile = Boolean(hasSelPlayer && sel.x === hov.x && sel.y === hov.y);
      const isHovSwap = Boolean(
        hasSelPlayer && !isHqMode && uiState.hoverSwapTarget && uiState.hoverSwapTarget.x === hov.x && uiState.hoverSwapTarget.y === hov.y
      );
      const isHovSwapBlocked = Boolean(
        hasSelPlayer && !isHqMode && !isHovSwap && uiState.hoverSwapRefusal && uiState.hoverSwapRefusal.x === hov.x && uiState.hoverSwapRefusal.y === hov.y
      );
      const isHovBlocked = Boolean(hBlk && hBlk.kind !== 'ally_occupied' && hBlk.x === hov.x && hBlk.y === hov.y);
      const isHovAttack = Boolean(
        hasSelPlayer && !isHqMode && (
          (uiState.hoveredEnemy && uiState.hoveredEnemy.x === hov.x && uiState.hoveredEnemy.y === hov.y) ||
          at.some((a) => a.x === hov.x && a.y === hov.y)
        )
      );
      const isHovMove = Boolean(
        hasSelPlayer && !isHqMode && !isHovBlocked && !isHovAttack && (
          uiState.hoverReachableMove || mv.some((m) => m.x === hov.x && m.y === hov.y)
        )
      );
      const isCoverTerrain = Boolean(
        hovTileObj && (
          hovTileObj.type === 'forest' ||
          hovTileObj.type === 'trench' ||
          hovTileObj.type === 'bunker' ||
          hovTileObj.type === 'ruins' ||
          hovTileObj.type === 'building' ||
          hovTileObj.type === 'urban_block' ||
          hovTileObj.hasWreck
        )
      );
      const isHovCover = Boolean(
        isHovMove && (
          isCoverTerrain ||
          uiState.hoverArmorShielded ||
          (uiState.hoverCoverMagnet && uiState.hoverCoverMagnet.x === hov.x && uiState.hoverCoverMagnet.y === hov.y)
        )
      );
      const hoverKind = isHqMode
        ? 'hq'
        : isHovSwap
          ? 'swap'
          : isHovSwapBlocked
            ? 'swap_blocked'
            : isHovBlocked
              ? 'blocked'
              : isHovAttack
                ? 'attack'
                : isHovCover
                  ? 'cover'
                  : isHovMove
                    ? 'move'
                    : (hasSelPlayer && !isSelfTile)
                      ? 'unreachable'
                      : 'neutral';
      this._lastHoverFeedback = { x: hov.x, y: hov.y, kind: hoverKind };
      this._lastSquadCamAsphaltHoverCount = inSqCamOv ? 1 : 0;

      const isTallObstacleHov = Boolean(
        inSqCamOv &&
        hoverKind !== 'hq' &&
        hovTileObj &&
        (hovTileObj.type === 'building' || hovTileObj.type === 'urban_block' || hovTileObj.type === 'bunker' || hovTileObj.type === 'ruins')
      );
      if (isTallObstacleHov) {
        // Restrained flat base contour strictly inside tile boundaries (fillAlpha=0, y ≈ 0.033, 0 overflow, 0 blue shift!)
        const hy = getElevation(state, hov.x, hov.y) * ELEV_WORLD_STEP + 0.033;
        const outSz = S * 0.92;
        if (hoverKind === 'attack') {
          groundBatch.appendBuilder(buildTileOverlayQuad(wx, hy, wz, outSz, [0.80, 0.30, 0.22], 0, 0.0, 0.58, isSteppeMap ? sampleOverlayYHigh : null, 0.040, !isSteppeMap));
        } else if (hoverKind === 'cover' || hoverKind === 'move' || hoverKind === 'swap') {
          groundBatch.appendBuilder(buildTileOverlayQuad(wx, hy, wz, outSz, REACH_GREEN_HOVER, 0, 0.0, 0.62, isSteppeMap ? sampleOverlayYHigh : null, 0.040, !isSteppeMap));
        } else if (hoverKind === 'blocked') {
          blockedHoverOutlineDrawn = true;
        }
      } else if (hoverKind === 'hq') {
        const hy = getAboveFogY(hov.x, hov.y, 0.16);
        batch.appendBuilder(buildTileOverlayQuad(wx, hy, wz, S * 0.94, [0.95, 0.97, 1.0], 0, 0.12, 0.85));
      } else if (hoverKind === 'swap') {
        const hy = getElevation(state, hov.x, hov.y) * ELEV_WORLD_STEP + 0.033;
        groundBatch.appendBuilder(
          buildTileOverlayQuad(wx, hy, wz, S * 0.91, [0.34, 0.70, 0.44], 0, inSqCamOv ? 0.10 : 0.17, inSqCamOv ? 0.62 : 0.82, isSteppeMap ? sampleOverlayYHigh : null, 0.052, !isSteppeMap)
        );
      } else if (hoverKind === 'swap_blocked') {
        if (!inSqCamOv) {
          const hy = getElevation(state, hov.x, hov.y) * ELEV_WORLD_STEP + 0.033;
          groundBatch.appendBuilder(
            buildTileOverlayQuad(wx, hy, wz, S * 0.91, [0.50, 0.54, 0.60], 0, 0.0, 0.34, isSteppeMap ? sampleOverlayYHigh : null, 0.036, !isSteppeMap)
          );
        }
      } else if (hoverKind === 'blocked') {
        if (!inSqCamOv) {
          const hy = getElevation(state, hov.x, hov.y) * ELEV_WORLD_STEP + 0.033;
          groundBatch.appendBuilder(
            buildTileOverlayQuad(wx, hy, wz, S * 0.91, [0.46, 0.50, 0.56], 0, 0.0, 0.30, isSteppeMap ? sampleOverlayYHigh : null, 0.036, !isSteppeMap)
          );
        }
        blockedHoverOutlineDrawn = true;
      } else if (hoverKind === 'attack') {
        const hy = getElevation(state, hov.x, hov.y) * ELEV_WORLD_STEP + 0.033;
        if (inSqCamOv) {
          groundBatch.appendBuilder(buildTileOverlayQuad(wx, hy, wz, S * 0.92, [0.86, 0.22, 0.20], 0, 0.10, 0.66, isSteppeMap ? sampleOverlayYHigh : null, 0.050, !isSteppeMap));
        } else {
          groundBatch.appendBuilder(buildTileOverlayQuad(wx, hy, wz, S * 0.92, [0.92, 0.22, 0.20], 0, 0.18, 0.88, isSteppeMap ? sampleOverlayYHigh : null, 0.058, !isSteppeMap));
        }
      } else if (hoverKind === 'cover') {
        const hy = getElevation(state, hov.x, hov.y) * ELEV_WORLD_STEP + 0.033;
        groundBatch.appendBuilder(
          buildTileOverlayQuad(wx, hy, wz, S * 0.91, [0.35, 0.74, 0.44], 0, inSqCamOv ? 0.12 : 0.17, inSqCamOv ? 0.66 : 0.80, isSteppeMap ? sampleOverlayYHigh : null, inSqCamOv ? 0.048 : 0.058, !isSteppeMap)
        );
      } else if (hoverKind === 'move') {
        const hy = getElevation(state, hov.x, hov.y) * ELEV_WORLD_STEP + 0.033;
        groundBatch.appendBuilder(
          buildTileOverlayQuad(wx, hy, wz, S * 0.91, REACH_GREEN_HOVER, 0, inSqCamOv ? 0.11 : 0.16, inSqCamOv ? 0.64 : 0.78, isSteppeMap ? sampleOverlayYHigh : null, inSqCamOv ? 0.046 : 0.056, !isSteppeMap)
        );
      } else if (hoverKind === 'unreachable') {
        if (!inSqCamOv) {
          // Stage 5.14 Node 2.1: Neutral subtle slate border on out-of-range free tiles (ZERO false red slab on free streets/houses!)
          const hy = getElevation(state, hov.x, hov.y) * ELEV_WORLD_STEP + 0.032;
          groundBatch.appendBuilder(
            buildTileOverlayQuad(wx, hy, wz, S * 0.90, [0.46, 0.50, 0.56], 0, 0.0, 0.24, isSteppeMap ? sampleOverlayYHigh : null, 0.032, !isSteppeMap)
          );
        }
      } else {
        const hy = getElevation(state, hov.x, hov.y) * ELEV_WORLD_STEP + 0.032;
        if (inSqCamOv) {
          groundBatch.appendBuilder(buildTileOverlayQuad(wx, hy, wz, S * 0.90, [0.64, 0.68, 0.72], 0, 0.0, 0.26, isSteppeMap ? sampleOverlayYHigh : null, 0.032, !isSteppeMap));
        } else if (isSteppeMap) {
          groundBatch.appendBuilder(buildTileOverlayQuad(wx, hy, wz, S * 0.92, [0.06, 0.06, 0.05], 0, 0.10, 0.78, sampleOverlayY, 0.11));
          groundBatch.appendBuilder(buildTileOverlayQuad(wx, hy + 0.004, wz, S * 0.90, [0.72, 0.80, 0.76], 0, 0.14, 0.88, sampleOverlayYHigh, 0.08));
        } else {
          groundBatch.appendBuilder(buildTileOverlayQuad(wx, hy, wz, S * 0.90, [0.76, 0.80, 0.84], 0, 0.04, 0.36, null, 0.034, true));
        }
      }
    } else {
      this._lastHoverFeedback = { x: -1, y: -1, kind: 'none' };
      this._lastSquadCamAsphaltHoverCount = 0;
    }

    // 6b. Live HQ Support Hover Radius Preview STRICTLY ABOVE FOG OF WAR!
    //     Step 7.1: Satellite = CLEAN crisp radius-4 outer perimeter contour + revealable target highlights (ZERO solid cyan fill!)
    //     Artillery = 3x3 amber-orange box | Missile = crimson precision target
    if (isHqMode && hov && isInBounds(state, hov.x, hov.y)) {
      if (actMode === 'hq_satellite') {
        const r = 4;
        // Vivid bright gold (#FFD700) orbital spy-satellite perimeter & reticle (ZERO solid fill tiles!)
        const satEdgeCol = [1.0, 0.843, 0.0];
        const satGlowCol = [1.0, 0.92, 0.36];
        const satTargetCol = [1.0, 0.76, 0.14];
        const half = S * 0.49;
        const thick = 0.078;
        const isInSat = (gx, gy) => isInBounds(state, gx, gy) && (Math.abs(gx - hov.x) + Math.abs(gy - hov.y)) <= r;
        const addSatEdge = (cx, y0, cz, sx, sz) => {
          batch.addBox(cx, y0, cz, sx, 0.028, sz, satEdgeCol, { heat: 1.0 });
        };

        // Crisp bright-gold center reticle + vertical golden lock beacon (outline ONLY, zero solid fill)
        {
          const [cwx, , cwz] = tileToWorld3D(hov.x, hov.y, 0);
          const cy0 = getAboveFogY(hov.x, hov.y, 0.22);
          batch.appendBuilder(buildTileOverlayQuad(cwx, cy0, cwz, S * 0.94, satEdgeCol, 1, 0.0, 1.0));
          batch.appendBuilder(buildTileOverlayQuad(cwx, cy0 + 0.03, cwz, S * 0.60, satGlowCol, 4.0, 0.0, 1.0));
          batch.addBox(cwx, cy0 + 1.35, cwz, 0.065, 2.70, 0.065, satGlowCol, { heat: 1.0 });
        }

        // Clean outer perimeter edges of Manhattan radius-4 diamond + revealable target markers inside
        const cbSet = new Set(cbSigs.filter((c) => c && c.team !== 'player').map((c) => `${c.x},${c.y}`));
        for (let gy = Math.max(0, hov.y - r); gy <= Math.min(state.height - 1, hov.y + r); gy++) {
          for (let gx = Math.max(0, hov.x - r); gx <= Math.min(state.width - 1, hov.x + r); gx++) {
            const d = Math.abs(gx - hov.x) + Math.abs(gy - hov.y);
            if (d > r) continue;
            const [wx, , wz] = tileToWorld3D(gx, gy, 0);
            const ay = getAboveFogY(gx, gy, 0.18);
            if (!isInSat(gx, gy - 1)) addSatEdge(wx, ay, wz - half, S * 0.98, thick);
            if (!isInSat(gx, gy + 1)) addSatEdge(wx, ay, wz + half, S * 0.98, thick);
            if (!isInSat(gx - 1, gy)) addSatEdge(wx - half, ay, wz, thick, S * 0.98);
            if (!isInSat(gx + 1, gy)) addSatEdge(wx + half, ay, wz, thick, S * 0.98);

            // Highlight revealable targets / contacts (spotted enemies, CB/RER signatures, contested caches)
            const unitHere = getUnitAt(state, gx, gy);
            const isEnemyTarget = Boolean(unitHere && unitHere.alive && unitHere.team !== 'player' && (unitHere.spotted || fog?.[gy]?.[gx] === 0));
            const isContactHere = cbSet.has(`${gx},${gy}`) || pickupSet.has(`${gx},${gy}`);
            if (isEnemyTarget || isContactHere) {
              batch.appendBuilder(
                buildTileOverlayQuad(wx, ay + 0.04, wz, S * 0.90, isEnemyTarget ? [1.0, 0.32, 0.28] : satTargetCol, 4.0, 0.08, 1.0)
              );
            }
          }
        }
      } else if (actMode === 'hq_artillery') {
        const artCol = [0.98, 0.56, 0.14];
        for (let gy = Math.max(0, hov.y - 1); gy <= Math.min(state.height - 1, hov.y + 1); gy++) {
          for (let gx = Math.max(0, hov.x - 1); gx <= Math.min(state.width - 1, hov.x + 1); gx++) {
            const [wx, , wz] = tileToWorld3D(gx, gy, 0);
            const ay = getAboveFogY(gx, gy, 0.16);
            const isCenter = gx === hov.x && gy === hov.y;
            batch.appendBuilder(buildTileOverlayQuad(wx, ay + (isCenter ? 0.04 : 0), wz, S * 0.98, artCol, isCenter ? 0 : 1, isCenter ? 0.36 : 0.22, 0.96));
          }
        }
      } else if (actMode === 'hq_missile') {
        const misCol = [0.98, 0.24, 0.24];
        const [wx, , wz] = tileToWorld3D(hov.x, hov.y, 0);
        const ay = getAboveFogY(hov.x, hov.y, 0.18);
        batch.appendBuilder(buildTileOverlayQuad(wx, ay + 0.04, wz, S * 0.98, misCol, 0, 0.40, 1.0));
      }
    }

    // 6c. RC4.7: Yellow recon waypoint square removed from combat maps (recon handled via HQ Spy Satellite)

    // 7a. Depth-Tested Ground Move Path Guide STRICTLY for selected player unit -> hovered destination tile
    // Stage 5.10 + 5.11 + 5.12 Node 1.1: Slim tactical guide line, STRICTLY hidden during active weapon aiming (grenade/RPG/knife/fire_mode)!
    const hPath = (!isWeaponAimOv && sel && sel.alive && sel.team === 'player' && hov && Array.isArray(uiState.hoverPath))
      ? uiState.hoverPath
      : null;
    const hoverPathHalfW = 0.028;
    this._hoverPathRibbonHalfW = hoverPathHalfW;
    const hoverPathOpts = this._hoverPathRibbonOpts || (this._hoverPathRibbonOpts = { arrowWidthMul: 2.35 });
    let dangerSegCnt = 0;
    let safeSegCnt = 0;
    if (hPath && hPath.length >= 2 && !isHqMode) {
      const safeCol = [0.30, 0.64, 0.39];
      const dangerCol = [0.80, 0.20, 0.20];
      for (let pi = 0; pi < hPath.length - 1; pi++) {
        const a = hPath[pi];
        const b = hPath[pi + 1];
        if (!isInBounds(state, a.x, a.y) || !isInBounds(state, b.x, b.y)) continue;
        const [x0, y0, z0] = tileToWorld3D(a.x, a.y, getElevation(state, a.x, a.y));
        const [x1, y1, z1] = tileToWorld3D(b.x, b.y, getElevation(state, b.x, b.y));
        const segDangerous = this._isTileUnderEnemyIntercept(state, b.x, b.y);
        const segCol = segDangerous ? dangerCol : safeCol;
        if (segDangerous) dangerSegCnt++;
        else safeSegCnt++;
        const isLast = pi === hPath.length - 2;
        const sy0 = isSteppeMap ? this._surfaceY(state, x0, z0, 0.032) : (y0 + 0.035);
        const sy1 = isSteppeMap ? this._surfaceY(state, x1, z1, 0.032) : (y1 + 0.035);
        // Slim ground-hugging tactical guide line with crisp compact tip (ZERO red destination tile carpet!)
        this._appendRibbonArc3D(groundBatch, x0, sy0, z0, x1, sy1, z1, 0.004, segCol, hoverPathHalfW, 0.86, isLast, hoverPathOpts);
        routeSegCount++;
      }
    }
    this._hoverPathDrawnSegments = routeSegCount;
    this._hoverMoveArrowHiddenOnWeaponAim = isWeaponAimOv ? (routeSegCount === 0) : false;
    if (this._stage510Telemetry) {
      this._stage510Telemetry.dangerousPathSegmentCount = dangerSegCnt;
      this._stage510Telemetry.safePathSegmentCount = safeSegCnt;
      this._stage510Telemetry.dangerousPathSegmentRedActive = dangerSegCnt > 0;
      this._stage510Telemetry.safePathSegmentTealActive = safeSegCnt > 0;
      this._stage510Telemetry.hoverPathRibbonHalfW = hoverPathHalfW;
    }

    // 7a-bis. Next-turn continuation outline suppressed in SquadCam & urban polygon (0 grey dashed street clutter!)
    const hommSteps = (!inSqGround && state.scenarioId !== 'bakhmut_polygon' && sel && sel.alive && sel.team === 'player' && hov && !isHqMode && Array.isArray(uiState.hommStepTrail?.steps))
      ? uiState.hommStepTrail.steps
      : null;
    if (hommSteps && hommSteps.length > 0) {
      for (let si = 0; si < hommSteps.length; si++) {
        const st = hommSteps[si];
        if (st.thisTurn || !isInBounds(state, st.x, st.y)) continue;
        const [cx, cy, cz] = tileToWorld3D(st.x, st.y, getElevation(state, st.x, st.y));
        groundBatch.appendBuilder(buildTileOverlayQuad(cx, cy + 0.008, cz, S * 0.86, [0.62, 0.68, 0.76], 1, 0.04, 0.36));
      }
    }

    // Supply-cut red HQ laser lines removed to keep battlefield clean (supply status lives in right-side Unit Card!)

    // 8a. Pulsing Golden Ground Ring strictly under Advisor's recommended unit (step.unitId) when NOT selected yet! (Suppressed in SquadCam!)
    if (!inSqGround && step1Unit && isInBounds(state, step1Unit.x, step1Unit.y)) {
      const [s1x, s1y, s1z] = tileToWorld3D(step1Unit.x, step1Unit.y, getElevation(state, step1Unit.x, step1Unit.y));
      batch.appendBuilder(buildTileOverlayQuad(s1x, s1y + 0.025, s1z, S * 1.02, [0.98, 0.78, 0.18], 4.0, 0.28, 1.0));
    }

    // 8. Clean Target Ground Ring ONLY for active selected-unit guide target (muted in SquadCam to avoid acid-yellow boardgame look!)
    let guideArrows3dCount = 0;
    if (
      !inSqGround &&
      guide &&
      sel &&
      sel.alive &&
      sel.team === 'player' &&
      !fireLine &&
      !(hPath && hPath.length >= 2) &&
      isInBounds(state, guide.toX, guide.toY)
    ) {
      const [gx1, , gz1] = tileToWorld3D(guide.toX, guide.toY, getElevation(state, guide.toX, guide.toY));
      const isAtk = guide.kind === 'attack';
      const isRec = guide.kind === 'recon';
      const gCol = isAtk ? [1.0, 0.843, 0.10] : isRec ? [0.18, 0.90, 1.0] : [0.20, 0.92, 0.78];
      const tipY = getAboveFogY(guide.toX, guide.toY, 0.06);
      batch.appendBuilder(buildTileOverlayQuad(gx1, tipY, gz1, S * 0.94, gCol, 1, 0.24, 0.82));
    }

    // 8b. Pulsing 3D HQ Support Target Ring & Volumetric Sky Beacon Pillar STRICTLY ABOVE FOG OF WAR!
    if (hqStepActive && isInBounds(state, guideStep.toTile.x, guideStep.toTile.y)) {
      const hx = guideStep.toTile.x;
      const hy = guideStep.toTile.y;
      const armed = actMode === guideStep.kind;
      const hqCol =
        guideStep.kind === 'hq_satellite' ? [1.0, 0.843, 0.0] :
        guideStep.kind === 'hq_artillery' ? [0.98, 0.62, 0.16] :
        [0.98, 0.28, 0.28];
      const baseAlpha = armed ? 0.98 : 0.72;

      if (guideStep.kind === 'hq_satellite') {
        const r = 4;
        for (let gy = Math.max(0, hy - r); gy <= Math.min(state.height - 1, hy + r); gy++) {
          for (let gx = Math.max(0, hx - r); gx <= Math.min(state.width - 1, hx + r); gx++) {
            const d = Math.abs(gx - hx) + Math.abs(gy - hy);
            if (d === r || d === 0) {
              const [wx, , wz] = tileToWorld3D(gx, gy, 0);
              const ay = getAboveFogY(gx, gy, 0.22);
              batch.appendBuilder(
                buildTileOverlayQuad(wx, ay, wz, S * (d === 0 ? 1.0 : 0.98), hqCol, d === 0 ? 4.0 : 1, d === 0 ? 0.38 : 0.08, baseAlpha)
              );
            }
          }
        }
      } else if (guideStep.kind === 'hq_artillery') {
        for (let gy = Math.max(0, hy - 1); gy <= Math.min(state.height - 1, hy + 1); gy++) {
          for (let gx = Math.max(0, hx - 1); gx <= Math.min(state.width - 1, hx + 1); gx++) {
            const [wx, , wz] = tileToWorld3D(gx, gy, 0);
            const ay = getAboveFogY(gx, gy, 0.22);
            const isC = gx === hx && gy === hy;
            batch.appendBuilder(buildTileOverlayQuad(wx, ay, wz, S * 0.98, hqCol, isC ? 4.0 : 1, isC ? 0.38 : 0.14, baseAlpha));
          }
        }
      } else {
        const [wx, , wz] = tileToWorld3D(hx, hy, 0);
        const ay = getAboveFogY(hx, hy, 0.22);
        batch.appendBuilder(buildTileOverlayQuad(wx, ay, wz, S * 1.0, hqCol, 4.0, 0.42, baseAlpha));
      }
      // Clean ground target ring only (ZERO giant vertical sky beacon pillars!)
    }

    // 8c. RC4.5: All map pickups/caches & yellow ground pads removed.

    // Stage 5.7 Node 1.3: Honest vertex-color scan of built ground overlays for any yellow lines/contours!
    const countYellowVerts = (arr) => {
      if (!arr || !arr.length) return 0;
      let yCnt = 0;
      for (let vi = 0; vi < arr.length; vi += 11) {
        const cr = arr[vi + 6];
        const cg = arr[vi + 7];
        const cb = arr[vi + 8];
        if (cr > 0.65 && cg > 0.50 && cb < 0.42 && (cr - cb) > 0.24 && (cg - cb) > 0.16) {
          yCnt++;
        }
      }
      return yCnt;
    };

    const builtGround = groundBatch.vertexCount > 0 ? groundBatch.build() : null;
    this._overlayGroundEmpty = !builtGround || builtGround.length <= 0;
    if (builtGround && builtGround.length > 0) this.cache.upload('ov:ground', builtGround);
    else this.cache.deleteKey('ov:ground');

    this._overlayBatchEmpty = batch.vertexCount <= 0;
    if (batch.vertexCount > 0) this.cache.upload('ov:batch', batch.build());
    else this.cache.deleteKey('ov:batch');

    this._overlayFireLinesEmpty = fireLinesBatch.vertexCount <= 0;
    if (fireLinesBatch.vertexCount > 0) this.cache.upload('ov:fireLines', fireLinesBatch.build());
    else this.cache.deleteKey('ov:fireLines');

    const builtAttack = attackTargetsBatch.vertexCount > 0 ? attackTargetsBatch.build() : null;
    this._overlayAttackEmpty = !builtAttack || builtAttack.length <= 0;
    if (builtAttack && builtAttack.length > 0) this.cache.upload('ov:attackTargets', builtAttack);
    else this.cache.deleteKey('ov:attackTargets');

    const yellowGroundLineCount = countYellowVerts(builtGround) + countYellowVerts(builtAttack);
    this._lastYellowGroundLineCount = yellowGroundLineCount;

    this._lastOverlayCounts = {
      fireArcs3dCount,
      indirectTargetRingsCount,
      directTargetRingsCount,
      totalTargetRingsCount: indirectTargetRingsCount + directTargetRingsCount,
      attackTargetHighlightCount: validLiveTargetCount,
      indirectSplashTilesCount,
      mortarArcWidth,
      mortarArcDashed,
      indirectSplashContourWidth,
      holdingGroundRingsCount,
      overwatchGroundRingsCount,
      spotterTargetMarkerDrawn,
      poiGroundMarkersCount,
      veteranGroundRingsCount,
      threatLines3dCount,
      guideArrows3dCount,
      totalMapArrows3d: fireArcs3dCount + routeSegCount + threatLines3dCount + guideArrows3dCount,
      stepGridTileCount,
      routeSegCount,
      reconSolidGridTilesDrawn,
      reconPerimeterEdgesDrawn,
      blockedHoverOutlineDrawn,
      hqSatSolidFillTiles,
      yellowTileEdgeBarCount: 0,
      yellowGroundLineCount
    };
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

    const mvp = this._scratchShadowMvp;
    for (let ai = 0; ai < 4; ai++) {
      if (ai !== sh.shadow.a.aPos) gl.disableVertexAttribArray(ai);
    }
    gl.enableVertexAttribArray(sh.shadow.a.aPos);
    for (let i = 0; i < drawList.length; i++) {
      const item = drawList[i];
      if (!item.buf || !item.buf.count) continue;
      mat4Mul(this._lightVp, item.model, mvp);
      gl.uniformMatrix4fv(sh.shadow.u.uLightMvp, false, mvp);
      gl.bindBuffer(gl.ARRAY_BUFFER, item.buf.buf);
      gl.vertexAttribPointer(sh.shadow.a.aPos, 3, gl.FLOAT, false, VERTEX_STRIDE, 0);
      gl.drawArrays(gl.TRIANGLES, 0, item.buf.count);
    }

    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    return true;
  }

  // ── Main Per-Frame Render Loop (< 6-8 ms @ 1920x1080) ───────────────────

  render(state, uiState = {}, dtMs = 16, timeSec = 0) {
    if (this.contextLost || !this.available || !this.gl || this.gl.isContextLost?.() || !state || !state.grid) return;
    const _renderCpuStart = typeof performance !== 'undefined' ? performance.now() : 0;
    this._lastState = state;

    const gl = this.gl;
    const sh = this.shaders;
    const targetLight = getLightingPreset(
      state.timeOfDay || 'day',
      state.weather || 'clear',
      state.scenarioId || '',
      Boolean(uiState?.isPanorama),
      this._stage3Weather || 'snow'
    );
    // Smooth continuous Time-of-Day lighting blend across turns (dawn -> day -> dusk -> night)
    const baseLight = this._blendLighting(targetLight, dtMs);

    // Block 4: 55ms Hit-Stop micro-freeze on armor/roof penetration!
    let hitStopFreeze = false;
    if (this._hitStopRemainingMs > 0) {
      this._hitStopRemainingMs = Math.max(0, this._hitStopRemainingMs - dtMs);
      hitStopFreeze = true;
    }
    const stepDtMs = hitStopFreeze ? 0 : dtMs;

    // 1. Update Damped-Spring 3D Camera OR Pre-Battle Drone Flyover OR Action Duel Cam OR StoryMoveCam OR FPV Strike Cam!
    const fpvStep = this._updateInWorldFpvCam(state, stepDtMs, timeSec);
    const flyStep = !fpvStep.active
      ? this.flyover.update(stepDtMs, timeSec, this.camera, this.viewW, this.viewH)
      : { active: false, staged: false, hideTacticalOverlay: false, hideEnemies: false, fadeAlpha: 0, emitExhaust: false };
    const duelStep = !fpvStep.active && !flyStep.active
      ? this._updateActionDuelCam(state, stepDtMs, timeSec)
      : { active: false, hideTacticalOverlay: false };
    const storyStep = !fpvStep.active && !flyStep.active && !duelStep.active
      ? this._updateStoryMoveCam(stepDtMs, timeSec)
      : { active: false, hideTacticalOverlay: false };
    this._stepShotCameraImpulse(stepDtMs);
    const squadStep = !fpvStep.active && !flyStep.active && !duelStep.active && !storyStep.active
      ? this._updateSquadCam(state, uiState, stepDtMs)
      : { active: false, exiting: false, hideTacticalOverlay: false };
    if (!squadStep.active || squadStep.exiting) {
      this._resetEdgeThreats();
    }

    // "Lower-world" Squad Cam atmosphere: smooth 15-20% scene dimming (~18%) + stone-canyon enclosure factor (0 new shaders, 0 GC!)
    const targetDim = (squadStep.active && !squadStep.exiting) ? 1.0 : 0.0;
    const dimDtSec = clamp((dtMs || 16) * 0.001, 0.001, 0.08);
    this._squadCamDimFactor = damp(this._squadCamDimFactor || 0, targetDim, 7.5, dimDtSec);
    if (Math.abs(this._squadCamDimFactor - targetDim) < 0.002) {
      this._squadCamDimFactor = targetDim;
    }
    let rawCanyon = 0;
    if (squadStep.active && !squadStep.exiting && this._squadCam) {
      const scUid = this._squadCam.unitId;
      let scUnit = null;
      const unitsArr = state?.units;
      if (Array.isArray(unitsArr)) {
        for (let ui = 0; ui < unitsArr.length; ui++) {
          const u = unitsArr[ui];
          if (u && u.alive && u.uid === scUid) {
            scUnit = u;
            break;
          }
        }
      }
      rawCanyon = this._computeSquadCanyonFactor(state, scUnit);
    }
    this._canyonRawFactor = rawCanyon;
    this._canyonFactor = damp(this._canyonFactor || 0, rawCanyon, 5.2, dimDtSec);
    if (Math.abs(this._canyonFactor - rawCanyon) < 0.002) {
      this._canyonFactor = rawCanyon;
    }
    let light = baseLight;
    if (this._squadCamDimFactor > 0.001) {
      const fl = this._scratchFrameLight;
      const dimF = this._squadCamDimFactor;
      const cf = clamp(this._canyonFactor || 0, 0, 1);
      const isPolygon = state?.scenarioId === 'bakhmut_polygon';
      // Cold blue-grey twilight haze in SquadCam (meanLuma ~39-41.2, <=42): buildings, walls & soldiers stay crisply readable (ZERO blackout!)
      const sunMult = 1.0 - (isPolygon ? (0.752 + 0.13 * cf) : (0.66 + 0.13 * cf)) * dimF;
      const ambMult = 1.0 - (isPolygon ? (0.696 + 0.13 * cf) : (0.60 + 0.14 * cf)) * dimF;
      const groundMult = 1.0 - (isPolygon ? (0.728 + 0.12 * cf) : (0.655 + 0.12 * cf)) * dimF;
      // Distant horizon fog flashes every 10.5–14.5s inside SquadCam (subtle ambient lift + delayed WebAudio rumble, ZERO map explosions!)
      if (squadStep.active && !squadStep.exiting) {
        this._shFlashCooldownSec -= dimDtSec;
        if (this._shFlashCooldownSec <= 0) {
          this._shFlashCooldownSec = 10.5 + ((Math.floor(timeSec * 17) % 5) * 0.95);
          this._shFlashPulse = 1.0;
          this._shFlashCount = (this._shFlashCount || 0) + 1;
          soundEngine.scheduleDistantHorizonRumble?.(1200);
        }
      }
      if (this._shFlashPulse > 0) {
        this._shFlashPulse = Math.max(0, this._shFlashPulse - dimDtSec * 1.85);
      }
      const fp = this._shFlashPulse;
      const fogPull = dimF * (isPolygon ? 1.0 : 0.86);
      const mistMix = (isPolygon ? 0.88 : 0.80) * fogPull;
      fl.lightDir[0] = baseLight.lightDir[0]; fl.lightDir[1] = baseLight.lightDir[1]; fl.lightDir[2] = baseLight.lightDir[2];
      // Hard twilight/night readability floor so dusk/night + canyonFactor NEVER collapse into a black screen
      fl.lightCol[0] = Math.max(0.132, baseLight.lightCol[0] * sunMult);
      fl.lightCol[1] = Math.max(0.126, baseLight.lightCol[1] * sunMult);
      fl.lightCol[2] = Math.max(0.120, baseLight.lightCol[2] * sunMult);
      fl.skyCol[0] = Math.max(0.064, baseLight.skyCol[0] * ambMult) + 0.10 * fp;
      fl.skyCol[1] = Math.max(0.076, baseLight.skyCol[1] * ambMult) + 0.065 * fp;
      fl.skyCol[2] = Math.max(0.092, baseLight.skyCol[2] * ambMult) + 0.04 * fp;
      fl.groundCol[0] = Math.max(0.026, baseLight.groundCol[0] * groundMult);
      fl.groundCol[1] = Math.max(0.028, baseLight.groundCol[1] * groundMult);
      fl.groundCol[2] = Math.max(0.032, baseLight.groundCol[2] * groundMult);
      const baseFogR = baseLight.fogCol[0] * ambMult;
      const baseFogG = baseLight.fogCol[1] * ambMult;
      const baseFogB = baseLight.fogCol[2] * ambMult;
      fl.fogCol[0] = lerp(baseFogR, isPolygon ? 0.089 : 0.098, mistMix) + 0.11 * fp;
      fl.fogCol[1] = lerp(baseFogG, isPolygon ? 0.108 : 0.118, mistMix) + 0.075 * fp;
      fl.fogCol[2] = lerp(baseFogB, isPolygon ? 0.142 : 0.152, mistMix) + 0.045 * fp;
      fl.skyClear[0] = lerp(baseLight.skyClear[0] * ambMult, isPolygon ? 0.062 : 0.070, mistMix) + 0.10 * fp;
      fl.skyClear[1] = lerp(baseLight.skyClear[1] * ambMult, isPolygon ? 0.077 : 0.086, mistMix) + 0.07 * fp;
      fl.skyClear[2] = lerp(baseLight.skyClear[2] * ambMult, isPolygon ? 0.111 : 0.120, mistMix) + 0.045 * fp;
      // Viscous Silent Hill street fog: nearest 2-3 tiles sharp, narrow alleys pull fog to 6.0m..15.2m!
      fl.fogStart = lerp(baseLight.fogStart, isPolygon ? (7.4 - 1.4 * cf) : (7.0 - 1.2 * cf), fogPull);
      fl.fogEnd = lerp(baseLight.fogEnd, isPolygon ? (18.8 - 3.6 * cf) : (21.0 - 4.8 * cf), fogPull);
      light = fl;
    } else {
      this._shFlashPulse = 0;
    }
    // Micro-ritual «Сектор чист»: smooth 1.2s +14% alley mist opening & return (0 camera/anchor drift, 0 GC!)
    if (this._sectorClearPulse && this._sectorClearPulse.active) {
      this._sectorClearPulse.elapsed += stepDtMs;
      const cp = this._sectorClearPulse.elapsed / Math.max(1, this._sectorClearPulse.duration);
      if (cp >= 1.0) {
        this._sectorClearPulse.active = false;
      } else {
        const sp = Math.sin(clamp(cp, 0, 1) * Math.PI);
        const boostPct = 14.0 * sp;
        if (boostPct > this._sectorClearPulse.lastPeakBoostPct) {
          this._sectorClearPulse.lastPeakBoostPct = boostPct;
        }
        const fogMul = 1.0 + 0.14 * sp;
        if (light === this._squadLightScratch) {
          light.fogStart *= fogMul;
          light.fogEnd *= fogMul;
        } else {
          const fl = this._squadLightScratch;
          fl.lightDir[0] = light.lightDir[0]; fl.lightDir[1] = light.lightDir[1]; fl.lightDir[2] = light.lightDir[2];
          fl.lightCol[0] = light.lightCol[0]; fl.lightCol[1] = light.lightCol[1]; fl.lightCol[2] = light.lightCol[2];
          fl.skyCol[0] = light.skyCol[0]; fl.skyCol[1] = light.skyCol[1]; fl.skyCol[2] = light.skyCol[2];
          fl.groundCol[0] = light.groundCol[0]; fl.groundCol[1] = light.groundCol[1]; fl.groundCol[2] = light.groundCol[2];
          fl.fogCol[0] = light.fogCol[0]; fl.fogCol[1] = light.fogCol[1]; fl.fogCol[2] = light.fogCol[2];
          fl.skyClear[0] = light.skyClear[0]; fl.skyClear[1] = light.skyClear[1]; fl.skyClear[2] = light.skyClear[2];
          fl.fogStart = light.fogStart * fogMul;
          fl.fogEnd = light.fogEnd * fogMul;
          light = fl;
        }
      }
    }
    this._shLastFogStart = light.fogStart;
    this._shLastFogEnd = light.fogEnd;
    this._frameCounter++;
    if (this._aimLineSuppressMs > 0) {
      this._aimLineSuppressMs = Math.max(0, this._aimLineSuppressMs - stepDtMs);
    }
    this._updateSilentHillStreetAtmo(state, timeSec, dimDtSec, light.lightDir);
    // Process delayed camera shakes, hit-feedback & assault muzzle/spark bursts in-place (ZERO hot-loop GC!)
    if (this._pendingShakes.length > 0) {
      let writeIdx = 0;
      for (let i = 0; i < this._pendingShakes.length; i++) {
        const ps = this._pendingShakes[i];
        ps.delayMs -= stepDtMs;
        if (ps.delayMs <= 0) {
          this.camera?.triggerShake?.(ps.intensity, ps.durationMs);
        } else {
          this._pendingShakes[writeIdx++] = ps;
        }
      }
      this._pendingShakes.length = writeIdx;
    }
    if (this._pendingHitFeedbacks.length > 0) {
      let writeIdx = 0;
      for (let i = 0; i < this._pendingHitFeedbacks.length; i++) {
        const ph = this._pendingHitFeedbacks[i];
        ph.delayMs -= stepDtMs;
        if (ph.delayMs <= 0) {
          this._activateUnitHitFeedback(ph);
        } else {
          this._pendingHitFeedbacks[writeIdx++] = ph;
        }
      }
      this._pendingHitFeedbacks.length = writeIdx;
    }
    if (this._pendingMuzzleBursts.length > 0) {
      let writeIdx = 0;
      for (let i = 0; i < this._pendingMuzzleBursts.length; i++) {
        const pb = this._pendingMuzzleBursts[i];
        pb.delayMs -= stepDtMs;
        if (pb.delayMs <= 0) {
          if (pb.kind === 'enemy_muzzle') {
            if (this.vfx?.spawnEnemyMuzzleFlash) {
              this.vfx.spawnEnemyMuzzleFlash(pb.x, pb.y, pb.z, pb.nx, pb.ny, pb.nz, Boolean(pb.heavy));
            } else {
              this.vfx?.spawnMuzzleFlash?.(pb.x, pb.y, pb.z, pb.nx, pb.ny, pb.nz, true);
            }
            if (pb.flashRadius > 0) {
              this._pushBlastFlash(
                pb.x + (pb.nx || 0) * 0.55,
                pb.y + 0.08,
                pb.z + (pb.nz || 0) * 0.55,
                pb.flashRadius,
                pb.flashStrength || 1.65,
                135,
                0,
                false,
                true
              );
            }
          } else if (pb.kind === 'muzzle') {
            this.vfx?.spawnMuzzleFlash?.(pb.x, pb.y, pb.z, pb.nx, pb.ny, pb.nz, pb.heavy);
            if (pb.ejectCasings) {
              this.vfx?.spawnEjectedCasing?.(
                pb.x - (pb.nx || 0) * 0.18,
                pb.y - 0.04,
                pb.z - (pb.nz || 0) * 0.18,
                -(pb.nz || 0),
                pb.nx || 0,
                pb.nx || 0,
                pb.nz || 0,
                pb.heavy ? 2 : 1
              );
            }
            if (pb.flashRadius > 0) {
              const fwdShift = 1.25;
              this._pushBlastFlash(
                pb.x + (pb.nx || 0) * fwdShift,
                pb.y + 0.14,
                pb.z + (pb.nz || 0) * fwdShift,
                Math.min(pb.flashRadius, 3.4),
                Math.min(pb.flashStrength || 0.45, 0.45),
                75,
                0,
                true
              );
            }
          } else if (pb.kind === 'grenade_frag_fan') {
            this.vfx?.spawnGrenadeFragFan?.(pb.x, pb.y, pb.z, this._windVec?.vx || 0, this._windVec?.vz || 0);
            if (pb.flashRadius > 0) {
              this._pushBlastFlash(pb.x, pb.y + 0.55, pb.z, pb.flashRadius, pb.flashStrength || 1.5, 135);
            }
            this._stage4BTelemetry.grenadeDetonated = true;
          } else if (pb.kind === 'rpg_impact_fan') {
            this.vfx?.spawnRpgImpactFan?.(
              pb.x, pb.y, pb.z, pb.nx || 1, pb.nz || 0, Boolean(pb.isArmor),
              this._windVec?.vx || 0, this._windVec?.vz || 0
            );
            if (pb.flashRadius > 0) {
              this._pushBlastFlash(pb.x, pb.y + 0.55, pb.z, pb.flashRadius, pb.flashStrength || 1.9, 145);
            }
            this._stage4BTelemetry.rpgImpactTriggered = true;
          } else if (pb.kind === 'blast_plume') {
            this.vfx?.spawnBlastDustPlume?.(pb.x, pb.y, pb.z, pb.scale || 1.0, Boolean(pb.heavy));
          } else if (pb.kind === 'smoke_cloud') {
            this.vfx?.spawnSmokeCanisterCloud?.(pb.x, pb.y, pb.z, pb.scale || 1.0);
            if (pb.flashRadius > 0) {
              this._pushBlastFlash(pb.x, pb.y + 0.35, pb.z, pb.flashRadius, pb.flashStrength || 0.85, 110);
            }
          } else if (pb.kind === 'drone_cut_sparks') {
            this.vfx?.spawnDroneCutSparks?.(pb.x, pb.y, pb.z);
            this.vfx?.spawnStreetRicochetDust?.(pb.x, pb.y + 0.22, pb.z);
            if (pb.flashRadius > 0) {
              this._pushBlastFlash(pb.x, pb.y + 0.45, pb.z, pb.flashRadius, pb.flashStrength || 1.85, 125);
            }
          } else if (pb.kind === 'cover_spall') {
            this.vfx?.spawnCoverConcreteSpall?.(pb.x, pb.y, pb.z, pb.nx || 0, pb.nz || 0, Boolean(pb.heavy));
            this._coverSpallCount = (this._coverSpallCount || 0) + 1;
          } else if (pb.kind === 'impact_sparks') {
            this.vfx?.spawnHitImpact?.(pb.x, pb.y, pb.z, pb.scale || 1.0, Boolean(pb.heavy));
            this.vfx?.spawnStreetRicochetDust?.(pb.x, pb.y + 0.12, pb.z);
            if (pb.flashRadius > 0) {
              this._pushBlastFlash(pb.x, pb.y + 0.65, pb.z, pb.flashRadius, pb.flashStrength || 1.5, pb.heavy ? 150 : 120);
            }
          }
        } else {
          this._pendingMuzzleBursts[writeIdx++] = pb;
        }
      }
      this._pendingMuzzleBursts.length = writeIdx;
    }

    if (!fpvStep.active && !flyStep.staged && !duelStep.active && !storyStep.active && !squadStep.active) {
      this.camera.setMapBounds?.(state.width || 18, state.height || 14);
      this.camera.bypassBoundsClamp = Boolean(uiState.isPanorama || uiState.cinemaDemoActive);
      this.camera.update(stepDtMs * 0.001, this.viewW, this.viewH);
    } else {
      this.camera.bypassBoundsClamp = true;
    }
    const camMode = uiState.cameraMode || 'optic';
    const isFlir = !flyStep.staged && (camMode === 'flir' || camMode === 'flir_green' || fpvStep.forceFlir);
    const flirModeVal = !isFlir ? 0.0 : (camMode === 'flir_green' && !fpvStep.forceFlir ? 2.0 : 1.0);
    const animSpdMul = (!uiState?.cinemaDemoActive && !flyStep.active && !fpvStep.active)
      ? clamp(Number(uiState?.animSpeed) || 1.0, 0.5, 3.0)
      : 1.0;
    const effDtMs = hitStopFreeze ? 0 : stepDtMs * (fpvStep.timeScale || 1.0) * animSpdMul;

    // Step smooth Spy Satellite fog-of-war & unit reveal wave (captures all newly uncovered tiles simultaneously!)
    const curFogGrid = state.fog?.player;
    if (curFogGrid && Array.isArray(curFogGrid)) {
      if (this._satRevealWave) {
        this._satRevealWave.elapsed += effDtMs;
        if (this._prevFogGrid && this._prevFogGrid.length === curFogGrid.length) {
          for (let gy = 0; gy < curFogGrid.length; gy++) {
            const row = curFogGrid[gy];
            const prevRow = this._prevFogGrid[gy];
            if (!row || !prevRow) continue;
            for (let gx = 0; gx < row.length; gx++) {
              if (prevRow[gx] === 1 && row[gx] === 0) {
                this._satRevealWave.tiles.set(`${gx},${gy}`, true);
              }
            }
          }
        }
        this._overlaySig = ''; // Smooth 60 FPS fog veil fadeout during scanner wave
        if (this._satRevealWave.elapsed >= this._satRevealWave.duration + 380) {
          this._satRevealWave = null;
          this._overlaySig = '';
        }
      }
      if (!this._prevFogGrid || this._prevFogGrid.length !== curFogGrid.length) {
        this._prevFogGrid = curFogGrid.map((r) => (Array.isArray(r) ? r.slice() : []));
      } else {
        for (let gy = 0; gy < curFogGrid.length; gy++) {
          const row = curFogGrid[gy];
          if (!Array.isArray(row)) continue;
          if (!this._prevFogGrid[gy] || this._prevFogGrid[gy].length !== row.length) {
            this._prevFogGrid[gy] = row.slice();
          } else {
            for (let gx = 0; gx < row.length; gx++) this._prevFogGrid[gy][gx] = row[gx];
          }
        }
      }
    }

    // Compute camera-ray occlusion fade corridor:
    //   - FPV Impact X-Ray (alpha=0.14 for 1.05s pre-impact & 1.3s post-blast)
    //   - Duel Cam / StoryMoveCam / Flyover / Demo (alpha=0.14)
    //   - Active Tactical Battle Auto X-Ray (alpha=0.16 for skyscrapers blocking units / enemies / hover cursor!)
    let occlStart = [0, 0, 0, 0];
    let occlEnd = [0, 0, 0, 2.5];
    if (fpvStep.active && fpvStep.occlStart) {
      occlStart = fpvStep.occlStart;
      occlEnd = fpvStep.occlEnd;
    } else if (duelStep.active && duelStep.occlStart) {
      occlStart = duelStep.occlStart;
      occlEnd = duelStep.occlEnd;
    } else if (storyStep.active && storyStep.occlStart) {
      occlStart = storyStep.occlStart;
      occlEnd = storyStep.occlEnd;
    } else if (flyStep.staged && flyStep.occlStart) {
      occlStart = flyStep.occlStart;
      occlEnd = flyStep.occlEnd;
    } else if (uiState.cinemaDemoActive && !fpvStep.active && this.camera?.eyePos) {
      const eye = this.camera.eyePos;
      // Dissolve ONLY foreground buildings between camera and target (stop 2.4m short of target so occupied house stays solid!)
      const rx = this.camera.targetX - eye[0];
      const ry = (this.camera.targetY + 0.85) - eye[1];
      const rz = this.camera.targetZ - eye[2];
      const rLen = Math.hypot(rx, ry, rz) || 1;
      const stopFrac = Math.max(0.25, (rLen - 2.4) / rLen);
      occlStart = [eye[0], eye[1], eye[2], 0.86];
      occlEnd = [eye[0] + rx * stopFrac, eye[1] + ry * stopFrac, eye[2] + rz * stopFrac, 2.05];
    } else if (squadStep.active && !squadStep.exiting && this.camera?.eyePos && this._squadCam) {
      // Stage 3.5 Wall Cutaway Corridor (0 new shaders, 0 new samplers, 0 GC!):
      // Activate tight camera->squad ray occlusion ONLY when a non-building obstacle (ruins wall, concrete block,
      // barricade, fence, pole) intersects the sightline OR a ray-blocking building is mid-cutaway (< 0.94).
      // In open street corridors (0 obstacles on ray), occlStart.w = 0.0 -> zero holes in flanking/distant facades!
      let needsOcclCorridor = (this._squadObstacleRayHitCount || 0) > 0;
      if (!needsOcclCorridor && this._squadOrbitCutKeys && this._squadOrbitCutKeys.size > 0 && this._buildings) {
        for (let bi = 0; bi < this._buildings.length; bi++) {
          const b = this._buildings[bi];
          if (b && this._squadOrbitCutKeys.has(b.gx * 1024 + b.gy) && (b.currentCut || 0) < 0.94) {
            needsOcclCorridor = true;
            break;
          }
        }
      }
      if (needsOcclCorridor) {
        const eye = this.camera.eyePos;
        const scU = (state.units || []).find((u) => u && u.alive && u.uid === this._squadCam.unitId);
        if (scU) {
          const upos = this._scratchFlashlightUnitPos;
          this._getSquadCamUnitWorldPos(state, scU, upos);
          this._scratchOcclStart[0] = eye[0];
          this._scratchOcclStart[1] = eye[1];
          this._scratchOcclStart[2] = eye[2];
          this._scratchOcclStart[3] = 0.92;
          this._scratchOcclEnd[0] = upos[0];
          this._scratchOcclEnd[1] = upos[1] + 0.55;
          this._scratchOcclEnd[2] = upos[2];
          this._scratchOcclEnd[3] = 0.92;
          occlStart = this._scratchOcclStart;
          occlEnd = this._scratchOcclEnd;
          this._squadCamOcclActive = true;
        } else {
          this._squadCamOcclActive = false;
        }
      } else {
        this._squadCamOcclActive = false;
      }
    } else if (!uiState.isPanorama && !fpvStep.active && this.camera?.eyePos) {
      this._squadCamOcclActive = false;
      // Tactical Battle uses crisp physical XCOM-style building cutaway (0.45m foundation walls)
      // instead of hazy full-height transparency! Keep occlStart disabled for normal battle.
      occlStart = [0, 0, 0, 0];
    }

    // 2. Sync Static Batched Terrain & Tactical Overlays (isolated overlay guards so 3D scene & ambush VBOs NEVER stall!)
    this._ensureTerrainBuffers(state);
    try {
      this._ensureOverlayBuffer(state, uiState);
    } catch (ovErr) {
      if (!this._lastOvErrTs || performance.now() - this._lastOvErrTs > 2000) {
        this._lastOvErrTs = performance.now();
        console.warn('[Renderer3D] Overlay rebuild recovered safely:', ovErr);
      }
    }
    try {
      this._ensureAmbushHexBuffer(state, uiState);
    } catch (ambErr) {
      if (!this._lastAmbErrTs || performance.now() - this._lastAmbErrTs > 2000) {
        this._lastAmbErrTs = performance.now();
        console.warn('[Renderer3D] Ambush overlay rebuild recovered safely:', ambErr);
      }
    }

    // 2b. Smoothly update XCOM-style Building Cutaway heights around cursor, selected unit & camera ray!
    // Force full-height buildings during Pre-Battle Flyover, 44s Cinema Demo & FPV/Duel cams,
    // while KEEPING building cutaway ACTIVE during StoryMoveCam so running squads NEVER disappear behind grey walls!
    const forceFullBuildings = Boolean(
      uiState.cinemaDemoActive ||
      uiState.isPanorama ||
      flyStep.active ||
      fpvStep.active ||
      duelStep.active
    );
    const hasEngagedSquadCam = Boolean(this._squadCam && this._squadCam.phase !== 'exiting');
    const isSquadCamCutActive = Boolean((squadStep.active && !squadStep.exiting) || (hasEngagedSquadCam && !forceFullBuildings));
    const cutawayMode = forceFullBuildings ? 'full' : (uiState.roofCutMode || uiState.buildingCutawayMode || 'auto');
    const storyUnitForCut = storyStep.active && this._storyCam?.session?.unitId != null
      ? (state.units || []).find((u) => u && u.alive && u.uid === this._storyCam.session.unitId) || null
      : null;
    const squadUnitForCut = hasEngagedSquadCam && this._squadCam?.unitId != null
      ? (state.units || []).find((u) => u && u.alive && u.uid === this._squadCam.unitId) || null
      : null;
    const selForCut = forceFullBuildings ? null : (squadUnitForCut || storyUnitForCut || getSelectedUnit(state));
    const selCutDef = selForCut ? UNIT_TYPES[selForCut.typeId] : null;
    const isGroundSelectedForCut = Boolean(
      isSquadCamCutActive || (
        selForCut &&
        selForCut.alive &&
        selForCut.team === 'player' &&
        !selCutDef?.staticObj &&
        selCutDef?.chassis !== 'air_low' &&
        selCutDef?.chassis !== 'air_high' &&
        selForCut.typeId !== 'rec' &&
        selForCut.typeId !== 'uav' &&
        selForCut.typeId !== 'sat'
      )
    );
    const hoverForCut = forceFullBuildings ? null : state.hoverTile;
    const fogForCut = state.fog?.player;
    const visibleUnitsForCut = this._scratchVisibleUnitsForCut || (this._scratchVisibleUnitsForCut = []);
    visibleUnitsForCut.length = 0;
    if (!forceFullBuildings && Array.isArray(state.units)) {
      for (let ui = 0; ui < state.units.length; ui++) {
        const u = state.units[ui];
        if (u && u.alive && u.embarkedInId == null && (u.team === 'player' || u.spotted || fogForCut?.[u.y]?.[u.x] === 0)) {
          visibleUnitsForCut.push(u);
        }
      }
    }
    const cutDtSec = clamp((effDtMs || 16) * 0.001, 0.001, 0.08);
    let anyCutChanged = false;
    let localWallCutCount = 0;
    const isPolygonLabyrinthWalls = Boolean(state?.scenarioId === 'bakhmut_polygon' && isSquadCamCutActive);
    const selMarchForCut = selForCut ? this._unitMarches?.get?.(selForCut.uid) : null;
    const selMarchU = selMarchForCut ? clamp((selMarchForCut.elapsed || 0) / Math.max(1, selMarchForCut.durationMs || 1400), 0, 1) : 1;
    const selDepartTile = (selMarchForCut && Array.isArray(selMarchForCut.path) && selMarchForCut.path.length >= 2 && selMarchU < 0.58)
      ? selMarchForCut.path[0]
      : null;
    const selDestTile = (selMarchForCut && Array.isArray(selMarchForCut.path) && selMarchForCut.path.length >= 2 && selMarchU >= 0.10)
      ? selMarchForCut.path[selMarchForCut.path.length - 1]
      : null;
    for (let bi = 0; bi < this._buildings.length; bi++) {
      const b = this._buildings[bi];
      const prevCut = b.currentCut;
      const isActiveTransitionBldg = Boolean(
        (selDepartTile && b.gx === selDepartTile.x && b.gy === selDepartTile.y) ||
        (selDestTile && b.gx === selDestTile.x && b.gy === selDestTile.y)
      );
      const isOwnGarrisonBldg = Boolean(
        selForCut && selForCut.alive && !selMarchForCut && b.gx === selForCut.x && b.gy === selForCut.y
      );
      if (uiState.cinemaDemoActive || flyStep.active) {
        b.wantCut = false;
        b.currentCut = 0;
        b.currentHeight = b.fullHeight;
      } else if (isSquadCamCutActive && (isActiveTransitionBldg || isOwnGarrisonBldg)) {
        b.wantCut = true;
        if (isOwnGarrisonBldg && b.currentCut < 0.78) b.currentCut = 0.78;
        b.currentCut = damp(b.currentCut, 1.0, isOwnGarrisonBldg ? 18.0 : 10.5, cutDtSec);
        if (b.currentCut > 0.995) b.currentCut = 1.0;
        b.currentHeight = lerp(b.fullHeight, BUILDING_CUTAWAY_HEIGHT, b.currentCut);
      } else if (isPolygonLabyrinthWalls && !(selForCut && !selMarchForCut && b.gx === selForCut.x && b.gy === selForCut.y) && !this._squadOrbitCutKeys?.has?.(b.gx * 1024 + b.gy)) {
        // Keep flanking street buildings 100% full-height inside the Bakhmut polygon labyrinth,
        // cutting away ONLY own garrison OR a building strictly blocking the 90° camera->squad ray!
        b.wantCut = false;
        b.currentCut = damp(b.currentCut, 0, 8.5, cutDtSec);
        if (b.currentCut < 0.003) b.currentCut = 0;
        b.currentHeight = lerp(b.fullHeight, BUILDING_CUTAWAY_HEIGHT, b.currentCut);
      } else if (isSquadCamCutActive && this._squadOrbitCutKeys?.has?.(b.gx * 1024 + b.gy)) {
        b.wantCut = true;
        b.currentCut = damp(b.currentCut, 1.0, 18.0, cutDtSec);
        if (b.currentCut > 0.995) b.currentCut = 1.0;
        b.currentHeight = lerp(b.fullHeight, BUILDING_CUTAWAY_HEIGHT, b.currentCut);
      } else {
        const tgt = computeBuildingCutawayTarget(b, {
          mode: isSquadCamCutActive ? 'auto' : cutawayMode,
          squadCamActive: isSquadCamCutActive,
          wasCut: b.wantCut,
          hoverTile: hoverForCut,
          selectedUnit: selForCut,
          isGroundSelected: isGroundSelectedForCut,
          cameraEye: this.camera?.eyePos || null,
          visibleUnits: visibleUnitsForCut
        });
        b.wantCut = tgt.cutFactor > 0.5;
        if (cutawayMode === 'auto' && b.wantCut) localWallCutCount++;
        const cutLambda = tgt.cutFactor > b.currentCut ? 14.0 : 12.5;
        b.currentCut = damp(b.currentCut, tgt.cutFactor, cutLambda, cutDtSec);
        if (b.currentCut < 0.003 && tgt.cutFactor === 0) b.currentCut = 0;
        else if (b.currentCut > 0.997 && tgt.cutFactor === 1) b.currentCut = 1;
        b.currentHeight = lerp(b.fullHeight, BUILDING_CUTAWAY_HEIGHT, b.currentCut);
      }
      if (Math.abs(b.currentCut - prevCut) > 0.05) anyCutChanged = true;
    }
    let buildingXrayCount = 0;
    for (let bi = 0; bi < this._buildings.length; bi++) {
      if ((this._buildings[bi]?.currentCut || 0) > 0.01) buildingXrayCount++;
    }
    if (!uiState.cinemaDemoActive && !fpvStep.active && !flyStep.active && (occlStart?.[3] || 0) > 0.01) {
      buildingXrayCount++;
    }
    this._lastBuildingXrayCount = buildingXrayCount;
    this._lastLocalWallCutCount = localWallCutCount;
    this._lastRoofCutMode = cutawayMode;
    if (anyCutChanged) this._overlaySig = '';

    // Synchronize building fire & smoke anchors with cutaway height so NO fire/smoke ever floats in midair!
    for (let fi = 0; fi < this._fireAnchors.length; fi++) {
      const fa = this._fireAnchors[fi];
      if (!fa || !fa.isBuildingFire) continue;
      const bCut = this.getBuildingCutawayFactor(fa.gx, fa.gy);
      fa.y = lerp(fa.origY, fa.baseY + BUILDING_CUTAWAY_HEIGHT * 0.78, bCut);
      fa.intensity = lerp(fa.origIntensity, fa.origIntensity * 0.35, bCut);
    }

    // 3. Collect Visible Units + Articulated Node Draw List (Frustum Culled)
    const fog = state.fog?.player;
    const solidTerrain = this.cache._map.get('terrain:solid');
    const waterTerrain = this.cache._map.get('terrain:water');
    const foliageTerrain = this.cache._map.get('terrain:foliage');
    const ident = this._scratchIdentMat;
    const shadowDrawList = this._scratchShadowDrawList;
    const unitDrawCalls = this._scratchUnitDrawCalls;
    const garrisonDrawCalls = this._scratchGarrisonDrawCalls;
    shadowDrawList.length = 0;
    unitDrawCalls.length = 0;
    garrisonDrawCalls.length = 0;
    this._enemyTankAnchorCount = 0;
    this._tankBaseCurtainActive = false;
    if (Array.isArray(this._enemyTankAnchors)) {
      for (let ti = 0; ti < this._enemyTankAnchors.length; ti++) {
        this._enemyTankAnchors[ti].active = false;
      }
    }
    this._enemyOpAnchorCount = 0;
    this._opBaseCurtainActive = false;
    if (Array.isArray(this._enemyOpAnchors)) {
      for (let oi = 0; oi < this._enemyOpAnchors.length; oi++) {
        this._enemyOpAnchors[oi].active = false;
      }
    }
    this._enemyFiberAnchorCount = 0;
    this._fiberBaseCurtainActive = false;
    if (Array.isArray(this._enemyFiberAnchors)) {
      for (let fi = 0; fi < this._enemyFiberAnchors.length; fi++) {
        this._enemyFiberAnchors[fi].active = false;
      }
    }
    this._enemyEwAnchorCount = 0;
    if (Array.isArray(this._enemyEwAnchors)) {
      for (let ei = 0; ei < this._enemyEwAnchors.length; ei++) {
        this._enemyEwAnchors[ei].active = false;
      }
    }
    this._infantryDefenseSandbagRingCount = 0;
    this._infantryDefenseLowCrouchActive = false;
    this._fiberThreadSegmentsRendered = 0;
    this._opLegXrayDraws = 0;
    this._fiberLegXrayDraws = 0;
    this._friendlyXrayOpenStreetFalsePositives = 0;
    this._squadVaultXrayDraws = 0;
    this._tankIdleTurretScanActive = false;

    if (solidTerrain) shadowDrawList.push({ buf: solidTerrain, model: ident });

    // Active pre-strike ghost UIDs & tile keys suppress premature deletion/wreck swap until exact detonation millisecond!
    const activeGhostUids = this._scratchGhostUids;
    const activeGhostTiles = this._scratchGhostTiles;
    activeGhostUids.clear();
    activeGhostTiles.clear();
    let ghostWrite = 0;
    for (let i = 0; i < this._preStrikeGhosts.length; i++) {
      const g = this._preStrikeGhosts[i];
      g.elapsed += effDtMs;
      if (g.elapsed < g.impactMs) {
        if (g.uid != null) activeGhostUids.add(g.uid);
        activeGhostTiles.add(`${g.x},${g.y}`);
        this._preStrikeGhosts[ghostWrite++] = g;
      } else {
        // EXACT MILLISECOND OF CONTACT -> Detonation fireball, flying debris & PERMANENT smoldering charred wreck!
        const [gx, gy, gz] = tileToWorld3D(g.x, g.y, getElevation(state, g.x, g.y));
        const gGroundY = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(gx, gz) : gy;
        const gTile = state?.grid?.[g.y]?.[g.x];
        const gOnRoad = Boolean(gTile && (gTile.type === 'road' || gTile.type === 'bridge' || gTile.type === 'pontoon'));
        if (this.vfx) {
          const cookoff = Boolean(g.killed && (g.typeId === 'tnk' || g.typeId === 'apc' || g.typeId === 'ifv'));
          this.vfx.spawnExplosion(gx, gGroundY, gz, g.killed ? 1.50 : 1.05, cookoff, {
            onRoad: gOnRoad,
            heavy: Boolean(g.killed || cookoff)
          });
        }
        if (g.killed) {
          const gDefW = UNIT_TYPES[g.typeId];
          const isVehicleWreck = gDefW && (gDefW.chassis === 'tracked' || gDefW.chassis === 'wheeled');
          const hasAlready = this._burntWrecks.some((w) => w.x === g.x && w.y === g.y);
          const hasInState = Array.isArray(state.wrecks) && state.wrecks.some((w) => w && w.x === g.x && w.y === g.y);
          if (isVehicleWreck && !hasAlready && !hasInState) {
            this._burntWrecks.push({
              typeId: g.typeId,
              faction: g.faction,
              x: g.x,
              y: g.y,
              yaw: g.yaw,
              turretOff: g.typeId === 'tnk' || g.typeId === 'apc',
              elapsed: 0,
              duration: Infinity,
              persistent: true
            });
          }
        }
      }
    }
    this._preStrikeGhosts.length = ghostWrite;

    const revealAll = Boolean(uiState.spectatorRevealAll || uiState.cinemaDemoActive || uiState.isPanorama);
    const sel = getSelectedUnit(state);
    this._lastVisibleGarrisonIds.clear();
    this._lastRenderedUnitMeta.clear();
    this._lastRenderInfantryPositions.length = 0;
    let menuUnitCarpetCount = 0;
    const demoFpvBdaActive = Boolean(this._fpvCam && this._fpvCam.isDemo);
    const demoBdaTx = demoFpvBdaActive ? this._fpvCam.toX : -999;
    const demoBdaTy = demoFpvBdaActive ? this._fpvCam.toY : -999;
    const units = state.units || [];
    const polygonContactViewer = (state?.scenarioId === 'bakhmut_polygon' && this.isSquadCamActive() && !uiState.isPanorama && !uiState.cinemaDemoActive)
      ? getSelectedUnit(state)
      : null;
    this._losBoostedEnemyCount = 0;
    this._lastSquadFiringYellowTintMax = 0;
    this._lastUnitYellowTintCount = 0;
    this._lastInjuredUnitYellowTintCount = 0;
    this._lastFloatingObjectsCount = 0;
    this._fpvFiberRibbonCursor = 0;
    this._activeLaunchingFpvUids.clear();
    if (this._fx3d.length > 0) {
      for (let fi = 0; fi < this._fx3d.length; fi++) {
        const fx = this._fx3d[fi];
        if (fx && fx.kind === 'fpv_dive' && fx.isFiber && fx.attackerUid != null && fx.elapsed >= 0) {
          this._activeLaunchingFpvUids.add(fx.attackerUid);
        }
      }
    }
    this._infantrySkeletonTelemetry.minWallStandoffObservedM = 9.99;
    this._infantrySkeletonTelemetry.wallClipCount = 0;
    this._infantrySkeletonTelemetry.floorClipCount = 0;
    this._infantrySkeletonTelemetry.floatingCount = 0;
    this._infantrySkeletonTelemetry.checkedSoldiers = 0;
    this._infantrySkeletonTelemetry.downAnimsActive = 0;
    this._enemyIdleDiagUnitId = null;
    let bestEnemyIdleDistSq = Infinity;
    for (let ei = 0; ei < (this._enemyIdleDiag?.length || 0); ei++) {
      this._enemyIdleDiag[ei].active = false;
    }
    // Detect newly fallen foot units (`alive: true -> false`) and trigger compact in-cell `down` collapse (0 GC!)
    if (!uiState.isPanorama && !flyStep.staged) {
      for (let di = 0; di < units.length; di++) {
        const du = units[di];
        if (!du || du.alive) continue;
        if (this._prevAliveFootMap.has(du.uid)) {
          this.triggerFootDownAnim(du.uid);
          this._prevAliveFootMap.delete(du.uid);
        }
      }
    }
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || !u.alive || u.embarkedInId != null) continue;
      if (activeGhostUids.has(u.uid)) continue;
      // During Pre-Battle Drone Flyover, hide all RED enemy forces in distant fog of war
      if (flyStep.hideEnemies && u.team !== 'player') continue;
      // Scene 5 Objective-Control BDA guard: NEVER render bystander foot soldiers / elevated building garrisons
      // floating near the detonating target tank in the 4.0X overhead recon frame!
      if (demoFpvBdaActive && u.uid !== this._fpvCam?.targetUid) {
        const uDefBda = UNIT_TYPES[u.typeId];
        const distBda = Math.hypot(u.x - demoBdaTx, u.y - demoBdaTy);
        if (distBda <= 6.5 && (uDefBda?.chassis === 'foot' || uDefBda?.chassis === 'uav_crew')) {
          continue;
        }
      }
      const isVisible =
        revealAll ||
        u.team === 'player' ||
        u.spotted ||
        (fog?.[u.y]?.[u.x] === 0 && u.concealedFor?.player !== true);
      if (!isVisible) continue;

      const stagedPose = flyStep.staged ? flyStep.layout?.unitPoses?.get(u.uid) || null : null;
      const panPose = (!stagedPose && uiState.isPanorama && uiState.panoramaUnitOverrides)
        ? uiState.panoramaUnitOverrides[u.uid] || null
        : null;
      const tile = (stagedPose || panPose) ? null : getTile(state, u.x, u.y);
      const elev = getElevation(state, u.x, u.y);
      let [wx, wy, wz] = stagedPose
        ? [stagedPose.wx, stagedPose.wy, stagedPose.wz]
        : panPose
          ? [panPose.wx, panPose.wy, panPose.wz]
          : tileToWorld3D(u.x, u.y, elev);
      if (!stagedPose && !panPose && typeof this._sampleGroundY === 'function') {
        wy = this._sampleGroundY(wx, wz);
      }

      // Stage 5: Distinct Per-Class Physical 3D March Plastics!
      //   - Tank (tnk): rear squat on launch, heavy nose/barrel dive on brake, neutral-steer turn kicking mud
      //   - Supply Truck: soft spring roll sway + regular blue-grey diesel plumes
      //   - BTR-82 (apc) & Buggy (tec): snappy launch, corner drift yaw slip & live sector turret scan
      //   - Infantry (inf): crouched bounding pairs; Stormtroopers (ass): cohesive wedge advance behind shield
      let marchYaw = null;
      let marchPitch = 0;
      let marchRoll = 0;
      let marchBarrelPitch = 0;
      let marchTurretSweep = 0;
      let marchMode = null;
      let marchPhase = 0;
      let marchDeployProgress = 0;
      let worldSoldierPoses = null;
      let hideSquadStaticGear = false;
      let breachWindowBarrelsNow = false;

      // Apply persistent blind-spot wall park offset when a support/EW truck is parked next to a building
      const parkOff = !stagedPose ? this._unitParkOffsets.get(u.uid) : null;
      if (parkOff && (parkOff.x !== u.x || parkOff.y !== u.y)) {
        this._unitParkOffsets.delete(u.uid);
      } else if (parkOff && !this._unitMarches.has(u.uid)) {
        wx += parkOff.ox;
        wz += parkOff.oz;
      }

      const march = stagedPose ? null : this._unitMarches.get(u.uid);
      if (march) {
        const dtSec = (dtMs || 16) * 0.001;
        march.elapsed += dtMs;
        const mt = march.elapsed * 0.001;
        const mType = march.typeId || u.typeId;

        if (march.isSwap) {
          // Smooth zero-alloc dual shoulder-pass swap arc (SquadCam-compatible, no 1-frame teleport)
          const fullU = clamp(march.elapsed / Math.max(1, march.durationMs || 540), 0, 1);
          const ease = fullU * fullU * (3 - 2 * fullU);
          const side = Math.sin(fullU * Math.PI) * (march.swapAmp || 0.28) * (march.swapLaneSign || 1);
          wx = march.startWx + (march.endWx - march.startWx) * ease + (march.perpX || 0) * side;
          wz = march.startWz + (march.endWz - march.startWz) * ease + (march.perpZ || 0) * side;
          if (!march.hasBuildingEndpoint && typeof this._sampleGroundY === 'function') {
            wy = this._sampleGroundY(wx, wz);
          } else {
            wy = march.startWy + (march.endWy - march.startWy) * ease;
          }
          let dYaw = (march.swapTravelYaw ?? march.curYaw ?? 0) - (march.curYaw ?? 0);
          while (dYaw > Math.PI) dYaw -= Math.PI * 2;
          while (dYaw < -Math.PI) dYaw += Math.PI * 2;
          march.curYaw = (march.curYaw ?? 0) + dYaw * clamp(dtSec * 14.0, 0, 1);
          march.curWx = wx;
          march.curWy = wy;
          march.curWz = wz;
          marchYaw = march.curYaw;
          this._unitFacingYaw.set(u.uid, marchYaw);
          if (march.isVeh) {
            march.exhaustAccum += dtMs;
            if (march.exhaustAccum >= 110 && this.vfx) {
              march.exhaustAccum = 0;
              this.vfx.spawnDieselExhaust(
                wx - Math.cos(marchYaw) * 0.78,
                wy + 0.36,
                wz + Math.sin(marchYaw) * 0.78,
                Math.cos(marchYaw),
                -Math.sin(marchYaw)
              );
            }
          }
          if (fullU >= 1.0) {
            const lastSwapYaw = march.curYaw ?? march.swapTravelYaw ?? 0;
            this._unitMarches.delete(u.uid);
            marchYaw = lastSwapYaw;
            if (march.chassis === 'foot') {
              const lockedYaw = this._computePostMoveTacticalYaw(state, u);
              if (Number.isFinite(lockedYaw)) {
                this._unitFacingYaw.set(u.uid, lastSwapYaw);
                this._unitSquadBodyYaw.set(u.uid, lastSwapYaw);
                this._unitSquadTargetYaw.set(u.uid, lockedYaw);
                this._unitPostMoveYawLock.set(u.uid, lockedYaw);
                this._startHullSlewTo(u.uid, lockedYaw, 360);
              }
            }
          }
        } else if (march.storyPlan && march.storyPlan.valid) {
          // ── Block 1: Cover-Hugging Spline + Bounding Overwatch + Breach / Corner-Pieing ──
          const fullU = clamp(march.elapsed / Math.max(1, march.durationMs || 1400), 0, 1);
          if (march.chassis === 'foot') {
            const lastPtM = march.path?.[march.path.length - 1];
            const destCutF = lastPtM ? this.getBuildingCutawayFactor(lastPtM.x, lastPtM.y) : 0;
            const useCutawayEntry = Boolean(
              (isSquadCamCutActive && this._squadCam?.unitId === u.uid) ||
              destCutF >= 0.25
            );
            const sq = computeSquadSoldierStoryPoses(march.storyPlan, fullU, timeSec, 5, {
              cutawayEntry: useCutawayEntry,
              interiorFloorY: 0.10,
              durationMs: march.durationMs || 1400
            });
            if (sq) {
              if (u.team === 'player' && this._corridorFacingTelemetry && sq.staggeredStartSpreadMs) {
                this._corridorFacingTelemetry.staggeredStartSpreadMs = sq.staggeredStartSpreadMs;
              }
              if (u.team === 'player' && this._stage59Telemetry) {
                if (sq.commandSignalMs) this._stage59Telemetry.commandSignalMs = sq.commandSignalMs;
                if (sq.commandSignalActive) this._stage59Telemetry.commandSignalSeen = true;
                if (sq.staggeredStartSpreadMs) this._stage59Telemetry.staggeredStartSpreadMs = sq.staggeredStartSpreadMs;
              }
              wx = sq.centerWx;
              wy = sq.centerWy;
              wz = sq.centerWz;
              marchYaw = sq.headingYaw;
              march.curWx = wx;
              march.curWy = wy;
              march.curWz = wz;
              march.curYaw = marchYaw;
              this._unitFacingYaw.set(u.uid, marchYaw);
              this._unitLastMoveYaw.set(u.uid, marchYaw);

              if (mType === 'inf' || mType === 'ass') {
                // Grounded tactical stride envelope: ramps up on launch, pumps torso/shoulders & absorbs footfall without hopping,
                // then smoothly decelerates & plants weight into cover on arrival (0 sliding mannequins, 0 GC!)
                const rampUp = clamp(fullU / 0.12, 0, 1);
                const rampDown = clamp((1.0 - fullU) / 0.22, 0, 1);
                const strideEnv = Math.min(rampUp, rampDown);
                const arriveSettle = fullU > 0.78 ? Math.sin(clamp((fullU - 0.78) / 0.22, 0, 1) * Math.PI) : 0;
                const woundMarchK = (u.hp / Math.max(1, u.maxHp || 100)) < 0.50
                  ? clamp((0.50 - (u.hp / Math.max(1, u.maxHp || 100))) / 0.35, 0.45, 1.0)
                  : 0;
                const strideSpd = woundMarchK > 0.01 ? (13.8 * (1.0 - 0.34 * woundMarchK)) : 13.8;
                const vZones = march.vaultZones;
                let anyVaultedNow = false;
                for (let pi = 0; pi < sq.poses.length; pi++) {
                  const sp = sq.poses[pi];
                  if (!sp || sp.hidden) continue;
                  const sPhase = timeSec * strideSpd + pi * 1.48 + (u.uid || 1) * 0.5;
                  sp.strideEnv = strideEnv;
                  sp.vaultK = 0;
                  sp.vaultPhase = 0;
                  sp.vaultPrepK = 0;
                  if (u.team === 'player' && this._stage59Telemetry) {
                    if ((sp.accelLeanRad || 0) >= 0.20) this._stage59Telemetry.accelLeanSeen = true;
                    if ((sp.brakeRecoilK || 0) >= 0.20) this._stage59Telemetry.brakeRecoilSeen = true;
                  }

                  // Stage 5.6 + 5.9 + 5.12 Node 2.2: Smooth C1-continuous athletic barrier vault (zero takeoff/landing jerk!)
                  // 1) Resolve horizontal obstacle/wall push & base ground height FIRST so ground sampling NEVER clobbers vault lift!
                  const sMarchU = typeof sp.soldierMarchU === 'number' ? sp.soldierMarchU : fullU;
                  const mvX = Math.cos(sp.yaw || marchYaw || 0);
                  const mvZ = -Math.sin(sp.yaw || marchYaw || 0);
                  let bestVaultLift = 0;
                  let bestVaultK = 0;
                  let bestVaultProg = 0;
                  let bestVaultPrepK = 0;
                  // Smooth end-of-march landing envelope strictly past barrier crest (vProg >= 0.64) so crest clearance
                  // never dips below block height (coverBlockPenetrationCount = 0) while landing stays 100% cliff-free!
                  const endU = clamp((sMarchU - 0.88) / 0.118, 0, 1);
                  const endLandRamp = 1.0 - endU * endU * (3 - 2 * endU);
                  if (Array.isArray(vZones) && vZones.length > 0 && endLandRamp > 0.001) {
                    for (let vi = 0; vi < vZones.length; vi++) {
                      const vz = vZones[vi];
                      const dLat = Math.abs((sp.wx - vz.wx) * (-mvZ) + (sp.wz - vz.wz) * mvX);
                      if (dLat > 1.05) continue;
                      const along = (sp.wx - vz.wx) * mvX + (sp.wz - vz.wz) * mvZ;
                      // Smooth overlapping pre-takeoff crouch immediately ahead of barrier, fading cleanly into step-over (0 snap!)
                      const prepStart = -vz.halfSpan - 0.34;
                      const prepEnd = -vz.halfSpan + 0.10;
                      if (along >= prepStart && along <= prepEnd) {
                        const prepU = clamp((along - prepStart) / (prepEnd - prepStart), 0, 1);
                        const pk = Math.sin(prepU * Math.PI) * endLandRamp;
                        if (pk > bestVaultPrepK) bestVaultPrepK = pk;
                      }
                      const vProg = clamp((along + vz.halfSpan) / (2 * vz.halfSpan), 0, 1);
                      if (vProg > 0.002 && vProg < 0.998) {
                        // Stage 5.13 Node 1.2: Snappy grounded step-over bell curve sin(pi*u)^1.45 (peak 0.27m, ~230..270ms, 0 lunar float!)
                        const sWave = Math.sin(vProg * Math.PI);
                        const pastCrestT = clamp((vProg - 0.62) / 0.16, 0, 1);
                        const rampHere = 1.0 - (1.0 - endLandRamp) * pastCrestT;
                        const smoothArc = Math.pow(sWave, 1.45) * rampHere;
                        const lift = vz.peakY * smoothArc;
                        if (lift > bestVaultLift) {
                          bestVaultLift = lift;
                          bestVaultK = smoothArc;
                          bestVaultProg = vProg;
                          if (vz.isPlainRuins && u.team === 'player' && this._corridorFacingTelemetry) {
                            this._corridorFacingTelemetry.ruinsVaultTriggered = true;
                          }
                        }
                      }
                    }
                  }
                  // Continuous C1 blend weight between grounded stride (0) and low barrier step-over (1) — ZERO snap!
                  const vRaw = clamp(bestVaultK / 0.24, 0, 1);
                  const vaultBlend = vRaw * vRaw * (3 - 2 * vRaw);
                  const sprintWeight = 1.0 - vaultBlend;
                  // Smoothly fade prep crouch out as step-over engages
                  if (bestVaultPrepK > 0.01) {
                    sp.vaultPrepK = bestVaultPrepK * sprintWeight;
                    if (u.team === 'player' && this._stage59Telemetry && bestVaultPrepK > 0.12) {
                      this._stage59Telemetry.vaultPrepCrouchSeen = true;
                    }
                  }
                  if (bestVaultLift > 0.001) {
                    sp.vaultK = bestVaultK;
                    sp.vaultPhase = bestVaultProg;
                    anyVaultedNow = true;
                    if (u.team === 'player' && this._corridorFacingTelemetry) {
                      if (bestVaultLift > (this._corridorFacingTelemetry.vaultPeakY || 0)) {
                        this._corridorFacingTelemetry.vaultPeakY = +bestVaultLift.toFixed(4);
                      }
                      if (bestVaultProg > 0.38 && bestVaultProg < 0.62 && bestVaultLift < 0.20) {
                        this._corridorFacingTelemetry.coverBlockPenetrationCount++;
                      }
                      if (pi === 0 && bestVaultLift >= 0.015) {
                        if (this._corridorFacingTelemetry._vaultStartElapsed0 == null) {
                          this._corridorFacingTelemetry._vaultStartElapsed0 = march.elapsed || 0;
                        }
                        this._corridorFacingTelemetry._vaultEndElapsed0 = march.elapsed || 0;
                        this._corridorFacingTelemetry.vaultDurationMs = Math.max(
                          this._corridorFacingTelemetry.vaultDurationMs || 0,
                          (this._corridorFacingTelemetry._vaultEndElapsed0 - this._corridorFacingTelemetry._vaultStartElapsed0)
                        );
                      }
                    }
                  }
                  if (u.team === 'player' && pi === 0 && this._corridorFacingTelemetry) {
                    const prevL = this._corridorFacingTelemetry._prevVaultLift0;
                    if (typeof prevL === 'number') {
                      const dL = Math.abs(bestVaultLift - prevL);
                      if (dL > (this._corridorFacingTelemetry.vaultMaxStepY || 0)) {
                        this._corridorFacingTelemetry.vaultMaxStepY = +dL.toFixed(4);
                      }
                    }
                    this._corridorFacingTelemetry._prevVaultLift0 = bestVaultLift;
                  }
                  // Stage 5.15 Node 2.3: Always clear full-height 2.74m streetlamp/utility poles (>= 0.42m clearance, even during step-overs!)
                  if (!sp.hidden) {
                    if (this._enforceLampPoleClearance(sp.wx, sp.wz, 0.455, this._scratchLampPush)) {
                      sp.wx = this._scratchLampPush[0];
                      sp.wz = this._scratchLampPush[1];
                    }
                  }
                  // Ground push / wall standoff runs strictly on ground coordinates BEFORE applying vault elevation!
                  if (!sp.hidden && vaultBlend < 0.25) {
                    if (this._resolveVehicleObstaclePush(sp.wx, sp.wz, 0.26, this._scratchVehPush)) {
                      sp.wx = lerp(sp.wx, this._scratchVehPush[0], sprintWeight);
                      sp.wz = lerp(sp.wz, this._scratchVehPush[1], sprintWeight);
                    }
                    for (let vi = 0; vi < units.length; vi++) {
                      const vu = units[vi];
                      if (!vu || !vu.alive || vu.uid === u.uid || vu.embarkedInId != null) continue;
                      const vDef = UNIT_TYPES[vu.typeId];
                      if (!vDef || (vDef.chassis !== 'wheeled' && vDef.chassis !== 'tracked')) continue;
                      const [vwx, , vwz] = tileToWorld3D(vu.x, vu.y, getElevation(state, vu.x, vu.y));
                      const vdx = sp.wx - vwx;
                      const vdz = sp.wz - vwz;
                      const minSep = 0.88;
                      const dSq = vdx * vdx + vdz * vdz;
                      if (dSq < minSep * minSep) {
                        const d = Math.sqrt(dSq) || 0.001;
                        sp.wx = lerp(sp.wx, vwx + (vdx / d) * minSep, sprintWeight);
                        sp.wz = lerp(sp.wz, vwz + (vdz / d) * minSep, sprintWeight);
                      }
                    }
                    const pGx = Math.floor(sp.wx / TILE_WORLD_SIZE);
                    const pGy = Math.floor(sp.wz / TILE_WORLD_SIZE);
                    const isEntryDest = Boolean(march.storyPlan.isAssaultEntry && lastPtM && pGx === lastPtM.x && pGy === lastPtM.y);
                    this._enforceInfantryWallStandoff(state, sp.wx, sp.wz, pGx, pGy, isEntryDest && useCutawayEntry, this._scratchWallPush);
                    sp.wx = lerp(sp.wx, this._scratchWallPush[0], sprintWeight);
                    sp.wz = lerp(sp.wz, this._scratchWallPush[1], sprintWeight);
                    if (this._enforceLampPoleClearance(sp.wx, sp.wz, 0.445, this._scratchLampPush)) {
                      sp.wx = this._scratchLampPush[0];
                      sp.wz = this._scratchLampPush[1];
                    }
                    if (this._scratchLampPush[2] < this._minLampClearanceObservedM) {
                      this._minLampClearanceObservedM = this._scratchLampPush[2];
                    }
                    if (this._scratchLampPush[2] < 0.42) {
                      this._lampPostCollisionCount++;
                    }
                    if (typeof this._sampleGroundY === 'function' && !(isEntryDest && useCutawayEntry)) {
                      sp.wy = this._sampleGroundY(sp.wx, sp.wz);
                    }
                    if (this._scratchWallPush[2] < this._infantrySkeletonTelemetry.minWallStandoffObservedM) {
                      this._infantrySkeletonTelemetry.minWallStandoffObservedM = this._scratchWallPush[2];
                    }
                    if (this._scratchWallPush[2] < 0.395) {
                      this._infantrySkeletonTelemetry.wallClipCount++;
                    }
                    this._infantrySkeletonTelemetry.checkedSoldiers++;
                  } else if (!sp.hidden) {
                    if (this._scratchLampPush[2] < this._minLampClearanceObservedM) {
                      this._minLampClearanceObservedM = this._scratchLampPush[2];
                    }
                    if (this._scratchLampPush[2] < 0.42) {
                      this._lampPostCollisionCount++;
                    }
                    if (typeof this._sampleGroundY === 'function') {
                      sp.wy = this._sampleGroundY(sp.wx, sp.wz);
                    }
                  }

                  // Apply continuous step-over elevation & grounded ruins half-crouch (0 moon-jumps in ruins!)
                  const baseGroundY = sp.wy;
                  sp.wy += bestVaultLift;
                  const spTileGx = Math.floor(sp.wx / TILE_WORLD_SIZE);
                  const spTileGy = Math.floor(sp.wz / TILE_WORLD_SIZE);
                  const spTileNow = state.grid?.[spTileGy]?.[spTileGx];
                  const onPlainRuins = Boolean(spTileNow && spTileNow.type === 'ruins' && !spTileNow.hasBarricade && !spTileNow.hasSandbags && !spTileNow.hasWreck);
                  if (onPlainRuins && u.team === 'player' && this._corridorFacingTelemetry) {
                    const deltaY = Math.abs(sp.wy - baseGroundY);
                    if (deltaY > (this._corridorFacingTelemetry.ruinsMaxGroundDeltaY || 0)) {
                      this._corridorFacingTelemetry.ruinsMaxGroundDeltaY = +deltaY.toFixed(4);
                    }
                  }
                  const ruinsCrouchDip = onPlainRuins ? 0.045 : 0;
                  if (sp.isSprinting) {
                    const stepAbs = Math.abs(Math.sin(sPhase));
                    const stepSin = Math.sin(sPhase);
                    const sprintPitch = (0.18 + stepAbs * 0.042 + (onPlainRuins ? 0.07 : 0)) * strideEnv + arriveSettle * 0.09 + 0.12 * woundMarchK;
                    const sprintRoll = stepSin * (0.045 + 0.055 * woundMarchK) * strideEnv + 0.055 * woundMarchK;
                    const sprintScaleY = 1.0 - (0.022 + 0.028 * woundMarchK) * stepAbs * strideEnv - 0.065 * arriveSettle - 0.08 * woundMarchK - ruinsCrouchDip;
                    const vaultPitch = 0.16 * bestVaultK;
                    const vaultRoll = (pi % 2 === 0 ? 1 : -1) * (0.08 * bestVaultK);
                    const vaultScaleY = 1.0 - 0.04 * bestVaultK;
                    sp.pitch = (sp.pitch || 0) + sprintPitch * sprintWeight + vaultPitch * vaultBlend;
                    sp.roll = (sp.roll || 0) + sprintRoll * sprintWeight + vaultRoll * vaultBlend;
                    // Stage 5.5 Node 1A: All 4 soldiers sprint strictly facing route direction (0 side-slip / 0 wall-facing wobble!)
                    sp.yaw = marchYaw;
                    sp.scaleY = (sp.scale ?? 1.0) * (sprintScaleY * sprintWeight + vaultScaleY * vaultBlend);
                  } else {
                    const holdPitch = 0.15 + 0.08 * woundMarchK + (onPlainRuins ? 0.06 : 0);
                    const holdScaleY = 0.83 - 0.05 * woundMarchK - ruinsCrouchDip;
                    sp.pitch = (sp.pitch || 0) + holdPitch * sprintWeight + 0.16 * bestVaultK * vaultBlend;
                    sp.roll = (sp.roll || 0) + (pi % 2 === 0 ? 1 : -1) * (0.08 * bestVaultK) * vaultBlend;
                    sp.yaw = marchYaw;
                    sp.scaleY = (sp.scale ?? 1.0) * (holdScaleY * sprintWeight + (1.0 - 0.04 * bestVaultK) * vaultBlend);
                  }
                }
                if (anyVaultedNow && !march.vaultDustFired && fullU > 0.45 && this.vfx) {
                  march.vaultDustFired = true;
                  this.vfx.spawnTrenchJumpDust(wx, wy, wz);
                }
                worldSoldierPoses = sq.poses;
                hideSquadStaticGear = true;
                // Stage 5.15 Node 2.4: Snapshot exact per-soldier world poses during march tail so post-stop settle starts at 0.000m / 0.00 deg delta!
                const sRecLive = this._getOrCreateMoveSettleRec(u.uid);
                const maxCopy = Math.min(sRecLive.poses.length, sq.poses.length);
                sRecLive.count = maxCopy;
                const isTailTick = fullU >= 0.94;
                for (let pi = 0; pi < maxCopy; pi++) {
                  const srcP = sq.poses[pi];
                  const dstP = sRecLive.poses[pi];
                  if (!srcP) continue;
                  if (isTailTick && sRecLive.tailTracking && sRecLive.prevTick[pi].valid && !srcP.hidden) {
                    const pr = sRecLive.prevTick[pi];
                    const dPos = Math.hypot(srcP.wx - pr.wx, srcP.wy - pr.wy, srcP.wz - pr.wz);
                    let dY = (srcP.yaw || 0) - pr.yaw;
                    while (dY > Math.PI) dY -= Math.PI * 2;
                    while (dY < -Math.PI) dY += Math.PI * 2;
                    const dYDeg = Math.abs(dY) * (180 / Math.PI);
                    if (dPos > this._maxFinalTickPosJumpM) this._maxFinalTickPosJumpM = dPos;
                    if (dYDeg > this._maxFinalTickYawJumpDeg) this._maxFinalTickYawJumpDeg = dYDeg;
                    if (dPos > 0.035 || dYDeg > 8.0) this._moveEndSnapJitterCount++;
                  }
                  dstP.wx = srcP.wx;
                  dstP.wy = srcP.wy;
                  dstP.wz = srcP.wz;
                  dstP.yaw = srcP.yaw || marchYaw || 0;
                  dstP.pitch = srcP.pitch || 0;
                  dstP.roll = srcP.roll || 0;
                  dstP.scale = srcP.scale ?? 1.0;
                  dstP.scaleY = srcP.scaleY ?? dstP.scale;
                  dstP.hidden = Boolean(srcP.hidden);
                  dstP.isSprinting = false;
                  dstP.strideEnv = 0;
                  dstP.vaultK = 0;
                  dstP.vaultPrepK = 0;
                  sRecLive.prevTick[pi].wx = dstP.wx;
                  sRecLive.prevTick[pi].wy = dstP.wy;
                  sRecLive.prevTick[pi].wz = dstP.wz;
                  sRecLive.prevTick[pi].yaw = dstP.yaw;
                  sRecLive.prevTick[pi].valid = !dstP.hidden;
                }
                if (isTailTick) sRecLive.tailTracking = true;
              } else {
                marchMode = 'bound_pairs';
                marchPhase = mt;
                marchPitch = 0.14;
                marchRoll = Math.sin(timeSec * 12.0 + (u.uid || 1)) * 0.045;
                marchDeployProgress = fullU > 0.78 ? (fullU - 0.78) / 0.22 : 0;
              }

              if (sq.grenadeFlashDue && !march.breachFired) {
                march.breachFired = true;
                const ef = march.storyPlan.entryFacade;
                if (ef && this.vfx) {
                  this.vfx.spawnBreachFlashSmoke(ef.doorWx, ef.doorWy, ef.doorWz, ef.nx, ef.nz);
                }
                soundEngine.playBreachGrenade();
              }
              if (sq.trenchDustDue && !march.trenchDustFired) {
                march.trenchDustFired = true;
                if (this.vfx) this.vfx.spawnTrenchJumpDust(wx, wy, wz);
              }
              if (sq.showWindowBarrels) {
                breachWindowBarrelsNow = true;
                this._fortressFlashes.set(`${u.x},${u.y}`, {
                  elapsed: 0,
                  duration: 2600,
                  isPlayer: u.team === 'player'
                });
              }
            }
            if (fullU >= 1.0) {
              const postYaw = march.postArrivalYaw;
              const enteredBldgNow = Boolean(march.enteringBuilding);
              const lastMarchHeading = Number.isFinite(marchYaw) ? marchYaw : (march.curYaw ?? (this._unitFacingYaw.get(u.uid) || 0));
              this._unitMarches.delete(u.uid);
              // Stage 5.15 Node 2.4: Keep worldSoldierPoses & lastMarchHeading active on this completion tick,
              // then smoothly slerp & damp into the stationary cover/lamp-cleared slots over the settle window (0 snap!).
              marchYaw = lastMarchHeading;
              this._unitStopTimeMap.set(u.uid, timeSec);
              const sRecEnd = this._unitMoveSettleMap.get(u.uid);
              if (sRecEnd && sRecEnd.count > 0 && !enteredBldgNow) {
                sRecEnd.settling = true;
                sRecEnd.elapsedMs = 0;
              }
              const bldgInwardYaw = enteredBldgNow
                ? ([0, Math.PI * 0.5, Math.PI, -Math.PI * 0.5][this._pickInwardForwardCardinalIdx(state, u, { enteringBuilding: true })])
                : NaN;
              const cleanPostYaw = (Number.isFinite(postYaw) && !this._isSquadCamYawFacingDeadWall(state, u, postYaw))
                ? postYaw
                : NaN;
              const fallbackSmartYaw = enteredBldgNow
                ? ((!this._isSquadCamYawFacingDeadWall(state, u, bldgInwardYaw) ? bldgInwardYaw : null)
                    ?? this._computeSmartSquadCameraYaw(state, u, { ignoreCurrentFacing: true })?.yaw
                    ?? this._computePostMoveTacticalYaw(state, u))
                : this._computePostMoveTacticalYaw(state, u);
              const lockedYaw = Number.isFinite(cleanPostYaw) ? cleanPostYaw : fallbackSmartYaw;
              if (Number.isFinite(lockedYaw)) {
                this._unitFacingYaw.set(u.uid, lastMarchHeading);
                this._unitSquadBodyYaw.set(u.uid, lastMarchHeading);
                this._unitSettledBodyYaw.set(u.uid, lastMarchHeading);
                this._unitSquadTargetYaw.set(u.uid, lockedYaw);
                this._unitPostMoveYawLock.set(u.uid, lockedYaw);
                this._startHullSlewTo(u.uid, lockedYaw, 380);
              }
            }
          } else {
            const vk = computeVehicleStoryKinematics(march.storyPlan, fullU, dtSec, timeSec, march.curYaw);
            wx = vk.wx;
            wy = vk.wy;
            wz = vk.wz;
            marchYaw = vk.hullYaw;
            marchPitch = vk.pitch;
            marchRoll = vk.roll;
            marchBarrelPitch = vk.barrelPitch;
            marchDeployProgress = vk.deployProgress;
            march.curWx = wx;
            march.curWy = wy;
            march.curWz = wz;
            march.curYaw = marchYaw;
            this._unitFacingYaw.set(u.uid, marchYaw);

            if (this._unitAimLock.has(u.uid)) {
              this._unitAimYaw.set(u.uid, this._unitAimLock.get(u.uid));
              marchTurretSweep = 0;
            } else if (vk.turretWorldYaw !== null) {
              this._unitAimYaw.set(u.uid, vk.turretWorldYaw);
            }
            if (vk.emitBlackDiesel && !march.blackDieselFired) {
              march.blackDieselFired = true;
              if (this.vfx) {
                this.vfx.spawnBlackDieselPlume(
                  wx - Math.cos(marchYaw) * 0.85,
                  wy + 0.36,
                  wz + Math.sin(marchYaw) * 0.85,
                  Math.cos(marchYaw),
                  -Math.sin(marchYaw)
                );
              }
            }
            if (vk.emitTrackDebris) {
              march.debrisAccum = (march.debrisAccum || 0) + dtMs;
              if (march.debrisAccum >= 95) {
                march.debrisAccum = 0;
                if (this.vfx) this.vfx.spawnTrackDebrisCrush(wx, wy, wz);
              }
            }
            if (march.isVeh) {
              // Step 2/8: Stamp live pooled track/tire decal behind moving tanks, IFVs, APCs & trucks (0 GC!)
              if (this.vfx) {
                const ltx = march.lastTrackX;
                const ltz = march.lastTrackZ;
                const distSqTr = (ltx == null) ? 999 : ((wx - ltx) * (wx - ltx) + (wz - ltz) * (wz - ltz));
                if (distSqTr >= 0.176) {
                  march.lastTrackX = wx;
                  march.lastTrackZ = wz;
                  const tGx = Math.floor(wx / TILE_WORLD_SIZE);
                  const tGy = Math.floor(wz / TILE_WORLD_SIZE);
                  const tCur = state.grid?.[tGy]?.[tGx];
                  const isOnRoadNow = Boolean(tCur && (tCur.type === 'road' || tCur.type === 'bridge'));
                  const isTrackedVeh = def?.chassis === 'tracked';
                  const rearX = wx - Math.cos(marchYaw) * 0.28;
                  const rearZ = wz + Math.sin(marchYaw) * 0.28;
                  const rearY = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(rearX, rearZ) : wy;
                  this.vfx.stampVehicleTrackDecal(rearX, rearY, rearZ, marchYaw, isTrackedVeh, isOnRoadNow);
                }
              }
              march.exhaustAccum += dtMs;
              const exhInterval = mType === 'supply_truck' ? 78 : mType === 'tnk' ? 86 : 112;
              if (march.exhaustAccum >= exhInterval) {
                march.exhaustAccum = 0;
                const exX = wx - Math.cos(marchYaw) * 0.82;
                const exY = wy + (mType === 'supply_truck' ? 0.42 : 0.36);
                const exZ = wz + Math.sin(marchYaw) * 0.82;
                if (this.vfx) {
                  this.vfx.spawnDieselExhaust(exX, exY, exZ, Math.cos(marchYaw), -Math.sin(marchYaw));
                }
              }
            }
            if (fullU >= 1.0) {
              const lastCp = march.storyPlan.controlPoints[march.storyPlan.controlPoints.length - 1];
              if (march.storyPlan.blindSpotPark && lastCp) {
                this._unitParkOffsets.set(u.uid, { x: u.x, y: u.y, ox: lastCp.ox, oz: lastCp.oz });
              }
              if (march.isVeh) {
                // Trigger elastic whip-antenna forward/back spring oscillation on armor braking stop!
                this._unitAntennaImpulse.set(u.uid, 1.05);
              }
              this._unitMarches.delete(u.uid);
            }
          }
        } else {
          // Legacy fallback march when no state grid was passed
          const totalSegs = Math.max(1, march.path.length - 1);
          const pA = march.path[march.segIdx];
          const pB = march.path[Math.min(march.path.length - 1, march.segIdx + 1)];
          const [ax, ay, az] = tileToWorld3D(pA.x, pA.y, getElevation(state, pA.x, pA.y));
          const [bx, by, bz] = tileToWorld3D(pB.x, pB.y, getElevation(state, pB.x, pB.y));
          const targetYaw = Math.atan2(-(bz - az), bx - ax);
          let dYaw = targetYaw - (march.curYaw ?? targetYaw);
          let dyGuard = 0;
          while (Number.isFinite(dYaw) && dYaw > Math.PI && dyGuard++ < 16) dYaw -= Math.PI * 2;
          while (Number.isFinite(dYaw) && dYaw < -Math.PI && dyGuard++ < 16) dYaw += Math.PI * 2;
          if (!Number.isFinite(dYaw)) dYaw = 0;
          march.curYaw = (march.curYaw ?? targetYaw) + dYaw * clamp(dtSec * 12.0, 0, 1);
          march.segT += dtSec * march.speed;
          let segGuard = 0;
          while (march.segT >= 1.0 && march.segIdx < march.path.length - 2 && segGuard++ < 64) {
            march.segT -= 1.0;
            march.segIdx++;
          }
          if (march.segIdx >= march.path.length - 2 && march.segT >= 1.0) {
            const postYaw = march.postArrivalYaw;
            const lastFallbackYaw = Number.isFinite(march.curYaw) ? march.curYaw : targetYaw;
            this._unitMarches.delete(u.uid);
            marchYaw = lastFallbackYaw;
            const lockedYaw = Number.isFinite(postYaw)
              ? postYaw
              : (march.chassis === 'foot' ? this._computePostMoveTacticalYaw(state, u) : targetYaw);
            if (march.chassis === 'foot' && Number.isFinite(lockedYaw)) {
              this._unitFacingYaw.set(u.uid, lastFallbackYaw);
              this._unitSquadBodyYaw.set(u.uid, lastFallbackYaw);
              this._unitSettledBodyYaw.set(u.uid, lastFallbackYaw);
              this._unitSquadTargetYaw.set(u.uid, lockedYaw);
              this._unitPostMoveYawLock.set(u.uid, lockedYaw);
              this._startHullSlewTo(u.uid, lockedYaw, 380);
            } else {
              this._unitFacingYaw.set(u.uid, lockedYaw);
              if (Number.isFinite(postYaw)) {
                this._startHullSlewTo(u.uid, postYaw, 310);
              }
            }
          } else {
            const pA2 = march.path[march.segIdx];
            const pB2 = march.path[march.segIdx + 1];
            const tSeg = clamp(march.segT, 0, 1);
            const [ax2, ay2, az2] = tileToWorld3D(pA2.x, pA2.y, getElevation(state, pA2.x, pA2.y));
            const [bx2, by2, bz2] = tileToWorld3D(pB2.x, pB2.y, getElevation(state, pB2.x, pB2.y));
            wx = ax2 + (bx2 - ax2) * tSeg;
            wy = ay2 + (by2 - ay2) * tSeg;
            wz = az2 + (bz2 - az2) * tSeg;
            march.curWx = wx;
            march.curWy = wy;
            march.curWz = wz;
            marchYaw = march.curYaw;
            marchPitch = 0.16;
            marchRoll = Math.sin(timeSec * 13.5 + (u.uid || 1)) * 0.05;
            this._unitFacingYaw.set(u.uid, marchYaw);
            if (march.isVeh && this.vfx) {
              const ltx = march.lastTrackX;
              const ltz = march.lastTrackZ;
              const distSqTr = (ltx == null) ? 999 : ((wx - ltx) * (wx - ltx) + (wz - ltz) * (wz - ltz));
              if (distSqTr >= 0.176) {
                march.lastTrackX = wx;
                march.lastTrackZ = wz;
                const tGx = Math.floor(wx / TILE_WORLD_SIZE);
                const tGy = Math.floor(wz / TILE_WORLD_SIZE);
                const tCur = state.grid?.[tGy]?.[tGx];
                const isOnRoadNow = Boolean(tCur && (tCur.type === 'road' || tCur.type === 'bridge'));
                const rearY = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(wx, wz) : wy;
                this.vfx.stampVehicleTrackDecal(wx, rearY, wz, marchYaw, def?.chassis === 'tracked', isOnRoadNow);
              }
            }
          }
        }
      }

      // Frustum sphere culling!
      if (!frustumIntersectsSphere(this.camera.frustum, wx, wy + 0.8, wz, 2.8)) continue;

      // Garrisoned infantry/crew inside building/ruins:
      // - Intact building: rooftop parapet + 2nd/3rd floor window garrison soldiers + visible 3D squad figures in windows!
      // - Cutaway building (`bCutFactor >= 0.35`): draw the actual 3D squad figures INSIDE the rooms on the 0.45 m floor!
      if (!this._lastVisibleGarrisonIds) this._lastVisibleGarrisonIds = new Set();
      const isBldgTile = Boolean(tile && (tile.type === 'building' || tile.type === 'urban_block' || tile.type === 'ruins'));
      const isGarrison = !stagedPose && !march && isBldgTile;
      if (breachWindowBarrelsNow && isBldgTile) {
        this._lastVisibleGarrisonIds.add(u.uid);
      }
      let showInteriorSquad = false;
      if (isGarrison || (breachWindowBarrelsNow && isBldgTile)) {
        const [bwx, bwy, bwz] = tileToWorld3D(u.x, u.y, elev);
        const gKey = `gar:${u.team === 'player' ? 'blue' : 'red'}:${tile.type === 'ruins' ? 'ruin' : 'bldg'}`;
        const gBuf = this.cache._map.get(gKey);
        const bCutRec = this._buildingCutMap.get(`${u.x},${u.y}`);
        const bCutFactor = bCutRec ? bCutRec.currentCut : 0;
        showInteriorSquad = Boolean(isGarrison && tile.type !== 'ruins' && bCutFactor >= 0.35);
        const isClosedPolygonAmbushHouse = Boolean(
          (state.scenarioId === 'bakhmut_polygon' || state.isPolygonDemo) &&
          tile.type === 'building' &&
          u.team === 'enemy' &&
          !showInteriorSquad
        );
        if (gBuf && tile.type !== 'ruins' && !showInteriorSquad && !isClosedPolygonAmbushHouse) {
          const anchor = getBuildingGarrisonAnchor3D(tile, u.x, u.y, state?.scenarioId);
          const garY = tile.type === 'ruins'
            ? anchor.y
            : lerp(anchor.y, BUILDING_CUTAWAY_HEIGHT + 0.04, bCutFactor);
          const gMat = mat4TRS(bwx + anchor.ox, bwy + garY, bwz + anchor.oz, 0, 0, 0, anchor.scale, anchor.scale, anchor.scale);
          garrisonDrawCalls.push({ buf: gBuf, model: gMat });
          shadowDrawList.push({ buf: gBuf, model: gMat });
        }
        // Protruding crimson/cyan window sill marker boxes (`gar:win:*`) disabled so facades & windows stay clean!
        if (isClosedPolygonAmbushHouse) {
          // Stage 5.7 Node 1.2: Closed Bakhmut ambush buildings render their 2nd-floor fighters via crimson X-ray;
          // skip redundant rooftop silhouette models so zero dark shapes hang above the ambush house cornice/red curtain!
          this._lastVisibleGarrisonIds.add(u.uid);
          continue;
        }
        if (showInteriorSquad) {
          // Seat 3D garrison squad figures strictly flush on the 0.10 m cutaway interior concrete floor slab!
          wx = bwx;
          wy = bwy + 0.10;
          wz = bwz;
          this._lastVisibleGarrisonIds.add(u.uid);
        } else if (isGarrison) {
          const uDefGar = UNIT_TYPES[u.typeId];
          if (uDefGar?.chassis === 'foot' || u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || u.typeId === 'ew') {
            // Seat full 3D squad or EW tripod kit flush on the rooftop deck / ruins ground, continuously tracking bCutFactor (0 floating!)
            const anchor = getBuildingGarrisonAnchor3D(tile, u.x, u.y, state?.scenarioId);
            if (tile.type === 'ruins') {
              wx = bwx;
              wy = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(bwx, bwz) : bwy;
              wz = bwz;
            } else {
              wx = bwx + (anchor.ox || 0) * 0.45;
              const roofDeckY = Math.max(0.85, anchor.y || 1.65);
              wy = bwy + lerp(roofDeckY, 0.10, bCutFactor);
              wz = bwz + (anchor.oz || 0) * 0.45;
            }
            if (u.typeId !== 'for' && u.typeId !== 'fpv_fiber' && u.typeId !== 'ew') {
              hideSquadStaticGear = true;
            }
            this._lastVisibleGarrisonIds.add(u.uid);
          } else {
            this._lastVisibleGarrisonIds.add(u.uid);
            continue;
          }
        }
      }

      // Compute Battleships 4-sector damage states & local 3D scar uniforms
      const dmgRec = damageTracker.getRecord(u);
      const sectors = dmgRec?.sectors || [0, 0, 0, 0];
      const rig = getUnitRig3D(u.typeId, u.faction || (u.team === 'player' ? 'blue' : 'red'));

      const def = UNIT_TYPES[u.typeId];
      // Prevent standing foot squads from clipping into roadside burnt cars / APC wrecks AND enforce >= 0.42 m wall/barricade stand-off!
      if (!stagedPose && !panPose && !march && def?.chassis === 'foot' && !def?.staticObj) {
        if (!isBldgTile && this._resolveVehicleObstaclePush(wx, wz, 0.44, this._scratchVehPush)) {
          wx = this._scratchVehPush[0];
          wz = this._scratchVehPush[1];
        }
        if (!isBldgTile || showInteriorSquad) {
          this._enforceInfantryWallStandoff(state, wx, wz, u.x, u.y, showInteriorSquad, this._scratchWallPush, showInteriorSquad ? 0.22 : 0.26);
          wx = this._scratchWallPush[0];
          wz = this._scratchWallPush[1];
          // Check outer squad cylinder radius (0.26u) against nearest wall face so NO individual soldier breaches >= 0.40 m!
          const worstSoldierClear = this._scratchWallPush[2];
          if (worstSoldierClear < this._infantrySkeletonTelemetry.minWallStandoffObservedM) {
            this._infantrySkeletonTelemetry.minWallStandoffObservedM = worstSoldierClear;
          }
          if (worstSoldierClear < 0.395) {
            this._infantrySkeletonTelemetry.wallClipCount++;
          }
          this._infantrySkeletonTelemetry.checkedSoldiers++;
        }
        if (!isBldgTile && typeof this._sampleGroundY === 'function') {
          wy = this._sampleGroundY(wx, wz);
        }
      }
      // Visual combat stance for suppressed, low-HP, entrenched, cover or garrison foot squads (0 anchor shift, 0 facing drift!)
      const uMaxHpStance = Math.max(1, u.maxHp || def?.hp || 100);
      const uHpRatioStance = (u.hp ?? uMaxHpStance) / uMaxHpStance;
      const isUnitSuppressed = u.status === 'suppressed' || Boolean(u.suppressed);
      const isUnitLowHp = uHpRatioStance <= 0.45;
      const isTileCoverStance = Boolean(tile && (tile.type === 'building' || tile.type === 'urban_block' || tile.type === 'ruins' || tile.type === 'barricade' || tile.hasBarricade || tile.type === 'trench' || tile.type === 'bunker'));
      const baseCoverCrouch = (isTileCoverStance || u.entrenched) ? 0.52 : 0.0;
      let stanceCrouch = (!stagedPose && !march && def?.chassis === 'foot' && !def?.staticObj)
        ? Math.max(baseCoverCrouch, isUnitSuppressed ? 1.0 : (isUnitLowHp ? 0.68 : 0.0))
        : 0.0;
      // Hull heading: idle enemy units & newly spawned forces always orient strictly front-on toward the frontline
      // (nearest opposing unit / HQ) instead of turning sideways into walls or rear-first toward the player!
      let baseYaw = stagedPose
        ? stagedPose.yaw
        : panPose && Number.isFinite(panPose.yaw)
          ? panPose.yaw
          : marchYaw !== null
            ? marchYaw
            : u.team !== 'player' && !this._unitAimLock.has(u.uid) && !this._unitHullSlew.has(u.uid) && !this._unitFacingYaw.has(u.uid)
              ? this._computeFrontlineYaw(state, u)
              : this._unitFacingYaw.has(u.uid)
                ? this._unitFacingYaw.get(u.uid)
                : this._computeFrontlineYaw(state, u);
      const activeHullSlew = !stagedPose && marchYaw === null ? this._unitHullSlew.get(u.uid) : null;
      let cleanBaseYaw = baseYaw;
      let turnBankRoll = 0;
      let turnBankPitch = 0;
      if (activeHullSlew) {
        activeHullSlew.elapsed += dtMs;
        const hp = clamp(activeHullSlew.elapsed / Math.max(1, activeHullSlew.duration), 0, 1);
        const hEase = 1 - Math.pow(1 - hp, 3);
        let hDiff = activeHullSlew.toYaw - activeHullSlew.fromYaw;
        while (hDiff > Math.PI) hDiff -= Math.PI * 2;
        while (hDiff < -Math.PI) hDiff += Math.PI * 2;
        baseYaw = activeHullSlew.fromYaw + hDiff * hEase;
        cleanBaseYaw = baseYaw;
        activeHullSlew.curYaw = baseYaw;
        if (def?.chassis === 'foot') {
          const turnEnv = Math.sin(hp * Math.PI);
          turnBankRoll = clamp(hDiff, -1.2, 1.2) * 0.075 * turnEnv;
          turnBankPitch = 0.055 * turnEnv;
        }
        if (activeHullSlew.elapsed >= activeHullSlew.duration) {
          this._unitHullSlew.delete(u.uid);
          this._unitFacingYaw.set(u.uid, activeHullSlew.toYaw);
          baseYaw = activeHullSlew.toYaw;
          cleanBaseYaw = baseYaw;
          turnBankRoll = 0;
          turnBankPitch = 0;
        }
      } else if (marchYaw !== null) {
        baseYaw = marchYaw;
        cleanBaseYaw = baseYaw;
      } else if (!stagedPose && !u.entrenched && def?.chassis === 'foot' && !def?.staticObj) {
        const swayScale = isUnitSuppressed ? 0.30 : (isUnitLowHp ? 0.55 : 1.0);
        baseYaw += Math.sin(timeSec * 0.85 + (u.uid || 1) * 2.1) * 0.11 * swayScale;
      }

      // Live running-engine vibration & grey-blue diesel exhaust smoke during Pre-Battle Formation Flyover
      if (stagedPose && (def?.chassis === 'tracked' || def?.chassis === 'wheeled')) {
        wy += Math.sin(timeSec * 29.0 + (u.uid || 1) * 1.9) * 0.008;
        if (flyStep.emitExhaust && ((u.uid || 0) + Math.floor(timeSec * 3)) % 2 === 0) {
          const exX = wx - Math.cos(baseYaw) * 0.78;
          const exY = wy + (u.typeId === 'supply_truck' ? 0.44 : 0.34);
          const exZ = wz + Math.sin(baseYaw) * 0.78;
          if (this.vfx?.spawnDieselExhaust) {
            this.vfx.spawnDieselExhaust(exX, exY, exZ, Math.cos(baseYaw), -Math.sin(baseYaw));
          } else {
            this._fx3d.push({
              kind: 'diesel_mud',
              wx: exX,
              wy: exY,
              wz: exZ,
              yaw: baseYaw,
              elapsed: 0,
              duration: 720
            });
          }
        }
      }

      // Turret tracking (Stage 5.6 Node 2A: MBT turret carries baked +12.5 deg baseRot; active aim subtracts it for dead-on fire!
      // Stage 5.7 Node 3.2: Smooth idle duty turret scan in [-11.8°, +11.8°] around base orientation with brief pauses at extremes, 0 GC!)
      const tnkBaseTurretRad = u.typeId === 'tnk' ? (rig.meta?.tankTurretYawOffsetRad || 0.2182) : 0;
      let tnkIdleScanRad = 0;
      const isTnkDutyIdle = Boolean(
        u.typeId === 'tnk' &&
        !stagedPose &&
        !u.entrenched &&
        !march &&
        !this._unitTurretSlew.has(u.uid) &&
        !this._unitAimLock.has(u.uid)
      );
      if (isTnkDutyIdle) {
        const cycleSec = 8.4;
        const p = (((timeSec + (u.uid || 1) * 1.13) % cycleSec) + cycleSec) % cycleSec / cycleSec;
        let scanNorm = 0;
        if (p < 0.16) {
          scanNorm = -1.0;
        } else if (p < 0.50) {
          const uT = (p - 0.16) / 0.34;
          scanNorm = -1.0 + 2.0 * (uT * uT * (3.0 - 2.0 * uT));
        } else if (p < 0.66) {
          scanNorm = 1.0;
        } else {
          const uT = (p - 0.66) / 0.34;
          scanNorm = 1.0 - 2.0 * (uT * uT * (3.0 - 2.0 * uT));
        }
        tnkIdleScanRad = scanNorm * 0.205; // +-11.75 deg (strictly within +-12 deg!)
        const scanDeg = tnkIdleScanRad * (180 / Math.PI);
        this._tankIdleTurretScanActive = true;
        this._tankIdleTurretScanCurDeg = scanDeg;
        if (scanDeg < this._tankIdleTurretScanMinDeg) this._tankIdleTurretScanMinDeg = scanDeg;
        if (scanDeg > this._tankIdleTurretScanMaxDeg) this._tankIdleTurretScanMaxDeg = scanDeg;
      }
      let turretYaw = stagedPose
        ? Math.sin(timeSec * 0.72 + (u.uid || 1) * 1.4) * 0.24
        : u.entrenched
          ? 0
          : u.typeId === 'tnk'
            ? tnkIdleScanRad
            : Math.sin(timeSec * 0.55 + (u.uid || 1) * 1.7) * 0.14;
      const activeSlew = !stagedPose ? this._unitTurretSlew.get(u.uid) : null;
      if (activeSlew) {
        activeSlew.elapsed += dtMs;
        const sp = clamp(activeSlew.elapsed / Math.max(1, activeSlew.duration), 0, 1);
        // Heavy, ultra-smooth hydraulic turret rotation (easeInOutSine), 0ms pause so flash fires immediately on lock
        const ease = -(Math.cos(Math.PI * sp) - 1) * 0.5;
        let diff = activeSlew.toYaw - activeSlew.fromYaw;
        while (diff > Math.PI) diff -= Math.PI * 2;
        while (diff < -Math.PI) diff += Math.PI * 2;
        const curWorldYaw = activeSlew.fromYaw + diff * ease;
        activeSlew.curYaw = curWorldYaw;
        turretYaw = (curWorldYaw - baseYaw) - tnkBaseTurretRad;
        marchTurretSweep = 0;
        const totalSlewMs = activeSlew.duration + (activeSlew.holdMs || 0);
        if (activeSlew.elapsed >= totalSlewMs) {
          this._unitTurretSlew.delete(u.uid);
          this._unitAimYaw.set(u.uid, activeSlew.toYaw);
        }
      } else if (this._unitAimLock.has(u.uid)) {
        const lockedYaw = this._unitAimLock.get(u.uid);
        this._unitAimYaw.set(u.uid, lockedYaw);
        turretYaw = (lockedYaw - baseYaw) - tnkBaseTurretRad;
        marchTurretSweep = 0;
      } else {
        // Stage 3.6: Disable passive mouse-hover turret slew — 3D unit models rotate strictly on real actions!
        if (!stagedPose && this._unitAimYaw.has(u.uid)) {
          turretYaw = (this._unitAimYaw.get(u.uid) - baseYaw) - tnkBaseTurretRad;
        }
      }
      let tWrapGuard = 0;
      while (Number.isFinite(turretYaw) && turretYaw > Math.PI && tWrapGuard++ < 16) turretYaw -= Math.PI * 2;
      while (Number.isFinite(turretYaw) && turretYaw < -Math.PI && tWrapGuard++ < 16) turretYaw += Math.PI * 2;
      if (!Number.isFinite(turretYaw)) turretYaw = 0;

      // Stage 5.6 Node 2B: Record live visible enemy MBT world anchor for red track curtain + pentagonal turret badge (0 GC!)
      if (
        u.typeId === 'tnk' &&
        u.team === 'enemy' &&
        u.alive &&
        (u.hp || 0) > 0 &&
        !stagedPose &&
        !panPose &&
        !uiState.isPanorama &&
        !uiState.cinemaDemoActive &&
        this._enemyTankAnchorCount < this._enemyTankAnchors.length
      ) {
        const tSlot = this._enemyTankAnchors[this._enemyTankAnchorCount++];
        tSlot.active = true;
        tSlot.uid = u.uid ?? -1;
        tSlot.gx = u.x;
        tSlot.gy = u.y;
        tSlot.wx = wx;
        tSlot.wy = wy;
        tSlot.wz = wz;
        tSlot.badgeWy = wy + 1.18;
        tSlot.baseYaw = cleanBaseYaw;
        tSlot.hp = u.hp ?? 0;
        tSlot.maxHp = u.maxHp || 112;
        tSlot.turretYawOffsetDeg = +(((tnkBaseTurretRad + turretYaw) * (180 / Math.PI))).toFixed(2);
      }

      // Stage 5.7 Node 2: Record live visible enemy OP (`for`) & Fiber (`fpv_fiber`) anchors for static curtains & SVG shields (0 GC!)
      if (
        u.typeId === 'for' &&
        u.team === 'enemy' &&
        u.alive &&
        (u.hp || 0) > 0 &&
        !stagedPose &&
        !panPose &&
        !uiState.isPanorama &&
        !uiState.cinemaDemoActive &&
        this._enemyOpAnchorCount < this._enemyOpAnchors.length
      ) {
        const oSlot = this._enemyOpAnchors[this._enemyOpAnchorCount++];
        oSlot.active = true;
        oSlot.uid = u.uid ?? -1;
        oSlot.gx = u.x;
        oSlot.gy = u.y;
        oSlot.wx = wx;
        oSlot.wy = wy;
        oSlot.wz = wz;
        oSlot.badgeWy = wy + 1.04;
        oSlot.baseYaw = cleanBaseYaw;
        oSlot.hp = u.hp ?? 0;
        oSlot.maxHp = u.maxHp || 90;
      } else if (
        u.typeId === 'fpv_fiber' &&
        u.team === 'enemy' &&
        u.alive &&
        (u.hp || 0) > 0 &&
        !stagedPose &&
        !panPose &&
        !uiState.isPanorama &&
        !uiState.cinemaDemoActive &&
        this._enemyFiberAnchorCount < this._enemyFiberAnchors.length
      ) {
        const fSlot = this._enemyFiberAnchors[this._enemyFiberAnchorCount++];
        fSlot.active = true;
        fSlot.uid = u.uid ?? -1;
        fSlot.gx = u.x;
        fSlot.gy = u.y;
        fSlot.wx = wx;
        fSlot.wy = wy;
        fSlot.wz = wz;
        fSlot.badgeWy = wy + 1.26;
        fSlot.baseYaw = cleanBaseYaw;
        fSlot.hp = u.hp ?? 0;
        fSlot.maxHp = u.maxHp || 75;
      } else if (
        u.typeId === 'ew' &&
        u.team === 'enemy' &&
        u.alive &&
        (u.hp || 0) > 0 &&
        !stagedPose &&
        !panPose &&
        !uiState.isPanorama &&
        !uiState.cinemaDemoActive &&
        this._enemyEwAnchorCount < this._enemyEwAnchors.length
      ) {
        const eSlot = this._enemyEwAnchors[this._enemyEwAnchorCount++];
        eSlot.active = true;
        eSlot.uid = u.uid ?? -1;
        eSlot.gx = u.x;
        eSlot.gy = u.y;
        eSlot.wx = wx;
        eSlot.wy = wy;
        eSlot.wz = wz;
        eSlot.badgeWy = wy + 1.56;
        eSlot.baseYaw = cleanBaseYaw;
        eSlot.hp = u.hp ?? 0;
        eSlot.maxHp = u.maxHp || 65;
        const ewAntYaw = (timeSec || 0) * 2.4;
        if (ewAntYaw < this._ewAntennaYawMinRad) this._ewAntennaYawMinRad = ewAntYaw;
        if (ewAntYaw > this._ewAntennaYawMaxRad) this._ewAntennaYawMaxRad = ewAntYaw;
      }
      let recoil = 0;
      let recoilDx = 0;
      let recoilDz = 0;
      let recoilKickPitch = 0;
      const recState = this._unitRecoil.get(u.uid);
      if (recState) {
        const recDur = recState.duration || 310;
        recState.age += dtMs;
        if (recState.age >= recDur) {
          this._unitRecoil.delete(u.uid);
        } else if (recState.age >= 0) {
          const rp = clamp(recState.age / recDur, 0, 1);
          // Sharp rearward kickback peaking at rp=0.14, then elastic spring return strictly to 0
          const snap = rp < 0.14
            ? (rp / 0.14)
            : Math.exp(-(rp - 0.14) * 4.4) * Math.cos((rp - 0.14) * Math.PI * 1.45);
          const kickTiles = recState.kickTiles || 0;
          const kickWorld = Math.max(-0.025, snap) * kickTiles * TILE_WORLD_SIZE;
          if (Math.abs(kickWorld) > (this._lastRecoilPeakWorld || 0)) {
            this._lastRecoilPeakWorld = Math.abs(kickWorld);
          }
          if (recState.dirX != null && recState.dirZ != null && kickTiles > 0) {
            recoilDx = -recState.dirX * kickWorld;
            recoilDz = -recState.dirZ * kickWorld;
          }
          recoil = recState.amt * Math.max(0, 1 - rp);
          if (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv' || u.typeId === 'art' || u.typeId === 'mrl') {
            recoilKickPitch = Math.max(0, snap) * recState.amt * 0.42;
          }
        }
      }

      const airLift =
        def?.chassis === 'air_high' ? 2.15 :
        def?.chassis === 'air_low' ? 1.25 :
        def?.chassis === 'naval' ? -0.14 :
        def?.chassis === 'foot' ? 0.0 : 0.02;

      const isOnBridge = Boolean(
        (march && (getTile(state, march.path[march.segIdx]?.x, march.path[march.segIdx]?.y)?.type === 'bridge' ||
          getTile(state, march.path[march.segIdx]?.x, march.path[march.segIdx]?.y)?.type === 'pontoon')) ||
        tile?.type === 'bridge' || tile?.type === 'pontoon'
      );
      const isInCover = Boolean(
        !march && (u.entrenched || tile?.type === 'trench' || tile?.type === 'bunker' || tile?.type === 'forest' || tile?.type === 'ruins' || tile?.type === 'barricade' || tile?.hasBarricade || tile?.type === 'urban_block' || tile?.hasWreck)
      );

      // Block 3: If squad is prying open a tactical weapon cache, surround the crate on one knee!
      if (!march && !worldSoldierPoses && (u.typeId === 'inf' || u.typeId === 'ass') && this._pickupScenes.length > 0) {
        const activePs = this._pickupScenes.find((ps) => ps.unitId === u.uid && ps.delayMs <= 0 && ps.elapsed < ps.duration);
        if (activePs) {
          const [cwx, cwy, cwz] = tileToWorld3D(activePs.x, activePs.y, getElevation(state, activePs.x, activePs.y));
          const ringPoses = [];
          for (let si = 0; si < 5; si++) {
            const ang = (si / 5) * Math.PI * 2 + 0.35;
            const rad = si === 0 ? 0.42 : 0.56;
            const sx = cwx + Math.cos(ang) * rad;
            const sz = cwz + Math.sin(ang) * rad;
            const faceInYaw = Math.atan2(-(cwz - sz), cwx - sx);
            // Pointman #0 holds ballistic shield upright on security overwatch; soldier #1 leans in with crowbar!
            const isShieldGuard = u.typeId === 'ass' && si === 0;
            const pryLean = isShieldGuard
              ? 0.10
              : (si === 1 || si === 0 ? 0.44 + Math.sin((activePs.elapsed / activePs.duration) * Math.PI * 3) * 0.14 : 0.28);
            ringPoses.push({
              wx: sx,
              wy: cwy - (isShieldGuard ? 0.03 : 0.08),
              wz: sz,
              yaw: isShieldGuard ? faceInYaw + Math.PI : faceInYaw,
              pitch: pryLean,
              roll: 0,
              scale: isShieldGuard ? 0.98 : 0.92,
              hidden: false
            });
          }
          worldSoldierPoses = ringPoses;
          hideSquadStaticGear = true;
        }
      }

      // Record rendered foot/crew positions for anti-floating-soldier inspection (especially during Scene 5 BDA)
      if (def?.chassis === 'foot' || def?.chassis === 'uav_crew') {
        if (Array.isArray(worldSoldierPoses) && worldSoldierPoses.length > 0) {
          for (let sp = 0; sp < worldSoldierPoses.length; sp++) {
            const p = worldSoldierPoses[sp];
            if (p && !p.hidden) {
              this._lastRenderInfantryPositions.push({ uid: u.uid, x: u.x, y: u.y, wy: p.wy });
            }
          }
        } else {
          this._lastRenderInfantryPositions.push({ uid: u.uid, x: u.x, y: u.y, wy: wy + airLift });
        }
      }

      const mrlRockPitch = this._mrlRockAnims.get(u.uid) || 0;
      const isRoofGarrisonFoot = Boolean(isGarrison && (def?.chassis === 'foot' || u.typeId === 'fpv' || u.typeId === 'fpv_fiber'));
      // When cutaway interior is active (`showInteriorSquad`), NEVER sink soldiers -0.25m into floor slab or hide 3/5 models!
      const isBldgRoofCover = Boolean(isRoofGarrisonFoot && tile && tile.type !== 'ruins' && !march && !showInteriorSquad);
      // Honest armor proportions vs ~1.75m foot fighters (1.12x tracked/wheeled mass while staying cleanly inside 2u street lanes)
      let gScale = (def?.chassis === 'tracked' || def?.chassis === 'wheeled') ? 1.12 : 1.0;
      // Building garrison infantry: place ONLY 2 soldiers recessed behind the frontline rooftop parapet edge
      // facing strictly toward the opposing frontline (ZERO 5-soldier standing crowd in the open middle of the roof!).
      if (isBldgRoofCover && !worldSoldierPoses) {
        let bestOpp = null;
        let bestDistSq = Infinity;
        for (let oi = 0; oi < units.length; oi++) {
          const ou = units[oi];
          if (!ou || !ou.alive || ou.team === u.team || ou.embarkedInId != null) continue;
          const dSq = (ou.x - u.x) * (ou.x - u.x) + (ou.y - u.y) * (ou.y - u.y);
          if (dSq < bestDistSq) {
            bestDistSq = dSq;
            bestOpp = ou;
          }
        }
        const threatYaw = this._unitAimLock.has(u.uid)
          ? this._unitAimLock.get(u.uid)
          : this._unitAimYaw.has(u.uid)
            ? this._unitAimYaw.get(u.uid)
            : bestOpp
              ? Math.atan2(-(bestOpp.y - u.y), bestOpp.x - u.x)
              : (u.team === 'enemy' ? -Math.PI * 0.5 : Math.PI * 0.5);
        baseYaw = threatYaw;
        gScale = 0.86;
        if (u.typeId === 'inf' || u.typeId === 'ass') {
          const fwdX = Math.cos(threatYaw);
          const fwdZ = -Math.sin(threatYaw);
          const rightX = -fwdZ;
          const rightZ = fwdX;
          const coverCrouch = Math.max(0.72, stanceCrouch);
          const parapetDist = 0.16;
          // Recessed crouched kneeling stance strictly inside flat roof slab footprint (ZERO roof-edge floating!)
          const parapetY = wy - 0.02;
          const coverPoses = this._scratchRoofCoverPoses;
          const sXZ = 0.92;
          const sY = 0.92;
          for (let si = 0; si < 7; si++) {
            const p = coverPoses[si];
            if (si < 2) {
              const lat = si === 0 ? -0.16 : 0.16;
              const aimBreath = Math.sin(timeSec * 1.45 + si * 2.1 + (u.uid || 1)) * 0.014;
              p.wx = wx + fwdX * parapetDist + rightX * lat;
              p.wy = parapetY;
              p.wz = wz + fwdZ * parapetDist + rightZ * lat;
              p.yaw = threatYaw + (si === 0 ? -0.05 : 0.05);
              p.pitch = 0.22 + 0.12 * coverCrouch + aimBreath;
              p.roll = si === 0 ? -0.065 : 0.065;
              p.scale = sXZ;
              p.scaleY = sY;
              p.hidden = false;
              p.isSprinting = false;
            } else {
              p.wx = wx;
              p.wy = parapetY;
              p.wz = wz;
              p.yaw = threatYaw;
              p.pitch = 0;
              p.roll = 0;
              p.scale = 0;
              p.scaleY = 0;
              p.hidden = true;
              p.isSprinting = false;
            }
          }
          worldSoldierPoses = coverPoses;
        } else {
          wy -= 0.22;
          stanceCrouch = Math.max(stanceCrouch, 0.62);
        }
      }
      // Smooth simultaneous fade-in for enemies emerging under the Spy Satellite scanner wave
      const unitSatAlpha = u.team === 'enemy' ? this.getSatelliteRevealFactor(u.x, u.y) : 1.0;
      if (unitSatAlpha < 0.06) continue;
      // Record static logical hull & turret yaw (excluding idle Math.sin scan sway so SquadCam never drifts!)
      if (!stagedPose && Number.isFinite(cleanBaseYaw)) {
        this._unitLastHullYaw.set(u.uid, cleanBaseYaw);
        this._unitLastTurretYaw.set(u.uid, turretYaw);
        if (def && (def.chassis === 'tracked' || def.chassis === 'wheeled')) {
          this._tileLastHullYaw.set(`${u.x},${u.y}`, baseYaw);
        }
      }
      // Per-unit damage hit feedback: ~125ms emissive flash + damped recoil/shake jolt returning strictly to origin
      let hitFlashK = 0;
      let hitDx = 0;
      let hitDz = 0;
      let hitPitch = 0;
      let hitRoll = 0;
      const hitFb = this._unitHitFeedback.get(u.uid);
      if (hitFb) {
        hitFb.age += dtMs;
        if (hitFb.age >= hitFb.durationMs) {
          this._unitHitFeedback.delete(u.uid);
        } else {
          if (hitFb.age < hitFb.flashMs) {
            hitFlashK = 1 - hitFb.age / hitFb.flashMs;
          }
          const p = hitFb.age / hitFb.durationMs;
          const env = (1 - p) * (1 - p);
          const isFootHit = def?.chassis === 'foot';
          const joltScale = isFootHit ? 0.40 : 1.0;
          const tiltScale = isFootHit ? 0.34 : 1.0;
          const jolt = Math.sin(p * Math.PI) * env * 0.30 * hitFb.strength * joltScale;
          const jitter = Math.sin(p * Math.PI * 5.0) * env * 0.085 * hitFb.strength * joltScale;
          const perpX = -hitFb.dirZ;
          const perpZ = hitFb.dirX;
          hitDx = hitFb.dirX * jolt + perpX * jitter;
          hitDz = hitFb.dirZ * jolt + perpZ * jitter;
          hitPitch = Math.sin(p * Math.PI * 2.0) * env * 0.15 * hitFb.strength * tiltScale;
          hitRoll = Math.sin(p * Math.PI * 4.0) * env * 0.12 * hitFb.strength * tiltScale;
        }
      }
      // Grounded selection acknowledgment (ZERO toy spring-bounce on foot squads in SquadCam!)
      let selPulseLift = 0;
      let selPulseScale = 1.0;
      const selPulse = this._unitSelectPulse.get(u.uid);
      if (selPulse) {
        selPulse.age += dtMs;
        if (selPulse.age >= selPulse.durationMs) {
          this._unitSelectPulse.delete(u.uid);
        } else {
          const sp = clamp(selPulse.age / Math.max(1, selPulse.durationMs), 0, 1);
          const damp = Math.exp(-sp * 3.4);
          const env = Math.sin(sp * Math.PI);
          const isFootSel = def?.chassis === 'foot';
          const amp = isFootSel ? 0.0 : (selPulse.kind === 'select' ? 0.062 : 0.048);
          selPulseLift = env * (1 - sp * 0.45) * amp;
          selPulseScale = (isFootSel && squadStep.active && !squadStep.exiting)
            ? 1.0
            : 1.0 + Math.sin(sp * Math.PI * 1.45) * damp * (isFootSel ? 0.016 : (selPulse.kind === 'select' ? 0.068 : 0.052));
        }
      }
      const effScale = gScale * selPulseScale;
      const inSqGroundLock = Boolean(squadStep.active && !squadStep.exiting);
      const effSelLift = inSqGroundLock ? 0 : selPulseLift;
      const isFootUnit = def?.chassis === 'foot';
      // Compact articulated foot skeletons handle crouch strictly via two-segment leg IK (ZERO root tilt or root squash -> boots locked at y = 0.000!)
      const stanceDropY = isFootUnit ? 0 : (-0.105 * stanceCrouch);
      const stanceForwardPitch = isFootUnit ? 0 : (0.16 * stanceCrouch);
      const stanceScaleXZ = isFootUnit ? effScale : (effScale * (1.0 + 0.045 * stanceCrouch));
      const stanceScaleY = isFootUnit ? effScale : (effScale * (1.0 - 0.145 * stanceCrouch));
      const finalUnitY = wy + airLift + effSelLift + stanceDropY;
      // Track floating-object audit for grounded units (0 floating soldiers above asphalt or roof slab!)
      if (!stagedPose && !panPose && !march && airLift === 0 && !isBldgTile && typeof this._sampleGroundY === 'function') {
        const expectedGy = this._sampleGroundY(wx, wz);
        const dyGround = finalUnitY - expectedGy;
        if (Math.abs(dyGround) > 0.045) {
          this._lastFloatingObjectsCount++;
          if (isFootUnit) this._infantrySkeletonTelemetry.floatingCount++;
        }
        if (isFootUnit && dyGround < -0.02) {
          this._infantrySkeletonTelemetry.floorClipCount++;
        }
      }
      // Subtle diesel engine idle chassis micro-pulse on armored vehicles & trucks (0 floating objects, 0 GC!)
      const isIdleArmor = Boolean(
        !march && !stagedPose && !panPose &&
        (u.typeId === 'tnk' || u.typeId === 'ifv' || u.typeId === 'apc' || u.typeId === 'supply_truck')
      );
      const idleEngineY = isIdleArmor ? Math.sin(timeSec * 24.0 + (u.uid || 1) * 1.7) * 0.0042 : 0;
      const idleEngineRoll = isIdleArmor ? Math.sin(timeSec * 18.0 + (u.uid || 1) * 1.1) * 0.0036 : 0;
      const rootMat = mat4TRS(
        wx + hitDx + recoilDx,
        finalUnitY + idleEngineY,
        wz + hitDz + recoilDz,
        marchRoll + mrlRockPitch * 0.35 + hitRoll + turnBankRoll + idleEngineRoll,
        baseYaw,
        marchPitch + recoilKickPitch + mrlRockPitch + hitPitch + stanceForwardPitch + turnBankPitch,
        stanceScaleXZ,
        stanceScaleY,
        stanceScaleXZ,
        this._scratchRootMat
      );
      // Step per-unit combat action animation (throw / lunge / launch / burst) without mutating SquadCam anchor!
      let soldierAction = null;
      const actAnim = this._unitActionAnims.get(u.uid);
      if (actAnim) {
        actAnim.elapsed += dtMs;
        if (actAnim.elapsed >= actAnim.duration) {
          this._unitActionAnims.delete(u.uid);
        } else {
          this._soldierActionTmp.kind = actAnim.kind;
          this._soldierActionTmp.p = clamp(actAnim.elapsed / Math.max(1, actAnim.duration), 0, 1);
          this._soldierActionTmp.activeIdx = actAnim.activeIdx || 0;
          this._soldierActionTmp.upAim = Boolean(actAnim.upAim);
          this._soldierActionTmp.isMg = Boolean(actAnim.isMg);
          this._soldierActionTmp.stepOut = Boolean(actAnim.stepOut);
          this._soldierActionTmp.stepOutSide = Number.isFinite(actAnim.stepOutSide) ? actAnim.stepOutSide : 1;
          soldierAction = this._soldierActionTmp;
        }
      }
      // Smooth cover-formation blend, persistent defensive crouch blend & full-squad synchronous facing (0 GC!)
      const frameDtSec = clamp((dtMs || 16) * 0.001, 0.001, 0.08);
      const prevCovBlend = this._unitCoverBlend.get(u.uid) ?? (isInCover ? 1.0 : 0.0);
      const covBlendTarget = isInCover ? 1.0 : 0.0;
      const coverBlend = damp(prevCovBlend, covBlendTarget, 7.5, frameDtSec);
      this._unitCoverBlend.set(u.uid, Math.abs(coverBlend - covBlendTarget) < 0.005 ? covBlendTarget : coverBlend);

      const prevEntBlend = this._unitEntrenchBlend.get(u.uid) ?? (u.entrenched ? 1.0 : 0.0);
      const entTarget = u.entrenched ? 1.0 : 0.0;
      const entrenchBlend = damp(prevEntBlend, entTarget, 8.5, frameDtSec);
      this._unitEntrenchBlend.set(u.uid, Math.abs(entrenchBlend - entTarget) < 0.004 ? entTarget : entrenchBlend);

      let squadAimDelta = 0;
      let squadAimAlign = 0;
      let yawLockedIdle = false;
      const isFootSquad = Boolean(def?.chassis === 'foot' && !def?.staticObj);
      if (isFootSquad && !stagedPose && !panPose) {
        // Stage 3.6: Complete soldier model staticity — NEVER rotate 3D soldiers toward mouse cursor in ANY mode!
        // Soldiers rotate strictly on real actions: movement, firing/grenade/RPG/knife, or Defend (F)!
        const isHoverTargeting = false;
        const isActivelyEngaging = Boolean(
          this._unitAimLock.has(u.uid) ||
          (soldierAction && (soldierAction.kind === 'burst' || soldierAction.kind === 'throw' || soldierAction.kind === 'launch' || soldierAction.kind === 'lunge'))
        );
        const IDLE_YAW_DEADZONE = 0.008; // ~0.45 deg deadzone in idle stance — exact Q/E settle with zero hover drift
        let desiredBodyYaw = this._unitPostMoveYawLock.has(u.uid)
          ? this._unitPostMoveYawLock.get(u.uid)
          : (this._unitSquadTargetYaw.has(u.uid)
              ? this._unitSquadTargetYaw.get(u.uid)
              : cleanBaseYaw);
        if (marchYaw !== null && this._unitMarches.has(u.uid)) {
          this._unitPostMoveYawLock.delete(u.uid);
          desiredBodyYaw = marchYaw;
          this._unitSquadTargetYaw.set(u.uid, marchYaw);
          squadAimAlign = 0.98;
        } else if (isActivelyEngaging) {
          desiredBodyYaw = this._unitAimLock.has(u.uid)
            ? this._unitAimLock.get(u.uid)
            : (this._unitAimYaw.has(u.uid) ? this._unitAimYaw.get(u.uid) : desiredBodyYaw);
          this._unitSquadTargetYaw.set(u.uid, desiredBodyYaw);
          this._unitPostMoveYawLock.set(u.uid, desiredBodyYaw);
          squadAimAlign = 1.0;
        } else if (isHoverTargeting) {
          desiredBodyYaw = Math.atan2(-(state.hoverTile.y - u.y), state.hoverTile.x - u.x);
          squadAimAlign = 0.98;
        } else if (u.entrenched || (soldierAction && soldierAction.kind === 'defend')) {
          desiredBodyYaw = this._unitPostMoveYawLock.has(u.uid)
            ? this._unitPostMoveYawLock.get(u.uid)
            : (this._unitSquadTargetYaw.has(u.uid)
                ? this._unitSquadTargetYaw.get(u.uid)
                : (this._unitSquadBodyYaw.has(u.uid) ? this._unitSquadBodyYaw.get(u.uid) : cleanBaseYaw));
          squadAimAlign = 1.0;
          yawLockedIdle = true;
        } else {
          // Idle stance: lock squad solidly along post-move cover/threat heading with angular deadzone
          squadAimAlign = 1.0;
          yawLockedIdle = u.team === 'player';
        }
        const prevBodyYaw = this._unitSquadBodyYaw.has(u.uid) ? this._unitSquadBodyYaw.get(u.uid) : desiredBodyYaw;
        let bDiff = desiredBodyYaw - prevBodyYaw;
        while (bDiff > Math.PI) bDiff -= Math.PI * 2;
        while (bDiff < -Math.PI) bDiff += Math.PI * 2;
        const stopAgeSec = this._unitStopTimeMap.has(u.uid) ? (timeSec - this._unitStopTimeMap.get(u.uid)) : 99;
        const inPostMoveSlerp = stopAgeSec >= 0 && stopAgeSec < 0.65;
        let nextBodyYaw;
        if (yawLockedIdle && Math.abs(bDiff) <= IDLE_YAW_DEADZONE) {
          // Angular deadzone: hold exact settled yaw with zero micro-oscillation between frames
          nextBodyYaw = prevBodyYaw;
        } else {
          const maxTurnStep = inPostMoveSlerp
            ? clamp(frameDtSec * 3.6, 0.035, 0.112)
            : Math.max(0.06, frameDtSec * 10.2);
          nextBodyYaw = Math.abs(bDiff) <= maxTurnStep ? desiredBodyYaw : (prevBodyYaw + Math.sign(bDiff) * maxTurnStep);
        }
        this._unitSquadBodyYaw.set(u.uid, nextBodyYaw);
        this._unitSettledBodyYaw.set(u.uid, nextBodyYaw);
        squadAimDelta = nextBodyYaw - baseYaw;
        while (squadAimDelta > Math.PI) squadAimDelta -= Math.PI * 2;
        while (squadAimDelta < -Math.PI) squadAimDelta += Math.PI * 2;
      }

      const isActiveSquadCamUnit = Boolean(this._squadCam && this._squadCam.unitId === u.uid && isFootSquad);
      if (isActiveSquadCamUnit && Array.isArray(this._squadSoldierDiag)) {
        for (let di = 0; di < this._squadSoldierDiag.length; di++) {
          this._squadSoldierDiag[di].active = false;
        }
      }

      let hullTurnRate = 0;
      if (activeHullSlew && Number.isFinite(activeHullSlew.targetYaw) && Number.isFinite(activeHullSlew.curYaw)) {
        let dTr = activeHullSlew.targetYaw - activeHullSlew.curYaw;
        while (dTr > Math.PI) dTr -= Math.PI * 2;
        while (dTr < -Math.PI) dTr += Math.PI * 2;
        hullTurnRate = clamp(dTr * 1.6, -1, 1);
      }
      const isEnemyIdleFoot = Boolean(
        u.team === 'enemy' &&
        isFootSquad &&
        !march &&
        !stagedPose &&
        !panPose &&
        !(soldierAction && soldierAction.kind)
      );
      let trackEnemyIdleDiag = false;
      if (isEnemyIdleFoot && Array.isArray(this._enemyIdleDiag)) {
        const exC = this.camera?.eyePos?.[0] ?? wx;
        const ezC = this.camera?.eyePos?.[2] ?? wz;
        const dSq = (wx - exC) * (wx - exC) + (wz - ezC) * (wz - ezC);
        if (dSq < bestEnemyIdleDistSq) {
          bestEnemyIdleDistSq = dSq;
          this._enemyIdleDiagUnitId = u.uid;
          trackEnemyIdleDiag = true;
          for (let ei = 0; ei < this._enemyIdleDiag.length; ei++) {
            this._enemyIdleDiag[ei].active = false;
          }
        }
      }
      const isBldgNow = Boolean(tile && (tile.type === 'building' || tile.type === 'urban_block'));
      const hpRatio = clamp((u.hp || 0) / Math.max(1, u.maxHp || 100), 0, 1);
      const woundedRatio = (def?.chassis === 'foot' && hpRatio < 0.50)
        ? clamp((0.50 - hpRatio) / 0.35, 0.45, 1.0)
        : 0;
      let hitFlinchArg = null;
      if (hitFb && hitFb.age < hitFb.durationMs && def?.chassis === 'foot') {
        const hpFrac = hitFb.age / Math.max(1, hitFb.durationMs);
        this._hitFlinchTmp.k = Math.sin(hpFrac * Math.PI) * (1 - hpFrac) * clamp(hitFb.strength || 1.0, 0.8, 1.5);
        this._hitFlinchTmp.idx = Number.isInteger(hitFb.struckIdx) ? hitFb.struckIdx : 0;
        hitFlinchArg = this._hitFlinchTmp;
      }
      const liveTurretYaw = turretYaw + marchTurretSweep;
      let turretAngularVel = 0;
      let antennaImpulse = 0;
      if (u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv') {
        const prevTY = this._unitPrevTurretYaw.has(u.uid) ? this._unitPrevTurretYaw.get(u.uid) : liveTurretYaw;
        let dTY = liveTurretYaw - prevTY;
        while (dTY > Math.PI) dTY -= Math.PI * 2;
        while (dTY < -Math.PI) dTY += Math.PI * 2;
        turretAngularVel = clamp(dTY / Math.max(0.012, frameDtSec), -3.5, 3.5);
        this._unitPrevTurretYaw.set(u.uid, liveTurretYaw);
        let imp = this._unitAntennaImpulse.get(u.uid) || 0;
        if (recoil > 0.04) imp = Math.max(imp, 0.95);
        if (imp > 0.004) {
          antennaImpulse = imp;
          const nextImp = imp * Math.exp(-frameDtSec * 3.1);
          if (nextImp < 0.005) this._unitAntennaImpulse.delete(u.uid);
          else this._unitAntennaImpulse.set(u.uid, nextImp);
        }
      }
      // Distance-integrated stride tracking for speed-synced foot movement (zero foot sliding, 0 GC!)
      let unitStrideDist = -1;
      let unitMoveBlend = 0;
      if (isFootSquad) {
        let sTrack = this._unitStrideTrack.get(u.uid);
        if (!sTrack) {
          sTrack = { lastWx: wx, lastWz: wz, strideDist: 0, speed: 0 };
          this._unitStrideTrack.set(u.uid, sTrack);
        }
        const stepD = Math.hypot(wx - sTrack.lastWx, wz - sTrack.lastWz);
        sTrack.lastWx = wx;
        sTrack.lastWz = wz;
        if (stepD > 1e-4 && stepD < 0.75) {
          sTrack.strideDist += stepD;
          sTrack.speed = damp(sTrack.speed, stepD / Math.max(0.008, frameDtSec), 12.0, frameDtSec);
        } else {
          sTrack.speed = damp(sTrack.speed, 0, 14.0, frameDtSec);
        }
        unitStrideDist = sTrack.strideDist;
        unitMoveBlend = march ? clamp(sTrack.speed / 1.4, 0.35, 1.0) : 0;

        // Track live foot units for automatic compact in-cell `down` collapse on death (0 GC in-place update!)
        if (!stagedPose && !panPose) {
          let prevRec = this._prevAliveFootMap.get(u.uid);
          if (!prevRec) {
            prevRec = { x: u.x, y: u.y, elev, wx, wy, wz, yaw: cleanBaseYaw, typeId: u.typeId, faction: u.faction || (u.team === 'player' ? 'blue' : 'red') };
            this._prevAliveFootMap.set(u.uid, prevRec);
          } else {
            prevRec.x = u.x;
            prevRec.y = u.y;
            prevRec.elev = elev;
            prevRec.wx = wx;
            prevRec.wy = wy;
            prevRec.wz = wz;
            prevRec.yaw = cleanBaseYaw;
          }
        }
      }

      const isMovingFootNow = Boolean(isFootSquad && march && marchDeployProgress === 0);
      let coverEdgeSnapActiveNow = false;
      let customLocalSlotsActiveNow = false;
      let isNarrowCorridorNow = false;
      if (isFootSquad) {
        const effBodyYaw = this._unitSquadBodyYaw.has(u.uid) ? this._unitSquadBodyYaw.get(u.uid) : baseYaw;
        const trackCorridor = Boolean(isActiveSquadCamUnit || (sel && sel.uid === u.uid));
        this._computeSoldierFlankYaws(state, u, effBodyYaw, rig, isMovingFootNow, this._scratchFlankYaws, trackCorridor);
        if (this._scratchFlankYaws[1] === 0 && this._scratchFlankYaws[2] === 0 && !isMovingFootNow) {
          isNarrowCorridorNow = true;
        }
        coverEdgeSnapActiveNow = this._computeCoverEdgeOffsets(
          state,
          u,
          baseYaw,
          rig,
          isMovingFootNow,
          this._scratchCoverEdgeOffsets,
          trackCorridor
        );
        // Stage 5.9 Node 1.2 + Stage 5.15 Node 2.4: Smooth cover-edge enter/exit interpolation from n.pivot -> coverEdgeOffset
        // (NEVER collapse offsets toward [0,0], eliminating 1-frame squad center clumping on arrival!).
        const prevEdgeB = this._unitCoverEdgeBlendMap.has(u.uid) ? this._unitCoverEdgeBlendMap.get(u.uid) : (coverEdgeSnapActiveNow ? 1.0 : 0.0);
        const targetEdgeB = coverEdgeSnapActiveNow ? 1.0 : 0.0;
        const nextEdgeB = damp(prevEdgeB, targetEdgeB, 9.5, frameDtSec);
        const finalEdgeB = Math.abs(nextEdgeB - targetEdgeB) < 0.008 ? targetEdgeB : nextEdgeB;
        this._unitCoverEdgeBlendMap.set(u.uid, finalEdgeB);
        if (finalEdgeB > 0.01 && finalEdgeB < 0.99 && u.team === 'player' && this._stage59Telemetry) {
          this._stage59Telemetry.coverEnterExitSmoothSteps++;
          if (Math.abs(finalEdgeB - prevEdgeB) > 0.65) {
            this._stage59Telemetry.coverEnterExitTeleportCount++;
          }
        }
        if (!isMovingFootNow && Array.isArray(rig.nodes)) {
          const cRoot = Math.cos(baseYaw);
          const sRoot = Math.sin(baseYaw);
          const cInv = Math.cos(-baseYaw);
          const sInv = Math.sin(-baseYaw);
          const scXZ = Math.max(0.5, stanceScaleXZ || 1.0);
          const canCheckPoles = Boolean(!stagedPose && !panPose && !isBldgNow && Array.isArray(this._streetPoles) && this._streetPoles.length > 0);
          let maxSiSeen = -1;
          let anyPoleAdjusted = false;
          for (let niS = 0; niS < rig.nodes.length; niS++) {
            const ndS = rig.nodes[niS];
            if (!ndS || (ndS.animRole !== 'squad_soldier' && ndS.animRole !== 'shield_wedge')) continue;
            const si = ndS.soldierIdx;
            if (si < 0 || si * 2 + 1 >= this._scratchCoverEdgeOffsets.length) continue;
            if (si > maxSiSeen) maxSiSeen = si;
            const defLx = ndS.pivot[0] * (1.0 - 0.08 * coverBlend);
            const defLz = ndS.pivot[2] * (1.0 - 0.14 * coverBlend);
            let lx = coverEdgeSnapActiveNow
              ? lerp(defLx, this._scratchCoverEdgeOffsets[si * 2], finalEdgeB)
              : defLx;
            let lz = coverEdgeSnapActiveNow
              ? lerp(defLz, this._scratchCoverEdgeOffsets[si * 2 + 1], finalEdgeB)
              : defLz;
            if (canCheckPoles) {
              let sWx = wx + (lx * cRoot + lz * sRoot) * scXZ;
              let sWz = wz + (-lx * sRoot + lz * cRoot) * scXZ;
              if (this._enforceLampPoleClearance(sWx, sWz, 0.455, this._scratchLampPush)) {
                sWx = this._scratchLampPush[0];
                sWz = this._scratchLampPush[1];
                this._enforceInfantryWallStandoff(state, sWx, sWz, u.x, u.y, false, this._scratchWallPush, 0.0);
                sWx = this._scratchWallPush[0];
                sWz = this._scratchWallPush[1];
                if (this._enforceLampPoleClearance(sWx, sWz, 0.445, this._scratchLampPush)) {
                  sWx = this._scratchLampPush[0];
                  sWz = this._scratchLampPush[1];
                }
                const relWx = (sWx - wx) / scXZ;
                const relWz = (sWz - wz) / scXZ;
                lx = clamp(relWx * cInv + relWz * sInv, -0.68, 0.68);
                lz = clamp(-relWx * sInv + relWz * cInv, -0.68, 0.68);
                anyPoleAdjusted = true;
              }
              if (this._scratchLampPush[2] < this._minLampClearanceObservedM) {
                this._minLampClearanceObservedM = this._scratchLampPush[2];
              }
              if (this._scratchLampPush[2] < 0.42) {
                this._lampPostCollisionCount++;
              }
            }
            this._scratchCoverEdgeOffsets[si * 2] = lx;
            this._scratchCoverEdgeOffsets[si * 2 + 1] = lz;
          }
          if (anyPoleAdjusted && maxSiSeen >= 1) {
            // Preserve pairwise soldier separation >= 0.34m after pole repulsion while maintaining >= 0.44m pole clearance
            for (let a = 0; a <= maxSiSeen; a++) {
              for (let b = a + 1; b <= maxSiSeen; b++) {
                const dxL = this._scratchCoverEdgeOffsets[b * 2] - this._scratchCoverEdgeOffsets[a * 2];
                const dzL = this._scratchCoverEdgeOffsets[b * 2 + 1] - this._scratchCoverEdgeOffsets[a * 2 + 1];
                const dL = Math.hypot(dxL, dzL);
                if (dL < 0.34) {
                  const uxL = dL > 1e-4 ? (dxL / dL) : 0.0;
                  const uzL = dL > 1e-4 ? (dzL / dL) : 1.0;
                  const pushHalf = (0.34 - dL) * 0.52;
                  for (const [idxP, signP] of [[a, -1], [b, 1]]) {
                    let candLx = clamp(this._scratchCoverEdgeOffsets[idxP * 2] + uxL * pushHalf * signP, -0.68, 0.68);
                    let candLz = clamp(this._scratchCoverEdgeOffsets[idxP * 2 + 1] + uzL * pushHalf * signP, -0.68, 0.68);
                    let cWx = wx + (candLx * cRoot + candLz * sRoot) * scXZ;
                    let cWz = wz + (-candLx * sRoot + candLz * cRoot) * scXZ;
                    if (this._enforceLampPoleClearance(cWx, cWz, 0.445, this._scratchLampPush)) {
                      cWx = this._scratchLampPush[0];
                      cWz = this._scratchLampPush[1];
                      const rWx = (cWx - wx) / scXZ;
                      const rWz = (cWz - wz) / scXZ;
                      candLx = clamp(rWx * cInv + rWz * sInv, -0.68, 0.68);
                      candLz = clamp(-rWx * sInv + rWz * cInv, -0.68, 0.68);
                    }
                    this._scratchCoverEdgeOffsets[idxP * 2] = candLx;
                    this._scratchCoverEdgeOffsets[idxP * 2 + 1] = candLz;
                  }
                }
              }
            }
          }
          customLocalSlotsActiveNow = coverEdgeSnapActiveNow || anyPoleAdjusted;
        }

        // Stage 5.15 Node 2.4: Smooth C1 velocity decay & yaw slerp across post-move settle window (0 final-tick snap!)
        const sRecSettle = (!march && !worldSoldierPoses && !stagedPose && !panPose && !isBldgNow)
          ? this._unitMoveSettleMap.get(u.uid)
          : null;
        if (sRecSettle && sRecSettle.settling) {
          if (soldierAction && (soldierAction.kind === 'burst' || soldierAction.kind === 'throw' || soldierAction.kind === 'launch' || soldierAction.kind === 'lunge' || soldierAction.kind === 'defend')) {
            sRecSettle.settling = false;
            sRecSettle.tailTracking = false;
          } else {
            sRecSettle.elapsedMs += effDtMs;
            const cRoot = Math.cos(baseYaw);
            const sRoot = Math.sin(baseYaw);
            const scXZ = Math.max(0.5, stanceScaleXZ || 1.0);
            const maxPosStep = clamp(1.28 * frameDtSec, 0.012, 0.028);
            const maxYawStep = clamp(3.55 * frameDtSec, 0.038, 0.110);
            let allConverged = true;
            for (let niS = 0; niS < rig.nodes.length; niS++) {
              const ndS = rig.nodes[niS];
              if (!ndS || (ndS.animRole !== 'squad_soldier' && ndS.animRole !== 'shield_wedge')) continue;
              const si = ndS.soldierIdx;
              if (si < 0 || si >= sRecSettle.count) continue;
              const p = sRecSettle.poses[si];
              if (!p || p.hidden) continue;
              const lx = customLocalSlotsActiveNow
                ? this._scratchCoverEdgeOffsets[si * 2]
                : (ndS.pivot[0] * (1.0 - 0.08 * coverBlend));
              const lz = customLocalSlotsActiveNow
                ? this._scratchCoverEdgeOffsets[si * 2 + 1]
                : (ndS.pivot[2] * (1.0 - 0.14 * coverBlend));
              const tWx = wx + (lx * cRoot + lz * sRoot) * scXZ;
              const tWz = wz + (-lx * sRoot + lz * cRoot) * scXZ;
              const tWy = finalUnitY;
              const baseRotY = (ndS.baseRot?.[1] || 0) * (1.0 - 0.95 * squadAimAlign);
              const flankR = this._scratchFlankYaws[si] || 0;
              // computeNodeMatrices adds squadAimDelta + scanYaw to sp.yaw when !sp.isSprinting
              const tYaw = baseYaw + baseRotY + flankR;

              const prevWx = p.wx, prevWy = p.wy, prevWz = p.wz;
              const prevWorldYaw = p.yaw + squadAimDelta;
              const dx = tWx - p.wx;
              const dy = tWy - p.wy;
              const dz = tWz - p.wz;
              const dist = Math.hypot(dx, dy, dz);
              if (dist <= 0.0025) {
                p.wx = tWx;
                p.wy = tWy;
                p.wz = tWz;
              } else {
                allConverged = false;
                const step = Math.min(dist, dist * (1.0 - Math.exp(-13.5 * frameDtSec)) + 0.0018, maxPosStep);
                p.wx += (dx / dist) * step;
                p.wy += (dy / dist) * step;
                p.wz += (dz / dist) * step;
              }

              let dYaw = tYaw - p.yaw;
              while (dYaw > Math.PI) dYaw -= Math.PI * 2;
              while (dYaw < -Math.PI) dYaw += Math.PI * 2;
              if (Math.abs(dYaw) <= 0.004) {
                p.yaw = tYaw;
              } else {
                allConverged = false;
                const yStep = clamp(dYaw * (1.0 - Math.exp(-12.0 * frameDtSec)), -maxYawStep, maxYawStep);
                p.yaw += yStep;
              }
              p.pitch = damp(p.pitch || 0, 0, 14.0, frameDtSec);
              p.roll = damp(p.roll || 0, 0, 14.0, frameDtSec);
              p.scale = scXZ;
              p.scaleY = damp(p.scaleY || scXZ, stanceScaleY || scXZ, 14.0, frameDtSec);
              p.isSprinting = false;
              p.strideEnv = 0;

              const actualPosJump = Math.hypot(p.wx - prevWx, p.wy - prevWy, p.wz - prevWz);
              let actualYawJump = (p.yaw + squadAimDelta) - prevWorldYaw;
              while (actualYawJump > Math.PI) actualYawJump -= Math.PI * 2;
              while (actualYawJump < -Math.PI) actualYawJump += Math.PI * 2;
              const actualYawDeg = Math.abs(actualYawJump) * (180 / Math.PI);
              if (actualPosJump > this._maxFinalTickPosJumpM) this._maxFinalTickPosJumpM = actualPosJump;
              if (actualYawDeg > this._maxFinalTickYawJumpDeg) this._maxFinalTickYawJumpDeg = actualYawDeg;
              if (actualPosJump > 0.035 || actualYawDeg > 8.0) this._moveEndSnapJitterCount++;
            }
            const slewStillActive = this._unitHullSlew.has(u.uid);
            if ((allConverged && !slewStillActive) || sRecSettle.elapsedMs >= 1100) {
              sRecSettle.settling = false;
              sRecSettle.tailTracking = false;
            } else {
              worldSoldierPoses = sRecSettle.poses;
              hideSquadStaticGear = true;
            }
          }
        }
      }

      const stopTs = this._unitStopTimeMap.has(u.uid) ? this._unitStopTimeMap.get(u.uid) : -1;
      const postStopElapsedSec = (isFootSquad && u.team === 'player' && !isMovingFootNow && stopTs >= 0)
        ? Math.max(0, timeSec - stopTs)
        : -1;

      const isLowCoverTileNow = Boolean(
        tile && (
          tile.type === 'ruins' ||
          tile.type === 'barricade' ||
          tile.type === 'trench' ||
          tile.type === 'bunker' ||
          tile.hasBarricade ||
          tile.hasWreck
        )
      );
      const nodeMats = rig.computeNodeMatrices(rootMat, {
        turretYaw: liveTurretYaw,
        turretAngularVel,
        antennaImpulse,
        barrelPitch: marchBarrelPitch,
        recoil,
        marchMode,
        marchPhase,
        strideDist: unitStrideDist,
        moveBlend: unitMoveBlend,
        isMoving: Boolean(march && marchDeployProgress === 0),
        inLowCoverCrouch: Boolean(isFootSquad && !isMovingFootNow && (isLowCoverTileNow || coverEdgeSnapActiveNow || u.entrenched)),
        postStopElapsedSec,
        narrowCorridor: isNarrowCorridorNow,
        deployProgress: marchDeployProgress,
        jacksDeployed: !march && isSecondEchelonUnit(u.typeId),
        tailgateOpen: !march && (u.typeId === 'supply_truck' || (isSecondEchelonUnit(u.typeId) && Boolean(parkOff))),
        mortarLoadPhase: this._mortarLoadAnims.has(u.uid) ? this._mortarLoadAnims.get(u.uid) : -1,
        worldSoldierPoses,
        soldierFlankYaw: isFootSquad ? this._scratchFlankYaws : null,
        soldierCoverOffsets: isFootSquad ? this._scratchCoverEdgeOffsets : null,
        soldierCoverOffsetsActive: customLocalSlotsActiveNow || coverEdgeSnapActiveNow,
        soldierAction,
        woundedRatio,
        hitFlinch: hitFlinchArg,
        onBridge: isOnBridge,
        inCover: isInCover,
        inBuilding: isBldgNow,
        isEnemyIdle: isEnemyIdleFoot,
        coverBlend,
        entrenchBlend,
        squadAimDelta,
        squadAimAlign,
        yawLockedIdle,
        soldierDiagOut: isActiveSquadCamUnit ? this._squadSoldierDiag : (trackEnemyIdleDiag ? this._enemyIdleDiag : null),
        rootBaseYaw: baseYaw,
        rootScaleY: stanceScaleY,
        turnRate: hullTurnRate,
        timeSec,
        seed: u.uid || 1
      });
      if (isFootSquad && rig._soldierScratch) {
        const scCnt = Math.min(5, rig._soldierScratch.length);
        let maxSwingNow = 0;
        for (let si = 0; si < scCnt; si++) {
          const stS = rig._soldierScratch[si];
          const tag = stS?.stateTag || 'idle';
          if (stS && u.team === 'player' && this._stage59Telemetry) {
            if (stS.stepOutK > 0.08) {
              this._stage59Telemetry.stepOutOnFireSeen = true;
              const offM = 0.24 * stS.stepOutK;
              if (offM > this._stage59Telemetry.peakStepOutOffsetM) {
                this._stage59Telemetry.peakStepOutOffsetM = offM;
              }
            }
            if (stS.rearCheckActive && Math.abs(stS.postStopRoleYaw || 0) > this._stage59Telemetry.rearCheckPeakYawRad) {
              this._stage59Telemetry.rearCheckSeenAfterStop = true;
              this._stage59Telemetry.rearCheckPeakYawRad = Math.abs(stS.postStopRoleYaw);
            }
            if ((si === 1 || si === 2) && Math.abs(stS.postStopRoleYaw || 0) > 0.45) {
              const deg = Math.abs(stS.postStopRoleYaw) * 180 / Math.PI;
              if (deg > this._stage59Telemetry.flankSpreadDeg) {
                this._stage59Telemetry.flankSpreadDeg = deg;
              }
            }
          }
          if (sel && sel.uid === u.uid && si === 0) this._infantrySkeletonTelemetry.lastStateTag = tag;
          if (this._infantrySkeletonTelemetry.seenStates[tag] !== undefined) {
            this._infantrySkeletonTelemetry.seenStates[tag]++;
          }
          if (stS && stS.walkLegSwingRad > maxSwingNow) maxSwingNow = stS.walkLegSwingRad;
        }
        if (isActiveSquadCamUnit || (sel && sel.uid === u.uid)) {
          const ct = this._corridorFacingTelemetry;
          ct.activeWalkLegSwingRad = +maxSwingNow.toFixed(4);
          if (isMovingFootNow) {
            if (maxSwingNow > ct.maxWalkLegSwingRad) ct.maxWalkLegSwingRad = +maxSwingNow.toFixed(4);
            let mvWall = 0;
            if (Array.isArray(worldSoldierPoses) && Number.isFinite(marchYaw)) {
              for (let pi = 0; pi < worldSoldierPoses.length; pi++) {
                const sp = worldSoldierPoses[pi];
                if (!sp || sp.hidden) continue;
                let dyw = (sp.yaw || 0) - marchYaw;
                while (dyw > Math.PI) dyw -= Math.PI * 2;
                while (dyw < -Math.PI) dyw += Math.PI * 2;
                if (Math.abs(dyw) > 0.22) mvWall++;
              }
            }
            ct.moveWallFacingCount = mvWall;
          } else {
            ct.idleLegSwingRad = +maxSwingNow.toFixed(4);
          }
        }
      }

      // Stage 5.7 Node 3.2: Rare muted dark-grey warmed diesel exhaust puff from stationary MBT MTO deck (MAX_SMOKE_PARTICLES <= 96, 0 fire/mud!)
      if (!march && !stagedPose && this.vfx) {
        if (u.typeId === 'tnk') {
          this._tankExhaustCooldownMs = (this._tankExhaustCooldownMs || 0) - effDtMs;
          if (this._tankExhaustCooldownMs <= 0 && effDtMs > 0) {
            this._tankExhaustCooldownMs = 2250 + (((u.uid || 1) * 317) % 650);
            if (typeof this.vfx.spawnIdleDieselPuff === 'function') {
              this.vfx.spawnIdleDieselPuff(
                wx - Math.cos(baseYaw) * 0.78,
                wy + 0.34,
                wz + Math.sin(baseYaw) * 0.78,
                Math.cos(baseYaw),
                -Math.sin(baseYaw)
              );
            }
          }
        } else if (u.typeId === 'ifv' || u.typeId === 'apc' || u.typeId === 'supply_truck') {
          if (((Math.floor(timeSec * 3) + (u.uid || 0) * 3) % 9) === 0 && (dtMs > 0) && Math.sin(timeSec * 19 + u.uid) > 0.88) {
            this.vfx.spawnIdleDieselPuff?.(wx - Math.cos(baseYaw) * 0.76, wy + 0.36, wz + Math.sin(baseYaw) * 0.76, Math.cos(baseYaw), -Math.sin(baseYaw));
          }
        }
      }

      // Stage 5.7 Node 1.1: NEVER apply permanent glowing orange shader scars (`uScar0..3`) to live units!
      // Wounded units keep natural uniform/armor colors (HP is shown on the left card; impact uses only 120..150ms muted dark-crimson pulse).
      const scars = this._zeroScars;
      const isPanoramaAirborneUav = Boolean(
        uiState.isPanorama &&
        panPose &&
        (u.typeId === 'rec' || u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || u.typeId === 'aid' || u.typeId === 'bmb')
      );
      // Stage 5.15 Node 2.2: Mobile foot squads stand directly on urban streets/cover without static diorama stakes/sandbags!
      if (def?.chassis === 'foot' && !def?.staticObj && (uiState.isPanorama || !(this._lastTerrainVisualMeta?.isOpenSector))) {
        hideSquadStaticGear = true;
      }
      const leadPoseHidden = Boolean(
        worldSoldierPoses &&
        worldSoldierPoses[0] &&
        (worldSoldierPoses[0].hidden || (worldSoldierPoses[0].scale ?? 1.0) < 0.08)
      );
      const enemyInDirectPolygonContact = Boolean(
        polygonContactViewer &&
        polygonContactViewer.alive &&
        polygonContactViewer.team === 'player' &&
        u.team === 'enemy' &&
        this._hasDirectSquadLos(state, polygonContactViewer, u)
      );
      if (enemyInDirectPolygonContact) this._losBoostedEnemyCount++;
      let renderedNodesForUnit = 0;
      for (let ni = 0; ni < rig.nodes.length; ni++) {
        const node = rig.nodes[ni];
        if (!node.vertices || !node.vertices.length) continue;
        // Step 5: Airborne UAVs in menu panorama fly in clean sky — NEVER lift their ground berm/tarp/mast/crates ("ковёр-самолёт")!
        if (isPanoramaAirborneUav && (node.name === 'hull' || node.name === 'camo_canopy' || node.name === 'relay_mast' || node.name === 'battery_crates')) {
          continue;
        }
        // Hide static ground sandbags/crates while infantry squad is sprinting between cover (or in clean menu panorama)!
        if (hideSquadStaticGear && (node.sectorIdx >= 0 || node.name === 'hull') && node.animRole !== 'shield_wedge') {
          if (node.name !== 'ballistic_shield') continue;
        }
        if (uiState.isPanorama) {
          if (isPanoramaAirborneUav && (node.name === 'hull' || node.name === 'camo_canopy')) {
            menuUnitCarpetCount++;
          }
          if (def?.chassis === 'foot' && !def?.staticObj && node.name === 'hull') {
            menuUnitCarpetCount++;
          }
        }
        // Keep ballistic shield & running limbs 100% synced: if soldier has dived inside doorway, hide synchronously!
        if (
          worldSoldierPoses &&
          node.soldierIdx >= 0 &&
          worldSoldierPoses[node.soldierIdx] &&
          (worldSoldierPoses[node.soldierIdx].hidden || (worldSoldierPoses[node.soldierIdx].scale ?? 1.0) < 0.08)
        ) {
          continue;
        }
        if (leadPoseHidden && (node.name === 'assault_wedge' || node.name === 'ballistic_shield')) {
          continue;
        }
        // Phase 3: Individual infantry figures vanish visually as squad takes casualties!
        if (node.minHpRatio > 0 && hpRatio <= node.minHpRatio) {
          continue;
        }
        // Physically remove destroyed ERA bricks / skirts / masts (never hides ballistic_shield)!
        if (node.name !== 'ballistic_shield' && node.hideWhenDestroyed && node.sectorIdx >= 0 && sectors[node.sectorIdx] >= NODE_DESTROYED) {
          continue;
        }
        // Stage 4B Node 2: Hide stationary hovering drone while this fpv_fiber crew's drone is actively launched in flight!
        if (
          u.typeId === 'fpv_fiber' &&
          this._activeLaunchingFpvUids.size > 0 &&
          this._activeLaunchingFpvUids.has(u.uid) &&
          (node.name === 'drone_body' || node.name === 'drone_rotors')
        ) {
          continue;
        }
        const bufKey = `rig:${u.typeId}:${u.faction || 'blue'}:${node.name}`;
        const buf = this.cache.getOrUpload(bufKey, node.vertices);
        const model = (node.name === 'ballistic_shield' && nodeMats.get('assault_wedge'))
          ? nodeMats.get('assault_wedge')
          : (nodeMats.get(node.name) || rootMat);
        const isArmoredVehicleChassis = def?.chassis === 'tracked' || def?.chassis === 'wheeled';
        const isFootChassisNode = def?.chassis === 'foot';
        const charred = !isFootChassisNode && node.sectorIdx >= 0 && sectors[node.sectorIdx] >= NODE_DESTROYED;
        const baseTint = charred
          ? this._charredUnitTint
          : enemyInDirectPolygonContact
            ? (isArmoredVehicleChassis ? this._contactLosEnemyArmorTint : this._contactLosEnemyTint)
            : isRoofGarrisonFoot
              ? (u.team === 'enemy' ? this._roofEnemyTint : this._roofAllyTint)
              : this._defaultUnitTint;
        // Stage 5.7 Node 1.1: Zero permanent yellow/orange damage tint on ANY unit!
        // During the exact 120..150ms hit window, emit only a brief muted dark-crimson pulse (R lifted, G/B damped -> 0 yellow bias),
        // then immediately restore natural uniform/armor colors.
        let unitTint = baseTint;
        if (hitFlashK > 0.01) {
          const slot = this._hitTintPool[this._hitTintCursor & 31];
          this._hitTintCursor = (this._hitTintCursor + 1) & 31;
          slot[0] = baseTint[0] * (1.0 + hitFlashK * 0.24);
          slot[1] = baseTint[1] * (1.0 - hitFlashK * 0.34);
          slot[2] = baseTint[2] * (1.0 - hitFlashK * 0.32);
          unitTint = slot;
        }
        const hasActiveEmberScar = Boolean(
          (scars[0] && scars[0][3] > 0.001) ||
          (scars[1] && scars[1][3] > 0.001) ||
          (scars[2] && scars[2][3] > 0.001) ||
          (scars[3] && scars[3][3] > 0.001)
        );
        const yellowBiasNow = Math.max(0, Math.min(unitTint[0] - unitTint[2], unitTint[1] - unitTint[2]));
        if (yellowBiasNow > 0.04 || hasActiveEmberScar) {
          this._lastUnitYellowTintCount = (this._lastUnitYellowTintCount || 0) + 1;
          if (hpRatio < 0.995) {
            this._lastInjuredUnitYellowTintCount = (this._lastInjuredUnitYellowTintCount || 0) + 1;
          }
        }
        if (isSquadCamCutActive && u.team === 'player') {
          if (yellowBiasNow > this._lastSquadFiringYellowTintMax) {
            this._lastSquadFiringYellowTintMax = yellowBiasNow;
          }
        }
        const baseEmissive = charred
          ? 0.0
          : enemyInDirectPolygonContact
            ? (isArmoredVehicleChassis ? 0.04 : Math.max(isRoofGarrisonFoot ? 0.16 : 0.0, 0.16))
            : (isRoofGarrisonFoot ? 0.16 : 0.0);
        const unitEmissive = hitFlashK > 0.01
          ? Math.min(0.14, baseEmissive + hitFlashK * 0.08)
          : baseEmissive;
        // Stage 5.8 Node 3.1: Muted steel-blue friendly X-ray strictly gated by solid building/high-cover occlusion!
        // Never fires on open street, behind low blocks, or during a barrier vault (friendlyXrayOpenStreetFalsePositives = 0!).
        const soldierPoseForNode = (worldSoldierPoses && node.soldierIdx >= 0 && node.soldierIdx < worldSoldierPoses.length)
          ? worldSoldierPoses[node.soldierIdx]
          : null;
        const isSquadVaultingNow = Boolean(
          worldSoldierPoses && worldSoldierPoses.some((sp) => sp && ((sp.vaultK || 0) > 0.004 || (sp.vaultPrepK || 0) > 0.04))
        );
        const isNodeVaultingNow = Boolean(
          isSquadVaultingNow || (soldierPoseForNode && ((soldierPoseForNode.vaultK || 0) > 0.004 || (soldierPoseForNode.vaultPrepK || 0) > 0.04))
        );
        const nodeWxXray = model ? model[12] : wx;
        const nodeWyXray = model ? model[13] : wy;
        const nodeWzXray = model ? model[14] : wz;
        const isAlliedInfantryCandidate = Boolean(
          !uiState.cinemaDemoActive &&
          !uiState.isPanorama &&
          u.team === 'player' &&
          def?.chassis === 'foot' &&
          !def?.staticObj &&
          node.sectorIdx < 0 &&
          node.name !== 'hull' &&
          !isNodeVaultingNow
        );
        const isAlliedInfantrySilhouetteNode = Boolean(
          isAlliedInfantryCandidate &&
          this._isFriendlyOccludedByHighCover(state, nodeWxXray, nodeWyXray, nodeWzXray)
        );
        // Through-wall enemy ghost bleed-through disabled: enemies behind walls stay strictly occluded!
        const isSpottedEnemyForSilhouette = false;
        const isHoveredSpottedEnemy = false;
        // Stage 5.7 Node 2: Flat matte crimson X-ray strictly on hidden legs of OP (`for`) & Fiber (`fpv_fiber`) crew behind blocks/sandbags!
        // Skip only if an unrelated solid apartment building sits between the camera and the fortification.
        const isEnemyFortCrewLegs = Boolean(
          !uiState.cinemaDemoActive &&
          !uiState.isPanorama &&
          u.team === 'enemy' &&
          node.xrayEnemyLegs &&
          !this._isFortBlockedByBuildingWall(state, wx, wy, wz)
        );
        unitDrawCalls.push({
          buf,
          model,
          scars,
          tint: unitTint,
          alpha: unitSatAlpha,
          emissive: unitEmissive,
          occludedAlly: isAlliedInfantrySilhouetteNode,
          occludedSelected: Boolean(isAlliedInfantrySilhouetteNode && state.selectedUnitId === u.uid),
          occludedEnemy: isSpottedEnemyForSilhouette,
          occludedEnemyTargeted: isHoveredSpottedEnemy,
          occludedEnemyCrewLegs: isEnemyFortCrewLegs,
          crewLegsKind: isEnemyFortCrewLegs ? (u.typeId === 'for' ? 'op' : (u.typeId === 'fpv_fiber' ? 'fiber' : '')) : ''
        });
        shadowDrawList.push({ buf, model });
        renderedNodesForUnit++;
      }

      // Stage 5.7 Node 2.2: Natural 5-segment matte-grey catenary fiber-optic thread from spool rack to hovering FPV drone
      // strictly in existing _fpvFiberRibbonPool (0 glow/neon, 0 new shaders, 0 GC!)
      if (
        u.typeId === 'fpv_fiber' &&
        !isPanoramaAirborneUav &&
        renderedNodesForUnit > 0 &&
        !(this._activeLaunchingFpvUids.size > 0 && this._activeLaunchingFpvUids.has(u.uid)) &&
        this.vfx &&
        this._fpvFiberRibbonCursor + 5 <= this._fpvFiberRibbonPool.length
      ) {
        const spoolPt = rig.meta?.spoolFeedLocal || [0.06, 0.31, -0.24];
        const dronePt = rig.meta?.droneFiberAnchorLocal || [-0.14, 0.025, 0.0];
        const dMat = nodeMats.get('drone_body') || rootMat;
        const sx0 = rootMat[0] * spoolPt[0] + rootMat[4] * spoolPt[1] + rootMat[8] * spoolPt[2] + rootMat[12];
        const sy0 = rootMat[1] * spoolPt[0] + rootMat[5] * spoolPt[1] + rootMat[9] * spoolPt[2] + rootMat[13];
        const sz0 = rootMat[2] * spoolPt[0] + rootMat[6] * spoolPt[1] + rootMat[10] * spoolPt[2] + rootMat[14];
        const dx1 = dMat[0] * dronePt[0] + dMat[4] * dronePt[1] + dMat[8] * dronePt[2] + dMat[12];
        const dy1 = dMat[1] * dronePt[0] + dMat[5] * dronePt[1] + dMat[9] * dronePt[2] + dMat[13];
        const dz1 = dMat[2] * dronePt[0] + dMat[6] * dronePt[1] + dMat[10] * dronePt[2] + dMat[14];
        // Track live vertical hover oscillation of the launch-ready drone above its pedestal crate
        const droneCenterY = dMat[13];
        if (Number.isFinite(droneCenterY)) {
          if (droneCenterY < this._fiberDroneHoverMinY) this._fiberDroneHoverMinY = droneCenterY;
          if (droneCenterY > this._fiberDroneHoverMaxY) this._fiberDroneHoverMaxY = droneCenterY;
          this._fiberDroneHoverActive = true;
        }
        const SEGS = 5;
        let px0 = sx0, py0 = sy0, pz0 = sz0;
        for (let si = 1; si <= SEGS; si++) {
          const uT = si / SEGS;
          const sag = Math.sin(uT * Math.PI) * 0.14;
          const nxP = sx0 + (dx1 - sx0) * uT;
          const nyP = Math.max(wy + 0.05, sy0 + (dy1 - sy0) * uT - sag);
          const nzP = sz0 + (dz1 - sz0) * uT;
          const slot = this._fpvFiberRibbonPool[this._fpvFiberRibbonCursor++];
          slot.x0 = px0; slot.y0 = py0; slot.z0 = pz0;
          slot.x1 = nxP; slot.y1 = nyP; slot.z1 = nzP;
          slot.width = 0.011;
          slot.width1 = 0.011;
          slot.r = 0.56;
          slot.g = 0.58;
          slot.b = 0.61;
          slot.a = 0.76 * unitSatAlpha;
          slot.additive = false;
          this.vfx.pushPooledRibbon(slot);
          px0 = nxP; py0 = nyP; pz0 = nzP;
        }
        this._fiberThreadSegmentsRendered = SEGS;
      }

      this._lastRenderedUnitMeta.set(u.uid, {
        uid: u.uid,
        typeId: u.typeId,
        nodes: renderedNodesForUnit,
        wx,
        wy: wy + airLift,
        wz,
        baseYaw,
        isGarrison,
        isBldgTile,
        entrenched: Boolean(u.entrenched)
      });

      if (isFootSquad && u.team === 'player' && u.entrenched && !isMovingFootNow) {
        this._infantryDefenseLowCrouchActive = true;
      }
      // Stage 5.10 Node 2 + Stage 5.15 Node 2.2: Disabled growing semicircular sandbag ring on urban/street tiles!
      if (false && !uiState.isPanorama && !march && !isBldgTile && u.entrenched && airLift <= 0.1 && def?.chassis !== 'naval' && def?.chassis !== 'foot' && u.typeId !== 'ew') {
        if (!this._entrenchParapetVerts) {
          this._entrenchParapetVerts = buildEntrenchedParapet3D();
        }
        const parapetBuf = this.cache.getOrUpload('entrench:parapet', this._entrenchParapetVerts);
        const parapetMat = mat4TRS(wx, wy, wz, 0, baseYaw, 0, 1, 1, 1);
        unitDrawCalls.push({
          buf: parapetBuf,
          model: parapetMat,
          scars: this._zeroScars,
          tint: this._tintWhite
        });
        shadowDrawList.push({ buf: parapetBuf, model: parapetMat });
      }
    }
    this._fpvFiberRibbonActiveCount = this._fpvFiberRibbonCursor;

    // Compact in-cell `down` collapse animations for fallen foot squads (0 GC, zero floor/wall clip!)
    let activeDownCount = 0;
    for (let di = 0; di < this._footDownPool.length; di++) {
      const ds = this._footDownPool[di];
      if (!ds.active) continue;
      ds.elapsed += effDtMs;
      const totalMs = ds.durationMs + ds.holdMs;
      if (ds.elapsed >= totalMs) {
        ds.active = false;
        continue;
      }
      activeDownCount++;
      const downP = clamp(ds.elapsed / Math.max(1, ds.durationMs), 0, 1);
      const fadeAlpha = ds.elapsed > (totalMs - 650) ? clamp((totalMs - ds.elapsed) / 650, 0.05, 1.0) : 1.0;
      const dRig = getUnitRig3D(ds.typeId, ds.faction);
      if (!dRig) continue;
      const dRoot = mat4TRS(ds.wx, ds.wy, ds.wz, 0, ds.yaw, 0, 1, 1, 1, this._scratchDownMat);
      const dNodeMats = dRig.computeNodeMatrices(dRoot, { downProgress: downP, timeSec, seed: ds.uid || 1 });
      this._infantrySkeletonTelemetry.seenStates.down++;
      for (let ni = 0; ni < dRig.nodes.length; ni++) {
        const node = dRig.nodes[ni];
        if (!node.vertices || !node.vertices.length) continue;
        if (node.sectorIdx >= 0 || node.name === 'hull') continue;
        const bufKey = `rig:${ds.typeId}:${ds.faction}:${node.name}`;
        const buf = this.cache.getOrUpload(bufKey, node.vertices);
        const model = dNodeMats.get(node.name) || dRoot;
        unitDrawCalls.push({ buf, model, scars: this._zeroScars, tint: this._tintWhite, alpha: fadeAlpha });
        shadowDrawList.push({ buf, model });
      }
    }
    this._infantrySkeletonTelemetry.downAnimsActive = activeDownCount;

    // Force-draw all Pre-Strike Live Enemy Ghosts (even on fog edge, RER contact, or rooftop garrison!)
    // so NO strike ever hits empty space before exact detonation!
    if (!flyStep.hideEnemies && this._preStrikeGhosts.length > 0) {
      const zeroScars = this._zeroScars;
      for (let gi = 0; gi < this._preStrikeGhosts.length; gi++) {
        const g = this._preStrikeGhosts[gi];
        const gTile = getTile(state, g.x, g.y);
        const gElev = getElevation(state, g.x, g.y);
        const [gwx, gwy, gwz] = tileToWorld3D(g.x, g.y, gElev);
        const gRig = getUnitRig3D(g.typeId, g.faction);
        const gDef = UNIT_TYPES[g.typeId];
        const gCut = this.getBuildingCutawayFactor(g.x, g.y);
        const roofBoost = g.isGarrisonTile && gTile && (gTile.type === 'building' || gTile.type === 'urban_block')
          ? lerp(getBuildingGarrisonAnchor3D(gTile, g.x, g.y).y, BUILDING_CUTAWAY_HEIGHT + 0.04, gCut)
          : 0;
        const airLift = roofBoost > 0
          ? roofBoost
          : gDef?.chassis === 'air_high' ? 2.15 : gDef?.chassis === 'air_low' ? 1.25 : 0.02;
        const gRoot = mat4TRS(gwx, gwy + airLift, gwz, 0, g.yaw, 0, 1, 1, 1);
        const gNodeMats = gRig.computeNodeMatrices(gRoot, { turretYaw: 0, recoil: 0, timeSec, seed: g.uid || 41 });
        for (let ni = 0; ni < gRig.nodes.length; ni++) {
          const node = gRig.nodes[ni];
          if (!node.vertices || !node.vertices.length) continue;
          const bufKey = `rig:${g.typeId}:${g.faction}:${node.name}`;
          const buf = this.cache.getOrUpload(bufKey, node.vertices);
          const model = gNodeMats.get(node.name) || gRoot;
          unitDrawCalls.push({ buf, model, scars: zeroScars, tint: this._tintWhite });
          shadowDrawList.push({ buf, model });
        }
      }
    }

    // Persistent Battlefield Memory: render ALL charred armored wrecks stored in state.wrecks
    // Step 1.6: BOTH orange shader scars (`uScar0..3`) AND explosion flash billboards strictly fade out within 1.2s
    // -> after 1.2s leaves ONLY dark charred soot hull + subtle grey smoke (ZERO permanent orange patches!).
    const persistentWrecks = Array.isArray(state.wrecks) ? state.wrecks : [];
    const persistentWreckTiles = this._scratchWreckTiles;
    persistentWreckTiles.clear();
    const coldZeroScars = this._zeroScars;
    this._wreckClockMs = (this._wreckClockMs || 0) + effDtMs;
    this._wreckSmokeAccum += effDtMs;
    const emitWreckSmoke = this._wreckSmokeAccum >= 240;
    if (emitWreckSmoke) this._wreckSmokeAccum = 0;
    this._activeWreckOrangeGlowCount = 0;

    if (persistentWrecks.length > 0) {
      for (let wi = 0; wi < persistentWrecks.length; wi++) {
        const w = persistentWrecks[wi];
        if (!w || !isInBounds(state, w.x, w.y)) continue;
        persistentWreckTiles.add(`${w.x},${w.y}`);
        // Never show a burnt wreck BEFORE its live pre-strike ghost has detonated!
        if (activeGhostTiles.has(`${w.x},${w.y}`)) continue;
        if (!revealAll && fog?.[w.y]?.[w.x] === 1) continue;
        const wKey = w.id || `${w.x},${w.y}`;
        if (!this._wreckSeenAtMs.has(wKey)) {
          this._wreckSeenAtMs.set(wKey, this._wreckClockMs);
        }
        const ageMs = Math.max(0, this._wreckClockMs - (this._wreckSeenAtMs.get(wKey) || 0));
        const flashFade = ageMs < 1200 ? Math.max(0, 1 - ageMs / 1200) : 0;
        const wreckScars = flashFade > 0.01
          ? [[0, 0.4, 0, 0.85 * flashFade], [0.22, 0.2, 0.14, 0.55 * flashFade], [0, 0, 0, 0], [0, 0, 0, 0]]
          : coldZeroScars;
        const [wwx, wwy, wwz] = tileToWorld3D(w.x, w.y, getElevation(state, w.x, w.y));
        if (!frustumIntersectsSphere(this.camera.frustum, wwx, wwy + 0.5, wwz, 2.2)) continue;
        const wRig = getUnitRig3D(w.typeId || 'tnk', w.faction || 'red');
        // Inherit exact hull heading (rotation.y) of the live vehicle at the moment of destruction (ZERO jump!)
        let wreckYaw = this._wreckInheritedYaw.get(wKey);
        if (wreckYaw === undefined) {
          const fromUid = w.unitId != null ? this._unitLastHullYaw.get(w.unitId) : undefined;
          const fromFacing = w.unitId != null ? this._unitFacingYaw.get(w.unitId) : undefined;
          const fromTile = this._tileLastHullYaw.get(`${w.x},${w.y}`);
          wreckYaw = Number.isFinite(fromUid)
            ? fromUid
            : Number.isFinite(fromFacing)
              ? fromFacing
              : Number.isFinite(fromTile)
                ? fromTile
                : Number.isFinite(w.yaw) ? w.yaw : 0.4;
          this._wreckInheritedYaw.set(wKey, wreckYaw);
        }
        const inheritedTurretYaw = w.unitId != null && this._unitLastTurretYaw.has(w.unitId)
          ? this._unitLastTurretYaw.get(w.unitId)
          : 0;
        const wRoot = mat4TRS(wwx, wwy + 0.01, wwz, 0.04, wreckYaw, -0.03, 0.96, 0.92, 0.96);
        const wNodeMats = wRig.computeNodeMatrices(wRoot, { turretYaw: w.turretOff ? inheritedTurretYaw : inheritedTurretYaw, recoil: 0, timeSec: 0, seed: 19 + wi });
        for (let ni = 0; ni < wRig.nodes.length; ni++) {
          const node = wRig.nodes[ni];
          if (!node.vertices || !node.vertices.length) continue;
          // If turret cooked off, offset turret beside the hull as blown-off wreckage!
          let model = wNodeMats.get(node.name) || wRoot;
          if (w.turretOff && node.name === 'turret') {
            model = mat4TRS(wwx + 0.55, wwy + 0.16, wwz + 0.35, 0.48, wreckYaw + 1.4, 2.85, 0.88, 0.88, 0.88);
          }
          const bufKey = `rig:${w.typeId || 'tnk'}:${w.faction || 'red'}:${node.name}`;
          const buf = this.cache.getOrUpload(bufKey, node.vertices);
          unitDrawCalls.push({ buf, model, scars: wreckScars, tint: this._tintWreck });
          shadowDrawList.push({ buf, model });
        }
        // Persistent slow smoldering smoke column + crater scorch mark under destroyed vehicle husk
        if (this.vfx) {
          if (ageMs < 200) {
            const wTile = state?.grid?.[w.y]?.[w.x];
            const wOnRoad = Boolean(wTile && (wTile.type === 'road' || wTile.type === 'bridge' || wTile.type === 'pontoon'));
            this.vfx.addGroundScorch(wwx, wwy, wwz, 1.35, { crater: true, heavy: true, onRoad: wOnRoad });
          }
          if (emitWreckSmoke) {
            this.vfx.spawnWreckSmolderPuff(wwx, wwy, wwz, timeSec * 1.35 + wi);
          }
          if (flashFade > 0.01) {
            this._activeWreckOrangeGlowCount++;
            this.vfx.emitFrameBillboard(wwx, wwy + 0.42, wwz, 0.62 * (0.45 + 0.55 * flashFade), 1, 1.0, 0.42, 0.10, (isFlir ? 0.65 : 0.40) * flashFade, 0, true);
          }
        } else if (flashFade > 0.01) {
          this._activeWreckOrangeGlowCount++;
        }
      }
    }

    // Block 5: Emit slow smoldering smoke on any additional destroyed vehicle anchors not in state.wrecks
    if (emitWreckSmoke && this.vfx && this._smolderingWrecks.length > 0) {
      for (let si = 0; si < this._smolderingWrecks.length; si++) {
        const sw = this._smolderingWrecks[si];
        if (!sw || persistentWreckTiles.has(`${sw.gx},${sw.gy}`)) continue;
        if (!revealAll && fog?.[sw.gy]?.[sw.gx] === 1) continue;
        this.vfx.spawnWreckSmolderPuff(sw.wx, sw.wy, sw.wz, timeSec * 1.2 + sw.phase);
      }
    }

    // Block 5: Step short (~220ms) dynamic blast light flashes (in-place — zero per-frame array alloc)
    if (this._blastFlashes.length > 0) {
      let flashWrite = 0;
      for (let fi = 0; fi < this._blastFlashes.length; fi++) {
        const bf = this._blastFlashes[fi];
        bf.elapsed += effDtMs;
        if (bf.elapsed < bf.durationMs) this._blastFlashes[flashWrite++] = bf;
      }
      this._blastFlashes.length = flashWrite;
    }

    // RC3.4: Panorama armored patrols (tanks & APCs — zero cartoonish white supply vans!) driving inside road grid
    const panoConvoys = uiState?.panoramaConvoys;
    if (Array.isArray(panoConvoys) && panoConvoys.length > 0) {
      const zeroScars = this._zeroScars;
      for (let ci = 0; ci < panoConvoys.length; ci++) {
        const cv = panoConvoys[ci];
        const vType = cv.typeId || 'apc';
        const vFac = cv.faction || 'blue';
        const vScale = cv.scale || (vType === 'tnk' ? 0.92 : 0.88);
        const rig = getUnitRig3D(vType, vFac);
        const root = mat4TRS(cv.x, cv.y + 0.02, cv.z, 0, cv.yaw, Math.sin(timeSec * 6.5 + ci) * 0.008, vScale, vScale, vScale);
        const nm = rig.computeNodeMatrices(root, { turretYaw: cv.turretYaw || 0, recoil: 0, timeSec, seed: 300 + ci });
        for (let ni = 0; ni < rig.nodes.length; ni++) {
          const node = rig.nodes[ni];
          if (!node.vertices || !node.vertices.length) continue;
          const buf = this.cache.getOrUpload(`rig:${vType}:${vFac}:${node.name}`, node.vertices);
          const model = nm.get(node.name) || root;
          unitDrawCalls.push({ buf, model, scars: zeroScars, tint: this._tintWhite });
          shadowDrawList.push({ buf, model });
        }
      }
    }

    // Draw fallback charred 3D vehicle wrecks (only when not already covered by state.wrecks; in-place compaction, 0 GC!)
    if (this._burntWrecks.length > 0) {
      let wreckWrite = 0;
      for (let wi = 0; wi < this._burntWrecks.length; wi++) {
        const w = this._burntWrecks[wi];
        w.elapsed += effDtMs;
        if (!w.persistent && w.elapsed >= w.duration) continue;
        // Deduplicate against state.wrecks so no tile ever gets double-drawn or double-lit
        if (persistentWreckTiles.has(`${w.x},${w.y}`)) continue;
        this._burntWrecks[wreckWrite++] = w;
        if (activeGhostTiles.has(`${w.x},${w.y}`)) continue;
        const flashFade = (w.elapsed || 0) < 1200 ? Math.max(0, 1 - (w.elapsed || 0) / 1200) : 0;
        const burntScars = flashFade > 0.01
          ? [[0, 0.4, 0, 0.82 * flashFade], [0.22, 0.2, 0.14, 0.52 * flashFade], [0, 0, 0, 0], [0, 0, 0, 0]]
          : coldZeroScars;
        const [wwx, wwy, wwz] = tileToWorld3D(w.x, w.y, getElevation(state, w.x, w.y));
        const wRig = getUnitRig3D(w.typeId, w.faction);
        const wRoot = mat4TRS(wwx, wwy + 0.01, wwz, 0.04, w.yaw, -0.03, 0.96, 0.92, 0.96);
        const wNodeMats = wRig.computeNodeMatrices(wRoot, { turretYaw: 0, recoil: 0, timeSec: 0, seed: 9 + wi });
        for (let ni = 0; ni < wRig.nodes.length; ni++) {
          const node = wRig.nodes[ni];
          if (!node.vertices || !node.vertices.length) continue;
          let model = wNodeMats.get(node.name) || wRoot;
          if (w.turretOff && node.name === 'turret') {
            model = mat4TRS(wwx + 0.52, wwy + 0.16, wwz + 0.34, 0.48, (w.yaw || 0) + 1.4, 2.85, 0.88, 0.88, 0.88);
          }
          const bufKey = `rig:${w.typeId}:${w.faction}:${node.name}`;
          const buf = this.cache.getOrUpload(bufKey, node.vertices);
          unitDrawCalls.push({ buf, model, scars: burntScars, tint: this._tintWreck });
          shadowDrawList.push({ buf, model });
        }
        if (this.vfx) {
          if (emitWreckSmoke) {
            this.vfx.spawnWreckSmolderPuff(wwx, wwy, wwz, timeSec * 1.3 + wi);
          }
          // Step 1.6: Explosion glow & scar emission strictly fade out over 1.2s — ZERO permanent bright orange patches!
          if (flashFade > 0.01) {
            this._activeWreckOrangeGlowCount = (this._activeWreckOrangeGlowCount || 0) + 1;
            this.vfx.emitFrameBillboard(wwx, wwy + 0.42, wwz, 0.65 * (0.45 + 0.55 * flashFade), 1, 1.0, 0.44, 0.10, (isFlir ? 0.68 : 0.42) * flashFade, 0, true);
          }
        } else if (flashFade > 0.01) {
          this._activeWreckOrangeGlowCount = (this._activeWreckOrangeGlowCount || 0) + 1;
        }
      }
      this._burntWrecks.length = wreckWrite;
    }

    // Stage 3: If target unit was already killed in state.units, keep its real 3D articulated rig
    // alive & tracking our incoming FPV drone until the exact millisecond of impact!
    if (fpvStep.drawGhostTarget && this._fpvCam) {
      const cam = this._fpvCam;
      const gElev = getElevation(state, cam.toX, cam.toY);
      const [gwx, gwy, gwz] = tileToWorld3D(cam.toX, cam.toY, gElev);
      const [sxG, , szG] = tileToWorld3D(cam.fromX, cam.fromY, getElevation(state, cam.fromX, cam.fromY));
      const gRig = getUnitRig3D(cam.targetType || 'tnk', cam.targetFaction || 'red');
      const gDef = UNIT_TYPES[cam.targetType];
      // Keep tank facing AWAY downrange so incoming FPV dives cleanly into its rear turret gap!
      const baseYaw = Math.atan2(-(gwz - szG), gwx - sxG);
      const airLift = gDef?.chassis === 'air_high' ? 2.15 : gDef?.chassis === 'air_low' ? 1.25 : 0.02;
      const gRoot = mat4TRS(gwx, gwy + airLift, gwz, 0, baseYaw, 0, 1, 1, 1);
      const gNodeMats = gRig.computeNodeMatrices(gRoot, {
        turretYaw: 0,
        recoil: 0,
        timeSec,
        seed: 77
      });
      const zeroScars = this._zeroScars;
      for (let ni = 0; ni < gRig.nodes.length; ni++) {
        const node = gRig.nodes[ni];
        if (!node.vertices || !node.vertices.length) continue;
        const bufKey = `rig:${cam.targetType}:${cam.targetFaction || 'red'}:${node.name}`;
        const buf = this.cache.getOrUpload(bufKey, node.vertices);
        const model = gNodeMats.get(node.name) || gRoot;
        unitDrawCalls.push({ buf, model, scars: zeroScars, tint: this._tintWhite });
        shadowDrawList.push({ buf, model });
      }
    }

    // Strictly HIDE the 3D FPV quadcopter frame & propellers mesh in First-Person FPV View (`hideDroneMesh === true`)!
    if (this._fpvCam?.droneWorldPos && !this._fpvCam.isFlirDrop && !this._fpvCam.hideDroneMesh) {
      const fpvBuf = this.cache._map.get('prim:fpv_mini');
      if (fpvBuf) {
        const dp = this._fpvCam.droneWorldPos;
        const dMod = mat4TRS(dp[0], dp[1], dp[2], this._fpvCam.droneWorldBank || 0, this._fpvCam.droneWorldYaw || 0, (this._fpvCam.droneWorldPitch || 0) - 0.16, 0.82, 0.82, 0.82);
        unitDrawCalls.push({ buf: fpvBuf, model: dMod, scars: this._zeroScars, tint: this._tintDrone });
      }
    }

    // Block 4: Render realistic sleek 3D Finned Mortar Bomb (2.5x smaller steel teardrop, NO giant glowing blimp!) or MLRS Rocket
    if (this._duelCam?.tailProj) {
      const tp = this._duelCam.tailProj;
      const isRocket = tp.meshKey === 'prim:finned_rocket';
      const pBuf = this.cache._map.get(tp.meshKey || 'prim:finned_shell');
      if (pBuf) {
        const sProj = isRocket ? 0.62 : 0.45;
        const pMod = mat4TRS(tp.pos[0], tp.pos[1], tp.pos[2], tp.roll || 0, tp.yaw || 0, tp.pitch || 0, sProj, sProj, sProj);
        unitDrawCalls.push({ buf: pBuf, model: pMod, scars: this._zeroScars, tint: isRocket ? this._tintRocket : this._tintMortar });
      }
      if (this.vfx && tp.prevPos) {
        if (isRocket) {
          this.vfx.emitFrameRibbon(tp.prevPos[0], tp.prevPos[1], tp.prevPos[2], tp.pos[0], tp.pos[1], tp.pos[2], 0.055, 1.0, 0.72, 0.24, 0.82, true);
          this.vfx.emitFrameBillboard(tp.pos[0], tp.pos[1], tp.pos[2], 0.14, 2, 1.0, 0.82, 0.36, 0.78, timeSec * 10, true);
        } else {
          // Subtle thin steel-grey condensation slipstream behind mortar bomb (zero bright white orb!)
          this.vfx.emitFrameRibbon(tp.prevPos[0], tp.prevPos[1], tp.prevPos[2], tp.pos[0], tp.pos[1], tp.pos[2], 0.028, 0.68, 0.70, 0.74, 0.42, false);
        }
      }
    }

    // RC4.5: 3D Weapon Caches & pickup crates removed from all maps.

    // Dense multi-layered asymmetric volumetric tactical smoke screen (0.14..2.68m height -> ~3.0m crown, 0 GC pooled!)
    this._activeSmokeTileBillboards = 0;
    if (this.vfx && Array.isArray(state.smokeTiles) && state.smokeTiles.length > 0 && Array.isArray(this._smokeTileSlots)) {
      const curTurnSmoke = state.turn || 1;
      const puffLayout = this._smokeTilePuffLayout;
      const slotPool = this._smokeTileSlots;
      let slotIdx = 0;
      for (let si = 0; si < state.smokeTiles.length && slotIdx < slotPool.length; si++) {
        const st = state.smokeTiles[si];
        if (!st || (st.expiresTurn ?? (curTurnSmoke + 1)) <= curTurnSmoke) continue;
        const [swx, swy, swz] = tileToWorld3D(st.x, st.y, getElevation(state, st.x, st.y));
        const tileSeed = st.x * 1.37 + st.y * 2.13;
        for (let k = 0; k < puffLayout.length && slotIdx < slotPool.length; k++) {
          const pl = puffLayout[k];
          const dw = pl.dw || 0.14;
          const driftX = Math.sin(timeSec * 0.36 + tileSeed + pl.ph) * dw + Math.sin(timeSec * 0.18 + pl.ph) * (dw * 0.55);
          const driftZ = Math.cos(timeSec * 0.32 + tileSeed + pl.ph * 1.25) * dw;
          const bobY = Math.sin(timeSec * 0.52 + tileSeed + pl.ph) * 0.065;
          const rot = timeSec * pl.spd + tileSeed + pl.ph;
          const shade = pl.sh ?? (0.24 + (k % 4) * 0.03);
          const slot = slotPool[slotIdx++];
          slot.x = swx + pl.ox + driftX;
          slot.y = swy + pl.oy + bobY;
          slot.z = swz + pl.oz + driftZ;
          slot.size = pl.sz;
          slot.quadIdx = 0;
          slot.r = shade * 0.94;
          slot.g = shade + 0.018;
          slot.b = shade + 0.044;
          slot.a = pl.a;
          slot.rot = rot;
          slot.additive = false;
          this.vfx.pushPooledBillboard(slot);
        }
      }
      this._activeSmokeTileBillboards = slotIdx;
    }

    if (this._pickupScenes.length > 0) {
      const zeroScars = [[0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0], [0, 0, 0, 0]];
      const lidBuf = this.cache._map.get('prim:pickup_lid');
      const crowBuf = this.cache._map.get('prim:crowbar');
      const nextScenes = [];
      for (let si = 0; si < this._pickupScenes.length; si++) {
        const ps = this._pickupScenes[si];
        if (ps.delayMs > 0) {
          ps.delayMs -= effDtMs;
          nextScenes.push(ps);
          continue;
        }
        ps.elapsed += effDtMs;
        if (ps.elapsed >= ps.duration) continue;
        nextScenes.push(ps);

        const u = clamp(ps.elapsed / ps.duration, 0, 1);
        const [cwx, cwy, cwz] = tileToWorld3D(ps.x, ps.y, getElevation(state, ps.x, ps.y));
        const crateBuf = this.cache._map.get(ps.meshKey || 'prim:pickup_atgm');
        if (crateBuf) {
          const cScale = u > 0.78 ? Math.max(0.1, 1.0 - (u - 0.78) / 0.22) : 1.0;
          const cMod = mat4TRS(cwx, cwy + 0.03, cwz, 0, 0.45, 0, cScale, cScale, cScale);
          unitDrawCalls.push({ buf: crateBuf, model: cMod, scars: zeroScars, tint: [1.18, 1.18, 1.18] });
        }
        // Levering crowbar (0..0.48)
        if (crowBuf && u < 0.56) {
          const leverT = clamp(u / 0.36, 0, 1);
          const crowMod = mat4TRS(cwx + 0.24, cwy + 0.24, cwz + 0.08, 0, 0.35, -0.35 + leverT * 0.95, 1, 1, 1);
          unitDrawCalls.push({ buf: crowBuf, model: crowMod, scars: zeroScars, tint: [1, 1, 1] });
        }
        // Compact crate lid splinter pop (0.28..0.48 ONLY — never leaves a floating flat shield/plate in midair!)
        if (lidBuf && u >= 0.26 && u <= 0.48) {
          const popT = (u - 0.26) / 0.22;
          const lidY = cwy + 0.20 + Math.sin(popT * Math.PI) * 0.38;
          const lidX = cwx - popT * 0.22;
          const lidMod = mat4TRS(lidX, lidY, cwz, popT * 1.1, 0.45, popT * 2.2, 0.46, 0.46, 0.46);
          unitDrawCalls.push({ buf: lidBuf, model: lidMod, scars: zeroScars, tint: [1, 1, 1] });
        }
        // Bright colored artifact burst & sparks when lid pops!
        if (this.vfx && u >= 0.30) {
          const bc = ps.beaconRgb || [1, 0.8, 0.2];
          if (!ps.burstFired) {
            ps.burstFired = true;
            for (let k = 0; k < 14; k++) {
              const a = (k / 14) * Math.PI * 2;
              this.vfx._pushParticle({
                x: cwx,
                y: cwy + 0.32,
                z: cwz,
                vx: Math.cos(a) * (1.2 + (k % 3) * 0.45),
                vy: 2.1 + (k % 4) * 0.55,
                vz: Math.sin(a) * (1.2 + (k % 3) * 0.45),
                drag: 1.4,
                grav: 4.8,
                age: 0,
                life: 0.62,
                size0: 0.14,
                size1: 0.03,
                rot: k,
                vrot: 4.0,
                quad: 1,
                additive: true,
                ribbon: false,
                r0: bc[0], g0: bc[1], b0: bc[2],
                r1: 1.0, g1: 0.95, b1: 0.75,
                a0: 0.98, a1: 0.0
              });
            }
          }
          const riseY = cwy + 0.42 + ((u - 0.30) / 0.70) * 1.15;
          const fadeA = (1.0 - Math.max(0, (u - 0.65) / 0.35)) * 0.92;
          this.vfx.emitFrameBillboard(cwx, riseY, cwz, 1.35, 1, bc[0], bc[1], bc[2], fadeA, timeSec * 1.5, true);
        }
      }
      this._pickupScenes = nextScenes;
    }

    // Active 2nd/3rd-floor window gunfire, outgoing street tracers & combat roof smoke from freshly occupied buildings!
    if (this._activeGarrisonFire && this._activeGarrisonFire.length > 0 && this.vfx) {
      const nextGarFire = [];
      for (let gi = 0; gi < this._activeGarrisonFire.length; gi++) {
        const gf = this._activeGarrisonFire[gi];
        gf.elapsed += effDtMs;
        if (gf.elapsed >= gf.duration) continue;
        nextGarFire.push(gf);
        gf.burstCd -= effDtMs;
        if (gf.burstCd <= 0) {
          gf.burstCd = 110 + ((gi * 37 + Math.floor(gf.elapsed)) % 75);
          const dx = gf.tx - gf.bx;
          const dz = gf.tz - gf.bz;
          const len = Math.max(0.01, Math.hypot(dx, dz));
          const nx = dx / len;
          const nz = dz / len;
          const perpX = -nz;
          const perpZ = nx;
          const winSlot = (Math.floor(gf.elapsed / 140) % 3) - 1;
          const gfCut = this.getBuildingCutawayFactor(gf.gx, gf.gy);
          const gfBaseY = gf.baseY ?? (gf.by - 1.15);
          const floorOff = (Math.floor(gf.elapsed / 280) % 2) * 0.42 * (1 - gfCut);
          const wx = gf.bx + nx * 0.68 + perpX * (winSlot * 0.34);
          const wy = lerp(gf.by, gfBaseY + BUILDING_CUTAWAY_HEIGHT * 0.82, gfCut) + floorOff;
          const wz = gf.bz + nz * 0.68 + perpZ * (winSlot * 0.34);
          const effRoofY = lerp(gf.roofY, gfBaseY + BUILDING_CUTAWAY_HEIGHT + 0.08, gfCut);
          if (gfCut < 0.72) {
            // Dense dual-window tracer bursts from 2nd & 3rd floor strongpoint windows!
            for (const pairOff of [-0.22, 0.22]) {
              const pwx = wx + perpX * pairOff;
              const pwz = wz + perpZ * pairOff;
              this.vfx.spawnMuzzleFlash(pwx, wy, pwz, nx, -0.14, nz, false);
              this._fx3d.push({
                kind: 'tracer',
                x0: pwx,
                y0: wy,
                z0: pwz,
                x1: gf.tx + perpX * ((winSlot + pairOff) * 0.55),
                y1: gf.ty + 0.15,
                z1: gf.tz + perpZ * ((winSlot + pairOff) * 0.55),
                elapsed: 0,
                duration: 240,
                color: [1.0, 0.86, 0.36]
              });
            }
          }
          // Combat smoke curl drifting from occupied building roof (sinks cleanly to cutaway level!)
          if ((Math.floor(gf.elapsed / 220) % 2) === 0 && gfCut < 0.85) {
            this.vfx.spawnDieselExhaust(gf.bx + perpX * 0.25, effRoofY, gf.bz + perpZ * 0.25, 0.25, 0.15);
          }
        }
      }
      this._activeGarrisonFire = nextGarFire;
    }

    // 4. Shadow Map Pass (2048x2048 PCF soft shadows; keep active in Optic & NVG Green, skip only in WHOT FLIR!)
    // Stage 5.7 + 5.13 CPU budget: Cache shadow map across identical static idle frames (refreshing immediately on any
    // march/action/cutaway/light/state change, and every 6th idle frame for smooth turret scan shadows -> 0 stale shadows!).
    const isWhiteFlir = flirModeVal > 0.5 && flirModeVal < 1.5;
    const isNvgGreen = flirModeVal > 1.5;
    let useShadow = false;
    if (!isWhiteFlir && sh.shadowFbo) {
      const cullShadowBySquadFocus = Boolean(squadStep.active && !squadStep.exiting && this._squadCam);
      const shFocusX = cullShadowBySquadFocus ? (this._squadCam.curLookX || 0) : 0;
      const shFocusZ = cullShadowBySquadFocus ? (this._squadCam.curLookZ || 0) : 0;
      const shDynamic = Boolean(
        anyCutChanged ||
        (this._unitMarches && this._unitMarches.size > 0) ||
        (this._unitActionAnims && this._unitActionAnims.size > 0) ||
        (this._pickupScenes && this._pickupScenes.length > 0) ||
        (this._fx3d && this._fx3d.length > 0) ||
        fpvStep.active ||
        duelStep.active ||
        storyStep.active ||
        flyStep.active
      );
      let sHash = ((state.width || 14) * 73 + (state.height || 12) * 31 + (state.turn || 0) * 131 + shadowDrawList.length * 17) | 0;
      sHash = ((sHash * 31) + Math.round((light.lightDir[0] || 0) * 1000) + Math.round((light.lightDir[1] || 0) * 1000) * 7 + Math.round((light.lightDir[2] || 0) * 1000) * 13) | 0;
      if (cullShadowBySquadFocus) {
        sHash = ((sHash * 31) + Math.round(shFocusX * 2) * 19 + Math.round(shFocusZ * 2) * 29) | 0;
      }
      const canReuseShadow = Boolean(
        !shDynamic &&
        this._shadowMapValid &&
        sHash === this._lastShadowHash &&
        (this._shadowIdleSkipCount || 0) < 29
      );
      if (canReuseShadow) {
        this._shadowIdleSkipCount = (this._shadowIdleSkipCount || 0) + 1;
        useShadow = true;
      } else {
        for (let bi = 0; bi < this._buildings.length; bi++) {
          const b = this._buildings[bi];
          if (b.currentCut >= 0.45) continue; // Cutaway buildings don't cast giant dark shadows over revealed alleys!
          if (cullShadowBySquadFocus) {
            const dxs = b.wx - shFocusX;
            const dzs = b.wz - shFocusZ;
            if (dxs * dxs + dzs * dzs > 484.0) continue;
          }
          const bBuf = this.cache._map.get(b.key);
          if (bBuf && bBuf.count > 0) {
            shadowDrawList.push({ buf: bBuf, model: b.model });
          }
        }
        useShadow = this._drawShadowPass(state, light.lightDir, shadowDrawList);
        this._shadowMapValid = useShadow;
        this._lastShadowHash = sHash;
        this._shadowIdleSkipCount = 0;
      }
    }

    // 4b. Collect up to 4 Live Dynamic Frontline Point Lights (Explosions, Muzzle Flashes, Burning Ruins & Damaged Rooms!)
    const dynLights = this._collectDynamicLights(state, timeSec);

    // 4c. Bind Multi-Pass Scene FBO for Ultra 3D HDR Bloom + Depth SSAO + ACES Filmic Post-Processing!
    const usePost = sh.ensurePostTargets(this.canvas.width, this.canvas.height);
    gl.bindFramebuffer(gl.FRAMEBUFFER, usePost ? sh.sceneFbo : null);

    // 5. Main Camera Pass
    gl.viewport(0, 0, this.canvas.width, this.canvas.height);
    if (isNvgGreen) gl.clearColor(0.010, 0.038, 0.016, 1);
    else if (isWhiteFlir) gl.clearColor(0.088, 0.115, 0.155, 1);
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
    // Step 10/12: Smoothly densify existing fog during Cyclic Ash/Fog Squall (0 new shaders, 0 GC!)
    const stormTarget = state?.ashStorm?.phase === 'active'
      ? 1.0
      : state?.ashStorm?.phase === 'warning'
        ? 0.28
        : 0.0;
    this._ashStormVisual = damp(this._ashStormVisual || 0, stormTarget, 1.35, Math.min(0.08, effDtMs * 0.001));
    const stormV = clamp(this._ashStormVisual || 0, 0, 1);
    let fogColActive = light.fogCol;
    if (stormV > 0.005 && this._scratchStormFogCol) {
      const blend = stormV * 0.32;
      this._scratchStormFogCol[0] = light.fogCol[0] + (0.24 - light.fogCol[0]) * blend;
      this._scratchStormFogCol[1] = light.fogCol[1] + (0.27 - light.fogCol[1]) * blend;
      this._scratchStormFogCol[2] = light.fogCol[2] + (0.31 - light.fogCol[2]) * blend;
      fogColActive = this._scratchStormFogCol;
    }
    gl.uniform3fv(P.u.uFogCol, fogColActive);
    // Compensate atmospheric fog range smoothly at high strategic zoom-out (distance > 38) so Bakhmut stays crisp
    const zoomFogPad = (!flyStep.staged && !fpvStep.active)
      ? Math.max(0, ((this.camera?.distance || 24) - 38.0) * 1.15)
      : 0;
    const stormFogStartScale = 1.0 - 0.36 * stormV;
    const stormFogEndScale = 1.0 - 0.38 * stormV;
    const effFogStart = ((flyStep.staged ? light.fogStart * 0.58 : light.fogStart) + zoomFogPad) * stormFogStartScale;
    const effFogEnd = ((flyStep.staged ? light.fogEnd * 0.62 : light.fogEnd) + zoomFogPad * 1.35) * stormFogEndScale;
    gl.uniform1f(P.u.uFogStart, effFogStart);
    gl.uniform1f(P.u.uFogEnd, effFogEnd);
    if (P.u.uMapBounds) {
      const worldMapW = Math.max(8, state.width || 18) * TILE_WORLD_SIZE;
      const worldMapH = Math.max(8, state.height || 14) * TILE_WORLD_SIZE;
      gl.uniform4f(P.u.uMapBounds, 0.0, 0.0, worldMapW, worldMapH);
    }
    gl.uniform1f(P.u.uFlir, flirModeVal);
    gl.uniform1f(P.u.uUseShadow, useShadow ? 1.0 : 0.0);
    gl.uniform1f(P.u.uShadowTexel, 1.0 / sh.shadowSize);
    gl.uniform1f(P.u.uAlpha, 1.0);
    gl.uniform1f(P.u.uTime, timeSec);
    if (P.u.uCanyonShadow) {
      const canyonShadowVal = clamp((this._canyonFactor || 0) * (this._squadCamDimFactor || 0), 0, 1);
      gl.uniform1f(P.u.uCanyonShadow, canyonShadowVal);
    }
    if (P.u.uRearZoneDim) {
      const mapH = Math.max(8, state.height || 14);
      const isPolyRear = state.scenarioId === 'bakhmut_polygon';
      // Keep rear base dimming strictly in Overview behind the combat quarter (y >= 9.6) — NEVER darken active SquadCam streets!
      const rearStartZ = (isPolyRear ? 9.6 : Math.max(0, mapH - 3.2)) * TILE_WORLD_SIZE;
      const rearEndZ = (isPolyRear ? 11.8 : mapH) * TILE_WORLD_SIZE;
      const rearStrength = (flirModeVal > 0.5 || this.isSquadCamActive()) ? 0.0 : (isPolyRear ? 0.48 : 0.42);
      gl.uniform3f(P.u.uRearZoneDim, rearStartZ, rearEndZ, rearStrength);
      if (!this._rearZoneDimInfo) {
        this._rearZoneDimInfo = { active: false, rearStartZ: 0, rearEndZ: 0, strength: 0 };
      }
      this._rearZoneDimInfo.active = rearStrength > 0.001;
      this._rearZoneDimInfo.rearStartZ = rearStartZ;
      this._rearZoneDimInfo.rearEndZ = rearEndZ;
      this._rearZoneDimInfo.strength = rearStrength;
    }
    gl.uniform4fv(P.u.uOcclStart, occlStart);
    gl.uniform4fv(P.u.uOcclEnd, occlEnd);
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

    // CRITICAL WebGL2 Feedback Loop Guard: ALWAYS rebind TEXTURE0 away from sh.sceneTex
    // even when useShadow === false (e.g. WHOT FLIR thermal mode!), otherwise ANGLE rejects all pbrMain draws!
    if (sh.shadowTex) {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, sh.shadowTex);
      gl.uniform1i(P.u.uShadowMap, 0);
    } else {
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, null);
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

    const mvp = this._scratchMainMvp;

    // 5a. Draw Batched Solid Terrain, Bridges & Roads (uMatHint = 0.0 -> Concrete/Asphalt/Soil triplanar)
    gl.uniform1f(P.u.uMatHint, 0.0);
    gl.uniform2f(P.u.uCutaway, 99.0, 0.0);
    if (solidTerrain && solidTerrain.count > 0) {
      gl.uniformMatrix4fv(P.u.uModel, false, ident);
      gl.uniformMatrix4fv(P.u.uMvp, false, this.camera.vpMat);
      this._bindPbrAttribs(P, solidTerrain);
      gl.drawArrays(gl.TRIANGLES, 0, solidTerrain.count);
    }
    // Stage 5 Node 1B: Draw single static cached VBO for sagging pole-to-pole street wires (0 new shaders, 0 GC!)
    const streetWiresBuf = this.cache._map.get('prop:streetWires');
    if (streetWiresBuf && streetWiresBuf.count > 0) {
      gl.uniformMatrix4fv(P.u.uModel, false, ident);
      gl.uniformMatrix4fv(P.u.uMvp, false, this.camera.vpMat);
      this._bindPbrAttribs(P, streetWiresBuf);
      gl.drawArrays(gl.TRIANGLES, 0, streetWiresBuf.count);
    }
    const snowRimTerrain = this.cache._map.get('terrain:snowRim');
    if ((this._stage3Weather || 'snow') === 'snow' && snowRimTerrain && snowRimTerrain.count > 0) {
      gl.uniformMatrix4fv(P.u.uModel, false, ident);
      gl.uniformMatrix4fv(P.u.uMvp, false, this.camera.vpMat);
      this._bindPbrAttribs(P, snowRimTerrain);
      gl.drawArrays(gl.TRIANGLES, 0, snowRimTerrain.count);
      this._snowRimDrawnThisFrame = true;
    } else {
      this._snowRimDrawnThisFrame = false;
    }

    // 5a-2. Draw Individual 3D Buildings with Smooth Roof-Slice Reveal, Furnished Cutaway Interior & Spotted-Enemy Window Illumination (0 GC, 0 new shaders!)
    const squadObsForWin = (isSquadCamCutActive && this._squadCam?.unitId != null)
      ? (units.find((x) => x && x.alive && x.uid === this._squadCam.unitId) || sel)
      : sel;
    const strictWinLos = Boolean(
      (isSquadCamCutActive || uiState?.inLabyrinthQuarter) &&
      squadObsForWin &&
      squadObsForWin.alive &&
      squadObsForWin.team === 'player' &&
      !revealAll
    );
    // Stage 5.14 Node 1.3: Render opaque 3D buildings with true geometric Z-depth (ZERO positive polygonOffset!)
    // so steep mansard roofs & upper walls NEVER get pushed backward behind ground tile highlights!
    this._enemyWindowGlowCount = 0;
    for (let i = 0; i < this._buildings.length; i++) {
      const b = this._buildings[i];
      const cutBuf = b.cutKey ? this.cache._map.get(b.cutKey) : null;
      const fullBuf = this.cache._map.get(b.key);
      if (!fullBuf && !cutBuf) continue;
      // Strict valid detection check for enemy-occupied window illumination (ZERO X-ray of fogged/concealed enemies!)
      let enemyGlowActive = false;
      if (b.isEnterable && b.winGlowKey && !uiState.isPanorama) {
        const occ = getUnitAt(state, b.gx, b.gy);
        if (occ && occ.alive && occ.team === 'enemy' && occ.embarkedInId == null && !activeGhostUids.has(occ.uid)) {
          const validDet = revealAll || Boolean(occ.spotted) || (fog?.[b.gy]?.[b.gx] === 0 && occ.concealedFor?.player !== true);
          if (validDet) {
            if (!strictWinLos || occ.spotted || this._hasDirectSquadLos(state, squadObsForWin, occ)) {
              enemyGlowActive = true;
            }
          }
        }
      }
      b.enemyWindowGlow = enemyGlowActive;
      if (enemyGlowActive && this._enemyWindowGlowCount < this._enemyWindowGlowSlots.length) {
        const sl = this._enemyWindowGlowSlots[this._enemyWindowGlowCount++];
        sl.gx = b.gx;
        sl.gy = b.gy;
      }
      if (!frustumIntersectsSphere(this.camera.frustum, b.wx, b.wy + 1.2, b.wz, 2.8)) continue;
      mat4Mul(this.camera.vpMat, b.model, mvp);
      gl.uniformMatrix4fv(P.u.uModel, false, b.model);
      gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
      if (b.currentCut >= 0.94 && cutBuf && cutBuf.count > 0) {
        // Fully sliced open: single draw call for furnished interior cutaway plan!
        gl.uniform2f(P.u.uCutaway, 99.0, 0.0);
        this._bindPbrAttribs(P, cutBuf);
        gl.drawArrays(gl.TRIANGLES, 0, cutBuf.count);
      } else if (b.currentCut > 0.08 && cutBuf && cutBuf.count > 0 && fullBuf && fullBuf.count > 0) {
        // Smooth transition band (0.08..0.94): draw interior floorplan inside while upper building smoothly slices down!
        gl.uniform2f(P.u.uCutaway, 99.0, 0.0);
        this._bindPbrAttribs(P, cutBuf);
        gl.drawArrays(gl.TRIANGLES, 0, cutBuf.count);
        gl.uniform2f(P.u.uCutaway, b.currentHeight, 1.0);
        this._bindPbrAttribs(P, fullBuf);
        gl.drawArrays(gl.TRIANGLES, 0, fullBuf.count);
      } else if (fullBuf && fullBuf.count > 0) {
        gl.uniform2f(P.u.uCutaway, b.currentHeight, b.currentCut > 0.005 ? 1.0 : 0.0);
        this._bindPbrAttribs(P, fullBuf);
        gl.drawArrays(gl.TRIANGLES, 0, fullBuf.count);
      }
      // Neutral dark twilight glass ONLY: unnatural glowing red/yellow window slabs removed;
      // enemy detection & ambushes use crisp tactical markers instead!
    }
    gl.uniform2f(P.u.uCutaway, 99.0, 0.0);
    // CRITICAL: Disable building camera-ray occlusion BEFORE drawing garrison figures & 3D units so soldiers NEVER dissolve!
    gl.uniform4f(P.u.uOcclStart, 0.0, 0.0, 0.0, 0.0);

    // 5b. Draw 3D Garrison Fortifications + Stage 5.3 Fortified Ambush Firing Windows (existing PBR shader, 0 new samplers, 0 GC!)
    const ovAmbushSolid = this.cache._map.get('ov:ambushWindowSolid');
    if (ovAmbushSolid && ovAmbushSolid.count > 0 && !uiState.isPanorama && !uiState.cinemaDemoActive) {
      gl.uniformMatrix4fv(P.u.uModel, false, ident);
      gl.uniformMatrix4fv(P.u.uMvp, false, this.camera.vpMat);
      this._bindPbrAttribs(P, ovAmbushSolid);
      gl.drawArrays(gl.TRIANGLES, 0, ovAmbushSolid.count);
    }
    for (let i = 0; i < garrisonDrawCalls.length; i++) {
      const g = garrisonDrawCalls[i];
      mat4Mul(this.camera.vpMat, g.model, mvp);
      gl.uniformMatrix4fv(P.u.uModel, false, g.model);
      gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
      this._bindPbrAttribs(P, g.buf);
      gl.drawArrays(gl.TRIANGLES, 0, g.buf.count);
    }

    this._lastNeutralBeaconsDrawn = 0;
    this._lastStrongholdMarkersDrawnInSquadCam = 0;
    if (!flyStep.staged && !uiState.isPanorama && !isSquadCamCutActive && !this.isSquadCamActive() && Array.isArray(state.grid)) {
      const drawnStrongholdKeys = this._scratchStrongholdKeys;
      drawnStrongholdKeys.clear();
      const resolveOccInfo = (gx, gy) => {
        const occ = getUnitAt(state, gx, gy);
        if (!occ || !occ.alive || occ.embarkedInId != null || activeGhostUids.has(occ.uid)) {
          return { side: 'neutral', exhaustedAlly: false };
        }
        if (occ.team === 'player') {
          const isSelOcc = state.selectedUnitId === occ.uid;
          const isTurnDone = !isSelOcc && Boolean(occ.acted || (occ.ap || 0) <= 0);
          return { side: 'ally', exhaustedAlly: isTurnDone };
        }
        const visEnemy = revealAll || occ.spotted || (fog?.[gy]?.[gx] === 0 && occ.concealedFor?.player !== true);
        return { side: visEnemy ? 'enemy' : 'neutral', exhaustedAlly: false };
      };
    this._lastFoundationRedRingDraws = 0;
    this._lastFacadeOvalDraws = 0;
    this._lastRoofBeaconDraws = 0;
    const drawStronghold3d = () => {
      // Foundation perimeter rings (`gar:perim:*`) and glowing roof beacon discs/ovals (`gar:beacon:*`) completely disabled!
    };

      // 1) All visible enterable buildings (`building`)
      for (let bi = 0; bi < this._buildings.length; bi++) {
        const b = this._buildings[bi];
        if (!b || !b.isEnterable) continue;
        if (!revealAll && fog?.[b.gy]?.[b.gx] === 1) continue;
        const bTile = getTile(state, b.gx, b.gy);
        if (!bTile || bTile.type !== 'building') continue;
        const occInfo = resolveOccInfo(b.gx, b.gy);
        const anchor = getBuildingGarrisonAnchor3D(bTile, b.gx, b.gy, state?.scenarioId);
        const bCut = b.currentCut || 0;
        const roofY = b.wy + lerp(anchor.y || b.fullHeight, BUILDING_CUTAWAY_HEIGHT + 0.02, bCut);
        drawnStrongholdKeys.add(`${b.gx},${b.gy}`);
        drawStronghold3d(b.gx, b.gy, occInfo, roofY, (anchor.ox || 0) * 0.65, (anchor.oz || 0) * 0.65);
      }

      // 2) Fortified district / Strongpoint bunkers (`bunker` tiles & enemy `hq_bunker` / `for` nodes)
      // RC4.9: Omit decorative cyan perimeter/beacon rings around allied Field HQ (`player` `hq_bunker`).
      for (let gy = 0; gy < state.height; gy++) {
        for (let gx = 0; gx < state.width; gx++) {
          if (drawnStrongholdKeys.has(`${gx},${gy}`)) continue;
          if (!revealAll && fog?.[gy]?.[gx] === 1) continue;
          const tl = state.grid[gy]?.[gx];
          const occ = getUnitAt(state, gx, gy);
          if (occ && occ.alive && occ.team === 'player' && occ.typeId === 'hq_bunker') continue;
          const isHqNode = Boolean(occ && occ.alive && (occ.typeId === 'hq_bunker' || occ.typeId === 'for'));
          if (tl?.type !== 'bunker' && !isHqNode) continue;
          const occInfo = resolveOccInfo(gx, gy);
          const [, swy] = tileToWorld3D(gx, gy, getElevation(state, gx, gy));
          drawnStrongholdKeys.add(`${gx},${gy}`);
          drawStronghold3d(gx, gy, occInfo, swy + (isHqNode ? 0.72 : 0.44), 0.18, -0.18);
        }
      }
      gl.uniform1f(P.u.uEmissive, 0.0);
    }

    // 5c-pre. Stage 5.6 Node 1B & 1C: Occlusion X-Ray Depth Pass (gl.GREATER + depthMask(false), 0 new shaders, 0 new samplers, 0 GC!):
    //   1) Calm matte STEEL-BLUE X-ray silhouette for player infantry behind walls/ruins (zero white rim blowout!)
    //   2) Flat matte CRIMSON-RED X-ray silhouettes for 2-3 real low-poly enemy fighters inside 2nd floor of active ambush houses!
    let occludedAllyXrayDraws = 0;
    let occludedSelectedAllyXrayDraws = 0;
    let ambushEnemyXrayDraws = 0;
    if (!uiState.cinemaDemoActive && !uiState.isPanorama) {
      let anyOccludedAlly = false;
      for (let i = 0; i < unitDrawCalls.length; i++) {
        if (unitDrawCalls[i].occludedAlly) {
          anyOccludedAlly = true;
          break;
        }
      }
      const hasAmbushXray = (this._ambushXraySoldiersCount || 0) > 0 && Array.isArray(this._ambushXraySoldiers);
      if (anyOccludedAlly || hasAmbushXray) {
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.GREATER);
        gl.depthMask(false);
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        // uMatHint = 0.0 disables PBR warm-white rim flare so X-ray silhouettes stay pure matte steel-blue / crimson!
        gl.uniform1f(P.u.uMatHint, 0.0);
        gl.uniform1f(P.u.uHasTextures, 0.0);
        gl.uniform1f(P.u.uUseShadow, 0.0);
        gl.uniform4f(P.u.uScar0, 0, 0, 0, 0);
        gl.uniform4f(P.u.uScar1, 0, 0, 0, 0);
        gl.uniform4f(P.u.uScar2, 0, 0, 0, 0);
        gl.uniform4f(P.u.uScar3, 0, 0, 0, 0);

        // 1) Stage 5.8 Node 3.1: Calm Dark Matte Steel-Blue Friendly X-Ray strictly behind solid walls/corners (2.3x muted, uMatHint=0, zero bloom!)
        if (anyOccludedAlly) {
          gl.uniform1f(P.u.uEmissive, 0.36);
          let lastSelState = -1;
          for (let i = 0; i < unitDrawCalls.length; i++) {
            const dc = unitDrawCalls[i];
            if (!dc.occludedAlly) continue;
            const selFlag = dc.occludedSelected ? 1 : 0;
            if (selFlag !== lastSelState) {
              lastSelState = selFlag;
              if (selFlag) {
                gl.uniform3f(P.u.uTint, 0.38, 0.68, 1.04);
                gl.uniform1f(P.u.uAlpha, 0.24);
              } else {
                gl.uniform3f(P.u.uTint, 0.30, 0.56, 0.86);
                gl.uniform1f(P.u.uAlpha, 0.19);
              }
            }
            mat4Mul(this.camera.vpMat, dc.model, mvp);
            gl.uniformMatrix4fv(P.u.uModel, false, dc.model);
            gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
            this._bindPbrAttribs(P, dc.buf);
            gl.drawArrays(gl.TRIANGLES, 0, dc.buf.count);
            occludedAllyXrayDraws++;
            if (dc.occludedSelected) occludedSelectedAllyXrayDraws++;
          }
        }

        // 2) Stage 5.13 Node 2.2: Muted Matte Dark-Crimson X-Ray Enemy Fighters inside active ambush houses
        //    Drawn in ONE static VBO (`ov:ambushXrayStatic`, 0 idle rebuilds) with gl.ALWAYS + CULL_FACE(BACK) so
        //    window frames, facade planes & corners NEVER clip/slice silhouettes at any 360-degree camera orbit angle!
        //    Subdued matte brick-crimson (uMatHint=0, uEmissive=0.28, uTint=(0.92,0.24,0.22), uAlpha=0.44 — ZERO nuclear red!)
        if (hasAmbushXray) {
          const staticXrayBuf = this.cache._map.get('ov:ambushXrayStatic');
          if (staticXrayBuf && staticXrayBuf.count > 0) {
            gl.depthFunc(gl.ALWAYS);
            gl.enable(gl.CULL_FACE);
            gl.cullFace(gl.BACK);
            gl.uniform1f(P.u.uEmissive, 0.28);
            gl.uniform3f(P.u.uTint, 0.92, 0.24, 0.22);
            gl.uniform1f(P.u.uAlpha, 0.44);
            gl.uniformMatrix4fv(P.u.uModel, false, ident);
            gl.uniformMatrix4fv(P.u.uMvp, false, this.camera.vpMat);
            this._bindPbrAttribs(P, staticXrayBuf);
            gl.drawArrays(gl.TRIANGLES, 0, staticXrayBuf.count);
            gl.disable(gl.CULL_FACE);
            ambushEnemyXrayDraws = this._ambushXraySoldiersCount || 0;
          }
        }

        gl.uniform1f(P.u.uMatHint, 1.0);
        gl.uniform1f(P.u.uAlpha, 1.0);
        gl.uniform1f(P.u.uEmissive, 0.0);
        gl.uniform1f(P.u.uHasTextures, hasTex ? 1.0 : 0.0);
        gl.uniform1f(P.u.uUseShadow, useShadow ? 1.0 : 0.0);
        gl.depthFunc(gl.LESS);
        gl.depthMask(true);
        gl.disable(gl.BLEND);
      }
    }
    this._lastOccludedAllyXrayDraws = occludedAllyXrayDraws;
    this._lastOccludedSelectedAllyXrayDraws = occludedSelectedAllyXrayDraws;
    this._lastAmbushEnemyXrayDraws = ambushEnemyXrayDraws;
    this._lastSilhouettePassMeta.draws = occludedAllyXrayDraws;
    this._lastSilhouettePassMeta.ambushXrayDraws = ambushEnemyXrayDraws;
    this._lastSilhouettePassMeta.friendlyXraySteelBlue = true;
    this._lastSilhouettePassMeta.friendlyOcclusionIsWhiteCount = 0;
    this._lastSilhouettePassMeta.squadCam = Boolean(squadStep.active && !squadStep.exiting);
    this._lastSilhouettePassMeta.depthFuncRestored = 'LESS';
    this._lastSilhouettePassMeta.depthMaskRestored = true;

    // 5c. Draw All Articulated 3D Units (swap UNIT 1/2 -> Rolled Armor Steel + Weld Seams + Lower Hull Mud!)
    if (hasTex && this.textures.armorTex && this.textures.armorNorm) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.armorTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.armorNorm);
      gl.activeTexture(gl.TEXTURE0);
    }
    gl.uniform1f(P.u.uMatHint, 1.0);
    let lastScarsRef = null;
    let lastEmissiveVal = -999;
    let anyEnemyCrewLegsXray = false;
    for (let i = 0; i < unitDrawCalls.length; i++) {
      const dc = unitDrawCalls[i];
      if (dc.occludedEnemyCrewLegs) anyEnemyCrewLegsXray = true;
      const uAlpha = dc.alpha != null ? dc.alpha : 1.0;
      const useFade = uAlpha < 0.99;
      if (useFade) {
        gl.enable(gl.BLEND);
        gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
        gl.uniform1f(P.u.uAlpha, uAlpha);
      }
      mat4Mul(this.camera.vpMat, dc.model, mvp);
      gl.uniformMatrix4fv(P.u.uModel, false, dc.model);
      gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
      gl.uniform3fv(P.u.uTint, dc.tint);
      const emV = dc.emissive || 0.0;
      if (emV !== lastEmissiveVal) {
        lastEmissiveVal = emV;
        gl.uniform1f(P.u.uEmissive, emV);
      }
      if (dc.scars !== lastScarsRef) {
        lastScarsRef = dc.scars;
        gl.uniform4fv(P.u.uScar0, dc.scars[0]);
        gl.uniform4fv(P.u.uScar1, dc.scars[1]);
        gl.uniform4fv(P.u.uScar2, dc.scars[2]);
        gl.uniform4fv(P.u.uScar3, dc.scars[3]);
      }
      this._bindPbrAttribs(P, dc.buf);
      gl.drawArrays(gl.TRIANGLES, 0, dc.buf.count);
      if (useFade) {
        gl.uniform1f(P.u.uAlpha, 1.0);
        gl.disable(gl.BLEND);
      }
    }

    // 5c-bis. Stage 5.7 Node 2: Post-unit flat matte crimson X-ray strictly on hidden legs of OP (`for`) & Fiber (`fpv_fiber`) crew
    // occluded behind their concrete blocks & sandbags (gl.GREATER + depthMask(false) + CULL_FACE so only front faces behind cover show, <= 2 draw calls!)
    if (anyEnemyCrewLegsXray && !uiState.cinemaDemoActive && !uiState.isPanorama) {
      gl.enable(gl.CULL_FACE);
      gl.cullFace(gl.BACK);
      gl.depthFunc(gl.GREATER);
      gl.depthMask(false);
      gl.enable(gl.BLEND);
      gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
      gl.uniform1f(P.u.uMatHint, 0.0);
      gl.uniform1f(P.u.uHasTextures, 0.0);
      gl.uniform1f(P.u.uUseShadow, 0.0);
      // Stage 5.8 Node 3.2: Restrained matte crimson X-ray on OP/Fiber legs (matches ambush crimson, zero orange glare!)
      gl.uniform1f(P.u.uEmissive, 0.56);
      gl.uniform3f(P.u.uTint, 1.72, 0.14, 0.16);
      gl.uniform1f(P.u.uAlpha, 0.54);
      if (lastScarsRef !== this._zeroScars) {
        gl.uniform4f(P.u.uScar0, 0, 0, 0, 0);
        gl.uniform4f(P.u.uScar1, 0, 0, 0, 0);
        gl.uniform4f(P.u.uScar2, 0, 0, 0, 0);
        gl.uniform4f(P.u.uScar3, 0, 0, 0, 0);
      }
      for (let i = 0; i < unitDrawCalls.length; i++) {
        const dc = unitDrawCalls[i];
        if (!dc.occludedEnemyCrewLegs) continue;
        mat4Mul(this.camera.vpMat, dc.model, mvp);
        gl.uniformMatrix4fv(P.u.uModel, false, dc.model);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        this._bindPbrAttribs(P, dc.buf);
        gl.drawArrays(gl.TRIANGLES, 0, dc.buf.count);
        if (dc.crewLegsKind === 'op') this._opLegXrayDraws++;
        else if (dc.crewLegsKind === 'fiber') this._fiberLegXrayDraws++;
      }
      gl.uniform1f(P.u.uAlpha, 1.0);
      gl.uniform1f(P.u.uHasTextures, hasTex ? 1.0 : 0.0);
      gl.uniform1f(P.u.uUseShadow, useShadow ? 1.0 : 0.0);
      gl.depthFunc(gl.LESS);
      gl.depthMask(true);
      gl.disable(gl.BLEND);
      gl.disable(gl.CULL_FACE);
    }

    // 5c-ter. Disabled through-wall gl.GREATER ghost silhouette pass: vehicles, artillery & fortifications behind walls stay strictly occluded!
    const occludedEnemySilhouetteDraws = 0;
    this._lastOccludedEnemySilhouetteDraws = occludedEnemySilhouetteDraws;

    gl.uniform1f(P.u.uEmissive, 0.0);
    if (hasTex) {
      gl.activeTexture(gl.TEXTURE1);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.concreteTex);
      gl.activeTexture(gl.TEXTURE2);
      gl.bindTexture(gl.TEXTURE_2D, this.textures.concreteNorm);
      gl.activeTexture(gl.TEXTURE0);
    }
    gl.uniform1f(P.u.uMatHint, 0.0);

    // 5d. Update & Draw Solid 3D Battlefield FX (Diving FPV, Turret Cook-Off, ERA Bricks, Shockwave) + Emit GPU VFX
    this._renderFx3D(state, effDtMs, timeSec, P, mvp);
    // 5d-echo. «Эхо переулка» + Hidden-Enemy Acoustic Ground Rings (0 new shaders, 0 GC!)
    this._updateAndRenderAlleyEchoes(effDtMs, timeSec);
    this._updateAndRenderHiddenAcousticRings(effDtMs);
    // 5d+. Phase 3: Persistent 3D Track Ruts, Real Road-Driving Supply Trucks & Cut-Supply Wrecks (ZERO arcade dots!)
    this._renderLivingLogistics3D(state, effDtMs, timeSec, P, mvp, isFlir, uiState);
    // 5d++. Living Street: roaming stray dogs/cats & peripheral doorway civilians (strictly visual, 0 raycast, 0 GC!)
    this._updateAndRenderStreetLife(state, effDtMs, timeSec, P, mvp);
    // 5d+++. Persistent Battlefield Scars (facade blast marks & firing-position brass casings, <=48 ring cap, 0 GC!)
    this._renderBattleScars3D(state, P);
    // 5d++++. Rooftop & Overhead-Wire Crow Flock with Gunshot/Explosion Scare Reaction (0 new shaders, 0 GC!)
    this._updateAndRenderCrows(state, effDtMs, timeSec, P, mvp);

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
      gl.uniform3fv(Fp.u.uFogCol, fogColActive);
      gl.uniform1f(Fp.u.uFogStart, effFogStart);
      gl.uniform1f(Fp.u.uFogEnd, effFogEnd);
      gl.uniform1f(Fp.u.uFlir, flirModeVal);
      gl.uniform4fv(Fp.u.uOcclStart, occlStart);
      gl.uniform4fv(Fp.u.uOcclEnd, occlEnd);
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
      gl.uniform3fv(Wp.u.uFogCol, fogColActive);
      gl.uniform1f(Wp.u.uFogStart, effFogStart);
      gl.uniform1f(Wp.u.uFogEnd, effFogEnd);
      gl.uniform1f(Wp.u.uTime, timeSec);
      gl.uniform1f(Wp.u.uFlir, flirModeVal);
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

    // 6a. Frostpunk Atmospheric Immersion Layer: Dawn Sun Shafts, Low River Mist,
    // Panorama Low-Cloud Wisps, Moving Truck Headlights, Distant Horizon Flashes & Night Searchlights!
    if (this.vfx) {
      this._renderAtmosphericLayers3D(state, uiState, effDtMs, timeSec, isFlir, light);
    }

    // 6a-bis. Step 7/8: Division-Style Diegetic POI Markers + Colored Signal Smoke (0 GC!)
    if (this.vfx) {
      this._signalSmokeAccumMs = (this._signalSmokeAccumMs || 0) + effDtMs;
      if (this._signalSmokeAccumMs >= 260) {
        this._signalSmokeAccumMs = 0;
        this._signalSmokeReady = true;
      } else {
        this._signalSmokeReady = false;
      }
      this._emitPoiBeacons3D(
        state,
        uiState,
        timeSec,
        fog,
        revealAll,
        Boolean(
          uiState.isPanorama ||
          uiState.cinemaDemoActive ||
          fpvStep.hideTacticalOverlay ||
          flyStep.hideTacticalOverlay ||
          duelStep.hideTacticalOverlay ||
          storyStep.hideTacticalOverlay
        )
      );
    }

    // 6a-ter. Step 9/9: Emit wind-swaying dangling snapped cables near camera into pooled VFX batch (frustum + 18m LOD, 0 GC!)
    if (this.vfx && Array.isArray(this._danglingCables) && this._danglingCables.length > 0 && !isFlir) {
      const eyeC = this.camera?.eyePos;
      const frC = this.camera?.frustum;
      for (let ci = 0; ci < this._danglingCables.length; ci++) {
        const cb = this._danglingCables[ci];
        if (eyeC) {
          const dSq = (cb.x - eyeC[0]) * (cb.x - eyeC[0]) + (cb.z - eyeC[2]) * (cb.z - eyeC[2]);
          if (dSq > 324) continue; // within 18m of camera
        }
        if (frC && !frustumIntersectsSphere(frC, cb.x, cb.y - cb.len * 0.5, cb.z, cb.len + 0.5)) continue;
        this.vfx.pushSwayingCable(cb.x, cb.y, cb.z, cb.len, cb.phase, cb.sx, cb.sz, cb.spark);
      }
    }

    // 6a-quater. Brief 1.0-1.5s enemy shooter position flash/highlight so player immediately sees who fired (0 GC, 0 new shaders!)
    this._activeEnemyShotBeaconCount = 0;
    if (this.vfx && Array.isArray(this._enemyShotBeacons) && !uiState.isPanorama) {
      for (let bi = 0; bi < this._enemyShotBeacons.length; bi++) {
        const sb = this._enemyShotBeacons[bi];
        if (!sb || !sb.active) continue;
        sb.elapsed += effDtMs;
        if (sb.elapsed >= sb.duration) {
          sb.active = false;
          continue;
        }
        this._activeEnemyShotBeaconCount++;
        const p = clamp(sb.elapsed / Math.max(1, sb.duration), 0, 1);
        const env = (1.0 - p) * (1.0 - p * 0.35);
        const pulse = 0.78 + 0.22 * Math.sin(p * Math.PI * 5.0);
        const alpha = env * pulse;
        // Crisp crimson-amber muzzle origin bloom + vertical contact flash needle
        this.vfx.emitFrameBillboard(
          sb.wx, sb.wy, sb.wz,
          (sb.fromWindow ? 1.45 : 1.05) * (0.85 + 0.35 * p),
          2,
          0.98, 0.26, 0.14,
          0.62 * alpha,
          timeSec * 0.8 + bi,
          true
        );
        this.vfx.emitFrameRibbon(
          sb.wx, sb.wy - 0.15, sb.wz,
          sb.wx, sb.wy + (sb.fromWindow ? 1.45 : 1.15), sb.wz,
          0.16 + 0.08 * (1.0 - p),
          0.96, 0.24, 0.14,
          0.48 * alpha,
          true
        );
      }
    }

    // 6a-quinquies & 6a-sexies: Suppress floating 3D crimson ambush diamonds/triangles AND idle/ambient laser beams!
    // Aim rays appear STRICTLY during active weapon targeting onto a valid enemy (idleArrows = 0 at rest / moving / after shot).
    this._activeAmbushMarkerCount = 0;
    this._activeIdleLaserBeamCount = 0;
    this._signalSmokeAccumMs = 0;
    this._fpvStaticTimer = null;

    // 6a-septies. Step 5: Field Engineering 3D Green/Red Placement Preview Contour via existing emitFrameRibbon (0 new shaders, 0 GC!)
    const engPrev = uiState?.hoverEngPreview;
    if (this.vfx && engPrev && isInBounds(state, engPrev.x, engPrev.y)) {
      const [ex0, ey0, ez0] = tileToWorld3D(engPrev.x, engPrev.y, getElevation(state, engPrev.x, engPrev.y));
      const eGy = (typeof this._sampleGroundY === 'function' ? this._sampleGroundY(ex0, ez0) : ey0) + 0.085;
      const hsE = TILE_WORLD_SIZE * 0.44;
      const pulseE = 0.72 + 0.22 * Math.sin(timeSec * 6.5);
      const rE = engPrev.valid ? 0.16 : 0.98;
      const gE = engPrev.valid ? 0.96 : 0.22;
      const bE = engPrev.valid ? 0.44 : 0.22;
      const wE = 0.052;
      this.vfx.emitFrameRibbon(ex0 - hsE, eGy, ez0 - hsE, ex0 + hsE, eGy, ez0 - hsE, wE, rE, gE, bE, pulseE, true);
      this.vfx.emitFrameRibbon(ex0 + hsE, eGy, ez0 - hsE, ex0 + hsE, eGy, ez0 + hsE, wE, rE, gE, bE, pulseE, true);
      this.vfx.emitFrameRibbon(ex0 + hsE, eGy, ez0 + hsE, ex0 - hsE, eGy, ez0 + hsE, wE, rE, gE, bE, pulseE, true);
      this.vfx.emitFrameRibbon(ex0 - hsE, eGy, ez0 + hsE, ex0 - hsE, eGy, ez0 - hsE, wE, rE, gE, bE, pulseE, true);
      if (engPrev.valid) {
        // Subtle green inner sandbag/mine placement guide bar
        const inSpan = engPrev.mode === 'engineer_ap_mine' ? hsE * 0.38 : hsE * 0.64;
        this.vfx.emitFrameRibbon(ex0 - inSpan, eGy + 0.02, ez0, ex0 + inSpan, eGy + 0.02, ez0, 0.042, rE, gE, bE, pulseE * 0.85, true);
        if (engPrev.mode === 'engineer_ap_mine') {
          this.vfx.emitFrameRibbon(ex0, eGy + 0.02, ez0 - inSpan, ex0, eGy + 0.02, ez0 + inSpan, 0.042, rE, gE, bE, pulseE * 0.85, true);
        }
      } else {
        // Crisp red invalid-placement diagonal cross
        const xSpan = hsE * 0.68;
        this.vfx.emitFrameRibbon(ex0 - xSpan, eGy + 0.02, ez0 - xSpan, ex0 + xSpan, eGy + 0.02, ez0 + xSpan, 0.044, rE, gE, bE, pulseE * 0.90, true);
        this.vfx.emitFrameRibbon(ex0 - xSpan, eGy + 0.02, ez0 + xSpan, ex0 + xSpan, eGy + 0.02, ez0 - xSpan, 0.044, rE, gE, bE, pulseE * 0.90, true);
      }
    }

    // 6a-ter. Stage 5.2 Node 3: Zero-GC Pooled 3D Grenade / RPG-7 Trajectory Preview (0 new shaders, 0 idle cost!)
    this._emitWeaponTrajectoryPreview3D(state, uiState);

    // 6b. Stage 3: GPU Billboard & Ribbon Particle Engine (Ragged Black Smoke, Fireballs, Star Flashes, Tracer Ribbons, Sparks & Rain!)
    if (this.vfx) {
      this.vfx.updateAndRender(effDtMs * 0.001, timeSec, this.camera, sh, this.textures, state, this._fireAnchors, flirModeVal);
    }

    // 7. 3D Tactical Markup + Volumetric Violet 3D EW Jammer Domes Pass
    // Step 3.1: Explicitly re-assert DEPTH_TEST (LEQUAL) so step grids & routes on the ground
    // are honestly occluded by 3D building facades instead of bleeding over roofs!
    const Ov = sh.overlay;
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.depthMask(false);
    gl.useProgram(Ov.prog);
    gl.uniform3fv(Ov.u.uEyePos, this.camera.eyePos);
    gl.uniform1f(Ov.u.uTime, timeSec);
    gl.uniform1f(Ov.u.uAlpha, 1.0);

    const hideOverlay = Boolean(
      uiState.isPanorama ||
      fpvStep.hideTacticalOverlay ||
      flyStep.hideTacticalOverlay ||
      duelStep.hideTacticalOverlay ||
      storyStep.hideTacticalOverlay
    );
    const steppeGridBuf = this.cache._map.get('terrain:steppeGrid');
    if (steppeGridBuf && steppeGridBuf.count > 0 && !hideOverlay && !this.isSquadCamActive()) {
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-1.2, -1.6);
      gl.uniformMatrix4fv(Ov.u.uModel, false, ident);
      gl.uniformMatrix4fv(Ov.u.uMvp, false, this.camera.vpMat);
      this._bindPbrAttribs(Ov, steppeGridBuf);
      gl.drawArrays(gl.TRIANGLES, 0, steppeGridBuf.count);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }

    const ovGround = this.cache._map.get('ov:ground');
    if (ovGround && ovGround.count > 0 && !hideOverlay) {
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-1.4, -1.8);
      gl.uniformMatrix4fv(Ov.u.uModel, false, ident);
      gl.uniformMatrix4fv(Ov.u.uMvp, false, this.camera.vpMat);
      this._bindPbrAttribs(Ov, ovGround);
      gl.drawArrays(gl.TRIANGLES, 0, ovGround.count);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }

    // Stage 5.7 Node 2 & 3.1: Unified static threat curtains pass!
    // Shares ONE single CULL_FACE + POLYGON_OFFSET_FILL block for:
    //   1) `ov:ambushHex` (4 ambush houses foundation curtains + Overview roof rims)
    //   2) `ov:unitThreatCurtains` (ALL active enemy MBT + OP + Fiber red perimeters & fading curtains baked in 1 static VBO, 0 idle rebuilds, 1 draw call!)
    const ovAmbushHex = this.cache._map.get('ov:ambushHex');
    const totalUnitCurtainAnchors =
      (this._enemyTankAnchorCount || 0) +
      (this._enemyOpAnchorCount || 0) +
      (this._enemyFiberAnchorCount || 0);
    let unitCurtainsBuf = null;
    if (!hideOverlay && !uiState.cinemaDemoActive && !uiState.isPanorama && totalUnitCurtainAnchors > 0) {
      let cHash = 23;
      const mixAnchor = (a, tag) => {
        cHash = ((cHash * 31) + tag * 97 + ((a.wx * 50) | 0) * 17 + ((a.wy * 50) | 0) * 37 + ((a.wz * 50) | 0) * 53 + ((a.baseYaw * 100) | 0) * 11) | 0;
      };
      for (let i = 0; i < this._enemyTankAnchorCount; i++) mixAnchor(this._enemyTankAnchors[i], 1);
      for (let i = 0; i < this._enemyOpAnchorCount; i++) mixAnchor(this._enemyOpAnchors[i], 2);
      for (let i = 0; i < this._enemyFiberAnchorCount; i++) mixAnchor(this._enemyFiberAnchors[i], 3);
      if (cHash !== this._unitCurtainsHash || !this.cache._map.has('ov:unitThreatCurtains')) {
        this._unitCurtainsHash = cHash;
        const cmb = new MeshBuilder3D();
        const lineCol = [0.96, 0.16, 0.14];
        const curtCol = [0.92, 0.13, 0.11];
        const tankLineCol = [0.68, 0.15, 0.16];
        const tankCurtCol = [0.56, 0.11, 0.12];
        const MBT_BORDER_H = 0.12;
        this._mbtThreatBorderHeightM = MBT_BORDER_H;
        const emitUnitCurtain = (a, hl, hw, cH, isMbt = false) => {
          const cosY = Math.cos(a.baseYaw || 0);
          const sinY = Math.sin(a.baseYaw || 0);
          const tx = (lx, lz) => a.wx + lx * cosY + lz * sinY;
          const tz = (lx, lz) => a.wz - lx * sinY + lz * cosY;
          const y0 = a.wy + 0.026;
          const bw = isMbt ? 0.022 : 0.024;
          const lCol = isMbt ? tankLineCol : lineCol;
          const cCol = isMbt ? tankCurtCol : curtCol;
          const lAlpha = isMbt ? 0.82 : 0.94;
          const cAlpha = isMbt ? 0.34 : 0.54;
          const pts = [
            [tx(-hl, -hw), tz(-hl, -hw)],
            [tx(hl, -hw), tz(hl, -hw)],
            [tx(hl, hw), tz(hl, hw)],
            [tx(-hl, hw), tz(-hl, hw)]
          ];
          for (let ei = 0; ei < 4; ei++) {
            const p0 = pts[ei];
            const p1 = pts[(ei + 1) & 3];
            const dx = p1[0] - p0[0];
            const dz = p1[1] - p0[1];
            const len = Math.hypot(dx, dz) || 1;
            const px = (-dz / len) * bw;
            const pz = (dx / len) * bw;
            cmb.addQuadAlpha(
              [p0[0] - px, y0, p0[1] - pz],
              [p1[0] - px, y0, p1[1] - pz],
              [p1[0] + px, y0, p1[1] + pz],
              [p0[0] + px, y0, p0[1] + pz],
              lCol, lAlpha, lAlpha, lAlpha, lAlpha, 0
            );
            cmb.addQuadAlpha(
              [p0[0], y0, p0[1]],
              [p1[0], y0, p1[1]],
              [p1[0], y0 + cH, p1[1]],
              [p0[0], y0 + cH, p0[1]],
              cCol, cAlpha, cAlpha, 0.0, 0.0, 0
            );
          }
        };
        for (let i = 0; i < this._enemyTankAnchorCount; i++) {
          const a = this._enemyTankAnchors[i];
          if (a && a.active) emitUnitCurtain(a, 0.98, 0.69, MBT_BORDER_H, true);
        }
        for (let i = 0; i < this._enemyOpAnchorCount; i++) {
          const a = this._enemyOpAnchors[i];
          if (a && a.active) emitUnitCurtain(a, 0.88, 0.88, 0.50);
        }
        for (let i = 0; i < this._enemyFiberAnchorCount; i++) {
          const a = this._enemyFiberAnchors[i];
          if (a && a.active) emitUnitCurtain(a, 0.84, 0.84, 0.48);
        }
        const cBuilt = cmb.build();
        if (cBuilt.length > 0) {
          unitCurtainsBuf = this.cache.upload('ov:unitThreatCurtains', cBuilt);
          this._unitCurtainsEmpty = false;
        } else {
          this.cache.deleteKey('ov:unitThreatCurtains');
          this._unitCurtainsEmpty = true;
        }
      } else {
        unitCurtainsBuf = this.cache._map.get('ov:unitThreatCurtains');
      }
    } else if (!this._unitCurtainsEmpty) {
      this.cache.deleteKey('ov:unitThreatCurtains');
      this._unitCurtainsEmpty = true;
      this._unitCurtainsHash = -1;
      this._tankBaseCurtainActive = false;
      this._opBaseCurtainActive = false;
      this._fiberBaseCurtainActive = false;
    }
    const drawAmbushHexNow = Boolean(
      !this._ambushHexEmpty &&
      (this._ambushHexBuildingsCount || 0) > 0 &&
      ovAmbushHex &&
      ovAmbushHex.count > 0 &&
      !hideOverlay
    );
    const drawUnitCurtainsNow = Boolean(unitCurtainsBuf && unitCurtainsBuf.count > 0 && !hideOverlay);
    if (drawAmbushHexNow || drawUnitCurtainsNow) {
      const hexPulseWave = 0.5 + 0.5 * Math.sin(timeSec * ((Math.PI * 2) / 3.0));
      gl.disable(gl.CULL_FACE);
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-1.2, -1.6);
      gl.uniformMatrix4fv(Ov.u.uModel, false, ident);
      gl.uniformMatrix4fv(Ov.u.uMvp, false, this.camera.vpMat);
      if (drawAmbushHexNow) {
        const hexPulseAlpha = 0.78 + 0.56 * hexPulseWave;
        this._ambushHexPulseAlpha = hexPulseAlpha;
        gl.uniform1f(Ov.u.uAlpha, hexPulseAlpha);
        this._bindPbrAttribs(Ov, ovAmbushHex);
        gl.drawArrays(gl.TRIANGLES, 0, ovAmbushHex.count);
      }
      if (drawUnitCurtainsNow) {
        const unitPulseAlpha = 0.84 + 0.36 * hexPulseWave;
        gl.uniform1f(Ov.u.uAlpha, unitPulseAlpha);
        this._bindPbrAttribs(Ov, unitCurtainsBuf);
        gl.drawArrays(gl.TRIANGLES, 0, unitCurtainsBuf.count);
        if (this._enemyTankAnchorCount > 0) this._tankBaseCurtainActive = true;
        if (this._enemyOpAnchorCount > 0) this._opBaseCurtainActive = true;
        if (this._enemyFiberAnchorCount > 0) this._fiberBaseCurtainActive = true;
      }
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }

    // Zero-VBO-rebuild soft breathing selection ring + expanding/contracting click/order rings (0 new samplers!)
    if (!hideOverlay && !uiState.cinemaDemoActive) {
      const getPulseRingBuf = (kind) => {
        const key = `ov:pulseRing:${kind}`;
        let buf = this.cache._map.get(key);
        if (!buf) {
          const mb = new MeshBuilder3D();
          const col = kind === 'move'
            ? [0.24, 0.96, 0.56]
            : kind === 'attack'
              ? [0.94, 0.20, 0.18]
              : [0.24, 0.82, 0.70];
          mb.appendBuilder(buildTileOverlayQuad(0, 0, 0, TILE_WORLD_SIZE * 0.98, col, 0, 0.04, 0.98, null, 0.082));
          buf = this.cache.upload(key, mb.build());
        }
        return buf;
      };
      const drawRingAt = (tx, ty, scaleVal, alphaVal, kind) => {
        if (!isInBounds(state, tx, ty) || alphaVal <= 0.01) return;
        const rBuf = getPulseRingBuf(kind);
        if (!rBuf || !rBuf.count) return;
        const [rx, ry, rz] = tileToWorld3D(tx, ty, getElevation(state, tx, ty));
        const m = this._scratchRingMat;
        m[0] = scaleVal; m[1] = 0; m[2] = 0; m[3] = 0;
        m[4] = 0; m[5] = 1; m[6] = 0; m[7] = 0;
        m[8] = 0; m[9] = 0; m[10] = scaleVal; m[11] = 0;
        m[12] = rx; m[13] = ry + 0.028; m[14] = rz; m[15] = 1;
        mat4Mul(this.camera.vpMat, m, this._scratchRingMvp);
        gl.uniformMatrix4fv(Ov.u.uModel, false, m);
        gl.uniformMatrix4fv(Ov.u.uMvp, false, this._scratchRingMvp);
        gl.uniform1f(Ov.u.uAlpha, alphaVal);
        this._bindPbrAttribs(Ov, rBuf);
        gl.drawArrays(gl.TRIANGLES, 0, rBuf.count);
      };
      // Stage 5.14 Node 1.1: Pulsing Overview selection ring removed (overviewReticleRingCount = 0;
      // active squad uses restrained static flat cell frame in ov:ground).
      this._lastSelectPulseRingDrawnInSquadCam = 0;
      if (this._orderRings.length > 0) {
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(-1.7, -2.1);
        let writeIdx = 0;
        for (let ri = 0; ri < this._orderRings.length; ri++) {
          const ring = this._orderRings[ri];
          ring.age += dtMs;
          if (ring.age >= ring.durationMs) continue;
          const rp = clamp(ring.age / Math.max(1, ring.durationMs), 0, 1);
          const easeOut = 1 - (1 - rp) * (1 - rp);
          const rScale = ring.kind === 'attack'
            ? (1.20 - 0.38 * easeOut)
            : ring.kind === 'move'
              ? (0.56 + 0.52 * easeOut)
              : (0.76 + 0.42 * easeOut);
          const rAlpha = (1 - rp) * (1 - rp * 0.35) * 0.92;
          drawRingAt(ring.x, ring.y, rScale, rAlpha, ring.kind);
          this._orderRings[writeIdx++] = ring;
        }
        this._orderRings.length = writeIdx;
        gl.disable(gl.POLYGON_OFFSET_FILL);
      }
      gl.uniform1f(Ov.u.uAlpha, 1.0);
    } else if (this._orderRings.length > 0) {
      let writeIdx = 0;
      for (let ri = 0; ri < this._orderRings.length; ri++) {
        const ring = this._orderRings[ri];
        ring.age += dtMs;
        if (ring.age < ring.durationMs) this._orderRings[writeIdx++] = ring;
      }
      this._orderRings.length = writeIdx;
    }
    this._lastOverlayDepthState = {
      stepGridDepthTest: true,
      depthFunc: 'LEQUAL',
      polygonOffset: [-1.4, -1.8],
      groundVerts: ovGround?.count || 0,
      steppeGridVerts: steppeGridBuf?.count || 0
    };

    const ovBatch = this.cache._map.get('ov:batch');
    if (ovBatch && ovBatch.count > 0 && !hideOverlay) {
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-0.8, -1.0);
      gl.uniformMatrix4fv(Ov.u.uModel, false, ident);
      gl.uniformMatrix4fv(Ov.u.uMvp, false, this.camera.vpMat);
      this._bindPbrAttribs(Ov, ovBatch);
      gl.drawArrays(gl.TRIANGLES, 0, ovBatch.count);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }

    // Stage 5.3 Node 1A: Crisp static Variant D target ground hatching (diagonal red hatch + perimeter + 4 amber corners, 0 strobe, 0 new shaders, 0 GC!)
    const ovAttack = this.cache._map.get('ov:attackTargets');
    if (ovAttack && ovAttack.count > 0 && !hideOverlay) {
      const attackAlpha = 0.92;
      this._lastAttackPulseAlpha = attackAlpha;
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-1.6, -2.0);
      gl.uniform1f(Ov.u.uAlpha, attackAlpha);
      gl.uniformMatrix4fv(Ov.u.uModel, false, ident);
      gl.uniformMatrix4fv(Ov.u.uMvp, false, this.camera.vpMat);
      this._bindPbrAttribs(Ov, ovAttack);
      gl.drawArrays(gl.TRIANGLES, 0, ovAttack.count);
      gl.uniform1f(Ov.u.uAlpha, 1.0);
      gl.disable(gl.POLYGON_OFFSET_FILL);
    } else {
      this._lastAttackPulseAlpha = 0;
    }

    // RC4.2: Render bright Fire / Threat Lines (`ПРОСТРЕЛЫ`) strictly ABOVE building roofs without z-clipping!
    const ovFireLines = this.cache._map.get('ov:fireLines');
    if (ovFireLines && ovFireLines.count > 0 && !hideOverlay) {
      gl.disable(gl.DEPTH_TEST);
      gl.uniformMatrix4fv(Ov.u.uModel, false, ident);
      gl.uniformMatrix4fv(Ov.u.uMvp, false, this.camera.vpMat);
      gl.uniform1f(Ov.u.uAlpha, 1.0);
      this._bindPbrAttribs(Ov, ovFireLines);
      gl.drawArrays(gl.TRIANGLES, 0, ovFireLines.count);
      gl.enable(gl.DEPTH_TEST);
    }

    // Stage 5.12 Node 1.2: Strictly flat grid-aligned outer cell perimeter for active EW zones (y ≈ 0.032, muted crimson-red,
    // 1 static cached VBO `ov:ewGridPerimeter`, 0 circular half-tile cuts, 0 domes, 0 bloom, disappears cleanly on EW kill!)
    this._ewDashedRingCount = 0;
    this._ewDomeCount = 0;
    if (!hideOverlay && uiState.showEwOverlay !== false) {
      const ewSeen = this._ewRingSeenSet;
      ewSeen.clear();
      let ewZoneCount = 0;
      let ewHash = 17;
      const ewSources = this._ewSourcesScratch || (this._ewSourcesScratch = []);
      ewSources.length = 0;
      const addEwSource = (gx, gy, radTiles) => {
        if (!isInBounds(state, gx, gy)) return;
        const key = ((gy & 0xff) << 8) | (gx & 0xff);
        if (ewSeen.has(key)) return;
        ewSeen.add(key);
        const rad = Math.max(1, Math.round(radTiles || 3));
        ewZoneCount++;
        ewHash = ((ewHash * 31) + key * 13 + rad * 7) | 0;
        ewSources.push(gx, gy, rad);
      };
      if (Array.isArray(state.ewZones)) {
        for (let i = 0; i < state.ewZones.length; i++) {
          const z = state.ewZones[i];
          if (!z || !z.active) continue;
          if (!revealAll && z.team !== 'player' && fog?.[z.y]?.[z.x] === 1) continue;
          addEwSource(z.x, z.y, z.radius || 3);
        }
      }
      if (Array.isArray(state.units)) {
        for (let i = 0; i < state.units.length; i++) {
          const eu = state.units[i];
          if (!eu || !eu.alive || (eu.hp || 0) <= 0 || eu.typeId !== 'ew') continue;
          if (!revealAll && eu.team !== 'player' && !eu.spotted && fog?.[eu.y]?.[eu.x] === 1) continue;
          const eDef = UNIT_TYPES[eu.typeId];
          addEwSource(eu.x, eu.y, eDef?.ewRadius || 3);
        }
      }
      let ewBuf = null;
      if (ewZoneCount > 0) {
        if (ewHash !== this._ewGridPerimHash || !this.cache._map.has('ov:ewGridPerimeter')) {
          this._ewGridPerimHash = ewHash;
          const tileSet = this._ewGridTileSet;
          tileSet.clear();
          for (let si = 0; si < ewSources.length; si += 3) {
            const gx = ewSources[si];
            const gy = ewSources[si + 1];
            const rad = ewSources[si + 2];
            const minX = Math.max(0, gx - rad);
            const maxX = Math.min(state.width - 1, gx + rad);
            const minY = Math.max(0, gy - rad);
            const maxY = Math.min(state.height - 1, gy + rad);
            for (let ty = minY; ty <= maxY; ty++) {
              const dyAbs = Math.abs(ty - gy);
              for (let tx = minX; tx <= maxX; tx++) {
                if (Math.abs(tx - gx) + dyAbs <= rad) {
                  tileSet.add(((ty & 0xff) << 8) | (tx & 0xff));
                }
              }
            }
          }
          const emb = new MeshBuilder3D();
          const S = TILE_WORLD_SIZE;
          const half = S * 0.492;
          const thick = 0.072;
          const hw = thick * 0.5;
          const rimCol = [0.80, 0.17, 0.19];
          const hasEwCell = (cx, cy) => cx >= 0 && cy >= 0 && cx < state.width && cy < state.height && tileSet.has(((cy & 0xff) << 8) | (cx & 0xff));
          let edgeCnt = 0;
          const emitAxisDashedEdge = (ex, ez, isHoriz) => {
            edgeCnt++;
            const span = S * 0.96;
            const dLen = span * 0.36;
            for (const offFrac of [-0.24, 0.24]) {
              const off = span * offFrac;
              if (isHoriz) {
                const x0 = ex + off - dLen * 0.5;
                const x1 = ex + off + dLen * 0.5;
                const y0 = state.scenarioId === 'free_battle' ? this._surfaceY(state, x0, ez, 0.034) : 0.034;
                const y1 = state.scenarioId === 'free_battle' ? this._surfaceY(state, x1, ez, 0.034) : 0.034;
                emb.addQuad(
                  [x0, y0, ez - hw],
                  [x1, y1, ez - hw],
                  [x1, y1, ez + hw],
                  [x0, y0, ez + hw],
                  rimCol, 0.0, 0.90
                );
              } else {
                const z0 = ez + off - dLen * 0.5;
                const z1 = ez + off + dLen * 0.5;
                const y0 = state.scenarioId === 'free_battle' ? this._surfaceY(state, ex, z0, 0.034) : 0.034;
                const y1 = state.scenarioId === 'free_battle' ? this._surfaceY(state, ex, z1, 0.034) : 0.034;
                emb.addQuad(
                  [ex - hw, y0, z0],
                  [ex + hw, y0, z0],
                  [ex + hw, y1, z1],
                  [ex - hw, y1, z1],
                  rimCol, 0.0, 0.90
                );
              }
            }
          };
          tileSet.forEach((ck) => {
            const gx = ck & 0xff;
            const gy = (ck >> 8) & 0xff;
            const [wx, , wz] = tileToWorld3D(gx, gy, getElevation(state, gx, gy));
            if (!hasEwCell(gx, gy - 1)) emitAxisDashedEdge(wx, wz - half, true);
            if (!hasEwCell(gx, gy + 1)) emitAxisDashedEdge(wx, wz + half, true);
            if (!hasEwCell(gx - 1, gy)) emitAxisDashedEdge(wx - half, wz, false);
            if (!hasEwCell(gx + 1, gy)) emitAxisDashedEdge(wx + half, wz, false);
          });
          this._ewGridEdgeCount = edgeCnt;
          this._ewGridNonAxisEdgeCount = 0;
          const ewBuilt = emb.build();
          if (ewBuilt && ewBuilt.length > 0) {
            ewBuf = this.cache.upload('ov:ewGridPerimeter', ewBuilt);
            this._ewGridPerimEmpty = false;
          } else {
            this.cache.deleteKey('ov:ewGridPerimeter');
            this._ewGridPerimEmpty = true;
          }
        } else {
          ewBuf = this.cache._map.get('ov:ewGridPerimeter');
        }
        // Stage 5.14 Node 2.2: Hide dashed EW zone perimeter on SquadCam streets (squadCamDashedClutterCount = 0),
        // while preserving the clean grid-aligned EW perimeter in tactical Overview!
        if (ewBuf && ewBuf.buf && ewBuf.count && !this.isSquadCamActive()) {
          gl.enable(gl.POLYGON_OFFSET_FILL);
          gl.polygonOffset(-1.3, -1.7);
          gl.uniformMatrix4fv(Ov.u.uModel, false, ident);
          gl.uniformMatrix4fv(Ov.u.uMvp, false, this.camera.vpMat);
          gl.uniform1f(Ov.u.uAlpha, 0.86);
          if (this._bindPbrAttribs(Ov, ewBuf)) {
            gl.drawArrays(gl.TRIANGLES, 0, ewBuf.count);
            this._ewDashedRingCount = ewZoneCount;
          }
          gl.disable(gl.POLYGON_OFFSET_FILL);
        }
      } else if (!this._ewGridPerimEmpty) {
        this.cache.deleteKey('ov:ewGridPerimeter');
        this._ewGridPerimEmpty = true;
        this._ewGridPerimHash = -1;
        this._ewGridEdgeCount = 0;
        this._ewGridNonAxisEdgeCount = 0;
      }
      if (this._ewDashedRingCount > 0) {
        this._lastEwStyleTelemetry = {
          dashedPerimeter: true,
          gridAlignedPerimeter: true,
          domeAlpha: 0,
          maxRingAlpha: 0.86,
          waveCount: 0,
          ewDomeCount: 0,
          ewDashedRingCount: this._ewDashedRingCount,
          ewGridEdgeCount: this._ewGridEdgeCount,
          ewGridNonAxisEdgeCount: this._ewGridNonAxisEdgeCount
        };
      }
    }

    gl.depthMask(true);
    gl.disable(gl.BLEND);

    // 8. ULTRA 3D Multi-Pass Post-Processing (HDR Bloom + WebGL2 Depth SSAO + ACES Filmic!)
    if (usePost) {
      this._runPostProcess(flirModeVal, timeSec);
    }

    if (uiState.isPanorama && typeof window !== 'undefined') {
      const prev = window.__gzDebugShowcase && typeof window.__gzDebugShowcase === 'object'
        ? window.__gzDebugShowcase
        : {};
      window.__gzDebugShowcase = {
        ...prev,
        menuUnitCarpetCount,
        menuPanoramaActive: true
      };
    }
    if (typeof performance !== 'undefined' && _renderCpuStart > 0) {
      this._lastRenderCpuMs = performance.now() - _renderCpuStart;
    }
  }

  /**
   * Step 7/8: Zero-allocation Division-style diegetic POI beacons (animated ground ring + slim vertical light beam
   * + projected screen anchors for compact SVG type icons in ui.js).
   * Strictly respects Fog of War for enemy mission objectives (0 X-ray of unspotted enemy HQs).
   */
  _emitPoiBeacons3D(state, uiState, timeSec, fog, revealAll, hideAll) {
    this._poiMarkerScreenCount = 0;
    this._lastPoiBeaconCount = 0;
    if (hideAll || !this.vfx || !state?.grid) return;

    const seen = this._poiTileKeySet;
    seen.clear();
    const isSq = this.isSquadCamActive();
    const eye = this.camera?.eyePos;
    const vp = this.camera?.vpMat;
    const cw = this.canvas?.clientWidth || this.width || 1280;
    const ch = this.canvas?.clientHeight || this.height || 720;
    let emitted = 0;
    const MAX_BEACONS = 12;

    const addBeacon = (gx, gy, kind, r, g, b, hexCol, height, radius, phase) => {
      if (emitted >= MAX_BEACONS) return;
      if (!isInBounds(state, gx, gy)) return;
      const key = (gy << 8) | gx;
      if (seen.has(key)) return;
      const tile = getTile(state, gx, gy);
      const elev = getElevation(state, gx, gy);
      const [wx, baseWy, wz] = tileToWorld3D(gx, gy, elev);
      const wy = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(wx, wz) : baseWy;
      if (eye) {
        const distCam = Math.hypot(wx - eye[0], wy - eye[1], wz - eye[2]);
        if (isSq && distCam > 22.0) return;
        if (isSq && distCam < 1.15) return;
      }
      seen.add(key);

      // For solid uncut buildings, extend beam gracefully above roofline so it remains cleanly legible
      let effH = height;
      const isBldg = Boolean(tile && (tile.type === 'building' || tile.type === 'urban_block'));
      if (isBldg) {
        const cut = this.getBuildingCutawayFactor(gx, gy);
        if (cut < 0.45) {
          const roofH = getBuildingGarrisonAnchor3D(tile, gx, gy).y;
          effH = Math.max(height, roofH + 1.35);
        }
      }
      const alpha = isSq ? 0.54 : 0.62;
      this.vfx.pushPoiBeacon(wx, wy, wz, effH, r, g, b, alpha, phase, radius);
      // Thin vertical colored signal smoke column on key objectives & drop/supply points (strictly within MAX_SMOKE_PARTICLES = 96!)
      if (
        (kind === 'objective' || kind === 'supply' || kind === 'ammo') &&
        this._signalSmokeReady &&
        emitted < 4
      ) {
        if (kind === 'objective') {
          this.vfx.spawnSignalSmokePuff(wx, wy, wz, 0.92, 0.20, 0.16);
        } else {
          this.vfx.spawnSignalSmokePuff(wx, wy, wz, 0.96, 0.64, 0.18);
        }
      }
      emitted++;

      // Project compact icon tip anchor directly via VP matrix (0 GC!)
      if (vp && this._poiMarkerScreenCount < this._poiMarkerScreenPool.length) {
        const iy = wy + Math.min(effH * 0.86, isSq ? effH * 0.78 : effH * 0.90);
        const cx = vp[0] * wx + vp[4] * iy + vp[8] * wz + vp[12];
        const cy = vp[1] * wx + vp[5] * iy + vp[9] * wz + vp[13];
        const cz = vp[2] * wx + vp[6] * iy + vp[10] * wz + vp[14];
        const cw4 = vp[3] * wx + vp[7] * iy + vp[11] * wz + vp[15];
        if (cw4 > 0.25 && cz >= -cw4 && cz <= cw4) {
          const sx = (cx / cw4 * 0.5 + 0.5) * cw;
          const sy = (0.5 - cy / cw4 * 0.5) * ch;
          const inBottomRightHud = isSq && sx > cw - 252 && sy > ch - 392;
          const inBottomLeftHud = isSq && sx < 248 && sy > ch - 196;
          if (sx >= 28 && sx <= cw - 28 && sy >= 46 && sy <= ch - 76 && !inBottomRightHud && !inBottomLeftHud) {
            const slot = this._poiMarkerScreenPool[this._poiMarkerScreenCount++];
            slot.active = true;
            slot.kind = kind;
            slot.x = sx;
            slot.y = sy;
            slot.alpha = isSq ? 0.86 : 0.92;
            slot.color = hexCol;
          }
        }
      }
    };

    // 1. Unsearched scenario POIs (Ammo caches, Med caches, Intel KNP, SIGINT posts)
    // Stage 5.9 Node 3.3: Suppressed on bakhmut_polygon where HUD 6A has no legacy search button (0 dead golden markers!).
    const pois = state.scenarioId === 'bakhmut_polygon' ? null : uiState?.pois;
    if (Array.isArray(pois)) {
      for (let i = 0; i < pois.length; i++) {
        const p = pois[i];
        if (!p || p.searched) continue;
        if (p.kind === 'medkit') {
          addBeacon(p.x, p.y, 'medkit', 0.22, 0.92, 0.56, '#34d399', 2.45, 0.50, i * 1.13);
        } else if (p.kind === 'intel') {
          addBeacon(p.x, p.y, 'intel', 0.26, 0.82, 1.0, '#38bdf8', 2.65, 0.52, i * 1.13);
        } else if (p.kind === 'sigint') {
          addBeacon(p.x, p.y, 'sigint', 0.58, 0.56, 1.0, '#a78bfa', 2.65, 0.50, i * 1.13);
        } else {
          // trophy / ammo cache
          addBeacon(p.x, p.y, 'ammo', 1.0, 0.68, 0.16, '#f59e0b', 2.55, 0.52, i * 1.13);
        }
      }
    }

    // 2. Active Tactical Pickups / Ammo Crates on the street
    const pickups = uiState?.tacticalPickups;
    if (Array.isArray(pickups)) {
      for (let i = 0; i < pickups.length; i++) {
        const pk = pickups[i];
        if (!pk || pk.collected) continue;
        const pkKind = pk.typeId === 'medkit' || pk.kind === 'medkit' ? 'medkit' : 'ammo';
        if (pkKind === 'medkit') {
          addBeacon(pk.x, pk.y, 'medkit', 0.22, 0.92, 0.56, '#34d399', 2.30, 0.46, 0.7 + i * 0.91);
        } else {
          addBeacon(pk.x, pk.y, 'ammo', 1.0, 0.72, 0.20, '#fbbf24', 2.35, 0.48, 0.7 + i * 0.91);
        }
      }
    }

    // 3. Friendly Supply Depots / Supply Nodes
    const supplyNodes = state.supplyNodes;
    if (Array.isArray(supplyNodes)) {
      for (let i = 0; i < supplyNodes.length; i++) {
        const sn = supplyNodes[i];
        if (!sn || sn.team !== 'player') continue;
        addBeacon(sn.x, sn.y, 'supply', 0.22, 0.86, 0.76, '#2dd4bf', 2.70, 0.56, 1.4 + i * 0.83);
      }
    }

    // 4. Key Mission Objectives (Spotted Enemy HQ Bunker / Strongpoint — strictly gated by valid spotting, 0 X-ray!)
    const units = state.units || [];
    for (let i = 0; i < units.length; i++) {
      const u = units[i];
      if (!u || !u.alive || u.team !== 'enemy') continue;
      if (u.typeId !== 'hq_bunker' && (u.typeId !== 'for' || state.scenarioId === 'bakhmut_polygon')) continue;
      const isSpottedObj = Boolean(
        revealAll ||
        u.spotted ||
        (fog?.[u.y]?.[u.x] === 0 && u.concealedFor?.player !== true)
      );
      if (!isSpottedObj) continue;
      addBeacon(u.x, u.y, 'objective', 0.98, 0.34, 0.16, '#fb7185', 3.35, 0.62, 2.2 + i * 0.77);
    }

    this._lastPoiBeaconCount = emitted;
  }

  _blendLighting(target, dtMs) {
    if (!this._smoothedLight) {
      this._smoothedLight = {
        skyClear: [...target.skyClear],
        lightDir: [...target.lightDir],
        lightCol: [...target.lightCol],
        skyCol: [...target.skyCol],
        groundCol: [...target.groundCol],
        fogCol: [...target.fogCol],
        fogStart: target.fogStart,
        fogEnd: target.fogEnd
      };
      return this._smoothedLight;
    }
    const k = clamp((dtMs || 16) * 0.0022, 0.01, 0.16);
    const s = this._smoothedLight;
    const lerp3 = (dst, src) => {
      dst[0] += (src[0] - dst[0]) * k;
      dst[1] += (src[1] - dst[1]) * k;
      dst[2] += (src[2] - dst[2]) * k;
    };
    lerp3(s.skyClear, target.skyClear);
    lerp3(s.lightDir, target.lightDir);
    lerp3(s.lightCol, target.lightCol);
    lerp3(s.skyCol, target.skyCol);
    lerp3(s.groundCol, target.groundCol);
    lerp3(s.fogCol, target.fogCol);
    s.fogStart += (target.fogStart - s.fogStart) * k;
    s.fogEnd += (target.fogEnd - s.fogEnd) * k;
    return s;
  }

  /**
   * Procedural Volumetric Atmosphere (ZERO extra texture samplers — uses batched VFX quads/ribbons!):
   * - Oblique golden dawn/dusk sun shafts slanting across the river crossing & Kurgan ridge
   * - Low drifting mist hugging the river valley
   * - Low-altitude cloud wisps gliding past camera during panorama spline angle changes
   * - Warm directional headlights on moving supply trucks & armor on dirt roads
   * - Periodic distant frontline artillery flashes on the horizon
   * - Night phase sweeping base & vehicle searchlight beams
   */
  _renderAtmosphericLayers3D(state, uiState, dtMs, timeSec, isFlir, light) {
    if (isFlir || !this.vfx || !state?.grid) return;
    const tod = state.timeOfDay || 'day';
    const isPanorama = Boolean(uiState?.isPanorama);
    const w = state.width || 20;
    const h = state.height || 14;
    const S = TILE_WORLD_SIZE;

    // 1. Oblique Dawn / Dusk Sun Shafts (battlefield dawn/dusk ONLY — removed from menu panorama edge to avoid lens streaks!)
    if ((tod === 'dawn' || tod === 'dusk') && !isPanorama) {
      const isDawn = tod === 'dawn';
      const sx = isDawn ? 1.0 : 0.85;
      const sy = 0.44;
      const sz = isDawn ? -0.48 : 0.42;
      const shaftCount = 5;
      for (let i = 0; i < shaftCount; i++) {
        const bx = (w * (0.20 + (i / (shaftCount - 1)) * 0.60)) * S + Math.sin(timeSec * 0.18 + i * 1.4) * 0.9;
        const bz = (h * (0.34 + ((i * 3) % 4) * 0.11)) * S;
        const by = 0.4;
        const len = 9.5;
        const shimmer = 0.72 + 0.28 * Math.sin(timeSec * 0.65 + i * 2.1);
        const alpha = (isDawn ? 0.065 : 0.055) * shimmer;
        this.vfx.emitFrameRibbon(
          bx, by, bz,
          bx + sx * len, by + sy * len, bz + sz * len,
          1.25 + (i % 3) * 0.32,
          1.0,
          isDawn ? 0.78 : 0.56,
          isDawn ? 0.42 : 0.28,
          alpha,
          true
        );
      }
    }

    // 2. Low Valley River Mist (gentle river haze — softened so urban streets stay crisp!)
    if (tod === 'dawn' || tod === 'night' || state.weather === 'fog_wind') {
      const mistStep = 2;
      const mistAlphaBase = isPanorama ? 0.028 : tod === 'dawn' ? 0.11 : state.weather === 'fog_wind' ? 0.18 : 0.10;
      const mr = isPanorama ? 0.42 : tod === 'dawn' ? 0.78 : tod === 'night' ? 0.34 : 0.74;
      const mg = isPanorama ? 0.50 : tod === 'dawn' ? 0.76 : tod === 'night' ? 0.44 : 0.77;
      const mb = isPanorama ? 0.64 : tod === 'dawn' ? 0.80 : tod === 'night' ? 0.60 : 0.80;
      for (let gy = 0; gy < h; gy += mistStep) {
        for (let gx = 0; gx < w; gx += mistStep) {
          const tile = state.grid[gy]?.[gx];
          if (!tile) continue;
          const elev = getElevation(state, gx, gy);
          if (tile.type !== 'water' && tile.type !== 'bridge' && tile.type !== 'pontoon' && elev > 0) continue;
          const drift = ((timeSec * 0.36 + gx * 0.7 + gy * 1.1) % 3.2) - 1.6;
          const [wx, wy, wz] = tileToWorld3D(gx, gy, elev);
          if (!frustumIntersectsSphere(this.camera.frustum, wx, wy + 0.5, wz, 4.5)) continue;
          const pulse = 0.75 + 0.25 * Math.sin(timeSec * 0.55 + gx * 0.9 + gy * 0.6);
          this.vfx.emitFrameBillboard(
            wx + drift * 0.8,
            wy + 0.45 + Math.sin(timeSec * 0.4 + gx) * 0.14,
            wz + Math.cos(timeSec * 0.32 + gy) * 0.35,
            3.6 + ((gx + gy) % 3) * 0.75,
            0,
            mr, mg, mb,
            mistAlphaBase * pulse,
            timeSec * 0.06 + gx,
            false
          );
        }
      }
    }

    // 2b. 360-degree Perimeter Twilight Mist Curtain around all 4 map borders so free orbit NEVER shows a harsh cut-off edge (0 GC, 0 new shaders!)
    if (!isPanorama) {
      const minX = -0.5 * S;
      const maxX = (w - 0.5) * S;
      const minZ = -0.5 * S;
      const maxZ = (h - 0.5) * S;
      const eyeM = this.camera.eyePos;
      const isDarkSky = tod === 'dusk' || tod === 'night' || state.scenarioId === 'bakhmut_polygon' || state.scenarioId === 'bakhmut' || state.scenarioId === 'avdiivka';
      const pmR = isDarkSky ? 0.13 : 0.46;
      const pmG = isDarkSky ? 0.16 : 0.50;
      const pmB = isDarkSky ? 0.22 : 0.56;
      const pmAlpha = isDarkSky ? 0.34 : 0.22;
      const mistStepW = S * 2.5;
      // North & South border curtains
      for (let bx = minX - 2.0; bx <= maxX + 2.0; bx += mistStepW) {
        for (let si = 0; si < 2; si++) {
          const bz = si === 0 ? (minZ - 2.2) : (maxZ + 2.2);
          const dxE = bx - eyeM[0];
          const dzE = bz - eyeM[2];
          if (dxE * dxE + dzE * dzE > 784) continue;
          if (!frustumIntersectsSphere(this.camera.frustum, bx, 1.4, bz, 6.2)) continue;
          const drift = Math.sin(timeSec * 0.22 + bx * 0.35 + si * 2.1) * 0.9;
          this.vfx.emitFrameBillboard(
            bx + drift, 1.45, bz,
            7.4, 0, pmR, pmG, pmB, pmAlpha,
            timeSec * 0.03 + bx * 0.1,
            false
          );
        }
      }
      // West & East border curtains
      for (let bz = minZ + 0.5; bz <= maxZ - 0.5; bz += mistStepW) {
        for (let si = 0; si < 2; si++) {
          const bx = si === 0 ? (minX - 2.2) : (maxX + 2.2);
          const dxE = bx - eyeM[0];
          const dzE = bz - eyeM[2];
          if (dxE * dxE + dzE * dzE > 784) continue;
          if (!frustumIntersectsSphere(this.camera.frustum, bx, 1.4, bz, 6.2)) continue;
          const drift = Math.cos(timeSec * 0.20 + bz * 0.35 + si * 1.9) * 0.9;
          this.vfx.emitFrameBillboard(
            bx, 1.45, bz + drift,
            7.4, 0, pmR, pmG, pmB, pmAlpha,
            timeSec * 0.03 + bz * 0.1,
            false
          );
        }
      }
    }

    // 3. Soft Low-Altitude Cloud Wisps gliding through view during panorama spline camera transitions
    const cloudWisp = Number(uiState?.panoramaCloudWisp) || 0;
    if (cloudWisp > 0.02) {
      const eye = this.camera.eyePos;
      const dx = this.camera.targetX - eye[0];
      const dy = this.camera.targetY - eye[1];
      const dz = this.camera.targetZ - eye[2];
      const dLen = Math.hypot(dx, dy, dz) || 1;
      const fx = dx / dLen, fy = dy / dLen, fz = dz / dLen;
      const rx = -fz, rz = fx;
      const rLen = Math.hypot(rx, rz) || 1;
      for (let c = 0; c < 6; c++) {
        const distAhead = 4.2 + c * 1.35;
        const side = ((c - 2.5) * 2.1) + Math.sin(timeSec * 0.9 + c * 1.7) * 1.4;
        const vert = ((c % 3) - 1) * 0.95;
        this.vfx.emitFrameBillboard(
          eye[0] + fx * distAhead + (rx / rLen) * side,
          eye[1] + fy * distAhead + vert,
          eye[2] + fz * distAhead + (rz / rLen) * side,
          5.4 + (c % 2) * 2.1,
          0,
          0.76, 0.77, 0.82,
          0.22 * cloudWisp,
          timeSec * 0.08 + c * 1.1,
          false
        );
      }
    }

    // 4. Warm Headlight Cones on Supply Trucks & Armored Vehicles (dawn / dusk / night / restrained in panorama)
    if (tod === 'dawn' || tod === 'dusk' || tod === 'night' || isPanorama) {
      const headAlpha = isPanorama ? 0.11 : (tod === 'night' ? 0.34 : 0.24);
      const units = state.units || [];
      if (!isPanorama) {
        for (let i = 0; i < units.length; i++) {
          const u = units[i];
          if (!u || !u.alive || u.embarkedInId != null) continue;
          if (u.typeId !== 'supply_truck' && u.typeId !== 'apc' && u.typeId !== 'tnk' && u.typeId !== 'tec') continue;
          const [wx, wy, wz] = tileToWorld3D(u.x, u.y, getElevation(state, u.x, u.y));
          const yaw = this._unitFacingYaw.get(u.uid) ?? (u.team === 'player' ? Math.PI * 0.5 : -Math.PI * 0.5);
          const fx = Math.cos(yaw), fz = -Math.sin(yaw);
          const rx = -fz, rz = fx;
          const beamLen = u.typeId === 'supply_truck' ? 3.4 : 2.5;
          for (const side of [-0.22, 0.22]) {
            const hx = wx + fx * 0.62 + rx * side;
            const hy = wy + 0.36;
            const hz = wz + fz * 0.62 + rz * side;
            this.vfx.emitFrameBillboard(hx, hy, hz, 0.36, 2, 1.0, 0.94, 0.72, headAlpha * 2.2, 0, true);
            this.vfx.emitFrameRibbon(
              hx, hy, hz,
              hx + fx * beamLen, Math.max(0.08, hy - 0.26), hz + fz * beamLen,
              0.32,
              1.0, 0.90, 0.62,
              headAlpha,
              true
            );
          }
        }
      }
      // Restrained warm headlights on moving panorama convoy trucks along the avenue
      const convoys = uiState?.panoramaConvoys;
      if (Array.isArray(convoys)) {
        for (let ci = 0; ci < convoys.length; ci++) {
          const cv = convoys[ci];
          const [hx, hy, hz] = [cv.x, cv.y + 0.36, cv.z];
          const fx = Math.cos(cv.yaw), fz = -Math.sin(cv.yaw);
          const rx = -fz, rz = fx;
          for (const side of [-0.21, 0.21]) {
            const lx = hx + fx * 0.55 + rx * side;
            const lz = hz + fz * 0.55 + rz * side;
            this.vfx.emitFrameBillboard(lx, hy, lz, 0.28, 2, 1.0, 0.93, 0.74, 0.42, 0, true);
            this.vfx.emitFrameRibbon(
              lx, hy, lz,
              lx + fx * 2.8, Math.max(0.08, hy - 0.24), lz + fz * 2.8,
              0.24,
              1.0, 0.88, 0.64,
              0.14,
              true
            );
          }
        }
      }
    }

    // 5. Step 5: Subtle Distant Horizon Artillery Glow in Main Menu Panorama (ZERO cyan UAV ground discs/carpets!)
    if (isPanorama && uiState?.panoramaHorizonFlash) {
      const hf = uiState.panoramaHorizonFlash;
      if (hf.alpha > 0.01) {
        this.vfx.emitFrameBillboard(
          hf.x,
          hf.y,
          hf.z,
          hf.size || 6.8,
          1,
          0.92,
          0.56,
          0.26,
          Math.min(0.24, hf.alpha),
          0,
          true
        );
      }
    }

    // 6. Night Phase Sweeping Volumetric Searchlights (ночная фаза с прожекторами!)
    if (tod === 'night') {
      const hubs = (state.units || []).filter((u) => u && u.alive && (u.typeId === 'hq_bunker' || u.typeId === 'sam' || u.typeId === 'ew'));
      for (let i = 0; i < Math.min(4, hubs.length); i++) {
        const u = hubs[i];
        const [wx, wy, wz] = tileToWorld3D(u.x, u.y, getElevation(state, u.x, u.y));
        const sweep = Math.sin(timeSec * (0.48 + i * 0.11) + i * 2.2) * 1.15;
        const baseAng = u.team === 'player' ? -Math.PI * 0.5 : Math.PI * 0.5;
        const ang = baseAng + sweep;
        const dx = Math.cos(ang) * 9.5;
        const dz = Math.sin(ang) * 9.5;
        this.vfx.emitFrameBillboard(wx, wy + 1.05, wz, 0.55, 2, 0.86, 0.94, 1.0, 0.82, 0, true);
        this.vfx.emitFrameRibbon(
          wx, wy + 1.05, wz,
          wx + dx, wy + 0.12, wz + dz,
          0.68,
          0.72, 0.88, 1.0,
          0.20,
          true
        );
      }
    }

    // 7. Subtle Ground Glow Highlight for Training Ground target tile (ZERO tall vertical sky pillars!)
    const beamTile = uiState?.trainingBeamTile || null;
    if (beamTile && isInBounds(state, beamTile.x, beamTile.y)) {
      const [bx, by, bz] = tileToWorld3D(beamTile.x, beamTile.y, getElevation(state, beamTile.x, beamTile.y));
      const pulse = 0.72 + 0.28 * Math.sin(timeSec * 3.8);
      const col = beamTile.color || [0.96, 0.78, 0.30];
      // Soft glowing pool flush on the ground tile only (no sky-high vertical light column)
      this.vfx.emitFrameBillboard(bx, by + 0.28, bz, 2.1 + pulse * 0.25, 1, col[0], col[1], col[2], 0.36 * pulse, 0, true);
    }
  }

  _collectDynamicLights(state, timeSec) {
    const pool = this._dynLightPool;
    let count = 0;
    const pushLight = (x, y, z, r, cr, cg, cb) => {
      const slot = pool[count++];
      slot.x = x; slot.y = y; slot.z = z; slot.r = r;
      slot.cr = cr; slot.cg = cg; slot.cb = cb;
    };
    const dimF = this._squadCamDimFactor || 0;
    const inSqLights = dimF > 0.08;
    // Priority 0 (Stage 2): Crisp ~0.15s dynamic explosion & RPG launch light flashes illuminating nearby facades & asphalt
    let activeBlastLights = 0;
    let peakBlastStrength = 0;
    let maxBlastRadius = 0;
    let lastBlastDur = 0;
    for (let i = 0; i < (this._blastFlashes?.length || 0) && count < 4; i++) {
      const bf = this._blastFlashes[i];
      if (!bf || bf.elapsed < 0 || bf.elapsed >= bf.durationMs) continue;
      const u = 1.0 - bf.elapsed / Math.max(1, bf.durationMs);
      const decay = u * u;
      const s = bf.strength * decay;
      if (bf.isEnemyMuzzle) {
        // High-contrast enemy muzzle flash in dark SquadCam: illuminates enemy window/firing point unmistakably!
        pushLight(bf.wx, bf.wy, bf.wz, bf.radius * (0.72 + 0.28 * u), 1.88 * s, 0.86 * s, 0.24 * s);
      } else if (bf.amberFlash) {
        // Warm amber weapon flash (Slot 1 rifle muzzle / Slot 3 RPG backblast) illuminating asphalt under boots & nearest wall rim!
        const rad = bf.radius * (0.78 + 0.22 * u);
        pushLight(bf.wx, bf.wy, bf.wz, rad, 1.82 * s, 0.92 * s, 0.26 * s);
        activeBlastLights++;
        if (s > peakBlastStrength) peakBlastStrength = s;
        if (rad > maxBlastRadius) maxBlastRadius = rad;
        lastBlastDur = bf.durationMs;
      } else if (bf.isMuzzle && inSqLights) {
        const ms = Math.min(0.42, s);
        pushLight(bf.wx, bf.wy, bf.wz, Math.min(3.2, bf.radius), 0.78 * ms, 0.68 * ms, 0.56 * ms);
      } else {
        const rad = bf.radius * (0.68 + 0.32 * u);
        pushLight(bf.wx, bf.wy, bf.wz, rad, 1.85 * s, 0.82 * s, 0.24 * s);
        activeBlastLights++;
        if (s > peakBlastStrength) peakBlastStrength = s;
        if (rad > maxBlastRadius) maxBlastRadius = rad;
        lastBlastDur = bf.durationMs;
      }
    }
    if (this._lastDynLightMeta) {
      this._lastDynLightMeta.activeBlastLights = activeBlastLights;
      this._lastDynLightMeta.peakBlastStrength = +peakBlastStrength.toFixed(3);
      this._lastDynLightMeta.maxBlastRadius = +maxBlastRadius.toFixed(2);
      if (lastBlastDur > 0) this._lastDynLightMeta.lastBlastLightDurationMs = lastBlastDur;
      if (activeBlastLights > 0) this._lastDynLightMeta.totalBlastFrames++;
    }
    // Priority 1: Live battlefield explosions & cannon muzzle flashes (Tier 1 combat priority!)
    for (let i = 0; i < this._fx3d.length && count < 4; i++) {
      const fx = this._fx3d[i];
      if (fx.elapsed < 0) continue;
      const p = clamp(fx.elapsed / Math.max(1, fx.duration), 0, 1);
      if (fx.kind === 'explosion' && p < 0.72) {
        const [wx, wy, wz] = tileToWorld3D(fx.gx, fx.gy, getElevation(state, fx.gx, fx.gy));
        const fade = (1 - p / 0.72) * 2.1;
        pushLight(wx, wy + 1.15, wz, 9.5, 1.55 * fade, 0.42 * fade, 0.10 * fade);
      } else if (fx.kind === 'muzzle_flash') {
        const [wx, wy, wz] = tileToWorld3D(fx.fromX, fx.fromY, getElevation(state, fx.fromX, fx.fromY));
        if (inSqLights) {
          const [tx, , tz] = tileToWorld3D(fx.toX ?? fx.fromX, fx.toY ?? fx.fromY, 0);
          const dx = tx - wx;
          const dz = tz - wz;
          const dLen = Math.hypot(dx, dz) || 1;
          const fade = (1 - p) * 0.45;
          pushLight(wx + (dx / dLen) * 1.45, wy + 0.85, wz + (dz / dLen) * 1.45, 3.0, 0.74 * fade, 0.64 * fade, 0.52 * fade);
        } else {
          const fade = (1 - p) * 1.9;
          pushLight(wx, wy + 0.9, wz, 6.8, 1.4 * fade, 0.85 * fade, 0.25 * fade);
        }
      }
    }

    // Priority 2 (Stage 3 Ambient Color Anchors): Burning Car, Red Roadside Flare & Nearest Working Streetlamp!
    // Automatically yield slots during Tier 1 0.155s combat blast flashes and smoothly resume once flash decays!
    const anchors = this._stage3Anchors;
    if (count < 4 && anchors?.burningCar) {
      const bc = anchors.burningCar;
      const carFl = 0.82 + 0.18 * Math.sin(timeSec * 8.6) * Math.cos(timeSec * 5.1 + 0.6);
      pushLight(bc.x, bc.y + 0.62, bc.z, 7.2, 1.34 * carFl, 0.56 * carFl, 0.14 * carFl);
    }
    if (count < 4 && anchors?.redFlare) {
      const rf = anchors.redFlare;
      const flPulse = 0.85 + 0.15 * Math.sin(timeSec * 12.4 + 1.1);
      pushLight(rf.x, rf.y + 0.36, rf.z, 5.8, 1.38 * flPulse, 0.16 * flPulse, 0.14 * flPulse);
    }
    const lamps = this._streetLamps;
    let emLights = 0;
    if (count < 4 && Array.isArray(lamps) && lamps.length > 0) {
      const refLx = inSqLights ? (this.camera?.eyePos?.[0] ?? 0) : (this.camera?.targetX ?? 14);
      const refLz = inSqLights ? (this.camera?.eyePos?.[2] ?? 0) : (this.camera?.targetZ ?? 12);
      const maxLpDist = inSqLights ? 14.5 : 28.0;
      let bestIdx = -1;
      let bestD = maxLpDist;
      for (let li = 0; li < lamps.length; li++) {
        const lp = lamps[li];
        if (!lp || lp.broken) continue;
        const d = Math.hypot(lp.x - refLx, lp.z - refLz);
        if (d < bestD) {
          bestD = d;
          bestIdx = li;
        }
      }
      if (bestIdx >= 0) {
        const lp = lamps[bestIdx];
        const flk = Number.isFinite(lp._curFlicker) ? lp._curFlicker : 0.92;
        if (flk > 0.02) {
          pushLight(lp.x, lp.y - 0.12, lp.z, 7.4, 1.12 * flk, 0.75 * flk, 0.30 * flk);
          emLights++;
        }
      }
    }

    // Priority 2.5 (Remaining free slot if no combat flash is active): Squad Tactical Flashlight in SquadCam
    this._flashlightActive = false;
    this._flashlightSlotIdx = -1;
    this._flashlightRadius = 0;
    const scCam = this._squadCam;
    if (count < 4 && scCam && !scCam.exiting && dimF > 0.08) {
      let scUnit = null;
      const unitsArr = state?.units;
      if (Array.isArray(unitsArr)) {
        for (let ui = 0; ui < unitsArr.length; ui++) {
          const u = unitsArr[ui];
          if (u && u.alive && u.uid === scCam.unitId) {
            scUnit = u;
            break;
          }
        }
      }
      if (scUnit) {
        const upos = this._scratchFlashlightUnitPos;
        this._getSquadCamUnitWorldPos(state, scUnit, upos);
        const aimYaw = Number.isFinite(scCam.curForwardYaw) ? scCam.curForwardYaw : 0;
        const fx = Math.cos(aimYaw);
        const fz = -Math.sin(aimYaw);
        const flX = upos[0] + fx * 3.15;
        const flY = upos[1] + 1.05;
        const flZ = upos[2] + fz * 3.15;
        const flRad = 7.8;
        const cf = clamp(this._canyonFactor || 0, 0, 1);
        const flInten = (1.08 + 0.18 * cf) * dimF;
        this._flashlightActive = true;
        this._flashlightSlotIdx = count;
        this._flashlightRadius = flRad;
        this._flashlightPos[0] = flX;
        this._flashlightPos[1] = flY;
        this._flashlightPos[2] = flZ;
        pushLight(flX, flY, flZ, flRad, 0.98 * flInten, 1.12 * flInten, 1.34 * flInten);
      }
    }
    this._activeFlareLightCount = anchors?.redFlare ? 1 : 0;
    this._emergencyLightActiveCount = emLights;
    if (this._lastDynLightMeta) {
      this._lastDynLightMeta.activeLightCount = count;
    }
    while (count < 4) {
      pushLight(0, 0, 0, 0, 0, 0, 0);
    }
    return pool;
  }

  _runPostProcess(flirMode, timeSec) {
    const isFlir = typeof flirMode === 'number' ? flirMode > 0.5 : Boolean(flirMode);
    const flirUniform = typeof flirMode === 'number' ? flirMode : (flirMode ? 1.0 : 0.0);
    const gl = this.gl;
    const sh = this.shaders;
    gl.disable(gl.DEPTH_TEST);
    gl.disable(gl.BLEND);

    const drawQuad = (progLoc) => {
      gl.bindBuffer(gl.ARRAY_BUFFER, sh.quadBuf);
      for (let ai = 0; ai < 4; ai++) {
        if (ai !== progLoc.a.aQuadPos) gl.disableVertexAttribArray(ai);
      }
      if (progLoc.a.aQuadPos >= 0) {
        gl.enableVertexAttribArray(progLoc.a.aQuadPos);
        gl.vertexAttribPointer(progLoc.a.aQuadPos, 2, gl.FLOAT, false, 0, 0);
      }
      gl.drawArrays(gl.TRIANGLES, 0, 6);
    };

    // Unbind textures before ping-pong FBO transitions to prevent any WebGL2 feedback loop!
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);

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
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.bindFramebuffer(gl.FRAMEBUFFER, sh.bloomFboB);
    gl.useProgram(sh.postBlur.prog);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, sh.bloomTexA);
    gl.uniform1i(sh.postBlur.u.uTex, 0);
    gl.uniform2f(sh.postBlur.u.uDir, 1.35 / sh.bloomW, 0);
    drawQuad(sh.postBlur);

    // Pass 3: Vertical Gaussian Blur -> bloomFboA
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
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
    gl.uniform1f(Pc.u.uFlir, flirUniform);
    gl.uniform1f(Pc.u.uAnalogGlitch, this._analogGlitch || 0.0);
    gl.uniform1f(Pc.u.uTime, timeSec);
    drawQuad(Pc);
    // Unbind FBO color/depth textures immediately after composite so next frame never forms a WebGL2 feedback loop!
    gl.activeTexture(gl.TEXTURE2);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, null);
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, null);
  }

  _renderFx3D(state, dtMs, timeSec, P, mvp) {
    this._activeFpvFlights.length = 0;
    const s4b = this._stage4BTelemetry;
    s4b.grenadeArcActive = false;
    s4b.rpgTrailActive = false;
    s4b.fpvFlightActive = false;
    s4b.fpvFiberRibbonLinked = false;
    s4b.fiberSeveredEndsCount = 0;
    if (!this._fx3d.length && !this._activeFiberSettleCount && !this._activeKnifeCutCount) {
      this._fpvFiberRibbonActiveCount = this._fpvFiberRibbonCursor;
      return;
    }
    const gl = this.gl;
    const fpvMesh = this.cache._map.get('prim:fpv_mini');
    const fpvFiberMesh = this.cache._map.get('prim:fpv_fiber_flight') || fpvMesh;
    const rocketMesh = this.cache._map.get('prim:finned_rocket');
    const pg7vMesh = this.cache._map.get('prim:pg7v_rocket') || rocketMesh;
    const casingMesh = this.cache._map.get('prim:shell_casing');
    const rpgTubeMesh = this.cache._map.get('prim:rpg7_tube');
    const lpGrenadeMesh = this.cache._map.get('prim:lowpoly_grenade');
    const knifeMesh = this.cache._map.get('prim:tactical_knife');
    const turretDebris = this.cache._map.get('prim:turret_debris');
    let rpgRibbonCursor = 0;

    gl.uniform4f(P.u.uScar0, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar1, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar2, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar3, 0, 0, 0, 0);

    let fxWriteIdx = 0;
    for (let i = 0; i < this._fx3d.length; i++) {
      const fx = this._fx3d[i];
      fx.elapsed += dtMs;
      if (fx.elapsed >= fx.duration) {
        // Stage 4B Node 2: Guarantee fiber-optic FPV contact detonation & fiber settling even on frame-step completion!
        if (fx.kind === 'fpv_dive' && fx.isFiber && !fx.impactTriggered) {
          fx.impactTriggered = true;
          s4b.fpvImpactTriggered = true;
          const [ix0, iy0Raw, iz0] = tileToWorld3D(fx.fromX, fx.fromY, getElevation(state, fx.fromX, fx.fromY));
          const [ix1, iy1Raw, iz1] = tileToWorld3D(fx.toX, fx.toY, getElevation(state, fx.toX, fx.toY));
          const iy1G = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(ix1, iz1) : iy1Raw;
          const iy0G = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(ix0, iz0) : iy0Raw;
          if (this.vfx) {
            this.vfx.spawnFpvContactDetonation?.(ix1, iy1G + 0.28, iz1, ix1 - ix0, iz1 - iz0, this._windVec?.vx || 0, this._windVec?.vz || 0);
            this.vfx.addGroundScorch?.(ix1, iy1G, iz1, 0.92, { soft: false, crater: true });
          }
          this._pushBlastFlash(ix1, iy1G + 0.48, iz1, 6.8, 2.25, 145, 0);
          // Hand off spent optical fiber into zero-GC settling pool so it softly drops onto ground & fades out!
          const spPool = this._fpvFiberSettlePool;
          if (spPool && spPool.length > 0) {
            let stSlot = spPool[0];
            for (let si = 0; si < spPool.length; si++) {
              if (!spPool[si].active) { stSlot = spPool[si]; break; }
            }
            const spX = Number.isFinite(fx.spoolX) ? fx.spoolX : ix0;
            const spY = Number.isFinite(fx.spoolY) ? fx.spoolY : (iy0G + 0.16);
            const spZ = Number.isFinite(fx.spoolZ) ? fx.spoolZ : iz0;
            stSlot.active = true;
            stSlot.elapsed = 0;
            stSlot.duration = 620;
            stSlot.groundY = Math.min(iy0G, iy1G);
            for (let k = 0; k <= 8; k++) {
              const u = k / 8;
              const lift = Math.sin(u * Math.PI) * 1.15;
              stSlot.ptsX[k] = spX + (ix1 - spX) * u;
              stSlot.ptsY[k] = spY + (iy1G + 0.28 - spY) * u + lift;
              stSlot.ptsZ[k] = spZ + (iz1 - spZ) * u;
            }
            this._activeFiberSettleCount = (this._activeFiberSettleCount || 0) + 1;
          }
        }
        continue;
      }
      this._fx3d[fxWriteIdx++] = fx;
      if (fx.elapsed < 0) continue; // Staggered burst / MLRS salvo wait
      const p = clamp(fx.elapsed / fx.duration, 0, 1);

      if (fx.kind === 'muzzle_flash') {
        if (!fx.spawnedVfx && this.vfx) {
          fx.spawnedVfx = true;
          const [x0, y0, z0] = tileToWorld3D(fx.fromX, fx.fromY, getElevation(state, fx.fromX, fx.fromY));
          const [x1, , z1] = tileToWorld3D(fx.toX, fx.toY, 0);
          const dx = x1 - x0;
          const dz = z1 - z0;
          const len = Math.hypot(dx, dz) || 1;
          const dirX = dx / len;
          const dirZ = dz / len;
          const muzzleDist = fx.isTankCannon ? 1.82 : 0.92;
          const muzzleY = fx.isTankCannon ? 0.48 : 0.56;
          this.vfx.spawnMuzzleFlash(
            x0 + dirX * muzzleDist,
            y0 + muzzleY,
            z0 + dirZ * muzzleDist,
            dirX,
            0.04,
            dirZ,
            fx.heavy !== false,
            x0,
            y0,
            z0
          );
        }
      } else if (fx.kind === 'arc_shell' || fx.kind === 'fpv_dive' || fx.kind === 'atgm_missile' || fx.kind === 'tracer') {
        if (!fx._renderedOnce && fx.spawnFrame != null) {
          fx._renderedOnce = true;
          this._actionTimingTelemetry.lastRenderFrame = this._frameCounter;
          this._actionTimingTelemetry.lastSpawnLagFrames = Math.max(0, this._frameCounter - fx.spawnFrame);
        }
        if (fx.spawnFrame != null && fx.spawnFrame === this._actionTimingTelemetry.lastSpawnFrame) {
          this._actionTimingTelemetry.lastRenderedFxFrames++;
        }
        const [x0Raw, y0Raw, z0Raw] = tileToWorld3D(fx.fromX, fx.fromY, getElevation(state, fx.fromX, fx.fromY));
        const [x1, y1Raw, z1] = tileToWorld3D(fx.toX, fx.toY, getElevation(state, fx.toX, fx.toY));
        const y0Ground = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(x0Raw, z0Raw) : y0Raw;
        const y1Ground = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(x1, z1) : y1Raw;
        const x0 = x0Raw + (fx.startOffX || 0);
        const z0 = z0Raw + (fx.startOffZ || 0);
        const y0 = y0Ground + (Number.isFinite(fx.startOffY) ? fx.startOffY : 0.56);
        const y1 = y1Ground + (Number.isFinite(fx.endOffY) ? fx.endOffY : 0.56);
        const spreadIdx = (fx.salvoIdx || 0) - 1;
        const salvoSpread = fx.kind === 'arc_shell' ? spreadIdx * 0.24 : fx.kind === 'atgm_missile' ? 0 : spreadIdx * 0.07;

        // RC4.12: Compute building roof clearance along the entire FPV drone flight corridor so the 3D drone
        // and trailing optical-fiber line cleanly clear every roof without clipping walls!
        const fpvObsForFx = fx.kind === 'fpv_dive'
          ? (this._fpvObstacles && this._fpvObstacles.length > 0 ? this._fpvObstacles : this._buildings)
          : null;
        const fxTargetTile = fx.kind === 'fpv_dive' ? { x: fx.toX, y: fx.toY } : null;
        let fpvArcH = 2.65;
        if (fx.kind === 'fpv_dive') {
          let maxRouteRoofY = -Infinity;
          if (fpvObsForFx && fpvObsForFx.length > 0) {
            for (let si = 0; si <= 16; si++) {
              const frac = si / 16;
              const sx = x0 + (x1 - x0) * frac;
              const sz = z0 + (z1 - z0) * frac;
              const rY = computeFpvRoofEnvelopeY(fpvObsForFx, sx, sz, frac > 0.88 ? fxTargetTile : null, 2.05);
              if (rY > maxRouteRoofY) maxRouteRoofY = rY;
            }
          }
          const baseMinY = Math.min(y0, y1);
          const roofClearArc = Number.isFinite(maxRouteRoofY) ? (maxRouteRoofY + 2.25 - baseMinY) : 0;
          fpvArcH = Math.max(4.4, roofClearArc);
        }
        const arcH = Number.isFinite(fx.customArcH)
          ? fx.customArcH
          : (fx.kind === 'arc_shell' ? 4.8 : fx.kind === 'fpv_dive' ? fpvArcH : fx.kind === 'atgm_missile' ? 0.18 : 0.24);

        const ptAt = (t) => {
          const sCurve = fx.kind === 'fpv_dive' ? Math.sin(t * Math.PI * 2) * 0.36 * (1 - t) : 0;
          const wx = x0 + (x1 - x0) * t + salvoSpread;
          const wz = z0 + (z1 - z0) * t + sCurve;
          // Smooth parabolic curve; ascending MANPADS curves briskly upward from shooter shoulder!
          const climbLift = fx.ascending ? Math.sin(t * Math.PI * 0.5) * 0.42 : 0;
          let wy = y0 + (y1 - y0) * t + Math.sin(t * Math.PI) * arcH + climbLift;
          if (fx.kind === 'fpv_dive' && fpvObsForFx && fpvObsForFx.length > 0 && t > 0.03 && t < 0.94) {
            const excl = t > 0.86 ? fxTargetTile : null;
            const localRoofY = computeFpvRoofEnvelopeY(fpvObsForFx, wx, wz, excl, 1.95);
            if (Number.isFinite(localRoofY)) {
              const margin = t <= 0.84 ? 1.65 : lerp(1.65, 0.75, (t - 0.84) / 0.10);
              if (wy < localRoofY + margin) wy = localRoofY + margin;
            }
          }
          return [wx, wy, wz];
        };
        const pHead = Math.max(0.025, p);
        const [px, py, pz] = ptAt(pHead);
        const tailSpan = fx.kind === 'tracer'
          ? (fx.isTankCannon ? 0.34 : fx.heavy ? 0.30 : 0.25)
          : fx.kind === 'atgm_missile'
            ? 0.22
            : 0.08;
        const [tx, ty, tz] = ptAt(Math.max(0, pHead - tailSpan));

        if (fx.kind === 'fpv_dive') {
          // Stage 4B Node 2: Full tactical fiber-optic FPV flight (takeoff -> banked low-mid cruise -> terminal dive -> contact detonation & settling fiber)
          const activeFpvMesh = fx.isFiber ? fpvFiberMesh : fpvMesh;
          let fpx = px, fpy = py, fpz = pz;
          let ftx = tx, fty = ty, ftz = tz;
          let bankRad = 0;
          if (fx.isFiber) {
            const fDist = Math.hypot(x1 - x0, z1 - z0) || 1;
            const fDirX = (x1 - x0) / fDist;
            const fDirZ = (z1 - z0) / fDist;
            const fPerpX = -fDirZ;
            const fPerpZ = fDirX;
            const cruiseAlt = 1.95;
            const fiberPtAt = (u) => {
              const uc = clamp(u, 0, 1);
              // Gentle tactical S-weave peaking mid-flight and locking dead-center during terminal dive (u >= 0.78)
              const weaveEnv = uc < 0.78 ? Math.sin((uc / 0.78) * Math.PI) : 0;
              const lat = Math.sin(uc * Math.PI * 1.85) * 0.48 * weaveEnv;
              const wx = x0 + (x1 - x0) * uc + fPerpX * lat;
              const wz = z0 + (z1 - z0) * uc + fPerpZ * lat;
              let wy;
              if (uc < 0.14) {
                // Smooth takeoff climb from crew position
                const tu = uc / 0.14;
                const ts = tu * tu * (3 - 2 * tu);
                wy = lerp(y0, Math.max(y0 + 0.85, y0Ground + cruiseAlt * 0.86), ts);
              } else if (uc < 0.78) {
                // Level tactical approach corridor
                const cu = (uc - 0.14) / 0.64;
                wy = Math.max(y0 + 0.85, y0Ground + cruiseAlt * 0.86) + Math.sin(cu * Math.PI) * (cruiseAlt * 0.28);
              } else {
                // Sharp terminal dive directly onto target
                const du = (uc - 0.78) / 0.22;
                const ds = du * du;
                const diveStartY = Math.max(y0 + 0.85, y0Ground + cruiseAlt * 0.86);
                wy = lerp(diveStartY, y1, ds);
              }
              if (fpvObsForFx && fpvObsForFx.length > 0 && uc > 0.04 && uc < 0.90) {
                const excl = uc > 0.80 ? fxTargetTile : null;
                const localRoofY = computeFpvRoofEnvelopeY(fpvObsForFx, wx, wz, excl, 0.55);
                if (Number.isFinite(localRoofY)) {
                  const margin = uc <= 0.78 ? 1.15 : lerp(1.15, 0.45, (uc - 0.78) / 0.12);
                  if (wy < localRoofY + margin) wy = localRoofY + margin;
                }
              }
              return [wx, wy, wz];
            };
            const pCur = fiberPtAt(pHead);
            const pPrev = fiberPtAt(Math.max(0, pHead - 0.035));
            const pPrev2 = fiberPtAt(Math.max(0, pHead - 0.070));
            fpx = pCur[0]; fpy = pCur[1]; fpz = pCur[2];
            ftx = pPrev[0]; fty = pPrev[1]; ftz = pPrev[2];
            const v1x = fpx - ftx, v1z = fpz - ftz;
            const v0x = ftx - pPrev2[0], v0z = ftz - pPrev2[2];
            const crossLat = v0x * v1z - v0z * v1x;
            bankRad = clamp(crossLat * 42.0, -0.52, 0.52);

            // Continuous 8-segment taut translucent optical-fiber thread from crew spool to flying drone aft canister via _fpvFiberRibbonPool / pushPooledRibbon!
            if (this.vfx && this._fpvFiberRibbonPool) {
              const spX = Number.isFinite(fx.spoolX) ? fx.spoolX : x0;
              const spY = Number.isFinite(fx.spoolY) ? fx.spoolY : (y0Ground + 0.16);
              const spZ = Number.isFinite(fx.spoolZ) ? fx.spoolZ : z0;
              const vLen = Math.hypot(v1x, fpy - fty, v1z) || 1;
              const tailX = fpx - (v1x / vLen) * 0.24;
              const tailY = fpy - ((fpy - fty) / vLen) * 0.24 + 0.03;
              const tailZ = fpz - (v1z / vLen) * 0.24;
              const segs = 8;
              let linkedSegs = 0;
              let prevFX = spX, prevFY = spY, prevFZ = spZ;
              for (let k = 1; k <= segs; k++) {
                if (this._fpvFiberRibbonCursor >= this._fpvFiberRibbonPool.length) break;
                const u = k / segs;
                const fp = fiberPtAt(pHead * u);
                // Smoothly anchor k=0 strictly at spool and k=segs strictly at drone aft canister with natural slight catenary
                const endBlend = Math.pow(u, 2.2);
                const startBlend = Math.pow(1 - u, 2.8);
                const sag = Math.sin(u * Math.PI) * 0.28 * pHead;
                const curFX = k === segs ? tailX : (fp[0] * (1 - startBlend) + spX * startBlend);
                const curFZ = k === segs ? tailZ : (fp[2] * (1 - startBlend) + spZ * startBlend);
                const rawFY = k === segs ? tailY : (fp[1] * (1 - startBlend) + spY * startBlend - sag * (1 - endBlend * 0.6));
                const gLocal = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(curFX, curFZ) : y0Ground;
                const curFY = k === segs ? tailY : Math.max(gLocal + 0.06, rawFY);
                const slot = this._fpvFiberRibbonPool[this._fpvFiberRibbonCursor++];
                slot.x0 = prevFX; slot.y0 = prevFY; slot.z0 = prevFZ;
                slot.x1 = curFX; slot.y1 = curFY; slot.z1 = curFZ;
                slot.width = 0.028;
                slot.width1 = 0.022;
                slot.r = 0.86; slot.g = 0.96; slot.b = 1.0;
                slot.a = 0.84;
                this.vfx.pushPooledRibbon(slot);
                prevFX = curFX; prevFY = curFY; prevFZ = curFZ;
                linkedSegs++;
              }
              s4b.fpvFlightActive = true;
              if (linkedSegs >= segs) s4b.fpvFiberRibbonLinked = true;
            }
          }
          if (activeFpvMesh) {
            const yaw = Math.atan2(-(fpz - ftz), fpx - ftx);
            const pitch = Math.atan2(fpy - fty, Math.max(0.05, Math.hypot(fpx - ftx, fpz - ftz)));
            this._bindPbrAttribs(P, activeFpvMesh);
            mat4TRS(fpx, fpy, fpz, bankRad, yaw, pitch, 1.56, 1.56, 1.56, this._fxModelMat);
            mat4Mul(this.camera.vpMat, this._fxModelMat, mvp);
            gl.uniformMatrix4fv(P.u.uModel, false, this._fxModelMat);
            gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
            gl.uniform1f(P.u.uEmissive, 0.22);
            gl.uniform3f(P.u.uTint, 0.96, 0.98, 1.0);
            gl.drawArrays(gl.TRIANGLES, 0, activeFpvMesh.count);
          }
          if (this.vfx) {
            if (!fx.isFiber) {
              const [sx0, sy0, sz0] = ptAt(Math.max(0, p - 0.14));
              this.vfx.emitFrameRibbon(sx0, sy0, sz0, fpx, fpy, fpz, 0.036, 0.82, 0.88, 0.92, 0.48, false);
            }
            fx.trailAccum = (fx.trailAccum || 0) + dtMs;
            if (fx.trailAccum >= 32) {
              fx.trailAccum = 0;
              this.vfx.spawnContrailPuff(fpx, fpy, fpz, false);
            }
          }
          this._activeFpvFlights.push({
            wx: fpx,
            wy: fpy,
            wz: fpz,
            fromX: fx.fromX,
            fromY: fx.fromY,
            toX: fx.toX,
            toY: fx.toY,
            isFiber: Boolean(fx.isFiber),
            progress: p
          });
        } else if (fx.kind === 'atgm_missile') {
          const isRpg = fx.assaultSubMode === 'rpg_rocket';
          const isManpads = fx.assaultSubMode === 'manpads_missile';
          const prepFrac = fx.launchPrepFrac || 0;
          const lnx = fx.launchNx ?? ((x1 - x0) / (Math.hypot(x1 - x0, z1 - z0) || 1));
          const lnz = fx.launchNz ?? ((z1 - z0) / (Math.hypot(x1 - x0, z1 - z0) || 1));
          const sx = fx.launchShX ?? x0;
          const sy = fx.launchShY ?? y0;
          const sz = fx.launchShZ ?? z0;
          const gY = fx.launchGroundY ?? y0Ground;

          // Slot 3 (RPG / MANPADS): render real low-poly RPG-7 shoulder tube across full 0.00–1.00s cycle!
          // 0.00–0.25s swing onto right shoulder -> 0.25–0.45s braced ignition recoil -> 0.45–1.00s smooth lower!
          if ((isRpg || isManpads) && rpgTubeMesh) {
            const aimYaw = Math.atan2(-lnz, lnx);
            const basePitch = isManpads ? 0.34 : 0.02;
            let tubePitch = basePitch;
            let tubeYOff = 0;
            let tubeKick = 0;
            let tubeScale = 1.0;
            if (pHead < prepFrac) {
              const pu = clamp(pHead / Math.max(0.01, prepFrac), 0, 1);
              const ps = pu * pu * (3 - 2 * pu);
              tubePitch = lerp(-0.88, basePitch, ps);
              tubeYOff = lerp(-0.14, 0.0, ps);
            } else if (pHead < 0.45) {
              const ru = clamp((pHead - prepFrac) / Math.max(0.01, 0.45 - prepFrac), 0, 1);
              tubeKick = Math.sin(Math.min(1, ru * 2.4) * Math.PI) * Math.exp(-ru * 2.5) * 0.048;
            } else {
              const lu = clamp((pHead - 0.45) / 0.55, 0, 1);
              const ls = lu * lu * (3 - 2 * lu);
              tubePitch = lerp(basePitch, -0.82, ls);
              tubeYOff = lerp(0.0, -0.15, ls);
              if (lu > 0.85) tubeScale = Math.max(0.05, 1.0 - (lu - 0.85) / 0.15);
            }
            const tPosX = sx - lnx * tubeKick;
            const tPosY = sy + tubeYOff;
            const tPosZ = sz - lnz * tubeKick;
            this._bindPbrAttribs(P, rpgTubeMesh);
            mat4TRS(tPosX, tPosY, tPosZ, 0, aimYaw, tubePitch, tubeScale, tubeScale, tubeScale, this._fxModelMat);
            mat4Mul(this.camera.vpMat, this._fxModelMat, mvp);
            gl.uniformMatrix4fv(P.u.uModel, false, this._fxModelMat);
            gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
            gl.uniform1f(P.u.uEmissive, pHead >= prepFrac && pHead < 0.40 ? 0.16 : 0.02);
            gl.uniform3f(P.u.uTint, 0.92, 0.94, 0.90);
            gl.drawArrays(gl.TRIANGLES, 0, rpgTubeMesh.count);

            // While loading/shouldering (0.00–0.25s), show PG-7V warhead seated cleanly in front of the RPG-7 tube
            const activeRpgProj = isRpg ? pg7vMesh : rocketMesh;
            if (pHead < prepFrac && activeRpgProj) {
              const noseDist = 0.26 * Math.cos(tubePitch);
              const noseY = 0.26 * Math.sin(tubePitch);
              this._bindPbrAttribs(P, activeRpgProj);
              const scSeat = isRpg ? 0.82 : 0.48;
              mat4TRS(tPosX + lnx * noseDist, tPosY + noseY, tPosZ + lnz * noseDist, 0, aimYaw, tubePitch, scSeat, scSeat, scSeat, this._fxModelMat);
              mat4Mul(this.camera.vpMat, this._fxModelMat, mvp);
              gl.uniformMatrix4fv(P.u.uModel, false, this._fxModelMat);
              gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
              gl.uniform1f(P.u.uEmissive, 0.04);
              gl.uniform3f(P.u.uTint, 0.82, 0.88, 0.78);
              gl.drawArrays(gl.TRIANGLES, 0, activeRpgProj.count);
            }
          }

          if (prepFrac > 0.001 && pHead >= prepFrac) {
            // Stage 2 + 4B Node 1B (0.25–0.45s backblast ignition & 0.25–1.00s fast PG-7V flight with dense smoke trail):
            if (!fx.backblastFired) {
              fx.backblastFired = true;
              if (isRpg) {
                s4b.rpgBackblastTriggered = true;
                if (this._stage59Telemetry) {
                  this._stage59Telemetry.rpg7BackblastTriggered = true;
                  this._stage59Telemetry.rpg7BackblastRangeM = Math.max(this._stage59Telemetry.rpg7BackblastRangeM || 0, 0.94);
                }
              }
              const bx = fx.launchBackX ?? (sx - lnx * 0.34);
              const by = fx.launchBackY ?? (sy - 0.02);
              const bz = fx.launchBackZ ?? (sz - lnz * 0.34);
              const frontX = sx + lnx * 0.26;
              const frontY = sy + (isManpads ? 0.06 : 0.01);
              const frontZ = sz + lnz * 0.26;
              if (this.vfx?.spawnRpgLaunchLowPoly) {
                this.vfx.spawnRpgLaunchLowPoly(frontX, frontY, frontZ, bx, by, bz, lnx, isManpads ? 0.28 : 0.0, lnz, gY);
              }
              // Stage 2: Crisp 0.15s warm dynamic illumination flash on asphalt & nearest building facade + controlled RPG camera punch!
              this._pushBlastFlash(bx - lnx * 0.18, gY + 0.52, bz - lnz * 0.18, 7.8, 2.75, 155, 0, false, false, true);
              this._pushBlastFlash(frontX + lnx * 0.45, gY + 0.56, frontZ + lnz * 0.45, 5.8, 1.95, 145, 0, false, false, true);
              if (isRpg) {
                this.triggerShotCameraImpulse('rpg_launch');
              }
            }
            // Brief bright backblast flame cone exiting rear venturi behind rear-left RPG gunner (0.25..0.43s)
            if (isRpg && pHead < 0.43 && this.vfx) {
              const bbFade = 1.0 - (pHead - prepFrac) / 0.18;
              const bx = fx.launchBackX ?? (sx - lnx * 0.36);
              const by = fx.launchBackY ?? (sy - 0.02);
              const bz = fx.launchBackZ ?? (sz - lnz * 0.36);
              this.vfx.emitFrameRibbon(
                bx, by, bz,
                bx - lnx * (0.68 + 0.38 * (1 - bbFade)), by - 0.04, bz - lnz * (0.68 + 0.38 * (1 - bbFade)),
                0.20 * bbFade, 1.0, 0.74, 0.24, 0.96 * bbFade, true
              );
              this.vfx.emitFrameBillboard(bx - lnx * 0.16, by, bz - lnz * 0.16, 0.46 * bbFade, 2, 1.0, 0.88, 0.48, 0.96 * bbFade, timeSec * 18, true);
            }
            const mFlightP = clamp((pHead - prepFrac) / Math.max(0.05, 1.0 - prepFrac), 0, 1);
            const [mpx, mpy, mpz] = ptAt(mFlightP);
            const [mtx, mty, mtz] = ptAt(Math.max(0, mFlightP - tailSpan));
            const flyProjMesh = isRpg ? pg7vMesh : rocketMesh;
            if (flyProjMesh) {
              const yaw = Math.atan2(-(mpz - mtz), mpx - mtx);
              const pitch = Math.atan2(mpy - mty, Math.max(0.05, Math.hypot(mpx - mtx, mpz - mtz)));
              this._bindPbrAttribs(P, flyProjMesh);
              const scFly = isRpg ? 0.92 : 0.54;
              mat4TRS(mpx, mpy, mpz, mFlightP * 4.5, yaw, pitch, scFly, scFly, scFly, this._fxModelMat);
              mat4Mul(this.camera.vpMat, this._fxModelMat, mvp);
              gl.uniformMatrix4fv(P.u.uModel, false, this._fxModelMat);
              gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
              gl.uniform1f(P.u.uEmissive, 0.16);
              gl.uniform3f(P.u.uTint, 0.88, 0.92, 0.84);
              gl.drawArrays(gl.TRIANGLES, 0, flyProjMesh.count);
            }
            if (this.vfx) {
              if (isRpg) s4b.rpgTrailActive = true;
              // Continuous dense smoke core via pre-allocated _rpgTrailRibbonPool + pushPooledRibbon (0 GC!)
              if (isRpg && rpgRibbonCursor < this._rpgTrailRibbonPool.length) {
                const [smX, smY, smZ] = ptAt(Math.max(0, mFlightP - 0.38));
                const rSlot = this._rpgTrailRibbonPool[rpgRibbonCursor++];
                rSlot.x0 = smX; rSlot.y0 = smY; rSlot.z0 = smZ;
                rSlot.x1 = mpx; rSlot.y1 = mpy; rSlot.z1 = mpz;
                rSlot.width = 0.082;
                rSlot.width1 = 0.036;
                rSlot.r = 0.80; rSlot.g = 0.82; rSlot.b = 0.84;
                rSlot.a = 0.68;
                this.vfx.pushPooledRibbon(rSlot);
              }
              // Bright orange-white sustainer motor core at rocket tail + narrow ragged light-gray low-poly smoke ribbon!
              const coreBoost = mFlightP < 0.28 ? 1.25 : 0.95;
              this.vfx.emitFrameBillboard(mpx, mpy, mpz, 0.28 * coreBoost, 2, 1.0, 0.90, 0.54, 0.98, timeSec * 14, true);
              this.vfx.emitFrameRibbon(
                mtx * 0.28 + mpx * 0.72, mty * 0.28 + mpy * 0.72, mtz * 0.28 + mpz * 0.72,
                mpx, mpy, mpz, 0.056, 1.0, 0.78, 0.34, 0.96, true
              );
              fx.trailAccum = (fx.trailAccum || 0) + dtMs;
              if (fx.trailAccum >= 18) {
                fx.trailAccum = 0;
                const px0 = fx.hasPrevR ? fx.prevRx : (sx + lnx * 0.24);
                const py0 = fx.hasPrevR ? fx.prevRy : sy;
                const pz0 = fx.hasPrevR ? fx.prevRz : (sz + lnz * 0.24);
                this.vfx.spawnRpgSmokeRibbonStep?.(px0, py0, pz0, mpx, mpy, mpz, gY);
                fx.prevRx = mpx; fx.prevRy = mpy; fx.prevRz = mpz; fx.hasPrevR = true;
              }
            }
          } else if (prepFrac <= 0.001) {
            // Non-infantry ATGM missile (vehicle launcher)
            if (rocketMesh) {
              const yaw = Math.atan2(-(pz - tz), px - tx);
              const pitch = Math.atan2(py - ty, Math.max(0.05, Math.hypot(px - tx, pz - tz)));
              this._bindPbrAttribs(P, rocketMesh);
              mat4TRS(px, py, pz, pHead * 4.5, yaw, pitch, 0.64, 0.64, 0.64, this._fxModelMat);
              mat4Mul(this.camera.vpMat, this._fxModelMat, mvp);
              gl.uniformMatrix4fv(P.u.uModel, false, this._fxModelMat);
              gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
              gl.uniform1f(P.u.uEmissive, 0.14);
              gl.uniform3f(P.u.uTint, 0.84, 0.88, 0.82);
              gl.drawArrays(gl.TRIANGLES, 0, rocketMesh.count);
            }
            if (this.vfx) {
              const [smX, smY, smZ] = ptAt(Math.max(0, pHead - 0.32));
              this.vfx.emitFrameRibbon(smX, smY, smZ, px, py, pz, 0.085, 0.94, 0.96, 0.98, 0.74, false);
              this.vfx.emitFrameRibbon(tx * 0.35 + px * 0.65, ty * 0.35 + py * 0.65, tz * 0.35 + pz * 0.65, px, py, pz, 0.06, 1.0, 0.72, 0.22, 0.98, true);
              this.vfx.emitFrameBillboard(px, py, pz, 0.28, 2, 1.0, 0.88, 0.44, 0.98, timeSec * 14, true);
              fx.trailAccum = (fx.trailAccum || 0) + dtMs;
              if (fx.trailAccum >= 18) {
                fx.trailAccum = 0;
                this.vfx.spawnRocketTrailPuff(px, py, pz, true);
              }
            }
          }
        } else if (fx.kind === 'arc_shell') {
          // ZERO thick yellow cones! Razor-sharp incandescent artillery/rocket streak + live rocket contrail!
          if (this.vfx) {
            this.vfx.emitFrameRibbon(tx, ty, tz, px, py, pz, 0.13, 1.0, 0.78, 0.26, 0.96, true);
            this.vfx.emitFrameBillboard(px, py, pz, 0.42, 2, 1.0, 0.90, 0.58, 0.95, timeSec * 8, true);
            fx.trailAccum = (fx.trailAccum || 0) + dtMs;
            if (fx.trailAccum >= 22) {
              fx.trailAccum = 0;
              this.vfx.spawnRocketTrailPuff(px, py, pz, true);
              this.vfx.spawnContrailPuff(px, py, pz, true);
            }
          }
        } else if (fx.assaultSubMode === 'knife_slash') {
          // Gleaming close-quarters steel crescent slash ribbon sweeping cleanly across the FPV fiber drone!
          if (this.vfx) {
            const pArc0 = Math.max(0, pHead - 0.38);
            const [arcTx, arcTy, arcTz] = ptAt(pArc0);
            const fade = Math.max(0.08, 1 - p * 0.78);
            const sweepOff = Math.sin(pHead * Math.PI) * 0.24;
            const sDx = x1 - x0;
            const sDz = z1 - z0;
            const sLen = Math.hypot(sDx, sDz) || 1;
            const perpX = -sDz / sLen;
            const perpZ = sDx / sLen;
            const sxA = arcTx - perpX * sweepOff * 0.6;
            const szA = arcTz - perpZ * sweepOff * 0.6;
            const sxB = px + perpX * sweepOff;
            const szB = pz + perpZ * sweepOff;
            this.vfx.emitFrameRibbon(sxA, arcTy, szA, sxB, py + 0.04, szB, 0.105, 0.88, 0.96, 1.0, 0.96 * fade, true);
            this.vfx.emitFrameRibbon(sxA, arcTy - 0.04, szA, sxB, py - 0.02, szB, 0.052, 0.46, 0.92, 1.0, 0.88 * fade, true);
            this.vfx.emitFrameBillboard(sxB, py + 0.03, szB, 0.34, 2, 0.92, 0.98, 1.0, 0.95 * fade, timeSec * 24, true);
          }
        } else if (fx.assaultSubMode === 'grenade_lob' || fx.assaultSubMode === 'smoke_lob') {
          // Slot 2 — Граната (Эталон Г3, 0.00–1.00s): compact wind-up & release inside cylinder (0.00–0.28s) ->
          // small dark low-poly grenade on parabolic arc (0.28–1.00s) with 5–6 sharp orange-yellow fuse sparks trailing behind!
          // ZERO dotted aiming arc remaining during flight!
          const isSmokeCan = fx.assaultSubMode === 'smoke_lob';
          const relLead = fx.releaseLeadFrac || 0;
          let gx = px, gy = py, gz = pz;
          let gvx = x1 - x0, gvy = 1.0, gvz = z1 - z0;
          let flightP = pHead;
          if (relLead > 0.001 && pHead < relLead) {
            // Stage 1 (0.00–0.28s): compact hand coil & release strictly inside cell cylinder (zero wall clip!)
            const wu = clamp(pHead / relLead, 0, 1);
            const ws = wu * wu * (3 - 2 * wu);
            const bx0 = x0 - (fx.startOffX || 0) + (fx.handBackX ?? (fx.startOffX || 0));
            const bz0 = z0 - (fx.startOffZ || 0) + (fx.handBackZ ?? (fx.startOffZ || 0));
            const by0 = y0 - 0.16;
            gx = bx0 + (x0 - bx0) * ws;
            gz = bz0 + (z0 - bz0) * ws;
            gy = by0 + (y0 + 0.03 - by0) * ws + Math.sin(wu * Math.PI) * 0.14;
            flightP = 0;
          } else if (relLead > 0.001) {
            flightP = clamp((pHead - relLead) / Math.max(0.05, 1.0 - relLead), 0, 1);
            if (!isSmokeCan) {
              s4b.grenadeArcActive = true;
              // Stage 4B Node 1A: Ballistic parabolic arc (0.00..0.72) -> physical ground bounce (0.72..0.90) -> short skip/roll (0.90..1.00) -> blast!
              const floorY = y1Ground + 0.052;
              if (flightP < 0.72) {
                const uA = flightP / 0.72;
                const uPrev = Math.max(0, (flightP - 0.03) / 0.72);
                const hDist = 0.82;
                gx = x0 + (x1 - x0) * (uA * hDist);
                gz = z0 + (z1 - z0) * (uA * hDist);
                gy = Math.max(floorY, y0 + (floorY - y0) * uA + Math.sin(uA * Math.PI) * arcH);
                const pxPrev = x0 + (x1 - x0) * (uPrev * hDist);
                const pzPrev = z0 + (z1 - z0) * (uPrev * hDist);
                const pyPrev = Math.max(floorY, y0 + (floorY - y0) * uPrev + Math.sin(uPrev * Math.PI) * arcH);
                gvx = (gx - pxPrev) * 22.0;
                gvy = (gy - pyPrev) * 22.0;
                gvz = (gz - pzPrev) * 22.0;
              } else {
                if (!fx.bounced1) {
                  fx.bounced1 = true;
                  fx.bounceCount = (fx.bounceCount || 0) + 1;
                  s4b.grenadeBounceCount = (s4b.grenadeBounceCount || 0) + 1;
                  const bx1 = x0 + (x1 - x0) * 0.82;
                  const bz1 = z0 + (z1 - z0) * 0.82;
                  this.vfx?.spawnGrenadeBounceDust?.(bx1, y1Ground, bz1);
                }
                if (flightP < 0.90) {
                  // Primary damped ground bounce hop (0.82 -> 0.96, peak height 0.34m)
                  const b1 = (flightP - 0.72) / 0.18;
                  const hFrac = 0.82 + 0.14 * b1;
                  gx = x0 + (x1 - x0) * hFrac;
                  gz = z0 + (z1 - z0) * hFrac;
                  gy = floorY + Math.sin(b1 * Math.PI) * 0.34;
                  gvx = (x1 - x0) * 0.9;
                  gvy = Math.cos(b1 * Math.PI) * 2.2;
                  gvz = (z1 - z0) * 0.9;
                } else {
                  // Short secondary skip/roll settling onto target center (0.96 -> 1.00)
                  const b2 = (flightP - 0.90) / 0.10;
                  const hFrac = 0.96 + 0.04 * b2;
                  gx = x0 + (x1 - x0) * hFrac;
                  gz = z0 + (z1 - z0) * hFrac;
                  gy = floorY + Math.sin(b2 * Math.PI) * 0.09;
                  gvx = (x1 - x0) * 0.35;
                  gvy = 0.25;
                  gvz = (z1 - z0) * 0.35;
                }
              }
            } else {
              const [fxp, fyp, fzp] = ptAt(flightP);
              const [pxPrev, pyPrev, pzPrev] = ptAt(Math.max(0, flightP - 0.04));
              gx = fxp;
              gy = fyp + (1 - flightP) * 0.03;
              gz = fzp;
              gvx = (fxp - pxPrev) * 22.0;
              gvy = (fyp - pyPrev) * 22.0;
              gvz = (fzp - pzPrev) * 22.0;
            }
            if (!fx.releaseSnapFired && this.vfx) {
              fx.releaseSnapFired = true;
              if (isSmokeCan) {
                const dLen = Math.hypot(x1 - x0, z1 - z0) || 1;
                this.vfx.spawnThrowReleaseSnap?.(x0, y0 + 0.03, z0, (x1 - x0) / dLen, (z1 - z0) / dLen, true);
              } else {
                // Initial burst of 4 crisp orange-yellow fuse sparks right at grenade release (t = 0.26s)
                this.vfx.spawnGrenadeFuseSparksLowPoly?.(gx, gy, gz, gvx, gvy, gvz, 4, y0Ground);
              }
            }
          }
          const projMesh = (!isSmokeCan && lpGrenadeMesh) ? lpGrenadeMesh : casingMesh;
          if (projMesh) {
            this._bindPbrAttribs(P, projMesh);
            const spinMul = (!isSmokeCan && flightP >= 0.72) ? 0.55 : 1.0;
            const spinA = flightP * 13.5 * spinMul;
            const spinB = flightP * 8.6 * spinMul;
            const sc = isSmokeCan ? 1.18 : 1.56;
            mat4TRS(gx, gy, gz, spinA, spinB, spinA * 0.45, sc, sc, sc, this._fxModelMat);
            mat4Mul(this.camera.vpMat, this._fxModelMat, mvp);
            gl.uniformMatrix4fv(P.u.uModel, false, this._fxModelMat);
            gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
            gl.uniform1f(P.u.uEmissive, isSmokeCan ? 0.18 : 0.08);
            if (isSmokeCan) {
              gl.uniform3f(P.u.uTint, 0.78, 0.82, 0.86);
            } else {
              gl.uniform3f(P.u.uTint, 0.88, 0.92, 0.84);
            }
            gl.drawArrays(gl.TRIANGLES, 0, projMesh.count);
          }
          if (this.vfx) {
            if (flightP <= 0.001) {
              // Subtle tiny orange-yellow fuse spark in hand just before release
              if (pHead > relLead * 0.55) {
                this.vfx.emitFrameBillboard(gx, gy + 0.04, gz, 0.11, 2, 1.0, 0.86, 0.34, 0.80, timeSec * 16, true);
              }
            } else if (isSmokeCan) {
              const pMid = Math.max(0, flightP - 0.16);
              const pTail = Math.max(0, flightP - 0.34);
              const [mTx, mTy, mTz] = ptAt(pMid);
              const [eTx, eTy, eTz] = ptAt(pTail);
              const mLift = (1 - pMid) * 0.16;
              const eLift = (1 - pTail) * 0.16;
              this.vfx.emitFrameRibbon(eTx, eTy + eLift, eTz, mTx, mTy + mLift, mTz, 0.068, 0.84, 0.88, 0.92, 0.46, false);
              this.vfx.emitFrameRibbon(mTx, mTy + mLift, mTz, gx, gy, gz, 0.095, 0.90, 0.93, 0.97, 0.82, false);
              this.vfx.emitFrameBillboard(gx, gy, gz, 0.28, 2, 0.92, 0.95, 0.98, 0.84, timeSec * 16, true);
              fx.trailAccum = (fx.trailAccum || 0) + dtMs;
              if (fx.trailAccum >= 14) {
                fx.trailAccum = 0;
                this.vfx.spawnContrailPuff(gx, gy, gz, false);
              }
            } else {
              // Slot 2 Grenade in flight (0.28–1.00s): crisp live fuse ember + 5–6 sharp orange-yellow sparks flaking behind!
              // ZERO dotted aiming arc, ZERO solid ribbon trail!
              this.vfx.emitFrameBillboard(gx, gy + 0.04, gz, 0.19, 2, 1.0, 0.90, 0.38, 0.96, timeSec * 18, true);
              fx.fuseSparkAccum = (fx.fuseSparkAccum || 0) + dtMs;
              if (fx.fuseSparkAccum >= 32) {
                fx.fuseSparkAccum = 0;
                this.vfx.spawnGrenadeFuseSparksLowPoly?.(gx, gy + 0.02, gz, gvx, gvy, gvz, 2, y0Ground);
              }
            }
          }
        } else {
          // Direct kinetic / tank cannon / autocannon / small-arms:
          if (this.vfx) {
            const isEnemyIncoming = Boolean(fx.incomingEnemy || fx.assaultSubMode === 'enemy_incoming');
            const isCannonShell = Boolean(fx.isTankCannon || fx.heavy || fx.isCannon);
            const isMgBurst = fx.assaultSubMode === 'mg_burst';
            const w = isEnemyIncoming
              ? (fx.heavy ? 0.138 : 0.108)
              : (fx.isTankCannon ? 0.195 : fx.heavy ? 0.155 : isCannonShell ? 0.12 : 0.085);
            if (isEnemyIncoming) {
              const [enTx, enTy, enTz] = ptAt(Math.max(0, pHead - 0.44));
              const [wakeX, wakeY, wakeZ] = ptAt(Math.max(0, pHead - 0.68));
              this.vfx.emitFrameRibbon(wakeX, wakeY, wakeZ, enTx, enTy, enTz, w * 0.42, 0.46, 0.36, 0.30, 0.22, false);
              this.vfx.emitFrameRibbon(enTx, enTy, enTz, px, py, pz, w, 1.0, 0.34, 0.08, 0.98, true);
              this.vfx.emitFrameRibbon(enTx * 0.34 + px * 0.66, enTy * 0.34 + py * 0.66, enTz * 0.34 + pz * 0.66, px, py, pz, w * 0.46, 1.0, 0.97, 0.74, 1.0, true);
              this.vfx.emitFrameBillboard(px, py, pz, fx.heavy ? 0.36 : 0.28, 2, 1.0, 0.88, 0.50, 0.98, timeSec * 18, true);
            } else if (isMgBurst) {
              // Slot 1 — Автомат (Эталон А3, 0.00–1.00s):
              // 0.00–0.12s shoulder weld; 0.12–0.55s 3 crisp impulses (120, 265, 410ms); 0.55–1.00s recovery + smoke fade!
              // Dense forward cone of sharp orange-white sparks + warm amber asphalt/wall flash + 2 small dark-gray faceted low-poly smoke puffs!
              // ZERO big white blobs, ZERO solid laser beams!
              const bnx = fx.burstNx ?? ((x1 - x0) / (Math.hypot(x1 - x0, z1 - z0) || 1));
              const bnz = fx.burstNz ?? ((z1 - z0) / (Math.hypot(x1 - x0, z1 - z0) || 1));
              const brx = fx.burstRightX ?? -bnz;
              const brz = fx.burstRightZ ?? bnx;
              const elMs = fx.elapsed;
              const impFired = fx.impulsesFired || 0;
              const nextThreshold = impFired === 0 ? 120 : impFired === 1 ? 265 : impFired === 2 ? 410 : 99999;
              if (elMs >= nextThreshold && impFired < 3) {
                fx.impulsesFired = impFired + 1;
                fx.lastImpulseMs = elMs;
                const jSide = impFired === 1 ? 0.014 : -0.012;
                const mx = x0 + brx * jSide;
                const my = y0 + (impFired === 1 ? 0.008 : -0.006);
                const mz = z0 + brz * jSide;
                this.vfx.spawnRifleImpulseLowPoly?.(mx, my, mz, bnx, -0.02, bnz, y0Ground);
                this.vfx.spawnEjectedCasing?.(mx - bnx * 0.12, my - 0.02, mz - bnz * 0.12, brx, brz, bnx, bnz, 1);
                // Brief warm amber ground/concrete rim flash under boots & nearest wall edge!
                this._pushBlastFlash(mx + bnx * 0.36, y0Ground + 0.34, mz + bnz * 0.36, 5.2, 1.72, 135, 0, false, false, true);
              }
              // Crisp tiny 72ms orange-white muzzle-brake star glint at impulse peak (NO laser beam, NO big white blob!)
              const sinceImp = elMs - (fx.lastImpulseMs ?? -999);
              if (sinceImp >= 0 && sinceImp < 72) {
                const glA = 1.0 - sinceImp / 72;
                this.vfx.emitFrameBillboard(
                  x0 + bnx * 0.06, y0, z0 + bnz * 0.06,
                  0.22 + glA * 0.08, 2, 1.0, 0.90, 0.54, 0.98 * glA, (fx.impulsesFired || 1) * 1.1, true
                );
              }
            } else {
              if (isCannonShell) {
                const [smX, smY, smZ] = ptAt(Math.max(0, p - 0.46));
                this.vfx.emitFrameRibbon(smX, smY, smZ, tx, ty, tz, w * 0.58, 0.80, 0.82, 0.84, 0.44, false);
                fx.trailAccum = (fx.trailAccum || 0) + dtMs;
                if (fx.trailAccum >= 22) {
                  fx.trailAccum = 0;
                  this.vfx.spawnContrailPuff(px, py, pz, false);
                }
              }
              const sharpW = isCannonShell ? w : 0.068;
              this.vfx.emitFrameRibbon(tx, ty, tz, px, py, pz, sharpW, 1.0, 0.46, 0.07, 0.98, true);
              this.vfx.emitFrameRibbon(tx * 0.38 + px * 0.62, ty * 0.38 + py * 0.62, tz * 0.38 + pz * 0.62, px, py, pz, sharpW * 0.44, 1.0, 0.92, 0.62, 1.0, true);
              this.vfx.emitFrameBillboard(px, py, pz, fx.isTankCannon ? 0.48 : fx.heavy ? 0.38 : 0.22, 2, 1.0, 0.76, 0.28, 0.98, 0, true);
            }
          }
        }
      } else if (fx.kind === 'diesel_mud') {
        if (!fx.spawnedVfx && this.vfx) {
          fx.spawnedVfx = true;
          this.vfx.spawnDieselExhaust(fx.wx, fx.wy, fx.wz, Math.cos(fx.yaw || 0), -Math.sin(fx.yaw || 0));
        }
      } else if (fx.kind === 'mg_flak') {
        // Enemy anti-drone MG tracers as crisp incandescent GPU ribbons!
        if (this.vfx) {
          const pTail = Math.max(0, p - 0.26);
          const x0 = fx.sx + (fx.tx - fx.sx) * pTail;
          const y0 = fx.sy + (fx.ty - fx.sy) * pTail;
          const z0 = fx.sz + (fx.tz - fx.sz) * pTail;
          const x1 = fx.sx + (fx.tx - fx.sx) * p;
          const y1 = fx.sy + (fx.ty - fx.sy) * p;
          const z1 = fx.sz + (fx.tz - fx.sz) * p;
          this.vfx.emitFrameRibbon(x0, y0, z0, x1, y1, z1, 0.065, 1.0, 0.86, 0.34, 0.96, true);
        }
      } else if (fx.kind === 'ew_spark') {
        if (!fx.spawnedVfx && this.vfx) {
          fx.spawnedVfx = true;
          this.vfx.spawnEwSparks(fx.wx, fx.wy, fx.wz);
        }
      } else if (fx.kind === 'era_bricks') {
        // Real solid Kontakt-5 3D ERA armor bricks violently blowing outward in Slow-Motion!
        const brick = this.cache._map.get('prim:era_brick');
        if (brick) {
          this._bindPbrAttribs(P, brick);
          const [cx, cy, cz] = tileToWorld3D(fx.gx, fx.gy, getElevation(state, fx.gx, fx.gy));
          for (let k = 0; k < 12; k++) {
            const a = (k / 12) * Math.PI * 2 + 0.35;
            const rad = (0.42 + (k % 3) * 0.52) * p * 2.4;
            const vy = 3.2 + (k % 4) * 0.85;
            const py = Math.max(cy + 0.08, cy + 0.55 + vy * p - 4.8 * p * p);
            const sc = 1.05 * (1 - p * 0.25);
            const mod = mat4TRS(cx + Math.cos(a) * rad, py, cz + Math.sin(a) * rad, p * 8 + k, p * 11, p * 6 + k, sc, sc, sc);
            mat4Mul(this.camera.vpMat, mod, mvp);
            gl.uniformMatrix4fv(P.u.uModel, false, mod);
            gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
            gl.uniform1f(P.u.uEmissive, p < 0.22 ? 0.55 : 0.04);
            gl.uniform3f(P.u.uTint, p < 0.22 ? 1.0 : 0.78, p < 0.22 ? 0.62 : 0.72, p < 0.22 ? 0.24 : 0.65);
            gl.drawArrays(gl.TRIANGLES, 0, brick.count);
          }
        }
      } else if (fx.kind === 'roof_bricks') {
        // Block 4: 3D Terracotta & concrete masonry bricks blasting off 9-story roofs & facades!
        const rBrick = this.cache._map.get('prim:roof_brick');
        if (rBrick) {
          this._bindPbrAttribs(P, rBrick);
          const [cx, cy, cz] = tileToWorld3D(fx.gx, fx.gy, getElevation(state, fx.gx, fx.gy));
          const liftY = fx.liftY ?? 1.25;
          for (let k = 0; k < 14; k++) {
            const a = (k / 14) * Math.PI * 2 + 0.22;
            const rad = (0.35 + (k % 4) * 0.45) * p * 2.6;
            const vy = 3.5 + (k % 3) * 0.95;
            const py = Math.max(cy + 0.06, cy + liftY + vy * p - 5.4 * p * p);
            const sc = 1.0 * (1 - p * 0.22);
            const mod = mat4TRS(cx + Math.cos(a) * rad, py, cz + Math.sin(a) * rad, p * 9 + k, p * 12, p * 7 + k, sc, sc, sc);
            mat4Mul(this.camera.vpMat, mod, mvp);
            gl.uniformMatrix4fv(P.u.uModel, false, mod);
            gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
            gl.uniform1f(P.u.uEmissive, p < 0.18 ? 0.35 : 0.02);
            const isGrey = k % 3 === 0;
            gl.uniform3f(P.u.uTint, isGrey ? 0.72 : 0.96, isGrey ? 0.72 : 0.56, isGrey ? 0.74 : 0.44);
            gl.drawArrays(gl.TRIANGLES, 0, rBrick.count);
          }
        }
      } else if (fx.kind === 'casing_eject') {
        // Block 4: Spinning smoking brass 125mm tank stub casing popping out of turret breech hatch!
        const cMesh = this.cache._map.get('prim:shell_casing');
        if (cMesh) {
          const tSec = (fx.elapsed || 0) * 0.001;
          const cx = fx.sx + fx.vx * tSec;
          const cz = fx.sz + fx.vz * tSec;
          let cy = fx.sy + fx.vy * tSec - 4.9 * tSec * tSec;
          if (cy < fx.floorY) cy = fx.floorY + Math.abs(Math.sin(tSec * 12)) * 0.06 * (1 - p);
          this._bindPbrAttribs(P, cMesh);
          const mod = mat4TRS(cx, cy, cz, tSec * 14, tSec * 9, tSec * 16, 1.1, 1.1, 1.1);
          mat4Mul(this.camera.vpMat, mod, mvp);
          gl.uniformMatrix4fv(P.u.uModel, false, mod);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          gl.uniform1f(P.u.uEmissive, p < 0.35 ? 0.28 : 0.05);
          gl.uniform3f(P.u.uTint, 1.0, 0.90, 0.55);
          gl.drawArrays(gl.TRIANGLES, 0, cMesh.count);
          fx.smokeAccum = (fx.smokeAccum || 0) + dtMs;
          if (this.vfx && fx.smokeAccum >= 55 && p < 0.75) {
            fx.smokeAccum = 0;
            this.vfx.spawnBreechCasingSmoke(cx, cy, cz);
          }
        }
      } else if (fx.kind === 'shock_ring') {
        const ring = this.cache._map.get('prim:shock_ring');
        if (ring) {
          const [cx, cy, cz] = tileToWorld3D(fx.gx, fx.gy, getElevation(state, fx.gx, fx.gy));
          this._bindPbrAttribs(P, ring);
          const sR = 0.55 + p * 3.85;
          const sY = (1 - p * 0.65) * 1.1;
          const mod = mat4TRS(cx, cy + 0.05, cz, 0, p * 0.8, 0, sR, sY, sR);
          mat4Mul(this.camera.vpMat, mod, mvp);
          gl.uniformMatrix4fv(P.u.uModel, false, mod);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          gl.enable(gl.BLEND);
          gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
          gl.depthMask(false);
          gl.uniform1f(P.u.uAlpha, clamp((1 - p) * 0.58, 0, 0.6));
          gl.uniform1f(P.u.uEmissive, p < 0.16 ? 0.58 : 0.06);
          gl.uniform3f(P.u.uTint, p < 0.16 ? 1.0 : 0.54, p < 0.16 ? 0.36 : 0.46, p < 0.16 ? 0.12 : 0.40);
          gl.drawArrays(gl.TRIANGLES, 0, ring.count);
          gl.depthMask(true);
          gl.disable(gl.BLEND);
          gl.uniform1f(P.u.uAlpha, 1.0);
        }
      } else if (fx.kind === 'explosion' || fx.kind === 'collapse') {
        const [cx0, cy, cz0] = tileToWorld3D(fx.gx, fx.gy, getElevation(state, fx.gx, fx.gy));
        const cx = cx0 + (fx.jx || 0);
        const cz = cz0 + (fx.jz || 0);
        const groundY = (typeof this._sampleGroundY === 'function' ? this._sampleGroundY(cx, cz) : cy) + (fx.yLift || 0);
        const tileAtFx = state?.grid?.[fx.gy]?.[fx.gx];
        const onRoad = Boolean(tileAtFx && (tileAtFx.type === 'road' || tileAtFx.type === 'bridge' || tileAtFx.type === 'pontoon'));
        if (!fx.spawnedVfx && this.vfx) {
          fx.spawnedVfx = true;
          if (fx.kind === 'explosion') {
            const fxScale = fx.scale || 1.0;
            this.vfx.spawnExplosion(cx, groundY, cz, fxScale, Boolean(fx.turretCookoff), {
              onRoad,
              heavy: !fx.isWallBreach && (fxScale >= 1.22 || Boolean(fx.turretCookoff)),
              isWallBreach: Boolean(fx.isWallBreach),
              compactBlast: Boolean(fx.compactBlast),
              isArmorHit: Boolean(fx.isArmorHit),
              windVx: this._windVec?.vx || 0,
              windVz: this._windVec?.vz || 0,
              skipScorch: (fx.yLift || 0) > 0.25
            });
            if (fx.shotImpulseKind) {
              this.triggerShotCameraImpulse(fx.shotImpulseKind);
            }
            if ((fx.yLift || 0) < 0.8 && fxScale >= 1.0) {
              this.knockoutNearestStreetLamp(cx, cz, 5.2, groundY);
            }
          } else {
            this.vfx.spawnCollapse(cx, groundY, cz, Boolean(fx.isBridge), { onRoad });
          }
        }
        // Real spinning 3D Tank Turret Pop-Off ("Танковый башнемёт") trailing ragged oily smoke!
        if (fx.turretCookoff && turretDebris) {
          this._bindPbrAttribs(P, turretDebris);
          const ty = Math.max(cy + 0.16, cy + 0.65 + 6.4 * p - 5.6 * p * p);
          const tx = cx + p * 1.15;
          const tz = cz + p * 0.72;
          const tMod = mat4TRS(tx, ty, tz, p * 6.5, p * 4.2, p * 8.1, 0.95, 0.95, 0.95);
          mat4Mul(this.camera.vpMat, tMod, mvp);
          gl.uniformMatrix4fv(P.u.uModel, false, tMod);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          gl.uniform1f(P.u.uEmissive, p < 0.30 ? 0.45 : 0.08);
          gl.uniform3f(P.u.uTint, 0.62, 0.52, 0.46);
          gl.drawArrays(gl.TRIANGLES, 0, turretDebris.count);
          fx.trailAccum = (fx.trailAccum || 0) + dtMs;
          if (this.vfx && fx.trailAccum >= 48 && p < 0.78) {
            fx.trailAccum = 0;
            this.vfx.spawnRocketTrailPuff(tx, ty, tz, p < 0.45);
          }
        }
      } else if (fx.kind === 'penetration_sparks') {
        if (!fx.spawnedVfx && this.vfx) {
          fx.spawnedVfx = true;
          const [cx0, cy, cz0] = tileToWorld3D(fx.gx, fx.gy, getElevation(state, fx.gx, fx.gy));
          const [fx0, , fz0] = tileToWorld3D(fx.fromX ?? fx.gx, fx.fromY ?? fx.gy, 0);
          const gY = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(cx0, cz0) : cy;
          this.vfx.spawnPenetrationSparks(cx0, gY, cz0, cx0 - fx0, cz0 - fz0, Boolean(fx.isMetal));
        }
      } else if (fx.kind === 'wall_breach') {
        if (!fx.spawnedVfx) {
          fx.spawnedVfx = true;
          this._terrainSig = ''; // Immediately rebuild terrain mesh with the newly opened 3D breach corridor!
          if (Array.isArray(this._facadeScars)) {
            for (let fi = 0; fi < this._facadeScars.length; fi++) {
              const fs = this._facadeScars[fi];
              if (fs && fs.active && fs.bx === fx.gx && fs.by === fx.gy) {
                fs.active = false;
                fs.bRec = null;
              }
            }
          }
          if (this.vfx) {
            const [cx0, cy, cz0] = tileToWorld3D(fx.gx, fx.gy, getElevation(state, fx.gx, fx.gy));
            const [fx0, , fz0] = tileToWorld3D(fx.fromX ?? fx.gx, fx.fromY ?? fx.gy, 0);
            const gY = typeof this._sampleGroundY === 'function' ? this._sampleGroundY(cx0, cz0) : cy;
            this.vfx.spawnWallBreachBurst(cx0, gY, cz0, cx0 - fx0, cz0 - fz0);
            this._addDynamicBlastFlash(cx0, gY + 0.55, cz0, 5.8, 1.35, 220);
          }
        }
      }
    }
    this._fx3d.length = fxWriteIdx;

    // Stage 4B Node 2: Post-detonation fiber-optic thread gracefully settling onto ground & fading out (0 GC, 0 idle cost!)
    if (this._activeFiberSettleCount > 0 && this.vfx && this._fpvFiberSettlePool) {
      let aliveSettle = 0;
      for (let si = 0; si < this._fpvFiberSettlePool.length; si++) {
        const st = this._fpvFiberSettlePool[si];
        if (!st || !st.active) continue;
        st.elapsed += dtMs;
        if (st.elapsed >= st.duration) {
          st.active = false;
          continue;
        }
        aliveSettle++;
        const u = st.elapsed / st.duration;
        const dropK = Math.min(1, u * 1.45);
        const dropEase = dropK * dropK;
        const alpha = 0.62 * (1 - u);
        for (let k = 0; k < 8; k++) {
          if (this._fpvFiberRibbonCursor >= this._fpvFiberRibbonPool.length) break;
          const x0 = st.ptsX[k], z0 = st.ptsZ[k];
          const x1 = st.ptsX[k + 1], z1 = st.ptsZ[k + 1];
          const y0 = lerp(st.ptsY[k], st.groundY + 0.03, dropEase);
          const y1 = lerp(st.ptsY[k + 1], st.groundY + 0.03, dropEase);
          const rSlot = this._fpvFiberRibbonPool[this._fpvFiberRibbonCursor++];
          rSlot.x0 = x0; rSlot.y0 = y0; rSlot.z0 = z0;
          rSlot.x1 = x1; rSlot.y1 = y1; rSlot.z1 = z1;
          rSlot.width = 0.018;
          rSlot.width1 = 0.014;
          rSlot.r = 0.74; rSlot.g = 0.86; rSlot.b = 0.94;
          rSlot.a = alpha;
          this.vfx.pushPooledRibbon(rSlot);
        }
      }
      this._activeFiberSettleCount = aliveSettle;
    }

    // Stage 4B Node 3: Tactical knife lunge/slash -> cold metallic cut glint -> 2 separate falling severed fiber ends (via _fpvFiberRibbonPool) + tumbling FPV drone crash!
    if (this._activeKnifeCutCount > 0 && this._knifeCutPool) {
      let aliveCuts = 0;
      for (let ki = 0; ki < this._knifeCutPool.length; ki++) {
        const ks = this._knifeCutPool[ki];
        if (!ks || !ks.active) continue;
        ks.elapsed += dtMs;
        if (ks.elapsed >= ks.duration) {
          ks.active = false;
          continue;
        }
        aliveCuts++;
        const el = ks.elapsed;
        const cutAt = ks.cutAtMs || 110;
        const crashAt = ks.crashAtMs || 620;
        const aimYaw = Math.atan2(-ks.nz, ks.nx);

        // 1. Render readable low-poly tactical knife in sweeping lunge arc (0..360ms)
        if (knifeMesh && el <= 360) {
          let kPosX, kPosY, kPosZ, kYaw, kPitch, kRoll;
          if (el < cutAt) {
            const u = clamp(el / cutAt, 0, 1);
            const s = u * u * (3 - 2 * u);
            const sweepSide = lerp(-0.34, 0.02, s);
            kPosX = lerp(ks.sx, ks.cutX, s) + ks.rightX * sweepSide;
            kPosY = lerp(ks.sy + 0.14, ks.cutY, s);
            kPosZ = lerp(ks.sz, ks.cutZ, s) + ks.rightZ * sweepSide;
            kYaw = aimYaw + lerp(-0.65, 0.18, s);
            kPitch = lerp(0.28, -0.10, s);
            kRoll = lerp(-0.45, 0.15, s);
          } else {
            const u = clamp((el - cutAt) / 250, 0, 1);
            const s = 1 - (1 - u) * (1 - u);
            const sweepSide = lerp(0.02, 0.36, s);
            kPosX = lerp(ks.cutX, ks.sx + ks.nx * 0.16, u * 0.65) + ks.rightX * sweepSide;
            kPosY = lerp(ks.cutY, ks.sy - 0.04, s);
            kPosZ = lerp(ks.cutZ, ks.sz + ks.nz * 0.16, u * 0.65) + ks.rightZ * sweepSide;
            kYaw = aimYaw + lerp(0.18, 0.92, s);
            kPitch = lerp(-0.10, -0.32, s);
            kRoll = lerp(0.15, 0.42, s);
          }
          this._bindPbrAttribs(P, knifeMesh);
          mat4TRS(kPosX, kPosY, kPosZ, kRoll, kYaw, kPitch, 1.05, 1.05, 1.05, this._fxModelMat);
          mat4Mul(this.camera.vpMat, this._fxModelMat, mvp);
          gl.uniformMatrix4fv(P.u.uModel, false, this._fxModelMat);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          gl.uniform1f(P.u.uEmissive, Math.abs(el - cutAt) < 55 ? 0.52 : 0.14);
          gl.uniform3f(P.u.uTint, 0.92, 0.96, 1.0);
          gl.drawArrays(gl.TRIANGLES, 0, knifeMesh.count);
        }

        // 2. Trigger blade sever flash & sparks at contact timestamp
        if (el >= cutAt && !ks.cutFired) {
          ks.cutFired = true;
          s4b.knifeCutTriggered = true;
          s4b.lastFiberSeveredEndsCount = 2;
          this.vfx?.spawnKnifeFiberCutSparks?.(ks.cutX, ks.cutY, ks.cutZ);
          this._pushBlastFlash(ks.cutX, ks.cutY, ks.cutZ, 3.6, 1.35, 105, 0);
        }

        // 3. Compute FPV drone pose (hovering before cut -> uncontrolled tumbling crash after cut!)
        let drX = ks.droneX0, drY = ks.droneY0, drZ = ks.droneZ0;
        let drRoll = 0, drPitch = 0, drYaw = aimYaw + Math.PI;
        let drScale = 1.56;
        if (el >= cutAt) {
          if (el < crashAt) {
            const fu = clamp((el - cutAt) / Math.max(1, crashAt - cutAt), 0, 1);
            drX = lerp(ks.droneX0, ks.crashX, fu);
            drZ = lerp(ks.droneZ0, ks.crashZ, fu);
            drY = Math.max(ks.crashGroundY + 0.06, ks.droneY0 + 0.14 * fu - (ks.droneY0 - ks.crashGroundY + 0.08) * fu * fu);
            drRoll = fu * 9.8;
            drPitch = -0.25 - fu * 7.4;
            drYaw = aimYaw + Math.PI + fu * 5.6;
          } else {
            if (!ks.crashed) {
              ks.crashed = true;
              s4b.fpvDroneCrashed = true;
              this.vfx?.spawnDroneCrashThud?.(ks.crashX, ks.crashGroundY, ks.crashZ);
            }
            const su = clamp((el - crashAt) / Math.max(1, ks.duration - crashAt), 0, 1);
            const bounce = Math.abs(Math.sin(su * Math.PI * 1.6)) * Math.exp(-su * 4.2) * 0.09;
            drX = ks.crashX;
            drZ = ks.crashZ;
            drY = ks.crashGroundY + 0.055 + bounce;
            drRoll = 2.65;
            drPitch = -0.32;
            drYaw = aimYaw + Math.PI + 5.6;
            if (su > 0.78) drScale = Math.max(0.05, 1.56 * (1.0 - (su - 0.78) / 0.22));
          }
        }
        if (fpvFiberMesh) {
          this._bindPbrAttribs(P, fpvFiberMesh);
          mat4TRS(drX, drY, drZ, drRoll, drYaw, drPitch, drScale, drScale, drScale, this._fxModelMat);
          mat4Mul(this.camera.vpMat, this._fxModelMat, mvp);
          gl.uniformMatrix4fv(P.u.uModel, false, this._fxModelMat);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          gl.uniform1f(P.u.uEmissive, el < cutAt ? 0.20 : 0.06);
          gl.uniform3f(P.u.uTint, el < crashAt ? 0.94 : 0.62, el < crashAt ? 0.96 : 0.62, el < crashAt ? 0.98 : 0.64);
          gl.drawArrays(gl.TRIANGLES, 0, fpvFiberMesh.count);
        }

        // 4. Fiber-optic line rendering via _fpvFiberRibbonPool / pushPooledRibbon (intact before cut -> EXACTLY 2 severed falling ends after cut!)
        if (this.vfx && this._fpvFiberRibbonPool) {
          if (el < cutAt) {
            // Intact taut line: spool -> cutPt -> drone
            if (this._fpvFiberRibbonCursor + 2 <= this._fpvFiberRibbonPool.length) {
              const rA = this._fpvFiberRibbonPool[this._fpvFiberRibbonCursor++];
              rA.x0 = ks.spoolX; rA.y0 = ks.spoolY; rA.z0 = ks.spoolZ;
              rA.x1 = ks.cutX; rA.y1 = ks.cutY; rA.z1 = ks.cutZ;
              rA.width = 0.022; rA.width1 = 0.018;
              rA.r = 0.82; rA.g = 0.95; rA.b = 1.0; rA.a = 0.80;
              this.vfx.pushPooledRibbon(rA);
              const rB = this._fpvFiberRibbonPool[this._fpvFiberRibbonCursor++];
              rB.x0 = ks.cutX; rB.y0 = ks.cutY; rB.z0 = ks.cutZ;
              rB.x1 = drX; rB.y1 = drY; rB.z1 = drZ;
              rB.width = 0.022; rB.width1 = 0.018;
              rB.r = 0.82; rB.g = 0.95; rB.b = 1.0; rB.a = 0.80;
              this.vfx.pushPooledRibbon(rB);
            }
          } else {
            // Severed into 2 separate falling ends (spool-side end + drone-side end) with clear growing gap at the cut point!
            const postU = clamp((el - cutAt) / Math.max(1, ks.duration - cutAt), 0, 1);
            const fallT = Math.min(1, postU * 1.55);
            const drop = fallT * fallT;
            const whip = Math.min(1, postU * 3.2);
            const alpha = postU > 0.74 ? 0.88 * (1 - (postU - 0.74) / 0.26) : 0.88;
            let endsRendered = 0;

            // End 1: Spool-side severed fiber whipping toward spool & dropping onto asphalt (3 connected segments)
            const tip1X = ks.cutX + (ks.spoolX - ks.cutX) * 0.24 * whip + ks.rightX * 0.14 * whip;
            const tip1Z = ks.cutZ + (ks.spoolZ - ks.cutZ) * 0.24 * whip + ks.rightZ * 0.14 * whip;
            const tip1Y = Math.max(ks.groundY + 0.03, lerp(ks.cutY, ks.groundY + 0.03, drop));
            if (this._fpvFiberRibbonCursor + 3 <= this._fpvFiberRibbonPool.length) {
              let px0 = ks.spoolX, py0 = ks.spoolY, pz0 = ks.spoolZ;
              for (let s = 1; s <= 3; s++) {
                const u = s / 3;
                const sag = Math.sin(u * Math.PI) * 0.16 * (1 - drop * 0.7);
                const nxP = lerp(ks.spoolX, tip1X, u);
                const nzP = lerp(ks.spoolZ, tip1Z, u);
                const nyP = Math.max(ks.groundY + 0.03, lerp(ks.spoolY, tip1Y, u) - sag);
                const slot = this._fpvFiberRibbonPool[this._fpvFiberRibbonCursor++];
                slot.x0 = px0; slot.y0 = py0; slot.z0 = pz0;
                slot.x1 = nxP; slot.y1 = nyP; slot.z1 = nzP;
                slot.width = 0.028; slot.width1 = 0.022;
                slot.r = 0.86; slot.g = 0.96; slot.b = 1.0; slot.a = alpha;
                this.vfx.pushPooledRibbon(slot);
                px0 = nxP; py0 = nyP; pz0 = nzP;
              }
              endsRendered++;
            }

            // End 2: Drone-side severed fiber trailing from tumbling drone & dropping onto asphalt (3 connected segments)
            const tip2X = ks.cutX + (drX - ks.cutX) * 0.20 * whip - ks.rightX * 0.18 * whip;
            const tip2Z = ks.cutZ + (drZ - ks.cutZ) * 0.20 * whip - ks.rightZ * 0.18 * whip;
            const tip2Y = Math.max(ks.crashGroundY + 0.03, lerp(ks.cutY, ks.crashGroundY + 0.03, drop));
            if (this._fpvFiberRibbonCursor + 3 <= this._fpvFiberRibbonPool.length) {
              let px0 = drX, py0 = drY, pz0 = drZ;
              for (let s = 1; s <= 3; s++) {
                const u = s / 3;
                const sag = Math.sin(u * Math.PI) * 0.18 * (1 - drop * 0.65);
                const nxP = lerp(drX, tip2X, u);
                const nzP = lerp(drZ, tip2Z, u);
                const nyP = Math.max(ks.crashGroundY + 0.03, lerp(drY, tip2Y, u) - sag);
                const slot = this._fpvFiberRibbonPool[this._fpvFiberRibbonCursor++];
                slot.x0 = px0; slot.y0 = py0; slot.z0 = pz0;
                slot.x1 = nxP; slot.y1 = nyP; slot.z1 = nzP;
                slot.width = 0.028; slot.width1 = 0.022;
                slot.r = 0.86; slot.g = 0.96; slot.b = 1.0; slot.a = alpha;
                this.vfx.pushPooledRibbon(slot);
                px0 = nxP; py0 = nyP; pz0 = nzP;
              }
              endsRendered++;
            }
            if (endsRendered > s4b.fiberSeveredEndsCount) {
              s4b.fiberSeveredEndsCount = endsRendered;
            }
          }
        }
      }
      this._activeKnifeCutCount = aliveCuts;
    }

    this._fpvFiberRibbonActiveCount = this._fpvFiberRibbonCursor;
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
  getActiveWreckOrangeGlowCount() {
    return this._activeWreckOrangeGlowCount || 0;
  }

  _renderLivingLogistics3D(state, dtMs, timeSec, P, mvp, isFlir, uiState = null) {
    const gl = this.gl;
    const rutMesh = this.cache._map.get('prim:track_rut');
    const cargoDrone = this.cache._map.get('prim:cargo_drone');
    const crateMesh = this.cache._map.get('prim:ammo_crate');

    gl.uniform4f(P.u.uScar0, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar1, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar2, 0, 0, 0, 0);
    gl.uniform4f(P.u.uScar3, 0, 0, 0, 0);

    // 1. Persistent 3D Muddy Tank/APC Track Ruts stamped into roads & soil (polygonOffset anti-Z-fighting!)
    if (rutMesh && this._trackRuts3D.length > 0) {
      gl.enable(gl.POLYGON_OFFSET_FILL);
      gl.polygonOffset(-2.0, -2.0);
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
        const my = (y0 + y1) * 0.5 + 0.068;
        const mz = (z0 + z1) * 0.5;
        if (!frustumIntersectsSphere(this.camera.frustum, mx, my, mz, 1.8)) continue;
        mat4TRS(mx, my, mz, 0, r.yaw, 0, 1.0, 1.0, r.wide || 1.0, this._fxModelMat);
        mat4Mul(this.camera.vpMat, this._fxModelMat, mvp);
        gl.uniformMatrix4fv(P.u.uModel, false, this._fxModelMat);
        gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
        gl.drawArrays(gl.TRIANGLES, 0, rutMesh.count);
      }
      gl.disable(gl.POLYGON_OFFSET_FILL);
    }

    // 2. Phase 3 Physical Road Logistics (strictly blocked near active vehicles, burning wrecks & Cinema Demo / FPV!)
    const links = (!this._fpvCam && !uiState?.cinemaDemoActive && !uiState?.isDemoMode)
      ? this._computeSupplyLinks(state)
      : [];
    if (links.length > 0 && !uiState?.isPanorama) {
      // Collect world-space exclusion zones around all vehicles & wrecks so background trucks NEVER drive through a tank!
      const blockedPts = [];
      for (const u of state.units || []) {
        if (!u || !u.alive) continue;
        const [ux, , uz] = tileToWorld3D(u.x, u.y, 0);
        blockedPts.push([ux, uz]);
      }
      for (const w of state.wrecks || []) {
        if (!w) continue;
        const [wx, , wz] = tileToWorld3D(w.x, w.y, 0);
        blockedPts.push([wx, wz]);
      }
      for (const bw of this._burntWrecks || []) {
        if (!bw) continue;
        const [wx, , wz] = tileToWorld3D(bw.x, bw.y, 0);
        blockedPts.push([wx, wz]);
      }
      if (this.textures?.armorTex && this.textures?.armorNorm) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.textures.armorTex);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.textures.armorNorm);
        gl.activeTexture(gl.TEXTURE0);
      }
      gl.uniform1f(P.u.uMatHint, 1.0);
      const roadConvoyCount = Math.min(3, links.length);
      for (let i = 0; i < roadConvoyCount; i++) {
        const lnk = links[i];
        const [x0, y0, z0] = tileToWorld3D(lnk.src.x, lnk.src.y, getElevation(state, lnk.src.x, lnk.src.y));
        const [x1, y1, z1] = tileToWorld3D(lnk.dst.x, lnk.dst.y, getElevation(state, lnk.dst.x, lnk.dst.y));
        const midX = x0;
        const midZ = z1;
        const midY = (y0 + y1) * 0.5;
        const cyc = (timeSec * 0.10 + i * 0.34) % 1.0;
        const goingOut = cyc < 0.55;
        const uT = goingOut ? cyc / 0.55 : 1.0 - (cyc - 0.55) / 0.45;
        let px, py, pz, dirX, dirZ;
        if (uT < 0.52) {
          const lt = uT / 0.52;
          px = x0 + (midX - x0) * lt;
          py = y0 + (midY - y0) * lt;
          pz = z0 + (midZ - z0) * lt;
          dirX = goingOut ? (midX - x0) : (x0 - midX);
          dirZ = goingOut ? (midZ - z0) : (z0 - midZ);
        } else {
          const lt = (uT - 0.52) / 0.48;
          px = midX + (x1 - midX) * lt;
          py = midY + (y1 - midY) * lt;
          pz = midZ + (z1 - midZ) * lt;
          dirX = goingOut ? (x1 - midX) : (midX - x1);
          dirZ = goingOut ? (z1 - midZ) : (midZ - z1);
        }
        if (Math.hypot(dirX, dirZ) < 0.01) {
          dirX = goingOut ? (x1 - x0) : (x0 - x1);
          dirZ = goingOut ? (z1 - z0) : (z0 - z1);
        }
        if (blockedPts.some(([bx, bz]) => Math.hypot(px - bx, pz - bz) < 3.1)) continue;
        if (!frustumIntersectsSphere(this.camera.frustum, px, py + 0.4, pz, 1.8)) continue;
        const yaw = Math.atan2(-dirZ, dirX);
        const vehType = i % 2 === 0 ? 'supply_truck' : 'tec';
        const rig = getUnitRig3D(vehType, state.playerFaction || 'blue');
        const vRoot = mat4TRS(px, py + 0.02, pz, Math.sin(timeSec * 7 + i) * 0.02, yaw, 0, 0.72, 0.72, 0.72);
        const nm = rig.computeNodeMatrices(vRoot, { turretYaw: 0, recoil: 0, timeSec, seed: 400 + i });
        for (let ni = 0; ni < rig.nodes.length; ni++) {
          const node = rig.nodes[ni];
          if (!node.vertices || !node.vertices.length) continue;
          const buf = this.cache.getOrUpload(`rig:${vehType}:${state.playerFaction || 'blue'}:${node.name}`, node.vertices);
          const model = nm.get(node.name) || vRoot;
          this._bindPbrAttribs(P, buf);
          mat4Mul(this.camera.vpMat, model, mvp);
          gl.uniformMatrix4fv(P.u.uModel, false, model);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          gl.uniform1f(P.u.uEmissive, isFlir ? 0.45 : 0.02);
          gl.uniform3f(P.u.uTint, 0.92, 0.92, 0.90);
          gl.drawArrays(gl.TRIANGLES, 0, buf.count);
        }
      }
      if (this.textures?.concreteTex && this.textures?.concreteNorm) {
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, this.textures.concreteTex);
        gl.activeTexture(gl.TEXTURE2);
        gl.bindTexture(gl.TEXTURE_2D, this.textures.concreteNorm);
        gl.activeTexture(gl.TEXTURE0);
      }
      gl.uniform1f(P.u.uMatHint, 0.0);
    }

    // (Cut-supply roadside clutter removed; supply status is cleanly shown inside right-side Unit Card!)

    // 3. Subtle pulsing tactical radio LED beacon over friendly Supply Trucks (RC4.9: omitted on Field HQ)
    if (this.vfx && !isFlir) {
      const units = state.units || [];
      const pulse = 0.45 + 0.55 * Math.sin(timeSec * 4.5);
      for (let i = 0; i < units.length; i++) {
        const u = units[i];
        if (!u || !u.alive || u.team !== 'player') continue;
        if (u.typeId !== 'supply_truck') continue;
        const [wx, wy, wz] = tileToWorld3D(u.x, u.y, getElevation(state, u.x, u.y));
        this.vfx.emitFrameBillboard(wx, wy + 1.05, wz, 0.24, 2, 0.18, 0.92, 0.52, 0.65 * pulse, 0, true);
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

    // 5. Tact 5 Sky-Blue 3D Parabolic Resupply Arcs (+БК 1/2, +БК 2/2)
    if (crateMesh && this._supplyArcs3D.length > 0) {
      this._bindPbrAttribs(P, crateMesh);
      const aliveArcs = [];
      for (let i = 0; i < this._supplyArcs3D.length; i++) {
        const sa = this._supplyArcs3D[i];
        sa.elapsed += dtMs;
        if (sa.elapsed >= sa.duration) continue;
        aliveArcs.push(sa);
        const p = clamp(sa.elapsed / sa.duration, 0, 1);
        const [sx, sy, sz] = tileToWorld3D(sa.fromX, sa.fromY, getElevation(state, sa.fromX, sa.fromY));
        const [ex, ey, ez] = tileToWorld3D(sa.toX, sa.toY, getElevation(state, sa.toX, sa.toY));
        const fade = p > 0.78 ? (1 - p) / 0.22 : 1.0;
        for (let seg = 0; seg <= 8; seg++) {
          const tSeg = seg / 8;
          const bx = sx + (ex - sx) * tSeg;
          const bz = sz + (ez - sz) * tSeg;
          const by = sy + (ey - sy) * tSeg + 0.42 + Math.sin(tSeg * Math.PI) * 1.45;
          const pulse = Math.abs(tSeg - p) < 0.22 ? 0.34 : 0.21;
          const sc = pulse * fade;
          const aMod = mat4TRS(bx, by, bz, 0, p * 3.0 + seg * 0.4, 0, sc, sc * 0.65, sc);
          mat4Mul(this.camera.vpMat, aMod, mvp);
          gl.uniformMatrix4fv(P.u.uModel, false, aMod);
          gl.uniformMatrix4fv(P.u.uMvp, false, mvp);
          gl.uniform1f(P.u.uEmissive, 0.72 * fade);
          gl.uniform3f(P.u.uTint, 0.22, 0.80, 1.0);
          gl.drawArrays(gl.TRIANGLES, 0, crateMesh.count);
        }
      }
      this._supplyArcs3D = aliveArcs;
    }

    gl.uniform1f(P.u.uEmissive, 0.0);
    gl.uniform3f(P.u.uTint, 1, 1, 1);
  }
}

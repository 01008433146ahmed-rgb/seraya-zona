// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Isolated Lazy-Loaded 3D Shot & Recon PiP Adapter (`demo_3d`)
// Adapted from C:\Project\render-3d\ using offline vendored Three.js.
// - Never imported outside `demo_3d` mode.
// - Lightweight PiP profile: pixelRatio = 1, 512x512 shadows, 256px PBR/IBL, 0 N8AO.
// - Async idle warmup (`warmupInIdle`) + `renderer.compile` to eliminate first-shot freeze.
// - Reuses a single THREE.WebGLRenderer, Scene, Diorama, FX & unit cache.
// - Compresses combat prep phase to 0.3–0.4s; supports 2.2–2.8s recon PiP (`recon_uav`, `sat_recon`).
// - Clamps dt <= 0.05s and starts clip timer strictly after first rendered frame.
// - Emits idempotent `onImpact` (and immediately flushes on skip/preempt/stop).
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../../vendor/three/three.module.min.js?v=ee37263543a9';
import { t } from '../../i18n.js?v=ee37263543a9';
import { UNITS_BY_ID } from './unitsManifest.js?v=ee37263543a9';
import { createPBRForge } from './materials/pbrForge.js?v=ee37263543a9';
import { buildProceduralEnvironment } from './scene/envSky.js?v=ee37263543a9';
import { createDiorama } from './scene/diorama.js?v=ee37263543a9';
import { createFXSystem } from './scene/fxSystem.js?v=ee37263543a9';
import { createOpticOverlay } from './scene/opticOverlay.js?v=ee37263543a9';
import {
  getProceduralSmokeTexture,
  getRotorBlurTexture,
  getContactShadowTexture
} from './scene/smokeSystem.js?v=ee37263543a9';
import { getUnitBuilder } from './units/registry.js?v=ee37263543a9';

// Register all 19 combat unit builders + 2 HQ recon builders
import './units/mor.js?v=ee37263543a9';
import './units/fpv_fiber.js?v=ee37263543a9';
import './units/tnk.js?v=ee37263543a9';
import './units/ass.js?v=ee37263543a9';
import './units/apc.js?v=ee37263543a9';
import './units/mrl.js?v=ee37263543a9';
import './units/atg.js?v=ee37263543a9';
import './units/par.js?v=ee37263543a9';
import './units/inf.js?v=ee37263543a9';
import './units/tec.js?v=ee37263543a9';
import './units/fpv.js?v=ee37263543a9';
import './units/bmb.js?v=ee37263543a9';
import './units/aid.js?v=ee37263543a9';
import './units/eng.js?v=ee37263543a9';
import './units/hel.js?v=ee37263543a9';
import './units/crm.js?v=ee37263543a9';
import './units/bal.js?v=ee37263543a9';
import './units/sbm.js?v=ee37263543a9';
import './units/usv.js?v=ee37263543a9';
import './units/recon_uav.js?v=ee37263543a9';
import './units/sat_recon.js?v=ee37263543a9';

const MIN_RUN_SEC = 2.5;
const MAX_RUN_SEC = 3.5;
const MIN_RECON_SEC = 1.75;
const MAX_RECON_SEC = 2.8;
const TARGET_PREP_SEC = 0.35;
const FADE_OUT_MS = 220;
const OPTIC_W = 960;
const OPTIC_H = 540;

const MAX_CACHED_UNITS = 3;
// Keep the 3 heaviest main-battle 3D PiP mechanics hot in LRU while precompiling shared PBR materials in 1 pass
// so FPV drones (`fpv_fiber`, `fpv`), Spy Satellite (`sat_recon`), HQ Artillery (`mrl`), and HQ Cruise Missile (`crm`)
// launch with zero shader-compile stall while staying strictly within the VRAM safety profile.
const WARMUP_UNITS = Object.freeze(['fpv_fiber', 'sat_recon', 'mrl']);
const PRECOMPILED_STARTER_UNITS = Object.freeze(['fpv_fiber', 'fpv', 'sat_recon', 'mrl', 'crm']);

const UNIT_FALLBACK_MAP = Object.freeze({
  hq_satellite: 'sat_recon',
  hq_artillery: 'mrl',
  hq_missile: 'crm',
  hq_bunker: 'inf',
  mg: 'inf',
  hmg: 'inf',
  pkp: 'inf',
  infantry: 'inf',
  mg_team: 'inf',
  rifle: 'inf',
  supply_truck: 'apc',
  ew: 'inf',
  rec: 'recon_uav',
  uav: 'recon_uav',
  rer_station: 'recon_uav'
});

// Unit-normalized [0..1] prep-end (fire/launch moment) & target impact/lock timestamps
const DEFAULT_TIMING_PROFILE = Object.freeze({ prepEndNorm: 0.30, impactNorm: 0.72 });
const UNIT_TIMING_PROFILES = Object.freeze({
  tnk: Object.freeze({ prepEndNorm: 0.41, impactNorm: 0.72 }),
  mor: Object.freeze({ prepEndNorm: 0.39, impactNorm: 0.73 }),
  fpv_fiber: Object.freeze({ prepEndNorm: 0.092, impactNorm: 0.868 }),
  fpv: Object.freeze({ prepEndNorm: 0.097, impactNorm: 0.867 }),
  ass: Object.freeze({ prepEndNorm: 0.28, impactNorm: 0.72 }),
  inf: Object.freeze({ prepEndNorm: 0.24, impactNorm: 0.70 }),
  apc: Object.freeze({ prepEndNorm: 0.28, impactNorm: 0.70 }),
  atg: Object.freeze({ prepEndNorm: 0.36, impactNorm: 0.73 }),
  eng: Object.freeze({ prepEndNorm: 0.39, impactNorm: 0.73 }),
  par: Object.freeze({ prepEndNorm: 0.35, impactNorm: 0.68 }),
  mrl: Object.freeze({ prepEndNorm: 0.32, impactNorm: 0.74 }),
  tec: Object.freeze({ prepEndNorm: 0.26, impactNorm: 0.70 }),
  bmb: Object.freeze({ prepEndNorm: 0.24, impactNorm: 0.74 }),
  aid: Object.freeze({ prepEndNorm: 0.20, impactNorm: 0.87 }),
  hel: Object.freeze({ prepEndNorm: 0.28, impactNorm: 0.72 }),
  crm: Object.freeze({ prepEndNorm: 0.22, impactNorm: 0.74 }),
  bal: Object.freeze({ prepEndNorm: 0.24, impactNorm: 0.72 }),
  sbm: Object.freeze({ prepEndNorm: 0.22, impactNorm: 0.72 }),
  usv: Object.freeze({ prepEndNorm: 0.14, impactNorm: 0.85 }),
  recon_uav: Object.freeze({ prepEndNorm: 0.0, impactNorm: 0.78 }),
  sat_recon: Object.freeze({ prepEndNorm: 0.0, impactNorm: 0.68 })
});

let _nextRendererId = 1;
let _singleton = null;

function scheduleWarmupStep(fn) {
  // Priority rAF-paced warmup (~16ms per slice instead of 120ms+ requestIdleCallback stalls)
  // completes full renderer + diorama + 5 starter units warmup before the player's first click!
  if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
    return {
      kind: 'raf',
      id: window.requestAnimationFrame(() => fn())
    };
  }
  return {
    kind: 'timeout',
    id: setTimeout(fn, 0)
  };
}

function cancelWarmupStep(handle) {
  if (!handle) return;
  if (handle.kind === 'raf' && typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
    window.cancelAnimationFrame(handle.id);
  } else {
    clearTimeout(handle.id);
  }
}

function clampDuration(rawSec, isRecon = false) {
  if (isRecon) {
    const val = Number.isFinite(rawSec) ? rawSec : 2.5;
    return Math.max(MIN_RECON_SEC, Math.min(MAX_RECON_SEC, val));
  }
  const scaled = (Number.isFinite(rawSec) ? rawSec : 3.2) * 0.88;
  return Math.max(MIN_RUN_SEC, Math.min(MAX_RUN_SEC, scaled));
}

function resolveBuilderId(unitTypeId) {
  const id = String(unitTypeId || 'inf');
  if (getUnitBuilder(id)) return id;
  const mapped = UNIT_FALLBACK_MAP[id];
  if (mapped && getUnitBuilder(mapped)) return mapped;
  return getUnitBuilder('tnk') ? 'tnk' : 'inf';
}

function getTimingProfile(unitId) {
  return UNIT_TIMING_PROFILES[unitId] || DEFAULT_TIMING_PROFILE;
}

/**
 * Piecewise time-warp compressing long combat prep phases (> 0.35s) down to ~0.35s
 * wall-clock time while preserving full fire/flight/detonation motion smoothly.
 */
function mapWallNormToUnitNorm(unitId, wallNorm, durationSec) {
  const clamped = Math.max(0, Math.min(1, wallNorm));
  const { prepEndNorm } = getTimingProfile(unitId);
  if (prepEndNorm <= 0.01) return clamped;
  const targetPrepWall = Math.min(0.14, TARGET_PREP_SEC / Math.max(MIN_RECON_SEC, durationSec));
  if (prepEndNorm <= targetPrepWall) {
    return clamped;
  }
  if (clamped <= targetPrepWall) {
    return (clamped / targetPrepWall) * prepEndNorm;
  }
  const remWall = (clamped - targetPrepWall) / Math.max(1e-4, 1 - targetPrepWall);
  return prepEndNorm + remWall * (1 - prepEndNorm);
}

function computeWallPrepSec(unitId, durationSec) {
  const { prepEndNorm } = getTimingProfile(unitId);
  if (prepEndNorm <= 0.01) return 0;
  const targetPrepWall = Math.min(0.14, TARGET_PREP_SEC / Math.max(MIN_RECON_SEC, durationSec));
  return Math.min(prepEndNorm, targetPrepWall) * durationSec;
}

function computeWallImpactSec(unitId, durationSec, jammed = false) {
  const { prepEndNorm, impactNorm } = getTimingProfile(unitId);
  const targetUnitNorm = jammed ? Math.min(impactNorm, 0.58) : impactNorm;
  const targetPrepWall = Math.min(0.14, TARGET_PREP_SEC / Math.max(MIN_RECON_SEC, durationSec));
  if (prepEndNorm <= targetPrepWall || prepEndNorm <= 0.01) {
    return targetUnitNorm * durationSec;
  }
  if (targetUnitNorm <= prepEndNorm) {
    return (targetUnitNorm / prepEndNorm) * targetPrepWall * durationSec;
  }
  const remUnit = (targetUnitNorm - prepEndNorm) / Math.max(1e-4, 1 - prepEndNorm);
  return (targetPrepWall + remUnit * (1 - targetPrepWall)) * durationSec;
}

class Demo3dPipController {
  constructor() {
    this.wrapEl = null;
    this.webglCanvas = null;
    this.opticCanvas = null;
    this.titleEl = null;
    this.badgeEl = null;
    this.skipHintEl = null;
    this.progressBarEl = null;

    this.initialized = false;
    this.warmedUp = false;
    this.warmupMs = 0;
    this.warmupSlices = { rendererMs: 0, dioramaMs: 0, unitsMs: 0, compileMs: 0 };
    this.lastPlayStartMs = 0;
    this._stageRendererReady = false;
    this._stageDioramaReady = false;
    this._warmupHandle = null;
    this._warmupIndex = 0;
    this._warmupStartMs = 0;

    this.rendererId = 0;
    this.renderer = null;
    this.scene = null;
    this.camera = null;
    this.sunLight = null;
    this.hemiLight = null;
    this.materials = null;
    this.diorama = null;
    this.fx = null;
    this.opticOverlay = null;
    this.unitRoot = null;
    this.unitCache = new Map();
    this._sharedMaterials = null;
    this._sharedTextures = null;
    this._compiledUnitIds = new Set();
    this.evictedUnitsCount = 0;

    this.active = false;
    this.paused = false;
    this.contextLost = false;
    this.runCount = 0;
    this.skipCount = 0;
    this.fireCount = 0;
    this.impactCount = 0;
    this.lastUnitId = null;
    this.lastUnitGroupName = null;
    this.lastDurationSec = 0;
    this.lastPrepSec = 0;
    this.lastImpactSec = 0;
    this.lastFireAtSec = 0;
    this.lastImpactAtSec = 0;
    this.lastEntrenched = false;
    this.lastReconTargets = [];
    this.currentRun = null;

    this._rafId = null;
    this._fadeTimer = null;
    this._lastFrameMs = 0;
    this._totalTime = 0;
    this._domBound = false;
    this._lifecycleBound = false;
    this._resizeObserver = null;
    this._pointerDownOnWrap = false;
    this._modeObj = { mode: 'firing', gridX: 9, gridY: 5, detectedTargets: [] };

    this._onWrapPointerDown = () => {
      if (this.active) this._pointerDownOnWrap = true;
    };
    this._onWindowPointerUp = () => {
      if (this._pointerDownOnWrap) {
        setTimeout(() => {
          this._pointerDownOnWrap = false;
        }, 0);
      }
    };
    this._onWrapClick = (e) => {
      if (!this.active) return;
      if (e.isTrusted && !this._pointerDownOnWrap) return;
      this._pointerDownOnWrap = false;
      e.stopPropagation();
      this.skip('click');
    };
    this._onVisibility = () => {
      if (typeof document !== 'undefined' && document.hidden) {
        this.pause('visibilitychange');
      } else {
        this.resume('visibilitychange');
      }
    };
    this._onBlur = () => this.pause('blur');
    this._onFocus = () => {
      if (typeof document === 'undefined' || !document.hidden) {
        this.resume('focus');
      }
    };
    this._onWindowResize = () => this._syncViewportSize();
    this._tick = (now) => this._stepFrame(now);
  }

  _bindDomElements() {
    if (typeof document === 'undefined') return false;
    this.wrapEl = document.getElementById('demo3d-pip-wrap');
    this.webglCanvas = document.getElementById('demo3d-pip-canvas');
    this.opticCanvas = document.getElementById('demo3d-pip-optic');
    this.titleEl = document.getElementById('demo3d-pip-title');
    this.badgeEl = document.getElementById('demo3d-pip-badge');
    this.skipHintEl = document.getElementById('demo3d-pip-skip');
    this.progressBarEl = document.getElementById('demo3d-pip-progress-fill');
    if (!this.wrapEl || !this.webglCanvas || !this.opticCanvas) return false;

    if (!this._domBound) {
      this._domBound = true;
      this.wrapEl.addEventListener('pointerdown', this._onWrapPointerDown);
      this.wrapEl.addEventListener('click', this._onWrapClick);
      window.addEventListener('pointerup', this._onWindowPointerUp);
      window.addEventListener('resize', this._onWindowResize);
      if (typeof ResizeObserver !== 'undefined') {
        this._resizeObserver = new ResizeObserver(() => this._syncViewportSize());
        this._resizeObserver.observe(this.wrapEl);
      }
    }
    if (!this._lifecycleBound) {
      this._lifecycleBound = true;
      document.addEventListener('visibilitychange', this._onVisibility);
      window.addEventListener('blur', this._onBlur);
      window.addEventListener('focus', this._onFocus);
    }
    return true;
  }

  _initRendererStage() {
    if (this._stageRendererReady && this.renderer) return true;
    if (!this._bindDomElements()) return false;

    // Lightweight PiP profile: pixelRatio = 1, 512x512 shadows, 0 postprocessing/N8AO
    const renderer = new THREE.WebGLRenderer({
      canvas: this.webglCanvas,
      powerPreference: 'high-performance',
      antialias: true,
      alpha: false,
      stencil: false,
      depth: true
    });
    renderer.setPixelRatio(1);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    renderer.shadowMap.enabled = true;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    this.webglCanvas.addEventListener(
      'webglcontextlost',
      (ev) => {
        ev.preventDefault();
        this.contextLost = true;
        cancelWarmupStep(this._warmupHandle);
        this._warmupHandle = null;
        this._clearTimers();
        this._pointerDownOnWrap = false;
        const lostRun = this.currentRun;
        this.active = false;
        this.currentRun = null;
        this._hideImmediate();
        this.opticOverlay?.clear();
        if (lostRun) {
          this._fireImpactOnce(lostRun, { skipped: true, contextLost: true });
          if (lostRun.onFinish) {
            const cb = lostRun.onFinish;
            lostRun.onFinish = null;
            try {
              cb({ skipped: true, contextLost: true });
            } catch {
              // Ignore callback error
            }
          }
        }
        this._publishStatus();
      },
      false
    );
    this.webglCanvas.addEventListener(
      'webglcontextrestored',
      () => {
        this.contextLost = false;
        this._compiledUnitIds.clear();
        this._syncViewportSize();
        this._publishStatus();
      },
      false
    );

    const scene = new THREE.Scene();
    const env = buildProceduralEnvironment(renderer);
    scene.environment = env.envMap;
    if ('environmentIntensity' in scene) {
      scene.environmentIntensity = 0.78;
    }
    scene.background = env.backgroundTex;
    scene.backgroundBlurriness = 0.02;
    scene.backgroundIntensity = 0.94;
    scene.fog = new THREE.FogExp2(0x4c5662, 0.0038);

    const camera = new THREE.PerspectiveCamera(48, 16 / 9, 0.08, 280);
    camera.position.set(11, 5.2, 11);

    const sunTargetPos = new THREE.Vector3(0, 0, -5);
    const sunLight = new THREE.DirectionalLight(0xffe0b8, 4.10);
    sunLight.position.copy(env.sunDirection).multiplyScalar(38).add(sunTargetPos);
    sunLight.target.position.copy(sunTargetPos);
    sunLight.castShadow = true;
    sunLight.shadow.mapSize.set(512, 512);
    sunLight.shadow.camera.near = 6;
    sunLight.shadow.camera.far = 68;
    sunLight.shadow.camera.left = -11;
    sunLight.shadow.camera.right = 11;
    sunLight.shadow.camera.top = 11;
    sunLight.shadow.camera.bottom = -11;
    sunLight.shadow.bias = -0.00020;
    sunLight.shadow.normalBias = 0.014;
    sunLight.shadow.radius = 1.1;
    scene.add(sunLight);
    scene.add(sunLight.target);

    // Cool steel overcast sky fill + grounded mud bounce (preserves deep black crevices without crushing receiver silhouettes)
    const hemiLight = new THREE.HemisphereLight(0x96b0cc, 0x26201a, 0.52);
    scene.add(hemiLight);

    const opticOverlay = createOpticOverlay(this.opticCanvas);
    opticOverlay.resize(OPTIC_W, OPTIC_H);

    const unitRoot = new THREE.Group();
    unitRoot.name = 'Demo3dPipUnitRoot';
    scene.add(unitRoot);

    this.renderer = renderer;
    this.rendererId = _nextRendererId++;
    this.scene = scene;
    this.camera = camera;
    this.sunLight = sunLight;
    this.hemiLight = hemiLight;
    this.opticOverlay = opticOverlay;
    this.unitRoot = unitRoot;
    this._stageRendererReady = true;
    this._syncViewportSize();
    return true;
  }

  _initDioramaStage() {
    if (this._stageDioramaReady && this.diorama) return true;
    if (!this._initRendererStage()) return false;

    const materials = createPBRForge();
    const sharedMaterials = new Set();
    const sharedTextures = new Set();
    for (const mat of Object.values(materials)) {
      if (!mat) continue;
      sharedMaterials.add(mat);
      for (const val of Object.values(mat)) {
        if (val && val.isTexture) sharedTextures.add(val);
      }
    }
    sharedTextures.add(getProceduralSmokeTexture(256));
    sharedTextures.add(getRotorBlurTexture(256));
    sharedTextures.add(getContactShadowTexture(128));
    this._sharedMaterials = sharedMaterials;
    this._sharedTextures = sharedTextures;

    const diorama = createDiorama(materials);
    // Each panel block has a full-height interior box. Isolate its materials
    // from the street and vehicles before shader warmup.
    if (diorama.root.name === 'Diorama_Alt_Bakhmut') {
      const facades = new Map();
      for (const block of diorama.root.children) {
        if (!block.children.some(o => o.geometry?.type === 'BoxGeometry' &&
            o.geometry.parameters.width > 8 && o.geometry.parameters.height > 4)) continue;
        block.traverse(o => {
          if (!o.isMesh || !o.material?.isMaterial) return;
          let mat = facades.get(o.material);
          if (!mat) {
            mat = o.material.clone();
            mat.name = 'BakhmutPanel';
            mat.onBeforeCompile = shader => {
              // Preserve panel seams and windows through fog and tone mapping.
              shader.fragmentShader = shader.fragmentShader.replace('#include <fog_fragment>', `
                #include <fog_fragment>
                float panelLight = dot(gl_FragColor.rgb, vec3(0.299, 0.587, 0.114));
                gl_FragColor.rgb = vec3(1.12, 1.00, 0.80) * panelLight
                  + vec3(0.08, 0.065, 0.048) * smoothstep(0.13, 0.46, panelLight);
              `);
            };
            facades.set(o.material, mat);
            sharedMaterials.add(mat);
          }
          o.material = mat;
        });
      }
    }
    diorama.syncLighting(
      this.sunLight.color,
      this.sunLight.intensity,
      this.hemiLight.color,
      this.hemiLight.groundColor
    );
    this.scene.add(diorama.root);

    const fx = createFXSystem(this.scene, materials);
    fx.setCamera(this.camera);
    fx.syncLighting(
      this.sunLight.color,
      this.sunLight.intensity,
      this.hemiLight.color,
      this.hemiLight.groundColor
    );

    this.materials = materials;
    this.diorama = diorama;
    this.fx = fx;
    this._stageDioramaReady = true;
    this.initialized = true;
    this._publishStatus();
    return true;
  }

  _ensureInitialized() {
    if (this.initialized && this.renderer && this.diorama) return true;
    if (!this._initRendererStage()) return false;
    return this._initDioramaStage();
  }

  /**
   * Priority rAF-paced warmup triggered immediately on entering `demo_3d` (before fade completes):
   * splits WebGLRenderer, 256px PBR/Diorama, and 5 starter units (`atg`, `inf`, `mor`, `fpv_fiber`, `tnk`)
   * across consecutive animation frames while respecting MAX_CACHED_UNITS=3 LRU so all shared shaders &
   * textures are GPU-resident before the player's first click with zero main-thread freeze.
   */
  warmupInIdle() {
    if (this.warmedUp || this._warmupHandle) return;
    this._warmupStartMs = typeof performance !== 'undefined' ? performance.now() : 0;

    const runNextSlice = () => {
      this._warmupHandle = null;
      if (this.contextLost) return;
      if (!this._stageRendererReady) {
        const s0 = performance.now();
        if (!this._initRendererStage()) return;
        this.warmupSlices.rendererMs = Math.round(performance.now() - s0);
        this._warmupHandle = scheduleWarmupStep(runNextSlice);
        return;
      }
      if (!this._stageDioramaReady) {
        const s0 = performance.now();
        if (!this._initDioramaStage()) return;
        this.warmupSlices.dioramaMs = Math.round(performance.now() - s0);
        this._warmupHandle = scheduleWarmupStep(runNextSlice);
        return;
      }
      if (this._warmupIndex < WARMUP_UNITS.length) {
        const s0 = performance.now();
        const uid = WARMUP_UNITS[this._warmupIndex++];
        this._getOrBuildUnit(uid);
        this.warmupSlices.unitsMs += Math.round(performance.now() - s0);
        this._warmupHandle = scheduleWarmupStep(runNextSlice);
        return;
      }
      // Single-pass async GPU shader compile (KHR_parallel_shader_compile, non-blocking!) & PBR texture upload
      if (!this.active && this.renderer && this.scene && this.camera) {
        const s0 = performance.now();
        let probeGeo = null;
        let probeGroup = null;
        let sampleUnit = null;
        const addedUnits = [];
        const savedVis = [];

        let probeCleaned = false;
        const cleanupProbe = () => {
          if (probeCleaned) return;
          probeCleaned = true;
          this._cleanupWarmupProbe = null;
          for (let i = savedVis.length - 1; i >= 0; i--) {
            const [obj, vis, fc] = savedVis[i];
            obj.visible = vis;
            obj.frustumCulled = fc;
          }
          savedVis.length = 0;
          for (const u of addedUnits) {
            if (u?.group?.parent === this.unitRoot) {
              this.unitRoot.remove(u.group);
            }
          }
          addedUnits.length = 0;
          if (probeGroup && probeGroup.parent === this.scene) {
            this.scene.remove(probeGroup);
          }
          probeGeo?.dispose();
          probeGeo = null;
          probeGroup = null;
          this.fx?.beginFrame?.();
        };
        this._cleanupWarmupProbe = cleanupProbe;

        const finishCompileSlice = (ok) => {
          try {
            if (ok && !this.active && !this.contextLost && !probeCleaned && this.renderer && this.scene && this.camera) {
              this.renderer.render(this.scene, this.camera);
              for (const id of PRECOMPILED_STARTER_UNITS) {
                this._compiledUnitIds.add(id);
              }
            }
          } catch {
            // Ignore render warning on software contexts
          } finally {
            if (!this.active) {
              this.diorama?.setPositionPreset?.('vehicle');
              this.diorama?.setEntrenched?.(false);
            }
            cleanupProbe();
            this.warmupSlices.compileMs = Math.round(performance.now() - s0);
            this.warmedUp = true;
            const now = typeof performance !== 'undefined' ? performance.now() : 0;
            this.warmupMs = Math.max(0, Math.round(now - this._warmupStartMs));
            this._publishStatus();
          }
        };

        try {
          sampleUnit = this._getOrBuildUnit('fpv_fiber');
          probeGeo = new THREE.BoxGeometry(0.002, 0.002, 0.002);
          probeGroup = new THREE.Group();
          let px = -0.1;
          for (const mat of this._sharedMaterials || []) {
            if (!mat) continue;
            const m = new THREE.Mesh(probeGeo, mat);
            m.position.set(px, 1.5, -3.5);
            m.frustumCulled = false;
            px += 0.01;
            probeGroup.add(m);
          }
          this.scene.add(probeGroup);
          if (sampleUnit?.fpsCamRest) {
            this.camera.fov = sampleUnit.fpsCamRest.fov || 48;
            this.camera.updateProjectionMatrix();
            this.camera.position.copy(sampleUnit.fpsCamRest.pos);
            this.camera.lookAt(sampleUnit.fpsCamRest.lookAt);
          }
          if (this.unitRoot.children.length === 0) {
            for (const wid of WARMUP_UNITS) {
              const wu = this._getOrBuildUnit(wid);
              if (wu?.group && !wu.group.parent) {
                this.unitRoot.add(wu.group);
                addedUnits.push(wu);
              }
            }
          }
          this.diorama.setPositionPreset('infantry');
          this.diorama.setEntrenched?.(true);
          this.scene.traverse((obj) => {
            if (obj !== this.scene && !obj.isLight) {
              savedVis.push([obj, obj.visible, obj.frustumCulled]);
              obj.visible = true;
              obj.frustumCulled = false;
            }
          });

          if (typeof this.renderer.compileAsync === 'function') {
            this.renderer
              .compileAsync(this.scene, this.camera)
              .then(() => finishCompileSlice(true))
              .catch(() => finishCompileSlice(false));
            return;
          }
          this.renderer.compile(this.scene, this.camera);
          finishCompileSlice(true);
          return;
        } catch {
          finishCompileSlice(false);
          return;
        }
      }
      this.warmedUp = true;
      const now = typeof performance !== 'undefined' ? performance.now() : 0;
      this.warmupMs = Math.max(0, Math.round(now - this._warmupStartMs));
      this._publishStatus();
    };

    this._warmupHandle = scheduleWarmupStep(runNextSlice);
  }

  _syncViewportSize() {
    if (!this.renderer || !this.camera || !this.wrapEl) return;
    const rect = this.webglCanvas?.getBoundingClientRect();
    const cssW = Math.max(280, Math.round(rect?.width || this.wrapEl.clientWidth || 440));
    const cssH = Math.max(158, Math.round(rect?.height || Math.round((cssW * 9) / 16)));
    this.camera.aspect = cssW / cssH;
    this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(1);
    this.renderer.setSize(cssW, cssH, false);
    this.opticOverlay?.resize(OPTIC_W, OPTIC_H);
  }

  _disposeUnitEntry(unit) {
    if (!unit?.group) return;
    if (this.unitRoot && unit.group.parent === this.unitRoot) {
      this.unitRoot.remove(unit.group);
    }
    const disposedGeos = new Set();
    const disposedMats = new Set();
    unit.group.traverse((obj) => {
      if (obj.geometry && typeof obj.geometry.dispose === 'function' && !disposedGeos.has(obj.geometry)) {
        disposedGeos.add(obj.geometry);
        obj.geometry.dispose();
      }
      const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
      for (const mat of mats) {
        if (!mat || this._sharedMaterials?.has(mat) || disposedMats.has(mat)) continue;
        disposedMats.add(mat);
        for (const val of Object.values(mat)) {
          if (val && val.isTexture && !this._sharedTextures?.has(val)) {
            val.dispose();
          }
        }
        if (typeof mat.dispose === 'function') {
          mat.dispose();
        }
      }
    });
  }

  _evictLruUnits(keepUnitId = null) {
    let evictedAny = false;
    for (const key of this.unitCache.keys()) {
      if (this.unitCache.size <= MAX_CACHED_UNITS) break;
      if (key === keepUnitId || key === this.currentRun?.unitId) continue;
      const entry = this.unitCache.get(key);
      this.unitCache.delete(key);
      // Keep _compiledUnitIds intact across geometry eviction: shared PBR shader programs remain hot in renderer
      this._disposeUnitEntry(entry);
      this.evictedUnitsCount += 1;
      evictedAny = true;
    }
    if (evictedAny) {
      this.renderer?.renderLists?.dispose?.();
    }
  }

  _getOrBuildUnit(unitId) {
    if (this.unitCache.has(unitId)) {
      const existing = this.unitCache.get(unitId);
      // Refresh LRU recency order
      this.unitCache.delete(unitId);
      this.unitCache.set(unitId, existing);
      return existing;
    }
    const builder = getUnitBuilder(unitId);
    if (!builder) return null;
    const built = builder(this.materials, {
      targetPos: this.diorama.targetPos.clone(),
      diorama: this.diorama
    });
    this.unitCache.set(unitId, built);
    if (this.unitCache.size > MAX_CACHED_UNITS) {
      this._evictLruUnits(unitId);
    }
    return built;
  }

  _clearTimers() {
    this._cancelRaf();
    if (this._fadeTimer) {
      clearTimeout(this._fadeTimer);
      this._fadeTimer = null;
    }
  }

  _cancelRaf() {
    if (this._rafId != null) {
      cancelAnimationFrame(this._rafId);
      this._rafId = null;
    }
  }

  _hideImmediate() {
    if (!this.wrapEl) return;
    this.wrapEl.classList.remove('is-fading', 'is-jammed');
    this.wrapEl.classList.add('hidden');
    if (this.progressBarEl) this.progressBarEl.style.width = '0%';
  }

  _fireLaunchOnce(run) {
    if (!run || run.fireFired || run.impactFired) return;
    run.fireFired = true;
    this.fireCount += 1;
    this.lastFireAtSec = Number(run.elapsedSec.toFixed(3));
    const cb = run.onFire;
    run.onFire = null;
    this._publishStatus();
    if (typeof cb === 'function') {
      try {
        cb({
          unitId: run.unitId,
          elapsedSec: run.elapsedSec
        });
      } catch {
        // Ignore callback error
      }
    }
  }

  _setPipBadge({ text, style = '' }) {
    if (!this.badgeEl) return;
    this.badgeEl.textContent = text;
    this.badgeEl.className = ('demo3d-pip-badge ' + style).trim();
  }

  _fireImpactOnce(run, meta = {}) {
    if (!run || run.impactFired) return;
    const preFireSkip = !run.fireFired;
    // Never fire a delayed launch sound simultaneously with impact/skip
    run.onFire = null;
    run.impactFired = true;
    if (run.guided && this.currentRun === run && !meta.skipped && !meta.stopped && !meta.preempted) {
      this._setPipBadge(run.result);
      this.wrapEl.classList.toggle('is-jammed', run.jammed);
    }
    this.impactCount += 1;
    this.lastImpactAtSec = Number(run.elapsedSec.toFixed(3));
    const cb = run.onImpact;
    run.onImpact = null;
    this._publishStatus();
    if (typeof cb === 'function') {
      try {
        cb({
          unitId: run.unitId,
          skipped: Boolean(meta.skipped),
          preempted: Boolean(meta.preempted),
          stopped: Boolean(meta.stopped),
          contextLost: Boolean(meta.contextLost),
          preFireSkip
        });
      } catch {
        // Ignore callback error
      }
    }
  }

  playShot(spec = {}) {
    const startMs = typeof performance !== 'undefined' ? performance.now() : 0;
    if (!this._ensureInitialized()) {
      if (typeof spec.onImpact === 'function') {
        try {
          spec.onImpact({ skipped: true, fallback: true });
        } catch {
          // Ignore callback error
        }
      }
      return false;
    }
    if (this.contextLost) {
      if (typeof spec.onImpact === 'function') {
        try {
          spec.onImpact({ skipped: true, contextLost: true });
        } catch {
          // Ignore callback error
        }
      }
      return false;
    }

    // Preempt any in-flight run cleanly: flush its onImpact immediately so the map never stalls
    this._cleanupWarmupProbe?.();
    this._clearTimers();
    this._pointerDownOnWrap = false;
    if (this.currentRun) {
      const prevRun = this.currentRun;
      this.currentRun = null;
      this._fireImpactOnce(prevRun, { skipped: true, preempted: true });
      if (prevRun.onFinish) {
        const prevCb = prevRun.onFinish;
        prevRun.onFinish = null;
        try {
          prevCb({ skipped: true, preempted: true });
        } catch {
          // Ignore callback error
        }
      }
    }

    const lang = spec.lang === 'en' ? 'en' : 'ru';
    const unitId = resolveBuilderId(spec.attackerTypeId);
    const unit = this._getOrBuildUnit(unitId);
    if (!unit) {
      if (typeof spec.onImpact === 'function') {
        try {
          spec.onImpact({ skipped: true, fallback: true });
        } catch {
          // Ignore callback error
        }
      }
      return false;
    }

    while (this.unitRoot.children.length > 0) {
      this.unitRoot.remove(this.unitRoot.children[0]);
    }
    this.unitRoot.add(unit.group);

    // Toggle firing-position sandbags strictly from unit's entrenched state
    const isRecon = Boolean(spec.isRecon || unit.isRecon || unitId === 'recon_uav' || unitId === 'sat_recon');
    const entrenched = isRecon ? false : Boolean(spec.entrenched);
    this.diorama.setPositionPreset(unit.positionPreset || 'infantry');
    this.diorama.setEntrenched?.(entrenched);

    // Ensure per-unit shader/material compilation completes BEFORE showing PiP or starting the clip timer
    if (!this._compiledUnitIds.has(unitId)) {
      try {
        this.renderer.compile(this.scene, this.camera);
        this.renderer.render(this.scene, this.camera);
      } catch {
        // Ignore compile warning on software contexts
      }
      this._compiledUnitIds.add(unitId);
    }

    const meta = UNITS_BY_ID[unitId];
    const durationSec = clampDuration(spec.durationSec ?? unit.duration ?? meta?.duration ?? (isRecon ? 2.5 : 3.2), isRecon);
    const jammed = Boolean(spec.jammed);
    const killed = Boolean(spec.killed);
    const damageDealt = Math.max(0, Math.round(Number(spec.damageDealt) || 0));
    const timing = getTimingProfile(unitId);
    const impactUnitNorm = jammed ? Math.min(timing.impactNorm, 0.58) : timing.impactNorm;
    const fireUnitNorm = isRecon ? 0 : Math.min(timing.prepEndNorm, Math.max(0.05, impactUnitNorm - 0.06));
    const prepSec = computeWallPrepSec(unitId, durationSec);
    const impactSec = computeWallImpactSec(unitId, durationSec, jammed);

    // Update compact PiP header & skip hint
    if (this.titleEl) {
      const unitLabel = spec.attackerName || (meta ? meta.nameRu : unitId.toUpperCase());
      this.titleEl.textContent = unitLabel;
    }
    const guided = unitId === 'fpv' || unitId === 'fpv_fiber';
    const result = jammed ? { text: t(lang, 'demo3d.pip_jammed'), style: 'is-jam' }
      : spec.badgeText ? { text: spec.badgeText }
      : killed ? { text: t(lang, 'demo3d.pip_kill'), style: 'is-kill' }
      : damageDealt > 0 ? { text: t(lang, 'demo3d.pip_hit', { dmg: damageDealt }), style: 'is-hit' }
      : { text: t(lang, 'demo3d.pip_live') };
    this._setPipBadge(guided ? { text: lang === 'ru' ? 'НАВЕДЕНИЕ' : 'GUIDANCE' } : result);
    if (this.skipHintEl) {
      this.skipHintEl.textContent = t(lang, 'demo3d.pip_skip');
    }

    this.wrapEl.classList.remove('hidden', 'is-fading');
    this.wrapEl.classList.toggle('is-jammed', !guided && jammed);
    this._syncViewportSize();

    this._modeObj.gridX = Number.isFinite(spec.gridX) ? spec.gridX : 9;
    this._modeObj.gridY = Number.isFinite(spec.gridY) ? spec.gridY : 5;
    this._modeObj.detectedTargets = Array.isArray(spec.detectedTargets) ? spec.detectedTargets : [];
    if (isRecon) {
      this.lastReconTargets = this._modeObj.detectedTargets.map((tgt) => `${tgt.id} [${tgt.tag}]`);
    }

    this.active = true;
    this.runCount += 1;
    this.lastUnitId = unitId;
    this.lastUnitGroupName = unit.group?.name || null;
    this.lastDurationSec = durationSec;
    this.lastPrepSec = prepSec;
    this.lastImpactSec = impactSec;
    this.lastFireAtSec = 0;
    this.lastImpactAtSec = 0;
    this.lastEntrenched = entrenched;
    this.currentRun = {
      guided, result, lang,
      unit,
      unitId,
      isRecon,
      elapsedSec: 0,
      firstFrameRendered: false,
      flight: spec.flight, impactSec,
      durationSec,
      jammed,
      entrenched,
      fireUnitNorm,
      impactUnitNorm,
      fireFired: isRecon || typeof spec.onFire !== 'function',
      impactFired: false,
      onFire: typeof spec.onFire === 'function' ? spec.onFire : null,
      onImpact: typeof spec.onImpact === 'function' ? spec.onImpact : null,
      onFinish: typeof spec.onFinish === 'function' ? spec.onFinish : null
    };

    // Prime frame 0 immediately; clip timer starts advancing strictly on the next rAF after first frame
    this.fx.beginFrame();
    this.opticOverlay.clear();
    if (unit.fpsCamRest) {
      this.camera.fov = unit.fpsCamRest.fov || 50;
      this.camera.updateProjectionMatrix();
      this.camera.position.copy(unit.fpsCamRest.pos);
      this.camera.lookAt(unit.fpsCamRest.lookAt);
    }
    this.diorama.update(this._totalTime);
    const startUnitNorm = mapWallNormToUnitNorm(unitId, 0.001, durationSec);
    const startUnitElapsed = startUnitNorm * (unit.duration || durationSec);
    unit.update(startUnitNorm, startUnitElapsed, this._modeObj, this.camera, this.fx, this.opticOverlay);
    this.opticOverlay.applyExteriorFinishIfClear?.(1);
    if (this.paused || !this.warmedUp) {
      this.renderer.render(this.scene, this.camera);
    }
    if (this.progressBarEl) this.progressBarEl.style.width = '2%';

    const endMs = typeof performance !== 'undefined' ? performance.now() : startMs;
    this.lastPlayStartMs = Math.max(0, Math.round(endMs - startMs));
    this._lastFrameMs = endMs;
    this._publishStatus();

    if (!this.paused && (typeof document === 'undefined' || !document.hidden)) {
      this._rafId = requestAnimationFrame(this._tick);
    }
    return true;
  }

  syncFlightImpact(flight) {
    const run = this.currentRun;
    if (run?.flight !== flight || run.impactFired || !this.active) return;
    this._cancelRaf();
    run.firstFrameRendered = true;
    run.elapsedSec = run.impactSec;
    this._stepFrame(performance.now());
  }

  _stepFrame(now) {
    this._rafId = null;
    if (!this.active || !this.currentRun || this.paused || this.contextLost) return;

    const run = this.currentRun;
    // Start clip timer strictly AFTER the first rendered rAF frame so shader compile/layout cannot skip time
    if (!run.firstFrameRendered) {
      run.firstFrameRendered = true;
      this._lastFrameMs = now;
      this.renderer.render(this.scene, this.camera);
      this._rafId = requestAnimationFrame(this._tick);
      return;
    }

    const rawDt = (now - (this._lastFrameMs || now)) / 1000;
    const dt = Math.min(Math.max(0.001, rawDt), 0.05);
    this._lastFrameMs = now;
    this._totalTime += dt;

    if (run.flight && !run.flight.contact) {
      run.elapsedSec = run.impactSec * run.flight.progress();
    } else {
      run.elapsedSec += dt;
    }
    const wallNorm = Math.min(1, run.elapsedSec / run.durationSec);
    const unitNorm = mapWallNormToUnitNorm(run.unitId, wallNorm, run.durationSec);
    const unitElapsed = unitNorm * (run.unit.duration || run.durationSec);

    this.diorama.update(this._totalTime);
    this.fx.beginFrame();
    this.opticOverlay.clear();
    run.unit.update(unitNorm, unitElapsed, this._modeObj, this.camera, this.fx, this.opticOverlay);
    this.opticOverlay.applyExteriorFinishIfClear?.(run.elapsedSec * 47.3);

    // EW jamming static ramp on radio-jammed shots
    if (run.jammed && unitNorm > 0.45) {
      const jamStrength = Math.min(0.95, ((unitNorm - 0.45) / 0.45) * 0.95);
      this.opticOverlay.drawStaticNoise?.(jamStrength, run.elapsedSec * 29.7);
    }

    this.renderer.render(this.scene, this.camera);
    if (this.progressBarEl) {
      this.progressBarEl.style.width = `${Math.round(wallNorm * 100)}%`;
    }

    if (run.guided && !run.approach && !run.impactFired && wallNorm >= .4) {
      run.approach = true;
      this._setPipBadge({ text: run.lang === 'ru' ? 'ЗАХОД НА ЦЕЛЬ' : 'FINAL APPROACH' });
    }
    if (!run.fireFired && unitNorm >= run.fireUnitNorm) {
      this._fireLaunchOnce(run);
    }

    if (!run.impactFired && unitNorm >= run.impactUnitNorm) {
      this._fireImpactOnce(run, { skipped: false });
    }

    if (wallNorm >= 1) {
      this._completeRun();
      return;
    }

    this._rafId = requestAnimationFrame(this._tick);
  }

  _completeRun() {
    this._cancelRaf();
    const finishedRun = this.currentRun;
    this.active = false;
    this.currentRun = null;

    if (finishedRun) {
      this._fireImpactOnce(finishedRun, { skipped: false });
    }

    if (this.wrapEl) {
      this.wrapEl.classList.add('is-fading');
      this._fadeTimer = setTimeout(() => {
        this._fadeTimer = null;
        this._hideImmediate();
        this.opticOverlay?.clear();
      }, FADE_OUT_MS);
    }

    this._publishStatus();
    if (finishedRun?.onFinish) {
      const cb = finishedRun.onFinish;
      finishedRun.onFinish = null;
      try {
        cb({ skipped: false });
      } catch {
        // Ignore callback error
      }
    }
  }

  skip(_reason = 'user') {
    if (!this.active && !this._fadeTimer) return false;
    this._clearTimers();
    this._pointerDownOnWrap = false;
    const skippedRun = this.currentRun;
    this.active = false;
    this.currentRun = null;
    this.skipCount += 1;
    this._hideImmediate();
    this.opticOverlay?.clear();

    if (skippedRun) {
      this._fireImpactOnce(skippedRun, { skipped: true });
    }
    this._publishStatus();

    if (skippedRun?.onFinish) {
      const cb = skippedRun.onFinish;
      skippedRun.onFinish = null;
      try {
        cb({ skipped: true });
      } catch {
        // Ignore callback error
      }
    }
    return true;
  }

  pause(_reason = 'background') {
    if (this.paused) return;
    this.paused = true;
    this._cancelRaf();
    this._publishStatus();
  }

  resume(_reason = 'foreground') {
    if (!this.paused) return;
    this.paused = false;
    this._lastFrameMs = performance.now();
    this._publishStatus();
    if (this.active && !this.contextLost && this._rafId == null) {
      this._rafId = requestAnimationFrame(this._tick);
    }
  }

  stop() {
    cancelWarmupStep(this._warmupHandle);
    this._warmupHandle = null;
    this._clearTimers();
    this._pointerDownOnWrap = false;
    const stoppedRun = this.currentRun;
    this.active = false;
    this.currentRun = null;
    this._hideImmediate();
    this.opticOverlay?.clear();

    if (stoppedRun) {
      this._fireImpactOnce(stoppedRun, { skipped: true, stopped: true });
    }
    this._publishStatus();
  }

  isActive() {
    return Boolean(this.active);
  }

  getStatus() {
    return {
      loaded: true,
      initialized: this.initialized,
      warmedUp: this.warmedUp,
      warmupMs: this.warmupMs,
      warmupSlices: { ...this.warmupSlices },
      lastPlayStartMs: this.lastPlayStartMs,
      pixelRatio: this.renderer ? this.renderer.getPixelRatio() : 1,
      shadowMapSize: this.sunLight?.shadow?.mapSize?.x || 512,
      active: this.active,
      paused: this.paused,
      contextLost: this.contextLost,
      rendererId: this.rendererId,
      runCount: this.runCount,
      skipCount: this.skipCount,
      fireCount: this.fireCount,
      fireFired: this.currentRun ? Boolean(this.currentRun.fireFired) : true,
      impactCount: this.impactCount,
      impactFired: this.currentRun ? Boolean(this.currentRun.impactFired) : true,
      lastUnitId: this.lastUnitId,
      lastUnitGroupName: this.lastUnitGroupName,
      lastDurationSec: Number(this.lastDurationSec.toFixed(2)),
      lastPrepSec: Number(this.lastPrepSec.toFixed(2)),
      lastImpactSec: Number(this.lastImpactSec.toFixed(2)),
      lastFireAtSec: this.lastFireAtSec,
      lastImpactAtSec: this.lastImpactAtSec,
      lastEntrenched: this.lastEntrenched,
      sandbagsVisible: Boolean(this.diorama?.sandbagsGroup?.visible),
      cachedUnits: this.unitCache.size,
      maxCachedUnits: MAX_CACHED_UNITS,
      evictedUnitsCount: this.evictedUnitsCount,
      compiledUnits: this._compiledUnitIds.size,
      lastReconTargetsCount: this.lastReconTargets.length,
      lastReconTargets: [...this.lastReconTargets],
      memory: this.renderer?.info?.memory
        ? {
            geometries: this.renderer.info.memory.geometries,
            textures: this.renderer.info.memory.textures
          }
        : { geometries: 0, textures: 0 }
    };
  }

  _publishStatus() {
    if (typeof window !== 'undefined') {
      window.__gzDemo3dStatus = {
        ...(window.__gzDemo3dStatus || {}),
        ...this.getStatus()
      };
    }
  }
}

export function getDemo3dPipController() {
  if (!_singleton) {
    _singleton = new Demo3dPipController();
    _singleton._publishStatus();
  }
  return _singleton;
}

export function preloadDemo3dPip() {
  const ctrl = getDemo3dPipController();
  ctrl.warmupInIdle();
  return ctrl;
}

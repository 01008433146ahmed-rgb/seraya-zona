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
import { MeshBuilder3D, MeshGpuCache, VERTEX_STRIDE } from './meshBuilder.js';
import {
  buildBattlefieldTerrain3D,
  buildGarrison3DMesh,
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
      skyClear: [0.16, 0.19, 0.22],
      lightDir: [0.62, 0.62, 0.46],
      lightCol: [0.86, 0.84, 0.80],
      skyCol: [0.40, 0.46, 0.52],
      groundCol: [0.18, 0.19, 0.18],
      fogCol: [0.20, 0.23, 0.26],
      fogStart: 16,
      fogEnd: 48
    };
  }
  if (weather === 'winter_frost') {
    return {
      skyClear: [0.17, 0.22, 0.29],
      lightDir: [0.66, 0.58, 0.46],
      lightCol: [1.14, 1.08, 1.02],
      skyCol: [0.44, 0.52, 0.64],
      groundCol: [0.24, 0.27, 0.32],
      fogCol: [0.19, 0.24, 0.31],
      fogStart: 25,
      fogEnd: 74
    };
  }
  if (weather === 'mud_thaw') {
    return {
      skyClear: [0.14, 0.16, 0.20],
      lightDir: [0.70, 0.54, 0.44],
      lightCol: [1.14, 0.94, 0.72],
      skyCol: [0.36, 0.44, 0.54],
      groundCol: [0.18, 0.16, 0.13],
      fogCol: [0.16, 0.18, 0.22],
      fogStart: 22,
      fogEnd: 68
    };
  }
  // Dramatic Golden-Hour Frontline Sun: warm amber sunrays + cool tactical steel-blue shadows!
  return {
    skyClear: [0.12, 0.15, 0.21],
    lightDir: [0.68, 0.56, 0.44],
    lightCol: [1.20, 0.96, 0.72],
    skyCol: [0.36, 0.46, 0.60],
    groundCol: [0.19, 0.17, 0.14],
    fogCol: [0.14, 0.17, 0.22],
    fogStart: 24,
    fogEnd: 72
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
    this._unitRecoil = new Map(); // uid -> { amt, age }
    this._fx3d = []; // 3D projectiles, explosions, turret pop-offs, collapsing buildings
    this._fireAnchors = []; // Static burning buildings, ruins, smokestacks & craters
    this._waterSplash = null; // { x, z, elapsed, duration }
    this._analogGlitch = 0; // 0..1 brief static glitch for FPV impact/jam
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
    this._unitRecoil.clear();
    this._fx3d = [];
    if (this.cache) {
      this.cache.deletePrefix('terrain:');
      this.cache.deletePrefix('ov:');
    }
  }

  dispose() {
    if (this.cache) this.cache.disposeAll();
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
    const { solid, water, fireAnchors } = buildBattlefieldTerrain3D(state, this._destroyedBridges);
    this._fireAnchors = fireAnchors || [];
    this.cache.upload('terrain:solid', solid);
    if (water.length > 0) this.cache.upload('terrain:water', water);
    else this.cache.deleteKey('terrain:water');
  }

  _ensureOverlayBuffer(state, uiState) {
    const hl = state.highlights || {};
    const mv = hl.move || [];
    const at = hl.attack || [];
    const sel = getSelectedUnit(state);
    const hov = state.hoverTile;
    const fog = state.fog?.player;
    const sig = `${state.turn}:${sel?.uid || -1}:${mv.length}:${at.length}:${hov ? `${hov.x},${hov.y}` : ''}:${uiState.showThreatMap ? 1 : 0}:${state.selectedUnitId || -1}`;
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
            const hBoost = tile?.type === 'building' || tile?.type === 'urban_block' ? 2.45 : tile?.type === 'forest' ? 1.25 : 0.18;
            batch.appendBuilder(buildTileOverlayQuad(wx, wy + hBoost, wz, S * 1.05, [0.03, 0.05, 0.08], 0, 0.54, 0.0));
          }
        }
      }
    }

    // 6. Hovered tile crisp reticle
    if (hov && isInBounds(state, hov.x, hov.y)) {
      const [wx, wy, wz] = tileToWorld3D(hov.x, hov.y, getElevation(state, hov.x, hov.y));
      batch.appendBuilder(buildTileOverlayQuad(wx, wy + 0.02, wz, S * 0.96, [0.95, 0.97, 1.0], 0, 0.12, 0.85));
    }

    if (batch.vertexCount > 0) this.cache.upload('ov:batch', batch.build());
    else this.cache.deleteKey('ov:batch');
  }

  // ── WebGL Draw Binding Helpers ──────────────────────────────────────────

  _bindPbrAttribs(loc, bufEntry) {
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
    const isFlir = uiState.cameraMode === 'flir';
    const light = getLightingPreset(state.timeOfDay || 'day', state.weather || 'clear');

    // 1. Update Damped-Spring 3D Camera & Frustum
    this.camera.update(dtMs * 0.001, this.viewW, this.viewH);

    // 2. Sync Static Batched Terrain & Tactical Overlays
    this._ensureTerrainBuffers(state);
    this._ensureOverlayBuffer(state, uiState);

    // 3. Collect Visible Units + Articulated Node Draw List (Frustum Culled)
    const fog = state.fog?.player;
    const solidTerrain = this.cache._map.get('terrain:solid');
    const waterTerrain = this.cache._map.get('terrain:water');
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
      const [wx, wy, wz] = tileToWorld3D(u.x, u.y, elev);

      // Frustum sphere culling!
      if (!frustumIntersectsSphere(this.camera.frustum, wx, wy + 0.8, wz, 2.2)) continue;

      // Garrisoned infantry/crew inside building/ruins -> render 3D rooftop sandbags/camo/flag!
      const isGarrison = tile && (tile.type === 'building' || tile.type === 'urban_block' || tile.type === 'ruins');
      if (isGarrison) {
        const gKey = `gar:${u.team === 'player' ? 'blue' : 'red'}:${tile.type === 'ruins' ? 'ruin' : 'bldg'}`;
        const gBuf = this.cache._map.get(gKey);
        if (gBuf) {
          const gMat = mat4TRS(wx, wy, wz, 0, 0, 0, 1, 1, 1);
          garrisonDrawCalls.push({ buf: gBuf, model: gMat });
          shadowDrawList.push({ buf: gBuf, model: gMat });
        }
        continue;
      }

      // Compute Battleships 4-sector damage states & local 3D scar uniforms
      const dmgRec = damageTracker.getRecord(u);
      const sectors = dmgRec?.sectors || [0, 0, 0, 0];
      const rig = getUnitRig3D(u.typeId, u.faction || (u.team === 'player' ? 'blue' : 'red'));

      // Turret tracking & recoil decay
      const baseYaw = u.team === 'player' ? -Math.PI * 0.25 : Math.PI * 0.75;
      let turretYaw = 0;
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

      const def = UNIT_TYPES[u.typeId];
      const airLift =
        def?.chassis === 'air_high' ? 2.15 :
        def?.chassis === 'air_low' ? 1.25 :
        def?.chassis === 'naval' ? -0.14 : 0.02;

      const rootMat = mat4TRS(wx, wy + airLift, wz, 0, baseYaw, 0, 1, 1, 1);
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

    const mvp = new Float32Array(16);

    // 5a. Draw Batched Solid Terrain, Cities, Bridges, Trenches & Forests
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

    // 5c. Draw All Articulated 3D Units with Damage Scars & Turret Rotation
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

    // 5d. Draw Live 3D Battlefield VFX (Arcing Shells, Diving FPVs, Turret Cook-Off, Collapse Dust)
    this._renderFx3D(state, dtMs, timeSec, P, mvp);
    // 5e. Draw 3D Atmospheric Weather, Tall Volumetric Smoke Columns & Floating Fire Embers/Ash
    this._renderWeatherAndFires3D(state, dtMs, timeSec, P, mvp, isFlir);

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
    if (ovBatch && ovBatch.count > 0) {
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
        const domeBuf = this.cache.getOrUpload(`dome:${rad}`, () => buildEwDome3DMesh(rad));
        const [wx, wy, wz] = tileToWorld3D(z.x, z.y, getElevation(state, z.x, z.y));
        const dMat = mat4TRS(wx, wy, wz, 0, 0, 0, 1, 0.55, 1);
        mat4Mul(this.camera.vpMat, dMat, mvp);
        gl.uniformMatrix4fv(Ov.u.uModel, false, dMat);
        gl.uniformMatrix4fv(Ov.u.uMvp, false, mvp);
        gl.uniform1f(Ov.u.uAlpha, z.team === 'player' ? 0.55 : 0.85);
        this._bindPbrAttribs(Ov, domeBuf);
        gl.drawArrays(gl.TRIANGLES, 0, domeBuf.count);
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
        const mod = isSnow
          ? mat4TRS(px, yPos, pz, timeSec + i, timeSec * 0.8, 0, 0.08, 0.08, 0.08)
          : mat4TRS(px, yPos, pz, 0, 0, 0.16, 0.024, 0.58, 0.024);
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
}

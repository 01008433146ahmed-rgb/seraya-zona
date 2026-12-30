// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 8 GPU Tactical Fog-of-War Shader
// Reads pure `src/core` fog grid (`0=unexplored, 1=explored memory, 2=visible`)
// into a single compact RG/RGBA DataTexture (1 texture unit!) with hardware
// bilinear smoothing across tile borders, cold slate-blue dimming on memory
// areas, and deep tactical fog on unexplored tiles.
// ═══════════════════════════════════════════════════════════════════════

import * as THREE from '../../vendor/three/three.module.min.js?v=83a7cc5e61e8';
import { GAME_CONSTANTS } from '../core/config.js?v=83a7cc5e61e8';

const FOG_VERT = /* glsl */ `
  varying vec2 vWorldPos;
  void main() {
    vec4 wp = modelMatrix * vec4(position, 1.0);
    vWorldPos = wp.xy;
    gl_Position = projectionMatrix * viewMatrix * wp;
  }
`;

const FOG_FRAG = /* glsl */ `
  precision highp float;

  uniform sampler2D uFogTex; // Sampler 1/15
  uniform vec2 uGridSize;
  uniform vec2 uTileSize;
  uniform float uEnabled;
  uniform float uFlir;

  varying vec2 vWorldPos;

  void main() {
    if (uEnabled < 0.5) discard;

    // Inverse isometric projection from Three.js world (x, -screenY) -> continuous grid (gx, gy)
    float px = vWorldPos.x;
    float py = -vWorldPos.y;
    float gx = px / uTileSize.x + py / uTileSize.y;
    float gy = py / uTileSize.y - px / uTileSize.x;

    vec2 uv = (vec2(gx, gy) + 0.5) / uGridSize;
    if (uv.x < -0.02 || uv.x > 1.02 || uv.y < -0.02 || uv.y > 1.02) discard;

    vec2 fogSample = texture2D(uFogTex, clamp(uv, 0.0, 1.0)).rg;
    float visible  = smoothstep(0.10, 0.90, fogSample.r); // 1 = active LOS
    float explored = smoothstep(0.10, 0.90, fogSample.g); // 1 = map memory

    if (visible > 0.98) discard;

    // Soft translucent dark-slate haze (alpha ~ 0.68 on unexplored) so city blocks & road outlines remain gently readable
    vec3 memoryColor     = uFlir > 0.5 ? vec3(0.06, 0.08, 0.11) : vec3(0.10, 0.16, 0.24);
    vec3 unexploredColor = uFlir > 0.5 ? vec3(0.04, 0.06, 0.08) : vec3(0.08, 0.13, 0.20);

    vec3 fogRgb = mix(unexploredColor, memoryColor, explored);
    float fogAlpha = mix(0.68, 0.42, explored) * (1.0 - visible);

    // Subtle soft glowing recon frontier rim where active LOS transitions to memory
    float frontier = visible * (1.0 - visible) * 4.0;
    fogRgb += vec3(0.16, 0.48, 0.68) * frontier * 0.22;

    gl_FragColor = vec4(fogRgb, clamp(fogAlpha, 0.0, 0.70));
  }
`;

export class GpuFogOfWarLayer {
  constructor(scene, width = 16, height = 12) {
    this.scene = scene;
    this.gridW = width;
    this.gridH = height;
    this.enabled = true;

    this._data = new Uint8Array(width * height * 4);
    this._exploredMemory = new Uint8Array(width * height);
    this._texture = new THREE.DataTexture(this._data, width, height, THREE.RGBAFormat);
    this._texture.minFilter = THREE.LinearFilter;
    this._texture.magFilter = THREE.LinearFilter;
    this._texture.wrapS = THREE.ClampToEdgeWrapping;
    this._texture.wrapT = THREE.ClampToEdgeWrapping;
    this._texture.generateMipmaps = false;
    this._texture.needsUpdate = true;

    this.material = new THREE.ShaderMaterial({
      vertexShader: FOG_VERT,
      fragmentShader: FOG_FRAG,
      uniforms: {
        uFogTex: { value: this._texture },
        uGridSize: { value: new THREE.Vector2(width, height) },
        uTileSize: { value: new THREE.Vector2(GAME_CONSTANTS.TILE_W, GAME_CONSTANTS.TILE_H) },
        uEnabled: { value: 1.0 },
        uFlir: { value: 0.0 }
      },
      transparent: true,
      depthTest: false,
      depthWrite: false
    });

    // Cover full isometric map span in world coordinates
    const span = Math.max(width, height) * GAME_CONSTANTS.TILE_W * 1.6;
    this.geometry = new THREE.PlaneGeometry(span, span);
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.position.set(0, -height * GAME_CONSTANTS.TILE_H * 0.5, 38);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 4;
    this.scene.add(this.mesh);
  }

  _resizeTextureIfNeeded(w, h) {
    if (w === this.gridW && h === this.gridH) return;
    this.gridW = w;
    this.gridH = h;
    this._texture.dispose();
    this._data = new Uint8Array(w * h * 4);
    this._exploredMemory = new Uint8Array(w * h);
    this._texture = new THREE.DataTexture(this._data, w, h, THREE.RGBAFormat);
    this._texture.minFilter = THREE.LinearFilter;
    this._texture.magFilter = THREE.LinearFilter;
    this._texture.wrapS = THREE.ClampToEdgeWrapping;
    this._texture.wrapT = THREE.ClampToEdgeWrapping;
    this._texture.generateMipmaps = false;
    this.material.uniforms.uFogTex.value = this._texture;
    this.material.uniforms.uGridSize.value.set(w, h);
  }

  setEnabled(on) {
    this.enabled = Boolean(on);
    this.material.uniforms.uEnabled.value = this.enabled ? 1.0 : 0.0;
  }

  setFlir(on) {
    this.material.uniforms.uFlir.value = on ? 1.0 : 0.0;
  }

  /**
   * Synchronize pure `src/core` `state.fog.player` (`0=visible/clear`, `1=shrouded`)
   * into GPU DataTexture while tracking previously scouted "map memory" in the view layer.
   */
  syncFromState(state) {
    const w = state.width || 16;
    const h = state.height || 12;
    this._resizeTextureIfNeeded(w, h);

    const fogGrid = state.fog?.player || (Array.isArray(state.fog) ? state.fog : null);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        // In src/core/map.js: 0 = clear/visible, 1 = shrouded in fog
        const isVisible = fogGrid ? (fogGrid[y]?.[x] === 0) : true;
        const cellIdx = y * w + x;
        if (isVisible) this._exploredMemory[cellIdx] = 1;
        const isExplored = this._exploredMemory[cellIdx] === 1;

        const idx = cellIdx * 4;
        this._data[idx] = isVisible ? 255 : 0;      // R: active LOS
        this._data[idx + 1] = isExplored ? 255 : 0; // G: previously explored map memory
        this._data[idx + 2] = 0;
        this._data[idx + 3] = 255;
      }
    }
    this._texture.needsUpdate = true;
  }

  dispose() {
    if (this.mesh.parent) this.mesh.parent.remove(this.mesh);
    this.geometry.dispose();
    this.material.dispose();
    this._texture.dispose();
  }
}

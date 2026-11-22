// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Live Real-Time Ultra 3D Main Menu Diorama
// Renders a sweeping golden-hour burning river/bridge & urban combat diorama
// onto #title-bg-canvas using full Renderer3D (HDR Bloom, SSAO, ACES, 2048
// soft shadows, shimmering fire-lit river, articulated 3D tanks, EW dome &
// patrolling drones). Sleeps at 0 ms whenever the player leaves Title Screen!
// ═══════════════════════════════════════════════════════════════════════════

import { createInitialState } from '../core/state.js';
import { MapEngine } from '../core/map.js';
import { UnitManager } from '../core/units.js';
import { Renderer3D } from './engine3d/renderer3d.js';

export class TitleDiorama3D {
  constructor() {
    this.canvas = null;
    this.renderer3d = null;
    this.state = null;
    this.rafId = null;
    this.running = false;
    this._lastMs = 0;
    this._fxTimer = 0;
    this._uiState = {
      graphicsMode: '3d',
      cameraMode: 'optic',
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
    // Showcase urban combined-arms land battlefield diorama ("bakhmut" — ZERO naval USV boats!)
    const st = createInitialState({
      scenarioId: 'bakhmut',
      aiDifficulty: 'medium',
      weather: 'clear',
      playerFaction: 'blue',
      lang: 'ru',
      rngSeed: 202607
    });
    MapEngine.generateMap(st);
    const landShowcaseSelection = [
      { id: 'tnk', n: 2 },
      { id: 'apc', n: 1 },
      { id: 'ass', n: 2 },
      { id: 'mor', n: 1 },
      { id: 'fpv', n: 2 },
      { id: 'supply_truck', n: 1 }
    ];
    UnitManager.spawnScenarioForces(st, landShowcaseSelection, {});
    // Strictly remove any naval/USV units from the land urban showcase diorama
    st.units = (st.units || []).filter((u) => u && u.typeId !== 'usv');
    UnitManager.startTeamTurn(st, 'player');

    // Fully clear Fog of War for the cinematic background diorama so urban blocks,
    // burning apartments, tanks, BTRs, smoke columns & wet ruts shine!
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

    // Center the sweeping orbital camera right on the burning Bakhmut urban intersection
    this.state = st;
    if (this.renderer3d?.camera) {
      const cx = (st.width || 18) * 0.5;
      const cy = (st.height || 14) * 0.52;
      this.renderer3d.camera.centerOnTile(cx, cy, 0.5, true);
      this.renderer3d.camera.goalPitch = 0.40;
      this.renderer3d.camera.goalDistance = 16.2;
      this.renderer3d.camera.goalYaw = 0.62;
      this.renderer3d.camera.snapToGoal();
    }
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
      const timeSec = nowMs * 0.001;

      const w = window.innerWidth || 1280;
      const h = window.innerHeight || 720;
      this.renderer3d.resize(w, h);

      // Slow majestic orbital camera sweep over the burning river bridge & city
      const cam = this.renderer3d.camera;
      const cx = (this.state.width || 16) * 0.5 + Math.sin(timeSec * 0.11) * 1.4;
      const cy = (this.state.height || 14) * 0.5 + Math.cos(timeSec * 0.09) * 1.1;
      cam.centerOnTile(cx, cy, 0.4, false);
      cam.goalYaw = 0.55 + Math.sin(timeSec * 0.085) * 0.72;
      cam.goalPitch = 0.40 + Math.sin(timeSec * 0.14) * 0.09;
      cam.goalDistance = 15.8 + Math.cos(timeSec * 0.12) * 2.2;

      // Occasional distant frontline tracers, artillery arcs & fiery splashes across the river!
      this._fxTimer += dtMs;
      if (this._fxTimer >= 2600 && this.state?.units?.length >= 2) {
        this._fxTimer = 0;
        const blues = this.state.units.filter((u) => u && u.alive && u.team === 'player');
        const reds = this.state.units.filter((u) => u && u.alive && u.team === 'enemy');
        if (blues.length && reds.length) {
          const b = blues[Math.floor(timeSec) % blues.length];
          const r = reds[Math.floor(timeSec * 1.3) % reds.length];
          const phase = Math.floor(timeSec / 2.6) % 3;
          if (phase === 0) {
            this.renderer3d.recordUnitFire(b.uid, b.x, b.y, r.x, r.y, { warhead: 'he_area', spriteType: 'mrl' });
          } else if (phase === 1) {
            this.renderer3d.recordUnitFire(b.uid, b.x, b.y, r.x, r.y, { warhead: 'top_attack', spriteType: 'fpv_fiber' });
          } else {
            this.renderer3d.spawnExplosion3D(r.x, r.y, 1.1, false);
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
    // Free heavy dynamic terrain VBOs & post-processing FBOs while sleeping during gameplay!
    this.renderer3d?.releaseTransientGpu?.();
  }
}

export const titleDiorama3d = new TitleDiorama3D();

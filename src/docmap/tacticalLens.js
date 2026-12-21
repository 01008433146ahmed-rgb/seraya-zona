// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Synchronized Tactical Magnifier Lens
// Secondary WebGL MapLibre buffer zoomed +2 levels higher than main camera,
// sharing the exact same DemSource worker cache, enabling fine 10m contours
// and detailed 60–500 kV transmission lines inside a circular stencil/clip
// mask, plus dedicated lens-interior spatial-hash callouts.
// ═══════════════════════════════════════════════════════════════════════

import { TacticalCalloutLayer } from './tacticalCallouts.js?v=224g';

export class TacticalMagnifierLens {
  constructor(maplibregl, options = {}) {
    this.maplibregl = maplibregl;
    this.radius = options.radius ?? 138;
    this.zoomDelta = options.zoomDelta ?? 2.0;
    this.screenX = options.screenX ?? 990;
    this.screenY = options.screenY ?? 490;
    this.targetLngLat = options.targetLngLat || [30.52, 50.45];
    this.enabled = options.enabled ?? true;

    const diameter = this.radius * 2;
    this.container = document.createElement('div');
    Object.assign(this.container.style, {
      position: 'fixed',
      left: '-9999px',
      top: '-9999px',
      width: `${diameter}px`,
      height: `${diameter}px`,
      pointerEvents: 'none',
      visibility: 'hidden'
    });
    document.body.appendChild(this.container);

    this.map = new maplibregl.Map({
      container: this.container,
      style: options.style,
      center: this.targetLngLat,
      zoom: (options.initialZoom ?? 10) + this.zoomDelta,
      pitch: options.pitch ?? 38,
      bearing: options.bearing ?? 0,
      interactive: false,
      attributionControl: false,
      preserveDrawingBuffer: true,
      fadeDuration: 0
    });

    this.lensCallouts = null;
    this._ready = new Promise((resolve) => {
      this.map.once('load', () => {
        if (options.onLoad) options.onLoad(this.map);
        if (options.calloutData) {
          this.lensCallouts = new TacticalCalloutLayer(this.map, {
            sourceId: 'sz-lens-anchors',
            markerLayerId: 'sz-lens-markers',
            maxLabels: 4,
            padding: 6,
            boxHeight: 24,
            data: options.calloutData
          });
        }
        resolve(this.map);
      });
    });
  }

  async waitReady() {
    await this._ready;
    return this.map;
  }

  /**
   * Synchronize secondary lens camera with main camera (+2 zoom steps)
   * focused on the tactical target coordinates.
   */
  syncFromMain(mainMap, targetLngLat = null, screenPos = null) {
    if (!this.enabled) return;
    if (targetLngLat) this.targetLngLat = targetLngLat;
    if (screenPos) {
      this.screenX = screenPos.x;
      this.screenY = screenPos.y;
    } else {
      const proj = mainMap.project(this.targetLngLat);
      this.screenX = Math.max(this.radius + 24, Math.min(mainMap.getCanvas().clientWidth - this.radius - 24, proj.x + 190));
      this.screenY = Math.max(this.radius + 24, Math.min(mainMap.getCanvas().clientHeight - this.radius - 24, proj.y + 80));
    }

    this.map.jumpTo({
      center: this.targetLngLat,
      zoom: mainMap.getZoom() + this.zoomDelta,
      bearing: mainMap.getBearing(),
      pitch: Math.max(20, mainMap.getPitch() - 8)
    });
  }

  getMaskGeometry() {
    if (!this.enabled) return null;
    return {
      x: this.screenX,
      y: this.screenY,
      radius: this.radius
    };
  }

  /**
   * Composite the circular stencil-masked lens buffer + optical bezel + leader line
   * from target ground anchor + lens-local spatial-hash callouts onto target 2D canvas.
   */
  compositeToCanvas(ctx, mainMap) {
    if (!this.enabled) return { lensCalloutsPlaced: 0, lensOverlaps: 0 };
    const { screenX: cx, screenY: cy, radius: r } = this;
    const anchor = mainMap.project(this.targetLngLat);

    ctx.save();

    // Leader tether line from exact map target to lens bezel
    const angle = Math.atan2(cy - anchor.y, cx - anchor.x);
    const rimX = cx - Math.cos(angle) * r;
    const rimY = cy - Math.sin(angle) * r;
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.85)';
    ctx.lineWidth = 1.6;
    ctx.setLineDash([5, 4]);
    ctx.beginPath();
    ctx.moveTo(anchor.x, anchor.y);
    ctx.lineTo(rimX, rimY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Target reticle on main map
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(anchor.x, anchor.y, 8, 0, Math.PI * 2);
    ctx.stroke();

    // Drop shadow behind circular lens
    ctx.fillStyle = 'rgba(2, 6, 12, 0.65)';
    ctx.beginPath();
    ctx.arc(cx, cy + 4, r + 5, 0, Math.PI * 2);
    ctx.fill();

    // Circular stencil clip for secondary WebGL buffer
    ctx.save();
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.clip();

    const lensCanvas = this.map.getCanvas();
    ctx.drawImage(lensCanvas, cx - r, cy - r, r * 2, r * 2);

    // Subtle interior reticle crosshair
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(cx - r, cy); ctx.lineTo(cx - 14, cy);
    ctx.moveTo(cx + 14, cy); ctx.lineTo(cx + r, cy);
    ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy - 14);
    ctx.moveTo(cx, cy + 14); ctx.lineTo(cx, cy + r);
    ctx.stroke();

    // Render lens-interior spatial-hash callouts clipped cleanly inside the circular lens
    let lensCalloutsPlaced = 0;
    let lensOverlaps = 0;
    if (this.lensCallouts) {
      this.lensCallouts.layout({
        width: r * 2,
        height: r * 2,
        lens: null,
        clipCircle: { x: r, y: r, radius: r },
        mapOverride: this.map
      });
      ctx.save();
      ctx.translate(cx - r, cy - r);
      this.lensCallouts.renderToCanvas(ctx);
      ctx.restore();
      lensCalloutsPlaced = this.lensCallouts.lastStats.placed;
      lensOverlaps = this.lensCallouts.lastStats.verifiedOverlaps;
    }

    ctx.restore();

    // Tactical optical bezel ring & zoom telemetry tag
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.stroke();

    ctx.strokeStyle = 'rgba(15, 23, 42, 0.9)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, r + 2.5, 0, Math.PI * 2);
    ctx.stroke();

    // Top bezel tag
    const tag = `LENS +${this.zoomDelta.toFixed(0)}Z | 60-500kV + 10m DEM`;
    ctx.font = 'bold 10px Consolas, monospace';
    const tw = ctx.measureText(tag).width + 14;
    ctx.fillStyle = 'rgba(8, 14, 22, 0.92)';
    ctx.fillRect(cx - tw * 0.5, cy - r - 11, tw, 18);
    ctx.strokeStyle = '#38bdf8';
    ctx.lineWidth = 1;
    ctx.strokeRect(cx - tw * 0.5, cy - r - 11, tw, 18);
    ctx.fillStyle = '#bae6fd';
    ctx.textBaseline = 'middle';
    ctx.fillText(tag, cx - tw * 0.5 + 7, cy - r - 2);

    ctx.restore();
    return { lensCalloutsPlaced, lensOverlaps };
  }

  destroy() {
    this.map.remove();
    this.container.remove();
  }
}

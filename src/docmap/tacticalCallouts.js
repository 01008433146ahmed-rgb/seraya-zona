// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Spatial-Hash Tactical Callouts (MapLibre GPU Markers +
// Priority-Weighted O(1) Spatial-Hash Collision & Lens-Aware Placement)
// Modeled on leoneljdias/maplibre-label-callout, extended with a 2D
// spatial-hash grid, leader-line crossing checks, and tactical lens
// perimeter avoidance + crisp offscreen canvas compositing for 60 FPS export.
// ═══════════════════════════════════════════════════════════════════════

function rectsOverlap(a, b, pad) {
  return !(a.x2 + pad < b.x1 || b.x2 + pad < a.x1 || a.y2 + pad < b.y1 || b.y2 + pad < a.y1);
}

function segSegIntersect(a1, a2, b1, b2) {
  const ccw = (a, b, c) => (c.y - a.y) * (b.x - a.x) > (b.y - a.y) * (c.x - a.x);
  return ccw(a1, b1, b2) !== ccw(a2, b1, b2) && ccw(a1, a2, b1) !== ccw(a1, a2, b2);
}

function lineRectIntersect(x1, y1, x2, y2, rect, pad) {
  const l = rect.x1 - pad;
  const r = rect.x2 + pad;
  const t = rect.y1 - pad;
  const b = rect.y2 + pad;
  const a1 = { x: x1, y: y1 };
  const a2 = { x: x2, y: y2 };
  return (
    segSegIntersect(a1, a2, { x: l, y: t }, { x: r, y: t }) ||
    segSegIntersect(a1, a2, { x: r, y: t }, { x: r, y: b }) ||
    segSegIntersect(a1, a2, { x: r, y: b }, { x: l, y: b }) ||
    segSegIntersect(a1, a2, { x: l, y: b }, { x: l, y: t })
  );
}

function rectIntersectsCircle(rect, cx, cy, r) {
  const nearestX = Math.max(rect.x1, Math.min(cx, rect.x2));
  const nearestY = Math.max(rect.y1, Math.min(cy, rect.y2));
  const dx = nearestX - cx;
  const dy = nearestY - cy;
  return dx * dx + dy * dy < r * r;
}

/**
 * Uniform 2D Spatial-Hash Grid for fast O(1) amortized AABB collision queries.
 */
export class SpatialHashGrid {
  constructor(cellSize = 64) {
    this.cellSize = cellSize;
    this.cells = new Map();
    this.items = [];
  }

  clear() {
    this.cells.clear();
    this.items.length = 0;
  }

  _key(cx, cy) {
    return (cx + 4096) * 8192 + (cy + 4096);
  }

  _cellBounds(rect, pad = 0) {
    const inv = 1 / this.cellSize;
    return {
      minX: Math.floor((rect.x1 - pad) * inv),
      maxX: Math.floor((rect.x2 + pad) * inv),
      minY: Math.floor((rect.y1 - pad) * inv),
      maxY: Math.floor((rect.y2 + pad) * inv)
    };
  }

  insert(rect, meta = null) {
    const entry = { rect, meta, id: this.items.length };
    this.items.push(entry);
    const { minX, maxX, minY, maxY } = this._cellBounds(rect, 0);
    for (let cy = minY; cy <= maxY; cy++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const k = this._key(cx, cy);
        let bucket = this.cells.get(k);
        if (!bucket) {
          bucket = [];
          this.cells.set(k, bucket);
        }
        bucket.push(entry);
      }
    }
    return entry;
  }

  hasOverlap(rect, pad = 6) {
    const { minX, maxX, minY, maxY } = this._cellBounds(rect, pad);
    const seen = new Set();
    for (let cy = minY; cy <= maxY; cy++) {
      for (let cx = minX; cx <= maxX; cx++) {
        const bucket = this.cells.get(this._key(cx, cy));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const item = bucket[i];
          if (seen.has(item.id)) continue;
          seen.add(item.id);
          if (rectsOverlap(rect, item.rect, pad)) return true;
        }
      }
    }
    return false;
  }
}

const CANDIDATE_OFFSETS = [
  [0, -54],
  [52, -46],
  [-52, -46],
  [0, 54],
  [76, 0],
  [-76, 0],
  [64, 44],
  [-64, 44],
  [0, -88],
  [92, -68],
  [-92, -68],
  [0, 88]
];

const DENSE_EXTRA_OFFSETS = [
  [128, -32],
  [-128, -32],
  [128, 32],
  [-128, 32],
  [112, -92],
  [-112, -92],
  [112, 92],
  [-112, 92],
  [0, -128],
  [0, 128],
  [172, -74],
  [-172, -74],
  [172, 74],
  [-172, 74],
  [185, 0],
  [-185, 0],
  [74, -148],
  [-74, -148],
  [74, 148],
  [-74, 148],
  [230, -112],
  [-230, -112],
  [230, 112],
  [-230, 112],
  [0, -182],
  [0, 182]
];

export class TacticalCalloutLayer {
  constructor(map, options = {}) {
    this.map = map;
    this.opts = {
      sourceId: options.sourceId || 'sz-callout-anchors',
      markerLayerId: options.markerLayerId || 'sz-callout-markers',
      maxLabels: options.maxLabels ?? 12,
      padding: options.padding ?? 8,
      cellSize: options.cellSize ?? 64,
      boxHeight: options.boxHeight ?? 28,
      priority: options.priority || ((p) => Number(p.priority || 0)),
      labelText: options.labelText || ((p) => String(p.name || p.id || '')),
      accentColor: options.accentColor || ((p) => p.color || '#38bdf8'),
      badgeText: options.badgeText || ((p) => p.echelon || p.power || ''),
      data: options.data || { type: 'FeatureCollection', features: [] }
    };

    this.grid = new SpatialHashGrid(this.opts.cellSize);
    this.placed = [];
    this.lastStats = {
      candidates: 0,
      placed: 0,
      rejectedCollision: 0,
      rejectedLens: 0,
      rejectedBudget: 0,
      verifiedOverlaps: 0
    };

    this._installGpuMarkers();
  }

  _installGpuMarkers() {
    const { sourceId, markerLayerId, data } = this.opts;
    if (!this.map.getSource(sourceId)) {
      this.map.addSource(sourceId, { type: 'geojson', data });
    }
    if (!this.map.getLayer(markerLayerId)) {
      this.map.addLayer({
        id: markerLayerId,
        type: 'circle',
        source: sourceId,
        paint: {
          'circle-radius': ['interpolate', ['linear'], ['zoom'], 8, 3, 12, 5.5],
          'circle-color': ['coalesce', ['get', 'color'], '#38bdf8'],
          'circle-stroke-width': 1.5,
          'circle-stroke-color': '#091018'
        }
      });
    }
  }

  setData(featureCollection) {
    this.opts.data = featureCollection;
    const src = this.map.getSource(this.opts.sourceId);
    if (src) src.setData(featureCollection);
  }

  /**
   * Solve priority-weighted label placement using the 2D SpatialHashGrid.
   * Respects both viewport bounds and an optional circular tactical lens zone
   * (`{ x, y, radius, allowInsideAnchor?: boolean }`) so labels never clutter the lens rim.
   */
  layout({ width, height, lens = null, clipCircle = null, mapOverride = null } = {}) {
    const activeMap = mapOverride || this.map;
    const w = width || activeMap.getContainer().clientWidth || 1280;
    const h = height || activeMap.getContainer().clientHeight || 720;
    const pad = this.opts.padding;
    const maxLabels = this.opts.maxLabels;

    this.grid.clear();
    this.placed = [];

    const features = this.opts.data?.features || [];
    const candidates = [];

    for (let i = 0; i < features.length; i++) {
      const f = features[i];
      if (!f.geometry || f.geometry.type !== 'Point') continue;
      const coords = f.geometry.coordinates;
      const pt = activeMap.project(coords);
      if (pt.x < 16 || pt.x > w - 16 || pt.y < 16 || pt.y > h - 16) continue;
      if (clipCircle) {
        const dxC = pt.x - clipCircle.x;
        const dyC = pt.y - clipCircle.y;
        const innerR = clipCircle.radius - 14;
        if (dxC * dxC + dyC * dyC > innerR * innerR) continue;
      }

      const props = f.properties || {};
      const text = this.opts.labelText(props);
      if (!text) continue;
      const badge = this.opts.badgeText(props);
      const priority = this.opts.priority(props);

      // Deterministic box width estimate (matches canvas font metrics)
      const isDense = maxLabels > 20;
      const maxBoxW = isDense ? 168 : 230;
      const minBoxW = isDense ? 92 : 108;
      const estW = Math.min(maxBoxW, Math.max(minBoxW, text.length * (isDense ? 6.4 : 7.2) + (badge ? badge.length * 6.8 + 18 : 14)));
      const estH = this.opts.boxHeight;

      candidates.push({
        id: f.id ?? i,
        coords,
        anchor: { x: pt.x, y: pt.y },
        props,
        text,
        badge,
        accent: this.opts.accentColor(props),
        priority,
        boxW: estW,
        boxH: estH
      });
    }

    // Deterministic priority-first ordering (stable tie-break by id)
    candidates.sort((a, b) => {
      if (b.priority !== a.priority) return b.priority - a.priority;
      return String(a.id).localeCompare(String(b.id));
    });

    // Reserve small anchor circles so labels don't sit directly on top of high-priority dots
    const placedLines = [];
    let rejectedCollision = 0;
    let rejectedLens = 0;
    let rejectedBudget = 0;

    const offsets = maxLabels > 20 ? [...CANDIDATE_OFFSETS, ...DENSE_EXTRA_OFFSETS] : CANDIDATE_OFFSETS;
    const effPad = maxLabels > 20 ? Math.min(pad, 4) : pad;

    for (const c of candidates) {
      if (this.placed.length >= maxLabels) {
        rejectedBudget++;
        continue;
      }

      // If a tactical lens is active, skip main-map callouts whose anchor lies inside the lens
      // (lens renders its own zoomed callouts cleanly on top or outside the rim!)
      if (lens) {
        const dxL = c.anchor.x - lens.x;
        const dyL = c.anchor.y - lens.y;
        if (dxL * dxL + dyL * dyL < (lens.radius + 8) * (lens.radius + 8)) {
          rejectedLens++;
          continue;
        }
      }

      let accepted = null;
      for (const [ox, oy] of offsets) {
        const cx = c.anchor.x + ox;
        const cy = c.anchor.y + oy;
        const rect = {
          x1: cx - c.boxW * 0.5,
          x2: cx + c.boxW * 0.5,
          y1: cy - c.boxH * 0.5,
          y2: cy + c.boxH * 0.5
        };

        if (rect.x1 < 10 || rect.x2 > w - 10 || rect.y1 < 10 || rect.y2 > h - 10) continue;

        // If rendering inside a circular tactical lens, keep ALL 4 corners strictly inside the optical ring
        if (clipCircle) {
          const maxR = clipCircle.radius - 8;
          const maxR2 = maxR * maxR;
          const corners = [
            [rect.x1, rect.y1],
            [rect.x2, rect.y1],
            [rect.x1, rect.y2],
            [rect.x2, rect.y2]
          ];
          let outside = false;
          for (const [qx, qy] of corners) {
            const dx = qx - clipCircle.x;
            const dy = qy - clipCircle.y;
            if (dx * dx + dy * dy > maxR2) {
              outside = true;
              break;
            }
          }
          if (outside) continue;
        }

        // Avoid overlapping the tactical lens circle
        if (lens && rectIntersectsCircle(rect, lens.x, lens.y, lens.radius + 12)) continue;

        // O(1) spatial-hash AABB collision test
        if (this.grid.hasOverlap(rect, effPad)) continue;

        // Pick closest edge point for leader connector
        const connX = Math.max(rect.x1, Math.min(c.anchor.x, rect.x2));
        const connY = Math.max(rect.y1, Math.min(c.anchor.y, rect.y2));

        // Reject if leader line crosses existing leader lines or boxes
        let crosses = false;
        for (let k = 0; k < placedLines.length; k++) {
          const pl = placedLines[k];
          if (segSegIntersect(c.anchor, { x: connX, y: connY }, pl.a, pl.b)) {
            crosses = true;
            break;
          }
          if (lineRectIntersect(c.anchor.x, c.anchor.y, connX, connY, pl.rect, 2)) {
            crosses = true;
            break;
          }
        }
        if (crosses) continue;

        accepted = {
          ...c,
          rect,
          conn: { x: connX, y: connY }
        };
        break;
      }

      if (accepted) {
        this.grid.insert(accepted.rect, accepted);
        placedLines.push({ a: accepted.anchor, b: accepted.conn, rect: accepted.rect });
        this.placed.push(accepted);
      } else {
        rejectedCollision++;
      }
    }

    // Independent pairwise overlap verification invariant (must always be 0!)
    let verifiedOverlaps = 0;
    for (let i = 0; i < this.placed.length; i++) {
      for (let j = i + 1; j < this.placed.length; j++) {
        if (rectsOverlap(this.placed[i].rect, this.placed[j].rect, 0)) {
          verifiedOverlaps++;
        }
      }
    }

    this.lastStats = {
      candidates: candidates.length,
      placed: this.placed.length,
      rejectedCollision,
      rejectedLens,
      rejectedBudget,
      verifiedOverlaps
    };

    return this.placed;
  }

  /**
   * Render placed callouts directly onto a 2D compositing canvas (for crisp
   * live display AND deterministic inclusion in WebCodecs 60 FPS video export).
   */
  renderToCanvas(ctx) {
    if (!this.placed.length) return;
    ctx.save();
    ctx.textBaseline = 'middle';

    for (const item of this.placed) {
      const { anchor, conn, rect, text, badge, accent } = item;

      // Leader connector line
      ctx.strokeStyle = 'rgba(226, 240, 250, 0.78)';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.moveTo(anchor.x, anchor.y);
      ctx.lineTo(conn.x, conn.y);
      ctx.stroke();

      // Anchor tactical dot
      ctx.fillStyle = accent;
      ctx.beginPath();
      ctx.arc(anchor.x, anchor.y, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#070b10';
      ctx.lineWidth = 1.2;
      ctx.stroke();

      // Callout plate background
      const w = rect.x2 - rect.x1;
      const h = rect.y2 - rect.y1;
      ctx.fillStyle = 'rgba(10, 16, 24, 0.88)';
      ctx.fillRect(rect.x1, rect.y1, w, h);

      // Left priority accent bar
      ctx.fillStyle = accent;
      ctx.fillRect(rect.x1, rect.y1, 3.5, h);

      // Subtle tactical border
      ctx.strokeStyle = 'rgba(148, 184, 210, 0.45)';
      ctx.lineWidth = 1;
      ctx.strokeRect(rect.x1 + 0.5, rect.y1 + 0.5, w - 1, h - 1);

      // Voltage / echelon pill badge
      let textX = rect.x1 + 8;
      if (badge) {
        ctx.font = 'bold 10px Consolas, monospace';
        const bw = Math.ceil(ctx.measureText(badge).width) + 8;
        ctx.fillStyle = accent;
        ctx.fillRect(textX, rect.y1 + 5, bw, h - 10);
        ctx.fillStyle = '#060a0f';
        ctx.fillText(badge, textX + 4, rect.y1 + h * 0.5 + 0.5);
        textX += bw + 6;
      }

      // Label text clipped safely inside plate
      ctx.font = '600 11px Segoe UI, sans-serif';
      ctx.fillStyle = '#e8f1f8';
      const maxTextW = rect.x2 - textX - 6;
      let display = text;
      while (display.length > 4 && ctx.measureText(display).width > maxTextW) {
        display = display.slice(0, -2) + '…';
      }
      ctx.fillText(display, textX, rect.y1 + h * 0.5 + 0.5);
    }

    ctx.restore();
  }
}

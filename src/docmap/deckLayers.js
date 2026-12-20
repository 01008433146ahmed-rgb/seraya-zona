// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 7 @deck.gl/maplibre (v9.4) Interleaved Layers
// Implements 4 procedural broadcast-documentary tactical layers bound
// strictly to virtual frame time `frameIndex * (1000 / 60)`:
//   1. PowerFlowLayer        (60/150/300/500kV load pulses + cascade blackout + reserve reroute)
//   2. TacticalFrontlineLayer (deforming frontline + hatched grey-zone buffer + Bezier arrows)
//   3. KineticArcsLayer      (3D ArcLayer trajectories + timed impact flashes)
//   4. TerrainViewshedLayer  (real radial DEM ray-march radar LOS polygon + sweep)
// Plus MaskExtension circular lens integration in shared WebGL context.
// ═══════════════════════════════════════════════════════════════════════

import {
  MapLibreOverlay,
  ArcLayer,
  PathLayer,
  PolygonLayer,
  ScatterplotLayer,
  TripsLayer,
  MaskExtension,
  PathStyleExtension
} from '../../vendor/deckgl/deckgl-maplibre.bundle.mjs?v=223e';

export { MapLibreOverlay };

// Deterministic Kyiv / Dnipro DEM elevation function matching local Terrarium tiles (MSL meters)
export function sampleDniproElevationM(lon, lat) {
  const riverLon = 30.545 - 0.14 * (lat - 50.45) + 0.025 * Math.sin((lat - 50.30) * 18.0);
  const distRiver = lon - riverLon;
  const riverTrough = -42.0 * Math.exp(-((distRiver / 0.022) ** 2));
  const westBankStep = 74.0 / (1.0 + Math.exp((distRiver + 0.015) / 0.018));
  const irpinLon = 30.28 + 0.18 * (lat - 50.45);
  const irpinValley = -28.0 * Math.exp(-(((lon - irpinLon) / 0.028) ** 2)) * (lat > 50.38 ? 1.0 : 0.4);
  const ridge1 = 32.0 * Math.sin(lon * 38.0 + lat * 29.0) * Math.cos(lat * 44.0 - 1.1);
  const ridge2 = 18.0 * Math.sin(lon * 83.0 - lat * 71.0 + 0.7);
  const ridge3 = 9.5 * Math.cos(lon * 155.0 + lat * 130.0);
  const knoll = 48.0 * Math.exp(-(((lon - 30.44) / 0.055) ** 2 + ((lat - 50.46) / 0.045) ** 2));
  const vyshgorodHill = 38.0 * Math.exp(-(((lon - 30.48) / 0.038) ** 2 + ((lat - 50.58) / 0.030) ** 2));
  const elev = 112.0 + westBankStep + riverTrough + irpinValley + ridge1 + ridge2 + ridge3 + knoll + vyshgorodHill;
  return Math.max(88.0, Math.min(320.0, elev));
}

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function distDeg(a, b) {
  const dx = (a[0] - b[0]) * Math.cos((a[1] * Math.PI) / 180);
  const dy = a[1] - b[1];
  return Math.hypot(dx, dy);
}

function hexToRgba(hex, alpha = 255) {
  const clean = String(hex || '#38bdf8').replace('#', '');
  const n = parseInt(clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255, alpha];
}

function circlePolygon(centerLngLat, radiusKm, segments = 48) {
  const [clon, clat] = centerLngLat;
  const dLat = radiusKm / 111.32;
  const dLon = radiusKm / (111.32 * Math.cos((clat * Math.PI) / 180));
  const pts = [];
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    pts.push([clon + Math.cos(a) * dLon, clat + Math.sin(a) * dLat]);
  }
  return pts;
}

// ── 1. PowerFlowLayer Data Preparation & Cascade Simulation ──────────────

export function preparePowerFlowData(powerGrid) {
  const lineTrips = [];
  const substations = [];

  for (const f of powerGrid?.features || []) {
    const p = f.properties || {};
    if (f.geometry?.type === 'LineString' && f.geometry.coordinates.length >= 2) {
      const coords = f.geometry.coordinates;
      // Subdivide line smoothly so TripsLayer pulse travel speed is uniform
      const dense = [];
      let totalLen = 0;
      for (let i = 0; i < coords.length - 1; i++) {
        const a = coords[i];
        const b = coords[i + 1];
        const segLen = distDeg(a, b);
        const steps = Math.max(2, Math.min(18, Math.ceil(segLen / 0.012)));
        for (let s = 0; s < steps; s++) {
          const u = s / steps;
          dense.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
        }
        totalLen += segLen;
      }
      dense.push(coords[coords.length - 1]);

      const ts = [];
      let accum = 0;
      ts.push(0);
      for (let i = 1; i < dense.length; i++) {
        accum += distDeg(dense[i - 1], dense[i]);
        ts.push(totalLen > 1e-6 ? (accum / totalLen) * 100 : (i / dense.length) * 100);
      }

      const mid = dense[Math.floor(dense.length * 0.5)];
      const echelonKv = Number(p.echelon_kv || 60);
      const isEastReserve = mid[0] > 30.56 || echelonKv >= 500;
      const distFromNorthSub = distDeg(mid, [30.46, 50.50]);

      lineTrips.push({
        id: f.id || `line_${lineTrips.length}`,
        name: p.name || 'ЛЭП',
        echelonKv,
        power: p.power || 'line',
        color: hexToRgba(p.color || '#38bdf8', 240),
        path: dense,
        timestamps: ts,
        width: Number(p.line_width || 2.0),
        distFromFault: distFromNorthSub,
        isReserveCorridor: isEastReserve
      });
    } else if (f.geometry?.type === 'Point') {
      substations.push({
        id: f.id,
        name: p.name || 'ПС',
        power: p.power,
        echelonKv: Number(p.echelon_kv || 150),
        position: f.geometry.coordinates,
        color: hexToRgba(p.color || '#f5c400', 255)
      });
    }
  }

  return { lineTrips, substations };
}

export function buildPowerFlowLayers({
  powerFlowData,
  virtualTimeSec,
  gridRevealProgress = 1,
  faultSite = [30.459, 50.496],
  cascadeStartSec = 52.0,
  rerouteStartSec = 60.0,
  beforeId = undefined
}) {
  if (gridRevealProgress <= 0.01) return [];

  const cascadeElapsed = Math.max(0, virtualTimeSec - cascadeStartSec);
  const rerouteElapsed = Math.max(0, virtualTimeSec - rerouteStartSec);
  const isCascade = cascadeElapsed > 0;
  const isReroute = rerouteElapsed > 0;

  // Cascade fault propagation wave radius (degrees ~ 0..0.32 over 4.5s)
  const faultWaveDeg = isCascade ? Math.min(0.32, cascadeElapsed * 0.075) : 0;

  // Repeat TripsLayer currentTime smoothly in [0..120] strictly from virtualTimeSec
  const pulseTime = (virtualTimeSec * 24.0) % 100.0;

  const activeTrips = [];
  const deadPaths = [];
  const rerouteTrips = [];

  for (const line of powerFlowData.lineTrips) {
    const knockedOut = isCascade && !line.isReserveCorridor && line.distFromFault <= faultWaveDeg;
    if (knockedOut) {
      deadPaths.push(line);
    } else {
      activeTrips.push(line);
      if (isReroute && line.isReserveCorridor) {
        rerouteTrips.push(line);
      }
    }
  }

  const layers = [
    // Animated power load pulses along energized 60/150/300/500kV lines
    new TripsLayer({
      id: 'deck-power-flow-pulses',
      beforeId,
      data: activeTrips,
      getPath: (d) => d.path,
      getTimestamps: (d) => d.timestamps,
      getColor: (d) => [d.color[0], d.color[1], d.color[2], Math.round(230 * gridRevealProgress)],
      getWidth: (d) => d.width * 2.1,
      widthUnits: 'pixels',
      widthMinPixels: 2,
      capRounded: true,
      jointRounded: true,
      trailLength: 26,
      currentTime: pulseTime,
      opacity: gridRevealProgress
    })
  ];

  // De-energized branches flickering & fading to blackout slate-red
  if (deadPaths.length > 0) {
    const dimFade = clamp(1.0 - cascadeElapsed * 0.22, 0.25, 1.0);
    layers.push(
      new PathLayer({
        id: 'deck-power-blackout-lines',
        beforeId,
        data: deadPaths,
        getPath: (d) => d.path,
        getColor: [185, 38, 52, Math.round(165 * dimFade)],
        getWidth: (d) => d.width * 1.4,
        widthUnits: 'pixels',
        extensions: [new PathStyleExtension({ dash: true })],
        getDashArray: [6, 5],
        dashJustified: true
      })
    );
  }

  // Translucent blackout sector polygon expanding from the hit substation
  if (isCascade) {
    const zoneRadiusKm = clamp(cascadeElapsed * 3.8, 0.5, 13.5) * (isReroute ? clamp(1.0 - rerouteElapsed * 0.08, 0.52, 1.0) : 1.0);
    const blackoutPoly = circlePolygon(faultSite, zoneRadiusKm, 56);
    const pulseAlpha = Math.round(52 + 18 * Math.sin(virtualTimeSec * 4.5));
    layers.push(
      new PolygonLayer({
        id: 'deck-power-blackout-zone',
        beforeId,
        data: [{ polygon: blackoutPoly }],
        getPolygon: (d) => d.polygon,
        getFillColor: [215, 28, 52, pulseAlpha],
        getLineColor: [255, 68, 92, 220],
        getLineWidth: 2.2,
        lineWidthUnits: 'pixels',
        stroked: true,
        filled: true
      })
    );

    // Expanding substation trip shockwave ring
    const ringProgress = (cascadeElapsed % 2.4) / 2.4;
    layers.push(
      new ScatterplotLayer({
        id: 'deck-substation-fault-ring',
        beforeId,
        data: [{ position: faultSite }],
        getPosition: (d) => d.position,
        getRadius: 400 + ringProgress * 8500,
        radiusUnits: 'meters',
        stroked: true,
        filled: false,
        getLineColor: [255, 58, 76, Math.round(240 * (1 - ringProgress))],
        getLineWidth: 3.0,
        lineWidthUnits: 'pixels'
      })
    );
  }

  // Reserve power reroute cyan high-load surge along eastern 500kV/300kV bypass
  if (isReroute && rerouteTrips.length > 0) {
    const rerouteAlpha = Math.round(255 * clamp(rerouteElapsed / 1.5, 0, 1));
    layers.push(
      new TripsLayer({
        id: 'deck-power-reserve-reroute',
        beforeId,
        data: rerouteTrips,
        getPath: (d) => d.path,
        getTimestamps: (d) => d.timestamps,
        getColor: [56, 235, 255, rerouteAlpha],
        getWidth: (d) => d.width * 3.1,
        widthUnits: 'pixels',
        trailLength: 36,
        currentTime: (virtualTimeSec * 36.0 + 33.0) % 100.0
      })
    );
  }

  return layers;
}

// ── 2. TacticalFrontlineLayer (Deforming Contact Line + Grey Zone + Bezier Arrows) ──

function sampleCubicBezier(p0, p1, p2, p3, steps = 24, maxT = 1.0) {
  const pts = [];
  const count = Math.max(2, Math.round(steps * maxT));
  for (let i = 0; i <= count; i++) {
    const t = (i / steps) * maxT;
    const u = 1 - t;
    const lon = u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0];
    const lat = u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1];
    pts.push([lon, lat]);
  }
  return pts;
}

function buildArrowheadPolygon(tip, prev, sizeDeg = 0.018) {
  const dx = tip[0] - prev[0];
  const dy = tip[1] - prev[1];
  const len = Math.hypot(dx, dy) || 1e-6;
  const ux = dx / len;
  const uy = dy / len;
  const px = -uy;
  const py = ux;
  const backX = tip[0] - ux * sizeDeg * 1.45;
  const backY = tip[1] - uy * sizeDeg * 1.45;
  return [
    tip,
    [backX + px * sizeDeg * 0.62, backY + py * sizeDeg * 0.62],
    [tip[0] - ux * sizeDeg * 1.05, tip[1] - uy * sizeDeg * 1.05],
    [backX - px * sizeDeg * 0.62, backY - py * sizeDeg * 0.62],
    tip
  ];
}

export function buildTacticalFrontlineLayers({
  virtualTimeSec,
  deployStartSec = 31.0,
  beforeId = undefined
}) {
  const elapsed = virtualTimeSec - deployStartSec;
  if (elapsed <= 0) return [];
  const reveal = clamp(elapsed / 2.2, 0, 1);

  // Smoothly deforming contact line running along Irpin / NW Kyiv corridor
  const baseLine = [
    [30.22, 50.56],
    [30.27, 50.52],
    [30.31, 50.48],
    [30.34, 50.44],
    [30.37, 50.40],
    [30.40, 50.36],
    [30.45, 50.32]
  ];

  const pressure = clamp(elapsed / 18.0, 0, 1);
  const contactLine = baseLine.map(([lon, lat], i) => {
    const bulge = Math.sin((i / (baseLine.length - 1)) * Math.PI);
    const wave = 0.008 * Math.sin(virtualTimeSec * 0.8 + i * 0.9);
    return [lon + bulge * (0.028 * pressure) + wave * 0.35, lat - bulge * (0.009 * pressure)];
  });

  // Build Grey-Zone buffer polygon (west & east offsets from contact line)
  const bufW = 0.028 * reveal;
  const westEdge = contactLine.map(([lon, lat]) => [lon - bufW, lat + bufW * 0.35]);
  const eastEdge = [...contactLine].reverse().map(([lon, lat]) => [lon + bufW, lat - bufW * 0.35]);
  const greyZonePoly = [...westEdge, ...eastEdge, westEdge[0]];

  // Diagonal tactical hatch bars across the Grey Zone buffer
  const hatchLines = [];
  for (let i = 0; i < contactLine.length - 1; i++) {
    for (let s = 0; s < 3; s++) {
      const f = (s + 0.5) / 3;
      const cx = contactLine[i][0] + (contactLine[i + 1][0] - contactLine[i][0]) * f;
      const cy = contactLine[i][1] + (contactLine[i + 1][1] - contactLine[i][1]) * f;
      hatchLines.push({
        path: [
          [cx - bufW * 0.88, cy + bufW * 0.55],
          [cx + bufW * 0.88, cy - bufW * 0.55]
        ]
      });
    }
  }

  // Animated Bezier pressure vectors (red offensive thrusts + blue defensive counter-vectors)
  const arrowT = clamp((elapsed - 1.2) / 3.2, 0.05, 1.0);
  const vectors = [
    {
      pts: sampleCubicBezier([30.21, 50.56], [30.30, 50.55], [30.37, 50.53], [30.44, 50.50], 24, arrowT),
      color: [239, 68, 68, Math.round(235 * reveal)]
    },
    {
      pts: sampleCubicBezier([30.20, 50.47], [30.28, 50.46], [30.35, 50.45], [30.42, 50.44], 24, arrowT),
      color: [249, 115, 22, Math.round(230 * reveal)]
    },
    {
      pts: sampleCubicBezier([30.56, 50.44], [30.49, 50.45], [30.44, 50.46], [30.38, 50.46], 24, arrowT),
      color: [56, 189, 248, Math.round(235 * reveal)]
    }
  ];

  const arrowHeads = vectors.map((v) => ({
    polygon: buildArrowheadPolygon(v.pts[v.pts.length - 1], v.pts[Math.max(0, v.pts.length - 2)], 0.017),
    color: v.color
  }));

  return [
    new PolygonLayer({
      id: 'deck-grey-zone-buffer',
      beforeId,
      data: [{ polygon: greyZonePoly }],
      getPolygon: (d) => d.polygon,
      getFillColor: [148, 163, 184, Math.round(54 * reveal)],
      getLineColor: [226, 232, 240, Math.round(135 * reveal)],
      getLineWidth: 1.4,
      lineWidthUnits: 'pixels',
      stroked: true,
      filled: true
    }),
    new PathLayer({
      id: 'deck-grey-zone-hatch',
      beforeId,
      data: hatchLines,
      getPath: (d) => d.path,
      getColor: [203, 213, 225, Math.round(92 * reveal)],
      getWidth: 1.2,
      widthUnits: 'pixels'
    }),
    new PathLayer({
      id: 'deck-frontline-contact',
      beforeId,
      data: [{ path: contactLine }],
      getPath: (d) => d.path,
      getColor: [244, 63, 94, Math.round(240 * reveal)],
      getWidth: 3.4,
      widthUnits: 'pixels',
      capRounded: true,
      jointRounded: true
    }),
    new PathLayer({
      id: 'deck-bezier-vectors',
      beforeId,
      data: vectors,
      getPath: (d) => d.pts,
      getColor: (d) => d.color,
      getWidth: 4.0,
      widthUnits: 'pixels',
      capRounded: true,
      jointRounded: true
    }),
    new PolygonLayer({
      id: 'deck-bezier-arrowheads',
      beforeId,
      data: arrowHeads,
      getPolygon: (d) => d.polygon,
      getFillColor: (d) => d.color,
      stroked: false,
      filled: true
    })
  ];
}

// ── 3. KineticArcsLayer (3D ArcLayer + Timed Impact Flash Bursts) ────────

export function buildKineticArcsLayers({
  virtualTimeSec,
  launchStartSec = 42.0,
  hitTimeSec = 52.0,
  beforeId = undefined
}) {
  if (virtualTimeSec < launchStartSec) return [];

  const strikes = [
    { id: 'k1', from: [30.22, 50.59], to: [30.459, 50.496], tLaunch: launchStartSec, tHit: hitTimeSec, color: [255, 72, 92] },
    { id: 'k2', from: [30.24, 50.56], to: [30.485, 50.535], tLaunch: launchStartSec + 1.8, tHit: hitTimeSec - 1.2, color: [251, 146, 60] },
    { id: 'k3', from: [30.21, 50.48], to: [30.459, 50.496], tLaunch: launchStartSec + 3.2, tHit: hitTimeSec + 0.3, color: [255, 52, 82] },
    { id: 'k4', from: [30.68, 50.39], to: [30.36, 50.51], tLaunch: launchStartSec + 4.5, tHit: hitTimeSec + 2.2, color: [56, 189, 248] }
  ];

  const activeArcs = [];
  const impactFlashes = [];

  for (const s of strikes) {
    if (virtualTimeSec < s.tLaunch) continue;
    const flightDur = Math.max(0.5, s.tHit - s.tLaunch);
    const u = clamp((virtualTimeSec - s.tLaunch) / flightDur, 0, 1);
    const postHit = virtualTimeSec - s.tHit;

    // Keep arc visible in flight + fading smoke trail 4s after impact
    if (postHit < 4.5) {
      const fade = postHit > 0 ? clamp(1 - postHit / 4.5, 0, 1) : 1.0;
      const curTarget = [
        s.from[0] + (s.to[0] - s.from[0]) * u,
        s.from[1] + (s.to[1] - s.from[1]) * u
      ];
      activeArcs.push({
        sourcePosition: s.from,
        targetPosition: curTarget,
        sourceColor: [s.color[0], s.color[1], s.color[2], Math.round(95 * fade)],
        targetColor: [255, 235, 180, Math.round(255 * fade)],
        height: 0.45 * u
      });
    }

    if (postHit >= 0 && postHit < 2.8) {
      const k = postHit / 2.8;
      impactFlashes.push({
        position: s.to,
        radius: 260 + k * 4200,
        fillColor: [255, 168, 64, Math.round(170 * (1 - k))],
        lineColor: [255, 240, 200, Math.round(255 * (1 - k))]
      });
    }
  }

  const layers = [];
  if (activeArcs.length) {
    layers.push(
      new ArcLayer({
        id: 'deck-kinetic-arcs',
        beforeId,
        data: activeArcs,
        getSourcePosition: (d) => d.sourcePosition,
        getTargetPosition: (d) => d.targetPosition,
        getSourceColor: (d) => d.sourceColor,
        getTargetColor: (d) => d.targetColor,
        getWidth: 3.2,
        widthUnits: 'pixels',
        getHeight: (d) => d.height,
        greatCircle: false
      })
    );
  }
  if (impactFlashes.length) {
    layers.push(
      new ScatterplotLayer({
        id: 'deck-kinetic-impacts',
        beforeId,
        data: impactFlashes,
        getPosition: (d) => d.position,
        getRadius: (d) => d.radius,
        radiusUnits: 'meters',
        filled: true,
        stroked: true,
        getFillColor: (d) => d.fillColor,
        getLineColor: (d) => d.lineColor,
        getLineWidth: 2.5,
        lineWidthUnits: 'pixels'
      })
    );
  }
  return layers;
}

// ── 4. TerrainViewshedLayer (Real DEM Ray-March Radar LOS Coverage) ──────

export function computeDemViewshedPolygon({
  originLngLat = [30.445, 50.462],
  mastHeightM = 45.0,
  maxRangeKm = 18.0,
  rays = 72,
  steps = 48
} = {}) {
  const [olon, olat] = originLngLat;
  const originElev = sampleDniproElevationM(olon, olat) + mastHeightM;
  const kmPerDegLat = 111.32;
  const kmPerDegLon = 111.32 * Math.cos((olat * Math.PI) / 180);

  const visibleRing = [];
  let visibleSamples = 0;
  let totalSamples = rays * steps;

  for (let r = 0; r < rays; r++) {
    const az = (r / rays) * Math.PI * 2;
    const cosA = Math.cos(az);
    const sinA = Math.sin(az);
    let maxSlope = -1e9;
    let farthestVisibleKm = 0.8;

    for (let s = 1; s <= steps; s++) {
      const distKm = (s / steps) * maxRangeKm;
      const distM = distKm * 1000.0;
      const lon = olon + (cosA * distKm) / kmPerDegLon;
      const lat = olat + (sinA * distKm) / kmPerDegLat;
      const groundH = sampleDniproElevationM(lon, lat);
      // Account for Earth curvature drop (approx d^2 / (2*R_eff)) + DEM relief shadowing
      const curvDropM = (distM * distM) / (2.0 * 8_495_000.0);
      const slope = (groundH - curvDropM - originElev) / distM;
      if (slope >= maxSlope) {
        maxSlope = slope;
        farthestVisibleKm = distKm;
        visibleSamples++;
      }
    }

    visibleRing.push([
      olon + (cosA * farthestVisibleKm) / kmPerDegLon,
      olat + (sinA * farthestVisibleKm) / kmPerDegLat
    ]);
  }
  visibleRing.push(visibleRing[0]);

  return {
    originLngLat,
    polygon: visibleRing,
    coveragePct: Number(((visibleSamples / totalSamples) * 100).toFixed(1)),
    maxRangeKm,
    mastHeightM
  };
}

export function buildTerrainViewshedLayers({
  viewshedData,
  virtualTimeSec,
  radarStartSec = 36.0,
  beforeId = undefined
}) {
  const elapsed = virtualTimeSec - radarStartSec;
  if (elapsed <= 0 || !viewshedData) return [];
  const reveal = clamp(elapsed / 2.0, 0, 1);

  const [olon, olat] = viewshedData.originLngLat;
  const kmPerDegLat = 111.32;
  const kmPerDegLon = 111.32 * Math.cos((olat * Math.PI) / 180);

  // Deterministic radar sweep wedge synchronized strictly with virtualTimeSec
  const sweepAz = (virtualTimeSec * 0.9) % (Math.PI * 2);
  const wedgePts = [viewshedData.originLngLat];
  for (let i = 0; i <= 10; i++) {
    const a = sweepAz - 0.34 + (i / 10) * 0.34;
    wedgePts.push([
      olon + (Math.cos(a) * viewshedData.maxRangeKm * 0.85) / kmPerDegLon,
      olat + (Math.sin(a) * viewshedData.maxRangeKm * 0.85) / kmPerDegLat
    ]);
  }
  wedgePts.push(viewshedData.originLngLat);

  return [
    new PolygonLayer({
      id: 'deck-viewshed-los-poly',
      beforeId,
      data: [{ polygon: viewshedData.polygon }],
      getPolygon: (d) => d.polygon,
      getFillColor: [16, 185, 129, Math.round(48 * reveal)],
      getLineColor: [52, 211, 153, Math.round(215 * reveal)],
      getLineWidth: 2.0,
      lineWidthUnits: 'pixels',
      stroked: true,
      filled: true
    }),
    new PolygonLayer({
      id: 'deck-viewshed-sweep',
      beforeId,
      data: [{ polygon: wedgePts }],
      getPolygon: (d) => d.polygon,
      getFillColor: [52, 211, 153, Math.round(62 * reveal)],
      stroked: false,
      filled: true
    }),
    new ScatterplotLayer({
      id: 'deck-viewshed-radar-site',
      beforeId,
      data: [{ position: viewshedData.originLngLat }],
      getPosition: (d) => d.position,
      getRadius: 550,
      radiusUnits: 'meters',
      filled: true,
      stroked: true,
      getFillColor: [16, 185, 129, Math.round(240 * reveal)],
      getLineColor: [236, 253, 245, Math.round(255 * reveal)],
      getLineWidth: 2,
      lineWidthUnits: 'pixels'
    })
  ];
}

// ── 5. MaskExtension Lens-Scoped Detail Layer ────────────────────────────

export function buildLensMaskedDetailLayers({
  powerFlowData,
  lensTargetLngLat,
  lensRadiusKm = 4.2,
  enabled = true,
  beforeId = undefined
}) {
  if (!enabled || !lensTargetLngLat) return [];
  const maskId = 'deck-lens-circle-mask';
  const maskPoly = circlePolygon(lensTargetLngLat, lensRadiusKm, 48);

  return [
    new PolygonLayer({
      id: maskId,
      operation: 'mask',
      data: [{ polygon: maskPoly }],
      getPolygon: (d) => d.polygon
    }),
    new ScatterplotLayer({
      id: 'deck-lens-masked-substations',
      beforeId,
      data: powerFlowData.substations,
      getPosition: (d) => d.position,
      getRadius: (d) => (d.echelonKv >= 300 ? 480 : 320),
      radiusUnits: 'meters',
      filled: true,
      stroked: true,
      getFillColor: (d) => d.color,
      getLineColor: [255, 255, 255, 240],
      getLineWidth: 2,
      lineWidthUnits: 'pixels',
      maskId,
      extensions: [new MaskExtension()]
    })
  ];
}

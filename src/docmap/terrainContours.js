// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Shared DEM Terrain + Hillshade + Contours Worker
// Uses onthegomap/maplibre-contour DemSource (worker: true) so hillshade,
// 2.5D 3D-terrain relief, and marching-squares vector contour isolines
// share a single Terrarium DEM tile cache with ZERO duplicate fetches.
// ═══════════════════════════════════════════════════════════════════════

/**
 * Resolve absolute tile template URL relative to the current local page
 * so Web Workers can fetch local Terrarium PNG tiles without external CDNs.
 */
export function resolveLocalDemTemplate(relativeTemplate = './assets/docmap/dem/{z}/{x}/{y}.png') {
  const placeholderUrl = new URL(
    relativeTemplate.replace('{z}', '__Z__').replace('{x}', '__X__').replace('{y}', '__Y__'),
    window.location.href
  ).href;
  return placeholderUrl
    .replace('__Z__', '{z}')
    .replace('__X__', '{x}')
    .replace('__Y__', '{y}');
}

/**
 * Create a single shared DemSource backed by a Web Worker and register both
 * `sharedDemProtocolUrl` (for raster-dem hillshade + 3D terrain) and
 * `contourProtocolUrl` (for vector contour lines).
 */
export function createSharedDemSource(maplibregl, mlcontour, options = {}) {
  const {
    id = 'sz-dem',
    url = resolveLocalDemTemplate(),
    encoding = 'terrarium',
    minzoom = 9,
    maxzoom = 11,
    sparse = true,
    worker = true,
    cacheSize = 128,
    timeoutMs = 15000
  } = options;

  const stats = {
    contourTilesBuilt: 0,
    sharedDemRequests: 0,
    timingSamples: []
  };

  const demSource = new mlcontour.DemSource({
    id,
    url,
    encoding,
    minzoom,
    maxzoom,
    sparse,
    worker,
    cacheSize,
    timeoutMs
  });

  demSource.onTiming((timing) => {
    stats.contourTilesBuilt++;
    stats.timingSamples.push({
      key: timing.key,
      totalMs: timing.total,
      fetchMs: timing.fetch,
      parseMs: timing.parse,
      contourMs: timing.contour
    });
  });

  demSource.setupMaplibre(maplibregl);
  return { demSource, stats };
}

/**
 * Attach shared raster-dem source (used by BOTH hillshade AND 2.5D terrain),
 * plus vector contour lines generated on-the-fly in the maplibre-contour worker.
 */
export function attachTerrainAndContourLayers(map, demSource, options = {}) {
  const {
    demSourceId = 'sz-shared-dem',
    contourSourceId = 'sz-contours',
    exaggeration = 1.6,
    detailed = false,
    thresholds = detailed
      ? {
          9: [15, 45],
          10: [10, 30],
          11: [5, 20],
          12: [5, 15],
          13: [5, 15],
          14: [2, 10]
        }
      : {
          9: [25, 75],
          10: [15, 50],
          11: [10, 40],
          12: [10, 30],
          13: [5, 25]
        }
  } = options;

  if (!map.getSource(demSourceId)) {
    map.addSource(demSourceId, {
      type: 'raster-dem',
      encoding: 'terrarium',
      tiles: [demSource.sharedDemProtocolUrl],
      bounds: [30.18, 50.26, 30.88, 50.64],
      minzoom: 9,
      maxzoom: 10,
      tileSize: 256
    });
  }

  // 1. Hillshade consumes sharedDemProtocolUrl (same worker cache)
  if (!map.getLayer('sz-hillshade')) {
    map.addLayer({
      id: 'sz-hillshade',
      type: 'hillshade',
      source: demSourceId,
      paint: {
        'hillshade-exaggeration': detailed ? 0.85 : 0.72,
        'hillshade-shadow-color': '#0b1118',
        'hillshade-highlight-color': '#8aa6bd',
        'hillshade-accent-color': '#2b3b4a',
        'hillshade-illumination-direction': 315
      }
    });
  }

  // 2. 2.5D / 3D terrain elevation consumes the EXACT SAME shared raster-dem source
  if (exaggeration > 0 && typeof map.setTerrain === 'function') {
    map.setTerrain({
      source: demSourceId,
      exaggeration
    });
  }

  // 3. On-the-fly vector contour isolines generated in the maplibre-contour worker
  if (!map.getSource(contourSourceId)) {
    map.addSource(contourSourceId, {
      type: 'vector',
      tiles: [
        demSource.contourProtocolUrl({
          multiplier: 1, // Orthometric MSL meters
          thresholds,
          contourLayer: 'contours',
          elevationKey: 'ele',
          levelKey: 'level',
          extent: 4096,
          buffer: 1,
          overzoom: 1
        })
      ],
      minzoom: 9,
      maxzoom: 14,
      bounds: [30.18, 50.26, 30.88, 50.64]
    });
  }

  if (!map.getLayer('sz-contour-minor')) {
    map.addLayer({
      id: 'sz-contour-minor',
      type: 'line',
      source: contourSourceId,
      'source-layer': 'contours',
      filter: ['==', ['get', 'level'], 0],
      paint: {
        'line-color': detailed ? 'rgba(148, 197, 226, 0.42)' : 'rgba(148, 184, 210, 0.28)',
        'line-width': detailed ? 0.9 : 0.7
      }
    });
  }

  if (!map.getLayer('sz-contour-major')) {
    map.addLayer({
      id: 'sz-contour-major',
      type: 'line',
      source: contourSourceId,
      'source-layer': 'contours',
      filter: ['>', ['get', 'level'], 0],
      paint: {
        'line-color': detailed ? 'rgba(226, 240, 250, 0.72)' : 'rgba(203, 224, 240, 0.56)',
        'line-width': detailed ? 1.5 : 1.25
      }
    });
  }
}

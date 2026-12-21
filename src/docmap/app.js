// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Documentary Cartographic Engine (Offline / 60 FPS)
// Wires together:
//   - MapLibre GL JS 5.x with setNow()/restoreNow() virtual clock control
//   - Shared raster-dem + maplibre-contour worker (hillshade + 2.5D terrain + contours)
//   - Local OSM Overpass power grid (60 / 150 / 300 / 500+ kV lines, cables, substations, plants)
//   - Synchronized Tactical Magnifier Lens (+2Z circular clip mask)
//   - Spatial-hash priority-weighted Tactical Callouts
//   - WebCodecs + Mediabunny deterministic 60 FPS exporter
// ═══════════════════════════════════════════════════════════════════════

import {
  createSharedDemSource,
  attachTerrainAndContourLayers
} from './terrainContours.js?v=223l';
import { TacticalCalloutLayer } from './tacticalCallouts.js?v=223l';
import { TacticalMagnifierLens } from './tacticalLens.js?v=223l';
import { DeterministicMapVideoExporter } from './videoExporter.js?v=223l';

const maplibregl = window.maplibregl;
const mlcontour = window.mlcontour;

const WIDTH = 1280;
const HEIGHT = 720;

// 5-Act Kyiv Energy Corridor camera keyframes (normalized t in [0..1])
const CAMERA_KEYFRAMES = [
  { t: 0.00, center: [30.46, 50.47], zoom: 10.1, pitch: 44, bearing: -14, lensTarget: [30.52, 50.48], act: 'АКТ I: СЕВЕРНЫЙ ПОДСТУП' },
  { t: 0.25, center: [30.51, 50.50], zoom: 10.5, pitch: 50, bearing: -4,  lensTarget: [30.54, 50.52], act: 'АКТ II: КАСКАД ГЭС И ЛЭП 330–750 кВ' },
  { t: 0.50, center: [30.55, 50.45], zoom: 10.9, pitch: 54, bearing: 10,  lensTarget: [30.56, 50.45], act: 'АКТ III: ДНЕПРОВСКИЙ ПЕРЕХОД' },
  { t: 0.75, center: [30.49, 50.42], zoom: 10.7, pitch: 48, bearing: 20,  lensTarget: [30.47, 50.43], act: 'АКТ IV: РАСПРЕДУЗЛЫ 150 кВ' },
  { t: 1.00, center: [30.53, 50.46], zoom: 10.3, pitch: 42, bearing: 6,   lensTarget: [30.53, 50.46], act: 'АКТ V: ТАКТИЧЕСКАЯ СВОДКА' }
];

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(t) {
  const c = Math.max(0, Math.min(1, t));
  return c * c * (3 - 2 * c);
}

function sampleCameraPose(progress) {
  const p = Math.max(0, Math.min(1, progress));
  for (let i = 0; i < CAMERA_KEYFRAMES.length - 1; i++) {
    const k0 = CAMERA_KEYFRAMES[i];
    const k1 = CAMERA_KEYFRAMES[i + 1];
    if (p >= k0.t && p <= k1.t) {
      const local = smoothstep((p - k0.t) / Math.max(1e-6, k1.t - k0.t));
      return {
        center: [lerp(k0.center[0], k1.center[0], local), lerp(k0.center[1], k1.center[1], local)],
        zoom: lerp(k0.zoom, k1.zoom, local),
        pitch: lerp(k0.pitch, k1.pitch, local),
        bearing: lerp(k0.bearing, k1.bearing, local),
        lensTarget: [lerp(k0.lensTarget[0], k1.lensTarget[0], local), lerp(k0.lensTarget[1], k1.lensTarget[1], local)],
        act: k0.act
      };
    }
  }
  return CAMERA_KEYFRAMES[CAMERA_KEYFRAMES.length - 1];
}

function buildBaseStyle() {
  return {
    version: 8,
    sources: {},
    layers: [
      {
        id: 'sz-background',
        type: 'background',
        paint: {
          'background-color': '#0b141e'
        }
      }
    ]
  };
}

function addPowerGridLayers(map, geojson, { detailed = false } = {}) {
  if (!map.getSource('sz-power-grid')) {
    map.addSource('sz-power-grid', {
      type: 'geojson',
      data: geojson
    });
  }

  // Underground cables (dashed cyan/gold lines)
  if (!map.getLayer('sz-power-cables')) {
    map.addLayer({
      id: 'sz-power-cables',
      type: 'line',
      source: 'sz-power-grid',
      filter: ['==', ['get', 'power'], 'cable'],
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#38bdf8'],
        'line-width': detailed ? 2.4 : 1.6,
        'line-dasharray': [3, 2],
        'line-opacity': 0.9
      }
    });
  }

  // Overhead power lines split cleanly by voltage echelon (60 / 150 / 300 / 500+ kV)
  const echelons = [
    { kv: 60, id: 'sz-power-60kv', color: '#38bdf8', width: detailed ? 1.8 : 1.0, opacity: detailed ? 0.92 : 0.45 },
    { kv: 150, id: 'sz-power-150kv', color: '#f5c400', width: detailed ? 2.4 : 1.6, opacity: 0.85 },
    { kv: 300, id: 'sz-power-300kv', color: '#ff7b00', width: detailed ? 3.2 : 2.3, opacity: 0.94 },
    { kv: 500, id: 'sz-power-500kv', color: '#ff2a55', width: detailed ? 4.2 : 3.2, opacity: 1.0 }
  ];

  for (const e of echelons) {
    if (!map.getLayer(e.id)) {
      map.addLayer({
        id: e.id,
        type: 'line',
        source: 'sz-power-grid',
        filter: ['all', ['==', ['get', 'power'], 'line'], ['==', ['get', 'echelon_kv'], e.kv]],
        paint: {
          'line-color': e.color,
          'line-width': e.width,
          'line-opacity': e.opacity
        }
      });
    }
  }

  // Substations & power plants
  if (!map.getLayer('sz-power-nodes')) {
    map.addLayer({
      id: 'sz-power-nodes',
      type: 'circle',
      source: 'sz-power-grid',
      filter: ['in', ['get', 'power'], ['literal', ['substation', 'plant']]],
      paint: {
        'circle-radius': [
          'case',
          ['==', ['get', 'power'], 'plant'], detailed ? 7.5 : 5.5,
          ['>=', ['get', 'echelon_kv'], 300], detailed ? 6.0 : 4.2,
          detailed ? 3.8 : 2.4
        ],
        'circle-color': ['coalesce', ['get', 'color'], '#f5c400'],
        'circle-stroke-width': 1.4,
        'circle-stroke-color': '#070b10',
        'circle-opacity': 0.92
      }
    });
  }
}

function buildCalloutSubset(powerGeoJson) {
  // Prioritize named power plants & high-voltage substations for crisp tactical callouts
  const pts = (powerGeoJson.features || []).filter((f) => {
    if (!f.geometry || f.geometry.type !== 'Point') return false;
    const p = f.properties || {};
    return p.power === 'plant' || (p.power === 'substation' && (p.echelon_kv >= 150 || (p.name && !p.name.startsWith('SUBSTATION'))));
  });
  return {
    type: 'FeatureCollection',
    features: pts
  };
}

function drawDocumentaryHud(ctx, { frameIndex, totalFrames, virtualTimeMs, pose, calloutStats, width, height }) {
  ctx.save();
  // Top telemetry bar
  ctx.fillStyle = 'rgba(7, 12, 18, 0.84)';
  ctx.fillRect(14, 14, 520, 44);
  ctx.strokeStyle = 'rgba(56, 189, 248, 0.55)';
  ctx.lineWidth = 1;
  ctx.strokeRect(14.5, 14.5, 519, 43);

  ctx.fillStyle = '#38bdf8';
  ctx.font = 'bold 12px Consolas, monospace';
  ctx.textBaseline = 'top';
  ctx.fillText(`СЕРАЯ ЗОНА // ${pose.act}`, 24, 21);

  const tcSec = (virtualTimeMs / 1000).toFixed(3);
  ctx.fillStyle = '#cbd5e1';
  ctx.font = '11px Consolas, monospace';
  ctx.fillText(
    `FRAME ${String(frameIndex + 1).padStart(3, '0')}/${totalFrames}  T=${tcSec}s  60.00 FPS  CALLOUTS=${calloutStats.placed} (OVERLAPS=${calloutStats.verifiedOverlaps})`,
    24,
    39
  );

  // Bottom-left voltage echelon legend
  const legendY = height - 42;
  ctx.fillStyle = 'rgba(7, 12, 18, 0.84)';
  ctx.fillRect(14, legendY, 456, 28);
  ctx.strokeStyle = 'rgba(148, 184, 210, 0.35)';
  ctx.strokeRect(14.5, legendY + 0.5, 455, 27);

  const items = [
    ['500+ кВ', '#ff2a55'],
    ['300 кВ', '#ff7b00'],
    ['150 кВ', '#f5c400'],
    ['60 кВ', '#38bdf8'],
    ['DEM ИЗОЛИНИИ', '#cbe0f0']
  ];
  let lx = 24;
  ctx.font = 'bold 10px Consolas, monospace';
  ctx.textBaseline = 'middle';
  for (const [label, color] of items) {
    ctx.fillStyle = color;
    ctx.fillRect(lx, legendY + 12, 14, 3);
    ctx.fillStyle = '#e2e8f0';
    ctx.fillText(label, lx + 18, legendY + 14);
    lx += ctx.measureText(label).width + 32;
  }
  ctx.restore();
}

async function boot() {
  const statusEl = document.getElementById('hud-status');
  const overlayCanvas = document.getElementById('overlay-canvas');
  const overlayCtx = overlayCanvas.getContext('2d');

  // 1. Load local offline OSM power grid GeoJSON
  const gridResp = await fetch('./assets/docmap/power_grid.geojson');
  if (!gridResp.ok) throw new Error(`Failed to load power_grid.geojson (${gridResp.status})`);
  const powerGrid = await gridResp.json();
  const calloutData = buildCalloutSubset(powerGrid);

  // 2. Register SINGLE shared DemSource worker for BOTH main map AND tactical lens
  //    (hillshade + 2.5D terrain + vector contour isolines share 1 worker LRU cache!)
  const { demSource, stats: demStats } = createSharedDemSource(maplibregl, mlcontour, {
    id: 'sz-dem',
    minzoom: 9,
    maxzoom: 10,
    sparse: true,
    worker: true,
    cacheSize: 128
  });

  const initialPose = sampleCameraPose(0);
  const mainMap = new maplibregl.Map({
    container: 'map',
    style: buildBaseStyle(),
    center: initialPose.center,
    zoom: initialPose.zoom,
    pitch: initialPose.pitch,
    bearing: initialPose.bearing,
    attributionControl: false,
    preserveDrawingBuffer: true,
    fadeDuration: 0
  });

  await new Promise((resolve) => mainMap.once('load', resolve));

  attachTerrainAndContourLayers(mainMap, demSource, { exaggeration: 1.7, detailed: false });
  addPowerGridLayers(mainMap, powerGrid, { detailed: false });

  const callouts = new TacticalCalloutLayer(mainMap, {
    maxLabels: 10,
    padding: 8,
    cellSize: 64,
    data: calloutData
  });

  const lens = new TacticalMagnifierLens(maplibregl, {
    style: buildBaseStyle(),
    radius: 136,
    zoomDelta: 2.0,
    initialZoom: initialPose.zoom,
    pitch: initialPose.pitch,
    bearing: initialPose.bearing,
    targetLngLat: initialPose.lensTarget,
    calloutData,
    onLoad: (lensMap) => {
      attachTerrainAndContourLayers(lensMap, demSource, { exaggeration: 1.2, detailed: true });
      addPowerGridLayers(lensMap, powerGrid, { detailed: true });
    }
  });

  await lens.waitReady();

  // Wait for initial tiles to settle on both main map and tactical lens
  await new Promise((resolve) => {
    let checks = 0;
    const tick = () => {
      checks++;
      if ((mainMap.areTilesLoaded() && lens.map.areTilesLoaded()) || checks > 120) {
        resolve();
      } else {
        setTimeout(tick, 50);
      }
    };
    tick();
  });

  function renderInteractiveFrame(progress = 0, frameIndex = 0, totalFrames = 300) {
    const pose = sampleCameraPose(progress);
    mainMap.jumpTo({
      center: pose.center,
      zoom: pose.zoom,
      pitch: pose.pitch,
      bearing: pose.bearing
    });
    lens.syncFromMain(mainMap, pose.lensTarget);

    overlayCtx.clearRect(0, 0, WIDTH, HEIGHT);
    const lensGeo = lens.getMaskGeometry();
    callouts.layout({ width: WIDTH, height: HEIGHT, lens: lensGeo });
    callouts.renderToCanvas(overlayCtx);
    const lensMetrics = lens.compositeToCanvas(overlayCtx, mainMap);
    drawDocumentaryHud(overlayCtx, {
      frameIndex,
      totalFrames,
      virtualTimeMs: frameIndex * (1000 / 60),
      pose,
      calloutStats: callouts.lastStats,
      width: WIDTH,
      height: HEIGHT
    });
    return { pose, calloutStats: { ...callouts.lastStats }, lensMetrics };
  }

  renderInteractiveFrame(0, 0, 300);
  statusEl.textContent = `Ready · ${powerGrid.features.length} power features · DEM worker active · Callouts: ${callouts.lastStats.placed} (overlaps: ${callouts.lastStats.verifiedOverlaps})`;

  // Expose deterministic automation handle for Playwright 60 FPS video export
  window.__SZ_DOCMAP__ = {
    ready: true,
    demStats,
    powerFeatureCount: powerGrid.features.length,
    getCalloutStats: () => ({ ...callouts.lastStats }),
    async exportVideoBase64({ totalFrames = 300, fps = 60, format = 'webm' } = {}) {
      const exporter = new DeterministicMapVideoExporter(maplibregl, mainMap, {
        fps,
        width: WIDTH,
        height: HEIGHT,
        format,
        bitrate: 8_000_000,
        secondaryMap: lens.map
      });

      let maxOverlaps = 0;
      let totalPlaced = 0;
      let totalLensPlaced = 0;
      let maxLensOverlaps = 0;

      const res = await exporter.exportFrames({
        totalFrames,
        onFrame: (frameIndex, virtualTimeMs, compCtx) => {
          const progress = totalFrames > 1 ? frameIndex / (totalFrames - 1) : 0;
          const pose = sampleCameraPose(progress);
          if (!compCtx) {
            // Pre-render camera positioning phase
            mainMap.jumpTo({
              center: pose.center,
              zoom: pose.zoom,
              pitch: pose.pitch,
              bearing: pose.bearing
            });
            lens.syncFromMain(mainMap, pose.lensTarget);
            return;
          }

          // Post-render compositing phase (tactical lens + spatial-hash callouts + HUD)
          const lensGeo = lens.getMaskGeometry();
          callouts.layout({ width: WIDTH, height: HEIGHT, lens: lensGeo });
          callouts.renderToCanvas(compCtx);
          const lensMetrics = lens.compositeToCanvas(compCtx, mainMap);
          drawDocumentaryHud(compCtx, {
            frameIndex,
            totalFrames,
            virtualTimeMs,
            pose,
            calloutStats: callouts.lastStats,
            width: WIDTH,
            height: HEIGHT
          });

          maxOverlaps = Math.max(maxOverlaps, callouts.lastStats.verifiedOverlaps);
          totalPlaced += callouts.lastStats.placed;
          totalLensPlaced += lensMetrics.lensCalloutsPlaced;
          maxLensOverlaps = Math.max(maxLensOverlaps, lensMetrics.lensOverlaps);
        }
      });

      // Encode ArrayBuffer to base64 in chunks to avoid stack overflow
      const bytes = new Uint8Array(res.buffer);
      let binary = '';
      const chunk = 0x8000;
      for (let i = 0; i < bytes.length; i += chunk) {
        binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
      }

      return {
        base64: btoa(binary),
        mimeType: res.mimeType,
        stats: {
          ...res.stats,
          demContourTilesBuilt: demStats.contourTilesBuilt,
          avgCalloutsPerFrame: Number((totalPlaced / Math.max(1, totalFrames)).toFixed(2)),
          maxCalloutOverlaps: maxOverlaps,
          avgLensCalloutsPerFrame: Number((totalLensPlaced / Math.max(1, totalFrames)).toFixed(2)),
          maxLensCalloutOverlaps: maxLensOverlaps
        }
      };
    }
  };
}

boot().catch((err) => {
  console.error('[docmap] Boot failed:', err);
  const el = document.getElementById('hud-status');
  if (el) el.textContent = `ERROR: ${err.message}`;
  window.__SZ_DOCMAP__ = { ready: false, error: err.message };
});

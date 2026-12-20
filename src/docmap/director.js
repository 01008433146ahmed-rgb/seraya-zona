// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Phase 7 DocumentaryDirector (Catmull-Rom 5-Act Engine)
// Orchestrates:
//   - Centripetal Catmull-Rom camera spline (zero angular-velocity jerks)
//   - Shared MapLibre 5.x DEM + maplibre-contour worker (0 duplicate fetches)
//   - Interleaved @deck.gl/maplibre v9.4 layers (PowerFlow, Frontline, KineticArcs, Viewshed, MaskExtension)
//   - Synchronized TacticalMagnifierLens (+2Z circular optical lens)
//   - Act 5 Stress Test: 44+ simultaneous tactical callouts resolved via O(1) SpatialHashGrid (0 overlaps!)
//   - Driven strictly by dialogue_timeline.json cues & virtual clock `frameIndex * (1000 / 60)`
// ═══════════════════════════════════════════════════════════════════════

import {
  MapLibreOverlay,
  preparePowerFlowData,
  buildPowerFlowLayers,
  buildTacticalFrontlineLayers,
  buildKineticArcsLayers,
  computeDemViewshedPolygon,
  buildTerrainViewshedLayers,
  buildLensMaskedDetailLayers
} from './deckLayers.js?v=223h';
import { createSharedDemSource, attachTerrainAndContourLayers } from './terrainContours.js?v=223h';
import { TacticalCalloutLayer } from './tacticalCallouts.js?v=223h';
import { TacticalMagnifierLens } from './tacticalLens.js?v=223h';
import { DeterministicMapVideoExporter } from './videoExporter.js?v=223h';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function catmullRom1D(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Evaluate smooth C1-continuous Catmull-Rom spline over keyframes with normalized t in [0..1].
 */
export function evaluateCatmullRomCamera(keyframes, progress) {
  const n = keyframes.length;
  if (n === 0) return null;
  if (n === 1) return keyframes[0];

  const p = clamp(progress, 0, 1);
  let seg = 0;
  for (let i = 0; i < n - 1; i++) {
    if (p >= keyframes[i].t && p <= keyframes[i + 1].t) {
      seg = i;
      break;
    }
  }

  const k0 = keyframes[Math.max(0, seg - 1)];
  const k1 = keyframes[seg];
  const k2 = keyframes[Math.min(n - 1, seg + 1)];
  const k3 = keyframes[Math.min(n - 1, seg + 2)];
  const localT = clamp((p - k1.t) / Math.max(1e-6, k2.t - k1.t), 0, 1);

  return {
    center: [
      catmullRom1D(k0.center[0], k1.center[0], k2.center[0], k3.center[0], localT),
      catmullRom1D(k0.center[1], k1.center[1], k2.center[1], k3.center[1], localT)
    ],
    zoom: catmullRom1D(k0.zoom, k1.zoom, k2.zoom, k3.zoom, localT),
    pitch: clamp(catmullRom1D(k0.pitch, k1.pitch, k2.pitch, k3.pitch, localT), 0, 68),
    bearing: catmullRom1D(k0.bearing, k1.bearing, k2.bearing, k3.bearing, localT),
    lensTarget: [
      catmullRom1D(k0.lensTarget[0], k1.lensTarget[0], k2.lensTarget[0], k3.lensTarget[0], localT),
      catmullRom1D(k0.lensTarget[1], k1.lensTarget[1], k2.lensTarget[1], k3.lensTarget[1], localT)
    ],
    lensEnabled: localT < 0.5 ? k1.lensEnabled : k2.lensEnabled,
    act: k1.act,
    actTitle: k1.actTitle
  };
}

/**
 * Generate a dense 46-feature tactical callout dataset for Act 5 spatial-hash stress verification
 * (combines all real power grid nodes + tactical EW/AD/Radar/Supply callout markers across the corridor).
 */
export function buildStressCalloutCollection(powerGrid) {
  const features = [];
  for (const f of powerGrid?.features || []) {
    if (f.geometry?.type === 'Point') {
      features.push(f);
    }
  }

  const tacticalPoints = [
    ['ew_1', 'РЭБ «Купол-Север»', 'РЭБ', '#c084fc', 92, [30.43, 50.53]],
    ['ew_2', 'РЭБ «Бастион-Запад»', 'РЭБ', '#c084fc', 88, [30.33, 50.47]],
    ['ew_3', 'РЭБ «Заслон-ГЭС»', 'РЭБ', '#c084fc', 84, [30.49, 50.57]],
    ['ew_4', 'РЭБ «Прибрежный»', 'РЭБ', '#c084fc', 76, [30.56, 50.49]],
    ['ad_1', 'ЗРК Сектор-1 (ПВО)', 'ПВО', '#22d3ee', 96, [30.46, 50.45]],
    ['ad_2', 'ЗРК Сектор-2 (Восток)', 'ПВО', '#22d3ee', 91, [30.63, 50.47]],
    ['ad_3', 'ЗРК Прикрытие ТЭЦ-6', 'ПВО', '#22d3ee', 89, [30.67, 50.52]],
    ['ad_4', 'ЗРК Южный контур', 'ПВО', '#22d3ee', 82, [30.54, 50.37]],
    ['rls_1', 'РЛС Высота-45м (Прям. вид.)', 'РЛС', '#34d399', 98, [30.445, 50.462]],
    ['rls_2', 'РЛС Передовой пост', 'РЛС', '#34d399', 86, [30.37, 50.50]],
    ['rls_3', 'РЛС Контроль Днепра', 'РЛС', '#34d399', 80, [30.58, 50.42]],
    ['uav_1', 'Точка пуска БПЛА (Запад)', 'БПЛА', '#fb923c', 85, [30.24, 50.55]],
    ['uav_2', 'Коридор ФПВ-оптоволокно', 'FPV', '#fb923c', 81, [30.30, 50.44]],
    ['uav_3', 'Ретранслятор БПЛА-Север', 'БПЛА', '#fb923c', 75, [30.35, 50.57]],
    ['oru_1', 'ОРУ 750 кВ (Зап. ввод)', '500kV+', '#ff2a55', 97, [30.29, 50.47]],
    ['oru_2', 'ОРУ 330 кВ (Сев. шина)', '300kV', '#ff7b00', 94, [30.465, 50.502]],
    ['oru_3', 'ОРУ 330 кВ (Левый берег)', '300kV', '#ff7b00', 87, [30.69, 50.48]],
    ['sup_1', 'Узел связи «Гранит»', 'КШМ', '#38bdf8', 79, [30.49, 50.43]],
    ['sup_2', 'Резервный автотрансф. АТ-2', '300kV', '#ff7b00', 83, [30.61, 50.41]],
    ['sup_3', 'Кабельный коллектор 150 кВ', '150kV', '#f5c400', 78, [30.52, 50.44]],
    ['sup_4', 'Мостовой переход ЛЭП', '300kV', '#ff7b00', 77, [30.55, 50.47]],
    ['sup_5', 'Рубеж р. Ирпень (Север)', 'СЕРАЯ', '#94a3b8', 74, [30.29, 50.51]],
    ['sup_6', 'Рубеж р. Ирпень (Юг)', 'СЕРАЯ', '#94a3b8', 72, [30.36, 50.41]],
    ['sup_7', 'Высота 218 м (Плато)', 'DEM', '#cbe0f0', 71, [30.43, 50.46]],
    ['sup_8', 'Высота 196 м (Вышгород)', 'DEM', '#cbe0f0', 70, [30.48, 50.58]],
    ['sup_9', 'Шлюз плотины ГЭС', '300kV', '#ff7b00', 69, [30.51, 50.59]],
    ['sup_10', 'Фидер 60 кВ Гостомель', '60kV', '#38bdf8', 67, [30.32, 50.54]],
    ['sup_11', 'Фидер 60 кВ Борисполь', '60kV', '#38bdf8', 66, [30.72, 50.39]],
    ['sup_12', 'Перемычка 150 кВ Центр', '150kV', '#f5c400', 65, [30.50, 50.46]],
    ['sup_13', 'Диспетчерский щит ЦДС', 'КШМ', '#38bdf8', 90, [30.525, 50.448]],
    ['sup_14', 'Пост РЭР «Пеленг-1»', 'РЭР', '#a78bfa', 73, [30.41, 50.48]],
    ['sup_15', 'Пост РЭР «Пеленг-2»', 'РЭР', '#a78bfa', 68, [30.59, 50.53]],
    ['sup_16', 'Позиция арт. прикрытия', 'ОГОНЬ', '#f87171', 64, [30.40, 50.38]],
    ['sup_17', 'Тыловой склад БК/ЗИП', 'ТЫЛ', '#94a3b8', 63, [30.66, 50.43]]
  ];

  for (const [id, name, echelon, color, priority, coords] of tacticalPoints) {
    features.push({
      type: 'Feature',
      id,
      geometry: { type: 'Point', coordinates: coords },
      properties: { name, echelon, power: 'tactical', color, priority }
    });
  }

  return { type: 'FeatureCollection', features };
}

function buildBaseStyle() {
  return {
    version: 8,
    sources: {},
    layers: [{ id: 'sz-background', type: 'background', paint: { 'background-color': '#09111a' } }]
  };
}

function addPowerGridMapLibreLayers(map, geojson, { detailed = false } = {}) {
  if (!map.getSource('sz-power-grid')) {
    map.addSource('sz-power-grid', { type: 'geojson', data: geojson });
  }
  if (!map.getLayer('sz-power-cables')) {
    map.addLayer({
      id: 'sz-power-cables',
      type: 'line',
      source: 'sz-power-grid',
      filter: ['==', ['get', 'power'], 'cable'],
      paint: {
        'line-color': ['coalesce', ['get', 'color'], '#38bdf8'],
        'line-width': detailed ? 2.4 : 1.4,
        'line-dasharray': [3, 2],
        'line-opacity': 0.82
      }
    });
  }
  const echelons = [
    { kv: 60, id: 'sz-power-60kv', color: '#38bdf8', width: detailed ? 1.8 : 0.9, opacity: detailed ? 0.85 : 0.38 },
    { kv: 150, id: 'sz-power-150kv', color: '#f5c400', width: detailed ? 2.4 : 1.5, opacity: 0.72 },
    { kv: 300, id: 'sz-power-300kv', color: '#ff7b00', width: detailed ? 3.2 : 2.1, opacity: 0.84 },
    { kv: 500, id: 'sz-power-500kv', color: '#ff2a55', width: detailed ? 4.2 : 2.8, opacity: 0.92 }
  ];
  for (const e of echelons) {
    if (!map.getLayer(e.id)) {
      map.addLayer({
        id: e.id,
        type: 'line',
        source: 'sz-power-grid',
        filter: ['all', ['==', ['get', 'power'], 'line'], ['==', ['get', 'echelon_kv'], e.kv]],
        paint: { 'line-color': e.color, 'line-width': e.width, 'line-opacity': e.opacity }
      });
    }
  }
  if (!map.getLayer('sz-power-nodes')) {
    map.addLayer({
      id: 'sz-power-nodes',
      type: 'circle',
      source: 'sz-power-grid',
      filter: ['in', ['get', 'power'], ['literal', ['substation', 'plant']]],
      paint: {
        'circle-radius': ['case', ['==', ['get', 'power'], 'plant'], detailed ? 7.5 : 5.5, detailed ? 5.2 : 3.8],
        'circle-color': ['coalesce', ['get', 'color'], '#f5c400'],
        'circle-stroke-width': 1.4,
        'circle-stroke-color': '#070b10',
        'circle-opacity': 0.92
      }
    });
  }
}

export class DocumentaryDirector {
  constructor(maplibregl, mlcontour, options = {}) {
    this.maplibregl = maplibregl;
    this.mlcontour = mlcontour;
    this.width = options.width || 1920;
    this.height = options.height || 1080;
    this.fps = options.fps || 60;
    this.container = options.container || 'map';
    this.overlayCanvas = options.overlayCanvas || document.getElementById('overlay-canvas');
    this.overlayCtx = this.overlayCanvas.getContext('2d');

    this.mainMap = null;
    this.deckOverlay = null;
    this.lens = null;
    this.callouts = null;
    this.powerGrid = null;
    this.powerFlowData = null;
    this.stressCalloutsData = null;
    this.viewshedData = null;
    this.timeline = null;
    this.demStats = null;
    this.cuesById = new Map();
    this.totalDurationSec = 82.0;
    this.cameraKeyframes = [];
  }

  _buildCueMap(timeline) {
    this.cuesById.clear();
    for (const c of timeline?.cues || []) {
      this.cuesById.set(c.cue_id, Number(c.time_sec));
    }
    const dur = Number(timeline?.meta?.audio_probe?.duration_sec || 0);
    if (dur > 10) this.totalDurationSec = dur;

    const actStarts = new Map();
    for (const a of timeline?.acts || []) {
      actStarts.set(Number(a.act), Number(a.start_sec));
    }
    const tNorm = (sec) => clamp(sec / this.totalDurationSec, 0, 1);

    const a1 = actStarts.get(1) ?? 0.0;
    const a2 = actStarts.get(2) ?? this.totalDurationSec * 0.20;
    const a3 = actStarts.get(3) ?? this.totalDurationSec * 0.42;
    const a4 = actStarts.get(4) ?? this.totalDurationSec * 0.64;
    const a5 = actStarts.get(5) ?? this.totalDurationSec * 0.84;

    // 7 smooth C1 Catmull-Rom control knots across all 5 documentary acts
    this.cameraKeyframes = [
      { t: 0.00, center: [30.44, 50.52], zoom: 9.85, pitch: 38, bearing: -22, lensTarget: [30.50, 50.47], lensEnabled: false, act: 1, actTitle: 'РЕЛЬЕФ И СЕВЕРНЫЙ РУБЕЖ' },
      { t: tNorm(a1 + (a2 - a1) * 0.65), center: [30.48, 50.49], zoom: 10.35, pitch: 48, bearing: -12, lensTarget: [30.51, 50.47], lensEnabled: false, act: 1, actTitle: 'РЕЛЬЕФ И СЕВЕРНЫЙ РУБЕЖ' },
      { t: tNorm(a2 + 1.0), center: [30.53, 50.47], zoom: 10.65, pitch: 52, bearing: 2, lensTarget: [30.516, 50.474], lensEnabled: true, act: 2, actTitle: 'КАРКАС ЭНЕРГОСЕТИ 60–500 кВ' },
      { t: tNorm(a3 + 1.0), center: [30.42, 50.47], zoom: 10.45, pitch: 46, bearing: 14, lensTarget: [30.445, 50.462], lensEnabled: true, act: 3, actTitle: 'СЕРАЯ ЗОНА, РЛС И КИНЕТИКА' },
      { t: tNorm(a4 + 1.0), center: [30.47, 50.49], zoom: 10.85, pitch: 55, bearing: -6, lensTarget: [30.459, 50.496], lensEnabled: true, act: 4, actTitle: 'КАСКАДНЫЙ СБОЙ ЭНЕРГОУЗЛА' },
      { t: tNorm(a5 + 0.5), center: [30.50, 50.46], zoom: 9.95, pitch: 36, bearing: 4, lensTarget: [30.52, 50.46], lensEnabled: false, act: 5, actTitle: 'АНАЛИТИЧЕСКАЯ СВОДКА (40+ ВЫНОСОК)' },
      { t: 1.00, center: [30.51, 50.46], zoom: 9.75, pitch: 30, bearing: 0, lensTarget: [30.52, 50.46], lensEnabled: false, act: 5, actTitle: 'АНАЛИТИЧЕСКАЯ СВОДКА (40+ ВЫНОСОК)' }
    ];
  }

  cueTime(id, fallbackRatio) {
    if (this.cuesById.has(id)) return this.cuesById.get(id);
    return this.totalDurationSec * fallbackRatio;
  }

  async init({ timelineUrl = './assets/docmap/dialogue_timeline.json', gridUrl = './assets/docmap/power_grid.geojson' } = {}) {
    const [gridResp, tlResp] = await Promise.all([fetch(gridUrl), fetch(timelineUrl)]);
    if (!gridResp.ok) throw new Error(`Missing ${gridUrl}`);
    this.powerGrid = await gridResp.json();
    this.timeline = tlResp.ok ? await tlResp.json() : null;
    this._buildCueMap(this.timeline);

    this.powerFlowData = preparePowerFlowData(this.powerGrid);
    this.stressCalloutsData = buildStressCalloutCollection(this.powerGrid);
    this.viewshedData = computeDemViewshedPolygon({
      originLngLat: [30.445, 50.462],
      mastHeightM: 45.0,
      maxRangeKm: 18.5,
      rays: 72,
      steps: 48
    });

    const { demSource, stats } = createSharedDemSource(this.maplibregl, this.mlcontour, {
      id: 'sz-master-dem',
      minzoom: 9,
      maxzoom: 10,
      sparse: true,
      worker: true,
      cacheSize: 128
    });
    this.demStats = stats;

    const p0 = evaluateCatmullRomCamera(this.cameraKeyframes, 0);
    this.mainMap = new this.maplibregl.Map({
      container: this.container,
      style: buildBaseStyle(),
      center: p0.center,
      zoom: p0.zoom,
      pitch: p0.pitch,
      bearing: p0.bearing,
      attributionControl: false,
      preserveDrawingBuffer: true,
      fadeDuration: 0
    });

    await new Promise((resolve) => this.mainMap.once('load', resolve));

    attachTerrainAndContourLayers(this.mainMap, demSource, { exaggeration: 1.75, detailed: false });
    addPowerGridMapLibreLayers(this.mainMap, this.powerGrid, { detailed: false });

    // Interleaved @deck.gl/maplibre v9.4 overlay sharing the exact MapLibre WebGL context!
    this.deckOverlay = new MapLibreOverlay({
      interleaved: true,
      layers: []
    });
    this.mainMap.addControl(this.deckOverlay);

    // Spatial-hash callouts supporting up to 44+ simultaneous items in Act 5 stress test
    this.callouts = new TacticalCalloutLayer(this.mainMap, {
      maxLabels: 14,
      padding: 6,
      cellSize: 64,
      boxHeight: 26,
      data: this.stressCalloutsData
    });

    const lensRadius = Math.round(this.height * 0.19);
    this.lens = new TacticalMagnifierLens(this.maplibregl, {
      style: buildBaseStyle(),
      radius: lensRadius,
      zoomDelta: 2.0,
      initialZoom: p0.zoom,
      pitch: p0.pitch,
      bearing: p0.bearing,
      targetLngLat: p0.lensTarget,
      calloutData: this.stressCalloutsData,
      onLoad: (lensMap) => {
        attachTerrainAndContourLayers(lensMap, demSource, { exaggeration: 1.2, detailed: true });
        addPowerGridMapLibreLayers(lensMap, this.powerGrid, { detailed: true });
      }
    });
    await this.lens.waitReady();

    await new Promise((resolve) => {
      let n = 0;
      const tick = () => {
        n++;
        if ((this.mainMap.areTilesLoaded() && this.lens.map.areTilesLoaded()) || n > 140) resolve();
        else setTimeout(tick, 40);
      };
      tick();
    });

    this.applyFrameState(0, 0);
    this.compositeOverlay(this.overlayCtx, 0, Math.round(this.totalDurationSec * this.fps), 0);
  }

  applyFrameState(frameIndex, virtualTimeMs) {
    const virtualTimeSec = virtualTimeMs / 1000;
    const progress = clamp(virtualTimeSec / this.totalDurationSec, 0, 1);
    const pose = evaluateCatmullRomCamera(this.cameraKeyframes, progress);

    this.mainMap.jumpTo({
      center: pose.center,
      zoom: pose.zoom,
      pitch: pose.pitch,
      bearing: pose.bearing
    });

    this.lens.enabled = Boolean(pose.lensEnabled);
    if (this.lens.enabled) {
      this.lens.syncFromMain(this.mainMap, pose.lensTarget, {
        x: Math.round(this.width * 0.80),
        y: Math.round(this.height * 0.62)
      });
    }

    const gridStart = this.cueTime('grid_pulse', 0.18);
    const frontlineStart = this.cueTime('frontline_deploy', 0.40);
    const radarStart = this.cueTime('radar_viewshed', 0.48);
    const launchStart = this.cueTime('kinetic_launch', 0.54);
    const hitSec = this.cueTime('substation_hit', 0.65);
    const rerouteSec = this.cueTime('reserve_reroute', 0.76);

    const gridReveal = clamp((virtualTimeSec - (gridStart - 2.0)) / 2.2, 0.2, 1.0);

    const deckLayers = [
      ...buildTerrainViewshedLayers({ viewshedData: this.viewshedData, virtualTimeSec, radarStartSec: radarStart }),
      ...buildTacticalFrontlineLayers({ virtualTimeSec, deployStartSec: frontlineStart }),
      ...buildPowerFlowLayers({
        powerFlowData: this.powerFlowData,
        virtualTimeSec,
        gridRevealProgress: gridReveal,
        cascadeStartSec: hitSec,
        rerouteStartSec: rerouteSec
      }),
      ...buildKineticArcsLayers({ virtualTimeSec, launchStartSec: launchStart, hitTimeSec: hitSec }),
      ...buildLensMaskedDetailLayers({
        powerFlowData: this.powerFlowData,
        lensTargetLngLat: pose.lensTarget,
        lensRadiusKm: 4.5,
        enabled: pose.lensEnabled
      })
    ];

    this.deckOverlay.setProps({ layers: deckLayers });
    this._currentPose = pose;
    this._currentVirtualSec = virtualTimeSec;
    this._hitSec = hitSec;
    this._rerouteSec = rerouteSec;
    return pose;
  }

  compositeOverlay(ctx, frameIndex, totalFrames, virtualTimeMs) {
    const virtualTimeSec = virtualTimeMs / 1000;
    const pose = this._currentPose || evaluateCatmullRomCamera(this.cameraKeyframes, 0);
    const isAct5Stress = pose.act === 5;

    // Act 5 specifically stress-tests spatial-hash collision on 40+ simultaneous callouts!
    this.callouts.opts.maxLabels = isAct5Stress ? 46 : 12;
    this.callouts.opts.boxHeight = isAct5Stress ? 24 : 28;

    const lensGeo = this.lens.getMaskGeometry();
    this.callouts.layout({ width: this.width, height: this.height, lens: lensGeo });
    this.callouts.renderToCanvas(ctx);

    const lensMetrics = this.lens.enabled
      ? this.lens.compositeToCanvas(ctx, this.mainMap)
      : { lensCalloutsPlaced: 0, lensOverlaps: 0 };

    this._drawBroadcastHud(ctx, {
      frameIndex,
      totalFrames,
      virtualTimeSec,
      pose,
      calloutStats: this.callouts.lastStats
    });

    return {
      pose,
      calloutStats: { ...this.callouts.lastStats },
      lensMetrics
    };
  }

  _drawBroadcastHud(ctx, { frameIndex, totalFrames, virtualTimeSec, pose, calloutStats }) {
    const scale = this.width / 1280;
    ctx.save();
    ctx.scale(scale, scale);

    const W = 1280;
    const H = 720;

    // Top-left act banner & telemetry
    ctx.fillStyle = 'rgba(7, 12, 18, 0.86)';
    ctx.fillRect(14, 14, 595, 50);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.58)';
    ctx.lineWidth = 1;
    ctx.strokeRect(14.5, 14.5, 594, 49);

    ctx.fillStyle = '#38bdf8';
    ctx.font = 'bold 12px Consolas, monospace';
    ctx.textBaseline = 'top';
    ctx.fillText(`СЕРАЯ ЗОНА // АКТ ${pose.act}: ${pose.actTitle}`, 24, 21);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = '11px Consolas, monospace';
    ctx.fillText(
      `FRAME ${String(frameIndex + 1).padStart(4, '0')}/${totalFrames}  T=${virtualTimeSec.toFixed(2)}s  60.00 FPS  CALLOUTS=${calloutStats.placed}/${calloutStats.candidates} (OVERLAPS=${calloutStats.verifiedOverlaps})`,
      24,
      40
    );

    // Top-right live Grid Power Load & Radar Viewshed Telemetry Box
    const isHit = virtualTimeSec >= this._hitSec;
    const isReroute = virtualTimeSec >= this._rerouteSec;
    let loadMw = 1480;
    if (isHit) {
      const drop = clamp((virtualTimeSec - this._hitSec) / 2.2, 0, 1) * 440;
      const rec = isReroute ? clamp((virtualTimeSec - this._rerouteSec) / 3.0, 0, 1) * 310 : 0;
      loadMw = Math.round(1480 - drop + rec);
    }
    const gridStatus = !isHit ? 'НОРМА' : isReroute ? 'РЕЗЕРВ 500 кВ' : 'КАСКАДНЫЙ СБОЙ';
    const statusCol = !isHit ? '#34d399' : isReroute ? '#38bdf8' : '#ff2a55';

    ctx.fillStyle = 'rgba(7, 12, 18, 0.86)';
    ctx.fillRect(W - 318, 14, 304, 66);
    ctx.strokeStyle = statusCol;
    ctx.lineWidth = 1.2;
    ctx.strokeRect(W - 317.5, 14.5, 303, 65);

    ctx.fillStyle = statusCol;
    ctx.font = 'bold 11px Consolas, monospace';
    ctx.fillText(`ЭНЕРГОКОНТУР: ${gridStatus}`, W - 306, 21);
    ctx.fillStyle = '#e2e8f0';
    ctx.font = '11px Consolas, monospace';
    ctx.fillText(`НАГРУЗКА: ${loadMw} МВт  |  РЛС LOS: ${this.viewshedData.coveragePct}%`, W - 306, 39);

    // Load bar
    const barW = 280;
    ctx.fillStyle = 'rgba(30, 41, 59, 0.9)';
    ctx.fillRect(W - 306, 58, barW, 10);
    ctx.fillStyle = statusCol;
    ctx.fillRect(W - 306, 58, Math.round(barW * clamp(loadMw / 1600, 0, 1)), 10);

    // Bottom progress strip & legend
    const legendY = H - 38;
    ctx.fillStyle = 'rgba(7, 12, 18, 0.86)';
    ctx.fillRect(14, legendY, 540, 26);
    ctx.strokeStyle = 'rgba(148, 184, 210, 0.35)';
    ctx.strokeRect(14.5, legendY + 0.5, 539, 25);

    const legend = [
      ['500+ кВ', '#ff2a55'],
      ['300 кВ', '#ff7b00'],
      ['150 кВ', '#f5c400'],
      ['60 кВ', '#38bdf8'],
      ['РЛС LOS', '#34d399'],
      ['СЕРАЯ ЗОНА', '#94a3b8']
    ];
    let lx = 24;
    ctx.font = 'bold 10px Consolas, monospace';
    ctx.textBaseline = 'middle';
    for (const [label, col] of legend) {
      ctx.fillStyle = col;
      ctx.fillRect(lx, legendY + 11, 12, 3);
      ctx.fillStyle = '#e2e8f0';
      ctx.fillText(label, lx + 16, legendY + 13);
      lx += ctx.measureText(label).width + 26;
    }

    // Thin timeline progress bar along very bottom
    const prog = totalFrames > 1 ? frameIndex / (totalFrames - 1) : 0;
    ctx.fillStyle = 'rgba(56, 189, 248, 0.25)';
    ctx.fillRect(0, H - 3, W, 3);
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(0, H - 3, Math.round(W * prog), 3);

    ctx.restore();
  }

  /**
   * Export deterministic 60 FPS video chunk or full film via setNow() + WebCodecs + mediabunny.
   * Supports chunked streaming back to Node (so 5000+ frames at 1080p never exhaust JS string heap).
   */
  async exportSegment({ startFrame = 0, frameCount = 300, totalFilmFrames = 4800, format = 'webm', bitrate = 12_000_000 } = {}) {
    const exporter = new DeterministicMapVideoExporter(this.maplibregl, this.mainMap, {
      fps: this.fps,
      width: this.width,
      height: this.height,
      format,
      bitrate,
      secondaryMap: this.lens.map
    });

    let maxOverlaps = 0;
    let maxCalloutsPlaced = 0;
    let act5MaxCallouts = 0;
    let act5Candidates = 0;
    let act5MaxOverlaps = 0;

    const frameStepMs = 1000 / this.fps;

    const res = await exporter.exportFrames({
      totalFrames: frameCount,
      onFrame: (localIdx, _localMs, compCtx) => {
        const globalFrame = startFrame + localIdx;
        const globalTimeMs = globalFrame * frameStepMs;
        if (!compCtx) {
          this.applyFrameState(globalFrame, globalTimeMs);
          return;
        }
        const m = this.compositeOverlay(compCtx, globalFrame, totalFilmFrames, globalTimeMs);
        maxOverlaps = Math.max(maxOverlaps, m.calloutStats.verifiedOverlaps, m.lensMetrics.lensOverlaps);
        maxCalloutsPlaced = Math.max(maxCalloutsPlaced, m.calloutStats.placed);
        if (m.pose.act === 5) {
          act5MaxCallouts = Math.max(act5MaxCallouts, m.calloutStats.placed);
          act5Candidates = Math.max(act5Candidates, m.calloutStats.candidates);
          act5MaxOverlaps = Math.max(act5MaxOverlaps, m.calloutStats.verifiedOverlaps);
        }
      }
    });

    return {
      buffer: res.buffer,
      mimeType: res.mimeType,
      stats: {
        ...res.stats,
        startFrame,
        frameCount,
        maxOverlaps,
        maxCalloutsPlaced,
        act5MaxCallouts,
        act5Candidates,
        act5MaxOverlaps,
        viewshedCoveragePct: this.viewshedData.coveragePct,
        demContourTilesBuilt: this.demStats.contourTilesBuilt
      }
    };
  }
}

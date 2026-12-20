// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — 3D Unit Rig Registry (All 26 Units)
// Centralizes realistic muted military faction palettes (BLUE vs RED),
// 4-sector Battleships damage mapping, hierarchical articulated Rig3D lookup,
// and silent local binary .glb asset override support (assets/models/).
// ═══════════════════════════════════════════════════════════════════════════

import { MeshBuilder3D, RigNode3D, UnitRig3D, shadeCol } from './meshBuilder.js?v=223k';
import { registerArmorMeshes3D } from './armorMeshes.js?v=223k';
import { registerUavMeshes3D } from './uavMeshes.js?v=223k';
import { registerInfantryFortMeshes3D } from './infantryFortMeshes.js?v=223k';
import { registerSupportNavalMeshes3D } from './supportNavalMeshes.js?v=223k';
import { loadGlbManifestOverrides } from './gltfLoader.js?v=223k';

export function getUnitPalette3D(faction = 'blue') {
  if (faction === 'blue') {
    // Muted weathered Eastern-Front olive-slate armor paint (WARNO / Broken Arrow realism!)
    return {
      hull: [0.23, 0.27, 0.22],
      hullLight: [0.29, 0.34, 0.28],
      turret: [0.25, 0.30, 0.24],
      era: [0.19, 0.23, 0.18],
      uniform: [0.22, 0.27, 0.21],
      helmet: [0.19, 0.24, 0.19],
      iff: [0.16, 0.56, 0.84],
      accent: [0.26, 0.66, 0.90]
    };
  }
  // Muted weathered Russian 4BO dark protective khaki-olive armor paint
  return {
    hull: [0.26, 0.27, 0.20],
    hullLight: [0.33, 0.34, 0.26],
    turret: [0.28, 0.29, 0.22],
    era: [0.21, 0.22, 0.17],
    uniform: [0.26, 0.25, 0.19],
    helmet: [0.22, 0.21, 0.16],
    iff: [0.76, 0.22, 0.20],
    accent: [0.86, 0.32, 0.26]
  };
}

const _customBuilders = new Map();
const _glbOverrides = new Map();
const _rigCache = new Map();

export function registerUnitRigBuilder(typeId, builderFn) {
  _customBuilders.set(typeId, builderFn);
  for (const k of Array.from(_rigCache.keys())) {
    if (k.startsWith(`${typeId}:`)) _rigCache.delete(k);
  }
}

export function registerGlbUnitOverride(typeId, rig) {
  if (!typeId || !rig) return;
  _glbOverrides.set(typeId, rig);
  for (const k of Array.from(_rigCache.keys())) {
    if (k.startsWith(`${typeId}:`)) _rigCache.delete(k);
  }
}

function buildFallbackBaseRig(typeId, faction) {
  const pal = getUnitPalette3D(faction);
  const hull = new MeshBuilder3D();
  hull.addBeveledBox(0, 0.22, 0, 1.15, 0.26, 0.78, pal.hull, 0.03, { spec: 0.32, heat: 0.42 });
  hull.addBox(0, 0.40, 0, 0.52, 0.18, 0.48, pal.turret, { spec: 0.35, heat: 0.35 });
  hull.addBox(-0.28, 0.36, 0.39, 0.22, 0.06, 0.025, pal.iff, { spec: 0.2, heat: 0.25 });
  hull.addBox(-0.28, 0.36, -0.39, 0.22, 0.06, 0.025, pal.iff, { spec: 0.2, heat: 0.25 });
  const barrel = new MeshBuilder3D();
  barrel.addCylinder(0.45, 0, 0, 0.026, 0.034, 0.92, 'x', 8, shadeCol(pal.turret, 0.85), { spec: 0.55, heat: 0.65 });
  return new UnitRig3D(typeId, [
    new RigNode3D('hull', hull),
    new RigNode3D('barrel', barrel, { parent: 'hull', pivot: [0.18, 0.40, 0], animRole: 'barrel' })
  ]);
}

let _initialized = false;
let _glbProbeStarted = false;

function ensureCatalogInitialized() {
  if (_initialized) return;
  _initialized = true;
  registerArmorMeshes3D();
  registerUavMeshes3D();
  registerInfantryFortMeshes3D();
  registerSupportNavalMeshes3D();
  if (!_glbProbeStarted && typeof window !== 'undefined') {
    _glbProbeStarted = true;
    loadGlbManifestOverrides((typeId, rig) => registerGlbUnitOverride(typeId, rig));
  }
}

export function getUnitRig3D(typeId, faction = 'blue') {
  ensureCatalogInitialized();
  if (_glbOverrides.has(typeId)) {
    return _glbOverrides.get(typeId);
  }
  const key = `${typeId}:${faction}`;
  let rig = _rigCache.get(key);
  if (!rig) {
    const fn = _customBuilders.get(typeId);
    rig = fn ? fn(getUnitPalette3D(faction), faction) : buildFallbackBaseRig(typeId, faction);
    _rigCache.set(key, rig);
  }
  return rig;
}

export function getRegisteredUnitRigCount() {
  ensureCatalogInitialized();
  return _customBuilders.size;
}

// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — 3D Unit Rig Registry (All 26 Units)
// Centralizes faction palettes (BLUE vs RED), 4-sector Battleships damage
// mapping, local scar coordinates, and hierarchical articulated Rig3D lookup.
// Detailed models are composed across armorMeshes, uavMeshes,
// infantryFortMeshes & supportNavalMeshes.
// ═══════════════════════════════════════════════════════════════════════════

import { MeshBuilder3D, RigNode3D, UnitRig3D, shadeCol } from './meshBuilder.js';
import { registerArmorMeshes3D } from './armorMeshes.js';
import { registerUavMeshes3D } from './uavMeshes.js';
import { registerInfantryFortMeshes3D } from './infantryFortMeshes.js';
import { registerSupportNavalMeshes3D } from './supportNavalMeshes.js';

export function getUnitPalette3D(faction = 'blue') {
  if (faction === 'blue') {
    return {
      hull: [0.30, 0.39, 0.31],
      hullLight: [0.40, 0.50, 0.40],
      turret: [0.34, 0.44, 0.35],
      era: [0.24, 0.33, 0.26],
      uniform: [0.27, 0.36, 0.28],
      helmet: [0.24, 0.32, 0.25],
      iff: [0.16, 0.68, 0.98],
      accent: [0.28, 0.78, 1.0]
    };
  }
  return {
    hull: [0.35, 0.36, 0.28],
    hullLight: [0.44, 0.45, 0.36],
    turret: [0.39, 0.40, 0.32],
    era: [0.28, 0.30, 0.24],
    uniform: [0.34, 0.33, 0.25],
    helmet: [0.29, 0.28, 0.22],
    iff: [0.92, 0.25, 0.22],
    accent: [1.0, 0.38, 0.32]
  };
}

const _customBuilders = new Map();
const _rigCache = new Map();

export function registerUnitRigBuilder(typeId, builderFn) {
  _customBuilders.set(typeId, builderFn);
  // Invalidate cached rigs for this typeId
  for (const k of Array.from(_rigCache.keys())) {
    if (k.startsWith(`${typeId}:`)) _rigCache.delete(k);
  }
}

function buildFallbackBaseRig(typeId, faction) {
  const pal = getUnitPalette3D(faction);
  const hull = new MeshBuilder3D();
  hull.addBeveledBox(0, 0.26, 0, 1.05, 0.34, 0.72, pal.hull, 0.04, { spec: 0.32, heat: 0.42 });
  hull.addBox(0, 0.46, 0, 0.48, 0.22, 0.46, pal.turret, { spec: 0.35, heat: 0.35 });
  hull.addBox(-0.28, 0.42, 0.36, 0.24, 0.08, 0.03, pal.iff, { spec: 0.2, heat: 0.25 });
  hull.addBox(-0.28, 0.42, -0.36, 0.24, 0.08, 0.03, pal.iff, { spec: 0.2, heat: 0.25 });
  const barrel = new MeshBuilder3D();
  barrel.addCylinder(0.45, 0, 0, 0.035, 0.045, 0.88, 'x', 8, shadeCol(pal.turret, 0.85), { spec: 0.55, heat: 0.65 });
  return new UnitRig3D(typeId, [
    new RigNode3D('hull', hull),
    new RigNode3D('barrel', barrel, { parent: 'hull', pivot: [0.18, 0.46, 0], animRole: 'barrel' })
  ]);
}

let _initialized = false;
function ensureCatalogInitialized() {
  if (_initialized) return;
  _initialized = true;
  registerArmorMeshes3D();
  registerUavMeshes3D();
  registerInfantryFortMeshes3D();
  registerSupportNavalMeshes3D();
}

export function getUnitRig3D(typeId, faction = 'blue') {
  ensureCatalogInitialized();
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

// Unit builder registry — populated as each unit completes its 3-pass LOD0 cycle
const builders = new Map();

export function registerUnit(id, factoryFn) {
  builders.set(id, factoryFn);
}

export function getUnitBuilder(id) {
  return builders.get(id) || null;
}

export function listRegisteredUnits() {
  return Array.from(builders.keys());
}

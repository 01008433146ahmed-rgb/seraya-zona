import { hasLos } from '../core/map.js?v=83a7cc5e61e8';
import { UNIT_TYPES } from '../core/config.js?v=83a7cc5e61e8';

// The simulation can retain spotted targets for AI planning. Only the view
// that actually launched a scan gets its temporary, turn-local exception.
const scans = new WeakMap();

export function revealSector(state) {
  scans.set(state, state.turn);
}

export function visibleToPlayer(state, unit, x = unit?.x, y = unit?.y) {
  if (!unit || unit.embarkedInId != null) return false;
  const team = state.playerTeam || 'player';
  if (unit.team === team) return true;
  if (state.activeTeam === team && scans.has(state) && scans.get(state) === state.turn && unit.spotted) return true;
  if (unit.concealedFor?.[team] || state.fog?.[team]?.[y]?.[x] !== 0) return false;
  for (const observer of state.units) {
    if (!observer?.alive || observer.hp <= 0 || observer.team !== team || observer.embarkedInId != null) continue;
    const range = observer.vision ?? UNIT_TYPES[observer.typeId]?.vision;
    if (Math.max(Math.abs(x-observer.x), Math.abs(y-observer.y)) > range) continue;
    if (hasLos(state, observer.x, observer.y, x, y)) return true;
  }
  return false;
}

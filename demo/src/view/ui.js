import { isDropCrew } from './engine3d/ballistics3d.js?v=ee37263543a9';
import { bakhmutCrosswalks, isBakhmutBattleShell } from './engine3d/terrain3dMeshes.js?v=ee37263543a9';
// ═══════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 — Tactical Tablet UI Manager (RU / EN Reactive View)
// ═══════════════════════════════════════════════════════════════════════

import { t, DEFAULT_LANG, SUPPORTED_LANGS } from '../i18n.js?v=ee37263543a9';
import { getRosterBlueprintKind, getRosterBlueprintSpriteUrl, getCallsignKeyForType } from './unitBlueprintIcons.js?v=ee37263543a9';
import { getScenarioMaxTurns, hasAnyAvailableAction, canUseSmoke, getSmokeRange, getVictoryProgress, evaluateBattleOutcome, getValidAttackTargets, getEffectiveAttackRange, previewAttack, canExecutePlayerAttack } from '../core/combat.js?v=ee37263543a9';
import { computeCommanderCareer, loadActiveMatch } from './storage.js?v=ee37263543a9';
import { titleDiorama3d } from './titleDiorama3d.js?v=ee37263543a9';
import { titleMenuFx } from './titleMenuFx.js?v=ee37263543a9';
import { getHommHqState, getHqOrderCost, getHqSupplyPerTurn, computeUnitFlaskMetrics, isHommHqAllowedInTact } from '../ui/hommLoopHud.js?v=ee37263543a9';
import {
  buildCenterAbilityBarSpecs,
  isFireSupportCrew,
  shouldSkipSupplyTruckInQueue,
  shouldShowTileInfoCard,
  getUnitCombatRoleBadge,
  getUnitActionPromptKey,
  getAutoBattleDoctrine,
  getEffectiveUnitTact,
  canUnitActInTact,
  canDeferToAmbushTact4,
  computeInitiativeStripModel,
  previewIdleRecovery,
  describeHoldRecoveryForecast,
  getFieldRecoveryVerbKind
} from '../ui/tacticalDirector.js?v=ee37263543a9';
import { getPickupAt, getUnitArtifacts, PICKUP_TYPES } from '../ui/tacticalPickups.js?v=ee37263543a9';
import {
  BattleBriefingGuide,
  computeTurnSequenceState,
  renderTurnSequenceBar
} from '../ui/battleBriefingGuide.js?v=ee37263543a9';
import {
  damageTracker,
  getSectorCatalog,
  drawDamageSilhouetteDiagram,
  NODE_INTACT,
  NODE_DAMAGED,
  NODE_DESTROYED
} from './damageModel.js?v=ee37263543a9';
import {
  GAME_CONSTANTS,
  AI_DIFFICULTIES,
  DEFENSE_PRESETS,
  OPERATION_DIFFICULTY_IDS,
  OPERATION_DIFFICULTIES,
  getOperationDifficulty,
  COMBAT_DIFFICULTY_IDS,
  COMBAT_DIFFICULTIES,
  getCombatDifficulty,
  SECONDARY_OBJECTIVE_IDS,
  SECONDARY_OBJECTIVES,
  getSecondaryObjectiveDef,
  getDefaultSecondaryObjectiveForScenario,
  PHASES,
  FACTIONS,
  CHASSIS,
  CONTROL_LINKS,
  WARHEADS,
  WEATHER,
  TIME_OF_DAY,
  getUnitDrillPips,
  TERRAIN,
  UNIT_STATUSES,
  VETERAN_TRAITS,
  COMMANDER_TRAITS,
  ATTACHMENTS,
  UNIT_TYPES,
  UNIT_LIST,
  HQ_SUPPORT,
  SCENARIOS,
  TUTORIAL_SCENARIOS,
  getUnitType, getAvailableCombatAp, getAvailableMoveAp,
  getScenarioById,
  unitHasThermal
} from '../core/config.js?v=ee37263543a9';
import {
  createInitialState,
  isInBounds,
  getAliveUnits,
  getSelectedUnit,
  getUnitAt,
  getTile,
  getElevation,
  evaluateSecondaryObjective
} from '../core/state.js?v=ee37263543a9';
import { UnitManager } from '../core/units.js?v=ee37263543a9';
import { visibleToPlayer } from './visibility.js?v=ee37263543a9';
import { hasLos, getReachableTiles, getRemainingMoveApBudget } from '../core/map.js?v=ee37263543a9';
import { BAKHMUT_POLYGON_ID, BAKHMUT_POLYGON_SCENARIO } from '../data/bakhmutPolygon.js?v=ee37263543a9';
import { getWeaponActionApCost, canUnitUseWeaponSlot, radioLinkBlocked } from '../ui/tacticalDirector.js?v=ee37263543a9';
import { drawUnitThumbnail } from './renderer.js?v=ee37263543a9';

function formatMoveCombat(lang, unit) {
  return t(lang, 'hud6a.move_combat', {
    move: getAvailableMoveAp(unit), max: unit.maxMoveAp
  });
}

export function getRosterStripClassRank(tid) {
  switch (tid) {
    case 'ass': return 0;
    case 'inf': return 1;
    case 'tnk': return 2;
    case 'apc':
    case 'ifv': return 3;
    case 'atg': return 4;
    case 'eng':
    case 'par': return 5;
    case 'mor': return 6;
    case 'mrl': return 7;
    case 'fpv':
    case 'bmb': return 8;
    case 'fpv_fiber': return 9;
    case 'rec':
    case 'uav':
    case 'hel': return 10;
    case 'ew':
    case 'rer_station': return 11;
    case 'supply_truck': return 12;
    default: return 20;
  }
}

export function getOrderedRosterPlayerUnits(state, { aliveOnly = true } = {}) {
  if (!state || !Array.isArray(state.units)) return [];
  const list = [];
  for (let i = 0; i < state.units.length; i++) {
    const u = state.units[i];
    if (!u || u.team !== 'player' || u.embarkedInId != null) continue;
    if (aliveOnly && (!u.alive || (u.hp ?? 0) <= 0)) continue;
    const def = getUnitType(u.typeId);
    if (def?.staticObj) continue;
    list.push(u);
  }
  list.sort((a, b) => {
    const ra = getRosterStripClassRank(a.typeId);
    const rb = getRosterStripClassRank(b.typeId);
    if (ra !== rb) return ra - rb;
    return (a.uid || 0) - (b.uid || 0);
  });
  return list;
}

/**
 * Stage 2.23d Node 1.2: Strict 3-condition turn-exhausted predicate for alive allied squads.
 * Returns `true` ONLY when an alive allied mobile squad simultaneously satisfies:
 *   a) 0 reachable movement tiles on remaining AP (`reachableMoveTilesCount === 0`);
 *   b) cannot enter `[4] ОБОРОНА` (already defending, insufficient AP, or class does not support defend stance);
 *   c) 0 available combat actions / shots / abilities against real valid targets on remaining AP.
 */
export function isUnitExhaustedForTurn(state, unit, uiState = null) {
  if (!state || !unit || !unit.alive || (unit.hp ?? 0) <= 0 || unit.team !== 'player' || unit.embarkedInId != null) {
    return false;
  }
  const def = getUnitType(unit.typeId);
  if (!def || def.staticObj) return false;
  return Boolean(uiState?.heldUnitIds?.has?.(unit.uid)) || !hasAnyAvailableAction(state, unit);
}

// Demo sub-game menu exposes strictly the 1-click Assault Proving Ground
const ALL_MAIN_SCENARIOS = [BAKHMUT_POLYGON_SCENARIO];
function resolveScenarioById(id) {
  return id === BAKHMUT_POLYGON_ID ? BAKHMUT_POLYGON_SCENARIO : getScenarioById(id);
}

const ASSAULT_SVG = Object.freeze({
  // Multi-layered Dota/Lineage-style inline tactical weapon SVGs (0 external assets, cdnHits = 0)
  mg: '<svg class="ass-pubg-ico" viewBox="0 0 56 26" fill="none" aria-hidden="true"><path d="M4 14.5l6-2.5h4.5l2.5-3h15.5l2.2 1.8h12.8l2 1.2-2 1.5H36.5l-2 2.2H20l-2.5 5.2h-4.2l1.8-5.2H6.5L4 17z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><rect x="22" y="15.7" width="7.2" height="6.8" rx="1.1" fill="#c8d2dc" fill-opacity="0.34" stroke="currentColor" stroke-width="1.35"/><path d="M23.8 17.6h3.6M23.8 19.8h3.6" stroke="#d8dfe6" stroke-width="1.1" stroke-linecap="round"/><path d="M25.5 9V6.2h5.2V9M36.5 13.5l3.6 7.8M38.5 13.5l-2.6 7.8M49.5 11.4v3.2" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/><path d="M18 11.2h12.5" stroke="#ffffff" stroke-opacity="0.45" stroke-width="1" stroke-linecap="round"/></svg>',
  grenade: '<svg class="ass-pubg-ico" viewBox="0 0 56 26" fill="none" aria-hidden="true"><rect x="21" y="8" width="14" height="15" rx="6.2" fill="#10b981" fill-opacity="0.26" stroke="currentColor" stroke-width="1.55"/><path d="M25 8V4.2h6V8" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.4"/><path d="M31 5h4.5c2 0 3.5 1.5 3.5 3.6v4.6l-2.2 1.8" stroke="currentColor" stroke-width="1.55" stroke-linecap="round" stroke-linejoin="round"/><circle cx="19.5" cy="5.8" r="2.3" stroke="#d8dfe6" stroke-width="1.4"/><path d="M21.8 12.2h12.4M21.8 16.5h12.4M25.5 8.5v14M30.5 8.5v14" stroke="currentColor" stroke-opacity="0.72" stroke-width="1.15"/><path d="M24.2 10.6v8.5" stroke="#ffffff" stroke-opacity="0.38" stroke-width="1.1" stroke-linecap="round"/></svg>',
  smoke: '<svg class="ass-pubg-ico" viewBox="0 0 56 26" fill="none" aria-hidden="true"><rect x="19" y="10" width="11" height="13.5" rx="2" fill="#94a3b8" fill-opacity="0.28" stroke="currentColor" stroke-width="1.5"/><path d="M19.5 14h10M19.5 19h10" stroke="#e2e8f0" stroke-width="1.25"/><path d="M22.2 10V7.2h4.6V10" stroke="currentColor" stroke-width="1.35"/><circle cx="17.2" cy="8.4" r="1.8" stroke="#d8dfe6" stroke-width="1.3"/><path d="M28 7.5c2-3.2 6-3.8 8.8-1.8 2.8-1.2 6.4.4 6.8 3.2 2.4.8 3.2 3.6 1.2 5.4-1.6 1.5-4.8 1.2-6.4-.4-1.8 1.2-4.6.8-6-1" fill="#cbd5e1" fill-opacity="0.22" stroke="#e2e8f0" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  rpg: '<svg class="ass-pubg-ico" viewBox="0 0 56 26" fill="none" aria-hidden="true"><path d="M2.5 8.5l4.2 3v3l-4.2 3z" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/><rect x="6.7" y="11" width="30.3" height="4" rx="0.8" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.5"/><rect x="15.5" y="10.2" width="11" height="5.6" rx="1.2" fill="#8a949e" fill-opacity="0.34" stroke="currentColor" stroke-width="1.25"/><path d="M37 11.4l5.2-2.6 11.3 4.2-11.3 4.2-5.2-2.6z" fill="#c8d2dc" fill-opacity="0.38" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M16.5 15.8l-1.4 6.2M26.5 15.8l-1.8 6.2M21 10.2V6.8h4.5v3.4" stroke="currentColor" stroke-width="1.45" stroke-linecap="round"/><path d="M41.5 11.6l7.5 1.4" stroke="#ffedd5" stroke-width="1.1" stroke-linecap="round"/></svg>',
  knife: '<svg class="ass-pubg-ico" viewBox="0 0 56 26" fill="none" aria-hidden="true"><rect x="6" y="11.2" width="12.5" height="4.4" rx="1.6" fill="#7f1d1d" fill-opacity="0.46" stroke="currentColor" stroke-width="1.45"/><path d="M9.5 11.5v3.8M13 11.5v3.8M18.8 9v8.8" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/><path d="M19.2 10.8h18.5c5.2 0 9.6 2 11.8 3.6-2.8 2-7.2 2.8-13.2 2.8H19.2z" fill="#e2e8f0" fill-opacity="0.28" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M22 13h16.5" stroke="#ffffff" stroke-opacity="0.55" stroke-width="1.1" stroke-linecap="round"/><path d="M34 3.5l6.5 19" stroke="#f87171" stroke-width="1.6" stroke-dasharray="2.6 2.2" stroke-linecap="round"/><path d="M36.5 9.2l4.8-2.4M38.5 15.5l4.4 2.2" stroke="#d8dfe6" stroke-width="1.3" stroke-linecap="round"/></svg>',
  manpads: '<svg class="ass-pubg-ico" viewBox="0 0 56 26" fill="none" aria-hidden="true"><rect x="5" y="10.2" width="38" height="5.6" rx="1.4" fill="#38bdf8" fill-opacity="0.22" stroke="currentColor" stroke-width="1.5"/><path d="M43 9.4h4.5c2.2 0 4 1.6 4 3.6s-1.8 3.6-4 3.6H43z" fill="#38bdf8" fill-opacity="0.38" stroke="currentColor" stroke-width="1.45"/><path d="M14 15.8v5.4h5v-5.4M27.5 15.8l2 5.4M24 10.2V6.4h6.5v3.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/><circle cx="47.2" cy="13" r="1.4" fill="#bae6fd"/><path d="M11 12.6h27" stroke="#ffffff" stroke-opacity="0.4" stroke-width="1" stroke-linecap="round"/></svg>',
  cannon: '<svg class="ass-pubg-ico" viewBox="0 0 56 26" fill="none" aria-hidden="true"><rect x="4.5" y="15.2" width="28" height="7" rx="3.4" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.5"/><path d="M10.5 15.2l3.8-6.4h12.8l3.2 6.4z" fill="#c8d2dc" fill-opacity="0.24" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M27.5 10.6h24v2.6h-24" fill="currentColor" fill-opacity="0.28" stroke="currentColor" stroke-width="1.45"/><rect x="37" y="9.8" width="5.5" height="4.2" rx="1" fill="currentColor" fill-opacity="0.38" stroke="currentColor" stroke-width="1.2"/><circle cx="10" cy="18.7" r="1.6" fill="currentColor"/><circle cx="15.8" cy="18.7" r="1.6" fill="currentColor"/><circle cx="21.6" cy="18.7" r="1.6" fill="currentColor"/><circle cx="27.4" cy="18.7" r="1.6" fill="currentColor"/></svg>',
  autocannon: '<svg class="ass-pubg-ico" viewBox="0 0 56 26" fill="none" aria-hidden="true"><path d="M5 15.5h26.5l3.5 4H8.5z" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><circle cx="11.5" cy="20.6" r="2.2" fill="currentColor" fill-opacity="0.28" stroke="currentColor" stroke-width="1.35"/><circle cx="19.5" cy="20.6" r="2.2" fill="currentColor" fill-opacity="0.28" stroke="currentColor" stroke-width="1.35"/><circle cx="27.5" cy="20.6" r="2.2" fill="currentColor" fill-opacity="0.28" stroke="currentColor" stroke-width="1.35"/><path d="M13 15.5l2.6-6.2h9.4l2.4 6.2z" fill="#38bdf8" fill-opacity="0.22" stroke="currentColor" stroke-width="1.45"/><path d="M25 11.4h23.5M25 13.4h14.5" stroke="currentColor" stroke-width="1.55" stroke-linecap="round"/><path d="M47 9.4l5.5 2-5.5 2" stroke="#d8dfe6" stroke-width="1.45" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  disembark: '<svg class="ass-pubg-ico" viewBox="0 0 56 26" fill="none" aria-hidden="true"><rect x="5" y="7.5" width="19" height="11.5" rx="2.2" fill="currentColor" fill-opacity="0.22" stroke="currentColor" stroke-width="1.5"/><path d="M24 13.2h22M40 8.5l6.5 4.7-6.5 4.7" stroke="#34d399" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="10.5" cy="20.8" r="2" stroke="currentColor" stroke-width="1.35"/><circle cx="19" cy="20.8" r="2" stroke="currentColor" stroke-width="1.35"/><path d="M9.5 11h9v4.5h-9z" fill="#ffffff" fill-opacity="0.16"/></svg>',
  fpv_strike: '<svg class="ass-pubg-ico" viewBox="0 0 56 26" fill="none" aria-hidden="true"><path d="M14 7.5l10 4.5M42 7.5l-10 4.5M14 18.5l10-4.5M42 18.5l-10-4.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><rect x="22" y="9.2" width="12" height="7.6" rx="2.2" fill="#8a949e" fill-opacity="0.34" stroke="currentColor" stroke-width="1.5"/><circle cx="28" cy="13" r="1.8" fill="#d8dfe6"/><ellipse cx="13" cy="6.8" rx="6" ry="1.8" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.3"/><ellipse cx="43" cy="6.8" rx="6" ry="1.8" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.3"/><ellipse cx="13" cy="19.2" rx="6" ry="1.8" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.3"/><ellipse cx="43" cy="19.2" rx="6" ry="1.8" fill="currentColor" fill-opacity="0.18" stroke="currentColor" stroke-width="1.3"/></svg>',
  fpv_fiber: '<svg class="ass-pubg-ico" viewBox="0 0 56 26" fill="none" aria-hidden="true"><path d="M15 6.8l9.5 4.2M41 6.8l-9.5 4.2M15 16.5l9.5-3.8M41 16.5l-9.5-3.8" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><rect x="22.5" y="8.2" width="11" height="6.8" rx="2" fill="#38bdf8" fill-opacity="0.32" stroke="currentColor" stroke-width="1.5"/><rect x="24.5" y="15.2" width="7" height="4.2" rx="1.2" fill="#c8d2dc" fill-opacity="0.40" stroke="currentColor" stroke-width="1.25"/><path d="M28 19.4c0 3.2 6.5 4 12.5 2.4 4.2-1.1 7.2-1.4 10.5 0.4" stroke="#38bdf8" stroke-width="1.5" stroke-dasharray="3 2" stroke-linecap="round"/><ellipse cx="14" cy="6.2" rx="5.5" ry="1.6" stroke="currentColor" stroke-width="1.25"/><ellipse cx="42" cy="6.2" rx="5.5" ry="1.6" stroke="currentColor" stroke-width="1.25"/><ellipse cx="14" cy="17.2" rx="5.5" ry="1.6" stroke="currentColor" stroke-width="1.25"/><ellipse cx="42" cy="17.2" rx="5.5" ry="1.6" stroke="currentColor" stroke-width="1.25"/></svg>',
  shield: '<svg class="ass-pubg-ico" viewBox="0 0 56 26" fill="none" aria-hidden="true"><path d="M28 3.2l11 3.8v6.2c0 5.4-4.5 8.6-11 9.8-6.5-1.2-11-4.4-11-9.8V7l11-3.8z" fill="#38bdf8" fill-opacity="0.22" stroke="currentColor" stroke-width="1.55" stroke-linejoin="round"/><path d="M28 5.6l8.2 2.8v4.6c0 4-3.3 6.5-8.2 7.5-4.9-1-8.2-3.5-8.2-7.5V8.4L28 5.6z" stroke="#ffffff" stroke-opacity="0.34" stroke-width="1"/><path d="M28 8v9.5M23.2 12.8h9.6" stroke="#bae6fd" stroke-width="1.75" stroke-linecap="round"/></svg>',
  entrench: '<svg class="ass-pubg-ico" viewBox="0 0 56 26" fill="none" aria-hidden="true"><path d="M6 20.5h44" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/><path d="M12 20.5l4.8-9.5h22.4l4.8 9.5z" fill="#8a949e" fill-opacity="0.26" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/><path d="M21 15.5h14M28 4.2v6.6" stroke="#d8dfe6" stroke-width="1.6" stroke-linecap="round"/></svg>',
  overwatch: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><circle cx="12" cy="11" r="2.5"/></svg>',
  spotter: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/><line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/><line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="11" cy="11" r="7"/><line x1="21" y1="21" x2="16.65" y2="16.65"/></svg>',
  defend: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 3l8 3v6c0 4.6-3.4 7.8-8 9-4.6-1.2-8-4.4-8-9V6l8-3z"/><path d="M9 12l2 2 4-4"/></svg>',
  nextSquad: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polyline points="9 6 15 12 9 18"/><polyline points="15 6 21 12 15 18"/><line x1="3" y1="12" x2="14" y2="12"/></svg>',
  orbitReset: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="5"/><line x1="12" y1="2" x2="12" y2="6"/><line x1="12" y1="18" x2="12" y2="22"/><line x1="2" y1="12" x2="6" y2="12"/><line x1="18" y1="12" x2="22" y2="12"/></svg>',
  endTurn: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="5 5 14 12 5 19 5 5"/><line x1="18" y1="5" x2="18" y2="19"/></svg>',
  fireSupport: '<svg class="squad-hq-ico" viewBox="0 0 24 24" fill="none" aria-hidden="true"><circle cx="12" cy="12" r="8.5" stroke="currentColor" stroke-width="1.6" stroke-dasharray="3 2"/><path d="M12 2.5v4M12 17.5v4M2.5 12h4M17.5 12h4" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/><path d="M15.8 6.8l-5.2 5.2-2.2 4.2 4.2-2.2 5.2-5.2c.7-.7.7-1.6 0-2.2-.6-.6-1.5-.6-2 .2z" fill="#c8d2dc" fill-opacity="0.45" stroke="currentColor" stroke-width="1.45" stroke-linejoin="round"/></svg>',
  hpIco: '<svg class="sq-bl-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6.3 2.5h3.4v3.8h3.8v3.4H9.7v3.8H6.3V9.7H2.5V6.3h3.8V2.5z" fill="#4ade80" fill-opacity="0.34" stroke="#4ade80" stroke-width="1.25" stroke-linejoin="round"/></svg>',
  apIco: '<svg class="sq-bl-ico" viewBox="0 0 16 16" fill="none" aria-hidden="true"><polygon points="9.2,1.5 3.6,8.8 7.8,8.8 6.8,14.5 12.4,7.2 8.2,7.2" fill="#c8d2dc" fill-opacity="0.38" stroke="#d8dfe6" stroke-width="1.2" stroke-linejoin="round"/></svg>',
  allyArrow: '<svg class="sq-ally-arrow" viewBox="0 0 14 14" width="11" height="11" fill="none" aria-hidden="true"><polygon points="7,1.4 11.4,11.6 7,9.2 2.6,11.6" fill="currentColor"/></svg>',
  dockSmoke: '<svg class="ass-ico-svg" viewBox="0 0 20 20" width="15" height="15" fill="none" aria-hidden="true"><rect x="3.5" y="9.5" width="5.2" height="7.4" rx="1.2" fill="#94a3b8" fill-opacity="0.30" stroke="currentColor" stroke-width="1.35"/><path d="M5 9.5V7.5h2.2v2" stroke="currentColor" stroke-width="1.25"/><path d="M8.6 8.2c.9-2.2 3.2-3 5.2-1.8 1.6-.6 3.5.5 3.6 2.2 1.2.6 1.4 2.4.1 3.4-1.1.9-3.1.8-4.2-.2-1.2.8-3 .5-3.9-.6" fill="#cbd5e1" fill-opacity="0.28" stroke="#e2e8f0" stroke-width="1.3" stroke-linecap="round" stroke-linejoin="round"/></svg>'
});

const POI_BEAM_SVG = Object.freeze({
  ammo: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true"><path d="M4.5 13V7.2L6 3.5l1.5 3.7V13H4.5zM9.2 13V7.2l1.5-3.7 1.5 3.7V13H9.2z" fill="currentColor" fill-opacity="0.28" stroke="currentColor" stroke-width="1.3" stroke-linejoin="round"/><line x1="3.5" y1="10.2" x2="13" y2="10.2" stroke="currentColor" stroke-width="1.1"/></svg>',
  medkit: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true"><path d="M6.5 2.5h3v4h4v3h-4v4h-3v-4h-4v-3h4v-4z" fill="currentColor" fill-opacity="0.30" stroke="currentColor" stroke-width="1.25" stroke-linejoin="round"/></svg>',
  intel: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true"><polygon points="8,1.8 14.2,8 8,14.2 1.8,8" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.35"/><circle cx="8" cy="8" r="2" fill="currentColor"/></svg>',
  sigint: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true"><circle cx="8" cy="11.5" r="1.4" fill="currentColor"/><path d="M5.2 8.8a4 4 0 0 1 5.6 0M3 6.5a7 7 0 0 1 10 0" stroke="currentColor" stroke-width="1.35" stroke-linecap="round"/></svg>',
  supply: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true"><rect x="2.2" y="4.2" width="11.6" height="8.6" rx="1.4" fill="currentColor" fill-opacity="0.24" stroke="currentColor" stroke-width="1.3"/><path d="M2.2 7.5h11.6M6.2 4.2V2.6h3.6v1.6" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"/></svg>',
  objective: '<svg viewBox="0 0 16 16" width="12" height="12" fill="none" aria-hidden="true"><circle cx="8" cy="8" r="5.2" stroke="currentColor" stroke-width="1.35"/><circle cx="8" cy="8" r="1.7" fill="currentColor"/><path d="M8 1.2v2.4M8 12.4v2.4M1.2 8h2.4M12.4 8h2.4" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg>'
});
import {
  GLOSSARY_TERM_IDS,
  getGlossaryEntry,
  buildMatchupHtml,
  drawCheatSheetCanvas
} from './glossary.js?v=ee37263543a9';
import {
  getVeteranRosterSummary,
  getAchievementsOverview
} from './metaProgression.js?v=ee37263543a9';

const UNIT_CATEGORIES = [
  'all',
  'infantry',
  'recon',
  'drone',
  'armor',
  'artillery',
  'support',
  'air',
  'naval',
  'strike',
  'fortification'
];

export class UIManager {
  constructor() {
    this.lang = DEFAULT_LANG;
    this.muted = false;
    this.beginnerMode = true;
    this.progress = { completed: {} };
    this.handlers = {};
    this.selectedScenarioId = SCENARIOS[0]?.id || 'kyiv_highway_2022';
    this.briefDifficulty = 'medium';
    this.briefOperationDifficulty = 'advantage';
    this.briefCombatDifficulty = this._loadSavedCombatDifficulty();
    this.briefSecondaryObjective = null;
    this._achToastQueue = [];
    this._achToastTimer = null;
    this.briefDefensePreset = 'auto';
    this.briefWeather = SCENARIOS[0]?.defaultWeather || 'mud_thaw';
    this.briefFaction = SCENARIOS[0]?.playerFaction || 'blue';
    this.armyFilterCategory = 'all';
    this.armyFilterRole = null;
    this.armySelection = {};
    this.activeArmyPreset = 'balanced';
    this.titleTab = 'campaign';
    this._activeIntelContact = null;
    this.briefAttachments = { k9_dog: 1, thermal_optics: 0, trench_ew: 0 };
    this._cmdScratchState = null;
    this.commanderPool = [];
    this.selectedCommanderId = null;
    this.cmdRerollMax = 5;
    this.cmdRerollsLeft = 5;
    this._lastBriefSessionScenario = null;
    this.lastState = null;
    this.lastUiState = null;
    this._ttxOpen = false;

    this._announceTimer = null;
    this._summaryTimer = null;
    this._clickToastTimer = null;
    this._armyToastTimer = null;
    this._armyPulseTimer = null;
    this._armyFlashTimer = null;
    this._titleAnimId = null;
    this._titleParticles = [];
    this._domBound = false;
    this.battleGuide = new BattleBriefingGuide({
      onClickSound: () => this.handlers.onUiClick?.(),
      onClose: () => this.handlers.onBattleGuideClosed?.()
    });
  }

  showBattleGuide() {
    // Stage 2.47 (?v=247a): Legacy tutorial/commander-guide overlay permanently disabled.
    return false;
  }

  hideBattleGuide(silent = false) {
    return silent ? this.battleGuide.closeSilent() : this.battleGuide.close();
  }

  /**
   * Stage 3 Overlay Isolation: unconditionally dismisses every transient HUD popover,
   * Commander Tablet, 4-step turn sequence bar, Vanguard/Supply quick buttons, and drawers
   * on screen transitions (Main Menu, 3D Hangar, Cinema Demo, Victory/Defeat).
   */
  hideAllTransientOverlays(keepTurnBanner = false) {
    this.battleGuide?.closeSilent();
    this._el('turn-sequence-bar')?.classList.add('hidden');
    this._el('turn-rhythm-bar')?.classList.add('hidden');
    const gfxPopMenu = this._el('gfx-popover-menu');
    const gfxPopBtn = this._el('btn-gfx-popover');
    if (gfxPopMenu) gfxPopMenu.classList.add('hidden');
    if (gfxPopBtn) gfxPopBtn.setAttribute('aria-expanded', 'false');
    this._el('cmd-more-panel')?.classList.remove('open');
    this._el('btn-deploy-vanguard')?.classList.add('hidden');
    this._el('btn-supply-follow')?.classList.add('hidden');
    this._el('center-ability-bar')?.classList.add('hidden');
    const cBar = this._el('center-ability-bar');
    if (cBar) cBar.innerHTML = '';
    const rBanner = this._el('radio-comms-banner');
    if (rBanner) rBanner.classList.add('hidden');
    if (this._praiseTimer) {
      clearTimeout(this._praiseTimer);
      this._praiseTimer = null;
    }
    const pToast = this._el('praise-toast');
    if (pToast) {
      pToast.classList.add('hidden');
      pToast.style.display = '';
    }
    this._el('guide-banner')?.classList.add('hidden');
    this._el('mode-banner')?.classList.add('hidden');
    if (!keepTurnBanner) this._clearTurnPhaseBanner(true);
    this._el('missions-drawer')?.classList.add('hidden');
    this._el('training-drawer')?.classList.add('hidden');
    this._el('menu-mode-missions')?.classList.remove('is-open');
    this._el('hero-start-tut1-btn')?.classList.remove('is-open');
    this.hideIntelPopover();
    this.hideClickFeedback();
    this.updateHoverWarning(0, 0, '');
    this._hideGlossTooltip();
  }

  isBattleGuideOpen() {
    return this.battleGuide.isOpen();
  }

  handleBattleGuideKeyDown(e) {
    return this.battleGuide.handleKeyDown(e);
  }

  bindHandlers(handlers = {}) {
    this.handlers = handlers;
    if (!this._domBound) {
      this._bindDomEvents();
      this._domBound = true;
    }
    this.renderTitleScreen();
  }

  setLanguage(lang) {
    if (!SUPPORTED_LANGS.includes(lang)) return;
    this.lang = lang;
    if (typeof document !== 'undefined') {
      document.title = `${t(lang, 'app.title')} — ${t(lang, 'menu.unified_subtitle')}`;
    }
    if (this.lastState) {
      this.lastState.lang = lang;
    }
    // Clear transient language-specific toasts so toggling RU <-> EN never leaves stale mixed-language pills!
    this._el('praise-toast')?.classList.add('hidden');
    this._el('radio-comms-banner')?.classList.add('hidden');
    this._el('hq-radio-dispatch')?.classList.add('hidden');
    this.refreshAllVisibleScreens();
  }

  setMuted(muted) {
    this.muted = !!muted;
    if (this.muted) this.audioMode = 'off';
    else if (this.audioMode === 'off' || !this.audioMode) this.audioMode = 'all';
    this._updateAudioButtons();
  }

  setAudioMode(mode) {
    const valid = mode === 'combat_only' || mode === 'off' ? mode : 'all';
    this.audioMode = valid;
    this.muted = valid === 'off';
    this._updateAudioButtons();
  }

  setBeginnerMode(enabled) {
    this.beginnerMode = enabled !== false;
    const gs = this._el('game-screen');
    if (gs) gs.classList.toggle('simple-ui', this.beginnerMode);
    this._el('cmd-more-panel')?.classList.remove('open');
    this.refreshAllVisibleScreens();
  }

  /**
   * Single-banner screen coordinator: guarantees AT MOST ONE screen-level toast/radio banner
   * is visible at any moment (mutually replaces `#praise-toast`, `#click-feedback-toast`,
   * `#hq-radio-dispatch`, `#radio-comms-banner`, and `#hover-warn-pill` — zero stacked banners!).
   */
  dismissCompetingBanners(keepId = null) {
    if (keepId !== 'praise-toast') {
      if (this._praiseTimer) {
        clearTimeout(this._praiseTimer);
        this._praiseTimer = null;
      }
      const pEl = this._el('praise-toast');
      if (pEl) pEl.classList.add('hidden');
    }
    if (keepId !== 'hover-warn-pill') {
      const hp = this._el('hover-warn-pill');
      if (hp && !hp.classList.contains('hidden')) {
        hp.classList.add('hidden');
        this._hoverPillLastSig = 'hidden';
        if (this._hoverPillState) this._hoverPillState.visible = false;
      }
    }
    if (keepId !== 'click-feedback-toast') {
      if (this._clickToastTimer) {
        clearTimeout(this._clickToastTimer);
        this._clickToastTimer = null;
      }
      const cEl = this._el('click-feedback-toast');
      if (cEl) cEl.classList.add('hidden');
    }
    if (keepId !== 'hq-radio-dispatch') {
      const hEl = this._el('hq-radio-dispatch');
      if (hEl) hEl.classList.add('hidden');
    }
    if (keepId !== 'radio-comms-banner') {
      const rEl = this._el('radio-comms-banner');
      if (rEl) {
        rEl.classList.add('hidden');
        rEl.classList.remove('radio-lost', 'radio-crit', 'radio-vet');
      }
    }
    if (keepId !== 'hover-warn-pill') {
      this._el('hover-warn-pill')?.classList.add('hidden');
    }
  }

  /**
   * Diagnostic list of currently visible screen-level banners/toasts (must stay <= 1!).
   */
  getActiveBannerIds() {
    const ids = ['praise-toast', 'click-feedback-toast', 'hq-radio-dispatch', 'radio-comms-banner'];
    const active = [];
    for (let i = 0; i < ids.length; i++) {
      const el = this._el(ids[i]);
      if (el && !el.classList.contains('hidden')) active.push(ids[i]);
    }
    return active;
  }

  _isBlockedSpamToastText(text) {
    if (!text) return false;
    return /выполнил\s+задачу|already\s+(?:acted|completed|finished|spent)|включена\s+рэб|купол\s+рэб|ew\s+(?:dome|active|enabled|on)|радиус\s+\d+\s*кл|нажмите\s+на\s+юнита\s+в\s+здании|click\s+(?:the\s+)?unit\s+in\s+(?:the\s+)?building|unit\s+in\s+building/i.test(String(text));
  }

  /**
   * Stage 4: Warm human encouragement toast after successful actions in Simple UI mode!
   */
  showPraiseToast(text, icon = '✨') {
    const el = this._el('praise-toast');
    const icoEl = this._el('praise-ico');
    const txtEl = this._el('praise-txt');
    if (!el || !txtEl || !text || this._isBlockedSpamToastText(text)) return;
    this.dismissCompetingBanners('praise-toast');
    if (icoEl) icoEl.textContent = icon;
    txtEl.textContent = text;
    el.dataset.lastPraise = text;
    el.style.display = '';
    el.classList.remove('hidden');
    el.style.opacity = '1';
    if (this._praiseTimer) clearTimeout(this._praiseTimer);
    this._praiseTimer = setTimeout(() => {
      el.classList.add('hidden');
      el.style.display = '';
      this._praiseTimer = null;
    }, 1850);
  }

  setProgress(profile) {
    this.progress = profile && typeof profile === 'object' ? profile : { completed: {} };
    if (!this._isHidden('title-screen')) {
      this.renderTitleScreen();
    }
  }

  isCheatSheetOpen() {
    return !this._isHidden('cheatsheet-modal');
  }

  showCheatSheet() {
    this.renderCheatSheet();
    const modal = this._el('cheatsheet-modal');
    if (modal) {
      modal.classList.remove('hidden');
      const box = modal.querySelector('.cheat-box');
      if (box) box.scrollTop = 0;
    }
  }

  hideCheatSheet() {
    this._el('cheatsheet-modal')?.classList.add('hidden');
    this._hideGlossTooltip();
  }

  isCareerOpen() {
    return !this._isHidden('career-modal');
  }

  showCareerProfile() {
    this.renderCareerProfile();
    this._el('career-modal')?.classList.remove('hidden');
  }

  hideCareerProfile() {
    this._el('career-modal')?.classList.add('hidden');
  }

  renderCareerProfile() {
    const lang = this.lang;
    const career = computeCommanderCareer(this.progress);
    const set = (id, txt) => {
      const el = this._el(id);
      if (el) el.textContent = txt;
    };
    set('cr-title', t(lang, 'career.title'));
    set('cr-sub', t(lang, 'career.subtitle'));
    set('cr-crest', career.rank.badge);
    set('cr-rank-name', t(lang, career.rank.key));
    set('cr-medals-title', t(lang, 'career.medals_title'));
    set('cr-open-hangar-btn', t(lang, 'hangar.open_btn'));
    set('cr-open-puzzles-btn', t(lang, 'pz.open_btn'));
    set('cr-close-btn', t(lang, 'career.close'));

    const nextEl = this._el('cr-rank-next');
    const fillEl = this._el('cr-bar-fill');
    if (career.nextRank) {
      if (nextEl) {
        nextEl.textContent = t(lang, 'career.next_rank', {
          next: t(lang, career.nextRank.key),
          cur: career.points,
          need: career.nextRank.minPts
        });
      }
      const span = Math.max(1, career.nextRank.minPts - career.rank.minPts);
      const pct = Math.min(100, Math.max(6, Math.round(((career.points - career.rank.minPts) / span) * 100)));
      if (fillEl) fillEl.style.width = `${pct}%`;
    } else {
      if (nextEl) nextEl.textContent = t(lang, 'career.max_rank', { pts: career.points });
      if (fillEl) fillEl.style.width = '100%';
    }

    const kpiGrid = this._el('cr-kpi-grid');
    if (kpiGrid) {
      kpiGrid.innerHTML = `
        <div class="cr-kpi"><div class="cr-kpi-val">${career.totalStars} ★</div><div class="cr-kpi-lbl">${t(lang, 'career.kpi_stars')}</div></div>
        <div class="cr-kpi"><div class="cr-kpi-val">${career.puzzleCount}/8</div><div class="cr-kpi-lbl">${t(lang, 'career.kpi_puzzles')}</div></div>
        <div class="cr-kpi"><div class="cr-kpi-val">${career.hangarCount}/26</div><div class="cr-kpi-lbl">${t(lang, 'career.kpi_hangar')}</div></div>
        <div class="cr-kpi"><div class="cr-kpi-val">${career.ewKills}</div><div class="cr-kpi-lbl">${t(lang, 'career.kpi_ew')}</div></div>
      `;
    }

    const mGrid = this._el('cr-medals-grid');
    if (mGrid) {
      mGrid.innerHTML = career.medals.map((m) => `
        <div class="cr-medal${m.unlocked ? ' unlocked' : ''}" data-medal-id="${m.id}">
          <div class="cr-m-icon">${m.icon}</div>
          <div class="cr-m-body">
            <div class="cr-m-top">
              <strong>${t(lang, m.titleKey)}</strong>
              <span class="cr-m-badge">${t(lang, m.unlocked ? 'career.unlocked' : 'career.locked')}</span>
            </div>
            <div class="cr-m-desc">${t(lang, m.descKey)}</div>
          </div>
        </div>
      `).join('');
    }
  }

  renderCheatSheet() {
    const lang = this.lang;
    const set = (id, key) => {
      const el = this._el(id);
      if (el) el.textContent = t(lang, key);
    };
    set('cheat-title', 'cheat.title');
    set('cheat-sub', 'cheat.sub');
    set('cheat-c1-title', 'cheat.c1_title');
    set('cheat-c1-body', 'cheat.c1_body');
    set('cheat-c2-title', 'cheat.c2_title');
    set('cheat-c2-body', 'cheat.c2_body');
    set('cheat-c3-title', 'cheat.c3_title');
    set('cheat-c3-body', 'cheat.c3_body');
    set('cheat-c4-title', 'cheat.c4_title');
    set('cheat-c4-body', 'cheat.c4_body');
    set('cheat-gloss-title', 'cheat.gloss_title');
    set('cheat-gloss-sub', 'cheat.gloss_sub');
    set('cheat-close-btn', 'cheat.close');

    drawCheatSheetCanvas(this._el('cheat-cv-1'), 'turn_flow', lang);
    drawCheatSheetCanvas(this._el('cheat-cv-2'), 'modern_triangle', lang);
    drawCheatSheetCanvas(this._el('cheat-cv-3'), 'supply_truck', lang);
    drawCheatSheetCanvas(this._el('cheat-cv-4'), 'buildings_cover', lang);

    const grid = this._el('cheat-gloss-grid');
    if (grid) {
      grid.innerHTML = GLOSSARY_TERM_IDS.map((id) => {
        const entry = getGlossaryEntry(id, lang);
        if (!entry) return '';
        return `
          <div class="cg-item">
            <span class="cg-badge">${entry.label}</span>
            <div class="cg-txt">
              <div class="cg-name">${entry.title}</div>
              <div class="cg-desc">${entry.desc}</div>
            </div>
          </div>`;
      }).join('');
    }
  }

  _showGlossTooltip(termId, clientX, clientY) {
    const tip = this._el('gloss-tooltip');
    if (!tip) return;
    const entry = getGlossaryEntry(termId, this.lang);
    if (!entry) {
      tip.classList.add('hidden');
      return;
    }
    this._el('gt-title').textContent = entry.title;
    this._el('gt-desc').textContent = entry.desc;
    tip.classList.remove('hidden');
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 720;
    const w = tip.offsetWidth || 280;
    const h = tip.offsetHeight || 78;
    const x = Math.min(vw - w - 12, Math.max(12, clientX + 14));
    const y = clientY + 18 + h > vh - 10 ? Math.max(10, clientY - h - 12) : clientY + 18;
    tip.style.left = `${Math.round(x)}px`;
    tip.style.top = `${Math.round(y)}px`;
  }

  _hideGlossTooltip() {
    this._el('gloss-tooltip')?.classList.add('hidden');
  }

  /**
   * Show friendly cursor-anchored "Talking Click" feedback (title + concrete next step).
   */
  showClickFeedback(_screenX, _screenY, title, advice = '', tone = 'warn', durationMs = 2100, opts = null) {
    const toast = this._el('click-feedback-toast');
    if (!toast) return;
    // Stage 2.21 Node 1.3: Hard low-level DOM-sink filter blocking EW radius & "unit in building" spam toasts!
    if (this._isBlockedSpamToastText(title) || this._isBlockedSpamToastText(advice)) {
      toast.classList.add('hidden');
      return;
    }
    // Stage 2.36 (?v=236a): Block UI command/refusal/defend toasts («Не хватает ОД», «Техника не входит в здания», «ОБОРОНА ✓», etc.)
    // whenever АВТОБОЙ is driving player actions (`botErrorToastCount === 0`, `defensePopupSpamCount === 0`).
    const isAutoBattlePlayerPhase = Boolean(
      this._lastUiState?.autoBattleActive &&
      (!this._lastState || this._lastState.activeTeam === 'player') &&
      !this._lastUiState?.aiRunning
    );
    if (
      isAutoBattlePlayerPhase ||
      (this._lastUiState?.autoBattleActive && /не\s+хватает\s+од|not\s+enough\s+ap|техника\s+не\s+входит|vehicles?\s+cannot\s+enter|оборона\s*✓|defending\s*✓/i.test(`${title || ''} ${advice || ''}`))
    ) {
      toast.classList.add('hidden');
      return;
    }
    const wrap = this._el('cv-wrap');
    if (!wrap) return;
    const isTutorialToast = Boolean(this._lastState?.scenario?.isTutorial);
    const effAdvice = isTutorialToast ? (advice || '') : '';
    const nextKey = `${tone}|${title || ''}|${effAdvice}`;
    // Single-banner coordinator: dismiss competing toasts/radio banners, top hover-warn-pill AND temporarily pause #mode-banner
    // so STRICTLY AT MOST ONE top notification banner is ever visible in y < 260px (`maxConcurrentTopBanners === 1`)!
    this.dismissCompetingBanners('click-feedback-toast');
    const modeBannerEl = this._el('mode-banner');
    if (modeBannerEl && !modeBannerEl.classList.contains('hidden')) {
      modeBannerEl.classList.add('hidden');
      modeBannerEl.dataset.suppressedByToast = '1';
    }
    const hovPill = this._el('hover-warn-pill');
    if (hovPill && !hovPill.classList.contains('hidden')) {
      hovPill.classList.add('hidden');
      this._hoverPillLastSig = 'hidden';
      if (this._hoverPillState) {
        this._hoverPillState.visible = false;
        this._hoverPillState.text = '';
      }
    }
    const dur = Math.max(900, Math.min(4200, Number(durationMs) || 2100));
    const restoreModeBannerIfNeeded = () => {
      const mb = this._el('mode-banner');
      if (mb && mb.dataset.suppressedByToast === '1') {
        delete mb.dataset.suppressedByToast;
        const activeModeNow = this._lastState?.activeActionMode || 'normal';
        if (activeModeNow && activeModeNow !== 'normal') {
          mb.classList.remove('hidden');
        }
      }
    };
    if (!toast.classList.contains('hidden') && this._lastClickFeedbackKey === nextKey) {
      if (this._clickToastTimer) clearTimeout(this._clickToastTimer);
      this._clickToastTimer = setTimeout(() => {
        toast.classList.add('hidden');
        restoreModeBannerIfNeeded();
      }, dur);
      return;
    }
    this._lastClickFeedbackKey = nextKey;
    const titleEl = this._el('cft-title');
    const advEl = this._el('cft-advice');
    if (titleEl) titleEl.textContent = title || '';
    if (advEl) {
      advEl.textContent = effAdvice;
      advEl.classList.toggle('hidden', !effAdvice);
    }
    const anchorDock = Boolean(opts?.anchor === 'dock');
    const modeBannerOpen = Boolean(
      !anchorDock && (
        !this._el('mode-banner')?.classList.contains('hidden') ||
        !this._el('hud6a-enemy-turn-banner')?.classList.contains('hidden') ||
        !this._el('hud6a-immersion-pill')?.classList.contains('hidden')
      )
    );
    toast.className = anchorDock
      ? `tone-${tone} is-above-dock`
      : (modeBannerOpen ? `tone-${tone} is-below-mode-banner` : `tone-${tone}`);
    toast.classList.remove('hidden');

    // Stage 2.13a-fix Node 3: Single fixed centered slot strictly below compass (CSS top: 80px on 1080p / 77px on 720p; ZERO left/right jumping!)
    toast.style.left = '';
    toast.style.right = '';
    toast.style.top = '';
    toast.style.bottom = '';
    toast.style.transform = '';
    toast.style.maxWidth = '';

    if (this._clickToastTimer) clearTimeout(this._clickToastTimer);
    this._clickToastTimer = setTimeout(() => {
      toast.classList.add('hidden');
      restoreModeBannerIfNeeded();
    }, dur);
  }

  pulseBlockedFeedback(btnId = null, unitUid = null) {
    const pulseEl = (el) => {
      if (!el) return;
      el.classList.remove('is-deny-pulse');
      void el.offsetWidth;
      el.classList.add('is-deny-pulse');
      if (el._denyPulseTimer) clearTimeout(el._denyPulseTimer);
      el._denyPulseTimer = setTimeout(() => {
        el.classList.remove('is-deny-pulse');
        el._denyPulseTimer = null;
      }, 460);
    };
    if (btnId) pulseEl(this._el(btnId));
    if (unitUid != null) {
      const rec = this._hud6aCardByUid?.get?.(unitUid);
      if (rec?.apRowEl) pulseEl(rec.apRowEl);
    }
  }

  _computeMortarNoSpotBannerText(state, uiState, lang) {
    if (!state || state.over || state.activeTeam !== 'player' || uiState?.autoBattleActive || uiState?.aiRunning) return '';
    if (state.activeActionMode && state.activeActionMode !== 'normal') return '';
    const sel = getSelectedUnit(state);
    if (!sel || !sel.alive || sel.team !== 'player' || (sel.typeId !== 'mor' && sel.typeId !== 'mortar')) return '';
    if (Math.floor((sel.ap || 0) + 1e-6) <= 0) return '';
    if (sel.ammo != null && sel.ammo <= 0) return '';
    const effR = getEffectiveAttackRange(state, sel, null);
    const minR = effR?.minRange ?? 2;
    const maxR = effR?.maxRange ?? (getUnitType(sel.typeId)?.range || 6);
    const fog = state.fog?.player;
    const curTurn = state.turn || 1;
    const smokeTiles = Array.isArray(state.smokeTiles) ? state.smokeTiles : [];
    const activeSmoke = smokeTiles.filter((sm) => sm && (sm.expiresTurn == null || sm.expiresTurn >= curTurn));
    const isSmokedCell = (cx, cy) => activeSmoke.some((sm) => Math.abs(sm.x - cx) + Math.abs(sm.y - cy) <= (sm.radius ?? 0));
    const isTileSpottedByAbility = (cx, cy) => Array.isArray(state.spottedTiles) && state.spottedTiles.some((st) => (
      st && st.team === 'player' && (st.expiresTurn == null || st.expiresTurn >= curTurn) &&
      Math.abs(st.x - cx) + Math.abs(st.y - cy) <= (st.radius ?? 0)
    ));
    let hasSpottedInRange = false;
    let hasEnemyInRange = false;
    let hasSmokeObscuring = false;
    const units = state.units || [];
    for (let i = 0; i < units.length; i++) {
      const eu = units[i];
      if (!eu || !eu.alive || eu.team === 'player' || eu.embarkedInId != null) continue;
      const dist = Math.abs(eu.x - sel.x) + Math.abs(eu.y - sel.y);
      if (dist < minR || dist > maxR) continue;
      hasEnemyInRange = true;
      const smHere = isSmokedCell(eu.x, eu.y);
      const inFog = Array.isArray(fog) ? fog[eu.y]?.[eu.x] === 1 : false;
      const spottedVis = Boolean((!inFog && eu.concealedFor?.player !== true && !smHere) || (eu.spotted && !smHere) || isTileSpottedByAbility(eu.x, eu.y));
      if (spottedVis) {
        hasSpottedInRange = true;
        break;
      }
      if (smHere || activeSmoke.length > 0) hasSmokeObscuring = true;
    }
    if (hasSpottedInRange) return '';
    if (hasSmokeObscuring || (activeSmoke.length > 0 && !hasEnemyInRange)) {
      return t(lang, 'hud6a.mortar_smoke_no_spot_hint');
    }
    return t(lang, 'hud6a.mortar_fog_no_spot_hint');
  }

  /**
   * Stage 2.13a-fix Node 3: Render tactical alerts inside the single fixed centered DOM banner strictly below #hud6a-compass
   * (`bannerRect.top >= compassRect.bottom + 14`, `compassBannerOverlapPx === 0`).
   */
  showTacticalAlertBanner(text, severity = 'danger', durationMs = 2400, opts = {}) {
    if (!text) return false;
    const clean = opts?.preserveCoords
      ? String(text).trim()
      : String(text)
          .replace(/\s*(?:по\s+квадрату|at|over)\s*[\(\[]\s*\d+\s*,\s*\d+\s*[\)\]]/gi, '')
          .replace(/\s*[\(\[]\s*\d+\s*,\s*\d+\s*[\)\]]/g, '')
          .trim();
    if (!clean) return false;
    if (this._isBlockedSpamToastText(clean)) {
      return false;
    }
    const tone = severity === 'intercept' || severity === 'info' ? 'info' : severity === 'warn' ? 'warn' : 'danger';
    this.showClickFeedback(null, null, clean, '', tone, Math.min(Number(durationMs) || 2400, opts?.maxDurationMs || 3200));
    return true;
  }

  hideClickFeedback() {
    if (this._clickToastTimer) {
      clearTimeout(this._clickToastTimer);
      this._clickToastTimer = null;
    }
    this._el('click-feedback-toast')?.classList.add('hidden');
  }

  updateHoverWarning(_screenX, _screenY, text = '', tone = 'danger', opts = null) {
    const pill = this._el('hover-warn-pill');
    const wrap = this._el('cv-wrap');
    if (!pill || !wrap) return;
    const st = this._hoverPillState || (this._hoverPillState = {
      visible: false,
      text: '',
      tone: '',
      hasDangerIcon: false,
      hasYellowTriangle: false
    });
    const cleanText = (this._pointerOverHudOverlay || this._lastUiState?.autoBattleActive || !text) ? '' : String(text).replace(/⚠/g, '').trim();
    if (this._isBlockedSpamToastText(cleanText)) {
      if (this._hoverPillLastSig !== 'hidden') {
        pill.classList.add('hidden');
        this._hoverPillLastSig = 'hidden';
        st.visible = false;
        st.text = '';
      }
      return;
    }
    const dangerIcon = Boolean(opts?.dangerIcon);
    const competingTopBannerVisible = Boolean(
      !this._el('click-feedback-toast')?.classList.contains('hidden') ||
      !this._el('mode-banner')?.classList.contains('hidden') ||
      !this._el('hud6a-enemy-turn-banner')?.classList.contains('hidden') ||
      !this._el('hq-radio-dispatch')?.classList.contains('hidden') ||
      !this._el('radio-comms-banner')?.classList.contains('hidden')
    );
    if ((!cleanText && !dangerIcon) || competingTopBannerVisible) {
      if (this._hoverPillLastSig !== 'hidden') {
        pill.classList.add('hidden');
        this._hoverPillLastSig = 'hidden';
        st.visible = false;
        st.text = '';
        st.tone = '';
        st.hasDangerIcon = false;
        st.hasYellowTriangle = false;
      }
      return;
    }
    if (!this._hoverPillInit) {
      pill.innerHTML =
        '<span class="hwp-ico hidden" aria-hidden="true">' +
          '<svg viewBox="0 0 12 12" width="11" height="11" xmlns="http://www.w3.org/2000/svg">' +
            '<circle cx="6" cy="6" r="5" fill="#7f1d1d" stroke="#dc3b3b" stroke-width="1.2"/>' +
            '<rect x="5.4" y="2.8" width="1.2" height="4.0" rx="0.4" fill="#fca5a5"/>' +
            '<circle cx="6" cy="8.6" r="0.75" fill="#fca5a5"/>' +
          '</svg>' +
        '</span>' +
        '<span class="hwp-lbl"></span>';
      this._hoverPillIco = pill.querySelector('.hwp-ico');
      this._hoverPillLbl = pill.querySelector('.hwp-lbl');
      this._hoverPillInit = true;
    }
    // Stage 2.13b-fix3 Node 3: Split mode strictly:
    //   - Short AP price pill ("1–5 ОД") with `opts.anchorAtTile === true`: anchored cleanly above projected 3D tile center (0 cursor jitter!)
    //   - ALL refusal / warning / EW / blocked texts: strictly fixed centered top slot below compass (top: 80px on 1080p / 77px on 720p, left: 50%)!
    const anchorAtTile = Boolean(opts?.anchorAtTile && Number.isFinite(_screenX) && Number.isFinite(_screenY));
    const wrapW = wrap.clientWidth || 1280;
    const wrapH = wrap.clientHeight || 720;
    const minSafeTop = wrapH <= 760 ? 84 : 88;
    const tileLeft = anchorAtTile ? Math.round(Math.max(44, Math.min(wrapW - 44, _screenX))) : 0;
    const tileTop = anchorAtTile ? Math.round(Math.max(minSafeTop, Math.min(wrapH - 104, _screenY - 28))) : 0;
    const sig = anchorAtTile
      ? `tile|${cleanText}|${tone}|${dangerIcon ? 1 : 0}|${tileLeft}|${tileTop}`
      : `top|${cleanText}|${tone}|${dangerIcon ? 1 : 0}`;
    if (sig === this._hoverPillLastSig) return;
    this._hoverPillLastSig = sig;
    if (this._hoverPillLbl) this._hoverPillLbl.textContent = cleanText;
    if (this._hoverPillIco) this._hoverPillIco.classList.toggle('hidden', !dangerIcon);
    pill.className = `tone-${tone}${dangerIcon ? ' has-danger-ico' : ''}${anchorAtTile ? ' is-tile-anchor' : ''}`;
    pill.classList.remove('hidden');
    if (anchorAtTile) {
      pill.style.left = `${tileLeft}px`;
      pill.style.top = `${tileTop}px`;
      pill.style.right = '';
      pill.style.bottom = '';
      pill.style.transform = 'translateX(-50%)';
    } else {
      pill.style.left = '';
      pill.style.right = '';
      pill.style.top = '';
      pill.style.bottom = '';
      pill.style.transform = '';
    }
    st.visible = true;
    st.text = cleanText;
    st.tone = tone;
    st.hasDangerIcon = dangerIcon;
    st.hasYellowTriangle = cleanText.includes('⚠');
    st.unifiedNeutralStyle = true;
  }

  getHoverRouteBadgeTelemetry() {
    const st = this._hoverPillState || { visible: false, text: '', tone: '', hasDangerIcon: false, hasYellowTriangle: false, unifiedNeutralStyle: true };
    return { ...st };
  }

  showEndTurnGuard(count) {
    const modal = this._el('endturn-guard-modal');
    if (!modal) return;
    const lang = this.lang;
    this._el('guard-title').textContent = t(lang, 'guard.title');
    this._el('guard-body').textContent = t(lang, 'guard.body', { count });
    this._el('guard-show-btn').textContent = t(lang, 'guard.show_unit');
    this._el('guard-end-btn').textContent = t(lang, 'guard.end_anyway');
    modal.classList.remove('hidden');
  }

  hideEndTurnGuard() {
    this._el('endturn-guard-modal')?.classList.add('hidden');
  }

  isEndTurnGuardOpen() {
    return !this._isHidden('endturn-guard-modal');
  }

  refreshAllVisibleScreens() {
    this.renderTitleScreen();
    if (!this._isHidden('briefing-screen')) {
      this.renderBriefing();
    }
    if (!this._isHidden('army-screen')) {
      this.renderArmyBuilder();
    }
    if (!this._isHidden('game-screen') && this.lastState) {
      this.updateHud(this.lastState, this.lastUiState || {});
    }
    if (!this._isHidden('tutorial-modal')) {
      this.renderTutorialText();
    }
    if (!this._isHidden('cheatsheet-modal')) {
      this.renderCheatSheet();
    }
    if (!this._isHidden('gameover-modal') && this.lastState) {
      this.showGameOver(this.lastState, this.lastAarData);
    }
    if (!this._isHidden('ops-brief-modal') && this.lastState) {
      this.showOpsBriefing(this.lastState);
    }
  }

  _el(id) {
    return document.getElementById(id);
  }

  _isHidden(id) {
    const node = this._el(id);
    return !node || node.classList.contains('hidden');
  }

  _showScreen(screenId) {
    for (const id of ['title-screen', 'army-screen', 'game-screen']) {
      const el = this._el(id);
      if (el) el.classList.toggle('hidden', id !== screenId);
    }
    if (screenId !== 'title-screen') {
      this.hideBootLoadingScreenImmediate();
    }
    if (screenId !== 'game-screen') {
      this.syncPoiBeamIcons(null, 0, false);
      this._hideSquadAllyList();
    }
    if (screenId === 'title-screen') {
      this._startTitleBgAnim();
    } else {
      this._stopTitleBgAnim();
    }
  }

  syncBootLoadingScreen(langOverride = null, ready = false) {
    const lang = langOverride || this.lang || DEFAULT_LANG;
    const lblEl = this._el('boot-status-label');
    const metaEl = this._el('boot-status-meta');
    if (lblEl) lblEl.textContent = t(lang, 'boot.status_loading');
    if (metaEl) metaEl.textContent = t(lang, ready || this._bootReadyDone ? 'boot.status_ready' : 'boot.status_shaders');
  }

  hideBootLoadingScreenImmediate() {
    if (this._bootHideTimer) {
      clearTimeout(this._bootHideTimer);
      this._bootHideTimer = null;
    }
    const bootEl = this._el('boot-loading-screen');
    if (bootEl) {
      bootEl.classList.remove('is-dissolving');
      bootEl.classList.add('hidden');
    }
  }

  completeBootLoadingScreen() {
    this._bootReadyDone = true;
    const bootEl = this._el('boot-loading-screen');
    if (!bootEl || bootEl.classList.contains('hidden')) return;
    const fillEl = this._el('boot-progress-fill');
    if (fillEl) fillEl.style.width = '100%';
    this.syncBootLoadingScreen(this.lang, true);
    const holdBoot = typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('bootHold') === '1';
    if (holdBoot) {
      this._bootReadyDone = false;
      if (fillEl) fillEl.style.width = '68%';
      this.syncBootLoadingScreen(this.lang, false);
      return;
    }
    bootEl.classList.add('is-dissolving');
    if (this._bootHideTimer) clearTimeout(this._bootHideTimer);
    this._bootHideTimer = setTimeout(() => {
      this._bootHideTimer = null;
      bootEl.classList.remove('is-dissolving');
      bootEl.classList.add('hidden');
    }, 260);
  }

  showTitle() {
    if (this._dissolveTimer) {
      clearTimeout(this._dissolveTimer);
      this._dissolveTimer = null;
    }
    this._el('title-screen')?.classList.remove('fp-dissolving');
    this._el('settings-modal')?.classList.add('hidden');
    this._el('briefing-screen')?.classList.add('hidden');
    this._el('ops-brief-modal')?.classList.add('hidden');
    this._el('tutorial-modal')?.classList.add('hidden');
    this._el('cheatsheet-modal')?.classList.add('hidden');
    this._el('endturn-guard-modal')?.classList.add('hidden');
    this._el('newbie-guard-modal')?.classList.add('hidden');
    this._el('gameover-modal')?.classList.add('hidden');
    this._el('btn-return-aar')?.classList.add('hidden');
    this._el('combat-preview')?.classList.add('hidden');
    this._el('budget-warn-modal')?.classList.add('hidden');
    this._el('combat-log-wrap')?.classList.add('collapsed');
    this.hideAllTransientOverlays();
    this._pendingGuardScenarioId = null;
    this._showScreen('title-screen');
    this.renderTitleScreen();
  }

  isOpsBriefingOpen() {
    return !this._isHidden('ops-brief-modal');
  }

  hideOpsBriefing() {
    this._el('ops-brief-modal')?.classList.add('hidden');
  }

  _loadSavedCombatDifficulty() {
    try {
      const saved = typeof localStorage !== 'undefined' ? localStorage.getItem('gz_difficulty') : null;
      return COMBAT_DIFFICULTIES[saved] ? saved : 'standard';
    } catch {
      return 'standard';
    }
  }

  setCombatDifficulty(id) {
    const valid = COMBAT_DIFFICULTIES[id] ? id : 'standard';
    this.briefCombatDifficulty = valid;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('gz_difficulty', valid);
      }
    } catch {
      // ignore storage restrictions
    }
    this._renderCombatDiffBar('missions-cdiff', valid, this.lang);
    this._renderCombatDiffBar('br-cdiff', valid, this.lang, 'br-cdiff-desc');
    this._renderCombatDiffBar('ops-cdiff', valid, this.lang, 'ops-cdiff-desc');
    return valid;
  }

  _renderCombatDiffBar(prefix, activeId, lang, descElId = null) {
    const curId = COMBAT_DIFFICULTIES[activeId] ? activeId : 'standard';
    const curDef = getCombatDifficulty(curId);
    for (const id of COMBAT_DIFFICULTY_IDS) {
      const btn = this._el(`${prefix}-${id}`);
      const def = COMBAT_DIFFICULTIES[id];
      if (!btn || !def) continue;
      const isAct = id === curId;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-checked', isAct ? 'true' : 'false');
      btn.textContent = t(lang, def.nameKey);
      btn.title = t(lang, def.descKey);
    }
    if (descElId) {
      const descEl = this._el(descElId);
      if (descEl) descEl.textContent = t(lang, curDef.descKey);
    }
  }

  _formatSecondaryObjDesc(secId, stateOrScenarioId, lang) {
    const scId = typeof stateOrScenarioId === 'string'
      ? stateOrScenarioId
      : (stateOrScenarioId?.scenarioId || stateOrScenarioId?.scenario?.id || 'bakhmut');
    const secState = typeof stateOrScenarioId === 'object' ? stateOrScenarioId?.secondaryObjective : null;
    if (secId === 'blitzkrieg') {
      const turns = secState?.id === 'blitzkrieg'
        ? (secState.targetTurns || 10)
        : (SECONDARY_OBJECTIVES.blitzkrieg.turnLimitsByScenario?.[scId] || 10);
      return t(lang, 'secobj.blitzkrieg.desc', { turns });
    }
    if (secId === 'clean_sweep') {
      const done = secState?.id === 'clean_sweep' ? (secState.progressCount || 0) : 0;
      const total = secState?.id === 'clean_sweep' && secState.targetCount > 0 ? secState.targetCount : 3;
      return t(lang, 'secobj.clean_sweep.desc', { done, total });
    }
    return t(lang, 'secobj.no_losses.desc');
  }

  _renderSecondaryObjBar(prefix, activeId, stateOrScenarioId, lang, descElId = null) {
    const scId = typeof stateOrScenarioId === 'string'
      ? stateOrScenarioId
      : (stateOrScenarioId?.scenarioId || stateOrScenarioId?.scenario?.id || 'bakhmut');
    const curId = SECONDARY_OBJECTIVES[activeId] ? activeId : getDefaultSecondaryObjectiveForScenario(scId);
    for (const id of SECONDARY_OBJECTIVE_IDS) {
      const btn = this._el(`${prefix}-${id}`);
      const def = SECONDARY_OBJECTIVES[id];
      if (!btn || !def) continue;
      const isAct = id === curId;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-checked', isAct ? 'true' : 'false');
      btn.textContent = t(lang, def.nameKey);
      btn.title = this._formatSecondaryObjDesc(id, stateOrScenarioId, lang);
    }
    if (descElId) {
      const descEl = this._el(descElId);
      if (descEl) descEl.textContent = this._formatSecondaryObjDesc(curId, stateOrScenarioId, lang);
    }
  }

  refreshMetaWidgets(langOverride = null) {
    const lang = langOverride || this.lang || DEFAULT_LANG;
    const ach = getAchievementsOverview();
    const vet = getVeteranRosterSummary();
    const progTxt = t(lang, 'ach.progress_badge', { done: ach.unlockedCount, total: ach.totalCount });
    const achLabel = t(lang, 'ach.menu_btn');
    const vetTxt = vet.total > 0
      ? t(lang, 'meta.veterans_count', { n: vet.total })
      : t(lang, 'meta.veterans_empty');
    const resetTxt = t(lang, 'meta.reset_roster');

    const mAchLbl = this._el('menu-achievements-label');
    const mAchCnt = this._el('menu-achievements-count');
    if (mAchLbl) mAchLbl.textContent = achLabel;
    if (mAchCnt) mAchCnt.textContent = progTxt;

    const mVetCnt = this._el('menu-veteran-count');
    const mVetReset = this._el('btn-reset-veteran-roster');
    if (mVetCnt) {
      mVetCnt.textContent = vetTxt;
      mVetCnt.dataset.count = String(vet.total);
    }
    if (mVetReset) {
      mVetReset.textContent = resetTxt;
      mVetReset.disabled = vet.total === 0;
    }

    const dVetCnt = this._el('missions-veteran-count');
    const dVetReset = this._el('missions-reset-roster-btn');
    const dAchBtn = this._el('missions-achievements-btn');
    if (dVetCnt) {
      dVetCnt.textContent = vetTxt;
      dVetCnt.dataset.count = String(vet.total);
    }
    if (dVetReset) {
      dVetReset.textContent = resetTxt;
      dVetReset.disabled = vet.total === 0;
    }
    if (dAchBtn) {
      dAchBtn.textContent = `${achLabel} ${progTxt}`;
    }

    const achModal = this._el('achievements-modal');
    if (achModal && !achModal.classList.contains('hidden')) {
      this.renderAchievementsModal(lang);
    }
    const cmpModal = this._el('campaign-modal');
    if (cmpModal && !cmpModal.classList.contains('hidden')) {
      this.renderCampaignModal(lang);
    }
    const pstModal = this._el('prestart-modal');
    if (pstModal && !pstModal.classList.contains('hidden')) {
      this.renderPrestartModal(lang);
    }
    const cmpNavLbl = this._el('menu-campaign-nav-label');
    if (cmpNavLbl) cmpNavLbl.textContent = t(lang, 'campaign.menu_btn');
  }

  renderCampaignModal(langOverride = null) {
    const lang = langOverride || this.lang || DEFAULT_LANG;
    const titleEl = this._el('cmp-modal-title');
    const subEl = this._el('cmp-modal-sub');
    const backEl = this._el('cmp-close-btn');
    const gridEl = this._el('cmp-grid');
    if (titleEl) titleEl.textContent = t(lang, 'campaign.modal_title');
    if (subEl) subEl.textContent = t(lang, 'campaign.modal_subtitle');
    if (backEl) backEl.textContent = t(lang, 'campaign.back_btn');
    if (!gridEl) return;

    const bakhmutWon = Boolean(this.progress?.completed?.bakhmut);
    const lockSvg = '<svg class="cmp-ico-lock" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" aria-hidden="true"><rect x="3.2" y="7.2" width="9.6" height="6.8" rx="1.2"/><path d="M5.2 7.2V5.1a2.8 2.8 0 0 1 5.6 0v2.1"/></svg>';
    const medalSvg = '<svg class="cmp-ico-medal" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M8 2.2 13 4.4v3.4c0 3.1-2.1 5.1-5 6-2.9-.9-5-2.9-5-6V4.4L8 2.2z"/><path d="M6.1 7.9 7.5 9.3 10.2 6.5"/></svg>';

    const maps = [
      { num: '01', key: 'map1', scenarioId: 'bakhmut', unlocked: true, achDone: bakhmutWon },
      { num: '02', key: 'map2', scenarioId: null, unlocked: false, achDone: false },
      { num: '03', key: 'map3', scenarioId: null, unlocked: false, achDone: false },
      { num: '04', key: 'map4', scenarioId: null, unlocked: false, achDone: false },
      { num: '05', key: 'map5', scenarioId: null, unlocked: false, achDone: false },
      { num: '06', key: 'map6', scenarioId: null, unlocked: false, achDone: false },
      { num: '07', key: 'map7', scenarioId: null, unlocked: false, achDone: false }
    ];

    gridEl.innerHTML = maps.map((m) => {
      const name = t(lang, `campaign.${m.key}.name`);
      const brief = t(lang, `campaign.${m.key}.brief`);
      const achTitle = t(lang, `campaign.${m.key}.ach_title`);
      const achDesc = t(lang, `campaign.${m.key}.ach_desc`);
      const achStatus = t(lang, m.achDone ? 'campaign.ach_unlocked' : 'campaign.ach_locked');
      const badgeHtml = m.unlocked
        ? `<span class="cmp-badge is-unlocked">${t(lang, 'campaign.status_unlocked')}</span>`
        : `<span class="cmp-badge is-locked">${lockSvg}<span>${t(lang, 'campaign.status_in_dev')}</span></span>`;
      const actionHtml = m.unlocked
        ? `<button type="button" class="cmp-action-btn is-unlocked" data-cmp-launch="${m.scenarioId}">${t(lang, 'campaign.start_btn')}</button>`
        : `<button type="button" class="cmp-action-btn is-locked" disabled aria-disabled="true">${lockSvg}<span>${t(lang, 'campaign.locked_btn')}</span></button>`;

      return `
        <article class="cmp-card ${m.unlocked ? 'is-unlocked' : 'is-locked'}" data-cmp-map="${m.num}" data-unlocked="${m.unlocked ? '1' : '0'}">
          <div class="cmp-card-top">
            <span class="cmp-sector-num">${m.num}</span>
            ${badgeHtml}
          </div>
          <h3 class="cmp-map-name">${name}</h3>
          <p class="cmp-map-brief">${brief}</p>
          <div class="cmp-ach-box ${m.achDone ? 'is-done' : 'is-pending'}" data-cmp-ach="${m.key}">
            <div class="cmp-ach-head">
              ${medalSvg}
              <span class="cmp-ach-title">${achTitle}</span>
              <span class="cmp-ach-state">${achStatus}</span>
            </div>
            <div class="cmp-ach-desc">${achDesc}</div>
          </div>
          <div class="cmp-card-foot">
            ${actionHtml}
          </div>
        </article>
      `;
    }).join('');

    gridEl.querySelectorAll('[data-cmp-launch]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const scId = btn.getAttribute('data-cmp-launch');
        if (!scId) return;
        this.handlers.onAudioUnlock?.();
        this.handlers.onUiClick?.();
        this.closeCampaignModal();
        this.openPrestartModal(scId, 'campaign');
      });
    });
  }

  openCampaignModal() {
    this.hideBootLoadingScreenImmediate();
    this.renderCampaignModal(this.lang);
    this._el('campaign-modal')?.classList.remove('hidden');
  }

  closeCampaignModal() {
    this._el('campaign-modal')?.classList.add('hidden');
  }

  _loadPrestartPrefs() {
    const def = { difficulty: 'medium', layout: 'dynamic', camera: 'overview', cutaway: 'off' };
    try {
      const raw = localStorage.getItem('gz_prestart_bakhmut_v1');
      if (!raw) return def;
      const p = JSON.parse(raw);
      return {
        difficulty: ['easy', 'medium', 'hard'].includes(p?.difficulty) ? p.difficulty : def.difficulty,
        layout: ['dynamic', 'fixed'].includes(p?.layout) ? p.layout : def.layout,
        camera: ['overview', 'squad'].includes(p?.camera) ? p.camera : def.camera,
        cutaway: ['off', 'on'].includes(p?.cutaway) ? p.cutaway : def.cutaway
      };
    } catch (_e) {
      return def;
    }
  }

  _savePrestartPrefs(prefs) {
    try {
      localStorage.setItem('gz_prestart_bakhmut_v1', JSON.stringify(prefs));
    } catch (_e) {}
  }

  renderPrestartModal(langOverride = null) {
    const lang = langOverride || this.lang || DEFAULT_LANG;
    if (!this._prestartPrefs) this._prestartPrefs = this._loadPrestartPrefs();
    const prefs = this._prestartPrefs;
    const curDiff = ['easy', 'medium', 'hard'].includes(prefs.difficulty) ? prefs.difficulty : 'medium';

    const setT = (id, key) => {
      const el = this._el(id);
      if (el) el.textContent = t(lang, key);
    };
    setT('pst-kicker', 'prestart.kicker');
    setT('pst-title', 'prestart.title');
    setT('pst-brief', 'prestart.brief');
    setT('pst-diff-label', 'prestart.diff_label');
    setT('pst-back-btn', 'prestart.back_btn');
    setT('pst-deploy-btn', 'prestart.deploy_btn');

    const pstLangBtn = this._el('pst-lang-btn');
    if (pstLangBtn) {
      const isRu = String(lang).toLowerCase() === 'ru';
      pstLangBtn.innerHTML = `<span class="lang-opt${isRu ? ' is-active' : ''}">RU</span><span class="lang-sep">/</span><span class="lang-opt${!isRu ? ' is-active' : ''}">EN</span>`;
      pstLangBtn.setAttribute('aria-label', isRu ? 'Switch language to English' : 'Переключить язык на русский');
    }

    const shellEl = this._el('pst-shell') || document.querySelector('#prestart-modal .pst-shell');
    if (shellEl) shellEl.setAttribute('data-tier', curDiff);

    const chevSvgByDiff = {
      easy: '<svg class="pst-chev-svg" viewBox="0 0 18 12" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><polyline points="5.5,2.2 9.8,6 5.5,9.8"/></svg>',
      medium: '<svg class="pst-chev-svg" viewBox="0 0 18 12" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><polyline points="3.5,2.2 7.8,6 3.5,9.8"/><polyline points="9.2,2.2 13.5,6 9.2,9.8"/></svg>',
      hard: '<svg class="pst-chev-svg" viewBox="0 0 22 12" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="square" stroke-linejoin="miter" aria-hidden="true"><polyline points="2.2,2.2 6.5,6 2.2,9.8"/><polyline points="7.8,2.2 12.1,6 7.8,9.8"/><polyline points="13.4,2.2 17.7,6 13.4,9.8"/></svg>'
    };

    const diffGrid = this._el('pst-diff-grid');
    if (diffGrid) {
      const specs = [
        { id: 'easy', idx: '01', level: 1 },
        { id: 'medium', idx: '02', level: 2 },
        { id: 'hard', idx: '03', level: 3 }
      ];
      diffGrid.innerHTML = specs.map(({ id, idx, level }) => {
        const active = curDiff === id;
        return `
          <button type="button" class="pst-diff-btn pst-diff-${id} ${active ? 'is-selected' : ''}" data-pst-diff="${id}" role="radio" aria-checked="${active ? 'true' : 'false'}">
            <span class="pst-diff-rail" aria-hidden="true"></span>
            <span class="pst-card-top">
              <span class="pst-idx-group">
                <span class="pst-diff-idx">${idx}</span>
                <span class="pst-diff-chev" aria-hidden="true">${chevSvgByDiff[id]}</span>
              </span>
              <span class="pst-threat-meter" aria-hidden="true">
                <span class="pst-tm-br">[</span>
                <span class="pst-tm-seg ${level >= 1 ? 'is-lit' : ''}"></span>
                <span class="pst-tm-seg ${level >= 2 ? 'is-lit' : ''}"></span>
                <span class="pst-tm-seg ${level >= 3 ? 'is-lit' : ''}"></span>
                <span class="pst-tm-br">]</span>
              </span>
            </span>
            <span class="pst-card-mid">
              <span class="pst-diff-title">${t(lang, `prestart.diff.${id}.title`)}</span>
              <span class="pst-diff-badge">${t(lang, `prestart.diff.${id}.badge`)}</span>
            </span>
            <span class="pst-diff-stat">${t(lang, `prestart.diff.${id}.stat`)}</span>
          </button>
        `;
      }).join('');
      diffGrid.querySelectorAll('[data-pst-diff]').forEach((btn) => {
        btn.addEventListener('click', () => {
          const next = btn.getAttribute('data-pst-diff');
          if (!next) return;
          this.handlers.onUiClick?.();
          this._prestartPrefs.difficulty = next;
          this.briefDifficulty = next;
          this._savePrestartPrefs(this._prestartPrefs);
          this.renderPrestartModal(lang);
        });
      });
    }

    const intelPlaque = this._el('pst-intel-plaque');
    if (intelPlaque) {
      intelPlaque.classList.remove('pst-tier-easy', 'pst-tier-medium', 'pst-tier-hard');
      intelPlaque.classList.add(`pst-tier-${curDiff}`);
      intelPlaque.setAttribute('data-tier', curDiff);
    }
    setT('pst-intel-kicker', 'prestart.intel_kicker');
    setT('pst-intel-code', `prestart.diff.${curDiff}.code`);
    setT('pst-intel-line1', `prestart.diff.${curDiff}.intel1`);
    setT('pst-intel-line2', `prestart.diff.${curDiff}.intel2`);
  }

  openPrestartModal(scenarioId = 'bakhmut', origin = 'menu') {
    // Stage the secondary WebGL context during deployment. The adapter
    // schedules its renderer, diorama and shaders in separate idle slices.
    if (scenarioId==='bakhmut' && !this._pipWarmup && this._lastUiState?.pipEnabled!==false) {
      this._pipWarmup=import('./demo3d/demo3dPipAdapter.js?v=ee37263543a9')
        .then(mod=>mod.preloadDemo3dPip())
        .catch(()=>{ this._pipWarmup=null; });
    }
    this.hideBootLoadingScreenImmediate();
    this._prestartScenarioId = scenarioId || 'bakhmut';
    this._prestartOrigin = origin || 'menu';
    if (!this._prestartPrefs) this._prestartPrefs = this._loadPrestartPrefs();
    this.renderPrestartModal(this.lang);
    this._el('prestart-modal')?.classList.remove('hidden');
  }

  closePrestartModal(returnToOrigin = true) {
    this._el('prestart-modal')?.classList.add('hidden');
    if (returnToOrigin && this._prestartOrigin === 'campaign') {
      this.openCampaignModal();
    }
  }

  _launchFromPrestartModal() {
    const prefs = this._prestartPrefs || this._loadPrestartPrefs();
    const diff = prefs.difficulty || 'medium';
    const opDiff = diff === 'hard' ? 'parity' : 'advantage';
    const combatDiff = diff === 'hard' ? 'hardcore' : 'standard';
    const rngSeed = prefs.layout === 'fixed'
      ? 20261121
      : (((Date.now() ^ Math.floor(Math.random() * 0x7fffffff)) >>> 0) || 1337);
    const scId = this._prestartScenarioId || 'bakhmut';
    const deployCfg = {
      difficulty: diff,
      enemyArmorTier: diff,
      operationDifficulty: opDiff,
      combatDifficulty: combatDiff,
      rngSeed,
      initialCameraMode: prefs.camera || 'overview',
      initialCutaway: prefs.cutaway === 'on',
      layoutMode: prefs.layout || 'dynamic'
    };
    // Stage 2.66 (?v=266a): Instant visual UI feedback in current frame, launch battle in next macrotask without button freeze
    this.closePrestartModal(false);
    setTimeout(() => {
      this.handlers.onQuickStartCampaign?.(scId, deployCfg);
    }, 0);
  }

  renderAchievementsModal(langOverride = null) {
    const lang = langOverride || this.lang || DEFAULT_LANG;
    const ach = getAchievementsOverview();
    const titleEl = this._el('ach-modal-title');
    const progEl = this._el('ach-modal-progress');
    const listEl = this._el('ach-list');
    if (titleEl) titleEl.textContent = t(lang, 'ach.modal_title');
    if (progEl) {
      progEl.textContent = t(lang, 'ach.progress_badge', { done: ach.unlockedCount, total: ach.totalCount });
    }
    if (!listEl) return;
    listEl.innerHTML = ach.items.map((item) => {
      const statusTxt = t(lang, item.unlocked ? 'ach.status_unlocked' : 'ach.status_locked');
      const progBadge = item.target > 1 ? `<span class="ach-item-prog">${item.progress}/${item.target}</span>` : '';
      return `
        <div class="ach-card ${item.unlocked ? 'is-unlocked' : 'is-locked'}" data-ach-id="${item.id}" data-unlocked="${item.unlocked ? '1' : '0'}">
          <div class="ach-card-ico" aria-hidden="true">${item.icon}</div>
          <div class="ach-card-body">
            <div class="ach-card-head">
              <span class="ach-card-name">${t(lang, item.nameKey)}</span>
              ${progBadge}
              <span class="ach-card-status">${statusTxt}</span>
            </div>
            <div class="ach-card-desc">${t(lang, item.descKey)}</div>
          </div>
        </div>
      `;
    }).join('');
  }

  openAchievementsModal() {
    this.renderAchievementsModal(this.lang);
    this._el('achievements-modal')?.classList.remove('hidden');
  }

  closeAchievementsModal() {
    this._el('achievements-modal')?.classList.add('hidden');
  }

  showAchievementToast(def, langOverride = null) {
    if (!def) return;
    if (!Array.isArray(this._achToastQueue)) this._achToastQueue = [];
    this._achToastQueue.push({ def, lang: langOverride || this.lang || DEFAULT_LANG });
    if (!this._achToastTimer) {
      this._drainAchievementToastQueue();
    }
  }

  _drainAchievementToastQueue() {
    const toast = this._el('achievement-toast');
    if (!toast || !this._achToastQueue?.length) {
      this._achToastTimer = null;
      toast?.classList.add('hidden');
      return;
    }
    const { def, lang } = this._achToastQueue.shift();
    const ico = this._el('ach-toast-icon');
    const kicker = this._el('ach-toast-kicker');
    const title = this._el('ach-toast-title');
    const desc = this._el('ach-toast-desc');
    if (ico) ico.textContent = def.icon || '★';
    if (kicker) kicker.textContent = t(lang, 'ach.toast_kicker');
    if (title) title.textContent = t(lang, def.nameKey);
    if (desc) desc.textContent = t(lang, def.descKey);
    toast.dataset.achId = def.id;
    toast.classList.remove('hidden');

    this._achToastTimer = setTimeout(() => {
      this._achToastTimer = null;
      if (this._achToastQueue.length > 0) {
        this._drainAchievementToastQueue();
      } else {
        toast.classList.add('hidden');
      }
    }, 3500);
  }

  _renderOpDiffCards(prefix, activeId, lang) {
    const curId = OPERATION_DIFFICULTIES[activeId] ? activeId : 'advantage';
    for (const id of OPERATION_DIFFICULTY_IDS) {
      const btn = this._el(`${prefix}-${id}`);
      const def = OPERATION_DIFFICULTIES[id];
      if (!btn || !def) continue;
      const isAct = id === curId;
      btn.classList.toggle('active', isAct);
      btn.setAttribute('aria-checked', isAct ? 'true' : 'false');
      btn.innerHTML = `
        <span class="opd-top"><span class="opd-name">${t(lang, def.nameKey)}</span></span>
        <span class="opd-summary">${t(lang, def.summaryKey)}</span>
        <span class="opd-desc">${t(lang, def.descKey)}</span>
      `;
    }
  }

  /**
   * Concise Pre-Battle Ops Staff Tactical Card (RC3.6: Objective + 3 simplified difficulty cards + Start).
   */
  showOpsBriefing(state) {
    const modal = this._el('ops-brief-modal');
    if (!modal || !state) return;
    this.lastState = state;
    const lang = state.lang || this.lang;
    const sc = state.scenario || resolveScenarioById(state.scenarioId);
    if (!sc) return;

    const wDef = WEATHER[state.weather] || WEATHER.clear;
    const tdDef = TIME_OF_DAY[state.timeOfDay] || TIME_OF_DAY.day;

    const kickerEl = this._el('ops-kicker');
    if (kickerEl) kickerEl.textContent = t(lang, 'ops.header');
    const titleEl = this._el('ops-title');
    if (titleEl) titleEl.textContent = t(lang, sc.nameKey);
    const badgeEl = this._el('ops-badge');
    if (badgeEl) badgeEl.textContent = `${t(lang, tdDef.nameKey)} · ${t(lang, wDef.nameKey)}`;

    const objLbl = this._el('ops-obj-lbl');
    if (objLbl) objLbl.textContent = t(lang, 'ops.objective');
    const objVal = this._el('ops-obj-val');
    if (objVal) objVal.textContent = t(lang, sc.objKey);

    const diffCard = this._el('ops-diff-card');
    const isTut = Boolean(sc.isTutorial || sc.isPuzzle || sc.id === 'training_ground');
    if (diffCard) {
      diffCard.classList.toggle('hidden', isTut);
      if (!isTut) {
        const activeOpDiff = state.operationDifficulty || this.briefOperationDifficulty || 'advantage';
        this.briefOperationDifficulty = activeOpDiff;
        const lbl = this._el('ops-diff-lbl');
        if (lbl) lbl.textContent = t(lang, 'opdiff.title');
        this._renderOpDiffCards('ops-diff', activeOpDiff, lang);
      }
    }

    const cdiffCard = this._el('ops-cdiff-card');
    if (cdiffCard) {
      cdiffCard.classList.toggle('hidden', isTut);
      if (!isTut) {
        const activeCombatDiff = state.combatDifficulty || this.briefCombatDifficulty || 'standard';
        this.briefCombatDifficulty = activeCombatDiff;
        const lbl = this._el('ops-cdiff-lbl');
        if (lbl) lbl.textContent = t(lang, 'cdiff.title');
        this._renderCombatDiffBar('ops-cdiff', activeCombatDiff, lang, 'ops-cdiff-desc');
      }
    }

    const secCard = this._el('ops-secobj-card');
    if (secCard) {
      secCard.classList.toggle('hidden', isTut);
      if (!isTut) {
        const activeSecId = state.secondaryObjective?.id || this.briefSecondaryObjective || getDefaultSecondaryObjectiveForScenario(sc.id);
        this.briefSecondaryObjective = activeSecId;
        const lbl = this._el('ops-secobj-lbl');
        if (lbl) lbl.textContent = t(lang, 'secobj.title');
        this._renderSecondaryObjBar('ops-secobj', activeSecId, state, lang, 'ops-secobj-desc');
      }
    }

    const startBtn = this._el('ops-start-btn');
    if (startBtn) startBtn.textContent = t(lang, 'ops.start_btn');
    modal.classList.remove('hidden');
  }

  showBriefing(scenarioId) {
    const sc = resolveScenarioById(scenarioId) || SCENARIOS[0];
    if (!sc) return;
    // Reset staff rotation counter (5/5) when starting a fresh Free Battle setup after another mode!
    if (sc.id === 'free_battle' && this._lastBriefSessionScenario && this._lastBriefSessionScenario !== 'free_battle') {
      this.resetCommanderRerolls();
    }
    this._lastBriefSessionScenario = sc.id;
    this.selectedScenarioId = sc.id;
    // RC3.8: Fixed balanced defaults under the hood for hidden scenario options
    this.briefWeather = 'clear';
    this.briefFaction = sc.playerFaction || 'blue';
    this.briefDefensePreset = 'auto';
    this.briefAttachments = {};
    if (!this.commanderPool.length) {
      this._initBriefCommanderPool();
    }
    this.selectedCommanderId = this.commanderPool[0]?.id || this.selectedCommanderId;
    this._el('briefing-screen')?.classList.remove('hidden');
    this.renderBriefing();
  }

  resetCommanderRerolls() {
    this.cmdRerollsLeft = this.cmdRerollMax;
    this.commanderPool = [];
    this._cmdScratchState = null;
    this.selectedCommanderId = null;
  }

  _initBriefCommanderPool() {
    this._cmdScratchState = createInitialState({
      scenarioId: this.selectedScenarioId,
      rngSeed: (Date.now() & 0xffffffff) >>> 0
    });
    this.commanderPool = UnitManager.generateCommanderPool(this._cmdScratchState, 3);
    this.selectedCommanderId = this.commanderPool[0]?.id || null;
  }

  rerollBriefCommanders() {
    if (this.cmdRerollsLeft <= 0) {
      this.renderBriefing();
      return false;
    }
    this.cmdRerollsLeft = Math.max(0, this.cmdRerollsLeft - 1);
    if (!this._cmdScratchState) {
      this._initBriefCommanderPool();
    } else {
      this.commanderPool = UnitManager.rerollCommanderPool(this._cmdScratchState);
      this.selectedCommanderId = this.commanderPool[0]?.id || null;
    }
    this.renderBriefing();
    if (!this._isHidden('army-screen')) {
      this.renderArmyBuilder();
    }
    return true;
  }

  getSelectedCommander() {
    return (
      this.commanderPool.find((c) => c.id === this.selectedCommanderId) ||
      this.commanderPool[0] ||
      null
    );
  }

  getAttachmentsSpent() {
    let spent = 0;
    for (const [attId, cnt] of Object.entries(this.briefAttachments || {})) {
      const def = ATTACHMENTS[attId];
      if (def && cnt > 0) spent += def.cost * cnt;
    }
    return spent;
  }

  hideBriefing() {
    this._el('briefing-screen')?.classList.add('hidden');
  }

  showArmyBuilder() {
    this.hideBriefing();
    this._el('budget-warn-modal')?.classList.add('hidden');
    this._hideArmyBudgetToast();
    this._hideArmyRoleTooltip();
    this.armyFilterRole = null;
    this._showScreen('army-screen');
    this.applyArmyPreset('commander', false);
  }

  /**
   * Direct Hangar CTA: launch Free Battle Army Builder with the inspected unit pre-selected in roster!
   */
  openFreeBattleWithUnit(typeId) {
    const def = getUnitType(typeId);
    this.selectedScenarioId = 'free_battle';
    this.briefWeather = 'clear';
    if (def && def.faction && def.faction !== 'both') {
      this.briefFaction = def.faction;
    } else if (!this.briefFaction) {
      this.briefFaction = 'blue';
    }
    this.resetCommanderRerolls();
    this._initBriefCommanderPool();
    this.showArmyBuilder();
    if (def && !def.isHq && (def.cost || 0) > 0) {
      if ((this.armySelection[typeId] || 0) <= 0) {
        // Ensure budget room for the showcased unit by trimming the lowest-priority duplicate if needed
        const maxB = this.getArmyBudgetMax();
        const getSpent = () => UNIT_LIST.reduce((s, u) => s + (this.armySelection[u.id] || 0) * (u.cost || 0), 0);
        const trimOrder = ['inf', 'fpv', 'eng', 'rec', 'mor', 'ass', 'atg', 'apc', 'ew', 'mrl'];
        let guard = 0;
        while (maxB - getSpent() < def.cost && guard++ < 20) {
          const victim = trimOrder.find((id) => id !== typeId && (this.armySelection[id] || 0) > 0)
            || UNIT_LIST.find((u) => u.id !== typeId && (this.armySelection[u.id] || 0) > 0)?.id;
          if (!victim) break;
          this.armySelection[victim]--;
        }
        if (maxB - getSpent() >= def.cost) {
          this.armySelection[typeId] = (this.armySelection[typeId] || 0) + 1;
          this.activeArmyPreset = 'custom';
          this.renderArmyBuilder();
          this._flashArmyRosterPanel();
        }
      } else {
        this._flashArmyRosterPanel();
      }
    }
  }

  showGameScreen(options = {}) {
    this.hideBriefing();
    this.hideOpsBriefing();
    this.hideTutorial();
    this.hideSettingsModal();
    this._el('gameover-modal')?.classList.add('hidden');
    this._el('btn-return-aar')?.classList.add('hidden');
    this._el('combat-preview')?.classList.add('hidden');
    this._el('budget-warn-modal')?.classList.add('hidden');
    this._hideArmyBudgetToast();
    this._hideArmyRoleTooltip();
    this.hideIntelPopover();

    // RC3.8: Keep left HQ Support panel expanded by default on every battle start
    const hqAside = this._el('hq-strip');
    if (hqAside) {
      hqAside.classList.remove('hidden', 'collapsed', 'hq-strip-dimmed');
    }

    const titleEl = this._el('title-screen');
    const gameEl = this._el('game-screen');
    if (this._dissolveTimer) {
      clearTimeout(this._dissolveTimer);
      this._dissolveTimer = null;
    }
    if (titleEl) {
      titleEl.classList.add('hidden');
      titleEl.classList.remove('fp-dissolving');
      this._stopTitleBgAnim();
    }
    this.hideBootLoadingScreenImmediate();
    this._el('army-screen')?.classList.add('hidden');
    if (gameEl) gameEl.classList.remove('hidden');
    this._showScreen('game-screen');
  }

  showSettingsModal(graphicsMode = '3d', moveCamMode = null, opts = null) {
    this.hideBootLoadingScreenImmediate();
    const modal = this._el('settings-modal');
    if (!modal) return;
    if (moveCamMode) this._lastMoveCamMode = moveCamMode;
    this.syncSettingsModal(graphicsMode, this._lastMoveCamMode || 'mini_film', opts);
    modal.classList.remove('hidden');
  }

  hideSettingsModal() {
    this._el('settings-modal')?.classList.add('hidden');
  }

  isSettingsOpen() {
    const modal = this._el('settings-modal');
    return Boolean(modal && !modal.classList.contains('hidden'));
  }

  toggleDevTopBar(forceState = null) {
    const bar = this._el('dev-top-bar');
    if (!bar) return false;
    const currentlyHidden = bar.classList.contains('hidden');
    const wantVisible = typeof forceState === 'boolean' ? forceState : currentlyHidden;
    bar.classList.toggle('hidden', !wantVisible);
    return wantVisible;
  }

  syncSettingsModal(graphicsMode = '3d', moveCamMode = this._lastMoveCamMode || 'mini_film', opts = null) {
    this._lastGfxMode = graphicsMode;
    this._lastMoveCamMode = moveCamMode;
    if (opts && typeof opts === 'object') {
      this._lastSettingsOpts = { ...(this._lastSettingsOpts || {}), ...opts };
    }
    const sOpts = this._lastSettingsOpts || {};
    const animSpeed = Number(sOpts.animSpeed) || 1;
    const autoCycleOn = sOpts.autoCycleUnit !== false;
    const smartHqOn = sOpts.smartHqAuto !== false;
    const guideOn = sOpts.guideEnabled !== false;
    const lang = this.lang;
    const setTxt = (id, text) => {
      const el = this._el(id);
      if (el) el.textContent = text;
    };
    setTxt('set-title', t(lang, 'hud6a.tactics_modal_title'));
    setTxt('set-audio-label', t(lang, 'settings.audio_label'));
    setTxt('set-vol-master-lbl', t(lang, 'settings.vol_master'));
    setTxt('set-vol-radio-lbl', t(lang, 'settings.vol_radio'));
    setTxt('set-animspeed-label', t(lang, 'settings.anim_speed_label'));
    setTxt('set-spd-1-t', t(lang, 'settings.speed_1x'));
    setTxt('set-spd-15-t', t(lang, 'settings.speed_15x'));
    setTxt('set-spd-2-t', t(lang, 'settings.speed_2x'));
    setTxt('set-tactical-label', t(lang, 'settings.tactical_label'));
    setTxt('set-lang-label', t(lang, 'settings.lang_label'));
    setTxt('set-close-btn', t(lang, 'settings.close'));
    setTxt('set-return-menu-btn', t(lang, 'hud6a.return_menu'));
    setTxt('set-new-battle-btn', t(lang, 'hud6a.new_battle_btn'));
    setTxt('set-mute-btn', t(lang, this.muted ? 'hud.mute' : 'hud.unmute'));
    this._syncHud6aSoundBtn(lang);
    const newBattleBtn = this._el('set-new-battle-btn');
    if (newBattleBtn) {
      const inCombatScreen = Boolean(this._el('game-screen') && !this._el('game-screen').classList.contains('hidden'));
      newBattleBtn.classList.toggle('hidden', !inCombatScreen);
    }
    for (const [id, spd] of [['set-spd-1', 1], ['set-spd-15', 1.5], ['set-spd-2', 2]]) {
      this._el(id)?.classList.toggle('active', Math.abs(animSpeed - spd) < 0.05);
    }
    const acBtn = this._el('set-autocycle-btn');
    if (acBtn) {
      acBtn.textContent = t(lang, autoCycleOn ? 'hud.autocycle_on' : 'hud.autocycle_off');
      acBtn.classList.toggle('active-toggle', autoCycleOn);
    }
    const shBtn = this._el('set-smart-hq-btn');
    if (shBtn) {
      shBtn.textContent = t(lang, smartHqOn ? 'smart_hq.pill_on' : 'smart_hq.pill_off');
      shBtn.classList.toggle('active-toggle', smartHqOn);
      shBtn.classList.toggle('smart-hq-off', !smartHqOn);
    }
    const gdBtn = this._el('set-guide-btn');
    if (gdBtn) {
      gdBtn.textContent = t(lang, guideOn ? 'guide.on' : 'guide.off');
      gdBtn.classList.toggle('active-toggle', guideOn);
    }
    if (Number.isFinite(sOpts.masterVol)) {
      const mv = Math.round(sOpts.masterVol * 100);
      const mEl = this._el('set-master-vol');
      if (mEl) mEl.value = String(mv);
      const hmEl = this._el('hud-master-vol');
      if (hmEl) hmEl.value = String(mv);
    }
    if (Number.isFinite(sOpts.radioVol)) {
      const rv = Math.round(sOpts.radioVol * 100);
      const rEl = this._el('set-radio-vol');
      if (rEl) rEl.value = String(rv);
      const hrEl = this._el('hud-radio-vol');
      if (hrEl) hrEl.value = String(rv);
    }
  }

  showTutorial() {
    // Stage 2.47 (?v=247a): Legacy tutorial modal removed.
    return false;
  }

  hideTutorial() {
    this._el('tutorial-modal')?.classList.add('hidden');
  }

  // ── Title Screen & Procedural Diorama Thumbnails ──

  renderTitleScreen() {
    const lang = this.lang;
    this.syncBootLoadingScreen(lang);
    const tagEl = this._el('title-mode-tag');
    if (tagEl) tagEl.textContent = t(lang, 'app.tag');

    const headEl = this._el('title-heading');
    if (headEl) headEl.textContent = t(lang, 'menu.aaa_title');

    const subEl = this._el('title-subtitle');
    if (subEl) subEl.textContent = t(lang, 'menu.unified_subtitle');

    const langBtn = this._el('title-lang-btn');
    if (langBtn) {
      const isRu = lang.toLowerCase() === 'ru';
      langBtn.innerHTML = `<span class="lang-opt${isRu ? ' is-active' : ''}">RU</span><span class="lang-sep">/</span><span class="lang-opt${!isRu ? ' is-active' : ''}">EN</span>`;
      langBtn.setAttribute('aria-label', isRu ? 'Переключить язык на английский' : 'Switch language to Russian');
    }

    const begBtn = this._el('title-beginner-btn');
    if (begBtn) {
      begBtn.textContent = t(lang, this.beginnerMode ? 'beginner.on' : 'beginner.off');
      begBtn.classList.toggle('active-toggle', this.beginnerMode);
      begBtn.setAttribute('title', t(lang, 'beginner.toggle_title'));
    }
    const csBtn = this._el('title-cheatsheet-btn');
    if (csBtn) {
      csBtn.textContent = t(lang, 'hud.cheatsheet_btn');
    }
    const hBtn = this._el('title-hangar-btn');
    if (hBtn) {
      hBtn.textContent = t(lang, 'hangar.open_btn');
    }
    const mCdiffLbl = this._el('missions-cdiff-lbl');
    if (mCdiffLbl) {
      mCdiffLbl.textContent = `${t(lang, 'cdiff.title')}:`;
    }
    this._renderCombatDiffBar('missions-cdiff', this.briefCombatDifficulty || 'standard', lang);
    this.refreshMetaWidgets(lang);
    const pBtn = this._el('title-puzzles-btn');
    if (pBtn) {
      const pDone = Object.keys(this.progress?.puzzlesSolved || {}).length;
      pBtn.textContent = pDone > 0 ? `${t(lang, 'pz.open_btn')} (${pDone}/8)` : t(lang, 'pz.open_btn');
    }
    const crBtn = this._el('title-career-btn');
    if (crBtn) {
      crBtn.textContent = '';
      crBtn.classList.add('hidden');
    }
    if (!this._isHidden('career-modal')) {
      this.renderCareerProfile();
    }

    // Two Noble Primary Command Routes (Flagship Bakhmut Campaign + Emerald Quick Training)
    const hero = this._el('newbie-hero');
    const tutIds = TUTORIAL_SCENARIOS.map((sc) => sc.id);
    const doneCount = tutIds.filter((id) => this.progress?.completed?.[id]).length;
    const allDone = tutIds.length > 0 && doneCount >= tutIds.length;

    const setTxt = (id, text) => {
      const el = this._el(id);
      if (el) el.textContent = text;
    };

    if (hero) {
      hero.classList.toggle('hero-done', allDone);
      setTxt('title-subtitle', t(lang, 'menu.unified_subtitle'));

      // Unified 3D Main Menu: strict 7-button hierarchy
      // 1) Continue -> 2) Play Bakhmut -> 3) Load Game (WIP) -> 4) Training (WIP) -> 5) Campaign -> 6) Hangar (WIP) -> 7) Settings
      const contBtn = this._el('menu-continue-btn');
      const deployBtn = this._el('menu-route-bakhmut');
      const hasSaved = Boolean(loadActiveMatch()?.stateJson);
      if (contBtn) {
        contBtn.classList.remove('hidden');
        contBtn.setAttribute('aria-hidden', 'false');
        contBtn.disabled = !hasSaved;
        contBtn.setAttribute('aria-disabled', hasSaved ? 'false' : 'true');
        contBtn.classList.toggle('is-no-save', !hasSaved);
        contBtn.classList.remove('aaa-cta-solid');
      }
      if (deployBtn) {
        deployBtn.classList.add('aaa-cta-solid');
        deployBtn.classList.remove('aaa-cta-outline');
      }
      for (const showId of [
        'menu-load-btn',
        'menu-training-btn',
        'menu-campaign-btn',
        'menu-hangar-btn',
        'menu-settings-btn'
      ]) {
        const el = this._el(showId);
        if (el) {
          el.classList.remove('hidden');
          el.setAttribute('aria-hidden', 'false');
        }
      }
      for (const wipId of ['menu-load-btn', 'menu-training-btn', 'menu-campaign-btn', 'menu-hangar-btn']) {
        const wEl = this._el(wipId);
        if (wEl) {
          wEl.disabled = true;
          wEl.setAttribute('aria-disabled', 'true');
        }
      }
      for (const hideId of [
        'menu-dev-autobattle',
        'menu-veteran-roster-bar',
        'title-dev-unlock-btn',
        'missions-drawer',
        'training-drawer',
        'autobattle-drawer'
      ]) {
        this._el(hideId)?.classList.add('hidden');
      }
      setTxt('menu-campaign-label', t(lang, 'menu.play_bakhmut'));
      setTxt('menu-campaign-sub', t(lang, 'menu.play_bakhmut_sub'));
      setTxt('menu-load-label', t(lang, 'menu.load_game'));
      setTxt('menu-training-item-label', t(lang, 'menu.training_item'));
      setTxt('menu-hangar-label', t(lang, 'menu.hangar_item'));
      const wipTxt = t(lang, 'menu.in_dev_badge');
      setTxt('menu-load-badge', wipTxt);
      setTxt('menu-training-badge', wipTxt);
      setTxt('menu-campaign-badge', wipTxt);
      setTxt('menu-hangar-badge', wipTxt);
      setTxt('menu-dev-autobattle-label', t(lang, 'menu.aaa_dev_autobattle'));
      setTxt('menu-demo-label', t(lang, 'menu.aaa_demo'));
      setTxt('menu-free-label', t(lang, 'menu.aaa_free'));
      setTxt('menu-training-label', t(lang, 'menu.aaa_training'));
      setTxt('menu-settings-label', t(lang, 'menu.aaa_settings'));
      setTxt('menu-campaign-nav-label', t(lang, 'campaign.menu_btn'));

      const devFreeUnlocked = Boolean(this.progress?.settings?.devUnlockFreeBattle);
      const bakhmutWon = Boolean(this.progress?.completed?.bakhmut);
      const isFreeUnlocked = bakhmutWon || devFreeUnlocked;
      const freeBtn = this._el('menu-mode-free');
      const freeLockNote = this._el('menu-free-lock-note');
      if (freeLockNote) {
        freeLockNote.textContent = t(lang, 'menu.free_locked_sub');
        freeLockNote.classList.toggle('hidden', isFreeUnlocked);
      }
      if (freeBtn) {
        freeBtn.classList.toggle('is-locked', !isFreeUnlocked);
        freeBtn.setAttribute('aria-disabled', String(!isFreeUnlocked));
      }

      setTxt('ab-drawer-title', t(lang, 'autobattle.drawer_title'));
      setTxt('ab-drawer-sub', t(lang, 'autobattle.drawer_sub'));
      const renderAbCard = (id, titleKey, descKey, badgeTxt) => {
        const el = this._el(id);
        if (!el) return;
        el.innerHTML = `<span class="td-card-head"><span class="td-card-title">${t(lang, titleKey)}</span><span class="td-step-tag">${badgeTxt}</span></span><span class="td-card-desc">${t(lang, descKey)}</span>`;
      };
      renderAbCard('menu-ab-urban', 'autobattle.doc_urban', 'autobattle.doc_urban_desc', '01');
      renderAbCard('menu-ab-drone', 'autobattle.doc_drone', 'autobattle.doc_drone_desc', '02');
      renderAbCard('menu-ab-armor', 'autobattle.doc_armor', 'autobattle.doc_armor_desc', '03');
      renderAbCard('menu-ab-cycle', 'autobattle.cycle_all', 'autobattle.cycle_all_desc', '1→3');

      setTxt('train-drawer-title', t(lang, 'menu.train_drawer_title'));
      for (let li = 0; li < 3; li++) {
        const tutSc = TUTORIAL_SCENARIOS[li];
        const chip = this._el(`menu-tut-${li + 1}`);
        if (chip && tutSc) {
          const isDone = Boolean(this.progress?.completed?.[tutSc.id]);
          const scTitle = t(lang, tutSc.nameKey);
          const badge = isDone
            ? `<span class="td-done-tag"><svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4.5 12.5l5 5 10-10.5"/></svg>${t(lang, 'menu.tut_done_badge')}</span>`
            : `<span class="td-step-tag">0${li + 1}</span>`;
          chip.innerHTML = `<span class="td-card-head"><span class="td-card-title">${scTitle}</span>${badge}</span>`;
          chip.classList.toggle('done', isDone);
        }
      }

      const rotDone = Math.min(5, Object.keys(this.progress?.completed || {}).length);
      const rotStr = t(lang, 'menu.rotation_badge', { cur: Math.max(5 - rotDone, 0), max: 5 });
      setTxt('menu-rotation-badge', rotStr);

      const resetTutBtn = this._el('hero-reset-tut-btn');
      if (resetTutBtn) {
        resetTutBtn.textContent = t(lang, 'menu.tut_reset_short');
        resetTutBtn.classList.toggle('hidden', doneCount === 0);
      }
    }

    setTxt('missions-back-btn', t(lang, 'menu.missions_back'));

    const campTabBtn = this._el('tab-campaign-btn');
    const tutTabBtn = this._el('tab-tutorial-btn');
    if (campTabBtn) {
      campTabBtn.textContent = t(lang, 'title.tab_campaign');
      campTabBtn.classList.toggle('active', this.titleTab !== 'tutorial');
    }
    if (tutTabBtn) {
      tutTabBtn.textContent = t(lang, 'title.tab_tutorial');
      tutTabBtn.classList.toggle('active', this.titleTab === 'tutorial');
    }

    this._updateAudioButtons();

    const grid = this._el('scenario-grid');
    if (!grid) return;
    grid.innerHTML = '';

    const list = this.titleTab === 'tutorial' ? TUTORIAL_SCENARIOS : ALL_MAIN_SCENARIOS;
    const firstUndoneTutId =
      this.titleTab === 'tutorial'
        ? (TUTORIAL_SCENARIOS.find((ts) => !this.progress?.completed?.[ts.id])?.id || null)
        : null;

    list.forEach((sc, idx) => {
      const card = document.createElement('div');
      card.className =
        'scenario-card' +
        (sc.isTutorial ? ' tutorial-card' : idx === 0 ? ' flagship' : '');
      card.dataset.scenarioId = sc.id;
      card.setAttribute('role', 'button');
      card.setAttribute('tabindex', '0');

      const diffTagClass =
        sc.diff === 'easy' ? 'tag-green' : sc.diff === 'medium' ? 'tag-amber' : 'tag-red';
      const factionTagClass = sc.playerFaction === 'blue' ? 'tag-blue' : 'tag-red';
      const weatherDef = WEATHER[sc.defaultWeather] || WEATHER.clear;
      const lessonBadge = sc.isTutorial
        ? `<span class="tag tag-amber">${t(lang, 'tutorial.badge', { n: sc.lessonIndex || idx + 1 })}</span>`
        : `<span class="tag ${diffTagClass}">${t(lang, `diff.${sc.diff}.name`)}</span>`;

      const progRec = this.progress?.completed?.[sc.id] || null;
      const progBadge = progRec
        ? `<span class="sc-prog-badge" title="${t(lang, 'prog.best_turns', { turns: progRec.bestTurns })}">
             <span class="sc-prog-ok">${t(lang, sc.isTutorial ? 'tutorial.status_done' : 'prog.completed')}</span>
             <span class="sc-prog-stars">${'★'.repeat(progRec.stars)}${'☆'.repeat(3 - progRec.stars)}</span>
           </span>`
        : sc.isTutorial && sc.id === firstUndoneTutId
          ? `<span class="sc-prog-next">${t(lang, 'tutorial.status_next')}</span>`
          : '';

      card.classList.toggle('sc-done', Boolean(progRec));
      card.innerHTML = `
        <div class="sc-head">
          <canvas class="sc-thumb" width="84" height="50"></canvas>
          <div class="sc-title-col">
            <div class="sc-name-row">
              <div class="sc-name">${t(lang, sc.nameKey)}</div>
              ${progBadge}
            </div>
            <div class="sc-badges">
              ${lessonBadge}
              <span class="tag ${factionTagClass}">${t(lang, `faction.${sc.playerFaction}.short`)}</span>
              <span class="tag tag-cyan">${sc.defaultTimeOfDay === 'night' ? 'NGT' : weatherDef.code}</span>
            </div>
          </div>
        </div>
        <div class="sc-desc">${t(lang, sc.descKey)}</div>
      `;

      const thumb = card.querySelector('.sc-thumb');
      if (thumb) this._drawScenarioThumbnail(thumb, sc);

      const openCard = () => {
        this.handlers.onUiClick?.();
        this._openScenarioWithNewbieGuard(sc.id);
      };
      card.addEventListener('click', openCard);
      card.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          openCard();
        }
      });

      grid.appendChild(card);
    });

    if (!this._isHidden('title-screen')) {
      this._startTitleBgAnim();
    }
  }

  _startTutorialLesson() {
    // Stage 2.47 (?v=247a): Legacy tutorial lessons disabled.
    return false;
  }

  _openScenarioWithNewbieGuard(scenarioId) {
    // Stage 2.47 (?v=247a): Bypass legacy newbie tutorial guard directly into scenario briefing.
    this.showBriefing(scenarioId);
  }

  showNewbieGuard(scenarioId) {
    if (scenarioId) this.showBriefing(scenarioId);
  }

  hideNewbieGuard() {
    this._el('newbie-guard-modal')?.classList.add('hidden');
    this._pendingGuardScenarioId = null;
  }

  _drawScenarioThumbnail(canvas, sc) {
    const ctx = canvas.getContext('2d');
    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = sc.defaultWeather === 'winter_frost' ? '#202b36' : '#182918';
    ctx.fillRect(0, 0, w, h);

    if (sc.mapGen === 'highway_ambush') {
      ctx.fillStyle = '#1f3d1d';
      ctx.fillRect(0, 0, w, 14);
      ctx.fillRect(0, 36, w, 14);
      ctx.strokeStyle = '#6c757d';
      ctx.lineWidth = 6;
      ctx.beginPath();
      ctx.moveTo(0, 12);
      ctx.lineTo(w, 38);
      ctx.stroke();
      ctx.fillStyle = '#ef4444';
      for (let i = 0; i < 4; i++) ctx.fillRect(14 + i * 14, 15 + i * 5, 6, 4);
      ctx.fillStyle = '#3b82f6';
      ctx.fillRect(46, 6, 5, 4);
      ctx.fillRect(28, 39, 5, 4);
    } else if (sc.mapGen === 'urban' || sc.mapGen === 'siege') {
      ctx.fillStyle = '#2d3748';
      for (let gy = 4; gy < h - 4; gy += 11) {
        for (let gx = 4; gx < w - 4; gx += 12) {
          if ((gx + gy) % 3 !== 0) ctx.fillRect(gx, gy, 8, 7);
        }
      }
      ctx.strokeStyle = '#4a5568';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(0, h / 2);
      ctx.lineTo(w, h / 2);
      ctx.stroke();
    } else if (sc.mapGen === 'industrial') {
      ctx.fillStyle = '#4a5568';
      ctx.fillRect(28, 14, 28, 22);
      ctx.strokeStyle = '#8a949e';
      ctx.lineWidth = 2;
      ctx.strokeRect(18, 9, 48, 32);
    } else if (sc.mapGen === 'river') {
      ctx.fillStyle = '#1b4f8a';
      ctx.fillRect(0, 18, w, 14);
      ctx.fillStyle = '#9ca3af';
      ctx.fillRect(24, 17, 6, 16);
      ctx.fillRect(54, 17, 6, 16);
    } else if (sc.mapGen === 'defense') {
      ctx.strokeStyle = '#8a949e';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(6, 28);
      ctx.lineTo(w - 6, 28);
      ctx.moveTo(10, 38);
      ctx.lineTo(w - 10, 38);
      ctx.stroke();
    } else {
      ctx.fillStyle = '#254a24';
      ctx.beginPath();
      ctx.arc(24, 18, 10, 0, Math.PI * 2);
      ctx.arc(60, 32, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#6c757d';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(w / 2, 0);
      ctx.lineTo(w / 2, h);
      ctx.stroke();
    }

    ctx.strokeStyle = 'rgba(200, 210, 220,0.35)';
    ctx.strokeRect(0.5, 0.5, w - 1, h - 1);
  }

  _startTitleBgAnim() {
    // Dynamic 60 FPS Canvas 2D atmospheric layer (parallax, volumetric smoke, firelight,
    // embers/ash, hovering FPV drone, 1 Hz amber traffic light) over the street-level splash.
    // Zero extra WebGL contexts; auto-pauses on blur/hidden and cancels completely in battle.
    titleDiorama3d.stop();
    this._titleDioramaActive = false;
    titleMenuFx.start();
  }

  _stopTitleBgAnim() {
    titleDiorama3d.stop();
    this._titleDioramaActive = false;
    titleMenuFx.stop();
    if (this._titleAnimId) {
      cancelAnimationFrame(this._titleAnimId);
      this._titleAnimId = null;
    }
  }

  /**
   * Stage 5: Toggle Live 3D Showcase Cinema Demo Bar & Caption.
   */
  setCinemaDemoMode(active, caption = '') {
    const gs = this._el('game-screen');
    const bar = this._el('cinema-demo-bar');
    const pill = this._el('cinema-scene-pill');
    const curtain = this._el('cinema-demo-curtain');
    if (gs) {
      gs.classList.toggle('cinema-demo-mode', Boolean(active));
      gs.classList.toggle('demo-mode-active', Boolean(active));
    }
    if (bar) bar.classList.toggle('hidden', !active);
    this._updateAudioButtons();
    // Clean Demo frame: keep scene pill, tile telemetry & #center-ability-bar strictly hidden in demo mode!
    if (pill) pill.classList.add('hidden');
    if (active) {
      const cbarDemo = this._el('center-ability-bar');
      if (cbarDemo) {
        cbarDemo.classList.add('hidden');
        cbarDemo.innerHTML = '';
      }
      this._el('tile-info')?.classList.add('hidden');
      this._el('tile-telemetry')?.classList.add('hidden');
      this._el('enemy-turn-banner')?.classList.add('hidden');
      this._el('praise-toast')?.classList.add('hidden');
      this._el('click-feedback-toast')?.classList.add('hidden');
    }
    if (curtain && !active) curtain.style.opacity = '0';
    if (active) {
      this.hideAllTransientOverlays();
      const lang = this.lang || 'ru';
      const badge = this._el('demo-badge');
      const takeBtn = this._el('btn-demo-takeover');
      const exitBtn = this._el('btn-demo-exit');
      const capEl = this._el('demo-caption');
      if (badge) badge.textContent = t(lang, 'demo.badge');
      if (takeBtn) takeBtn.textContent = t(lang, 'demo.takeover');
      if (exitBtn) exitBtn.textContent = t(lang, 'demo.exit_esc');
      if (capEl && caption) capEl.textContent = caption;
      const pa = this._el('phase-announce');
      if (pa) pa.classList.remove('vis');
    }
  }

  updateCinemaDemoCaption(caption) {
    const capEl = this._el('demo-caption');
    if (capEl) capEl.textContent = caption || '';
  }

  updateCinemaDemoOverlay(transitionAlpha = 0, sceneNumber = 1, totalScenes = 5, shortLabel = '') {
    const curtain = this._el('cinema-demo-curtain');
    if (curtain) {
      curtain.style.opacity = String(Math.max(0, Math.min(0.95, transitionAlpha)).toFixed(3));
    }
    const numEl = this._el('cinema-scene-num');
    const lblEl = this._el('cinema-scene-label');
    if (numEl) numEl.textContent = `${sceneNumber}/${totalScenes}`;
    if (lblEl && shortLabel) lblEl.textContent = shortLabel;
  }

  // ── Briefing Modal ──

  renderBriefing() {
    const lang = this.lang;
    const sc = resolveScenarioById(this.selectedScenarioId) || SCENARIOS[0];
    if (!sc) return;

    this._el('br-title').textContent = t(lang, sc.nameKey);
    const brLangEl = this._el('br-lang-btn');
    if (brLangEl) brLangEl.textContent = lang.toUpperCase() === 'RU' ? 'EN / RU' : 'RU / EN';
    this._el('br-desc').textContent = t(lang, sc.descKey);
    this._el('br-obj-label').textContent = t(lang, 'briefing.objective');
    this._el('br-obj').textContent = t(lang, sc.objKey);
    this._el('br-tips-label').textContent = t(lang, 'briefing.tips');
    this._el('br-tips').textContent = t(lang, sc.tipsKey);

    const diffTagClass =
      sc.diff === 'easy' ? 'tag-green' : sc.diff === 'medium' ? 'tag-amber' : 'tag-red';
    this._el('br-meta').innerHTML = `
      <span class="tag ${diffTagClass}">${t(lang, `diff.${sc.diff}.name`)}</span>
      <span class="tag tag-amber">${sc.presetForces ? t(lang, 'briefing.preset_mode') : `${t(lang, 'army.budget')}: ${sc.budget}`}</span>
    `;

    this._el('br-diff-label').textContent = t(lang, 'briefing.difficulty');
    this._el('br-preset-label').textContent = t(lang, 'briefing.defense_preset');
    this._el('br-weather-label').textContent = t(lang, 'briefing.weather');
    this._el('br-faction-label').textContent = t(lang, 'briefing.faction');

    const mapSec = this._el('br-map-sec');
    const isTut = Boolean(sc.isTutorial);
    if (mapSec) {
      mapSec.classList.toggle('hidden', isTut);
      if (!isTut) {
        const mapLbl = this._el('br-map-label');
        if (mapLbl) mapLbl.textContent = t(lang, 'briefing.map_label');
        const btnBakh = this._el('br-map-bakhmut');
        if (btnBakh) {
          btnBakh.classList.toggle('active', sc.id === 'bakhmut');
          btnBakh.setAttribute('aria-checked', String(sc.id === 'bakhmut'));
          btnBakh.innerHTML = `<strong>${t(lang, 'briefing.map_bakhmut')}</strong><span>${t(lang, 'briefing.map_bakhmut_sub')}</span>`;
        }
        const btnOpen = this._el('br-map-free_battle');
        if (btnOpen) {
          btnOpen.classList.toggle('active', sc.id === 'free_battle');
          btnOpen.setAttribute('aria-checked', String(sc.id === 'free_battle'));
          btnOpen.innerHTML = `<strong>${t(lang, 'briefing.map_free_battle')}</strong><span>${t(lang, 'briefing.map_free_battle_sub')}</span>`;
        }
      }
    }

    const presetSel = this._el('br-defense-preset');
    if (presetSel) {
      const presetOrder = ['auto', 'crossfire_atgm', 'ew_fortress', 'roaming_arty', 'elastic_defense', 'etalon'];
      presetSel.innerHTML = presetOrder
        .filter((pid) => Boolean(DEFENSE_PRESETS[pid]))
        .map((pid) => {
          const pDef = DEFENSE_PRESETS[pid];
          return `<option value="${pid}" ${pid === (this.briefDefensePreset || 'auto') ? 'selected' : ''}>${t(lang, pDef.nameKey)}</option>`;
        })
        .join('');
    }

    const diffSel = this._el('br-diff');
    diffSel.innerHTML = Object.values(AI_DIFFICULTIES)
      .map(
        (d) =>
          `<option value="${d.id}" ${d.id === this.briefDifficulty ? 'selected' : ''}>${t(lang, d.nameKey)}</option>`
      )
      .join('');

    const weatherSel = this._el('br-weather');
    weatherSel.innerHTML = Object.values(WEATHER)
      .map(
        (w) =>
          `<option value="${w.id}" ${w.id === this.briefWeather ? 'selected' : ''}>${t(lang, w.nameKey)}</option>`
      )
      .join('');

    const factionSel = this._el('br-faction');
    factionSel.innerHTML = Object.values(FACTIONS)
      .map(
        (f) =>
          `<option value="${f.id}" ${f.id === this.briefFaction ? 'selected' : ''}>${t(lang, f.nameKey)}</option>`
      )
      .join('');
    factionSel.disabled = sc.id !== 'free_battle' && !!sc.presetForces;

    const wDef = WEATHER[this.briefWeather] || WEATHER.clear;
    const fDef = FACTIONS[this.briefFaction] || FACTIONS.blue;
    this._el('br-weather-note').textContent = `${t(lang, wDef.nameKey)}: ${t(lang, wDef.descKey)}`;
    this._el('br-faction-note').textContent = t(lang, fDef.doctrineKey);

    this._el('br-back-btn').textContent = t(lang, 'app.back');
    const customBtn = this._el('br-custom-btn');
    if (customBtn) {
      customBtn.textContent = t(lang, 'briefing.custom_army');
      customBtn.classList.add('hidden');
    }

    // RC3.8: Compact single-screen Scenarios modal (no vertical scroll, hidden legacy options use defaults)
    document.querySelector('.brief-settings')?.classList.add('hidden');
    document.querySelector('.brief-commander-sec')?.classList.add('hidden');
    document.querySelector('.brief-attach-sec')?.classList.add('hidden');
    document.querySelector('.brief-block.tips')?.classList.add('hidden');
    this._el('br-meta')?.classList.add('hidden');
    this._el('br-weather-note')?.classList.add('hidden');
    this._el('br-faction-note')?.classList.add('hidden');

    const brOpSec = this._el('br-opdiff-sec');
    if (brOpSec) {
      brOpSec.classList.toggle('hidden', isTut);
      if (!isTut) {
        const brOpTitle = this._el('br-opdiff-title');
        const brOpNote = this._el('br-opdiff-note');
        if (brOpTitle) brOpTitle.textContent = t(lang, 'opdiff.title');
        if (brOpNote) brOpNote.textContent = '';
        this._renderOpDiffCards('br-opdiff', this.briefOperationDifficulty || 'advantage', lang);
      }
    }

    const brCdiffSec = this._el('br-cdiff-sec');
    if (brCdiffSec) {
      brCdiffSec.classList.toggle('hidden', isTut);
      if (!isTut) {
        const lbl = this._el('br-cdiff-title');
        if (lbl) lbl.textContent = t(lang, 'cdiff.title');
        this._renderCombatDiffBar('br-cdiff', this.briefCombatDifficulty || 'standard', lang, 'br-cdiff-desc');
      }
    }

    const brSecObjSec = this._el('br-secobj-sec');
    if (brSecObjSec) {
      brSecObjSec.classList.toggle('hidden', isTut);
      if (!isTut) {
        const lbl = this._el('br-secobj-title');
        if (lbl) lbl.textContent = t(lang, 'secobj.title');
        const activeSecId = this.briefSecondaryObjective || getDefaultSecondaryObjectiveForScenario(sc.id);
        this._renderSecondaryObjBar('br-secobj', activeSecId, sc.id, lang, 'br-secobj-desc');
      }
    }

    const startBtn = this._el('br-start-btn');
    startBtn.textContent = isTut
      ? t(lang, 'tutorial.start_btn')
      : t(lang, 'briefing.start');
  }

  _renderBriefCommanderAndAttachments() {
    const lang = this.lang;
    const cmdTitle = this._el('br-cmd-title');
    if (cmdTitle) cmdTitle.textContent = t(lang, 'commander.section_title');
    const rerollBtn = this._el('br-cmd-reroll');
    if (rerollBtn) {
      const exhausted = this.cmdRerollsLeft <= 0;
      rerollBtn.disabled = exhausted;
      rerollBtn.classList.toggle('btn-limit-reached', exhausted);
      rerollBtn.textContent = exhausted
        ? t(lang, 'commander.reroll_exhausted', { max: this.cmdRerollMax })
        : t(lang, 'commander.reroll_count', { left: this.cmdRerollsLeft, max: this.cmdRerollMax });
      const tip = exhausted
        ? t(lang, 'commander.reroll_limit_tip', { max: this.cmdRerollMax })
        : t(lang, 'commander.reroll_hint', { left: this.cmdRerollsLeft, max: this.cmdRerollMax });
      rerollBtn.title = tip;
      if (rerollBtn.parentElement) rerollBtn.parentElement.title = exhausted ? tip : '';
    }

    const poolEl = this._el('br-cmd-pool');
    if (poolEl) {
      if (!this.commanderPool.length) this._initBriefCommanderPool();
      poolEl.innerHTML = '';
      for (const cmd of this.commanderPool) {
        const isSel = cmd.id === this.selectedCommanderId;
        const isRare = cmd.rarity === 'rare';
        const card = document.createElement('div');
        card.className = 'cmd-card' + (isSel ? ' selected' : '') + (isRare ? ' rare' : '');
        const rarCls = isRare ? 'tag-amber' : cmd.rarity === 'uncommon' ? 'tag-cyan' : '';
        card.innerHTML = `
          <div class="cmd-card-top">
            <span class="cmd-name">${t(lang, cmd.rankKey)} ${t(lang, cmd.callsignKey)}</span>
            <span class="tag ${rarCls}">${t(lang, `commander.rarity.${cmd.rarity}`)}</span>
          </div>
          <div class="cmd-trait">${t(lang, cmd.traitNameKey)}</div>
          <div class="cmd-desc">${t(lang, cmd.traitDescKey)}</div>
        `;
        card.addEventListener('click', () => {
          this.handlers.onUiClick?.();
          this.selectedCommanderId = cmd.id;
          this._renderBriefCommanderAndAttachments();
        });
        poolEl.appendChild(card);
      }
    }

    const attTitle = this._el('br-att-title');
    if (attTitle) attTitle.textContent = t(lang, 'attachment.section_title');
    const attBar = this._el('br-attach-bar');
    if (attBar) {
      attBar.innerHTML = '';
      for (const att of Object.values(ATTACHMENTS)) {
        const cnt = this.briefAttachments[att.id] || 0;
        const card = document.createElement('div');
        card.className = 'attach-card' + (cnt > 0 ? ' active' : '');
        card.innerHTML = `
          <div class="attach-head">
            <span class="attach-title">[${att.tag}] ${t(lang, att.nameKey)}</span>
            <span class="tag tag-amber">${att.cost}</span>
          </div>
          <div class="attach-desc">${t(lang, att.descKey)}</div>
          <div class="attach-ctrl">
            <span class="tag">${cnt > 0 ? `×${cnt}` : '0'}</span>
            <div class="uc-stepper">
              <button type="button" class="att-dec" ${cnt <= 0 ? 'disabled' : ''}>-</button>
              <span class="uc-count">${cnt}</span>
              <button type="button" class="att-inc" ${cnt >= 3 ? 'disabled' : ''}>+</button>
            </div>
          </div>
        `;
        card.querySelector('.att-dec')?.addEventListener('click', () => {
          if ((this.briefAttachments[att.id] || 0) > 0) {
            this.briefAttachments[att.id]--;
            this.handlers.onUiClick?.();
            this._renderBriefCommanderAndAttachments();
          }
        });
        card.querySelector('.att-inc')?.addEventListener('click', () => {
          if ((this.briefAttachments[att.id] || 0) < 3) {
            this.briefAttachments[att.id] = (this.briefAttachments[att.id] || 0) + 1;
            this.handlers.onUiClick?.();
            this._renderBriefCommanderAndAttachments();
          }
        });
        attBar.appendChild(card);
      }
    }
  }

  // ── Army Builder ──

  _resetArmySelection() {
    this.armySelection = {};
    this.armyFilterCategory = 'all';
    for (const u of UNIT_LIST) {
      this.armySelection[u.id] = 0;
    }
  }

  getArmyBudgetMax() {
    const sc = resolveScenarioById(this.selectedScenarioId);
    return sc?.budget || GAME_CONSTANTS.DEFAULT_BUDGET;
  }

  getArmySpent() {
    let spent = 0;
    for (const u of UNIT_LIST) {
      spent += (this.armySelection[u.id] || 0) * u.cost;
    }
    return spent;
  }

  getArmyTotalCount() {
    return Object.values(this.armySelection).reduce((sum, n) => sum + (n || 0), 0);
  }

  getArmySelectionList() {
    return UNIT_LIST.filter((u) => (this.armySelection[u.id] || 0) > 0).map((u) => ({
      typeId: u.id,
      count: this.armySelection[u.id]
    }));
  }

  _computePresetLoadout(presetId = 'commander') {
    const maxB = this.getArmyBudgetMax();
    const isRed = this.briefFaction === 'red';
    const sel = {};
    for (const u of UNIT_LIST) sel[u.id] = 0;
    let spent = 0;

    if (presetId === 'commander') {
      const cmd = this.getSelectedCommander();
      const group = UnitManager.buildCommanderBattlegroup(null, this.briefFaction, maxB, cmd?.traitId || null);
      for (const item of group) {
        const def = getUnitType(item.id);
        if (!def || def.isHq || def.cost <= 0) continue;
        sel[item.id] = (sel[item.id] || 0) + item.n;
        spent += def.cost * item.n;
      }
      return { selection: sel, spent, maxB };
    }

    // All BTG presets guarantee >= 2-3 frontline squads (Infantry / Assault / ATGM) to hold bridges & protect HQ!
    const PRESETS = {
      balanced: isRed
        ? ['inf', 'inf', 'ass', 'atg', 'rec', 'supply_truck', 'fpv', 'ew', 'apc', 'mor', 'fpv_fiber', 'tnk']
        : ['inf', 'inf', 'ass', 'atg', 'rec', 'supply_truck', 'fpv_fiber', 'ew', 'fpv', 'mor', 'rer_station', 'eng'],
      hq_hunters: isRed
        ? ['inf', 'inf', 'atg', 'rec', 'supply_truck', 'fpv_fiber', 'fpv', 'ew', 'rer_station', 'bmb', 'ass', 'fpv']
        : ['inf', 'inf', 'atg', 'rec', 'supply_truck', 'fpv_fiber', 'fpv', 'ew', 'rer_station', 'bmb', 'ass', 'fpv_fiber'],
      urban: isRed
        ? ['ass', 'ass', 'inf', 'inf', 'atg', 'mor', 'eng', 'supply_truck', 'rec', 'ew', 'fpv_fiber', 'apc']
        : ['ass', 'ass', 'inf', 'inf', 'atg', 'mor', 'eng', 'supply_truck', 'rec', 'ew', 'fpv_fiber', 'bmb']
    };

    const picks = PRESETS[presetId] || PRESETS.balanced;
    for (const id of picks) {
      const def = getUnitType(id);
      if (!def || def.isHq || def.cost <= 0) continue;
      if (def.faction !== 'both' && def.faction !== this.briefFaction) continue;
      if (maxB - spent >= def.cost) {
        sel[id] = (sel[id] || 0) + 1;
        spent += def.cost;
      }
    }
    return { selection: sel, spent, maxB };
  }

  applyArmyPreset(presetId = 'commander', flashRoster = true) {
    this._resetArmySelection();
    this.activeArmyPreset = presetId;
    const { selection } = this._computePresetLoadout(presetId);
    this.armySelection = selection;
    this._hideArmyBudgetToast();
    this.renderArmyBuilder();
    if (flashRoster) {
      this._flashArmyRosterPanel();
    }
  }

  startCustomScratchBuild() {
    this._resetArmySelection();
    this.activeArmyPreset = null;
    this._hideArmyBudgetToast();
    this.renderArmyBuilder();
    this._flashArmyRosterPanel();
  }

  _flashArmyRosterPanel() {
    const panel = this._el('army-roster-panel');
    if (!panel) return;
    panel.classList.remove('roster-flash');
    void panel.offsetWidth;
    panel.classList.add('roster-flash');
    clearTimeout(this._armyFlashTimer);
    this._armyFlashTimer = setTimeout(() => {
      panel.classList.remove('roster-flash');
    }, 950);
  }

  _hideArmyBudgetToast() {
    clearTimeout(this._armyToastTimer);
    clearTimeout(this._armyPulseTimer);
    this._el('army-budget-toast')?.classList.add('hidden');
    this._el('army-option-b')?.classList.remove('attention-pulse');
    this._el('army-roster-panel')?.classList.remove('attention-pulse');
  }

  _showArmyBudgetToast(anchorEl, neededCost) {
    const toast = this._el('army-budget-toast');
    if (!toast) return;
    const lang = this.lang;
    const rem = Math.max(0, this.getArmyBudgetMax() - this.getArmySpent());
    const msg =
      this.activeArmyPreset !== null
        ? t(lang, 'army.toast_preset_full')
        : t(lang, 'army.toast_budget_short', { rem, need: neededCost });

    toast.textContent = msg;
    toast.classList.remove('hidden');

    // Position neatly near the clicked '+' button / cursor, clamped within viewport
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1366;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
    const tw = Math.min(360, vw - 24);
    let left = vw * 0.5 - tw * 0.5;
    let top = 120;
    if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
      const r = anchorEl.getBoundingClientRect();
      left = Math.max(12, Math.min(vw - tw - 12, r.left - tw * 0.45));
      top = r.top > 96 ? r.top - 64 : r.bottom + 10;
      top = Math.max(12, Math.min(vh - 76, top));
    }
    toast.style.left = `${Math.round(left)}px`;
    toast.style.top = `${Math.round(top)}px`;

    // Highlight BOTH Option B ("Build from scratch") AND the right-hand Roster Panel
    const optB = this._el('army-option-b');
    const roster = this._el('army-roster-panel');
    optB?.classList.remove('attention-pulse');
    roster?.classList.remove('attention-pulse');
    if (optB) void optB.offsetWidth;
    optB?.classList.add('attention-pulse');
    roster?.classList.add('attention-pulse');

    clearTimeout(this._armyPulseTimer);
    this._armyPulseTimer = setTimeout(() => {
      optB?.classList.remove('attention-pulse');
      roster?.classList.remove('attention-pulse');
    }, 2000);

    clearTimeout(this._armyToastTimer);
    this._armyToastTimer = setTimeout(() => {
      toast.classList.add('hidden');
    }, 4200);
  }

  autoPickArmy() {
    this.applyArmyPreset(this.activeArmyPreset || 'commander', true);
  }

  _hideArmyRoleTooltip() {
    this._el('army-role-tooltip')?.classList.add('hidden');
  }

  _getRoleAvailableUnits(roleDef) {
    if (!roleDef || !Array.isArray(roleDef.unitIds)) return [];
    return UNIT_LIST.filter(
      (u) =>
        roleDef.unitIds.includes(u.id) &&
        !u.isHq &&
        u.cost > 0 &&
        (u.faction === 'both' || u.faction === this.briefFaction)
    );
  }

  _showArmyRoleTooltip(anchorEl, roleDef) {
    const tip = this._el('army-role-tooltip');
    if (!tip || !roleDef) return;
    const lang = this.lang;
    const sel = this.armySelection || {};

    // (a) Which units in current army currently cover this role
    const currentParts = [];
    for (const uid of roleDef.unitIds) {
      const qty = sel[uid] || 0;
      if (qty > 0) {
        const uDef = getUnitType(uid);
        if (uDef) currentParts.push(`${t(lang, uDef.nameKey)} ×${qty}`);
      }
    }
    if (roleDef.id === 'ew' && (roleDef.trenchEwCount || 0) > 0) {
      currentParts.push(t(lang, 'army.role_trench_ew_cover', { count: roleDef.trenchEwCount }));
    }
    const currentHtml = currentParts.length
      ? `<span class="rt-ok">${currentParts.join(', ')}</span>`
      : `<span class="rt-miss">${t(lang, 'army.role_tip_none')}</span>`;

    // (b) Battlefield risk without this role
    const riskText = t(lang, roleDef.riskKey);

    // (c) Units available to buy for this role
    const buyUnits = this._getRoleAvailableUnits(roleDef).map(
      (u) => `${t(lang, u.nameKey)} (${u.cost})`
    );
    const buyText = buyUnits.join(', ');

    tip.innerHTML = `
      <div class="rt-head ${roleDef.ok ? 'ok' : 'miss'}">
        <span>${roleDef.ok ? '✓' : '!'} ${t(lang, roleDef.labelKey)}</span>
        <span class="rt-status">${roleDef.ok ? `(${roleDef.count})` : t(lang, 'army.diag_empty_tag')}</span>
      </div>
      <div class="rt-row">
        <div class="rt-lbl">${t(lang, 'army.role_tip_current')}</div>
        <div class="rt-val">${currentHtml}</div>
      </div>
      <div class="rt-row">
        <div class="rt-lbl">${t(lang, 'army.role_tip_risk')}</div>
        <div class="rt-val rt-risk">${riskText}</div>
      </div>
      <div class="rt-row">
        <div class="rt-lbl">${t(lang, 'army.role_tip_buy')}</div>
        <div class="rt-val rt-buy">${buyText}</div>
      </div>
    `;
    tip.classList.remove('hidden');

    // Position neatly to the LEFT of the right-hand roster sensor (clamped within viewport)
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1366;
    const vh = typeof window !== 'undefined' ? window.innerHeight : 768;
    const tipRect = tip.getBoundingClientRect();
    const tw = tipRect.width || 310;
    const th = tipRect.height || 170;
    let left = vw - tw - 370;
    let top = 160;
    if (anchorEl && typeof anchorEl.getBoundingClientRect === 'function') {
      const r = anchorEl.getBoundingClientRect();
      // Prefer placing to the left of the right panel so it never covers the sensor list
      left = r.left - tw - 14;
      if (left < 12) left = Math.max(12, Math.min(vw - tw - 12, r.left));
      top = Math.max(12, Math.min(vh - th - 12, r.top - 24));
    }
    tip.style.left = `${Math.round(left)}px`;
    tip.style.top = `${Math.round(top)}px`;
  }

  getArmyRoleCoverage() {
    const sel = this.armySelection || {};
    const countOf = (ids) => ids.reduce((sum, id) => sum + (sel[id] || 0), 0);
    const trenchEwCount = this.briefAttachments?.trench_ew || 0;

    const reconIds = ['rec', 'rer_station', 'sat'];
    const antiArmorIds = ['atg', 'fpv', 'fpv_fiber', 'tnk', 'hel', 'aid', 'crm'];
    const infIds = ['inf', 'ass', 'par', 'eng'];
    const ewIds = ['ew'];
    const supIds = ['supply_truck'];

    const reconCnt = countOf(reconIds);
    const antiCnt = countOf(antiArmorIds);
    const infCnt = countOf(infIds);
    const ewCnt = countOf(ewIds) + trenchEwCount;
    const supCnt = countOf(supIds);

    return [
      {
        id: 'recon',
        unitIds: reconIds,
        count: reconCnt,
        ok: reconCnt > 0,
        labelKey: 'army.role_recon',
        warnKey: 'army.warn_no_recon',
        riskKey: 'army.role_risk_recon'
      },
      {
        id: 'antiarmor',
        unitIds: antiArmorIds,
        count: antiCnt,
        ok: antiCnt > 0,
        labelKey: 'army.role_antiarmor',
        warnKey: 'army.warn_no_antiarmor',
        riskKey: 'army.role_risk_antiarmor'
      },
      {
        id: 'infantry',
        unitIds: infIds,
        count: infCnt,
        ok: infCnt > 0,
        labelKey: 'army.role_infantry',
        warnKey: 'army.warn_no_infantry',
        riskKey: 'army.role_risk_infantry'
      },
      {
        id: 'ew',
        unitIds: ewIds,
        count: ewCnt,
        trenchEwCount,
        ok: ewCnt > 0,
        labelKey: 'army.role_ew',
        warnKey: 'army.warn_no_ew',
        riskKey: 'army.role_risk_ew'
      },
      {
        id: 'supply',
        unitIds: supIds,
        count: supCnt,
        ok: supCnt > 0,
        labelKey: 'army.role_supply',
        warnKey: 'army.warn_no_supply',
        riskKey: 'army.role_risk_supply'
      }
    ];
  }

  autoFillRemainingBudget() {
    const maxB = this.getArmyBudgetMax();
    const tryAdd = (id) => {
      const def = getUnitType(id);
      if (!def || def.isHq || def.cost <= 0) return false;
      if (def.faction !== 'both' && def.faction !== this.briefFaction) return false;
      if (maxB - this.getArmySpent() >= def.cost) {
        this.armySelection[id] = (this.armySelection[id] || 0) + 1;
        return true;
      }
      return false;
    };

    // 1. Plug missing tactical roles first
    const roles = this.getArmyRoleCoverage();
    const roleFillers = {
      supply: ['supply_truck'],
      recon: ['rec', 'rer_station'],
      antiarmor: ['fpv_fiber', 'atg', 'fpv'],
      infantry: ['ass', 'inf'],
      ew: ['ew']
    };
    for (const r of roles) {
      if (!r.ok) {
        for (const id of roleFillers[r.id] || []) {
          if (tryAdd(id)) break;
        }
      }
    }

    // 2. Spend leftover points cleanly on high-impact units
    const topUps =
      this.briefFaction === 'red'
        ? ['fpv_fiber', 'apc', 'mor', 'fpv', 'ass', 'inf', 'rec']
        : ['fpv_fiber', 'atg', 'bmb', 'fpv', 'ass', 'inf', 'rec'];
    let safety = 0;
    while (maxB - this.getArmySpent() >= 2 && safety++ < 24) {
      let added = false;
      for (const id of topUps) {
        if (tryAdd(id)) {
          added = true;
          break;
        }
      }
      if (!added) break;
    }
    this.renderArmyBuilder();
  }

  ensureFrontlineInfantryAndFill() {
    const maxB = this.getArmyBudgetMax();
    const infIds = ['inf', 'ass', 'par', 'eng'];
    const countInf = () => infIds.reduce((s, id) => s + (this.armySelection[id] || 0), 0);

    // Free up budget from non-essential support/duplicates if needed so at least 2 infantry squads fit
    const trimOrder = ['bmb', 'rer_station', 'ew', 'fpv', 'fpv_fiber', 'mor', 'tec', 'mrl', 'tnk', 'hel', 'apc'];
    while (countInf() < 2) {
      const rem = maxB - this.getArmySpent();
      if (rem >= 2) {
        this.armySelection.inf = (this.armySelection.inf || 0) + 1;
        continue;
      }
      let trimmed = false;
      for (const id of trimOrder) {
        if ((this.armySelection[id] || 0) > 0) {
          this.armySelection[id] -= 1;
          trimmed = true;
          break;
        }
      }
      if (!trimmed) break;
    }
    this.autoFillRemainingBudget();
  }

  showBudgetWarnModal(remaining) {
    const lang = this.lang;
    this._warnModalKind = 'budget';
    this._el('bw-title').textContent = t(lang, 'army.budget_warn_title');
    this._el('bw-body').textContent = t(lang, 'army.budget_warn_body', { rem: remaining });
    this._el('bw-back-btn').textContent = t(lang, 'app.back');
    this._el('bw-asis-btn').textContent = t(lang, 'army.budget_launch_as_is');
    this._el('bw-autofill-btn').textContent = t(lang, 'army.budget_autofill');
    this._el('budget-warn-modal')?.classList.remove('hidden');
  }

  showNoInfantryWarnModal() {
    const lang = this.lang;
    this._warnModalKind = 'no_infantry';
    this._el('bw-title').textContent = t(lang, 'army.no_inf_warn_title');
    this._el('bw-body').textContent = t(lang, 'army.no_inf_warn_body');
    this._el('bw-back-btn').textContent = t(lang, 'app.back');
    this._el('bw-asis-btn').textContent = t(lang, 'army.budget_launch_as_is');
    this._el('bw-autofill-btn').textContent = t(lang, 'army.no_inf_autofill');
    this._el('budget-warn-modal')?.classList.remove('hidden');
  }

  hideBudgetWarnModal() {
    this._el('budget-warn-modal')?.classList.add('hidden');
  }

  _launchCustomArmyNow() {
    this.hideBudgetWarnModal();
    this.handlers.onStartScenario?.({
      scenarioId: this.selectedScenarioId,
      difficulty: this.briefDifficulty,
      operationDifficulty: this.briefOperationDifficulty || 'advantage',
      combatDifficulty: this.briefCombatDifficulty || 'standard',
      secondaryObjectiveId: this.briefSecondaryObjective || null,
      defensePreset: this.briefDefensePreset || 'auto',
      weather: this.briefWeather,
      playerFaction: this.briefFaction,
      customSelection: this.getArmySelectionList(),
      commander: this.getSelectedCommander(),
      attachments: { ...this.briefAttachments }
    });
  }

  renderArmyBuilder() {
    const lang = this.lang;
    const maxB = this.getArmyBudgetMax();
    const spent = this.getArmySpent();
    const remaining = Math.max(0, maxB - spent);
    const count = this.getArmyTotalCount();
    const fDef = FACTIONS[this.briefFaction] || FACTIONS.blue;
    const wDef = WEATHER[this.briefWeather] || WEATHER.clear;
    const isPreset = this.activeArmyPreset !== null;

    // Header
    this._el('army-back-btn').textContent = t(lang, 'app.back');
    this._el('army-title').textContent = t(lang, 'army.title');
    this._el('army-budget-lbl').textContent = t(lang, 'army.budget');
    this._el('army-budget').textContent = String(remaining);
    this._el('army-budget-max').textContent = String(maxB);
    this._el('army-meta-pill').textContent = `${t(lang, fDef.shortKey)} | ${t(lang, wDef.nameKey)}`;
    this._el('army-auto-btn').textContent = t(lang, 'army.auto');
    this._el('army-lang-btn').textContent = lang.toUpperCase() === 'RU' ? 'EN / RU' : 'RU / EN';

    const modeBadge = this._el('army-mode-badge');
    if (modeBadge) {
      modeBadge.textContent = isPreset
        ? `${t(lang, 'army.mode_preset')}: ${t(lang, `army.preset_${this.activeArmyPreset}`)}`
        : t(lang, 'army.mode_custom');
      modeBadge.className = `tag ${isPreset ? 'tag-amber' : 'tag-cyan'}`;
    }

    // Yellow Advisor Orientation Banner
    const advLbl = this._el('army-advisor-lbl');
    const advTxt = this._el('army-advisor-txt');
    if (advLbl) advLbl.textContent = t(lang, 'army.advisor_label');
    if (advTxt) advTxt.textContent = t(lang, 'army.advisor_text');

    // Option A & Option B Headers
    const optATitle = this._el('army-option-a-title');
    const optBTitle = this._el('army-option-b-title');
    const scratchBtn = this._el('army-custom-scratch-btn');
    const scratchDesc = this._el('army-custom-scratch-desc');
    if (optATitle) optATitle.textContent = t(lang, 'army.option_a_title');
    if (optBTitle) optBTitle.textContent = t(lang, 'army.option_b_title');
    if (scratchBtn) scratchBtn.textContent = t(lang, 'army.option_b_btn');
    if (scratchDesc) scratchDesc.textContent = t(lang, 'army.option_b_desc', { max: maxB });

    this._el('army-option-a')?.classList.toggle('active-mode', isPreset);
    this._el('army-option-b')?.classList.toggle('active-mode', !isPreset);

    // 4 Rich One-Click Ready-Made Army Preset Cards (Option A)
    const presetsEl = this._el('army-presets-bar');
    if (presetsEl) {
      presetsEl.innerHTML = '';
      const presetDefs = [
        { id: 'commander', labelKey: 'army.preset_commander', descKey: 'army.preset_commander_desc', accent: 'amber' },
        { id: 'balanced', labelKey: 'army.preset_balanced', descKey: 'army.preset_balanced_desc', accent: 'green' },
        { id: 'hq_hunters', labelKey: 'army.preset_hq_hunters', descKey: 'army.preset_hq_hunters_desc', accent: 'cyan' },
        { id: 'urban', labelKey: 'army.preset_urban', descKey: 'army.preset_urban_desc', accent: 'olive' }
      ];
      for (const pr of presetDefs) {
        const preview = this._computePresetLoadout(pr.id);
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.presetId = pr.id;
        btn.className = `preset-card preset-${pr.accent}` + (this.activeArmyPreset === pr.id ? ' active' : '');
        btn.innerHTML = `
          <div class="pc-head">
            <span class="pc-title">${t(lang, pr.labelKey)}</span>
            <span class="pc-badge">${t(lang, 'army.preset_stack_badge', { spent: preview.spent, max: preview.maxB })}</span>
          </div>
          <div class="pc-desc">${t(lang, pr.descKey)}</div>
        `;
        btn.addEventListener('click', () => {
          this.handlers.onUiClick?.();
          this.applyArmyPreset(pr.id, true);
        });
        presetsEl.appendChild(btn);
      }
    }

    // Left Catalog Column Header + Compact Commander/Attachments Strip
    const catTitle = this._el('army-catalog-title');
    if (catTitle) catTitle.textContent = t(lang, 'army.catalog_title');

    const loadBar = this._el('army-loadout-bar');
    if (loadBar) {
      if (!this.commanderPool.length) this._initBriefCommanderPool();
      const cmd = this.getSelectedCommander();
      const cmdLabel = cmd
        ? `${t(lang, cmd.rankKey)} ${t(lang, cmd.callsignKey)} — ${t(lang, cmd.traitNameKey)}`
        : '';
      const attSummary = Object.values(ATTACHMENTS)
        .map((a) => `${a.tag}:${this.briefAttachments[a.id] || 0}`)
        .join(' | ');
      loadBar.innerHTML = `
        <span class="tag ${cmd?.rarity === 'rare' ? 'tag-amber' : 'tag-cyan'}">${t(lang, 'commander.section_title')}: ${cmdLabel}</span>
        <button class="btn btn-sm btn-cyan" id="army-cmd-reroll" type="button">${t(lang, 'commander.reroll')}</button>
        <span class="tag">${t(lang, 'attachment.section_title')}: ${attSummary}</span>
      `;
      loadBar.querySelector('#army-cmd-reroll')?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.rerollBriefCommanders();
      });
    }

    // Category tabs (clicking any category tab clears an active Role Filter)
    const catsEl = this._el('army-cats');
    catsEl.innerHTML = '';
    for (const cat of UNIT_CATEGORIES) {
      const btn = document.createElement('button');
      btn.type = 'button';
      const isCatActive = this.armyFilterRole === null && this.armyFilterCategory === cat;
      btn.className = 'btn btn-sm' + (isCatActive ? ' active-toggle' : '');
      btn.textContent = t(lang, `cat.${cat}`);
      btn.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.armyFilterRole = null;
        this.armyFilterCategory = cat;
        this._hideArmyRoleTooltip();
        this.renderArmyBuilder();
      });
      catsEl.appendChild(btn);
    }

    // Active Role Filter Banner above Catalog (when user clicked any of the 5 HQ Diagnostic sensors)
    const allRoles = this.getArmyRoleCoverage();
    const activeRoleDef = this.armyFilterRole
      ? allRoles.find((r) => r.id === this.armyFilterRole) || null
      : null;
    const roleBannerEl = this._el('army-role-filter-banner');
    if (roleBannerEl) {
      if (activeRoleDef) {
        const matchUnits = this._getRoleAvailableUnits(activeRoleDef);
        const unitNames = matchUnits.slice(0, 4).map((u) => t(lang, u.nameKey)).join(', ');
        this._el('army-role-filter-text').textContent = t(lang, 'army.role_filter_banner', {
          role: t(lang, activeRoleDef.labelKey),
          units: unitNames
        });
        this._el('army-role-filter-clear').textContent = t(lang, 'army.role_filter_clear');
        roleBannerEl.classList.remove('hidden');
      } else {
        roleBannerEl.classList.add('hidden');
      }
    }

    // Left Column: Unit Catalog Cards (filtered by Role if active, else by Category)
    const grid = this._el('army-grid');
    grid.innerHTML = '';
    const availableUnits = UNIT_LIST.filter((u) => {
      if (u.isHq || u.cost <= 0) return false;
      if (u.faction !== 'both' && u.faction !== this.briefFaction) return false;
      if (activeRoleDef) return activeRoleDef.unitIds.includes(u.id);
      return this.armyFilterCategory === 'all' || u.category === this.armyFilterCategory;
    });

    for (const u of availableUnits) {
      const pickedCount = this.armySelection[u.id] || 0;
      const canAfford = remaining >= u.cost;
      const card = document.createElement('div');
      card.className =
        'unit-card' +
        (pickedCount > 0 ? ' picked' : '') +
        (activeRoleDef ? ' role-match' : '');

      const linkTag =
        u.controlLink === 'fiber_optic'
          ? 'tag-cyan'
          : u.controlLink === 'radio'
            ? 'tag-amber'
            : u.controlLink === 'autonomous'
              ? 'tag-purple'
              : '';
      const ammoStr = u.ammo !== null ? `${t(lang, 'hud.ammo_label')}:${u.ammo}` : '';
      const batStr = u.battery !== null ? `${t(lang, 'hud.battery_label')}:${u.battery}` : '';

      card.innerHTML = `
        ${pickedCount > 0 ? `<div class="uc-in-army-badge">${t(lang, 'army.in_army_badge', { count: pickedCount })}</div>` : ''}
        <div class="uc-top">
          <canvas class="uc-preview" width="56" height="44"></canvas>
          <div class="uc-meta">
            <div class="uc-name-row">
              <span class="uc-name" title="${t(lang, u.nameKey)}">${t(lang, u.nameKey)}</span>
              <span class="uc-cost">${u.cost}</span>
            </div>
            <div class="uc-stats">
              <span class="gloss-term" data-gloss="hp">${this.beginnerMode ? t(lang, 'hud.stat_hp_plain') : t(lang, 'army.stat_hp')}:${u.hp}</span>
              <span class="gloss-term" data-gloss="ap">${this.beginnerMode ? t(lang, 'hud.stat_ap_plain') : t(lang, 'army.stat_ap')}:${u.ap}</span>
              <span class="gloss-term" data-gloss="range">${this.beginnerMode ? t(lang, 'hud.stat_range_plain') : t(lang, 'army.stat_range')}:${u.range}</span>
              <span class="gloss-term" data-gloss="dmg">${this.beginnerMode ? t(lang, 'hud.stat_dmg_plain') : t(lang, 'army.stat_dmg')}:${u.damage}</span>
            </div>
            <div class="uc-tags">
              <span class="tag">${t(lang, `chassis.${u.chassis}.name`).split('/')[0].trim()}</span>
              ${u.controlLink !== 'crew' ? `<span class="tag ${linkTag}" ${u.controlLink === 'fiber_optic' ? 'data-gloss="fpv_fiber"' : ''}>${t(lang, `link.${u.controlLink}.name`).split('(')[0].trim()}</span>` : ''}
              ${ammoStr ? `<span class="tag" data-gloss="ammo">${ammoStr}</span>` : ''}
              ${batStr ? `<span class="tag">${batStr}</span>` : ''}
            </div>
          </div>
        </div>
        <div class="uc-desc">${t(lang, u.descKey)}</div>
        ${buildMatchupHtml(u.id, lang, true)}
        <div class="uc-buy-row">
          <span class="tag ${u.faction === 'blue' ? 'tag-blue' : u.faction === 'red' ? 'tag-red' : ''}">${u.faction === 'both' ? t(lang, 'cat.' + u.category) : t(lang, `faction.${u.faction}.short`)}</span>
          <div class="uc-stepper">
            <button type="button" class="btn-dec" ${pickedCount === 0 ? 'disabled' : ''}>-</button>
            <span class="uc-count">${pickedCount}</span>
            <button type="button" class="btn-inc${canAfford ? '' : ' budget-locked'}" data-budget-locked="${canAfford ? 'false' : 'true'}">+</button>
          </div>
        </div>
      `;

      const preview = card.querySelector('.uc-preview');
      if (preview) drawUnitThumbnail(preview, u.id, this.briefFaction);

      card.querySelector('.btn-dec')?.addEventListener('click', () => {
        if ((this.armySelection[u.id] || 0) > 0) {
          this.armySelection[u.id]--;
          this.activeArmyPreset = null;
          this._hideArmyBudgetToast();
          this.handlers.onUiClick?.();
          this.renderArmyBuilder();
        }
      });
      card.querySelector('.btn-inc')?.addEventListener('click', (e) => {
        if (this.getArmyBudgetMax() - this.getArmySpent() >= u.cost) {
          this.armySelection[u.id] = (this.armySelection[u.id] || 0) + 1;
          this.activeArmyPreset = null;
          this._hideArmyBudgetToast();
          this.handlers.onUiClick?.();
          this.renderArmyBuilder();
        } else {
          this.handlers.onUiClick?.();
          this._showArmyBudgetToast(e.currentTarget, u.cost);
        }
      });

      grid.appendChild(card);
    }

    // Right Column: Fixed "YOUR ASSEMBLED ARMY (DEPLOYING STACKS)" Panel
    const rosterTitle = this._el('army-roster-title');
    const rosterSub = this._el('army-roster-sub');
    const clearBtn = this._el('army-clear-btn');
    const budgetText = this._el('army-roster-budget-text');
    const budgetFill = this._el('army-budget-fill');
    const countLabel = this._el('army-count-label');
    if (rosterTitle) rosterTitle.textContent = t(lang, 'army.roster_title');
    if (rosterSub) rosterSub.textContent = t(lang, 'army.roster_sub');
    if (clearBtn) {
      clearBtn.textContent = t(lang, 'army.clear_all');
      clearBtn.disabled = count === 0;
    }
    if (budgetText) {
      budgetText.textContent = t(lang, 'army.budget_free', { rem: remaining, max: maxB });
      budgetText.classList.toggle('is-full', remaining === 0);
    }
    if (budgetFill) {
      const pct = Math.min(100, Math.round((spent / Math.max(1, maxB)) * 100));
      budgetFill.style.width = `${pct}%`;
      budgetFill.classList.toggle('full', remaining === 0);
    }
    if (countLabel) {
      countLabel.textContent = t(lang, 'army.units_count', { count });
    }

    // Interactive HQ Auto-Diagnostics (5 Core Roles) inside right panel
    const diagTitle = this._el('army-diag-title');
    const diagSub = this._el('army-diag-sub');
    if (diagTitle) diagTitle.textContent = t(lang, 'army.diag_title');
    if (diagSub) diagSub.textContent = t(lang, 'army.diag_sub');

    const rolesEl = this._el('army-roles-bar');
    if (rolesEl) {
      rolesEl.innerHTML = '';
      for (const r of allRoles) {
        const isFiltered = this.armyFilterRole === r.id;
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.dataset.roleId = r.id;
        btn.className =
          `role-sensor ${r.ok ? 'ok' : 'miss'}` + (isFiltered ? ' active-filter' : '');
        const statusText = r.ok
          ? `(${r.count})`
          : t(lang, 'army.diag_empty_tag');
        btn.innerHTML = `
          <span class="rs-led"></span>
          <span class="rs-icon">${r.ok ? '✓' : '!'}</span>
          <span class="rs-label">${t(lang, r.labelKey)}</span>
          <span class="rs-count">${statusText}</span>
        `;
        btn.addEventListener('click', () => {
          this.handlers.onUiClick?.();
          this.armyFilterRole = this.armyFilterRole === r.id ? null : r.id;
          this._hideArmyRoleTooltip();
          this.renderArmyBuilder();
        });
        btn.addEventListener('mouseenter', () => this._showArmyRoleTooltip(btn, r));
        btn.addEventListener('focus', () => this._showArmyRoleTooltip(btn, r));
        btn.addEventListener('mouseleave', () => this._hideArmyRoleTooltip());
        btn.addEventListener('blur', () => this._hideArmyRoleTooltip());
        rolesEl.appendChild(btn);
      }
    }

    // Vertical List of ONLY Picked Stacks (with 2.5D HD icons & - / + / ✕)
    const pickedListEl = this._el('army-picked-list');
    if (pickedListEl) {
      pickedListEl.innerHTML = '';
      const pickedUnits = UNIT_LIST.filter((u) => (this.armySelection[u.id] || 0) > 0);
      if (pickedUnits.length === 0) {
        pickedListEl.innerHTML = `<div class="army-roster-empty">${t(lang, 'army.roster_empty')}</div>`;
      } else {
        for (const u of pickedUnits) {
          const qty = this.armySelection[u.id];
          const stackPts = qty * u.cost;
          const canAddMore = remaining >= u.cost;
          const row = document.createElement('div');
          row.className = 'roster-stack-row';
          row.innerHTML = `
            <canvas class="rs-thumb" width="44" height="34"></canvas>
            <div class="rs-info">
              <div class="rs-name" title="${t(lang, u.nameKey)}">${t(lang, u.nameKey)}</div>
              <div class="rs-pts">${t(lang, 'army.stack_pts', { count: qty, pts: stackPts })}</div>
            </div>
            <div class="rs-controls">
              <button type="button" class="rs-btn rs-dec" title="-">-</button>
              <button type="button" class="rs-btn rs-inc${canAddMore ? '' : ' budget-locked'}" data-budget-locked="${canAddMore ? 'false' : 'true'}" title="+">+</button>
              <button type="button" class="rs-btn rs-del" title="✕">✕</button>
            </div>
          `;
          const thumb = row.querySelector('.rs-thumb');
          if (thumb) drawUnitThumbnail(thumb, u.id, this.briefFaction);

          row.querySelector('.rs-dec')?.addEventListener('click', () => {
            if ((this.armySelection[u.id] || 0) > 0) {
              this.armySelection[u.id]--;
              this.activeArmyPreset = null;
              this._hideArmyBudgetToast();
              this.handlers.onUiClick?.();
              this.renderArmyBuilder();
            }
          });
          row.querySelector('.rs-inc')?.addEventListener('click', (e) => {
            if (this.getArmyBudgetMax() - this.getArmySpent() >= u.cost) {
              this.armySelection[u.id] = (this.armySelection[u.id] || 0) + 1;
              this.activeArmyPreset = null;
              this._hideArmyBudgetToast();
              this.handlers.onUiClick?.();
              this.renderArmyBuilder();
            } else {
              this.handlers.onUiClick?.();
              this._showArmyBudgetToast(e.currentTarget, u.cost);
            }
          });
          row.querySelector('.rs-del')?.addEventListener('click', () => {
            this.armySelection[u.id] = 0;
            this.activeArmyPreset = null;
            this._hideArmyBudgetToast();
            this.handlers.onUiClick?.();
            this.renderArmyBuilder();
          });

          pickedListEl.appendChild(row);
        }
      }
    }

    // Pinned Big Deploy CTA Button inside Right Panel
    const startBtn = this._el('army-start-btn');
    if (startBtn) {
      startBtn.textContent = count > 0
        ? t(lang, 'army.deploy_cta', { count })
        : t(lang, 'army.deploy_empty');
      startBtn.disabled = count === 0;
    }
  }

  // ── Active Battle HUD ──

  _isTrainingScenario(state) {
    return Boolean(state?.scenario?.isTutorial || state?.scenarioId === 'training_ground');
  }

  _resolveVisualTimeOfDay(state) {
    if (!state) return 'day';
    const scId = state.scenarioId || '';
    if (state.timeOfDay === 'night' || scId === 'bakhmut_polygon' || scId === 'bakhmut' || scId === 'avdiivka') {
      return 'night';
    }
    return state.timeOfDay || 'day';
  }

  showSmokeStatus(state, uiState, text) {
    clearTimeout(this._smokeStatusTimer);
    this._smokeStatusState = state;
    this._smokeStatus = text;
    this.updateHud(state, uiState);
    this._smokeStatusTimer = setTimeout(() => {
      this._smokeStatus = '';
      if (this._smokeStatusState === state) this.updateHud(state, uiState);
      this._smokeStatusState = null;
    }, 1600);
  }

  updateHud(state, uiState = {}) {
    if (this._smokeStatusState !== state || state.over) {
      clearTimeout(this._smokeStatusTimer);
      this._smokeStatusState = null;
      this._smokeStatus = '';
    }
    if (!state) return;
    this.lastState = state;
    this.lastUiState = uiState;
    const lang = state.lang || this.lang;
    this.lang = lang;
    const isTraining = this._isTrainingScenario(state);

    // Top Command Bar
    this._el('hud-brand').textContent = t(lang, 'app.title');
    this._el('hud-turn').textContent = t(lang, 'hud.turn', { turn: state.turn });
    const visualTod = this._resolveVisualTimeOfDay(state);
    const tDef = TIME_OF_DAY[visualTod] || TIME_OF_DAY.day;
    const timeEl = this._el('hud-time');
    if (timeEl) {
      timeEl.textContent = `${tDef.code} ${t(lang, tDef.nameKey)}`;
      timeEl.className = `tag tod-${tDef.id}`;
      timeEl.setAttribute('title', t(lang, tDef.descKey));
    }
    const wDef = WEATHER[state.weather] || WEATHER.clear;
    this._el('hud-weather').textContent = `${t(lang, 'hud.weather_label')}: ${t(lang, wDef.nameKey)}`;

    // Free Turn Active Squads Counter & Field HQ (КП) Integrity Badge
    const playerMobile = getAliveUnits(state, 'player').filter((u) => {
      const def = getUnitType(u.typeId);
      return def && !def.staticObj && !u.critWounded && u.embarkedInId == null;
    });
    const liveReadyCount = playerMobile.filter((u) => (u.ap || 0) > 0).length;
    const readySquads = liveReadyCount === 0
      ? 0
      : (typeof uiState.readySquadCount === 'number' ? Math.min(uiState.readySquadCount, liveReadyCount) : liveReadyCount);
    const activeBtn = this._el('hud-active-units');
    if (activeBtn) {
      activeBtn.textContent = readySquads > 0
        ? t(lang, 'hud.active_squads', { ready: readySquads, total: playerMobile.length })
        : t(lang, 'hud.active_squads_done', { total: playerMobile.length });
      activeBtn.setAttribute('title', t(lang, 'hud.active_squads_title'));
      activeBtn.classList.toggle('all-done', readySquads === 0);
      activeBtn.disabled = state.activeTeam !== 'player' || state.over || readySquads === 0;
    }

    const begOn = uiState.beginnerMode !== undefined ? uiState.beginnerMode !== false : this.beginnerMode;
    this.beginnerMode = begOn;
    const gameScreen = this._el('game-screen');
    if (gameScreen) {
      gameScreen.classList.toggle('simple-ui', begOn);
      gameScreen.classList.toggle('combat-clean-hud', !isTraining);
    }

    // Stage 5.1 Perf Fast-Path: when clean HUD-6A is active (CSS hides all 16 legacy panels via display:none !important),
    // skip rebuilding hidden legacy sidebar/inspector/roster/dock DOM trees to eliminate 8ms+ click-frame stutters!
    const isHud6aFast = Boolean(
      gameScreen &&
      gameScreen.classList.contains('hud-6a') &&
      !isTraining &&
      !uiState.cinemaDemoActive &&
      !uiState.autoBattleActive &&
      !this._activeIntelContact
    );
    if (isHud6aFast) {
      const inLabyrinthFast = Boolean(
        uiState.squadCamActive &&
        (state.scenarioId === BAKHMUT_POLYGON_ID || uiState.inLabyrinthQuarter)
      );
      const squadHudOnFast = Boolean(uiState.squadCamActive && !uiState.cinemaDemoActive && !state.over);
      if (!squadHudOnFast && uiState) uiState.squadRosterOpen = false;
      gameScreen.classList.toggle('squad-cam-mode', squadHudOnFast);
      gameScreen.classList.toggle('squad-roster-open', Boolean(squadHudOnFast && uiState.squadRosterOpen));
      const scUnitFast = state?.units?.find((x) => x && x.alive && x.uid === (uiState?.squadCamUnitId ?? state?.selectedUnitId));
      const isUavVigFast = Boolean(scUnitFast && ['uav', 'rec', 'fpv', 'fpv_fiber', 'bmb', 'hel', 'aid'].includes(scUnitFast.typeId));
      this.setSquadCamVignette(Boolean(uiState.squadCamActive && !isUavVigFast), Boolean(inLabyrinthFast && !isUavVigFast));
      const modeBannerFast = this._el('mode-banner');
      if (modeBannerFast) {
        const clickToastOpenFast = Boolean(!this._el('click-feedback-toast')?.classList.contains('hidden'));
        const mortarHintFast = this._computeMortarNoSpotBannerText(state, uiState, lang);
        const cancelBtnFast = this._el('btn-cancel-mode');
        if (state.activeActionMode && state.activeActionMode !== 'normal' && !clickToastOpenFast) {
          modeBannerFast.classList.remove('hidden');
          modeBannerFast.classList.remove('is-mortar-spot-hint');
          const modeKeyFast = state.activeActionMode === 'fpv_launch' && uiState.assaultWeaponMode === 'grenade'
            ? 'hud.mode_vog' : `hud.mode_${state.activeActionMode}`;
          const modeTxtFast = t(lang, modeKeyFast);
          const isRawFast = !modeTxtFast || modeTxtFast === modeKeyFast || /^hud\.mode_/i.test(modeTxtFast);
          const mTxtEl = this._el('mode-banner-text');
          if (mTxtEl) mTxtEl.textContent = isRawFast ? t(lang, 'hud.mode_normal') : modeTxtFast;
          if (cancelBtnFast) cancelBtnFast.classList.remove('hidden');
        } else if (mortarHintFast && !clickToastOpenFast) {
          modeBannerFast.classList.remove('hidden');
          modeBannerFast.classList.add('is-mortar-spot-hint');
          const mTxtEl = this._el('mode-banner-text');
          if (mTxtEl) mTxtEl.textContent = mortarHintFast;
          if (cancelBtnFast) cancelBtnFast.classList.add('hidden');
        } else {
          modeBannerFast.classList.add('hidden');
          modeBannerFast.classList.remove('is-mortar-spot-hint');
          if (cancelBtnFast) cancelBtnFast.classList.remove('hidden');
          if (clickToastOpenFast && state.activeActionMode && state.activeActionMode !== 'normal') {
            modeBannerFast.dataset.suppressedByToast = '1';
          }
        }
      }
      this._updateHud6a(state, uiState);
      return;
    }

    const easyNextBtn = this._el('btn-easy-next');
    if (easyNextBtn) {
      const hideAdviceBtn = Boolean(uiState.cinemaDemoActive || uiState.isDemoMode || uiState.autoBattleActive);
      easyNextBtn.classList.toggle('hidden', hideAdviceBtn);
      const adviceShowing = Boolean(
        !hideAdviceBtn &&
        state.activeTeam === 'player' &&
        !state.over &&
        uiState.guideStep &&
        uiState.guideOnDemand
      );
      easyNextBtn.textContent = t(lang, adviceShowing ? 'simple.hide_advice' : 'simple.next_action');
      easyNextBtn.disabled = hideAdviceBtn || state.activeTeam !== 'player' || state.over;
      easyNextBtn.classList.toggle('guide-active-toggle', adviceShowing);
      easyNextBtn.classList.remove('idle-nudge');
      if (this._idleHintTimer) {
        clearTimeout(this._idleHintTimer);
        this._idleHintTimer = null;
      }
      if (state.scenarioId === 'tut_1_fpv' && state.activeTeam === 'player' && !state.over) {
        this._idleHintTimer = setTimeout(() => {
          easyNextBtn.classList.add('idle-nudge');
        }, 10000);
      }
    }
    const moreBtn = this._el('btn-more-settings');
    if (moreBtn) {
      moreBtn.textContent = t(lang, 'simple.more_settings');
    }

    // RC3.8: HQ HP moved directly onto the 2D ШТАБ / HQ map markers; top HUD bar stays clean
    const hqEl = this._el('hud-hq-status');
    if (hqEl) {
      hqEl.classList.add('hidden');
      hqEl.textContent = '';
    }

    const isPlayerTurn = state.activeTeam === 'player' && !state.over && !uiState?.aiRunning;
    const isEnemyTurnNow = Boolean(!isPlayerTurn && !state.over && !uiState?.cinemaDemoActive);
    const gsEl = this._el('game-screen');
    if (gsEl) gsEl.classList.toggle('enemy-turn-active', isEnemyTurnNow);
    const etBanner = this._el('enemy-turn-banner');
    if (etBanner) {
      etBanner.textContent = t(lang, 'hud.enemy_turn_banner');
      etBanner.classList.toggle('hidden', !isEnemyTurnNow);
    }
    const endBtn = this._el('btn-end-turn');
    const endNudge = this._el('end-turn-nudge');
    const conveyor5Active = Boolean(uiState.tactState?.enabled && uiState.tactState.mode !== 'free' && !uiState.cinemaDemoActive);
    if (gsEl) gsEl.classList.toggle('conveyor-5step-active', conveyor5Active);
    const selForEnd = getSelectedUnit(state);
    const selDefForEnd = selForEnd ? getUnitType(selForEnd.typeId) : null;
    const selectedUnitZeroAp = Boolean(
      isPlayerTurn &&
      selForEnd &&
      selForEnd.alive &&
      selForEnd.team === 'player' &&
      !selDefForEnd?.staticObj &&
      (selForEnd.ap || 0) <= 0
    );
    const allZeroAp = isPlayerTurn && playerMobile.length > 0 && playerMobile.every((u) => Math.floor(u.ap || 0) <= 0);
    const allDoneReady = isPlayerTurn && (readySquads === 0 || allZeroAp) && playerMobile.length > 0;
    const pulseEndTurn = isPlayerTurn && !conveyor5Active && (allDoneReady || selectedUnitZeroAp);
    if (endBtn) {
      endBtn.textContent = t(lang, begOn ? 'simple.end_turn' : 'hud.end_turn');
      endBtn.disabled = !isPlayerTurn;
      endBtn.classList.toggle('hidden', conveyor5Active && state.scenarioId !== 'bakhmut_polygon');
      endBtn.classList.toggle('end-turn-ready', pulseEndTurn);
      endBtn.classList.toggle('end-turn-ready-pulse', pulseEndTurn);
      const allDonePulse = isPlayerTurn && !conveyor5Active && allDoneReady;
      endBtn.dataset.allDonePulse = allDonePulse ? '1' : '';
      endBtn.classList.toggle('guide-pulse', allDonePulse);
    }
    if (endNudge) {
      endNudge.textContent = t(lang, 'rhythm.end_turn_nudge');
      endNudge.classList.toggle('hidden', !isTraining || !allDoneReady || conveyor5Active);
    }

    const undoBtn = this._el('btn-undo-step');
    if (undoBtn) {
      const canUndo = Boolean(uiState.canUndoStep && isPlayerTurn);
      undoBtn.textContent = t(lang, 'undo.btn');
      undoBtn.disabled = !canUndo;
      undoBtn.classList.toggle('btn-amber', canUndo);
      const undoTip = canUndo
        ? t(lang, 'undo.btn')
        : t(lang, uiState.undoBlockedReason || 'undo.blocked_empty');
      undoBtn.setAttribute('title', undoTip);
    }

    // Step 7.1: Strictly hide legacy top #turn-sequence-bar ("Огневой удар / 4 Снабжение") in all modes so UAV telemetry stays clean!
    const rhythmBar = this._el('turn-rhythm-bar');
    if (rhythmBar) {
      rhythmBar.classList.add('hidden');
    }
    const seqBar = this._el('turn-sequence-bar');
    if (seqBar) {
      seqBar.classList.add('hidden');
      seqBar.innerHTML = '';
    }
    this._renderInitiativeStrip(state, uiState);
    const bgBtn = this._el('btn-battle-guide');
    const bgLbl = this._el('btn-battle-guide-lbl');
    if (bgLbl) bgLbl.textContent = t(lang, 'hud.battle_guide_btn');
    if (bgBtn) bgBtn.title = t(lang, 'hud.battle_guide_title');
    if (this.battleGuide?.isOpen()) {
      this.battleGuide._state = state;
      this.battleGuide.render();
    }

    const begBtn = this._el('btn-beginner-mode');
    if (begBtn) {
      begBtn.textContent = t(lang, begOn ? 'simple.mode_simple' : 'simple.mode_pro');
      begBtn.classList.toggle('active-toggle', begOn);
      begBtn.setAttribute('title', t(lang, 'beginner.toggle_title'));
    }

    const gfxBtn = this._el('btn-gfx-mode');
    const gfxMode = uiState.graphicsMode || '3d';
    if (gfxBtn) {
      const key = gfxMode === '3d' ? 'gfx.mode_3d' : gfxMode === 'hd25d' ? 'gfx.hd25d' : 'gfx.schematic';
      gfxBtn.textContent = t(lang, key);
      gfxBtn.setAttribute('title', t(lang, 'gfx.toggle_title'));
      gfxBtn.classList.toggle('active-hd', gfxMode === 'hd25d');
      gfxBtn.classList.toggle('active-3d', gfxMode === '3d');
      gfxBtn.dataset.gfxMode = gfxMode;
    }
    const gMin = this._el('btn-gfx-min');
    const gMed = this._el('btn-gfx-med');
    const gUlt = this._el('btn-gfx-ultra');
    if (gMin) {
      gMin.textContent = t(lang, 'hud.gfx_min');
      gMin.title = `${t(lang, 'settings.gfx_min_t')} — ${t(lang, 'settings.gfx_min_d')}`;
      gMin.classList.toggle('active', gfxMode === 'schematic');
    }
    if (gMed) {
      gMed.textContent = t(lang, 'hud.gfx_med');
      gMed.title = `${t(lang, 'settings.gfx_med_t')} — ${t(lang, 'settings.gfx_med_d')}`;
      gMed.classList.toggle('active', gfxMode === 'hd25d');
    }
    if (gUlt) {
      gUlt.textContent = t(lang, 'hud.gfx_ultra');
      gUlt.title = `${t(lang, 'settings.gfx_ultra_t')} — ${t(lang, 'settings.gfx_ultra_d')}`;
      gUlt.classList.toggle('active', gfxMode === '3d');
    }

    // Compact Top-Bar Graphics Popover Button (monochrome SVG gear, zero emoji)
    const gfxPopLbl = this._el('btn-gfx-popover-lbl');
    if (gfxPopLbl) {
      const modeName = gfxMode === '3d'
        ? t(lang, 'settings.gfx_ultra_t')
        : gfxMode === 'hd25d'
          ? t(lang, 'settings.gfx_med_t')
          : t(lang, 'settings.gfx_min_t');
      gfxPopLbl.textContent = t(lang, 'hud.gfx_popover_lbl', { mode: modeName });
    }
    const popPresetLbl = this._el('gfx-pop-preset-lbl');
    if (popPresetLbl) popPresetLbl.textContent = t(lang, 'settings.gfx_label');
    const popCamsLbl = this._el('gfx-pop-cams-lbl');
    if (popCamsLbl) popCamsLbl.textContent = t(lang, 'hud.gfx_pop_cams');
    const popMoveBtn = this._el('gfx-pop-movecam');
    if (popMoveBtn) {
      const mc = uiState.moveCamMode || 'mini_film';
      popMoveBtn.textContent = t(lang, mc === 'hq' ? 'hud.movecam_hq' : mc === 'assault_only' ? 'hud.movecam_assault' : 'hud.movecam_film');
      popMoveBtn.classList.toggle('active-toggle', mc !== 'hq');
    }
    const popDuelBtn = this._el('gfx-pop-duelcam');
    if (popDuelBtn) {
      const dOn = uiState.duelCamEnabled === true;
      popDuelBtn.textContent = t(lang, dOn ? 'hud.duelcam_on' : 'hud.duelcam_off');
      popDuelBtn.classList.toggle('active-toggle', dOn);
    }
    const popFpvBtn = this._el('gfx-pop-fpv');
    if (popFpvBtn) {
      const pOn = uiState.pipEnabled !== false;
      popFpvBtn.textContent = t(lang, pOn ? 'hud.pip_on' : 'hud.pip_off');
      popFpvBtn.classList.toggle('active-toggle', pOn);
    }

    // Semi-Auto "Smart HQ [ON/OFF]" Pill + Conveyor Mode + Rear Supply Cut-Off + Auto-Battle Toggle
    const smartBtn = this._el('btn-smart-hq');
    if (smartBtn) {
      const sOn = uiState.smartHqAuto !== false;
      smartBtn.textContent = t(lang, sOn ? 'smart_hq.pill_on' : 'smart_hq.pill_off');
      smartBtn.classList.toggle('active-toggle', sOn);
      smartBtn.classList.toggle('smart-hq-off', !sOn);
      smartBtn.setAttribute('aria-pressed', String(sOn));
      smartBtn.disabled = false;
      smartBtn.title = t(lang, 'smart_hq.pill_title');
    }

    const convBtn = this._el('btn-conveyor-mode');
    if (convBtn) {
      const cMode = uiState.tactState?.mode || uiState.conveyorMode || 'strict';
      const cKey = cMode === 'flexible'
        ? 'conveyor.mode_flexible'
        : cMode === 'free'
          ? 'conveyor.mode_free'
          : 'conveyor.mode_strict';
      convBtn.textContent = t(lang, cKey);
      convBtn.dataset.mode = cMode;
      convBtn.classList.toggle('active-toggle', cMode !== 'free');
      convBtn.title = t(lang, 'conveyor.mode_tip');
      convBtn.classList.toggle('hidden', Boolean(uiState.cinemaDemoActive || state.scenario?.isTutorial || state.scenario?.isPuzzle));
    }

    const rearBtn = this._el('btn-rear-supply-toggle');
    if (rearBtn) {
      const rearOn = uiState.rearSupplyAuto === true;
      rearBtn.textContent = t(lang, rearOn ? 'rear.toggle_auto' : 'rear.toggle_stop');
      rearBtn.dataset.rear = rearOn ? 'auto' : 'stop';
      rearBtn.classList.toggle('active-toggle', rearOn);
      rearBtn.classList.toggle('rear-stopped', !rearOn);
      rearBtn.setAttribute('aria-pressed', String(rearOn));
      rearBtn.title = t(lang, 'rear.toggle_tip');
      rearBtn.classList.toggle('hidden', Boolean(uiState.cinemaDemoActive || state.scenario?.isTutorial || state.scenario?.isPuzzle));
    }

    const isDemoModeNow = Boolean(uiState.cinemaDemoActive || uiState.isDemoMode);
    const abActive = Boolean((uiState.autoBattleActive || uiState.isSpectatorAutoBattle) && !isDemoModeNow && !state.over);
    if (gsEl) {
      gsEl.classList.toggle('autobattle-active', abActive);
      gsEl.classList.toggle('demo-mode-active', isDemoModeNow);
    }
    if (abActive || isDemoModeNow) {
      const cbarHide = this._el('center-ability-bar');
      if (cbarHide) {
        cbarHide.classList.add('hidden');
        cbarHide.innerHTML = '';
      }
    }
    const ctrlModeEl = this._el('hud-ctrl-mode');
    if (ctrlModeEl) {
      ctrlModeEl.textContent = t(lang, abActive ? 'hud.mode_auto' : 'hud.mode_manual');
      ctrlModeEl.className = abActive ? 'tag tag-amber' : 'tag tag-green';
    }
    const abToggleBtn = this._el('btn-autobattle-toggle');
    const abDocSel = this._el('select-autobattle-doc');
    const abCurDoc = getAutoBattleDoctrine(uiState.autoBattleDoctrine || 'urban_assault');
    if (abToggleBtn) {
      abToggleBtn.textContent = t(lang, abActive ? 'testbar.takeover' : 'testbar.auto');
      abToggleBtn.classList.toggle('active-toggle', abActive);
      abToggleBtn.setAttribute('aria-pressed', String(abActive));
    }
    const etSel = this._el('select-etalon-seed');
    if (etSel) {
      const oDef = this._el('opt-etalon-default');
      const oA = this._el('opt-etalon-a');
      const oB = this._el('opt-etalon-b');
      const oC = this._el('opt-etalon-c');
      if (oDef) oDef.textContent = t(lang, 'etalon.select_default');
      if (oA) oA.textContent = t(lang, 'etalon.seed_a.label');
      if (oB) oB.textContent = t(lang, 'etalon.seed_b.label');
      if (oC) oC.textContent = t(lang, 'etalon.seed_c.label');
      const curEt = uiState.activeEtalonSeed || '';
      if (etSel.value !== curEt) etSel.value = curEt;
    }
    const presetSel = this._el('select-defense-preset');
    if (presetSel) {
      const oEt = this._el('opt-preset-etalon');
      const oAu = this._el('opt-preset-auto');
      const oCr = this._el('opt-preset-crossfire');
      const oEw = this._el('opt-preset-ew');
      const oAr = this._el('opt-preset-arty');
      const oEl = this._el('opt-preset-elastic');
      if (oEt) oEt.textContent = t(lang, 'preset.etalon.name');
      if (oAu) oAu.textContent = t(lang, 'preset.auto.name');
      if (oCr) oCr.textContent = t(lang, 'preset.crossfire_atgm.name');
      if (oEw) oEw.textContent = t(lang, 'preset.ew_fortress.name');
      if (oAr) oAr.textContent = t(lang, 'preset.roaming_arty.name');
      if (oEl) oEl.textContent = t(lang, 'preset.elastic_defense.name');
      const curPr = state?.defensePresetMode || state?.defensePreset || 'auto';
      if (presetSel.value !== curPr) presetSel.value = curPr;
    }
    const testPauseBtn = this._el('btn-test-pause');
    if (testPauseBtn) {
      const isPausedNow = Boolean(uiState.autoBattlePaused || uiState.manualTestPaused);
      testPauseBtn.textContent = t(lang, isPausedNow ? 'testbar.resume' : 'testbar.pause');
      testPauseBtn.classList.toggle('is-paused', isPausedNow);
    }
    const testStepBtn = this._el('btn-test-step');
    if (testStepBtn) {
      testStepBtn.textContent = t(lang, 'testbar.step');
      testStepBtn.disabled = Boolean(state.over || uiState.aiRunning);
    }
    if (abDocSel) {
      const optU = this._el('opt-ab-urban');
      const optD = this._el('opt-ab-drone');
      const optA = this._el('opt-ab-armor');
      if (optU) optU.textContent = t(lang, 'autobattle.doc_urban_short');
      if (optD) optD.textContent = t(lang, 'autobattle.doc_drone_short');
      if (optA) optA.textContent = t(lang, 'autobattle.doc_armor_short');
      if (abDocSel.value !== abCurDoc.id) abDocSel.value = abCurDoc.id;
    }

    // Compact top-right Auto-Battle Viewer Pill (hidden in HUD-6a where #hud6a-autobattle-btn lives in #hud6a-cam-dock)
    const abPill = this._el('autobattle-hud-pill');
    if (abPill) {
      const isHud6aMode = Boolean(gsEl?.classList?.contains('hud-6a'));
      abPill.classList.toggle('hidden', !abActive || isHud6aMode);
      abPill.classList.toggle('is-paused', Boolean(uiState.autoBattlePaused));
      if (abActive) {
        const actionTxt = this._smokeStatus || (uiState.autoBattlePaused
          ? t(lang, 'autobattle.status_paused')
          : state.activeTeam !== 'player' || uiState.aiRunning
            ? t(lang, 'autobattle.status_enemy_turn')
            : (uiState.autoBattleStatus || t(lang, 'autobattle.status_thinking')));
        const stEl = this._el('ab-hud-status');
        if (stEl) {
          stEl.textContent = t(lang, 'autobattle.hud_header', {
            n: abCurDoc.num,
            turn: state.turn || 1,
            tact: uiState.tactState?.currentTact || 1,
            action: actionTxt
          });
        }
        const pBtn = this._el('ab-btn-pause');
        if (pBtn) pBtn.textContent = t(lang, uiState.autoBattlePaused ? 'autobattle.btn_resume' : 'autobattle.btn_pause');
        const cBtn = this._el('ab-btn-cycle-doc');
        if (cBtn) cBtn.textContent = t(lang, 'autobattle.btn_cycle_doc');
        const tkBtn = this._el('ab-btn-takeover');
        if (tkBtn) tkBtn.textContent = t(lang, 'autobattle.btn_takeover');
        const curSpd = Number(uiState.autoBattleSpeed) || 1;
        this._el('ab-btn-spd-05')?.classList.toggle('active', Math.abs(curSpd - 0.5) < 0.01);
        for (const sVal of [1, 2, 4]) {
          this._el(`ab-btn-spd-${sVal}`)?.classList.toggle('active', Math.abs(curSpd - sVal) < 0.01);
        }
      }
    }
    const vanBtn = this._el('btn-deploy-vanguard');
    if (vanBtn) {
      vanBtn.classList.add('hidden');
    }
    const supBtn = this._el('btn-supply-follow');
    if (supBtn) {
      supBtn.classList.add('hidden');
    }

    const cutBtn = this._el('btn-cam3d-cutaway');
    if (cutBtn) {
      const cm3 = uiState.buildingCutawayMode || 'auto';
      const cutTitle = t(lang, cm3 === 'always_low' ? 'cam3d.cutaway_low' : cm3 === 'full' ? 'cam3d.cutaway_full' : 'cam3d.cutaway_auto');
      cutBtn.setAttribute('title', cutTitle);
      cutBtn.setAttribute('aria-label', cutTitle);
      cutBtn.classList.toggle('active-toggle', cm3 !== 'full');
    }
    const rstBtn = this._el('btn-cam3d-reset');
    if (rstBtn) {
      const rstTitle = t(lang, 'cam3d.reset');
      rstBtn.setAttribute('title', rstTitle);
      rstBtn.setAttribute('aria-label', rstTitle);
    }
    const squadCamBtn = this._el('btn-squad-cam');
    if (squadCamBtn) {
      const sqLbl = this._el('btn-squad-cam-lbl');
      const sqTitle = t(lang, 'cam3d.squad_cam_title');
      const sqActive = Boolean(uiState.squadCamActive);
      if (sqLbl) sqLbl.textContent = t(lang, 'cam3d.squad_cam_btn');
      squadCamBtn.setAttribute('title', sqTitle);
      squadCamBtn.setAttribute('aria-label', sqTitle);
      squadCamBtn.setAttribute('aria-pressed', sqActive ? 'true' : 'false');
      squadCamBtn.classList.toggle('active-toggle', sqActive);
    }
    const inLabyrinth = Boolean(
      uiState.squadCamActive &&
      (state.scenarioId === BAKHMUT_POLYGON_ID || uiState.inLabyrinthQuarter)
    );
    const gsSquadEl = this._el('game-screen');
    const squadHudOn = Boolean(uiState.squadCamActive && !uiState.cinemaDemoActive && !state.over);
    if (!squadHudOn && uiState) {
      uiState.squadRosterOpen = false;
    }
    if (gsSquadEl) {
      gsSquadEl.classList.toggle('squad-cam-mode', squadHudOn);
      gsSquadEl.classList.toggle('squad-roster-open', Boolean(squadHudOn && uiState.squadRosterOpen));
    }
    const scUnitVig = state?.units?.find((x) => x && x.alive && x.uid === (uiState?.squadCamUnitId ?? state?.selectedUnitId));
    const isUavVig = Boolean(scUnitVig && ['uav', 'rec', 'fpv', 'fpv_fiber', 'bmb', 'hel', 'aid'].includes(scUnitVig.typeId));
    this.setSquadCamVignette(Boolean(uiState.squadCamActive && !isUavVig), Boolean(inLabyrinth && !isUavVig));
    this._renderSquadTopLeftCorner(state, uiState);
    this._renderAssaultWeaponDock(state, uiState);
    this._renderSquadHqBeacon(state, uiState);
    this._renderSquadIntelMapButton(state, uiState);
    this.syncSquadHudAutoDim(state, uiState, squadHudOn);
    if (this.isIntelMapOpen?.() && this._intelMapData) {
      this._populateIntelMapModal(this._intelMapData, state);
    }
    const immBtn = this._el('btn-immersion-cam');
    if (immBtn) {
      const immLbl = this._el('btn-immersion-cam-lbl');
      const immTitle = t(lang, 'cam3d.immersion_title');
      const immActive = Boolean(uiState.immersionCamMode);
      if (immLbl) immLbl.textContent = t(lang, 'cam3d.immersion_btn');
      immBtn.setAttribute('title', immTitle);
      immBtn.setAttribute('aria-label', immTitle);
      immBtn.setAttribute('aria-pressed', immActive ? 'true' : 'false');
      immBtn.classList.toggle('active-toggle', immActive);
    }

    const camBtn = this._el('btn-cam-mode');
    const camTop = this._el('btn-cam-mode-top');
    const cm = uiState.cameraMode || 'optic';
    const isFlirAny = cm === 'flir' || cm === 'flir_green';
    const camLblKey = cm === 'flir_green' ? 'hud.cam_nvg_green' : cm === 'flir' ? 'hud.cam_flir_white' : 'hud.cam_optic';
    if (camBtn) {
      camBtn.textContent = t(lang, camLblKey);
      camBtn.dataset.gloss = 'flir';
      camBtn.setAttribute('title', t(lang, 'camera.toggle_title'));
      camBtn.classList.toggle('active-flir', isFlirAny);
      camBtn.classList.toggle('btn-cyan', !isFlirAny);
    }
    if (camTop) {
      camTop.textContent = t(lang, camLblKey);
      camTop.classList.toggle('mode-nvg-green', cm === 'flir_green');
      camTop.classList.toggle('mode-flir-white', cm === 'flir');
    }
    const pipBtn = this._el('btn-pip-toggle');
    if (pipBtn) {
      const mode = uiState.strikeCamMode || (uiState.pipEnabled === false ? 'off' : 'full');
      const key = mode === 'full' ? 'cam.strike_full' : mode === 'pip' ? 'cam.strike_pip' : 'cam.strike_off';
      pipBtn.textContent = t(lang, key);
      pipBtn.dataset.gloss = 'pip';
      pipBtn.setAttribute('title', t(lang, 'camera.pip_title'));
      pipBtn.classList.toggle('active-toggle', mode !== 'off');
      pipBtn.dataset.strikeMode = mode;
    }

    const guideBtn = this._el('btn-guide-toggle');
    if (guideBtn) {
      const guideOn = uiState.guideEnabled !== false;
      guideBtn.textContent = t(lang, guideOn ? 'guide.on' : 'guide.off');
      guideBtn.classList.toggle('active-toggle', guideOn);
    }

    const flyBtn = this._el('btn-flyover-toggle');
    if (flyBtn) {
      const flyOn = uiState.flyoverEnabled === true;
      flyBtn.textContent = t(lang, flyOn ? 'flyover.toggle_on' : 'flyover.toggle_off');
      flyBtn.classList.toggle('active-toggle', flyOn);
    }

    const autoCycleBtn = this._el('btn-autocycle-toggle');
    if (autoCycleBtn) {
      const acOn = uiState.autoCycleUnit !== false;
      autoCycleBtn.textContent = t(lang, acOn ? 'hud.autocycle_on' : 'hud.autocycle_off');
      autoCycleBtn.classList.toggle('active-toggle', acOn);
    }

    // RC4.1 Clean In-Battle Options sync (Audio sliders & Animation Speed 1x / 1.5x / 2x)
    const hVolMLbl = this._el('hud-vol-master-lbl');
    if (hVolMLbl) hVolMLbl.textContent = t(lang, 'hud.vol_master_short');
    const hVolRLbl = this._el('hud-vol-radio-lbl');
    if (hVolRLbl) hVolRLbl.textContent = t(lang, 'hud.vol_radio_short');
    const hSpdLbl = this._el('hud-animspeed-lbl');
    if (hSpdLbl) hSpdLbl.textContent = t(lang, 'hud.anim_speed_lbl');
    const curAnimSpd = Number(uiState.animSpeed) || 1;
    for (const [btnId, spd] of [['hud-spd-1', 1], ['hud-spd-15', 1.5], ['hud-spd-2', 2]]) {
      this._el(btnId)?.classList.toggle('active', Math.abs(curAnimSpd - spd) < 0.05);
    }

    const duelBtn = this._el('btn-duelcam-toggle');
    if (duelBtn) {
      const dcOn = uiState.duelCamEnabled === true;
      duelBtn.textContent = t(lang, dcOn ? 'duelcam.toggle_on' : 'duelcam.toggle_off');
      duelBtn.classList.toggle('active-toggle', dcOn);
    }

    const moveCamBtn = this._el('btn-movecam-toggle');
    if (moveCamBtn) {
      const mcMode = uiState.moveCamMode || 'mini_film';
      const mcKey =
        mcMode === 'hq' ? 'movecam.toggle_hq' :
        mcMode === 'assault_only' ? 'movecam.toggle_assault' :
        'movecam.toggle_film';
      moveCamBtn.textContent = t(lang, mcKey);
      moveCamBtn.classList.toggle('active-toggle', mcMode !== 'hq');
    }

    const skipFlyBtn = this._el('btn-skip-flyover');
    if (skipFlyBtn) {
      skipFlyBtn.textContent = t(lang, 'flyover.skip_btn');
    }

    const threatBtn = this._el('btn-threat');
    const supplyBtn = this._el('btn-supply');
    const sigintBtn = this._el('btn-sigint');
    if (threatBtn) {
      threatBtn.textContent = t(lang, 'hud.threat_btn');
      threatBtn.classList.toggle('active-danger', !!uiState.showThreatMap);
    }
    if (supplyBtn) {
      supplyBtn.textContent = t(lang, 'hud.supply_btn');
      supplyBtn.classList.toggle('active-toggle', !!uiState.showSupplyLines);
    }
    if (sigintBtn) {
      sigintBtn.textContent = t(lang, begOn ? 'hud.sigint_plain' : 'hud.sigint_btn');
      sigintBtn.dataset.gloss = 'ew';
      sigintBtn.classList.toggle('active-cyan', !!uiState.showEwOverlay);
    }

    const langBtn = this._el('btn-lang');
    if (langBtn) langBtn.textContent = lang.toUpperCase() === 'RU' ? 'EN / RU' : 'RU / EN';
    const helpBtn = this._el('btn-help');
    if (helpBtn) helpBtn.textContent = t(lang, 'hud.cheatsheet_btn');
    const menuBtn = this._el('btn-menu');
    if (menuBtn) menuBtn.textContent = t(lang, 'hud.menu');
    this._el('btn-zoom-in')?.setAttribute('title', t(lang, 'hud.zoom_in'));
    this._el('btn-zoom-out')?.setAttribute('title', t(lang, 'hud.zoom_out'));
    this._el('btn-cam-center')?.setAttribute('title', t(lang, 'hud.center_cam'));
    this._updateAudioButtons();

    // HQ Support Strip
    this._renderHqStrip(state, uiState);

    // Active Mode Banner (defensive guard: never expose raw dotted i18n keys)
    const modeBanner = this._el('mode-banner');
    const clickToastOpenFull = Boolean(!this._el('click-feedback-toast')?.classList.contains('hidden'));
    if (state.activeActionMode && state.activeActionMode !== 'normal' && !clickToastOpenFull) {
      modeBanner.classList.remove('hidden');
      const modeKey = state.activeActionMode === 'fpv_launch' && uiState.assaultWeaponMode === 'grenade'
        ? 'hud.mode_vog' : `hud.mode_${state.activeActionMode}`;
      const modeTxt = t(lang, modeKey);
      const isRawKey = !modeTxt || modeTxt === modeKey || /^[a-z0-9_]+\.[a-z0-9_]+$/i.test(modeTxt);
      this._el('mode-banner-text').textContent = isRawKey ? t(lang, 'hud.mode_normal') : modeTxt;
      this._el('btn-cancel-mode').textContent = t(lang, 'action.cancel_mode');
    } else {
      modeBanner.classList.add('hidden');
      if (clickToastOpenFull && state.activeActionMode && state.activeActionMode !== 'normal') {
        modeBanner.dataset.suppressedByToast = '1';
      }
    }

    // 3-Stage Operation Banner for Flagship Battle for the Bridgehead
    const opsBriefBtn = this._el('btn-open-ops-brief');
    if (opsBriefBtn) {
      opsBriefBtn.textContent = t(lang, 'hud.op_brief_btn');
      opsBriefBtn.classList.toggle('hidden', Boolean(state.scenario?.isTutorial || state.scenarioId === 'training_ground'));
    }

    this._renderOpStagePill(state);
    this._renderVictoryProgressPill(state, uiState);

    // Guided Tactical Assistant Banner & Recommended HUD Button Glow
    this._renderGuideHud(state, uiState);

    // Refresh open Intel Contact popover if contact still exists
    if (this._activeIntelContact) {
      const stillExists = (state.intelContacts || []).find((c) => c.id === this._activeIntelContact.id);
      if (!stillExists || state.over) {
        this.hideIntelPopover();
      } else {
        this.showIntelPopover(state, stillExists, null, null, uiState);
      }
    }

    // Tile Telemetry
    this._renderTileTelemetry(state, uiState);

    // Sidebar Unit Inspector + Rosters + Advisor + Combat Log / Radio Intercepts
    this._renderInspector(state, uiState);
    this._renderCombatLog(state, uiState);
    this._renderRosters(state, uiState);
    this._renderAdvisorAndHint(state, uiState);

    // Turn-1 Non-Blocking Interactive Onboarding Card (4 steps — after rosters/HQ render so highlights stick)
    this._renderOnboarding(state, uiState);

    // Minimalist 6A-Final Combat HUD (/demo/)
    this._updateHud6a(state, uiState);
  }

  /**
   * Minimalist 6A-Final Combat HUD updater (1px technical line-art, RU/EN 100%, zero raw keys).
   */
  invalidateHud6aCache() {
    this._lastHud6aBlSig = '';
    this._lastHud6aTcSig = '';
    this._lastHud6aTrSig = '';
    this._lastHud6aTactSig = '';
    this._lastHud6aEndSig = '';
    this._lastHud6aWeaponsSig = '';
    this._lastAmbushCalloutsSig = '';
    this._lastMinimapFrameSig = '';
    this._minimapBldgHashTok = '';
    this._minimapLang = '';
    this._lastHoverCardSig = '';
  }

  toggleSquadDossier(uid = null) {
    if (uid == null || this._dossierOpenUid === uid) {
      this.closeSquadDossier();
      return false;
    }
    this._dossierOpenUid = uid;
    this._renderSquadDossier(this._lastState, this._lastUiState);
    this._syncDossierInfoButtons();
    return true;
  }

  closeSquadDossier() {
    if (this._dossierOpenUid == null) {
      this._el('hud6a-dossier')?.classList.add('hidden');
      return;
    }
    this._dossierOpenUid = null;
    this._el('hud6a-dossier')?.classList.add('hidden');
    this._syncDossierInfoButtons();
  }

  _syncDossierInfoButtons() {
    const blWrap = this._el('hud6a-bl');
    if (!blWrap) return;
    const openUid = this._dossierOpenUid;
    const btns = blWrap.querySelectorAll('.hud6a-sq-info-btn');
    for (let i = 0; i < btns.length; i++) {
      const b = btns[i];
      const isOpen = openUid != null && Number(b.dataset.uid) === openUid;
      b.classList.toggle('is-open', isOpen);
      b.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    }
  }

  _renderSquadDossier(state, uiState = {}) {
    const drawer = this._el('hud6a-dossier');
    if (!drawer) return;
    if (this._dossierOpenUid == null || !state) {
      drawer.classList.add('hidden');
      return;
    }
    const lang = state.lang || this.lang || 'ru';
    const apShort = t(lang, 'hud6a.ap_short');
    const allUnits = state.units || [];
    const mobileSquads = [];
    for (let i = 0; i < allUnits.length; i++) {
      const pu = allUnits[i];
      if (!pu || !pu.alive || pu.team !== 'player' || pu.embarkedInId != null) continue;
      const pDef = getUnitType(pu.typeId);
      if (pDef?.staticObj) continue;
      mobileSquads.push({ u: pu, def: pDef, idx1: mobileSquads.length + 1 });
    }
    const entry = mobileSquads.find((m) => m.u.uid === this._dossierOpenUid);
    if (!entry) {
      this.closeSquadDossier();
      return;
    }
    const { u, def, idx1 } = entry;
    drawer.classList.remove('hidden');

    const nameKey = u.typeId === 'ass'
      ? 'hud6a.squad_assault'
      : u.typeId === 'inf'
        ? 'hud6a.squad_inf'
        : 'hud6a.squad_unit';
    const roleKey = u.typeId === 'ass'
      ? 'hud6a.dossier_role_ass'
      : u.typeId === 'inf'
        ? 'hud6a.dossier_role_inf'
        : (def?.chassis === 'tracked' || def?.chassis === 'wheeled')
          ? 'hud6a.dossier_role_armor'
          : 'hud6a.dossier_role_support';

    const nameEl = this._el('hud6a-dos-name');
    const roleEl = this._el('hud6a-dos-role');
    const closeBtn = this._el('hud6a-dos-close');
    if (nameEl) nameEl.textContent = t(lang, nameKey, { n: idx1 });
    if (roleEl) roleEl.textContent = t(lang, roleKey);
    if (closeBtn) {
      const closeTip = t(lang, 'hud6a.dossier_close_tip');
      closeBtn.setAttribute('title', closeTip);
      closeBtn.setAttribute('aria-label', closeTip);
    }

    const mHp = Math.max(1, Math.round(u.maxHp || def?.hp || 100));
    const visDosHp = uiState?.visualHpOverrides?.get?.(u.uid)?.hp;
    const cHp = Math.max(0, Math.round(Number.isFinite(visDosHp) ? visDosHp : (u.hp ?? 0)));
    const cAp = Math.max(0, Math.floor((u.ap || 0) + 1e-6));
    const tile = state.grid?.[u.y]?.[u.x];
    const inCover = Boolean(tile && (tile.type === 'building' || tile.type === 'urban_block' || tile.type === 'bunker' || tile.type === 'ruins' || tile.type === 'trench' || tile.type === 'barricade' || tile.hasBarricade));
    const isDef = Boolean(uiState?.heldUnitIds?.has?.(u.uid) || u.entrenched);
    const isSup = Boolean(u.suppressed || u.status === 'suppressed' || u.status === 'concussed');
    let statusKey = 'hud6a.dossier_status_ready';
    let statusCls = '';
    if (isSup) {
      statusKey = 'hud6a.dossier_status_suppressed';
      statusCls = ' is-bad';
    } else if (isDef) {
      statusKey = 'hud6a.dossier_status_defend';
      statusCls = ' is-warn';
    } else if (cAp <= 0) {
      statusKey = 'hud6a.dossier_status_low_ap';
      statusCls = ' is-warn';
    } else if (inCover) {
      statusKey = 'hud6a.dossier_status_cover';
    }

    const baseDmg = Math.max(1, Math.round(u.damage ?? def?.damage ?? 28));
    const baseRng = Math.max(1, Math.round(u.range ?? def?.range ?? (u.ewRadius || def?.ewRadius || 4)));
    const primaryDosLblKey = u.typeId === 'tnk'
      ? 'hud.gear.shell125'
      : (u.typeId === 'apc' || u.typeId === 'ifv')
        ? 'hud.gear.auto30'
        : u.typeId === 'tec'
          ? 'hud6a.hcard_wpn_tec'
          : u.typeId === 'mor'
            ? 'hud.gear.mortar82'
            : u.typeId === 'mrl' || u.typeId === 'bal' || u.typeId === 'crm' || u.typeId === 'hel'
              ? 'hud6a.hcard_wpn_mrl'
              : u.typeId === 'art'
                ? 'hud6a.hcard_wpn_art'
                : u.typeId === 'atg'
                  ? 'hud6a.hcard_wpn_atg'
                  : u.typeId === 'for'
                    ? 'hud6a.hcard_wpn_for'
                    : u.typeId === 'hq_bunker'
                      ? 'hud6a.hcard_wpn_hq'
                      : u.typeId === 'supply_truck'
                        ? 'hud6a.hcard_wpn_sup'
                        : u.typeId === 'inf'
                          ? 'hud.gear.pkm'
                          : (u.typeId === 'fpv_fiber' || u.fiberOptic)
                            ? 'hud.gear.fpv_fiber'
                            : (u.typeId === 'fpv' || u.typeId === 'bmb')
                              ? 'hud.gear.fpv_radio'
                              : (u.typeId === 'rec' || u.typeId === 'uav' || u.typeId === 'aid' || u.typeId === 'sat')
                                ? 'hud6a.hcard_wpn_rec'
                                : (u.typeId === 'ew' || u.typeId === 'rer_station')
                                  ? 'hud.gear.ew_antenna'
                                  : def?.chassis === 'tracked'
                                    ? 'hud.gear.shell125'
                                    : def?.chassis === 'wheeled'
                                      ? 'hud.gear.auto30'
                                      : 'hud.gear.ak74m';
    const weaponRows = u.typeId === 'ass'
      ? [
          { mode: 'mg', lblKey: 'hud.gear.ak74m', dmg: baseDmg, rng: baseRng },
          { mode: 'grenade', lblKey: 'hud.gear.f1', dmg: Math.round(baseDmg * 1.45), rng: Math.min(baseRng, 2) },
          { mode: 'rpg', lblKey: 'hud.gear.rpg7', dmg: GAME_CONSTANTS.ASSAULT_RPG_ARMOR_DAMAGE || Math.round(baseDmg * 1.85), rng: Math.max(baseRng, 3) }
        ]
      : [
          { mode: 'mg', lblKey: primaryDosLblKey, dmg: (u.typeId === 'ew' || u.typeId === 'rer_station') ? 0 : baseDmg, rng: baseRng }
        ];

    const weaponsHtml = weaponRows.map((wr) => {
      const wChk = canUnitUseWeaponSlot(state, u, wr.mode);
      const realCost = getWeaponActionApCost(state, u, wr.mode);
      const rowCls = wChk.ok ? '' : ' class="is-no-ap"';
      return `<tr${rowCls} data-dossier-slot="${wr.mode}" data-ap-cost="${realCost}">` +
        `<td>${t(lang, wr.lblKey)}</td>` +
        `<td class="num">${realCost} ${apShort}</td>` +
        `<td class="num">${wr.dmg}</td>` +
        `<td class="num">${wr.rng}</td>` +
      `</tr>`;
    }).join('');

    const bodyEl = this._el('hud6a-dos-body');
    if (bodyEl) {
      bodyEl.innerHTML =
        `<div class="hud6a-dos-kpis">` +
          `<div class="hud6a-dos-kpi"><span class="hud6a-dos-kpi-lbl">${t(lang, 'hud6a.dossier_hp')}</span><span class="hud6a-dos-kpi-val">${cHp}/${mHp}</span></div>` +
          `<div class="hud6a-dos-kpi"><span class="hud6a-dos-kpi-lbl">${t(lang, 'hud6a.dossier_ap')}</span><span class="hud6a-dos-kpi-val">${formatMoveCombat(lang, u)}</span></div>` +
          `<div class="hud6a-dos-kpi"><span class="hud6a-dos-kpi-lbl">${t(lang, 'hud6a.dossier_status')}</span><span class="hud6a-dos-kpi-val${statusCls}">${t(lang, statusKey)}</span></div>` +
        `</div>` +
        `<div class="hud6a-dos-sec">` +
          `<div class="hud6a-dos-sec-title">${t(lang, 'hud6a.dossier_sec_weapons')}</div>` +
          `<table class="hud6a-dos-tbl">` +
            `<thead><tr><th>${t(lang, 'hud6a.dossier_col_slot')}</th><th class="num">${t(lang, 'hud6a.dossier_col_ap')}</th><th class="num">${t(lang, 'hud6a.dossier_col_dmg')}</th><th class="num">${t(lang, 'hud6a.dossier_col_rng')}</th></tr></thead>` +
            `<tbody>${weaponsHtml}</tbody>` +
          `</table>` +
        `</div>` +
        `<div class="hud6a-dos-sec">` +
          `<div class="hud6a-dos-sec-title">${t(lang, 'hud6a.dossier_sec_accuracy')}</div>` +
          `<div class="hud6a-dos-mod-row"><span>${t(lang, 'hud6a.dossier_acc_base')}</span><span class="hud6a-dos-mod-val">75%</span></div>` +
          `<div class="hud6a-dos-mod-row"><span>${t(lang, 'hud6a.dossier_acc_stand')}</span><span class="hud6a-dos-mod-val">0%</span></div>` +
          `<div class="hud6a-dos-mod-row"><span>${t(lang, 'hud6a.dossier_acc_cover')}</span><span class="hud6a-dos-mod-val is-pos">-20%</span></div>` +
          `<div class="hud6a-dos-mod-row"><span>${t(lang, 'hud6a.dossier_acc_defend')}</span><span class="hud6a-dos-mod-val is-pos">-25%</span></div>` +
          `<div class="hud6a-dos-mod-row"><span>${t(lang, 'hud6a.dossier_acc_suppressed')}</span><span class="hud6a-dos-mod-val is-neg">-30%</span></div>` +
        `</div>`;
    }
  }

  /**
   * Stage 2.25 (?v=225a): Compact Animated CAD Tactical Minimap (Canvas 2D + Offscreen static cache).
   * Isotropic 1:1 projection, soft smoky-steel scan gradient (0 neon), honest allied squads + HQ,
   * double breathing capture ring on active squad, camera rectangle (Overview & SquadCam),
   * and fog-of-war-strict spotted enemy bearing rings.
   */
  toggleMinimapCollapsed(forceState = null) {
    const wrap = this._el('hud6a-minimap');
    if (!wrap) return false;
    const next = typeof forceState === 'boolean' ? forceState : !this._minimapCollapsed;
    this._minimapCollapsed = Boolean(next);
    wrap.classList.toggle('is-collapsed', this._minimapCollapsed);
    const tog = this._el('hud6a-mm-toggle');
    if (tog) {
      tog.setAttribute('aria-expanded', this._minimapCollapsed ? 'false' : 'true');
      const chev = tog.querySelector('.hud6a-mm-chev');
      if (chev) chev.textContent = this._minimapCollapsed ? '+' : '−';
    }
    this._edgeThreatSafeAreaCache = null;
    if (!this._minimapCollapsed && this._lastState) {
      this._lastMinimapFrameSig = '';
      this.syncHud6aMinimap(this._lastState, this._lastUiState || {}, this._lastRenderer3d || null);
    }
    return this._minimapCollapsed;
  }

  triggerMinimapSatelliteScan(durationMs = 1100) {
    const now = typeof performance !== 'undefined' ? performance.now() : 1;
    this._minimapSatScanStartMs = Math.max(1, now);
    this._minimapSatScanLastTickMs = 0;
    this._minimapSatScanElapsedMs = 0;
    this._minimapSatScanDurMs = Math.max(1050, Number(durationMs) || 1100);
    this._lastMinimapFrameSig = '';
    if (this._minimapScanRafId && typeof cancelAnimationFrame === 'function') {
      cancelAnimationFrame(this._minimapScanRafId);
      this._minimapScanRafId = null;
    }
    if (typeof requestAnimationFrame === 'function') {
      const stepScan = () => {
        const tNow = typeof performance !== 'undefined' ? performance.now() : 1;
        const dt = this._minimapSatScanLastTickMs > 0
          ? Math.min(50, Math.max(0, tNow - this._minimapSatScanLastTickMs))
          : 0;
        this._minimapSatScanLastTickMs = tNow;
        this._minimapSatScanElapsedMs = (this._minimapSatScanElapsedMs || 0) + dt;
        const elapsed = this._minimapSatScanElapsedMs;
        if (this._lastState) {
          this.syncHud6aMinimap(this._lastState, this._lastUiState || {}, this._lastRenderer3d || null);
        }
        if (elapsed < (this._minimapSatScanDurMs || 1100) + 40) {
          this._minimapScanRafId = requestAnimationFrame(stepScan);
        } else {
          this._minimapScanRafId = null;
          this._minimapSatScanStartMs = 0;
          this._minimapSatScanLastTickMs = 0;
          this._minimapSatScanElapsedMs = -1;
          this._lastMinimapFrameSig = '';
          if (this._lastState) {
            this.syncHud6aMinimap(this._lastState, this._lastUiState || {}, this._lastRenderer3d || null);
          }
        }
      };
      this._minimapScanRafId = requestAnimationFrame(stepScan);
    }
  }

  // Restore only expired/replaced footprints. Redraw neighbouring marks
  // through the same clip so overlapping salvos never accumulate opacity.
  _patchAerialMarks(marks,dpr) {
    const ctx=this._minimapAerialBaseCanvas.getContext('2d');
    const {offX,offY,cellSize}=this._mmProj;
    const prev=this._aerialMarks;
    const stamp=m=>{
      const x=Math.round((offX+m.x*cellSize/2)*dpr), y=Math.round((offY+m.z*cellSize/2)*dpr);
      ctx.save();
      ctx.setTransform(1,0,0,1,0,0);
      ctx.beginPath();
      ctx.rect(x-9,y-9,18,18);
      ctx.clip();
      ctx.drawImage(this._aerialClean,x-9,y-9,18,18,x-9,y-9,18,18);
      for(const c of marks) {
        const cx=(offX+c.x*cellSize/2)*dpr, cy=(offY+c.z*cellSize/2)*dpr;
        if(Math.abs(cx-x)>18 || Math.abs(cy-y)>18) continue;
        const r=Math.min(8,Math.max(2,c.rad*cellSize/2)*dpr);
        ctx.fillStyle=c.surfaceKind==='earth'?'#493324':'#393836';
        ctx.beginPath(); ctx.arc(cx,cy,r,0,2*Math.PI); ctx.fill();
        ctx.fillStyle='#100f0e';
        ctx.beginPath(); ctx.arc(cx,cy-.4,r*.74,0,2*Math.PI); ctx.fill();
      }
      ctx.restore();
    };
    for(const m of prev) if(!marks.includes(m)) stamp(m);
    for(const m of marks) if(!prev.includes(m)) stamp(m);
    this._aerialMarks=marks.slice();
  }

  syncHud6aMinimap(state, uiState = {}, renderer3d = null, opacityOnly = false) {
    const wrap = this._el('hud6a-minimap');
    const cv = this._el('hud6a-minimap-cv');
    if (!wrap || !cv || !state || !state.grid) return;
    const lang = state.lang || this.lang || 'ru';
    if (this._minimapLang !== lang) {
      this._minimapLang = lang;
      wrap.setAttribute('aria-label', t(lang, 'hud6a.minimap_label'));
      cv.setAttribute('title', t(lang, 'hud6a.minimap_tip'));
      const tog = this._el('hud6a-mm-toggle');
      if (tog) {
        const tipTxt = t(lang, 'hud6a.minimap_toggle_tip');
        tog.setAttribute('title', tipTxt);
        tog.setAttribute('aria-label', tipTxt);
      }
    }

    const hardHide = Boolean(
      uiState?.cinemaDemoActive ||
      uiState?.isPanorama ||
      state.over
    );
    if (wrap.classList.contains('hidden') !== hardHide) {
      wrap.classList.toggle('hidden', hardHide);
    }
    if (wrap.style.opacity !== '') wrap.style.opacity = '';
    if (wrap.style.pointerEvents !== '') wrap.style.pointerEvents = '';
    if (hardHide || opacityOnly || this._minimapCollapsed) return;

    // Pause animation when tab hidden or pause/settings modal is open
    const isHiddenDoc = typeof document !== 'undefined' && document.hidden;
    const setModalEl = this._el('settings-modal');
    const pauseEl = this._el('pause-modal') || this._el('menu-modal') || this._el('hud-pause-overlay');
    const isModalPaused = Boolean(
      uiState?.paused ||
      (setModalEl && !setModalEl.classList.contains('hidden')) ||
      (pauseEl && !pauseEl.classList.contains('hidden'))
    );
    if (isHiddenDoc || isModalPaused) return;

    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const ctx = this._minimapCtx || (this._minimapCtx = cv.getContext('2d'));
    if (!ctx) return;

    const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 1;
    const isShortVh = typeof window !== 'undefined' && window.innerHeight <= 800;
    const cssW = 214;
    const cssH = isShortVh ? 156 : 176;
    const backW = Math.round(cssW * dpr);
    const backH = Math.round(cssH * dpr);
    if (cv.width !== backW || cv.height !== backH) {
      cv.width = backW;
      cv.height = backH;
    }

    const gw = Math.max(1, state.width || state.grid[0]?.length || 1);
    const gh = Math.max(1, state.height || state.grid.length || 1);
    const isBakhmut = state.scenarioId === 'bakhmut' || state.scenarioId === 'bakhmut_polygon';
    const pad = 5;
    const cellSize = Math.min((cssW-2*pad)/gw, (cssH-2*pad)/gh);
    const offX = (cssW-gw*cellSize)/2;
    const offY = (cssH-gh*cellSize)/2;

    const proj = this._mmProj || (this._mmProj = { offX: 0, offY: 0, cellSize: 1, gw: 1, gh: 1, cssW: 214, cssH: 176 });
    proj.offX = offX;
    proj.offY = offY;
    proj.cellSize = cellSize;
    proj.gw = gw;
    proj.gh = gh;
    proj.cssW = cssW;
    proj.cssH = cssH;

    // Static baked drone aerial-photo base layer (rebuilt ONLY on scenario/size/building-collapse change)
    const terrainCacheTok = renderer3d?._terrainSig || `${state.scenarioId || ''}:${state.turn || 0}`;
    let bldgHash = this._minimapCachedBldgHash || 0;
    if (this._minimapBldgHashTok !== terrainCacheTok) {
      this._minimapBldgHashTok = terrainCacheTok;
      bldgHash = 0;
      for (let gy = 0; gy < gh; gy++) {
        const row = state.grid[gy];
        if (!row) continue;
        for (let gx = 0; gx < gw; gx++) {
          const tp = row[gx]?.type;
          // Only a change of footprint (including collapse) invalidates shadows.
          if (tp === 'building' || tp === 'urban_block') bldgHash = (bldgHash + (gx + 1) * 31 + (gy + 1) * 17) | 0;
          else if (tp === 'ruins') bldgHash = (bldgHash + (gx + 3) * 13 + (gy + 5) * 7) | 0;
        }
      }
      this._minimapCachedBldgHash = bldgHash;
    }

    // Strict dirty-flag short-circuit for Canvas 2D aerial minimap
    const fogGridPre = Array.isArray(state.fog)
      ? state.fog
      : (Array.isArray(state.fog?.player) ? state.fog.player : null);
    const revealAllPre = Boolean(uiState?.revealAll);
    const camPre = renderer3d?.camera;
    const hasCamTargetPre = Boolean(
      camPre && (
        (Number.isFinite(camPre.targetX) && Number.isFinite(camPre.targetZ)) ||
        (camPre.target && camPre.target.length >= 3)
      )
    );
    const squad=Boolean(uiState?.squadCamActive || renderer3d?.isSquadCamActive?.());
    const tx=Number.isFinite(camPre?.targetX) ? camPre.targetX : camPre?.target?.[0];
    const tz=Number.isFinite(camPre?.targetZ) ? camPre.targetZ : camPre?.target?.[2];
    const aspect=squad ? 1.5 : (renderer3d?.viewW || cssW)/Math.max(1,renderer3d?.viewH || cssH);
    const halfRows=squad ? 1.10-.22*(renderer3d?._squadCam?.zoomOffset ?? 0)
      : (camPre?.distance ?? camPre?.dist ?? 24)*.16;
    // The north-up viewport only changes with center, aspect and zoom.
    const camDirtyHash=hasCamTargetPre ? [tx,tz,aspect,halfRows].join(',') : '';
    let fogDirtyHash = revealAllPre ? -1 : 0;
    if (fogGridPre && !revealAllPre) {
      for (let gy = 0; gy < gh; gy++) {
        const fRow = fogGridPre[gy];
        if (!fRow) continue;
        let rowBits = 0;
        for (let gx = 0; gx < gw; gx++) {
          if (fRow[gx] === 1) rowBits |= (1 << (gx & 31));
        }
        fogDirtyHash = (Math.imul(fogDirtyHash, 131) + rowBits + gy * 17) | 0;
      }
    }
    const unitsPre = state.units || [];
    let unitDirtyHash = (state.selectedUnitId ?? -1) | 0;
    for (let i = 0; i < unitsPre.length; i++) {
      const u = unitsPre[i];
      if (!u || !u.alive || u.embarkedInId != null) continue;
      const visFlag = u.team === 'player'
        ? 2
        : ((revealAllPre || visibleToPlayer(state,u)) && !(renderer3d?.getSatelliteRevealFactor?.(u.x,u.y) < 0.2) ? 1 : 0);
      unitDirtyHash = (Math.imul(unitDirtyHash, 16777619) ^ ((u.uid || i) + (u.x << 6) + (u.y << 12) + (visFlag << 18))) | 0;
    }
    const scanElapsedMs = this._minimapSatScanStartMs > 0 ? Math.max(0, this._minimapSatScanElapsedMs || 0) : -1;
    const isSatScanning = scanElapsedMs >= 0 && scanElapsedMs <= (this._minimapSatScanDurMs || 1100);
    const scanBucket = isSatScanning ? Math.floor((scanElapsedMs / Math.max(1, this._minimapSatScanDurMs || 1100)) * 60) : -1;
    const reliefKey = `${state.scenarioId}|${renderer3d?._terrainRevision || 0}`;
    const mmFrameSig = `${reliefKey}|${lang}|${backW}x${backH}|${bldgHash}|${camDirtyHash}|${fogDirtyHash}|${unitDirtyHash}|${scanBucket}`;
    if (mmFrameSig === this._lastMinimapFrameSig && this._minimapAerialBaseCanvas) {
      this._minimapDirtySkipCount = (this._minimapDirtySkipCount || 0) + 1;
      return;
    }
    this._lastMinimapFrameSig = mmFrameSig;
    this._minimapRedrawCount = (this._minimapRedrawCount || 0) + 1;

    const layout = `${state.scenarioId}|${gw}x${gh}|${backW}x${backH}`;
    const layoutChanged = layout !== this._aerialLayout || this._aerialGrid !== state.grid;
    const needsShadows = bldgHash !== this._aerialBuildings;
    if (!layoutChanged && needsShadows && !this._aerialBakeReady && !this._aerialPending) {
      this._aerialPending = true;
      requestAnimationFrame(()=>requestAnimationFrame(()=>{
        this._aerialPending = false;
        this._aerialBakeReady = true;
        this._lastMinimapFrameSig = '';
      }));
    }
    if (layoutChanged || (needsShadows && this._aerialBakeReady) || !this._minimapAerialBaseCanvas) {
      this._aerialLayout = layout;
      this._aerialGrid = state.grid;
      this._aerialBuildings = bldgHash;
      this._aerialBakeReady = false;
      this._aerialBakeCount = (this._aerialBakeCount || 0)+1;
      if (!this._minimapAerialBaseCanvas) {
        this._minimapAerialBaseCanvas = document.createElement('canvas');
      }
      this._minimapBgCanvas = this._minimapAerialBaseCanvas;
      this._minimapAerialBaseCanvas.width = backW;
      this._minimapAerialBaseCanvas.height = backH;
      const bctx = this._minimapAerialBaseCanvas.getContext('2d');
      if (bctx) {
        bctx.setTransform(dpr, 0, 0, dpr, 0, 0);
        const wxToX = (wx) => offX + (wx / 2.0) * cellSize;
        const wzToY = (wz) => offY + (wz / 2.0) * cellSize;
        const hash2 = (a, b) => {
          let h = (Math.imul(a | 0, 374761393) + Math.imul(b | 0, 668265263)) | 0;
          h = Math.imul(h ^ (h >>> 13), 1274126177);
          return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
        };

        const urban = isBakhmut || state.grid.flat().filter(t => t?.type === 'building' || t?.type === 'ruins').length > gw;
        bctx.fillStyle = urban ? '#0D1012' : '#292D20';
        bctx.fillRect(0,0,cssW,cssH);
        const line = (x,y,X,Y,width,color) => {
          bctx.beginPath();
          bctx.moveTo(x,y);
          bctx.lineTo(X,Y);
          bctx.strokeStyle=color;
          bctx.lineWidth=width;
          bctx.stroke();
        };
        const disk = (x,y,r,color) => {
          bctx.beginPath();
          bctx.arc(x,y,r,0,Math.PI*2);
          bctx.fillStyle=color;
          bctx.fill();
        };
        const crown = (x,y,r) => {
          disk(x+r*.78,y+r*.86,r*1.12,'rgba(4,6,5,.68)');
          disk(x,y,r,'#202518');
          disk(x-r*.21,y-r*.24,r*.81,'#414931');
          disk(x-r*.4,y-r*.48,r*.35,'#687051');
        };
        const crater = (x,y,r,isEarth=false) => {
          if (isEarth) {
            disk(x,y,r*1.18,'rgba(54,42,28,.70)');
            disk(x-.25,y-.32,r,'#5A4A34');
            disk(x,y,r*.80,'#2B2117');
            disk(x-.2,y-.38,r*.58,'#130F0B');
          } else {
            disk(x,y,r*1.15,'rgba(42,40,37,.68)');
            disk(x-.25,y-.32,r,'#5E5B55');
            disk(x,y,r*.82,'#252320');
            disk(x-.2,y-.4,r*.61,'#0B0C0B');
          }
        };
        // Grain and plough lines are baked once, in the same projection as the markers.
        for (let j=0; j<1150; j++) {
          const x=hash2(j,9)*cssW, y=hash2(13,j)*cssH;
          line(x,y,x+hash2(j,8)*6,y-1,.9,j%3 ? 'rgba(166,156,112,.10)' : 'rgba(3,6,3,.26)');
        }
        const drawRoadRect = (wx0, wz0, wx1, wz1, withCurb = true) => {
          const rx = wxToX(wx0), ry = wzToY(wz0);
          const rw = wxToX(wx1) - rx, rh = wzToY(wz1) - ry;
          if (withCurb) {
            bctx.fillStyle = '#353A3F';
            bctx.fillRect(rx - 1.1, ry - 1.1, rw + 2.2, rh + 2.2);
          }
          bctx.fillStyle = '#22262A';
          bctx.fillRect(rx, ry, rw, rh);
        };

        if (isBakhmut) {
          // Northern pine forest behind PO-2 wall
          const yPo2 = wzToY(-0.2);
          bctx.fillStyle = '#1A2015';
          bctx.fillRect(0, 0, cssW, Math.max(0, yPo2));
          for (let fx = -4; fx <= 40; fx += 1.6) {
            for (let fz = -6; fz <= -0.8; fz += 1.5) {
              const jx = (hash2(fx * 10, fz * 10) - 0.5) * 0.9;
              const jz = (hash2(fz * 10, fx * 10) - 0.5) * 0.9;
              const cxT = wxToX(fx + jx), cyT = wzToY(fz + jz);
              bctx.fillStyle = 'rgba(8, 10, 8, 0.55)';
              bctx.beginPath();
              bctx.arc(cxT + 1.1, cyT + 1.1, 2.3, 0, Math.PI * 2);
              bctx.fill();
              bctx.fillStyle = hash2(fx * 7, fz * 13) > 0.5 ? '#262E1E' : '#202819';
              bctx.beginPath();
              bctx.arc(cxT, cyT, 2.2, 0, Math.PI * 2);
              bctx.fill();
            }
          }

          // Outskirts & playable asphalt road network
          drawRoadRect(16.2, -6.0, 19.8, 14.4, true);   // North central approach avenue
          drawRoadRect(-6.0, 13.8, 44.0, 16.2, true);   // North E-W street (y=7)
          drawRoadRect(-6.0, 19.8, 44.0, 26.2, true);   // Main Southern Avenue (y=10..12)
          drawRoadRect(-0.2, 2.0, 2.2, 26.0, true);     // West perimeter street (x=0)
          drawRoadRect(3.9, 7.8, 6.1, 14.2, false);     // West-inner alley (x=2)
          drawRoadRect(11.9, 7.8, 14.1, 20.2, true);    // Center-west cross street (x=6)
          drawRoadRect(19.9, 7.8, 22.1, 20.2, false);   // Central alley (x=10)
          drawRoadRect(27.9, 2.0, 30.2, 20.2, true);    // East cross street (x=14)
          drawRoadRect(0.0, 0.2, 36.0, 2.4, false);     // North rear service road (y=0..1)

          // Delicate faded crosswalk zebra markings & lane dashes
          bctx.fillStyle = 'rgba(154, 152, 144, 0.25)';
          for (const {x,z,angle,count,pitch,start,length,thickness} of bakhmutCrosswalks()) {
            bctx.save();
            bctx.translate(wxToX(x),wzToY(z));
            bctx.rotate(angle);
            bctx.scale(cellSize/2,cellSize/2);
            for(let i=0;i<count;i++) bctx.fillRect(start+i*pitch,-length/2,thickness,length);
            bctx.restore();
          }
          bctx.strokeStyle = 'rgba(148, 146, 138, 0.16)';
          bctx.lineWidth = 0.7;
          bctx.setLineDash([2.6, 2.8]);
          bctx.beginPath();
          bctx.moveTo(wxToX(-4), wzToY(23.0));
          bctx.lineTo(wxToX(42), wzToY(23.0));
          bctx.stroke();
          bctx.setLineDash([]);

          // PO-2 concrete perimeter wall & south barrier line
          bctx.strokeStyle = '#62635C';
          bctx.lineWidth = 1.1;
          bctx.beginPath();
          bctx.moveTo(wxToX(0), yPo2);
          bctx.lineTo(wxToX(16.0), yPo2);
          bctx.moveTo(wxToX(20.0), yPo2);
          bctx.lineTo(wxToX(36.0), yPo2);
          bctx.stroke();

        } else {
          const isRoad = t => t === 'road' || t === 'bridge' || t === 'pontoon';
          const type = (x,y) => state.grid[y]?.[x]?.type;
          const d = cellSize, half=d/2;
          for (let gy=0; gy<gh; gy++) for (let gx=0; gx<gw; gx++) {
            const tp=type(gx,gy), x=offX+(gx+.5)*d, y=offY+(gy+.5)*d;
            const east=type(gx+1,gy), south=type(gx,gy+1);
            if (tp === 'water') {
              bctx.fillStyle='#1B2222';
              bctx.fillRect(x-half,y-half,d+.4,d+.4);
              line(x-half,y+1,x+half-2,y,.6,'#454B42');
            } else if (isRoad(tp)) {
              const ew=isRoad(east) || isRoad(type(gx-1,gy));
              const ns=isRoad(south) || isRoad(type(gx,gy-1));
              for (const vertical of [false,true]) {
                if (vertical ? !ns : !ew && ns) continue;
                const a=vertical ? 0 : half+.4, b=vertical ? half+.4 : 0;
                line(x-a,y-b,x+a,y+b,d*.94,urban ? '#353A3F' : '#696351');
                line(x-a,y-b,x+a,y+b,d*.72,'#22262A');
                line(x-a*.43,y-b*.43,x+a*.43,y+b*.43,.7,'#777565');
              }
              if (ew && ns && urban) {
                for (let i=-2; i<=2; i++) line(x+i*1.3,y-4,x+i*1.3,y-2,.7,'#ACABA1');
              }
            } else if (tp === 'trench' || tp === 'bunker') {
              const links = [[1,0],[0,1],[-1,0],[0,-1]].filter(([a,b])=>type(gx+a,gy+b)==='trench');
              if (!links.length) links.push([-1,0],[1,0]);
              for (const [a,b] of links) {
                const ex=x+a*half, ey=y+b*half;
                line(x-.65,y-.75,ex-.65,ey-.75,4.6,'#86806B');
                line(x,y,ex,ey,4,'#4D493B');
                line(x,y,ex,ey,2.1,'#11100D');
              }
              if (tp==='bunker') disk(x,y,2.5,'#171811');
            } else if (tp === 'forest') {
              for (let i=0; i<7; i++) {
                crown(x+(hash2(gx*31+i,gy)-.5)*d,y+(hash2(gy*13+i,gx)-.5)*d,1.6+hash2(gx+i,gy)*1.6);
              }
            } else if (tp === 'grass') {
              if (hash2(gx,gy)>.82) crown(x,y,2.3);
              if (east==='grass' && hash2(gy,11)>.56) {
                for (const off of [-1.1,1.1]) line(x-half,y+off,x+half,y-.5+off,.95,'#5E573F');
              }
            }
          }
        }
        for (let gy=0; gy<gh; gy++) for (let gx=0; gx<gw; gx++) {
          if (state.grid[gy][gx]?.type==='crater') crater(offX+(gx+.5)*cellSize,offY+(gy+.5)*cellSize,cellSize*.38,!urban);
        }
        for (const c of renderer3d?._staticCraters || []) {
          crater(wxToX(c.x),wzToY(c.z),Math.max(2,(c.rad || .7)*cellSize/2),!urban && !c.onRoad);
        }
        // Sunlit panel chips above recessed ash and charred floor pockets.
        const drawRuinBlock = (wx0, wz0, wx1, wz1) => {
          const rx = wxToX(wx0), ry = wzToY(wz0);
          const rw = Math.max(2, wxToX(wx1) - rx), rh = Math.max(2, wzToY(wz1) - ry);
          bctx.fillStyle = isBakhmut ? 'rgba(19,14,10,.74)' : 'rgba(5,7,7,.66)';
          bctx.fillRect(rx + 2.2, ry + 2.2, rw, rh);
          const eastWing = isBakhmut && wx1>36;
          bctx.fillStyle = eastWing ? '#4D4031' : isBakhmut ? '#4B4034' : '#31302D';
          bctx.fillRect(rx, ry, rw, rh);
          bctx.strokeStyle = eastWing ? '#8A7354' : isBakhmut ? '#8D7659' : '#42403C';
          bctx.lineWidth = 0.85;
          bctx.strokeRect(rx + 0.4, ry + 0.4, Math.max(1, rw - 0.8), Math.max(1, rh - 0.8));
          for (let sy = ry + 1.5; sy < ry + rh - 1.8; sy += 3.2) {
            for (let sx = rx + 1.5; sx < rx + rw - 1.8; sx += 3.2) {
              const h = hash2(sx * 13, sy * 17);
              line(sx+.4,sy+.8,sx+2,sy+h*2,2.3,isBakhmut ? '#241D17' : '#121410');
              line(sx,sy,sx+h*2.6,sy+h*2-1,1.5,
                isBakhmut ? (h>.55 ? '#AC916D' : '#77624B') : (h>.55 ? '#898475' : '#534F43'));
            }
          }
        };

        // Collect intact panel roof blocks & ruined footprints
        const roofBlocks = [];
        const ruinBlocks = [];
        const seen = new Uint8Array(gw * gh);
        const isEastBakhmutRuinCell = (gx, gy) => isBakhmut && gx >= 15 && (gy === 5 || gy === 6 || gy === 8 || gy === 9);
        const isIntactBldg = (gx, gy) => {
          if (isEastBakhmutRuinCell(gx, gy) || (isBakhmut && isBakhmutBattleShell(state.grid[gy]?.[gx]))) return false;
          const tp = state.grid[gy]?.[gx]?.type;
          return tp === 'building' || tp === 'urban_block';
        };
        for (let gy = 0; gy < gh; gy++) {
          for (let gx = 0; gx < gw; gx++) {
            const tp = state.grid[gy]?.[gx]?.type;
            if ((tp === 'ruins' || (isBakhmut && isBakhmutBattleShell(state.grid[gy][gx]))) && !isEastBakhmutRuinCell(gx, gy)) {
              ruinBlocks.push([gx * 2, gy * 2, (gx + 1) * 2, (gy + 1) * 2]);
              continue;
            }
            if (seen[gy * gw + gx] || !isIntactBldg(gx, gy)) continue;
            let xMax = gx;
            while (xMax + 1 < gw && !seen[gy * gw + (xMax + 1)] && isIntactBldg(xMax + 1, gy)) xMax++;
            let yMax = gy;
            outer: while (yMax + 1 < gh) {
              for (let tx = gx; tx <= xMax; tx++) {
                if (seen[(yMax + 1) * gw + tx] || !isIntactBldg(tx, yMax + 1)) break outer;
              }
              yMax++;
            }
            for (let ty = gy; ty <= yMax; ty++) {
              for (let tx = gx; tx <= xMax; tx++) seen[ty * gw + tx] = 1;
            }
            let damageRects = null;
            if (isBakhmut && gx === 1 && gy === 8 && xMax===5 && yMax===9) {
              damageRects = [[8.6, 16.0, 12.0, 20.0]];
            }
            roofBlocks.push({ wx0: gx * 2, wz0: gy * 2, wx1: (xMax + 1) * 2, wz1: (yMax + 1) * 2, damageRects, muted: false });
          }
        }
        if (isBakhmut) {
          // East ruined blocks & outskirts panel buildings
          ruinBlocks.push([30.0, 10.0, 36.0, 14.0]);
          ruinBlocks.push([30.0, 16.0, 39.2, 20.0]);
          roofBlocks.push({ wx0: 39.2, wz0: 16.0, wx1: 45.6, wz1: 20.0, damageRects: null, muted: false });
          roofBlocks.push({ wx0: 41.55, wz0: -3.45, wx1: 44.85, wz1: 9.35, damageRects: null, muted: false });
          roofBlocks.push({ wx0: 46.8, wz0: 9.6, wx1: 68, wz1: 19.8, damageRects: null, muted: false });
          roofBlocks.push({ wx0: -6.8, wz0: -8.6, wx1: -3.0, wz1: 4.6, damageRects: [[-6.2, -4.2, -3.4, -0.6]], muted: true });
          roofBlocks.push({ wx0: -5.8, wz0: 11.2, wx1: -2.0, wz1: 21.5, damageRects: null, muted: true });
          roofBlocks.push({ wx0: 24.9, wz0: -6.4, wx1: 33.3, wz1: -2.6, damageRects: [[30.8, -6.4, 33.3, -2.6]], muted: false });
          roofBlocks.push({ wx0: 36.4, wz0: -8.5, wx1: 41.3, wz1: -1.1, damageRects: [[36.4, -4.0, 38.9, -1.1]], muted: false });
        }

        // 3) Draw ruins
        for (let ri = 0; ri < ruinBlocks.length; ri++) {
          const [x0, z0, x1, z1] = ruinBlocks[ri];
          drawRuinBlock(x0, z0, x1, z1);
        }

        // Cast the shadows first, so a neighbouring roof covers them.
        for (let bi = 0; bi < roofBlocks.length; bi++) {
          const b = roofBlocks[bi];
          const rx = wxToX(b.wx0), ry = wzToY(b.wz0);
          const rw = Math.max(3, wxToX(b.wx1) - rx), rh = Math.max(3, wzToY(b.wz1) - ry);
          const rec=renderer3d?.getBuildingCutRec?.(Math.floor(b.wx0/2),Math.floor(b.wz0/2));
          const offset=Math.min(7,Math.max(2,(rec?.fullHeight || 4)*cellSize*.081));
          bctx.fillStyle='rgba(4,6,8,.80)';
          bctx.fillRect(rx+offset,ry+offset,rw,rh);
        }

        // 5) Pass B: Ash-concrete panel building roofs (#555750..#61635B), inner parapet (#6E7067), & HVAC/elevator shafts
        for (let bi = 0; bi < roofBlocks.length; bi++) {
          const b = roofBlocks[bi];
          const rx = wxToX(b.wx0), ry = wzToY(b.wz0);
          const rw = Math.max(3, wxToX(b.wx1) - rx), rh = Math.max(3, wzToY(b.wz1) - ry);
          const east = isBakhmut && b.wx0>=36;
          const roof=bctx.createLinearGradient(rx,ry,rx+rw,ry+rh);
          roof.addColorStop(0,east ? '#6D5A43' : isBakhmut ? (b.muted ? '#685B4A' : '#80705B') : (b.muted ? '#595C55' : '#6B6E65'));
          roof.addColorStop(1,east ? '#493D30' : isBakhmut ? (b.muted ? '#483F35' : '#5D5144') : (b.muted ? '#40433D' : '#565952'));
          bctx.fillStyle=roof;
          bctx.fillRect(rx,ry,rw,rh);
          for (let y=ry+3; y<ry+rh-1; y+=4) {
            line(rx+1,y,rx+rw-1,y,.6,'rgba(23,23,20,.42)');
            line(rx+1,y+.7,rx+rw-1,y+.7,.5,'rgba(225,221,200,.27)');
          }
          bctx.strokeStyle=east ? '#917654' : isBakhmut ? (b.muted ? '#857156' : '#AB9573') : (b.muted ? '#696C63' : '#989B8D');
          bctx.lineWidth = 0.95;
          bctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(1, rw - 1), Math.max(1, rh - 1));

          // Panel expansion joints + dark rectangular HVAC/elevator shafts on roof
          if (rw >= 12 && rh >= 8) {
            const bays = Math.max(1, Math.round(rw / 13));
            bctx.strokeStyle = 'rgba(36, 37, 33, 0.42)';
            bctx.lineWidth = 0.65;
            for (let k = 1; k < bays; k++) {
              const jx = rx + (rw * k) / bays;
              bctx.beginPath();
              bctx.moveTo(jx, ry + 1.2);
              bctx.lineTo(jx, ry + rh - 1.2);
              bctx.stroke();
            }
            for (let k = 0; k < bays; k++) {
              const sx = rx + (rw * (k + 0.42)) / bays;
              const sy = ry + rh * 0.36;
              bctx.fillStyle = '#181917';
              bctx.fillRect(sx + 0.8, sy + 0.8, 3.0, 2.3);
              bctx.fillStyle = '#A3A598';
              bctx.fillRect(sx-.45,sy-.55,2.7,1.9);
            }
          }

          // Localized partial roof breach rubble
          if (b.damageRects) {
            for (const [hx0, hz0, hx1, hz1] of b.damageRects) {
              drawRuinBlock(hx0, hz0, hx1, hz1);
            }
          }
        }

        // Warm ember glow on active Bakhmut fire hearths (R > G > B)
        if (isBakhmut) {
          const fireHearths = [[9.6, 18.0], [-5.0, -2.4], [32.0, -4.5], [37.6, -2.6]];
          for (let fi = 0; fi < fireHearths.length; fi++) {
            const fxP = wxToX(fireHearths[fi][0]);
            const fyP = wzToY(fireHearths[fi][1]);
            bctx.fillStyle = 'rgba(224, 138, 38, 0.32)';
            bctx.beginPath();
            bctx.arc(fxP, fyP, 3.0, 0, Math.PI * 2);
            bctx.fill();
            bctx.fillStyle = '#eb9f34';
            bctx.beginPath();
            bctx.arc(fxP, fyP, 1.4, 0, Math.PI * 2);
            bctx.fill();
          }
        }

        for (let i=0; i<4500; i++) {
          bctx.fillStyle=i%2 ? 'rgba(217,211,192,.10)' : 'rgba(8,7,5,.18)';
          bctx.fillRect(hash2(i,73)*cssW,hash2(53,i)*cssH,1,1);
        }
        // 6) Soft charcoal perimeter vignette (`rgba(6, 8, 8, 0..0.64)`)
        const vig = bctx.createRadialGradient(
          cssW * 0.5, cssH * 0.52, Math.min(cssW, cssH) * 0.32,
          cssW * 0.5, cssH * 0.52, Math.hypot(cssW, cssH) * 0.58
        );
        vig.addColorStop(0, 'rgba(6, 8, 8, 0)');
        vig.addColorStop(0.72, 'rgba(6, 8, 8, 0.22)');
        vig.addColorStop(1, 'rgba(6, 8, 8, 0.64)');
        bctx.fillStyle = vig;
        bctx.fillRect(0, 0, cssW, cssH);
        const clean = this._aerialClean ??= document.createElement('canvas');
        clean.width=backW;
        clean.height=backH;
        clean.getContext('2d').drawImage(this._minimapAerialBaseCanvas,0,0);
        this._aerialMarks=[];
        this._aerialRevision=null;
      }
    }

    if (this._aerialRevision !== reliefKey && this._aerialClean) {
      this._patchAerialMarks(renderer3d?._terrainField?.marks || [], dpr);
      this._aerialRevision = reliefKey;
    }
    this._minimapBgSig = `${layout}|${this._aerialBuildings}|${reliefKey}`;

    // 1. Blit cached baked drone aerial-photo base (1:1 backing pixels, < 0.12 ms, 0 GC)
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(this._minimapAerialBaseCanvas, 0, 0);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 2. Fog of War charcoal dim on unrevealed cells (`rgba(6, 8, 8, 0.34)`, 0 blue!)
    const fogGrid = Array.isArray(state.fog)
      ? state.fog
      : (Array.isArray(state.fog?.player) ? state.fog.player : null);
    const revealAll = Boolean(uiState?.revealAll);
    if (fogGrid && !revealAll) {
      ctx.fillStyle = 'rgba(6, 8, 8, 0.34)';
      for (let gy = 0; gy < gh; gy++) {
        const fRow = fogGrid[gy];
        if (!fRow) continue;
        const ry = offY + gy * cellSize;
        for (let gx = 0; gx < gw; gx++) {
          if (fRow[gx] === 1) {
            ctx.fillRect(offX + gx * cellSize, ry, cellSize + 0.35, cellSize + 0.35);
          }
        }
      }
    }

    // 2b. Barely perceptible white tactical grid (`rgba(255, 255, 255, 0.035)`)
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.035)';
    ctx.lineWidth = 0.7;
    ctx.beginPath();
    const stepPx = Math.max(8, cellSize * 2);
    for (let gxPx = ((offX % stepPx) + stepPx) % stepPx; gxPx < cssW; gxPx += stepPx) {
      const xLine = Math.round(gxPx) + 0.5;
      ctx.moveTo(xLine, 0);
      ctx.lineTo(xLine, cssH);
    }
    for (let gyPx = ((offY % stepPx) + stepPx) % stepPx; gyPx < cssH; gyPx += stepPx) {
      const yLine = Math.round(gyPx) + 0.5;
      ctx.moveTo(0, yLine);
      ctx.lineTo(cssW, yLine);
    }
    ctx.stroke();

    // 3. Fixed header sector designation (СЕКТОР С-4 / SECTOR S-4) + clipped tactical viewport
    const sectorHdrTxt = t(lang, 'hud6a.minimap_sector_s4');
    if (this._minimapSectorSig !== sectorHdrTxt) {
      this._minimapSectorSig = sectorHdrTxt;
      const scanLbl = this._el('hud6a-mm-scan-lbl');
      if (scanLbl) scanLbl.textContent = sectorHdrTxt;
    }

    this._minimapFrustum = null;
    if (hasCamTargetPre) {
      // North-up like the map. Pitch and yaw never shear the viewfinder.
      const cx=offX+tx*cellSize/2, cy=offY+tz*cellSize/2;
      const halfH=cellSize*halfRows, halfW=halfH*aspect;
      const l=cx-halfW,r=cx+halfW,t=cy-halfH,b=cy+halfH;
      this._minimapFrustum=[[l,t],[r,t],[r,b],[l,b]];
      ctx.save();
      ctx.setLineDash([]);
      ctx.beginPath();
      ctx.rect(2,2,cssW-4,cssH-4);
      ctx.clip();
      ctx.fillStyle='rgba(236,240,244,.07)';
      ctx.fillRect(l,t,2*halfW,2*halfH);
      ctx.strokeStyle='rgba(236,240,244,.60)';
      ctx.lineWidth=1;
      ctx.strokeRect(l,t,2*halfW,2*halfH);
      const arm=Math.min(6,halfW*.36,halfH*.36);
      ctx.beginPath();
      for (const [x,y] of this._minimapFrustum) {
        ctx.moveTo(x+Math.sign(cx-x)*arm,y);
        ctx.lineTo(x,y);
        ctx.lineTo(x,y+Math.sign(cy-y)*arm);
      }
      ctx.lineWidth=1.65;
      ctx.strokeStyle='rgba(246,248,243,.95)';
      ctx.stroke();
      ctx.restore();
    }

    // 4. Tactical markers over aerial photo: light-olive (#9EB86E) friendly with 1px dark outline, brick-red (#C9453B) spotted enemies
    const selUid = state.selectedUnitId;
    const allUnits = state.units || [];
    let allyDotsDrawn = 0;
    let hqDrawn = 0;
    const enemyDots = this._minimapEnemyIds ??= [];
    enemyDots.length = 0;
    let hiddenEnemyDotsSkipped = 0;
    const drawDiamond = (cx, cy, rx, ry = rx) => {
      ctx.beginPath();
      ctx.moveTo(cx, cy - ry);
      ctx.lineTo(cx + rx, cy);
      ctx.lineTo(cx, cy + ry);
      ctx.lineTo(cx - rx, cy);
      ctx.closePath();
    };
    const drawShield = (cx, cy, hw, hh) => {
      ctx.beginPath();
      ctx.moveTo(cx - hw, cy - hh);
      ctx.lineTo(cx + hw, cy - hh);
      ctx.lineTo(cx + hw, cy + hh * 0.22);
      ctx.lineTo(cx, cy + hh);
      ctx.lineTo(cx - hw, cy + hh * 0.22);
      ctx.closePath();
    };
    const drawChevron = (cx, cy, r) => {
      ctx.beginPath();
      ctx.moveTo(cx, cy - r * 1.05);
      ctx.lineTo(cx + r * 1.0, cy + r * 0.78);
      ctx.lineTo(cx, cy + r * 0.24);
      ctx.lineTo(cx - r * 1.0, cy + r * 0.78);
      ctx.closePath();
    };
    const drawSelectionBrackets = (cx, cy, b) => {
      const arm = 2.4;
      ctx.strokeStyle = '#F2F4F0';
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(cx - b, cy - b + arm); ctx.lineTo(cx - b, cy - b); ctx.lineTo(cx - b + arm, cy - b);
      ctx.moveTo(cx + b - arm, cy - b); ctx.lineTo(cx + b, cy - b); ctx.lineTo(cx + b, cy - b + arm);
      ctx.moveTo(cx - b, cy + b - arm); ctx.lineTo(cx - b, cy + b); ctx.lineTo(cx - b + arm, cy + b);
      ctx.moveTo(cx + b - arm, cy + b); ctx.lineTo(cx + b, cy + b); ctx.lineTo(cx + b, cy + b - arm);
      ctx.stroke();
    };

    for (let i = 0; i < allUnits.length; i++) {
      const u = allUnits[i];
      if (!u || !u.alive || u.embarkedInId != null) continue;
      if (u.team !== 'player' && renderer3d?.getSatelliteRevealFactor?.(u.x, u.y) < 0.2) {
        hiddenEnemyDotsSkipped++;
        continue;
      }
      const cx = offX + (u.x + 0.5) * cellSize;
      const cy = offY + (u.y + 0.5) * cellSize;
      const uDef = getUnitType(u.typeId);

      if (u.team === 'player') {
        const isHq = Boolean(u.typeId === 'hq' || u.typeId === 'hq_bunker' || u.isHq || uDef?.staticObj);
        if (isHq) {
          hqDrawn++;
          ctx.fillStyle = '#9EB86E';
          drawShield(cx, cy, 3.1, 3.5);
          ctx.fill();
          ctx.strokeStyle = '#0D100B';
          ctx.lineWidth = 1.0;
          ctx.stroke();
        } else {
          allyDotsDrawn++;
          const isSel = u.uid === selUid;
          const isArmor = Boolean(u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv' || uDef?.chassis === 'tracked' || uDef?.chassis === 'wheeled');
          const isInf = Boolean(u.typeId === 'ass' || u.typeId === 'inf' || u.typeId === 'eng' || u.typeId === 'par' || u.typeId === 'atg');
          if (isSel) {
            drawSelectionBrackets(cx,cy,Math.min(5.2,cellSize/2+1.4));
          }
          ctx.fillStyle = '#9EB86E';
          if (isArmor) {
            drawDiamond(cx, cy, 3.3, 2.95);
          } else if (isInf) {
            drawChevron(cx, cy, 2.9);
          } else {
            ctx.beginPath();
            ctx.arc(cx, cy, 2.4, 0, Math.PI * 2);
          }
          ctx.fill();
          ctx.strokeStyle = '#0D100B';
          ctx.lineWidth = 1.0;
          ctx.stroke();
        }
      } else {
        const isEnemyVisibleOnMinimap = revealAll || visibleToPlayer(state,u);
        if (!isEnemyVisibleOnMinimap) {
          hiddenEnemyDotsSkipped++;
          continue;
        }
        enemyDots.push(u.uid);
        const p = ((t0 + ((u.uid || i) * 370)) % 2200) / 2200;
        const br = Math.min(3.0+p*5.6,cx-3.5,cy-3.5,cssW-cx-3.5,cssH-cy-3.5);
        const ba = 0.36 * (1.0 - p);
        if (ba > 0.015) {
          ctx.strokeStyle = `rgba(201, 69, 59, ${ba.toFixed(3)})`;
          ctx.lineWidth = 0.85;
          ctx.beginPath();
          ctx.arc(cx, cy, br, 0, Math.PI * 2);
          ctx.stroke();
        }
        const isEnemyArmor = Boolean(u.typeId === 'tnk' || u.typeId === 'apc' || u.typeId === 'ifv' || uDef?.chassis === 'tracked' || uDef?.chassis === 'wheeled');
        ctx.fillStyle = '#C9453B';
        if (isEnemyArmor) {
          drawDiamond(cx, cy, 3.15, 2.85);
        } else {
          ctx.beginPath();
          ctx.arc(cx, cy, 2.45, 0, Math.PI * 2);
        }
        ctx.fill();
        ctx.strokeStyle = '#180807';
        ctx.lineWidth = 1.0;
        ctx.stroke();
      }
    }

    // 5. Satellite reconnaissance scanline sweep (warm olive-gold, 0 blue!)
    if (isSatScanning) {
      const scanP = Math.max(0, Math.min(1, scanElapsedMs / Math.max(1, this._minimapSatScanDurMs || 950)));
      const scanY = scanP * cssH;
      const trailH = 22;
      const grad = ctx.createLinearGradient(0, Math.max(0, scanY - trailH), 0, scanY);
      grad.addColorStop(0, 'rgba(168, 194, 122, 0.0)');
      grad.addColorStop(1, 'rgba(168, 194, 122, 0.28)');
      ctx.fillStyle = grad;
      ctx.fillRect(0, Math.max(0, scanY - trailH), cssW, Math.min(trailH, scanY));
      ctx.strokeStyle = 'rgba(214, 228, 178, 0.88)';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(0, scanY);
      ctx.lineTo(cssW, scanY);
      ctx.stroke();
    }

    const mmStats = this._lastMinimapStats || (this._lastMinimapStats = { allyDotsDrawn: 0, hqDrawn: 0, visibleEnemyDotsDrawn: 0, hiddenEnemyDotsSkipped: 0 });
    mmStats.allyDotsDrawn = allyDotsDrawn;
    mmStats.hqDrawn = hqDrawn;
    mmStats.visibleEnemyDotsDrawn = enemyDots.length;
    mmStats.hiddenEnemyDotsSkipped = hiddenEnemyDotsSkipped;

    if (typeof performance !== 'undefined') {
      this._lastMinimapDrawMs = +(performance.now() - t0).toFixed(3);
    }
  }

  _clearTurnPhaseBanner(resetKey = false) {
    if (this._lastUiState) this._lastUiState.turnBannerVisible=false;
    if (this._turnBannerRafId) {
      cancelAnimationFrame(this._turnBannerRafId);
      this._turnBannerRafId = null;
    }
    if (this._turnBannerHoldTimer) {
      clearTimeout(this._turnBannerHoldTimer);
      this._turnBannerHoldTimer = null;
    }
    if (this._turnBannerHideTimer) {
      clearTimeout(this._turnBannerHideTimer);
      this._turnBannerHideTimer = null;
    }
    const el = this._el('hud6a-turn-banner');
    if (el) {
      el.classList.remove('is-visible', 'is-fading', 'is-enemy');
      el.classList.add('hidden');
      el.setAttribute('aria-hidden', 'true');
    }
    if (resetKey) {
      this._lastTurnBannerKey = '';
    }
  }

  showTurnPhaseBanner({ isEnemy = false, turn = 1, maxTurns = null, lang = 'ru' } = {}) {
    const el = this._el('hud6a-turn-banner');
    if (!el) return;
    this._clearTurnPhaseBanner(false);
    if (this._lastUiState) this._lastUiState.turnBannerVisible=true;
    const titleEl = this._el('hud6a-tb-title');
    const subEl = this._el('hud6a-tb-sub');
    if (titleEl) {
      titleEl.textContent = isEnemy
        ? t(lang, 'hud6a.enemy_turn')
        : t(lang, 'hud6a.turn_banner_sector_title', { turn });
    }
    if (subEl) {
      subEl.textContent = isEnemy
        ? t(lang, 'hud6a.turn_banner_enemy_sub')
        : maxTurns == null ? t(lang,'hud6a.turn_banner_unlimited')
          : t(lang, 'hud6a.turn_banner_sub', { max: maxTurns });
    }
    el.classList.toggle('is-enemy', Boolean(isEnemy));
    el.classList.remove('hidden', 'is-fading');
    el.setAttribute('aria-hidden', 'false');
    void el.offsetWidth;
    el.classList.add('is-visible');

    // Stage 2.48 (?v=248a): Sync 220ms fade-in + 1350ms hold -> 350ms fade-out to first painted battle frame
    this._turnBannerRafId = requestAnimationFrame(() => {
      this._turnBannerRafId = requestAnimationFrame(() => {
        this._turnBannerRafId = null;
        this._turnBannerHoldTimer = setTimeout(() => {
          this._turnBannerHoldTimer = null;
          el.classList.remove('is-visible');
          el.classList.add('is-fading');
          this._turnBannerHideTimer = setTimeout(() => {
            this._turnBannerHideTimer = null;
            el.classList.remove('is-fading');
            el.classList.add('hidden');
            el.setAttribute('aria-hidden', 'true');
            if (this._lastUiState) this._lastUiState.turnBannerVisible=false;
          }, 360);
        }, 1570);
      });
    });
  }

  /**
   * Stage 2.48 (?v=248a): Compact mini-compass under minimap (rotating North arrow + 8-point cardinal label).
   * Updates DOM strictly on dirty-signature change (0 DOM reads/writes when idle).
   */
  syncHud6aCompass(state, uiState = {}, renderer3d = null) {
    const miniWrap = this._el('hud6a-mini-compass');
    const miniSvg = this._el('hud6a-mini-compass-svg');
    const miniLbl = this._el('hud6a-mini-compass-lbl');
    if (!miniWrap || !state) return;

    const lang = state.lang || this.lang || 'ru';
    const hide = Boolean(
      state.over ||
      uiState?.cinemaDemoActive ||
      uiState?.isPanorama
    );

    // Compute forward camera azimuth in degrees [0..360): 0=N (-Z), 90=E (+X), 180=S (+Z), 270=W (-X)
    let azDeg = 0;
    const sc = renderer3d?._squadCam;
    if (renderer3d?.isSquadCamActive?.() && sc && Number.isFinite(sc.curForwardYaw)) {
      const fwdX = Math.cos(sc.curForwardYaw);
      const fwdZ = -Math.sin(sc.curForwardYaw);
      azDeg = ((Math.atan2(fwdX, -fwdZ) * 180 / Math.PI) % 360 + 360) % 360;
    } else if (renderer3d?.camera) {
      const cam = renderer3d.camera;
      const fx = (cam.targetX || 0) - (cam.eyePos?.[0] || 0);
      const fz = (cam.targetZ || 0) - (cam.eyePos?.[2] || 0);
      if (Math.hypot(fx, fz) > 1e-4) {
        azDeg = ((Math.atan2(fx, -fz) * 180 / Math.PI) % 360 + 360) % 360;
      }
    }

    const degQ = Math.round(azDeg * 2);
    if (
      this._cLastLang === lang &&
      this._cLastHide === hide &&
      this._cLastDegQ === degQ
    ) {
      return;
    }
    this._cLastLang = lang;
    this._cLastHide = hide;
    this._cLastDegQ = degQ;

    const CARDINAL_KEYS = [
      'hud6a.compass_n',
      'hud6a.compass_ne',
      'hud6a.compass_e',
      'hud6a.compass_se',
      'hud6a.compass_s',
      'hud6a.compass_sw',
      'hud6a.compass_w',
      'hud6a.compass_nw'
    ];
    const cardIdx = Math.round(azDeg / 45) % 8;
    const cardText = t(lang, CARDINAL_KEYS[cardIdx]);

    if (!this._compassTelemetry) {
      this._compassTelemetry = {
        visible: false,
        headingDeg: 0,
        cardinalLabel: '',
        lang,
        basesCount: 0,
        allyBaseLabel: '',
        enemyBaseLabel: '',
        allyDist: 0,
        enemyDist: 0,
        domWriteCount: 0
      };
    }
    this._compassTelemetry.visible = !hide;
    this._compassTelemetry.headingDeg = +(azDeg.toFixed(1));
    this._compassTelemetry.cardinalLabel = cardText;
    this._compassTelemetry.lang = lang;
    this._compassTelemetry.domWriteCount++;
    if (hide) return;

    if (miniSvg) {
      miniSvg.style.transform = `rotate(${(-azDeg).toFixed(1)}deg)`;
    }
    if (miniLbl && miniLbl.textContent !== cardText) {
      miniLbl.textContent = cardText;
    }
    const cTip = t(lang, 'hud6a.mini_compass_tip');
    if (miniWrap.getAttribute('title') !== cTip) {
      miniWrap.setAttribute('title', cTip);
      miniWrap.setAttribute('aria-label', `${cTip} (${cardText})`);
    }
    return;
  }

  _legacySyncHud6aCompassUnused(state, uiState = {}, renderer3d = null) {
    const wrap = this._el('hud6a-compass');
    const track = this._el('hud6a-compass-track');
    if (!wrap || !track || !state) return;
    const lang = state.lang || this.lang || 'ru';
    const hide = true;
    const azDeg = 0;
    const PX_PER_DEG = 1.6;
    const CARDINAL_KEYS = [
      'hud6a.compass_n',
      'hud6a.compass_ne',
      'hud6a.compass_e',
      'hud6a.compass_se',
      'hud6a.compass_s',
      'hud6a.compass_sw',
      'hud6a.compass_w',
      'hud6a.compass_nw'
    ];

    // One-time static DOM build for compass ticks (-360..+720 deg at 15 deg step)
    if (!this._compassTrackBuilt) {
      this._compassTrackBuilt = true;
      this._compassLabelNodes = [];
      const frag = document.createDocumentFragment();
      for (let deg = -360; deg <= 720; deg += 15) {
        const norm = ((deg % 360) + 360) % 360;
        const isMajor = norm % 45 === 0;
        const isCardinal = norm % 90 === 0;
        const tick = document.createElement('div');
        tick.className = isCardinal ? 'hud6a-ctick is-cardinal' : (isMajor ? 'hud6a-ctick is-inter' : 'hud6a-ctick');
        tick.style.left = `${(deg * PX_PER_DEG).toFixed(1)}px`;
        const bar = document.createElement('span');
        bar.className = 'hud6a-ctick-bar';
        tick.appendChild(bar);
        if (isMajor) {
          const lbl = document.createElement('span');
          lbl.className = 'hud6a-ctick-lbl';
          const cIdx = (norm / 45) | 0;
          tick.appendChild(lbl);
          this._compassLabelNodes.push({ el: lbl, key: CARDINAL_KEYS[cIdx] });
        }
        frag.appendChild(tick);
      }
      track.textContent = '';
      track.appendChild(frag);
      this._compassLang = '';
    }

    // Update cardinal text strictly on language change
    if (this._compassLang !== lang) {
      this._compassLang = lang;
      const nodes = this._compassLabelNodes || [];
      for (let i = 0; i < nodes.length; i++) {
        nodes[i].el.textContent = t(lang, nodes[i].key);
      }
    }

    // Scroll cardinal tape smoothly via GPU transform
    track.style.transform = `translate3d(${(-azDeg * PX_PER_DEG).toFixed(1)}px, 0, 0)`;

    const cKeyIdx = (Math.round(azDeg / 45) % 8 + 8) % 8;
    this._compassTelemetry.cardinalLabel = t(lang, CARDINAL_KEYS[cKeyIdx]);
    this._compassTelemetry.domWriteCount++;
  }

  getCompassTelemetry() {
    return this._compassTelemetry ? { ...this._compassTelemetry } : {
      visible: false,
      headingDeg: 0,
      cardinalLabel: '',
      lang: this.lang || 'ru',
      basesCount: 0,
      allyBaseLabel: '',
      enemyBaseLabel: '',
      allyDist: 0,
      enemyDist: 0,
      domWriteCount: 0
    };
  }

  /**
   * Stage 5.2 Node 2B: Register an event-driven offscreen threat alert (ambush intercept, return fire,
   * flank/rear contact) in a pre-allocated zero-GC pool. Soft-fades after ~3.8s or dismisses immediately
   * when player turns SquadCam (Q/E) toward the threat source.
   */
  registerOffscreenThreatAlert(fromX, fromY, opts = {}) {
    if (!Number.isFinite(fromX) || !Number.isFinite(fromY)) return false;
    if (!this._offscreenThreatPool) {
      this._offscreenThreatPool = Array.from({ length: 6 }, () => ({
        active: false,
        fromX: 0,
        fromY: 0,
        createdMs: 0,
        ttlMs: 3800,
        kind: 'ambush'
      }));
    }
    if (!this._offscreenThreatTelemetry) {
      this._offscreenThreatTelemetry = {
        activeCount: 0,
        sides: { left: false, right: false, bottom: false },
        triggeredCount: 0,
        dismissedByTurnCount: 0,
        lastSide: null,
        lastDistTiles: 0,
        domWriteCount: 0
      };
    }
    const nowMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    const ttlMs = Math.max(1500, Math.min(5000, Number(opts?.ttlMs) || 3800));
    const pool = this._offscreenThreatPool;
    let slot = null;
    let oldest = pool[0];
    for (let i = 0; i < pool.length; i++) {
      const p = pool[i];
      if (p.active && p.fromX === fromX && p.fromY === fromY) {
        slot = p;
        break;
      }
      if (!p.active && !slot) slot = p;
      if (p.createdMs < oldest.createdMs) oldest = p;
    }
    if (!slot) slot = oldest;
    slot.active = true;
    slot.fromX = fromX;
    slot.fromY = fromY;
    slot.createdMs = nowMs;
    slot.ttlMs = ttlMs;
    slot.kind = opts?.kind || 'ambush';
    this._hasActiveOffscreenThreat = true;
    this._edgeThreatSig = '';
    this._offscreenThreatTelemetry.triggeredCount++;
    return true;
  }

  clearOffscreenThreats() {
    if (Array.isArray(this._offscreenThreatPool)) {
      for (let i = 0; i < this._offscreenThreatPool.length; i++) {
        this._offscreenThreatPool[i].active = false;
      }
    }
    this._hasActiveOffscreenThreat = false;
    this._edgeThreatSig = '';
    for (const id of ['hud6a-threat-left', 'hud6a-threat-right', 'hud6a-threat-bottom']) {
      const el = this._el(id);
      if (el) {
        el.classList.remove('is-visible');
        el.style.opacity = '0';
      }
    }
    if (this._offscreenThreatTelemetry) {
      this._offscreenThreatTelemetry.activeCount = 0;
      this._offscreenThreatTelemetry.sides.left = false;
      this._offscreenThreatTelemetry.sides.right = false;
      this._offscreenThreatTelemetry.sides.bottom = false;
    }
  }

  _getEdgeThreatSafeArea(force = false) {
    if (typeof window === 'undefined' || typeof document === 'undefined') {
      return { top: 64, bottom: 600, left: 12, right: 1268, minimapLeft: 1080, minimapBottom: 220 };
    }
    const vw = window.innerWidth || 1920;
    const vh = window.innerHeight || 1080;
    const mmEl = this._el('hud6a-minimap');
    const mmVis = Boolean(mmEl && !mmEl.classList.contains('hidden'));
    const cache = this._edgeThreatSafeAreaCache;
    if (!force && cache && cache.vw === vw && cache.vh === vh && cache.mmVis === mmVis) {
      return cache;
    }
    let topSafe = 58;
    let bottomSafe = vh - 104;
    let minimapLeft = vw - 12;
    let minimapBottom = topSafe;
    const topIds = ['hud6a-top-bar', 'hud6a-tr'];
    for (let i = 0; i < topIds.length; i++) {
      const el = this._el(topIds[i]);
      if (!el || el.classList.contains('hidden')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.bottom + 10 > topSafe) {
        topSafe = Math.ceil(r.bottom + 10);
      }
    }
    if (mmVis && mmEl) {
      const mr = mmEl.getBoundingClientRect();
      if (mr.width > 0 && mr.height > 0) {
        minimapLeft = Math.floor(mr.left - 10);
        if (mr.top < vh * 0.45) {
          minimapBottom = Math.ceil(mr.bottom + 10);
        }
      }
    }
    const botIds = ['hud6a-bc', 'hud6a-br'];
    for (let i = 0; i < botIds.length; i++) {
      const el = this._el(botIds[i]);
      if (!el || el.classList.contains('hidden')) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.top > 120 && r.top - 10 < bottomSafe) {
        bottomSafe = Math.floor(r.top - 10);
      }
    }
    const area = {
      vw,
      vh,
      mmVis,
      top: topSafe,
      bottom: Math.max(topSafe + 48, bottomSafe),
      left: 12,
      right: Math.max(80, vw - 12),
      minimapLeft,
      minimapBottom
    };
    this._edgeThreatSafeAreaCache = area;
    // Push safe-area CSS custom properties onto #hud-6a once per resize / minimap toggle (0 per-frame layout thrashing!)
    const rootEl = this._el('hud-6a');
    if (rootEl) {
      rootEl.style.setProperty('--hud6a-safe-top', `${area.top}px`);
      rootEl.style.setProperty('--hud6a-safe-bottom', `${Math.max(12, vh - area.bottom)}px`);
      rootEl.style.setProperty('--hud6a-safe-right-y', `${Math.max(area.minimapBottom + 18, Math.round((area.top + area.bottom) * 0.5))}px`);
    }
    return area;
  }

  syncHud6aEdgeThreats(state, uiState = {}, renderer3d = null, nowMs = (typeof performance !== 'undefined' ? performance.now() : Date.now())) {
    if (typeof window !== 'undefined' && (!this._edgeThreatSafeAreaCache || this._edgeThreatSafeAreaCache.vw !== window.innerWidth || this._edgeThreatSafeAreaCache.vh !== window.innerHeight)) {
      this._getEdgeThreatSafeArea(true);
    }
    if (!this._hasActiveOffscreenThreat) {
      if (this._edgeThreatSig && this._edgeThreatSig !== 'empty') {
        this._edgeThreatSig = 'empty';
        for (const id of ['hud6a-threat-left', 'hud6a-threat-right', 'hud6a-threat-bottom']) {
          const el = this._el(id);
          if (el) {
            el.classList.remove('is-visible');
            el.style.opacity = '0';
          }
        }
      }
      return;
    }
    const sc = renderer3d?._squadCam;
    const inSq = Boolean(state && !state.over && uiState?.squadCamActive && renderer3d?.isSquadCamActive?.() && sc);
    // Stage 2.16c-fix3 Node 1: Keep SquadCam free of screen-edge offscreen arrow clutter
    if (!inSq || true) {
      this.clearOffscreenThreats();
      return;
    }
    const u = (state.units || []).find((x) => x && x.alive && x.uid === sc.unitId) || getSelectedUnit(state);
    if (!u || !u.alive) {
      this.clearOffscreenThreats();
      return;
    }

    const yaw = Number(sc.curForwardYaw) || 0;
    const fwdX = Math.cos(yaw);
    const fwdZ = -Math.sin(yaw);
    const rightX = -fwdZ;
    const rightZ = fwdX;

    let leftDist = 999, leftAlpha = 0;
    let rightDist = 999, rightAlpha = 0;
    let botDist = 999, botAlpha = 0;
    let aliveCount = 0;

    const pool = this._offscreenThreatPool;
    for (let i = 0; i < pool.length; i++) {
      const a = pool[i];
      if (!a.active) continue;
      const age = nowMs - a.createdMs;
      if (age >= a.ttlMs) {
        a.active = false;
        continue;
      }
      const dx = a.fromX - u.x;
      const dz = a.fromY - u.y;
      const dEuclid = Math.hypot(dx, dz);
      if (dEuclid < 0.05) {
        a.active = false;
        continue;
      }
      const nx = dx / dEuclid;
      const nz = dz / dEuclid;
      const dotFwd = nx * fwdX + nz * fwdZ;
      const dotRight = nx * rightX + nz * rightZ;

      // Immediately dismiss when player manually rotates SquadCam (Q/E) toward the threat source!
      if (dotFwd >= 0.68) {
        a.active = false;
        if (this._offscreenThreatTelemetry) {
          this._offscreenThreatTelemetry.dismissedByTurnCount++;
        }
        continue;
      }

      aliveCount++;
      const distTiles = Math.max(1, Math.round(Math.abs(dx) + Math.abs(dz)));
      const rem = a.ttlMs - age;
      const alpha = rem < 900 ? Math.max(0.05, rem / 900) : 1.0;

      if (dotFwd <= -0.45) {
        if (distTiles < botDist) botDist = distTiles;
        if (alpha > botAlpha) botAlpha = alpha;
      } else if (dotRight < 0) {
        if (distTiles < leftDist) leftDist = distTiles;
        if (alpha > leftAlpha) leftAlpha = alpha;
      } else {
        if (distTiles < rightDist) rightDist = distTiles;
        if (alpha > rightAlpha) rightAlpha = alpha;
      }
    }

    if (aliveCount === 0) {
      this._hasActiveOffscreenThreat = false;
    }

    const lang = state.lang || this.lang || 'ru';
    const lQ = Math.round(leftAlpha * 10);
    const rQ = Math.round(rightAlpha * 10);
    const bQ = Math.round(botAlpha * 10);
    const sig = aliveCount === 0
      ? 'empty'
      : `${lang}|${lQ}:${leftDist}|${rQ}:${rightDist}|${bQ}:${botDist}`;

    if (this._offscreenThreatTelemetry) {
      this._offscreenThreatTelemetry.activeCount = aliveCount;
      this._offscreenThreatTelemetry.sides.left = lQ > 0;
      this._offscreenThreatTelemetry.sides.right = rQ > 0;
      this._offscreenThreatTelemetry.sides.bottom = bQ > 0;
      if (lQ > 0) {
        this._offscreenThreatTelemetry.lastSide = 'left';
        this._offscreenThreatTelemetry.lastDistTiles = leftDist;
      } else if (rQ > 0) {
        this._offscreenThreatTelemetry.lastSide = 'right';
        this._offscreenThreatTelemetry.lastDistTiles = rightDist;
      } else if (bQ > 0) {
        this._offscreenThreatTelemetry.lastSide = 'bottom';
        this._offscreenThreatTelemetry.lastDistTiles = botDist;
      }
    }

    if (sig === this._edgeThreatSig) return;
    this._edgeThreatSig = sig;
    if (this._offscreenThreatTelemetry) this._offscreenThreatTelemetry.domWriteCount++;

    const applyEdge = (elId, distId, alphaQ, distVal) => {
      const el = this._el(elId);
      if (!el) return;
      if (alphaQ > 0) {
        el.classList.add('is-visible');
        el.style.opacity = (alphaQ / 10).toFixed(1);
        const dEl = this._el(distId);
        if (dEl) {
          const txt = t(lang, 'hud6a.threat_dist_fmt', { dist: distVal });
          if (dEl.textContent !== txt) dEl.textContent = txt;
        }
      } else {
        el.classList.remove('is-visible');
        el.style.opacity = '0';
      }
    };
    applyEdge('hud6a-threat-left', 'hud6a-threat-left-dist', lQ, leftDist);
    applyEdge('hud6a-threat-right', 'hud6a-threat-right-dist', rQ, rightDist);
    applyEdge('hud6a-threat-bottom', 'hud6a-threat-bottom-dist', bQ, botDist);
  }

  getOffscreenThreatTelemetry() {
    if (!this._offscreenThreatTelemetry) {
      return {
        activeCount: 0,
        sides: { left: false, right: false, bottom: false },
        triggeredCount: 0,
        dismissedByTurnCount: 0,
        lastSide: null,
        lastDistTiles: 0,
        domWriteCount: 0
      };
    }
    const t0 = this._offscreenThreatTelemetry;
    return {
      ...t0,
      sides: { ...t0.sides }
    };
  }

  /**
   * Stage 5.6 Node 1A: Ambush houses use pure diegetic 3D red X-ray silhouettes + fading red foundation curtain
   * (ZERO «ЗАСАДА» / «AMBUSH» floating DOM text plaques!). Keeps container & pool cleanly hidden with 0 idle DOM writes.
   */
  syncHud6aAmbushCallouts(state, uiState = {}, renderer3d = null) {
    const wrap = this._el('hud6a-ambush-callouts');
    const lang = state?.lang || this.lang || 'ru';
    if (!this._ambushCalloutTelemetry) {
      this._ambushCalloutTelemetry = {
        visibleCount: 0,
        ambushTextCalloutCount: 0,
        activeWindowsCount: 0,
        lang,
        labelText: '',
        domWriteCount: 0
      };
    }
    const tel = this._ambushCalloutTelemetry;
    tel.visibleCount = 0;
    tel.ambushTextCalloutCount = 0;
    tel.activeWindowsCount = 0;
    tel.lang = lang;
    tel.labelText = '';
    if (!wrap) return;
    if (this._lastAmbushCalloutsSig === 'disabled_stage56') {
      return;
    }
    this._lastAmbushCalloutsSig = 'disabled_stage56';
    if (Array.isArray(this._ambushTagPool)) {
      for (let i = 0; i < this._ambushTagPool.length; i++) {
        const slot = this._ambushTagPool[i];
        if (slot && slot.visible) {
          slot.el.classList.add('hidden');
          slot.visible = false;
        }
      }
    }
    if (wrap.childElementCount > 0) {
      wrap.textContent = '';
    }
    tel.domWriteCount++;
  }

  getAmbushCalloutsTelemetry() {
    const t0 = this._ambushCalloutTelemetry;
    if (!t0) {
      return {
        visibleCount: 0,
        ambushTextCalloutCount: 0,
        activeWindowsCount: 0,
        lang: this.lang || 'ru',
        labelText: '',
        domWriteCount: 0
      };
    }
    return { ...t0 };
  }

  /**
   * Stage 5.6 Node 2B: Sync compact dark-graphite pentagonal shield badges strictly above live enemy MBTs.
   * Local inline SVG (cdnHits = 0, zero text): thin red outline + crisp white side-profile tank + 2 red armor chevrons
   * (hp >= 57 -> 2 chevrons, 1..56 -> 1 chevron, <= 0 -> hidden). Strict quantized dirty guard -> 0 idle DOM writes!
   */
  _computeHoverTargetDamagePreview(state, uiState = {}) {
    if (!state || state.over || state.activeTeam !== 'player' || uiState?.aiRunning || uiState?.cinemaDemoActive) return null;
    const hov = uiState?.hoverTile || state.hoverTile;
    if (!hov || !Number.isInteger(hov.x) || !Number.isInteger(hov.y)) return null;
    const sel = (state.units || []).find((u) => u && u.alive && u.team === 'player' && u.uid === state.selectedUnitId);
    if (!sel || getAvailableCombatAp(sel) < 2 || sel.acted || sel.attacked) return null;
    const enemy = (state.units || []).find((u) => u && u.alive && (u.hp || 0) > 0 && u.team !== 'player' && u.x === hov.x && u.y === hov.y);
    if (!enemy) return null;
    const wpnMode = sel.typeId === 'ass' ? (uiState?.assaultWeaponMode || 'mg') : undefined;
    const opts = wpnMode ? { weaponMode: wpnMode } : {};
    const chk = canExecutePlayerAttack(state, sel, enemy.x, enemy.y, opts);
    if (!chk || !chk.valid) return null;
    const prev = previewAttack(state, sel, enemy.x, enemy.y, opts);
    const dmg = Math.max(0, Math.round(prev?.expectedDamage || prev?.damage || 0));
    if (dmg <= 0) return null;
    const hpBefore = enemy.hp || 0;
    const hpAfter = Math.max(0, hpBefore - dmg);
    return {
      uid: enemy.uid,
      dmg,
      predictedDmg: dmg,
      hpBefore,
      hpAfter,
      expectedHpAfter: hpAfter,
      kill: hpAfter <= 0,
      hitArc: prev?.hitArc || null,
      flankHit: Boolean(prev?.flankHit),
      rearHit: Boolean(prev?.rearHit)
    };
  }

  /**
   * Stage 5.6 + 5.10: Compact dark-graphite pentagonal shield badges above live enemy tanks
   * with live chevron damage-preview blinking when hovered with an armed weapon (0 idle DOM writes!).
   */
  syncHud6aTankBadges(state, uiState = {}, renderer3d = null) {
    const wrap = this._el('hud6a-tank-badges');
    if (!this._tankBadgesTelemetry) {
      this._tankBadgesTelemetry = {
        visibleCount: 0,
        hpVisibleCount: 0,
        domWriteCount: 0,
        activeArmorSteps: 0,
        dmgPreviewActive: false,
        badges: []
      };
    }
    const tel = this._tankBadgesTelemetry;
    if (!wrap) return;
    // Stage 2.57 (?v=257a): Unified 2D Canvas overhead badges render ALL enemy tanks (`tnk`) with the exact 1:1
    // 28x25 square instrument plaque & canonical tank silhouette; keep DOM shield container hidden (0 duplicate shields!).
    if (this._tankBadgePool) {
      for (let i = 0; i < this._tankBadgePool.length; i++) {
        const s = this._tankBadgePool[i];
        if (s.visible) {
          s.visible = false;
          s.el.classList.add('hidden');
          tel.domWriteCount++;
        }
      }
    }
    tel.visibleCount = 0;
    tel.hpVisibleCount = 0;
    if (tel.badges.length > 0) tel.badges.length = 0;
    return;

    if (!this._tankBadgePool) {
      this._tankBadgePool = [];
      const frag = document.createDocumentFragment();
      // Compact 36x40 dark-graphite pentagonal shield w/ red border, white side-profile tank silhouette & 2 armor chevrons
      const shieldSvg =
        '<svg viewBox="0 0 36 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
          '<polygon points="3,3 33,3 33,24 18,37 3,24" fill="#171c22" fill-opacity="0.92" stroke="#e0312b" stroke-width="1.75" stroke-linejoin="miter"/>' +
          '<g fill="#f1f5f9">' +
            '<rect x="7.5" y="15.5" width="18.5" height="4.2" rx="1.6"/>' +
            '<polygon points="9.2,15.4 11.4,12.2 22.8,12.2 25.0,15.4"/>' +
            '<polygon points="12.4,12.0 14.0,9.0 20.6,9.0 21.8,12.0"/>' +
            '<rect x="20.6" y="9.8" width="9.8" height="1.65" rx="0.5"/>' +
            '<rect x="24.2" y="9.35" width="2.4" height="2.55" rx="0.5"/>' +
          '</g>' +
          '<polygon class="hud6a-tb-seg hud6a-tb-seg-0" points="9.0,23.2 17.2,23.2 17.2,27.0 11.6,27.0"/>' +
          '<polygon class="hud6a-tb-seg hud6a-tb-seg-1" points="18.8,23.2 27.0,23.2 24.4,27.0 18.8,27.0"/>' +
        '</svg>';
      for (let i = 0; i < 4; i++) {
        const el = document.createElement('div');
        el.className = 'hud6a-tank-badge hidden';
        el.dataset.slot = String(i);
        el.dataset.badgeKind = 'tank';
        el.dataset.iconClass = 'tank';
        el.dataset.armorSteps = '0';
        el.innerHTML = shieldSvg;
        frag.appendChild(el);
        this._tankBadgePool.push({
          el,
          seg0: el.querySelector('.hud6a-tb-seg-0'),
          seg1: el.querySelector('.hud6a-tb-seg-1'),
          visible: false,
          showHp: false,
          armorSteps: -1,
          dmgMask: -1,
          sx: -9999,
          sy: -9999
        });
      }
      wrap.textContent = '';
      wrap.appendChild(frag);
      this._lastTankBadgesSig = '';
    }

    const canShow = Boolean(
      state &&
      !state.over &&
      renderer3d &&
      renderer3d.camera &&
      renderer3d.camera.vpMat &&
      !uiState?.cinemaDemoActive &&
      !uiState?.isPanorama
    );
    const anchors = canShow && typeof renderer3d.getEnemyTankAnchors === 'function'
      ? renderer3d.getEnemyTankAnchors()
      : null;

    if (!this._tankBadgeProjScratch) {
      this._tankBadgeProjScratch = Array.from({ length: 4 }, () => ({ uid: -1, sx: 0, sy: 0, armorSteps: 0, dmgMask: 0, hp: 0, maxHp: 112, showHp: false }));
    }
    const dmgPrev = canShow ? this._computeHoverTargetDamagePreview(state, uiState) : null;
    const hov = uiState?.hoverTile || state?.hoverTile || null;
    const isWeaponSelected = Boolean(
      canShow && state.activeTeam === 'player' && !uiState?.aiRunning && (
        uiState?.weaponSelectActive ||
        uiState?.assaultWeaponMode === 'grenade' ||
        uiState?.assaultWeaponMode === 'rpg' ||
        uiState?.assaultWeaponMode === 'knife'
      )
    );
    const scratch = this._tankBadgeProjScratch;
    const vw = (typeof window !== 'undefined' ? window.innerWidth : 1280) || 1280;
    const vh = (typeof window !== 'undefined' ? window.innerHeight : 720) || 720;
    let visCount = 0;
    let hpVisCount = 0;
    let anyTankDmgPrev = false;

    if (canShow && Array.isArray(anchors) && anchors.length > 0) {
      const m = renderer3d.camera.vpMat;
      for (let i = 0; i < anchors.length; i++) {
        const a = anchors[i];
        if (!a || !a.active || (a.hp || 0) <= 0) continue;
        if (renderer3d._squadCam && renderer3d._squadCam.phase !== 'exiting' && renderer3d._squadHiddenRearUnitIds?.has?.(a.uid)) continue;
        const cw = m[3] * a.wx + m[7] * a.badgeWy + m[11] * a.wz + m[15];
        if (cw <= 0.05) continue;
        const cx = m[0] * a.wx + m[4] * a.badgeWy + m[8] * a.wz + m[12];
        const cy = m[1] * a.wx + m[5] * a.badgeWy + m[9] * a.wz + m[13];
        const cz = m[2] * a.wx + m[6] * a.badgeWy + m[10] * a.wz + m[14];
        const ndcZ = cz / cw;
        if (ndcZ < -1 || ndcZ > 1) continue;
        let sx = Math.round(((cx / cw) * 0.5 + 0.5) * vw);
        let sy = Math.round((0.5 - (cy / cw) * 0.5) * vh);
        // Keep strictly inside safe viewport area away from HUD chrome (hudOverlapCount = 0!)
        const compassHalfBand = vw <= 1320 ? 198 : 226;
        const minSafeY = Math.abs(sx - vw * 0.5) < compassHalfBand ? 116 : 56;
        if (sx < 42 || sx > vw - 42 || sy < minSafeY || sy > vh - 122) continue;
        if (sx < 276 && sy > vh - 246) continue;
        if (sx > vw - 228 && sy > vh - 108) continue;
        // Quantize to 2px grid so idle floating-point micro-jitter NEVER triggers DOM writes!
        sx = (sx >> 1) << 1;
        sy = (sy >> 1) << 1;
        const armorSteps = (a.hp >= 57) ? 2 : 1;
        let dmgMask = 0;
        if (dmgPrev && dmgPrev.uid === a.uid) {
          const stepsAfter = dmgPrev.hpAfter <= 0 ? 0 : (dmgPrev.hpAfter >= 57 ? 2 : 1);
          if (armorSteps >= 2 && stepsAfter < 2) dmgMask |= 2;
          if (armorSteps >= 1 && stepsAfter < 1) dmgMask |= 1;
          if (dmgMask === 0 && dmgPrev.dmg > 0) dmgMask = armorSteps >= 2 ? 2 : 1;
          if (dmgMask > 0) anyTankDmgPrev = true;
        }
        const maxHp = a.maxHp || 112;
        const isHovered = Boolean(hov && hov.x === a.gx && hov.y === a.gy);
        const isDamaged = (a.hp || 0) < maxHp;
        const showHp = Boolean(isHovered || isWeaponSelected || isDamaged || dmgMask > 0);
        if (showHp) hpVisCount++;
        if (visCount < scratch.length) {
          const dst = scratch[visCount++];
          dst.uid = a.uid;
          dst.sx = sx;
          dst.sy = sy;
          dst.armorSteps = armorSteps;
          dst.dmgMask = dmgMask;
          dst.hp = a.hp;
          dst.maxHp = maxHp;
          dst.showHp = showHp;
        }
      }
    }

    let sig = String(visCount);
    for (let i = 0; i < visCount; i++) {
      const sc = scratch[i];
      sig += `|${sc.uid}:${sc.sx},${sc.sy}:${sc.armorSteps}:${sc.dmgMask}:${sc.showHp ? 1 : 0}`;
    }

    tel.visibleCount = visCount;
    tel.hpVisibleCount = hpVisCount;
    tel.activeArmorSteps = visCount > 0 ? scratch[0].armorSteps : 0;
    tel.dmgPreviewActive = anyTankDmgPrev;

    if (sig === this._lastTankBadgesSig) {
      return;
    }
    this._lastTankBadgesSig = sig;

    const pool = this._tankBadgePool;
    tel.badges.length = 0;
    for (let i = 0; i < pool.length; i++) {
      const slot = pool[i];
      if (i < visCount) {
        const sc = scratch[i];
        if (!slot.visible) {
          slot.el.classList.remove('hidden');
          slot.visible = true;
        }
        if (slot.armorSteps !== sc.armorSteps || slot.dmgMask !== sc.dmgMask) {
          slot.armorSteps = sc.armorSteps;
          slot.dmgMask = sc.dmgMask;
          slot.el.dataset.armorSteps = String(sc.armorSteps);
          slot.el.dataset.dmgPreview = sc.dmgMask > 0 ? '1' : '0';
          slot.seg0?.classList.toggle('is-lit', sc.armorSteps >= 1);
          slot.seg1?.classList.toggle('is-lit', sc.armorSteps >= 2);
          slot.seg0?.classList.toggle('is-dmg-preview', (sc.dmgMask & 1) !== 0);
          slot.seg1?.classList.toggle('is-dmg-preview', (sc.dmgMask & 2) !== 0);
        }
        if (slot.showHp !== sc.showHp) {
          slot.showHp = sc.showHp;
          slot.el.classList.toggle('show-hp', sc.showHp);
          slot.el.dataset.hpVisible = sc.showHp ? '1' : '0';
        }
        if (slot.sx !== sc.sx || slot.sy !== sc.sy) {
          slot.sx = sc.sx;
          slot.sy = sc.sy;
          slot.el.style.transform = `translate3d(${sc.sx}px, ${sc.sy}px, 0) translate(-50%, -100%)`;
        }
        tel.badges.push({ uid: sc.uid, sx: sc.sx, sy: sc.sy, armorSteps: sc.armorSteps, hp: sc.hp, maxHp: sc.maxHp, showHp: sc.showHp });
      } else if (slot.visible) {
        slot.el.classList.add('hidden');
        slot.el.classList.remove('show-hp');
        slot.el.dataset.armorSteps = '0';
        slot.el.dataset.hpVisible = '0';
        slot.visible = false;
        slot.showHp = false;
        slot.armorSteps = 0;
      }
    }
    tel.domWriteCount++;
  }

  getTankBadgesTelemetry() {
    const t0 = this._tankBadgesTelemetry;
    if (!t0) {
      return { visibleCount: 0, hpVisibleCount: 0, domWriteCount: 0, activeArmorSteps: 0, badges: [] };
    }
    return {
      visibleCount: t0.visibleCount,
      hpVisibleCount: t0.hpVisibleCount || 0,
      domWriteCount: t0.domWriteCount,
      activeArmorSteps: t0.activeArmorSteps,
      badges: t0.badges.map((b) => ({ ...b }))
    };
  }

  /**
   * Stage 5.7 Node 2: Compact dark-graphite pentagonal shield badges strictly above live enemy OP (`for`)
   * and Fiber FPV (`fpv_fiber`) fortifications. Inline SVG (cdnHits = 0, zero text, zero yellow frames):
   * thin red border + crisp white tripod MG / quadcopter icon + red chevron at bottom.
   * Quantized 2px dirty guard -> idleHudDomWrites = 0!
   */
  syncHud6aFortBadges(state, uiState = {}, renderer3d = null) {
    const wrap = this._el('hud6a-fort-badges');
    if (!this._fortBadgesTelemetry) {
      this._fortBadgesTelemetry = {
        visibleCount: 0,
        hpVisibleCount: 0,
        opVisibleCount: 0,
        fiberVisibleCount: 0,
        ewVisibleCount: 0,
        overwatchMarkerCount: 0,
        dmgPreviewActive: false,
        domWriteCount: 0,
        badges: []
      };
    }
    const tel = this._fortBadgesTelemetry;
    if (!wrap) return;
    // Stage 2.57 (?v=257a): Unified 2D Canvas overhead badges render ALL enemy OP/Fiber/EW units with the exact 1:1
    // 28x25 square instrument plaque & canonical silhouettes; keep DOM shield container hidden (0 duplicate shields!).
    if (this._fortBadgePool) {
      for (let i = 0; i < this._fortBadgePool.length; i++) {
        const s = this._fortBadgePool[i];
        if (s.visible) {
          s.visible = false;
          s.el.classList.add('hidden');
          tel.domWriteCount++;
        }
      }
    }
    tel.visibleCount = 0;
    tel.hpVisibleCount = 0;
    tel.opVisibleCount = 0;
    tel.fiberVisibleCount = 0;
    tel.ewVisibleCount = 0;
    if (tel.badges.length > 0) tel.badges.length = 0;
    return;

    if (!this._fortBadgePool) {
      this._fortBadgePool = [];
      const frag = document.createDocumentFragment();
      // Stage 5.14 Node 3.2: OP Strongpoint (`for`) uses an unmistakable reinforced pillbox/ДОТ bunker silhouette
      // with horizontal firing embrasure slit & muzzle tip (zero resemblance to MBT tank or infantry!).
      const opShieldSvg =
        '<svg viewBox="0 0 36 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
          '<polygon points="3,3 33,3 33,24 18,37 3,24" fill="#171c22" fill-opacity="0.92" stroke="#e0312b" stroke-width="1.75" stroke-linejoin="miter"/>' +
          '<g class="hud6a-ow-mark">' +
            '<circle cx="28.2" cy="7.4" r="2.1" fill="none" stroke="#8a949e" stroke-width="1.05"/>' +
            '<circle cx="28.2" cy="7.4" r="0.8" fill="#e85d4a"/>' +
          '</g>' +
          '<g fill="#f1f5f9">' +
            '<polygon points="7.4,19.4 9.6,11.6 13.4,9.6 22.6,9.6 26.4,11.6 28.6,19.4"/>' +
            '<rect x="6.2" y="19.2" width="23.6" height="2.5" rx="0.5"/>' +
          '</g>' +
          '<rect x="10.8" y="13.2" width="14.4" height="2.8" rx="0.6" fill="#171c22"/>' +
          '<rect x="17.4" y="14.0" width="9.8" height="1.25" rx="0.4" fill="#f1f5f9"/>' +
          '<polygon class="hud6a-tb-seg hud6a-tb-seg-0 is-lit" points="11.0,24.6 18.0,29.2 25.0,24.6 25.0,27.3 18.0,31.9 11.0,27.3"/>' +
        '</svg>';
      // Fiber Variant 3: Dark-graphite pentagonal shield + red border + white quadcopter icon + red chevron
      const fiberShieldSvg =
        '<svg viewBox="0 0 36 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
          '<polygon points="3,3 33,3 33,24 18,37 3,24" fill="#171c22" fill-opacity="0.92" stroke="#e0312b" stroke-width="1.75" stroke-linejoin="miter"/>' +
          '<g fill="none" stroke="#f1f5f9" stroke-width="1.55" stroke-linecap="round">' +
            '<line x1="11.2" y1="10.2" x2="24.8" y2="20.4"/>' +
            '<line x1="24.8" y1="10.2" x2="11.2" y2="20.4"/>' +
            '<circle cx="10.6" cy="9.8" r="3.0" stroke-width="1.35"/>' +
            '<circle cx="25.4" cy="9.8" r="3.0" stroke-width="1.35"/>' +
            '<circle cx="10.6" cy="20.8" r="3.0" stroke-width="1.35"/>' +
            '<circle cx="25.4" cy="20.8" r="3.0" stroke-width="1.35"/>' +
          '</g>' +
          '<rect x="15.2" y="12.9" width="5.6" height="4.8" rx="1.1" fill="#f1f5f9"/>' +
          '<polygon class="hud6a-tb-seg hud6a-tb-seg-0 is-lit" points="11.0,25.2 18.0,29.8 25.0,25.2 25.0,27.9 18.0,32.5 11.0,27.9"/>' +
        '</svg>';
      // Stage 5.10 Node 1.3: EW Station pentagonal shield + red border + crisp white antenna/dish & signal arcs + red chevron
      const ewShieldSvg =
        '<svg viewBox="0 0 36 40" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">' +
          '<polygon points="3,3 33,3 33,24 18,37 3,24" fill="#171c22" fill-opacity="0.92" stroke="#e0312b" stroke-width="1.75" stroke-linejoin="miter"/>' +
          '<g fill="none" stroke="#f1f5f9" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
            '<path d="M12.2,17.2 A5.8,5.8 0 0,1 20.8,9.8"/>' +
            '<line x1="16.4" y1="13.8" x2="19.8" y2="10.4"/>' +
            '<circle cx="20.2" cy="10.0" r="1.2" fill="#f1f5f9"/>' +
            '<path d="M22.2,8.6 A4.2,4.2 0 0,1 24.4,13.6" stroke-width="1.25"/>' +
            '<path d="M24.6,7.0 A7.2,7.2 0 0,1 27.6,15.2" stroke-width="1.15"/>' +
            '<line x1="15.8" y1="15.6" x2="15.8" y2="21.8" stroke-width="1.7"/>' +
            '<line x1="11.8" y1="22.0" x2="15.8" y2="18.6"/>' +
            '<line x1="19.8" y1="22.0" x2="15.8" y2="18.6"/>' +
          '</g>' +
          '<polygon class="hud6a-tb-seg hud6a-tb-seg-0 is-lit" points="11.0,25.2 18.0,29.8 25.0,25.2 25.0,27.9 18.0,32.5 11.0,27.9"/>' +
        '</svg>';
      for (let i = 0; i < 12; i++) {
        const kind = i < 4 ? 'op' : (i < 8 ? 'fiber' : 'ew');
        const el = document.createElement('div');
        el.className = 'hud6a-tank-badge hidden';
        el.dataset.slot = String(i);
        el.dataset.badgeKind = kind;
        el.dataset.iconClass = kind === 'op' ? 'fort' : (kind === 'fiber' ? 'fpv' : 'ew');
        el.innerHTML = kind === 'op' ? opShieldSvg : (kind === 'fiber' ? fiberShieldSvg : ewShieldSvg);
        frag.appendChild(el);
        this._fortBadgePool.push({
          el,
          seg0: el.querySelector('.hud6a-tb-seg-0'),
          kind,
          visible: false,
          showHp: false,
          dmgPrev: false,
          hasOw: false,
          sx: -9999,
          sy: -9999
        });
      }
      wrap.textContent = '';
      wrap.appendChild(frag);
      this._lastFortBadgesSig = '';
    }

    const canShow = Boolean(
      state &&
      !state.over &&
      renderer3d &&
      renderer3d.camera &&
      renderer3d.camera.vpMat &&
      !uiState?.cinemaDemoActive &&
      !uiState?.isPanorama
    );
    const opAnchors = canShow && typeof renderer3d.getEnemyOpAnchors === 'function'
      ? renderer3d.getEnemyOpAnchors()
      : null;
    const fiberAnchors = canShow && typeof renderer3d.getEnemyFiberAnchors === 'function'
      ? renderer3d.getEnemyFiberAnchors()
      : null;
    const ewAnchors = canShow && typeof renderer3d.getEnemyEwAnchors === 'function'
      ? renderer3d.getEnemyEwAnchors()
      : null;
    const dmgPrev = canShow ? this._computeHoverTargetDamagePreview(state, uiState) : null;
    const hov = uiState?.hoverTile || state?.hoverTile || null;
    const isWeaponSelected = Boolean(
      canShow && state.activeTeam === 'player' && !uiState?.aiRunning && (
        uiState?.weaponSelectActive ||
        uiState?.assaultWeaponMode === 'grenade' ||
        uiState?.assaultWeaponMode === 'rpg' ||
        uiState?.assaultWeaponMode === 'knife'
      )
    );

    if (!this._fortBadgeProjScratch) {
      this._fortBadgeProjScratch = Array.from({ length: 12 }, () => ({ uid: -1, kind: 'op', sx: 0, sy: 0, hp: 0, maxHp: 90, showHp: false, dmgPrev: false, hasOw: false }));
    }
    const scratch = this._fortBadgeProjScratch;
    const vw = (typeof window !== 'undefined' ? window.innerWidth : 1280) || 1280;
    const vh = (typeof window !== 'undefined' ? window.innerHeight : 720) || 720;
    let opVis = 0;
    let fiberVis = 0;
    let ewVis = 0;
    let owCnt = 0;
    let hpVisCnt = 0;
    let anyFortDmgPrev = false;

    const projectAnchors = (anchors, kind, baseIdx, maxCount) => {
      if (!canShow || !Array.isArray(anchors) || anchors.length === 0) return 0;
      const m = renderer3d.camera.vpMat;
      let count = 0;
      for (let i = 0; i < anchors.length && count < maxCount; i++) {
        const a = anchors[i];
        if (!a || !a.active || (a.hp || 0) <= 0) continue;
        const cw = m[3] * a.wx + m[7] * a.badgeWy + m[11] * a.wz + m[15];
        if (cw <= 0.05) continue;
        const cx = m[0] * a.wx + m[4] * a.badgeWy + m[8] * a.wz + m[12];
        const cy = m[1] * a.wx + m[5] * a.badgeWy + m[9] * a.wz + m[13];
        const cz = m[2] * a.wx + m[6] * a.badgeWy + m[10] * a.wz + m[14];
        const ndcZ = cz / cw;
        if (ndcZ < -1 || ndcZ > 1) continue;
        let sx = Math.round(((cx / cw) * 0.5 + 0.5) * vw);
        let sy = Math.round((0.5 - (cy / cw) * 0.5) * vh);
        const compassHalfBand = vw <= 1320 ? 198 : 226;
        const minSafeY = Math.abs(sx - vw * 0.5) < compassHalfBand ? 116 : 56;
        if (sx < 42 || sx > vw - 42 || sy < minSafeY || sy > vh - 122) continue;
        if (sx < 276 && sy > vh - 246) continue;
        if (sx > vw - 228 && sy > vh - 108) continue;
        sx = (sx >> 1) << 1;
        sy = (sy >> 1) << 1;
        const isDmgP = Boolean(dmgPrev && dmgPrev.uid === a.uid && dmgPrev.dmg > 0);
        const hasOw = kind === 'op';
        const maxHp = a.maxHp || (kind === 'op' ? 90 : (kind === 'fiber' ? 75 : 65));
        const isHovered = Boolean(hov && hov.x === a.gx && hov.y === a.gy);
        const isDamaged = (a.hp || 0) < maxHp;
        const showHp = Boolean(isHovered || isWeaponSelected || isDamaged || isDmgP);
        if (isDmgP) anyFortDmgPrev = true;
        if (hasOw) owCnt++;
        if (showHp) hpVisCnt++;
        const dst = scratch[baseIdx + count];
        dst.uid = a.uid;
        dst.kind = kind;
        dst.sx = sx;
        dst.sy = sy;
        dst.hp = a.hp;
        dst.maxHp = maxHp;
        dst.showHp = showHp;
        dst.dmgPrev = isDmgP;
        dst.hasOw = hasOw;
        count++;
      }
      return count;
    };

    opVis = projectAnchors(opAnchors, 'op', 0, 4);
    fiberVis = projectAnchors(fiberAnchors, 'fiber', 4, 4);
    ewVis = projectAnchors(ewAnchors, 'ew', 8, 4);

    let sig = `${opVis}:${fiberVis}:${ewVis}`;
    for (let i = 0; i < opVis; i++) {
      const sc = scratch[i];
      sig += `|O${sc.uid}:${sc.sx},${sc.sy}:${sc.showHp ? 1 : 0}:${sc.dmgPrev ? 1 : 0}:${sc.hasOw ? 1 : 0}`;
    }
    for (let i = 0; i < fiberVis; i++) {
      const sc = scratch[4 + i];
      sig += `|F${sc.uid}:${sc.sx},${sc.sy}:${sc.showHp ? 1 : 0}:${sc.dmgPrev ? 1 : 0}`;
    }
    for (let i = 0; i < ewVis; i++) {
      const sc = scratch[8 + i];
      sig += `|E${sc.uid}:${sc.sx},${sc.sy}:${sc.showHp ? 1 : 0}:${sc.dmgPrev ? 1 : 0}`;
    }

    tel.opVisibleCount = opVis;
    tel.fiberVisibleCount = fiberVis;
    tel.ewVisibleCount = ewVis;
    tel.overwatchMarkerCount = owCnt;
    tel.hpVisibleCount = hpVisCnt;
    tel.dmgPreviewActive = anyFortDmgPrev;
    tel.visibleCount = opVis + fiberVis + ewVis;

    if (sig === this._lastFortBadgesSig) {
      return;
    }
    this._lastFortBadgesSig = sig;

    const pool = this._fortBadgePool;
    tel.badges.length = 0;
    for (let i = 0; i < 12; i++) {
      const slot = pool[i];
      const localIdx = i < 4 ? i : (i < 8 ? i - 4 : i - 8);
      const activeCnt = i < 4 ? opVis : (i < 8 ? fiberVis : ewVis);
      if (localIdx < activeCnt) {
        const sc = scratch[i];
        if (!slot.visible) {
          slot.el.classList.remove('hidden');
          slot.visible = true;
        }
        if (slot.dmgPrev !== sc.dmgPrev) {
          slot.dmgPrev = sc.dmgPrev;
          slot.el.dataset.dmgPreview = sc.dmgPrev ? '1' : '0';
          slot.seg0?.classList.toggle('is-dmg-preview', sc.dmgPrev);
        }
        if (slot.hasOw !== sc.hasOw) {
          slot.hasOw = sc.hasOw;
          slot.el.classList.toggle('has-overwatch', sc.hasOw);
        }
        if (slot.showHp !== sc.showHp) {
          slot.showHp = sc.showHp;
          slot.el.classList.toggle('show-hp', sc.showHp);
          slot.el.dataset.hpVisible = sc.showHp ? '1' : '0';
        }
        if (slot.sx !== sc.sx || slot.sy !== sc.sy) {
          slot.sx = sc.sx;
          slot.sy = sc.sy;
          slot.el.style.transform = `translate3d(${sc.sx}px, ${sc.sy}px, 0) translate(-50%, -100%)`;
        }
        tel.badges.push({ uid: sc.uid, kind: sc.kind, sx: sc.sx, sy: sc.sy, hp: sc.hp, maxHp: sc.maxHp, showHp: sc.showHp, dmgPrev: sc.dmgPrev, hasOw: sc.hasOw });
      } else if (slot.visible) {
        slot.el.classList.add('hidden');
        slot.el.classList.remove('show-hp');
        slot.el.dataset.hpVisible = '0';
        slot.visible = false;
        slot.showHp = false;
        slot.dmgPrev = false;
        slot.seg0?.classList.remove('is-dmg-preview');
      }
    }
    tel.domWriteCount++;
  }

  getFortBadgesTelemetry() {
    const t0 = this._fortBadgesTelemetry;
    if (!t0) {
      return { visibleCount: 0, hpVisibleCount: 0, opVisibleCount: 0, fiberVisibleCount: 0, ewVisibleCount: 0, overwatchMarkerCount: 0, dmgPreviewActive: false, domWriteCount: 0, badges: [] };
    }
    return {
      visibleCount: t0.visibleCount,
      hpVisibleCount: t0.hpVisibleCount || 0,
      opVisibleCount: t0.opVisibleCount,
      fiberVisibleCount: t0.fiberVisibleCount,
      ewVisibleCount: t0.ewVisibleCount || 0,
      overwatchMarkerCount: t0.overwatchMarkerCount || 0,
      dmgPreviewActive: Boolean(t0.dmgPreviewActive),
      domWriteCount: t0.domWriteCount,
      badges: t0.badges.map((b) => ({ ...b }))
    };
  }

  getTargetPreviewTelemetry() {
    const tb = this._tankBadgesTelemetry;
    const fb = this._fortBadgesTelemetry;
    return {
      targetChevronDamagePreviewActive: Boolean(tb?.dmgPreviewActive || fb?.dmgPreviewActive),
      tankDmgPreviewActive: Boolean(tb?.dmgPreviewActive),
      fortDmgPreviewActive: Boolean(fb?.dmgPreviewActive),
      ewBadgeVisibleCount: fb?.ewVisibleCount || 0,
      overwatchMarkerCount: fb?.overwatchMarkerCount || 0
    };
  }

  getHud6aWeaponTargetsTelemetry() {
    const t0 = this._hud6aWeaponTargets;
    if (!t0) {
      return {
        mg: 0,
        grenade: 0,
        rpg: 0,
        readySlots: [],
        lang: this.lang || 'ru',
        domWriteCount: 0
      };
    }
    const readySlots = [];
    if (t0.mg > 0) readySlots.push('mg');
    if (t0.grenade > 0) readySlots.push('grenade');
    if (t0.rpg > 0) readySlots.push('rpg');
    return {
      mg: t0.mg,
      grenade: t0.grenade,
      rpg: t0.rpg,
      readySlots,
      lang: t0.lang,
      domWriteCount: t0.domWriteCount
    };
  }

  _updateHud6a(state, uiState = {}) {
    const root = this._el('hud-6a');
    if (!root || !state) return;
    this._lastState = state;
    this._lastUiState = uiState;
    const lang = state.lang || this.lang || 'ru';
    // Deterministically guarantee combat HUD & bottom bar stay visible on player turn (zero stuck hidden/dim classes!)
    const isPlayerActive = Boolean(state.activeTeam === 'player' && !state.over && !uiState?.aiRunning && !uiState?.cinemaDemoActive);
    if (isPlayerActive) {
      if (root.classList.contains('hidden')) root.classList.remove('hidden');
      if (root.style.display) root.style.display = '';
      if (root.style.opacity) root.style.opacity = '';
      const gs = this._el('game-screen');
      if (gs && gs.classList.contains('enemy-turn-active')) {
        gs.classList.remove('enemy-turn-active');
      }
      const cvWrap = this._el('cv-wrap');
      if (cvWrap && cvWrap.classList.contains('is-squad-hud-dim')) {
        cvWrap.classList.remove('is-squad-hud-dim');
      }
      for (const id of ['hud6a-tc', 'hud6a-tr', 'hud6a-bl', 'hud6a-bc', 'hud6a-squad-strip', 'hud6a-br']) {
        const part = this._el(id);
        if (part) {
          if (part.classList.contains('hidden')) part.classList.remove('hidden');
          if (part.style.display) part.style.display = '';
          if (part.style.opacity) part.style.opacity = '';
          if (part.style.visibility) part.style.visibility = '';
        }
      }
    }

    // 1. Top-Center Unified Bar: Live Ally Pips vs Enemy Pips + Turn Number (No Duplicate Top-Left Counter)
    const curTurnNum = Math.max(1, state.turn || 1);
    const turnStr = String(curTurnNum).padStart(2, '0');
    const vcMaxTurns = getScenarioMaxTurns(state);
    let aliveAllies = 0;
    let aliveEnemies = 0;
    const allUnits = state.units || [];
    for (let i = 0; i < allUnits.length; i++) {
      const eu = allUnits[i];
      if (!eu) continue;
      const visHold = uiState?.visualHpOverrides?.get?.(eu.uid);
      const isVisAlive = eu.alive || Boolean(visHold?.holdPreImpact && (visHold.hp ?? 0) > 0);
      if (!isVisAlive) continue;
      if (eu.team === 'enemy') {
        aliveEnemies++;
      } else if (eu.team === 'player' && eu.embarkedInId == null && !getUnitType(eu.typeId)?.staticObj) {
        aliveAllies++;
      }
    }

    const tcSig = `${lang}|${curTurnNum}|${vcMaxTurns ?? 0}|${aliveAllies}|${aliveEnemies}`;
    if (tcSig !== this._lastHud6aTcSig) {
      this._lastHud6aTcSig = tcSig;
      const turnEl = this._el('hud6a-turn-txt');
      if (turnEl) {
        turnEl.textContent = vcMaxTurns !== null
          ? t(lang, 'hud6a.turn_limit_fmt', { turn: curTurnNum, max: vcMaxTurns })
          : t(lang, 'hud6a.turn_fmt', { turn: turnStr });
      }
      const aWrap = this._el('hud6a-tc-allies');
      const eWrap = this._el('hud6a-tc-enemies');
      const aPips = this._el('hud6a-tc-allies-pips');
      const ePips = this._el('hud6a-tc-enemies-pips');
      const aCnt = this._el('hud6a-tc-allies-cnt');
      const eCnt = this._el('hud6a-tc-enemies-cnt');
      if (aWrap) aWrap.setAttribute('title', t(lang, 'hud6a.tc_allies_tip'));
      if (eWrap) eWrap.setAttribute('title', t(lang, 'hud6a.tc_enemies_tip'));
      if (aCnt) aCnt.textContent = String(aliveAllies);
      if (eCnt) eCnt.textContent = String(aliveEnemies);
      if (aPips) {
        const nA = Math.min(8, aliveAllies);
        let hA = '';
        for (let k = 0; k < nA; k++) hA += '<span class="hud6a-tc-pip is-ally"></span>';
        aPips.innerHTML = hA;
      }
      if (ePips) {
        const nE = Math.min(10, aliveEnemies);
        let hE = '';
        for (let k = 0; k < nE; k++) hE += '<span class="hud6a-tc-pip is-enemy"></span>';
        ePips.innerHTML = hE;
      }
    }

    // 1b. Transient Centered Turn Phase Banner ([ ХОД 1 • СЕКТОР С-4 ] / ХОД ПРОТИВНИКА)
    const isEnemyPhase = state.activeTeam !== (state.playerTeam || 'player');
    const gsElForBanner = this._el('game-screen');
    const isGameScreenOpen = Boolean(gsElForBanner && !gsElForBanner.classList.contains('hidden'));
    const isBannerBlockedByFlyover = Boolean(
      this._lastRenderer3d?.flyover?.isBannerBlocked
        ? this._lastRenderer3d.flyover.isBannerBlocked()
        : this._lastRenderer3d?.flyover?.active
    );
    const canShowTurnBanner = Boolean(
      isGameScreenOpen &&
      !state.over &&
      !uiState?.cinemaDemoActive &&
      !uiState?.flyoverActive &&
      !isBannerBlockedByFlyover
    );
    if (canShowTurnBanner) {
      const turnNum = Math.max(1, Number(state.turn) || 1);
      const maxTurns = vcMaxTurns;
      const tbKey = state.scenarioId + '|' + (isEnemyPhase ? 'enemy' : turnNum);
      if (tbKey !== this._lastTurnBannerKey) {
        this._lastTurnBannerKey = tbKey;
        if (!uiState?.hydratingBattle) this.showTurnPhaseBanner({ isEnemy: isEnemyPhase, turn: turnNum, maxTurns, lang });
      }
    }

    // Resolve active player unit first so Top-Right SquadCam lock & Urban Immersion Pill reflect live unit capability
    let sel = getSelectedUnit(state);
    if (sel && sel.alive && sel.team === 'player') {
      this._lastSelectedPlayerUid = sel.uid;
    } else {
      sel = (this._lastSelectedPlayerUid != null
        ? allUnits.find((pu) => pu && pu.alive && pu.team === 'player' && pu.uid === this._lastSelectedPlayerUid && pu.embarkedInId == null)
        : null) ||
        allUnits.find((pu) => pu && pu.alive && pu.team === 'player' && pu.embarkedInId == null && !getUnitType(pu.typeId)?.staticObj) ||
        null;
    }
    const isRearSupportNoSq = Boolean(
      !sel ||
      sel.typeId === 'ew' ||
      sel.typeId === 'rer_station' ||
      sel.typeId === 'mor' ||
      sel.typeId === 'mortar' ||
      sel.typeId === 'mrl' ||
      sel.typeId === 'mlrs' ||
      sel.typeId === 'art' ||
      sel.typeId === 'supply_truck' ||
      sel.typeId === 'hq_bunker' ||
      sel.typeId === 'fpv' ||
      sel.typeId === 'fpv_fiber' ||
      sel.typeId === 'uav' ||
      sel.typeId === 'rec' ||
      getUnitType(sel.typeId)?.staticObj
    );

    // 2. Top-Right: monochrome 1px buttons (Weather, Camera, Cutaway, Sound, Menu)
    // Stage 2.23c: Dark nocturnal lighting is locked (no weather/light toggle in HUD)
    const sqOn = Boolean(uiState?.squadCamActive);
    const camDisabled = Boolean(isRearSupportNoSq && !sqOn);
    const cutOn = Boolean(uiState?.globalCutawayActive || uiState?.buildingCutawayMode === 'always_low' || uiState?.roofCutMode === 'always_low');
    const trSig = `${lang}|${sqOn ? 1 : 0}|${cutOn ? 1 : 0}|${camDisabled ? 1 : 0}`;
    if (trSig !== this._lastHud6aTrSig) {
      this._lastHud6aTrSig = trSig;
      const camBtn = this._el('hud6a-btn-cam');
      if (camBtn) {
        camBtn.dataset.role = 'hud6a-btn-squadcam';
        camBtn.disabled = camDisabled;
        camBtn.classList.toggle('is-disabled', camDisabled);
        camBtn.setAttribute('aria-disabled', camDisabled ? 'true' : 'false');
        camBtn.classList.toggle('is-active', sqOn && !camDisabled);
        camBtn.setAttribute('aria-pressed', sqOn && !camDisabled ? 'true' : 'false');
        const camLbl = this._el('hud6a-btn-cam-lbl');
        if (camLbl) {
          camLbl.textContent = t(lang, sqOn ? 'hud6a.cam_to_overview_lbl' : 'hud6a.cam_to_squad_lbl');
        }
        const camTip = t(lang, sqOn ? 'hud6a.cam_to_overview_tip' : 'hud6a.cam_to_squad_tip');
        camBtn.setAttribute('title', camTip);
        camBtn.setAttribute('aria-label', camTip);
      }
      const cutBtn = this._el('hud6a-btn-cutaway');
      if (cutBtn) {
        cutBtn.classList.toggle('is-active', cutOn);
        cutBtn.classList.toggle('is-squad-override', sqOn);
        cutBtn.setAttribute('aria-pressed', cutOn ? 'true' : 'false');
        const cutLbl = this._el('hud6a-btn-cutaway-lbl');
        if (cutLbl) {
          cutLbl.textContent = t(lang, 'hud6a.cutaway_lbl');
        }
        const cutTip = t(lang, 'hud6a.cutaway_tip');
        cutBtn.setAttribute('title', cutTip);
        cutBtn.setAttribute('aria-label', cutTip);
      }
      const menuBtn = this._el('hud6a-btn-menu');
      if (menuBtn) {
        const mTip = t(lang, 'hud6a.menu_tip');
        menuBtn.setAttribute('title', mTip);
        menuBtn.setAttribute('aria-label', mTip);
      }
    }
    this._syncHud6aSoundBtn(lang);

    // 2b. Stage 2.23 Node 1: Unified 4-Section Top Tactical Camera & Immersion Dock (#hud6a-cam-dock)
    // Replaces legacy #hud6a-immersion-pill; keeps all 4 camera controls reachable in Overview & SquadCam.
    const oldImmPill = this._el('hud6a-immersion-pill');
    if (oldImmPill) oldImmPill.classList.add('hidden');
    const showCamDock = Boolean(
      !state.over &&
      !uiState?.cinemaDemoActive &&
      !uiState?.flyoverActive
    );
    const immBtnDisabled = Boolean(!sqOn && !uiState?.autoBattleActive && sel && isRearSupportNoSq);
    const autoOn = Boolean(uiState?.autoBattleActive);
    const abModeSig = uiState?.autobattleMode || (autoOn ? 'overview' : 'off');
    const zoomLimits = this._lastRenderer3d?.getCameraZoomLimitState?.(state) || { atMin: false, atMax: false };
    const dockSig = `${lang}|${showCamDock ? 1 : 0}|${sqOn ? 1 : 0}|${cutOn ? 1 : 0}|${immBtnDisabled ? 1 : 0}|${abModeSig}|${zoomLimits.atMin ? 1 : 0}|${zoomLimits.atMax ? 1 : 0}`;
    if (dockSig !== this._lastHud6aCamDockSig) {
      this._lastHud6aCamDockSig = dockSig;
      const dockWrap = this._el('hud6a-cam-dock');
      if (dockWrap) {
        dockWrap.classList.toggle('hidden', !showCamDock);
        dockWrap.classList.toggle('is-squadcam', sqOn);
      }
      const dCutBtn = this._el('hud6a-dock-cutaway');
      if (dCutBtn) {
        dCutBtn.classList.toggle('is-active', cutOn);
        dCutBtn.setAttribute('aria-pressed', cutOn ? 'true' : 'false');
        dCutBtn.setAttribute('title', t(lang, 'hud6a.cutaway_tip'));
        dCutBtn.setAttribute('aria-label', t(lang, 'hud6a.cutaway_lbl'));
        const dCutLbl = this._el('hud6a-dock-cutaway-lbl');
        if (dCutLbl) dCutLbl.textContent = t(lang, 'hud6a.cutaway_lbl');
      }
      const dImmBtn = this._el('hud6a-cam-mode-btn') || this._el('hud6a-dock-immersion');
      dImmBtn?.classList.toggle('hidden', !showCamDock);
      if (dImmBtn) {
        dImmBtn.disabled = immBtnDisabled;
        dImmBtn.classList.toggle('is-disabled', immBtnDisabled);
        dImmBtn.classList.toggle('is-active', sqOn);
        dImmBtn.setAttribute('aria-pressed', sqOn ? 'true' : 'false');
        dImmBtn.setAttribute('aria-disabled', immBtnDisabled ? 'true' : 'false');
        dImmBtn.setAttribute('title', t(lang, sqOn ? 'hud6a.cam_to_overview_tip' : 'hud6a.cam_to_squad_tip'));
        const dImmTitle = this._el('hud6a-dock-imm-title');
        if (dImmTitle) dImmTitle.textContent = t(lang, sqOn ? 'hud6a.mini_overview' : 'hud6a.mini_squad');
      }
      const dRotLbl = this._el('hud6a-dock-rot-lbl');
      if (dRotLbl) dRotLbl.textContent = t(lang, 'hud6a.dock_rotate');
      const dRotL = this._el('hud6a-dock-rot-left');
      const dRotR = this._el('hud6a-dock-rot-right');
      if (dRotL) dRotL.setAttribute('title', t(lang, 'hud6a.dock_rot_left_tip'));
      if (dRotR) dRotR.setAttribute('title', t(lang, 'hud6a.dock_rot_right_tip'));
      const dZoomLbl = this._el('hud6a-dock-zoom-lbl');
      if (dZoomLbl) dZoomLbl.textContent = t(lang, 'hud6a.dock_zoom');
      const dZoomOut = this._el('hud6a-cam-zoom-out') || this._el('hud6a-dock-zoom-out');
      const dZoomIn = this._el('hud6a-cam-zoom-in') || this._el('hud6a-dock-zoom-in');
      if (dZoomOut) {
        dZoomOut.disabled = false;
        dZoomOut.setAttribute('title', t(lang, 'hud6a.dock_zoom_out_tip'));
      }
      if (dZoomIn) {
        dZoomIn.disabled = false;
        dZoomIn.setAttribute('title', t(lang, 'hud6a.dock_zoom_in_tip'));
      }
      // Stage 2.33 (?v=233a): Top-left discreet dual Auto-Battle corner buttons (#hud6a-auto-overview / #hud6a-auto-urban)
      const abMode = uiState?.autobattleMode || (autoOn ? 'overview' : 'off');
      const abOverviewBtn = this._el('hud6a-auto-overview');
      if (abOverviewBtn) {
        const isOvOn = abMode === 'overview';
        const tipOv = t(lang, 'hud6a.auto_overview_tip');
        abOverviewBtn.classList.toggle('is-active', isOvOn);
        abOverviewBtn.setAttribute('aria-pressed', isOvOn ? 'true' : 'false');
        abOverviewBtn.setAttribute('title', tipOv);
        abOverviewBtn.setAttribute('aria-label', tipOv);
      }
      const abUrbanBtn = this._el('hud6a-auto-urban');
      if (abUrbanBtn) {
        const isUrbOn = abMode === 'urban';
        const tipUrb = t(lang, 'hud6a.auto_urban_tip');
        abUrbanBtn.classList.toggle('is-active', isUrbOn);
        abUrbanBtn.setAttribute('aria-pressed', isUrbOn ? 'true' : 'false');
        abUrbanBtn.setAttribute('title', tipUrb);
        abUrbanBtn.setAttribute('aria-label', tipUrb);
      }
      this.syncCamDockZoomLimits(zoomLimits);
      const cftOpen = this._el('click-feedback-toast');
      if (cftOpen && !cftOpen.classList.contains('hidden')) {
        const stackBelow = Boolean(
          showCamDock ||
          !this._el('mode-banner')?.classList.contains('hidden') ||
          !this._el('hud6a-enemy-turn-banner')?.classList.contains('hidden')
        );
        cftOpen.classList.toggle('is-below-mode-banner', stackBelow);
      }
    }

    // 3. Bottom-Center Compact Squad Icon Strip (replaces tall left sheet in Overview; in SquadCam filtered to sel + allies <= 5 tiles)
    // Update inside the corresponding roster, order and HQ dirty checks.
    const setEquipment = (button, sprite, count, tip) => {
      const img = button.querySelector('.hud6a-tile-art img');
      if (!img) return;
      const src = './assets/hud/item_' + sprite + '.webp';
      if (img.getAttribute('src') !== src) img.src = src;
      button.querySelector('.hud-count').textContent = count;
      button.dataset.tip = tip;
      button.setAttribute('aria-label', tip);
      button.removeAttribute('title');
    };
    const stripWrap = this._el('hud6a-squad-strip');
    const blWrap = this._el('hud6a-bl');
    if (blWrap && blWrap.childElementCount > 0) {
      blWrap.innerHTML = '';
    }
    if (stripWrap) {
      const stripClassRank = (tid) => {
        switch (tid) {
          case 'ass': return 0;
          case 'inf': return 1;
          case 'tnk': return 2;
          case 'apc':
          case 'ifv': return 3;
          case 'atg': return 4;
          case 'eng':
          case 'par': return 5;
          case 'mor': return 6;
          case 'mrl': return 7;
          case 'fpv':
          case 'bmb': return 8;
          case 'fpv_fiber': return 9;
          case 'rec':
          case 'uav':
          case 'hel': return 10;
          case 'ew':
          case 'rer_station': return 11;
          case 'supply_truck': return 12;
          default: return 20;
        }
      };
      const mobileSquads = [];
      for (let i = 0; i < allUnits.length; i++) {
        const pu = allUnits[i];
        // Stage 2.21 Node 1.1: Keep ALL starting mobile player units (fixed 13 slots on bakhmut) in the roster even after loss/FPV launch!
        if (!pu || pu.team !== 'player' || pu.embarkedInId != null) continue;
        const pDef = getUnitType(pu.typeId);
        if (pDef?.staticObj) continue;
        mobileSquads.push({ u: pu, def: pDef, idx1: 0 });
      }
      mobileSquads.sort((a, b) => {
        const ra = stripClassRank(a.u.typeId);
        const rb = stripClassRank(b.u.typeId);
        if (ra !== rb) return ra - rb;
        return (a.u.uid || 0) - (b.u.uid || 0);
      });
      // Stage 2.14 Node 2: Compute per-callsign-group counts & 1-based index across mobileSquads (0 duplicate callsigns!)
      const csTotals = new Map();
      for (let i = 0; i < mobileSquads.length; i++) {
        const csKey = getCallsignKeyForType(mobileSquads[i].u.typeId);
        csTotals.set(csKey, (csTotals.get(csKey) || 0) + 1);
      }
      const csCursor = new Map();
      for (let i = 0; i < mobileSquads.length; i++) {
        mobileSquads[i].idx1 = i + 1;
        const csKey = getCallsignKeyForType(mobileSquads[i].u.typeId);
        const cIdx = (csCursor.get(csKey) || 0) + 1;
        csCursor.set(csKey, cIdx);
        mobileSquads[i].csKey = csKey;
        mobileSquads[i].csIdx1 = cIdx;
        mobileSquads[i].csTotal = csTotals.get(csKey) || 1;
      }
      const inSqCamStrip = Boolean(uiState?.squadCamActive);
      // Stage 2.18a Node 3.1: Show ALL alive player units in `#hud6a-squad-strip` in SquadCam in the exact same full composition
      // and fixed order as Overview (`squadCamRosterCardsCount === overviewRosterCardsCount === 13`, 0 proximity truncation!)
      let shown = mobileSquads;
      if (shown.length > 14) {
        // Keep selected squad guaranteed visible within the compact 14-icon baseline strip
        const selIdx = sel ? shown.findIndex(({ u }) => u.uid === sel.uid) : -1;
        if (selIdx >= 14) {
          shown = [...shown.slice(0, 13), shown[selIdx]];
        } else {
          shown = shown.slice(0, 14);
        }
      }
      const selUid = sel ? sel.uid : -1;
      const isHqModeRoster = Boolean(state.activeActionMode && state.activeActionMode.startsWith('hq_'));
      const isResupplyArm = state.activeActionMode === 'hq_resupply';
      const computeCardAmmoState = (u) => {
        if (!u || !u.alive) return { spent: false, empty: false, label: '' };
        if (u.ammo > 0 && radioLinkBlocked(state, u, uiState)) {
          return { spent: true, empty: false, jammed: true, label: t(lang, 'fail.ew_jammed') };
        }
        const hasMain = u.maxAmmo != null && u.maxAmmo > 0;
        const hasGren = u.maxGrenadeAmmo != null && u.maxGrenadeAmmo > 0;
        const hasRpg = u.maxRpgAmmo != null && u.maxRpgAmmo > 0;
        const mainCur = hasMain ? Math.max(0, Math.round(u.ammo ?? 0)) : null;
        const grenCur = hasGren ? Math.max(0, Math.round(u.grenadeAmmo ?? 0)) : null;
        const rpgCur = hasRpg ? Math.max(0, Math.round(u.rpgAmmo ?? 0)) : null;
        const mainSpent = hasMain && mainCur < u.maxAmmo;
        const specSpent = (hasGren && grenCur < u.maxGrenadeAmmo) || (hasRpg && rpgCur < u.maxRpgAmmo);
        if (!mainSpent && !specSpent) return { spent: false, empty: false, label: '' };
        const ammoShort = t(lang, 'hud6a.ammo_short');
        const ammoEmpty = t(lang, 'hud6a.ammo_empty');
        if (hasMain) {
          if (mainCur <= 0) return { spent: true, empty: true, label: ammoEmpty };
          return { spent: true, empty: false, label: `${ammoShort} ${mainCur}/${u.maxAmmo}` };
        }
        const allSpecEmpty = (hasGren || hasRpg) && (!hasGren || grenCur <= 0) && (!hasRpg || rpgCur <= 0);
        if (allSpecEmpty) return { spent: true, empty: true, label: ammoEmpty };
        return { spent: false, empty: false, label: '' };
      };
      const shownTurnDone = shown.map(({ u }) => Boolean(u.alive && (u.hp ?? 0) > 0 && isUnitExhaustedForTurn(state, u, uiState)));
      const blSig = `${lang}|${inSqCamStrip ? 1 : 0}|${isHqModeRoster ? 1 : 0}|${isResupplyArm ? 1 : 0}|${selUid}|` + shown.map(({ u, def, idx1 }, sIdx) => {
        const mHp = Math.max(1, Math.round(u.maxHp || def?.hp || 100));
        const visOvHp = uiState?.visualHpOverrides?.get?.(u.uid)?.hp;
        const cHp = Math.max(0, Math.round(Number.isFinite(visOvHp) ? visOvHp : (u.hp ?? 0)));
        const mAp = Math.max(1, Math.round(u.maxAp || def?.ap || 5));
        const entF = (u.entrenched || uiState?.heldUnitIds?.has?.(u.uid)) ? 1 : 0;
        const doneF = shownTurnDone[sIdx] ? 1 : 0;
        // Stage 2.19b Node 2.1: Full-map field ПОДВОЗ БК (no 4-tile HQ tether!)
        const supCandF = isResupplyArm && UnitManager.unitNeedsAmmoResupply?.(u) ? 1 : 0;
        const aSt = computeCardAmmoState(u);
        const deadKind = (!u.alive || cHp <= 0) ? (u._expendedBySelfFpv ? 1 : (def?.category === 'drone' ? 2 : 3)) : 0;
        return `${u.uid}:${u.typeId}:${idx1}:${cHp}/${mHp}:${u.ap}/${mAp}:${getAvailableMoveAp(u)}/${u.maxMoveAp}:${getAvailableCombatAp(u)}:${getRemainingMoveApBudget(u)}:${entF}:${doneF}:${supCandF}:${aSt.label}:${deadKind}:${uiState.unitVeterancy?.get(u.uid)?.rank || 0}`;
      }).join(',');
      if (blSig !== this._lastHud6aBlSig) {
        this._lastHud6aBlSig = blSig;
        const portraitKeyFor = (u, def) => {
          const tid = u.typeId;
          if (tid === 'ass') return 'ass';
          if (tid === 'inf') return 'inf';
          if (tid === 'tnk') return 'tnk';
          if (tid === 'apc' || tid === 'ifv') return 'apc';
          if (tid === 'mor' || tid === 'mrl') return 'mor';
          if (tid === 'fpv_fiber') return 'fpv_fiber';
          if (tid === 'fpv' || tid === 'bmb' || tid === 'rec' || tid === 'uav' || tid === 'hel' || tid === 'aid') return 'fpv';
          if (tid === 'ew' || tid === 'rer_station') return 'ew';
          if (tid === 'supply_truck') return 'supply_truck';
          if (def?.chassis === 'tracked') return 'tnk';
          if (def?.chassis === 'wheeled') return 'apc';
          return 'inf';
        };
        const roleLabelFor = (u) => {
          const tid = u.typeId;
          if (tid === 'ass') return t(lang, 'hud6a.role_ass');
          if (tid === 'inf') return t(lang, 'hud6a.role_inf');
          if (tid === 'tnk') return t(lang, 'hud6a.role_tnk');
          if (tid === 'apc' || tid === 'ifv') return t(lang, 'hud6a.role_apc');
          if (tid === 'mor') return t(lang, 'hud6a.role_mor');
          if (tid === 'mrl') return t(lang, 'hud6a.role_mrl');
          if (tid === 'fpv_fiber') return t(lang, 'hud6a.role_fpv_fiber');
          if (tid === 'fpv' || tid === 'bmb') return t(lang, 'hud6a.role_fpv');
          if (tid === 'ew' || tid === 'rer_station') return t(lang, 'hud6a.role_ew');
          if (tid === 'rec' || tid === 'uav' || tid === 'hel') return t(lang, 'hud6a.role_rec');
          if (tid === 'supply_truck') return t(lang, 'hud6a.role_sup');
          if (tid === 'eng') return t(lang, 'hud6a.role_eng');
          if (tid === 'atg') return t(lang, 'hud6a.role_atg');
          return t(lang, 'hud6a.role_inf');
        };
        // Stage 2.14 Node 2: Persistent per-uid CAD 3/4 Blueprint SVG card pool (ZERO raster <img>, ZERO idle DOM writes!)
        if (!this._hud6aCardByUid) this._hud6aCardByUid = new Map();
        if (this._hud6aCardByUid.size > 48) {
          const keepUids = new Set(mobileSquads.map((m) => m.u.uid));
          for (const k of this._hud6aCardByUid.keys()) {
            if (!keepUids.has(k)) this._hud6aCardByUid.delete(k);
          }
        }
        for (let i = 0; i < shown.length; i++) {
          const { u, def, idx1, csKey, csIdx1, csTotal } = shown[i];
          const mHp = Math.max(1, Math.round(u.maxHp || def?.hp || 100));
          const visCardHp = uiState?.visualHpOverrides?.get?.(u.uid)?.hp;
          const cHp = Math.max(0, Math.round(Number.isFinite(visCardHp) ? visCardHp : (u.hp ?? 0)));
          const hpPct = Math.max(0, Math.min(100, Math.round((cHp / mHp) * 100)));
          const isDeadCard = cHp <= 0 || (!u.alive && !Number.isFinite(visCardHp));
          const isDroneCard = Boolean(def?.category === 'drone' || u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || u.typeId === 'uav' || u.typeId === 'rec' || u.typeId === 'bmb');
          const deadStatusKey = isDeadCard ? (u._expendedBySelfFpv ? 'expended' : (isDroneCard ? 'shot_down' : 'lost')) : '';
          const deadStampTxt = isDeadCard ? t(lang, deadStatusKey === 'expended' ? 'hud6a.ammo_empty' : 'hud6a.roster_lost') : '';
          const isSel = !isDeadCard && u.uid === selUid;
          const effHpPct = isDeadCard ? 0 : hpPct;
          const isWounded = !isDeadCard && effHpPct < 80;
          const mAp = Math.max(1, Math.round(u.maxAp || def?.ap || 5));
          const cAp = isDeadCard ? 0 : Math.max(0, Math.floor((u.ap || 0) + 1e-6));
          const isZeroAp = isDeadCard || cAp <= 0;
          const isOutOfBatCard = Boolean(!isDeadCard && u.maxBattery != null && u.maxBattery > 0 && (u.battery ?? 0) <= 0);
          const isTurnDoneCard = Boolean(!isDeadCard && shownTurnDone[i]);
          const isExhaustedCard = Boolean(isDeadCard || isZeroAp || isOutOfBatCard || isTurnDoneCard);
          const isDefending = Boolean(!isDeadCard && (u.entrenched || uiState?.heldUnitIds?.has?.(u.uid)));
          const isResupplyCand = Boolean(!isDeadCard && isResupplyArm && UnitManager.unitNeedsAmmoResupply?.(u));
          const isResupplyFullMuted = Boolean(!isDeadCard && isResupplyArm && !isResupplyCand);
          const ammoSt = isDeadCard ? { spent: false, empty: false, label: '' } : computeCardAmmoState(u);
          const isFiberDroneCard = Boolean(u.fiberOptic || u.typeId === 'fpv_fiber');
          const isAssaultClassCard = u.typeId === 'ass';
          const shortRole = roleLabelFor(u);
          const csPrefix = t(lang, u.typeId === 'inf' ? 'hud.gear.mgCode' : csKey || getCallsignKeyForType(u.typeId));
          // Stage 2.19c Node 2.2: Keep top-row callsign concise (`БПЛА-2`) so it NEVER overlaps the top-right AP dot;
          // render `ОПТ` as a dedicated compact cyan micro-badge inside the card blueprint area!
          const callsignText = (csTotal || 1) > 1 ? `${csPrefix}-${csIdx1 || 1}` : csPrefix;
          if (!this._sqcamCallsignMap) this._sqcamCallsignMap = new Map();
          this._sqcamCallsignMap.set(u.uid, callsignText);
          const nameKey = def?.nameKey || (u.typeId === 'ass' ? 'hud6a.squad_assault' : 'hud6a.squad_unit');
          const squadName = def?.nameKey ? `${t(lang, nameKey)} #${idx1}` : t(lang, nameKey, { n: idx1 });
          const wantId = `hud6a-squad-${i + 1}`;
          const wantCls = `hud6a-sq-tile hud6a-squad-card hud6a-bp-card${isDeadCard ? ' is-dead-slot' : ''}${deadStatusKey === 'expended' ? ' is-expended-fpv' : ''}${deadStatusKey === 'shot_down' || deadStatusKey === 'lost' ? ' is-lost-unit' : ''}${isSel ? ' is-selected' : ''}${isSel && isHqModeRoster ? ' is-hq-muted' : ''}${isWounded ? ' is-wounded' : ''}${isZeroAp ? ' is-zero-ap is-spent' : ''}${isExhaustedCard ? ' is-exhausted' : ''}${isTurnDoneCard ? ' is-turn-done' : ''}${isDefending ? ' is-defending' : ''}${isResupplyCand ? ' is-resupply-target' : ''}${isResupplyFullMuted ? ' is-resupply-full' : ''}${isAssaultClassCard ? ' is-assault-class' : ''}`;
          const wantUid = String(u.uid);
          const wantAp = String(cAp);
          const maxMoveSegs = Math.max(1, Math.round(u.maxMoveAp || def?.maxMoveAp || u.maxAp || def?.ap || 3));
          const availMoveSegs = (isDeadCard || isZeroAp || isTurnDoneCard || isOutOfBatCard)
            ? 0
            : Math.max(0, Math.min(maxMoveSegs, Math.round(getAvailableMoveAp(u))));
          const apLabelText = t(lang, 'hud6a.move_combat', { move: availMoveSegs, max: maxMoveSegs });
          const resources = ammoSt.jammed ? ammoSt.label : apLabelText;
          const wantPressed = isSel ? 'true' : 'false';
          const hpUnitLbl = t(lang, (def?.chassis === 'tracked' || def?.chassis === 'wheeled') ? 'hud6a.armor_unit' : 'hud6a.hp_unit');
          const wantTitle = isDeadCard
            ? `${callsignText} · ${deadStampTxt}`
            : (isFiberDroneCard
              ? `${callsignText} · ${t(lang, 'hud6a.fiber_ew_immune')} · ${hpUnitLbl} ${cHp}/${mHp} · ${resources}`
              : `${callsignText} · ${squadName} · ${hpUnitLbl} ${cHp}/${mHp} · ${resources}`);
          const wantPlaque = isDeadCard ? `${callsignText} · ${deadStampTxt}` : `${callsignText} · ${resources}`;
          const wantBpKind = getRosterBlueprintKind(u.typeId, csIdx1 || 1);
          const portraitType = u.typeId === 'fpv_fiber' ? 'fpv' : u.typeId;
          const variants = { ass:3, inf:2, tnk:2, apc:1, mor:2, fpv:2, ew:1 }[portraitType];
          const wantBpKey = variants ? portraitType + Math.min(csIdx1 || 1, variants) : wantBpKind;
          if (!this._unitPortraitKeyMap) this._unitPortraitKeyMap = new Map();
          if (variants) this._unitPortraitKeyMap.set(u.uid, wantBpKey);
          const section = tid => ['tnk','apc','ifv'].includes(tid) ? 'armor' :
            ['mor','mrl'].includes(tid) ? 'mortars' : stripClassRank(tid) >= 8 ? 'air' : 'foot';
          const header = section(u.typeId);
          const hpRatioExact = isDeadCard ? 0 : Math.max(0, Math.min(1, cHp / mHp));
          const wantHpWidth = `${+(hpRatioExact * 100).toFixed(1)}%`;

          let rec = this._hud6aCardByUid.get(u.uid);
          if (!rec || !rec.bpImgEl || !rec.teleBoxEl || !rec.apSegsEl || !rec.ammoBadgeEl || !rec.deadStampEl) {
            const freshBtn = document.createElement('button');
            freshBtn.type = 'button';

            // Left square thumbnail slot (~38x38px, matte dark graphite #14191F)
            const bpArtEl = document.createElement('span');
            bpArtEl.className = 'hud6a-bp-art';
            bpArtEl.setAttribute('aria-hidden', 'true');
            const bpImgEl = document.createElement('img');
            bpImgEl.className = 'hud6a-bp-img';
            bpImgEl.alt = '';
            bpImgEl.draggable = false;
            bpImgEl.decoding = 'async';
            bpArtEl.appendChild(bpImgEl);

            // Right telemetry instrument block (no duplicate callsign text!)
            const teleBoxEl = document.createElement('span');
            teleBoxEl.className = 'hud6a-tele-box';
            teleBoxEl.setAttribute('aria-hidden', 'true');

            const apRowEl = document.createElement('span');
            apRowEl.className = 'hud6a-ap-row';
            const sparkWrapEl = document.createElement('span');
            sparkWrapEl.className = 'hud6a-ap-spark-wrap';
            sparkWrapEl.innerHTML =
              '<svg class="hud6a-ap-spark" viewBox="0 0 10 10" width="9" height="9" aria-hidden="true">' +
                '<path d="M5 0.4 L6.35 3.65 L9.6 5 L6.35 6.35 L5 9.6 L3.65 6.35 L0.4 5 L3.65 3.65 Z" fill="#DDA155"/>' +
              '</svg>';
            const plaqueEl = document.createElement('span');
            plaqueEl.className = 'hud6a-sq-plaque hud6a-ap-txt';
            plaqueEl.setAttribute('aria-hidden', 'true');
            const defBadgeEl = document.createElement('span');
            defBadgeEl.className = 'hud6a-def-badge hidden';
            defBadgeEl.setAttribute('aria-hidden', 'true');
            defBadgeEl.innerHTML =
              '<svg class="hud6a-def-shield" viewBox="0 0 12 14" width="8" height="9" aria-hidden="true">' +
                '<path d="M6 0.8 L11 2.6 V6.6 C11 9.8 8.8 12.1 6 13.2 C3.2 12.1 1 9.8 1 6.6 V2.6 Z" fill="currentColor"/>' +
              '</svg><span class="hud6a-def-badge-txt"></span>';
            const defBadgeTxtEl = defBadgeEl.querySelector('.hud6a-def-badge-txt');
            apRowEl.appendChild(sparkWrapEl);
            apRowEl.appendChild(plaqueEl);
            apRowEl.appendChild(defBadgeEl);

            // Discrete chamfered AP segments row (Y = maxMoveSegs)
            const apSegsEl = document.createElement('span');
            apSegsEl.className = 'hud6a-ap-segs';

            // Thin 2px bottom inner HP line
            const hpTrackEl = document.createElement('span');
            hpTrackEl.className = 'hud6a-bp-hp';
            hpTrackEl.setAttribute('aria-hidden', 'true');
            const hpFillEl = document.createElement('span');
            hpFillEl.className = 'hud6a-bp-hp-fill';
            hpTrackEl.appendChild(hpFillEl);

            const ammoBadgeEl = document.createElement('span');
            ammoBadgeEl.className = 'hud6a-sq-ammo-badge hidden';
            ammoBadgeEl.setAttribute('aria-hidden', 'true');
            const deadStampEl = document.createElement('span');
            deadStampEl.className = 'hud6a-sq-dead-stamp hidden';
            deadStampEl.setAttribute('aria-hidden', 'true');

            teleBoxEl.appendChild(apRowEl);
            teleBoxEl.appendChild(apSegsEl);
            teleBoxEl.appendChild(hpTrackEl);
            freshBtn.appendChild(bpArtEl);
            freshBtn.appendChild(teleBoxEl);
            freshBtn.appendChild(ammoBadgeEl);
            freshBtn.appendChild(deadStampEl);
            rec = {
              btn: freshBtn,
              plaqueEl,
              bpArtEl,
              bpImgEl,
              teleBoxEl,
              apRowEl,
              apSegsEl,
              segNodes: [],
              lastMaxSegs: -1,
              lastFilledSegs: -1,
              ammoBadgeEl,
              deadStampEl,
              defBadgeEl,
              defBadgeTxtEl,
              hpFillEl,
              lastBpKey: ''
            };
            this._hud6aCardByUid.set(u.uid, rec);
          }
          const { btn, plaqueEl, bpImgEl, apSegsEl, ammoBadgeEl, deadStampEl, defBadgeEl, defBadgeTxtEl, hpFillEl } = rec;
          if (stripWrap.children[i] !== btn) {
            stripWrap.insertBefore(btn, stripWrap.children[i] || null);
          }

          const wantSec = (!i || section(shown[i-1].u.typeId) !== header) ? t(lang,'hud.gear.' + header) : '';
          if (wantSec) {
            if (btn.dataset.section !== wantSec) btn.dataset.section = wantSec;
          } else if (btn.dataset.section !== undefined) {
            delete btn.dataset.section;
          }
          const wantPlaqueTxt = isDeadCard ? deadStampTxt : resources;
          if (plaqueEl.textContent !== wantPlaqueTxt) plaqueEl.textContent = wantPlaqueTxt;
          if (defBadgeEl) {
            defBadgeEl.classList.toggle('hidden', !isDefending);
            if (defBadgeTxtEl) {
              const wantDefTxt = t(lang, 'hud6a.defend_badge');
              if (defBadgeTxtEl.textContent !== wantDefTxt) defBadgeTxtEl.textContent = wantDefTxt;
            }
          }
          btn.dataset.defending = isDefending ? '1' : '0';
          if (rec.lastMaxSegs !== maxMoveSegs) {
            rec.lastMaxSegs = maxMoveSegs;
            rec.lastFilledSegs = -1;
            rec.segNodes.length = 0;
            apSegsEl.textContent = '';
            for (let si = 0; si < maxMoveSegs; si++) {
              const segEl = document.createElement('span');
              segEl.className = 'hud6a-ap-seg';
              apSegsEl.appendChild(segEl);
              rec.segNodes.push(segEl);
            }
          }
          if (rec.lastFilledSegs !== availMoveSegs) {
            rec.lastFilledSegs = availMoveSegs;
            for (let si = 0; si < rec.segNodes.length; si++) {
              const wantSegCls = si < availMoveSegs ? 'hud6a-ap-seg is-filled' : 'hud6a-ap-seg';
              if (rec.segNodes[si].className !== wantSegCls) {
                rec.segNodes[si].className = wantSegCls;
              }
            }
          }
          if (btn.id !== wantId) btn.id = wantId;
          if (btn.className !== wantCls) btn.className = wantCls;
          if (btn.dataset.uid !== wantUid) btn.dataset.uid = wantUid;
          if (btn.dataset.unitId !== wantUid) btn.dataset.unitId = wantUid;
          if (btn.dataset.deadStatus !== deadStatusKey) btn.dataset.deadStatus = deadStatusKey;
          if (btn.dataset.ap !== String(availMoveSegs)) btn.dataset.ap = String(availMoveSegs);
          if (btn.dataset.maxAp !== String(maxMoveSegs)) btn.dataset.maxAp = String(maxMoveSegs);
          if (btn.dataset.role !== shortRole) btn.dataset.role = shortRole;
          if (btn.dataset.callsign !== callsignText) btn.dataset.callsign = callsignText;
          if (btn.dataset.bpKind !== wantBpKind) btn.dataset.bpKind = wantBpKind;
          if (btn.dataset.fiberOptic !== (isFiberDroneCard ? '1' : '0')) btn.dataset.fiberOptic = isFiberDroneCard ? '1' : '0';
          if (btn.dataset.unitClass !== u.typeId) btn.dataset.unitClass = u.typeId;
          if (btn.getAttribute('aria-pressed') !== wantPressed) btn.setAttribute('aria-pressed', wantPressed);
          if (btn.getAttribute('aria-label') !== wantPlaque) btn.setAttribute('aria-label', wantPlaque);
          if (btn.getAttribute('title') !== wantTitle) btn.setAttribute('title', wantTitle);
          if (plaqueEl.getAttribute('data-role') !== wantPlaque) plaqueEl.setAttribute('data-role', wantPlaque);
          const wantAmmoCls = ammoSt.spent && !ammoSt.jammed
            ? `hud6a-sq-ammo-badge${ammoSt.empty ? ' is-empty' : ' is-spent'}`
            : 'hud6a-sq-ammo-badge hidden';
          if (ammoBadgeEl.className !== wantAmmoCls) ammoBadgeEl.className = wantAmmoCls;
          if (ammoBadgeEl.textContent !== ammoSt.label) ammoBadgeEl.textContent = ammoSt.label;
          if (deadStampEl) {
            const wantDeadCls = isDeadCard
              ? `hud6a-sq-dead-stamp${deadStatusKey === 'expended' ? ' is-expended' : ' is-lost'}`
              : 'hud6a-sq-dead-stamp hidden';
            if (deadStampEl.className !== wantDeadCls) deadStampEl.className = wantDeadCls;
            if (deadStampEl.textContent !== deadStampTxt) deadStampEl.textContent = deadStampTxt;
          }
          if (rec.lastBpKey !== wantBpKey) {
            rec.lastBpKey = wantBpKey;
            bpImgEl.src = variants ? './assets/hud/portrait_' + wantBpKey + '.webp' : getRosterBlueprintSpriteUrl(u.typeId, csIdx1 || 1);
          }
          if (hpFillEl.style.width !== wantHpWidth) hpFillEl.style.width = wantHpWidth;
          const wantHpCls = `hud6a-bp-hp-fill${hpRatioExact < 0.25 ? ' is-crit' : (hpRatioExact <= 0.50 ? ' is-mid' : '')}`;
          if (hpFillEl.className !== wantHpCls) hpFillEl.className = wantHpCls;
        }
        while (stripWrap.children.length > shown.length) {
          stripWrap.removeChild(stripWrap.lastElementChild);
        }
      }
    }

    // 3b. Top-Left Large Tactical HQ Support Panel (Overview only, auto-hidden in SquadCam, dirty-signature guarded)
    const hqRail = this._el('hud6a-hq');
    if (hqRail) {
      const hqPlayer = state.hqSupport?.player || {};
      const hasHqDefsInState = Object.keys(hqPlayer).length > 0;
      const hqDefs = [
        { id: 'hq_satellite', elId: 'hud6a-btn-satellite', lblKey: 'hud6a.hq_sat', subKey: 'hud6a.hq_sat_sub', tipKey: 'hud6a.hq_sat_tip' },
        { id: 'hq_artillery', elId: 'hud6a-hq-art', lblKey: 'hud6a.hq_art_short', subKey: 'hud6a.hq_art_sub', tipKey: 'hud6a.hq_art_tip' },
        { id: 'hq_missile', elId: 'hud6a-hq-msl', lblKey: 'hud6a.hq_msl', subKey: 'hud6a.hq_msl_sub', tipKey: 'hud6a.hq_msl_tip' },
        { id: 'hq_resupply', elId: 'hud6a-hq-sup', lblKey: 'hud6a.hq_sup_short', subKey: 'hud6a.hq_sup_sub', tipKey: 'hud6a.hq_sup_tip' }
      ];
      const hqCommsOnline = allUnits.some((u) => u && u.alive && (u.hp ?? 0) > 0 && u.team === 'player' && (u.typeId === 'hq_bunker' || getUnitType(u.typeId)?.isHq))
        || !allUnits.some((u) => u && u.team === 'player' && (u.typeId === 'hq_bunker' || getUnitType(u.typeId)?.isHq));
      const isAutoBattleLock = Boolean(uiState?.autoBattleActive);
      const canPlayerAct = state.activeTeam === 'player' && !state.over && !uiState?.aiRunning && !isAutoBattleLock;
      let anyNeedsResupply = false;
      for (let ui = 0; ui < allUnits.length; ui++) {
        const pu = allUnits[ui];
        if (!pu || !pu.alive || pu.team !== 'player' || pu.embarkedInId != null) continue;
        if (UnitManager.unitNeedsAmmoResupply?.(pu)) {
          anyNeedsResupply = true;
          break;
        }
      }
      const hqSigParts = [
        lang,
        uiState?.squadCamActive ? '1' : '0',
        state.activeActionMode || 'normal',
        canPlayerAct ? '1' : '0',
        hasHqDefsInState ? '1' : '0',
        anyNeedsResupply ? '1' : '0',
        hqCommsOnline ? '1' : '0'
      ];
      for (let hi = 0; hi < hqDefs.length; hi++) {
        const st = hqPlayer[hqDefs[hi].id] || {};
        const ch = Math.max(0, st.charges || 0);
        const cd = Math.max(0, st.cooldownLeft || 0);
        hqSigParts.push(`${ch}:${cd}`);
      }
      const hqSig = hqSigParts.join('|');
      if (hqSig !== this._lastHud6aHqSig) {
        this._lastHud6aHqSig = hqSig;
        const hideHq = Boolean(!hasHqDefsInState || state.scenarioId === BAKHMUT_POLYGON_ID);
        hqRail.classList.toggle('hidden', hideHq);
        const hqTitleEl = this._el('hud6a-hq-title');
        if (hqTitleEl) hqTitleEl.textContent = t(lang, 'hud6a.support_title');
        const readyLbl = t(lang, 'hud6a.hq_ready');
        const emptyLbl = t(lang, 'hud6a.hq_empty');
        for (let hi = 0; hi < hqDefs.length; hi++) {
          const hd = hqDefs[hi];
          const st = hqPlayer[hd.id] || {};
          const ch = Math.max(0, st.charges || 0);
          const cd = Math.max(0, st.cooldownLeft || 0);
          const btn = this._el(hd.elId);
          if (!btn) continue;
          const isUnlimited = Boolean(HQ_SUPPORT?.[hd.id]?.unlimited);
          const isActiveHq = state.activeActionMode === hd.id;
          const canUse = canPlayerAct && hqCommsOnline && (isUnlimited || ch > 0) && cd === 0 && (hd.id !== 'hq_resupply' || anyNeedsResupply);
          const isVisDisabled = !canUse && !isActiveHq;
          // Stage 2.15a Node 2: Keep click events alive via .is-disabled + aria-disabled so clicking dimmed buttons shows localized refusal reason!
          btn.disabled = false;
          btn.classList.toggle('is-disabled', isVisDisabled);
          btn.setAttribute('aria-disabled', isVisDisabled ? 'true' : 'false');
          btn.classList.toggle('is-active', isActiveHq);
          btn.classList.toggle('is-ready', canUse && !isActiveHq);
          btn.classList.toggle('is-cd', cd > 0);
          btn.classList.toggle('is-empty', !isUnlimited && ch === 0 && cd === 0);
          if (hd.id === 'hq_satellite') {
            btn.classList.remove('is-sat-ready');
            btn.setAttribute('aria-pressed', isActiveHq ? 'true' : 'false');
            const satLblEl = this._el('hud6a-btn-satellite-lbl');
            if (satLblEl) {
              const satLblTxt = t(lang, 'hud6a.top_sat');
              satLblEl.textContent = satLblTxt;
              satLblEl.classList.toggle('is-six-lbl', satLblTxt.length === 6);
              satLblEl.classList.toggle('is-med-lbl', satLblTxt.length === 7);
              satLblEl.classList.toggle('is-long-lbl', satLblTxt.length === 8);
              satLblEl.classList.toggle('is-xlong-lbl', satLblTxt.length >= 9);
            }
            const satCountEl = this._el('hud6a-btn-satellite-sub') || btn.querySelector('.hud-count');
            if (satCountEl) {
              satCountEl.textContent = !hqCommsOnline
                ? '—'
                : (cd > 0
                  ? t(lang, 'hud6a.sat_cd', { n: cd })
                  : ((!isUnlimited && ch <= 0) ? '0' : t(lang, 'hud6a.sat_ready')));
            }
            const satTip = !hqCommsOnline
              ? t(lang, 'hud6a.top_sat_hq_lost')
              : (cd > 0
                ? `${t(lang, 'hud6a.top_sat_tip')} · ${t(lang, 'hud6a.sat_cd', { n: cd })}`
                : `${t(lang, 'hud6a.top_sat_tip')} (${isUnlimited ? '∞' : ch})`);
            btn.dataset.tip = satTip;
            btn.setAttribute('aria-label', satTip);
            btn.removeAttribute('title');
            continue;
          } else if (hd.id === 'hq_resupply') {
            btn.classList.remove('is-sup-ready');
          }
          btn.setAttribute('aria-pressed', isActiveHq ? 'true' : 'false');
          const tip = t(lang, hd.tipKey);
          if (hd.id === 'hq_satellite') {
            btn.setAttribute('title', tip);
            btn.setAttribute('aria-label', tip);
          } else {
            const sprite = {hq_artillery:'hq_arta152',hq_missile:'hq_missile',hq_resupply:'hq_supply'}[hd.id];
            setEquipment(btn, sprite, cd ? t(lang,'hud6a.hq_cd',{n:cd}) : isUnlimited ? '∞' : ch, tip);
          }
          const lblEl = this._el(hd.elId + '-lbl');
          const subEl = this._el(`${hd.elId}-sub`);
          if (lblEl) {
            const lblTxt = t(lang, hd.lblKey);
            lblEl.textContent = lblTxt;
            lblEl.classList.toggle('is-six-lbl', lblTxt.length === 6);
            lblEl.classList.toggle('is-med-lbl', lblTxt.length === 7);
            lblEl.classList.toggle('is-long-lbl', lblTxt.length === 8);
            lblEl.classList.toggle('is-xlong-lbl', lblTxt.length >= 9);
          }
          if (subEl) {
            const baseSub = t(lang, hd.subKey);
            if (hd.id === 'hq_satellite') {
              subEl.textContent = cd > 0
                ? `${baseSub} · ${t(lang, 'hud6a.hq_cd', { n: cd })}`
                : (ch > 0 ? baseSub : emptyLbl);
            } else if (hd.id === 'hq_resupply') {
              subEl.textContent = cd > 0
                ? `${baseSub} · ${t(lang, 'hud6a.hq_cd', { n: cd })}`
                : (anyNeedsResupply && (isUnlimited || ch > 0) ? `${baseSub} · ${readyLbl}` : baseSub);
            } else {
              subEl.textContent = cd > 0
                ? `${baseSub} · ${t(lang, 'hud6a.hq_cd', { n: cd })}`
                : ((isUnlimited || ch > 0) ? `${baseSub} · ${readyLbl}` : emptyLbl);
            }
          }
        }
      }
    }

    // Keep open Squad Dossier live-synced with AP/HP/status/language changes
    if (this._dossierOpenUid != null) {
      this._renderSquadDossier(state, uiState);
    }

    // Sync lightweight 2D Canvas Minimap visibility & markers (auto-hidden in SquadCam)
    this.syncHud6aMinimap(state, uiState, this._lastRenderer3d || null);
    // Stage 5.2 Node 2A: Sync compact top tactical compass strip (dirty-signature guarded)
    this.syncHud6aCompass(state, uiState, this._lastRenderer3d || null);
    // Queue 13: Sync battlefield hover tactical inspection dossier card (strict class weapons, 0 AK fallback on armor/support/HQ, 0 idle writes)
    this.syncHud6aUnitHoverCard(state, uiState, this._lastRenderer3d || null);

    const dock=this._el('hud6a-bc');
    if (dock && dock.inert !== autoOn) dock.inert=autoOn;
    // 4. Bottom-Center Frameless Tactics directly left of Squad Strip: F Defend & Tab Next (dirty-signature guarded)
    const isDefOn = Boolean(sel && (uiState?.heldUnitIds?.has?.(sel.uid) || (sel.entrenched && (sel.ap || 0) <= 0)));
    const canDefendNow = Boolean(
      !uiState?.aiRunning && !uiState?.autoBattleActive && state.activeTeam === 'player' && !state.over &&
      (isDefOn || UnitManager.canUnitActivateDefend?.(state, sel))
    );
    const selRoleText = (() => {
      if (!sel) return '';
      const tid = sel.typeId;
      if (tid === 'ass') return t(lang, 'hud6a.role_ass');
      if (tid === 'tnk') return t(lang, 'hud6a.role_tnk');
      if (tid === 'apc' || tid === 'ifv') return t(lang, 'hud6a.role_apc');
      if (tid === 'mor') return t(lang, 'hud6a.role_mor');
      if (tid === 'mrl') return t(lang, 'hud6a.role_mrl');
      if (tid === 'fpv_fiber') return t(lang, 'hud6a.role_fpv_fiber');
      if (tid === 'fpv' || tid === 'bmb') return t(lang, 'hud6a.role_fpv');
      if (tid === 'ew' || tid === 'rer_station') return t(lang, 'hud6a.role_ew');
      if (tid === 'rec' || tid === 'uav' || tid === 'hel') return t(lang, 'hud6a.role_rec');
      if (tid === 'supply_truck') return t(lang, 'hud6a.role_sup');
      if (tid === 'eng') return t(lang, 'hud6a.role_eng');
      if (tid === 'atg') return t(lang, 'hud6a.role_atg');
      return t(lang, 'hud6a.role_inf');
    })();
    const selApText = sel ? formatMoveCombat(lang, sel) : '';
    const selDefUc = sel ? getUnitType(sel.typeId) : null;
    const selCurHp = sel ? Math.max(0, Math.round(sel.hp || 0)) : 0;
    const selMaxHp = sel ? Math.max(1, Math.round(sel.maxHp || selDefUc?.hp || 100)) : 100;
    const showOrderBlock = Boolean(sel && sel.alive && sel.team === 'player');
    const tactSig = `${lang}|${sel ? sel.uid : -1}|${isDefOn ? 1 : 0}|${canDefendNow ? 1 : 0}|${showOrderBlock ? 1 : 0}|${selRoleText}|${selApText}|${selCurHp}/${selMaxHp}`;
    if (!autoOn && tactSig !== this._lastHud6aTactSig) {
      this._lastHud6aTactSig = tactSig;
      const ordersGroupEl = this._el('hud6a-orders-group');
      if (ordersGroupEl) ordersGroupEl.classList.toggle('hidden', !showOrderBlock);
      const ordersTitleEl = this._el('hud6a-orders-title');
      if (ordersTitleEl) {
        const ordTitle = t(lang, 'hud6a.orders_title');
        if (ordersTitleEl.textContent !== ordTitle) ordersTitleEl.textContent = ordTitle;
      }
      const ucRoleEl = this._el('hud6a-uc-role');
      if (ucRoleEl && ucRoleEl.textContent !== selRoleText) ucRoleEl.textContent = selRoleText;
      const ucApEl = this._el('hud6a-uc-ap');
      if (ucApEl && ucApEl.textContent !== selApText) ucApEl.textContent = selApText;
      const defBtn = this._el('hud6a-tact-defend');
      const defLbl = this._el('hud6a-tact-defend-lbl');
      if (defBtn && defLbl) {
        const isTuchaVehicle = ['tnk','apc','ifv'].includes(sel?.typeId);
        const isEwCrew = ['ew','rer_station'].includes(sel?.typeId);
        const armored = isTuchaVehicle || isEwCrew;
        const isDroneNoDefend = Boolean(
          sel && (selDefUc?.category === 'drone' || sel.typeId === 'fpv' || sel.typeId === 'fpv_fiber')
        );
        const airborne = isDroneNoDefend;
        const isHideDefendSel = !showOrderBlock || isDroneNoDefend;
        defBtn.classList.toggle('hidden', isHideDefendSel);
        defBtn.style.display = isHideDefendSel ? 'none' : '';
        const defLblTxt = t(lang, armored ? 'hud.gear.protection' : airborne ? 'hud.gear.hold' : 'hud6a.defend');
        defLbl.textContent = defLblTxt;
        defLbl.classList.toggle('is-six-lbl', defLblTxt.length === 6);
        defLbl.classList.toggle('is-med-lbl', defLblTxt.length === 7);
        defLbl.classList.toggle('is-long-lbl', defLblTxt.length === 8);
        defLbl.classList.toggle('is-xlong-lbl', defLblTxt.length >= 9);
        // Keep visible defend/protection tile clickable even at 0 AP or when already defending so clicks emit crisp tactical feedback!
        defBtn.disabled = isHideDefendSel;
        defBtn.classList.toggle('is-disabled', Boolean(isHideDefendSel || (!canDefendNow && !isDefOn)));
        defBtn.setAttribute('aria-disabled', (isHideDefendSel || (!canDefendNow && !isDefOn)) ? 'true' : 'false');
        defBtn.classList.toggle('is-active', !isHideDefendSel && isDefOn);
        defBtn.classList.toggle('is-active-defense', !isHideDefendSel && isDefOn);
        defBtn.classList.toggle('is-ready', Boolean(!isHideDefendSel && canDefendNow && !isDefOn));
        defBtn.setAttribute('aria-pressed', !isHideDefendSel && isDefOn ? 'true' : 'false');
        const dTipKey = isTuchaVehicle
          ? 'hud6a.defend_armor_tip'
          : isEwCrew
            ? 'hud6a.defend_ew_tip'
            : airborne
              ? 'hud6a.defend_air_tip'
              : 'hud6a.defend_tip';
        const dTip = t(lang, dTipKey);
        const defSubTxt = (!isHideDefendSel && isDefOn) ? t(lang, 'hud6a.defend_active_status') : 'F';
        setEquipment(defBtn, armored ? 'tucha_era' : airborne ? 'uav_optics' : 'sandbags', defSubTxt, dTip);
      }
    }

    // 5. Bottom-Center: strictly 3 compact 1px weapon cards (1 Rifle, 2 Grenade, 3 RPG)
    // Stage 5.3 Node 1B: Evaluate valid live targets per weapon slot strictly via src/core/combat.js
    // (respecting AP cost 2/2/3, range 3/2/3, and LOS) + dirty-flag guarded DOM writes (0 idle churn!).
    const isAiTurnLocked = Boolean(!state.over && (uiState?.aiRunning || isEnemyPhase));
    if (!autoOn) {
    const rawActiveW = uiState?.assaultWeaponMode === 'grenade'
      ? 'grenade'
      : uiState?.assaultWeaponMode === 'rpg'
        ? 'rpg'
        : 'mg';
    const canDrop = sel && uiState?.graphicsMode === '3d' && isDropCrew(sel.typeId, getUnitType(sel.typeId));
    const fragSlot = canDrop || (sel?.typeId === 'inf' && uiState?.graphicsMode === '3d');
    const rawChk = canUnitUseWeaponSlot(state, sel, fragSlot && rawActiveW === 'grenade' ? 'mg' : rawActiveW);
    const mgChk = canUnitUseWeaponSlot(state, sel, 'mg');
    const activeW = (!rawChk.ok && rawActiveW !== 'mg' && mgChk.ok) ? 'mg' : rawActiveW;
    if (uiState && activeW !== rawActiveW) {
      uiState.assaultWeaponMode = activeW;
    }
    const primaryProfileFor = (u) => {
      const tid = u?.typeId || '';
      const uDefP = tid ? getUnitType(tid) : null;
      if (tid === 'tnk') return { key: 'tank_gun', lbl: 'hud6a.w_tank_gun', tip: 'hud6a.w_tank_gun_tip' };
      if (tid === 'apc' || tid === 'ifv' || tid === 'tec' || tid === 'usv') return { key: 'autocannon', lbl: 'hud6a.w_autocannon', tip: 'hud6a.w_autocannon_tip' };
      if (tid === 'mor') return { key: 'mortar', lbl: 'hud6a.w_mortar', tip: 'hud6a.w_mortar_tip' };
      if (tid === 'mrl' || tid === 'bal' || tid === 'crm' || tid === 'hel' || tid === 'sbm') return { key: 'mlrs', lbl: 'hud6a.w_mlrs', tip: 'hud6a.w_mlrs_tip' };
      if (tid === 'art' || tid === 'hq_bunker') return { key: 'hq_arta', lbl: 'hud6a.hq_art_short', tip: 'hud6a.hq_art_tip' };
      if (tid === 'fpv' || tid === 'bmb') return { key: 'fpv', lbl: 'hud6a.w_fpv', tip: 'hud6a.w_fpv_tip' };
      if (tid === 'fpv_fiber') return { key: 'fpv_fiber', lbl: 'hud6a.w_fpv_fiber', tip: 'hud6a.w_fpv_fiber_tip' };
      if (tid === 'ew' || tid === 'rer_station') return { key: 'ew', lbl: 'hud6a.w_ew', tip: 'hud6a.w_ew_tip' };
      if (tid === 'supply_truck') return { key: 'supply', lbl: 'hud6a.w_supply', tip: 'hud6a.w_supply_tip' };
      if (tid === 'atg') return { key: 'atgm', lbl: 'hud6a.w_atgm', tip: 'hud6a.w_atgm_tip' };
      if (tid === 'rec' || tid === 'uav' || tid === 'aid' || tid === 'sat') return { key: 'recon', lbl: 'hud6a.w_recon', tip: 'hud6a.w_recon_tip' };
      if (tid === 'inf' || tid === 'for') return { key: 'mg', lbl: 'hud.gear.mg', tip: 'hud6a.w_rifle_tip' };
      if (uDefP?.chassis === 'tracked') return { key: 'tank_gun', lbl: 'hud6a.w_tank_gun', tip: 'hud6a.w_tank_gun_tip' };
      if (uDefP?.chassis === 'wheeled') return { key: 'autocannon', lbl: 'hud6a.w_autocannon', tip: 'hud6a.w_autocannon_tip' };
      if (uDefP?.category === 'drone') return { key: 'recon', lbl: 'hud6a.w_recon', tip: 'hud6a.w_recon_tip' };
      return { key: 'rifle', lbl: 'hud6a.w_rifle', tip: 'hud6a.w_rifle_tip' };
    };
    const primaryWpn = primaryProfileFor(sel);
    const isSupportDockUnit = Boolean(sel && (sel.typeId === 'ew' || sel.typeId === 'rer_station' || sel.typeId === 'supply_truck'));
    const ammoStr = sel && sel.typeId === 'supply_truck'
      ? `${Math.max(0, Math.floor(sel.resupplyCharges) || 0)}/${Math.max(1, getUnitType('supply_truck')?.resupplyCharges ?? 3)}`
      : (sel && sel.ammo != null
        ? `${Math.max(0, Math.floor(sel.ammo) || 0)}/${Math.max(1, sel.maxAmmo ?? sel.ammo)}`
        : '∞');
    const grenadeAmmoStr = sel && sel.maxGrenadeAmmo != null
      ? `${Math.max(0, Math.floor(sel.grenadeAmmo) || 0)}/${Math.max(1, sel.maxGrenadeAmmo)}`
      : ammoStr;
    const rpgAmmoStr = sel && sel.maxRpgAmmo != null
      ? `${Math.max(0, Math.floor(sel.rpgAmmo) || 0)}/${Math.max(1, sel.maxRpgAmmo)}`
      : ammoStr;
    const weaponDefs = [
      { id: 'mg', lbl: primaryWpn.lbl, tip: primaryWpn.tip, profileKey: primaryWpn.key, ammoText: ammoStr },
      { id: 'grenade', lbl: canDrop ? 'hud6a.w_vog' : 'hud6a.w_grenade',
        tip: canDrop ? 'hud6a.w_vog_tip' : 'hud6a.w_grenade_tip', ammoText: fragSlot ? ammoStr : grenadeAmmoStr },
      { id: 'rpg', lbl: 'hud6a.w_rpg', tip: 'hud6a.w_rpg_tip', ammoText: rpgAmmoStr }
    ];
    if (!this._hud6aWeaponTargets) {
      this._hud6aWeaponTargets = { mg: 0, grenade: 0, rpg: 0, lang, domWriteCount: 0 };
    }
    const canQueryTargets = Boolean(
      sel &&
      sel.alive &&
      sel.team === 'player' &&
      state.activeTeam === 'player' &&
      !state.over &&
      !uiState?.aiRunning &&
      !uiState?.autoBattleActive
    );
    const expAimUid = uiState?.weaponExplicitUid ?? -1;
    const expAimSlot = uiState?.weaponExplicitSlot || '';
    const slotChecks = [];
    const selBatVal = sel && sel.maxBattery != null && sel.maxBattery > 0 ? Math.max(0, Math.round(sel.battery ?? 0)) : -1;
    const selOutOfBattery = Boolean(sel && sel.maxBattery != null && sel.maxBattery > 0 && (sel.battery ?? 0) <= 0);
    let weaponsSig = `${lang}|${sel ? sel.uid : -1}|${primaryWpn.key}|${canQueryTargets ? 1 : 0}|${sel ? sel.x : -1},${sel ? sel.y : -1}|${sel ? Math.floor((sel.ap || 0) * 10) : -1}|${sel ? getAvailableMoveAp(sel) : -1}:${sel ? getAvailableCombatAp(sel) : -1}|${sel?.acted ? 1 : 0}|${selBatVal}|${activeW}|${expAimUid}:${expAimSlot}|${ammoStr}|${grenadeAmmoStr}|${rpgAmmoStr}`;
    for (let wi = 0; wi < weaponDefs.length; wi++) {
      const wd = weaponDefs[wi];
      let wChk = canUnitUseWeaponSlot(state, sel, fragSlot && wd.id === 'grenade' ? 'mg' : wd.id);
      if (wd.id === 'mg' && isSupportDockUnit) {
        const supCost = sel.typeId === 'supply_truck' ? GAME_CONSTANTS.RESUPPLY_AP_COST : sel.typeId === 'ew' && !sel.ewActive ? GAME_CONSTANTS.EW_AP_COST : 0;
        const supOk = sel.typeId === 'supply_truck'
          ? Boolean(canQueryTargets && getAvailableCombatAp(sel) >= supCost && (sel.resupplyCharges ?? 0) > 0)
          : Boolean(sel && sel.alive && !selOutOfBattery && (!supCost || (!sel.acted && !sel.cooldown && getAvailableCombatAp(sel) >= supCost)));
        wChk = { ok: supOk, cost: supCost, reason: selOutOfBattery ? 'no_battery' : null };
      } else if (selOutOfBattery && wChk.ok) {
        // Stage 2.13a Node 3: Respect depleted drone battery honestly on weapon tile (never show as ready when battery === 0)
        wChk = { ok: false, cost: wChk.cost, reason: 'no_battery', left: wChk.left };
      }
      let tgtCount = 0;
      if (canQueryTargets && wChk.ok && !isSupportDockUnit) {
        const wOpts = sel.typeId === 'ass' ? { weaponMode: wd.id } : null;
        const validTgs = getValidAttackTargets(state, sel, wOpts) || [];
        const countedUids = new Set();
        for (let ti = 0; ti < validTgs.length; ti++) {
          const tg = validTgs[ti];
          const eu = getUnitAt(state, tg.x, tg.y);
          if (eu && eu.alive && (eu.hp || 0) > 0 && eu.team !== 'player') {
            // Stage 2.15a Node 2: Strictly exclude fogged enemies and unrevealed building ambushes from "ЦЕЛЬ N" count!
            if (!visibleToPlayer(state,eu)) continue;
            if (!countedUids.has(eu.uid)) {
              countedUids.add(eu.uid);
              tgtCount++;
            }
          }
        }
        // Stage 2.17b Node 1.2: Ensure revealed active enemy ambush buildings within Grenade (<=2) / RPG (<=3) range
        // are always reflected in the `⌖N` badge even when garrisoned inside a building tile!
        if (sel.typeId === 'ass' && (wd.id === 'grenade' || wd.id === 'rpg')) {
          const maxR = wd.id === 'grenade' ? 2 : 3;
          for (let ui2 = 0; ui2 < allUnits.length; ui2++) {
            const eu = allUnits[ui2];
            if (!eu || !eu.alive || (eu.hp || 0) <= 0 || eu.team === 'player' || eu.embarkedInId != null) continue;
            if (countedUids.has(eu.uid)) continue;
            const dMan = Math.abs(eu.x - sel.x) + Math.abs(eu.y - sel.y);
            if (dMan < 1 || dMan > maxR) continue;
            if (!visibleToPlayer(state,eu)) continue;
            const eTile = state.grid?.[eu.y]?.[eu.x];
            if (eTile && (eTile.type === 'building' || eTile.type === 'urban_block' || eTile.type === 'bunker')) {
              countedUids.add(eu.uid);
              tgtCount++;
            }
          }
        }
      }
      this._hud6aWeaponTargets[wd.id] = tgtCount;
      slotChecks.push({ wd, wChk, tgtCount });
      weaponsSig += `|${wd.id}:${wChk.ok ? 1 : 0}:${wChk.reason || ''}:${wChk.cost}:${tgtCount}`;
    }
    this._hud6aWeaponTargets.lang = lang;

    const selDefForStatus = sel ? getUnitType(sel.typeId) : null;
    const selHasBattery = Boolean(sel && sel.maxBattery != null && sel.maxBattery > 0);
    const selCurBat = selHasBattery ? Math.max(0, Math.round(sel.battery ?? 0)) : -1;
    const selInEnemyEwDome = Boolean(
      sel &&
      selDefForStatus?.controlLink === 'radio' &&
      radioLinkBlocked(state, sel, uiState)
    );
    const selDroneOutSupply = Boolean(selHasBattery && selDefForStatus?.category === 'drone' && sel.inSupply === false);

    const totalReadyTargets = slotChecks.reduce((acc, sc) => acc + sc.tgtCount, 0);
    const isEwSelectedUnit = Boolean(sel && (sel.typeId === 'ew' || sel.typeId === 'rer_station'));
    const selCanAttack = Boolean(sel && !isEwSelectedUnit && ((getUnitType(sel.typeId)?.damage || 0) > 0 || isSupportDockUnit));
    const showWeaponDock = Boolean(
      !isEwSelectedUnit &&
      selCanAttack &&
      !state.over &&
      !uiState?.cinemaDemoActive
    );
    const isAssUnit = Boolean(sel && sel.typeId === 'ass');
    const selSuppressedSig = Boolean(
      sel && (sel.turnStartSuppressed || sel.suppressed || sel.status === 'suppressed' || sel.status === 'concussed')
    );
    const selApPenSig = sel ? Math.max(0, Math.round(sel.turnStartApPenalty || 0)) : 0;
    // Match the H shortcut, with self-aid taking precedence over adjacent allies.
    const medicalOrder = UnitManager.canUseMedkit(sel) ? 'field_bandage' :
      (sel && allUnits.some(a => a.alive && a.team === sel.team && a.critWounded &&
        Math.abs(a.x - sel.x) + Math.abs(a.y - sel.y) === 1) ? 'field_stabilize' : '');
    const canTreat = Boolean(medicalOrder && showOrderBlock && !sel.critWounded && getAvailableCombatAp(sel) >= 1 &&
      !isAiTurnLocked && !uiState?.autoBattleActive && !state.over);
    const dressings = Math.max(0, Math.floor(sel?.bandageCharges ?? 1) || 0);
    weaponsSig += `|med:${medicalOrder}:${canTreat}:${dressings}`;
    weaponsSig += `|vis:${showWeaponDock ? 1 : 0}|ass:${isAssUnit ? 1 : 0}|aiL:${isAiTurnLocked ? 1 : 0}|bat:${selCurBat}|ew:${selInEnemyEwDome ? 1 : 0}|sup:${selDroneOutSupply ? 0 : 1}|supp:${selSuppressedSig ? 1 : 0}:${selApPenSig}|wsel:${uiState?.weaponSelectActive ? 1 : 0}`;

    if (weaponsSig !== this._lastHud6aWeaponsSig) {
      this._lastHud6aWeaponsSig = weaponsSig;
      this._hud6aWeaponTargets.domWriteCount++;
      const baseRowEl = this._el('hud6a-base-row');
      if (baseRowEl) {
        baseRowEl.classList.toggle('is-ai-turn-locked', isAiTurnLocked);
      }
      const medkit = this._el('hud6a-medkit');
      if (medkit) {
        medkit.classList.toggle('hidden', !['ass','inf','mor','eng','par'].includes(sel?.typeId));
        medkit.disabled = !canTreat;
        medkit.dataset.action = medicalOrder;
        medkit.dataset.charges = String(dressings);
        medkit.setAttribute('aria-disabled', String(!canTreat));
        setEquipment(medkit, 'ifak', 'H', t(lang, 'hud6a.medkit_tip'));
        this._el('hud6a-medkit-lbl').textContent = t(lang, 'hud6a.medkit') + ' · ' + dressings;
      }
      const weaponsWrap = this._el('hud6a-weapons');
      if (weaponsWrap) {
        weaponsWrap.classList.toggle('hidden', !showWeaponDock && !isEwSelectedUnit);
      }
      const profile = sel?.typeId === 'inf' ? 'mg' : primaryWpn.key;
      const [primarySprite, primaryLabel] = {
        rifle: ['ak74m','hud6a.w_rifle'], mg: ['pkm','hud.gear.mg'],
        tank_gun: ['shell125','hud6a.w_short_gun'], autocannon: ['auto30','hud6a.w_short_ac'],
        mortar: ['mortar82','hud.gear.mortar'], ew: ['ew_antenna','hud.gear.ew'],
        fpv: ['uav_optics','hud.gear.fpv'], fpv_fiber: ['uav_optics','hud.gear.fpv_fiber_slot'],
        recon: ['uav_optics','hud.gear.recon'], supply: ['hq_supply','hud6a.hq_sup_short'],
        mlrs: ['hq_missile','hud6a.w_mlrs'], atgm: ['rpg7','hud6a.w_atgm'],
        hq_arta: ['hq_arta152','hud6a.hq_art_short']
      }[profile] || ['shell125', primaryWpn.lbl];
      for (let wi = 0; wi < slotChecks.length; wi++) {
        const { wd, wChk, tgtCount } = slotChecks[wi];
        const card = this._el(`hud6a-w-${wd.id}`);
        if (!card) continue;
        const isEwCard = wd.id === 'mg' && (sel?.typeId === 'ew' || sel?.typeId === 'rer_station');
        const isEwPassiveCard = isEwCard && (sel.ewActive || sel.typeId === 'rer_station');
        const isRadioJammedFpvCard = Boolean(
          (wd.id === 'mg' || wd.id === 'grenade') && sel && sel.typeId === 'fpv' && !sel.fiberOptic && !sel.ewImmune && selInEnemyEwDome
        );
        const isDrop = wd.id === 'grenade' && canDrop;
        const hideNonAssSlot = !isAssUnit && wd.id !== 'mg' && !(wd.id === 'grenade' && fragSlot);
        card.classList.toggle('hidden', hideNonAssSlot);
        const depleted = Boolean(sel && /^0\//.test(wd.ammoText));
        const isCardDisabled = Boolean(hideNonAssSlot || depleted || isRadioJammedFpvCard || (!isEwPassiveCard && (!wChk.ok || !canQueryTargets)));
        const isAct = activeW === wd.id && !isCardDisabled && !isEwPassiveCard;
        const isManualAreaWeapon = Boolean(
          wd.id === 'grenade' ||
          (wd.id === 'mg' && sel && (sel.typeId === 'mor' || sel.typeId === 'mrl' || sel.typeId === 'fpv' || sel.typeId === 'fpv_fiber' || sel.typeId === 'bmb'))
        );
        const isDirectWeapon = !isManualAreaWeapon && !isSupportDockUnit;
        const isReadyTarget = Boolean(!isCardDisabled && tgtCount >= 1);
        const isExplicitManualAim = Boolean(
          !isCardDisabled &&
          isManualAreaWeapon &&
          ((wd.id === 'grenade' && activeW === 'grenade') ||
            (sel && expAimUid === sel.uid && expAimSlot === wd.id))
        );
        // Stage 2.16b Node 3.1: Dim `2 ГРАНАТА` to the exact same slate state (`peakIconLuma` 75..122) as `1 АВТОМАТ` & `3 РПГ`
        // whenever `grenadeTargetsCount === 0` and manual grenade aim is NOT armed — while keeping `card.disabled = false`
        // so clicking `2 ГРАНАТА` (or pressing `2`) still toggles manual grenade aim ON/OFF (or shows single top refusal if <2 AP / 0 ammo)!
        const isNoTargetGrenadeIdle = Boolean(wd.id === 'grenade' && !isExplicitManualAim && (isCardDisabled || tgtCount === 0));
        const isNoTargetDirect = Boolean(isDirectWeapon && (isCardDisabled || tgtCount === 0));
        const isNoTargetDimmed = Boolean(isNoTargetDirect || isNoTargetGrenadeIdle);
        const activeFrame = !isCardDisabled && (isAct || isExplicitManualAim);
        const ammoVal = wd.ammoText ?? ammoStr;
        card.classList.toggle('is-active', activeFrame);
        card.classList.toggle('is-selected-slot', isAct);
        card.classList.toggle('is-ew-passive', isEwPassiveCard);
        card.classList.toggle('is-disabled', isCardDisabled);
        card.classList.toggle('is-no-ap', !wChk.ok || !canQueryTargets);
        card.classList.toggle('is-no-target', isNoTargetDimmed);
        card.classList.toggle('is-area-weapon', isManualAreaWeapon);
        card.classList.toggle('is-manual-aim', isExplicitManualAim);
        card.classList.toggle('is-target-ready', isReadyTarget);
        card.classList.toggle('is-infinite-ammo', ammoVal === '∞');
        card.disabled = hideNonAssSlot;
        card.tabIndex = hideNonAssSlot ? -1 : 0;
        card.dataset.apCost = String(wChk.cost);
        card.dataset.readyTargets = String(tgtCount);
        card.dataset.weaponKind = isManualAreaWeapon ? 'area' : (isSupportDockUnit ? 'support' : 'direct');
        card.dataset.hasTargets = tgtCount > 0 ? '1' : '0';
        if (wd.profileKey) card.dataset.weaponProfile = wd.profileKey;
        card.setAttribute('aria-pressed', activeFrame ? 'true' : 'false');
        card.setAttribute('aria-disabled', isCardDisabled || isEwPassiveCard ? 'true' : 'false');
        if (hideNonAssSlot || !sel) continue;
        const sprite = wd.id === 'mg' ? primarySprite : isDrop ? 'uav_optics' : wd.id === 'grenade' ? 'f1' : 'rpg7';
        const label = t(lang, isRadioJammedFpvCard ? 'fail.ew_jammed' : wd.id === 'mg' ? primaryLabel : wd.lbl).toUpperCase();
        const lblEl = this._el('hud6a-w-' + wd.id + '-lbl');
        if (lblEl) {
          lblEl.textContent = label;
          lblEl.classList.toggle('is-long-lbl', label.length === 9);
          lblEl.classList.toggle('is-xlong-lbl', label.length >= 10);
        }
        const gearTipKey = isDrop ? 'hud6a.w_vog_tip' : sprite === 'uav_optics'
          ? (sel.typeId === 'fpv_fiber' ? 'hud.gear.fpv_fiber' : (sel.typeId === 'fpv' ? 'hud.gear.fpv_radio' : null))
          : (['ak74m','f1','rpg7','shell125','auto30','pkm','mortar82','ew_antenna'].includes(sprite) ? ('hud.gear.' + sprite) : null);
        const name = gearTipKey ? t(lang, gearTipKey) : label;
        const range = isEwCard ? selDefUc.ewRadius || GAME_CONSTANTS.EW_DOME_RADIUS :
          getEffectiveAttackRange(state,sel,isAssUnit ? {weaponMode:wd.id} : null)?.maxRange ?? selDefUc.range;
        const dmg = wd.id === 'rpg' ? GAME_CONSTANTS.ASSAULT_RPG_ARMOR_DAMAGE :
          Math.round(selDefUc.damage * (wd.id === 'grenade' && isAssUnit ? 1.45 : 1));
        const apCostN = Math.max(0, Number(wChk.cost || 0));
        const apTip = !isEwPassiveCard && apCostN > 0 ? `${apCostN} ${t(lang,'hud6a.ap_unit')}` : null;
        const isOverRoofs = Boolean(
          !isEwCard && (wd.id === 'mg' || isDrop) && sel &&
          (sel.typeId === 'fpv' || sel.typeId === 'fpv_fiber' || sel.typeId === 'bmb' || sel.typeId === 'mor' || sel.typeId === 'mortar' || sel.typeId === 'art' || sel.typeId === 'mrl')
        );
        const rangeStr = `${t(lang, isEwCard ? 'hud6a.stat_radius_lbl' : 'hud6a.pill_range')}: ${range} ${t(lang, 'hud6a.pill_tiles')}`;
        const tip = isEwCard
          ? [rangeStr, t(lang, 'hud6a.w_ew_tip'), ...(apTip ? [apTip] : [])]
          : [rangeStr, `${t(lang, 'hud6a.stat_dmg')}: ${dmg}`, ...(apTip ? [apTip] : []), ...(isOverRoofs ? [t(lang, 'hud6a.pill_over_roofs')] : [])];
        if (wChk.reason === 'no_battery') tip.push(t(lang,'target.blocked_battery'));
        setEquipment(card,sprite,isEwPassiveCard ? t(lang,'hud.gear.passive') : isEwCard ? apTip : ammoVal,tip.join(' • '));
      }
    }
    }
    // 6. Bottom-Right: Prominent brick-red End Turn control with 1px white border, key badge & honest all-units-done CSS pulse (0 idle DOM churn!)
    // Stage 2.13a Node 2: Unified check across ALL alive allied mobile units (INCLUDING EW/РЭБ and UAV/FPV).
    // End Turn NEVER turns red or pulses while EW, UAV, or any other allied unit still has available AP/actions!
    const endBtn = this._el('hud6a-end-turn');
    if (endBtn) {
      let mobileCount = 0;
      let unexhaustedCount = 0;
      let totalReadyApSum = 0;
      for (let i = 0; i < allUnits.length; i++) {
        const pu = allUnits[i];
        if (!pu || !pu.alive || (pu.hp ?? 0) <= 0 || pu.team !== 'player' || pu.embarkedInId != null) continue;
        const puDef = getUnitType(pu.typeId);
        if (puDef?.staticObj) continue;
        mobileCount++;
        const exhaustedNow = isUnitExhaustedForTurn(state, pu, uiState);
        if (!exhaustedNow) {
          unexhaustedCount++;
          totalReadyApSum += Math.max(0, Math.floor((pu.ap || 0) + 1e-6));
        }
      }
      const isDisabled = Boolean(uiState?.aiRunning || state.activeTeam !== 'player' || state.over);
      const isTurnReady = !isDisabled && mobileCount > 0 && unexhaustedCount === 0;
      const curTurn = Math.max(1, Number(state.turn || 1));
      const maxTurns = Math.max(curTurn, vcMaxTurns ?? state.scenario?.turnLimit ?? state.turnLimit ?? curTurn);
      const isCompactVw = typeof window !== 'undefined' && window.innerWidth <= 1440;
      const endSig = `${lang}|${isDisabled ? 1 : 0}|${isTurnReady ? 1 : 0}|${curTurn}|${maxTurns}|${totalReadyApSum}|${isCompactVw ? 1 : 0}`;
      if (endSig !== this._lastHud6aEndSig) {
        this._lastHud6aEndSig = endSig;
        const endLblEl = this._el('hud6a-end-turn-lbl');
        const endKeyEl = this._el('hud6a-end-turn-key');
        const endMetaEl = this._el('hud6a-end-turn-meta');
        if (endLblEl) {
          endLblEl.textContent = t(lang, 'hud6a.end_turn');
        } else {
          endBtn.textContent = t(lang, 'hud6a.end_turn');
        }
        if (endKeyEl) {
          endKeyEl.textContent = t(lang, 'hud6a.end_turn_key');
        }
        if (endMetaEl) {
          endMetaEl.textContent = t(lang, isCompactVw ? 'hud6a.end_turn_meta_short' : 'hud6a.end_turn_meta', {
            turn: curTurn,
            max: maxTurns,
            ap: totalReadyApSum
          });
        }
        endBtn.setAttribute('title', t(lang, 'hud6a.end_turn_tip'));
        endBtn.disabled = isDisabled;
        endBtn.classList.toggle('is-turn-ready', isTurnReady);
      }
    }

    // Step 2.5: Sync Top-Left AI Control Bar (`АВТОБОЙ` + `ИИ: АВТО / ТАКТИКА`) with zero idle DOM churn
    const abCornerBtn = this._el('hud6a-autobattle-btn');
    const aiModeBtn = this._el('hud6a-ai-mode-btn');
    if (abCornerBtn || aiModeBtn) {
      const abOn = Boolean((uiState?.autoBattleActive || uiState?.isSpectatorAutoBattle) && !state.over);
      const abUrban = uiState?.autobattleMode === 'urban';
      const abBarDisabled = Boolean(state.over);
      const abBarSig = `${this._smokeStatus}|${state.autoDoctrine}|${uiState.autoBattleSpeed}|${uiState.autoSingleTurn}|${uiState.autoBattleStatus}|${lang}|${abOn}|${abUrban}|${abBarDisabled}|${state.turn}|${isAiTurnLocked}`;
      if (abBarSig !== this._lastHud6aAiBarSig) {
        this._lastHud6aAiBarSig = abBarSig;
        const autoTurn = this._el('hud6a-auto-turn');
        const doctrine = this._el('hud6a-doctrine');
        const tempo = this._el('hud6a-tempo');
        const report = this._el('hud6a-auto-status');
        if (autoTurn && doctrine && tempo && report) {
          autoTurn.textContent = t(lang,'commander.auto_turn');
          autoTurn.title = t(lang,'commander.auto_turn_tip');
          autoTurn.disabled = abBarDisabled || isAiTurnLocked || abOn;
          autoTurn.classList.toggle('is-active', Boolean(uiState.autoSingleTurn));
          autoTurn.setAttribute('aria-pressed', String(Boolean(uiState.autoSingleTurn)));
          doctrine.textContent = t(lang,'commander.' + (state.autoDoctrine || 'balanced'));
          doctrine.title = t(lang,'commander.doctrine_tip');
          tempo.textContent = `${uiState.autoBattleSpeed || 1}×`;
          tempo.title = t(lang,'commander.tempo_tip');
          report.hidden = !abOn && !this._smokeStatus;
          report.textContent = this._smokeStatus || (abOn && !isAiTurnLocked ? uiState.autoBattleStatus : '');
        }
        const effMaxTurns = vcMaxTurns ?? getScenarioMaxTurns(state);
        const turnStatus = this._el('hud6a-turn-status');
        if (turnStatus) turnStatus.textContent = isAiTurnLocked
          ? t(lang, '_tacticalHud.watchAi')
          : effMaxTurns != null
            ? t(lang, 'hud6a.round_limit_fmt', { turn: state.turn, max: effMaxTurns })
            : t(lang, 'hud6a.turn_banner_title', { turn: state.turn });
        const language = this._el('hud6a-lang');
        if (language) {
          language.textContent = lang.toUpperCase();
          language.title = t(lang, 'hud6a.language');
        }
        if (abCornerBtn) {
          const abLbl = this._el('hud6a-autobattle-lbl');
          if (abLbl) abLbl.textContent = t(lang, abOn ? 'hud6a.autobattle_btn_active' : 'hud6a.autobattle_btn');
          abCornerBtn.classList.toggle('is-active', abOn);
          abCornerBtn.setAttribute('aria-pressed', abOn ? 'true' : 'false');
          abCornerBtn.setAttribute('title', t(lang, 'hud6a.autobattle_tip'));
          abCornerBtn.disabled = abBarDisabled || (isAiTurnLocked && !abOn);
        }
        if (aiModeBtn) {
          const aiLbl = this._el('hud6a-ai-mode-lbl');
          if (aiLbl) aiLbl.textContent = t(lang, abUrban ? 'hud6a.assault_mode' : 'hud6a.tactical');
          aiModeBtn.classList.toggle('is-active', abOn && abUrban);
          aiModeBtn.setAttribute('aria-pressed', (abOn && abUrban) ? 'true' : 'false');
          aiModeBtn.setAttribute('title', t(lang, 'hud6a.ai_mode_tip'));
          aiModeBtn.disabled = abBarDisabled;
        }
      }
    }
  }

  syncCamDockZoomLimits(zoomLimits = null) {
    const lim = zoomLimits || this._lastRenderer3d?.getCameraZoomLimitState?.() || { atMin: false, atMax: false };
    const dZoomOut = this._el('hud6a-cam-zoom-out') || this._el('hud6a-dock-zoom-out');
    const dZoomIn = this._el('hud6a-cam-zoom-in') || this._el('hud6a-dock-zoom-in');
    if (dZoomOut) {
      dZoomOut.disabled = false;
      dZoomOut.classList.toggle('is-at-limit', Boolean(lim.atMax));
      dZoomOut.setAttribute('aria-disabled', lim.atMax ? 'true' : 'false');
    }
    if (dZoomIn) {
      dZoomIn.disabled = false;
      dZoomIn.classList.toggle('is-at-limit', Boolean(lim.atMin));
      dZoomIn.setAttribute('aria-disabled', lim.atMin ? 'true' : 'false');
    }
  }

  _getTacticalClassSilhouetteSvg(typeId) {
    const tid = String(typeId || '').toLowerCase();
    if (tid === 'hq_bunker') {
      return (
        '<svg viewBox="0 0 36 36" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M5 28 H31 M8 28 L10 18 L18 13 L26 18 L28 28" />' +
        '<path d="M14 28 L18 20 L22 28" stroke-opacity="0.7" />' +
        '<line x1="25" y1="18" x2="25" y2="5" />' +
        '<line x1="21.5" y1="8" x2="28.5" y2="8" />' +
        '<circle cx="25" cy="4.5" r="1.3" fill="currentColor" stroke="none" />' +
        '</svg>'
      );
    }
    if (tid === 'tnk') {
      return (
        '<svg viewBox="0 0 36 36" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
        '<rect x="5" y="21" width="24" height="6" rx="3" />' +
        '<path d="M8 21 L11 15 H22 L25 21 Z" />' +
        '<line x1="22" y1="17" x2="33" y2="16" stroke-width="1.8" />' +
        '<circle cx="10" cy="24" r="1.3" /><circle cx="17" cy="24" r="1.3" /><circle cx="24" cy="24" r="1.3" />' +
        '</svg>'
      );
    }
    if (tid === 'apc' || tid === 'ifv' || tid === 'tec' || tid === 'supply_truck') {
      return (
        '<svg viewBox="0 0 36 36" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
        '<path d="M5 23 L8 16 H26 L30 20 V23 Z" />' +
        '<path d="M15 16 L17 12 H22 L23 16" />' +
        '<line x1="22" y1="13.5" x2="31" y2="13" />' +
        '<circle cx="9.5" cy="24.5" r="2.3" /><circle cx="15.5" cy="24.5" r="2.3" /><circle cx="21.5" cy="24.5" r="2.3" /><circle cx="27" cy="24.5" r="2.3" />' +
        '</svg>'
      );
    }
    if (tid === 'mor' || tid === 'art' || tid === 'mrl') {
      return (
        '<svg viewBox="0 0 36 36" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
        '<line x1="8" y1="28" x2="18" y2="28" stroke-width="1.8" />' +
        '<line x1="12" y1="27" x2="25" y2="9" stroke-width="2.2" />' +
        '<line x1="18" y1="19" x2="15" y2="28" /><line x1="18" y1="19" x2="23" y2="28" />' +
        '</svg>'
      );
    }
    if (tid === 'fpv' || tid === 'fpv_fiber' || tid === 'rec' || tid === 'uav' || tid === 'bmb' || tid === 'aid') {
      return (
        '<svg viewBox="0 0 36 36" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
        '<line x1="10" y1="11" x2="26" y2="25" /><line x1="26" y1="11" x2="10" y2="25" />' +
        '<rect x="15" y="15" width="6" height="6" rx="1" />' +
        '<circle cx="9.5" cy="10.5" r="3.4" /><circle cx="26.5" cy="10.5" r="3.4" />' +
        '<circle cx="9.5" cy="25.5" r="3.4" /><circle cx="26.5" cy="25.5" r="3.4" />' +
        '</svg>'
      );
    }
    if (tid === 'ew' || tid === 'rer_station') {
      return (
        '<svg viewBox="0 0 36 36" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
        '<line x1="18" y1="28" x2="18" y2="11" />' +
        '<line x1="12" y1="28" x2="18" y2="21" /><line x1="24" y1="28" x2="18" y2="21" />' +
        '<path d="M12 15 A7 7 0 0 1 24 15" /><path d="M9 12 A11 11 0 0 1 27 12" stroke-opacity="0.65" />' +
        '</svg>'
      );
    }
    return (
      '<svg viewBox="0 0 36 36" width="34" height="34" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">' +
      '<circle cx="17" cy="10.5" r="3.5" />' +
      '<path d="M11 27 L12.5 17 H21.5 L23 27" />' +
      '<line x1="14" y1="19" x2="28" y2="16" stroke-width="1.7" />' +
      '</svg>'
    );
  }

  _resolveUnitHoverArmamentProfile(state, u, def, lang) {
    const tid = u.typeId;
    const baseDmg = Math.max(0, Math.round(u.damage ?? def?.damage ?? 0));
    const effR = (baseDmg > 0 && typeof getEffectiveAttackRange === 'function')
      ? getEffectiveAttackRange(state, u, tid === 'ass' ? { weaponMode: 'mg' } : null)
      : null;
    const rng = Math.max(1, Math.round(effR?.maxRange ?? u.range ?? def?.range ?? 3));
    const dmgRngTxt = baseDmg > 0 ? t(lang, 'hud6a.hcard_dmg_rng', { dmg: baseDmg, rng }) : '';

    if (tid === 'tnk') {
      return {
        sprite: 'shell125',
        name: t(lang, 'hud6a.hcard_wpn_tnk'),
        tag: '',
        stats: dmgRngTxt,
        sub: t(lang, 'hud6a.hcard_sub_tnk')
      };
    }
    if (tid === 'apc' || tid === 'ifv') {
      return {
        sprite: 'auto30',
        name: t(lang, 'hud6a.hcard_wpn_apc'),
        tag: '',
        stats: dmgRngTxt,
        sub: t(lang, 'hud6a.hcard_sub_apc')
      };
    }
    if (tid === 'tec' || tid === 'usv') {
      return {
        sprite: 'auto30',
        name: t(lang, 'hud6a.hcard_wpn_tec'),
        tag: '',
        stats: dmgRngTxt,
        sub: t(lang, 'hud6a.hcard_sub_tec')
      };
    }
    if (tid === 'mor' || tid === 'mortar') {
      return {
        sprite: 'mortar82',
        name: t(lang, 'hud6a.hcard_wpn_mor'),
        tag: '',
        stats: dmgRngTxt,
        sub: t(lang, 'hud6a.hcard_sub_mor', { rng })
      };
    }
    if (tid === 'fpv' || tid === 'fpv_fiber' || tid === 'bmb') {
      const isFiber = Boolean(tid === 'fpv_fiber' || u.fiberOptic || def?.controlLink === 'fiber_optic');
      return {
        sprite: 'uav_optics',
        name: t(lang, 'hud6a.hcard_wpn_fpv'),
        tag: '',
        stats: dmgRngTxt,
        sub: t(lang, isFiber ? 'hud6a.hcard_sub_fpv_fiber' : 'hud6a.hcard_sub_fpv_radio', { rng })
      };
    }
    if (tid === 'rec' || tid === 'uav' || tid === 'aid' || tid === 'sat') {
      const vRng = Math.max(1, Math.round(u.reconRadius || def?.reconRadius || u.vision || def?.vision || 5));
      return {
        sprite: 'uav_optics',
        name: t(lang, 'hud6a.hcard_wpn_rec'),
        tag: '',
        stats: '',
        sub: t(lang, 'hud6a.hcard_sub_rec', { rng: vRng })
      };
    }
    if (tid === 'ew' || tid === 'rer_station') {
      const rad = Math.max(1, Math.round(u.ewRadius || def?.ewRadius || u.rerRadius || def?.rerRadius || GAME_CONSTANTS.EW_DOME_RADIUS || 4));
      return {
        sprite: 'ew_antenna',
        name: t(lang, 'hud6a.hcard_wpn_ew'),
        tag: '',
        stats: '',
        sub: t(lang, 'hud6a.hcard_sub_ew', { rad })
      };
    }
    if (tid === 'hq_bunker') {
      return {
        sprite: 'hq_arta152',
        name: t(lang, 'hud6a.hcard_wpn_hq'),
        tag: '',
        stats: '',
        sub: t(lang, 'hud6a.hcard_sub_hq')
      };
    }
    if (tid === 'supply_truck') {
      return {
        sprite: 'hq_supply',
        name: t(lang, 'hud6a.hcard_wpn_sup'),
        tag: '',
        stats: '',
        sub: t(lang, 'hud6a.hcard_sub_sup')
      };
    }
    if (tid === 'mrl' || tid === 'bal' || tid === 'crm' || tid === 'hel' || tid === 'sbm') {
      return {
        sprite: 'hq_missile',
        name: t(lang, 'hud6a.hcard_wpn_mrl'),
        tag: '',
        stats: dmgRngTxt,
        sub: t(lang, 'hud6a.hcard_sub_mrl')
      };
    }
    if (tid === 'art') {
      return {
        sprite: 'hq_arta152',
        name: t(lang, 'hud6a.hcard_wpn_art'),
        tag: '',
        stats: dmgRngTxt,
        sub: t(lang, 'hud6a.hcard_sub_art')
      };
    }
    if (tid === 'atg') {
      return {
        sprite: 'rpg7',
        name: t(lang, 'hud6a.hcard_wpn_atg'),
        tag: '',
        stats: dmgRngTxt,
        sub: t(lang, 'hud6a.hcard_sub_atg')
      };
    }
    if (tid === 'for') {
      return {
        sprite: 'pkm',
        name: t(lang, 'hud6a.hcard_wpn_for'),
        tag: '',
        stats: dmgRngTxt,
        sub: t(lang, 'hud6a.hcard_sub_for')
      };
    }
    if (tid === 'inf') {
      return {
        sprite: 'pkm',
        name: t(lang, 'hud6a.hcard_wpn_inf'),
        tag: '',
        stats: dmgRngTxt,
        sub: ''
      };
    }
    if (tid === 'ass') {
      return {
        sprite: 'ak74m',
        name: t(lang, 'hud6a.hcard_wpn_ass'),
        tag: t(lang, 'hud6a.hcard_tag_ass'),
        stats: dmgRngTxt,
        sub: ''
      };
    }
    // Non-infantry chassis safety guard: NEVER allow tracked/wheeled/air/naval/static classes to fall back to AK-74M!
    if (def?.chassis === 'tracked') {
      return { sprite: 'shell125', name: t(lang, 'hud6a.hcard_wpn_tnk'), tag: '', stats: dmgRngTxt, sub: t(lang, 'hud6a.hcard_sub_tnk') };
    }
    if (def?.chassis === 'wheeled' || def?.chassis === 'naval') {
      return { sprite: 'auto30', name: t(lang, 'hud6a.hcard_wpn_apc'), tag: '', stats: dmgRngTxt, sub: t(lang, 'hud6a.hcard_sub_apc') };
    }
    if (def?.category === 'drone' || def?.chassis === 'air_low' || def?.chassis === 'air_high') {
      return { sprite: 'uav_optics', name: t(lang, 'hud6a.hcard_wpn_rec'), tag: '', stats: dmgRngTxt, sub: '' };
    }
    if (def?.staticObj) {
      return { sprite: 'pkm', name: t(lang, 'hud6a.hcard_wpn_for'), tag: '', stats: dmgRngTxt, sub: t(lang, 'hud6a.hcard_sub_for') };
    }
    // Remaining foot infantry classes (`eng`, `par`)
    return {
      sprite: 'ak74m',
      name: t(lang, 'hud.gear.ak74m'),
      tag: '',
      stats: dmgRngTxt,
      sub: ''
    };
  }

  clearRosterHoverCard() {
    if (this._rosterHoveredUid == null && !this._rosterHoveredCardEl) return;
    this._rosterHoveredUid = null;
    this._rosterHoveredCardEl = null;
    this.syncHud6aUnitHoverCard(this._lastState || null, this._lastUiState || {}, this._lastRenderer3d || null);
  }

  syncHud6aUnitHoverCardPosition() {
    const card = this._el('hud6a-unit-hover-card');
    if (!card || this._lastHoverCardSig === 'hidden') return;
    const vw = (typeof window !== 'undefined' ? window.innerWidth : 1920) || 1920;
    const vh = (typeof window !== 'undefined' ? window.innerHeight : 1080) || 1080;
    if (vw >= 1024) {
      if (card.style.left || card.style.top) {
        card.style.removeProperty('left');
        card.style.removeProperty('top');
        this._lastHoverCardPosKey = '';
      }
      return;
    }
    const cardW = 256;
    const cardH = this._hoverCardHeight || card.offsetHeight || 168;
    const minY = 52;
    const maxY = Math.max(minY, vh - cardH - 16);

    const anchorRect = this._rosterHoveredCardEl?.getBoundingClientRect?.() || null;
    const stripRect = this._el('hud6a-squad-strip')?.getBoundingClientRect?.() || null;
    const minLeftFromStrip = stripRect && stripRect.right > 0 ? Math.round(stripRect.right + 10) : 184;
    const x = Math.min(Math.max(246, minLeftFromStrip), Math.max(246, vw - cardW - 16));
    const prefCenterY = anchorRect && anchorRect.height > 0
      ? (anchorRect.top + anchorRect.height * 0.5)
      : Math.round(vh * 0.36);
    const y = Math.round(Math.max(minY, Math.min(maxY, prefCenterY - cardH * 0.5)));

    const posKey = `${x},${y}`;
    if (posKey === this._lastHoverCardPosKey) return;
    this._lastHoverCardPosKey = posKey;
    card.style.left = `${x}px`;
    card.style.top = `${y}px`;
    card.style.transform = 'none';
  }

  /**
   * Smoky-glass [ ] tactical dossier card opened STRICTLY when hovering a squad card in the left roster column (#hud6a-squad-strip).
   * Never opens over 3D #game-canvas hover so move plates and targeting crosshairs remain 100% unobstructed.
   */
  syncHud6aUnitHoverCard(state, uiState = {}, renderer3d = null) {
    void renderer3d;
    const card = this._el('hud6a-unit-hover-card');
    if (!card) return;

    const hideCard = () => {
      if (this._lastHoverCardSig !== 'hidden') {
        this._lastHoverCardSig = 'hidden';
        this._lastHoverCardPosKey = '';
        card.classList.add('hidden');
        card.dataset.uid = '';
        card.dataset.unitClass = '';
      }
    };

    const hoveredUid = this._rosterHoveredUid;
    if (
      hoveredUid == null ||
      !Number.isFinite(hoveredUid) ||
      !state ||
      state.over ||
      uiState?.cinemaDemoActive ||
      uiState?.isPanorama
    ) {
      hideCard();
      return;
    }

    const hu = (state.units || []).find((u) => u && u.uid === hoveredUid) || null;
    if (!hu || !hu.alive || (hu.hp ?? 0) <= 0 || hu.embarkedInId != null || hu.team !== 'player') {
      hideCard();
      return;
    }

    const isEnemy = false;
    const lang = state.lang || this.lang || 'ru';
    const def = getUnitType(hu.typeId);
    const mHp = Math.max(1, Math.round(hu.maxHp || def?.hp || 100));
    const visHp = uiState?.visualHpOverrides?.get?.(hu.uid)?.hp;
    const cHp = Math.max(0, Math.round(Number.isFinite(visHp) ? visHp : (hu.hp ?? 0)));
    const hpPct = Math.max(0, Math.min(100, Math.round((cHp / mHp) * 100)));
    const isStaticStruct = Boolean(def?.staticObj || hu.typeId === 'hq_bunker' || hu.typeId === 'for');
    const mAp = isStaticStruct ? 0 : Math.max(1, Math.round(hu.maxAp || def?.ap || 5));
    const cAp = isStaticStruct ? 0 : Math.max(0, Math.floor((hu.ap || 0) + 1e-6));

    const tile = state.grid?.[hu.y]?.[hu.x];
    const curTurn = state.turn || 1;
    const inSmokeTile = Array.isArray(state.smokeTiles) && state.smokeTiles.some(
      (s) => s && s.x === hu.x && s.y === hu.y && (s.expiresTurn == null || s.expiresTurn > curTurn)
    );
    const armorTuchaActive = (hu.typeId === 'tnk' || hu.typeId === 'apc' || hu.typeId === 'ifv') && Boolean(
      hu.smokeActive || hu.tuchaUsedThisTurn || ((hu.smokeCooldown || 0) >= (GAME_CONSTANTS.SMOKE_COOLDOWN || 2))
    );
    const isSup = Boolean(hu.suppressed || hu.status === 'suppressed' || hu.status === 'concussed' || hu.turnStartSuppressed);
    const isSmoke = Boolean(inSmokeTile || armorTuchaActive);
    const isDef = Boolean(hu.entrenched || (!isEnemy && uiState?.heldUnitIds?.has?.(hu.uid)));
    const inCover = Boolean(
      tile && (
        tile.type === 'building' ||
        tile.type === 'urban_block' ||
        tile.type === 'bunker' ||
        tile.type === 'ruins' ||
        tile.type === 'trench' ||
        tile.type === 'barricade' ||
        tile.hasBarricade ||
        (TERRAIN[tile.type]?.cover || 0) >= 0.20
      )
    );

    let statusKey = 'hud6a.hcard_st_ready';
    let statusMod = '';
    if (isSup) {
      statusKey = 'hud6a.hcard_st_suppressed';
      statusMod = ' st-supp';
    } else if (isSmoke) {
      statusKey = 'hud6a.hcard_st_smoke';
      statusMod = ' st-smoke';
    } else if (isDef) {
      statusKey = 'hud6a.hcard_st_defend';
      statusMod = ' st-defend';
    } else if (inCover) {
      statusKey = 'hud6a.hcard_st_cover';
      statusMod = ' st-cover';
    } else if (hu.typeId === 'hq_bunker') {
      statusKey = 'hud6a.hcard_st_hq';
    } else if (hu.typeId === 'ew' || hu.typeId === 'rer_station') {
      statusKey = 'hud6a.hcard_st_dome';
    }

    const ammoRaw = hu.typeId === 'supply_truck'
      ? `${Math.max(0, hu.resupplyCharges ?? 0)}/${Math.max(1, def?.resupplyCharges ?? 3)}`
      : (hu.ammo != null ? `${Math.max(0, Math.round(hu.ammo))}/${Math.max(1, Math.round(hu.maxAmmo ?? hu.ammo))}` : '∞');
    const gAmmo = hu.maxGrenadeAmmo != null ? Math.max(0, Math.round(hu.grenadeAmmo ?? 0)) : -1;
    const rAmmo = hu.maxRpgAmmo != null ? Math.max(0, Math.round(hu.rpgAmmo ?? 0)) : -1;

    const apSummary = isStaticStruct ? t(lang, 'hud6a.hcard_ap_static') : formatMoveCombat(lang, hu);
    const hoverSig = `${lang}|${hu.uid}|${hu.typeId}|${isEnemy ? 1 : 0}|${cHp}/${mHp}|${cAp}/${mAp}|${apSummary}|${statusKey}|${ammoRaw}|${gAmmo}:${rAmmo}|${hu.fiberOptic ? 1 : 0}`;
    if (hoverSig !== this._lastHoverCardSig) {
      this._lastHoverCardSig = hoverSig;
      this._hoverCardDomWriteCount = (this._hoverCardDomWriteCount || 0) + 1;

      if (!this._hoverCardDom) {
        card.innerHTML =
          '<div class="hud6a-hc-hdr">' +
            '<div class="hud6a-hc-port">' +
              '<img class="hud6a-hc-port-img hidden" alt="" draggable="false">' +
              '<span class="hud6a-hc-port-svg hidden" aria-hidden="true"></span>' +
            '</div>' +
            '<div class="hud6a-hc-id">' +
              '<div class="hud6a-hc-toprow">' +
                '<span class="hud6a-hc-cs"></span>' +
                '<span class="hud6a-hc-status"></span>' +
              '</div>' +
              '<div class="hud6a-hc-cls"></div>' +
            '</div>' +
          '</div>' +
          '<div class="hud6a-hc-metrics">' +
            '<div class="hud6a-hc-hprow">' +
              '<span class="hud6a-hc-mlbl hud6a-hc-hp-lbl"></span>' +
              '<span class="hud6a-hc-mval hud6a-hc-hp-val"></span>' +
            '</div>' +
            '<div class="hud6a-hc-bar"><div class="hud6a-hc-bar-fill"></div></div>' +
            '<div class="hud6a-hc-subgrid">' +
              '<span><span class="hud6a-hc-mlbl hud6a-hc-ap-lbl"></span> <span class="hud6a-hc-mval hud6a-hc-ap-val"></span></span>' +
              '<span class="hud6a-hc-mval hud6a-hc-crew-val"></span>' +
            '</div>' +
          '</div>' +
          '<div class="hud6a-hc-wpn">' +
            '<div class="hud6a-hc-wpn-box"><img class="hud6a-hc-wpn-img" alt="" draggable="false"></div>' +
            '<div class="hud6a-hc-wpn-info">' +
              '<div class="hud6a-hc-wpn-head">' +
                '<span class="hud6a-hc-wpn-name"></span>' +
                '<span class="hud6a-hc-wpn-tag hidden"></span>' +
              '</div>' +
              '<div class="hud6a-hc-wpn-stats hidden"></div>' +
              '<div class="hud6a-hc-wpn-sub hidden"></div>' +
            '</div>' +
          '</div>';
        this._hoverCardDom = {
          portImg: card.querySelector('.hud6a-hc-port-img'),
          portSvg: card.querySelector('.hud6a-hc-port-svg'),
          cs: card.querySelector('.hud6a-hc-cs'),
          status: card.querySelector('.hud6a-hc-status'),
          cls: card.querySelector('.hud6a-hc-cls'),
          hpLbl: card.querySelector('.hud6a-hc-hp-lbl'),
          hpVal: card.querySelector('.hud6a-hc-hp-val'),
          barFill: card.querySelector('.hud6a-hc-bar-fill'),
          apLbl: card.querySelector('.hud6a-hc-ap-lbl'),
          apVal: card.querySelector('.hud6a-hc-ap-val'),
          crewVal: card.querySelector('.hud6a-hc-crew-val'),
          wpnImg: card.querySelector('.hud6a-hc-wpn-img'),
          wpnName: card.querySelector('.hud6a-hc-wpn-name'),
          wpnTag: card.querySelector('.hud6a-hc-wpn-tag'),
          wpnStats: card.querySelector('.hud6a-hc-wpn-stats'),
          wpnSub: card.querySelector('.hud6a-hc-wpn-sub')
        };
      }

      const d = this._hoverCardDom;
      // 1. Portrait (3/4 WebP for allied squads; tactical class vector silhouette for HQ & spotted enemies)
      let portraitKey = '';
      if (!isEnemy && hu.typeId !== 'hq_bunker') {
        portraitKey = this._unitPortraitKeyMap?.get?.(hu.uid) ||
          ({ ass: 'ass1', inf: 'inf1', tnk: 'tnk1', apc: 'apc1', ifv: 'apc1', mor: 'mor1', fpv: 'fpv1', fpv_fiber: 'fpv1', ew: 'ew1', rer_station: 'ew1' }[hu.typeId] || '');
      }
      if (portraitKey) {
        const wantPortSrc = `./assets/hud/portrait_${portraitKey}.webp`;
        if (d.portImg.getAttribute('src') !== wantPortSrc) d.portImg.src = wantPortSrc;
        d.portImg.classList.remove('hidden');
        d.portSvg.classList.add('hidden');
      } else {
        d.portImg.classList.add('hidden');
        d.portImg.removeAttribute('src');
        const svgKey = `${isEnemy ? 'E' : 'A'}:${hu.typeId}`;
        if (d.portSvg.dataset.svgKey !== svgKey) {
          d.portSvg.dataset.svgKey = svgKey;
          d.portSvg.innerHTML = this._getTacticalClassSilhouetteSvg(hu.typeId);
        }
        d.portSvg.classList.remove('hidden');
      }

      // 2. Callsign, Exact Class Title & Tactical Status
      let callsign = '';
      if (!isEnemy) {
        if (hu.typeId === 'hq_bunker') {
          callsign = t(lang, 'hud6a.hcard_cs_hq');
        } else {
          callsign = this._sqcamCallsignMap?.get?.(hu.uid) ||
            t(lang, hu.typeId === 'inf' ? 'hud.gear.mgCode' : getCallsignKeyForType(hu.typeId));
        }
      } else {
        const eCode = hu.typeId === 'hq_bunker'
          ? t(lang, 'hud6a.hcard_cs_hq')
          : t(lang, hu.typeId === 'inf' ? 'hud.gear.mgCode' : getCallsignKeyForType(hu.typeId));
        callsign = `${t(lang, 'hud6a.hcard_enemy_tag')} • ${eCode}`;
      }
      d.cs.textContent = callsign;
      d.status.textContent = t(lang, statusKey);
      d.status.className = `hud6a-hc-status${statusMod}`;
      d.cls.textContent = def?.nameKey ? t(lang, def.nameKey) : hu.typeId.toUpperCase();

      // 3. Tactical Metrics (HP / ARMOR bar, AP, Crew / Headcount & Ammo)
      const isArmorOrStruct = Boolean(def?.chassis === 'tracked' || def?.chassis === 'wheeled' || isStaticStruct);
      d.hpLbl.textContent = t(lang, isArmorOrStruct ? 'hud6a.hcard_lbl_armor' : 'hud6a.hcard_lbl_hp');
      d.hpVal.textContent = `${cHp} / ${mHp}`;
      d.barFill.style.width = `${hpPct}%`;
      d.barFill.className = `hud6a-hc-bar-fill${hpPct <= 35 ? ' is-crit' : (hpPct < 75 ? ' is-mid' : '')}`;

      d.apLbl.textContent = isStaticStruct ? t(lang, 'hud6a.hcard_lbl_ap') : '';
      d.apLbl.classList.toggle('hidden', !isStaticStruct);
      d.apVal.textContent = apSummary;

      let crewAmmoTxt = '';
      if (hu.typeId === 'hq_bunker') {
        crewAmmoTxt = t(lang, 'hud6a.hcard_hq_channels');
      } else if (hu.typeId === 'ew' || hu.typeId === 'rer_station') {
        crewAmmoTxt = t(lang, 'hud6a.hcard_ew_continuous');
      } else if (hu.typeId === 'ass') {
        const menCur = Math.max(1, Math.min(4, Math.ceil((cHp / mHp) * 4)));
        crewAmmoTxt = `${t(lang, 'hud6a.hcard_squad_men', { cur: menCur, max: 4 })} • ${t(lang, 'hud6a.hcard_ass_spec_ammo', { g: Math.max(0, gAmmo >= 0 ? gAmmo : 2), r: Math.max(0, rAmmo >= 0 ? rAmmo : 2) })}`;
      } else if (hu.typeId === 'inf' || hu.typeId === 'eng' || hu.typeId === 'par') {
        const menCur = Math.max(1, Math.min(4, Math.ceil((cHp / mHp) * 4)));
        crewAmmoTxt = `${t(lang, 'hud6a.hcard_squad_men', { cur: menCur, max: 4 })} • ${ammoRaw}`;
      } else if (isArmorOrStruct) {
        crewAmmoTxt = t(lang, 'hud6a.hcard_veh_ammo', { crew: 3, ammo: ammoRaw });
      } else {
        crewAmmoTxt = t(lang, 'hud6a.hcard_crew_ammo', { crew: 2, ammo: ammoRaw });
      }
      d.crewVal.textContent = crewAmmoTxt;

      // 4. Strict Class Armament Binding (ZERO fallback to AK-74M on tanks, APCs, mortars, UAVs, EW, or HQ!)
      const arm = this._resolveUnitHoverArmamentProfile(state, hu, def, lang);
      const wantWpnSrc = `./assets/hud/item_${arm.sprite}.webp`;
      if (d.wpnImg.getAttribute('src') !== wantWpnSrc) d.wpnImg.src = wantWpnSrc;
      d.wpnName.textContent = arm.name;
      if (arm.tag) {
        d.wpnTag.textContent = arm.tag;
        d.wpnTag.classList.remove('hidden');
      } else {
        d.wpnTag.textContent = '';
        d.wpnTag.classList.add('hidden');
      }
      if (arm.stats) {
        d.wpnStats.textContent = arm.stats;
        d.wpnStats.classList.remove('hidden');
      } else {
        d.wpnStats.textContent = '';
        d.wpnStats.classList.add('hidden');
      }
      if (arm.sub) {
        d.wpnSub.textContent = arm.sub;
        d.wpnSub.classList.remove('hidden');
      } else {
        d.wpnSub.textContent = '';
        d.wpnSub.classList.add('hidden');
      }

      card.dataset.uid = String(hu.uid);
      card.dataset.unitClass = hu.typeId;
      card.dataset.weaponSprite = arm.sprite;
      card.className = `hud6a-unit-hover-card${isEnemy ? ' is-enemy' : ''}`;
      this._hoverCardHeight = card.offsetHeight || 168;
      this._lastHoverCardPosKey = '';
    }

    this.syncHud6aUnitHoverCardPosition();
  }

  _syncHud6aSoundBtn(lang = this.lang || 'ru') {
    const sndBtn = this._el('hud6a-btn-sound');
    if (!sndBtn) return;
    const isMuted = Boolean(this.muted);
    sndBtn.classList.toggle('is-muted', isMuted);
    sndBtn.setAttribute('aria-pressed', isMuted ? 'true' : 'false');
    const tip = t(lang, isMuted ? 'hud6a.sound_off_tip' : 'hud6a.sound_on_tip');
    sndBtn.setAttribute('title', tip);
    sndBtn.setAttribute('aria-label', tip);
    sndBtn.querySelector('.hud6a-ico-snd-on')?.classList.toggle('hidden', isMuted);
    sndBtn.querySelector('.hud6a-ico-snd-off')?.classList.toggle('hidden', !isMuted);
    const sndLbl = this._el('hud6a-btn-sound-lbl');
    if (sndLbl) {
      sndLbl.textContent = t(lang, isMuted ? 'hud6a.sound_toggle_off' : 'hud6a.sound_toggle_on');
    }
  }

  _renderOnboarding(state, uiState = {}) {
    const card = this._el('turn1-onboarding');
    const endBtn = this._el('btn-end-turn');
    const nextTactBtn = this._el('initiative-next-tact-btn');
    endBtn?.classList.remove('onb-pulse-target');
    nextTactBtn?.classList.remove('onb-pulse-target');
    if (typeof document !== 'undefined') {
      document.querySelectorAll('.hq-btn.onb-pulse-target, .roster-row.onb-pulse-target').forEach((el) => {
        el.classList.remove('onb-pulse-target');
      });
    }
    if (!card) return;

    const onb = uiState?.onboarding;
    const opsModal = this._el('ops-brief-modal');
    const briefOpen = Boolean(opsModal && !opsModal.classList.contains('hidden'));
    const shouldShow = Boolean(
      onb &&
      onb.active &&
      state &&
      !state.over &&
      (state.turn || 1) === 1 &&
      state.activeTeam === 'player' &&
      !uiState?.aiRunning &&
      !uiState?.cinemaDemoActive &&
      !briefOpen
    );

    if (!shouldShow) {
      card.classList.add('hidden');
      return;
    }

    const lang = state.lang || this.lang;
    const step = Math.max(1, Math.min(4, Number(onb.step) || 1));
    card.dataset.step = String(step);
    const pillEl = this._el('onb-step-pill');
    const titleEl = this._el('onb-title');
    const actionEl = this._el('onb-action');
    const skipEl = this._el('btn-onboarding-skip');

    if (pillEl) pillEl.textContent = t(lang, 'onb.progress', { step, total: 4 });
    if (titleEl) titleEl.textContent = t(lang, `onb.step${step}.title`);
    if (actionEl) actionEl.textContent = t(lang, `onb.step${step}.action`);
    if (skipEl) skipEl.textContent = t(lang, 'onb.skip_btn');
    card.classList.remove('hidden');

    if (step === 1) {
      const firstRow = typeof document !== 'undefined'
        ? document.querySelector('#player-roster .roster-row:not(.dead):not(.roster-auto-row)')
        : null;
      if (firstRow) firstRow.classList.add('onb-pulse-target');
    } else if (step === 3 && typeof document !== 'undefined') {
      document.querySelectorAll('.hq-btn.hq-ready:not(:disabled):not(.hq-turn1-pulse)').forEach((el) => {
        el.classList.add('onb-pulse-target');
      });
    } else if (step === 4) {
      if (endBtn && !endBtn.classList.contains('hidden') && !endBtn.disabled) {
        endBtn.classList.add('onb-pulse-target');
      } else if (nextTactBtn && !nextTactBtn.classList.contains('hidden') && !nextTactBtn.disabled) {
        nextTactBtn.classList.add('onb-pulse-target');
      }
    }
  }

  _renderOpStagePill(state) {
    const pill = this._el('op-stage-pill');
    if (!pill) return;
    if (!state || state.scenarioId !== 'bridgehead_2026' || state.over) {
      pill.classList.add('hidden');
      return;
    }
    const lang = state.lang || this.lang;
    const stage = Math.max(1, Math.min(3, state.opStage || 1));
    pill.dataset.stage = String(stage);
    const tagEl = this._el('op-stage-tag');
    const subEl = this._el('op-stage-sub');
    if (tagEl) {
      tagEl.textContent = t(lang, 'op.stage_pill', {
        n: stage,
        title: t(lang, `op.stage${stage}_title`)
      });
    }
    if (subEl) {
      subEl.textContent = t(lang, `op.stage${stage}_sub`);
    }
    pill.classList.remove('hidden');
  }

  _renderVictoryProgressPill(state, uiState = {}) {
    const pill = this._el('victory-progress-pill');
    if (!pill) return;
    if (
      !state ||
      state.scenario?.isTutorial ||
      state.scenario?.isPuzzle ||
      state.scenarioId === 'training_ground' ||
      uiState?.cinemaDemoActive ||
      uiState?.isDemoMode
    ) {
      pill.classList.add('hidden');
      this._el('hud-secobj-strip')?.classList.add('hidden');
      return;
    }

    const lang = state.lang || this.lang;
    const prog = getVictoryProgress(state);
    const opDiffId = state.operationDifficulty || 'advantage';
    const opDiffDef = getOperationDifficulty(opDiffId);

    const stagePill = this._el('op-stage-pill');
    const stageVisible = Boolean(stagePill && !stagePill.classList.contains('hidden'));
    pill.classList.toggle('below-stage-pill', stageVisible);
    pill.classList.toggle('stage-endgame', prog.stage === 'endgame');
    pill.classList.toggle('stage-victory', prog.stage === 'victory');
    pill.dataset.collapsePct = String(prog.collapsePct);
    pill.dataset.threatsLeft = String(prog.enemiesToCollapse);
    pill.dataset.stage = prog.stage;

    const diffBtn = this._el('vp-diff-tag');
    if (diffBtn) {
      diffBtn.dataset.opdiff = opDiffDef.id;
      diffBtn.textContent = t(lang, opDiffDef.shortKey);
      diffBtn.title = `${t(lang, 'opdiff.title')}: ${t(lang, opDiffDef.nameKey)} — ${t(lang, opDiffDef.summaryKey)}`;
    }

    const cdiffBadge = this._el('hud-combat-diff-badge');
    if (cdiffBadge) {
      const cDiffDef = getCombatDifficulty(state.combatDifficulty || 'standard');
      cdiffBadge.dataset.combatDiff = cDiffDef.id;
      cdiffBadge.textContent = `${t(lang, 'cdiff.hud_prefix')}: ${t(lang, cDiffDef.shortKey)}`;
      cdiffBadge.title = `${t(lang, 'cdiff.title')}: ${t(lang, cDiffDef.nameKey)} — ${t(lang, cDiffDef.descKey)}`;
    }

    const stageEl = this._el('vp-stage');
    if (stageEl) {
      stageEl.textContent = `${t(lang, 'victory_progress.label')}: ${t(lang, prog.stageKey)}`;
    }

    const fillEl = this._el('vp-bar-fill');
    if (fillEl) {
      fillEl.style.width = `${Math.max(0, Math.min(100, prog.collapsePct))}%`;
    }

    const pctEl = this._el('vp-pct');
    if (pctEl) {
      pctEl.textContent = `${prog.collapsePct}%`;
    }

    const detailEl = this._el('vp-detail');
    if (detailEl) {
      const parts = [];
      parts.push(
        prog.enemiesToCollapse > 0
          ? t(lang, 'victory_progress.threats_left', { n: prog.enemiesToCollapse })
          : t(lang, 'victory_progress.threats_zero')
      );
      if (prog.hqExists && prog.hqHpPct !== null) {
        parts.push(t(lang, 'victory_progress.hq_hp', { pct: prog.hqHpPct }));
      }
      if (prog.reservePending) {
        parts.push(t(lang, 'victory_progress.reserve_pending'));
      }
      detailEl.textContent = parts.join(' • ');
    }

    this._renderSecondaryObjectiveHud(state, uiState, stageVisible);
    pill.classList.remove('hidden');
  }

  _renderSecondaryObjectiveHud(state, uiState = {}, stageVisible = false) {
    const strip = this._el('hud-secobj-strip');
    if (!strip) return;
    if (
      !state ||
      !state.secondaryObjective ||
      state.scenario?.isTutorial ||
      state.scenario?.isPuzzle ||
      state.scenarioId === 'training_ground' ||
      uiState?.cinemaDemoActive ||
      uiState?.isDemoMode
    ) {
      strip.classList.add('hidden');
      return;
    }

    const sec = evaluateSecondaryObjective(state) || state.secondaryObjective;
    const lang = state.lang || this.lang;
    const def = getSecondaryObjectiveDef(sec.id);
    const status = sec.status || 'in_progress';

    let progText = '';
    if (sec.id === 'no_losses') {
      progText = t(lang, 'secobj.progress.no_losses', { losses: sec.progressCount || 0 });
    } else if (sec.id === 'blitzkrieg') {
      progText = t(lang, 'secobj.progress.blitzkrieg', { turn: state.turn || 1, limit: sec.targetTurns || 10 });
    } else {
      progText = t(lang, 'secobj.progress.clean_sweep', { done: sec.progressCount || 0, total: sec.targetCount || 0 });
    }

    strip.classList.toggle('below-stage-pill', Boolean(stageVisible));
    strip.dataset.secobj = def.id;
    strip.dataset.status = status;

    const lblEl = this._el('hud-secobj-lbl');
    const nameEl = this._el('hud-secobj-name');
    const statusEl = this._el('hud-secobj-status');
    if (lblEl) lblEl.textContent = t(lang, 'secobj.hud_label');
    if (nameEl) nameEl.textContent = `${t(lang, def.shortKey)} (${progText})`;
    if (statusEl) statusEl.textContent = t(lang, `secobj.status.${status}`);
    strip.title = this._formatSecondaryObjDesc(def.id, state, lang);
    strip.classList.remove('hidden');
  }

  _renderGuideHud(state, uiState) {
    const banner = this._el('guide-banner');
    const lang = state.lang || this.lang;

    // Clear previous pulse highlights (preserve all-zero-AP End Turn highlight!)
    if (typeof document !== 'undefined') {
      document.querySelectorAll('.guide-pulse').forEach((el) => {
        if (el.id === 'btn-end-turn' && el.dataset?.allDonePulse === '1') return;
        el.classList.remove('guide-pulse');
      });
    }

    const mode = state.activeActionMode || 'normal';
    const isHqTargeting = mode === 'hq_satellite' || mode === 'hq_artillery' || mode === 'hq_missile';
    // Show floating staff advice banner strictly on demand (when player clicks "Совет штаба")!
    const enabled = Boolean(uiState.guideOnDemand);
    const step = uiState.guideStep;
    const isPlayerTurn = state.activeTeam === 'player' && !state.over;
    const hqMatchesAdvice = isHqTargeting && step && step.kind === mode;

    if (!enabled || (isHqTargeting && !hqMatchesAdvice) || !isPlayerTurn || !step || !step.moveText) {
      banner?.classList.add('hidden');
      return;
    }

    const moveLbl = this._el('guide-move-label');
    const moveTxt = this._el('guide-move-text');
    const whyLbl = this._el('guide-why-label');
    const whyTxt = this._el('guide-why-text');
    const execBtn = this._el('guide-exec-btn');
    const focusBtn = this._el('guide-focus-btn');
    const closeBtn = this._el('guide-close-btn');
    if (closeBtn) {
      closeBtn.title = t(lang, 'coach.dismiss_tip');
    }

    const begOn = uiState.beginnerMode !== undefined ? uiState.beginnerMode !== false : this.beginnerMode;
    if (moveLbl) moveLbl.textContent = t(lang, begOn ? 'coach.action_now_label' : 'coach.best_move_label');
    if (moveTxt) moveTxt.textContent = step.moveText;
    if (whyLbl) whyLbl.textContent = t(lang, begOn ? 'coach.why_plain_label' : 'coach.why_label');
    if (whyTxt) whyTxt.textContent = step.whyText || '';
    if (execBtn) {
      const isHqKind =
        step.kind === 'hq_satellite' || step.kind === 'hq_artillery' || step.kind === 'hq_missile';
      const hasTargetTile = Boolean(step.toTile || (step.toX != null && step.toY != null));
      const canExec = Boolean(
        step.kind === 'end_turn' ||
        step.kind === 'toggle_flir' ||
        step.kind === 'ew' ||
        step.kind === 'sigint' ||
        step.kind === 'drill' ||
        (isHqKind && hasTargetTile) ||
        (step.unitId && hasTargetTile)
      );
      execBtn.textContent = t(lang, 'coach.exec_short');
      execBtn.title = t(lang, 'coach.exec_tip');
      execBtn.classList.toggle('hidden', !canExec);
    }
    if (focusBtn) {
      if (step.kind === 'toggle_flir') {
        focusBtn.textContent = t(lang, 'coach.btn_enable_flir');
        focusBtn.classList.remove('hidden', 'btn-primary');
        focusBtn.classList.add('btn-amber', 'guide-pulse');
      } else {
        focusBtn.textContent = t(lang, 'coach.show_short');
        focusBtn.title = t(lang, 'coach.show_on_map');
        focusBtn.classList.remove('btn-amber', 'guide-pulse');
        focusBtn.classList.add('btn-primary');
        const isHqKind =
          step.kind === 'hq_satellite' || step.kind === 'hq_artillery' || step.kind === 'hq_missile';
        const hasFocusTarget = Boolean(step.unitId || step.toTile || (isHqKind && step.toX != null && step.toY != null));
        focusBtn.classList.toggle('hidden', !hasFocusTarget || step.kind === 'end_turn');
      }
    }

    banner?.classList.remove('hidden');

    if (step.highlightBtnId) {
      const targetBtn = this._el(step.highlightBtnId);
      if (targetBtn && !targetBtn.disabled) {
        targetBtn.classList.add('guide-pulse');
      }
    }
  }

  showIntelPopover(state, contact, screenX = null, screenY = null, uiState = {}) {
    const pop = this._el('intel-popover');
    if (!pop || !contact || !state) return;
    this._activeIntelContact = contact;
    const lang = state.lang || this.lang;

    const kindMap = {
      intel_salvo: { label: 'intel.salvo.label', source: 'intel.salvo.source' },
      intel_radio_tx: { label: 'intel.radio_tx.label', source: 'intel.radio_tx.source' },
      intel_hq: { label: 'intel.hq.label', source: 'intel.hq.source' },
      intel_armor: { label: 'intel.armor.label', source: 'intel.armor.source' },
      intel_radio: { label: 'intel.radio.label', source: 'intel.radio.source' }
    };
    const keys = kindMap[contact.kind] || kindMap.intel_salvo;
    const titleKey = contact.labelKey || keys.label;
    const srcKey = contact.sourceKey || keys.source;

    this._el('intel-pop-title').textContent = t(lang, titleKey);
    this._el('intel-pop-src').textContent = `${t(lang, srcKey)} • [${contact.x},${contact.y}]`;

    const canSat =
      typeof uiState.canUseHq === 'function'
        ? uiState.canUseHq('hq_satellite')
        : state.activeTeam === 'player' &&
          !state.over &&
          (state.hqSupport?.player?.hq_satellite?.charges || 0) > 0 &&
          (state.hqSupport?.player?.hq_satellite?.cooldownLeft || 0) === 0;
    const hasRecDrone = getAliveUnits(state, 'player').some((u) => {
      const d = getUnitType(u.typeId);
      const ab = d?.abilities || [];
      return (
        (ab.includes('recon_drone') || ab.includes('global_recon')) &&
        !u.acted &&
        getAvailableCombatAp(u) >= GAME_CONSTANTS.RECON_AP_COST &&
        (u.battery == null || u.battery > 0)
      );
    });
    const canRecon = state.activeTeam === 'player' && !state.over && (canSat || hasRecDrone);

    const reconBtn = this._el('intel-pop-recon-btn');
    if (reconBtn) {
      reconBtn.textContent = t(lang, canRecon ? 'intel.recon_btn' : 'intel.no_recon_assets');
      reconBtn.disabled = !canRecon;
    }

    if (typeof screenX === 'number' && typeof screenY === 'number') {
      const wrap = this._el('cv-wrap');
      const maxW = wrap ? wrap.clientWidth : 900;
      const maxH = wrap ? wrap.clientHeight : 600;
      const left = Math.max(12, Math.min(maxW - 260, screenX + 14));
      const top = Math.max(48, Math.min(maxH - 130, screenY - 24));
      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
    }

    pop.classList.remove('hidden');
  }

  hideIntelPopover() {
    this._activeIntelContact = null;
    this._el('intel-popover')?.classList.add('hidden');
  }

  _updateAudioButtons() {
    const mode = this.audioMode || (this.muted ? 'off' : 'all');
    const label = t(this.lang, this.muted ? 'hud.mute' : 'hud.unmute');
    for (const id of ['btn-mute', 'title-mute-btn']) {
      const b = this._el(id);
      if (b) {
        b.textContent = label;
        b.classList.toggle('active-danger', this.muted);
      }
    }
    this._syncHud6aSoundBtn(this.lang);
    const modeKey =
      mode === 'combat_only'
        ? 'hud.audio_mode_combat'
        : mode === 'off'
          ? 'hud.audio_mode_off'
          : 'hud.audio_mode_all';
    const modeLabel = t(this.lang, modeKey);
    for (const id of ['btn-audio-mode', 'btn-demo-audio-mode']) {
      const hb = this._el(id);
      if (hb) {
        hb.textContent = modeLabel;
        hb.dataset.audioMode = mode;
        hb.classList.toggle('audio-combat-only', mode === 'combat_only');
        hb.classList.toggle('audio-off', mode === 'off');
      }
    }
  }

  _renderInitiativeStrip(state, uiState = {}) {
    const strip = this._el('initiative-strip');
    if (!strip) return;
    if (!state || state.over || uiState.cinemaDemoActive) {
      strip.classList.add('hidden');
      return;
    }
    const model = computeInitiativeStripModel(state, uiState.tactState, uiState);
    if (!model.visible) {
      strip.classList.add('hidden');
      return;
    }
    const lang = state.lang || this.lang;
    const isPlayerTurn = state.activeTeam === 'player' && !uiState.aiRunning;
    strip.classList.remove('hidden');
    strip.dataset.tact = String(model.currentTact);
    strip.dataset.mode = model.mode;

    strip.innerHTML = '';
    const pipsWrap = document.createElement('div');
    pipsWrap.className = 'init-phase-pips';
    for (const st of model.steps) {
      const pip = document.createElement('button');
      pip.type = 'button';
      pip.className = `init-tact-pip status-${st.status}`;
      pip.id = `init-tact-${st.num}`;
      pip.dataset.tact = String(st.num);
      const stepLabel = t(lang, st.shortKey);
      pip.textContent = String(st.num);
      pip.title = st.totalCount > 0 ? `${stepLabel} (${st.readyCount}/${st.totalCount})` : stepLabel;
      pip.disabled = !isPlayerTurn;
      pip.addEventListener('click', () => {
        if (!isPlayerTurn) return;
        this.handlers.onUiClick?.();
        this.handlers.onInitiativeTactClick?.(st.num);
      });
      pipsWrap.appendChild(pip);
    }
    strip.appendChild(pipsWrap);

    if (isPlayerTurn && !uiState.autoBattleActive && model.currentTact <= 4) {
      const selUnit = getSelectedUnit(state);
      const selDef = selUnit ? getUnitType(selUnit.typeId) : null;
      const selZeroAp = Boolean(
        selUnit &&
        selUnit.alive &&
        selUnit.team === 'player' &&
        !selDef?.staticObj &&
        (selUnit.ap || 0) <= 0
      );
      const curStep = model.steps.find((st) => st.num === model.currentTact);
      const totalCombatReady = model.steps
        .filter((st) => st.num >= 1 && st.num <= 4)
        .reduce((acc, st) => acc + (st.readyCount || 0), 0);
      const shouldPulseNext = Boolean(
        selZeroAp ||
        (curStep && curStep.readyCount === 0) ||
        totalCombatReady === 0 ||
        (typeof uiState.readySquadCount === 'number' && uiState.readySquadCount === 0)
      );
      const nextBtn = document.createElement('button');
      nextBtn.type = 'button';
      nextBtn.id = 'initiative-next-tact-btn';
      nextBtn.className = `btn btn-xs init-next-tact-btn${shouldPulseNext ? ' end-turn-ready-pulse' : ''}`;
      nextBtn.textContent = totalCombatReady === 0 ? t(lang, 'hud.end_turn') : t(lang, 'tact.next_btn');
      nextBtn.dataset.pulse = shouldPulseNext ? '1' : '0';
      nextBtn.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.handlers.onAdvanceTact?.();
      });
      strip.appendChild(nextBtn);
    }
  }

  _renderHqStrip(state, uiState) {
    const lang = state.lang || this.lang;
    const hqAside = this._el('hq-strip');
    this._el('hq-title').textContent = t(lang, 'hq.title');
    const isPlayerTurn = state.activeTeam === 'player' && !state.over;
    if (hqAside) {
      hqAside.classList.remove('hidden', 'collapsed', 'hq-strip-dimmed');
    }
    const playerHq = (state.units || []).find((u) => u.team === 'player' && u.typeId === 'hq_bunker');
    const commsOnline =
      !playerHq ||
      (playerHq.alive && playerHq.hp >= Math.ceil((playerHq.maxHp || GAME_CONSTANTS.HQ_BUNKER_HP || 450) * (GAME_CONSTANTS.HQ_COMMS_THRESHOLD ?? 0.5)));

    // Block 2: HoMM3-style Field HQ "Castle" Turn Slot (1/1 -> 0/1) & Finite Supply Budget ("Золото штаба")
    // Step 6.1: Decoupled from Tact number — active from Turn 1 in ANY tact!
    const hommHq = getHommHqState(state);
    const slotPill = this._el('hq-slot-pill');
    if (slotPill) {
      if (!commsOnline) {
        slotPill.className = 'hq-slot-pill offline';
        slotPill.textContent = t(lang, 'homm.hq_slot_offline');
      } else if (hommHq.ordersLeft >= 1) {
        slotPill.className = 'hq-slot-pill ready';
        slotPill.textContent = t(lang, 'homm.hq_slot_ready', { cur: hommHq.ordersLeft, max: hommHq.maxOrdersPerTurn });
      } else {
        slotPill.className = 'hq-slot-pill spent';
        slotPill.textContent = t(lang, 'homm.hq_slot_spent', { cur: 0, max: hommHq.maxOrdersPerTurn });
      }
    }
    const bLbl = this._el('hq-budget-label');
    if (bLbl) bLbl.textContent = t(lang, 'homm.hq_budget_label');
    const perTurn = getHqSupplyPerTurn(state);
    const bVal = this._el('hq-budget-val');
    if (bVal) {
      bVal.textContent = perTurn > 0
        ? t(lang, 'homm.hq_budget_val_rate', { cur: hommHq.supplyPoints, max: hommHq.maxSupplyPoints, perTurn })
        : t(lang, 'homm.hq_budget_val', { cur: hommHq.supplyPoints, max: hommHq.maxSupplyPoints });
      bVal.title = perTurn > 0
        ? t(lang, 'homm.hq_budget_tip_rate', { perTurn })
        : t(lang, 'homm.hq_budget_tip');
    }
    const bFill = this._el('hq-budget-fill');
    if (bFill) {
      const bPct = Math.max(0, Math.min(100, Math.round((hommHq.supplyPoints / Math.max(1, hommHq.maxSupplyPoints)) * 100)));
      bFill.style.width = `${bPct}%`;
    }

    const HQ_HOTKEYS = {
      hq_satellite: '1',
      hq_artillery: '2',
      hq_missile: '3'
    };

    for (const def of Object.values(HQ_SUPPORT)) {
      const btn = this._el(`hq-btn-${def.id}`);
      if (!btn) continue;
      const slot = state.hqSupport?.player?.[def.id] || { charges: 0, cooldownLeft: 0 };
      const cost = getHqOrderCost(def.id);
      const armed = state.activeActionMode === def.actionMode;
      const executing = uiState?.executingHqId === def.id;
      const lowBudget = hommHq.supplyPoints < cost;
      const canUse =
        commsOnline &&
        hommHq.ordersLeft >= 1 &&
        !lowBudget &&
        (typeof uiState.canUseHq === 'function'
          ? uiState.canUseHq(def.id)
          : isPlayerTurn && slot.charges > 0 && slot.cooldownLeft === 0);

      let statusText = t(lang, 'hq.no_charges');
      let subColor = '';
      if (!commsOnline) {
        statusText = t(lang, 'hq.comms_disrupted');
        subColor = '#ff7676';
      } else if (slot.charges <= 0) {
        statusText = t(lang, 'hq.no_charges');
      } else if (slot.cooldownLeft > 0) {
        statusText = t(lang, 'hq.cooldown', { turns: slot.cooldownLeft });
      } else if (hommHq.ordersLeft < 1) {
        statusText = t(lang, 'homm.hq_wait_next_turn');
      } else if (lowBudget) {
        statusText = t(lang, 'homm.hq_low_budget', { cost, cur: hommHq.supplyPoints });
        subColor = '#fca5a5';
      } else {
        statusText = t(lang, 'hq.ready', { charges: slot.charges });
      }

      const isReady = Boolean(canUse && !armed && !executing && slot.charges > 0 && (slot.cooldownLeft || 0) === 0);
      const turn1SatCta = Boolean(
        (state.turn || 1) === 1 &&
        def.id === 'hq_satellite' &&
        isReady &&
        hommHq.ordersLeft >= 1 &&
        (slot.cooldownLeft || 0) === 0
      );
      const hk = HQ_HOTKEYS[def.id] || '';
      btn.disabled = !canUse && !armed;
      btn.classList.toggle('armed', armed);
      btn.classList.toggle('hq-executing', executing);
      btn.classList.toggle('hq-ready', isReady);
      btn.classList.toggle('hq-turn1-pulse', turn1SatCta);
      btn.classList.remove('hq-tact-locked');
      btn.dataset.hotkey = hk;
      btn.title = t(lang, `hq.${def.id}.tooltip`);
      const turn1BadgeHtml = turn1SatCta
        ? `<div class="hq-turn1-badge">${t(lang, 'hq.turn1_recon_badge')}</div>`
        : '';
      const nextBtnHtml = `
        ${turn1BadgeHtml}
        <div class="hq-btn-top">
          <span class="hq-btn-title-wrap">${hk ? `<kbd class="hq-hotkey-badge ${isReady ? 'ready' : ''}">${hk}</kbd>` : ''}<span class="hq-btn-name">${t(lang, def.nameKey)}</span></span>
          <span class="hq-cost-tag ${lowBudget ? 'insufficient' : ''}">${t(lang, 'homm.hq_cost_tag', { cost })}</span>
        </div>
        <div class="hq-btn-sub" style="${subColor ? `color:${subColor}` : ''}">${statusText}</div>
        <div class="hq-btn-desc">${t(lang, def.descKey)}</div>
      `;
      if (btn._lastHqHtml !== nextBtnHtml) {
        btn.innerHTML = nextBtnHtml;
        btn._lastHqHtml = nextBtnHtml;
      }
    }
  }

  _renderTileTelemetry(state, uiState) {
    const el = this._el('tile-telemetry');
    const legacyTileInfo = this._el('tile-info');
    if (legacyTileInfo) legacyTileInfo.classList.add('hidden');
    if (!el) return;
    this._hoverTileHintText = '';
    const hover = state.hoverTile;
    if (!hover || uiState?.cinemaDemoActive) {
      el.classList.add('hidden');
      return;
    }
    const tile = getTile(state, hover.x, hover.y);
    if (!tile) {
      el.classList.add('hidden');
      return;
    }

    const lang = state.lang || this.lang;
    const tDef = TERRAIN[tile.type] || TERRAIN.grass;
    const elev = getElevation(state, hover.x, hover.y);
    const fogged = state.fog?.player?.[hover.y]?.[hover.x] === 1;
    const rawUnit = getUnitAt(state, hover.x, hover.y);
    const unit =
      rawUnit &&
      rawUnit.alive &&
      visibleToPlayer(state,rawUnit)
        ? rawUnit
        : null;

    const bonusKeyMap = {
      trench: 'terrain.trench.bonus',
      crater: 'terrain.crater.bonus',
      ruins: 'terrain.ruins.bonus',
      building: 'terrain.building.bonus',
      urban_block: 'terrain.urban_block.bonus'
    };
    const bonusKey = tDef.bonusKey || bonusKeyMap[tile.type] || null;

    // Quietly update bottom #hint-text (preserving #hint-bar children!) with hovered terrain, cover & fire-zone count
    const covTxt = bonusKey ? t(lang, bonusKey) : t(lang, 'hud.cover', { pct: Math.round(tDef.cover * 100) });
    const fanCount = Array.isArray(uiState?.hoverIncomingFireFan) ? uiState.hoverIncomingFireFan.length : 0;
    const owCount = Array.isArray(uiState?.hoverOverwatchThreats) ? uiState.hoverOverwatchThreats.length : 0;
    const threatZoneCount = fanCount > 0 ? fanCount : owCount;
    const fireZonesHint = threatZoneCount > 0 && (uiState?.hoverReachableMove || uiState?.hoveredEnemy)
      ? ` • ${t(lang, 'hud.fire_zones_count', { count: threatZoneCount })}`
      : '';
    this._hoverTileHintText = `[${hover.x},${hover.y}] ${t(lang, tDef.nameKey)} • ${covTxt}${fireZonesHint} • ${t(lang, 'hud.hint_alt_tile')}`;
    const hintTextEl = this._el('hint-text');
    if (hintTextEl) {
      hintTextEl.textContent = this._hoverTileHintText;
    }

    // Hide giant black tile card in battle by default; reveal ONLY while holding Alt!
    if (!shouldShowTileInfoCard(uiState)) {
      el.classList.add('hidden');
      return;
    }
    let parts = [
      `<b>[${hover.x},${hover.y}]</b>`,
      `<span>${t(lang, tDef.nameKey)}</span>`,
      `<span>${t(lang, 'hud.height', { h: elev })}</span>`,
      bonusKey
        ? `<span class="tag tag-cyan">${t(lang, bonusKey)}</span>`
        : `<span>${t(lang, 'hud.cover', { pct: Math.round(tDef.cover * 100) })}</span>`
    ];
    let extraHtml = '';
    if (unit && unit.alive) {
      const uDef = getUnitType(unit.typeId);
      parts.push(`<b style="color:${unit.team === 'player' ? '#7ae280' : '#ff8c8c'}">${t(lang, uDef.nameKey)} (${unit.hp}/${unit.maxHp})</b>`);
      extraHtml = buildMatchupHtml(unit.typeId, lang, true);
    }
    const cacheAtHover = getPickupAt(state, hover.x, hover.y);
    if (cacheAtHover) {
      const cDef = PICKUP_TYPES[cacheAtHover.typeId] || PICKUP_TYPES.ammo_pallet;
      parts.push(`<span class="tag" style="border-color:${cDef.colorHex};color:${cDef.colorHex}">${t(lang, cDef.nameKey)} — ${t(lang, cDef.descKey)}</span>`);
    }
    if (uiState.hoverSafety) {
      const s = uiState.hoverSafety;
      if (s.truckLeashBroken) {
        parts.push(`<span class="tag tag-red">${t(lang, 'supply.truck_cut_hover', { max: s.truckLeashMax || 7 })}</span>`);
      } else if (s.outOfSupply) {
        parts.push(`<span class="tag tag-amber">${t(lang, 'supply.out_hover')}</span>`);
      }
      if (s.bogRisk || s.mudRisk) parts.push(`<span class="tag tag-amber">${t(lang, 'combat.mud_bog_risk')}</span>`);
      if (threatZoneCount > 0) {
        parts.push(`<span class="tag tag-red">${t(lang, 'hud.fire_zones_count', { count: threatZoneCount })}</span>`);
      }
      parts.push(`<span class="tag ${s.safe ? 'tag-green' : 'tag-red'}">${t(lang, s.safe ? 'combat.safe' : 'combat.danger')}</span>`);
    }
    el.innerHTML = `<div class="tt-main-line">${parts.join(' ')}</div>${extraHtml}`;
    el.classList.remove('hidden');
  }

  _buildDamageBlockHtml(u, lang, opts = {}) {
    const { isEnemyScan = false, incoming = null, canvasId = '' } = opts;
    const rec = damageTracker.getRecord(u);
    if (!rec) return '';
    const def = getUnitType(u.typeId);
    const catalog = getSectorCatalog(rec.archetype);
    const anyDamaged = rec.sectors.some((s) => s > NODE_INTACT);
    const breached = rec.sectors.filter((s) => s > NODE_INTACT).length;
    const titleStr = isEnemyScan
      ? `${t(lang, 'dmg.target_scan_title')} • ${def ? t(lang, def.nameKey) : u.typeId}`
      : t(lang, rec.archetype === 'vehicle' ? 'dmg.title_vehicle' : 'dmg.title_strongpoint');

    const rowsHtml = catalog
      .map((sec, idx) => {
        const st = rec.sectors[idx];
        const isInc = incoming && incoming.sectorIdx === idx;
        const secLabel =
          idx === 1 && rec.archetype === 'vehicle' && st > NODE_INTACT
            ? t(lang, rec.flankSide === 'left' ? 'dmg.sec.veh.flank_left' : 'dmg.sec.veh.flank_right')
            : t(lang, sec.nameKey);
        let cls = '';
        let badge = t(lang, 'dmg.state_intact');
        if (st === NODE_DESTROYED) {
          cls = 'destroyed';
          badge = `${t(lang, 'dmg.state_destroyed')} ✕`;
        } else if (st === NODE_DAMAGED) {
          cls = 'damaged';
          badge = t(lang, 'dmg.state_damaged');
        } else if (anyDamaged || isInc) {
          cls = 'alive-target';
          badge = isInc ? '◎' : t(lang, 'dmg.state_intact');
        }
        return `
          <div class="dmg-node-row ${cls}">
            <span>${idx + 1}. ${secLabel}</span>
            <span class="dmg-node-badge">${badge}</span>
          </div>`;
      })
      .join('');

    const hintHtml =
      isEnemyScan || anyDamaged
        ? `<div class="insp-dmg-hint">${
            incoming
              ? `${t(lang, 'dmg.next_impact', { sector: t(lang, incoming.nameKey) })} • `
              : ''
          }${damageTracker.getFinishHint(u, lang)}</div>`
        : '';

    return `
      <div class="insp-dmg-block ${isEnemyScan ? 'enemy-scan' : ''}">
        <div class="insp-dmg-head">
          <span>${titleStr}</span>
          <span>${breached}/4</span>
        </div>
        <div class="insp-dmg-body">
          <canvas class="insp-dmg-canvas" ${canvasId ? `id="${canvasId}"` : ''} width="74" height="64"></canvas>
          <div class="insp-dmg-nodes">${rowsHtml}</div>
        </div>
        ${hintHtml}
      </div>
    `;
  }

  _paintDamageCanvas(canvasEl, u, opts = {}) {
    if (!canvasEl || !u) return;
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, canvasEl.width, canvasEl.height);
    drawDamageSilhouetteDiagram(ctx, u, {
      x: 2,
      y: 2,
      w: canvasEl.width - 4,
      h: canvasEl.height - 4,
      highlightSectorIdx: opts.highlightSectorIdx ?? -1,
      showNumbers: true
    });
  }

  updateHoverInspector(state, uiState) {
    if (!state) return;
    this._renderInspector(state, uiState);
  }

  _renderCombatLog(state, uiState = {}) {
    const wrap = this._el('combat-log-wrap');
    if (!wrap) return;
    const lang = state.lang || this.lang;
    const entries = Array.isArray(uiState.combatLog) ? uiState.combatLog : [];

    const titleEl = this._el('combat-log-title');
    if (titleEl) titleEl.textContent = t(lang, 'log.title');
    const countEl = this._el('combat-log-count');
    if (countEl) countEl.textContent = String(entries.length);

    const replayBtn = this._el('btn-replay-strike');
    if (replayBtn) {
      replayBtn.textContent = t(lang, 'log.replay_btn');
      replayBtn.disabled = !uiState.hasLastStrike;
      replayBtn.setAttribute(
        'title',
        t(lang, uiState.hasLastStrike ? 'log.replay_btn' : 'log.replay_none')
      );
    }

    const listEl = this._el('combat-log-list');
    if (!listEl) return;
    const recent = entries.slice(-6).reverse();
    if (!recent.length) {
      listEl.innerHTML = `<li class="cl-empty">${t(lang, 'log.empty')}</li>`;
      return;
    }

    listEl.innerHTML = '';
    for (const ev of recent) {
      const li = document.createElement('li');
      li.className = `cl-item ${ev.kind || 'breach'}`;
      const resolvedParams = { ...(ev.params || {}) };
      if (resolvedParams.attackerKey) resolvedParams.attacker = t(lang, resolvedParams.attackerKey);
      if (resolvedParams.targetKey) resolvedParams.target = t(lang, resolvedParams.targetKey);
      if (resolvedParams.unitKey) resolvedParams.unit = t(lang, resolvedParams.unitKey);
      if (resolvedParams.detailKey) resolvedParams.detail = t(lang, resolvedParams.detailKey);
      else if (resolvedParams.badgeKey) resolvedParams.detail = t(lang, resolvedParams.badgeKey);
      if (resolvedParams.badgeKey) resolvedParams.badge = t(lang, resolvedParams.badgeKey);
      if (resolvedParams.dirKey) resolvedParams.dir = t(lang, resolvedParams.dirKey);
      const rawMsg = ev.key ? t(lang, ev.key, resolvedParams) : (ev.text || '');
      const msg = String(rawMsg)
        .replace(/\s*\(\{?(?:badge|detail|tag)\}?\)?\s*$/i, '')
        .replace(/\s*\{[a-zA-Z0-9_]+\}\s*/g, ' ')
        .trim();
      li.innerHTML = `
        <span class="cl-turn">${t(lang, 'log.turn_tag', { turn: ev.turn || 1 })}</span>
        <span>${msg}</span>
      `;
      li.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        if (ev.x != null && ev.y != null) {
          this.handlers.onFocusTile?.(ev.x, ev.y);
        }
      });
      listEl.appendChild(li);
    }
  }

  _renderInspector(state, uiState) {
    const lang = state.lang || this.lang;
    const titleEl = this._el('sb-insp-title');
    if (titleEl) {
      titleEl.textContent = t(lang, 'hud.unit_inspector');
      titleEl.classList.add('hidden');
    }
    const box = this._el('unit-inspector');
    const drawer = this._el('ttx-drawer');
    if (!box) return;
    const u = getSelectedUnit(state);

    if (!u || !u.alive) {
      this._ttxOpen = false;
      this._el('center-ability-bar')?.classList.add('hidden');
      drawer?.classList.add('hidden');
      box.innerHTML = `<div class="insp-empty-hint">${t(lang, 'hud.select_unit')}</div>`;
      return;
    }

    const def = getUnitType(u.typeId);
    if (!def) return;

    const statusDef = UNIT_STATUSES[u.status] || UNIT_STATUSES.combat_ready;
    const curTile = getTile(state, u.x, u.y);
    const terrainDef = curTile ? (TERRAIN[curTile.type] || TERRAIN.grass) : TERRAIN.grass;
    const coverPct = Math.round((terrainDef?.cover || 0) * 100);
    const apCur = Number.isInteger(u.ap) ? u.ap : Number((u.ap || 0).toFixed(1));
    const vetRec = (u.team === 'player' && !def.staticObj && uiState?.unitVeterancy?.get?.(u.uid)) || null;
    const vetRank = vetRec?.rank || 0;
    const vetXp = vetRec?.xp || 0;
    const apMax = (u.maxAp ?? def.ap ?? 0);
    const apShort = t(lang, 'homm.flask_walk');
    const hpShort = t(lang, 'hud6a.hp_unit');
    const apSummaryInsp = def.staticObj ? `${apCur}/${apMax} ${apShort}` : formatMoveCombat(lang, u);
    const miniParts = [`${hpShort} ${u.hp}/${u.maxHp}`, apSummaryInsp];
    if (u.maxAmmo != null && u.maxAmmo > 0) {
      miniParts.push(`${t(lang, 'homm.flask_mana')} ${u.ammo ?? 0}/${u.maxAmmo}`);
    } else if (u.maxBattery != null && u.maxBattery > 0) {
      miniParts.push(`${lang === 'en' ? 'BAT' : 'Заряд'} ${u.battery ?? 0}/${u.maxBattery}`);
    }
    const isForestStealthMini = Boolean(
      u.inForestStealth ||
      (curTile?.type === 'forest' && !curTile?.felledTrees && u.concealedFor?.[u.team === 'player' ? 'enemy' : 'player'] === true)
    );
    if (isForestStealthMini) {
      miniParts.push(t(lang, 'pill.forest_stealth'));
    }
    const killsCount = u.kills || 0;
    const isVeteran = Boolean(vetRank >= 1 || u.isVeteran || killsCount >= (GAME_CONSTANTS.VETERAN_KILL_THRESHOLD || 2));
    if (u.team === 'player' && !def.staticObj) {
      miniParts.push(t(lang, 'squad.kills_short', { count: killsCount }));
      if (vetXp > 0) miniParts.push(t(lang, 'vet.xp_short', { xp: vetXp }));
      const moraleVal = Number.isFinite(u.morale) ? u.morale : 100;
      const moraleKey = u.moraleState === 'broken' ? 'morale.broken' : u.moraleState === 'shaken' ? 'morale.shaken' : 'morale.steady';
      miniParts.push(`${t(lang, 'morale.short', { val: moraleVal })} (${t(lang, moraleKey)})`);
      if (u.critWounded) {
        miniParts.push(t(lang, 'pill.crit_wounded', { n: u.critWoundTurns || 1 }));
      } else if (u.bleeding) {
        miniParts.push(t(lang, 'pill.bleeding'));
      }
    }
    const csRaw = u.callsignKey
      ? ((u.callsignForceNum || u.callsignKey === 'callsign.diamond' || u.callsignNum >= 2)
          ? `${t(lang, u.callsignKey)}-${u.callsignNum || 1}`
          : t(lang, u.callsignKey))
      : '';
    const csQuoted = csRaw ? (lang === 'en' ? `"${csRaw}"` : `«${csRaw}»`) : '';
    const csHtml = csQuoted ? `<span class="insp-callsign" id="insp-squad-callsign">${csQuoted}</span> ` : '';
    const perkListKeys = [];
    if (vetRank >= 1) perkListKeys.push('vet.perk_resilience');
    if (vetRank >= 2) { perkListKeys.push('vet.perk_agility'); perkListKeys.push('vet.perk_stealth'); }
    if (vetRank >= 3) perkListKeys.push('vet.perk_guard');
    const vetRankTitle = t(lang, `vet.rank_${vetRank}`);
    const vetTipStr = perkListKeys.length > 0
      ? perkListKeys.map((pk) => t(lang, pk)).join(' · ')
      : t(lang, 'squad.veteran_bonus_tip', { kills: Math.max(killsCount, GAME_CONSTANTS.VETERAN_KILL_THRESHOLD || 2) });
    const vetRankCls = vetRank >= 3 ? 'rank-guard' : vetRank === 2 ? 'rank-veteran' : vetRank === 1 ? 'rank-seasoned' : '';
    const vetChevron = vetRank >= 3 ? t(lang, 'vet.badge_guard') : vetRank === 2 ? '★★' : '★';
    const vetBadgeHtml = vetRank >= 1
      ? ` <span class="insp-vet-badge ${vetRankCls}" id="insp-vet-rank-badge" title="${vetTipStr}">${vetChevron} ${vetRankTitle}</span>`
      : (isVeteran
          ? ` <span class="insp-vet-badge" title="${vetTipStr}">★ ${t(lang, 'squad.veteran_badge')}</span>`
          : '');

    box.innerHTML = `
      <div class="ttx-head-row">
        <canvas class="ttx-thumb" width="34" height="26"></canvas>
        <div class="ttx-unit-meta">
          <div class="ttx-unit-name">${csHtml}${t(lang, def.nameKey)}${vetBadgeHtml}</div>
          <div class="ttx-unit-mini">${miniParts.join(' · ')}</div>
        </div>
        <button type="button" class="btn-toggle-ttx${this._ttxOpen ? ' is-open' : ''}" id="btn-toggle-ttx" aria-expanded="${this._ttxOpen ? 'true' : 'false'}">${t(lang, 'hud.ttx_btn')}</button>
      </div>
      <div class="unit-actions hidden" id="unit-actions"></div>
      <div class="unit-actions-secondary hidden" id="unit-actions-secondary"></div>
    `;

    const thumb = box.querySelector('.ttx-thumb');
    if (thumb) drawUnitThumbnail(thumb, u.typeId, u.faction);

    const ttxBtn = box.querySelector('#btn-toggle-ttx');
    if (ttxBtn) {
      ttxBtn.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this._ttxOpen = !this._ttxOpen;
        this._renderInspector(this.lastState || state, this.lastUiState || uiState);
      });
    }

    if (drawer) {
      if (!this._ttxOpen) {
        drawer.classList.add('hidden');
      } else {
        const rangeStr = def.range > 0 ? `${def.minRange || 0}–${def.range}` : '—';
        const dmgStr = def.damage > 0 ? String(def.damage) : '—';
        const extraCell = u.maxAmmo != null && u.maxAmmo > 0
          ? `<div class="ttx-cell"><span>${t(lang, 'homm.flask_mana')}</span><strong>${u.ammo ?? 0}/${u.maxAmmo}</strong></div>`
          : (u.maxBattery != null && u.maxBattery > 0
              ? `<div class="ttx-cell"><span>${lang === 'en' ? 'Battery' : 'Заряд'}</span><strong>${u.battery ?? 0}/${u.maxBattery}</strong></div>`
              : `<div class="ttx-cell"><span>${t(lang, 'hud.status_label') !== 'hud.status_label' ? t(lang, 'hud.status_label') : (lang === 'en' ? 'Status' : 'Статус')}</span><strong style="color:${statusDef.color}">${t(lang, statusDef.nameKey)}</strong></div>`);
        const vetDrawerBanner = vetRank >= 1
          ? `<div class="ttx-vet-banner">${vetChevron} ${vetRankTitle} · ${t(lang, 'vet.xp_short', { xp: vetXp })}</div><div class="ttx-perk-list">${perkListKeys.map((pk) => `<span class="ttx-perk-chip">${t(lang, pk)}</span>`).join('')}</div>`
          : (isVeteran
              ? `<div class="ttx-vet-banner">★ ${t(lang, 'squad.veteran_badge')} · ${t(lang, 'squad.veteran_bonus_short')}</div>`
              : '');
        drawer.innerHTML = `
          <div class="ttx-drawer-title">
            <span>${csHtml}${t(lang, def.nameKey)}</span>
            <button type="button" class="btn btn-sm" id="btn-close-ttx" style="padding:1px 6px;font-size:11px">×</button>
          </div>
          ${vetDrawerBanner}
          <div class="ttx-grid">
            <div class="ttx-cell"><span>${hpShort}</span><strong>${u.hp}/${u.maxHp}</strong></div>
            <div class="ttx-cell"><span>${apShort}</span><strong>${def.staticObj ? `${apCur}/${apMax}` : formatMoveCombat(lang, u)}</strong></div>
            <div class="ttx-cell"><span>${t(lang, 'hud.stat_range_plain')}</span><strong>${rangeStr}</strong></div>
            <div class="ttx-cell"><span>${t(lang, 'hud.stat_dmg_plain')}</span><strong>${dmgStr}</strong></div>
            <div class="ttx-cell"><span>${t(lang, 'hud.ttx_cover')}</span><strong>${coverPct}%</strong></div>
            ${extraCell}
            <div class="ttx-cell"><span>${t(lang, 'squad.kills_label')}</span><strong>${killsCount}</strong></div>
            <div class="ttx-cell"><span>${t(lang, 'morale.label')}</span><strong style="color:${u.moraleState === 'broken' ? '#f87171' : u.moraleState === 'shaken' ? '#c8d2dc' : '#4ade80'}">${Number.isFinite(u.morale) ? u.morale : 100}%</strong></div>
          </div>
        `;
        drawer.classList.remove('hidden');
        drawer.querySelector('#btn-close-ttx')?.addEventListener('click', () => {
          this.handlers.onUiClick?.();
          this._ttxOpen = false;
          drawer.classList.add('hidden');
          ttxBtn?.classList.remove('is-open');
          ttxBtn?.setAttribute('aria-expanded', 'false');
        });
      }
    }

    const tactState = uiState?.tactState || null;
    const isStrictOtherTact = Boolean(
      u.team === 'player' &&
      !def.staticObj &&
      tactState?.enabled &&
      (u.typeId === 'supply_truck' || (tactState.mode === 'strict' && !canUnitActInTact(state, u, tactState)))
    );
    if (isStrictOtherTact) {
      this._el('center-ability-bar')?.classList.add('hidden');
      return;
    }

    this._renderUnitActions(state, u, def, uiState);
  }

  _renderUnitActions(state, u, def, uiState) {
    const wrap = this._el('unit-actions');
    const secWrap = this._el('unit-actions-secondary');
    const centerBar = this._el('center-ability-bar');
    if (!wrap) return;
    const lang = state.lang || this.lang;
    const isPlayerTurn = state.activeTeam === 'player' && !state.over && !uiState?.aiRunning && u.team === 'player';
    if (!isPlayerTurn) {
      wrap.classList.add('hidden');
      secWrap?.classList.add('hidden');
      if (centerBar) {
        centerBar.classList.add('hidden');
        centerBar.innerHTML = '';
      }
      return;
    }

    const actions = [];
    const secondaryActions = [];
    const ab = def.abilities || [];
    const curTile = getTile(state, u.x, u.y);
    const tType = curTile?.type;
    const discount = u.traits?.includes('sapper_expert')
      ? (VETERAN_TRAITS.sapper_expert?.engineerApDiscount || 1)
      : 0;
    const engCost = (base) => Math.max(1, base - discount);

    // First action on every mobile unit card: Hold Position -> Next Squad [Q] ONLY when ap > 0!
    if (!def.staticObj && (u.ap || 0) > 0) {
      const heldSet = uiState?.heldUnitIds;
      const isHeld = Boolean(
        heldSet instanceof Set ? heldSet.has(u.uid) : (Array.isArray(heldSet) && heldSet.includes(u.uid))
      );
      const isAirDrone = Boolean(
        def.chassis === 'air_low' ||
        def.chassis === 'air_high' ||
        u.typeId === 'rec' ||
        u.typeId === 'uav' ||
        u.typeId === 'fpv' ||
        u.typeId === 'fpv_fiber' ||
        u.typeId === 'bmb' ||
        u.typeId === 'aid'
      );
      const idleRecAct = previewIdleRecovery(u, state);
      const holdForecast = describeHoldRecoveryForecast(u, state, idleRecAct);
      const holdShortTxt = t(lang, holdForecast.shortKey, holdForecast.shortParams || {});
      const holdTooltipTxt = isAirDrone
        ? t(lang, 'recovery.drone_hold_sub')
        : t(lang, holdForecast.tooltipKey, holdForecast.tooltipParams || {});
      const unitTile = getTile(state, u.x, u.y);
      const inStaticCover = Boolean(
        !isAirDrone &&
        (unitTile?.type === 'building' ||
          unitTile?.type === 'ruins' ||
          unitTile?.type === 'bunker' ||
          unitTile?.type === 'trench')
      );
      const canEntrenchDefense = Boolean(
        !isAirDrone &&
        !def.staticObj &&
        u.typeId !== 'supply_truck' &&
        def.chassis !== 'naval'
      );
      const holdKey = !canEntrenchDefense
        ? (isHeld ? 'action.drone_hold_done' : 'action.drone_hold')
        : (inStaticCover ? 'cbar.in_cover_end_turn' : (isHeld ? 'action.hold_done' : 'action.hold_position'));
      const baseHoldLabel = t(lang, holdKey);
      actions.push({
        id: 'hold_position',
        labelKey: holdKey,
        labelText: isAirDrone ? baseHoldLabel : `${baseHoldLabel} (${holdShortTxt})`,
        tooltipText: `${baseHoldLabel} (${holdTooltipTxt})`,
        cls: isHeld ? 'btn-hold-done' : 'btn-hold-pos'
      });
    }

    // Free Turn: explicit FPV launch button + all valid unit actions without phase locks!
    if (u.typeId === 'fpv' || u.typeId === 'fpv_fiber') {
      const canLaunch =
        !u.acted &&
        getAvailableCombatAp(u) >= GAME_CONSTANTS.ATTACK_AP_COST &&
        (u.ammo == null || u.ammo > 0) &&
        (u.battery == null || u.battery > 0);
      actions.push({
        id: 'fpv_launch',
        labelText: t(lang, 'action.fpv_launch', {
          min: def.minRange || 1,
          max: def.range || 6,
          cur: u.ammo ?? 0,
          maxAmmo: u.maxAmmo ?? def.ammo ?? 3
        }),
        cls: 'btn-danger',
        disabled: !canLaunch
      });
    }
    if (ab.includes('jam_drones') && !u.ewActive && !u.acted && getAvailableCombatAp(u) >= GAME_CONSTANTS.EW_AP_COST && (u.battery == null || u.battery > 0)) {
      actions.push({ id: 'activate_ew', labelKey: 'action.activate_ew', cls: 'btn-cyan' });
    }
    if (ab.includes('sigint_scan') && !u.acted && getAvailableCombatAp(u) >= GAME_CONSTANTS.RECON_AP_COST) {
      actions.push({ id: 'sigint_scan', labelKey: 'action.sigint_scan', cls: 'btn-cyan' });
    }
    if ((ab.includes('recon_drone') || ab.includes('global_recon')) && !u.acted && getAvailableCombatAp(u) >= GAME_CONSTANTS.RECON_AP_COST && (u.battery == null || u.battery > 0)) {
      actions.push({ id: 'recon_scan', labelKey: 'action.recon_scan', cls: 'btn-cyan' });
    }
    if (u.typeId === 'mor' || u.typeId === 'inf' || u.typeId === 'ass') {
      const smRange = getSmokeRange(state, u);
      const smReady = canUseSmoke(state, u);
      const smCd = Math.max(0, Number(u.smokeCooldown) || 0);
      actions.push({
        id: 'smoke',
        labelText: smCd > 0
          ? t(lang, 'action.smoke_cd', { cd: smCd })
          : t(lang, 'action.smoke', { min: smRange?.minRange ?? 1, max: smRange?.maxRange ?? 2 }),
        cls: 'btn-cyan',
        disabled: !smReady && state.activeActionMode !== 'smoke'
      });
    }
    if (ab.includes('paradrop') && !u.moved && state.turn === 1 && getRemainingMoveApBudget(u) >= GAME_CONSTANTS.PARADROP_AP_COST) {
      actions.push({ id: 'paratroop', labelKey: 'action.paradrop', cls: 'btn-primary' });
    }
    if (ab.includes('resupply') && getAvailableCombatAp(u) >= GAME_CONSTANTS.RESUPPLY_AP_COST && (u.resupplyCharges ?? 1) > 0) {
      actions.push({ id: 'resupply', labelKey: 'action.resupply', cls: 'btn-olive' });
    }
    if ((def.chassis === 'foot' || def.chassis === 'uav_crew') && !def.staticObj && getAvailableCombatAp(u) >= 1) {
      const adjCarrier = state.units.some(
        (c) =>
          c.alive &&
          c.team === 'player' &&
          (c.typeId === 'apc' || c.typeId === 'hel') &&
          (c.cargoIds?.length || 0) < 2 &&
          Math.abs(c.x - u.x) + Math.abs(c.y - u.y) <= 1
      );
      if (adjCarrier) {
        actions.push({ id: 'embark', labelKey: 'action.embark', cls: 'btn-cyan' });
      }
    }
    if (Array.isArray(u.cargoIds) && u.cargoIds.length > 0) {
      actions.push({ id: 'disembark', labelKey: 'action.disembark', cls: 'btn-olive' });
    }
    if (ab.includes('build_trench') && (tType === 'grass' || tType === 'crater') && getAvailableCombatAp(u) >= engCost(GAME_CONSTANTS.BUILD_TRENCH_AP_COST)) {
      actions.push({ id: 'engineer_trench', labelKey: 'action.build_trench', cls: 'btn-olive' });
    }
    if (ab.includes('build_bunker') && (tType === 'grass' || tType === 'crater' || tType === 'trench') && getAvailableCombatAp(u) >= engCost(GAME_CONSTANTS.BUILD_BUNKER_AP_COST)) {
      actions.push({ id: 'engineer_bunker', labelKey: 'action.build_bunker', cls: 'btn-olive' });
    }
    if ((u.typeId === 'eng' || ab.includes('build_trench')) && getAvailableCombatAp(u) >= engCost(2)) {
      const hasAdjWater = [[0, -1], [0, 1], [-1, 0], [1, 0]].some(([dx, dy]) => getTile(state, u.x + dx, u.y + dy)?.type === 'water');
      if (hasAdjWater) {
        actions.push({ id: 'engineer_pontoon', labelKey: 'action.build_pontoon', cls: 'btn-cyan' });
      }
    }
    // Block 2 Anti-Grail: Place turn-burning `Окопаться / Муштра` into quiet lower utility row!
    if (
      !def.staticObj &&
      !def.oneShot &&
      def.chassis !== 'air_low' &&
      def.chassis !== 'air_high' &&
      def.chassis !== 'naval' &&
      !u.acted &&
      getAvailableCombatAp(u) >= 1
    ) {
      const armedConfirm = uiState?.antiGrailArmedUid === u.uid;
      secondaryActions.push({
        id: 'drill_entrench',
        labelKey: armedConfirm ? 'homm.antigrail_btn_confirm' : 'action.drill_entrench',
        cls: armedConfirm ? 'btn-antigrail-armed' : 'btn-drill-quiet'
      });
    }
    if (ab.includes('deploy_bunker') && !u.acted && (tType === 'grass' || tType === 'crater' || tType === 'trench' || tType === 'ruins')) {
      actions.push({ id: 'engineer_fort', labelKey: 'action.deploy_fort', cls: 'btn-olive' });
    }
    if (ab.includes('lay_mine') && getAvailableCombatAp(u) >= engCost(GAME_CONSTANTS.LAY_MINE_AP_COST)) {
      actions.push({ id: 'engineer_mine', labelKey: 'action.lay_mine', cls: 'btn-olive' });
    }
    if (ab.includes('clear_mine')) {
      let hasNearbyMine = false;
      for (const [dx, dy] of [[0, 0], [0, -1], [0, 1], [-1, 0], [1, 0]]) {
        const mt = getTile(state, u.x + dx, u.y + dy);
        if (
          mt &&
          mt.type === 'minefield' &&
          (mt.mineOwner === 'player' || (Array.isArray(mt.mineDetectedBy) && mt.mineDetectedBy.includes('player')))
        ) {
          hasNearbyMine = true;
          break;
        }
      }
      const canDisarm = hasNearbyMine && getAvailableCombatAp(u) >= engCost(GAME_CONSTANTS.DISARM_MINE_AP_COST);
      actions.push({
        id: 'engineer_disarm',
        labelKey: hasNearbyMine ? 'action.disarm_mine' : 'action.disarm_no_mines',
        cls: 'btn-cyan',
        disabled: !canDisarm
      });
    }
    if ((u.typeId === 'eng' || ab.includes('clear_mine') || ab.includes('build_bunker')) && getAvailableCombatAp(u) >= engCost(GAME_CONSTANTS.DISARM_MINE_AP_COST)) {
      const adjImmobilized = state.units.some(
        (a) => a.alive && a.team === 'player' && a.status === 'immobilized' && Math.abs(a.x - u.x) + Math.abs(a.y - u.y) <= 1
      );
      if (adjImmobilized) {
        actions.push({ id: 'repair', labelKey: 'action.repair', cls: 'btn-cyan' });
      }
    }

    // Keep sidebar action containers hidden in compact right-panel mode (all live combat actions live in #center-ability-bar)
    if (wrap) wrap.classList.add('hidden');
    if (secWrap) secWrap.classList.add('hidden');

    // Bottom-center Command & Ability Bar (strictly hidden whenever isSpectatorAutoBattle OR isDemoMode === true!)
    if (centerBar) {
      const isTraining = this._isTrainingScenario(state);
      const isHiddenMode = Boolean(uiState?.isSpectatorAutoBattle || uiState?.autoBattleActive || uiState?.isDemoMode || uiState?.cinemaDemoActive);
      const specs = isHiddenMode ? [] : [...buildCenterAbilityBarSpecs(state, u, uiState)];
      const conveyor5Active = Boolean(uiState?.tactState?.enabled && uiState.tactState.mode !== 'free');
      const readySquadCount = typeof uiState?.readySquadCount === 'number'
        ? uiState.readySquadCount
        : getAliveUnits(state, 'player').filter((pu) => {
            const pDef = getUnitType(pu.typeId);
            return pDef && !pDef.staticObj && pu.embarkedInId == null && (pu.ap || 0) >= 1 && !uiState?.heldUnitIds?.has?.(pu.uid);
          }).length;
      const cleanupSquadCount = typeof uiState?.cleanupSquadCount === 'number'
        ? uiState.cleanupSquadCount
        : 0;
      const totalQueueCount = readySquadCount > 0 ? readySquadCount : cleanupSquadCount;
      const hasInteractiveBtn = specs.some((sp) => !sp.disabled && !sp.isStatusOnly);
      if ((!specs.length && (conveyor5Active || totalQueueCount <= 0)) || ((u.ap || 0) <= 0 && !hasInteractiveBtn && (conveyor5Active || totalQueueCount <= 0)) || isHiddenMode) {
        centerBar.classList.add('hidden');
        if (isHiddenMode) centerBar.innerHTML = '';
      } else {
        centerBar.classList.remove('hidden');
        centerBar.innerHTML = '';

        // RC3.4: Remove non-clickable green role plaque ("Занятие домов и ближний бой") completely.
        // Render clean status strip with visual AP segments, ammo/battery counter, and unit name!
        const promptKey = getUnitActionPromptKey(state, u);
        if (promptKey) {
          const promptEl = document.createElement('div');
          promptEl.id = 'cbar-action-prompt';
          promptEl.className = 'cbar-action-prompt';
          const isHqPrompt = promptKey.startsWith('cbar.prompt.hq_');
          const hintText = t(lang, promptKey);
          if (isHqPrompt) {
            promptEl.textContent = hintText;
          } else {
            const unitName = t(lang, def.nameKey);
            const apCur = Number.isInteger(u.ap) ? u.ap : Number((u.ap || 0).toFixed(1));
            const apMax = Math.max(1, u.maxAp ?? def.ap ?? 4);
            const apFilled = Math.min(apMax, Math.max(0, Math.floor(u.ap || 0)));
            const apLbl = t(lang, 'homm.flask_walk');

            const nameSpan = document.createElement('span');
            nameSpan.className = 'cbar-prompt-unit';
            nameSpan.textContent = unitName;
            promptEl.append(nameSpan, document.createTextNode(' '));

            const apGroup = document.createElement('span');
            apGroup.className = 'cbar-stat-pill cbar-stat-ap';
            const segsWrap = document.createElement('span');
            segsWrap.className = 'cbar-ap-segs';
            segsWrap.setAttribute('aria-hidden', 'true');
            const segCount = Math.min(6, apMax);
            for (let si = 0; si < segCount; si++) {
              const seg = document.createElement('i');
              seg.className = si < apFilled ? 'ap-seg filled' : 'ap-seg';
              segsWrap.appendChild(seg);
            }
            const apTxt = document.createElement('span');
            apTxt.className = 'cbar-stat-txt';
            apTxt.textContent = `${apCur}/${apMax} ${apLbl}`;
            apGroup.append(segsWrap, apTxt);
            promptEl.append(apGroup, document.createTextNode(' '));

            if (u.maxAmmo != null && u.maxAmmo > 0) {
              const ammoSpan = document.createElement('span');
              ammoSpan.className = `cbar-stat-pill cbar-stat-ammo${(u.ammo || 0) <= 1 ? ' is-low' : ''}`;
              ammoSpan.textContent = `${t(lang, 'homm.flask_mana')} ${u.ammo ?? 0}/${u.maxAmmo}`;
              promptEl.appendChild(ammoSpan);
            } else if (u.maxBattery != null && u.maxBattery > 0) {
              const batShort = lang === 'en' ? 'BAT' : 'Заряд';
              const batSpan = document.createElement('span');
              batSpan.className = `cbar-stat-pill cbar-stat-bat${(u.battery || 0) <= 1 ? ' is-low' : ''}`;
              batSpan.textContent = `${batShort} ${u.battery ?? 0}/${u.maxBattery}`;
              promptEl.appendChild(batSpan);
            }
            const curUnitTile = getTile(state, u.x, u.y);
            const isInForestStealth = Boolean(
              u.inForestStealth ||
              (curUnitTile?.type === 'forest' && !curUnitTile?.felledTrees && u.concealedFor?.enemy === true)
            );
            if (isInForestStealth) {
              const stealthSpan = document.createElement('span');
              stealthSpan.id = 'cbar-stealth-pill';
              stealthSpan.className = 'cbar-stat-pill cbar-stat-stealth';
              stealthSpan.textContent = t(lang, 'cbar.forest_stealth');
              promptEl.append(document.createTextNode(' '), stealthSpan);
            }
            if (u.critWounded) {
              const cwSpan = document.createElement('span');
              cwSpan.id = 'cbar-crit-wound-pill';
              cwSpan.className = 'cbar-stat-pill is-low';
              cwSpan.textContent = t(lang, 'pill.crit_wounded', { n: u.critWoundTurns || 1 });
              promptEl.append(document.createTextNode(' '), cwSpan);
            } else if (u.bleeding) {
              const blSpan = document.createElement('span');
              blSpan.id = 'cbar-bleed-pill';
              blSpan.className = 'cbar-stat-pill is-low';
              blSpan.textContent = t(lang, 'pill.bleeding');
              promptEl.append(document.createTextNode(' '), blSpan);
            }
            if (u.moraleState === 'broken' || u.moraleState === 'shaken') {
              const mSpan = document.createElement('span');
              mSpan.id = 'cbar-morale-pill';
              mSpan.className = `cbar-stat-pill${u.moraleState === 'broken' ? ' is-low' : ''}`;
              mSpan.textContent = t(lang, 'morale.short', { val: Number.isFinite(u.morale) ? u.morale : 100 });
              promptEl.append(document.createTextNode(' '), mSpan);
            }
            if (isTraining) {
              const sepSpan = document.createElement('span');
              sepSpan.className = 'cbar-prompt-sep';
              sepSpan.textContent = ' — ';
              const hintSpan = document.createElement('span');
              hintSpan.className = 'cbar-prompt-hint';
              hintSpan.textContent = hintText;
              promptEl.append(sepSpan, hintSpan);
            }
          }
          centerBar.appendChild(promptEl);
        }

        // Post-salvo calm reminder strictly in Training mode
        if (isTraining && isFireSupportCrew(u) && u.acted && (u.ap || 0) >= 1) {
          const hint = document.createElement('div');
          hint.className = 'cbar-post-salvo-hint';
          hint.id = 'cbar-post-salvo-hint';
          hint.textContent = t(lang, 'cbar.post_salvo_hint');
          centerBar.appendChild(hint);
        }

        // Assault weapon & tactical actions moved to PUBG-style vertical right-edge dock (`#assault-weapon-dock`)
        const btnRow = document.createElement('div');
        btnRow.className = 'cbar-btn-row';
        for (const sp of specs) {
          if (sp.isStatusOnly) {
            const pill = document.createElement('div');
            pill.id = `cbar-action-${sp.id}`;
            pill.className = `cbar-status-pill ${sp.cls || ''}`;
            const subTxt = sp.reasonKey ? t(lang, sp.reasonKey, sp.reasonParams || {}) : '';
            pill.innerHTML = `
              <span class="cbar-main">
                <span class="cbar-lbl">${t(lang, sp.labelKey)}</span>
              </span>
              ${subTxt ? `<span class="cbar-sub">${subTxt}</span>` : ''}`;
            btnRow.appendChild(pill);
            continue;
          }

          const btn = document.createElement('button');
          btn.type = 'button';
          btn.id = `cbar-action-${sp.id}`;
          btn.className = `cbar-btn ${sp.cls || ''}${sp.active ? ' active-toggle' : ''}${sp.disabled ? ' cbar-disabled' : ''}`;
          btn.disabled = Boolean(sp.disabled);

          const costBadge = sp.hotkeyBadge
            ? sp.hotkeyBadge
            : sp.allAp
              ? t(lang, 'cbar.ap_all')
              : (sp.apCost > 0 ? (sp.apCost === 1 ? t(lang, 'cbar.ap_step_one') : t(lang, 'cbar.ap_steps', { n: sp.apCost })) : '');

          let subHtml = '';
          if (sp.shortfall) {
            const subKey = sp.shortfall.need === 1 ? 'cbar.need_step_one' : 'cbar.need_steps';
            subHtml = `<span class="cbar-sub">${t(lang, subKey, sp.shortfall)}</span>`;
          } else if (sp.reasonKey) {
            const recCls = sp.isRecoveryHint ? ' cbar-sub-recovery' : '';
            const rawSub = t(lang, sp.reasonKey, sp.reasonParams || {});
            subHtml = `<span class="cbar-sub${recCls}">${sp.isHoldBtn ? `(${rawSub})` : rawSub}</span>`;
          }

          const resolvedLbl = sp.labelText || t(lang, sp.labelKey, sp.labelParams || {});
          if (sp.tooltipKey) {
            const tipSub = t(lang, sp.tooltipKey, sp.tooltipParams || {});
            btn.title = costBadge ? `${resolvedLbl} [${costBadge}] — ${tipSub}` : `${resolvedLbl} — ${tipSub}`;
          }

          btn.innerHTML = `
            <span class="cbar-main">
              <span class="cbar-lbl">${resolvedLbl}</span>
              ${costBadge ? `<span class="cbar-cost">[${costBadge}]</span>` : ''}
            </span>${subHtml}`;

          btn.addEventListener('click', () => {
            if (sp.disabled || state.activeTeam !== 'player' || state.over || uiState?.aiRunning) return;
            this.handlers.onUiClick?.();
            this.handlers.onUnitAction?.(sp.id);
          });
          btnRow.appendChild(btn);
        }

        // Step 6.1: Keep a visible, clickable Next Squad [Tab] button in Free mode and Bakhmut Polygon Overview!
        if (!conveyor5Active || state.scenarioId === 'bakhmut_polygon') {
          const nextBtn = document.createElement('button');
          nextBtn.type = 'button';
          nextBtn.id = 'cbar-next-squad';
          const liveMobileReady = getAliveUnits(state, 'player').filter((pu) => {
            const pDef = getUnitType(pu.typeId);
            return pDef && !pDef.staticObj && !pu.critWounded && pu.embarkedInId == null && (pu.ap || 0) > 0;
          }).length;
          const effReadyCount = liveMobileReady === 0 ? 0 : Math.max(readySquadCount, liveMobileReady);
          const isCleanupMode = effReadyCount <= 0 && cleanupSquadCount > 0 && liveMobileReady > 0;
          const canCycle = liveMobileReady > 0;
          nextBtn.className = `cbar-btn cbar-btn-next-squad${isCleanupMode ? ' cbar-btn-cleanup' : ''}${!canCycle ? ' cbar-disabled is-disabled' : ''}`;
          nextBtn.disabled = !canCycle;
          const nextLbl = isCleanupMode
            ? t(lang, 'cbar.cleanup_squad', { n: cleanupSquadCount })
            : t(lang, 'cbar.next_squad', { n: effReadyCount });
          nextBtn.innerHTML = `<span class="cbar-main"><span class="cbar-lbl">${nextLbl}</span></span>`;
          nextBtn.addEventListener('click', () => {
            if (nextBtn.disabled || state.activeTeam !== 'player' || state.over || uiState?.aiRunning) return;
            this.handlers.onUiClick?.();
            this.handlers.onCycleActiveUnit?.();
          });
          btnRow.appendChild(nextBtn);
        }

        centerBar.appendChild(btnRow);
      }
    }
  }

  _renderRosters(state, uiState = {}) {
    const lang = state.lang || this.lang;
    const isTraining = this._isTrainingScenario(state);
    const playerUnits = state.units.filter((u) => u.team === 'player');
    const enemyUnits = state.units.filter((u) => u.team === 'enemy');
    const aliveP = playerUnits.filter((u) => u.alive);
    const aliveE = enemyUnits.filter((u) => u.alive);
    const guideUid =
      isTraining && uiState.guideEnabled !== false && state.activeTeam === 'player' && !state.over
        ? uiState.guideStep?.unitId
        : null;

    this._el('sb-player-title').textContent = t(lang, 'hud.player_army');
    this._el('sb-player-count').textContent = String(aliveP.length);
    this._el('sb-enemy-title').textContent = t(lang, 'hud.enemy_army');
    const colApEl = this._el('roster-col-ap');
    if (colApEl) colApEl.textContent = t(lang, 'roster.col_ap');

    const pList = this._el('player-roster');
    pList.innerHTML = '';
    // RC4.0: Sort combat units first, move Supply Truck to the very bottom of alive player forces, dead at the bottom
    const orderedPlayer = [
      ...playerUnits.filter((u) => u.alive && u.typeId !== 'supply_truck'),
      ...playerUnits.filter((u) => u.alive && u.typeId === 'supply_truck'),
      ...playerUnits.filter((u) => !u.alive)
    ];
    let selectedRowEl = null;
    for (const u of orderedPlayer) {
      const def = getUnitType(u.typeId);
      if (!def) continue;
      const isRec = guideUid != null && u.uid === guideUid && u.alive;
      const apCur = Math.max(0, Number.isInteger(u.ap) ? u.ap : Number((u.ap || 0).toFixed(1)));
      const apMax = u.maxAp ?? def.ap ?? 0;
      const isSupplyAuto = u.alive && u.typeId === 'supply_truck';
      const isZeroAp = u.alive && !def.staticObj && !isSupplyAuto && apCur <= 0;
      const isSelectedRow = u.uid === state.selectedUnitId;
      const row = document.createElement('div');
      row.dataset.uid = String(u.uid);
      row.className =
        'roster-row' +
        (isSelectedRow ? ' sel' : '') +
        (isRec ? ' guide-rec' : '') +
        (isZeroAp ? ' ap-zero' : '') +
        (isSupplyAuto ? ' roster-auto-row' : '') +
        (u.alive ? '' : ' dead');
      if (isSelectedRow) selectedRowEl = row;
      const hpPct = Math.max(0, Math.round((u.hp / Math.max(1, u.maxHp)) * 100));
      const hpColor = hpPct > 60 ? '#4caf50' : hpPct > 30 ? '#c8d2dc' : '#cf4a4a';
      const dotColor = u.team === 'player' && state.playerFaction === 'red' ? '#ef4444' : '#3b82f6';
      const isEmbarked = u.embarkedInId != null;
      const csRaw = u.callsignKey
        ? (u.callsignNum >= 2 ? `${t(lang, u.callsignKey)}-${u.callsignNum}` : t(lang, u.callsignKey))
        : '';
      const csQuoted = csRaw ? (lang === 'en' ? `"${csRaw}"` : `«${csRaw}»`) : '';
      const csSpan = csQuoted ? `<span class="roster-callsign">${csQuoted}</span> ` : '';
      const killsCount = u.kills || 0;
      const isVet = Boolean(u.isVeteran || killsCount >= (GAME_CONSTANTS.VETERAN_KILL_THRESHOLD || 2));
      const vetPill = isVet
        ? `<span class="roster-vet-badge" title="${t(lang, 'squad.veteran_bonus_tip', { kills: Math.max(killsCount, GAME_CONSTANTS.VETERAN_KILL_THRESHOLD || 2) })}">★${t(lang, 'squad.veteran_short')}</span>`
        : '';
      const killsPill = killsCount > 0
        ? `<span class="roster-kills-badge" title="${t(lang, 'squad.kills_short', { count: killsCount })}">×${killsCount}</span>`
        : '';
      const apBadge = def.staticObj
        ? ''
        : isSupplyAuto
          ? `<span class="roster-ap-pill roster-auto-pill" title="${t(lang, 'roster.auto_supply_badge')}">${t(lang, 'roster.auto_supply_badge')}</span>`
          : `<span class="roster-ap-pill${apCur <= 0 ? ' zero' : ''}" title="${t(lang, 'homm.flask_walk')}: ${apCur}/${apMax}">${apCur}/${apMax}</span>`;
      if (!u.alive) {
        row.innerHTML = `
          <span class="roster-dot-lost" aria-hidden="true">✕</span>
          <span class="roster-name roster-lost-name">${csSpan}${t(lang, def.nameKey)}</span>
          <span class="roster-lost-badge" title="${t(lang, 'hud.unit_lost_badge')}">✕ ${t(lang, 'hud.unit_lost_badge')}</span>
        `;
      } else {
        row.innerHTML = `
          <span class="roster-dot" style="background:${dotColor}"></span>
          <span class="roster-name">${isRec ? '★ ' : ''}${csSpan}${t(lang, def.nameKey)}${isEmbarked ? (lang === 'en' ? ' [APC]' : ' [БТР]') : ''}</span>
          ${vetPill}${killsPill}
          <div class="roster-hp" title="${t(lang, 'hud6a.hp_unit')} ${u.hp}/${u.maxHp}"><div class="roster-hp-fill" style="width:${hpPct}%;background:${hpColor}"></div></div>
          ${apBadge}
        `;
      }
      if (u.alive) {
        row.addEventListener('click', () => {
          const isUavRow = u.typeId === 'fpv_fiber' || u.typeId === 'fpv' || u.typeId === 'rec' || u.typeId === 'uav';
          this.handlers.onUiClick?.({ softUav: isUavRow });
          this.handlers.onCenterTile?.(u.x, u.y);
          this.handlers.onSelectUnit?.(isEmbarked ? u.embarkedInId : u.uid, { forceCenter: true });
        });
      }
      pList.appendChild(row);
    }
    if (selectedRowEl && state.selectedUnitId != null && state.selectedUnitId !== this._lastScrolledRosterUid) {
      this._lastScrolledRosterUid = state.selectedUnitId;
      try {
        selectedRowEl.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      } catch (_) {
        try { selectedRowEl.scrollIntoView(false); } catch (__) {}
      }
    } else if (state.selectedUnitId == null) {
      this._lastScrolledRosterUid = null;
    }

    const eList = this._el('enemy-roster');
    eList.innerHTML = '';
    let spottedCount = 0;
    for (const u of aliveE) {
      if (u.embarkedInId != null) continue;
      const fogged = !visibleToPlayer(state,u);
      if (fogged) continue;
      const def = getUnitType(u.typeId);
      if (!def) continue;
      spottedCount++;
      const row = document.createElement('div');
      row.className = 'roster-row';
      const hpPct = Math.max(0, Math.round((u.hp / Math.max(1, u.maxHp)) * 100));
      const hpColor = hpPct > 60 ? '#4caf50' : hpPct > 30 ? '#c8d2dc' : '#cf4a4a';
      const dotColor = state.aiFaction === 'blue' ? '#3b82f6' : '#ef4444';
      const isSup = u.status === 'suppressed' || u.status === 'concussed' || u.suppressed;
      const eTile = getTile(state, u.x, u.y);
      const inCover = Boolean(eTile && (TERRAIN[eTile.type]?.cover || 0) >= 0.25);
      const statusTxt = isSup
        ? t(lang, 'pill.suppressed_no_ow')
        : (inCover ? t(lang, 'pill.in_cover') : `${u.hp}/${u.maxHp}`);
      row.innerHTML = `
        <span class="roster-dot" style="background:${dotColor}"></span>
        <span class="roster-name">${t(lang, def.nameKey)}</span>
        <div class="roster-hp" title="${t(lang, 'hud6a.hp_unit')} ${u.hp}/${u.maxHp}"><div class="roster-hp-fill" style="width:${hpPct}%;background:${hpColor}"></div></div>
        <span class="roster-enemy-status${isSup ? ' status-suppressed' : ''}">${statusTxt}</span>
      `;
      row.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.handlers.onCenterTile?.(u.x, u.y);
      });
      eList.appendChild(row);
    }

    this._el('sb-enemy-count').textContent = String(spottedCount);
    if (spottedCount === 0) {
      const emptyRow = document.createElement('div');
      emptyRow.className = 'roster-empty-zero';
      emptyRow.textContent = t(lang, 'hud.enemy_spotted_zero');
      eList.appendChild(emptyRow);
    }
  }

  _renderAdvisorAndHint(state, uiState) {
    // RC4.3: Remove right-sidebar text wall "ТАКТИЧЕСКАЯ ПОДСКАЗКА / ЧТО ДЕЛАТЬ СЕЙЧАС" in tutorials & battles.
    const advSec = this._el('sb-advisor-sec');
    const hintBar = this._el('hint-bar');
    if (advSec) advSec.classList.add('hidden');
    if (hintBar) hintBar.classList.add('hidden');
  }

  // ── Overlays: Turn Announcement, Combat Preview, Turn Summary, Tutorial, Game Over ──

  announcePhase(state) {
    const pa = this._el('phase-announce');
    if (!pa || !state) return;
    // Never show turn banner during Cinema Demo / Battle Chronicle
    if (
      document.body?.classList?.contains('cinema-demo-mode') ||
      this._el('game-screen')?.classList?.contains('cinema-demo-mode')
    ) {
      pa.classList.remove('vis');
      return;
    }
    const lang = state.lang || this.lang;
    const visualTod = this._resolveVisualTimeOfDay(state);
    const tDef = TIME_OF_DAY[visualTod] || TIME_OF_DAY.day;
    this._el('pa-title').textContent = `${t(lang, 'hud.turn', { turn: state.turn })} • ${t(lang, tDef.nameKey).toUpperCase()}`;
    const subEl = this._el('pa-sub');
    if (subEl) subEl.textContent = '';
    pa.classList.add('vis');
    clearTimeout(this._announceTimer);
    this._announceTimer = setTimeout(() => pa.classList.remove('vis'), 1500);
  }

  showCombatPreview(state, attacker, defender, preview) {
    const lang = state.lang || this.lang;
    const aDef = getUnitType(attacker.typeId);
    const dDef = getUnitType(defender.typeId);

    this._el('cp-title').textContent = t(lang, 'combat.preview_title');
    this._el('cp-att-name').textContent = t(lang, aDef.nameKey);
    this._el('cp-def-name').textContent = t(lang, dDef.nameKey);

    drawUnitThumbnail(this._el('cp-att-canvas'), attacker.typeId, attacker.faction);
    drawUnitThumbnail(this._el('cp-def-canvas'), defender.typeId, defender.faction);

    const dmgRange =
      preview.minDamage !== undefined && preview.maxDamage !== undefined
        ? `${preview.expectedDamage} (${preview.minDamage}-${preview.maxDamage})`
        : `${preview.expectedDamage}`;

    const rows = [
      `<div>${t(lang, 'combat.damage', { dmg: dmgRange })}</div>`,
      `<div>${t(lang, 'combat.hit_chance', { pct: Math.round((preview.hitChance ?? 0.9) * 100) })}</div>`,
      `<div>${t(lang, 'combat.cover_info', { pct: preview.coverPct ?? 0 })}</div>`
    ];
    if ((preview.counterMult ?? 1) > 1.05) {
      rows.push(`<div style="color:var(--amber)">${t(lang, 'combat.armor_bonus', { mult: preview.counterMult.toFixed(2) })}</div>`);
    }
    if ((preview.heightBonus ?? 0) > 0) {
      rows.push(`<div style="color:var(--green)">${t(lang, 'combat.height_bonus', { pct: Math.round(preview.heightBonus * 100) })}</div>`);
    }
    if (defender.spotted) {
      rows.push(`<div style="color:var(--cyan)">${t(lang, 'combat.spotted_bonus')}</div>`);
    }
    if (state.timeOfDay === 'night' && aDef?.isNightBomber) {
      rows.push(`<div style="color:var(--amber)">${t(lang, 'combat.night_bomber')}</div>`);
    } else if (state.timeOfDay === 'night' && unitHasThermal(attacker)) {
      rows.push(`<div style="color:var(--cyan)">${t(lang, 'combat.night_thermal')}</div>`);
    }
    if (preview.k9Warning) {
      rows.push(`<div style="color:var(--amber)">${t(lang, 'combat.k9_warning')}</div>`);
    }
    if (preview.penetration) {
      rows.push(`<div style="color:var(--amber)">${t(lang, preview.penetration.noteKey || 'combat.pen_barricade', { pct: preview.penetration.penaltyPct })}</div>`);
    }
    if (preview.crossfire) {
      rows.push(`<div style="color:#c8d2dc">${t(lang, preview.crossfire.noteKey || 'combat.crossfire_bonus', { pct: preview.crossfire.bonusPct })}</div>`);
    }
    const incomingVec = damageTracker.previewIncomingSector(attacker, defender);
    const finishHint = damageTracker.getFinishHint(defender, lang);
    rows.push(`
      <div class="cp-dmg-strip">
        <canvas class="insp-dmg-canvas" id="cp-dmg-canvas" width="74" height="64"></canvas>
        <div class="cp-dmg-info">
          <div class="cp-dmg-vec">${incomingVec ? t(lang, 'dmg.next_impact', { sector: t(lang, incomingVec.nameKey) }) : ''}</div>
          <div>${finishHint}</div>
        </div>
      </div>
    `);
    this._el('cp-details').innerHTML = rows.join('');
    const cpDmgCv = this._el('cp-details').querySelector('#cp-dmg-canvas');
    if (cpDmgCv) {
      this._paintDamageCanvas(cpDmgCv, defender, {
        highlightSectorIdx: incomingVec?.sectorIdx ?? -1
      });
    }

    const warnEl = this._el('cp-warn');
    if (preview.jammed) {
      warnEl.textContent = preview.jamReasonKey ? t(lang, preview.jamReasonKey) : t(lang, 'combat.jammed_warning');
      warnEl.classList.remove('hidden');
    } else if (preview.hqIntercepted) {
      warnEl.textContent = t(lang, 'combat.hq_intercept_warn');
      warnEl.classList.remove('hidden');
    } else if ((preview.trenchEwJamChance || 0) > 0) {
      warnEl.textContent = t(lang, 'combat.trench_ew_risk', { pct: Math.round(preview.trenchEwJamChance * 100) });
      warnEl.classList.remove('hidden');
    } else {
      warnEl.classList.add('hidden');
    }

    const verdictEl = this._el('cp-verdict');
    if (preview.jammed) {
      verdictEl.textContent = t(lang, 'hud.jammed');
      verdictEl.style.color = '#ff7676';
    } else if (preview.isLethal || preview.expectedDamage >= defender.hp) {
      verdictEl.textContent = t(lang, 'combat.result_kill');
      verdictEl.style.color = '#ff5252';
    } else if (preview.expectedDamage >= defender.hp * 0.5) {
      verdictEl.textContent = t(lang, 'combat.result_heavy');
      verdictEl.style.color = '#c8d2dc';
    } else {
      verdictEl.textContent = t(lang, 'combat.result_partial');
      verdictEl.style.color = '#8496a8';
    }

    this._el('cp-cancel-btn').textContent = t(lang, 'app.cancel');
    this._el('cp-attack-btn').textContent = t(lang, 'combat.attack_btn');
    this._el('combat-preview').classList.remove('hidden');
  }

  showHqRadioDispatch(text, source = 'hq') {
    const box = this._el('hq-radio-dispatch');
    const txt = this._el('hq-radio-dispatch-text');
    if (!box || !txt) return false;
    if (this._isBlockedSpamToastText(text)) {
      box.classList.add('hidden');
      return false;
    }
    this.dismissCompetingBanners('hq-radio-dispatch');
    txt.textContent = String(text || '');
    box.classList.remove('hidden', 'src-hq', 'src-recon', 'src-rer');
    box.classList.add(source === 'rer' ? 'src-rer' : source === 'recon' ? 'src-recon' : 'src-hq');
    return true;
  }

  hideHqRadioDispatch() {
    const box = this._el('hq-radio-dispatch');
    const txt = this._el('hq-radio-dispatch-text');
    if (box) box.classList.add('hidden');
    if (txt) txt.textContent = '';
  }

  /**
   * Toggle non-blocking edge vignette overlay for Squad Cam ("lower-world" atmosphere).
   */
  setSquadCamVignette(active, isLabyrinth = false) {
    const el = this._el('squad-cam-vignette');
    if (!el) return false;
    el.classList.toggle('is-active', Boolean(active));
    el.classList.toggle('is-labyrinth', Boolean(active && isLabyrinth));
    if (!active) {
      el.classList.remove('is-diving');
      el.style.setProperty('--dive-pulse', '0');
      this.clearSquadCamHitVignette();
      this.clearSquadCamFocusPulse();
      this.syncSquadEdgeThreats(null, false);
    }
    return Boolean(active);
  }

  /**
   * Subtle 220ms peripheral focus pulse on first direct-LOS enemy contact in SquadCam (0 banners, 0 anchor drift).
   */
  triggerSquadCamFocusPulse(durationMs = 220) {
    const el = this._el('squad-cam-vignette');
    if (!el) return false;
    if (this._focusPulseTimer) {
      clearTimeout(this._focusPulseTimer);
      this._focusPulseTimer = null;
    }
    el.classList.add('is-contact-focus');
    this._focusPulseCount = (this._focusPulseCount || 0) + 1;
    const holdMs = Math.max(90, Math.min(260, Math.round(Number(durationMs) || 220)));
    this._focusPulseTimer = setTimeout(() => {
      el.classList.remove('is-contact-focus');
      this._focusPulseTimer = null;
    }, holdMs);
    return true;
  }

  clearSquadCamFocusPulse() {
    if (this._focusPulseTimer) {
      clearTimeout(this._focusPulseTimer);
      this._focusPulseTimer = null;
    }
    this._el('squad-cam-vignette')?.classList.remove('is-contact-focus');
  }

  /**
   * Brief restrained red edge hit-vignette pulse on direct-LOS incoming fire (~260ms total, zero sticking).
   */
  triggerSquadCamHitVignette(durationMs = 260) {
    const el = this._el('squad-cam-vignette');
    if (!el) return false;
    if (this._hitVignetteTimer) {
      clearTimeout(this._hitVignetteTimer);
      this._hitVignetteTimer = null;
    }
    el.classList.add('is-hit-flash');
    this._hitVignetteFlashCount = (this._hitVignetteFlashCount || 0) + 1;
    const holdMs = Math.max(85, Math.min(240, Math.round((Number(durationMs) || 260) * 0.48)));
    this._hitVignetteTimer = setTimeout(() => {
      el.classList.remove('is-hit-flash');
      this._hitVignetteTimer = null;
    }, holdMs);
    return true;
  }

  /**
   * Immediately cancel and clear any active incoming-fire hit vignette (exit SquadCam / resetMatch).
   */
  clearSquadCamHitVignette() {
    if (this._hitVignetteTimer) {
      clearTimeout(this._hitVignetteTimer);
      this._hitVignetteTimer = null;
    }
    const el = this._el('squad-cam-vignette');
    if (el) el.classList.remove('is-hit-flash');
  }

  isSquadCamHitVignetteActive() {
    const el = this._el('squad-cam-vignette');
    return Boolean(el && el.classList.contains('is-hit-flash'));
  }

  /**
   * Compact peripheral red edge threat pulse in SquadCam for validly detected off-screen enemies
   * (left / right / rear). Pure CSS + inline SVG, pointer-events: none, zero HUD overlaps & zero hot-loop DOM churn.
   */
  syncSquadEdgeThreats(threats, active = false) {
    // Side/bottom red screen-edge threat bars removed in clean Defilade HUD (#hud6a-tc is the single force counter!)
    const root = this._edgeThreatRootEl || (typeof document !== 'undefined' ? document.getElementById('squad-edge-threats') : null);
    if (root) {
      root.classList.remove('is-active');
      root.style.display = 'none';
    }
    this._lastEdgeThreatMask = 0;
  }

  /**
   * Step 7/8: Compact pure-SVG Division-style diegetic type icons pinned above active 3D POI beams
   * (ammo crates, med caches, supply depots, spotted mission objectives). Zero text walls, zero click blocking,
   * pooled DOM nodes with 1px transform deadzone (0 hot-loop DOM churn).
   */
  syncPoiBeamIcons(pool, count = 0, active = false) {
    const n = active && Array.isArray(pool) ? Math.min(12, Math.max(0, count | 0)) : 0;
    if (n === 0) {
      if (this._poiBeamLayerEl && this._poiBeamVisibleCount > 0) {
        const nodes = this._poiBeamNodes;
        for (let i = 0; i < nodes.length; i++) {
          if (nodes[i].shown) {
            nodes[i].el.style.display = 'none';
            nodes[i].shown = false;
          }
        }
        this._poiBeamVisibleCount = 0;
      }
      return;
    }
    let layer = this._poiBeamLayerEl;
    if (!layer) {
      const host = document.getElementById('cv-wrap');
      if (!host) return;
      layer = document.createElement('div');
      layer.id = 'poi-beam-icons-layer';
      layer.setAttribute('aria-hidden', 'true');
      layer.style.cssText = 'position:absolute;inset:0;pointer-events:none;overflow:hidden;z-index:9;';
      this._poiBeamNodes = [];
      for (let i = 0; i < 12; i++) {
        const el = document.createElement('div');
        el.className = 'poi-beam-icon';
        el.style.cssText =
          'position:absolute;left:0;top:0;width:22px;height:22px;margin-left:-11px;margin-top:-11px;' +
          'display:none;align-items:center;justify-content:center;border-radius:5px;' +
          'background:rgba(10,14,18,0.74);border:1px solid currentColor;' +
          'box-shadow:0 0 8px rgba(0,0,0,0.65),inset 0 0 5px rgba(255,255,255,0.08);' +
          'will-change:transform;pointer-events:none;';
        layer.appendChild(el);
        this._poiBeamNodes.push({ el, shown: false, kind: '', x: -9999, y: -9999, col: '' });
      }
      host.appendChild(layer);
      this._poiBeamLayerEl = layer;
      this._poiBeamVisibleCount = 0;
    }
    const nodes = this._poiBeamNodes;
    for (let i = 0; i < nodes.length; i++) {
      const rec = nodes[i];
      if (i >= n) {
        if (rec.shown) {
          rec.el.style.display = 'none';
          rec.shown = false;
        }
        continue;
      }
      const m = pool[i];
      if (!m || !m.active) {
        if (rec.shown) {
          rec.el.style.display = 'none';
          rec.shown = false;
        }
        continue;
      }
      if (!rec.shown) {
        rec.el.style.display = 'flex';
        rec.shown = true;
      }
      if (rec.kind !== m.kind) {
        rec.kind = m.kind;
        rec.el.dataset.poiKind = m.kind;
        rec.el.innerHTML = POI_BEAM_SVG[m.kind] || POI_BEAM_SVG.ammo;
      }
      if (rec.col !== m.color) {
        rec.col = m.color;
        rec.el.style.color = m.color;
      }
      const rx = Math.round(m.x);
      const ry = Math.round(m.y);
      if (Math.abs(rx - rec.x) >= 1 || Math.abs(ry - rec.y) >= 1) {
        rec.x = rx;
        rec.y = ry;
        rec.el.style.transform = `translate3d(${rx}px,${ry}px,0)`;
      }
    }
    this._poiBeamVisibleCount = n;
  }

  /**
   * PUBG-style vertical right-edge Assault weapon & tactics dock inside #cv-wrap.
   * Visible strictly in SquadCam for `ass` (or `inf` standing on an unsearched POI).
   */
  _renderAssaultWeaponDock(state, uiState) {
    const dock = this._el('assault-weapon-dock');
    if (!dock) return;
    let u = state ? getSelectedUnit(state) : null;
    if ((!u || !u.alive || u.team !== 'player') && state && uiState?.squadCamActive && uiState?.squadCamUnitId != null) {
      u = (state.units || []).find((x) => x && x.alive && x.team === 'player' && x.uid === uiState.squadCamUnitId) || null;
    }
    const canShow = Boolean(
      state &&
      !state.over &&
      state.activeTeam === 'player' &&
      !uiState?.aiRunning &&
      !uiState?.cinemaDemoActive &&
      uiState?.squadCamActive &&
      u &&
      u.alive &&
      u.team === 'player'
    );
    const activePoiHere = (canShow && (u.typeId === 'ass' || u.typeId === 'inf') && Array.isArray(uiState.pois))
      ? uiState.pois.find((p) => p && !p.searched && p.x === u.x && p.y === u.y) || null
      : null;
    const isClassPubgUnit = Boolean(
      canShow &&
      (u.typeId === 'ass' ||
        u.typeId === 'inf' ||
        u.typeId === 'tnk' ||
        u.typeId === 'apc' ||
        u.typeId === 'ifv' ||
        u.typeId === 'tec' ||
        u.typeId === 'aa' ||
        u.typeId === 'sam' ||
        u.typeId === 'aid' ||
        u.typeId === 'fpv' ||
        u.typeId === 'fpv_fiber')
    );
    if (!canShow) {
      dock.classList.add('hidden');
      dock.innerHTML = '';
      this._lastDockRenderKey = '';
      this._lastBlSig = '';
      const bl = this._el('squad-corner-bl');
      if (bl) {
        bl.classList.add('hidden');
        bl.innerHTML = '';
      }
      this._hideSquadAllyList();
      return;
    }

    const lang = state.lang || this.lang || 'ru';
    // Contextual Slot 4 — Knife vs adjacent enemy `fpv_fiber` (cheb <= 1, strictly distance-based, never depends on model/camera facing!)
    const adjFpv = (u.typeId === 'ass' || u.typeId === 'inf')
      ? ((state.units || []).find(
          (eu) => eu && eu.alive && eu.embarkedInId == null && eu.team === 'enemy' && eu.typeId === 'fpv_fiber' &&
            Math.max(Math.abs(eu.x - u.x), Math.abs(eu.y - u.y)) <= 1
        ) || null)
      : null;
    const alivePlayerUnits = (state.units || []).filter(
      (pu) => pu && pu.alive && !pu.critWounded && pu.team === 'player' && pu.embarkedInId == null && !getUnitType(pu.typeId)?.staticObj
    );
    const hasOtherAliveSquads = alivePlayerUnits.some((pu) => pu.uid !== u.uid);
    const hasOtherReadySquads = alivePlayerUnits.some((pu) => pu.uid !== u.uid && (pu.ap || 0) > 0);
    const allSquadsSpent = alivePlayerUnits.length === 0 || alivePlayerUnits.every((pu) => (pu.ap || 0) <= 0);
    const curApVal = u.ap || 0;
    const curAmmoVal = u.ammo != null ? u.ammo : -1;
    const highlightNextSquad = Boolean(curApVal <= 0 && hasOtherReadySquads);
    const highlightEndTurn = Boolean(allSquadsSpent);
    const isAlreadyDefending = Boolean(
      uiState.heldUnitIds?.has?.(u.uid) ||
      (u.entrenched && curApVal <= 0)
    );
    const hasTrophy = Boolean(uiState.trophyChargeUnitIds?.has?.(u.uid));
    const nowMsCheck = Date.now();
    const recentSelCheck = (nowMsCheck - (uiState.lastWeaponSelectTs || 0) < 260) ? (uiState.lastWeaponSelectId || '') : '';
    const recSlotId = (uiState.recommendedWeaponSlotId && nowMsCheck < (uiState.recommendedWeaponUntilMs || 0))
      ? uiState.recommendedWeaponSlotId
      : '';
    const curHpVal = Math.max(0, Math.round(u.hp ?? 0));
    const curMaxHpVal = Math.max(1, Math.round(u.maxHp || getUnitType(u.typeId)?.hp || 100));
    const curMaxApVal = Math.max(1, Math.round(u.maxAp || getUnitType(u.typeId)?.ap || 5));
    const dockSig = [
      lang, u.uid, u.typeId, u.x, u.y, curHpVal, curMaxHpVal, curApVal, curMaxApVal, curAmmoVal,
      isAlreadyDefending ? 1 : 0, hasTrophy ? 1 : 0,
      adjFpv ? adjFpv.uid : 0,
      activePoiHere ? (activePoiHere.id || `${activePoiHere.x},${activePoiHere.y}`) : 0,
      uiState.assaultWeaponMode || 'mg',
      uiState.classSubMode || '',
      state.activeActionMode || 'normal',
      u.acted ? 1 : 0,
      u.smokeCooldown || 0,
      u.flareCooldown || 0,
      uiState.streetOverwatchIds?.has?.(u.uid) ? 1 : 0,
      uiState.spotterAimMode ? 1 : 0,
      uiState.hoveredEnemy ? `${uiState.hoveredEnemy.uid}:${uiState.hoveredEnemy.x},${uiState.hoveredEnemy.y}` : '',
      (state.highlights?.attack?.length || 0),
      hasOtherAliveSquads ? 1 : 0,
      hasOtherReadySquads ? 1 : 0,
      allSquadsSpent ? 1 : 0,
      highlightNextSquad ? 1 : 0,
      highlightEndTurn ? 1 : 0,
      uiState.aiRunning ? 1 : 0,
      state.activeTeam || 'player',
      state.over ? 1 : 0,
      recentSelCheck,
      recSlotId,
      (this._dockDeltaUntil && nowMsCheck < this._dockDeltaUntil) ? this._dockDeltaCls : ''
    ].join('|');
    const blChk = this._el('squad-corner-bl');
    const blReady = !blChk || (!blChk.classList.contains('hidden') && blChk.childNodes.length > 0);
    if (dockSig === this._lastDockRenderKey && !dock.classList.contains('hidden') && dock.childNodes.length > 0 && blReady) {
      this._renderSquadAllyList(state, uiState, u, dock);
      return;
    }
    this._lastDockRenderKey = dockSig;

    dock.classList.remove('hidden');
    dock.dataset.unitClass = u.typeId;
    dock.innerHTML = '';

    // Track AP / Ammo spend & gain micro-reaction for live tactile pulse on active slot & AP bar (0 anchor drift)
    let deltaCls = '';
    if (this._lastDockUnitUid === u.uid) {
      if (curApVal < this._lastDockAp || (curAmmoVal >= 0 && this._lastDockAmmo >= 0 && curAmmoVal < this._lastDockAmmo)) {
        this._dockDeltaCls = 'is-delta-spend';
        this._dockDeltaUntil = Date.now() + 260;
      } else if (curApVal > this._lastDockAp || (curAmmoVal >= 0 && this._lastDockAmmo >= 0 && curAmmoVal > this._lastDockAmmo)) {
        this._dockDeltaCls = 'is-delta-gain';
        this._dockDeltaUntil = Date.now() + 260;
      }
    } else {
      this._dockDeltaCls = '';
      this._dockDeltaUntil = 0;
    }
    this._lastDockUnitUid = u.uid;
    this._lastDockAp = curApVal;
    this._lastDockAmmo = curAmmoVal;
    if (this._dockDeltaCls && Date.now() < (this._dockDeltaUntil || 0)) {
      deltaCls = ` ${this._dockDeltaCls}`;
    }
    if (deltaCls && typeof document !== 'undefined') {
      const apBarEl = document.querySelector('#center-ability-bar .cbar-ap-segs');
      if (apBarEl) {
        apBarEl.classList.remove('is-delta-spend', 'is-delta-gain');
        apBarEl.classList.add(this._dockDeltaCls);
        if (this._apDeltaTimer) clearTimeout(this._apDeltaTimer);
        this._apDeltaTimer = setTimeout(() => {
          apBarEl.classList.remove('is-delta-spend', 'is-delta-gain');
        }, 250);
      }
    }

    if (u.typeId === 'ass') {
      const wCol = document.createElement('div');
      wCol.id = 'assault-weapon-bar';
      wCol.className = 'ass-dock-weapons';
      wCol.setAttribute('role', 'radiogroup');
      wCol.setAttribute('aria-label', t(lang, 'ass_dock.title'));
      const activeWeapon = uiState.assaultWeaponMode || 'mg';
      const uAp = getAvailableCombatAp(u);
      const uDef = getUnitType(u.typeId);
      const maxRange = uDef?.range || 3;
      const grenMaxRange = GAME_CONSTANTS.ASSAULT_GRENADE_MAX_RANGE || 2;
      const rpgMaxRange = GAME_CONSTANTS.ASSAULT_RPG_MAX_RANGE || 3;
      const strictLos = Boolean(state.scenarioId === 'bakhmut_polygon' || uiState.squadCamActive);
      const attackCells = Array.isArray(state.highlights?.attack) ? state.highlights.attack : [];
      const visibleEnemiesInAttack = [];
      for (let ai = 0; ai < attackCells.length; ai++) {
        const ac = attackCells[ai];
        if (!ac) continue;
        const eu = getUnitAt(state, ac.x, ac.y);
        if (!eu || !eu.alive || eu.team === u.team) continue;
        const distM = Math.abs(eu.x - u.x) + Math.abs(eu.y - u.y);
        if (strictLos && !hasLos(state, u.x, u.y, eu.x, eu.y)) continue;
        visibleEnemiesInAttack.push({ eu, distM });
      }
      const hovEn = uiState.hoveredEnemy && uiState.hoveredEnemy.alive && uiState.hoveredEnemy.team !== u.team
        ? uiState.hoveredEnemy
        : null;
      const hovDistM = hovEn ? (Math.abs(hovEn.x - u.x) + Math.abs(hovEn.y - u.y)) : null;
      const hovHasLos = Boolean(hovEn && (!strictLos || hasLos(state, u.x, u.y, hovEn.x, hovEn.y)));
      const nowMs = Date.now();
      const recentSelId = (nowMs - (uiState.lastWeaponSelectTs || 0) < 260) ? uiState.lastWeaponSelectId : null;

      const computeWeaponAvail = (wmId) => {
        const slotChk = canUnitUseWeaponSlot(state, u, wmId);
        if (!slotChk.ok) return 'no_ap';
        const rng = wmId === 'grenade' ? grenMaxRange : (wmId === 'rpg' ? rpgMaxRange : maxRange);
        if (hovHasLos && hovDistM != null) {
          return hovDistM <= rng ? 'ready' : 'out_of_range';
        }
        for (let vi = 0; vi < visibleEnemiesInAttack.length; vi++) {
          if (visibleEnemiesInAttack[vi].distM <= rng) return 'ready';
        }
        return 'out_of_range';
      };

      const slotAmmoFor = (wmId) => {
        if (wmId === 'grenade' && u.maxGrenadeAmmo != null) return Math.max(0, Math.round(u.grenadeAmmo ?? 0));
        if (wmId === 'rpg' && u.maxRpgAmmo != null) return Math.max(0, Math.round(u.rpgAmmo ?? 0));
        return u.ammo != null ? Math.max(0, Math.round(u.ammo)) : null;
      };

      const wModes = [
        { id: 'mg', hk: '1', lblKey: 'ass_weapon.mg', tipKey: 'ass_weapon.mg_tip', svg: ASSAULT_SVG.mg },
        { id: 'grenade', hk: '2', lblKey: 'ass_weapon.grenade', tipKey: 'ass_weapon.grenade_tip', svg: ASSAULT_SVG.grenade },
        { id: 'rpg', hk: '3', lblKey: 'ass_weapon.rpg', tipKey: 'ass_weapon.rpg_tip', svg: ASSAULT_SVG.rpg }
      ];
      for (let wi = 0; wi < wModes.length; wi++) {
        const wm = wModes[wi];
        const slotAmmoVal = slotAmmoFor(wm.id);
        const outOfAmmoAss = slotAmmoVal != null && slotAmmoVal <= 0;
        const ammoTextAss = slotAmmoVal != null ? String(slotAmmoVal) : '∞';
        const isSelW = activeWeapon === wm.id;
        const avail = computeWeaponAvail(wm.id);
        const stateCls = avail === 'no_ap' ? ' is-no-ap' : avail === 'out_of_range' ? ' is-out-of-range' : ' is-ready';
        const emptyAmmoCls = outOfAmmoAss ? ' is-empty-ammo' : '';
        const pulseCls = recentSelId === wm.id ? ' is-just-selected' : '';
        const slotDomId = `btn-ass-weapon-${wm.id}`;
        const recCls = recSlotId === slotDomId ? ' is-recommended' : '';
        const wb = document.createElement('button');
        wb.type = 'button';
        wb.id = slotDomId;
        wb.className = `ass-pubg-card ass-pubg-slot ass-wbtn-${wm.id}${isSelW ? ` is-active${deltaCls}` : ''}${stateCls}${emptyAmmoCls}${pulseCls}${recCls}`;
        wb.dataset.slotNum = wm.hk;
        wb.dataset.avail = avail;
        wb.dataset.ammo = ammoTextAss;
        wb.setAttribute('aria-pressed', isSelW ? 'true' : 'false');
        const availTip = avail === 'no_ap'
          ? t(lang, 'ass_weapon.no_ap_tip')
          : avail === 'out_of_range'
            ? t(lang, wm.id === 'grenade' ? 'ass_weapon.out_of_range' : 'ass_weapon.oor_range_tip')
            : t(lang, 'ass_weapon.ready_tip');
        wb.setAttribute('title', `${t(lang, wm.tipKey)} · ${availTip}`);
        const stateKey = avail === 'no_ap'
          ? 'ass_weapon.state_no_ap'
          : avail === 'out_of_range'
            ? 'ass_weapon.state_oor'
            : 'ass_weapon.state_ready';
        const trophyDot = (hasTrophy && (wm.id === 'grenade' || wm.id === 'rpg'))
          ? '<span class="ass-pubg-trophy-dot"></span>'
          : '';
        const ammoBadge = `<span class="ass-pubg-ammo${outOfAmmoAss ? ' is-zero' : ''}">${ammoTextAss}</span>`;
        wb.innerHTML = `<span class="ass-pubg-hk">${wm.hk}</span>${trophyDot}<span class="ass-pubg-state ass-pubg-state-${avail}">${t(lang, stateKey)}</span><span class="ass-pubg-ico-wrap">${wm.svg}</span><span class="ass-pubg-lbl">${t(lang, wm.lblKey)}</span>${ammoBadge}`;
        wb.addEventListener('click', () => {
          wb.blur();
          this.handlers.onUiClick?.();
          this.handlers.onSelectAssaultWeapon?.(wm.id);
        });
        wCol.appendChild(wb);
      }

      // Contextual Slot 4 — Knife vs adjacent enemy `fpv_fiber` (cheb <= 1, strictly distance-based)
      if (adjFpv) {
        const knifeAvail = uAp <= 0 ? 'no_ap' : 'ready';
        const kb = document.createElement('button');
        kb.type = 'button';
        kb.id = 'btn-ass-weapon-knife';
        const kRecCls = recSlotId === 'btn-ass-weapon-knife' ? ' is-recommended' : '';
        const kActCls = uiState.assaultWeaponMode === 'knife' ? ' is-active' : '';
        kb.className = `ass-pubg-card ass-pubg-slot ass-wbtn-knife${knifeAvail === 'no_ap' ? ' is-no-ap' : ' is-ready'}${kActCls}${kRecCls}`;
        kb.dataset.slotNum = '4';
        kb.dataset.avail = knifeAvail;
        kb.dataset.ammo = '∞';
        kb.disabled = uAp <= 0;
        const knifeAvailTip = knifeAvail === 'no_ap' ? t(lang, 'ass_weapon.no_ap_tip') : t(lang, 'weapon_hint.knife_fiber_only_short');
        kb.setAttribute('title', `${t(lang, 'ass_weapon.knife_tip')} · ${knifeAvailTip}`);
        kb.innerHTML = `<span class="ass-pubg-hk">4</span><span class="ass-pubg-state ass-pubg-state-${knifeAvail}">${t(lang, knifeAvail === 'no_ap' ? 'ass_weapon.state_no_ap' : 'ass_weapon.state_ready')}</span><span class="ass-pubg-ico-wrap">${ASSAULT_SVG.knife}</span><span class="ass-pubg-lbl">${t(lang, 'ass_weapon.knife_short')}</span><span class="ass-pubg-ammo">∞</span>`;
        kb.addEventListener('click', () => {
          kb.blur();
          this.handlers.onAssaultKnifeCut?.();
        });
        wCol.appendChild(kb);
      }
      dock.appendChild(wCol);

      const div = document.createElement('div');
      div.className = 'ass-dock-div';
      dock.appendChild(div);

      const tCol = document.createElement('div');
      tCol.className = 'ass-dock-tactics';

      const isOwActive = Boolean(uiState.streetOverwatchIds?.has?.(u.uid));
      const owBtn = document.createElement('button');
      owBtn.type = 'button';
      owBtn.id = 'btn-ass-overwatch';
      owBtn.className = `ass-dock-tbtn ass-tact-overwatch${isOwActive ? ' is-active' : ''}`;
      owBtn.disabled = isOwActive || !UnitManager.canUnitActivateDefend(state,u);
      owBtn.setAttribute('aria-pressed', isOwActive ? 'true' : 'false');
      owBtn.setAttribute('title', t(lang, 'ass_tact.overwatch_tip'));
      owBtn.innerHTML = `${ASSAULT_SVG.overwatch}<span>${t(lang, 'ass_tact.overwatch_short')}</span>`;
      owBtn.addEventListener('click', () => {
        owBtn.blur();
        this.handlers.onAssaultOverwatch?.();
      });
      tCol.appendChild(owBtn);

      const isSpotArmed = Boolean(uiState.spotterAimMode);
      const spotBtn = document.createElement('button');
      spotBtn.type = 'button';
      spotBtn.id = 'btn-ass-spotter';
      spotBtn.className = `ass-dock-tbtn ass-tact-spotter${isSpotArmed ? ' is-active' : ''}`;
      spotBtn.disabled = !isSpotArmed && getAvailableCombatAp(u) < 1;
      spotBtn.setAttribute('aria-pressed', isSpotArmed ? 'true' : 'false');
      spotBtn.setAttribute('title', t(lang, 'ass_tact.spotter_tip'));
      spotBtn.innerHTML = `${ASSAULT_SVG.spotter}<span>${t(lang, 'ass_tact.spotter_short')}</span>`;
      spotBtn.addEventListener('click', () => {
        spotBtn.blur();
        this.handlers.onToggleAssaultSpotter?.();
      });
      tCol.appendChild(spotBtn);

      if (activePoiHere) {
        const searchBtn = document.createElement('button');
        searchBtn.type = 'button';
        searchBtn.id = 'btn-ass-poi-search';
        searchBtn.className = 'ass-dock-tbtn ass-tact-search';
        searchBtn.disabled = getAvailableCombatAp(u) < 1;
        searchBtn.setAttribute('title', `${t(lang, activePoiHere.nameKey)} — ${t(lang, 'ass_tact.search_tip')}`);
        searchBtn.innerHTML = `${ASSAULT_SVG.search}<span>${t(lang, 'ass_tact.search_short')}</span>`;
        searchBtn.addEventListener('click', () => {
          searchBtn.blur();
          this.handlers.onSearchPoi?.();
        });
        tCol.appendChild(searchBtn);
      }
      this._appendDockFlareSmokeButtons(tCol, state, u, lang);
      dock.appendChild(tCol);
    } else if (isClassPubgUnit) {
      // Context-aware PUBG 74×74 px square loadout slots for Infantry, Tank, APC/IFV, and FPV Drones!
      const wCol = document.createElement('div');
      wCol.id = 'assault-weapon-bar';
      wCol.className = 'ass-dock-weapons';
      wCol.setAttribute('role', 'radiogroup');
      wCol.setAttribute('aria-label', t(lang, 'ass_dock.title'));

      const uAp = getAvailableCombatAp(u);
      const uDef = getUnitType(u.typeId);
      const uAbilities = Array.isArray(uDef?.abilities) ? uDef.abilities : [];
      const maxRange = uDef?.range || 3;
      const fireApCost = GAME_CONSTANTS.ATTACK_AP_COST || 2;
      const outOfAmmo = u.ammo != null && u.ammo <= 0;
      const strictLos = Boolean(state.scenarioId === 'bakhmut_polygon' || uiState.squadCamActive);
      const attackCells = Array.isArray(state.highlights?.attack) ? state.highlights.attack : [];
      const visibleEnemies = [];
      for (let ai = 0; ai < attackCells.length; ai++) {
        const ac = attackCells[ai];
        if (!ac) continue;
        const eu = getUnitAt(state, ac.x, ac.y);
        if (!eu || !eu.alive || eu.team === u.team) continue;
        const cheb = Math.max(Math.abs(eu.x - u.x), Math.abs(eu.y - u.y));
        if (strictLos && u.typeId !== 'fpv' && u.typeId !== 'fpv_fiber' && !hasLos(state, u.x, u.y, eu.x, eu.y)) continue;
        visibleEnemies.push({ eu, cheb });
      }
      const hovEn = uiState.hoveredEnemy && uiState.hoveredEnemy.alive && uiState.hoveredEnemy.team !== u.team
        ? uiState.hoveredEnemy
        : null;
      const hovCheb = hovEn ? Math.max(Math.abs(hovEn.x - u.x), Math.abs(hovEn.y - u.y)) : null;
      const hovHasLos = Boolean(hovEn && (!strictLos || u.typeId === 'fpv' || u.typeId === 'fpv_fiber' || hasLos(state, u.x, u.y, hovEn.x, hovEn.y)));
      const nowMs = Date.now();
      const recentSelId = (nowMs - (uiState.lastWeaponSelectTs || 0) < 260) ? uiState.lastWeaponSelectId : null;

      const computeFireAvail = (rng = maxRange) => {
        if (uAp < fireApCost || u.acted || outOfAmmo) return 'no_ap';
        if (hovHasLos && hovCheb != null) return hovCheb <= rng ? 'ready' : 'out_of_range';
        for (let vi = 0; vi < visibleEnemies.length; vi++) {
          if (visibleEnemies[vi].cheb <= rng) return 'ready';
        }
        return 'out_of_range';
      };
      const computeApAvail = (minAp = 1) => (uAp >= minAp ? 'ready' : 'no_ap');

      const slots = [];
      if (u.typeId === 'tnk') {
        const hasSmoke = uAbilities.includes('smoke');
        slots.push(
          {
            id: 'tnk_main', hk: '1', actionId: 'fire_mode', tone: 'rpg',
            lblKey: 'pubg_slot.tnk_main', tipKey: 'pubg_slot.tnk_main_tip',
            svg: ASSAULT_SVG.cannon, avail: computeFireAvail(maxRange),
            active: state.activeActionMode === 'fire_mode' || state.activeActionMode === 'normal'
          },
          {
            id: 'tnk_coax', hk: '2', actionId: 'fire_mode', tone: 'mg',
            lblKey: 'pubg_slot.tnk_coax', tipKey: 'pubg_slot.tnk_coax_tip',
            svg: ASSAULT_SVG.mg, avail: computeFireAvail(Math.min(maxRange, 4)),
            active: uiState.classSubMode === 'tnk_coax'
          },
          {
            id: hasSmoke ? 'tnk_smoke' : 'tnk_defend', hk: '3',
            actionId: hasSmoke ? 'smoke' : 'hold_position', tone: 'grenade',
            lblKey: hasSmoke ? 'pubg_slot.tnk_smoke' : 'pubg_slot.tnk_defend',
            tipKey: hasSmoke ? 'pubg_slot.tnk_smoke_tip' : 'pubg_slot.tnk_defend_tip',
            svg: hasSmoke ? ASSAULT_SVG.smoke : ASSAULT_SVG.shield, avail: computeApAvail(1),
            active: hasSmoke && state.activeActionMode === 'smoke',
            ammoBadge: hasSmoke ? String(u.smokeCharges ?? 2) : null
          },
          {
            id: 'tnk_entrench', hk: '4', actionId: 'drill_entrench', tone: 'knife',
            lblKey: 'pubg_slot.tnk_entrench', tipKey: 'pubg_slot.tnk_entrench_tip',
            svg: ASSAULT_SVG.entrench, avail: computeApAvail(1),
            active: Boolean(u.entrenched)
          }
        );
      } else if (u.typeId === 'apc' || u.typeId === 'ifv' || u.typeId === 'tec') {
        const hasCargo = Array.isArray(u.cargoIds) && u.cargoIds.length > 0;
        const adjFriendlyInf = (state.units || []).some(
          (fu) => fu && fu.alive && fu.team === u.team && fu.uid !== u.uid && fu.embarkedInId == null &&
            (fu.typeId === 'inf' || fu.typeId === 'ass') &&
            Math.max(Math.abs(fu.x - u.x), Math.abs(fu.y - u.y)) <= 1
        );
        const troopAvail = uAp <= 0 ? 'no_ap' : (hasCargo || adjFriendlyInf) ? 'ready' : 'out_of_range';
        slots.push(
          {
            id: 'apc_cannon', hk: '1', actionId: 'fire_mode', tone: 'mg',
            lblKey: 'pubg_slot.apc_cannon', tipKey: 'pubg_slot.apc_cannon_tip',
            svg: ASSAULT_SVG.autocannon, avail: computeFireAvail(maxRange),
            active: state.activeActionMode === 'fire_mode' || state.activeActionMode === 'normal'
          },
          {
            id: hasCargo ? 'apc_disembark' : 'apc_embark', hk: '2',
            actionId: hasCargo ? 'disembark' : 'embark', tone: 'grenade',
            lblKey: hasCargo ? 'pubg_slot.apc_disembark' : 'pubg_slot.apc_embark',
            tipKey: hasCargo ? 'pubg_slot.apc_disembark_tip' : 'pubg_slot.apc_embark_tip',
            svg: ASSAULT_SVG.disembark, avail: troopAvail,
            active: state.activeActionMode === 'embark'
          },
          {
            id: 'apc_defend', hk: '3', actionId: 'hold_position', tone: 'rpg',
            lblKey: 'pubg_slot.apc_defend', tipKey: 'pubg_slot.apc_defend_tip',
            svg: ASSAULT_SVG.shield, avail: computeApAvail(1),
            active: false
          },
          {
            id: 'apc_entrench', hk: '4', actionId: 'drill_entrench', tone: 'knife',
            lblKey: 'pubg_slot.apc_entrench', tipKey: 'pubg_slot.apc_entrench_tip',
            svg: ASSAULT_SVG.entrench, avail: computeApAvail(1),
            active: Boolean(u.entrenched)
          }
        );
      } else if (u.typeId === 'aa' || u.typeId === 'sam' || u.typeId === 'aid') {
        slots.push(
          {
            id: 'manpads_fire', hk: '1', actionId: 'fire_mode', tone: 'rpg',
            lblKey: 'pubg_slot.manpads', tipKey: 'pubg_slot.manpads_tip',
            svg: ASSAULT_SVG.manpads, avail: computeFireAvail(maxRange),
            active: state.activeActionMode === 'fire_mode' || state.activeActionMode === 'normal',
            ammoBadge: u.ammo != null ? String(Math.max(0, u.ammo)) : '∞'
          },
          {
            id: 'manpads_hold', hk: '2', actionId: 'hold_position', tone: 'grenade',
            lblKey: 'pubg_slot.manpads_hold', tipKey: 'pubg_slot.manpads_hold_tip',
            svg: ASSAULT_SVG.shield, avail: computeApAvail(1),
            active: false
          },
          {
            id: 'manpads_entrench', hk: '3', actionId: 'drill_entrench', tone: 'mg',
            lblKey: 'pubg_slot.inf_entrench', tipKey: 'pubg_slot.inf_entrench_tip',
            svg: ASSAULT_SVG.entrench, avail: computeApAvail(1),
            active: Boolean(u.entrenched)
          }
        );
      } else if (u.typeId === 'fpv' || u.typeId === 'fpv_fiber') {
        const isFiber = u.typeId === 'fpv_fiber';
        const hasRecon = uAbilities.includes('recon_drone') || uAbilities.includes('global_recon');
        slots.push(
          {
            id: isFiber ? 'fpv_fiber_strike' : 'fpv_strike', hk: '1', actionId: 'fpv_launch', tone: 'rpg',
            lblKey: isFiber ? 'hud.gear.fpv_fiber_slot' : 'hud.gear.fpv',
            tipKey: isFiber ? 'pubg_slot.fpv_fiber_strike_tip' : 'pubg_slot.fpv_strike_tip',
            svg: isFiber ? ASSAULT_SVG.fpv_fiber : ASSAULT_SVG.fpv_strike, avail: computeFireAvail(maxRange),
            active: state.activeActionMode === 'fpv_launch' || state.activeActionMode === 'normal',
            ammoBadge: '1'
          }
        );
        if (hasRecon) {
          slots.push({
            id: 'fpv_recon', hk: '2',
            actionId: 'recon', tone: 'grenade',
            lblKey: 'pubg_slot.fpv_recon',
            tipKey: 'pubg_slot.fpv_recon_tip',
            svg: ASSAULT_SVG.spotter, avail: computeApAvail(1),
            active: state.activeActionMode === 'recon'
          });
        }
      } else {
        // Regular Infantry (`inf`)
        slots.push(
          {
            id: 'inf_fire', hk: '1', actionId: 'fire_mode', tone: 'mg',
            lblKey: 'pubg_slot.inf_fire', tipKey: 'pubg_slot.inf_fire_tip',
            svg: ASSAULT_SVG.mg, avail: computeFireAvail(maxRange),
            active: state.activeActionMode === 'fire_mode' || state.activeActionMode === 'normal'
          },
          {
            id: 'inf_defend', hk: '2', actionId: 'hold_position', tone: 'grenade',
            lblKey: 'pubg_slot.inf_defend', tipKey: 'pubg_slot.inf_defend_tip',
            svg: ASSAULT_SVG.shield, avail: computeApAvail(1),
            active: false
          },
          {
            id: 'inf_entrench', hk: '3', actionId: 'drill_entrench', tone: 'rpg',
            lblKey: 'pubg_slot.inf_entrench', tipKey: 'pubg_slot.inf_entrench_tip',
            svg: ASSAULT_SVG.entrench, avail: computeApAvail(1),
            active: Boolean(u.entrenched)
          }
        );
      }

      for (let si = 0; si < slots.length; si++) {
        const sl = slots[si];
        const avail = sl.avail;
        const isFireSlot = sl.actionId === 'fire_mode' || sl.actionId === 'fpv_launch';
        const ammoValStr = sl.ammoBadge != null
          ? sl.ammoBadge
          : (isFireSlot ? (u.ammo != null ? String(Math.max(0, u.ammo)) : '∞') : '');
        const isZeroAmmo = isFireSlot && outOfAmmo;
        const stateCls = avail === 'no_ap' ? ' is-no-ap' : avail === 'out_of_range' ? ' is-out-of-range' : ' is-ready';
        const emptyCls = isZeroAmmo ? ' is-empty-ammo' : '';
        const pulseCls = recentSelId === sl.id ? ' is-just-selected' : '';
        const slotDomId = `btn-class-slot-${sl.id}`;
        const recCls = recSlotId === slotDomId ? ' is-recommended' : '';
        const sb = document.createElement('button');
        sb.type = 'button';
        sb.id = slotDomId;
        sb.className = `ass-pubg-card ass-pubg-slot ass-wbtn-${sl.tone}${sl.active ? ` is-active${deltaCls}` : ''}${stateCls}${emptyCls}${pulseCls}${recCls}`;
        sb.dataset.slotNum = sl.hk;
        sb.dataset.avail = avail;
        sb.dataset.actionId = sl.actionId;
        sb.dataset.slotId = sl.id;
        if (ammoValStr) sb.dataset.ammo = ammoValStr;
        sb.setAttribute('aria-pressed', sl.active ? 'true' : 'false');
        const availTip = avail === 'no_ap'
          ? t(lang, 'ass_weapon.no_ap_tip')
          : avail === 'out_of_range'
            ? t(lang, 'ass_weapon.oor_range_tip')
            : t(lang, 'ass_weapon.ready_tip');
        sb.setAttribute('title', `${t(lang, sl.tipKey)} · ${availTip}`);
        const stateKey = avail === 'no_ap'
          ? 'ass_weapon.state_no_ap'
          : avail === 'out_of_range'
            ? 'ass_weapon.state_oor'
            : 'ass_weapon.state_ready';
        const ammoHtml = ammoValStr ? `<span class="ass-pubg-ammo${isZeroAmmo ? ' is-zero' : ''}">${ammoValStr}</span>` : '';
        sb.innerHTML = `<span class="ass-pubg-hk">${sl.hk}</span><span class="ass-pubg-state ass-pubg-state-${avail}">${t(lang, stateKey)}</span><span class="ass-pubg-ico-wrap">${sl.svg}</span><span class="ass-pubg-lbl">${t(lang, sl.lblKey)}</span>${ammoHtml}`;
        sb.addEventListener('click', () => {
          sb.blur();
          this.handlers.onUiClick?.();
          this.handlers.onSquadClassSlot?.(Number(sl.hk), sl.actionId, sl.id);
        });
        wCol.appendChild(sb);
      }
      // Contextual Slot 4 — Knife vs adjacent enemy `fpv_fiber` (cheb <= 1) for Infantry (`inf`) as well
      if (u.typeId === 'inf' && adjFpv) {
        const knifeAvail = uAp <= 0 ? 'no_ap' : 'ready';
        const kb = document.createElement('button');
        kb.type = 'button';
        kb.id = 'btn-ass-weapon-knife';
        const kActClsInf = uiState.assaultWeaponMode === 'knife' ? ' is-active' : '';
        kb.className = `ass-pubg-card ass-pubg-slot ass-wbtn-knife${knifeAvail === 'no_ap' ? ' is-no-ap' : ' is-ready'}${kActClsInf}`;
        kb.dataset.slotNum = '4';
        kb.dataset.avail = knifeAvail;
        kb.disabled = uAp <= 0;
        const knifeAvailTip = knifeAvail === 'no_ap' ? t(lang, 'ass_weapon.no_ap_tip') : t(lang, 'weapon_hint.knife_fiber_only_short');
        kb.setAttribute('title', `${t(lang, 'ass_weapon.knife_tip')} · ${knifeAvailTip}`);
        kb.innerHTML = `<span class="ass-pubg-hk">4</span><span class="ass-pubg-state ass-pubg-state-${knifeAvail}">${t(lang, knifeAvail === 'no_ap' ? 'ass_weapon.state_no_ap' : 'ass_weapon.state_ready')}</span><span class="ass-pubg-ico-wrap">${ASSAULT_SVG.knife}</span><span class="ass-pubg-lbl">${t(lang, 'ass_weapon.knife_short')}</span>`;
        kb.addEventListener('click', () => {
          kb.blur();
          this.handlers.onAssaultKnifeCut?.();
        });
        wCol.appendChild(kb);
      }
      dock.appendChild(wCol);

      const hasUtilRow = Boolean(activePoiHere || getSmokeRange(state, u));
      if (hasUtilRow) {
        const div = document.createElement('div');
        div.className = 'ass-dock-div';
        dock.appendChild(div);
        const tCol = document.createElement('div');
        tCol.className = 'ass-dock-tactics';
        if (activePoiHere) {
          const searchBtn = document.createElement('button');
          searchBtn.type = 'button';
          searchBtn.id = 'btn-ass-poi-search';
          searchBtn.className = 'ass-dock-tbtn ass-tact-search';
          searchBtn.disabled = getAvailableCombatAp(u) < 1;
          searchBtn.setAttribute('title', `${t(lang, activePoiHere.nameKey)} — ${t(lang, 'ass_tact.search_tip')}`);
          searchBtn.innerHTML = `${ASSAULT_SVG.search}<span>${t(lang, 'ass_tact.search_short')}</span>`;
          searchBtn.addEventListener('click', () => {
            searchBtn.blur();
            this.handlers.onSearchPoi?.();
          });
          tCol.appendChild(searchBtn);
        }
        this._appendDockFlareSmokeButtons(tCol, state, u, lang);
        dock.appendChild(tCol);
      }
    } else if (activePoiHere) {
      const tCol = document.createElement('div');
      tCol.id = 'assault-weapon-bar';
      tCol.className = 'ass-dock-tactics';
      const searchBtn = document.createElement('button');
      searchBtn.type = 'button';
      searchBtn.id = 'btn-ass-poi-search';
      searchBtn.className = 'ass-dock-tbtn ass-tact-search';
      searchBtn.disabled = getAvailableCombatAp(u) < 1;
      searchBtn.setAttribute('title', `${t(lang, activePoiHere.nameKey)} — ${t(lang, 'ass_tact.search_tip')}`);
      searchBtn.innerHTML = `${ASSAULT_SVG.search}<span>${t(lang, 'ass_tact.search')}</span>`;
      searchBtn.addEventListener('click', () => {
        searchBtn.blur();
        this.handlers.onSearchPoi?.();
      });
      tCol.appendChild(searchBtn);
      dock.appendChild(tCol);
    }

    // Bottom-Left Corner Module (#squad-corner-bl): thin HP bar + high-contrast segmented AP counter + «Оборона» + «След. отряд (Tab)»
    // Decoupled signature (`_lastBlSig`) so hover/delta churn in #assault-weapon-dock NEVER destroys #btn-squad-dock-next mid-click!
    const curDef = getUnitType(u.typeId);
    const bl = this._el('squad-corner-bl');
    if (bl) {
      const nextDisabled = Boolean(allSquadsSpent || !hasOtherReadySquads || uiState.aiRunning || state.activeTeam !== 'player' || state.over);
      const canDefendNow = Boolean(!curDef?.staticObj && (UnitManager.canUnitActivateDefend(state, u)));
      const blSig = `${lang}|${u.uid}|${u.typeId}|${curHpVal}/${curMaxHpVal}|${curApVal}/${curMaxApVal}|${isAlreadyDefending ? 1 : 0}|${canDefendNow ? 1 : 0}|${nextDisabled ? 1 : 0}|${highlightNextSquad ? 1 : 0}`;
      bl.classList.remove('hidden');
      if (blSig !== this._lastBlSig || bl.childNodes.length === 0) {
        this._lastBlSig = blSig;
        bl.innerHTML = '';
        const hpPct = Math.max(0, Math.min(100, Math.round((curHpVal / curMaxHpVal) * 100)));
        const hpTone = hpPct <= 35 ? ' is-crit' : hpPct <= 65 ? ' is-warn' : '';
        const unitTitle = curDef?.nameKey ? t(lang, curDef.nameKey) : u.typeId;
        const apShortLbl = t(lang, 'squad_hud.ap_short');
        const apSegTotal = Math.max(1, curMaxApVal <= 8 ? curMaxApVal : 8);
        const apSegFilled = curMaxApVal <= 8
          ? Math.max(0, Math.min(apSegTotal, curApVal))
          : Math.max(0, Math.min(apSegTotal, Math.round((curApVal / Math.max(1, curMaxApVal)) * apSegTotal)));
        let apSegHtml = '';
        for (let si = 0; si < apSegTotal; si++) {
          apSegHtml += `<span class="sq-bl-ap-seg${si < apSegFilled ? ' is-filled' : ' is-empty'}"></span>`;
        }

        const meta = document.createElement('div');
        meta.className = 'sq-bl-meta';
        meta.innerHTML =
          `<div class="sq-bl-head">` +
            `<span class="sq-bl-name">${unitTitle}</span>` +
            (isAlreadyDefending ? `<span class="sq-bl-tag">${t(lang, 'squad_dock.defend_active')}</span>` : '') +
          `</div>` +
          `<div class="sq-bl-bar-row">` +
            `${ASSAULT_SVG.hpIco}` +
            `<div id="squad-corner-hp-bar" class="sq-bl-track"><div id="squad-corner-hp-fill" class="sq-bl-fill sq-bl-fill-hp${hpTone}" style="width:${hpPct}%"></div></div>` +
            `<span class="sq-bl-bar-val">${curHpVal}/${curMaxHpVal}</span>` +
          `</div>` +
          `<div class="sq-bl-ap-block${curApVal <= 0 ? ' is-empty' : ''}">` +
            `<div class="sq-bl-ap-head">` +
              `${ASSAULT_SVG.apIco}` +
              `<strong id="squad-corner-ap-count" class="sq-bl-ap-count${curApVal <= 0 ? ' is-empty' : ''}">${curApVal} / ${curMaxApVal} ${apShortLbl}</strong>` +
            `</div>` +
            `<div id="squad-corner-ap-bar" class="sq-bl-ap-segs" data-ap="${curApVal}" data-ap-max="${curMaxApVal}" aria-label="${curApVal} / ${curMaxApVal} ${apShortLbl}">${apSegHtml}</div>` +
          `</div>`;
        bl.appendChild(meta);

        const blActions = document.createElement('div');
        blActions.className = 'sq-bl-actions';

        const defBtn = document.createElement('button');
        defBtn.type = 'button';
        defBtn.id = 'btn-squad-dock-defend';
        defBtn.className = `ass-dock-cmd-btn ass-cmd-defend${isAlreadyDefending ? ' is-active' : ''}`;
        defBtn.disabled = !canDefendNow;
        defBtn.setAttribute('aria-pressed', isAlreadyDefending ? 'true' : 'false');
        defBtn.setAttribute('title', t(lang, isAlreadyDefending ? 'squad_dock.defend_cancel_tip' : 'squad_dock.defend_tip'));
        defBtn.innerHTML = `${ASSAULT_SVG.defend}<span>${t(lang, isAlreadyDefending ? 'squad_dock.defend_active' : 'squad_dock.defend')}</span>`;
        defBtn.addEventListener('click', () => {
          defBtn.blur();
          this.noteSquadHudActivity();
          this.handlers.onUiClick?.();
          this.handlers.onSquadDockDefend?.();
        });
        blActions.appendChild(defBtn);

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.id = 'btn-squad-dock-next';
        nextBtn.className = `ass-dock-cmd-btn ass-cmd-next${highlightNextSquad && !nextDisabled ? ' is-ready-next' : ''}${nextDisabled ? ' is-disabled' : ''}`;
        nextBtn.disabled = nextDisabled;
        nextBtn.setAttribute('title', t(lang, 'squad_dock.next_squad_tip'));
        nextBtn.innerHTML = `${ASSAULT_SVG.nextSquad}<span class="ass-cmd-txt">${t(lang, 'squad_dock.next_squad')}</span><span class="ass-cmd-hk">Tab</span>`;
        nextBtn.addEventListener('click', () => {
          nextBtn.blur();
          this.noteSquadHudActivity();
          this.handlers.onUiClick?.();
          this.handlers.onSquadDockNextSquad?.();
        });
        blActions.appendChild(nextBtn);
        bl.appendChild(blActions);
      }
    }

    // Bottom-Right Corner Utility Footer inside #assault-weapon-dock: discrete 90° orbit (⟲/◎/⟳) + «Конец хода»
    if (dock.childNodes.length > 0) {
      const cmdDiv = document.createElement('div');
      cmdDiv.className = 'ass-dock-div';
      dock.appendChild(cmdDiv);
    }
    const cmdCol = document.createElement('div');
    cmdCol.id = 'squad-dock-cmd';
    cmdCol.className = 'ass-dock-cmd';

    const orbitRow = document.createElement('div');
    orbitRow.id = 'squad-dock-orbit';
    orbitRow.className = 'ass-dock-orbit-row';
    const makeOrbitBtn = (id, labelHtml, tipKey, dir) => {
      const ob = document.createElement('button');
      ob.type = 'button';
      ob.id = id;
      ob.className = `ass-orbit-btn${dir === 0 ? ' ass-orbit-reset' : ''}`;
      ob.setAttribute('title', t(lang, tipKey));
      ob.setAttribute('aria-label', t(lang, tipKey));
      ob.innerHTML = labelHtml;
      if (dir === 0) {
        ob.addEventListener('click', () => {
          ob.blur();
          this.noteSquadHudActivity();
          this.handlers.onUiClick?.();
          this.handlers.onSquadOrbitReset?.();
        });
      } else {
        ob.addEventListener('click', () => {
          ob.blur();
          this.noteSquadHudActivity();
          this.handlers.onUiClick?.();
          this.handlers.onSquadOrbitStep?.(dir * (Math.PI / 4));
        });
      }
      return ob;
    };
    orbitRow.appendChild(makeOrbitBtn('btn-squad-orbit-left', '⟲', 'squad_dock.orbit_left_tip', -1));
    orbitRow.appendChild(makeOrbitBtn('btn-squad-orbit-reset', ASSAULT_SVG.orbitReset, 'squad_dock.orbit_reset_tip', 0));
    orbitRow.appendChild(makeOrbitBtn('btn-squad-orbit-right', '⟳', 'squad_dock.orbit_right_tip', 1));
    cmdCol.appendChild(orbitRow);

    const endTurnSep = document.createElement('div');
    endTurnSep.className = 'ass-dock-cmd-sep';
    cmdCol.appendChild(endTurnSep);

    const endBtn = document.createElement('button');
    endBtn.type = 'button';
    endBtn.id = 'btn-squad-dock-endturn';
    endBtn.className = `ass-dock-cmd-btn ass-cmd-endturn${highlightEndTurn ? ' is-ready-endturn' : ''}`;
    endBtn.disabled = Boolean(uiState.aiRunning || state.activeTeam !== 'player' || state.over);
    endBtn.setAttribute('title', t(lang, 'squad_dock.end_turn_tip'));
    endBtn.innerHTML = `${ASSAULT_SVG.endTurn}<span>${t(lang, 'squad_dock.end_turn')}</span>`;
    endBtn.addEventListener('click', () => {
      endBtn.blur();
      this.noteSquadHudActivity();
      this.handlers.onUiClick?.();
      this.handlers.onSquadDockEndTurn?.();
    });
    cmdCol.appendChild(endBtn);
    dock.appendChild(cmdCol);
    this._renderSquadAllyList(state, uiState, u, dock);
  }

  /**
   * Step 11/12: Pure icon-only clickable Illumination Flare & Smoke Grenade buttons in the
   * bottom-right weapon dock with tiny cost badge (`1 ОД` / `1 AP`), clear hover/active states,
   * and localized tooltips (ZERO verbose labels on the buttons!).
   */
  _appendDockFlareSmokeButtons(container, state, u, lang) {
    if (!container || !state || !u) return;
    const apShort = t(lang, 'squad_hud.ap_short');
    const actMode = state.activeActionMode || 'normal';

    if (getSmokeRange(state, u)) {
      const smokeReady = canUseSmoke(state, u);
      const smokeActive = actMode === 'smoke';
      const sb = document.createElement('button');
      sb.type = 'button';
      sb.id = 'btn-dock-smoke';
      sb.className = `ass-dock-ico-btn ass-ico-smoke${smokeActive ? ' is-active' : ''}${!smokeReady && !smokeActive ? ' is-disabled' : ''}`;
      sb.disabled = !smokeReady && !smokeActive;
      sb.setAttribute('aria-pressed', smokeActive ? 'true' : 'false');
      const smokeTip = (u.smokeCooldown || 0) > 0
        ? t(lang, 'dock.smoke_cd_tip', { turns: u.smokeCooldown })
        : t(lang, 'dock.smoke_tip');
      sb.setAttribute('title', smokeTip);
      sb.setAttribute('aria-label', smokeTip);
      sb.innerHTML = `${ASSAULT_SVG.dockSmoke}<span class="ass-ico-ap">1 ${apShort}</span>`;
      sb.addEventListener('click', () => {
        sb.blur();
        this.noteSquadHudActivity();
        this.handlers.onUiClick?.();
        this.handlers.onToggleDockSmoke?.();
      });
      container.appendChild(sb);
    }
  }

  _hideSquadAllyList() {
    const el = this._el('squad-ally-list');
    if (el) {
      el.classList.add('hidden');
      el.innerHTML = '';
    }
    this._lastSquadAllySig = '';
    this._squadAllyArrowRefs = [];
  }

  /**
   * Step 8/8: Compact Division-style nearby allied squads panel in the bottom-right corner
   * cleanly anchored above #assault-weapon-dock (callsign, mini HP bar, AP badge, live camera-relative arrow,
   * click to switch squad, 0 overlap across 720p..1080p in RU/EN).
   */
  _renderSquadAllyList(state, uiState, activeUnit, dockEl) {
    const wrap = this._el('squad-ally-list');
    if (!wrap) return;
    if (!state || !activeUnit || !uiState?.squadCamActive || uiState?.cinemaDemoActive || state.over) {
      this._hideSquadAllyList();
      return;
    }
    const lang = state.lang || this.lang || 'ru';
    const allies = [];
    const units = state.units || [];
    for (let i = 0; i < units.length; i++) {
      const a = units[i];
      if (!a || !a.alive || a.team !== 'player' || a.uid === activeUnit.uid || a.embarkedInId != null) continue;
      const aDef = getUnitType(a.typeId);
      if (aDef?.staticObj) continue;
      const dist = Math.hypot(a.x - activeUnit.x, a.y - activeUnit.y);
      allies.push({ u: a, def: aDef, dist, ready: (a.ap || 0) > 0 && !a.critWounded ? 1 : 0 });
    }
    if (allies.length === 0) {
      this._hideSquadAllyList();
      return;
    }
    // Prioritize ready allies with AP > 0 first, then nearest distance, so distant ready squads NEVER vanish from the list!
    allies.sort((a, b) => (b.ready - a.ready) || (a.dist - b.dist) || (a.u.uid - b.u.uid));
    const shown = allies.slice(0, 4);
    const dockH = Math.max(158, dockEl?.offsetHeight || 208);
    const winH = typeof window !== 'undefined' ? (window.innerHeight || 720) : 720;
    const estListH = shown.length * 34 + Math.max(0, shown.length - 1) * 4;
    const maxSafeBottom = Math.max(170, winH - estListH - 58);
    const bottomPx = Math.min(dockH + 20, maxSafeBottom);
    // Attach single persistent delegated click handler on #squad-ally-list so DOM refreshes NEVER swallow a click!
    if (!wrap._allyDelegatedBound) {
      wrap._allyDelegatedBound = true;
      wrap.addEventListener('click', (ev) => {
        const row = ev.target?.closest?.('.sq-ally-row');
        if (!row) return;
        const uidVal = Number(row.dataset.allyUid);
        if (!Number.isFinite(uidVal)) return;
        row.blur?.();
        this.noteSquadHudActivity();
        this.handlers.onUiClick?.();
        this.handlers.onSelectUnit?.(uidVal, { forceCenter: true });
      });
    }
    // Exclude bottomPx jitter from innerHTML rebuild signature — adjust style.bottom directly in-place!
    const sig = `${lang}|${activeUnit.uid}|` + shown.map(({ u: a, dist }) => {
      const aDefFlag = Boolean(uiState.heldUnitIds?.has?.(a.uid) || (a.entrenched && (a.ap || 0) <= 0));
      return `${a.uid}:${a.hp}/${a.maxHp}:${a.ap || 0}:${aDefFlag ? 1 : 0}:${a.bleeding ? 1 : 0}:${Math.round(dist * 10)}:${a.x},${a.y}`;
    }).join(',');
    this._squadAllyUnitId = activeUnit.uid;
    wrap.style.bottom = `${bottomPx}px`;
    if (sig === this._lastSquadAllySig && !wrap.classList.contains('hidden') && wrap.childNodes.length > 0) {
      return;
    }
    this._lastSquadAllySig = sig;
    wrap.classList.remove('hidden');
    wrap.innerHTML = '';
    this._squadAllyArrowRefs = [];

    const unitM = lang === 'ru' ? 'м' : 'm';
    const apShort = t(lang, 'squad_hud.ap_short');
    for (let i = 0; i < shown.length; i++) {
      const { u: ally, def: aDef, dist } = shown[i];
      const maxHp = Math.max(1, ally.maxHp || aDef?.hp || 100);
      const hpVal = Math.max(0, Math.round(ally.hp || 0));
      const hpPct = Math.max(0, Math.min(100, Math.round((hpVal / maxHp) * 100)));
      const hpCls = hpPct <= 35 ? ' is-crit' : hpPct <= 65 ? ' is-warn' : '';
      const apVal = ally.ap || 0;
      const isDef = Boolean(uiState.heldUnitIds?.has?.(ally.uid) || (ally.entrenched && apVal <= 0));
      const label = ally.callsign || (aDef?.nameKey ? t(lang, aDef.nameKey) : ally.typeId);
      const distMeters = Math.max(5, Math.round(dist * 15));

      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `sq-ally-row${apVal <= 0 ? ' is-spent' : ''}${hpPct <= 45 ? ' is-low-hp' : ''}`;
      btn.dataset.allyUid = String(ally.uid);
      btn.style.animationDelay = `${i * 28}ms`;
      btn.setAttribute('title', `${label} · ${hpVal}/${maxHp} · ${apVal} ${apShort}`);
      btn.innerHTML =
        `<span class="sq-ally-dir" aria-hidden="true">${ASSAULT_SVG.allyArrow}</span>` +
        `<span class="sq-ally-mid">` +
          `<span class="sq-ally-top">` +
            `<span class="sq-ally-name">${label}</span>` +
            `<span class="sq-ally-dist">${distMeters}${unitM}</span>` +
          `</span>` +
          `<span class="sq-ally-hp-row">` +
            `<span class="sq-ally-hp-track"><span class="sq-ally-hp-fill${hpCls}" style="width:${hpPct}%"></span></span>` +
            `<span class="sq-ally-hp-num">${hpVal}</span>` +
          `</span>` +
        `</span>` +
        `<span class="sq-ally-ap${isDef ? ' is-def' : apVal <= 0 ? ' is-empty' : ''}">${apVal}</span>`;
      wrap.appendChild(btn);
      const arrowEl = btn.querySelector('.sq-ally-arrow');
      if (arrowEl) {
        this._squadAllyArrowRefs.push({ el: arrowEl, uid: ally.uid, x: ally.x, y: ally.y, deg: null });
      }
    }
  }

  /**
   * Step 8/8: Fast per-frame rotation of nearby allied squad bearing arrows relative to live SquadCam 360° orbit
   * (3° deadzone -> zero DOM churn when camera is still).
   */
  syncSquadAllyDirections(renderer3d, state, active = false) {
    const refs = this._squadAllyArrowRefs;
    if (!active || !renderer3d || !state || !Array.isArray(refs) || refs.length === 0) return;
    const vm = renderer3d.camera?.viewMat;
    if (!vm || vm.length < 16) return;
    // Column-major view matrix: right = (vm[0], vm[8]), forward = (-vm[2], -vm[10])
    const fLen = Math.hypot(-vm[2], -vm[10]);
    if (fLen < 0.001) return;
    const fwdX = -vm[2] / fLen;
    const fwdZ = -vm[10] / fLen;
    const rightX = -fwdZ;
    const rightZ = fwdX;

    let sel = getSelectedUnit(state);
    if ((!sel || !sel.alive) && this._squadAllyUnitId != null && Array.isArray(state.units)) {
      sel = state.units.find((u) => u && u.alive && u.uid === this._squadAllyUnitId) || null;
    }
    if (!sel || !sel.alive) return;
    const ux = sel.x;
    const uy = sel.y;

    for (let i = 0; i < refs.length; i++) {
      const r = refs[i];
      const dx = r.x - ux;
      const dz = r.y - uy;
      if (dx === 0 && dz === 0) continue;
      const dotFwd = dx * fwdX + dz * fwdZ;
      const dotRight = dx * rightX + dz * rightZ;
      const deg = Math.round(Math.atan2(dotRight, dotFwd) * 57.2957795);
      let diff = r.deg === null ? 999 : Math.abs(deg - r.deg);
      if (diff > 180 && r.deg !== null) diff = 360 - diff;
      if (diff >= 2) {
        r.deg = deg;
        r.el.style.transform = `rotate(${deg}deg)`;
      }
    }
  }

  /**
   * Top-Left Corner (#squad-corner-tl): compact Tab toggle for on-demand full roster/tactical summary
   * paired cleanly beside #btn-squad-hq-beacon (Fire Support). Zero side-panel clutter in SquadCam!
   */
  _renderSquadTopLeftCorner(state, uiState) {
    const tl = this._el('squad-corner-tl');
    const rWrap = this._el('squad-roster-btn-wrap');
    if (!tl || !rWrap) return;
    const lang = state?.lang || this.lang || 'ru';
    const showTl = Boolean(
      state &&
      !state.over &&
      !uiState?.cinemaDemoActive &&
      uiState?.squadCamActive
    );
    if (!showTl) {
      tl.classList.add('hidden');
      rWrap.innerHTML = '';
      this._lastRosterBtnSig = '';
      const sp = this._el('squad-storm-pill');
      if (sp) sp.classList.add('hidden');
      this._lastStormPillSig = '';
      return;
    }
    tl.classList.remove('hidden');
    this._renderSquadStormPill(state, lang);
    const isOpen = Boolean(uiState?.squadRosterOpen);
    const sig = `${lang}|${isOpen ? 1 : 0}`;
    if (sig === this._lastRosterBtnSig && rWrap.childNodes.length > 0) return;
    this._lastRosterBtnSig = sig;
    rWrap.innerHTML = '';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-squad-roster-toggle';
    btn.className = `squad-roster-toggle-btn${isOpen ? ' is-open' : ''}`;
    btn.setAttribute('aria-expanded', isOpen ? 'true' : 'false');
    btn.setAttribute('title', t(lang, 'squad_hud.roster_tip'));
    btn.innerHTML =
      `<svg class="sq-roster-ico" viewBox="0 0 18 18" width="14" height="14" aria-hidden="true">` +
        `<path d="M3 4.5h12M3 9h12M3 13.5h8" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/>` +
      `</svg>` +
      `<span class="sq-roster-lbl">${t(lang, 'squad_hud.roster_btn')}</span>` +
      `<span class="sq-roster-hk">Tab</span>`;
    btn.addEventListener('click', () => {
      btn.blur();
      this.noteSquadHudActivity();
      this.handlers.onUiClick?.();
      if (uiState) uiState.squadRosterOpen = !uiState.squadRosterOpen;
      const gs = this._el('game-screen');
      if (gs) gs.classList.toggle('squad-roster-open', Boolean(uiState?.squadRosterOpen));
      this._lastRosterBtnSig = '';
      this._renderSquadTopLeftCorner(state, uiState);
      this.syncSquadHudAutoDim(state, uiState, true);
    });
    rWrap.appendChild(btn);
  }

  /**
   * Step 10/12: Slim translucent ash/fog squall counter pill tucked cleanly under
   * «Таб · Сводка» / «Огневая поддержка» in #squad-corner-tl (RU/EN 100%, 0 text walls).
   */
  _renderSquadStormPill(state, lang) {
    const pill = this._el('squad-storm-pill');
    if (!pill || !state) return;
    const storm = state.ashStorm || { phase: 'calm', turnsUntil: 3, turnsRemaining: 0 };
    const phase = storm.phase || 'calm';
    const turns = phase === 'active'
      ? Math.max(1, storm.turnsRemaining || 1)
      : Math.max(1, storm.turnsUntil || 1);
    const sig = `${lang}|${phase}|${turns}`;
    if (sig === this._lastStormPillSig && !pill.classList.contains('hidden')) return;
    this._lastStormPillSig = sig;
    pill.classList.remove('hidden', 'is-warning', 'is-active');
    if (phase === 'warning') pill.classList.add('is-warning');
    else if (phase === 'active') pill.classList.add('is-active');
    const lblKey = phase === 'active'
      ? 'storm.pill_active'
      : phase === 'warning'
        ? 'storm.pill_warn'
        : 'storm.pill_calm';
    const tipKey = phase === 'active'
      ? 'storm.tip_active'
      : phase === 'warning'
        ? 'storm.tip_warn'
        : 'storm.tip_calm';
    const tipText = t(lang, tipKey, { turns });
    pill.setAttribute('title', tipText);
    pill.setAttribute('aria-label', tipText);
    pill.dataset.stormPhase = phase;
    pill.innerHTML =
      `<svg class="sq-storm-ico" viewBox="0 0 18 18" width="12" height="12" aria-hidden="true">` +
        `<path d="M2.5 6.5h8.2a2.1 2.1 0 1 0-1.9-3" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/>` +
        `<path d="M2.5 9.6h11.3a1.9 1.9 0 1 1-1.7 2.7" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round"/>` +
        `<path d="M2.5 12.8h6.2" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" opacity="0.78"/>` +
      `</svg>` +
      `<span class="sq-storm-txt">${t(lang, lblKey, { turns })}</span>`;
  }

  _bindSquadHudCornerHoverOnce() {
    if (this._squadHudHoverBound || typeof document === 'undefined') return;
    this._squadHudHoverBound = true;
    this._squadHudHoverCount = 0;
    const ids = ['squad-corner-tl', 'squad-corner-bl', 'squad-ally-list', 'assault-weapon-dock', 'map-corner-cam'];
    for (let i = 0; i < ids.length; i++) {
      const el = document.getElementById(ids[i]);
      if (!el) continue;
      el.addEventListener('mouseenter', () => {
        this._squadHudHoverCount = Math.max(1, (this._squadHudHoverCount || 0) + 1);
        this.noteSquadHudActivity();
      });
      el.addEventListener('mouseleave', () => {
        this._squadHudHoverCount = Math.max(0, (this._squadHudHoverCount || 0) - 1);
      });
    }
  }

  noteSquadHudActivity() {
    this._squadHudLastActivityMs = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (this._lastSquadHudDimState) {
      this._lastSquadHudDimState = false;
      this._el('cv-wrap')?.classList.remove('is-squad-hud-dim');
    }
  }

  /**
   * Gentle corner-HUD auto-dimming in calm SquadCam idle (~2.8s); immediately wakes to 100%
   * on enemy hover, weapon selection/action, picker/roster open, or corner hover (0 GC!).
   */
  syncSquadHudAutoDim(state, uiState, active = false) {
    const cvWrap = this._el('cv-wrap');
    if (!cvWrap) return false;
    this._bindSquadHudCornerHoverOnce();
    if (!active) {
      if (this._lastSquadHudDimState) {
        this._lastSquadHudDimState = false;
        cvWrap.classList.remove('is-squad-hud-dim');
      }
      return false;
    }
    const now = typeof performance !== 'undefined' ? performance.now() : Date.now();
    if (!this._squadHudLastActivityMs) this._squadHudLastActivityMs = now;
    const hoverEnemy = Boolean(uiState?.hoveredEnemy && uiState.hoveredEnemy.alive);
    const hasOpenOverlay = Boolean(uiState?.squadHqPickerOpen || uiState?.squadRosterOpen);
    const activeSpecialMode = Boolean(
      state?.activeActionMode &&
      state.activeActionMode !== 'normal' &&
      state.activeActionMode !== 'fire_mode'
    );
    const recentWeaponTs = uiState?.lastWeaponSelectTs ? (Date.now() - uiState.lastWeaponSelectTs < 2800) : false;
    const recentActivity = (now - this._squadHudLastActivityMs) < 2800;
    const shouldStayBright = Boolean(
      (this._squadHudHoverCount || 0) > 0 ||
      hoverEnemy ||
      hasOpenOverlay ||
      activeSpecialMode ||
      recentWeaponTs ||
      recentActivity
    );
    const wantDim = !shouldStayBright;
    if (wantDim !== this._lastSquadHudDimState) {
      this._lastSquadHudDimState = wantDim;
      cvWrap.classList.toggle('is-squad-hud-dim', wantDim);
    }
    return wantDim;
  }

  /**
   * Compact clickable "Fire Support" beacon in top-left corner of #cv-wrap during SquadCam
   * whenever >= 1 HQ fire-support asset (cruise missile / artillery / satellite) is ready.
   * Zero overlap with #assault-weapon-dock, #map-corner-cam, #minimap, or #hq-strip across 1280x720..1920x1080.
   */
  _renderSquadHqBeacon(state, uiState) {
    const wrap = this._el('squad-hq-beacon-wrap');
    if (!wrap) return;
    const canShowCtx = Boolean(
      state &&
      !state.over &&
      state.activeTeam === 'player' &&
      !uiState?.aiRunning &&
      !uiState?.cinemaDemoActive &&
      uiState?.squadCamActive
    );
    if (!canShowCtx) {
      wrap.classList.add('hidden');
      wrap.innerHTML = '';
      this._lastHqBeaconSig = '';
      if (uiState) uiState.squadHqPickerOpen = false;
      return;
    }

    const lang = state.lang || this.lang || 'ru';
    const playerHq = (state.units || []).find((u) => u && u.team === 'player' && u.typeId === 'hq_bunker');
    const commsOnline =
      !playerHq ||
      (playerHq.alive && playerHq.hp >= Math.ceil((playerHq.maxHp || GAME_CONSTANTS.HQ_BUNKER_HP || 450) * (GAME_CONSTANTS.HQ_COMMS_THRESHOLD ?? 0.5)));
    const hommHq = getHommHqState(state);

    const readyDefs = [];
    if (commsOnline && hommHq.ordersLeft >= 1) {
      for (const def of Object.values(HQ_SUPPORT)) {
        const slot = state.hqSupport?.player?.[def.id] || { charges: 0, cooldownLeft: 0 };
        const cost = getHqOrderCost(def.id);
        const canUse =
          hommHq.supplyPoints >= cost &&
          slot.charges > 0 &&
          (slot.cooldownLeft || 0) === 0 &&
          (typeof uiState.canUseHq === 'function' ? uiState.canUseHq(def.id) : true);
        if (canUse) {
          readyDefs.push({ def, charges: slot.charges, cost });
        }
      }
    }

    if (readyDefs.length === 0) {
      wrap.classList.add('hidden');
      wrap.innerHTML = '';
      this._lastHqBeaconSig = '';
      if (uiState) uiState.squadHqPickerOpen = false;
      return;
    }

    const pickerOpen = Boolean(uiState.squadHqPickerOpen);
    const sig = `${lang}|${readyDefs.map((r) => `${r.def.id}:${r.charges}:${r.cost}`).join(',')}|${pickerOpen ? 1 : 0}`;
    if (sig === this._lastHqBeaconSig && !wrap.classList.contains('hidden') && wrap.childNodes.length > 0) {
      return;
    }
    this._lastHqBeaconSig = sig;
    wrap.classList.remove('hidden');
    wrap.innerHTML = '';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-squad-hq-beacon';
    btn.className = `squad-hq-beacon-btn${pickerOpen ? ' is-open' : ''}`;
    btn.setAttribute('aria-expanded', pickerOpen ? 'true' : 'false');
    btn.setAttribute('title', t(lang, 'squad_hq.beacon_tip', { n: readyDefs.length }));
    btn.innerHTML = `${ASSAULT_SVG.fireSupport}<span class="squad-hq-lbl">${t(lang, 'squad_hq.beacon_label')}</span><span class="squad-hq-count">${readyDefs.length}</span>`;
    btn.addEventListener('click', () => {
      btn.blur();
      this.handlers.onUiClick?.();
      uiState.squadHqPickerOpen = !uiState.squadHqPickerOpen;
      const strip = this._el('hq-strip');
      if (strip) {
        strip.classList.remove('hq-strip-attention');
        void strip.offsetWidth;
        strip.classList.add('hq-strip-attention');
        if (this._hqStripAttnTimer) clearTimeout(this._hqStripAttnTimer);
        this._hqStripAttnTimer = setTimeout(() => strip.classList.remove('hq-strip-attention'), 1600);
      }
      this._lastHqBeaconSig = '';
      this._renderSquadHqBeacon(state, uiState);
    });
    wrap.appendChild(btn);

    if (pickerOpen) {
      const picker = document.createElement('div');
      picker.id = 'squad-hq-picker';
      picker.className = 'squad-hq-picker';
      picker.setAttribute('role', 'menu');
      const hdr = document.createElement('div');
      hdr.className = 'squad-hq-picker-hdr';
      hdr.textContent = t(lang, 'squad_hq.picker_title');
      picker.appendChild(hdr);
      for (const item of readyDefs) {
        const ib = document.createElement('button');
        ib.type = 'button';
        ib.id = `btn-squad-hq-pick-${item.def.id}`;
        ib.className = 'squad-hq-pick-btn';
        ib.setAttribute('role', 'menuitem');
        ib.setAttribute('title', t(lang, `hq.${item.def.id}.tooltip`));
        ib.innerHTML = `<span class="squad-hq-pick-name">${t(lang, item.def.nameKey)}</span><span class="squad-hq-pick-meta">×${item.charges}</span>`;
        ib.addEventListener('click', () => {
          ib.blur();
          uiState.squadHqPickerOpen = false;
          this.handlers.onUiClick?.();
          this.handlers.onActivateHq?.(item.def.id);
        });
        picker.appendChild(ib);
      }
      wrap.appendChild(picker);
    }
  }

  _renderSquadIntelMapButton(state, uiState = {}) {
    if (typeof document === 'undefined') return;
    const cvWrap = this._el('cv-wrap');
    if (!cvWrap) return;
    let wrap = this._el('squad-intel-map-wrap');
    if (!wrap) {
      wrap = document.createElement('div');
      wrap.id = 'squad-intel-map-wrap';
      wrap.className = 'squad-intel-map-wrap hidden';
      cvWrap.appendChild(wrap);
    }
    const found = uiState?.foundIntelMap || null;
    const showBtn = Boolean(
      found &&
      state &&
      !state.over &&
      !uiState.cinemaDemoActive &&
      !uiState.isPanorama &&
      !uiState.flyoverActive
    );
    if (!showBtn) {
      wrap.classList.add('hidden');
      this._lastIntelMapBtnSig = 'hidden';
      return;
    }
    const lang = state.lang || this.lang || 'ru';
    const sig = `${lang}|${found.poiId || ''}|${found.x},${found.y}`;
    if (sig === this._lastIntelMapBtnSig && !wrap.classList.contains('hidden') && wrap.childNodes.length > 0) {
      return;
    }
    this._lastIntelMapBtnSig = sig;
    wrap.classList.remove('hidden');
    wrap.innerHTML = '';

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.id = 'btn-squad-intel-map';
    btn.className = 'squad-intel-map-btn';
    btn.setAttribute('title', t(lang, 'intel_map.btn_tip'));
    btn.innerHTML =
      `<svg class="squad-intel-map-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">` +
      `<polygon points="3 6 9 3 15 6 21 3 21 18 15 21 9 18 3 21 3 6"/>` +
      `<line x1="9" y1="3" x2="9" y2="18"/><line x1="15" y1="6" x2="15" y2="21"/>` +
      `<circle cx="12" cy="11" r="2.2" stroke="#dc2626" fill="rgba(220,38,38,0.28)"/>` +
      `</svg>` +
      `<span class="squad-intel-map-lbl">${t(lang, 'intel_map.btn_label')}</span>`;
    btn.addEventListener('click', () => {
      btn.blur();
      this.handlers.onOpenIntelMap?.(found);
    });
    wrap.appendChild(btn);
  }

  _buildIntelMapSvg(lang, data) {
    const px = Number.isFinite(data?.x) ? data.x : 2;
    const py = Number.isFinite(data?.y) ? data.y : 8;
    const cx = Number.isFinite(data?.centerX) ? data.centerX : 6;
    const cy = Number.isFinite(data?.centerY) ? data.centerY : 5;
    // Map logical grid coords cleanly into the 640x360 inline SVG quarter schematic
    const mapX = (gx) => Math.round(74 + Math.max(0, Math.min(13, gx)) * 37.5);
    const mapY = (gy) => Math.round(46 + Math.max(0, Math.min(11, gy)) * 25.5);
    const poiSvgX = mapX(px);
    const poiSvgY = mapY(py);
    const secSvgX = mapX(cx);
    const secSvgY = mapY(cy);
    const routeTxt = t(lang, 'intel_map.mark_route');
    const ambushTxt = t(lang, 'intel_map.mark_ambush');
    const knpTxt = t(lang, 'intel_map.mark_knp');
    const hqTxt = t(lang, 'intel_map.mark_hq');
    const northLbl = lang === 'en' ? 'N' : 'С';

    return `
      <svg id="intel-map-svg" class="intel-map-svg" viewBox="0 0 640 360" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${t(lang, 'intel_map.title')}">
        <defs>
          <pattern id="imap-grid" width="80" height="60" patternUnits="userSpaceOnUse">
            <path d="M 80 0 L 0 0 0 60" fill="none" stroke="#6b5d46" stroke-width="0.7" stroke-opacity="0.38"/>
          </pattern>
          <pattern id="imap-hatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(42)">
            <line x1="0" y1="0" x2="0" y2="8" stroke="#b91c1c" stroke-width="1.6" stroke-opacity="0.58"/>
          </pattern>
          <marker id="imap-arrow" viewBox="0 0 10 10" refX="7" refY="5" markerWidth="6.5" markerHeight="6.5" orient="auto-start-reverse">
            <path d="M 0 1 L 9 5 L 0 9 z" fill="#b91c1c"/>
          </marker>
        </defs>

        <!-- Aged paper map ground + coffee/moisture wear rings -->
        <rect x="0" y="0" width="640" height="360" fill="#d9ceb2"/>
        <ellipse cx="145" cy="92" rx="68" ry="44" fill="#c8d2dc" fill-opacity="0.22"/>
        <ellipse cx="525" cy="278" rx="84" ry="52" fill="#8a949e" fill-opacity="0.20"/>
        <circle cx="548" cy="76" r="34" fill="none" stroke="#856542" stroke-width="3.2" stroke-opacity="0.20"/>
        <rect x="34" y="24" width="572" height="304" fill="url(#imap-grid)" stroke="#4c3e2b" stroke-width="1.6"/>

        <!-- Grid coordinate labels (A-G / 1-5) -->
        <g fill="#4c3e2b" font-family="monospace" font-size="10" font-weight="700" opacity="0.82">
          <text x="68" y="18">A</text><text x="148" y="18">B</text><text x="228" y="18">C</text>
          <text x="308" y="18">D</text><text x="388" y="18">E</text><text x="468" y="18">F</text><text x="548" y="18">G</text>
          <text x="16" y="60">01</text><text x="16" y="120">02</text><text x="16" y="180">03</text>
          <text x="16" y="240">04</text><text x="16" y="300">05</text>
        </g>

        <!-- Hand-inked topographical contour lines & main avenues -->
        <g fill="none" stroke="#7d6c52" stroke-width="0.9" stroke-opacity="0.45">
          <path d="M 38 286 Q 170 256, 310 264 T 602 222"/>
          <path d="M 38 140 Q 210 112, 370 132 T 602 98"/>
          <path d="M 102 28 L 102 324 M 262 28 L 262 324 M 422 28 L 422 324 M 38 192 L 602 192" stroke="#5b4d39" stroke-width="2.2" stroke-dasharray="6 4" stroke-opacity="0.34"/>
        </g>

        <!-- Quarter city building footprints & ruin blocks -->
        <g fill="#6d604a" fill-opacity="0.36" stroke="#3d3325" stroke-width="1.4">
          <rect x="52" y="42" width="42" height="58"/>
          <rect x="52" y="114" width="42" height="62"/>
          <rect x="118" y="42" width="66" height="44"/>
          <rect x="118" y="102" width="54" height="72"/>
          <rect x="192" y="54" width="56" height="58"/>
          <rect x="192" y="128" width="56" height="48"/>
          <rect x="280" y="44" width="64" height="52"/>
          <rect x="356" y="44" width="52" height="68"/>
          <rect x="282" y="114" width="60" height="62"/>
          <rect x="356" y="126" width="52" height="50"/>
          <rect x="440" y="48" width="66" height="58"/>
          <rect x="520" y="48" width="64" height="54"/>
          <rect x="440" y="122" width="70" height="56"/>
          <rect x="524" y="118" width="60" height="62"/>
          <rect x="122" y="210" width="64" height="48"/>
          <rect x="204" y="214" width="48" height="54"/>
          <rect x="284" y="210" width="70" height="54"/>
          <rect x="368" y="214" width="44" height="52"/>
          <rect x="442" y="208" width="76" height="56"/>
        </g>

        <!-- Red grease-pencil ambush kill-zone sectors (hatched ovals) -->
        <g>
          <ellipse cx="316" cy="144" rx="52" ry="34" fill="url(#imap-hatch)" stroke="#b91c1c" stroke-width="2.4" stroke-dasharray="7 4"/>
          <ellipse cx="478" cy="148" rx="46" ry="30" fill="url(#imap-hatch)" stroke="#b91c1c" stroke-width="2.2" stroke-dasharray="6 4"/>
          <text x="316" y="103" text-anchor="middle" fill="#991b1b" font-family="system-ui, sans-serif" font-size="11" font-weight="900">${ambushTxt}</text>
        </g>

        <!-- Red grease-pencil breakthrough route arrow from start street into quarter -->
        <g fill="none" stroke="#b91c1c" stroke-linecap="round">
          <path d="M 104 308 C 106 254, 152 240, 178 196 C 204 152, 232 146, 266 106" stroke-width="3.2" stroke-dasharray="9 5" marker-end="url(#imap-arrow)"/>
          <path d="M 266 106 C 314 78, 378 78, 434 74" stroke-width="2.6" stroke-dasharray="7 5" marker-end="url(#imap-arrow)"/>
        </g>
        <text x="150" y="284" fill="#991b1b" font-family="system-ui, sans-serif" font-size="11" font-weight="900" transform="rotate(-11 150 284)">${routeTxt}</text>

        <!-- Strongpoint crosshair (red pencil) -->
        <g stroke="#991b1b" stroke-width="2.2" fill="none">
          <circle cx="474" cy="76" r="16"/>
          <line x1="452" y1="76" x2="496" y2="76"/>
          <line x1="474" y1="54" x2="474" y2="98"/>
        </g>
        <text x="474" y="42" text-anchor="middle" fill="#991b1b" font-family="system-ui, sans-serif" font-size="10.5" font-weight="900">${hqTxt}</text>

        <!-- Dynamic recovered KNP / Intel POI circle & revealed sector pin -->
        <g>
          <circle cx="${poiSvgX}" cy="${poiSvgY}" r="14" fill="rgba(185,28,28,0.14)" stroke="#b91c1c" stroke-width="2.6"/>
          <circle cx="${poiSvgX}" cy="${poiSvgY}" r="3.5" fill="#b91c1c"/>
          <text x="${Math.min(520, Math.max(96, poiSvgX))}" y="${Math.max(44, poiSvgY - 19)}" text-anchor="middle" fill="#7f1d1d" font-family="system-ui, sans-serif" font-size="10.5" font-weight="900">${knpTxt} [${px},${py}]</text>
          <circle cx="${secSvgX}" cy="${secSvgY}" r="22" fill="none" stroke="#1d4ed8" stroke-width="1.8" stroke-dasharray="4 3" opacity="0.72"/>
        </g>

        <!-- Hand-inked compass rose & scale bar -->
        <g transform="translate(568 286)" stroke="#3d3325" fill="#3d3325">
          <circle cx="0" cy="0" r="18" fill="none" stroke-width="1.2" opacity="0.75"/>
          <polygon points="0,-16 4,-2 0,-5 -4,-2" fill="#991b1b" stroke="none"/>
          <polygon points="0,16 3,2 0,5 -3,2" fill="#3d3325" stroke="none" opacity="0.7"/>
          <text x="0" y="-20" text-anchor="middle" font-family="monospace" font-size="10" font-weight="900" stroke="none">${northLbl}</text>
        </g>
        <g transform="translate(46 336)" stroke="#3d3325" fill="#3d3325" font-family="monospace" font-size="9" font-weight="700">
          <line x1="0" y1="6" x2="100" y2="6" stroke-width="2"/>
          <line x1="0" y1="2" x2="0" y2="10" stroke-width="1.6"/>
          <line x1="50" y1="3" x2="50" y2="9" stroke-width="1.4"/>
          <line x1="100" y1="2" x2="100" y2="10" stroke-width="1.6"/>
          <text x="0" y="19" stroke="none">0m</text><text x="42" y="19" stroke="none">50m</text><text x="90" y="19" stroke="none">100m</text>
        </g>
      </svg>
    `;
  }

  _ensureIntelMapModal() {
    if (typeof document === 'undefined') return null;
    let modal = this._el('intel-map-modal');
    if (!modal) {
      modal = document.createElement('div');
      modal.id = 'intel-map-modal';
      modal.className = 'intel-map-modal hidden';
      modal.setAttribute('role', 'dialog');
      modal.setAttribute('aria-modal', 'true');
      modal.addEventListener('click', (e) => {
        if (e.target === modal) {
          this.handlers.onCloseIntelMap?.();
        }
      });
      document.body.appendChild(modal);
    }
    return modal;
  }

  _populateIntelMapModal(data, state) {
    const modal = this._ensureIntelMapModal();
    if (!modal) return;
    const lang = state?.lang || this.lang || 'ru';
    const px = Number.isFinite(data?.x) ? data.x : 2;
    const py = Number.isFinite(data?.y) ? data.y : 8;
    const tiles = Number.isFinite(data?.revealedTiles) ? data.revealedTiles : 18;
    modal.innerHTML = `
      <div class="intel-map-sheet" id="intel-map-sheet">
        <div class="intel-map-header">
          <div class="intel-map-title-block">
            <div class="intel-map-title" id="intel-map-title">${t(lang, 'intel_map.title')}</div>
            <div class="intel-map-subtitle">${t(lang, 'intel_map.subtitle')}</div>
          </div>
          <div class="intel-map-stamp">${t(lang, 'intel_map.stamp')}</div>
          <button type="button" id="btn-intel-map-close" class="intel-map-close-btn" aria-label="${t(lang, 'intel_map.close_hint')}">×</button>
        </div>
        <div class="intel-map-svg-wrap">
          ${this._buildIntelMapSvg(lang, data)}
        </div>
        <div class="intel-map-notes">
          <div class="intel-map-note-item">${t(lang, 'intel_map.note_1')}</div>
          <div class="intel-map-note-item">${t(lang, 'intel_map.note_2')}</div>
          <div class="intel-map-note-item">${t(lang, 'intel_map.note_3', { tiles, x: px, y: py })}</div>
        </div>
        <div class="intel-map-footer">${t(lang, 'intel_map.close_hint')}</div>
      </div>
    `;
    const closeBtn = modal.querySelector('#btn-intel-map-close');
    if (closeBtn) {
      closeBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        closeBtn.blur();
        this.handlers.onCloseIntelMap?.();
      });
    }
  }

  openIntelMapModal(data, state, _uiState = null) {
    const modal = this._ensureIntelMapModal();
    if (!modal) return false;
    this._intelMapData = data || {};
    this._populateIntelMapModal(this._intelMapData, state);
    modal.classList.remove('hidden');
    return true;
  }

  closeIntelMapModal() {
    const modal = this._el('intel-map-modal');
    if (modal) modal.classList.add('hidden');
    return true;
  }

  isIntelMapOpen() {
    const modal = this._el('intel-map-modal');
    return Boolean(modal && !modal.classList.contains('hidden'));
  }

  hideCombatPreview() {
    this._el('combat-preview')?.classList.add('hidden');
  }

  showTurnSummary(state) {
    const box = this._el('turn-summary');
    const list = this._el('ts-list');
    if (!box || !list || !state) return;
    const lang = state.lang || this.lang;
    this._el('ts-title').textContent = t(lang, 'summary.enemy_turn');

    const events = (state.turnSummary || []).filter((ev) => ev.team === 'enemy' || ev.turn === state.turn - 1 || ev.turn === state.turn);
    if (!events.length) {
      list.innerHTML = `<li>${t(lang, 'summary.no_actions')}</li>`;
    } else {
      list.innerHTML = events
        .slice(-5)
        .map((ev) => {
          const rawParams = ev.params || {};
          const resolved = {};
          for (const [k, v] of Object.entries(rawParams)) {
            if (typeof v === 'string' && (v.startsWith('unit.') || v.startsWith('trait.') || v.startsWith('terrain.') || v.startsWith('status.') || v.startsWith('time.'))) {
              resolved[k] = t(lang, v);
            } else {
              resolved[k] = v;
            }
          }
          if (rawParams.unitKey) resolved.unit = t(lang, rawParams.unitKey);
          if (rawParams.callsignKey) {
            const csBase = t(lang, rawParams.callsignKey);
            const csFull = rawParams.callsignNum >= 2 ? `${csBase}-${rawParams.callsignNum}` : csBase;
            const csQ = lang === 'en' ? `"${csFull}"` : `«${csFull}»`;
            resolved.unit = resolved.unit ? `${csQ} (${resolved.unit})` : csQ;
          }
          if (rawParams.traitKey) resolved.trait = t(lang, rawParams.traitKey);
          if (rawParams.timeKey) resolved.time = t(lang, rawParams.timeKey);
          let summaryKey = ev.key;
          if (summaryKey === 'summary.field_dressing' && typeof rawParams.unitKey === 'string') {
            const mType = rawParams.unitKey.match(/^unit\.([a-z0-9_]+)\.name$/i);
            if (mType) {
              const verbKind = getFieldRecoveryVerbKind(mType[1]);
              if (verbKind === 'maintenance') summaryKey = 'summary.field_maintenance';
              else if (verbKind === 'repair') summaryKey = 'summary.field_repair_self';
            }
          }
          return `<li>- ${t(lang, summaryKey, resolved)}</li>`;
        })
        .join('');
    }
    box.classList.remove('hidden');
    clearTimeout(this._summaryTimer);
    this._summaryTimer = setTimeout(() => box.classList.add('hidden'), 4200);
  }

  renderTutorialText() {
    const lang = this.lang;
    this._el('tut-title').textContent = t(lang, 'tut.title');
    this._el('tut-intro').textContent = t(lang, 'tut.intro');
    this._el('tut-list').innerHTML = `
      <div class="tut-item">${t(lang, 'tut.p1')}</div>
      <div class="tut-item">${t(lang, 'tut.p2')}</div>
      <div class="tut-item">${t(lang, 'tut.p3')}</div>
      <div class="tut-item">${t(lang, 'tut.p4')}</div>
    `;
    this._el('tut-rule').innerHTML = `<strong>${t(lang, 'combat.counters_label')}</strong>${t(lang, 'tut.rule')}`;
    this._el('tut-start-btn').textContent = t(lang, 'tut.start');
  }

  /**
   * Draw clean BLUE vs RED Turn-by-Turn Force Dynamics Chart inside Staff AAR modal.
   * Pure Canvas 2D (ZERO banned APIs).
   */
  _renderAarDynamicsChart(canvasEl, turnHistory, lang) {
    if (!canvasEl) return;
    const ctx = canvasEl.getContext('2d');
    if (!ctx) return;
    const W = canvasEl.width || 320;
    const H = canvasEl.height || 114;
    ctx.clearRect(0, 0, W, H);

    const hist = Array.isArray(turnHistory) && turnHistory.length > 0
      ? turnHistory
      : [{ turn: 1, playerAlive: 1, enemyAlive: 1, playerHp: 100, enemyHp: 100 }];

    const padL = 26;
    const padR = 10;
    const padT = 16;
    const padB = 20;
    const cw = W - padL - padR;
    const ch = H - padT - padB;

    // Subtle horizontal grid lines
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.16)';
    ctx.lineWidth = 0.8;
    for (let i = 0; i <= 4; i++) {
      const y = padT + (ch * i) / 4;
      ctx.beginPath(); ctx.moveTo(padL, y); ctx.lineTo(W - padR, y); ctx.stroke();
    }

    const maxAlive = Math.max(
      1,
      ...hist.map((h) => Math.max(h.playerAlive || 0, h.enemyAlive || 0))
    );

    const xFor = (idx) =>
      hist.length === 1 ? padL + cw * 0.5 : padL + (cw * idx) / (hist.length - 1);
    const yFor = (val) => padT + ch - (Math.max(0, val) / maxAlive) * ch;

    // Paired vertical strength bars per turn (subtle background columns)
    const barW = Math.min(12, Math.max(4, cw / Math.max(2, hist.length * 3)));
    hist.forEach((h, idx) => {
      const cx = xFor(idx);
      const py = yFor(h.playerAlive);
      const ey = yFor(h.enemyAlive);
      ctx.fillStyle = 'rgba(56, 189, 248, 0.34)';
      ctx.fillRect(cx - barW - 1, py, barW, padT + ch - py);
      ctx.fillStyle = 'rgba(239, 68, 68, 0.34)';
      ctx.fillRect(cx + 1, ey, barW, padT + ch - ey);
    });

    // Crisp trend polylines (BLUE vs RED)
    const drawSeries = (key, col) => {
      ctx.strokeStyle = col;
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      hist.forEach((h, idx) => {
        const x = xFor(idx);
        const y = yFor(h[key]);
        if (idx === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      });
      ctx.stroke();
      ctx.fillStyle = col;
      hist.forEach((h, idx) => {
        ctx.beginPath();
        ctx.arc(xFor(idx), yFor(h[key]), 2.6, 0, Math.PI * 2);
        ctx.fill();
      });
    };
    drawSeries('playerAlive', '#38bdf8');
    drawSeries('enemyAlive', '#ef4444');

    // Axis ticks & top legend
    ctx.font = 'bold 8.5px monospace';
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'right';
    ctx.fillText(String(maxAlive), padL - 4, padT + 4);
    ctx.fillText('0', padL - 4, padT + ch + 3);

    ctx.textAlign = 'center';
    const step = Math.max(1, Math.ceil(hist.length / 6));
    for (let i = 0; i < hist.length; i += step) {
      ctx.fillText(`T${hist[i].turn}`, xFor(i), H - 6);
    }
    if ((hist.length - 1) % step !== 0) {
      ctx.fillText(`T${hist[hist.length - 1].turn}`, xFor(hist.length - 1), H - 6);
    }

    // Legend pills
    ctx.textAlign = 'left';
    ctx.fillStyle = '#38bdf8';
    ctx.fillRect(padL, 4, 8, 5);
    ctx.fillText(t(lang, 'faction.blue.short'), padL + 11, 10);
    ctx.fillStyle = '#ef4444';
    ctx.fillRect(padL + 72, 4, 8, 5);
    ctx.fillText(t(lang, 'faction.red.short'), padL + 83, 10);
  }

  showGameOver(state, aarData = null) {
    const modal = this._el('gameover-modal');
    if (!modal || !state) return;
    this.lastState = state;
    this.lastAarData = aarData || this.lastAarData || {};
    this.hideOpsBriefing();
    this.hideAllTransientOverlays();

    const lang = state.lang || this.lang;
    const outcome = evaluateBattleOutcome(state);
    const isWin = state.winner === 'player' || outcome.status === 'victory';
    const isDraw = state.winner === 'draw' || outcome.status === 'draw';
    const outcomeTag = isWin ? 'victory' : (isDraw ? 'draw' : 'defeat');
    modal.dataset.outcome = outcomeTag;
    if (!isWin) {
      document.getElementById('achievement-toast')?.classList.add('hidden');
      document.querySelector('.ach-toast')?.classList.remove('is-visible');
    }
    const shellEl = this._el('gameover-shell') || modal.querySelector('.aar-box');
    if (shellEl) {
      shellEl.dataset.outcome = outcomeTag;
      shellEl.dataset.reason = outcome.reason || '';
    }

    const kickerEl = this._el('aar-kicker');
    if (kickerEl) {
      kickerEl.textContent = t(lang, isWin ? 'gameover.staff_kicker_win' : 'gameover.staff_kicker_loss');
    }
    const titleEl = this._el('go-title');
    if (titleEl) {
      titleEl.textContent = t(lang, isDraw ? 'gameover.draw' : (isWin ? 'gameover.staff_victory' : 'gameover.staff_defeat'));
      titleEl.style.removeProperty('color');
    }

    const reasonEl = this._el('go-reason');
    if (reasonEl) {
      const rKey = outcome.bannerReasonKey || (isWin ? 'gameover.reason.sector_cleared' : 'gameover.reason.forces_eliminated');
      reasonEl.textContent = t(lang, rKey);
    }

    const maxTurns = outcome.maxTurns;
    const dispTurn = maxTurns !== null ? Math.min(outcome.turn, maxTurns) : outcome.turn;
    const turnsEl = this._el('go-turns');
    if (turnsEl) {
      turnsEl.textContent = maxTurns !== null
        ? t(lang, 'gameover.turns_badge_limit', { turn: dispTurn, max: maxTurns })
        : t(lang, 'gameover.turns_badge_open', { turn: dispTurn });
    }

    const aarDiffBadge = this._el('aar-diff-badge');
    if (aarDiffBadge) {
      const cDiffDef = getCombatDifficulty(state.combatDifficulty || 'standard');
      aarDiffBadge.dataset.combatDiff = cDiffDef.id;
      aarDiffBadge.textContent = `${t(lang, 'cdiff.hud_prefix')}: ${t(lang, cDiffDef.nameKey)}`;
    }

    const aarSecRow = this._el('aar-secobj-row');
    if (aarSecRow) {
      const isTutAar = Boolean(state.scenario?.isTutorial || state.scenario?.isPuzzle || state.scenarioId === 'training_ground');
      const sec = !isTutAar && state.secondaryObjective ? evaluateSecondaryObjective(state) : null;
      if (!sec) {
        aarSecRow.classList.add('hidden');
      } else {
        const def = getSecondaryObjectiveDef(sec.id);
        const done = sec.status === 'completed';
        aarSecRow.classList.remove('hidden');
        aarSecRow.dataset.status = done ? 'completed' : 'failed';
        aarSecRow.classList.toggle('secobj-done', done);
        aarSecRow.classList.toggle('secobj-failed', !done);
        const lblEl = this._el('aar-secobj-lbl');
        const nameEl = this._el('aar-secobj-name');
        const stEl = this._el('aar-secobj-status');
        if (lblEl) lblEl.textContent = t(lang, 'secobj.hud_label');
        if (nameEl) nameEl.textContent = t(lang, def.nameKey);
        if (stEl) stEl.textContent = t(lang, done ? 'aar.secobj_done' : 'aar.secobj_missed');
      }
    }

    const s = state.stats || {};
    const killsCount = Math.max(outcome.enemyDestroyedCount || 0, s.playerKills || 0);
    const armorKillsCount = outcome.enemyArmorDestroyedCount || 0;
    const hqPct = outcome.playerHqMaxHp > 0
      ? Math.max(0, Math.min(100, Math.round((outcome.playerHqHp / outcome.playerHqMaxHp) * 100)))
      : (outcome.playerHqAlive ? 100 : 0);
    const hqStatusStr = outcome.playerHqAlive
      ? t(lang, 'gameover.tbl.hq_intact', { pct: hqPct })
      : t(lang, 'gameover.tbl.hq_lost');
    const hqStateClass = !outcome.playerHqAlive ? 'is-crit' : (hqPct < 50 ? 'is-warn' : 'is-ok');
    const turnsValStr = maxTurns !== null ? `${dispTurn} / ${maxTurns}` : `${dispTurn}`;
    const squadsSavedStr = `${outcome.playerMobileAlive} / ${Math.max(outcome.playerMobileAlive, outcome.playerMobileTotal)}`;
    const enemyKoStr = t(lang, 'gameover.tbl.enemy_val_armor', { kills: killsCount, armor: armorKillsCount });

    this._el('go-stats').innerHTML = `
      <div class="aar-staff-table">
        <div class="aar-staff-cell">
          <span class="aar-staff-lbl">${t(lang, 'gameover.tbl.turns')}</span>
          <span class="aar-staff-val">${turnsValStr}</span>
        </div>
        <div class="aar-staff-cell">
          <span class="aar-staff-lbl">${t(lang, 'gameover.tbl.squads_saved')}</span>
          <span class="aar-staff-val">${squadsSavedStr}</span>
        </div>
        <div class="aar-staff-cell">
          <span class="aar-staff-lbl">${t(lang, 'gameover.tbl.enemy_destroyed')}</span>
          <span class="aar-staff-val">${enemyKoStr}</span>
        </div>
        <div class="aar-staff-cell">
          <span class="aar-staff-lbl">${t(lang, 'gameover.tbl.hq_status')}</span>
          <span class="aar-staff-val ${hqStateClass}">${hqStatusStr}</span>
        </div>
      </div>
    `;

    // MVP Unit Card ("Лучший расчёт операции")
    const playerUnits = (state.units || []).filter((u) => u.team === 'player' && u.typeId !== 'hq_bunker');
    const breachMap = this.lastAarData.unitBreachStats || new Map();
    let mvp = playerUnits[0] || (state.units || []).find((u) => u.team === 'player');
    let bestScore = -1;
    for (const u of playerUnits) {
      const bCount = (breachMap.get(u.uid) || []).length;
      const scVal = (u.kills || 0) * 10 + bCount * 3 + (u.xp || 0) * 0.05 + (u.alive ? 1 : 0);
      if (scVal > bestScore) {
        bestScore = scVal;
        mvp = u;
      }
    }

    this._el('aar-mvp-lbl').textContent = t(lang, 'aar.mvp_title');
    if (mvp) {
      const mDef = getUnitType(mvp.typeId);
      const rankNum = mvp.veteranRank ?? mvp.rank ?? 0;
      const mBreaches = breachMap.get(mvp.uid) || [];
      this._el('aar-mvp-name').textContent = mDef ? t(lang, mDef.nameKey) : mvp.typeId;
      this._el('aar-mvp-rank').textContent = `${rankNum > 0 ? '★'.repeat(rankNum) + ' ' : ''}${t(lang, `rank.${rankNum}`)}`;
      this._el('aar-mvp-stat').textContent = t(lang, 'aar.mvp_kills', {
        kills: mvp.kills || 0,
        nodes: mBreaches.length
      });
      const portKey = this._unitPortraitKeyMap?.get?.(mvp.uid) ||
        ({ ass: 'ass1', inf: 'inf1', tnk: 'tnk1', apc: 'apc1', ifv: 'apc1', mor: 'mor1', fpv: 'fpv1', fpv_fiber: 'fpv2', ew: 'ew1', rer_station: 'ew1' }[mvp.typeId] || '');
      const portEl = this._el('aar-mvp-portrait');
      const cvsEl = this._el('aar-mvp-canvas');
      if (portEl && portKey) {
        portEl.src = `./assets/hud/portrait_${portKey}.webp`;
        portEl.classList.remove('hidden');
        cvsEl?.classList.add('hidden');
      } else {
        portEl?.classList.add('hidden');
        cvsEl?.classList.remove('hidden');
        drawUnitThumbnail(cvsEl, mvp.typeId, mvp.faction || state.playerFaction || 'blue');
      }
    }

    const turnCard = this._el('aar-turning-list')?.closest?.('.aar-right-col');
    if (turnCard) turnCard.classList.add('hidden');
    const lessonEl = this._el('go-lesson');
    if (lessonEl) {
      lessonEl.innerHTML = '';
      lessonEl.classList.add('hidden');
    }

    const menuBtn = this._el('go-menu-btn');
    if (menuBtn) {
      menuBtn.textContent = t(lang, 'gameover.btn.main_menu');
    }
    const tutIdx = TUTORIAL_SCENARIOS.findIndex((ts) => ts.id === state.scenarioId);
    const hasNextLesson = isWin && tutIdx >= 0 && tutIdx + 1 < TUTORIAL_SCENARIOS.length;
    const nextLessonBtn = this._el('go-next-lesson-btn');
    if (nextLessonBtn) {
      nextLessonBtn.classList.toggle('hidden', !hasNextLesson);
      nextLessonBtn.textContent = `[ ${t(lang, 'gameover.next_lesson').toUpperCase()} ]`;
      nextLessonBtn.dataset.nextTutIdx = hasNextLesson ? String(tutIdx + 1) : '';
    }
    const replayBtn = this._el('go-replay-btn');
    if (replayBtn) {
      const isTrainingWin = isWin && state.scenarioId === 'training_ground';
      replayBtn.dataset.launchCampaign = isTrainingWin ? '1' : '';
      replayBtn.textContent = isTrainingWin
        ? `[ ${t(lang, 'training.ground.done_cta').toUpperCase()} ]`
        : t(lang, 'gameover.btn.new_battle');
      replayBtn.classList.toggle('btn-primary', !hasNextLesson);
    }
    modal.classList.remove('hidden');
  }

  // ── DOM Event Wiring ──

  _bindDomEvents() {
    this._el('tab-campaign-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.titleTab = 'campaign';
      this.renderTitleScreen();
    });
    this._el('tab-tutorial-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.titleTab = 'tutorial';
      this.renderTitleScreen();
    });
    this._el('guide-exec-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handlers.onUiClick?.();
      this.handlers.onExecuteGuideStep?.();
    });
    this._el('guide-focus-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onFocusGuideStep?.(false);
    });
    this._el('guide-close-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handlers.onUiClick?.();
      this.handlers.onDismissGuide?.();
    });

    for (const langBtnId of ['title-lang-btn', 'br-lang-btn', 'army-lang-btn', 'btn-lang']) {
      this._el(langBtnId)?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.handlers.onToggleLang?.();
      });
    }

    for (const muteBtnId of ['title-mute-btn', 'btn-mute']) {
      this._el(muteBtnId)?.addEventListener('click', () => {
        this.handlers.onToggleMute?.();
      });
    }
    for (const audioBtnId of ['btn-audio-mode', 'btn-demo-audio-mode']) {
      this._el(audioBtnId)?.addEventListener('click', () => {
        this.handlers.onCycleAudioMode?.();
      });
    }

    for (const [btnId, scId] of [
      ['br-map-bakhmut', 'bakhmut'],
      ['br-map-free_battle', 'free_battle']
    ]) {
      this._el(btnId)?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.showBriefing(scId);
      });
    }
    this._el('br-defense-preset')?.addEventListener('change', (e) => {
      this.briefDefensePreset = e.target.value || 'auto';
    });
    this._el('br-diff')?.addEventListener('change', (e) => {
      this.briefDifficulty = e.target.value;
    });
    this._el('br-weather')?.addEventListener('change', (e) => {
      this.briefWeather = e.target.value;
      const wDef = WEATHER[this.briefWeather] || WEATHER.clear;
      this._el('br-weather-note').textContent = `${t(this.lang, wDef.nameKey)}: ${t(this.lang, wDef.descKey)}`;
    });
    this._el('br-faction')?.addEventListener('change', (e) => {
      this.briefFaction = e.target.value;
      const fDef = FACTIONS[this.briefFaction] || FACTIONS.blue;
      this._el('br-faction-note').textContent = t(this.lang, fDef.doctrineKey);
    });

    this._el('br-cmd-reroll')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.rerollBriefCommanders();
    });

    this._el('br-back-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideBriefing();
    });
    this._el('br-custom-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.showArmyBuilder();
    });
    this._el('br-start-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      const scLaunch = resolveScenarioById(this.selectedScenarioId) || SCENARIOS[0];
      const opDiff = this.briefOperationDifficulty || 'advantage';
      const mappedAiDiff = opDiff === 'minority' ? 'hard' : (opDiff === 'parity' ? 'medium' : 'easy');
      this.briefDifficulty = mappedAiDiff;
      this.handlers.onStartScenario?.({
        scenarioId: this.selectedScenarioId,
        difficulty: mappedAiDiff,
        operationDifficulty: opDiff,
        combatDifficulty: this.briefCombatDifficulty || 'standard',
        secondaryObjectiveId: this.briefSecondaryObjective || null,
        defensePreset: 'auto',
        useFieldBenchDefaults: this.selectedScenarioId === 'free_battle',
        weather: 'clear',
        playerFaction: scLaunch?.playerFaction || 'blue',
        customSelection: null,
        commander: this.commanderPool[0] || this.getSelectedCommander(),
        attachments: {},
        skipOpsBrief: true
      });
    });

    this._el('army-role-filter-clear')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.armyFilterRole = null;
      this.armyFilterCategory = 'all';
      this.renderArmyBuilder();
    });
    this._el('army-back-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this._hideArmyBudgetToast();
      this._hideArmyRoleTooltip();
      this._showScreen('title-screen');
      this.showBriefing(this.selectedScenarioId);
    });
    this._el('army-auto-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.autoPickArmy();
    });
    this._el('army-custom-scratch-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.startCustomScratchBuild();
    });
    this._el('army-clear-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.startCustomScratchBuild();
    });
    this._el('army-start-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      const infCount = ['inf', 'ass', 'par', 'eng'].reduce(
        (sum, id) => sum + (this.armySelection?.[id] || 0),
        0
      );
      if (infCount === 0) {
        this.showNoInfantryWarnModal();
        return;
      }
      const remaining = this.getArmyBudgetMax() - this.getArmySpent();
      if (remaining >= 2) {
        this.showBudgetWarnModal(remaining);
      } else {
        this._launchCustomArmyNow();
      }
    });
    this._el('bw-back-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideBudgetWarnModal();
    });
    this._el('bw-asis-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this._launchCustomArmyNow();
    });
    this._el('bw-autofill-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      if (this._warnModalKind === 'no_infantry') {
        this.ensureFrontlineInfantryAndFill();
      } else {
        this.autoFillRemainingBudget();
      }
      this._launchCustomArmyNow();
    });

    this._el('btn-guide-toggle')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleGuide?.();
    });
    this._el('btn-flyover-toggle')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleFlyover?.();
    });
    this._el('btn-autocycle-toggle')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleAutoCycle?.();
    });
    this._el('btn-duelcam-toggle')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleDuelCam?.();
    });
    this._el('btn-movecam-toggle')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onCycleMoveCamMode?.();
    });
    this._el('btn-skip-flyover')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handlers.onUiClick?.();
      this.handlers.onSkipFlyover?.();
    });
    this._el('intel-pop-close')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideIntelPopover();
      this.handlers.onCloseIntelPopover?.();
    });
    this._el('intel-pop-recon-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      const contact = this._activeIntelContact;
      if (contact) {
        this.handlers.onReconIntelContact?.(contact);
      }
    });

    this._el('btn-gfx-mode')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleGraphicsMode?.();
    });
    const gfxPopBtn = this._el('btn-gfx-popover');
    const gfxPopMenu = this._el('gfx-popover-menu');
    gfxPopBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handlers.onUiClick?.();
      if (!gfxPopMenu) return;
      const willOpen = gfxPopMenu.classList.contains('hidden');
      gfxPopMenu.classList.toggle('hidden', !willOpen);
      gfxPopBtn.setAttribute('aria-expanded', String(willOpen));
    });
    document.addEventListener('click', (e) => {
      if (!gfxPopMenu || gfxPopMenu.classList.contains('hidden')) return;
      if (!e.target?.closest?.('#gfx-eu4-bar')) {
        gfxPopMenu.classList.add('hidden');
        gfxPopBtn?.setAttribute('aria-expanded', 'false');
      }
    });
    for (const [id, mode] of [['btn-gfx-min', 'schematic'], ['btn-gfx-med', 'hd25d'], ['btn-gfx-ultra', '3d']]) {
      this._el(id)?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.handlers.onSetGraphicsMode?.(mode);
        gfxPopMenu?.classList.add('hidden');
        gfxPopBtn?.setAttribute('aria-expanded', 'false');
      });
    }
    this._el('gfx-pop-movecam')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onCycleMoveCamMode?.();
    });
    this._el('gfx-pop-duelcam')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleDuelCam?.();
    });
    this._el('gfx-pop-fpv')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onTogglePip?.();
    });
    this._el('btn-battle-guide')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onOpenBattleGuide?.();
    });
    this._el('btn-smart-hq')?.addEventListener('click', () => {
      this.handlers.onToggleSmartHq?.();
    });
    this._el('btn-conveyor-mode')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onCycleConveyorMode?.();
    });
    this._el('btn-rear-supply-toggle')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleRearSupplyAuto?.();
    });
    this._el('title-dev-unlock-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleDevFreeUnlock?.();
    });
    this._el('btn-deploy-vanguard')?.addEventListener('click', () => {
      this.handlers.onDeployVanguard?.();
    });
    this._el('btn-supply-follow')?.addEventListener('click', () => {
      this.handlers.onSupplyFollow?.();
    });
    // 1-Click Tutorial Lesson chips right inside Main Menu Training card
    for (let li = 0; li < 3; li++) {
      const chip = this._el(`menu-tut-${li + 1}`);
      chip?.addEventListener('click', (e) => {
        e.stopPropagation();
        this.handlers.onUiClick?.();
        this._el('training-drawer')?.classList.add('hidden');
        this._el('hero-start-tut1-btn')?.classList.remove('is-open');
        const tutSc = TUTORIAL_SCENARIOS[li];
        if (tutSc) this._startTutorialLesson(tutSc);
      });
    }
    this._el('btn-cam-mode')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleCameraMode?.();
    });
    this._el('btn-cam-mode-top')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleCameraMode?.();
    });
    this._el('btn-fpv-autostrike')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onFpvAutoStrike?.();
    });
    this._el('btn-pip-toggle')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onTogglePip?.();
    });
    this._el('pip-close-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onClosePip?.();
    });
    this._el('btn-skip-fpv3d')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onClosePip?.();
    });
    this._el('btn-combat-log-toggle')?.addEventListener('click', () => {
      const wrap = this._el('combat-log-wrap');
      if (!wrap) return;
      const collapsed = wrap.classList.toggle('collapsed');
      const caret = wrap.querySelector('.cl-caret');
      if (caret) caret.textContent = collapsed ? '▸' : '▾';
      this.handlers.onUiClick?.();
    });
    this._el('btn-replay-strike')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handlers.onUiClick?.();
      this.handlers.onReplayLastStrike?.();
    });

    this._el('hud-active-units')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onCycleActiveUnit?.();
    });
    this._el('btn-end-turn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onEndTurn?.();
    });
    this._el('btn-onboarding-skip')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handlers.onUiClick?.();
      this.handlers.onSkipOnboarding?.();
    });
    this._el('btn-threat')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleOverlay?.('threat');
    });
    this._el('btn-supply')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleOverlay?.('supply');
    });
    this._el('btn-sigint')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleOverlay?.('sigint');
    });

    for (const hqId of Object.keys(HQ_SUPPORT)) {
      this._el(`hq-btn-${hqId}`)?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.handlers.onActivateHq?.(hqId);
      });
    }

    this._el('btn-cancel-mode')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onCancelMode?.();
    });
    // Global HUD focus release: clicking ANY battle HUD button immediately blurs it so arrows/Tab/WASD never get trapped!
    this._el('game-screen')?.addEventListener('click', (ev) => {
      const btn = ev.target?.closest?.('button');
      if (!btn) return;
      if (btn.closest('.modal-backdrop, #settings-modal, #ops-brief-modal, #title-screen')) return;
      btn.blur();
      const cv = this._el('game-canvas');
      if (cv && typeof cv.focus === 'function') {
        if (!cv.hasAttribute('tabindex')) cv.setAttribute('tabindex', '-1');
        cv.focus({ preventScroll: true });
      }
    });
    this._el('btn-zoom-in')?.addEventListener('click', () => this.handlers.onZoom?.(1.15));
    this._el('btn-zoom-out')?.addEventListener('click', () => this.handlers.onZoom?.(0.87));
    this._el('btn-cam-center')?.addEventListener('click', () => this.handlers.onCenterCamera?.());
    this._el('btn-cam3d-left')?.addEventListener('click', () => this.handlers.onOrbit3D?.(-0.30, 0));
    this._el('btn-cam3d-right')?.addEventListener('click', () => this.handlers.onOrbit3D?.(0.30, 0));
    this._el('btn-cam3d-tilt')?.addEventListener('click', () => this.handlers.onCycleTilt3D?.());
    this._el('btn-cam3d-cutaway')?.addEventListener('click', () => this.handlers.onCycleCutaway3D?.());
    this._el('btn-cam3d-squad')?.addEventListener('click', () => this.handlers.onToggleSquadEye3D?.());
    this._el('btn-squad-cam')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleSquadCam?.();
    });
    this._el('btn-immersion-cam')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleImmersionCam?.();
    });
    this._el('btn-cam3d-reset')?.addEventListener('click', () => this.handlers.onResetCam3D?.());

    this._el('btn-help')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.showCheatSheet();
    });
    this._el('title-cheatsheet-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.showCheatSheet();
    });
    this._el('title-puzzles-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onOpenPuzzles?.();
    });
    this._el('hero-puzzles-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onOpenPuzzles?.();
    });
    this._el('title-career-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.showCareerProfile();
    });
    this._el('cr-close-top')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideCareerProfile();
    });
    this._el('cr-close-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideCareerProfile();
    });
    this._el('career-modal')?.addEventListener('click', (e) => {
      if (e.target === this._el('career-modal')) this.hideCareerProfile();
    });
    this._el('cr-open-puzzles-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideCareerProfile();
      this.handlers.onOpenPuzzles?.();
    });
    this._el('hero-cheat-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.showCheatSheet();
    });
    this._el('hero-demo-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onStartCinemaDemo?.();
    });
    this._el('hero-reset-tut-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onResetTutorialProgress?.();
    });
    this._el('btn-demo-takeover')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onDemoTakeover?.();
    });
    this._el('btn-demo-exit')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onReturnMenu?.();
    });
    this._el('menu-continue-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onContinueSavedMatch?.();
    });
    this._el('menu-route-bakhmut')?.addEventListener('click', () => {
      this.handlers.onAudioUnlock?.();
      this.handlers.onUiClick?.();
      this._el('autobattle-drawer')?.classList.add('hidden');
      this._el('training-drawer')?.classList.add('hidden');
      this._el('missions-drawer')?.classList.add('hidden');
      this.openPrestartModal('bakhmut', 'menu');
    });
    this._el('menu-dev-autobattle')?.addEventListener('click', () => {
      this.handlers.onAudioUnlock?.();
      this.handlers.onUiClick?.();
      this._el('training-drawer')?.classList.add('hidden');
      this._el('missions-drawer')?.classList.add('hidden');
      const abDrawer = this._el('autobattle-drawer');
      if (abDrawer) {
        const willOpen = abDrawer.classList.contains('hidden');
        abDrawer.classList.toggle('hidden', !willOpen);
        this._el('menu-dev-autobattle')?.classList.toggle('is-open', willOpen);
      }
    });
    this._el('ab-drawer-close')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this._el('autobattle-drawer')?.classList.add('hidden');
      this._el('menu-dev-autobattle')?.classList.remove('is-open');
    });
    for (const [id, docId, cycleAll] of [
      ['menu-ab-urban', 'urban_assault', false],
      ['menu-ab-drone', 'drone_ambush', false],
      ['menu-ab-armor', 'armor_spearhead', false],
      ['menu-ab-cycle', 'urban_assault', true]
    ]) {
      this._el(id)?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this._el('autobattle-drawer')?.classList.add('hidden');
        this._el('menu-dev-autobattle')?.classList.remove('is-open');
        this.handlers.onStartDevAutoBattle?.(docId, { cycleAll });
      });
    }
    this._el('btn-autobattle-toggle')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleAutoBattle?.();
    });
    this._el('select-etalon-seed')?.addEventListener('change', (e) => {
      const val = e.target.value;
      if (!val) return;
      this.handlers.onUiClick?.();
      this.handlers.onSelectEtalonSeed?.(val);
    });
    this._el('select-defense-preset')?.addEventListener('change', (e) => {
      const val = e.target.value;
      if (!val) return;
      this.handlers.onUiClick?.();
      this.handlers.onSelectDefensePreset?.(val);
    });
    this._el('btn-test-pause')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onTestPauseToggle?.();
    });
    this._el('btn-test-step')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onTestStepOnce?.();
    });
    this._el('select-autobattle-doc')?.addEventListener('change', (e) => {
      this.handlers.onUiClick?.();
      this.handlers.onSelectAutoBattleDoctrine?.(e.target.value);
    });
    this._el('ab-btn-pause')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleAutoBattlePause?.();
    });
    for (const [btnId, spd] of [['ab-btn-spd-05', 0.5], ['ab-btn-spd-1', 1], ['ab-btn-spd-2', 2], ['ab-btn-spd-4', 4]]) {
      this._el(btnId)?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.handlers.onSetAutoBattleSpeed?.(spd);
      });
    }
    this._el('ab-btn-cycle-doc')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onCycleAutoBattleDoctrine?.();
    });
    this._el('ab-btn-takeover')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onTakeoverAutoBattle?.();
    });
    this._el('menu-settings-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onOpenSettings?.();
    });
    for (const [id, spd] of [['set-spd-1', 1], ['set-spd-15', 1.5], ['set-spd-2', 2], ['hud-spd-1', 1], ['hud-spd-15', 1.5], ['hud-spd-2', 2]]) {
      this._el(id)?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.handlers.onSetAnimSpeed?.(spd);
        this.syncSettingsModal(this._lastGfxMode || '3d', this._lastMoveCamMode || 'mini_film', { animSpeed: spd });
      });
    }
    this._el('set-autocycle-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleAutoCycle?.();
    });
    this._el('set-smart-hq-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleSmartHq?.();
    });
    this._el('set-guide-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleGuide?.();
    });
    this._el('set-master-vol')?.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      const hm = this._el('hud-master-vol');
      if (hm) hm.value = String(val);
      this.handlers.onSetMasterVolume?.(val / 100);
    });
    this._el('set-radio-vol')?.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      const hr = this._el('hud-radio-vol');
      if (hr) hr.value = String(val);
      this.handlers.onSetRadioVolume?.(val / 100);
    });
    this._el('hud-master-vol')?.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      const sm = this._el('set-master-vol');
      if (sm) sm.value = String(val);
      this.handlers.onSetMasterVolume?.(val / 100);
    });
    this._el('hud-radio-vol')?.addEventListener('input', (e) => {
      const val = Number(e.target.value);
      const sr = this._el('set-radio-vol');
      if (sr) sr.value = String(val);
      this.handlers.onSetRadioVolume?.(val / 100);
    });
    this._el('set-mute-btn')?.addEventListener('click', () => {
      this.handlers.onToggleMute?.();
      this.syncSettingsModal(this._lastGfxMode || '3d');
    });
    this._el('set-lang-btn')?.addEventListener('click', () => {
      this.handlers.onToggleLang?.();
      this.syncSettingsModal(this._lastGfxMode || '3d');
    });
    this._el('set-close-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideSettingsModal();
    });
    this._el('set-return-menu-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideSettingsModal();
      this.handlers.onReturnMenu?.();
    });
    this._el('set-new-battle-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideSettingsModal();
      this.handlers.onReplayScenario?.();
    });
    this._bindHud6aEvents();
    this._el('set-close-top')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideSettingsModal();
    });
    this._el('settings-modal')?.addEventListener('click', (e) => {
      if (e.target === this._el('settings-modal')) this.hideSettingsModal();
    });
    this._el('hero-start-tut1-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this._el('missions-drawer')?.classList.add('hidden');
      this._el('menu-mode-missions')?.classList.remove('is-open');
      const tDrawer = this._el('training-drawer');
      if (tDrawer) {
        const willOpen = tDrawer.classList.contains('hidden');
        tDrawer.classList.toggle('hidden', !willOpen);
        this._el('hero-start-tut1-btn')?.classList.toggle('is-open', willOpen);
      }
    });
    this._el('training-drawer-close')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this._el('training-drawer')?.classList.add('hidden');
      this._el('hero-start-tut1-btn')?.classList.remove('is-open');
    });
    this._el('menu-mode-missions')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this._el('training-drawer')?.classList.add('hidden');
      this._el('hero-start-tut1-btn')?.classList.remove('is-open');
      const drawer = this._el('missions-drawer');
      if (!drawer) return;
      const willOpen = drawer.classList.contains('hidden');
      drawer.classList.toggle('hidden', !willOpen);
      this._el('menu-mode-missions')?.classList.toggle('is-open', willOpen);
      if (willOpen) {
        drawer.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    });
    this._el('missions-back-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this._el('missions-drawer')?.classList.add('hidden');
      this._el('menu-mode-missions')?.classList.remove('is-open');
    });
    this._el('menu-mode-free')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      const bakhmutWon = Boolean(this.progress?.completed?.bakhmut);
      const devFreeUnlocked = Boolean(this.progress?.settings?.devUnlockFreeBattle);
      if (!bakhmutWon && !devFreeUnlocked) {
        const lockNote = this._el('menu-free-lock-note');
        lockNote?.classList.remove('lock-shake');
        void lockNote?.offsetWidth;
        lockNote?.classList.add('lock-shake');
        return;
      }
      this._openScenarioWithNewbieGuard('free_battle');
    });
    this._el('menu-mode-demo')?.addEventListener('click', (e) => {
      e.preventDefault();
      this.handlers.onAudioUnlock?.();
      this.handlers.onUiClick?.();
      this._el('training-drawer')?.classList.add('hidden');
      this._el('missions-drawer')?.classList.add('hidden');
      this.handlers.onStartCinemaDemo?.();
    });
    this._el('ng-train-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideNewbieGuard();
      this._startTutorialLesson(TUTORIAL_SCENARIOS[0]);
    });
    this._el('ng-proceed-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      const targetId = this._pendingGuardScenarioId;
      this.hideNewbieGuard();
      if (targetId) this.showBriefing(targetId);
    });
    this._el('newbie-guard-modal')?.addEventListener('click', (e) => {
      if (e.target === this._el('newbie-guard-modal')) this.hideNewbieGuard();
    });
    this._el('cheat-close-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideCheatSheet();
    });
    this._el('cheat-close-top')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideCheatSheet();
    });
    this._el('btn-beginner-mode')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this._el('cmd-more-panel')?.classList.remove('open');
      this.handlers.onToggleBeginnerMode?.();
    });
    this._el('btn-easy-next')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onFocusGuideStep?.(true);
    });
    this._el('btn-more-settings')?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.handlers.onUiClick?.();
      this._el('cmd-more-panel')?.classList.toggle('open');
    });
    document.addEventListener('click', (e) => {
      const panel = this._el('cmd-more-panel');
      if (panel && panel.classList.contains('open') && !e.target?.closest?.('.cmd-more-wrap')) {
        panel.classList.remove('open');
      }
    });
    this._el('btn-undo-step')?.addEventListener('click', () => {
      this.handlers.onUndoStep?.();
    });
    this._el('guard-show-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideEndTurnGuard();
      this.handlers.onFocusIdleSquad?.();
    });
    this._el('guard-end-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideEndTurnGuard();
      this.handlers.onForceEndTurn?.();
    });
    this._el('title-beginner-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleBeginnerMode?.();
    });

    // Global delegated plain-language glossary tooltip on any [data-gloss] element
    document.body.addEventListener('mouseover', (e) => {
      const target = e.target?.closest?.('[data-gloss]');
      if (!target) return;
      const termId = target.getAttribute('data-gloss');
      if (termId) this._showGlossTooltip(termId, e.clientX, e.clientY);
    });
    document.body.addEventListener('mousemove', (e) => {
      const target = e.target?.closest?.('[data-gloss]');
      if (!target) {
        if (!this._isHidden('gloss-tooltip')) this._hideGlossTooltip();
        return;
      }
      const termId = target.getAttribute('data-gloss');
      if (termId) this._showGlossTooltip(termId, e.clientX, e.clientY);
    });
    document.body.addEventListener('mouseout', (e) => {
      const target = e.target?.closest?.('[data-gloss]');
      if (!target) return;
      const related = e.relatedTarget?.closest?.('[data-gloss]');
      if (related !== target) this._hideGlossTooltip();
    });
    this._el('tut-start-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideTutorial();
    });
    this._el('ops-start-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.hideOpsBriefing();
      this.handlers.onOpsBriefingStart?.();
    });
    for (const opId of OPERATION_DIFFICULTY_IDS) {
      this._el(`ops-diff-${opId}`)?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.briefOperationDifficulty = opId;
        this._renderOpDiffCards('ops-diff', opId, this.lang);
        this.handlers.onSelectOperationDifficulty?.(opId);
      });
      this._el(`br-opdiff-${opId}`)?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.briefOperationDifficulty = opId;
        this.briefDifficulty = opId === 'minority' ? 'hard' : (opId === 'parity' ? 'medium' : 'easy');
        this._renderOpDiffCards('br-opdiff', opId, this.lang);
      });
    }
    for (const cDiffId of COMBAT_DIFFICULTY_IDS) {
      this._el(`missions-cdiff-${cDiffId}`)?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.setCombatDifficulty(cDiffId);
      });
      this._el(`br-cdiff-${cDiffId}`)?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.setCombatDifficulty(cDiffId);
      });
      this._el(`ops-cdiff-${cDiffId}`)?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.setCombatDifficulty(cDiffId);
        this.handlers.onSelectCombatDifficulty?.(cDiffId);
      });
    }
    for (const secId of SECONDARY_OBJECTIVE_IDS) {
      this._el(`br-secobj-${secId}`)?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.briefSecondaryObjective = secId;
        this._renderSecondaryObjBar('br-secobj', secId, this.selectedScenarioId, this.lang, 'br-secobj-desc');
      });
      this._el(`ops-secobj-${secId}`)?.addEventListener('click', () => {
        this.handlers.onUiClick?.();
        this.briefSecondaryObjective = secId;
        this._renderSecondaryObjBar('ops-secobj', secId, this.lastState || this.selectedScenarioId, this.lang, 'ops-secobj-desc');
        this.handlers.onSelectSecondaryObjective?.(secId);
      });
    }
    this._el('menu-campaign-btn')?.addEventListener('click', () => {
      this.handlers.onAudioUnlock?.();
      this.handlers.onUiClick?.();
      this.openCampaignModal();
    });
    this._el('cmp-close-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.closeCampaignModal();
    });
    this._el('campaign-modal')?.addEventListener('click', (e) => {
      if (e.target === this._el('campaign-modal')) {
        this.closeCampaignModal();
      }
    });
    this._el('pst-lang-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onToggleLang?.();
    });
    this._el('pst-back-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.closePrestartModal(true);
    });
    this._el('pst-deploy-btn')?.addEventListener('click', () => {
      this.handlers.onAudioUnlock?.();
      this.handlers.onUiClick?.();
      this._launchFromPrestartModal();
    });
    this._el('prestart-modal')?.addEventListener('click', (e) => {
      if (e.target === this._el('prestart-modal')) {
        this.closePrestartModal(true);
      }
    });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        const pstModal = this._el('prestart-modal');
        if (pstModal && !pstModal.classList.contains('hidden')) {
          e.preventDefault();
          e.stopPropagation();
          this.closePrestartModal(true);
          return;
        }
        const cmpModal = this._el('campaign-modal');
        if (cmpModal && !cmpModal.classList.contains('hidden')) {
          e.preventDefault();
          e.stopPropagation();
          this.closeCampaignModal();
        }
      }
    }, true);
    this._el('menu-achievements-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.openAchievementsModal();
    });
    this._el('missions-achievements-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.openAchievementsModal();
    });
    this._el('ach-close-top')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.closeAchievementsModal();
    });
    this._el('achievements-modal')?.addEventListener('click', (e) => {
      if (e.target === this._el('achievements-modal')) {
        this.closeAchievementsModal();
      }
    });
    this._el('btn-reset-veteran-roster')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onResetVeteranRoster?.();
    });
    this._el('missions-reset-roster-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onResetVeteranRoster?.();
    });
    this._el('vp-diff-tag')?.addEventListener('click', () => {
      if (!this.lastState) return;
      this.handlers.onUiClick?.();
      this.showOpsBriefing(this.lastState);
    });
    this._el('btn-open-ops-brief')?.addEventListener('click', () => {
      if (!this.lastState) return;
      this.handlers.onUiClick?.();
      this._el('cmd-more-panel')?.classList.remove('open');
      this.showOpsBriefing(this.lastState);
    });
    this._el('btn-menu')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onReturnMenu?.();
    });

    this._el('cp-cancel-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this.handlers.onCancelCombat?.();
    });
    this._el('cp-attack-btn')?.addEventListener('click', () => {
      this.handlers.onConfirmCombat?.();
    });

    this._el('go-menu-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      this._el('gameover-modal')?.classList.add('hidden');
      this.handlers.onReturnMenu?.();
    });
    this._el('go-next-lesson-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      const idx = Number(this._el('go-next-lesson-btn')?.dataset.nextTutIdx);
      this._el('gameover-modal')?.classList.add('hidden');
      const nextTut = Number.isInteger(idx) ? TUTORIAL_SCENARIOS[idx] : null;
      if (nextTut) {
        this._startTutorialLesson(nextTut);
      } else {
        this.handlers.onReturnMenu?.();
      }
    });
    this._el('go-replay-btn')?.addEventListener('click', () => {
      this.handlers.onUiClick?.();
      const launchCamp = this._el('go-replay-btn')?.dataset.launchCampaign === '1';
      this._el('gameover-modal')?.classList.add('hidden');
      if (launchCamp && this.handlers.onQuickStartCampaign) {
        this.handlers.onQuickStartCampaign('bridgehead_2026');
      } else {
        this.handlers.onReplayScenario?.();
      }
    });
  }

  _bindHud6aEvents() {
    if (this._hud6aBound) return;
    this._hud6aBound = true;

    const stopBubble = (el) => {
      if (!el) return;
      el.addEventListener('mousedown', (e) => e.stopPropagation());
      el.addEventListener('mouseup', (e) => e.stopPropagation());
      el.addEventListener('pointerdown', (e) => e.stopPropagation());
      el.addEventListener('pointerup', (e) => e.stopPropagation());
      el.addEventListener('click', (e) => e.stopPropagation());
      el.addEventListener('wheel', (e) => e.stopPropagation(), { passive: true });
    };
    stopBubble(this._el('hud6a-tc'));
    stopBubble(this._el('hud6a-tr'));
    stopBubble(this._el('hud6a-minimap'));
    stopBubble(this._el('hud6a-dossier'));
    stopBubble(this._el('hud6a-bl'));
    stopBubble(this._el('hud6a-bc'));
    stopBubble(this._el('hud6a-squad-strip'));
    stopBubble(this._el('hud6a-br'));
    stopBubble(this._el('hud6a-cam-mode-btn'));
    stopBubble(this._el('hud6a-end-turn'));

    // Stage 2.25 (?v=225a): Block camera pan when interacting with minimap header or status controls
    stopBubble(this._el('hud6a-roster-hdr'));
    stopBubble(this._el('dev-top-bar'));
    stopBubble(this._el('hud6a-ai-bar'));
    this._el('hud6a-lang')?.addEventListener('click', () => this.handlers.onToggleLang?.());
    const mmHdr = this._el('hud6a-mm-hdr');
    if (mmHdr) {
      mmHdr.addEventListener('pointerdown', (e) => { e.stopPropagation(); });
      mmHdr.addEventListener('mousedown', (e) => { e.stopPropagation(); });
      mmHdr.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.target?.closest?.('.hud6a-mm-btns')) return;
        this.handlers.onUiClick?.();
        this.toggleMinimapCollapsed();
      });
    }

    // 2D Minimap click & drag-to-pan -> isotropic inverse projection canvasXY -> world tile
    const mmCv = this._el('hud6a-minimap-cv');
    if (mmCv) {
      let mmDragging = false;
      const panFromMinimap = (e, playClick) => {
        const s = this._lastState;
        if (!s || !s.grid) return;
        const rect = mmCv.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return;
        const mx = e.clientX - rect.left;
        const my = e.clientY - rect.top;
        const proj = this._mmProj;
        const gw = s.width || s.grid[0]?.length || 1;
        const gh = s.height || s.grid.length || 1;
        let gx, gy;
        if (proj && proj.cellSize > 0) {
          const sx = (mx / rect.width) * proj.cssW;
          const sy = (my / rect.height) * proj.cssH;
          gx = Math.max(0, Math.min(gw - 1, Math.floor((sx - proj.offX) / proj.cellSize)));
          gy = Math.max(0, Math.min(gh - 1, Math.floor((sy - proj.offY) / proj.cellSize)));
        } else {
          gx = Math.floor(Math.max(0, Math.min(0.999, mx / rect.width)) * gw);
          gy = Math.floor(Math.max(0, Math.min(0.999, my / rect.height)) * gh);
        }
        if (playClick) this.handlers.onUiClick?.();
        this.handlers.onCenterTile?.(gx, gy);
      };
      mmCv.addEventListener('pointerdown', (e) => {
        e.stopPropagation();
        if (e.button !== 0) return;
        mmDragging = true;
        mmCv.setPointerCapture?.(e.pointerId);
        panFromMinimap(e, true);
      });
      mmCv.addEventListener('pointermove', (e) => {
        if (!mmDragging) return;
        e.stopPropagation();
        panFromMinimap(e, false);
      });
      const stopDrag = (e) => {
        if (!mmDragging) return;
        mmDragging = false;
        mmCv.releasePointerCapture?.(e.pointerId);
      };
      mmCv.addEventListener('pointerup', stopDrag);
      mmCv.addEventListener('pointercancel', stopDrag);
      mmCv.addEventListener('click', (e) => { e.stopPropagation(); });
    }

    // Squad Dossier close button & click-outside dismissal
    this._el('hud6a-dos-close')?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      this.closeSquadDossier();
    });
    if (typeof document !== 'undefined') {
      document.addEventListener('pointerdown', (e) => {
        if (this._dossierOpenUid == null) return;
        const target = e.target;
        if (target?.closest?.('#hud6a-dossier') || target?.closest?.('.hud6a-sq-info-btn')) return;
        this.closeSquadDossier();
      });
    }

    // Top-Right monochrome utility icon buttons (Sound, Menu)
    this._el('hud6a-btn-cam')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.currentTarget.disabled || e.currentTarget.classList.contains('is-disabled')) return;
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onToggleSquadCam?.();
    });
    this._el('hud6a-btn-cutaway')?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onToggleGlobalCutaway?.();
    });
    // Stage 2.48 (?v=248a): Compact Instrument Cluster Strictly Below Minimap
    stopBubble(this._el('hud6a-cam-dock'));
    this._el('hud6a-mini-compass')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      const r3 = this._lastRenderer3d;
      if (r3?.camera && !r3.isSquadCamActive?.()) {
        if (typeof r3.camera.targetYaw === 'number') r3.camera.targetYaw = 0;
        if (typeof r3.camera.yaw === 'number') r3.camera.yaw = 0;
      }
    });
    this._el('hud6a-dock-cutaway')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onToggleGlobalCutaway?.();
    });
    (this._el('hud6a-cam-mode-btn') || this._el('hud6a-dock-immersion'))?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.currentTarget.disabled || e.currentTarget.classList.contains('is-disabled')) return;
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onToggleSquadCam?.();
    });
    // Ensure both HTML entry points use centered 16x16 (13x13px) rotation SVGs & .cam-key-lbl spans.
    const rotSpecs = [
      ['hud6a-dock-rot-left', 'M8.29 12.75A4.55 4.55 0 1 0 4.00 9.15M2.70 7.25L4.00 9.15L5.60 7.55'],
      ['hud6a-dock-rot-right', 'M7.71 12.75A4.55 4.55 0 1 1 12.00 9.15M13.30 7.25L12.00 9.15L10.40 7.55']
    ];
    for (const [btnId, dPath] of rotSpecs) {
      const button = this._el(btnId);
      if (!button) continue;
      const keySpan = button.querySelector('.hud6a-rot-key');
      if (keySpan) keySpan.classList.add('cam-key-lbl');
      const glyph = button.querySelector('span.hud6a-rot-glyph');
      if (glyph) {
        glyph.outerHTML = `<svg class="hud6a-rot-glyph" aria-hidden="true" viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="${dPath}"/></svg>`;
      }
    }
    this._el('hud6a-dock-rot-left')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onRotateCamera?.(-1);
    });
    this._el('hud6a-dock-rot-right')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onRotateCamera?.(1);
    });
    this._el('hud6a-auto-overview')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onToggleAutoBattleMode?.('overview');
    });
    this._el('hud6a-auto-urban')?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onToggleAutoBattleMode?.('urban');
    });
    const bindDockZoomHoldBtn = (btnEl, stepFactor, holdFactor) => {
      if (!btnEl) return;
      let holdDelayId = null;
      let holdTickId = null;
      let handledByPointerDown = false;
      const stopHold = () => {
        if (holdDelayId) { clearTimeout(holdDelayId); holdDelayId = null; }
        if (holdTickId) { clearInterval(holdTickId); holdTickId = null; }
      };
      const isAtLimit = () => Boolean(
        btnEl.disabled ||
        btnEl.classList.contains('is-at-limit') ||
        btnEl.getAttribute('aria-disabled') === 'true'
      );
      btnEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.stopPropagation();
        stopHold();
        if (isAtLimit()) {
          handledByPointerDown = true;
          return;
        }
        handledByPointerDown = true;
        this.handlers.onUiClick?.();
        this.handlers.onZoomCamera?.(stepFactor, { fromDock: true });
        holdDelayId = setTimeout(() => {
          holdDelayId = null;
          holdTickId = setInterval(() => {
            if (isAtLimit()) {
              stopHold();
              return;
            }
            this.handlers.onZoomCamera?.(holdFactor, { fromDock: true, fromHold: true });
          }, 80);
        }, 230);
      });
      btnEl.addEventListener('pointerup', stopHold);
      btnEl.addEventListener('pointercancel', stopHold);
      btnEl.addEventListener('pointerleave', stopHold);
      btnEl.addEventListener('blur', stopHold);
      btnEl.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        stopHold();
        btnEl.blur?.();
        if (handledByPointerDown) {
          handledByPointerDown = false;
          return;
        }
        if (isAtLimit()) return;
        this.handlers.onUiClick?.();
        this.handlers.onZoomCamera?.(stepFactor, { fromDock: true });
      });
    };
    bindDockZoomHoldBtn(this._el('hud6a-cam-zoom-out') || this._el('hud6a-dock-zoom-out'), 1 / 1.095, 1 / 1.052);
    bindDockZoomHoldBtn(this._el('hud6a-cam-zoom-in') || this._el('hud6a-dock-zoom-in'), 1.095, 1.052);
    this._el('hud6a-btn-sound')?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.currentTarget.blur?.();
      this.handlers.onToggleMute?.();
      this._syncHud6aSoundBtn(this.lang);
    });
    this._el('hud6a-btn-menu')?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onOpenSettings?.();
    });

    // Left Squad Strip: delegated click, context-menu, and strictly-scoped hover dossier card (mouseenter / mouseleave)
    const squadStripEl = this._el('hud6a-squad-strip');
    squadStripEl?.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      const card = e.target?.closest?.('.hud6a-sq-tile');
      if (!card) return;
      const uid = Number(card.dataset.uid);
      if (!Number.isFinite(uid)) return;
      card.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onSelectUnit?.(uid, { forceCenter: true, fromSquadStrip: true });
    });
    squadStripEl?.addEventListener('mouseover', (e) => {
      const card = e.target?.closest?.('.hud6a-sq-tile');
      if (!card || !squadStripEl.contains(card)) {
        this.clearRosterHoverCard();
        return;
      }
      const uid = Number(card.dataset.uid);
      if (!Number.isFinite(uid)) {
        this.clearRosterHoverCard();
        return;
      }
      if (this._rosterHoveredUid !== uid || this._rosterHoveredCardEl !== card) {
        this._rosterHoveredUid = uid;
        this._rosterHoveredCardEl = card;
        this._lastHoverCardPosKey = '';
        this.syncHud6aUnitHoverCard(this._lastState || null, this._lastUiState || {}, this._lastRenderer3d || null);
      }
    });
    squadStripEl?.addEventListener('mouseout', (e) => {
      const relCard = e.relatedTarget?.closest?.('.hud6a-sq-tile');
      if (relCard && squadStripEl.contains(relCard)) return;
      this.clearRosterHoverCard();
    });
    squadStripEl?.addEventListener('mouseleave', () => {
      this.clearRosterHoverCard();
    });
    squadStripEl?.addEventListener('contextmenu', (e) => {
      const card = e.target?.closest?.('.hud6a-sq-tile');
      if (!card) return;
      e.preventDefault();
      e.stopPropagation();
      const uid = Number(card.dataset.uid);
      if (Number.isFinite(uid)) {
        this.handlers.onUiClick?.();
        this.toggleSquadDossier(uid);
      }
    });
    // Top-Left Satellite Sector Recon Pulse & Bottom HQ Support
    const activateSupport = (e) => {
      e.stopPropagation();
      const btn = e.target?.closest?.('.hud6a-hq-btn');
      if (!btn) return;
      const hqId = btn.dataset.hq;
      if (!hqId) return;
      btn.blur?.();
      this.handlers.onUiClick?.();
      if (hqId === 'hq_satellite' && this.handlers.onTriggerSatellitePulse) {
        this.handlers.onTriggerSatellitePulse();
        return;
      }
      this.handlers.onActivateHq?.(hqId);
    };
    this._el('hud6a-hq')?.addEventListener('click', activateSupport);
    this._el('hud6a-medkit')?.addEventListener('click', (e) => {
      const btn = e.currentTarget;
      if (btn.disabled || !btn.dataset.action) return;
      btn.blur();
      this.handlers.onUiClick?.();
      this.handlers.onUnitAction?.(btn.dataset.action);
    });

    // Bottom-Left: persistent delegated click listener on #hud6a-bl (squad selection + (i) dossier toggle!)
    this._el('hud6a-bl')?.addEventListener('click', (e) => {
      e.stopPropagation();
      const infoBtn = e.target?.closest?.('.hud6a-sq-info-btn');
      if (infoBtn) {
        const uid = Number(infoBtn.dataset.uid);
        if (!Number.isFinite(uid)) return;
        infoBtn.blur?.();
        this.handlers.onUiClick?.();
        this.toggleSquadDossier(uid);
        return;
      }
      const card = e.target?.closest?.('.hud6a-squad-card');
      if (!card) return;
      const uid = Number(card.dataset.uid);
      if (!Number.isFinite(uid)) return;
      card.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onSelectUnit?.(uid, { forceCenter: true });
    });

    // Bottom-Center frameless tactics: F Defend & Tab Next Squad
    this._el('hud6a-tact-defend')?.addEventListener('click', (e) => {
      e.stopPropagation();
      if (e.currentTarget.disabled) return;
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onSquadDockDefend?.();
    });
    this._el('hud6a-next-squad')?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onSquadDockNextSquad?.();
    });

    // Bottom-Center 3 weapon slots: 1 Rifle/Primary, 2 Grenade, 3 RPG (hover previews tactical range & mini-pill!)
    for (const mode of ['mg', 'grenade', 'rpg']) {
      const wEl = this._el(`hud6a-w-${mode}`);
      wEl?.addEventListener('click', (e) => {
        e.stopPropagation();
        if (e.currentTarget.disabled) return;
        e.currentTarget.blur?.();
        this.handlers.onUiClick?.();
        this.handlers.onSelectAssaultWeapon?.(mode);
      });
      wEl?.addEventListener('pointerenter', () => {
        if (wEl.disabled || wEl.classList.contains('hidden')) return;
        this.handlers.onWeaponSlotHover?.(mode);
      });
      wEl?.addEventListener('pointerleave', () => {
        this.handlers.onWeaponSlotHover?.(null);
      });
    }
    const dock = this._el('hud6a-bc');
    const leaveWeaponDock = () => this.handlers.onWeaponSlotHover?.(null);
    dock?.addEventListener('pointerleave', leaveWeaponDock);
    dock?.addEventListener('pointercancel', leaveWeaponDock);

    // Top-Left AI Control Bar (`АВТОБОЙ` + `ИИ: АВТО / ТАКТИКА`)
    this._el('hud6a-autobattle-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onToggleAutoBattle?.();
    });
    this._el('hud6a-ai-mode-btn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      this.handlers.onOpenSettings?.();
    });
    this._el('hud6a-auto-turn')?.addEventListener('click', () => this.handlers.onAutoTurn?.());
    this._el('hud6a-doctrine')?.addEventListener('click', () => this.handlers.onCycleAutoBattleDoctrine?.());
    this._el('hud6a-tempo')?.addEventListener('click', () =>
      this.handlers.onSetAutoBattleSpeed?.(({1:2,2:4,4:1})[this._lastUiState?.autoBattleSpeed] || 1));

    // Bottom-Right: End Turn
    this._el('hud6a-end-turn')?.addEventListener('click', (e) => {
      e.stopPropagation();
      e.currentTarget.blur?.();
      this.handlers.onUiClick?.();
      if (this.handlers.onSquadDockEndTurn) {
        this.handlers.onSquadDockEndTurn();
      } else {
        this.handlers.onEndTurn?.();
      }
    });

    // Keyboard capture for Escape (close Dossier), F (Defend) & Tab (Next Squad) in 6A-final battle HUD
    // Q & E remain 100% dedicated to camera rotation!
    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', (e) => {
        if (e.ctrlKey || e.altKey || e.metaKey) return;
        if (e.code === 'Escape' && this._dossierOpenUid != null) {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.closeSquadDossier();
          return;
        }
        if (e.code !== 'KeyF' && e.code !== 'KeyG' && e.code !== 'Tab') return;
        const tag = e.target?.tagName;
        if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;
        const gs = this._el('game-screen');
        if (!gs || gs.classList.contains('hidden')) return;
        if (document.querySelector('.modal-backdrop:not(.hidden), #campaign-modal:not(.hidden), #battle-guide-modal:not(.hidden)')) return;
        if (e.code === 'Tab') {
          e.preventDefault();
          e.stopImmediatePropagation();
          if (document.activeElement?.blur) document.activeElement.blur();
          if (!e.repeat) {
            this.handlers.onUiClick?.();
            this.toggleMinimapCollapsed();
          }
          return;
        }
        if (e.repeat) return;
        if (e.code === 'KeyF' || e.code === 'KeyG') {
          e.preventDefault();
          e.stopImmediatePropagation();
          this.handlers.onUiClick?.();
          this.handlers.onSquadDockDefend?.();
        }
      }, { capture: true });
    }
  }
}

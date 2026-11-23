// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Fault-Tolerant LocalStorage Progress & Settings
// Safely survives corrupted JSON, missing keys, and restricted VK Play WebViews.
// Zero core mutations, zero external dependencies.
// ═══════════════════════════════════════════════════════════════════════════

const STORAGE_KEY = 'gz2026_vkplay_profile_v1';
const ACTIVE_MATCH_KEY = 'gz2026_active_match_v1';

const DEFAULT_SETTINGS = {
  lang: 'ru',
  muted: false,
  graphicsMode: '3d',
  strikeCamMode: 'full',
  beginnerMode: true,
  guideEnabled: true,
  flyoverEnabled: true,
  autoCycleUnit: true,
  duelCamEnabled: true,
  moveCamMode: 'mini_film',
  smartHqAuto: true,
  buildingCutawayMode: 'auto'
};

function sanitizeProfile(raw) {
  const out = {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    completed: {},
    puzzlesSolved: {},
    career: {
      hangarUnits: [],
      ewDestroyed: 0,
      zeroLossWins: 0
    }
  };
  if (!raw || typeof raw !== 'object') return out;

  if (raw.settings && typeof raw.settings === 'object') {
    const s = raw.settings;
    if (s.lang === 'ru' || s.lang === 'en') out.settings.lang = s.lang;
    if (typeof s.muted === 'boolean') out.settings.muted = s.muted;
    if (s.graphicsMode === 'hd25d' || s.graphicsMode === '3d' || s.graphicsMode === 'schematic') {
      out.settings.graphicsMode = s.graphicsMode;
    }
    if (s.strikeCamMode === 'full' || s.strikeCamMode === 'pip' || s.strikeCamMode === 'off') {
      out.settings.strikeCamMode = s.strikeCamMode;
    }
    if (typeof s.beginnerMode === 'boolean') out.settings.beginnerMode = s.beginnerMode;
    if (typeof s.guideEnabled === 'boolean') out.settings.guideEnabled = s.guideEnabled;
    if (typeof s.flyoverEnabled === 'boolean') out.settings.flyoverEnabled = s.flyoverEnabled;
    if (typeof s.autoCycleUnit === 'boolean') out.settings.autoCycleUnit = s.autoCycleUnit;
    if (typeof s.duelCamEnabled === 'boolean') out.settings.duelCamEnabled = s.duelCamEnabled;
    if (s.moveCamMode === 'mini_film' || s.moveCamMode === 'assault_only' || s.moveCamMode === 'hq') {
      out.settings.moveCamMode = s.moveCamMode;
    }
    if (typeof s.smartHqAuto === 'boolean') out.settings.smartHqAuto = s.smartHqAuto;
    if (s.buildingCutawayMode === 'auto' || s.buildingCutawayMode === 'always_low' || s.buildingCutawayMode === 'full') {
      out.settings.buildingCutawayMode = s.buildingCutawayMode;
    }
  }

  if (raw.completed && typeof raw.completed === 'object') {
    for (const [scId, rec] of Object.entries(raw.completed)) {
      if (!scId || typeof rec !== 'object' || !rec) continue;
      const stars = Math.max(1, Math.min(3, Math.floor(Number(rec.stars) || 1)));
      const bestTurns = Math.max(1, Math.floor(Number(rec.bestTurns) || 1));
      const bestLosses = Math.max(0, Math.floor(Number(rec.bestLosses) || 0));
      const victories = Math.max(1, Math.floor(Number(rec.victories) || 1));
      out.completed[scId] = { stars, bestTurns, bestLosses, victories };
    }
  }

  if (raw.puzzlesSolved && typeof raw.puzzlesSolved === 'object') {
    for (const [pid, ok] of Object.entries(raw.puzzlesSolved)) {
      if (pid && ok) out.puzzlesSolved[pid] = true;
    }
  }

  if (raw.career && typeof raw.career === 'object') {
    if (Array.isArray(raw.career.hangarUnits)) {
      out.career.hangarUnits = Array.from(new Set(raw.career.hangarUnits.filter((x) => typeof x === 'string'))).slice(0, 32);
    }
    out.career.ewDestroyed = Math.max(0, Math.floor(Number(raw.career.ewDestroyed) || 0));
    out.career.zeroLossWins = Math.max(0, Math.floor(Number(raw.career.zeroLossWins) || 0));
  }
  return out;
}

export function loadProfile() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) {
      return sanitizeProfile(null);
    }
    const rawStr = window.localStorage.getItem(STORAGE_KEY);
    if (!rawStr) {
      // Smoothly migrate legacy keys if present
      const legacy = sanitizeProfile(null);
      const gfx = window.localStorage.getItem('gz2026_gfx_mode');
      if (gfx === 'hd25d' || gfx === 'schematic') legacy.settings.graphicsMode = gfx;
      const beg = window.localStorage.getItem('gz2026_beginner_mode');
      if (beg === '0' || beg === 'false') legacy.settings.beginnerMode = false;
      return legacy;
    }
    const parsed = JSON.parse(rawStr);
    return sanitizeProfile(parsed);
  } catch {
    // Corrupted JSON or sandboxed storage -> recover safely without crashing
    return sanitizeProfile(null);
  }
}

export function saveProfile(profile) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    const clean = sanitizeProfile(profile);
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    return true;
  } catch {
    return false;
  }
}

export function updateSavedSettings(patch = {}) {
  const prof = loadProfile();
  prof.settings = sanitizeProfile({ settings: { ...prof.settings, ...patch } }).settings;
  saveProfile(prof);
  return prof;
}

/**
 * Compute fair 1-3 tactical star rating on victory.
 *  - 1 star: Mission accomplished
 *  - 2 stars: <= 1 squad lost OR cleared within par turns
 *  - 3 stars: 0 squads lost AND cleared within par turns
 */
export function computeMissionStars(state) {
  if (!state || state.winner !== 'player') return 0;
  const turns = Math.max(1, state.turn || 1);
  const losses = Math.max(0, state.stats?.enemyKills ?? state.stats?.playerLosses ?? 0);
  const parTurns = state.scenario?.isTutorial ? 5 : 9;
  if (losses === 0 && turns <= parTurns) return 3;
  if (losses <= 1 || turns <= parTurns) return 2;
  return 1;
}

export function recordMissionVictory(state) {
  if (!state || state.winner !== 'player' || !state.scenarioId) {
    return { profile: loadProfile(), stars: 0 };
  }
  const prof = loadProfile();
  const stars = computeMissionStars(state);
  const turns = Math.max(1, state.turn || 1);
  const losses = Math.max(0, state.stats?.enemyKills ?? state.stats?.playerLosses ?? 0);
  const prev = prof.completed[state.scenarioId];
  prof.completed[state.scenarioId] = {
    stars: Math.max(stars, prev?.stars || 0),
    bestTurns: prev ? Math.min(prev.bestTurns, turns) : turns,
    bestLosses: prev ? Math.min(prev.bestLosses, losses) : losses,
    victories: (prev?.victories || 0) + 1
  };
  if (losses === 0) {
    prof.career.zeroLossWins = (prof.career.zeroLossWins || 0) + 1;
  }
  saveProfile(prof);
  return { profile: prof, stars };
}

export function recordPuzzleSolved(puzzleId) {
  if (!puzzleId) return loadProfile();
  const prof = loadProfile();
  prof.puzzlesSolved[puzzleId] = true;
  saveProfile(prof);
  return prof;
}

export function recordHangarInspect(typeId) {
  if (!typeId) return loadProfile();
  const prof = loadProfile();
  if (!prof.career.hangarUnits.includes(typeId)) {
    prof.career.hangarUnits.push(typeId);
  }
  saveProfile(prof);
  return prof;
}

export function recordEwDestroyed() {
  const prof = loadProfile();
  prof.career.ewDestroyed = (prof.career.ewDestroyed || 0) + 1;
  saveProfile(prof);
  return prof;
}

export const COMMANDER_RANKS = [
  { id: 'cadet',     minPts: 0,  key: 'career.rank.cadet',     badge: 'I' },
  { id: 'platoon',   minPts: 3,  key: 'career.rank.platoon',   badge: 'II' },
  { id: 'battalion', minPts: 8,  key: 'career.rank.battalion', badge: 'III' },
  { id: 'brigade',   minPts: 15, key: 'career.rank.brigade',   badge: 'IV' },
  { id: 'theater',   minPts: 24, key: 'career.rank.theater',   badge: 'V' }
];

export function computeCommanderCareer(profile) {
  const prof = sanitizeProfile(profile);
  const completedIds = Object.keys(prof.completed);
  const tutCount = ['tut_1_fpv', 'tut_2_ew', 'tut_3_night'].filter((id) => prof.completed[id]).length;
  const totalStars = Object.values(prof.completed).reduce((s, r) => s + (r.stars || 0), 0);
  const puzzleCount = Object.keys(prof.puzzlesSolved).length;
  const hangarCount = prof.career.hangarUnits.length;
  const ewKills = prof.career.ewDestroyed || 0;
  const zeroLossWins = prof.career.zeroLossWins || Object.values(prof.completed).filter((r) => r.bestLosses === 0).length;
  const bakhmutWon = Boolean(prof.completed.bakhmut);

  const medals = [
    { id: 'grad_basic',  unlocked: tutCount >= 3,      titleKey: 'career.m.basic.t',   descKey: 'career.m.basic.d',   icon: '★' },
    { id: 'hangar_3d',   unlocked: hangarCount >= 1,   titleKey: 'career.m.hangar.t',  descKey: 'career.m.hangar.d',  icon: '◈' },
    { id: 'ew_breaker',  unlocked: ewKills >= 1 || Boolean(prof.puzzlesSolved.break_ew) || Boolean(prof.completed.tut_2_ew), titleKey: 'career.m.ew.t', descKey: 'career.m.ew.d', icon: '⚡' },
    { id: 'puzzle_ace',  unlocked: puzzleCount >= 8,   titleKey: 'career.m.puzzles.t', descKey: 'career.m.puzzles.d', icon: '❖' },
    { id: 'zero_loss',   unlocked: zeroLossWins >= 1,  titleKey: 'career.m.clean.t',   descKey: 'career.m.clean.d',   icon: '⛨' },
    { id: 'bakhmut_vet', unlocked: bakhmutWon,         titleKey: 'career.m.bakhmut.t', descKey: 'career.m.bakhmut.d', icon: '✦' }
  ];

  const unlockedMedals = medals.filter((m) => m.unlocked).length;
  const points = totalStars + puzzleCount + (hangarCount >= 1 ? 1 : 0) + unlockedMedals * 2;

  let rank = COMMANDER_RANKS[0];
  let nextRank = COMMANDER_RANKS[1] || null;
  for (let i = 0; i < COMMANDER_RANKS.length; i++) {
    if (points >= COMMANDER_RANKS[i].minPts) {
      rank = COMMANDER_RANKS[i];
      nextRank = COMMANDER_RANKS[i + 1] || null;
    }
  }

  return {
    rank,
    nextRank,
    points,
    totalStars,
    completedMissions: completedIds.length,
    tutCount,
    puzzleCount,
    hangarCount,
    ewKills,
    zeroLossWins,
    medals,
    unlockedMedals
  };
}

/**
 * Clear tutorial completion marks so a player can replay the beginner lessons cleanly from scratch.
 */
export function resetTutorialProgress() {
  const prof = loadProfile();
  for (const id of ['tut_1_fpv', 'tut_2_ew_supply', 'tut_3_night_hq', 'tut_2_ew', 'tut_3_night']) {
    if (prof.completed && id in prof.completed) {
      delete prof.completed[id];
    }
  }
  saveProfile(prof);
  return prof;
}

/**
 * Save/load active battle snapshot for the Main Menu "ПРОДОЛЖИТЬ БОЙ" button.
 */
const MAX_ACTIVE_MATCH_BYTES = 512 * 1024; // 512 KB quota safety ceiling for VK Play WebViews

export function saveActiveMatch(serializedState, meta = {}) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    if (!serializedState || typeof serializedState !== 'string') return false;
    if (serializedState.length > MAX_ACTIVE_MATCH_BYTES) return false;
    const payload = {
      v: 1,
      savedAt: Date.now(),
      scenarioId: meta.scenarioId || 'bridgehead_2026',
      turn: Math.max(1, Math.floor(Number(meta.turn) || 1)),
      stage: Math.max(1, Math.floor(Number(meta.stage) || 1)),
      stateJson: serializedState
    };
    const encoded = JSON.stringify(payload);
    if (encoded.length > MAX_ACTIVE_MATCH_BYTES) return false;
    window.localStorage.setItem(ACTIVE_MATCH_KEY, encoded);
    return true;
  } catch {
    // Recover safely from QuotaExceededError without crashing gameplay
    try { window.localStorage?.removeItem(ACTIVE_MATCH_KEY); } catch (_) {}
    return false;
  }
}

export function loadActiveMatch() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(ACTIVE_MATCH_KEY);
    if (!raw || raw.length > MAX_ACTIVE_MATCH_BYTES) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed.stateJson !== 'string') return null;
    // Validate inner serialized state JSON is non-corrupted before exposing to UI
    const inner = JSON.parse(parsed.stateJson);
    if (!inner || typeof inner !== 'object' || !Array.isArray(inner.grid)) {
      window.localStorage.removeItem(ACTIVE_MATCH_KEY);
      return null;
    }
    return parsed;
  } catch {
    try { window.localStorage?.removeItem(ACTIVE_MATCH_KEY); } catch (_) {}
    return null;
  }
}

export function hasActiveMatch() {
  return Boolean(loadActiveMatch());
}

export function clearActiveMatch() {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.removeItem(ACTIVE_MATCH_KEY);
  } catch {
    // ignore storage errors
  }
}

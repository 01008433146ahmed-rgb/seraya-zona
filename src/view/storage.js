// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Fault-Tolerant LocalStorage Progress & Settings
// Safely survives corrupted JSON, missing keys, and restricted VK Play WebViews.
// Zero core mutations, zero external dependencies.
// ═══════════════════════════════════════════════════════════════════════════

const STORAGE_KEY = 'gz2026_vkplay_profile_v1';

const DEFAULT_SETTINGS = {
  lang: 'ru',
  muted: false,
  graphicsMode: 'hd25d',
  strikeCamMode: 'full',
  beginnerMode: true,
  guideEnabled: true
};

function sanitizeProfile(raw) {
  const out = {
    version: 1,
    settings: { ...DEFAULT_SETTINGS },
    completed: {}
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
  saveProfile(prof);
  return { profile: prof, stars };
}

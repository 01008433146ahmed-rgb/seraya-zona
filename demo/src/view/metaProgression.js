// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Meta-Progression, Veteran Roster & Achievements
// Zero external CDN dependencies, 100% safe localStorage + optional VK Play SDK Bridge.
// ═══════════════════════════════════════════════════════════════════════════

import { getUnitType } from '../core/config.js?v=6fe11027e5cb';
import { getSafeLocalStorage, detectPlatformRuntime } from '../platform/vkplayBridge.js?v=6fe11027e5cb';

export const VETERAN_ROSTER_KEY = 'gz_veteran_roster_v1';
export const ACHIEVEMENTS_KEY = 'gz_achievements_v1';

export const ACHIEVEMENT_DEFS = Object.freeze([
  Object.freeze({
    id: 'first_victory',
    icon: '★',
    nameKey: 'ach.first_victory.name',
    descKey: 'ach.first_victory.desc',
    target: 1,
    counterKey: 'victories'
  }),
  Object.freeze({
    id: 'no_losses',
    icon: '◈',
    nameKey: 'ach.no_losses.name',
    descKey: 'ach.no_losses.desc',
    target: 1,
    counterKey: null
  }),
  Object.freeze({
    id: 'iron_nerve',
    icon: '⚔',
    nameKey: 'ach.iron_nerve.name',
    descKey: 'ach.iron_nerve.desc',
    target: 1,
    counterKey: null
  }),
  Object.freeze({
    id: 'fpv_operator',
    icon: '◎',
    nameKey: 'ach.fpv_operator.name',
    descKey: 'ach.fpv_operator.desc',
    target: 5,
    counterKey: 'fpvKills'
  }),
  Object.freeze({
    id: 'blitzkrieg',
    icon: '⚡',
    nameKey: 'ach.blitzkrieg.name',
    descKey: 'ach.blitzkrieg.desc',
    target: 1,
    counterKey: null
  }),
  Object.freeze({
    id: 'guard_unit',
    icon: '⛨',
    nameKey: 'ach.guard_unit.name',
    descKey: 'ach.guard_unit.desc',
    target: 1,
    counterKey: null
  }),
  Object.freeze({
    id: 'precision_strike',
    icon: '☄',
    nameKey: 'ach.precision_strike.name',
    descKey: 'ach.precision_strike.desc',
    target: 1,
    counterKey: 'hqKills'
  })
]);

const ACHIEVEMENT_MAP = Object.freeze(
  Object.fromEntries(ACHIEVEMENT_DEFS.map((a) => [a.id, a]))
);

function getStore() {
  return getSafeLocalStorage();
}

function readJson(key, fallback) {
  try {
    const raw = getStore().getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : fallback;
  } catch {
    return fallback;
  }
}

function writeJson(key, value) {
  try {
    getStore().setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

// ═══════════════════════════════════════════════════════════════════════════
// 1. Safe VK Play Achievement Bridge (0 external CDN scripts, 0 offline errors)
// ═══════════════════════════════════════════════════════════════════════════

export function sendVkPlayAchievement(achId) {
  if (!achId || typeof window === 'undefined') {
    return { delivered: 'local', id: achId || null };
  }
  try {
    const nativeSdk = window.vkPlaySdk || window.VKPlay || window.vkPlayClient || null;
    if (nativeSdk && typeof nativeSdk.unlockAchievement === 'function') {
      Promise.resolve(nativeSdk.unlockAchievement(achId)).catch(() => {});
      return { delivered: 'vkplay-sdk', id: achId };
    }
    const runtime = detectPlatformRuntime(window);
    if (runtime === 'vkplay-web' && window.vkBridge && typeof window.vkBridge.send === 'function') {
      const embedded = typeof window.vkBridge.isEmbedded === 'function' ? window.vkBridge.isEmbedded() : false;
      if (embedded) {
        Promise.resolve(
          window.vkBridge.send('VKWebAppStorageSet', {
            key: `gz_ach_${achId}`,
            value: '1'
          })
        ).catch(() => {});
        return { delivered: 'vkbridge-embedded', id: achId };
      }
    }
  } catch {
    // Silent fallback to localStorage outside VK Play iFrame
  }
  return { delivered: 'local', id: achId };
}

// ═══════════════════════════════════════════════════════════════════════════
// 2. Persistent Veteran Squad Roster (gz_veteran_roster_v1)
// ═══════════════════════════════════════════════════════════════════════════

function normalizeVeteranEntry(raw) {
  if (!raw || typeof raw !== 'object' || !raw.typeId) return null;
  const uType = getUnitType(raw.typeId);
  if (!uType || uType.id === 'hq_bunker') return null;
  return {
    typeId: uType.id,
    category: raw.category || uType.category || 'infantry',
    callsignKey: typeof raw.callsignKey === 'string' && raw.callsignKey ? raw.callsignKey : null,
    callsignNum: Number.isFinite(raw.callsignNum) ? Math.max(0, Math.floor(raw.callsignNum)) : 0,
    xp: Math.max(0, Math.floor(Number(raw.xp) || 0)),
    veteranRank: Math.max(0, Math.floor(Number(raw.veteranRank) || 0)),
    isVeteran: Boolean(raw.isVeteran || (Number(raw.veteranRank) || 0) >= 1),
    kills: Math.max(0, Math.floor(Number(raw.kills) || 0)),
    traits: Array.isArray(raw.traits) ? raw.traits.filter((tr) => typeof tr === 'string').slice(0, 4) : [],
    battlesSurvived: Math.max(1, Math.floor(Number(raw.battlesSurvived) || 1))
  };
}

export function loadVeteranRoster() {
  const data = readJson(VETERAN_ROSTER_KEY, { version: 1, veterans: [] });
  const list = Array.isArray(data.veterans) ? data.veterans.map(normalizeVeteranEntry).filter(Boolean) : [];
  return { version: 1, veterans: list };
}

export function saveVeteranRosterFromVictory(state) {
  if (!state || state.winner !== 'player') return loadVeteranRoster();
  if (state.scenario?.isTutorial || state.scenario?.isPuzzle || state.scenarioId === 'training_ground') {
    return loadVeteranRoster();
  }

  const prev = loadVeteranRoster();
  const bySignature = new Map();
  for (const v of prev.veterans) {
    const sig = v.callsignKey ? `${v.typeId}:${v.callsignKey}:${v.callsignNum || 0}` : `${v.typeId}:idx:${bySignature.size}`;
    bySignature.set(sig, { ...v });
  }

  const survivors = (state.units || []).filter(
    (u) => u && u.alive && u.team === 'player' && u.typeId !== 'hq_bunker'
  );

  for (const u of survivors) {
    const uType = getUnitType(u.typeId);
    if (!uType) continue;
    const hasProgress = Boolean(
      u.isVeteran ||
      (u.veteranRank || 0) > 0 ||
      (u.kills || 0) > 0 ||
      (u.xp || 0) > 0 ||
      u.callsignKey
    );
    if (!hasProgress) continue;

    const sig = u.callsignKey
      ? `${u.typeId}:${u.callsignKey}:${u.callsignNum || 0}`
      : `${u.typeId}:uid:${u.uid}`;
    const existing = bySignature.get(sig);
    const mergedTraits = Array.from(
      new Set([...(existing?.traits || []), ...(Array.isArray(u.traits) ? u.traits : [])])
    ).slice(0, 4);

    const entry = normalizeVeteranEntry({
      typeId: u.typeId,
      category: uType.category,
      callsignKey: u.callsignKey || existing?.callsignKey || null,
      callsignNum: u.callsignNum || existing?.callsignNum || 0,
      xp: Math.max(existing?.xp || 0, u.xp || 0),
      veteranRank: Math.max(existing?.veteranRank || 0, u.veteranRank || 0),
      isVeteran: Boolean(existing?.isVeteran || u.isVeteran || (u.veteranRank || 0) >= 1),
      kills: Math.max(existing?.kills || 0, u.kills || 0),
      traits: mergedTraits,
      battlesSurvived: (existing?.battlesSurvived || 0) + 1
    });
    if (entry) bySignature.set(sig, entry);
  }

  const sorted = Array.from(bySignature.values())
    .sort(
      (a, b) =>
        (Number(b.isVeteran) - Number(a.isVeteran)) ||
        (b.veteranRank - a.veteranRank) ||
        (b.kills - a.kills) ||
        (b.xp - a.xp) ||
        (b.battlesSurvived - a.battlesSurvived)
    )
    .slice(0, 32);

  const payload = { version: 1, veterans: sorted };
  writeJson(VETERAN_ROSTER_KEY, payload);
  return payload;
}

export function clearVeteranRoster() {
  try {
    getStore().removeItem(VETERAN_ROSTER_KEY);
  } catch {
    // ignore storage errors
  }
  return { version: 1, veterans: [] };
}

export function getVeteranRosterSummary() {
  const { veterans } = loadVeteranRoster();
  let rankedCount = 0;
  let totalKills = 0;
  for (const v of veterans) {
    if (v.isVeteran || v.veteranRank >= 1) rankedCount += 1;
    totalKills += v.kills || 0;
  }
  return {
    total: veterans.length,
    rankedCount,
    totalKills,
    veterans
  };
}

// ═══════════════════════════════════════════════════════════════════════════
// 3. Achievements Registry & Persistence (gz_achievements_v1)
// ═══════════════════════════════════════════════════════════════════════════

function createDefaultAchievementsState() {
  return {
    version: 1,
    unlocked: {},
    counters: {
      fpvKills: 0,
      victories: 0,
      hqKills: 0
    }
  };
}

export function loadAchievementsState() {
  const fallback = createDefaultAchievementsState();
  const data = readJson(ACHIEVEMENTS_KEY, fallback);
  const unlocked = data.unlocked && typeof data.unlocked === 'object' ? { ...data.unlocked } : {};
  const counters = {
    fpvKills: Math.max(0, Math.floor(Number(data.counters?.fpvKills) || 0)),
    victories: Math.max(0, Math.floor(Number(data.counters?.victories) || 0)),
    hqKills: Math.max(0, Math.floor(Number(data.counters?.hqKills) || 0))
  };
  return { version: 1, unlocked, counters };
}

function saveAchievementsState(achState) {
  writeJson(ACHIEVEMENTS_KEY, achState);
}

export function unlockAchievement(achId, achStateOverride = null) {
  const def = ACHIEVEMENT_MAP[achId];
  if (!def) return { newlyUnlocked: false, def: null, bridge: null };
  const st = achStateOverride || loadAchievementsState();
  if (st.unlocked[achId]) {
    return { newlyUnlocked: false, def, bridge: null };
  }
  st.unlocked[achId] = { unlockedAt: Date.now() };
  saveAchievementsState(st);
  const bridge = sendVkPlayAchievement(achId);
  return { newlyUnlocked: true, def, bridge };
}

export function recordFpvKills(killCount = 1) {
  const n = Math.max(0, Math.floor(Number(killCount) || 0));
  if (n <= 0) return { newlyUnlocked: [] };
  const st = loadAchievementsState();
  st.counters.fpvKills = (st.counters.fpvKills || 0) + n;
  saveAchievementsState(st);
  const newlyUnlocked = [];
  if (st.counters.fpvKills >= 5) {
    const res = unlockAchievement('fpv_operator', st);
    if (res.newlyUnlocked && res.def) newlyUnlocked.push(res.def);
  }
  return { newlyUnlocked, fpvKills: st.counters.fpvKills };
}

export function recordHqStrikeKill(killCount = 1) {
  const n = Math.max(0, Math.floor(Number(killCount) || 0));
  if (n <= 0) return { newlyUnlocked: [] };
  const st = loadAchievementsState();
  st.counters.hqKills = (st.counters.hqKills || 0) + n;
  saveAchievementsState(st);
  const newlyUnlocked = [];
  if (st.counters.hqKills >= 1) {
    const res = unlockAchievement('precision_strike', st);
    if (res.newlyUnlocked && res.def) newlyUnlocked.push(res.def);
  }
  return { newlyUnlocked, hqKills: st.counters.hqKills };
}

export function evaluateVictoryAchievements(state) {
  if (!state || state.winner !== 'player') return [];
  if (state.scenario?.isTutorial || state.scenario?.isPuzzle || state.scenarioId === 'training_ground') {
    return [];
  }
  const st = loadAchievementsState();
  st.counters.victories = (st.counters.victories || 0) + 1;
  saveAchievementsState(st);

  const newlyUnlocked = [];
  const tryUnlock = (id) => {
    const res = unlockAchievement(id, st);
    if (res.newlyUnlocked && res.def) newlyUnlocked.push(res.def);
  };

  // 1. First Victory
  tryUnlock('first_victory');

  // 2. Zero Losses
  const playerUnits = (state.units || []).filter((u) => u && u.team === 'player');
  const deadPlayerCount = playerUnits.filter((u) => !u.alive).length;
  const totalLosses = Math.max(deadPlayerCount, state.stats?.enemyKills || 0);
  if (totalLosses === 0) {
    tryUnlock('no_losses');
  }

  // 3. Iron Nerve (Hardcore victory)
  if (state.combatDifficulty === 'hardcore') {
    tryUnlock('iron_nerve');
  }

  // 4. FPV Operator (cumulative >= 5)
  if ((st.counters.fpvKills || 0) >= 5) {
    tryUnlock('fpv_operator');
  }

  // 5. Blitzkrieg (Secondary Objective completed)
  if (state.secondaryObjective?.status === 'completed') {
    tryUnlock('blitzkrieg');
  }

  // 6. Guard Unit (at least one surviving friendly squad reached veteran status / rank >= 1)
  const hasSurvivingVeteran = playerUnits.some(
    (u) => u.alive && u.typeId !== 'hq_bunker' && (u.isVeteran || (u.veteranRank || 0) >= 1)
  );
  if (hasSurvivingVeteran) {
    tryUnlock('guard_unit');
  }

  return newlyUnlocked;
}

export function getAchievementsOverview() {
  const st = loadAchievementsState();
  const items = ACHIEVEMENT_DEFS.map((def) => {
    const unlocked = Boolean(st.unlocked[def.id]);
    const currentVal = def.counterKey ? (st.counters[def.counterKey] || 0) : (unlocked ? 1 : 0);
    return {
      ...def,
      unlocked,
      unlockedAt: st.unlocked[def.id]?.unlockedAt || null,
      progress: Math.min(def.target, currentVal),
      target: def.target
    };
  });
  const unlockedCount = items.filter((it) => it.unlocked).length;
  return {
    unlockedCount,
    totalCount: items.length,
    counters: st.counters,
    items
  };
}

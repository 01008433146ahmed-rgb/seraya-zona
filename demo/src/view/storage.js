// ═══════════════════════════════════════════════════════════════════════════
// GREY ZONE 2026 (СЕРАЯ ЗОНА) — Fault-Tolerant VK Play Chunked Storage
// Enforces <= 4000 bytes per chunk + CRC32 integrity verification + automatic
// failover to mirrored backup slot on corrupted JSON, plus async vkBridge sync.
// Zero core mutations, zero external dependencies.
// ═══════════════════════════════════════════════════════════════════════════

import { deserializeState, serializeState } from '../core/state.js?v=7e041e77d854';
import {
  VK_STORAGE_CHUNK_MAX_BYTES,
  crc32String,
  getSafeLocalStorage,
  updateDebugPlatformTelemetry,
  vkPlayBridge
} from '../platform/vkplayBridge.js?v=7e041e77d854';

const STORAGE_KEY = 'gz2026_vkplay_profile_v1';
const ACTIVE_MATCH_KEY = 'gz2026_active_match_v1';
const PROFILE_SLOT_PREFIX = 'sz_profile_v2';
const MATCH_SLOT_PREFIX = 'sz_active_match_v2';
export const CHUNK_MAX_BYTES = VK_STORAGE_CHUNK_MAX_BYTES; // Strictly 4000 bytes per VK Storage chunk

const _utf8Encoder = new TextEncoder();

function utf8ByteLength(str) {
  return _utf8Encoder.encode(str).byteLength;
}

/**
 * Split UTF-8 text into chunks where EVERY chunk is strictly <= maxBytes (default 4000 bytes)
 * without splitting multi-byte UTF-8 characters or surrogate pairs.
 */
export function splitStringByUtf8Bytes(text, maxBytes = CHUNK_MAX_BYTES) {
  const limit = Math.max(64, Math.min(CHUNK_MAX_BYTES, Math.floor(Number(maxBytes) || CHUNK_MAX_BYTES)));
  const str = String(text ?? '');
  if (str.length === 0) return [''];
  const chunks = [];
  let cur = '';
  let curBytes = 0;
  for (const ch of str) {
    const chBytes = utf8ByteLength(ch);
    if (curBytes + chBytes > limit && cur.length > 0) {
      chunks.push(cur);
      cur = ch;
      curBytes = chBytes;
    } else {
      cur += ch;
      curBytes += chBytes;
    }
  }
  if (cur.length > 0) chunks.push(cur);
  return chunks;
}

/**
 * Encode any JSON-serializable payload into VK-compliant chunks (<= 4000 bytes each) + CRC32 metadata.
 */
export function encodeChunkedSlot(payload, maxBytes = CHUNK_MAX_BYTES) {
  const json = JSON.stringify(payload);
  const crc32 = crc32String(json);
  const chunks = splitStringByUtf8Bytes(json, maxBytes);
  const maxChunkBytes = chunks.reduce((m, c) => Math.max(m, utf8ByteLength(c)), 0);
  const meta = {
    v: 2,
    chunks: chunks.length,
    crc32,
    byteLength: utf8ByteLength(json)
  };
  return { meta, chunks, maxChunkBytes };
}

function _writeOneChunkedSlot(kv, prefix, meta, chunks) {
  let prevChunks = 0;
  try {
    const prevRaw = kv.getItem(`${prefix}_meta`);
    if (prevRaw) prevChunks = Math.max(0, Number(JSON.parse(prevRaw)?.chunks) || 0);
  } catch {
    prevChunks = 0;
  }
  for (let i = 0; i < chunks.length; i++) {
    kv.setItem(`${prefix}_c${i}`, chunks[i]);
  }
  const metaJson = JSON.stringify(meta);
  if (utf8ByteLength(metaJson) > CHUNK_MAX_BYTES) {
    throw new Error('Chunk metadata exceeds 4000 bytes');
  }
  kv.setItem(`${prefix}_meta`, metaJson);
  for (let i = chunks.length; i < prevChunks; i++) {
    try { kv.removeItem(`${prefix}_c${i}`); } catch (_) {}
  }
}

function _readOneChunkedSlot(kv, prefix) {
  const metaRaw = kv.getItem(`${prefix}_meta`);
  if (!metaRaw) return { ok: false, data: null, error: 'missing_meta' };
  let meta;
  try {
    meta = JSON.parse(metaRaw);
  } catch {
    return { ok: false, data: null, error: 'corrupted_meta_json' };
  }
  if (!meta || typeof meta.chunks !== 'number' || meta.chunks < 1 || meta.chunks > 256 || typeof meta.crc32 !== 'string') {
    return { ok: false, data: null, error: 'invalid_meta' };
  }
  let joined = '';
  for (let i = 0; i < meta.chunks; i++) {
    const part = kv.getItem(`${prefix}_c${i}`);
    if (typeof part !== 'string') {
      return { ok: false, data: null, error: `missing_chunk_${i}` };
    }
    joined += part;
  }
  const actualCrc = crc32String(joined);
  if (actualCrc !== meta.crc32) {
    return { ok: false, data: null, error: `crc32_mismatch:${actualCrc}!=${meta.crc32}` };
  }
  try {
    return { ok: true, data: JSON.parse(joined), crc32: actualCrc, chunks: meta.chunks };
  } catch {
    return { ok: false, data: null, error: 'corrupted_payload_json' };
  }
}

function _clearOneChunkedSlot(kv, prefix) {
  let prevChunks = 0;
  try {
    const prevRaw = kv.getItem(`${prefix}_meta`);
    if (prevRaw) prevChunks = Math.max(0, Number(JSON.parse(prevRaw)?.chunks) || 0);
  } catch {
    prevChunks = 32;
  }
  try { kv.removeItem(`${prefix}_meta`); } catch (_) {}
  for (let i = 0; i < Math.max(prevChunks, 16); i++) {
    try { kv.removeItem(`${prefix}_c${i}`); } catch (_) {}
  }
}

/**
 * Atomically write a payload to primary + backup mirror chunked slots (strictly <= 4000 bytes per key + CRC32).
 */
export function writeChunkedLocalSlot(kv, prefix, payload) {
  if (!kv) return { ok: false, chunks: 0, chunkSizes: [], crc32: '', maxChunkBytes: 0 };
  const { meta, chunks, maxChunkBytes } = encodeChunkedSlot(payload, CHUNK_MAX_BYTES);
  const chunkSizes = chunks.map((c) => utf8ByteLength(c));
  _writeOneChunkedSlot(kv, prefix, meta, chunks);
  _writeOneChunkedSlot(kv, `${prefix}_bak`, meta, chunks);
  updateDebugPlatformTelemetry({
    storageBackend: vkPlayBridge.storageBackendName || 'localStorage',
    lastSaveChunkSizes: chunkSizes,
    lastSaveMaxChunkBytes: maxChunkBytes,
    lastSaveCrc32: meta.crc32
  });
  return { ok: true, chunks: chunks.length, chunkSizes, crc32: meta.crc32, maxChunkBytes };
}

/**
 * Read a chunked slot with CRC32 verification and automatic failover + self-heal from `_bak` slot on corrupted JSON!
 */
export function readChunkedLocalSlot(kv, prefix) {
  if (!kv) return { ok: false, data: null, recoveredFromBackup: false, error: 'no_storage' };
  const primary = _readOneChunkedSlot(kv, prefix);
  if (primary.ok) {
    updateDebugPlatformTelemetry({
      lastLoadCrcValid: true,
      lastLoadError: null,
      lastLoadRecoveredFrom: 'primary'
    });
    return { ok: true, data: primary.data, recoveredFromBackup: false, crc32: primary.crc32, chunks: primary.chunks };
  }
  const backup = _readOneChunkedSlot(kv, `${prefix}_bak`);
  if (backup.ok) {
    try {
      const { meta, chunks } = encodeChunkedSlot(backup.data, CHUNK_MAX_BYTES);
      _writeOneChunkedSlot(kv, prefix, meta, chunks);
    } catch {
      // ignore self-heal failure on read-only storage
    }
    updateDebugPlatformTelemetry({
      lastLoadCrcValid: false,
      lastLoadError: primary.error,
      lastLoadRecoveredFrom: 'backup'
    });
    return {
      ok: true,
      data: backup.data,
      recoveredFromBackup: true,
      error: primary.error,
      crc32: backup.crc32,
      chunks: backup.chunks
    };
  }
  if (primary.error !== 'missing_meta' || backup.error !== 'missing_meta') {
    updateDebugPlatformTelemetry({
      lastLoadCrcValid: false,
      lastLoadError: `primary=${primary.error}; backup=${backup.error}`,
      lastLoadRecoveredFrom: 'clean_reset'
    });
  }
  return {
    ok: false,
    data: null,
    recoveredFromBackup: false,
    error: `primary=${primary.error}; backup=${backup.error}`
  };
}

export function clearChunkedLocalSlot(kv, prefix) {
  if (!kv) return;
  _clearOneChunkedSlot(kv, prefix);
  _clearOneChunkedSlot(kv, `${prefix}_bak`);
}

export const DEFAULT_SETTINGS = {
  lang: 'ru',
  muted: false,
  graphicsMode: '3d',
  strikeCamMode: 'full',
  beginnerMode: true,
  guideEnabled: true,
  flyoverEnabled: true,
  introCamera: true,
  rearSupplyAuto: true,
  autoSupply: true,
  autoCycleUnit: true,
  duelCamEnabled: false,
  duelCamV2Enabled: false,
  impactCutawayEnabled: false,
  moveCamMode: 'mini_film',
  smartHqAuto: true,
  animSpeed: 1,
  buildingCutawayMode: 'auto',
  conveyorMode: 'strict',
  devUnlockFreeBattle: false
};

export function getDefaultSettings() {
  return { ...DEFAULT_SETTINGS };
}

const PROFILE_SCHEMA_VERSION = 3;

function sanitizeProfile(raw) {
  const out = {
    version: PROFILE_SCHEMA_VERSION,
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
  const rawVersion = Number(raw.version) || 1;
  const isLegacyPreV12Flyover = rawVersion < PROFILE_SCHEMA_VERSION;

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
    // v1.2 Migration: enable fast 2.6s cubic ease-out command intro flyover by default
    if (isLegacyPreV12Flyover) {
      out.settings.flyoverEnabled = true;
      out.settings.introCamera = true;
    } else if (typeof s.introCamera === 'boolean') {
      out.settings.introCamera = s.introCamera;
      out.settings.flyoverEnabled = s.introCamera;
    } else if (typeof s.flyoverEnabled === 'boolean') {
      out.settings.flyoverEnabled = s.flyoverEnabled;
      out.settings.introCamera = s.flyoverEnabled;
    }
    // RC4.4: Permanent autonomous rear supply (Supply Truck is always auto-managed)
    out.settings.autoSupply = true;
    out.settings.rearSupplyAuto = true;
    if (typeof s.autoCycleUnit === 'boolean') out.settings.autoCycleUnit = s.autoCycleUnit;
    if (typeof s.duelCamV2Enabled === 'boolean') {
      out.settings.duelCamV2Enabled = s.duelCamV2Enabled;
      out.settings.duelCamEnabled = s.duelCamV2Enabled;
    }
    // RC4.2: impactCutaway PiP globally disabled
    out.settings.impactCutawayEnabled = false;
    if (s.moveCamMode === 'mini_film' || s.moveCamMode === 'assault_only' || s.moveCamMode === 'hq') {
      out.settings.moveCamMode = s.moveCamMode;
    }
    if (typeof s.smartHqAuto === 'boolean') out.settings.smartHqAuto = s.smartHqAuto;
    // RC4.9: Standard 1x animation speed default (speed toggle removed from Settings UI)
    out.settings.animSpeed = 1;
    if (s.buildingCutawayMode === 'auto' || s.buildingCutawayMode === 'always_low' || s.buildingCutawayMode === 'full') {
      out.settings.buildingCutawayMode = s.buildingCutawayMode;
    }
    if (s.conveyorMode === 'strict' || s.conveyorMode === 'flexible' || s.conveyorMode === 'free') {
      out.settings.conveyorMode = s.conveyorMode;
    }
    if (typeof s.devUnlockFreeBattle === 'boolean') {
      out.settings.devUnlockFreeBattle = s.devUnlockFreeBattle;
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
    const kv = getSafeLocalStorage();
    if (!kv) {
      return sanitizeProfile(null);
    }
    // 1. Primary VK-chunked slot with CRC32 + automatic `_bak` failover
    const chunked = readChunkedLocalSlot(kv, PROFILE_SLOT_PREFIX);
    if (chunked.ok && chunked.data) {
      const needsMigration = (Number(chunked.data.version) || 1) < PROFILE_SCHEMA_VERSION;
      const clean = sanitizeProfile(chunked.data);
      if (needsMigration) {
        try { writeChunkedLocalSlot(kv, PROFILE_SLOT_PREFIX, clean); } catch (_) {}
        try { kv.setItem(STORAGE_KEY, JSON.stringify(clean)); } catch (_) {}
      }
      return clean;
    }
    // 2. Seamless migration from legacy single-key storage
    const rawStr = kv.getItem(STORAGE_KEY);
    if (!rawStr) {
      const legacy = sanitizeProfile(null);
      const gfx = kv.getItem('gz2026_gfx_mode');
      if (gfx === 'hd25d' || gfx === 'schematic') legacy.settings.graphicsMode = gfx;
      const beg = kv.getItem('gz2026_beginner_mode');
      if (beg === '0' || beg === 'false') legacy.settings.beginnerMode = false;
      return legacy;
    }
    const parsed = JSON.parse(rawStr);
    const needsLegacyMigration = !parsed || (Number(parsed.version) || 1) < PROFILE_SCHEMA_VERSION;
    const migrated = sanitizeProfile(parsed);
    if (needsLegacyMigration) {
      try { writeChunkedLocalSlot(kv, PROFILE_SLOT_PREFIX, migrated); } catch (_) {}
      try { kv.setItem(STORAGE_KEY, JSON.stringify(migrated)); } catch (_) {}
    }
    return migrated;
  } catch {
    // Corrupted JSON or sandboxed storage -> recover safely without crashing
    return sanitizeProfile(null);
  }
}

export function saveProfile(profile) {
  try {
    const kv = getSafeLocalStorage();
    if (!kv) return false;
    const clean = sanitizeProfile(profile);
    writeChunkedLocalSlot(kv, PROFILE_SLOT_PREFIX, clean);
    // Keep legacy mirror for backward compatibility if compact
    try { kv.setItem(STORAGE_KEY, JSON.stringify(clean)); } catch (_) {}
    vkPlayBridge.syncRuntime();
    if (vkPlayBridge.runtime === 'vkplay-web') {
      vkPlayBridge.saveSlot('profile', clean).catch(() => {});
    }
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

export function saveActiveMatch(serializedState, meta = {}, opts = {}) {
  const kv = getSafeLocalStorage();
  try {
    if (!kv) return false;
    if (!serializedState || typeof serializedState !== 'string') return false;
    if (serializedState.length > MAX_ACTIVE_MATCH_BYTES) return false;
    const payload = {
      v: 3,
      savedAt: Date.now(),
      scenarioId: meta.scenarioId || 'bridgehead_2026',
      turn: Math.max(1, Math.floor(Number(meta.turn) || 1)),
      stage: Math.max(1, Math.floor(Number(meta.stage) || 1)),
      stateJson: serializedState
    };
    const encoded = JSON.stringify(payload);
    if (encoded.length > MAX_ACTIVE_MATCH_BYTES) return false;
    // Step-by-step in-battle autosave writes locally first (<= 4000B chunks + CRC32 + _bak)
    // to prevent VKWebAppStorageSet rate-limit bursts on every click or turn.
    writeChunkedLocalSlot(kv, MATCH_SLOT_PREFIX, payload);
    try { kv.removeItem(ACTIVE_MATCH_KEY); } catch (_) {}
    if (opts && opts.syncCloud === true) {
      vkPlayBridge.syncRuntime();
      if (vkPlayBridge.runtime === 'vkplay-web') {
        vkPlayBridge.saveSlot('active_match', payload).catch(() => {});
      }
    }
    return true;
  } catch {
    // Recover safely from QuotaExceededError without crashing gameplay
    try { clearChunkedLocalSlot(kv, MATCH_SLOT_PREFIX); } catch (_) {}
    try { kv?.removeItem(ACTIVE_MATCH_KEY); } catch (_) {}
    return false;
  }
}

export async function syncActiveMatchToCloud() {
  const payload = loadActiveMatch();
  if (!payload) return { ok: false, reason: 'no_active_match' };
  vkPlayBridge.syncRuntime();
  if (vkPlayBridge.runtime !== 'vkplay-web') {
    return { ok: false, reason: 'not_vkplay_runtime' };
  }
  const res = await vkPlayBridge.saveSlot('active_match', payload);
  return { ok: true, ...res };
}

export function loadActiveMatch() {
  const kv = getSafeLocalStorage();
  try {
    if (!kv) return null;
    // 1. Primary VK-chunked slot with CRC32 + automatic failover to `_bak` slot on corrupted JSON
    const chunked = readChunkedLocalSlot(kv, MATCH_SLOT_PREFIX);
    let parsed = chunked.ok ? chunked.data : null;
    // 2. Legacy single-key fallback if present
    if (!parsed) {
      const raw = kv.getItem(ACTIVE_MATCH_KEY);
      if (raw && raw.length <= MAX_ACTIVE_MATCH_BYTES) {
        parsed = JSON.parse(raw);
      }
    }
    if (!parsed || typeof parsed.stateJson !== 'string') return null;
    // Validate inner serialized state JSON is non-corrupted before exposing to UI
    const inner = JSON.parse(parsed.stateJson);
    if (!inner || typeof inner !== 'object' || !Array.isArray(inner.grid)) {
      clearChunkedLocalSlot(kv, MATCH_SLOT_PREFIX);
      kv.removeItem(ACTIVE_MATCH_KEY);
      return null;
    }
    // Keep v2 chunk keys and backups. Upgrade the payload in memory only.
    if (!inner.aiMemory || inner.units?.some(u => u && (u.maxCombatAp == null ||
        u.combatApSpent == null || u.maxMoveAp == null || u.moveApSpent == null))) {
      parsed.stateJson = serializeState(deserializeState(inner));
      parsed.v = 3;
    }
    return parsed;
  } catch {
    try { clearChunkedLocalSlot(kv, MATCH_SLOT_PREFIX); } catch (_) {}
    try { kv?.removeItem(ACTIVE_MATCH_KEY); } catch (_) {}
    return null;
  }
}

export function hasActiveMatch() {
  return Boolean(loadActiveMatch());
}

export function clearActiveMatch() {
  try {
    const kv = getSafeLocalStorage();
    if (!kv) return;
    clearChunkedLocalSlot(kv, MATCH_SLOT_PREFIX);
    kv.removeItem(ACTIVE_MATCH_KEY);
  } catch {
    // ignore storage errors
  }
}

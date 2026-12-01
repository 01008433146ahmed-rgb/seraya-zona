const VK_STORAGE_CHUNK_MAX_BYTES = 4e3;
const VK_STORAGE_RATE_LIMIT_MS = 350;
const SCHEMA_VERSION = 2;
function sleepMs(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 3988292384 ^ c >>> 1 : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}
function crc32Bytes(bytes) {
  let crc = 4294967295;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 255] ^ crc >>> 8;
  }
  return ((crc ^ 4294967295) >>> 0).toString(16).padStart(8, "0");
}
function crc32String(text) {
  return crc32Bytes(new TextEncoder().encode(text));
}
function bytesToBase64Url(bytes) {
  let bin = "";
  const step = 16384;
  for (let i = 0; i < bytes.length; i += step) {
    bin += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  const b64 = btoa(bin);
  return b64.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function base64UrlToBytes(b64u) {
  const pad = b64u.length % 4 === 0 ? "" : "=".repeat(4 - b64u.length % 4);
  const b64 = b64u.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
function compressBytes(input) {
  const out = [];
  let i = 0;
  const n = input.length;
  while (i < n) {
    let bestLen = 0;
    let bestDist = 0;
    const winStart = Math.max(0, i - 255);
    const maxLen = Math.min(255, n - i);
    if (maxLen >= 4) {
      for (let j = i - 1; j >= winStart; j--) {
        if (input[j] !== input[i]) continue;
        let l = 1;
        while (l < maxLen && input[j + l] === input[i + l]) l++;
        if (l > bestLen && l >= 4) {
          bestLen = l;
          bestDist = i - j;
          if (bestLen === maxLen) break;
        }
      }
    }
    if (bestLen >= 4) {
      out.push(255, bestDist, bestLen);
      i += bestLen;
    } else {
      const b = input[i];
      if (b === 255) {
        out.push(255, 0);
      } else {
        out.push(b);
      }
      i++;
    }
  }
  return new Uint8Array(out);
}
function decompressBytes(input) {
  const out = [];
  let i = 0;
  const n = input.length;
  while (i < n) {
    const b = input[i++];
    if (b === 255) {
      if (i >= n) throw new Error("Corrupted compressed stream (truncated escape)");
      const dist = input[i++];
      if (dist === 0) {
        out.push(255);
      } else {
        if (i >= n) throw new Error("Corrupted compressed stream (truncated match len)");
        const len = input[i++];
        const start = out.length - dist;
        if (start < 0) throw new Error("Corrupted compressed stream (invalid back-reference)");
        for (let k = 0; k < len; k++) {
          out.push(out[start + k]);
        }
      }
    } else {
      out.push(b);
    }
  }
  return new Uint8Array(out);
}
function createMemoryKvStore() {
  const map = /* @__PURE__ */ new Map();
  return {
    isMemoryFallback: true,
    getItem(k) {
      return map.has(k) ? map.get(k) : null;
    },
    setItem(k, v) {
      map.set(String(k), String(v));
    },
    removeItem(k) {
      map.delete(String(k));
    }
  };
}
const _sharedMemoryLocalStorage = createMemoryKvStore();
const _sharedMemorySessionStorage = createMemoryKvStore();
function getSafeWebStorage(kind = "local") {
  const fallback = kind === "session" ? _sharedMemorySessionStorage : _sharedMemoryLocalStorage;
  if (typeof window === "undefined") return fallback;
  try {
    const store = kind === "session" ? window.sessionStorage : window.localStorage;
    if (!store || typeof store.getItem !== "function" || typeof store.setItem !== "function") {
      return fallback;
    }
    const probeKey = "__gz2026_storage_probe__";
    store.setItem(probeKey, "1");
    store.removeItem(probeKey);
    return store;
  } catch {
    return fallback;
  }
}
function getSafeLocalStorage() {
  return getSafeWebStorage("local");
}
function getSafeSessionStorage() {
  return getSafeWebStorage("session");
}
function detectPlatformRuntime(env = typeof window !== "undefined" ? window : {}) {
  try {
    if (env.__TAURI_INTERNALS__ || env.__TAURI__) {
      return "tauri-desktop";
    }
    const search = env.location?.search || "";
    if (env.vkBridge || /(?:^|[?&])vk_(?:app_id|user_id|platform)=/i.test(search)) {
      return "vkplay-web";
    }
  } catch {
  }
  return "web-standalone";
}
class MemoryStorageBackend {
  map = /* @__PURE__ */ new Map();
  async get(keys) {
    const res = {};
    for (const k of keys) {
      if (this.map.has(k)) res[k] = this.map.get(k);
    }
    return res;
  }
  async set(key, value) {
    if (new TextEncoder().encode(value).byteLength > VK_STORAGE_CHUNK_MAX_BYTES) {
      throw new Error(`Storage chunk exceeds ${VK_STORAGE_CHUNK_MAX_BYTES} bytes for key=${key}`);
    }
    this.map.set(key, value);
  }
  // Exposed for corruption/recovery regression tests
  _corruptKeyForTest(key, badValue) {
    this.map.set(key, badValue);
  }
  _keys() {
    return [...this.map.keys()];
  }
}
class VkStorageBackend {
  constructor(bridge, options = {}) {
    this.bridge = bridge;
    const rl = Number(options.rateLimitMs);
    this.rateLimitMs = Number.isFinite(rl) && rl >= 0 ? rl : VK_STORAGE_RATE_LIMIT_MS;
    this._writeQueue = Promise.resolve();
    this._lastSetFinishedMs = 0;
  }
  bridge;
  rateLimitMs;
  _writeQueue;
  _lastSetFinishedMs;
  async get(keys) {
    const resp = await this.bridge.send("VKWebAppStorageGet", { keys });
    const out = {};
    const list = resp?.keys || [];
    for (const item of list) {
      if (item && typeof item.key === "string" && typeof item.value === "string" && item.value.length > 0) {
        out[item.key] = item.value;
      }
    }
    return out;
  }
  async set(key, value) {
    if (new TextEncoder().encode(value).byteLength > VK_STORAGE_CHUNK_MAX_BYTES) {
      throw new Error(`VK Storage limit exceeded (> ${VK_STORAGE_CHUNK_MAX_BYTES} bytes) on key=${key}`);
    }
    const run = async () => {
      if (this.rateLimitMs > 0 && this._lastSetFinishedMs > 0) {
        while (true) {
          const elapsed = Date.now() - this._lastSetFinishedMs;
          const remaining = this.rateLimitMs - elapsed;
          if (remaining <= 0) break;
          await sleepMs(remaining + 4);
        }
      }
      try {
        await this.bridge.send("VKWebAppStorageSet", { key, value });
      } finally {
        this._lastSetFinishedMs = Date.now();
      }
    };
    const next = this._writeQueue.then(run, run);
    this._writeQueue = next.catch(() => {});
    return next;
  }
}
class IndexedDbStorageBackend {
  dbName = "greyzone2026_storage";
  storeName = "kv";
  fallback = /* @__PURE__ */ new Map();
  openDb() {
    if (typeof indexedDB === "undefined") return Promise.resolve(null);
    return new Promise((resolve) => {
      try {
        const req = indexedDB.open(this.dbName, 1);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(this.storeName)) {
            db.createObjectStore(this.storeName);
          }
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => resolve(null);
      } catch {
        resolve(null);
      }
    });
  }
  async get(keys) {
    const out = {};
    const db = await this.openDb();
    if (!db) {
      const safeStore = getSafeLocalStorage();
      for (const k of keys) {
        let ls = null;
        try {
          ls = safeStore.getItem(k);
        } catch {
          ls = this.fallback.has(k) ? this.fallback.get(k) : null;
        }
        if (ls !== null) out[k] = ls;
      }
      return out;
    }
    await new Promise((resolve) => {
      const tx = db.transaction(this.storeName, "readonly");
      const store = tx.objectStore(this.storeName);
      let pending = keys.length;
      if (pending === 0) {
        resolve();
        return;
      }
      for (const k of keys) {
        const req = store.get(k);
        req.onsuccess = () => {
          if (typeof req.result === "string") out[k] = req.result;
          if (--pending === 0) resolve();
        };
        req.onerror = () => {
          if (--pending === 0) resolve();
        };
      }
    });
    db.close();
    return out;
  }
  async set(key, value) {
    const db = await this.openDb();
    if (!db) {
      try {
        getSafeLocalStorage().setItem(key, value);
      } catch {
        this.fallback.set(key, value);
      }
      return;
    }
    await new Promise((resolve, reject) => {
      const tx = db.transaction(this.storeName, "readwrite");
      tx.objectStore(this.storeName).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  }
}
class LocalStorageChunkBackend {
  name = "localStorage";
  fallback = /* @__PURE__ */ new Map();
  async get(keys) {
    const out = {};
    const safeStore = getSafeLocalStorage();
    for (const k of keys) {
      let val = null;
      try {
        val = safeStore.getItem(k);
      } catch {
        val = this.fallback.has(k) ? this.fallback.get(k) : null;
      }
      if (typeof val === "string") out[k] = val;
    }
    return out;
  }
  async set(key, value) {
    if (new TextEncoder().encode(value).byteLength > VK_STORAGE_CHUNK_MAX_BYTES) {
      throw new Error(`Storage chunk exceeds ${VK_STORAGE_CHUNK_MAX_BYTES} bytes for key=${key}`);
    }
    try {
      getSafeLocalStorage().setItem(key, value);
    } catch {
      this.fallback.set(key, value);
    }
  }
}

const _debugPlatformState = {
  runtime: "web-standalone",
  storageBackend: "localStorage",
  rateLimitMs: VK_STORAGE_RATE_LIMIT_MS,
  lastSaveChunkSizes: [],
  lastSaveMaxChunkBytes: 0,
  lastSaveCrc32: "",
  lastSaveWriteKeys: [],
  lastLoadCrcValid: null,
  lastLoadError: null,
  lastLoadRecoveredFrom: null,
  loopPaused: false,
  audioSuspended: false
};

function updateDebugPlatformTelemetry(patch = {}) {
  Object.assign(_debugPlatformState, patch);
  if (typeof window !== "undefined") {
    const prev = window.__gzDebugPlatform && typeof window.__gzDebugPlatform === "object"
      ? window.__gzDebugPlatform
      : {};
    window.__gzDebugPlatform = {
      ...prev,
      ..._debugPlatformState
    };
  }
  return _debugPlatformState;
}

class VkPlayPlatformBridge {
  runtime;
  storage;
  storageBackendName = "localStorage";
  localMirrorStorage;
  paused = false;
  saveSeq = 0;
  initialized = false;
  guardTeardown = null;
  _customStorage = false;
  _env;
  _saveChain = Promise.resolve();
  constructor(options = {}) {
    const env = options.env || (typeof window !== "undefined" ? window : {});
    this._env = env;
    this.localMirrorStorage = new LocalStorageChunkBackend();
    if (options.storage) {
      this._customStorage = true;
      this.storage = options.storage;
      this.runtime = detectPlatformRuntime(env);
      this.storageBackendName = options.storage?.name || "custom";
    } else {
      this.syncRuntime(env);
    }
    updateDebugPlatformTelemetry({
      runtime: this.runtime,
      storageBackend: this.storageBackendName,
      rateLimitMs: VK_STORAGE_RATE_LIMIT_MS
    });
  }
  syncRuntime(env = null) {
    const targetEnv = env || (typeof window !== "undefined" ? window : this._env || {});
    this._env = targetEnv;
    this.runtime = detectPlatformRuntime(targetEnv);
    if (!this._customStorage) {
      if (targetEnv.vkBridge && typeof targetEnv.vkBridge.send === "function") {
        this.runtime = "vkplay-web";
        if (!(this.storage instanceof VkStorageBackend) || this.storage.bridge !== targetEnv.vkBridge) {
          this.storage = new VkStorageBackend(targetEnv.vkBridge, { rateLimitMs: VK_STORAGE_RATE_LIMIT_MS });
        }
        this.storageBackendName = "vkBridge";
      } else {
        this.storage = this.localMirrorStorage;
        this.storageBackendName = "localStorage";
      }
    }
    updateDebugPlatformTelemetry({
      runtime: this.runtime,
      storageBackend: this.storageBackendName,
      rateLimitMs: VK_STORAGE_RATE_LIMIT_MS
    });
    return { runtime: this.runtime, storageBackend: this.storageBackendName };
  }
  sendIframeHandshake(stage = "init") {
    if (typeof window === "undefined") return false;
    let inIframe = false;
    try {
      inIframe = Boolean(window.parent && window.parent !== window);
    } catch {
      inIframe = true;
    }
    if (!inIframe) {
      updateDebugPlatformTelemetry({ inIframe: false });
      return false;
    }
    const hasNativeBridge = Boolean(window.vkBridge && typeof window.vkBridge.send === "function");
    let posted = false;
    if (!hasNativeBridge) {
      try {
        window.parent.postMessage({ handler: "VKWebAppInit", params: {}, type: "vk-connect" }, "*");
        posted = true;
      } catch {
      }
    }
    this._iframeInitCount = (this._iframeInitCount || 0) + (posted ? 1 : 0);
    updateDebugPlatformTelemetry({
      inIframe: true,
      iframeInitSentCount: this._iframeInitCount,
      lastIframeInitStage: stage
    });
    return posted;
  }
  notifySceneReady() {
    this.syncRuntime();
    if (typeof window !== "undefined") {
      const bridge = window.vkBridge;
      if (bridge && typeof bridge.send === "function") {
        try {
          bridge.send("VKWebAppInit").catch(() => {});
        } catch {
        }
        return true;
      }
    }
    return this.sendIframeHandshake("scene_ready");
  }
  async init() {
    this.syncRuntime();
    if (this.initialized) return { runtime: this.runtime, storageBackend: this.storageBackendName, ok: true };
    if (typeof window !== "undefined") {
      const bridge = window.vkBridge;
      if (bridge && typeof bridge.send === "function") {
        try {
          await bridge.send("VKWebAppInit");
        } catch {
        }
      } else {
        this.sendIframeHandshake("init");
      }
    }
    this.initialized = true;
    return { runtime: this.runtime, storageBackend: this.storageBackendName, ok: true };
  }
  _encodeAndChunk(payload) {
    const json = JSON.stringify(payload);
    const rawBytes = new TextEncoder().encode(json);
    const crc32 = crc32Bytes(rawBytes);
    const compressed = compressBytes(rawBytes);
    const useCompressed = compressed.byteLength < rawBytes.byteLength;
    const encoded = bytesToBase64Url(useCompressed ? compressed : rawBytes);
    const codec = useCompressed ? "rle-b64u" : "raw-b64u";
    const maxChunkLen = VK_STORAGE_CHUNK_MAX_BYTES - 40;
    const chunks = [];
    for (let i = 0; i < encoded.length; i += maxChunkLen) {
      chunks.push(encoded.slice(i, i + maxChunkLen));
    }
    if (chunks.length === 0) chunks.push("");
    const meta = {
      v: SCHEMA_VERSION,
      codec,
      chunks: chunks.length,
      crc32,
      rawLen: rawBytes.byteLength,
      seq: ++this.saveSeq
    };
    const enc = new TextEncoder();
    const chunkSizes = chunks.map((c) => enc.encode(c).byteLength);
    const metaBytes = enc.encode(JSON.stringify(meta)).byteLength;
    if (metaBytes > VK_STORAGE_CHUNK_MAX_BYTES) {
      throw new Error(`Manifest exceeds ${VK_STORAGE_CHUNK_MAX_BYTES} bytes (${metaBytes})`);
    }
    for (let i = 0; i < chunkSizes.length; i++) {
      if (chunkSizes[i] > VK_STORAGE_CHUNK_MAX_BYTES) {
        throw new Error(`Chunk ${i} exceeds ${VK_STORAGE_CHUNK_MAX_BYTES} bytes (${chunkSizes[i]})`);
      }
    }
    return { meta, chunks, chunkSizes, metaBytes };
  }
  async _writeSlotTo(backend, prefix, meta, chunks, writeLog = null) {
    for (let i = 0; i < chunks.length; i++) {
      const k = `${prefix}_c${i}`;
      await backend.set(k, chunks[i]);
      if (writeLog) writeLog.push(k);
    }
    const metaKey = `${prefix}_meta`;
    await backend.set(metaKey, JSON.stringify(meta));
    if (writeLog) writeLog.push(metaKey);
  }
  async _writeSlot(prefix, meta, chunks, writeLog = null) {
    await this._writeSlotTo(this.storage, prefix, meta, chunks, writeLog);
  }
  async _readSlotFrom(backend, prefix) {
    const metaResp = await backend.get([`${prefix}_meta`]);
    const metaRaw = metaResp[`${prefix}_meta`];
    if (!metaRaw) return { ok: false, data: null, error: "missing_meta", crcValid: false };
    let meta;
    try {
      meta = JSON.parse(metaRaw);
    } catch {
      return { ok: false, data: null, error: "corrupted_meta_json", crcValid: false };
    }
    if (!meta || typeof meta.chunks !== "number" || meta.chunks < 1 || meta.chunks > 256 || typeof meta.crc32 !== "string") {
      return { ok: false, data: null, error: "invalid_meta_chunks", crcValid: false };
    }
    const keys = Array.from({ length: meta.chunks }, (_, i) => `${prefix}_c${i}`);
    const chunkMap = await backend.get(keys);
    let joined = "";
    for (const k of keys) {
      if (typeof chunkMap[k] !== "string") {
        return { ok: false, data: null, error: `missing_chunk_${k}`, crcValid: false };
      }
      joined += chunkMap[k];
    }
    try {
      const bytes = base64UrlToBytes(joined);
      const rawBytes = meta.codec === "rle-b64u" ? decompressBytes(bytes) : bytes;
      const actualCrc = crc32Bytes(rawBytes);
      if (actualCrc !== meta.crc32) {
        return { ok: false, data: null, error: `crc32_mismatch:${actualCrc}!=${meta.crc32}`, crcValid: false };
      }
      const text = new TextDecoder().decode(rawBytes);
      return { ok: true, data: JSON.parse(text), crc32: actualCrc, chunks: meta.chunks, crcValid: true };
    } catch (err) {
      return { ok: false, data: null, error: err instanceof Error ? err.message : "decode_error", crcValid: false };
    }
  }
  async _readSlot(prefix) {
    return this._readSlotFrom(this.storage, prefix);
  }
  /**
   * Atomically save payload with chunking <= 4000 bytes, sequential rate-limited writes
   * (>= 350ms pause on VK Storage), backup mirror written first, and primary CRC32 manifest
   * written STRICTLY LAST to guarantee atomic commit integrity.
   */
  saveSlot(slotName, payload) {
    const task = async () => {
      this.syncRuntime();
      const { meta, chunks, chunkSizes, metaBytes } = this._encodeAndChunk(payload);
      const primaryPrefix = `sz_${slotName}`;
      const backupPrefix = `sz_${slotName}_bak`;
      const writeKeys = [];
      // 1. Write local safety mirror first so in-session state is durable even if network is slow
      if (this.storageBackendName === "vkBridge" && this.localMirrorStorage) {
        try {
          await this._writeSlotTo(this.localMirrorStorage, backupPrefix, meta, chunks);
          await this._writeSlotTo(this.localMirrorStorage, primaryPrefix, meta, chunks);
        } catch {
        }
      }
      // 2. Write backup mirror slot first, then primary chunks, then primary CRC32 manifest STRICTLY LAST
      await this._writeSlot(backupPrefix, meta, chunks, writeKeys);
      await this._writeSlot(primaryPrefix, meta, chunks, writeKeys);
      const allSizes = [...chunkSizes, metaBytes];
      const maxChunkBytes = Math.max(...allSizes);
      updateDebugPlatformTelemetry({
        runtime: this.runtime,
        storageBackend: this.storageBackendName,
        rateLimitMs: VK_STORAGE_RATE_LIMIT_MS,
        lastSaveChunkSizes: chunkSizes,
        lastSaveMaxChunkBytes: maxChunkBytes,
        lastSaveCrc32: meta.crc32,
        lastSaveWriteKeys: writeKeys
      });
      return {
        chunks: chunks.length,
        chunkSizes,
        metaBytes,
        crc32: meta.crc32,
        maxChunkBytes,
        storageBackend: this.storageBackendName,
        writeKeys
      };
    };
    const next = this._saveChain.then(task, task);
    this._saveChain = next.catch(() => {});
    return next;
  }
  /**
   * Load payload with CRC32 verification and automatic failover to mirrored backup slot
   * and localStorage fallback if cloud save is corrupted or incomplete.
   */
  async loadSlot(slotName) {
    this.syncRuntime();
    const primaryPrefix = `sz_${slotName}`;
    const backupPrefix = `sz_${slotName}_bak`;
    const primary = await this._readSlot(primaryPrefix);
    if (primary.ok) {
      updateDebugPlatformTelemetry({
        runtime: this.runtime,
        storageBackend: this.storageBackendName,
        lastLoadCrcValid: true,
        lastLoadError: null,
        lastLoadRecoveredFrom: "primary"
      });
      return { ok: true, data: primary.data, crcValid: true, recoveredFromBackup: false, recoveredFrom: "primary" };
    }
    const backup = await this._readSlot(backupPrefix);
    if (backup.ok) {
      try {
        const { meta, chunks } = this._encodeAndChunk(backup.data);
        await this._writeSlot(primaryPrefix, meta, chunks);
      } catch {
      }
      updateDebugPlatformTelemetry({
        runtime: this.runtime,
        storageBackend: this.storageBackendName,
        lastLoadCrcValid: false,
        lastLoadError: primary.error,
        lastLoadRecoveredFrom: "backup"
      });
      return {
        ok: true,
        data: backup.data,
        crcValid: false,
        recoveredFromBackup: true,
        recoveredFrom: "backup",
        error: primary.error
      };
    }
    if (this.storageBackendName === "vkBridge" && this.localMirrorStorage) {
      const localPrimary = await this._readSlotFrom(this.localMirrorStorage, primaryPrefix);
      const localFound = localPrimary.ok ? localPrimary : await this._readSlotFrom(this.localMirrorStorage, backupPrefix);
      if (localFound.ok) {
        updateDebugPlatformTelemetry({
          runtime: this.runtime,
          storageBackend: this.storageBackendName,
          lastLoadCrcValid: false,
          lastLoadError: `primary=${primary.error}; backup=${backup.error}`,
          lastLoadRecoveredFrom: "local_fallback"
        });
        return {
          ok: true,
          data: localFound.data,
          crcValid: false,
          recoveredFromBackup: true,
          recoveredFrom: "local_fallback",
          error: `primary=${primary.error}; backup=${backup.error}`
        };
      }
    }
    updateDebugPlatformTelemetry({
      runtime: this.runtime,
      storageBackend: this.storageBackendName,
      lastLoadCrcValid: false,
      lastLoadError: `primary=${primary.error}; backup=${backup.error}`,
      lastLoadRecoveredFrom: "clean_reset"
    });
    return {
      ok: false,
      data: null,
      crcValid: false,
      recoveredFromBackup: false,
      recoveredFrom: "clean_reset",
      error: `primary=${primary.error}; backup=${backup.error}`
    };
  }
  /**
   * VK Play moderation mandatory guards:
   *  - Immediate pause & AudioContext.suspend() on visibilitychange/blur
   *  - Clean resume on visibilitychange/focus
   *  - Block system right-click context menu & prevent canvas wheel/key page scroll
   */
  installModerationGuards(options = {}) {
    if (this.guardTeardown) this.guardTeardown();
    if (typeof window === "undefined" || typeof document === "undefined") {
      return () => {
      };
    }
    const triggerPause = (reason) => {
      if (this.paused) return;
      this.paused = true;
      const ctxs = options.getAudioContexts ? options.getAudioContexts() : [];
      for (const c of ctxs) {
        if (c && typeof c.suspend === "function" && c.state !== "suspended" && c.state !== "closed") {
          c.suspend().catch(() => {
          });
        }
      }
      options.onPause?.(reason);
    };
    const triggerResume = (reason) => {
      if (!this.paused) return;
      if (document.hidden) return;
      this.paused = false;
      const ctxs = options.getAudioContexts ? options.getAudioContexts() : [];
      for (const c of ctxs) {
        if (c && typeof c.resume === "function" && c.state === "suspended") {
          c.resume().catch(() => {
          });
        }
      }
      options.onResume?.(reason);
    };
    const onVisChange = () => {
      if (document.hidden) triggerPause("visibilitychange");
      else triggerResume("visibilitychange");
    };
    const onBlur = () => triggerPause("blur");
    const onFocus = () => triggerResume("focus");
    const lockTarget = options.lockElement || document;
    const onContextMenu = (e) => {
      e.preventDefault();
    };
    const onWheel = (e) => {
      if (options.lockElement && (e.target === options.lockElement || options.lockElement.contains(e.target))) {
        e.preventDefault();
      }
    };
    const onKeyDown = (e) => {
      const ke = e;
      if (["Space", "ArrowUp", "ArrowDown", "ArrowLeft", "ArrowRight"].includes(ke.code)) {
        const tag = ke.target?.tagName;
        if (tag !== "INPUT" && tag !== "TEXTAREA" && tag !== "SELECT") {
          ke.preventDefault();
        }
      }
    };
    document.addEventListener("visibilitychange", onVisChange);
    window.addEventListener("blur", onBlur);
    window.addEventListener("focus", onFocus);
    lockTarget.addEventListener("contextmenu", onContextMenu);
    window.addEventListener("wheel", onWheel, { passive: false });
    window.addEventListener("keydown", onKeyDown);
    this.guardTeardown = () => {
      document.removeEventListener("visibilitychange", onVisChange);
      window.removeEventListener("blur", onBlur);
      window.removeEventListener("focus", onFocus);
      lockTarget.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener("wheel", onWheel);
      window.removeEventListener("keydown", onKeyDown);
      this.guardTeardown = null;
    };
    return this.guardTeardown;
  }
}
const vkPlayBridge = new VkPlayPlatformBridge();
export {
  LocalStorageChunkBackend,
  MemoryStorageBackend,
  VK_STORAGE_CHUNK_MAX_BYTES,
  VK_STORAGE_RATE_LIMIT_MS,
  VkPlayPlatformBridge,
  base64UrlToBytes,
  bytesToBase64Url,
  compressBytes,
  crc32Bytes,
  crc32String,
  createMemoryKvStore,
  decompressBytes,
  detectPlatformRuntime,
  getSafeLocalStorage,
  getSafeSessionStorage,
  updateDebugPlatformTelemetry,
  vkPlayBridge
};

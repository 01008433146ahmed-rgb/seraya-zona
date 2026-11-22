const VK_STORAGE_CHUNK_MAX_BYTES = 4e3;
const SCHEMA_VERSION = 2;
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
function detectPlatformRuntime(env = typeof window !== "undefined" ? window : {}) {
  if (env.__TAURI_INTERNALS__ || env.__TAURI__) {
    return "tauri-desktop";
  }
  const search = env.location?.search || "";
  if (env.vkBridge || /(?:^|[?&])vk_(?:app_id|user_id|platform)=/i.test(search)) {
    return "vkplay-web";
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
  constructor(bridge) {
    this.bridge = bridge;
  }
  bridge;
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
    await this.bridge.send("VKWebAppStorageSet", { key, value });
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
      for (const k of keys) {
        const ls = typeof localStorage !== "undefined" ? localStorage.getItem(k) : this.fallback.get(k) ?? null;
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
      if (typeof localStorage !== "undefined") localStorage.setItem(key, value);
      else this.fallback.set(key, value);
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
class VkPlayPlatformBridge {
  runtime;
  storage;
  paused = false;
  saveSeq = 0;
  initialized = false;
  guardTeardown = null;
  constructor(options = {}) {
    const env = options.env || (typeof window !== "undefined" ? window : {});
    this.runtime = detectPlatformRuntime(env);
    if (options.storage) {
      this.storage = options.storage;
    } else if (this.runtime === "vkplay-web" && env.vkBridge) {
      this.storage = new VkStorageBackend(env.vkBridge);
    } else {
      this.storage = new IndexedDbStorageBackend();
    }
  }
  async init() {
    if (this.initialized) return { runtime: this.runtime, ok: true };
    if (this.runtime === "vkplay-web" && typeof window !== "undefined") {
      const bridge = window.vkBridge;
      if (bridge) {
        try {
          await bridge.send("VKWebAppInit");
        } catch {
        }
      }
    }
    this.initialized = true;
    return { runtime: this.runtime, ok: true };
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
    return { meta, chunks };
  }
  async _writeSlot(prefix, meta, chunks) {
    for (let i = 0; i < chunks.length; i++) {
      await this.storage.set(`${prefix}_c${i}`, chunks[i]);
    }
    await this.storage.set(`${prefix}_meta`, JSON.stringify(meta));
  }
  async _readSlot(prefix) {
    const metaResp = await this.storage.get([`${prefix}_meta`]);
    const metaRaw = metaResp[`${prefix}_meta`];
    if (!metaRaw) return { ok: false, data: null, error: "missing_meta" };
    let meta;
    try {
      meta = JSON.parse(metaRaw);
    } catch {
      return { ok: false, data: null, error: "corrupted_meta_json" };
    }
    if (!meta || typeof meta.chunks !== "number" || meta.chunks < 1 || meta.chunks > 256) {
      return { ok: false, data: null, error: "invalid_meta_chunks" };
    }
    const keys = Array.from({ length: meta.chunks }, (_, i) => `${prefix}_c${i}`);
    const chunkMap = await this.storage.get(keys);
    let joined = "";
    for (const k of keys) {
      if (typeof chunkMap[k] !== "string") {
        return { ok: false, data: null, error: `missing_chunk_${k}` };
      }
      joined += chunkMap[k];
    }
    try {
      const bytes = base64UrlToBytes(joined);
      const rawBytes = meta.codec === "rle-b64u" ? decompressBytes(bytes) : bytes;
      const actualCrc = crc32Bytes(rawBytes);
      if (actualCrc !== meta.crc32) {
        return { ok: false, data: null, error: `crc32_mismatch:${actualCrc}!=${meta.crc32}` };
      }
      const text = new TextDecoder().decode(rawBytes);
      return { ok: true, data: JSON.parse(text) };
    } catch (err) {
      return { ok: false, data: null, error: err instanceof Error ? err.message : "decode_error" };
    }
  }
  /**
   * Atomically save payload with chunking <= 4000 bytes, CRC32 check, and backup mirror slot.
   */
  async saveSlot(slotName, payload) {
    const { meta, chunks } = this._encodeAndChunk(payload);
    const primaryPrefix = `sz_${slotName}`;
    const backupPrefix = `sz_${slotName}_bak`;
    await this._writeSlot(primaryPrefix, meta, chunks);
    await this._writeSlot(backupPrefix, meta, chunks);
    const maxChunkBytes = Math.max(...chunks.map((c) => new TextEncoder().encode(c).byteLength));
    return { chunks: chunks.length, crc32: meta.crc32, maxChunkBytes };
  }
  /**
   * Load payload with CRC32 verification and automatic failover to mirrored backup slot.
   */
  async loadSlot(slotName) {
    const primary = await this._readSlot(`sz_${slotName}`);
    if (primary.ok) {
      return { ok: true, data: primary.data, recoveredFromBackup: false };
    }
    const backup = await this._readSlot(`sz_${slotName}_bak`);
    if (backup.ok) {
      try {
        await this.saveSlot(slotName, backup.data);
      } catch {
      }
      return {
        ok: true,
        data: backup.data,
        recoveredFromBackup: true,
        error: primary.error
      };
    }
    return {
      ok: false,
      data: null,
      recoveredFromBackup: false,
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
  MemoryStorageBackend,
  VK_STORAGE_CHUNK_MAX_BYTES,
  VkPlayPlatformBridge,
  base64UrlToBytes,
  bytesToBase64Url,
  compressBytes,
  crc32Bytes,
  crc32String,
  decompressBytes,
  detectPlatformRuntime,
  vkPlayBridge
};
